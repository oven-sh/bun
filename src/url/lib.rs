// This is close to WHATWG URL, but we don't want the validation errors
#![feature(core_io_borrowed_buf)]
#![warn(unused_must_use)]
pub mod error;
pub mod form_urlencoded;
pub mod uri_component;
pub use error::{Error, Result};

use core::mem::ManuallyDrop;
use std::borrow::Cow;

use bun_collections::bit_set::{ArrayBitSet, num_masks_for};
use bun_core::{self, fmt as bun_fmt};
use bun_core::{String as BunString, Tag as BunStringTag, strings};
use bun_paths::Path;
use bun_wyhash::hash as wyhash;

// `bun.schema.api.StringPointer` — canonical definition lives in `bun_core`
// (T0, already a dep). Re-exported under `api::` so `QueryStringMap` /
// `CombinedScanner` field types keep resolving.
pub mod api {
    pub use bun_core::StringPointer;
}

use bun_core::io::Write as _;

// ── route_param (moved from bun_router) ───────────────────────────────────
pub mod route_param {
    use super::api::StringPointer;

    /// Ranges into the route name after its `/` and the pathname after its leading slashes.
    #[derive(Clone, Copy)]
    pub struct Param {
        pub name: StringPointer,
        pub value: StringPointer,
    }
    // SoA (`MultiArrayList`) layout would be a perf optimization only; a plain
    // Vec is semantically identical.
    pub type List = Vec<Param>;
}

// ── whatwg (WTF::URL FFI shim, MOVE_DOWN from bun_jsc) ────────────────────
// The JS-value entry points (`hrefFromJS`, `fromJS`)
// stay in tier-6 `bun_jsc` as extension methods — they need JSValue/JSGlobalObject.
// Everything else is a thin extern-"C" wrapper around WTF::URL and is JSC-agnostic.
pub mod whatwg {
    use core::marker::PhantomData;
    use core::mem::MaybeUninit;

