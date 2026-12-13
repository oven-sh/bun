// compile-flags: --crate-type=lib
// States that only show when values are followed through calls, cells and tuples.
#![allow(bool_picks_one_of_two, reimplemented_helper)]

use std::cell::Cell;

// Flagged: both come from one test, in a helper.
struct Entry {
    is_dir: bool,
    is_link: bool,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Kind {
    File,
    Dir,
    Link,
}

fn is(kind: Kind, wanted: Kind) -> bool {
    kind == wanted
}

pub fn entry(kind: Kind) -> usize {
    let entry = Entry {
        is_dir: kind == Kind::Dir,
        is_link: matches!(kind, Kind::Link),
    };
    usize::from(entry.is_dir) + usize::from(entry.is_link) + usize::from(is(kind, Kind::File))
}

// Flagged: cells, where `ended` is always set first.
pub struct Stream {
    ended: Cell<bool>,
    failed: Cell<bool>,
}

impl Stream {
    pub fn new() -> Self {
        Stream { ended: Cell::new(false), failed: Cell::new(false) }
    }

    pub fn end(&self) {
        self.ended.set(true);
    }

    pub fn fail(&self) {
        self.end();
        self.failed.set(true);
    }
}

// Fine: the callback runs between the two writes and can see `failed` alone.
pub struct Observed {
    ended: Cell<bool>,
    failed: Cell<bool>,
}

impl Observed {
    pub fn new() -> Self {
        Observed { ended: Cell::new(false), failed: Cell::new(false) }
    }

    pub fn end(&self) {
        self.ended.set(true);
    }

    pub fn fail(&self, tell: &dyn Fn()) {
        self.failed.set(true);
        tell();
        self.ended.set(true);
    }
}

// Flagged: parameters.
fn open(path: Option<&str>, fd: Option<i32>) -> usize {
    path.map_or(0, str::len) + fd.map_or(0, |it| it as usize)
}

pub fn open_both(path: &str, fd: i32) -> usize {
    open(Some(path), None) + open(None, Some(fd))
}

// Fine: another crate can pass anything.
pub fn open_public(path: Option<&str>, fd: Option<i32>) -> usize {
    path.map_or(0, str::len) + fd.map_or(0, |it| it as usize)
}

pub fn open_public_both(path: &str, fd: i32) -> usize {
    open_public(Some(path), None) + open_public(None, Some(fd))
}

// Flagged: a returned tuple.
pub fn parse(text: &str) -> (Option<u32>, bool) {
    match text.parse() {
        Ok(n) => (Some(n), false),
        Err(_) => (None, true),
    }
}

// Flagged: the test is in the caller and the read in the callee.
pub struct Cursor {
    is_ascii: bool,
    last: usize,
}

impl Cursor {
    pub fn new(is_ascii: bool) -> Self {
        Cursor { is_ascii, last: 0 }
    }

    pub fn seek(&mut self, text: &str, to: usize) -> usize {
        if self.is_ascii { to } else { self.walk(text, to) }
    }

    fn walk(&mut self, text: &str, to: usize) -> usize {
        let mut count = 0;
        for (at, _) in text.char_indices().skip(self.last) {
            if at >= to {
                break;
            }
            count += 1;
        }
        self.last += count;
        self.last
    }
}

// Fine: zeroed memory and a transmute can hold what no literal does.
pub struct Raw {
    is_a: bool,
    is_b: bool,
}

pub fn raws(bytes: [u8; 2]) -> [Raw; 3] {
    [
        Raw { is_a: true, is_b: false },
        Raw { is_a: false, is_b: true },
        unsafe { std::mem::transmute::<[u8; 2], Raw>(bytes) },
    ]
}

// Fine: the constructor is called through a pointer.
pub struct Both(bool, bool);

pub fn boths(on: bool) -> [Both; 3] {
    let build: fn(bool, bool) -> Both = Both;
    [Both(true, false), Both(false, true), build(on, on)]
}

// Flagged: a parameter without a name has a place too.
fn paint(_: Option<u8>, _: Option<u16>) {}

pub fn paints() {
    paint(Some(1), None);
    paint(None, Some(1));
}
