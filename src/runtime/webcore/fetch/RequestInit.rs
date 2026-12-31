//! Where each member of `fetch(input, init)` and `new Request(input, init)` comes from, and how the members they share are read.

use bun_http::FetchRedirect;
use bun_jsc::{
    AbortSignalRef, BuiltinName, CommonString, JSGlobalObject, JSValue, JsError, JsResult,
};

use crate::generated_bindgen::response::js_Request;
use crate::webcore::response::HeadersRef;
use crate::webcore::{AbortSignal, FetchHeaders, Request};

#[derive(Clone, Copy)]
pub(crate) enum Input<'a> {
    /// A Request that nothing has tampered with. Its fields are read, not its getters.
    Request(&'a Request),
    /// Any other object. It's read like `init`.
    Object(JSValue),
}

/// `init` wins over `input`.
#[derive(Clone, Copy)]
pub(crate) struct InitSources<'a> {
    /// `init`, if it's an object.
    pub(crate) init: Option<JSValue>,
    /// `input`, unless it's a URL.
    pub(crate) input: Option<Input<'a>>,
}

impl<'a> InitSources<'a> {
    /// Reads one member. `from_js` returns `None` for an object that doesn't decide it.
    #[inline]
    pub(crate) fn member<T>(
        &self,
        mut from_js: impl FnMut(JSValue) -> JsResult<Option<T>>,
        from_request: impl FnOnce(&'a Request) -> JsResult<Option<T>>,
    ) -> JsResult<Option<T>> {
        if let Some(init) = self.init
            && let Some(value) = from_js(init)?
        {
            return Ok(Some(value));
        }
        match self.input {
            Some(Input::Request(request)) => from_request(request),
            Some(Input::Object(object)) => from_js(object),
            None => Ok(None),
        }
    }

    /// [`Self::member`] for one that [`Input::Request`] doesn't decide.
    #[inline]
    pub(crate) fn object_member<T>(
        &self,
        from_js: impl FnMut(JSValue) -> JsResult<Option<T>>,
    ) -> JsResult<Option<T>> {
        self.member(from_js, |_| Ok(None))
    }

    /// Reads an option of Bun's, which a Request doesn't carry. `parse` returns `None` for a value that doesn't decide it.
    #[inline]
    pub(crate) fn option<T>(
        &self,
        global: &JSGlobalObject,
        key: CommonString,
        mut parse: impl FnMut(JSValue) -> JsResult<Option<T>>,
    ) -> JsResult<Option<T>> {
        self.object_member(|object| match object.get_common_string(global, key)? {
            Some(value) => parse(value),
            None => Ok(None),
        })
    }
}

/// `true`, `false` or a number, which is how Bun's on/off options are written.
pub(crate) fn flag(value: JSValue) -> Option<bool> {
    if let Some(boolean) = value.get_boolean() {
        Some(boolean)
    } else if value.is_number() {
        Some(value.to_int32() != 0)
    } else {
        None
    }
}

/// The `signal` member (WebIDL `AbortSignal?`): present unless undefined, and `null` detaches the input's signal.
pub(crate) fn signal_member(
    global: &JSGlobalObject,
    object: JSValue,
    not_a_signal: impl FnOnce() -> JsError,
) -> JsResult<Option<Option<AbortSignalRef>>> {
    let Some(value) = object.fast_get(global, BuiltinName::signal)? else {
        return Ok(None);
    };
    if value.is_null() {
        return Ok(Some(None));
    }
    match AbortSignal::ref_from_js(value) {
        Some(signal) => Ok(Some(Some(signal))),
        None => Err(not_a_signal()),
    }
}

pub(crate) fn redirect_member(
    global: &JSGlobalObject,
    object: JSValue,
) -> JsResult<Option<FetchRedirect>> {
    let value = object.fast_get(global, BuiltinName::redirect)?;
    (value.filter(|it| !it.is_null()))
        .map(|it| it.to_enum(global, "redirect"))
        .transpose()
}

/// The `dispatcher` member. A Request has no such property, but keeps the one it was made with.
pub(crate) fn dispatcher_member(
    global: &JSGlobalObject,
    object: JSValue,
) -> JsResult<Option<JSValue>> {
    let own = object.get_common_string(global, CommonString::FetchOptionDispatcher)?;
    Ok(own.filter(|value| value.to_boolean()).or_else(|| {
        (object.is::<Request>().then_some(object)).and_then(js_Request::dispatcher_get_cached)
    }))
}

/// A `headers` member that has fields.
pub(crate) enum HeadersInit {
    /// The list of the caller's own `Headers`.
    Shared(HeadersRef),
    /// Made from a record or a sequence of pairs.
    Created(HeadersRef),
}

impl HeadersInit {
    /// Returns `None` if `value` has no fields.
    pub(crate) fn from_js(global: &JSGlobalObject, value: JSValue) -> JsResult<Option<Self>> {
        let Some(headers) = HeadersRef::cast_as_init(global, value) else {
            return Ok(HeadersRef::create_from_js(global, value)?.map(Self::Created));
        };
        Ok((!headers.is_empty()).then_some(Self::Shared(headers)))
    }

    /// A list of its own for a `RequestInit` or `ResponseInit` `headers` member. Returns `None` if it's empty.
    pub(crate) fn copy_from_js(
        global: &JSGlobalObject,
        value: JSValue,
    ) -> JsResult<Option<HeadersRef>> {
        Ok(Self::from_js(global, value)?.map(|init| match init {
            Self::Shared(headers) => headers.clone_this(),
            Self::Created(headers) => headers,
        }))
    }

    pub(crate) fn get(&self) -> &FetchHeaders {
        match self {
            Self::Shared(headers) | Self::Created(headers) => headers,
        }
    }
}
