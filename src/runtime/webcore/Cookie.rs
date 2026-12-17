//! `Bun.Cookie`
#![forbid(unsafe_code)]

use core::cell::Cell;

use bun_alloc::AllocError;
use bun_core::fmt::FormatDouble;
use bun_core::strings::{ByteSet, CodeUnits};
use bun_core::vec::BorrowedCursor;
use bun_core::{EncodedSlice, String, WTFString, WTFStringImplExt as _};
use bun_http_types::date::write_utc_string;
use bun_jsc::bindgen::{
    Error, IntoError, JsHeap, JsLocal, JsPayload as _, JsScope, JsStructure, JsWrapper, Result,
    StringOrJsBytes, threads,
};
use bun_jsc::fetch_headers::is_valid_header_value;
use bun_jsc::js_threads::SharedStateLock;
use bun_jsc::webcore::webidl::{Pair, StringType};
use bun_jsc::{ErrorCode, JSGlobalObject, JSObject, JSString, JsResult};
use bun_ptr::{CellExt as _, RefPtr, SharedRefCount, SharedRefCounted};
use bun_url::uri_component::{self, URI_COMPONENT};

use crate::generated_bindgen::cookie::{
    CookieJSON, CookieOption, CookieSameSite as SameSite, js_Cookie as js,
};

type Text<'a> = JsLocal<'a, JSString>;