    use bun_alloc::AllocError;
    use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _, WTFStringImplStruct};

    use super::BunString as String;
    use super::strings;

    /// A `WTF::URL`, owned via [`Parsed`]: a ref on a string and offsets into it, so it moves as bytes.
    #[repr(C)]
    pub struct URL(MaybeUninit<[u64; 5]>, PhantomData<*mut ()>);

    // Getters take `&URL` (C++ never mutates on read). String inputs are
    // `const BunString*`; string returns are +1 (`Bun::toStringRef`), declared
    // as owning `String`. `URL__deinit` releases the string, so it stays
    // `unsafe fn`. `URL__getHrefFromJS` lives in `bun_jsc::URLJsc`.
    unsafe extern "C" {
        fn URL__fromString(storage: *mut URL, str: &String, base: Option<&URL>) -> bool;
        fn URL__fromStringImpl(storage: *mut URL, string: &WTFStringImplStruct, base: Option<&URL>);
        fn URL__copy(storage: *mut URL, url: &URL);
        safe fn URL__isValid(url: &URL) -> bool;
        safe fn URL__string(url: &URL) -> &WTFStringImplStruct;
        safe fn URL__hasSpecialScheme(url: &URL) -> bool;
        safe fn URL__protocolIsInHTTPFamily(url: &URL) -> bool;
        safe fn URL__isDefaultPort(url: &URL, port: u16) -> bool;
        safe fn URL__fragmentIdentifierWithLeadingNumberSign(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__fileSystemPath(url: &URL) -> String;
        safe fn URL__setPort(url: &mut URL, port: u16);
        safe fn URL__removePort(url: &mut URL);
        safe fn URL__removeQuery(url: &mut URL);
        safe fn URL__removeFragmentIdentifier(url: &mut URL);
        safe fn URL__protocol(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__href(url: &URL) -> String;
        safe fn URL__username(url: &URL) -> String;
        safe fn URL__password(url: &URL) -> String;
        safe fn URL__encodedUsername(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__encodedPassword(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__host(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__hostname(url: &URL) -> String;
        safe fn URL__port(url: &URL) -> u32;
        safe fn URL__pathname(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__query(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__fragmentIdentifier(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__hasOpaquePath(url: &URL) -> bool;
        safe fn URL__hasFragmentIdentifier(url: &URL) -> bool;
        safe fn URL__queryWithLeadingQuestionMark(url: &URL) -> EncodedSlice<'_>;
        safe fn URL__protocolHostAndPort(url: &URL) -> String;
        safe fn URL__setProtocol(url: &mut URL, value: &EncodedSlice<'_>);
        safe fn URL__removeCredentials(url: &mut URL);
        safe fn URL__setUsername(url: &mut URL, value: &EncodedSlice<'_>);
        safe fn URL__setPassword(url: &mut URL, value: &EncodedSlice<'_>);
        safe fn URL__setHost(url: &mut URL, value: &EncodedSlice<'_>) -> bool;
        safe fn URL__setPathname(url: &mut URL, value: &EncodedSlice<'_>);
        safe fn URL__setQuery(url: &mut URL, value: &EncodedSlice<'_>);
        safe fn URL__setFragmentIdentifier(url: &mut URL, value: &EncodedSlice<'_>);
        fn URL__deinit(url: *mut URL);
        safe fn URL__getHref(input: &String, exclude_fragment: bool) -> String;
        safe fn URL__getFileURLString(input: &String) -> String;
        safe fn URL__pathFromFileURL(input: &String) -> String;
        safe fn URL__getHrefJoin(
            base: &String,
            relative: &String,
            exclude_fragment: bool,
        ) -> String;
        fn URL__originLength(latin1_slice: *const u8, len: usize) -> usize;
    }

    /// Percent-encodes the URL, punycode-encodes the hostname, and returns the normalized
    /// href. If parsing fails, the returned String's tag is `Dead`.
    pub fn href_from_string(str: &String) -> String {
        URL__getHref(str, false)
    }
    /// [`href_from_string`], serialized with the URL Standard's *exclude fragment* flag.
    pub fn href_from_string_without_fragment(str: &String) -> String {
        URL__getHref(str, true)
    }
    pub fn join(base: &String, relative: &String) -> String {
        URL__getHrefJoin(base, relative, false)
    }
    /// [`join`], serialized with the URL Standard's *exclude fragment* flag.
    pub fn join_without_fragment(base: &String, relative: &String) -> String {
        URL__getHrefJoin(base, relative, true)
    }
    pub fn file_url_from_string(str: &String) -> String {
        URL__getFileURLString(str)
    }
    pub fn path_from_file_url(str: &String) -> String {
        URL__pathFromFileURL(str)
    }
    /// Returns the origin (`scheme://host[:port]`) prefix of `slice` as a borrowed
    /// subslice, or `None` if `slice` does not parse as a valid WHATWG URL.
    ///
    /// Backed by `WTF::URL::pathStart()` via `URL__originLength` (BunString.cpp).
    #[inline]
    pub fn origin_from_slice(slice: &[u8]) -> Option<&[u8]> {
        // A valid URL will not have non-ASCII bytes in its origin, so it suffices
        // to hand C++ only the leading ASCII prefix (latin1-safe).
        let first_non_ascii = strings::first_non_ascii(slice).map_or(slice.len(), |i| i as usize);
        // SAFETY: ptr/len derived from a valid slice prefix; C++ only reads.
        let len = unsafe { URL__originLength(slice.as_ptr(), first_non_ascii) };
        if len == 0 || len > first_non_ascii {
            return None;
        }
        Some(&slice[..len])
    }

    /// A part that is borrowed is ASCII, in 8-bit or in 16-bit code units.
    impl URL {
        pub fn is_valid(&self) -> bool {
            URL__isValid(self)
        }
        /// As [`href`](Self::href).
        pub fn string(&self) -> &WTFStringImplStruct {
            URL__string(self)
        }
        pub fn has_special_scheme(&self) -> bool {
            URL__hasSpecialScheme(self)
        }
        pub fn is_http_or_https(&self) -> bool {
            URL__protocolIsInHTTPFamily(self)
        }
        /// Of its scheme.
        pub fn is_default_port(&self, port: u16) -> bool {
            URL__isDefaultPort(self, port)
        }
        /// Empty if there is no '#'.
        pub fn fragment_identifier_with_leading_number_sign(&self) -> EncodedSlice<'_> {
            URL__fragmentIdentifierWithLeadingNumberSign(self)
        }
        /// Empty if it is no `file:` URL, or the path is no UTF-8.
        pub fn file_system_path(&self) -> String {
            URL__fileSystemPath(self)
        }
        /// The URL fragment (the part after `#`), excluding the leading '#'.
        pub fn fragment_identifier(&self) -> EncodedSlice<'_> {
            URL__fragmentIdentifier(self)
        }
        /// Without the leading '?'.
        pub fn query(&self) -> EncodedSlice<'_> {
            URL__query(self)
        }
        /// Also if nothing follows the '#'.
        pub fn has_fragment_identifier(&self) -> bool {
            URL__hasFragmentIdentifier(self)
        }
        /// Empty if there is no '?'.
        pub fn query_with_leading_question_mark(&self) -> EncodedSlice<'_> {
            URL__queryWithLeadingQuestionMark(self)
        }
        pub fn protocol(&self) -> EncodedSlice<'_> {
            URL__protocol(self)
        }
        /// What comes before the path, without credentials.
        pub fn protocol_host_and_port(&self) -> String {
            URL__protocolHostAndPort(self)
        }
        pub fn href(&self) -> String {
            URL__href(self)
        }
        /// Percent-decoded.
        pub fn username(&self) -> String {
            URL__username(self)
        }
        /// Percent-decoded.
        pub fn password(&self) -> String {
            URL__password(self)
        }
        pub fn encoded_username(&self) -> EncodedSlice<'_> {
            URL__encodedUsername(self)
        }
        pub fn encoded_password(&self) -> EncodedSlice<'_> {
            URL__encodedPassword(self)
        }
        pub fn has_opaque_path(&self) -> bool {
            URL__hasOpaquePath(self)
        }
        /// The host WITHOUT the port (JS `hostname`).
        ///
        /// ```text
        /// URL("http://example.com:8080").host() => "example.com"
        /// ```
        pub fn host(&self) -> EncodedSlice<'_> {
            URL__host(self)
        }
        /// The host WITH the port (JS `host`).
        ///
        /// ```text
        /// URL("http://example.com:8080").hostname() => "example.com:8080"
        /// ```
        pub fn hostname(&self) -> String {
            URL__hostname(self)
        }
        /// `u32::MAX` if the port is not set; otherwise within `u16` range.
        pub fn port(&self) -> u32 {
            URL__port(self)
        }
        pub fn pathname(&self) -> EncodedSlice<'_> {
            URL__pathname(self)
        }
    }

    /// <https://infra.spec.whatwg.org/#ascii-tab-or-newline>
    #[inline]
    pub fn is_tab_or_newline(unit: u16) -> bool {
        matches!(unit, 0x09 | 0x0a | 0x0d)
    }

    /// `None` if `text` has none.
    pub fn without_tabs_and_newlines(
        text: EncodedSlice<'_>,
    ) -> Result<Option<WTFString>, AllocError> {
        if text.all(|it| !is_tab_or_newline(it)) {
            return Ok(None);
        }
        let parts = (text.split_ascii(b'\t'))
            .flat_map(|it| it.split_ascii(b'\n'))
            .flat_map(|it| it.split_ascii(b'\r'));
        WTFString::try_concat(parts).map(Some)
    }

    /// The host and what follows its colon, as <https://url.spec.whatwg.org/#host-state> finds them.
    pub fn split_host(
        value: EncodedSlice<'_>,
        is_special: bool,
    ) -> (EncodedSlice<'_>, Option<EncodedSlice<'_>>) {
        let mut is_in_brackets = false;
        for index in 0..value.len {
            match u8::try_from(value.char_at(index)) {
                Ok(b'[') => is_in_brackets = true,
                Ok(b']') => is_in_brackets = false,
                Ok(b':') if !is_in_brackets => {
                    return (value.trunc(index), Some(value.substring(index + 1)));
                }
                Ok(b'/' | b'?' | b'#') => return (value.trunc(index), None),
                Ok(b'\\') if is_special => return (value.trunc(index), None),
                _ => {}
            }
        }
        (value, None)
    }

    /// <https://url.spec.whatwg.org/#forbidden-host-code-point>. `<` and `>` are left to the parser,
    /// because NFC composes them with U+0338.
    fn is_forbidden_in_host(unit: u16) -> bool {
        is_tab_or_newline(unit)
            || matches!(
                u8::try_from(unit),
                Ok(0 | b' ' | b'#' | b'/' | b':' | b'?' | b'@' | b'['..=b'^' | b'|')
            )
    }

    fn between_brackets(host: EncodedSlice<'_>) -> Option<EncodedSlice<'_>> {
        (host.starts_with_ascii(b"[") && host.char_at(host.len - 1) == u16::from(b']'))
            .then(|| host.trunc(host.len - 1).substring(1))
    }

    fn is_simple_host(host: EncodedSlice<'_>) -> bool {
        let (text, separator) = between_brackets(host).map_or((host, b'-'), |it| (it, b':'));
        let is_simple = |it: u8| it.is_ascii_alphanumeric() || it == b'.' || it == separator;
        text.len > 0 && text.all(|it| u8::try_from(it).is_ok_and(is_simple))
    }

    /// <https://url.spec.whatwg.org/#concept-host-parser>. The result is the host of the URL.
    pub fn parse_host(
        host: EncodedSlice<'_>,
        is_special: bool,
    ) -> Result<Option<Parsed>, AllocError> {
        let stripped = without_tabs_and_newlines(host)?;
        let host = stripped.as_ref().map_or(host, |it| it.to_encoded_slice());
        let is_well_formed = match between_brackets(host) {
            Some(address) => address.all(|it| it == u16::from(b':') || !is_forbidden_in_host(it)),
            None => host.all(|it| !is_forbidden_in_host(it)),
        };
        if !is_well_formed {
            return Ok(None);
        }
        let scheme = EncodedSlice::latin1(if is_special { b"ws://" } else { b"a://" });
        let url = WTFString::try_concat([scheme, host, EncodedSlice::latin1(b"/")])?;
        let url = Parsed::from_wtf(&url, None);
        Ok(url.is_valid().then_some(url))
    }

    /// An owned `URL`.
    pub struct Parsed(URL);

    impl Parsed {
        pub fn from_string(str: &String) -> Option<Self> {
            Self::from_string_with_base(str, None)
        }
        pub fn from_utf8(input: &[u8]) -> Option<Self> {
            Self::from_string(&bun_core::StringView::borrow_utf8(input))
        }
        /// `new URL(str, base)`.
        pub fn from_string_with_base(str: &String, base: Option<&URL>) -> Option<Self> {
            let mut url = URL(MaybeUninit::uninit(), PhantomData);
            // SAFETY: `url` has the size and alignment of a `WTF::URL`, and holds none yet.
            unsafe { URL__fromString(&raw mut url, str, base) }.then(|| Self(url))
        }
    }

    impl Parsed {
        /// [`is_valid`](URL::is_valid) tells whether `string` has parsed. It is shared if it is in canonical form.
        #[inline]
        pub fn from_wtf(string: &WTFStringImplStruct, base: Option<&URL>) -> Self {
            let mut url = URL(MaybeUninit::uninit(), PhantomData);
            // SAFETY: as in `from_string_with_base`.
            unsafe { URL__fromStringImpl(&raw mut url, string, base) };
            Self(url)
        }
    }

    impl Clone for Parsed {
        fn clone(&self) -> Self {
            let mut url = URL(MaybeUninit::uninit(), PhantomData);
            // SAFETY: as in `from_string_with_base`.
            unsafe { URL__copy(&raw mut url, self) };
            Self(url)
        }
    }

    /// A setter takes Latin-1 or UTF-16 and parses the URL again. If that fails, every part is empty.
    impl Parsed {
        pub fn set_protocol(&mut self, value: EncodedSlice<'_>) {
            URL__setProtocol(&mut self.0, &value)
        }
        pub fn remove_credentials(&mut self) {
            URL__removeCredentials(&mut self.0)
        }
        pub fn set_username(&mut self, value: EncodedSlice<'_>) {
            URL__setUsername(&mut self.0, &value)
        }
        pub fn set_password(&mut self, value: EncodedSlice<'_>) {
            URL__setPassword(&mut self.0, &value)
        }
        /// <https://url.spec.whatwg.org/#hostname-state>. False if `value` is no host.
        pub fn set_host(&mut self, value: EncodedSlice<'_>) -> bool {
            let is_special = self.has_special_scheme();
            let (host, port) = split_host(value, is_special);
            if port.is_some() || self.has_opaque_path() {
                return false;
            }
            let parsed;
            let host = if is_simple_host(host) {
                host
            } else if host.all(is_tab_or_newline) && self.protocol().eq_ascii(b"file") {
                EncodedSlice::EMPTY
            } else if let Ok(Some(url)) = parse_host(host, is_special) {
                parsed = url;
                parsed.host()
            } else {
                return false;
            };
            URL__setHost(&mut self.0, &host)
        }
        pub fn set_port(&mut self, port: Option<u16>) {
            match port {
                Some(port) => URL__setPort(&mut self.0, port),
                None => URL__removePort(&mut self.0),
            }
        }
        pub fn remove_query(&mut self) {
            URL__removeQuery(&mut self.0)
        }
        pub fn remove_fragment_identifier(&mut self) {
            URL__removeFragmentIdentifier(&mut self.0)
        }
        pub fn set_pathname(&mut self, value: EncodedSlice<'_>) {
            URL__setPathname(&mut self.0, &value)
        }
        pub fn set_query(&mut self, value: EncodedSlice<'_>) {
            URL__setQuery(&mut self.0, &value)
        }
        pub fn set_fragment_identifier(&mut self, value: EncodedSlice<'_>) {
            URL__setFragmentIdentifier(&mut self.0, &value)
        }
    }

    impl core::ops::Deref for Parsed {
        type Target = URL;
        fn deref(&self) -> &URL {
            &self.0
        }
    }

    impl Drop for Parsed {
        fn drop(&mut self) {
            // SAFETY: a `Parsed` is only made around a `WTF::URL` that was constructed, and is its only owner.
            unsafe { URL__deinit(&raw mut self.0) }
        }
    }
}
// Re-export the free helpers at crate root so lower-tier callers can write
// `bun_url::join(...)` / `bun_url::href_from_string(...)` (install, http, bake, js_parser).
pub use whatwg::{
    file_url_from_string, href_from_string, href_from_string_without_fragment, join,
    join_without_fragment, origin_from_slice, path_from_file_url,
};

/// Where the authority ends, which is where the search for the `@` of the userinfo stops.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum AuthorityEnd {
    /// `/`, `?`, `#`, and a `\` in a special scheme. For a string that something else reads too.
    LikeNewURL,
    /// `/`, `?` or `#`, so a `\` stays userinfo. Only for a string this parser alone reads.
    SlashQueryOrHash,
}

// URL is a pure view struct — every field is a slice into `href` (or a
// literal default).
#[derive(Clone)]
pub struct URL<'a> {
    /// hostname, but with a port — `localhost:3000`
    pub host: &'a [u8],
    /// hostname does not have a port — `localhost`
    pub hostname: &'a [u8],
    pub href: &'a [u8],
    pub origin: &'a [u8],
    pub password: &'a [u8],
    pub pathname: &'a [u8],
    pub path: &'a [u8],
    pub port: &'a [u8],
    pub protocol: &'a [u8],
    pub username: &'a [u8],
    /// The rule `parse` used, so `href_without_userinfo` cuts the same bytes.
    pub(crate) authority_end: AuthorityEnd,
}

impl<'a> Default for URL<'a> {
    fn default() -> Self {
        Self {
            host: b"",
            hostname: b"",
            href: b"",
            origin: b"",
            password: b"",
            pathname: b"/",
            path: b"/",
            port: b"",
            protocol: b"",
            username: b"",
            authority_end: AuthorityEnd::LikeNewURL,
        }
    }
}

/// An owning URL — holds the normalized `href` buffer that the borrowed
/// `URL<'_>` view slices into; `Drop` frees it.
#[derive(Default, Clone)]
pub struct OwnedURL {
    href: Box<[u8]>,
}

impl OwnedURL {
    /// Borrow as a parsed `URL` view. All slices in the returned `URL` borrow
    /// `self.href`.
    // PERF: re-parses on each call. Storing a parsed view alongside the
    // buffer would be a self-reference, which Rust cannot express without
    // unsafe lifetime extension.
    // Callers in practice call this once and hold the borrow — if this shows
    // up on a hot path, store component `(u32, u32)` offsets here instead.
    #[inline]
    pub fn url(&self) -> URL<'_> {
        URL::parse(&self.href)
    }
    #[inline]
    pub fn href(&self) -> &[u8] {
        &self.href
    }
    #[inline]
    pub fn into_href(self) -> Box<[u8]> {
        self.href
    }
    /// Construct from an already-normalized href buffer (the tail of
    /// `URL::from_string` after `to_owned_slice`). Exposed so out-of-crate
    /// producers can build an `OwnedURL` without the `href` field being
    /// public.
    #[inline]
    pub fn from_href(href: Box<[u8]>) -> Self {
        Self { href }
    }
}

/// A `URL` that borrows its bytes for `'a` or points into the owned `buf`.
pub struct ParsedURL<'a> {
    /// `ManuallyDrop` allows these references to dangle while a by-value `Self` frees `buf`.
    url: ManuallyDrop<URL<'a>>,
    /// Not a `Box`: moving one would invalidate the references in `url`.
    buf: Vec<u8>,
}

impl<'a> From<URL<'a>> for ParsedURL<'a> {
    fn from(url: URL<'a>) -> Self {
        Self {
            url: ManuallyDrop::new(url),
            buf: Vec::new(),
        }
    }
}

impl ParsedURL<'_> {
    pub fn parse(href: Vec<u8>) -> Self {
        let mut this = Self::unparsed(href);
        this.parse_with(|href| URL::parse(href));
        this
    }

    /// `get` returns the default URL until `parse_with` is called.
    pub fn unparsed(buf: Vec<u8>) -> Self {
        Self {
            url: ManuallyDrop::default(),
            buf,
        }
    }

    pub fn parse_with(&mut self, parse: impl for<'b> FnOnce(&'b [u8]) -> URL<'b>) {
        // SAFETY: `buf` is never mutated and is dropped with `url`, and `get` ties the borrow of `url` to `self`.
        let buf = unsafe { &*core::ptr::from_ref(self.buf.as_slice()) };
        self.url = ManuallyDrop::new(parse(buf));
    }

    pub fn get(&self) -> &URL<'_> {
        &self.url
    }

    pub fn buf(&self) -> &[u8] {
        &self.buf
    }
}

