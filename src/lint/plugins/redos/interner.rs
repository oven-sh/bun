//! Numbers values in the order in which they first appear. The values are stored once: the tables only have numbers.

use hashbrown::HashTable;
use rustc_hash::{FxBuildHasher, FxHasher};
use std::hash::{BuildHasher, Hash, Hasher};

const ENOUGH_FOR_MOST: usize = 28;

pub(super) struct Interner<T> {
    pub(super) items: Vec<T>,
    numbers: HashTable<u32>,
}

impl<T: Eq + Hash> Interner<T> {
    pub(super) fn new() -> Self {
        Self::with_capacity(ENOUGH_FOR_MOST)
    }

    pub(super) fn with_capacity(capacity: usize) -> Self {
        Interner {
            items: Vec::with_capacity(capacity),
            numbers: HashTable::with_capacity(capacity),
        }
    }

    #[inline]
    pub(super) fn intern(&mut self, item: T) -> u32 {
        let hash = FxBuildHasher.hash_one(&item);
        if let Some(&number) = self
            .numbers
            .find(hash, |it| self.items[*it as usize] == item)
        {
            return number;
        }
        let number = self.items.len() as u32;
        self.numbers.insert_unique(hash, number, |it| {
            FxBuildHasher.hash_one(&self.items[*it as usize])
        });
        self.items.push(item);
        number
    }

    pub(super) fn clear(&mut self) {
        self.items.clear();
        self.numbers.clear();
    }
}

/// An [`Interner`] of slices that all have the same length.
pub(super) struct Rows {
    words: Vec<u64>,
    width: usize,
    numbers: HashTable<u32>,
}

fn hash_row(row: &[u64]) -> u64 {
    let mut hasher = FxHasher::default();
    for &word in row {
        // Fx only multiplies, so rows that differ in their high bits would collide.
        hasher.write_u64(word ^ (word >> 32));
    }
    hasher.finish()
}

impl Rows {
    pub(super) fn new(width: usize) -> Rows {
        Rows {
            words: Vec::with_capacity(ENOUGH_FOR_MOST),
            width,
            numbers: HashTable::with_capacity(ENOUGH_FOR_MOST),
        }
    }

    pub(super) fn len(&self) -> u32 {
        self.numbers.len() as u32
    }

    pub(super) fn get(&self, number: u32) -> &[u64] {
        &self.words[number as usize * self.width..][..self.width]
    }

    #[inline]
    pub(super) fn intern(&mut self, row: &[u64]) -> u32 {
        let (hash, number) = (hash_row(row), self.len());
        let get = |it: &u32| &self.words[*it as usize * self.width..][..self.width];
        if let Some(&known) = self
            .numbers
            .find(hash, |it| get(it).iter().zip(row).all(|(a, b)| a == b))
        {
            return known;
        }
        self.numbers
            .insert_unique(hash, number, |it| hash_row(get(it)));
        self.words.extend_from_slice(row);
        number
    }

    pub(super) fn clear(&mut self) {
        self.words.clear();
        self.numbers.clear();
    }
}
