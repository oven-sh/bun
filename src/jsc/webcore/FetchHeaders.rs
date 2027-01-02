//! <https://fetch.spec.whatwg.org/#headers-class>

use core::cell::{Cell, RefCell, RefMut};

use bun_alloc::{AllocError, BabyVec};
use bun_collections::smallvec::SmallVec;
use bun_core::strings::{self, CodeUnits};
use bun_core::{EncodedSlice, String, Utf8Bytes, WTFString, WTFStringImplExt as _};
use bun_http_types::{RELAXED_CONTENT, TOKEN};
use bun_ptr::{CellRefCounted, RefPtr};
use bun_sort::{SharedSort as _, SortByText as _, TextPart};
use bun_uws::{AnyRequest, AnyResponse};

use super::webidl::{self, IterationKind, Pair, StringType};
use super::{HTTPHeaderName, ReportedSize};
use crate::bindgen::{
    Error, IntoError, JsHeap, JsLocal, JsNewTarget, JsPayload, JsScope, JsWrapper, Result,
};
use crate::generated_bindgen::fetch_headers::{js_Headers, js_HeadersIterator};
use crate::js_object::Identifier;
use crate::webcore_types::BodyFacts;
use crate::{JSArray, JSGlobalObject, JSObject, JSString, JSValue, JsResult, PreparedString};

type Text<'a> = JsLocal<'a, JSString>;

fn is_token(name: EncodedSlice<'_>) -> bool {
    name.len > 0 && name.is_made_of(&TOKEN)
}

fn has_only_bytes_of_value(value: EncodedSlice<'_>) -> bool {
    match value.code_units() {
        CodeUnits::U8(latin1) => RELAXED_CONTENT.contains_all(latin1),
        CodeUnits::U16(utf16) => !(utf16.iter()).fold(false, |found, &it| {
            found | (it == 0) | (it == 0x0a) | (it == 0x0d) | (it > 0xff)
        }),
    }
}

fn has_at_either_end(value: EncodedSlice<'_>, predicate: impl Fn(u16) -> bool) -> bool {
    value.get(0).is_some_and(&predicate)
        || value.get(value.len.wrapping_sub(1)).is_some_and(predicate)
}

/// <https://fetch.spec.whatwg.org/#header-value>
pub fn is_valid_header_value(value: EncodedSlice<'_>) -> bool {
    !has_at_either_end(value, |it| matches!(it, 0x09 | 0x20)) && has_only_bytes_of_value(value)
}

/// Returns what it has replaced. <https://fetch.spec.whatwg.org/#concept-header-value-normalize>
#[inline]
fn normalize(value: &mut WTFString) -> core::result::Result<Option<WTFString>, AllocError> {
    let is_space = |it| matches!(it, 0x09 | 0x0a | 0x0d | 0x20);
    let text = value.to_encoded_slice();
    if !has_at_either_end(text, is_space) {
        return Ok(None);
    }
    let normalized = WTFString::try_copy(text.trim_matches(is_space))?;
    Ok(Some(core::mem::replace(value, normalized)))
}

/// One byte for each code unit. A valid name or value has none above U+00FF.
#[inline]
fn with_bytes<R>(text: EncodedSlice<'_>, f: impl FnOnce(&[u8]) -> R) -> R {
    let narrowed: SmallVec<[u8; 64]>;
    f(match text.code_units() {
        CodeUnits::U8(latin1) => latin1,
        CodeUnits::U16(utf16) => {
            narrowed = (utf16.iter().map(|&it| u8::try_from(it).unwrap_or(b'?'))).collect();
            &narrowed
        }
    })
}

enum Name {
    Known(HTTPHeaderName),
    Other(WTFString),
}

impl Name {
    /// With `name`, if it is known.
    #[inline]
    fn new(known: Option<HTTPHeaderName>, name: WTFString) -> (Self, Option<WTFString>) {
        match known {
            Some(known) => (Self::Known(known), Some(name)),
            None => (Self::Other(name), None),
        }
    }

    #[inline]
    fn other(&self) -> Option<&WTFString> {
        match self {
            Self::Known(_) => None,
            Self::Other(name) => Some(name),
        }
    }

    fn separator(&self) -> &'static [u8] {
        match self {
            Self::Known(HTTPHeaderName::Cookie) => b"; ",
            _ => b", ",
        }
    }

    #[inline]
    fn into_js<'a>(self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        match self {
            Self::Known(name) => name.to_js_string(heap).as_value(),
            Self::Other(name) => heap.adopt_string(name).as_value(),
        }
    }
}

#[inline]
fn is_capitalized(name: Option<&WTFString>) -> bool {
    name.is_some_and(|it| matches!(it.to_encoded_slice().get(0), Some(0x41..=0x5a)))
}

#[derive(Clone, Copy)]
enum Reason {
    InvalidName,
    InvalidValue,
    NoPair,
    OutOfMemory,
}

/// `value` has been normalized.
#[inline]
fn validate(other_name: Option<&WTFString>, value: &WTFString) -> core::result::Result<(), Reason> {
    if other_name.is_some_and(|it| !is_token(it.to_encoded_slice())) {
        return Err(Reason::InvalidName);
    }
    if !has_only_bytes_of_value(value.to_encoded_slice()) {
        return Err(Reason::InvalidValue);
    }
    Ok(())
}

#[inline]
fn join(
    first: &WTFString,
    second: &WTFString,
    separator: &[u8],
    verdict: core::result::Result<(), Reason>,
) -> core::result::Result<WTFString, Reason> {
    if first.length() as usize + 2 + second.length() as usize > String::max_length() {
        return Err(Reason::OutOfMemory);
    }
    verdict?;
    let parts = [first.to_encoded_slice(), second.to_encoded_slice()];
    WTFString::try_join(parts, separator).or(Err(Reason::OutOfMemory))
}

