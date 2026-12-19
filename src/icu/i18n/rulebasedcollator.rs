//! The collator: settings and comparison. ICU4C: rulebasedcollator.cpp

use crate::common::memory::try_make_mut;
use crate::common::normalizer2impl::{DECOMPOSITION_CAPACITY, NFC};
use crate::common::slice_ext::SliceExt;
use crate::common::uresdata::DataString;
use crate::common::utypes::*;
use crate::common::{utf8, utf16};
use crate::i18n::collationcompare::compare_up_to_quaternary;
use crate::i18n::collationdata::CollationData;
use crate::i18n::collationdatareader::CollationTailoring;
use crate::i18n::collationfastlatin::{self, CodeUnit, compare_first};
use crate::i18n::collationiterator::{CollationIterator, Text};
use crate::i18n::collationsettings::{CollationSettings, strength};
use crate::i18n::unicode::ucol::*;
use crate::i18n::utf8collationiterator::FcdUtf8Text;
use crate::i18n::utf16collationiterator::FcdUtf16Text;
use std::cmp::Ordering;
use std::ops::Range;
use std::sync::Arc;

pub(crate) struct RuleBasedCollator {
    settings: Arc<CollationSettings>,
    tailoring: Arc<CollationTailoring>,
}

impl RuleBasedCollator {
    pub(crate) fn new(tailoring: Arc<CollationTailoring>) -> Self {
        Self {
            settings: Arc::clone(&tailoring.settings),
            tailoring,
        }
    }

    pub(crate) fn data(&self) -> &CollationData {
        &self.tailoring.data
    }

    pub(crate) fn rules(&self) -> DataString {
        self.tailoring.rules
    }

    /// Copies the settings on write, applies `change` and updates the fast Latin options.
    fn change_settings(
        &mut self,
        change: impl FnOnce(&mut CollationSettings, &CollationData) -> Result<(), UErrorCode>,
    ) -> Result<(), UErrorCode> {
        let (settings, data) = (try_make_mut(&mut self.settings)?, &*self.tailoring.data);
        change(settings, data)?;
        collationfastlatin::update_options(data, settings);
        Ok(())
    }

    pub(crate) fn attribute(&self, attr: UColAttribute) -> Result<UColAttributeValue, UErrorCode> {
        self.settings.attribute(attr)
    }

    pub(crate) fn set_attribute(
        &mut self,
        attr: UColAttribute,
        mut value: UColAttributeValue,
    ) -> Result<(), UErrorCode> {
        if value == UCOL_DEFAULT {
            value = self.tailoring.settings.attribute(attr)?;
        }
        if value == self.attribute(attr)? {
            return Ok(());
        }
        self.change_settings(|settings, _| settings.set_attribute(attr, value))
    }

    /// `group` is a special reorder code.
    pub(crate) fn set_max_variable(&mut self, group: UColReorderCode) -> Result<(), UErrorCode> {
        if group > UCOL_REORDER_CODE_CURRENCY {
            return Err(U_ILLEGAL_ARGUMENT_ERROR);
        }
        if group == UCOL_REORDER_CODE_FIRST + self.settings.max_variable() {
            return Ok(());
        }
        self.change_settings(|settings, data| {
            settings.set_max_variable(group - UCOL_REORDER_CODE_FIRST);
            settings.variable_top = data.last_primary_for_group(group);
            Ok(())
        })
    }

    pub(crate) fn reorder_code_count(&self) -> usize {
        self.settings.reorder_code_count
    }

    /// Requires the reordering of the tailoring, whose table stays if `codes` are its own.
    pub(crate) fn set_reorder_codes(&mut self, codes: &[i32]) -> Result<(), UErrorCode> {
        if self
            .tailoring
            .reorder_codes
            .iter()
            .eq(codes.iter().copied())
        {
            return Ok(());
        }
        self.change_settings(|settings, data| settings.set_reordering(data, codes))
    }

    /// Takes the `index` that `Unit::back_up` takes.
    /// Perf: out of line, as it can write to the trie, after which the caller has to read its fields again.
    #[inline(never)]
    fn back_up_over_number<U: Unit>(&self, left: &[U], right: &[U], index: usize) -> usize {
        let data = self.data();
        let limit = U::back_up(left, right, index, |c| data.is_unsafe_backward_or_digit(c));
        let may_be_digit = |s: &[U]| s.get(limit).is_some_and(|&it| it.into() >= U::DIGIT_MIN);
        if !may_be_digit(left) && !may_be_digit(right) {
            return limit;
        }
        // The start of the digits before `limit`, or 0 if the first may end a contraction.
        let (mut start, mut index) = (limit, limit);
        while index > 0
            && let c = U::previous(left, &mut index)
            && data.is_digit(c)
        {
            start = if data.is_unsafe_backward(c) { 0 } else { index };
        }
        start
    }

