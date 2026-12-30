//! <https://url.spec.whatwg.org/#interface-urlsearchparams>

use core::cell::{Cell, Ref, RefCell};

use bun_alloc::{AllocError, BabyVec};
use bun_collections::HashMap;
use bun_collections::smallvec::SmallVec;
use bun_core::strings::CodeUnits;
use bun_core::{EncodedSlice, String, WTFString, WTFStringImplExt as _, WTFStringImplStruct};
use bun_url::form_urlencoded;

use super::dom_url::{StaticId, text_change};
use super::inspect;
use super::webidl::{self, IterationKind, Pair, StringType, try_push};
use crate::bindgen::{JsHeap, JsLocal, JsNewTarget, JsPayload, JsScope, JsWrapper, Result};
use crate::event_loop::Bun__StaticTier__noteChangedText;
use crate::generated_bindgen::domurl::js_URLSearchParamsIterator;
use crate::js_object::Identifier;
use crate::{JSArray, JSObject, JSString, JsResult};

/// To release a string can run the finalizer of an addon, so none is while `pairs` is borrowed.
#[derive(Default)]
pub struct URLSearchParams {
    pairs: RefCell<BabyVec<Pair>>,
    /// The URL whose parameters these are serializes them when it is next read.
    pub(super) has_changed: Cell<bool>,
    /// That of the URL, if these are its parameters.
    pub(super) static_id: StaticId,
}

fn parse(search: EncodedSlice<'_>) -> core::result::Result<BabyVec<Pair>, AllocError> {
    let mut pairs = BabyVec::new();
    let query = search.substring(search.starts_with_ascii(b"?").into());
    form_urlencoded::parse(query, |name, value| {
        try_push(&mut pairs, (name, value)).map_err(|_| AllocError)
    })?;
    Ok(pairs)
}

#[inline]
fn matches(pair: &Pair, name: &WTFStringImplStruct, value: Option<&WTFStringImplStruct>) -> bool {
    pair.0.eq_code_units(name) && value.is_none_or(|value| pair.1.eq_code_units(value))
}

/// They have the same length. `None` if they are long, and much is in another order.
fn match_in_few_steps(ours: &[Pair], theirs: &[Pair]) -> Option<bool> {
    let mut is_matched = SmallVec::<[_; 32]>::from_elem(false, theirs.len());
    let is_matched = &mut is_matched[..];
    let (mut start, mut steps) = (0, 32 * 32 / 2 + 2 * theirs.len());
    for (name, value) in ours {
        let mut rest = theirs[start..].iter().zip(&is_matched[start..]);
        let Some(index) = rest.position(|(it, is_matched)| !is_matched && matches(it, name, None))
        else {
            return Some(false);
        };
        if !value.eq_code_units(&theirs[start + index].1) {
            return Some(false);
        }
        is_matched[start + index] = true;
        start += is_matched[start..].iter().take_while(|&&it| it).count();
        steps = steps.checked_sub(index)?;
    }
    Some(true)
}

/// What is wrong with an argument, which is thrown once all of it has been converted.
enum Refusal {
    NoPair,
    TooMany,
}

type Converted = SmallVec<[Pair; 16]>;

fn take(pairs: &mut Converted) -> BabyVec<Pair> {
    if pairs.spilled() {
        return core::mem::take(pairs).into_boxed_slice().into();
    }
    let mut list = BabyVec::new();
    list.reserve_exact(pairs.len());
    list.extend(pairs.drain(..));
    list
}

enum Init {
    Pairs(core::result::Result<BabyVec<Pair>, Refusal>),
    Search(WTFString),
}

impl Init {
    fn convert<'a>(cx: &mut JsScope<'a>, init: JsLocal<'a>) -> JsResult<Self> {
        if init.is_undefined() {
            return Ok(Self::Pairs(Ok(BabyVec::new())));
        }
        let Some(object) = init.downcast::<JSObject>() else {
            return Ok(Self::Search(StringType::Usv.convert(cx, init)?));
        };
        let Some(method) = object.iterator_method(cx)? else {
            return Ok(Self::Pairs(Ok(Self::convert_record(cx, object)?)));
        };
        let (mut pairs, mut refusal) = (Converted::new(), None);
        let limit = String::max_length() / size_of::<Pair>();
        webidl::convert_sequence_of_pairs(cx, object, method, StringType::Usv, |pair| {
            match pair {
                _ if refusal.is_some() => {}
                Some((name, value)) if pairs.len() < limit && pairs.try_reserve(1).is_ok() => {
                    pairs.push((name.into_name(), value));
                }
                pair => {
                    pairs = Converted::new();
                    refusal = Some(pair.map_or(Refusal::NoPair, |_| Refusal::TooMany));
                }
            }
            Ok(())
        })?;
        Ok(Self::Pairs(
            refusal.map_or_else(|| Ok(take(&mut pairs)), Err),
        ))
    }

    fn convert_record<'a>(
        cx: &mut JsScope<'a>,
        record: JsLocal<'a, JSObject>,
    ) -> JsResult<BabyVec<Pair>> {
        let (mut pairs, mut may_repeat_names) = (Converted::new(), false);
        webidl::convert_record(cx, record, StringType::Usv, |pair| {
            may_repeat_names |= has_replacement_character(&pair.0);
            pairs.try_reserve(1).map_err(|_| AllocError)?;
            pairs.push(pair);
            Ok(())
        })?;
        if may_repeat_names {
            (cx.heap).unless_thrown(|| keep_last_values(&cx.heap, &mut pairs))?;
        }
        Ok(take(&mut pairs))
    }
}

