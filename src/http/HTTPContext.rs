use core::cell::Cell;
use core::ffi::{c_int, c_void};
use core::ops::ControlFlow::{self, Break, Continue};
use core::ptr::NonNull;
use std::sync::Arc;

use crate::http_thread::InitOpts as HTTPThreadInitOpts;
use crate::internal_state::TransportEnd;
use crate::request_trace::Endpoints;
use crate::ssl_config::{self, SSLConfig};
use crate::{
    self as http, AlpnOffer, AsyncHTTP, HTTPCertError, HTTPClient, InFlightRequest, InitError,
    NextStep, ProxyTunnel, get_cert_error_from_no, h2,
};
use bun_boringssl::ssl_ctx_setup;
use bun_boringssl_sys::OwnedSslCtx;
use bun_collections::{HiveArray, TaggedPtrUnion};
use bun_core::{Timespec, strings};
use bun_ptr::{AliasableBox, RefPtr};
use bun_uws as uws;
use bun_uws::vtable::SocketWithExt;

bun_core::declare_scope!(HTTPContext, hidden);

const POOL_SIZE: usize = 64;
const UNIX_POOL_SIZE: usize = 128;
pub(crate) const MAX_KEEPALIVE_HOSTNAME: usize = 128;

/// The const-generic `SSL` is load-bearing for monomorphization (gates hot
/// inner-loop branches); do not demote to a runtime bool.
#[derive(bun_ptr::CellRefCounted)]
#[ref_count(destroy = Self::destroy_between_ticks)]
pub struct HTTPContext<const SSL: bool> {
    /// Heap-allocated custom-SSL contexts only. The cache entry in
    /// custom_ssl_context_map holds 1; each in-flight HTTPClient that set
    /// `client.custom_ssl_ctx = this` holds 1. Eviction drops the cache
    /// ref but the context survives until the last client releases it,
    /// so deinit() never runs while a request is mid-flight. The last deref
    /// does not run it in place either, see `destroy_between_ticks`. The global
    /// http_context/https_context start at 1 and are never deref'd.
    pub(crate) ref_count: Cell<u32>,
    pub(crate) pending_sockets: LazyPool<SSL, POOL_SIZE>,
    pub(crate) pending_unix_sockets: LazyPool<SSL, UNIX_POOL_SIZE>,
    /// Incremented per park; the lowest value in a full pool is evicted.
    pub(crate) park_seq: u64,
    /// Embedded sweep/iteration list-head for every socket this context
    /// owns (active clients + pooled keepalive). Address-stable: this
    /// struct is either a `http_thread.{http,https}_context` static or a
    /// `bun.default_allocator.create()` for custom-SSL entries.
    pub(crate) group: uws::SocketGroup,
    /// Built from this context's SSLConfig (or the default `request_cert=1`
    /// opts). Only meaningful when `SSL`.
    pub(crate) secure: Option<OwnedSslCtx>,
    /// HTTP/2 sessions with at least one active stream or an unanswered
    /// liveness PING, available for concurrent attachment if `hasHeadroom()`.
    /// Each entry holds a ref.
    pub(crate) active_h2_sessions: Vec<RefPtr<h2::ClientSession>>,
    /// HTTPClients whose fresh TLS connect is in flight and whose request
    /// is h2-capable. Subsequent h2-capable requests to the same origin
    /// coalesce onto the first one's session once ALPN resolves rather
    /// than each opening its own socket.
    // Owned Box<PendingConnect>; `pc.deinit()` runs in Drop. The `Box` is
    // load-bearing: `client.pending_h2` holds `NonNull<PendingConnect>`
    // into the box interior; unboxing would dangle it on `Vec` realloc.
    #[expect(clippy::vec_box)]
    pub(crate) pending_h2_connects: Vec<Box<h2::PendingConnect>>,
    /// Client-side TLS session cache; populated only when `SSL`.
    pub(crate) session_cache: crate::session_cache::SessionCache,
}

/// Keep-alive pool storage, allocated on the first park.
pub(crate) struct LazyPool<const SSL: bool, const N: usize>(
    Option<Box<HiveArray<PooledSocket<SSL>, N>>>,
);

impl<const SSL: bool, const N: usize> LazyPool<SSL, N> {
    pub(crate) const fn new() -> Self {
        Self(None)
    }

    fn get(&self) -> Option<&HiveArray<PooledSocket<SSL>, N>> {
        self.0.as_deref()
    }

    fn get_or_init(&mut self) -> &HiveArray<PooledSocket<SSL>, N> {
        self.0.get_or_insert_with(HiveArray::new_boxed)
    }
}

pub type HTTPSocket<'a, const SSL: bool> = uws::SocketHandler<'a, SSL>;

pub(crate) type ActiveSocket<const SSL: bool> = TaggedPtrUnion<ActiveSocketTypes<SSL>>;

/// Local type-list marker so `TypeList`/`UnionMember` impls satisfy orphan
/// rules (the `bun_ptr::impl_tagged_ptr_union!` macro impls on a tuple, which
/// is foreign even when every element is local).
pub(crate) struct ActiveSocketTypes<const SSL: bool>;

impl<const SSL: bool> bun_ptr::tagged_pointer::TypeList for ActiveSocketTypes<SSL> {}
impl<const SSL: bool> bun_ptr::tagged_pointer::UnionMember<ActiveSocketTypes<SSL>> for DeadSocket {
    /// Zero, so an empty slot is a null word.
    const TAG: bun_ptr::tagged_pointer::TagType = 0;
}
impl<const SSL: bool> bun_ptr::tagged_pointer::UnionMember<ActiveSocketTypes<SSL>>
    for AsyncHTTP<'static>
{
    const TAG: bun_ptr::tagged_pointer::TagType = 1023;
}
impl<const SSL: bool> bun_ptr::tagged_pointer::UnionMember<ActiveSocketTypes<SSL>>
    for PooledSocket<SSL>
{
    const TAG: bun_ptr::tagged_pointer::TagType = 1022;
}
impl<const SSL: bool> bun_ptr::tagged_pointer::UnionMember<ActiveSocketTypes<SSL>>
    for h2::ClientSession
{
    const TAG: bun_ptr::tagged_pointer::TagType = 1021;
}

/// Typed accessors for the `ActiveSocket` tagged-pointer recovered from a
/// socket's ext slot. Centralises the `unsafe { &mut *ptr }` upgrade that the
/// socket-event dispatch handlers (and HTTPThread queue drains) repeat at
/// every site.
///
/// INVARIANT: a tagged pointer stored in a live
/// socket's ext slot identifies an object that is alive for the duration of
/// the dispatched callback —
/// `h2::ClientSession` while it is in `active_h2_sessions`, `PooledSocket`
/// while its HiveArray bit is set. All accesses are HTTP-thread-only, so no
/// concurrent `&mut` exists. Callers obtain the tagged value via
/// [`HTTPContext::enter_client`] and
/// must not retain the returned reference past the callback.
///
/// An h2 session is handed out as a new ref rather than a `&mut`:
/// its entry points release the registry's ref themselves (the socket closing, or
/// the last request finishing on an unpoolable connection), so a `&mut`
/// argument to them could be freed while still live.
pub(crate) trait ActiveSocketExt<const SSL: bool>: Copy {
    fn session(self) -> Option<RefPtr<h2::ClientSession>>;
    fn pooled_mut<'a>(self) -> Option<&'a mut PooledSocket<SSL>>;
}

impl<const SSL: bool> ActiveSocketExt<SSL> for ActiveSocket<SSL> {
    #[inline]
    fn session(self) -> Option<RefPtr<h2::ClientSession>> {
        let session = self.get::<h2::ClientSession>().and_then(NonNull::new)?;
        // SAFETY: see the trait doc.
        Some(unsafe { RefPtr::init_ref(session.as_ptr()) })
    }
    #[inline]
    fn pooled_mut<'a>(self) -> Option<&'a mut PooledSocket<SSL>> {
        // SAFETY: see [`ActiveSocketExt`] trait-level INVARIANT — the tagged pointer
        // identifies an object live for the dispatched callback, HTTP-thread-only.
        self.get::<PooledSocket<SSL>>().map(|p| unsafe { &mut *p })
    }
}

