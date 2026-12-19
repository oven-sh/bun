//! Hands out the same JS string again, without keeping it alive.

use core::cell::Cell;

use bun_core::strings::CodeUnits;
use bun_core::{
    CompactRef, CompactString, InlineString, WTFStringImplExt as _, WTFStringImplStruct,
};

use super::{JsHeap, JsLocal};
use crate::{JSString, JSValue};

unsafe extern "C" {
    safe fn JSC__JSGlobalObject__addressVersion(heap: &JsHeap<'_>) -> u32;
}

const CAPACITY: usize = 512;
const MAX_NAME_LENGTH: usize = 32;

/// No key is zero. An odd one is an `InlineString`. An even one is a hint, so the string is compared.
type Entry = (usize, JSValue);
const NO_ENTRY: Entry = (0, JSValue::ZERO);

pub(crate) struct RecentStrings {
    /// Only the end of a marking makes a cell dead, and it changes the version of the heap.
    /// While that is this one, each entry is alive.
    version: Cell<u32>,
    entries: [Cell<Entry>; CAPACITY],
}

impl RecentStrings {
    /// The strings of a longer list displace each other before they are read again.
    pub(crate) const MAX_USEFUL_PAIRS: usize = CAPACITY / 8;

    #[cold]
    fn new() -> Box<Self> {
        Box::new(Self {
            version: Cell::new(0),
            entries: [const { Cell::new(NO_ENTRY) }; CAPACITY],
        })
    }

    #[cold]
    fn reset(&self, version: u32) {
        self.entries.iter().for_each(|it| it.set(NO_ENTRY));
        self.version.set(version);
    }

    #[inline]
    fn entry(&self, key: usize) -> &Cell<Entry> {
        &self.entries[mix(key) >> (usize::BITS - CAPACITY.ilog2())]
    }
}

#[inline]
fn mix(word: usize) -> usize {
    word.wrapping_mul(0x9e37_79b9_7f4a_7c15)
}

#[inline(always)]
fn hash_of_name(name: &WTFStringImplStruct) -> Option<usize> {
    let latin1 = match name.to_encoded_slice().code_units() {
        CodeUnits::U8(latin1) if latin1.len() <= MAX_NAME_LENGTH => latin1,
        _ => return None,
    };
    if let Some(inline) = InlineString::from_latin1(latin1) {
        return Some(inline.bits() << 1);
    }
    let [first, last] = [*latin1.first_chunk()?, *latin1.last_chunk()?].map(usize::from_be_bytes);
    Some((mix(first).rotate_left(32) ^ last) << 2 | 2)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum StringRole {
    /// Other lists have it too, so an allocated one is found by its characters.
    Name,
    /// It can be a secret, so an allocated one is only found by its address.
    Value,
}

/// How many more inline strings a list hands out as copies. From then on it allocates each once, and shares it.
#[derive(Default)]
pub(crate) struct CopyAllowance(Cell<u16>);

impl CopyAllowance {
    pub(crate) fn set(&self, count: usize) {
        self.0.set(u16::try_from(count).unwrap_or(u16::MAX));
    }

    /// Before a new JS string is made of `string`.
    #[inline]
    pub(crate) fn spend<'s>(&self, string: &'s mut CompactString) -> &'s CompactString {
        match self.0.get().checked_sub(1) {
            Some(left) => self.0.set(left),
            None => string.allocate(),
        }
        string
    }
}

pub(crate) enum RecentString<'a> {
    Found(JsLocal<'a, JSString>),
    ToCreate(usize, CompactString),
}

#[derive(Clone, Copy)]
pub(crate) struct StringReuse<'h, 'a> {
    heap: &'h JsHeap<'a>,
    recent: &'h RecentStrings,
}

impl<'a> JsHeap<'a> {
    #[inline]
    pub(crate) fn adopt_compact_string(&self, string: CompactString) -> JsLocal<'a, JSString> {
        match string.into_allocated() {
            Ok(string) => self.adopt_string(string),
            Err(inline) => self.create_latin1_string(inline.latin1()),
        }
    }

    #[inline]
    pub(crate) fn recent_strings(&self) -> StringReuse<'_, 'a> {
        let recent = &self.global_object().bun_vm().rare_data().recent_strings;
        let recent = recent.get_or_init(RecentStrings::new);
        StringReuse { heap: self, recent }
    }
}

impl<'a> StringReuse<'_, 'a> {
    #[inline(always)]
    fn get(self, key: usize) -> Option<JsLocal<'a, JSString>> {
        let version = JSC__JSGlobalObject__addressVersion(self.heap);
        if self.recent.version.get() != version {
            self.recent.reset(version);
        }
        let (found, string) = self.recent.entry(key).get();
        (found == key).then(|| JsLocal::from_raw(string))
    }

    /// The error is the key.
    #[inline(always)]
    fn find(
        self,
        string: &CompactString,
        role: StringRole,
    ) -> Result<JsLocal<'a, JSString>, usize> {
        // A string that is used as a property key takes the storage of an equal key, of either width.
        let is_8bit =
            |it: &JsLocal<'a, JSString>| it.resolved(self.heap).is_some_and(|it| it.is_8bit());
        let string: &WTFStringImplStruct = match string.get() {
            CompactRef::Inline(inline) => {
                return self
                    .get(inline.bits())
                    .filter(is_8bit)
                    .ok_or_else(|| inline.bits());
            }
            CompactRef::Allocated(string) => string,
        };
        if string.length() <= 1
            && let CodeUnits::U8(latin1) = string.to_encoded_slice().code_units()
        {
            return Ok(self.heap.create_latin1_string(latin1));
        }
        let hash = (role == StringRole::Name)
            .then(|| hash_of_name(string))
            .flatten();
        let key = hash.unwrap_or_else(|| core::ptr::from_ref(string).addr());
        let found = self.get(key).ok_or(key)?;
        let theirs = found.resolved(self.heap).ok_or(key)?;
        // A substring from another list would keep what it is a part of.
        let is_same = core::ptr::eq(&raw const *theirs, string)
            || (hash.is_some()
                && is_8bit(&found)
                && found.owns_its_characters()
                && theirs.eq_code_units(string));
        if is_same { Ok(found) } else { Err(key) }
    }

    fn create(self, key: usize, string: CompactString) -> JsLocal<'a, JSString> {
        let created = self.heap.adopt_compact_string(string);
        self.recent.entry(key).set((key, created.0));
        created
    }

    #[inline]
    pub(crate) fn has_value(self, value: &CompactString) -> bool {
        self.find(value, StringRole::Value).is_ok()
    }

    /// It allocates no cell, so `string` can be in a list that is borrowed.
    #[inline(always)]
    pub(crate) fn prepare(
        self,
        string: &mut CompactString,
        role: StringRole,
        allowance: &CopyAllowance,
    ) -> RecentString<'a> {
        match self.find(string, role) {
            Ok(found) => RecentString::Found(found),
            Err(key) => RecentString::ToCreate(key, allowance.spend(string).clone()),
        }
    }

    #[inline(always)]
    pub(crate) fn finish(self, string: RecentString<'a>) -> JsLocal<'a, JSString> {
        match string {
            RecentString::Found(found) => found,
            RecentString::ToCreate(key, string) => self.create(key, string),
        }
    }

    #[inline]
    pub(crate) fn adopt(self, string: CompactString) -> JsLocal<'a, JSString> {
        (self.find(&string, StringRole::Value)).unwrap_or_else(|key| self.create(key, string))
    }
}
