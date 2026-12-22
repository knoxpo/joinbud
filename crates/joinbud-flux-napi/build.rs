fn main() {
    #[cfg(feature = "openssl")]
    assert!(
        matches!(std::env::var("DEP_OPENSSL_VENDORED").as_deref(), Ok("1")),
        "The Flux addon requires a private, statically linked OpenSSL build"
    );
    napi_build::setup();
}