/// How the peer on a pooled connection was authenticated. Connections are
/// only shared between requests that authenticate the same way (a
/// `rejectUnauthorized: false` request may take any), so a verdict from a JS
/// `checkServerIdentity` callback is never inherited by a request relying on
/// the native check, or vice versa.
#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Debug, Default)]
pub enum PeerVerification {
    /// Established with `rejectUnauthorized: false`; neither the chain nor
    /// the hostname was enforced.
    #[default]
    None,
    /// Chain verified against the CA store; identity approved by a JS
    /// `checkServerIdentity` callback at handshake time (like Node's
    /// `https.Agent`, the callback is per connection, not per request).
    Callback,
    /// Chain verified and hostname matched by the native check.
    Native,
}

impl PeerVerification {
    /// Whether a request that verifies at `self` may take a pooled connection
    /// verified at `pooled`.
    #[inline]
    pub(crate) fn admits(self, pooled: PeerVerification) -> bool {
        self == PeerVerification::None || self == pooled
    }
}

/// What `PooledSocket::hostname_buf` names.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum Transport {
    /// A hostname, paired with `port`.
    Tcp,
    /// An AF_UNIX socket path. `port` is 0.
    Unix,
}

pub struct PooledSocket<const SSL: bool> {
    pub(crate) http_socket: uws::SocketCell<SSL>,
    pub(crate) hostname_buf: [u8; MAX_KEEPALIVE_HOSTNAME],
    pub(crate) hostname_len: u8,
    pub(crate) port: u16,
    pub(crate) transport: Transport,
    pub(crate) park_seq: u64,
    /// If you set `rejectUnauthorized` to `false`, the connection fails to verify,
    pub(crate) did_have_handshaking_error_while_reject_unauthorized_is_false: bool,
    /// A CA-valid but wrong-hostname cert leaves `did_have_handshaking_error`
    /// false, so this is what keeps a strict caller off a connection whose
    /// hostname was never checked natively.
    pub(crate) verification: PeerVerification,
    /// `SSLConfig::content_hash` of the config this socket was created with; 0 = default context.
    pub(crate) ssl_config_hash: u64,
    /// The context that owns this pooled socket's memory (for returning to correct pool).
    pub(crate) owner: *mut HTTPContext<SSL>,
    /// If this socket carries an established CONNECT tunnel (HTTPS through
    /// an HTTP proxy), the tunnel is preserved here.
    /// None for direct connections.
    pub(crate) proxy_tunnel: Option<Box<ProxyTunnel>>,
    /// Tunnel: the origin hostname (`hostname_buf` is the proxy). Unix TLS:
    /// the hostname the handshake verified (`hostname_buf` is the path).
    pub(crate) target_hostname: Box<[u8]>,
    pub(crate) target_port: u16,
    /// Hash of the effective Proxy-Authorization value so that tunnels
    /// established with different credentials are not cross-shared.
    /// 0 = no proxy auth.
    pub(crate) proxy_auth_hash: u64,
    /// HTTP/2 connection state (HPACK tables, server SETTINGS) when
    /// this socket negotiated "h2". Owned by the pool while parked.
    pub(crate) h2_session: Option<RefPtr<h2::ClientSession>>,
    /// `PoolOptions::id` of the fetch session that opened it.
    pub(crate) pool_id: u64,
    /// Seconds it can be idle before the timer closes it.
    pub(crate) idle_timeout_seconds: u32,
    /// `find_in` closes the socket instead of reusing it once `Timespec::now_coarse()` passes this many nanoseconds. `u64::MAX` is the default timeout, which only the timer enforces.
    pub(crate) reuse_deadline_ns: u64,
    /// If the request that parked it was traced.
    pub(crate) endpoints: Option<Arc<Endpoints>>,
}

/// `&mut` access to a pooled / found-slot HTTP/2 session, for the field
/// writes and idle-frame handling that cannot release the session. Anything
/// that can (`adopt`, the socket events) goes through a `RefPtr`
/// instead.
///
/// INVARIANT: the holder owns one ref on the session, a distinct heap
/// allocation; HTTP-thread-only, so no concurrent `&mut`. Each call re-derives
/// a fresh `&mut`, so callers may interleave raw `as_ptr()` reads.
#[inline]
#[allow(clippy::mut_from_ref)]
fn h2_session_mut(s: &RefPtr<h2::ClientSession>) -> &mut h2::ClientSession {
    // SAFETY: see INVARIANT above.
    unsafe { &mut *s.as_ptr() }
}

/// Upgrade a `*mut PooledSocket<SSL>` returned by `HiveArray::at` to `&mut`.
///
/// INVARIANT: every caller obtains `p` from `pending_sockets.at(idx)` while
/// iterating `pending_sockets.used` (the slot's `used` bit is set), so the
/// slot is an initialised `PooledSocket` written by `release_socket`. The
/// HiveArray data array is disjoint from the `used` bitset the iterator
/// borrows, so the returned `&mut` does not alias it. HTTP-thread-only.
/// Centralises the raw `&mut *socket_ptr` upgrade repeated at each HiveArray
/// scan.
#[inline]
fn pooled_socket_mut<'a, const SSL: bool>(p: *mut PooledSocket<SSL>) -> &'a mut PooledSocket<SSL> {
    // SAFETY: see INVARIANT above.
    unsafe { &mut *p }
}

#[derive(Clone, Copy)]
struct PoolKey<'a> {
    required_for_socket: PeerVerification,
    required_for_target: PeerVerification,
    hostname: &'a [u8],
    port: u16,
    ssl_config_hash: u64,
    want_tunnel: bool,
    target_hostname: &'a [u8],
    target_port: u16,
    proxy_auth_hash: u64,
    want_h2: AlpnOffer,
    transport: Transport,
    pool_id: u64,
}

fn ssl_config_hash(cfg: Option<&SSLConfig>) -> u64 {
    cfg.map_or(0, SSLConfig::content_hash)
}

struct ExistingSocket<const SSL: bool> {
    socket: uws::SocketCell<SSL>,
    /// Present if the socket carries an established CONNECT tunnel.
    tunnel: Option<Box<ProxyTunnel>>,
    /// Present if the socket negotiated "h2"; ownership transferred.
    h2_session: Option<RefPtr<h2::ClientSession>>,
    verification: PeerVerification,
    endpoints: Option<Arc<Endpoints>>,
}

#[inline(never)]
fn need_socket_handlers() {
    core::hint::black_box(uws::SocketKind::HttpClient);
}

impl<const SSL: bool> HTTPContext<SSL> {
    const KIND: uws::SocketKind = if SSL {
        uws::SocketKind::HttpClientTls
    } else {
        uws::SocketKind::HttpClient
    };

    fn mark_tagged_socket_as_dead(socket: HTTPSocket<SSL>, tagged: ActiveSocket<SSL>) {
        if tagged.is::<PooledSocket<SSL>>() {
            // SAFETY: tag check above guarantees the pointer is a PooledSocket<SSL>.
            unsafe {
                Handler::<SSL>::add_memory_back_to_pool(tagged.as_unchecked::<PooledSocket<SSL>>());
            }
        }

        Self::set_socket_ext(socket, dead_socket());
    }

    pub(crate) fn mark_socket_as_dead(socket: HTTPSocket<SSL>) {
        Self::mark_tagged_socket_as_dead(socket, Self::get_tagged_from_socket(socket));
    }

    pub(crate) fn terminate_socket(socket: HTTPSocket<SSL>) {
        Self::mark_socket_as_dead(socket);
        socket.close(uws::CloseKind::Failure);
    }

    /// macOS `close_and_fail` for a request with a body: FIN, not RST. With
    /// body bytes in the kernel send buffer XNU's SO_LINGER RST carries
    /// `snd_nxt`, which the peer can drop as out-of-window and never observe
    /// the close; a FIN is in-order. Linux clamps the RST into window and
    /// Windows delivers it, and a FIN would put the aborting client into
    /// TIME_WAIT for every aborted upload (ephemeral-port exhaustion under
    /// abort churn), so those platforms keep `terminate_socket` mid-upload.
    pub(crate) fn fail_socket(socket: HTTPSocket<SSL>) {
        Self::mark_socket_as_dead(socket);
        socket.close(uws::CloseKind::FastShutdown);
    }

