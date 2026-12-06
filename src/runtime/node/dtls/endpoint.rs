use core::cell::Cell;
use core::ffi::c_int;
use core::net::{IpAddr, SocketAddr, SocketAddrV6};
use std::collections::{BTreeMap, VecDeque};

use bun_core::ip_address::{IpText, parse_uv_inet_pton};
use bun_core::{String as BunString, ZBox, strings};
use bun_io::JsKeepAlive;
use bun_jsc::bindgen::{Callable, JsLocal, JsScope, JsStructure, JsWrapper};
use bun_jsc::{
    AbortHandle, AbortHandleOf, ContextId, ErrorCode, JSGlobalObject, JSObject, JSValue, JsCell,
    JsError, JsRef, JsResult, StringJsc,
};
use bun_ptr::{BackRef, RefPtr};
use bun_sys::net::Address;
use bun_sys_jsc::SystemErrorJsc as _;
use bun_uws as uws;

use super::context::{Context, wrong_role};
use super::cookie::{ClientHello, CookieSecret, PeerKey, could_be_client_hello};
use super::session::{Role, Session};
use super::{Event, add, now_ns, uv_message};
use crate::api::SocketAddress;
use crate::generated_bindgen::dtls::{DTLSEndpointOptions, js_DTLSEndpointHandle as js};
use crate::permission::{self, Scope};
use crate::socket::udp_socket::get_us_error;

/// In the order of `endpointStats` in src/js/internal/dtls/stats.ts.
#[derive(Clone, Copy)]
enum Stat {
    CreatedAt,
    DestroyedAt,
    BytesReceived,
    BytesSent,
    PacketsReceived,
    PacketsSent,
    ServerSessions,
    ClientSessions,
    ServerBusyCount,
    ServerRejectedCount,
    ServerRefusedCount,
}

/// A record of the largest size, RFC 6347, section 4.1.
const LARGEST_RECORD: i32 = 13 + 16384 + 2048;

#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct Endpoint {
    ref_count: Cell<u32>,
    /// Strong while it listens or has a session.
    pub(crate) this_value: JsCell<JsRef>,
    global: BackRef<JSGlobalObject>,
    script_context: ContextId,
    abort_handle: AbortHandleOf<Self>,
    keep_alive: JsKeepAlive,
    options: DTLSEndpointOptions,
    /// It points at `self`.
    socket: JsCell<Option<uws::udp::OwnedSocket>>,
    server_context: JsCell<Option<RefPtr<Context>>>,
    cookie_secret: CookieSecret,
    sessions: JsCell<BTreeMap<PeerKey, RefPtr<Session>>>,
    /// What the socket had no room for.
    unsent: JsCell<VecDeque<(SocketAddr, Box<[u8]>)>>,
    is_ipv6: Cell<bool>,
    busy: Cell<bool>,
    destroyed: Cell<bool>,
    stats: [Cell<u64>; 11],
}

bun_jsc::impl_abort_handle_owner!(Endpoint, abort_handle, |this, _cause| {
    // SAFETY: trait contract: `this` is live.
    unsafe { RefPtr::init_ref(this) }.close()
});

fn endpoint_of(socket: &uws::udp::WithUser<Endpoint>) -> RefPtr<Endpoint> {
    // SAFETY: `bind` set it, and `close` closes the socket before the wrapper lets go of the endpoint.
    unsafe { RefPtr::init_ref(core::ptr::from_ref(socket.user()).cast_mut()) }
}

fn on_data(socket: &uws::udp::WithUser<Endpoint>, packets: uws::udp::Packets<'_>) {
    let endpoint = endpoint_of(socket);
    for packet in packets {
        if endpoint.destroyed.get() || endpoint.global().has_exception() {
            break;
        }
        if let Some(peer) = Address::from_ref(packet.peer()).to_socket_addr()
            && !packet.is_truncated()
        {
            endpoint.receive(peer, packet.payload());
        }
    }
}

extern "C" fn on_drain(socket: &uws::udp::WithUser<Endpoint>) {
    let endpoint = endpoint_of(socket);
    while let Some((peer, datagram)) = endpoint.unsent.with_mut(VecDeque::pop_front) {
        if let Ok(false) = endpoint.try_send(peer, &datagram) {
            endpoint
                .unsent
                .with_mut(|unsent| unsent.push_front((peer, datagram)));
            break;
        }
    }
}

