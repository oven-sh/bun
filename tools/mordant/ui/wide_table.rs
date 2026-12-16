// edition:2021

use std::sync::atomic::AtomicU64;

const fn counting<const N: usize>(step: u64) -> [u64; N] {
    let (mut all, mut at) = ([0; N], 0);
    while at < N {
        all[at] = at as u64 * step;
        at += 1;
    }
    all
}

static SMALL_NUMBERS: [u64; 200] = counting(1);

static NAMES: [&str; 100] = ["name"; 100];

static BEHIND_A_REFERENCE: &[u64] = &counting::<200>(1);

const READ_AT_RUN_TIME: &[u64] = &counting::<200>(1);

#[derive(Clone, Copy)]
struct Padded(u8, u64);

static PADDED: [Padded; 100] = {
    let (mut all, mut at) = ([Padded(0, 0); 100], 0);
    while at < 100 {
        all[at] = Padded(at as u8, (at as u64) << 8);
        at += 1;
    }
    all
};

struct Owner;

impl Owner {
    const TABLE: [u64; 200] = counting(1);
}

// Silent from here on.

static LARGE_NUMBERS: [u64; 200] = counting(0x0101_0101_0101_0101);

static SHORT: [u64; 100] = counting(1);

const ONLY_FOR_CONSTANTS: [u64; 200] = counting(1);
const LAST: u64 = ONLY_FOR_CONSTANTS[199];

static mut CHANGES: [u64; 200] = counting(1);

static COUNTERS: [AtomicU64; 200] = [const { AtomicU64::new(1) }; 200];

static NAMED_ELSEWHERE: &[u64] = &SMALL_NUMBERS;

#[allow(wide_table)]
static ALLOWED: [u64; 200] = counting(1);

fn main() {
    let at = std::env::args().count();
    println!("{} {} {LAST}", READ_AT_RUN_TIME[at], Owner::TABLE[at]);
}

static ZEROS: [u8; 2000] = [0; 2000];

static HANDLERS: [fn(); 300] = [main; 300];

#[no_mangle]
static READ_BY_NAME: [u64; 200] = counting(1);

static PART: &[u64] = READ_AT_RUN_TIME.split_at(10).0;

const THE_SAME: &[u64] = READ_AT_RUN_TIME;

const ONLY_MEASURED: [u64; 200] = counting(1);

pub struct Unsupported;

impl Unsupported {
    pub const TABLE: &'static [u64] = panic!("only an error where it is used");
}

// Flagged: another crate can read it.
pub struct Supported;

impl Supported {
    pub const OTHER: &'static [u64] = &counting::<300>(1);
}

fn measure() -> (usize, u64, &'static [u64]) {
    (ONLY_MEASURED.len(), ONLY_MEASURED[3], THE_SAME)
}
