//! Route registration: handlers, and the user data that an app stores and passes to them.

use core::cell::Cell;
use core::marker::PhantomData;

use bun_http_types::Method::Method;
use bun_ptr::{AnyRefCounted, RefPtr};

/// Registers handlers on `App`. Only the owner passed to [`with_router`] and `'static` data can be borrowed for `'r`.
pub struct Router<'r, App>(pub(crate) &'r App, PhantomData<Cell<&'r ()>>);

impl<App> Clone for Router<'_, App> {
    fn clone(&self) -> Self {
        *self
    }
}
impl<App> Copy for Router<'_, App> {}

impl<'r, Owner> Router<'r, Owner> {
    pub fn for_app<App>(self, app: &'r App) -> Router<'r, App> {
        Router(app, PhantomData)
    }
}

/// SAFETY:
/// 1. Data that `f` registers by reference is live when its handler is called and, if the handler borrows it,
///    until the handler returns.
/// 2. No app is dropped while one of its callbacks is running, including those of its responses and WebSockets.
pub unsafe fn with_router<Owner, R>(
    owner: &Owner,
    f: impl for<'r> FnOnce(&'r Owner, Router<'r, Owner>) -> R,
) -> R {
    f(owner, Router(owner, PhantomData))
}

pub(crate) mod sealed {
    pub trait Sealed {}
}

/// A `method` of `None` matches any method. The last handler for a method and pattern wins.
pub trait Routes<'r>: Copy + sealed::Sealed {
    type Request;
    type Response<'a>;

    fn route_raw<U, H>(self, method: Option<Method>, pattern: &[u8], data: *mut U, handler: H)
    where
        H: Fn(*mut U, &Self::Request, Self::Response<'_>) + Copy + 'static;

    fn route<U, H>(self, method: Option<Method>, pattern: &[u8], data: &'r U, handler: H)
    where
        H: Fn(&U, &Self::Request, Self::Response<'_>) + Copy + 'static,
    {
        let data = core::ptr::from_ref(data).cast_mut();
        self.route_raw(method, pattern, data, move |data, req, res| {
            // SAFETY: `data` is live by clause 1 of the contract of `with_router`.
            handler(unsafe { &*data }, req, res)
        });
    }

    /// Each call of the handler receives a new owned ref on `data`.
    fn route_ref<U, H>(
        self,
        method: Option<Method>,
        pattern: &[u8],
        data: &'r RefPtr<U>,
        handler: H,
    ) where
        U: AnyRefCounted,
        H: Fn(RefPtr<U>, &Self::Request, Self::Response<'_>) + Copy + 'static,
    {
        self.route_raw(method, pattern, data.as_ptr(), move |data, req, res| {
            // SAFETY: `data` is live by clause 1 of the contract of `with_router`.
            handler(unsafe { RefPtr::init_ref(data) }, req, res)
        });
    }
}
