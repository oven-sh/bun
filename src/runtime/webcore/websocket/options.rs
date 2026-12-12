//! The second argument of `new WebSocket()`.

use core::ffi::CStr;

use bun_core::String as BunString;
use bun_http::Headers;
use bun_http::ssl_config::SSLConfig;
use bun_http_jsc::headers_jsc::from_fetch_headers;
use bun_jsc::bindgen::{Callable, JsLocal, JsScope, Result};
use bun_jsc::fetch_headers::HeadersInit;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::webcore::DOMURL;
use bun_jsc::{HeadersRef, JSObject, JSValue, JsResult};
use bun_uws::TlsRole;

use super::client::ConnectedOptions;
use super::request::Proxy;
use crate::socket::ssl_config::ParsedTls;

/// `tls` or `proxy.tls`.
#[derive(Default)]
pub(super) struct TlsOptions {
    pub config: Option<Box<SSLConfig>>,
    pub rejects_unauthorized: Option<bool>,
}

pub(super) struct ProxyOptions {
    url: BunString,
    headers: Option<HeadersInit>,
    tls: Option<TlsOptions>,
}

pub(super) struct Options<'a> {
    pub protocols: Vec<BunString>,
    pub headers: Option<HeadersInit>,
    pub tls: TlsOptions,
    pub check_server_identity: Option<JsLocal<'a, Callable>>,
    pub proxy: Option<ProxyOptions>,
    pub proxy_check_server_identity: Option<JsLocal<'a, Callable>>,
    /// `Sec-WebSocket-Extensions` of the request.
    pub extensions: Option<BunString>,
    pub connected: ConnectedOptions,
}

impl Default for Options<'_> {
    fn default() -> Self {
        Self {
            protocols: Vec::new(),
            headers: None,
            tls: TlsOptions::default(),
            check_server_identity: None,
            proxy: None,
            proxy_check_server_identity: None,
            extensions: Some(BunString::static_(
                "permessage-deflate; client_max_window_bits",
            )),
            connected: ConnectedOptions::default(),
        }
    }
}

fn get<'a>(
    cx: &mut JsScope<'a>,
    object: JsLocal<'a, JSObject>,
    name: &'static str,
) -> JsResult<Option<JsLocal<'a>>> {
    Ok((object.get_option(cx, name)?).filter(|it| !it.is_undefined_or_null()))
}

/// `(DOMString or sequence<DOMString>)`
fn read_protocols<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsResult<Vec<BunString>> {
    if value.downcast::<JSObject>().is_none() {
        return Ok(vec![value.to_js().to_bun_string(cx.global())?]);
    }
    let mut protocols = Vec::new();
    value.try_for_each(cx, |cx, item| {
        let protocol = item.to_js().to_bun_string(cx.global())?;
        (protocols.try_reserve(1)).map_err(|_| cx.global().throw_out_of_memory())?;
        protocols.push(protocol);
        Ok(())
    })?;
    Ok(protocols)
}

fn read_tls<'a>(
    cx: &mut JsScope<'a>,
    tls: JsLocal<'a, JSObject>,
    name_of_callback: &'static CStr,
) -> JsResult<(TlsOptions, Option<JsLocal<'a, Callable>>)> {
    let rejects_unauthorized = (get(cx, tls, "rejectUnauthorized")?.map(JsLocal::to_js))
        .filter(|it| it.is_boolean())
        .map(JSValue::as_boolean);
    let config = ParsedTls::from_js(
        VirtualMachine::get(),
        cx.global(),
        tls.to_js(),
        TlsRole::Client,
    )?;
    let options = TlsOptions {
        config: config.or_none().map(Box::new),
        rejects_unauthorized,
    };
    let Some(callback) = get(cx, tls, "checkServerIdentity")? else {
        return Ok((options, None));
    };
    match callback.as_callable() {
        Some(callback) => Ok((options, Some(callback))),
        None => Err(cx.throw_invalid_arg_type(name_of_callback, c"function", callback)),
    }
}

/// The `connect` option of an `Agent` of src/js/thirdparty/undici.ts.
fn connect_options_of_dispatcher<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
) -> JsResult<Option<JsLocal<'a, JSObject>>> {
    let Some(dispatcher) = get(cx, options, "dispatcher")?.and_then(JsLocal::downcast::<JSObject>)
    else {
        return Ok(None);
    };
    let connect = dispatcher.get_option_by_symbol_for(cx, "::bunundiciconnect::")?;
    Ok(connect.and_then(JsLocal::downcast))
}