#[repr(u8)]
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub enum HttpScheme {
    #[default]
    Https,
    Http,
}

impl HttpScheme {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Https => "https",
            Self::Http => "http",
        }
    }

    /// `https://` or `http://`.
    pub fn url_prefix(self) -> &'static [u8] {
        match self {
            Self::Https => b"https://",
            Self::Http => b"http://",
        }
    }

    pub fn default_port(self) -> u16 {
        match self {
            Self::Https => 443,
            Self::Http => 80,
        }
    }
}

/// What `S3Credentials` keeps of an endpoint. See `URL::parse_s3_endpoint`.
pub struct S3Endpoint {
    /// `host[:port][/prefix]`, the form `URL::host_with_path` returns.
    pub host_with_path: Box<[u8]>,
    pub scheme: HttpScheme,
}

impl<'a> URL<'a> {
    pub fn is_file(&self) -> bool {
        strings::eql_case_insensitive_ascii(self.protocol, b"file", true)
    }

    /// host + path without the ending slash, protocol, searchParams and hash
    pub fn host_with_path(&self) -> &'a [u8] {
        if !self.host.is_empty() {
            if self.path.len() > 1
                && bun_alloc::is_slice_in_buffer(self.path, self.href)
                && bun_alloc::is_slice_in_buffer(self.host, self.href)
            {
                let end = self.path.as_ptr() as usize + self.path.len();
                let start = self.host.as_ptr() as usize;
                let len: usize = end
                    - start
                    - (if self.path.ends_with(b"/") {
                        1usize
                    } else {
                        0usize
                    });
                let ptr = start as *const u8;
                // SAFETY: start..end is a subrange of self.href (both slices verified above)
                return unsafe { core::slice::from_raw_parts(ptr, len) };
            }
            return self.host;
        }
        b""
    }

    /// `"blob:".len + UUID.stringLength` — see `runtime/webcore/ObjectURLRegistry.specifier_len`.
    const BLOB_SPECIFIER_LEN: usize = b"blob:".len() + 36;

    pub fn is_blob(&self) -> bool {
        self.href.len() == Self::BLOB_SPECIFIER_LEN && self.href.starts_with(b"blob:")
    }

    // Ownership: returns an `OwnedURL` that owns the buffer; callers borrow
    // via `.url()` and Drop frees it.
    pub fn from_string(input: &BunString) -> crate::Result<OwnedURL> {
        let href = whatwg::href_from_string(input);
        if href.tag() == BunStringTag::Dead {
            return Err(crate::Error::InvalidURL);
        }
        Ok(OwnedURL {
            href: href.to_owned_slice().into_boxed_slice(),
        })
    }

    /// `input` is `[scheme://]host[:port][/prefix]`, `https` by default. `None` when it has no host.
    pub fn parse_s3_endpoint(input: &[u8]) -> Option<S3Endpoint> {
        let as_written = URL::parse(input);
        if as_written.host_with_path().is_empty() {
            return None;
        }
        let normalized = if as_written.protocol.is_empty() {
            whatwg::Parsed::from_utf8(&[b"https://".as_slice(), input].concat())
        } else {
            whatwg::Parsed::from_utf8(input)
        };
        let Some(url) = normalized else {
            return Some(S3Endpoint {
                host_with_path: Box::from(as_written.host_with_path()),
                scheme: if as_written.is_http() {
                    HttpScheme::Http
                } else {
                    HttpScheme::Https
                },
            });
        };
        let scheme = if url.protocol().eq_ascii(b"http") {
            HttpScheme::Http
        } else {
            HttpScheme::Https
        };
        // `whatwg::URL::hostname` is the host with its port.
        let mut host_with_path = url.hostname().to_owned_slice();
        if host_with_path.is_empty() {
            // `file://localhost`, `s3://<space>`: a host as written, none as `new URL()` reads it.
            return None;
        }
        let pathname = url.pathname();
        let path = pathname.to_utf8();
        host_with_path.extend_from_slice(strings::without_suffix_comptime(path.slice(), b"/"));
        Some(S3Endpoint {
            host_with_path: host_with_path.into_boxed_slice(),
            scheme,
        })
    }

    pub fn display_protocol(&self) -> &[u8] {
        if !self.protocol.is_empty() {
            return self.protocol;
        }

        if let Some(port) = self.get_port() {
            if port == 443 {
                return b"https";
            }
        }

        b"http"
    }

    // RFC 3986 §3.1: the scheme is case-insensitive. `URL::parse` borrows
    // `protocol` from the input without normalizing, so compare accordingly.
    #[inline]
    pub fn is_https(&self) -> bool {
        strings::eql_case_insensitive_ascii(self.protocol, b"https", true)
    }
    #[inline]
    pub fn is_s3(&self) -> bool {
        strings::eql_case_insensitive_ascii(self.protocol, b"s3", true)
    }
    #[inline]
    pub fn is_http(&self) -> bool {
        strings::eql_case_insensitive_ascii(self.protocol, b"http", true)
    }

    /// The schemes WHATWG calls special: a `\` ends the authority of these, as a `/` does.
    fn has_special_scheme(&self) -> bool {
        strings::eql_any_case_insensitive_ascii(
            self.protocol,
            &[b"http", b"https", b"ws", b"wss", b"ftp", b"file"],
        )
    }

    fn backslash_ends_authority(&self, end: AuthorityEnd) -> bool {
        end == AuthorityEnd::LikeNewURL && self.has_special_scheme()
    }

    /// The one definition of where an authority ends, for the userinfo, the host and the port.
    fn ends_authority(byte: u8, backslash_ends_it: bool) -> bool {
        matches!(byte, b'/' | b'?' | b'#') || (backslash_ends_it && byte == b'\\')
    }

    /// The last `@` of the authority of `after_scheme`, the text after `scheme://`.
    pub fn userinfo_end(&self, after_scheme: &[u8], end: AuthorityEnd) -> Option<usize> {
        let backslash_ends_it = self.backslash_ends_authority(end);
        let mut last_at = None;
        // One pass over the authority, which is short.
        for (i, &byte) in after_scheme.iter().enumerate() {
            if Self::ends_authority(byte, backslash_ends_it) {
                break;
            }
            if byte == b'@' {
                last_at = Some(i);
            }
        }
        last_at
    }

    pub fn display_hostname(&self) -> &[u8] {
        if !self.hostname.is_empty() {
            self.hostname
        } else {
            b"localhost"
        }
    }

    pub fn s3_path(&self) -> &'a [u8] {
        if !self.protocol.is_empty() && self.href.len() > self.protocol.len() + 2 {
            &self.href[self.protocol.len() + 2..]
        } else {
            self.href
        }
    }

    pub(crate) fn display_host(&self) -> bun_fmt::HostFormatter<'_> {
        bun_fmt::HostFormatter {
            host: if !self.host.is_empty() {
                self.host
            } else {
                self.display_hostname()
            },
            port: if !self.port.is_empty() {
                self.get_port()
            } else {
                None
            },
            default_port: self.get_default_port(),
        }
    }

    /// The URL without its userinfo, ending in exactly one `/`: `http://host/`, `http://host/npm/`.
    pub fn href_without_auth(&self) -> Box<[u8]> {
        let proto = self.display_protocol();
        let path = strings::trim(self.pathname, b"/");

        let mut buf: Vec<u8> =
            Vec::with_capacity(proto.len() + 3 + self.host.len() + 1 + path.len() + 1);
        buf.extend_from_slice(proto);
        buf.extend_from_slice(b"://");
        // bun_core::io::Write on Vec<u8> is infallible.
        let _ = buf.print(format_args!("{}", self.display_host()));
        buf.push(b'/');
        if !path.is_empty() {
            buf.extend_from_slice(path);
            buf.push(b'/');
        }
        buf.into_boxed_slice()
    }

    /// `href` with `user:password@` cut out of its authority.
    pub fn href_without_userinfo(&self) -> Cow<'a, [u8]> {
        if self.username.is_empty() && self.password.is_empty() {
            return Cow::Borrowed(self.href);
        }
        let Some(authority) = strings::index_of(self.href, b"://").map(|i| i + 3) else {
            return Cow::Borrowed(self.href);
        };
        let rest = &self.href[authority..];
        let Some(at) = self.userinfo_end(rest, self.authority_end) else {
            return Cow::Borrowed(self.href);
        };
        let mut out = Vec::with_capacity(self.href.len() - at - 1);
        out.extend_from_slice(&self.href[..authority]);
        out.extend_from_slice(&rest[at + 1..]);
        Cow::Owned(out)
    }

    pub fn has_http_like_protocol(&self) -> bool {
        self.is_http() || self.is_https()
    }

    pub fn get_port(&self) -> Option<u16> {
        bun_core::fmt::parse_int::<u16>(self.port, 10).ok()
    }

    pub fn get_port_auto(&self) -> u16 {
        self.get_port().unwrap_or_else(|| self.get_default_port())
    }

    pub(crate) fn get_default_port(&self) -> u16 {
        if self.is_https() { 443u16 } else { 80u16 }
    }

    pub fn is_ip_address(&self) -> bool {
        bun_core::ip_address::is_ip_address(self.hostname)
    }

    /// A URL without a port uses its scheme's default port.
    pub fn has_valid_port(&self) -> bool {
        self.port.is_empty() || self.get_port().unwrap_or(0) > 0
    }

    pub fn is_empty(&self) -> bool {
        self.href.is_empty()
    }

    pub fn is_absolute(&self) -> bool {
        !self.hostname.is_empty() && !self.pathname.is_empty()
    }

    /// Writes the URL of the file at `path`, which is relative to what `prefix` serves.
    pub fn join_write(
        &self,
        writer: &mut impl bun_core::io::Write,
        prefix: &[u8],
        path: &[u8],
    ) -> crate::Result<()> {
        let mut joined = Path::from(&strings::replace_char(prefix, b'\\', b'/'));
        joined.extend_from_slice(bun_paths::without_leading_sep(path));
        let mut normalized = Path::from(b"/");
        normalized.push_inside(&joined);
        let normalized = normalized.into_portable();

        writer.write_all(self.origin)?;
        // In a URL `\` is a separator.
        for (i, part) in strings::split(&normalized, b"\\").enumerate() {
            if i > 0 {
                writer.write_all(b"%5C")?;
            }
            writer.write_all(part)?;
        }
        Ok(())
    }

    /// Reads the authority as `new URL()` reads it. See [`URL::parse_single_reader`] for the other rule.
    pub fn parse(base: &'a [u8]) -> URL<'a> {
        Self::parse_with(base, AuthorityEnd::LikeNewURL)
    }

    /// `parse` for a string this parser alone reads, where a `\` before the `@` is userinfo.
    pub fn parse_single_reader(base: &'a [u8]) -> URL<'a> {
        Self::parse_with(base, AuthorityEnd::SlashQueryOrHash)
    }

    fn parse_with(base: &'a [u8], authority_end: AuthorityEnd) -> URL<'a> {
        if base.is_empty() {
            return URL::default();
        }
        let mut url = URL {
            href: base,
            authority_end,
            ..Default::default()
        };
        let mut offset: u32 = 0;
        match base[0] {
            b'@' => {
                offset += url.parse_password(&base[offset as usize..]).unwrap_or(0);
                offset += url.parse_host(&base[offset as usize..]).unwrap_or(0);
            }
            // Bare bracketed IPv6 host, e.g. the `[::1]:4873/` left of an .npmrc
            // `//[::1]:4873/:_authToken` key once its `//` is stripped.
            b'[' => {
                offset += url.parse_host(base).unwrap_or(0);
            }
            b'/' | b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'-' | b'_' | b':' => {
                let is_protocol_relative = base.starts_with(b"//");
                if is_protocol_relative {
                    offset += 2;
                } else {
                    offset += url.parse_protocol(&base[offset as usize..]).unwrap_or(0);
                }

                let is_relative_path = !is_protocol_relative && base[0] == b'/';

                if !is_relative_path {
                    // Without a protocol it's ambiguous whether a colon is a port or a username,
                    // see https://github.com/oven-sh/bun/issues/1390. With one, the userinfo is
                    // what precedes the last `@` of the authority.
                    if offset > 0 {
                        let rest = &base[offset as usize..];
                        if let Some(at) = url.userinfo_end(rest, authority_end) {
                            let userinfo = &rest[..at];
                            (url.username, url.password) =
                                strings::split_once_char(userinfo, b':').unwrap_or((userinfo, b""));
                            offset += u32::try_from(at + 1).expect("int cast");
                        }
                    }

                    offset += url.parse_host(&base[offset as usize..]).unwrap_or(0);
                }
            }
            _ => {}
        }

        url.origin = &base[0..offset as usize];
        let mut hash_offset: u32 = u32::MAX;

        if offset as usize > base.len() {
            return url;
        }

        let path_offset = offset;

        let mut can_update_path = true;
        if base.len() > offset as usize + 1
            && base[offset as usize] == b'/'
            && !base[offset as usize..].is_empty()
        {
            url.path = &base[offset as usize..];
            url.pathname = url.path;
        }

        // The fragment starts at the first `#`, so a `?` after it is part of
        // the fragment, not the start of the query.
        let before_hash = match strings::index_of_char(&base[offset as usize..], b'#') {
            Some(hash) => &base[offset as usize..][..hash as usize],
            None => &base[offset as usize..],
        };

        let mut search: &[u8] = b"";
        if let Some(q) = strings::index_of_char(before_hash, b'?') {
            offset += q;
            url.path = &base[path_offset as usize..][0..q as usize];
            can_update_path = false;
            search = &base[offset as usize..];
        }

        if let Some(hash) = strings::index_of_char(&base[offset as usize..], b'#') {
            offset += hash;
            hash_offset = offset;
            if can_update_path {
                url.path = &base[path_offset as usize..][0..hash as usize];
            }
        }

        if base.len() > path_offset as usize && base[path_offset as usize] == b'/' && offset > 0 {
            if !search.is_empty() {
                url.pathname = &base[path_offset as usize
                    ..((offset as usize + search.len()).min(base.len())).min(hash_offset as usize)];
            } else if hash_offset < u32::MAX {
                url.pathname = &base[path_offset as usize..hash_offset as usize];
            }

            url.origin = &base[0..path_offset as usize];
        }

        if url.path.len() > 1 {
            let trimmed = strings::trim(url.path, b"/");
            if trimmed.len() > 1 {
                let ptr_diff = (trimmed.as_ptr() as usize) - (url.path.as_ptr() as usize);
                let start = (ptr_diff.max(1) - 1).min(hash_offset as usize);
                url.path = &url.path[start..];
            } else {
                url.path = b"/";
            }
        } else {
            url.path = b"/";
        }

        if url.pathname.is_empty() {
            url.pathname = b"/";
        }

        const SLASH_SLASH: u16 = u16::from_le_bytes(*b"//");
        while url.pathname.len() > 1
            && u16::from_le_bytes([url.pathname[0], url.pathname[1]]) == SLASH_SLASH
        {
            url.pathname = &url.pathname[1..];
        }

        // Only the right side: a protocol-relative origin keeps its leading `//`.
        url.origin = strings::trim_right(url.origin, b"/ ?#");
        url
    }

    pub(crate) fn parse_protocol(&mut self, str: &'a [u8]) -> Option<u32> {
        if str.len() < b"://".len() {
            return None;
        }
        for i in 0..str.len() {
            match str[i] {
                b'/' | b'?' | b'%' => {
                    return None;
                }
                b':' => {
                    if i + 3 <= str.len() && str[i + 1] == b'/' && str[i + 2] == b'/' {
                        self.protocol = &str[0..i];
                        // RFC 3986 §3.1: only behind `ALPHA *( ALPHA / DIGIT / "+" / "-" / "." )` is there an authority.
                        let is_scheme = self.protocol.first().is_some_and(u8::is_ascii_alphabetic)
                            && self.protocol.iter().all(|byte| {
                                matches!(byte, b'a'..=b'z' | b'A'..=b'Z' | b'0'..=b'9' | b'+' | b'-' | b'.')
                            });
                        return is_scheme.then(|| u32::try_from(i + 3).expect("int cast"));
                    }
                }
                _ => {}
            }
        }

        None
    }

    pub(crate) fn parse_password(&mut self, str: &'a [u8]) -> Option<u32> {
        // reset it
        self.password = b"";

        if str.len() < b"@".len() {
            return None;
        }
        for i in 0..str.len() {
            match str[i] {
                b'@' => {
                    // we found a password, everything before this point in the slice is a password
                    self.password = &str[0..i];
                    debug_assert!(
                        str[i..].len() < 2
                            || u16::from_le_bytes([str[i], str[i + 1]])
                                != u16::from_le_bytes(*b"//")
                    );
                    return Some(u32::try_from(i + 1).expect("int cast"));
                }
                // if we reach a slash or "?", there's no password
                b'?' | b'/' => {
                    return None;
                }
                _ => {}
            }
        }
        None
    }

    pub(crate) fn parse_host(&mut self, str: &'a [u8]) -> Option<u32> {
        let mut i: u32 = 0;
        let backslash_ends_it = self.backslash_ends_authority(self.authority_end);

        // reset it
        self.host = b"";
        self.hostname = b"";
        self.port = b"";

        // if starts with "[" so its IPV6
        if !str.is_empty() && str[0] == b'[' {
            i = 1;
            let mut ipv6_i: Option<u32> = None;
            let mut colon_i: Option<u32> = None;

            while (i as usize) < str.len() {
                ipv6_i = if ipv6_i.is_none() && str[i as usize] == b']' {
                    Some(i)
                } else {
                    ipv6_i
                };
                colon_i = if ipv6_i.is_some() && colon_i.is_none() && str[i as usize] == b':' {
                    Some(i)
                } else {
                    colon_i
                };
                if Self::ends_authority(str[i as usize], backslash_ends_it) {
                    break;
                }
                i += 1;
            }

            self.host = &str[0..i as usize];
            if let Some(ipv6) = ipv6_i {
                // hostname includes "[" and "]"
                self.hostname = &str[0..ipv6 as usize + 1];
            }

            if let Some(colon) = colon_i {
                self.port = &str[colon as usize + 1..i as usize];
            }
        } else {
            // look for the first "/" or "?"
            // if we have a slash or "?", anything before that is the host
            // anything before the colon is the hostname
            // anything after the colon but before the slash is the port
            // the origin is the scheme before the slash

            let mut colon_i: Option<u32> = None;
            while (i as usize) < str.len() {
                colon_i = if colon_i.is_none() && str[i as usize] == b':' {
                    Some(i)
                } else {
                    colon_i
                };

                if Self::ends_authority(str[i as usize], backslash_ends_it) {
                    break;
                }
                i += 1;
            }

            self.host = &str[0..i as usize];
            if let Some(colon) = colon_i {
                self.hostname = &str[0..colon as usize];
                self.port = &str[colon as usize + 1..i as usize];
            } else {
                self.hostname = &str[0..i as usize];
            }
        }

        Some(i)
    }
}

pub use bun_core::ip_address::strip_ipv6_brackets;

// ══════════════════════════════════════════════════════════════════════════
// QueryStringMap & friends
// ══════════════════════════════════════════════════════════════════════════

#[derive(Clone, Copy)]
pub struct Param {
    pub(crate) name: api::StringPointer,
    pub(crate) name_hash: u64,
    pub(crate) value: api::StringPointer,
}

// Vec<Param> (AoS); SoA would be a perf optimization only.
pub(crate) type ParamList = Vec<Param>;

/// QueryString array-backed hash table that does few allocations and preserves the original order
pub struct QueryStringMap<'a> {
    // Allocator field dropped — global mimalloc per PORTING.md.
    /// Borrowed only when `init` found nothing to decode.
    slice: Cow<'a, [u8]>,
    pub(crate) list: ParamList,
}

impl<'a> QueryStringMap<'a> {
    pub fn get_name_count(&self) -> usize {
        self.list.len()
    }

    pub fn iter(&self) -> Iterator<'_> {
        Iterator::init(self)
    }

    pub(crate) fn str(&self, ptr: api::StringPointer) -> &[u8] {
        &self.slice[ptr.offset as usize..ptr.offset as usize + ptr.length as usize]
    }

    pub fn init_with_scanner(mut scanner: CombinedScanner<'_>) -> Option<Self> {
        let mut list = ParamList::default();

        let mut estimated_str_len: usize = 0;
        let mut count: usize = 0;

        let mut nothing_needs_decoding = true;

        while let Some(result) = scanner.pathname.next() {
            if result.name_needs_decoding || result.value_needs_decoding {
                nothing_needs_decoding = false;
            }
            estimated_str_len += result.name.length as usize + result.value.length as usize;
            count += 1;
        }

        debug_assert!(count > 0); // We should not call initWithScanner when there are no path params

        while count < MAX_QUERY_STRING_PARAMS {
            let Some(result) = scanner.query.next() else {
                break;
            };
            if result.name_needs_decoding || result.value_needs_decoding {
                nothing_needs_decoding = false;
            }
            estimated_str_len += result.name.length as usize + result.value.length as usize;
            count += 1;
        }

        if count == 0 {
            return None;
        }

        list.reserve(count.min(MAX_QUERY_STRING_PARAMS));
        scanner.reset();

        // this over-allocates
        // TODO: refactor this to support multiple slices instead of copying the whole thing
        let mut buf: Vec<u8> = Vec::with_capacity(estimated_str_len);
        let mut buf_writer_pos: u32 = 0;

        while let Some(result) = scanner.pathname.next() {
            if list.len() >= MAX_QUERY_STRING_PARAMS {
                break;
            }
            let mut name = result.name;
            let mut value = result.value;
            let name_slice = result.raw_name(scanner.pathname.routename);

            name.length = u32::try_from(name_slice.len()).unwrap();
            name.offset = buf_writer_pos;
            buf.extend_from_slice(name_slice);
            buf_writer_pos += name.length;

            let name_hash: u64 = wyhash(name_slice);

            let value_slice = result.raw_value(scanner.pathname.pathname);
            value.length = u32::try_from(value_slice.len()).unwrap();
            value.offset = buf_writer_pos;
            buf.extend_from_slice(value_slice);
            buf_writer_pos += value.length;

            list.push(Param {
                name,
                value,
                name_hash,
            });
        }

        let route_parameter_begin = list.len();

        while let Some(result) = scanner.query.next() {
            if list.len() >= MAX_QUERY_STRING_PARAMS {
                break;
            }
            let mut name = result.name;
            let mut value = result.value;
            let name_hash: u64;
            if result.name_needs_decoding {
                name.length = match PercentEncoding::decode(
                    &mut buf,
                    &scanner.query.query_string[name.offset as usize..][..name.length as usize],
                ) {
                    Ok(n) => n,
                    Err(_) => {
                        buf.truncate(buf_writer_pos as usize);
                        continue;
                    }
                };
                name.offset = buf_writer_pos;
                buf_writer_pos += name.length;
                name_hash = wyhash(&buf[name.offset as usize..][..name.length as usize]);
                if let Some(index) = list.iter().position(|p| p.name_hash == name_hash) {
                    if index < route_parameter_begin {
                        continue;
                    }

                    name = list[index].name;
                }
            } else {
                name_hash = wyhash(result.raw_name(scanner.query.query_string));
                if let Some(index) = list.iter().position(|p| p.name_hash == name_hash) {
                    // query string parameters should not override route parameters
                    // see https://nextjs.org/docs/routing/dynamic-routes
                    if index < route_parameter_begin {
                        continue;
                    }

                    name = list[index].name;
                } else {
                    name.length = match PercentEncoding::decode(
                        &mut buf,
                        &scanner.query.query_string[name.offset as usize..][..name.length as usize],
                    ) {
                        Ok(n) => n,
                        Err(_) => {
                            buf.truncate(buf_writer_pos as usize);
                            continue;
                        }
                    };
                    name.offset = buf_writer_pos;
                    buf_writer_pos += name.length;
                }
            }

            value.length = match PercentEncoding::decode(
                &mut buf,
                &scanner.query.query_string[value.offset as usize..][..value.length as usize],
            ) {
                Ok(n) => n,
                Err(_) => {
                    buf.truncate(buf_writer_pos as usize);
                    continue;
                }
            };
            value.offset = buf_writer_pos;
            buf_writer_pos += value.length;

            list.push(Param {
                name,
                value,
                name_hash,
            });
        }

        let _ = nothing_needs_decoding;
        Some(QueryStringMap {
            list,
            slice: Cow::Owned(buf),
        })
    }

    pub fn init(query_string: &'a [u8]) -> Option<Self> {
        let mut list = ParamList::default();

        let mut scanner = Scanner::init(query_string);
        let mut count: usize = 0;
        let mut estimated_str_len: usize = 0;

        let mut nothing_needs_decoding = true;
        while count < MAX_QUERY_STRING_PARAMS {
            let Some(result) = scanner.next() else {
                break;
            };
            if result.name_needs_decoding || result.value_needs_decoding {
                nothing_needs_decoding = false;
            }
            estimated_str_len += result.name.length as usize + result.value.length as usize;
            count += 1;
        }

        if count == 0 {
            return None;
        }

        scanner = Scanner::init(query_string);
        list.reserve(count);

        if nothing_needs_decoding {
            scanner = Scanner::init(query_string);
            while let Some(result) = scanner.next() {
                if list.len() >= MAX_QUERY_STRING_PARAMS {
                    break;
                }
                debug_assert!(!result.name_needs_decoding);
                debug_assert!(!result.value_needs_decoding);

                let name = result.name;
                let value = result.value;
                let name_hash: u64 = wyhash(result.raw_name(query_string));
                list.push(Param {
                    name,
                    value,
                    name_hash,
                });
            }

            return Some(QueryStringMap {
                list,
                slice: Cow::Borrowed(query_string),
            });
        }

        let mut buf: Vec<u8> = Vec::with_capacity(estimated_str_len);
        let mut buf_writer_pos: u32 = 0;

        // Re-slice per iteration to avoid holding a borrow across push().
        while let Some(result) = scanner.next() {
            if list.len() >= MAX_QUERY_STRING_PARAMS {
                break;
            }
            let mut name = result.name;
            let mut value = result.value;
            let name_hash: u64;
            if result.name_needs_decoding {
                name.length = match PercentEncoding::decode(
                    &mut buf,
                    &query_string[name.offset as usize..][..name.length as usize],
                ) {
                    Ok(n) => n,
                    Err(_) => {
                        buf.truncate(buf_writer_pos as usize);
                        continue;
                    }
                };
                name.offset = buf_writer_pos;
                buf_writer_pos += name.length;
                name_hash = wyhash(&buf[name.offset as usize..][..name.length as usize]);
            } else {
                name_hash = wyhash(result.raw_name(query_string));
                if let Some(index) = list.iter().position(|p| p.name_hash == name_hash) {
                    name = list[index].name;
                } else {
                    name.length = match PercentEncoding::decode(
                        &mut buf,
                        &query_string[name.offset as usize..][..name.length as usize],
                    ) {
                        Ok(n) => n,
                        Err(_) => {
                            buf.truncate(buf_writer_pos as usize);
                            continue;
                        }
                    };
                    name.offset = buf_writer_pos;
                    buf_writer_pos += name.length;
                }
            }

            value.length = match PercentEncoding::decode(
                &mut buf,
                &query_string[value.offset as usize..][..value.length as usize],
            ) {
                Ok(n) => n,
                Err(_) => {
                    buf.truncate(buf_writer_pos as usize);
                    continue;
                }
            };
            value.offset = buf_writer_pos;
            buf_writer_pos += value.length;

            list.push(Param {
                name,
                value,
                name_hash,
            });
        }

        Some(QueryStringMap {
            list,
            slice: Cow::Owned(buf),
        })
    }
}

