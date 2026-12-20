//! Tasks for the Thread that an object belongs to.
//!
//! An owner is named by the ID of a Thread. If a task comes when that has ended, a new Thread starts
//! on the same VM, its *heir*, which counts as the same owner. No other Thread ever does.

use core::ffi::c_void;
use core::ptr::NonNull;
use std::collections::VecDeque;

use bun_collections::HashMap;
use bun_event_loop::ConcurrentTask::{ConcurrentTask, OwnedConcurrentTask, TaskTag};
use bun_event_loop::{PostToJs, Posted, Task, Taskable, task_tag};
use bun_threading::Guarded;

use super::seats::{self, Inbox};
use crate::cpp_task::CppTask;
use crate::virtual_machine::VirtualMachine;
use crate::webcore::AbortBacklogs;
use crate::{JSValue, VM, VmHandle};

unsafe extern "C" {
    fn Bun__Bindgen__ownerOf(cell: JSValue, id: &mut u64) -> NonNull<c_void>;
    safe fn Bun__JSThreads__requestThread(vm: &VM);
}

#[derive(Clone)]
pub struct Owner {
    pub(crate) vm: VmHandle,
    /// 0 stands for every Thread of the VM.
    pub(crate) id: u64,
}

impl Owner {
    pub fn of(cell: JSValue) -> Self {
        assert!(cell.is_cell());
        let mut id = 0;
        // SAFETY: it is a cell, and no VM of a group is freed before its cells. The handle is for other threads.
        let vm = unsafe {
            Bun__Bindgen__ownerOf(cell, &mut id)
                .cast::<VirtualMachine>()
                .as_ref()
        };
        Self {
            vm: vm.handle_ref().clone(),
            id,
        }
    }

    /// None outside a Thread.
    pub(crate) fn of_current_thread(vm: &VirtualMachine) -> Option<Self> {
        super::runner::will_use_event_loop();
        let id = seats::owner();
        (id != 0).then(|| Self {
            vm: vm.handle_ref().clone(),
            id,
        })
    }

    /// For the owner of something that takes tasks, which has an event loop.
    pub fn is_current_thread(&self, vm: &VirtualMachine) -> bool {
        self.vm == *vm.handle_ref() && (self.id == 0 || self.id == seats::owner())
    }

    pub fn post<T: Taskable>(&self, task: T::Payload) {
        if self.id == 0 {
            return drop(self.vm.post::<T>(task));
        }
        drop(self.post_as(T::TAG, task, ConcurrentTask::create::<T>));
    }

    /// A finalizer runs on the VM of its object, but on whichever Thread is sweeping, or while all of them sleep.
    /// If the owner has ended, any Thread runs the task: garbage alone must not start an heir, which nobody can join.
    #[cold]
    pub fn post_from_finalizer<T: Taskable>(&self, task: T::Payload) {
        let vm = VirtualMachine::get();
        if !vm.script_allowed() || !vm.owners.has_event_loop(self.id) {
            vm.enqueue_task(Task::new::<T>(task));
        } else if let Some(seat) = seats::ending_seat_of(self.id) {
            // News would cut `close_what_is_left` short.
            seats::enqueue_task(vm, seat, Task::new::<T>(task));
        } else {
            self.post::<T>(task);
        }
    }

    /// Unless its VM is closed.
    pub(crate) fn with_abort_backlogs(&self, f: impl FnOnce(&AbortBacklogs)) {
        let _ = self.vm.post_by(task_tag::AbortCatchUp, (), |vm, ()| {
            // SAFETY: the VM is alive. The field is behind a lock, under which other threads only add
            // `Strong`s, and any thread of the group can drop those.
            f(unsafe { &(*vm).abort_backlogs });
        });
    }

    fn post_as<T>(
        &self,
        tag: TaskTag,
        task: T,
        wrap: impl FnOnce(T) -> OwnedConcurrentTask,
    ) -> Posted<T> {
        self.vm.post_by(tag, task, |vm, task| {
            // SAFETY: the VM is alive. These are `Sync`, or do not change once it has had a Thread.
            unsafe {
                if (*vm).owners.deliver(vm, self.id, wrap(task)) {
                    (*vm).root_handle().add_keep_alive(1);
                    Bun__JSThreads__requestThread(&*(*vm).jsc_vm.get());
                    self.vm.wake();
                }
            }
        })
    }
}

