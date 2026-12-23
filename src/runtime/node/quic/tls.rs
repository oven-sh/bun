use core::ffi::c_int;
use core::net::IpAddr;

use bun_boringssl_sys as ssl;
use bun_core::SensitiveCString;
use bun_jsc::{JSGlobalObject, JSValue, JsResult, StringJsc};
use bun_uws as uws;
use bun_uws::TlsRole;

use super::endpoint::{QUIC_VERSION_1, QUIC_VERSION_2};

pub(super) struct TlsConfig {
    pub role: TlsRole,
    pub alpn: Vec<u8>,
    /// Ends with a NUL.
    pub servername: Vec<u8>,
    pub certs_pem: Vec<SensitiveCString>,
    pub keys_pem: Vec<SensitiveCString>,
    /// `None` is the default CA store.
    pub ca_pem: Option<Vec<SensitiveCString>>,
    /// `ca_pem` is the list of `tls.setDefaultCACertificates()`, which a server trusts and doesn't announce.
    pub ca_is_default: bool,
    pub crl_pem: Vec<SensitiveCString>,
    pub verify_peer_strict: bool,
    pub verify_hostname: bool,
    pub verify_client: bool,
    pub keylog: bool,
    /// 0-RTT early data (`enableEarlyData`, default on — RFC 8446 §2.3).
    pub enable_early_data: bool,
    pub ciphers: Option<Vec<u8>>,
    pub groups: Option<Vec<u8>>,
}

fn value_to_bytes(global: &JSGlobalObject, value: JSValue) -> JsResult<Option<Vec<u8>>> {
    if value.is_empty_or_undefined_or_null() {
        return Ok(None);
    }
    if value.is_string() {
        return Ok(Some(
            bun_core::String::from_js(value, global)?.to_owned_slice(),
        ));
    }
    if let Some(buf) = value.as_array_buffer(global) {
        return Ok(Some(buf.byte_slice().to_vec()));
    }
    Ok(None)
}

fn collect_pem(global: &JSGlobalObject, value: JSValue) -> JsResult<Vec<Vec<u8>>> {
    let mut out = Vec::new();
    if value.is_array() {
        let len = value.get_length(global)? as u32;
        for i in 0..len {
            out.extend(value_to_bytes(global, value.get_index(global, i)?)?);
        }
    } else {
        out.extend(value_to_bytes(global, value)?);
    }
    Ok(out)
}

/// Returns each CRL of a PEM as its own entry, because `us_ssl_ctx_build_raw` reads one CRL per entry.
fn split_crls(mut pem: &[u8]) -> Vec<SensitiveCString> {
    const BEGIN: &[u8] = b"-----BEGIN X509 CRL-----";
    let mut crls = Vec::new();
    let mut after_begin = bun_core::strings::index_of(pem, BEGIN).map_or(0, |at| at + 1);
    while let Some(next) = bun_core::strings::index_of(&pem[after_begin..], BEGIN) {
        let (crl, rest) = pem.split_at(after_begin + next);
        crls.push(SensitiveCString::new(crl));
        pem = rest;
        after_begin = 1;
    }
    crls.push(SensitiveCString::new(pem));
    crls
}

fn c_strings(pems: &[Vec<u8>]) -> impl Iterator<Item = SensitiveCString> {
    pems.iter().map(|pem| SensitiveCString::new(pem))
}

/// The TLS 1.3 cipher suites BoringSSL implements (RFC 8446 appendix B.4
/// names).
const TLS13_AES_128_GCM_SHA256: &[u8] = b"TLS_AES_128_GCM_SHA256";
const TLS13_AES_256_GCM_SHA384: &[u8] = b"TLS_AES_256_GCM_SHA384";
const TLS13_CHACHA20_POLY1305_SHA256: &[u8] = b"TLS_CHACHA20_POLY1305_SHA256";

