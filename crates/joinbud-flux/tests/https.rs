mod support;

use std::collections::HashSet;
use std::time::Duration;

use futures_util::future::join_all;
use hyper::{StatusCode, Version};
use joinbud_flux::{
    Bytes, CancellationToken, FluxClient, FluxConfig, Request, Response, TlsProvider,
};
use support::{Fixture, Protocol, TlsProfile};

const PROVIDERS: &[TlsProvider] = &[
    TlsProvider::AwsLc,
    #[cfg(feature = "openssl")]
    TlsProvider::OpenSsl,
];

fn configured(fixture: &Fixture, configure: impl FnOnce(&mut FluxConfig)) -> FluxClient {
    let mut config = FluxConfig::new(&fixture.origin).unwrap();
    config.private_ca_pem = Some(fixture.ca_pem.as_bytes().to_vec());
    configure(&mut config);
    FluxClient::new(config).unwrap()
}

fn request(uri: &str) -> Request<Bytes> {
    Request::builder().uri(uri).body(Bytes::new()).unwrap()
}

async fn get(client: &FluxClient, uri: &str) -> Response<Bytes> {
    client
        .send_buffered(request(uri), CancellationToken::new())
        .await
        .unwrap()
}

async fn count(client: &FluxClient, path: &str) -> usize {
    let response = get(client, &format!("/count?path={path}")).await;
    assert_eq!(response.status(), StatusCode::OK);
    std::str::from_utf8(response.body())
        .unwrap()
        .parse()
        .unwrap()
}

#[tokio::test]
async fn negotiates_http_1_and_2_and_reuses_a_connection() {
    for (protocol, version) in [
        (Protocol::Http1, Version::HTTP_11),
        (Protocol::Http2, Version::HTTP_2),
    ] {
        let fixture = Fixture::start(protocol).await.unwrap();
        let client = configured(&fixture, |_| {});
        let first = get(&client, "/ok").await;
        let second = get(&client, "/ok").await;
        assert_eq!(first.status(), StatusCode::OK);
        assert_eq!(first.version(), version);
        assert_eq!(second.version(), version);
        assert_eq!(first.body(), "flux ok");
        assert_eq!(second.body(), "flux ok");
        assert_eq!(
            first.headers()["x-connection-id"],
            second.headers()["x-connection-id"]
        );
        assert_eq!(count(&client, "/ok").await, 2);
    }
}

#[tokio::test]
async fn selected_providers_connect_to_hybrid_only_tls13_over_http_1_and_2() {
    for (protocol, version) in [
        (Protocol::Http1, Version::HTTP_11),
        (Protocol::Http2, Version::HTTP_2),
    ] {
        let fixture = Fixture::start_with_tls(protocol, Some(TlsProfile::HybridTls13))
            .await
            .unwrap();
        let clients: Vec<_> = PROVIDERS
            .iter()
            .map(|&provider| configured(&fixture, |config| config.tls_provider = provider))
            .collect();
        let responses = join_all(clients.iter().map(|client| get(client, "/ok"))).await;
        let mut connections = HashSet::new();
        for response in &responses {
            assert_eq!(response.status(), StatusCode::OK);
            assert_eq!(response.version(), version);
            assert_eq!(response.headers()["x-tls-version"], "TLSv1.3");
            assert_eq!(response.headers()["x-tls-key-exchange"], "X25519MLKEM768");
            assert_eq!(response.body(), "flux ok");
            assert!(connections.insert(&response.headers()["x-connection-id"]));
        }
        assert_eq!(count(&clients[0], "/ok").await, PROVIDERS.len());
    }
}

#[tokio::test]
async fn selected_providers_connect_to_tls12_only() {
    let fixture = Fixture::start_with_tls(Protocol::Http1, Some(TlsProfile::Tls12))
        .await
        .unwrap();
    for &provider in PROVIDERS {
        let client = configured(&fixture, |config| config.tls_provider = provider);
        let response = get(&client, "/ok").await;
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.version(), Version::HTTP_11);
        assert_eq!(response.headers()["x-tls-version"], "TLSv1.2");
        assert_eq!(response.body(), "flux ok");
    }
}

