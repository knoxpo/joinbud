//! Node-API binding for `joinbud-decorators`; same JSON contract as the WASM build.
use napi_derive::napi;
use std::path::Path;

#[napi]
pub fn lower(file: String, source: String, check: Option<bool>) -> String {
    let mode = if check == Some(true) {
        joinbud_decorators::Mode::Check
    } else {
        joinbud_decorators::Mode::Runtime
    };
    joinbud_decorators::lower_json(Path::new(&file), &source, mode)
}
