//! Native side of the desktop app. Kept deliberately small: everything that reads
//! mail lives in the TypeScript core. Rust only does what a webview cannot:
//! listen on a loopback port for the OAuth redirect, and use the OS keychain.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use serde::Serialize;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;

const KEYCHAIN_SERVICE: &str = "dev.chatmail.desktop";

#[derive(Default)]
struct OAuthListeners(Mutex<HashMap<u16, TcpListener>>);

#[derive(Serialize)]
struct OAuthResult {
    code: String,
    state: String,
}

/// Binds a loopback port for the OAuth redirect and returns it.
#[tauri::command]
fn oauth_listen(listeners: State<'_, OAuthListeners>) -> Result<u16, String> {
    let listener = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    listeners.0.lock().map_err(|e| e.to_string())?.insert(port, listener);
    Ok(port)
}

/// Waits (up to 5 minutes) for the browser to hit the redirect, then returns `code` and `state`.
#[tauri::command]
async fn oauth_wait(port: u16, listeners: State<'_, OAuthListeners>) -> Result<OAuthResult, String> {
    let listener = listeners
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .remove(&port)
        .ok_or("no listener on that port")?;
    tauri::async_runtime::spawn_blocking(move || accept_redirect(listener))
        .await
        .map_err(|e| e.to_string())?
}

fn accept_redirect(listener: TcpListener) -> Result<OAuthResult, String> {
    // Poll so the 5-minute timeout holds even if the browser never comes back.
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let deadline = std::time::Instant::now() + Duration::from_secs(300);
    loop {
        let mut stream = match listener.accept() {
            Ok((stream, _)) => stream,
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                if std::time::Instant::now() > deadline {
                    return Err("sign-in timed out".into());
                }
                std::thread::sleep(Duration::from_millis(200));
                continue;
            }
            Err(e) => return Err(e.to_string()),
        };
        stream.set_nonblocking(false).ok();
        stream.set_read_timeout(Some(Duration::from_secs(10))).ok();
        let mut request_line = String::new();
        BufReader::new(&stream).read_line(&mut request_line).map_err(|e| e.to_string())?;
        let path = request_line.split_whitespace().nth(1).unwrap_or("/");
        let url = url::Url::parse(&format!("http://127.0.0.1{path}")).map_err(|e| e.to_string())?;
        let params: HashMap<_, _> = url.query_pairs().into_owned().collect();
        if params.get("code").is_none() && params.get("error").is_none() {
            // Favicon or other noise: answer and keep waiting.
            let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\n\r\n");
            continue;
        }
        let ok = params.contains_key("code");
        let body = if ok {
            "<!doctype html><meta charset=utf-8><title>Signed in</title><p style=\"font-family:system-ui;padding:40px\">Signed in. You can close this tab and return to Coast.</p>"
        } else {
            "<!doctype html><meta charset=utf-8><title>Sign-in failed</title><p style=\"font-family:system-ui;padding:40px\">Sign-in was cancelled or failed. Return to Coast to try again.</p>"
        };
        let _ = write!(
            stream,
            "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            body.len(),
            body
        );
        return match (params.get("code"), params.get("state")) {
            (Some(code), Some(state)) => Ok(OAuthResult { code: code.clone(), state: state.clone() }),
            _ => Err(params.get("error").cloned().unwrap_or_else(|| "sign-in failed".into())),
        };
    }
}

#[derive(Serialize)]
struct HttpReply {
    status: u16,
    body: String,
}

/// Only OAuth token endpoints may be called through `oauth_token`.
fn is_token_endpoint(url: &str) -> bool {
    url == "https://oauth2.googleapis.com/token"
        || (url.starts_with("https://login.microsoftonline.com/") && url.ends_with("/oauth2/v2.0/token") && !url.contains(".."))
}

/// Posts an OAuth token request from Rust, without the webview's Origin header.
/// Microsoft refuses token requests that carry an Origin for desktop ("native") apps (AADSTS90023).
#[tauri::command]
async fn oauth_token(url: String, body: String) -> Result<HttpReply, String> {
    if !is_token_endpoint(&url) {
        return Err(format!("not an OAuth token endpoint: {url}"));
    }
    let res = reqwest::Client::new()
        .post(&url)
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let status = res.status().as_u16();
    let body = res.text().await.map_err(|e| e.to_string())?;
    Ok(HttpReply { status, body })
}

