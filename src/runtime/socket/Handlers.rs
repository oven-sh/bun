use core::cell::Cell;
use core::ptr::NonNull;
use std::rc::Rc;

use crate::generated_bindgen::socket_config::{
    SocketHandler, SocketHandlerBinaryType, SocketOptions, SocketOptionsTLS,
};
use bun_core::Utf8Bytes;
use bun_jsc::array_buffer::BinaryType;
use bun_jsc::event_loop::EventLoop;
use bun_jsc::virtual_machine::{ErrorOrigin, VirtualMachine};
use bun_jsc::{GlobalRef, JSGlobalObject, JSValue, JsResult, Strong};
use bun_sys::Fd;
use bun_uws as uws;

use super::Listener as SocketListener;
use super::SSLConfig;
use super::SocketMode;
use super::js_socket_handlers::{CALLBACK_COUNT, JSSocketHandlers};
use super::listener::ListenerType;
use super::ssl_config::ParsedTls;

// ─── local shims (upstream-crate gaps) ──────────────────────────────────────
unsafe extern "C" {
    safe fn AsyncContextFrame__withAsyncContextIfNeeded(
        global: &JSGlobalObject,
        callback: JSValue,
    ) -> JSValue;
}

bun_output::declare_scope!(Listener, visible);

/// Who registered a handler table. It decides what a throw from a handler does.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum HandlersOwner {
    /// `Bun.listen` or `Bun.connect`: `error` gets it, or it is printed and the socket goes on.
    Bun,
    /// `node:net`: the throw is an uncaught exception, as in node.
    NodeNet,
}

/// The callbacks and lifecycle bookkeeping shared by a listener and every
/// socket it accepts, or by one `Bun.connect` socket and its reconnects.
///
/// Held as `Rc<Handlers>` by each owner (the `Listener`, each `NewSocket`, and
/// each in-flight callback [`Scope`]), so a socket that closes while a callback
/// frame still holds it cannot free it out from under that frame.
pub(crate) struct Handlers {
    /// The cell holding every callback and the pending connect promise. Read
    /// via the named accessors ([`on_data`](Self::on_data), ...); `reload`
    /// rewrites it in place via [`apply_reload`](Self::apply_reload).
    ///
    /// See [`JSSocketHandlers`] for what keeps it alive; entry points that
    /// build a `Handlers` hold a [`root_cell`](Self::root_cell) handle until
    /// the first JS wrapper stores it.
    cell: JSSocketHandlers,

    pub(crate) binary_type: Cell<BinaryType>,

    pub(crate) vm: &'static VirtualMachine,
    pub(crate) global_object: GlobalRef,
    /// The context of the script that gave these handlers: a socket event is dispatched inside it.
    context: bun_jsc::ContextId,
    /// Live sockets plus in-flight callback [`Scope`]s. Drives the listener's
    /// idle release; ownership itself is the `Rc`.
    pub(crate) active_connections: Cell<u32>,
    pub(crate) mode: SocketMode,
    pub(crate) owner: Cell<HandlersOwner>,
    /// The listener that accepted these sockets, for `mode == Server`.
    ///
    /// Deliberately a nullable raw pointer and not a `BackRef`: a `BackRef`
    /// promises the pointee outlives the holder, and this one does not. Every
    /// accepted socket holds an `Rc<Handlers>` that routinely outlives the
    /// `Listener`, whose `Drop` clears this field: reads go through [`listener`] and handle `None`.
    ///
    /// [`listener`]: Self::listener
    listener: Cell<Option<NonNull<SocketListener>>>,
}

/// Output of [`Handlers::prepare_reload`]: everything `reload` needs, parsed
/// and validated before any `Handlers` is touched.
pub(crate) struct ReloadedHandlers {
    callbacks: [JSValue; CALLBACK_COUNT],
    pub(crate) binary_type: BinaryType,
}

fn binary_type_from_generated(binary_type: SocketHandlerBinaryType) -> BinaryType {
    match binary_type {
        SocketHandlerBinaryType::Arraybuffer => BinaryType::ArrayBuffer,
        SocketHandlerBinaryType::Buffer => BinaryType::Buffer,
        SocketHandlerBinaryType::Uint8array => BinaryType::Uint8Array,
    }
}

