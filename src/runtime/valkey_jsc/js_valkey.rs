use core::cell::Cell;

use crate::api::SSLContextCache::SSLContextCache;
use crate::generated_bindgen::ssl_config::TLSOptions;
use crate::socket::ssl_config::ParsedTls;
use crate::webcore::{AutoFlusher, HasAutoFlusher};
use bun_boringssl as boringssl;
use bun_core::{EncodedSlice, Utf8Bytes, strings};
use bun_event_loop::EventLoopTimer as Timer;
use bun_io::JsKeepAlive;
use bun_jsc::bindgen::{JsLocal, JsScope, JsStructure, JsWrapper};
use bun_jsc::bun_string_jsc::create_utf8_for_js;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    self as jsc, GlobalRef, JSArray, JSGlobalObject, JSMap, JSPromise, JSPromiseStrong, JSValue,
    JsCell, JsResult, Strong,
};
use bun_ptr::{OptionCellExt as _, RefPtr};
use bun_sql_jsc::shared::server_identity;
use bun_uws as uws;
use bun_uws::TlsRole;

use super::hold::{Dial, Hold, Object, SocketDial};
use super::protocol_jsc::{
    binary_key_error, reply_to_js, resp_value_to_js, results_to_js, valkey_error_to_js,
};
use super::valkey;
use crate::dispatch::fold;
use bun_jsc::url::Parsed;
use bun_telemetry_jsc::{NativeSpan, db as traced};
use bun_valkey::client::{
    Acked, Attempt, Awaited, Client, Close, Config, Event, Lost, Reason, Sent,
};
use bun_valkey::command::Reply;
use bun_valkey::listeners::{Name, Undo};
use bun_valkey::valkey_protocol::{RESPValue, RedisError};

bun_output::define_scoped_log!(debug, RedisJS, visible);

pub(crate) use crate::generated_bindgen::valkey::js_RedisClient as js;

fn is_handler(value: JSValue) -> bool {
    value.without_async_context().is_callable()
}

impl<'a> Object<'a> {
    /// `None` until the first `subscribe()`.
    fn subscription_callback_map(self) -> Option<&'a JSMap> {
        let map = js::subscription_callback_map_get_cached(self.to_js())?;
        // SAFETY: the object is alive for `'a`, holds the map and never replaces it.
        Some(unsafe { bun_ptr::detach_lifetime_ref(JSMap::from_js(&map)?) })
    }

    fn subscription_count(self) -> u32 {
        self.subscription_callback_map().map_or(0, JSMap::size)
    }

    fn has_handler(self) -> bool {
        let this = self.to_js();
        js::onconnect_get_cached(this).is_some_and(is_handler)
            || js::onclose_get_cached(this).is_some_and(is_handler)
    }

    fn take_connection_promise(self, global: &JSGlobalObject) -> JSValue {
        js::connection_promise_take_cached(self.to_js(), global).unwrap_or_default()
    }

    /// Remove the receive handlers that `keep` turns down.
    ///
    /// Returns: The total number of remaining handlers for this channel, or null if there were no
    /// listeners originally registered.
    ///
    /// Note: This function will empty out the map entry if there are no more handlers registered.
    fn retain_receive_handlers(
        self,
        global_object: &JSGlobalObject,
        channel: &[u8],
        mut keep: impl FnMut(usize, JSValue) -> bool,
    ) -> JsResult<Option<usize>> {
        let Some(map) = self.subscription_callback_map() else {
            return Ok(None);
        };

        let channel_name = create_utf8_for_js(global_object, channel)?;
        let existing = map.get(global_object, channel_name)?;
        if existing.is_undefined_or_null() {
            // Nothing to remove.
            return Ok(None);
        }

        // Existing is guaranteed to be an array of callbacks.
        debug_assert!(existing.is_array());

        // TODO(markovejnovic): I can't find a better way to do this... I generate a new array,
        // filtering out the callback we want to remove. This is woefully inefficient for large
        // sets (and surprisingly fast for small sets of callbacks).
        let mut array_it = existing.array_iterator(global_object)?;
        let updated_array = JSArray::create_empty(global_object, 0)?;
        let mut index = 0;
        while let Some(iter) = array_it.next()? {
            if keep(index, iter) {
                updated_array.push(global_object, iter)?;
            }
            index += 1;
        }

        // Otherwise, we have ourselves an array of callbacks. We need to remove the element in the
        // array that matches the callback.
        let _ = map.remove(global_object, channel_name)?;

        // Only populate the map if we have remaining callbacks for this channel.
        let new_length = updated_array.get_length(global_object)?;

        if new_length != 0 {
            map.set(global_object, channel_name, updated_array)?;
        }

        Ok(Some(new_length as usize))
    }

    fn undo(self, global_object: &JSGlobalObject, undo: Vec<Undo>) -> JsResult<()> {
        for Undo { channel, listeners } in undo {
            if global_object.has_exception() {
                return Err(bun_jsc::JsError::Thrown);
            }
            self.retain_receive_handlers(global_object, &channel, |index, _| {
                !listeners.contains(&index)
            })?;
        }
        Ok(())
    }
}

impl JSValkeyClient {
    pub(crate) fn clear_receive_handlers(
        &self,
        object: Object<'_>,
        global_object: &JSGlobalObject,
        channel: &[u8],
    ) -> JsResult<()> {
        if let Some(map) = object.subscription_callback_map() {
            map.remove(global_object, create_utf8_for_js(global_object, channel)?)?;
        }
        self.client
            .with_mut(|client| client.retain_listeners(channel, |_| false));
        Ok(())
    }

    pub(crate) fn clear_all_receive_handlers(
        &self,
        object: Object<'_>,
        global_object: &JSGlobalObject,
    ) -> JsResult<()> {
        if let Some(map) = object.subscription_callback_map() {
            map.clear(global_object)?;
        }
        self.client.with_mut(Client::clear_listeners);
        Ok(())
    }

    /// As [`Object::retain_receive_handlers`].
    pub(crate) fn remove_receive_handler(
        &self,
        object: Object<'_>,
        global_object: &JSGlobalObject,
        channel: &[u8],
        callback: JSValue,
    ) -> JsResult<Option<usize>> {
        let mut removed = Vec::new();
        let left = object.retain_receive_handlers(global_object, channel, |index, it| {
            if it == callback {
                removed.push(index);
            }
            it != callback
        })?;
        let keep = |index| removed.binary_search(&index).is_err();
        self.client
            .with_mut(|client| client.retain_listeners(channel, keep));
        Ok(left)
    }

    /// Add a handler for receiving messages on a specific channel
    pub(crate) fn upsert_receive_handler(
        &self,
        object: Object<'_>,
        global_object: &JSGlobalObject,
        channel: &[u8],
        callback: JSValue,
    ) -> JsResult<()> {
        let _guard = scopeguard::guard(self, |this| {
            this.send_next_command();
            this.update_poll_ref(object);
        });
        if object.subscription_callback_map().is_none() {
            let map = JSMap::create(global_object);
            js::subscription_callback_map_set_cached(object.to_js(), global_object, map);
        }
        let Some(map) = object.subscription_callback_map() else {
            return Ok(());
        };
        let channel_name = create_utf8_for_js(global_object, channel)?;
        let mut handlers = map.get(global_object, channel_name)?;
        if handlers.is_undefined() {
            handlers = JSArray::create_empty(global_object, 0)?;
        }
        handlers.push(global_object, callback)?;
        map.set(global_object, channel_name, handlers)
    }

