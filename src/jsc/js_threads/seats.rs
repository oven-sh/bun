//! An event loop for each of the Threads that share a VM.
//!
//! A seat is what a Thread has started: its tasks, timers and references to the loop. That of the
//! running Thread is in the VM, where it is without threads, and is swapped out when another Thread
//! needs the VM. Threads that have started nothing use one seat, until one of them claims it.
//! A seat has a uSockets loop of its own, and so descriptors, only if it polls something.
//! Until then it can have another one after any script or wait, so none may be kept across those.

use core::any::Any;
use core::cell::{Cell, RefCell};
use core::ffi::c_void;
use core::ptr::{self, NonNull};
use core::sync::atomic::{AtomicUsize, Ordering};
use std::collections::VecDeque;

use bun_collections::HashMap;
use bun_core::Timespec;
use bun_core::js_threads::SeatId;
use bun_event_loop::ConcurrentTask::{OwnedConcurrentTask, Queue as ConcurrentQueue};
use bun_threading::Guarded;
use bun_uws::{Loop, SocketGroup, ThreadLoop};

use super::runner::{did_post_task, with_thread_set_aside};
use crate::VM;
use crate::event_loop::QueuesOfThread;
use crate::rare_data::SocketGroups;
use crate::virtual_machine::{VirtualMachine, runtime_hooks};
use crate::webcore::DomContext;

unsafe extern "C" {
    safe fn Bun__JSThreads__waitForEvents(vm: &VM, descriptor: isize, seconds: f64) -> bool;
    safe fn Bun__JSThreads__isBeingTerminated(vm: &VM) -> bool;
    fn Bun__JSThreads__willWake(mailbox: NonNull<c_void>);
    fn Bun__JSThreads__ring(mailbox: NonNull<c_void>);
    safe fn Bun__JSThreads__switchContext(vm: &VM, from: u32, to: u32);
    safe fn Bun__JSThreads__tryGiveEventLoopTo(vm: &VM, id: u64) -> bool;
    safe fn Bun__JSThreads__trySetTimerOfVM(vm: &VM, seconds: f64) -> bool;
    safe fn Bun__JSThreads__createEmptyTask() -> crate::cpp_task::CppTask;
    #[cfg(not(windows))]
    safe fn Bun__JSThreads__callWhenReadable(descriptor: i32, function: extern "C" fn(i32));
    safe fn uws_create_unopened_loop() -> &'static ThreadLoop;
    safe fn uws_set_loop(loop_: &ThreadLoop);
    #[cfg(not(windows))]
    fn uws_loop_free_buffers(loop_: &ThreadLoop);
    #[cfg(not(windows))]
    fn uws_loop_allocate_buffers(loop_: &ThreadLoop);
}

/// How other threads reach a seat. It lives as long as its VM.
#[derive(Default)]
pub struct Inbox {
    news: AtomicUsize,
    tasks: ConcurrentQueue,
    state: Guarded<InboxState>,
}

#[derive(Default)]
struct InboxState {
    refs: i32,
    is_closed: bool,
    mailbox: Option<NonNull<c_void>>,
    /// The mailbox's `JSThread`. Only a thread with heap access reads it, and the `JSThread` is running until the
    /// mailbox is taken out.
    thread: Option<NonNull<c_void>>,
    polled_loop: Option<&'static ThreadLoop>,
}

// SAFETY: another thread only wakes the mailbox or the loop, and holds the lock meanwhile.
// - It gets here through `Shared::deliver_to`, `add_keep_alive_of` or `Owner::post`, with a `Ticket` or an `Access` of
//   this VM. `close_and_wait` waits for those and admits no more, and only then are the loops and the inbox freed.
// - The mailbox ends earlier, with its Thread. A Thread that has put it here cannot end but through
//   `run_until_thread_ends`, which takes it out under the lock.
unsafe impl Send for InboxState {}

impl Inbox {
    pub(super) fn thread(&self) -> Option<NonNull<c_void>> {
        self.state.lock().thread
    }

    /// Gives the task back if the seat is not in use.
    ///
    /// # Safety
    /// `vm` is the VM of the seat, and alive. Any thread.
    #[cold]
    pub(crate) unsafe fn deliver(
        &self,
        vm: *const VirtualMachine,
        task: OwnedConcurrentTask,
    ) -> Option<OwnedConcurrentTask> {
        let state = self.state.lock();
        if state.is_closed || task.tag().is_plugin_request() {
            return Some(task);
        }
        self.tasks.push(task);
        if !self.wake(&state) {
            // SAFETY: fn contract.
            unsafe { did_post_task(vm) };
        }
        None
    }

    #[cold]
    pub(crate) fn add_keep_alive(&self, delta: i32) {
        let mut state = self.state.lock();
        state.refs += delta;
        self.wake(&state);
    }

    fn wake(&self, state: &InboxState) -> bool {
        let had_news = self.news.fetch_add(1, Ordering::SeqCst) > 0;
        if !had_news {
            state.ring();
        }
        state.mailbox.is_some()
    }
}