#[cold]
fn refusal<'a>(heap: &JsHeap<'a>, name: EncodedSlice<'_>, reason: Reason) -> Error<'a> {
    let [before, after]: [&[u8]; 2] = match reason {
        Reason::InvalidName => [b"Invalid header name: '", b"'"],
        Reason::InvalidValue => [b"Header '", b"' has invalid value"],
        Reason::NoPair => {
            let message = format_args!("Header sub-sequence must contain exactly two items");
            return heap.type_error(message);
        }
        Reason::OutOfMemory => return AllocError.into(),
    };
    heap.type_error_of_parts([
        EncodedSlice::latin1(before),
        name,
        EncodedSlice::latin1(after),
    ])
}

/// With the name, as the message spells it.
struct Refused(WTFString, Reason);

impl Refused {
    #[cold]
    fn new(name: Name, reason: Reason) -> Self {
        match name {
            Name::Known(name) => (WTFString::try_from_latin1(name.in_response()))
                .map_or_else(Self::from, |name| Self(name, reason)),
            Name::Other(name) => Self(name, reason),
        }
    }
}

impl From<AllocError> for Refused {
    #[cold]
    fn from(_: AllocError) -> Self {
        Self(WTFString::empty(), Reason::OutOfMemory)
    }
}

impl<'a> IntoError<'a> for Refused {
    #[cold]
    fn into_error(self, heap: &JsHeap<'a>) -> Error<'a> {
        refusal(heap, self.0.to_encoded_slice(), self.1)
    }
}

/// What a method does not keep, it returns.
#[derive(Default)]
struct List {
    /// With whether a script began the name with a capital letter, which `util.inspect` shows.
    known: SmallVec<[(HTTPHeaderName, WTFString, bool); 2]>,
    others: BabyVec<Pair>,
    cookies: BabyVec<WTFString>,
}

impl List {
    fn len(&self) -> usize {
        self.known.len() + self.others.len() + self.cookies.len()
    }

    #[inline]
    fn index_of_known(&self, name: HTTPHeaderName) -> Option<usize> {
        self.known.iter().position(|it| it.0 == name)
    }

    #[inline]
    fn index_of_other(&self, name: EncodedSlice<'_>) -> Option<usize> {
        (self.others.iter()).position(|it| it.0.eq_ignore_ascii_case(name))
    }

    #[inline]
    fn known(&self, name: HTTPHeaderName) -> Option<&WTFString> {
        self.index_of_known(name).map(|index| &self.known[index].1)
    }

    #[inline]
    fn other(&self, name: EncodedSlice<'_>) -> Option<&WTFString> {
        self.index_of_other(name).map(|index| &self.others[index].1)
    }

    #[inline]
    fn has_known(&self, name: HTTPHeaderName) -> bool {
        match name {
            HTTPHeaderName::SetCookie => !self.cookies.is_empty(),
            _ => self.index_of_known(name).is_some(),
        }
    }

    /// `None` for `Set-Cookie`.
    #[inline]
    fn value_mut(&mut self, name: &Name) -> Option<&mut WTFString> {
        match name {
            Name::Known(name) => (self.index_of_known(*name)).map(|it| &mut self.known[it].1),
            Name::Other(name) => {
                (self.index_of_other(name.to_encoded_slice())).map(|it| &mut self.others[it].1)
            }
        }
    }

    #[cold]
    fn grow_known(&mut self) {
        let length = self.known.len();
        self.known.grow((length + length / 2).max(6));
    }

    #[cold]
    fn grow_others(&mut self) {
        self.others.reserve_exact((self.others.len() / 2).max(1));
    }

    /// `self` is empty. It is too much if names are repeated, so it does not have to succeed.
    #[inline]
    fn reserve_for(&mut self, names: impl Iterator<Item = Option<HTTPHeaderName>>) {
        let (mut known, mut others, mut cookies) = (0, 0, 0);
        for name in names {
            match name {
                Some(HTTPHeaderName::SetCookie) => cookies += 1,
                Some(_) => known += 1,
                None => others += 1,
            }
        }
        self.known.reserve_exact(known.min(HTTPHeaderName::COUNT));
        let _ = self.others.try_reserve_exact(others);
        let _ = self.cookies.try_reserve_exact(cookies);
    }

    #[inline]
    fn shrink_to_fit(&mut self) {
        if self.known.spilled() && self.known.len() < self.known.capacity() {
            self.known.shrink_to_fit();
        }
        self.others.shrink_to_fit();
    }

    #[inline]
    fn push(&mut self, name: Name, value: WTFString, was_capitalized: bool) {
        match name {
            Name::Known(HTTPHeaderName::SetCookie) => self.cookies.push(value),
            Name::Known(name) => {
                if self.known.len() == self.known.capacity() {
                    self.grow_known();
                }
                self.known.push((name, value, was_capitalized));
            }
            Name::Other(name) => {
                if self.others.len() == self.others.capacity() {
                    self.grow_others();
                }
                self.others.push((name, value));
            }
        }
    }

    fn remove_known(&mut self, name: HTTPHeaderName) -> (Option<WTFString>, BabyVec<WTFString>) {
        if name == HTTPHeaderName::SetCookie {
            return (None, core::mem::take(&mut self.cookies));
        }
        let index = self.index_of_known(name);
        (index.map(|it| self.known.remove(it).1), BabyVec::new())
    }

    fn remove_other(&mut self, name: EncodedSlice<'_>) -> Option<Pair> {
        self.index_of_other(name).map(|it| self.others.remove(it))
    }

