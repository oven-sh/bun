//! `util.MIMEType` and `util.MIMEParams`: <https://mimesniff.spec.whatwg.org/#understanding-mime-types>
#![forbid(unsafe_code)]

use core::cell::Cell;

use bun_alloc::AllocError;
use bun_collections::smallvec::SmallVec;
use bun_core::strings::{ByteSet, CodeUnits};
use bun_core::{EncodedSlice, String, WTFString, WTFStringImplExt as _};
use bun_http_types::{CONTENT, TOKEN};
use bun_jsc::bindgen::{
    Error, JsHeap, JsLocal, JsPayload as _, JsScope, JsStructure, JsWrapper, Result,
};
use bun_jsc::{ErrorCode, JSMap, JSObject, JSString, JsResult};
use bun_ptr::CellExt as _;

use crate::generated_bindgen::mime_type::{js_MIMEParams, js_MIMEType};

type Text<'a> = JsLocal<'a, JSString>;

fn is_whitespace(unit: u16) -> bool {
    matches!(unit, 0x09 | 0x0a | 0x0d | 0x20)
}

#[cold]
fn first_outside(set: &ByteSet, text: EncodedSlice<'_>) -> Option<usize> {
    match text.code_units() {
        CodeUnits::U8(latin1) => Some(set.prefix_len(latin1)).filter(|&it| it < latin1.len()),
        CodeUnits::U16(_) => text.position(|it| !u8::try_from(it).is_ok_and(|it| set.contains(it))),
    }
}

#[inline(never)]
fn is_made_of(set: &ByteSet, text: EncodedSlice<'_>) -> bool {
    text.is_made_of(set)
}

fn is_token(text: EncodedSlice<'_>) -> bool {
    text.len > 0 && is_made_of(&TOKEN, text)
}

#[cold]
fn invalid_syntax<'a>(
    heap: &JsHeap<'a>,
    part: &str,
    input: EncodedSlice<'_>,
    position: Option<usize>,
) -> Error<'a> {
    let before = format!("The MIME syntax for a {part} in \"");
    let after = match position {
        Some(position) => format!("\" is invalid at {position}"),
        None => "\" is invalid".into(),
    };
    let [before, after] = [&before, &after].map(|it| EncodedSlice::latin1(it.as_bytes()));
    heap.error_with_code_of_parts(ErrorCode::INVALID_MIME_SYNTAX, [before, input, after])
}

fn require_token<'a>(
    heap: &JsHeap<'a>,
    part: &str,
    input: EncodedSlice<'_>,
    token: EncodedSlice<'_>,
) -> Result<'a, ()> {
    if !is_token(token) {
        let position = first_outside(&TOKEN, token);
        return Err(invalid_syntax(heap, part, input, position));
    }
    Ok(())
}

#[cold]
fn called_without_new<'a>(heap: &JsHeap<'a>, class: &str) -> Result<'a, ()> {
    Err(heap.type_error(format_args!(
        "Class constructor {class} cannot be invoked without 'new'"
    )))
}

const QUOTE: u16 = b'"' as u16;
const BACKSLASH: u16 = b'\\' as u16;

fn needs_escape(unit: u16) -> bool {
    (unit == QUOTE) | (unit == BACKSLASH)
}

fn units(text: EncodedSlice<'_>) -> impl Iterator<Item = u16> {
    (0..text.len).map(move |index| text.char_at(index))
}

/// `text` has been found to be Latin-1.
fn unescape(text: EncodedSlice<'_>) -> core::result::Result<WTFString, AllocError> {
    if !text.contains_ascii(b'\\') {
        return WTFString::try_copy(text);
    }
    let mut unescaped = SmallVec::<[u8; 128]>::new();
    unescaped.try_reserve(text.len).map_err(|_| AllocError)?;
    let mut units = units(text);
    unescaped.extend(core::iter::from_fn(|| match units.next()? {
        BACKSLASH => Some(units.next().unwrap_or(BACKSLASH) as u8),
        unit => Some(unit as u8),
    }));
    WTFString::try_from_latin1(&unescaped)
}

enum Serialized {
    Latin1(SmallVec<[u8; 128]>),
    Utf16(Vec<u16>),
}

