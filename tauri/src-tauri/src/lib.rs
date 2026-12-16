use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Serialize, Deserialize)]
struct WindowSize {
    width: f64,
    height: f64,
}

fn window_state_path(app: &tauri::AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join("window-size.json"))
}

fn load_window_size(app: &tauri::AppHandle) -> (f64, f64) {
    let fallback = (1440.0, 960.0);
    let Some(path) = window_state_path(app) else {
        return fallback;
    };
    let Ok(raw) = fs::read_to_string(path) else {
        return fallback;
    };
    let Ok(size) = serde_json::from_str::<WindowSize>(&raw) else {
        return fallback;
    };
    (
        size.width.clamp(1024.0, 4096.0),
        size.height.clamp(700.0, 3000.0),
    )
}

fn save_window_size(window: &tauri::Window) {
    let app = window.app_handle();
    let Some(path) = window_state_path(app) else {
        return;
    };
    let scale = window.scale_factor().unwrap_or(1.0);
    let Ok(inner) = window.inner_size() else {
        return;
    };
    let logical = inner.to_logical::<f64>(scale);
    let size = WindowSize {
        width: logical.width,
        height: logical.height,
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string(&size) {
        let _ = fs::write(path, json);
    }
}

#[tauri::command]
fn print_document(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        window.print().map_err(|error| error.to_string())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window;
        Err("native print is only available on macOS".into())
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![print_document])
        .setup(|app| {
            // WebView2 的网络盘用户数据目录会报 os error 5；固定放到本机 AppData。
            let data_dir = app.path().app_local_data_dir()?.join("WebView2");
            std::fs::create_dir_all(&data_dir)?;

            let (width, height) = load_window_size(app.handle());
            WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("墨阅")
                .inner_size(width, height)
                .min_inner_size(1024.0, 700.0)
                .resizable(true)
                .disable_drag_drop_handler()
                .data_directory(data_dir)
                .build()?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main"
                && matches!(
                    event,
                    tauri::WindowEvent::CloseRequested { .. } | tauri::WindowEvent::Resized(_)
                )
            {
                save_window_size(window);
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running 墨阅");
}
