use std::sync::OnceLock;

use crate::{Mutex, ThreadPool};

pub use crate::thread_pool::Batch;
pub use crate::thread_pool::Task;

pub struct WorkPool;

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

    fn from_fn<C: Send + 'static>(context: C, function: fn(C)) -> Batch {
        // PERF: `function` is stored as a runtime field rather than
        // monomorphized into the callback — profile if it shows up on a hot path.
        #[repr(C)]
        struct TaskType<C> {
            task: Task,
            context: C,
            function: fn(C),
        }

        intrusive_work_task!([C] TaskType<C>, task);
        impl<C: Send + 'static> OwnedTask for TaskType<C> {
            fn run(self: Box<Self>) {
                (self.function)(self.context);
            }
        }

        Batch::from_owned(Box::new(TaskType {
            task: Task::default(),
            context,
            function,
        }))
    }
}

static POOL: OnceLock<ThreadPool> = OnceLock::new();

#[cold]
fn create(min_threads: u16) -> ThreadPool {
    ThreadPool::init(crate::thread_pool::Config {
        max_threads: u32::from(bun_core::get_thread_count().max(min_threads)),
        stack_size: crate::thread_pool::POOL_THREAD_STACK_SIZE,
    })
}

/// The threads for what libuv calls `UV__WORK_SLOW_IO`, which would otherwise hold up all other work.
fn slow_io_pool() -> &'static ThreadPool {
    // A thread that waits needs no CPU, so small machines get more than one for each.
    const MIN_THREADS: u16 = 16;
    static SLOW_IO_POOL: OnceLock<ThreadPool> = OnceLock::new();
    /// `has_workers` counts a thread that another caller is still trying to start.
    static START_LOCK: Mutex = Mutex::new();
    let pool = SLOW_IO_POOL.get_or_init(|| {
        create(MIN_THREADS)
            .named("Bun Slow IO")
            .without_spare_threads()
    });
    // If the OS cannot start the pool's first thread, what is scheduled on the pool never runs.
    let _guard = START_LOCK.lock_guard();
    pool.warm(1);
    if pool.has_workers() {
        pool
    } else {
        WorkPool::get()
    }
}

impl WorkPool {
    #[inline]
    pub fn get() -> &'static ThreadPool {
        POOL.get_or_init(|| create(0))
    }

    /// SAFETY: as [`Batch::from`].
    pub unsafe fn schedule(task: *mut Task) {
        // SAFETY: fn contract.
        Self::get().schedule(unsafe { Batch::from(task) });
    }

    /// Schedule a heap-allocated task by value. The pool takes ownership of
    /// the `Box`; [`OwnedTask::run`] receives it back on a worker thread.
    /// Replaces the open-coded `Box::into_raw` + `&raw mut (*p).task` +
    /// `container_of`-in-callback pattern.
    pub fn schedule_owned<T: OwnedTask>(task: Box<T>) {
        Self::get().schedule(Batch::from_owned(task));
    }

    /// `Box::new` + [`schedule_owned`](Self::schedule_owned). Convenience for
    /// the common case where the task is constructed inline at the call site.
    #[inline]
    pub fn schedule_new<T: OwnedTask>(task: T) {
        Self::schedule_owned(Box::new(task));
    }

    pub fn go<C: Send + 'static>(context: C, function: fn(C)) -> Result<(), bun_alloc::AllocError> {
        let batch = Batch::from_fn(context, function);
        Self::get().schedule(batch);
        Ok(())
    }

    /// As [`schedule`](Self::schedule), for a task that waits for the network or for the user.
    ///
    /// SAFETY: as [`Batch::from`].
    pub unsafe fn schedule_slow_io(task: *mut Task) {
        // SAFETY: fn contract.
        slow_io_pool().schedule(unsafe { Batch::from(task) });
    }

    /// As [`go`](Self::go), for a function that waits for the network or for the user.
    pub fn go_slow_io<C: Send + 'static>(context: C, function: fn(C)) {
        slow_io_pool().schedule(Batch::from_fn(context, function));
    }
}
