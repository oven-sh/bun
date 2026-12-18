//! Proc-macros for `bun_core`.
//!
//! `pretty_fmt!(FMT, true|false)` rewrites Bun's `<tag>`
//! color markup into ANSI escape sequences (or strips them when the second
//! argument is `false`) and emits a string *literal* so the result is usable as
//! a `format_args!` / `concat!` template.
//!
//! The first argument may be a string literal, or a `concat!(..)` /
//! `stringify!(..)` tree built from string literals — those are evaluated here
//! so wrapper macros (`scoped_log!`, `note!`, …) can compose the template at
//! the call site.

use proc_macro::TokenStream;
use proc_macro2::Span;
use quote::quote;
use syn::{
    Data, DeriveInput, Expr, ExprLit, ExprMacro, Fields, Lit, LitBool, LitStr, Meta, Token,
    parse::{Parse, ParseStream, Parser},
    parse_macro_input,
};

struct PrettyFmtInput {
    fmt: Expr,
    enabled: bool,
}

impl Parse for PrettyFmtInput {
    fn parse(input: ParseStream) -> syn::Result<Self> {
        let fmt: Expr = input.parse()?;
        input.parse::<Token![,]>()?;
        let enabled: LitBool = input.parse()?;
        // tolerate trailing comma
        if input.peek(Token![,]) {
            input.parse::<Token![,]>()?;
        }
        Ok(PrettyFmtInput {
            fmt,
            enabled: enabled.value,
        })
    }
}

/// Recursively flatten a string-literal / `concat!` / `stringify!` expression
/// into a single owned `String`. Anything else is a compile error.
fn eval_literal(expr: &Expr, out: &mut String) -> Result<(), syn::Error> {
    match expr {
        Expr::Lit(ExprLit {
            lit: Lit::Str(s), ..
        }) => {
            out.push_str(&s.value());
            Ok(())
        }
        Expr::Group(g) => eval_literal(&g.expr, out),
        Expr::Paren(p) => eval_literal(&p.expr, out),
        Expr::Macro(ExprMacro { mac, .. }) => {
            if mac.path.is_ident("concat") {
                let parser = syn::punctuated::Punctuated::<Expr, Token![,]>::parse_terminated;
                let parts = parser.parse2(mac.tokens.clone())?;
                for part in parts {
                    eval_literal(&part, out)?;
                }
                Ok(())
            } else if mac.path.is_ident("stringify") {
                out.push_str(&mac.tokens.to_string());
                Ok(())
            } else {
                Err(syn::Error::new_spanned(
                    expr,
                    "pretty_fmt!: format argument must be a string literal, concat!(), or stringify!()",
                ))
            }
        }
        _ => Err(syn::Error::new_spanned(
            expr,
            "pretty_fmt!: format argument must be a string literal, concat!(), or stringify!()",
        )),
    }
}

use bun_output_tags::{RESET, color_for};

/// Rewrites `<tag>` markup plus legacy format specs
/// (`{s}`/`{d}` → `{}`, `{any}`/`{?}` → `{:?}`).
fn rewrite(fmt: &str, is_enabled: bool) -> Result<String, String> {
    let bytes = fmt.as_bytes();
    let mut out = String::with_capacity(bytes.len() * 2);
    let mut i = 0usize;
    while i < bytes.len() {
        match bytes[i] {
            b'\\' => {
                i += 1;
                if i < bytes.len() {
                    match bytes[i] {
                        b'<' | b'>' => {
                            out.push(bytes[i] as char);
                            i += 1;
                        }
                        _ => {
                            out.push('\\');
                            out.push(bytes[i] as char);
                            i += 1;
                        }
                    }
                }
            }
            b'>' => {
                // stray closer — dropped
                i += 1;
            }
            b'{' => {
                // copy `{ ... }` verbatim, optionally rewriting legacy specs
                let start = i;
                while i < bytes.len() && bytes[i] != b'}' {
                    i += 1;
                }
                // bytes[start..i] is `{spec`, bytes[i] is `}` (or EOF)
                let spec = &fmt[start..i];
                match spec {
                    "{s" | "{d" | "{f" => out.push('{'),
                    "{any" | "{?" => out.push_str("{:?"),
                    _ => out.push_str(spec),
                }
                // `}` (if present) falls through to the `else` arm next iteration
            }
            b'<' => {
                i += 1;
                let mut is_reset = i < bytes.len() && bytes[i] == b'/';
                if is_reset {
                    i += 1;
                }
                let start = i;
                while i < bytes.len() && bytes[i] != b'>' {
                    i += 1;
                }
                let name = &fmt[start..i];
                let seq: &str = if let Some(c) = color_for(name) {
                    c
                } else if name == "r" {
                    is_reset = true;
                    ""
                } else {
                    return Err(format!(
                        "invalid color name passed to pretty_fmt!: <{name}>"
                    ));
                };
                if is_enabled {
                    out.push_str(if is_reset { RESET } else { seq });
                }
                // trailing `>` consumed by the `'>'` arm next iteration
            }
            _ => {
                // Preserve full UTF-8: push the char at this byte position.
                let ch = fmt[i..].chars().next().unwrap();
                out.push(ch);
                i += ch.len_utf8();
                continue;
            }
        }
    }
    Ok(out)
}