extern "C" fn on_close(socket: &uws::udp::WithUser<Endpoint>) {
    let endpoint = endpoint_of(socket);
    // `None`: `close` took it. Otherwise the loop gave up on the socket.
    if let Some(lost) = endpoint.socket.take() {
        let _ = lost.into_raw();
        endpoint.emit(Event::EndpointLost, JSValue::UNDEFINED);
        endpoint.close();
    }
}

extern "C" fn on_recv_error(
    socket: &uws::udp::WithUser<Endpoint>,
    errno: c_int,
    _is_errqueue: c_int,
) {
    let endpoint = endpoint_of(socket);
    let global = endpoint.global();
    if global.has_exception() {
        return;
    }
    let error = bun_sys::Error::from_code_int(errno, bun_sys::Tag::recv);
    match BunString::static_(uv_message(&error)).to_js(global) {
        Ok(message) => endpoint.emit(Event::EndpointError, message),
        Err(error) => {
            let _ = bun_jsc::task::report_error_or_terminate(global, error);
        }
    }
}

fn parse_address(host: &[u8], port: u16) -> Option<SocketAddr> {
    if strings::contains_char(host, 0) {
        return None;
    }
    Some(match parse_uv_inet_pton(host)? {
        IpAddr::V6(ip) => {
            let scope_id = strings::split_once_char(host, b'%').map_or(0, |(_, zone)| {
                crate::socket::socket_address::scope_index(zone)
            });
            SocketAddrV6::new(ip, port, 0, scope_id).into()
        }
        ip => SocketAddr::new(ip, port),
    })
}

fn check_permission(global: &JSGlobalObject, address: SocketAddr) -> JsResult<()> {
    if !permission::is_enabled() {
        return Ok(());
    }
    permission::check(global, Scope::Net, address.to_string().as_bytes())
}

fn throw_uv_error(
    global: &JSGlobalObject,
    error: &bun_sys::Error,
    syscall: &'static str,
) -> JsError {
    let mut system_error = error.to_system_error();
    system_error.message = BunString::create_format(format_args!(
        "{}: {}, {syscall}",
        system_error.code,
        uv_message(error)
    ));
    system_error.syscall = BunString::static_(syscall);
    global.throw_value(system_error.to_error_instance(global))
}

fn push_zone(text: &mut Vec<u8>, scope_id: u32) {
    #[cfg(not(windows))]
    if let Some(name) = bun_sys::net::if_indextoname(scope_id, &mut [0; libc::IF_NAMESIZE]) {
        return text.extend_from_slice(name);
    }
    text.extend_from_slice(scope_id.to_string().as_bytes());
}

pub(super) fn address_to_js(global: &JSGlobalObject, address: SocketAddr) -> JsResult<JSValue> {
    let mut text = IpText::new(address.ip()).to_vec();
    if let SocketAddr::V6(address) = address
        && address.scope_id() != 0
    {
        text.push(b'%');
        push_zone(&mut text, address.scope_id());
    }
    SocketAddress::create_dto(global, &text, address.port(), address.is_ipv6())
}