impl Handlers {
    /// The cell, to store in the listener / socket JS wrappers' visited
    /// `handlers` slot so the callbacks stay reachable from every object that
    /// can still invoke them.
    #[inline]
    pub(crate) fn cell(&self) -> JSValue {
        self.cell.to_js()
    }

    /// Roots the cell until the returned handle drops. Entry points that
    /// construct a `Handlers` hold one across the window between the cell's
    /// creation and the first JS wrapper that stores it — user JS (option
    /// getters, `SSLConfig` parsing) and JSC allocations run in that window.
    #[inline]
    #[must_use = "the cell is collectable as soon as this drops"]
    pub(crate) fn root_cell(&self, global: &JSGlobalObject) -> Strong {
        self.cell.root(global)
    }

    /// Keeps the cell alive for a frame that reads it after running JS: a `connect()` made there puts another cell in the wrapper's slot.
    #[inline]
    #[must_use = "the cell is collectable as soon as this drops"]
    pub(crate) fn keep_cell_alive(&self) -> bun_jsc::EnsureStillAlive {
        bun_jsc::EnsureStillAlive(self.cell())
    }

    /// Records the listener that accepted these sockets (server mode only), or
    /// clears it when that listener is dropped.
    pub(crate) fn set_listener(&self, listener: Option<NonNull<SocketListener>>) {
        debug_assert!(self.mode == SocketMode::Server || listener.is_none());
        self.listener.set(listener);
    }

    /// The accepting listener, or `None` for client-mode handlers and for a dropped listener.
    pub(crate) fn listener(&self) -> Option<&SocketListener> {
        // SAFETY: the `Listener` is the payload of its wrapper, and its `Drop` (run by the sweeper, not from dispatch) clears this.
        self.listener.get().map(|l| unsafe { &*l.as_ptr() })
    }

    pub(crate) fn on_open(&self) -> JSValue {
        self.cell.on_open()
    }
    pub(crate) fn on_close(&self) -> JSValue {
        self.cell.on_close()
    }
    pub(crate) fn on_data(&self) -> JSValue {
        self.cell.on_data()
    }
    pub(crate) fn on_writable(&self) -> JSValue {
        self.cell.on_writable()
    }
    pub(crate) fn on_timeout(&self) -> JSValue {
        self.cell.on_timeout()
    }
    pub(crate) fn on_connect_error(&self) -> JSValue {
        self.cell.on_connect_error()
    }
    pub(crate) fn on_end(&self) -> JSValue {
        self.cell.on_end()
    }
    pub(crate) fn on_error(&self) -> JSValue {
        self.cell.on_error()
    }
    pub(crate) fn on_handshake(&self) -> JSValue {
        self.cell.on_handshake()
    }
    pub(crate) fn on_session(&self) -> JSValue {
        self.cell.on_session()
    }
    pub(crate) fn on_keylog(&self) -> JSValue {
        self.cell.on_keylog()
    }
    pub(crate) fn on_server_name(&self) -> JSValue {
        self.cell.on_server_name()
    }
    pub(crate) fn on_alpn_callback(&self) -> JSValue {
        self.cell.on_alpn_callback()
    }
    pub(crate) fn on_psk_callback(&self) -> JSValue {
        self.cell.on_psk_callback()
    }
    pub(crate) fn on_write_complete(&self) -> JSValue {
        self.cell.on_write_complete()
    }
    pub(crate) fn on_tls_callback(&self) -> JSValue {
        self.cell.on_tls_callback()
    }

    /// The context of the script that gave these handlers.
    pub(crate) fn context(&self) -> bun_jsc::ContextId {
        self.context
    }

    /// Drops the `open` callback for every holder of this `Handlers` — a client
    /// socket does this after its first TLS handshake so renegotiations do not
    /// fire it again.
    pub(crate) fn clear_on_open(&self) {
        self.cell.clear_on_open(&self.global_object);
    }