    /// A proxy that paused reading on a large body notices a FIN at once, but an RST only at its next write.
    pub(crate) fn terminate_socket_after_fin(socket: HTTPSocket<SSL>) {
        Self::mark_socket_as_dead(socket);
        socket.close_fin_then_reset();
    }

    pub(crate) fn close_socket(socket: HTTPSocket<SSL>) {
        Self::mark_socket_as_dead(socket);
        socket.close(uws::CloseKind::Normal);
    }

    fn get_tagged(ptr: *mut c_void) -> ActiveSocket<SSL> {
        ActiveSocket::<SSL>::from(Some(ptr))
    }

    fn get_tagged_from_socket(socket: HTTPSocket<SSL>) -> ActiveSocket<SSL> {
        if let Some(slot) = Self::ext_slot(&socket) {
            return Self::get_tagged(slot.get());
        }
        dead_socket()
    }

    #[inline]
    fn ext_slot<'a>(socket: &HTTPSocket<'a, SSL>) -> Option<&'a Cell<*mut c_void>> {
        // SAFETY: every HTTP-thread socket has one word of ext, which holds an `ActiveSocket`.
        // uSockets frees a closed socket only between two ticks.
        (socket.ext::<ActiveSocketSlot>()).map(|slot| unsafe { &(*slot).0 })
    }

    #[cfg(not(windows))]
    pub(crate) fn is_pooled(socket: HTTPSocket<SSL>) -> bool {
        Self::ext_slot(&socket)
            .is_some_and(|slot| Self::get_tagged(slot.get()).is::<PooledSocket<SSL>>())
    }

    #[inline]
    fn set_socket_ext(socket: HTTPSocket<SSL>, tagged: ActiveSocket<SSL>) {
        if let Some(slot) = Self::ext_slot(&socket) {
            let old = slot.replace(tagged.ptr());
            debug_assert!(!Self::get_tagged(old).is::<AsyncHTTP>(), "request lost");
        }
    }

    fn put_request(slot: &Cell<*mut c_void>, request: InFlightRequest) {
        debug_assert!(Self::get_tagged(slot.get()).is::<DeadSocket>());
        let http = request.into_non_null();
        slot.set(ActiveSocket::<SSL>::init(http.as_ptr()).ptr());
    }

    /// Leaves the socket marked as dead. `Err` is what `slot` holds instead of a request.
    fn take_request(slot: &Cell<*mut c_void>) -> Result<InFlightRequest, ActiveSocket<SSL>> {
        let tagged = Self::get_tagged(slot.get());
        let http = tagged.get::<AsyncHTTP>().and_then(NonNull::new);
        let http = http.ok_or(tagged)?;
        slot.set(dead_socket::<SSL>().ptr());
        // SAFETY: only `put_request` writes this tag, and the slot has given it up. uSockets copies
        // the slot of a connecting socket to each candidate, and then dispatches either to the
        // connecting socket or, once that is freed, to the one candidate that opened. No timer is
        // armed on a connecting socket, and `on_open` replaces the carrier's handle to it.
        let http = unsafe { AliasableBox::from_non_null(http) };
        Ok(InFlightRequest::new(http))
    }

    /// Runs `body` on the request of `socket`. If it has none, returns what it has instead.
    fn enter_client(
        socket: HTTPSocket<SSL>,
        body: impl FnOnce(&mut HTTPClient<'static>) -> ControlFlow<NextStep>,
    ) -> Option<ActiveSocket<SSL>> {
        let Some(slot) = Self::ext_slot(&socket) else {
            return Some(dead_socket());
        };
        match Self::take_request(slot) {
            Ok(request) => {
                Self::run_on_socket(request, socket, slot, body);
                None
            }
            Err(tagged) => Some(tagged),
        }
    }

    /// [`Self::enter_client`] for a socket that a `Carrier` names.
    pub(crate) fn enter_carried(
        socket: &uws::SocketCell<SSL>,
        body: impl FnOnce(&mut HTTPClient<'static>, HTTPSocket<SSL>) -> ControlFlow<NextStep>,
    ) {
        let socket = socket.get();
        let other = Self::enter_client(socket, |client| body(client, socket));
        debug_assert!(other.is_none());
    }

    /// `slot` is that of `socket`. It is marked as dead, and gets `request` unless `body` breaks.
    fn run_on_socket(
        mut request: InFlightRequest,
        socket: HTTPSocket<SSL>,
        slot: &Cell<*mut c_void>,
        body: impl FnOnce(&mut HTTPClient<'static>) -> ControlFlow<NextStep>,
    ) {
        match body(&mut request) {
            Continue(()) => {
                debug_assert!(!socket.is_closed());
                request.trace_request_stage();
                Self::put_request(slot, request);
            }
            Break(step) => Self::run_next_step(request, socket, slot, step),
        }
    }

    fn run_next_step(
        mut request: InFlightRequest,
        socket: HTTPSocket<SSL>,
        slot: &Cell<*mut c_void>,
        step: NextStep,
    ) {
        match step {
            NextStep::ReleaseSocket => {
                request.release_socket(socket, false);
                request.deliver();
            }
            NextStep::Finish => request.finish(),
            NextStep::Deliver => request.deliver(),
            NextStep::Connect => request.connect(),
            NextStep::FollowRedirect => request.follow_redirect(),
            NextStep::AttachH2 => {
                let session = Self::get_tagged(slot.get()).session();
                session
                    .expect("tagged by first_call")
                    .attach_leader(request);
            }
        }
    }

    /// Shared-borrow a live `*const ClientSession` to read/set its
    /// `Cell<u32>` registry index. Module-private — callers guarantee the
    /// session is live (registry holds a strong ref while indexed).
    /// `registry_index`/`set_registry_index` only touch `Cell` fields,
    /// so a shared borrow is sound regardless of other raw aliases on this
    /// single thread.
    ///
    /// Returns a [`bun_ptr::ParentRef`] (the registry's strong ref ⇒ the
    /// session outlives the handle) so the shared deref goes through the safe
    /// `Deref` impl instead of an open-coded raw-ptr reborrow.
    #[inline]
    fn h2_session_ref(session: *const h2::ClientSession) -> bun_ptr::ParentRef<h2::ClientSession> {
        bun_ptr::ParentRef::from(
            NonNull::new(session.cast_mut()).expect("h2 registry session is non-null"),
        )
    }

    pub(crate) fn register_h2(&mut self, session: RefPtr<h2::ClientSession>) {
        debug_assert!(SSL && session.registry_index() == u32::MAX);
        session.set_registry_index(u32::try_from(self.active_h2_sessions.len()).expect("int cast"));
        self.active_h2_sessions.push(session);
    }

    /// Takes a request off the in-flight TLS connect it was coalesced onto.
    pub(crate) fn take_pending_h2_waiter(&mut self, async_http_id: u64) -> InFlightRequest {
        self.pending_h2_connects
            .iter_mut()
            .find_map(|pc| {
                let i = (pc.waiters.iter()).position(|w| w.async_http_id == async_http_id)?;
                Some(pc.waiters.remove(i))
            })
            .expect("named by its carrier")
    }

    /// Take `session` out of `active_h2_sessions`, returning the registry's
    /// ref. Takes the context as a raw pointer because it is reached on
    /// re-entrant call paths (`connect` → `adopt` → `maybe_release` /
    /// `fail_all` → `fail_streams`) where an ancestor stack frame already
    /// holds `&mut HTTPContext<SSL>`. Upgrading the session's `ctx` backref to
    /// a second `&mut Self` there would alias; this entry point instead
    /// projects `active_h2_sessions` through a raw place expression so no
    /// intermediate `&mut Self` is formed.
    ///
    /// # Safety
    /// `ctx` must point to a live `HTTPContext<SSL>`; an ancestor frame may
    /// hold a `&mut` to it but must not be mid-iteration over
    /// `active_h2_sessions` (this swap_removes from that Vec). `session` must
    /// be live for the duration of the call; it is only used to find and
    /// identify the registry entry, which is what gets returned.
    #[must_use]
    pub(crate) unsafe fn unregister_h2_raw(
        ctx: *mut Self,
        session: *const h2::ClientSession,
    ) -> Option<RefPtr<h2::ClientSession>> {
        let s = Self::h2_session_ref(session);
        let idx = s.registry_index();
        if idx == u32::MAX {
            return None;
        }
        s.set_registry_index(u32::MAX);
        // SAFETY: `ctx` is live per caller contract. Project the field via raw
        // place expression — no intermediate `&mut Self` is formed, so we do
        // not alias an ancestor frame's `&mut HTTPContext`.
        let list = unsafe { &mut (*ctx).active_h2_sessions };
        let removed = list.swap_remove(idx as usize);
        debug_assert!(core::ptr::eq(removed.as_ptr(), session));
        if let Some(swapped_in) = list.get(idx as usize) {
            swapped_in.set_registry_index(idx);
        }
        Some(removed)
    }

    pub(crate) fn tag_as_h2(socket: HTTPSocket<SSL>, session: *const h2::ClientSession) {
        Self::set_socket_ext(socket, ActiveSocket::<SSL>::init(session));
    }

    pub(crate) fn init_with_config(&mut self, config: &SSLConfig) -> Result<(), InitError> {
        self.init_with_opts(&config.as_usockets_for_client_verification())
    }

    fn init_with_opts(
        &mut self,
        opts: &uws::SocketContext::BunSocketContextOptions,
    ) -> Result<(), InitError> {
        debug_assert!(SSL, "ssl only");
        let mut err = uws::create_bun_socket_error_t::none;
        let ctx = match opts.create_ssl_context(&mut err) {
            Some(ctx) => ctx,
            None => {
                return Err(match err {
                    uws::create_bun_socket_error_t::load_ca_file => InitError::LoadCAFile,
                    uws::create_bun_socket_error_t::invalid_ca_file => InitError::InvalidCAFile,
                    uws::create_bun_socket_error_t::invalid_ca => InitError::InvalidCA,
                    uws::create_bun_socket_error_t::invalid_crl => InitError::InvalidCRL,
                    uws::create_bun_socket_error_t::none
                    | uws::create_bun_socket_error_t::invalid_ciphers
                    | uws::create_bun_socket_error_t::invalid_ecdh_curve => {
                        InitError::FailedToOpenSocket
                    }
                });
            }
        };
        ssl_ctx_setup(self.secure.insert(ctx));
        self.init_group();
        Ok(())
    }

    fn init_group(&mut self) {
        let owner_ptr = std::ptr::from_mut::<Self>(self).cast::<c_void>();
        // SAFETY: it runs once, on a context that stays in place. See `destroy_between_ticks`.
        unsafe { self.group.init(uws::Loop::get(), None, owner_ptr) };
    }

    pub(crate) fn init_with_thread_opts(
        &mut self,
        init_opts: &HTTPThreadInitOpts,
    ) -> Result<(), InitError> {
        debug_assert!(SSL, "ssl only");
        let opts = uws::SocketContext::BunSocketContextOptions {
            ca: (!init_opts.ca.is_empty()).then_some(init_opts.ca).into(),
            ca_file_name: (!init_opts.abs_ca_file_name.is_empty())
                .then_some(init_opts.abs_ca_file_name.into()),
            request_cert: 1,
            ..Default::default()
        };
        self.init_with_opts(&opts)
    }

    pub(crate) fn init(&mut self) {
        self.init_group();
        if SSL {
            let mut err = uws::create_bun_socket_error_t::none;
            let ctx = self.secure.insert(
                uws::SocketContext::BunSocketContextOptions {
                    // we request the cert so we load root certs and can verify it
                    request_cert: 1,
                    // we manually abort the connection if the hostname doesn't match
                    reject_unauthorized: 0,
                    ..Default::default()
                }
                .create_ssl_context(&mut err)
                .unwrap(),
            );
            ssl_ctx_setup(ctx);
        }
    }

    /// Attempt to keep the socket alive by reusing it for another request.
    /// If no space is available, close the socket.
    ///
    /// If `did_have_handshaking_error_while_reject_unauthorized_is_false`
    /// is set, then we can only reuse the socket for HTTP Keep Alive if
    /// `reject_unauthorized` is set to `false`.
    ///
    /// If `tunnel` is non-null, the socket carries an established CONNECT
    /// tunnel.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn release_socket(
        &mut self,
        socket: HTTPSocket<SSL>,
        did_have_handshaking_error_while_reject_unauthorized_is_false: bool,
        verification: PeerVerification,
        hostname: &[u8],
        port: u16,
        ssl_config: Option<&ssl_config::SharedPtr>,
        tunnel: Option<Box<ProxyTunnel>>,
        target_hostname: &[u8],
        target_port: u16,
        proxy_auth_hash: u64,
        h2_session: Option<RefPtr<h2::ClientSession>>,
        unix_path: &[u8],
        pool: crate::PoolOptions,
        endpoints: Option<Arc<Endpoints>>,
    ) {
        // log("releaseSocket(0x{f})", .{bun.fmt.hexIntUpper(@intFromPtr(socket.socket))});

        debug_assert!(!socket.is_closed());
        debug_assert!(!socket.is_shutdown());
        debug_assert!(socket.is_established());
        let (transport, hostname, port) = if unix_path.is_empty() {
            (Transport::Tcp, hostname, port)
        } else {
            (Transport::Unix, unix_path, 0)
        };
        debug_assert!(!hostname.is_empty());
        debug_assert!(transport == Transport::Unix || port > 0);

        if hostname.len() <= MAX_KEEPALIVE_HOSTNAME
            && !(socket.is_closed() || socket.is_shutdown() || socket.get_error() != 0)
            && socket.is_established()
        {
            let owner: *mut Self = self;
            self.park_seq += 1;
            let had_tunnel = tunnel.is_some();
            let mut hostname_buf = [0u8; MAX_KEEPALIVE_HOSTNAME];
            hostname_buf[..hostname.len()].copy_from_slice(hostname);
            let pooled = PooledSocket {
                // SAFETY: `park` drops it, or tags the socket with the pool entry, which the last event gives back.
                http_socket: unsafe { uws::SocketCell::new(socket) },
                hostname_buf,
                hostname_len: hostname.len() as u8, // @truncate
                port,
                transport,
                park_seq: self.park_seq,
                did_have_handshaking_error_while_reject_unauthorized_is_false,
                verification,
                ssl_config_hash: ssl_config_hash(ssl_config.map(|c| &**c)),
                owner,
                proxy_tunnel: tunnel,
                target_hostname: if (had_tunnel || transport == Transport::Unix)
                    && !target_hostname.is_empty()
                {
                    Box::<[u8]>::from(target_hostname)
                } else {
                    Box::default()
                },
                target_port,
                proxy_auth_hash,
                h2_session,
                pool_id: pool.id,
                idle_timeout_seconds: pool.idle_timeout_ms_or_default().div_ceil(1000),
                reuse_deadline_ns: match pool.idle_timeout_ms {
                    0 => u64::MAX,
                    ms => Timespec::now_coarse()
                        .ns()
                        .saturating_add(u64::from(ms) * 1_000_000),
                },
                endpoints,
            };
            let parked = match transport {
                Transport::Tcp => Self::park(self.pending_sockets.get_or_init(), pooled, pool),
                Transport::Unix => {
                    Self::park(self.pending_unix_sockets.get_or_init(), pooled, pool)
                }
            };
            if parked {
                bun_core::scoped_log!(
                    HTTPContext,
                    "Keep-Alive release {}:{} tunnel={} target={}:{}",
                    bstr::BStr::new(hostname),
                    port,
                    had_tunnel,
                    bstr::BStr::new(target_hostname),
                    target_port,
                );
                return;
            }
        }
        bun_core::scoped_log!(HTTPContext, "close socket");
        Self::close_socket(socket);
    }

    /// Park `pooled`, evicting the longest-idle entry when the pool is full. False on failure.
    fn park<const N: usize>(
        pool: &HiveArray<PooledSocket<SSL>, N>,
        pooled: PooledSocket<SSL>,
        options: crate::PoolOptions,
    ) -> bool {
        // Oldest parked socket, of `options.id` only when `same_session`.
        let oldest = |same_session: bool| -> (Option<*mut PooledSocket<SSL>>, usize) {
            let mut oldest: Option<*mut PooledSocket<SSL>> = None;
            let mut count = 0usize;
            let mut iter = pool.used.iterator::<true, true>();
            while let Some(idx) = iter.next() {
                let ptr = pool.at(u16::try_from(idx).expect("int cast"));
                if same_session && pooled_socket_mut(ptr).pool_id != options.id {
                    continue;
                }
                count += 1;
                if oldest
                    .is_none_or(|o| pooled_socket_mut(ptr).park_seq < pooled_socket_mut(o).park_seq)
                {
                    oldest = Some(ptr);
                }
            }
            (oldest, count)
        };
        if options.max_idle_sockets > 0 {
            if let (Some(evict), count) = oldest(true)
                && count >= options.max_idle_sockets as usize
            {
                bun_core::scoped_log!(HTTPContext, "Keep-Alive context limit, evicting oldest");
                Self::close_socket(pooled_socket_mut(evict).http_socket.get());
            }
        }
        if pool.used.find_first_unset().is_none() {
            let (Some(oldest), _) = oldest(false) else {
                return false;
            };
            bun_core::scoped_log!(HTTPContext, "Keep-Alive pool full, evicting oldest");
            // The evicted connection is healthy: retire it with a FIN
            // (`close_socket`), not the RST `terminate_socket` sends.
            Self::close_socket(pooled_socket_mut(oldest).http_socket.get());
        }
        let Some(slot) = pool.claim() else {
            return false;
        };
        let socket = pooled.http_socket.get();
        Self::set_socket_ext(
            socket,
            ActiveSocket::<SSL>::init(slot.addr().as_ptr().cast_const()),
        );
        socket.flush();
        // The sweep runs every 4 seconds, so this only closes the socket. `reuse_deadline_ns` is the exact bound on reuse.
        socket.set_timeout(pooled.idle_timeout_seconds);
        slot.write(pooled);
        true
    }

    #[allow(clippy::too_many_arguments)]
    fn existing_socket(
        &mut self,
        required_for_socket: PeerVerification,
        required_for_target: PeerVerification,
        hostname: &[u8],
        port: u16,
        ssl_config: Option<&SSLConfig>,
        want_tunnel: bool,
        target_hostname: &[u8],
        target_port: u16,
        proxy_auth_hash: u64,
        want_h2: AlpnOffer,
        transport: Transport,
        pool_id: u64,
    ) -> Option<ExistingSocket<SSL>> {
        if hostname.len() > MAX_KEEPALIVE_HOSTNAME {
            return None;
        }
        let key = PoolKey {
            required_for_socket,
            required_for_target,
            hostname,
            port,
            ssl_config_hash: ssl_config_hash(ssl_config),
            want_tunnel,
            target_hostname,
            target_port,
            proxy_auth_hash,
            want_h2,
            transport,
            pool_id,
        };
        match transport {
            Transport::Tcp => Self::find_in(self.pending_sockets.get()?, &key),
            Transport::Unix => Self::find_in(self.pending_unix_sockets.get()?, &key),
        }
    }

    fn find_in<const N: usize>(
        pool: &HiveArray<PooledSocket<SSL>, N>,
        key: &PoolKey<'_>,
    ) -> Option<ExistingSocket<SSL>> {
        let PoolKey {
            required_for_socket,
            required_for_target,
            hostname,
            port,
            ssl_config_hash,
            want_tunnel,
            target_hostname,
            target_port,
            proxy_auth_hash,
            want_h2,
            transport,
            pool_id,
        } = *key;
        let mut iter = pool.used.iterator::<true, true>();

        while let Some(pending_socket_index) = iter.next() {
            let socket_ptr = pool.at(u16::try_from(pending_socket_index).expect("int cast"));
            let socket = pooled_socket_mut(socket_ptr);
            debug_assert!(socket.transport == transport);
            if socket.port != port {
                continue;
            }

            if socket.pool_id != pool_id {
                continue;
            }

            if socket.ssl_config_hash != ssl_config_hash {
                continue;
            }

            if socket.did_have_handshaking_error_while_reject_unauthorized_is_false
                && required_for_target > PeerVerification::None
            {
                continue;
            }

            // ALPN on the pooled socket has already decided which protocol
            // it speaks; only match callers compatible with that choice.
            if socket.h2_session.is_some() {
                if want_h2 == AlpnOffer::H1 {
                    continue;
                }
            } else if want_h2 == AlpnOffer::H2Only {
                continue;
            }

            // Tunnel presence must match: a direct-connection socket cannot
            // serve a tunneled request and vice versa.
            if want_tunnel != socket.proxy_tunnel.is_some() {
                continue;
            }

            if socket.proxy_auth_hash != proxy_auth_hash {
                continue;
            }

            if want_tunnel {
                if socket.target_port != target_port {
                    continue;
                }
                if !strings::eql_long(&socket.target_hostname, target_hostname) {
                    continue;
                }
                // proxy_tunnel.is_some() guaranteed by want_tunnel match above.
                if !required_for_target.admits(socket.proxy_tunnel.as_ref().unwrap().verification) {
                    continue;
                }
            } else if transport == Transport::Unix
                && !strings::eql_long(&socket.target_hostname, target_hostname)
            {
                continue;
            }
            if SSL && !required_for_socket.admits(socket.verification) {
                continue;
            }

            if strings::eql_long(
                &socket.hostname_buf[..socket.hostname_len as usize],
                hostname,
            ) {
                let http_socket = socket.http_socket.get();

                if http_socket.is_closed() {
                    Self::mark_socket_as_dead(http_socket);
                    continue;
                }

                if http_socket.is_shutdown() || http_socket.get_error() != 0 {
                    Self::terminate_socket(http_socket);
                    continue;
                }

                // The origin is about to close it, and a non-idempotent request that loses that race isn't retried.
                if socket.reuse_deadline_ns != u64::MAX
                    && Timespec::now_coarse().ns() >= socket.reuse_deadline_ns
                {
                    Self::close_socket(http_socket);
                    continue;
                }

                // `HTTPThread::drain_events` hands a socket out before the loop
                // polls it, so input the origin already wrote is unread in the
                // kernel and invisible to the checks above; reuse answers this
                // request with it. Same verdicts the idle handlers reach after
                // a poll: `Handler::on_data` terminates, `Handler::on_end`
                // closes. HTTP/2 idle frames are healthy, so `on_idle_data`
                // keeps deciding for those.
                if socket.h2_session.is_none() {
                    match http_socket.queued_input() {
                        uws::QueuedInput::None => {}
                        uws::QueuedInput::Eof => {
                            Self::close_socket(http_socket);
                            continue;
                        }
                        uws::QueuedInput::Data | uws::QueuedInput::Error => {
                            Self::terminate_socket(http_socket);
                            continue;
                        }
                    }
                }

                let tunnel = socket.proxy_tunnel.take();
                let h2_session = socket.h2_session.take();
                let verification = socket.verification;
                let endpoints = socket.endpoints.take();
                // SAFETY: `socket_ptr` is a fully-initialized hive slot. The caller drops the new
                // cell within this tick.
                let (http_socket, ok) = unsafe {
                    (
                        uws::SocketCell::new(socket.http_socket.get()),
                        pool.put(socket_ptr),
                    )
                };
                debug_assert!(ok);
                Self::set_socket_ext(http_socket.get(), dead_socket());
                bun_core::scoped_log!(
                    HTTPContext,
                    "+ Keep-Alive reuse {}:{}{}",
                    bstr::BStr::new(hostname),
                    port,
                    if tunnel.is_some() {
                        " (with tunnel)"
                    } else {
                        ""
                    }
                );
                return Some(ExistingSocket {
                    socket: http_socket,
                    tunnel,
                    h2_session,
                    verification,
                    endpoints,
                });
            }
        }

        None
    }

    pub(crate) fn connect_socket(&mut self, mut client: InFlightRequest) {
        let socket_path = client.unix_socket_path;
        client.flags.reused_socket_verification = PeerVerification::None;
        if client.is_keep_alive_possible() {
            if let Some(found) = self.existing_socket(
                client.socket_verification(),
                client.target_verification(),
                socket_path,
                0,
                client.tls_props.as_deref(),
                false,
                client.unix_tls_hostname::<SSL>(),
                0,
                0,
                AlpnOffer::H1,
                Transport::Unix,
                client.pool.id,
            ) {
                let sock = found.socket.get();
                debug_assert!(found.tunnel.is_none());
                debug_assert!(found.h2_session.is_none());
                client.flags.reused_socket_verification = found.verification;
                client.allow_retry = true;
                let slot = Self::ext_slot(&sock).expect("connected");
                return Self::run_on_socket(client, sock, slot, |c| c.on_reuse::<SSL>(sock));
            }
        }

        bun_removable_features::call_removable!(HttpClient, Abort, need_socket_handlers);
        let target = uws::ConnectTarget::Unix(socket_path);
        let connected = Self::open(&self.group, self.secure.as_deref(), target);
        Self::on_connecting(client, connected);
    }

    fn open<'a>(
        group: &'a uws::SocketGroup,
        secure: Option<&uws::SslCtx>,
        target: uws::ConnectTarget<'_>,
    ) -> Option<HTTPSocket<'a, SSL>> {
        let ext = ActiveSocketSlot(Cell::new(dead_socket::<SSL>().ptr()));
        // SAFETY: a context is initialized before it is handed out, and `Handler` reads a tag from the ext.
        unsafe { group.connect_with_ext(Self::KIND, secure, target, 0, ext) }.ok()
    }

    fn on_connecting(mut client: InFlightRequest, connected: Option<HTTPSocket<SSL>>) {
        client.trace(|_| crate::request_trace::Event::Connecting);
        let Some(socket) = connected else {
            client.record_socket_open_errno();
            return client.fail(crate::Error::FailedToOpenSocket);
        };
        client.allow_retry = false;
        // An abort can come before `on_open`: test/js/bun/io/fetch/fetch-abort-slow-connect.test.ts
        client.set_socket::<SSL>(socket);
        Self::put_request(Self::ext_slot(&socket).expect("connecting"), client);
    }

    /// Connects to `client.connected_url().hostname`.
    pub(crate) fn connect(&mut self, mut client: InFlightRequest, port: u16) {
        if SSL {
            if client.can_offer_h2() {
                let hostname = client.connected_url().hostname;
                let cfg = SSLConfig::raw_ptr(client.tls_props.as_ref());
                // Listed sessions are kept alive by the registry's ref. The
                // scan only reads; `adopt` runs after the iteration is over
                // because it may end by unregistering the session it was
                // given (swap-removing it from this Vec) and releasing it.
                let reusable = self
                    .active_h2_sessions
                    .iter()
                    .find(|s| {
                        s.has_headroom()
                            && s.matches(hostname, port, cfg, client.pool.id)
                            // Same guard as the pool path (`existing_socket`).
                            && client.socket_verification().admits(s.verification)
                    })
                    .cloned();
                if let Some(session) = reusable {
                    match session.adopt(client) {
                        Ok(()) => return,
                        Err(refused) => client = refused,
                    }
                }
                let hostname = client.connected_url().hostname;
                let cfg_nn = cfg.and_then(|p| NonNull::new(p.cast_mut()));
                for pc in &mut self.pending_h2_connects {
                    // Same guard as the active-session loop above, applied to
                    // an in-flight connect before its session exists.
                    if pc.matches(hostname, port, cfg_nn, client.pool.id)
                        && client.socket_verification().admits(pc.verification)
                    {
                        client.carrier = http::Carrier::H2Connect(client.get_ssl_ctx::<true>());
                        return pc.waiters.push(client);
                    }
                }
            }
        }

        client.flags.reused_socket_verification = PeerVerification::None;
        if client.is_keep_alive_possible() {
            let url = client.url.get();
            let want_tunnel = client.http_proxy().is_some() && url.is_https();
            let target_port: u16 = if want_tunnel { url.get_port_auto() } else { 0 };
            let proxy_auth_hash: u64 = if want_tunnel {
                client.proxy_auth_hash()
            } else {
                0
            };
            while let Some(mut found) = self.existing_socket(
                client.socket_verification(),
                client.target_verification(),
                client.connected_url().hostname,
                port,
                client.tls_props.as_deref(),
                want_tunnel,
                // CONNECT TCP target (writeProxyConnect line 346).
                if want_tunnel {
                    client.url.get().hostname
                } else {
                    b""
                },
                target_port,
                proxy_auth_hash,
                if SSL {
                    client.alpn_offer()
                } else {
                    AlpnOffer::H1
                },
                Transport::Tcp,
                client.pool.id,
            ) {
                let sock = found.socket.get();
                client.flags.reused_socket_verification = found.verification;
                client.allow_retry = true;
                if let Some(session) = found.h2_session.take() {
                    debug_assert!(SSL);
                    debug_assert!(session.socket.get().socket == sock.socket);
                    self.register_h2(session.clone());
                    Self::tag_as_h2(sock, session.as_ptr());
                    match session.adopt(client) {
                        Ok(()) => return,
                        Err(refused) => client = refused,
                    }
                    client.flags.reused_socket_verification = PeerVerification::None;
                    continue;
                }
                client.trace_socket(sock, &mut found.endpoints);
                let slot = Self::ext_slot(&sock).expect("connected");
                if let Some(tunnel) = found.tunnel {
                    // Reattach the pooled tunnel BEFORE onOpen so the
                    // request/response stage is already .proxy_headers.
                    // onOpen only promotes .pending -> .opened, and
                    // firstCall only acts on .opened/.pending, so both
                    // become no-ops for the CONNECT/handshake phases.
                    tunnel.adopt(&mut client);
                    return Self::run_on_socket(client, sock, slot, |c| {
                        c.on_open::<SSL>(sock)?;
                        c.on_writable::<true, SSL>(sock, None)
                    });
                }
                return Self::run_on_socket(client, sock, slot, |c| c.on_reuse::<SSL>(sock));
            }
        }

        bun_removable_features::call_removable!(HttpClient, Abort, need_socket_handlers);
        let hostname = client.connected_url().hostname;
        let target = uws::ConnectTarget::Host(hostname, port as c_int, None);
        let connected = Self::open(&self.group, self.secure.as_deref(), target);
        if SSL {
            if connected.is_some() && client.can_offer_h2() {
                let cfg = SSLConfig::raw_ptr(client.tls_props.as_ref())
                    .and_then(|p| NonNull::new(p.cast_mut()));
                let mut pc = h2::PendingConnect::new(h2::PendingConnect {
                    hostname: Box::<[u8]>::from(hostname),
                    port,
                    ssl_config: cfg,
                    verification: client.socket_verification(),
                    pool_id: client.pool.id,
                    ..Default::default()
                });
                // `client.pending_h2 = pc` stores a *borrowed* backref into the
                // Vec-owned allocation so `resolve_pending_h2` can dispatch
                // coalesced waiters once ALPN resolves. Ownership stays with
                // `pending_h2_connects`; the Box address is stable across the
                // Vec push.
                client.pending_h2 = Some(NonNull::from(&mut *pc));
                self.pending_h2_connects.push(pc);
            }
        }
        Self::on_connecting(client, connected);
    }
}

