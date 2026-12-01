//! Input that changes while it is read: by another thread with `FUZZ_RACE=1`, or right before the loads in the modes with `race`, which can be repeated.

use std::sync::LazyLock;
use std::sync::atomic::Ordering::{Relaxed, SeqCst};
use std::sync::atomic::{AtomicBool, AtomicPtr, AtomicU64, AtomicUsize};

use crate::Choices;

static START: AtomicPtr<u8> = AtomicPtr::new(std::ptr::null_mut());
static LEN: AtomicUsize = AtomicUsize::new(0);
static LAST_LOAD: AtomicUsize = AtomicUsize::new(0);
static LOADS: AtomicUsize = AtomicUsize::new(0);
static IS_BUSY: AtomicBool = AtomicBool::new(false);
static RANDOM: AtomicU64 = AtomicU64::new(0);
static PLAN: AtomicU64 = AtomicU64::new(0);
static COUNTDOWN: AtomicUsize = AtomicUsize::new(0);
static PERIOD: AtomicUsize = AtomicUsize::new(0);

/// From this first byte of a plan on.
const ANY_KIND: usize = 128;

pub static HAS_THREAD: LazyLock<bool> = LazyLock::new(|| {
    std::env::var_os("FUZZ_RACE")
        .map(|_| std::thread::spawn(change_forever))
        .is_some()
});
pub static IS_ON: LazyLock<bool> = LazyLock::new(|| *HAS_THREAD || cfg!(racing_loads));

fn random() -> usize {
    let next = RANDOM
        .load(Relaxed)
        .wrapping_mul(0x5851_F42D_4C95_7F2D)
        .wrapping_add(0x1405_7B7E_F767_814F);
    RANDOM.store(next, Relaxed);
    (next >> 24) as usize
}

/// # Safety
/// `len` bytes from `start` on are allocated. That others read them is the point.
unsafe fn change_around(start: *mut u8, len: usize, at: usize) {
    let [kind, offset, count, byte, step, ..] = random().to_le_bytes().map(usize::from);
    let (at, count, step) = match kind >> 5 {
        0..4 => (at + offset % 8, 1, 1),
        4 => (at, count % 16, 1),
        5 => ((at + offset).saturating_sub(128), count % 8, 1),
        6 => (at, 4 * count, 1),
        _ => (at.saturating_sub(16 * offset), count, step + 61),
    };
    for at in (at..len).step_by(step).take(count) {
        // SAFETY: the caller's contract.
        unsafe {
            start.add(at).write_volatile(match kind % 4 {
                0 => *start.add(at) ^ 1 << (byte % 8),
                1 => *start.add((at + byte) % len),
                2 => byte as u8,
                _ => (byte as u8 % 2).wrapping_neg(),
            });
        }
    }
}

/// So that much of what is read makes sense.
///
/// # Safety
/// As above.
unsafe fn change_and_restore(start: *mut u8, len: usize, at: usize) {
    let bits = [1 << (random() % 8), random() as u8][random() % 2];
    let range = at..len.min(at + (1 << (random() % 18)));
    for at in range.clone().chain(range) {
        // SAFETY: the caller's contract.
        unsafe {
            start
                .add(at)
                .write_volatile(start.add(at).read_volatile() ^ bits)
        };
    }
}

fn change_forever() {
    loop {
        IS_BUSY.store(true, SeqCst);
        let (len, start) = (LEN.load(SeqCst), START.load(Relaxed));
        if len != 0 {
            let restores = PLAN.load(Relaxed) as usize % 256 < ANY_KIND || random() % 4 == 0;
            let change = if restores {
                change_and_restore
            } else {
                change_around
            };
            // SAFETY: `while_changing` waits for this.
            unsafe { change(start, len, random() % len) };
        }
        IS_BUSY.store(false, SeqCst);
        (0..PERIOD.load(Relaxed)).for_each(|_| std::hint::spin_loop());
        while LEN.load(Relaxed) == 0 {
            std::hint::spin_loop();
        }
    }
}

/// Which loads find what, by chance and by their place in the code.
pub fn plan(seed: u64) {
    PLAN.store(seed, Relaxed);
    LAST_LOAD.store(0, Relaxed);
    LOADS.store(0, Relaxed);
    RANDOM.store(seed, Relaxed);
}

/// A hash of those since the plan was made.
pub fn loads() -> usize {
    LOADS.load(Relaxed)
}

/// A plan that goes by the number of loads.
#[derive(Clone, Copy, Debug)]
pub struct Rhythm {
    pub seed: u64,
    delay: usize,
    period: usize,
}

impl Rhythm {
    pub fn new(choices: &mut Choices<'_>) -> Self {
        Self {
            seed: choices.byte().into(),
            delay: choices.len(11) - 1,
            period: choices.len(12) - 1,
        }
    }

    /// Without a race, the bytes change beforehand.
    pub fn while_changing<T>(self, bytes: *const [u8], read: impl FnOnce() -> T) -> T {
        let few_sites = (self.seed % 8).saturating_sub(4);
        plan(self.seed >> 3 << 24 | few_sites << 16 | self.seed % 8 | ANY_KIND as u64);
        COUNTDOWN.store(self.delay >> few_sites, Relaxed);
        PERIOD.store(self.period >> few_sites, Relaxed);
        if !*IS_ON && !bytes.is_empty() {
            // SAFETY: as for the function below.
            unsafe { change_around(bytes as _, bytes.len(), random() % bytes.len()) };
        }
        while_changing(bytes, read)
    }
}

