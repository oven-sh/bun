use std::cmp::Ordering;
use std::hash::Hasher;

pub struct Page {
    title: String,
    body: String,
    scratch: String,
}

impl Page {
    pub fn heap_size(&self) -> usize {
        self.title.len()
    }
}

pub struct Pin {
    name: u32,
    revision: u32,
}

impl Pin {
    pub fn equals(&self, other: &Pin) -> bool {
        self.name == other.name && self.revision == other.revision
    }

    pub fn compare(&self, other: &Pin) -> Ordering {
        self.name.cmp(&other.name)
    }
}

pub struct Frame {
    width: u32,
    height: u32,
    depth: u32,
    margin: u32,
    is_mirrored: bool,
}

impl Frame {
    pub fn new([width, height, depth, margin]: [u32; 4], is_mirrored: bool) -> Frame {
        Frame { width, height, depth, margin, is_mirrored }
    }

    pub fn hash_into(&self, state: &mut impl Hasher) {
        state.write_u32(self.width + self.height);
        state.write_u32(self.depth + self.margin);
    }
}

pub struct Seat(pub u8);

#[derive(Default)]
pub struct Table {
    pub host: Option<Seat>,
    pub guests: Vec<Option<Seat>>,
}

impl Table {
    fn see_out(&mut self) {
        self.host = None;
    }

    pub fn turn_over(&mut self) {
        self.see_out();
    }

    // Quiet: all of it is replaced.
    pub fn turn_over_fully(&mut self) {
        std::mem::take(self);
    }
}

#[derive(Default)]
pub struct Chair(std::cell::Cell<u8>);

impl Chair {
    fn clear(&self) {
        self.0.take();
    }

    fn get(&self) -> u8 {
        self.0.get()
    }
}

#[derive(Default)]
pub struct SideTable {
    pub cleared: Chair,
    pub looked_at: Chair,
}

impl SideTable {
    pub fn turn_over(&self) -> u8 {
        self.cleared.clear();
        self.looked_at.get()
    }
}

// Quiet from here on.

pub struct Words {
    a: String,
    b: String,
}

struct View<'a>(&'a Words);

impl Words {
    pub fn heap_size(&self) -> usize {
        let rest = |it: View| it.0.b.len();
        self.a.len() + rest(View(self))
    }
}

#[derive(Debug)]
pub struct Cell {
    row: u8,
    column: u8,
}

impl Cell {
    pub fn equals(&self, other: &Cell) -> bool {
        self.row == other.row && self.column == other.column
    }

    pub fn compare(&self, other: &Cell) -> Ordering {
        let text = |it: &Cell| format!("{:?}", it);
        self.row.cmp(&other.row).then(text(self).cmp(&text(other)))
    }
}

fn main() {}
