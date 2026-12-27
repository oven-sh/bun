//! UpgradedDuplex provides TLS/SSL encryption for Node.js-style duplex streams.
//!
//! This is used when you need to add TLS encryption to streams that are not traditional
//! network sockets. In Node.js, you can have duplex streams that represent arbitrary
//! read/write channels - these could be in-memory streams, custom transport protocols,
//! or any other bidirectional data flow that implements the duplex stream interface.
//!
//! Since these duplex streams don't have native SSL support (they're not actual socket
//! file descriptors),
//!
//! The duplex stream manages the SSL handshake, certificate validation, encryption/decryption,
//! and queues its start and its free on Bun's event loop. It maintains
//! JavaScript callbacks for handling connection events and errors.

use core::cell::{Cell, OnceCell};
use core::ffi::c_void;
use core::sync::atomic::{AtomicUsize, Ordering};

use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::virtual_machine::{ErrorOrigin, VirtualMachine};
use bun_jsc::{GlobalRef, JSGlobalObject, JSValue, JsResult, host_fn};
use bun_ptr::{AliasableBox, OptionCellExt as _, RefPtr, VecCellExt as _};
use bun_uws::ssl_wrapper::{self, SSLWrapper};
use bun_uws::{
    SocketOwner as _, SocketOwnerRef, SocketWithOwner, TlsRole, Transport, us_bun_verify_error_t,
};

use super::TLSSocket;
use crate::dispatch::fold;
use crate::generated_bindgen::socket_body::js_TLSSocket;
use crate::generated_bindgen::upgraded_duplex::{self as listeners, DuplexChunk};

bun_output::declare_scope!(UpgradedDuplex, visible);

/// Live engines, read by `bun:internal-for-testing` leak tests.
pub(crate) static LIVE_COUNT: AtomicUsize = AtomicUsize::new(0);

#[derive(bun_ptr::CellRefCounted)]
#[ref_count(destroy_box = Self::queue_free)]
pub(crate) struct UpgradedDuplex {
    /// One ref for the open connection, one for the queued `start_tls` and one per entry point on the stack ([`Self::keep_alive`]). At zero the free is queued.
    ref_count: Cell<u32>,
    handle: bun_uws::TransportHandle,
    connection_ref: Cell<Option<RefPtr<Self>>>,
    /// The socket that hears this engine's events. `None` once it heard its close or its connect error.
    tls: SocketOwnerRef<TLSSocket, true>,
    /// Taken by `start_tls`.
    ctx: Cell<Option<bun_boringssl_sys::OwnedSslCtx>>,
    is_open: Cell<bool>,
    role: TlsRole,
    server_verify: ServerVerify,
    /// The peer's close_notify ends the read side only.
    half_open: bool,
    /// No uSockets group holds this socket, so the context that upgraded it closes it through this owner when it stops.
    abort_handle: bun_jsc::AbortHandleOf<Self>,
    /// That context.
    context: bun_jsc::ContextId,
    /// Set by `start_tls` and freed with `self`: a `handle_traffic` frame can be on the stack when the connection closes.
    wrapper: OnceCell<SSLWrapper>,
    /// The owning `JSTLSSocket` wrapper. Its `internalFields` root `origin` and
    /// the three listener thunks; the `JSValue` fields below are read-side
    /// shadows of those slots.
    pub js_wrapper: JSValue,
    pub origin: Cell<JSValue>, // any duplex
    // JSC_BORROW per LIFETIMES.tsv.
    pub global: GlobalRef,
    // JSC_BORROW per LIFETIMES.tsv.
    pub vm: &'static VirtualMachine,
    pub on_data_callback: Cell<JSValue>,
    pub on_end_callback: Cell<JSValue>,
    pub on_close_callback: Cell<JSValue>,
    /// Transport bytes that arrived before the TLS engine existed.
    ///
    /// `upgrade_duplex_to_tls` defers `start_tls` to an event-loop task (so
    /// `on_open` cannot re-enter JS before the caller holds the handle), but the
    /// JS caller attaches its `data` listener as soon as that function returns.
    /// When both ends of a `duplexPair()` are wrapped in-process, the peer's
    /// engine starts first and writes its ClientHello while this side's
    /// `wrapper` is still `None`. Dropping those bytes deadlocks the handshake
    /// forever, so stage them here and replay them from
    /// [`Self::drain_pending`] as soon as the engine is up.
    pub pending_data: Cell<Vec<u8>>,
    /// The transport closed before the TLS engine existed (same window as
    /// [`Self::pending_data`]). Consumed by the queued `start_tls`.
    pub pending_close: Cell<bool>,
    /// [`Self::shutdown`] arrived before the engine existed. [`Self::drain_pending`] replays it.
    pub pending_shutdown: Cell<bool>,
    /// `pause_stream` paused the wrapped stream and `resume_stream` has not run since.
    paused_origin: Cell<bool>,
    /// Data was written after the peer's close_notify, so a reader waits for ours.
    answered_after_end: Cell<bool>,
    /// Caches [`Self::origin_is_static_socket`].
    is_static_socket: Cell<Option<bool>>,
    /// It is one, and the kernel has not taken all of its last write.
    origin_is_full: Cell<bool>,
    /// The origin has unsent bytes, and calls the data listener with null once they are gone.
    waits_for_room: Cell<bool>,
}

