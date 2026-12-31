//! HTTP client.

#![warn(unused_must_use)]
#![feature(arbitrary_self_types)]
#![feature(core_io_borrowed_buf)]
pub mod error;
pub use error::{CertError, Error, Result};

pub enum LinkedSignatures {}

#[path = "AsyncHTTP.rs"]
pub mod async_http;
#[path = "CertificateInfo.rs"]
pub mod certificate_info;
pub mod compress_body;
#[path = "Decompressor.rs"]
pub mod decompressor;
#[path = "H2Client.rs"]
pub mod h2_client;
#[path = "H3Client.rs"]
pub mod h3_client;
#[path = "HeaderBuilder.rs"]
pub mod header_builder;
#[path = "HeaderValueIterator.rs"]
pub mod header_value_iterator;
#[path = "Headers.rs"]
pub mod headers;
#[path = "HTTPCertError.rs"]
pub mod http_cert_error;
#[path = "HTTPContext.rs"]
pub mod http_context;
#[path = "HTTPRequestBody.rs"]
pub mod http_request_body;
#[path = "HTTPThread.rs"]
pub mod http_thread;
#[path = "InitError.rs"]
pub mod init_error;
#[path = "InternalState.rs"]
pub mod internal_state;
pub mod lookup;
#[path = "ProxyTunnel.rs"]
pub mod proxy_tunnel;
#[path = "RequestOwner.rs"]
mod request_owner;
#[path = "RequestTrace.rs"]
pub mod request_trace;
#[path = "SendFile.rs"]
pub mod send_file;
#[path = "session_cache.rs"]
pub mod session_cache;
#[path = "Signals.rs"]
pub mod signals;
#[path = "ThreadSafeStreamBuffer.rs"]
pub mod thread_safe_stream_buffer;
mod verbose;

// ── crate-root re-exports ──
pub use async_http::AsyncHTTP;
pub(crate) use async_http::InFlightRequest;
pub use certificate_info::CertificateInfo;
pub use decompressor::{Decompressor, UnfinishedStream};
pub use header_builder::HeaderBuilder;
pub use headers::Headers;
pub(crate) use http_cert_error::HTTPCertError;
pub use http_context::{HTTPContext, PeerVerification};
pub use http_request_body::HTTPRequestBody;
pub use http_thread::HttpThread as HTTPThread;
pub use http_thread::shutdown_for_exit;
pub use internal_state::InternalState;
pub use proxy_tunnel::ProxyTunnel;
pub use request_owner::{ReadyRequest, RequestOwner};
pub use send_file::SendFile;
pub use signals::Signals;
pub use thread_safe_stream_buffer::ThreadSafeStreamBuffer;
#[path = "ssl_config.rs"]
pub mod ssl_config;
pub use ssl_config::SSLConfig;
// SSLWrapper was MOVE_DOWN to bun_uws (tier 4); re-export here so
// `crate::ssl_wrapper::SSLWrapper` resolves for ProxyTunnel/HTTPContext.
pub use bun_uws::ssl_wrapper;

// ── naming aliases ──
// Submodules use the older name `NewHTTPContext`; alias all spellings to the
// canonical types so submodules resolve without churn.
pub use h2_client as h2;
pub use h3_client as h3;
pub use h3_client as H3;
pub type NewHTTPContext<const SSL: bool> = http_context::HTTPContext<SSL>;
pub type NewHttpContext<const SSL: bool> = http_context::HTTPContext<SSL>;
pub(crate) type HttpsContext = http_context::HTTPContext<true>;
pub type AsyncHttp<'a> = AsyncHTTP<'a>;
pub use bun_http_types::FetchRedirect::FetchRedirect;
pub use bun_http_types::Method::{Method, MethodRef};
pub use bun_http1::Response;

#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Default)]
pub enum HTTPVerboseLevel {
    #[default]
    None,
    Headers,
    Curl,
}

/// A request whose `checkServerIdentity` is its own closure neither takes nor
/// returns a pooled socket on its `https:` hops: a closure has no identity a
/// pool key could compare. An `http:` hop, where the closure cannot run, pools
/// as usual. Decided per hop in `begin_attempt()`, because `url` already names the
/// next hop by the time a redirect releases this hop's socket.
#[derive(Copy, Clone, PartialEq, Eq, Default)]
pub enum PoolBypass {
    #[default]
    Off,
    /// Asked for, and the hop in progress is `http:`.
    NotThisHop,
    /// Asked for, and the hop in progress is `https:`.
    ThisHop,
}

#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Default)]
pub enum Protocol {
    #[default]
    Http1_1,
    Http2,
    Http3,
}

/// Which redirects the request's credential headers survive.
#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Default)]
pub enum RedirectCredentialsPolicy {
    /// fetch(): https://fetch.spec.whatwg.org/#concept-http-redirect-fetch
    #[default]
    SameOrigin,
    /// `bun install`: also http -> https on the same hostname, from port 80 to port 443 or on one port.
    HttpsUpgrade,
}

pub use bun_http_types::Encoding::Encoding;
pub use header_value_iterator::{
    ConnectionPersistence, HeaderValueIterator, connection_persistence, fold_transfer_encoding,
    header_has_token, upgrade_header_is_not_h2,
};
pub use init_error::InitError;

/// Ownership transfers to the user once the headers phase completes.
pub struct HTTPResponseMetadata {
    response: Response,
    /// In `response.headers.buf`.
    url: StringPointer,
}

impl HTTPResponseMetadata {
    #[inline]
    pub fn status_code(&self) -> u32 {
        self.response.status_code
    }
    #[inline]
    pub fn status_text(&self) -> &[u8] {
        self.response.status_text()
    }
    pub fn url(&self) -> &[u8] {
        self.headers().as_str(self.url)
    }
    pub fn headers(&self) -> &Headers {
        &self.response.headers
    }
    #[inline]
    pub fn header(&self, name: &[u8]) -> Option<&[u8]> {
        self.headers().get(name)
    }
    #[inline]
    pub fn header_if_other_is_absent(&self, name: &[u8], other: &[u8]) -> Option<&[u8]> {
        self.header(name).filter(|_| self.header(other).is_none())
    }
}

pub use bun_http_types::{ETag, MimeType};

// ═══════════════════════════════════════════════════════════════════════
// Standalone items with no deps on HTTPClient/HTTPContext/ssl_*.
// ═══════════════════════════════════════════════════════════════════════

use bun_http_types::FetchRedirect::CommonAbortReason;
use bun_ptr::{RefPtr, Unique};
use core::ops::ControlFlow::{self, Break, Continue};
use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, AtomicUsize, Ordering};
use std::collections::TryReserveError;

#[repr(u8)]
#[derive(Copy, Clone, PartialEq, Eq, Default)]
enum HTTPUpgradeState {
    #[default]
    None = 0,
    Pending = 1,
    Upgraded = 2,
}

// was `packed struct(u32)` with mixed bool + 2-bit enum fields.
// Kept as a plain struct since it never crosses FFI; restore packing
// if the 32-byte vs 4-byte size difference shows up in profiling.
#[derive(Clone, Copy)]
pub struct Flags {
    pub(crate) disable_timeout: bool,
    /// No HTTP/1.1 keep-alive for the rest of the request. Only ever raised:
    /// `connect` and `on_connect` read it before `build_request` parses the
    /// headers.
    pub(crate) disable_keepalive: bool,
    /// Whether this request stays out of the keep-alive pool. See `PoolBypass`.
    pub(crate) pool_bypass: PoolBypass,
    pub(crate) disable_decompression: bool,
    pub unfinished_stream: UnfinishedStream,
    pub(crate) did_have_handshaking_error: bool,
    /// `PooledSocket::verification` of the socket this request took from the
    /// pool, so a weaker request re-pooling it doesn't downgrade the record.
    pub(crate) reused_socket_verification: PeerVerification,
    pub force_last_modified: bool,
    pub(crate) redirected: bool,
    pub(crate) proxy_tunneling: bool,
    pub reject_unauthorized: bool,
    pub(crate) is_preconnect_only: bool,
    pub is_streaming_request_body: bool,
    pub(crate) upgrade_state: HTTPUpgradeState,
    pub(crate) protocol: Protocol,
    pub forced_protocol: Option<Protocol>,
    pub(crate) h3_retried: bool,
    /// The request left its Alt-Svc alternative before it was written, so this hop stays on TCP.
    pub(crate) h3_alt_svc_failed: bool,
    pub redirect_credentials: RedirectCredentialsPolicy,
    /// While all connections are taken, this request lets the ones without the flag go first.
    pub yields_to_other_requests: bool,
    /// Dials only what the owner answers to a [`lookup::LookupRequest`].
    pub asks_owner_for_addresses: bool,
    /// A redirect to another origin stays on the unix socket.
    pub pins_unix_socket: bool,
    /// A redirect to another origin fails.
    pub pins_origin: bool,
}

impl Default for Flags {
    fn default() -> Self {
        Self {
            disable_timeout: false,
            disable_keepalive: false,
            pool_bypass: PoolBypass::Off,
            disable_decompression: false,
            unfinished_stream: UnfinishedStream::Reject,
            did_have_handshaking_error: false,
            reused_socket_verification: PeerVerification::None,
            force_last_modified: false,
            redirected: false,
            proxy_tunneling: false,
            reject_unauthorized: true,
            is_preconnect_only: false,
            is_streaming_request_body: false,
            upgrade_state: HTTPUpgradeState::None,
            protocol: Protocol::Http1_1,
            forced_protocol: None,
            h3_retried: false,
            h3_alt_svc_failed: false,
            redirect_credentials: RedirectCredentialsPolicy::SameOrigin,
            yields_to_other_requests: false,
            asks_owner_for_addresses: false,
            pins_unix_socket: false,
            pins_origin: false,
        }
    }
}

// ───────────────────────────── globals ─────────────────────────────

pub(crate) static ASYNC_HTTP_ID_MONOTONIC: AtomicU64 = AtomicU64::new(0);

/// Set once at startup from `--experimental-http2-fetch` (before the HTTP
/// thread spawns) and then only read on that thread.
pub static EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI: AtomicBool = AtomicBool::new(false);
/// Set once at startup from `--experimental-http3-fetch`. Same threading
/// rules as the http2 flag.
pub static EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI: AtomicBool = AtomicBool::new(false);

/// The static is exported to
/// C++ via `BUN_DEFAULT_MAX_HTTP_HEADER_SIZE`; `AtomicUsize` has the same
/// size/alignment as `usize` so the symbol layout is unchanged.
#[unsafe(export_name = "BUN_DEFAULT_MAX_HTTP_HEADER_SIZE")]
pub(crate) static MAX_HTTP_HEADER_SIZE: AtomicUsize = AtomicUsize::new(16 * 1024);

/// Safe accessor for `MAX_HTTP_HEADER_SIZE`.
#[inline]
pub fn max_http_header_size() -> usize {
    MAX_HTTP_HEADER_SIZE.load(Ordering::Relaxed)
}

/// Safe setter for `MAX_HTTP_HEADER_SIZE` (see [`max_http_header_size`]).
#[inline]
pub fn set_max_http_header_size(v: usize) {
    MAX_HTTP_HEADER_SIZE.store(v, Ordering::Relaxed);
}

/// `--insecure-http-parser`: the process-wide default for node:http's
/// `insecureHTTPParser` option. Set once during single-threaded CLI parsing;
/// read from JS when node:http builds its parser leniency flags.
static INSECURE_HTTP_PARSER: AtomicBool = AtomicBool::new(false);

/// Safe accessor for `INSECURE_HTTP_PARSER`.
#[inline]
pub fn insecure_http_parser() -> bool {
    INSECURE_HTTP_PARSER.load(Ordering::Relaxed)
}

/// Safe setter for `INSECURE_HTTP_PARSER` (see [`insecure_http_parser`]).
#[inline]
pub fn set_insecure_http_parser(v: bool) {
    INSECURE_HTTP_PARSER.store(v, Ordering::Relaxed);
}

/// Set once during single-threaded CLI parsing; read from the HTTP thread.
pub static OVERRIDDEN_DEFAULT_USER_AGENT: std::sync::OnceLock<&'static [u8]> =
    std::sync::OnceLock::new();

/// Idle timeout for HTTP client sockets, in seconds. The timer is armed in
/// `on_open` (so it covers the TLS handshake) and re-armed on writes and on
/// body-phase reads; response-header reads do not re-arm it, so it is an
/// absolute deadline for the header block to complete (undici `headersTimeout`
/// semantics). 0 disables the timer (matching `disable_timeout = true`).
/// Overridable via `BUN_CONFIG_HTTP_IDLE_TIMEOUT`. Default is 5 minutes.
pub(crate) static IDLE_TIMEOUT_SECONDS: AtomicU32 = AtomicU32::new(300);

/// Safe accessor for [`IDLE_TIMEOUT_SECONDS`].
#[inline]
pub(crate) fn idle_timeout_seconds() -> c_uint {
    IDLE_TIMEOUT_SECONDS.load(Ordering::Relaxed)
}

pub const END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY: &[u8] = b"0\r\n\r\n";

/// Stop reusing a connection this long before the origin's `Keep-Alive: timeout=N` runs out (undici's `keepAliveTimeoutThreshold`).
const KEEPALIVE_TIMEOUT_MARGIN_MS: u64 = 2000;

/// Returns `N` from a `Keep-Alive: timeout=N, max=M` header value (RFC 9112 appendix C.2.2).
fn parse_keepalive_timeout(value: &[u8]) -> Option<u32> {
    for param in HeaderValueIterator::init(value) {
        let Some((name, rest)) = strings::split_once_char(param, b'=') else {
            continue;
        };
        if !strings::eql_case_insensitive_ascii(name.trim_ascii_end(), b"timeout", true) {
            continue;
        }
        let rest = rest.trim_ascii_start();
        let digits = &rest[..rest.iter().take_while(|c| c.is_ascii_digit()).count()];
        if digits.is_empty() {
            return None;
        }
        return Some(digits.iter().fold(0u32, |n, c| {
            n.saturating_mul(10).saturating_add(u32::from(c - b'0'))
        }));
    }
    None
}

/// HTTP-thread-only scratch buffer for building NUL-terminated hostnames.
pub(crate) static TEMP_HOSTNAME: bun_core::RacyCell<[u8; 8192]> =
    bun_core::RacyCell::new([0; 8192]);

const MAX_TLS_RECORD_SIZE: usize = 16 * 1024;

/// REFUSED_STREAM or graceful GOAWAY past our id: the server promises it
/// did not process the request, so re-dispatch from the top. Only reached
/// for `.bytes` bodies (replayable).
pub(crate) const MAX_H2_RETRIES: u8 = 5;

const PREALLOCATE_MAX: usize = 1024 * 1024 * 256;

/// Per-chunk scratch buffers (`InternalState::decoded_body` on the HTTP thread
/// and `FetchTasklet::scheduled_response_buffer` on the JS thread) whose
/// capacity has grown past this are dropped after the chunk is consumed rather
/// than `clear()`ed-and-reused, so the per-connection high-water mark stays
/// bounded for long-lived streaming responses.
pub const DECODED_BODY_RETAIN_CAP: usize = 512 * 1024;

/// A chunk at least this long of a body that is read as it arrives is handed on with its allocation. Any other chunk is copied, and its buffer is used again.
pub const MIN_MOVED_BODY_LEN: usize = 16 * 1024;

/// Whether the experimental Alt-Svc-driven HTTP/3 upgrade is enabled at all
/// (CLI flag or env var). Used on its own to gate `H3.AltSvc.record` — a
/// response that arrived over a request shape h3 can't serve (proxy, sendfile,
/// pinned to h1) still carries an authoritative Alt-Svc for the origin.
pub(crate) fn h3_alt_svc_enabled() -> bool {
    if is_h3_removed() {
        return false;
    }
    // SAFETY: set once at startup before HTTP thread spawns; only read thereafter.
    let cli = EXPERIMENTAL_HTTP3_CLIENT_FROM_CLI.load(Ordering::Relaxed);
    cli || bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP3_CLIENT
        .get()
        .unwrap_or(false)
}

pub(crate) fn is_h3_removed() -> bool {
    bun_removable_features::is_removed(bun_removable_features::Feature::FetchHttp3)
}

/// What `handle_response_metadata` read from a response head.
#[derive(Copy, Clone, Eq, PartialEq)]
enum HeaderResult {
    HasBody,
    /// HEAD, 204, 304, `Content-Length: 0`: the head is the whole response.
    Finished,
    /// `url`, `method` and the headers are the next hop's already. The caller lets go of the request and follows.
    Redirect,
}

/// What a session does with a stream after [`HTTPClient::receive_from_stream`].
pub(crate) enum StreamProgress {
    /// The response goes on.
    Open,
    /// The last byte has arrived. Detach the stream, then call `deliver`.
    Complete,
    /// Detach the stream, then call `follow_redirect`.
    Redirect,
}

impl HTTPClient<'_> {
    /// Takes what an HTTP/2 or HTTP/3 stream received since the last call: the final response head (once), DATA, and the end of the stream.
    pub(crate) fn receive_from_stream(
        &mut self,
        head: Option<Response>,
        body: &[u8],
        ended: bool,
    ) -> crate::Result<StreamProgress> {
        let mut report = false;
        if let Some(mut response) = head {
            let result = self.handle_response_metadata(&mut response)?;
            if result == HeaderResult::Redirect {
                return Ok(StreamProgress::Redirect);
            }
            // The stream's frames delimit the body, so HTTP/1's chunked coding and persistence rules don't apply.
            self.state.transfer_encoding = Encoding::Identity;
            self.state.response_stage = ResponseStage::Body;
            self.state.flags.allow_keepalive = true;
            self.store_metadata(response);
            if result == HeaderResult::Finished {
                // HEAD, 204, 304: no body is expected, whatever Content-Length says.
                self.state.content_length = Some(0);
            }
            report = self.signals.get(signals::Field::HeaderProgress);
        }
        debug_assert!(self.state.response_stage == ResponseStage::Body);

        // RFC 9113 §8.1.1, RFC 9114 §4.1.2: DATA that doesn't add up to Content-Length is malformed.
        if self.state.content_length.is_some_and(|length| {
            let left = length.saturating_sub(self.state.total_body_received);
            body.len() > left || (ended && body.len() < left)
        }) {
            return Err(if self.flags.protocol == Protocol::Http3 {
                crate::Error::HTTP3ContentLengthMismatch
            } else {
                crate::Error::HTTP2ContentLengthMismatch
            });
        }
        if !body.is_empty() {
            self.state.flags.received_last_chunk = ended;
            report |= self.handle_response_body(body, false)?;
        } else if ended {
            self.end_body(TransportEnd::Clean)?;
        }
        if self.state.is_done() {
            return Ok(StreamProgress::Complete);
        }
        if report {
            self.send_partial_result();
        }
        Ok(StreamProgress::Open)
    }
}

#[derive(Default, Copy, Clone)]
pub enum BodySize {
    TotalReceived(usize),
    ContentLength(usize),
    #[default]
    Unknown,
}

#[derive(Default)]
pub struct HTTPClientResult<'a> {
    pub body: &'a [u8],
    /// In place of `body`, on the terminal (`!has_more`) callback and for a chunk that
    /// `MIN_MOVED_BODY_LEN` is about: `decoded_body.list` itself, which a consumer can
    /// `mem::take` instead of `extend_from_slice`ing the borrowed `body`.
    pub body_owned: Vec<u8>,
    pub has_more: bool,
    pub redirected: bool,
    pub can_stream: bool,
    /// Past HTTP/1.1 the JS side writes raw bytes into the streaming-body
    /// buffer instead of chunked-encoding them.
    pub protocol: Protocol,
    /// With `has_more`: only decoding is left. The connection or stream is gone, and so is the request's hold on its body.
    pub left_transport: bool,
    /// The `Content-Encoding` that the client takes off the body.
    pub decoded_from: Encoding,

    pub fail: Option<crate::Error>,
    /// Raw `getaddrinfo(3)` return code when `fail` is `DNSResolveFailed`;
    /// 0 otherwise. Lets the JS side report the resolver error (`ENOTFOUND`,
    /// ...) with `syscall`/`hostname` instead of a generic connect failure.
    pub dns_error: i32,
    /// Owned copy of the hostname the failed lookup was for (the proxy's
    /// when one is configured, else the post-redirect target). Owned so the
    /// JS side never dereferences the client's borrowed URL buffers, which
    /// are freed with the request.
    pub dns_hostname: Option<Box<[u8]>>,

    /// Owns the response metadata aka headers, url and status code
    pub metadata: Option<HTTPResponseMetadata>,

    /// For Http Client requests
    /// when Content-Length is provided this represents the whole size of the response body
    /// If chunked encoded this will represent the total received size (ignoring the chunk headers)
    /// If is not chunked encoded and Content-Length is not provided this will be unknown
    pub body_size: BodySize,
    /// A guess at how much follows `body`, if that is decompressed.
    pub likely_len_of_rest: Option<usize>,
    pub certificate_info: Option<CertificateInfo>,
    pub lookup_request: Option<Box<lookup::LookupRequest>>,
    /// `errno` of the failed `connect(2)` when `fail` is `ConnectionRefused`.
    pub connect_errno: Option<bun_errno::SystemErrno>,
    /// The proxy's reply to CONNECT when `fail` is `ProxyConnectFailed`. Kept
    /// apart from `metadata`, which is only ever the origin's response head.
    /// Boxed: it is large and rare, and every result is moved and dropped
    /// several times per request.
    pub proxy_connect_response: Option<Box<HTTPResponseMetadata>>,
}

/// Keep-alive pool partition of the fetch session a request belongs to.
/// Sockets are only shared between requests with the same `id`; 0 is the
/// default session. Zero limits mean "use the default".
#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub struct PoolOptions {
    pub id: u64,
    pub idle_timeout_ms: u32,
    pub max_idle_sockets: u16,
}

impl PoolOptions {
    pub(crate) fn idle_timeout_ms_or_default(self) -> u32 {
        match self.idle_timeout_ms {
            0 => 5 * 60 * 1000,
            ms => ms,
        }
    }
}

impl<'a> HTTPClientResult<'a> {
    pub fn abort_reason(&self) -> Option<CommonAbortReason> {
        if self.is_timeout() {
            return Some(CommonAbortReason::Timeout);
        }
        if self.is_abort() {
            return Some(CommonAbortReason::UserAbort);
        }
        None
    }

    pub fn is_success(&self) -> bool {
        self.fail.is_none()
    }

    /// Returns the response's status and headers, or the error that made the request fail.
    pub fn into_metadata(self) -> crate::Result<HTTPResponseMetadata> {
        if let Some(err) = self.fail {
            return Err(err);
        }
        // Having neither an error nor a response is reported as a closed connection, not a panic.
        self.metadata.ok_or(crate::Error::ConnectionClosed)
    }

    pub(crate) fn is_timeout(&self) -> bool {
        matches!(self.fail, Some(crate::Error::Timeout))
    }