// Browsers typically limit URL lengths to around 64k.
// IntegerBitSet caps at ≤64 bits, so pick ArrayBitSet directly. 2048 / 64 == 32 masks.
/// Hard cap on parsed query-string parameters, enforced in `init` /
/// `init_with_scanner` so the fixed-size `VisitedMap` bitset is never indexed
/// out of bounds.
const MAX_QUERY_STRING_PARAMS: usize = 2048;
type VisitedMap = ArrayBitSet<MAX_QUERY_STRING_PARAMS, { num_masks_for(MAX_QUERY_STRING_PARAMS) }>;

pub struct Iterator<'a> {
    pub(crate) i: usize,
    pub(crate) map: &'a QueryStringMap<'a>,
    pub(crate) visited: VisitedMap,
}

pub struct IteratorResult<'a, 't> {
    pub name: &'a [u8],
    pub values: &'t mut [&'a [u8]],
}

impl<'a> Iterator<'a> {
    pub(crate) fn init(map: &'a QueryStringMap<'a>) -> Iterator<'a> {
        debug_assert!(map.list.len() <= MAX_QUERY_STRING_PARAMS);
        Iterator {
            i: 0,
            map,
            visited: VisitedMap::init_empty(),
        }
    }

    // Lifetimes: values borrow `target` ('t), name borrows `map.slice` ('a).
    pub fn next<'t>(&mut self, target: &'t mut [&'a [u8]]) -> Option<IteratorResult<'a, 't>>
    where
        'a: 't,
    {
        while self.i < self.map.list.len() && self.visited.is_set(self.i) {
            self.i += 1;
        }
        if self.i >= self.map.list.len() {
            return None;
        }

        let list = &self.map.list;
        let hash = list[self.i].name_hash;
        let name_slice = list[self.i].name;
        debug_assert!(name_slice.length > 0);
        let name = self.map.str(name_slice);
        target[0] = self.map.str(list[self.i].value);

        self.visited.set(self.i);
        self.i += 1;

        let remainder = &list[self.i..];

        let mut target_i: usize = 1;
        let mut current_i: usize = 0;

        while let Some(next_index) = remainder[current_i..]
            .iter()
            .position(|p| p.name_hash == hash)
        {
            let real_i = current_i + next_index + self.i;
            debug_assert!(!self.visited.is_set(real_i));

            self.visited.set(real_i);
            target[target_i] = self.map.str(remainder[current_i + next_index].value);
            target_i += 1;

            current_i += next_index + 1;
            if target_i >= target.len() {
                return Some(IteratorResult {
                    name,
                    values: &mut target[0..target_i],
                });
            }
            if real_i + 1 >= self.map.list.len() {
                return Some(IteratorResult {
                    name,
                    values: &mut target[0..target_i],
                });
            }
        }

        Some(IteratorResult {
            name,
            values: &mut target[0..target_i],
        })
    }
}

