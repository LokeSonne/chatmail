//! Native side of the desktop app. Kept deliberately small: everything that reads
//! mail lives in the TypeScript core. Rust only does what a webview cannot:
//! listen on a loopback port for the OAuth redirect, and use the OS keychain.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::net::TcpListener;
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::State;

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
            "<!doctype html><meta charset=utf-8><title>Signed in</title><p style=\"font-family:system-ui;padding:40px\">Signed in. You can close this tab and return to Chatmail.</p>"
        } else {
            "<!doctype html><meta charset=utf-8><title>Sign-in failed</title><p style=\"font-family:system-ui;padding:40px\">Sign-in was cancelled or failed. Return to Chatmail to try again.</p>"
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
fn keychain_set(key: String, value: String) -> Result<(), String> {
    keyring::Entry::new(KEYCHAIN_SERVICE, &key)
        .and_then(|e| e.set_password(&value))
        .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_sql::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_http::init())
        .manage(OAuthListeners::default())
        .invoke_handler(tauri::generate_handler![oauth_listen, oauth_wait, keychain_get, keychain_set])
        .run(tauri::generate_context!())
        .expect("error while running Chatmail");
}

#[cfg(test)]
mod tests {
    use super::*;

    // Needs a real OS keychain (Keychain, Credential Manager, or Secret Service).
    #[test]
    #[ignore]
    fn keychain_round_trip() {
        let key = format!("test-{}", std::process::id());
        keychain_set(key.clone(), "hello".into()).expect("set");
        assert_eq!(keychain_get(key).expect("get"), Some("hello".to_string()));
    }
}