    fn on_message(&self, object: Object<'_>, data: &mut [RESPValue]) -> JsResult<()> {
        let global_object = &self.global_object;
        let [channel, message, ..] = data else {
            return Ok(());
        };
        let channel = resp_value_to_js(channel, global_object)?;
        let message = resp_value_to_js(message, global_object)?;

        let handlers = match object.subscription_callback_map() {
            Some(map) => map.get(global_object, channel)?,
            None => JSValue::UNDEFINED,
        };
        if !handlers.is_undefined() {
            let mut iter = handlers.array_iterator(global_object)?;
            while let Some(callback) = iter.next()? {
                self.vm.event_loop().run_callback(
                    self.context,
                    callback,
                    global_object,
                    JSValue::UNDEFINED,
                    &[message, channel],
                );
            }
        }
        // Ahead of the microtasks that the caller's scope drains.
        self.send_next_command();
        Ok(())
    }
}

// ───────────────────────────────────────────────────────────────────────────
// JSValkeyClient
// ───────────────────────────────────────────────────────────────────────────

struct PendingCommand {
    promise: JSPromiseStrong,
    span: NativeSpan,
}

impl PendingCommand {
    fn answered(self) -> JSPromiseStrong {
        self.span.end();
        self.promise
    }

    fn refused(self, message: &[u8]) -> JSPromiseStrong {
        (self.span).end_with(|r| traced::DbError::of_redis(message, r).record(r));
        self.promise
    }

    fn failed(self, global: &JSGlobalObject, error: JSValue) -> JSPromiseStrong {
        self.span.settle(traced::DriverError(global, error));
        self.promise
    }
}

/// Valkey client wrapper for JavaScript
#[derive(bun_ptr::RefCounted)]
pub(crate) struct JSValkeyClient {
    /// Borrowed mutably for one method of its own at a time, and none of them can reach script.
    client: JsCell<Client<PendingCommand>>,
    socket: uws::AnySocketCell,
    // TODO(markovejnovic): a connected client that nothing refers to stays alive until it is closed.
    dial: SocketDial,
    address: valkey::Address,
    tls: valkey::TLS,
    auto_flusher: AutoFlusher,
    vm: &'static VirtualMachine,
    pub(crate) global_object: GlobalRef,
    poll_ref: JsKeepAlive,

    /// `duplicate()` resolves with the client, `connect()` with the reply to HELLO.
    pub(crate) connection_promise_returns_client: Cell<bool>,
    /// `SSL_CTX` for `tls: { …custom CA… }`. `tls: true` borrows
    /// `RareData.defaultClientSslCtx()` instead; `tls: false` leaves this null.
    _secure: JsCell<Option<(u64, boringssl::c::OwnedSslCtx)>>,
    /// Since the last dial.
    asked_server_identity: Cell<bool>,

    pub(crate) timer: RefCountedTimer<RefPtr<JSValkeyClient>>,
    pub(crate) reconnect_timer: RefCountedTimer<Hold>,
    pub(crate) ref_count: bun_ptr::RefCount<JSValkeyClient>,
    /// The context whose script created the client: every dial, the retries
    /// its own timer starts included, joins that context's sockets.
    context: bun_jsc::ContextId,
}

/// Intrusive [`EventLoopTimer`] slot that owns what keeps
/// [`JSValkeyClient`] alive (`held_ref`) while armed, so [`disarm`] and
/// [`take_fire_ref`] release it exactly once even when the
/// fire/close/reconnect paths re-enter each other.
///
/// [`EventLoopTimer`]: Timer::EventLoopTimer
/// [`disarm`]: Self::disarm
/// [`take_fire_ref`]: Self::take_fire_ref
#[repr(C)]
pub(crate) struct RefCountedTimer<T> {
    // Must be first (offset 0): `dispatch.rs` recovers `*mut JSValkeyClient`
    // from the fired `*const EventLoopTimer` via `offset_of!(.., timer)`.
    event_loop_timer: Timer::OwnedTimer,
    held_ref: Cell<Option<T>>,
}

const _: () = assert!(core::mem::offset_of!(RefCountedTimer<()>, event_loop_timer) == 0);

impl<T> RefCountedTimer<T> {
    fn new(tag: Timer::Tag) -> Self {
        Self {
            event_loop_timer: Timer::OwnedTimer::init_paused(tag),
            held_ref: Cell::new(None),
        }
    }

    #[inline]
    fn state(&self) -> Timer::State {
        self.event_loop_timer.state.get()
    }

    /// Insert into the VM timer heap to fire after `ms`, taking the keep-alive
    /// ref if not already held. Disarms first if currently active.
    fn arm(&self, owner: &JSValkeyClient, ms: u32, hold: impl FnOnce() -> T) {
        if self.state() == Timer::State::ACTIVE {
            self.disarm();
        }
        if ms == 0 {
            return;
        }
        let now = bun_core::Timespec::ms_from_now(
            bun_core::TimespecMockMode::ForceRealTime,
            i64::from(ms),
        );
        self.event_loop_timer.next.set(now);
        // SAFETY: the timer is an unlinked field of the boxed `JSValkeyClient`
        // (stable address until disarmed).
        unsafe {
            owner
                .vm
                .timer_insert(Timer::OwnedTimer::node(&raw const self.event_loop_timer))
        };
        if self.held_ref.is_none() {
            self.held_ref.set(Some(hold()));
        }
    }

    /// Remove from the VM timer heap and release the keep-alive ref if held.
    fn disarm(&self) {
        self.event_loop_timer.disarm();
        // The caller's ref keeps the client live past this call.
        self.held_ref.set(None);
    }

    /// Mark fired and hand the keep-alive ref (if held) to the callback scope.
    /// Returns `None` when no ref was held, so a stray fire cannot over-release.
    pub(crate) fn take_fire_ref(&self) -> Option<T> {
        self.event_loop_timer.state.set(Timer::State::FIRED);
        self.held_ref.take()
    }
}

impl Drop for JSValkeyClient {
    fn drop(&mut self) {
        debug_assert!(self.timer.held_ref.is_none());
        debug_assert!(self.reconnect_timer.held_ref.is_none());
        AutoFlusher::unregister_deferred_microtask_with_type(self, self.vm);
        self.ref_count.assert_no_refs();
    }
}

impl HasAutoFlusher for JSValkeyClient {
    #[inline]
    fn auto_flusher(&self) -> &AutoFlusher {
        &self.auto_flusher
    }
    unsafe fn on_auto_flush(this: *mut Self) -> bool {
        // SAFETY: unregistered before `this` is freed.
        let this = unsafe { RefPtr::init_ref(this) };
        let has_more = this.client.with_mut(Client::batch);
        this.flush();
        this.auto_flusher.registered.set(has_more);
        has_more
    }
}

impl JSValkeyClient {
    fn new(
        cx: &bun_jsc::JsThread<'_>,
        config: Config,
        address: valkey::Address,
        tls: valkey::TLS,
    ) -> RefPtr<Self> {
        RefPtr::new(JSValkeyClient {
            ref_count: bun_ptr::RefCount::init(),
            client: JsCell::new(Client::new(config)),
            socket: Default::default(),
            dial: SocketDial::default(),
            address,
            tls,
            auto_flusher: AutoFlusher::default(),
            vm: cx.global().bun_vm(),
            global_object: GlobalRef::from(cx.global()),
            poll_ref: JsKeepAlive::default(),
            connection_promise_returns_client: Cell::new(false),
            _secure: JsCell::new(None),
            asked_server_identity: Cell::new(false),
            timer: RefCountedTimer::new(Timer::Tag::ValkeyConnectionTimeout),
            reconnect_timer: RefCountedTimer::new(Timer::Tag::ValkeyConnectionReconnect),
            context: cx.context().id(),
        })
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        url: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> JsResult<JsWrapper<'a, Self>> {
        let (client, check_server_identity) =
            Self::create_no_js_no_pubsub(&cx.js_thread(), url.to_js(), options.to_js())?;
        let this = structure.create(&cx.heap, client);
        if let Some(callback) = check_server_identity {
            js::check_server_identity_set_cached(this.to_js(), cx.global(), callback);
        }
        Ok(this)
    }

