// Gravação de tela sem o seletor do Windows: captura a própria janela do app
// via Windows Graphics Capture (crate windows-capture) e grava direto em MP4
// (Media Foundation) — nada passa pelo getDisplayMedia/MediaRecorder do
// WebView2, então não aparece o picker do Chromium nem depende do WebView2
// saber gravar MP4. Só existe no Windows (ver Cargo.toml); nas outras
// plataformas os comandos devolvem erro sem tocar em nada, no mesmo padrão
// do get_windows_user_photo em user_photo.rs.

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use tauri::Manager;

/// Região (em px físicos, já escalados pelo devicePixelRatio no frontend) a
/// recortar de cada frame. Sem isso, grava a janela/tela inteira.
#[derive(Deserialize, Clone, Copy, Debug, PartialEq)]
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

/// Relógio do vídeo: só anda enquanto não está pausado. Não dá pra medir a
/// pausa pelos frames — com a tela parada a captura não entrega nenhum, e a
/// pausa inteira virava um quadro congelado no MP4.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
struct ActiveClock {
    started: Instant,
    paused_total: Duration,
    paused_since: Option<Instant>,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
impl ActiveClock {
    /// Nasce pausado — ver `start_screen_recording`.
    fn new(now: Instant) -> Self {
        Self { started: now, paused_total: Duration::ZERO, paused_since: Some(now) }
    }

    fn set_paused(&mut self, paused: bool, now: Instant) {
        if paused {
            self.paused_since.get_or_insert(now);
        } else if let Some(since) = self.paused_since.take() {
            self.paused_total += now - since;
        }
    }

    /// Tempo gravado até `now`, em ticks de 100ns (unidade da Media Foundation).
    fn ticks(&self, now: Instant) -> i64 {
        let active = self.paused_since.unwrap_or(now) - self.started - self.paused_total;
        (active.as_nanos() / 100) as i64
    }
}

/// Área a gravar dentro de um frame `frame_w`x`frame_h`. O que passa da borda
/// (1px de arredondamento já basta) é cortado — nunca cai pra "grava tudo", que
/// mostraria o que a pessoa deixou de fora. Lados pares: o H.264 guarda a cor em
/// blocos de 2x2.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn resolve_region(region: Option<RegionArg>, frame_w: u32, frame_h: u32) -> Option<RegionArg> {
    let r = region.unwrap_or(RegionArg { x: 0, y: 0, width: frame_w, height: frame_h });
    let width = r.width.min(frame_w.saturating_sub(r.x)) & !1;
    let height = r.height.min(frame_h.saturating_sub(r.y)) & !1;
    (width > 0 && height > 0).then_some(RegionArg { x: r.x, y: r.y, width, height })
}

/// Um quadro do vídeo (30 fps), em ticks de 100ns.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
const FRAME_TICKS: i64 = 333_333;

/// Com a tela parada não chega quadro, e o Windows preenche o buraco com o
/// PRÓXIMO: a mudança aparecia no vídeo segundos antes de acontecer. Devolve até
/// quando repetir o quadro antigo, se houve buraco.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn still_until(last: Option<i64>, now: i64) -> Option<i64> {
    (now - last? > 2 * FRAME_TICKS).then_some(now - FRAME_TICKS)
}

