//! <https://url.spec.whatwg.org/#url-class>

use core::cell::{Ref, RefCell};

use bun_alloc::AllocError;
use bun_core::fmt::{ItoaBuf, itoa};
use bun_core::strings::{ByteSet, CodeUnits, narrow_ascii_u16};
use bun_core::{EncodedSlice, String, WTFString, WTFStringImplExt as _, WTFStringImplStruct};
use bun_url::whatwg::{Parsed, URL, is_tab_or_newline, split_host, without_tabs_and_newlines};

use super::{URLSearchParams, inspect};
use crate::bindgen::{
    Error, Fillable, Fresh, JsHeap, JsLocal, JsPayload, JsScope, JsStructure, JsWrapper, Result,
};
use crate::generated_bindgen::domurl::{self as generated, js_URL};
use crate::resolve_path_jsc::resolve_in_working_directory;
use crate::virtual_machine::VirtualMachine;
use crate::{ErrorCode, JSGlobalObject, JSObject, JSString, JSValue, JsError, JsResult};

/// To release a string can run the finalizer of an addon, so `url` is replaced and never changed in place.
pub struct DOMURL {
    url: RefCell<Parsed>,
    initial_cost: u16,
}

type This<'a> = JsWrapper<'a, DOMURL>;
type Text<'a> = JsLocal<'a, JSString>;

/// The last base that was valid, and what it was parsed from. A program tends to use one base many times.
#[derive(Default)]
pub(crate) struct LastBaseURL(RefCell<Option<(WTFString, Parsed)>>);

impl LastBaseURL {
    pub(crate) fn clear(&self) {
        drop(self.0.take());
    }
}

#[derive(Debug, Copy, Clone, Eq, PartialEq, thiserror::Error, strum::IntoStaticStr)]
pub enum ToFileSystemPathError {
    #[error("NotFileUrl")]
    NotFileUrl,
    #[error("InvalidPath")]
    InvalidPath,
    #[error("InvalidHost")]
    InvalidHost,
    #[error("Js")]
    Js(JsError),
}

fn is_one_of(set: &'static [u8]) -> impl Fn(u16) -> bool {
    move |unit| set.iter().any(|&it| unit == u16::from(it))
}

fn is_ascii_and(test: fn(&u8) -> bool) -> impl Fn(u16) -> bool {
    move |unit| u8::try_from(unit).is_ok_and(|it| test(&it))
}

#[inline]
fn parse_alone(input: &WTFStringImplStruct) -> Option<Parsed> {
    let url = Parsed::from_wtf(input, None);
    url.is_valid().then_some(url)
}

/// An HTTP URL with a plain ASCII host, up to its path, query or fragment. Those are never invalid, but slow to encode.
#[inline]
fn plain_http_origin(url: &[u16]) -> Option<WTFString> {
    /// Far below the length at which the encoded URL does not fit in a string.
    const MAX_LENGTH: usize = 1 << 20;
    static HOST_AND_PORT: ByteSet = ByteSet::new(&[b'-'..=b'.', b'0'..=b':', b'a'..=b'z']);
    let authority = (url.strip_prefix(&b"https://".map(u16::from)))
        .or_else(|| url.strip_prefix(&b"http://".map(u16::from)))?;
    let is_plain = |unit| u8::try_from(unit).is_ok_and(|it| HOST_AND_PORT.contains(it));
    let length = authority.iter().position(|&unit| !is_plain(unit))?;
    if length == 0 || !is_one_of(b"/?#")(authority[length]) || url.len() >= MAX_LENGTH {
        return None;
    }
    let origin = &url[..=url.len() - authority.len() + length];
    WTFString::try_from_latin1(narrow_ascii_u16(origin, &mut [0; 128])?).ok()
}

/// It is not valid if `base` is not.
fn parse_against(
    heap: &JsHeap<'_>,
    input: &WTFStringImplStruct,
    base: &WTFStringImplStruct,
) -> JsResult<Parsed> {
    let last = &VirtualMachine::get().rare_data().last_base_url.0;
    if let Some((text, parsed)) = &*last.borrow()
        && text.eq_code_units(base)
    {
        return Ok(Parsed::from_wtf(input, Some(parsed)));
    }
    let parsed = Parsed::from_wtf(base, None);
    if !parsed.is_valid() {
        return Ok(parsed);
    }
    let result = Parsed::from_wtf(input, Some(&parsed));
    heap.release(last.replace(Some((base.into(), parsed))))?;
    Ok(result)
}

