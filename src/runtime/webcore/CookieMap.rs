//! `Bun.CookieMap`
#![forbid(unsafe_code)]

use core::cell::{Cell, Ref, RefCell, RefMut};

use bun_alloc::{AllocError, BabyVec};
use bun_collections::smallvec::SmallVec;
use bun_core::{EncodedSlice, WTFString, WTFStringImplExt as _, WTFStringImplStruct};
use bun_jsc::bindgen::{
    IntoError as _, JsHeap, JsLocal, JsNewTarget, JsPayload as _, JsScope, JsWrapper, Result,
};
use bun_jsc::js_object::Identifier;
use bun_jsc::webcore::ReportedSize;
use bun_jsc::webcore::webidl::{self, IterationKind, Pair, Removed, StringType};
use bun_jsc::{JSArray, JSGlobalObject, JSObject, JSString, JsResult};
use bun_ptr::{CellRefCounted, RefPtr};
use bun_url::uri_component;
use bun_uws::AnyResponse;

use super::cookie::{
    Cookie, CookieData, CookieRef, Scope, get_option, options_are_no_object, trim,
};
use crate::generated_bindgen::cookie::{CookieOption, js_CookieMapIterator};

type Text<'a> = JsLocal<'a, JSString>;

#[derive(Clone, Default)]
struct Cookies {
    /// What the client has sent.
    original: BabyVec<Pair>,
    /// What the client is told.
    modified: BabyVec<CookieRef>,
}

impl Cookies {
    fn size_without_strings(&self) -> usize {
        self.original.capacity() * size_of::<Pair>()
            + self.modified.capacity() * size_of::<CookieRef>()
            + self.modified.len() * size_of::<CookieData>()
    }

    fn find<R>(&self, name: &WTFStringImplStruct, f: impl FnOnce(&WTFString) -> R) -> Option<R> {
        match self.modified.iter().find(|it| it.name.eq_code_units(name)) {
            Some(cookie) => cookie.with_value(|it| (it.length() > 0).then(|| f(it))),
            None => (self.original.iter().find(|it| it.0.eq_code_units(name))).map(|it| f(&it.1)),
        }
    }

    fn remove(&mut self, name: &WTFStringImplStruct) -> (Removed<Pair>, Removed<CookieRef>) {
        (
            webidl::remove_all(&mut self.original, 0, |it| it.0.eq_code_units(name)),
            webidl::remove_all(&mut self.modified, 0, |it| it.name.eq_code_units(name)),
        )
    }

    fn push_modified(&mut self, cookie: CookieRef) {
        webidl::try_make_room(&mut self.modified).unwrap_or_else(|_| bun_core::out_of_memory());
        self.modified.push(cookie);
    }

    /// `f` gets the name and the value at `index`, or after the deleted cookies that are there.
    fn next<R>(
        &self,
        index: &Cell<usize>,
        f: impl FnOnce(&WTFString, &WTFString) -> R,
    ) -> Option<R> {
        while let Some(cookie) = self.modified.get(index.get()) {
            index.update(|it| it + 1);
            if cookie.has_value() {
                return Some(cookie.with_value(|it| f(&cookie.name, it)));
            }
        }
        let (name, value) = self.original.get(index.get() - self.modified.len())?;
        index.update(|it| it + 1);
        Some(f(name, value))
    }
}

fn try_push(pairs: &mut BabyVec<Pair>, pair: Pair) -> core::result::Result<(), AllocError> {
    webidl::try_push(pairs, pair).map_err(|_| AllocError)
}

fn parse(header: EncodedSlice<'_>) -> core::result::Result<BabyVec<Pair>, AllocError> {
    let has_escapes = header.contains_ascii(b'%');
    let mut pairs = BabyVec::new();
    for (name, value) in (header.non_empty_parts(b';')).filter_map(|it| it.split_once_ascii(b'=')) {
        let (name, value) = (trim(name), trim(value));
        if name.len == 0 {
            continue;
        }
        let value = if has_escapes && (value.is_16bit() || value.contains_ascii(b'%')) {
            uri_component::decode(value.try_to_utf8()?.slice())?
        } else {
            WTFString::try_copy(value)?
        };
        try_push(&mut pairs, (WTFString::try_copy(name)?, value))?;
    }
    Ok(pairs)
}