impl Serialized {
    fn len(&self) -> usize {
        match self {
            Self::Latin1(it) => it.len(),
            Self::Utf16(it) => it.len(),
        }
    }

    fn try_reserve(&mut self, length: usize) -> core::result::Result<(), AllocError> {
        if self.len() + length > String::max_length() {
            return Err(AllocError);
        }
        match self {
            Self::Latin1(it) => it.try_reserve(length).map_err(|_| AllocError),
            Self::Utf16(it) => it.try_reserve(length).map_err(|_| AllocError),
        }
    }

    #[cold]
    fn widen(&mut self) -> core::result::Result<(), AllocError> {
        if let Self::Latin1(latin1) = self {
            let mut utf16 = Vec::new();
            utf16.try_reserve(latin1.len()).map_err(|_| AllocError)?;
            utf16.extend(latin1.iter().map(|&it| u16::from(it)));
            *self = Self::Utf16(utf16);
        }
        Ok(())
    }

    #[inline]
    fn push(&mut self, unit: u16) {
        match self {
            Self::Latin1(it) => it.push(unit as u8),
            Self::Utf16(it) => it.push(unit),
        }
    }

    fn extend(&mut self, units: impl Iterator<Item = u16>) {
        match self {
            Self::Latin1(it) => it.extend(units.map(|unit| unit as u8)),
            Self::Utf16(it) => it.extend(units),
        }
    }

    fn append(&mut self, text: EncodedSlice<'_>) {
        match (&mut *self, text.code_units()) {
            (Self::Latin1(it), CodeUnits::U8(latin1)) => it.extend_from_slice(latin1),
            _ => self.extend(units(text)),
        }
    }

    /// What is skipped stays a backslash.
    fn append_escaped(&mut self, text: EncodedSlice<'_>, escapes: usize) {
        let (mut end, length) = (self.len(), self.len() + text.len + escapes);
        let placed = units(text).map(|unit| {
            end += 1 + usize::from(needs_escape(unit));
            (end - 1, unit)
        });
        match self {
            Self::Latin1(it) => {
                it.resize(length, b'\\');
                let to = &mut it[..];
                placed.for_each(|(index, unit)| to[index] = unit as u8);
            }
            Self::Utf16(it) => {
                it.resize(length, BACKSLASH);
                let to = &mut it[..];
                placed.for_each(|(index, unit)| to[index] = unit);
            }
        }
    }

    fn append_param(
        &mut self,
        name: EncodedSlice<'_>,
        value: EncodedSlice<'_>,
    ) -> core::result::Result<(), AllocError> {
        if !name.is_latin1() || !value.is_latin1() {
            self.widen()?;
        }
        let (semicolon, is_token) = (self.len() > 0, is_token(value));
        let (quotes, escapes) = if is_token {
            (0, 0)
        } else {
            (2, value.count(needs_escape))
        };
        self.try_reserve(usize::from(semicolon) + name.len + 1 + value.len + quotes + escapes)?;
        if semicolon {
            self.push(b';'.into());
        }
        self.append(name);
        self.push(b'='.into());
        if is_token {
            self.append(value);
            return Ok(());
        }
        self.push(QUOTE);
        if escapes == 0 {
            self.append(value);
        } else {
            self.append_escaped(value, escapes);
        }
        self.push(QUOTE);
        Ok(())
    }

    fn append_params<'a>(&mut self, cx: &mut JsScope<'a>, params: Params<'a>) -> Result<'a, ()> {
        let entries = map_of(params, &cx.heap).entries(&cx.heap);
        while let Some((name, value)) = entries.next(&cx.heap) {
            let name = name.to_string(cx)?;
            let value = value.unwrap_or(JsLocal::UNDEFINED).to_string(cx)?;
            let (name, value) = (name.view(&cx.heap)?, value.view(&cx.heap)?);
            self.append_param(name.to_encoded_slice(), value.to_encoded_slice())?;
        }
        Ok(())
    }

    fn as_slice(&self) -> EncodedSlice<'_> {
        match self {
            Self::Latin1(it) => EncodedSlice::latin1(it),
            Self::Utf16(it) => EncodedSlice::utf16(it),
        }
    }
}

