use core::cell::{Cell, OnceCell, RefCell};
use core::ffi::{c_int, c_uint, c_void};
use core::ptr::NonNull;

use bun_http_types::ETag::wtf::write_http_date;
use bun_ptr::BackRef;

use crate::InternalLoopData;
use crate::Timespec;
use crate::async_socket::CorkSlots;
use crate::http1::events::Read;
use crate::web_socket::{SharedDeflate, WebSockets};

bun_core::declare_scope!(Loop, visible);

/// A `now_ns` the caller has no reading to share for. The JS park hook takes its own only if
/// it reaches the idle sweep, so passing this costs nothing on the paths that never park.
pub const NOW_NS_UNKNOWN: u64 = 0;

// Mirrors C `struct us_loop_t` (packages/bun-usockets/src/internal/eventing/
// epoll_kqueue.h and iocp.h). The C struct has `alignas(LIBUS_EXT_ALIGNMENT /* 16 */)` on
// both `data` and `ready_polls`; Rust cannot align individual fields, so the
// struct head gets `#[repr(C, align(16))]` and `ready_polls` is preceded by a
// zero-sized align(16) field that forces the same offset rounding the C
// `alignas` performs (`libc::epoll_event` is `packed`/align(1) on x86-64
// Linux, so the element type alone would not pad). Layout is verified by the
// static assertions below the struct.
//
// Every field is a `Cell` (as in `InternalLoopData`), so a `&Loop` claims nothing about the bytes
// behind it: C and the callbacks it dispatches write them while `tick()` borrows the loop.
#[repr(C, align(16))]
pub struct Loop {
    pub internal_loop_data: InternalLoopData,

    /// Number of polls that keep the loop running
    pub num_polls: Cell<i32>,

    /// Number of ready polls this iteration
    pub(crate) num_ready_polls: Cell<i32>,

    /// Current index in list of ready polls
    #[cfg(not(windows))]
    current_ready_poll: Cell<i32>,

    /// Loop's own file descriptor
    #[cfg(not(windows))]
    fd: Cell<i32>,

    /// Number of polls owned by Bun
    pub active: Cell<u32>,

    /// Incremented atomically by wakeup(), swapped to 0 before epoll/kqueue.
    /// If non-zero, the event loop will return immediately so we can skip the GC safepoint.
    /// Other threads write it, so Rust never reads it.
    pending_wakeups: Cell<u32>,

    /// A `Box<Rc<Port>>`.
    #[cfg(windows)]
    pub(crate) port: Cell<*mut c_void>,

    /// Forces `ready_polls` to the next 16-byte boundary, matching the C
    /// `alignas(LIBUS_EXT_ALIGNMENT)` on `us_loop_t::ready_polls`.
    #[cfg(not(windows))]
    _ready_polls_align: ReadyPollsAlign,

    /// The list of ready polls
    #[cfg(not(windows))]
    ready_polls: [Cell<EventType>; 1024],
}

/// Zero-sized, 16-byte-aligned marker field type (see `_ready_polls_align`).
/// The zero-length array member keeps `improper_ctypes` satisfied (a
/// field-less struct is rejected in `extern` signatures) without changing
/// size (still 0) or alignment.
#[cfg(not(windows))]
#[repr(C, align(16))]
struct ReadyPollsAlign {
    _unused: [u8; 0],
}

// Static layout verification against the C `us_loop_t` rules: scalar fields
// packed after `data`, `ready_polls` at the next 16-byte boundary, struct size
// padded to its 16-byte alignment.
#[cfg(not(windows))]
const _: () = {
    use core::mem::{align_of, offset_of, size_of};
    assert!(align_of::<Loop>() == 16);
    assert!(offset_of!(Loop, num_polls) == size_of::<InternalLoopData>());
    assert!(offset_of!(Loop, num_ready_polls) == offset_of!(Loop, num_polls) + 4);
    assert!(offset_of!(Loop, current_ready_poll) == offset_of!(Loop, num_polls) + 8);
    assert!(offset_of!(Loop, fd) == offset_of!(Loop, num_polls) + 12);
    assert!(offset_of!(Loop, active) == offset_of!(Loop, num_polls) + 16);
    assert!(offset_of!(Loop, pending_wakeups) == offset_of!(Loop, num_polls) + 20);
    assert!(
        offset_of!(Loop, ready_polls)
            == (offset_of!(Loop, pending_wakeups) + 4).next_multiple_of(16)
    );
    assert!(
        size_of::<Loop>()
            == (offset_of!(Loop, ready_polls) + 1024 * size_of::<EventType>()).next_multiple_of(16)
    );
};