    pub(crate) fn compare<U: Unit>(
        &self,
        left: &[U],
        right: &[U],
    ) -> Result<UCollationResult, UErrorCode> {
        if std::ptr::eq(left, right) {
            return Ok(UCOL_EQUAL);
        }
        let equal_prefix_length = equal_prefix_length(left, right);
        if left.get(equal_prefix_length) == right.get(equal_prefix_length) {
            return Ok(UCOL_EQUAL);
        }
        let (data, settings) = (self.data(), &*self.settings);
        // Perf: the index 0 gets code of its own.
        let (start, order) = if equal_prefix_length == 0 {
            (0, compare_first(settings, left, right, 0))
        } else {
            let index = || U::back_up_to_lead_byte(left, right, equal_prefix_length);
            let start = if !settings.is_numeric() {
                U::back_up(left, right, index(), |c| data.is_unsafe_backward(c))
            } else if let index @ 1.. = index() {
                self.back_up_over_number(left, right, index)
            } else {
                0
            };
            (start, compare_first(settings, left, right, start))
        };
        if let Some(order) = order {
            return Ok(order as UCollationResult);
        }
        let is_latin = |s: &[U]| s.get(start).is_none_or(|&unit| unit.into() <= U::LATIN_MAX);
        if settings.fast_latin_options >= 0
            && is_latin(left)
            && is_latin(right)
            && let Ok(order) = collationfastlatin::compare(
                data,
                settings,
                left.slice(start..),
                right.slice(start..),
            )
        {
            return Ok(order as UCollationResult);
        }
        // Perf: the smaller frame is worth a call for UTF-16 only.
        if size_of::<U>() == 1 {
            self.compare_ces(left, right, start)
        } else {
            self.compare_ces_out_of_line(left, right, start)
        }
    }

    #[inline(never)]
    fn compare_ces_out_of_line<U: Unit>(
        &self,
        left: &[U],
        right: &[U],
        start: usize,
    ) -> Result<UCollationResult, UErrorCode> {
        self.compare_ces(left, right, start)
    }

    #[inline(always)]
    fn compare_ces<U: Unit>(
        &self,
        left: &[U],
        right: &[U],
        start: usize,
    ) -> Result<UCollationResult, UErrorCode> {
        let (data, settings) = (self.data(), &*self.settings);
        // The iterators get the whole text: prefix matching looks back into the equal prefix.
        let mut order = compare_up_to_quaternary(
            &mut CollationIterator::new(settings.is_numeric(), U::text(left, start)),
            &mut CollationIterator::new(settings.is_numeric(), U::text(right, start)),
            data,
            settings,
        )?;
        if order.is_eq() && strength(settings.options) >= UCOL_IDENTICAL {
            order = compare_identical(left.slice(start..), right.slice(start..))?;
        }
        Ok(order as UCollationResult)
    }
}

#[cold]
pub(crate) fn compare_identical<U: Unit>(left: &[U], right: &[U]) -> Result<Ordering, UErrorCode> {
    compare_nfd(&mut U::text(left, 0), &mut U::text(right, 0))
}

#[inline(always)]
fn equal_prefix_length<U: PartialEq>(left: &[U], right: &[U]) -> usize {
    let common_length = left.len().min(right.len());
    left.iter()
        .zip(right)
        .position(|(l, r)| l != r)
        .unwrap_or(common_length)
}

/// The differences between comparing UTF-16 and UTF-8.
pub(crate) trait Unit: CodeUnit {
    /// The highest first code unit for which fast Latin comparison is tried.
    const LATIN_MAX: u32;
    /// The lowest first code unit of a digit that is not ASCII.
    const DIGIT_MIN: u32;

    fn text(s: &[Self], start: usize) -> impl Text;

    /// Returns the code point before `index`, and steps back.
    fn previous(s: &[Self], index: &mut usize) -> u32;

    /// `index` is not 0. The result is not 0 for UTF-16.
    fn back_up_to_lead_byte(left: &[Self], right: &[Self], index: usize) -> usize;

    /// Moves `index`, which has to come from `back_up_to_lead_byte`, back to where `is_unsafe` does not hold.
    fn back_up(
        left: &[Self],
        right: &[Self],
        index: usize,
        is_unsafe: impl Fn(u32) -> bool,
    ) -> usize;
}