/// A socket of the static tier has the backpressure of its descriptor: see transports.js in packages/bun-static.
const STATIC_WRITE: &str = "::bunStaticWrite::";

/// Server-side peer-certificate policy for a duplex TLS upgrade, resolved in
/// `UpgradeOptions::server_verify` and applied via `SSLWrapper::set_server_verify`.
/// Ignored for client upgrades.
#[derive(Clone, Copy)]
pub(crate) struct ServerVerify {
    /// `requestCert` — whether to send a CertificateRequest at all.
    pub request_cert: bool,
    /// `rejectUnauthorized` — only meaningful when `request_cert` is set.
    pub reject_unauthorized: bool,
}

/// Lazily create-and-cache a JS host-function callback in `shadow`, mirrored
/// into the owning `JSTLSSocket` wrapper's internal field (the GC
/// root). All three `get_js_handlers` slots follow the identical
/// `NewFunctionWithData(global, null, 0, fn, self)` → `ensureStillAlive` →
/// `setFunctionData(self)` → store pattern.
#[inline]
fn lazy_js_handler(
    shadow: &Cell<JSValue>,
    js_wrapper: JSValue,
    set_slot: fn(JSValue, &JSGlobalObject, JSValue),
    global: &JSGlobalObject,
    func: host_fn::JSHostFn,
    this_ptr: *mut c_void,
) -> JSValue {
    if !shadow.get().is_empty() {
        return shadow.get();
    }
    let callback = host_fn::new_function_with_data(global, None, 0, func, this_ptr);
    callback.ensure_still_alive();
    host_fn::set_function_data(callback, Some(this_ptr));
    set_slot(js_wrapper, global, callback);
    shadow.set(callback);
    callback
}

impl UpgradedDuplex {
    #[inline]
    fn wrapper_ref(&self) -> Option<&SSLWrapper> {
        self.wrapper.get()
    }

    /// Holds a ref on `self` until the returned guard drops.
    ///
    /// `self` must not be freed while a frame of this engine is on the
    /// stack. It frees itself from a task that it queues once the connection
    /// has closed and nothing holds it, and a VM that is being torn down releases
    /// that task at once. The close can come from the program, the peer or
    /// the engine. An entry point that dispatches to a handler, to the TLS
    /// engine or to the wrapped stream holds this guard, so the free waits
    /// until the entry point is done.
    fn keep_alive(&self) -> RefPtr<Self> {
        debug_assert!(
            self.ref_count.get() > 0,
            "UpgradedDuplex entered after its last ref was released"
        );
        // SAFETY: `self` is the live heap allocation.
        unsafe { RefPtr::init_ref(std::ptr::from_ref(self).cast_mut()) }
    }

    /// A handler or the wrapped stream runs JS, which can close the socket.
    #[inline]
    fn debug_assert_kept_alive(&self) {
        debug_assert!(
            self.ref_count.get() > u32::from(self.connection_ref.is_some()),
            "UpgradedDuplex dispatch with no keep_alive() on the stack"
        );
    }