fn length_before_closing_quote(text: EncodedSlice<'_>) -> usize {
    let mut length = text.count_while(|it| !matches!(it, QUOTE | BACKSLASH));
    while let Some(unit) = text.get(length).filter(|&it| it != QUOTE) {
        length += if unit == BACKSLASH { 2 } else { 1 };
    }
    length.min(text.len)
}

fn parse_params<'a>(
    heap: &JsHeap<'a>,
    map: JsLocal<'a, JSMap>,
    mut rest: EncodedSlice<'_>,
) -> Result<'a, ()> {
    rest = rest.trim_end_matches(is_whitespace);
    while rest.len > 0 {
        rest = rest.trim_start_matches(is_whitespace);
        let name = rest.trunc(rest.count_while(|it| !matches!(it, 0x3b | 0x3d)));
        let has_value = rest.get(name.len) == Some(0x3d);
        rest = rest.substring(name.len + 1);
        if !has_value {
            continue;
        }
        let is_quoted = rest.get(0) == Some(QUOTE);
        let value = if is_quoted {
            let inside = rest.substring(1);
            let value = inside.trunc(length_before_closing_quote(inside));
            rest = inside.substring(value.len + 1);
            rest = rest.substring(rest.index_of_ascii(b';').unwrap_or(rest.len));
            value
        } else {
            let value = rest.trunc(rest.index_of_ascii(b';').unwrap_or(rest.len));
            rest = rest.substring(value.len);
            value.trim_end_matches(is_whitespace)
        };
        if (!is_quoted && value.len == 0) || !is_token(name) || !is_made_of(&CONTENT, value) {
            continue;
        }
        let name = heap.adopt_string(WTFString::try_copy_ascii_lowercase(name)?);
        if map.get(heap, name.as_value())?.is_undefined() {
            let value = if is_quoted {
                unescape(value)?
            } else {
                WTFString::try_copy(value)?
            };
            map.set(heap, name.as_value(), heap.adopt_string(value).as_value())?;
        }
    }
    Ok(())
}

pub(crate) struct MIMEParams;

type Params<'a> = JsWrapper<'a, MIMEParams>;

/// Script can get it from an iterator, and put anything in it.
fn map_of<'a>(params: Params<'a>, heap: &JsHeap<'a>) -> JsLocal<'a, JSMap> {
    js_MIMEParams::map(params, heap).expect("set on creation")
}

fn give_map<'a>(params: Params<'a>, heap: &JsHeap<'a>) -> Params<'a> {
    js_MIMEParams::set_map(params, heap, heap.create_map().as_seen());
    params
}

fn to_lowercase<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Result<'a, Text<'a>> {
    let view = name.view(heap)?;
    if !view.to_encoded_slice().has_ascii_uppercase() {
        return Ok(name);
    }
    Ok(heap.adopt_string(WTFString::try_copy_ascii_lowercase(
        view.to_encoded_slice(),
    )?))
}

