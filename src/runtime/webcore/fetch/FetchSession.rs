//! `Bun.FetchSession`: connection settings shared by the `fetch()` calls that
//! name it (`fetch(url, { session })`), and the keep-alive pool they share.

use core::cell::Cell;
use core::sync::atomic::{AtomicU64, Ordering};

use bun_core::Tag as BunStringTag;
use bun_http::{self as http, Headers};
use bun_http_jsc::headers_jsc::from_fetch_headers;
use bun_jsc::bindgen::{JsLocal, JsScope, JsStructure, JsWrapper};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    self as jsc, JSGlobalObject, JSValue, JsCell, JsError, JsRef, JsResult, URLJsc as _,
};
use bun_ptr::RefPtr;
use bun_url::HttpScheme;
use bun_uws::TlsRole;

use super::request_init::HeadersInit;
use crate::generated_bindgen::ssl_config::TLSOptions;
use crate::socket::ssl_config::ParsedTls;

pub(crate) use crate::generated_bindgen::fetch_session::js_FetchSession as js;

/// `proxy` as given to `fetch()` or to a session. Absent means "inherit".
#[derive(Clone)]
pub(crate) enum ProxyOption {
    /// `proxy: false`: connect directly, whatever the environment says.
    Direct,
    Explicit {
        href: Box<[u8]>,
        headers: Option<Headers>,
        /// `false` sends every request through the proxy, `NO_PROXY` or not.
        respect_no_proxy: bool,
    },
    /// undici's `EnvHttpProxyAgent`.
    PerScheme {
        /// Empty for none.
        http: Box<[u8]>,
        https: Box<[u8]>,
        /// `None` is that of the environment of the request.
        no_proxy: Option<Box<[u8]>>,
        headers: Option<Headers>,
        /// A scheme without a proxy gets the one that a request without a dispatcher gets.
        falls_back_to_env: bool,
    },
}

/// `tls` as given to `fetch()` or to a session.
pub(crate) struct TlsOption {
    pub(crate) given: Option<http::ssl_config::Builder>,
    pub(crate) reject_unauthorized: Option<bool>,
    pub(crate) check_server_identity: Option<JSValue>,
}

/// `given`, and the defaults of this moment for what it leaves out.
pub(crate) fn resolve_tls(
    vm: &VirtualMachine,
    given: http::ssl_config::Builder,
) -> http::ssl_config::SharedPtr {
    http::ssl_config::global_registry::intern(vm.tls_config(given, TlsRole::Client))
}

pub(crate) fn parse_tls(global: &JSGlobalObject, tls: JSValue) -> JsResult<TlsOption> {
    let mut parsed = TlsOption {
        given: None,
        reject_unauthorized: None,
        check_server_identity: None,
    };
    if let Some(reject) = tls.get(global, "rejectUnauthorized")? {
        if let Some(reject) = reject.get_boolean() {
            parsed.reject_unauthorized = Some(reject);
        } else if reject.is_number() {
            parsed.reject_unauthorized = Some(reject.to_int32() != 0);
        }
    }
    if let Some(callback) = tls.get(global, "checkServerIdentity")? {
        if callback.is_cell() && callback.is_callable() {
            parsed.check_server_identity = Some(callback);
        } else if !callback.is_null() {
            return Err(global.throw_invalid_property_type_value(
                b"tls.checkServerIdentity",
                b"function",
                callback,
            ));
        }
    }
    // `tls: {}` is a request without TLS options.
    parsed.given = ParsedTls::given(global, &TLSOptions::from_js(global, tls)?, TlsRole::Client)?;
    Ok(parsed)
}

fn proxy_href(global: &JSGlobalObject, value: JSValue) -> JsResult<Box<[u8]>> {
    let href = jsc::URL::href_from_js(value, global)?;
    if href.tag() == BunStringTag::Dead {
        return Err(global
            .err(
                jsc::ErrorCode::INVALID_ARG_VALUE,
                format_args!("fetch() proxy URL is invalid"),
            )
            .throw());
    }
    Ok(href.to_owned_slice().into_boxed_slice())
}

