//! Python can fork. What was waited for, and the threads that worked on it, stay with the parent.

use core::cell::Cell;
use core::sync::atomic::{AtomicU8, Ordering};

#[unsafe(export_name = "Bun__generationOfProcess")]
static GENERATION: AtomicU8 = AtomicU8::new(1);

/// Never 0.
#[inline]
pub fn generation() -> u8 {
    GENERATION.load(Ordering::Relaxed)
}

pub fn start_generation() {
    GENERATION.store(generation() % u8::MAX + 1, Ordering::Relaxed);
}

/// False in a child.
#[derive(Default)]
pub struct Flag(Cell<u8>);

impl Flag {
    #[inline]
    pub fn get(&self) -> bool {
        self.0.get() == generation()
    }

    #[inline]
    pub fn set(&self, value: bool) {
        self.0.set(if value { generation() } else { 0 });
    }

    pub fn replace(&self, value: bool) -> bool {
        let old = self.get();
        self.set(value);
        old
    }
}

/// Leaks what was there.
///
/// # Safety
/// In a child that has one thread, which borrows nothing from `place`. What differs is in an `UnsafeCell`.
pub unsafe fn overwrite<T>(place: *const T, value: T) {
    // SAFETY: fn contract.
    unsafe { place.cast_mut().write(value) }
}

/// Statics, and a function that gives them their first values again.
#[macro_export]
macro_rules! statics_of_threads {
    ($reset_visibility:vis fn $reset:ident; $($(#[$attribute:meta])* $visibility:vis static $name:ident: $type:ty = $value:expr;)*) => {
        $($(#[$attribute])* $visibility static $name: $type = $value;)*

        /// # Safety
        /// See `bun_core::fork::overwrite`.
        #[cfg(unix)]
        $reset_visibility unsafe fn $reset() {
            // SAFETY: fn contract.
            $(unsafe { $crate::fork::overwrite(&raw const $name, const { $value }) };)*
        }
    };
}
