// A number that only holds a few constants and is only tested against them.
#![allow(dead_code, stringly_error)]

use std::cell::Cell;
use std::sync::atomic::{AtomicI8, AtomicU8, Ordering};

fn input() -> u8 {
    std::env::args().count() as u8
}

// Flagged: a field, through a parameter and a result.
struct Item {
    checked: u8,
}
fn item(n: u8) -> Item {
    Item { checked: if n > 3 { 2 } else { 0 } }
}
fn check(it: &mut Item) {
    it.checked = 1;
}
fn checked(it: &Item) -> u8 {
    it.checked
}
fn mark(state: u8) -> &'static str {
    match state {
        0 => "",
        1 => "[ ]",
        _ => "[x]",
    }
}

// Flagged: named constants that are put in order.
const LOW: u8 = 1;
const HIGH: u8 = 2;
fn precedence(n: u8) -> u8 {
    if n > 3 { HIGH } else { LOW }
}
fn binds(a: u8, b: u8) -> bool {
    precedence(a) < precedence(b) || precedence(a) == HIGH
}

// Flagged: a parameter that each caller gives a constant.
fn side(which: usize) -> u8 {
    if which == 0 { input() } else { 9 }
}

// Flagged: inside an `Option`, a `Result`, a tuple, a cell, a closure and an atomic.
fn optional(n: u8) -> Option<i32> {
    match n {
        0 => None,
        1 => Some(-1),
        _ => Some(1),
    }
}
fn fallible(n: u8) -> Result<u8, String> {
    if n == 0 { Err(String::new()) } else if n == 1 { Ok(4) } else { Ok(6) }
}
fn paired(n: u8) -> (u8, u8) {
    if n == 0 { (7, n) } else { (8, n) }
}
struct Shared {
    phase: Cell<u8>,
}
static SUPPORT: AtomicI8 = AtomicI8::new(0);
fn wrapped(n: u8) -> Result<bool, String> {
    let shared = Shared { phase: Cell::new(0) };
    shared.phase.set(1);
    SUPPORT.store(if n > 1 { 1 } else { -1 }, Ordering::Relaxed);
    let family = if n > 2 { 'a' } else { 'b' };
    let is_first = || family == 'a';
    Ok(optional(n) == Some(1)
        && fallible(n)? == 4
        && paired(n).0 == 7
        && shared.phase.get() == 1
        && SUPPORT.load(Ordering::Relaxed) == 0
        && is_first())
}

// Flagged: through the method of a trait.
trait Sink {
    fn put(&self, how: u8) -> bool;
}
struct Plain;
impl Sink for Plain {
    fn put(&self, how: u8) -> bool {
        how == 1
    }
}
fn feed(to: &dyn Sink) -> bool {
    to.put(1) || to.put(2)
}

// Fine: computed with.
fn width(n: u8) -> usize {
    if n > 127 { 2 } else { 1 }
}
fn advance(at: usize, n: u8) -> usize {
    if width(n) == 1 { at } else { at + width(n) }
}

// Fine: a copy of what is computed with.
fn is_narrow(width: usize) -> bool {
    width == 1
}

// Fine: an index, a length, output.
fn used(n: u8, list: &[u8]) -> String {
    let at = if n > 1 { 0 } else { 1 };
    let len = if n > 1 { 8 } else { 16 };
    let code = if n > 1 { 200 } else { 404 };
    let all = at == 0 || len == 8 || code == 200;
    format!("{} {} {code} {all}", list[at], Vec::<u8>::with_capacity(len).len())
}

// Fine: handed to code that takes any number.
fn any(n: u8) -> bool {
    n == 3
}
fn handed(n: u8) -> bool {
    let kind = if n > 1 { 0 } else { 1 };
    kind == 0 && any(kind) && any(input())
}