// ══════════════════════════════════════════════════════════════════════════
// PercentEncoding
// ══════════════════════════════════════════════════════════════════════════

pub struct PercentEncoding;

#[derive(Debug)]
pub enum DecodeError {
    DecodingError,
    Write(bun_core::Error),
}
impl From<bun_core::Error> for DecodeError {
    fn from(e: bun_core::Error) -> Self {
        DecodeError::Write(e)
    }
}
impl From<DecodeError> for crate::Error {
    fn from(e: DecodeError) -> Self {
        match e {
            DecodeError::DecodingError => crate::Error::DecodingError,
            DecodeError::Write(inner) => crate::Error::Core(inner),
        }
    }
}

impl PercentEncoding {
    pub(crate) fn decode(
        writer: &mut impl bun_core::io::Write,
        input: &[u8],
    ) -> Result<u32, DecodeError> {
        Self::decode_fault_tolerant::<_, false>(writer, input)
    }

    /// Decode percent-encoded input into allocated memory.
    /// Caller owns the returned slice.
    pub fn decode_alloc(input: &[u8]) -> Result<Box<[u8]>, DecodeError> {
        // Allocate enough space - decoded will be at most input.len bytes
        let mut buf: Vec<u8> = Vec::with_capacity(input.len());
        // errdefer allocator.free(buf) — Vec drops automatically on error

        let len = Self::decode(&mut buf, input)?;

        buf.truncate(len as usize);
        Ok(buf.into_boxed_slice())
    }

