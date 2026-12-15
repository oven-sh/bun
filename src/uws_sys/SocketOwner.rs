//! Where a socket is stored, and the ref-counted object that its events go to.

use core::cell::Cell;
use core::ffi::{CStr, c_int};
use core::marker::PhantomData;
use core::mem::ManuallyDrop;
use core::ptr;

use bun_ptr::{AnyRefCounted, OptionCellExt as _, RefPtr, RefPtrCellExt as _};

use crate::socket_group::{EXT_SIZE, VTable};
use crate::us_socket::c;
use crate::vtable::{self, Handler, SocketWithExt};
use crate::{
    AnySocket, CloseCode, ConnectTarget, ConnectingSocket, InitializedGroup, SocketHandler,
    SocketKind, SslCtx, TlsRole, us_bun_verify_error_t, us_socket_t,
};

/// Lends the socket that it stores for no longer than it is borrowed.
#[derive(Default)]
pub struct HandleCell<H>(Cell<H>);
pub type SocketCell<const SSL: bool> = HandleCell<SocketHandler<'static, SSL>>;
pub type AnySocketCell = HandleCell<AnySocket<'static>>;

impl<H: Default> HandleCell<H> {
    /// SAFETY: the socket is replaced or detached, or the cell drops, before the socket is freed. A
    /// connecting one is replaced or detached by the event that settles it, before the cell is
    /// read. The cell does not become a [`SocketOwner::socket`].
    pub unsafe fn new<const SSL: bool>(socket: SocketHandler<'_, SSL>) -> Self
    where
        H: From<SocketHandler<'static, SSL>>,
    {
        // SAFETY: fn contract; `get` shortens the lifetime again.
        let socket: SocketHandler<'static, SSL> = unsafe { core::mem::transmute(socket) };
        Self(Cell::new(socket.into()))
    }

    pub fn set(&self, other: Self) {
        self.0.set(other.0.into_inner());
    }

    pub fn detach(&self) {
        self.0.set(H::default());
    }
}

impl<const SSL: bool> SocketCell<SSL> {
    pub fn get(&self) -> SocketHandler<'_, SSL> {
        self.0.get()
    }
}

impl AnySocketCell {
    pub fn get(&self) -> AnySocket<'_> {
        self.0.get()
    }
}

mod sealed {
    use super::{AnySocket, SocketHandler};
    pub trait Handle<const SSL: bool>:
        Copy + Default + From<SocketHandler<'static, SSL>> + TryInto<SocketHandler<'static, SSL>>
    {
    }
    impl<const SSL: bool> Handle<SSL> for SocketHandler<'static, SSL> {}
    impl<const SSL: bool> Handle<SSL> for AnySocket<'static> {}
}

