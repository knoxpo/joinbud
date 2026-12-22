use crate::json::codes;

/// Identifier of the frozen bucketing algorithm. It is part of the hashed input.
pub const ALGORITHM: &str = "fnv1a32-fmix32-v1";

codes! {
    /// Kind of identity a rollout is assigned by.
    pub enum IdentityKind {
        /// The signed-in user.
        SubjectId = "subjectId",
        /// The anonymous visitor.
        AnonymousId = "anonymousId",
        /// The tenant.
        TenantId = "tenantId",
    }
}

/// Maps an identity to a stable bucket from 0 to 9999. Not cryptographic.
pub fn bucket(
    project: &str,
    environment: &str,
    key: &str,
    salt: &str,
    kind: IdentityKind,
    identity: &str,
) -> u32 {
    let fields = [
        ALGORITHM,
        project,
        environment,
        key,
        salt,
        kind.as_str(),
        identity,
    ];
    let mut hash = 0x811c_9dc5_u32;
    for field in fields {
        for byte in (field.len() as u32)
            .to_be_bytes()
            .into_iter()
            .chain(field.bytes())
        {
            hash = (hash ^ u32::from(byte)).wrapping_mul(0x0100_0193);
        }
    }
    hash = (hash ^ (hash >> 16)).wrapping_mul(0x85eb_ca6b);
    hash = (hash ^ (hash >> 13)).wrapping_mul(0xc2b2_ae35);
    hash ^= hash >> 16;
    ((u64::from(hash) * 10_000) >> 32) as u32
}
