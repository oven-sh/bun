//! JSX options (`Runtime`, `ImportSource`, `Pragma`, `RuntimeDevelopmentPair`,
//! `RuntimeMap`, `Defaults`).
//!
//! Canonical home (D042): previously triplicated across
//! `bundler/options.rs`, `js_parser/parser.rs`, and
//! `resolver/tsconfig_json.rs` with hand-rolled `From<>` bridges between the
//! nominal copies. All three crates already depend on `bun_options_types`,
//! and `api::Jsx`/`api::JsxRuntime` (the only upward refs) live in this
//! crate's `schema` module — so the type sits cleanly at this tier.

use crate::schema::api;
use bun_core::identifier::is_identifier;
use bun_core::strings;
use std::borrow::Cow;

/// 3-state including `_None` so `Pragma.runtime` preserves the zero value
/// when an `api.Jsx` arrives with `runtime == _none`. `#[default]` is
/// `Automatic`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq, Debug, Default)]
pub enum Runtime {
    _None,
    #[default]
    Automatic,
    Classic,
}

impl From<api::JsxRuntime> for Runtime {
    fn from(r: api::JsxRuntime) -> Self {
        match r {
            api::JsxRuntime::_none => Runtime::_None,
            api::JsxRuntime::Classic => Runtime::Classic,
            api::JsxRuntime::Automatic => Runtime::Automatic,
        }
    }
}

/// Port of `options.JSX.RuntimeDevelopmentPair`.
#[derive(Debug, Clone, Copy)]
pub struct RuntimeDevelopmentPair {
    pub runtime: Runtime,
    pub development: Option<bool>,
}

bun_core::comptime_string_map! {
    pub static RUNTIME_MAP: RuntimeDevelopmentPair = {
        b"classic" => RuntimeDevelopmentPair { runtime: Runtime::Classic, development: None },
        b"automatic" => RuntimeDevelopmentPair { runtime: Runtime::Automatic, development: None },
        b"react" => RuntimeDevelopmentPair { runtime: Runtime::Classic, development: None },
        // TypeScript: "react-jsx" selects jsx/jsxs (production), "react-jsxdev" selects jsxDEV.
        b"react-jsx" => RuntimeDevelopmentPair { runtime: Runtime::Automatic, development: Some(false) },
        b"react-jsxdev" => RuntimeDevelopmentPair { runtime: Runtime::Automatic, development: Some(true) },
    };
}

/// Member-expression list for `Pragma.{factory,fragment}`.
///
/// Boxing every element (`Box<[Box<[u8]>]>`) made `Pragma::default()` /
/// `Clone` cost ~10 heap allocations and dominated mimalloc samples in the
/// resolver hot path.
///
/// `MemberList` keeps default+clone cheap: the overwhelmingly-common case
/// (`Static`) borrows a `&'static [&'static [u8]]` so default+clone are a
/// pointer copy; only an explicit override (`/** @jsx foo */`, tsconfig
/// `jsxFactory`, …) materialises an `Owned` boxed slice.
///
/// Never empty: the parser reads `factory[0]` without a check.
#[derive(Debug, Clone)]
pub enum MemberList {
    Static(&'static [&'static [u8]]),
    Owned(Box<[Box<[u8]>]>),
}

impl From<Box<[Box<[u8]>]>> for MemberList {
    #[inline]
    fn from(v: Box<[Box<[u8]>]>) -> Self {
        MemberList::Owned(v)
    }
}

impl PartialEq for MemberList {
    fn eq(&self, other: &Self) -> bool {
        self.iter().eq(other.iter())
    }
}

impl MemberList {
    #[inline]
    pub(crate) fn len(&self) -> usize {
        match self {
            MemberList::Static(s) => s.len(),
            MemberList::Owned(o) => o.len(),
        }
    }

    #[inline]
    pub(crate) fn get(&self, i: usize) -> Option<&[u8]> {
        match self {
            MemberList::Static(s) => s.get(i).copied(),
            MemberList::Owned(o) => o.get(i).map(|b| &**b),
        }
    }

    #[inline]
    pub fn iter(&self) -> MemberListIter<'_> {
        MemberListIter { list: self, i: 0 }
    }
}

pub struct MemberListIter<'a> {
    list: &'a MemberList,
    i: usize,
}

impl<'a> Iterator for MemberListIter<'a> {
    type Item = &'a [u8];
    #[inline]
    fn next(&mut self) -> Option<&'a [u8]> {
        let r = self.list.get(self.i)?;
        self.i += 1;
        Some(r)
    }
    #[inline]
    fn size_hint(&self) -> (usize, Option<usize>) {
        let rem = self.list.len().saturating_sub(self.i);
        (rem, Some(rem))
    }
}