impl<const SSL: bool> HTTPContext<SSL> {
    /// Retire every idle socket that belongs to fetch session `pool_id`.
    pub(crate) fn close_idle_sockets(&mut self, pool_id: u64) {
        fn close_in<const SSL: bool, const N: usize>(
            pool: &HiveArray<PooledSocket<SSL>, N>,
            pool_id: u64,
        ) {
            let mut iter = pool.used.iterator::<true, true>();
            while let Some(idx) = iter.next() {
                let pooled = pooled_socket_mut(pool.at(u16::try_from(idx).expect("int cast")));
                if pooled.pool_id == pool_id {
                    // The close callback finds the slot through the socket's
                    // ext and returns it to the pool.
                    HTTPContext::<SSL>::close_socket(pooled.http_socket.get());
                }
            }
        }
        if let Some(pool) = self.pending_sockets.get() {
            close_in(pool, pool_id);
        }
        if let Some(pool) = self.pending_unix_sockets.get() {
            close_in(pool, pool_id);
        }
        // Collected first: closing a session takes it off the list.
        let idle: Vec<_> = self
            .active_h2_sessions
            .iter()
            .filter(|session| session.is_idle_in_pool(pool_id))
            .cloned()
            .collect();
        for session in idle {
            session.close_idle();
        }
    }

