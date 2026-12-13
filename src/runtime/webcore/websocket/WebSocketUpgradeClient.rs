//! WebSocketUpgradeClient handles the HTTP upgrade process for WebSocket connections.
//!
//! This module implements the client-side of the WebSocket protocol handshake as defined in RFC 6455.
//! It manages the initial HTTP request that upgrades the connection from HTTP to WebSocket protocol.
//!
//! The process works as follows:
//! 1. Client sends an HTTP request with special headers indicating a WebSocket upgrade
//! 2. Server responds with HTTP 101 Switching Protocols
//! 3. After successful handshake, the connection is handed off to the WebSocket implementation
//!
//! This client handles both secure (TLS) and non-secure connections.
//! It manages connection timeouts, protocol negotiation, and error handling during the upgrade process.
//!
//! Note: This implementation is only used during the initial connection phase.
//! Once the WebSocket connection is established, control is passed to the WebSocket client.
//!
//! For more information about the WebSocket handshaking process, see:
//! - RFC 6455 (The WebSocket Protocol): https://datatracker.ietf.org/doc/html/rfc6455#section-1.3
//! - MDN WebSocket API: https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API
//! - WebSocket Handshake: https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API/Writing_WebSocket_servers#the_websocket_handshake

use core::cell::Cell;
use core::ffi::c_int;
use std::io::Write as _;

use bun_boringssl as boringssl;
use bun_collections::StringSet;
use bun_core::String as BunString;
use bun_core::ZBox;
use bun_core::fmt::HostFormatter;
use bun_core::strings;
use bun_http::HeaderValueIterator;
use bun_http::header_has_token;
use bun_http_types::ETag::Header;
use bun_http_types::HttpScheme;
use bun_http1::{ChunkedDecoder, HeadOptions, Response, ResponseParser};
use bun_io::KeepAlive;
use bun_jsc::VirtualMachineRef;
use bun_ptr::{JsCell, RefCount, RefPtr};

use super::proxy_tunnel::IntoUpgradeClientRef;
use bun_uws::{
    self as uws, ClientTls, SocketCell, SocketHandler, SocketTCP, TlsRole, UnownedSocket,
};
use bun_websocket::handshake::{compute_accept_value, parse_window_bits};

use super::client::{Client, ErrorCode};
use super::deflate as WebSocketDeflate;
use super::events::HandshakeVerdict;
use super::proxy::WebSocketProxy;
use super::proxy_tunnel::WebSocketProxyTunnel;
use super::request::Request;
use super::tls::{TlsHandshake, TlsPeer};
use super::{Owner, WebSocket};

use bun_http::ssl_config::SSLConfig;
use bun_telemetry_jsc::{Failed, Instrument, SpanCell, http_client as traced};

bun_core::define_scoped_log!(log, WebSocketUpgradeClient, visible);
bun_core::declare_scope!(alloc, hidden);

/// Opening-handshake timeout in seconds. 0 disables.
#[inline]
fn handshake_timeout_seconds() -> core::ffi::c_uint {
    bun_core::env_var::BUN_CONFIG_WS_HANDSHAKE_TIMEOUT
        .get()
        .map_or(120, |seconds| u32::try_from(seconds).unwrap_or(u32::MAX))
}

/// Max raw size of a response head. `--max-http-header-size` only counts header names, values and
/// the status text (like llhttp), so allow 1 KiB extra for separators and line endings.
#[inline]
fn max_response_head_len() -> usize {
    bun_http::max_http_header_size().saturating_add(1024)
}

/// `uws.NewSocketHandler(ssl)`
type Socket<'a, const SSL: bool> = SocketHandler<'a, SSL>;

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Reading,
    Failed,
    /// Sent CONNECT, waiting for 200
    ProxyHandshake,
    /// WebSocket upgrade complete, forwarding data through tunnel
    Done,
}

/// Matches node:http's (and so `ws`'s) definition of an upgrade response: status 101, a non-empty
/// `Upgrade` header, and `upgrade` listed in `Connection`. The result is passed to ws.ts.
fn is_upgrade(response: &Response) -> bool {
    let (mut has_upgrade, mut connection_has_upgrade) = (false, false);
    for header in response.headers.iter() {
        if strings::eql_case_insensitive_ascii(header.name(), b"upgrade", true) {
            has_upgrade |= !header.value().is_empty();
        } else if strings::eql_case_insensitive_ascii(header.name(), b"connection", true) {
            connection_has_upgrade |= header_has_token(header.value(), b"upgrade");
        }
    }
    response.status_code == 101 && has_upgrade && connection_has_upgrade
}

/// Remaining body of a non-upgrade response, framed per RFC 9112 §6.3.
#[derive(Clone, Copy)]
enum ResponseBody {
    Length(u64),
    Chunked(ChunkedDecoder),
    UntilClose,
}

impl ResponseBody {
    fn from_response(response: &Response) -> Self {
        if matches!(response.status_code, 101 | 204 | 304) {
            return Self::Length(0);
        }
        let mut transfer_encoding: Option<bun_http::Encoding> = None;
        let mut content_length: Option<u64> = None;
        for header in response.headers.iter() {
            if strings::eql_case_insensitive_ascii(header.name(), b"transfer-encoding", true) {
                let coding = transfer_encoding.get_or_insert(bun_http::Encoding::Identity);
                if bun_http::fold_transfer_encoding(header.value(), coding).is_err() {
                    return Self::UntilClose;
                }
            } else if strings::eql_case_insensitive_ascii(header.name(), b"content-length", true) {
                content_length = bun_http_types::parse_content_length_strict(header.value());
            }
        }
        match transfer_encoding {
            Some(bun_http::Encoding::Chunked) => Self::Chunked(ChunkedDecoder::default()),
            Some(_) => Self::UntilClose,
            None => content_length.map_or(Self::UntilClose, Self::Length),
        }
    }

    /// Strips `data` down to body bytes. Returns true once the body has ended.
    fn decode(&mut self, data: &mut Vec<u8>) -> bool {
        match self {
            Self::Length(remaining) => {
                data.truncate(usize::try_from(*remaining).unwrap_or(usize::MAX));
                *remaining -= data.len() as u64;
                *remaining == 0
            }
            Self::Chunked(decoder) => {
                let encoded = core::mem::take(data);
                match decoder.decode(&encoded, data) {
                    Ok(None) => false,
                    Ok(Some(_)) => {
                        *self = Self::Length(0);
                        true
                    }
                    // Stop here and leave the body incomplete.
                    Err(_) => true,
                }
            }
            Self::UntilClose => false,
        }
    }

    /// Whether the body counts as fully received if the peer closes the connection now.
    fn is_complete(&self) -> bool {
        matches!(self, Self::Length(0) | Self::UntilClose)
    }
}

use boringssl::c::OwnedSslCtx;

