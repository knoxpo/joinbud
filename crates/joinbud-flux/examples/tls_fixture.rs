//! Loopback HTTPS origin shared by the Rust and JavaScript integration tests.

#[path = "../tests/support/mod.rs"]
mod support;

use std::error::Error;
use std::io::{self, Write};

use support::{Fixture, Protocol};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let protocol = match std::env::args().nth(1).as_deref() {
        None | Some("h1") => Protocol::Http1,
        Some("h2") => Protocol::Http2,
        _ => return Err(io::Error::new(io::ErrorKind::InvalidInput, "expected h1 or h2").into()),
    };
    let fixture = Fixture::start(protocol).await?;
    println!(
        "{}",
        serde_json::json!({ "origin": fixture.origin, "caPem": fixture.ca_pem })
    );
    io::stdout().flush()?;
    std::future::pending::<()>().await;
    Ok(())
}