/// Copia as linhas de `src` (de cima pra baixo, com o padding do DirectX) pra
/// `out` de baixo pra cima, como o `send_frame_buffer` espera — sem inverter, o
/// vídeo sai de cabeça pra baixo. `out` tem sempre o tamanho do vídeo: se `src`
/// for menor (janela encolheu durante a gravação), o resto fica preto.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn copy_flipped(src: &[u8], row_pitch: usize, src_size: (u32, u32), out_size: (u32, u32), out: &mut Vec<u8>) {
    let (src_w, src_h) = (src_size.0.min(out_size.0) as usize, src_size.1.min(out_size.1) as usize);
    let (out_w, out_h) = (out_size.0 as usize, out_size.1 as usize);
    out.resize(out_w * out_h * 4, 0);
    if src_w < out_w || src_h < out_h {
        out.fill(0);
    }
    for y in 0..src_h {
        let dst = (out_h - 1 - y) * out_w * 4;
        out[dst..dst + src_w * 4].copy_from_slice(&src[y * row_pitch..y * row_pitch + src_w * 4]);
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use std::ffi::c_void;
    use std::sync::Mutex;
    use std::time::{Duration, Instant};

    use tauri::{Emitter, Manager};
    use windows_capture::capture::{CaptureControl, Context, GraphicsCaptureApiHandler};
    use windows_capture::encoder::{
        AudioSettingsBuilder, ContainerSettingsBuilder, VideoEncoder, VideoSettingsBuilder, VideoSettingsSubType,
    };
    use windows_capture::frame::Frame;
    use windows_capture::graphics_capture_api::{GraphicsCaptureApi, InternalCaptureControl};
    use windows_capture::monitor::Monitor;
    use windows_capture::settings::{
        ColorFormat, CursorCaptureSettings, DirtyRegionSettings, DrawBorderSettings, GraphicsCaptureItemType,
        MinimumUpdateIntervalSettings, SecondaryWindowSettings, Settings,
    };
    use windows_capture::window::Window;

    use super::{
        copy_flipped, resolve_region, still_until, ActiveClock, CaptureMode, PendingVideo, RegionArg, VideoQuality,
    };

    type RecorderError = Box<dyn std::error::Error + Send + Sync>;

    pub struct RecorderFlags {
        path: String,
        region: Option<RegionArg>,
        quality: VideoQuality,
        /// A captura acabou sem ninguém mandar parar: a tela precisa saber.
        on_ended: Box<dyn Fn() + Send>,
    }

    pub struct Recorder {
        // Criado só quando o primeiro frame chega (dá o width/height reais
        // que o WGC entrega, que não necessariamente batem com GetWindowRect).
        encoder: Option<VideoEncoder>,
        path: String,
        region: Option<RegionArg>,
        quality: VideoQuality,
        clock: ActiveClock,
        // Área fixada no primeiro frame: o tamanho do vídeo não pode mudar no
        // meio, mesmo que a janela mude.
        area: Option<RegionArg>,
        // Último frame, já no formato do encoder. Reenviado ao pausar, retomar
        // e parar: com a tela parada não chega frame novo, e sem isso o fim do
        // vídeo era cortado.
        last_frame: Vec<u8>,
        last_ticks: Option<i64>,
        outcome: Option<Result<(), String>>,
        on_ended: Box<dyn Fn() + Send>,
    }

    impl Recorder {
        fn send_last_frame(&mut self) -> Result<(), RecorderError> {
            self.send_last_frame_at(self.clock.ticks(Instant::now()))
        }

        fn send_last_frame_at(&mut self, ticks: i64) -> Result<(), RecorderError> {
            let Some(encoder) = self.encoder.as_mut() else { return Ok(()) };
            // Sempre crescente: pausar e retomar mandam dois frames no mesmo
            // instante do relógio.
            let ticks = ticks.max(self.last_ticks.map_or(0, |t| t + 10_000));
            if let Err(e) = encoder.send_frame_buffer(&self.last_frame, ticks) {
                return Err(self.fail(e.to_string()));
            }
            self.last_ticks = Some(ticks);
            Ok(())
        }

        /// Encoder morto: guarda o erro pra retomar/parar não dizerem que deu certo.
        fn fail(&mut self, message: String) -> RecorderError {
            self.encoder = None;
            self.outcome = Some(Err(message.clone()));
            (self.on_ended)();
            message.into()
        }

        fn create_encoder(&mut self, frame_w: u32, frame_h: u32) -> Result<RegionArg, RecorderError> {
            let area = resolve_region(self.region, frame_w, frame_h).ok_or("a área escolhida está fora da tela.")?;
            self.encoder = Some(VideoEncoder::new(
                VideoSettingsBuilder::new(area.width, area.height)
                    .sub_type(VideoSettingsSubType::H264)
                    .bitrate(self.quality.bitrate())
                    .frame_rate(30),
                AudioSettingsBuilder::default().disabled(true),
                ContainerSettingsBuilder::default(),
                &self.path,
            )?);
            Ok(area)
        }

        fn set_paused(&mut self, paused: bool) -> Result<(), RecorderError> {
            if let Some(Err(e)) = &self.outcome {
                return Err(e.clone().into());
            }
            if paused == self.clock.paused_since.is_some() {
                return Ok(());
            }
            if paused {
                self.send_last_frame()?;
            }
            self.clock.set_paused(paused, Instant::now());
            if !paused {
                self.send_last_frame()?;
            }
            Ok(())
        }

        /// Fecha o MP4 (uma vez só; depois repete o resultado). Sem chamar o
        /// `finish()` do encoder ele até fecha no Drop, mas engole o erro — e a
        /// tela dizia "Vídeo salvo" pra um arquivo vazio.
        fn finish(&mut self) -> Result<(), String> {
            if self.outcome.is_none() {
                self.outcome = Some(self.close().map_err(|e| e.to_string()));
            }
            self.outcome.clone().unwrap_or(Ok(()))
        }

        fn close(&mut self) -> Result<(), RecorderError> {
            if self.clock.paused_since.is_none() {
                self.send_last_frame()?;
            }
            self.encoder.take().ok_or("nenhum quadro foi gravado.")?.finish()?;
            Ok(())
        }
    }

    impl GraphicsCaptureApiHandler for Recorder {
        type Flags = RecorderFlags;
        type Error = RecorderError;

        fn new(ctx: Context<Self::Flags>) -> Result<Self, Self::Error> {
            Ok(Self {
                encoder: None,
                path: ctx.flags.path,
                region: ctx.flags.region,
                quality: ctx.flags.quality,
                clock: ActiveClock::new(Instant::now()),
                area: None,
                last_frame: Vec::new(),
                last_ticks: None,
                outcome: None,
                on_ended: ctx.flags.on_ended,
            })
        }

        fn on_frame_arrived(
            &mut self,
            frame: &mut Frame,
            _capture_control: InternalCaptureControl,
        ) -> Result<(), Self::Error> {
            if self.outcome.is_some() {
                return Ok(());
            }
            let (frame_w, frame_h) = (frame.width(), frame.height());
            let area = match self.area {
                Some(area) => area,
                None => {
                    let area = self.create_encoder(frame_w, frame_h).map_err(|e| self.fail(e.to_string()))?;
                    *self.area.insert(area)
                }
            };

            // Antes de trocar o `last_frame`: é ele que estava na tela até agora.
            if self.clock.paused_since.is_none() {
                if let Some(ticks) = still_until(self.last_ticks, self.clock.ticks(Instant::now())) {
                    self.send_last_frame_at(ticks)?;
                }
            }

            // Passa pelo buffer (não pelo `send_frame` com a textura direto da
            // GPU) porque só o `send_frame_buffer` aceita um timestamp explícito.
            let out_size = (area.width, area.height);
            match resolve_region(Some(area), frame_w, frame_h) {
                Some(visible) => {
                    let mut buffer = frame
                        .buffer_crop(visible.x, visible.y, visible.x + visible.width, visible.y + visible.height)
                        .inspect_err(|_| (self.on_ended)())?;
                    let row_pitch = buffer.row_pitch() as usize;
                    let size = (visible.width, visible.height);
                    copy_flipped(buffer.as_raw_buffer(), row_pitch, size, out_size, &mut self.last_frame);
                }
                None => copy_flipped(&[], 0, (0, 0), out_size, &mut self.last_frame),
            }

            // Pausado: guarda o frame (é o que aparece ao retomar, se a tela
            // não mudar mais), mas não manda pro vídeo.
            if self.clock.paused_since.is_some() {
                return Ok(());
            }
            self.send_last_frame()
        }

        fn on_closed(&mut self) -> Result<(), Self::Error> {
            // Janela fechou (ou o monitor foi desligado) com a gravação ainda em
            // aberto — finaliza o arquivo mesmo assim, senão o MP4 fica
            // corrompido/incompleto.
            if self.last_ticks.is_none() {
                return Err(self.fail("a tela ou a janela a gravar foi desconectada ou fechada.".into()));
            }
            let finished = self.finish();
            (self.on_ended)();
            Ok(finished?)
        }
    }

    type RecorderControl = CaptureControl<Recorder, RecorderError>;

    struct RecordingSession {
        control: RecorderControl,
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

    /// Começa a captura. As duas opções abaixo dão ERRO (não são ignoradas) em
    /// versões do Windows sem suporte, então só liga quando tem.
    fn capture<T: TryInto<GraphicsCaptureItemType> + Send + 'static>(
        item: T,
        hide_border: bool,
        flags: RecorderFlags,
    ) -> Result<RecorderControl, String> {
        let border = if hide_border && GraphicsCaptureApi::is_border_settings_supported().unwrap_or(false) {
            DrawBorderSettings::WithoutBorder
        } else {
            DrawBorderSettings::Default
        };
        // O vídeo é 30fps: sem limite, um monitor de 144Hz mandava 144 cópias
        // da tela por segundo pra fila do encoder, que não tem tamanho máximo.
        // 30ms (não 33) pra não perder o vsync por pouco e cair pra 20fps.
        let interval = if GraphicsCaptureApi::is_minimum_update_interval_supported().unwrap_or(false) {
            MinimumUpdateIntervalSettings::Custom(Duration::from_millis(30))
        } else {
            MinimumUpdateIntervalSettings::Default
        };
        Recorder::start_free_threaded(Settings::new(
            item,
            CursorCaptureSettings::Default,
            border,
            SecondaryWindowSettings::Default,
            interval,
            DirtyRegionSettings::Default,
            ColorFormat::Bgra8,
            flags,
        ))
        .map_err(|e| e.to_string())
    }

    /// Para a captura e fecha o arquivo. Se a captura caiu no meio, ainda
    /// assim fecha o que já foi gravado.
    fn finish(control: RecorderControl) -> Result<(), String> {
        let recorder = control.callback();
        let stopped = control.stop();
        let finished = recorder.lock().finish();
        match (stopped, finished) {
            (Ok(()), finished) => finished,
            (Err(e), Ok(())) => {
                log::warn!("Gravação de tela: a captura caiu antes de parar, o vídeo termina ali: {e}");
                Ok(())
            }
            (Err(e), Err(_)) => Err(e.to_string()),
        }
    }

    pub fn start(
        app: &tauri::AppHandle,
        mode: CaptureMode,
        region: Option<RegionArg>,
        quality: VideoQuality,
        monitor: Option<String>,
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
        let handle = app.clone();
        let on_ended = Box::new(move || {
            let _ = handle.emit("recorder:ended", ());
        });
        let flags = RecorderFlags { path: path.clone(), region, quality, on_ended };

        let control = match mode {
            CaptureMode::Window => {
                let window = app.get_webview_window("main").ok_or("Janela principal não encontrada.")?;
                let hwnd = window.hwnd().map_err(|e| e.to_string())?;
                // HWND tem o mesmo shape (newtype sobre *mut c_void) na
                // versão do crate `windows` que o tauri usa e na que o
                // windows-capture usa — só não é o MESMO tipo Rust (versões
                // diferentes), daí passar o ponteiro cru em vez do HWND em si.
                let capture_window = Window::from_raw_hwnd(hwnd.0 as *mut c_void);
                capture(capture_window, true, flags)?
            }
            CaptureMode::FullScreen => {
                let monitor = match monitor {
                    // Sumiu: erro, e não outra tela, que a pessoa não escolheu mostrar.
                    Some(name) => Monitor::enumerate()
                        .map_err(|e| e.to_string())?
                        .into_iter()
                        .find(|m| m.device_name().is_ok_and(|n| n == name))
                        .ok_or("o monitor escolhido não está mais conectado.")?,
                    // Monitor onde o DevFlow está (não sempre o primário — em
                    // setup com vários monitores, gravar sempre o primário podia
                    // excluir o próprio DevFlow do vídeo se ele estivesse em
                    // outro monitor). Mostra tudo que estiver na frente dele
                    // também, já que é o monitor inteiro.
                    None => {
                        let window = app.get_webview_window("main").ok_or("Janela principal não encontrada.")?;
                        let hwnd = window.hwnd().map_err(|e| e.to_string())?;
                        Window::from_raw_hwnd(hwnd.0 as *mut c_void)
                            .monitor()
                            .map_or_else(|| Monitor::primary().map_err(|e| e.to_string()), Ok)?
                    }
                };
                // Com área escolhida, a borda é a nossa, em volta dela: a do Windows
                // contorna o monitor todo e daria a entender que ele todo é gravado.
                capture(monitor, region.is_some(), flags)?
            }
        };

        *guard = Some(RecordingSession { control, path: path.clone() });
        Ok(path)
    }

    pub fn set_paused(app: &tauri::AppHandle, paused: bool) -> Result<(), String> {
        let state = app.state::<RecorderState>();
        let guard = state.0.lock().map_err(|e| e.to_string())?;
        let session = guard.as_ref().ok_or("Nenhuma gravação em andamento.")?;
        let recorder = session.control.callback();
        let result = recorder.lock().set_paused(paused);
        result.map_err(|e| e.to_string())
    }

    /// Ninguém mais manda na gravação: fecha o arquivo e o guarda pra página nova. Se
    /// só estava preparada (na contagem), não há vídeo a guardar.
    pub fn interrupt(app: &tauri::AppHandle) {
        let pending = app.state::<PendingVideo>();
        // Preso até o arquivo fechar: a página nova espera aqui em vez de achar que não há nada.
        let Ok(mut pending) = pending.0.lock() else { return };
        let Some(session) = app.state::<RecorderState>().0.lock().ok().and_then(|mut s| s.take()) else { return };
        let started = session.control.callback().lock().last_ticks.is_some();
        match finish(session.control) {
            Ok(()) if started => *pending = Some(session.path),
            result => {
                log::warn!("Gravação de tela interrompida pela recarga da página, sem vídeo a guardar: {result:?}");
                let _ = std::fs::remove_file(&session.path);
            }
        }
    }

    pub fn stop(app: &tauri::AppHandle) -> Result<String, String> {
        let state = app.state::<RecorderState>();
        let session = state.0.lock().map_err(|e| e.to_string())?.take().ok_or("Nenhuma gravação em andamento.")?;
        finish(session.control).map_err(|e| format!("{e} (arquivo parcial: {})", session.path))?;
        Ok(session.path)
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// Grava a tela de verdade: rode à mão com
        /// `cargo test grava_a_tela -- --ignored --nocapture` e confira o MP4.
        #[test]
        #[ignore]
        fn grava_a_tela_com_area_impar_e_pausa() {
            let wait = |ms| std::thread::sleep(Duration::from_millis(ms));
            let path = temp_file_path();
            let region = Some(RegionArg { x: 11, y: 7, width: 641, height: 361 });
            let flags = RecorderFlags { path: path.clone(), region, quality: VideoQuality::High, on_ended: Box::new(|| {}) };
            let control = capture(Monitor::primary().unwrap(), false, flags).unwrap();
            wait(500);
            control.callback().lock().set_paused(false).unwrap();
            wait(2000);
            control.callback().lock().set_paused(true).unwrap();
            wait(3000);
            control.callback().lock().set_paused(false).unwrap();
            wait(2000);
            let ticks = control.callback().lock().clock.ticks(Instant::now());
            finish(control).unwrap();
            println!("{path}");
            assert!((39_000_000..45_000_000).contains(&ticks), "a pausa entrou no tempo: {ticks}");
            assert!(std::fs::metadata(&path).unwrap().len() > 0);
        }
    }
}