    pub fn is_abort(&self) -> bool {
        matches!(
            self.fail,
            Some(crate::Error::Aborted | crate::Error::AbortedBeforeConnecting)
        )
    }

    /// Returns this callback's body bytes as a slice regardless of which
    /// field carries them.
    #[inline]
    pub fn body_bytes(&self) -> &[u8] {
        if self.body.is_empty() {
            self.body_owned.as_slice()
        } else {
            self.body
        }
    }

    /// Moves this callback's body bytes into `dest`. If they are `body_owned`
    /// and `dest` is empty, this is a `Vec` move; otherwise it appends.
    #[inline]
    pub fn body_into(&mut self, dest: &mut Vec<u8>) {
        bun_core::handle_oom(self.try_body_into(dest));
    }

    #[inline]
    pub fn try_body_into(&mut self, dest: &mut Vec<u8>) -> Result<(), TryReserveError> {
        let bytes = if !self.body.is_empty() {
            self.body
        } else if dest.is_empty() && !self.body_owned.is_empty() {
            core::mem::swap(dest, &mut self.body_owned);
            return Ok(());
        } else {
            &self.body_owned
        };
        dest.try_reserve(bytes.len())?;
        dest.extend_from_slice(bytes);
        Ok(())
    }

    /// Drops the borrowed `body` so the result can be stored past the callback.
    ///
    /// `body` is the only lifetime-carrying field; it borrows the HTTP
    /// thread's `decoded_body` scratch buffer, which is cleared immediately
    /// after the callback returns, so the stored form carries `body: &[]`.
    #[inline]
    pub fn without_borrowed_body(self) -> HTTPClientResult<'static> {
        HTTPClientResult { body: &[], ..self }
    }
}

/// Passed with the last result (`!has_more`). It can be scheduled again, without a body if it gave that up (`left_transport`).
pub type FinishedRequest = Box<AsyncHTTP<'static>>;

// ───────────────────────────── HTTPClient struct ─────────────────────────────
// The heavy `impl HTTPClient` (socket dispatch / state machine) remains
// gated below until the missing
// `bun_uws::NewSocketHandler` methods (`ext`/`timeout`/`raw_write`/`flush`/
// `shutdown`/…) land.

pub use bun_url::strip_ipv6_brackets;
use bun_url::{ParsedURL, URL};
use core::ptr::NonNull;
use std::borrow::Cow;

/// The proxy configuration captured at request creation so the
/// HTTP thread can re-resolve `HTTPClient::http_proxy` per redirect hop.
/// curl / Node's undici `EnvHttpProxyAgent` both re-run the no_proxy match
/// and the http/https proxy choice against each redirected URL.
pub struct ProxySettings<'a> {
    /// Owned: `http_proxy`, `https_proxy` and `no_proxy`, concatenated. Borrowed: the proxy of every hop.
    buf: Cow<'a, [u8]>,
    https_proxy_start: usize,
    no_proxy_start: usize,
}

impl<'a> ProxySettings<'a> {
    /// Returns `None` when neither proxy is set: no re-evaluation is needed.
    pub fn new(
        http_proxy: Option<&[u8]>,
        https_proxy: Option<&[u8]>,
        no_proxy: &[u8],
    ) -> Option<Self> {
        let http_proxy = http_proxy.unwrap_or(b"");
        let https_proxy = https_proxy.unwrap_or(b"");
        if http_proxy.is_empty() && https_proxy.is_empty() {
            return None;
        }
        Some(Self {
            buf: [http_proxy, https_proxy, no_proxy].concat().into(),
            https_proxy_start: http_proxy.len(),
            no_proxy_start: http_proxy.len() + https_proxy.len(),
        })
    }

    /// Uses the proxy `href` for every hop.
    pub fn fixed(href: &'a [u8]) -> Option<Self> {
        (!href.is_empty()).then_some(Self {
            buf: href.into(),
            https_proxy_start: 0,
            no_proxy_start: 0,
        })
    }

    /// Capture `http_proxy` / `https_proxy` / `all_proxy` / `no_proxy` from the process env.
    pub fn from_env(env: &bun_dotenv::Loader) -> Option<Self> {
        let [http, https] = env.proxy_env_for_both_schemes();
        if http.is_none() && https.is_none() {
            return None;
        }
        Self::new(http, https, env.no_proxy_list())
    }

    /// Build from an explicit `proxy` option. The same proxy is used for both
    /// schemes. `NO_PROXY` is consulted per hop unless `respect_no_proxy` is false.
    pub fn from_explicit(
        proxy_href: &[u8],
        env: &bun_dotenv::Loader,
        respect_no_proxy: bool,
    ) -> Option<Self> {
        let no_proxy: &[u8] = if respect_no_proxy {
            env.no_proxy_list()
        } else {
            b""
        };
        Self::new(Some(proxy_href), Some(proxy_href), no_proxy)
    }

    /// Whether a hop to `url` goes through a proxy.
    pub fn applies_to(&self, url: &URL<'_>) -> bool {
        let (proxies, no_proxy) = self.buf.split_at(self.no_proxy_start);
        proxies.is_empty()
            || !select_proxy(proxies, self.https_proxy_start, no_proxy, url).is_empty()
    }
}

/// Where in `proxies` the one for `url` is. Empty for none.
fn select_proxy(
    proxies: &[u8],
    https_proxy_start: usize,
    no_proxy: &[u8],
    url: &URL<'_>,
) -> core::ops::Range<usize> {
    let href = if url.is_http() {
        0..https_proxy_start
    } else {
        https_proxy_start..proxies.len()
    };
    if !href.is_empty()
        && bun_dotenv::no_proxy::matches(no_proxy, url.hostname, url.get_port_auto())
    {
        return 0..0;
    }
    href
}

pub(crate) struct Proxy<'a> {
    /// The current hop's proxy; an empty `href` means none. `buf` is the owned `ProxySettings::buf`, or empty.
    current: ParsedURL<'a>,
    https_proxy_start: usize,
    no_proxy_start: usize,
}

impl<'a> Proxy<'a> {
    pub(crate) fn new(settings: ProxySettings<'a>) -> Self {
        Self {
            current: match settings.buf {
                Cow::Borrowed(href) => URL::parse_single_reader(href).into(),
                Cow::Owned(buf) => ParsedURL::unparsed(buf),
            },
            https_proxy_start: settings.https_proxy_start,
            no_proxy_start: settings.no_proxy_start,
        }
    }

    /// Selects the proxy for `url`. Returns whether it changed.
    fn resolve(&mut self, url: &URL<'_>) -> bool {
        let (proxies, no_proxy) = self.current.buf().split_at(self.no_proxy_start);
        if proxies.is_empty() {
            return false;
        }
        let href = select_proxy(proxies, self.https_proxy_start, no_proxy, url);
        if proxies[href.clone()] == *self.current.get().href {
            return false;
        }
        self.current
            .parse_with(|buf| URL::parse_single_reader(&buf[href]));
        true
    }
}

/// How to verify one TLS peer, and what to show it.
#[derive(Clone)]
pub struct PeerTls {
    pub props: Option<ssl_config::SharedPtr>,
    pub reject_unauthorized: bool,
}

/// Takes the place of `tls_props` and `reject_unauthorized` on a hop that goes through a proxy.
pub struct ProxiedTls {
    pub proxy: PeerTls,
    pub target: PeerTls,
}

/// The two ends that a hop can shake hands with. They are the same one without a proxy.
#[derive(Clone, Copy)]
pub(crate) enum Peer {
    Socket,
    Target,
}

/// What owns a started request between two events. `HTTPThread` routes other threads' messages by it.
pub(crate) enum Carrier {
    /// In `HttpThread::held`: the response has arrived, and its body waits for the consumer or the next decode pass. Or a redirect waits for the headers of its hop, or a dial for its addresses.
    None,
    /// HTTP/1.1, from the dial on. Also the first request of an HTTP/2 connection until ALPN answers.
    Tcp(bun_uws::SocketCell<false>),
    Tls(bun_uws::SocketCell<true>),
    /// In the `waiters` of a `PendingConnect` of this context, until another request's handshake tells whether the origin speaks HTTP/2.
    H2Connect(*mut HttpsContext),
    /// In the session's `pending_attach`.
    H2Parked(NonNull<h2::ClientSession>),
    H2(NonNull<h2::stream::Stream>),
    H3(NonNull<h3::stream::Stream>),
}

// TODO: reduce the size of this struct
// Many of these fields can be moved to a packed struct and use less space
//
// Lifetime `'a` ties every borrowed input — URLs, `header_buf`, `unix_socket_path`, `progress`, and the
// `HTTPRequestBody::Bytes` payload — to the caller's storage. The original port erased these to `'static`
// and lifetime-erased at every call site; threading the lifetime removes that hazard.
pub struct HTTPClient<'a> {
    pub(crate) owner: Unique<dyn RequestOwner>,
    pub async_http_id: u64,
    /// Counted in `ACTIVE_REQUESTS_COUNT`.
    pub(crate) holds_slot: bool,
    pub(crate) method: MethodRef,
    pub(crate) header_entries: headers::EntryList,
    pub(crate) header_buf: Cow<'a, [u8]>,
    pub(crate) url: ParsedURL<'a>,
    /// The URL that a redirect has replaced, until `follow_redirect`, which runs after the socket's release.
    pub(crate) prev_url: Option<ParsedURL<'a>>,
    // allocator param dropped — global mimalloc
    pub verbose: HTTPVerboseLevel,
    pub remaining_redirect_count: i8,
    pub(crate) allow_retry: bool,
    /// Transparent re-dispatch count for REFUSED_STREAM / graceful-GOAWAY,
    /// where the server promises the request was not processed. Capped by
    /// `MAX_H2_RETRIES`.
    pub(crate) h2_retries: u8,
    pub(crate) redirect_type: FetchRedirect,
    /// Exclusive: the HTTP thread updates it.
    pub progress: Option<&'a mut bun_core::Progress::Progress>,

    pub flags: Flags,
    /// Delivers the body in chunks even without `Signals::WithBackpressure`.
    pub is_streaming_response_body: bool,

    /// Per-request override of the global [`IDLE_TIMEOUT_SECONDS`], set from
    /// `fetch(url, { timeout: <ms> })`. `None` = use the global default.
    pub(crate) idle_timeout_seconds: Option<c_uint>,

    pub(crate) state: InternalState<'a>,
    pub(crate) tls_props: Option<ssl_config::SharedPtr>,
    pub(crate) proxied_tls: Option<Box<ProxiedTls>>,
    /// The custom SSL context used for this request (None = default context).
    /// Set by HTTPThread.connect() when using custom TLS configs.
    pub(crate) custom_ssl_ctx: Option<RefPtr<HttpsContext>>,

    /// Some HTTP servers (such as npm) report Last-Modified times but ignore If-Modified-Since.
    /// This is a workaround for that.
    pub if_modified_since: StringPointer,

    /// The current hop's proxy, and the settings that reselect it per redirect.
    pub(crate) proxy: Option<Proxy<'a>>,
    pub(crate) proxy_headers: Option<Headers>,
    pub(crate) proxy_authorization: Option<Vec<u8>>,
    /// Set while this request is tunneling through an HTTP proxy (CONNECT);
    /// moved to the keep-alive pool with the socket.
    pub(crate) proxy_tunnel: Option<Box<ProxyTunnel>>,
    pub(crate) carrier: Carrier,
    /// Set while this request is the leader of a fresh TLS connect that other
    /// h2-capable requests have coalesced onto. Resolved (and freed) once ALPN
    /// is known or the connect fails. Backref into the owning
    /// `HTTPContext.pending_h2_connects` Vec — not an owned Box.
    pub(crate) pending_h2: Option<NonNull<h2::PendingConnect>>,
    pub(crate) signals: Signals<'a>,
    pub(crate) unix_socket_path: &'a [u8],
    /// `fetch({ compress })` — when set, the body is compressed lazily at
    /// write time (h1: `send_initial_request_payload`; h2/h3: at attach) so
    /// the output can borrow `CompressorState::shared_buffer`. Persists across
    /// redirects/retries so each hop re-compresses from the original
    /// `state.original_request_body`.
    pub(crate) compress: Option<compress_body::CompressOption>,
    /// Backing storage for the compressed body when it must outlive a single
    /// synchronous write (output > shared buffer, partial h1 write, or h2/h3
    /// frame encoding). Empty in the common one-write h1 case.
    pub(crate) compressed_request_body: Vec<u8>,
    /// Compressed length for `Content-Length`; 0 when `compress` is None or
    /// the body hasn't been compressed yet.
    pub(crate) compressed_body_len: usize,
    pub(crate) pool: PoolOptions,
    pub(crate) tracing: Option<Box<request_trace::Tracing>>,
}

/// What the owner does with a request that has left its socket.
#[derive(Clone, Copy)]
pub(crate) enum NextStep {
    Finish,
    /// All of the response has arrived, and the socket is closed.
    Deliver,
    /// All of the response has arrived: pool or close the socket, then deliver.
    ReleaseSocket,
    /// For a retry.
    Connect,
    FollowRedirect,
    /// The socket now belongs to an HTTP/2 session.
    AttachH2,
}

// ── HTTP-thread globals (single-threaded; initialized by HTTPThread::on_start) ──
// `MaybeUninit` (not `Option`) so the static const-evals to all-zero bytes and
// lands in `.bss`. `Option<HTTPThread>::None` has a non-zero niche value, which
// forced the entire ~27 KB struct into `.data` and thus into startup RSS for
// every process.
//
// `ThreadCell` (not `RacyCell`) to encode "HTTP-thread-only after init" in the
// type. `claim()` is invoked from `HTTPThread::on_start`.
pub(crate) static HTTP_THREAD: bun_core::ThreadCell<core::mem::MaybeUninit<HTTPThread>> =
    bun_core::ThreadCell::new(core::mem::MaybeUninit::uninit());
static HTTP_THREAD_INIT: core::sync::atomic::AtomicBool =
    core::sync::atomic::AtomicBool::new(false);

#[inline]
pub(crate) fn http_thread() -> &'static mut HTTPThread {
    // Release-mode guard, not `debug_assert!`: `HTTPThread` contains
    // niche-bearing fields (`Box`, `Vec`, `NonNull`, `Option<Arc>` …), so
    // `assume_init_mut()` on the uninitialized static is *immediate* UB — a
    // `debug_assert!` leaves release builds unguarded. The `Acquire` load
    // pairs with `init_once`'s `Release` store on `HTTP_THREAD_INIT`.
    assert!(
        HTTP_THREAD_INIT.load(core::sync::atomic::Ordering::Acquire),
        "http_thread() called before HTTPThread::init()"
    );
    // SAFETY: `HTTP_THREAD_INIT == true` (checked above) is set only after
    // `HTTP_THREAD.write(..)` in `init_once`, so the `MaybeUninit` is fully
    // written. Thread-affinity is documented (HTTP-thread-only after
    // `on_start`); the `ThreadCell` owner assert covers debug.
    unsafe { (*HTTP_THREAD.get()).assume_init_mut() }
}

// ═══════════════════════════════════════════════════════════════════════
// Prelude: imports, constants, helper fns, and bridge impls the
// `impl HTTPClient` state machine needs. Kept separate from the head/tail
// blocks so the state machine compiles standalone.
// ═══════════════════════════════════════════════════════════════════════

use core::ffi::c_uint;
use core::mem::ManuallyDrop;

use bstr::BStr;
use bun_boringssl as boringssl;
use bun_core::fmt::{EscapeControlChars, ItoaBuf, escape_control_chars, itoa};
use bun_core::{BoundedArray, FeatureFlags, Global, Output};
use bun_core::{StringView, strings};
use bun_http_types::ETag::{Header, StringPointer};
use bun_http1::HeadOptions;
use bun_uws as uws;
// the std Wyhash algorithm, not Wyhash11.
use bun_wyhash::Wyhash;

use crate::http_context::HTTPSocket as HttpSocket;
use crate::http_request_body::StreamFraming;
use crate::internal_state::{RequestStage, ResponseStage, TransportEnd, WaitingFor};
use crate::proxy_tunnel::TunnelClosed;
use crate::ssl_wrapper::SSLWrapper;
use crate::verbose::{CurlFormatter, HeaderFormatter, ResponseFormatter, trace_line_prefix};

bun_core::declare_scope!(fetch, visible);

/// Generic `HttpContext<const SSL>` alias — `crate::HttpsContext` (above) is
/// the concrete-SSL alias; the state machine needs a const-generic spelling
/// for `get_ssl_ctx<IS_SSL>()`.
pub(crate) type GenHttpContext<const SSL: bool> = http_context::HTTPContext<SSL>;

/// Scheme, host and effective port; `URL::origin` would also compare userinfo.
fn is_same_origin_url(a: &URL<'_>, b: &URL<'_>) -> bool {
    strings::eql_case_insensitive_ascii(a.display_protocol(), b.display_protocol(), true)
        && strings::eql_case_insensitive_ascii(a.hostname, b.hostname, true)
        && a.get_port_auto() == b.get_port_auto()
}

/// RFC 9110 §9.3.6: any 2xx response to CONNECT switches to tunnel mode.
#[inline]
pub fn is_successful_connect_status(status_code: u32) -> bool {
    (200..300).contains(&status_code)
}

// ── header constants ────────────────────────────────────────────────────
const HOST_HEADER_NAME: &[u8] = b"Host";
const CONTENT_LENGTH_HEADER_NAME: &[u8] = b"Content-Length";
const CHUNKED_ENCODED_HEADER: Header = Header::new(b"Transfer-Encoding", b"chunked");
const CONNECTION_HEADER: Header = Header::new(b"Connection", b"keep-alive");
const ACCEPT_HEADER: Header = Header::new(b"Accept", b"*/*");

const ACCEPT_ENCODING_NO_COMPRESSION: &[u8] = b"identity";
const ACCEPT_ENCODING_COMPRESSION: &[u8] = b"gzip, deflate, br, zstd";
const ACCEPT_ENCODING_HEADER_COMPRESSION: Header =
    Header::new(b"Accept-Encoding", ACCEPT_ENCODING_COMPRESSION);
const ACCEPT_ENCODING_HEADER_NO_COMPRESSION: Header =
    Header::new(b"Accept-Encoding", ACCEPT_ENCODING_NO_COMPRESSION);

const ACCEPT_ENCODING_HEADER_WITHOUT_BROTLI: Header =
    Header::new(b"Accept-Encoding", b"gzip, deflate, zstd");

fn accept_encoding_header() -> Header<'static> {
    if FeatureFlags::DISABLE_COMPRESSION_IN_HTTP_CLIENT {
        ACCEPT_ENCODING_HEADER_NO_COMPRESSION
    } else if bun_removable_features::is_removed(bun_removable_features::Feature::BrotliDecoder) {
        ACCEPT_ENCODING_HEADER_WITHOUT_BROTLI
    } else {
        ACCEPT_ENCODING_HEADER_COMPRESSION
    }
}

fn get_user_agent_header() -> Header<'static> {
    let ua = OVERRIDDEN_DEFAULT_USER_AGENT.get().copied().unwrap_or(b"");
    Header::new(
        b"User-Agent",
        if !ua.is_empty() {
            ua
        } else {
            Global::user_agent.as_bytes()
        },
    )
}

/// The headers that the client itself acts on.
#[derive(Copy, Clone)]
enum KnownHeader {
    Accept,
    AcceptEncoding,
    AltSvc,
    Connection,
    ContentEncoding,
    ContentLength,
    Host,
    IfModifiedSince,
    KeepAlive,
    LastModified,
    Location,
    TransferEncoding,
    UserAgent,
}

bun_core::comptime_string_map! {
    /// Keys are lowercase: looked up via `get_ascii_case_insensitive`.
    static KNOWN_HEADERS: KnownHeader = {
        b"accept" => KnownHeader::Accept,
        b"accept-encoding" => KnownHeader::AcceptEncoding,
        b"alt-svc" => KnownHeader::AltSvc,
        b"connection" => KnownHeader::Connection,
        b"content-encoding" => KnownHeader::ContentEncoding,
        b"content-length" => KnownHeader::ContentLength,
        b"host" => KnownHeader::Host,
        b"if-modified-since" => KnownHeader::IfModifiedSince,
        b"keep-alive" => KnownHeader::KeepAlive,
        b"last-modified" => KnownHeader::LastModified,
        b"location" => KnownHeader::Location,
        b"transfer-encoding" => KnownHeader::TransferEncoding,
        b"user-agent" => KnownHeader::UserAgent,
    };
}

bun_core::comptime_string_map! {
    /// Request-body-header names
    /// (https://fetch.spec.whatwg.org/#request-body-header-name).
    /// Keys are lowercase: looked up via `get_ascii_case_insensitive`.
    static REQUEST_BODY_HEADERS: () = {
        b"content-encoding" => (),
        b"content-language" => (),
        b"content-location" => (),
        b"content-type" => (),
    };
}

bun_core::comptime_string_map! {
    /// Headers deleted from the request on a cross-origin redirect.
    /// `host` is included because a user-supplied Host header names the
    /// previous origin; keeping it would also suppress the default Host
    /// header derived from the new URL.
    /// Keys are lowercase: looked up via `get_ascii_case_insensitive`.
    static CROSS_ORIGIN_STRIPPED_REQUEST_HEADERS: () = {
        b"authorization" => (),
        b"proxy-authorization" => (),
        b"cookie" => (),
        b"host" => (),
    };
}

#[derive(Copy, Clone)]
struct RedirectHop {
    same_origin: bool,
    /// http -> https on one hostname, from port 80 to port 443 or on one port.
    https_upgrade: bool,
}

impl RedirectHop {
    fn between(from: &URL<'_>, to: &URL<'_>) -> Self {
        let (from_port, to_port) = (from.get_port_auto(), to.get_port_auto());
        Self {
            same_origin: is_same_origin_url(from, to),
            https_upgrade: from.is_http()
                && to.is_https()
                && strings::eql_case_insensitive_ascii(from.hostname, to.hostname, true)
                && (from_port == to_port || (from_port == 80 && to_port == 443)),
        }
    }
}

pub(crate) struct Request<'a> {
    pub(crate) method: &'a [u8],
    pub(crate) path: &'a [u8],
    pub(crate) headers: &'a [Header<'a>],
}

const INLINE_REQUEST_HEADERS: usize = 256;

/// What a [`Request`] borrows besides the client's own strings.
#[derive(Default)]
pub(crate) struct RequestBuffer<'a> {
    content_length: ItoaBuf,
    /// Without drop glue, `inline` can borrow `content_length`.
    inline: ManuallyDrop<BoundedArray<Header<'a>, INLINE_REQUEST_HEADERS>>,
    /// Holds the headers when `inline` is too small for them.
    overflow: Vec<Header<'a>>,
}