    /// Create a Valkey client that does not have an associated JS object, and find `tls.checkServerIdentity` for one.
    pub(crate) fn create_no_js_no_pubsub(
        cx: &bun_jsc::JsThread<'_>,
        url: JSValue,
        options: JSValue,
    ) -> JsResult<(RefPtr<JSValkeyClient>, Option<JSValue>)> {
        let vm_ref = cx.global().bun_vm();

        let (url_slice, origin) = if !url.is_undefined_or_null() {
            (url.to_utf8(cx.global())?, valkey::Origin::Given)
        } else {
            let (url, origin) = valkey::Origin::url_from_env(vm_ref.env_loader());
            (Utf8Bytes::Borrowed(url), origin)
        };
        let mut fallback_url_buf = [0u8; 2048];

        // Parse and validate the URL using `Parsed::from_utf8`, which returns null for invalid URLs
        // TODO(markovejnovic): The following check for :// is a stop-gap. It is my expectation
        // that URL.fromString returns null if the protocol is not specified. This is not, in-fact,
        // the case right now and I do not understand why. It will take some work in JSC to
        // understand why this is happening, but since I need to uncork valkey, I'm adding this as
        // a stop-gap.
        let parsed_url = 'get_url: {
            let url_byte_slice = url_slice.slice();

            if url_byte_slice.is_empty() {
                return Err(cx
                    .global()
                    .throw_invalid_arguments(format_args!("Invalid URL format")));
            }

            if strings::contains(url_byte_slice, b"://") {
                break 'get_url match Parsed::from_utf8(url_byte_slice) {
                    Some(u) => u,
                    None => {
                        return Err(cx
                            .global()
                            .throw_invalid_arguments(format_args!("Invalid URL format")));
                    }
                };
            }

