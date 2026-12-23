//! What to connect to, and what to ask it.

use core::fmt::{self, Display, Write as _};

use bun_collections::CaseInsensitiveAsciiStringArrayHashMap;
use bun_core::{EncodedSlice, String as BunString, StringView, strings};
use bun_http::Headers;
use bun_http::ssl_config::SSLConfig;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_url::whatwg::{Parsed, URL};
use bun_url::{HttpScheme, PercentEncoding};

use super::options::TlsOptions;

/// Thrown as a `SyntaxError`.
pub(super) enum Refusal {
    WrongProtocol(BunString),
    DuplicateProtocol(BunString),
    InvalidProxyUrl(BunString),
    UnsupportedProxyProtocol(BunString),
    InvalidUrl(BunString),
    WrongScheme(BunString),
    HasFragment(BunString),
    NoUnixSocketPath(BunString),
}

impl Display for Refusal {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::WrongProtocol(protocol) => write!(
                f,
                "Wrong protocol for WebSocket '{}'",
                escape_protocol(protocol)
            ),
            Self::DuplicateProtocol(protocol) => write!(
                f,
                "WebSocket protocols contain duplicates: '{}'",
                escape_protocol(protocol)
            ),
            Self::InvalidProxyUrl(url) => write!(f, "Invalid proxy URL: {}", Shortened(url)),
            Self::UnsupportedProxyProtocol(protocol) => write!(
                f,
                "Unsupported proxy protocol \"{protocol}\" (expected \"http\" or \"https\")"
            ),
            Self::InvalidUrl(url) => write!(f, "Invalid url for WebSocket {}", Shortened(url)),
            Self::WrongScheme(url) => {
                write!(f, "Wrong url scheme for WebSocket {}", Shortened(url))
            }
            Self::HasFragment(url) => write!(f, "URL has fragment component {}", Shortened(url)),
            Self::NoUnixSocketPath(url) => write!(
                f,
                "Invalid url for WebSocket {} (missing unix socket path)",
                Shortened(url)
            ),
        }
    }
}

const MAX_QUOTED: usize = 1024;

/// A URL in a message. A long one loses its middle.
pub(super) struct Shortened<'a>(pub &'a BunString);

impl Display for Shortened<'_> {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let length = self.0.length();
        if length <= MAX_QUOTED {
            return self.0.fmt(f);
        }
        let start = self.0.trunc(MAX_QUOTED / 2 - 1);
        let end = self.0.substring(length - (MAX_QUOTED / 2 - 2));
        write!(f, "{start}...{end}")
    }
}

fn escape_protocol(protocol: &BunString) -> String {
    let mut escaped = String::new();
    for unit in (0..protocol.length()).map(|index| protocol.char_at(index)) {
        if escaped.len() >= MAX_QUOTED {
            escaped.push_str("...");
            break;
        }
        match u8::try_from(unit) {
            Ok(b'\\') => escaped.push_str("\\\\"),
            Ok(printable @ 0x20..=0x7E) => escaped.push(char::from(printable)),
            _ => write!(escaped, "\\u{unit:04X}").expect("a String takes everything"),
        }
    }
    escaped
}

fn is_token(text: &BunString) -> bool {
    let mut units = (0..text.length()).map(|index| u8::try_from(text.char_at(index)));
    !text.is_empty() && units.all(|it| it.is_ok_and(bun_http_types::is_token_char))
}

fn validate_protocols(protocols: &[BunString]) -> Result<(), Refusal> {
    if let Some(wrong) = protocols.iter().find(|it| !is_token(it)) {
        return Err(Refusal::WrongProtocol(wrong.clone()));
    }
    let mut seen = CaseInsensitiveAsciiStringArrayHashMap::<()>::default();
    for protocol in protocols {
        if seen.insert(&protocol.to_utf8(), ()).is_some() {
            return Err(Refusal::DuplicateProtocol(protocol.clone()));
        }
    }
    Ok(())
}

pub(super) fn without_credentials(url: &URL) -> BunString {
    let href = url.href();
    if url.encoded_username().is_empty() && url.encoded_password().is_empty() {
        return href;
    }
    Parsed::from_string(&href).map_or(BunString::EMPTY, |mut url| {
        url.remove_credentials();
        url.href()
    })
}

/// The credentials are bytes, which need not be UTF-8.
fn basic_authorization(url: &URL) -> Option<Vec<u8>> {
    let (username, password) = (url.encoded_username(), url.encoded_password());
    if username.is_empty() && password.is_empty() {
        return None;
    }
    let username = PercentEncoding::decode_lenient_alloc(&username.to_utf8());
    let password = PercentEncoding::decode_lenient_alloc(&password.to_utf8());
    let mut authorization = b"Basic ".to_vec();
    bun_base64::encode_append(&mut authorization, &[username, password].join(&b':'));
    Some(authorization)
}

fn port_or_default(url: &URL, scheme: HttpScheme) -> u16 {
    u16::try_from(url.port()).unwrap_or_else(|_| scheme.default_port())
}

/// One byte for each code unit, as in `fetch()`.
pub(super) fn isomorphic_encode(text: &BunString) -> Vec<u8> {
    if !text.is_utf16() {
        return text.latin1().to_vec();
    }
    let units = text.utf16().iter();
    units.map(|&it| u8::try_from(it).unwrap_or(b'?')).collect()
}

pub(super) struct Proxy {
    pub host: Vec<u8>,
    pub port: u16,
    pub scheme: HttpScheme,
    pub authorization: Option<Vec<u8>>,
    pub headers: Headers,
    /// With it, the options of the target are for the target alone.
    pub tls: Option<TlsOptions>,
}

