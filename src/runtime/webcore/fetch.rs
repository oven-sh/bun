pub(crate) fn fetch_type_error_string(value: bun_jsc::JSValue) -> &'static str {
    if value.is_undefined() {
        "fetch() expects a string, but received Undefined"
    } else if value.is_null() {
        "fetch() expects a string, but received Null"
    } else if value.is_boolean() {
        "fetch() expects a string, but received Boolean"
    } else if value.is_number() {
        "fetch() expects a string, but received Number"
    } else if value.is_symbol() {
        "fetch() expects a string, but received Symbol"
    } else if value.is_big_int() {
        "fetch() expects a string, but received BigInt"
    } else if value.is_string_literal() {
        "fetch() expects a string, but received String"
    } else {
        "fetch() expects a string, but received Object"
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Re-export: FetchTasklet lives in ./fetch/FetchTasklet.rs
// ──────────────────────────────────────────────────────────────────────────

#[path = "fetch/FetchTasklet.rs"]
pub(crate) mod fetch_tasklet;

#[path = "fetch/FetchTrace.rs"]
pub(crate) mod fetch_trace;

#[path = "fetch/FetchRequestBodySink.rs"]
pub(crate) mod fetch_request_body_sink;
pub(crate) use self::fetch_request_body_sink::FetchRequestBodySink;

#[path = "fetch/compress_body.rs"]
pub(crate) mod compress_body;

#[path = "fetch/FetchSession.rs"]
pub(crate) mod fetch_session;
pub(crate) use self::fetch_session::FetchSession;
use self::fetch_session::{ProxyArg, parse_proxy};

#[path = "fetch/RequestInit.rs"]
pub(crate) mod request_init;
use self::request_init::{HeadersInit, InitSources, Input, flag};

#[path = "fetch/proxy_testing.rs"]
pub(crate) mod proxy_testing;

// ──────────────────────────────────────────────────────────────────────────
// fetch() implementation
// ──────────────────────────────────────────────────────────────────────────

use crate::webcore::jsc::{
    self as jsc, JSGlobalObject, JSPromise, JSValue, JsResult, VirtualMachine,
};
use bun_core::{String as BunString, StringView, Tag as BunStringTag};
use bun_http::http_request_body::StreamFraming;
use bun_http::{self as http, FetchRedirect, Headers};
use bun_http_jsc::method_jsc;
use bun_http_types::Method::{Method, OwnedMethod};
use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{HTTPHeaderName, StringJsc as _, URLJsc as _};

use crate::generated_bindgen::response::js_Request;
use crate::node;
use crate::node::types::PathLikeExt as _;
use crate::node::types::{Encoding, PathOrFileDescriptor};
use crate::webcore::blob::{BlobContentType, BlobExt as _};
use crate::webcore::body::{BodyMixin, InternalBlob, Value as BodyValue};
use crate::webcore::headers_ref::any_blob_content_type_opt;
use crate::webcore::response::HeadersRef;
use crate::webcore::s3::client as s3;
use crate::webcore::{
    AbortSignal, Blob, Body, ObjectURLRegistry, ReadableStream, Request, Response,
};
use crate::webcore::{blob, readable_stream, response};
use bun_http_jsc as _;
use bun_http_jsc::headers_jsc::from_fetch_headers;
use bun_jsc::AbortSignalRef;
use bun_paths::Path;
use bun_ptr::RefPtr;
use bun_resolver::data_url::{DataURL, FetchDataURL};
use bun_s3_signing::SignOptions;
use bun_url::PercentEncoding;
use bun_url::URL as ZigURL;

pub(crate) use self::fetch_tasklet::{
    FetchDispatch, FetchTasklet, FetchTaskletDeinitHop, FetchTaskletDelivered,
    FetchTaskletRequestDrain, FetchTaskletTrace, when_unfollowed,
};
use self::fetch_tasklet::{FetchOptions, HTTPRequestBody};

/// The `unix` option when it is a non-empty string.
fn parse_unix(
    vm: &VirtualMachine,
    global: &JSGlobalObject,
    value: JSValue,
) -> JsResult<Option<Box<[u8]>>> {
    if !value.is_string() || value.get_length(global)? == 0 {
        return Ok(None);
    }
    Ok(Some(absolute_unix_socket_path(
        vm.top_level_dir(),
        value.to_bun_string(global)?.to_owned_slice(),
    )))
}

/// The HTTP thread connects to the `unix` path later and the keep-alive pool
/// keys on it, so a relative path is anchored to `cwd` at call time, unnormalized.
fn absolute_unix_socket_path(cwd: &[u8], path: Vec<u8>) -> Box<[u8]> {
    // Windows: bsd.cpp has no long-path fallback. Leading NUL: Linux abstract socket.
    if cfg!(windows) || path.first() == Some(&0) || bun_paths::is_absolute(&path) {
        return path.into_boxed_slice();
    }
    let mut absolute = bun_paths::Path::from(cwd);
    absolute.push_trailing_sep();
    absolute.extend_from_slice(&path);
    absolute.as_bytes().into()
}

/// Build the refcounted `bun_s3_signing::S3Credentials` from the lower-tier
/// `bun_dotenv::S3Credentials` POD mirror. The dotenv crate (T2) cannot name
/// `bun_s3_signing` types (would be an upward dep), so the conversion lives at
/// the call site here in T6.
pub(crate) fn s3_credentials_from_env(
    env: &bun_dotenv::S3Credentials,
) -> bun_s3_signing::S3Credentials {
    bun_s3_signing::S3Credentials::new_value(
        env.access_key_id.clone(),
        env.secret_access_key.clone(),
        env.region.clone(),
        env.endpoint.clone(),
        env.bucket.clone(),
        env.session_token.clone(),
        env.scheme,
        env.endpoint_error.is_some(),
    )
}

#[inline(never)]
fn s3_credentials_for_fetch(global_this: &JSGlobalObject) -> bun_s3_signing::S3Credentials {
    s3_credentials_from_env(global_this.bun_vm().env_loader().get_s3_credentials())
}

// ──────────────────────────────────────────────────────────────────────────
// dataURLResponse
// ──────────────────────────────────────────────────────────────────────────

/// `url` is the serialized URL without its fragment.
fn data_url_response(url: BunString, global_this: &JSGlobalObject) -> JsResult<JSValue> {
    let Some(FetchDataURL { mime_type, body }) = DataURL::process_for_fetch(url.to_utf8().slice())
    else {
        let err = global_this.to_type_error(
            jsc::ErrorCode::INVALID_URL,
            format_args!("failed to fetch the data URL"),
        );
        return Ok(JSPromise::rejected_promise(global_this, err).to_js());
    };

    // Set `Content-Type` now. The lazy copy from the body's Blob is lost once the body is consumed.
    let headers = HeadersRef::create_empty();
    headers.put(
        HTTPHeaderName::ContentType,
        &StringView::borrow_utf8(&mime_type),
        global_this,
    )?;

    let blob = Blob::init(body);
    // `Blob.type` is lowercase.
    blob.content_type
        .set(BlobContentType::owned(mime_type.to_ascii_lowercase()));

    let response = RefPtr::new(Response::init(
        response::Init {
            status_code: 200,
            status_text: BunString::create_atom(b"OK"),
            headers: Some(headers),
            ..Default::default()
        },
        Body::new(BodyValue::Blob(blob)),
        url,
        false,
    ));

    Ok(JSPromise::resolved_promise_value(
        global_this,
        response.to_js(global_this),
    ))
}

/// `fetch()` rejects with a `TypeError` that keeps the system error's `code`, `syscall` and `path`.
fn system_type_error(err: &bun_sys::Error, global_this: &JSGlobalObject) -> JSValue {
    jsc::SystemError::from(err.to_system_error()).to_type_error_instance(global_this)
}

/// A pipe or a socket that no `slice()` bounds. It can be slow to end, or never end.
fn is_unbounded_pipe(body: &HTTPRequestBody) -> bool {
    let Some(blob::store::Data::File(file)) = body.store().map(|store| &store.data) else {
        return false;
    };
    if cfg!(windows) || body.blob().size.get() != blob::MAX_SIZE {
        return false;
    }
    // `stat`, not `open`: opening a FIFO blocks until it has a writer.
    let stat = match &file.pathlike {
        PathOrFileDescriptor::Fd(fd) => bun_sys::fstat(*fd),
        PathOrFileDescriptor::Path(path) => {
            bun_sys::stat(path.slice_z(&mut bun_paths::Path::new()))
        }
    };
    stat.is_ok_and(|stat| {
        let mode = stat.st_mode as u32;
        bun_sys::S::ISSOCK(mode) || (bun_sys::S::ISFIFO(mode) && can_poll_for_end_of_pipe(&stat))
    })
}

/// With kqueue, a FIFO in the file system reads as ended until it has a writer, and macOS doesn't report that the last one left.
fn can_poll_for_end_of_pipe(stat: &bun_sys::Stat) -> bool {
    if cfg!(target_os = "macos") {
        stat.st_dev == 0
    } else if cfg!(target_os = "freebsd") {
        stat.st_nlink == 0
    } else {
        true
    }
}

/// Returns the `TypeError` that `fetch("file:...")` rejects with if reading `file_blob` can only fail.
fn file_url_unreadable_error(file_blob: &Blob, global_this: &JSGlobalObject) -> Option<JSValue> {
    // A file embedded in a standalone executable is a byte store and isn't on disk.
    let blob::store::Data::File(file) = &file_blob.store()?.data else {
        return None;
    };
    let PathOrFileDescriptor::Path(path) = &file.pathlike else {
        return None;
    };

    // `stat`, not `open`: opening a FIFO blocks until it has a writer.
    let err = match bun_sys::stat(path.slice_z(&mut bun_paths::Path::new())) {
        Ok(stat) if bun_sys::S::ISDIR(stat.st_mode as _) => {
            bun_sys::Error::from_code(bun_sys::E::EISDIR, bun_sys::Tag::read)
        }
        Ok(_) => return None,
        Err(err) => err,
    };
    Some(system_type_error(&err.with_path(path.slice()), global_this))
}

// ──────────────────────────────────────────────────────────────────────────
// fetch.preconnect
// ──────────────────────────────────────────────────────────────────────────

pub(crate) fn preconnect(cx: &mut JsScope<'_>, url: &BunString) -> JsResult<()> {
    let global_object = cx.global();

    let url_str = bun_url::href_from_string(url);

    if url_str.tag() == BunStringTag::Dead {
        return Err(global_object
            .err(
                jsc::ErrorCode::INVALID_ARG_TYPE,
                format_args!("Invalid URL"),
            )
            .throw());
    }

    if url_str.is_empty() {
        return Err(global_object
            .err(
                jsc::ErrorCode::INVALID_ARG_TYPE,
                format_args!("fetch() URL must not be a blank string."),
            )
            .throw());
    }

    let href = url_str.to_owned_slice();
    let url = ZigURL::parse(&href);

    if !url.is_http() && !url.is_https() {
        return Err(
            global_object.throw_invalid_arguments(format_args!("URL must be HTTP or HTTPS"))
        );
    }

    if url.hostname.is_empty() {
        return Err(global_object
            .err(
                jsc::ErrorCode::INVALID_ARG_TYPE,
                format_args!("fetch() URL must not be a blank string."),
            )
            .throw());
    }

    if !url.has_valid_port() {
        return Err(global_object.throw_invalid_arguments(format_args!("Invalid port")));
    }

    // A request to an origin the environment proxies never dials it.
    let vm = VirtualMachine::get();
    if vm.env_loader().get_http_proxy_for(&url).is_some() {
        return Ok(());
    }
    // Nor may one that follows the global dispatcher.
    if fetch_tasklet::select_dispatcher(global_object, None)?.is_some_and(|it| it.decides_peer) {
        return Ok(());
    }
    http::async_http::preconnect(href.into(), crate::socket::http_client_defaults(vm));
    Ok(())
}

// ──────────────────────────────────────────────────────────────────────────
// StringOrURL helper
// ──────────────────────────────────────────────────────────────────────────

struct StringOrURL;

impl StringOrURL {
    fn from_js(value: JSValue, global_this: &JSGlobalObject) -> JsResult<Option<BunString>> {
        if value.is_string() {
            return Ok(Some(BunString::from_js(value, global_this)?));
        }

        let out = jsc::URL::href_from_js(value, global_this)?;
        if out.tag() == BunStringTag::Dead {
            return Ok(None);
        }
        Ok(Some(out))
    }
}

// ──────────────────────────────────────────────────────────────────────────
// fetch entry point
// ──────────────────────────────────────────────────────────────────────────

/// Public entry point for `Bun.fetch` - validates body on GET/HEAD
pub(crate) fn fetch(
    cx: &mut JsScope<'_>,
    input: JsLocal<'_>,
    init: JsLocal<'_>,
) -> JsResult<JSValue> {
    fetch_impl(cx.global(), input.to_js(), init.to_js(), Entry::Fetch)
}

pub(crate) fn fetch_without_dispatcher(
    cx: &mut JsScope<'_>,
    input: JsLocal<'_>,
    init: JsLocal<'_>,
    route: JsLocal<'_>,
) -> JsResult<JSValue> {
    let entry = Entry::WithoutDispatcher(route.to_js());
    fetch_impl(cx.global(), input.to_js(), init.to_js(), entry)
}

pub(crate) fn route_or_dispatcher(cx: &mut JsScope<'_>, given: JsLocal<'_>) -> JsResult<JSValue> {
    let given = Some(given.to_js()).filter(|given| given.to_boolean());
    let selected = fetch_tasklet::select_dispatcher(cx.global(), given)?;
    Ok(selected.map_or(JSValue::UNDEFINED, |it| it.route.unwrap_or(it.dispatcher)))
}

/// With the values that they come from. Parsing reads files and uses iterators up.
#[derive(Default)]
struct ParsedTransport {
    proxy: Option<(JSValue, ProxyArg)>,
    tls: Option<(JSValue, fetch_session::TlsOption)>,
}

/// Whether `init` says how to connect, in options that only Bun's client follows. Keeps what it parses to find out.
fn names_transport(
    global: &JSGlobalObject,
    init: JSValue,
    parsed: &mut ParsedTransport,
) -> JsResult<bool> {
    use jsc::CommonString::*;
    let get = |key| JsResult::Ok((init.get_common_string(global, key)?).unwrap_or(JSValue::NULL));
    let (proxy, tls) = (get(FetchOptionProxy)?, get(FetchOptionTls)?);
    Ok(!get(FetchOptionSession)?.is_null()
        || get(FetchOptionUnix)?.to_boolean()
        || get(FetchOptionProtocol)?.is_string()
        || matches!(
            parsed.proxy.insert((proxy, parse_proxy(global, proxy)?)),
            (_, ProxyArg::Policy(_))
        )
        || (tls.is_object() && {
            let (_, tls) = (parsed.tls).insert((tls, fetch_session::parse_tls(global, tls)?));
            tls.given.is_some() || tls.check_server_identity.is_some()
        }))
}

/// What `session.fetch` is bound from: `fetch()` with `this` as its session.
pub(crate) fn session_fetch(
    cx: &mut JsScope<'_>,
    this_value: JsLocal<'_>,
    input: JsLocal<'_>,
    init: JsLocal<'_>,
) -> JsResult<JSValue> {
    fetch_impl(
        cx.global(),
        input.to_js(),
        init.to_js(),
        Entry::Session(this_value.to_js()),
    )
}

#[derive(Copy, Clone)]
enum Entry {
    Fetch,
    /// With the route of the dispatcher that is calling, if it is an object.
    WithoutDispatcher(JSValue),
    /// A `session` in the init does not replace it.
    Session(JSValue),
}

// ──────────────────────────────────────────────────────────────────────────
// URLType
// ──────────────────────────────────────────────────────────────────────────

#[derive(Copy, Clone, PartialEq, Eq)]
enum URLType {
    Remote,
    File,
    Blob,
}

// ──────────────────────────────────────────────────────────────────────────
// fetchImpl — shared implementation
// ──────────────────────────────────────────────────────────────────────────

/// Nothing was queued yet: cancel a stream body with `reason` and reject with it.
fn reject_before_send(
    global_this: &JSGlobalObject,
    body: &HTTPRequestBody,
    reason: JSValue,
) -> JsResult<JSValue> {
    if let HTTPRequestBody::ReadableStream(stream_ref) = body {
        if let Some(stream) = stream_ref.get() {
            stream.cancel_with_reason(global_this, reason)?;
        }
    }
    Ok(JSPromise::rejected_promise(global_this, reason).to_js())
}

/// Shared implementation of fetch
fn fetch_impl(
    ctx: &JSGlobalObject,
    first_arg: JSValue,
    options: JSValue,
    entry: Entry,
) -> JsResult<JSValue> {
    let context = ctx.bun_vm().context_of_caller();
    // What script of a disposed `Bun.ModuleGraph` starts does not start, and reports nothing: no
    // connection goes out, and the promise stays pending.
    if context.is_stopped() {
        return Ok(JSPromise::create(ctx).to_js());
    }
    jsc::mark_binding();
    let global_this = ctx;
    bun_core::analytics::Features::FETCH.fetch_add(1, core::sync::atomic::Ordering::Relaxed);
    let vm = VirtualMachine::get();

    let mut upgraded_connection = false;

    let vm_verbose_fetch = vm.get_verbose_fetch();

    let mut idle_timeout_seconds: Option<core::ffi::c_uint> = None;
    let mut timeout_ms: Option<f64> = None;
    let mut verbose: http::HTTPVerboseLevel = if vm.log.level.get().at_least(bun_ast::Level::Debug)
    {
        http::HTTPVerboseLevel::Headers
    } else {
        http::HTTPVerboseLevel::None
    };
    if verbose == http::HTTPVerboseLevel::None {
        verbose = vm_verbose_fetch;
    }

    let mut proxy: Option<ZigURL> = None;
    let mut range: Option<bun_core::ZBox> = None;

    let mut url_type = URLType::Remote;

    let mut reject_unauthorized = vm.get_tls_reject_unauthorized();
    let mut check_server_identity: JSValue = JSValue::ZERO;

    // signal/unix_socket_path/url_proxy_buffer/headers/body/range/
    // ssl_config are all owning types whose Drop runs on early return.

    let options_object: Option<JSValue> = 'brk: {
        if options.is_object() || options.js_type() == jsc::JSType::DOMWrapper {
            break 'brk Some(options);
        }
        break 'brk None;
    };

    let request = first_arg.as_direct::<Request>();
    let request = request.as_deref();

    // If it's NOT a Request or a subclass of Request, treat the first argument as a URL.
    let url_str_optional = if !first_arg.is::<Request>() {
        StringOrURL::from_js(first_arg, global_this)?
    } else {
        None
    };

    let input: Option<Input<'_>> = 'brk: {
        if let Some(request) = request {
            break 'brk Some(Input::Request(request));
        }
        if url_str_optional.is_some() {
            break 'brk None;
        }
        if first_arg.is_object() {
            break 'brk Some(Input::Object(first_arg));
        }
        break 'brk None;
    };

    let url_str: BunString = 'extract_url: {
        if let Some(str) = url_str_optional {
            break 'extract_url str;
        }

        if let Some(req) = request {
            req.ensure_url();
            break 'extract_url req.url.get().clone();
        }

        if let Some(Input::Object(request_init)) = input {
            if let Some(url_) = request_init.fast_get(global_this, jsc::BuiltinName::Url)? {
                if !url_.is_undefined() {
                    break 'extract_url BunString::from_js(url_, global_this)?;
                }
            }
        }

        let err = ctx.to_type_error(
            jsc::ErrorCode::INVALID_URL,
            format_args!("fetch() URL is invalid"),
        );
        return Ok(JSPromise::rejected_promise(global_this, err).to_js());
    };

    if url_str.is_empty() {
        let err = ctx.to_type_error(
            jsc::ErrorCode::INVALID_URL,
            format_args!("fetch() URL must not be a blank string."),
        );
        return Ok(JSPromise::rejected_promise(global_this, err).to_js());
    }

    // A fetch never uses the fragment, and `Response.url` excludes it.
    let href = bun_url::href_from_string_without_fragment(&url_str);
    if href.tag() == BunStringTag::Dead {
        let err = ctx.to_type_error(
            jsc::ErrorCode::INVALID_URL,
            format_args!("fetch() URL is invalid"),
        );
        return Ok(JSPromise::rejected_promise(global_this, err).to_js());
    }

    if href.starts_with_ascii(b"data:") {
        return data_url_response(href, global_this);
    }

    // Move the href into `url_proxy_buffer` and re-parse `url` to borrow it.
    let mut url_proxy_buffer = href.to_owned_slice();
    if url_proxy_buffer.starts_with(b"s3:") {
        // `#` is part of an S3 key.
        url_proxy_buffer = bun_url::href_from_string(&url_str).to_owned_slice();
    }
    let mut url = ZigURL::parse(&url_proxy_buffer[..]);
    if url.is_file() {
        url_type = URLType::File;
    } else if url.is_blob() {
        url_type = URLType::Blob;
    }

    // **Start with the harmless ones.**

    let sources = InitSources {
        init: options_object,
        input,
    };

    // "method"
    let mut method: OwnedMethod = sources
        .member(
            |object| match object.fast_get_truthy(global_this, jsc::BuiltinName::method)? {
                Some(method) => method_jsc::request_method_from_js(global_this, method).map(Some),
                None => Ok(None),
            },
            |req| Ok(Some(req.method.clone())),
        )?
        .unwrap_or_else(|| Method::GET.into());

    // "decompress: boolean"
    let disable_decompression = sources
        .option(global_this, jsc::CommonString::FetchOptionDecompress, |v| {
            Ok(flag(v))
        })?
        .is_some_and(|decompress| !decompress);

    // "compress: boolean | string | { encoding, level? }"
    let mut compress: Option<compress_body::CompressOption> = sources
        .option(global_this, jsc::CommonString::FetchOptionCompress, |v| {
            compress_body::from_js(global_this, v).map(Some)
        })?
        .flatten();

    // "maxRedirects: number"
    let max_redirects: Option<u8> = sources.option(
        global_this,
        jsc::CommonString::FetchOptionMaxRedirects,
        |value| {
            if value.is_null() {
                return Ok(None);
            }
            let n = value.get_number().unwrap_or(f64::NAN);
            if n.is_nan() || n < 0.0 || n.fract() != 0.0 {
                return Err(global_this.throw_invalid_arguments(format_args!(
                    "fetch: 'maxRedirects' must be a non-negative integer"
                )));
            }
            Ok(Some(n.min(126.0) as u8))
        },
    )?;

    // dispatcher: undici.Dispatcher | undefined;
    let mut dispatcher = None;
    let mut routed = None;
    let mut route = None;
    let mut transport = sources;
    let mut parsed = ParsedTransport::default();
    let is_http = url_type == URLType::Remote && !url.is_s3();
    let refuse = |why: &str| {
        let err =
            global_this.to_type_error(jsc::ErrorCode::INVALID_ARG_VALUE, format_args!("{why}"));
        Ok(JSPromise::rejected_promise(global_this, err).to_js())
    };
    const NOT_HTTP: &str = "fetch() cannot use a dispatcher with a file: or s3: URL.";
    if let Entry::WithoutDispatcher(given) = entry
        && given.is_object()
    {
        if !is_http && url_type != URLType::Blob {
            return refuse(NOT_HTTP);
        }
        route = Some(given);
        (transport.init, transport.input) = (route, None);
    }
    // A compiled program has `internal/fetch_dispatcher` only for what runtime-dependencies.builtins.ts lists.
    if url_type != URLType::Blob && matches!(entry, Entry::Fetch) {
        let given = sources.member(
            |object| request_init::dispatcher_member(global_this, object),
            |_| Ok(js_Request::dispatcher_get_cached(first_arg)),
        )?;
        if (is_http || given.is_some())
            && let Some(selected) = fetch_tasklet::select_dispatcher(global_this, given)?
            && (is_http || selected.decides_peer)
        {
            if !is_http {
                return refuse(NOT_HTTP);
            }
            // An `input` that was meant to be a URL can come from anyone, and does not get to go around the dispatcher.
            transport.input = input.filter(|_| !selected.decides_peer);
            let value = selected.dispatcher;
            // A mock is there to keep requests off the network, and what cannot dispatch is there to fail.
            let is_skipped = transport
                .object_member(|it| {
                    Ok(names_transport(global_this, it, &mut parsed)?.then_some(()))
                })?
                .is_some()
                && (value.get(global_this, "dispatch")?).is_some_and(JSValue::is_callable)
                && !(value.get(global_this, "isMockActive")?).is_some_and(JSValue::to_boolean);
            if is_skipped {
                transport = sources;
            } else {
                route = selected.route;
                routed = Some((value, given.is_none()));
                dispatcher = routed.take_if(|_| route.is_none());
                (transport.init, transport.input) = (route, None);
            }
        }
    }

    // "session: Bun.FetchSession"
    let session_hold: Option<fetch_session::SessionHold> = match entry {
        Entry::Session(bound) => Some(fetch_session::SessionHold::from_js(global_this, bound)?),
        Entry::Fetch | Entry::WithoutDispatcher(_) => transport.option(
            global_this,
            jsc::CommonString::FetchOptionSession,
            |value| {
                if value.is_null() {
                    return Ok(None);
                }
                fetch_session::SessionHold::from_js(global_this, value).map(Some)
            },
        )?,
    };
    let session = session_hold.as_ref();

    // "tls: TLSConfig". A request's `tls` replaces its session's as a whole.
    let mut request_has_tls = false;
    let mut ssl_config: Option<http::ssl_config::SharedPtr> =
        transport.option(global_this, jsc::CommonString::FetchOptionTls, |tls| {
            if !tls.is_object() {
                return Ok(None);
            }
            request_has_tls = true;
            let parsed = match parsed.tls.take_if(|(from, _)| *from == tls) {
                Some((_, parsed)) => parsed,
                None => fetch_session::parse_tls(global_this, tls)?,
            };
            if let Some(reject) = parsed.reject_unauthorized {
                reject_unauthorized = reject;
            }
            if let Some(callback) = parsed.check_server_identity {
                check_server_identity = callback;
            }
            Ok(parsed
                .given
                .map(|given| fetch_session::resolve_tls(vm, given)))
        })?;
    // A per-request closure has no identity a pool key could compare.
    let bypass_pool = !check_server_identity.is_empty();
    // The session's callbacks stay on the session, which the request keeps alive.
    let mut session_check_server_identity = false;
    if let Some(session) = session.filter(|_| !request_has_tls) {
        ssl_config = session.ssl_config(vm);
        reject_unauthorized = session.reject_unauthorized().unwrap_or(reject_unauthorized);
        session_check_server_identity = session.check_server_identity().is_some();
    }
    if ssl_config.is_none() {
        ssl_config = crate::socket::http_client_defaults(vm);
    }

    // unix: string | undefined
    let mut unix_socket_path: Box<[u8]> = transport
        .option(
            global_this,
            jsc::CommonString::FetchOptionUnix,
            |socket_path| {
                let path = parse_unix(vm, global_this, socket_path)?;
                // Ignoring it would send the request to the URL's host over TCP.
                if path.is_none() && !socket_path.is_string() && socket_path.to_boolean() {
                    return Err(global_this
                        .throw_invalid_arguments(format_args!("fetch: 'unix' must be a string")));
                }
                Ok(path)
            },
        )?
        .unwrap_or_default();
    let request_has_unix = !unix_socket_path.is_empty();

    // protocol: "http2" | "h2" | "http1.1" | "h1" | undefined.
    let forced_protocol: Option<http::Protocol> = transport.option(
        global_this,
        jsc::CommonString::FetchOptionProtocol,
        |protocol| {
            if !protocol.is_string() {
                return Ok(None);
            }
            let str = protocol.to_js_string_view(global_this)?;
            if str.eq_ascii(b"http2") || str.eq_ascii(b"h2") {
                Ok(Some(http::Protocol::Http2))
            } else if str.eq_ascii(b"http3") || str.eq_ascii(b"h3") {
                Ok(Some(http::Protocol::Http3))
            } else if str.eq_ascii(b"http1.1") || str.eq_ascii(b"h1") {
                Ok(Some(http::Protocol::Http1_1))
            } else {
                Err(global_this.throw_invalid_arguments(format_args!(
                    "fetch: 'protocol' must be \"http2\", \"h2\", \"http3\", \"h3\", \"http1.1\", or \"h1\""
                )))
            }
        },
    )?;

    // timeout: false | number | undefined
    let mut route_of_timeouts = route;
    let disable_timeout = sources
        .option(
            global_this,
            jsc::CommonString::FetchOptionTimeout,
            |timeout| {
                let Some(ms) = timeout.get_number() else {
                    return Ok(flag(timeout).map(|enabled| !enabled));
                };
                // A finite positive `timeout` (in ms) also governs the socket idle deadline, instead of `BUN_CONFIG_HTTP_IDLE_TIMEOUT`.
                if ms.is_finite() && ms > 0.0 {
                    timeout_ms = Some(ms);
                    idle_timeout_seconds =
                        Some((ms / 1000.0).ceil().min(core::ffi::c_uint::MAX as f64)
                            as core::ffi::c_uint);
                }
                // `to_int32()` saturates ±Infinity, which has to disable the timer like 0 does.
                Ok(Some(!ms.is_finite() || timeout.to_int32() == 0))
            },
        )?
        .inspect(|_| route_of_timeouts = None)
        .unwrap_or(false);

    // redirect: "follow" | "error" | "manual" | undefined;
    let redirect_type: FetchRedirect = sources
        .member(
            |object| request_init::redirect_member(global_this, object),
            |req| Ok(Some(req.flags.redirect)),
        )?
        .unwrap_or(FetchRedirect::Follow);

    // keepalive: boolean | undefined; the session's setting is the default.
    let keepalive_of = |init, input| {
        let key = jsc::CommonString::FetchOptionKeepalive;
        InitSources { init, input }.option(global_this, key, |v| Ok(flag(v)))
    };
    let disable_keepalive = (keepalive_of(options_object, input)?.or(keepalive_of(route, None)?))
        .map_or_else(
            || session.is_some_and(|c| !c.keep_alive()),
            |keepalive| !keepalive,
        );

    // verbose: boolean | "curl" | undefined;
    if let Some(level) =
        sources.option(global_this, jsc::CommonString::FetchOptionVerbose, |verb| {
            Ok(if verb.is_string() {
                verb.to_js_string_view(global_this)?
                    .eq_ascii(b"curl")
                    .then_some(http::HTTPVerboseLevel::Curl)
            } else {
                verb.get_boolean().map(|enabled| {
                    if enabled {
                        http::HTTPVerboseLevel::Headers
                    } else {
                        http::HTTPVerboseLevel::None
                    }
                })
            })
        })?
    {
        verbose = level;
    }

    // proxy: string | URL | { url, headers?, respectNoProxy? } | false | undefined;
    let mut proxy_headers: Option<Headers> = None;
    let mut proxy_direct = false;
    let mut proxy_respects_no_proxy = true;
    let mut names_proxy = false;
    {
        let proxy_option: Option<fetch_session::ProxyOption> = transport.option(
            global_this,
            jsc::CommonString::FetchOptionProxy,
            |proxy_arg| {
                names_proxy = proxy_arg != JSValue::FALSE;
                let parsed = match parsed.proxy.take_if(|(from, _)| *from == proxy_arg) {
                    Some((_, parsed)) => parsed,
                    None => parse_proxy(global_this, proxy_arg)?,
                };
                Ok(match parsed {
                    fetch_session::ProxyArg::Policy(policy) => Some(policy),
                    _ => None,
                })
            },
        )?;
        // The request's own `unix` or `proxy` wins over whichever of the two
        // its session names; they cannot be combined.
        if let Some(session) = session {
            if !request_has_unix
                && !matches!(
                    proxy_option,
                    Some(fetch_session::ProxyOption::Explicit { .. })
                )
            {
                unix_socket_path = session.unix().into();
            }
        }
        let proxy_option = match (proxy_option, session.and_then(|c| c.proxy())) {
            (None, Some(fetch_session::ProxyOption::Explicit { .. })) if request_has_unix => None,
            (None, Some(from_session)) => Some(from_session.clone()),
            (own, _) => own,
        };
        match proxy_option {
            None => {}
            Some(fetch_session::ProxyOption::Direct) => {
                proxy_direct = true;
            }
            Some(fetch_session::ProxyOption::Explicit {
                href,
                headers,
                respect_no_proxy,
            }) => {
                let mut buffer: Vec<u8> = Vec::with_capacity(url_proxy_buffer.len() + href.len());
                buffer.extend_from_slice(&url_proxy_buffer);
                buffer.extend_from_slice(&href);
                let url_len = url.href.len();
                url_proxy_buffer = buffer;
                url = ZigURL::parse(&url_proxy_buffer[0..url_len]);
                proxy = Some(ZigURL::parse(&url_proxy_buffer[url_len..]));
                proxy_headers = headers;
                proxy_respects_no_proxy = respect_no_proxy;
            }
        }
    }

    let pool = session.map(|c| c.pool()).unwrap_or_default();

    // signal: AbortSignal | null | undefined;
    let signal: Option<AbortSignalRef> = sources
        .member(
            |object| {
                request_init::signal_member(global_this, object, || {
                    global_this.throw_value(ctx.to_type_error(
                        jsc::ErrorCode::INVALID_ARG_TYPE,
                        format_args!("signal is not of type AbortSignal."),
                    ))
                })
            },
            |req| Ok(Some(req.abort_signal().map(|signal| signal.ref_()))),
        )?
        .flatten();

    // We do this 2nd to last instead of last so that if it's a FormData
    // object, we can still insert the boundary.
    //
    // We must always get the Body before the Headers That way, we can set
    // the Content-Type header from the Blob if no Content-Type header is
    // set in the Headers
    //
    // which is important for FormData.
    // https://github.com/oven-sh/bun/issues/2264
    //
    // body: BodyInit | null | undefined;
    //
    let mut body = sources
        .member(
            |object| match object.fast_get(global_this, jsc::BuiltinName::Body)? {
                Some(body) => HTTPRequestBody::from_js(&ctx.js_thread(context), body).map(Some),
                None => Ok(None),
            },
            |req| {
                if BodyMixin::body_unusable(req, global_this).is_some() {
                    return Err(global_this
                        .err(
                            jsc::ErrorCode::BODY_ALREADY_USED,
                            format_args!("Request body already used"),
                        )
                        .throw());
                }

                BodyMixin::copy_content_type_to_headers(req, global_this)?;
                let body_value = req.get_body_value();
                body_value.to_blob_if_in_memory();
                if matches!(*body_value, BodyValue::Locked(_)) {
                    if let Some(readable) = req.get_body_readable_stream() {
                        return Ok(Some(HTTPRequestBody::ReadableStream(
                            readable_stream::Strong::init(readable, global_this),
                        )));
                    }
                    let body_value = req.get_body_value();
                    let readable =
                        body_value.to_readable_stream(&global_this.js_thread(context))?;
                    if !readable.is_empty_or_undefined_or_null() {
                        if let BodyValue::Locked(locked) = body_value
                            && let Some(readable) = locked.readable.get()
                        {
                            return Ok(Some(HTTPRequestBody::ReadableStream(
                                readable_stream::Strong::init(readable, global_this),
                            )));
                        }
                    }
                }

                Ok(Some(HTTPRequestBody::AnyBlob(
                    req.get_body_value().use_as_any_blob(),
                )))
            },
        )?
        .unwrap_or_default();

    // headers: Headers | undefined;
    let headers_value =
        sources.object_member(|object| object.fast_get(global_this, jsc::BuiltinName::Headers))?;
    let mut headers_init = None;
    let fetch_headers = match headers_value {
        Some(headers) => {
            headers_init = HeadersInit::from_js(global_this, headers)?;
            headers_init.as_ref().map(HeadersInit::get)
        }
        None => request.and_then(Request::get_fetch_headers_unless_empty),
    };
    let mut headers: Option<Headers> = match fetch_headers {
        Some(fetch_headers) => {
            if url.is_s3() {
                if let Some(range_) = fetch_headers.fast_get(HTTPHeaderName::Range) {
                    range = Some(bun_core::ZBox::from_bytes(range_.slice()));
                }
            }

            // A tunnel would take it to the origin, so undici's ProxyAgent refuses it.
            if names_proxy
                && route.is_some()
                && fetch_headers.fast_has(HTTPHeaderName::ProxyAuthorization)
            {
                if routed.is_none() {
                    return refuse("Proxy-Authorization should be sent in ProxyAgent constructor");
                }
                (dispatcher, route, route_of_timeouts, proxy) = (routed, None, None, None);
            }

            if let Some(upgrade_) = fetch_headers.fast_get(HTTPHeaderName::Upgrade) {
                if dispatcher.is_none() && http::upgrade_header_is_not_h2(upgrade_.slice()) {
                    upgraded_connection = true;
                }
            }

            Some(from_fetch_headers(
                global_this,
                Some(fetch_headers),
                any_blob_content_type_opt(body.get_any_blob().map(|b| &*b)),
            )?)
        }
        None => None,
    };
    drop(headers_init);

    if proxy.is_some() && !unix_socket_path.is_empty() {
        let err = ctx.to_type_error(
            jsc::ErrorCode::INVALID_ARG_VALUE,
            format_args!("fetch() cannot use a proxy with a unix socket."),
        );
        return Ok(JSPromise::rejected_promise(global_this, err).to_js());
    }

    // This is not 100% correct.
    // We don't pass along headers, we ignore method, we ignore status code...
    // But it's better than status quo.
    let local_path = match url_type {
        URLType::File => Some(url.path),
        URLType::Blob => Some(&url.href[b"blob:".len()..]),
        URLType::Remote => None,
    };
    if let Some(local_path) = local_path {
        // https://url.spec.whatwg.org/#file-host: a file: URL names a local file
        // only when its host is empty or "localhost".
        if url_type == URLType::File
            && !url.hostname.is_empty()
            && !bun_core::strings::eql_case_insensitive_ascii(url.hostname, b"localhost", true)
        {
            // On Windows Node reads such a URL as a UNC path.
            let err = if cfg!(windows) {
                global_this.to_type_error(
                    jsc::ErrorCode::INVALID_FILE_URL_HOST,
                    format_args!(
                        "File URL host must be \"localhost\" or empty: fetch() does not read UNC paths"
                    ),
                )
            } else {
                global_this.to_type_error(
                    jsc::ErrorCode::INVALID_FILE_URL_HOST,
                    format_args!(
                        "File URL host must be \"localhost\" or empty on {}",
                        bun_core::Global::os_name
                    ),
                )
            };
            return Ok(JSPromise::rejected_promise(global_this, err).to_js());
        }
        // As `fileURLToPath` does: an encoded separator would become a real
        // one below, and walk out of whatever the caller checked `pathname` against.
        if url_type == URLType::File {
            let mut encoded_separator = false;
            let mut rest = url.path;
            while let Some(percent) = bun_core::strings::index_of_char(rest, b'%') {
                rest = &rest[percent as usize + 1..];
                encoded_separator = match rest {
                    [b'2', b'f' | b'F', ..] => true,
                    [b'5', b'c' | b'C', ..] => cfg!(windows),
                    _ => false,
                };
                if encoded_separator {
                    break;
                }
            }
            if encoded_separator {
                let message = if cfg!(windows) {
                    "File URL path must not include encoded \\ or / characters"
                } else {
                    "File URL path must not include encoded / characters"
                };
                let err = global_this.to_type_error(
                    jsc::ErrorCode::INVALID_FILE_URL_PATH,
                    format_args!("{message}"),
                );
                return Ok(JSPromise::rejected_promise(global_this, err).to_js());
            }
        }
        let mut path_buf2 = bun_paths::path_buffer_pool::get();
        let decoded_len = match PercentEncoding::decode_into(&mut path_buf2[..], local_path) {
            Ok(n) => n,
            Err(err) => {
                return Err(
                    global_this.throw_error(bun_url::Error::from(err), "Failed to decode file url")
                );
            }
        };
        let url_path_decoded = &path_buf2[0..decoded_len as usize];
        // `open` would truncate the path at a decoded `%00`. `Bun.file(url)` and node:fs reject it the same way.
        if url_type == URLType::File {
            crate::node::types::Valid::path_null_bytes(url_path_decoded, global_this)?;
        }

        let url_string: BunString;

        // This can be a blob: url or a file: url.
        let blob_to_use: Blob = 'blob: {
            // Support blob: urls
            if url_type == URLType::Blob {
                if let Some(blob) =
                    ObjectURLRegistry::singleton().resolve_and_dupe(url_path_decoded)
                {
                    url_string = BunString::create_format(format_args!(
                        "blob:{}",
                        bstr::BStr::new(url_path_decoded)
                    ));
                    break 'blob blob;
                } else {
                    // Consistent with what Node.js does - it rejects, not a 404.
                    let err = global_this.to_type_error(
                        jsc::ErrorCode::INVALID_ARG_VALUE,
                        format_args!(
                            "Failed to resolve blob:{}",
                            bstr::BStr::new(url_path_decoded)
                        ),
                    );
                    return Ok(JSPromise::rejected_promise(global_this, err).to_js());
                }
            }

            let mut file_path = if bun_paths::is_absolute(url_path_decoded) {
                // On Windows the pathname is `/C:/a`.
                let has_extra_slash = cfg!(windows) && url_path_decoded[0] == b'/';
                Path::from(&url_path_decoded[usize::from(has_extra_slash)..])
            } else {
                // Relative to the folder of the entry module, or to the working directory when there
                // is none (`bun bake`).
                let cwd = bun_resolver::fs::FileSystem::get().top_level_dir();
                let main_dir = vm.main().map_or(&b""[..], bun_paths::dirname_or_root);
                let mut path = Path::resolve(&[cwd, main_dir, url_path_decoded]);
                path.copy_trailing_sep_from(url_path_decoded);
                path
            };
            file_path.add_current_drive();
            let temp_file_path: &[u8] = &file_path;

            url_string = bun_url::file_url_from_string(&StringView::borrow_utf8(temp_file_path));

            // `find_or_create_file_from_path` is typed against the
            // `crate::webcore::node_types` stub (until it's swapped to a
            // re-export of `crate::node::types`); construct that variant here.
            let mut pathlike = crate::webcore::node_types::PathOrFileDescriptor::Path(
                crate::webcore::node_types::PathLike::owned(temp_file_path.to_vec()),
            );

            let file_blob = Blob::find_or_create_file_from_path(&mut pathlike, global_this, true);
            if let Some(err) = file_url_unreadable_error(&file_blob, global_this) {
                return Ok(JSPromise::rejected_promise(global_this, err).to_js());
            }
            break 'blob file_blob;
        };

        let response = RefPtr::new(Response::init(
            response::Init {
                status_code: 200,
                ..Default::default()
            },
            Body::new(BodyValue::Blob(blob_to_use)),
            url_string,
            false,
        ));

        return Ok(JSPromise::resolved_promise_value(
            global_this,
            response.to_js(global_this),
        ));
    }

    if !url.protocol.is_empty() {
        if !(url.is_http() || url.is_https() || url.is_s3()) {
            let err = global_this.to_type_error(
                jsc::ErrorCode::INVALID_ARG_VALUE,
                format_args!("protocol must be http:, https: or s3:"),
            );
            return Ok(JSPromise::rejected_promise(global_this, err).to_js());
        }
    }

    // WHATWG Fetch step 36 forbids a body for GET/HEAD; Bun additionally
    // rejects TRACE (RFC 9110 §9.3.8 "MUST NOT send content") since it does
    // not enforce forbidden methods. has_request_body() encodes exactly that.
    if method.known().is_some_and(|verb| !verb.has_request_body())
        && body.has_body()
        && !upgraded_connection
    {
        let err = global_this.to_type_error(
            jsc::ErrorCode::INVALID_ARG_VALUE,
            format_args!("fetch() request with GET/HEAD method cannot have body."),
        );
        return Ok(JSPromise::rejected_promise(global_this, err).to_js());
    }

    // Fetch spec step 11: reject synchronously for a pre-aborted signal. Runs
    // after body/header extraction so Request-constructor errors (GET+body,
    // already-used body) win and `request.bodyUsed` is set, matching Node.
    if let Some(sig) = &signal {
        if sig.aborted() {
            let reason = sig.js_reason(global_this);
            return reject_before_send(global_this, &body, reason);
        }
    }

    if headers.is_none() && body.has_content_type_from_user() {
        headers = Some(from_fetch_headers(
            global_this,
            None,
            any_blob_content_type_opt(body.get_any_blob().map(|b| &*b)),
        )?);
    }

    // Userinfo in the URL is the request's credentials, like curl and
    // `node:http`; an explicit Authorization header wins.
    if !(url.username.is_empty() && url.password.is_empty())
        && !url.is_s3()
        && !headers
            .as_ref()
            .is_some_and(|h| h.get(b"authorization").is_some())
    {
        if let Some(credentials) = http::async_http::basic_authorization(&url) {
            headers
                .get_or_insert_default()
                .append(b"Authorization", &credentials);
        }
    }

    // `body` is mutated in place for the sendfile/readfile paths and then
    // *moved* into `FetchOptions`.

    if body.is_s3() || (compress.is_none() && is_unbounded_pipe(&body)) {
        'prepare_body: {
            if let Some(stream) = ReadableStream::from_js(
                ReadableStream::from_blob_copy_ref(
                    &global_this.js_thread(context),
                    body.blob(),
                    s3::MultiPartUploadOptions::DEFAULT_PART_SIZE as crate::webcore::blob::SizeType,
                )?,
                global_this,
            )? {
                body = HTTPRequestBody::ReadableStream(readable_stream::Strong::init(
                    stream,
                    global_this,
                ));
                break 'prepare_body;
            }
            let rejected_value = JSPromise::rejected_promise(
                global_this,
                global_this.create_error_instance(format_args!("Failed to start the body stream")),
            )
            .to_js();
            return Ok(rejected_value);
        }
    }
    let mut file_for_dispatcher = JSValue::UNDEFINED;
    if let Some(blob::store::Data::File(file)) = body.store().map(|store| &store.data) {
        'prepare_body: {
            let mut open_path_buf = bun_paths::Path::new();
            let opened_fd_res: bun_sys::Result<bun_sys::Fd> = match &file.pathlike {
                PathOrFileDescriptor::Fd(fd) => bun_sys::dup(*fd),
                PathOrFileDescriptor::Path(path) => {
                    let zpath = path.slice_z(&mut open_path_buf);
                    let flags = bun_sys::O::RDONLY | bun_sys::O::NOCTTY;
                    // On Windows `zpath` starts with `\\?\`. Report the caller's path, like `.text()` does.
                    bun_sys::open(zpath, flags, 0).map_err(|err| err.with_path(path.slice()))
                }
            };

            let opened_file = match opened_fd_res {
                Err(err) => {
                    let err_js = system_type_error(&err, global_this);
                    let rejected_value = JSPromise::rejected_promise(global_this, err_js).to_js();
                    return Ok(rejected_value);
                }
                Ok(fd) => bun_sys::File::from_fd(fd),
            };

            // An explicit `compress` request always wins over the sendfile
            // heuristic — otherwise the same `Bun.file()` body would compress
            // over https/proxy/<32 KiB/Windows but silently not over plain http.
            let env_proxy_is_tls = !proxy_direct
                && vm
                    .env_loader()
                    .get_http_proxy_for(&url)
                    .is_some_and(|env_proxy| env_proxy.is_https());
            let is_eligible = match dispatcher {
                // It reads the file by itself, from the start for each hop.
                Some(_) => matches!(file.pathlike, PathOrFileDescriptor::Path(_)),
                None => proxy.is_none() && !env_proxy_is_tls && http::SendFile::is_eligible(&url),
            };
            if is_eligible && compress.is_none() {
                'use_sendfile: {
                    let stat: bun_sys::Stat = match bun_sys::fstat(opened_file.fd()) {
                        Ok(result) => result,
                        // bail out for any reason
                        Err(_) => break 'use_sendfile,
                    };

                    // A redirect sends the body again from its first byte, so the fd has to be seekable.
                    if !bun_sys::S::ISREG(stat.st_mode as u32) {
                        break 'use_sendfile;
                    }

                    // if it's < 32 KB, it's not worth it
                    const MIN_SIZE: blob::SizeType = 32 * 1024;
                    let Ok(stat_size @ MIN_SIZE..) = blob::SizeType::try_from(stat.st_size) else {
                        break 'use_sendfile;
                    };

                    let original_size = body.blob().size.get();
                    let blob_offset = body.blob().offset.get();

                    // `http::SendFile` fields are `usize`; blob sizes/offsets
                    // are `blob::SizeType` (u64) — hence the `as usize` casts.
                    let mut sf = http::SendFile {
                        file: opened_file,
                        remain: (blob_offset + original_size) as usize,
                        offset: blob_offset as usize,
                        content_size: original_size.min(stat_size) as usize,
                    };

                    let stat_size_usize = stat_size as usize;
                    sf.offset = sf.offset.min(stat_size_usize);
                    sf.remain = sf
                        .remain
                        .max(sf.offset)
                        .min(stat_size_usize)
                        .saturating_sub(sf.offset);
                    // `remain` is now the slice window clamped to the file, which is the Content-Length.
                    sf.content_size = sf.remain;

                    // macOS and FreeBSD read a sendfile(2) length of 0 as "until end of file".
                    if sf.remain == 0 {
                        body = HTTPRequestBody::default();
                        break 'prepare_body;
                    }

                    if dispatcher.is_some() {
                        let window = body.blob().dupe();
                        window.size.set(sf.remain as blob::SizeType);
                        file_for_dispatcher = window.into_js(global_this);
                    }
                    body = HTTPRequestBody::Sendfile(sf);

                    break 'prepare_body;
                }
            }

            // TODO: make this async + lazy
            let blob_offset = body.blob().offset.get();
            let blob_size = body.blob().size.get();
            let mut node_fs = node::fs::NodeFS::default();
            let rf_args = node::fs::args::ReadFile {
                encoding: Encoding::Buffer,
                path: PathOrFileDescriptor::Fd(opened_file.fd()),
                offset: blob_offset,
                max_size: Some(blob_size),
                ..Default::default()
            };
            let res = node_fs.read_file(&rf_args, node::fs::Flavor::Sync);

            // Eagerly close before constructing the (potentially large) JS result.
            drop(opened_file);

            match res {
                Err(err) => {
                    let err_js = system_type_error(&err, global_this);
                    let rejected_value = JSPromise::rejected_promise(global_this, err_js).to_js();
                    return Ok(rejected_value);
                }
                Ok(result) => {
                    body = HTTPRequestBody::AnyBlob(blob::Any::from_owned_slice(
                        result.slice().to_vec(),
                    ));
                }
            }
        }
    }

    // Automatic request-body compression. Only buffered bodies (Blob bytes,
    // ArrayBuffer/TypedArray, string) are handled; ReadableStream and sendfile
    // are skipped. S3 destinations replace the header set with a signed one,
    // so compression is skipped there too. Without a dispatcher, the compression runs on the
    // HTTP thread (HTTPClient::compress_body_for_send) so it can reuse CompressorState's shared
    // scratch buffer; here we only commit to it by appending Content-Encoding
    // and forwarding the option.
    if let Some(compress_opt) = &compress
        && let HTTPRequestBody::AnyBlob(_) = &body
        && !url.is_s3()
    {
        let already_has_encoding = headers
            .as_ref()
            .and_then(|h| h.get_content_encoding())
            .is_some();
        if !already_has_encoding && !body.slice().is_empty() {
            headers
                .get_or_insert_default()
                .append(b"Content-Encoding", compress_opt.encoding.header_value());
        } else {
            compress = None;
        }
    } else {
        compress = None;
    }

    // Read before the S3 branch replaces `url_proxy_buffer`, which `proxy` borrows.
    let has_proxy = proxy.is_some();
    if url.is_s3() {
        // get ENV config — `Transpiler::env_mut` is the safe accessor for the
        // process-singleton dotenv loader (set during init).
        let env_creds = bun_removable_features::call_removable_or!(
            S3Client,
            Throw,
            {
                return Err(crate::removed_feature::throw_for_removed_feature(
                    global_this,
                    bun_removable_features::Feature::S3Client,
                ));
            },
            s3_credentials_for_fetch,
            global_this
        );
        let mut credentials_with_options = s3::S3CredentialsWithOptions {
            credentials: env_creds,
            options: Default::default(),
            acl: None,
            storage_class: None,
            ..Default::default()
        };
        // `defer credentialsWithOptions.deinit()` → Drop.

        if let Some(options) = options_object {
            if let Some(s3_options) =
                options.get_common_string(global_this, jsc::CommonString::FetchOptionS3)?
            {
                let s3_options: JSValue = s3_options;
                if s3_options.is_object() {
                    s3_options.ensure_still_alive();
                    use crate::webcore::s3_client::S3CredentialsExt as _;
                    credentials_with_options = <s3::S3Credentials>::get_credentials_with_options(
                        &credentials_with_options.credentials,
                        Default::default(),
                        Some(s3_options),
                        None,
                        None,
                        false,
                        global_this,
                    )?;
                }
            }
        }

        if let HTTPRequestBody::ReadableStream(ref readable_stream) = body {
            // we cannot direct stream to s3 we need to use multi part upload
            // `defer body.ReadableStream.deinit()` → Drop on `body` scope exit.

            if !matches!(method.known(), Some(Method::PUT | Method::POST)) {
                return Ok(JSPromise::rejected_promise(
                    global_this,
                    global_this.create_error_instance(format_args!(
                        "Only POST and PUT do support body when using S3"
                    )),
                )
                .to_js());
            }
            let promise = jsc::JSPromiseStrong::init(global_this);
            let promise_value = promise.value();

            let proxy_url: Option<&[u8]> = if let Some(proxy) = &proxy {
                Some(proxy.href)
            } else if proxy_direct {
                Some(b"")
            } else {
                None
            };

            let s3_stream = S3StreamWrapper {
                url: BunString::create_atom_if_possible(url.href),
                promise,
                global: jsc::GlobalRef::from(global_this),
            };
            let _ = s3::upload_stream(
                credentials_with_options.credentials.dupe(),
                url.s3_path(),
                readable_stream.get().unwrap(),
                &global_this.js_thread(context),
                credentials_with_options.options,
                credentials_with_options.acl,
                credentials_with_options.storage_class,
                headers.as_ref().and_then(|h| h.get_content_type()),
                headers.as_ref().and_then(|h| h.get_content_disposition()),
                headers.as_ref().and_then(|h| h.get_content_encoding()),
                proxy_url,
                credentials_with_options.request_payer,
                Some(Box::new(move |result| {
                    let _ = s3_stream.resolve(result);
                })),
            );
            return Ok(promise_value);
        }
        let sign_method = match method.known() {
            Some(Method::POST) => Method::PUT,
            Some(verb) => verb,
            None => {
                return Ok(JSPromise::rejected_promise(
                    global_this,
                    s3::get_js_sign_error(bun_s3_signing::Error::InvalidMethod, global_this),
                )
                .to_js());
            }
        };
        method = sign_method.into();

        let mut result = match credentials_with_options.credentials.sign_request::<false>(
            &SignOptions {
                path: url.s3_path(),
                method: sign_method,
                ..Default::default()
            },
            None,
        ) {
            Ok(r) => r,
            Err(sign_err) => {
                return Ok(JSPromise::rejected_promise(
                    global_this,
                    s3::get_js_sign_error(sign_err.into(), global_this),
                )
                .to_js());
            }
        };
        // `defer result.deinit()` → Drop.

        if let Some(proxy_) = &proxy {
            // proxy and url are in the same buffer lets replace it
            let mut buffer = vec![0u8; result.url.len() + proxy_.href.len()];
            buffer[0..result.url.len()].copy_from_slice(&result.url);
            buffer[result.url.len()..].copy_from_slice(proxy_.href);
            url_proxy_buffer = buffer;

            url = ZigURL::parse(&url_proxy_buffer[0..result.url.len()]);
        } else {
            // replace headers and url of the request
            // allocator.free(url_proxy_buffer) — old Vec dropped on reassign.
            url_proxy_buffer = core::mem::take(&mut result.url).into();
            url = ZigURL::parse(&url_proxy_buffer[..]);
            // result.url = ""; — fetch now owns this (mem::take above)
        }

        headers = Some(result.headers(
            range.as_ref().map(|range| range.as_bytes()),
            headers.as_ref().and_then(|h| h.get_content_type()),
        ));
    }

    // Decided before anything is queued, so an unusable framing header rejects up front.
    let mut stream_framing = StreamFraming::default();
    if matches!(body, HTTPRequestBody::ReadableStream(_))
        && let Some(request_headers) = &headers
    {
        stream_framing = if upgraded_connection {
            StreamFraming::for_upgrade(request_headers)
        } else {
            match StreamFraming::for_body(request_headers) {
                Ok(framing) => framing,
                Err(invalid) => {
                    let err = global_this.to_type_error(
                        jsc::ErrorCode::HTTP_INVALID_HEADER_VALUE,
                        format_args!(
                            "Invalid value \"{}\" for header \"{}\"",
                            bstr::BStr::new(invalid.value),
                            invalid.name
                        ),
                    );
                    return reject_before_send(global_this, &body, err);
                }
            }
        };
    }

    let (mut phase_timeouts, mut timeout_error) = (None, None);
    if let Some(route) = route_of_timeouts {
        let seconds = |name| -> JsResult<_> {
            let ms = route.get(global_this, name)?.and_then(JSValue::get_number);
            Ok(ms.map(|ms| (ms / 1000.0).ceil() as core::ffi::c_uint))
        };
        let timeouts = [
            seconds("connectTimeout")?,
            seconds("headersTimeout")?,
            seconds("bodyTimeout")?.filter(|_| !upgraded_connection),
        ];
        phase_timeouts = Some(timeouts).filter(|it| *it != [None; 3]);
        if phase_timeouts.is_some()
            && let Some(make) =
                (route.get(global_this, "timeoutError")?).filter(|it| it.is_object())
        {
            timeout_error = Some(Box::new(fetch_tasklet::TimeoutError {
                make: jsc::Weak::create_passive(make, global_this),
                is_cause: matches!(entry, Entry::Fetch),
                made: Default::default(),
            }));
        }
    }
    let signal_of_route = match route {
        Some(route) => route.fast_get(global_this, jsc::BuiltinName::signal)?,
        None => None,
    };

    // Only create this after we have validated all the input.
    // or else we will leak it
    let promise = jsc::JSPromiseStrong::init(global_this);

    let promise_val = promise.value();

    let url_len = url.href.len();
    let mut request_headers = headers.take().unwrap_or_default();
    let fetch_options = FetchOptions {
        dispatcher: dispatcher.map(|(value, is_global)| fetch_tasklet::Dispatcher {
            value,
            is_global,
            timeout_ms: disable_timeout.then_some(0.0).or(timeout_ms),
            sends_text: compress.is_none() && body.is_text(),
            file: file_for_dispatcher,
        }),
        method: method.to_ref(&mut request_headers),
        url_len,
        headers: request_headers,
        body,
        stream_framing,
        disable_keepalive,
        disable_timeout,
        idle_timeout_seconds,
        phase_timeouts,
        timeout_error,
        disable_decompression,
        max_redirects,
        reject_unauthorized,
        redirect_type,
        verbose,
        proxy: if has_proxy {
            fetch_tasklet::ProxyPolicy::Explicit {
                respect_no_proxy: proxy_respects_no_proxy,
            }
        } else if proxy_direct {
            fetch_tasklet::ProxyPolicy::Direct
        } else {
            fetch_tasklet::ProxyPolicy::Env
        },
        proxy_headers: proxy_headers.take(),
        url_proxy_buffer: url_proxy_buffer.into_boxed_slice(),
        signal,
        signal_of_route: signal_of_route.and_then(AbortSignal::ref_from_js),
        ssl_config: ssl_config.take(),
        upgraded_connection,
        forced_protocol,
        compress,
        check_server_identity: if check_server_identity.is_empty_or_undefined_or_null() {
            jsc::strong::Optional::empty()
        } else {
            jsc::strong::Optional::create(check_server_identity, global_this)
        },
        unix_socket_path: core::mem::take(&mut unix_socket_path),
        pool,
        bypass_pool,
        fetch_session: session_hold,
        session_check_server_identity,
    };

    FetchTasklet::queue(
        &global_this.js_thread(context),
        fetch_options,
        // Pass the Strong value instead of creating a new one, or else we
        // will leak it
        // see https://github.com/oven-sh/bun/issues/2985
        promise,
    )?;

    // `body` has been *moved* into `FetchOptions`; the FetchTasklet now owns
    // the single live reference.

    Ok(promise_val)
}