            let corrected_url = 'get_url_slice: {
                use std::io::Write;
                let mut cursor = &mut fallback_url_buf[..];
                let start_len = cursor.len();
                // No NUL terminator needed here — we immediately re-parse via fromUTF8.
                if write!(&mut cursor, "valkey://").is_err()
                    || cursor.write_all(url_byte_slice).is_err()
                {
                    return Err(cx
                        .global()
                        .throw_invalid_arguments(format_args!("URL is too long.")));
                }
                let written = start_len - cursor.len();
                break 'get_url_slice &fallback_url_buf[..written];
            };

            match Parsed::from_utf8(corrected_url) {
                Some(u) => u,
                None => {
                    return Err(cx
                        .global()
                        .throw_invalid_arguments(format_args!("Invalid URL format")));
                }
            }
        };

        // Extract protocol string
        let protocol_str = parsed_url.protocol();
        let protocol_utf8 = protocol_str.to_utf8();
        // Remove the trailing ':' from protocol (e.g., "redis:" -> "redis")
        let p = protocol_utf8.slice();
        let protocol_slice = match p {
            [rest @ .., b':'] => rest,
            _ => p,
        };

        let uri: valkey::Protocol = if !protocol_slice.is_empty() {
            match valkey::Protocol::MAP.get(protocol_slice) {
                Some(v) => *v,
                None => return Err(cx.global().throw(format_args!(
                    "Expected url protocol to be one of redis, valkey, rediss, valkeys, redis+tls, valkey+tls, redis+unix, valkey+unix, redis+tls+unix, valkey+tls+unix",
                ))),
            }
        } else {
            valkey::Protocol::Standalone
        };

        // Extract all URL components
        let username = decode_credential(cx.global(), "username", parsed_url.encoded_username())?;
        let password = decode_credential(cx.global(), "password", parsed_url.encoded_password())?;

        let hostname_str = parsed_url.host();
        let hostname_utf8 = hostname_str.to_utf8();

        let pathname_str = parsed_url.pathname();
        let pathname_utf8 = pathname_str.to_utf8();

        // Determine hostname based on protocol type
        let hostname_slice: &[u8] = match uri {
            valkey::Protocol::StandaloneTls | valkey::Protocol::Standalone => hostname_utf8.slice(),
            valkey::Protocol::StandaloneUnix | valkey::Protocol::StandaloneTlsUnix => {
                // For unix sockets, the path is in the pathname
                if pathname_utf8.slice().is_empty() {
                    return Err(cx.global().throw_invalid_arguments(format_args!(
                        "Expected unix socket path after valkey+unix:// or valkey+tls+unix://",
                    )));
                }
                pathname_utf8.slice()
            }
        };

        let port: u16 = match uri {
            valkey::Protocol::StandaloneUnix | valkey::Protocol::StandaloneTlsUnix => 0,
            _ => 'brk: {
                let port_value = parsed_url.port();
                // URL.port() returns u32::MAX if port is not set
                if port_value == u32::MAX {
                    // No port specified, use default
                    break 'brk 6379;
                } else {
                    // Port was explicitly specified
                    if port_value == 0 {
                        // Port 0 is invalid for TCP connections (though it's allowed for unix sockets)
                        return Err(cx.global().throw_invalid_arguments(format_args!(
                            "Port 0 is not valid for TCP connections",
                        )));
                    }
                    let Ok(port) = u16::try_from(port_value) else {
                        return Err(cx.global().throw_invalid_arguments(format_args!(
                            "Invalid port number in URL. Port must be a number between 0 and 65535",
                        )));
                    };
                    break 'brk port;
                }
            }
        };

        let Options {
            mut config,
            tls,
            check_server_identity,
        } = if options.is_object() {
            Options::from_js(cx.global(), options)?
        } else {
            Options::from_env()
        };

        config.username = username;
        config.password = password;

        // Parse database number from pathname (e.g., "/1" -> database 1)
        config.database = match uri {
            // For unix sockets the pathname is the socket path, not a db index.
            valkey::Protocol::StandaloneUnix | valkey::Protocol::StandaloneTlsUnix => 0,
            _ => {
                let path = pathname_utf8.slice();
                if path.len() > 1 {
                    match bun_core::fmt::parse_int::<u32>(&path[1..], 10) {
                        Ok(n) => n,
                        Err(_) => {
                            return Err(cx.global().throw_invalid_arguments(format_args!(
                                "Invalid database number in Redis URL: {}",
                                bun_core::fmt::quote(&path[1..]),
                            )));
                        }
                    }
                } else {
                    0
                }
            }
        };

        bun_core::analytics::Features::VALKEY.fetch_add(1, core::sync::atomic::Ordering::Relaxed);

        let address = match uri {
            valkey::Protocol::StandaloneUnix | valkey::Protocol::StandaloneTlsUnix => {
                // The URL parser encodes spaces and non-ASCII bytes.
                let path = bun_url::PercentEncoding::decode_lenient_alloc(hostname_slice);
                if strings::contains_char(&path, 0) {
                    return Err(cx.global().throw_invalid_arguments(format_args!(
                        "The unix socket path must not contain null bytes",
                    )));
                }
                valkey::Address::Unix(path)
            }
            _ => valkey::Address::Host {
                host: hostname_slice.into(),
                port,
                origin,
            },
        };
        let tls = match tls {
            valkey::TLS::None if uri.is_tls() => valkey::TLS::Enabled,
            tls => tls,
        };
        Ok((Self::new(cx, config, address, tls), check_server_identity))
    }

    pub(crate) fn clone_without_connecting(&self, cx: &bun_jsc::JsThread<'_>) -> RefPtr<Self> {
        let config = self.client.get().config().clone();
        Self::new(cx, config, self.address.clone(), self.tls.clone())
    }

    pub(crate) fn is_subscriber(&self) -> bool {
        self.client.get().is_subscriber()
    }

    pub(crate) fn may_unsubscribe(&self) -> bool {
        self.client.get().may_unsubscribe()
    }

    pub(crate) fn get_connected(&self) -> bool {
        self.client.get().is_connected()
    }

    pub(crate) fn get_buffered_amount(&self) -> usize {
        self.client.get().buffered_amount()
    }

    pub(crate) fn do_connect(
        self: &RefPtr<Self>,
        global_object: &JSGlobalObject,
        object: Object<'_>,
    ) -> JSValue {
        let this_value = object.to_js();

        if self.get_connected() {
            self.client.with_mut(Client::claim);
            return JSPromise::resolved_promise_value(
                global_object,
                js::hello_get_cached(this_value).unwrap_or(JSValue::UNDEFINED),
            );
        }

        if let Some(promise) = js::connection_promise_get_cached(this_value) {
            return promise;
        }

        let promise = JSPromise::create(global_object).to_js();
        js::connection_promise_set_cached(this_value, global_object, promise);

        self.client.with_mut(Client::connect);
        self.ensure_dialing(object);
        self.reconnect(object);
        self.update_poll_ref(object);
        promise
    }

    pub(crate) fn js_connect(
        self: &RefPtr<Self>,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
    ) -> JsResult<JSValue> {
        Ok(self.do_connect(cx.global(), this_value.into()))
    }

    pub(crate) fn close(
        self: &RefPtr<Self>,
        this: JsWrapper<'_, Self>,
        _: &mut JsScope<'_>,
    ) -> JsResult<()> {
        if self.client.get().is_dialing() {
            // From `checkServerIdentity`: TLS 1.3 has not sent the client certificate yet.
            self.socket.get().release_held_flight();
        }
        match self.client.with_mut(Client::close) {
            Close::Nothing => Ok(()),
            Close::Socket => self.close_socket(uws::CloseCode::FastShutdown),
            Close::Retry(attempt) => {
                self.reconnect_timer.disarm();
                self.on_lost(this.into(), attempt, None)
            }
        }
    }

    // Both continue the `Bun.ModuleGraph` whose script set them, whoever's turn of the loop the
    // connection's events arrive in (and nothing, outside a graph).
    pub(crate) fn get_onconnect(&self, this_value: JsWrapper<'_, Self>) -> JSValue {
        js::onconnect_get_cached(this_value.to_js())
            .map_or(JSValue::UNDEFINED, JSValue::without_async_context)
    }
    pub(crate) fn set_onconnect(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        value: JsLocal<'_>,
    ) {
        let global = cx.global();
        js::onconnect_set_cached(
            this_value.to_js(),
            global,
            value.to_js().with_graph_context_if_needed(global),
        );
        self.claim_for(value.to_js(), this_value.into());
    }
    pub(crate) fn get_onclose(&self, this_value: JsWrapper<'_, Self>) -> JSValue {
        js::onclose_get_cached(this_value.to_js())
            .map_or(JSValue::UNDEFINED, JSValue::without_async_context)
    }
    pub(crate) fn set_onclose(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
        value: JsLocal<'_>,
    ) {
        let global = cx.global();
        js::onclose_set_cached(
            this_value.to_js(),
            global,
            value.to_js().with_graph_context_if_needed(global),
        );
        self.claim_for(value.to_js(), this_value.into());
    }

    fn claim_for(&self, handler: JSValue, object: Object<'_>) {
        if handler.is_callable() {
            self.client.with_mut(Client::claim);
        }
        self.update_poll_ref(object);
    }

    fn reset_connection_timeout(self: &RefPtr<Self>) {
        let ms = self.client.get().timeout_ms();
        self.timer.arm(self, ms, || self.clone());
    }

    pub(crate) fn on_connection_timeout(self: RefPtr<Self>) -> JsResult<()> {
        let ms = self.client.get().timeout_ms();
        if ms == 0 {
            return Ok(());
        }
        let (what, error) = if self.get_connected() {
            ("Idle", RedisError::IdleTimeout)
        } else {
            ("Connection", RedisError::ConnectionTimeout)
        };
        let message = format!("{what} timeout reached after {ms}ms");
        self.fail_for_now(valkey_error_to_js(
            &self.global_object,
            message.as_bytes(),
            error,
        ))
    }

    /// The script that created the client is gone: its `Bun.ModuleGraph` was disposed, or
    /// `bun test --isolate` retired its realm, whose context is the next file's too.
    fn context_stopped(&self, object: Object<'_>) -> bool {
        !self.vm.is_context_live(self.context)
            || (self.vm.test_isolation_enabled.get()
                && object.to_js().is_from_retired_test_isolation_realm())
    }

    pub(crate) fn reconnect(self: &RefPtr<Self>, object: Object<'_>) {
        // `connect()` does not wait for the retry.
        self.reconnect_timer.disarm();
        // The stop phase of a VM that is exiting would only have to close the socket again.
        if !self.vm.is_shutting_down()
            && let Some(attempt) = self.client.with_mut(Client::redial)
        {
            self.dial(object, attempt);
        }
    }

    /// Every command dials first, so none meets a client that never did.
    pub(crate) fn ensure_dialing(self: &RefPtr<Self>, object: Object<'_>) {
        if let Some(attempt) = self.client.with_mut(Client::claim_and_dial) {
            bun_core::hint::cold();
            self.dial(object, attempt);
        }
    }

    pub(crate) fn preconnect(self: &RefPtr<Self>, object: Object<'_>) {
        if let Some(attempt) = self.client.with_mut(Client::preconnect) {
            self.dial(object, attempt);
        }
    }

    fn dial(self: &RefPtr<Self>, object: Object<'_>, attempt: Attempt) {
        self.update_poll_ref(object);
        let hold = RefPtr::new(Hold::new(self, object));
        let dial = Dial {
            hold: hold.as_non_null(),
            attempt,
            failure: None,
        };
        let Err((hold, failure)) = self.open_socket(hold) else {
            self.dial.set(dial);
            return self.reset_connection_timeout();
        };
        self.client.with_mut(Client::dial_failed);
        // A turn later: `onclose` may dial, and fail the same way.
        let task = Box::new(ValkeyDeferredClose(hold, dial.attempt, failure));
        self.vm
            .event_loop()
            .enqueue_task(jsc::Task::from_boxed(task));
    }

    fn dial_failure(&self, message: &str) -> Strong {
        Strong::create(self.closed_error(message), &self.global_object)
    }

    fn open_socket(&self, hold: RefPtr<Hold>) -> Result<(), (RefPtr<Hold>, Option<Strong>)> {
        // What script of a disposed `Bun.ModuleGraph` starts does not start.
        if self.context_stopped(hold.object()) {
            return Err((hold, None));
        }

        let vm = self.vm;
        let loop_ = vm.uws_loop();
        let context = vm.context_of(self.context);
        let groups = vm.client_socket_groups_in(context);

        self.asked_server_identity.set(false);
        let default_ctx;
        let ssl_ctx: Option<&uws::SslCtx> = match &self.tls {
            valkey::TLS::None => None,
            valkey::TLS::Enabled => {
                default_ctx = crate::jsc_hooks::default_client_ssl_ctx(vm);
                Some(&default_ctx)
            }
            valkey::TLS::Custom(custom) => {
                let config = vm.tls_config((**custom).clone(), TlsRole::Client);
                let hash = config.content_hash();
                if !matches!(self._secure.get(), Some((built_from, _)) if *built_from == hash) {
                    let mut err = uws::create_bun_socket_error_t::none;
                    let ctx =
                        SSLContextCache::get_or_create_for_client(&config.as_usockets(), &mut err);
                    self._secure.set(ctx.map(|ctx| (hash, ctx)));
                }
                let Some((_, secure)) = self._secure.get() else {
                    let failure = self.dial_failure("Failed to create TLS context");
                    // Only the VM's termination fails a rejection, and that stays pending.
                    let _ = self.fail(failure.get());
                    return Err((hold, Some(failure)));
                };
                Some(secure)
            }
        };

        let target = self.address.target();
        let dialed = if ssl_ctx.is_some() {
            (groups.valkey_group::<true>(loop_)).connect::<_, true>(ssl_ctx, target, 0, hold)
        } else {
            (groups.valkey_group::<false>(loop_)).connect::<_, false>(None, target, 0, hold)
        };
        dialed.map_err(|hold| {
            let message = self.address.connect_error(bun_sys::last_error() as i32);
            (hold, message.map(|message| self.dial_failure(&message)))
        })
    }

    /// The close event has run when this returns; `Err` when it left a termination pending.
    fn close_socket(&self, code: uws::CloseCode) -> JsResult<()> {
        let socket = self.socket.get();
        if socket.is_closed() {
            return Ok(());
        }
        self.socket.detach();
        socket.close(code);
        // A TLS fast shutdown parks behind ciphertext that a peer that stopped reading never takes.
        if code == uws::CloseCode::FastShutdown && !socket.is_closed() {
            socket.close(uws::CloseCode::Failure);
        }
        if self.global_object.has_exception() {
            Err(bun_jsc::JsError::Thrown)
        } else {
            Ok(())
        }
    }

    /// A write dispatches no socket event.
    fn flush(&self) {
        let output = self.client.get().output();
        if output.is_empty() {
            return;
        }
        let wrote = self.socket.get().write(output);
        if wrote > 0 {
            self.client.with_mut(|client| client.wrote(wrote as usize));
        }
    }

    fn send_next_command(&self) {
        if self.client.with_mut(Client::advance) {
            AutoFlusher::register_deferred_microtask_with_type(self, self.vm);
        }
        self.flush();
    }

    fn start(&self) {
        self.client.with_mut(Client::start);
        self.flush();
    }

    /// What a command is rejected with outright, if it can neither be sent nor wait.
    pub(crate) fn rejection(&self, global: &JSGlobalObject) -> Option<JSValue> {
        let message = self.client.get().rejection()?;
        let error = RedisError::ConnectionClosed;
        Some(valkey_error_to_js(global, message.as_bytes(), error))
    }

    #[inline(never)]
    pub(crate) fn send<A: AsRef<[u8]>>(
        self: &RefPtr<Self>,
        this: JsWrapper<'_, Self>,
        global: &JSGlobalObject,
        name: &[u8],
        args: &[A],
        reply: Reply,
    ) -> JSValue {
        self.send_with(this, global, name, args, |client, promise| {
            client.send(name, args, reply, promise)
        })
    }

    pub(crate) fn send_subscribe(
        self: &RefPtr<Self>,
        this: JsWrapper<'_, Self>,
        global: &JSGlobalObject,
        channels: &[Name],
    ) -> JSValue {
        self.send_with(this, global, b"SUBSCRIBE", channels, |client, promise| {
            client.subscribe(channels, promise)
        })
    }

    fn send_with<A: AsRef<[u8]>>(
        self: &RefPtr<Self>,
        this: JsWrapper<'_, Self>,
        global: &JSGlobalObject,
        name: &[u8],
        args: &[A],
        send: impl FnOnce(&mut Client<PendingCommand>, PendingCommand) -> Sent,
    ) -> JSValue {
        let object = Object::from(this);
        self.ensure_dialing(object);

        let promise = JSPromiseStrong::init(global);
        let js_promise = promise.value();
        let span = self.begin_span(global, name, args);
        let pending = PendingCommand { promise, span };
        if let Some(error) = self.rejection(global) {
            let _ = pending.failed(global, error).reject(global, Ok(error));
        } else {
            match self.client.with_mut(|client| send(client, pending)) {
                Sent::Buffered => self.flush(),
                Sent::Batched => {
                    AutoFlusher::register_deferred_microtask_with_type(&**self, self.vm)
                }
                Sent::Queued => {}
            }
        }
        self.update_poll_ref(object);
        js_promise
    }

    #[inline]
    fn begin_span<A: AsRef<[u8]>>(
        &self,
        global: &JSGlobalObject,
        name: &[u8],
        args: &[A],
    ) -> NativeSpan {
        let digits = &mut bun_core::fmt::ItoaBuf::new();
        let connection = move || {
            let digits = digits;
            let (host, port) = match &self.address {
                valkey::Address::Unix(path) => (&**path, 0),
                valkey::Address::Host { host, port, .. } => (&**host, *port),
            };
            traced::ConnectionInfo {
                host,
                port,
                namespace: bun_core::fmt::itoa(digits, self.client.get().database()),
            }
        };
        traced::begin(global, traced::System::Redis, connection, |r| {
            let first = args.first().map_or(&b""[..], AsRef::as_ref);
            traced::describe_redis_command(r, name, first, args.len() > 1);
        })
    }

    fn read(self: &RefPtr<Self>, object: Object<'_>, data: &[u8]) {
        let socket = *self.socket.get().socket();
        let mut input = self.client.with_mut(|client| client.feed(data));
        while let Some(event) = self.client.with_mut(|client| client.next_event(&mut input)) {
            if let Err(err) = self.dispatch(object, event)
                && jsc::task::report_error_or_terminate(self.vm.global(), err).is_err()
            {
                return;
            }
            // Script closed this socket, and may have dialed the next: the rest is not for that one.
            if *self.socket.get().socket() != socket {
                return;
            }
            self.send_next_command();
        }
    }

    fn dispatch(
        self: &RefPtr<Self>,
        object: Object<'_>,
        event: Event<PendingCommand>,
    ) -> JsResult<()> {
        let global = &self.global_object;
        let _exit = match event {
            Event::Ignored | Event::Broken { .. } | Event::Busy(_) => None,
            _ => Some(self.vm.enter_event_loop_scope()),
        };
        match event {
            Event::Ignored | Event::PatternMessage => Ok(()),
            Event::Broken { message, error } => {
                debug!("failed: {}: {:?}", bstr::BStr::new(&message), error);
                self.fail(valkey_error_to_js(global, &message, error))
            }
            Event::Busy(message) => {
                let error = RedisError::ConnectionClosed;
                self.fail_for_now(valkey_error_to_js(global, &message, error))
            }
            Event::NotRestored { channel, message } => {
                let (channel, message) = (bstr::BStr::new(&channel), bstr::BStr::new(&message));
                let text = format!("Redis refused to subscribe to {channel:?} again: {message:?}");
                let text = create_utf8_for_js(global, text.as_bytes())?;
                let code = create_utf8_for_js(global, b"ERR_REDIS_SERVER_ERROR")?;
                global.emit_warning(text, JSValue::UNDEFINED, code, JSValue::UNDEFINED)
            }
            Event::Connected(mut hello) => self.on_connected(object, &mut hello),
            Event::Resolved {
                promise,
                mut value,
                reply,
            } => {
                if reply.refuses(&value) {
                    let error = binary_key_error(&mut value, global, reply);
                    let mut promise = match error {
                        Ok(error) => promise.failed(global, error),
                        Err(_) => promise.answered(),
                    };
                    return promise.reject(global, error);
                }
                let mut promise = promise.answered();
                let value = reply_to_js(&mut value, global, reply);
                promise.settle(global, value)
            }
            Event::Executed {
                promise,
                mut results,
            } => {
                let mut promise = promise.answered();
                promise.settle(global, results_to_js(&mut results, global))
            }
            Event::Rejected {
                promise,
                message,
                undo,
            } => {
                let mut promise = promise.refused(&message);
                let undone = object.undo(global, undo);
                let error = valkey_error_to_js(global, &message, RedisError::ServerError);
                let rejected = promise.reject(global, Ok(error));
                undone.and(rejected)
            }
            Event::Message(mut data) => self.on_message(object, &mut data),
            Event::Subscribed(acked) => {
                let count = object.subscription_count();
                self.on_acked(acked, JSValue::js_number(f64::from(count)))
            }
            Event::Unsubscribed(acked) => self.on_acked(acked, JSValue::UNDEFINED),
        }
    }

    fn on_acked(&self, acked: Acked<PendingCommand>, for_channel: JSValue) -> JsResult<()> {
        let global = &self.global_object;
        // Ahead of the microtasks that the caller's scope drains.
        self.send_next_command();
        match acked {
            Acked::Nobody => Ok(()),
            Acked::Channel(promise) => promise.answered().resolve(global, for_channel),
            Acked::Raw(promise, mut push) => promise
                .answered()
                .settle(global, resp_value_to_js(&mut push, global)),
        }
    }

    fn on_connected(
        self: &RefPtr<Self>,
        object: Object<'_>,
        hello: &mut RESPValue,
    ) -> JsResult<()> {
        // Now counting idle time, not connect time.
        self.reset_connection_timeout();
        // The channels to restore, ahead of the microtasks that the caller's scope drains.
        self.flush();

        let global_object = &self.global_object;
        let this_value = object.to_js();
        let hello = match resp_value_to_js(hello, global_object) {
            Ok(hello) => hello,
            Err(err) if global_object.has_pending_termination_exception() => return Err(err),
            Err(err) => {
                let exception = global_object.take_exception(err);
                let error = exception.to_error().unwrap_or(exception);
                self.connection_promise_returns_client.set(false);
                let rejected = match object.take_connection_promise(global_object).as_promise() {
                    Some(promise) => promise.reject(global_object, Ok(error)),
                    None => Ok(()),
                };
                let failed = self.fail(error);
                return rejected.and(failed);
            }
        };
        js::hello_set_cached(this_value, global_object, hello);
        if let Some(on_connect) = js::onconnect_get_cached(this_value).filter(|&it| is_handler(it))
        {
            global_object.queue_microtask(on_connect, &[this_value, hello]);
        }

        if let Some(promise) = object.take_connection_promise(global_object).as_promise() {
            let returns_client = self.connection_promise_returns_client.replace(false);
            promise.resolve(
                global_object,
                if returns_client { this_value } else { hello },
            )?;
        }
        Ok(())
    }

    /// A rejection fails once the VM's termination is pending; the rest still has to go.
    fn reject_all(&self, promises: Vec<PendingCommand>, error: JSValue) -> JsResult<()> {
        let mut result = Ok(());
        for promise in promises {
            let mut promise = promise.failed(&self.global_object, error);
            let rejected = promise.reject(&self.global_object, Ok(error));
            result = result.and(rejected);
        }
        result
    }

    fn closed_error(&self, message: &str) -> JSValue {
        let error = RedisError::ConnectionClosed;
        valkey_error_to_js(&self.global_object, message.as_bytes(), error)
    }

    fn fail(&self, error: JSValue) -> JsResult<()> {
        let Some(pending) = self.client.with_mut(Client::fail) else {
            return Ok(());
        };
        self.dial.fail(Strong::create(error, &self.global_object));
        let rejected = self.reject_all(pending, error);
        // The one code whose close event has run when the call returns.
        let closed = self.close_socket(uws::CloseCode::Failure);
        rejected.and(closed)
    }

    fn fail_for_now(&self, error: JSValue) -> JsResult<()> {
        if !self.client.with_mut(Client::abandon_handshake) {
            return self.fail(error);
        }
        self.dial.fail(Strong::create(error, &self.global_object));
        self.close_socket(uws::CloseCode::Failure)
    }

    fn on_lost(
        self: &RefPtr<Self>,
        object: Object<'_>,
        attempt: Attempt,
        failure: Option<&Strong>,
    ) -> JsResult<()> {
        let _update = UpdatePollRefOnDrop(self, object);
        AutoFlusher::unregister_deferred_microtask_with_type(&**self, self.vm);
        let owner_is_gone = self.context_stopped(object);
        let lost = self
            .client
            .with_mut(|client| client.lost(attempt, owner_is_gone));
        // It bounded the attempt that just ended.
        self.timer.disarm();
        let closed = || self.closed_error("Connection closed");
        match lost {
            Lost::ForGood {
                reason,
                pending,
                undo,
            } => {
                let undone = object.undo(&self.global_object, undo);
                let failure = || failure.map_or_else(closed, Strong::get);
                let error = match reason {
                    Reason::Requested => closed(),
                    Reason::Final => failure(),
                    Reason::RetriesUsedUp => {
                        let error = self.closed_error("Max reconnection attempts reached");
                        error.put_non_enumerable(&self.global_object, b"cause", failure());
                        error
                    }
                };
                self.reject_all(pending, error)?;
                undone?;
                self.on_closed(object, error)
            }
            Lost::Retry {
                delay_ms,
                in_flight,
                undo,
            } => {
                let undone = object.undo(&self.global_object, undo);
                if !in_flight.is_empty() {
                    self.reject_all(in_flight, closed())?;
                }
                undone?;
                debug!("reconnect in {}ms", delay_ms);
                self.reconnect_timer
                    .arm(self, delay_ms, || Hold::new(self, object));
                Ok(())
            }
        }
    }

    fn on_closed(&self, object: Object<'_>, error: JSValue) -> JsResult<()> {
        let global_object = &self.global_object;
        let this_value = object.to_js();
        if global_object.has_exception() {
            // `onclose` cannot be entered on top of what is already unwinding.
            return Err(bun_jsc::JsError::Thrown);
        }

        let _exit = self.vm.enter_event_loop_scope();

        if let Some(promise) = object.take_connection_promise(global_object).as_promise() {
            promise.reject(global_object, Ok(error))?;
        }
        if let Some(on_close) = js::onclose_get_cached(this_value).filter(|&it| is_handler(it)) {
            on_close.call(global_object, this_value, &[error])?;
        }
        Ok(())
    }

    /// For the VM's teardown, which closes sockets first. A collection finds neither timer armed.
    pub(crate) fn finalize(&self) {
        debug_assert!(self.dial.hold().is_none());
        self.timer.disarm();
        self.reconnect_timer.disarm();
    }

    pub(crate) fn memory_cost(&self) -> usize {
        self.client.get().memory_cost()
    }

    /// Keep the event loop alive, or don't keep it alive.
    fn update_poll_ref(&self, object: Object<'_>) {
        let client = self.client.get();
        let has_work = || client.has_commands() || object.subscription_count() > 0;
        let is_awaited = match client.awaited() {
            Awaited::No => false,
            Awaited::ByWorkOrBytes => has_work() || client.buffered_amount() > 0,
            Awaited::ByWorkOrHandlers => has_work() || object.has_handler(),
            Awaited::Yes => true,
        };
        if is_awaited {
            self.poll_ref.ref_(bun_io::js_vm_ctx());
        } else {
            self.poll_ref.unref(bun_io::js_vm_ctx());
        }
    }
}

