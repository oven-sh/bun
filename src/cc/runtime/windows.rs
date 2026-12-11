pub(crate) use crate::c_library::{linked_statically, replacement_of};
use crate::cpu;
use crate::thread_local::{Copies, free};
use bun_cc::segments::Layout;
use bun_cc::{BYTES_OF_PROGRAM, EXECUTABLE};
use core::cell::Cell;
use core::ffi::{c_int, c_void};
use core::ops::Range;
use core::ptr::null_mut;
use core::sync::atomic::{AtomicPtr, AtomicU64, Ordering, fence};

#[link(name = "kernel32")]
unsafe extern "system" {
    fn VirtualAlloc(at: *mut u8, len: usize, how: u32, protection: u32) -> *mut u8;
    fn VirtualFree(at: *mut u8, len: usize, how: u32) -> c_int;
    fn VirtualProtect(at: *mut u8, len: usize, protection: u32, former: &mut u32) -> c_int;
    safe fn GetLastError() -> u32;
    safe fn SetLastError(error: u32);
}

#[link(name = "ntdll")]
unsafe extern "system" {
    fn RtlAddGrowableFunctionTable(
        table: &mut *mut c_void,
        functions: *mut u32,
        count: u32,
        most: u32,
        start: *mut u8,
        end: *mut u8,
    ) -> u32;
    fn RtlGrowFunctionTable(table: *mut c_void, count: u32);
    fn RtlDeleteGrowableFunctionTable(table: *mut c_void);
}

const MEM_COMMIT: u32 = 0x1000;
const MEM_RESERVE: u32 = 0x2000;
const MEM_RELEASE: u32 = 0x8000;
const PAGE_NOACCESS: u32 = 1;
const PAGE_READONLY: u32 = 2;
const PAGE_READWRITE: u32 = 4;
const PAGE_EXECUTE_READ: u32 = 0x20;
const PAGE_EXECUTE_READWRITE: u32 = 0x40;
const PAGE_GUARD: u32 = 0x100;

struct Reservation(*mut u8);

// SAFETY: it belongs to the process, not to a thread.
unsafe impl Send for Reservation {}
// SAFETY: as above.
unsafe impl Sync for Reservation {}

impl Reservation {
    fn new(len: usize) -> Option<Reservation> {
        // SAFETY: the system picks an address that nothing uses.
        let start = unsafe { VirtualAlloc(null_mut(), len, MEM_RESERVE, PAGE_NOACCESS) };
        (!start.is_null()).then_some(Reservation(start))
    }

    fn commit(&self, part: Range<usize>, protection: u32) -> bool {
        let start = self.0.wrapping_add(part.start);
        // SAFETY: takes nothing away.
        !unsafe { VirtualAlloc(start, part.len(), MEM_COMMIT, protection) }.is_null()
    }
}

impl Drop for Reservation {
    fn drop(&mut self) {
        // SAFETY: made by `new`.
        unsafe { VirtualFree(self.0, 0, MEM_RELEASE) };
    }
}

const BYTES_OF_UNIT: usize = 64 << 10;

/// Where the system looks up how to get from a function to its caller.
struct Functions {
    handle: *mut c_void,
    table: Reservation,
    words: usize,
}

impl Functions {
    const WORDS_OF_EACH: usize = if cfg!(target_arch = "x86_64") { 3 } else { 2 };
    const MOST: usize = 1 << 22;

    fn of(program: &Reservation) -> Option<Functions> {
        let table = Reservation::new(Self::MOST * Self::WORDS_OF_EACH * 4)?;
        let (mut handle, end) = (null_mut(), program.0.wrapping_add(BYTES_OF_PROGRAM));
        // SAFETY: the table lives as long as the handle.
        let status = unsafe {
            let most = Self::MOST as u32;
            RtlAddGrowableFunctionTable(&mut handle, table.0.cast(), 0, most, program.0, end)
        };
        (status == 0).then_some(Functions {
            handle,
            table,
            words: 0,
        })
    }