impl MIMEParams {
    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
    ) -> Params<'a> {
        give_map(structure.create(heap, Self), heap)
    }

    pub(crate) fn call<'a>(heap: &JsHeap<'a>) -> Result<'a, ()> {
        called_without_new(heap, "MIMEParams")
    }

    pub(crate) fn get<'a>(
        &self,
        this: Params<'a>,
        cx: &mut JsScope<'a>,
        name: Text<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let name = to_lowercase(&cx.heap, name)?;
        let value = map_of(this, &cx.heap).get(&cx.heap, name.as_value())?;
        Ok(if value.is_undefined() {
            JsLocal::NULL
        } else {
            value
        })
    }

    pub(crate) fn has<'a>(
        &self,
        this: Params<'a>,
        cx: &mut JsScope<'a>,
        name: Text<'a>,
    ) -> Result<'a, bool> {
        let name = to_lowercase(&cx.heap, name)?;
        let value = map_of(this, &cx.heap).get(&cx.heap, name.as_value())?;
        Ok(!value.is_undefined())
    }

    pub(crate) fn set<'a>(
        &self,
        this: Params<'a>,
        cx: &mut JsScope<'a>,
        name: Text<'a>,
        value: Text<'a>,
    ) -> Result<'a, ()> {
        let heap = &cx.heap;
        let name = to_lowercase(heap, name)?;
        let (name_text, value_text) = (name.view(heap)?, value.view(heap)?);
        let (name_text, value_text) = (name_text.to_encoded_slice(), value_text.to_encoded_slice());
        require_token(heap, "parameter name", name_text, name_text)?;
        if !is_made_of(&CONTENT, value_text) {
            let position = first_outside(&CONTENT, value_text);
            return Err(invalid_syntax(
                heap,
                "parameter value",
                value_text,
                position,
            ));
        }
        Ok(map_of(this, heap).set(heap, name.as_value(), value.as_value())?)
    }

    pub(crate) fn delete<'a>(
        &self,
        this: Params<'a>,
        cx: &mut JsScope<'a>,
        name: Text<'a>,
    ) -> Result<'a, ()> {
        let heap = &cx.heap;
        map_of(this, heap).remove(heap, to_lowercase(heap, name)?.as_value())?;
        Ok(())
    }

    pub(crate) fn to_js_string<'a>(
        &self,
        this: Params<'a>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, Text<'a>> {
        let mut text = Serialized::Latin1(SmallVec::new());
        text.append_params(cx, this)?;
        Ok(cx.heap.adopt_string(WTFString::try_copy(text.as_slice())?))
    }

    pub(crate) fn entries<'a>(
        &self,
        this: Params<'a>,
        cx: &mut JsScope<'a>,
    ) -> JsLocal<'a, JSObject> {
        map_of(this, &cx.heap).entries(&cx.heap).upcast()
    }

    pub(crate) fn keys<'a>(&self, this: Params<'a>, cx: &mut JsScope<'a>) -> JsLocal<'a, JSObject> {
        map_of(this, &cx.heap).keys(&cx.heap).upcast()
    }

    pub(crate) fn values<'a>(
        &self,
        this: Params<'a>,
        cx: &mut JsScope<'a>,
    ) -> JsLocal<'a, JSObject> {
        map_of(this, &cx.heap).values(&cx.heap).upcast()
    }
}

/// To release a string can run the finalizer of an addon, so none is while a part is read.
pub(crate) struct MIMEType {
    type_: Part,
    subtype: Part,
}

/// Empty during [`read_part`].
type Part = Cell<Option<WTFString>>;

#[inline]
fn read_part<R>(part: &Part, f: impl FnOnce(&WTFString) -> R) -> R {
    part.read(|it| f(it.as_ref().expect("no script runs meanwhile")))
}

#[inline]
fn get_part<'a>(part: &Part, heap: &JsHeap<'a>) -> Text<'a> {
    (heap.create_string_of(part)).expect("no script runs meanwhile")
}

fn set_part<'a>(part: &Part, heap: &JsHeap<'a>, name: &str, value: Text<'a>) -> Result<'a, ()> {
    let value = WTFString::from(&*value.resolve(heap)?);
    require_token(
        heap,
        name,
        value.to_encoded_slice(),
        value.to_encoded_slice(),
    )?;
    Ok(heap.release(part.replace(Some(value.try_into_ascii_lowercase()?)))?)
}

/// The type and the subtype, or the name and the text of the part that is invalid.
fn split(
    input: EncodedSlice<'_>,
) -> core::result::Result<[EncodedSlice<'_>; 2], (&'static str, EncodedSlice<'_>)> {
    let rest = input.trim_start_matches(is_whitespace);
    let (type_, rest) = rest.split_once_ascii(b'/').ok_or(("type", rest))?;
    if !is_token(type_) {
        return Err(("type", type_));
    }
    let subtype = rest.trunc(rest.index_of_ascii(b';').unwrap_or(rest.len));
    let subtype = subtype.trim_end_matches(is_whitespace);
    if !is_token(subtype) {
        return Err(("subtype", subtype));
    }
    Ok([type_, subtype])
}

