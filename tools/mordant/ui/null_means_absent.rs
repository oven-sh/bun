// edition:2024
// A raw pointer that is null when there is nothing to point to.
#![allow(mordant_checks, mordant_enums, mordant_duplication, mordant_errors, mordant_unsafe, never_set)]

use std::alloc::{GlobalAlloc, Layout};
use std::cell::Cell;
use std::ffi::c_void;
use std::ptr::{self, NonNull};
use std::sync::atomic::{AtomicPtr, Ordering};

// Flagged: fields.
struct Link {
    next: *mut Link,
    prev: Cell<*mut Link>,
}
#[derive(Default)]
struct Chain {
    head: *mut Link,
}
enum Seat {
    Free { next: *const Seat },
    Taken,
}
struct Cursor {
    at: *const u8,
    mark: *const u8,
}
#[repr(C)]
struct Header {
    parent: *mut Header,
}
static mut LAST: *mut Link = ptr::null_mut();

impl Chain {
    fn push(&mut self, link: &mut Link) {
        link.next = self.head;
        link.prev.set(ptr::null_mut());
        self.head = link;
    }
    fn len(&self) -> usize {
        let (mut at, mut len) = (self.head, 0);
        while let Some(link) = unsafe { at.as_ref() } {
            (at, len) = (link.next, len + 1);
        }
        len
    }
    fn is_first(link: &Link) -> bool {
        NonNull::new(link.prev.get()).is_none()
    }
}
fn seats(seat: &Seat) -> (Seat, bool) {
    let is_last = matches!(seat, Seat::Free { next } if *next == ptr::null());
    (Seat::Free { next: 0 as *const Seat }, is_last)
}
fn cursor(text: Option<&u8>, old: &mut Cursor) -> Cursor {
    let mark = std::mem::take(&mut old.mark);
    if mark.addr() == 0 || old.at.is_null() {
        return Cursor { at: text.map_or(ptr::null(), ptr::from_ref), mark: &0 };
    }
    Cursor { at: &0, mark }
}
fn root(header: &Header) -> Option<Header> {
    header.parent.is_null().then_some(Header { parent: ptr::null_mut() })
}
fn has_last() -> bool {
    unsafe { !LAST.is_null() }
}

// Flagged: parameters and results, also where the null or the test is a copy away.
trait Visit {
    fn visit(&self, parent: *const u8) -> bool;
}
impl Visit for u8 {
    fn visit(&self, parent: *const u8) -> bool {
        parent.is_null()
    }
}
fn find(items: &[u8], wanted: u8) -> *const u8 {
    match items.iter().find(|&&it| it == wanted) {
        Some(it) => it,
        None => ptr::null(),
    }
}
fn find_zero(items: &[u8]) -> *const u8 {
    let found = find(items, 0);
    if !found.is_null() {
        println!("found");
    }
    found
}
fn read_or_zero(from: *const u8) -> u8 {
    unsafe { from.as_ref() }.copied().unwrap_or(0)
}
fn calls(items: &[u8]) -> bool {
    read_or_zero(find_zero(items)) == 0 && 1.visit(ptr::null())
}

// Fine: never null, or never tested in every build.
struct Settled {
    never_null: *const u8,
    never_tested: *const u8,
    tested_in_debug: *const u8,
}
fn settled(it: &Settled, to: &u8) -> Option<Settled> {
    debug_assert!(!it.tested_in_debug.is_null());
    (!it.never_null.is_null()).then_some(Settled {
        never_null: to,
        never_tested: ptr::null(),
        tested_in_debug: ptr::null(),
    })
}
fn given_tested(it: *const u8) -> bool {
    it.is_null()
}
fn given_replaced(it: *const u8) -> bool {
    it.is_null()
}
fn same(it: *const u8) -> *const u8 {
    it
}
fn followed_first(chain: &mut Chain, link: *mut Link) {
    unsafe { (*link).prev.set(ptr::null_mut()) };
    chain.head = link;
}
unsafe fn pointee_is_tested(slot: *mut *const u8) -> bool {
    unsafe { slot.replace(&0) }.is_null()
}
fn compared_with_other(it: *const u8, other: Option<&u8>) -> bool {
    it == other.map_or(ptr::null(), ptr::from_ref)
}
unsafe fn no_test_of_it() -> bool {
    compared_with_other(ptr::null(), None) && unsafe { pointee_is_tested(ptr::null_mut()) }
}
fn no_null_gets_there(items: &[u8], chain: &mut Chain) -> bool {
    let (found, mut other) = (find(items, 1), ptr::null());
    same(other);
    other = items.as_ptr();
    followed_first(chain, chain.head);
    !found.is_null() && given_tested(found) && given_replaced(other) && same(other).is_null()
}

