// edition:2024
// A call that asserts what the caller has tested.
#![allow(mordant_state, mordant_enums, mordant_duplication, mordant_errors)]

use std::ops::Deref;
use std::ptr::NonNull;

#[derive(Clone, Copy)]
struct Word(u64);

impl Word {
    fn is_flag(self) -> bool {
        self.0 & 3 == 1
    }
    fn is_count(self) -> bool {
        self.0 & 3 == 2
    }
    fn is_list(self) -> bool {
        self.0 & 3 == 3
    }
    fn is_odd(self) -> bool {
        self.0 & 4 == 4
    }
    fn as_flag(self) -> bool {
        debug_assert!(self.is_flag());
        self.0 > 4
    }
    fn as_count(self) -> u64 {
        self.0 >> 2
    }
    fn count(self) -> Option<u64> {
        if self.is_count() { Some(self.as_count()) } else { None }
    }
    fn list(self) -> Option<usize> {
        if !self.is_list() {
            return None;
        }
        Some(self.0 as usize)
    }
    fn item(self, at: u64) -> u64 {
        debug_assert!(self.is_list());
        self.0 + at
    }
    fn shifted(self, by: u64) -> u64 {
        debug_assert!(self.is_odd());
        self.0 << by
    }
    fn flag(self) -> Option<bool> {
        self.is_flag().then_some(())?;
        Some(self.as_flag())
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
struct Tag(u8);

impl Tag {
    const FILE: Tag = Tag(1);
    const LINK: Tag = Tag(2);
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum Kind {
    Text,
    Number,
    Empty,
}

enum Value {
    Text(String),
    Number(u8),
    Empty,
}

impl Value {
    fn kind(&self) -> Kind {
        match self {
            Value::Text(_) => Kind::Text,
            Value::Number(_) => Kind::Number,
            Value::Empty => Kind::Empty,
        }
    }
    fn text(&self) -> &str {
        match self {
            Value::Text(it) => it,
            _ => unreachable!(),
        }
    }
}

struct Entry {
    tag: Tag,
    kind: Kind,
    bits: u64,
}

impl Entry {
    fn file(&self) -> &u64 {
        debug_assert!(self.tag == Tag::FILE);
        &self.bits
    }
    fn link(&mut self) -> &mut u64 {
        debug_assert_eq!(self.tag, Tag::LINK);
        &mut self.bits
    }
    fn number(&self) -> u64 {
        assert_eq!(self.kind, Kind::Number);
        self.bits
    }
    fn retag(&mut self) {
        self.tag = Tag::LINK;
    }
}

struct Handle<T>(NonNull<T>);

impl<T> Deref for Handle<T> {
    type Target = T;
    fn deref(&self) -> &T {
        unsafe { self.0.as_ref() }
    }
}

fn print(value: &Value, times: u8) -> usize {
    let Value::Number(it) = value else {
        unreachable!("the caller has looked");
    };
    usize::from(it + times)
}
fn halve(count: u8, by: u8) -> u8 {
    debug_assert!(count > 0);
    count / by
}
fn other() {}

// Flagged.
fn answer(word: Word) -> bool {
    word.is_flag() && word.as_flag()
}
fn guarded(word: Word) -> u64 {
    if !word.is_count() {
        return 0;
    }
    other();
    word.as_count()
}
fn has_a_narrower_type(word: Word) -> u64 {
    if word.is_list() { word.item(1) } else { 0 }
}
fn tags(entry: &mut Entry) -> u64 {
    if entry.tag == Tag::FILE {
        return *entry.file();
    }
    if entry.kind != Kind::Number {
        return match entry.tag {
            Tag::LINK => *entry.link(),
            _ => 0,
        };
    }
    entry.number()
}
fn kinds(value: &Value) -> usize {
    if value.kind() == Kind::Text {
        return value.text().len();
    }
    match value.kind() {
        Kind::Number => print(value, 1),
        _ => 0,
    }
}
fn behind_a_pointer(entry: &Handle<Entry>) -> u64 {
    if entry.tag == Tag::FILE { *entry.file() } else { 0 }
}
fn in_a_guard(word: Option<Word>, entry: Option<Entry>) -> bool {
    match (word, entry) {
        (Some(word), _) if word.is_flag() => word.as_flag(),
        (_, Some(entry)) if entry.tag == Tag::FILE => *entry.file() > 0,
        (Some(word), _) => word.as_flag(),
        _ => false,
    }
}

// Not flagged.
fn another_test(word: Word, entry: &Entry) -> bool {
    word.is_count() && word.as_flag() || entry.tag == Tag::LINK && *entry.file() > 0
}
fn another_value(a: Word, b: Word) -> bool {
    a.is_flag() && b.as_flag()
}
fn changed(entry: &mut Entry, mut word: Word) -> bool {
    if entry.tag != Tag::FILE || !word.is_flag() {
        return false;
    }
    entry.retag();
    word = Word(word.0 + 1);
    *entry.file() > 0 && word.as_flag()
}
fn may_have_changed(entry: &Handle<Entry>) -> u64 {
    if entry.tag != Tag::FILE {
        return 0;
    }
    other();
    *entry.file()
}
fn takes_nothing_out(word: Word, count: u8) -> u64 {
    if word.is_odd() && count > 0 { word.shifted(halve(count, 2).into()) } else { 0 }
}
fn asserted(word: Word) -> bool {
    assert!(word.is_flag());
    word.as_flag()
}
fn more_than_one_left(value: &Value) -> usize {
    if value.kind() != Kind::Empty { value.text().len() } else { 0 }
}

fn main() {}
