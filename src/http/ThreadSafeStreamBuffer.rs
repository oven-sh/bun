use bun_io::StreamBuffer;
use bun_ptr::RefPtr;
use bun_threading::guarded::GuardedLock;
use bun_threading::{Guarded, Mutex};

#[derive(bun_ptr::ThreadSafeRefCounted)]
pub struct ThreadSafeStreamBuffer {
    buffer: Guarded<StreamBuffer>,
    /// Intrusive atomic refcount: 1 for main thread and 1 for http thread.
    pub(crate) ref_count: bun_ptr::ThreadSafeRefCount<ThreadSafeStreamBuffer>,
}

impl ThreadSafeStreamBuffer {
    pub fn new() -> RefPtr<Self> {
        RefPtr::new(Self {
            buffer: Guarded::default(),
            ref_count: bun_ptr::ThreadSafeRefCount::init(),
        })
    }

    /// Locks the mutex; the guard unlocks it on `Drop`.
    #[inline]
    pub fn lock(&self) -> GuardedLock<'_, StreamBuffer, Mutex> {
        self.buffer.lock()
    }
}
