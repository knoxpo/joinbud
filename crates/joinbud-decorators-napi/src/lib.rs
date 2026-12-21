//! Node-API binding for `joinbud-decorators`; same JSON contract as the WASM build.
use napi_derive::napi;
use std::path::Path;

#[napi]
pub fn lower(file: String, source: String) -> String {
    joinbud_decorators::lower_json(Path::new(&file), &source)
}
