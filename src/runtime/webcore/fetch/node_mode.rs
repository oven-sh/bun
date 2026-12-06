//! What `fetch` does differently when the executable was started as `node`.

use super::request_init::InitSources;
use bun_http::{Headers, ProxySettings};
use bun_http_types::ETag::HeaderEntryColumns as _;
use bun_jsc::{
    BuiltinName, JSGlobalObject, JSPropertyIterator, JSPropertyIteratorOptions, JSType, JSValue,
    JsResult,
};
use core::sync::atomic::Ordering;

#[inline]
pub(crate) fn is_on() -> bool {
    crate::cli::PRETEND_TO_BE_NODE.load(Ordering::Relaxed)
}

/// What `src/js/thirdparty/undici.ts` makes of a dispatcher.
pub(crate) struct Route {
    /// A `Bun.FetchSession`.
    pub(crate) session: JSValue,
    /// Of an `EnvHttpProxyAgent`, whose session names no proxy.
    pub(crate) proxies: Option<Box<ProxySettings>>,
}

/// The route of the request's `dispatcher`, or else of the global one.
#[cold]
pub(crate) fn route(global: &JSGlobalObject, sources: &InitSources<'_>) -> JsResult<Option<Route>> {
    let dispatcher = sources.object_member(|object| object.get(global, "dispatcher"))?;
    let holder = dispatcher
        .filter(|dispatcher| dispatcher.is_object())
        .unwrap_or_else(|| global.to_js_value());
    let Some(route) = holder
        .fast_get(global, BuiltinName::fetchRoute)?
        .filter(|route| route.is_object())
    else {
        return Ok(None);
    };
    let text = |name: &'static str| route.get_optional_slice(global, name);
    let (http, https, none) = (text("httpProxy")?, text("httpsProxy")?, text("noProxy")?);
    Ok(route.get(global, "session")?.map(|session| Route {
        session,
        proxies: ProxySettings::like_node(
            http.as_ref().map_or(b"", |text| text.slice()),
            https.as_ref().map_or(b"", |text| text.slice()),
            none.as_ref().map_or(b"", |text| text.slice()),
        ),
    }))
}

/// `Headers` forgets how the names were written. Asks only what answers without running code.
#[cold]
pub(crate) fn spell_names_as_given(
    global: &JSGlobalObject,
    headers: &mut Headers,
    given: JSValue,
) -> JsResult<()> {
    let mut spell = |spelling: &[u8]| {
        for name in headers.entries.items_name() {
            let name = &mut headers.buf[name.offset as usize..][..name.length as usize];
            if name.eq_ignore_ascii_case(spelling) {
                name.copy_from_slice(spelling);
            }
        }
    };
    if given.js_type() == JSType::Array {
        // The first spelling wins.
        for i in (0..given.get_length(global)? as u32).rev() {
            let pair = given.get_direct_index(global, i)?;
            if pair.is_cell() && pair.js_type() == JSType::Array {
                let name = pair.get_direct_index(global, 0)?;
                if name.is_string_literal() {
                    spell(name.to_utf8(global)?.slice());
                }
            }
        }
    } else if given.js_type() == JSType::FinalObject
        && let Some(object) = given.get_object()
    {
        let names = JSPropertyIterator::init(
            global,
            object,
            JSPropertyIteratorOptions {
                skip_empty_name: true,
                include_value: false,
                own_properties_only: true,
                ..Default::default()
            },
        )?;
        while let Some((name, _)) = names.next()? {
            spell(name.to_utf8().slice());
        }
    }
    Ok(())
}

#[cold]
pub(crate) fn add_default_headers(
    headers: &mut Headers,
    is_https: bool,
    body_is_string: bool,
    disable_decompression: bool,
) {
    let mut add = |name: &[u8], value: &[u8]| {
        if headers.get(name).is_none() {
            headers.append(name, value);
        }
    };
    if body_is_string {
        add(b"content-type", b"text/plain;charset=UTF-8");
    }
    add(b"accept", b"*/*");
    add(b"accept-language", b"*");
    add(b"sec-fetch-mode", b"cors");
    if bun_http::OVERRIDDEN_DEFAULT_USER_AGENT.get().is_none() {
        add(b"user-agent", b"node");
    }
    if !disable_decompression {
        add(
            b"accept-encoding",
            if is_https {
                b"br, gzip, deflate, zstd"
            } else {
                b"gzip, deflate"
            },
        );
    }
}
