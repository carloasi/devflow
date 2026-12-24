// Corta o MP4 gravado e exporta GIF, com o editor de vídeo do próprio Windows
// (Windows.Media.Editing): nada de ffmpeg junto do instalador. Só existe no
// Windows, como a gravação (screen_recorder.rs).

use std::cell::Cell;
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::Manager;

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Serialize, Debug)]
pub struct ExportedFile {
    path: String,
    bytes: u64,
}

/// Trecho do vídeo original (início, fim), em segundos.
type Part = (f64, f64);

type AnyError = Box<dyn std::error::Error + Send + Sync>;

/// Recebe quanto já foi (0 a 100) e devolve erro se a pessoa cancelou.
type OnProgress<'a> = &'a dyn Fn(f64) -> Result<(), AnyError>;

#[cfg(target_os = "windows")]
mod imp {
    use std::collections::HashSet;
    use std::fs::File;
    use std::io::{BufWriter, Write};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Arc;
    use std::time::Duration;

    use color_quant::NeuQuant;
    use gif::{DisposalMethod, Encoder, Frame, Repeat};
    use windows::core::{GUID, HSTRING};
    use windows::Foundation::TimeSpan;
    use windows::Media::Editing::{MediaClip, MediaComposition, MediaTrimmingPreference};
    use windows::Media::MediaProperties::MediaEncodingProfile;
    use windows::Media::Transcoding::TranscodeFailureReason;
    use windows::Storage::FileProperties::VideoOrientation;
    use windows::Storage::StorageFile;
    use windows::Win32::Media::MediaFoundation::{
        IMFSample, MFCreateAttributes, MFCreateMediaType, MFCreateSourceReaderFromURL, MFMediaType_Video, MFStartup,
        MFVideoFormat_RGB32, MFSTARTUP_LITE, MF_MT_DEFAULT_STRIDE, MF_MT_FRAME_SIZE, MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE,
        MF_SOURCE_READERF_ENDOFSTREAM, MF_SOURCE_READER_ENABLE_ADVANCED_VIDEO_PROCESSING,
        MF_SOURCE_READER_FIRST_VIDEO_STREAM, MF_VERSION,
    };
    use windows::Win32::System::Com::StructuredStorage::PROPVARIANT;
    use windows_future::{AsyncOperationProgressHandler, AsyncStatus};

    use super::{AnyError, ExportedFile, OnProgress, Part};

    /// Maior lado que o Windows consegue gravar em MP4 (H.264).
    const MAX_MP4_SIDE: u32 = 4096;
    const TICKS_PER_SEC: f64 = 10_000_000.0;
    /// Largura máxima do GIF: texto ainda legível, arquivo que cabe num bug.
    const MAX_WIDTH: u32 = 960;
    /// Duração de cada quadro do GIF, em centésimos de segundo (10 fps).
    const GIF_DELAY: u16 = 10;
    /// Diferença de cor ignorada: o ruído da compressão do vídeo mexe em toda a
    /// tela a cada quadro, e o GIF ficava enorme com a imagem parada.
    const NOISE: u8 = 8;
    const TRANSPARENT: u8 = 255;

    fn time(seconds: f64) -> TimeSpan {
        TimeSpan { Duration: (seconds * TICKS_PER_SEC) as i64 }
    }

    /// Tamanho da imagem exportada, dado o que está gravado no arquivo.
    fn export_size(width: u32, height: u32, sideways: bool) -> (u32, u32) {
        let (width, height) = if sideways { (height, width) } else { (width, height) };
        let longest = width.max(height);
        if longest <= MAX_MP4_SIDE {
            return (width, height);
        }
        // O codificador só aceita lado par.
        let fit = |side: u32| ((u64::from(side) * u64::from(MAX_MP4_SIDE) / u64::from(longest)) as u32 & !1).max(2);
        (fit(width), fit(height))
    }

    struct Video {
        clip: MediaClip,
        profile: MediaEncodingProfile,
        duration: f64,
    }