/// WebSocket HTTP upgrade client, generic over `SSL`. Intrusively refcounted;
/// dropped when the count hits 0.
#[derive(bun_ptr::RefCounted)]
pub(crate) struct HTTPClient<const SSL: bool> {
    ref_count: RefCount<Self>,
    pub(crate) tcp: SocketCell<SSL>,
    owner: Owner,
    /// Owned request bytes. Freed via `clear_input`.
    input_body_buf: JsCell<Vec<u8>>,
    // The unsent bytes are always a suffix of `input_body_buf`; stored here as
    // the suffix length so we don't hold a self-referential slice.
    to_send_len: Cell<usize>,
    response_parser: JsCell<ResponseParser>,
    /// Created by the `ws` module, which runs its own handshake timer, validates the 101 itself and
    /// reads the body of a non-upgrade response.
    ws_mode: bool,
    /// `Some` while reading that body.
    response_body: Cell<Option<ResponseBody>>,
    /// Hostname used for SNI and certificate verification: `tls.serverName`, or the URL's host. Empty when unset.
    hostname: JsCell<ZBox>,
    /// The context of the script that made the WebSocket: the connection is that context's.
    context: bun_jsc::ContextId,
    poll_ref: KeepAlive,
    state: Cell<State>,
    subprotocols: JsCell<StringSet>,

    /// Proxy state (None when not using proxy)
    proxy: JsCell<Option<WebSocketProxy>>,

    /// TLS options (full SSLConfig for complete TLS customization)
    ssl_config: JsCell<Option<Box<SSLConfig>>>,

    /// `SslCtx` built from `ssl_config` when it carries a custom CA.
    /// Heap-allocated because ownership transfers to the connected
    /// `WebSocket` after the upgrade completes (so the `SSL_CTX` outlives
    /// this struct). RAII: dropping the wrapper releases the retained ref.
    secure: JsCell<Option<OwnedSslCtx>>,

    /// Expected Sec-WebSocket-Accept value for handshake validation per RFC 6455 §4.2.2.
    /// This is base64(SHA-1(Sec-WebSocket-Key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")).
    expected_accept: [u8; 28],

    /// False when opted out via `perMessageDeflate: false`. If the server sends
    /// a `Sec-WebSocket-Extensions` header anyway, the handshake fails per
    /// RFC 6455 §9.1.
    offered_deflate: bool,

    span: SpanCell,
}

fn failure(code: ErrorCode) -> Failed<'static> {
    Failed(<&'static str>::from(code).as_bytes(), b"")
}

