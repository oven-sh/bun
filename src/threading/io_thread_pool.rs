//! The threads that read files for the type checker, each until a program is loaded.

use std::sync::OnceLock;

use bun_core::env_var;

use crate::ThreadPool;

static POOL: OnceLock<ThreadPool> = OnceLock::new();

/// macOS holds an IORWLock on every file open, which is heavily contended after about 4 threads as of macOS 15.2.
pub(crate) fn thread_count() -> u16 {
    bun_core::get_thread_count().clamp(2, 4)
}

pub fn get() -> &'static ThreadPool {
    POOL.get_or_init(|| {
        ThreadPool::init(crate::thread_pool::Config {
            max_threads: u32::from(thread_count()),
            // Use a much smaller stack size for the IO thread pool
            stack_size: 512 * 1024,
        })
    })
}

pub fn uses_io_pool() -> bool {
    if env_var::feature_flag::BUN_FEATURE_FLAG_FORCE_IO_POOL.get() == Some(true) {
        // For testing.
        return true;
    }

    if env_var::feature_flag::BUN_FEATURE_FLAG_DISABLE_IO_POOL.get() == Some(true) {
        // For testing.
        return false;
    }

    // 4 was the sweet spot on macOS. Didn't check the sweet spot on Windows.
    #[cfg(any(target_os = "macos", windows))]
    return bun_core::get_thread_count() > 3;
    #[cfg(not(any(target_os = "macos", windows)))]
    return false;
}