// Fine: foreign code dictates the type.
#[repr(C)]
struct Request {
    inner: *mut Inner,
    done: Option<extern "C" fn(*mut Reply)>,
}
#[repr(C)]
struct Inner {
    name: *const u8,
}
#[repr(C)]
struct Reply {
    text: *const u8,
}
#[repr(transparent)]
struct Handle(*mut c_void);
#[repr(C)]
struct Erased {
    extra: *const u8,
}
#[repr(C)]
struct Viewed {
    entry: *const u8,
}
struct Filled {
    out: *mut c_void,
}
unsafe extern "C" {
    fn submit(request: *mut Request, handle: Handle, extra: *mut c_void) -> *mut c_void;
    fn fill(out: *mut *mut c_void);
}
extern "C" fn callback(context: *mut c_void) -> *mut c_void {
    if context.is_null() { ptr::null_mut() } else { context }
}
#[unsafe(no_mangle)]
fn exported(context: *mut c_void) -> bool {
    context.is_null()
}
unsafe fn foreign(reply: &mut Reply, handle: &Handle) -> bool {
    let mut inner = Inner { name: ptr::null() };
    let mut request = Request { inner: ptr::null_mut(), done: None };
    let mut erased = Erased { extra: ptr::null() };
    let mut filled = Filled { out: ptr::null_mut() };
    *reply = Reply { text: ptr::null() };
    unsafe {
        let viewed = submit(&mut request, Handle(ptr::null_mut()), (&raw mut erased).cast());
        let viewed = viewed.cast::<Viewed>();
        fill(&mut filled.out);
        if !(*viewed).entry.is_null() {
            (*viewed).entry = ptr::null();
        }
    }
    inner.name.is_null()
        && request.inner.is_null()
        && erased.extra.is_null()
        && filled.out.is_null()
        && reply.text.is_null()
        && handle.0.is_null()
        && callback(ptr::null_mut()).is_null()
        && exported(ptr::null_mut())
}

// Flagged: foreign code cannot tell where a field is that follows one without a fixed layout.
#[repr(C)]
struct Session {
    table: *const u8,
    chain: Chain,
    owner: *const u8,
}
extern "C" fn reopen(it: &mut Session) -> bool {
    let was_open = it.table.is_null() || it.owner.is_null();
    *it = Session { table: ptr::null(), chain: Chain::default(), owner: ptr::null() };
    was_open
}

// Fine: a trait of another crate, a use as a value, a macro, a union.
struct Empty;
unsafe impl GlobalAlloc for Empty {
    unsafe fn alloc(&self, _: Layout) -> *mut u8 {
        ptr::null_mut()
    }
    unsafe fn dealloc(&self, block: *mut u8, _: Layout) {
        assert!(block.is_null());
    }
}
fn as_value(it: *const u8) -> bool {
    it.is_null()
}
fn called_by_macro(it: *const u8) -> bool {
    it.is_null()
}
macro_rules! declare {
    () => {
        struct Declared(*const u8);
        fn declared() -> bool {
            called_by_macro(ptr::null())
        }
    };
}
declare!();
union Either {
    pointer: *const u8,
    number: usize,
}
unsafe fn dictated(layout: Layout) -> bool {
    let test: fn(*const u8) -> bool = as_value;
    unsafe {
        Empty.dealloc(ptr::null_mut(), layout);
        Empty.alloc(layout).is_null()
            && as_value(ptr::null())
            && test(&0)
            && Declared(ptr::null()).0.is_null()
            && Either { pointer: ptr::null() }.pointer.is_null()
    }
}

// Fine: atomics.
struct Shared {
    atomic: AtomicPtr<u8>,
    seen_as_atomic: *mut u8,
}
unsafe fn shared(it: &mut Shared) -> bool {
    *it = Shared { atomic: AtomicPtr::new(ptr::null_mut()), seen_as_atomic: ptr::null_mut() };
    unsafe { AtomicPtr::from_ptr(&raw mut it.seen_as_atomic) }.store(&mut 0, Ordering::Relaxed);
    it.atomic.load(Ordering::Relaxed).is_null() || it.seen_as_atomic.is_null()
}

// Fine: null is an empty slice.
struct Bytes {
    start: *const u8,
    len: usize,
}
unsafe fn slice<'a>(start: *const u8, len: usize) -> &'a [u8] {
    if start.is_null() { &[] } else { unsafe { std::slice::from_raw_parts(start, len) } }
}
impl Bytes {
    const EMPTY: Bytes = Bytes { start: ptr::null(), len: 0 };
    fn start(&self) -> *const u8 {
        self.start
    }
    unsafe fn first(&self) -> Option<&u8> {
        if self.start().is_null() {
            return unsafe { slice(ptr::null(), 0) }.first();
        }
        unsafe { slice(self.start, self.len) }.first()
    }
}

fn main() {}

// Fine: only debug code hands it to the test. Flagged: the other one.
struct Handed {
    in_debug: *const u8,
    always: *const u8,
}
fn is_live(it: *const u8) -> bool {
    !it.is_null()
}
fn handed(it: &Handed) -> Option<Handed> {
    debug_assert!(is_live(it.in_debug));
    is_live(it.always).then_some(Handed { in_debug: ptr::null(), always: ptr::null() })
}