/// The ext of its socket holds a ref on it. The last event takes the ref and detaches `socket` first.
///
/// SAFETY: `KIND` is the one named after `Self`. `socket` returns one field, whatever `SSL` is. A `dispatch_*`
/// runs no script, closes nothing and adopts nothing before its last use of `s`, `s.owner()` or `self`.
/// `dispatch_open` attaches `s`.
pub unsafe trait SocketOwner<const SSL: bool>: AnyRefCounted + 'static {
    const KIND: SocketKind;
    const HAS_ON_END: bool = true;
    const HAS_ON_TIMEOUT: bool = true;

    type Handle: sealed::Handle<SSL>;
    fn socket(&self) -> &HandleCell<Self::Handle>;

    fn on_open(self: RefPtr<Self>, _s: SocketHandler<'_, SSL>) {}
    fn on_data(self: RefPtr<Self>, _s: SocketHandler<'_, SSL>, _data: &[u8]) {}
    fn on_writable(self: RefPtr<Self>, _s: SocketHandler<'_, SSL>) {}
    fn on_handshake(
        self: RefPtr<Self>,
        _s: SocketHandler<'_, SSL>,
        _ok: i32,
        _: us_bun_verify_error_t,
    ) {
    }
    fn on_end(self: RefPtr<Self>, _s: SocketHandler<'_, SSL>) {}
    /// No socket: it can be one of the candidates of a connecting socket.
    fn on_timeout(self: RefPtr<Self>) {}
    fn on_close(self: RefPtr<Self>, s: SocketHandler<'_, SSL>, code: i32);
    fn on_connect_error(self: RefPtr<Self>, _s: SocketHandler<'_, SSL>, _code: i32) {}

    // Overridden by an owner that does not take a ref first.
    fn dispatch_open(self: &RefPtr<Self>, s: SocketWithOwner<'_, Self, SSL>) {
        s.attach();
        self.clone().on_open(s.socket);
    }
    fn dispatch_data(s: SocketWithOwner<'_, Self, SSL>, data: &[u8]) {
        let Some(this) = s.owner.cloned() else { return };
        this.on_data(s.socket, data);
    }
    fn dispatch_writable(s: SocketWithOwner<'_, Self, SSL>) {
        let Some(this) = s.owner.cloned() else { return };
        this.on_writable(s.socket);
    }
    fn dispatch_handshake(s: SocketWithOwner<'_, Self, SSL>, ok: i32, err: us_bun_verify_error_t) {
        let Some(this) = s.owner.cloned() else { return };
        this.on_handshake(s.socket, ok, err);
    }

    /// The socket cannot stay open: the candidates of a connecting socket hold copies of the ref.
    fn close_without_event(&self, before_close: impl FnOnce()) -> Option<RefPtr<Self>> {
        let s = SocketWithOwner::of(self)?;
        let owner = s.owner.take();
        before_close();
        s.socket.close(CloseCode::Failure);
        owner
    }
}

/// Whether the ext of such a socket can change its type, which no reference to it may outlast.
const fn can_be_adopted(kind: SocketKind) -> bool {
    use SocketKind::*;
    matches!(
        kind,
        BunSocketTcp | BunSocketTls | Postgres | Mysql | WsClientUpgrade | WsClientUpgradeTls
    )
}

/// The ref that a socket holds on its owner, which is detached from the socket when it is given up.
#[repr(transparent)]
pub struct SocketOwnerRef<O: SocketOwner<SSL>, const SSL: bool>(Cell<Option<RefPtr<O>>>);

impl<O: SocketOwner<SSL>, const SSL: bool> SocketOwnerRef<O, SSL> {
    pub fn new(owner: Option<RefPtr<O>>) -> Self {
        Self(Cell::new(owner))
    }

    pub fn set(&self, owner: Option<RefPtr<O>>) {
        drop(Self::new(self.0.replace(owner)));
    }

    pub fn is_none(&self) -> bool {
        self.0.is_none()
    }

    pub fn cloned(&self) -> Option<RefPtr<O>> {
        self.0.cloned()
    }

    pub fn take(&self) -> Option<RefPtr<O>> {
        let owner = self.0.take()?;
        owner.socket().detach();
        Some(owner)
    }

    /// Lends the ref without counting.
    ///
    /// SAFETY: `f` cannot close the socket or take the ref before its last use of what it is lent.
    pub unsafe fn with_owner<R>(&self, f: impl FnOnce(&RefPtr<O>) -> R) -> Option<R> {
        // SAFETY: a copy that does not drop, under the fn contract.
        let copy = ManuallyDrop::new(unsafe { self.0.as_ptr().read() });
        copy.as_ref().map(f)
    }
}

impl<O: SocketOwner<SSL>, const SSL: bool> Drop for SocketOwnerRef<O, SSL> {
    fn drop(&mut self) {
        if let Some(owner) = self.0.get_mut() {
            owner.socket().detach();
        }
    }
}

pub struct SocketWithOwner<'a, O: SocketOwner<SSL>, const SSL: bool> {
    owner: &'a SocketOwnerRef<O, SSL>,
    socket: SocketHandler<'a, SSL>,
}

impl<'a, O: SocketOwner<SSL>, const SSL: bool> SocketWithOwner<'a, O, SSL> {
    /// SAFETY: whoever `owner` holds is detached before `socket` is freed. A uSockets `socket` is not closed.
    pub unsafe fn new(owner: &'a SocketOwnerRef<O, SSL>, socket: SocketHandler<'a, SSL>) -> Self {
        Self { owner, socket }
    }

    fn from_event(s: &'a SocketWithExt<SocketOwnerRef<O, SSL>>) -> Self {
        let (owner, socket) = (s.ext(), SocketHandler::from(s));
        Self { owner, socket }
    }

    /// With the uSockets socket that `owner` is attached to.
    fn of(owner: &'a O) -> Option<Self> {
        let socket: SocketHandler<'a, SSL> = owner.socket().0.get().try_into().ok()?;
        // A uWS app can have adopted it since.
        if socket.socket.get().is_some_and(|s| s.kind() != O::KIND) {
            return None;
        }
        // SAFETY: only this module gives a socket this kind, and it writes the ext in the same call.
        let owner = unsafe { &*socket.ext()? };
        Some(Self { owner, socket })
    }

    pub fn socket(&self) -> SocketHandler<'a, SSL> {
        self.socket
    }

    pub fn owner(&self) -> &'a SocketOwnerRef<O, SSL> {
        self.owner
    }

    /// Stores the socket in its owner.
    pub fn attach(&self) {
        // SAFETY: the ref is still held, so its `take`, which detaches, is yet to come.
        unsafe {
            (self.owner).with_owner(|owner| owner.socket().set(HandleCell::new(self.socket)))
        };
    }
}

/// The one way to give an owner to a socket whose ext holds no ref.
#[repr(transparent)]
pub struct UnownedSocket<'a>(&'a us_socket_t);

impl<'a> UnownedSocket<'a> {
    /// `None` leaves a socket that is still connecting as it is.
    #[must_use]
    pub fn take_from<O: SocketOwner<SSL>, const SSL: bool>(
        owner: &'a O,
    ) -> Option<(Self, RefPtr<O>)> {
        use SocketKind::{WsClientUpgrade, WsClientUpgradeTls};
        const { assert!(matches!(O::KIND, WsClientUpgrade | WsClientUpgradeTls)) };
        let s = SocketWithOwner::of(owner)?;
        Some((Self(s.socket.socket.get()?), s.owner.take()?))
    }

    /// See `us_socket_remove_tls`. Returns the ref that the TLS socket held on `owner`.
    pub fn remove_tls_for<O: SocketOwner<true>, T: SocketOwner<false>>(
        owner: &'a O,
        new_owner: RefPtr<T>,
    ) -> Option<RefPtr<O>> {
        const { assert!(can_be_adopted(O::KIND)) };
        let secure = SocketWithOwner::of(owner)?;
        let s = secure.socket.socket.get()?;
        // SAFETY: the socket stays in place and nothing is dispatched; `set_owner` follows.
        if unsafe { c::us_socket_remove_tls(s, T::KIND as u8) } == 0 {
            return None;
        }
        let previous = secure.owner.take()?;
        Self(s).set_owner(new_owner);
        Some(previous)
    }

    pub fn socket(&self) -> &'a us_socket_t {
        self.0
    }

    /// The socket is not closed and of kind `O::KIND`.
    fn set_owner<O: SocketOwner<SSL>, const SSL: bool>(self, owner: RefPtr<O>) {
        let ext = self.0.ext_ptr::<SocketOwnerRef<O, SSL>>();
        // SAFETY: the type's invariant; every caller has just set the kind.
        let owner = unsafe {
            ext.write(SocketOwnerRef::new(Some(owner)));
            &*ext
        };
        let socket = SocketHandler::from(self.0);
        SocketWithOwner { owner, socket }.attach();
    }
}

