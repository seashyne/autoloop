//! Sandboxed JavaScript runner for the autoloop "Code" node.
//!
//! The binary is built as a static musl executable and shipped inside an
//! image that the **Coral** runtime starts as a MicroVM (hardware
//! virtualization via `/dev/kvm`). The JavaScript engine is [Boa], a
//! pure-Rust ECMAScript implementation, so the runner is self-contained —
//! the guest has no host filesystem, no network and no access to anything
//! but the payload handed to it.
//!
//! Protocol:
//!   stdin  = JSON payload  { "code": "...", "items": [ ... ], "env": { ... } }
//!   stdout = JSON result   { "ok": true, "items": [ ... ] }
//!                       or { "ok": false, "error": "..." }
//!
//! [Boa]: https://github.com/boa-dev/boa

use boa_engine::property::Attribute;
use boa_engine::{js_string, Context, JsString, JsValue, Source};
use serde_json::{json, Value};
use std::io::{Read, Write};

/// Wraps user code the same way n8n's Code node does: the body of a
/// function, so `return items;` works and top-level `const` stays local.
fn wrap_script(code: &str) -> String {
    format!(
        r#"globalThis.__autoloop_result = (function () {{
  const __payload = JSON.parse(__autoloop_payload);
  const $input = {{
    all: () => __payload.items ?? [],
    first: () => (__payload.items ?? [])[0] ?? null,
  }};
  const $json = $input.first() ?? {{}};
  const $env = __payload.env ?? {{}};
  const $now = __payload.now ?? null;
  const $itemIndex = 0;
  const $runIndex = 0;
  const console = {{ log: () => {{}}, warn: () => {{}}, error: () => {{}} }};
{code}
}})();"#,
        code = code
    )
}

/// Runs the user code and returns the resulting items as JSON text.
fn run_code(code: &str, payload_json: &str) -> Result<String, String> {
    let mut context = Context::default();

    context
        .register_global_property(
            js_string!("__autoloop_payload"),
            JsValue::from(JsString::from(payload_json.to_string())),
            Attribute::all(),
        )
        .map_err(|err| format!("cannot register payload: {err}"))?;

    context
        .eval(Source::from_bytes(wrap_script(code).as_bytes()))
        .map_err(|err| format!("{err}"))?;

    let serialized = context
        .eval(Source::from_bytes(
            "JSON.stringify(globalThis.__autoloop_result ?? null)".as_bytes(),
        ))
        .map_err(|err| format!("cannot serialize result: {err}"))?;

    Ok(serialized
        .to_string(&mut context)
        .map_err(|err| format!("cannot read result: {err}"))?
        .to_std_string_lossy())
}

/// The payload arrives as argv[1] (raw JSON), as the environment variable
/// `AUTOLOOP_PAYLOAD` (base64) or on stdin — whichever the host provides.
fn read_payload() -> String {
    if let Some(arg) = std::env::args().nth(1) {
        if !arg.trim().is_empty() {
            return arg.trim().to_string();
        }
    }

    if let Ok(encoded) = std::env::var("AUTOLOOP_PAYLOAD") {
        if !encoded.trim().is_empty() {
            if let Some(decoded) = base64_decode(encoded.trim()) {
                return String::from_utf8_lossy(&decoded).to_string();
            }
        }
    }

    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    input.trim().to_string()
}

/// Minimal base64 decoder (standard alphabet, padding optional).
fn base64_decode(input: &str) -> Option<Vec<u8>> {
    fn value(byte: u8) -> Option<u32> {
        match byte {
            b'A'..=b'Z' => Some((byte - b'A') as u32),
            b'a'..=b'z' => Some((byte - b'a') as u32 + 26),
            b'0'..=b'9' => Some((byte - b'0') as u32 + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }

    let mut out: Vec<u8> = Vec::with_capacity(input.len() * 3 / 4);
    let mut buffer: u32 = 0;
    let mut bits: u32 = 0;
    for byte in input.bytes() {
        if byte == b'=' || byte == b'\n' || byte == b'\r' {
            continue;
        }
        let value = value(byte)?;
        buffer = (buffer << 6) | value;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buffer >> bits) & 0xff) as u8);
        }
    }
    Some(out)
}

fn main() {
    let payload_raw = read_payload();
    let payload: Value = serde_json::from_str(&payload_raw).unwrap_or(json!({}));
    let code = payload
        .get("code")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let result = if code.trim().is_empty() {
        Err("empty code".to_string())
    } else {
        run_code(&code, &payload_raw)
    };

    let output = match result {
        Ok(text) => {
            let items = serde_json::from_str::<Value>(&text).unwrap_or(Value::Null);
            json!({ "ok": true, "items": items })
        }
        Err(error) => json!({ "ok": false, "error": error }),
    };

    let mut stdout = std::io::stdout();
    let _ = stdout.write_all(output.to_string().as_bytes());
    let _ = stdout.write_all(b"\n");
    let _ = stdout.flush();
}
