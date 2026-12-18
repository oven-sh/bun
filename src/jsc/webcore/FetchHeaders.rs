//! <https://fetch.spec.whatwg.org/#headers-class>

use core::cell::{Cell, RefCell, RefMut};
use core::sync::atomic::{AtomicBool, AtomicU32, Ordering};

use bun_alloc::{AllocError, BabyVec};
use bun_collections::smallvec::SmallVec;
use bun_core::strings::{self, CodeUnits};
use bun_core::{EncodedSlice, String, Utf8Bytes, WTFString, WTFStringImplExt as _};
use bun_http_types::{RELAXED_CONTENT, TOKEN};
use bun_ptr::{CellRefCounted, RefPtr};
use bun_sort::{SharedSort as _, SortByText as _, TextPart};
use bun_uws::{AnyRequest, AnyResponse};

use super::HTTPHeaderName;
use super::webidl::{self, IterationKind, Pair, StringType};
use crate::bindgen::{
    Error, IntoError, JsHeap, JsLocal, JsNewTarget, JsPayload, JsScope, JsStructure, JsWrapper,
    Result,
};
use crate::generated_bindgen::fetch_headers::{js_Headers, js_HeadersIterator};
use crate::js_object::Identifier;
use crate::webcore_types::BodyFacts;
use crate::{JSArray, JSGlobalObject, JSObject, JSString, JSValue, JsResult, PreparedString, VM};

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
    known: SmallVec<[(HTTPHeaderName, WTFString); 2]>,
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

    fn joined_cookies(&self) -> core::result::Result<Option<WTFString>, AllocError> {
        let cookies = match &self.cookies[..] {
            [] => return Ok(None),
            [only] => return Ok(Some(only.clone())),
            cookies => cookies.iter().map(|it| it.to_encoded_slice()),
        };
        WTFString::try_join(cookies, b", ").map(Some)
    }

    fn values_mut(&mut self) -> impl Iterator<Item = &mut WTFString> {
        let known = self.known.iter_mut().map(|it| &mut it.1);
        let others = self.others.iter_mut().map(|it| &mut it.1);
        known.chain(others).chain(&mut self.cookies)
    }

    /// [`Change`] keeps `FetchHeaders::cost` equal to this, with the size of the `FetchHeaders`.
    fn memory_cost(&self) -> usize {
        size_of_val(&self.known[..])
            + size_of_val(&self.others[..])
            + size_of_val(&self.cookies[..])
            + self.strings().map(|it| it.byte_length()).sum::<usize>()
    }

    fn strings(&self) -> impl Iterator<Item = &WTFString> {
        let known = self.known.iter().map(|it| &it.1);
        let others = self.others.iter().flat_map(|(name, value)| [name, value]);
        known.chain(others).chain(&self.cookies)
    }
}

fn cost_of_cookies(cookies: &[WTFString]) -> usize {
    size_of_val(cookies) + cookies.iter().map(|it| it.byte_length()).sum::<usize>()
}

/// The bytes of `string` if something else holds it too. Whoever made it has told the GC of them.
#[inline]
fn shared_bytes(string: &WTFString) -> usize {
    if string.ref_count() == 1 {
        0
    } else {
        string.byte_length()
    }
}

/// A value of the list, and where to count what replaces it.
struct Slot<'c> {
    value: &'c mut WTFString,
    grown: &'c mut usize,
    shared: &'c mut usize,
}

impl Slot<'_> {
    /// Returns the value that was there.
    #[inline]
    fn replace(self, value: WTFString) -> WTFString {
        let grown =
            (self.grown.wrapping_add(value.byte_length())).wrapping_sub(self.value.byte_length());
        *self.grown = grown;
        *self.shared += shared_bytes(&value);
        core::mem::replace(self.value, value)
    }
}

/// The list, to write to. Every name and value is added and removed here, where its bytes are counted: the rest of
/// the file only reads them, and changes the capacity. What a method does not keep, it returns.
struct Change<'l> {
    list: RefMut<'l, List>,
    cost: &'l AtomicU32,
    /// In bytes, modulo 2^64.
    grown: usize,
    /// How many of the bytes that were added are [`shared_bytes`].
    shared: usize,
}

