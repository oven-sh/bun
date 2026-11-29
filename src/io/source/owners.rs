use core::cell::Cell;
use std::rc::{Rc, Weak};
use std::sync::Arc;

use bun_iocp::{ExitHandler, ExitRegistration, Port};

use super::file::WriteJob;
use crate::owner::__bun_run_io;
use crate::pipe_reader::ReadEvent;
use crate::pipe_writer::WriteEvent;
use crate::{IoEvent, Owner};

/// The receivers of a source's read and write events.
pub(super) struct Owners {
    reader: Cell<Owner>,
    writer: Cell<Owner>,
    pub(super) disk_write: Cell<Option<Arc<WriteJob>>>,
    _registration: ExitRegistration,
}

impl Owners {
    pub(super) fn new(port: &Rc<Port>) -> Rc<Owners> {
        Rc::new_cyclic(|this: &Weak<Owners>| Owners {
            reader: Cell::new(Owner::NULL),
            writer: Cell::new(Owner::NULL),
            disk_write: Cell::new(None),
            _registration: ExitRegistration::new(port, Weak::clone(this) as _),
        })
    }

    /// SAFETY: `owner` stays valid for `__bun_run_io` until it is replaced or `self` is dropped.
    pub(super) unsafe fn set_reader(&self, owner: Owner) {
        self.reader.set(owner);
    }

    /// SAFETY: see `set_reader`.
    pub(super) unsafe fn set_writer(&self, owner: Owner) {
        self.writer.set(owner);
    }

    pub(super) fn clear_reader(&self) {
        self.reader.set(Owner::NULL);
    }

    pub(super) fn clear_writer(&self) {
        self.writer.set(Owner::NULL);
    }

    pub(super) fn report_read(self: Rc<Self>, event: ReadEvent) {
        report_event(self.reader.get(), IoEvent::Read(event));
    }

    pub(super) fn report_write(self: Rc<Self>, event: WriteEvent) {
        report_event(self.writer.get(), IoEvent::Write(event));
    }
}

fn report_event(owner: Owner, event: IoEvent) {
    if !owner.ptr().is_null() {
        // SAFETY: a non-null owner was stored by `set_reader` or `set_writer`, whose callers keep it valid.
        unsafe { __bun_run_io(owner, event) };
    }
}

impl ExitHandler for Owners {
    fn finish_write(self: Rc<Self>) {
        if self.disk_write.take().is_some_and(|job| job.run().is_ok()) {
            self.report_write(WriteEvent::FlushSync);
        }
    }

    fn stop(self: Rc<Self>) {
        Rc::clone(&self).report_read(ReadEvent::VmTeardown);
        self.report_write(WriteEvent::VmTeardown);
    }
}
