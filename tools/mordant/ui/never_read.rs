// edition:2024
#![allow(mordant_state, mordant_naming, mordant_duplication, mordant_errors)]

#[derive(Clone, Default)]
struct PaintOptions {
    // Flagged: parsed and dropped.
    primer: bool,
    // Flagged: a copy to itself is not a read.
    drying: u32,
    _spare: u32,
    #[allow(dead_code)]
    planned: u32,
    by_a_test: u32,
    by_a_pattern: u32,
    by_a_macro: u32,
    by_another_system: u32,
    behind_a_constant: u32,
    by_a_closure: u32,
    by_an_index: usize,
    by_a_copy: u32,
    by_a_future: u32,
    by_a_pointer: u32,
}

struct Job {
    kept: u32,
}

const TRACE: bool = false;

fn paint(n: u32) -> u32 {
    let mut it = PaintOptions::default();
    it.primer = n > 1;
    it.drying = n;
    it.drying = it.drying + 1;
    (it._spare, it.planned, it.by_a_test, it.by_a_pattern, it.by_a_macro) = (n, n, n, n, n);
    (it.by_another_system, it.behind_a_constant, it.by_a_closure, it.by_a_copy) = (n, n, n, n);
    (it.by_an_index, it.by_a_future, it.by_a_pointer) = (n as usize, n, n);
    #[cfg(target_os = "none")]
    println!("{}", it.by_another_system);
    if TRACE {
        println!("{}", it.behind_a_constant);
    }
    let job = Job { kept: it.by_a_copy };
    let pointer = &raw const it.by_a_pointer;
    // SAFETY: `it` is alive.
    let sum = [1, 2][it.by_an_index] + unsafe { *pointer };
    drop(later(it.clone()));
    (|| it.by_a_closure)() + job.kept + sum
}

async fn later(it: PaintOptions) -> u32 {
    std::future::ready(()).await;
    it.by_a_future
}

#[cfg(test)]
fn tests(it: PaintOptions) {
    type Alias = PaintOptions;
    assert_eq!(it.by_a_test, 1);
    let Alias { by_a_pattern, .. } = it;
    field!(it, by_a_macro);
}

#[derive(Clone, Copy)]
struct ReadError(i32);

enum Outcome {
    // Flagged: the error is stored and never reported.
    Failed(u32, ReadError),
    Reported(ReadError),
}

fn outcome(it: Outcome) -> u32 {
    match it {
        Outcome::Failed(n, _) => n,
        Outcome::Reported(error) => error.0 as u32,
    }
}

#[derive(Debug)]
struct ObjectOptions {
    shown_by_a_trait_object: u32,
}

fn object(n: u32) -> Box<dyn std::fmt::Debug> {
    Box::new(ObjectOptions { shown_by_a_trait_object: n })
}

#[derive(PartialEq, Eq, Hash)]
struct KeyOptions {
    part_of_the_key: u32,
}

#[derive(Clone, Copy)]
struct RawConfig {
    seen_as_bytes: u32,
}

struct OwnerConfig {
    text: Vec<u8>,
    start: *const u8,
}

fn works_unread(n: u32, text: Vec<u8>) -> u8 {
    let mut keys = std::collections::HashSet::new();
    keys.insert(KeyOptions { part_of_the_key: n });
    let raw = RawConfig { seen_as_bytes: n };
    let start = text.as_ptr();
    let owner = OwnerConfig { text, start };
    // SAFETY: `owner` keeps the text alive, and `raw` has at least one byte.
    unsafe { *owner.start + *(&raw const raw as *const () as *const u8) }
}

struct Wire(Vec<u32>);
impl Wire {
    fn put(&mut self, it: u32) {
        self.0.push(it);
    }
    fn take(&mut self) -> Result<u32, ()> {
        self.0.pop().ok_or(())
    }
}

struct Record {
    width: u32,
    // Flagged: it makes the trip for nothing.
    height: u32,
}

fn round_trip(wire: &mut Wire) -> Result<u32, ()> {
    let it = Record { width: wire.take()?, height: wire.take()? };
    wire.put(it.width);
    wire.put(it.height);
    Ok(it.width)
}

struct Arena;
impl Arena {
    fn alloc(&self, len: usize) -> &mut [u8] {
        vec![0; len].leak()
    }
}

fn fill(arena: &Arena, text: &[u8]) -> u8 {
    // Flagged: the copy was meant to be returned.
    let lost = arena.alloc(text.len());
    lost[0] = text[0];
    let kept = arena.alloc(text.len());
    kept[0] = text[0];
    kept[0]
}

fn fill_for_a_test(arena: &Arena) {
    let checked = arena.alloc(1);
    checked[0] = 1;
    #[cfg(test)]
    assert_eq!(checked[0], 1);
}

fn main() {
    outcome(Outcome::Failed(1, ReadError(paint(1) as i32)));
    outcome(Outcome::Reported(ReadError(2)));
}