// ───────────────────────────────────────────────────────────────────────────
// SocketHandler
// ───────────────────────────────────────────────────────────────────────────

struct UpdatePollRefOnDrop<'a>(&'a JSValkeyClient, Object<'a>);

impl Drop for UpdatePollRefOnDrop<'_> {
    fn drop(&mut self) {
        self.0.update_poll_ref(self.1);
    }
}

/// uWS socket-event handler for the Valkey client (kind = `.valkey[_tls]`).
pub(crate) struct SocketHandler<const SSL: bool>;

// Inherent associated types are unstable in Rust, so use a module-level alias
// and refer to it as `SocketType<SSL>` inside the impl.
type SocketType<'a, const SSL: bool> = uws::NewSocketHandler<'a, SSL>;

// SAFETY: the kinds of a Valkey client, and one field of `client`, which is set once. `on_open` only configures the socket and writes to it.
unsafe impl<const SSL: bool> uws::SocketOwner<SSL> for Hold {
    const KIND: uws::SocketKind = if SSL {
        uws::SocketKind::ValkeyTls
    } else {
        uws::SocketKind::Valkey
    };
    // No `on_end`: half-open sockets are not allowed, so the close event follows.
    const HAS_ON_END: bool = false;
    const HAS_ON_TIMEOUT: bool = false;

