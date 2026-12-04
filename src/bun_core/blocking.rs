//! Lets debug builds catch a call to the file system on a thread that must not wait for it.

use core::cell::Cell;

#[thread_local]
static IS_FORBIDDEN: Cell<bool> = Cell::new(false);

pub fn forbid_on_this_thread() {
    IS_FORBIDDEN.set(true);
}

#[inline]
#[track_caller]
pub fn debug_assert_allowed() {
    debug_assert!(
        !IS_FORBIDDEN.get(),
        "a task that is `Work::Fast` calls the file system"
    );
}

/// Until it is dropped.
#[must_use]
pub struct Allowed {
    was_forbidden: bool,
}

pub fn allow() -> Allowed {
    Allowed {
        was_forbidden: IS_FORBIDDEN.replace(false),
    }
}

impl Drop for Allowed {
    fn drop(&mut self) {
        IS_FORBIDDEN.set(self.was_forbidden);
    }
}