#[inline]
fn parse<'a, R>(
    heap: &JsHeap<'a>,
    input: Text<'a>,
    base: Option<Text<'a>>,
    then: impl FnOnce(Parsed) -> R,
) -> JsResult<Option<R>> {
    let input = input.resolve(heap)?;
    let url = match base {
        None => Parsed::from_wtf(&input, None),
        Some(base) => parse_against(heap, &input, &*base.resolve(heap)?)?,
    };
    Ok(url.is_valid().then(|| then(url)))
}

/// `ERR_INVALID_URL` of Node, which is a plain `TypeError`.
#[cold]
fn invalid_url<'a>(heap: &JsHeap<'a>, input: Text<'a>, base: Option<Text<'a>>) -> Error<'a> {
    use generated::InvalidURLWord::{Base, Code, ErrInvalidUrl, Input};
    let code = ErrInvalidUrl.to_js_string(heap).upcast();
    let properties = ([(Code, Some(code)), (Input, Some(input)), (Base, base)].into_iter())
        .filter_map(|(name, it)| Some((name.to_js_string(heap), it?.as_value())));
    heap.type_error_with(format_args!("Invalid URL"), properties)
}

fn port_of(url: &URL) -> Option<u16> {
    u16::try_from(url.port()).ok()
}

fn protocol_is(url: &URL, protocols: &[&[u8]]) -> bool {
    let protocol = url.protocol();
    protocols.iter().any(|it| protocol.eq_ascii(it))
}

fn is_file(url: &URL) -> bool {
    protocol_is(url, &[b"file"])
}

fn cannot_have_credentials_or_port(url: &URL) -> bool {
    url.host().len == 0 || is_file(url)
}

fn has_encoded_separator(url: &URL) -> bool {
    let path = url.pathname();
    path.index_of_ascii(b'%').is_some_and(|first| {
        let has = |escape| path.substring(first).contains_ignore_ascii_case(escape);
        has(b"%2f") || (cfg!(windows) && has(b"%5c"))
    })
}

type Component = core::result::Result<WTFString, AllocError>;

fn origin(url: &URL) -> Component {
    if url.is_http_or_https() || protocol_is(url, &[b"wss", b"ws", b"ftp"]) {
        return WTFString::try_from_string(url.protocol_host_and_port());
    }
    if protocol_is(url, &[b"blob"]) {
        let inner = Parsed::from_wtf(&*WTFString::try_copy(url.pathname())?, None);
        if inner.is_http_or_https() || is_file(&inner) {
            return WTFString::try_from_string(inner.protocol_host_and_port());
        }
    }
    WTFString::try_from_latin1(b"null")
}

fn protocol(url: &URL) -> Component {
    WTFString::try_concat([url.protocol(), EncodedSlice::latin1(b":")])
}

fn host(url: &URL) -> Component {
    WTFString::try_from_string(url.hostname())
}

fn port(url: &URL) -> Component {
    match port_of(url) {
        Some(port) => WTFString::try_from_latin1(itoa(&mut ItoaBuf::new(), port)),
        None => Ok(WTFString::empty()),
    }
}

fn search(url: &URL) -> EncodedSlice<'_> {
    match url.query_with_leading_question_mark() {
        search if search.len > 1 => search,
        _ => EncodedSlice::EMPTY,
    }
}

fn hash(url: &URL) -> EncodedSlice<'_> {
    match url.fragment_identifier_with_leading_number_sign() {
        hash if hash.len > 1 => hash,
        _ => EncodedSlice::EMPTY,
    }
}

/// <https://url.spec.whatwg.org/#port-state> with a state override. `None` is failure.
fn parse_port(text: EncodedSlice<'_>, url: &URL) -> Option<Option<u16>> {
    let (mut port, mut has_digit) = (0u32, false);
    for index in 0..text.len {
        match u8::try_from(text.char_at(index)) {
            Ok(b'\t' | b'\n' | b'\r') => {}
            Ok(digit @ b'0'..=b'9') if port <= u16::MAX.into() => {
                (port, has_digit) = (port * 10 + u32::from(digit - b'0'), true);
            }
            _ if has_digit => break,
            _ => return None,
        }
    }
    if !has_digit {
        return (text.len == 0).then_some(None);
    }
    let port = u16::try_from(port).ok()?;
    Some((!url.is_default_port(port)).then_some(port))
}