impl core::ops::Deref for Change<'_> {
    type Target = List;
    #[inline]
    fn deref(&self) -> &List {
        &self.list
    }
}

impl Drop for Change<'_> {
    #[inline]
    fn drop(&mut self) {
        let before = self.cost.load(Ordering::Relaxed);
        let after = if before == u32::MAX {
            size_of::<FetchHeaders>() + self.list.memory_cost()
        } else {
            (before as usize).wrapping_add(self.grown)
        };
        let after = u32::try_from(after).unwrap_or(u32::MAX);
        self.cost.store(after, Ordering::Relaxed);
        // A list of every length is checked where it is given an object.
        debug_assert!(self.list.len() > 64 || FetchHeaders::is_cost_of(after, &self.list));
    }
}

impl Change<'_> {
    #[inline]
    fn gain(&mut self, bytes: usize) {
        self.grown = self.grown.wrapping_add(bytes);
    }

    #[inline]
    fn lose(&mut self, bytes: usize) {
        self.grown = self.grown.wrapping_sub(bytes);
    }

    /// `None` for `Set-Cookie`.
    #[inline]
    fn value_mut(&mut self, name: &Name) -> Option<Slot<'_>> {
        let Self {
            list,
            grown,
            shared,
            ..
        } = self;
        (list.value_mut(name)).map(|value| Slot {
            value,
            grown,
            shared,
        })
    }

    #[inline]
    fn push(&mut self, name: Name, value: WTFString) {
        let list = &mut *self.list;
        let bytes = value.byte_length();
        self.shared += shared_bytes(&value) + name.other().map_or(0, shared_bytes);
        self.grown = self.grown.wrapping_add(match name {
            Name::Known(HTTPHeaderName::SetCookie) => {
                list.cookies.push(value);
                bytes + size_of::<WTFString>()
            }
            Name::Known(name) => {
                if list.known.len() == list.known.capacity() {
                    list.grow_known();
                }
                list.known.push((name, value));
                bytes + size_of::<(HTTPHeaderName, WTFString)>()
            }
            Name::Other(name) => {
                if list.others.len() == list.others.capacity() {
                    list.grow_others();
                }
                let bytes = bytes + name.byte_length();
                list.others.push((name, value));
                bytes + size_of::<Pair>()
            }
        });
    }

    #[inline]
    fn try_push_cookie(&mut self, value: WTFString) -> core::result::Result<(), WTFString> {
        let (bytes, shared) = (
            value.byte_length() + size_of::<WTFString>(),
            shared_bytes(&value),
        );
        webidl::try_push(&mut self.list.cookies, value)?;
        self.gain(bytes);
        self.shared += shared;
        Ok(())
    }

    /// Returns the cookies that were there.
    #[inline]
    fn set_cookie(&mut self, value: WTFString) -> BabyVec<WTFString> {
        self.gain(value.byte_length() + size_of::<WTFString>());
        self.shared += shared_bytes(&value);
        let old = core::mem::replace(&mut self.list.cookies, BabyVec::from(Box::from([value])));
        self.lose(cost_of_cookies(&old));
        old
    }

    fn remove_known(&mut self, name: HTTPHeaderName) -> (Option<WTFString>, BabyVec<WTFString>) {
        if name == HTTPHeaderName::SetCookie {
            let cookies = core::mem::take(&mut self.list.cookies);
            self.lose(cost_of_cookies(&cookies));
            return (None, cookies);
        }
        let index = self.list.index_of_known(name);
        let value = index.map(|it| self.list.known.remove(it).1);
        if let Some(value) = &value {
            self.lose(value.byte_length() + size_of::<(HTTPHeaderName, WTFString)>());
        }
        (value, BabyVec::new())
    }

    fn remove_other(&mut self, name: EncodedSlice<'_>) -> Option<Pair> {
        let index = self.list.index_of_other(name)?;
        let pair = self.list.others.remove(index);
        self.lose(pair.0.byte_length() + pair.1.byte_length() + size_of::<Pair>());
        Some(pair)
    }

    /// The list is empty, and `cost` is what `other` costs with its `FetchHeaders`.
    fn copy_from(&mut self, other: &List, cost: usize) {
        let list = &mut *self.list;
        if other.known.len() > list.known.inline_size() {
            list.known = SmallVec::from_vec(other.known.to_vec());
        } else {
            list.known.extend(other.known.iter().cloned());
        }
        list.others.clone_from(&other.others);
        list.cookies.clone_from(&other.cookies);
        self.gain(cost - size_of::<FetchHeaders>());
    }

    /// <https://fetch.spec.whatwg.org/#concept-header-value-normalize>
    fn normalize_values(&mut self) -> core::result::Result<(), AllocError> {
        let Self { list, grown, .. } = self;
        for value in list.values_mut() {
            if let Some(given) = normalize(value)? {
                *grown =
                    (grown.wrapping_add(value.byte_length())).wrapping_sub(given.byte_length());
            }
        }
        Ok(())
    }

    /// The list is empty. A parser has checked them.
    fn append_message<'f>(&mut self, fields: impl Iterator<Item = (&'f [u8], &'f [u8])> + Clone) {
        let copy = |bytes| bun_core::handle_oom(WTFString::try_from_latin1(bytes));
        let mut names = SmallVec::<[_; 64]>::new();
        names.extend(fields.clone().map(|it| HTTPHeaderName::from_bytes(it.0)));
        self.list.reserve_for(names.iter().copied());
        for ((name, value), known) in fields.zip(&names) {
            let name = known.map_or_else(|| Name::Other(copy(name)), Name::Known);
            let Some(first) = self.value_mut(&name) else {
                let value = copy(value);
                self.push(name, value);
                continue;
            };
            let parts = [first.value.latin1_slice(), name.separator(), value];
            let length = parts.iter().map(|it| it.len()).sum();
            let joined = bun_core::handle_oom(WTFString::try_latin1_with(length, |mut to| {
                parts.iter().for_each(|it| to.append(it));
            }));
            first.replace(joined);
        }
        self.list.shrink_to_fit();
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
        match init.iterator_method(cx)? {
            Some(method) => {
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
        headers.shares_strings.set(true);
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
        let result = copy.change().normalize_values();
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
    /// It wraps: see [`Cursor::next`].
    changes: Cell<u32>,
    /// In bytes, of this and of what `list` holds. At `u32::MAX` it is counted again with each change. A marking
    /// thread reads this one word, and nothing that it would have to agree with: every access is `Relaxed`.
    cost: AtomicU32,
    /// How many of the changes were not asked for by JavaScript.
    native_removals: Cell<u16>,
    /// Of the body of the `fetch()` response that the list is from. HEAD and 304 have no body to hold them.
    body_facts: Cell<BodyFacts>,
    /// Whether strings were those of JavaScript or of another list when this one was made. If not, all of them were
    /// allocated for it.
    shares_strings: Cell<bool>,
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
            cost: AtomicU32::new(size_of::<FetchHeaders>() as u32),
            native_removals: Cell::new(0),
            body_facts: Cell::new(BodyFacts::empty()),
            shares_strings: Cell::new(false),
        }))
    }

    #[inline]
    fn of_message<'f>(fields: impl Iterator<Item = (&'f [u8], &'f [u8])> + Clone) -> Self {
        let this = Self::create_empty();
        this.change().append_message(fields);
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

    /// A new object for a list that nothing else holds. It reports the list to the GC.
    pub fn into_js(self, global: &JSGlobalObject) -> JSValue {
        let (heap, allocated) = (JsHeap::from_global(global), self.allocated_cost());
        let headers = Headers::unreported(self).into_js(heap);
        Headers::start_reporting(headers, heap, allocated);
        headers.to_js()
    }

    /// A new object, which shares the list. It reports the list to the GC in place of the caller, who has told the GC
    /// of these bytes.
    pub fn to_js_reporting(&self, global: &JSGlobalObject) -> JSValue {
        let heap = JsHeap::from_global(global);
        let headers = Headers::unreported(self.clone()).into_js(heap);
        Headers::start_reporting(headers, heap, 0);
        headers.to_js()
    }

    /// A new object, which shares the list. It does not report the list to the GC: the caller goes on doing so.
    pub fn to_js_unreported(&self, global: &JSGlobalObject) -> JSValue {
        (Headers::unreported(self.clone()).into_js(JsHeap::from_global(global))).to_js()
    }
}