    /// `self` as the socket handle its `TLSSocket` holds.
    fn socket(&self) -> bun_uws::SocketTLS<'_> {
        bun_uws::SocketTLS::from_transport(&self.handle)
    }

    fn socket_with_owner(&self) -> SocketWithOwner<'_, TLSSocket, true> {
        // SAFETY: `tls` drops with `self`.
        unsafe { SocketWithOwner::new(&self.tls, self.socket()) }
    }

    /// What to dispatch an event to. Every dispatch runs under an entry point's [`Self::keep_alive`].
    fn listener(&self) -> SocketWithOwner<'_, TLSSocket, true> {
        self.debug_assert_kept_alive();
        self.socket_with_owner()
    }
}

impl ssl_wrapper::Handler for &UpgradedDuplex {
    fn on_open(&mut self) {
        bun_output::scoped_log!(UpgradedDuplex, "onOpen");
        self.is_open.set(true);
        TLSSocket::on_transport_open(&self.listener());
    }

    fn on_data(&mut self, decoded_data: &[u8]) {
        bun_output::scoped_log!(UpgradedDuplex, "onData ({})", decoded_data.len());
        TLSSocket::dispatch_data(self.listener(), decoded_data);
    }

    fn on_handshake(&mut self, handshake_success: bool, ssl_error: us_bun_verify_error_t) {
        bun_output::scoped_log!(UpgradedDuplex, "onHandshake");
        TLSSocket::dispatch_handshake(self.listener(), handshake_success as i32, ssl_error);
        // Retry writes parked during the handshake, like openssl.cpp's `ssl_write_wants_read`.
        if handshake_success && !self.is_shutdown() {
            TLSSocket::dispatch_writable(self.listener());
        }
    }

    fn on_close(&mut self) {
        bun_output::scoped_log!(UpgradedDuplex, "onClose");
        self.finish_close();
    }

    fn on_end(&mut self) -> bool {
        if self.half_open
            && let Some(tls) = self.listener().owner().cloned()
        {
            fold(tls.on_end());
        }
        self.half_open
    }

    fn write(&mut self, encoded_data: &[u8]) -> usize {
        self.write_encrypted(encoded_data);
        encoded_data.len()
    }
}

impl UpgradedDuplex {
    fn finish_close(&self) {
        let _keep_alive = self.keep_alive();
        // Keep the wrapper (and so its visited `duplex*` slots) reachable
        // across `TLSSocket::on_close`, which downgrades the socket's own strong
        // self-reference and re-enters JS.
        let js_wrapper = self.js_wrapper;
        js_wrapper.ensure_still_alive();

        // Taken first: a throw from `duplex.end()` below must not reach the closed socket.
        if let Some(tls) = self.tls.take() {
            fold(tls.on_close(self.socket(), 0));
        }
        self.release_connection();
        // closes the underlying duplex
        self.call_write_or_end(None);
        // Left paused, a net.Socket transport never reads its peer's FIN and stays open.
        if self.paused_origin.get() {
            self.resume_stream();
        }

        // Early teardown (a task drops the struct later).
        self.teardown();
        js_wrapper.ensure_still_alive();
    }

    /// `origin[name]()`. A throw goes to `on_error`. False when the call did not complete.
    fn call_origin(&self, name: &str) -> bool {
        self.debug_assert_kept_alive();
        let duplex = self.origin.get();
        if duplex.is_empty() {
            return false;
        }
        let global = self.global;
        let result = match duplex.get(&global, name) {
            Ok(Some(method)) if method.is_callable() => method.call(&global, duplex, &[]),
            Ok(_) => return false,
            Err(err) => Err(err),
        };
        match result {
            Ok(_) => true,
            Err(err) => {
                self.on_error(global.take_error(err));
                false
            }
        }
    }

