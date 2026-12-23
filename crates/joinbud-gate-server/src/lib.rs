#![doc = include_str!("../README.md")]
#![forbid(unsafe_code)]

pub mod accounts;
pub mod control;
pub mod handler;
pub mod health;
pub mod hooks;
pub mod http;
pub mod identities;
pub mod insight;
pub mod measure;
pub mod pipelines;
pub mod repeats;
pub mod roles;
pub mod segments;
pub mod stats;
pub mod store;
pub mod warehouse;

use http::{Origin, Server, now};
use std::fs::OpenOptions;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use store::Failure;
use tokio::net::TcpListener;

/// How to use [`run`].
pub const HELP: &str = "\
Usage:
  serve [options]                 Start the server and its console
  reset-password <name> [--data]  Print a link that sets a new password
  backup <file> [--data]          Copy the database while the server runs

Options:
  --data <file>         Database file (default: gate.db)
  --listen <address>    Address and port (default: 127.0.0.1:4680)
  --public-url <url>    Address people open, such as https://gate.example.com
                        Required when --listen is not this machine only
  --trust-proxy         Take the address of callers from X-Forwarded-For
";

/// Time between two looks for scheduled publications.
const SCHEDULE: Duration = Duration::from_secs(5);
/// Time between two looks for messages of webhooks.
const DELIVERY: Duration = Duration::from_secs(2);

/// Why a command did not work, in words for the person who typed it.
#[derive(Debug)]
pub enum Error {
    /// The arguments are wrong.
    Usage(String),
    /// The arguments are right, but the command failed.
    Failed(String),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (Self::Usage(message) | Self::Failed(message)) = self;
        f.write_str(message)
    }
}

struct Options {
    data: PathBuf,
    listen: SocketAddr,
    public: Option<String>,
    trust_proxy: bool,
    /// What is no option.
    rest: Vec<String>,
}

fn message(failure: Failure) -> String {
    match failure {
        Failure::Refused(code, _) => code.into(),
        Failure::Broken(message) => message,
    }
}

/// Scheme, host and port of an address without anything after it.
fn origin(url: &str) -> Result<String, String> {
    let url = url.trim_end_matches('/').to_ascii_lowercase();
    let host = url
        .strip_prefix("https://")
        .or_else(|| url.strip_prefix("http://"));
    match host {
        Some(host) if !host.is_empty() && !host.contains(['/', '?', '#', '@', ' ']) => Ok(url),
        _ => Err(format!(
            "--public-url must look like https://gate.example.com, not {url}"
        )),
    }
}

fn parse(arguments: impl Iterator<Item = String>) -> Result<Options, String> {
    let mut options = Options {
        data: "gate.db".into(),
        listen: SocketAddr::from(([127, 0, 0, 1], 4680)),
        public: None,
        trust_proxy: false,
        rest: Vec::new(),
    };
    let mut arguments = arguments;
    while let Some(argument) = arguments.next() {
        let mut value = || arguments.next().ok_or(format!("{argument} needs a value"));
        match argument.as_str() {
            "--data" => options.data = value()?.into(),
            "--listen" => {
                let address = value()?;
                options.listen = address
                    .parse()
                    .map_err(|_| format!("--listen needs an address and a port, not {address}"))?;
            }
            "--public-url" => options.public = Some(origin(&value()?)?),
            "--trust-proxy" => options.trust_proxy = true,
            other if other.starts_with('-') => return Err(format!("unknown option {other}")),
            _ => options.rest.push(argument),
        }
    }
    Ok(options)
}

/// Runs a command of the server, with the arguments after the name of the program.
///
/// # Errors
/// Returns what to tell the user when the arguments are wrong or the command fails.
pub fn run(mut arguments: impl Iterator<Item = String>) -> Result<(), Error> {
    let command = arguments.next().unwrap_or_default();
    if ["", "help", "-h", "--help"].contains(&command.as_str()) {
        print!("{HELP}");
        return Ok(());
    }
    let options = parse(arguments).map_err(Error::Usage)?;
    match (command.as_str(), &options.rest[..]) {
        ("serve", []) => {
            if !options.listen.ip().is_loopback() && options.public.is_none() {
                return Err(Error::Usage(
                    "--listen accepts other machines, so --public-url is required".into(),
                ));
            }
            start(options)
        }
        ("reset-password", [name]) => reset_password(&options, name),
        ("backup", [file]) => backup(&options.data, Path::new(file)),
        _ => {
            return Err(Error::Usage(
                "unknown command, or a missing or extra argument. --help lists the commands".into(),
            ));
        }
    }
    .map_err(Error::Failed)
}

/// Opens a database that must exist, for commands that would otherwise create an empty one.
fn existing(path: &Path) -> Result<rusqlite::Connection, String> {
    if !path.is_file() {
        return Err(format!("{} does not exist", path.display()));
    }
    store::open(path).map_err(message)
}

fn reset_password(options: &Options, name: &str) -> Result<(), String> {
    let db = existing(&options.data)?;
    let name = accounts::user_name(Some(&name.into())).map_err(message)?;
    if accounts::password_of(&db, &name)
        .map_err(message)?
        .is_none()
    {
        return Err(format!("{name} has no account that can sign in"));
    }
    let link = accounts::create_link(&db, Some(&name), now()).map_err(message)?;
    accounts::record(
        &db,
        now(),
        "command line",
        "user.link",
        &serde_json::json!({ "user": name }),
    )
    .map_err(message)?;
    let base = options
        .public
        .clone()
        .unwrap_or_else(|| format!("http://{}", options.listen));
    println!("Open this address within 72 hours to set a new password:\n{base}{link}");
    Ok(())
}

