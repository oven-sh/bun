//! Hands items to one consumer, in order, on whichever thread of a pool has time.
//!
//! The owner may itself be a thread of that pool. It only ever waits for a thread that is in the
//! middle of an item, and otherwise runs the consumer itself, so a busy pool cannot deadlock it.

use std::collections::VecDeque;
use std::sync::Arc;

use crate::guarded::GuardedLock;
use crate::{Condition, Guarded, Mutex};
#[cfg(not(test))]
use crate::{ThreadPool, WorkPool};
#[cfg(test)]
use tests::{TestPool as ThreadPool, TestPool as WorkPool};

pub trait Consumer: Send + 'static {
    type Item: Send;
    type Error: Clone + Send;

    /// After an error, the items that follow are dropped.
    fn consume(&mut self, item: Self::Item) -> Result<(), Self::Error>;
}

struct State<C: Consumer> {
    /// `None` while a thread runs it or the owner keeps it, and once the queue is dropped.
    consumer: Option<C>,
    items: VecDeque<C::Item>,
    result: Result<(), C::Error>,
    /// A task is in the pool that has not started.
    is_scheduled: bool,
}

struct Shared<C: Consumer> {
    state: Guarded<State<C>>,
    item_done: Condition,
}

type Lock<'a, C> = GuardedLock<'a, State<C>, Mutex>;

impl<C: Consumer> Shared<C> {
    /// Consumes items until `keep` are left. Does nothing if another thread has the consumer.
    fn run<'a>(&'a self, mut state: Lock<'a, C>, keep: usize) -> Lock<'a, C> {
        let Some(mut consumer) = state.consumer.take() else {
            return state;
        };
        while state.items.len() > keep
            && let Some(item) = state.items.pop_front()
        {
            drop(state);
            let result = consumer.consume(item);
            state = self.state.lock();
            if result.is_err() {
                state.result = result;
                state.items.clear();
            }
            self.item_done.notify_one();
        }
        state.consumer = Some(consumer);
        state
    }

    fn wait_for_consumer<'a>(&'a self, mut state: Lock<'a, C>) -> Lock<'a, C> {
        while state.consumer.is_none() {
            self.item_done.wait_guarded(&mut state);
        }
        state
    }
}

pub struct SerialQueue<C: Consumer> {
    shared: Arc<Shared<C>>,
    /// The consumer, from `with_consumer` until the next `push` or error. No items wait meanwhile.
    kept: Option<C>,
    pool: &'static ThreadPool,
    max_backlog: usize,
}

impl<C: Consumer> SerialQueue<C> {
    pub fn new(pool: &'static ThreadPool, max_backlog: usize, consumer: C) -> Self {
        Self {
            shared: Arc::new(Shared {
                state: Guarded::init(State {
                    consumer: None,
                    items: VecDeque::new(),
                    result: Ok(()),
                    is_scheduled: false,
                }),
                item_done: Condition::default(),
            }),
            kept: Some(consumer),
            pool,
            max_backlog,
        }
    }

    /// Returns once at most `max_backlog` items wait. The error may be that of an earlier item.
    pub fn push(&mut self, item: C::Item) -> Result<(), C::Error> {
        let shared = &*self.shared;
        let mut state = shared.state.lock();
        state.result.clone()?;
        if let Some(consumer) = self.kept.take() {
            state.consumer = Some(consumer);
        }
        state.items.push_back(item);
        state = shared.run(state, self.max_backlog);
        while state.items.len() > self.max_backlog {
            shared.item_done.wait_guarded(&mut state);
        }
        state.result.clone()?;

        if !state.items.is_empty() && state.consumer.is_some() && !state.is_scheduled {
            state.is_scheduled = true;
            drop(state);
            WorkPool::go_in(self.pool, Arc::clone(&self.shared), |shared| {
                let mut state = shared.state.lock();
                state.is_scheduled = false;
                drop(shared.run(state, 0));
            });
        }
        Ok(())
    }

    /// `false` if [`Self::with_consumer`] is the better way to hand over the next item: it would
    /// not have to wait, and no other thread is worth waking or has time.
    pub fn should_push(&self, is_worth_a_thread: bool) -> bool {
        // `get_thread_count` gives a pool two threads even if there is one CPU.
        if is_worth_a_thread && self.pool.max_threads() > 2 && self.pool.available_threads() > 0 {
            return true;
        }
        if self.kept.is_some() {
            return false;
        }
        let state = self.shared.state.lock();
        !state.items.is_empty() || state.consumer.is_none()
    }

    /// Calls `f` on this thread, after every item has been consumed. Its error counts as an item's.
    pub fn with_consumer<R>(
        &mut self,
        f: impl FnOnce(&mut C) -> Result<R, C::Error>,
    ) -> Result<R, C::Error> {
        let shared = &*self.shared;
        let consumer = match &mut self.kept {
            Some(consumer) => consumer,
            kept => {
                let mut state = shared.run(shared.wait_for_consumer(shared.state.lock()), 0);
                state.result.clone()?;
                kept.insert(state.consumer.take().expect("`run` put it back"))
            }
        };
        f(consumer).inspect_err(|err| {
            let mut state = shared.state.lock();
            state.result = Err(err.clone());
            state.consumer = self.kept.take();
        })
    }
}