impl us_socket_t {
    /// SAFETY: `self` has just been accepted by a listen socket of [`InitializedGroup::listen`]: it is open, and
    /// its ext holds nothing yet.
    pub unsafe fn set_owner<O: SocketOwner<SSL>, const SSL: bool>(&self, owner: RefPtr<O>) {
        // SAFETY: fn contract; the ext is written next.
        unsafe { c::us_socket_set_kind(self, O::KIND as u8) };
        UnownedSocket(self).set_owner(owner);
    }
}

impl InitializedGroup<'_> {
    pub fn connect<O: SocketOwner<SSL>, const SSL: bool>(
        self,
        ssl_ctx: Option<&SslCtx>,
        target: ConnectTarget<'_>,
        options: c_int,
        owner: RefPtr<O>,
    ) -> Result<(), RefPtr<O>> {
        let cell = ptr::from_ref(owner.socket());
        // SAFETY: a `RefPtr` has the layout of a `SocketOwnerRef` that holds it, which keeps `cell` alive. The open
        // event replaces a connecting socket.
        unsafe {
            let s = self.connect_with_ext::<_, SSL>(O::KIND, ssl_ctx, target, options, owner)?;
            (*cell).set(HandleCell::new(s));
        }
        Ok(())
    }

    /// False if the socket is closed or shut down.
    pub fn adopt<O: SocketOwner<SSL>, const SSL: bool>(
        self,
        s: UnownedSocket<'_>,
        owner: RefPtr<O>,
    ) -> bool {
        // SAFETY: the socket stays in place and nothing is dispatched; `set_owner` follows.
        let adopted = unsafe { c::us_socket_adopt(s.0, self, O::KIND as u8, EXT_SIZE, EXT_SIZE) };
        if !adopted.is_null() {
            s.set_owner(owner);
        }
        !adopted.is_null()
    }

    /// For a client that keeps its socket. Does not start the handshake.
    pub fn adopt_tls<O: SocketOwner<false> + SocketOwner<true>>(
        self,
        owner: &O,
        ssl_ctx: &SslCtx,
        sni: Option<&CStr>,
    ) -> Option<()> {
        const { assert!(can_be_adopted(<O as SocketOwner<false>>::KIND)) };
        let plain = SocketOwner::<false>::socket(owner).0.get();
        let plain: SocketHandler<false> = plain.try_into().ok()?;
        let s = plain.socket.get()?;
        let kind = <O as SocketOwner<true>>::KIND as u8;
        let sni = sni.map_or(ptr::null(), CStr::as_ptr);
        let (is_client, request_cert, reject_unauthorized) = (1, 0, 0);
        // SAFETY: the socket stays in place and nothing is dispatched. The ext keeps its ref, whose `take` detaches this cell.
        unsafe {
            c::us_socket_adopt_tls(
                s,
                self,
                kind,
                ssl_ctx,
                sni,
                is_client,
                request_cert,
                reject_unauthorized,
                EXT_SIZE,
                EXT_SIZE,
            )
            .as_ref()?;
            SocketOwner::<true>::socket(owner).set(HandleCell::new(SocketHandler::<true>::from(s)));
        }
        Some(())
    }

    /// Does not start the handshake. Returns the ref that the plain socket held on `owner`.
    pub fn adopt_tls_for<O: SocketOwner<false>, T: SocketOwner<true>>(
        self,
        owner: &O,
        new_owner: RefPtr<T>,
        ssl_ctx: &SslCtx,
        sni: Option<&CStr>,
        role: TlsRole,
        request_cert: bool,
        reject_unauthorized: bool,
    ) -> Option<RefPtr<O>> {
        const { assert!(can_be_adopted(O::KIND)) };
        let plain = SocketWithOwner::of(owner)?;
        let s = plain.socket.socket.get()?;
        // SAFETY: the socket stays in place and nothing is dispatched; `set_owner` follows.
        unsafe {
            c::us_socket_adopt_tls(
                s,
                self,
                T::KIND as u8,
                ssl_ctx,
                sni.map_or(ptr::null(), CStr::as_ptr),
                (role == TlsRole::Client) as i32,
                request_cert as i32,
                reject_unauthorized as i32,
                EXT_SIZE,
                EXT_SIZE,
            )
            .as_ref()?
        };
        let previous = plain.owner.take()?;
        UnownedSocket(s).set_owner(new_owner);
        Some(previous)
    }
}

