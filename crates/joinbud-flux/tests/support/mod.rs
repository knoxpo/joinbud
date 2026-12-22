use std::collections::HashMap;
use std::convert::Infallible;
use std::error::Error;
use std::io;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use futures_util::{StreamExt, stream};
use http_body_util::{BodyExt, Full, StreamBody, combinators::UnsyncBoxBody};
use hyper::body::{Bytes, Frame, Incoming};
use hyper::header::{AUTHORIZATION, CONTENT_TYPE, LOCATION, SET_COOKIE};
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto::Builder;
use rcgen::{BasicConstraints, CertificateParams, CertifiedIssuer, ExtendedKeyUsagePurpose};
use rcgen::{IsCa, KeyPair, KeyUsagePurpose};
use tokio::net::TcpListener;
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::sleep;
use tokio_rustls::TlsAcceptor;
use tokio_rustls::rustls::crypto::aws_lc_rs;
use tokio_rustls::rustls::pki_types::PrivatePkcs8KeyDer;
use tokio_rustls::rustls::{self, NamedGroup, ProtocolVersion, ServerConfig};

const RESPONSE_DELAY: Duration = Duration::from_millis(1500);

type FixtureBody = UnsyncBoxBody<Bytes, Infallible>;
type RequestCounts = Arc<Mutex<HashMap<String, usize>>>;

#[derive(Clone, Copy)]
pub enum Protocol {
    Http1,
    Http2,
}

pub enum TlsProfile {
    HybridTls13,
    Tls12,
}

pub struct Fixture {
    pub origin: String,
    pub ca_pem: String,
    task: JoinHandle<()>,
}

impl Fixture {
    pub async fn start(protocol: Protocol) -> Result<Self, Box<dyn Error>> {
        Self::start_with_tls(protocol, None).await
    }

