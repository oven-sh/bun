//! `PerThread`: what each rendering thread needs from the bundle.

use super::*;
use bun_bundler::output_file::Value as OutputFileValue;

/// Data used on each rendering thread. Contains all information in the bundle needed to render.
/// This is referred to as `pt` in variable/field naming, and Bake::ProductionPerThread in C++
///
/// Owns the backing storage so the value can outlive `build_with_vm` in the
/// caller's frame without dangling references.
pub(crate) struct PerThread {
    // Shared Data (owned)
    /// Owns `input_files` (keys) and `output_indexes` (values).
    pub(crate) entry_points: EntryPointMap,
    pub(crate) bundled_outputs: Vec<OutputFile>,
    /// Indexed by entry point index (OpaqueFileId)
    pub(crate) module_keys: Vec<BunString>,
    /// Unordered
    /// Each source owns its chunk's bytes, moved out of `bundled_outputs`: JavaScriptCore keeps it longer than `PerThread` lives.
    pub(crate) module_map: StringArrayHashMap<BunString>,
    pub(crate) source_maps: StringArrayHashMap<OutputFileIndex>,

    // Thread-local
    vm: &'static VirtualMachine,
    bake_global: &'static BakeGlobalObject,
    /// JSArray of JSString, indexed by entry point index (OpaqueFileId)
    pub(crate) all_server_files: bun_jsc::Strong,
    _pin: core::marker::PhantomPinned,
}

// C++ treats `PerThread` as an opaque pointer (Bake::ProductionPerThread*); the Rust
// layout is irrelevant across the FFI boundary, so silence the improper_ctypes lint.
#[allow(improper_ctypes)]
unsafe extern "C" {
    /// SAFETY: `pt` is null, or live until another replaces it.
    fn BakeGlobalObject__attachPerThreadData(global: &BakeGlobalObject, pt: *const PerThread);
}

impl PerThread {
    /// Safe `&'static JSGlobalObject` accessor — `self.vm.global()`.
    #[inline]
    pub(crate) fn global(&self) -> &'static JSGlobalObject {
        self.vm.global()
    }

    /// After initializing, call `attach`
    pub(crate) fn init(
        vm: &'static VirtualMachine,
        bake_global: &'static BakeGlobalObject,
        entry_points: EntryPointMap,
        mut bundled_outputs: Vec<OutputFile>,
        module_keys: Vec<BunString>,
        module_indexes: &StringArrayHashMap<OutputFileIndex>,
        source_maps: StringArrayHashMap<OutputFileIndex>,
    ) -> crate::Result<PerThread> {
        let global = vm.global();
        let all_server_files = bun_jsc::Strong::create(
            JSValue::create_empty_array(global, entry_points.files.count()).map_err(js_err)?,
            global,
        );

        let mut module_map = StringArrayHashMap::with_capacity(module_indexes.count());
        for (key, index) in module_indexes.keys().iter().zip(module_indexes.values()) {
            let value = &mut bundled_outputs[index.get() as usize].value;
            let source = match core::mem::replace(value, OutputFileValue::Noop) {
                OutputFileValue::Buffer { bytes } => {
                    BunString::create_external_globally_allocated_latin1(bytes.into_vec())
                }
                _ => BunString::EMPTY,
            };
            module_map.put_assume_capacity(key, source);
        }

        Ok(PerThread {
            entry_points,
            bundled_outputs,
            module_keys,
            module_map,
            source_maps,
            vm,
            bake_global,
            all_server_files,
            _pin: core::marker::PhantomPinned,
        })
    }

    pub(crate) fn attach(self, mut slot: Pin<&mut Option<Self>>) -> &Self {
        slot.set(Some(self));
        let this = slot.into_ref().get_ref().as_ref().unwrap();
        // SAFETY: pinned, so it stays where it is until `Drop` detaches it.
        unsafe { BakeGlobalObject__attachPerThreadData(this.bake_global, this) };
        this
    }

    pub(crate) fn output_index(&self, id: OpaqueFileId) -> OutputFileIndex {
        self.entry_points.files.values()[id.get() as usize]
    }

    pub(crate) fn input_file(&self, id: OpaqueFileId) -> InputFile {
        self.entry_points.files.keys()[id.get() as usize]
    }

    pub(crate) fn output_file(&self, id: OpaqueFileId) -> &OutputFile {
        &self.bundled_outputs[self.output_index(id).get() as usize]
    }

    // Must be run at the top of the event loop
    pub(crate) fn load_bundled_module(&self, id: OpaqueFileId) -> crate::Result<JSValue> {
        let global = self.global();
        load_module(
            self.vm,
            global,
            self.module_keys[id.get() as usize]
                .to_js(global)
                .map_err(js_err)?,
        )
    }

    /// The JSString entries in `all_server_files` is generated lazily. When
    /// multiple rendering threads are used, unreferenced files will contain
    /// holes in the array used. Returns a JSValue of the "FileIndex" type
    //
    // What could be done here is generating a new index type, which is
    // specifically for referenced files. This would remove the holes, but make
    // it harder to pre-allocate. It's probably worth it.
    pub(crate) fn preload_bundled_module(
        &self,
        loaded_files: &mut AutoBitSet,
        id: OpaqueFileId,
    ) -> JsResult<JSValue> {
        let global = self.global();
        if !loaded_files.is_set(id.get() as usize) {
            loaded_files.set(id.get() as usize);
            self.all_server_files.get().put_index(
                global,
                id.get(),
                self.module_keys[id.get() as usize].to_js(global)?,
            )?;
        }

        Ok(JSValue::js_number_from_int32(
            i32::try_from(id.get()).expect("int cast"),
        ))
    }
}

impl Drop for PerThread {
    fn drop(&mut self) {
        // SAFETY: null.
        unsafe { BakeGlobalObject__attachPerThreadData(self.bake_global, core::ptr::null()) };
        // `all_server_files: Strong` is dropped automatically, releasing the GC root.
    }
}

/// Packed: type (u8) | no_client (bool, 1 bit) | unused (u23)
#[repr(transparent)]
#[derive(Clone, Copy)]
pub(crate) struct TypeAndFlags(i32);

impl TypeAndFlags {
    pub(crate) const fn new(ty: u8, no_client: bool) -> Self {
        // type: bits 0..8, no_client: bit 8, unused: bits 9..32
        TypeAndFlags((ty as i32) | ((no_client as i32) << 8))
    }

    pub(crate) const fn bits(self) -> i32 {
        self.0
    }
}

// `fn @"export"()` force-reference block dropped — Rust links what's `pub`.