impl PostToJs for Owner {
    fn post(&self, task: OwnedConcurrentTask) -> Posted {
        if self.id == 0 {
            return PostToJs::post(&self.vm, task);
        }
        self.post_as(task.tag(), task, |task| task)
    }
}

/// # Safety
/// The caller gives up a reference to `vm`.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__postToOwner(vm: *const c_void, id: u64, task: CppTask) {
    // SAFETY: fn contract.
    let vm = unsafe { VmHandle::from_ref(vm.cast()) };
    Owner { vm, id }.post::<CppTask>(task);
}

/// The `JSThread` whose event loop runs the owner's tasks. None while that is not known, also when an heir has tasks
/// that were sent before the owner started another event loop.
///
/// # Safety
/// `vm` is alive. Any thread, which uses the `JSThread` only while it has heap access.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__JSThreads__threadOfOwner(
    vm: *const VirtualMachine,
    id: u64,
) -> Option<NonNull<c_void>> {
    // SAFETY: fn contract. The field is `Sync`.
    let state = unsafe { &(*vm).owners }.0.lock();
    match state.inboxes.get(&id)?.as_slice() {
        [inbox] => inbox.thread(),
        _ => None,
    }
}

/// Those of one VM.
#[derive(Default)]
pub(crate) struct Owners(Guarded<State>);

#[derive(Default)]
struct State {
    /// A Thread that has ended its event loop can start another, when it has an heir already.
    inboxes: HashMap<u64, Vec<&'static Inbox>>,
    tasks_for_heirs: HashMap<u64, Vec<OwnedConcurrentTask>>,
    /// One for each Thread that has been requested.
    in_need_of_heir: VecDeque<u64>,
    is_closed: bool,
}

impl Owners {
    /// True if a Thread has to be started for it.
    ///
    /// # Safety
    /// `vm` is the VM of `self`.
    unsafe fn deliver(
        &self,
        vm: *const VirtualMachine,
        id: u64,
        task: OwnedConcurrentTask,
    ) -> bool {
        let mut state = self.0.lock();
        if state.is_closed {
            // SAFETY: fn contract. The handle is for other threads.
            drop(unsafe { PostToJs::post((*vm).handle_ref(), task) });
            return false;
        }
        if let Some(inbox) = state.inboxes.get(&id).and_then(|inboxes| inboxes.last()) {
            // SAFETY: fn contract.
            assert!(unsafe { inbox.deliver(vm, task) }.is_none());
            return false;
        }
        if let Some(tasks) = state.tasks_for_heirs.get_mut(&id) {
            tasks.push(task);
            return false;
        }
        state.tasks_for_heirs.insert(id, vec![task]);
        state.in_need_of_heir.push_back(id);
        true
    }

    pub(super) fn take_one_in_need_of_heir(&self) -> Option<u64> {
        let mut state = self.0.lock();
        (state.in_need_of_heir.pop_front()).filter(|id| state.tasks_for_heirs.contains_key(id))
    }

    pub(crate) fn has_event_loop(&self, id: u64) -> bool {
        self.0.lock().inboxes.contains_key(&id)
    }

    pub(super) fn add(&self, vm: &VirtualMachine, id: u64, inbox: &'static Inbox) {
        let mut state = self.0.lock();
        state.inboxes.entry(id).or_default().push(inbox);
        for task in state.tasks_for_heirs.remove(&id).into_iter().flatten() {
            // SAFETY: it is this thread's VM.
            assert!(unsafe { inbox.deliver(vm, task) }.is_none());
        }
    }

    /// Leaves all tasks to the teardown of the VM.
    pub(super) fn close(&self, vm: &VirtualMachine) {
        let mut state = self.0.lock();
        state.is_closed = true;
        while let Some(id) = state.in_need_of_heir.pop_front() {
            for task in state.tasks_for_heirs.remove(&id).into_iter().flatten() {
                vm.event_loop().post(task);
            }
        }
    }

    /// No task comes between the test and the removal.
    pub(super) fn remove_if(&self, id: u64, inbox: &Inbox, test: impl FnOnce() -> bool) -> bool {
        let mut state = self.0.lock();
        let should_remove = test();
        if should_remove && let Some(inboxes) = state.inboxes.get_mut(&id) {
            inboxes.retain(|each| !core::ptr::eq(*each, inbox));
            if inboxes.is_empty() {
                state.inboxes.remove(&id);
            }
        }
        should_remove
    }
}
