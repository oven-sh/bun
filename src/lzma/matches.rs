//! Finds earlier occurrences of the bytes to encode.

use crate::filter::MIN_DICTIONARY_LEN;
use crate::model::MAX_MATCH_LEN;
use crate::parser::MAX_LOOKAHEAD;
use crate::{Error, Filter, Result, grow, require};

const PAIRS: usize = 1 << 10;
const TRIPLES: usize = 1 << 16;
const KEPT_AFTER: usize = MAX_LOOKAHEAD + 1 + MAX_MATCH_LEN as usize;
const WORD_LEN: usize = 8;

static SCRAMBLED: [u32; 256] = {
    let mut table = [0; 256];
    let mut i = 0;
    while i < 256 * 8 {
        let crc = if i % 8 == 0 {
            i as u32 / 8
        } else {
            table[i / 8]
        };
        table[i / 8] = (crc >> 1) ^ ((crc & 1) * 0xedb8_8320);
        i += 1;
    }
    table
};

#[derive(Clone, Copy, Default)]
pub(crate) struct Match {
    pub(crate) len: u32,
    /// The number of bytes between the beginnings.
    pub(crate) distance: u32,
}

pub(crate) struct Window {
    pub(crate) bytes: Vec<u8>,
    /// The next byte to index.
    pub(crate) position: usize,
    /// How many bytes are indexed but not encoded.
    pub(crate) ahead: usize,
    end: usize,
    pub(crate) is_complete: bool,
    kept_before: usize,
    pub(crate) nice_len: u32,
    kind: u32,
    depth: u32,
    /// What the tables add to a position.
    offset: u32,
    heads: Vec<u32>,
    hash_mask: u32,
    links: Vec<u32>,
    cyclic_position: u32,
    cyclic_len: u32,
    /// Those of the byte before `position`, the longest last.
    pub(crate) matches: Vec<Match>,
    pub(crate) longest: u32,
}

impl Window {
    pub(crate) fn new(filter: &Filter) -> Result<Self> {
        let (len, kind) = (filter.dictionary_len, filter.match_finder);
        let is_valid =
            (MIN_DICTIONARY_LEN..=3 << 29).contains(&len) && matches!(kind, 3 | 4 | 0x12..=0x14);
        require(is_valid, Error::Options)?;
        let hash_mask = match (kind % 16, (len.next_power_of_two() / 2 - 1) | 0xffff) {
            (2, _) => 0xffff,
            (_, mask @ ..0x100_0000) => mask,
            (3, _) => 0xff_ffff,
            (_, mask) => mask / 2,
        };
        let nice_len = filter.nice_len.max(kind % 16);
        Ok(Self {
            bytes: Vec::new(),
            position: 0,
            ahead: 0,
            end: 0,
            is_complete: false,
            kept_before: (len as usize + MAX_LOOKAHEAD).max(1 << 16),
            nice_len,
            kind,
            depth: match filter.depth {
                0 if kind > 16 => 16 + nice_len / 2,
                0 => 4 + nice_len / 4,
                depth => depth,
            },
            offset: len + 1,
            heads: bun_core::vec::try_zeroed(PAIRS + TRIPLES + hash_mask as usize + 1)
                .map_err(|_| Error::Memory)?,
            hash_mask,
            links: Vec::new(),
            cyclic_position: 0,
            cyclic_len: len + 1,
            matches: Vec::with_capacity(MAX_MATCH_LEN as usize),
            longest: 0,
        })
    }

    /// For at least one and at most `wanted` more bytes.
    pub(crate) fn room(&mut self, wanted: usize) -> Result<&mut [u8]> {
        let capacity = self.kept_before / 2 * 3 + (1 << 19) + KEPT_AFTER;
        if self.position + KEPT_AFTER >= capacity {
            let dropped = self.position - self.kept_before;
            self.bytes.copy_within(dropped..self.end, 0);
            (self.position, self.end) = (self.kept_before, self.end - dropped);
            self.offset = self.offset.wrapping_add(dropped as u32);
        }
        let end = capacity.min(self.end.saturating_add(wanted));
        grow(
            &mut self.links,
            end.min(self.cyclic_len as usize) << (self.kind / 16),
        )?;
        grow(&mut self.bytes, end + WORD_LEN)?;
        Ok(&mut self.bytes[self.end..end])
    }

    pub(crate) fn did_fill(&mut self, count: usize, is_complete: bool) {
        (self.end, self.is_complete) = (self.end + count, is_complete);
    }

    /// Whether what is here suffices to make the choices that all of the input leads to.
    #[inline]
    pub(crate) fn can_encode(&self) -> bool {
        self.position + KEPT_AFTER < self.end
            || (self.is_complete && self.position - self.ahead < self.end)
    }

    /// From the byte before `position` on.
    #[inline]
    pub(crate) fn available(&self) -> u32 {
        (self.end - self.position + 1) as u32
    }

    #[inline]
    pub(crate) fn earlier(&self, at: usize, distance: u32) -> u8 {
        self.bytes[at - distance as usize - 1]
    }

    /// The length of a match that is known to have `len` bytes.
    #[inline]
    pub(crate) fn extend(&self, at: usize, distance: u32, mut len: u32, limit: u32) -> u32 {
        let words = |at: usize| {
            self.bytes[at..]
                .as_chunks()
                .0
                .iter()
                .map(|&word| u64::from_le_bytes(word))
        };
        for (here, there) in
            words(at + len as usize).zip(words(at + len as usize - distance as usize - 1))
        {
            if here != there || len >= limit {
                return limit.min(len + (here ^ there).trailing_zeros() / 8);
            }
            len += WORD_LEN as u32;
        }
        limit
    }

