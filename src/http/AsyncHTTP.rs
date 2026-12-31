use core::marker::PhantomData;
use core::mem::ManuallyDrop;
use core::ptr::NonNull;
use core::sync::atomic::{AtomicUsize, Ordering};

use bun_ast::{Loc, Log};
use bun_core::FeatureFlags;
use bun_core::MutableString;
use bun_core::UnwrapOrOom as _;
use bun_ptr::{AliasableBox, Unique, UniqueMut};
use bun_url::{ParsedURL, PercentEncoding, URL};
use std::borrow::Cow;

use bun_dotenv::Loader as DotEnvLoader;

use crate::headers::{self, Headers};
use crate::request_owner::no_owner;
use crate::{
    FetchRedirect, FinishedRequest, Flags, HTTPClient, HTTPRequestBody, HTTPVerboseLevel,
    InternalState, Method, MethodRef, Signals,
};
use crate::{HTTPClientResult, RequestOwner};

use crate::ssl_config::SharedPtr as SSLConfigSharedPtr;

bun_core::declare_scope!(AsyncHTTP, visible);

// Lifetime `'a` covers every borrowed input the caller hands in: `url`,
// the body's bytes, and `client.{header_buf,unix_socket_path,proxy,progress,signals}`.
pub struct AsyncHTTP<'a> {
    request_headers: headers::EntryList,
    pub request_body: HTTPRequestBody<'a>,
    method: MethodRef,
    /// The URL before redirects, set once a redirect is followed.
    original_url: Option<ParsedURL<'a>>,
    /// Set by the first attempt.
    original: Option<OriginalClientState<'a>>,
    /// Intrusive link for `UnboundedQueue(AsyncHTTP, .next)` in HTTPThread.
    /// Lifetime-erased (`'static`) — the queue mixes requests with unrelated
    /// borrow scopes; consumers never read borrowed fields through `next`.
    pub(crate) next: bun_threading::Link<AsyncHTTP<'static>>,

    pub client: HTTPClient<'a>,

    pub elapsed: u64,
}

/// What an attempt changes in `client`, besides what `AsyncHTTP` has a field for.
#[derive(Clone, Copy)]
struct OriginalClientState<'a> {
    flags: Flags,
    remaining_redirect_count: i8,
    unix_socket_path: &'a [u8],
}

