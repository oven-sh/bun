use bun_alloc::AllocError;

use crate::bindgen::JsLocal;
use crate::{JSObject, MarkedList};

/// Finds the index of an item in a list that somebody else has.
#[derive(Default)]
pub(super) struct IndexTable {
    /// `generation:8 tag:24 index:32`. A slot of another generation is free.
    slots: Vec<u64>,
    /// How many of them are in use: a power of two.
    size: usize,
    /// The largest `size` since all were free.
    touched: usize,
    generation: u8,
    count: usize,
}

#[derive(Clone, Copy)]
pub(super) struct Hash {
    first_slot: usize,
    /// 24 bits.
    tag: u32,
}

impl Hash {
    #[inline]
    pub(super) fn of_number(number: u64) -> Self {
        let mixed = number.wrapping_mul(0x9E37_79B9_7F4A_7C15);
        Self {
            first_slot: (mixed >> 16) as usize,
            tag: (mixed >> 40) as u32,
        }
    }

    /// For bits that have been mixed.
    #[inline]
    pub(super) fn of_hash(hash: u32) -> Self {
        Self {
            first_slot: hash as usize,
            tag: hash >> 8,
        }
    }

    /// A power of two.
    #[inline]
    pub(super) fn slot_among(self, slots: usize) -> usize {
        self.first_slot & (slots - 1)
    }
}

impl IndexTable {
    const FIRST_SIZE: usize = 16;
    const USUAL_SIZE: usize = 256;

    /// `Err` has the slot for the item.
    #[inline]
    fn probe(&self, hash: Hash, mut is_it: impl FnMut(u32) -> bool) -> Result<u32, usize> {
        let slots = &self.slots[..self.size];
        let mask = slots.len().wrapping_sub(1);
        let wanted = u32::from(self.generation) << 24 | hash.tag;
        let mut position = hash.first_slot & mask;
        while let Some(&slot) = slots.get(position) {
            let upper = (slot >> 32) as u32;
            if upper >> 24 != u32::from(self.generation) {
                break;
            }
            if upper == wanted && is_it(slot as u32) {
                return Ok(slot as u32);
            }
            position = (position + 1) & mask;
        }
        Err(position)
    }

    #[inline]
    pub(super) fn find(&self, hash: Hash, is_it: impl FnMut(u32) -> bool) -> Option<u32> {
        self.probe(hash, is_it).ok()
    }

    /// Call [`grow`](Self::grow) first if [`is_full`](Self::is_full).
    #[inline]
    pub(super) fn find_or_insert(
        &mut self,
        hash: Hash,
        index: u32,
        is_it: impl FnMut(u32) -> bool,
    ) -> Option<u32> {
        let found = self.probe(hash, is_it);
        found.map_err(|free| self.fill(free, hash, index)).ok()
    }

    #[inline]
    fn fill(&mut self, position: usize, hash: Hash, index: u32) {
        let upper = u32::from(self.generation) << 24 | hash.tag;
        self.slots[position] = u64::from(upper) << 32 | u64::from(index);
        self.count += 1;
    }

    pub(super) fn insert(&mut self, hash: Hash, index: u32) {
        self.find_or_insert(hash, index, |_| false);
    }

    #[inline]
    pub(super) fn is_full(&self) -> bool {
        self.count * 2 >= self.size
    }

    /// Makes room for more than `items`, which are all that it has then.
    #[cold]
    #[inline(never)]
    pub(super) fn grow(&mut self, count: usize, items: impl Iterator<Item = (Hash, u32)>) {
        bun_core::handle_oom(self.try_grow(count, items));
    }

    /// For how many it has room.
    #[cold]
    #[inline(never)]
    pub(super) fn try_grow(
        &mut self,
        count: usize,
        items: impl Iterator<Item = (Hash, u32)>,
    ) -> Result<usize, AllocError> {
        self.empty_with_room_for_more_than(count)?;
        items.for_each(|(hash, index)| self.insert(hash, index));
        Ok(self.size / 2)
    }

    fn empty_with_room_for_more_than(&mut self, count: usize) -> Result<(), AllocError> {
        let growth = if count < 1 << 15 { 8 } else { 4 };
        let size = match self.size {
            0 if count < Self::FIRST_SIZE / 2 => Self::FIRST_SIZE,
            _ => Self::USUAL_SIZE.max((count + 1).next_power_of_two() / 2 * growth),
        };
        if size > self.slots.len() {
            self.slots = bun_core::vec::try_zeroed(size)?;
            self.generation = 0;
        }
        self.size = size;
        self.start_generation();
        self.touched = self.touched.max(size);
        Ok(())
    }

