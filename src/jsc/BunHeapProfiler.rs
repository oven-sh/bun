use crate::CrateError as Error;
use bun_core::Output;
use bun_core::String as BunString;

use crate::VM;
use crate::bun_cpu_profiler::{build_output_path, write_file_creating_dir};
use crate::virtual_machine::VirtualMachine;

#[derive(Clone)]
pub struct HeapProfilerConfig {
    pub name: Box<[u8]>,
    pub dir: Box<[u8]>,
    pub text_format: bool,
    /// Samples allocations, in place of a snapshot at exit.
    pub sampling_interval: Option<usize>,
}

// C++ function declarations
unsafe extern "C" {
    // safe: `VM` is an opaque `UnsafeCell`-backed ZST handle; `&VM` is ABI-identical
    // to a non-null `*mut VM` and C++ mutation is interior to the opaque cell.
    safe fn Bun__generateHeapProfile(vm: &VM) -> BunString;
    safe fn Bun__generateHeapSnapshotV8(vm: &VM, exposes_numeric_values: bool) -> BunString;
    safe fn Bun__startSamplingHeap(vm: &VM, interval_bytes: usize, stack_depth: u32) -> bool;
    safe fn Bun__stopSamplingHeap(vm: &VM) -> BunString;
}

impl VirtualMachine {
    /// `on_exit` writes the profile.
    pub fn start_heap_profiler(&self, config: HeapProfilerConfig) {
        if let Some(interval) = config.sampling_interval {
            start_sampling(self.jsc_vm(), interval, 128);
        }
        self.heap_profiler_config.set(Some(config));
    }
}

/// False if it has been started already.
pub(crate) fn start_sampling(vm: &VM, interval_bytes: usize, stack_depth: u32) -> bool {
    Bun__startSamplingHeap(vm, interval_bytes, stack_depth)
}

/// The profile, which is empty if nothing was being sampled.
pub(crate) fn stop_sampling(vm: &VM) -> BunString {
    Bun__stopSamplingHeap(vm)
}

pub(crate) fn generate_heap_snapshot_v8(vm: &VM, exposes_numeric_values: bool) -> BunString {
    Bun__generateHeapSnapshotV8(vm, exposes_numeric_values)
}

pub(crate) fn generate_and_write_profile(
    vm: &VM,
    config: &HeapProfilerConfig,
    thread_id: u32,
) -> Result<(), Error> {
    let profile_string = if config.text_format {
        Bun__generateHeapProfile(vm)
    } else if config.sampling_interval.is_some() {
        stop_sampling(vm)
    } else {
        generate_heap_snapshot_v8(vm, false)
    };

    if profile_string.is_empty() {
        // No profile data generated
        return Ok(());
    }

    let profile_slice = profile_string.to_utf8();

    let extension = if config.text_format {
        ".md"
    } else {
        ".heapprofile"
    };
    let path = build_output_path(&config.dir, &config.name, "Heap", extension, thread_id)
        .map_err(|_| Error::MaxPathExceeded)?;

    let dir = bun_paths::dirname_or_root(&path);
    write_file_creating_dir(&path, dir, profile_slice.slice()).map_err(|_| Error::WriteFailed)?;

    // Print where the markdown profile was written; node parity for the
    // .heapprofile format is silence on success.
    if config.text_format {
        bun_core::pretty_errorln!(
            "Heap profile written to: {}",
            bun_core::fmt::fmt_path(&path, Default::default())
        );
        Output::flush();
    }
    Ok(())
}