    fn add(&mut self, words: &[u32]) -> bool {
        let (start, end) = (self.words, self.words + words.len());
        if end > Self::MOST * Self::WORDS_OF_EACH
            || !self.table.commit(start * 4..end * 4, PAGE_READWRITE)
        {
            return false;
        }
        self.words = end;
        // SAFETY: the range has been committed, and the system has not been told of it so far.
        unsafe {
            let to = self.table.0.cast::<u32>().add(start);
            to.copy_from_nonoverlapping(words.as_ptr(), words.len());
            // It takes no lock.
            fence(Ordering::Release);
            RtlGrowFunctionTable(self.handle, (end / Self::WORDS_OF_EACH) as u32);
        }
        true
    }
}

impl Drop for Functions {
    fn drop(&mut self) {
        // SAFETY: made by `of`.
        unsafe { RtlDeleteGrowableFunctionTable(self.handle) };
    }
}

/// The system counts what may be touched, so that comes as it is asked for.
pub(crate) struct Region {
    functions: Functions,
    reservation: Reservation,
    is_committed: Vec<bool>,
}

// SAFETY: the table belongs to the process.
unsafe impl Send for Region {}
// SAFETY: as above.
unsafe impl Sync for Region {}

fn units_of(at: usize, len: usize) -> Range<usize> {
    at / BYTES_OF_UNIT..(at + len).div_ceil(BYTES_OF_UNIT)
}

fn is_code(unit: usize) -> bool {
    let at = unit * BYTES_OF_UNIT;
    EXECUTABLE.iter().any(|part| part.contains(&at))
}

impl Region {
    pub(crate) fn for_program_that_grows() -> Option<Region> {
        let reservation = Reservation::new(BYTES_OF_PROGRAM)?;
        Some(Region {
            functions: Functions::of(&reservation)?,
            reservation,
            is_committed: vec![false; BYTES_OF_PROGRAM / BYTES_OF_UNIT],
        })
    }

    fn part(&self, at: usize, len: usize) -> *mut u8 {
        assert!(at <= BYTES_OF_PROGRAM && len <= BYTES_OF_PROGRAM - at);
        self.reservation.0.wrapping_add(at)
    }

    fn commit(&mut self, at: usize, len: usize) -> bool {
        let units = units_of(at, len);
        let Some(first) = units.clone().find(|&unit| !self.is_committed[unit]) else {
            return true;
        };
        let protection = if is_code(first) {
            PAGE_EXECUTE_READWRITE
        } else {
            PAGE_READWRITE
        };
        let bytes = first * BYTES_OF_UNIT..units.end * BYTES_OF_UNIT;
        let is_done = self.reservation.commit(bytes, protection);
        if is_done {
            self.is_committed[first..units.end].fill(true);
        }
        is_done
    }
}

impl Region {
    pub(crate) fn base(&self) -> u64 {
        self.reservation.0 as u64
    }

    pub(crate) fn provide(&mut self, part: Range<u32>) -> bool {
        self.commit(part.start as usize, part.len())
    }

    pub(crate) fn read(&self, at: u32, into: &mut [u8]) {
        let from = self.part(at as usize, into.len());
        if !units_of(at as usize, into.len()).all(|unit| self.is_committed[unit]) {
            return into.fill(0);
        }
        // SAFETY: the range lies in this region, and can be read.
        unsafe { from.copy_to_nonoverlapping(into.as_mut_ptr(), into.len()) };
    }

    pub(crate) fn write(&mut self, at: u32, bytes: &[u8]) {
        let to = self.part(at as usize, bytes.len());
        if self.commit(at as usize, bytes.len()) {
            // SAFETY: the range lies in this region, which can be written for as long as the compiler has it.
            unsafe { to.copy_from_nonoverlapping(bytes.as_ptr(), bytes.len()) };
            if is_code(at as usize / BYTES_OF_UNIT) {
                cpu::make_visible_as_code(to, bytes.len());
            }
        }
    }

