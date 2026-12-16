//! Hints that change no result. They were measured on x64 only, and do nothing elsewhere.

/// Recent Intel cores pass a store to the next load at once if both are a `mov` without an index. Otherwise it takes 7 cycles.
#[inline(always)]
pub(crate) fn in_register<T>(place: &T) -> &T {
    cfg_select! {
        all(target_arch = "x86_64", not(miri)) => {
            let mut place = core::ptr::from_ref(place);
            // SAFETY: there is no instruction, so the pointer stays as it is.
            unsafe {
                core::arch::asm!("/* {} */", inout(reg) place, options(pure, readonly, nostack, preserves_flags));
                &*place
            }
        }
        _ => place,
    }
}

/// `hint::prefetch_write` is a prefetch for reading on Bun's x64 baseline, and that costs more than it saves.
#[inline(always)]
pub(crate) fn will_write(address: usize) {
    cfg_select! {
        all(target_arch = "x86_64", not(miri)) => {
            // SAFETY: it never faults, and Nehalem to Haswell take it for a `nop`.
            unsafe {
                core::arch::asm!("prefetchw [{}]", in(reg) address, options(readonly, nostack, preserves_flags))
            };
        }
        _ => _ = address,
    }
}
