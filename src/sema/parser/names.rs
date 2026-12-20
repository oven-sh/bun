//! Maps a name's spelling to its atom and token kind in one probe.
//!
//! A file repeats the same few hundred names. The tables store the spelling inline, so a hit touches one cache line and
//! compares integers.
//!
//! The atoms either belong to an interner that many files share, or are the file's own.
//! - Shared: the tables are caches that persist from file to file. A miss falls back to the interner.
//! - Own: the tables are the interner. Atoms with fixed numbers (`atom::known`) keep them, and every other text gets
//!   the next number at its first occurrence. No memory is shared with another thread, little of it is touched, and
//!   the numbers are dense. Readers of the HIR resolve atoms through [`FileAtoms`].

use crate::token::{KEYWORDS, T, keyword};
use bun_sema::atom::{Atom, FIRST_ATOM_NOT_IN_FILE, Intern, KNOWN_TEXTS, OwnTexts, word};
use bun_sema::hir::mention_bit_of;
use bun_threading::Guarded;
use std::sync::OnceLock;

/// A text of at most 15 bytes, padded with zeros. It doesn't end with a zero byte, so the padded bytes determine the
/// length. An entry whose bytes are all zero is free.
#[derive(Copy, Clone)]
struct Short {
    words: [u64; 2],
    atom: u32,
    kind: T,
}

/// A text of 16 to 32 bytes. An entry with length 0 is free.
#[derive(Copy, Clone)]
struct Long {
    /// The first and the last 16 bytes, which may overlap.
    words: [u64; 4],
    atom: u32,
    len: u8,
}

impl Long {
    /// Compares word by word. `==` on the arrays would compare them in memory instead of in registers.
    #[inline(always)]
    fn is(&self, words: [u64; 4], len: usize) -> bool {
        let [a, b, c, d] = self.words;
        (a ^ words[0]) | (b ^ words[1]) | (c ^ words[2]) | (d ^ words[3]) == 0
            && usize::from(self.len) == len
    }
}

const MENTIONED_WORDS: usize = bun_sema::hir::MENTIONED_BITS / 64;
const SHORT_BITS: u32 = 14;
const LONG_BITS: u32 = 12;
const KNOWN_BITS: u32 = 10;
const KNOWN_LONG_BITS: u32 = 6;
/// The number of consecutive slots a text can be in, starting at its first slot.
const WINDOW: usize = 8;
/// In `Names::spans`: the text is in `Names::cooked`, not in the source.
const COOKED: u32 = OwnTexts::NOT_IN_SOURCE;
/// The `Names::spans` entries of `KNOWN_TEXTS`, which are concatenated at the start of `Names::cooked`, and their total
/// length.
const KNOWN_SPANS: ([(u32, u32); KNOWN_TEXTS.len()], usize) = {
    let mut spans = [(0, 0); KNOWN_TEXTS.len()];
    let (mut at, mut bytes) = (0, 0);
    while at < spans.len() {
        spans[at] = (bytes as u32 | COOKED, KNOWN_TEXTS[at].len() as u32);
        bytes += KNOWN_TEXTS[at].len();
        at += 1;
    }
    (spans, bytes)
};

// A search in `Known::long` only ends at a free entry, so the table must never fill up.
const _: () = {
    let (mut at, mut long) = (0, 0);
    while at < KNOWN_TEXTS.len() {
        if matches!(KNOWN_TEXTS[at].len(), 16..=32) {
            long += 1;
        }
        at += 1;
    }
    assert!(long * 2 <= 1 << KNOWN_LONG_BITS);
};

/// Where the atoms of names are valid.
#[derive(Clone, Copy, PartialEq, Eq)]
enum AtomScope {
    /// Interned: the same in every file.
    Shared,
    /// Numbered for this file alone.
    File,
}