    /// Wraps each provided callback with the current async context so it
    /// dispatches in the right `AsyncLocalStorage` state. Runs before the cell
    /// exists (create) or before any write to a live cell (reload).
    fn wrap_with_context(
        global_object: &JSGlobalObject,
        callbacks: &[JSValue; CALLBACK_COUNT],
    ) -> [JSValue; CALLBACK_COUNT] {
        callbacks.map(|value| {
            if value.is_empty() {
                JSValue::ZERO
            } else {
                AsyncContextFrame__withAsyncContextIfNeeded(global_object, value)
            }
        })
    }

    /// Stores the pending `Bun.connect` promise in the cell. Rooted by the cell
    /// like the callbacks, so settling it is the only release needed.
    pub(crate) fn set_promise(&self, global_object: &JSGlobalObject, promise: JSValue) {
        self.cell.set_promise(global_object, promise);
    }

    /// Takes the pending connect promise, detaching it from the cell.
    pub(crate) fn take_promise(&self) -> Option<JSValue> {
        self.cell.take_promise(&self.global_object)
    }

    pub(crate) fn mark_active(&self) {
        bun_output::scoped_log!(Listener, "markActive");
        self.active_connections
            .set(self.active_connections.get() + 1);
    }

    /// Bumps `active_connections`, enters the JS event-loop scope, and returns
    /// a [`Scope`] whose exit halves undo both. The scope borrows the `Rc`, so
    /// a socket that closes and drops its reference mid-callback cannot free
    /// the `Handlers` the callback is still reading from.
    #[inline]
    pub(crate) fn enter(self: &Rc<Self>) -> Scope<'_> {
        self.mark_active();
        let context = self.vm.enter_context(self.context);
        self.vm.event_loop().enter();
        Scope {
            handlers: self,
            _cell: self.keep_cell_alive(),
            _context: context,
        }
    }

    // corker: Corker = .{},

    pub(crate) fn resolve_promise(&self, value: JSValue) -> JsResult<()> {
        let Some(promise) = self.take_promise() else {
            return Ok(());
        };
        let Some(any_promise) = promise.as_any_promise() else {
            return Ok(());
        };
        any_promise.resolve(&self.global_object, value)?;
        Ok(())
    }

    pub(crate) fn reject_promise(&self, value: JSValue) -> JsResult<bool> {
        let Some(promise) = self.take_promise() else {
            return Ok(false);
        };
        let Some(any_promise) = promise.as_any_promise() else {
            return Ok(false);
        };
        any_promise.reject(&self.global_object, value)?;
        Ok(true)
    }

    /// Drops one `active_connections` reference. Returns true once none are
    /// left and this is not a listener's `Handlers` — the socket's cue to drop
    /// its own `Rc` so a later dispatch sees no handlers rather than a stale
    /// callback table. Freeing is the `Rc`'s job, not this function's.
    pub(crate) fn mark_inactive(&self) -> bool {
        bun_output::scoped_log!(Listener, "markInactive");
        let remaining = self.active_connections.get() - 1;
        self.active_connections.set(remaining);
        if remaining != 0 {
            return false;
        }
        if self.mode != SocketMode::Server {
            return true;
        }
        // Let the listener's JS wrapper be GC'd once the last connection is
        // closed and it's not listening anymore.
        if let Some(listener) = self.listener() {
            if matches!(listener.listener.get(), ListenerType::None) {
                listener.abort_handle.leave();
                listener.poll_ref.unref(bun_io::js_vm_ctx());
                listener.this_value.with_mut(|r| r.downgrade());
                listener
                    .strong_data
                    .with_mut(|s| s.clear_without_deallocation());
            }
        }
        false
    }

    /// Route an error a socket handler produced to the `error` handler, or —
    /// with none registered — to the VM's uncaught-exception path. The `error`
    /// handler is a top-level call of its own: what *it* throws is reported here
    /// and the socket handler goes on (it still has state to settle, and often a
    /// close to deliver). `Err` is only a termination pending from the preceding
    /// callback, which nothing may run over.
    pub(crate) fn call_error_handler(
        &self,
        this_value: JSValue,
        args: &[JSValue; 2],
    ) -> JsResult<()> {
        let global_object = self.global_object;
        if global_object.has_exception() {
            return Err(bun_jsc::JsError::Thrown);
        }
        let on_error = self.on_error();
        let keep_alive = self.owner.get() == HandlersOwner::Bun;
        let vm = global_object.bun_vm();

        if on_error.is_empty() {
            let _ = if keep_alive {
                vm.uncaught_exception_keep_alive(
                    &global_object,
                    args[1],
                    ErrorOrigin::UncaughtException,
                )
            } else {
                vm.uncaught_exception(&global_object, args[1], ErrorOrigin::UncaughtException)
            };
            return Ok(());
        }

        let run = if keep_alive {
            EventLoop::run_callback_keep_alive
        } else {
            EventLoop::run_callback
        };
        run(
            vm.event_loop(),
            bun_event_loop::ContextId::NONE,
            on_error,
            &global_object,
            this_value,
            args,
        );
        Ok(())
    }

    /// Routes what a handler threw, as [`HandlersOwner`] says.
    pub(crate) fn handler_threw(&self, this_value: JSValue, thrown: JSValue) -> JsResult<()> {
        let global = self.global_object;
        if self.owner.get() == HandlersOwner::Bun || global.has_exception() {
            return self.call_error_handler(this_value, &[this_value, thrown]);
        }
        let _ = global
            .bun_vm()
            .uncaught_exception(&global, thrown, ErrorOrigin::UncaughtException);
        Ok(())
    }

    /// Calls `callback(socket)` and routes what it throws to `handler_threw`.
    pub(crate) fn call_with_socket(&self, callback: JSValue, this_value: JSValue) -> JsResult<()> {
        let global = self.global_object;
        match callback.call(&global, this_value, &[this_value]) {
            Ok(_) => Ok(()),
            Err(err) => self.handler_threw(this_value, global.take_error(err)),
        }
    }

    /// Calls `writeComplete(socket, status)`. What it throws is an uncaught exception, as in Node.
    pub(crate) fn call_write_complete(&self, this_value: JSValue, status: core::ffi::c_int) {
        let callback = self.on_write_complete();
        if callback.is_empty() {
            return;
        }
        let global = self.global_object;
        global.bun_vm().event_loop().run_callback(
            self.context,
            callback,
            &global,
            this_value,
            &[this_value, JSValue::js_number_from_int32(status)],
        );
    }

    pub(crate) fn from_js(
        global_object: &JSGlobalObject,
        opts: JSValue,
        mode: SocketMode,
    ) -> JsResult<Rc<Handlers>> {
        SocketHandler::from_js(global_object, opts, |generated| {
            Self::from_generated(global_object, &generated, mode)
        })
    }

    pub(crate) fn from_generated(
        global_object: &JSGlobalObject,
        generated: &SocketHandler<'_>,
        mode: SocketMode,
    ) -> JsResult<Rc<Handlers>> {
        let callbacks = Self::validate_callbacks(global_object, generated)?;
        let wrapped = Self::wrap_with_context(global_object, &callbacks);

        // Everything fallible is done; the cell is infallible, so a constructed
        // `Handlers` is always fully initialized.
        Ok(Rc::new(Handlers {
            cell: JSSocketHandlers::create(global_object, &wrapped),
            binary_type: Cell::new(binary_type_from_generated(generated.binary_type)),
            // SAFETY: `bun_vm()` never returns null for a Bun-owned global; the
            // VM outlives every `Handlers` (process-lifetime singleton).
            vm: global_object.bun_vm(),
            global_object: GlobalRef::from(global_object),
            context: global_object.bun_vm().context_of_caller().id(),
            active_connections: Cell::new(0),
            mode,
            owner: Cell::new(HandlersOwner::Bun),
            listener: Cell::new(None),
        }))
    }

    /// Validates the user-supplied callbacks without constructing or storing
    /// anything. Callbacks the user did not provide come back as
    /// `JSValue::ZERO`. Array order matches `Bun::JSSocketHandlers::Field`.
    fn validate_callbacks(
        global_object: &JSGlobalObject,
        generated: &SocketHandler<'_>,
    ) -> JsResult<[JSValue; CALLBACK_COUNT]> {
        macro_rules! validated_callback {
            ($field:ident, $name:literal) => {{
                let value = generated.$field.to_js();
                if value.is_undefined_or_null() {
                    JSValue::ZERO
                } else if !value.is_callable() {
                    return Err(global_object.throw_invalid_arguments(format_args!(
                        "Expected \"{}\" callback to be a function",
                        $name
                    )));
                } else {
                    value
                }
            }};
        }
        let on_open = validated_callback!(on_open, "onOpen");
        let on_close = validated_callback!(on_close, "onClose");
        let on_data = validated_callback!(on_data, "onData");
        let on_writable = validated_callback!(on_writable, "onWritable");
        let on_timeout = validated_callback!(on_timeout, "onTimeout");
        let on_connect_error = validated_callback!(on_connect_error, "onConnectError");
        let on_end = validated_callback!(on_end, "onEnd");
        let on_error = validated_callback!(on_error, "onError");
        let on_handshake = validated_callback!(on_handshake, "onHandshake");
        let on_session = validated_callback!(on_session, "onSession");
        let on_keylog = validated_callback!(on_keylog, "onKeylog");
        let on_server_name = validated_callback!(on_server_name, "onServerName");
        let on_alpn_callback = validated_callback!(on_alpn_callback, "onALPNCallback");
        let on_psk_callback = validated_callback!(on_psk_callback, "onPSKCallback");
        let on_write_complete = validated_callback!(on_write_complete, "onWriteComplete");
        let on_tls_callback = validated_callback!(on_tls_callback, "onTLSCallback");

        if on_data.is_empty() && on_writable.is_empty() {
            return Err(global_object.throw_invalid_arguments(format_args!(
                "Expected at least \"data\" or \"drain\" callback"
            )));
        }

        Ok([
            on_open,
            on_close,
            on_data,
            on_writable,
            on_timeout,
            on_connect_error,
            on_end,
            on_error,
            on_handshake,
            on_session,
            on_keylog,
            on_server_name,
            on_alpn_callback,
            on_psk_callback,
            on_write_complete,
            on_tls_callback,
        ])
    }

    /// Parses and validates `opts` for `reload` without touching any
    /// `Handlers`: the option getters run user JS that can close a socket and
    /// free or repoint its `Handlers`, so callers must re-check liveness
    /// before [`apply_reload`](Self::apply_reload). On error nothing is
    /// modified.
    pub(crate) fn prepare_reload(
        global_object: &JSGlobalObject,
        opts: JSValue,
    ) -> JsResult<ReloadedHandlers> {
        SocketHandler::from_js(global_object, opts, |generated| {
            let callbacks = Self::validate_callbacks(global_object, &generated)?;
            Ok(ReloadedHandlers {
                callbacks,
                binary_type: binary_type_from_generated(generated.binary_type),
            })
        })
    }

    /// Writes the validated callbacks into the existing cell, so the listener
    /// and every live socket sharing it pick them up in place. Runs no user JS.
    pub(crate) fn apply_reload(&self, global_object: &JSGlobalObject, reloaded: &ReloadedHandlers) {
        let wrapped = Self::wrap_with_context(global_object, &reloaded.callbacks);
        self.cell.set_callbacks(global_object, &wrapped);
        self.binary_type.set(reloaded.binary_type);
    }

    /// Like [`apply_reload`](Self::apply_reload), but copies `source`'s callbacks, which are already context-wrapped.
    pub(crate) fn copy_callbacks_from(&self, global_object: &JSGlobalObject, source: &Handlers) {
        self.cell
            .set_callbacks(global_object, &source.cell.callbacks());
        self.binary_type.set(source.binary_type.get());
    }
}