bun_core::intrusive_field!(AsyncHTTP<'static>, next: bun_threading::Link<Self>);

// SAFETY: the fields that only the HTTP thread may use are `None` or empty outside a request attempt, `signals` points
// to atomics, and the owner is `Send`.
unsafe impl Send for AsyncHTTP<'static> {}

pub(crate) static ACTIVE_REQUESTS_COUNT: AtomicUsize = AtomicUsize::new(0);
pub static MAX_SIMULTANEOUS_REQUESTS: AtomicUsize = AtomicUsize::new(256);

// ──────────────────────────────────────────────────────────────────────────
// helpers
// ──────────────────────────────────────────────────────────────────────────

/// Read the HTTP-thread monotonic timer in nanoseconds.
#[inline]
fn http_thread_timer_read() -> u64 {
    crate::http_thread().timer.elapsed().as_nanos() as u64
}

/// A CR, LF or NUL ends the header line that a configured value (token, OTP, user agent) is written into as is.
pub fn breaks_header_line(value: &[u8]) -> bool {
    bun_core::strings::contains_any(value, b"\r\n\0")
}

/// The `Basic <b64(user:pass)>` credentials for a URL's userinfo, as sent in
/// `Authorization` / `Proxy-Authorization`. `None` when the URL has no
/// userinfo, or (logged) when it does not percent-decode.
pub fn basic_authorization(url: &URL<'_>) -> Option<Vec<u8>> {
    if url.username.is_empty() && url.password.is_empty() {
        return None;
    }

    let username = match PercentEncoding::decode_alloc(url.username) {
        Ok(u) => u,
        Err(err) => {
            bun_core::scoped_log!(AsyncHTTP, "failed to decode URL username: {:?}", err);
            return None;
        }
    };

    let password = match PercentEncoding::decode_alloc(url.password) {
        Ok(p) => p,
        Err(err) => {
            bun_core::scoped_log!(AsyncHTTP, "failed to decode URL password: {:?}", err);
            return None;
        }
    };
    let mut auth: Vec<u8> = Vec::with_capacity(username.len() + 1 + password.len());
    auth.extend_from_slice(&username);
    auth.push(b':');
    auth.extend_from_slice(&password);

    let size = bun_base64::encode_len_from_size(auth.len());
    let mut buf = vec![0u8; size + b"Basic ".len()];
    let encoded_len = bun_base64::encode(&mut buf[b"Basic ".len()..], &auth);
    buf[..b"Basic ".len()].copy_from_slice(b"Basic ");
    buf.truncate(b"Basic ".len() + encoded_len);
    Some(buf)
}

/// Construct an `HTTPClient` with all defaults except the supplied fields.
/// `HTTPClient` has no `Default` (it has a `Drop` impl with side-effects), so
/// this is the single place that enumerates the field set.
fn make_client<'a>(
    method: MethodRef,
    url: ParsedURL<'a>,
    header_entries: headers::EntryList,
    header_buf: Cow<'a, [u8]>,
    signals: Signals<'a>,
    proxy_headers: Option<Headers>,
    redirect_type: FetchRedirect,
) -> HTTPClient<'a> {
    HTTPClient {
        owner: no_owner(),
        async_http_id: crate::ASYNC_HTTP_ID_MONOTONIC.fetch_add(1, Ordering::Relaxed),
        holds_slot: false,
        method,
        header_entries,
        header_buf,
        url,
        prev_url: None,
        verbose: HTTPVerboseLevel::None,
        // Note: DEFAULT_REDIRECT_COUNT (= 127) is crate-private in lib.rs;
        // duplicated as a literal here.
        remaining_redirect_count: 127,
        allow_retry: false,
        h2_retries: 0,
        redirect_type,
        progress: None,
        flags: Flags::default(),
        is_streaming_response_body: false,
        idle_timeout_seconds: None,
        state: InternalState::default(),
        tls_props: None,
        tls_props_before_redirect: None,
        custom_ssl_ctx: None,
        if_modified_since: Default::default(),
        proxy: None,
        proxy_headers,
        proxy_authorization: None,
        proxy_tunnel: None,
        carrier: crate::Carrier::None,
        pending_h2: None,
        signals,
        unix_socket_path: b"",
        compress: None,
        compressed_request_body: Vec::new(),
        compressed_body_len: 0,
        pool: crate::PoolOptions::default(),
        tracing: None,
    }
}

// ──────────────────────────────────────────────────────────────────────────
// load_env
// ──────────────────────────────────────────────────────────────────────────