    type Handle = uws::AnySocket<'static>;
    fn socket(&self) -> &uws::AnySocketCell {
        &self.client.socket
    }

    fn dispatch_open(self: &RefPtr<Self>, s: uws::SocketWithOwner<Self, SSL>) {
        let client: &JSValkeyClient = &self.client;
        s.attach();
        SocketHandler::on_open(client, s.socket());
    }
    fn on_data(self: RefPtr<Self>, s: SocketType<SSL>, data: &[u8]) {
        SocketHandler::on_data(&self, s, data);
    }
    fn on_writable(self: RefPtr<Self>, s: SocketType<SSL>) {
        SocketHandler::on_writable(&self, s);
    }
    fn on_close(self: RefPtr<Self>, _: SocketType<SSL>, _: i32) {
        if let Some(dial) = self.client.dial.take() {
            fold(SocketHandler::<SSL>::on_close(&self, dial));
        }
    }
    fn on_connect_error(self: RefPtr<Self>, s: SocketType<SSL>, code: i32) {
        if let Some(dial) = self.client.dial.take() {
            fold(SocketHandler::on_connect_error(&self, dial, s, code));
        }
    }
    fn on_handshake(
        self: RefPtr<Self>,
        s: SocketType<SSL>,
        ok: i32,
        err: uws::us_bun_verify_error_t,
    ) {
        fold(SocketHandler::on_handshake(&self, s, ok, err));
    }
}

