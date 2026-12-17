// A function whose signature and body repeat another function's is one
// helper written twice; anything that differs in type or shape is not.

pub fn clamp_add(base: u32, delta: u32, limit: u32) -> u32 {
    let sum = base.saturating_add(delta);
    if sum > limit { limit } else { sum }
}

// Flagged: `clamp_add` again with the parameters renamed.
pub fn bounded_sum(a: u32, b: u32, max: u32) -> u32 {
    let total = a.saturating_add(b);
    if total > max { max } else { total }
}

// Fine: same shape, but the parameters are `u64`, so the signature differs.
pub fn clamp_add_wide(base: u64, delta: u64, limit: u64) -> u64 {
    let sum = base.saturating_add(delta);
    if sum > limit { limit } else { sum }
}

// Fine: one operator differs.
pub fn clamp_add_inclusive(base: u32, delta: u32, limit: u32) -> u32 {
    let sum = base.saturating_add(delta);
    if sum >= limit { limit } else { sum }
}

pub struct Row {
    cells: Vec<u32>,
    pad: u32,
}

pub struct Column {
    cells: Vec<u32>,
    pad: u32,
}

impl Row {
    pub fn extent(&self) -> u32 {
        self.cells.iter().sum::<u32>() + self.pad * 2 + 1
    }

    // Flagged: the same computation as `extent` on the same type.
    pub fn footprint(&self) -> u32 {
        self.cells.iter().sum::<u32>() + self.pad * 2 + 1
    }

    // Fine: too small to compare (under `reimplemented-helper-min-statements`).
    pub fn pad(&self) -> u32 {
        self.pad
    }

    // Fine: an accessor as small as `pad`.
    pub fn margin(&self) -> u32 {
        self.pad
    }
}

impl Column {
    // Fine: spelled like `Row::extent`, but `self` is a `Column`, so the
    // signatures differ and the field reads are of another type.
    pub fn extent(&self) -> u32 {
        self.cells.iter().sum::<u32>() + self.pad * 2 + 1
    }
}

pub trait Resize {
    fn grow(&self, from: u32, to: u32) -> u32;
    fn shrink(&self, from: u32, to: u32) -> u32;
}

impl Row {
    fn remap(&self, from: u32, to: u32) -> u32 {
        if to > from {
            self.pad + (to - from)
        } else {
            self.pad.saturating_sub(from - to)
        }
    }
}

// Fine: the trait obliges the impl to define both, and each already forwards
// to the one shared helper, so there is no copy to delete.
impl Resize for Row {
    fn grow(&self, from: u32, to: u32) -> u32 {
        self.remap(from.min(to), to.max(from)) + self.cells.len() as u32
    }
    fn shrink(&self, from: u32, to: u32) -> u32 {
        self.remap(from.min(to), to.max(from)) + self.cells.len() as u32
    }
}

pub fn low_third((lo, _): (u32, u32), bias: u32) -> u32 {
    let v = lo.saturating_mul(3).saturating_add(bias);
    if v > 255 { 255 } else { v }
}

// Fine: the same body over the other half of the pair. The parameter
// patterns differ, so `hi` is not `lo` renamed.
pub fn high_third((_, hi): (u32, u32), bias: u32) -> u32 {
    let v = hi.saturating_mul(3).saturating_add(bias);
    if v > 255 { 255 } else { v }
}

// Flagged: destructures the same half as `low_third`.
pub fn first_third((first, _): (u32, u32), k: u32) -> u32 {
    let n = first.saturating_mul(3).saturating_add(k);
    if n > 255 { 255 } else { n }
}

pub struct Extent {
    pub start: u32,
    pub end: u32,
}

pub fn lead(Extent { start, .. }: Extent, pad: u32) -> u32 {
    start.saturating_sub(pad).saturating_mul(2).min(4096) / 8 + pad * 2
}

// Fine: reads the other field of `Extent` through a pattern of the same
// shape, so `end` is not `start` renamed.
pub fn trail(Extent { end, .. }: Extent, pad: u32) -> u32 {
    end.saturating_sub(pad).saturating_mul(2).min(4096) / 8 + pad * 2
}

pub trait Near {
    fn step(&self) -> u32;
}

pub trait Far {
    fn step(&self) -> u32;
}

pub fn walk_near<T: Near>(t: &T, from: u32, budget: u32) -> u32 {
    let hop = t.step().max(1);
    from.saturating_add(hop.saturating_mul(budget)) / hop + 1
}

// Fine: `t.step()` is `Far::step` here and `Near::step` above; the bound is
// part of the signature, so the two are different functions spelled alike.
pub fn walk_far<T: Far>(t: &T, from: u32, budget: u32) -> u32 {
    let hop = t.step().max(1);
    from.saturating_add(hop.saturating_mul(budget)) / hop + 1
}

pub fn doubled_evens(xs: &[u32]) -> Vec<u32> {
    xs.iter().filter(|x| **x % 2 == 0).map(|x| x * 2).collect()
}

