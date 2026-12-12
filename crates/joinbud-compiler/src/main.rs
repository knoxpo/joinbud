//! Native Joinbud compiler transport. Stdout is exclusively for framed responses.

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io::{self, ErrorKind, Read, Write};
use std::process::ExitCode;

const PROTOCOL: u8 = 1;
const MAX_FRAME: usize = 1_048_576;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Header {
    protocol: u8,
    session_id: String,
    request_id: String,
    source_revision: u64,
    build_generation: String,
    method: String,
    environment: String,
    source_id: String,
    content_hash: String,
    options_hash: String,
}

#[derive(Deserialize)]
struct Request {
    #[serde(flatten)]
    header: Header,
    payload: Value,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Source {
    source: String,
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(ErrorKind::InvalidData, message)
}

fn read_frame(reader: &mut impl Read) -> io::Result<Option<Vec<u8>>> {
    let mut length = [0; 4];
    // Distinguish clean EOF between requests from a truncated header.
    loop {
        match reader.read(&mut length[..1]) {
            Ok(0) => return Ok(None),
            Ok(_) => break,
            Err(e) if e.kind() == ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    reader.read_exact(&mut length[1..])?;
    let length = u32::from_be_bytes(length) as usize;
    if !(1..=MAX_FRAME).contains(&length) {
        return Err(invalid("invalid frame length"));
    }
    let mut body = vec![0; length];
    reader.read_exact(&mut body)?;
    Ok(Some(body))
}

fn write_frame(writer: &mut impl Write, body: &[u8]) -> io::Result<()> {
    if !(1..=MAX_FRAME).contains(&body.len()) {
        return Err(invalid("invalid response length"));
    }
    writer.write_all(&(body.len() as u32).to_be_bytes())?;
    writer.write_all(body)?;
    writer.flush()
}

fn digest_valid(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

fn dispatch(active: &mut Option<String>, request: &Request) -> Result<Value, &'static str> {
    let h = &request.header;
    if h.protocol != PROTOCOL {
        return Err("unsupported protocol version");
    }
    let ids = [
        &h.session_id,
        &h.request_id,
        &h.build_generation,
        &h.source_id,
    ];
    if ids.into_iter().any(|id| id.is_empty() || id.len() > 4096)
        || !matches!(h.environment.as_str(), "client" | "ssr" | "rsc")
        || h.source_revision > MAX_SAFE_INTEGER
        || !digest_valid(&h.content_hash)
        || !digest_valid(&h.options_hash)
    {
        return Err("invalid compiler identity");
    }
    if h.method == "hello" {
        if active.is_some() || request.payload != json!({}) {
            return Err("invalid handshake");
        }
        *active = Some(h.session_id.clone());
        return Ok(json!({"maxFrameBytes": MAX_FRAME}));
    }
    if active.as_ref() != Some(&h.session_id) {
        return Err("session handshake required");
    }

    match h.method.as_str() {
        "analyze" => {
            let value: Source = serde_json::from_value(request.payload.clone())
                .map_err(|_| "analyze requires a source string")?;
            Ok(json!({"utf8Bytes": value.source.len(), "lines": value.source.lines().count()}))
        }
        "shutdown" if request.payload == json!({}) => Ok(json!({})),
        _ => Err("unsupported method or payload"),
    }
}

fn serve(mut reader: impl Read, mut writer: impl Write) -> io::Result<()> {
    let mut session = None;
    while let Some(bytes) = read_frame(&mut reader)? {
        let request: Request = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        let outcome = dispatch(&mut session, &request);
        let shutdown = request.header.method == "shutdown" && outcome.is_ok();
        let mut response = serde_json::to_value(&request.header)?;
        match outcome {
            Ok(result) => response["result"] = result,
            Err(message) => response["error"] = json!({"code": "JB_PROTOCOL", "message": message}),
        }
        write_frame(&mut writer, &serde_json::to_vec(&response)?)?;
        if shutdown {
            break;
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    if std::env::args().skip(1).collect::<Vec<_>>() != ["--stdio"] {
        eprintln!("usage: joinbud-compiler --stdio");
        return ExitCode::FAILURE;
    }
    match serve(io::stdin().lock(), io::stdout().lock()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(e) => {
            eprintln!("joinbud-compiler: {e}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn rejects_truncation_and_invalid_sizes() {
        for bad in [vec![0], vec![0; 4], vec![0, 0, 0, 3, 1], vec![0xff; 4]] {
            assert!(read_frame(&mut Cursor::new(bad)).is_err());
        }
        assert!(read_frame(&mut Cursor::new([])).unwrap().is_none());
    }

    fn request(method: &str, payload: Value) -> Value {
        json!({"protocol": 1, "requestId": "req", "sessionId": "session", "sourceId": "a.ts",
        "sourceRevision": 1, "environment": "ssr", "buildGeneration": "build", "method": method,
        "contentHash": "0".repeat(64), "optionsHash": "0".repeat(64), "payload": payload})
    }

    #[test]
    fn protocol_violations_are_correlated_and_session_can_continue() {
        let mut input = Vec::new();
        let mut bad_version = request("hello", json!({}));
        bad_version["protocol"] = json!(2);
        let mut wrong_session = request("analyze", json!({"source": ""}));
        wrong_session["sessionId"] = json!("old");
        let sequence = [
            bad_version,
            request("analyze", json!({"source": ""})),
            request("hello", json!({})),
            wrong_session,
            request("analyze", json!({"source": 42})),
            request("analyze", json!({"source": "a\r\nβ\n"})),
            request("shutdown", json!({})),
        ];
        for message in &sequence {
            write_frame(&mut input, &serde_json::to_vec(message).unwrap()).unwrap();
        }
        let mut output = Vec::new();
        serve(Cursor::new(input), &mut output).unwrap();
        let mut reader = Cursor::new(output);
        for (i, request) in sequence.iter().enumerate() {
            let body = read_frame(&mut reader).unwrap().unwrap();
            let reply: Value = serde_json::from_slice(&body).unwrap();
            for (key, value) in request.as_object().unwrap() {
                if key != "payload" {
                    assert_eq!(&reply[key], value);
                }
            }
            if [0, 1, 3, 4].contains(&i) {
                assert_eq!(reply["error"]["code"], "JB_PROTOCOL");
            } else {
                assert!(reply.get("result").is_some());
            }
            if i == 5 {
                assert_eq!(reply["result"], json!({"utf8Bytes": 6, "lines": 2}));
            }
        }
        assert!(read_frame(&mut reader).unwrap().is_none());
    }
}
