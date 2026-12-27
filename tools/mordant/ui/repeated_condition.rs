#![allow(tested_then_indexed)]

use std::cell::Cell;

#[derive(Clone, Copy, PartialEq)]
pub enum Edge {
    Inner,
    Outer,
}

pub struct Frame {
    clip: Edge,
    polls: Cell<u32>,
}

impl Frame {
    fn clips_at(&self, edge: Edge) -> bool {
        self.clip == edge
    }

    fn poll(&self) -> bool {
        self.polls.set(self.polls.get() + 1);
        self.polls.get() > 2
    }
}

fn act(_: u8) {}

pub fn else_if_repeats_if(new: &Frame, old: &Frame, edge: Edge) {
    if new.clips_at(edge) && !old.clips_at(edge) {
        act(1);
    } else if new.clips_at(edge) && !old.clips_at(edge) {
        act(2);
    }
}

pub fn absorbed(frame: &Frame, padded: bool) {
    if (padded && !frame.clips_at(Edge::Outer)) || !frame.clips_at(Edge::Outer) {
        act(1);
    }
}

// Quiet from here on.

pub fn spells_out_the_other_case(items: &[u8]) {
    if items.is_empty() || (!items.is_empty() && items[0] == 1) {
        act(1);
    }
}

pub fn asks_the_system(path: &std::path::Path) {
    if path.is_file() || path.is_file() {
        act(1);
    }
}

pub fn asserted(items: &[u8]) {
    debug_assert!(!items.is_empty());
    if items.is_empty() {
        act(1);
    }
}

pub fn changed_in_a_closure(frame: &Frame, it: Option<u8>) {
    if frame.polls.get() > 0 {
        return;
    }
    if it.is_some_and(|_| frame.poll()) && frame.polls.get() > 0 {
        act(1);
    }
}

pub struct Polls<'a>(&'a Frame);

impl Drop for Polls<'_> {
    fn drop(&mut self) {
        self.0.polls.set(1);
    }
}

pub fn changed_by_a_drop<'a>(frame: &'a Frame, it: Option<Polls<'a>>, or: Polls<'a>) -> Polls<'a> {
    if frame.polls.get() > 0 {
        std::process::exit(1);
    }
    let kept = it.unwrap_or(or);
    if frame.polls.get() > 0 {
        act(1);
    }
    kept
}

pub fn other_index(items: &[bool]) {
    let mut at = 0;
    if items[at] {
        return;
    }
    at += 1;
    if items[at] {
        act(1);
    }
}

fn main() {}
