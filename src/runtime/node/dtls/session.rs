use core::cell::Cell;
use core::ffi::{c_char, c_int, c_long, c_void};
use core::mem::MaybeUninit;
use core::net::{IpAddr, SocketAddr};
use core::ptr::{self, NonNull};
use std::borrow::Cow;
use std::rc::Rc;
use std::sync::OnceLock;

use bun_boringssl_sys::{
    self as ssl, BIO, BIO_METHOD, OwnedSsl, OwnedSslSession, OwnedX509, SSL, SSL_SESSION, X509,
};
use bun_core::{SensitiveCString, Timespec, TimespecMockMode, strings};
use bun_event_loop::EventLoopTimer::{OwnedTimer, State as TimerState, Tag as TimerTag};
use bun_jsc::bindgen::{self, BufferSource, JsHeap, JsLocal, JsScope};
use bun_jsc::{
    ArrayBuffer, ContextId, ErrorCode, JSGlobalObject, JSValue, JsCell, JsError, JsRef, JsResult,
    StringJsc, bun_string_jsc,
};
use bun_ptr::{BackRef, RefPtr};

use super::context::{Context, Identity, chain_id};
use super::cookie::ClientHello;
use super::endpoint::{Endpoint, address_to_js};
use super::{Event, add, ffi, now_ns, uv_message};
use crate::generated_bindgen::dtls::js_DTLSSessionHandle as js;

/// RFC 6347, section 4.2.4.1.
const INITIAL_RETRANSMIT_MS: u32 = 1000;

/// BoringSSL fills a record up to the MTU, and reads a datagram into room for one record.
const MAX_DATAGRAM: u32 = (ffi::DTLS1_RT_HEADER_LENGTH + ffi::SSL3_RT_MAX_PLAIN_LENGTH) as u32;
/// RFC 5705, section 6, and RFC 7627, section 7.
const RESERVED_LABELS: [&[u8]; 5] = [
    b"client finished",
    b"server finished",
    b"master secret",
    b"extended master secret",
    b"key expansion",
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Handshaking,
    /// The handshake is complete and the peer has passed verification.
    Open,
    /// Closed or failed, which JavaScript is being told.
    Ending,
    Destroyed,
}

/// In the order of `sessionStats` in src/js/internal/dtls/stats.ts.
#[derive(Clone, Copy)]
enum Stat {
    CreatedAt,
    DestroyedAt,
    ClosingAt,
    HandshakeCompletedAt,
    BytesReceived,
    BytesSent,
    MessagesReceived,
    MessagesSent,
    RetransmitCount,
}

enum Expected {
    /// A client's certificate names nothing to compare.
    Anyone,
    Host(Box<[u8]>),
    Ip(IpAddr),
}

pub(super) enum Role<'a> {
    Server(&'a ClientHello<'a>),
    Client {
        servername: Option<&'a [u8]>,
        verify_host: &'a [u8],
        resume: Option<&'a [u8]>,
    },
}

type Failure = Cow<'static, [u8]>;

#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct Session {
    ref_count: Cell<u32>,
    /// Strong until destroyed.
    pub(crate) this_value: JsCell<JsRef>,
    global: BackRef<JSGlobalObject>,
    script_context: ContextId,
    /// It and its BIO point at `self`. `None` once destroyed and out of BoringSSL.
    ssl: JsCell<Option<OwnedSsl>>,
    in_ssl: Cell<bool>,
    context: RefPtr<Context>,
    pub(super) selected: JsCell<Option<Rc<Identity>>>,
    endpoint: JsCell<Option<RefPtr<Endpoint>>>,
    peer: SocketAddr,
    expected: Expected,
    offered: Option<OwnedSslSession>,
    state: Cell<State>,
    /// Lent by `receive` until it returns.
    incoming: Cell<Option<NonNull<[u8]>>>,
    send_error: Cell<Option<&'static str>>,
    keylog_lines: JsCell<Vec<SensitiveCString>>,
    has_keylog_listener: Cell<bool>,
    has_message_listener: Cell<bool>,
    handshake_deadline_ns: Option<u64>,
    pub(crate) timer: OwnedTimer,
    stats: [Cell<u64>; 9],
}

fn session_of(bio: &BIO) -> &Session {
    // SAFETY: `create` set it, and the session outlives its `SSL`, which owns `bio`.
    unsafe { &*ssl::BIO_get_data(bio).cast::<Session>() }
}

