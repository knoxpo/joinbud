use std::sync::Arc;
use std::time::Duration;

use joinbud_flux::{Bytes, CancellationToken, FluxClient, FluxConfig, FluxError, Request};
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
pub struct NativeResponse {
    pub status: u32,
    pub headers: Vec<NativeHeader>,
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
    max_request_bytes: u32,
    max_in_flight: u32,
    total_timeout_ms: u32,
}

#[napi]
impl NativeClient {
    #[napi(constructor)]
    pub fn new(options: NativeConfig) -> Result<Self> {
        let mut config = FluxConfig::new(options.origin).map_err(invalid_config)?;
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
        let client = FluxClient::new(config).map_err(invalid_config)?;
        Ok(Self {
            client: Some(Arc::new(client)),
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
        self.client.take();
    }

    #[napi]
    pub fn send<'env>(
        &self,
        env: &'env Env,
        request: NativeRequest,
        cancellation: &NativeCancellation,
    ) -> Result<PromiseRaw<'env, NativeOutcome>> {
        let client = self
            .client
            .as_ref()
            .cloned()
            .ok_or_else(|| Error::new(Status::Closing, "Flux client is closed"))?;
        if request.body.len() > self.max_request_bytes as usize {
            return Err(Error::new(
                Status::InvalidArg,
                "Flux request body exceeds its byte limit",
            ));
        }
        let cancel = cancellation.token.clone();
        let mut builder = Request::builder()
            .method(request.method.as_str())
            .uri(request.url);
        for header in request.headers {
            builder = builder.header(header.name, &header.value[..]);
        }
        let request = builder
            .body(Bytes::copy_from_slice(&request.body))
            .map_err(|_| Error::new(Status::InvalidArg, "Invalid Flux request"))?;
        env.spawn_future(async move {
            let outcome = match client.send_buffered(request, cancel).await {
                Ok(response) => {
                    let (parts, body) = response.into_parts();
                    NativeOutcome {
                        response: Some(NativeResponse {
                            status: parts.status.as_u16().into(),
                            headers: parts
                                .headers
                                .iter()
                                .map(|(name, value)| NativeHeader {
                                    name: name.as_str().to_owned(),
                                    value: value.as_bytes().to_vec().into(),
                                })
                                .collect(),
                            body: Vec::from(body).into(),
                        }),
                        failure: None,
                    }
                }
                Err(error) => NativeOutcome {
                    response: None,
                    failure: Some(NativeFailure {
                        code: error.kind().as_str().to_owned(),
                        message: error.to_string(),
                        may_have_executed: error.may_have_executed(),
                    }),
                },
            };
            Ok(outcome)
        })
    }
}

fn invalid_config(error: FluxError) -> Error {
    Error::new(Status::InvalidArg, error.to_string())
}
