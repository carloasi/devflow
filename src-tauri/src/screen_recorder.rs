// Gravação de tela sem o seletor do Windows: captura a própria janela do app
// via Windows Graphics Capture (crate windows-capture) e grava direto em MP4
// (Media Foundation) — nada passa pelo getDisplayMedia/MediaRecorder do
// WebView2, então não aparece o picker do Chromium nem depende do WebView2
// saber gravar MP4. Só existe no Windows (ver Cargo.toml); nas outras
// plataformas os comandos devolvem erro sem tocar em nada, no mesmo padrão
// do get_windows_user_photo em user_photo.rs.

use serde::Deserialize;

/// Região (em px físicos, já escalados pelo devicePixelRatio no frontend) a
/// recortar de cada frame. Sem isso, grava a janela/tela inteira.
#[derive(Deserialize, Clone, Copy)]
pub struct RegionArg {
    x: u32,
    y: u32,
    width: u32,
    height: u32,
}

/// O que capturar: só a janela do DevFlow (com recorte opcional via
/// RegionArg), ou o monitor inteiro — nesse caso aparece tudo que estiver na
/// frente do DevFlow também, não só o app.
#[derive(Deserialize, Clone, Copy, Default)]
#[serde(rename_all = "camelCase")]
pub enum CaptureMode {
    #[default]
    Window,
    FullScreen,
}

/// Qualidade do MP4 — só o bitrate (resolução/fps continuam vindo da
/// captura real). "Alta" é o valor de antes, fixo; as outras são mais leves.
#[derive(Deserialize, Clone, Copy, Default)]
#[serde(rename_all = "camelCase")]
pub enum VideoQuality {
    Low,
    Medium,
    #[default]
    High,
}

impl VideoQuality {
    fn bitrate(self) -> u32 {
        match self {
            VideoQuality::Low => 2_500_000,
            VideoQuality::Medium => 5_000_000,
            VideoQuality::High => 8_000_000,
        }
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};

    use tauri::Manager;
    use windows_capture::capture::{CaptureControl, Context, GraphicsCaptureApiHandler};
    use windows_capture::encoder::{
        AudioSettingsBuilder, ContainerSettingsBuilder, VideoEncoder, VideoSettingsBuilder, VideoSettingsSubType,
    };
    use windows_capture::frame::Frame;
    use windows_capture::graphics_capture_api::InternalCaptureControl;
    use windows_capture::settings::{
        ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings, MinimumUpdateIntervalSettings,
        SecondaryWindowSettings, Settings,
    };
    use windows_capture::monitor::Monitor;
    use windows_capture::window::Window;

    use super::{CaptureMode, RegionArg, VideoQuality};

    /// `as_nopadding_buffer` devolve as linhas de cima pra baixo (como a
    /// textura do DirectX); o `send_frame_buffer` da Media Foundation espera
    /// de baixo pra cima (como um DIB clássico do Windows) — sem inverter, o
    /// vídeo recortado sai de cabeça pra baixo. Escreve no `out` passado (em
    /// vez de alocar um Vec novo), já que isso roda a cada frame recortado.
    fn flip_rows_bgra(buffer: &[u8], width: u32, height: u32, out: &mut Vec<u8>) {
        let row_len = (width * 4) as usize;
        out.clear();
        out.resize(buffer.len(), 0);
        for y in 0..height as usize {
            let src = &buffer[y * row_len..(y + 1) * row_len];
            let dst_row = height as usize - 1 - y;
            out[dst_row * row_len..(dst_row + 1) * row_len].copy_from_slice(src);
        }
    }

    pub struct RecorderFlags {
        paused: Arc<AtomicBool>,
        path: String,
        region: Option<RegionArg>,
        quality: VideoQuality,
    }

    pub struct Recorder {
        // Criado só quando o primeiro frame chega (dá o width/height reais
        // que o WGC entrega, que não necessariamente batem com GetWindowRect).
        encoder: Option<VideoEncoder>,
        paused: Arc<AtomicBool>,
        path: String,
        region: Option<RegionArg>,
        quality: VideoQuality,
        crop_scratch: Vec<u8>,
        flip_scratch: Vec<u8>,
        // Pra tirar do vídeo o tempo em que ficou pausado: sem isso, o
        // timestamp do frame (vem do relógio real da captura) dá um salto
        // quando retoma, e o MP4 registra esse salto como um quadro congelado
        // na pausa, em vez de simplesmente não aparecer — o comentário logo
        // abaixo ("só pula esse trecho") só vale com isso aqui.
        was_paused: bool,
        pause_started_at: Option<i64>,
        paused_ticks: i64,
    }

    impl GraphicsCaptureApiHandler for Recorder {
        type Flags = RecorderFlags;
        type Error = Box<dyn std::error::Error + Send + Sync>;

        fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
            Ok(Self {
                encoder: None,
                paused: ctx.flags.paused,
                path: ctx.flags.path,
                region: ctx.flags.region,
                quality: ctx.flags.quality,
                crop_scratch: Vec::new(),
                flip_scratch: Vec::new(),
                was_paused: false,
                pause_started_at: None,
                paused_ticks: 0,
            })
        }