/// Accessors for the HTTP-thread-only `RacyCell` scratch buffers.
///
/// INVARIANT: every caller is on the dedicated HTTP thread (the only thread
/// that runs `HTTPClient` methods after `on_start`), and each buffer is fully
/// overwritten before being read, so a fresh `&mut` here is the sole live
/// borrow. Centralised so the SAFETY argument lives in one place instead of
/// being repeated at every `&mut *X.get()` call site.
mod scratch {
    use super::*;
    #[inline]
    pub(crate) fn temp_hostname() -> &'static mut [u8; 8192] {
        // SAFETY: see module-level INVARIANT.
        unsafe { &mut *TEMP_HOSTNAME.get() }
    }
}
pub(crate) use scratch::temp_hostname;

pub use bun_boringssl::{AlpnOffer, configure_http_client_with_alpn};

// ── EntryList column accessors ──────────────────────────────────────────
use bun_http_types::ETag::HeaderEntryColumns;

/// Returns the hostname to use for TLS SNI and certificate verification.
/// Priority: tls_props.server_name > client.url.hostname. The Host request
/// header is an HTTP field only and never selects the TLS peer identity.
pub(crate) fn get_tls_hostname<'c>(client: &'c HTTPClient<'_>, allow_proxy_url: bool) -> &'c [u8] {
    let (props, hostname) = match client.http_proxy().filter(|_| allow_proxy_url) {
        // The `server_name` of options that the target shares is the target's.
        Some(proxy) => (
            (client.proxied_tls.as_ref()).and_then(|tls| tls.proxy.props.as_ref()),
            proxy.hostname,
        ),
        None => (client.tls_props_of(Peer::Target), client.url.get().hostname),
    };
    // Prefer the explicit TLS server_name (e.g. from Node.js servername option)
    let server_name = props
        .and_then(|props| props.get().server_name_bytes())
        .filter(|server_name| !server_name.is_empty());
    strip_ipv6_brackets(server_name.unwrap_or(hostname))
}

// ── support types ───────────────────────────────────────────────────────
#[derive(Clone, Copy)]
enum PendingH2Resolution<'a> {
    /// ALPN selected h2; waiters attach onto this session.
    H2(&'a RefPtr<h2::ClientSession>),
    /// Handshake completed and ALPN selected http/1.1. Waiters can be pinned
    /// to h1 (and h2-pinned waiters failed) since the server has spoken.
    H1,
    /// Leader's connect/handshake failed or was aborted before ALPN. Nothing
    /// has been learned about the server's protocol support, so waiters must
    /// retry without protocol pinning.
    LeaderFailed,
}

struct InitialRequestPayloadResult {
    has_sent_headers: bool,
    has_sent_body: bool,
    try_sending_more_data: bool,
}

// ── request/response writers ────────────────────────────────────────────
/// Emit `Proxy-Authorization` (auto-generated from URL credentials, unless the
/// user supplied one via `proxy_headers`) followed by all custom
/// `proxy_headers`. Shared by `write_connect_request` and `write_proxy_request` —
/// the precedence rule (user-provided header wins over URL-derived credentials)
/// is identical for both CONNECT tunnels and absolute-form forward requests.
fn write_proxy_auth_and_headers(
    writer: &mut Vec<u8>,
    proxy_authorization: Option<&[u8]>,
    proxy_headers: Option<&Headers>,
) {
    // Only write auto-generated proxy_authorization if user didn't provide one
    if let Some(auth) = proxy_authorization {
        if !proxy_headers.is_some_and(|hdrs| hdrs.get(b"proxy-authorization").is_some()) {
            writer.extend_from_slice(b"Proxy-Authorization: ");
            writer.extend_from_slice(auth);
            writer.extend_from_slice(b"\r\n");
        }
    }

    // Write custom proxy headers
    if let Some(hdrs) = proxy_headers {
        let names = hdrs.entries.items_name();
        let values = hdrs.entries.items_value();
        for (idx, name_ptr) in names.iter().enumerate() {
            writer.extend_from_slice(hdrs.as_str(*name_ptr));
            writer.extend_from_slice(b": ");
            writer.extend_from_slice(hdrs.as_str(values[idx]));
            writer.extend_from_slice(b"\r\n");
        }
    }
}

fn write_proxy_connect(writer: &mut Vec<u8>, client: &HTTPClient) {
    let url = client.url.get();
    let port: &[u8] = if url.get_port().is_some() {
        url.port
    } else if url.is_https() {
        b"443"
    } else {
        b"80"
    };
    write_connect_request(
        writer,
        url.hostname,
        port,
        client.proxy_authorization.as_deref(),
        client.proxy_headers.as_ref(),
    );
}

/// Writes the proxy CONNECT request. Shared by `fetch` and the WebSocket client.
/// A `Host` or `Proxy-Connection` in `proxy_headers` overrides the default.
pub fn write_connect_request(
    writer: &mut Vec<u8>,
    hostname: &[u8],
    port: &[u8],
    proxy_authorization: Option<&[u8]>,
    proxy_headers: Option<&Headers>,
) {
    let user_provided = |name: &[u8]| proxy_headers.is_some_and(|hdrs| hdrs.get(name).is_some());

    writer.extend_from_slice(b"CONNECT ");
    writer.extend_from_slice(hostname);
    writer.extend_from_slice(b":");
    writer.extend_from_slice(port);
    writer.extend_from_slice(b" HTTP/1.1\r\n");

    if !user_provided(b"host") {
        writer.extend_from_slice(b"Host: ");
        writer.extend_from_slice(hostname);
        writer.extend_from_slice(b":");
        writer.extend_from_slice(port);
        writer.extend_from_slice(b"\r\n");
    }

    if !user_provided(b"proxy-connection") {
        writer.extend_from_slice(b"Proxy-Connection: Keep-Alive\r\n");
    }

    write_proxy_auth_and_headers(writer, proxy_authorization, proxy_headers);

    writer.extend_from_slice(b"\r\n");
}

fn write_proxy_request(writer: &mut Vec<u8>, request: &Request<'_>, client: &HTTPClient) {
    let url = client.url.get();
    writer.extend_from_slice(request.method);
    // will always be http:// here, https:// needs CONNECT tunnel
    writer.extend_from_slice(b" http://");
    writer.extend_from_slice(url.hostname);
    // Only include the port in the absolute-form request URI when the
    // original URL had an explicit port. RFC 7230 §5.3.2 treats the default
    // port as redundant, and writing `:80`/`:443` here breaks proxies that
    // do strict Host/authority matching (e.g. Charles, mitmproxy). Matches
    // curl and Node.js `http.request` behavior.
    if url.get_port().is_some() {
        writer.extend_from_slice(b":");
        writer.extend_from_slice(url.port);
    }
    writer.extend_from_slice(request.path);
    writer.extend_from_slice(b" HTTP/1.1\r\nProxy-Connection: Keep-Alive\r\n");

    write_proxy_auth_and_headers(
        writer,
        client.proxy_authorization.as_deref(),
        client.proxy_headers.as_ref(),
    );

    for header in request.headers {
        writer.extend_from_slice(header.name());
        writer.extend_from_slice(b": ");
        writer.extend_from_slice(header.value());
        writer.extend_from_slice(b"\r\n");
    }

    writer.extend_from_slice(b"\r\n");
}

fn write_request(writer: &mut Vec<u8>, request: &Request<'_>) {
    writer.extend_from_slice(request.method);
    writer.extend_from_slice(b" ");
    writer.extend_from_slice(request.path);
    writer.extend_from_slice(b" HTTP/1.1\r\n");

    for header in request.headers {
        writer.extend_from_slice(header.name());
        writer.extend_from_slice(b": ");
        writer.extend_from_slice(header.value());
        writer.extend_from_slice(b"\r\n");
    }

    writer.extend_from_slice(b"\r\n");
}

#[cold]
pub(crate) fn print_request(
    protocol: Protocol,
    request: &Request<'_>,
    url: &[u8],
    ignore_insecure: bool,
    body: &[u8],
    curl: bool,
) {
    if curl {
        let command = CurlFormatter {
            request,
            url,
            ignore_insecure,
            body,
        };
        bun_core::pretty_errorln!("{}", command);
    }

    let ver: &str = match protocol {
        Protocol::Http1_1 => "HTTP/1.1",
        Protocol::Http2 => "HTTP/2",
        Protocol::Http3 => "HTTP/3",
    };
    // `\\>` is a literal `>`. The pretty formatter drops a bare one as the end of a tag.
    let prefix = trace_line_prefix();
    bun_core::pretty_errorln!(
        "{}\\> {} {} {}",
        prefix,
        ver,
        BStr::new(request.method),
        EscapeControlChars(bun_core::fmt::redacted_npm_url(url)),
    );
    for header in request.headers {
        let name = header.name();
        if strings::eql_case_insensitive_ascii(name, b"authorization", true)
            || strings::eql_case_insensitive_ascii(name, b"proxy-authorization", true)
        {
            let value = header.value();
            let scheme_len = strings::index_of_char_usize(value, b' ').map_or(0, |i| i + 1);
            bun_core::pretty_errorln!(
                "{}\\> <r><cyan>{}<r><d>: <r>{}<d>[redacted]<r>",
                prefix,
                escape_control_chars(name),
                escape_control_chars(&value[..scheme_len]),
            );
        } else {
            bun_core::pretty_errorln!("{}\\> {}", prefix, HeaderFormatter(*header));
        }
    }
    Output::flush();
}

#[cold]
fn print_response(response: &Response) {
    bun_core::pretty_errorln!("{}", ResponseFormatter(response));
    Output::flush();
}

/// After a send over a plain socket failed for good. What the peer answers is still delivered.
fn stop_sending<const IS_SSL: bool>(socket: HttpSocket<IS_SSL>, send_error: i32) {
    if cfg!(unix) && send_error == bun_errno::SystemErrno::EPIPE as i32 {
        // The peer may only have shut its read side down. If it is gone, the reads say so.
        socket.shutdown();
    } else {
        // The loop closes a paused socket over what it hasn't read.
        let _ = socket.resume_stream();
        socket.reject_send(send_error);
    }
}

/// Write data to the socket (Just a error wrapper to easly handle amount written and error handling)
fn write_to_socket<const IS_SSL: bool>(
    socket: HttpSocket<IS_SSL>,
    data: &[u8],
) -> crate::Result<usize> {
    let mut remaining = data;
    let mut total_written: usize = 0;
    while !remaining.is_empty() {
        let (amount, send_error) = socket.write_check_error(remaining);
        // The TLS layer has done this itself.
        if send_error != 0 && !IS_SSL {
            stop_sending(socket, send_error);
        }
        let Ok(wrote) = usize::try_from(amount) else {
            return Err(crate::Error::WriteFailed);
        };
        total_written += wrote;
        remaining = &remaining[wrote..];
        if wrote == 0 {
            break;
        }
    }
    Ok(total_written)
}

// ── Bridge stubs removed: real impls now live in HTTPContext.rs,
//    HTTPThread.rs, h2_client/ClientSession.rs, h3_client/ClientContext.rs
//    and ProxyTunnel.rs.
// ────────────────────────────────────────────────────────────────────────

/// The `error` uSockets reports for a handshake that failed for a reason other
/// than the certificate (`packages/bun-usockets/src/crypto/openssl.cpp`) when the
/// peer went away. The other one, -71, is a fatal protocol error such as a peer
/// that does not speak TLS. Certificate problems are the positive `X509_V_ERR_*`.
const US_HANDSHAKE_ECONNRESET: i32 = uws::us_bun_verify_error_t::PEER_DISCONNECTED;

/// Why a TLS handshake that reported failure failed.
pub(crate) fn handshake_failure(error_no: i32) -> crate::Error {
    match error_no {
        n if n > 0 => get_cert_error_from_no(n),
        US_HANDSHAKE_ECONNRESET => crate::Error::ConnectionClosed,
        // -71, and a failure that named no cause at all.
        _ => crate::Error::TLSHandshakeFailed,
    }
}

/// Maps an X509 verify code
/// onto a `crate::Error` whose name is the upper-snake error tag
/// (e.g. `CERT_HAS_EXPIRED`). JS-side `error.code` matches on this exact
/// string, so do NOT substitute `X509_verify_cert_error_string` output here.
// constants are the BoringSSL `X509_V_ERR_*` values from
// `<openssl/x509.h>`. Inlined as literals so
// this file doesn't grow a dep on a header-generated const set.
pub(crate) fn get_cert_error_from_no(error_no: i32) -> crate::Error {
    use crate::error::CertError;
    crate::Error::Cert(match error_no {
        0 => CertError::OK, // X509_V_OK
        2 => CertError::UNABLE_TO_GET_ISSUER_CERT,
        3 => CertError::UNABLE_TO_GET_CRL,
        4 => CertError::UNABLE_TO_DECRYPT_CERT_SIGNATURE,
        5 => CertError::UNABLE_TO_DECRYPT_CRL_SIGNATURE,
        6 => CertError::UNABLE_TO_DECODE_ISSUER_PUBLIC_KEY,
        7 => CertError::CERT_SIGNATURE_FAILURE,
        8 => CertError::CRL_SIGNATURE_FAILURE,
        9 => CertError::CERT_NOT_YET_VALID,
        10 => CertError::CERT_HAS_EXPIRED,
        11 => CertError::CRL_NOT_YET_VALID,
        12 => CertError::CRL_HAS_EXPIRED,
        13 => CertError::ERROR_IN_CERT_NOT_BEFORE_FIELD,
        14 => CertError::ERROR_IN_CERT_NOT_AFTER_FIELD,
        15 => CertError::ERROR_IN_CRL_LAST_UPDATE_FIELD,
        16 => CertError::ERROR_IN_CRL_NEXT_UPDATE_FIELD,
        17 => CertError::OUT_OF_MEM,
        18 => CertError::DEPTH_ZERO_SELF_SIGNED_CERT,
        19 => CertError::SELF_SIGNED_CERT_IN_CHAIN,
        20 => CertError::UNABLE_TO_GET_ISSUER_CERT_LOCALLY,
        21 => CertError::UNABLE_TO_VERIFY_LEAF_SIGNATURE,
        22 => CertError::CERT_CHAIN_TOO_LONG,
        23 => CertError::CERT_REVOKED,
        24 => CertError::INVALID_CA,
        25 => CertError::PATH_LENGTH_EXCEEDED,
        26 => CertError::INVALID_PURPOSE,
        27 => CertError::CERT_UNTRUSTED,
        28 => CertError::CERT_REJECTED,
        29 => CertError::SUBJECT_ISSUER_MISMATCH,
        30 => CertError::AKID_SKID_MISMATCH,
        31 => CertError::AKID_ISSUER_SERIAL_MISMATCH,
        32 => CertError::KEYUSAGE_NO_CERTSIGN,
        33 => CertError::UNABLE_TO_GET_CRL_ISSUER,
        34 => CertError::UNHANDLED_CRITICAL_EXTENSION,
        35 => CertError::KEYUSAGE_NO_CRL_SIGN,
        36 => CertError::UNHANDLED_CRITICAL_CRL_EXTENSION,
        37 => CertError::INVALID_NON_CA,
        38 => CertError::PROXY_PATH_LENGTH_EXCEEDED,
        39 => CertError::KEYUSAGE_NO_DIGITAL_SIGNATURE,
        40 => CertError::PROXY_CERTIFICATES_NOT_ALLOWED,
        41 => CertError::INVALID_EXTENSION,
        42 => CertError::INVALID_POLICY_EXTENSION,
        43 => CertError::NO_EXPLICIT_POLICY,
        44 => CertError::DIFFERENT_CRL_SCOPE,
        45 => CertError::UNSUPPORTED_EXTENSION_FEATURE,
        46 => CertError::UNNESTED_RESOURCE,
        47 => CertError::PERMITTED_VIOLATION,
        48 => CertError::EXCLUDED_VIOLATION,
        49 => CertError::SUBTREE_MINMAX,
        50 => CertError::APPLICATION_VERIFICATION,
        51 => CertError::UNSUPPORTED_CONSTRAINT_TYPE,
        52 => CertError::UNSUPPORTED_CONSTRAINT_SYNTAX,
        53 => CertError::UNSUPPORTED_NAME_SYNTAX,
        54 => CertError::CRL_PATH_VALIDATION_ERROR,
        56 => CertError::SUITE_B_INVALID_VERSION,
        57 => CertError::SUITE_B_INVALID_ALGORITHM,
        58 => CertError::SUITE_B_INVALID_CURVE,
        59 => CertError::SUITE_B_INVALID_SIGNATURE_ALGORITHM,
        60 => CertError::SUITE_B_LOS_NOT_ALLOWED,
        61 => CertError::SUITE_B_CANNOT_SIGN_P_384_WITH_P_256,
        // The verdict of the in-handshake server identity check.
        uws::us_bun_verify_error_t::HOSTNAME_MISMATCH => {
            return crate::Error::ERR_TLS_CERT_ALTNAME_INVALID;
        }
        63 => CertError::EMAIL_MISMATCH,
        64 => CertError::IP_ADDRESS_MISMATCH,
        65 => CertError::INVALID_CALL,
        66 => CertError::STORE_LOOKUP,
        67 => CertError::NAME_CONSTRAINTS_WITHOUT_SANS,
        _ => CertError::UNKNOWN_CERTIFICATE_VERIFICATION_ERROR,
    })
}

// ── HTTPClient field accessors ──────────────────────────────────────────
// These helpers centralize the unsafe deref of the `Option<NonNull<_>>`
// fields so the state-machine bodies stay readable.
impl<'a> HTTPClient<'a> {
    #[inline]
    /// Whether closing this socket gracefully would queue our FIN behind
    /// request-body bytes that have not yet been handed to the kernel - the
    /// case where the peer (which may have stopped reading the body) would
    /// never observe the connection closing.
    pub(crate) fn has_unsent_request_body(&self) -> bool {
        if self.state.request_stage == RequestStage::Done {
            return false;
        }
        if self.flags.is_streaming_request_body {
            // More body chunks may still be produced by JS.
            return true;
        }
        !self.request_body().is_empty()
    }

    /// Pooling a socket whose request is still going out would land the next request inside this one's body.
    #[inline]
    fn is_request_fully_sent(&self) -> bool {
        self.state.request_stage == RequestStage::Done
    }

    #[inline]
    fn request_body(&self) -> &[u8] {
        // `request_body` is a `RawSlice` into `original_request_body` (sibling
        // field of `self`); the RawSlice invariant centralises the unsafe.
        self.state.request_body.slice()
    }
    fn report_progress(&self, completed: usize) {
        if let Some(progress) = &self.progress {
            progress.root().completed_items.set(completed);
            progress.maybe_refresh();
        }
    }
}

/// Messages from other threads for the request `async_http_id`, which this carrier owns.
impl Carrier {
    pub(crate) fn abort(self, async_http_id: u64) {
        match self {
            Self::Tcp(socket) => HTTPContext::enter_carried(&socket, |c, s| c.close_and_abort(s)),
            Self::Tls(socket) => HTTPContext::enter_carried(&socket, |c, s| c.close_and_abort(s)),
            Self::H2Connect(ctx) => HTTPClient::ssl_ctx_mut(ctx)
                .take_pending_h2_waiter(async_http_id)
                .fail(crate::Error::Aborted),
            Self::H2Parked(session) => h2::ClientSession::abort_parked(session, async_http_id),
            Self::H2(stream) => h2::ClientSession::abort_stream(stream),
            Self::H3(stream) => h3::ClientSession::abort_stream(stream),
            Self::None => InFlightRequest::take_held(async_http_id).fail(crate::Error::Aborted),
        }
    }

    /// The producer of the request's stream body has more bytes, or ended it.
    pub(crate) fn request_stream_message(self, message: http_thread::WriteMessageType) {
        match self {
            Self::Tcp(socket) => {
                HTTPContext::enter_carried(&socket, |c, s| c.on_request_stream_message(message, s))
            }
            Self::Tls(socket) => {
                HTTPContext::enter_carried(&socket, |c, s| c.on_request_stream_message(message, s))
            }
            Self::H2(stream) => h2::ClientSession::stream_request_body(stream, message),
            Self::H3(stream) => h3::ClientSession::stream_request_body(stream, message),
            Self::None | Self::H2Connect(_) | Self::H2Parked(_) => {}
        }
    }

    /// See [`HTTPClient::send_held_body`].
    pub(crate) fn receive_resumed(self, async_http_id: u64) {
        match self {
            Self::Tcp(socket) => HTTPContext::enter_carried(&socket, |c, s| c.resume_receive(s)),
            Self::Tls(socket) => HTTPContext::enter_carried(&socket, |c, s| c.resume_receive(s)),
            Self::H2(stream) => h2::ClientSession::resume_receive(stream),
            Self::H3(stream) => h3::ClientSession::resume_receive(stream),
            Self::None => InFlightRequest::take_held(async_http_id).resume_held(),
            Self::H2Connect(_) | Self::H2Parked(_) => {}
        }
    }

    /// The JS `checkServerIdentity` callback approved the certificate.
    pub(crate) fn cert_check_passed(self) {
        match self {
            Self::Tcp(socket) => {
                HTTPContext::enter_carried(&socket, |c, s| c.resume_after_cert_check(s))
            }
            Self::Tls(socket) => {
                HTTPContext::enter_carried(&socket, |c, s| c.resume_after_cert_check(s))
            }
            _ => {}
        }
    }
}

// ───────────────────────────── impl HTTPClient ─────────────────────────────

impl<'a> HTTPClient<'a> {
    fn proxied_tls_of(&self, peer: Peer) -> Option<&PeerTls> {
        let tls = self.proxied_tls.as_deref()?;
        self.http_proxy()?;
        Some(match peer {
            Peer::Socket => &tls.proxy,
            Peer::Target => &tls.target,
        })
    }

    pub(crate) fn tls_props_of(&self, peer: Peer) -> Option<&ssl_config::SharedPtr> {
        (self.proxied_tls_of(peer)).map_or(self.tls_props.as_ref(), |tls| tls.props.as_ref())
    }

    pub(crate) fn rejects_unauthorized(&self, peer: Peer) -> bool {
        (self.proxied_tls_of(peer)).map_or(self.flags.reject_unauthorized, |tls| {
            tls.reject_unauthorized
        })
    }

    /// How this request authenticates the target's TLS peer on a fresh handshake.
    pub(crate) fn target_verification(&self) -> PeerVerification {
        if !self.rejects_unauthorized(Peer::Target) {
            PeerVerification::None
        } else if self.signals.get(signals::Field::CertErrors) {
            PeerVerification::Callback
        } else {
            PeerVerification::Native
        }
    }

    /// How this request authenticates the peer of its outer socket on a fresh
    /// handshake (an HTTPS proxy's own certificate always takes the native path).
    pub(crate) fn socket_verification(&self) -> PeerVerification {
        if self.http_proxy().is_some() {
            if self.rejects_unauthorized(Peer::Socket) {
                PeerVerification::Native
            } else {
                PeerVerification::None
            }
        } else {
            self.target_verification()
        }
    }

    /// Whether the outer socket's peer carries the name `check_server_identity` matches after the handshake.
    pub(crate) fn server_identity(&self, ssl: &mut boringssl::c::SSL) -> boringssl::ServerIdentity {
        let native = self.socket_verification() == PeerVerification::Native;
        boringssl::server_identity(
            ssl,
            native.then(|| get_tls_hostname(self, self.http_proxy().is_some())),
        )
    }

