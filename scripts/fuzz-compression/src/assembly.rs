//! Tells how many of the counters that patches.ts puts into assembly have been reached. libFuzzer clears them for each test case.

use std::sync::Mutex;

unsafe extern "C" {
    static __start___libfuzzer_extra_counters: u64;
    static __stop___libfuzzer_extra_counters: u64;
}

static REACHED: Mutex<Vec<bool>> = Mutex::new(Vec::new());

extern "C" fn report() {
    let reached = REACHED.lock().unwrap();
    eprintln!(
        "stat::assembly: {} of {}",
        reached.iter().filter(|&&it| it).count(),
        reached.len()
    );
}

pub(crate) fn note_counters() {
    let (start, mut reached) = (
        &raw const __start___libfuzzer_extra_counters,
        REACHED.lock().unwrap(),
    );
    // SAFETY: the linker defines where the section starts and ends.
    unsafe {
        if reached.is_empty() {
            libc::atexit(report);
            reached.resize(
                ((&raw const __stop___libfuzzer_extra_counters).addr() - start.addr()) / 8,
                false,
            );
        }
        for (index, it) in reached.iter_mut().enumerate() {
            *it |= start.add(index).read_unaligned() != 0;
        }
    }
}