/// One thread's tables.
pub(crate) struct Names {
    /// As long as the text calls for, so a thread that parses little touches little memory.
    short: Vec<Short>,
    long: Vec<Long>,
    /// The file's own atoms for all other texts, and for texts that found no free slot in the tables above.
    other: Table,
    /// The lengths of `short` and `long`, which are powers of two, less one.
    short_mask: usize,
    long_mask: usize,
    /// The greatest length that `short` has had.
    most_slots: usize,
    /// How much text has been parsed with the shared interner `of`.
    shared_len: usize,
    /// `Intern::number` of the interner the atoms belong to.
    of: u64,
    scope: AtomScope,
    /// For a file with its own atoms: where each atom's text starts and its length, indexed by atom.
    spans: Vec<(u32, u32)>,
    /// `KNOWN_TEXTS`, followed by the texts that don't appear verbatim in the source.
    cooked: Vec<u8>,
    /// The file's `hir::FileIn::mentioned`, if it has its own atoms.
    mentioned: [u64; MENTIONED_WORDS],
    /// Which of `KNOWN_TEXTS` occur in the file, if it has its own atoms.
    known_in_file: [u64; KNOWN_TEXTS.len().div_ceil(64)],
    known: &'static Known,
    late: Late,
}

struct Known {
    /// The keywords and the short `KNOWN_TEXTS`. Each entry has the padded bytes, the atom if its number is fixed, and
    /// the token kind. An entry whose bytes are all zero is free.
    short: Box<[([u64; 2], u32, T); 1 << KNOWN_BITS]>,
    /// The ones of 16 to 32 bytes.
    long: Box<[Long; 1 << KNOWN_LONG_BITS]>,
    /// The rest.
    others: Vec<(&'static [u8], u32)>,
}

// These are all zero bytes, so filling a table with them is fast.
const NO_SHORT: Short = Short {
    words: [0; 2],
    atom: 0,
    kind: T::Eof,
};
const NO_LONG: Long = Long {
    words: [0; 4],
    atom: 0,
    len: 0,
};

fn boxed<E: Copy, const N: usize>(entry: E) -> Box<[E; N]> {
    match vec![entry; N].into_boxed_slice().try_into() {
        Ok(array) => array,
        Err(_) => unreachable!(),
    }
}

impl Known {
    fn new() -> Known {
        let mut known = boxed(([0; 2], u32::MAX, T::Identifier));
        let mut known_long = boxed(NO_LONG);
        let mut known_others = Vec::new();
        // Without `Atom::NONE`, which no text names.
        let with_numbers = KNOWN_TEXTS
            .iter()
            .zip(0..Atom::NONE.0)
            .map(|(&text, atom)| (text, atom));
        let keywords = KEYWORDS.iter().map(|&(text, _)| (text, u32::MAX));
        for (text, atom) in with_numbers.chain(keywords) {
            if let (16..=32, Some(words)) = (text.len(), long_words(text)) {
                let mut at = long_slot(words) >> (LONG_BITS - KNOWN_LONG_BITS);
                while known_long[at].len != 0 {
                    at = (at + 1) % known_long.len();
                }
                known_long[at] = Long {
                    words,
                    atom,
                    len: text.len() as u8,
                };
                continue;
            }
            if !is_short(text) {
                known_others.push((text, atom));
                continue;
            }
            let words = padded(text);
            let mut at = known_slot(words);
            while known[at].0 != [0; 2] && known[at].0 != words {
                at = (at + 1) % known.len();
            }
            // A keyword with a fixed number is already in the table.
            if known[at].0 != words {
                known[at] = (words, atom, keyword(text));
            }
        }
        Known {
            short: known,
            long: known_long,
            others: known_others,
        }
    }
}

impl Default for Names {
    fn default() -> Self {
        static KNOWN: OnceLock<Known> = OnceLock::new();
        Names {
            short: Vec::with_capacity(1 << SHORT_BITS),
            long: Vec::with_capacity(1 << LONG_BITS),
            other: Table::default(),
            short_mask: 0,
            long_mask: 0,
            most_slots: 0,
            shared_len: 0,
            of: 0,
            scope: AtomScope::Shared,
            spans: KNOWN_SPANS.0.to_vec(),
            cooked: KNOWN_TEXTS.concat(),
            mentioned: [0; MENTIONED_WORDS],
            known_in_file: Default::default(),
            known: KNOWN.get_or_init(Known::new),
            late: Late::default(),
        }
    }
}

const MULTIPLIER: u64 = 0x9E37_79B9_7F4A_7C15;

/// Masks for the leading bytes of two little-endian words, indexed by the number of bytes.
const LEADING: [[u64; 2]; 16] = {
    let mut masks = [[0; 2]; 16];
    let mut len = 0;
    while len < 8 {
        masks[len] = [(1u64 << (len * 8)) - 1, 0];
        masks[len + 8] = [u64::MAX, (1u64 << (len * 8)) - 1];
        len += 1;
    }
    masks
};

/// Returns the first `len` bytes of `chunk`, padded with zeros. `len` is less than 16.
#[inline(always)]
pub(crate) fn short_words(chunk: &[u8; 16], len: u32) -> [u64; 2] {
    let (low, high) = chunk.split_at(8);
    let low = u64::from_le_bytes(low.try_into().unwrap_or_default());
    let high = u64::from_le_bytes(high.try_into().unwrap_or_default());
    let masks = LEADING[(len & 15) as usize];
    [low & masks[0], high & masks[1]]
}

#[inline(always)]
fn short_hash(words: [u64; 2]) -> u64 {
    (words[0] ^ words[1].rotate_left(29)).wrapping_mul(MULTIPLIER)
}

#[inline(always)]
fn short_slot(words: [u64; 2]) -> usize {
    const { assert!(1 << SHORT_BITS == bun_sema::hir::MENTIONED_BITS) };
    mention_bit_of(words, 0) as usize
}

#[inline(always)]
fn known_slot(words: [u64; 2]) -> usize {
    (short_hash(words) >> (64 - KNOWN_BITS)) as usize
}

/// True if `text` fits in a `Short`.
#[inline]
fn is_short(text: &[u8]) -> bool {
    matches!(text.len(), 1..=15) && text.last() != Some(&0)
}

/// Pads `text`, which must be short, with zeros.
#[inline]
fn padded(text: &[u8]) -> [u64; 2] {
    [word(text, 0), word(text, 8)]
}

/// Returns the first and last 16 bytes of `text`, or `None` if it has fewer than 16.
#[inline(always)]
fn long_words(text: &[u8]) -> Option<[u64; 4]> {
    let (first, last) = (text.first_chunk::<16>()?, text.last_chunk::<16>()?);
    let word = |bytes: &[u8]| u64::from_le_bytes(bytes.try_into().unwrap_or_default());
    Some([
        word(&first[..8]),
        word(&first[8..]),
        word(&last[..8]),
        word(&last[8..]),
    ])
}

#[inline(always)]
fn long_slot(words: [u64; 4]) -> usize {
    let mixed = (words[0] ^ words[1].rotate_left(29)).wrapping_mul(MULTIPLIER)
        ^ (words[2] ^ words[3].rotate_left(29));
    (mixed.wrapping_mul(MULTIPLIER) >> (64 - LONG_BITS)) as usize
}

fn hash_of(text: &[u8]) -> u32 {
    let (whole, rest) = text.as_chunks::<8>();
    let mut hash = text.len() as u64;
    for bytes in whole {
        hash = (hash.rotate_left(5) ^ u64::from_le_bytes(*bytes)).wrapping_mul(MULTIPLIER);
    }
    hash = (hash.rotate_left(5) ^ word(rest, 0)).wrapping_mul(MULTIPLIER);
    (hash >> 32) as u32
}

/// A text, plus the source of the file being parsed.
#[derive(Copy, Clone)]
pub(crate) struct Text<'a> {
    source: &'a [u8],
    /// Where the text starts in the source, if it appears there verbatim.
    start: Option<u32>,
    text: &'a [u8],
}

