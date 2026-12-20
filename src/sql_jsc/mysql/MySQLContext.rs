use crate::jsc::{StrongOptional, VirtualMachineSqlExt as _};
use bun_jsc::bindgen::{Callable, JsHeap, JsLocal};

#[repr(C)]
#[derive(Default)]
pub struct MySQLContext {
    pub(crate) on_query_resolve_fn: StrongOptional,
    pub(crate) on_query_reject_fn: StrongOptional,
    /// In their place for a query with a cursor.
    pub(crate) on_cursor_fn: StrongOptional,
    pub(crate) on_cursor_reject_fn: StrongOptional,
}

pub(crate) fn init<'a>(
    heap: &JsHeap<'a>,
    on_resolve_query: JsLocal<'a, Callable>,
    on_reject_query: JsLocal<'a, Callable>,
    on_cursor: JsLocal<'a, Callable>,
    on_reject_cursor: JsLocal<'a, Callable>,
) {
    // SAFETY: setting a `Strong` runs no JavaScript.
    let global = unsafe { heap.global() };
    let ctx = &global.bun_vm().sql_state().mysql_context;
    ctx.on_query_resolve_fn
        .set(global, on_resolve_query.to_js());
    ctx.on_query_reject_fn.set(global, on_reject_query.to_js());
    ctx.on_cursor_fn.set(global, on_cursor.to_js());
    ctx.on_cursor_reject_fn
        .set(global, on_reject_cursor.to_js());
}