fn convert_array<'a>(
    cx: &mut JsScope<'a>,
    array: JsLocal<'a, JSArray>,
) -> Result<'a, BabyVec<Pair>> {
    let element = |cx: &mut JsScope<'a>, array: JsLocal<'a, JSArray>, index| {
        let element = array.to_js().get_index(cx.global(), index)?;
        JsResult::Ok(JsLocal::new(&cx.heap, element))
    };
    let mut pairs = BabyVec::new();
    for index in 0..array.length() {
        let Some(pair) = element(cx, array, index)?.downcast::<JSArray>() else {
            let message = format_args!("Expected each element to be an array of two strings");
            return Err(cx.heap.type_error(message));
        };
        if pair.length() != 2 {
            let message = format_args!("Expected arrays of exactly two strings");
            return Err(cx.heap.type_error(message));
        }
        let (name, value) = (element(cx, pair, 0)?, element(cx, pair, 1)?);
        let name = name.to_wtf_string(cx)?;
        try_push(&mut pairs, (name, value.to_wtf_string(cx)?))?;
    }
    Ok(pairs)
}

fn convert_record<'a>(
    cx: &mut JsScope<'a>,
    record: JsLocal<'a, JSObject>,
) -> Result<'a, BabyVec<Pair>> {
    let names = record.keys(cx)?;
    let mut pairs = BabyVec::new();
    pairs.try_reserve_exact(names.names().len())?;
    for &name in names.names() {
        let value = record.get_by_impl(cx, name)?.to_wtf_string(cx)?;
        pairs.push((name.into(), value));
    }
    Ok(pairs)
}

/// To release a string can run the finalizer of an addon, so none is while the cell is borrowed.
#[derive(CellRefCounted)]
struct SharedCookies {
    ref_count: Cell<u32>,
    cookies: RefCell<Cookies>,
}

const _: () = assert!(size_of::<SharedCookies>() == 48);

#[derive(Clone)]
pub(crate) struct CookieMapRef(RefPtr<SharedCookies>);

impl CookieMapRef {
    #[inline]
    fn borrow(&self) -> Ref<'_, Cookies> {
        self.0.cookies.borrow()
    }

    #[inline]
    fn borrow_mut(&self) -> RefMut<'_, Cookies> {
        self.0.cookies.borrow_mut()
    }

    pub(crate) fn write(&self, global: &JSGlobalObject, response: AnyResponse) -> JsResult<()> {
        let mut header = Vec::new();
        let result = self.borrow().modified.iter().try_for_each(|cookie| {
            cookie.serialize(&mut |length, write| {
                header.clear();
                header.try_reserve(length).map_err(|_| AllocError)?;
                bun_core::vec::append_with(&mut header, length, write);
                Ok(())
            })?;
            response.write_header(b"Set-Cookie", &header);
            Ok(())
        });
        result.map_err(|AllocError| global.throw_out_of_memory())
    }
}

pub(crate) struct CookieMap {
    cookies: CookieMapRef,
    reported_size: ReportedSize,
}

impl CookieMap {
    fn new(cookies: Cookies, text_size: usize) -> Self {
        let reported_size = ReportedSize::new(cookies.size_without_strings(), text_size);
        let (ref_count, cookies) = (Cell::new(1), RefCell::new(cookies));
        let cookies = CookieMapRef(RefPtr::new(SharedCookies { ref_count, cookies }));
        Self {
            cookies,
            reported_size,
        }
    }

    fn with_original(original: BabyVec<Pair>, is_parsed: bool) -> Self {
        let sizes =
            (original.iter()).map(|it| ReportedSize::claim(&it.0) + ReportedSize::claim(&it.1));
        let text_size = if is_parsed { sizes.sum() } else { 0 };
        let modified = BabyVec::new();
        Self::new(Cookies { original, modified }, text_size)
    }

    pub(crate) fn from_header(header: EncodedSlice<'_>) -> core::result::Result<Self, AllocError> {
        parse(header).map(|it| Self::with_original(it, true))
    }