impl InboxState {
    fn ring(&self) {
        match (self.mailbox, self.polled_loop) {
            (None, _) => {}
            (Some(mailbox), Some(loop_)) => {
                // SAFETY: as below.
                unsafe { Bun__JSThreads__willWake(mailbox) };
                loop_.wakeup();
            }
            // SAFETY: it is taken out, under the lock, before its Thread ends.
            (Some(mailbox), None) => unsafe { Bun__JSThreads__ring(mailbox) },
        }
    }
}

/// Lets a loop keep its descriptors for the next Thread, which may never come to its VM.
#[cfg(not(windows))]
struct Permit;

/// Relaxed: a count that guards no memory.
#[cfg(not(windows))]
static PERMITS_TAKEN: AtomicUsize = AtomicUsize::new(0);

#[cfg(not(windows))]
impl Permit {
    fn try_take() -> Option<Self> {
        use bun_sys::posix::{RlimitResource, getrlimit};
        static COUNT: std::sync::LazyLock<usize> = std::sync::LazyLock::new(|| {
            getrlimit(RlimitResource::NOFILE).map_or(0, |limit| (limit.cur / 32).min(256) as usize)
        });
        let (taken, permit) = (PERMITS_TAKEN.fetch_add(1, Ordering::Relaxed), Self);
        (taken < *COUNT).then_some(permit)
    }
}

#[cfg(not(windows))]
impl Drop for Permit {
    fn drop(&mut self) {
        PERMITS_TAKEN.fetch_sub(1, Ordering::Relaxed);
    }
}

/// The loop itself stays: another thread may be about to wake it, and a stopped server points to it.
#[cfg(not(windows))]
#[derive(Clone, Copy, PartialEq)]
enum Buffers {
    UsedLately,
    Unused,
    Freed,
}

/// What a loop has that is not its VM's first.
struct ExtraLoop {
    /// Of clients and for IPC. The VM's first loop has those of `RareData`.
    groups: (SocketGroups, SocketGroup),
    #[cfg(not(windows))]
    permit: Cell<Option<Permit>>,
    #[cfg(not(windows))]
    buffers: Cell<Buffers>,
}

struct Poller {
    loop_: &'static ThreadLoop,
    extra: Option<ExtraLoop>,
    as_waker_of_heir: Cell<Option<std::sync::Arc<()>>>,
    /// One can be registered again at any time.
    #[cfg(not(windows))]
    had_file_poll: Cell<bool>,
}

/// By the descriptor of a loop. Not in the engine's callback, which is kept for good if the loop is drained or closed first.
#[cfg(not(windows))]
static OWNERS_TO_WAKE: Guarded<Vec<Option<super::Owner>>> = Guarded::new(Vec::new());

#[cfg(not(windows))]
extern "C" fn wake_owner(descriptor: i32) {
    let owner = OWNERS_TO_WAKE.lock()[descriptor as usize].take();
    if let Some(owner) = owner {
        owner.post::<crate::cpp_task::CppTask>(Bun__JSThreads__createEmptyTask());
    }
}

impl Poller {
    #[cfg(not(windows))]
    fn release_permit(&self) {
        if let Some(extra) = &self.extra {
            extra.permit.set(None);
        }
    }

    #[cfg(not(windows))]
    fn has_idle_polls(&self) -> bool {
        self.had_file_poll
            .update(|had| had | bun_core::js_threads::DID_MAKE_FILE_POLL.take());
        self.had_file_poll.get()
    }

    /// A handle stays with the port that it has been bound to.
    #[cfg(windows)]
    fn has_idle_polls(&self) -> bool {
        self.loop_.port().is_in_use()
    }

    fn wake_owner_when_ready(&self, vm: &VirtualMachine, id: u64) {
        #[cfg(not(windows))]
        {
            let (vm, descriptor) = (vm.handle_ref().clone(), self.loop_.fd());
            let index = usize::try_from(descriptor).expect("a loop with polls is open");
            let mut owners = OWNERS_TO_WAKE.lock();
            if owners.len() <= index {
                owners.resize_with(index + 1, || None);
            }
            owners[index] = Some(super::Owner { vm, id });
            drop(owners);
            Bun__JSThreads__callWhenReadable(descriptor, wake_owner);
        }
        #[cfg(windows)]
        {
            let (vm, port) = (vm.handle_ref().clone(), self.loop_.port());
            let wake = move || {
                let task = Bun__JSThreads__createEmptyTask();
                super::Owner { vm, id }.post::<crate::cpp_task::CppTask>(task);
            };
            port.stop_watching();
            if port.has_requests_with_callbacks() || !port.has_exit_handlers() {
                port.try_watch(wake);
            } else {
                port.watch_for_changes(wake);
            }
        }
    }

    fn is_in_use(&self) -> bool {
        self.has_idle_polls() || self.has_polls() || self.loop_.has_quic()
    }

