#![doc = include_str!("../README.md")]
#![deny(missing_docs)]
#![forbid(unsafe_code)]

mod analysis;
mod bucket;
mod conditions;
mod document;
mod evaluate;
mod json;

pub use analysis::{Candidate, diff_policies, diff_segments, simulate, used_segments};
pub use bucket::{ALGORITHM, IdentityKind, bucket};
pub use document::{
    Config, Manifest, TenantConfig, parse_config, parse_manifest, parse_tenant_config,
    validate_config, validate_manifest, validate_tenant_config,
};
pub use evaluate::{Context, Decision, Input, Reason, Source, Status, evaluate};
pub use json::{Error, Issue, IssueCode, canonical_json, equal, parse_json};