/// <https://url.spec.whatwg.org/#dom-url-host>
fn set_host_and_port(url: &mut Parsed, value: EncodedSlice<'_>) -> bool {
    let (host, port) = split_host(value, url.has_special_scheme());
    if port.is_some() && (is_file(url) || host.all(is_tab_or_newline)) {
        return false;
    }
    if !url.set_host(host) {
        return false;
    }
    if let Some(port) = (port.filter(|it| it.len > 0)).and_then(|it| parse_port(it, url))
        && port != port_of(url)
    {
        url.set_port(port);
    }
    true
}

/// <https://url.spec.whatwg.org/#dom-url-pathname>
fn set_pathname(url: &mut Parsed, value: EncodedSlice<'_>) -> bool {
    if url.has_opaque_path() {
        return false;
    }
    let Ok(stripped) = without_tabs_and_newlines(value) else {
        return false;
    };
    let path = stripped.as_ref().map_or(value, |it| it.to_encoded_slice());
    // https://url.spec.whatwg.org/#url-serializing
    url.set_pathname(match path.eq_ascii(b"//") {
        true => EncodedSlice::latin1(b"/.//"),
        false => path,
    });
    true
}

type Params<'a> = JsWrapper<'a, URLSearchParams>;

#[inline]
fn changed_params<'a>(url: This<'a>, heap: &JsHeap<'a>) -> Option<Params<'a>> {
    js_URL::search_params(url, heap).filter(|it| it.payload_guard().has_changed.get())
}

impl DOMURL {
    fn new(url: Parsed) -> Self {
        let initial_cost = u16::try_from(url.string().cost_during_gc()).unwrap_or(u16::MAX);
        let url = RefCell::new(url);
        Self { url, initial_cost }
    }