pub fn register_vtable<O: SocketOwner<SSL>, const SSL: bool>(
    by_kind: &mut [Option<&'static VTable>],
) {
    by_kind[O::KIND as usize] = Some(vtable::make::<RefPtrHandler<O, SSL>>());
}

struct RefPtrHandler<O, const SSL: bool>(PhantomData<O>);

impl<O: SocketOwner<SSL>, const SSL: bool> Handler for RefPtrHandler<O, SSL> {
    type Ext = SocketOwnerRef<O, SSL>;

    const HAS_ON_OPEN: bool = true;
    const HAS_ON_DATA: bool = true;
    const HAS_ON_WRITABLE: bool = true;
    const HAS_ON_CLOSE: bool = true;
    const HAS_ON_TIMEOUT: bool = O::HAS_ON_TIMEOUT;
    const HAS_ON_END: bool = O::HAS_ON_END;
    const HAS_ON_CONNECT_ERROR: bool = true;
    const HAS_ON_CONNECTING_ERROR: bool = true;
    const HAS_ON_HANDSHAKE: bool = SSL;

    fn on_open(s: &SocketWithExt<Self::Ext>) {
        let s = SocketWithOwner::from_event(s);
        // SAFETY: the contract of `SocketOwner`.
        unsafe { s.owner.with_owner(|this| this.dispatch_open(s)) };
    }
    fn on_data(s: &SocketWithExt<Self::Ext>, data: &[u8]) {
        O::dispatch_data(SocketWithOwner::from_event(s), data);
    }
    fn on_writable(s: &SocketWithExt<Self::Ext>) {
        O::dispatch_writable(SocketWithOwner::from_event(s));
    }
    fn on_handshake(s: &SocketWithExt<Self::Ext>, ok: bool, err: us_bun_verify_error_t) {
        O::dispatch_handshake(SocketWithOwner::from_event(s), ok as i32, err);
    }
    fn on_timeout(s: &SocketWithExt<Self::Ext>) {
        let Some(this) = s.ext().cloned() else { return };
        this.on_timeout();
    }
    fn on_end(s: &SocketWithExt<Self::Ext>) {
        let Some(this) = s.ext().cloned() else { return };
        this.on_end(SocketHandler::from(s));
    }
    fn on_close(s: &SocketWithExt<Self::Ext>, code: i32) {
        let Some(this) = s.ext().take() else { return };
        this.on_close(SocketHandler::from(s), code);
    }
    fn on_connect_error(s: &SocketWithExt<Self::Ext>, code: i32) {
        let Some(this) = s.ext().take() else { return };
        this.on_connect_error(SocketHandler::from(s), code);
    }
    fn on_connecting_error(c: &SocketWithExt<Self::Ext, ConnectingSocket>, code: i32) {
        let Some(this) = c.ext().take() else { return };
        this.on_connect_error(SocketHandler::from_connecting(c), code);
    }
}