/// The message of a `TypeError`, or else there is no memory.
pub(crate) struct Invalid(Option<&'static str>);

impl From<AllocError> for Invalid {
    #[cold]
    fn from(_: AllocError) -> Self {
        Self(None)
    }
}

impl<'a> IntoError<'a> for Invalid {
    #[cold]
    fn into_error(self, heap: &JsHeap<'a>) -> Error<'a> {
        match self.0 {
            Some(message) => heap.type_error(format_args!("{message}")),
            None => AllocError.into(),
        }
    }
}

static NAME: ByteSet = ByteSet::new(&[0x21..=0x3a, 0x3c..=0x3c, 0x3e..=0x7e]);
static PATH: ByteSet = ByteSet::new(&[0x20..=0x3a, 0x3d..=0x7e]);
/// <https://www.rfc-editor.org/rfc/rfc6265#section-4.1.1>
static COOKIE_OCTET: ByteSet = ByteSet::new(&[
    0x21..=0x21,
    0x23..=0x2b,
    0x2d..=0x3a,
    0x3c..=0x5b,
    0x5d..=0x7e,
]);
static DOMAIN: ByteSet = ByteSet::new(&[b'-'..=b'.', b'0'..=b'9', b'a'..=b'z']);

fn is_made_of(set: &ByteSet, string: &WTFString) -> bool {
    string.to_encoded_slice().is_made_of(set)
}

/// Whether `value` is a `cookie-value`, which can be in quotes.
fn is_cookie_value(value: EncodedSlice<'_>) -> bool {
    let is_quoted =
        value.len >= 2 && value.char_at(0) == 0x22 && value.char_at(value.len - 1) == 0x22;
    let octets = if is_quoted {
        value.trunc(value.len - 1).substring(1)
    } else {
        value
    };
    octets.is_made_of(&COOKIE_OCTET)
}

fn validate_path(path: &WTFString) -> core::result::Result<(), Invalid> {
    let message = "Invalid cookie path: contains invalid characters";
    (is_made_of(&PATH, path).then_some(())).ok_or(Invalid(Some(message)))
}

fn validate_domain(domain: &WTFString) -> core::result::Result<(), Invalid> {
    let message = "Invalid cookie domain: contains invalid characters";
    (is_made_of(&DOMAIN, domain).then_some(())).ok_or(Invalid(Some(message)))
}

pub(super) fn trim(text: EncodedSlice<'_>) -> EncodedSlice<'_> {
    text.trim_matches(|it| matches!(it, 0x09 | 0x0a | 0x0c | 0x0d | 0x20))
}

/// In either case.
fn same_site_from(text: EncodedSlice<'_>) -> Option<SameSite> {
    let (name, same_site): (&[u8], _) = match text.len {
        3 => (b"lax", SameSite::Lax),
        4 => (b"none", SameSite::None),
        6 => (b"strict", SameSite::Strict),
        _ => return None,
    };
    let is_same = |(index, &letter)| text.char_at(index) | 0x20 == u16::from(letter);
    name.iter().enumerate().all(is_same).then_some(same_site)
}

const INVALID_SAME_SITE: Invalid = Invalid(Some(
    "Invalid sameSite value. Must be 'strict', 'lax', or 'none'",
));

fn parse_date(text: EncodedSlice<'_>) -> Option<i64> {
    let time = bun_core::wtf::parse_legacy_date(text.try_to_utf8().ok()?.slice());
    time.is_finite().then_some(time as i64)
}

/// What follows the digits is ignored.
fn parse_max_age(text: EncodedSlice<'_>) -> Option<f64> {
    let text = text.trim_start_matches(|it| matches!(it, 0x09..=0x0d | 0x20));
    let sign = usize::from(matches!(text.get(0), Some(0x2b | 0x2d)));
    let digits = (text.substring(sign)).count_while(|it| matches!(it, 0x30..=0x39));
    let number = text.trunc(sign + digits).try_to_utf8().ok()?;
    (bun_core::parse_decimal::<i64>(number.slice())).map(|it| it as f64)
}

#[derive(Default)]
pub(super) struct Scope {
    domain: Option<WTFString>,
    /// `None` is `/`.
    path: Option<WTFString>,
}

#[derive(Clone, Copy)]
struct Flags {
    /// In milliseconds.
    expires: i64,
    /// NaN if there is none.
    max_age: f64,
    has_expires: bool,
    secure: bool,
    http_only: bool,
    partitioned: bool,
    same_site: SameSite,
}

impl Default for Flags {
    fn default() -> Self {
        Self {
            expires: 0,
            max_age: f64::NAN,
            has_expires: false,
            secure: false,
            http_only: false,
            partitioned: false,
            same_site: SameSite::Lax,
        }
    }
}

pub(super) fn get_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    name: CookieOption,
) -> JsResult<Option<JsLocal<'a>>> {
    let name = name.to_js_string(&cx.heap);
    options.get_if_exists_named_by(cx, name)
}

fn get_string_option<'a>(
    cx: &mut JsScope<'a>,
    options: JsLocal<'a, JSObject>,
    name: CookieOption,
) -> JsResult<Option<WTFString>> {
    let value = get_option(cx, options, name)?.filter(|it| !it.is_undefined_or_null());
    value.map(|it| StringType::Usv.convert(cx, it)).transpose()
}

#[inline]
fn convert_expires<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, Option<i64>> {
    let time = match value.to_js().get_number() {
        Some(seconds) if seconds.is_finite() => seconds * 1000.0,
        Some(_) => f64::NAN,
        None if value.is_undefined_or_null() => return Ok(None),
        None => value.to_js().get_unix_timestamp(),
    };
    if time.is_nan() {
        // Its error prints `value`, which locks other objects.
        return threads::without_locks(|| parse_expires(cx, value)).map(Some);
    }
    Ok(Some(time as i64))
}

