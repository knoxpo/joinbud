//! Markers for Rust code that Joinbud may bind to TypeScript.
//!
//! An attribute here declares eligibility and nothing else: it does not export the item from
//! the final binary. The Joinbud compiler reads these markers from source, and the build
//! exports a function only when retained application code calls it.
#![deny(missing_docs)]

use proc_macro::TokenStream;

/// Marks a public function as eligible for a generated TypeScript binding.
///
/// ponytail: passes the item through unchanged. Argument and result codecs are generated
/// here from iteration 2.1.
#[proc_macro_attribute]
pub fn export(_args: TokenStream, item: TokenStream) -> TokenStream {
    item
}

/// Marks a struct or enum as a value that may cross the compute boundary.
///
/// ponytail: emits nothing yet; see [`macro@export`].
#[proc_macro_derive(ComputeType)]
pub fn compute_type(_item: TokenStream) -> TokenStream {
    TokenStream::new()
}
