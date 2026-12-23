//! Runs the server on its own. `joinbud gate serve` calls the same function.
use std::process::ExitCode;

fn main() -> ExitCode {
    match joinbud_gate_server::run(std::env::args().skip(1)) {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("error: {message}");
            ExitCode::FAILURE
        }
    }
}