impl<'a> Options<'a> {
    /// `optional (DOMString or sequence<DOMString> or WebSocketOptions)`
    pub(super) fn from_argument(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsResult<Self> {
        let is_sequence = value.is_iterable(cx)?;
        match value.downcast() {
            Some(object) if !is_sequence => Self::from_object(cx, object),
            _ if value.is_undefined() => Ok(Self::default()),
            _ => Ok(Self {
                protocols: read_protocols(cx, value)?,
                ..Self::default()
            }),
        }
    }

    pub(super) fn from_object(
        cx: &mut JsScope<'a>,
        object: JsLocal<'a, JSObject>,
    ) -> JsResult<Self> {
        let mut options = Self::default();
        if let Some(headers) = get(cx, object, "headers")? {
            options.headers = Some(HeadersInit::from_js(cx, headers)?);
        }
        let protocols = match get(cx, object, "protocols")? {
            None => get(cx, object, "protocol")?,
            protocols => protocols,
        };
        if let Some(protocols) = protocols {
            options.protocols = read_protocols(cx, protocols)?;
        }
        let mut tls_is_of_dispatcher = false;
        if let Some(tls) = get(cx, object, "tls")?.and_then(JsLocal::downcast) {
            (options.tls, options.check_server_identity) =
                read_tls(cx, tls, c"tls.checkServerIdentity")?;
        } else if let Some(connect) = connect_options_of_dispatcher(cx, object)? {
            (options.tls, options.check_server_identity) =
                read_tls(cx, connect, c"connect.checkServerIdentity")?;
            tls_is_of_dispatcher = true;
        }
        // As in the `ws` package, `undefined` turns it off too.
        if (object.get_option(cx, "perMessageDeflate")?).is_some_and(|it| !it.to_boolean()) {
            options.extensions = None;
        }
        if let Some(proxy) = get(cx, object, "proxy")? {
            options.read_proxy(cx, proxy)?;
        }
        if tls_is_of_dispatcher && let Some(proxy) = &mut options.proxy {
            proxy.tls.get_or_insert_default();
        }
        Ok(options)
    }

    /// A string, a `URL` or `{ url, headers, tls }`.
    fn read_proxy(&mut self, cx: &mut JsScope<'a>, value: JsLocal<'a>) -> JsResult<()> {
        let mut proxy = ProxyOptions {
            url: BunString::EMPTY,
            headers: None,
            tls: None,
        };
        if value.as_string().is_some() {
            proxy.url = value.to_js().to_bun_string(cx.global())?;
        } else if let Some(url) = value.as_wrapper::<DOMURL>() {
            proxy.url = url.valid_href(&cx.heap)?.ok_or_else(|| {
                let error = cx.heap.syntax_error(format_args!("Invalid proxy URL: "));
                error.into_js_error(cx.global())
            })?;
        } else if let Some(object) = value.downcast() {
            if let Some(url) = get(cx, object, "url")? {
                proxy.url = url.to_usv_string(cx)?.to_js().to_bun_string(cx.global())?;
            }
            if let Some(headers) = get(cx, object, "headers")? {
                let list = HeadersRef::cast_as_init(cx.global(), headers.to_js());
                proxy.headers = Some(match list {
                    Some(list) => HeadersInit::copy_of(&list),
                    None => HeadersInit::from_js(cx, headers)?,
                });
            }
            let tls = get(cx, object, "tls")?.unwrap_or(JsLocal::UNDEFINED);
            if let Some(tls) = tls.downcast() {
                let (tls, callback) = read_tls(cx, tls, c"proxy.tls.checkServerIdentity")?;
                (proxy.tls, self.proxy_check_server_identity) = (Some(tls), callback);
            } else if tls.to_js() == JSValue::TRUE {
                proxy.tls = Some(TlsOptions::default());
            } else if tls.to_boolean() {
                return Err(cx.throw_invalid_arg_type(c"proxy.tls", c"object", tls));
            }
        }
        self.proxy = (!proxy.url.is_empty()).then_some(proxy);
        Ok(())
    }
}

impl ProxyOptions {
    pub(super) fn validate<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, Proxy> {
        let mut proxy = Proxy::new(&self.url, self.tls)
            .map_err(|refusal| cx.heap.syntax_error(format_args!("{refusal}")))?;
        proxy.headers = validate_headers(cx, self.headers)?;
        // It wins over the credentials in the URL, as in `fetch()`.
        if proxy.headers.get(b"proxy-authorization").is_some() {
            proxy.authorization = None;
        }
        Ok(proxy)
    }
}

pub(super) fn validate_headers<'a>(
    cx: &mut JsScope<'a>,
    init: Option<HeadersInit>,
) -> Result<'a, Headers> {
    let headers = init.map(|it| it.validate(&cx.heap)).transpose()?.flatten();
    Ok(from_fetch_headers(cx.global(), headers.as_deref(), None)?)
}