impl<'a> ExactSizeIterator for MemberListIter<'a> {}

/// `Cow::Borrowed` keeps the default/clone path zero-alloc (borrowing
/// `defaults::IMPORT_SOURCE_DEV`/`IMPORT_SOURCE`); `Cow::Owned` covers
/// the `set_import_source()` override path.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ImportSource {
    pub development: Cow<'static, [u8]>,
    pub production: Cow<'static, [u8]>,
}

impl Default for ImportSource {
    #[inline]
    fn default() -> Self {
        ImportSource {
            development: Cow::Borrowed(defaults::IMPORT_SOURCE_DEV),
            production: Cow::Borrowed(defaults::IMPORT_SOURCE),
        }
    }
}

/// All string fields default to borrowed `'static` data
/// (the `defaults::*` slices), so `Pragma::default()` and the derived
/// `Clone` perform **zero** heap allocations in the common case. Hot callers
/// — `RuntimeTranspilerStore` (per transpiled module) and `Resolver`
/// (per resolve) — clone this struct on every operation.
#[derive(Debug, Clone, PartialEq)]
pub struct Pragma {
    // these need to be arrays
    pub factory: MemberList,
    pub fragment: MemberList,
    pub runtime: Runtime,
    pub import_source: ImportSource,

    /// Facilitates automatic JSX importing
    /// Set on a per file basis like this:
    /// /** @jsxImportSource @emotion/core */
    pub classic_import_source: Cow<'static, [u8]>,
    pub package_name: Cow<'static, [u8]>,

    /// Configuration Priority:
    /// - `--define=process.env.NODE_ENV=...`
    /// - the mode of a build, or `NODE_ENV=...` at runtime
    /// - tsconfig.json's `compilerOptions.jsx` (`react-jsx` or `react-jsxdev`)
    pub development: bool,
    pub parse: bool,
    /// Like `parse`, set just before parsing. Only a build asks for it, never a tsconfig.json.
    pub preserve: bool,
    pub side_effects: bool,
}

impl Default for Pragma {
    #[inline]
    fn default() -> Self {
        Pragma {
            factory: MemberList::Static(defaults::FACTORY),
            fragment: MemberList::Static(defaults::FRAGMENT),
            runtime: Runtime::Automatic,
            import_source: ImportSource::default(),
            classic_import_source: Cow::Borrowed(b"react"),
            package_name: Cow::Borrowed(b"react"),
            development: true,
            parse: true,
            preserve: false,
            side_effects: false,
        }
    }
}

impl Pragma {
    pub fn hash_for_runtime_transpiler(&self, hasher: &mut bun_wyhash::Wyhash) {
        // Uses `bun_wyhash::Wyhash` (the algorithm behind `bun.hash`) — distinct
        // from `Wyhash11`, which would yield a different cache key.
        for factory in self.factory.iter() {
            hasher.update(factory);
        }
        for fragment in self.fragment.iter() {
            hasher.update(fragment);
        }
        hasher.update(&self.import_source.development);
        hasher.update(&self.import_source.production);
        hasher.update(&self.classic_import_source);
        hasher.update(&self.package_name);
        // `runtime` selects classic vs automatic emission; `development`
        // selects `jsx` vs `jsxDEV`. Both shape transpiled output.
        hasher.update(&[self.runtime as u8, self.development as u8]);
        hasher.update(&[self.side_effects as u8]);
    }

    pub fn import_source(&self) -> &[u8] {
        if self.development {
            &self.import_source.development
        } else {
            &self.import_source.production
        }
    }

    /// When `package_name` is the default `"react"`, this borrows the
    /// interned `defaults::IMPORT_SOURCE*` with zero allocations.
    pub fn set_import_source(&mut self) {
        self.import_source.development = Self::concat_or_interned(
            &self.package_name,
            b"/jsx-dev-runtime",
            defaults::IMPORT_SOURCE_DEV,
        );
        self.import_source.production =
            Self::concat_or_interned(&self.package_name, b"/jsx-runtime", defaults::IMPORT_SOURCE);
    }