// `node_quic_shim.c` asserts these, and the `SSL_EARLY_DATA_*` values below, against BoringSSL's headers.
const SSL_COMPLIANCE_POLICY_FIPS_202205: c_int = 1;
const SSL_COMPLIANCE_POLICY_WPA3_192_202304: c_int = 3;

fn tls13_policy_for_ciphers(ciphers: &[u8]) -> Option<c_int> {
    let mut has_128 = false;
    let mut has_256 = false;
    let mut has_chacha = false;
    for name in bun_core::strings::split(ciphers, b":") {
        if name == TLS13_AES_128_GCM_SHA256 {
            has_128 = true;
        } else if name == TLS13_AES_256_GCM_SHA384 {
            has_256 = true;
        } else if name == TLS13_CHACHA20_POLY1305_SHA256 {
            has_chacha = true;
        }
    }
    if has_256 && !has_128 && !has_chacha {
        Some(SSL_COMPLIANCE_POLICY_WPA3_192_202304)
    } else if !has_chacha && (has_128 || has_256) {
        Some(SSL_COMPLIANCE_POLICY_FIPS_202205)
    } else {
        None
    }
}

impl TlsConfig {
    pub(super) fn from_js(global: &JSGlobalObject, tls: JSValue, role: TlsRole) -> JsResult<Self> {
        let mut given = bun_http::ssl_config::Builder::default();
        if tls.is_object()
            && let Some(v) = tls.get(global, "ca")?
        {
            let certificates = collect_pem(global, v)?;
            given.ca = Some(bun_http::ssl_config::CertificateList::new(
                certificates.iter().map(Vec::as_slice),
            ));
        }
        let trust = global.bun_vm().tls_config(given, role);
        let mut config = TlsConfig {
            role,
            alpn: Vec::new(),
            // As in Node: https://github.com/nodejs/node/blob/v26.5.0/src/quic/tlscontext.h#L182
            servername: b"localhost\0".to_vec(),
            certs_pem: Vec::new(),
            keys_pem: Vec::new(),
            ca_pem: trust
                .ca_bytes()
                .map(|certs| certs.map(SensitiveCString::new).collect()),
            ca_is_default: trust.ca_is_default,
            crl_pem: Vec::new(),
            verify_peer_strict: false,
            verify_hostname: false,
            verify_client: false,
            keylog: false,
            enable_early_data: true,
            ciphers: None,
            groups: None,
        };
        if !tls.is_object() {
            return Ok(config);
        }
        if let Some(v) = tls.get(global, "alpn")? {
            if let Some(bytes) = value_to_bytes(global, v)? {
                config.alpn = bytes;
            }
        }
        if let Some(v) = tls.get(global, "servername")? {
            let mut bytes = bun_core::String::from_js(v, global)?.to_owned_slice();
            if bun_core::strings::contains_char(&bytes, 0) {
                return Err(global.throw_invalid_arguments(format_args!(
                    "servername must not contain null bytes"
                )));
            }
            bytes.push(0);
            config.servername = bytes;
        }
        if let Some(v) = tls.get(global, "certs")? {
            config.certs_pem = c_strings(&collect_pem(global, v)?).collect();
        }
        if let Some(v) = tls.get(global, "keys")? {
            config.keys_pem = c_strings(&collect_pem(global, v)?).collect();
        }
        if let Some(v) = tls.get(global, "crl")? {
            config.crl_pem = collect_pem(global, v)?
                .iter()
                .flat_map(|pem| split_crls(pem))
                .collect();
        }
        if let Some(v) = tls.get(global, "verifyPeerStrict")? {
            config.verify_peer_strict = v.to_boolean();
        }
        if let Some(v) = tls.get(global, "verifyHostname")? {
            config.verify_hostname = v.to_boolean();
        }
        if let Some(v) = tls.get(global, "verifyClient")? {
            config.verify_client = v.to_boolean();
        }
        if let Some(v) = tls.get(global, "keylog")? {
            config.keylog = v.to_boolean();
        }
        if let Some(v) = tls.get(global, "enableEarlyData")? {
            config.enable_early_data = v.to_boolean();
        }
        if let Some(v) = tls.get(global, "ciphers")? {
            config.ciphers = Some(bun_core::String::from_js(v, global)?.to_owned_slice());
        }
        if let Some(v) = tls.get(global, "groups")? {
            let mut bytes = bun_core::String::from_js(v, global)?.to_owned_slice();
            bytes.push(0);
            config.groups = Some(bytes);
        }
        Ok(config)
    }
}

