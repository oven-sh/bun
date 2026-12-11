use core::cell::{Cell, RefCell};
use std::rc::{Rc, Weak};

use super::ordered::Ordered;
use crate::WeakDomContext;

/// What goes on by itself until the context that it was made in says otherwise.
pub trait ActiveObject {
    /// It runs no script and makes no other such object.
    fn stop(&self);
    /// The collector can be sweeping.
    fn context_destroyed(&self) {}
}

/// Those of a context.
#[derive(Default)]
pub(super) struct ActiveObjects {
    all: RefCell<Ordered<Weak<dyn ActiveObject>, 0>>,
    next_id: Cell<u64>,
    has_stopped: Cell<bool>,
}

impl ActiveObjects {
    fn for_each(&self, f: impl Fn(&dyn ActiveObject)) {
        let all: Vec<_> = (self.all.borrow().iter().map(|it| Weak::clone(it.1))).collect();
        all.iter().filter_map(Weak::upgrade).for_each(|it| f(&*it));
    }

    pub(super) fn stop(&self) {
        if !self.has_stopped.replace(true) {
            self.for_each(|it| it.stop());
        }
    }

    /// Those that are made afterwards are not stopped.
    pub(super) fn stop_those_so_far(&self) {
        self.for_each(|it| it.stop());
        self.all.take();
    }

    pub(super) fn has_stopped(&self) -> bool {
        self.has_stopped.get()
    }
}

impl Drop for ActiveObjects {
    fn drop(&mut self) {
        self.for_each(|it| it.context_destroyed());
    }
}

/// The context of an [`ActiveObject`], and its place there.
pub struct OwnerContext {
    context: WeakDomContext,
    id: u64,
}

impl OwnerContext {
    /// The object hears no more of it.
    pub fn leave(&self) {
        (self.context).with_active_objects(|it| it.all.borrow_mut().remove(self.id));
    }
}

impl Drop for OwnerContext {
    fn drop(&mut self) {
        self.leave();
    }
}

impl core::ops::Deref for OwnerContext {
    type Target = WeakDomContext;
    #[inline]
    fn deref(&self) -> &WeakDomContext {
        &self.context
    }
}

impl WeakDomContext {
    /// It is stopped at once if the others have been.
    pub fn create_active_object<T: ActiveObject + 'static>(
        &self,
        create: impl FnOnce(Weak<T>, OwnerContext) -> T,
    ) -> Rc<T> {
        crate::js_threads::runner::will_use_event_loop();
        let object = Rc::new_cyclic(|this: &Weak<T>| {
            let id = self.with_active_objects(|objects| {
                let id = objects.next_id.replace(objects.next_id.get() + 1);
                (objects.all.borrow_mut()).push(id, Weak::clone(this) as _);
                id
            });
            let (context, id) = (self.clone(), id.unwrap_or_default());
            create(Weak::clone(this), OwnerContext { context, id })
        });
        if self.has_stopped_active_objects() {
            object.stop();
        }
        object
    }
}
