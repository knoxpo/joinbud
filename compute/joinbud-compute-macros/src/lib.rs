//! Macros behind `joinbud-compute`. Depend on that crate, not on this one.
#![deny(missing_docs)]

use proc_macro::TokenStream;
use quote::{format_ident, quote};
use syn::{Data, DeriveInput, Field, Fields, FnArg, ItemFn, parse_macro_input};

/// Marks a public function as eligible for a generated TypeScript binding.
///
/// The attribute declares eligibility and nothing else: the function is not exported from the
/// final binary. The Joinbud compiler reads the marker from source and generates a wrapper
/// only for functions that retained application code calls. A parameter may carry
/// `#[compute(max = N)]`, the longest `String`, `Vec` or `Buffer` the wrapper accepts; the
/// attribute is removed here and enforced by the wrapper.
#[proc_macro_attribute]
pub fn export(_args: TokenStream, item: TokenStream) -> TokenStream {
    let mut function = parse_macro_input!(item as ItemFn);
    for arg in &mut function.sig.inputs {
        if let FnArg::Typed(arg) = arg {
            arg.attrs.retain(|a| !a.path().is_ident("compute"));
        }
    }
    quote!(#function).into()
}

// `#[compute(max = N)]` on a field.
fn limit(field: &Field) -> syn::Result<Option<usize>> {
    let mut max = None;
    for attr in field.attrs.iter().filter(|a| a.path().is_ident("compute")) {
        attr.parse_nested_meta(|meta| {
            if !meta.path.is_ident("max") {
                return Err(meta.error("the only compute option is `max`"));
            }
            max = Some(meta.value()?.parse::<syn::LitInt>()?.base10_parse()?);
            Ok(())
        })?;
    }
    Ok(max)
}

// Reads one field, refusing a value longer than its limit.
fn take(field: &Field, label: &str) -> syn::Result<proc_macro2::TokenStream> {
    Ok(match limit(field)? {
        None => quote! { ::joinbud_compute::Wire::take(input)? },
        Some(max) => {
            let message = format!("`{label}`: longer than {max}");
            quote! {
                ::joinbud_compute::limit(::joinbud_compute::Wire::take(input)?, #max, #message)?
            }
        }
    })
}

fn derive(input: &DeriveInput) -> syn::Result<proc_macro2::TokenStream> {
    let name = &input.ident;
    if !input.generics.params.is_empty() {
        return Err(syn::Error::new_spanned(
            &input.generics,
            "a compute type cannot be generic",
        ));
    }
    let (put, taken) = match &input.data {
        Data::Enum(data) => {
            let mut puts = Vec::new();
            let mut takes = Vec::new();
            for (index, variant) in data.variants.iter().enumerate() {
                let tag = u8::try_from(index).map_err(|_| {
                    syn::Error::new_spanned(name, "a compute enum has at most 256 variants")
                })?;
                let ident = &variant.ident;
                let values = variant
                    .fields
                    .iter()
                    .enumerate()
                    .map(|(at, field)| {
                        let label = field
                            .ident
                            .as_ref()
                            .map_or_else(|| at.to_string(), ToString::to_string);
                        take(field, &label)
                    })
                    .collect::<syn::Result<Vec<_>>>()?;
                match &variant.fields {
                    Fields::Unit => {
                        puts.push(quote! { Self::#ident => out.push(#tag), });
                        takes.push(quote! { #tag => Self::#ident, });
                    }
                    Fields::Named(fields) => {
                        let names: Vec<_> = fields.named.iter().map(|f| &f.ident).collect();
                        // Bound under other names, so a field called `out` is not the buffer.
                        let bound: Vec<_> =
                            (0..names.len()).map(|at| format_ident!("f{at}")).collect();
                        puts.push(quote! {
                            Self::#ident { #( #names: #bound, )* } => {
                                out.push(#tag);
                                #( ::joinbud_compute::Wire::put(#bound, out); )*
                            }
                        });
                        takes.push(quote! { #tag => Self::#ident { #( #names: #values, )* }, });
                    }
                    Fields::Unnamed(fields) => {
                        let names: Vec<_> = (0..fields.unnamed.len())
                            .map(|at| format_ident!("f{at}"))
                            .collect();
                        puts.push(quote! {
                            Self::#ident( #( #names, )* ) => {
                                out.push(#tag);
                                #( ::joinbud_compute::Wire::put(#names, out); )*
                            }
                        });
                        takes.push(quote! { #tag => Self::#ident( #( #values, )* ), });
                    }
                }
            }
            (
                quote! { match self { #( #puts )* } },
                quote! {
                    match <u8 as ::joinbud_compute::Wire>::take(input)? {
                        #( #takes )*
                        _ => return ::core::result::Result::Err(
                            ::joinbud_compute::WireError::Invalid("enum variant"),
                        ),
                    }
                },
            )
        }
        Data::Struct(data) => {
            let Fields::Named(fields) = &data.fields else {
                return Err(syn::Error::new_spanned(
                    name,
                    "ComputeType supports structs with named fields",
                ));
            };
            let names: Vec<_> = fields.named.iter().map(|f| &f.ident).collect();
            let values = fields
                .named
                .iter()
                .map(|f| {
                    take(
                        f,
                        &f.ident
                            .as_ref()
                            .map(ToString::to_string)
                            .unwrap_or_default(),
                    )
                })
                .collect::<syn::Result<Vec<_>>>()?;
            (
                quote! { #( ::joinbud_compute::Wire::put(&self.#names, out); )* },
                quote! { Self { #( #names: #values, )* } },
            )
        }
        Data::Union(_) => {
            return Err(syn::Error::new_spanned(
                name,
                "ComputeType supports structs and enums",
            ));
        }
    };
    Ok(quote! {
        impl ::joinbud_compute::Wire for #name {
            fn put(&self, out: &mut ::std::vec::Vec<u8>) {
                #put
            }
            fn take(
                input: &mut ::joinbud_compute::Reader<'_>,
            ) -> ::core::result::Result<Self, ::joinbud_compute::WireError> {
                ::core::result::Result::Ok(#taken)
            }
        }
    })
}

/// Lets a struct with named fields, or an enum, cross the compute boundary.
///
/// Fields are written in declaration order with no names or padding, so the generated
/// TypeScript codec and this implementation must come from the same source revision. An enum
/// is its variant's index as one byte, then that variant's fields. A `String`, `Vec` or
/// `Buffer` field may carry `#[compute(max = N)]`: a longer value is refused when decoding.
#[proc_macro_derive(ComputeType, attributes(compute))]
pub fn compute_type(item: TokenStream) -> TokenStream {
    let input = parse_macro_input!(item as DeriveInput);
    derive(&input)
        .unwrap_or_else(|error| error.to_compile_error())
        .into()
}