#[cfg(target_os = "windows")]
pub use windows_impl::RecorderState;

/// Vídeo pronto que ainda está no temporário. Se a página recarregar antes de ele ser
/// salvo ou descartado, é por aqui que ela o encontra de novo.
#[derive(Default)]
pub struct PendingVideo(Mutex<Option<String>>);

impl PendingVideo {
    fn set(&self, path: Option<String>) {
        if let Ok(mut pending) = self.0.lock() {
            *pending = path;
        }
    }
}

/// A página principal vai carregar. Se é uma recarga (F5), a que mandava na gravação
/// sumiu: a captura seguia enchendo o disco, a barrinha não respondia, os atalhos
/// globais continuavam presos e a próxima gravação era recusada.
pub fn main_page_loading(app: &tauri::AppHandle) {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let app = app.clone();
    std::thread::spawn(move || {
        for (label, window) in app.webview_windows() {
            if label.starts_with("recorder-") {
                let _ = window.destroy();
            }
        }
        // Só a gravação registra atalho global.
        let _ = app.global_shortcut().unregister_all();
        #[cfg(target_os = "windows")]
        windows_impl::interrupt(&app);
    });
}

#[tauri::command(async)]
pub fn interrupted_recording(pending: tauri::State<'_, PendingVideo>) -> Option<String> {
    pending.0.lock().ok()?.clone()
}