    /// `duplex.write(data)`, or `duplex.end()` without data.
    fn call_write_or_end(&self, data: Option<&[u8]>) {
        self.debug_assert_kept_alive();
        // No JS duplex to talk to: `teardown` ran, or the owning socket's finalizer abandoned it (`abandon_js_side`).
        let duplex = self.origin.get();
        if duplex.is_empty() {
            return;
        }
        let global = self.global;

        // Teardown-phase bytes (close_notify / the trailing end()) aimed at a
        // duplex whose write side already ended (TLS-inception teardown) only
        // surface a spurious EPIPE - drop them. Ordinary data writes skip the
        // probe so write-after-end still errors like node.
        let teardown = data.is_none() || self.is_shutdown();
        if teardown {
            // A teardown payload (close_notify) after the transport's readable
            // side ended has no reader behind it: node writes nothing there,
            // and a transport that forwards into an auto-ended net.Socket
            // throws writeAfterFIN (EPIPE). The trailing end() is not a write
            // and still goes through the writableEnded probe below, so a
            // half-open transport sees our FIN.
            if data.is_some() && !self.answered_after_end.get() {
                match Self::transport_got_eof(duplex, &global) {
                    Ok(false) => {}
                    Ok(true) => return,
                    Err(err) => {
                        self.on_error(global.take_error(err));
                        return;
                    }
                }
            }
            // Node ends no destroyed stream.
            for property in ["writableEnded", "destroyed"] {
                match duplex.get(&global, property) {
                    Ok(Some(done)) if done.to_boolean() => return,
                    Ok(_) => {}
                    // Best-effort probe: consume the exception and fall through.
                    Err(err) => drop(global.take_exception(err)),
                }
            }
        }

        let is_static_write = match self.origin_is_static_socket(duplex) {
            Ok(is_one) => is_one && data.is_some(),
            Err(err) => return self.on_error(global.take_error(err)),
        };
        let name = match data {
            Some(_) if is_static_write => STATIC_WRITE,
            Some(_) => "write",
            None => "end",
        };
        let write_or_end = match duplex.get(&global, name) {
            Ok(Some(f)) if f.is_callable() => f,
            Ok(_) => return,
            Err(err) => {
                self.on_error(global.take_error(err));
                return;
            }
        };

        if let Some(data) = data {
            let buffer = match bun_jsc::array_buffer::BinaryType::Buffer.to_js(data, &global) {
                Ok(b) => b,
                Err(err) => {
                    self.on_error(global.take_error(err));
                    return;
                }
            };
            buffer.ensure_still_alive();

            match write_or_end.call(&global, duplex, &[buffer]) {
                Ok(is_sent) => self
                    .origin_is_full
                    .set(is_static_write && is_sent == JSValue::FALSE),
                Err(err) => self.on_error(global.take_error(err)),
            }
        } else {
            if let Err(err) = write_or_end.call(&global, duplex, &[JSValue::NULL]) {
                self.on_error(global.take_error(err));
            }
        }
    }

    /// Not the 'end' event, which a paused transport holds back. No public property tells.
    fn transport_got_eof(duplex: JSValue, global: &JSGlobalObject) -> JsResult<bool> {
        let ended = match duplex.get(global, "_readableState")? {
            Some(state) if state.is_object() => state.get(global, "ended")?,
            _ => None,
        };
        Ok(ended.is_some_and(|ended| ended.to_boolean()))
    }

    fn write_encrypted(&self, encoded_data: &[u8]) {
        // Possible scenarios:
        // Scenario 1: will not write if vm is shutting down (we cannot do anything about it)
        // Scenario 2: will not write if a exception is thrown (will be handled by onError)
        // Scenario 3: will be queued in memory and will be flushed later
        // Scenario 4: no write/end function exists (will be handled by onError)
        self.call_write_or_end(Some(encoded_data));
    }

    fn origin_is_static_socket(&self, origin: JSValue) -> JsResult<bool> {
        if let Some(known) = self.is_static_socket.get() {
            return Ok(known);
        }
        let is_one = bun_jsc::event_loop::Bun__StaticTier__isRunning()
            && origin.is_static_tier_wrapper()
            && origin
                .get(&self.global, STATIC_WRITE)?
                .is_some_and(|write| write.is_callable());
        self.is_static_socket.set(Some(is_one));
        Ok(is_one)
    }

    fn ask_for_room(&self) {
        let origin = self.origin.get();
        if self.waits_for_room.get() || origin.is_empty() {
            return;
        }
        let global = self.global;
        let listeners = [self.on_data_callback.get(), self.on_end_callback.get()];
        let answer = match origin.get(&global, "::bunStaticWaitForRoom::") {
            Ok(Some(wait)) if wait.is_callable() => wait.call(&global, origin, &listeners),
            Ok(_) => return,
            Err(err) => Err(err),
        };
        match answer {
            Ok(waits) => self.waits_for_room.set(waits == JSValue::TRUE),
            Err(err) => self.on_error(global.take_error(err)),
        }
    }