#[cfg(windows)]
const _: () = {
    use core::mem::{offset_of, size_of};
    assert!(offset_of!(Loop, num_polls) == size_of::<InternalLoopData>());
    assert!(offset_of!(Loop, port) == offset_of!(Loop, num_polls) + 16);
    assert!(size_of::<Loop>() == (offset_of!(Loop, port) + 8).next_multiple_of(16));
};

// Android shares the Linux kernel's epoll ABI (uSockets' `epoll_kqueue.h` only
// branches on `LIBUS_USE_EPOLL` vs `LIBUS_USE_KQUEUE`, not on libc).
#[cfg(any(target_os = "linux", target_os = "android"))]
pub type EventType = libc::epoll_event;
#[cfg(target_os = "macos")]
pub type EventType = libc::kevent64_s;
// usockets aliases kevent64_s → struct kevent on FreeBSD (epoll_kqueue.h),
// so ready_polls is `struct kevent[1024]` there.
#[cfg(target_os = "freebsd")]
pub type EventType = libc::kevent;

impl Loop {
    /// The epoll / kqueue descriptor.
    #[cfg(not(windows))]
    #[inline]
    pub fn fd(&self) -> i32 {
        self.fd.get()
    }

    pub fn iteration_number(&self) -> u64 {
        self.internal_loop_data.iteration_nr.get()
    }

    /// Copy out the ready-poll event at `current_ready_poll`.
    ///
    /// Safe back-reference accessor consolidating the C-dispatch
    /// `(*loop_).ready_polls[(*loop_).current_ready_poll]` raw-deref pattern
    /// into one short-lived `&self` borrow. `EventType` is POD (`epoll_event`
    /// / `kevent64_s` / `kevent` — all `Copy` in `libc`), so the by-value
    /// return is a stack copy the caller may borrow across re-entrant handler
    /// dispatch without aliasing the loop.
    #[cfg(not(windows))]
    #[inline]
    pub fn current_ready_event(&self) -> EventType {
        let idx = usize::try_from(self.current_ready_poll.get()).expect("int cast");
        self.ready_polls[idx].get()
    }

    pub fn inc(&self) {
        let num_polls = self.num_polls.get();
        bun_core::scoped_log!(Loop, "inc {} + 1 = {}", num_polls, num_polls + 1);
        self.num_polls.set(num_polls + 1);
    }

    pub fn dec(&self) {
        let num_polls = self.num_polls.get();
        bun_core::scoped_log!(Loop, "dec {} - 1 = {}", num_polls, num_polls - 1);
        self.num_polls.set(num_polls - 1);
    }

    pub fn ref_(&self) {
        let (num_polls, active) = (self.num_polls.get(), self.active.get());
        bun_core::scoped_log!(
            Loop,
            "ref {} + 1 = {} | {} + 1 = {}",
            num_polls,
            num_polls + 1,
            active,
            active + 1
        );
        self.num_polls.set(num_polls + 1);
        self.active.set(active + 1);
    }

    pub fn unref(&self) {
        let (num_polls, active) = (self.num_polls.get(), self.active.get());
        bun_core::scoped_log!(
            Loop,
            "unref {} - 1 = {} | {} - 1 = {}",
            num_polls,
            num_polls - 1,
            active,
            active.saturating_sub(1)
        );
        self.num_polls.set(num_polls - 1);
        self.active.set(active.saturating_sub(1));
    }

    pub fn is_active(&self) -> bool {
        self.active_count() > 0
    }

    /// `num_polls`, plus the port's pending callbacks on Windows.
    pub fn poll_count(&self) -> i32 {
        #[cfg(windows)]
        return self.num_polls.get() + self.port().callback_count() as i32;
        #[cfg(not(windows))]
        return self.num_polls.get();
    }

    /// How many things keep the loop alive. The port counts as one.
    pub fn active_count(&self) -> u32 {
        #[cfg(windows)]
        if self.port().has_loop_refs() || self.port().has_abandoned_requests() {
            return self.active.get() + 1;
        }
        self.active.get()
    }