/// One in-flight dispatch into JS. Borrows the caller's `Rc`, so the callbacks it is about
/// to invoke outlive a `close()` from inside them.
pub(crate) struct Scope<'a> {
    pub(crate) handlers: &'a Rc<Handlers>,
    _cell: bun_jsc::EnsureStillAlive,
    _context: bun_jsc::virtual_machine::ContextScope<'static>,
}

impl Scope<'_> {
    /// The event-loop `exit()` half, balancing the `enter()` in
    /// [`Handlers::enter`]. Split from the `active_connections` bookkeeping
    /// because draining microtasks here can synchronously reconnect or
    /// `upgradeTLS` the socket, so the caller must observe the resulting
    /// `handlers` state before deciding whether to decrement.
    pub(crate) fn exit_event_loop(&self) {
        self.handlers.vm.event_loop().exit();
    }

    /// The `active_connections` half: decrements and, on reaching zero,
    /// releases the listener (server mode). Returns true when the socket
    /// should drop its own `Rc` — see [`Handlers::mark_inactive`].
    ///
    /// Consumes `self`: a `Scope` is single-use (one `enter` ↔ one exit).
    pub(crate) fn mark_inactive(self) -> bool {
        self.handlers.mark_inactive()
    }
}

pub(crate) enum LocalBinding {
    Address(Box<[u8]>, u16),
    /// node:net sets the private `$boundFd`: the dial takes this socket, which is bound already.
    Fd(uws::LIBUS_SOCKET_DESCRIPTOR),
}