impl<'a> Text<'a> {
    #[inline(always)]
    pub(crate) fn from_source(source: &'a [u8], start: usize, end: usize) -> Self {
        Text {
            source,
            start: Some(start as u32),
            text: source.get(start..end).unwrap_or_default(),
        }
    }

    #[inline(always)]
    pub(crate) fn not_in_source(source: &'a [u8], text: &'a [u8]) -> Self {
        Text {
            source,
            start: None,
            text,
        }
    }
}

impl Names {
    /// Call before parsing a file of `len` bytes whose atoms come from `atoms`.
    pub(crate) fn use_interner(&mut self, atoms: &dyn Intern, len: usize) {
        if self.of != atoms.number() {
            self.short.clear();
            self.long.clear();
            self.of = atoms.number();
            self.scope = AtomScope::Shared;
            self.shared_len = 0;
        }
        self.shared_len = self.shared_len.saturating_add(len);
        // An entry that a wider mask no longer finds is looked up in the interner again.
        // The more text has been parsed, the rarer a new name is.
        let at_first = (self.shared_len / 32).min(1 << 10);
        self.grow_to(at_first.max(self.shared_len / 256));
    }

    /// Adds free entries until `short` has about `slots`.
    fn grow_to(&mut self, slots: usize) {
        let slots = slots.clamp(1 << 8, 1 << SHORT_BITS).next_power_of_two();
        if slots > self.most_slots {
            let new = self.most_slots - self.short.len()..slots - self.short.len();
            bun_alloc::prefault(&mut self.short.spare_capacity_mut()[new]);
            self.most_slots = slots;
        }
        self.short.resize(slots, NO_SHORT);
        self.long.resize(slots >> (SHORT_BITS - LONG_BITS), NO_LONG);
        self.short_mask = self.short.len() - 1;
        self.long_mask = self.long.len() - 1;
    }

