//! A reusable HTTPS client for one application-configured origin.

mod error;

pub use bytes::Bytes;
pub use error::{FluxError, FluxErrorKind};
pub use http::{Request, Response};
pub use tokio_util::sync::CancellationToken;

use bytes::BytesMut;
use http::{HeaderMap, Method, StatusCode, Uri, Version};
use std::fmt;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};
use url::Url;

/// Limits and trust settings for one configured HTTPS origin.
pub struct FluxConfig {
    origin: Url,
    pub connect_timeout: Duration,
    pub read_timeout: Duration,
    pub total_timeout: Duration,
    pub max_request_bytes: usize,
    pub max_response_bytes: usize,
    pub max_in_flight: usize,
    pub max_idle_per_origin: usize,
    /// Optional PEM trust roots for this client in place of the platform roots.
    pub private_ca_pem: Option<Vec<u8>>,
}

impl FluxConfig {
    /// Accepts an HTTPS origin with an optional port and trailing slash.
    pub fn new(origin: impl AsRef<str>) -> Result<Self, FluxError> {
        let origin = Url::parse(origin.as_ref()).map_err(|_| FluxError::invalid_origin())?;
        if origin.scheme() != "https"
            || origin.host().is_none()
            || !origin.username().is_empty()
            || origin.password().is_some()
            || origin.path() != "/"
            || origin.query().is_some()
            || origin.fragment().is_some()
        {
            return Err(FluxError::invalid_origin());
        }

        Ok(Self {
            origin,
            connect_timeout: Duration::from_secs(5),
            read_timeout: Duration::from_secs(15),
            total_timeout: Duration::from_secs(30),
            max_request_bytes: 1024 * 1024,
            max_response_bytes: 8 * 1024 * 1024,
            max_in_flight: 32,
            max_idle_per_origin: 4,
            private_ca_pem: None,
        })
    }
}

/// Clones share their connection pool and in-flight request limit.
#[derive(Clone)]
pub struct FluxClient {
    origin: Url,
    transport: reqwest::Client,
    slots: Arc<Semaphore>,
    max_request_bytes: usize,
    max_response_bytes: usize,
}

impl FluxClient {
    pub fn new(config: FluxConfig) -> Result<Self, FluxError> {
        let now = Instant::now();
        if [
            config.connect_timeout,
            config.read_timeout,
            config.total_timeout,
        ]
        .iter()
        .any(|timeout| timeout.is_zero() || now.checked_add(*timeout).is_none())
            || !(1..=Semaphore::MAX_PERMITS).contains(&config.max_in_flight)
        {
            return Err(FluxError::new(
                FluxErrorKind::InvalidRequest,
                "Invalid Flux timeouts or concurrency limit",
                false,
            ));
        }

        let mut builder = reqwest::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .retry(reqwest::retry::never())
            .no_proxy()
            .no_gzip()
            .no_brotli()
            .no_deflate()
            .no_zstd()
            .connect_timeout(config.connect_timeout)
            .read_timeout(config.read_timeout)
            .timeout(config.total_timeout)
            .pool_idle_timeout(Duration::from_secs(60))
            .pool_max_idle_per_host(config.max_idle_per_origin);
        if let Some(ca_pem) = config.private_ca_pem {
            let roots = reqwest::Certificate::from_pem_bundle(&ca_pem)
                .ok()
                .filter(|roots| !roots.is_empty())
                .ok_or_else(|| {
                    FluxError::new(
                        FluxErrorKind::InvalidRequest,
                        "Invalid private CA PEM",
                        false,
                    )
                })?;
            builder = builder.tls_certs_only(roots);
        }

        let transport = builder.build().map_err(|_| {
            FluxError::new(
                FluxErrorKind::InvalidRequest,
                "Could not configure the HTTPS transport",
                false,
            )
        })?;
        Ok(Self {
            origin: config.origin,
            transport,
            slots: Arc::new(Semaphore::new(config.max_in_flight)),
            max_request_bytes: config.max_request_bytes,
            max_response_bytes: config.max_response_bytes,
        })
    }

