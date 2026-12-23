// However a helper makes the reference, a later step can write where it leads.
use std::cell::{Cell, UnsafeCell};
use std::mem::ManuallyDrop;
use std::rc::Rc;

static mut BYTE: u8 = 1;

#[mordant::requires(n > 0)] //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved //~ not proved
fn positive(n: u8) -> u8 {
    9 / n
}

fn in_rc(it: &Rc<UnsafeCell<u8>>) -> &u8 {
    unsafe { &*it.get() }
}

pub fn from_rc(it: &Rc<UnsafeCell<u8>>, callback: fn()) -> u8 {
    let n = in_rc(it);
    assert!(*n > 0);
    callback();
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}

fn at(address: usize) -> &'static u8 {
    unsafe { &*(address as *const u8) }
}

pub fn from_address(address: &usize, callback: fn()) -> u8 {
    let n = at(*address);
    assert!(*n > 0);
    callback();
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}

fn in_static(_: &u8) -> &u8 {
    unsafe { &*&raw const BYTE }
}

pub fn from_static(callback: fn()) -> u8 {
    let n = in_static(&1);
    assert!(*n > 0);
    callback();
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}

pub fn from_cell(slot: &Cell<&u8>, fill: fn(&Cell<&u8>), byte: &mut u8) -> u8 {
    fill(slot);
    assert!(*slot.get() > 0);
    *byte = 0;
    positive(*slot.get()) //~ `requires` of `positive` may not hold //~ counterexample
}

pub fn to_parameter(address: usize, byte: &mut u8) -> u8 {
    let n = at(address);
    assert!(*n > 0);
    *byte = 0;
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}

pub fn to_heap(address: usize, mut bytes: Vec<u8>) -> u8 {
    let n = at(address);
    assert!(*n > 0);
    bytes[0] = 0;
    positive(*n) //~ `requires` of `positive` may not hold //~ counterexample
}

fn detached(byte: &u8) -> &'static u8 {
    unsafe { &*(byte as *const u8) }
}

pub fn to_local(mut byte: u8) -> u8 {
    let n = detached(&byte);
    assert!(*n > 0);
    byte = 0;
    positive(*n) + byte //~ `requires` of `positive` may not hold //~ counterexample
}

fn bytes_of(number: &u32) -> &'static [u8; 4] {
    unsafe { &*(number as *const u32).cast() }
}

pub fn to_local_as_bytes(mut number: u32) -> u32 {
    let bytes = bytes_of(&number);
    assert!(bytes[0] > 0);
    number = 0;
    u32::from(positive(bytes[0])) + number //~ `requires` of `positive` may not hold //~ counterexample
}

fn pair_in(bytes: &[u8]) -> &'static (u8, u16) {
    unsafe { &*bytes.as_ptr().cast() }
}

pub fn to_bytes_as_pair(mut bytes: Vec<u8>) -> u8 {
    let pair = pair_in(&bytes);
    assert!(pair.0 > 0);
    bytes.fill(0);
    positive(pair.0) //~ `requires` of `positive` may not hold //~ counterexample
}

#[mordant::trusted("a view")]
#[mordant::ensures(true)]
fn in_cell(it: &Cell<u8>) -> &u8 {
    unsafe { &*it.as_ptr() }
}

#[mordant::ensures(true)]
pub fn proved_from_cell(it: &Cell<u8>) -> u8 {
    let n = in_cell(it); //~ not supported by `prove`: a call that may make a reference from a pointer or an `UnsafeCell`
    it.set(0);
    *n
}

#[mordant::trusted("a view")]
#[mordant::ensures(true)]
fn in_manually_drop(it: &ManuallyDrop<UnsafeCell<u8>>) -> &u8 {
    unsafe { &*it.get() }
}

#[mordant::ensures(true)]
pub fn proved_from_manually_drop(it: &ManuallyDrop<UnsafeCell<u8>>) -> u8 {
    *in_manually_drop(it) //~ not supported by `prove`: a call that may make a reference from a pointer or an `UnsafeCell`
}