    fn joined_cookies(&self) -> core::result::Result<Option<WTFString>, AllocError> {
        let cookies = match &self.cookies[..] {
            [] => return Ok(None),
            [only] => return Ok(Some(only.clone())),
            cookies => cookies.iter().map(|it| it.to_encoded_slice()),
        };
        WTFString::try_join(cookies, b", ").map(Some)
    }

    /// `self` is empty.
    fn copy_from(&mut self, other: &Self) {
        if other.known.len() > self.known.inline_size() {
            self.known = SmallVec::from_vec(other.known.to_vec());
        } else {
            self.known.extend(other.known.iter().cloned());
        }
        self.others.clone_from(&other.others);
        self.cookies.clone_from(&other.cookies);
    }

    fn values_mut(&mut self) -> impl Iterator<Item = &mut WTFString> {
        let known = self.known.iter_mut().map(|it| &mut it.1);
        let others = self.others.iter_mut().map(|it| &mut it.1);
        known.chain(others).chain(&mut self.cookies)
    }

    /// `self` is empty. A parser has checked them.
    fn append_message<'f>(&mut self, fields: impl Iterator<Item = (&'f [u8], &'f [u8])> + Clone) {
        let copy = |bytes| bun_core::handle_oom(WTFString::try_from_latin1(bytes));
        let mut names = SmallVec::<[_; 64]>::new();
        names.extend(fields.clone().map(|it| HTTPHeaderName::from_bytes(it.0)));
        self.reserve_for(names.iter().copied());
        for ((name, value), known) in fields.zip(&names) {
            let name = known.map_or_else(|| Name::Other(copy(name)), Name::Known);
            let Some(first) = self.value_mut(&name) else {
                let value = copy(value);
                self.push(name, value, false);
                continue;
            };
            let parts = [first.latin1_slice(), name.separator(), value];
            let length = parts.iter().map(|it| it.len()).sum();
            *first = bun_core::handle_oom(WTFString::try_latin1_with(length, |mut to| {
                parts.iter().for_each(|it| to.append(it));
            }));
        }
        self.shrink_to_fit();
    }

    fn memory_cost(&self) -> usize {
        let known = self.known.iter().map(|it| &it.1);
        let others = self.others.iter().flat_map(|(name, value)| [name, value]);
        let strings = known.chain(others).chain(&self.cookies);
        self.size_without_strings() + strings.map(|it| it.byte_length()).sum::<usize>()
    }

    #[inline]
    fn size_without_strings(&self) -> usize {
        size_of_val(&self.known[..])
            + size_of_val(&self.others[..])
            + size_of_val(&self.cookies[..])
    }
}

/// A `HeadersInit` that has been converted. What is wrong with its fields is thrown later.
pub struct HeadersInit(core::result::Result<Option<HeadersRef>, Refused>);

type ConvertedPairs = SmallVec<[(Option<HTTPHeaderName>, Option<Pair>); 16]>;

impl HeadersInit {
    fn convert<'a>(
        cx: &mut JsScope<'a>,
        init: JsLocal<'a, JSObject>,
        string_type: StringType,
    ) -> JsResult<Self> {
        let mut pairs = ConvertedPairs::new();
        let mut push = |pair: Option<Pair>| {
            pairs.try_reserve(1).map_err(|_| AllocError)?;
            let name = pair.as_ref().map(|it| it.0.to_encoded_slice());
            pairs.push((name.and_then(HTTPHeaderName::find), pair));
            Ok(())
        };
        match init.iterator_property(cx)? {
            Some(method) => {
                let Some(method) = method.as_callable() else {
                    let message = format_args!("Symbol.iterator property should be callable");
                    return Err(cx.global().throw_type_error(message));
                };
                webidl::convert_sequence_of_pairs(cx, init, method, string_type, push)?;
            }
            None => webidl::convert_record(cx, init, string_type, |pair| push(Some(pair)))?,
        }
        cx.heap
            .unless_thrown(|| Self::of_pairs(&cx.heap, &mut pairs))?
    }

    fn of_pairs(heap: &JsHeap<'_>, pairs: &mut ConvertedPairs) -> JsResult<Self> {
        if pairs.is_empty() {
            return Ok(Self(Ok(None)));
        }
        let headers = HeadersRef::create_empty();
        (headers.list.borrow_mut()).reserve_for(pairs.iter().map(|it| it.0));
        for (known, pair) in pairs.drain(..) {
            heap.check_termination()?;
            let result = (pair.ok_or_else(|| Refused(WTFString::empty(), Reason::NoPair)))
                .and_then(|pair| headers.append(known, pair));
            if let Err(error) = result {
                return Ok(Self(Err(error)));
            }
        }
        headers.list.borrow_mut().shrink_to_fit();
        Ok(Self(Ok(Some(headers))))
    }

    /// Of `DOMString`s.
    fn from_argument<'a>(
        cx: &mut JsScope<'a>,
        name: &'static core::ffi::CStr,
        init: JsLocal<'a>,
    ) -> JsResult<Self> {
        match init.downcast() {
            Some(init) => Self::convert(cx, init, StringType::Dom),
            None => Err(cx.throw_invalid_arg_instance(name, c"Headers, Array, or Object", init)),
        }
    }

    /// Of `ByteString`s.
    pub fn from_js<'a>(cx: &mut JsScope<'a>, init: JsLocal<'a>) -> JsResult<Self> {
        match init.downcast() {
            Some(init) => Self::convert(cx, init, StringType::Byte),
            None => Err(cx.global().throw_type_error(format_args!("Type error"))),
        }
    }

    pub fn copy_of(headers: &FetchHeaders) -> Self {
        let copy = headers.clone_this();
        // To append an empty value leaves a space at the end.
        let result =
            (copy.list.borrow_mut().values_mut()).try_for_each(|it| normalize(it).map(drop));
        Self((result.map(|()| Some(copy))).map_err(Refused::from))
    }

    /// `None` if nothing has been added.
    pub fn validate<'a>(self, heap: &JsHeap<'a>) -> Result<'a, Option<HeadersRef>> {
        self.0.map_err(|it| it.into_error(heap))
    }
}