impl<const SSL: bool> SocketHandler<SSL> {
    fn on_open(this: &JSValkeyClient, socket: SocketType<SSL>) {
        if SSL {
            if this.tls.reject_unauthorized(this.vm) {
                socket.set_inline_reject();
            }
            // RFC 6066 section 3: an IP literal is not sent as SNI.
            let sni = Self::configured_hostname(this);
            if !sni.is_empty()
                && !bun_core::ip_address::is_ip_host(sni)
                // SAFETY: the socket has just opened, and `ssl` is used for one call.
                && let Some(ssl) = unsafe { socket.ssl_mut() }
            {
                ssl.set_servername(&bun_core::ZBox::from_bytes(sni));
            }
        }
        if !SSL {
            this.start();
        }
    }

    /// `on_handshake`'s name check, asked inside the handshake.
    pub(crate) fn server_identity(
        hold: &Hold,
        ssl: &mut boringssl::c::SSL,
    ) -> boringssl::ServerIdentity {
        let this = &hold.client;
        let rejects = this.tls.reject_unauthorized(this.vm)
            && js::check_server_identity_get_cached(hold.object().to_js()).is_none();
        let hostname = rejects.then(|| Self::configured_hostname(this));
        boringssl::server_identity(ssl, hostname)
    }

    /// The SNI and the name to match: `tls.serverName`, else the URL host. Empty for a unix socket with neither.
    fn configured_hostname(this: &JSValkeyClient) -> &[u8] {
        let hostname = match (this.tls.server_name(), &this.address) {
            (Some(server_name), _) => server_name,
            (None, valkey::Address::Host { host, .. }) => &host[..],
            (None, valkey::Address::Unix(_)) => b"",
        };
        // URL.host() keeps the brackets of an IPv6 literal ("[::1]"); without them it matches IP SAN entries.
        bun_core::ip_address::strip_ipv6_brackets(hostname)
    }

    fn fail_handshake_with_altname_error(this: &JSValkeyClient, hostname: &[u8]) -> JsResult<()> {
        let err = this
            .global_object
            .err(
                jsc::ErrorCode::TLS_CERT_ALTNAME_INVALID,
                format_args!(
                    "Hostname/IP does not match certificate's altnames: Host: {}",
                    bstr::BStr::new(hostname)
                ),
            )
            .to_js();
        Self::fail_handshake(this, err)
    }

    fn on_handshake(
        hold: &Hold,
        socket: SocketType<SSL>,
        success: i32,
        ssl_error: uws::us_bun_verify_error_t,
    ) -> JsResult<()> {
        debug!(
            "onHandshake: {} error={} reason={} code={}",
            success,
            ssl_error.error_no,
            bstr::BStr::new(
                ssl_error
                    .reason
                    .map_or(b"no reason" as &[u8], |reason| reason.to_cstr().to_bytes())
            ),
            bstr::BStr::new(
                ssl_error
                    .code
                    .map_or(b"no code" as &[u8], |code| code.to_cstr().to_bytes())
            ),
        );
        let this = &hold.client;
        // uSockets reports a handshake that our own close cut short.
        if this.client.get().is_ending() {
            return Ok(());
        }
        let handshake_success = success == 1;
        let _update = UpdatePollRefOnDrop(this, hold.object());
        if handshake_success {
            if this.tls.reject_unauthorized(this.vm) {
                // only reject the connection if reject_unauthorized == true
                if ssl_error.error_no != 0 {
                    // Certificate chain validation failed.
                    return Self::fail_handshake_with_verify_error(this, &ssl_error);
                }

                // Certificate chain is valid; verify the hostname matches the
                // certificate.
                let hostname = Self::configured_hostname(this);
                // SAFETY: the socket that reports its handshake is open, and both checks last use `ssl` before user code runs.
                let ssl = unsafe { socket.ssl_mut() };
                if let Some(callback) = js::check_server_identity_get_cached(hold.object().to_js())
                {
                    return Self::ask_about_identity(hold, callback, socket, ssl, hostname);
                }
                // With no `SSL*` there is no certificate to match: fail closed.
                let identity_ok = hostname.is_empty()
                    || ssl.is_some_and(|ssl| uws::check_server_identity(ssl, hostname));
                if !identity_ok {
                    return Self::fail_handshake_with_altname_error(this, hostname);
                }
            }
            this.start();
        } else if let Some(in_flight) = this.client.with_mut(Client::session_broke) {
            // uSockets closes the socket next. No scope: script sees these once it has.
            let global = &this.global_object;
            let error = crate::socket::uws_jsc::verify_error_to_js(&ssl_error, global);
            this.dial.fail(Strong::create(error, global));
            return this.reject_all(in_flight, error);
        } else if ssl_error.error_no == uws::us_bun_verify_error_t::HOSTNAME_MISMATCH {
            // The same check, made inside the handshake (`server_identity`).
            let hostname = Self::configured_hostname(this);
            return Self::fail_handshake_with_altname_error(this, hostname);
        } else if ssl_error.error_no == uws::us_bun_verify_error_t::PEER_DISCONNECTED {
            // How a full server looks over TLS.
            let error = crate::socket::uws_jsc::verify_error_to_js(&ssl_error, &this.global_object);
            let _exit = this.vm.enter_event_loop_scope();
            return this.fail_for_now(error);
        } else {
            // if we are here is because the server rejected us, and the error_no is the cause of
            // this no matter if reject_unauthorized is false, because we were disconnected by the
            // server
            return Self::fail_handshake_with_verify_error(this, &ssl_error);
        }
        Ok(())
    }

