//! What an `fs.Dir` has open. `opendir` of the `node:fs` binding makes the handle, and the reads and the close of the `Dir` take it.

use core::cell::Cell;

use bun_core::String as BunString;
use bun_event_loop::{ContextId, Task, TaskTag, Taskable, task_tag};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, JSValue, JsResult, StringJsc as _};
use bun_sys::Dir;
use bun_sys::dir_iterator::WrappedIterator;

/// What a [`DirHandle`] holds. It has nothing of the JS thread in it, so a read takes it to the work pool and back.
pub(crate) enum DirState {
    /// A directory of the disk. Dropping it closes the descriptor.
    Disk {
        dir: Dir,
        /// Made at the first read, and boxed: the entries it buffers are 8 KiB.
        cursor: Option<Box<WrappedIterator>>,
    },
    /// A directory of the standalone graph, by the key that `opendir` resolved. It has no descriptor.
    Graph {
        key: Box<[u8]>,
    },
    /// A read reached the end and closed the directory: nothing is left to read or to close.
    Ended,
    Closed,
}

const fn assert_send<T: Send>() {}

const _: () = assert_send::<DirState>();

/// `DirHandle` of `node_fs_dir.bind.ts`. Dropping it closes a directory that it still holds.
pub(crate) struct DirHandle {
    /// `None` while a read has it.
    state: Cell<Option<DirState>>,
    /// As the caller of `opendir` wrote it: what `Dirent.parentPath` and the errors of a read show.
    path: Box<[u8]>,
    /// The context of the script that opened the directory, for [`DirHandleCollected`].
    opened_in: ContextId,
    /// `VirtualMachine::test_isolation_generation` when it was opened, for the same.
    generation: u32,
}

// An iterator inline would be 8 KiB in the JS object of every handle.
const _: () = assert!(size_of::<DirHandle>() <= 48);

impl DirHandle {
    pub(crate) fn new(state: DirState, path: Box<[u8]>) -> Self {
        let vm = VirtualMachine::get();
        Self {
            state: Cell::new(Some(state)),
            path,
            opened_in: vm.context_of_caller().id(),
            generation: vm.test_isolation_generation.get(),
        }
    }

    pub(crate) fn path(&self) -> &[u8] {
        &self.path
    }

    /// Lends the state to a read, which ends with `put_back`. `None`: a read has it already.
    pub(crate) fn take_state(&self) -> Option<DirState> {
        let state = self.state.take()?;
        // Nothing of a directory that has ended or is closed is lent, so it stays what it is.
        self.state.set(match state {
            DirState::Disk { .. } | DirState::Graph { .. } => None,
            DirState::Ended => Some(DirState::Ended),
            DirState::Closed => Some(DirState::Closed),
        });
        Some(state)
    }

    /// Gives back what `take_state` lent. A handle that was closed meanwhile stays closed: `state` is dropped, which closes the directory.
    pub(crate) fn put_back(&self, state: DirState) {
        let held = self.state.take();
        self.state.set(Some(held.unwrap_or(state)));
    }

    /// Leaves the handle closed, and returns what it held for the caller to drop: that closes the descriptor. `None`: a read has it, and closes it in `put_back`.
    pub(crate) fn request_close(&self) -> Option<DirState> {
        self.state.replace(Some(DirState::Closed))
    }
}

impl Drop for DirHandle {
    fn drop(&mut self) {
        // Node warns after the end of the directory too. Here the handle holds nothing by then, and is not told of the close.
        if matches!(self.state.get_mut(), Some(DirState::Disk { .. })) {
            let task = Task::new::<DirHandleCollected>((self.opened_in, self.generation));
            VirtualMachine::get().event_loop().enqueue_task(task);
        }
    }
}

/// Queued by a handle that is collected while it holds a descriptor: no script runs in a sweep.
pub(crate) struct DirHandleCollected;

impl Taskable for DirHandleCollected {
    const TAG: TaskTag = task_tag::DirHandleCollected;
    /// The context of the script that opened the directory, and `VirtualMachine::test_isolation_generation` when it did.
    type Payload = (ContextId, u32);
    /// The handle closed its descriptor when it was dropped.
    fn release_unrun(_: Self::Payload) {}
    fn context(&(opened_in, _): &Self::Payload) -> ContextId {
        opened_in
    }
}

/// https://github.com/nodejs/node/blob/v26.3.0/src/node_dir.cc#L170-L173
pub(crate) fn warn_collected_while_open(global: &JSGlobalObject) -> JsResult<()> {
    let warning =
        BunString::static_("Closing directory handle on garbage collection").into_js(global)?;
    let absent = JSValue::UNDEFINED;
    global.emit_warning(warning, absent, absent, absent)
}