/// It is no valid number or `Date`.
#[inline(never)]
fn parse_expires<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, i64> {
    if value.to_js().is_date() {
        let message = format_args!("expires must be a valid Date (or Number)");
        return Err(cx.heap.range_error(message));
    }
    if value.to_js().is_number() {
        let message = format_args!("expires must be a valid Number (or Date)");
        return Err(cx.heap.range_error(message));
    }
    if let Some(text) = value.as_string() {
        let time = parse_date(text.view(&cx.heap)?.to_encoded_slice());
        let message = format_args!("Invalid cookie expiration date");
        return time.ok_or_else(|| cx.heap.type_error(message));
    }
    let received = JSGlobalObject::inspect_for_error_message(cx.global(), value.to_js())?;
    let before =
        b"The argument 'expires' Invalid expires value. Must be a Date or a number. Received ";
    Err(cx.heap.error_with_code_of_parts(
        ErrorCode::INVALID_ARG_VALUE,
        [EncodedSlice::latin1(before), received.to_encoded_slice()],
    ))
}

impl Scope {
    pub(super) fn from_options<'a>(
        cx: &mut JsScope<'a>,
        options: JsLocal<'a, JSObject>,
    ) -> JsResult<Self> {
        let domain = get_string_option(cx, options, CookieOption::Domain)?;
        let path = get_string_option(cx, options, CookieOption::Path)?;
        Ok(Self { domain, path })
    }

    fn domain(&self) -> EncodedSlice<'_> {
        (self.domain.as_ref()).map_or(EncodedSlice::EMPTY, |it| it.to_encoded_slice())
    }

    fn path(&self) -> EncodedSlice<'_> {
        (self.path.as_ref()).map_or(EncodedSlice::latin1(b"/"), |it| it.to_encoded_slice())
    }
}

impl Flags {
    fn expires(self) -> Option<i64> {
        self.has_expires.then_some(self.expires)
    }

    fn set_expires(&mut self, expires: Option<i64>) {
        (self.has_expires, self.expires) = (expires.is_some(), expires.unwrap_or_default());
    }

    fn max_age(self) -> Option<f64> {
        (!self.max_age.is_nan()).then_some(self.max_age)
    }

    fn set_max_age(&mut self, max_age: Option<f64>) {
        self.max_age = max_age.unwrap_or(f64::NAN);
    }

    fn from_options<'a>(cx: &mut JsScope<'a>, options: JsLocal<'a, JSObject>) -> Result<'a, Self> {
        let expires = get_option(cx, options, CookieOption::Expires)?;
        let expires = convert_expires(cx, expires.unwrap_or(JsLocal::UNDEFINED))?;
        let max_age = get_option(cx, options, CookieOption::MaxAge)?;
        let max_age = max_age.and_then(|it| it.to_js().get_number());
        let mut flag =
            |name| JsResult::Ok(get_option(cx, options, name)?.is_some_and(JsLocal::to_boolean));
        let secure = flag(CookieOption::Secure)?;
        let http_only = flag(CookieOption::HttpOnly)?;
        let partitioned = flag(CookieOption::Partitioned)?;
        let same_site = match get_string_option(cx, options, CookieOption::SameSite)? {
            None => SameSite::Lax,
            Some(text) => same_site_from(text.to_encoded_slice())
                .filter(|_| !text.to_encoded_slice().has_ascii_uppercase())
                .ok_or_else(|| INVALID_SAME_SITE.into_error(&cx.heap))?,
        };
        Ok(Self {
            expires: expires.unwrap_or_default(),
            max_age: max_age.unwrap_or(f64::NAN),
            has_expires: expires.is_some(),
            secure,
            http_only,
            partitioned,
            same_site,
        })
    }
}

