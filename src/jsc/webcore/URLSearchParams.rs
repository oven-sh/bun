//! <https://url.spec.whatwg.org/#interface-urlsearchparams>

use core::cell::{Cell, Ref, RefCell};

use bun_alloc::{AllocError, BabyVec};
use bun_collections::HashMap;
use bun_collections::smallvec::SmallVec;
use bun_core::strings::CodeUnits;
use bun_core::{
    CompactRef, CompactString, EncodedSlice, InlineString, String, WTFString,
    WTFStringImplExt as _, WTFStringImplStruct,
};
use bun_sort::SortByNumber as _;
use bun_url::form_urlencoded;

use super::webidl::{self, IterationKind, StringType, try_push};
use super::{ReportedSize, inspect};
use crate::bindgen::{
    CopyAllowance, JsHeap, JsLocal, JsNewTarget, JsPayload, JsScope, JsWrapper, RecentStrings,
    Result, StringRole,
};
use crate::generated_bindgen::domurl::{js_URLSearchParams, js_URLSearchParamsIterator};
use crate::js_object::Identifier;
use crate::{ErrorCode, JSArray, JSObject, JSString, JsResult};

/// Only what is parsed is inline. A string that script passed is shared with it.
type Pair = (CompactString, CompactString);

/// To release a string can run the finalizer of an addon, so none is while `pairs` is borrowed.
#[derive(Default)]
pub struct URLSearchParams {
    pairs: RefCell<BabyVec<Pair>>,
    /// The URL whose parameters these are serializes them when it is next read.
    pub(super) has_changed: Cell<bool>,
    allowance: CopyAllowance,
    pub(super) reported_size: ReportedSize,
}

/// A longer result of `toString()` is not kept.
const MAX_CACHED_LENGTH: u32 = 256;

fn size_of_list(pairs: &BabyVec<Pair>) -> usize {
    pairs.capacity() * size_of::<Pair>()
}

fn is_long(pairs: &[Pair]) -> bool {
    pairs.len() > RecentStrings::MAX_USEFUL_PAIRS
}

/// Enough to read it once. None for a long one, whose second reading would allocate everything again.
fn allowance_of_parsed(pairs: &[Pair]) -> usize {
    if is_long(pairs) { 0 } else { pairs.len() * 2 }
}

fn size_of_pair((name, value): &Pair) -> usize {
    name.byte_length() + value.byte_length()
}

#[inline]
fn size_of_removed((first, others): &webidl::Removed<Pair>) -> usize {
    first.iter().chain(others).map(size_of_pair).sum()
}

fn parse(search: EncodedSlice<'_>) -> core::result::Result<BabyVec<Pair>, AllocError> {
    let mut pairs = BabyVec::new();
    let query = search.substring(search.starts_with_ascii(b"?").into());
    form_urlencoded::parse(query, |name, value| {
        try_push(&mut pairs, (name, value)).map_err(|_| AllocError)
    })?;
    Ok(pairs)
}

/// A name or a value to look for.
#[derive(Clone, Copy)]
struct Wanted<'s> {
    inline: Option<InlineString>,
    string: &'s WTFStringImplStruct,
}

impl<'s> Wanted<'s> {
    #[inline(always)]
    fn new(string: &'s WTFStringImplStruct) -> Self {
        let inline = InlineString::equal_to(string.to_encoded_slice());
        Self { inline, string }
    }

    #[inline(always)]
    fn is(self, other: &CompactString) -> bool {
        match other.get() {
            CompactRef::Inline(other) => self.inline == Some(*other),
            CompactRef::Allocated(other) => other.eq_code_units(self.string),
        }
    }
}

#[inline(always)]
fn matches(pair: &Pair, name: Wanted<'_>, value: Option<Wanted<'_>>) -> bool {
    name.is(&pair.0) && value.is_none_or(|value| value.is(&pair.1))
}

#[inline]
fn value_to_js<'a>(heap: &JsHeap<'a>, value: CompactString, is_list_long: bool) -> JsLocal<'a> {
    if is_list_long {
        return heap.adopt_compact_string(value).as_value();
    }
    heap.recent_strings().adopt(value).as_value()
}

fn to_identifier(heap: &JsHeap<'_>, name: &CompactString) -> Identifier {
    match name.get() {
        CompactRef::Inline(_) => Identifier::new(heap, name.to_encoded_slice()),
        CompactRef::Allocated(name) => Identifier::from_wtf(heap, name),
    }
}