/// To release a string can run the finalizer of an addon, so none is while `list` is borrowed.
#[derive(CellRefCounted)]
pub struct FetchHeaders {
    ref_count: Cell<u32>,
    list: RefCell<List>,
    changes: Cell<u64>,
    /// How many of the changes were not asked for by JavaScript.
    native_removals: Cell<u16>,
    /// Of the body of the `fetch()` response that the list is from. HEAD and 304 have no body to hold them.
    body_facts: Cell<BodyFacts>,
}

const _: () = assert!(size_of::<FetchHeaders>() == 96);

#[derive(Clone)]
pub struct HeadersRef(RefPtr<FetchHeaders>);

impl core::ops::Deref for HeadersRef {
    type Target = FetchHeaders;
    #[inline]
    fn deref(&self) -> &FetchHeaders {
        &self.0
    }
}

impl HeadersRef {
    #[inline]
    pub fn create_empty() -> Self {
        Self(RefPtr::new(FetchHeaders {
            ref_count: Cell::new(1),
            list: RefCell::default(),
            changes: Cell::new(0),
            native_removals: Cell::new(0),
            body_facts: Cell::new(BodyFacts::empty()),
        }))
    }

    #[inline]
    fn of_message<'f>(fields: impl Iterator<Item = (&'f [u8], &'f [u8])> + Clone) -> Self {
        let this = Self::create_empty();
        this.list.borrow_mut().append_message(fields);
        this
    }

    /// `None` if `value` has no fields.
    pub fn create_from_js(global: &JSGlobalObject, value: JSValue) -> JsResult<Option<Self>> {
        JsScope::of(global, |cx| {
            let value = JsLocal::new(&cx.heap, value);
            if value.is_undefined() {
                return Ok(None);
            }
            let init = HeadersInit::from_argument(cx, c"headers", value)?;
            (init.validate(&cx.heap)).map_err(|it| it.into_js_error(cx.global()))
        })
    }

    pub fn create_from_request<'r>(request: impl Into<AnyRequest<'r>>) -> Self {
        match request.into() {
            AnyRequest::H1(request) => {
                Self::of_message(request.parsed().fields().map(|it| (it.name, it.value)))
            }
            AnyRequest::H3(request) => Self::of_message(request.fields()),
        }
    }

    pub fn create_from_headers(headers: &bun_http_types::ETag::Headers) -> Self {
        Self::of_message(headers.iter().map(|it| (it.name(), it.value())))
    }

    /// `None` for a `Headers` that is iterated in a way of its own, which is converted as any other object.
    pub fn cast_as_init(global: &JSGlobalObject, value: JSValue) -> Option<Self> {
        let headers = JsLocal::new(JsHeap::from_global(global), value).as_wrapper::<Headers>()?;
        js_Headers::has_original_iterator(headers).then(|| headers.payload_guard().list.clone())
    }

    /// A new object, which shares the list.
    pub fn to_js(&self, global: &JSGlobalObject) -> JSValue {
        let is_shared = self.ref_count.get() > 1;
        let reported_size = if is_shared {
            ReportedSize::default()
        } else {
            self.initial_size()
        };
        let list = self.clone();
        (Headers {
            list,
            reported_size,
        }
        .into_js(JsHeap::from_global(global)))
        .to_js()
    }
}

