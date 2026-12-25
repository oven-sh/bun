// edition:2024
#![allow(improper_ctypes, freed_while_borrowed, mordant_errors, mordant_duplication)]

use std::cell::Cell;
use std::sync::{Mutex, mpsc::Sender};

mod os {
    #[derive(Clone, Copy)]
    pub struct Handle(i32);
    pub struct Failure(pub Handle);
    impl Handle {
        pub fn error(self) -> u8 {
            if self.0 < 0 { 5 } else { 0 }
        }
    }
    pub fn open() -> Result<Handle, Failure> {
        step().map(|()| Handle(3))
    }
    pub fn open_or_error() -> Handle {
        Handle(-1)
    }
    pub fn close(_: Handle) {}
    pub fn sync(handle: Handle) -> Result<(), Failure> {
        step().map_err(|_| Failure(handle))
    }
    pub fn step() -> Result<(), Failure> {
        std::env::args().nth(1).map(drop).ok_or(Failure(Handle(-1)))
    }
}
use os::{Failure, Handle, step};

struct Owned(Handle);

impl Drop for Owned {
    fn drop(&mut self) {
        os::close(self.0);
    }
}

fn reopen() -> Result<Handle, Failure> {
    step()?;
    os::open()
}

// Flagged: it has no owner yet.
fn owned_too_late() -> Result<Owned, Failure> {
    let handle = reopen()?;
    os::sync(handle)?;
    Ok(Owned(handle))
}

// Flagged.
fn opened_again(slot: &mut Option<Handle>) -> Result<(), Failure> {
    loop {
        *slot = Some(os::open()?);
        if step().is_ok() {
            return Ok(());
        }
    }
}

fn look1(handle: Handle) -> u8 {
    look2(handle)
}
fn look2(handle: Handle) -> u8 {
    look3(handle)
}
fn look3(handle: Handle) -> u8 {
    look4(handle)
}
fn look4(handle: Handle) -> u8 {
    look5(handle)
}
fn look5(handle: Handle) -> u8 {
    look6(handle)
}
fn look6(handle: Handle) -> u8 {
    look7(handle)
}
fn look7(handle: Handle) -> u8 {
    look8(handle)
}
fn look8(handle: Handle) -> u8 {
    handle.error()
}

macro_rules! hands_back {
    ($($name:ident $next:ident)*) => {
        $(fn $name(handle: Handle) -> Handle { $next(handle) })*
    };
}

hands_back!(b1 b2 b2 b3 b3 b4 b4 b5 b5 b6 b6 b7 b8 b9 b9 b10);

fn b7(handle: Handle) -> Handle {
    if let Ok(other) = reopen() {
        os::close(other);
    }
    b8(handle)
}

fn b10(handle: Handle) -> Handle {
    handle
}

// That this returns what it opens is known once `b7` is, which is after `reopen` is.
fn open_handed_back() -> Result<Handle, Failure> {
    Ok(b1(os::open()?))
}

// Flagged.
fn handed_back_too_late() -> Result<Owned, Failure> {
    let handle = open_handed_back()?;
    os::sync(handle)?;
    Ok(Owned(handle))
}

// Flagged: the end of the chain is too far from here, and near to the function below.
fn looked_at_from_far() -> Result<Owned, Failure> {
    let handle = os::open()?;
    look1(handle);
    step()?;
    Ok(Owned(handle))
}

// Fine.
fn looked_at_from_near() -> Result<Owned, Failure> {
    let owned = Owned(reopen()?);
    look7(owned.0);
    let handle = reopen()?;
    look7(handle);
    Ok(Owned(handle))
}

// Fine.
fn closed_on_error() -> Result<Owned, Failure> {
    let handle = os::open()?;
    step().inspect_err(|_| os::close(handle))?;
    Ok(Owned(handle))
}

// Fine: the two tests go together.
fn kept_or_closed(kept: &mut Vec<Owned>, keep: u8) -> Result<(), Failure> {
    let handle = os::open()?;
    if let 1 = keep {
        kept.push(Owned(handle));
    }
    if keep != 1 {
        os::close(handle);
    }
    Ok(())
}

// Fine.
fn closed_before_opened_again(slot: &mut Option<Handle>) -> Result<(), Failure> {
    loop {
        slot.take().map(os::close);
        *slot = Some(os::open()?);
    }
}

// Fine: there is nothing to close.
fn error_in_handle() -> Result<Owned, u8> {
    let handle = os::open_or_error();
    if handle.error() != 0 {
        return Err(handle.error());
    }
    Ok(Owned(handle))
}

// Fine: the caller gets it with the error, or the process ends.
fn given_back(stop: bool) -> Result<Owned, (Handle, Failure)> {
    let Ok(handle) = os::open() else { std::process::exit(1) };
    if stop {
        std::process::abort();
    }
    step().map_err(|it| (handle, it))?;
    Ok(Owned(handle))
}

fn shared_or_new(shared: &(Option<Handle>, u32)) -> Result<Handle, Failure> {
    shared.0.map_or_else(os::open, Ok)
}

// Fine: it can be someone else's.
fn borrowed(shared: &(Option<Handle>, u32)) -> Result<(), Failure> {
    os::sync(shared_or_new(shared)?)
}

struct Sink(u32, *const Sink);

unsafe extern "C" {
    safe fn watch(sink: *const Sink);
    safe fn give(sink: *mut Sink) -> bool;
}

impl Sink {
    fn release(_: *const Sink) {}

    fn create() -> *mut Sink {
        let this = Box::into_raw(Box::new(Sink(1, std::ptr::null())));
        unsafe { (*this).1 = this };
        this
    }
}

// Flagged: a pointer to itself is not an owner.
fn used_if_ready(ready: bool) {
    let sink = Sink::create();
    if ready {
        Sink::release(sink);
    }
}

// Flagged: only lent, as the end shows.
fn lent() -> Result<(), Failure> {
    let sink = Sink::create();
    watch(sink);
    step()?;
    Sink::release(sink);
    Ok(())
}

// Fine: released if it is refused, and not ours after that.
fn given() -> Result<(), Failure> {
    let sink = Sink::create();
    if !give(sink) {
        Sink::release(sink);
    }
    step()
}

// Fine: under a lock, in a channel, in pieces.
fn out_of_sight(kept: &Mutex<Vec<*mut Sink>>, to: &Sender<*mut Sink>) -> [u8; 8] {
    kept.lock().unwrap().push(Sink::create());
    let _ = to.send(Sink::create());
    (Sink::create() as u64).to_ne_bytes()
}

// Fine: each one points to the last one.
fn linked(head: &mut *const Sink) {
    loop {
        *head = Box::into_raw(Box::new(Sink(1, *head)));
    }
}

struct Defer<F: Fn()>(F);

impl<F: Fn()> Drop for Defer<F> {
    fn drop(&mut self) {
        (self.0)()
    }
}

// Fine: the guard is there first.
fn guarded() -> Result<(), Failure> {
    let slot = Cell::new(std::ptr::null_mut());
    let _guard = Defer(|| Sink::release(slot.get()));
    slot.set(Sink::create());
    step()
}

fn main() {}
