//! Loopback HTTPS origin shared by the Rust and JavaScript integration tests.

#[path = "../tests/support/mod.rs"]
mod support;

use std::error::Error;
use std::io::{self, Write};

use support::{Fixture, Protocol, TlsProfile};

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    let mut args = std::env::args().skip(1);
    let protocol = match args.next().as_deref() {
        None | Some("h1") => Protocol::Http1,
        Some("h2") => Protocol::Http2,
        _ => return Err(io::Error::new(io::ErrorKind::InvalidInput, "expected h1 or h2").into()),
    };
    let fixture = match args.next().as_deref() {
        None => Fixture::start(protocol).await?,
        Some("tls13-hybrid") => {
            Fixture::start_with_tls(protocol, Some(TlsProfile::HybridTls13)).await?
        }
        Some("tls12") => Fixture::start_with_tls(protocol, Some(TlsProfile::Tls12)).await?,
        _ => {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "expected tls13-hybrid or tls12",
            )
            .into());
        }
    };
    println!(
        "{}",
        serde_json::json!({ "origin": fixture.origin, "caPem": fixture.ca_pem })
    );
    io::stdout().flush()?;
    std::future::pending::<()>().await;
    Ok(())
}