    fn has_polls(&self) -> bool {
        // A reference counts as both.
        self.loop_.poll_count() != self.loop_.active_count().cast_signed()
            || !self.loop_.internal_loop_data.head().is_null()
    }

    /// It can still be in use, by a QUIC engine that has no socket.
    #[cfg(not(windows))]
    fn is_empty(&self) -> bool {
        self.loop_.num_file_polls.get() == 0 && !self.has_polls()
    }

    /// No Thread may be waiting for it.
    #[cfg(not(windows))]
    fn close_if_empty(&self) {
        if self.is_empty() {
            self.release_permit();
            self.loop_.close_descriptors();
        }
    }

    /// Frees them the second time, unless the loop has been the current one in between.
    #[cfg(not(windows))]
    fn age_buffers(&self) {
        let Some(extra) = &self.extra else { return };
        match extra.buffers.get() {
            Buffers::UsedLately => extra.buffers.set(Buffers::Unused),
            Buffers::Unused if self.is_empty() && !self.loop_.has_quic() => {
                extra.buffers.set(Buffers::Freed);
                // SAFETY: it has no sockets, and gets none and does not run before `install_poller`.
                unsafe { uws_loop_free_buffers(self.loop_) };
            }
            _ => {}
        }
    }
}

/// Changes when something is tied to the loop that does not count among its polls yet.
#[inline]
pub(super) fn count_idle_polls() -> usize {
    #[cfg(windows)]
    return seats().poller.get().loop_.port().user_count();
    #[cfg(not(windows))]
    return usize::from(bun_core::js_threads::DID_MAKE_FILE_POLL.get());
}

#[derive(Default)]
struct Seat {
    id: SeatId,
    inbox: Inbox,
    is_claimed: Cell<bool>,
    /// The ID of its Thread, or of the one whose heir that is.
    owner: Cell<u64>,
    /// The Thread that has last claimed it, and as which owner. An heir that has mail claims it again.
    last_claim: Cell<(u64, u64)>,
    call_after_end: Cell<Option<crate::Strong>>,
    poller: Cell<Option<&'static Poller>>,
    // These are empty while it is in the VM.
    refs: Cell<u32>,
    queues: QueuesOfThread,
    active_tasks: Cell<usize>,
    child_workers: Cell<crate::web_worker::Children>,
    of_runtime: RefCell<Option<Box<dyn Any>>>,
}

struct Seats {
    all: RefCell<Vec<&'static Seat>>,
    free: RefCell<Vec<&'static Seat>>,
    /// Their Threads are closing what they have left open.
    ending: RefCell<Vec<&'static Seat>>,
    current: Cell<&'static Seat>,
    pollers: RefCell<Vec<&'static Poller>>,
    /// The last is used next.
    free_pollers: RefCell<VecDeque<&'static Poller>>,
    /// With what outlives its Thread, as a child process does. By owner.
    pollers_for_heirs: RefCell<HashMap<u64, &'static Poller>>,
    poller: Cell<&'static Poller>,
    #[cfg(not(windows))]
    suspended_dispatches: Cell<u32>,
    #[cfg(not(windows))]
    releases_since_aging: Cell<usize>,
}

#[thread_local]
static SEATS: Cell<Option<&'static Seats>> = Cell::new(None);

fn seats() -> &'static Seats {
    SEATS.get().expect("the VM of a Thread has seats")
}

impl Seats {
    fn claim_poller(&self) {
        let (seat, poller) = (self.current.get(), self.poller.get());
        if seat.poller.replace(Some(poller)).is_none() {
            seat.inbox.state.lock().polled_loop = Some(poller.loop_);
            #[cfg(not(windows))]
            poller.release_permit();
        }
    }

    fn polls(&self) -> bool {
        if self.poller.get().is_in_use() {
            self.claim_poller();
        }
        self.current.get().poller.get().is_some()
    }

