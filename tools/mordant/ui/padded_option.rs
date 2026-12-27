// A stored `Option` that a smaller type of the same crate can hold.

use std::cell::Cell;
use std::collections::HashMap;
use std::rc::Rc;

#[derive(Clone, Copy)]
pub struct Id(u32);

#[derive(Clone, Copy)]
pub struct OptionalId(u32);

impl From<Option<Id>> for OptionalId {
    fn from(id: Option<Id>) -> Self {
        Self(id.map_or(u32::MAX, |id| id.0))
    }
}

impl OptionalId {
    pub fn get(self) -> Option<Id> {
        (self.0 != u32::MAX).then_some(Id(self.0))
    }
}

// Flagged: 24 bytes, and 16 when packed.
pub struct Row {
    pub hash: u64,
    pub len: u32,
    pub parent: Option<Id>,
}

// Fine: padding takes the four bytes back.
pub struct Padded {
    pub hash: u64,
    pub parent: Option<Id>,
}

// Flagged, both: it takes the two of them to get below the alignment.
pub struct Pair<'a> {
    pub name: &'a str,
    pub first: Option<Id>,
    pub last: Cell<Option<Id>>,
}

// Flagged, the first two: padding takes back what the third would save.
pub struct Triple {
    pub hash: u64,
    pub parent: Option<Id>,
    pub next: Option<Id>,
    pub previous: Option<Id>,
}

pub enum Event {
    // Flagged.
    Linked(Id, Option<Id>),
    // Flagged.
    Moved(Id, Option<Id>),
    // Fine: it is not one of the largest.
    Removed(Option<Id>),
}

// Fine: `Done` is stored in the tag of the `Option`.
pub enum Step {
    Next(Id, Option<Id>),
    Done,
}

// Fine: another variant decides the size.
pub enum Outcome {
    Parent(Option<Id>),
    Hashes(u64, u64),
}

pub struct Tables<'a> {
    // Flagged.
    pub parents: Vec<Option<Id>>,
    // Flagged.
    pub edges: Box<[(Id, Option<Id>)]>,
    // Flagged.
    pub shared: Rc<[Option<Id>]>,
    // Flagged.
    pub by_number: HashMap<u32, Option<Id>>,
    // Fine: the key pads the row.
    pub by_hash: HashMap<u64, Option<Id>>,
    // Fine: its owner is the one to change.
    pub borrowed: &'a [Option<Id>],
    // Fine: it does not own what it points to.
    pub out: *mut Option<Id>,
    // Fine: nothing is stored.
    pub lookup: fn(u32) -> Option<Id>,
}

// Fine: the layout is fixed by something else.
#[repr(C)]
pub struct Header {
    pub len: u32,
    pub parent: Option<Id>,
}

// Fine: the same.
#[repr(transparent)]
pub struct Wrapped(pub Option<Id>);

// Fine: allowed where it is reported.
pub struct Allowed {
    #[allow(padded_option)]
    pub parent: Option<Id>,
    #[allow(padded_option)]
    pub parents: Vec<Option<Id>>,
}

pub fn parents(len: usize) -> Vec<Option<Id>> {
    // Flagged.
    let mut parents = vec![None; len];
    parents[0] = Some(Id(0));
    parents
}

pub fn count(tables: &mut Tables<'_>, numbers: &[u32]) -> usize {
    // Flagged.
    let found: Vec<_> = numbers.iter().map(|&n| (tables.lookup)(n)).collect();
    // Fine: the type comes from the function.
    let made = parents(1);
    // Fine: the type comes from the field.
    let taken = std::mem::take(&mut tables.parents);
    // Fine: it only borrows.
    let rows = taken.iter();
    // Fine: one value.
    let one = (tables.lookup)(0);
    found.len() + made.len() + rows.len() + usize::from(one.is_some())
}

static MAKE: fn(usize) -> Vec<Option<Id>> = parents;

pub fn copies(slice: &[Option<Id>], array: [Option<Id>; 2]) -> usize {
    // Fine: the type comes from the parameter.
    let first = slice.to_vec();
    // Fine: the same.
    let second = array.to_vec();
    // Fine: the type comes from the `static`.
    let third = MAKE(1);
    // Fine: allowed where it is reported.
    #[allow(padded_option)]
    let fourth: Vec<Option<Id>> = Vec::new();
    first.len() + second.len() + third.len() + fourth.len()
}

// Fine: what `Summary` drops cannot be read back.
#[derive(Clone, Copy)]
pub struct Slot(u32);

pub struct Summary(pub bool);

impl From<Option<Slot>> for Summary {
    fn from(slot: Option<Slot>) -> Self {
        Self(slot.is_some_and(|slot| slot.0 > 0))
    }
}

pub struct Slots {
    pub all: Vec<Option<Slot>>,
}

pub fn wrapped(handed: Vec<Option<Id>>) -> usize {
    // Flagged.
    let cell = std::cell::RefCell::new(Vec::new());
    cell.borrow_mut().push(None::<Id>);
    // Flagged.
    let shared = Rc::new(vec![None::<Id>; 1]);
    // Fine: reported where it is declared.
    let kept = Rc::new(handed);
    // Fine: reported in `parents`.
    let made = Rc::new(parents(1));
    // Fine: a copy of what it is handed.
    let copied = Rc::new(kept.to_vec());
    cell.into_inner().len() + shared.len() + made.len() + copied.len()
}

fn main() {}