fn invalid_proxy(global: &JSGlobalObject, proxy_arg: JSValue) -> JsError {
    global.throw_invalid_argument_type_value2(
        "proxy",
        "a string, a URL, an object with a \"url\", or false",
        proxy_arg,
    )
}

/// What a `proxy` value says.
pub(crate) enum ProxyArg {
    /// `undefined`, `null` or `""`: the caller's default applies.
    Absent,
    /// Names no proxy, such as a number or an object without `url`.
    Unusable,
    Policy(ProxyOption),
}

pub(crate) fn parse_proxy(global: &JSGlobalObject, proxy_arg: JSValue) -> JsResult<ProxyArg> {
    if let Some(enabled) = proxy_arg.get_boolean() {
        // `true` names no proxy; treating it as "inherit" would go direct
        // wherever the environment has none.
        if enabled {
            return Err(invalid_proxy(global, proxy_arg));
        }
        return Ok(ProxyArg::Policy(ProxyOption::Direct));
    }
    // A URL instance has no `.url` own property; treat it as its href.
    let is_url_instance = proxy_arg.is::<bun_jsc::webcore::DOMURL>();
    if is_url_instance || (proxy_arg.is_string() && proxy_arg.get_length(global)? > 0) {
        return Ok(ProxyArg::Policy(ProxyOption::Explicit {
            href: proxy_href(global, proxy_arg)?,
            headers: None,
            respect_no_proxy: true,
        }));
    }
    if proxy_arg.is_undefined_or_null() || proxy_arg.is_string() {
        return Ok(ProxyArg::Absent);
    }
    if !proxy_arg.is_object() {
        return Ok(ProxyArg::Unusable);
    }
    let Some(url_arg) = proxy_arg.get(global, "url")? else {
        return Ok(ProxyArg::Unusable);
    };
    if url_arg.is_undefined_or_null() {
        return Ok(ProxyArg::Unusable);
    }
    // `href_from_js` accepts a string or a `URL` and is the sole validator.
    let href = proxy_href(global, url_arg)?;
    let headers = parse_proxy_headers(global, proxy_arg)?;
    let respect_no_proxy = proxy_arg
        .get_boolean_strict(global, "respectNoProxy")?
        .unwrap_or(true);
    Ok(ProxyArg::Policy(ProxyOption::Explicit {
        href,
        headers,
        respect_no_proxy,
    }))
}

fn parse_proxy_headers(global: &JSGlobalObject, proxy_arg: JSValue) -> JsResult<Option<Headers>> {
    if let Some(headers) = proxy_arg.get(global, "headers")?
        && !headers.is_undefined_or_null()
        && let Some(headers) = HeadersInit::from_js(global, headers)?
    {
        return from_fetch_headers(global, Some(headers.get()), None).map(Some);
    }
    Ok(None)
}

/// https://github.com/nodejs/undici/blob/v7.30.3/lib/dispatcher/env-http-proxy-agent.js#L26-L38
fn parse_proxy_per_scheme(global: &JSGlobalObject, options: JSValue) -> JsResult<ProxyOption> {
    let string = |name: &'static str| -> JsResult<Option<Box<[u8]>>> {
        Ok(match options.get(global, name)? {
            Some(value) => Some(value.to_bun_string(global)?.to_owned_slice().into()),
            None => None,
        })
    };
    let (http, https, no_proxy) = (string("http")?, string("https")?, string("noProxy")?);
    let headers = parse_proxy_headers(global, options)?;
    let falls_back_to_env = options.get_boolean_strict(global, "fallsBackToEnv")? == Some(true);
    let env = global.bun_vm().env_loader();
    let from_env = |scheme| env.scheme_proxy(scheme).unwrap_or_default().into();
    let http: Box<[u8]> = http.unwrap_or_else(|| from_env(HttpScheme::Http));
    let https: Box<[u8]> = https.unwrap_or_else(|| from_env(HttpScheme::Https));
    Ok(ProxyOption::PerScheme {
        https: if https.is_empty() {
            http.clone()
        } else {
            https
        },
        http,
        no_proxy,
        headers,
        falls_back_to_env,
    })
}