    /// Call before parsing a file of `len` bytes that has its own atoms.
    pub(crate) fn begin_own(&mut self, len: usize) {
        self.short.clear();
        self.long.clear();
        // One slot in `short` for every 8 bytes of text.
        self.grow_to(len / 8);
        self.of = bun_sema::atom::next_interner_number();
        self.scope = AtomScope::File;
        self.spans.clear();
        self.spans.extend_from_slice(&KNOWN_SPANS.0);
        self.cooked.truncate(KNOWN_SPANS.1);
        self.other.clear();
        self.mentioned = [0; MENTIONED_WORDS];
        self.known_in_file = Default::default();
    }

    #[inline(always)]
    pub(crate) fn is_own(&self) -> bool {
        self.scope == AtomScope::File
    }

    /// `hir::FileIn::mentioned`
    pub(crate) fn mentioned(&self) -> &[u64] {
        match self.scope {
            AtomScope::File => &self.mentioned,
            AtomScope::Shared => &[],
        }
    }

    /// Creates the atom of a text that isn't in any table yet. `bit` is its `hir::mention_bit`. `known` is its number,
    /// if that's fixed.
    #[inline]
    fn new_atom(
        &mut self,
        text: Text<'_>,
        bit: usize,
        known: Option<u32>,
        atoms: &dyn Intern,
    ) -> Atom {
        match (self.scope, known, text.start) {
            (AtomScope::File, None, Some(start)) => {
                self.mention(text.text, bit);
                self.spans.push((start, text.text.len() as u32));
                Atom(self.spans.len() as u32 - 1)
            }
            _ => self.new_atom_slow(text, bit, known, atoms),
        }
    }

    #[inline(never)]
    fn new_atom_slow(
        &mut self,
        text: Text<'_>,
        bit: usize,
        known: Option<u32>,
        atoms: &dyn Intern,
    ) -> Atom {
        if self.scope == AtomScope::Shared {
            return atoms.intern_uncached(text.text);
        }
        self.mention(text.text, bit);
        if let Some(known) = known {
            self.known_in_file[known as usize / 64] |= 1 << (known % 64);
            if let (Some(start), Some(span)) = (text.start, self.spans.get_mut(known as usize)) {
                span.0 = start;
            }
            return Atom(known);
        }
        let start = text.start.unwrap_or_else(|| {
            let start = self.cooked.len() as u32;
            self.cooked.extend_from_slice(text.text);
            start | COOKED
        });
        self.spans.push((start, text.text.len() as u32));
        Atom(self.spans.len() as u32 - 1)
    }