// Flagged: the copy of `doubled_evens`, closures included.
pub fn twice_the_evens(values: &[u32]) -> Vec<u32> {
    values
        .iter()
        .filter(|v| **v % 2 == 0)
        .map(|v| v * 2)
        .collect()
}

// Fine: the second closure differs.
pub fn tripled_evens(xs: &[u32]) -> Vec<u32> {
    xs.iter().filter(|x| **x % 2 == 0).map(|x| x * 3).collect()
}

mod first {
    pub enum Indent {
        None,
        Spaces(u32),
    }

    pub fn indent(width: u32, limit: u32) -> Indent {
        if width == 0 || limit == 0 { Indent::None } else { Indent::Spaces(width.min(limit) + 1) }
    }
}

mod second {
    pub enum Indent {
        None,
        Spaces(u32),
    }

    // Flagged: the type is a copy too.
    pub fn indent(width: u32, limit: u32) -> Indent {
        if width == 0 || limit == 0 { Indent::None } else { Indent::Spaces(width.min(limit) + 1) }
    }
}

mod third {
    pub enum Indent {
        None,
        Spaces(u32),
        Tab,
    }

    // Fine: another type of the same name.
    pub fn indent(width: u32, limit: u32) -> Indent {
        if width == 0 || limit == 0 { Indent::None } else { Indent::Spaces(width.min(limit) + 1) }
    }
}

const READ_LIMIT: u32 = 64;
const WRITE_LIMIT: u32 = 64;

pub fn read_size(wanted: u32, used: u32) -> u32 {
    wanted.saturating_sub(used).min(READ_LIMIT) / 8 * 8 + used % 8
}

// Fine: another constant, though it has the same value.
pub fn write_size(wanted: u32, used: u32) -> u32 {
    wanted.saturating_sub(used).min(WRITE_LIMIT) / 8 * 8 + used % 8
}

pub fn depth(n: u32) -> u32 {
    if n < 2 { n } else { depth(n / 2) + n % 2 + 1 }
}

// Flagged: each of the two calls itself.
pub fn height(n: u32) -> u32 {
    if n < 2 { n } else { height(n / 2) + n % 2 + 1 }
}

// Flagged: the trait needs the other one.
pub fn widen(row: &Row, from: u32, to: u32) -> u32 {
    row.remap(from.min(to), to.max(from)) + row.cells.len() as u32
}

fn main() {}

macro_rules! mix {
    ($x:expr, $n:literal) => {{
        let a = $x.wrapping_mul(3) ^ $n;
        let b = a.rotate_left(5) + 1;
        b / 7 + (a & 3)
    }};
}

static TABLE: [u32; 2] = [10, 20];

// Fine: each name in these two modules stands for something else.
mod left {
    thread_local! { static DEPTH: std::cell::Cell<u32> = const { std::cell::Cell::new(0) }; }
    const HOOK: fn(u32) -> u32 = |x| x + 1;
    const SLOT: &u32 = &super::TABLE[0];
    pub struct Id(u32);
    impl std::fmt::Display for Id {
        fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { write!(f, "a{}", self.0) }
    }
    pub struct Inner(u8);
    pub struct Outer(Inner);
    #[repr(u8)]
    pub enum Tag { A, B }
    fn visit<T: ?Sized>(_: &T) -> u32 { 1 }

    pub fn enter(x: u32) -> u32 { DEPTH.get() + mix!(x, 1) }
    pub fn hooked(x: u32) -> u32 { HOOK(mix!(x, 2)) }
    pub fn slot(x: u32) -> u32 { mix!(x, 3) + *SLOT }
    pub fn show(x: u32) -> String { Id(mix!(x, 4)).to_string() }
    pub fn outer(x: u32) -> u32 { mix!(x, 5) + size_of::<Outer>() as u32 }
    pub fn tag(x: u32) -> u32 { mix!(x, 6) + size_of::<Tag>() as u32 }
    pub fn visited(x: u32, it: &dyn Fn()) -> u32 { mix!(x, 7) + visit(it) }
}

mod right {
    thread_local! { static DEPTH: std::cell::Cell<u32> = const { std::cell::Cell::new(9) }; }
    const HOOK: fn(u32) -> u32 = |x| x * 2;
    const SLOT: &u32 = &super::TABLE[1];
    pub struct Id(u32);
    impl std::fmt::Display for Id {
        fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result { write!(f, "b{}", self.0) }
    }
    pub struct Inner(u64);
    pub struct Outer(Inner);
    #[repr(u32)]
    pub enum Tag { A, B }
    fn visit<T: ?Sized>(_: &T) -> u32 { 2 }

    pub fn enter(x: u32) -> u32 { DEPTH.get() + mix!(x, 1) }
    pub fn hooked(x: u32) -> u32 { HOOK(mix!(x, 2)) }
    pub fn slot(x: u32) -> u32 { mix!(x, 3) + *SLOT }
    pub fn show(x: u32) -> String { Id(mix!(x, 4)).to_string() }
    pub fn outer(x: u32) -> u32 { mix!(x, 5) + size_of::<Outer>() as u32 }
    pub fn tag(x: u32) -> u32 { mix!(x, 6) + size_of::<Tag>() as u32 }
    pub fn visited(x: u32, it: &dyn Fn()) -> u32 { mix!(x, 7) + visit(it) }
}