    fn on_room(&self) {
        if !self.waits_for_room.replace(false) || self.is_shutdown() {
            return;
        }
        // A peer that reads on after its FIN waits for our close_notify.
        match Self::transport_got_eof(self.origin.get(), &self.global) {
            Ok(got_eof) => self.answered_after_end.update(|was| was || got_eof),
            Err(err) => return self.on_error(self.global.take_error(err)),
        }
        TLSSocket::dispatch_writable(self.listener());
    }

    fn on_internal_receive_data(&self, data: &[u8]) {
        if let Some(w) = self.wrapper_ref() {
            w.receive_data(&mut &*self, data);
            return;
        }
        // Engine not up yet - `start_tls` is still queued. Stage the bytes;
        // `drain_pending` feeds them in as soon as the engine is up.
        self.pending_data.extend_from_slice(data);
    }

    /// Replays the bytes that arrived before the engine existed. [`Self::start_tls`] calls it once the engine is up.
    fn drain_pending(&self) {
        let _keep_alive = self.keep_alive();
        // Nothing to replay, or the engine never came up (the socket died
        // before `start_tls`). Bail before taking so the bytes are not
        // destroyed by a drain that could not deliver them.
        if self.wrapper_ref().is_none() {
            return;
        }
        if self.pending_data.is_empty() {
            self.drain_pending_shutdown();
            return;
        }
        // Taking ownership is load-bearing: a re-entrant `teardown()` clears `pending_data`.
        let staged = self.pending_data.replace(Vec::new());
        if let Some(w) = self.wrapper_ref() {
            w.receive_data(&mut &*self, &staged);
        }
        self.drain_pending_shutdown();
    }

    /// After the staged input: a server answers a staged ClientHello before the end().
    fn drain_pending_shutdown(&self) {
        if self.pending_shutdown.replace(false) {
            self.shutdown();
        }
    }

    /// A throw from the wrapped stream, or bytes it delivered in a form TLS can't read.
    fn on_error(&self, err_value: JSValue) {
        if self.is_open.get() {
            if let Some(tls) = self.listener().owner().cloned() {
                fold(tls.handle_error(err_value));
                return;
            }
        } else if let Some(tls) = self.tls.take() {
            return self.fail_connect(tls);
        }
        // The socket has closed: uncaught, like what a transport method throws in node.
        let vm = self.vm;
        let _ = vm.uncaught_exception(vm.global(), err_value, ErrorOrigin::UncaughtException);
    }

    /// Reports ECONNREFUSED to a socket that never opened. The still-queued `start_tls` then finds no socket to open.
    fn fail_connect(&self, tls: RefPtr<TLSSocket>) {
        self.debug_assert_kept_alive();
        // Neuter the listener thunks while the wrapper is still strongly held.
        self.teardown();
        fold(tls.handle_connect_error(bun_sys::SystemErrno::ECONNREFUSED, 0));
    }

    /// The transport closed, or `start_tls` could not start it.
    fn release_connection(&self) {
        if let Some(_connection_ref) = self.connection_ref.take() {
            // Nothing is left for the owning context to close, and its hook would take a ref.
            self.abort_handle.leave();
        }
    }

    /// The last ref is usually an entry point's guard, which drops while that entry point's `&self` is live: a hop frees `this`.
    fn queue_free(this: AliasableBox<Self>) {
        let event_loop = this.vm.event_loop();
        event_loop.enqueue_task(bun_jsc::Task::new::<UpgradedDuplexFree>(this));
    }

    /// Deferred from [`Self::upgrade`], so that `on_open` can't re-enter JS before the caller holds the handle.
    pub(crate) fn start_tls(self: RefPtr<Self>) {
        // A pre-open error took the socket, and no engine exists whose close would release the connection's ref.
        if self.tls.is_none() {
            return self.release_connection();
        }
        // The transport closed while this hop was queued: an engine started now could never handshake.
        if self.pending_close.replace(false) {
            return self.finish_close();
        }
        let ctx = self.ctx.take().expect("start_tls ran twice");
        let w = self
            .wrapper
            .get_or_init(|| SSLWrapper::init_with_ctx(ctx, self.role));
        w.set_server_verify(
            self.server_verify.request_cert,
            self.server_verify.reject_unauthorized,
        );
        w.start(&mut &*self);
        self.drain_pending();
    }