impl FetchHeaders {
    #[inline]
    fn change(&self) -> RefMut<'_, List> {
        self.changes.update(|it| it + 1);
        self.list.borrow_mut()
    }

    /// Whoever stores one of these describes a body of their own.
    #[inline]
    fn will_store(&self, name: &Name) {
        use HTTPHeaderName::{ContentEncoding, ContentLength};
        if let Name::Known(ContentEncoding | ContentLength) = name {
            self.body_facts.set(BodyFacts::empty());
        }
    }

    /// It releases strings.
    #[inline]
    fn append(
        &self,
        known: Option<HTTPHeaderName>,
        (name, mut value): Pair,
    ) -> core::result::Result<(), Refused> {
        let given = normalize(&mut value)?;
        let ((name, spelling), _given) = (Name::new(known, name), given);
        self.will_store(&name);
        let verdict = validate(name.other(), &value);
        let mut list = self.change();
        let result = if let Some(first) = list.value_mut(&name) {
            (join(first, &value, name.separator(), verdict))
                .map(|joined| core::mem::replace(first, joined))
        } else if let Err(reason) = verdict {
            Err(reason)
        } else if let Name::Known(HTTPHeaderName::SetCookie) = name {
            let result = webidl::try_push(&mut list.cookies, value);
            drop(list);
            return result.map_err(|_| AllocError.into());
        } else {
            list.push(name, value, is_capitalized(spelling.as_ref()));
            return Ok(());
        };
        drop(list);
        result
            .map(drop)
            .map_err(|reason| Refused::new(name, reason))
    }

    /// It releases strings.
    #[inline]
    fn set_valid(&self, name: Name, mut value: WTFString, was_capitalized: bool) {
        self.will_store(&name);
        let mut list = self.change();
        if let Name::Known(HTTPHeaderName::SetCookie) = name {
            let old = core::mem::replace(&mut list.cookies, BabyVec::from(Box::from([value])));
            drop(list);
            drop(old);
        } else if let Some(old) = list.value_mut(&name) {
            core::mem::swap(old, &mut value);
            drop(list);
        } else {
            list.push(name, value, was_capitalized);
        }
    }

    pub fn put(
        &self,
        name: HTTPHeaderName,
        value: &String,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        let mut value = WTFString::try_from_string(value.clone())?;
        normalize(&mut value)?;
        let (heap, name) = (JsHeap::from_global(global), Name::Known(name));
        if let Err(reason) = validate(None, &value) {
            let error = Refused::new(name, reason).into_error(heap);
            return Err(error.into_js_error(global));
        }
        heap.unless_thrown(|| self.set_valid(name, value, false))
    }

    pub fn put_default(
        &self,
        name: HTTPHeaderName,
        value: &String,
        global: &JSGlobalObject,
    ) -> JsResult<()> {
        if self.fast_has(name) {
            return Ok(());
        }
        self.put(name, value, global)
    }

    pub fn is_empty(&self) -> bool {
        self.list.borrow().len() == 0
    }

    pub fn fast_has(&self, name: HTTPHeaderName) -> bool {
        self.list.borrow().has_known(name)
    }

    /// `None` if it is empty. Not for `Set-Cookie`.
    pub fn fast_get_string(&self, name: HTTPHeaderName) -> Option<WTFString> {
        let list = self.list.borrow();
        list.known(name).filter(|it| it.length() > 0).cloned()
    }

    /// As [`fast_get_string`](Self::fast_get_string).
    pub fn fast_get(&self, name: HTTPHeaderName) -> Option<Utf8Bytes<'static>> {
        (self.fast_get_string(name)).map(|it| String::from_wtf(it).into_utf8())
    }

    /// As [`fast_get_string`](Self::fast_get_string), for a name that is no [`HTTPHeaderName`].
    pub fn get_other(&self, name: &[u8]) -> Option<WTFString> {
        let list = self.list.borrow();
        (list
            .other(EncodedSlice::latin1(name))
            .filter(|it| it.length() > 0))
        .cloned()
    }

    pub fn fast_remove(&self, name: HTTPHeaderName) {
        self.native_removals.update(|it| it.wrapping_add(1));
        let _removed = self.change().remove_known(name);
    }

    pub fn body_facts(&self) -> BodyFacts {
        self.body_facts.get()
    }

    pub fn set_body_facts(&self, facts: BodyFacts) {
        self.body_facts.set(facts);
    }

    pub fn clone_this(&self) -> HeadersRef {
        let clone = HeadersRef::create_empty();
        clone.list.borrow_mut().copy_from(&self.list.borrow());
        clone.set_body_facts(self.body_facts());
        clone
    }

    fn memory_cost(&self) -> usize {
        size_of::<Self>() + self.list.borrow().memory_cost()
    }

    fn initial_size(&self) -> ReportedSize {
        let list = self.list.borrow().size_without_strings();
        ReportedSize::new(list, self.memory_cost() - list)
    }

    fn write_to(&self, response: AnyResponse, is_allowed: impl Fn(HTTPHeaderName) -> bool) {
        let write = |name: &[u8], value: &WTFString| {
            with_bytes(value.to_encoded_slice(), |it| {
                response.write_header(name, it)
            });
        };
        let list = self.list.borrow();
        for cookie in &list.cookies {
            write(b"set-cookie", cookie);
        }
        for (name, value, _) in list.known.iter().filter(|it| is_allowed(it.0)) {
            write(name.in_response(), value);
        }
        for (name, value) in &list.others {
            with_bytes(name.to_encoded_slice(), |name| write(name, value));
        }
    }

    pub fn to_uws_response(&self, response: AnyResponse) {
        self.write_to(response, |_| true);
    }

    /// Without the fields of the handshake, which `Response::upgrade` writes: RFC 6455 §4.2.2.
    pub fn to_uws_response_for_websocket_upgrade(&self, response: AnyResponse) {
        use HTTPHeaderName::*;
        self.write_to(response, |name| {
            !matches!(
                name,
                Upgrade
                    | Connection
                    | SecWebSocketAccept
                    | SecWebSocketKey
                    | SecWebSocketVersion
                    | SecWebSocketProtocol
                    | SecWebSocketExtensions
            )
        });
    }

    /// How many fields there are, and how many bytes their names and values have.
    pub fn count(&self) -> (usize, usize) {
        let list = self.list.borrow();
        let length = |it: &WTFString| it.length() as usize;
        let known = (list.known.iter()).map(|(name, it, _)| name.lowercase().len() + length(it));
        let others = (list.others.iter()).map(|(name, value)| length(name) + length(value));
        let cookies = (list.cookies.iter()).map(|it| b"set-cookie".len() + length(it));
        (list.len(), known.chain(others).chain(cookies).sum())
    }

    /// Sorted by their names as they are sent.
    pub fn append_to(&self, headers: &mut bun_http_types::ETag::Headers) {
        let list = self.list.borrow();
        let known =
            (list.known.iter()).map(|(name, it, _)| (EncodedSlice::latin1(name.in_request()), it));
        let others = (list.others.iter()).map(|(name, value)| (name.to_encoded_slice(), value));
        let mut fields = SmallVec::<[_; 16]>::new();
        fields.extend(known.chain(others));
        webidl::sort_by_name(&mut fields, |it| it.0);
        let cookies = (list.cookies.iter()).map(|it| (EncodedSlice::latin1(b"set-cookie"), it));
        for (name, value) in fields.iter().copied().chain(cookies) {
            with_bytes(name, |name| {
                with_bytes(value.to_encoded_slice(), |value| {
                    headers.append(name, value)
                });
            });
        }
    }
}

#[derive(Clone, Copy)]
enum Place {
    Known(HTTPHeaderName, u32),
    Other(u32),
    Cookie(u32),
}

