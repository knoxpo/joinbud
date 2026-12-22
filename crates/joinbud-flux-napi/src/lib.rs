use std::sync::Arc;
#[cfg(feature = "openssl")]
use std::sync::OnceLock;
use std::time::{Duration, Instant};

use joinbud_flux::{
    Bytes, CancellationToken, FluxClient, FluxConfig, FluxError, FluxErrorKind, Request, Response,
    TlsProvider,
};
use napi::bindgen_prelude::{Buffer, Env, Error, PromiseRaw, Result, Status};
use napi_derive::napi;

#[napi(object)]
pub struct NativeConfig {
    pub origin: String,
    pub connect_timeout_ms: Option<u32>,
    pub read_timeout_ms: Option<u32>,
    pub total_timeout_ms: Option<u32>,
    pub max_request_bytes: Option<u32>,
    pub max_response_bytes: Option<u32>,
    pub max_in_flight: Option<u32>,
    pub max_idle_per_origin: Option<u32>,
    pub private_ca_pem: Option<String>,
    pub tls_provider: Option<String>,
}

#[napi(object)]
pub struct NativeHeader {
    pub name: String,
    pub value: Buffer,
}

#[napi(object, object_to_js = false)]
pub struct NativeRequest {
    pub method: String,
    pub url: String,
    pub headers: Vec<NativeHeader>,
    pub body: Buffer,
}

#[napi(object, object_from_js = false)]
pub struct NativeResponseHeader {
    pub name: String,
    pub value: String,
}

#[napi(object, object_from_js = false)]
pub struct NativeResponse {
    pub status: u32,
    pub headers: Vec<NativeResponseHeader>,
    pub body: Buffer,
}

#[napi(object, object_from_js = false)]
pub struct NativeFailure {
    pub code: String,
    pub message: String,
    pub may_have_executed: bool,
}

#[napi(object, object_from_js = false)]
pub struct NativeOutcome {
    pub response: Option<NativeResponse>,
    pub failure: Option<NativeFailure>,
}

#[napi]
pub struct NativeCancellation {
    token: CancellationToken,
}

#[napi]
impl NativeCancellation {
    #[napi(constructor)]
    pub fn new() -> Self {
        Self {
            token: CancellationToken::new(),
        }
    }

    #[napi]
    pub fn cancel(&self) {
        self.token.cancel();
    }
}

impl Default for NativeCancellation {
    fn default() -> Self {
        Self::new()
    }
}

#[napi]
pub struct NativeClient {
    client: Option<Arc<FluxClient>>,
    lifetime: CancellationToken,
    max_request_bytes: u32,
    max_in_flight: u32,
    total_timeout_ms: u32,
}

#[napi]
impl NativeClient {
    #[napi(constructor)]
    pub fn new(options: NativeConfig) -> Result<Self> {
        let mut config = FluxConfig::new(options.origin).map_err(invalid_config)?;
        if let Some(provider) = options.tls_provider {
            config.tls_provider = match provider.as_str() {
                "aws-lc" => TlsProvider::AwsLc,
                "openssl" => TlsProvider::OpenSsl,
                _ => {
                    return Err(Error::new(
                        Status::InvalidArg,
                        "Invalid Flux option tlsProvider",
                    ));
                }
            };
        }
        if let Some(value) = options.connect_timeout_ms {
            config.connect_timeout = Duration::from_millis(value.into());
        }
        if let Some(value) = options.read_timeout_ms {
            config.read_timeout = Duration::from_millis(value.into());
        }
        if let Some(value) = options.total_timeout_ms {
            config.total_timeout = Duration::from_millis(value.into());
        }
        if let Some(value) = options.max_request_bytes {
            config.max_request_bytes = value as usize;
        }
        if let Some(value) = options.max_response_bytes {
            config.max_response_bytes = value as usize;
        }
        if let Some(value) = options.max_in_flight {
            config.max_in_flight = value as usize;
        }
        if let Some(value) = options.max_idle_per_origin {
            config.max_idle_per_origin = value as usize;
        }
        config.private_ca_pem = options.private_ca_pem.map(String::into_bytes);
        let max_request_bytes = config.max_request_bytes as u32;
        let max_in_flight = config.max_in_flight as u32;
        let total_timeout_ms = config.total_timeout.as_millis() as u32;
        #[cfg(feature = "openssl")]
        if config.tls_provider == TlsProvider::OpenSsl {
            initialize_bundled_openssl()?;
        }
        let client = FluxClient::new(config).map_err(invalid_config)?;
        Ok(Self {
            client: Some(Arc::new(client)),
            lifetime: CancellationToken::new(),
            max_request_bytes,
            max_in_flight,
            total_timeout_ms,
        })
    }

    #[napi(getter)]
    pub fn max_request_bytes(&self) -> u32 {
        self.max_request_bytes
    }

    #[napi(getter)]
    pub fn max_in_flight(&self) -> u32 {
        self.max_in_flight
    }

    #[napi(getter)]
    pub fn total_timeout_ms(&self) -> u32 {
        self.total_timeout_ms
    }

    #[napi]
    pub fn close(&mut self) {
        self.lifetime.cancel();
        self.client.take();
    }

