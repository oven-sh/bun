//! Makes `bun_malloc` the allocator of a program: Bun, and JavaScriptCore's programs.
#![feature(rustc_attrs)]
#![allow(internal_features)]

use core::ffi::c_void;

#[cfg(all(any(target_os = "linux", target_os = "android"), not(bun_asan)))]
mod c_library;

#[cfg(all(bun_hardened_malloc, not(bun_asan)))]
mod sorted;

#[cfg(all(bun_hardened_malloc, not(bun_asan)))]
#[global_allocator]
static ALLOC: sorted::Sorted = sorted::Sorted;

#[cfg(not(any(bun_hardened_malloc, bun_asan)))]
#[global_allocator]
static ALLOC: bun_malloc::Global = bun_malloc::Global;

/// Under ASAN, use the system allocator so the interceptor sees every allocation.
#[cfg(bun_asan)]
#[global_allocator]
static ALLOC: std::alloc::System = std::alloc::System;

/// `alloc` calls this empty function before every allocation. rustc defines it only in the allocator shim it
/// generates when rustc itself links the final artifact (`allocator_shim_contents`, rustc_codegen_ssa), as a
/// tripwire against linking Rust libraries any other way (library/alloc/src/alloc.rs: "Make sure we don't
/// accidentally allow omitting the allocator shim in stable code until it is actually stabilized"). This build
/// links the rlibs itself, so it is defined here. Everything else a shim would hold already exists: the
/// allocator symbols come from `#[global_allocator]` above, the allocation error handler from std.
///
/// A toolchain that renames the function (`_v2` → `_v3`) fails the link with an undefined symbol naming the new one.
#[rustc_std_internal_symbol]
fn __rust_no_alloc_shim_is_unstable_v2() {}

/// Without exceptions, `operator new` cannot throw.
#[inline]
fn or_crash(block: *mut c_void) -> *mut c_void {
    unsafe extern "C" {
        safe fn Bun__outOfMemory() -> !;
    }
    if block.is_null() {
        Bun__outOfMemory()
    } else {
        block
    }
}

#[inline(never)]
fn new_slowly(size: usize) -> *mut c_void {
    #[cfg(windows)]
    let block = bun_malloc::patient::mi_malloc(size);
    #[cfg(not(windows))]
    let block = bun_malloc::inlined::malloc(size);
    or_crash(block)
}

#[unsafe(no_mangle)]
#[inline(never)]
pub extern "C" fn mi_new(size: usize) -> *mut c_void {
    bun_malloc::inlined::malloc_or_else(size, new_slowly)
}

#[unsafe(no_mangle)]
pub extern "C" fn mi_new_nothrow(size: usize) -> *mut c_void {
    bun_malloc::mi_malloc(size)
}

#[unsafe(no_mangle)]
extern "C" fn mi_new_aligned(size: usize, align: usize) -> *mut c_void {
    or_crash(bun_malloc::patient::mi_malloc_aligned(size, align))
}

#[unsafe(no_mangle)]
extern "C" fn mi_new_aligned_nothrow(size: usize, align: usize) -> *mut c_void {
    bun_malloc::mi_malloc_aligned(size, align)
}