    /// Makes `tls` a TLS socket over the JS stream `origin`. Returns the engine, which frees itself after the close.
    pub(crate) fn upgrade(
        global: &JSGlobalObject,
        context: &bun_jsc::ScriptExecutionContext,
        origin: JSValue,
        tls: RefPtr<TLSSocket>,
        js_wrapper: JSValue,
        ctx: bun_boringssl_sys::OwnedSslCtx,
        role: TlsRole,
        server_verify: ServerVerify,
        half_open: bool,
    ) -> RefPtr<Self> {
        js_TLSSocket::duplex_origin_set_cached(js_wrapper, global, origin);
        // No poll ref: the stream's events drive this engine, so like node's TLSWrap over a JS stream it doesn't hold the loop open.
        tls.mark_active();
        let this = bun_core::heap::into_raw(Box::new(UpgradedDuplex {
            ref_count: Cell::new(1),
            handle: Default::default(),
            connection_ref: Cell::new(None),
            tls: SocketOwnerRef::new(Some(tls)),
            ctx: Cell::new(Some(ctx)),
            is_open: Cell::new(false),
            role,
            server_verify,
            half_open,
            abort_handle: bun_jsc::AbortHandle::for_owner::<Self>(),
            context: context.id(),
            vm: global.bun_vm(),
            js_wrapper,
            origin: Cell::new(origin),
            global: GlobalRef::from(global),
            wrapper: OnceCell::new(),
            on_data_callback: Cell::new(JSValue::ZERO),
            on_end_callback: Cell::new(JSValue::ZERO),
            on_close_callback: Cell::new(JSValue::ZERO),
            pending_data: Cell::new(Vec::new()),
            pending_close: Cell::new(false),
            pending_shutdown: Cell::new(false),
            paused_origin: Cell::new(false),
            answered_after_end: Cell::new(false),
            is_static_socket: Cell::new(None),
            origin_is_full: Cell::new(false),
            waits_for_room: Cell::new(false),
        }));
        LIVE_COUNT.fetch_add(1, Ordering::Relaxed);
        // SAFETY: the ref it was made with.
        let engine = unsafe { RefPtr::from_raw(this) };
        engine.connection_ref.set(Some(engine.clone()));
        // SAFETY: `engine` is `this`.
        unsafe { engine.handle.set(this) };
        engine.socket_with_owner().attach();
        // SAFETY: fully initialised and heap-pinned; dropping the handle disarms it.
        unsafe { bun_jsc::AbortHandle::arm_owner(this, context) };
        let task = bun_jsc::Task::new::<Self>(engine.clone());
        engine.vm.event_loop().enqueue_task(task);
        engine
    }

    pub(crate) fn get_js_handlers(&self, global: &JSGlobalObject) -> JsResult<JSValue> {
        let array = JSValue::create_empty_array(global, 3)?;
        array.ensure_still_alive();

        let this_ptr = std::ptr::from_ref(self).cast_mut().cast::<c_void>();
        let js_wrapper = self.js_wrapper;
        array.put_index(
            global,
            0,
            lazy_js_handler(
                &self.on_data_callback,
                js_wrapper,
                js_TLSSocket::duplex_on_data_set_cached,
                global,
                listeners::Bun__UpgradedDuplex__onReceivedData,
                this_ptr,
            ),
        )?;
        array.put_index(
            global,
            1,
            lazy_js_handler(
                &self.on_end_callback,
                js_wrapper,
                js_TLSSocket::duplex_on_end_set_cached,
                global,
                listeners::Bun__UpgradedDuplex__onEnd,
                this_ptr,
            ),
        )?;
        array.put_index(
            global,
            2,
            lazy_js_handler(
                &self.on_close_callback,
                js_wrapper,
                js_TLSSocket::duplex_on_close_set_cached,
                global,
                listeners::Bun__UpgradedDuplex__onCloseJS,
                this_ptr,
            ),
        )?;

        Ok(array)
    }