    fn create_seat(&self) -> &'static Seat {
        let mut all = self.all.borrow_mut();
        let seat = &*Box::leak(Box::new(Seat {
            id: SeatId::from_index(all.len() as u32),
            ..Seat::default()
        }));
        all.push(seat);
        seat
    }

    fn create_poller(&self, vm: &VirtualMachine) -> &'static Poller {
        let loop_ = uws_create_unopened_loop();
        vm.event_loop().as_handle().set_as_parent_of(loop_);
        (loop_.internal_loop_data.jsc_vm).set(ptr::from_ref(vm.jsc_vm()).cast());
        let poller = Box::leak(Box::new(Poller {
            as_waker_of_heir: Cell::new(None),
            loop_,
            extra: Some(ExtraLoop {
                groups: (SocketGroups::new(), SocketGroup::default()),
                #[cfg(not(windows))]
                permit: Cell::new(None),
                #[cfg(not(windows))]
                buffers: Cell::new(Buffers::UsedLately),
            }),
            #[cfg(not(windows))]
            had_file_poll: Cell::new(false),
        }));
        self.pollers.borrow_mut().push(poller);
        poller
    }

    fn take_free_poller(&self, vm: &VirtualMachine) -> &'static Poller {
        let free = self.free_pollers.borrow_mut().pop_back();
        free.unwrap_or_else(|| self.create_poller(vm))
    }

    /// Those that no Thread has, without the current one.
    #[cfg(not(windows))]
    fn for_each_spare_poller(&self, f: fn(&Poller)) {
        let (pollers, seats) = (self.free_pollers.borrow(), self.free.borrow());
        let of_seats = seats.iter().filter_map(|seat| seat.poller.get());
        for poller in pollers.iter().copied().chain(of_seats) {
            if !ptr::eq(poller, self.poller.get()) {
                f(poller);
            }
        }
    }

    fn install_poller(&self, vm: &VirtualMachine, poller: &'static Poller) {
        #[cfg(not(windows))]
        if let Some(extra) = &poller.extra
            && extra.buffers.replace(Buffers::UsedLately) == Buffers::Freed
        {
            // SAFETY: it has none.
            unsafe { uws_loop_allocate_buffers(poller.loop_) };
        }
        self.poller.set(poller);
        uws_set_loop(poller.loop_);
        vm.set_uws_loop(poller.loop_);
    }

    /// Of a seat that no Thread has. Its references stay with the seat.
    fn replace_poller(&self, vm: &VirtualMachine, new: &'static Poller) -> &'static Poller {
        let (seat, old) = (self.current.get(), self.poller.get());
        let refs = old.loop_.active.take();
        old.loop_.num_polls.update(|n| n - refs.cast_signed());
        new.loop_.num_polls.update(|n| n + refs.cast_signed());
        new.loop_.active.update(|n| n + refs);
        seat.poller.set(None);
        seat.inbox.state.lock().polled_loop = None;
        self.install_poller(vm, new);
        old
    }

    fn switch_to(&self, vm: &VirtualMachine, to: &'static Seat) {
        let (from, poller) = (self.current.get(), self.poller.get());
        vm.event_loop().apply_concurrent_ref_delta();
        poller.loop_.unref_count(vm.take_pending_unref());
        if self.polls() {
            #[cfg(not(windows))]
            (self.suspended_dispatches).update(|n| n + u32::from(poller.loop_.is_dispatching()));
        } else {
            from.refs.set(poller.loop_.active.take());
            poller.loop_.num_polls.set(0);
            self.free_pollers.borrow_mut().push_back(poller);
        }

        for seat in [from, to] {
            vm.event_loop().swap_queues(&seat.queues);
            vm.active_tasks.swap(&seat.active_tasks);
            (seat.child_workers).set(vm.child_workers.replace(seat.child_workers.take()));
            (runtime_hooks().swap_seat)(&mut seat.of_runtime.borrow_mut());
        }

        let poller = match to.poller.get() {
            Some(own) => {
                #[cfg(not(windows))]
                (self.suspended_dispatches).update(|n| n - u32::from(own.loop_.is_dispatching()));
                own
            }
            None => {
                let poller = self.take_free_poller(vm);
                (poller.loop_.num_polls).update(|n| n + to.refs.get().cast_signed());
                poller.loop_.active.set(to.refs.take());
                poller
            }
        };
        self.install_poller(vm, poller);
        self.current.set(to);
        vm.inbox.set(Some(&to.inbox));
        to.id.make_current();
    }
}

pub(super) fn create(vm: &VirtualMachine) {
    let seat = &*Box::leak(Box::<Seat>::default());
    let poller = &*Box::leak(Box::new(Poller {
        as_waker_of_heir: Cell::new(None),
        loop_: Loop::get(),
        extra: None,
        #[cfg(not(windows))]
        had_file_poll: Cell::new(false),
    }));
    vm.inbox.set(Some(&seat.inbox));
    (vm.event_loop().deferred_tasks.unregister_elsewhere).set(Some(unregister_deferred_task));
    SEATS.set(Some(Box::leak(Box::new(Seats {
        all: RefCell::new(vec![seat]),
        free: RefCell::default(),
        ending: RefCell::default(),
        current: Cell::new(seat),
        pollers: RefCell::new(vec![poller]),
        free_pollers: RefCell::default(),
        pollers_for_heirs: RefCell::default(),
        poller: Cell::new(poller),
        #[cfg(not(windows))]
        suspended_dispatches: Cell::new(0),
        #[cfg(not(windows))]
        releases_since_aging: Cell::new(0),
    }))));
}

