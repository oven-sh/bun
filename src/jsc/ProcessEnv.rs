//! `process.env`, as a worker gets it from the thread that makes it.

use bun_core::SharedString;
use bun_core::ffi::FfiSlice;

use crate::bindgen::{JsHeap, JsLocal, JsScope, Maybe};
use crate::{JSGlobalObject, JSObject, JsResult};

bun_opaque::opaque_handle! {
    /// `Bun::SharedEnvStore`.
    pub(crate) struct RawSharedEnvStore;
}

bun_opaque::owned_handle! {
    /// The variables of the threads that `SHARE_ENV` joins.
    pub(crate) SharedEnvStore(RawSharedEnvStore) => Bun__SharedEnvStore__deref;
}

// SAFETY: its count is atomic, and it keeps its variables behind a lock.
unsafe impl Send for SharedEnvStore {}

unsafe extern "C" {
    safe fn Bun__SharedEnvStore__ensure(global: &JSGlobalObject) -> Option<SharedEnvStore>;
    fn Bun__SharedEnvStore__deref(store: *mut RawSharedEnvStore);
    safe fn Bun__SharedEnvStore__join(store: &RawSharedEnvStore, heap: &JsHeap<'_>);
    safe fn Bun__ProcessEnv__ifCreated<'a>(heap: &JsHeap<'a>) -> Maybe<'a, JSObject>;
    safe fn Bun__ProcessEnv__createFrom(
        global: &JSGlobalObject,
        variables: FfiSlice<'_, [SharedString; 2]>,
    );
}

impl SharedEnvStore {
    /// That of this thread. If it has none, it gets one with what its `process.env` has.
    pub(crate) fn ensure(cx: &mut JsScope<'_>) -> JsResult<Self> {
        let global = cx.global();
        crate::call_null_is_throw(global, || Bun__SharedEnvStore__ensure(global))
    }

    pub(crate) fn join(&self, heap: &JsHeap<'_>) {
        Bun__SharedEnvStore__join(self, heap);
    }
}

impl<'a> JsHeap<'a> {
    pub(crate) fn process_env_if_created(&self) -> Option<JsLocal<'a, JSObject>> {
        Bun__ProcessEnv__ifCreated(self).get()
    }
}

impl JsScope<'_> {
    /// From names and values.
    pub(crate) fn create_process_env_from(&mut self, variables: &[[SharedString; 2]]) {
        Bun__ProcessEnv__createFrom(self.global(), FfiSlice::new(variables));
    }
}