/// RFC 8446 §2.3.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum EarlyData {
    NotAttempted,
    Rejected,
    Accepted,
}

pub(super) fn early_data_info(ssl: &ssl::SSL) -> EarlyData {
    const SSL_EARLY_DATA_UNKNOWN: c_int = 0;
    const SSL_EARLY_DATA_DISABLED: c_int = 1;
    const SSL_EARLY_DATA_NO_SESSION_OFFERED: c_int = 5;
    if ssl::SSL_early_data_accepted(ssl) != 0 {
        return EarlyData::Accepted;
    }
    match ssl::SSL_get_early_data_reason(ssl) {
        SSL_EARLY_DATA_UNKNOWN | SSL_EARLY_DATA_DISABLED | SSL_EARLY_DATA_NO_SESSION_OFFERED => {
            EarlyData::NotAttempted
        }
        _ => EarlyData::Rejected,
    }
}

/// lsquic borrows the raw pointer; this struct owns it.
pub(super) struct TlsContext {
    ctx: ssl::OwnedSslCtx,
    side: Side,
}

enum Side {
    /// Keep the wire-format ALPN alive at a stable heap address: BoringSSL
    /// stores the `arg` pointer we pass to `SSL_CTX_set_alpn_select_cb` and
    /// the callback dereferences it on every ClientHello.
    #[expect(
        clippy::box_collection,
        reason = "BoringSSL keeps the `arg` pointer (this Vec's header address) across ClientHellos, so the Vec must not move; the Box pins it"
    )]
    Server { _alpn: Option<Box<Vec<u8>>> },
    /// Its tickets carry it.
    Client { session_id_context: [u8; 32] },
}

/// A resumed handshake checks no certificate, so this covers all that decides which server is accepted.
fn client_session_id_context(
    options: &uws::SocketContext::BunSocketContextOptions,
    config: &TlsConfig,
) -> [u8; 32] {
    let mut id = options.digest();
    let mut hasher = bun_sha_hmac::SHA256::init();
    hasher.update(&id);
    if config.ca_pem.is_none() {
        hasher.update(bun_uws_sys::socket_context::c::us_get_default_ca_store_digest());
    }
    hasher.update(&[
        u8::from(config.verify_peer_strict),
        u8::from(config.verify_hostname),
    ]);
    hasher.update(&config.servername);
    hasher.r#final(&mut id);
    id
}

/// Returns the session of the lsquic conn that owns `ssl`, which must be live.
unsafe fn session_of<'a>(ssl: *const ssl::SSL) -> Option<&'a super::session::QuicSession> {
    // SAFETY: lsquic keeps the SSL -> conn link for as long as the SSL lives.
    let conn = unsafe { bun_lsquic_sys::lsquic_ssl_to_conn(ssl) }?;
    let ctx = bun_lsquic_sys::lsquic_conn_get_ctx(conn);
    // SAFETY: the ctx of a conn is null or its session (`NqVtable`).
    unsafe { ctx.cast::<super::session::QuicSession>().as_ref() }
}

/// SAFETY: one of our engines is driving the handshake of `ssl`.
unsafe extern "C" fn keylog_cb(ssl: *const ssl::SSL, line: bun_core::CStrRef<'_>) {
    // SAFETY: BoringSSL passes the SSL of the handshake that made the line.
    let Some(session) = (unsafe { session_of(ssl) }) else {
        return;
    };
    let bytes = line.to_cstr().to_bytes().to_vec();
    session.push_event(super::session::SessionEvent::Keylog(bytes));
}