impl<const SSL: bool> HTTPClient<SSL>
where
    Self: IntoUpgradeClientRef,
    Client<SSL>: super::IntoConnection,
{
    /// The error is the errno name for `error.code`, if known.
    pub(super) fn connect(
        websocket: &WebSocket,
        context: bun_jsc::ContextId,
        mut request: Request,
    ) -> Result<RefPtr<Self>, BunString> {
        let vm = VirtualMachineRef::get();

        debug_assert!(vm.event_loop_handle.get().is_some());

        let mut span = traced::begin(vm.global(), Instrument::WebSocket, &mut request.headers);
        span.describe(|r| {
            let authority = HostFormatter {
                host: &request.host,
                port: Some(request.port),
                default_port: request.scheme.default_port(),
            };
            let scheme = match request.scheme {
                HttpScheme::Http => "ws",
                HttpScheme::Https => "wss",
            };
            let url = format!(
                "{scheme}://{authority}{}",
                bstr::BStr::new(&request.resource)
            );
            r.set_name(b"websocket.connect");
            r.url(url.as_bytes());
            match &request.unix_socket_path {
                Some(path) => r.attr("network.transport", "unix").server(path, 0),
                None => r.server(&request.host, request.port),
            };
        });

        let server_name_of = |config: Option<&SSLConfig>| -> Option<Box<[u8]>> {
            config
                .and_then(SSLConfig::server_name_bytes)
                .map(bun_http::strip_ipv6_brackets)
                .filter(|name| !name.is_empty())
                .map(Box::from)
        };
        // With `proxy.tls`, the connection to the proxy uses only that config (`None` means the
        // defaults) and the target uses only `tls`. Otherwise both use `tls`.
        let proxy_tls = request.proxy.as_ref().and_then(|proxy| proxy.tls.as_ref());
        let server_name = server_name_of(request.ssl_config.as_deref());
        let proxy_server_name = server_name_of(proxy_tls.and_then(|tls| tls.config.as_deref()));

        let using_proxy = request.proxy.is_some();

        // A user-supplied `Sec-WebSocket-Protocol` header overrides the `protocols` argument.
        let protocols: &[u8] = (request.headers)
            .get(b"sec-websocket-protocol")
            .unwrap_or(&request.protocols);

        let request_result = build_request_body(vm, &request, protocols);
        let body = request_result.body;

        // Ownership of `body` moves into the proxy; the CONNECT
        // request becomes the initial input_body_buf instead.
        let (proxy_state, input_body_buf) = if let Some(proxy) = &request.proxy {
            let mut connect_request: Vec<u8> = Vec::new();
            bun_http::write_connect_request(
                &mut connect_request,
                &request.host,
                request.port.to_string().as_bytes(),
                proxy.authorization.as_deref(),
                Some(&proxy.headers),
            );

            // Duplicate target_host (needed for SNI during TLS handshake).
            let target_host_dup: Box<[u8]> = match &server_name {
                Some(name) => name.clone(),
                None => Box::from(&*request.host),
            };

            // `SSL` may be true for an HTTPS proxy even with a ws:// target.
            let proxy =
                WebSocketProxy::init(target_host_dup, request.scheme, body.into_boxed_slice());
            (Some(proxy), connect_request)
        } else {
            (None, body)
        };

        let subprotocols = {
            let mut subprotocols = StringSet::new();
            let mut it = HeaderValueIterator::init(protocols);
            while let Some(protocol) = it.next() {
                let _ = subprotocols.insert(protocol); // OOM-only Result
            }
            subprotocols
        };

        let (display_host, connect_port): (&[u8], u16) = match &request.proxy {
            Some(proxy) => (&proxy.host, proxy.port),
            None => (&request.host, request.port),
        };

        log!(
            "connect: ssl={}, has_ssl_config={}, using_proxy={}",
            SSL,
            request.ssl_config.is_some(),
            using_proxy
        );

        let group = vm
            .client_socket_groups_in(vm.context_of(context))
            .ws_upgrade_group::<SSL>(vm.uws_loop());
        // Through a proxy this socket's peer is the proxy.
        let socket_config = match proxy_tls {
            Some(tls) => tls.config.as_deref(),
            None => request.ssl_config.as_deref(),
        };
        // Default-TLS shares the VM-wide client SSL_CTX; a custom CA
        // builds a per-connection one that the connected WebSocket
        // inherits so it isn't rebuilt on adopt.
        let mut secure: Option<OwnedSslCtx> = None;
        if SSL
            && let Some(config) = socket_config
            && config.requires_custom_request_ctx
        {
            let mut err = uws::create_bun_socket_error_t::none;
            // Per-VM weak cache: every `new WebSocket(wss://, {tls:{ca}})`
            // with the same CA shares one CTX with each other and with
            // any `Bun.connect`/Postgres/etc. that named it.
            secure = vm.ssl_ctx_cache_get_or_create(
                &config.as_usockets_for_client_verification(),
                &mut err,
            );
            if secure.is_none() {
                // Do NOT fall through to the default trust store — the
                // user passed an explicit CA/cert and BoringSSL
                // rejected it. Swapping in system roots would let the
                // connection succeed against a host the user didn't
                // trust. The caller emits an `error` event.
                log!("createSSLContext failed for WebSocket: {:?}", err);
                span.settle(failure(ErrorCode::FailedToConnect));
                return Err(BunString::EMPTY);
            }
        }
        let ssl_ctx = SSL.then(|| {
            (secure.clone()).unwrap_or_else(|| crate::jsc_hooks::default_client_ssl_ctx(vm))
        });

        let poll_ref = KeepAlive::init();
        poll_ref.r#ref(vm.loop_ctx());

        let this = RefPtr::new(HTTPClient::<SSL> {
            ref_count: RefCount::init(),
            tcp: SocketCell::default(),
            owner: Owner::default(),
            input_body_buf: JsCell::new(input_body_buf),
            to_send_len: Cell::new(0),
            response_parser: JsCell::new(ResponseParser::default()),
            ws_mode: websocket.is_ws_mode(),
            response_body: Cell::new(None),
            hostname: JsCell::new(ZBox::default()),
            context,
            poll_ref,
            state: Cell::new(State::Reading),
            proxy: JsCell::new(proxy_state),
            ssl_config: JsCell::new(request.ssl_config),
            secure: JsCell::new(secure),
            expected_accept: request_result.expected_accept,
            offered_deflate: request.extensions.is_some(),
            subprotocols: JsCell::new(subprotocols),
            span: span.into(),
        });
        bun_core::scoped_log!(alloc, "new({}) = {:p}", Self::TYPE_NAME, this.as_ptr());

        let target = match &request.unix_socket_path {
            // ws+unix:// / wss+unix://, which never go through a proxy.
            Some(path) => uws::ConnectTarget::Unix(path),
            None => uws::ConnectTarget::Host(display_host, c_int::from(connect_port), None),
        };
        group
            .connect(ssl_ctx.as_deref(), target, 0, this.clone())
            .map_err(|_| last_connect_error_code())
            .inspect_err(|_| this.fail_span(ErrorCode::FailedToConnect))?;
        bun_analytics::features::web_socket.fetch_add(1, core::sync::atomic::Ordering::Relaxed);

        if SSL {
            // A user-supplied Host header does NOT affect SNI.
            // Through a proxy this socket's peer is the proxy; `server_name` names the target.
            let peer_name = if using_proxy {
                &proxy_server_name
            } else {
                &server_name
            };
            let sni: &[u8] = match peer_name {
                Some(name) => name,
                None => bun_http::strip_ipv6_brackets(display_host),
            };
            if !sni.is_empty() {
                this.hostname.set(ZBox::from_bytes(sni));
            }
        }

        this.tcp.get().set_timeout(this.handshake_timeout());
        this.owner.set(websocket);
        Ok(this)
    }

    /// Disabled for `ws`, which implements `handshakeTimeout` with its own timer and has no
    /// handshake timeout by default.
    fn handshake_timeout(&self) -> core::ffi::c_uint {
        if self.ws_mode {
            0
        } else {
            handshake_timeout_seconds()
        }
    }

    /// Write the unsent suffix of `input_body_buf` via `write` (which returns
    /// bytes written, or `None` on failure) without a cell borrow spanning the
    /// possibly re-entrant write. On failure the client is terminated — which
    /// clears the buffer anyway — and `false` is returned.
    fn write_pending(&self, write: impl FnOnce(&[u8]) -> Option<usize>) -> bool {
        let buf = self.input_body_buf.replace(Vec::new());
        let pending = self.to_send_len.get().min(buf.len());
        let Some(wrote) = write(&buf[buf.len() - pending..]) else {
            drop(buf);
            self.terminate(ErrorCode::FailedToWrite);
            return false;
        };
        self.to_send_len.set(pending - wrote.min(pending));
        self.input_body_buf.set(buf);
        true
    }

    fn socket_write(socket: Socket<SSL>, buf: &[u8]) -> Option<usize> {
        usize::try_from(socket.write(buf)).ok()
    }

    fn tunnel(&self) -> Option<RefPtr<WebSocketProxyTunnel>> {
        self.proxy.get().as_ref()?.get_tunnel().cloned()
    }

    fn tunneled_websocket(&self) -> Option<RefPtr<Client<false>>> {
        self.tunnel()?.connected_websocket()
    }

    /// The caller holds a ref.
    pub(crate) fn cancel(&self) {
        self.span.take().end();
        self.clear_data();
        self.owner.clear();
        self.tcp.get().close(uws::CloseCode::Normal);
    }

    /// `system_code` becomes `error.code`; `detail` is appended to `error.message`.
    fn fail(&self, code: ErrorCode, system_code: BunString, detail: BunString) {
        log!("onFail: {}", <&'static str>::from(code));
        bun_jsc::mark_binding!();
        let tcp = self.tcp.get();
        self.report_failure(code, system_code, detail);

        // A failed upgrade (bad status line, mismatched subprotocol, invalid
        // headers, ...) is an application-level rejection of a healthy TCP
        // connection — close it gracefully (FIN) like Node's ws client does.
        // A Failure close arms SO_LINGER{1,0} and sends an RST, which the
        // server observes as ECONNRESET on a connection it served correctly.
        tcp.close(uws::CloseCode::Normal);
    }

    fn fail_span(&self, code: ErrorCode) {
        self.span.take().settle(failure(code));
    }

    /// Notifies the owner at most once. If we're reading a non-upgrade response's body, that response was
    /// already reported as the outcome, so this only ends the body instead of reporting a failure.
    fn report_failure(&self, code: ErrorCode, system_code: BunString, detail: BunString) {
        self.fail_span(code);
        if let Some(ws) = self.owner.take() {
            match self.response_body.take() {
                Some(body) => ws.did_end_response_body(
                    // Our own timeout always aborts, since the peer never ended the body.
                    code == ErrorCode::Timeout || !body.is_complete(),
                    !system_code.is_empty(),
                ),
                None => ws.did_fail(code, 0, system_code, detail),
            }
        }
    }

    pub(crate) fn handle_close(self: RefPtr<Self>, socket: Socket<SSL>, code: c_int) {
        log!("onClose");
        bun_jsc::mark_binding!();
        if let Some(ws) = self.tunneled_websocket() {
            ws.report_close_error(socket, code);
        }
        self.clear_data();
        // Values above the `CloseCode` range are the errno of a failed read. A FIN goes through
        // `handle_end` instead.
        let (system_code, detail) = match socket_errno_name(code).filter(|_| code > 2) {
            Some(name) => (
                BunString::static_(name),
                BunString::create_format(format_args!("read {name}")),
            ),
            None => (BunString::EMPTY, BunString::EMPTY),
        };
        self.report_failure(ErrorCode::Ended, system_code, detail);
    }

    /// See `fail`.
    pub(crate) fn terminate(&self, code: ErrorCode) {
        self.fail(code, BunString::EMPTY, BunString::EMPTY);
    }

    /// `completed`: the TLS handshake succeeded but `accepts_tls_peer` rejected the peer.
    pub(crate) fn fail_tls(&self, ssl_error: uws::us_bun_verify_error_t, completed: bool) {
        let (code, reason) = if completed && ssl_error.error_no == 0 {
            (
                BunString::static_("ERR_TLS_CERT_ALTNAME_INVALID"),
                BunString::static_("Hostname/IP does not match certificate's altnames"),
            )
        } else {
            (
                BunString::clone_utf8(ssl_error.code_bytes()),
                BunString::clone_utf8(ssl_error.reason_bytes()),
            )
        };
        self.fail(ErrorCode::TlsHandshakeFailed, code, reason);
    }

    pub(crate) fn handle_handshake(
        self: RefPtr<Self>,
        socket: Socket<SSL>,
        success: i32,
        ssl_error: uws::us_bun_verify_error_t,
    ) {
        log!(
            "onHandshake({}) ssl_error.error_no={}",
            success,
            ssl_error.error_no
        );

        let handshake_success = success == 1;

        if handshake_success {
            let Some(ws) = self.owner.get() else {
                return;
            };
            // `tls.checkServerIdentity` may close the WebSocket.
            // That close clears `hostname`, so the name is moved out while the verdict borrows it.
            let hostname = self.hostname.take();
            let name = identity_name(hostname.as_bytes(), || socket.servername());
            let handshake = TlsHandshake::First {
                context: self.context,
                peer: self.tls_peer(),
            };
            let accepted = ws.accepts_tls_peer(handshake, &socket, ssl_error.error_no == 0, &name);
            if !self.owner.is_set() {
                return;
            }
            self.hostname.set(hostname);
            if !accepted {
                log!(
                    "TLS handshake failed: ssl_error={}, has_custom_ctx={}",
                    ssl_error.error_no,
                    self.secure.get().is_some()
                );
                self.fail_tls(ssl_error, true);
            } else if self.proxy.get().is_none() {
                self.report_request();
            }
        } else {
            if let Some(ws) = self.tunneled_websocket() {
                ws.report_tls_error(&ssl_error);
            }
            // if we are here is because server rejected us, and the error_no is the cause of this
            // if we set reject_unauthorized == false this means the server requires custom CA aka NODE_EXTRA_CA_CERTS
            self.fail_tls(ssl_error, false);
        }
    }

    /// The name check inside the handshake. See `WebSocket::server_identity`.
    pub(crate) fn server_identity(&self, ssl: &mut boringssl::c::SSL) -> boringssl::ServerIdentity {
        let Some(ws) = self.owner.get() else {
            return boringssl::ServerIdentity::Unchecked;
        };
        let hostname = identity_name(self.hostname.get().as_bytes(), || {
            ssl.servername().map(<[u8]>::to_vec)
        });
        ws.server_identity(self.tls_peer(), ssl, &hostname)
    }

    /// Through a proxy this socket's peer is the proxy. The tunnel handshakes with the target.
    fn tls_peer(&self) -> TlsPeer {
        if self.proxy.get().is_some() {
            TlsPeer::Proxy
        } else {
            TlsPeer::Target
        }
    }

    /// `server_identity` for the tunnel, whose peer is the target.
    pub(crate) fn tunnel_server_identity(
        &self,
        ssl: &mut boringssl::c::SSL,
        hostname: &[u8],
    ) -> boringssl::ServerIdentity {
        (self.owner.get()).map_or(boringssl::ServerIdentity::Unchecked, |ws| {
            ws.server_identity(TlsPeer::Target, ssl, hostname)
        })
    }

    /// `accepts_tls_peer` for the tunnel, whose peer is the target.
    pub(crate) fn accepts_tunnel_peer(
        &self,
        tls: &dyn ClientTls,
        chain_verified: bool,
        hostname: &[u8],
    ) -> bool {
        let handshake = TlsHandshake::First {
            context: self.context,
            peer: TlsPeer::Target,
        };
        (self.owner.get())
            .is_some_and(|ws| ws.accepts_tls_peer(handshake, tls, chain_verified, hostname))
    }

    pub(crate) fn handle_open(self: RefPtr<Self>, socket: Socket<SSL>) {
        log!("onOpen");
        // `us_internal_socket_after_open` zeroes the socket timeout when the
        // SEMI_SOCKET opens, so the value `connect()` armed only covered the
        // TCP connect. Re-arm so an accept-but-never-answer peer times out.
        socket.set_timeout(self.handshake_timeout());

        debug_assert!(!self.input_body_buf.get().is_empty());
        debug_assert!(self.to_send_len.get() == 0);

        if SSL {
            let hostname = self.hostname.get();
            if !hostname.is_empty() {
                socket.configure_http_client(
                    if bun_core::ip_address::is_ip_host(hostname.as_bytes()) {
                        None
                    } else {
                        Some(hostname.as_zstr().into())
                    },
                    bun_http::AlpnOffer::H1,
                );
            }
            if (self.owner.get()).is_some_and(|ws| ws.reject_unauthorized(self.tls_peer())) {
                socket.set_inline_reject();
            }
        }

        // If using proxy, set state to proxy_handshake
        if self.proxy.get().is_some() {
            self.state.set(State::ProxyHandshake);
        } else if !SSL {
            self.report_request();
        }

        self.to_send_len.set(self.input_body_buf.get().len());
        self.write_pending(|buf| Self::socket_write(socket, buf));
    }

    /// `input_body_buf` is the upgrade request, and the way to the server is open.
    fn report_request(&self) {
        if let Some(ws) = self.owner.get() {
            let socket = SocketTCP::from_any(self.tcp.get().socket);
            ws.will_send_request(self.input_body_buf.get(), socket);
        }
    }

    pub(crate) fn is_same_socket(&self, socket: Socket<SSL>) -> bool {
        // `InternalSocket` has no `PartialEq`; compare native handles.
        socket.get_native_handle() == self.tcp.get().get_native_handle()
    }

    /// Once the bytes received start with a complete response head, calls `on_head`
    /// with the parsed response and the bytes after it. Skips interim 1xx responses, and fails the
    /// connection if the head is malformed or too large. All interim responses together may be as
    /// large as one head, or a server could keep the client parsing them forever. The result
    /// depends only on the bytes received so far, not on how they were split across reads.
    fn with_response_head(&self, data: &[u8], on_head: impl FnOnce(&Response, &[u8])) {
        let cap = max_response_head_len();
        let options = HeadOptions {
            max_len: u32::try_from(cap).unwrap_or(u32::MAX),
            max_headers: usize::MAX,
            max_interim_len: cap,
            spare_capacity: 0,
        };
        match self.response_parser.with_mut(|p| p.feed(data, options)) {
            Ok(Some((response, rest))) => on_head(&response, rest),
            Ok(None) => {}
            Err(bun_http1::Error::HeadTooLong) => {
                self.terminate(ErrorCode::ResponseHeadersTooLarge);
            }
            Err(_) => self.terminate(ErrorCode::InvalidResponse),
        }
    }

    pub(crate) fn handle_data(self: RefPtr<Self>, socket: Socket<SSL>, data: &[u8]) {
        log!("onData");

        // For tunnel mode after successful upgrade, forward all data to the tunnel
        // The tunnel will decrypt and pass to the WebSocket client
        if self.state.get() == State::Done {
            if let Some(tunnel) = self.tunnel() {
                tunnel.receive(data);
            }
            return;
        }

        if !self.owner.is_set() {
            self.state.set(State::Failed);
            self.clear_data();
            socket.close(uws::CloseCode::Failure);
            return;
        }
        debug_assert!(self.is_same_socket(socket));

        // Handle proxy handshake response
        if self.state.get() == State::ProxyHandshake {
            self.handle_proxy_response(socket, data);
            return;
        }

        // Route through proxy tunnel if TLS handshake is in progress or complete
        if let Some(tunnel) = self.tunnel() {
            tunnel.receive(data);
            return;
        }

        self.handle_upgrade_response_data(data);
    }

    fn handle_upgrade_response_data(&self, data: &[u8]) {
        if self.response_body.get().is_some() {
            return self.handle_response_body(data);
        }
        self.with_response_head(data, |response, rest| {
            self.process_websocket_upgrade_response(response, rest);
        });
    }

    /// `response` and `rest` must not borrow `self`.
    fn process_websocket_upgrade_response(&self, response: &Response, rest: &[u8]) {
        let Some(ws) = self.owner.get() else {
            return self.terminate(ErrorCode::Cancel);
        };
        let vm = bun_jsc::virtual_machine::VirtualMachine::get();
        let is_101 = response.status_code == 101;
        self.span.describe(|r| {
            r.attr("http.response.status_code", i64::from(response.status_code));
        });
        // `ws` may follow a redirect.
        if !matches!(response.status_code, 101 | 300..400) {
            self.span.take().end_with(|r| {
                let mut digits = bun_core::fmt::ItoaBuf::new();
                r.error(bun_core::fmt::itoa(&mut digits, response.status_code), b"");
            });
        }
        let should_read_body = self.ws_mode && !is_upgrade(response);
        if should_read_body {
            self.response_body
                .set(Some(ResponseBody::from_response(response)));
            // Emit 'unexpected-response' and any body bytes that arrived with the head before
            // draining microtasks, like node:http, whose parser finishes its current chunk.
            let _scope = vm.enter_event_loop_scope();
            ws.did_receive_handshake_response(response, false, &[]);
            return self.handle_response_body(rest);
        }
        let verdict = {
            // Don't drain microtasks between 'upgrade' and 'open'. `did_connect` drains them
            // after 'open'.
            let _scope = is_101.then(|| vm.enter_event_loop_scope_without_checkpoint());
            let body: &[u8] = if is_101 { &[] } else { rest };
            ws.did_receive_handshake_response(response, true, body)
        };
        if !self.owner.is_set() {
            // The listener closed the WebSocket, so `did_connect` won't run. Drain microtasks
            // here instead.
            drop(vm.enter_event_loop_scope());
            return;
        }
        let deflate_params = if self.ws_mode {
            let HandshakeVerdict::Accepted { deflate } = verdict else {
                // An 'upgrade' listener threw, so nothing validated the response. Like npm ws, stay
                // CONNECTING until the user closes the WebSocket, and drop whatever else arrives.
                self.response_body.set(Some(ResponseBody::UntilClose));
                drop(vm.enter_event_loop_scope());
                return;
            };
            deflate
        } else if !is_101 {
            let status = BunString::create_format(format_args!("{}", response.status_code));
            return self.fail(ErrorCode::Expected101StatusCode, BunString::EMPTY, status);
        } else {
            match self.validate_upgrade(response) {
                Ok(deflate) => deflate,
                Err(code) => return self.terminate(code),
            }
        };
        self.complete_upgrade(deflate_params, rest);
    }

    fn handle_response_body(&self, data: &[u8]) {
        let (Some(mut body), Some(ws)) = (self.response_body.get(), self.owner.get()) else {
            return;
        };
        let mut chunk = data.to_vec();
        let ended = body.decode(&mut chunk);
        self.response_body.set(Some(body));
        // `ws` has no timeout for the body, so use ours as an idle timeout between chunks.
        if !ws.is_paused() {
            self.tcp.get().set_timeout(handshake_timeout_seconds());
        }
        if !chunk.is_empty() {
            ws.did_receive_response_body(&chunk);
        }
        if ended {
            self.terminate(ErrorCode::Ended);
        }
    }

    /// `pause()` / `resume()` while CONNECTING only apply to a non-upgrade response's body, never to
    /// the handshake. Data that was already read is still delivered. While paused, the idle timeout
    /// is off and the socket doesn't keep the process alive, like node:http.
    pub(crate) fn set_paused(&self, paused: bool) {
        if self.response_body.get().is_none() {
            return;
        }
        let tcp = self.tcp.get();
        if paused {
            tcp.set_timeout(0);
            self.poll_ref.unref(VirtualMachineRef::get().loop_ctx());
            tcp.pause_stream();
        } else {
            tcp.set_timeout(handshake_timeout_seconds());
            self.poll_ref.r#ref(VirtualMachineRef::get().loop_ctx());
            tcp.resume_stream();
        }
    }

    fn handle_proxy_response(self: &RefPtr<Self>, socket: Socket<SSL>, data: &[u8]) {
        log!("handleProxyResponse");
        self.with_response_head(data, |response, remain_buf| {
            self.process_proxy_response(socket, response, remain_buf);
        });
    }

    /// `response` and `remain_buf` must not borrow `self`.
    fn process_proxy_response(
        self: &RefPtr<Self>,
        socket: Socket<SSL>,
        response: &Response,
        remain_buf: &[u8],
    ) {
        if !bun_http::is_successful_connect_status(response.status_code) {
            let code = if response.status_code == 407 {
                ErrorCode::ProxyAuthenticationRequired
            } else {
                ErrorCode::ProxyConnectFailed
            };
            let mut status_line = response.status_code.to_string().into_bytes();
            if !response.status_text().is_empty() {
                status_line.push(b' ');
                status_line.extend_from_slice(response.status_text());
            }
            let detail = BunString::clone_latin1(&status_line);
            return self.fail(code, BunString::EMPTY, detail);
        }

        // Proxy tunnel established
        log!("Proxy tunnel established");

        // Proxy state must exist if we're in proxy_handshake state.
        let Some(target_https) = self.proxy.get().as_ref().map(|p| p.is_target_https()) else {
            self.terminate(ErrorCode::ProxyTunnelFailed);
            return;
        };

        // For wss:// through proxy, we need to do TLS handshake inside the tunnel
        if target_https {
            self.start_proxy_tls_handshake(remain_buf);
            return;
        }

        // For ws:// through proxy, send the WebSocket upgrade request (replaces
        // CONNECT request buffer; old Vec is dropped here).
        let request_buf = self
            .proxy
            .with_mut(|p| {
                p.as_mut()
                    .map(|p| p.take_websocket_request_buf().into_vec())
            })
            .unwrap_or_default();
        self.state.set(State::Reading);
        self.to_send_len.set(request_buf.len());
        self.input_body_buf.set(request_buf);
        self.report_request();

        // Send the WebSocket upgrade request
        if !self.write_pending(|buf| Self::socket_write(socket, buf)) {
            return;
        }

        // If there's remaining data after the proxy response, process it
        if !remain_buf.is_empty() {
            self.clone().handle_data(socket, remain_buf);
        }
    }

    /// Start TLS handshake inside the proxy tunnel for wss:// connections
    fn start_proxy_tls_handshake(self: &RefPtr<Self>, initial_data: &[u8]) {
        log!("startProxyTLSHandshake");

        // Get certificate verification setting
        let reject_unauthorized =
            (self.owner.get()).is_none_or(|ws| ws.reject_unauthorized(TlsPeer::Target));

        // Create proxy tunnel with all parameters.
        // Safely unwrap proxy state - it must exist if we're called from handle_proxy_response.
        // The shared borrow of `proxy` spans only `init`, which allocates.
        let tunnel = self.proxy.get().as_ref().map(|p| {
            WebSocketProxyTunnel::init(self.clone().upgrade_client_ref(), p.get_target_host())
        });
        let Some(tunnel) = tunnel else {
            self.terminate(ErrorCode::ProxyTunnelFailed);
            return;
        };

        // The handshake completes whatever the chain is: `WebSocket::accepts_tls_peer` judges it.
        let vm = bun_jsc::virtual_machine::VirtualMachine::get();
        let mut err = uws::create_bun_socket_error_t::none;
        let ctx = match self.ssl_config.get().as_deref() {
            Some(config) => vm.ssl_ctx_cache_get_or_create(
                &config.as_usockets_for_client_verification(),
                &mut err,
            ),
            None => vm.ssl_ctx_cache_get_or_create(
                &vm.tls_config(Default::default(), TlsRole::Client)
                    .as_usockets_for_client_verification(),
                &mut err,
            ),
        };

        // Start TLS handshake
        let Some(ctx) = ctx else {
            drop(tunnel);
            self.terminate(ErrorCode::ProxyTunnelFailed);
            return;
        };
        tunnel.start(ctx, reject_unauthorized, initial_data);

        // Re-check proxy state: `start` dispatches SSLWrapper callbacks that
        // can fail the client and take `proxy`.
        let unattached = self.proxy.with_mut(|proxy| match proxy.as_mut() {
            Some(p) => {
                p.set_tunnel(tunnel);
                None
            }
            None => Some(tunnel),
        });
        if let Some(tunnel) = unattached {
            // Nothing else holds the tunnel.
            drop(tunnel);
            self.terminate(ErrorCode::ProxyTunnelFailed);
            return;
        }
        self.state.set(State::Reading);
    }

    /// Called by WebSocketProxyTunnel when TLS handshake completes successfully
    pub(crate) fn on_proxy_tls_handshake_complete(&self) {
        log!("onProxyTLSHandshakeComplete");

        // Take the WebSocket upgrade request from proxy state (transfers
        // ownership) along with the tunnel to send it through.
        let step = self.proxy.with_mut(|proxy| {
            let p = proxy.as_mut()?;
            Some((
                p.take_websocket_request_buf().into_vec(),
                p.get_tunnel().cloned(),
            ))
        });
        let Some((request_buf, tunnel)) = step else {
            self.terminate(ErrorCode::ProxyTunnelFailed);
            return;
        };
        // This is a TLS renegotiation. The request was already sent after the first handshake.
        if request_buf.is_empty() {
            return;
        }
        // TLS handshake done - free the CONNECT request buffer and send the
        // WebSocket upgrade request through the tunnel.
        self.state.set(State::Reading);
        self.clear_input();
        // Store it in input_body_buf so handle_writable can retry on drain.
        self.to_send_len.set(request_buf.len());
        self.input_body_buf.set(request_buf);

        // Send through the tunnel (will be encrypted). Buffer any unwritten
        // portion in to_send so handle_writable retries when the socket drains.
        let Some(tunnel) = tunnel else {
            self.terminate(ErrorCode::ProxyTunnelFailed);
            return;
        };
        self.report_request();
        self.write_pending(|buf| tunnel.write(buf).ok());
    }

    /// Called by WebSocketProxyTunnel with decrypted data from the TLS tunnel
    pub(crate) fn handle_decrypted_data(&self, data: &[u8]) {
        log!("handleDecryptedData: {} bytes", data.len());
        // Process as if it came directly from the socket.
        self.handle_upgrade_response_data(data);
    }

    pub(crate) fn handle_end(self: RefPtr<Self>) {
        log!("onEnd");
        self.terminate(ErrorCode::Ended);
    }

    /// The global `WebSocket`'s checks on a 101 (RFC 6455 §4.1). Returns the negotiated
    /// `permessage-deflate` params, if any. `ws` validates in JS instead: see `HandshakeVerdict`.
    fn validate_upgrade(
        &self,
        response: &Response,
    ) -> Result<Option<WebSocketDeflate::Params>, ErrorCode> {
        let mut upgrade_header = Header::new(b"", b"");
        let mut connection_header_seen = false;
        let mut connection_has_upgrade = false;
        let mut websocket_accept_header = Header::new(b"", b"");
        let mut protocol_header_seen = false;

        let mut deflate_params: Option<WebSocketDeflate::Params> = None;

        for header in response.headers.iter() {
            match header.name().len() {
                len if len == b"Connection".len() => {
                    if strings::eql_case_insensitive_ascii_ignore_length(
                        header.name(),
                        b"Connection",
                    ) {
                        connection_header_seen = true;
                        connection_has_upgrade |= header_has_token(header.value(), b"upgrade");
                    }
                }
                len if len == b"Upgrade".len() => {
                    if upgrade_header.name().is_empty()
                        && strings::eql_case_insensitive_ascii_ignore_length(
                            header.name(),
                            b"Upgrade",
                        )
                    {
                        upgrade_header = header;
                    }
                }
                len if len == b"Sec-WebSocket-Version".len() => {
                    if strings::eql_case_insensitive_ascii_ignore_length(
                        header.name(),
                        b"Sec-WebSocket-Version",
                    ) {
                        if !strings::eql_comptime(header.value(), b"13") {
                            return Err(ErrorCode::InvalidWebsocketVersion);
                        }
                    }
                }
                len if len == b"Sec-WebSocket-Accept".len() => {
                    if websocket_accept_header.name().is_empty()
                        && strings::eql_case_insensitive_ascii_ignore_length(
                            header.name(),
                            b"Sec-WebSocket-Accept",
                        )
                    {
                        websocket_accept_header = header;
                    }
                }
                len if len == b"Sec-WebSocket-Protocol".len() => {
                    if strings::eql_case_insensitive_ascii_ignore_length(
                        header.name(),
                        b"Sec-WebSocket-Protocol",
                    ) {
                        let valid = 'brk: {
                            // Can't have multiple protocol headers in the response.
                            if protocol_header_seen {
                                break 'brk false;
                            }

                            protocol_header_seen = true;

                            let mut iterator = HeaderValueIterator::init(header.value());

                            let Some(protocol) = iterator.next() else {
                                // Can't be empty.
                                break 'brk false;
                            };

                            // Can't have multiple protocols.
                            if iterator.next().is_some() {
                                break 'brk false;
                            }

                            // Protocol must be in the list of allowed protocols.
                            if !self.subprotocols.get().contains(protocol) {
                                break 'brk false;
                            }

                            if let Some(ws) = self.owner.get() {
                                ws.set_protocol(protocol);
                            }
                            true
                        };

                        if !valid {
                            return Err(ErrorCode::MismatchClientProtocol);
                        }
                    }
                }
                len if len == b"Sec-WebSocket-Extensions".len() => {
                    if strings::eql_case_insensitive_ascii_ignore_length(
                        header.name(),
                        b"Sec-WebSocket-Extensions",
                    ) {
                        // RFC 6455 §9.1: only extensions we offered are allowed, each at most once.
                        if !self.offered_deflate || deflate_params.is_some() {
                            return Err(ErrorCode::UnsupportedExtension);
                        }
                        deflate_params = parse_deflate_response(header.value());
                        if deflate_params.is_none() {
                            return Err(ErrorCode::UnsupportedExtension);
                        }
                    }
                }
                _ => {}
            }
        }

        if upgrade_header
            .name()
            .len()
            .min(upgrade_header.value().len())
            == 0
        {
            return Err(ErrorCode::MissingUpgradeHeader);
        }

        if !connection_header_seen {
            return Err(ErrorCode::MissingConnectionHeader);
        }

        if websocket_accept_header
            .name()
            .len()
            .min(websocket_accept_header.value().len())
            == 0
        {
            return Err(ErrorCode::MissingWebsocketAcceptHeader);
        }

        if !protocol_header_seen && !self.subprotocols.get().is_empty() {
            return Err(ErrorCode::MissingClientProtocol);
        }

        if !connection_has_upgrade {
            return Err(ErrorCode::InvalidConnectionHeader);
        }

        if !strings::eql_case_insensitive_ascii(upgrade_header.value(), b"websocket", true) {
            return Err(ErrorCode::InvalidUpgradeHeader);
        }

        if websocket_accept_header.value() != &self.expected_accept[..] {
            return Err(ErrorCode::MismatchWebsocketAcceptHeader);
        }

        Ok(deflate_params)
    }

    /// The 101 passed validation: hand the socket to the connected client. `remain_buf` holds the
    /// bytes received after the response head.
    fn complete_upgrade(
        &self,
        deflate_params: Option<WebSocketDeflate::Params>,
        remain_buf: &[u8],
    ) {
        self.span.take().end();
        // Check if we're using a proxy tunnel (wss:// through HTTP proxy)
        if let Some(tunnel) = self.tunnel() {
            // wss:// through HTTP proxy: use tunnel mode
            // For tunnel mode, the upgrade client STAYS ALIVE to forward socket data to the tunnel.
            // The socket continues to call handle_data on the upgrade client, which forwards to tunnel.
            // The tunnel forwards decrypted data to the WebSocket client.
            bun_jsc::mark_binding!();
            let tcp = self.tcp.get();
            if tcp.is_closed() {
                self.terminate(ErrorCode::Cancel);
            } else if let Some(ws) = self.owner.take() {
                tcp.set_timeout(0);
                log!("onDidConnect (tunnel mode)");

                // The TCP socket's ref (released in handle_close) is what keeps this struct alive
                // to forward socket data to the tunnel after we switch to .done.
                self.state.set(State::Done);
                // The connected client holds its own.
                self.poll_ref.unref(VirtualMachineRef::get().loop_ctx());

                // Create the WebSocket client with the tunnel
                ws.did_connect_with_tunnel(&tunnel, remain_buf, deflate_params);
            } else {
                tcp.close(uws::CloseCode::Failure);
            }
            return;
        }

        // Normal (non-tunnel) mode — original code path. Transfer the
        // custom `OwnedSslCtx` to the connected WebSocket (it must outlive
        // the upgrade client because the socket's SSL* still references the
        // SSL_CTX inside it).
        let saved_secure = self.secure.replace(None); // prevent clear_data from freeing it
        // The connected client checks a TLS renegotiation against this name.
        let verified_hostname = self.hostname.take();
        self.clear_data();
        bun_jsc::mark_binding!();
        let tcp = self.tcp.get();
        if tcp.is_closed() {
            return self.terminate(ErrorCode::Cancel);
        }
        let Some(ws) = self.owner.get() else {
            return tcp.close(uws::CloseCode::Failure);
        };
        tcp.set_timeout(0);
        log!("onDidConnect");

        // Normal mode: pass socket directly to WebSocket client
        let Some((socket, _socket_ref)) = UnownedSocket::take_from(self) else {
            return self.terminate(ErrorCode::FailedToConnect);
        };
        self.owner.clear();
        let vm = VirtualMachineRef::get();
        let client = Client::<SSL>::init(
            &ws,
            vm.client_socket_groups_in(vm.context_of(self.context)),
            socket,
            remain_buf,
            deflate_params,
            saved_secure,
            verified_hostname.as_bytes(),
        );
        ws.did_connect(client, deflate_params);
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let mut cost: usize = core::mem::size_of::<Self>();
        cost += self.response_parser.get().memory_cost();
        cost += self.to_send_len.get();
        cost
    }

    pub(crate) fn handle_writable(self: RefPtr<Self>, socket: Socket<SSL>) {
        debug_assert!(self.is_same_socket(socket));

        // Forward to proxy tunnel if active
        if let Some(tunnel) = self.tunnel() {
            tunnel.on_writable();
            // In .done state (after WebSocket upgrade), just handle tunnel writes
            if self.state.get() == State::Done {
                return;
            }

            // Flush any unwritten upgrade request bytes through the tunnel
            if self.to_send_len.get() == 0 {
                return;
            }
            self.write_pending(|buf| self.tunnel()?.write(buf).ok());
            return;
        }

        if self.to_send_len.get() == 0 {
            return;
        }

        self.write_pending(|buf| Self::socket_write(socket, buf));
    }

    pub(crate) fn handle_timeout(self: RefPtr<Self>) {
        if self.state.get() == State::Done {
            self.tcp.get().close_now();
            return;
        }
        self.terminate(ErrorCode::Timeout);
    }

    pub(crate) fn handle_connect_error(self: RefPtr<Self>, socket: Socket<SSL>, errno: c_int) {
        let code: &'static str = if socket.dns_error() != 0 {
            "ENOTFOUND"
        } else {
            socket_errno_name(errno).unwrap_or("ECONNREFUSED")
        };
        self.fail(
            ErrorCode::FailedToConnect,
            BunString::static_(code),
            BunString::EMPTY,
        );
    }
}

