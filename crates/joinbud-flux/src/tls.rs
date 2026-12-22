use std::sync::Arc;
#[cfg(feature = "openssl")]
use std::sync::OnceLock;

use rustls::crypto::{CryptoProvider, aws_lc_rs};
use rustls::pki_types::{CertificateDer, pem::PemObject};
use rustls::{ClientConfig, RootCertStore};
use rustls_platform_verifier::BuilderVerifierExt;

use crate::{FluxError, FluxErrorKind};

/// Cryptographic implementation for one Flux client. Both options use Rustls.
#[derive(Clone, Copy, Debug, Default, Eq, PartialEq)]
pub enum TlsProvider {
    #[default]
    AwsLc,
    /// Statically linked OpenSSL when compiled with the `openssl` Cargo feature.
    OpenSsl,
}

pub(crate) fn client_config(
    selection: TlsProvider,
    private_ca_pem: Option<&[u8]>,
) -> Result<ClientConfig, FluxError> {
    let provider = match selection {
        TlsProvider::AwsLc => Arc::new(aws_lc_rs::default_provider()),
        TlsProvider::OpenSsl => openssl_provider()?,
    };
    let builder = ClientConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|_| invalid_config("Could not configure TLS protocol versions"))?;

    let builder = if let Some(pem) = private_ca_pem {
        let mut roots = RootCertStore::empty();
        for certificate in CertificateDer::pem_slice_iter(pem) {
            let certificate = certificate.map_err(|_| invalid_config("Invalid private CA PEM"))?;
            roots
                .add(certificate)
                .map_err(|_| invalid_config("Invalid private CA certificate"))?;
        }
        if roots.is_empty() {
            return Err(invalid_config("Invalid private CA PEM"));
        }
        builder.with_root_certificates(roots)
    } else {
        builder
            .with_platform_verifier()
            .map_err(|_| invalid_config("Could not configure platform certificate verification"))?
    };
    let mut config = builder.with_no_client_auth();
    // Reqwest delegates ALPN to a supplied Rustls configuration.
    config.alpn_protocols = vec![b"h2".to_vec(), b"http/1.1".to_vec()];
    Ok(config)
}

fn invalid_config(message: &'static str) -> FluxError {
    FluxError::new(FluxErrorKind::InvalidRequest, message, false)
}

#[cfg(not(feature = "openssl"))]
fn openssl_provider() -> Result<Arc<CryptoProvider>, FluxError> {
    Err(invalid_config("Flux was built without OpenSSL support"))
}

#[cfg(feature = "openssl")]
fn openssl_provider() -> Result<Arc<CryptoProvider>, FluxError> {
    static PROVIDER: OnceLock<Result<Arc<CryptoProvider>, &'static str>> = OnceLock::new();
    PROVIDER
        .get_or_init(|| {
            let aws = aws_lc_rs::default_provider();
            let mut provider = rustls_openssl::default_provider();
            // Match Flux's existing negotiation policy and fail closed if the bundled
            // provider lacks any required suite or group, including X25519MLKEM768.
            provider.cipher_suites = aws
                .cipher_suites
                .iter()
                .map(|suite| {
                    provider
                        .cipher_suites
                        .iter()
                        .find(|candidate| candidate.suite() == suite.suite())
                        .copied()
                        .ok_or("OpenSSL is missing a required TLS cipher suite")
                })
                .collect::<Result<_, _>>()?;
            provider.kx_groups = aws
                .kx_groups
                .iter()
                .map(|group| {
                    provider
                        .kx_groups
                        .iter()
                        .find(|candidate| candidate.name() == group.name())
                        .copied()
                        .ok_or("OpenSSL is missing a required TLS key exchange group")
                })
                .collect::<Result<_, _>>()?;
            // Keep identical certificate-chain and handshake signature verification,
            // including AWS-LC's ML-DSA and ECDSA P-521 support.
            provider.signature_verification_algorithms = aws.signature_verification_algorithms;
            Ok(Arc::new(provider))
        })
        .clone()
        .map_err(invalid_config)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(feature = "openssl")]
    #[test]
    fn selects_providers_per_client_without_registering_a_process_default() {
        let before = CryptoProvider::get_default().cloned();
        let openssl = client_config(TlsProvider::OpenSsl, None).unwrap();
        let aws = client_config(TlsProvider::AwsLc, None).unwrap();
        let second_openssl = client_config(TlsProvider::OpenSsl, None).unwrap();

        assert!(!Arc::ptr_eq(
            aws.crypto_provider(),
            openssl.crypto_provider()
        ));
        assert!(Arc::ptr_eq(
            openssl.crypto_provider(),
            second_openssl.crypto_provider()
        ));
        assert!(Arc::ptr_eq(
            openssl.crypto_provider(),
            &openssl_provider().unwrap()
        ));
        let groups = |config: &ClientConfig| {
            config
                .crypto_provider()
                .kx_groups
                .iter()
                .map(|group| group.name())
                .collect::<Vec<_>>()
        };
        assert_eq!(groups(&aws), groups(&openssl));
        assert!(groups(&openssl).contains(&rustls::NamedGroup::X25519MLKEM768));
        assert_eq!(
            aws.crypto_provider()
                .signature_verification_algorithms
                .supported_schemes(),
            openssl
                .crypto_provider()
                .signature_verification_algorithms
                .supported_schemes()
        );
        match (before.as_ref(), CryptoProvider::get_default()) {
            (Some(before), Some(after)) => assert!(Arc::ptr_eq(before, after)),
            (None, None) => {}
            _ => panic!("Flux changed the process-wide Rustls provider"),
        }
    }

    #[cfg(not(feature = "openssl"))]
    #[test]
    fn rejects_unavailable_provider_instead_of_falling_back() {
        let error = client_config(TlsProvider::OpenSsl, None).unwrap_err();
        assert_eq!(error.to_string(), "Flux was built without OpenSSL support");
    }
}