    pub(crate) fn duplicate(&self) -> Self {
        // The two have the same strings, which must not be counted twice.
        let share = self.reported_size.content() / 2;
        self.reported_size.remove_content(share);
        Self::new(self.cookies.borrow().clone(), share)
    }

    pub(crate) fn share(&self) -> CookieMapRef {
        self.cookies.clone()
    }

    fn next_name_and_value<'a>(
        &self,
        heap: &JsHeap<'a>,
        index: &Cell<usize>,
    ) -> Option<[JsLocal<'a>; 2]> {
        let prepare = |it: &WTFString| heap.prepare_string_with_cache(it);
        let next =
            (self.cookies.borrow()).next(index, |name, value| (prepare(name), prepare(value)));
        let (name, value) = next?;
        Some([name.finish(heap).as_value(), value.finish(heap).as_value()])
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.reported_size.get()
    }

    fn did_change<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        removed: &Removed<Pair>,
    ) {
        let size = &self.reported_size;
        size.remove_content(webidl::size_of_text(removed.0.iter().chain(&removed.1)));
        size.set_list(self.cookies.borrow().size_without_strings());
        size.report_growth(heap, this.as_value());
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let cookies = self.cookies.borrow();
        let original = (cookies.original.iter()).map(|it| it.0.byte_length() + it.1.byte_length());
        let modified = (cookies.modified.iter()).map(|it| it.name_and_value_cost());
        size_of::<Cookies>() + original.chain(modified).sum::<usize>()
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        init: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let original = if init.is_undefined_or_null() {
            Ok(BabyVec::new())
        } else if let Some(header) = init.as_string() {
            parse(header.view(&cx.heap)?.to_encoded_slice())
        } else if let Some(array) = init.downcast() {
            Ok(convert_array(cx, array)?)
        } else if let Some(record) = init.downcast() {
            Ok(convert_record(cx, record)?)
        } else {
            return Err(cx.heap.type_error(format_args!("Invalid initializer type")));
        };
        let structure = new_target.structure(cx)?;
        let map = Self::with_original(original?, init.as_string().is_some());
        Ok(structure.create(&cx.heap, map))
    }

    pub(crate) fn get<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: Option<Text<'a>>,
    ) -> JsResult<Option<Text<'a>>> {
        let Some(name) = name.map(|it| it.resolve(heap)).transpose()? else {
            return Ok(None);
        };
        let value = (self.cookies.borrow()).find(&name, |it| heap.prepare_string(it));
        Ok(value.map(|it| it.finish(heap)))
    }

    pub(crate) fn has<'a>(&self, heap: &JsHeap<'a>, name: Option<Text<'a>>) -> JsResult<bool> {
        let Some(name) = name.map(|it| it.resolve(heap)).transpose()? else {
            return Ok(false);
        };
        Ok((self.cookies.borrow().find(&name, |_| ())).is_some())
    }

    pub(crate) fn to_set_cookie_headers<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let mut cookies = SmallVec::<[_; 8]>::new();
        cookies.extend(self.cookies.borrow().modified.iter().cloned());
        heap.create_array(cookies.drain(..), |heap, it| {
            Ok(heap.adopt_string(it.to_wtf_string()?).as_value())
        })
    }

    pub(crate) fn set<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        first: Option<JsLocal<'a>>,
        value: Option<JsLocal<'a>>,
        options: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let Some(first) = first else {
            return Ok(());
        };
        let cookie = if let Some(cookie) = first.as_class_ref::<Cookie>() {
            RefPtr::clone(&cookie.data)
        } else if let Some(init) = first.downcast() {
            CookieData::from_init(cx, init)?
        } else {
            let value = value.ok_or_else(|| cx.heap.not_enough_arguments())?;
            let name = StringType::Usv.convert(cx, first)?;
            let value = StringType::Usv.convert(cx, value)?;
            CookieData::with_options(cx, (name, value), options)?
        };
        let mut cookies = self.cookies.borrow_mut();
        let removed = cookies.remove(&cookie.name);
        cookies.push_modified(cookie);
        drop(cookies);
        self.did_change(this, &cx.heap, &removed.0);
        Ok(cx.heap.release(removed)?)
    }

    pub(crate) fn delete<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        first: Option<JsLocal<'a>>,
        options: Option<JsLocal<'a>>,
    ) -> Result<'a, ()> {
        let Some(first) = first else {
            return Ok(());
        };
        let (mut name, options) = match (first.downcast(), options.map(JsLocal::downcast)) {
            (Some(options), _) => (JsLocal::UNDEFINED, Some(options)),
            (None, Some(None)) => return Err(options_are_no_object(&cx.heap)),
            (None, options) => (first, options.flatten()),
        };
        let mut scope = Scope::default();
        if let Some(options) = options {
            if name.is_undefined() {
                name = get_option(cx, options, CookieOption::Name)?.unwrap_or(name);
            }
            scope = Scope::from_options(cx, options)?;
        }
        if name.as_string().is_none() {
            return Err(cx.heap.type_error(format_args!("Cookie name is required")));
        }
        let name = StringType::Usv.convert(cx, name)?;
        let removed = self.cookies.borrow_mut().remove(&name);
        let cookie = CookieData::deletion(name, scope);
        let result = cookie.map(|it| self.cookies.borrow_mut().push_modified(it));
        self.did_change(this, &cx.heap, &removed.0);
        cx.heap.release(removed)?;
        result.map_err(|it| it.into_error(&cx.heap))
    }

    pub(crate) fn entries<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, CookieMapIterator> {
        CookieMapIterator::create(this, heap, IterationKind::Entries)
    }

    pub(crate) fn keys<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, CookieMapIterator> {
        CookieMapIterator::create(this, heap, IterationKind::Keys)
    }

    pub(crate) fn values<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, CookieMapIterator> {
        CookieMapIterator::create(this, heap, IterationKind::Values)
    }

    pub(crate) fn for_each<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        callback: JsLocal<'a>,
        this_arg: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let index = Cell::new(0);
        webidl::for_each(cx, this.as_value(), callback, this_arg, |heap| {
            Ok(self.next_name_and_value(heap, &index))
        })
    }

    /// The first value of a name counts.
    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSObject>> {
        let object = heap.create_object_with_room_for(self.get_size() as usize);
        let hold =
            |name: &WTFString, value: &WTFString| (Identifier::from_wtf(heap, name), value.clone());
        let index = Cell::new(0);
        for (name, value) in core::iter::from_fn(|| self.cookies.borrow().next(&index, hold)) {
            if object.upcast().get_by_identifier(heap, &name).is_none() {
                let value = heap.adopt_string(value).as_value();
                object.upcast().put_by_identifier(heap, &name, value)?;
            }
        }
        Ok(object.as_seen().upcast())
    }

    pub(crate) fn get_size(&self) -> u32 {
        let cookies = self.cookies.borrow();
        let modified = cookies.modified.iter().filter(|it| it.has_value());
        (modified.count() + cookies.original.len()) as u32
    }
}

