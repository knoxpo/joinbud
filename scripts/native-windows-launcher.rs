#![windows_subsystem = "windows"]

use std::env;
use std::io::{self, Error, ErrorKind};
use std::os::windows::process::CommandExt;
use std::process::{self, Command};

const CREATE_NO_WINDOW: u32 = 0x0800_0000;

fn run() -> io::Result<i32> {
    let launcher = env::current_exe()?;
    let installation = launcher
        .parent()
        .ok_or_else(|| Error::new(ErrorKind::NotFound, "Missing installation directory"))?;
    let resources = installation.join("resources");
    // The installer bundles the one runtime the application chose.
    let bun = resources.join("runtime/bun.exe");
    let runtime = if bun.is_file() {
        bun
    } else {
        resources.join("runtime/node.exe")
    };
    // No calculator: Rust runs in compute-server.exe, which the worker starts.
    let status = Command::new(resources.join("joinbud-native-host.exe"))
        .arg(runtime)
        .arg(resources.join("worker.cjs"))
        .arg("")
        .arg(resources.join("styles.json"))
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .env("JOINBUD_NATIVE_WINDOW", "orders-desk")
        .creation_flags(CREATE_NO_WINDOW)
        .status()?;
    Ok(status.code().unwrap_or(1))
}

fn main() {
    match run() {
        Ok(code) => process::exit(code),
        Err(error) => {
            eprintln!("JoinBud Orders Desk could not start: {error}");
            process::exit(1);
        }
    }
}