    #[inline]
    fn start_generation(&mut self) {
        self.count = 0;
        self.generation = self.generation.checked_add(1).unwrap_or_else(|| {
            self.slots[..self.touched].fill(0);
            self.touched = self.size;
            1
        });
    }

    #[inline]
    pub(super) fn clear(&mut self) {
        if self.count != 0 {
            // The next use is likely to be like this one.
            if self.count * 16 < self.size {
                self.size = self.size.min(Self::USUAL_SIZE);
            }
            self.start_generation();
        }
    }
}

/// Numbers addresses in the order in which they come.
#[derive(Default)]
pub(super) struct Addresses {
    table: IndexTable,
    list: Vec<usize>,
}

impl Addresses {
    #[inline]
    pub(super) fn len(&self) -> usize {
        self.list.len()
    }

    #[inline]
    pub(super) fn find(&self, address: usize) -> Option<u32> {
        self.table.find(Hash::of_number(address as u64), |index| {
            self.list[index as usize] == address
        })
    }

    /// `None` if `address` is new. It has the next number then.
    pub(super) fn find_or_push(&mut self, address: usize) -> Option<u32> {
        if self.table.is_full() {
            let hashes = self.list.iter().map(|&it| Hash::of_number(it as u64));
            self.table.grow(self.list.len(), hashes.zip(0..));
        }
        let (hash, next) = (Hash::of_number(address as u64), self.list.len() as u32);
        let is_it = |index| self.list[index as usize] == address;
        let found = self.table.find_or_insert(hash, next, is_it);
        if found.is_none() {
            self.list.push(address);
        }
        found
    }

    #[inline]
    pub(super) fn clear(&mut self) {
        self.table.clear();
        self.list.clear();
    }
}

/// A bit for every 16 bytes of the address space, which no two cells share.
#[derive(Default)]
struct Marks {
    blocks: Addresses,
    bits: Vec<[u64; 16]>,
    /// One more than the block, and its number.
    recent: [(usize, u32); 16],
}

impl Marks {
    #[inline]
    fn word_and_bit(&mut self, address: usize) -> (&mut u64, u64) {
        let block = address >> 14;
        let number = match self.recent[block % 16] {
            (known, number) if known == block + 1 => number,
            _ => self.number_of(block),
        };
        let word = &mut self.bits[number as usize][(address >> 10) % 16];
        (word, 1 << ((address >> 4) % 64))
    }

    fn is_set(&mut self, address: usize) -> bool {
        let (word, bit) = self.word_and_bit(address);
        *word & bit != 0
    }

    /// False if it has been set before.
    #[inline]
    fn set(&mut self, address: usize) -> bool {
        let (word, bit) = self.word_and_bit(address);
        let is_new = *word & bit == 0;
        *word |= bit;
        is_new
    }

    #[inline(never)]
    fn number_of(&mut self, block: usize) -> u32 {
        let number = self.blocks.find_or_push(block).unwrap_or_else(|| {
            self.bits.push([0; 16]);
            self.bits.len() as u32 - 1
        });
        self.recent[block % 16] = (block + 1, number);
        number
    }

    fn clear(&mut self) {
        self.blocks.clear();
        self.bits.clear();
        self.recent = Default::default();
    }
}

type Objects<'w, 'a> = MarkedList<'w, JsLocal<'a, JSObject>>;

/// Finds the index of an object in a list, to which only this adds objects.
#[derive(Default)]
pub(super) struct Identities {
    search: Search,
    marks: Marks,
    table: IndexTable,
}

#[derive(Default, Clone, Copy, PartialEq, Eq)]
enum Search {
    #[default]
    OneByOne,
    /// Enough as long as no object comes twice.
    Marks,
    Table,
}

impl Identities {
    const FEW: usize = 8;