pub fn load_env(logger: &Log, env: &DotEnvLoader) {
    if let Some(max_http_requests) = env.get(b"BUN_CONFIG_MAX_HTTP_REQUESTS") {
        // Note: env vars are bytes — never round-trip through &str.
        let max: u16 = match bun_core::parse_int::<u16>(max_http_requests, 10) {
            Ok(v) => v,
            Err(_) => {
                logger
                    .add_error_fmt(
                        None,
                        Loc::EMPTY,
                        format_args!(
                            "BUN_CONFIG_MAX_HTTP_REQUESTS value \"{}\" is not a valid integer between 1 and 65535",
                            bstr::BStr::new(max_http_requests),
                        ),
                    );
                return;
            }
        };
        if max == 0 {
            logger.add_warning_fmt(
                None,
                Loc::EMPTY,
                format_args!(
                    "BUN_CONFIG_MAX_HTTP_REQUESTS value must be a number between 1 and 65535"
                ),
            );
            return;
        }
        MAX_SIMULTANEOUS_REQUESTS.store(usize::from(max), Ordering::Relaxed);
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Options
// ──────────────────────────────────────────────────────────────────────────

#[derive(Default)]
pub struct Options<'a> {
    pub proxy_settings: Option<crate::ProxySettings<'a>>,
    pub proxy_headers: Option<Headers>,
    pub signals: Option<Signals<'a>>,
    pub unix_socket_path: Option<&'a [u8]>,
    pub disable_timeout: Option<bool>,
    /// Per-request idle timeout override in seconds; see
    /// `HTTPClient::idle_timeout_seconds`.
    pub idle_timeout_seconds: Option<core::ffi::c_uint>,
    pub verbose: Option<HTTPVerboseLevel>,
    pub disable_keepalive: Option<bool>,
    pub disable_decompression: Option<bool>,
    pub max_redirects: Option<u8>,
    pub reject_unauthorized: Option<bool>,
    pub tls_props: Option<SSLConfigSharedPtr>,
    pub compress: Option<crate::compress_body::CompressOption>,
    pub pool: crate::PoolOptions,
    pub bypass_pool: bool,
}

// ──────────────────────────────────────────────────────────────────────────
// impl AsyncHTTP — basic state
// ──────────────────────────────────────────────────────────────────────────

impl<'a> AsyncHTTP<'a> {
    /// Accessor for the global concurrent-request cap. Returned as a static
    /// so callers can `.load()` / `.store()` directly.
    #[inline]
    pub fn max_simultaneous_requests() -> &'static core::sync::atomic::AtomicUsize {
        &MAX_SIMULTANEOUS_REQUESTS
    }

    /// The TLS options that the last hop was to connect with, to its server or to its proxy.
    pub fn tls_props_of_last_hop(&self) -> Option<&SSLConfigSharedPtr> {
        let client = &self.client;
        let connects_with_tls =
            client.url.get().is_https() || client.http_proxy().is_some_and(URL::is_https);
        client.tls_props.as_ref().filter(|_| connects_with_tls)
    }

    /// The URL before redirects.
    pub fn original_url(&self) -> &URL<'_> {
        let client = &self.client;
        let replaced = self.original_url.as_ref().or(client.prev_url.as_ref());
        replaced.unwrap_or(&client.url).get()
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Preconnect
// ──────────────────────────────────────────────────────────────────────────

/// `tls_props` is what the request this is for will pass: a pooled socket is only taken by a request with the same one.
pub fn preconnect(href: Cow<'static, [u8]>, tls_props: Option<SSLConfigSharedPtr>) {
    if !FeatureFlags::IS_FETCH_PRECONNECT_SUPPORTED {
        return;
    }

    crate::http_thread::init(&Default::default());

    let url = match href {
        Cow::Borrowed(href) => URL::parse(href).into(),
        Cow::Owned(href) => ParsedURL::parse(href),
    };
    let mut async_http = AsyncHTTP::init(
        Method::GET,
        url,
        headers::EntryList::default(),
        Cow::default(),
        b"",
        FetchRedirect::Manual,
        Options {
            tls_props,
            ..Default::default()
        },
    );
    async_http.client.flags.is_preconnect_only = true;
    crate::HTTPThread::schedule([async_http.with_owner(no_owner())]);
}

// ──────────────────────────────────────────────────────────────────────────
// impl AsyncHTTP — init
// ──────────────────────────────────────────────────────────────────────────

impl<'a> AsyncHTTP<'a> {
    /// `method` is a verb, or a [`MethodRef`] whose token is in `headers_buf`.
    #[inline]
    pub fn init(
        method: impl Into<MethodRef>,
        url: ParsedURL<'a>,
        headers: headers::EntryList,
        headers_buf: Cow<'a, [u8]>,
        request_body: &'a [u8],
        redirect_type: FetchRedirect,
        options: Options<'a>,
    ) -> Box<AsyncHTTP<'a>> {
        Self::init_with_method(
            method.into(),
            url,
            headers,
            headers_buf,
            request_body,
            redirect_type,
            options,
        )
    }

    fn init_with_method(
        method: MethodRef,
        url: ParsedURL<'a>,
        headers: headers::EntryList,
        headers_buf: Cow<'a, [u8]>,
        request_body: &'a [u8],
        redirect_type: FetchRedirect,
        options: Options<'a>,
    ) -> Box<AsyncHTTP<'a>> {
        let client = make_client(
            method,
            url,
            // Note: the same `headers` value goes in both `AsyncHTTP.request_headers`
            // and `client.header_entries`; `MultiArrayList` owns its allocation, so clone here.
            headers.clone().unwrap_or_oom(),
            headers_buf,
            options.signals.unwrap_or_default(),
            options.proxy_headers,
            redirect_type,
        );

        let mut this = Box::new(AsyncHTTP {
            request_headers: headers,
            request_body: HTTPRequestBody::Bytes(request_body),
            method,
            original_url: None,
            original: None,
            next: bun_threading::Link::new(),
            client,
            elapsed: 0,
        });
        if let Some(val) = options.unix_socket_path {
            this.client.unix_socket_path = val;
        }
        if let Some(val) = options.disable_timeout {
            this.client.flags.disable_timeout = val;
        }
        if let Some(val) = options.idle_timeout_seconds {
            this.client.idle_timeout_seconds = Some(val);
        }
        if let Some(val) = options.verbose {
            this.client.verbose = val;
        }
        if let Some(val) = options.disable_decompression {
            this.client.flags.disable_decompression = val;
        }
        if let Some(val) = options.max_redirects {
            this.client.remaining_redirect_count = (val.min(126) + 1) as i8;
        }
        if let Some(val) = options.disable_keepalive {
            this.client.flags.disable_keepalive = val;
        }
        if let Some(val) = options.reject_unauthorized {
            this.client.flags.reject_unauthorized = val;
        }
        if let Some(val) = options.tls_props {
            this.client.tls_props = Some(val);
        }
        this.client.compress = options.compress;
        this.client.proxy = options.proxy_settings.map(crate::Proxy::new);
        this.client.resolve_proxy();
        this.client.pool = options.pool;
        if options.bypass_pool {
            this.client.flags.pool_bypass = crate::PoolBypass::NotThisHop;
        }
        this
    }

    /// Construct an `AsyncHTTP` for a synchronous request driven via
    /// [`send_sync`].
    ///
    /// Borrowed inputs (`url`, `headers_buf`, `request_body`)
    /// are tied to lifetime `'a` and must outlive the returned value — in
    /// practice they live on the calling stack frame and the request is driven
    /// to completion via `send_sync` before that frame returns.
    pub fn init_sync(
        method: Method,
        url: URL<'a>,
        headers: headers::EntryList,
        headers_buf: &'a [u8],
        request_body: &'a [u8],
        proxy_settings: Option<crate::ProxySettings<'a>>,
        redirect_type: FetchRedirect,
    ) -> Box<AsyncHTTP<'a>> {
        Self::init(
            method,
            url.into(),
            headers,
            headers_buf.into(),
            request_body,
            redirect_type,
            Options {
                proxy_settings,
                ..Options::default()
            },
        )
    }
}