fn has_replacement_character(string: &WTFString) -> bool {
    match string.to_encoded_slice().code_units() {
        CodeUnits::U8(_) => false,
        CodeUnits::U16(utf16) => utf16.contains(&0xfffd),
    }
}

#[cold]
fn keep_last_values(heap: &JsHeap<'_>, pairs: &mut Converted) {
    let mut places = HashMap::<usize, (Identifier, usize)>::default();
    let mut unique = Converted::with_capacity(pairs.len());
    for pair in pairs.drain(..) {
        let name = Identifier::from_wtf(heap, &pair.0);
        match places.get(&name.address()) {
            Some(&(_, place)) => unique[place].1 = pair.1,
            None => {
                places.insert(name.address(), (name, unique.len()));
                unique.push(pair);
            }
        }
    }
    *pairs = unique;
}

impl URLSearchParams {
    fn with_pairs(pairs: BabyVec<Pair>) -> Self {
        Self {
            pairs: RefCell::new(pairs),
            has_changed: Cell::new(false),
            static_id: StaticId::default(),
        }
    }

    #[inline]
    fn note_change(
        &self,
        kind: u32,
        name: Option<&WTFStringImplStruct>,
        value: Option<&WTFStringImplStruct>,
    ) {
        self.has_changed.set(true);
        if let Some(id) = self.static_id.get() {
            let payload = core::ptr::from_ref(self).cast();
            Bun__StaticTier__noteChangedText(payload, id, kind, name, value, self.get_size());
        }
    }

    /// Without an index, it is the last.
    #[inline]
    fn note_pair(&self, kind: u32, index: Option<usize>) {
        #[cold]
        fn note(params: &URLSearchParams, kind: u32, index: Option<usize>) {
            let pairs = params.pairs.borrow();
            let (name, value) = &pairs[index.unwrap_or(pairs.len() - 1)];
            params.note_change(kind, Some(name), Some(value));
        }
        self.has_changed.set(true);
        if self.static_id.get().is_some() {
            note(self, kind, index);
        }
    }

    pub(super) fn from_search(search: EncodedSlice<'_>) -> core::result::Result<Self, AllocError> {
        parse(search).map(Self::with_pairs)
    }

    /// There are none if it fails.
    pub(super) fn set_search(
        &self,
        search: EncodedSlice<'_>,
    ) -> (BabyVec<Pair>, core::result::Result<(), AllocError>) {
        self.has_changed.set(false);
        match parse(search) {
            Ok(pairs) => (self.pairs.replace(pairs), Ok(())),
            Err(error) => (self.pairs.take(), Err(error)),
        }
    }

    pub(super) fn serialize(&self) -> core::result::Result<WTFString, AllocError> {
        form_urlencoded::serialize(&self.pairs.borrow())
    }

    pub fn serialize_to_vec(&self) -> core::result::Result<Vec<u8>, AllocError> {
        form_urlencoded::serialize_to_vec(&self.pairs.borrow())
    }

    fn pair_at<R>(&self, index: usize, f: impl FnOnce(&Pair) -> R) -> Option<R> {
        self.pairs.borrow().get(index).map(f)
    }