extern "C" fn bio_write(bio: &BIO, data: *const c_char, len: c_int) -> c_int {
    let Ok(count) = usize::try_from(len) else {
        return -1;
    };
    // SAFETY: BoringSSL passes `len` readable bytes.
    session_of(bio).transmit(unsafe { bun_core::ffi::slice(data.cast::<u8>(), count) });
    len
}

extern "C" fn bio_read(bio: &BIO, out: *mut c_char, len: c_int) -> c_int {
    ssl::BIO_clear_retry_flags(bio);
    let Some(datagram) = session_of(bio).incoming.take() else {
        ssl::BIO_set_retry_read(bio);
        return -1;
    };
    let count = datagram.len().min(usize::try_from(len).unwrap_or(0));
    // SAFETY: `receive` still has the datagram, and BoringSSL passes `len` writable bytes of its own.
    unsafe { ptr::copy_nonoverlapping(datagram.cast::<u8>().as_ptr(), out.cast::<u8>(), count) };
    count as c_int
}

extern "C" fn bio_ctrl(_: &BIO, cmd: c_int, _: c_long, _: *mut c_void) -> c_long {
    c_long::from(cmd == ssl::BIO_CTRL_FLUSH)
}

fn bio_method() -> &'static BIO_METHOD {
    static METHOD: OnceLock<&BIO_METHOD> = OnceLock::new();
    METHOD.get_or_init(|| {
        let r#type = ssl::BIO_get_new_index() | ssl::BIO_TYPE_SOURCE_SINK;
        // SAFETY: the name is static, and a null `method` does not get past the check. It is never freed.
        unsafe {
            let method = ssl::BIO_meth_new(r#type, c"DTLSSession".as_ptr());
            if method.is_null() {
                bun_core::out_of_memory();
            }
            ssl::BIO_meth_set_write(method, Some(bio_write));
            ssl::BIO_meth_set_read(method, Some(bio_read));
            ssl::BIO_meth_set_ctrl(method, Some(bio_ctrl));
            &*method
        }
    })
}

/// BoringSSL's text, with the reason spelled as OpenSSL does: `CERTIFICATE_VERIFY_FAILED` is "certificate verify failed".
fn take_ssl_error() -> Failure {
    let error = ssl::ERR_peek_last_error();
    ssl::ERR_clear_error();
    if error == 0 {
        return Cow::Borrowed(b"DTLS protocol error");
    }
    let mut buffer = [0u8; 256];
    let mut message = ssl::error_string(error, &mut buffer).to_vec();
    let reason = strings::last_index_of_char(&message, b':').map_or(0, |colon| colon + 1);
    for byte in &mut message[reason..] {
        *byte = match *byte {
            b'_' => b' ',
            other => other.to_ascii_lowercase(),
        };
    }
    Cow::Owned(message)
}

fn verify_code(result: c_int) -> &'static [u8] {
    ffi::Bun__X509__validationErrorCode(result)
        .to_cstr()
        .to_bytes()
}

fn configure(
    ssl: &SSL,
    context: &Context,
    role: &Role<'_>,
) -> Result<(Expected, Option<OwnedSslSession>), &'static str> {
    let mut offered = None;
    let (id, expected) = match *role {
        Role::Server(hello) => {
            ffi::SSL_set_accept_state(ssl);
            let (message, record) = (hello.message_seq, hello.record_seq());
            if ffi::DTLS_set_initial_sequence_numbers(ssl, message, record) != 1 {
                return Err("SSL_new failed");
            }
            (context.id(), Expected::Anyone)
        }
        Role::Client {
            servername,
            verify_host,
            resume,
        } => {
            ffi::SSL_set_connect_state(ssl);
            let id = chain_id(&context.id(), b'h', verify_host);
            if let Some(der) = resume.filter(|der| !der.is_empty()) {
                let session =
                    OwnedSslSession::from_der(der).ok_or("Failed to parse resumed session")?;
                if session.id_context() == id {
                    ssl::SSL_set_session(ssl, &session);
                    offered = Some(session);
                }
            }
            if let Some(name) = servername
                && (strings::contains_char(name, 0)
                    || !ssl.set_servername(&bun_core::ZBox::from_bytes(name)))
            {
                return Err("Failed to set servername (SNI)");
            }
            if strings::contains_char(verify_host, 0) {
                return Err("Failed to set peer hostname for verification");
            }
            let expected = match bun_core::ip_address::parse_uv_inet_pton(verify_host) {
                Some(ip) => Expected::Ip(ip),
                None => Expected::Host(verify_host.into()),
            };
            (id, expected)
        }
    };
    // SAFETY: `ssl` is live and copies the id.
    unsafe { ssl::SSL_set_session_id_context(ffi::raw(ssl), id.as_ptr(), id.len()) };
    Ok((expected, offered))
}

