//! Google sign-in through the user's default browser.
//!
//! Google blocks its sign-in page inside embedded webviews, so Firebase's popup
//! can't run in the Echoes Music window. Instead:
//!
//! 1. Start a one-off HTTP server on a random port on localhost (loopback only).
//! 2. Open `http://localhost:<port>/?s=<state>` in the default browser.
//! 3. That page runs the normal Firebase `signInWithPopup` (localhost is an
//!    authorized domain) and POSTs Google's credential back to `/callback`.
//! 4. The credential is returned to the frontend, which signs in to Firebase
//!    with `signInWithCredential`.
//!
//! The random `state` value ties the page and the callback to this one sign-in.
//! Requests with the wrong Host, Origin or state are rejected.

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

const TIMEOUT: Duration = Duration::from_secs(300);
const MAX_BODY: usize = 64 * 1024;
const FIREBASE_SDK_VERSION: &str = "13.5.1";

/// Bumped on every sign-in, so an older, abandoned attempt stops waiting.
static ATTEMPT: AtomicU64 = AtomicU64::new(0);

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FirebaseWebConfig {
    api_key: String,
    auth_domain: String,
    project_id: String,
    app_id: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GoogleCredential {
    id_token: String,
    access_token: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CallbackBody {
    state: String,
    #[serde(default)]
    id_token: String,
    #[serde(default)]
    access_token: String,
}

struct Request {
    method: String,
    path: String,
    query: HashMap<String, String>,
    headers: HashMap<String, String>,
    body: Vec<u8>,
}

fn random_state() -> Result<String, String> {
    let mut buf = [0u8; 24];
    getrandom::fill(&mut buf).map_err(|e| format!("random generator failed: {e}"))?;
    Ok(URL_SAFE_NO_PAD.encode(buf))
}

fn read_request(stream: &TcpStream) -> Option<Request> {
    let mut reader = BufReader::new(stream);
    let mut line = String::new();
    reader.read_line(&mut line).ok()?;
    let mut parts = line.split_whitespace();
    let method = parts.next()?.to_string();
    let target = parts.next()?.to_string();

    let mut headers = HashMap::new();
    loop {
        let mut h = String::new();
        if reader.read_line(&mut h).ok()? == 0 {
            break;
        }
        let h = h.trim_end();
        if h.is_empty() {
            break;
        }
        if let Some((k, v)) = h.split_once(':') {
            headers.insert(k.trim().to_ascii_lowercase(), v.trim().to_string());
        }
        if headers.len() > 100 {
            return None;
        }
    }

    let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
    if len > MAX_BODY {
        return None;
    }
    let mut body = vec![0u8; len];
    reader.read_exact(&mut body).ok()?;

    let (path, query_str) = target.split_once('?').unwrap_or((target.as_str(), ""));
    let query = url_query(query_str);
    Some(Request { method, path: path.to_string(), query, headers, body })
}

/// Parses `a=1&b=2`. The values used here (state) are base64url, so no
/// percent-decoding is needed.
fn url_query(q: &str) -> HashMap<String, String> {
    q.split('&')
        .filter_map(|p| p.split_once('='))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

fn respond(stream: &mut TcpStream, status: &str, content_type: &str, body: &str) {
    let _ = write!(
        stream,
        "HTTP/1.1 {status}\r\n\
         Content-Type: {content_type}\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Referrer-Policy: no-referrer\r\n\
         X-Content-Type-Options: nosniff\r\n\
         Connection: close\r\n\r\n{body}",
        body.len()
    );
    let _ = stream.flush();
}

fn sign_in_page(config: &FirebaseWebConfig, state: &str) -> String {
    // Embed the config as JSON; escape "<" so it can't close the <script> tag.
    let config_json = serde_json::to_string(config)
        .unwrap_or_else(|_| "{}".into())
        .replace('<', "\\u003c");
    include_str!("google_sign_in.html")
        .replace("__FIREBASE_SDK_VERSION__", FIREBASE_SDK_VERSION)
        .replace("__FIREBASE_CONFIG__", &config_json)
        .replace("__STATE__", state)
}

fn serve_until_callback(
    listeners: Vec<TcpListener>,
    port: u16,
    state: &str,
    page: &str,
    attempt: u64,
) -> Result<GoogleCredential, String> {
    let allowed_hosts = [format!("localhost:{port}"), format!("127.0.0.1:{port}"), format!("[::1]:{port}")];
    let allowed_origins: Vec<String> = allowed_hosts.iter().map(|h| format!("http://{h}")).collect();
    let deadline = Instant::now() + TIMEOUT;

    loop {
        if ATTEMPT.load(Ordering::SeqCst) != attempt {
            return Err("Google sign-in was replaced by a newer attempt.".into());
        }
        if Instant::now() > deadline {
            return Err("Google sign-in timed out. Please try again.".into());
        }

        let Some(mut stream) = listeners.iter().find_map(|l| l.accept().ok().map(|(s, _)| s)) else {
            std::thread::sleep(Duration::from_millis(100));
            continue;
        };
        let _ = stream.set_nonblocking(false);
        let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));

        let Some(req) = read_request(&stream) else {
            respond(&mut stream, "400 Bad Request", "text/plain", "Bad request");
            continue;
        };

        // Only answer requests addressed to this server (blocks DNS rebinding).
        let host_ok = req.headers.get("host").is_some_and(|h| allowed_hosts.contains(h));
        if !host_ok {
            respond(&mut stream, "403 Forbidden", "text/plain", "Forbidden");
            continue;
        }

        match (req.method.as_str(), req.path.as_str()) {
            ("GET", "/") => {
                if req.query.get("s").map(String::as_str) == Some(state) {
                    respond(&mut stream, "200 OK", "text/html; charset=utf-8", page);
                } else {
                    respond(&mut stream, "403 Forbidden", "text/plain", "This sign-in link has expired.");
                }
            }
            ("POST", "/callback") => {
                let origin_ok = req.headers.get("origin").is_some_and(|o| allowed_origins.contains(o));
                let json_ok = req
                    .headers
                    .get("content-type")
                    .is_some_and(|c| c.starts_with("application/json"));
                let body: Option<CallbackBody> = serde_json::from_slice(&req.body).ok();

                match body {
                    Some(b) if origin_ok && json_ok && b.state == state => {
                        if b.id_token.is_empty() && b.access_token.is_empty() {
                            respond(&mut stream, "400 Bad Request", "text/plain", "Missing credential");
                            continue;
                        }
                        respond(&mut stream, "200 OK", "text/plain", "ok");
                        return Ok(GoogleCredential { id_token: b.id_token, access_token: b.access_token });
                    }
                    _ => respond(&mut stream, "403 Forbidden", "text/plain", "Forbidden"),
                }
            }
            _ => respond(&mut stream, "404 Not Found", "text/plain", "Not found"),
        }
    }
}

#[tauri::command]
pub async fn google_sign_in(app: AppHandle, config: FirebaseWebConfig) -> Result<GoogleCredential, String> {
    let attempt = ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;

    // Listen on IPv4 loopback, and on IPv6 loopback with the same port where
    // available, so "localhost" works whichever address the browser picks.
    let v4 = TcpListener::bind("127.0.0.1:0").map_err(|e| e.to_string())?;
    let port = v4.local_addr().map_err(|e| e.to_string())?.port();
    let mut listeners = vec![v4];
    if let Ok(v6) = TcpListener::bind(("::1", port)) {
        listeners.push(v6);
    }
    for l in &listeners {
        l.set_nonblocking(true).map_err(|e| e.to_string())?;
    }

    let state = random_state()?;
    let page = sign_in_page(&config, &state);

    app.opener()
        .open_url(format!("http://localhost:{port}/?s={state}"), None::<&str>)
        .map_err(|e| format!("Couldn't open your browser: {e}"))?;

    let result = tauri::async_runtime::spawn_blocking(move || {
        serve_until_callback(listeners, port, &state, &page, attempt)
    })
    .await
    .map_err(|e| e.to_string())?;

    // Bring Echoes Music back in front of the browser.
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn http(port: u16, raw: String) -> String {
        let mut s = TcpStream::connect(("127.0.0.1", port)).unwrap();
        s.write_all(raw.as_bytes()).unwrap();
        let mut out = String::new();
        s.read_to_string(&mut out).unwrap();
        out
    }

    fn post(port: u16, origin: &str, body: &str) -> String {
        http(
            port,
            format!(
                "POST /callback HTTP/1.1\r\nHost: localhost:{port}\r\nOrigin: {origin}\r\n\
                 Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
                body.len()
            ),
        )
    }

    #[test]
    fn serves_page_and_accepts_only_the_right_callback() {
        let l = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = l.local_addr().unwrap().port();
        l.set_nonblocking(true).unwrap();
        let attempt = ATTEMPT.fetch_add(1, Ordering::SeqCst) + 1;
        let config = FirebaseWebConfig {
            api_key: "k".into(),
            auth_domain: "d".into(),
            project_id: "p".into(),
            app_id: "a</script>".into(),
        };
        let page = sign_in_page(&config, "STATE123");
        assert!(page.contains("const state = \"STATE123\""));
        assert!(!page.contains("a</script>"), "config must not be able to close the script tag");

        let server = std::thread::spawn(move || serve_until_callback(vec![l], port, "STATE123", &page, attempt));
        let origin = format!("http://localhost:{port}");

        let ok_page = http(port, format!("GET /?s=STATE123 HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n"));
        assert!(ok_page.starts_with("HTTP/1.1 200"), "{ok_page}");
        assert!(ok_page.contains("signInWithPopup"));

        let bad_state = http(port, format!("GET /?s=WRONG HTTP/1.1\r\nHost: localhost:{port}\r\n\r\n"));
        assert!(bad_state.starts_with("HTTP/1.1 403"));

        let bad_host = http(port, "GET /?s=STATE123 HTTP/1.1\r\nHost: evil.example:80\r\n\r\n".into());
        assert!(bad_host.starts_with("HTTP/1.1 403"));

        let bad_origin = post(port, "http://evil.example", r#"{"state":"STATE123","idToken":"x"}"#);
        assert!(bad_origin.starts_with("HTTP/1.1 403"));

        let wrong_state = post(port, &origin, r#"{"state":"WRONG","idToken":"x"}"#);
        assert!(wrong_state.starts_with("HTTP/1.1 403"));

        let empty = post(port, &origin, r#"{"state":"STATE123"}"#);
        assert!(empty.starts_with("HTTP/1.1 400"));

        let good = post(port, &origin, r#"{"state":"STATE123","idToken":"ID","accessToken":"AT"}"#);
        assert!(good.starts_with("HTTP/1.1 200"), "{good}");

        let cred = server.join().unwrap().unwrap();
        assert_eq!(cred.id_token, "ID");
        assert_eq!(cred.access_token, "AT");
    }
}