impl<const SSL: bool> HTTPClient<SSL> {
    const TYPE_NAME: &'static str = if SSL {
        "http.websocket_client.WebSocketUpgradeClient.NewHTTPUpgradeClient(true)"
    } else {
        "http.websocket_client.WebSocketUpgradeClient.NewHTTPUpgradeClient(false)"
    };

    pub(crate) fn clear_input(&self) {
        self.input_body_buf.set(Vec::new());
        self.to_send_len.set(0);
    }

    pub(crate) fn clear_data(&self) {
        self.poll_ref.unref(VirtualMachineRef::get().loop_ctx());

        self.subprotocols.with_mut(|s| s.clear_and_free());
        self.clear_input();
        self.response_parser.set(ResponseParser::default());

        if !self.hostname.get().is_empty() {
            self.hostname.set(ZBox::default());
        }

        self.proxy.set(None);
        self.ssl_config.set(None);
        // secure: Option<OwnedSslCtx> — Drop releases the ref taken in `connect`.
        self.secure.set(None);
    }
}

impl<const SSL: bool> Drop for HTTPClient<SSL> {
    fn drop(&mut self) {
        self.clear_data();
        debug_assert!(self.tcp.get().is_detached());
        bun_core::scoped_log!(alloc, "destroy({}) = {:p}", Self::TYPE_NAME, self);
    }
}