/// BoringSSL calls this once it has parsed a server handshake's ClientHello.
unsafe extern "C" fn client_hello_cb(hello: *const ssl::SSL_CLIENT_HELLO) -> c_int {
    // SAFETY: BoringSSL passes a live ClientHello, and `ssl` is the SSL of its handshake.
    if let Some(session) = unsafe { session_of((*hello).ssl) } {
        session.on_client_hello();
    }
    ssl::ssl_select_cert_success
}

unsafe extern "C" fn alpn_select_cb(
    _ssl: &ssl::SSL,
    out: *mut *const u8,
    outlen: *mut u8,
    inbuf: *const u8,
    inlen: u32,
    arg: *mut core::ffi::c_void,
) -> c_int {
    if arg.is_null() {
        return ssl::SSL_TLSEXT_ERR_NOACK;
    }
    // SAFETY: non-null `arg` is the Vec<u8> the context owns and keeps alive for
    // the SSL_CTX's life; `inbuf[..inlen]` is the client's wire-format ALPN
    // list, valid for this callback.
    unsafe {
        let server: &Vec<u8> = &*arg.cast::<Vec<u8>>();
        if ssl::SSL_select_next_proto(
            out.cast_mut().cast(),
            outlen,
            server.as_ptr(),
            server.len() as u32,
            inbuf,
            inlen,
        ) == ssl::OPENSSL_NPN_NEGOTIATED
        {
            ssl::SSL_TLSEXT_ERR_OK
        } else {
            ssl::SSL_TLSEXT_ERR_ALERT_FATAL
        }
    }
}

#[derive(Clone, Copy)]
enum BuildError {
    USockets(uws::create_bun_socket_error_t),
    /// Of `ERR_get_error`.
    BoringSsl(u32),
    CipherPolicy,
    Groups,
    Alpn,
    NoServername,
    BindHostname,
}

impl BuildError {
    fn message(self) -> &'static [u8] {
        match self {
            Self::USockets(err) => err.message().unwrap_or_default(),
            Self::BoringSsl(packed) => {
                // SAFETY: the options name no file, so it is no system error, and the other reasons are static.
                let reason = unsafe { ssl::ERR_reason_error_string(packed) };
                reason.to_cstr().to_bytes()
            }
            Self::CipherPolicy => b"failed to apply cipher policy",
            Self::Groups => b"invalid TLS groups list",
            Self::Alpn => b"failed to set ALPN protocols",
            Self::NoServername => b"verifyHostname requires a non-empty servername",
            Self::BindHostname => b"failed to bind hostname for certificate verification",
        }
    }
}

impl TlsContext {
    /// Throws what Node throws: https://github.com/nodejs/node/blob/v26.5.0/src/quic/endpoint.cc#L1198-L1203
    pub(super) fn new(global: &JSGlobalObject, config: &TlsConfig) -> JsResult<Self> {
        Self::build(config).map_err(|err| {
            let reason = bstr::BStr::new(err.message());
            global
                .err(
                    bun_jsc::ErrorCode::INVALID_STATE,
                    format_args!("Failed to create TLS context: {reason}"),
                )
                .throw()
        })
    }

