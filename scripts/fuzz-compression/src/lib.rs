//! What the targets in `bin/` share.
#![feature(cfg_sanitize)]
#![cfg_attr(racing_loads, feature(return_address))]

use std::fmt::{Arguments, Debug};
use std::hash::{DefaultHasher, Hasher};
use std::sync::LazyLock;
use std::sync::atomic::{AtomicUsize, Ordering};

pub mod allocator;
#[cfg(counted_assembly)]
mod assembly;
pub mod brotli;
pub mod deflate;
#[cfg(guard_pages)]
mod guard_pages;
#[cfg(target_arch = "aarch64")]
mod older_arm64;
#[cfg(target_arch = "x86_64")]
mod older_cpu;
pub mod race;
mod signals;
pub mod zstd;

/// Defines libFuzzer's entry point.
#[macro_export]
macro_rules! fuzz {
    ($run:path) => {
        #[unsafe(no_mangle)]
        unsafe extern "C" fn LLVMFuzzerTestOneInput(bytes: *const u8, len: usize) -> i32 {
            // SAFETY: libFuzzer passes a slice.
            $crate::run_case(unsafe { std::slice::from_raw_parts(bytes, len) }, $run);
            0
        }
    };
}

/// For patches.ts: a number that stays the same within a test case.
#[unsafe(export_name = "fuzz_case_len")]
static CASE_LEN: AtomicUsize = AtomicUsize::new(0);

pub fn run_case(bytes: &[u8], run: fn(Choices<'_>)) {
    CASE_LEN.store(bytes.len(), Ordering::Relaxed);
    run(Choices::new(bytes));
    #[cfg(counted_assembly)]
    assembly::note_counters();
}

/// Takes options from the end of a test case, so that a compressed file is a test case.
pub struct Choices<'a>(&'a [u8]);

impl<'a> Choices<'a> {
    pub fn new(bytes: &'a [u8]) -> Self {
        Self(bytes)
    }

    pub fn byte(&mut self) -> u8 {
        self.0.split_off_last().copied().unwrap_or(0)
    }

    pub fn flag(&mut self) -> bool {
        self.byte() % 2 == 1
    }

    /// In `0..count`.
    pub fn below(&mut self, count: usize) -> usize {
        let bytes = count.ilog2() / 8 + 1;
        (0..bytes).fold(0, |all, _| all << 8 | usize::from(self.byte())) % count
    }

    pub fn pick<T: Copy>(&mut self, items: &[T]) -> T {
        items[self.below(items.len())]
    }

    /// In `1..=1 << log_max`, where each order of magnitude is as likely.
    pub fn len(&mut self, log_max: usize) -> usize {
        let log = self.below(log_max + 1);
        1 + self.below(1 << log)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The last `len` bytes, so that how many of them are used does not change the meaning of the others.
    pub fn split_off(&mut self, len: usize) -> &'a [u8] {
        let start = self.0.len().saturating_sub(len);
        self.0.split_off(start..).unwrap_or_default()
    }

    pub fn rest(self) -> &'a [u8] {
        self.0
    }
}

/// In an allocation of its own, so that an access beside it is noticed.
pub fn exact(bytes: &[u8]) -> Box<[u8]> {
    bytes.into()
}

unsafe extern "C" {
    #[cfg_attr(sanitize = "address", link_name = "__asan_poison_memory_region")]
    #[cfg_attr(sanitize = "memory", link_name = "__msan_poison")]
    safe fn poison(start: *const u8, len: usize);
    #[cfg_attr(sanitize = "address", link_name = "__asan_unpoison_memory_region")]
    #[cfg_attr(sanitize = "memory", link_name = "__msan_unpoison")]
    safe fn unpoison(start: *const u8, len: usize);
    safe fn __msan_check_mem_is_initialized(start: *const u8, len: usize);
}

/// For what a reference library wrote, which MemorySanitizer does not see.
pub fn assume_written(bytes: &[u8]) {
    if cfg!(sanitize = "memory") {
        unpoison(bytes.as_ptr(), bytes.len());
    }
}

pub fn assert_written(bytes: &[u8]) {
    if cfg!(sanitize = "memory") {
        __msan_check_mem_is_initialized(bytes.as_ptr(), bytes.len());
    }
}

/// AddressSanitizer is to report any access. Also for patches.ts, like the next two.
#[unsafe(no_mangle)]
pub extern "C" fn fuzz_forbid(start: *const u8, len: usize) {
    if cfg!(sanitize = "address") {
        poison(start, len);
    }
}

#[unsafe(no_mangle)]
pub extern "C" fn fuzz_allow(start: *const u8, len: usize) {
    if cfg!(sanitize = "address") {
        unpoison(start, len);
    }
}

/// MemorySanitizer is to take it as never written.
#[unsafe(no_mangle)]
extern "C" fn fuzz_forget(start: *const u8, len: usize) {
    if cfg!(sanitize = "memory") {
        poison(start, len);
    }
}

/// Not inlined into the targets, where guidance would make it slow.
#[derive(Default)]
pub struct Trace(DefaultHasher);

impl Hasher for Trace {
    #[inline(never)]
    fn write(&mut self, bytes: &[u8]) {
        self.0.write(bytes);
    }

    fn finish(&self) -> u64 {
        self.0.finish()
    }
}

pub fn hash(bytes: &[u8]) -> u64 {
    bytes.iter().fold(1, |hash, &byte| {
        (hash ^ u64::from(byte)).wrapping_mul(0x100_0000_01B3)
    })
}

pub static IS_COMPARED: LazyLock<bool> = LazyLock::new(|| std::env::var_os("FUZZ_HASH").is_some());

/// What has to be the same on all CPUs.
pub fn print_for_comparison(line: Arguments<'_>) {
    if *IS_COMPARED {
        println!("{line}");
    }
}

/// What may differ between CPUs, but not between runs.
pub fn print_for_mutants(number: impl FnOnce() -> u64) {
    static PRINTS: LazyLock<bool> =
        LazyLock::new(|| std::env::var("FUZZ_HASH").as_deref() == Ok("all"));
    if *PRINTS {
        println!("{:x}", number());
    }
}

/// Shows what a test case stands for.
pub fn dump(files: &[&[u8]], options: &dyn Debug) {
    static DIRECTORY: LazyLock<Option<String>> = LazyLock::new(|| std::env::var("FUZZ_DUMP").ok());
    if let Some(directory) = &*DIRECTORY {
        for file in files {
            std::fs::write(format!("{directory}/{:x}", hash(file)), file).unwrap();
            eprint!("{:x} {} ", hash(file), file.len());
        }
        eprintln!("{options:?}");
    }
}

#[unsafe(no_mangle)]
extern "C" fn WTF__numberOfProcessorCores() -> i32 {
    2
}

#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_char(bytes: *const u8, len: usize, needle: u8) -> usize {
    // SAFETY: the caller passes a slice.
    let bytes = unsafe { std::slice::from_raw_parts(bytes, len) };
    bytes.iter().position(|&it| it == needle).unwrap_or(len)
}