    fn name_and_value_at<'a>(&self, heap: &JsHeap<'a>, index: usize) -> Option<[JsLocal<'a>; 2]> {
        let prepare = |it: &Pair| (heap.prepare_string(&it.0), heap.prepare_string(&it.1));
        let (name, value) = self.pair_at(index, prepare)?;
        Some([name.finish(heap).as_value(), value.finish(heap).as_value()])
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        init: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let init = Init::convert(cx, init)?;
        let structure = new_target.structure(cx)?;
        let pairs = match init {
            Init::Pairs(Ok(pairs)) => pairs,
            Init::Pairs(Err(Refusal::TooMany)) => return Err(AllocError.into()),
            Init::Pairs(Err(Refusal::NoPair)) => {
                return Err(cx.heap.type_error(format_args!("Type error")));
            }
            Init::Search(search) => {
                let pairs = parse(search.to_encoded_slice())?;
                cx.heap.release(search)?;
                pairs
            }
        };
        Ok(structure.create(&cx.heap, Self::with_pairs(pairs)))
    }

    pub(crate) fn append(
        &self,
        name: WTFString,
        value: WTFString,
    ) -> core::result::Result<(), AllocError> {
        let result = try_push(&mut self.pairs.borrow_mut(), (name.into_name(), value));
        result.map_err(|_| AllocError)?;
        self.note_pair(text_change::APPEND, None);
        Ok(())
    }

    pub(crate) fn delete<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
        value: Option<JsLocal<'a, JSString>>,
    ) -> JsResult<()> {
        match self.static_id.get() {
            None => self.remove::<false>(heap, name, value),
            Some(_) => self.remove::<true>(heap, name, value),
        }
    }

    /// The removed pairs have to outlast `note_change`. That would cost a query that is no copy too.
    #[inline(always)]
    fn remove<'a, const IS_COPY: bool>(
        &self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
        value: Option<JsLocal<'a, JSString>>,
    ) -> JsResult<()> {
        let name = name.resolve(heap)?;
        let value = value.map(|it| it.resolve(heap)).transpose()?;
        let is_removed = |pair: &Pair| matches(pair, &name, value.as_deref());
        let removed = webidl::remove_all(&mut self.pairs.borrow_mut(), 0, is_removed);
        match value.as_deref() {
            _ if !IS_COPY => self.has_changed.set(true),
            None => self.note_change(text_change::DELETE, Some(&name), None),
            value => self.note_change(text_change::DELETE_PAIR, Some(&name), value),
        }
        heap.release(removed)
    }

    pub(crate) fn get<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
    ) -> JsResult<Option<JsLocal<'a, JSString>>> {
        let name = name.resolve(heap)?;
        let value = (self.pairs.borrow().iter())
            .find(|pair| matches(pair, &name, None))
            .map(|pair| heap.prepare_string_with_cache(&pair.1));
        Ok(value.map(|it| it.finish(heap)))
    }

    pub(crate) fn get_all<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let name = name.resolve(heap)?;
        let mut values = SmallVec::<[_; 8]>::new();
        values.extend(
            (self.pairs.borrow().iter())
                .filter(|pair| matches(pair, &name, None))
                .map(|pair| pair.1.clone()),
        );
        (this.realm(heap)).create_array(values.drain(..), |heap, it| {
            Ok(heap.adopt_string(it).as_value())
        })
    }

    pub(crate) fn has<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
        value: Option<JsLocal<'a, JSString>>,
    ) -> JsResult<bool> {
        let name = name.resolve(heap)?;
        let value = value.map(|it| it.resolve(heap)).transpose()?;
        Ok((self.pairs.borrow().iter()).any(|pair| matches(pair, &name, value.as_deref())))
    }

    pub(crate) fn set(
        &self,
        heap: &JsHeap<'_>,
        name: WTFString,
        mut value: WTFString,
    ) -> JsResult<()> {
        let is_named = |pair: &Pair| matches(pair, &name, None);
        let mut pairs = self.pairs.borrow_mut();
        let Some(first) = pairs.iter().position(is_named) else {
            drop(pairs);
            return Ok(self.append(name, value)?);
        };
        core::mem::swap(&mut pairs[first].1, &mut value);
        let removed = webidl::remove_all(&mut pairs, first + 1, is_named);
        drop(pairs);
        self.note_pair(text_change::SET, Some(first));
        heap.release((name, value, removed))
    }

    pub(crate) fn sort(&self) {
        webidl::sort_by_name(&mut self.pairs.borrow_mut(), |it| it.0.to_encoded_slice());
        self.note_change(text_change::SORT, None, None);
    }

    /// Does to a copy what the static tier has done to the original. `kind` is one of [`text_change`].
    pub(crate) fn repeat_change<'a>(
        &self,
        heap: &JsHeap<'a>,
        kind: JsLocal<'a>,
        name: JsLocal<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let [Some(name), Some(value)] = [name, value].map(|it| it.downcast::<JSString>()) else {
            return Ok(JsLocal::UNDEFINED);
        };
        let kept = |it: JsLocal<'a, JSString>| it.resolve(heap).map(|it| WTFString::from(&*it));
        match kind.to_js().get_number().unwrap_or(0.0) as u32 {
            text_change::APPEND | text_change::PAIR => self.append(kept(name)?, kept(value)?)?,
            text_change::DELETE => self.repeat_removal(heap, name, None, None)?,
            text_change::DELETE_PAIR => self.repeat_removal(heap, name, Some(value), None)?,
            text_change::SET => self.repeat_removal(heap, name, None, Some(kept(value)?))?,
            // The text of `NO_PAIRS` is empty.
            _ => {
                let (pairs, result) = self.set_search(name.resolve(heap)?.to_encoded_slice());
                self.has_changed.set(true);
                heap.release(pairs)?;
                result?;
            }
        }
        Ok(JsLocal::UNDEFINED)
    }

    /// As `delete`, or as `set` with a new value. Those get slower if they have a second caller.
    #[inline(never)]
    fn repeat_removal<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
        value: Option<JsLocal<'a, JSString>>,
        mut new_value: Option<WTFString>,
    ) -> JsResult<()> {
        let name = name.resolve(heap)?;
        let value = value.map(|it| it.resolve(heap)).transpose()?;
        let is_removed = |pair: &Pair| matches(pair, &name, value.as_deref());
        let (mut pairs, mut start) = (self.pairs.borrow_mut(), 0);
        if let Some(new_value) = &mut new_value {
            let Some(first) = pairs.iter().position(is_removed) else {
                drop(pairs);
                return Ok(self.append(WTFString::from(&*name), new_value.clone())?);
            };
            core::mem::swap(&mut pairs[first].1, new_value);
            start = first + 1;
        }
        let removed = webidl::remove_all(&mut pairs, start, is_removed);
        drop(pairs);
        self.has_changed.set(true);
        heap.release((new_value, removed))
    }

    pub(crate) fn entries<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, URLSearchParamsIterator> {
        URLSearchParamsIterator::create(this, heap, IterationKind::Entries)
    }

    pub(crate) fn keys<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, URLSearchParamsIterator> {
        URLSearchParamsIterator::create(this, heap, IterationKind::Keys)
    }

    pub(crate) fn values<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, URLSearchParamsIterator> {
        URLSearchParamsIterator::create(this, heap, IterationKind::Values)
    }

    pub(crate) fn for_each<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        callback: JsLocal<'a>,
        this_arg: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let mut indices = 0..;
        webidl::for_each(cx, this.as_value(), callback, this_arg, |heap| {
            Ok((indices.next()).and_then(|index| self.name_and_value_at(heap, index)))
        })
    }

    pub(crate) fn to_js_string<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSString>> {
        Ok(heap.adopt_string(self.serialize()?))
    }

    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSObject>> {
        let pairs = Ref::map(self.pairs.borrow(), BabyVec::as_slice);
        webidl::group_by_name(heap, "URLSearchParams", pairs, |value| {
            heap.adopt_string(value).as_value()
        })
    }

    pub(crate) fn get_size(&self) -> u32 {
        self.pairs.borrow().len() as u32
    }

    /// Each name has the same values in the same order.
    pub(crate) fn has_same_pairs_as(&self, other: JsLocal<'_>) -> bool {
        let Some(other) = other.as_class_ref::<Self>() else {
            return false;
        };
        let (ours, theirs) = (self.pairs.borrow(), other.pairs.borrow());
        if ours.len() != theirs.len() {
            return false;
        }
        let is_same = |a: &Pair, (name, value): &Pair| matches(a, name, Some(value));
        let in_step = (ours.iter().zip(theirs.iter())).take_while(|(a, b)| is_same(a, b));
        let in_step = in_step.count();
        let (ours, theirs) = (&ours[in_step..], &theirs[in_step..]);
        if let Some(is_same) = match_in_few_steps(ours, theirs) {
            return is_same;
        }
        let mut rest: Vec<_> = ours.iter().chain(theirs).collect();
        let (ours, theirs) = rest.split_at_mut(ours.len());
        for list in [&mut *ours, &mut *theirs] {
            webidl::sort_by_name(list, |it| it.0.to_encoded_slice());
        }
        ours.iter().zip(theirs).all(|(a, b)| is_same(a, b))
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let pairs = self.pairs.borrow();
        let strings = pairs.iter().flat_map(|(name, value)| [name, value]);
        strings.map(|it| it.byte_length()).sum()
    }

    /// As in Node's lib/internal/url.js.
    pub(crate) fn inspect_custom<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        depth: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(wrapper) = this.as_wrapper::<Self>() else {
            return Ok(this);
        };
        let levels = depth.to_js().to_number(cx.global())?;
        let options_object = options.downcast::<JSObject>();
        if levels < 0.0 {
            let text = cx.heap.create_latin1_string(b"[Object]").as_value();
            if let Some(object) = options_object
                && let Some(stylize) = object.get_named(cx, "stylize")?.as_callable()
            {
                let style = cx.heap.create_latin1_string(b"special").as_value();
                return stylize.call(cx, options, &[text, style]);
            }
            return Ok(text);
        }

        let inner_options = inspect::options_with_depth(cx, options, |_, _| {
            Ok((!depth.is_undefined_or_null()).then_some(levels - 1.0))
        })?;
        let inspect = cx.util_inspect_function()?;
        let (params, mut lines, mut length) = (wrapper.payload_guard(), Vec::new(), 0);
        while let Some((name, value)) = params.pair_at(lines.len(), Pair::clone) {
            let mut inspected = |it| {
                let arguments = [cx.heap.adopt_string(it).as_value(), inner_options];
                let text = inspect.call_in_loop(cx, JsLocal::UNDEFINED, arguments)?;
                Result::Ok(text.to_wtf_string(cx)?)
            };
            let (name, value) = (inspected(name)?, inspected(value)?);
            let line = WTFString::try_concat([
                name.to_encoded_slice(),
                EncodedSlice::latin1(b" => "),
                value.to_encoded_slice(),
            ])?;
            length += length_without_colors(line.to_encoded_slice());
            lines.push(line);
        }
        length += lines.len().saturating_sub(1) * 2;

        let mut break_length = 128.0;
        if let Some(object) = options_object {
            let value = object.get_named(cx, "breakLength")?.to_js();
            if let Some(number) = value.get_number() {
                break_length = number;
            }
        }
        let name = inspect::constructor_name(cx, wrapper.as_value(), "URLSearchParams")?;
        let [open, separator, close]: [&[u8]; 3] = if lines.is_empty() {
            [b" {", b"", b"}"]
        } else if length as f64 > break_length {
            [b" {\n  ", b",\n  ", b" }"]
        } else {
            [b" { ", b", ", b" }"]
        };
        let lines = lines.iter().enumerate().flat_map(|(index, line)| {
            let before = if index == 0 { &b""[..] } else { separator };
            [EncodedSlice::latin1(before), line.to_encoded_slice()]
        });
        let start = [name.to_encoded_slice(), EncodedSlice::latin1(open)];
        let parts = (start.into_iter().chain(lines)).chain([EncodedSlice::latin1(close)]);
        Ok(cx
            .heap
            .adopt_string(WTFString::try_concat(parts)?)
            .as_value())
    }
}