    // This exists as a method so that we can stick a debugger in here
    pub fn add_active(&self, value: u32) {
        let active = self.active.get();
        bun_core::scoped_log!(
            Loop,
            "add {} + {} = {}",
            active,
            value,
            active.saturating_add(value)
        );
        self.active.set(active.saturating_add(value));
    }

    // This exists as a method so that we can stick a debugger in here
    pub fn sub_active(&self, value: u32) {
        let active = self.active.get();
        bun_core::scoped_log!(
            Loop,
            "sub {} - {} = {}",
            active,
            value,
            active.saturating_sub(value)
        );
        self.active.set(active.saturating_sub(value));
    }

    pub fn unref_count(&self, count: i32) {
        bun_core::scoped_log!(Loop, "unref x {}", count);
        self.num_polls.set(self.num_polls.get() - count);
        self.active.set(
            self.active
                .get()
                .saturating_sub(u32::try_from(count).expect("int cast")),
        );
    }

    pub fn get() -> &'static ThreadLoop {
        // SAFETY: never null, and freed only by `free_thread_loop`.
        unsafe { &*c::uws_get_loop() }
    }

    /// [`get`](Self::get) panics if epoll/kqueue cannot be created (EMFILE).
    #[cfg(not(windows))]
    pub fn try_get() -> Result<&'static ThreadLoop, bun_errno::SystemErrno> {
        // SAFETY: as in `get`, or null.
        unsafe { c::uws_try_get_loop().as_ref() }.ok_or_else(|| {
            bun_errno::SystemErrno::init(bun_errno::posix::errno() as i64)
                .unwrap_or(bun_errno::SystemErrno::EUNKNOWN)
        })
    }

    #[cfg(windows)]
    pub fn try_get() -> Result<&'static ThreadLoop, bun_errno::SystemErrno> {
        Ok(Self::get())
    }

    /// Packetize HTTP/3 stream writes that happened since the last
    /// process_conns. Early-returns when nothing wrote, so safe to call
    /// from drainMicrotasks without per-iteration cost.
    pub fn drain_quic_if_necessary(&self) {
        if !self.internal_loop_data.has_quic() {
            return;
        }
        // SAFETY: `self` is this thread's live loop. `processing` keeps this out of every lsquic
        // callback but the `on_stream_open` that `us_quic_socket_make_stream` makes, and that one
        // does not flush.
        unsafe { c::us_quic_loop_flush_if_pending(self) };
    }

    /// `None` if the epoll/kqueue descriptor or completion port cannot be created. On Linux `errno` says why.
    pub fn create() -> Option<NonNull<Loop>> {
        extern "C" fn noop(_: *mut Loop) {}
        // SAFETY: us_create_loop allocates and returns a new loop
        let p = unsafe { c::us_create_loop(Some(noop), Some(noop), 0) };
        NonNull::new(p)
    }

    /// The one method that other threads may call.
    pub fn wakeup(&self) {
        // SAFETY: self is a valid loop pointer
        unsafe { c::us_wakeup_loop(self) };
    }

    pub fn tick(&self) {
        // SAFETY: as in `tick_with_timeout`.
        unsafe { c::us_loop_run_bun_tick(self, None, NOW_NS_UNKNOWN) };
    }

    pub fn tick_without_idle(&self) {
        // SAFETY: as in `tick_with_timeout`.
        unsafe {
            c::us_loop_run_bun_tick(self, Some(&Timespec { sec: 0, nsec: 0 }), NOW_NS_UNKNOWN)
        };
    }

    /// `now_ns` is the CLOCK_MONOTONIC reading the caller took to pick `timespec` (see
    /// `timer::All::get_timeout`), reused by the JS park hook's idle-sweep rate limit rather
    /// than read again. `NOW_NS_UNKNOWN` if the caller has none to share.
    pub fn tick_with_timeout(&self, timespec: Option<&Timespec>, now_ns: u64) {
        // SAFETY: `self` is this thread's live loop, and `jsc_vm` is null or its live VM. A handler
        // may tick (`tick_depth`). That can dispatch the same socket again, with another receive buffer.
        unsafe { c::us_loop_run_bun_tick(self, timespec, now_ns) };
    }

    /// `us_socket_group_close_all()` on every group currently linked to this
    /// loop — covers Listener/App-owned groups that `RareData`'s static field
    /// list doesn't enumerate. Returns whether any group was linked.
    pub fn close_all_groups(&self) -> bool {
        // SAFETY: `self` is this thread's live loop. The walk reads its successor after the close
        // handlers ran, so none may free another group. The one caller runs at teardown, with the
        // owners of the groups stopped and script forbidden.
        unsafe { c::us_loop_close_all_groups(self) != 0 }
    }

    /// Whether `fd` is the descriptor of a listen socket of this loop.
    #[cfg(not(windows))]
    pub fn listens_on(&self, fd: c_int) -> bool {
        c::us_loop_listens_on(self, fd) != 0
    }

    pub fn should_enable_date_header_timer(&self) -> bool {
        self.internal_loop_data.should_enable_date_header_timer()
    }

    /// FFI-destroy: `us_loop_free` frees the C-allocated loop itself.
    /// Not `impl Drop` because the loop is C-owned (created by `us_create_loop`),
    /// never lives as a Rust-owned value.
    ///
    /// # Safety
    /// `this` must have been returned by `us_create_loop`/`uws_get_loop` and not
    /// yet freed, and nothing may use the loop afterwards.
    pub unsafe fn destroy(this: *mut Loop) {
        // SAFETY: `this` was returned by us_create_loop/uws_get_loop and not yet freed
        unsafe { c::us_loop_free(this) };
    }
}

