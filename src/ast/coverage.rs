//! A counter of `bun test --coverage` is a token without width in a text, and code with a side effect in a tree.

use bun_core::{Unaligned, strings};

use crate::{E, Expr, ExprData, Loader, Loc, OpCode, S, Stmt, StmtData, StoreRef};

/// `JSC::CoverageCounters::Event`
#[derive(Clone, Copy, PartialEq, Eq, Hash, Debug)]
pub enum Event {
    Reached,
    Skipped,
}

const EVENT_SHIFT: u32 = 30;
pub const MAX_COUNTERS: u32 = 1 << EVENT_SHIFT;

/// `JSC::CoverageCounters::Place`
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Place {
    pub offset: u32,
    counter_and_event: u32,
}
bun_core::impl_pod!(Place);

impl Place {
    pub fn new(offset: u32, event: Event, counter: u32) -> Place {
        Place {
            offset,
            counter_and_event: (event as u32) << EVENT_SHIFT | counter,
        }
    }

    fn counter(self) -> u32 {
        self.counter_and_event % MAX_COUNTERS
    }

    fn order(self) -> (u32, u32) {
        (self.offset, self.counter_and_event >> EVENT_SHIFT)
    }
}

/// In a file as it is written. The counters are numbered in the order of their places.
#[derive(Default)]
pub struct PlacesInFile {
    /// Two bits for each byte, and how many are set in the words before.
    words: Vec<(u64, u32)>,
    pub counters: u32,
}

pub type FindPlaces = fn(Loader, &[u8]) -> Option<PlacesInFile>;

impl PlacesInFile {
    pub fn new(length: usize, places: impl Iterator<Item = (u32, Event)>) -> PlacesInFile {
        let (mut words, mut counters) = (vec![(0u64, 0u32); length / 32 + 1], 0);
        for (offset, event) in places {
            words[offset as usize / 32].0 |= 1 << (offset % 32 * 2 + event as u32);
        }
        for (word, before) in &mut words {
            *before = counters;
            counters += word.count_ones();
        }
        PlacesInFile { words, counters }
    }

    #[inline]
    pub fn counter_at(&self, offset: u32, event: Event) -> Option<u32> {
        let (word, before) = *self.words.get(offset as usize / 32)?;
        let bit = 1 << (offset % 32 * 2 + event as u32);
        (word & bit != 0).then(|| before + (word & (bit - 1)).count_ones())
    }

    pub fn as_written(&self) -> PlacedInText {
        let mut places = Vec::with_capacity(self.counters as usize);
        for (&(mut word, _), start) in self.words.iter().zip((0..).step_by(32)) {
            while word != 0 {
                let bit = word.trailing_zeros();
                let event = [Event::Reached, Event::Skipped][bit as usize % 2];
                places.push(Place::new(start + bit / 2, event, places.len() as u32));
                word &= word - 1;
            }
        }
        PlacedInText {
            counters: self.counters,
            places,
        }
    }
}

/// In a text that JavaScriptCore runs.
#[derive(Default)]
pub struct PlacedInText {
    pub counters: u32,
    /// Sorted by offset and event.
    pub places: Vec<Place>,
}

fn next_token(text: &[u8], offset: u32) -> u32 {
    let mut rest = text.get(offset as usize..).unwrap_or_default();
    loop {
        rest = rest.trim_ascii_start();
        let (comment, end): (_, &[u8]) = match rest {
            [b'/', b'*', comment @ ..] => (comment, b"*/"),
            [b'/', b'/', comment @ ..] | [b'#', b'!', comment @ ..] => (comment, b"\n"),
            _ => return (text.len() - rest.len()) as u32,
        };
        let length = strings::index_of(comment, end).map_or(comment.len(), |it| it + end.len());
        rest = &comment[length..];
    }
}

impl PlacedInText {
    /// The printer adds a place before the white space and the comments before its token.
    pub fn move_to_tokens(&mut self, text: &[u8]) {
        for it in &mut self.places {
            it.offset = next_token(text, it.offset);
        }
    }

    pub fn encode(&self) -> Vec<u8> {
        let places = bun_core::slice_as_bytes(&self.places);
        [&self.counters.to_ne_bytes(), places].concat()
    }

    /// JavaScriptCore indexes the counts by what this returns.
    pub fn decode(bytes: &[u8], length_of_file: u64) -> Option<PlacedInText> {
        let (counters, places) = bytes.split_first_chunk()?;
        let counters = u32::from_ne_bytes(*counters);
        let places: Vec<Place> = (Unaligned::slice_of(places).iter().map(|it| it.get())).collect();
        let is_valid = u64::from(counters / 2) <= length_of_file
            && places.is_sorted_by_key(|it| it.order())
            && (places.iter())
                .all(|it| it.counter() < counters && it.order().1 <= Event::Skipped as u32);
        is_valid.then_some(PlacedInText { counters, places })
    }
}

/// `S::Block::close_brace_loc` of a block that is only there for its counters.
pub const NO_BRACES: Loc = Loc { start: -2 };

impl Expr {
    pub fn count(counter: u32) -> Expr {
        Expr {
            data: ExprData::ESpecial(E::Special::Count(counter)),
            loc: Loc::EMPTY,
        }
    }

    #[inline]
    pub fn as_count(&self) -> Option<u32> {
        match self.data {
            ExprData::ESpecial(E::Special::Count(counter)) => Some(counter),
            _ => None,
        }
    }

    /// `(count, value)`
    #[inline]
    pub fn as_counted(&self) -> Option<StoreRef<E::Binary>> {
        match self.data {
            ExprData::EBinary(it) if it.op == OpCode::BinComma && it.left.as_count().is_some() => {
                Some(it)
            }
            _ => None,
        }
    }

    /// To look at, not to put in the place of `self`.
    #[inline]
    pub fn without_counters(mut self) -> Expr {
        while let Some(counted) = self.as_counted() {
            self = counted.right;
        }
        self
    }

    /// `value`, in the place of `self.without_counters()`.
    #[inline]
    pub fn with_counted_value(self, value: Expr) -> Expr {
        let Some(mut innermost) = self.as_counted() else {
            return value;
        };
        while let Some(counted) = innermost.right.as_counted() {
            innermost = counted;
        }
        innermost.right = value;
        self
    }
}

impl Stmt {
    #[inline]
    pub fn as_count(&self) -> Option<u32> {
        match self.data {
            StmtData::SExpr(it) => it.value.as_count(),
            _ => None,
        }
    }

    /// Counters, and at most one statement after them.
    #[inline]
    pub fn as_counted(&self) -> Option<StoreRef<S::Block>> {
        match self.data {
            StmtData::SBlock(it)
                if it.close_brace_loc.start == NO_BRACES.start
                    && (it.stmts.slice().iter().rev().skip(1))
                        .all(|it| it.as_count().is_some()) =>
            {
                Some(it)
            }
            _ => None,
        }
    }

    /// `None` if it is nothing else.
    #[inline]
    pub fn without_counters(self) -> Option<Stmt> {
        (self.counters().last().copied()).filter(|it| it.as_count().is_none())
    }

    /// And `without_counters()`.
    #[inline]
    pub fn counters(&self) -> &[Stmt] {
        (self.as_counted()).map_or_else(|| core::slice::from_ref(self), |it| it.stmts.slice())
    }
}