fn length_without_colors(mut text: EncodedSlice<'_>) -> usize {
    let mut length = 0;
    while let Some(escape) = text.index_of_ascii(0x1b) {
        let after = text.substring(escape + 1);
        if after.starts_with_ascii(b"[") {
            let is_letter = |it| u8::try_from(it).is_ok_and(|it| it.is_ascii_alphabetic());
            length += escape;
            text = after.substring(after.count_while(|it| !is_letter(it)) + 1);
        } else {
            length += escape + 1;
            text = after;
        }
    }
    length + text.len
}

pub struct URLSearchParamsIterator {
    kind: IterationKind,
    index: Cell<usize>,
}

impl URLSearchParamsIterator {
    fn create<'a>(
        target: JsWrapper<'a, URLSearchParams>,
        heap: &JsHeap<'a>,
        kind: IterationKind,
    ) -> JsWrapper<'a, Self> {
        let index = Cell::new(0);
        let this = Self { kind, index }.into_js(target.realm(heap));
        js_URLSearchParamsIterator::set_target(this, heap, target);
        this
    }

    pub(crate) fn next<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let Some(target) = js_URLSearchParamsIterator::target(this, heap) else {
            return Ok(heap.create_iterator_result(None));
        };
        let (params, index) = (target.payload_guard(), self.index.get());
        self.index.set(index + 1);
        let one = |part: fn(&Pair) -> &WTFString| {
            let string = params.pair_at(index, |pair| heap.prepare_string_with_cache(part(pair)));
            string.map(|it| it.finish(heap).as_value())
        };
        let value = match self.kind {
            IterationKind::Keys => one(|pair| &pair.0),
            IterationKind::Values => one(|pair| &pair.1),
            IterationKind::Entries => (params.name_and_value_at(heap, index))
                .map(|pair| this.realm(heap).create_pair(pair))
                .transpose()?,
        };
        if value.is_none() {
            js_URLSearchParamsIterator::clear_target(this);
        }
        Ok(heap.create_iterator_result(value))
    }
}
