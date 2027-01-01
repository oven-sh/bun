//! Rust side of `BakeSourceProvider.h` / `DevServerSourceProvider.h`: the
//! host exports that register bake's two C++ source providers with the VM's
//! `SavedSourceMap` so stack remapping can resolve dev-server /
//! bake-production output.
//!
//! `#[unsafe(no_mangle)] extern "C"` thunks are emitted by
//! `src/codegen/generate-host-exports.ts` from the `// HOST_EXPORT(Sym, c)`
//! markers; the bodies take safe `&VirtualMachine` / `&BunString` borrows.

use core::ffi::c_void;

use bun_core::String as BunString;
use bun_jsc::JSGlobalObject;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_sourcemap::{ExternalMap, RegisteredSource};

unsafe extern "C" {
    /// Null if `global` is not a `Bake::GlobalObject`, and unless a production build is rendering.
    safe fn BakeGlobalObject__getPerThreadData(global: &JSGlobalObject) -> *mut c_void;
}

fn external_map_of_build(vm: &VirtualMachine, specifier: &[u8]) -> ExternalMap {
    let pt = BakeGlobalObject__getPerThreadData(vm.global());
    if pt.is_null() {
        return ExternalMap::OnDisk;
    }
    // SAFETY: it is attached for as long as it is alive, and the module has just been loaded from it.
    let pt = unsafe { &*pt.cast::<super::production::PerThread>() };
    ExternalMap::BuildOutput(pt.source_maps.get(specifier).cloned().unwrap_or_default())
}

// HOST_EXPORT(Bun__addBakeSourceProviderSourceMap, c)
pub(crate) fn add_bake_source_provider_source_map(
    vm: &VirtualMachine,
    opaque_source_provider: *mut c_void,
    specifier: &BunString,
    text: &BunString,
) {
    let slice = specifier.to_utf8();
    let external_map = external_map_of_build(vm, slice.slice());
    vm.source_mappings.put_source_provider(
        RegisteredSource::new(opaque_source_provider, text, external_map),
        slice.slice(),
    );
}

// HOST_EXPORT(Bun__removeBakeSourceProviderSourceMap, c)
pub(crate) fn remove_bake_source_provider_source_map(
    vm: &VirtualMachine,
    opaque_source_provider: *mut c_void,
    specifier: &BunString,
) {
    let slice = specifier.to_utf8();
    vm.source_mappings
        .remove_source_provider(opaque_source_provider, slice.slice());
}

// HOST_EXPORT(Bun__addDevServerSourceProvider, c)
pub(crate) fn add_dev_server_source_provider(
    vm: &VirtualMachine,
    opaque_source_provider: *mut c_void,
    specifier: &BunString,
    text: &BunString,
    source_map_json: *mut u8,
    source_map_json_length: usize,
) {
    let slice = specifier.to_utf8();
    let json = core::ptr::slice_from_raw_parts_mut(source_map_json, source_map_json_length);
    // SAFETY: `bake_load_server_hmr_patch_with_source_map` gave it up.
    let json = unsafe { Box::from_raw(json) };
    vm.source_mappings.put_source_provider(
        RegisteredSource::new(opaque_source_provider, text, ExternalMap::DevServer(json)),
        slice.slice(),
    );
}

// HOST_EXPORT(Bun__removeDevServerSourceProvider, c)
pub(crate) fn remove_dev_server_source_provider(
    vm: &VirtualMachine,
    opaque_source_provider: *mut c_void,
    specifier: &BunString,
) {
    let slice = specifier.to_utf8();
    vm.source_mappings
        .remove_source_provider(opaque_source_provider, slice.slice());
}