        fn on_frame_arrived(
            &mut self,
            frame: &mut Frame,
            _capture_control: InternalCaptureControl,
        ) -> Result<(), Self::Error> {
            let raw_timestamp = frame.timestamp()?.Duration;

            // Pausado: não manda o frame pro encoder — o vídeo final só "pula"
            // esse trecho, sem congelar num frame repetido. Guarda quando a
            // pausa começou (em ticks do relógio da captura) pra descontar do
            // timestamp lá embaixo, ao retomar.
            if self.paused.load(Ordering::Relaxed) {
                if !self.was_paused {
                    self.was_paused = true;
                    self.pause_started_at = Some(raw_timestamp);
                }
                return Ok(());
            }
            if self.was_paused {
                if let Some(started_at) = self.pause_started_at.take() {
                    self.paused_ticks += raw_timestamp - started_at;
                }
                self.was_paused = false;
            }

            // Região maior que o frame atual (ex.: janela redimensionada
            // depois da seleção) — em vez de dar erro, grava sem recortar.
            let region = self.region.filter(|r| {
                r.x + r.width <= frame.width() && r.y + r.height <= frame.height() && r.width > 0 && r.height > 0
            });

            if self.encoder.is_none() {
                let (width, height) = region.map_or((frame.width(), frame.height()), |r| (r.width, r.height));
                let video_settings = VideoSettingsBuilder::new(width, height)
                    .sub_type(VideoSettingsSubType::H264)
                    .bitrate(self.quality.bitrate())
                    .frame_rate(30);
                let encoder = VideoEncoder::new(
                    video_settings,
                    AudioSettingsBuilder::default().disabled(true),
                    ContainerSettingsBuilder::default(),
                    &self.path,
                )?;
                self.encoder = Some(encoder);
            }

            // Sempre passa pelo buffer (não pelo `send_frame` com a textura
            // direto da GPU) mesmo sem recorte: é o `send_frame_buffer` que
            // aceita um timestamp explícito, e só assim dá pra descontar o
            // tempo pausado (`paused_ticks`) em qualquer modo de gravação —
            // sem isso, só o caminho com recorte evitava o quadro congelado.
            let (width, height, buffer) = match region {
                None => (frame.width(), frame.height(), frame.buffer()?),
                Some(r) => (r.width, r.height, frame.buffer_crop(r.x, r.y, r.x + r.width, r.y + r.height)?),
            };
            let timestamp = raw_timestamp - self.paused_ticks;
            let nopadding = buffer.as_nopadding_buffer(&mut self.crop_scratch);
            flip_rows_bgra(nopadding, width, height, &mut self.flip_scratch);
            let encoder = self.encoder.as_mut().unwrap();
            encoder.send_frame_buffer(&self.flip_scratch, timestamp)?;
            Ok(())
        }

