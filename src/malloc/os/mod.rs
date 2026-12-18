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

/// Until the system needs the memory, and then it holds zeros.
pub(crate) const PURGE_KEEPS_CONTENTS: bool = cfg!(all(target_os = "macos", not(miri)));

/// Zeroes the range. Linux shows one shared page for all that were only read, so there those are not written.
///
/// # Safety
/// The range must be writable and the caller's, and `start` a multiple of 8.
pub(crate) unsafe fn clear(start: usize, size: usize) {
    use crate::class::UNIT;
    use core::ptr::with_exposed_provenance_mut as at;
    let (mut from, end) = (start, start + size);
    // SAFETY: caller contract.
    unsafe {
        if cfg!(all(target_os = "linux", not(miri))) {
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

pub(crate) fn random() -> u64 {
    random_words::<1>()[0]
}

pub(crate) fn random_words<const N: usize>() -> [u64; N] {
    let mut words = [0; N];
    fill_random(&mut words);
    words
}

/// For when the system has no random bytes to give: `seed`, the clock, and where the stack is.
fn fill_weakly(words: &mut [u64], seed: u64) {
    use crate::bits::mix;
    let local = 0u8;
    let mut state = seed ^ now() ^ mix((&raw const local).addr() as u64);
    for word in words {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        *word = mix(state);
    }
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
