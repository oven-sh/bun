//! The calling thread's record, or `NOT_STARTED`.

use crate::thread::{NOT_STARTED, Thread};

/// A thread local costs a call on macOS. No library has this slot: libpthread's private/pthread/tsd_private.h.
#[cfg(all(target_os = "macos", not(miri)))]
const SLOT: usize = 96;

cfg_select! {
    all(target_os = "macos", target_arch = "aarch64", not(miri)) => {
        #[inline(always)]
        fn slot() -> *mut Option<&'static Thread> {
            let slots: *mut Option<&'static Thread>;
            // SAFETY: only reads the register that points to this thread's slots.
            unsafe {
                core::arch::asm!("mrs {}, tpidrro_el0", out(reg) slots, options(pure, nomem, nostack, preserves_flags))
            };
            slots.map_addr(|it| it & !7).wrapping_add(SLOT)
        }

        #[inline(always)]
        pub(crate) fn get() -> &'static Thread {
            // SAFETY: the slot is this thread's, starts as null and is only written by `set`.
            unsafe { slot().read() }.unwrap_or(&NOT_STARTED)
        }

        pub(crate) fn set(thread: &'static Thread) {
            // SAFETY: as in `get`.
            unsafe { slot().write(Some(thread).filter(|it| it.is_started())) };
        }
    }
    all(target_os = "macos", target_arch = "x86_64", not(miri)) => {
        #[inline(always)]
        pub(crate) fn get() -> &'static Thread {
            let thread: *const Thread;
            // SAFETY: the slot is this thread's, starts as null and is only written by `set`.
            unsafe {
                core::arch::asm!("mov {}, gs:[{}]", out(reg) thread, const SLOT * 8, options(pure, readonly, nostack, preserves_flags));
                thread.as_ref().unwrap_or(&NOT_STARTED)
            }
        }

        pub(crate) fn set(thread: &'static Thread) {
            let thread = Some(thread).filter(|it| it.is_started());
            let thread = thread.map_or(core::ptr::null(), core::ptr::from_ref);
            // SAFETY: as in `get`.
            unsafe {
                core::arch::asm!("mov gs:[{}], {}", const SLOT * 8, in(reg) thread, options(nostack, preserves_flags))
            };
        }
    }
    target_os = "android" => {
        /// A thread local is emulated here, and its first use calls `malloc`.
        #[inline(always)]
        pub(crate) fn get() -> &'static Thread {
            let Some(key) = super::exit_key() else {
                return &NOT_STARTED;
            };
            // SAFETY: the key's value is null or a `&'static Thread`.
            unsafe { libc::pthread_getspecific(key).cast::<Thread>().as_ref() }
                .unwrap_or(&NOT_STARTED)
        }

        pub(crate) fn set(thread: &'static Thread) {
            super::set_exit_value(Some(thread).filter(|it| it.is_started()));
        }
    }
    _ => {
        #[thread_local]
        static CURRENT: core::cell::Cell<&'static Thread> = core::cell::Cell::new(&NOT_STARTED);

        #[inline(always)]
        pub(crate) fn get() -> &'static Thread {
            CURRENT.get()
        }

        pub(crate) fn set(thread: &'static Thread) {
            CURRENT.set(thread);
        }
    }
}