pub(crate) struct SocketConfig {
    pub(crate) hostname_or_unix: Utf8Bytes<'static>,
    pub(crate) port: Option<u16>,
    pub(crate) fd: Option<Fd>,
    /// node:net sets the private `$fdIsWriteOnly`: `fd` is a pipe, a terminal or a socket that is only written to, in its own blocking mode.
    pub(crate) fd_is_write_only: bool,
    pub(crate) local_binding: Option<LocalBinding>,
    pub(crate) ssl: Option<SSLConfig>,
    pub(crate) handlers: Rc<Handlers>,
    /// No wrapper holds the cell of `handlers` yet.
    _cell_root: Strong,
    pub(crate) default_data: JSValue,
    pub(crate) exclusive: bool,
    pub(crate) allow_half_open: bool,
    pub(crate) reuse_port: bool,
    pub(crate) ipv6_only: bool,
    /// node:net's `pauseOnConnect`: the socket, or every accepted one, opens paused.
    pub(crate) pause_on_connect: bool,
    /// node:net sets the private `$defaultTimeout` to false, because `net.Socket` keeps its own timer: an accepted socket then starts without the 120 second timeout.
    pub(crate) default_timeout: bool,
}

impl SocketConfig {
    // Full teardown is handled by Drop (all owned fields impl Drop).