    /// With what has been done to `searchParams`.
    #[inline]
    fn url<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> JsResult<Ref<'_, Parsed>> {
        self.catch_up(this, heap)?;
        Ok(self.url.borrow())
    }

    #[inline]
    fn catch_up<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> JsResult<()> {
        changed_params(this, heap).map_or(Ok(()), |it| self.catch_up_with(this, heap, it))
    }

    #[cold]
    fn catch_up_with(&self, this: This<'_>, heap: &JsHeap<'_>, params: Params<'_>) -> JsResult<()> {
        heap.release(self.take_query_from(this, params)?)
    }

    /// Returns what it has replaced.
    #[cold]
    fn take_query_from(
        &self,
        this: This<'_>,
        params: Params<'_>,
    ) -> core::result::Result<Parsed, AllocError> {
        let params = params.payload_guard();
        let query = params.serialize()?;
        let mut url = self.url.borrow().clone();
        if query.length() == 0 {
            url.remove_query();
        } else {
            url.set_query(query.to_encoded_slice());
        }
        params.has_changed.set(false);
        js_URL::clear_href(this);
        Ok(self.url.replace(url))
    }

    /// The inner error: `searchParams` is empty now.
    fn replace<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        url: Parsed,
    ) -> JsResult<core::result::Result<(), AllocError>> {
        let params = js_URL::search_params(this, heap);
        let (pairs, result) = params
            .map(|it| it.payload_guard().set_search(it, search(&url)))
            .unzip();
        js_URL::clear_href(this);
        heap.release((self.url.replace(url), pairs))?;
        if let Some(params) = params {
            (params.payload_guard().reported_size).report_growth(heap, params.as_value());
        }
        Ok(result.unwrap_or(Ok(())))
    }

    /// `change` returns whether to keep what it has done. Nothing happens if the result is not valid.
    fn change<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
        change: impl FnOnce(&mut Parsed, EncodedSlice<'_>) -> bool,
    ) -> Result<'a, ()> {
        let value = value.resolve(heap)?;
        let outdated = changed_params(this, heap).map(|it| self.take_query_from(this, it));
        let outdated = outdated.transpose()?;
        let mut url = self.url.borrow().clone();
        if change(&mut url, value.to_encoded_slice())
            && let Some(url) = parse_alone(url.string())
        {
            let _ = self.replace(this, heap, url)?;
        }
        Ok(outdated.map_or(Ok(()), |it| heap.release(it))?)
    }

    #[inline]
    fn part<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        part: impl FnOnce(&URL) -> EncodedSlice<'_>,
    ) -> Result<'a, Text<'a>> {
        let copy = heap.prepare_copy(part(&*self.url(this, heap)?))?;
        Ok(copy.finish(heap))
    }

    #[inline]
    fn component<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        component: impl FnOnce(&URL) -> Component,
    ) -> Result<'a, Text<'a>> {
        let string = component(&*self.url(this, heap)?)?;
        Ok(heap.adopt_string(string))
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.initial_cost.into()
    }

    pub(crate) fn memory_cost(&self) -> usize {
        self.url.borrow().string().byte_length()
    }

    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
        url: Text<'a>,
        base: Option<Text<'a>>,
    ) -> Result<'a, This<'a>> {
        let this = parse(heap, url, base, |parsed| {
            let is_href = (url.resolved(heap))
                .is_some_and(|it| core::ptr::eq(&raw const *it, parsed.string()));
            let this = structure.create(heap, Self::new(parsed));
            if is_href {
                js_URL::set_href(this, heap, url);
            }
            this
        })?;
        this.ok_or_else(|| invalid_url(heap, url, base))
    }

    pub(crate) fn parse<'a>(
        heap: &JsHeap<'a>,
        url: Text<'a>,
        base: Option<Text<'a>>,
    ) -> JsResult<Option<This<'a>>> {
        parse(heap, url, base, |url| Self::new(url).into_js(heap))
    }

    pub(crate) fn can_parse<'a>(
        heap: &JsHeap<'a>,
        url: Text<'a>,
        base: Option<Text<'a>>,
    ) -> JsResult<bool> {
        if base.is_some() {
            return Ok(parse(heap, url, base, drop)?.is_some());
        }
        let url = url.resolve(heap)?;
        if let CodeUnits::U16(utf16) = url.to_encoded_slice().code_units()
            && let Some(origin) = plain_http_origin(utf16)
        {
            return Ok(Parsed::from_wtf(&origin, None).is_valid());
        }
        Ok(Parsed::from_wtf(&url, None).is_valid())
    }

    /// `new URL(href)`
    pub fn create<'a>(heap: &JsHeap<'a>, href: String) -> Result<'a, This<'a>> {
        let href = WTFString::try_from_string(href)?;
        match parse_alone(&href) {
            Some(url) => Ok(Self::new(url).into_js(heap.default_realm())),
            None => Err(invalid_url(heap, heap.adopt_string(href), None)),
        }
    }

    #[inline]
    pub(crate) fn get_href<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        match js_URL::href(this, heap) {
            Some(href) if changed_params(this, heap).is_none() => Ok(href),
            _ => self.create_href(this, heap),
        }
    }

    #[inline(never)]
    fn create_href<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        let href = WTFString::from(self.url(this, heap)?.string());
        let href = heap.adopt_string(href);
        js_URL::set_href(this, heap, href);
        Ok(href)
    }

    pub(crate) fn has_same_href_as<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        other: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(other) = other.as_wrapper::<Self>() else {
            return Ok(JsLocal::boolean(false));
        };
        let payload = other.payload_guard();
        payload.catch_up(other, heap)?;
        self.catch_up(this, heap)?;
        let (ours, theirs) = (self.url.borrow(), payload.url.borrow());
        let is_same = ours.string().eq_code_units(theirs.string());
        Ok(JsLocal::boolean(is_same))
    }

    pub(crate) fn set_href<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        let result = parse(heap, value, None, |url| self.replace(this, heap, url))?;
        Ok(result.ok_or_else(|| invalid_url(heap, value, None))???)
    }

    pub(crate) fn get_origin<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.component(this, heap, origin)
    }

    pub(crate) fn get_protocol<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Text<'a>> {
        self.component(this, heap, protocol)
    }

    pub(crate) fn set_protocol<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, |url, value| {
            url.set_protocol(value);
            true
        })
    }

    pub(crate) fn get_username<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Text<'a>> {
        self.part(this, heap, URL::encoded_username)
    }

    pub(crate) fn set_username<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, |url, value| {
            if cannot_have_credentials_or_port(url) {
                return false;
            }
            url.set_username(value);
            true
        })
    }

    pub(crate) fn get_password<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Text<'a>> {
        self.part(this, heap, URL::encoded_password)
    }

    pub(crate) fn set_password<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, |url, value| {
            if cannot_have_credentials_or_port(url) {
                return false;
            }
            url.set_password(value);
            true
        })
    }

    pub(crate) fn get_host<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.component(this, heap, host)
    }

    pub(crate) fn set_host<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, set_host_and_port)
    }

    pub(crate) fn get_hostname<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Text<'a>> {
        self.part(this, heap, URL::host)
    }

    pub(crate) fn set_hostname<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, Parsed::set_host)
    }

    pub(crate) fn get_port<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.component(this, heap, port)
    }

    pub(crate) fn set_port<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, |url, value| {
            if cannot_have_credentials_or_port(url) {
                return false;
            }
            (parse_port(value, url).map(|port| url.set_port(port))).is_some()
        })
    }

    pub(crate) fn get_pathname<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Text<'a>> {
        self.part(this, heap, URL::pathname)
    }

    pub(crate) fn set_pathname<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, set_pathname)
    }

    pub(crate) fn get_hash<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.part(this, heap, hash)
    }

    pub(crate) fn set_hash<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        self.change(this, heap, value, |url, value| {
            if value.len == 0 {
                url.remove_fragment_identifier();
            } else {
                url.set_fragment_identifier(value.substring(value.starts_with_ascii(b"#").into()));
            }
            true
        })
    }

    pub(crate) fn get_search<'a>(&self, this: This<'a>, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        self.part(this, heap, search)
    }

    pub(crate) fn set_search<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        let mut result = Ok(());
        self.change(this, heap, value, |url, value| {
            if value.len == 0 {
                url.remove_query();
            } else if !value.contains_ascii(b'#') {
                url.set_query(value);
            } else {
                result = WTFString::try_copy_expanding(value, b'#', b"%23")
                    .map(|escaped| url.set_query(escaped.to_encoded_slice()));
            }
            result.is_ok()
        })?;
        Ok(result?)
    }

    #[inline]
    pub(crate) fn get_search_params<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Params<'a>> {
        (js_URL::search_params(this, heap))
            .map_or_else(|| self.create_search_params(this, heap), Ok)
    }

    #[inline(never)]
    fn create_search_params<'a>(
        &self,
        this: This<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Params<'a>> {
        let params = URLSearchParams::from_search(search(&self.url.borrow()))?;
        let params = params.into_js(this.realm(heap));
        js_URL::set_search_params(this, heap, params);
        Ok(params)
    }

    pub(crate) fn inspect_custom<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        depth: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(wrapper) = this.as_wrapper::<Self>() else {
            return Ok(this);
        };
        let (heap, payload) = (&cx.heap, wrapper.payload_guard());
        let url = payload.url(wrapper, heap)?.clone();
        let params = payload.get_search_params(wrapper, heap)?;
        let text = |it: Component| it.map(|it| heap.adopt_string(it).as_value());
        let copy = |it| text(WTFString::try_copy(it));
        let properties = [
            ("href", text(Ok(url.string().into()))?),
            ("origin", text(origin(&url))?),
            ("protocol", text(protocol(&url))?),
            ("username", copy(url.encoded_username())?),
            ("password", copy(url.encoded_password())?),
            ("host", text(host(&url))?),
            ("hostname", copy(url.host())?),
            ("port", text(port(&url))?),
            ("pathname", copy(url.pathname())?),
            ("search", copy(search(&url))?),
            ("searchParams", params.as_value().as_value()),
            ("hash", copy(hash(&url))?),
        ];

        let mut context = None;
        if let Some(options) = options.downcast::<JSObject>()
            && options.get_named(cx, "showHidden")?.to_boolean()
        {
            let url = payload.url(wrapper, &cx.heap)?.clone();
            context = Some(create_context(&cx.heap, &url)?);
        }
        let data = cx.heap.create_object_with_room_for(properties.len());
        put_all(&cx.heap, data.upcast(), &properties)?;
        if let Some(context) = context {
            (data.upcast()).put_under_new_symbol(&cx.heap, "context", context);
        }
        let data = data.as_seen().as_value();

        let name = inspect::constructor_name(cx, wrapper.as_value(), "URL")?;
        if depth.to_js().to_number(cx.global())? < 0.0 {
            return Ok(this);
        }
        Ok(inspect::named_data(cx, &name, data, options)?.as_value())
    }
}

