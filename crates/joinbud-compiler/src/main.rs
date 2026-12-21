//! Native Joinbud compiler transport. Stdout is exclusively for framed responses.
#![deny(missing_docs, rustdoc::broken_intra_doc_links)]

use joinbud_analysis::{ANALYZER_VERSION, analyze};
use joinbud_compiler::{MAX_FRAME_BYTES, read_frame, write_frame};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::io::{self, Read, Write};
use std::process::ExitCode;

const PROTOCOL: u8 = 1;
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
    /// Transform only: exported services the build proved closed, with members used elsewhere.
    #[serde(default)]
    closed: std::collections::BTreeMap<String, Vec<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct ComputeEntry {
    roots: Vec<String>,
    live: Vec<String>,
    kind: joinbud_analysis::compute::EntryKind,
}

fn digest_valid(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

#[derive(Default)]
struct Session {
    id: Option<String>,
    // Transform output depends only on the exact module, target and active build.
    // The cache is process-local: replacing the native tool invalidates it.
    transforms: std::collections::HashMap<[u8; 32], Value>,
    bytes: usize,
}
fn dispatch(active: &mut Session, request: &Request) -> Result<Value, String> {
    let h = &request.header;
    if h.protocol != PROTOCOL {
        return Err("unsupported protocol version".into());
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
        return Err("invalid compiler identity".into());
    }
    if h.method == "hello" {
        if active.id.is_some() || request.payload != json!({}) {
            return Err("invalid handshake".into());
        }
        active.id = Some(h.session_id.clone());
        return Ok(json!({"maxFrameBytes": MAX_FRAME_BYTES, "analyzerVersion": ANALYZER_VERSION}));
    }
    if active.id.as_ref() != Some(&h.session_id) {
        return Err("session handshake required".into());
    }

    match h.method.as_str() {
        "transform" => {
            let input: Source = serde_json::from_value(request.payload.clone())
                .map_err(|_| "transform requires a source")?;
            use sha2::{Digest, Sha256};
            let key: [u8; 32] = Sha256::digest(
                serde_json::to_vec(&(
                    &h.build_generation,
                    &h.environment,
                    &h.source_id,
                    &h.options_hash,
                    &input.source,
                    &input.closed,
                    ANALYZER_VERSION,
                ))
                .map_err(|e| e.to_string())?,
            )
            .into();
            if let Some(hit) = active.transforms.get(&key) {
                let mut out = hit.clone();
                out["cached"] = true.into();
                return Ok(out);
            }
            let mut out = joinbud_analysis::transform::transform_closed(
                std::path::Path::new(&h.source_id),
                &input.source,
                input.closed,
            )?;
            out["cached"] = false.into();
            let bytes = serde_json::to_vec(&out).map_err(|e| e.to_string())?.len();
            if bytes + 8192 > MAX_FRAME_BYTES {
                return Err("transform exceeds framed response limit".into());
            }
            if active.bytes + bytes > 4 * 1024 * 1024 || active.transforms.len() >= 128 {
                active.transforms.clear();
                active.bytes = 0
            }
            active.bytes += bytes;
            active.transforms.insert(key, out.clone());
            Ok(out)
        }
        "generateRoutes" => {
            let root: Source = serde_json::from_value(request.payload.clone())
                .map_err(|_| "generateRoutes requires a saved project path")?;
            let g = joinbud_compiler::generate::routes(std::path::Path::new(&root.source), false)
                .map_err(|e| e.to_string())?;
            Ok(json!({"revision":g.revision, "watch":g.watch, "routes":g.routes}))
        }
        "computeDiscover" => {
            let root: Source = serde_json::from_value(request.payload.clone())
                .map_err(|_| "computeDiscover requires a crate path")?;
            let found = joinbud_analysis::compute::discover(std::path::Path::new(&root.source))
                .map_err(|e| e.to_string())?;
            let declarations = joinbud_analysis::compute::declarations(&found);
            let mut value = serde_json::to_value(found).map_err(|e| e.to_string())?;
            value["declarations"] = declarations.into();
            Ok(value)
        }
        "computeEntry" => {
            // The payload carries one string, so the crate path and the live ids travel as JSON.
            let input: Source = serde_json::from_value(request.payload.clone())
                .map_err(|_| "computeEntry requires a request")?;
            let wanted: ComputeEntry = serde_json::from_str(&input.source)
                .map_err(|_| "computeEntry requires crate paths and live export ids")?;
            let found = wanted
                .roots
                .iter()
                .map(|root| joinbud_analysis::compute::discover(std::path::Path::new(root)))
                .collect::<Result<Vec<_>, _>>()
                .map_err(|e| e.to_string())?;
            let source = joinbud_analysis::compute::entry(&found, &wanted.live, wanted.kind)?;
            let roots: Vec<_> = wanted.roots.iter().map(std::path::Path::new).collect();
            let manifest = joinbud_analysis::compute::entry_manifest(&roots, wanted.kind)
                .map_err(|e| e.to_string())?;
            Ok(json!({"source": source, "manifest": manifest}))
        }
        "analyze" | "inspect" => {
            let value: Source = serde_json::from_value(request.payload.clone())
                .map_err(|_| "analyze requires a source string")?;
            let facts = analyze(std::path::Path::new(&h.source_id), &value.source);
            let mut result = json!({"utf8Bytes": facts.utf8_bytes, "lines": facts.lines});
            if h.method == "inspect" {
                result["imports"] = json!(facts.imports);
            }
            Ok(result)
        }
        "shutdown" if request.payload == json!({}) => Ok(json!({})),
        _ => Err("unsupported method or payload".into()),
    }
}

fn serve(mut reader: impl Read, mut writer: impl Write) -> io::Result<()> {
    let mut session = Session::default();
    while let Some(bytes) = read_frame(&mut reader)? {
        let request: Request = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        let outcome = dispatch(&mut session, &request);
        let shutdown = request.header.method == "shutdown" && outcome.is_ok();
        let mut response = serde_json::to_value(&request.header)?;
        match outcome {
            Ok(result) => response["result"] = result,
            Err(message) => {
                response["error"] = json!({"code": if request.header.method=="generateRoutes" {"JB_ROUTE_GENERATE"}else if request.header.method=="transform"{"JB_TRANSFORM"}else if request.header.method.starts_with("compute"){"JB_COMPUTE"}else{"JB_PROTOCOL"}, "message": message})
            }
        }
        write_frame(&mut writer, &serde_json::to_vec(&response)?)?;
        if shutdown {
            break;
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    joinbud_analysis::on_analysis_stack(run)
}

fn run() -> ExitCode {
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