    fn build(config: &TlsConfig) -> Result<Self, BuildError> {
        let mut err = uws::create_bun_socket_error_t::none;
        let options = uws::SocketContext::BunSocketContextOptions {
            cert: Some(&*config.certs_pem).into(),
            key: Some(&*config.keys_pem).into(),
            ca: config.ca_pem.as_deref().into(),
            ca_is_default: i32::from(config.ca_is_default),
            crl: Some(&*config.crl_pem).into(),
            ssl_min_version: ssl::TLS1_3_VERSION.into(),
            ssl_max_version: ssl::TLS1_3_VERSION.into(),
            ..Default::default()
        };
        let side = match config.role {
            TlsRole::Server => Side::Server { _alpn: None },
            TlsRole::Client => Side::Client {
                session_id_context: client_session_id_context(&options, config),
            },
        };
        let built = match &side {
            Side::Server { .. } => options.create_ssl_context(&mut err),
            Side::Client { session_id_context } => {
                options.create_ssl_context_with_digest(session_id_context, &mut err)
            }
        };
        let Some(owned) = built else {
            let packed = ssl::ERR_get_error();
            ssl::ERR_clear_error();
            return Err(match err {
                uws::create_bun_socket_error_t::none => BuildError::BoringSsl(packed),
                err => BuildError::USockets(err),
            });
        };
        let ctx = owned.as_ptr();
        let mut this = TlsContext { ctx: owned, side };
        // SAFETY: `ctx` is live and nothing else has it yet. The pointers it's given are NUL-terminated or come with a length.
        unsafe {
            if let Some(policy) = config.ciphers.as_deref().and_then(tls13_policy_for_ciphers) {
                // A policy also sets the versions and the signature algorithms.
                if ssl::SSL_CTX_set_compliance_policy(ctx, policy) != 1
                    || ssl::SSL_CTX_set_min_proto_version(ctx, ssl::TLS1_3_VERSION) != 1
                    || ssl::SSL_CTX_set_max_proto_version(ctx, ssl::TLS1_3_VERSION) != 1
                    || us_ssl_ctx_set_verify_signature_algorithms(ctx) != 1
                {
                    return Err(BuildError::CipherPolicy);
                }
            }
            if let Some(groups) = &config.groups {
                if ssl::SSL_CTX_set1_groups_list(ctx, groups.as_ptr().cast()) != 1 {
                    return Err(BuildError::Groups);
                }
            }

            ssl::SSL_CTX_set_early_data_enabled(ctx, config.enable_early_data as c_int);
            if config.keylog {
                ssl::SSL_CTX_set_keylog_callback(ctx, Some(keylog_cb));
            }
            if config.role == TlsRole::Server {
                ssl::SSL_CTX_set_select_certificate_cb(ctx, Some(client_hello_cb));
                if config.verify_client {
                    // SSL_VERIFY_PEER alone matches Node's TLS 1.3 semantics (see QuicSession::maybe_report_handshake).
                    ssl::SSL_CTX_set_verify(ctx, ssl::SSL_VERIFY_PEER, None);
                }
                if !config.alpn.is_empty() {
                    let alpn = Box::new(config.alpn.clone());
                    // The callback's `arg` is the heap address of the boxed
                    // Vec (stable for the box's life, which is `this`'s).
                    ssl::SSL_CTX_set_alpn_select_cb(
                        &this.ctx,
                        Some(alpn_select_cb),
                        (&raw const *alpn).cast_mut().cast(),
                    );
                    this.side = Side::Server { _alpn: Some(alpn) };
                }
            } else {
                if !config.alpn.is_empty()
                    && ssl::SSL_CTX_set_alpn_protos(ctx, config.alpn.as_ptr(), config.alpn.len())
                        != 0
                {
                    return Err(BuildError::Alpn);
                }
                let mode = if config.verify_peer_strict {
                    ssl::SSL_VERIFY_PEER
                } else {
                    ssl::SSL_VERIFY_NONE
                };
                ssl::SSL_CTX_set_verify(ctx, mode, None);
                if config.verify_hostname {
                    let host = &config.servername[..config.servername.len() - 1];
                    if host.is_empty() {
                        return Err(BuildError::NoServername);
                    }
                    let param = ssl::SSL_CTX_get0_param(ctx);
                    // BoringSSL's set1_host only matches DNS SANs. OpenSSL's SSL_set1_host, which Node calls, tries an IP first.
                    let bound = match bun_core::ip_address::parse_strict(host) {
                        Some(IpAddr::V4(ip)) => {
                            ssl::X509_VERIFY_PARAM_set1_ip(param, ip.octets().as_ptr(), 4)
                        }
                        Some(IpAddr::V6(ip)) => {
                            ssl::X509_VERIFY_PARAM_set1_ip(param, ip.octets().as_ptr(), 16)
                        }
                        None => ssl::X509_VERIFY_PARAM_set1_host(
                            param,
                            host.as_ptr().cast(),
                            host.len(),
                        ),
                    };
                    if bound != 1 {
                        return Err(BuildError::BindHostname);
                    }
                }
            }

            ssl::ERR_clear_error();
            Ok(this)
        }
    }