/// They have the same length. `None` if they are long, and much is in another order.
fn match_in_few_steps(ours: &[Pair], theirs: &[Pair]) -> Option<bool> {
    let mut is_matched = SmallVec::<[_; 32]>::from_elem(false, theirs.len());
    let is_matched = &mut is_matched[..];
    let (mut start, mut steps) = (0, 32 * 32 / 2 + 2 * theirs.len());
    for (name, value) in ours {
        let mut rest = theirs[start..].iter().zip(&is_matched[start..]);
        let Some(index) = rest.position(|(it, is_matched)| !is_matched && it.0 == *name) else {
            return Some(false);
        };
        if *value != theirs[start + index].1 {
            return Some(false);
        }
        is_matched[start + index] = true;
        start += is_matched[start..].iter().take_while(|&&it| it).count();
        steps = steps.checked_sub(index)?;
    }
    Some(true)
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
    Pairs(core::result::Result<BabyVec<Pair>, AllocError>),
    /// With its share of the size of the text.
    Copy(BabyVec<Pair>, usize),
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
        if let Some(other) = init.as_wrapper::<URLSearchParams>()
            && js_URLSearchParams::has_original_iterator(other)
        {
            let (other, mut pairs) = (other.payload_guard(), Vec::new());
            let theirs = other.pairs.borrow();
            if pairs.try_reserve_exact(theirs.len()).is_err() {
                return Ok(Self::Pairs(Err(AllocError)));
            }
            pairs.extend_from_slice(&theirs);
            // The two have the same strings, which must not be counted twice.
            let share = other.reported_size.content() / 2;
            other.reported_size.remove_content(share);
            return Ok(Self::Copy(pairs.into_boxed_slice().into(), share));
        }
        let Some(method) = object.iterator_property(cx)? else {
            return Ok(Self::Pairs(Ok(Self::convert_record(cx, object)?)));
        };
        let Some(method) = method.as_callable() else {
            let message = format_args!("Query pairs must be iterable");
            let error = (cx.heap).error_with_code(ErrorCode::ERR_ARG_NOT_ITERABLE, message);
            return Err(error.into_js_error(cx.global()));
        };
        let (mut pairs, mut refusal) = (Converted::new(), None);
        let limit = String::max_length() / size_of::<Pair>();
        webidl::convert_sequence_of_pairs(cx, object, method, StringType::Usv, |pair| {
            match pair {
                _ if refusal.is_some() => {}
                Some((name, value)) if pairs.len() < limit && pairs.try_reserve(1).is_ok() => {
                    pairs.push((name.into(), value.into()));
                }
                _ => {
                    pairs = Converted::new();
                    refusal = Some(AllocError);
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
        webidl::convert_record(cx, record, StringType::Usv, |(name, value)| {
            may_repeat_names |= has_replacement_character(&name);
            pairs.try_reserve(1).map_err(|_| AllocError)?;
            pairs.push((name.into(), value.into()));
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
        let name = to_identifier(heap, &pair.0);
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
    fn new(pairs: BabyVec<Pair>, text_size: usize) -> Self {
        Self {
            reported_size: ReportedSize::new(size_of_list(&pairs), text_size),
            pairs: RefCell::new(pairs),
            has_changed: Cell::new(false),
            allowance: CopyAllowance::default(),
        }
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.reported_size.get()
    }

    fn did_change(&self, this: JsWrapper<'_, Self>) {
        self.has_changed.set(true);
        js_URLSearchParams::clear_serialized(this);
    }

    pub(super) fn from_search(search: EncodedSlice<'_>) -> core::result::Result<Self, AllocError> {
        let pairs = parse(search)?;
        let claim = |it: &CompactString| match it.get() {
            CompactRef::Inline(_) => it.byte_length(),
            CompactRef::Allocated(string) => ReportedSize::claim(string),
        };
        let text_size = pairs.iter().map(|it| claim(&it.0) + claim(&it.1)).sum();
        let (allowance, params) = (allowance_of_parsed(&pairs), Self::new(pairs, text_size));
        params.allowance.set(allowance);
        Ok(params)
    }

    /// There are none if it fails.
    pub(super) fn set_search(
        &self,
        this: JsWrapper<'_, Self>,
        search: EncodedSlice<'_>,
    ) -> (BabyVec<Pair>, core::result::Result<(), AllocError>) {
        self.has_changed.set(false);
        js_URLSearchParams::clear_serialized(this);
        let (pairs, result) = match parse(search) {
            Ok(pairs) => (pairs, Ok(())),
            Err(error) => (BabyVec::new(), Err(error)),
        };
        (self.reported_size).set(size_of_list(&pairs), pairs.iter().map(size_of_pair).sum());
        self.allowance.set(allowance_of_parsed(&pairs));
        (self.pairs.replace(pairs), result)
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

    #[inline(always)]
    fn name_and_value_at<'a>(&self, heap: &JsHeap<'a>, index: usize) -> Option<[JsLocal<'a>; 2]> {
        let mut pairs = self.pairs.borrow_mut();
        let (is_long, (name, value)) = (is_long(&pairs), pairs.get_mut(index)?);
        let (name, value) = if is_long {
            let name = self.allowance.spend(name).clone_for_js();
            let value = self.allowance.spend(value).clone_for_js();
            drop(pairs);
            (
                heap.adopt_compact_string(name),
                heap.adopt_compact_string(value),
            )
        } else {
            let strings = heap.recent_strings();
            let name = strings.prepare(name, StringRole::Name, &self.allowance);
            let value = strings.prepare(value, StringRole::Value, &self.allowance);
            drop(pairs);
            (strings.finish(name), strings.finish(value))
        };
        Some([name.as_value(), value.as_value()])
    }

    fn string_at<'a>(
        &self,
        heap: &JsHeap<'a>,
        index: usize,
        role: StringRole,
    ) -> Option<JsLocal<'a>> {
        let mut pairs = self.pairs.borrow_mut();
        let (is_long, (name, value)) = (is_long(&pairs), pairs.get_mut(index)?);
        let string = if role == StringRole::Name {
            name
        } else {
            value
        };
        if is_long && let CompactRef::Allocated(string) = string.get() {
            let string = heap.prepare_string_with_cache(string);
            drop(pairs);
            return Some(string.finish(heap).as_value());
        }
        let strings = heap.recent_strings();
        let string = strings.prepare(string, role, &self.allowance);
        drop(pairs);
        Some(strings.finish(string).as_value())
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        init: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let init = Init::convert(cx, init)?;
        let structure = new_target.structure(cx)?;
        let params = match init {
            Init::Pairs(pairs) => Self::new(pairs?, 0),
            Init::Copy(pairs, share) => {
                let params = Self::new(pairs, share);
                // Also for a long one, which would grow by being read once.
                params.allowance.set(params.pairs.borrow().len() * 2);
                params
            }
            Init::Search(search) => {
                let params = Self::from_search(search.to_encoded_slice())?;
                cx.heap.release(search)?;
                params
            }
        };
        Ok(structure.create(&cx.heap, params))
    }

    pub(crate) fn append<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: WTFString,
        value: WTFString,
    ) -> core::result::Result<(), AllocError> {
        let mut pairs = self.pairs.borrow_mut();
        let result = try_push(&mut pairs, (name.into(), value.into()));
        self.reported_size.set_list(size_of_list(&pairs));
        drop(pairs);
        result.map_err(|_| AllocError)?;
        self.did_change(this);
        self.reported_size.report_growth(heap, this.as_value());
        Ok(())
    }

    pub(crate) fn delete<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
        value: Option<JsLocal<'a, JSString>>,
    ) -> JsResult<()> {
        let name = name.resolve(heap)?;
        let value = value.map(|it| it.resolve(heap)).transpose()?;
        let (name, value) = (Wanted::new(&name), value.as_deref().map(Wanted::new));
        let is_removed = |pair: &Pair| matches(pair, name, value);
        let removed = webidl::remove_all(&mut self.pairs.borrow_mut(), 0, is_removed);
        self.did_change(this);
        (self.reported_size).remove_content(size_of_removed(&removed));
        heap.release(removed)
    }

    pub(crate) fn get<'a>(
        &self,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
    ) -> JsResult<Option<JsLocal<'a, JSString>>> {
        let name = name.resolve(heap)?;
        let name = Wanted::new(&name);
        let mut pairs = self.pairs.borrow_mut();
        let Some((_, value)) = pairs.iter_mut().find(|pair| name.is(&pair.0)) else {
            return Ok(None);
        };
        let strings = heap.recent_strings();
        let value = strings.prepare(value, StringRole::Value, &self.allowance);
        drop(pairs);
        Ok(Some(strings.finish(value)))
    }

    pub(crate) fn get_all<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: JsLocal<'a, JSString>,
    ) -> Result<'a, JsLocal<'a, JSArray>> {
        let name = name.resolve(heap)?;
        let (name, mut values) = (Wanted::new(&name), SmallVec::<[_; 8]>::new());
        let mut pairs = self.pairs.borrow_mut();
        let is_long = is_long(&pairs);
        for (_, value) in pairs.iter_mut().filter(|pair| name.is(&pair.0)) {
            if value.as_inline().is_some() && (is_long || !heap.recent_strings().has_value(value)) {
                self.allowance.spend(value);
            }
            values.push(value.clone());
        }
        drop(pairs);
        (this.realm(heap)).create_array(values.drain(..), |heap, it| {
            Ok(value_to_js(heap, it, is_long))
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
        let (name, value) = (Wanted::new(&name), value.as_deref().map(Wanted::new));
        Ok((self.pairs.borrow().iter()).any(|pair| matches(pair, name, value)))
    }

    pub(crate) fn set<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        name: WTFString,
        value: WTFString,
    ) -> JsResult<()> {
        let wanted = Wanted::new(&name);
        let is_named = |pair: &Pair| wanted.is(&pair.0);
        let mut pairs = self.pairs.borrow_mut();
        let Some(first) = pairs.iter().position(is_named) else {
            drop(pairs);
            return Ok(self.append(this, heap, name, value)?);
        };
        let value = core::mem::replace(&mut pairs[first].1, value.into());
        let removed = webidl::remove_all(&mut pairs, first + 1, is_named);
        drop(pairs);
        self.did_change(this);
        let size = value.byte_length() + size_of_removed(&removed);
        self.reported_size.remove_content(size);
        heap.release((name, value, removed))
    }

    pub(crate) fn sort(&self, this: JsWrapper<'_, Self>) {
        let mut pairs = self.pairs.borrow_mut();
        let key = |it: &Pair| it.0.as_inline().map(InlineString::sort_key);
        if pairs.iter().all(|it| key(it).is_some()) {
            pairs.sort_by_u64(|it| key(it).unwrap_or(0));
        } else {
            webidl::sort_by_name(&mut pairs, |it| it.0.to_encoded_slice());
        }
        self.did_change(this);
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

    pub(crate) fn to_js_string<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSString>> {
        if let Some(serialized) = js_URLSearchParams::serialized(this, heap) {
            return Ok(serialized);
        }
        let serialized = self.serialize()?;
        let is_short = serialized.length() <= MAX_CACHED_LENGTH;
        let serialized = heap.adopt_string(serialized);
        if is_short {
            js_URLSearchParams::set_serialized(this, heap, serialized);
        }
        Ok(serialized)
    }

    pub(crate) fn to_json<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a, JSObject>> {
        let is_long = is_long(&self.pairs.borrow());
        for (name, value) in self.pairs.borrow_mut().iter_mut() {
            self.allowance.spend(name);
            self.allowance.spend(value);
        }
        let pairs = Ref::map(self.pairs.borrow(), BabyVec::as_slice);
        let name = |it: &_| to_identifier(heap, it);
        webidl::group_by_name(heap, "URLSearchParams", pairs, name, |value| {
            value_to_js(heap, value, is_long)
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
        let in_step = (ours.iter().zip(theirs.iter())).take_while(|(a, b)| a == b);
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
        ours == theirs
    }

    pub(crate) fn memory_cost(&self) -> usize {
        self.pairs.borrow().iter().map(size_of_pair).sum()
    }

    /// As in Node's lib/internal/url.js.
    pub(crate) fn inspect_custom<'a>(
        this: JsLocal<'a>,
        cx: &mut JsScope<'a>,
        depth: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(wrapper) = this.as_wrapper::<Self>() else {
            if this.downcast::<JSObject>().is_none() {
                let message = format_args!("Value of \"this\" must be of type URLSearchParams");
                return Err((cx.heap).error_with_code(ErrorCode::ERR_INVALID_THIS, message));
            }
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
                let arguments = [cx.heap.adopt_compact_string(it).as_value(), inner_options];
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

    #[inline(always)]
    fn value_at<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        index: usize,
    ) -> Result<'a, Option<JsLocal<'a>>> {
        let Some(target) = js_URLSearchParamsIterator::target(this, heap) else {
            return Ok(None);
        };
        let params = target.payload_guard();
        Ok(match self.kind {
            IterationKind::Keys => params.string_at(heap, index, StringRole::Name),
            IterationKind::Values => params.string_at(heap, index, StringRole::Value),
            IterationKind::Entries => (params.name_and_value_at(heap, index))
                .map(|pair| this.realm(heap).create_pair(pair))
                .transpose()?,
        })
    }

    pub(crate) fn next<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a, JSObject>> {
        let value = self.value_at(this, heap, self.index.replace(self.index.get() + 1))?;
        if value.is_none() {
            js_URLSearchParamsIterator::clear_target(this);
        }
        Ok(heap.create_iterator_result(value))
    }

    /// What `next()` would still return.
    pub(crate) fn preview<'a>(heap: &JsHeap<'a>, value: JsLocal<'a>) -> Result<'a, JsLocal<'a>> {
        let Some(this) = value.as_wrapper::<Self>() else {
            return Ok(JsLocal::UNDEFINED);
        };
        let iterator = this.payload_guard();
        let target = js_URLSearchParamsIterator::target(this, heap);
        let end = target.map_or(0, |it| it.payload_guard().pairs.borrow().len());
        let values = heap.create_array(iterator.index.get()..end, |heap, index| {
            Ok((iterator.value_at(this, heap, index)?).unwrap_or(JsLocal::UNDEFINED))
        })?;
        Ok(values.as_value())
    }
}