    /// `PooledSocket::verification` to record when releasing the outer socket.
    fn pooled_socket_verification(&self) -> PeerVerification {
        self.flags
            .reused_socket_verification
            .max(self.socket_verification())
    }

    /// `PooledSocket::target_hostname` for a TLS unix entry. Read from
    /// `connected_url`: a redirect releases after `url` has moved on.
    pub(crate) fn unix_tls_hostname<const IS_SSL: bool>(&self) -> &[u8] {
        if IS_SSL && !self.unix_socket_path.is_empty() {
            self.connected_url().hostname
        } else {
            b""
        }
    }

    /// Whether a completed handshake still has an identity check to run. With
    /// `rejectUnauthorized: false` only a JS `checkServerIdentity` callback
    /// does, and like Node only when the chain itself verified; its verdict
    /// is then not enforced.
    pub(crate) fn wants_server_identity_check(&self, peer: Peer) -> bool {
        self.rejects_unauthorized(peer)
            || (self.signals.get(signals::Field::CertErrors)
                && !self.flags.did_have_handshaking_error)
    }

    pub(crate) fn check_server_identity<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
        ssl: &mut boringssl::c::SSL,
        peer: Peer,
    ) -> ControlFlow<NextStep> {
        if self.wants_server_identity_check(peer) {
            let enforce = self.rejects_unauthorized(peer);
            let allow_proxy_url = matches!(peer, Peer::Socket);
            if let Some(cert_chain) = boringssl::c::SSL_get_peer_cert_chain(ssl) {
                if let Some(x509) = boringssl::c::sk_X509_value(cert_chain, 0) {
                    let hostname = get_tls_hostname(self, allow_proxy_url);

                    // check if we need to report the error (probably to `checkServerIdentity` was informed from JS side)
                    // this is the slow path
                    //
                    // The JS callback only applies to the *target's* certificate
                    // (Node semantics). For the HTTPS proxy's own handshake, use
                    // the native SAN check — a pinning callback written for the
                    // target would reject the proxy's certificate.
                    let is_proxy_certificate = allow_proxy_url && self.http_proxy().is_some();
                    if !is_proxy_certificate && self.signals.get(signals::Field::CertErrors) {
                        // clone the relevant data
                        let cert = Box::<[u8]>::from(&*x509.to_der().expect("i2d_X509"));
                        self.state.certificate_info = Some(CertificateInfo {
                            cert,
                            hostname: Box::<[u8]>::from(hostname),
                            is_verdict_enforced: enforce,
                            is_tunneled: !allow_proxy_url,
                        });

                        // Park the connection until the JS-side
                        // `checkServerIdentity` callback approves this
                        // certificate (gates `on_writable`/`on_data`; see the
                        // variant's doc comment). The JS thread resumes via
                        // `HTTPThread::schedule_cert_check_resume` on success,
                        // or schedules a shutdown on failure.
                        self.state.flags.waiting_for = Some(WaitingFor::CertCheck);

                        // we inform the user that the cert is invalid
                        // continue until we are aborted or not
                        return self.progress_update::<IS_SSL>(socket);
                    } else if !enforce {
                        return Continue(());
                    } else {
                        // we check with native code if the cert is valid
                        // fast path
                        if uws::check_server_identity(ssl, hostname) {
                            return Continue(());
                        }
                    }
                }
            }
            if !enforce {
                return Continue(());
            }
            // SSL error so we fail the connection
            return self
                .close_and_fail::<IS_SSL>(crate::Error::ERR_TLS_CERT_ALTNAME_INVALID, socket);
        }
        // we allow the connection to continue anyway
        Continue(())
    }

    /// The request has an `Upgrade` header that isn't for HTTP/2, so a 101 hands the connection to the caller.
    pub fn expect_upgrade(&mut self) {
        self.flags.upgrade_state = HTTPUpgradeState::Pending;
    }

    pub(crate) fn set_socket<const IS_SSL: bool>(&mut self, socket: HttpSocket<IS_SSL>) {
        // SAFETY: `on_open` replaces a connecting socket. The carrier is read between two events, and the event in
        // which the request leaves its socket replaces the carrier or finishes the request.
        self.carrier = unsafe {
            if IS_SSL {
                Carrier::Tls(uws::SocketCell::new(uws::SocketTLS::from_any(
                    socket.socket,
                )))
            } else {
                Carrier::Tcp(uws::SocketCell::new(uws::SocketTCP::from_any(
                    socket.socket,
                )))
            }
        };
    }

    /// Runs once per request: for a new connection via [`Self::on_connect`],
    /// and for a socket reused from the pool via `HTTPContext::connect`.
    pub(crate) fn on_open<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        if cfg!(debug_assertions) {
            if let Some(proxy) = self.http_proxy() {
                debug_assert!(IS_SSL == proxy.is_https());
            } else {
                debug_assert!(IS_SSL == self.url.get().is_https());
            }
        }
        self.set_socket::<IS_SSL>(socket);
        bun_core::scoped_log!(fetch, "Connected {} \n", BStr::new(self.url.get().href));

        // Arm the idle timer immediately so a stalled TLS handshake (server
        // accepts TCP but never answers ClientHello, or a NAT/middlebox silently
        // drops the flow under load) eventually fails with error.Timeout instead
        // of leaving the request — and for `bun install`, the whole process —
        // blocked in epoll_wait forever. Previously the first `set_timeout` call
        // was inside `on_writable`, which only runs *after* the handshake
        // completes. See https://github.com/oven-sh/bun/issues/30325.
        self.set_timeout(&socket);

        if self.signals.get(signals::Field::Aborted) {
            return self.close_and_abort::<IS_SSL>(socket);
        }

        if self.state.request_stage == RequestStage::Pending {
            self.state.request_stage = RequestStage::Opened;
        }

        if !IS_SSL {
            return self.first_call::<IS_SSL>(socket);
        }
        Continue(())
    }

    /// Runs for a socket from the pool, which is past its handshake.
    pub(crate) fn on_reuse<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        self.on_open::<IS_SSL>(socket)?;
        if IS_SSL {
            return self.first_call::<IS_SSL>(socket);
        }
        Continue(())
    }

    /// Valid only before the handshake starts, so [`Self::on_connect`] is the only caller.
    fn configure_tls<const IS_SSL: bool>(&mut self, socket: HttpSocket<IS_SSL>) {
        if IS_SSL {
            if let Some(ssl) = socket.get_native_handle() {
                // SAFETY: a TLS socket's handle is its `SSL`; it has just opened, and nothing in this block closes it.
                let ssl = unsafe { &*ssl.cast::<boringssl::c::SSL>() };
                let raw_hostname = get_tls_hostname(self, self.http_proxy().is_some());

                // Build a NUL-terminated SNI string only when the hostname is not an
                // IP literal (RFC 6066 forbids IP SNI). ALPN/SCT/OCSP must still be
                // configured regardless, so the helper is called unconditionally
                // below with no SNI in the IP case.
                let owned: bun_core::ZBox;
                let host_z = if !bun_core::ip_address::is_ip_host(raw_hostname) {
                    // SAFETY: TEMP_HOSTNAME only accessed from HTTP thread
                    let temp = scratch::temp_hostname();
                    if raw_hostname.len() < temp.len() {
                        temp[..raw_hostname.len()].copy_from_slice(raw_hostname);
                        Some(bun_core::ZStr::nul_terminate(temp, raw_hostname.len()).into())
                    } else {
                        owned = bun_core::ZBox::from_bytes(raw_hostname);
                        Some(owned.as_zstr().into())
                    }
                } else {
                    None
                };

                configure_http_client_with_alpn(ssl, host_z, self.alpn_offer());

                if self.rejects_unauthorized(Peer::Socket) {
                    socket.set_inline_reject();
                }

                if let Some(raw_socket) = socket
                    .socket
                    .get()
                    .filter(|_| crate::session_cache::eligible(self))
                {
                    let want_tunnel = self.http_proxy().is_some() && self.url.get().is_https();
                    // SAFETY: `ssl` is pre-handshake (uSockets starts
                    // the handshake when the open callback returns); `get_ssl_ctx`
                    // returns the static `https_context` or the heap context this
                    // client holds a strong ref on, both of which outlive
                    // every SSL attached to their socket group.
                    unsafe {
                        crate::session_cache::install(
                            raw_socket,
                            ssl,
                            self.get_ssl_ctx::<true>(),
                            self.connected_url().hostname,
                            self.connected_url().get_port_auto(),
                            if want_tunnel {
                                self.proxy_auth_hash()
                            } else {
                                0
                            },
                            self.unix_socket_path,
                        );
                    }
                }
            }
        }
    }

    /// Runs once per connection, from the uSockets open callback. A socket
    /// reused from the pool skips this and goes straight to [`Self::on_open`],
    /// so socket options belong here, not there.
    pub(crate) fn on_connect<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        // Enable TCP keepalive so a half-open connection (peer closed but the
        // FIN/RST never reached us — NAT timeout, wifi/cellular handoff,
        // middlebox state eviction, VPN disconnect) is detected in ~70s instead
        // of hanging until an application-level timeout. Without this, a
        // streaming `reader.read()` on a half-open socket blocks indefinitely.
        // Matches Node/undici, which calls `socket.setKeepAlive(true, 60e3)` in
        // buildConnector:
        // https://github.com/nodejs/undici/blob/f33a6cb615e1/lib/core/connect.js#L121-L124
        // TCP_KEEPIDLE=60, KEEPINTVL=1, KEEPCNT=10 — the latter two are hardcoded
        // in bsd_socket_keepalive. The kernel default TCP_KEEPIDLE is 7200s, so
        // bare SO_KEEPALIVE without the delay would be ineffective; 60 here sets
        // TCP_KEEPIDLE=60s.
        //
        // `disable_keepalive` skips it, as the `options.keepAlive` guard does at
        // that link: fetch's `keepalive: false` also turns TCP keepalive off.
        //
        // TCP options do not apply to a unix socket.
        if !self.flags.disable_keepalive && self.unix_socket_path.is_empty() {
            let _ = socket.set_keep_alive(true, 60);
        }

        self.trace_socket::<IS_SSL>(socket, &mut None);
        self.on_open::<IS_SSL>(socket)?;
        if IS_SSL {
            self.configure_tls::<IS_SSL>(socket);
        }
        Continue(())
    }

    /// Whether to advertise "h2" in the TLS ALPN list. Restricted to request
    /// shapes the HTTP/2 path currently handles end-to-end (no proxy/Upgrade,
    /// no sendfile). Enabled by `--experimental-http2-fetch`, the
    /// `BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT` env var, or
    /// `protocol: "http2"` on the fetch options.
    pub(crate) fn can_offer_h2(&self) -> bool {
        // The h2 session transmits from `attach()` without consulting the
        // `WaitingFor::CertCheck` park gate, so requests with a JS
        // `checkServerIdentity` callback stay on HTTP/1.1.
        if self.signals.get(signals::Field::CertErrors) {
            return false;
        }
        if self.flags.forced_protocol == Some(Protocol::Http1_1) {
            return false;
        }
        if self.http_proxy().is_some() {
            return false;
        }
        if self.flags.is_preconnect_only {
            return false;
        }
        if !self.unix_socket_path.is_empty() {
            return false;
        }
        if matches!(
            self.state.original_request_body,
            HTTPRequestBody::Sendfile(_)
        ) {
            return false;
        }
        self.flags.forced_protocol == Some(Protocol::Http2)
            || EXPERIMENTAL_HTTP2_CLIENT_FROM_CLI.load(Ordering::Relaxed)
            || bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_EXPERIMENTAL_HTTP2_CLIENT
                .get()
                .unwrap_or(false)
    }

    pub(crate) fn alpn_offer(&self) -> AlpnOffer {
        if !self.can_offer_h2() {
            return AlpnOffer::H1;
        }
        if self.flags.forced_protocol == Some(Protocol::Http2) {
            AlpnOffer::H2Only
        } else {
            AlpnOffer::H1OrH2
        }
    }

    /// Whether this request shape is eligible to *use* a cached Alt-Svc h3
    /// alternative (HTTPS, no proxy/unix-socket, no sendfile, not pinned to a
    /// specific protocol). When true, `start_()` consults `H3.AltSvc.lookup`
    /// before opening TCP.
    pub(crate) fn can_try_h3_alt_svc(&self) -> bool {
        // The h3 client never routes through `check_server_identity`, so a JS
        // `checkServerIdentity` callback could never run; stay on TCP.
        if self.signals.get(signals::Field::CertErrors) {
            return false;
        }
        // It resolves names by itself, too.
        if self.flags.asks_owner_for_addresses {
            return false;
        }
        if matches!(
            self.flags.forced_protocol,
            Some(Protocol::Http1_1 | Protocol::Http2)
        ) {
            return false;
        }
        if self.http_proxy().is_some() {
            return false;
        }
        if self.flags.is_preconnect_only {
            return false;
        }
        if !self.unix_socket_path.is_empty() {
            return false;
        }
        if matches!(
            self.state.original_request_body,
            HTTPRequestBody::Sendfile(_)
        ) {
            return false;
        }
        // An unreachable alternative costs a whole QUIC handshake timeout before the fallback to TCP.
        if self
            .tls_props
            .as_ref()
            .is_some_and(|tls| tls.get().requires_custom_request_ctx)
        {
            return false;
        }
        h3_alt_svc_enabled() && !self.flags.h3_alt_svc_failed
    }

    /// QUIC only runs over TLS 1.3, where a `ciphers` list doesn't apply.
    fn has_tls_options_unsupported_by_h3(&self) -> bool {
        self.tls_props.as_ref().is_some_and(|tls| {
            let max = tls.get().ssl_max_version;
            tls.get().ssl_ciphers.is_some()
                || (max != 0 && max < i32::from(bun_boringssl_sys::TLS1_3_VERSION))
        })
    }

    pub(crate) fn first_call<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        if FeatureFlags::IS_FETCH_PRECONNECT_SUPPORTED {
            if self.flags.is_preconnect_only {
                return self.on_preconnect::<IS_SSL>(socket);
            }
        }

        if IS_SSL {
            // SAFETY: the socket is open, and `ssl` is used for this one comparison.
            let ssl = unsafe { socket.ssl_mut() };
            if ssl.is_some_and(|ssl| ssl.alpn_selected() == b"h2") {
                bun_core::scoped_log!(
                    fetch,
                    "ALPN negotiated h2 {}",
                    BStr::new(self.url.get().href)
                );
                // This arm needs HttpSocket<true>, but the const-generic isn't
                // unified here, so rebuild from the InternalSocket.
                let tls_socket = uws::SocketTLS::from_any(socket.socket);
                let ctx = self.get_ssl_ctx::<true>();
                // SAFETY: only the registry or the pool stores the session, and lets go of it when the socket closes.
                let cell = unsafe { uws::SocketCell::new(tls_socket) };
                let session = h2::ClientSession::create(ctx, cell, self);
                Self::ssl_ctx_mut(ctx).register_h2(session.clone());
                GenHttpContext::<true>::tag_as_h2(tls_socket, session.as_ptr());
                self.resolve_pending_h2(PendingH2Resolution::H2(&session));
                return Break(NextStep::AttachH2);
            }
            self.flags.protocol = Protocol::Http1_1;
            self.resolve_pending_h2(PendingH2Resolution::H1);
            if self.flags.forced_protocol == Some(Protocol::Http2) {
                return self.close_and_fail::<IS_SSL>(crate::Error::HTTP2Unsupported, socket);
            }
        }

        match self.state.request_stage {
            RequestStage::Opened | RequestStage::Pending => {
                self.on_writable::<true, IS_SSL>(socket, None)
            }
            _ => Continue(()),
        }
    }

    /// Returns true if the request has no explicit `protocol` and its body can be sent twice.
    pub(crate) fn can_retry_over_http1(&self) -> bool {
        self.flags.forced_protocol.is_none()
            && matches!(self.state.original_request_body, HTTPRequestBody::Bytes(_))
    }

    /// False while only the program can move the request on: it looks up an address, nothing reads the body, or all of it has arrived and a reader pulls it.
    pub(crate) fn needs_slot(&self) -> bool {
        if self.state.flags.waiting_for == Some(WaitingFor::Lookup) {
            return false;
        }
        let is_pulled = self.left_transport()
            && self.state.flags.is_consumer_known
            && !self.signals.wants_whole_body();
        !is_pulled && !self.signals.get(signals::Field::BodyUnread)
    }

    fn left_transport(&self) -> bool {
        matches!(self.carrier, Carrier::None) && self.state.is_done()
    }

    /// Whether `on_close` sends the request again: it went out on a reused
    /// keep-alive connection, and that one ended before the response body.
    pub(crate) fn retries_on_close(&self) -> bool {
        self.allow_retry
            && self.method.is_idempotent()
            && !self.state.original_request_body.is_stream()
            && self.state.response_stage != ResponseStage::Body
            && self.state.response_stage != ResponseStage::BodyChunk
    }

    pub(crate) fn on_close(&mut self, end: TransportEnd) -> ControlFlow<NextStep> {
        bun_core::scoped_log!(fetch, "Closed  {}\n", BStr::new(self.url.get().href));

        if self.signals.get(signals::Field::Aborted) {
            return self.fail(crate::Error::Aborted);
        }
        let end = match self.proxy_tunnel.take() {
            Some(tunnel) if tunnel.closes_over_unsent_request() => TransportEnd::Failed,
            _ => end,
        };
        if self.state.is_body_complete_on_close() {
            if let Err(err) = self.end_body_on_close(end) {
                return self.fail(err);
            }
            return Break(NextStep::Deliver);
        }

        if self.retries_on_close()
            && let Some(body) = self.take_request_body_from_start()
        {
            self.allow_retry = false;
            self.begin_attempt(body);
            return Break(NextStep::Connect);
        }

        self.fail(crate::Error::ConnectionClosed)
    }

    pub(crate) fn on_timeout<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        if self.flags.disable_timeout {
            return Continue(());
        }
        // The JS thread can pause a body after the timer was armed.
        self.maybe_pause_receive(socket);
        if self.state.flags.receive_paused {
            return Continue(());
        }
        bun_core::scoped_log!(fetch, "Timeout  {}\n", BStr::new(self.url.get().href));
        GenHttpContext::<IS_SSL>::terminate_socket(socket);
        self.fail(crate::Error::Timeout)
    }

    /// `socket(2)` / `connect(2)` / the poll registration failed synchronously:
    /// keep what it failed with for `FailedToOpenSocket`. Winsock reports
    /// through its own last-error, so there the generic code stays.
    pub(crate) fn record_socket_open_errno(&mut self) {
        #[cfg(not(windows))]
        {
            self.state.connect_errno = uws::SocketGroup::errno(bun_sys::last_errno());
        }
    }

    /// `dns_error` is the raw `getaddrinfo(3)` return code when the name
    /// lookup itself failed; 0 for a connect failure past name resolution.
    pub(crate) fn on_connect_error(
        &mut self,
        dns_error: i32,
        connect_errno: i32,
    ) -> ControlFlow<NextStep> {
        bun_core::scoped_log!(
            fetch,
            "onConnectError  {} dns_error={}\n",
            BStr::new(self.url.get().href),
            dns_error
        );
        if dns_error != 0 {
            self.state.dns_error = dns_error;
            // The name that the connect resolved: the proxy's when one is set, else that of the post-redirect `url`.
            // Copy it: the JS side outlives this client's borrowed URL buffers.
            self.state.dns_hostname = Some(self.connected_url().hostname.into());
            return self.fail(crate::Error::DNSResolveFailed);
        }
        self.state.connect_errno = uws::SocketGroup::errno(connect_errno);
        self.fail(crate::Error::ConnectionRefused)
    }

    /// Get the buffer we use to write data to the network.
    ///
    /// For large files, we want to avoid extra network send overhead
    /// So we do two things:
    /// 1. Use a 32 KB buffer for small files, 2. a 512 KB buffer for large files.
    /// This only has an impact on http://
    ///
    /// On https://, we are limited to a 16 KB TLS record size.
    #[inline]
    fn get_request_body_send_buffer(&self) -> Vec<u8> {
        let actual_estimated_size =
            self.request_body().len() + self.estimated_request_header_byte_length();
        let estimated_size = if HTTPClient::is_https(self) {
            actual_estimated_size.min(MAX_TLS_RECORD_SIZE)
        } else {
            actual_estimated_size * 2
        };
        Vec::with_capacity(http_thread::request_body_send_buffer_capacity(
            estimated_size,
        ))
    }

    pub(crate) fn is_keep_alive_possible(&self) -> bool {
        if FeatureFlags::ENABLE_KEEPALIVE {
            // check state
            if self.state.flags.allow_keepalive
                && !self.flags.disable_keepalive
                && !self.bypasses_pool()
            {
                return true;
            }
        }
        false
    }

    fn bypasses_pool(&self) -> bool {
        self.flags.pool_bypass == PoolBypass::ThisHop
    }

    /// `self.pool` with its idle timeout lowered to what the response's `Keep-Alive: timeout=N` allows.
    fn pool_for_release(&self) -> PoolOptions {
        let Some(reuse_ms) = self.state.keepalive_reuse_ms else {
            return self.pool;
        };
        PoolOptions {
            idle_timeout_ms: self.pool.idle_timeout_ms_or_default().min(reuse_ms),
            ..self.pool
        }
    }

    /// Hash of the per-request tunnel discriminators beyond the (proxy, target
    /// url.hostname/port, ssl_config) tuple already covered by separate pool-key
    /// fields. Covers everything writeProxyConnect sends: all proxy_headers
    /// entries and the auto-generated Proxy-Authorization (if not overridden by
    /// a user header). Returns 0 if none apply.
    ///
    /// Per-header hashes are combined with wrapping add so insertion order
    /// doesn't matter and duplicate headers don't cancel to zero.
    pub(crate) fn proxy_auth_hash(&self) -> u64 {
        let mut combined: u64 = 0;
        let mut any = false;
        let mut name_lower_buf = [0u8; 256];

        let mut user_provided_auth = false;
        if let Some(hdrs) = &self.proxy_headers {
            let names = hdrs.entries.items_name();
            let values = hdrs.entries.items_value();
            for (idx, name_ptr) in names.iter().enumerate() {
                let name = hdrs.as_str(*name_ptr);
                let value = hdrs.as_str(values[idx]);
                // HTTP header names are case-insensitive (RFC 7230 §3.2) —
                // lowercase so "X-Foo" and "x-foo" hash identically.
                let name_lower: &[u8] = if name.len() <= name_lower_buf.len() {
                    strings::copy_lowercase(name, &mut name_lower_buf[0..name.len()])
                } else {
                    name
                };
                let mut h = Wyhash::init(0);
                h.update(name_lower);
                h.update(b":");
                h.update(value);
                // Wrapping add, not XOR — duplicate identical headers (via
                // Headers.append) would cancel under XOR (H(x)^H(x)=0) and
                // collide with the no-headers sentinel. Add is commutative
                // (order-independent) without the cancellation.
                combined = combined.wrapping_add(h.final_());
                any = true;
                if strings::eql_case_insensitive_ascii(name, b"proxy-authorization", true) {
                    user_provided_auth = true;
                }
            }
        }
        // writeProxyConnect only sends proxy_authorization if the user didn't
        // already provide one in proxy_headers — match that precedence.
        if !user_provided_auth {
            if let Some(auth) = &self.proxy_authorization {
                let mut h = Wyhash::init(0);
                h.update(b"proxy-authorization:");
                h.update(auth);
                combined = combined.wrapping_add(h.final_());
                any = true;
            }
        }

        if any { combined } else { 0 }
    }

    /// What else keeps a pooled socket from other requests: the credentials and the TLS options of its tunnel.
    pub(crate) fn route_hash(&self, is_tunnel: bool) -> u64 {
        if !is_tunnel {
            // The owner may allow an address as a proxy and refuse it as a target.
            return u64::from(self.flags.asks_owner_for_addresses && self.http_proxy().is_some());
        }
        // Inverted, so that the default options differ from having those of the socket.
        let target_tls = self.proxied_tls.as_ref().map_or(0, |tls| {
            !(tls.target.props.as_deref()).map_or(0, SSLConfig::content_hash)
        });
        self.proxy_auth_hash().wrapping_add(target_tls)
    }

    /// Returns the SSL context for this client - either the custom context
    /// (for mTLS/custom TLS) or the default global context.
    pub(crate) fn get_ssl_ctx<const IS_SSL: bool>(&self) -> *mut GenHttpContext<IS_SSL> {
        // Returns a raw ptr because the global/Arc lifetimes differ.
        if IS_SSL {
            if let Some(ctx) = self.custom_ssl_ctx.as_ref() {
                return ctx.as_ptr().cast::<GenHttpContext<IS_SSL>>();
            }
            (&raw mut http_thread().https_context).cast::<GenHttpContext<IS_SSL>>()
        } else {
            (&raw mut http_thread().http_context).cast::<GenHttpContext<IS_SSL>>()
        }
    }

    /// Upgrade a `*mut GenHttpContext<SSL>` (the value [`get_ssl_ctx`]
    /// produces) to `&mut`.
    ///
    /// INVARIANT: every value reaching here is one of two thread-owned,
    /// set-once non-null pointers — `&raw mut http_thread().http(s)_context`
    /// or the heap-boxed `custom_ssl_ctx` on which the client holds a strong
    /// intrusive ref — both live for the call. The context is a separate
    /// allocation from `HTTPClient`, so the returned `&mut` does not alias any
    /// `&self` borrow used to compute the call's other arguments.
    /// HTTP-thread-only — sole live `&mut`. Centralises the raw
    /// `(*ctx).release_socket(..)` deref open-coded at the three
    /// `release_socket` sites and the `resolve_pending_h2` upgrade.
    #[inline]
    fn ssl_ctx_mut<'c, const IS_SSL: bool>(
        ctx: *mut GenHttpContext<IS_SSL>,
    ) -> &'c mut GenHttpContext<IS_SSL> {
        // SAFETY: see INVARIANT above.
        unsafe { &mut *ctx }
    }

    pub(crate) fn set_custom_ssl_ctx(&mut self, ctx: RefPtr<HttpsContext>) {
        self.custom_ssl_ctx = Some(ctx);
    }

    pub(crate) fn http_proxy(&self) -> Option<&URL<'_>> {
        let proxy = self.proxy.as_ref()?.current.get();
        (!proxy.href.is_empty()).then_some(proxy)
    }

    /// The URL that the socket is connected to.
    pub(crate) fn connected_url(&self) -> &URL<'_> {
        self.http_proxy()
            .unwrap_or_else(|| self.prev_url.as_ref().unwrap_or(&self.url).get())
    }

    fn redirect_to(&mut self, url: ParsedURL<'a>) -> RedirectHop {
        let hop = RedirectHop::between(self.url.get(), url.get());
        debug_assert!(self.prev_url.is_none());
        self.prev_url = Some(core::mem::replace(&mut self.url, url));
        hop
    }

    pub(crate) fn header_str(&self, ptr: StringPointer) -> &[u8] {
        Self::str_in(&self.header_buf, ptr)
    }

    fn str_in(buf: &[u8], ptr: StringPointer) -> &[u8] {
        let end = (ptr.offset as usize).wrapping_add(ptr.length as usize);
        // Match `Headers::as_str`: return empty on a desynced `header_entries`
        // / `header_buf` rather than slice-panicking on the HTTP thread.
        debug_assert!(
            end <= buf.len() && ptr.offset as usize <= end,
            "HTTPClient::header_str: StringPointer {{ offset: {}, length: {} }} out of range for header_buf of length {}",
            ptr.offset,
            ptr.length,
            buf.len(),
        );
        if end > buf.len() || ptr.offset as usize > end {
            return b"";
        }
        &buf[ptr.offset as usize..end]
    }

    pub(crate) fn build_request<'r>(
        &'r mut self,
        buffer: &'r mut RequestBuffer<'r>,
    ) -> (Request<'r>, &'r Self) {
        let header_buf: &[u8] = &self.header_buf;
        let header_str = |ptr| Self::str_in(header_buf, ptr);
        let header_entries = &self.header_entries;
        let header_names = header_entries.items_name();
        let header_values = header_entries.items_value();

        // Connection, User-Agent, Accept, Host, Accept-Encoding, Content-Length/Transfer-Encoding.
        const MAX_DEFAULT_HEADERS: usize = 6;
        let fits_inline = header_names.len() + MAX_DEFAULT_HEADERS <= INLINE_REQUEST_HEADERS;
        let (inline, overflow) = (&mut buffer.inline, &mut buffer.overflow);
        let mut append = |header: Header<'r>| {
            if fits_inline {
                inline.append_assume_capacity(header);
            } else {
                overflow.push(header);
            }
        };

        let mut override_accept_encoding = false;
        let mut override_accept_header = false;
        let mut override_host_header = false;
        let mut override_connection_header = false;
        let mut override_user_agent = false;
        let mut original_content_length: Option<&[u8]> = None;

        for (i, head) in header_names.iter().enumerate() {
            let name = header_str(*head);

            // Skip host and connection header
            // we manage those
            match KNOWN_HEADERS.get_ascii_case_insensitive(name) {
                Some(KnownHeader::ContentLength) => {
                    original_content_length = Some(header_str(header_values[i]));
                    continue;
                }
                Some(KnownHeader::Connection) => {
                    override_connection_header = true;
                    if connection_persistence(header_str(header_values[i]))
                        == ConnectionPersistence::Close
                    {
                        self.flags.disable_keepalive = true;
                    }
                }
                Some(KnownHeader::IfModifiedSince) => {
                    if self.flags.force_last_modified && self.if_modified_since.length == 0 {
                        self.if_modified_since = header_values[i];
                    }
                }
                Some(KnownHeader::Host) => {
                    override_host_header = true;
                }
                Some(KnownHeader::Accept) => {
                    override_accept_header = true;
                }
                Some(KnownHeader::UserAgent) => {
                    override_user_agent = true;
                }
                Some(KnownHeader::AcceptEncoding) => {
                    override_accept_encoding = true;
                }
                Some(KnownHeader::TransferEncoding) => {
                    // Framing is ours: a computed Content-Length, or what the `Stream` carries.
                    continue;
                }
                _ => {}
            }

            append(Header::new(name, header_str(header_values[i])));
        }

        if !override_connection_header && !self.flags.disable_keepalive && !self.bypasses_pool() {
            append(CONNECTION_HEADER);
        }

        if !override_user_agent {
            append(get_user_agent_header());
        }

        if !override_accept_header {
            append(ACCEPT_HEADER);
        }

        if !override_host_header {
            append(Header::new(HOST_HEADER_NAME, self.url.get().host));
        }

        if !override_accept_encoding && !self.flags.disable_decompression {
            append(accept_encoding_header());
        }

        let body_len = self.body_len_for_send();
        // Only a verb from the table declares `Content-Length: 0` when it has no body.
        if body_len > 0 || self.method.known().is_some_and(Method::has_request_body) {
            if self.flags.is_streaming_request_body {
                // `StreamFraming`, decided by the producer. An upgrade tunnels the bytes unframed.
                let framing = match &self.state.original_request_body {
                    HTTPRequestBody::Stream(stream) => stream.framing,
                    _ => Default::default(),
                };
                match framing {
                    StreamFraming::ContentLength(content_length) => {
                        let value = itoa(&mut buffer.content_length, content_length);
                        append(Header::new(CONTENT_LENGTH_HEADER_NAME, value));
                    }
                    _ if self.flags.upgrade_state != HTTPUpgradeState::None => {}
                    StreamFraming::TransferEncoding(value) => {
                        append(Header::new(
                            CHUNKED_ENCODED_HEADER.name(),
                            header_str(value),
                        ));
                    }
                    StreamFraming::Chunked => append(CHUNKED_ENCODED_HEADER),
                }
            } else {
                let value = itoa(&mut buffer.content_length, body_len);
                append(Header::new(CONTENT_LENGTH_HEADER_NAME, value));
            }
        } else if let Some(content_length) = original_content_length
            && matches!(bun_core::parse_unsigned::<usize>(content_length, 10), Ok(0))
        {
            append(Header::new(CONTENT_LENGTH_HEADER_NAME, content_length));
        }

        let request = Request {
            method: Self::method_name(self.method, header_buf),
            path: self.url.get().pathname,
            headers: if fits_inline { inline } else { overflow },
        };
        Self::trace_head(&mut self.tracing, &request, self.flags.protocol);
        (request, self)
    }

    pub(crate) fn method_name(method: MethodRef, header_buf: &[u8]) -> &[u8] {
        match method {
            MethodRef::Known(method) => method.as_str().as_bytes(),
            MethodRef::Token(token) => Self::str_in(header_buf, token),
        }
    }

    /// What [`Self::build_request`] adds that says nothing about the connection or the framing.
    pub(crate) fn default_request_headers<'h>(
        &self,
    ) -> impl Iterator<Item = Header<'h>> + Clone + use<'h> {
        let accept_encoding = (!self.flags.disable_decompression).then(accept_encoding_header);
        [get_user_agent_header(), ACCEPT_HEADER]
            .into_iter()
            .chain(accept_encoding)
    }

    /// Readies the request for the redirect's target. Its connection or stream has let go of it.
    fn begin_redirect(&mut self) -> crate::Result<()> {
        bun_core::scoped_log!(fetch, "followRedirect");
        if matches!(self.state.original_request_body, HTTPRequestBody::Stream(_)) {
            // handleResponseMetadata already rejected every non-303 status with a
            // stream body (RequestBodyNotReusable). Reaching here means the
            // redirect downgraded to GET with a null body; drop the streaming
            // flag so the follow-up request goes out without Transfer-Encoding,
            // and let begin_attempt() release the ThreadSafeStreamBuffer ref.
            self.flags.is_streaming_request_body = false;
        }

        let request_body = self.take_request_body_for_redirect();

        self.remaining_redirect_count = self.remaining_redirect_count.saturating_sub(1);
        self.flags.redirected = true;
        debug_assert!(self.redirect_type == FetchRedirect::Follow);

        // With `unix` the URL's authority is a placeholder, so a same-origin hop stays on the socket.
        if !self.flags.pins_unix_socket && !is_same_origin_url(self.connected_url(), self.url.get())
        {
            self.unix_socket_path = b"";
        }
        if self.flags.pins_origin
            && let Some(prev_url) = &self.prev_url
            && !is_same_origin_url(prev_url.get(), self.url.get())
        {
            return Err(crate::Error::RedirectLeavesOrigin);
        }

        // TODO: should this check be before decrementing the redirect count?
        // the current logic will allow one less redirect than requested
        if self.remaining_redirect_count == 0 {
            return Err(crate::Error::TooManyRedirects);
        }
        // also reset proxy to redirect
        self.flags.proxy_tunneling = false;
        self.flags.protocol = Protocol::Http1_1;
        self.flags.h3_alt_svc_failed = false;
        self.reevaluate_proxy_for_redirect();

        self.begin_attempt(request_body);
        Ok(())
    }

    /// The request body as it was before any of it was written, or `None` for a `Stream`, which is consumed as it's written.
    fn take_request_body_from_start(&mut self) -> Option<HTTPRequestBody<'a>> {
        let body = &mut self.state.original_request_body;
        match body {
            HTTPRequestBody::Bytes(_) => {}
            HTTPRequestBody::Sendfile(sendfile) => sendfile.rewind(),
            HTTPRequestBody::Stream(_) => return None,
        }
        Some(core::mem::replace(body, HTTPRequestBody::Bytes(b"")))
    }

    /// A `Stream` body only gets here on a 303, which is already a bodiless GET.
    fn take_request_body_for_redirect(&mut self) -> HTTPRequestBody<'a> {
        (self.state.flags.resend_request_body_on_redirect)
            .then(|| self.take_request_body_from_start())
            .flatten()
            .unwrap_or(HTTPRequestBody::Bytes(b""))
    }

    /// Re-resolve `http_proxy` against the post-redirect `self.url`. The
    /// decision was made once on the JS thread at request creation; without
    /// this, a redirect into a `no_proxy`-exempt host would still be sent via
    /// the proxy, and a redirect out of one would bypass it.
    fn reevaluate_proxy_for_redirect(&mut self) {
        if self.resolve_proxy() {
            self.proxy_authorization = self.http_proxy().and_then(async_http::basic_authorization);
        }
    }

    /// Must not be called between `dial` and the release of the socket: `connected_url` is the pool key.
    pub(crate) fn resolve_proxy(&mut self) -> bool {
        (self.proxy.as_mut()).is_some_and(|proxy| proxy.resolve(self.url.get()))
    }

    /// **Not thread safe while request is in-flight**
    pub(crate) fn is_https(&self) -> bool {
        if let Some(proxy) = self.http_proxy() {
            return proxy.is_https();
        }
        self.url.get().is_https()
    }

    /// [`InFlightRequest::connect`] sends it.
    pub(crate) fn begin_attempt(&mut self, body: HTTPRequestBody<'a>) {
        self.state = InternalState::init(body);
        if self.flags.pool_bypass != PoolBypass::Off {
            self.flags.pool_bypass = if self.url.get().is_https() {
                PoolBypass::ThisHop
            } else {
                PoolBypass::NotThisHop
            };
        }
    }
}