    pub(super) fn raw(&self) -> *mut ssl::SSL_CTX {
        self.ctx.as_ptr()
    }

    /// Whether a client with the same options got `ticket`.
    pub(super) fn can_resume(&self, ticket: &SessionTicket<'_>) -> bool {
        let session = ssl::OwnedSslSession::from_der(ticket.tls_session);
        ssl::ERR_clear_error();
        match &self.side {
            Side::Server { .. } => false,
            Side::Client { session_id_context } => {
                session.is_some_and(|session| session.id_context() == session_id_context)
            }
        }
    }
}

/// lsquic's `SESS_RESUME_VERSION`.
const TICKET_FORMAT_VERSION: u32 = 1;
/// RFC 9000 §18.2.
const TRANSPORT_PARAM_ID_INITIAL_MAX_STREAMS_UNI: u64 = 0x09;
/// The control stream and the two QPACK streams (RFC 9114 §6.2).
const MIN_HTTP3_UNIDIRECTIONAL_STREAMS: u64 = 3;

/// What `iquic_ssl_sess_to_resume_info` in lsquic_enc_sess_ietf.c writes.
pub(super) struct SessionTicket<'a> {
    tls_session: &'a [u8],
    transport_params: &'a [u8],
}

impl<'a> SessionTicket<'a> {
    pub(super) fn parse(mut blob: &'a [u8]) -> Option<Self> {
        let quic_version = take_u32_be(&mut blob)?;
        let format_version = take_u32_be(&mut blob)?;
        let tls_session = take_length_prefixed(&mut blob)?;
        let transport_params = take_length_prefixed(&mut blob)?;
        let is_supported = matches!(quic_version, QUIC_VERSION_1 | QUIC_VERSION_2)
            && format_version == TICKET_FORMAT_VERSION
            && blob.is_empty();
        is_supported.then_some(Self {
            tls_session,
            transport_params,
        })
    }

    pub(super) fn has_enough_streams_for_http3(&self) -> bool {
        self.initial_max_streams_uni()
            .is_some_and(|max_streams| max_streams >= MIN_HTTP3_UNIDIRECTIONAL_STREAMS)
    }

    /// `None` unless the parameters are well-formed and have it exactly once.
    fn initial_max_streams_uni(&self) -> Option<u64> {
        let mut unread_params = self.transport_params;
        let mut max_streams = None;
        while !unread_params.is_empty() {
            let param_id = take_varint(&mut unread_params)?;
            let value_len = usize::try_from(take_varint(&mut unread_params)?).ok()?;
            let mut value = unread_params.split_off(..value_len)?;
            if param_id == TRANSPORT_PARAM_ID_INITIAL_MAX_STREAMS_UNI {
                let is_duplicate = max_streams.is_some();
                max_streams = Some(take_varint(&mut value)?);
                if is_duplicate || !value.is_empty() {
                    return None;
                }
            }
        }
        max_streams
    }
}

fn take_u32_be(bytes: &mut &[u8]) -> Option<u32> {
    let (number, rest) = bytes.split_first_chunk()?;
    *bytes = rest;
    Some(u32::from_be_bytes(*number))
}