    fn drain_pool<const N: usize>(pool: &HiveArray<PooledSocket<SSL>, N>) {
        let mut iter = pool.used.iterator::<true, true>();
        while let Some(idx) = iter.next() {
            let pooled = pooled_socket_mut(pool.at(u16::try_from(idx).expect("int cast")));
            pooled.proxy_tunnel = None;
            pooled.h2_session = None;
            pooled.http_socket.get().close(uws::CloseKind::Failure);
        }
    }

    /// The last ref is gone. A request gives its ref up just before its result
    /// callback, which runs inside callbacks of this context's own sockets,
    /// and uSockets reads `s->group` (the `group` field here) again when such
    /// a callback returns. So the HTTP thread frees the context between two
    /// loop ticks, whoever held the last ref.
    fn destroy_between_ticks(this: *mut Self) {
        // The two global contexts are never deref'd.
        debug_assert!(SSL);
        let this =
            NonNull::new(this.cast::<HTTPContext<true>>()).expect("deref passes a live context");
        crate::http_thread().dead_ssl_contexts.push(this);
    }
}

impl<const SSL: bool> Drop for HTTPContext<SSL> {
    fn drop(&mut self) {
        // Drain pooled keepalive sockets: drop their parked refs and force-close.
        // Must force-close (code != 0) because SSL clean shutdown (code=0) requires a
        // shutdown handshake with the peer, which won't complete during eviction.
        // Without force-close, the socket stays linked and the context refcount never
        // reaches 0, leaking the SSL_CTX.
        if let Some(pool) = self.pending_sockets.get() {
            Self::drain_pool(pool);
        }
        if let Some(pool) = self.pending_unix_sockets.get() {
            Self::drain_pool(pool);
        }

        // Note: Vec drop subsumes `active_h2_sessions.deinit()`.
        // Note: Box<PendingConnect> Drop subsumes `pc.deinit()`; Vec drop
        // subsumes `pending_h2_connects.deinit()`.

        // `init_with_opts` can fail before `group.init()` runs (HTTPThread
        // cache-miss error path frees the half-init context); tolerate that
        // here by skipping group teardown when it was never linked into the
        // loop.
        if self.group.initialized().is_some() {
            // Force-close any remaining sockets before unlinking the group so
            // the loop never dereferences a freed `*Context` via `group->ext`.
            self.group.close_all();
        }
    }
}