    #[napi]
    pub fn send<'env>(
        &self,
        env: &'env Env,
        request: NativeRequest,
        cancellation: &NativeCancellation,
    ) -> Result<PromiseRaw<'env, NativeOutcome>> {
        let client = self.open_client()?;
        if request.body.len() > self.max_request_bytes as usize {
            return Err(Error::new(
                Status::InvalidArg,
                "Flux request body exceeds its byte limit",
            ));
        }
        let mut builder = Request::builder()
            .method(request.method.as_str())
            .uri(request.url);
        for header in request.headers {
            builder = builder.header(header.name, &header.value[..]);
        }
        let request = builder
            .body(Bytes::copy_from_slice(&request.body))
            .map_err(|_| invalid_request())?;
        let cancel = cancellation.token.clone();
        env.spawn_future(
            async move { Ok(native_outcome(client.send_buffered(request, cancel).await)) },
        )
    }

    #[napi]
    pub fn send_get<'env>(
        &self,
        env: &'env Env,
        url: String,
    ) -> Result<PromiseRaw<'env, NativeOutcome>> {
        let deadline = Instant::now() + Duration::from_millis(self.total_timeout_ms.into());
        let client = self.open_client()?;
        let cancel = self.lifetime.clone();
        let request = Request::builder()
            .method("GET")
            .uri(url)
            .body(Bytes::new())
            .map_err(|_| invalid_request())?;
        env.spawn_future(async move {
            if cancel.is_cancelled() {
                return Ok(native_failure(
                    FluxErrorKind::Aborted,
                    "Request was cancelled",
                    false,
                ));
            }
            // A task which starts after its deadline must not begin a network request.
            if Instant::now() >= deadline {
                return Ok(get_timed_out());
            }
            let result = tokio::time::timeout_at(
                tokio::time::Instant::from_std(deadline),
                client.send_buffered(request, cancel),
            )
            .await;
            Ok(match result {
                Ok(result) if Instant::now() < deadline => native_outcome(result),
                _ => get_timed_out(),
            })
        })
    }
}

fn invalid_request() -> Error {
    Error::new(Status::InvalidArg, "Invalid Flux request")
}

impl NativeClient {
    fn open_client(&self) -> Result<Arc<FluxClient>> {
        self.client
            .as_ref()
            .cloned()
            .ok_or_else(|| Error::new(Status::Closing, "Flux client is closed"))
    }
}

fn native_failure(
    kind: FluxErrorKind,
    message: impl Into<String>,
    may_have_executed: bool,
) -> NativeOutcome {
    NativeOutcome {
        response: None,
        failure: Some(NativeFailure {
            code: kind.as_str().to_owned(),
            message: message.into(),
            may_have_executed,
        }),
    }
}

fn get_timed_out() -> NativeOutcome {
    native_failure(
        FluxErrorKind::Timeout,
        "Flux request exceeded its deadline",
        false,
    )
}

fn native_outcome(result: std::result::Result<Response<Bytes>, FluxError>) -> NativeOutcome {
    match result {
        Ok(response) => {
            let (parts, body) = response.into_parts();
            NativeOutcome {
                response: Some(NativeResponse {
                    status: parts.status.as_u16().into(),
                    headers: parts
                        .headers
                        .iter()
                        .map(|(name, value)| NativeResponseHeader {
                            name: name.as_str().to_owned(),
                            value: match value.to_str() {
                                Ok(text) => text.to_owned(),
                                // Web Headers use ByteString and preserve each wire byte.
                                Err(_) => {
                                    value.as_bytes().iter().copied().map(char::from).collect()
                                }
                            },
                        })
                        .collect(),
                    body: Vec::from(body).into(),
                }),
                failure: None,
            }
        }
        Err(error) => native_failure(error.kind(), error.to_string(), error.may_have_executed()),
    }
}

#[cfg(feature = "openssl")]
fn initialize_bundled_openssl() -> Result<()> {
    // Defined in OpenSSL's crypto.h. rust-openssl does not expose this option.
    const OPENSSL_INIT_NO_LOAD_CONFIG: u64 = 0x0000_0080;
    static INITIALIZED: OnceLock<bool> = OnceLock::new();
    let initialized = INITIALIZED.get_or_init(|| {
        // The packaged Mach-O links a private, statically linked OpenSSL copy.
        // Call before provider discovery so it uses the built-in configuration.
        // SAFETY: OpenSSL accepts a null settings pointer with these flags.
        unsafe {
            openssl_sys::OPENSSL_init_ssl(
                OPENSSL_INIT_NO_LOAD_CONFIG
                    | openssl_sys::OPENSSL_INIT_LOAD_SSL_STRINGS
                    | openssl_sys::OPENSSL_INIT_NO_ATEXIT,
                std::ptr::null(),
            ) == 1
        }
    });
    if *initialized {
        Ok(())
    } else {
        Err(Error::new(
            Status::GenericFailure,
            "Could not initialize bundled OpenSSL",
        ))
    }
}

fn invalid_config(error: FluxError) -> Error {
    Error::new(Status::InvalidArg, error.to_string())
}