#[tokio::test]
async fn rejects_other_origins_redirects_and_authority_overrides() {
    let fixture = Fixture::start(Protocol::Http1).await.unwrap();
    let other_fixture = Fixture::start(Protocol::Http1).await.unwrap();
    let client = configured(&fixture, |_| {});
    let other_client = configured(&other_fixture, |_| {});

    for request in [
        request(&format!("{}/ok", other_fixture.origin)),
        request("/redirect"),
        Request::builder()
            .uri("/ok")
            .header("host", "unrelated.example")
            .body(Bytes::new())
            .unwrap(),
    ] {
        let error = client
            .send_buffered(request, CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(error.kind().as_str(), "POLICY_VIOLATION");
    }
    assert_eq!(count(&client, "/redirect").await, 1);
    assert_eq!(count(&client, "/ok").await, 0);
    assert_eq!(count(&other_client, "/ok").await, 0);
}

#[tokio::test]
async fn checks_certificate_trust_and_name() {
    let fixture = Fixture::start(Protocol::Http1).await.unwrap();
    let wrong_name = fixture.origin.replace("localhost", "127.0.0.1");

    for &provider in PROVIDERS {
        let mut untrusted_config = FluxConfig::new(&fixture.origin).unwrap();
        untrusted_config.tls_provider = provider;
        let mut wrong_name_config = FluxConfig::new(&wrong_name).unwrap();
        wrong_name_config.tls_provider = provider;
        wrong_name_config.private_ca_pem = Some(fixture.ca_pem.as_bytes().to_vec());

        for config in [untrusted_config, wrong_name_config] {
            let client = FluxClient::new(config).unwrap();
            let error = client
                .send_buffered(request("/ok"), CancellationToken::new())
                .await
                .unwrap_err();
            assert_eq!(error.kind().as_str(), "NETWORK", "{provider:?}");
        }
    }

    let client = configured(&fixture, |_| {});
    assert_eq!(count(&client, "/ok").await, 0);
    for &provider in PROVIDERS {
        let client = configured(&fixture, |config| config.tls_provider = provider);
        assert_eq!(get(&client, "/ok").await.status(), StatusCode::OK);
    }
}

#[tokio::test]
async fn times_out_on_stalled_headers_and_rejects_a_pre_aborted_request() {
    let fixture = Fixture::start(Protocol::Http1).await.unwrap();
    let client = configured(&fixture, |config| {
        config.total_timeout = Duration::from_millis(500);
    });
    let error = client
        .send_buffered(request("/slow"), CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(error.kind().as_str(), "TIMEOUT");
    assert_eq!(count(&client, "/slow").await, 1);

    let cancelled = CancellationToken::new();
    cancelled.cancel();
    let error = client
        .send_buffered(request("/ok"), cancelled)
        .await
        .unwrap_err();
    assert_eq!(error.kind().as_str(), "ABORTED");
    assert_eq!(count(&client, "/ok").await, 0);
}

#[tokio::test]
async fn enforces_request_and_streamed_response_size_limits() {
    let fixture = Fixture::start(Protocol::Http1).await.unwrap();
    let client = configured(&fixture, |config| {
        config.max_request_bytes = 64;
        config.max_response_bytes = 6 * 1024;
    });
    let oversized_request = Request::post("/echo")
        .body(Bytes::from(vec![b'x'; 65]))
        .unwrap();
    let error = client
        .send_buffered(oversized_request, CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(error.kind().as_str(), "RESOURCE_LIMIT");
    assert_eq!(count(&client, "/echo").await, 0);

    let error = client
        .send_buffered(request("/large"), CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(error.kind().as_str(), "RESOURCE_LIMIT");
    assert_eq!(count(&client, "/large").await, 1);
}

#[tokio::test]
async fn retains_the_slot_during_a_stream_and_releases_it_on_abort() {
    let fixture = Fixture::start(Protocol::Http2).await.unwrap();
    let client = configured(&fixture, |config| config.max_in_flight = 1);
    let cancel = CancellationToken::new();
    let mut response = client
        .send(request("/stall"), cancel.clone())
        .await
        .unwrap();
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.version(), Version::HTTP_2);
    assert_eq!(response.headers()["x-stream"], "ready");
    assert_eq!(response.next_chunk().await.unwrap().unwrap(), "first");

    let error = client
        .send_buffered(request("/ok"), CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(error.kind().as_str(), "RESOURCE_LIMIT");

    cancel.cancel();
    assert_eq!(
        response.next_chunk().await.unwrap_err().kind().as_str(),
        "ABORTED"
    );
    assert_eq!(get(&client, "/ok").await.status(), StatusCode::OK);
    assert_eq!(count(&client, "/ok").await, 1);
}

#[tokio::test]
async fn reports_an_unknown_mutation_outcome_and_does_not_send_again() {
    let fixture = Fixture::start(Protocol::Http1).await.unwrap();
    let client = configured(&fixture, |_| {});
    let request = Request::post("/unknown")
        .body(Bytes::from_static(b"submit"))
        .unwrap();
    let error = client
        .send_buffered(request, CancellationToken::new())
        .await
        .unwrap_err();
    assert_eq!(error.kind().as_str(), "OUTCOME_UNKNOWN");
    assert!(error.may_have_executed());
    assert_eq!(count(&client, "/unknown").await, 1);
}
