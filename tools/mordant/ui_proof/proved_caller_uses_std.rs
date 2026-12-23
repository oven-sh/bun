// A caller doesn't have to prove that std is correct, and can give it a closure.

#[mordant::requires(at < all.len())]
fn item(all: &[u32], at: usize) -> u32 {
    all[at]
}

pub fn letters(all: &[u32], text: &str) -> u32 {
    let mut sum = 0;
    for letter in text.chars() {
        if (letter as usize) < all.len() {
            sum += item(all, letter as usize);
        }
    }
    sum
}

pub fn found(all: &[u32]) -> Option<u32> {
    Some(item(all, all.binary_search(&3).ok()?))
}

pub fn largest(all: &mut [u32]) -> Option<u32> {
    if all.is_empty() {
        return None;
    }
    all.sort_by(|one, other| other.cmp(one));
    Some(item(all, 0))
}

pub fn counts(all: &mut Vec<u32>) -> u32 {
    let mut dropped = 0;
    all.retain(|&it| {
        dropped += usize::from(it == 0);
        it != 0
    });
    if dropped < all.len() { item(all, dropped) } else { 0 }
}

pub fn test_may_panic(all: &[u32]) -> u32 {
    if all.iter().any(|it| 10 / it == 5) && !all.is_empty() { item(all, 0) } else { 0 }
}
//~ note: `proved_caller_uses_std`: proved 1 function(s), and checked 5 caller(s)
//~ assumed: code that isn't analyzed preserves type invariants, has no undefined behavior, and gives each allocation one owner
//~ assumed: the built-in model of mordant_model::iter_any
//~ assumed: the built-in model of mordant_model::iter_new
//~ assumed: the built-in model of mordant_model::iter_next
//~ assumed: the safe functions of std have no undefined behavior