    pub async fn start_with_tls(
        protocol: Protocol,
        profile: Option<TlsProfile>,
    ) -> Result<Self, Box<dyn Error>> {
        let mut ca_params = CertificateParams::new(Vec::new())?;
        ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        ca_params.key_usages = vec![KeyUsagePurpose::KeyCertSign];
        let ca = CertifiedIssuer::self_signed(ca_params, KeyPair::generate()?)?;

        let mut server_params = CertificateParams::new(vec!["localhost".into()])?;
        server_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let server_key = KeyPair::generate()?;
        let server_cert = server_params.signed_by(&server_key, &ca)?;
        let mut provider = aws_lc_rs::default_provider();
        let versions = match profile {
            None => rustls::DEFAULT_VERSIONS,
            Some(TlsProfile::HybridTls13) => {
                provider
                    .kx_groups
                    .retain(|group| group.name() == NamedGroup::X25519MLKEM768);
                &[&rustls::version::TLS13]
            }
            Some(TlsProfile::Tls12) => &[&rustls::version::TLS12],
        };
        let mut tls = ServerConfig::builder_with_provider(Arc::new(provider))
            .with_protocol_versions(versions)?
            .with_no_client_auth()
            .with_single_cert(
                vec![server_cert.der().clone()],
                PrivatePkcs8KeyDer::from(server_key.serialize_der()).into(),
            )?;
        tls.alpn_protocols = vec![match protocol {
            Protocol::Http1 => b"http/1.1".to_vec(),
            Protocol::Http2 => b"h2".to_vec(),
        }];

        let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await?;
        let port = listener.local_addr()?.port();
        let task = tokio::spawn(serve(listener, TlsAcceptor::from(Arc::new(tls))));
        Ok(Self {
            origin: format!("https://localhost:{port}"),
            ca_pem: ca.pem(),
            task,
        })
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn serve(listener: TcpListener, acceptor: TlsAcceptor) {
    let mut connections = JoinSet::new();
    let counts = RequestCounts::default();
    let mut connection_id = 0usize;
    loop {
        tokio::select! {
            accepted = listener.accept() => {
                let Ok((socket, _)) = accepted else { break };
                connection_id += 1;
                let current_id = connection_id;
                let acceptor = acceptor.clone();
                let counts = counts.clone();
                connections.spawn(async move {
                    let Ok(stream) = acceptor.accept(socket).await else { return };
                    let (_, connection) = stream.get_ref();
                    let tls_version = match connection.protocol_version() {
                        Some(ProtocolVersion::TLSv1_2) => "TLSv1.2",
                        Some(ProtocolVersion::TLSv1_3) => "TLSv1.3",
                        _ => "unexpected",
                    };
                    let key_exchange = match connection.negotiated_key_exchange_group() {
                        Some(group) if group.name() == NamedGroup::X25519MLKEM768 => "X25519MLKEM768",
                        _ => "other",
                    };
                    let service = service_fn(move |request| {
                        respond(request, counts.clone(), current_id, tls_version, key_exchange)
                    });
                    let _ = Builder::new(TokioExecutor::new())
                        .serve_connection(TokioIo::new(stream), service)
                        .await;
                });
            }
            _ = connections.join_next(), if !connections.is_empty() => {}
        }
    }
}

async fn respond(
    request: Request<Incoming>,
    counts: RequestCounts,
    connection_id: usize,
    tls_version: &str,
    key_exchange: &str,
) -> Result<Response<FixtureBody>, io::Error> {
    let (parts, body) = request.into_parts();
    let path = parts.uri.path();
    let version = match parts.version {
        hyper::Version::HTTP_11 => "HTTP/1.1",
        hyper::Version::HTTP_2 => "HTTP/2.0",
        _ => "unexpected",
    };
    *counts.lock().unwrap().entry(path.to_owned()).or_default() += 1;
    let mut response = Response::builder()
        .header("x-connection-id", connection_id.to_string())
        .header("x-http-version", version)
        .header("x-tls-version", tls_version)
        .header("x-tls-key-exchange", key_exchange);

    let body = match path {
        "/ok" => {
            response = response
                .header(
                    "x-flux-header-bytes",
                    b"\x80\x85caf\xe9\xc3\xa9\xff".as_slice(),
                )
                .header(SET_COOKIE, "first=1; Path=/")
                .header(SET_COOKIE, "second=2; Path=/");
            full("flux ok")
        }
        "/inspect" => {
            response = response
                .header(CONTENT_TYPE, "application/json")
                .header("x-repeat", "first")
                .header("x-repeat", "second");
            full(
                serde_json::json!({
                    "method": parts.method.as_str(),
                    "version": version,
                    "path": path,
                    "query": parts.uri.query(),
                })
                .to_string(),
            )
        }
        "/echo" => {
            if let Some(content_type) = parts.headers.get(CONTENT_TYPE) {
                response = response.header(CONTENT_TYPE, content_type);
            }
            full(body.collect().await.map_err(io::Error::other)?.to_bytes())
        }
        "/scope" => {
            response = response.header(CONTENT_TYPE, "text/plain");
            full(
                match parts
                    .headers
                    .get(AUTHORIZATION)
                    .and_then(|value| value.to_str().ok())
                {
                    Some("Bearer flux-test-alpha") => "alpha",
                    Some("Bearer flux-test-beta") => "beta",
                    Some("Bearer flux-test-orders") => "orders",
                    Some("Bearer flux-test-override") => "override",
                    _ => "missing",
                },
            )
        }
        "/redirect" => {
            response = response.status(StatusCode::FOUND).header(LOCATION, "/ok");
            full(Bytes::new())
        }
        "/slow" => {
            sleep(RESPONSE_DELAY).await;
            full("too slow")
        }
        "/stream" => {
            response = response.header("x-stream", "ready");
            let chunks = stream::iter([Ok(Frame::data(Bytes::from_static(b"first")))]).chain(
                stream::once(async {
                    sleep(RESPONSE_DELAY).await;
                    Ok(Frame::data(Bytes::from_static(b"second")))
                }),
            );
            BodyExt::boxed_unsync(StreamBody::new(chunks))
        }
        "/stall" => {
            response = response.header("x-stream", "ready");
            let chunks = stream::once(async move {
                *counts
                    .lock()
                    .unwrap()
                    .entry("/stall-body".into())
                    .or_default() += 1;
                Ok(Frame::data(Bytes::from_static(b"first")))
            })
            .chain(stream::pending());
            BodyExt::boxed_unsync(StreamBody::new(chunks))
        }
        "/large" => {
            let chunks =
                stream::iter((0..8).map(|_| Ok(Frame::data(Bytes::from(vec![b'x'; 4096])))));
            BodyExt::boxed_unsync(StreamBody::new(chunks))
        }
        "/unknown" => {
            body.collect().await.map_err(io::Error::other)?;
            return Err(io::Error::other(
                "fixture closed after receiving the request",
            ));
        }
        "/count" => {
            let target = parts
                .uri
                .query()
                .and_then(|query| query.strip_prefix("path="))
                .unwrap_or_default();
            let count = counts.lock().unwrap().get(target).copied().unwrap_or(0);
            full(count.to_string())
        }
        _ => {
            response = response.status(StatusCode::NOT_FOUND);
            full("not found")
        }
    };
    let body = if parts.method == Method::HEAD {
        full(Bytes::new())
    } else {
        body
    };
    response.body(body).map_err(io::Error::other)
}

fn full(body: impl Into<Bytes>) -> FixtureBody {
    Full::new(body.into()).boxed_unsync()
}