#[cfg(not(target_os = "windows"))]
pub struct RecorderState;

#[cfg(not(target_os = "windows"))]
impl Default for RecorderState {
    fn default() -> Self {
        Self
    }
}

// `async` em todos os comandos: um comando comum roda na thread da interface, e
// abrir/fechar o encoder ou copiar o MP4 pra outro disco travava o app inteiro.
//
// A captura já começa PAUSADA: abrir o encoder leva alguns segundos (~3s
// medidos) e congelava o começo de todo vídeo. O frontend chama isto no início
// da contagem regressiva e grava de verdade com pause_screen_recording(false).
#[tauri::command(async)]
pub fn start_screen_recording(
    app: tauri::AppHandle,
    mode: Option<CaptureMode>,
    region: Option<RegionArg>,
    quality: Option<VideoQuality>,
    monitor: Option<String>,
) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        windows_impl::start(&app, mode.unwrap_or_default(), region, quality.unwrap_or_default(), monitor)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (app, mode, region, quality, monitor);
        Err("Gravação de tela nativa só funciona no Windows.".to_string())
    }
}

#[tauri::command(async)]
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

#[tauri::command(async)]
pub fn stop_screen_recording(app: tauri::AppHandle) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let path = windows_impl::stop(&app)?;
        app.state::<PendingVideo>().set(Some(path.clone()));
        Ok(path)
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
#[tauri::command(async)]
pub fn save_recording(
    temp_path: String,
    dest_path: String,
    pending: tauri::State<'_, PendingVideo>,
) -> Result<(), String> {
    move_video(&temp_path, &dest_path).map_err(|e| e.to_string())?;
    pending.set(None);
    Ok(())
}