impl Unit for u16 {
    const LATIN_MAX: u32 = collationfastlatin::LATIN_MAX;
    const DIGIT_MIN: u32 = 0x660;

    fn text(s: &[u16], start: usize) -> impl Text {
        FcdUtf16Text::new(s, start)
    }

    fn previous(s: &[u16], index: &mut usize) -> u32 {
        utf16::prev(s, index)
    }

    #[inline(always)]
    fn back_up_to_lead_byte(_: &[u16], _: &[u16], index: usize) -> usize {
        index
    }

    #[inline(always)]
    fn back_up(
        left: &[u16],
        right: &[u16],
        mut index: usize,
        is_unsafe: impl Fn(u32) -> bool,
    ) -> usize {
        let is_unsafe_at =
            |s: &[u16], index: usize| s.get(index).is_some_and(|&c| is_unsafe(c.into()));
        if is_unsafe_at(left, index) || is_unsafe_at(right, index) {
            index -= 1;
            while index > 0 && is_unsafe_at(left, index) {
                index -= 1;
            }
        }
        index
    }
}

impl Unit for u8 {
    const LATIN_MAX: u32 = collationfastlatin::LATIN_MAX_UTF8_LEAD;
    /// U+0660 is D9 A0.
    const DIGIT_MIN: u32 = 0xd9;

    fn text(s: &[u8], start: usize) -> impl Text {
        FcdUtf8Text::new(s, start)
    }

    fn previous(s: &[u8], index: &mut usize) -> u32 {
        utf8::prev_or_fffd(s, index)
    }

    #[inline(always)]
    fn back_up_to_lead_byte(left: &[u8], right: &[u8], mut index: usize) -> usize {
        let is_trail_at = |s: &[u8], index: usize| s.get(index).is_some_and(|&b| utf8::is_trail(b));
        if is_trail_at(left, index) || is_trail_at(right, index) {
            index -= 1;
            while index > 0 && is_trail_at(left, index) {
                index -= 1;
            }
        }
        index
    }

    #[inline(always)]
    fn back_up(
        left: &[u8],
        right: &[u8],
        mut index: usize,
        is_unsafe: impl Fn(u32) -> bool,
    ) -> usize {
        let is_unsafe_at = |s: &[u8], mut index: usize| {
            index != s.len() && is_unsafe(utf8::next_or_fffd(s, &mut index))
        };
        if index > 0 && (is_unsafe_at(left, index) || is_unsafe_at(right, index)) {
            while is_unsafe(utf8::prev_or_fffd(left, &mut index)) && index > 0 {}
        }
        index
    }
}

struct NfdIterator<'t> {
    text: &'t mut dyn Text,
    decomposition: [u16; DECOMPOSITION_CAPACITY],
    /// The unread part of `decomposition`.
    unread: Range<usize>,
}

impl<'t> NfdIterator<'t> {
    fn new(text: &'t mut dyn Text) -> Self {
        Self {
            text,
            decomposition: Default::default(),
            unread: Range::default(),
        }
    }

    fn next_code_point(&mut self) -> Result<Option<u32>, UErrorCode> {
        if !self.unread.is_empty() {
            return Ok(Some(utf16::next(
                &self.decomposition,
                &mut self.unread.start,
            )));
        }
        self.text.next()
    }

    /// Returns the weight of `c`, which was read last. The end of the text sorts lowest, then U+FFFE.
    fn decomposed(&mut self, c: Option<u32>) -> i64 {
        let Some(c) = c else { return -2 };
        if c == 0xfffe {
            return -1;
        }
        // A code point from `decomposition` does not decompose further.
        let Some(length) = NFC.get_decomposition(c, &mut self.decomposition) else {
            return c.into();
        };
        self.unread = 0..length;
        utf16::next(&self.decomposition, &mut self.unread.start).into()
    }
}

/// The identical level. ICU4C: rulebasedcollator.cpp, compareNFDIter
fn compare_nfd(left: &mut dyn Text, right: &mut dyn Text) -> Result<Ordering, UErrorCode> {
    let (mut left, mut right) = (NfdIterator::new(left), NfdIterator::new(right));
    loop {
        let (left_cp, right_cp) = (left.next_code_point()?, right.next_code_point()?);
        if left_cp == right_cp {
            if left_cp.is_none() {
                return Ok(Ordering::Equal);
            }
            continue;
        }
        let order = left.decomposed(left_cp).cmp(&right.decomposed(right_cp));
        if order.is_ne() {
            return Ok(order);
        }
    }
}