    /// Records `text` in `mentioned`. `bit` is its `hir::mention_bit`.
    #[inline]
    fn mention(&mut self, text: &[u8], bit: usize) {
        self.mentioned[bit / 64 % MENTIONED_WORDS] |= 1 << (bit % 64);
        if let [b'u', b's', b'e', rest @ ..] = text
            && matches!(rest.first(), None | Some(b'A'..=b'Z' | b'0'..=b'9'))
        {
            const BIT: usize = bun_sema::hir::HOOK_MENTION_BIT as usize;
            self.mentioned[BIT / 64] |= 1 << (BIT % 64);
        }
    }

    /// Returns the number of `text` if it's fixed.
    fn known(&self, text: &[u8]) -> Option<u32> {
        if is_short(text) {
            return self.known_short(padded(text)).0;
        }
        if let (16..=32, Some(words)) = (text.len(), long_words(text)) {
            return self.known_long(words, long_slot(words), text.len());
        }
        self.known_other(text)
    }

    fn known_other(&self, text: &[u8]) -> Option<u32> {
        let found = self.known.others.iter().find(|it| it.0 == text);
        found.map(|it| it.1).filter(|&atom| atom != u32::MAX)
    }

    /// Returns the fixed number, if any, of the text with `len` bytes (16 to 32) and the words `words`. `home_slot` is
    /// their `long_slot`.
    #[inline]
    fn known_long(&self, words: [u64; 4], home_slot: usize, len: usize) -> Option<u32> {
        let mut at = home_slot >> (LONG_BITS - KNOWN_LONG_BITS);
        loop {
            let entry = &self.known.long[at];
            if entry.len == 0 {
                return None;
            }
            if entry.is(words, len) {
                return (entry.atom != u32::MAX).then_some(entry.atom);
            }
            at = (at + 1) % self.known.long.len();
        }
    }

    /// Returns the fixed number, if any, of the text with the padded bytes `words`, and its token kind.
    #[inline]
    fn known_short(&self, words: [u64; 2]) -> (Option<u32>, T) {
        let mut at = known_slot(words);
        loop {
            match self.known.short[at] {
                ([0, 0], ..) => return (None, T::Identifier),
                (known, atom, kind) if known == words => {
                    return ((atom != u32::MAX).then_some(atom), kind);
                }
                _ => at = (at + 1) % self.known.short.len(),
            }
        }
    }

    /// Returns the atom and token kind of the name with the padded bytes `words`, if it's in its first slot.
    #[inline(always)]
    pub(crate) fn find_short(&self, words: [u64; 2]) -> Option<(Atom, T)> {
        let entry = &self.short[short_slot(words) & self.short_mask];
        (entry.words == words).then_some((Atom(entry.atom), entry.kind))
    }

    /// The slow path of `find_short`, for the name of `len` bytes at `start` in `source`. Adds the name if it's new.
    #[inline]
    pub(crate) fn short_name_slow(
        &mut self,
        words: [u64; 2],
        source: &[u8],
        (start, len): (usize, u32),
        atoms: &dyn Intern,
    ) -> (Atom, T) {
        let bit = short_slot(words);
        let at = bit & self.short_mask;
        // Usually the name is new to the file and its slot is free.
        if self.scope == AtomScope::File
            && self.short[at].words == [0; 2]
            && let (None, kind) = self.known_short(words)
        {
            self.mention(&words[0].to_le_bytes()[..(len as usize).min(8)], bit);
            self.spans.push((start as u32, len));
            let atom = self.spans.len() as u32 - 1;
            self.short[at] = Short { words, atom, kind };
            return (Atom(atom), kind);
        }
        let text = Text::from_source(source, start, start + len as usize);
        self.short_slow(words, text, atoms)
    }