    /// Decode percent-encoded `input` into the caller-provided `out` buffer.
    /// Returns number of bytes written. `out.len()` must be >= `input.len()`.
    pub fn decode_into(out: &mut [u8], input: &[u8]) -> Result<u32, DecodeError> {
        let mut w = bun_core::fmt::SliceCursor::new(out);
        Self::decode(&mut w, input)
    }

    /// WHATWG percent-decode, which cannot fail: a `%` that no two hex digits follow stays.
    pub fn decode_lenient_alloc(input: &[u8]) -> Box<[u8]> {
        let mut out: Vec<u8> = Vec::with_capacity(input.len());
        let mut rest = input;
        while let Some(percent) = strings::index_of_char_usize(rest, b'%') {
            out.extend_from_slice(&rest[..percent]);
            rest = &rest[percent..];
            if let [b'%', hi, lo, ..] = rest
                && let Some(byte) = bun_fmt::hex_pair_value(*hi, *lo)
            {
                out.push(byte);
                rest = &rest[3..];
            } else {
                out.push(b'%');
                rest = &rest[1..];
            }
        }
        out.extend_from_slice(rest);
        out.into_boxed_slice()
    }

    pub fn decode_fault_tolerant<W: bun_core::io::Write, const FAULT_TOLERANT: bool>(
        writer: &mut W,
        input: &[u8],
    ) -> Result<u32, DecodeError> {
        let mut i: usize = 0;
        let mut written: u32 = 0;
        // unlike JavaScript's decodeURIComponent, we are not handling invalid surrogate pairs
        // we are assuming the input is valid ascii
        while i < input.len() {
            match input[i] {
                b'%' => {
                    if FAULT_TOLERANT {
                        if !(i + 3 <= input.len()
                            && input[i + 1].is_ascii_hexdigit()
                            && input[i + 2].is_ascii_hexdigit())
                        {
                            // i do not feel good about this
                            // create-react-app's public/index.html uses %PUBLIC_URL% in various tags
                            // This is an invalid %-encoded string, intended to be swapped out at build time by webpack-html-plugin
                            // We don't process HTML, so rewriting this URL path won't happen
                            // But we want to be a little more fault tolerant here than just throwing up an error for something that works in other tools
                            // So we just skip over it
                            if i + b"PUBLIC_URL%".len() < input.len()
                                && &input[i + 1..][..b"PUBLIC_URL%".len()] == b"PUBLIC_URL%"
                            {
                                i += b"PUBLIC_URL%".len() + 1;
                                continue;
                            }
                            return Err(DecodeError::DecodingError);
                        }
                    } else {
                        if !(i + 3 <= input.len()
                            && input[i + 1].is_ascii_hexdigit()
                            && input[i + 2].is_ascii_hexdigit())
                        {
                            return Err(DecodeError::DecodingError);
                        }
                    }

                    writer.write_byte(
                        (strings::to_ascii_hex_value(input[i + 1]) << 4)
                            | strings::to_ascii_hex_value(input[i + 2]),
                    )?;
                    i += 3;
                    written += 1;
                    continue;
                }
                _ => {
                    let start = i;
                    i += 1;

                    // scan ahead assuming .write_all is faster than .write_byte one at a time
                    while i < input.len() && input[i] != b'%' {
                        i += 1;
                    }
                    writer.write_all(&input[start..i])?;
                    written += u32::try_from(i - start).unwrap();
                }
            }
        }

        Ok(written)
    }
}

