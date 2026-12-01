use crate::{JSGlobalObject, JSInternalPromise, JsError, JsResult};
use bun_core::String as BunString;

bun_opaque::opaque_handle! {
    /// Opaque FFI handle for JSC's JSModuleLoader.
    pub struct JSModuleLoader;
}

unsafe extern "C" {
    // safe: `JSGlobalObject` is an opaque `UnsafeCell`-backed ZST handle (`&` is
    // ABI-identical to non-null `*const`), and so is `&BunString`.
    safe fn JSC__JSModuleLoader__loadAndEvaluateModule<'a>(
        arg0: &'a JSGlobalObject,
        arg1: &BunString,
    ) -> Option<&'a JSInternalPromise>;
    safe fn JSC__JSModuleLoader__resolveAndLoadAndEvaluateModule<'a>(
        arg0: &'a JSGlobalObject,
        arg1: &BunString,
    ) -> Option<&'a JSInternalPromise>;

    // safe: same handle/reference contract as above.
    safe fn JSModuleLoader__import<'a>(
        arg0: &'a JSGlobalObject,
        arg1: &BunString,
    ) -> Option<&'a JSInternalPromise>;
}

impl JSModuleLoader {
    /// `JSC::loadAndEvaluateModule`, which takes a key: what is resolved already.
    pub fn load_and_evaluate_module<'a>(
        global_object: &'a JSGlobalObject,
        key: &BunString,
    ) -> Option<&'a JSInternalPromise> {
        JSC__JSModuleLoader__loadAndEvaluateModule(global_object, key)
    }

    /// `JSModuleLoader::resolve` with no importer, then [`Self::load_and_evaluate_module`]
    /// of the key. `None`, with the exception pending, if it does not resolve either.
    pub(crate) fn resolve_and_load_and_evaluate_module<'a>(
        global_object: &'a JSGlobalObject,
        module_name: &BunString,
    ) -> Option<&'a JSInternalPromise> {
        JSC__JSModuleLoader__resolveAndLoadAndEvaluateModule(global_object, module_name)
    }

    pub fn import<'a>(
        global_object: &'a JSGlobalObject,
        module_name: &BunString,
    ) -> JsResult<&'a JSInternalPromise> {
        JSModuleLoader__import(global_object, module_name).ok_or(JsError::Thrown)
    }
}