/// Drops the items that wait. The consumer has stopped and is dropped when this returns.
impl<C: Consumer> Drop for SerialQueue<C> {
    fn drop(&mut self) {
        if self.kept.is_none() {
            let mut state = self.shared.state.lock();
            state.items.clear();
            self.shared.wait_for_consumer(state).consumer = None;
        }
    }
}

#[cfg(test)]
mod tests {
    use std::sync::mpsc::{Sender, channel};
    use std::thread::{self, JoinHandle, ThreadId};

    use super::*;

    const BAD: usize = usize::MAX;

    struct Report(Sender<(usize, ThreadId)>);

    impl Consumer for Report {
        type Item = usize;
        type Error = ();

        fn consume(&mut self, item: usize) -> Result<(), ()> {
            thread::yield_now();
            if item == BAD {
                return Err(());
            }
            self.0.send((item, thread::current().id())).map_err(drop)
        }
    }

    /// The threads of a real pool call into mimalloc and C++, which a test program does not link.
    pub struct TestPool {
        /// No task starts while this is locked.
        busy: Guarded<()>,
        threads: Guarded<Vec<JoinHandle<()>>>,
    }

    impl TestPool {
        const fn new() -> Self {
            Self {
                busy: Guarded::new(()),
                threads: Guarded::new(Vec::new()),
            }
        }

        pub(super) fn max_threads(&self) -> usize {
            usize::MAX
        }

        pub(super) fn available_threads(&self) -> usize {
            usize::MAX
        }

        pub(super) fn go_in<C: Send + 'static>(&'static self, context: C, function: fn(C)) {
            let thread = thread::Builder::new().spawn(move || {
                drop(self.busy.lock());
                function(context);
            });
            self.threads.lock().push(thread.unwrap());
        }

        fn join(&self) {
            for thread in self.threads.lock().drain(..) {
                thread.join().unwrap();
            }
        }
    }

    #[test]
    fn another_thread_consumes_in_order() {
        static POOL: TestPool = TestPool::new();
        let (sender, consumed) = channel();
        let mut queue = SerialQueue::new(&POOL, 2, Report(sender));
        assert!(!queue.should_push(false));
        assert!(queue.should_push(true));
        queue.push(0).unwrap();
        assert_ne!(consumed.recv().unwrap().1, thread::current().id());
        (1..100).try_for_each(|item| queue.push(item)).unwrap();
        queue.with_consumer(|report| report.consume(100)).unwrap();
        queue.push(101).unwrap();
        queue.with_consumer(|report| report.consume(102)).unwrap();
        assert!(consumed.try_iter().map(|(item, _)| item).eq(1..=102));
        POOL.join();
    }

    #[test]
    fn the_owner_consumes_if_the_pool_is_busy() {
        static POOL: TestPool = TestPool::new();
        let busy = POOL.busy.lock();
        let (sender, consumed) = channel();
        let mut queue = SerialQueue::new(&POOL, 2, Report(sender));
        let here = |item| (item, thread::current().id());
        (0..10).try_for_each(|item| queue.push(item)).unwrap();
        assert!(consumed.try_iter().eq((0..8).map(here)));
        queue.with_consumer(|_| Ok(())).unwrap();
        assert!(consumed.try_iter().eq((8..10).map(here)));
        drop(busy);
        POOL.join();
    }

    #[test]
    fn nothing_follows_an_error() {
        static POOL: TestPool = TestPool::new();
        for is_pushed in [true, false] {
            let (sender, consumed) = channel();
            let mut queue = SerialQueue::new(&POOL, 2, Report(sender));
            let _ = match is_pushed {
                true => queue.push(BAD),
                false => queue.with_consumer(|report| report.consume(BAD)),
            };
            let _ = queue.push(0);
            assert_eq!(queue.with_consumer(|report| report.consume(1)), Err(()));
            assert_eq!(queue.push(2), Err(()));
            assert_eq!(consumed.try_iter().count(), 0);
        }
        POOL.join();
    }

    #[test]
    fn the_consumer_does_not_outlive_the_queue() {
        static POOL: TestPool = TestPool::new();
        let (sender, consumed) = channel();
        let mut queue = SerialQueue::new(&POOL, 100, Report(sender));
        (0..100).try_for_each(|item| queue.push(item)).unwrap();
        consumed.recv().unwrap();
        drop(queue);
        consumed.try_iter().for_each(drop);
        assert_eq!(
            consumed.try_recv(),
            Err(std::sync::mpsc::TryRecvError::Disconnected)
        );
        POOL.join();
    }
}