/// From here on the VM has one event loop.
#[optimize(size)]
pub(super) fn will_destroy_vm(vm: &VirtualMachine) {
    vm.owners.close(vm);
    #[cfg(not(windows))]
    for owner in OWNERS_TO_WAKE.lock().iter_mut() {
        owner.take_if(|owner| owner.vm == *vm.handle_ref());
    }
    let seats = seats();
    debug_assert!((seats.all.borrow().iter()).all(|it| it.inbox.state.lock().mailbox.is_none()));
    // For `visit_others_that_poll`.
    #[cfg(windows)]
    for poller in seats.pollers_for_heirs.take().values() {
        poller.loop_.port().stop_watching();
        seats.create_seat().poller.set(Some(poller));
    }
    let enter = |seat: &'static Seat| {
        let last = seats.current.get();
        if !ptr::eq(last, seat) {
            seats.switch_to(vm, seat);
            Bun__JSThreads__switchContext(vm.jsc_vm(), last.id.index(), seat.id.index());
        }
        close(vm, last);
    };
    let all = seats.all.borrow().clone();
    // The Threads that `process.exit()` has ended have left everything open.
    if !vm.script_allowed() {
        for &seat in &all[1..] {
            enter(seat);
            vm.close_what_js_thread_left_open();
        }
    }
    enter(all[0]);
}

/// With that of the current seat, while there still is a `VirtualMachine`.
pub(crate) fn drop_runtime_states() {
    for seat in seats().all.borrow().iter() {
        drop(seat.of_runtime.take());
    }
}

/// # Safety
/// The VM has been freed, and with it the current loop.
pub(super) unsafe fn destroy() {
    super::job::destroy();
    #[cfg(not(windows))]
    debug_assert!(!(OWNERS_TO_WAKE.lock().iter().flatten()).any(|owner| owner.vm.closed()));
    // SAFETY: each is a leaked box, and by fn contract nothing refers to it.
    unsafe {
        let seats = Box::from_raw(ptr::from_ref(seats()).cast_mut());
        SEATS.set(None);
        for poller in seats.pollers.take() {
            if !ptr::eq(poller, seats.poller.get()) {
                uws_set_loop(poller.loop_);
                bun_uws::us_internal_free_closed_sockets(poller.loop_);
                bun_uws::free_thread_loop();
            }
            drop(Box::from_raw(ptr::from_ref(poller).cast_mut()));
        }
        for seat in seats.all.take() {
            drop(Box::from_raw(ptr::from_ref(seat).cast_mut()));
        }
    }
}