fn backup(data: &Path, file: &Path) -> Result<(), String> {
    let db = existing(data)?;
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    // SQLite fills an empty file, which is already closed to other users.
    options
        .open(file)
        .map_err(|error| format!("{}: {error}", file.display()))?;
    let name = file.to_str().ok_or("the name of the file is not UTF-8")?;
    db.execute("VACUUM INTO ?1", [name])
        .map_err(|error| error.to_string())?;
    println!("Copied {} to {name}", data.display());
    Ok(())
}

fn start(options: Options) -> Result<(), String> {
    let db = store::open(&options.data).map_err(message)?;
    let runtime = tokio::runtime::Runtime::new().map_err(|error| error.to_string())?;
    runtime.block_on(async {
        let listener = TcpListener::bind(options.listen)
            .await
            .map_err(|error| format!("{}: {error}", options.listen))?;
        let address = listener.local_addr().map_err(|error| error.to_string())?;
        let port = address.port();
        let allowed = options.public.map_or_else(
            || {
                ["localhost", "127.0.0.1", "[::1]"]
                    .map(|host| format!("http://{host}:{port}"))
                    .into()
            },
            |url| vec![url],
        );
        let base = allowed[0].clone();
        if base.starts_with("http://") && !address.ip().is_loopback() {
            eprintln!("warning: without https, passwords and keys can be read on the network");
        }
        println!(
            "JoinBud Gate runs at {base}, with data in {}",
            options.data.display()
        );
        if accounts::needs_setup(&db).map_err(message)? {
            let link = accounts::create_link(&db, None, now()).map_err(message)?;
            println!("Create the first administrator within 72 hours:\n{base}{link}");
        }
        let origin = Origin {
            allowed,
            trust_proxy: options.trust_proxy,
        };
        let server = Arc::new(Server::new(db, origin));
        tokio::spawn(schedule(Arc::clone(&server)));
        let web = Arc::new(hooks::Web::default());
        tokio::spawn(deliver(Arc::clone(&server), Arc::clone(&web), base));
        tokio::spawn(copy(Arc::clone(&server), web));
        let app = axum::Router::new().fallback(http::serve).with_state(server);
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(stop())
        .await
        .map_err(|error| error.to_string())
    })
}

/// Publishes what is due, for as long as the server runs.
async fn schedule(server: Arc<Server>) {
    let mut interval = tokio::time::interval(SCHEDULE);
    loop {
        interval.tick().await;
        let server = Arc::clone(&server);
        let work = tokio::task::spawn_blocking(move || {
            control::run_due(&mut server.database(), now()).map_err(message)?;
            repeats::run(&mut server.database(), now()).map_err(message)?;
            segments::run_waiting(&mut server.database(), now()).map_err(message)?;
            identities::clean(&server.database(), now()).map_err(message)?;
            measure::clean(&server.database(), now()).map_err(message)?;
            pipelines::run(&mut server.database(), now()).map_err(message)?;
            pipelines::clean(&server.database(), now()).map_err(message)
        });
        match work.await {
            Ok(Ok(_)) => {}
            Ok(Err(error)) => eprintln!("error: scheduled publications: {error}"),
            Err(error) => eprintln!("error: scheduled publications: {error}"),
        }
    }
}

/// Sends the messages of webhooks, for as long as the server runs.
async fn deliver(server: Arc<Server>, web: Arc<hooks::Web>, base: String) {
    let base = Arc::new(base);
    let mut interval = tokio::time::interval(DELIVERY);
    loop {
        interval.tick().await;
        let (server, web, base) = (server.clone(), web.clone(), base.clone());
        let work = tokio::task::spawn_blocking(move || {
            hooks::deliver(&web, &base, &now, &server).map_err(message)
        });
        match work.await {
            Ok(Ok(())) => {}
            Ok(Err(error)) => eprintln!("error: webhooks: {error}"),
            Err(error) => eprintln!("error: webhooks: {error}"),
        }
    }
}

/// Copies events to warehouses, for as long as the server runs. A slow one delays no webhook.
async fn copy(server: Arc<Server>, web: Arc<hooks::Web>) {
    let services = Arc::new(warehouse::Services::default());
    let mut interval = tokio::time::interval(DELIVERY);
    loop {
        interval.tick().await;
        let (server, web, services) = (server.clone(), web.clone(), services.clone());
        let work = tokio::task::spawn_blocking(move || {
            warehouse::deliver(&web, &services, &now, &server).map_err(message)
        });
        match work.await {
            Ok(Ok(())) => {}
            Ok(Err(error)) => eprintln!("error: warehouses: {error}"),
            Err(error) => eprintln!("error: warehouses: {error}"),
        }
    }
}

/// Waits until somebody or the system asks the server to stop.
async fn stop() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{SignalKind, signal};
        if let Ok(mut terminate) = signal(SignalKind::terminate()) {
            tokio::select! {
                _ = tokio::signal::ctrl_c() => {}
                _ = terminate.recv() => {}
            }
            return;
        }
    }
    let _ = tokio::signal::ctrl_c().await;
}