#[derive(Default)]
pub(crate) struct SessionTls {
    given: Option<http::ssl_config::Builder>,
    /// `given` resolved at a `tls_defaults_version()`.
    resolved: JsCell<Option<(u64, http::ssl_config::SharedPtr)>>,
    reject_unauthorized: Option<bool>,
}

impl From<TlsOption> for SessionTls {
    fn from(parsed: TlsOption) -> Self {
        Self {
            given: parsed.given,
            resolved: JsCell::new(None),
            reject_unauthorized: parsed.reject_unauthorized,
        }
    }
}

impl SessionTls {
    fn ssl_config(&self, vm: &VirtualMachine) -> Option<http::ssl_config::SharedPtr> {
        let given = self.given.as_ref()?;
        let version = vm.tls_defaults_version();
        if let Some((resolved_at, config)) = self.resolved.get()
            && *resolved_at == version
        {
            return Some(config.clone());
        }
        let config = resolve_tls(vm, given.clone());
        self.resolved.set(Some((version, config.clone())));
        Some(config)
    }

    /// False for `rejectUnauthorized: false` alone: a connection made without it only checks more.
    fn is_needed(&self) -> bool {
        (self.given.as_ref()).is_some_and(|given| given.requires_custom_request_ctx)
            || self.reject_unauthorized == Some(true)
    }

    pub(crate) fn for_peer(&self, vm: &VirtualMachine) -> http::PeerTls {
        http::PeerTls {
            props: (self.ssl_config(vm)).or_else(|| crate::socket::http_client_defaults(vm)),
            reject_unauthorized: (self.reject_unauthorized)
                .unwrap_or_else(|| vm.get_tls_reject_unauthorized()),
        }
    }
}

/// What the session of an undici dispatcher has, and no `new Bun.FetchSession()`.
pub(crate) struct DispatcherOptions {
    pub(crate) proxy_tls: Option<SessionTls>,
    /// For a target behind a proxy, in place of the session's `tls`.
    pub(crate) tunneled_tls: Option<SessionTls>,
    pub(crate) pins_origin: bool,
}

static NEXT_POOL_ID: AtomicU64 = AtomicU64::new(1);

#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct FetchSession {
    pool: http::PoolOptions,
    keep_alive: bool,
    tls: SessionTls,
    proxy: Option<ProxyOption>,
    unix: Box<[u8]>,
    dispatcher: Option<Box<DispatcherOptions>>,
    /// Whether a request ever named this session, so its pool can hold sockets.
    used: Cell<bool>,
    /// The wrapper. Strong while a `SessionHold` exists: a request parks its
    /// socket in this session's pool, and collecting the session closes the pool.
    pub(crate) this_value: JsRef,
    /// The wrapper and each `SessionHold` hold a ref.
    ref_count: Cell<u32>,
    /// Armed in the context whose script made the session: the connections its pool keeps
    /// alive are that context's, and close with it. (The session itself stays usable.)
    abort_handle: bun_jsc::AbortHandleOf<Self>,
}

bun_jsc::impl_abort_handle_owner!(FetchSession, abort_handle, |this, _cause| {
    // SAFETY: trait contract: `this` is live (dropping it drops the handle).
    unsafe { &*this }.close()
});

/// One request's hold on its session, from the moment `fetch()` reads the
/// `session` option: the option is a property of `init`, so nothing else keeps
/// the wrapper alive while the rest of `init` is read. JS thread only.
pub(crate) struct SessionHold(RefPtr<FetchSession>);