// FormData intentionally not re-exported here: bun_runtime (T6) is upward of
// this crate. Callers import from bun_runtime::webcore::form_data directly.

// ══════════════════════════════════════════════════════════════════════════
// Scanners
// ══════════════════════════════════════════════════════════════════════════

#[derive(Clone, Copy)]
struct ScannerResult {
    pub(crate) name_needs_decoding: bool,
    pub(crate) value_needs_decoding: bool,
    pub(crate) name: api::StringPointer,
    pub(crate) value: api::StringPointer,
}

impl ScannerResult {
    #[inline]
    fn raw_name<'a>(&self, query_string: &'a [u8]) -> &'a [u8] {
        if self.name.length > 0 {
            &query_string[self.name.offset as usize..][..self.name.length as usize]
        } else {
            b""
        }
    }

    #[inline]
    fn raw_value<'a>(&self, query_string: &'a [u8]) -> &'a [u8] {
        if self.value.length > 0 {
            &query_string[self.value.offset as usize..][..self.value.length as usize]
        } else {
            b""
        }
    }
}

pub struct CombinedScanner<'a> {
    pub(crate) query: Scanner<'a>,
    pub(crate) pathname: PathnameScanner<'a>,
}

impl<'a> CombinedScanner<'a> {
    pub fn init(
        query_string: &'a [u8],
        pathname: &'a [u8],
        routename: &'a [u8],
        url_params: &'a [route_param::Param],
    ) -> CombinedScanner<'a> {
        CombinedScanner {
            query: Scanner::init(query_string),
            pathname: PathnameScanner::init(pathname, routename, url_params),
        }
    }

    pub(crate) fn reset(&mut self) {
        self.query.reset();
        self.pathname.reset();
    }
}

pub struct PathnameScanner<'a> {
    pub(crate) params: &'a [route_param::Param],
    pub(crate) pathname: &'a [u8],
    pub(crate) routename: &'a [u8],
    pub(crate) i: usize,
}

impl<'a> PathnameScanner<'a> {
    #[inline]
    pub(crate) fn is_done(&self) -> bool {
        self.params.len() <= self.i
    }

    pub(crate) fn reset(&mut self) {
        self.i = 0;
    }