// ──────────────────────────────────────────────────────────────────────────
// send_sync
// ──────────────────────────────────────────────────────────────────────────

/// The request and the result of a blocking send.
struct SyncResultSlot {
    slot: bun_threading::Guarded<Option<(Box<AsyncHTTP<'static>>, HTTPClientResult<'static>)>>,
    cv: bun_threading::Condvar,
}

impl SyncResultSlot {
    fn new() -> SyncResultSlot {
        SyncResultSlot {
            slot: bun_threading::Guarded::new(None),
            cv: bun_threading::Condvar::new(),
        }
    }

    fn wait(&self) {
        let mut slot = self.slot.lock();
        while slot.is_none() {
            self.cv.wait_guarded(&mut slot);
        }
    }

    fn into_inner(mut self) -> (Box<AsyncHTTP<'static>>, HTTPClientResult<'static>) {
        self.slot.get_mut().take().expect("waited for")
    }
}

/// Zero-sized; the pointer to it is the address of a [`SyncResultSlot`].
struct SyncOwner(PhantomData<&'static SyncResultSlot>);

impl RequestOwner for SyncOwner {
    /// `init_sync` sets no streaming signal.
    fn on_progress(self: UniqueMut<'_, Self>, _: HTTPClientResult<'_>) {
        unreachable!("one result");
    }

    fn on_finish(self: Unique<Self>, request: FinishedRequest, result: HTTPClientResult<'_>) {
        debug_assert!(result.body.is_empty());
        // SAFETY: `send_and_wait` cannot return before the lock is released.
        let this = unsafe { &*self.as_ptr().cast::<SyncResultSlot>() };
        let mut slot = this.slot.lock();
        *slot = Some((request, result.without_borrowed_body()));
        this.cv.notify_one();
    }
}

fn send_and_wait<'a>(requests: impl Iterator<Item = Box<AsyncHTTP<'a>>>, slots: &[SyncResultSlot]) {
    crate::http_thread::init(&Default::default());
    crate::HTTPThread::schedule(slots.iter().zip(requests).map(|(slot, request)| {
        // SAFETY: this function returns only after every request has finished. `SyncOwner` is zero-sized, so the
        // `Unique` aliases no bytes of `slot`.
        unsafe {
            core::mem::transmute::<Box<AsyncHTTP<'a>>, Box<AsyncHTTP<'static>>>(request).with_owner(
                Unique::<SyncOwner>::from_raw(core::ptr::from_ref(slot).cast_mut().cast()),
            )
        }
    }));
    slots.iter().for_each(SyncResultSlot::wait);
}

impl<'a> AsyncHTTP<'a> {
    pub fn send_sync(
        self: Box<Self>,
        response_buffer: &mut MutableString,
    ) -> crate::Result<crate::HTTPResponseMetadata> {
        let (_, result) = self.send_sync_for_result(response_buffer)?;
        result.into_metadata()
    }