#[derive(Clone, Copy)]
enum NameRef<'l> {
    Known(HTTPHeaderName),
    Other(&'l WTFString),
}

impl NameRef<'_> {
    #[inline]
    fn to_owned(self) -> Name {
        match self {
            Self::Known(name) => Name::Known(name),
            Self::Other(name) => Name::Other(name.clone()),
        }
    }
}

const _: () = assert!(HTTPHeaderName::COUNT <= u128::BITS as usize);

#[derive(Default)]
struct Cursor {
    /// Sorted by name, then the cookies in the order they were added. They are good until the list changes.
    places: Box<[Place]>,
    /// For those of the other names that are not in lowercase.
    lowercase: Box<[Option<WTFString>]>,
    index: usize,
    changes: u64,
    native_removals: u16,
}

impl Cursor {
    #[inline(never)]
    fn collect(&mut self, headers: &FetchHeaders, list: &List) {
        let removals = (headers.native_removals.get()).wrapping_sub(self.native_removals);
        if removals > 0 && u64::from(removals) == headers.changes.get() - self.changes {
            let passed = self.places.iter().take(self.index);
            let is_gone = |it: &&Place| match **it {
                Place::Known(name, _) => !list.has_known(name),
                Place::Other(..) => false,
                Place::Cookie(_) => list.cookies.is_empty(),
            };
            self.index -= passed.filter(is_gone).count();
        }
        self.native_removals = headers.native_removals.get();
        self.changes = headers.changes.get();

        if self.places.len() != list.len() {
            self.places = vec![Place::Cookie(0); list.len()].into_boxed_slice();
        }
        let bit = |name| 1u128 << name as u32;
        let all = (list.known.iter()).fold(0, |all, it| all | bit(it.0));
        for (&(name, ..), index) in list.known.iter().zip(0..) {
            let smaller = all & (bit(name) - 1);
            self.places[smaller.count_ones() as usize] = Place::Known(name, index);
        }
        let cookies = &mut self.places[list.len() - list.cookies.len()..];
        (cookies.iter_mut().zip(0..)).for_each(|(place, index)| *place = Place::Cookie(index));
        self.lowercase = Box::default();
        if !list.others.is_empty() {
            self.merge_others(list);
        }
    }

    /// `places` starts with the known names, and has room after them.
    fn merge_others(&mut self, list: &List) {
        let places = &mut self.places[..list.known.len() + list.others.len()];
        let (known, others) = places.split_at_mut(list.known.len());
        (others.iter_mut().zip(0..)).for_each(|(place, index)| *place = Place::Other(index));
        let mut has_16_bit_name = false;
        for (index, (name, _)) in list.others.iter().enumerate() {
            let name = name.to_encoded_slice();
            has_16_bit_name |= name.is_16bit();
            if name.has_ascii_uppercase() {
                if self.lowercase.is_empty() {
                    self.lowercase = vec![None; list.others.len()].into_boxed_slice();
                }
                let copy = WTFString::try_copy_ascii_lowercase(name);
                self.lowercase[index] = Some(bun_core::handle_oom(copy));
            }
        }
        let name = |place| match place {
            Place::Other(index) => other_name(&self.lowercase, list, index),
            Place::Known(..) | Place::Cookie(_) => unreachable!(),
        };
        if has_16_bit_name {
            let name = |&place: &Place| name(place).to_encoded_slice();
            others.sort_short_by(|a, b| name(a).cmp_code_units(name(b)));
        } else {
            let name = |&place: &Place| name(place).latin1_slice();
            others.sort_by_text(
                |it, index| TextPart::of_bytes(name(it), index),
                |a, b| strings::cmp_short(name(a), name(b)),
            );
        }

        let is_before = |other, known| match known {
            Place::Known(known, _) => (name(other).to_encoded_slice())
                .cmp_code_units(EncodedSlice::latin1(known.lowercase()))
                .is_lt(),
            Place::Other(_) | Place::Cookie(_) => unreachable!(),
        };
        if !known.last().is_some_and(|&it| is_before(others[0], it)) {
            return;
        }
        let known = SmallVec::<[_; 16]>::from_slice(known);
        let (mut to, mut from) = (0, known.len());
        for &known in &known {
            while let Some(&other) = places.get(from).filter(|&&it| is_before(it, known)) {
                places[to] = other;
                (to, from) = (to + 1, from + 1);
            }
            places[to] = known;
            to += 1;
        }
    }

    #[inline]
    fn next<'l>(
        &'l mut self,
        headers: &FetchHeaders,
        list: &'l List,
    ) -> Option<(NameRef<'l>, &'l WTFString)> {
        if self.places.is_empty() || self.changes != headers.changes.get() {
            self.collect(headers, list);
        }
        let place = *self.places.get(self.index)?;
        self.index += 1;
        let field = match place {
            Place::Known(name, index) => {
                (list.known.get(index as usize)).map(|it| (NameRef::Known(name), &it.1))
            }
            Place::Other(index) => (list.others.get(index as usize)).map(|it| {
                let name = other_name(&self.lowercase, list, index);
                (NameRef::Other(name), &it.1)
            }),
            Place::Cookie(index) => (list.cookies.get(index as usize))
                .map(|it| (NameRef::Known(HTTPHeaderName::SetCookie), it)),
        };
        Some(field.expect("the list has not changed"))
    }
}

#[inline]
fn other_name<'l>(lowercase: &'l [Option<WTFString>], list: &'l List, index: u32) -> &'l WTFString {
    match lowercase.get(index as usize) {
        Some(Some(name)) => name,
        _ => &list.others[index as usize].0,
    }
}