    impl Video {
        fn open(path: &str) -> Result<Self, AnyError> {
            let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path))?.join()?;
            let profile = MediaEncodingProfile::CreateFromFileAsync(&file)?.join()?;
            // Celular grava em pé com a imagem deitada e a ordem de girar: sem trocar os
            // lados, ela saía pequena, entre duas faixas pretas.
            let orientation = file.Properties()?.GetVideoPropertiesAsync()?.join()?.Orientation()?;
            let sideways = matches!(orientation, VideoOrientation::Rotate90 | VideoOrientation::Rotate270);
            let video = profile.Video()?;
            let original = (video.Width()?, video.Height()?);
            let size = export_size(original.0, original.1, sideways);
            if size != original {
                video.SetWidth(size.0)?;
                video.SetHeight(size.1)?;
            }
            let clip = MediaClip::CreateFromFileAsync(&file)?.join()?;
            Ok(Self { duration: clip.OriginalDuration()?.Duration as f64 / TICKS_PER_SEC, clip, profile })
        }

        fn gif_size(&self) -> Result<(u32, u32), AnyError> {
            let (width, height) = (self.profile.Video()?.Width()?, self.profile.Video()?.Height()?);
            let gif_width = width.min(MAX_WIDTH);
            // Arredondar pra baixo mudava a proporção, e o Windows completava com uma
            // coluna preta na borda.
            let gif_height = f64::from(height) * f64::from(gif_width) / f64::from(width.max(1));
            Ok((gif_width, gif_height.round().max(1.0) as u32))
        }
    }

    /// Partes dentro do vídeo; recusa se não sobrar nada ou se alguma for curta demais.
    fn valid_parts(parts: &[Part], duration: f64) -> Result<Vec<Part>, AnyError> {
        let parts: Vec<Part> = parts.iter().map(|&(start, end)| (start.max(0.0), end.min(duration))).collect();
        if parts.is_empty() {
            return Err("nenhuma parte do vídeo foi escolhida.".into());
        }
        // A folga é do arredondamento: 0,3 - 0,2 dá um pouco menos que 0,1.
        if parts.iter().any(|(start, end)| end - start < 0.099) {
            return Err("uma das partes escolhidas é curta demais.".into());
        }
        Ok(parts)
    }

    /// Cria `<nome><sufixo>` ao lado do vídeo sem nunca sobrescrever: com o nome
    /// ocupado tenta `-2`, `-3`...
    fn create_beside(source: &str, suffix: &str, extension: &str) -> std::io::Result<(File, PathBuf)> {
        let source = Path::new(source);
        let stem = source.file_stem().unwrap_or_default().to_string_lossy();
        let mut n = 1;
        loop {
            let number = if n == 1 { String::new() } else { format!("-{n}") };
            let path = source.with_file_name(format!("{stem}{suffix}{number}.{extension}"));
            match File::create_new(&path) {
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => n += 1,
                result => return result.map(|file| (file, path)),
            }
        }
    }

    /// Roda `write` num arquivo novo; se falhar, não deixa o arquivo pela metade.
    fn export(
        source: &str,
        suffix: &str,
        extension: &str,
        write: impl FnOnce(File, &Path) -> Result<(), AnyError>,
    ) -> Result<ExportedFile, AnyError> {
        let (file, path) = create_beside(source, suffix, extension)?;
        if let Err(e) = write(file, &path) {
            let _ = std::fs::remove_file(&path);
            return Err(e);
        }
        Ok(ExportedFile { bytes: std::fs::metadata(&path)?.len(), path: path.to_string_lossy().into_owned() })
    }

    pub fn duration(path: &str) -> Result<f64, AnyError> {
        Ok(Video::open(path)?.duration)
    }

    /// MP4 só com as partes escolhidas, uma emendada na outra.
    pub fn trim(path: &str, parts: &[Part], on_progress: OnProgress) -> Result<ExportedFile, AnyError> {
        let video = Video::open(path)?;
        let composition = MediaComposition::new()?;
        for (start, end) in valid_parts(parts, video.duration)? {
            let clip = video.clip.Clone()?;
            clip.SetTrimTimeFromStart(time(start))?;
            clip.SetTrimTimeFromEnd(time(video.duration - end))?;
            composition.Clips()?.Append(&clip)?;
        }
        export(path, "-corte", "mp4", |file, dest| {
            drop(file); // quem escreve é o Windows, pelo caminho
            let dest = StorageFile::GetFileFromPathAsync(&HSTRING::from(dest))?.join()?;
            let render = composition.RenderToFileWithProfileAsync(
                &dest,
                MediaTrimmingPreference::Precise,
                &video.profile,
            )?;
            let percent = Arc::new(AtomicU64::new(0));
            let latest = percent.clone();
            render.SetProgress(&AsyncOperationProgressHandler::new(move |_, value: windows::core::Ref<f64>| {
                latest.store(value.to_bits(), Ordering::Relaxed);
                Ok(())
            }))?;
            while render.Status()? == AsyncStatus::Started {
                if let Err(e) = on_progress(f64::from_bits(percent.load(Ordering::Relaxed))) {
                    render.Cancel()?;
                    // Só depois de parar de verdade o Windows solta o arquivo.
                    while render.Status()? == AsyncStatus::Started {
                        std::thread::sleep(Duration::from_millis(50));
                    }
                    return Err(e);
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            let reason = render.join()?;
            if reason != TranscodeFailureReason::None {
                return Err(format!("o Windows não conseguiu gerar o vídeo (código {}).", reason.0).into());
            }
            Ok(())
        })
    }

    /// GIF só com as partes escolhidas, uma emendada na outra.
    pub fn gif(path: &str, parts: &[Part], on_progress: OnProgress) -> Result<ExportedFile, AnyError> {
        let video = Video::open(path)?;
        let parts = valid_parts(parts, video.duration)?;
        let (width, height) = video.gif_size()?;
        let step = i64::from(GIF_DELAY) * 100_000; // centésimos de segundo em ticks de 100ns
        export(path, "", "gif", |file, _| {
            let mut gif = GifWriter::new(BufWriter::new(file), u16::try_from(width)?, u16::try_from(height)?)?;
            let total: f64 = parts.iter().map(|(start, end)| end - start).sum();
            let mut before = 0.0;
            for (start, end) in parts {
                let first = time(start).Duration;
                let count = ((time(end).Duration - first + step / 2) / step).max(1);
                let mut shown = None;
                let mut done = 0;
                // Um quadro vale até chegar o próximo.
                read_frames(path, (width, height), first, |frame, at| {
                    let seconds = (at - first) as f64 / TICKS_PER_SEC;
                    on_progress((before + seconds.clamp(0.0, end - start)) / total * 100.0)?;
                    let until = ((at - first + step - 1) / step).clamp(done, count);
                    if let (Some(shown), true) = (&shown, until > done) {
                        gif.push(&rgba(shown)?, until - done)?;
                        done = until;
                    }
                    shown = Some(frame);
                    Ok(done < count)
                })?;
                if done < count {
                    gif.push(&rgba(&shown.ok_or("nenhum quadro no trecho escolhido.")?)?, count - done)?;
                }
                before += end - start;
            }
            gif.finish()
        })
    }

    /// Lê os quadros em ordem, a partir do que está na tela em `from` (ticks), já em
    /// `size`, até `on_frame` devolver `false`. Pedir um por um pelo
    /// `GetThumbnailAsync` ficava várias vezes mais lento que o próprio vídeo.
    fn read_frames(
        path: &str,
        (width, height): (u32, u32),
        from: i64,
        mut on_frame: impl FnMut(VideoFrame, i64) -> Result<bool, AnyError>,
    ) -> Result<(), AnyError> {
        const STREAM: u32 = MF_SOURCE_READER_FIRST_VIDEO_STREAM.0 as u32;
        // SAFETY: chamadas COM, com ponteiros locais.
        unsafe {
            // Conta por processo; sem MFShutdown porque o gravador usa a mesma.
            MFStartup(MF_VERSION, MFSTARTUP_LITE)?;
            let mut attributes = None;
            MFCreateAttributes(&mut attributes, 1)?;
            let attributes = attributes.ok_or("Media Foundation indisponível.")?;
            attributes.SetUINT32(&MF_SOURCE_READER_ENABLE_ADVANCED_VIDEO_PROCESSING, 1)?;
            let reader = MFCreateSourceReaderFromURL(&HSTRING::from(path), &attributes)?;
            let format = MFCreateMediaType()?;
            format.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
            format.SetGUID(&MF_MT_SUBTYPE, &MFVideoFormat_RGB32)?;
            format.SetUINT64(&MF_MT_FRAME_SIZE, u64::from(width) << 32 | u64::from(height))?;
            reader.SetCurrentMediaType(STREAM, None, &format)?;
            // Para no quadro-chave anterior a `from`.
            reader.SetCurrentPosition(&GUID::zeroed(), &PROPVARIANT::from(from))?;
            // Negativo = linhas de baixo pra cima.
            let stride = reader.GetCurrentMediaType(STREAM)?.GetUINT32(&MF_MT_DEFAULT_STRIDE).unwrap_or(0) as i32;

            loop {
                let (mut flags, mut at, mut sample) = (0, 0, None);
                reader.ReadSample(STREAM, 0, None, Some(&mut flags), Some(&mut at), Some(&mut sample))?;
                if flags & MF_SOURCE_READERF_ENDOFSTREAM.0 as u32 != 0 {
                    return Ok(());
                }
                let Some(sample) = sample else { continue };
                if !on_frame(VideoFrame { sample, row: width as usize * 4, bottom_up: stride < 0 }, at)? {
                    return Ok(());
                }
            }
        }
    }

    /// Quadro ainda no formato do Windows: o vídeo tem 30 por segundo e o GIF usa
    /// 10, então só converte (ver `rgba`) o que for usar.
    struct VideoFrame {
        sample: IMFSample,
        row: usize,
        bottom_up: bool,
    }

    fn rgba(frame: &VideoFrame) -> Result<Vec<u8>, AnyError> {
        // SAFETY: o buffer só é lido entre Lock e Unlock, no tamanho que o Lock informou.
        let mut rgba = unsafe {
            let buffer = frame.sample.ConvertToContiguousBuffer()?;
            let (mut data, mut length) = (std::ptr::null_mut(), 0);
            buffer.Lock(&mut data, None, Some(&mut length))?;
            let copy = std::slice::from_raw_parts(data, length as usize).to_vec();
            buffer.Unlock()?;
            copy
        };
        for pixel in rgba.chunks_exact_mut(4) {
            pixel.swap(0, 2); // vem em BGR
        }
        if frame.bottom_up {
            rgba = rgba.chunks(frame.row).rev().flatten().copied().collect();
        }
        Ok(rgba)
    }

    type Rgb = [u8; 3];

    /// Maior diferença entre os três canais.
    fn distance(a: Rgb, b: Rgb) -> u8 {
        a[0].abs_diff(b[0]).max(a[1].abs_diff(b[1])).max(a[2].abs_diff(b[2]))
    }

    /// As até 255 cores de um quadro (a 256ª, `TRANSPARENT`, é "não mudou").
    struct Palette {
        colors: Vec<Rgb>,
        /// Cor mais próxima já calculada, por cor arredondada pra 6 bits por canal:
        /// sem isto, cada pixel comparava com a paleta inteira.
        cache: Vec<Option<u8>>,
    }

    impl Palette {
        fn new(pixels: &[(usize, Rgb)]) -> Self {
            let mut distinct = HashSet::new();
            let few = pixels.iter().all(|(_, color)| {
                distinct.insert(*color);
                distinct.len() <= usize::from(TRANSPARENT)
            });
            let colors = if few {
                distinct.into_iter().collect()
            } else {
                let rgba: Vec<u8> = pixels.iter().flat_map(|(_, [r, g, b])| [*r, *g, *b, 255]).collect();
                let map = NeuQuant::new(10, usize::from(TRANSPARENT), &rgba).color_map_rgb();
                map.chunks_exact(3).map(|c| [c[0], c[1], c[2]]).collect()
            };
            Self { colors, cache: vec![None; 1 << 18] }
        }

        fn nearest(&mut self, color: Rgb) -> u8 {
            let key = color.iter().fold(0, |key, c| key << 6 | usize::from(c >> 2));
            *self.cache[key].get_or_insert_with(|| {
                let best = self.colors.iter().enumerate().min_by_key(|(_, c)| distance(color, **c));
                best.map_or(0, |(i, _)| i as u8)
            })
        }
    }

    /// GIF que guarda só o que mudou de um quadro pro outro: numa gravação de tela
    /// quase tudo fica parado, e é isso que deixa o arquivo pequeno pra anexar.
    struct GifWriter<W: Write> {
        encoder: Encoder<W>,
        width: u16,
        height: u16,
        /// O que está na tela agora. A comparação é com isto, e não com o quadro
        /// anterior, senão uma mudança lenta nunca passava do `NOISE`.
        shown: Vec<Rgb>,
        /// Espera o próximo quadro: se ele for igual, este só dura mais.
        pending: Option<Frame<'static>>,
    }

    impl<W: Write> GifWriter<W> {
        fn new(out: W, width: u16, height: u16) -> Result<Self, AnyError> {
            let mut encoder = Encoder::new(out, width, height, &[])?;
            encoder.set_repeat(Repeat::Infinite)?;
            Ok(Self { encoder, width, height, shown: Vec::new(), pending: None })
        }

        /// Mostra `rgba` por `steps` quadros do GIF.
        fn push(&mut self, rgba: &[u8], steps: i64) -> Result<(), AnyError> {
            if rgba.len() != usize::from(self.width) * usize::from(self.height) * 4 {
                return Err("quadro do vídeo com tamanho inesperado.".into());
            }
            let delay = u16::try_from(steps * i64::from(GIF_DELAY)).unwrap_or(u16::MAX);
            match self.changes(rgba) {
                Some(mut frame) => {
                    frame.delay = delay;
                    if let Some(previous) = self.pending.replace(frame) {
                        self.encoder.write_frame(&previous)?;
                    }
                }
                None => {
                    if let Some(pending) = &mut self.pending {
                        pending.delay = pending.delay.saturating_add(delay);
                    }
                }
            }
            Ok(())
        }

        /// Quadro só com o retângulo que mudou, e transparente no que está igual.
        fn changes(&mut self, rgba: &[u8]) -> Option<Frame<'static>> {
            let first = self.shown.is_empty();
            if first {
                self.shown = vec![[0; 3]; rgba.len() / 4];
            }
            let changed: Vec<(usize, Rgb)> = rgba
                .chunks_exact(4)
                .map(|p| [p[0], p[1], p[2]])
                .enumerate()
                .filter(|&(i, new)| first || distance(new, self.shown[i]) > NOISE)
                .collect();

            let width = usize::from(self.width);
            let mut palette = Palette::new(&changed);
            let mut patch = vec![TRANSPARENT; self.shown.len()];
            let (mut left, mut top, mut right, mut bottom) = (usize::MAX, usize::MAX, 0, 0);
            for (i, new) in changed {
                let index = palette.nearest(new);
                let color = palette.colors[usize::from(index)];
                // Cada quadro tem a sua paleta: sem isto, a de um quadro com outras
                // cores estragava pixels que já estavam bons.
                if !first && distance(new, color) >= distance(new, self.shown[i]) {
                    continue;
                }
                self.shown[i] = color;
                patch[i] = index;
                let (x, y) = (i % width, i / width);
                (left, right) = (left.min(x), right.max(x));
                (top, bottom) = (top.min(y), bottom.max(y));
            }
            if left == usize::MAX {
                return None;
            }
            let area: Vec<u8> =
                (top..=bottom).flat_map(|y| &patch[y * width + left..=y * width + right]).copied().collect();
            Some(Frame {
                left: left as u16,
                top: top as u16,
                width: (right - left + 1) as u16,
                height: (bottom - top + 1) as u16,
                dispose: DisposalMethod::Keep,
                transparent: Some(TRANSPARENT),
                palette: Some(palette.colors.concat()),
                buffer: area.into(),
                ..Frame::default()
            })
        }

        fn finish(mut self) -> Result<(), AnyError> {
            if let Some(last) = self.pending.take() {
                self.encoder.write_frame(&last)?;
            }
            self.encoder.into_inner()?.flush()?;
            Ok(())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn gif_junta_quadros_iguais_e_guarda_so_o_que_mudou() {
            let (w, h) = (4usize, 3usize);
            let still = [200, 100, 50, 255].repeat(w * h);
            let mut noisy = still.clone();
            noisy[0] += NOISE; // ruído: não conta como mudança
            let mut changed = still.clone();
            let at = (w + 2) * 4; // x=2, y=1
            changed[at..at + 4].copy_from_slice(&[0, 0, 255, 255]);

            let mut bytes = Vec::new();
            let mut gif = GifWriter::new(&mut bytes, w as u16, h as u16).unwrap();
            for frame in [&still, &noisy, &changed] {
                gif.push(frame, 1).unwrap();
            }
            assert!(gif.push(&still[4..], 1).is_err());
            gif.finish().unwrap();

            let mut options = gif::DecodeOptions::new();
            options.set_color_output(gif::ColorOutput::RGBA);
            let mut decoder = options.read_info(&bytes[..]).unwrap();
            let first = decoder.read_next_frame().unwrap().unwrap().clone();
            assert_eq!((first.width, first.height, first.delay), (4, 3, 2 * GIF_DELAY));
            let second = decoder.read_next_frame().unwrap().unwrap().clone();
            assert_eq!((second.left, second.top, second.width, second.height), (2, 1, 1, 1));
            assert_eq!(second.buffer[..], [0, 0, 255, 255]);
            assert!(decoder.read_next_frame().unwrap().is_none());
        }

        #[test]
        fn exportar_nunca_sobrescreve_e_falha_nao_deixa_arquivo() {
            let dir = std::env::temp_dir().join(format!("devflow-edit-{}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let source = dir.join("video.mp4").to_string_lossy().into_owned();
            let name = |e: ExportedFile| Path::new(&e.path).file_name().unwrap().to_string_lossy().into_owned();
            assert_eq!(name(export(&source, "-corte", "mp4", |_, _| Ok(())).unwrap()), "video-corte.mp4");
            assert_eq!(name(export(&source, "-corte", "mp4", |_, _| Ok(())).unwrap()), "video-corte-2.mp4");
            assert!(export(&source, "", "gif", |_, _| Err("falhou".into())).is_err());
            assert!(!dir.join("video.gif").exists());
            std::fs::remove_dir_all(&dir).unwrap();
        }

        #[test]
        fn tamanho_gira_video_de_celular_e_cabe_no_limite_do_windows() {
            assert_eq!(export_size(1920, 1080, false), (1920, 1080));
            assert_eq!(export_size(1920, 1080, true), (1080, 1920));
            assert_eq!(export_size(5120, 1440, false), (4096, 1152));
            assert_eq!(export_size(4500, 3001, true), (2730, 4096));
        }

        #[test]
        fn partes_ficam_dentro_do_video_e_recusa_as_curtas_demais() {
            assert_eq!(valid_parts(&[(-1.0, 2.0), (8.0, 99.0)], 10.0).unwrap(), [(0.0, 2.0), (8.0, 10.0)]);
            assert!(valid_parts(&[(0.2, 0.3)], 10.0).is_ok());
            assert!(valid_parts(&[], 10.0).is_err());
            assert!(valid_parts(&[(0.0, 2.0), (3.0, 3.0)], 10.0).is_err());
        }

        /// Com um vídeo de verdade: `DEVFLOW_VIDEO=C:\...\video.mp4 cargo test
        /// corta_e_exporta -- --ignored --nocapture` e confira os arquivos.
        #[test]
        #[ignore]
        fn corta_e_exporta_um_video_real() {
            let path = std::env::var("DEVFLOW_VIDEO").unwrap();
            let highest = std::cell::Cell::new(0.0f64);
            let on_progress = |percent: f64| {
                assert!((0.0..=100.0).contains(&percent), "{percent}");
                highest.set(highest.get().max(percent));
                Ok(())
            };
            let started = std::time::Instant::now();
            let cut = trim(&path, &[(1.3, 3.3), (5.0, 6.0)], &on_progress).unwrap();
            println!("{cut:?} em {:?}", started.elapsed());
            assert!((duration(&cut.path).unwrap() - 3.0).abs() < 0.15);
            let started = std::time::Instant::now();
            println!("MP4 chegou a {}%", highest.replace(0.0));
            println!("{:?} em {:?}", gif(&path, &[(0.0, 2.0), (4.0, 10.0)], &on_progress).unwrap(), started.elapsed());
            assert!(highest.get() > 90.0);

            // Cancelar no meio para logo e não deixa arquivo.
            let files = || std::fs::read_dir(Path::new(&path).parent().unwrap()).unwrap().count();
            let before = files();
            for export in [trim, gif] {
                let started = std::time::Instant::now();
                let canceled = export(&path, &[(0.0, 10.0)], &|percent| {
                    if percent > 5.0 { Err("cancelado".into()) } else { Ok(()) }
                });
                println!("cancelado em {:?}: {canceled:?}", started.elapsed());
                assert_eq!(canceled.unwrap_err().to_string(), "cancelado");
                assert_eq!(files(), before);
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
mod imp {
    use super::{AnyError, ExportedFile, OnProgress, Part};

    const UNSUPPORTED: &str = "Editar vídeo só funciona no Windows.";

    pub fn duration(_: &str) -> Result<f64, AnyError> {
        Err(UNSUPPORTED.into())
    }

    pub fn trim(_: &str, _: &[Part], _: OnProgress) -> Result<ExportedFile, AnyError> {
        Err(UNSUPPORTED.into())
    }

    pub fn gif(_: &str, _: &[Part], _: OnProgress) -> Result<ExportedFile, AnyError> {
        Err(UNSUPPORTED.into())
    }
}

// `async`: comando comum roda na thread da interface, e exportar leva segundos.

/// Devolve a duração (segundos) e deixa a tela tocar este vídeo, e só ele, pelo
/// asset protocol (o escopo fixo no tauri.conf.json é vazio).
#[tauri::command(async)]
pub fn open_video(app: tauri::AppHandle, path: String) -> Result<f64, String> {
    if !std::path::Path::new(&path).extension().is_some_and(|e| e.eq_ignore_ascii_case("mp4")) {
        return Err("só dá pra abrir vídeos MP4.".into());
    }
    let duration = imp::duration(&path).map_err(|e| e.to_string())?;
    app.asset_protocol_scope().allow_file(&path).map_err(|e| e.to_string())?;
    Ok(duration)
}

/// A tela só exporta um por vez, então um aviso só basta.
static CANCELED: AtomicBool = AtomicBool::new(false);

/// Roda a exportação avisando a tela a cada 1%. `None` = a pessoa cancelou.
fn run_export(
    progress: Channel<u32>,
    export: impl FnOnce(OnProgress) -> Result<ExportedFile, AnyError>,
) -> Result<Option<ExportedFile>, String> {
    CANCELED.store(false, Ordering::Relaxed);
    let sent = Cell::new(0);
    let result = export(&|percent| {
        if CANCELED.load(Ordering::Relaxed) {
            return Err("cancelado".into());
        }
        let percent = percent as u32;
        if percent > sent.replace(percent) {
            let _ = progress.send(percent);
        }
        Ok(())
    });
    match result {
        Err(_) if CANCELED.load(Ordering::Relaxed) => Ok(None),
        result => result.map(Some).map_err(|e| e.to_string()),
    }
}

#[tauri::command(async)]
pub fn trim_video(path: String, parts: Vec<Part>, progress: Channel<u32>) -> Result<Option<ExportedFile>, String> {
    run_export(progress, |on_progress| imp::trim(&path, &parts, on_progress))
}

#[tauri::command(async)]
pub fn export_gif(path: String, parts: Vec<Part>, progress: Channel<u32>) -> Result<Option<ExportedFile>, String> {
    run_export(progress, |on_progress| imp::gif(&path, &parts, on_progress))
}

#[tauri::command]
pub fn cancel_export() {
    CANCELED.store(true, Ordering::Relaxed);
}

/// Copia o ARQUIVO, como o Ctrl+C do Explorer: copiado como imagem, o GIF colava
/// parado.
#[tauri::command(async)]
pub fn copy_exported_file(path: String) -> Result<(), String> {
    let is_export = std::path::Path::new(&path)
        .extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("gif") || e.eq_ignore_ascii_case("mp4"));
    if !is_export {
        return Err("só dá pra copiar vídeos e GIFs.".into());
    }
    arboard::Clipboard::new().and_then(|mut clipboard| clipboard.set().file_list(&[path])).map_err(|e| e.to_string())
}
