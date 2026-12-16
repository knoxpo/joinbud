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

/// Lets a struct with named fields, or an enum, cross the compute boundary.
///
/// Fields are written in declaration order with no names or padding, so the generated
/// TypeScript codec and this implementation must come from the same source revision. An enum
/// is its variant's index as one byte, then that variant's fields; variants are unit or have
/// named fields.
#[proc_macro_derive(ComputeType)]
pub fn compute_type(item: TokenStream) -> TokenStream {
    let input = parse_macro_input!(item as DeriveInput);
    let name = &input.ident;
    if !input.generics.params.is_empty() {
        return syn::Error::new_spanned(&input.generics, "a compute type cannot be generic")
            .to_compile_error()
            .into();
    }
    if let Data::Enum(data) = &input.data {
        let mut puts = Vec::new();
        let mut takes = Vec::new();
        for (index, variant) in data.variants.iter().enumerate() {
            let Ok(tag) = u8::try_from(index) else {
                return syn::Error::new_spanned(name, "a compute enum has at most 256 variants")
                    .to_compile_error()
                    .into();
            };
            let ident = &variant.ident;
            match &variant.fields {
                Fields::Unit => {
                    puts.push(quote! { Self::#ident => out.push(#tag), });
                    takes.push(quote! { #tag => Self::#ident, });
                }
                Fields::Named(fields) => {
                    let names: Vec<_> = fields.named.iter().map(|f| &f.ident).collect();
                    puts.push(quote! {
                        Self::#ident { #( #names, )* } => {
                            out.push(#tag);
                            #( ::joinbud_compute::Wire::put(#names, out); )*
                        }
                    });
                    takes.push(quote! {
                        #tag => Self::#ident { #( #names: ::joinbud_compute::Wire::take(input)?, )* },
                    });
                }
                Fields::Unnamed(_) => {
                    return syn::Error::new_spanned(
                        ident,
                        "a compute enum variant is a unit variant or has named fields",
                    )
                    .to_compile_error()
                    .into();
                }
            }
        }
        return quote! {
            impl ::joinbud_compute::Wire for #name {
                fn put(&self, out: &mut ::std::vec::Vec<u8>) {
                    match self { #( #puts )* }
                }
                fn take(
                    input: &mut ::joinbud_compute::Reader<'_>,
                ) -> ::core::result::Result<Self, ::joinbud_compute::WireError> {
                    ::core::result::Result::Ok(
                        match <u8 as ::joinbud_compute::Wire>::take(input)? {
                            #( #takes )*
                            _ => return ::core::result::Result::Err(
                                ::joinbud_compute::WireError::Invalid("enum variant"),
                            ),
                        },
                    )
                }
            }
        }
        .into();
    }
    let Data::Struct(data) = &input.data else {
        return syn::Error::new_spanned(name, "ComputeType supports structs and enums")
            .to_compile_error()
            .into();
    };
    let Fields::Named(fields) = &data.fields else {
        return syn::Error::new_spanned(name, "ComputeType supports structs with named fields")
            .to_compile_error()
            .into();
    };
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