    pub(crate) fn init(
        pathname: &'a [u8],
        routename: &'a [u8],
        params: &'a [route_param::Param],
    ) -> PathnameScanner<'a> {
        PathnameScanner {
            pathname,
            routename,
            params,
            i: 0,
        }
    }

    pub(crate) fn next(&mut self) -> Option<ScannerResult> {
        if self.is_done() {
            return None;
        }

        let route_param::Param { name, value } = self.params[self.i];
        self.i += 1;

        Some(ScannerResult {
            name,
            name_needs_decoding: false,
            value,
            value_needs_decoding: false,
        })
    }
}

pub struct Scanner<'a> {
    pub(crate) query_string: &'a [u8],
    pub(crate) i: usize,
    pub(crate) start: usize,
}

impl<'a> Scanner<'a> {
    pub(crate) fn init(query_string: &'a [u8]) -> Scanner<'a> {
        if query_string.first() == Some(&b'?') {
            return Scanner {
                query_string,
                i: 1,
                start: 1,
            };
        }

        Scanner {
            query_string,
            i: 0,
            start: 0,
        }
    }

    #[inline]
    pub(crate) fn reset(&mut self) {
        self.i = self.start;
    }

    /// Get the next query string parameter without allocating memory.
    pub(crate) fn next(&mut self) -> Option<ScannerResult> {
        let mut relative_i: usize = 0;
        // `relative_i` is added to `this.i` at every return point.

        // reuse stack space
        // otherwise we'd recursively call the function
        'outer: loop {
            if self.i >= self.query_string.len() {
                self.i += relative_i;
                return None;
            }

            let slice = &self.query_string[self.i..];
            relative_i = 0;
            let mut name = api::StringPointer {
                offset: u32::try_from(self.i).unwrap(),
                length: 0,
            };
            let mut value = api::StringPointer {
                offset: 0,
                length: 0,
            };
            let mut name_needs_decoding = false;

            while relative_i < slice.len() {
                let char = slice[relative_i];
                match char {
                    b'=' => {
                        name.length = u32::try_from(relative_i).unwrap();
                        relative_i += 1;

                        value.offset = u32::try_from(relative_i + self.i).unwrap();

                        let offset = relative_i;
                        let mut value_needs_decoding = false;
                        while relative_i < slice.len() && slice[relative_i] != b'&' {
                            value_needs_decoding =
                                value_needs_decoding || matches!(slice[relative_i], b'%' | b'+');
                            relative_i += 1;
                        }
                        value.length = u32::try_from(relative_i - offset).unwrap();
                        self.i += relative_i;
                        // If the name is empty and it's just a value, skip it.
                        // This is kind of an opinion. But, it's hard to see where that might be intentional.
                        if name.length == 0 {
                            continue 'outer;
                        }
                        return Some(ScannerResult {
                            name,
                            value,
                            name_needs_decoding,
                            value_needs_decoding,
                        });
                    }
                    b'%' | b'+' => {
                        name_needs_decoding = true;
                    }
                    b'&' => {
                        // key&
                        if relative_i > 0 {
                            name.length = u32::try_from(relative_i).unwrap();
                            self.i += relative_i;
                            return Some(ScannerResult {
                                name,
                                value,
                                name_needs_decoding,
                                value_needs_decoding: false,
                            });
                        }

                        // &&&&&&&&&&&&&key=value
                        while relative_i < slice.len() && slice[relative_i] == b'&' {
                            relative_i += 1;
                        }
                        self.i += relative_i;

                        // reuse stack space
                        continue 'outer;
                    }
                    _ => {}
                }

                relative_i += 1;
            }

            if relative_i == 0 {
                self.i += relative_i;
                return None;
            }

            name.length = u32::try_from(relative_i).unwrap();
            self.i += relative_i;
            return Some(ScannerResult {
                name,
                value,
                name_needs_decoding,
                value_needs_decoding: false,
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{ParsedURL, URL};

    const ORIGIN: &[u8] = b"http://localhost:3000";

    fn join(prefix: &[u8], path: &[u8]) -> Vec<u8> {
        let url = URL::parse(b"http://localhost:3000/");
        assert_eq!(url.origin, ORIGIN);
        let mut out = Vec::new();
        url.join_write(&mut out, prefix, path)
            .expect("Vec<u8> writes cannot fail");
        out
    }

    #[test]
    fn a_parsed_url_moves_and_drops_with_its_bytes() {
        fn hostname_len(url: ParsedURL<'_>) -> usize {
            url.get().hostname.len()
        }
        let mut url = Box::new(ParsedURL::parse(b"http://a.example/http://bb/".to_vec()));
        let first = core::mem::replace(&mut *url, ParsedURL::from(URL::parse(ORIGIN)));
        assert_eq!(url.get().hostname, b"localhost");
        *url = first;
        url.parse_with(|buf| URL::parse(&buf[17..]));
        let url = std::thread::spawn(move || *url).join().unwrap();
        assert_eq!(hostname_len(url), 2);
    }

    #[test]
    fn fragment_is_not_part_of_the_path_or_query() {
        let url = URL::parse(b"http://localhost:3000/path#frag?x=1");
        assert_eq!(url.pathname, b"/path");
        assert_eq!(url.path, b"/path");

        let url = URL::parse(b"http://localhost:3000/cb#access_token=abc&scope=x?y");
        assert_eq!(url.pathname, b"/cb");

        let url = URL::parse(b"http://localhost:3000/#?");
        assert_eq!(url.pathname, b"/");

        let url = URL::parse(b"http://localhost:3000/path?q=1#frag?x=2");
        assert_eq!(url.pathname, b"/path?q=1");
        assert_eq!(url.path, b"/path");
    }

    #[test]
    fn the_authority_ends_where_new_url_ends_it() {
        let url = URL::parse(br"http://u:p@first.example:8080\x@second.example/path");
        assert_eq!((url.username, url.password), (&b"u"[..], &b"p"[..]));
        assert_eq!(
            (url.hostname, url.port),
            (&b"first.example"[..], &b"8080"[..])
        );

        let url = URL::parse(b"HTTPS://u:p@first.example:8443#@second.example/");
        assert_eq!((url.username, url.password), (&b"u"[..], &b"p"[..]));
        assert_eq!(
            (url.hostname, url.port),
            (&b"first.example"[..], &b"8443"[..])
        );

        // In a scheme that is not special, a `\` is part of the userinfo, as for `new URL()`.
        let url = URL::parse(br"socks5://u:p@first.example\x@second.example/");
        assert_eq!(
            (url.username, url.password),
            (&b"u"[..], &br"p@first.example\x"[..])
        );
        assert_eq!(url.hostname, b"second.example");
    }

    #[test]
    fn a_proxy_keeps_a_domain_login() {
        let proxy = URL::parse_single_reader(br"http://DOMAIN\user:pass@proxy.example:8080");
        assert_eq!(
            (proxy.username, proxy.password),
            (&br"DOMAIN\user"[..], &b"pass"[..])
        );
        assert_eq!(
            (proxy.hostname, proxy.port),
            (&b"proxy.example"[..], &b"8080"[..])
        );
        assert_eq!(
            &*proxy.href_without_userinfo(),
            b"http://proxy.example:8080"
        );
    }

    #[test]
    fn no_host_is_read_behind_a_second_scheme() {
        let url = URL::parse(b"http:first.example://second.example/");
        assert_eq!(url.protocol, b"http:first.example");
        assert_eq!(url.hostname, b"http");

        let url = URL::parse(b"blob:http://second.example/id");
        assert_eq!(url.protocol, b"blob:http");
        assert_eq!(url.hostname, b"blob");

        let url = URL::parse(b"1http://second.example/");
        assert_eq!(url.protocol, b"1http");
        assert_eq!(url.hostname, b"1http");

        let url = URL::parse(b"localhost:3000/api");
        assert_eq!(url.protocol, b"");
        assert_eq!((url.hostname, url.port), (&b"localhost"[..], &b"3000"[..]));
    }

    #[test]
    fn join_normalizes_the_path() {
        assert_eq!(
            join(b"_next/", b"/pages//index.js"),
            b"http://localhost:3000/_next/pages/index.js"
        );
        assert_eq!(join(b"", b"a/./b/../d"), b"http://localhost:3000/a/d");
        assert_eq!(join(b"", b""), b"http://localhost:3000/");
    }

    #[test]
    #[cfg(unix)]
    fn join_escapes_a_backslash_in_a_name() {
        assert_eq!(join(b"a\\", b"b\\c"), b"http://localhost:3000/a/b%5Cc");
    }

    #[test]
    fn join_longer_than_a_path_buffer() {
        let path = vec![b'a'; bun_paths::MAX_PATH_BYTES + 1];
        assert_eq!(join(b"dir/", &path), [ORIGIN, b"/dir/", &path].concat());
    }
}