fn put_all<'a>(
    heap: &JsHeap<'a>,
    object: JsLocal<'a, Fresh<'_, Fillable>>,
    properties: &[(&str, JsLocal<'a>)],
) -> JsResult<()> {
    (properties.iter())
        .try_for_each(|&(name, it)| object.put(heap, EncodedSlice::latin1(name.as_bytes()), it))
}

const OMITTED: u32 = u32::MAX;

/// `URLContext` of Node's lib/internal/url.js: where the parts are in `href`.
fn create_context<'a>(heap: &JsHeap<'a>, url: &URL) -> Result<'a, JsLocal<'a>> {
    let href = url.string().to_encoded_slice();
    let (username, password) = (url.encoded_username().len, url.encoded_password().len);
    let protocol_end = url.protocol().len + 1;
    let after_protocol = href.substring(protocol_end);
    let has_slashes = after_protocol.starts_with_ascii(b"//");
    let username_end = protocol_end + if has_slashes { 2 } else { 0 } + username;
    let host_start = username_end + if password > 0 { 1 + password } else { 0 };
    let host_end = host_start + usize::from(username + password > 0) + url.host().len;
    let port_length = port_of(url).map_or(0, |it| 1 + itoa(&mut ItoaBuf::new(), it).len());
    let has_dot_before_path = !has_slashes
        && url.pathname().starts_with_ascii(b"//")
        && after_protocol.starts_with_ascii(b"/.");
    let pathname_start = host_end + port_length + if has_dot_before_path { 2 } else { 0 };
    let pathname_end = pathname_start + url.pathname().len;
    let hash_start = href.index_of_ascii(b'#');
    let before_hash = href.trunc(hash_start.unwrap_or(href.len));
    let search_start = (before_hash.get(pathname_end) == Some(b'?'.into())).then_some(pathname_end);
    const SCHEMES: [&[u8]; 7] = [b"http", b":", b"https", b"ws", b"ftp", b"wss", b"file"];
    let scheme_type = SCHEMES.iter().position(|it| url.protocol().eq_ascii(it));

    let number = |it: usize| JsLocal::number(it as f64);
    let optional = |it: Option<usize>| number(it.unwrap_or(OMITTED as usize));
    let properties = [
        ("href", heap.adopt_string(url.string().into()).as_value()),
        ("protocol_end", number(protocol_end)),
        ("username_end", number(username_end)),
        ("host_start", number(host_start)),
        ("host_end", number(host_end)),
        ("pathname_start", number(pathname_start)),
        ("search_start", optional(search_start)),
        ("hash_start", optional(hash_start)),
        ("port", optional(port_of(url).map(usize::from))),
        ("scheme_type", number(scheme_type.unwrap_or(1))),
    ];
    let prototype = heap.create_prototype(
        ("URLContext", generated::Bun__URLContext__call),
        &[
            ("hasPort", generated::Bun__URLContext__hasPort),
            ("hasSearch", generated::Bun__URLContext__hasSearch),
            ("hasHash", generated::Bun__URLContext__hasHash),
        ],
    );
    let context = heap.create_object_with_prototype(prototype);
    put_all(heap, context.upcast(), &properties)?;
    Ok(context.as_seen().as_value())
}

