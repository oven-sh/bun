// edition:2024
#![allow(mordant_state, mordant_naming, mordant_duplication, static_mut_refs)]

use std::cell::Cell;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering::Relaxed};

#[cfg(not(test))]
const IS_TEST: bool = false;

#[derive(Default)]
struct Oven {
    heat: u32,
    minutes: u32,
    // Flagged: nothing notices the door.
    door_is_open: bool,
    // Flagged: a copy of what nothing sets.
    alarm: Cell<Option<u32>>,
    last_alarm: Option<u32>,
    by_a_test: bool,
    by_a_macro_in_a_test: bool,
    by_a_reference: bool,
    by_a_closure: bool,
    by_a_pattern: Option<u32>,
    by_a_cell: Cell<bool>,
    by_an_offset: bool,
    by_a_named_constant: bool,
    by_a_cfg: bool,
    on_another_system: bool,
    behind_a_constant: bool,
}

fn set(it: &mut bool) {
    *it = true;
}

fn bake(n: u32) -> bool {
    let mut it = Oven {
        by_a_named_constant: IS_TEST,
        #[cfg(not(test))]
        by_a_cfg: false,
        #[cfg(test)]
        by_a_cfg: true,
        on_another_system: cfg!(target_os = "none"),
        ..Oven::default()
    };
    (it.heat, it.minutes) = (n, n);
    it.alarm.set(it.last_alarm);
    set(&mut it.by_a_reference);
    (|| it.by_a_closure = true)();
    let Oven { by_a_pattern, .. } = &mut it;
    by_a_pattern.get_or_insert(n);
    it.by_a_cell.replace(true);
    let at = std::mem::offset_of!(Oven, by_an_offset);
    // SAFETY: the field is a `bool`.
    unsafe { (&raw mut it).byte_add(at).cast::<bool>().write(true) };
    if IS_TEST {
        it.behind_a_constant = true;
    }
    if it.door_is_open || it.alarm.get().is_some() || it.by_a_test || it.by_a_macro_in_a_test {
        return false;
    }
    (it.by_a_reference && it.by_a_closure && it.by_a_pattern.is_some())
        && (it.by_a_cell.get() && it.by_an_offset && it.by_a_cfg)
        && (it.by_a_named_constant && it.behind_a_constant && it.on_another_system)
}

#[cfg(test)]
fn tests(mut it: Oven) {
    it.by_a_test = true;
    turn_on!(it, by_a_macro_in_a_test);
    SET_BY_A_TEST.store(true, Relaxed);
    use SET_BY_AN_ALIAS as ALIAS;
}

#[derive(Default)]
#[cfg_attr(test, derive(Deserialize))]
struct Loaded {
    a: u32,
    b: u32,
    from_a_file: bool,
}

#[derive(Default)]
struct Received {
    a: u8,
    b: u8,
    from_bytes: bool,
}

fn from_bytes<T>(bytes: &mut [u8]) -> T {
    // SAFETY: not for every type.
    unsafe { bytes.as_mut_ptr().cast::<T>().read() }
}

#[derive(Default)]
struct BuiltWhole {
    nobody_needs_it_yet: bool,
}

fn others(n: u8) -> u8 {
    let (mut loaded, mut received) = (Loaded::default(), Received::default());
    (loaded.a, loaded.b, received.a, received.b) = (1, 2, n, n);
    received = if n > 1 { from_bytes(&mut [n; 3]) } else { received };
    let whole = BuiltWhole::default();
    if loaded.from_a_file || received.from_bytes || whole.nobody_needs_it_yet { 1 } else { n }
}

// Flagged.
static WIDTH: AtomicU32 = AtomicU32::new(0);
// Flagged.
static mut MODE: u8 = 0;
static SET_BY_A_TEST: AtomicBool = AtomicBool::new(false);
static SET_BY_AN_ALIAS: AtomicBool = AtomicBool::new(false);
static SET_IN_A_TABLE: AtomicBool = AtomicBool::new(false);
static TABLE: [&AtomicBool; 1] = [&SET_IN_A_TABLE];
static mut SET_BY_A_POINTER: u8 = 0;
#[unsafe(no_mangle)]
static SET_BY_FOREIGN_CODE: AtomicBool = AtomicBool::new(false);

fn main() {
    TABLE[0].store(true, Relaxed);
    // SAFETY: there is one thread.
    let sum = unsafe {
        (&raw mut SET_BY_A_POINTER).write(1);
        MODE + SET_BY_A_POINTER
    };
    let all = [&SET_IN_A_TABLE].map(|it| it.load(Relaxed));
    let set = SET_BY_A_TEST.load(Relaxed) && SET_BY_FOREIGN_CODE.load(Relaxed);
    println!("{sum} {all:?} {set} {} {}", SET_BY_AN_ALIAS.load(Relaxed), WIDTH.load(Relaxed));
}