// Fine: not every value is a constant.
struct Open {
    by_input: u8,
    by_borrow: u8,
    by_cell: Cell<u8>,
    by_sum: u8,
}
fn lend(it: &Cell<u8>) {
    it.set(input());
}
fn open(n: u8) -> bool {
    let mut it = Open { by_input: 0, by_borrow: 0, by_cell: Cell::new(0), by_sum: 0 };
    (it.by_input, it.by_borrow, it.by_sum) = (1, 1, 1);
    it.by_cell.set(1);
    it.by_input = n;
    let _ = std::mem::replace(&mut it.by_borrow, n);
    lend(&it.by_cell);
    it.by_sum += 1;
    it.by_input == 1 || it.by_borrow == 1 || it.by_cell.get() == 1 || it.by_sum == 1
}
struct Lent {
    by_result: Cell<u8>,
    by_field: Cell<u8>,
    by_choice: Cell<u8>,
    by_option: Cell<u8>,
}
struct Holder<'a>(&'a Cell<u8>);
impl Lent {
    fn lend(&self) -> &Cell<u8> {
        &self.by_result
    }
}
fn lent(n: u8) -> bool {
    let zero = || Cell::new(0);
    let it = Lent { by_result: Cell::new(0), by_field: Cell::new(0), by_choice: Cell::new(0), by_option: Cell::new(0) };
    it.by_result.set(1);
    it.by_field.set(1);
    it.by_choice.set(1);
    it.by_option.set(1);
    it.lend().set(n);
    Holder(&it.by_field).0.set(n);
    let other = zero();
    let chosen = if n > 1 { &it.by_choice } else { &other };
    chosen.set(n);
    if let Some(cell) = Some(&it.by_option) {
        cell.set(n);
    }
    it.by_result.get() == 1 || it.by_field.get() == 1 || it.by_choice.get() == 1 || it.by_option.get() == 1
}
static COUNT: AtomicU8 = AtomicU8::new(0);
fn counted() -> bool {
    COUNT.store(1, Ordering::Relaxed);
    COUNT.fetch_add(1, Ordering::Relaxed);
    COUNT.load(Ordering::Relaxed) == 1
}
fn changed_by_closure(n: u8) -> bool {
    let mut state = if n > 1 { 0 } else { 1 };
    let mut set = || state = input();
    set();
    state == 0
}
fn error_is_not_the_value(n: u8) -> Result<u8, u8> {
    if n > 1 { Err(n) } else { Ok(1) }
}
fn reads_error(n: u8) -> bool {
    let code = match error_is_not_the_value(n) {
        Ok(_) => 0,
        Err(it) if it > 9 => it,
        Err(_) => 1,
    };
    code == 0
}
fn tuple_from_elsewhere(n: u8) -> bool {
    let (sum, _) = if n > 2 { (0, false) } else if n > 1 { (1, true) } else { n.overflowing_add(1) };
    sum == 0
}

// Fine: something else calls the function, lays the type out or makes it from bytes.
fn pointed_to(how: u8) -> bool {
    how == 1
}
extern "C" fn called_from_c(how: u8) -> bool {
    how == 1
}
#[repr(C)]
struct Wire {
    tag: u8,
}
struct Punned {
    tag: u8,
}
struct Inside {
    tag: u8,
}
struct Around([Inside; 1]);
union Either {
    small: u8,
    large: u16,
}
fn overlaid(n: u8) -> bool {
    let around: Around = unsafe { std::mem::transmute(n) };
    let inside = [Inside { tag: 0 }, Inside { tag: 1 }];
    let either = [Either { small: 0 }, Either { small: 1 }, Either { large: n.into() }];
    inside.iter().chain(&around.0).any(|it| it.tag == 0) && unsafe { either[2].small == 0 }
}
struct Handed(u8);
fn dictated(n: u8) -> bool {
    let punned: Punned = unsafe { std::mem::transmute(n) };
    let all = [Punned { tag: 0 }, Punned { tag: 1 }, punned];
    let handed = [Some(n).map(Handed), Some(Handed(0)), Some(Handed(1))];
    pointed_to(1)
        && pointed_to(2)
        && Some(n).is_some_and(pointed_to)
        && called_from_c(1)
        && called_from_c(2)
        && [Wire { tag: 0 }, Wire { tag: 1 }].iter().any(|it| it.tag == 0)
        && all.iter().any(|it| it.tag == 0)
        && handed.iter().flatten().any(|it| it.0 == 0)
}
trait Generic {
    type How;
    fn put(how: Self::How) -> bool;
}
impl Generic for Plain {
    type How = u8;
    fn put(how: u8) -> bool {
        how == 1
    }
}
fn put_any<T: Generic>(how: T::How) -> bool {
    T::put(how)
}

// Fine: another build has another value.
fn by_build(n: u8) -> bool {
    let level = if n > 1 { 0 } else { cfg!(feature = "loud") as u8 };
    level == 0
}

