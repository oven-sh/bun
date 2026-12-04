use core::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, OnceLock};

use bun_sys::Fd;

use crate::slow_pool::{LaneId, Limits, SlowPool};
use crate::wait_group::Pending;
use crate::{Futex, ThreadPool, WaitGroup};

pub use crate::slow_pool::Counts as SlowPoolCounts;
pub use crate::thread_pool::Batch;
pub use crate::thread_pool::Task;

/// The two pools of the process. The [`Work`] of a task says which one runs it.
pub struct WorkPool;

#[derive(Clone, Copy)]
pub enum Work<'a> {
    /// Computes, and never blocks. There is a thread per core for all of these.
    Fast,
    /// Calls that are as fast as the file system answers. A thread that it blocks is replaced.
    File(Target<'a>),
    Files(Target<'a>, Target<'a>),
    /// As `File`, for the module loader and the bundler.
    Source(&'a [u8]),
    Slow(Kind),
}

/// Only waits for tasks of the same kind.
#[derive(Clone, Copy)]
pub enum Kind {
    /// Waits for another process or a person.
    Pipe,
    AddressLookup,
    NameLookup,
    Secrets,
    KeyDerivation,
    KeyGeneration,
    Image,
    Archive,
    Addon,
}

impl Kind {
    pub(crate) const ALL: [Kind; 9] = [
        Kind::Pipe,
        Kind::AddressLookup,
        Kind::NameLookup,
        Kind::Secrets,
        Kind::KeyDerivation,
        Kind::KeyGeneration,
        Kind::Image,
        Kind::Archive,
        Kind::Addon,
    ];
}

#[derive(Clone, Copy)]
pub enum Target<'a> {
    Fd(Fd),
    Path(&'a [u8]),
    /// A directory, and a path that is resolved from it.
    PathIn(&'a [u8], &'a [u8]),
    PathAt(Fd, &'a [u8]),
    OsPath(&'a [bun_paths::OSPathChar]),
    /// It goes from one to the next.
    Many,
}

/// Called on any thread, before the callback of the task. The result can borrow from the task: it is dropped by then.
pub type WorkOf = unsafe fn(*mut Task) -> Work<'static>;

/// An [`OwnedTask`] for the [`WorkPool`].
pub trait PoolTask: OwnedTask {
    fn work(&self) -> Work<'_>;
}

/// A type that embeds an intrusive `task: Task` field. Declares the byte
/// offset of that field once and provides the canonical container-of recovery
/// used by every `fn(task: *mut Task)` thread-pool trampoline.
///
/// Implement via [`intrusive_work_task!`]; the supertrait carries the safety
/// contract so call sites need only assert "scheduled via this field".
pub trait IntrusiveWorkTask: bun_core::IntrusiveField<Task> {
    /// Safe accessor for the intrusive `task: Task` field
    /// (`&mut self.task`); [`Batch::from_owned`] uses this to install
    /// the callback without raw byte-offset arithmetic.
    #[inline]
    fn task_mut(&mut self) -> &mut Task {
        self.field_mut()
    }

    /// Back-compat alias for [`bun_core::IntrusiveField::from_field_ptr`].
    ///
    /// # Safety
    /// `task` must point to the [`Task`] field embedded in a live `Self`
    /// allocation, with provenance covering the whole allocation.
    #[inline(always)]
    unsafe fn from_task_ptr(task: *mut Task) -> *mut Self {
        // SAFETY: caller upholds the fn contract above.
        unsafe { Self::from_field_ptr(task) }
    }
}

// The only impl: `OwnedTask::__callback` trusts `from_task_ptr`, so no type may override it.
impl<T: bun_core::IntrusiveField<Task>> IntrusiveWorkTask for T {}

/// An [`IntrusiveWorkTask`] that a [`ThreadPool`] owns. [`Batch::from_owned`] performs the `Box` →
/// raw-pointer hand-off and [`__callback`](OwnedTask::__callback) recovers
/// `Box<Self>` via [`IntrusiveWorkTask::from_task_ptr`], so call sites never
/// touch `Box::into_raw`/`from_raw` directly.
///
/// [`run`](OwnedTask::run) executes on an arbitrary worker thread (hence the
/// `Send` bound).
pub trait OwnedTask: IntrusiveWorkTask + Send + 'static {
    /// Run the task. Receives ownership of the heap allocation; dropping
    /// `self` frees it.
    fn run(self: Box<Self>);

    /// The C-ABI thread-pool callback shim. Generic over `Self`; recovers the
    /// owning `Box<Self>` from the intrusive `*mut Task` and dispatches to
    /// [`OwnedTask::run`]. This is the **single** `Box::from_raw` for every
    /// `OwnedTask` implementor.
    #[doc(hidden)]
    unsafe fn __callback(task: *mut Task) {
        // SAFETY: `task` points to the `Task` field inside a `Box<Self>` that
        // `Batch::from_owned` leaked. The thread pool guarantees this
        // callback fires exactly once per scheduled task, so reclaiming the
        // `Box` here is sound.
        let this = unsafe { Box::from_raw(Self::from_task_ptr(task)) };
        this.run();
    }
}

/// Implements [`IntrusiveWorkTask`] for a struct that embeds an intrusive
/// `task: Task` field. Expands to [`bun_core::intrusive_field!`].
///
/// ```ignore
/// intrusive_work_task!(UninstallTask, task);
/// intrusive_work_task!([Ctx] CryptoJob<Ctx>, task);
/// ```
#[macro_export]
macro_rules! intrusive_work_task {
    // Generic/lifetime form. The leading `[..]` disambiguates from the
    // plain-type arm so the `:ty` fragment below never sees a `<const ..>`
    // and hard-errors.
    ([$($gen:tt)*] $ty:ty, $field:ident) => {
        ::bun_core::intrusive_field!([$($gen)*] $ty, $field: $crate::work_pool::Task);
    };
    ($ty:ty, $field:ident) => {
        ::bun_core::intrusive_field!($ty, $field: $crate::work_pool::Task);
    };
}

/// Implements [`OwnedTask`] (and the required `Send`) for a struct that
/// embeds an intrusive `task: Task` field and is scheduled fire-and-forget
/// via [`WorkPool::schedule_owned`]. Expands to [`intrusive_work_task!`] +
/// `unsafe impl Send` + the `run` forward — the implementor supplies only an
/// inherent `fn run_owned(self: Box<Self>)`.
///
/// The `Send` impl is part of the macro because every `OwnedTask` is *by
/// construction* sent to a worker thread — the per-type fields (raw `*mut
/// EventLoop`, `*const JSGlobalObject`) are auto-`!Send` only nominally. The
/// safety obligation
/// ("all fields are sound to move across threads") is restated once here
/// rather than at every `WorkPool::schedule(addr_of_mut!((*p).task))` site.
#[macro_export]
macro_rules! owned_task {
    ([$($gen:tt)*] $ty:ty, $field:ident) => {
        $crate::intrusive_work_task!([$($gen)*] $ty, $field);
        // SAFETY: see macro doc — the type is moved to a worker thread by design.
        unsafe impl<$($gen)*> ::core::marker::Send for $ty {}
        impl<$($gen)*> $crate::work_pool::OwnedTask for $ty {
            #[inline]
            fn run(self: ::std::boxed::Box<Self>) { <$ty>::run_owned(self) }
        }
    };
    ($ty:ty, $field:ident) => {
        $crate::intrusive_work_task!($ty, $field);
        // SAFETY: see macro doc — the type is moved to a worker thread by design.
        unsafe impl ::core::marker::Send for $ty {}
        impl $crate::work_pool::OwnedTask for $ty {
            #[inline]
            fn run(self: ::std::boxed::Box<Self>) { <$ty>::run_owned(self) }
        }
    };
}

impl Batch {
    /// [`OwnedTask::run`] gets the `Box` back on a thread of the pool that schedules the batch.
    pub fn from_owned<T: OwnedTask>(mut task: Box<T>) -> Batch {
        task.task_mut().callback = T::__callback;
        let raw = Box::into_raw(task);
        // SAFETY: `raw` is a live heap allocation, which the batch now owns. The `Task` is
        // projected from the raw pointer, so that it covers the whole allocation.
        unsafe { Batch::from(T::field_of(raw)) }
    }
}

static FAST: OnceLock<ThreadPool> = OnceLock::new();
static SLOW: OnceLock<Arc<SlowPool>> = OnceLock::new();

#[cold]
fn create_fast() -> ThreadPool {
    // Before this pool can take all the threads that the OS allows.
    WorkPool::slow().warm(1);
    ThreadPool::init(crate::thread_pool::Config {
        max_threads: u32::from(bun_core::get_thread_count()),
        stack_size: crate::thread_pool::POOL_THREAD_STACK_SIZE,
    })
    .without_blocking()
}

fn max_source_readers() -> Option<usize> {
    cfg!(any(target_os = "macos", windows)).then(|| crate::io_thread_pool::thread_count().into())
}

#[cold]
fn create_slow() -> Arc<SlowPool> {
    /// What Go's `net` package allows for lookups through libc.
    const WAITERS: usize = 500;

    let cores = usize::from(bun_core::get_thread_count());
    SlowPool::new(Limits {
        cores,
        source_readers: max_source_readers().unwrap_or(cores),
        waiters: WAITERS,
        idle_timeout: crate::thread_pool::IDLE_TIMEOUT,
    })
}

pub(crate) fn fast_threads_not_started() -> usize {
    let cores = usize::from(bun_core::get_thread_count());
    FAST.get().map_or(cores, ThreadPool::threads_not_started)
}

impl WorkPool {
    /// For what is [`Work::Fast`].
    #[inline]
    pub fn fast() -> &'static ThreadPool {
        FAST.get_or_init(create_fast)
    }

    fn slow() -> &'static Arc<SlowPool> {
        SLOW.get_or_init(create_slow)
    }

    /// Before the threads that parse take the cores, or all the threads that the OS allows.
    pub fn warm_source_readers() {
        Self::slow().warm(max_source_readers().unwrap_or(1));
    }

    /// For `bun:internal-for-testing`.
    pub fn slow_pool_counts() -> SlowPoolCounts {
        Self::slow().counts()
    }

    /// For `bun:internal-for-testing`.
    pub fn hold(is_held: bool) {
        static RELEASES: AtomicU32 = AtomicU32::new(0);

        Self::slow().hold_file_jobs(is_held);
        if !is_held {
            RELEASES.fetch_add(1, Ordering::Relaxed);
            return Futex::wake(&RELEASES, u32::MAX);
        }
        let releases = RELEASES.load(Ordering::Relaxed);
        let are_all_held = Arc::new(WaitGroup::init());
        for _ in 0..bun_core::get_thread_count() {
            Self::go(
                (Pending::new(Arc::clone(&are_all_held)), releases),
                |_| Work::Fast,
                |(pending, releases)| {
                    drop(pending);
                    while RELEASES.load(Ordering::Relaxed) == releases {
                        Futex::wait_forever(&RELEASES, releases);
                    }
                },
            );
        }
        are_all_held.wait();
    }

    /// SAFETY: as [`Batch::from`], and `work_of` can be called with `task`.
    pub unsafe fn schedule(task: *mut Task, work_of: WorkOf) {
        // SAFETY: fn contract.
        unsafe {
            match LaneId::of(&work_of(task)) {
                None => Self::fast().schedule(Batch::from(task)),
                Some(lane) => Self::slow().schedule(lane, task, work_of),
            }
        }
    }

    /// Schedule a heap-allocated task by value. The pool takes ownership of
    /// the `Box`; [`OwnedTask::run`] receives it back on a worker thread.
    /// Replaces the open-coded `Box::into_raw` + `&raw mut (*p).task` +
    /// `container_of`-in-callback pattern.
    pub fn schedule_owned<T: PoolTask>(mut task: Box<T>) {
        task.task_mut().callback = T::__callback;
        // SAFETY: as `Batch::from_owned`. Nothing else borrows the box until `__callback` takes it.
        unsafe {
            Self::schedule(T::field_of(Box::into_raw(task)), |task| {
                (*T::from_task_ptr(task)).work()
            });
        }
    }

    /// `Box::new` + [`schedule_owned`](Self::schedule_owned). Convenience for
    /// the common case where the task is constructed inline at the call site.
    #[inline]
    pub fn schedule_new<T: PoolTask>(task: T) {
        Self::schedule_owned(Box::new(task));
    }

    pub fn go<C: Send + 'static>(context: C, work: fn(&C) -> Work<'_>, function: fn(C)) {
        #[repr(C)]
        struct TaskType<C> {
            task: Task,
            context: C,
            work: fn(&C) -> Work<'_>,
            function: fn(C),
        }

        intrusive_work_task!([C] TaskType<C>, task);
        impl<C: Send + 'static> OwnedTask for TaskType<C> {
            fn run(self: Box<Self>) {
                (self.function)(self.context);
            }
        }
        impl<C: Send + 'static> PoolTask for TaskType<C> {
            fn work(&self) -> Work<'_> {
                (self.work)(&self.context)
            }
        }

        Self::schedule_new(TaskType {
            task: Task::default(),
            context,
            work,
            function,
        });
    }
}