fn move_video(temp_path: &str, dest_path: &str) -> std::io::Result<()> {
    if std::fs::rename(temp_path, dest_path).is_ok() {
        return Ok(());
    }
    // Com outro nome até terminar: disco cheio ou rede caindo no meio deixava no
    // destino um MP4 pela metade, com cara de pronto.
    let part = format!("{dest_path}.part");
    if let Err(e) = std::fs::copy(temp_path, &part).and_then(|_| std::fs::rename(&part, dest_path)) {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    // O vídeo já está no destino: sobrar o temporário não é falha.
    let _ = std::fs::remove_file(temp_path);
    Ok(())
}

/// Usuário cancelou o diálogo "Salvar como" — descarta o MP4 temporário (ou
/// não faz nada se ele não existe mais).
#[tauri::command(async)]
pub fn discard_recording(temp_path: String, pending: tauri::State<'_, PendingVideo>) -> Result<(), String> {
    pending.set(None);
    if !std::path::Path::new(&temp_path).exists() {
        return Ok(());
    }
    std::fs::remove_file(&temp_path).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn region(x: u32, y: u32, width: u32, height: u32) -> RegionArg {
        RegionArg { x, y, width, height }
    }

    #[test]
    fn tela_parada_repete_o_quadro_ate_a_mudanca() {
        assert_eq!(still_until(None, 80_000_000), None); // primeiro quadro
        assert_eq!(still_until(Some(0), 400_000), None); // tela em movimento
        assert_eq!(still_until(Some(0), 80_000_000), Some(80_000_000 - FRAME_TICKS));
    }

    #[test]
    fn pausa_nao_conta_no_tempo_do_video() {
        let t0 = Instant::now();
        let at = |s| t0 + Duration::from_secs(s);
        let mut clock = ActiveClock::new(t0 - Duration::from_secs(3)); // nasce pausado
        clock.set_paused(false, t0);
        clock.set_paused(true, at(2));
        assert_eq!(clock.ticks(at(10)), 20_000_000);
        clock.set_paused(true, at(5)); // pausar de novo não reinicia a pausa
        clock.set_paused(false, at(10));
        assert_eq!(clock.ticks(at(11)), 30_000_000);
    }

    #[test]
    fn area_que_passa_da_borda_e_cortada_e_fica_par() {
        assert_eq!(resolve_region(Some(region(900, 0, 101, 500)), 1000, 500), Some(region(900, 0, 100, 500)));
        assert_eq!(resolve_region(Some(region(3, 5, 101, 51)), 1000, 500), Some(region(3, 5, 100, 50)));
        assert_eq!(resolve_region(None, 1001, 501), Some(region(0, 0, 1000, 500)));
        assert_eq!(resolve_region(Some(region(2000, 0, 100, 100)), 1000, 500), None);
    }

    #[test]
    fn falha_ao_salvar_mantem_o_temporario_e_nao_deixa_pedaco() {
        let dir = std::env::temp_dir().join(format!("devflow-teste-salvar-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("ocupado.mp4")).unwrap(); // pasta com o nome do destino: não dá pra trocar
        let path = |name: &str| dir.join(name).to_string_lossy().into_owned();
        std::fs::write(path("temp.mp4"), "video").unwrap();
        assert!(move_video(&path("temp.mp4"), &path("ocupado.mp4")).is_err());
        assert!(std::path::Path::new(&path("temp.mp4")).exists());
        assert!(!std::path::Path::new(&path("ocupado.mp4.part")).exists());
        move_video(&path("temp.mp4"), &path("pronto.mp4")).unwrap();
        assert_eq!(std::fs::read_to_string(path("pronto.mp4")).unwrap(), "video");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn copia_inverte_linhas_tira_padding_e_completa_com_preto() {
        // 1x2 px, com 4 bytes de padding por linha.
        let src = [1, 1, 1, 1, 9, 9, 9, 9, 2, 2, 2, 2, 9, 9, 9, 9];
        let mut out = vec![7; 3];
        copy_flipped(&src, 8, (1, 2), (1, 2), &mut out);
        assert_eq!(out, [2, 2, 2, 2, 1, 1, 1, 1]);
        copy_flipped(&src, 8, (1, 1), (2, 2), &mut out);
        assert_eq!(out, [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0, 0, 0, 0]);
    }
}
