//! Puts the built console into the program.
use std::{env, fs, path::Path};

const PLACEHOLDER: &str = "<!doctype html><title>JoinBud Gate</title>\
    <p>This build has no console. Build apps/gate-console first, then this program again.</p>";

fn main() {
    let console = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../apps/gate-console/dist");
    let target = env::var("OUT_DIR").expect("Cargo sets OUT_DIR");
    println!("cargo:rerun-if-changed={}", console.display());
    println!("cargo:rerun-if-env-changed=JOINBUD_GATE_CONSOLE");
    // A release sets this, so that it cannot ship without the console.
    let required = env::var_os("JOINBUD_GATE_CONSOLE").is_some_and(|value| value == "required");
    for name in [
        "index.html",
        "app.js",
        "app.css",
        "Geist-Variable.woff2",
        "GeistMono-Variable.woff2",
        "gate.svg",
        "icon-192.png",
        "icon-512.png",
        "icon-maskable-512.png",
        "manifest.webmanifest",
        "sw.js",
    ] {
        let source = console.join(name);
        println!("cargo:rerun-if-changed={}", source.display());
        let content = match fs::read(&source) {
            Ok(content) => content,
            Err(error) if required => panic!("{}: {error}", source.display()),
            Err(_) if name == "index.html" => PLACEHOLDER.into(),
            Err(_) => Vec::new(),
        };
        fs::write(Path::new(&target).join(name), content).expect("OUT_DIR is writable");
    }
}