    /// Like `send_sync`, but returns what the caller needs to decide whether to retry, and to do so.
    pub fn send_sync_for_result(
        self: Box<Self>,
        response_buffer: &mut MutableString,
    ) -> crate::Result<(Box<Self>, HTTPClientResult<'static>)> {
        // `InFlightRequest::connect` sends any other scheme over plain TCP (`fetch("host:port/path")` relies on it); no blocking caller means that.
        if !self.original_url().has_http_like_protocol() {
            return Err(crate::Error::UnsupportedProtocol);
        }
        let slot = SyncResultSlot::new();
        send_and_wait(core::iter::once(self), core::slice::from_ref(&slot));
        let (request, mut result) = slot.into_inner();
        result.body_into(&mut response_buffer.list);
        Ok((request, result))
    }

    /// Sends the requests side by side. The results are in the same order.
    pub fn send_all_sync(
        requests: impl ExactSizeIterator<Item = Box<Self>>,
    ) -> impl Iterator<Item = HTTPClientResult<'static>> {
        let slots: Vec<SyncResultSlot> =
            (0..requests.len()).map(|_| SyncResultSlot::new()).collect();
        send_and_wait(requests, &slots);
        slots.into_iter().map(|slot| slot.into_inner().1)
    }
}

/// Owns a request until its last result. What `HTTPClient::carrier` names holds it between events.
#[must_use]
pub(crate) struct InFlightRequest {
    // A drop leaks it, because `HttpThread::in_flight` points to it until `finish`.
    http: ManuallyDrop<AliasableBox<AsyncHTTP<'static>>>,
    unfinished: AssertNotDropped,
}

struct AssertNotDropped;

impl Drop for AssertNotDropped {
    fn drop(&mut self) {
        debug_assert!(false, "a request was dropped without its last result");
    }
}

impl core::ops::Deref for InFlightRequest {
    type Target = HTTPClient<'static>;
    fn deref(&self) -> &Self::Target {
        &self.http.client
    }
}

impl core::ops::DerefMut for InFlightRequest {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.http.client
    }
}

impl InFlightRequest {
    pub(crate) fn start(http: Box<AsyncHTTP<'static>>) {
        let mut this = Self::new(http.into());
        let in_flight = &mut crate::http_thread().in_flight;
        in_flight.put(this.async_http_id, this.http.as_non_null());
        this.http.on_start();
        this.connect();
    }

    /// `finish` panics unless `http` is in `HttpThread::in_flight`.
    pub(crate) fn new(http: AliasableBox<AsyncHTTP<'static>>) -> Self {
        Self {
            http: ManuallyDrop::new(http),
            unfinished: AssertNotDropped,
        }
    }

    fn into_inner(self) -> AliasableBox<AsyncHTTP<'static>> {
        let _ = ManuallyDrop::new(self.unfinished);
        ManuallyDrop::into_inner(self.http)
    }

    pub(crate) fn into_non_null(self) -> NonNull<AsyncHTTP<'static>> {
        self.into_inner().into_non_null()
    }

    /// See [`crate::HTTPClientResult::left_transport`].
    pub(crate) fn release_request_body(&mut self) {
        self.http.request_body = HTTPRequestBody::Bytes(b"");
        self.state.request_body = bun_ptr::RawSlice::EMPTY;
        self.state.original_request_body = HTTPRequestBody::Bytes(b"");
        self.compressed_request_body = Vec::new();
    }

    /// Stores the first hop's URL as `original_url`. The URL of a later hop is freed.
    pub(crate) fn release_prev_url(&mut self) {
        let prev_url = self.prev_url.take();
        if self.http.original_url.is_none() {
            self.http.original_url = prev_url;
        }
    }

    /// Until the next resume.
    pub(crate) fn hold(self) {
        debug_assert!(matches!(self.carrier, crate::Carrier::None));
        crate::http_thread().held.put(self.async_http_id, self);
    }

    pub(crate) fn take_held(async_http_id: u64) -> Self {
        let held = &mut crate::http_thread().held;
        let this = held.fetch_swap_remove(&async_http_id);
        release_past_peak(held);
        this.expect("a request with no carrier is held").1
    }

    pub(crate) fn fail(mut self, err: crate::Error) {
        self.record_failure(err);
        self.finish();
    }

    /// Moves the request to its owner with the last result.
    pub(crate) fn finish(mut self) {
        self.trace_request_stage();
        if self.state.flags.has_body_ahead_of_failure {
            self.send_partial_result();
        }
        self.hold_slot(false);

        let in_flight = &mut crate::http_thread().in_flight;
        let removed = in_flight.swap_remove(&self.async_http_id);
        assert!(removed, "in flight");
        release_past_peak(in_flight);
        let mut this = self.into_inner().into_box();
        this.elapsed = http_thread_timer_read().saturating_sub(this.elapsed);
        bun_core::scoped_log!(AsyncHTTP, "finish: {:?}", this.elapsed);

        let mut result = this.client.to_result();
        if result.is_success() {
            result.body_owned = core::mem::take(&mut this.client.state.decoded_body.list);
        }

        // Release HTTP-thread resources before another thread gets the request.
        this.client.carrier = crate::Carrier::None;
        this.client.proxy_tunnel = None;
        this.client.custom_ssl_ctx = None;
        this.client.state = InternalState::default();

        this.client.take_owner().on_finish(this, result);
    }
}