impl SessionHold {
    pub(crate) fn from_js(global: &JSGlobalObject, value: JSValue) -> JsResult<SessionHold> {
        let Some(session) = js::ref_from_js(value) else {
            return Err(global.throw_invalid_arguments(format_args!(
                "fetch: 'session' must be a Bun.FetchSession"
            )));
        };
        session.used.set(true);
        if session.is_only_hold() {
            session.this_value.upgrade(global);
        }
        Ok(SessionHold(session))
    }

    fn session(&self) -> &FetchSession {
        &self.0
    }

    pub(crate) fn pool(&self) -> http::PoolOptions {
        self.session().pool
    }
    pub(crate) fn keep_alive(&self) -> bool {
        self.session().keep_alive
    }
    pub(crate) fn ssl_config(&self, vm: &VirtualMachine) -> Option<http::ssl_config::SharedPtr> {
        self.session().tls.ssl_config(vm)
    }
    pub(crate) fn reject_unauthorized(&self) -> Option<bool> {
        self.session().tls.reject_unauthorized
    }
    pub(crate) fn proxy(&self) -> Option<&ProxyOption> {
        self.session().proxy.as_ref()
    }
    pub(crate) fn unix(&self) -> &[u8] {
        &self.session().unix
    }
    pub(crate) fn check_server_identity(&self) -> Option<JSValue> {
        js::check_server_identity_get_cached(self.session().this_value.try_get()?)
    }
    pub(crate) fn needs_tls_options(&self) -> bool {
        let is_needed = |tls: &Option<SessionTls>| tls.as_ref().is_some_and(SessionTls::is_needed);
        self.session().tls.is_needed()
            || self.check_server_identity().is_some()
            || (self.dispatcher())
                .is_some_and(|it| is_needed(&it.proxy_tls) || is_needed(&it.tunneled_tls))
    }
    pub(crate) fn tunneled_check_server_identity(&self) -> Option<JSValue> {
        js::tunneled_check_server_identity_get_cached(self.session().this_value.try_get()?)
    }
    pub(crate) fn make_refusal(&self) -> Option<JSValue> {
        js::make_refusal_get_cached(self.session().this_value.try_get()?)
    }
    pub(crate) fn dispatcher(&self) -> Option<&DispatcherOptions> {
        self.session().dispatcher.as_deref()
    }
    pub(crate) fn lookup(&self) -> Option<JSValue> {
        js::lookup_get_cached(self.session().this_value.try_get()?)
    }
}

impl Drop for SessionHold {
    fn drop(&mut self) {
        let session = self.session();
        if session.is_only_hold() {
            session.this_value.downgrade();
        }
    }
}

impl FetchSession {
    /// True when one `SessionHold` and the wrapper hold the refs, or two holds after VM teardown finalized the wrapper.
    fn is_only_hold(&self) -> bool {
        self.ref_count.get() == 2
    }

    fn new(cx: &mut JsScope<'_>) -> Box<Self> {
        let mut this = Box::new(FetchSession {
            pool: http::PoolOptions {
                id: NEXT_POOL_ID.fetch_add(1, Ordering::Relaxed),
                idle_timeout_ms: 0,
                max_idle_sockets: 0,
            },
            keep_alive: true,
            tls: SessionTls::default(),
            proxy: None,
            unix: Box::default(),
            dispatcher: None,
            used: Cell::new(false),
            this_value: JsRef::empty(),
            ref_count: Cell::new(1),
            abort_handle: bun_jsc::AbortHandle::for_owner::<FetchSession>(),
        });
        // SAFETY: a heap allocation at its final address; its `Drop` (with the last ref, or when
        // the options are refused) disarms the handle.
        unsafe {
            bun_jsc::AbortHandle::arm_owner(&raw mut *this, cx.js_thread().context());
        }
        this
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        init: JsLocal<'a>,
    ) -> JsResult<JsWrapper<'a, Self>> {
        let mut this = Self::new(cx);
        let check_server_identity = Self::parse_options(&mut this, cx.global(), init.to_js())?;