    /// `None` if `object` is new. It is the last in `list` then.
    #[inline]
    pub(super) fn find_or_push<'a>(
        &mut self,
        list: Objects<'_, 'a>,
        object: JsLocal<'a, JSObject>,
    ) -> Option<u32> {
        let found = match self.search {
            Search::Marks if self.marks.set(object.address()) => None,
            Search::OneByOne if list.len() < Self::FEW => {
                list.position(object.address()).map(|it| it as u32)
            }
            _ => self.find_or_insert(list, object.address(), list.len() as u32),
        };
        if found.is_none() {
            list.push(object);
        }
        found
    }

    #[inline(never)]
    fn find_or_insert(&mut self, list: Objects<'_, '_>, address: usize, index: u32) -> Option<u32> {
        if self.search == Search::OneByOne {
            self.search = Search::Marks;
            for (object, _) in Self::each_in(list) {
                self.marks.set(object.address());
            }
            if self.marks.set(address) {
                return None;
            }
        }
        if self.search == Search::Marks || self.table.is_full() {
            self.grow_table(list);
        }
        let is_it = |index| Self::is_at(list, index, address);
        self.table
            .find_or_insert(Hash::of_number(address as u64), index, is_it)
    }

    #[inline]
    fn is_at(list: Objects<'_, '_>, index: u32, address: usize) -> bool {
        (list.get(index as usize)).is_some_and(|it| it.address() == address)
    }

    #[cold]
    fn grow_table(&mut self, list: Objects<'_, '_>) {
        self.search = Search::Table;
        let hashes =
            Self::each_in(list).map(|(it, index)| (Hash::of_number(it.address() as u64), index));
        self.table.grow(list.len(), hashes);
    }

    fn each_in<'a>(list: Objects<'_, 'a>) -> impl Iterator<Item = (JsLocal<'a, JSObject>, u32)> {
        (0..list.len() as u32).filter_map(move |index| Some((list.get(index as usize)?, index)))
    }

    pub(super) fn find(&mut self, list: Objects<'_, '_>, address: usize) -> Option<u32> {
        match self.search {
            Search::OneByOne => return list.position(address).map(|it| it as u32),
            Search::Marks if !self.marks.is_set(address) => return None,
            Search::Marks => self.grow_table(list),
            Search::Table => {}
        }
        let is_it = |index| Self::is_at(list, index, address);
        self.table.find(Hash::of_number(address as u64), is_it)
    }

    /// Puts an object that is new in a slot that has been left empty.
    pub(super) fn fill<'a>(
        &mut self,
        list: Objects<'_, 'a>,
        index: u32,
        object: JsLocal<'a, JSObject>,
    ) {
        match self.search {
            Search::OneByOne => {}
            Search::Marks => _ = self.marks.set(object.address()),
            Search::Table => _ = self.find_or_insert(list, object.address(), index),
        }
        list.set(index as usize, object);
    }

    #[inline]
    pub(super) fn clear(&mut self) {
        if core::mem::take(&mut self.search) != Search::OneByOne {
            self.marks.clear();
            self.table.clear();
        }
    }
}

/// Remembers a number for most of the addresses that it is told of, until it [`is_worn_out`](Self::is_worn_out).
#[derive(Default)]
pub(super) struct RecentAddresses {
    slots: Vec<Recent>,
    /// How many of them are in use: a power of two.
    size: usize,
    generation: u32,
    count: usize,
}

#[derive(Default, Clone, Copy)]
pub(super) struct Recent {
    address: usize,
    generation: u32,
    pub(super) number: u32,
}

impl RecentAddresses {
    const FIRST_SIZE: usize = 16;
    const USUAL_SIZE: usize = 256;
    const MAX_SIZE: usize = 1 << 16;

    /// `Err` has the place for the number of `address`.
    #[inline]
    pub(super) fn find_or_insert(&mut self, address: usize) -> Result<u32, &mut u32> {
        if self.count == self.size {
            self.grow();
        }
        let slot = &mut self.slots[(address >> 4) & (self.size - 1)];
        if slot.address == address && slot.generation == self.generation {
            return Ok(slot.number);
        }
        (slot.address, slot.generation) = (address, self.generation);
        self.count += 1;
        Err(&mut slot.number)
    }

    #[cold]
    fn grow(&mut self) {
        if self.is_worn_out() {
            return;
        }
        self.size = Self::FIRST_SIZE.max(self.size * 4);
        if self.size > self.slots.len() {
            self.slots = vec![Recent::default(); self.size];
        }
        self.start_generation();
        self.count = 0;
    }

    #[inline]
    pub(super) fn is_worn_out(&self) -> bool {
        self.count >= Self::MAX_SIZE
    }

    #[inline]
    fn start_generation(&mut self) {
        self.generation = self.generation.checked_add(1).unwrap_or_else(|| {
            self.slots.fill(Recent::default());
            1
        });
    }

    #[inline]
    pub(super) fn clear(&mut self) {
        if self.count != 0 {
            self.size = self.size.min(Self::USUAL_SIZE);
            self.count = 0;
            self.start_generation();
        }
    }
}