/// What `Loop::get` returns. It has a [`LoopData`] behind it, and a loop from `create` does not.
#[repr(transparent)]
pub struct ThreadLoop(Loop);

impl core::ops::Deref for ThreadLoop {
    type Target = Loop;

    fn deref(&self) -> &Loop {
        &self.0
    }
}

impl ThreadLoop {
    pub(crate) fn data(&self) -> &LoopData {
        // SAFETY: it is one.
        unsafe { LoopData::of(&raw const self.0) }
    }

    pub fn update_date(&self) {
        self.data().update_date();
    }

    /// Queued `publish()` batches and leftover corks.
    pub fn flush_pending_writes(&self) {
        self.data().flush_pending_writes();
    }
}

/// What the servers of a thread share.
#[repr(C, align(16))]
pub(crate) struct LoopData {
    /// Http3Response.h reads it.
    pub(crate) date: Cell<[u8; 29]>,
    date_second: Cell<u64>,
    /// The innermost one.
    pub(crate) reading: Cell<*const Read>,
    pub(crate) cork_slots: CorkSlots,
    /// Before and after an iteration. Through a pointer, so that a program without a server can be trimmed.
    pub(crate) topic_drains: RefCell<Vec<(BackRef<WebSockets>, fn(&WebSockets))>>,
    pub(crate) shared_deflate: OnceCell<Box<SharedDeflate>>,
}

const _: () = assert!(core::mem::offset_of!(LoopData, date) == 0);

impl LoopData {
    /// SAFETY: `loop_` is a [`ThreadLoop`] that lives for `'a`.
    pub(crate) unsafe fn of<'a>(loop_: *const Loop) -> &'a Self {
        // SAFETY: written by `Bun__ThreadLoop__create`.
        unsafe { &*c::us_loop_ext(loop_).cast() }
    }

    fn update_date(&self) {
        let now = bun_core::time::milli_timestamp().max(1) as u64;
        // Every connection that finds the server idle gets here.
        if self.date_second.replace(now / 1000) == now / 1000 {
            return;
        }
        if let Ok(date) = write_http_date(&mut [0; 32], now).try_into() {
            self.date.set(date);
        }
    }

    fn flush_pending_writes(&self) {
        if !self.reading.get().is_null() {
            // SAFETY: it is.
            unsafe { Read::hold_all(self.reading.get()) };
        }
        self.drain_topics();
        self.cork_slots.uncork_all();
    }

    fn drain_topics(&self) {
        if !self.topic_drains.borrow().is_empty() {
            self.call_topic_drains();
        }
    }

    #[inline(never)]
    fn call_topic_drains(&self) {
        for (web_sockets, drain) in &*self.topic_drains.borrow() {
            drain(web_sockets);
        }
    }
}