/// `bytes` are on the heap, and stay there.
pub fn while_changing<T>(bytes: *const [u8], read: impl FnOnce() -> T) -> T {
    if !*IS_ON {
        return read();
    }
    START.store(bytes as _, Relaxed);
    LEN.store(bytes.len(), SeqCst);
    let _also_after_a_panic = End;
    read()
}

struct End;

impl Drop for End {
    fn drop(&mut self) {
        LEN.store(0, SeqCst);
        while IS_BUSY.load(SeqCst) {
            std::hint::spin_loop();
        }
    }
}

/// `site` is the address of the code.
#[cfg(racing_loads)]
#[inline(never)]
fn change(offset: usize, len: usize, site: usize) {
    let [kind, rarity, few_sites, sites, ..] = PLAN.load(Relaxed).to_le_bytes().map(usize::from);
    let last = LAST_LOAD.swap(offset, Relaxed);
    LOADS.store(
        (loads() ^ offset).wrapping_mul(0x100_0000_01B3) ^ 1,
        Relaxed,
    );
    let site = site
        .wrapping_sub(change as *const () as usize)
        .wrapping_mul(0x9E37_79B1)
        >> 16;
    if (site ^ sites) % (1 << (few_sites % 8)) != 0 || random() % (1 << (rarity % 14)) != 0 {
        return;
    }
    if let left @ 1.. = COUNTDOWN.swap(PERIOD.load(Relaxed), Relaxed) {
        return COUNTDOWN.store(left - 1, Relaxed);
    }
    // SAFETY: the reader waits for this.
    let all = unsafe { std::slice::from_raw_parts_mut(START.load(Relaxed), LEN.load(Relaxed)) };
    let len = len.min(all.len() - offset);
    match if kind < ANY_KIND {
        kind % 6
    } else {
        random() % 12
    } {
        0 => all[offset + random() % len] ^= 1 << (random() % 8),
        1 => all[offset..][..len].fill_with(|| random() as u8),
        2 => all[offset..][..len].fill(0),
        3 => all[offset..][..len].fill(!0),
        4 | 5 => {
            let last = last.min(all.len() - len);
            all.copy_within(last..last + len, offset);
        }
        // SAFETY: a slice.
        _ => unsafe { change_around(all.as_mut_ptr(), all.len(), offset) },
    }
}

#[cfg(racing_loads)]
#[inline(always)]
fn before_load(at: *const u8, len: usize) {
    let offset = at.addr().wrapping_sub(START.load(Relaxed).addr());
    if offset < LEN.load(Relaxed) && len != 0 {
        change(offset, len, core::arch::return_address!().addr());
    }
}

/// What `-fsanitize-coverage=trace-loads` calls. It goes with any other part of a mode, but misses wider loads and `memcpy`.
#[cfg(all(racing_loads, not(sanitize = "address")))]
mod hooks {
    macro_rules! hooks {
        ($($len:literal)*) => {$(const _: () = {
            #[unsafe(export_name = concat!("__sanitizer_cov_load", $len))]
            extern "C" fn hook(at: *const u8) {
                super::before_load(at, $len);
            }
        };)*};
    }

    hooks!(1 2 4 8 16);
}

/// What AddressSanitizer calls.
#[cfg(all(racing_loads, sanitize = "address"))]
mod hooks {
    use super::before_load;

    unsafe extern "C" {
        fn __asan_loadN(at: *const u8, len: usize);
        fn __asan_storeN(at: *const u8, len: usize);
    }

    macro_rules! hooks {
        ($($load:ident $store:ident ($($parameter:ident)?) $len:tt;)*) => {$(
            #[unsafe(no_mangle)]
            unsafe extern "C" fn $load(at: *const u8, $($parameter: usize)?) {
                before_load(at, $len);
                // SAFETY: it only checks.
                unsafe { __asan_loadN(at, $len) };
            }

            #[unsafe(no_mangle)]
            unsafe extern "C" fn $store(at: *const u8, $($parameter: usize)?) {
                // SAFETY: it only checks.
                unsafe { __asan_storeN(at, $len) };
            }
        )*};
    }

    hooks! {
        race_load1 race_store1 () 1;
        race_load2 race_store2 () 2;
        race_load4 race_store4 () 4;
        race_load8 race_store8 () 8;
        race_load16 race_store16 () 16;
        race_loadN race_storeN (len) len;
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn race_memmove(to: *mut u8, from: *const u8, len: usize) -> *mut u8 {
        before_load(from, len);
        // SAFETY: the caller's contract.
        unsafe { to.copy_from(from, len) };
        to
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn race_memcpy(to: *mut u8, from: *const u8, len: usize) -> *mut u8 {
        before_load(from, len);
        // SAFETY: the caller's contract.
        unsafe { to.copy_from(from, len) };
        to
    }

    #[unsafe(no_mangle)]
    unsafe extern "C" fn race_memset(to: *mut u8, byte: i32, len: usize) -> *mut u8 {
        // SAFETY: the caller's contract.
        unsafe { to.write_bytes(byte as u8, len) };
        to
    }
}
