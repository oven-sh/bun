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

// Not flagged: this is the function that does both.
impl Word {
    fn as_list(self) -> u64 {
        debug_assert!(self.is_list());
        self.0 >> 2
    }
}
fn free_list(word: Word) -> Option<u64> {
    if word.is_list() { Some(word.as_list()) } else { None }
}

// Flagged: another function does both.
fn free_count(word: Word) -> Option<u64> {
    if word.is_count() { Some(word.as_count()) } else { None }
}
fn beside_free_list(word: Word) -> u64 {
    if word.is_list() { word.as_list() } else { 0 }
}

// Not flagged: a part of the value changes.
fn part_written(mut word: Word) -> bool {
    if !word.is_flag() {
        return false;
    }
    word.0 = 0;
    word.as_flag()
}
fn part_lent(mut word: Word, change: fn(&mut u64)) -> bool {
    if !word.is_flag() {
        return false;
    }
    change(&mut word.0);
    word.as_flag()
}
fn part_borrowed(mut word: Word) -> bool {
    if !word.is_flag() {
        return false;
    }
    let bits = &mut word.0;
    *bits = 0;
    word.as_flag()
}
fn number_written(entry: &mut Entry) -> u64 {
    if entry.tag != Tag::FILE {
        return 0;
    }
    entry.tag.0 = 2;
    *entry.file()
}
struct Slot(std::cell::Cell<u8>, u8);
impl Slot {
    fn is_full(&self) -> bool {
        self.0.get() & 1 == 1
    }
    fn full(&self) -> Option<u8> {
        if !self.is_full() {
            return None;
        }
        Some(self.1)
    }
    fn held(&self) -> u8 {
        debug_assert!(self.is_full());
        self.1
    }
}
impl Word {
    fn clear(&mut self) {
        self.0 = 0;
    }
}
fn cell_written(slot: &Slot) -> u8 {
    if !slot.is_full() {
        return 0;
    }
    slot.0.set(0);
    slot.held()
}
fn cell_lent(slot: &Slot, change: fn(&Slot)) -> u8 {
    let cell = &slot.0;
    if slot.is_full() {
        cell.set(0);
        return slot.held();
    }
    if !slot.is_full() {
        return 0;
    }
    change(slot);
    slot.held()
}
fn written_by_method(mut word: Word) -> bool {
    if !word.is_flag() {
        return false;
    }
    word.clear();
    word.as_flag()
}
fn part_pointed_to(mut word: Word) -> bool {
    let bits = &raw mut word.0;
    if !word.is_flag() {
        return false;
    }
    unsafe { bits.write(0) };
    word.as_flag()
}
fn assigned_in_arm(word: Option<Word>) -> bool {
    match word {
        Some(mut word) if word.is_flag() => {
            word = Word(0);
            word.as_flag()
        }
        _ => false,
    }
}

// Flagged: the cell is only read, or another field changes.
fn cell_read(slot: &Slot) -> u8 {
    if !slot.is_full() {
        return 0;
    }
    other();
    slot.0.get() + slot.held()
}
fn other_written(entry: &mut Entry) -> u64 {
    if entry.tag != Tag::FILE {
        return 0;
    }
    entry.bits = 2;
    *entry.file()
}

// Not flagged: one way out has no check.
fn crash(value: &Value, code: u8) -> ! {
    assert!(code > 0);
    if code > 1 {
        let Value::Number(_) = value else { unreachable!() };
    }
    std::process::abort()
}
fn crashes(value: &Value) {
    if value.kind() == Kind::Number {
        crash(value, 1)
    }
}

// Flagged: each way out has it.
fn exit(value: &Value, code: u8) -> ! {
    assert!(code > 0);
    let Value::Number(it) = value else { unreachable!() };
    std::process::exit((it + code).into())
}
fn exits(value: &Value) {
    if value.kind() == Kind::Number {
        exit(value, 1)
    }
}

// Not flagged: the test has more than two answers.
impl Value {
    fn len(&self) -> usize {
        match self {
            Value::Text(it) => it.len(),
            _ => unreachable!(),
        }
    }
    fn text_len(&self) -> Option<usize> {
        match self.kind() {
            Kind::Text => Some(self.len()),
            _ => None,
        }
    }
}
fn all_but_one(value: &Value) -> usize {
    match value.kind() {
        Kind::Number => 0,
        _ => value.len(),
    }
}

// Flagged.
fn just_one(value: &Value) -> usize {
    match value.kind() {
        Kind::Text => value.len(),
        _ => 0,
    }
}