pub(crate) struct CookieMapIterator {
    kind: IterationKind,
    index: Cell<usize>,
}

impl CookieMapIterator {
    fn create<'a>(
        target: JsWrapper<'a, CookieMap>,
        heap: &JsHeap<'a>,
        kind: IterationKind,
    ) -> JsWrapper<'a, Self> {
        let index = Cell::new(0);
        let this = Self { kind, index }.into_js(target.realm(heap));
        js_CookieMapIterator::set_target(this, heap, target);
        this
    }

    pub(crate) fn next<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let Some(target) = js_CookieMapIterator::target(this, heap) else {
            return Ok(heap.create_iterator_result(None));
        };
        let map = target.payload_guard();
        let one = |part: for<'p> fn(&'p WTFString, &'p WTFString) -> &'p WTFString| {
            let string = (map.cookies.borrow()).next(&self.index, |name, value| {
                heap.prepare_string_with_cache(part(name, value))
            });
            string.map(|it| it.finish(heap).as_value())
        };
        let value = match self.kind {
            IterationKind::Keys => one(|name, _| name),
            IterationKind::Values => one(|_, value| value),
            IterationKind::Entries => (map.next_name_and_value(heap, &self.index))
                .map(|pair| this.realm(heap).create_pair(pair))
                .transpose()?,
        };
        if value.is_none() {
            js_CookieMapIterator::clear_target(this);
        }
        Ok(heap.create_iterator_result(value))
    }
}