    /// The slow path of `find_short` for any short text. Adds the text if it's new.
    pub(crate) fn short_slow(
        &mut self,
        words: [u64; 2],
        text: Text<'_>,
        atoms: &dyn Intern,
    ) -> (Atom, T) {
        let bit = short_slot(words);
        let (first, mask) = (bit & self.short_mask, self.short_mask);
        let mut free = None;
        for at in (first..first + WINDOW).map(|at| at & mask) {
            let entry = &self.short[at];
            if entry.words == [0; 2] {
                free = Some(at);
                break;
            }
            if entry.words == words {
                return (Atom(entry.atom), entry.kind);
            }
        }
        let (known, kind) = self.known_short(words);
        let at = match free {
            Some(at) => at,
            None if self.scope == AtomScope::File => return (self.other(text, atoms), kind),
            None => first,
        };
        // `short_slot` is `hir::mention_bit_of`.
        let atom = self.new_atom(text, bit, known, atoms);
        self.short[at] = Short {
            words,
            atom: atom.0,
            kind,
        };
        (atom, kind)
    }

    /// Returns the atom of any text: a name of any length or a string's value.
    #[inline]
    pub(crate) fn atom(&mut self, text: Text<'_>, atoms: &dyn Intern) -> Atom {
        match text.text.len() {
            _ if is_short(text.text) => {
                let words = padded(text.text);
                match self.find_short(words) {
                    Some((atom, _)) => atom,
                    None => self.short_slow(words, text, atoms).0,
                }
            }
            16..=32 => self.long(text, atoms),
            _ => self.other(text, atoms),
        }
    }

    /// Returns the atom of a text of 16 to 32 bytes.
    #[inline]
    pub(crate) fn long(&mut self, text: Text<'_>, atoms: &dyn Intern) -> Atom {
        if let Some(words) = long_words(text.text) {
            let entry = &self.long[long_slot(words) & self.long_mask];
            if entry.is(words, text.text.len()) {
                return Atom(entry.atom);
            }
        }
        self.long_slow(text, atoms)
    }

    /// The slow path of `long`, for a text that isn't in its first slot.
    #[inline(never)]
    fn long_slow(&mut self, text: Text<'_>, atoms: &dyn Intern) -> Atom {
        let Some(words) = long_words(text.text) else {
            return self.other(text, atoms);
        };
        let home_slot = long_slot(words);
        let (first, mask) = (home_slot & self.long_mask, self.long_mask);
        let mut free = None;
        for at in (first..first + WINDOW).map(|at| at & mask) {
            let entry = &self.long[at];
            if entry.len == 0 {
                free = Some(at);
                break;
            }
            if entry.is(words, text.text.len()) {
                return Atom(entry.atom);
            }
        }
        let at = match free {
            Some(at) => at,
            None if self.scope == AtomScope::File => return self.other(text, atoms),
            None => first,
        };
        let bit = mention_bit_of([words[0], words[1]], text.text.len()) as usize;
        let known = self.known_long(words, home_slot, text.text.len());
        let atom = self.new_atom(text, bit, known, atoms);
        self.long[at] = Long {
            words,
            atom: atom.0,
            len: text.text.len() as u8,
        };
        atom
    }

    /// Returns the atom of a text that isn't stored in `short` or `long`.
    pub(crate) fn other(&mut self, text: Text<'_>, atoms: &dyn Intern) -> Atom {
        if self.scope == AtomScope::Shared {
            return atoms.intern(text.text);
        }
        let hash = hash_of(text.text);
        let found = (self.other).find(hash, |atom| {
            self.bytes(Atom(atom), text.source) == text.text
        });
        if let Some(atom) = found {
            return Atom(atom);
        }
        let bit = match long_words(text.text) {
            Some(words) => mention_bit_of([words[0], words[1]], text.text.len()),
            None => bun_sema::hir::mention_bit(text.text),
        };
        let atom = self.new_atom(text, bit as usize, self.known(text.text), atoms);
        self.other.insert(hash, atom.0);
        atom
    }

    /// Returns the text of `atom`, which belongs to the file whose text is `source`. That file has its own atoms.
    pub(crate) fn bytes<'a>(&'a self, atom: Atom, source: &'a [u8]) -> &'a [u8] {
        let Some(&(start, len)) = self.spans.get(atom.0 as usize) else {
            return match atom.0.checked_sub(FIRST_ATOM_NOT_IN_FILE) {
                Some(late) => self.late.bytes(late),
                None => b"",
            };
        };
        let (from, start) = match start & COOKED != 0 {
            true => (&self.cooked[..], (start & !COOKED) as usize),
            false => (source, start as usize),
        };
        from.get(start..start + len as usize).unwrap_or_default()
    }