struct Guard<const N: u32>(u32);
impl<const N: u32> Drop for Guard<N> {
    fn drop(&mut self) { std::hint::black_box(N + self.0); }
}
fn total(rows: &[&[u8]]) -> u32 { rows.iter().map(|it| it.len() as u32).sum() }
const TRACE: bool = false;

// Fine: the two of each pair differ.
pub fn guard_1(x: u32) -> u32 { let _guard = Guard::<1>(x); mix!(x, 8) }
pub fn guard_2(x: u32) -> u32 { let _guard = Guard::<2>(x); mix!(x, 8) }
pub fn abi_1(x: u32, f: fn(u32) -> u32) -> u32 { f(mix!(x, 9)) }
pub fn abi_2(x: u32, f: extern "C" fn(u32) -> u32) -> u32 { f(mix!(x, 9)) }
pub fn boxed_1(x: u32, _f: Box<dyn Fn(u8)>) -> u32 { mix!(x, 10) }
pub fn boxed_2(x: u32, _f: Box<dyn Fn(u16)>) -> u32 { mix!(x, 10) }
pub fn rows_1(x: u32) -> u32 { mix!(x, 11) + total(&[&[0; 4], &[1; 2]]) }
pub fn rows_2(x: u32) -> u32 { mix!(x, 11) + total(&[&[0; 16], &[1; 9]]) }
#[track_caller]
pub fn line_1(x: u32) -> u32 { mix!(x, 12) + std::panic::Location::caller().line() }
pub fn line_2(x: u32) -> u32 { mix!(x, 12) + std::panic::Location::caller().line() }
pub unsafe fn safe_1(x: u32) -> u32 { mix!(x, 13) }
pub fn safe_2(x: u32) -> u32 { mix!(x, 13) }
pub fn traced_1(x: u32) -> u32 { if TRACE { return 7; } mix!(x, 14) }
pub fn traced_2(x: u32) -> u32 { if TRACE { std::process::abort(); } mix!(x, 14) }
pub fn gated_1(x: u32) -> u32 { #[cfg(any())] return 1; mix!(x, 15) }
pub fn gated_2(x: u32) -> u32 { #[cfg(any())] return 2; mix!(x, 15) }
pub fn long_1(x: u32) -> u32 { mix!(x, 16) + "a text that is longer than the part of it that the records keep: 1".len() as u32 }
pub fn long_2(x: u32) -> u32 { mix!(x, 16) + "a text that is longer than the part of it that the records keep: 2".len() as u32 }

// Fine: a foreign caller needs both.
#[unsafe(no_mangle)]
pub fn hook_1(x: u32) -> u32 { mix!(x, 17) }
#[unsafe(no_mangle)]
pub fn hook_2(x: u32) -> u32 { mix!(x, 17) }

// Flagged: the second of each pair.
pub fn same_text_1(x: u32) -> u32 { mix!(x, 18) + "a text that is longer than the part of it that the records keep: 3".len() as u32 }
pub fn same_text_2(y: u32) -> u32 { mix!(y, 18) + "a text that is longer than the part of it that the records keep: 3".len() as u32 }
pub fn same_dyn_1(x: u32, f: &dyn Fn(u32) -> u32) -> u32 { f(mix!(x, 19)) }
pub fn same_dyn_2(x: u32, f: &dyn Fn(u32) -> u32) -> u32 { f(mix!(x, 19)) }
pub fn same_cfg_1(x: u32) -> u32 { #[cfg(any())] return 1; mix!(x, 20) }
pub fn same_cfg_2(x: u32) -> u32 { #[cfg(any())] return 1; mix!(x, 20) }

const MODE: u8 = 0;

// Fine: they differ in an arm that the constant rules out.
pub fn mode_1(x: u32) -> u32 { match MODE { 0 => mix!(x, 22), _ => 1 } }
pub fn mode_2(x: u32) -> u32 { match MODE { 0 => mix!(x, 22), _ => 2 } }

const LOW: u32 = 1;
const HIGH: u32 = 2;

// Flagged: the second. No branch is ruled out.
pub fn pick_1(x: u32) -> u32 { let a = if x > 3 { LOW } else { HIGH }; mix!(x, 23) + a }
pub fn pick_2(y: u32) -> u32 { let b = if y > 3 { LOW } else { HIGH }; mix!(y, 23) + b }

mod outer_1 {
    pub struct Inner(pub u8);
    pub struct Wrap(pub Inner);
    pub fn unwrap(x: u32, it: Wrap) -> u32 { mix!(x, 21) + u32::from(it.0.0) }
}

mod outer_2 {
    pub struct Inner(pub u8);
    pub struct Wrap(pub Inner);
    // Flagged: both types are copies.
    pub fn unwrap(x: u32, it: Wrap) -> u32 { mix!(x, 21) + u32::from(it.0.0) }
}