pub(crate) fn url_context() {}

fn context_has<'a>(heap: &JsHeap<'a>, context: JsLocal<'a>, part: &[u8]) -> bool {
    let part = heap.create_atom_string(EncodedSlice::latin1(part));
    (context.downcast::<JSObject>())
        .and_then(|it| it.get_direct(heap, part))
        .and_then(|it| it.to_js().get_number())
        .is_some_and(|it| it != f64::from(OMITTED))
}

pub(crate) fn has_port<'a>(heap: &JsHeap<'a>, this: JsLocal<'a>) -> bool {
    context_has(heap, this, b"port")
}

pub(crate) fn has_search<'a>(heap: &JsHeap<'a>, this: JsLocal<'a>) -> bool {
    context_has(heap, this, b"search_start")
}

pub(crate) fn has_hash<'a>(heap: &JsHeap<'a>, this: JsLocal<'a>) -> bool {
    context_has(heap, this, b"hash_start")
}

impl<'a> JsWrapper<'a, DOMURL> {
    /// `None` if it has stopped being valid.
    pub fn valid_href(self, heap: &JsHeap<'a>) -> JsResult<Option<String>> {
        let payload = self.payload_guard();
        let url = payload.url(self, heap)?;
        Ok(url.is_valid().then(|| url.href()))
    }

