//! Who keeps the client's JS object alive.

use core::cell::Cell;
use core::marker::PhantomData;

use bun_jsc::bindgen::{JsWrapper, global_object_of};
use bun_jsc::{JSGlobalObject, JSValue, Strong, WrapperGuard};
use bun_ptr::{CellExt as _, RefPtr};
use bun_valkey::client::Attempt;

use super::JSValkeyClient;

/// The client's JS object, which something keeps alive for `'a`: the frame of a method call, or a [`Hold`].
#[derive(Copy, Clone)]
pub(crate) struct Object<'a>(JSValue, PhantomData<&'a ()>);

impl<'a> Object<'a> {
    pub(crate) fn to_js(self) -> JSValue {
        self.0
    }

    /// The global object of the client's class. It is not for a finalizer.
    pub(crate) fn global(self) -> &'a JSGlobalObject {
        // SAFETY: a wrapper, which the frame or the `Hold` that it is made from keeps alive for `'a`.
        // Unchecked: the caller is no finalizer, as the VM's teardown finalizes rooted objects too.
        unsafe { global_object_of(self.0) }
    }
}

impl<'a> From<JsWrapper<'a, JSValkeyClient>> for Object<'a> {
    fn from(this: JsWrapper<'a, JSValkeyClient>) -> Self {
        Self(this.to_js(), PhantomData)
    }
}

impl<'a> From<&'a WrapperGuard<'_, JSValkeyClient>> for Object<'a> {
    fn from(this: &'a WrapperGuard<'_, JSValkeyClient>) -> Self {
        Self(this.to_js(), PhantomData)
    }
}

/// Keeps the client and its object alive. Whatever will call back owns one.
#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct Hold {
    ref_count: Cell<u32>,
    /// The VM's teardown finalizes rooted objects too.
    pub(crate) client: RefPtr<JSValkeyClient>,
    object: Strong,
}

impl Hold {
    pub(crate) fn new(client: &RefPtr<JSValkeyClient>, object: Object<'_>) -> Self {
        Self {
            ref_count: Cell::new(1),
            client: client.clone(),
            object: Strong::create(object.0, client.vm),
        }
    }

    pub(crate) fn object(&self) -> Object<'_> {
        Object(self.object.get(), PhantomData)
    }
}

/// From a dial until its close event.
pub(crate) struct Dial {
    /// Shared with the socket.
    pub(crate) hold: RefPtr<Hold>,
    pub(crate) attempt: Attempt,
    /// The error it failed with; none if it was only closed, by either side.
    pub(crate) failure: Option<Strong>,
}

/// The [`Dial`] of the open socket. It lends nothing: script can close the socket under an event.
#[derive(Default)]
pub(crate) struct SocketDial(Cell<Option<Dial>>);

impl SocketDial {
    pub(crate) fn set(&self, dial: Dial) {
        self.0.set(Some(dial));
    }

    pub(crate) fn hold(&self) -> Option<RefPtr<Hold>> {
        self.0.read(|dial| Some(dial.as_ref()?.hold.clone()))
    }

    pub(crate) fn fail(&self, error: Strong) {
        self.0.with_taken(|dial| {
            if let Some(dial) = dial {
                dial.failure = Some(error);
            }
        });
    }

    pub(crate) fn take(&self) -> Option<Dial> {
        self.0.take()
    }
}
