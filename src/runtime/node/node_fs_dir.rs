use bun_core::String as BunString;
use bun_event_loop::{ContextId, TaskTag, Taskable, task_tag};
use bun_jsc::{JSGlobalObject, JSValue, JsResult, StringJsc as _};

/// Queued by a handle that is collected while it holds a descriptor: no script runs in a sweep.
pub(crate) struct DirHandleCollected;

impl Taskable for DirHandleCollected {
    const TAG: TaskTag = task_tag::DirHandleCollected;
    /// The context of the script that opened the directory.
    type Payload = ContextId;
    /// The handle closed its descriptor when it was dropped.
    fn release_unrun(_: ContextId) {}
    fn context(opened_in: &ContextId) -> ContextId {
        *opened_in
    }
}

/// As `DirHandle::GCClose` in Node's src/node_dir.cc.
pub(crate) fn warn_collected_while_open(global: &JSGlobalObject) -> JsResult<()> {
    let warning =
        BunString::static_("Closing directory handle on garbage collection").into_js(global)?;
    let absent = JSValue::UNDEFINED;
    global.emit_warning(warning, absent, absent, absent)
}