    /// `tls.checkServerIdentity` replaces the name check.
    fn ask_about_identity(
        hold: &Hold,
        callback: JSValue,
        socket: SocketType<SSL>,
        ssl: Option<&mut boringssl::c::SSL>,
        hostname: &[u8],
    ) -> JsResult<()> {
        let this = &hold.client;
        // A renegotiation, in which BoringSSL refuses another certificate.
        if this.asked_server_identity.replace(true) {
            return Ok(());
        }
        // As in Node, for a unix socket.
        let hostname: &[u8] = if hostname.is_empty() {
            b"localhost"
        } else {
            hostname
        };
        let socket = socket.into();
        let verdict = server_identity::check(&this.global_object, callback, socket, ssl, hostname);
        // It closed this socket, and may have dialed the next.
        if this.dial.hold() != Some(hold.into()) {
            return Ok(());
        }
        match verdict {
            Ok(()) => this.start(),
            Err(reason) => return Self::fail_handshake(this, reason.to_error().unwrap_or(reason)),
        }
        Ok(())
    }

    fn fail_handshake_with_verify_error(
        this: &JSValkeyClient,
        ssl_error: &uws::us_bun_verify_error_t,
    ) -> JsResult<()> {
        let ssl_js_value =
            crate::socket::uws_jsc::verify_error_to_js(ssl_error, &this.global_object);
        Self::fail_handshake(this, ssl_js_value)
    }

    fn fail_handshake(this: &JSValkeyClient, err_value: JSValue) -> JsResult<()> {
        let _exit = this.vm.enter_event_loop_scope();
        this.fail(err_value)
    }

    fn on_close(hold: &Hold, dial: Dial) -> JsResult<()> {
        debug!("Socket closed.");
        (hold.client).on_lost(hold.object(), dial.attempt, dial.failure.as_ref())
    }

    fn on_connect_error(
        hold: &Hold,
        mut dial: Dial,
        socket: SocketType<SSL>,
        code: i32,
    ) -> JsResult<()> {
        let this = &hold.client;
        let message = match socket.dns_error() {
            0 => this.address.connect_error(code),
            code => this.address.lookup_error(code),
        };
        if let Some(message) = message {
            dial.failure = Some(this.dial_failure(&message));
        }
        Self::on_close(hold, dial)
    }

    fn on_data(hold: &Hold, socket: SocketType<SSL>, data: &[u8]) {
        let (this, object) = (&hold.client, hold.object());
        debug_assert!(*this.socket.get().socket() == socket.socket);
        this.read(object, data);
        if this.get_connected() {
            this.reset_connection_timeout();
        }
        this.update_poll_ref(object);
    }

    fn on_writable(hold: &Hold, socket: SocketType<SSL>) {
        let this = &hold.client;
        debug_assert!(*this.socket.get().socket() == socket.socket);
        this.send_next_command();
        this.update_poll_ref(hold.object());
    }
}

// ───────────────────────────────────────────────────────────────────────────
// Options
// ───────────────────────────────────────────────────────────────────────────

/// `Parsed::username()` and `password()` give an empty string for what is not UTF-8.
fn decode_credential(
    global: &JSGlobalObject,
    name: &str,
    encoded: EncodedSlice<'_>,
) -> JsResult<Box<[u8]>> {
    let decoded = bun_url::PercentEncoding::decode_lenient_alloc(encoded.to_utf8().slice());
    if strings::is_valid_utf8(&decoded) {
        return Ok(decoded);
    }
    let message = format_args!(
        "The {name} in the Redis URL does not decode to UTF-8. Encode it with encodeURIComponent()."
    );
    Err(global.err(jsc::ErrorCode::INVALID_URI, message).throw())
}

// Parse JavaScript options into Valkey client options
#[derive(Default)]
struct Options {
    config: Config,
    tls: valkey::TLS,
    check_server_identity: Option<JSValue>,
}

impl Options {
    fn from_env() -> Options {
        let mut this = Options::default();
        this.config.enable_auto_pipelining =
            !bun_core::env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_REDIS_AUTO_PIPELINING
                .get()
                .unwrap_or(false);
        this
    }

    fn from_js(global_object: &JSGlobalObject, options_obj: JSValue) -> JsResult<Options> {
        let mut this = Options::from_env();

        if let Some(idle_timeout) =
            options_obj.get_optional_int::<u32>(global_object, "idleTimeout")?
        {
            this.config.idle_timeout_ms = idle_timeout;
        }

        if let Some(connection_timeout) =
            options_obj.get_optional_int::<u32>(global_object, "connectionTimeout")?
        {
            this.config.connection_timeout_ms = connection_timeout;
        }

        if let Some(auto_reconnect) =
            options_obj.get_if_property_exists(global_object, "autoReconnect")?
        {
            this.config.enable_auto_reconnect = auto_reconnect.to_boolean();
        }

        if let Some(max_retries) =
            options_obj.get_optional_int::<u32>(global_object, "maxRetries")?
        {
            this.config.max_retries = max_retries;
        }

        if let Some(enable_offline_queue) =
            options_obj.get_if_property_exists(global_object, "enableOfflineQueue")?
        {
            this.config.enable_offline_queue = enable_offline_queue.to_boolean();
        }

        if let Some(enable_auto_pipelining) =
            options_obj.get_if_property_exists(global_object, "enableAutoPipelining")?
        {
            this.config.enable_auto_pipelining = enable_auto_pipelining.to_boolean();
        }

        if let Some(tls) = options_obj.get_if_property_exists(global_object, "tls")? {
            if tls.is_boolean() || tls.is_undefined_or_null() {
                this.tls = if tls.to_boolean() {
                    valkey::TLS::Enabled
                } else {
                    valkey::TLS::None
                };
            } else if tls.is_object() {
                this.check_server_identity = server_identity::callback_of(global_object, tls)?
                    .map(|callback| callback.with_graph_context_if_needed(global_object));
                let options = TLSOptions::from_js(global_object, tls)?;
                let mut given = match ParsedTls::given(global_object, &options, TlsRole::Client)? {
                    Some(given) => given,
                    None if this.check_server_identity.is_some() => Default::default(),
                    None => {
                        return Err(
                            global_object.throw_invalid_argument_type("tls", "tls", "object")
                        );
                    }
                };
                given
                    .reject_unauthorized
                    .get_or_insert_with(|| global_object.bun_vm().get_tls_reject_unauthorized());
                this.tls = valkey::TLS::Custom(Box::new(given));
            } else {
                return Err(global_object.throw_invalid_argument_type(
                    "tls",
                    "tls",
                    "boolean or object",
                ));
            }
        }

        Ok(this)
    }
}

/// The close event of a dial that gave no socket.
pub(crate) struct ValkeyDeferredClose(RefPtr<Hold>, Attempt, Option<Strong>);

impl ValkeyDeferredClose {
    #[allow(clippy::boxed_local, reason = "reclaim point for the boxed task")]
    pub(crate) fn run(self: Box<Self>) {
        let Self(hold, attempt, failure) = *self;
        let this = &hold.client;
        // (A socket's close event arrives inside the client's context; so does this one.)
        let _context = this.vm.enter_context(this.context);
        fold(this.on_lost(hold.object(), attempt, failure.as_ref()));
    }
}

impl bun_event_loop::BoxedTask for ValkeyDeferredClose {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::ValkeyDeferredClose;
    /// The VM is going away: `on_lost` would run `onclose`.
    fn release_unrun(self: Box<Self>) {
        self.0.client.poll_ref.disable();
    }
    /// `run` enters the client's, stopped or not.
    fn context(&self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}