    /// Runs when the connection closes or fails to open, and again in `Drop`. Idempotent.
    fn teardown(&self) {
        bun_output::scoped_log!(UpgradedDuplex, "deinit");
        if let Some(w) = self.wrapper_ref() {
            w.deinit();
        }

        // A late event of `origin` finds no function data instead of a freed `*mut Self`.
        self.origin.set(JSValue::ZERO);
        for cb in [
            &self.on_data_callback,
            &self.on_end_callback,
            &self.on_close_callback,
        ] {
            let value = cb.get();
            if !value.is_empty() {
                host_fn::set_function_data(value, None);
                cb.set(JSValue::ZERO);
            }
        }
        self.pending_data.set(Vec::new());
        self.pending_close.set(false);
        self.pending_shutdown.set(false);
    }
}

impl Transport for UpgradedDuplex {
    /// See `is_shutdown` for the not-yet-started case.
    fn is_closed(&self) -> bool {
        self.wrapper_ref().is_some_and(|w| w.is_closed())
    }

    /// `None` means `start_tls` has not run yet, not shut down.
    fn is_shutdown(&self) -> bool {
        self.wrapper_ref().is_some_and(|w| w.is_write_shutdown())
    }

    fn write(&self, data: &[u8]) -> (i32, i32) {
        bun_output::scoped_log!(UpgradedDuplex, "write (len: {})", data.len());
        let _keep_alive = self.keep_alive();
        let Some(w) = self.wrapper_ref() else {
            return (0, 0);
        };
        if w.flags.received_ssl_shutdown() {
            self.answered_after_end.set(true);
        }
        if self.waits_for_room.get() {
            return (0, 0);
        }
        let written = w.write_data(&mut &*self, data).unwrap_or(0);
        if written > 0 && self.origin_is_full.get() {
            self.ask_for_room();
        }
        (i32::try_from(written).expect("int cast"), 0)
    }

    fn raw_write(&self, encoded_data: &[u8]) -> i32 {
        let _keep_alive = self.keep_alive();
        self.write_encrypted(encoded_data);
        i32::try_from(encoded_data.len()).expect("int cast")
    }

    /// Half-close like `us_internal_ssl_shutdown`: close_notify (none mid-handshake), then end().
    fn shutdown(&self) {
        let _keep_alive = self.keep_alive();
        let Some(w) = self.wrapper_ref() else {
            self.pending_shutdown.set(true);
            return;
        };
        let _ = w.shutdown(&mut &*self, false);
        self.call_write_or_end(None);
    }

    fn close(&self) {
        let _keep_alive = self.keep_alive();
        let Some(w) = self.wrapper_ref() else {
            // `start_tls` is still queued: no SSL, and no close callback yet.
            self.pending_close.set(true);
            return;
        };
        let _ = w.shutdown(&mut &*self, true);
    }

    /// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/js_stream_socket.js#L117-L125
    fn pause_stream(&self) -> bool {
        let _keep_alive = self.keep_alive();
        // Like a connecting fd: `on_open` forgets the owner's pause, so nothing would resume this one.
        let paused = self.wrapper_ref().is_some() && self.call_origin("pause");
        self.paused_origin.set(self.paused_origin.get() || paused);
        paused
    }

    fn resume_stream(&self) -> bool {
        let _keep_alive = self.keep_alive();
        self.paused_origin.set(false);
        self.call_origin("resume")
    }

    fn shutdown_read(&self) {
        if let Some(w) = self.wrapper_ref() {
            w.shutdown_read();
        }
    }

    fn flush(&self) {
        let _keep_alive = self.keep_alive();
        if let Some(w) = self.wrapper_ref() {
            w.flush(&mut &*self);
        }
    }

    fn ssl(&self) -> Option<*mut bun_boringssl_sys::SSL> {
        Some(self.wrapper_ref()?.ssl()?.as_ptr())
    }

    /// The JS duplex may be dead too, so the SSL shutdown that follows writes no close_notify and ends nothing.
    fn abandon_js_side(&self) {
        self.origin.set(JSValue::ZERO);
    }

    fn write_runs_js(&self) -> bool {
        true
    }

    fn has_unsent_records(&self) -> bool {
        self.waits_for_room.get()
    }
}