/// The `ActiveSocket` tagged-pointer word.
#[repr(transparent)]
pub struct ActiveSocketSlot(Cell<*mut c_void>);

pub struct Handler<const SSL: bool>;

impl<const SSL: bool> uws::vtable::Handler for Handler<SSL> {
    type Ext = ActiveSocketSlot;

    const HAS_ON_OPEN: bool = true;
    const HAS_ON_DATA: bool = true;
    const HAS_ON_WRITABLE: bool = true;
    const HAS_ON_CLOSE: bool = true;
    const HAS_ON_TIMEOUT: bool = true;
    const HAS_ON_END: bool = true;
    const HAS_ON_CONNECT_ERROR: bool = true;
    const HAS_ON_CONNECTING_ERROR: bool = true;
    const HAS_ON_HANDSHAKE: bool = true;

    fn on_open(s: &SocketWithExt<Self::Ext>) {
        Self::on_open(HTTPSocket::from(s));
    }
    fn on_data(s: &SocketWithExt<Self::Ext>, data: &[u8]) {
        Self::on_data(HTTPSocket::from(s), data);
    }
    fn on_writable(s: &SocketWithExt<Self::Ext>) {
        Self::on_writable(HTTPSocket::from(s));
    }
    fn on_close(s: &SocketWithExt<Self::Ext>, code: i32) {
        Self::on_close(HTTPSocket::from(s), code);
    }
    fn on_timeout(s: &SocketWithExt<Self::Ext>) {
        Self::on_timeout(HTTPSocket::from(s));
    }
    fn on_end(s: &SocketWithExt<Self::Ext>) {
        Self::on_end(HTTPSocket::from(s));
    }
    fn on_connect_error(s: &SocketWithExt<Self::Ext>, code: i32) {
        Self::on_connect_error(HTTPSocket::from(s), code);
    }
    fn on_connecting_error(cs: &SocketWithExt<Self::Ext, uws::ConnectingSocket>, code: i32) {
        Self::on_connect_error(HTTPSocket::from_connecting(cs), code);
    }
    fn on_handshake(s: &SocketWithExt<Self::Ext>, ok: bool, err: uws::us_bun_verify_error_t) {
        Self::on_handshake(HTTPSocket::from(s), ok as i32, err);
    }
}