// ──────────────────────────────────────────────────────────────────────────
// S3 ReadableStream upload Wrapper
// ──────────────────────────────────────────────────────────────────────────

struct S3StreamWrapper {
    promise: jsc::JSPromiseStrong,
    url: BunString,
    global: jsc::GlobalRef,
}

impl S3StreamWrapper {
    fn resolve(mut self, result: s3::S3UploadResult) -> JsResult<()> {
        let global = &*self.global;
        match result {
            s3::S3UploadResult::Success => {
                let response = RefPtr::new(Response::init(
                    response::Init {
                        method: Method::PUT,
                        status_code: 200,
                        ..Default::default()
                    },
                    Body::new(BodyValue::Empty),
                    self.url,
                    false,
                ));
                let response_js = response.to_js(global);
                response_js.ensure_still_alive();
                self.promise.resolve(global, response_js)?;
            }
            s3::S3UploadResult::Failure(err) => {
                // A response can leave this machine, so it does not show what an environment variable holds.
                let fixed = s3::Error::get_sign_error_code_and_message(
                    bun_s3_signing::Error::InvalidEndpoint,
                );
                let message = if err.code == fixed.code {
                    fixed.message
                } else {
                    err.message
                };
                let response = RefPtr::new(Response::init(
                    response::Init {
                        method: Method::PUT,
                        status_code: 500,
                        status_text: BunString::create_atom_if_possible(err.code),
                        ..Default::default()
                    },
                    Body::new(BodyValue::InternalBlob(InternalBlob::from_string_bytes(
                        message.to_vec(),
                    ))),
                    self.url,
                    false,
                ));

                let response_js = response.to_js(global);
                response_js.ensure_still_alive();
                self.promise.resolve(global, response_js)?;
            }
        }
        Ok(())
    }
}