    pub(crate) fn store(&mut self, at: u32, word: u64) {
        assert!(at.is_multiple_of(8) && self.is_committed[at as usize / BYTES_OF_UNIT]);
        // SAFETY: as above, and the word is aligned.
        unsafe { AtomicU64::from_ptr(self.part(at as usize, 8).cast()) }
            .store(word, Ordering::Release);
    }

    pub(crate) fn add_functions(&mut self, functions: &[u32]) -> bool {
        self.functions.add(functions)
    }
}

/// Zeros, or null.
pub(crate) fn take_pages(len: usize) -> *mut u8 {
    // SAFETY: the system picks an address that nothing uses.
    unsafe { VirtualAlloc(null_mut(), len, MEM_RESERVE | MEM_COMMIT, PAGE_READWRITE) }
}

/// # Safety
/// As `take_pages` has returned them, and nothing uses them any more.
pub(crate) unsafe fn give_back_pages(start: *mut u8, _: usize) {
    drop(Reservation(start));
}

pub(crate) fn bytes_of_page() -> u32 {
    4096
}

/// # Safety
/// Nothing writes to the pages any more.
pub(crate) unsafe fn allow_reading_only(start: *mut u8, len: usize) {
    // SAFETY: as the caller says.
    unsafe { VirtualProtect(start, len, PAGE_READONLY, &mut 0) };
}

/// For segments.
pub(crate) struct Room {
    functions: *mut c_void,
    base: *mut u8,
    _reservation: Reservation,
}

impl Room {
    pub(crate) fn base(&self) -> *mut u8 {
        self.base
    }

    pub(crate) fn with_copy(bytes: &[u8], layout: Layout) -> Option<Room> {
        let (end, alignment) = (layout.end as usize, layout.alignment as usize);
        let reservation = Reservation::new(end + alignment)?;
        let skipped = layout.distance_from(reservation.0.addr());
        if !reservation.commit(skipped..skipped + end, PAGE_READWRITE) {
            return None;
        }
        let mut room = Room {
            functions: null_mut(),
            base: reservation.0.wrapping_add(skipped),
            _reservation: reservation,
        };
        let at = |place: u32| room.base.wrapping_add(place as usize);
        let (code, len) = (at(layout.code), (layout.data - layout.code) as usize);
        let [first, last] = layout.functions;
        let count = (last - first) / 4 / Functions::WORDS_OF_EACH as u32;
        let (table, end) = (at(first).cast(), at(layout.end));
        // SAFETY: all lies in what has been committed, into which there are no references, and which outlives the handle.
        let is_done = unsafe {
            (room.base).copy_from_nonoverlapping(bytes.as_ptr(), bytes.len());
            cpu::make_visible_as_code(code, len);
            allow_reading_only(room.base, layout.code as usize);
            VirtualProtect(code, len, PAGE_EXECUTE_READ, &mut 0) != 0
                && (count == 0 || {
                    let handle = &mut room.functions;
                    RtlAddGrowableFunctionTable(handle, table, count, count, room.base, end) == 0
                })
        };
        is_done.then_some(room)
    }
}

impl Drop for Room {
    fn drop(&mut self) {
        if !self.functions.is_null() {
            // SAFETY: made by `with_copy`.
            unsafe { RtlDeleteGrowableFunctionTable(self.functions) };
        }
    }
}

/// What the system notes of the stack that a thread runs on.
#[repr(C)]
pub(crate) struct Bounds {
    top: *mut u8,
    lowest_in_use: *mut u8,
    bottom: *mut u8,
}

/// It grows like any other, when its guard is touched.
pub(crate) struct Stack(Reservation, Bounds);

// SAFETY: the bounds are those of the reservation.
unsafe impl Send for Stack {}

impl Stack {
    pub(crate) fn new(len: usize) -> Option<Stack> {
        let (reservation, first) = (Reservation::new(len)?, len - BYTES_OF_UNIT);
        let bounds = Bounds {
            top: reservation.0.wrapping_add(len),
            lowest_in_use: reservation.0.wrapping_add(first),
            bottom: reservation.0,
        };
        let is_done = reservation.commit(first..len, PAGE_READWRITE)
            && reservation.commit(first - 8192..first, PAGE_READWRITE | PAGE_GUARD);
        is_done.then_some(Stack(reservation, bounds))
    }

