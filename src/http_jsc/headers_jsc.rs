//! JSC bridges for `bun.http.{Headers,H2Client,H3Client}`. Keeps `src/http/`
//! free of JSC types.

use core::sync::atomic::Ordering;

use bun_http::Headers;
use bun_jsc::{FetchHeaders, HTTPHeaderName, JSGlobalObject, JsError, JsResult};

use crate::generated_bindgen::headers_jsc::{H2LiveCounts, H3LiveCounts};

/// `Headers` indexes its buffer with `u32` `StringPointer`s, so the total size can't exceed `u32::MAX`.
fn throw_headers_too_large(global: &JSGlobalObject) -> JsError {
    global.throw_value(global.create_range_error_instance(format_args!(
        "Headers exceed the maximum total size of {} bytes",
        u32::MAX
    )))
}

/// Moved up from `bun_http` so it can
/// name `FetchHeaders` directly instead of dispatching through a vtable.
///
/// `body_content_type` is `Some(ct)` only when the body has a *user-set*
/// content-type (callers gate on `has_content_type_from_user()` before passing
/// `content_type()`); `None` means no body or no user-set content-type.
pub fn from_fetch_headers(
    global: &JSGlobalObject,
    fetch_headers: Option<&FetchHeaders>,
    body_content_type: Option<&[u8]>,
) -> JsResult<Headers> {
    try_from_fetch_headers(fetch_headers, body_content_type)
        .ok_or_else(|| throw_headers_too_large(global))
}

/// `None` where [`from_fetch_headers`] throws.
pub fn try_from_fetch_headers(
    fetch_headers: Option<&FetchHeaders>,
    body_content_type: Option<&[u8]>,
) -> Option<Headers> {
    let content_type = body_content_type
        .filter(|_| !fetch_headers.is_some_and(|it| it.fast_has(HTTPHeaderName::ContentType)));
    let (mut count, mut length) = fetch_headers.map_or((0, 0), FetchHeaders::count);
    if let Some(content_type) = content_type {
        count += 1;
        length += b"Content-Type".len() + content_type.len();
    }
    u32::try_from(length).ok()?;
    let mut headers = Headers::default();
    headers.buf.reserve_exact(length);
    bun_core::handle_oom(headers.entries.ensure_total_capacity(count));
    if let Some(fetch_headers) = fetch_headers {
        fetch_headers.append_to(&mut headers);
    }
    // TODO: maybe we should send Content-Type header first instead of last?
    if let Some(content_type) = content_type {
        headers.append(b"Content-Type", content_type);
    }
    Some(headers)
}

pub(crate) fn h2_live_counts() -> H2LiveCounts {
    use bun_http::h2_client;
    H2LiveCounts {
        sessions: h2_client::live_sessions.load(Ordering::Relaxed),
        streams: h2_client::live_streams.load(Ordering::Relaxed),
    }
}

pub(crate) fn h3_live_counts() -> H3LiveCounts {
    use bun_http::h3_client;
    H3LiveCounts {
        sessions: h3_client::live_sessions.load(Ordering::Relaxed),
        streams: h3_client::live_streams.load(Ordering::Relaxed),
    }
}