/// Leaves the tasks that came after its Thread had ended to the current seat.
fn close(vm: &VirtualMachine, seat: &Seat) {
    seat.inbox.state.lock().is_closed = true;
    vm.event_loop().take_queues(&seat.queues);
    for task in seat.inbox.tasks.pop_batch() {
        vm.event_loop().enqueue_task(task);
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__JSThreads__claimEventLoop(
    mailbox: NonNull<c_void>,
    thread: Option<NonNull<c_void>>,
    id: u64,
) -> *const c_void {
    let (vm, seats) = (VirtualMachine::get(), seats());
    let seat = seats.current.get();
    let owner = match (seat.owner.get(), seat.last_claim.get()) {
        (0, (last, owner)) if last == id => owner,
        (0, _) => id,
        (inherited, _) => inherited,
    };
    seat.owner.set(owner);
    seat.last_claim.set((id, owner));
    if let Some(poller) = seats.pollers_for_heirs.borrow_mut().remove(&owner) {
        poller.as_waker_of_heir.set(None);
        #[cfg(windows)]
        poller.loop_.port().stop_watching();
        let unused = seats.replace_poller(vm, poller);
        seats.free_pollers.borrow_mut().push_back(unused);
    }
    seat.is_claimed.set(true);
    let mut state = seat.inbox.state.lock();
    (state.mailbox, state.thread) = (Some(mailbox), thread);
    drop(state);
    vm.owners.add(vm, owner, &seat.inbox);
    ptr::from_ref(seat).cast()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__JSThreads__becomeHeir() {
    let vm = VirtualMachine::get();
    let Some(owner) = vm.owners.take_one_in_need_of_heir() else {
        return;
    };
    // It is alive, and has not needed an event loop so far.
    if Bun__JSThreads__tryGiveEventLoopTo(vm.jsc_vm(), owner) {
        return;
    }
    debug_assert!(!seats().current.get().is_claimed.get());
    seats().current.get().owner.set(owner);
    super::runner::will_use_event_loop();
}

/// Also paused ones, which go on in this loop whichever Thread resumes them.
pub(super) fn may_have_file_polls() -> bool {
    let poller = seats().poller.get();
    let loop_ = poller.loop_;
    #[cfg(windows)]
    return loop_.port().has_requests_with_callbacks() || loop_.port().has_exit_handlers();
    #[cfg(not(windows))]
    return poller.has_idle_polls()
        && (loop_.poll_count() > 0 || loop_.num_file_polls.get() > 0)
        && loop_.fd() != -1;
}

/// Those of a port are short, and watching it does not tell when they are over.
#[cfg(windows)]
pub(super) fn has_delayed_requests() -> bool {
    let port = seats().poller.get().loop_.port();
    port.has_requests_with_callbacks() && port.next_due_ns().is_some()
}

/// A Thread can await for good. It claims a loop again as soon as it uses one.
pub(super) fn give_up_poller_if_empty(_vm: &VirtualMachine) {
    let seat = seats().current.get();
    if seat.poller.take().is_some() {
        seat.inbox.state.lock().polled_loop = None;
    }
    #[cfg(not(windows))]
    {
        release_poller_if_empty(_vm);
        age_buffers_now_and_then();
    }
}

/// Its Thread has released the seat, or given up the loop.
#[cfg(not(windows))]
pub(super) fn release_poller_if_empty(vm: &VirtualMachine) {
    let seats = seats();
    let poller = seats.poller.get();
    // SAFETY: a tick would do the same here. Until then they count as polls.
    unsafe { bun_uws::us_internal_free_closed_sockets(poller.loop_) };
    if !poller.is_empty() {
        return;
    }
    bun_core::js_threads::DID_MAKE_FILE_POLL.set(false);
    poller.had_file_poll.set(false);
    // The engine allows for the descriptors of a VM's first loop when it starts a native thread.
    let Some(extra) = &poller.extra else { return };
    if poller.loop_.fd() == -1 {
        return;
    }
    if let Some(permit) = extra.permit.take().or_else(Permit::try_take) {
        return extra.permit.set(Some(permit));
    }
    poller.loop_.close_descriptors();
    let mut free = seats.free_pollers.borrow_mut();
    if !poller.is_in_use()
        && let Some(open) = free.pop_back_if(|next| next.loop_.fd() != -1)
    {
        free.push_front(seats.replace_poller(vm, open));
    }
}

/// For a VM that is never idle. A Thread has released its seat.
#[cfg(not(windows))]
pub(super) fn age_buffers_now_and_then() {
    let seats = seats();
    seats.releases_since_aging.update(|n| n + 1);
    // Often enough that a burst frees most of its own as it ends, at 32 steps or so for each Thread.
    if seats.releases_since_aging.get() >= 8 + seats.all.borrow().len() / 32 {
        seats.releases_since_aging.set(0);
        seats.for_each_spare_poller(Poller::age_buffers);
    }
}

/// The VM has had little to do for a while.
#[cfg(not(windows))]
pub fn close_idle_loops(vm: &VirtualMachine) {
    let seats = seats();
    seats.for_each_spare_poller(|poller| {
        poller.close_if_empty();
        poller.age_buffers();
        poller.age_buffers();
    });
    let seat = seats.current.get();
    if !seat.is_claimed.get() || seat.poller.get().is_none() {
        seats.poller.get().close_if_empty();
    }
    if let Some(rare) = vm.rare_data.get() {
        drop(rare.spawn_sync_event_loop_.take());
    }
}

/// The Thread of `owner` has released the seat.
pub(super) fn leave_file_polls_to_heir(vm: &VirtualMachine, owner: u64) {
    if !may_have_file_polls() {
        return;
    }
    let seats = seats();
    let counted = Some(super::runner::count_waker_of_heir(vm));
    seats.poller.get().as_waker_of_heir.set(counted);
    let poller = seats.replace_poller(vm, seats.take_free_poller(vm));
    poller.wake_owner_when_ready(vm, owner);
    let earlier = seats.pollers_for_heirs.borrow_mut().insert(owner, poller);
    debug_assert!(earlier.is_none());
}

/// 0 if the current Thread has no event loop.
// HOST_EXPORT(Bun__JSThreads__ownerOfSeat, c)
pub fn owner() -> u64 {
    SEATS
        .get()
        .map_or(0, |seats| seats.current.get().owner.get())
}

/// The root calls that of the first Thread that still has one when it has ended.
pub(super) fn call_after_end() -> &'static Cell<Option<crate::Strong>> {
    &seats().current.get().call_after_end
}

/// Unlike `is_ending_js_thread`, this is not set aside while other Threads run.
pub(super) fn count_as_ending() -> impl Drop {
    let seat = seats().current.get();
    seats().ending.borrow_mut().push(seat);
    scopeguard::guard(seat.id, |id| {
        seats().ending.borrow_mut().retain(|it| it.id != id);
    })
}

pub(super) fn ending_seat_of(owner: u64) -> Option<SeatId> {
    let ending = seats().ending.borrow();
    Some(ending.iter().find(|it| it.owner.get() == owner)?.id)
}

/// Wakes the seat's Thread without counting as news.
pub(super) fn enqueue_task(vm: &VirtualMachine, id: SeatId, task: bun_event_loop::Task) {
    let seat = seat_with(id).expect("a seat lives as long as its VM");
    if id == SeatId::current() {
        vm.enqueue_task(task);
    } else {
        seat.queues.enqueue_task(task);
    }
    seat.inbox.state.lock().ring();
}

/// False if something has come, unless that is to be ignored.
pub(super) fn try_release(despite_news: bool) -> bool {
    (VirtualMachine::get().owners).remove_if(owner(), || try_release_inbox(despite_news))
}

fn try_release_inbox(despite_news: bool) -> bool {
    let seats = seats();
    let seat = seats.current.get();
    let mut state = seat.inbox.state.lock();
    if has_news() && !despite_news {
        return false;
    }
    (state.mailbox, state.thread) = (None, None);
    seat.is_claimed.set(false);
    seat.owner.set(0);
    if !seats.poller.get().is_in_use() {
        state.polled_loop = None;
        seat.poller.set(None);
    }
    true
}

/// # Safety
/// `to` is null, or what `Bun__JSThreads__claimEventLoop` has returned on this VM.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__switchToEventLoop(to: *const c_void) {
    let (vm, seats) = (VirtualMachine::get(), seats());
    let from = seats.current.get();
    // SAFETY: fn contract.
    let known = unsafe { to.cast::<Seat>().as_ref() }.or_else(|| {
        let free = seats.free.borrow_mut().pop()?;
        free.inbox.state.lock().is_closed = false;
        Some(free)
    });
    let to = known.unwrap_or_else(|| seats.create_seat());
    seats.switch_to(vm, to);
    Bun__JSThreads__switchContext(vm.jsc_vm(), from.id.index(), to.id.index());
    if !to.is_claimed.get() {
        take_news(vm);
    }
    if !from.is_claimed.get() {
        close(vm, from);
        seats.free.borrow_mut().push(from);
    }
}

#[inline]
pub(super) fn has_news() -> bool {
    count_news() > 0
}

#[inline]
pub(super) fn count_news() -> usize {
    seats().current.get().inbox.news.load(Ordering::SeqCst)
}

pub(super) fn take_news(vm: &VirtualMachine) {
    if !has_news() {
        return;
    }
    let (inbox, event_loop) = (&seats().current.get().inbox, vm.event_loop());
    let mut state = inbox.state.lock();
    inbox.news.store(0, Ordering::SeqCst);
    (event_loop.concurrent_ref).fetch_add(core::mem::take(&mut state.refs), Ordering::SeqCst);
    drop(state);
    for task in inbox.tasks.pop_batch() {
        event_loop.enqueue_task(task);
    }
}

/// Whether anything on this thread can belong to another seat than the current one.
#[inline]
fn are_several() -> bool {
    super::enabled() && (SEATS.get()).is_some_and(|seats| seats.all.borrow().len() > 1)
}

fn seat_with(id: SeatId) -> Option<&'static Seat> {
    SEATS.get()?.all.borrow().get(id.index() as usize).copied()
}