    #[inline]
    fn concat_or_interned(
        pkg: &[u8],
        suffix: &'static [u8],
        interned: &'static [u8],
    ) -> Cow<'static, [u8]> {
        if pkg.len() + suffix.len() == interned.len()
            && &interned[..pkg.len()] == pkg
            && &interned[pkg.len()..] == suffix
        {
            return Cow::Borrowed(interned);
        }
        let mut out = Vec::with_capacity(pkg.len() + suffix.len());
        out.extend_from_slice(pkg);
        out.extend_from_slice(suffix);
        Cow::Owned(out)
    }

    /// `"React.createElement"` => `["React", "createElement"]`, or a copy of
    /// `original` (no allocation for `Static`) when `new` names the same
    /// members. `None` when `new` has no members, for example `"."`.
    pub fn member_list_to_components_if_different(
        original: &MemberList,
        new: &[u8],
    ) -> Option<MemberList> {
        strings::tokenize(new, b".").next()?;

        if strings::tokenize(new, b".").eq(original.iter()) {
            return Some(original.clone());
        }

        Some(MemberList::Owned(
            strings::tokenize(new, b".").map(Box::from).collect(),
        ))
    }

    pub fn from_api(jsx: api::Jsx) -> Pragma {
        let mut pragma = Pragma {
            side_effects: jsx.side_effects,
            development: jsx.development,
            parse: true,
            ..Pragma::default()
        };
        pragma.set_stated(jsx);
        pragma
    }

    /// Takes the runtime and the names that `jsx` states. Development or production stays as it is.
    pub fn set_stated(&mut self, jsx: api::Jsx) {
        if let Some(fragment) =
            Self::member_list_to_components_if_different(&self.fragment, &jsx.fragment)
        {
            self.fragment = fragment;
        }

        if let Some(factory) =
            Self::member_list_to_components_if_different(&self.factory, &jsx.factory)
        {
            self.factory = factory;
        }

        if jsx.runtime != api::JsxRuntime::_none {
            self.runtime = Runtime::from(jsx.runtime);
        }

        if !jsx.import_source.is_empty() {
            self.package_name = Cow::Owned(jsx.import_source.into_vec());
            self.set_import_source();
            self.classic_import_source = self.package_name.clone();
        }
    }
}

/// The member list that a `Bun.build` option, a CLI flag or a bunfig.toml key sets.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MemberListOption {
    Factory,
    Fragment,
}

/// Why `MemberListOption::check` refused a text. The message says what the option takes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum MemberListError {
    #[error(
        "Must be an identifier or a dotted chain of identifiers, for example \"h\" or \"React.createElement\""
    )]
    NotMemberExpression,
    #[error(
        "Must be an identifier, a dotted chain of identifiers or a constant, for example \"Fragment\", \"React.Fragment\" or \"'['\""
    )]
    NotMemberExpressionOrConstant,
}

impl MemberListOption {
    /// Empty text means unset.
    pub fn check(self, text: &[u8]) -> Result<(), MemberListError> {
        if text.is_empty() || is_member_expression(text) {
            return Ok(());
        }
        match self {
            MemberListOption::Factory => Err(MemberListError::NotMemberExpression),
            MemberListOption::Fragment if is_verbatim_constant(text) => Ok(()),
            MemberListOption::Fragment => Err(MemberListError::NotMemberExpressionOrConstant),
        }
    }
}

fn is_member_expression(text: &[u8]) -> bool {
    use bun_ast::lexer_tables::{T, keyword};

    let mut members = strings::tokenize(text, b".").peekable();
    let Some(first) = members.next() else {
        return false;
    };
    // `first` is looked up as a variable. The exceptions are esbuild's (`ParseDefineExprOrJSON`).
    let first_is_reserved = match keyword(first) {
        None | Some(T::TNull | T::TThis) => false,
        Some(T::TImport) => members.peek() != Some(&b"meta".as_slice()),
        Some(_) => true,
    };
    !first_is_reserved && is_identifier(first) && members.all(is_identifier)
}

/// A JSON scalar (esbuild takes one for the fragment) that can be split on `.` and printed verbatim: no `.`, no `\` escape.
fn is_verbatim_constant(text: &[u8]) -> bool {
    match text {
        b"true" | b"false" | [b'0'] => true,
        [b'1'..=b'9', digits @ ..] => digits.iter().all(u8::is_ascii_digit),
        [quote @ (b'"' | b'\''), body @ .., end] => {
            quote == end
                && strings::index_of_any(body, &[*quote, b'\\', b'\r', b'\n', b'.']).is_none()
        }
        _ => false,
    }
}

/// Default JSX factory/fragment/import-source values.
pub mod defaults {
    pub const FACTORY: &[&[u8]] = &[b"React", b"createElement"];
    pub const FRAGMENT: &[&[u8]] = &[b"React", b"Fragment"];
    pub const IMPORT_SOURCE_DEV: &[u8] = b"react/jsx-dev-runtime";
    pub const IMPORT_SOURCE: &[u8] = b"react/jsx-runtime";
}
pub use defaults as Defaults;
