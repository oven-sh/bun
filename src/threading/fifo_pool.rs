//! A thread pool that starts tasks in FIFO order.

use core::cell::Cell;
use core::ptr;
use std::collections::VecDeque;
use std::thread::JoinHandle;

use crate::thread_pool::{Task, exit_spawn_failed};
use crate::work_pool::{FnTask, task_from_owned};
use crate::{Condition, Guarded};

struct QueuedTask(*mut Task);

// SAFETY: a `Task` is scheduled in order to run on another thread.
unsafe impl Send for QueuedTask {}

struct State {
    tasks: VecDeque<QueuedTask>,
    thread_count: usize,
    /// Threads that are waiting or starting.
    idle_count: usize,
}

pub struct Config {
    pub name: &'static str,
    pub max_threads: usize,
    pub stack_size: usize,
    pub on_thread_start: fn(),
    /// Otherwise they exit after a timeout, except the last one. Windows cancels the pending I/O of a thread that exits.
    pub keeps_idle_threads: bool,
}

pub struct FifoPool {
    config: Config,
    state: Guarded<State>,
    task_available: Condition,
}

thread_local! {
    static CURRENT_POOL: Cell<*const FifoPool> = const { Cell::new(ptr::null()) };
    static CONTINUATION: Cell<*mut Task> = const { Cell::new(ptr::null_mut()) };
}

impl FifoPool {
    pub const fn new(config: Config) -> FifoPool {
        FifoPool {
            config,
            state: Guarded::new(State {
                tasks: VecDeque::new(),
                thread_count: 0,
                idle_count: 0,
            }),
            task_available: Condition::new(),
        }
    }

    /// SAFETY: as [`Batch::from`](crate::thread_pool::Batch::from).
    pub unsafe fn schedule(&'static self, task: *mut Task) {
        let mut state = self.state.lock();
        state.tasks.push_back(QueuedTask(task));
        let should_add_threads = state.idle_count < state.tasks.len();
        // Under the lock, so that the first threads cannot run dry and sleep again while a burst is waking the others.
        self.task_available.notify_one();
        drop(state);
        if should_add_threads {
            self.add_threads();
        }
    }

    /// Runs `task` on the calling thread if no thread has taken it yet.
    pub fn run_if_queued(&self, task: *mut Task) {
        let mut state = self.state.lock();
        let index = state.tasks.iter().position(|queued| queued.0 == task);
        let Some(QueuedTask(queued)) = index.and_then(|index| state.tasks.remove(index)) else {
            return;
        };
        drop(state);
        // SAFETY: as in `run`.
        unsafe { ((*queued).callback)(queued) };
    }

    /// If spawning fails, tasks wait for the existing threads.
    fn add_threads(&'static self) {
        loop {
            let mut state = self.state.lock();
            if state.idle_count >= state.tasks.len()
                || state.thread_count == self.config.max_threads
            {
                return;
            }
            state.thread_count += 1;
            state.idle_count += 1;
            drop(state);
            let Err(err) = self.spawn() else {
                continue;
            };
            let mut state = self.state.lock();
            state.thread_count -= 1;
            state.idle_count -= 1;
            if state.thread_count == 0 {
                drop(state);
                exit_spawn_failed(&err);
            }
            return;
        }
    }

    fn spawn(&'static self) -> std::io::Result<JoinHandle<()>> {
        std::thread::Builder::new()
            .name(self.config.name.into())
            .stack_size(self.config.stack_size)
            .spawn(|| self.run())
    }

    pub fn max_threads(&self) -> usize {
        self.config.max_threads
    }

    pub fn has_current_thread(&self) -> bool {
        ptr::eq(CURRENT_POOL.get(), self)
    }

    /// Queues `task` when the current task returns, so that no other thread has to be woken for it.
    /// SAFETY: as [`schedule`](Self::schedule).
    pub unsafe fn schedule_continuation(&'static self, task: *mut Task) {
        if self.has_current_thread() && CONTINUATION.get().is_null() {
            CONTINUATION.set(task);
        } else {
            // SAFETY: fn contract.
            unsafe { self.schedule(task) };
        }
    }

    pub fn go(&'static self, job: impl FnOnce() + Send + 'static) {
        // SAFETY: nothing else reaches the task of a box that was given up.
        unsafe { self.schedule(task_from_owned(FnTask::boxed(job))) };
    }

    fn run(&self) {
        const IDLE_TIMEOUT_NS: u64 = 10_000_000_000;

        (self.config.on_thread_start)();
        CURRENT_POOL.set(self);
        let mut state = self.state.lock();
        loop {
            while let Some(QueuedTask(task)) = state.tasks.pop_front() {
                state.idle_count -= 1;
                drop(state);
                // SAFETY: a scheduled task is live until its callback runs, and it is dequeued once.
                unsafe { ((*task).callback)(task) };
                state = self.state.lock();
                state.idle_count += 1;
                let continuation = CONTINUATION.replace(ptr::null_mut());
                if !continuation.is_null() {
                    state.tasks.push_back(QueuedTask(continuation));
                }
            }
            if state.idle_count == 1 || self.config.keeps_idle_threads {
                self.task_available.wait_guarded(&mut state);
            } else if self
                .task_available
                .timed_wait_guarded(&mut state, IDLE_TIMEOUT_NS)
                .is_err()
                && state.tasks.is_empty()
                && state.idle_count > 1
            {
                state.thread_count -= 1;
                state.idle_count -= 1;
                return;
            }
        }
    }
}