impl FetchHeaders {
    #[inline]
    fn change(&self) -> Change<'_> {
        self.changes.update(|it| it.wrapping_add(1));
        Change {
            list: self.list.borrow_mut(),
            cost: &self.cost,
            grown: 0,
            shared: 0,
        }
    }

    fn is_cost_of(cost: u32, list: &List) -> bool {
        cost == u32::MAX || cost as usize == size_of::<Self>() + list.memory_cost()
    }

    /// In bytes: what the one object that reports the list to the GC reports each time it is marked. It does not
    /// read the list.
    #[inline]
    pub fn cost(&self) -> usize {
        self.cost.load(Ordering::Relaxed) as usize
    }

    /// What the first object to report the list tells the GC that it has allocated: the list, and the strings that
    /// nothing else holds. Whoever made the others has told the GC of them.
    pub fn allocated_cost(&self) -> usize {
        debug_assert!(Self::is_cost_of(
            self.cost.load(Ordering::Relaxed),
            &self.list.borrow()
        ));
        let cost = self.cost();
        if !self.shares_strings.get() || cost <= VM::MIN_EXTRA_MEMORY {
            return cost;
        }
        let list = self.list.borrow();
        let shared = list.strings().filter(|it| it.ref_count() != 1);
        cost.saturating_sub(shared.map(|it| it.byte_length()).sum())
    }

    /// Whoever stores one of these describes a body of their own.
    #[inline]
    fn will_store(&self, name: &Name) {
        use HTTPHeaderName::{ContentEncoding, ContentLength};
        if let Name::Known(ContentEncoding | ContentLength) = name {
            self.body_facts.set(BodyFacts::empty());
        }
    }

    /// It releases strings. Returns how many of the bytes that it added are [`shared_bytes`].
    #[inline]
    fn append(
        &self,
        known: Option<HTTPHeaderName>,
        (name, mut value): Pair,
    ) -> core::result::Result<usize, Refused> {
        let given = normalize(&mut value)?;
        let ((name, _spelling), _given) = (Name::new(known, name), given);
        self.will_store(&name);
        let verdict = validate(name.other(), &value);
        let mut list = self.change();
        let result = if let Some(first) = list.value_mut(&name) {
            (join(first.value, &value, name.separator(), verdict))
                .map(|joined| first.replace(joined))
        } else if let Err(reason) = verdict {
            Err(reason)
        } else if let Name::Known(HTTPHeaderName::SetCookie) = name {
            let result = list.try_push_cookie(value);
            let shared = list.shared;
            drop(list);
            return result.map(|()| shared).map_err(|_| AllocError.into());
        } else {
            list.push(name, value);
            return Ok(list.shared);
        };
        drop(list);
        // The joined value is a new string.
        result
            .map(|_replaced| 0)
            .map_err(|reason| Refused::new(name, reason))
    }

    /// It releases strings. Returns how many of the bytes that it added are [`shared_bytes`].
    #[inline]
    fn set_valid(&self, name: Name, value: WTFString) -> usize {
        self.will_store(&name);
        let mut list = self.change();
        if let Name::Known(HTTPHeaderName::SetCookie) = name {
            let old = list.set_cookie(value);
            let shared = list.shared;
            drop(list);
            drop(old);
            shared
        } else if let Some(old) = list.value_mut(&name) {
            let old = old.replace(value);
            let shared = list.shared;
            drop(list);
            drop(old);
            shared
        } else {
            list.push(name, value);
            list.shared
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
        (heap.unless_thrown(|| self.set_valid(name, value))).map(drop)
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
        (clone.change()).copy_from(&self.list.borrow(), self.cost());
        clone.set_body_facts(self.body_facts());
        clone.shares_strings.set(true);
        clone
    }

    /// As [`cost`](Self::cost), and right for a list of 4 GB and more, which it reads.
    fn memory_cost(&self) -> usize {
        match self.cost.load(Ordering::Relaxed) {
            u32::MAX => size_of::<Self>() + self.list.borrow().memory_cost(),
            cost => cost as usize,
        }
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
        for (name, value) in list.known.iter().filter(|it| is_allowed(it.0)) {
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
        let known = (list.known.iter()).map(|(name, it)| name.lowercase().len() + length(it));
        let others = (list.others.iter()).map(|(name, value)| length(name) + length(value));
        let cookies = (list.cookies.iter()).map(|it| b"set-cookie".len() + length(it));
        (list.len(), known.chain(others).chain(cookies).sum())
    }

    /// Sorted by their names as they are sent.
    pub fn append_to(&self, headers: &mut bun_http_types::ETag::Headers) {
        let list = self.list.borrow();
        let known =
            (list.known.iter()).map(|(name, it)| (EncodedSlice::latin1(name.in_request()), it));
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

impl Place {
    #[inline]
    fn is_in(self, list: &List) -> bool {
        match self {
            Self::Known(_, index) => (index as usize) < list.known.len(),
            Self::Other(index) => (index as usize) < list.others.len(),
            Self::Cookie(index) => (index as usize) < list.cookies.len(),
        }
    }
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
    changes: u32,
    native_removals: u16,
}

impl Cursor {
    #[inline(never)]
    fn collect(&mut self, headers: &FetchHeaders, list: &List) {
        let (removals, changes) = (
            (headers.native_removals.get()).wrapping_sub(self.native_removals),
            headers.changes.get(),
        );
        if removals > 0 && u32::from(removals) == changes.wrapping_sub(self.changes) {
            let passed = self.places.iter().take(self.index);
            let is_gone = |it: &&Place| match **it {
                Place::Known(name, _) => !list.has_known(name),
                Place::Other(..) => false,
                Place::Cookie(_) => list.cookies.is_empty(),
            };
            self.index -= passed.filter(is_gone).count();
        }
        self.native_removals = headers.native_removals.get();
        self.changes = changes;

        if self.places.len() != list.len() {
            self.places = vec![Place::Cookie(0); list.len()].into_boxed_slice();
        }
        let bit = |name| 1u128 << name as u32;
        let all = (list.known.iter()).fold(0, |all, it| all | bit(it.0));
        for (&(name, _), index) in list.known.iter().zip(0..) {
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
        let mut place = *self.places.get(self.index)?;
        // `changes` is the same again if the list has changed 2^32 times since the last field was asked for.
        if !place.is_in(list) {
            self.collect(headers, list);
            place = *self.places.get(self.index)?;
        }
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
    /// Whether this is the object that reports the list to the GC. A marking thread reads it. `Relaxed`: a mark
    /// that reads it as it changes counts the list for its owner and for this, or for neither, that once.
    reports: AtomicBool,
    /// How many of the bytes of the list the GC has been told of as allocated, by this or by whoever made a string
    /// that the list shares.
    announced: Cell<u32>,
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
        if self.reports.load(Ordering::Relaxed) {
            self.list.cost()
        } else {
            0
        }
    }

    /// [`start_reporting`](Self::start_reporting) follows, but for a list that another object goes on reporting.
    fn unreported(list: HeadersRef) -> Self {
        let (reports, announced) = (AtomicBool::new(false), Cell::new(0));
        Self {
            list,
            reports,
            announced,
        }
    }

    /// Makes a new object the one that reports its list. The GC has not been told of `allocated` of the bytes. This
    /// can collect.
    fn start_reporting<'a>(this_value: JsWrapper<'a, Self>, heap: &JsHeap<'a>, allocated: usize) {
        let this = this_value.payload_guard();
        (this.announced).set(this.list.cost.load(Ordering::Relaxed));
        this.reports.store(true, Ordering::Relaxed);
        if allocated > VM::MIN_EXTRA_MEMORY {
            heap.report_extra_memory(this_value.as_value(), allocated);
        }
    }

    /// Tells the GC what the list has allocated since it was last told, once that is more than it ignores. `shared`
    /// of the bytes that were just added are [`shared_bytes`]. This can collect, so the list is not borrowed.
    #[inline]
    fn report_growth<'a>(&self, heap: &JsHeap<'a>, this_value: JsWrapper<'a, Self>, shared: usize) {
        let cost = self.list.cost.load(Ordering::Relaxed);
        let shared = u32::try_from(shared).unwrap_or(u32::MAX);
        let announced = (self.announced.get().saturating_add(shared)).min(cost);
        let grown = (cost - announced) as usize;
        if grown > VM::MIN_EXTRA_MEMORY && self.reports.load(Ordering::Relaxed) {
            self.announced.set(cost);
            heap.report_extra_memory(this_value.as_value(), grown);
        } else {
            self.announced.set(announced);
        }
    }

    fn shared(stored: &core::result::Result<usize, Refused>) -> usize {
        stored.as_ref().map_or(0, |it| *it)
    }

    pub(crate) fn memory_cost(&self) -> usize {
        if self.reports.load(Ordering::Relaxed) {
            self.list.memory_cost()
        } else {
            0
        }
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        init: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        if let Some(other) = HeadersRef::cast_as_init(cx.global(), init.to_js()) {
            let structure = new_target.structure(cx)?;
            return Ok(Self::create(cx, structure, other.clone_this()));
        }
        let init = if init.is_undefined() {
            HeadersInit(Ok(None))
        } else {
            HeadersInit::from_argument(cx, c"init", init)?
        };
        let structure = new_target.structure(cx)?;
        let list = (init.validate(&cx.heap)?).unwrap_or_else(HeadersRef::create_empty);
        Ok(Self::create(cx, structure, list))
    }

    /// For a list that nothing else holds.
    fn create<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        list: HeadersRef,
    ) -> JsWrapper<'a, Self> {
        let allocated = list.allocated_cost();
        let this_value = structure.create(&cx.heap, Self::unreported(list));
        Self::start_reporting(this_value, &cx.heap, allocated);
        this_value
    }

    pub(crate) fn append<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: WTFString,
        value: WTFString,
    ) -> Result<'a, ()> {
        let known = HTTPHeaderName::find(name.to_encoded_slice());
        let result = heap.unless_thrown(|| self.list.append(known, (name, value)));
        self.report_growth(heap, this_value, result.as_ref().map_or(0, Self::shared));
        result?.map(drop).map_err(|it| it.into_error(heap))
    }

    pub(crate) fn set<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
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
            Ok(self.list.set_valid(name, value))
        });
        self.report_growth(heap, this_value, result.as_ref().map_or(0, Self::shared));
        result?.map(drop).map_err(|it| it.into_error(heap))
    }

    pub(crate) fn delete<'a>(&self, heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, ()> {
        let name = name.view(heap)?;
        let name = name.to_encoded_slice();
        if let Some(name) = HTTPHeaderName::find(name) {
            let removed = self.list.change().remove_known(name);
            return Ok(heap.release(removed)?);
        }
        if !is_token(name) {
            return Err(refusal(heap, name, Reason::InvalidName));
        }
        let removed = self.list.change().remove_other(name);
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
        for (name, value) in (0..).map_while(|index| list.borrow().known.get(index).cloned()) {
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
            && (ours.known.iter()).all(|(name, value)| is_same(value, theirs.known(*name)))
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

pub(crate) fn lowercase_header_name<'a>(
    heap: &JsHeap<'a>,
    name: WTFString,
) -> Result<'a, Text<'a>> {
    Ok(heap.adopt_string(name.try_into_ascii_lowercase()?))
}