    /// Returns the atom of `text` if it occurs in the file whose text is `source`, which has its own atoms. Otherwise
    /// returns `Err` with the text's number, if that's fixed.
    fn find(&self, text: &[u8], source: &[u8]) -> Result<Atom, Option<u32>> {
        let known = if is_short(text) {
            let words = padded(text);
            let known = self.known_short(words).0;
            if known.is_none() {
                let (first, mask) = (short_slot(words) & self.short_mask, self.short_mask);
                for at in (first..first + WINDOW).map(|at| at & mask) {
                    let entry = &self.short[at];
                    if entry.words == [0; 2] {
                        return Err(None);
                    }
                    if entry.words == words {
                        return Ok(Atom(entry.atom));
                    }
                }
            }
            known
        } else if let (16..=32, Some(words)) = (text.len(), long_words(text)) {
            let home_slot = long_slot(words);
            let known = self.known_long(words, home_slot, text.len());
            if known.is_none() {
                let (first, mask) = (home_slot & self.long_mask, self.long_mask);
                for at in (first..first + WINDOW).map(|at| at & mask) {
                    let entry = &self.long[at];
                    if entry.len == 0 {
                        return Err(None);
                    }
                    if entry.is(words, text.len()) {
                        return Ok(Atom(entry.atom));
                    }
                }
            }
            known
        } else {
            self.known_other(text)
        };
        if let Some(known) = known {
            let word = self.known_in_file[known as usize / 64];
            return match word >> (known % 64) & 1 != 0 {
                true => Ok(Atom(known)),
                false => Err(Some(known)),
            };
        }
        (self.other)
            .find(hash_of(text), |atom| self.bytes(Atom(atom), source) == text)
            .map(Atom)
            .ok_or(None)
    }

    /// Returns the atoms of the last parsed file, which has its own atoms and whose text is `source`.
    pub(crate) fn file_atoms<'a>(&'a self, source: &'a [u8]) -> FileAtoms<'a> {
        FileAtoms {
            names: self,
            source,
        }
    }
}

/// A growable table from a text's hash to a number. The texts themselves aren't stored in the table.
#[derive(Default)]
struct Table {
    /// The length is a power of two, or 0. At most half of the slots are taken.
    slots: Vec<Slot>,
    occupied: usize,
    /// A slot from another generation is free. Never 0 once there are slots.
    generation: u16,
}

#[derive(Copy, Clone, Default)]
struct Slot {
    hash: u32,
    number: u32,
    generation: u16,
}

impl Table {
    fn clear(&mut self) {
        self.occupied = 0;
        self.generation = match self.generation.checked_add(1) {
            Some(next) => next,
            None => {
                self.slots.fill(Slot::default());
                1
            }
        };
    }

    #[inline]
    fn find(&self, hash: u32, mut is_match: impl FnMut(u32) -> bool) -> Option<u32> {
        let mask = self.slots.len().checked_sub(1)?;
        let mut at = hash as usize & mask;
        loop {
            let slot = self.slots[at];
            if slot.generation != self.generation {
                return None;
            }
            if slot.hash == hash && is_match(slot.number) {
                return Some(slot.number);
            }
            at = (at + 1) & mask;
        }
    }

    /// Adds `number` for a text with the hash `hash`. The text must not be in the table yet.
    fn insert(&mut self, hash: u32, number: u32) {
        if self.generation == 0 {
            self.generation = 1;
        }
        if (self.occupied + 1) * 2 > self.slots.len() {
            let old = std::mem::take(&mut self.slots);
            self.slots = vec![Slot::default(); (old.len() * 2).max(256)];
            let generation = self.generation;
            for slot in old.iter().filter(|it| it.generation == generation) {
                self.put(*slot);
            }
        }
        self.occupied += 1;
        self.put(Slot {
            hash,
            number,
            generation: self.generation,
        });
    }