impl Endpoint {
    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        options: &DTLSEndpointOptions,
        owner: JsLocal<'a, JSObject>,
        dispatch: JsLocal<'a, Callable>,
    ) -> JsResult<JsWrapper<'a, Self>> {
        let this = RefPtr::new(Self {
            ref_count: Cell::new(1),
            this_value: JsCell::new(JsRef::empty()),
            global: BackRef::new(cx.global()),
            script_context: cx.js_thread().context().id(),
            abort_handle: AbortHandle::for_owner::<Self>(),
            keep_alive: JsKeepAlive::default(),
            options: DTLSEndpointOptions { ..*options },
            socket: JsCell::new(None),
            server_context: JsCell::new(None),
            cookie_secret: CookieSecret::random(),
            sessions: JsCell::new(BTreeMap::new()),
            unsent: JsCell::new(VecDeque::new()),
            is_ipv6: Cell::new(false),
            busy: Cell::new(false),
            destroyed: Cell::new(false),
            stats: Default::default(),
        });
        this.stats[Stat::CreatedAt as usize].set(now_ns());
        if cx.js_thread().context().is_stopped() {
            this.close();
        } else {
            // SAFETY: it does not move, and the handle is disarmed when it drops.
            unsafe { AbortHandle::arm_owner(this.as_ptr(), cx.js_thread().context()) };
        }
        let this_value = structure.create(&cx.heap, this);
        this_value.set_js_ref_weak();
        let global = cx.global();
        js::owner_set_cached(this_value.to_js(), global, owner.to_js());
        let dispatch = dispatch.to_js().with_async_context_if_needed(global);
        js::dispatch_set_cached(this_value.to_js(), global, dispatch);
        Ok(this_value)
    }

    pub(crate) fn finalize(&self) {
        self.close();
    }

    pub(super) fn global(&self) -> &JSGlobalObject {
        self.global.get()
    }

    pub(super) fn script_context(&self) -> ContextId {
        self.script_context
    }

    pub(super) fn options(&self) -> &DTLSEndpointOptions {
        &self.options
    }

    fn socket(&self) -> Option<&uws::udp::Socket> {
        self.socket.get().as_deref()
    }

    fn count(&self, stat: Stat, amount: u64) {
        add(&self.stats[stat as usize], amount);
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

    fn keep(&self) {
        self.keep_alive.ref_(bun_io::js_vm_ctx());
        self.this_value
            .with_mut(|this_value| this_value.upgrade(self.global()));
    }

    fn let_go_if_idle(&self) {
        if self.server_context.get().is_none() && self.sessions.get().is_empty() {
            self.keep_alive.unref(bun_io::js_vm_ctx());
            self.this_value.with_mut(JsRef::downgrade);
        }
    }

    /// `false`: the socket has no room now, and `on_drain` follows.
    fn try_send(&self, peer: SocketAddr, datagram: &[u8]) -> Result<bool, bun_sys::Error> {
        let Some(socket) = self.socket() else {
            return Err(bun_sys::Error::from_code(
                bun_sys::E::EINVAL,
                bun_sys::Tag::send,
            ));
        };
        let ip = match peer.ip() {
            IpAddr::V4(ip) if self.is_ipv6.get() => ip.to_ipv6_mapped().into(),
            ip => ip,
        };
        let mut address = Address::from_ip(ip, peer.port());
        if let SocketAddr::V6(peer) = peer {
            address.set_scope_id(peer.scope_id());
        }
        let address = address.into_storage();
        let sent = socket.send(&[uws::udp::Datagram {
            payload: datagram.into(),
            address: uws::udp::Peer {
                storage: Some(&address),
            },
        }]);
        match get_us_error::<true>(sent, bun_sys::Tag::send) {
            // The queue of the interface is full. No event says when it is not: the datagram is lost on its way.
            Some(error) if error.get_errno() == bun_sys::E::ENOBUFS => Ok(true),
            Some(error) => Err(error),
            None => Ok(sent == 1),
        }
    }

    fn count_sent(&self, datagram: &[u8]) {
        self.count(Stat::BytesSent, datagram.len() as u64);
        self.count(Stat::PacketsSent, 1);
    }

    pub(super) fn send_to(&self, peer: SocketAddr, datagram: &[u8]) -> Result<(), bun_sys::Error> {
        if !self.unsent.get().is_empty() || !self.try_send(peer, datagram)? {
            self.unsent
                .with_mut(|unsent| unsent.push_back((peer, datagram.into())));
        }
        self.count_sent(datagram);
        Ok(())
    }

    fn receive(self: &RefPtr<Self>, peer: SocketAddr, datagram: &[u8]) {
        self.count(Stat::BytesReceived, datagram.len() as u64);
        self.count(Stat::PacketsReceived, 1);
        if datagram.is_empty() || peer.port() == 0 {
            return;
        }
        if let Some(session) = self.sessions.get().get(&peer.into()).cloned() {
            session.receive(datagram);
        } else if let Some(context) = self.server_context.get().clone() {
            self.accept(&context, peer, datagram);
        }
    }

    fn has_room_for(&self, peer: PeerKey) -> bool {
        let sessions = self.sessions.get();
        let (total, per_host) = (
            self.options.max_sessions as usize,
            self.options.max_sessions_per_host as usize,
        );
        (total == 0 || sessions.len() < total)
            && (per_host == 0
                || sessions
                    .range(peer.every_port())
                    .nth(per_host - 1)
                    .is_none())
    }

    /// Nothing is kept for an address before it has shown that it receives what is sent to it.
    fn accept(self: &RefPtr<Self>, context: &RefPtr<Context>, peer: SocketAddr, datagram: &[u8]) {
        if self.busy.get() {
            return self.count(Stat::ServerBusyCount, 1);
        }
        if !could_be_client_hello(datagram) {
            return self.count(Stat::ServerRejectedCount, 1);
        }
        if !self.has_room_for(peer.into()) {
            return self.count(Stat::ServerRefusedCount, 1);
        }
        let Some(hello) = ClientHello::parse(datagram) else {
            return;
        };
        let now = now_ns();
        if !self.cookie_secret.verifies(peer, now, &hello) {
            if let Some(reply) = self.cookie_secret.hello_verify_request(peer, now, &hello)
                && let Ok(true) = self.try_send(peer, &reply)
            {
                self.count_sent(&reply);
            }
            return;
        }
        let Some(this_value) = self.this_value.get().try_get() else {
            return;
        };
        let context_value = js::context_get_cached(this_value);
        let (Some(dispatch), Some(context_value)) =
            (js::dispatch_get_cached(this_value), context_value)
        else {
            return;
        };
        let role = Role::Server(&hello);
        let Ok((session, value)) =
            Session::create(self, dispatch, (context, context_value), peer, &role)
        else {
            return bun_boringssl_sys::ERR_clear_error();
        };
        self.insert(peer, &session, Stat::ServerSessions);
        self.emit(Event::SessionNew, value);
        session.accept(datagram);
    }

    fn insert(&self, peer: SocketAddr, session: &RefPtr<Session>, stat: Stat) {
        self.sessions
            .with_mut(|sessions| sessions.insert(peer.into(), session.clone()));
        self.count(stat, 1);
        self.keep();
    }

    pub(super) fn remove(&self, peer: SocketAddr) {
        let removed = self
            .sessions
            .with_mut(|sessions| sessions.remove(&peer.into()));
        drop(removed);
        self.let_go_if_idle();
    }

    fn check_usable(&self, global: &JSGlobalObject) -> JsResult<()> {
        if self.socket.get().is_none() {
            return Err(global
                .err(
                    ErrorCode::INVALID_STATE,
                    format_args!("Endpoint is closing"),
                )
                .throw());
        }
        Ok(())
    }

    pub(crate) fn bind(
        self: &RefPtr<Self>,
        cx: &mut JsScope<'_>,
        host: &[u8],
        port: u16,
    ) -> JsResult<()> {
        let global = cx.global();
        let Some(address) = parse_address(host, port) else {
            return Err(global
                .err(
                    ErrorCode::INVALID_ARG_VALUE,
                    format_args!("Invalid address"),
                )
                .throw());
        };
        check_permission(global, address)?;
        let refuse = |code| {
            let error = bun_sys::Error::from_code(code, bun_sys::Tag::bind2);
            Err(throw_uv_error(global, &error, "bind"))
        };
        if self.destroyed.get() {
            return refuse(bun_sys::E::EINVAL);
        }
        if self.socket.get().is_some() {
            return refuse(bun_sys::E::EALREADY);
        }
        let options = &self.options;
        let mut flags = uws::LIBUS_LISTEN_DEFAULT;
        if options.ipv6_only {
            flags |= uws::LIBUS_SOCKET_IPV6_ONLY;
        }
        if options.reuse_port {
            flags |= uws::LIBUS_LISTEN_REUSE_PORT | uws::LIBUS_LISTEN_DISALLOW_REUSE_PORT_FAILURE;
        }
        let mut errno: c_int = 0;
        // SAFETY: `close` closes the socket before the wrapper lets go of the endpoint, and each callback takes a ref.
        let created = unsafe {
            uws::udp::OwnedSocket::create(
                uws::Loop::get(),
                on_data,
                on_drain,
                on_close,
                on_recv_error,
                uws::udp::HostOrFd::Host {
                    host: &ZBox::from_bytes(host),
                    port,
                    options: flags,
                },
                &mut errno,
                self.as_ptr(),
            )
        };
        let Some(socket) = created else {
            return refuse(
                bun_sys::SystemErrno::init(i64::from(errno)).unwrap_or(bun_sys::E::EINVAL),
            );
        };
        let check = |status| match get_us_error::<true>(status, bun_sys::Tag::setsockopt) {
            Some(error) => Err(throw_uv_error(global, &error, "bind")),
            None => Ok(()),
        };
        // macOS and FreeBSD refuse a datagram that is larger than the send buffer, which starts at 9216 bytes.
        let mut send_buffer_size = 0;
        check(socket.buffer_size(false, 0, &mut send_buffer_size))?;
        if send_buffer_size < LARGEST_RECORD {
            check(socket.buffer_size(false, LARGEST_RECORD, &mut 0))?;
        }
        for (is_receive, size) in [
            (true, options.udp_receive_buffer_size),
            (false, options.udp_send_buffer_size),
        ] {
            if let Some(size) = size {
                let size = i32::try_from(size).unwrap_or(i32::MAX);
                check(socket.buffer_size(is_receive, size, &mut 0))?;
            }
        }
        if let Some(ttl) = options.udp_ttl {
            check(socket.set_unicast_ttl(ttl as i32))?;
        }
        self.is_ipv6.set(address.is_ipv6());
        self.socket.set(Some(socket));
        Ok(())
    }

    pub(crate) fn listen<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        (context, context_value): (&'a RefPtr<Context>, JsLocal<'a>),
    ) -> JsResult<()> {
        let global = cx.global();
        permission::check(global, Scope::Net, b"")?;
        self.check_usable(global)?;
        if !context.get_is_server() {
            return Err(wrong_role(global));
        }
        js::context_set_cached(this_value.to_js(), global, context_value.to_js());
        self.server_context.set(Some(context.clone()));
        self.keep();
        Ok(())
    }

    pub(crate) fn connect<'a>(
        self: &RefPtr<Self>,
        this_value: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        (context, context_value): (&'a RefPtr<Context>, JsLocal<'a>),
        host: &[u8],
        port: u16,
        servername: Option<&[u8]>,
        verify_host: &[u8],
        session: JsLocal<'a>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let Some(peer) = parse_address(host, port) else {
            return Err(global
                .err(
                    ErrorCode::INVALID_ARG_VALUE,
                    format_args!("Invalid remote address"),
                )
                .throw());
        };
        check_permission(global, peer)?;
        self.check_usable(global)?;
        if context.get_is_server() {
            return Err(wrong_role(global));
        }
        if self.sessions.get().contains_key(&peer.into()) {
            return Err(global
                .err(
                    ErrorCode::INVALID_STATE,
                    format_args!("Session already exists for this address"),
                )
                .throw());
        }
        let resume = session.to_js().as_array_buffer(global);
        let role = Role::Client {
            servername,
            verify_host,
            resume: resume.as_ref().map(bun_jsc::ArrayBuffer::byte_slice),
        };
        let dispatch = js::dispatch_get_cached(this_value.to_js()).unwrap_or(JSValue::UNDEFINED);
        match Session::create(
            self,
            dispatch,
            (context, context_value.to_js()),
            peer,
            &role,
        ) {
            Ok((session, value)) => {
                self.insert(peer, &session, Stat::ClientSessions);
                Ok(value)
            }
            Err(message) => {
                bun_boringssl_sys::ERR_clear_error();
                Err(global
                    .err(
                        ErrorCode::CRYPTO_OPERATION_FAILED,
                        format_args!("{message}"),
                    )
                    .throw())
            }
        }
    }

    /// Destroys the sessions that are left, and tells nobody.
    pub(crate) fn close(&self) {
        if self.destroyed.replace(true) {
            return;
        }
        self.stats[Stat::DestroyedAt as usize].set(now_ns());
        self.abort_handle.leave();
        self.server_context.set(None);
        for session in self.sessions.take().into_values() {
            session.destroy();
        }
        drop(self.socket.take());
        self.unsent.set(VecDeque::new());
        self.let_go_if_idle();
    }

    pub(crate) fn stat(&self, index: u8) -> u64 {
        self.stats.get(usize::from(index)).map_or(0, Cell::get)
    }

    pub(crate) fn get_address(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let Some(socket) = self.socket() else {
            return Ok(JSValue::UNDEFINED);
        };
        #[cfg(windows)]
        let fd = bun_sys::Fd::from_system(socket.fd() as usize as *mut core::ffi::c_void);
        #[cfg(not(windows))]
        let fd = bun_sys::Fd::from_native(socket.fd());
        let address = bun_sys::net::getsockname(fd).ok();
        match address.and_then(|address| address.to_socket_addr()) {
            Some(address) => address_to_js(cx.global(), address),
            None => Ok(JSValue::UNDEFINED),
        }
    }

    pub(crate) fn get_bound(&self) -> bool {
        self.socket.get().is_some()
    }

    pub(crate) fn get_listening(&self) -> bool {
        self.server_context.get().is_some()
    }

    pub(crate) fn get_session_count(&self) -> usize {
        self.sessions.get().len()
    }

    pub(crate) fn get_busy(&self) -> bool {
        self.busy.get()
    }

    pub(crate) fn set_busy(&self, busy: bool) {
        self.busy.set(busy);
    }

    pub(crate) fn get_destroyed(&self) -> bool {
        self.destroyed.get()
    }
}