        let this_value = structure.create(&cx.heap, RefPtr::from(this));
        this_value.set_js_ref_weak();
        if let Some(callback) = check_server_identity {
            js::check_server_identity_set_cached(this_value.to_js(), cx.global(), callback);
        }
        Ok(this_value)
    }

    /// `options` is a `SessionOptions` of `thirdparty/undici.ts`.
    pub(crate) fn for_dispatcher(cx: &mut JsScope<'_>, options: JSValue) -> JsResult<JSValue> {
        let mut this = Self::new(cx);
        let global = cx.global();
        let check_server_identity = Self::parse_options(&mut this, global, options)?;
        let tls = |name: &'static str| match options.get(global, name)? {
            Some(tls) => parse_tls(global, tls).map(Some),
            None => Ok(None),
        };
        let (proxy_tls, tunneled_tls) = (tls("proxyTls")?, tls("tunneledTls")?);
        let tunneled_check_server_identity =
            (tunneled_tls.as_ref()).and_then(|tls| tls.check_server_identity);
        this.dispatcher = Some(Box::new(DispatcherOptions {
            proxy_tls: proxy_tls.map(Into::into),
            tunneled_tls: tunneled_tls.map(Into::into),
            pins_origin: options.get_boolean_strict(global, "pinsOrigin")? == Some(true),
        }));
        if let Some(proxies) = options.get(global, "proxyPerScheme")? {
            this.proxy = Some(parse_proxy_per_scheme(global, proxies)?);
        }
        let lookup = options.get(global, "lookup")?;
        let make_refusal = options.get(global, "makeRefusal")?;
        if lookup.is_some() || check_server_identity.is_some() {
            // Many programs make an agent for each request: https://github.com/nodejs/undici/blob/v7.30.3/lib/dispatcher/client.js#L253
            this.pool.idle_timeout_ms = 4000;
        } else {
            // The pool compares all the other options.
            this.pool = http::PoolOptions::default();
        }

        let this_value = js::create(&cx.heap, RefPtr::from(this));
        this_value.set_js_ref_weak();
        let (this_value, global) = (this_value.to_js(), cx.global());
        if let Some(callback) = check_server_identity {
            js::check_server_identity_set_cached(this_value, global, callback);
        }
        if let Some(callback) = tunneled_check_server_identity {
            js::tunneled_check_server_identity_set_cached(this_value, global, callback);
        }
        if let Some(lookup) = lookup {
            js::lookup_set_cached(this_value, global, lookup);
        }
        if let Some(make_refusal) = make_refusal {
            js::make_refusal_set_cached(this_value, global, make_refusal);
        }
        Ok(this_value)
    }

    /// Returns `tls.checkServerIdentity`, which the JS wrapper holds.
    fn parse_options(
        this: &mut Self,
        global: &JSGlobalObject,
        options: JSValue,
    ) -> JsResult<Option<JSValue>> {
        let vm = global.bun_vm();
        let mut check_server_identity = None;
        if options.is_undefined_or_null() {
            return Ok(None);
        }
        if !options.is_object() {
            return Err(global
                .throw_invalid_arguments(format_args!("FetchSession: options must be an object")));
        }

        if let Some(tls) = options.get(global, "tls")? {
            if tls.is_object() {
                let parsed = parse_tls(global, tls)?;
                check_server_identity = parsed.check_server_identity;
                this.tls = parsed.into();
            } else if !tls.is_undefined_or_null() {
                return Err(global.throw_invalid_arguments(format_args!(
                    "FetchSession: 'tls' must be an object"
                )));
            }
        }

        if let Some(proxy) = options.get(global, "proxy")? {
            match parse_proxy(global, proxy)? {
                ProxyArg::Policy(policy) => this.proxy = Some(policy),
                ProxyArg::Absent => {}
                ProxyArg::Unusable => return Err(invalid_proxy(global, proxy)),
            }
        }

        if let Some(unix) = options.get(global, "unix")? {
            if let Some(path) = super::parse_unix(vm, global, unix)? {
                this.unix = path;
            } else if !unix.is_undefined_or_null() {
                return Err(global.throw_invalid_arguments(format_args!(
                    "FetchSession: 'unix' must be a non-empty string"
                )));
            }
        }
        if !this.unix.is_empty() && matches!(this.proxy, Some(ProxyOption::Explicit { .. })) {
            return Err(global.throw_invalid_arguments(format_args!(
                "FetchSession: cannot use a proxy with a unix socket"
            )));
        }

        if let Some(keep_alive) = options.get(global, "keepAlive")? {
            if let Some(keep_alive) = keep_alive.get_boolean() {
                this.keep_alive = keep_alive;
            } else if keep_alive.is_object() {
                if let Some(seconds) = positive_number(global, keep_alive, "idleTimeout")? {
                    this.pool.idle_timeout_ms = (seconds.ceil() as u32).saturating_mul(1000);
                }
                if let Some(count) = keep_alive.get(global, "maxIdleSockets")? {
                    const FIELD_NAME: &[u8] = b"keepAlive.maxIdleSockets";
                    // `validate_integer_range` takes NaN for the default.
                    if count.get_number().is_some_and(f64::is_nan) {
                        return Err(global.throw_range_error(
                            f64::NAN,
                            jsc::RangeErrorOptions {
                                field_name: FIELD_NAME,
                                min: 1,
                                max: i64::from(u16::MAX),
                                ..Default::default()
                            },
                        ));
                    }
                    this.pool.max_idle_sockets = global.validate_integer_range::<u16>(
                        count,
                        this.pool.max_idle_sockets,
                        bun_jsc::IntegerRange {
                            min: 1,
                            max: i128::from(u16::MAX),
                            field_name: FIELD_NAME,
                        },
                    )?;
                }
            } else if !keep_alive.is_undefined_or_null() {
                return Err(global.throw_invalid_arguments(format_args!(
                    "FetchSession: 'keepAlive' must be a boolean or an object"
                )));
            }
        }

        Ok(check_server_identity)
    }

    /// `fetch` bound to this session, so it can be handed to anything that
    /// takes a `fetch` function.
    pub(crate) fn get_fetch(
        &self,
        this_value: JsWrapper<'_, Self>,
        cx: &mut JsScope<'_>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let target = jsc::JSFunction::create(
            global,
            "fetch",
            crate::generated_bindgen::fetch::Bun__Fetch__sessionFetch,
            1,
            Default::default(),
        );
        target.bind(
            global,
            this_value.to_js(),
            &bun_core::String::static_("fetch"),
            1.0,
            &[],
        )
    }

    /// Close this session's idle keep-alive connections. Requests in flight
    /// finish, and the session stays usable.
    pub(crate) fn close(&self) {
        let has_own_pool = self.pool.id != http::PoolOptions::default().id;
        if has_own_pool && self.used.get() && http::http_thread::is_initialized() {
            http::HTTPThread::schedule_pool_close(self.pool.id);
        }
    }

    pub(crate) fn finalize(&self) {
        self.close();
    }
}

/// `keepAlive[name]` as a finite number above zero; `undefined` is absent.
fn positive_number(
    global: &JSGlobalObject,
    keep_alive: JSValue,
    name: &'static str,
) -> JsResult<Option<f64>> {
    let Some(value) = keep_alive.get(global, name)? else {
        return Ok(None);
    };
    if value.is_undefined() {
        return Ok(None);
    }
    let number = value.get_number().unwrap_or(f64::NAN);
    if !(number.is_finite() && number > 0.0) {
        return Err(global.throw_invalid_arguments(format_args!(
            "FetchSession: 'keepAlive.{name}' must be a positive number"
        )));
    }
    Ok(Some(number))
}
