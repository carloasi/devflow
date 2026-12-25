//! Notificação do Windows. A do navegador (`new Notification`) não serve: o
//! WebView2 nega a permissão na hora, sem perguntar, e nada nunca aparecia.

#[tauri::command]
pub fn show_os_notification(app: tauri::AppHandle, title: String, body: String) -> Result<(), String> {
    #[cfg(windows)]
    return windows_toast::show(app, &title, &body).map_err(|e| e.to_string());
    #[cfg(not(windows))]
    {
        let _ = (app, title, body);
        Ok(())
    }
}

#[cfg(windows)]
mod windows_toast {
    use std::sync::Mutex;
    use tauri::{AppHandle, Emitter, Manager};
    use windows::core::{IInspectable, Result, HSTRING};
    use windows::Foundation::TypedEventHandler;
    use windows::UI::Notifications::{ToastNotification, ToastNotificationManager, ToastTemplateType};

    // O clique só chega enquanto o objeto existir.
    static LAST: Mutex<Option<ToastNotification>> = Mutex::new(None);

    pub fn show(app: AppHandle, title: &str, body: &str) -> Result<()> {
        let xml = ToastNotificationManager::GetTemplateContent(ToastTemplateType::ToastText02)?;
        let texts = xml.GetElementsByTagName(&HSTRING::from("text"))?;
        // CreateTextNode escapa: o texto vem de mensagens de commit de outras pessoas.
        for (i, text) in [title, body].into_iter().enumerate() {
            texts.Item(i as u32)?.AppendChild(&xml.CreateTextNode(&HSTRING::from(text))?)?;
        }
        let toast = ToastNotification::CreateToastNotification(&xml)?;
        // O atalho que o instalador cria leva este mesmo id; sem ele (app nunca
        // instalado nesta máquina) o Windows aceita e não mostra nada.
        let id = HSTRING::from(app.config().identifier.as_str());
        toast.Activated(&TypedEventHandler::<ToastNotification, IInspectable>::new(move |_, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
            let _ = app.emit("os-notification-clicked", ());
            Ok(())
        }))?;
        ToastNotificationManager::CreateToastNotifierWithId(&id)?.Show(&toast)?;
        if let Ok(mut last) = LAST.lock() {
            *last = Some(toast);
        }
        Ok(())
    }
}