    /// Sends one HTTP request and returns headers and a bounded response body.
    ///
    /// The URI can be a path beginning with a slash or a URL on the configured
    /// origin. The transport negotiates the HTTP version. Read the body to
    /// completion or drop the response to release its in-flight slot.
    pub async fn send(
        &self,
        request: Request<Bytes>,
        cancel: CancellationToken,
    ) -> Result<FluxResponse, FluxError> {
        if cancel.is_cancelled() {
            return Err(FluxError::aborted(false));
        }
        let (parts, body) = request.into_parts();
        let url = self.resolve_uri(&parts.uri)?;
        if parts.method == Method::CONNECT || parts.method == Method::TRACE {
            return Err(FluxError::policy("Request method is disabled"));
        }
        if !body.is_empty() && (parts.method == Method::GET || parts.method == Method::HEAD) {
            return Err(FluxError::new(
                FluxErrorKind::InvalidRequest,
                "GET and HEAD requests cannot include a body",
                false,
            ));
        }
        if parts.headers.keys().any(|name| {
            matches!(
                name.as_str(),
                "host"
                    | "content-length"
                    | "connection"
                    | "keep-alive"
                    | "proxy-authenticate"
                    | "proxy-authorization"
                    | "proxy-connection"
                    | "te"
                    | "trailer"
                    | "transfer-encoding"
                    | "upgrade"
            )
        }) {
            return Err(FluxError::policy(
                "Request contains a transport-owned header",
            ));
        }
        if body.len() > self.max_request_bytes {
            return Err(FluxError::limit(
                "Request body exceeds its byte limit",
                false,
            ));
        }

        let may_execute = !parts.method.is_safe();
        let mut outbound = self
            .transport
            .request(parts.method, url)
            .headers(parts.headers);
        if !body.is_empty() {
            outbound = outbound.body(body);
        }
        let request = outbound.build().map_err(|_| {
            FluxError::new(FluxErrorKind::InvalidRequest, "Invalid HTTP request", false)
        })?;
        let slot = self.slots.clone().try_acquire_owned().map_err(|_| {
            FluxError::limit("Client has reached its in-flight request limit", false)
        })?;

        if cancel.is_cancelled() {
            return Err(FluxError::aborted(false));
        }
        let mut response = tokio::select! {
            biased;
            _ = cancel.cancelled() => return Err(FluxError::aborted(may_execute)),
            result = self.transport.execute(request) => {
                result.map_err(|err| FluxError::transport(err, may_execute))?
            }
        };

        let status = response.status();
        if matches!(
            status,
            StatusCode::MOVED_PERMANENTLY
                | StatusCode::FOUND
                | StatusCode::SEE_OTHER
                | StatusCode::TEMPORARY_REDIRECT
                | StatusCode::PERMANENT_REDIRECT
        ) {
            return Err(FluxError::new(
                FluxErrorKind::PolicyViolation,
                "HTTP redirects are disabled",
                may_execute,
            ));
        }
        if response
            .content_length()
            .is_some_and(|length| length > self.max_response_bytes as u64)
        {
            return Err(FluxError::limit(
                "Response body exceeds its byte limit",
                may_execute,
            ));
        }

        Ok(FluxResponse {
            status,
            version: response.version(),
            headers: std::mem::take(response.headers_mut()),
            body: Some(ActiveBody {
                response,
                _slot: slot,
            }),
            cancel,
            may_execute,
            remaining: self.max_response_bytes,
        })
    }

    /// Reads the whole response within the configured limit.
    pub async fn send_buffered(
        &self,
        request: Request<Bytes>,
        cancel: CancellationToken,
    ) -> Result<Response<Bytes>, FluxError> {
        let mut result = self.send(request, cancel).await?;
        let body = if let Some(first) = result.next_chunk().await? {
            if let Some(second) = result.next_chunk().await? {
                let mut buffer = BytesMut::with_capacity(first.len() + second.len());
                buffer.extend_from_slice(&first);
                buffer.extend_from_slice(&second);
                while let Some(chunk) = result.next_chunk().await? {
                    buffer.extend_from_slice(&chunk);
                }
                buffer.freeze()
            } else {
                first
            }
        } else {
            Bytes::new()
        };
        let mut response = Response::new(body);
        *response.status_mut() = result.status;
        *response.version_mut() = result.version;
        *response.headers_mut() = result.headers;
        Ok(response)
    }

    fn resolve_uri(&self, uri: &Uri) -> Result<Url, FluxError> {
        let target = if uri.scheme().is_some() {
            Url::parse(&uri.to_string())
        } else if let Some(path) = uri
            .path_and_query()
            .filter(|path| path.as_str().starts_with('/'))
            && uri.authority().is_none()
        {
            self.origin.join(path.as_str())
        } else {
            return Err(FluxError::policy(
                "Request needs an absolute path or HTTPS URL",
            ));
        };
        let url = target.map_err(|_| {
            FluxError::new(FluxErrorKind::InvalidRequest, "Invalid request URL", false)
        })?;
        if url.scheme() != "https"
            || url.origin() != self.origin.origin()
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(FluxError::policy(
                "Request must use the configured HTTPS origin",
            ));
        }
        Ok(url)
    }
}

struct ActiveBody {
    response: reqwest::Response,
    _slot: OwnedSemaphorePermit,
}

/// Response metadata and chunks read on demand.
pub struct FluxResponse {
    status: StatusCode,
    version: Version,
    headers: HeaderMap,
    body: Option<ActiveBody>,
    cancel: CancellationToken,
    may_execute: bool,
    remaining: usize,
}

impl FluxResponse {
    pub fn status(&self) -> StatusCode {
        self.status
    }

    pub fn headers(&self) -> &HeaderMap {
        &self.headers
    }

    pub fn version(&self) -> Version {
        self.version
    }

    pub async fn next_chunk(&mut self) -> Result<Option<Bytes>, FluxError> {
        let Some(body) = self.body.as_mut() else {
            return Ok(None);
        };
        let result = tokio::select! {
            biased;
            _ = self.cancel.cancelled() => Err(FluxError::aborted(self.may_execute)),
            chunk = body.response.chunk() => {
                chunk.map_err(|err| FluxError::transport(err, self.may_execute))
            }
        };

        match result {
            Ok(Some(chunk)) if chunk.len() <= self.remaining => {
                self.remaining -= chunk.len();
                Ok(Some(chunk))
            }
            Ok(Some(_)) => {
                self.body = None;
                Err(FluxError::limit(
                    "Response body exceeds its byte limit",
                    self.may_execute,
                ))
            }
            finished => {
                self.body = None;
                finished
            }
        }
    }
}

impl fmt::Debug for FluxResponse {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("FluxResponse")
            .field("status", &self.status)
            .field("version", &self.version)
            .finish_non_exhaustive()
    }
}