    fn put(&mut self, slot: Slot) {
        let mask = self.slots.len() - 1;
        let mut at = slot.hash as usize & mask;
        while self.slots[at].generation == self.generation {
            at = (at + 1) & mask;
        }
        self.slots[at] = slot;
    }
}

/// Texts that are looked up but don't occur in the current file, such as the names a lint rule searches for. They
/// persist from file to file, and new ones are added while others are being read.
#[derive(Default)]
struct Late {
    numbers: Guarded<Table>,
    texts: Chunk,
}

/// A list that can grow while its elements are borrowed. Each chunk has twice the capacity of the previous one, so
/// reaching an element only walks a few chunks.
struct Chunk {
    texts: Box<[OnceLock<Box<[u8]>>]>,
    next: OnceLock<Box<Chunk>>,
}

impl Chunk {
    fn with_capacity(room: usize) -> Self {
        Chunk {
            texts: (0..room).map(|_| OnceLock::new()).collect(),
            next: OnceLock::new(),
        }
    }
}

impl Default for Chunk {
    fn default() -> Self {
        Chunk::with_capacity(64)
    }
}

impl Late {
    fn text_cell(&self, number: u32) -> &OnceLock<Box<[u8]>> {
        let (mut chunk, mut number) = (&self.texts, number as usize);
        while number >= chunk.texts.len() {
            let room = chunk.texts.len();
            number -= room;
            chunk = chunk
                .next
                .get_or_init(|| Box::new(Chunk::with_capacity(room * 2)));
        }
        &chunk.texts[number]
    }

    fn bytes(&self, number: u32) -> &[u8] {
        let (mut chunk, mut number) = (&self.texts, number as usize);
        while number >= chunk.texts.len() {
            number -= chunk.texts.len();
            match chunk.next.get() {
                Some(next) => chunk = next,
                None => return b"",
            }
        }
        chunk.texts[number].get().map_or(b"", |text| text)
    }

    fn intern(&self, text: &[u8]) -> u32 {
        let hash = hash_of(text);
        let mut numbers = self.numbers.lock();
        if let Some(number) = numbers.find(hash, |number| self.bytes(number) == text) {
            return number;
        }
        let number = numbers.occupied as u32;
        let _ = self.text_cell(number).set(text.into());
        numbers.insert(hash, number);
        number
    }
}

/// The atoms of a file that has its own atoms. It behaves like an interner that has already seen the file's texts. Any
/// other text interned through it is numbered from `FIRST_ATOM_NOT_IN_FILE` up.
pub struct FileAtoms<'a> {
    names: &'a Names,
    source: &'a [u8],
}

// Called through `dyn Intern`. With `#[inline]`, every crate that builds the vtable would get its own copy.
impl Intern for FileAtoms<'_> {
    fn intern(&self, text: &[u8]) -> Atom {
        match self.names.find(text, self.source) {
            Ok(atom) => atom,
            Err(Some(known)) => Atom(known),
            Err(None) => Atom(FIRST_ATOM_NOT_IN_FILE + self.names.late.intern(text)),
        }
    }

    fn find(&self, text: &[u8]) -> Option<Atom> {
        self.names.find(text, self.source).ok()
    }

    fn bytes(&self, atom: Atom) -> &[u8] {
        self.names.bytes(atom, self.source)
    }

    fn number(&self) -> u64 {
        self.names.of
    }

    fn for_current_thread(&self) -> &dyn Intern {
        self
    }

    fn own_texts(&self) -> OwnTexts<'_> {
        OwnTexts::new(&self.names.spans, self.source)
    }
}

/// A placeholder for where an interner is required but the file has its own atoms.
pub(crate) struct NoInterner;

impl Intern for NoInterner {
    fn intern(&self, _: &[u8]) -> Atom {
        Atom::NONE
    }
    fn find(&self, _: &[u8]) -> Option<Atom> {
        None
    }
    fn bytes(&self, _: Atom) -> &[u8] {
        b""
    }
    fn number(&self) -> u64 {
        0
    }
    fn for_current_thread(&self) -> &dyn Intern {
        self
    }
}