impl<const SSL: bool> Handler<SSL> {
    /// `us_dispatch_server_identity`: BoringSSL verifies only in the first handshake, when the socket has a request.
    ///
    /// SAFETY: the events of `socket` go to this handler.
    pub unsafe fn server_identity(
        socket: HTTPSocket<SSL>,
        ssl: &mut bun_boringssl_sys::SSL,
    ) -> bun_boringssl::ServerIdentity {
        let mut verdict = bun_boringssl::ServerIdentity::Rejected;
        HTTPContext::<SSL>::enter_client(socket, |client| {
            verdict = client.server_identity(ssl);
            Continue(())
        });
        verdict
    }

    fn on_open(socket: HTTPSocket<SSL>) {
        if HTTPContext::<SSL>::enter_client(socket, |c| c.on_connect::<SSL>(socket)).is_none() {
            return;
        }

        bun_core::scoped_log!(HTTPContext, "Unexpected open on unknown socket");
        HTTPContext::<SSL>::terminate_socket(socket);
    }

    fn on_handshake(socket: HTTPSocket<SSL>, success: i32, ssl_error: uws::us_bun_verify_error_t) {
        let handshake_success = success == 1;

        let handshake_error = HTTPCertError::from_verify_error(ssl_error);

        let active = HTTPContext::<SSL>::enter_client(socket, |client| {
            // A reused connection is past its handshake: uSockets reports a fatal error on an
            // established session as a failed one, then closes the socket, and `on_close` resends.
            if !handshake_success && client.retries_on_close() {
                return Continue(());
            }
            // handshake completed but we may have ssl errors
            client.flags.did_have_handshaking_error = handshake_error.error_no != 0;
            if handshake_success {
                // only reject the connection if reject_unauthorized == true
                if client.flags.reject_unauthorized && client.flags.did_have_handshaking_error {
                    return client.close_and_fail::<SSL>(
                        get_cert_error_from_no(handshake_error.error_no),
                        socket,
                    );
                }
                // A renegotiation that finished: the request is already on its way.
                use crate::internal_state::HTTPStage;
                if !matches!(
                    client.state.request_stage,
                    HTTPStage::Pending | HTTPStage::Opened
                ) {
                    return Continue(());
                }
                if client.wants_server_identity_check() {
                    // SAFETY: the native handle on a TLS socket is `*mut SSL`,
                    // live and non-null after the handshake completes.
                    let ssl = unsafe {
                        &mut *socket
                            .get_native_handle()
                            .expect("TLS socket has native handle after handshake")
                            .cast::<bun_boringssl_sys::SSL>()
                    };
                    client.check_server_identity::<SSL>(socket, ssl, true)?;
                    if client.flags.reject_unauthorized {
                        // Peer chain + hostname verified: let the session sink
                        // flush its pending TLS 1.2 ticket (parked before this
                        // dispatch) and cache later TLS 1.3 tickets directly.
                        if let Some(raw) = socket.socket.get() {
                            crate::session_cache::arm(raw);
                        }
                    }
                }

                return client.first_call::<SSL>(socket);
            } else {
                // if we are here is because server rejected us, and the error_no is the cause of this
                // if we set reject_unauthorized == false this means the server requires custom CA aka NODE_EXTRA_CA_CERTS
                return client.close_and_fail::<SSL>(
                    crate::handshake_failure(handshake_error.error_no),
                    socket,
                );
            }
        });
        let Some(active) = active else { return };

        // uSockets reports a fatal alert on an established session as a failed handshake. A
        // success is a finished renegotiation, which RFC 9113 §9.2.1 makes a connection error.
        if let Some(session) = active.session() {
            HTTPContext::<SSL>::mark_socket_as_dead(socket);
            session.on_close(if handshake_success {
                crate::Error::HTTP2ProtocolError
            } else {
                crate::handshake_failure(handshake_error.error_no)
            });
        }

        if socket.is_closed() {
            HTTPContext::<SSL>::mark_socket_as_dead(socket);
            return;
        }

        if handshake_success {
            if let Some(pooled) = active.pooled_mut() {
                // Allow pooled sockets to be reused if the handshake was successful.
                socket.set_timeout(pooled.idle_timeout_seconds);
                return;
            }
        }

        HTTPContext::<SSL>::terminate_socket(socket);
    }