        fn on_closed(&mut self) -> Result<(), Self::Error> {
            // Janela fechou com a gravação ainda em aberto — finaliza o
            // arquivo mesmo assim, senão o MP4 fica corrompido/incompleto.
            if let Some(encoder) = self.encoder.take() {
                encoder.finish()?;
            }
            Ok(())
        }
    }

    type RecorderControl = CaptureControl<Recorder, Box<dyn std::error::Error + Send + Sync>>;

    struct RecordingSession {
        control: RecorderControl,
        paused: Arc<AtomicBool>,
        path: String,
    }

    pub struct RecorderState(Mutex<Option<RecordingSession>>);

    impl Default for RecorderState {
        fn default() -> Self {
            Self(Mutex::new(None))
        }
    }

    fn temp_file_path() -> String {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        std::env::temp_dir().join(format!("devflow-rec-{nanos}.mp4")).to_string_lossy().into_owned()
    }

    pub fn start(
        app: &tauri::AppHandle,
        mode: CaptureMode,
        region: Option<RegionArg>,
        quality: VideoQuality,
    ) -> Result<String, String> {
        let state = app.state::<RecorderState>();
        let mut guard = state.0.lock().map_err(|e| e.to_string())?;
        if guard.is_some() {
            return Err("Já existe uma gravação em andamento.".to_string());
        }

        // Grava num arquivo temporário: o VideoEncoder precisa do caminho de
        // saída já no início (não dá pra "escolher depois" um buffer em
        // memória), mas o diálogo "Salvar como" só deve aparecer ao parar —
        // então o destino final só é decidido (e o arquivo movido pra lá) em
        // save_recording, depois do stop.
        let path = temp_file_path();
        let paused = Arc::new(AtomicBool::new(false));
        let flags = RecorderFlags { paused: paused.clone(), path: path.clone(), region, quality };

        let control = match mode {
            CaptureMode::Window => {
                let window = app.get_webview_window("main").ok_or("Janela principal não encontrada.")?;
                let hwnd = window.hwnd().map_err(|e| e.to_string())?;
                // HWND tem o mesmo shape (newtype sobre *mut c_void) na
                // versão do crate `windows` que o tauri usa e na que o
                // windows-capture usa — só não é o MESMO tipo Rust (versões
                // diferentes), daí passar o ponteiro cru em vez do HWND em si.
                let capture_window = Window::from_raw_hwnd(hwnd.0 as *mut c_void);
                let settings = Settings::new(
                    capture_window,
                    CursorCaptureSettings::Default,
                    DrawBorderSettings::WithoutBorder,
                    SecondaryWindowSettings::Default,
                    MinimumUpdateIntervalSettings::Default,
                    DirtyRegionSettings::Default,
                    ColorFormat::Bgra8,
                    flags,
                );
                Recorder::start_free_threaded(settings).map_err(|e| e.to_string())?
            }
            CaptureMode::FullScreen => {
                // Monitor onde o DevFlow está (não sempre o primário — em
                // setup com vários monitores, gravar sempre o primário podia
                // excluir o próprio DevFlow do vídeo se ele estivesse em
                // outro monitor). Mostra tudo que estiver na frente dele
                // também, já que é o monitor inteiro.
                let window = app.get_webview_window("main").ok_or("Janela principal não encontrada.")?;
                let hwnd = window.hwnd().map_err(|e| e.to_string())?;
                let monitor = Window::from_raw_hwnd(hwnd.0 as *mut c_void)
                    .monitor()
                    .map_or_else(|| Monitor::primary().map_err(|e| e.to_string()), Ok)?;
                let settings = Settings::new(
                    monitor,
                    CursorCaptureSettings::Default,
                    DrawBorderSettings::Default,
                    SecondaryWindowSettings::Default,
                    MinimumUpdateIntervalSettings::Default,
                    DirtyRegionSettings::Default,
                    ColorFormat::Bgra8,
                    flags,
                );
                Recorder::start_free_threaded(settings).map_err(|e| e.to_string())?
            }
        };

        *guard = Some(RecordingSession { control, paused, path: path.clone() });
        Ok(path)
    }

    pub fn set_paused(app: &tauri::AppHandle, paused: bool) -> Result<(), String> {
        let state = app.state::<RecorderState>();
        let guard = state.0.lock().map_err(|e| e.to_string())?;
        let session = guard.as_ref().ok_or("Nenhuma gravação em andamento.")?;
        session.paused.store(paused, Ordering::Relaxed);
        Ok(())
    }

    pub fn stop(app: &tauri::AppHandle) -> Result<String, String> {
        let state = app.state::<RecorderState>();
        let mut guard = state.0.lock().map_err(|e| e.to_string())?;
        let session = guard.take().ok_or("Nenhuma gravação em andamento.")?;
        session.control.stop().map_err(|e| e.to_string())?;
        Ok(session.path)
    }
}

#[cfg(target_os = "windows")]
pub use windows_impl::RecorderState;

#[cfg(not(target_os = "windows"))]
pub struct RecorderState;

#[cfg(not(target_os = "windows"))]
impl Default for RecorderState {
    fn default() -> Self {
        Self
    }
}

#[tauri::command]
pub fn start_screen_recording(
    app: tauri::AppHandle,
    mode: Option<CaptureMode>,
    region: Option<RegionArg>,
    quality: Option<VideoQuality>,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        windows_impl::start(&app, mode.unwrap_or_default(), region, quality.unwrap_or_default())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, mode, region, quality);
        Err("Gravação de tela nativa só funciona no Windows.".to_string())
    }
}

#[tauri::command]
pub fn pause_screen_recording(app: tauri::AppHandle, paused: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        windows_impl::set_paused(&app, paused)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, paused);
        Err("Gravação de tela nativa só funciona no Windows.".to_string())
    }
}

#[tauri::command]
pub fn stop_screen_recording(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        windows_impl::stop(&app)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = app;
        Err("Gravação de tela nativa só funciona no Windows.".to_string())
    }
}

/// Move o MP4 temporário pro caminho escolhido no diálogo "Salvar como" (que
/// só aparece depois de parar de gravar). Caminhos em volumes diferentes não
/// dá pra "renomear" de verdade — copia e apaga o original nesse caso.
///
/// Se parar bem rápido depois de começar (nenhum frame chegou a tempo do
/// encoder ser criado), o temporário nunca existiu — nesse caso não tem o
/// que mover, mas também não é erro: não tinha nada mesmo pra gravar.
#[tauri::command]
pub fn save_recording(temp_path: String, dest_path: String) -> Result<(), String> {
    if !std::path::Path::new(&temp_path).exists() {
        return Ok(());
    }
    if std::fs::rename(&temp_path, &dest_path).is_err() {
        std::fs::copy(&temp_path, &dest_path).map_err(|e| e.to_string())?;
        std::fs::remove_file(&temp_path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Usuário cancelou o diálogo "Salvar como" — descarta o MP4 temporário (ou
/// não faz nada se ele nunca chegou a existir, ver save_recording acima).
#[tauri::command]
pub fn discard_recording(temp_path: String) -> Result<(), String> {
    if !std::path::Path::new(&temp_path).exists() {
        return Ok(());
    }
    std::fs::remove_file(&temp_path).map_err(|e| e.to_string())
}
