// edition:2024
// An index that a test of the length further up has made safe.
#![allow(mordant_state, mordant_enums, mordant_duplication, mordant_errors)]

use std::cell::Cell;

const PREFIX: &[u8] = b"file:";

fn begins(text: &[u8], start: &[u8]) -> bool {
    if start.len() > text.len() {
        return false;
    }
    text.iter().zip(start).all(|(a, b)| a.eq_ignore_ascii_case(b))
}
fn finishes(text: &[u8], end: &[u8]) -> bool {
    end.is_empty() || text.ends_with(end)
}
fn mentions(text: &[u8], part: &[u8]) -> bool {
    text.first() == part.first()
}

struct Queue {
    items: Vec<u8>,
    turns: Cell<u8>,
}

// Flagged.
fn first(text: &[u8]) -> bool {
    !text.is_empty() && text[0] == b'-'
}
fn last(items: &Vec<u8>) -> bool {
    items.len() > 0 && items[items.len() - 1] == b'/'
}
fn once_for_each_test(text: &[u8]) -> u8 {
    if text.len() < 3 {
        return 0;
    }
    text[0] + text[1] + text[2]
}
fn inside(text: &[u8]) -> &[u8] {
    if text.len() >= 2 { &text[1..text.len() - 1] } else { text }
}
fn literal(text: &[u8]) -> &[u8] {
    if text.starts_with(b"ab") { &text[b"ab".len()..] } else { text }
}
fn constant(text: &[u8]) -> &[u8] {
    if text.starts_with(PREFIX) { &text[PREFIX.len()..] } else { text }
}
fn other_list<'a>(text: &'a [u8], end: &[u8]) -> &'a [u8] {
    if text.ends_with(end) { &text[..text.len() - end.len()] } else { text }
}
fn helpers(text: &[u8]) -> &[u8] {
    if begins(text, b"max=") {
        return &text[4..];
    }
    if finishes(text, b".gz") {
        return &text[..text.len() - 3];
    }
    text
}
fn by_match(text: &[u8]) -> u8 {
    match text.len() {
        0 => 0,
        _ => text[0],
    }
}
fn boxed(text: &Box<[u8]>) -> bool {
    !text.is_empty() && text[0] == 1
}
fn in_a_loop(mut text: &[u8]) -> usize {
    while text.len() >= 4 {
        text = &text[4..];
    }
    text.len()
}
fn other_field_changes(queue: &mut Queue) -> u8 {
    if queue.items.is_empty() {
        return 0;
    }
    queue.turns.set(1);
    queue.items[0]
}

// Not flagged.
fn too_short(text: &[u8]) -> bool {
    !text.is_empty() && text[1] == b'-'
}
fn longer_than_the_prefix(text: &[u8]) -> &[u8] {
    if text.starts_with(b"ab") { &text[3..] } else { text }
}
fn another_list<'a>(text: &'a [u8], start: &[u8], other: &[u8]) -> &'a [u8] {
    if text.starts_with(start) { &text[other.len()..] } else { text }
}
fn says_nothing_of_length(text: &[u8]) -> &[u8] {
    if mentions(text, b"ab") { &text[2..] } else { text }
}
fn changed(items: &mut Vec<u8>) -> u8 {
    if items.is_empty() {
        return 0;
    }
    items.clear();
    items[0]
}
fn assigned(mut text: &[u8]) -> u8 {
    if text.is_empty() {
        return 0;
    }
    text = text.trim_ascii();
    text[0]
}
fn one_way_only(text: &[u8], strict: u8) -> u8 {
    if strict > 0 && text.is_empty() {
        return 0;
    }
    text[0]
}
fn asserted(text: &[u8]) -> u8 {
    assert!(text.len() >= 2);
    debug_assert!(text.len() >= 3);
    text[1] + text[2]
}
fn unknown_index(text: &[u8], at: usize) -> u8 {
    if at < text.len() { text[at] } else { 0 }
}
fn array(items: [u8; 4], text: &[u8]) -> u8 {
    if text.is_empty() { items[0] } else { items[1] }
}

fn main() {}

// Not flagged: another build changes the list before the next round tests the old length.
fn old_length_in_loop(items: &mut Vec<u8>, each: fn(u8) -> bool) {
    let len = items.len();
    while each(0) {
        if len > 2 {
            each(items[2]);
        }
        #[cfg(feature = "lax")]
        items.clear();
    }
}

// Flagged: the next round measures again.
fn new_length_in_loop(items: &mut Vec<u8>, each: fn(u8) -> bool) {
    while each(0) {
        let len = items.len();
        if len > 2 {
            each(items[2]);
        }
        #[cfg(feature = "lax")]
        items.clear();
    }
}

// Not flagged: the list that it is measured against changes.
fn other_grows<'a>(text: &'a [u8], start: &mut Vec<u8>) -> &'a [u8] {
    if text.len() < start.len() {
        return text;
    }
    start.push(0);
    &text[..start.len()]
}
fn other_assigned<'a>(text: &'a [u8], mut start: &'a [u8], to: &'a [u8]) -> &'a [u8] {
    if !text.starts_with(start) {
        return text;
    }
    start = to;
    &text[start.len()..]
}
unsafe fn other_behind_pointer(text: &[u8], start: *mut Vec<u8>, grow: fn()) -> &[u8] {
    unsafe {
        if text.len() < (&*start).len() {
            return text;
        }
        grow();
        &text[..(&*start).len()]
    }
}

// Flagged: it is only read.
fn other_read<'a>(text: &'a [u8], start: &mut Vec<u8>, read: fn(&[u8])) -> &'a [u8] {
    if text.len() < start.len() {
        return text;
    }
    read(start);
    &text[..start.len()]
}