#[tauri::command]
fn keychain_get(key: String) -> Result<Option<String>, String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &key).map_err(|e| e.to_string())?;
    match entry.get_password() {
        Ok(v) => Ok(Some(v)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn keychain_delete(key: String) -> Result<(), String> {
    let entry = keyring::Entry::new(KEYCHAIN_SERVICE, &key).map_err(|e| e.to_string())?;
    match entry.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn keychain_set(key: String, value: String) -> Result<(), String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, &key)
        .and_then(|e| e.set_password(&value))
        .map_err(|e| e.to_string())
}

/// Keeps only the file name and drops characters that are unsafe in paths on any OS.
fn safe_file_name(name: &str) -> String {
    let base = std::path::Path::new(name)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let cleaned: String = base
        .chars()
        .map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').to_string();
    if trimmed.is_empty() { "attachment".into() } else { trimmed }
}

/// `dir/name`, or `dir/name (1).ext`, `dir/name (2).ext` … if taken.
fn unique_path(dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let path = std::path::Path::new(name);
    let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| name.into());
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    (1..)
        .map(|i| dir.join(format!("{stem} ({i}){ext}")))
        .find(|p| !p.exists())
        .expect("unbounded range")
}

/// Saves an attachment to the Downloads folder (never overwriting) and, if asked, opens it with its default app.
#[tauri::command]
fn save_attachment(app: AppHandle, name: String, data_base64: String, open: bool) -> Result<String, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data_base64.as_bytes())
        .map_err(|e| e.to_string())?;
    let dir = app.path().download_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = unique_path(&dir, &safe_file_name(&name));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    if open {
        app.opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .map_err(|e| e.to_string())?;
    }
    Ok(path.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        .manage(OAuthListeners::default())
        .invoke_handler(tauri::generate_handler![oauth_listen, oauth_wait, keychain_get, keychain_set, keychain_delete, save_attachment, oauth_token])
        .run(tauri::generate_context!())
        .expect("error while running Coast");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_token_endpoints_are_allowed() {
        assert!(is_token_endpoint("https://oauth2.googleapis.com/token"));
        assert!(is_token_endpoint("https://login.microsoftonline.com/common/oauth2/v2.0/token"));
        assert!(!is_token_endpoint("https://gmail.googleapis.com/gmail/v1/users/me/profile"));
        assert!(!is_token_endpoint("https://login.microsoftonline.com.evil.example/common/oauth2/v2.0/token"));
        assert!(!is_token_endpoint("https://login.microsoftonline.com/../x/oauth2/v2.0/token"));
        assert!(!is_token_endpoint("http://oauth2.googleapis.com/token"));
    }

    #[test]
    fn file_names_are_made_safe() {
        assert_eq!(safe_file_name("../../etc/passwd"), "passwd");
        assert_eq!(safe_file_name("a:b*c?.pdf"), "a_b_c_.pdf");
        assert_eq!(safe_file_name(".."), "attachment");
        assert_eq!(safe_file_name("Køkken skitse.pdf"), "Køkken skitse.pdf");
    }

    #[test]
    fn existing_files_are_not_overwritten() {
        let dir = std::env::temp_dir().join(format!("chatmail-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("plan.pdf"), b"x").unwrap();
        std::fs::write(dir.join("plan (1).pdf"), b"x").unwrap();
        assert_eq!(unique_path(&dir, "plan.pdf"), dir.join("plan (2).pdf"));
        assert_eq!(unique_path(&dir, "new.pdf"), dir.join("new.pdf"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    // Needs a real OS keychain (Keychain, Credential Manager, or Secret Service).
    #[test]
    #[ignore]
    fn keychain_round_trip() {
        let key = format!("test-{}", std::process::id());
        keychain_set(key.clone(), "hello".into()).expect("set");
        assert_eq!(keychain_get(key).expect("get"), Some("hello".to_string()));
    }
}