pub struct Headers {
    list: HeadersRef,
    reported_size: ReportedSize,
}

fn create_array<'a>(
    heap: &JsHeap<'a>,
    strings: impl IntoIterator<Item = WTFString>,
) -> Result<'a, JsLocal<'a, JSArray>> {
    heap.create_array(strings, |heap, it| Ok(heap.adopt_string(it).as_value()))
}

impl Headers {
    pub fn list(&self) -> &FetchHeaders {
        &self.list
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.reported_size.get()
    }

    #[inline]
    fn update_size(&self) {
        (self.reported_size).set_list(self.list.list.borrow().size_without_strings());
    }

    #[inline]
    fn report_growth<'a>(&self, this: JsWrapper<'a, Self>, heap: &JsHeap<'a>) {
        self.update_size();
        self.reported_size.report_growth(heap, this.as_value());
    }

    pub(crate) fn memory_cost(&self) -> usize {
        self.list.memory_cost()
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        init: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        if let Some(other) = HeadersRef::cast_as_init(cx.global(), init.to_js()) {
            let structure = new_target.structure(cx)?;
            let list = other.clone_this();
            let reported_size = ReportedSize::new(list.list.borrow().size_without_strings(), 0);
            return Ok(structure.create(
                &cx.heap,
                Self {
                    list,
                    reported_size,
                },
            ));
        }
        let init = if init.is_undefined() {
            HeadersInit(Ok(None))
        } else {
            HeadersInit::from_argument(cx, c"init", init)?
        };
        let structure = new_target.structure(cx)?;
        let list = (init.validate(&cx.heap)?).unwrap_or_else(HeadersRef::create_empty);
        let reported_size = list.initial_size();
        Ok(structure.create(
            &cx.heap,
            Self {
                list,
                reported_size,
            },
        ))
    }

    pub(crate) fn append<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: WTFString,
        value: WTFString,
    ) -> Result<'a, ()> {
        let known = HTTPHeaderName::find(name.to_encoded_slice());
        let result = heap.unless_thrown(|| self.list.append(known, (name, value)))?;
        self.report_growth(this, heap);
        result.map_err(|it| it.into_error(heap))
    }

    pub(crate) fn set<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: WTFString,
        value: WTFString,
    ) -> Result<'a, ()> {
        let result = heap.unless_thrown(|| {
            let (known, mut value) = (HTTPHeaderName::find(name.to_encoded_slice()), value);
            let given = normalize(&mut value)?;
            let ((name, spelling), _given) = (Name::new(known, name), given);
            if let Err(reason) = validate(name.other(), &value) {
                return Err(Refused::new(spelling.map_or(name, Name::Other), reason));
            }
            (self.list).set_valid(name, value, is_capitalized(spelling.as_ref()));
            Ok(())
        })?;
        self.report_growth(this, heap);
        result.map_err(|it| it.into_error(heap))
    }

    pub(crate) fn delete<'a>(&self, heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, ()> {
        let name = name.view(heap)?;
        let name = name.to_encoded_slice();
        if let Some(name) = HTTPHeaderName::find(name) {
            let removed = self.list.change().remove_known(name);
            self.update_size();
            return Ok(heap.release(removed)?);
        }
        if !is_token(name) {
            return Err(refusal(heap, name, Reason::InvalidName));
        }
        let removed = self.list.change().remove_other(name);
        self.update_size();
        Ok(heap.release(removed)?)
    }

    pub(crate) fn get<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: Text<'a>,
    ) -> Result<'a, Option<Text<'a>>> {
        let name = name.view(heap)?;
        let name = name.to_encoded_slice();
        let known = HTTPHeaderName::find(name);
        let value = {
            let list = self.list.list.borrow();
            match known {
                Some(HTTPHeaderName::SetCookie) => {
                    list.joined_cookies()?.map(PreparedString::ToCreate)
                }
                Some(name) => list
                    .known(name)
                    .map(|it| heap.prepare_string_with_cache(it)),
                None => list
                    .other(name)
                    .map(|it| heap.prepare_string_with_cache(it)),
            }
        };
        if value.is_none() && known.is_none() && !is_token(name) {
            return Err(refusal(heap, name, Reason::InvalidName));
        }
        Ok(value.map(|it| it.finish(heap)))
    }

    pub(crate) fn has<'a>(&self, heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, bool> {
        let name = name.view(heap)?;
        let name = name.to_encoded_slice();
        if let Some(name) = HTTPHeaderName::find(name) {
            return Ok(self.list.fast_has(name));
        }
        let has = self.list.list.borrow().index_of_other(name).is_some();
        if !has && !is_token(name) {
            return Err(refusal(heap, name, Reason::InvalidName));
        }
        Ok(has)
    }

    pub(crate) fn get_all<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: Option<Text<'a>>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let name = name.ok_or_else(|| heap.type_error(format_args!("Missing argument")))?;
        if HTTPHeaderName::find(name.view(heap)?.to_encoded_slice())
            != Some(HTTPHeaderName::SetCookie)
        {
            return Err(heap.type_error(format_args!("Only \"set-cookie\" is supported.")));
        }
        self.get_set_cookie(heap)
    }

    pub(crate) fn get_set_cookie<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSArray>> {
        let mut cookies = SmallVec::<[_; 8]>::new();
        cookies.extend(self.list.list.borrow().cookies.iter().cloned());
        create_array(heap, cookies.drain(..))
    }

    pub(crate) fn get_count(&self) -> u32 {
        self.list.list.borrow().len() as u32
    }

    pub(crate) fn entries<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, HeadersIterator> {
        HeadersIterator::create(this, heap, IterationKind::Entries)
    }

    pub(crate) fn keys<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, HeadersIterator> {
        HeadersIterator::create(this, heap, IterationKind::Keys)
    }

    pub(crate) fn values<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, HeadersIterator> {
        HeadersIterator::create(this, heap, IterationKind::Values)
    }

    pub(crate) fn for_each<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        callback: JsLocal<'a>,
        this_arg: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let mut cursor = Cursor::default();
        webidl::for_each(cx, this.as_value(), callback, this_arg, |heap| {
            let next = (cursor.next(&self.list, &self.list.list.borrow()))
                .map(|(name, value)| (name.to_owned(), heap.prepare_string_with_cache(value)));
            Ok(next.map(|(name, value)| [name.into_js(heap), value.finish(heap).as_value()]))
        })
    }

    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSObject>> {
        let list = &self.list.list;
        let (count, has_cookies) = {
            let list = list.borrow();
            (
                list.known.len() + list.others.len(),
                !list.cookies.is_empty(),
            )
        };
        let object = heap.create_object_with_room_for(count + usize::from(has_cookies));
        let put_known = |name: HTTPHeaderName, value| {
            (object.upcast()).put_under_atom(heap, name.to_js_string(heap), value)
        };
        for (name, value, _) in (0..).map_while(|index| list.borrow().known.get(index).cloned()) {
            put_known(name, heap.adopt_string(value).as_value())?;
        }
        if has_cookies {
            put_known(
                HTTPHeaderName::SetCookie,
                self.get_set_cookie(heap)?.as_value(),
            )?;
        }
        for (name, value) in (0..).map_while(|index| list.borrow().others.get(index).cloned()) {
            let name = Identifier::from_wtf(heap, &*name.try_into_ascii_lowercase()?);
            let value = heap.adopt_string(value).as_value();
            object.upcast().put_by_identifier(heap, &name, value)?;
        }
        Ok(object.as_seen().upcast())
    }

    pub(crate) fn has_same_fields_as(&self, other: JsLocal<'_>) -> bool {
        let Some(other) = other.as_class_ref::<Self>() else {
            return false;
        };
        let (ours, theirs) = (self.list.list.borrow(), other.list.list.borrow());
        let is_same = |a: &WTFString, b: Option<&WTFString>| b.is_some_and(|b| a.eq_code_units(b));
        ours.len() == theirs.len()
            && ours.cookies.len() == theirs.cookies.len()
            && (ours.known.iter()).all(|(name, value, _)| is_same(value, theirs.known(*name)))
            && (ours.others.iter())
                .all(|(name, value)| is_same(value, theirs.other(name.to_encoded_slice())))
            && (ours.cookies.iter().zip(&theirs.cookies)).all(|(a, b)| is_same(a, Some(b)))
    }
}

