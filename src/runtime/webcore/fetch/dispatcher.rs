//! The `dispatcher` option of `fetch()`. `thirdparty/undici.ts` says which session a dispatcher stands for.

use core::mem::MaybeUninit;
use core::sync::atomic::{AtomicBool, Ordering};

use bun_core::{String as BunString, ZBox};
use bun_http::HTTPThread;
use bun_http::lookup::Resolved;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope};
use bun_jsc::webcore::GlobalScope;
use bun_jsc::{CommonString, JSGlobalObject, JSObject, JSValue, JsResult, StringJsc as _};
use bun_sys::posix::sockaddr_storage;

use super::fetch_session::{FetchSession, SessionHold};
use crate::cli::arguments::Bun__Node__ProcessNoWarnings;
use crate::socket::socket_address::Bun__parseIpAddress;
use crate::webcore::Request;

pub(crate) use super::fetch_without_dispatcher;

pub(crate) fn set_resolver<'a>(heap: &JsHeap<'a>, resolver: JsLocal<'a, JSObject>) {
    GlobalScope::set_dispatcher_resolver(heap, resolver);
}

pub(crate) fn set_global<'a>(heap: &JsHeap<'a>, dispatcher: Option<JsLocal<'a, JSObject>>) {
    GlobalScope::set_global_dispatcher(heap, dispatcher);
}

pub(crate) fn create_session<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> JsResult<JSValue> {
    FetchSession::for_dispatcher(cx.default_realm(), options.to_js())
}

pub(crate) fn answer_lookup(
    cx: &mut JsScope<'_>,
    id: u64,
    addresses: Option<Vec<BunString>>,
    local_address: Option<&[u8]>,
) -> JsResult<()> {
    let Some(addresses) = addresses else {
        HTTPThread::schedule_lookup_answer(id, None);
        return Ok(());
    };
    let resolved = || {
        let addresses = (addresses.iter())
            .map(|address| parse_address(address.to_utf8().slice()))
            .collect::<Option<_>>()?;
        let local = match local_address {
            Some(address) => Some(parse_address(address)?),
            None => None,
        };
        Resolved::new(addresses, local.as_ref())
    };
    let Some(resolved) = resolved() else {
        return Err((cx.global()).throw_invalid_arguments(format_args!("Invalid IP address")));
    };
    HTTPThread::schedule_lookup_answer(id, Some(resolved));
    Ok(())
}

/// What `net.isIP()` takes. The shorthands of `inet_aton` would name another address than script has checked.
fn parse_address(address: &[u8]) -> Option<sockaddr_storage> {
    if !bun_core::ip_address::is_ip_host(address) {
        return None;
    }
    let address = ZBox::from_bytes(address);
    let mut parsed = MaybeUninit::uninit();
    let is_parsed = Bun__parseIpAddress(Some(address.as_zstr().into()), 0, Some(&mut parsed)) != 0;
    // SAFETY: written unless it returned 0.
    is_parsed.then(|| unsafe { parsed.assume_init() })
}

/// The one that `object` carries as a Request, else its `dispatcher` member.
pub(crate) fn member(global: &JSGlobalObject, object: JSValue) -> JsResult<Option<JSValue>> {
    if object.is::<Request>()
        && let Some(carried) = Request::dispatcher(object)
    {
        return Ok(Some(carried));
    }
    let member = object.get_common_string(global, CommonString::FetchOptionDispatcher)?;
    Ok(member.filter(|value| value.is_object()))
}

/// Of `setGlobalDispatcher()`, unless it makes no difference.
pub(crate) fn global_dispatcher(global: &JSGlobalObject) -> Option<JSValue> {
    JsScope::of(global, |cx| {
        GlobalScope::global_dispatcher(&cx.heap).map(JsLocal::to_js)
    })
}

pub(crate) enum Route {
    Session(SessionHold),
    /// The request goes out as it does without a dispatcher.
    Plain,
    /// So it does not take the place of the global one.
    NotADispatcher,
}

pub(crate) fn route_of(
    global: &JSGlobalObject,
    dispatcher: JSValue,
    href: &BunString,
) -> JsResult<Route> {
    let resolver = JsScope::of(global, |cx| {
        GlobalScope::dispatcher_resolver(&cx.heap).map(JsLocal::to_js)
    });
    let Some(resolver) = resolver else {
        if (dispatcher.get(global, "dispatch")?).is_some_and(|it| it.is_callable()) {
            warn_about_dispatch();
        }
        return Ok(Route::Plain);
    };
    let arguments = [dispatcher, href.to_js(global)?];
    let route = resolver.call_for_running_script(global, JSValue::UNDEFINED, &arguments)?;
    // `undefined`, which a VM that is stopping returns without a call, is refused as a session.
    Ok(match route.get_boolean() {
        Some(true) => Route::Plain,
        Some(false) => Route::NotADispatcher,
        None => Route::Session(SessionHold::from_js(global, route)?),
    })
}

/// Keep in sync with thirdparty/undici.ts
#[repr(i32)]
#[derive(Clone, Copy)]
pub(crate) enum Refusal {
    Origin,
    ProxyAuthorization,
    S3Stream,
}

impl Refusal {
    /// What `fetch()` rejects with. `session` is a dispatcher's.
    #[cold]
    pub(crate) fn to_js(self, global: &JSGlobalObject, session: &SessionHold) -> JsResult<JSValue> {
        let make_refusal = session.make_refusal().expect("set by for_dispatcher");
        let refusal = JSValue::js_number_from_int32(self as i32);
        make_refusal.call_for_running_script(global, JSValue::UNDEFINED, &[refusal])
    }
}

/// Not a process warning: what emits one would be compiled into every program that names `fetch` or `Request`.
#[cold]
fn warn_about_dispatch() {
    static HAS_WARNED: AtomicBool = AtomicBool::new(false);
    if HAS_WARNED.swap(true, Ordering::Relaxed)
        || Bun__Node__ProcessNoWarnings.load(Ordering::Relaxed)
        || bun_core::env_var::NODE_NO_WARNINGS.get() == Some(b"1")
    {
        return;
    }
    bun_core::warn!(
        "[BUN_UNDICI_DISPATCH_IGNORED] The \"dispatch()\" of an undici dispatcher does not apply in Bun."
    );
}