fn socket_errno_name(errno: c_int) -> Option<&'static str> {
    uws::SocketGroup::errno(errno).map(Into::into)
}

/// Errno name after `socket(2)` / `connect(2)` failed synchronously. Winsock doesn't set `errno`.
fn last_connect_error_code() -> BunString {
    if cfg!(windows) {
        return BunString::EMPTY;
    }
    socket_errno_name(bun_core::ffi::errno()).map_or(BunString::EMPTY, BunString::static_)
}

fn write_header_line(buf: &mut Vec<u8>, name: &[u8], value: &[u8]) {
    buf.extend_from_slice(name);
    buf.extend_from_slice(b": ");
    buf.extend_from_slice(value);
    buf.extend_from_slice(b"\r\n");
}

struct BuildRequestResult {
    body: Vec<u8>,
    expected_accept: [u8; 28],
}

fn build_request_body(
    vm: &VirtualMachineRef,
    request: &Request,
    protocols: &[u8],
) -> BuildRequestResult {
    let extra_headers = &request.headers;
    // Validate and use user key, or generate a new one
    use bun_base64::zig_base64::STANDARD as B64_STD;
    let mut encoded_buf = [0u8; 24];
    let key: &[u8] = 'blk: {
        if let Some(k_slice) = extra_headers.get(b"sec-websocket-key") {
            let mut decoded_buf = [0u8; 24];
            if B64_STD.decoder.calc_size_for_slice(k_slice) == Ok(16)
                && B64_STD.decoder.decode(&mut decoded_buf, k_slice).is_ok()
            {
                break 'blk k_slice;
            }
        }
        // RFC 6455 §4.1: base64 of a randomly selected 16-byte value.
        B64_STD
            .encoder
            .encode(&mut encoded_buf, &vm.rare_data().entropy::<16>())
    };

    // Compute the expected Sec-WebSocket-Accept value per RFC 6455 §4.2.2:
    // base64(SHA-1(Sec-WebSocket-Key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"))
    let expected_accept = compute_accept_value(key);

    // Append raw bytes. Formatting header bytes with `Display` would replace invalid UTF-8.
    let mut body: Vec<u8> = Vec::new();
    body.extend_from_slice(b"GET ");
    body.extend_from_slice(&request.resource);
    body.extend_from_slice(b" HTTP/1.1\r\n");
    match extra_headers.get(b"host") {
        Some(user_host) => write_header_line(&mut body, b"Host", user_host),
        None => {
            let host_fmt = HostFormatter {
                default_port: request.scheme.default_port(),
                host: &request.host,
                port: Some(request.port),
            };
            write!(&mut body, "Host: {host_fmt}\r\n").expect("infallible: in-memory write");
        }
    }
    body.extend_from_slice(
        b"Connection: Upgrade\r\n\
          Upgrade: websocket\r\n\
          Sec-WebSocket-Version: 13\r\n",
    );
    if let Some(extensions) = &request.extensions {
        write_header_line(&mut body, b"Sec-WebSocket-Extensions", extensions);
    }
    write_header_line(&mut body, b"Sec-WebSocket-Key", key);
    if !protocols.is_empty() {
        write_header_line(&mut body, b"Sec-WebSocket-Protocol", protocols);
    }

    // Add Authorization header from URL credentials if user didn't provide one
    if let Some(auth) = &request.authorization {
        if extra_headers.get(b"authorization").is_none() {
            write_header_line(&mut body, b"Authorization", auth);
        }
    }

    use bun_http_types::ETag::HeaderEntryColumns;
    let names = extra_headers.entries.items_name();
    let values = extra_headers.entries.items_value();
    for (name, value) in names.iter().zip(values) {
        let name = extra_headers.as_str(*name);
        if strings::eql_any_case_insensitive_ascii(
            name,
            &[
                b"host",
                b"connection",
                b"upgrade",
                b"sec-websocket-version",
                b"sec-websocket-extensions",
                b"sec-websocket-key",
                b"sec-websocket-protocol",
            ],
        ) {
            continue;
        }
        write_header_line(&mut body, name, extra_headers.as_str(*value));
    }
    body.extend_from_slice(b"\r\n");

    BuildRequestResult {
        body,
        expected_accept,
    }
}

