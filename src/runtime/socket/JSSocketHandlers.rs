//! Rust view of `Bun::JSSocketHandlers` (`src/jsc/bindings/JSSocketHandlers.cpp`):
//! a GC-visited internal-fields cell holding a socket context's JS callbacks
//! and its pending `Bun.connect` promise.
//!
//! The cell is what keeps those values alive. It is stored in the visited
//! `handlers` slot of the listener's JS wrapper and of every socket's wrapper,
//! so the callbacks live exactly as long as something that can still invoke
//! them — no `gcProtect` bookkeeping to unbalance.

use bun_jsc::{JSGlobalObject, JSValue, Strong};

unsafe extern "C" {
    /// Allocates the cell with the 15 callback fields populated barrier-free
    /// (the cell is not yet GC-visible); the promise field starts `undefined`.
    safe fn Bun__SocketHandlers__create(
        global: &JSGlobalObject,
        callbacks: &[JSValue; CALLBACK_COUNT],
    ) -> JSSocketHandlers;
    safe fn Bun__SocketHandlers__getField(cell: JSSocketHandlers, field: Field) -> JSValue;
    safe fn Bun__SocketHandlers__setField(
        global: &JSGlobalObject,
        cell: JSSocketHandlers,
        field: Field,
        value: JSValue,
    );
    /// Overwrites all 15 callback fields on a live cell with one trailing
    /// write barrier.
    safe fn Bun__SocketHandlers__setCallbacks(
        global: &JSGlobalObject,
        cell: JSSocketHandlers,
        callbacks: &[JSValue; CALLBACK_COUNT],
    );
}

/// A field of the cell. Discriminants are ABI shared with
/// `Bun::JSSocketHandlers::Field` in `src/jsc/bindings/JSSocketHandlers.h`.
/// An implementation detail of this module: callers name fields through the
/// accessors below.
#[repr(u32)]
#[derive(Clone, Copy)]
enum Field {
    Open = 0,
    Close,
    Data,
    Writable,
    Timeout,
    ConnectError,
    End,
    Error,
    Handshake,
    Session,
    Keylog,
    ServerName,
    AlpnCallback,
    PskCallback,
    WriteComplete,
    /// Not a callback: the pending `Bun.connect` promise, cleared once settled.
    Promise,
}

/// Number of callback fields (everything before `Promise`). Matches
/// `Bun::JSSocketHandlers::numberOfCallbacks`.
pub(crate) const CALLBACK_COUNT: usize = Field::Promise as usize;

/// A `Bun::JSSocketHandlers` cell.
///
/// Unrooted: a `JSSocketHandlers` is only valid while some JS wrapper holds it
/// in a visited slot, or while a [`root`](Self::root) handle is alive. It is
/// `Copy` because it is just the cell's `JSValue`.
#[repr(transparent)]
#[derive(Clone, Copy)]
pub(crate) struct JSSocketHandlers(JSValue);

/// Defines a getter per callback field. The list is in field order.
macro_rules! callback_getters {
    ($($name:ident => $field:ident),* $(,)?) => {
        $(
            /// The callback, or `JSValue::ZERO` if unset.
            #[inline]
            pub(crate) fn $name(self) -> JSValue {
                self.get(Field::$field)
            }
        )*

        /// The inverse of [`set_callbacks`](Self::set_callbacks): unset fields read as `JSValue::ZERO`.
        pub(crate) fn callbacks(self) -> [JSValue; CALLBACK_COUNT] {
            [$(self.$name()),*]
        }
    };
}

impl JSSocketHandlers {
    /// Allocates the cell with `callbacks` stored via the barrier-free
    /// early-init path. `JSValue::ZERO` entries are stored as `undefined`.
    pub(crate) fn create(global: &JSGlobalObject, callbacks: &[JSValue; CALLBACK_COUNT]) -> Self {
        Bun__SocketHandlers__create(global, callbacks)
    }

