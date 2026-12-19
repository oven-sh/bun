use core::ptr::NonNull;

use crate::virtual_machine::VirtualMachine;
use crate::{JSCell, JSValue, VmHandle};

/// A protected cell that any thread of its realm can read and release.
pub struct SharedCell {
    cell: NonNull<JSCell>,
    root: VmHandle,
}

// SAFETY: like `VmBound`, it needs no `Ticket`: `get` and `drop` reach the cell only on a thread of
// `root`'s realm. Those share one table of protected cells, and all their heaps last until `root` has closed.
unsafe impl Send for SharedCell {}
// SAFETY: as above.
unsafe impl Sync for SharedCell {}

impl SharedCell {
    pub fn new(vm: &VirtualMachine, value: JSValue) -> Self {
        let cell = value.to_cell().and_then(NonNull::new).expect("a cell");
        value.protect();
        Self {
            cell,
            root: vm.root_handle().clone(),
        }
    }

    pub fn get(&self, vm: &VirtualMachine) -> JSValue {
        assert!(*vm.root_handle() == self.root, "a cell of another realm");
        JSValue::from_cell(self.cell.as_ptr())
    }
}

impl Drop for SharedCell {
    /// Elsewhere, or after teardown, the cell is left to go with its heap.
    fn drop(&mut self) {
        if !self.root.closed()
            && VirtualMachine::get_or_null().is_some_and(|vm| *vm.root_handle() == self.root)
        {
            JSValue::from_cell(self.cell.as_ptr()).unprotect();
        }
    }
}