type Create<'c> = &'c mut dyn FnMut(
    usize,
    &dyn Fn(BorrowedCursor<'_, u8>),
) -> core::result::Result<(), AllocError>;

/// To release a string can run the finalizer of an addon, so none is during `read()`, which leaves a cell empty.
#[derive(SharedRefCounted)]
pub(super) struct CookieData {
    ref_count: SharedRefCount,
    /// Of the cells below. What a `CookieMap` calls takes it, and a member of `Cookie` is called with it.
    lock: SharedStateLock,
    pub(super) name: WTFString,
    value: Cell<Option<WTFString>>,
    domain: Cell<Option<WTFString>>,
    /// `None` is `/`.
    path: Cell<Option<WTFString>>,
    flags: Cell<Flags>,
    /// The value is the text in a cookie string.
    has_parsed_value: Cell<bool>,
}

const _: () = assert!(size_of::<CookieData>() == 64);

pub(super) type CookieRef = RefPtr<CookieData>;

#[inline]
fn append_ascii(to: &mut BorrowedCursor<'_, u8>, ascii: EncodedSlice<'_>) {
    match ascii.code_units() {
        CodeUnits::U8(latin1) => to.append(latin1),
        CodeUnits::U16(utf16) => utf16.iter().for_each(|&it| to.append(&[it as u8])),
    }
}

impl CookieData {
    fn new(
        (name, value): Pair,
        scope: Scope,
        flags: Flags,
    ) -> core::result::Result<CookieRef, Invalid> {
        if name.length() == 0 || !is_made_of(&NAME, &name) {
            let message = "Invalid cookie name: contains invalid characters";
            return Err(Invalid(Some(message)));
        }
        scope.path.as_ref().map_or(Ok(()), validate_path)?;
        scope.domain.as_ref().map_or(Ok(()), validate_domain)?;
        Ok(RefPtr::new(Self {
            ref_count: SharedRefCount::init(),
            lock: SharedStateLock::new(),
            name,
            value: Cell::new(Some(value)),
            domain: Cell::new(scope.domain),
            path: Cell::new(scope.path),
            flags: Cell::new(flags),
            has_parsed_value: Cell::new(false),
        }))
    }

    /// What makes the client forget the cookie.
    pub(super) fn deletion(
        name: WTFString,
        scope: Scope,
    ) -> core::result::Result<CookieRef, Invalid> {
        let has_prefix = |it| name.to_encoded_slice().starts_with_ignore_ascii_case(it);
        let flags = Flags {
            expires: 1,
            has_expires: true,
            secure: has_prefix(b"__Secure-") || has_prefix(b"__Host-"),
            ..Flags::default()
        };
        Self::new((name, WTFString::empty()), scope, flags)
    }

    pub(super) fn with_options<'a>(
        cx: &mut JsScope<'a>,
        pair: Pair,
        options: JsLocal<'a>,
    ) -> Result<'a, CookieRef> {
        let (scope, flags) = match options.downcast() {
            Some(options) => (
                Scope::from_options(cx, options)?,
                Flags::from_options(cx, options)?,
            ),
            None if options.is_undefined_or_null() => Default::default(),
            None => return Err(options_are_no_object(&cx.heap)),
        };
        Self::new(pair, scope, flags).map_err(|it| it.into_error(&cx.heap))
    }

    pub(super) fn from_init<'a>(
        cx: &mut JsScope<'a>,
        init: JsLocal<'a, JSObject>,
    ) -> Result<'a, CookieRef> {
        let string = |cx: &mut JsScope<'a>, name| match get_option(cx, init, name)? {
            Some(value) => StringType::Usv.convert(cx, value),
            None => Ok(WTFString::empty()),
        };
        let name = string(cx, CookieOption::Name)?;
        require_name(&cx.heap, &name)?;
        let value = string(cx, CookieOption::Value)?;
        Self::with_options(cx, (name, value), init.as_value())
    }

    /// <https://www.rfc-editor.org/rfc/rfc6265#section-5.2>
    fn parse(text: EncodedSlice<'_>) -> core::result::Result<CookieRef, Invalid> {
        if !is_valid_header_value(text) {
            let message = "cookie string is not a valid HTTP header value";
            return Err(Invalid(Some(message)));
        }
        if text.len < 2 {
            return Err(Invalid(Some("Invalid cookie string: empty")));
        }
        let (pair, attributes) =
            (text.split_once_ascii(b';')).unwrap_or((text, EncodedSlice::EMPTY));
        let (name, value) = (pair.split_once_ascii(b'='))
            .ok_or(Invalid(Some("Invalid cookie string: no '=' found")))?;
        let (name, value) = (trim(name), trim(value));
        if name.len == 0 {
            return Err(Invalid(Some("Invalid cookie string: name cannot be empty")));
        }

        let (mut domain, mut path, mut expires, mut max_age) = (None, None, None, None);
        let mut flags = Flags::default();
        for attribute in attributes.non_empty_parts(b';') {
            let (name, value) =
                (attribute.split_once_ascii(b'=')).unwrap_or((attribute, EncodedSlice::EMPTY));
            let (name, value) = (trim(name), trim(value));
            let is = |known| name.eq_ignore_ascii_case(EncodedSlice::latin1(known));
            if is(b"domain") {
                domain = Some(value).filter(|it| it.len > 0).or(domain);
            } else if is(b"path") {
                path = Some(value).filter(|it| it.starts_with_ascii(b"/")).or(path);
            } else if is(b"expires") {
                expires = parse_date(value).or(expires);
            } else if is(b"max-age") {
                max_age = parse_max_age(value).or(max_age);
            } else if is(b"secure") {
                flags.secure = true;
            } else if is(b"httponly") {
                flags.http_only = true;
            } else if is(b"partitioned") {
                flags.partitioned = true;
            } else if is(b"samesite") {
                flags.same_site = same_site_from(value).unwrap_or(flags.same_site);
            }
        }
        flags.set_expires(expires);
        flags.set_max_age(max_age);
        let scope = Scope {
            domain: (domain.map(WTFString::try_copy_ascii_lowercase)).transpose()?,
            path: (path.filter(|it| it.len > 1).map(WTFString::try_copy)).transpose()?,
        };
        let pair = (WTFString::try_copy(name)?, WTFString::try_copy(value)?);
        let cookie = Self::new(pair, scope, flags)?;
        cookie.has_parsed_value.set(true);
        Ok(cookie)
    }

    #[inline]
    pub(super) fn with_value<R>(&self, f: impl FnOnce(&WTFString) -> R) -> R {
        let _locker = self.lock.lock();
        (self.value).read(|it| f(it.as_ref().expect("no script runs meanwhile")))
    }

    /// `delete()` leaves a cookie without a value.
    pub(super) fn has_value(&self) -> bool {
        self.with_value(|it| it.length() > 0)
    }

    /// `create` gets the length of the value of `Set-Cookie`, and what writes it.
    pub(super) fn serialize(&self, create: Create<'_>) -> core::result::Result<(), AllocError> {
        self.with_value(|value| {
            let (domain, path) = (self.domain.take(), self.path.take());
            let scope = Scope { domain, path };
            let result = self.serialize_with(value, &scope, create);
            self.domain.put_back(scope.domain);
            self.path.put_back(scope.path);
            result
        })
    }

    #[inline]
    fn serialize_with(
        &self,
        value: &WTFString,
        scope: &Scope,
        create: Create<'_>,
    ) -> core::result::Result<(), AllocError> {
        let flags = self.flags.get();
        let (mut date, mut number) = ([0; 32], [0; 124]);
        let expires = (flags.expires()).and_then(|it| write_utc_string(&mut date, it));
        let max_age = (flags.max_age()).map(|it| FormatDouble::dtoa(&mut number, it));
        let same_site: &[u8] = match flags.same_site {
            SameSite::Strict => b"Strict",
            SameSite::Lax => b"Lax",
            SameSite::None => b"None",
        };
        let flag = |is_set: bool| is_set.then_some(EncodedSlice::EMPTY);
        let attributes: [(&[u8], _); 8] = [
            (b"; Domain=", Some(scope.domain()).filter(|it| it.len > 0)),
            (b"; Path=", Some(scope.path()).filter(|it| it.len > 0)),
            (b"; Expires=", expires.map(EncodedSlice::latin1)),
            (b"; Max-Age=", max_age.map(EncodedSlice::latin1)),
            (b"; Secure", flag(flags.secure)),
            (b"; HttpOnly", flag(flags.http_only)),
            (b"; Partitioned", flag(flags.partitioned)),
            (b"; SameSite=", Some(EncodedSlice::latin1(same_site))),
        ];
        let attributes = (attributes.iter()).filter_map(|&(name, value)| Some((name, value?)));

        let (name, value) = (self.name.to_encoded_slice(), value.to_encoded_slice());
        let lengths = (attributes.clone()).map(|(name, value)| name.len() + value.len);
        let is_verbatim = self.has_parsed_value.get() && is_cookie_value(value);
        let value_length = if is_verbatim {
            value.len
        } else {
            URI_COMPONENT.encoded_length(value)
        };
        let length = name.len + 1 + value_length + lengths.sum::<usize>();
        if length > String::max_length() {
            return Err(AllocError);
        }
        create(length, &|mut to| {
            append_ascii(&mut to, name);
            to.append(b"=");
            if is_verbatim {
                append_ascii(&mut to, value);
            } else {
                URI_COMPONENT.encode(value, to.reborrow());
            }
            for (name, value) in attributes.clone() {
                to.append(name);
                append_ascii(&mut to, value);
            }
        })
    }

    pub(super) fn to_wtf_string(&self) -> core::result::Result<WTFString, AllocError> {
        let mut string = None;
        self.serialize(&mut |length, write| {
            string = Some(WTFString::try_latin1_with(length, write)?);
            Ok(())
        })?;
        string.ok_or(AllocError)
    }

    pub(super) fn name_and_value_cost(&self) -> usize {
        self.name.byte_length() + self.with_value(|it| it.byte_length())
    }
}