    /// The cell as a `JSValue`, to store in a wrapper's visited slot.
    #[inline]
    pub(crate) fn to_js(self) -> JSValue {
        self.0
    }

    /// The global object that the cell was created in. It is not for a finalizer.
    pub(crate) fn global(&self) -> &JSGlobalObject {
        // SAFETY: only `create` makes one. `root` holds the cell until it is in a slot of a wrapper, and a
        // listener, socket or `node:http` server that can still get an event holds its wrapper strongly.
        // Unchecked: that, and that the caller is no finalizer.
        unsafe { bun_jsc::bindgen::global_object_of(self.0) }
    }

    /// Roots the cell until the returned handle drops. Callers hold one across
    /// the window between creating the cell and the first JS wrapper that
    /// stores it in a visited slot: option getters run user JS in that window,
    /// and the only copy of the cell lives in a heap-allocated `Handlers`, which
    /// the GC does not scan. Conservative stack scanning happens to cover the
    /// current call shapes, which is why nothing observably breaks without this
    /// — that is not a guarantee the compiler owes us.
    #[inline]
    #[must_use = "the cell is collectable as soon as this drops"]
    pub(crate) fn root(self, global: &JSGlobalObject) -> Strong {
        Strong::create(self.0, global)
    }

    callback_getters! {
        on_open => Open,
        on_close => Close,
        on_data => Data,
        on_writable => Writable,
        on_timeout => Timeout,
        on_connect_error => ConnectError,
        on_end => End,
        on_error => Error,
        on_handshake => Handshake,
        on_session => Session,
        on_keylog => Keylog,
        on_server_name => ServerName,
        on_alpn_callback => AlpnCallback,
        on_psk_callback => PskCallback,
        on_write_complete => WriteComplete,
    }

    /// Replaces every callback on a live cell. `JSValue::ZERO` entries clear
    /// the field, so `socket.reload()` also drops callbacks the new options
    /// omit. One write barrier for the whole batch.
    pub(crate) fn set_callbacks(
        self,
        global: &JSGlobalObject,
        callbacks: &[JSValue; CALLBACK_COUNT],
    ) {
        Bun__SocketHandlers__setCallbacks(global, self, callbacks);
    }

    /// Drops the `open` callback: a client socket clears it after its first TLS
    /// handshake so renegotiations do not fire it again.
    #[inline]
    pub(crate) fn clear_on_open(self, global: &JSGlobalObject) {
        self.set(global, Field::Open, JSValue::ZERO);
    }

    /// Stores the pending `Bun.connect` promise.
    #[inline]
    pub(crate) fn set_promise(self, global: &JSGlobalObject, promise: JSValue) {
        self.set(global, Field::Promise, promise);
    }

    /// Takes the pending connect promise and detaches it from the cell, so a
    /// settled promise — which resolves to the socket's JS wrapper, the object
    /// holding this very cell — is not kept alive by the connection it
    /// completed.
    pub(crate) fn take_promise(self, global: &JSGlobalObject) -> Option<JSValue> {
        let promise = self.get(Field::Promise);
        if promise.is_empty() {
            return None;
        }
        self.set(global, Field::Promise, JSValue::ZERO);
        Some(promise)
    }

    /// Reads a field. Unset fields (stored as `undefined`) read back as
    /// `JSValue::ZERO` so call sites keep their `is_empty()` checks.
    #[inline]
    fn get(self, field: Field) -> JSValue {
        let value = Bun__SocketHandlers__getField(self, field);
        if value.is_undefined() {
            JSValue::ZERO
        } else {
            value
        }
    }

    /// Writes a field. `JSValue::ZERO` clears it.
    #[inline]
    fn set(self, global: &JSGlobalObject, field: Field, value: JSValue) {
        let value = if value.is_empty() {
            JSValue::UNDEFINED
        } else {
            value
        };
        Bun__SocketHandlers__setField(global, self, field, value);
    }
}