// Fine: one value, no test, or only an assertion.
fn quiet(n: u8) -> bool {
    let one = if n > 1 { 5 } else { 5 };
    let _untested = if n > 1 { 1 } else { 2 };
    let canary = if n > 1 { 0xAA } else { 0 };
    assert!(canary == 0xAA);
    one == 5
}

fn main() {
    let (n, mut it) = (input(), item(input()));
    check(&mut it);
    let _ = (mark(checked(&it)), binds(n, n), side(0), side(1), wrapped(n), feed(&Plain));
    let _ = (advance(0, n), is_narrow(width(n)), used(n, &[n]), handed(n), open(n), counted());
    let _ = (changed_by_closure(n), reads_error(n), tuple_from_elsewhere(n), dictated(n));
    let _ = (<Plain as Generic>::put(1), <Plain as Generic>::put(2), put_any::<Plain>(n));
    let _ = (by_build(n), quiet(n), lent(n), overlaid(n));
}

// Flagged: tested by the exchange.
static ENABLED: AtomicU8 = AtomicU8::new(0);
fn enable() -> bool {
    ENABLED.store(2, Ordering::Relaxed);
    matches!(ENABLED.compare_exchange(0, 1, Ordering::Relaxed, Ordering::Relaxed), Ok(_))
}

// Flagged, with the values that the cast makes.
struct Letter(char);
fn letters(n: u8) -> bool {
    let byte = if n > 1 { b'a' } else { b'b' };
    [Letter(byte as char), Letter('a'), Letter('c')].iter().any(|it| it.0 == 'a')
}

// Fine: one value.
struct Cast {
    by_cast: char,
    by_from: char,
    by_default: char,
    by_sign: u8,
}
fn cast(byte: u8, signed: i32) -> bool {
    let (by_cast, by_from, by_sign) = (byte as char, char::from(byte), signed as u8);
    let all = [
        Cast { by_cast, by_from, by_default: Default::default(), by_sign },
        Cast { by_cast: 'a', by_from: 'a', by_default: '\0', by_sign: 255 },
    ];
    all.iter().any(|it| it.by_cast == 'a' || it.by_from == 'a' || it.by_default == 'a' || it.by_sign == 1)
}

// Fine: the cell has another holder.
fn toggle(flag: &Cell<u8>) {
    if flag.get() == 1 { flag.set(2) } else { flag.set(1) }
}
struct Toggle<'a>(&'a Cell<u8>);
fn toggle_field(it: &Toggle<'_>) {
    if it.0.get() == 1 { it.0.set(2) } else { it.0.set(1) }
}
fn toggle_capture() {
    let flag = Cell::new(input());
    let toggle = || {
        let now = flag.get();
        if now == 1 { flag.set(2) } else { flag.set(1) }
    };
    toggle();
}

// Fine: something else lays the type out.
#[repr(u8)]
enum Message {
    Tag(u8),
    Empty,
}
extern "C" {
    fn fill(it: *mut Message);
}
fn filled(n: u8) -> bool {
    let mut it = if n > 1 { Message::Tag(0) } else { Message::Tag(1) };
    unsafe { fill(&mut it) };
    matches!(it, Message::Tag(0))
}

// Flagged: only this code sees the layout.
#[repr(u8)]
enum Numbered {
    Tag(u8) = 1,
    Empty = 2,
}
fn numbered(n: u8) -> bool {
    let it = if n > 1 { Numbered::Tag(0) } else { Numbered::Tag(1) };
    matches!(it, Numbered::Tag(0))
}

// Flagged: a swap of two cells that hold constants, and an item that has a value for each type.
fn swapped() -> bool {
    let (a, b) = (Cell::new(1), Cell::new(2));
    a.swap(&b);
    b.get() == 1
}
trait Coded {
    const CODE: u8;
}
impl Coded for u8 {
    const CODE: u8 = 1;
}
impl Coded for u16 {
    const CODE: u8 = 2;
}
fn coded(n: u8) -> bool {
    let code = if n > 1 { u8::CODE } else { u16::CODE };
    code == 1
}

fn more() {
    let flag = Cell::new(input());
    let _ = (toggle(&flag), toggle_field(&Toggle(&flag)), cast(b'a', -1));
}