    fn on_close(socket: HTTPSocket<SSL>, code: c_int) {
        // Past the `CloseCode`s, it is the error that the socket reported.
        let end = if code > uws::CloseCode::FastShutdown as c_int {
            TransportEnd::Failed
        } else {
            TransportEnd::Clean
        };
        let tagged = HTTPContext::<SSL>::enter_client(socket, |c| c.on_close(end));
        let Some(tagged) = tagged else { return };
        HTTPContext::<SSL>::mark_socket_as_dead(socket);

        if let Some(session) = tagged.session() {
            return session.on_close(crate::Error::ConnectionClosed);
        }
    }

    unsafe fn add_memory_back_to_pool(pooled_ptr: *mut PooledSocket<SSL>) {
        // SAFETY: caller guarantees `pooled_ptr` points at a live HiveArray slot.
        let (owner, transport) = unsafe { ((*pooled_ptr).owner, (*pooled_ptr).transport) };
        // SAFETY: owner is the HiveArray backing this slot; address-stable
        // (static or Box-allocated) and outlives any pooled entry.
        let ok = unsafe {
            match transport {
                Transport::Tcp => (*owner)
                    .pending_sockets
                    .get()
                    .is_some_and(|p| p.put(pooled_ptr)),
                Transport::Unix => (*owner)
                    .pending_unix_sockets
                    .get()
                    .is_some_and(|p| p.put(pooled_ptr)),
            }
        };
        debug_assert!(ok);
    }

    fn on_data(socket: HTTPSocket<SSL>, buf: &[u8]) {
        let tagged =
            HTTPContext::<SSL>::enter_client(socket, |client| client.on_data::<SSL>(buf, socket));
        let Some(tagged) = tagged else { return };
        if let Some(session) = tagged.session() {
            return session.on_data(buf);
        } else if let Some(pooled) = tagged.pooled_mut() {
            // If this pooled socket carries a CONNECT tunnel, any
            // idle data is inner-TLS traffic (close_notify, alert,
            // pipelined bytes) that we can't process without the
            // SSLWrapper. We'd hand back a tunnel whose inner state
            // diverged from ours. Evict it.
            if pooled.proxy_tunnel.is_some() {
                bun_core::scoped_log!(HTTPContext, "Data on idle pooled tunnel — evicting");
                HTTPContext::<SSL>::terminate_socket(socket);
                return;
            }

            if let Some(session) = pooled.h2_session.as_ref().map(h2_session_mut) {
                session.on_idle_data(buf);
                if !session.can_pool() {
                    HTTPContext::<SSL>::terminate_socket(socket);
                }
                return;
            }

            // trailing zero is fine to ignore
            if buf == http::END_OF_CHUNKED_HTTP1_1_ENCODING_RESPONSE_BODY {
                return;
            }

            bun_core::scoped_log!(HTTPContext, "Unexpected data on socket");
            HTTPContext::<SSL>::terminate_socket(socket);

            return;
        }
        bun_core::scoped_log!(HTTPContext, "Unexpected data on unknown socket");
        HTTPContext::<SSL>::terminate_socket(socket);
    }

    fn on_writable(socket: HTTPSocket<SSL>) {
        let tagged = HTTPContext::<SSL>::enter_client(socket, |client| {
            client.on_writable::<false, SSL>(socket, None)
        });
        let Some(tagged) = tagged else { return };
        if let Some(session) = tagged.session() {
            return session.on_writable();
        } else if tagged.is::<PooledSocket<SSL>>() {
            // it's a keep-alive socket
        } else {
            // don't know what this is, let's close it
            bun_core::scoped_log!(HTTPContext, "Unexpected writable on socket");
            HTTPContext::<SSL>::terminate_socket(socket);
        }
    }

    fn on_timeout(socket: HTTPSocket<SSL>) {
        let tagged =
            HTTPContext::<SSL>::enter_client(socket, |client| client.on_timeout::<SSL>(socket));
        let Some(tagged) = tagged else { return };
        if let Some(session) = tagged.session() {
            if session.outlives_timeout() {
                return;
            }
            HTTPContext::<SSL>::mark_socket_as_dead(socket);
            session.on_timeout();
        }
        // An idle keep-alive socket is healthy, so close it with a FIN, not a reset.
        if tagged.is::<PooledSocket<SSL>>() {
            if !SSL {
                return HTTPContext::<SSL>::close_socket(socket);
            }
            // After a close_notify alone the server sends the first FIN, which leaves it the TIME_WAIT.
            HTTPContext::<SSL>::mark_socket_as_dead(socket);
            return socket.close_lingering();
        }

        HTTPContext::<SSL>::terminate_socket(socket);
    }

    fn on_connect_error(socket: HTTPSocket<SSL>, errno: c_int) {
        // Read before the socket is marked dead: uSockets keeps the
        // connecting socket alive for the whole dispatch.
        let dns_error = socket.dns_error();
        HTTPContext::<SSL>::enter_client(socket, |c| c.on_connect_error(dns_error, errno));
        // us_connecting_socket_close is always called internally by uSockets
    }

    fn on_end(socket: HTTPSocket<SSL>) {
        // Four possible states:
        // 1. HTTP Keep-Alive socket: it must be removed from the pool
        // 2. HTTP Client socket: it might need to be retried
        // 3. HTTP/2 session: fail every stream on it
        // 4. Dead socket: it is already marked as dead
        //
        // An idle (pooled keep-alive) socket's FIN is answered with a graceful
        // close so well-behaved servers don't observe ECONNRESET for
        // connections we were simply done with, and so is a FIN that
        // terminates an EOF-delimited response (the request was fully sent;
        // this FIN *is* the end of the response). A FIN that cuts the request
        // short while its body is still being sent is answered with a reset
        // instead: a graceful close would queue our FIN behind the
        // not-yet-delivered body bytes (a server that rejects an upload early
        // stops reading them), so the peer would never observe the connection
        // closing and it would leak.
        let tagged = HTTPContext::<SSL>::enter_client(socket, |client| {
            if client.has_unsent_request_body() {
                socket.close(uws::CloseKind::Failure);
            } else {
                socket.close(uws::CloseKind::Normal);
            }
            client.on_close(TransportEnd::Clean)
        });
        let Some(tagged) = tagged else { return };
        HTTPContext::<SSL>::mark_tagged_socket_as_dead(socket, tagged);
        if let Some(session) = tagged.session() {
            // An HTTP/2 session's streams may still be uploading; the same
            // undeliverable-bytes reasoning applies, and this matches the
            // pre-existing behaviour for this branch.
            socket.close(uws::CloseKind::Failure);
            session.on_close(crate::Error::ConnectionClosed);
            return;
        }
        socket.close(uws::CloseKind::Normal);
    }
}

struct DeadSocket;

#[inline]
fn dead_socket<const SSL: bool>() -> ActiveSocket<SSL> {
    ActiveSocket::init(core::ptr::null::<DeadSocket>())
}