fn release_past_peak<V>(map: &mut bun_collections::ArrayHashMap<u64, V>) {
    if map.capacity() > 10_000 && map.count() < 100 {
        map.shrink_and_free(map.count());
    }
}

impl HTTPClient<'_> {
    /// Taking a slot back never waits: the request is already under way.
    pub(crate) fn hold_slot(&mut self, hold: bool) {
        if core::mem::replace(&mut self.holds_slot, hold) == hold {
            return;
        }
        if hold {
            ACTIVE_REQUESTS_COUNT.fetch_add(1, Ordering::Relaxed);
            return;
        }
        let active_requests = ACTIVE_REQUESTS_COUNT.fetch_sub(1, Ordering::Relaxed);
        debug_assert!(active_requests > 0);
        if crate::http_thread().has_unstarted_tasks()
            && active_requests <= MAX_SIMULTANEOUS_REQUESTS.load(Ordering::Relaxed)
        {
            crate::HTTPThread::wakeup();
        }
    }
}

impl AsyncHTTP<'static> {
    pub(crate) fn release_at_shutdown(mut self: Box<Self>) {
        let owner = self.client.take_owner();
        drop(self);
        owner.on_shutdown();
    }
}

// ──────────────────────────────────────────────────────────────────────────
// start
// ──────────────────────────────────────────────────────────────────────────

impl<'a> AsyncHTTP<'a> {
    fn on_start(&mut self) {
        self.client.hold_slot(true);

        match self.original {
            Some(original) => self.reset_for_retry(original),
            None => {
                self.original = Some(OriginalClientState {
                    flags: self.client.flags,
                    remaining_redirect_count: self.client.remaining_redirect_count,
                    unix_socket_path: self.client.unix_socket_path,
                });
            }
        }

        if let Some(proxy) = self.client.http_proxy() {
            self.client.proxy_authorization = basic_authorization(proxy);
        }

        self.elapsed = http_thread_timer_read();

        let body = match self.request_body {
            // Stays for the next attempt.
            HTTPRequestBody::Bytes(bytes) => HTTPRequestBody::Bytes(bytes),
            _ => core::mem::replace(&mut self.request_body, HTTPRequestBody::Bytes(b"")),
        };
        self.client.begin_attempt(body);
    }

    /// Restores `client` to its state before the first attempt.
    fn reset_for_retry(&mut self, original: OriginalClientState<'a>) {
        let client = &mut self.client;
        client.method = self.method;
        let prev_url = client.prev_url.take();
        if let Some(original_url) = self.original_url.take().or(prev_url) {
            client.url = original_url;
        }
        // Cloned from `request_headers` in `init`, and it only shrinks.
        assert!(client.header_entries.capacity() >= self.request_headers.len());
        client.header_entries.clear_retaining_capacity();
        (client.header_entries).append_list_assume_capacity(&self.request_headers);
        client.flags = original.flags;
        client.remaining_redirect_count = original.remaining_redirect_count;
        if let Some(tls_props) = client.tls_props_before_redirect.take() {
            client.tls_props = Some(tls_props);
        }
        client.resolve_proxy();
        client.proxy_authorization = None;
        client.unix_socket_path = original.unix_socket_path;
        client.allow_retry = false;
        client.h2_retries = 0;
        client.compressed_request_body = Vec::new();
        client.compressed_body_len = 0;
    }
}
