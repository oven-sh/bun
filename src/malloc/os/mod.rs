//! System calls. This crate is below `bun_sys`, and nothing here may allocate while a lock is held.

#[cfg(any(windows, all(test, not(miri))))]
mod patience;
pub(crate) mod tls;
#[cfg(all(target_os = "linux", not(miri)))]
mod vdso;

#[cfg(unix)]
mod unix;
#[cfg(unix)]
pub(crate) use unix::*;

#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::*;

use core::ptr::with_exposed_provenance_mut as at;

/// Until the system needs the memory, and then it holds zeros.
pub(crate) const PURGE_KEEPS_CONTENTS: bool = cfg!(all(target_os = "macos", not(miri)));

/// Rust takes some bytes of a freed block for never written, like the padding of a struct, and to read those is
/// undefined. From here on the range holds what the processor finds there.
///
/// # Safety
/// The range must be writable and the caller's, with contents that nothing needs: Miri gets other ones.
#[inline(always)]
pub(crate) unsafe fn settle(start: usize, size: usize) {
    cfg_select! {
        // No assembly there. `clear` gets units of each kind: all zeros, and not zero from the first word or after it.
        miri => {
            use crate::class::UNIT;
            for unit in (start..start + size).step_by(UNIT) {
                let size = (start + size - unit).min(UNIT);
                // SAFETY: caller contract.
                unsafe {
                    at::<u8>(unit).write_bytes(0, size);
                    match unit / UNIT % 3 {
                        0 => {}
                        1 => at::<u8>(unit).write(1),
                        _ => at::<u8>(unit + size - 1).write(1),
                    }
                }
            }
        }
        _ => {
            _ = size;
            // SAFETY: the template is only a comment. Without `nomem` or `readonly`, the assembly stands for writing the range.
            unsafe {
                core::arch::asm!("/* {} */", in(reg) start, options(nostack, preserves_flags))
            };
        }
    }
}

/// Zeroes the range. Linux shows one shared page for all that were only read, so there those are not written.
///
/// # Safety
/// The range must be writable and the caller's, and `start` a multiple of 8.
pub(crate) unsafe fn clear(start: usize, size: usize) {
    use crate::class::UNIT;
    let (mut from, end) = (start, start + size);
    // SAFETY: caller contract.
    unsafe {
        if cfg!(target_os = "linux") {
            settle(start, size);
            let is_zero = |words: &[u64; 32]| words.iter().fold(0, |all, it| all | it) == 0;
            for unit in (0..size / UNIT).map(|index| start + index * UNIT) {
                if at::<u64>(unit).read() == 0
                    && (*at::<[[u64; 32]; UNIT / 256]>(unit)).iter().all(is_zero)
                {
                    at::<u8>(from).write_bytes(0, unit - from);
                    from = unit + UNIT;
                }
            }
        }
        at::<u8>(from).write_bytes(0, end - from);
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    extern crate std;

    use super::*;
    use crate::class::UNIT;

    /// Units that nothing wrote. Miri's `settle` leaves zeros in the first and the fourth, and not in the two between.
    fn unwritten(units: usize) -> usize {
        let memory = std::boxed::Box::<[u8]>::new_uninit_slice((units + 3) * UNIT);
        (std::boxed::Box::leak(memory)
            .as_mut_ptr()
            .expose_provenance())
        .next_multiple_of(3 * UNIT)
    }

    #[test]
    fn clear_leaves_zeros_where_nothing_was_written() {
        const SIZE: usize = 7 * UNIT;
        let start = unwritten(7);
        // SAFETY: the units are this test's, and `clear` initializes them.
        unsafe {
            clear(start, SIZE);
            assert!(*at::<[u8; SIZE]>(start) == [0; SIZE]);
        }
    }

    /// Natively the answer goes by the time that a read takes. `own_process.rs` checks it there, by the page faults.
    #[test]
    #[cfg(miri)]
    fn absent_tail_reads_what_nothing_wrote() {
        let start = unwritten(4);
        // SAFETY: the units are this test's.
        let absent = unsafe { [absent_tail(start, 4, UNIT), absent_tail(start, 3, UNIT)] };
        // Miri's clock goes on while it reads, so the fourth unit counts as absent.
        assert_eq!(absent, [1, 0]);
    }
}

/// What memory holds after the system took it back.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Purged {
    #[cfg(unix)]
    Zeroed,
    /// Faults until it is committed, and is zero then.
    #[cfg(windows)]
    Decommitted,
    Undefined,
}

#[derive(Default)]
pub(crate) struct ProcessInfo {
    pub(crate) user_ms: usize,
    pub(crate) system_ms: usize,
    pub(crate) rss: usize,
    pub(crate) peak_rss: usize,
    pub(crate) commit: usize,
    pub(crate) peak_commit: usize,
    pub(crate) page_faults: usize,
}

/// For when the system has no random bytes to give: the clock, and where the stack is.
fn weak_random() -> u64 {
    let local = 0u8;
    crate::bits::mix(now() ^ crate::bits::mix((&raw const local).addr() as u64))
}

fn has_prefix(entry: &[u8], prefix: &[u8]) -> bool {
    (entry.get(..prefix.len())).is_some_and(|start| start.eq_ignore_ascii_case(prefix))
}

/// Decides how near to a limit `map_at` goes.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum MapFor {
    LargeBlocks,
    SmallBlocks,
    /// The first small blocks of one size in a typed heap, which no other memory can serve.
    FirstOfSize,
}

#[cfg_attr(not(target_os = "linux"), expect(dead_code))]
pub(crate) enum MapError {
    NoMemory,
    Occupied,
}

#[cfg(not(target_os = "linux"))]
mod sparse {
    const _: () = assert!(!crate::domain::ENABLED, "domains need Linux");

    pub(crate) fn map_at(
        _start: usize,
        _size: usize,
        _purpose: super::MapFor,
    ) -> Result<(), super::MapError> {
        Err(super::MapError::NoMemory)
    }

    pub(crate) unsafe fn unmap(_start: usize, _size: usize) -> bool {
        false
    }

    pub(crate) fn address_space_left(_: Option<usize>) -> usize {
        usize::MAX
    }

    pub(crate) fn max_stretches() -> usize {
        0
    }
}
#[cfg(not(target_os = "linux"))]
pub(crate) use sparse::*;

pub(crate) mod asan {
    #[cfg(bun_asan)]
    unsafe extern "C" {
        safe fn __asan_poison_memory_region(start: usize, size: usize);
        safe fn __asan_unpoison_memory_region(start: usize, size: usize);
    }

    #[inline(always)]
    pub(crate) fn poison(_start: usize, _size: usize) {
        #[cfg(bun_asan)]
        __asan_poison_memory_region(_start, _size);
    }

    #[inline(always)]
    pub(crate) fn unpoison(_start: usize, _size: usize) {
        #[cfg(bun_asan)]
        __asan_unpoison_memory_region(_start, _size);
    }
}