    pub(crate) fn bottom(&self) -> *mut u8 {
        self.0.0
    }

    /// # Safety
    /// As for a call of `f`.
    pub(crate) unsafe fn call(&mut self, f: unsafe extern "C" fn(*mut c_void), arg: *mut c_void) {
        // SAFETY: nothing else uses this stack.
        unsafe { cpu::call_on_stack(f, arg, &mut self.1) };
    }
}

pub(crate) fn at_fork(_: extern "C" fn(), _: extern "C" fn(), _: extern "C" fn()) {}

pub fn append_with_huge_pages<R>(
    vector: &mut Vec<u8>,
    _: usize,
    append: impl FnOnce(&mut Vec<u8>) -> R,
) -> R {
    append(vector)
}

pub(crate) fn take_no_signals() {}

/// The program does not notice what happens meanwhile.
pub(crate) struct Undisturbed(u32);

impl Undisturbed {
    pub(crate) fn begin() -> Undisturbed {
        Undisturbed(GetLastError())
    }
    pub(crate) fn keep_latest_error(&mut self) {
        self.0 = GetLastError();
    }
}

impl Drop for Undisturbed {
    fn drop(&mut self) {
        SetLastError(self.0);
    }
}

type Callback = unsafe extern "system" fn(*mut c_void, u32, *mut c_void);

static CALLBACKS: AtomicPtr<Vec<usize>> = AtomicPtr::new(null_mut());

/// # Safety
/// Each is the address of a `Callback`.
unsafe fn call_all(callbacks: &[usize], module: *mut c_void, reason: u32) {
    for &address in callbacks {
        // SAFETY: passed on to the caller.
        unsafe { core::mem::transmute::<usize, Callback>(address)(module, reason, null_mut()) };
    }
}

/// From now on they hear of threads that begin and end.
///
/// # Safety
/// Each is the address of a `PIMAGE_TLS_CALLBACK` that stays, and nothing else calls this meanwhile.
pub(crate) unsafe fn add_callbacks_for_threads(callbacks: &[usize], module: *mut c_void) {
    const DLL_PROCESS_ATTACH: u32 = 1;
    // SAFETY: passed on to the caller. A list is never freed, since another thread may be going through it.
    unsafe {
        call_all(callbacks, module, DLL_PROCESS_ATTACH);
        let known = CALLBACKS.load(Ordering::Acquire).as_ref();
        let all = [known.map_or(&[][..], |it| it), callbacks].concat();
        CALLBACKS.store(Box::into_raw(Box::new(all)), Ordering::Release);
    }
}

/// The system calls it behind the callbacks of `FlsAlloc`.
#[unsafe(link_section = ".CRT$XLC")]
#[used]
static ON_CHANGE_OF_THREADS: Callback = on_change_of_threads;

unsafe extern "system" fn on_change_of_threads(module: *mut c_void, reason: u32, _: *mut c_void) {
    const DLL_THREAD_DETACH: u32 = 3;
    // SAFETY: as `add_callbacks_for_threads` has been promised, and the thread has come to its end.
    unsafe {
        if let Some(callbacks) = CALLBACKS.load(Ordering::Acquire).as_ref() {
            call_all(callbacks, module, reason);
        }
        if reason == DLL_THREAD_DETACH {
            free(COPIES.replace(null_mut()));
        }
    }
}

thread_local! {
    static COPIES: Cell<*mut Copies> = const { Cell::new(null_mut()) };
}

pub(crate) fn has_limit_on_memory() -> bool {
    false
}

pub(crate) fn copies() -> *mut Copies {
    COPIES.get()
}

pub(crate) fn keep_copies(copies: *mut Copies) {
    COPIES.set(copies);
}
