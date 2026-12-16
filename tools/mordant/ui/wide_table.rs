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

// Flagged: the program calls the function that reads it.
const READ_BY_CONST_FN: [u64; 200] = counting(1);
const fn look_up(at: usize) -> u64 {
    READ_BY_CONST_FN[at]
}

// Flagged: an allowed name for it comes first.
#[allow(wide_table)]
const ALLOWED_NAME: &[u64] = OWN_NAME;
const OWN_NAME: &[u64] = &counting::<400>(1);

fn read(at: usize) -> u64 {
    look_up(at) + ALLOWED_NAME[at] + OWN_NAME[at] + ALLOWED_TABLE[at] + NAME_OF_ALLOWED[at]
}

// Flagged: nothing on the way panics.
impl Supported {
    pub const BY_VALUE: [u64; 300] = counting(1);
}

// Silent.
impl Unsupported {
    pub const IN_A_CALLEE: &'static [u64] = None::<&[u64]>.unwrap();
    pub const IN_OUR_CALLEE: [u64; 2] = unsupported();
    pub const IN_A_CHECK: u64 = {
        let mut at = 0;
        while at < 3 {
            at += 1;
        }
        [1, 2][at]
    };
}

const fn unsupported() -> [u64; 2] {
    panic!()
}

const NAME_OF_ALLOWED: &[u64] = ALLOWED_TABLE;
#[allow(wide_table)]
const ALLOWED_TABLE: &[u64] = &counting::<500>(1);

#[allow(never_set)]
static mut LENT: &mut [u64; 200] = &mut counting(1);
static BORROWS_WHAT_CHANGES: &[u64; 200] = unsafe { &*LENT };

const ONLY_FOR_THE_COMPILER: [u64; 200] = counting(1);
const fn at_build_time(at: usize) -> u64 {
    ONLY_FOR_THE_COMPILER[at]
}
static ONE: u64 = at_build_time(1);

// Flagged.
static BEHIND_A_THIN_REFERENCE: &[u64; 200] = &counting(1);

static POINTERS: [&u64; 300] = [&ONE; 300];

// Silent.
#[link_section = "__DATA,__tables"]
static IN_A_SECTION: [u64; 200] = counting(1);

extern "C" {
    static FOREIGN: u64;
}
static FOREIGN_POINTERS: [&u64; 300] = [unsafe { &FOREIGN }; 300];

include!("auxiliary/wide_table.included");

static OTHER_COUNTERS: [AtomicU64; 200] = unsafe { std::mem::transmute(counting::<200>(1)) };

enum Never {}
impl Unsupported {
    #[allow(invalid_value)]
    pub const UNREACHABLE: [u64; 2] = match unsafe { std::mem::transmute::<(), Never>(()) } {};
}