pub struct HeadersIterator {
    kind: IterationKind,
    cursor: RefCell<Cursor>,
}

impl HeadersIterator {
    fn create<'a>(
        target: JsWrapper<'a, Headers>,
        heap: &JsHeap<'a>,
        kind: IterationKind,
    ) -> JsWrapper<'a, Self> {
        let cursor = RefCell::default();
        let this = Self { kind, cursor }.into_js(target.realm(heap));
        js_HeadersIterator::set_target(this, heap, target);
        this
    }

    pub(crate) fn next<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let Some(target) = js_HeadersIterator::target(this, heap) else {
            return Ok(heap.create_iterator_result(None));
        };
        let headers = &target.payload_guard().list;
        let mut cursor = self.cursor.borrow_mut();
        let next = (cursor.next(headers, &headers.list.borrow())).map(|(name, value)| {
            let name = (self.kind != IterationKind::Values).then(|| name.to_owned());
            let value =
                (self.kind != IterationKind::Keys).then(|| heap.prepare_string_with_cache(value));
            (name, value)
        });
        drop(cursor);
        let (name, value) = next.unwrap_or_default();
        let name = name.map(|it| it.into_js(heap));
        let value = match (name, value.map(|it| it.finish(heap).as_value())) {
            (Some(name), Some(value)) => Some(this.realm(heap).create_pair([name, value])?),
            (name, value) => name.or(value),
        };
        if value.is_none() {
            js_HeadersIterator::clear_target(this);
            drop(self.cursor.take());
        }
        Ok(heap.create_iterator_result(value))
    }
}

/// The fields under the names as a script has spelled them.
pub(crate) fn preview_headers<'a>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
) -> Result<'a, JsLocal<'a>> {
    let Some(headers) = value.as_wrapper::<Headers>() else {
        return Ok(JsLocal::UNDEFINED);
    };
    let headers = headers.payload_guard();
    let (list, object) = (&headers.list.list, heap.create_object_with_room_for(0));
    let put = |name: WTFString, value| {
        let value = heap.adopt_string(value).as_value();
        (object.upcast()).put_by_identifier(heap, &Identifier::from_wtf(heap, &name), value)
    };
    for (name, value, was_capitalized) in
        (0..).map_while(|index| list.borrow().known.get(index).cloned())
    {
        let name = if was_capitalized {
            name.in_request()
        } else {
            name.lowercase()
        };
        put(WTFString::try_from_latin1(name)?, value)?;
    }
    for (name, value) in (0..).map_while(|index| list.borrow().others.get(index).cloned()) {
        put(name, value)?;
    }
    let cookies = list.borrow().joined_cookies()?;
    if let Some(cookies) = cookies {
        put(WTFString::try_from_latin1(b"set-cookie")?, cookies)?;
    }
    Ok(object.as_seen().as_value())
}

pub(crate) fn lowercase_header_name<'a>(
    heap: &JsHeap<'a>,
    name: WTFString,
) -> Result<'a, Text<'a>> {
    Ok(heap.adopt_string(name.try_into_ascii_lowercase()?))
}