/// For taking back what another Thread has started. `f` must not run script.
#[cold]
pub fn visit(id: SeatId, f: &mut dyn FnMut()) {
    let Some(seat) = seat_with(id).filter(|_| id != SeatId::current()) else {
        return f();
    };
    let (vm, seats) = (VirtualMachine::get(), seats());
    let own = seats.current.get();
    seats.switch_to(vm, seat);
    f();
    seats.switch_to(vm, own);
    seat.inbox.add_keep_alive(0);
}

fn others() -> impl Iterator<Item = &'static Seat> {
    let all = (0..).map_while(|index| seat_with(SeatId::from_index(index)));
    all.filter(|seat| seat.id != SeatId::current())
}

/// Calls `f` with each other seat in the VM.
pub fn visit_others(f: &mut dyn FnMut()) {
    others().for_each(|seat| visit(seat.id, f));
}

/// Calls `f` with each other seat that has a uSockets loop in the VM.
#[cfg(windows)]
pub(crate) fn visit_others_that_poll(f: &mut dyn FnMut()) {
    for seat in others().filter(|seat| seat.poller.get().is_some()) {
        visit(seat.id, f);
    }
}

pub fn is_claimed(id: SeatId) -> bool {
    seat_with(id).is_some_and(|seat| seat.is_claimed.get())
}

/// A finalizer runs on any Thread of the VM.
fn unregister_deferred_task(context: Option<NonNull<c_void>>) -> bool {
    (seats().all.borrow().iter()).any(|seat| seat.queues.deferred_tasks.unregister_task(context))
}

/// Whether what that seat has opened is among what is being closed.
// HOST_EXPORT(Bun__JSThreads__isClosingSeat, c)
pub fn is_closing(index: u32) -> bool {
    !are_several() || !is_claimed(SeatId::from_index(index)) || index == SeatId::current().index()
}

// HOST_EXPORT(Bun__JSThreads__newContextIdentifier, c)
pub fn new_context_identifier() -> u32 {
    DomContext::generate_identifier()
}

// HOST_EXPORT(Bun__JSThreads__currentSeat, c)
pub fn current_index() -> u32 {
    SeatId::current().index()
}

pub(crate) fn socket_groups() -> Option<&'static (SocketGroups, SocketGroup)> {
    Some(&SEATS.get()?.poller.get().extra.as_ref()?.groups)
}