impl InFlightRequest {
    pub(crate) fn connect(self) {
        if self.is_https() {
            self.start_::<true>();
        } else {
            self.start_::<false>();
        }
    }

    fn start_<const IS_SSL: bool>(mut self) {
        self.trace_no_socket();

        // Aborted before connecting
        if self.signals.get(signals::Field::Aborted) {
            return self.fail(crate::Error::AbortedBeforeConnecting);
        }

        // No byte of the URL can end the request line, a field, or the C string the hostname is dialed as.
        if (self.url.get().href.iter()).any(|&byte| byte <= 0x20 || byte == 0x7f) {
            return self.fail(crate::Error::InvalidURL);
        }

        // protocol: "http2" is documented as HTTPS-only (h2c is out of scope).
        // Every h2 consumer is gated on the SSL const-generic, so without this
        // an http:// request would silently fall through to HTTP/1.1.
        if !IS_SSL {
            if self.flags.forced_protocol == Some(Protocol::Http2) {
                return self.fail(crate::Error::HTTP2Unsupported);
            }
        }

        if IS_SSL {
            // Opportunistic Alt-Svc upgrade: a previous response from this origin
            // advertised `h3`, and the experimental flag is on. Don't touch
            // `flags.forced_protocol` — that's the user's explicit `protocol:"http3"`
            // choice and persists across redirects, whereas an Alt-Svc upgrade is
            // per-origin and a cross-origin redirect must re-evaluate from h1.
            // `begin_redirect` resets `flags.protocol`, so the redirected
            // request lands back here with `forced_protocol` still `None` and
            // consults the cache for the new origin.
            if self.flags.forced_protocol != Some(Protocol::Http3) && self.can_try_h3_alt_svc() {
                if let Some(alt_port) =
                    h3::alt_svc::lookup(self.url.get().hostname, self.url.get().get_port_auto())
                {
                    if let Some(ctx) = h3::ClientContext::get_or_create() {
                        match h3::ClientContext::as_mut(ctx).connect(self, alt_port) {
                            Ok(()) => return,
                            Err((unsent, _)) => self = unsent,
                        }
                        self.flags.protocol = Protocol::Http1_1;
                    }
                    // engine init or the connect failed: fall through to TCP
                }
            }
        }

        // `can_offer_h2` refuses to advertise h2 when a JS `checkServerIdentity`
        // callback is set, so `protocol: "http2"` + callback would handshake and
        // then fail in `first_call` anyway. Fail up front instead.
        if self.flags.forced_protocol == Some(Protocol::Http2)
            && self.signals.get(signals::Field::CertErrors)
        {
            return self.fail(crate::Error::HTTP2Unsupported);
        }

        if self.flags.forced_protocol == Some(Protocol::Http3) {
            if is_h3_removed() {
                return self.fail(crate::Error::HTTP3Unsupported);
            }
            // h3 never routes through `check_server_identity`; refuse the
            // combination instead of silently skipping the JS callback.
            if self.signals.get(signals::Field::CertErrors) {
                return self.fail(crate::Error::HTTP3Unsupported);
            }
            // It resolves names by itself, too.
            if self.flags.asks_owner_for_addresses {
                return self.fail(crate::Error::HTTP3Unsupported);
            }
            if !IS_SSL {
                return self.fail(crate::Error::HTTP3Unsupported);
            }
            if self.http_proxy().is_some() || !self.unix_socket_path.is_empty() {
                return self.fail(crate::Error::HTTP3Unsupported);
            }
            if self.has_tls_options_unsupported_by_h3() {
                return self.fail(crate::Error::HTTP3Unsupported);
            }
            let Some(ctx) = h3::ClientContext::get_or_create() else {
                return self.fail(crate::Error::HTTP3Unsupported);
            };
            let port = self.url.get().get_port_auto();
            if let Err((unsent, err)) = h3::ClientContext::as_mut(ctx).connect(self, port) {
                unsent.fail(err);
            }
            return;
        }

        http_thread().connect::<IS_SSL>(self);
    }

    pub(crate) fn follow_redirect(mut self) {
        let result = self.begin_redirect();
        self.release_prev_url();
        match result {
            Ok(()) => self.start_next_hop(),
            Err(err) => self.fail(err),
        }
    }

    pub(crate) fn retry_from_h2(mut self) {
        self.h2_retries += 1;
        self.restart();
    }

    /// The server refused the stream with HTTP_1_1_REQUIRED. The request's redirects use HTTP/1.1 too.
    pub(crate) fn retry_over_http1(mut self) {
        self.flags.forced_protocol = Some(Protocol::Http1_1);
        self.restart();
    }

    /// The request lost its QUIC connection. If Alt-Svc routed it there and nothing was written yet, send it over TCP.
    pub(crate) fn h3_upgrade_failed(mut self, err: crate::Error) {
        if self.flags.forced_protocol == Some(Protocol::Http3)
            || self.state.request_stage != RequestStage::Pending
        {
            return self.fail(err);
        }
        self.flags.h3_alt_svc_failed = true;
        self.restart();
    }

    /// Starts the request over. Nothing of its body was consumed.
    fn restart(mut self) {
        self.flags.protocol = Protocol::Http1_1;
        let body = core::mem::replace(
            &mut self.state.original_request_body,
            HTTPRequestBody::Bytes(b""),
        );
        self.begin_attempt(body);
        self.connect();
    }

    /// All of the response has arrived, and its connection or stream has let go of the request.
    pub(crate) fn deliver(mut self) {
        self.carrier = Carrier::None;
        self.trace_request_stage();
        self.trace(|_| request_trace::Event::ResponseEnd);
        if !self.has_more() {
            return self.finish();
        }
        self.release_request_body();
        self.custom_ssl_ctx = None;
        if self.streams_response_body() {
            self.send_partial_result();
        }
        if self.signals.is_receive_paused() {
            self.state.decoded_body = bun_core::MutableString::default();
        }
        self.hold();
    }

    fn resume_held(mut self) {
        if self.state.flags.waiting_for == Some(WaitingFor::NextHopHeaders) {
            return self.resume_redirect();
        }
        match self.send_held_body() {
            Ok(Progress::Ended) => self.finish(),
            Ok(Progress::Waiting) => self.hold(),
            Err(err) => self.fail(err),
        }
    }
}

/// Where a response stands once there is nothing more to report for now.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Progress {
    /// For the peer, the consumer or the next decode pass.
    Waiting,
    /// Only the last result is left.
    Ended,
}

impl<'a> HTTPClient<'a> {
    /// Body length for `Content-Length` — the compressed length once
    /// [`compress_body_for_send`] has run, otherwise the original.
    #[inline]
    fn body_len_for_send(&self) -> usize {
        if self.state.flags.body_compressed {
            self.compressed_body_len
        } else {
            self.state.original_request_body.len()
        }
    }

    /// Lazy one-shot request-body compression at write time. Re-seats
    /// `state.request_body` (the send cursor) to the compressed bytes;
    /// `state.original_request_body` stays as the original uncompressed slice
    /// so redirects/retries can re-compress from it. When `into_shared` and
    /// the bound fits, the cursor borrows `CompressorState::shared_buffer` —
    /// callers must [`spill_compressed_body`] before returning to the event
    /// loop with bytes left to send. Idempotent per attempt via
    /// `state.flags.body_compressed`.
    ///
    /// [`spill_compressed_body`]: Self::spill_compressed_body
    pub(crate) fn compress_body_for_send(&mut self, into_shared: bool) -> crate::Result<()> {
        let Some(opt) = self.compress else {
            return Ok(());
        };
        if self.state.flags.body_compressed {
            return Ok(());
        }
        let HTTPRequestBody::Bytes(input) = self.state.original_request_body else {
            return Ok(());
        };
        if input.is_empty() {
            return Ok(());
        }

        let deflater = http_thread().deflater();
        let out =
            compress_body::compress_into(deflater, input, &opt, &mut self.compressed_request_body)?;
        let slice: &[u8] = match out {
            compress_body::CompressOutput::Shared(n) if into_shared => &deflater.shared_buffer[..n],
            compress_body::CompressOutput::Shared(n) => {
                self.compressed_request_body
                    .extend_from_slice(&deflater.shared_buffer[..n]);
                self.compressed_request_body.as_slice()
            }
            compress_body::CompressOutput::Spilled => self.compressed_request_body.as_slice(),
        };
        self.compressed_body_len = slice.len();
        // The `Vec` is next rewritten only once `init()` has re-seated this cursor.
        self.state.request_body = bun_ptr::RawSlice::new(slice);
        self.state.flags.body_compressed = true;
        Ok(())
    }