/// Validates the server's response to the global `WebSocket`'s offer, which is always
/// `permessage-deflate; client_max_window_bits` (`Options::extensions`), and
/// returns the negotiated params (RFC 7692 §7.1). `None` for a different extension, an unknown or
/// repeated parameter, or a missing or out-of-range value.
fn parse_deflate_response(response: &[u8]) -> Option<WebSocketDeflate::Params> {
    let mut parts = strings::split(response, b";").map(|part| strings::trim(part, b" \t"));
    if parts.next()? != b"permessage-deflate" {
        return None;
    }
    let mut params = WebSocketDeflate::Params::default();
    let (mut server_bits, mut client_bits) = (None, None);
    for part in parts {
        let (key, bits) = match strings::split_once_char(part, b'=') {
            Some((key, value)) => (key, Some(parse_window_bits(value)?)),
            None => (part, None),
        };
        match (key, bits) {
            (b"server_no_context_takeover", None) if params.server_no_context_takeover == 0 => {
                params.server_no_context_takeover = 1;
            }
            (b"client_no_context_takeover", None) if params.client_no_context_takeover == 0 => {
                params.client_no_context_takeover = 1;
            }
            (b"server_max_window_bits", Some(_)) if server_bits.is_none() => server_bits = bits,
            (b"client_max_window_bits", Some(_)) if client_bits.is_none() => client_bits = bits,
            _ => return None,
        }
    }
    params.server_max_window_bits = server_bits.unwrap_or(params.server_max_window_bits);
    params.client_max_window_bits = client_bits.unwrap_or(params.client_max_window_bits);
    Some(params)
}

/// Returns the name the certificate must match: `hostname` (`tls.serverName` or the URL's host), falling back to the SNI.
fn identity_name(
    hostname: &[u8],
    servername: impl FnOnce() -> Option<Vec<u8>>,
) -> std::borrow::Cow<'_, [u8]> {
    if !hostname.is_empty() {
        hostname.into()
    } else {
        servername().unwrap_or_default().into()
    }
}

pub(crate) type HttpUpgradeClient = HTTPClient<false>;
pub(crate) type HttpsUpgradeClient = HTTPClient<true>;
