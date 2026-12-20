use core::ffi::c_void;
use core::ptr::NonNull;

use crate::vm_handle::KeepAliveTicket;
use crate::{JSGlobalObject, JsResult};
use bun_event_loop::{TaskTag, Taskable, task_tag};
use bun_threading::work_pool::{Task as WorkPoolTask, WorkPool};

unsafe extern "C" {
    safe fn Bun__performTask(global: &JSGlobalObject, task: CppTask);
    fn Bun__deleteEventLoopTask(task: NonNull<c_void>);
    safe fn Bun__EventLoopTaskNoContext__performTask(task: EventLoopTaskNoContext);
}

/// A `WebCore::EventLoopTask`. Deleted on drop.
#[repr(transparent)]
pub struct CppTask(NonNull<c_void>);

impl Drop for CppTask {
    fn drop(&mut self) {
        // SAFETY: `self` is the only owner.
        unsafe { Bun__deleteEventLoopTask(self.0) }
    }
}

impl Taskable for CppTask {
    const TAG: TaskTag = task_tag::CppTask;
    type Payload = Self;
    /// Its captured `Ref`s drop against the still-live heap.
    fn release_unrun(_: Self) {}
    /// A `WebCore::EventLoopTask`: C++ posted it to a context and checks that context there.
    fn context(_: &Self) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl CppTask {
    pub fn run(self, global: &JSGlobalObject) -> JsResult<()> {
        crate::mark_binding!();
        // The task may declare a throw scope of its own without an enclosing one.
        crate::call_check_slow(global, || Bun__performTask(global, self))
    }

    /// What it throws is for the C++ that is calling.
    pub(crate) fn run_for_cpp(self, global: &JSGlobalObject) {
        Bun__performTask(global, self);
    }
}

/// Owns a `Bun::EventLoopTaskNoContext`: `performTask` frees it, a drop leaks it.
#[repr(transparent)]
struct EventLoopTaskNoContext(NonNull<c_void>);

/// A task created from C++ code that runs inside the workpool (WebCrypto's
/// `PhonyWorkQueue`). Holds the creating VM's ticket: the C++ closure captures
/// context-affine objects and posts its result back by context id.
#[repr(C)]
pub struct ConcurrentCppTask {
    cpp_task: EventLoopTaskNoContext,
    _ticket: KeepAliveTicket,
    pub(crate) workpool_task: WorkPoolTask,
}

bun_threading::owned_task!(ConcurrentCppTask, workpool_task);

impl ConcurrentCppTask {
    #[allow(clippy::boxed_local)] // `owned_task!`'s required signature
    fn run_owned(self: Box<Self>) {
        Bun__EventLoopTaskNoContext__performTask(self.cpp_task);
    }
}

/// JS thread (`PhonyWorkQueue::dispatch`).
#[unsafe(no_mangle)]
extern "C" fn ConcurrentCppTask__createAndRun(
    global: &JSGlobalObject,
    cpp_task: EventLoopTaskNoContext,
) {
    crate::mark_binding!();
    WorkPool::schedule_new(ConcurrentCppTask {
        cpp_task,
        _ticket: global.bun_vm().keep_alive_ticket(),
        workpool_task: WorkPoolTask::default(),
    });
}