/// Another Thread is in the middle of a list of ready polls, which may have any that has been closed.
#[cfg(not(windows))]
pub(crate) fn is_dispatch_suspended() -> bool {
    (SEATS.get()).is_some_and(|seats| seats.suspended_dispatches.get() > 0)
}

fn wait(vm: &VirtualMachine, descriptor: isize, timeout: Option<&Timespec>) -> bool {
    let seconds = timeout.map_or(f64::INFINITY, |it| it.sec as f64 + it.nsec as f64 / 1e9);
    with_thread_set_aside(vm, || {
        Bun__JSThreads__waitForEvents(vm.jsc_vm(), descriptor, seconds)
    })
}

#[cfg(not(windows))]
fn wait_for_loop(vm: &VirtualMachine, loop_: &Loop, timeout: Option<&Timespec>) -> bool {
    wait(vm, loop_.fd() as isize, timeout)
}

#[cfg(windows)]
fn wait_for_loop(vm: &VirtualMachine, loop_: &Loop, timeout: Option<&Timespec>) -> bool {
    let until_due = loop_.port().next_due_ns().map(|due_ns| {
        let now = Timespec::now(bun_core::TimespecMockMode::ForceRealTime);
        Timespec::EPOCH.add_ms(due_ns.saturating_sub(now.ns()).div_ceil(1_000_000) as i64)
    });
    let timeout = timeout
        .into_iter()
        .chain(&until_due)
        .min_by_key(|it| it.ns());
    wait(
        vm,
        ptr::from_ref(loop_).expose_provenance().cast_signed(),
        timeout,
    )
}

/// # Safety
/// The mailbox stays alive until `Bun__JSThreads__stopWatchingLoop`.
#[cfg(windows)]
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__tryWatchLoop(loop_: &Loop, mailbox: NonNull<c_void>) -> bool {
    let address = mailbox.expose_provenance();
    // SAFETY: fn contract. Any thread may ring it.
    let ring = move || unsafe { Bun__JSThreads__ring(NonNull::with_exposed_provenance(address)) };
    loop_.port().try_watch(ring)
}

#[cfg(windows)]
#[unsafe(no_mangle)]
extern "C" fn Bun__JSThreads__stopWatchingLoop(loop_: &Loop) {
    loop_.port().stop_watching();
}

/// Or a timer of the engine would wake every Thread of the VM.
#[cold]
pub fn try_leave_to_any_seat(vm: &VirtualMachine, deadline: &Timespec) -> bool {
    let now = Timespec::now(bun_core::TimespecMockMode::ForceRealTime);
    let seconds = deadline.ns().saturating_sub(now.ns()) as f64 / 1e9;
    Bun__JSThreads__trySetTimerOfVM(vm.jsc_vm(), seconds)
}

/// For about a millisecond.
pub(super) fn let_others_run(vm: &VirtualMachine) {
    wait(
        vm,
        -1,
        Some(&Timespec {
            sec: 0,
            nsec: 1_000_000,
        }),
    );
}

/// In place of a tick of the uSockets loop. False if that is needed.
#[inline(never)]
pub fn try_wait_without_polling(vm: &VirtualMachine, timeout: Option<&Timespec>) -> bool {
    let is_due = timeout.is_some_and(|it| it.sec == 0 && it.nsec == 0);
    if seats().polls() {
        if is_due {
            wait(vm, -1, timeout);
        }
        return false;
    }
    let was_woken = vm.uws_loop().take_wakeups() || has_news();
    wait(vm, -1, was_woken.then_some(&Timespec::EPOCH).or(timeout))
}

/// A tick is about to block. True if it has waited here instead.
#[unsafe(no_mangle)]
extern "C" fn Bun__JSThreads__tryWaitForLoop(loop_: &Loop, timeout: Option<&Timespec>) -> bool {
    let Some(seats) = SEATS.get() else {
        return false;
    };
    let vm = VirtualMachine::get();
    if ptr::eq(loop_, &raw const **seats.poller.get().loop_) {
        super::runner::will_use_event_loop();
        seats.claim_poller();
        #[cfg(not(windows))]
        if !loop_.try_open() {
            let_others_run(vm);
            return true;
        }
        return has_news() || wait_for_loop(vm, loop_, timeout);
    }
    debug_assert!(
        !(seats.pollers.borrow().iter()).any(|it| ptr::eq(loop_, &raw const **it.loop_)),
        "this is the loop of another Thread"
    );
    let of_spawn_sync = &vm.rare_data().spawn_sync_event_loop_;
    let own = of_spawn_sync.take();
    let did_wait = wait_for_loop(vm, loop_, timeout);
    // That wait ends at once then, but spawnSync() goes on until its child has exited.
    if did_wait && Bun__JSThreads__isBeingTerminated(vm.jsc_vm()) {
        let pause = || std::thread::sleep(core::time::Duration::from_millis(5));
        // SAFETY: it only sleeps.
        with_thread_set_aside(vm, || unsafe { super::blocking_elsewhere(pause) });
    }
    of_spawn_sync.set(own);
    did_wait
}