    #[inline(always)]
    fn link_of(&self, delta: u32) -> usize {
        let index = self.cyclic_position.wrapping_sub(delta);
        index.min(index.wrapping_add(self.cyclic_len)) as usize
    }

    #[inline(always)]
    fn search_chain(&mut self, here: u32, mut candidate: u32, mut best: u32, limit: u32) {
        let at = self.position;
        self.links[self.cyclic_position as usize] = candidate;
        for _ in 0..self.depth {
            let delta = here - candidate;
            if delta >= self.cyclic_len || best == limit {
                break;
            }
            candidate = self.links[self.link_of(delta)];
            if self.earlier(at + best as usize, delta - 1) == self.bytes[at + best as usize] {
                let len = self.extend(at, delta - 1, 0, limit);
                if len > best {
                    best = len;
                    self.matches.push(Match {
                        len,
                        distance: delta - 1,
                    });
                }
            }
        }
    }

    #[inline(always)]
    fn search_tree(&mut self, here: u32, mut candidate: u32, mut best: u32, limit: u32) {
        let at = self.position;
        let (mut smaller, mut smaller_len) = (self.cyclic_position as usize * 2, 0);
        let (mut larger, mut larger_len) = (smaller + 1, 0);
        for _ in 0..self.depth {
            let delta = here - candidate;
            if delta >= self.cyclic_len {
                break;
            }
            let children = self.link_of(delta) * 2;
            let len = self.extend(at, delta - 1, u32::min(smaller_len, larger_len), limit);
            if len > best {
                best = len;
                self.matches.push(Match {
                    len,
                    distance: delta - 1,
                });
            }
            if len == limit {
                self.links[smaller] = self.links[children];
                self.links[larger] = self.links[children + 1];
                return;
            }
            if self.earlier(at + len as usize, delta - 1) < self.bytes[at + len as usize] {
                self.links[smaller] = candidate;
                (smaller, smaller_len) = (children + 1, len);
                candidate = self.links[smaller];
            } else {
                self.links[larger] = candidate;
                (larger, larger_len) = (children, len);
                candidate = self.links[larger];
            }
        }
        (self.links[smaller], self.links[larger]) = (0, 0);
    }

    #[cold]
    fn renumber(&mut self) {
        let decrease = u32::MAX - self.cyclic_len;
        for entry in self.heads.iter_mut().chain(&mut self.links) {
            *entry = entry.saturating_sub(decrease);
        }
        self.offset = self.offset.wrapping_sub(decrease);
    }

    #[inline(always)]
    fn index<const KIND: u32>(&mut self, finds: bool) {
        let (at, limit) = (self.position, self.nice_len.min(self.available() - 1));
        if limit >= KIND % 16
            && let Some(&[a, b, c, d]) = self.bytes[at..].first_chunk()
        {
            let here = self.offset.wrapping_add(at as u32);
            let pair = SCRAMBLED[usize::from(a)] ^ u32::from(b);
            let triple = pair ^ (u32::from(c) << 8);
            let hash = match KIND % 16 {
                2 => u16::from_le_bytes([a, b]).into(),
                3 => triple,
                _ => triple ^ (SCRAMBLED[usize::from(d)] << 5),
            };
            let short_hashes = [pair as usize % PAIRS, PAIRS + triple as usize % TRIPLES];
            for (len, head) in (2..KIND % 16).zip(short_hashes) {
                let distance = here - core::mem::replace(&mut self.heads[head], here) - 1;
                if finds
                    && distance + 1 < self.cyclic_len
                    && self.earlier(at, distance) == a
                    && self.matches.last().is_none_or(|it| it.distance != distance)
                {
                    self.matches.push(Match { len, distance });
                }
            }
            let mut best = if finds { KIND % 16 - 1 } else { limit };
            if finds && let Some(Match { len, distance }) = self.matches.pop() {
                let len = self.extend(at, distance, len, limit);
                self.matches.push(Match { len, distance });
                best = best.max(len);
            }
            let head = &mut self.heads[PAIRS + TRIPLES + (hash & self.hash_mask) as usize];
            let candidate = core::mem::replace(head, here);
            match KIND / 16 {
                0 => self.search_chain(here, candidate, best, limit),
                _ => self.search_tree(here, candidate, best, limit),
            }
            self.cyclic_position += 1;
            self.cyclic_position *= u32::from(self.cyclic_position < self.cyclic_len);
            if here == u32::MAX - 1 {
                self.renumber();
            }
        }
        self.position += 1;
        self.ahead += 1;
    }

    #[inline(always)]
    fn advance(&mut self, count: u32, finds: bool) {
        match self.kind {
            3 => (0..count).for_each(|_| self.index::<3>(finds)),
            4 => (0..count).for_each(|_| self.index::<4>(finds)),
            0x12 => (0..count).for_each(|_| self.index::<0x12>(finds)),
            0x13 => (0..count).for_each(|_| self.index::<0x13>(finds)),
            _ => (0..count).for_each(|_| self.index::<0x14>(finds)),
        }
    }

    pub(crate) fn skip(&mut self, count: u32) {
        self.advance(count, false);
    }

    pub(crate) fn find(&mut self) {
        self.matches.clear();
        self.advance(1, true);
        self.longest = match self.matches.last() {
            Some(&Match { len, distance }) if len == self.nice_len => self.extend(
                self.position - 1,
                distance,
                len,
                self.available().min(MAX_MATCH_LEN),
            ),
            last => last.map_or(0, |it| it.len),
        };
    }
}