    pub(crate) fn socket_flags(&self) -> i32 {
        let mut flags: i32 = if self.exclusive {
            uws::LIBUS_LISTEN_EXCLUSIVE_PORT
        } else if self.reuse_port {
            uws::LIBUS_LISTEN_REUSE_PORT | uws::LIBUS_LISTEN_REUSE_ADDR
        } else {
            uws::LIBUS_LISTEN_DEFAULT
        };

        // The loop never closes on a FIN. `NewSocket::on_end` applies `allow_half_open`.
        flags |= uws::LIBUS_SOCKET_ALLOW_HALF_OPEN;
        if self.ipv6_only {
            flags |= uws::LIBUS_SOCKET_IPV6_ONLY;
        }
        if self.pause_on_connect {
            flags |= uws::LIBUS_SOCKET_OPEN_PAUSED;
        }

        flags
    }

    pub(crate) fn from_generated(
        vm: &'static VirtualMachine,
        global: &JSGlobalObject,
        generated: SocketOptions<'_>,
        mode: SocketMode,
    ) -> JsResult<SocketConfig> {
        let mut result: SocketConfig = 'blk: {
            let ssl: Option<SSLConfig> = match &generated.tls {
                SocketOptionsTLS::None | SocketOptionsTLS::Boolean(false) => None,
                SocketOptionsTLS::Boolean(true) => {
                    Some(vm.tls_config(Default::default(), mode.tls_role()))
                }
                SocketOptionsTLS::Object(ssl) => {
                    let parsed = ParsedTls::from_generated(vm, global, ssl, mode.tls_role())?;
                    // `Bun.listen({ tls: {} })` is plaintext. A client that passed an object asked for TLS.
                    if mode.is_server() {
                        parsed.or_none()
                    } else {
                        Some(parsed.or_defaults(vm))
                    }
                }
            };
            let handlers = Handlers::from_generated(global, &generated.handlers, mode)?;
            break 'blk SocketConfig {
                _cell_root: handlers.root_cell(global),
                hostname_or_unix: Utf8Bytes::EMPTY,
                port: None,
                fd: generated.fd.map(|v| {
                    #[cfg(windows)]
                    if mode.is_server() || generated.fd_is_raw_socket {
                        return Fd::from_system(v as u32 as usize as *mut core::ffi::c_void);
                    }
                    bun_jsc::web_worker::forget_unmanaged_fd(vm, v);
                    Fd::from_crt(v)
                }),
                fd_is_write_only: false,
                local_binding: generated.local_address.map(|address| {
                    let port = generated.local_port.unwrap_or(0.0).clamp(0.0, 65535.0) as u16;
                    LocalBinding::Address(address.into_utf8().into_vec().into_boxed_slice(), port)
                }),
                ssl,
                handlers,
                default_data: if generated.data.is_undefined() {
                    JSValue::ZERO
                } else {
                    generated.data.to_js()
                },
                exclusive: generated.exclusive,
                allow_half_open: generated.allow_half_open,
                reuse_port: generated.reuse_port,
                ipv6_only: generated.ipv6_only,
                pause_on_connect: generated.pause_on_connect,
                default_timeout: true,
            };
        };
        // On any `?` below, `result` drops and releases what it owns — no
        // manual error-path cleanup needed.

        if result.fd.is_some() {
            // If a user passes a file descriptor then prefer it over hostname or unix
        } else if let Some(unix) = generated.unix_ {
            result.hostname_or_unix = unix.into_utf8();
            let slice = result.hostname_or_unix.slice();
            if slice.starts_with(b"file://")
                || slice.starts_with(b"unix://")
                || slice.starts_with(b"sock://")
            {
                let without_prefix = slice[7..].to_vec();
                result.hostname_or_unix = Utf8Bytes::Owned(without_prefix);
            }
        } else if let Some(hostname) = generated.hostname {
            if hostname.length() == 0 {
                return Err(global
                    .throw_invalid_arguments(format_args!("Expected a non-empty \"hostname\"")));
            }
            result.hostname_or_unix = hostname.into_utf8();
            let slice = result.hostname_or_unix.slice();
            if bun_core::strings::contains_char(slice, 0) {
                return Err(global.throw_invalid_arguments(format_args!(
                    "\"hostname\" must not contain null bytes"
                )));
            }
            result.port = Some(match generated.port {
                Some(p) => p,
                None => match bun_url::URL::parse(slice).get_port() {
                    Some(p) => p,
                    None => {
                        return Err(
                            global.throw_invalid_arguments(format_args!("Missing \"port\""))
                        );
                    }
                },
            });
        } else {
            return Err(global.throw_invalid_arguments(format_args!(
                "Expected either \"hostname\" or \"unix\""
            )));
        }
        Ok(result)
    }

    pub(crate) fn from_js(
        vm: &'static VirtualMachine,
        opts: JSValue,
        global_object: &JSGlobalObject,
        mode: SocketMode,
    ) -> JsResult<SocketConfig> {
        let mut config = SocketOptions::from_js(global_object, opts, |generated| {
            Self::from_generated(vm, global_object, generated, mode)
        })?;
        let default_timeout = opts.fast_get(global_object, bun_jsc::BuiltinName::defaultTimeout)?;
        config.default_timeout = default_timeout.is_none_or(|value| value.to_boolean());
        // A private name: only the servers of node:net pass it.
        if default_timeout.is_some() {
            config.handlers.owner.set(HandlersOwner::NodeNet);
        }
        config.fd_is_write_only = opts
            .fast_get(global_object, bun_jsc::BuiltinName::fdIsWriteOnly)?
            .is_some_and(|value| value.to_boolean());
        if let Some(fd) = opts.fast_get(global_object, bun_jsc::BuiltinName::boundFd)? {
            let fd = fd.as_number() as u64 as uws::LIBUS_SOCKET_DESCRIPTOR;
            config.local_binding = Some(LocalBinding::Fd(fd));
        }
        Ok(config)
    }
}