/// `pretty_fmt!("<red>hi {s}<r>", true)` → `"\u{1b}[31mhi {}\u{1b}[0m"`
/// `pretty_fmt!("<red>hi {s}<r>", false)` → `"hi {}"`
///
/// Expands to a string literal — valid in `format_args!` / `concat!` position.
#[proc_macro]
pub fn pretty_fmt(input: TokenStream) -> TokenStream {
    let PrettyFmtInput { fmt, enabled } = parse_macro_input!(input as PrettyFmtInput);

    let mut template = String::new();
    if let Err(e) = eval_literal(&fmt, &mut template) {
        return e.to_compile_error().into();
    }

    match rewrite(&template, enabled) {
        Ok(s) => {
            let lit = LitStr::new(&s, Span::call_site());
            quote!(#lit).into()
        }
        Err(msg) => syn::Error::new_spanned(&fmt, msg).to_compile_error().into(),
    }
}

mod comptime_string_map;

/// Implementation detail of `bun_core::comptime_string_map!` — invoke that
/// `macro_rules!` wrapper instead (it injects the `@crate_path` prefix).
#[proc_macro]
pub fn comptime_string_map_impl(input: TokenStream) -> TokenStream {
    comptime_string_map::expand_map(input.into())
        .unwrap_or_else(|e| e.to_compile_error())
        .into()
}

/// Implementation detail of `bun_core::comptime_string_set!` — invoke that
/// `macro_rules!` wrapper instead (it injects the `@crate_path` prefix).
#[proc_macro]
pub fn comptime_string_set_impl(input: TokenStream) -> TokenStream {
    comptime_string_map::expand_set(input.into())
        .unwrap_or_else(|e| e.to_compile_error())
        .into()
}

// ──────────────────────────────────────────────────────────────────────────
// #[derive(RefCounted)] / #[derive(ThreadSafeRefCounted)]
// ──────────────────────────────────────────────────────────────────────────
//
// Field selection (first match wins):
//   1. a field annotated `#[ref_count]`
//   2. a field literally named `ref_count`
//
// `#[ref_count(destroy_box = path)]` on the struct hands `path` the `AliasableBox<Self>` that would be dropped.

/// Locate the refcount field per the rules above.
fn find_ref_count_field(fields: &Fields) -> Result<&syn::Ident, syn::Error> {
    let named = match fields {
        Fields::Named(n) => &n.named,
        _ => {
            return Err(syn::Error::new(
                Span::call_site(),
                "ref-count derive: only named-field structs are supported",
            ));
        }
    };

    // 1. explicit #[ref_count] attr (bare, not the struct-level `destroy_box` form)
    for f in named {
        if f.attrs
            .iter()
            .any(|a| a.path().is_ident("ref_count") && matches!(a.meta, Meta::Path(_)))
        {
            return Ok(f.ident.as_ref().unwrap());
        }
    }
    // 2. field named `ref_count`
    for f in named {
        if let Some(ident) = &f.ident
            && ident == "ref_count"
        {
            return Ok(ident);
        }
    }
    Err(syn::Error::new(
        Span::call_site(),
        "ref-count derive: no `ref_count` field found; name it `ref_count` or annotate with #[ref_count]",
    ))
}

/// `unsafe impl #trait_name`, over a field of type `#count_type<Self>`.
fn impl_ref_counted(
    input: &DeriveInput,
    trait_name: &str,
    count_type: &str,
) -> Result<proc_macro2::TokenStream, syn::Error> {
    let name = &input.ident;
    let (impl_g, ty_g, where_g) = input.generics.split_for_impl();
    let Data::Struct(data) = &input.data else {
        return Err(syn::Error::new_spanned(
            name,
            "ref-count derive: only structs are supported",
        ));
    };
    let field = find_ref_count_field(&data.fields)?;
    let trait_name = syn::Ident::new(trait_name, Span::call_site());
    let count_type = syn::Ident::new(count_type, Span::call_site());

    let mut destroy_box = None;
    for a in &input.attrs {
        if a.path().is_ident("ref_count") && matches!(a.meta, Meta::List(_)) {
            a.parse_nested_meta(|meta| {
                if !meta.path.is_ident("destroy_box") {
                    return Err(meta.error("unknown ref_count attribute key"));
                }
                let path: syn::Expr = meta.value()?.parse()?;
                destroy_box = Some(quote! {
                    #[inline]
                    fn destroy_box(this: ::bun_ptr::AliasableBox<Self>) {
                        (#path)(this)
                    }
                });
                Ok(())
            })?;
        }
    }

    Ok(quote! {
        unsafe impl #impl_g ::bun_ptr::#trait_name for #name #ty_g #where_g {
            #[inline]
            unsafe fn get_ref_count(this: *mut Self) -> *mut ::bun_ptr::#count_type<Self> {
                // Rejects a packed struct.
                let _ = |this: &Self| { let _ = &this.#field; };
                // SAFETY: caller contract — `this` is in-bounds; project the field.
                unsafe { &raw mut (*this).#field }
            }
            #destroy_box
        }
    })
}

/// `#[derive(RefCounted)]`. `bun_ptr` has a blanket `impl<T: RefCounted> AnyRefCounted for T`.
#[proc_macro_derive(RefCounted, attributes(ref_count))]
pub fn derive_ref_counted(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    impl_ref_counted(&input, "RefCounted", "RefCount")
        .unwrap_or_else(|e| e.to_compile_error())
        .into()
}

/// `#[derive(ThreadSafeRefCounted)]`, with the `AnyRefCounted` bridge.
#[proc_macro_derive(ThreadSafeRefCounted, attributes(ref_count))]
pub fn derive_thread_safe_ref_counted(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    let name = &input.ident;
    let (impl_g, ty_g, where_g) = input.generics.split_for_impl();
    let trait_impl = impl_ref_counted(&input, "ThreadSafeRefCounted", "ThreadSafeRefCount")
        .unwrap_or_else(|e| e.to_compile_error());

    quote! {
        #trait_impl
        unsafe impl #impl_g ::bun_ptr::AnyRefCounted for #name #ty_g #where_g {
            #[inline]
            unsafe fn rc_reset(this: *mut Self) {
                // SAFETY: caller contract — `this` points to a live Self.
                unsafe {
                    let count = <Self as ::bun_ptr::ThreadSafeRefCounted>::get_ref_count(this);
                    debug_assert!((*count).get() <= 1);
                    count.write(::bun_ptr::ThreadSafeRefCount::init())
                }
            }
            #[inline]
            unsafe fn rc_ref(this: *mut Self) {
                // SAFETY: caller contract — `this` points to a live Self.
                unsafe { ::bun_ptr::ThreadSafeRefCount::<Self>::ref_(this) }
            }
            #[inline]
            unsafe fn rc_deref(this: *mut Self) {
                // SAFETY: caller contract — `this` points to a live Self.
                unsafe { ::bun_ptr::ThreadSafeRefCount::<Self>::deref(this) }
            }
            #[inline]
            unsafe fn rc_has_one_ref(this: *const Self) -> bool {
                // SAFETY: caller contract — `this` points to a live Self.
                unsafe {
                    (*<Self as ::bun_ptr::ThreadSafeRefCounted>::get_ref_count(this.cast_mut()))
                        .has_one_ref()
                }
            }
            #[inline]
            unsafe fn rc_assert_valid(this: *const Self) {
                // SAFETY: caller contract — `this` points to a live Self.
                unsafe {
                    (*<Self as ::bun_ptr::ThreadSafeRefCounted>::get_ref_count(this.cast_mut()))
                        .assert_valid()
                }
            }
        }
    }
    .into()
}

// ──────────────────────────────────────────────────────────────────────────
// #[derive(EnumTag)]
// ──────────────────────────────────────────────────────────────────────────
//
// Derives the data→discriminant projection that otherwise needs a
// hand-written
// `fn tag(&self) -> Tag { match self { Self::A(..) => Tag::A, … } }` (14
// copies, 160+ arms total — see ast/expr.rs, ast/stmt.rs, shell_parser, etc.).
//
// Two modes:
//
//   • `#[enum_tag(existing = path::to::Tag)]`  (PRIMARY — used by all 14
//     migrated sites). Emits ONLY the inherent `const fn tag(&self) -> Tag`
//     and `From<&Data> for Tag`. The tag type is left untouched — it may be a
//     real `enum`, a `#[repr(transparent)] struct Tag(u8)` with sparse
//     associated `pub const Variant: Tag`, or anything else that exposes a
//     `Tag::Variant` per data variant. No `From<Tag> for &'static str`, no
//     iterator — those belong on the existing tag type if needed.
//
//   • bare `#[derive(EnumTag)]` — also generates a fresh
//     `pub enum <Name>Tag { … }` mirror (one fieldless variant per data
//     variant). Unused by the current dedup but kept for future ports that
//     don't already have a hand-written tag enum to point at.
//
// The emitted `tag()` is `pub const fn` and matches every variant shape
// (unit / tuple / struct) by using `Self::V { .. }` arms.

/// `#[derive(EnumTag)]` — see module comment above.
#[proc_macro_derive(EnumTag, attributes(enum_tag))]
pub fn derive_enum_tag(input: TokenStream) -> TokenStream {
    let input = parse_macro_input!(input as DeriveInput);
    let name = &input.ident;
    let (impl_g, ty_g, where_g) = input.generics.split_for_impl();

    let variants = match &input.data {
        Data::Enum(e) => &e.variants,
        _ => {
            return syn::Error::new_spanned(name, "EnumTag: only enums are supported")
                .to_compile_error()
                .into();
        }
    };

    // Parse optional `#[enum_tag(existing = path::to::Tag)]`.
    let mut existing: Option<syn::Path> = None;
    for a in &input.attrs {
        if !a.path().is_ident("enum_tag") {
            continue;
        }
        let parsed = a.parse_nested_meta(|meta| {
            if meta.path.is_ident("existing") {
                existing = Some(meta.value()?.parse()?);
                Ok(())
            } else {
                Err(meta.error("unknown enum_tag attribute key; expected `existing = <path>`"))
            }
        });
        if let Err(e) = parsed {
            return e.to_compile_error().into();
        }
    }

    // Use `#name::V { .. }` (not `Self::V`) so the same arm tokens work in
    // both the inherent `impl #name` block AND the `impl From<&#name> for Tag`
    // block — inside the latter `Self` would resolve to the *tag* type.
    let arms = variants.iter().map(|v| {
        let ident = &v.ident;
        match &v.fields {
            Fields::Unit => quote! { #name::#ident },
            _ => quote! { #name::#ident { .. } },
        }
    });
    let tag_idents = variants.iter().map(|v| &v.ident);

    if let Some(tag_path) = existing {
        let arms2 = arms.clone();
        let tag_idents2 = tag_idents.clone();
        return quote! {
            impl #impl_g #name #ty_g #where_g {
                /// Data → discriminant projection.
                #[inline]
                pub const fn tag(&self) -> #tag_path {
                    match self {
                        #( #arms => #tag_path::#tag_idents, )*
                    }
                }
            }
            impl #impl_g ::core::convert::From<&#name #ty_g> for #tag_path #where_g {
                #[inline]
                fn from(d: &#name #ty_g) -> Self {
                    match d {
                        #( #arms2 => #tag_path::#tag_idents2, )*
                    }
                }
            }
        }
        .into();
    }

    // Fallback: synthesise `<Name>Tag`.
    let tag_name = syn::Ident::new(&format!("{name}Tag"), name.span());
    let tag_variants = variants.iter().map(|v| &v.ident);
    quote! {
        #[derive(Clone, Copy, PartialEq, Eq, Debug)]
        pub enum #tag_name { #( #tag_variants, )* }
        impl #impl_g #name #ty_g #where_g {
            /// Data → discriminant projection.
            #[inline]
            pub const fn tag(&self) -> #tag_name {
                match self {
                    #( #arms => #tag_name::#tag_idents, )*
                }
            }
        }
    }
    .into()
}
