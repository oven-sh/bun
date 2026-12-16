use crate::{JSGlobalObject, ZigStackTrace};

bun_opaque::opaque_handle! {
    /// Opaque representation of a JavaScript exception
    pub struct Exception;
}

unsafe extern "C" {
    safe fn JSC__Exception__getStackTrace(
        this: &Exception,
        global: &JSGlobalObject,
        stack: &mut ZigStackTrace<'_>,
    );
}

impl Exception {
    pub(crate) fn get_stack_trace(&self, global: &JSGlobalObject, stack: &mut ZigStackTrace<'_>) {
        JSC__Exception__getStackTrace(self, global, stack);
    }
}