impl Session {
    /// Returns the wrapper too. The caller adds the session to the endpoint's table.
    pub(super) fn create(
        endpoint: &RefPtr<Endpoint>,
        dispatch: JSValue,
        (context, context_value): (&RefPtr<Context>, JSValue),
        peer: SocketAddr,
        role: &Role<'_>,
    ) -> Result<(RefPtr<Self>, JSValue), &'static str> {
        let ssl = ffi::SSL_new(context.ssl_ctx()).ok_or("SSL_new failed")?;
        let (expected, offered) = configure(&ssl, context, role)?;
        ffi::SSL_set_mtu(&ssl, endpoint.options().mtu.min(MAX_DATAGRAM));
        ffi::DTLSv1_set_initial_timeout_duration(&ssl, INITIAL_RETRANSMIT_MS);
        let bio = ssl::BIO_new(bio_method()).ok_or("BIO_new failed")?;
        let (raw_ssl, now) = (ffi::raw(&ssl), now_ns());
        let timeout_ms = endpoint.options().handshake_timeout;
        let session = RefPtr::new(Self {
            ref_count: Cell::new(1),
            this_value: JsCell::new(JsRef::empty()),
            global: BackRef::new(endpoint.global()),
            script_context: endpoint.script_context(),
            ssl: JsCell::new(Some(ssl)),
            in_ssl: Cell::new(false),
            context: context.clone(),
            selected: JsCell::new(None),
            endpoint: JsCell::new(Some(endpoint.clone())),
            peer,
            expected,
            offered,
            state: Cell::new(State::Handshaking),
            incoming: Cell::new(None),
            send_error: Cell::new(None),
            keylog_lines: JsCell::new(Vec::new()),
            has_keylog_listener: Cell::new(false),
            has_message_listener: Cell::new(false),
            handshake_deadline_ns: (timeout_ms > 0)
                .then(|| now.saturating_add(timeout_ms.saturating_mul(1_000_000))),
            timer: OwnedTimer::init_paused(TimerTag::DtlsSession),
            stats: Default::default(),
        });
        session.stats[Stat::CreatedAt as usize].set(now);
        // SAFETY: the `SSL` takes over `bio`, and the session, which does not move, owns the `SSL`.
        unsafe {
            ssl::BIO_set_data(bio.as_ptr(), session.as_ptr().cast());
            ssl::BIO_set_init(bio.as_ptr(), 1);
            ssl::SSL_set_bio(raw_ssl, bio.as_ptr(), bio.as_ptr());
            if ffi::SSL_set_ex_data(&*raw_ssl, 0, session.as_ptr().cast()) != 1 {
                bun_core::out_of_memory();
            }
        }
        let global = endpoint.global();
        let wrapper = js::wrap(session.clone(), global);
        wrapper.set_js_ref_strong(global);
        let value = wrapper.to_js();
        js::dispatch_set_cached(value, global, dispatch);
        js::context_set_cached(value, global, context_value);
        Ok((session, value))
    }

    pub(super) fn from_ssl(ssl: &SSL) -> &Self {
        // SAFETY: only `create` makes an `SSL` of a `Context`. It set this, and the session outlives its `SSL`.
        unsafe { &*ffi::SSL_get_ex_data(ssl, 0).cast::<Self>() }
    }

    pub(super) fn global(&self) -> &JSGlobalObject {
        self.global.get()
    }

    pub(super) fn context(&self) -> &Context {
        &self.context
    }

    fn ssl(&self) -> Option<&SSL> {
        self.ssl.get().as_deref()
    }

    fn is_live(&self) -> bool {
        matches!(self.state.get(), State::Handshaking | State::Open)
    }

    fn count(&self, stat: Stat, amount: u64) {
        add(&self.stats[stat as usize], amount);
    }

    fn stamp(&self, stat: Stat) {
        self.stats[stat as usize].set(now_ns());
    }

    fn transmit(&self, datagram: &[u8]) {
        if let Some(endpoint) = self.endpoint.get()
            && let Err(error) = endpoint.send_to(self.peer, datagram)
            && self.send_error.get().is_none()
        {
            self.send_error.set(Some(uv_message(&error)));
        }
    }

    /// For a call that drives the state machine. What it calls back may destroy the session.
    /// Returns what the call returned, or the `SSL_ERROR_*`.
    fn drive(&self, call: impl FnOnce(&SSL) -> c_int) -> Result<c_int, c_int> {
        let Some(ssl) = self.ssl() else {
            return Err(ssl::SSL_ERROR_SSL);
        };
        debug_assert!(!self.in_ssl.get());
        ssl::ERR_clear_error();
        self.in_ssl.set(true);
        self.did_drive(ssl, call(ssl))
    }

    fn did_drive(&self, ssl: &SSL, status: c_int) -> Result<c_int, c_int> {
        self.in_ssl.set(false);
        let result = if status > 0 {
            Ok(status)
        } else {
            Err(ssl::SSL_get_error(ssl, status))
        };
        if self.state.get() == State::Destroyed {
            self.ssl.set(None);
        }
        result
    }

    fn emit(&self, event: Event, argument: JSValue) {
        let Some(this_value) = self.this_value.get().try_get() else {
            return;
        };
        let owner = js::owner_get_cached(this_value);
        let (Some(dispatch), Some(owner)) = (js::dispatch_get_cached(this_value), owner) else {
            return;
        };
        self.global().bun_vm().event_loop().run_callback(
            self.script_context,
            dispatch,
            self.global(),
            JSValue::UNDEFINED,
            &[JSValue::js_number_from_int32(event as i32), owner, argument],
        );
    }

    fn emit_made(&self, event: Event, make: impl FnOnce(&JSGlobalObject) -> JsResult<JSValue>) {
        if self.global().has_exception() {
            return;
        }
        match make(self.global()) {
            Ok(argument) => self.emit(event, argument),
            Err(error) => {
                let _context = self.global().bun_vm().enter_context(self.script_context);
                let _ = bun_jsc::task::report_error_or_terminate(self.global(), error);
            }
        }
    }

    /// From inside the handshake: what a callback that the context holds answers. What it throws waits for `fail`.
    pub(super) fn ask(
        &self,
        callback_of: fn(JSValue) -> Option<JSValue>,
        question: Option<&[u8]>,
    ) -> Option<JSValue> {
        let global = self.global();
        let this_value = self.this_value.get().try_get()?;
        let callback = callback_of(js::context_get_cached(this_value)?)?;
        if global.has_exception() {
            return None;
        }
        let _context = global.bun_vm().enter_context(self.script_context);
        let answer = question
            .map_or(Ok(JSValue::UNDEFINED), |text| {
                bun_string_jsc::create_utf8_for_js(global, text)
            })
            .and_then(|question| callback.call(global, JSValue::UNDEFINED, &[question]));
        // What JavaScript did to the queue is not BoringSSL's to find.
        ssl::ERR_clear_error();
        match answer {
            Ok(answer) => self.is_live().then_some(answer),
            Err(JsError::Thrown) if !global.has_pending_termination_exception() => {
                js::thrown_set_cached(this_value, global, global.take_error(JsError::Thrown));
                None
            }
            Err(error) => {
                let _ = bun_jsc::task::report_error_or_terminate(global, error);
                None
            }
        }
    }

    pub(super) fn keylog(&self, line: &[u8]) {
        if self.has_keylog_listener.get() {
            self.keylog_lines
                .with_mut(|lines| lines.push(SensitiveCString::new(line)));
        }
    }

    pub(super) fn check_identity(&self, leaf: &X509) -> c_int {
        let check_ip = |octets: &[u8]| {
            // SAFETY: BoringSSL reads the `octets.len()` bytes during the call.
            unsafe { ffi::X509_check_ip(leaf, octets.as_ptr(), octets.len(), 0) == 1 }
        };
        let (matches, error) = match &self.expected {
            Expected::Anyone => return ffi::X509_V_OK,
            Expected::Host(host) => (
                // SAFETY: it reads the `host.len()` bytes during the call.
                unsafe {
                    bun_boringssl::Bun__X509__checkHost(
                        Some(leaf),
                        host.as_ptr(),
                        host.len(),
                        bun_boringssl::host_check::NO_PARTIAL_WILDCARDS,
                        None,
                    ) == 1
                },
                ffi::X509_V_ERR_HOSTNAME_MISMATCH,
            ),
            Expected::Ip(IpAddr::V4(ip)) => {
                (check_ip(&ip.octets()), ffi::X509_V_ERR_IP_ADDRESS_MISMATCH)
            }
            Expected::Ip(IpAddr::V6(ip)) => {
                (check_ip(&ip.octets()), ffi::X509_V_ERR_IP_ADDRESS_MISMATCH)
            }
        };
        if matches { ffi::X509_V_OK } else { error }
    }

    /// Of a finished handshake. A resumed session has the verdict of the handshake that made it.
    fn verify_result(ssl: &SSL) -> c_int {
        if ssl.peer_certificate().is_some() {
            return c_int::try_from(ssl::SSL_get_verify_result(ssl))
                .unwrap_or(ffi::X509_V_ERR_UNSPECIFIED);
        }
        match ssl::SSL_get_current_cipher(ssl) {
            Some(cipher) if ffi::SSL_CIPHER_get_auth_nid(cipher) == ffi::NID_AUTH_PSK => {
                ffi::X509_V_OK
            }
            _ => ffi::X509_V_ERR_UNABLE_TO_GET_ISSUER_CERT,
        }
    }

    fn handshake(&self) -> Result<(), Failure> {
        // SAFETY: `drive` is not re-entered.
        let result = self.drive(|ssl| unsafe { ssl::SSL_do_handshake(ssl) });
        let keylog_lines = self.keylog_lines.take();
        match result {
            Ok(_) | Err(ssl::SSL_ERROR_WANT_READ) => {}
            Err(ssl::SSL_ERROR_ZERO_RETURN) => {
                self.closed_by_peer();
                return Ok(());
            }
            Err(_) => return Err(take_ssl_error()),
        }
        let Some(ssl) = self.ssl().filter(|_| self.is_live()) else {
            return Ok(());
        };
        if result.is_ok() && self.context.requires_verified_peer() {
            let verdict = Self::verify_result(ssl);
            if verdict != ffi::X509_V_OK {
                // SAFETY: as above.
                let _ = self.drive(|ssl| unsafe {
                    ffi::SSL_send_fatal_alert(ssl, ffi::SSL_AD_BAD_CERTIFICATE)
                });
                let prefix: &[u8] = b"Peer certificate verification failed: ";
                return Err([prefix, verify_code(verdict)].concat().into());
            }
        }
        let protocol = ffi::SSL_get_version(ssl).to_cstr().to_bytes();
        for line in &keylog_lines {
            self.emit_made(Event::Keylog, |global| {
                bun_string_jsc::create_utf8_for_js(global, line.as_bytes())
            });
            if self.state.get() != State::Handshaking {
                return Ok(());
            }
        }
        if result.is_ok() {
            self.state.set(State::Open);
            self.stamp(Stat::HandshakeCompletedAt);
            self.emit_made(Event::Handshake, |global| {
                bun_string_jsc::create_utf8_for_js(global, protocol)
            });
        }
        Ok(())
    }

    fn read_messages(&self) -> Result<(), Failure> {
        let mut buffer = [const { MaybeUninit::<u8>::uninit() }; ffi::SSL3_RT_MAX_PLAIN_LENGTH];
        while self.state.get() == State::Open {
            // SAFETY: `drive` is not re-entered, and BoringSSL writes at most `buffer.len()` bytes.
            let result = self.drive(|ssl| unsafe {
                ssl::SSL_read(ssl, buffer.as_mut_ptr().cast(), buffer.len() as c_int)
            });
            match result {
                Ok(read) => {
                    self.count(Stat::BytesReceived, read as u64);
                    self.count(Stat::MessagesReceived, 1);
                    if self.has_message_listener.get() {
                        // SAFETY: `SSL_read` wrote `read` bytes.
                        let message = unsafe { buffer[..read as usize].assume_init_ref() };
                        self.emit_made(Event::Message, |global| {
                            ArrayBuffer::create_buffer(global, message)
                        });
                    }
                }
                Err(ssl::SSL_ERROR_WANT_READ) => break,
                Err(ssl::SSL_ERROR_ZERO_RETURN) => self.closed_by_peer(),
                Err(_) => return Err(take_ssl_error()),
            }
        }
        Ok(())
    }

    fn closed_by_peer(&self) {
        self.shutdown();
        self.leave_endpoint();
        self.emit(Event::Close, JSValue::UNDEFINED);
        self.destroy();
    }

    fn advance(&self) -> Result<(), Failure> {
        if self.state.get() == State::Handshaking {
            self.handshake()?;
        }
        self.read_messages()?;
        if let Some(message) = self.send_error.take() {
            return Err(message.as_bytes().into());
        }
        self.update_timer();
        Ok(())
    }

    fn fail(&self, failure: &[u8]) {
        ssl::ERR_clear_error();
        if !self.is_live() {
            return;
        }
        self.state.set(State::Ending);
        let this_value = self.this_value.get().try_get();
        match this_value.and_then(|this_value| js::thrown_take_cached(this_value, self.global())) {
            Some(thrown) => self.emit(Event::Thrown, thrown),
            None => self.emit_made(Event::Error, |global| {
                bun_string_jsc::create_utf8_for_js(global, failure)
            }),
        }
        self.destroy();
    }

    /// The caller holds a ref.
    pub(super) fn accept(&self, client_hello: &[u8]) {
        let this_value = self.this_value.get().try_get();
        if this_value.and_then(js::owner_get_cached).is_none() {
            return self.destroy();
        }
        self.receive(client_hello);
    }

    /// The caller holds a ref.
    pub(super) fn receive(&self, datagram: &[u8]) {
        if !self.is_live() || self.in_ssl.get() {
            return;
        }
        self.incoming.set(Some(NonNull::from(datagram)));
        let result = self.advance();
        self.incoming.set(None);
        if let Err(failure) = result {
            self.fail(&failure);
        }
    }

    fn update_timer(&self) {
        self.timer.disarm();
        let Some(ssl) = self.ssl().filter(|_| self.is_live()) else {
            return;
        };
        let mut left = ffi::timeval {
            tv_sec: 0,
            tv_usec: 0,
        };
        let retransmit_ms = (ffi::DTLSv1_get_timeout(ssl, &mut left) == 1)
            .then(|| left.tv_sec as u64 * 1000 + (left.tv_usec as u64).div_ceil(1000));
        let deadline_ms = self
            .handshake_deadline_ns
            .filter(|_| self.state.get() == State::Handshaking)
            .map(|deadline| deadline.saturating_sub(now_ns()).div_ceil(1_000_000));
        let Some(ms) = retransmit_ms.into_iter().chain(deadline_ms).min() else {
            return;
        };
        let ms = ms.clamp(1, i32::MAX as u64) as i64;
        self.timer
            .next
            .set(Timespec::ms_from_now(TimespecMockMode::ForceRealTime, ms));
        // SAFETY: the timer is unlinked, is in the container its tag names, and unlinks itself when it drops.
        unsafe {
            self.global()
                .bun_vm()
                .timer_insert(OwnedTimer::node(&raw const self.timer));
        }
    }

    pub(crate) fn on_timer(self: &RefPtr<Self>) {
        const TIMED_OUT: &[u8] = b"DTLS handshake timeout";
        self.timer.state.set(TimerState::FIRED);
        // What is inside BoringSSL arms the timer again when it returns.
        if !self.is_live() || self.in_ssl.get() {
            return;
        }
        if self.state.get() == State::Handshaking
            && self
                .handshake_deadline_ns
                .is_some_and(|deadline| now_ns() >= deadline)
        {
            return self.fail(TIMED_OUT);
        }
        let mut status = 0;
        let _ = self.drive(|ssl| {
            // SAFETY: `drive` is not re-entered.
            status = unsafe { ffi::DTLSv1_handle_timeout(ssl) };
            status
        });
        if status < 0 {
            return self.fail(TIMED_OUT);
        }
        self.count(Stat::RetransmitCount, status as u64);
        if let Err(failure) = self.advance() {
            self.fail(&failure);
        }
    }

    fn shutdown(&self) {
        self.state.set(State::Ending);
        if !self.in_ssl.get() {
            // SAFETY: `drive` is not re-entered. It sends nothing while the handshake is in progress.
            let _ = self.drive(|ssl| unsafe { ssl::SSL_shutdown(ffi::raw(ssl)) });
            ssl::ERR_clear_error();
        }
    }

    fn leave_endpoint(&self) {
        if let Some(endpoint) = self.endpoint.take() {
            endpoint.remove(self.peer);
        }
    }

    /// The first flight of a client. Returns why it failed, and the caller then destroys the session.
    pub(crate) fn start(&self) -> Option<Failure> {
        if !self.is_live() || self.in_ssl.get() {
            return None;
        }
        let failure = self.advance().err()?;
        self.state.set(State::Ending);
        Some(failure)
    }

    pub(crate) fn close(&self) {
        if self.is_live() {
            self.stamp(Stat::ClosingAt);
            self.shutdown();
            self.destroy();
        }
    }

    /// The caller holds a ref.
    pub(crate) fn destroy(&self) {
        if self.state.replace(State::Destroyed) == State::Destroyed {
            return;
        }
        self.stamp(Stat::DestroyedAt);
        self.timer.disarm();
        self.leave_endpoint();
        if !self.in_ssl.get() {
            self.ssl.set(None);
        }
        self.this_value.with_mut(JsRef::downgrade);
    }

    pub(crate) fn send<'a>(&self, heap: &JsHeap<'a>, data: &[u8]) -> bindgen::Result<'a, u32> {
        let refusal = match self.state.get() {
            State::Open => None,
            State::Handshaking => {
                Some("Cannot send application data before the handshake completes")
            }
            State::Ending | State::Destroyed => Some("Session is closed"),
        };
        if let Some(refusal) = refusal {
            return Err(heap.error_with_code(ErrorCode::INVALID_STATE, format_args!("{refusal}")));
        }
        if data.len() > ffi::SSL3_RT_MAX_PLAIN_LENGTH {
            return Err(heap.error_with_code(
                ErrorCode::OUT_OF_RANGE,
                format_args!(
                    "data is {} bytes, which exceeds the {} byte maximum for a single DTLS record",
                    data.len(),
                    ffi::SSL3_RT_MAX_PLAIN_LENGTH
                ),
            ));
        }
        // SAFETY: open, so not inside BoringSSL, which reads the `data.len()` bytes during the call.
        let result = self.drive(|ssl| unsafe {
            ssl::SSL_write(ffi::raw(ssl), data.as_ptr().cast(), data.len() as c_int)
        });
        let Ok(written) = result else {
            return Err(heap.error_with_code(
                ErrorCode::CRYPTO_OPERATION_FAILED,
                format_args!("{}", bstr::BStr::new(&take_ssl_error())),
            ));
        };
        self.count(Stat::BytesSent, written as u64);
        self.count(Stat::MessagesSent, 1);
        Ok(written as u32)
    }

    pub(crate) fn export_keying_material<'a>(
        &self,
        heap: &JsHeap<'a>,
        length: u32,
        label: &[u8],
        context: Option<&[u8]>,
    ) -> bindgen::Result<'a, JsLocal<'a, BufferSource>> {
        let mut out = vec![0u8; length as usize].into_boxed_slice();
        let is_reserved = RESERVED_LABELS.iter().any(|own| label.starts_with(own));
        let exported = self.open_ssl().filter(|_| !is_reserved).is_some_and(|ssl| {
            // SAFETY: each pointer has the length that is passed with it.
            unsafe {
                ffi::SSL_export_keying_material(
                    ffi::raw(ssl),
                    out.as_mut_ptr(),
                    out.len(),
                    label.as_ptr().cast(),
                    label.len(),
                    context.unwrap_or_default().as_ptr(),
                    context.unwrap_or_default().len(),
                    c_int::from(context.is_some()),
                ) == 1
            }
        });
        if !exported {
            ssl::ERR_clear_error();
            return Err(heap.error_with_code(
                ErrorCode::CRYPTO_OPERATION_FAILED,
                format_args!("SSL_export_keying_material failed"),
            ));
        }
        heap.create_buffer_from_box(out)
    }

    fn open_ssl(&self) -> Option<&SSL> {
        self.ssl().filter(|_| self.state.get() == State::Open)
    }

    /// Until the server has answered, BoringSSL describes the session that was offered to it.
    fn answered_ssl(&self) -> Option<&SSL> {
        self.ssl().filter(|ssl| {
            ffi::SSL_session_reused(ssl) == 1
                || (self.offered.as_deref())
                    .is_none_or(|offered| !ptr::eq(offered, ffi::SSL_get_session(ssl)))
        })
    }

    pub(crate) fn stat(&self, index: u8) -> u64 {
        self.stats.get(usize::from(index)).map_or(0, Cell::get)
    }

    pub(crate) fn get_handshaking(&self) -> bool {
        self.state.get() == State::Handshaking
    }

    pub(crate) fn get_open(&self) -> bool {
        self.state.get() == State::Open
    }

    pub(crate) fn get_closing(&self) -> bool {
        self.state.get() == State::Ending
    }

    pub(crate) fn get_destroyed(&self) -> bool {
        self.state.get() == State::Destroyed
    }

    pub(crate) fn get_has_keylog_listener(&self) -> bool {
        self.has_keylog_listener.get()
    }

    pub(crate) fn set_has_keylog_listener(&self, value: bool) {
        self.has_keylog_listener.set(value);
    }

    pub(crate) fn get_has_message_listener(&self) -> bool {
        self.has_message_listener.get()
    }

    pub(crate) fn set_has_message_listener(&self, value: bool) {
        self.has_message_listener.set(value);
    }

    pub(crate) fn get_remote_address(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        address_to_js(cx.global(), self.peer)
    }

    pub(crate) fn get_protocol(&self) -> Option<&'static [u8]> {
        Some(ffi::SSL_get_version(self.ssl()?).to_cstr().to_bytes())
    }

    pub(crate) fn get_cipher(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let global = cx.global();
        let Some(cipher) = self.answered_ssl().and_then(ssl::SSL_get_current_cipher) else {
            return Ok(JSValue::UNDEFINED);
        };
        let version = match ffi::SSL_CIPHER_get_min_version(cipher) {
            ffi::TLS1_2_VERSION => "TLSv1.2",
            _ if ffi::SSL_CIPHER_get_kx_nid(cipher) == ffi::NID_KX_ECDHE => "TLSv1.0",
            _ => "SSLv3",
        };
        let result = JSValue::create_empty_object(global, 3);
        for (key, name) in [
            ("name", ssl::SSL_CIPHER_get_name(cipher)),
            ("standardName", ssl::SSL_CIPHER_standard_name(cipher)),
        ] {
            let name = bun_string_jsc::create_utf8_for_js(global, name.to_cstr().to_bytes())?;
            result.put(global, key.as_bytes(), name);
        }
        let version = bun_core::String::static_(version).to_js(global)?;
        result.put(global, b"version", version);
        Ok(result)
    }

    /// As the peer sent them, its own first.
    pub(crate) fn peer_certificates(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let global = cx.global();
        let chain = self
            .answered_ssl()
            .and_then(ffi::SSL_get_peer_full_cert_chain);
        let mut certificates = Vec::new();
        while let Some(next) = chain.and_then(|chain| ssl::sk_X509_value(chain, certificates.len()))
        {
            certificates.push(OwnedX509::retain(next));
        }
        JSValue::create_array_from_iter(global, certificates.into_iter(), |certificate| {
            crate::api::bun_x509::to_js_object(certificate, global)
        })
    }

    fn copy_out(&self, lend: impl FnOnce(&mut SSL) -> &[u8]) -> Option<Vec<u8>> {
        // SAFETY: it is live, and what it lends is copied before anything else runs.
        Some(lend(unsafe { &mut *ffi::raw(self.ssl()?) }).to_vec())
    }

    pub(crate) fn get_alpn_protocol(&self) -> Option<Vec<u8>> {
        let protocol = self.copy_out(SSL::alpn_selected)?;
        (!protocol.is_empty()).then_some(protocol)
    }

    pub(crate) fn get_srtp_profile(&self) -> Option<&'static [u8]> {
        let profile = ffi::SSL_get_selected_srtp_profile(self.ssl()?)?;
        Some(profile.name.to_cstr().to_bytes())
    }

    pub(crate) fn get_servername(&self) -> Option<Vec<u8>> {
        let name = self.copy_out(|ssl| ssl.servername().unwrap_or_default())?;
        (!name.is_empty()).then_some(name)
    }

    pub(crate) fn get_reused(&self) -> bool {
        self.ssl()
            .is_some_and(|ssl| ffi::SSL_session_reused(ssl) == 1)
    }

    pub(crate) fn get_session<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> bindgen::Result<'a, Option<JsLocal<'a, BufferSource>>> {
        self.open_ssl()
            // SAFETY: null, or the session that `ssl` holds.
            .and_then(|ssl| unsafe { ffi::SSL_get_session(ssl).as_ref() })
            .and_then(SSL_SESSION::to_der)
            .map(|der| heap.create_buffer(&der))
            .transpose()
    }

    pub(crate) fn get_verify_error(&self) -> Option<&'static [u8]> {
        let ssl = self.ssl()?;
        if self.stat(Stat::HandshakeCompletedAt as u8) == 0 {
            return Some(b"HANDSHAKE_INCOMPLETE");
        }
        let verdict = Self::verify_result(ssl);
        (verdict != ffi::X509_V_OK).then(|| verify_code(verdict))
    }
}