impl Proxy {
    pub(super) fn new(url: &BunString, tls: Option<TlsOptions>) -> Result<Self, Refusal> {
        let Some(url) = Parsed::from_string(url) else {
            return Err(Refusal::InvalidProxyUrl(url.clone()));
        };
        let protocol = url.protocol();
        let scheme = if protocol.eq_ascii(b"https") {
            HttpScheme::Https
        } else if protocol.eq_ascii(b"http") {
            HttpScheme::Http
        } else {
            let protocol = BunString::clone(&StringView::from_encoded(protocol));
            return Err(Refusal::UnsupportedProxyProtocol(protocol));
        };
        Ok(Self {
            host: url.host().to_owned_slice(),
            port: port_or_default(&url, scheme),
            scheme,
            authorization: basic_authorization(&url),
            headers: Headers::default(),
            tls,
        })
    }
}

/// The URL and the protocols, validated.
pub(super) struct Target {
    url: Parsed,
    /// Of the opening handshake.
    scheme: HttpScheme,
    resource: Vec<u8>,
    unix_socket_path: Option<Vec<u8>>,
    protocols: Vec<u8>,
}

impl Target {
    pub(super) fn new(
        url: &BunString,
        protocols: &[BunString],
        validates_protocols: bool,
    ) -> Result<Self, Refusal> {
        let Some(mut url) = Parsed::from_string(url) else {
            return Err(Refusal::InvalidUrl(url.clone()));
        };
        if url.protocol().eq_ascii(b"http") {
            url.set_protocol(EncodedSlice::latin1(b"ws"));
        } else if url.protocol().eq_ascii(b"https") {
            url.set_protocol(EncodedSlice::latin1(b"wss"));
        }
        let refuse = |refusal: fn(BunString) -> Refusal| Err(refusal(without_credentials(&url)));
        let (scheme, is_unix) = match &*url.protocol().to_utf8() {
            b"ws" => (HttpScheme::Http, false),
            b"wss" => (HttpScheme::Https, false),
            b"ws+unix" => (HttpScheme::Http, true),
            b"wss+unix" => (HttpScheme::Https, true),
            _ => return refuse(Refusal::WrongScheme),
        };
        if url.has_fragment_identifier() {
            return refuse(Refusal::HasFragment);
        }
        if validates_protocols {
            validate_protocols(protocols)?;
        }

        let path = url.pathname().to_utf8();
        // ws+unix:///path/to/socket[:/request/path][?query], as in the `ws` package
        let (unix_socket_path, path) = match strings::split_once_char(&path, b':') {
            _ if !is_unix => (None, &*path),
            Some((socket, path)) => (Some(socket.to_vec()), path),
            None => (Some(path.to_vec()), &b""[..]),
        };
        if unix_socket_path.as_ref().is_some_and(Vec::is_empty) {
            return refuse(Refusal::NoUnixSocketPath);
        }
        let slash: &[u8] = if path.starts_with(b"/") { b"" } else { b"/" };
        let query = url.query_with_leading_question_mark().to_utf8();
        let resource = [slash, path, &query].concat();

        let mut joined = Vec::new();
        for (index, protocol) in protocols.iter().enumerate() {
            joined.extend_from_slice(if index > 0 { b", " } else { b"" });
            joined.extend_from_slice(&protocol.to_utf8());
        }
        Ok(Self {
            scheme,
            resource,
            unix_socket_path,
            protocols: joined,
            url,
        })
    }
}

pub(super) struct Request {
    pub url_without_credentials: BunString,
    pub host: Vec<u8>,
    pub port: u16,
    pub scheme: HttpScheme,
    pub resource: Vec<u8>,
    pub unix_socket_path: Option<Vec<u8>>,
    pub protocols: Vec<u8>,
    pub headers: Headers,
    pub authorization: Option<Vec<u8>>,
    pub extensions: Option<Vec<u8>>,
    pub ssl_config: Option<Box<SSLConfig>>,
    pub rejects_unauthorized: bool,
    rejects_unauthorized_by_default: bool,
    pub proxy: Option<Proxy>,
}

impl Request {
    /// It has no headers and no proxy. The URL is handed back.
    pub(super) fn new(
        target: Target,
        tls: TlsOptions,
        extensions: Option<BunString>,
    ) -> (Self, Parsed) {
        let url = target.url;
        let mut host = url.host().to_owned_slice();
        if host.is_empty() && target.unix_socket_path.is_some() {
            host.extend_from_slice(b"localhost");
        }
        let by_default = VirtualMachine::get().get_tls_reject_unauthorized();
        let request = Self {
            url_without_credentials: without_credentials(&url),
            host,
            port: port_or_default(&url, target.scheme),
            scheme: target.scheme,
            resource: target.resource,
            unix_socket_path: target.unix_socket_path,
            protocols: target.protocols,
            headers: Headers::default(),
            authorization: basic_authorization(&url),
            extensions: extensions.map(|it| isomorphic_encode(&it)),
            ssl_config: tls.config,
            rejects_unauthorized: tls.rejects_unauthorized.unwrap_or(by_default),
            rejects_unauthorized_by_default: by_default,
            proxy: None,
        };
        (request, url)
    }

    /// `NO_PROXY` is for a proxy that script named too.
    pub(super) fn use_proxy(&mut self, proxy: Option<Proxy>) {
        let env = VirtualMachine::get().env_loader();
        self.proxy = proxy
            .filter(|_| self.unix_socket_path.is_none() && !env.is_no_proxy(&self.host, self.port));
    }

    pub(super) fn proxy_rejects_unauthorized(&self) -> bool {
        match self.proxy.as_ref().and_then(|it| it.tls.as_ref()) {
            Some(tls) => (tls.rejects_unauthorized).unwrap_or(self.rejects_unauthorized_by_default),
            None => self.rejects_unauthorized,
        }
    }
}
