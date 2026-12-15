//! Macros behind `joinbud-compute`. Depend on that crate, not on this one.
#![deny(missing_docs)]

use proc_macro::TokenStream;
use quote::quote;
use syn::{Data, DeriveInput, Fields, parse_macro_input};

/// Marks a public function as eligible for a generated TypeScript binding.
///
/// The attribute declares eligibility and nothing else: the item is left as written and is
/// not exported from the final binary. The Joinbud compiler reads the marker from source and
/// generates a wrapper only for functions that retained application code calls.
#[proc_macro_attribute]
pub fn export(_args: TokenStream, item: TokenStream) -> TokenStream {
    item
}

/// Lets a struct with named fields cross the compute boundary.
///
/// Fields are written in declaration order with no names or padding, so the generated
/// TypeScript codec and this implementation must come from the same source revision.
#[proc_macro_derive(ComputeType)]
pub fn compute_type(item: TokenStream) -> TokenStream {
    let input = parse_macro_input!(item as DeriveInput);
    let name = &input.ident;
    let Data::Struct(data) = &input.data else {
        return syn::Error::new_spanned(name, "ComputeType supports structs with named fields")
            .to_compile_error()
            .into();
    };
    let Fields::Named(fields) = &data.fields else {
        return syn::Error::new_spanned(name, "ComputeType supports structs with named fields")
            .to_compile_error()
            .into();
    };
    if !input.generics.params.is_empty() {
        return syn::Error::new_spanned(&input.generics, "a compute type cannot be generic")
            .to_compile_error()
            .into();
    }
    let names: Vec<_> = fields.named.iter().map(|f| &f.ident).collect();
    quote! {
        impl ::joinbud_compute::Wire for #name {
            fn put(&self, out: &mut ::std::vec::Vec<u8>) {
                #( ::joinbud_compute::Wire::put(&self.#names, out); )*
            }
            fn take(
                input: &mut ::joinbud_compute::Reader<'_>,
            ) -> ::core::result::Result<Self, ::joinbud_compute::WireError> {
                ::core::result::Result::Ok(Self {
                    #( #names: ::joinbud_compute::Wire::take(input)?, )*
                })
            }
        }
    }
    .into()
}