/// Null if there is no loop. `uws_get_loop` then reads the `errno` that `us_create_loop` left.
#[unsafe(no_mangle)]
extern "C" fn Bun__ThreadLoop__create() -> *mut Loop {
    unsafe extern "C" fn pre(loop_: *mut Loop) {
        // SAFETY: the one that is created here.
        unsafe { LoopData::of(loop_) }.flush_pending_writes();
    }
    unsafe extern "C" fn post(loop_: *mut Loop) {
        // SAFETY: the one that is created here.
        unsafe { LoopData::of(loop_) }.drain_topics();
    }

    let size = size_of::<LoopData>() as c_uint;
    // SAFETY: a new loop, with room for the data.
    unsafe {
        let loop_ = c::us_create_loop(Some(pre), Some(post), size);
        if !loop_.is_null() {
            c::us_loop_ext(loop_).cast::<LoopData>().write(LoopData {
                date: Cell::new([0; 29]),
                date_second: Cell::new(u64::MAX),
                reading: Cell::new(core::ptr::null()),
                cork_slots: CorkSlots::new(),
                topic_drains: RefCell::default(),
                shared_deflate: OnceCell::new(),
            });
            LoopData::of(loop_).update_date();
        }
        loop_
    }
}

/// SAFETY: from `Bun__ThreadLoop__create`, and not used again.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__ThreadLoop__free(loop_: *mut Loop) {
    // SAFETY: forwarded.
    unsafe {
        c::us_loop_ext(loop_).cast::<LoopData>().drop_in_place();
        c::us_loop_free(loop_);
    }
}

// ───────────────────────────── extern "C" ─────────────────────────────

pub(crate) type LoopCb = unsafe extern "C" fn(*mut Loop);

mod c {
    use super::*;

    // `&Loop` is sound for the reentrant callees (`us_loop_run_bun_tick`, `us_loop_close_all_groups`, …),
    // whose callbacks reach the same loop via `Loop::get()`, because every field is a `Cell`.
    // `safe fn` only where a live loop on its own thread is all that C asks for.
    unsafe extern "C" {
        pub(super) fn us_create_loop(
            pre_cb: Option<LoopCb>,
            post_cb: Option<LoopCb>,
            ext_size: c_uint,
        ) -> *mut Loop;
        pub(super) fn us_loop_free(loop_: *mut Loop);
        pub(super) fn us_quic_loop_flush_if_pending(loop_: &Loop);
        pub fn us_wakeup_loop(loop_: *const Loop);
        pub(super) fn us_loop_run_bun_tick(
            loop_: &Loop,
            timeout_ms: Option<&Timespec>,
            now_ns: u64,
        );
        /// What `loop_post` does once per tick, for a loop that has stopped.
        ///
        /// SAFETY: no frame that holds a closed socket resumes.
        pub fn us_internal_free_closed_sockets(loop_: &Loop);
        /// One pass of the socket timeout sweep. Must not run recursively.
        pub fn us_internal_timer_sweep(loop_: &Loop);
        pub(super) fn us_loop_close_all_groups(loop_: &Loop) -> c_int;
        #[cfg(not(windows))]
        pub(super) safe fn us_loop_listens_on(loop_: &Loop, fd: c_int) -> c_int;
        pub(super) safe fn uws_get_loop() -> *mut ThreadLoop;
        #[cfg(not(windows))]
        pub(super) safe fn uws_try_get_loop() -> *mut ThreadLoop;
        pub(super) fn us_loop_ext(loop_: *const Loop) -> *mut c_void;
    }
}
pub use c::us_internal_free_closed_sockets;
// Raw, for callers on another thread that hold only a pointer (e.g. bun_http's
// `HTTPThread::wakeup`): `Loop` is `!Sync`.
pub use c::us_wakeup_loop;

/// For `bun:internal-for-testing` only.
pub use c::us_internal_timer_sweep;

unsafe extern "C" {
    fn bun_free_loop_at_thread_exit();
}

/// Frees this thread's uws loop. Call after everything registered on it is gone.
///
/// SAFETY: what `Loop::get` returned on this thread is not used again.
pub unsafe fn free_thread_loop() {
    // SAFETY: the caller's.
    unsafe { bun_free_loop_at_thread_exit() }
}
