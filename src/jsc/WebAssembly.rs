use crate::JSValue;
use crate::bindgen::{JsCellClass, JsHeap, JsLocal, Maybe};

bun_opaque::opaque_handle! {
    pub struct JSWebAssemblyModule;
    pub struct JSWebAssemblyMemory;
    pub struct RawWasmModule;
    pub struct RawSharedWasmMemory;
}

bun_opaque::owned_handle! {
    pub WasmModule(RawWasmModule) => JSC__Wasm__Module__deref;
    pub SharedWasmMemory(RawSharedWasmMemory) => JSC__SharedArrayBufferContents__deref;
}

// SAFETY: `JSC::Wasm::Module` is `ThreadSafeRefCounted`, and made to be used from many threads.
unsafe impl Send for WasmModule {}
// SAFETY: as above.
unsafe impl Sync for WasmModule {}
// SAFETY: so is `JSC::SharedArrayBufferContents`.
unsafe impl Send for SharedWasmMemory {}
// SAFETY: as above.
unsafe impl Sync for SharedWasmMemory {}

unsafe extern "C" {
    safe fn JSC__JSWebAssemblyModule__module(
        module: JsLocal<'_, JSWebAssemblyModule>,
    ) -> WasmModule;
    safe fn JSC__JSWebAssemblyModule__create<'a>(
        heap: &JsHeap<'a>,
        module: &RawWasmModule,
    ) -> JsLocal<'a, JSWebAssemblyModule>;
    fn JSC__Wasm__Module__deref(module: *mut RawWasmModule);
    safe fn JSC__JSWebAssemblyMemory__isInstance(value: JSValue) -> bool;
    safe fn JSC__JSWebAssemblyMemory__isShared(memory: JsLocal<'_, JSWebAssemblyMemory>) -> bool;
    safe fn JSC__JSWebAssemblyMemory__shared(
        memory: JsLocal<'_, JSWebAssemblyMemory>,
    ) -> Option<SharedWasmMemory>;
    safe fn JSC__JSWebAssemblyMemory__tryCreateShared<'a>(
        heap: &JsHeap<'a>,
        memory: Option<&RawSharedWasmMemory>,
    ) -> Maybe<'a, JSWebAssemblyMemory>;
    safe fn JSC__SharedArrayBufferContents__byteLength(memory: &RawSharedWasmMemory) -> usize;
    fn JSC__SharedArrayBufferContents__deref(memory: *mut RawSharedWasmMemory);
}

// SAFETY: C++ asks the class of the cell.
unsafe impl JsCellClass for JSWebAssemblyMemory {
    #[inline]
    fn is_instance(value: JSValue) -> bool {
        JSC__JSWebAssemblyMemory__isInstance(value)
    }
}

impl JsLocal<'_, JSWebAssemblyModule> {
    pub fn module(self) -> WasmModule {
        JSC__JSWebAssemblyModule__module(self)
    }
}

impl WasmModule {
    pub fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a, JSWebAssemblyModule> {
        JSC__JSWebAssemblyModule__create(heap, self)
    }
}

impl JsLocal<'_, JSWebAssemblyMemory> {
    pub fn is_shared(self) -> bool {
        JSC__JSWebAssemblyMemory__isShared(self)
    }

    /// `None` if it is not shared, or if its maximum is zero.
    pub fn shared(self) -> Option<SharedWasmMemory> {
        JSC__JSWebAssemblyMemory__shared(self)
    }
}

impl SharedWasmMemory {
    pub fn byte_length(&self) -> usize {
        JSC__SharedArrayBufferContents__byteLength(self)
    }
}

impl<'a> JsHeap<'a> {
    /// Without `memory`, its maximum is zero.
    pub fn try_create_shared_wasm_memory(
        &self,
        memory: Option<&SharedWasmMemory>,
    ) -> Option<JsLocal<'a, JSWebAssemblyMemory>> {
        JSC__JSWebAssemblyMemory__tryCreateShared(self, memory.map(|it| &**it)).get()
    }
}