fn require_name<'a>(heap: &JsHeap<'a>, name: &WTFString) -> Result<'a, ()> {
    if name.length() == 0 {
        return Err(heap.type_error(format_args!("name is required")));
    }
    Ok(())
}

#[cold]
pub(super) fn options_are_no_object<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    heap.type_error(format_args!("Options must be an object"))
}

#[inline(never)]
fn create_expires<'a>(this: JsWrapper<'a, Cookie>, heap: &JsHeap<'a>, expires: f64) -> JsLocal<'a> {
    let date =
        bun_removable_features::removable_body_behind_value!(Date, { heap.create_date(expires) });
    js::set_expires(this, heap, date);
    date
}

pub(crate) struct Cookie {
    pub(super) data: CookieRef,
}

impl Cookie {
    pub(crate) fn own_lock(&self) -> &SharedStateLock {
        &self.data.lock
    }

    fn change_flags(&self, change: impl FnOnce(&mut Flags)) {
        let mut flags = self.data.flags.get();
        change(&mut flags);
        self.data.flags.set(flags);
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let cost = |it: &Option<WTFString>| it.as_ref().map_or(0, |it| it.byte_length());
        size_of::<CookieData>()
            + self.data.name_and_value_cost()
            + self.data.domain.read(cost)
            + self.data.path.read(cost)
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        structure: JsStructure<'a, Self>,
        first: JsLocal<'a>,
        value: Option<JsLocal<'a>>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let data = if let Some(value) = value {
            let name = StringType::Usv.convert(cx, first)?;
            require_name(&cx.heap, &name)?;
            let value = StringType::Usv.convert(cx, value)?;
            CookieData::with_options(cx, (name, value), options)?
        } else if let Some(text) = first.as_string() {
            CookieData::parse(text.view(&cx.heap)?.to_encoded_slice())
                .map_err(|it| it.into_error(&cx.heap))?
        } else if let Some(init) = first.downcast() {
            CookieData::from_init(cx, init)?
        } else {
            return Err(cx.heap.not_enough_arguments());
        };
        Ok(structure.create(&cx.heap, Self { data }))
    }

    pub(crate) fn parse<'a>(heap: &JsHeap<'a>, text: Text<'a>) -> Result<'a, JsWrapper<'a, Self>> {
        let data = if text.is_empty() {
            let pair = (WTFString::empty(), WTFString::empty());
            CookieData::new(pair, Scope::default(), Flags::default())
        } else {
            CookieData::parse(text.view(heap)?.to_encoded_slice())
        };
        let data = data.map_err(|it| it.into_error(heap))?;
        Ok(Self { data }.into_js(heap))
    }

    pub(crate) fn from<'a>(
        cx: &mut JsScope<'a>,
        name: WTFString,
        value: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        require_name(&cx.heap, &name)?;
        let value = StringType::Usv.convert(cx, value)?;
        let options = options.downcast::<JSObject>().map(JsLocal::as_value);
        let options = options.unwrap_or(JsLocal::UNDEFINED);
        let data = CookieData::with_options(cx, (name, value), options)?;
        Ok(Self { data }.into_js(&cx.heap))
    }

    pub(crate) fn get_name<'a>(&self, heap: &JsHeap<'a>) -> Text<'a> {
        heap.create_string_with_cache(&self.data.name)
    }

    pub(crate) fn get_value<'a>(&self, heap: &JsHeap<'a>) -> JsResult<Text<'a>> {
        let value = heap.create_string_with_cache_of(&self.data.value);
        Ok(value.expect("no script runs meanwhile"))
    }

    pub(crate) fn set_value<'a>(&self, heap: &JsHeap<'a>, value: Text<'a>) -> JsResult<()> {
        let value = WTFString::from(&*value.resolve(heap)?);
        self.data.has_parsed_value.set(false);
        heap.release(self.data.value.replace(Some(value)))
    }

    pub(crate) fn get_domain<'a>(&self, heap: &JsHeap<'a>) -> JsResult<JsLocal<'a>> {
        let domain = heap.create_string_with_cache_of(&self.data.domain);
        Ok(domain.map_or(JsLocal::NULL, JsLocal::as_value))
    }

    pub(crate) fn set_domain<'a>(
        &self,
        cx: &mut JsScope<'a>,
        domain: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let domain = StringType::Usv.convert(cx, domain)?;
        validate_domain(&domain).map_err(|it| it.into_error(&cx.heap))?;
        let old = self.data.domain.replace(Some(domain));
        Ok(cx.heap.release(old)?)
    }

    pub(crate) fn get_path<'a>(&self, heap: &JsHeap<'a>) -> JsResult<Text<'a>> {
        let path = heap.create_string_with_cache_of(&self.data.path);
        Ok(path.unwrap_or_else(|| heap.create_latin1_string(b"/")))
    }

    pub(crate) fn set_path<'a>(&self, heap: &JsHeap<'a>, path: Text<'a>) -> Result<'a, ()> {
        let path = WTFString::from(&*path.resolve(heap)?);
        validate_path(&path).map_err(|it| it.into_error(heap))?;
        let old = self.data.path.replace(Some(path));
        Ok(heap.release(old)?)
    }

    pub(crate) fn get_expires<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsResult<JsLocal<'a>> {
        let Some(expires) = self.data.flags.get().expires().map(|it| it as f64) else {
            return Ok(JsLocal::UNDEFINED);
        };
        if let Some(date) = js::expires(this, heap)
            && date.to_js().get_unix_timestamp() == expires
        {
            return Ok(date);
        }
        Ok(create_expires(this, heap, expires))
    }

    pub(crate) fn set_expires<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        expires: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let expires = convert_expires(cx, expires)?;
        self.change_flags(|it| it.set_expires(expires));
        js::clear_expires(this);
        Ok(())
    }

    pub(crate) fn get_max_age<'a>(&self, _: &JsHeap<'a>) -> JsResult<JsLocal<'a>> {
        Ok((self.data.flags.get().max_age()).map_or(JsLocal::UNDEFINED, JsLocal::number))
    }

    pub(crate) fn set_max_age<'a>(
        &self,
        cx: &mut JsScope<'a>,
        max_age: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let max_age = (!max_age.is_undefined_or_null())
            .then(|| max_age.to_js().to_number(cx.global()))
            .transpose()?;
        if max_age.is_some_and(|it| !it.is_finite()) {
            let message = format_args!("The provided value is non-finite");
            return Err(cx.heap.type_error(message));
        }
        self.change_flags(|it| it.set_max_age(max_age));
        Ok(())
    }

    pub(crate) fn get_secure(&self) -> bool {
        self.data.flags.get().secure
    }

    pub(crate) fn set_secure(&self, secure: bool) {
        self.change_flags(|it| it.secure = secure);
    }

    pub(crate) fn get_http_only(&self) -> bool {
        self.data.flags.get().http_only
    }

    pub(crate) fn set_http_only(&self, http_only: bool) {
        self.change_flags(|it| it.http_only = http_only);
    }

    pub(crate) fn get_partitioned(&self) -> bool {
        self.data.flags.get().partitioned
    }

    pub(crate) fn set_partitioned(&self, partitioned: bool) {
        self.change_flags(|it| it.partitioned = partitioned);
    }

    pub(crate) fn get_same_site<'a>(&self, heap: &JsHeap<'a>) -> JsResult<Text<'a>> {
        Ok(self.data.flags.get().same_site.to_js_string(heap).upcast())
    }

    pub(crate) fn set_same_site<'a>(&self, heap: &JsHeap<'a>, text: Text<'a>) -> Result<'a, ()> {
        let text = text.resolve(heap)?;
        let same_site = same_site_from(text.to_encoded_slice())
            .ok_or_else(|| INVALID_SAME_SITE.into_error(heap))?;
        self.change_flags(|it| it.same_site = same_site);
        Ok(())
    }

    /// RFC 6265 §5.3: `Max-Age` comes first. It counts from when the client gets the cookie.
    pub(crate) fn is_expired(&self) -> bool {
        let flags = self.data.flags.get();
        if let Some(max_age) = flags.max_age() {
            return max_age <= 0.0;
        }
        (flags.expires())
            .is_some_and(|it| bun_core::time::nano_timestamp() > i128::from(it) * 1_000_000)
    }

    pub(crate) fn to_js_string<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, Text<'a>> {
        Ok(heap.adopt_string(self.data.to_wtf_string()?))
    }

    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> JsResult<CookieJSON<'a>> {
        let value = heap.create_string_of(&self.data.value);
        let domain = heap.create_string_of(&self.data.domain);
        let path = heap.create_string_of(&self.data.path);
        let flags = self.data.flags.get();
        Ok(CookieJSON {
            name: heap.prepare_string(&self.data.name).finish(heap),
            value: value.expect("no script runs meanwhile"),
            domain: domain.filter(|it| !it.is_empty()),
            path: path.unwrap_or_else(|| heap.create_latin1_string(b"/")),
            expires: flags.expires().map(|it| it as f64),
            max_age: flags.max_age(),
            secure: flags.secure,
            same_site: flags.same_site,
            http_only: flags.http_only,
            partitioned: flags.partitioned,
        })
    }
}

pub(crate) fn decode_uri_component<'a>(
    heap: &JsHeap<'a>,
    input: StringOrJsBytes<'a>,
) -> Result<'a, Text<'a>> {
    Ok(heap.adopt_string(match input {
        StringOrJsBytes::String(text) => {
            uri_component::decode(text.to_encoded_slice().try_to_utf8()?.slice())?
        }
        StringOrJsBytes::Bytes(bytes) => {
            uri_component::decode(bytes.get_or_copy_if_shared(heap, &mut Vec::new())?)?
        }
    }))
}