impl MIMEType {
    fn create<'a>(
        heap: &JsHeap<'a>,
        structure: Option<JsStructure<'a, Self>>,
        input: Text<'a>,
        [type_, subtype]: [EncodedSlice<'_>; 2],
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let type_ = Cell::new(Some(WTFString::try_copy_ascii_lowercase(type_)?));
        let subtype = Cell::new(Some(WTFString::try_copy_ascii_lowercase(subtype)?));
        let this = match structure {
            Some(structure) => structure.create(heap, Self { type_, subtype }),
            None => Self { type_, subtype }.into_js(heap),
        };
        js_MIMEType::set_input(this, heap, input);
        Ok(this)
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        input: JsLocal<'a>,
        parsed: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let text = input.to_string(cx)?;
        let input = text.view(&cx.heap)?;
        let (heap, input) = (&cx.heap, input.to_encoded_slice());
        if !parsed.is_undefined_or_null() {
            let message = format_args!("Illegal constructor");
            return Err(heap.error_with_code(ErrorCode::ERR_ILLEGAL_CONSTRUCTOR, message));
        }
        let parts = split(input).map_err(|(part, text)| {
            invalid_syntax(heap, part, input, first_outside(&TOKEN, text))
        })?;
        Self::create(heap, Some(structure), text, parts)
    }

    pub(crate) fn parse<'a>(
        heap: &JsHeap<'a>,
        input: Text<'a>,
    ) -> Result<'a, Option<JsWrapper<'a, Self>>> {
        let view = input.view(heap)?;
        let parts = split(view.to_encoded_slice()).ok();
        parts
            .map(|it| Self::create(heap, None, input, it))
            .transpose()
    }

    pub(crate) fn call<'a>(heap: &JsHeap<'a>) -> Result<'a, ()> {
        called_without_new(heap, "MIMEType")
    }

    pub(crate) fn get_type<'a>(&self, heap: &JsHeap<'a>) -> JsResult<Text<'a>> {
        Ok(get_part(&self.type_, heap))
    }

    pub(crate) fn set_type<'a>(&self, heap: &JsHeap<'a>, value: Text<'a>) -> Result<'a, ()> {
        set_part(&self.type_, heap, "type", value)
    }

    pub(crate) fn get_subtype<'a>(&self, heap: &JsHeap<'a>) -> JsResult<Text<'a>> {
        Ok(get_part(&self.subtype, heap))
    }

    pub(crate) fn set_subtype<'a>(&self, heap: &JsHeap<'a>, value: Text<'a>) -> Result<'a, ()> {
        set_part(&self.subtype, heap, "subtype", value)
    }

    fn serialize(&self, params: EncodedSlice<'_>) -> core::result::Result<WTFString, AllocError> {
        let [slash, semicolon] = [b"/", b";"].map(|it| EncodedSlice::latin1(it));
        read_part(&self.type_, |type_| {
            read_part(&self.subtype, |subtype| {
                let (type_, subtype) = (type_.to_encoded_slice(), subtype.to_encoded_slice());
                if params.len == 0 {
                    return WTFString::try_concat([type_, slash, subtype]);
                }
                WTFString::try_concat([type_, slash, subtype, semicolon, params])
            })
        })
    }

    pub(crate) fn get_essence<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        Ok(heap.adopt_string(self.serialize(EncodedSlice::EMPTY)?))
    }

    pub(crate) fn get_params<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, Params<'a>> {
        if let Some(params) = js_MIMEType::params(this, heap) {
            return Ok(params);
        }
        let realm = this.realm(heap);
        let params = give_map(MIMEParams.into_js(realm), realm);
        let input = js_MIMEType::input(this, heap).expect("set on creation");
        if let Some((_, rest)) = input.view(heap)?.to_encoded_slice().split_once_ascii(b';') {
            parse_params(heap, map_of(params, heap), rest)?;
        }
        js_MIMEType::set_params(this, heap, params);
        js_MIMEType::clear_input(this);
        Ok(params)
    }

    pub(crate) fn to_js_string<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, Text<'a>> {
        let params = self.get_params(this, &cx.heap)?;
        let mut text = Serialized::Latin1(SmallVec::new());
        text.append_params(cx, params)?;
        Ok(cx.heap.adopt_string(self.serialize(text.as_slice())?))
    }
}