impl Drop for UpgradedDuplex {
    fn drop(&mut self) {
        debug_assert_eq!(self.ref_count.get(), 0);
        LIVE_COUNT.fetch_sub(1, Ordering::Relaxed);
        self.teardown();
    }
}

// `close` may re-enter (`on_close`) and queue the free of `this`.
bun_jsc::impl_abort_handle_owner!(UpgradedDuplex, abort_handle, |this, _cause| {
    // SAFETY: trait contract: `this` is live (armed, so `Drop` has not run).
    unsafe { &*this }.close()
});

impl bun_event_loop::Taskable for UpgradedDuplex {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::UpgradedDuplex;
    type Payload = RefPtr<Self>;
    /// A `start_tls` that never ran made no engine, so no close detached the socket.
    fn release_unrun(engine: Self::Payload) {
        if let Some(tls) = engine.tls.take() {
            // Neuter the listener thunks while the wrapper is still strongly held.
            engine.teardown();
            // `Err` is left for the release dispatcher's fold.
            let _ = tls.on_close(engine.socket(), 0);
        }
        engine.release_connection();
    }
    /// The hop continues the script that upgraded the stream: once that context has stopped, `start_tls` must not run.
    fn context(engine: &Self::Payload) -> bun_event_loop::ContextId {
        engine.context
    }
}

/// [`UpgradedDuplex::queue_free`]'s task.
pub(crate) struct UpgradedDuplexFree;
impl bun_event_loop::Taskable for UpgradedDuplexFree {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::UpgradedDuplexFree;
    type Payload = AliasableBox<UpgradedDuplex>;
    fn release_unrun(_: Self::Payload) {}
    fn context(engine: &Self::Payload) -> bun_event_loop::ContextId {
        engine.context
    }
}

// SAFETY (all three listeners): the function data is the `*mut UpgradedDuplex`
// installed by `get_js_handlers`; `teardown` clears it before the storage is
// freed, so a non-null data pointer is live for the call.

pub(crate) fn on_received_data<'a>(
    cx: &mut JsScope<'a>,
    callee: JsLocal<'a>,
    data: DuplexChunk<'a>,
) {
    bun_output::scoped_log!(UpgradedDuplex, "onReceivedData");

    if let Some(self_ptr) = host_fn::get_function_data(callee.to_js()) {
        // SAFETY: see the note above.
        let this = unsafe { &*self_ptr.cast::<UpgradedDuplex>() };
        let _keep_alive = this.keep_alive();
        if !this.origin.get().is_empty() {
            match data {
                DuplexChunk::None => this.on_room(),
                // The bytes are copied before a handler of the socket runs.
                DuplexChunk::Bytes(buffer) => buffer.with_bytes(&cx.heap, |payload| {
                    this.on_internal_receive_data(payload);
                }),
                DuplexChunk::Other(_) => {
                    // node.js errors in this case with the same error, lets keep it consistent
                    let error_value = cx
                        .global()
                        .err(
                            bun_jsc::ErrorCode::STREAM_WRAP,
                            format_args!("Stream has StringDecoder set or is in objectMode"),
                        )
                        .to_js();
                    error_value.ensure_still_alive();
                    this.on_error(error_value);
                }
            }
        }
    }
}

pub(crate) fn on_end(_: &mut JsScope<'_>, callee: JsLocal<'_>) {
    bun_output::scoped_log!(UpgradedDuplex, "onEnd");

    if let Some(self_ptr) = host_fn::get_function_data(callee.to_js()) {
        // SAFETY: see the note above.
        let this = unsafe { &*self_ptr.cast::<UpgradedDuplex>() };
        let _keep_alive = this.keep_alive();

        // Like node's JSStreamSocket. Ahead of staged bytes too: no handshake can complete after it.
        if let Some(tls) = this.listener().owner().cloned() {
            fold(tls.on_end());
        }
    }
}

pub(crate) fn on_close_js(_: &mut JsScope<'_>, callee: JsLocal<'_>) {
    bun_output::scoped_log!(UpgradedDuplex, "onCloseJS");

    if let Some(self_ptr) = host_fn::get_function_data(callee.to_js()) {
        // SAFETY: see the note above.
        let this = unsafe { &*self_ptr.cast::<UpgradedDuplex>() };
        // flush pending data
        this.close();
    }
}
