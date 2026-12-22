//! Per-`SocketKind` handler adapters. Each one names the ext payload type and
//! forwards events into the existing `on_open`/`on_data`/… methods on that type,
//! re-wrapping the `us_socket_t` in the `NewSocketHandler` shim those
//! methods already expect.
//!
//! The other kinds have a `bun_uws::SocketOwner`, or their handler in `bun_http`.

use core::ffi::c_int;

use bun_uws::NewSocketHandler;
use bun_uws_sys::thunk::ExtSlot;
use bun_uws_sys::vtable::{Handler as VHandler, SocketWithExt};

use crate::api;
use crate::ipc as IPC;

use crate::dispatch::fold;

// ── Bun.connect / Bun.listen ────────────────────────────────────────────────
/// Listener accept path: the socket gets a `NewSocket`, and with it the kind that every later event goes to.
pub(crate) struct BunListener<const SSL: bool>;

impl<const SSL: bool> VHandler for BunListener<SSL> {
    type Ext = ();

    const HAS_ON_OPEN: bool = true;

    fn on_open(s: &SocketWithExt<()>) {
        let listener = s.group_owner::<api::Listener>();
        // SAFETY: `group_owner::<Listener>()` returns the back-pointer stashed by
        // `Listener::listen`, whose listen socket is accepting.
        let ns = api::Listener::on_create::<SSL>(unsafe { &*listener });
        // SAFETY: the first event of an accepted socket, and `on_create` closes nothing.
        unsafe { s.set_owner(ns.clone()) };
        NewSocketHandler::<SSL>::from(s).set_timeout(ns.timeout_seconds.get());
        fold(ns.on_open());
    }
}

// ── Bun.spawn IPC / process.send() ──────────────────────────────────────────
// Ext is `*IPC.SendQueue` for both child-side `process.send` and parent-side
// `Bun.spawn({ipc})`. The IPC handlers are free functions, not
// methods on SendQueue, so we adapt manually here.
pub(crate) struct SpawnIPC;

use IPC::IPCHandlers::PosixSocket as IpcH;
type IpcS<'a> = NewSocketHandler<'a, false>;

impl VHandler for SpawnIPC {
    type Ext = ExtSlot<IPC::SendQueue>;

    const HAS_ON_DATA: bool = true;
    const HAS_ON_FD: bool = true;
    const HAS_ON_WRITABLE: bool = true;
    const HAS_ON_CLOSE: bool = true;
    const HAS_ON_END: bool = true;

    fn on_data(s: &SocketWithExt<Self::Ext>, data: &[u8]) {
        IpcH::on_data(s.ext().owner_ref(), IpcS::from(s), data);
    }
    fn on_fd(s: &SocketWithExt<Self::Ext>, fd: c_int) {
        IpcH::on_fd(s.ext().owner_ref(), IpcS::from(s), fd);
    }
    fn on_writable(s: &SocketWithExt<Self::Ext>) {
        IpcH::on_writable(s.ext().owner_ref(), IpcS::from(s));
    }
    fn on_close(s: &SocketWithExt<Self::Ext>, code: i32) {
        IpcH::on_close(s.ext().owner_ref(), IpcS::from(s), code);
    }
    fn on_end(s: &SocketWithExt<Self::Ext>) {
        IpcH::on_end(s.ext().owner_ref(), IpcS::from(s));
    }
}