    /// Copy any unsent compressed bytes still borrowing `shared_buffer` into
    /// `compressed_request_body` and re-seat the cursor. No-op when the cursor
    /// already points at the Vec (or is empty).
    fn spill_compressed_body(&mut self) {
        if !self.state.flags.body_compressed
            || !self.compressed_request_body.is_empty()
            || self.state.request_body.is_empty()
        {
            return;
        }
        self.compressed_request_body
            .extend_from_slice(self.state.request_body.slice());
        self.state.request_body = bun_ptr::RawSlice::new(self.compressed_request_body.as_slice());
    }

    fn estimated_request_header_byte_length(&self) -> usize {
        let mut count: usize = 0;
        for head in self.header_entries.items_name() {
            count += head.length as usize;
        }
        for value in self.header_entries.items_value() {
            count += value.length as usize;
        }
        count
    }

    /// Call after each write that advances `request_sent_len` through `head`.
    fn hold_partial_request_head(&mut self, head: &[u8]) {
        let held = &mut self.state.partial_request_head;
        if self.state.request_sent_len >= head.len() {
            *held = Vec::new();
        } else if held.is_empty() {
            held.extend_from_slice(head);
        }
    }

    // This exists as a separate function to reduce the amount of time the request body buffer is kept around.
    #[inline(never)]
    fn send_initial_request_payload<const IS_FIRST_CALL: bool, const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> crate::Result<InitialRequestPayloadResult> {
        self.compress_body_for_send(true)?;

        let mut temporary_send_buffer = self.get_request_body_send_buffer();

        if !self.state.partial_request_head.is_empty() {
            temporary_send_buffer.extend_from_slice(&self.state.partial_request_head);
        } else {
            let writer = &mut temporary_send_buffer; // Vec<u8> impls bun_io::Write

            let mut buffer = RequestBuffer::default();
            let (request, this) = self.build_request(&mut buffer);

            if this.http_proxy().is_some() {
                if this.url.get().is_https() {
                    bun_core::scoped_log!(fetch, "start proxy tunneling (https proxy)");
                    // DO the tunneling!
                    self.flags.proxy_tunneling = true;
                    write_proxy_connect(writer, self);
                } else {
                    bun_core::scoped_log!(fetch, "start proxy request (http proxy)");
                    // HTTP do not need tunneling with CONNECT just a slightly different version of the request
                    write_proxy_request(writer, &request, this);
                }
            } else {
                bun_core::scoped_log!(fetch, "normal request");
                write_request(writer, &request);
            }
        }

        let headers_len = temporary_send_buffer.len();
        if !self.request_body().is_empty()
            && temporary_send_buffer.capacity() - temporary_send_buffer.len() > 0
            && !self.flags.proxy_tunneling
        {
            let spare = temporary_send_buffer.capacity() - temporary_send_buffer.len();
            let wrote = spare.min(self.request_body().len());
            debug_assert!(wrote > 0);
            temporary_send_buffer.extend_from_slice(&self.request_body()[0..wrote]);
        }

        let to_send = &temporary_send_buffer[self.state.request_sent_len..];
        // The socket can be dead here: on_handshake → on_writable runs while
        // draining buffered TLS bytes, and a write on the outer connection in
        // proxy.on_writable (or a close fired from the SSL wrapper's flush)
        // can mark the socket closed/shut down before we reach this point.
        // Writing to it would return 0 and the request would hang at
        // Headers forever. Surface ConnectionClosed so the caller's
        // close_and_fail runs.
        if socket.is_closed() || socket.is_shutdown() {
            return Err(crate::Error::ConnectionClosed);
        }
        let amount = write_to_socket::<IS_SSL>(socket, to_send)?;
        self.state.request_sent_len += amount;
        self.hold_partial_request_head(&temporary_send_buffer[..headers_len]);
        if IS_FIRST_CALL {
            if amount == 0 {
                // don't worry about it
                self.spill_compressed_body();
                return Ok(InitialRequestPayloadResult {
                    has_sent_headers: self.state.request_sent_len >= headers_len,
                    has_sent_body: false,
                    try_sending_more_data: false,
                });
            }
        }

        let has_sent_headers = self.state.request_sent_len >= headers_len;

        if has_sent_headers && self.verbose != HTTPVerboseLevel::None {
            let mut buffer = RequestBuffer::default();
            let (request, this) = self.build_request(&mut buffer);
            print_request(
                Protocol::Http1_1,
                &request,
                this.url.get().href,
                !this.rejects_unauthorized(Peer::Target),
                this.request_body(),
                this.verbose == HTTPVerboseLevel::Curl,
            );
        }

        if has_sent_headers && !self.request_body().is_empty() {
            self.state.request_body = bun_ptr::RawSlice::new(
                &self.state.request_body.slice()[self.state.request_sent_len - headers_len..],
            );
        }

        let has_sent_body = if matches!(self.state.original_request_body, HTTPRequestBody::Bytes(_))
        {
            self.request_body().is_empty()
        } else {
            false
        };

        self.spill_compressed_body();

        Ok(InitialRequestPayloadResult {
            has_sent_headers,
            has_sent_body,
            try_sending_more_data: amount == to_send.len() && (!has_sent_body || !has_sent_headers),
        })
    }

    /// Keeps the [`RequestBuffer`] out of `on_writable`'s frame.
    #[inline(never)]
    fn write_tunneled_request(&mut self, writer: &mut Vec<u8>) {
        write_request(writer, &self.build_request(&mut RequestBuffer::default()).0);
    }

    /// From the producer of this request's stream body; a no-op once that body was dropped.
    pub(crate) fn on_request_stream_message<const IS_SSL: bool>(
        &mut self,
        message: http_thread::WriteMessageType,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        if socket.is_closed() || socket.is_shutdown() {
            return Continue(());
        }
        let HTTPRequestBody::Stream(stream) = &mut self.state.original_request_body else {
            return Continue(());
        };
        if message == http_thread::WriteMessageType::LengthMismatch {
            return self.close_and_fail::<IS_SSL>(crate::Error::RequestBodyLengthMismatch, socket);
        }
        stream.ended = message == http_thread::WriteMessageType::End;
        let sent_len = self.state.request_sent_len;
        self.flush_stream::<IS_SSL>(socket, None)?;
        if self.state.request_sent_len != sent_len && !self.state.flags.receive_paused {
            self.set_timeout(&socket);
        }
        Continue(())
    }

    /// [`Self::write_to_stream_using_buffer`] through a tunnel.
    fn write_to_tunnel(
        proxy: &ProxyTunnel,
        lent_wrapper: Option<&SSLWrapper>,
        request_sent_len: &mut usize,
        socket: proxy_tunnel::OuterSocket,
        buffer: &mut bun_io::StreamBuffer,
    ) -> Result<bool, TunnelClosed> {
        if proxy.holds_refused_ciphertext(lent_wrapper) {
            return Ok(true);
        }
        let pending = buffer.slice().len();
        if pending > 0 {
            let Some(n) = proxy.write(socket, lent_wrapper, buffer.slice())? else {
                return Ok(true);
            };
            *request_sent_len += n;
            buffer.cursor += n;
            if n < pending {
                return Ok(true);
            }
            buffer.reset();
        }
        Ok(false)
    }

    /// Write buffered data to the socket returning true if there is backpressure
    fn write_to_stream_using_buffer<const IS_SSL: bool>(
        request_sent_len: &mut usize,
        socket: HttpSocket<IS_SSL>,
        buffer: &mut bun_io::StreamBuffer,
    ) -> crate::Result<bool> {
        let to_send_len = buffer.slice().len();
        if to_send_len > 0 {
            let amount = write_to_socket::<IS_SSL>(socket, buffer.slice())?;
            *request_sent_len += amount;
            buffer.cursor += amount;
            if amount < to_send_len {
                // failed to send everything so we have backpressure
                return Ok(true);
            }
            if buffer.is_empty() {
                buffer.reset();
            }
        }
        // no data to send so we are done
        Ok(false)
    }