fn take_length_prefixed<'a>(bytes: &mut &'a [u8]) -> Option<&'a [u8]> {
    let len = take_u32_be(bytes)?;
    bytes.split_off(..len as usize)
}

/// RFC 9000 §16: the top two bits of the first byte are the log2 of the encoded length.
fn take_varint(bytes: &mut &[u8]) -> Option<u64> {
    const LENGTH_SHIFT: u8 = 6;
    const VALUE_MASK: u8 = (1 << LENGTH_SHIFT) - 1;
    let first_byte = *bytes.split_off_first()?;
    let encoded_len = 1usize << (first_byte >> LENGTH_SHIFT);
    let mut value = u64::from(first_byte & VALUE_MASK);
    for &byte in bytes.split_off(..encoded_len - 1)? {
        value = (value << u8::BITS) | u64::from(byte);
    }
    Some(value)
}

pub(super) fn negotiated_alpn(ssl: &ssl::SSL) -> Option<Vec<u8>> {
    let alpn = ssl.alpn_selected_to_vec();
    (!alpn.is_empty()).then_some(alpn)
}

unsafe extern "C" {
    /// `X509_V_ERR_*` -> node's code name; see ncrypto.cpp.
    safe fn Bun__X509__validationErrorCode(err: i32) -> bun_core::CStrRef<'static>;
    /// openssl.cpp: the signature algorithms every other TLS context of Bun accepts from a peer.
    fn us_ssl_ctx_set_verify_signature_algorithms(ctx: *mut ssl::SSL_CTX) -> c_int;
}

/// node's `X509_V_ERR_UNSPECIFIED`, reported when a peer sent no certificate
/// at all (`verifyPeerCertificate()` nullopt -> `value_or`).
pub(super) const X509_V_ERR_UNSPECIFIED: i32 = 1;

/// The `(code name, reason)` pair node reports as
/// `validationErrorCode` / `validationErrorReason`.
pub(super) fn validation_error_strings(code: i32) -> (&'static str, &'static str) {
    let name = Bun__X509__validationErrorCode(code).to_cstr();
    let name = name.to_str().unwrap_or("UNSPECIFIED");
    let reason = ssl::X509_verify_cert_error_string(code as _).to_cstr();
    (name, reason.to_str().unwrap_or(""))
}

pub(super) fn validation_error(ssl: &ssl::SSL) -> Option<i32> {
    let code = ssl::SSL_get_verify_result(ssl);
    if code == 0 {
        return None;
    }
    Some(code as i32)
}

pub(super) fn ephemeral_key_info(
    ssl: &ssl::SSL,
) -> Option<(&'static str, Option<&'static str>, u32)> {
    let group = ssl::SSL_get_group_id(ssl);
    if group == 0 {
        return None;
    }
    let name = ssl::SSL_get_group_name(group).and_then(|name| name.to_cstr().to_str().ok());
    // Named-group sizes (RFC 8446 §4.2.7 / Node's GetEphemeralKey).
    let bits = match group {
        ssl::SSL_GROUP_X25519 => 253,
        ssl::SSL_GROUP_X448 => 448,
        ssl::SSL_GROUP_SECP256R1 => 256,
        ssl::SSL_GROUP_SECP384R1 => 384,
        ssl::SSL_GROUP_SECP521R1 => 521,
        _ => 0,
    };
    Some(("ECDH", name, bits))
}

pub(super) fn local_certificate_der(ssl: &ssl::SSL) -> Option<Vec<u8>> {
    // SAFETY: `SSL` is zero-sized, and the certificate is encoded before another call can change `ssl`.
    let cert = bun_uws_sys::ssl::us_ssl_get_certificate(unsafe { &mut *ssl.as_mut_ptr() })?;
    Some(cert.to_der()?.to_vec())
}

pub(super) fn peer_certificate_der(ssl: &ssl::SSL) -> Option<Vec<u8>> {
    Some(ssl.peer_certificate()?.to_der()?.to_vec())
}