    pub fn file_system_path(
        self,
        heap: &JsHeap<'a>,
    ) -> core::result::Result<String, ToFileSystemPathError> {
        let payload = self.payload_guard();
        let url = (payload.url(self, heap)).map_err(ToFileSystemPathError::Js)?;
        if !is_file(&url) {
            return Err(ToFileSystemPathError::NotFileUrl);
        }
        if !cfg!(windows) && url.host().len > 0 {
            return Err(ToFileSystemPathError::InvalidHost);
        }
        if has_encoded_separator(&url) {
            return Err(ToFileSystemPathError::InvalidPath);
        }
        Ok(url.file_system_path())
    }
}

impl DOMURL {
    pub fn cast(value: JSValue, global: &JSGlobalObject) -> Option<This<'_>> {
        JsLocal::new(JsHeap::from_global(global), value).as_wrapper()
    }
}

fn is_absolute_path(path: EncodedSlice<'_>) -> bool {
    if !cfg!(windows) {
        return path.starts_with_ascii(b"/");
    }
    let is_slash_at = |index| path.get(index).is_some_and(is_one_of(b"/\\"));
    is_slash_at(0)
        || (path
            .get(0)
            .is_some_and(is_ascii_and(u8::is_ascii_alphabetic))
            && path.get(1) == Some(b':'.into())
            && is_slash_at(2))
}

pub(crate) fn path_to_file_url<'a>(heap: &JsHeap<'a>, path: WTFString) -> Result<'a, This<'a>> {
    let path = String::from_wtf(path);
    let href = if is_absolute_path(path.to_encoded_slice()) {
        bun_url::file_url_from_string(&path)
    } else {
        bun_url::file_url_from_string(&resolve_in_working_directory(&path))
    };
    heap.release(path)?;
    DOMURL::create(heap, href)
}

pub(crate) fn file_url_to_path<'a>(
    heap: &JsHeap<'a>,
    url: generated::URLOrText<'a>,
) -> Result<'a, Text<'a>> {
    let url = match url {
        generated::URLOrText::Url(url) => url.payload_guard().url(url, heap)?.clone(),
        generated::URLOrText::Text(text) => Parsed::from_wtf(&*text.resolve(heap)?, None),
    };
    if !is_file(&url) {
        let message = format_args!("The URL must be of scheme file");
        return Err(heap.error_with_code(ErrorCode::ERR_INVALID_URL_SCHEME, message));
    }
    if !cfg!(windows) && url.host().len > 0 && !url.host().eq_ascii(b"localhost") {
        let platform = if cfg!(target_os = "macos") {
            "darwin"
        } else {
            "linux"
        };
        let message = format_args!("File URL host must be \"localhost\" or empty on {platform}");
        return Err(heap.error_with_code(ErrorCode::ERR_INVALID_FILE_URL_HOST, message));
    }
    let invalid_path = |reason: &str| {
        let message = format_args!("File URL path {reason}");
        heap.error_with_code(ErrorCode::ERR_INVALID_FILE_URL_PATH, message)
    };
    if has_encoded_separator(&url) {
        return Err(invalid_path(if cfg!(windows) {
            "must not include encoded \\ or / characters"
        } else {
            "must not include encoded / characters"
        }));
    }
    let path = url.file_system_path();
    if cfg!(windows) && !is_absolute_path(path.to_encoded_slice()) {
        return Err(invalid_path("must be an absolute path"));
    }
    heap.create_string(path)
}