    pub(crate) fn flush_stream<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
        lent_wrapper: Option<&SSLWrapper>,
    ) -> ControlFlow<NextStep> {
        bun_core::scoped_log!(fetch, "flushStream");
        // Never write body bytes before the request headers: drain_queued_writes can
        // reach this via the not-yet-opened socket connect() records as the carrier,
        // and request_sent_len still indexes headers. on_writable's Body arm re-flushes.
        if !matches!(
            self.state.request_stage,
            RequestStage::Body | RequestStage::ProxyBody
        ) {
            return Continue(());
        }
        let upgrade_state = self.flags.upgrade_state;
        let HTTPRequestBody::Stream(stream) = &self.state.original_request_body else {
            return Continue(());
        };
        if upgrade_state == HTTPUpgradeState::Pending {
            // cannot drain yet, upgrade is waiting for upgrade
            return Continue(());
        }
        let ended = stream.ended;
        let Some(stream_buffer) = stream.buffer.as_ref() else {
            return Continue(());
        };
        let mut locked = stream_buffer.lock();
        let was_empty = locked.is_empty();
        if was_empty && ended {
            // nothing is buffered and the stream is done so we just release and detach
            //
            // An earlier flush already drained the terminating 0\r\n\r\n, so
            // the request message is complete. Mark the stage Done for the
            // keep-alive / redirect pooling gates, matching the
            // `ended && !has_backpressure` exit below.
            self.state.request_stage = RequestStage::Done;
            drop(locked);
            self.request_stream_detach();
            if upgrade_state == HTTPUpgradeState::Upgraded {
                // for upgraded connections we need to shutdown the socket to signal the end of the connection
                // otherwise the client will wait forever for the connection to be closed
                socket.shutdown();
            }
            return Continue(());
        }

        // to simplify things here the buffer contains the raw data we just need to flush to the socket it
        let sent_len = &mut self.state.request_sent_len;
        let buffer = &mut *locked;
        let result = match &self.proxy_tunnel {
            None => Self::write_to_stream_using_buffer::<IS_SSL>(sent_len, socket, buffer),
            Some(_) if socket.is_closed() || socket.is_shutdown() => {
                Err(crate::Error::ConnectionClosed)
            }
            Some(proxy) => {
                match Self::write_to_tunnel(proxy, lent_wrapper, sent_len, socket.into(), buffer) {
                    Ok(has_backpressure) => Ok(has_backpressure),
                    Err(TunnelClosed) => {
                        drop(locked);
                        return self.on_proxy_tunnel_close(TransportEnd::Failed, socket);
                    }
                }
            }
        };
        let has_backpressure = match result {
            Ok(b) => b,
            Err(err) => {
                // we got some critical error so we need to fail and close the connection
                drop(locked);
                self.request_stream_detach();
                return self.close_and_fail::<IS_SSL>(err, socket);
            }
        };

        if has_backpressure {
            // we have backpressure so just release the buffer and wait for onWritable
            drop(locked);
        } else {
            if ended {
                // done sending everything so we can release the buffer and detach the stream
                self.state.request_stage = RequestStage::Done;
                drop(locked);
                self.request_stream_detach();
                if upgrade_state == HTTPUpgradeState::Upgraded {
                    // for upgraded connections we need to shutdown the socket to signal the end of the connection
                    // otherwise the client will wait forever for the connection to be closed
                    socket.shutdown();
                }
            } else {
                // only report drain if we send everything and previous we had something to send
                if !was_empty && locked.is_empty() {
                    self.owner.reborrow().on_drain();
                }
                // release the buffer so main thread can use it to send more data
                drop(locked);
            }
        }
        Continue(())
    }

    /// Re-borrow `state.original_request_body` and detach the stream variant.
    /// Factored out so [`flush_stream`] can drop its body borrow before
    /// calling `&mut self` methods, then re-acquire only for the detach.
    #[inline]
    fn request_stream_detach(&mut self) {
        if let HTTPRequestBody::Stream(stream) = &mut self.state.original_request_body {
            stream.buffer = None;
        }
    }

    pub(crate) fn on_writable<const IS_FIRST_CALL: bool, const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
        lent_wrapper: Option<&SSLWrapper>,
    ) -> ControlFlow<NextStep> {
        if self.signals.get(signals::Field::Aborted) {
            return self.close_and_abort::<IS_SSL>(socket);
        }

        if FeatureFlags::IS_FETCH_PRECONNECT_SUPPORTED {
            if self.flags.is_preconnect_only {
                return self.on_preconnect::<IS_SSL>(socket);
            }
        }

        if let Some(proxy) = &self.proxy_tunnel {
            let Ok(sent_more) = proxy.on_writable(socket.into(), lent_wrapper) else {
                return self.on_proxy_tunnel_close(TransportEnd::Failed, socket);
            };
            if sent_more && !self.state.flags.receive_paused {
                self.set_timeout(&socket);
            }
        }

        // Parked until the JS `checkServerIdentity` callback approves the peer
        // certificate: write no HTTP data. Kept below the tunnel flush so the
        // handshake's final flight still reaches the wire while parked.
        if self.state.flags.waiting_for == Some(WaitingFor::CertCheck) {
            return Continue(());
        }

        match self.state.request_stage {
            RequestStage::Pending | RequestStage::Headers | RequestStage::Opened => {
                bun_core::scoped_log!(fetch, "sendInitialRequestPayload");
                self.set_timeout(&socket);
                let result =
                    match self.send_initial_request_payload::<IS_FIRST_CALL, IS_SSL>(socket) {
                        Ok(r) => r,
                        Err(err) => {
                            return self.close_and_fail::<IS_SSL>(err, socket);
                        }
                    };
                let has_sent_headers = result.has_sent_headers;
                let has_sent_body = result.has_sent_body;
                let try_sending_more_data = result.try_sending_more_data;

                if has_sent_headers && has_sent_body {
                    // has_sent_body is only ever true for a Bytes body, so the whole request is out.
                    self.state.request_stage = if self.flags.proxy_tunneling {
                        RequestStage::ProxyHandshake
                    } else {
                        RequestStage::Done
                    };
                    return Continue(());
                }

                if has_sent_headers {
                    if self.flags.proxy_tunneling {
                        self.state.request_stage = RequestStage::ProxyHandshake;
                    } else {
                        self.state.request_stage = RequestStage::Body;
                        if self.flags.is_streaming_request_body {
                            // lets signal to start streaming the body
                            self.progress_update::<IS_SSL>(socket)?;
                        }
                    }
                    debug_assert!(
                        // we should have leftover data OR we use sendfile/stream
                        (matches!(self.state.original_request_body, HTTPRequestBody::Bytes(_))
                            && !self.request_body().is_empty())
                            || matches!(
                                self.state.original_request_body,
                                HTTPRequestBody::Sendfile(_) | HTTPRequestBody::Stream(_)
                            )
                    );

                    // we sent everything, but there's some body left over
                    if try_sending_more_data {
                        return self.on_writable::<false, IS_SSL>(socket, lent_wrapper);
                    }
                } else {
                    self.state.request_stage = RequestStage::Headers;
                }
            }
            RequestStage::Body => {
                bun_core::scoped_log!(fetch, "send body");
                if !self.state.flags.receive_paused {
                    self.set_timeout(&socket);
                }

                match &mut self.state.original_request_body {
                    HTTPRequestBody::Bytes(_) => {
                        let to_send = self.request_body();
                        if !to_send.is_empty() {
                            let sent = match write_to_socket::<IS_SSL>(socket, to_send) {
                                Ok(s) => s,
                                Err(err) => {
                                    return self.close_and_fail::<IS_SSL>(err, socket);
                                }
                            };

                            self.state.request_sent_len += sent;
                            self.state.request_body =
                                bun_ptr::RawSlice::new(&self.state.request_body.slice()[sent..]);
                        }

                        if self.request_body().is_empty() {
                            self.state.request_stage = RequestStage::Done;
                            return Continue(());
                        }
                    }
                    HTTPRequestBody::Stream(_) => {
                        // flush without adding any new data
                        return self.flush_stream::<IS_SSL>(socket, lent_wrapper);
                    }
                    HTTPRequestBody::Sendfile(sendfile) => {
                        // sendfile(2) can't write through TLS, and XNU's can sleep uninterruptibly when mbufs run out.
                        let copy = IS_SSL || cfg!(target_os = "macos");
                        let status = if copy {
                            sendfile.write_copy(|chunk| write_to_socket::<IS_SSL>(socket, chunk))
                        } else {
                            // sendfile.write() takes the raw fd, not the socket handle.
                            sendfile.write(socket.fd())
                        };
                        match status {
                            crate::send_file::Status::Done => {
                                self.state.request_stage = RequestStage::Done;
                                return Continue(());
                            }
                            // A short `socket.write()` already polls for writable.
                            crate::send_file::Status::Again if copy => {}
                            crate::send_file::Status::Again => {
                                uws::SocketTCP::from_any(socket.socket)
                                    .mark_needs_more_for_sendfile();
                            }
                            crate::send_file::Status::Err(crate::Error::Sys(
                                errno @ (bun_errno::SystemErrno::EPIPE
                                | bun_errno::SystemErrno::ECONNRESET),
                            )) => stop_sending(socket, errno as i32),
                            crate::send_file::Status::Err(err) => {
                                return self.close_and_fail::<IS_SSL>(err, socket);
                            }
                        }
                    }
                }
            }
            RequestStage::ProxyBody => {
                bun_core::scoped_log!(fetch, "send proxy body");
                if let Some(proxy) = &self.proxy_tunnel {
                    if !self.state.original_request_body.is_stream()
                        && !self.state.flags.receive_paused
                    {
                        self.set_timeout(&socket);
                    }
                    match &mut self.state.original_request_body {
                        HTTPRequestBody::Bytes(_) => {
                            let to_send = self.state.request_body;
                            // just wait and retry when onWritable!
                            let Some(sent) =
                                self.write_to_proxy_tunnel(socket, lent_wrapper, to_send.slice())?
                            else {
                                return Continue(());
                            };

                            self.state.request_sent_len += sent;
                            self.state.request_body =
                                bun_ptr::RawSlice::new(&self.state.request_body.slice()[sent..]);

                            if self.request_body().is_empty() {
                                self.state.request_stage = RequestStage::Done;
                                return Continue(());
                            }
                        }
                        HTTPRequestBody::Stream(_) => {
                            return self.flush_stream::<IS_SSL>(socket, lent_wrapper);
                        }
                        HTTPRequestBody::Sendfile(sendfile) => {
                            let mut closed = false;
                            let status = sendfile.write_copy(|chunk| {
                                if proxy.holds_refused_ciphertext(lent_wrapper) {
                                    return Ok(0);
                                }
                                let written = proxy.write(socket.into(), lent_wrapper, chunk);
                                closed = written.is_err();
                                Ok(written.map_err(|_| Error::ConnectionClosed)?.unwrap_or(0))
                            });
                            if closed {
                                return self.on_proxy_tunnel_close(TransportEnd::Failed, socket);
                            }
                            match status {
                                crate::send_file::Status::Done => {
                                    self.state.request_stage = RequestStage::Done;
                                    return Continue(());
                                }
                                crate::send_file::Status::Err(err) => {
                                    return self.close_and_fail::<IS_SSL>(err, socket);
                                }
                                crate::send_file::Status::Again => {}
                            }
                        }
                    }
                }
            }
            RequestStage::ProxyHeaders => {
                bun_core::scoped_log!(fetch, "send proxy headers");
                if self.proxy_tunnel.is_some() {
                    self.set_timeout(&socket);
                    // Proxy-tunnel writes can be partial across event-loop ticks
                    // — compress straight into the Vec.
                    if let Err(e) = self.compress_body_for_send(false) {
                        return self.close_and_fail::<IS_SSL>(e, socket);
                    }
                    let mut temporary_send_buffer: Vec<u8> = Vec::with_capacity(16 * 1024);
                    if !self.state.partial_request_head.is_empty() {
                        temporary_send_buffer.extend_from_slice(&self.state.partial_request_head);
                    } else {
                        self.write_tunneled_request(&mut temporary_send_buffer);
                    }

                    let headers_len = temporary_send_buffer.len();
                    if !self.request_body().is_empty()
                        && temporary_send_buffer.capacity() - temporary_send_buffer.len() > 0
                    {
                        let spare = temporary_send_buffer.capacity() - temporary_send_buffer.len();
                        let wrote = spare.min(self.request_body().len());
                        debug_assert!(wrote > 0);
                        temporary_send_buffer.extend_from_slice(&self.request_body()[0..wrote]);
                    }

                    let to_send = &temporary_send_buffer[self.state.request_sent_len..];
                    // Same reasoning as send_initial_request_payload: the
                    // inner TLS handshake can complete from buffered bytes
                    // after the outer proxy socket is already gone (or
                    // proxy.on_writable above marked it dead). Writing into
                    // the tunnel would succeed at the SSL layer and buffer
                    // forever on a dead outer socket.
                    if socket.is_closed() || socket.is_shutdown() {
                        return self
                            .close_and_fail::<IS_SSL>(crate::Error::ConnectionClosed, socket);
                    }
                    // just wait and retry when onWritable!
                    let Some(amount) = self.write_to_proxy_tunnel(socket, lent_wrapper, to_send)?
                    else {
                        return Continue(());
                    };

                    if IS_FIRST_CALL {
                        if amount == 0 {
                            // don't worry about it
                            bun_core::scoped_log!(fetch, "is_first_call and amount == 0");
                            return Continue(());
                        }
                    }

                    self.state.request_sent_len += amount;
                    let has_sent_headers = self.state.request_sent_len >= headers_len;
                    self.hold_partial_request_head(&temporary_send_buffer[..headers_len]);

                    if has_sent_headers && !self.request_body().is_empty() {
                        self.state.request_body = bun_ptr::RawSlice::new(
                            &self.state.request_body.slice()
                                [self.state.request_sent_len - headers_len..],
                        );
                    }

                    // Match send_initial_request_payload: a Stream/Sendfile
                    // body has an empty `request_body()` buffer at this
                    // point, which does not mean the body is sent.
                    let has_sent_body =
                        if matches!(self.state.original_request_body, HTTPRequestBody::Bytes(_)) {
                            self.request_body().is_empty()
                        } else {
                            false
                        };

                    if has_sent_headers && has_sent_body {
                        self.state.request_stage = RequestStage::Done;
                        return Continue(());
                    }

                    if has_sent_headers {
                        self.state.request_stage = RequestStage::ProxyBody;
                        if self.flags.is_streaming_request_body {
                            // lets signal to start streaming the body
                            self.progress_update::<IS_SSL>(socket)?;
                        }
                        debug_assert!(
                            // leftover bytes OR stream/sendfile (whose body
                            // buffer is empty here; the body flows via
                            // flush_stream in the ProxyBody arm)
                            (matches!(self.state.original_request_body, HTTPRequestBody::Bytes(_))
                                && !self.request_body().is_empty())
                                || matches!(
                                    self.state.original_request_body,
                                    HTTPRequestBody::Sendfile(_) | HTTPRequestBody::Stream(_)
                                )
                        );

                        // we sent everything, but there's some body leftover
                        if amount == to_send.len() {
                            return self.on_writable::<false, IS_SSL>(socket, lent_wrapper);
                        }
                    } else {
                        self.state.request_stage = RequestStage::ProxyHeaders;
                    }
                }
            }
            _ => {}
        }
        Continue(())
    }

    /// The JS-side `checkServerIdentity` callback approved the peer
    /// certificate: unpark and write the request that
    /// `on_writable` has been holding back since the handshake completed.
    pub(crate) fn resume_after_cert_check<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        if self.state.flags.waiting_for != Some(WaitingFor::CertCheck)
            || socket.is_closed()
            || socket.is_shutdown()
        {
            // Never parked, or already resumed/reset by a redirect.
            return Continue(());
        }
        bun_core::scoped_log!(fetch, "resumeAfterCertCheck");
        self.state.flags.waiting_for = None;
        self.on_writable::<true, IS_SSL>(socket, None)
    }

    pub(crate) fn close_and_fail<const IS_SSL: bool>(
        &mut self,
        err: crate::Error,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        bun_core::scoped_log!(fetch, "closeAndFail: {:?}", err);
        let has_body = self.state.original_request_body.len() > 0;
        if matches!(err, crate::Error::Aborted)
            && has_body
            && self.is_request_fully_sent()
            && self.proxy_tunnel.is_none()
        {
            GenHttpContext::<IS_SSL>::terminate_socket_after_fin(socket);
        } else if cfg!(target_os = "macos") && has_body {
            GenHttpContext::<IS_SSL>::fail_socket(socket);
        } else {
            GenHttpContext::<IS_SSL>::terminate_socket(socket);
        }
        self.fail(err)
    }

    fn start_proxy_handshake<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
        start_payload: &[u8],
    ) -> ControlFlow<NextStep> {
        bun_core::scoped_log!(fetch, "startProxyHandshake");
        ProxyTunnel::start::<IS_SSL>(self, socket, start_payload)
    }

    /// `None` until the head is complete.
    fn parse_response_head<'d>(
        &mut self,
        mut incoming_data: &'d [u8],
    ) -> bun_http1::Result<Option<(Response, &'d [u8])>> {
        bun_core::scoped_log!(
            fetch,
            "handleOnDataHeader data: {}",
            BStr::new(incoming_data)
        );
        let options = HeadOptions {
            // Not `MAX_HTTP_HEADER_SIZE`: 16 KB rejects responses with a large `Location` or `Set-Cookie`.
            max_len: 1024 * 1024,
            // Same as node:http's client.
            max_headers: 1000,
            max_interim_len: usize::MAX,
            // For `store_metadata`.
            spare_capacity: self.url.get().href.len(),
        };

        // The end of the previous response can arrive after this request went out: a repeated last chunk, an empty line.
        if self.allow_retry && self.state.response_parser.received_len() == 0 {
            incoming_data = strings::trim_left(incoming_data, b"0\r\n");
        }
        match self.state.response_parser.feed(incoming_data, options) {
            // Too short for a reply: the end of the previous one, from a peer that may close next.
            Err(bun_http1::Error::MalformedHead)
                if self.state.response_parser.received_len() < b"HTTP/1.1 200\r\n\r\n".len()
                    && self.retries_on_close() =>
            {
                Ok(None)
            }
            fed => fed,
        }
    }

    pub(crate) fn handle_on_data_headers<const IS_SSL: bool>(
        &mut self,
        incoming_data: &[u8],
        socket: HttpSocket<IS_SSL>,
        lent_wrapper: Option<&SSLWrapper>,
    ) -> ControlFlow<NextStep> {
        let (mut response, to_read) = match self.parse_response_head(incoming_data) {
            Ok(Some(parsed)) => parsed,
            // Does not re-arm the idle timer; see [`IDLE_TIMEOUT_SECONDS`].
            Ok(None) => return Continue(()),
            Err(e) => {
                return self.close_and_fail::<IS_SSL>(e.into(), socket);
            }
        };

        // A proxy that answers CONNECT with 101 refused the tunnel.
        if response.status_code == 101 && !self.is_reading_connect_reply() {
            if self.flags.upgrade_state == HTTPUpgradeState::None {
                return self.close_and_fail::<IS_SSL>(crate::Error::UnrequestedUpgrade, socket);
            }
            self.flags.upgrade_state = HTTPUpgradeState::Upgraded;
            self.flush_stream::<IS_SSL>(socket, lent_wrapper)?;
        }

        let head = match self.handle_response_metadata(&mut response) {
            Ok(s) => s,
            Err(err) => {
                return self.close_and_fail::<IS_SSL>(err, socket);
            }
        };
        // Headers complete: start the body-idle window fresh (see [`IDLE_TIMEOUT_SECONDS`]).
        self.set_timeout(&socket);

        if head != HeaderResult::HasBody {
            if !to_read.is_empty() {
                self.state.flags.allow_keepalive = false;
            }
            if head == HeaderResult::Redirect {
                self.release_socket::<IS_SSL>(socket, true);
                return Break(NextStep::FollowRedirect);
            }
            // this means that the request ended
            self.store_metadata(response);
            // if is chuncked but no body is expected we mark the last chunk
            self.state.flags.received_last_chunk = true;
            // if is not we ignore the content_length
            self.state.content_length = Some(0);
            return self.progress_update::<IS_SSL>(socket);
        }

        if self.is_reading_connect_reply() {
            return self.start_proxy_handshake::<IS_SSL>(socket, to_read);
        }

        self.store_metadata(response);

        if to_read.is_empty() {
            // no body data yet, but we can report the headers
            if self.signals.get(signals::Field::HeaderProgress) {
                return self.progress_update::<IS_SSL>(socket);
            }
            return Continue(());
        }

        if self.state.response_stage == ResponseStage::Body {
            let report_progress = match self.handle_response_body(to_read, true) {
                Ok(b) => b,
                Err(err) => {
                    return self.close_and_fail::<IS_SSL>(err, socket);
                }
            };

            if report_progress {
                return self.progress_update::<IS_SSL>(socket);
            }
        } else if self.state.response_stage == ResponseStage::BodyChunk {
            let report_progress = match self.handle_response_body_chunked_encoding(to_read) {
                Ok(b) => b,
                Err(err) => {
                    return self.close_and_fail::<IS_SSL>(err, socket);
                }
            };

            if report_progress {
                return self.progress_update::<IS_SSL>(socket);
            }
        }

        // if not reported we report partially now
        if self.signals.get(signals::Field::HeaderProgress) {
            return self.progress_update::<IS_SSL>(socket);
        }
        Continue(())
    }

    pub(crate) fn on_data<const IS_SSL: bool>(
        &mut self,
        incoming_data: &[u8],
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        bun_core::scoped_log!(fetch, "onData {}", incoming_data.len());
        if self.signals.get(signals::Field::Aborted) {
            return self.close_and_abort::<IS_SSL>(socket);
        }

        if self.proxy_tunnel.is_some() {
            // Body phase only, mirroring the non-proxy dispatch below (header
            // phase is an absolute deadline; see [`IDLE_TIMEOUT_SECONDS`]).
            if matches!(
                self.state.response_stage,
                ResponseStage::Body | ResponseStage::BodyChunk
            ) && !self.state.flags.receive_paused
            {
                self.set_timeout(&socket);
            }
            return ProxyTunnel::receive(self, socket, incoming_data);
        }

        // While parked waiting for the JS `checkServerIdentity` verdict, no
        // request has been written, so any data is unexpected. Must stay below
        // the proxy_tunnel dispatch above: a tunneled target's raw inner-TLS
        // records must keep reaching the SSLWrapper while parked.
        if self.state.flags.waiting_for == Some(WaitingFor::CertCheck) {
            return self.close_and_fail::<IS_SSL>(crate::Error::UnexpectedData, socket);
        }

        match self.state.response_stage {
            ResponseStage::Pending | ResponseStage::Headers => {
                return self.handle_on_data_headers::<IS_SSL>(incoming_data, socket, None);
            }
            ResponseStage::Body => {
                if !self.state.flags.receive_paused {
                    self.set_timeout(&socket);
                }

                let report_progress = match self.handle_response_body(incoming_data, false) {
                    Ok(b) => b,
                    Err(err) => {
                        return self.close_and_fail::<IS_SSL>(err, socket);
                    }
                };

                if report_progress {
                    return self.progress_update::<IS_SSL>(socket);
                }
                self.maybe_pause_receive(socket);
            }
            ResponseStage::BodyChunk => {
                if !self.state.flags.receive_paused {
                    self.set_timeout(&socket);
                }

                let report_progress =
                    match self.handle_response_body_chunked_encoding(incoming_data) {
                        Ok(b) => b,
                        Err(err) => {
                            return self.close_and_fail::<IS_SSL>(err, socket);
                        }
                    };

                if report_progress {
                    return self.progress_update::<IS_SSL>(socket);
                }
                self.maybe_pause_receive(socket);
            }
            _ => {
                return self.close_and_fail::<IS_SSL>(crate::Error::UnexpectedData, socket);
            }
        }
        Continue(())
    }

    pub(crate) fn close_and_abort<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        self.close_and_fail::<IS_SSL>(crate::Error::Aborted, socket)
    }

    /// The leader of a coalesced cold connect has learned the ALPN outcome (or
    /// failed). Dispatch every waiter accordingly.
    fn resolve_pending_h2(&mut self, resolution: PendingH2Resolution<'_>) {
        let Some(pc_ptr) = self.pending_h2.take() else {
            return;
        };
        // `pc_ptr` is a backref into the context's `pending_h2_connects` Vec,
        // set in `HTTPContext::connect`; unregister_from swaps the owning Box
        // out so we can iterate and drop it here.
        let Some(pc) = h2::PendingConnect::unregister_from(
            pc_ptr.as_ptr(),
            Self::ssl_ctx_mut(self.get_ssl_ctx::<true>()),
        ) else {
            return;
        };

        for mut waiter in pc.waiters {
            if waiter.signals.get(signals::Field::Aborted) {
                waiter.fail(crate::Error::Aborted);
                continue;
            }
            match resolution {
                PendingH2Resolution::H2(session) => session.clone().enqueue(waiter),
                PendingH2Resolution::H1 => {
                    // ALPN selected http/1.1 on the leader's handshake; an
                    // h2-pinned waiter would just open a fresh TLS connection
                    // and fail the same way, so fail it here instead of burning
                    // another handshake.
                    if waiter.flags.forced_protocol == Some(Protocol::Http2) {
                        waiter.fail(crate::Error::HTTP2Unsupported);
                        continue;
                    }
                    // Pin to h1 so this `connect` doesn't register a fresh
                    // PendingConnect that the rest of this loop would re-coalesce
                    // onto (which would serialise N cold fetches into N
                    // sequential handshakes). The origin already chose h1 once.
                    waiter.flags.forced_protocol = Some(Protocol::Http1_1);
                    waiter.connect();
                }
                // The first waiter becomes the new leader; the rest re-coalesce
                // onto it via the normal PendingConnect path.
                PendingH2Resolution::LeaderFailed => waiter.connect(),
            }
        }
    }

    fn fail(&mut self, err: crate::Error) -> ControlFlow<NextStep> {
        self.record_failure(err);
        Break(NextStep::Finish)
    }

    fn record_failure(&mut self, err: crate::Error) {
        self.resolve_pending_h2(PendingH2Resolution::LeaderFailed);

        self.proxy_tunnel = None;
        self.state.fail.get_or_insert(err);
    }

    pub(crate) fn store_metadata(&mut self, mut response: Response) {
        let href = self.url.get().href;
        let buf = &mut response.headers.buf;
        let url = StringPointer {
            offset: buf.len() as u32,
            length: href.len() as u32,
        };
        buf.reserve_exact(href.len());
        buf.extend_from_slice(href);
        self.state.metadata = Some(HTTPResponseMetadata { response, url });
    }

    /// The idle timeout to arm for this request, in seconds (0 = disabled):
    /// the per-request `fetch({ timeout })` override when present, otherwise
    /// the global `BUN_CONFIG_HTTP_IDLE_TIMEOUT` default.
    #[inline]
    pub(crate) fn effective_idle_timeout_seconds(&self) -> c_uint {
        if self.flags.disable_timeout {
            return 0;
        }
        self.idle_timeout_seconds
            .unwrap_or_else(idle_timeout_seconds)
    }

    pub(crate) fn set_timeout<const IS_SSL: bool>(&self, socket: &HttpSocket<IS_SSL>) {
        // See `HTTPContext::take_request`.
        debug_assert!(!matches!(socket.socket, uws::InternalSocket::Connecting(_)));
        socket.set_timeout(self.effective_idle_timeout_seconds());
    }

    /// Otherwise the consumer takes `decoded_body` itself, with the last result.
    #[inline]
    fn streams_response_body(&self) -> bool {
        self.is_streaming_response_body || self.signals.has_backpressure()
    }

    /// `fetch()` and S3. The CLI's requests, which nothing aborts, decode what arrives in one go.
    #[inline]
    fn decodes_in_passes(&self) -> bool {
        self.state.encoding.is_compressed() && self.signals.can_abort()
    }

    /// Returns whether nobody will read the body. What is held of it goes, and the framing has already counted what arrived.
    fn drop_abandoned_body(&mut self) -> bool {
        let abandoned = self.signals.is_body_abandoned();
        if abandoned {
            self.state.drop_body();
        }
        abandoned
    }

    /// Decodes a turn's worth of what has arrived. Returns whether to report bytes.
    fn process_received_body(&mut self, is_final_chunk: bool) -> crate::Result<bool> {
        /// 4 MiB: a full read of ordinary text, so such bodies do not evict each other from the cache.
        const WHOLE_BODY_PASSES_PER_TURN: usize = 16;

        if self.drop_abandoned_body() {
            return Ok(false);
        }
        let unfinished = self.flags.unfinished_stream;
        if !self.decodes_in_passes() {
            return self
                .state
                .process_body_buffer(is_final_chunk, usize::MAX, unfinished);
        }
        // The resume that is due takes these bytes too.
        if self.holds_off_receiving() {
            self.state.flags.decompress_output_pending = true;
            return Ok(false);
        }
        let mut budget = signals::BODY_HIGH_WATER_MARK;
        if is_final_chunk && let Some(len) = self.state.exact_inflated_len() {
            if len < internal_state::WHOLE_INFLATE_BUDGET {
                budget = budget.max(len + 1);
            } else if self.signals.hold_for_consumer() {
                self.state.flags.decompress_output_pending = true;
                return Ok(false);
            } else if self.signals.wants_whole_body() {
                budget = internal_state::EXACT_SIZE_INFLATE_MAX;
            }
        }
        for _ in 0..WHOLE_BODY_PASSES_PER_TURN {
            let max_output = self.state.decoded_body.list.len() + budget;
            let has_bytes =
                self.state
                    .process_body_buffer(is_final_chunk, max_output, unfinished)?;
            if !self.state.has_pending_compressed() || !self.signals.wants_whole_body() {
                return Ok(has_bytes);
            }
            budget = signals::BODY_HIGH_WATER_MARK;
            self.state.flags.decompress_output_pending = false;
            if self.streams_response_body() {
                self.send_partial_result();
            }
        }
        self.state.flags.decompress_output_pending = true;
        self.schedule_next_pass();
        Ok(false)
    }

    /// Only a paused consumer asks for the rest of a held body.
    fn schedule_next_pass(&self) {
        if self.state.has_pending_compressed() && !self.signals.is_receive_paused() {
            HTTPThread::schedule_receive_resume(self.async_http_id);
        }
    }

    /// The consumer or the decoder is behind, so the transport should stop taking body bytes.
    #[inline]
    pub(crate) fn holds_off_receiving(&self) -> bool {
        self.state.has_pending_compressed() || self.signals.is_receive_paused()
    }

    pub(crate) fn maybe_pause_receive<const IS_SSL: bool>(&mut self, socket: HttpSocket<IS_SSL>) {
        if self.state.flags.receive_paused
            || self.flags.upgrade_state == HTTPUpgradeState::Upgraded
            || !self.holds_off_receiving()
            // Not `get_error()`: reading SO_ERROR clears it, and the reset would then look like a FIN.
            || socket.is_closed()
            || socket.is_shutdown()
        {
            return;
        }
        self.state.flags.receive_paused = true;
        socket.set_timeout(0);
        let _ = socket.pause_stream();
        bun_core::scoped_log!(fetch, "pause receive");
    }

    /// [`Self::send_held_body`] for a response that's still arriving on `socket`.
    fn resume_receive<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        match self.send_held_body() {
            // `progress_update` releases the socket when the last byte arrives.
            Ok(progress) => debug_assert!(progress == Progress::Waiting),
            Err(err) => return self.close_and_fail::<IS_SSL>(err, socket),
        }
        if self.holds_off_receiving() {
            self.maybe_pause_receive(socket);
        } else if core::mem::take(&mut self.state.flags.receive_paused) {
            // Even with an error or a shutdown latched: a FIN or RST that landed while the poll was paused only shows through the poll.
            if !socket.is_closed() {
                let _ = socket.resume_stream();
                bun_core::scoped_log!(fetch, "resume receive");
                self.set_timeout(&socket);
            }
        }
        Continue(())
    }

    /// The carrier ended the body with no bytes to go with it: a FIN, a tunnel's close, END_STREAM.
    fn end_body(&mut self, end: TransportEnd) -> crate::Result<()> {
        self.state.end_body(end);
        self.process_received_body(true).map(drop)
    }

    /// For an HTTP/1 connection that closes.
    pub(crate) fn end_body_on_close(&mut self, end: TransportEnd) -> crate::Result<()> {
        // A reset that `send()` reported first reads as a FIN.
        if !self.is_request_fully_sent() {
            return self.end_body(TransportEnd::Failed);
        }
        self.end_body(end)
    }

    /// Decodes the next piece of a held body. Returns whether there is an update to send.
    fn decode_held_body(&mut self) -> crate::Result<bool> {
        // A consumer that paused again gets another resume when it unpauses.
        let pumped = self.state.has_pending_compressed()
            && !self.signals.is_receive_paused()
            && !self.signals.get(signals::Field::Aborted);
        if pumped {
            self.state.flags.decompress_output_pending = false;
            self.process_received_body(self.state.is_done())?;
        }

        // A pump that ends the body has to say so even with no bytes (a stream trailer alone).
        let ended = pumped && !self.has_more();
        Ok(ended || (self.streams_response_body() && !self.state.decoded_body.list.is_empty()))
    }

    /// The consumer takes bytes again, the next pass is due, or `body_unread` changed.
    pub(crate) fn send_held_body(&mut self) -> crate::Result<Progress> {
        self.state.flags.is_consumer_known = true;
        self.hold_slot(self.needs_slot());
        if !self.decode_held_body()? {
            return Ok(Progress::Waiting);
        }
        if !self.has_more() {
            return Ok(Progress::Ended);
        }
        self.send_partial_result();
        Ok(Progress::Waiting)
    }

    /// Reports what has arrived so far, as a result that is not the last one.
    pub(crate) fn send_partial_result(&mut self) {
        self.trace_request_stage();
        self.hold_slot(self.needs_slot());
        let mut result = self.to_result();
        let mut decoded_body = core::mem::take(&mut self.state.decoded_body);
        let is_moved =
            decoded_body.list.len() >= MIN_MOVED_BODY_LEN && !self.signals.wants_whole_body();
        if is_moved {
            result.body_owned = core::mem::take(&mut decoded_body.list);
        } else {
            result.body = decoded_body.list.as_slice();
        }
        result.fail = None;
        result.has_more = true;
        self.owner.reborrow().on_progress(result);
        if decoded_body.list.capacity() <= DECODED_BODY_RETAIN_CAP {
            decoded_body.list.clear();
            self.state.decoded_body = decoded_body;
        }
        self.schedule_next_pass();
    }

    /// Reports progress of a request on an HTTP/1.1 connection.
    pub(crate) fn progress_update<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        // The connection is free for the next request, however long the consumer takes.
        if self.state.is_done() {
            return Break(NextStep::ReleaseSocket);
        }
        self.send_partial_result();
        self.maybe_pause_receive(socket);
        Continue(())
    }

    /// Lets go of the connection: into the keep-alive pool if another request can use it, else it's closed.
    pub(crate) fn release_socket<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
        redirecting: bool,
    ) {
        let tunnel_poolable = match self.proxy_tunnel.as_deref() {
            None => true,
            // A redirect has already pointed `url` at its target, the wrong name to pool the tunnel under.
            Some(_) if redirecting => false,
            // An early answer (413) leaves request bytes unwritten, and a close-delimited body ends with the inner TLS session shut down.
            Some(t) => t.can_pool(),
        };
        // The hop reuses this socket before a FIN behind the 3xx is read, and `on_close` only retries an idempotent method.
        let hop_can_retry = !redirecting || self.method.is_idempotent();

        // The pool never gets a paused socket.
        if core::mem::take(&mut self.state.flags.receive_paused) && !socket.is_closed_or_has_error()
        {
            let _ = socket.resume_stream();
        }

        if self.is_request_fully_sent()
            && self.is_keep_alive_possible()
            && !socket.is_closed_or_has_error()
            && tunnel_poolable
            && hop_can_retry
        {
            bun_core::scoped_log!(fetch, "release socket");
            let mut tunnel = self.proxy_tunnel.take();
            if let Some(t) = &mut tunnel {
                t.record_verification(self);
            }
            let had_tunnel = tunnel.is_some();
            let last_handshake = if had_tunnel {
                Peer::Target
            } else {
                Peer::Socket
            };
            Self::ssl_ctx_mut(self.get_ssl_ctx::<IS_SSL>()).release_socket(
                socket,
                self.flags.did_have_handshaking_error && !self.rejects_unauthorized(last_handshake),
                self.pooled_socket_verification(),
                self.connected_url().hostname,
                self.connected_url().get_port_auto(),
                self.tls_props_of(Peer::Socket),
                tunnel,
                if had_tunnel {
                    self.url.get().hostname
                } else {
                    self.unix_tls_hostname::<IS_SSL>()
                },
                if had_tunnel {
                    self.url.get().get_port_auto()
                } else {
                    0
                },
                self.route_hash(had_tunnel),
                None,
                self.unix_socket_path,
                self.pool_for_release(),
                self.traced_endpoints(),
            );
        } else {
            self.proxy_tunnel = None;
            GenHttpContext::<IS_SSL>::close_socket(socket);
        }
    }

    pub(crate) fn on_preconnect<const IS_SSL: bool>(
        &mut self,
        socket: HttpSocket<IS_SSL>,
    ) -> ControlFlow<NextStep> {
        bun_core::scoped_log!(fetch, "onPreconnect({})", BStr::new(self.url.get().href));
        if socket.is_closed_or_has_error() {
            GenHttpContext::<IS_SSL>::close_socket(socket);
            return Break(NextStep::Finish);
        }
        let ctx = self.get_ssl_ctx::<IS_SSL>();
        Self::ssl_ctx_mut(ctx).release_socket(
            socket,
            self.flags.did_have_handshaking_error && !self.flags.reject_unauthorized,
            self.pooled_socket_verification(),
            self.url.get().hostname,
            self.url.get().get_port_auto(),
            self.tls_props.as_ref(),
            None,
            b"",
            0,
            0,
            None,
            b"",
            self.pool,
            None,
        );
        Break(NextStep::Finish)
    }

    /// The bytes arriving are the proxy's answer to CONNECT, not the origin's response.
    fn is_reading_connect_reply(&self) -> bool {
        self.flags.proxy_tunneling && self.proxy_tunnel.is_none()
    }

    /// Whether the result to report now is not the last one.
    fn has_more(&self) -> bool {
        self.state.certificate_info.is_some()
            || !self.state.is_done()
            || self.state.has_pending_compressed()
    }

    /// Build the result payload for the progress/completion callback.
    ///
    /// The body, from `state.decoded_body`, and `has_more` are left to the caller.
    pub(crate) fn to_result(&mut self) -> HTTPClientResult<'static> {
        let body_size: BodySize = if self.state.is_chunked_encoding() {
            BodySize::TotalReceived(self.state.total_body_received)
        } else if let Some(content_length) = self.state.content_length {
            BodySize::ContentLength(content_length)
        } else {
            BodySize::Unknown
        };

        let proxy_connect_response = if self.state.fail == Some(crate::Error::ProxyConnectFailed) {
            self.state.metadata.take().map(Box::new)
        } else {
            None
        };
        // we can stream the request_body at this stage
        let can_stream = self.state.fail.is_none()
            && self.flags.is_streaming_request_body
            && matches!(
                self.state.request_stage,
                RequestStage::Body | RequestStage::ProxyBody
            );
        let certificate_info = self.state.certificate_info.take();
        if certificate_info.is_none() {
            if let Some(metadata) = self.state.metadata.take() {
                // transfer ownership of the metadata here
                return HTTPClientResult {
                    metadata: Some(metadata),
                    body: &[],
                    body_owned: Vec::new(),
                    redirected: self.flags.redirected,
                    fail: self.state.fail,
                    dns_error: self.state.dns_error,
                    dns_hostname: self.state.dns_hostname.take(),
                    connect_errno: self.state.connect_errno,
                    proxy_connect_response: None,
                    has_more: false,
                    body_size,
                    likely_len_of_rest: None,
                    certificate_info: None,
                    lookup_request: None,
                    can_stream,
                    protocol: self.flags.protocol,
                    left_transport: self.left_transport(),
                    decoded_from: self.state.encoding,
                };
            }
        }
        HTTPClientResult {
            body: &[],
            body_owned: Vec::new(),
            metadata: None,
            redirected: self.flags.redirected,
            fail: self.state.fail,
            dns_error: self.state.dns_error,
            dns_hostname: self.state.dns_hostname.take(),
            connect_errno: self.state.connect_errno,
            proxy_connect_response,
            has_more: false,
            body_size,
            likely_len_of_rest: self.state.likely_len_of_rest(),
            certificate_info,
            lookup_request: self.state.lookup_request.take(),
            can_stream,
            protocol: self.flags.protocol,
            left_transport: self.left_transport(),
            decoded_from: self.state.encoding,
        }
    }

    pub(crate) fn handle_response_body(
        &mut self,
        incoming_data: &[u8],
        is_only_buffer: bool,
    ) -> crate::Result<bool> {
        debug_assert!(self.state.transfer_encoding == Encoding::Identity);
        let content_length = self.state.content_length;
        if let Some(len) = content_length
            && incoming_data.len() > len.saturating_sub(self.state.total_body_received)
        {
            self.state.flags.allow_keepalive = false;
        }
        // is it exactly as much as we need?
        if is_only_buffer
            && let Some(len) = content_length
            && incoming_data.len() >= len
            // The single-packet path decodes the whole body with no output budget.
            && !self.decodes_in_passes()
        {
            self.handle_response_body_from_single_packet(&incoming_data[0..len])?;
            Ok(true)
        } else {
            self.handle_response_body_from_multiple_packets(incoming_data)
        }
    }

    fn handle_response_body_from_single_packet(
        &mut self,
        incoming_data: &[u8],
    ) -> crate::Result<()> {
        self.state.total_body_received += incoming_data.len();
        bun_core::scoped_log!(
            fetch,
            "handleResponseBodyFromSinglePacket {}",
            self.state.total_body_received
        );
        Self::trace_received_chunk(self.tracing.as_deref(), &mut self.owner, incoming_data);
        if !self.drop_abandoned_body() {
            if self.state.encoding.is_compressed() {
                self.state.decompress_bytes(
                    incoming_data,
                    true,
                    usize::MAX,
                    self.flags.unfinished_stream,
                )?;
            } else {
                self.state
                    .get_body_buffer()
                    .append_slice_exact(incoming_data);
            }
        }

        self.report_progress(incoming_data.len());
        Ok(())
    }

    fn handle_response_body_from_multiple_packets(
        &mut self,
        incoming_data: &[u8],
    ) -> crate::Result<bool> {
        // reshaped for borrowck — get_body_buffer() may return
        // `&mut self.state.compressed_body`, so its borrow must be scoped
        // tightly and not held across other `self.state.*` accesses (would be
        // aliased `&mut`). Read the Copy fields first, then borrow the buffer
        // only for the write block.
        let content_length = self.state.content_length;

        let remainder: &[u8] = if let Some(cl) = content_length {
            let remaining_content_length = cl.saturating_sub(self.state.total_body_received);
            &incoming_data[0..incoming_data.len().min(remaining_content_length)]
        } else {
            incoming_data
        };

        Self::trace_received_chunk(self.tracing.as_deref(), &mut self.owner, remainder);
        let buffer = self.state.get_body_buffer();
        if buffer.list.is_empty() && incoming_data.len() < PREALLOCATE_MAX {
            let _ = buffer.list.try_reserve_exact(incoming_data.len());
        }
        buffer.grow_if_needed(remainder.len())?;
        let _ = buffer.write(remainder);

        self.state.total_body_received += remainder.len();
        bun_core::scoped_log!(
            fetch,
            "handleResponseBodyFromMultiplePackets {}",
            self.state.total_body_received
        );
        let total_received = self.state.total_body_received;
        self.report_progress(total_received);

        // done or streaming
        let is_done = content_length.is_some_and(|len| self.state.total_body_received >= len);
        let is_streaming = self.streams_response_body();
        if is_done || is_streaming || content_length.is_none() {
            let processed = self.process_received_body(is_done)?;

            let total_received = self.state.total_body_received;
            self.report_progress(total_received);
            // Close-delimited bodies still need per-packet decompression, but
            // a non-streaming consumer must not see per-packet progress: the
            // terminal callback (on close) is the first to carry metadata.
            return Ok(is_done || (processed && is_streaming));
        }
        Ok(false)
    }

    pub(crate) fn handle_response_body_chunked_encoding(
        &mut self,
        incoming_data: &[u8],
    ) -> crate::Result<bool> {
        // Moving more than this costs more time than the room is worth.
        const MAX_SMALL_LEN: usize = 16 * 1024;
        let is_compressed = self.state.encoding.is_compressed();
        let (decoder, body_buf) = self.state.chunked_decoder_and_body_buffer();
        let is_small =
            !is_compressed && body_buf.list.capacity() == 0 && incoming_data.len() <= MAX_SMALL_LEN;
        body_buf.grow_if_needed(incoming_data.len())?;
        let body = &mut body_buf.list;
        let len_before = body.len();
        let decoded = decoder.decode(incoming_data, body);
        Self::trace_received_chunk(
            self.tracing.as_deref(),
            &mut self.owner,
            &body[len_before..],
        );
        if is_small {
            // The consumer may keep the allocation, which has room for the framing too.
            body.shrink_to_fit();
        }
        let buffer_len = body.len();
        self.state.total_body_received += buffer_len - len_before;
        bun_core::scoped_log!(
            fetch,
            "handleResponseBodyChunkedEncoding {}",
            self.state.total_body_received
        );

        let Some(rest) = decoded.map_err(|_| self.on_malformed_chunk())? else {
            self.report_progress(buffer_len);
            // streaming chunks
            if self.streams_response_body() {
                return self.process_received_body(false);
            }

            return Ok(false);
        };

        // https://github.com/oven-sh/bun/issues/36940
        if !rest.is_empty() && rest != END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY {
            self.state.flags.allow_keepalive = false;
        }
        self.state.flags.received_last_chunk = true;
        self.process_received_body(true)?;

        self.report_progress(buffer_len);

        Ok(true)
    }

    /// Fails the body at a malformed chunk. A `fetch()` reader still gets the chunks decoded ahead of it, like in Node.
    fn on_malformed_chunk(&mut self) -> crate::Error {
        self.state.flags.has_body_ahead_of_failure = self.signals.has_backpressure()
            && !self.state.encoding.is_compressed()
            // If the head wasn't reported yet, the Response is built from the failure and has no readable body.
            && self.state.metadata.is_none()
            && !self.state.decoded_body.list.is_empty();
        crate::Error::InvalidHTTPResponse
    }

    pub(crate) fn handle_response_metadata(
        &mut self,
        response: &mut Response,
    ) -> crate::Result<HeaderResult> {
        let is_connect_reply = self.is_reading_connect_reply();
        // RFC 9110 §9.3.6: a 2xx reply to CONNECT is the tunnel. Its header
        // fields frame nothing (Content-Length and Transfer-Encoding MUST be
        // ignored) and say nothing about the tunneled origin, whose response
        // this same state goes on to parse.
        if is_connect_reply && is_successful_connect_status(response.status_code) {
            if self.verbose != HTTPVerboseLevel::None {
                print_response(response);
            }
            return Ok(HeaderResult::HasBody);
        }
        let mut location: &[u8] = b"";
        let mut pretend_304 = false;
        let mut has_content_coding = false;
        let mut has_keep_alive_token = false;
        let mut has_transfer_encoding = false;
        let mut names_h3: Option<bool> = None;
        for header in response.headers.iter() {
            match KNOWN_HEADERS.get_ascii_case_insensitive(header.name()) {
                Some(KnownHeader::ContentLength) => {
                    // byte-level parse — header.value() is network bytes, not &str
                    //
                    // RFC 9112 section 6.3: an invalid or conflicting
                    // Content-Length is an unrecoverable framing error —
                    // falling back to 0 would release a desynchronized socket
                    // into the keep-alive pool.
                    let Some(content_length) =
                        bun_http_types::parse_content_length_strict(header.value())
                            .and_then(|n| usize::try_from(n).ok())
                    else {
                        return Err(crate::Error::InvalidContentLength);
                    };
                    if self.method.has_body() {
                        if self
                            .state
                            .content_length
                            .is_some_and(|prev| prev != content_length)
                        {
                            return Err(crate::Error::InvalidContentLength);
                        }
                        self.state.content_length = Some(content_length);
                    } else {
                        // ignore body size for HEAD requests
                        self.state.content_length = Some(0);
                    }
                }
                Some(KnownHeader::ContentEncoding) => {
                    if !self.flags.disable_decompression {
                        for token in HeaderValueIterator::init(header.value()) {
                            self.state.encoding = match Encoding::from_token(token) {
                                Some(Encoding::Identity) => continue,
                                Some(coding) if coding.is_compressed() && !has_content_coding => {
                                    coding
                                }
                                // Stacked or unknown codings: we can only strip one layer, so pass through raw.
                                _ => Encoding::Identity,
                            };
                            has_content_coding = true;
                        }
                    }
                }
                Some(KnownHeader::TransferEncoding) => {
                    fold_transfer_encoding(header.value(), &mut self.state.transfer_encoding)?;
                    has_transfer_encoding = true;
                }
                Some(KnownHeader::Location) => {
                    location = header.value();
                }
                Some(KnownHeader::Connection) => {
                    // `close` on any field line, any status, is sticky (RFC 9110 §5.3, RFC 9112 §9.6).
                    match connection_persistence(header.value()) {
                        ConnectionPersistence::Close => self.state.flags.allow_keepalive = false,
                        ConnectionPersistence::KeepAlive => has_keep_alive_token = true,
                        ConnectionPersistence::Unspecified => {}
                    }
                }
                Some(KnownHeader::KeepAlive) => {
                    if let Some(timeout) = parse_keepalive_timeout(header.value()) {
                        let timeout_ms = u64::from(timeout) * 1000;
                        // The margin is at most half the timeout, so back-to-back requests share a connection for any N above 0.
                        let reuse_ms = timeout_ms
                            .saturating_sub(KEEPALIVE_TIMEOUT_MARGIN_MS)
                            .max(timeout_ms / 2);
                        match u32::try_from(reuse_ms).unwrap_or(u32::MAX) {
                            0 => self.state.flags.allow_keepalive = false,
                            ms => {
                                let reuse = &mut self.state.keepalive_reuse_ms;
                                *reuse = Some(reuse.map_or(ms, |prev| prev.min(ms)));
                            }
                        }
                    }
                }
                Some(KnownHeader::LastModified) => {
                    pretend_304 = self.flags.force_last_modified
                        && response.status_code > 199
                        && response.status_code < 300
                        && self.if_modified_since.length != 0
                        && self.header_str(self.if_modified_since) == header.value();
                }
                Some(KnownHeader::AltSvc) => {
                    // Record regardless of *this* request's shape — a future
                    // request to the same origin may be h3-eligible even if this
                    // one was pinned/proxied/sendfile.
                    if self.is_https()
                        && self.unix_socket_path.is_empty()
                        && !is_connect_reply
                        && h3_alt_svc_enabled()
                    {
                        let is_h3 = h3::alt_svc::record(
                            self.url.get().hostname,
                            self.url.get().get_port_auto(),
                            header.value(),
                        );
                        // Without an alt-value, the field is malformed, so it replaces nothing.
                        if is_h3 || strings::contains_char(header.value(), b'=') {
                            names_h3 = Some(is_h3 || names_h3 == Some(true));
                        }
                    }
                }
                _ => {}
            }
        }
        if names_h3 == Some(false) {
            h3::alt_svc::forget(self.url.get().hostname, self.url.get().get_port_auto());
        }

        if self.verbose != HTTPVerboseLevel::None {
            print_response(response);
        }

        // A chunked body is read to its end all the same.
        let skips_body = pretend_304 && self.state.transfer_encoding != Encoding::Chunked;
        let has_no_body = skips_body || matches!(response.status_code, 100..=199 | 204 | 304);
        if pretend_304 {
            response.status_code = 304;
        }

        // RFC 9112 §9.3
        let content_length = self.state.content_length;
        if skips_body
            || (response.status_code == 204 && content_length.is_some_and(|len| len > 0))
            || (has_transfer_encoding
                && self.method.has_body()
                && (has_no_body || content_length.is_some() || response.minor_version == 0))
            || matches!(self.method.known(), Some(Method::CONNECT | Method::TRACE))
        {
            self.state.flags.allow_keepalive = false;
        }

        // According to RFC 7230 section 3.3.3:
        //   1. Any response to a HEAD request and any response with a 1xx (Informational),
        //      204 (No Content), or 304 (Not Modified) status code
        //      [...] cannot contain a message body or trailer section.
        // Therefore in these cases set content-length to 0, so the response body is always ignored
        // and is not waited for (which could cause a timeout).
        // This applies regardless of whether we're using a proxy tunnel or not,
        // since these status codes NEVER have a body per the HTTP spec.
        if has_no_body {
            self.state.content_length = Some(0);
            self.state.transfer_encoding = Encoding::Identity;
        }

        // Don't do this for proxies because those connections will be open for awhile.
        if !self.flags.proxy_tunneling {
            //
            // according to RFC 7230 section 6.3:
            //   In order to remain persistent, all messages on a connection need to
            //   have a self-defined message length (i.e., one not defined by closure
            //   of the connection)
            // therefore, if response has no content-length header and is not chunked, implicitly disable
            // the keep-alive behavior (keep-alive being the default behavior for HTTP/1.1 and not for HTTP/1.0)
            //
            // but, we must only do this IF the status code allows it to contain a body.
            // A response to HEAD has none (RFC 9112 §6.3 rule 1), but a server that ends its bodies with a close may still send one, or close.
            if self.state.content_length.is_none()
                && self.state.transfer_encoding != Encoding::Chunked
                && (self.method.has_body() || !has_keep_alive_token)
            {
                self.state.flags.allow_keepalive = false;
            }
        }

        // Only a 2xx response to CONNECT establishes the tunnel (above).
        // Anything else came from the proxy, not the https origin, so it
        // fails the request; the proxy's head rides along on the error.
        if is_connect_reply {
            self.flags.proxy_tunneling = false;
            self.flags.disable_keepalive = true;
            self.store_metadata(core::mem::take(response));
            return Err(crate::Error::ProxyConnectFailed);
        }

        // RFC 9112 §9.3: an HTTP/1.0 response is non-persistent unless it says
        // `Connection: keep-alive`. Deliberately below the CONNECT return above:
        // proxies commonly answer CONNECT with `HTTP/1.0 200`, which says nothing
        // about the tunneled origin, whose own response is what gets judged here.
        if response.minor_version == 0 && !has_keep_alive_token {
            self.state.flags.allow_keepalive = false;
        }

        let status_code = response.status_code;

        if status_code == 407 {
            // If the request is being proxied and passes through the 407 status code, then let's also not do HTTP Keep-Alive.
            self.flags.disable_keepalive = true;
        }

        // if is no redirect or if is redirect == "manual" just proceed
        // https://fetch.spec.whatwg.org/#redirect-status
        let is_redirect = matches!(status_code, 301 | 302 | 303 | 307 | 308);
        self.trace_response_head(response);
        let mut follows_redirect = false;
        if is_redirect {
            if self.redirect_type == FetchRedirect::Follow
                && !location.is_empty()
                && self.remaining_redirect_count > 0
            {
                self.trace(|_| request_trace::Event::ResponseEnd);
                self.restore_own_headers();
                // https://fetch.spec.whatwg.org/#http-redirect-fetch step 11:
                // "If internalResponse's status is not 303, request's body
                // is non-null, and request's body's source is null, then
                // return a network error." A ReadableStream body has no
                // source to replay from, so only 303 (which drops the body
                // and switches to GET) may be followed.
                if status_code != 303
                    && matches!(self.state.original_request_body, HTTPRequestBody::Stream(_))
                {
                    return Err(crate::Error::RequestBodyNotReusable);
                }
                // https://fetch.spec.whatwg.org/#concept-response-location-url: the URL parser decides, with the current URL as its base.
                let new_url = bun_url::join_without_fragment(
                    &StringView::borrow_utf8(self.url.get().href),
                    &StringView::borrow_utf8(location),
                );
                if new_url.is_empty() {
                    return Err(crate::Error::RedirectURLInvalid);
                }
                let new_url = ParsedURL::parse(new_url.to_owned_slice());
                if !new_url.get().has_http_like_protocol() {
                    return Err(crate::Error::UnsupportedRedirectProtocol);
                }
                let hop = self.redirect_to(new_url);

                // If one of the following is true
                // - internalResponse's status is 301 or 302 and request's method is `POST`
                // - internalResponse's status is 303 and request's method is not `GET` or `HEAD`
                // then:
                if ((status_code == 301 || status_code == 302) && self.method == Method::POST)
                    || (status_code == 303
                        && self.method != Method::GET
                        && self.method != Method::HEAD)
                {
                    // - Set request's method to `GET` and request's body to null.
                    self.method = Method::GET.into();

                    // https://github.com/oven-sh/bun/issues/6053
                    if self.header_entries.len() > 0 {
                        // - For each headerName of request-body-header name, delete headerName from request's header list.
                        let mut i: usize = 0;
                        while i < self.header_entries.len() {
                            let names = self.header_entries.items_name();
                            let name = self.header_str(names[i]);
                            if REQUEST_BODY_HEADERS
                                .get_ascii_case_insensitive(name)
                                .is_some()
                            {
                                let _ = self.header_entries.ordered_remove(i);
                            } else {
                                i += 1;
                            }
                        }
                    }
                }

                // https://fetch.spec.whatwg.org/#concept-http-redirect-fetch
                // If request's current URL's origin is not same origin with
                // locationURL's origin, then for each headerName of CORS
                // non-wildcard request-header name, delete headerName from
                // request's header list.
                // The credential headers (all but `host`) follow `Flags::redirect_credentials`.
                if !hop.same_origin && self.header_entries.len() > 0 {
                    let strip_credentials = !hop.https_upgrade
                        || self.flags.redirect_credentials == RedirectCredentialsPolicy::SameOrigin;
                    let mut i = 0;
                    while i < self.header_entries.len() {
                        let name = self.header_str(self.header_entries.items_name()[i]);
                        if CROSS_ORIGIN_STRIPPED_REQUEST_HEADERS
                            .get_ascii_case_insensitive(name)
                            .is_some()
                            && (strip_credentials || name.eq_ignore_ascii_case(b"host"))
                        {
                            let _ = self.header_entries.ordered_remove(i);
                        } else {
                            i += 1;
                        }
                    }
                }
                follows_redirect = true;
                if self.method.has_request_body() {
                    self.state.flags.resend_request_body_on_redirect = true;
                }
            } else if self.redirect_type == FetchRedirect::Error {
                self.trace(|_| request_trace::Event::ResponseEnd);
                // error out if redirect is not allowed
                return Err(crate::Error::UnexpectedRedirect);
            }
        }

        self.state.response_stage = if self.state.transfer_encoding == Encoding::Chunked {
            ResponseStage::BodyChunk
        } else {
            ResponseStage::Body
        };
        let content_length = self.state.content_length;
        if let Some(length) = content_length {
            bun_core::scoped_log!(
                fetch,
                "handleResponseMetadata: content_length is {} and transfer_encoding {:?}",
                length,
                self.state.transfer_encoding
            );
        } else {
            bun_core::scoped_log!(
                fetch,
                "handleResponseMetadata: content_length is null and transfer_encoding {:?}",
                self.state.transfer_encoding
            );
        }
        if self.flags.upgrade_state == HTTPUpgradeState::Upgraded {
            self.trace(|_| request_trace::Event::ResponseEnd);
            self.state.content_length = None;
            self.state.flags.allow_keepalive = false;
            return Ok(HeaderResult::HasBody);
        }

        // RFC 9112 §6.3: framing comes from Transfer-Encoding and Content-Length
        // alone. `Connection: close` only means the socket won't be reused, so a
        // `Content-Length: 0` response is still complete.
        if self.method.has_body()
            && (content_length != Some(0) || self.state.transfer_encoding == Encoding::Chunked)
        {
            if follows_redirect {
                // WHATWG HTTP-redirect fetch runs on the response head; the 3xx
                // body is discarded, not awaited. The socket still carries
                // undrained body bytes so it must be closed, not pooled.
                self.state.flags.allow_keepalive = false;
                return Ok(HeaderResult::Redirect);
            }
            Ok(HeaderResult::HasBody)
        } else if follows_redirect {
            Ok(HeaderResult::Redirect)
        } else {
            Ok(HeaderResult::Finished)
        }
    }
} // impl HTTPClient
