use bun_ptr::{Unique, UniqueMut};

use crate::{AsyncHTTP, FinishedRequest, HTTPClientResult};

/// Receives the results of a request, on the HTTP thread.
pub trait RequestOwner: Send + Sized + 'static {
    fn on_progress(self: UniqueMut<'_, Self>, result: HTTPClientResult<'_>);
    fn on_finish(self: Unique<Self>, request: FinishedRequest, result: HTTPClientResult<'_>);
    /// Called instead of `on_finish` at `shutdown_for_exit`, after the request is dropped.
    fn on_shutdown(self: Unique<Self>) {}
    /// Called when the body's [`ThreadSafeStreamBuffer`](crate::ThreadSafeStreamBuffer) is empty, with its lock held.
    fn on_drain(self: UniqueMut<'_, Self>) {}
    /// Called when there are events to [`pop`](crate::request_trace::RequestTrace::pop).
    fn on_trace(self: UniqueMut<'_, Self>) {}
}

impl RequestOwner for () {
    fn on_progress(self: UniqueMut<'_, Self>, _: HTTPClientResult<'_>) {}
    fn on_finish(self: Unique<Self>, _: FinishedRequest, _: HTTPClientResult<'_>) {}
}

#[repr(C)]
struct VTable<T> {
    on_progress: fn(UniqueMut<'_, T>, HTTPClientResult<'_>),
    on_finish: fn(Unique<T>, FinishedRequest, HTTPClientResult<'_>),
    on_shutdown: fn(Unique<T>),
    on_drain: fn(UniqueMut<'_, T>),
    on_trace: fn(UniqueMut<'_, T>),
}

pub(crate) struct AnyRequestOwner {
    owner: Unique<()>,
    vtable: &'static VTable<()>,
}

impl AnyRequestOwner {
    fn new<T: RequestOwner>(owner: Unique<T>) -> Self {
        let vtable: &VTable<T> = const {
            &VTable {
                on_progress: T::on_progress,
                on_finish: T::on_finish,
                on_shutdown: T::on_shutdown,
                on_drain: T::on_drain,
                on_trace: T::on_trace,
            }
        };
        // SAFETY: `Unique` and `UniqueMut` are transparent over a thin pointer, and only `owner` is passed to `vtable`.
        unsafe {
            Self {
                owner: Unique::from_raw(owner.into_raw().cast()),
                vtable: &*core::ptr::from_ref(vtable).cast(),
            }
        }
    }

    pub(crate) fn on_progress(&mut self, result: HTTPClientResult<'_>) {
        (self.vtable.on_progress)(self.owner.reborrow(), result);
    }

    pub(crate) fn on_finish(self, request: FinishedRequest, result: HTTPClientResult<'_>) {
        (self.vtable.on_finish)(self.owner, request, result);
    }

    pub(crate) fn on_shutdown(self) {
        (self.vtable.on_shutdown)(self.owner);
    }

    pub(crate) fn on_drain(&mut self) {
        (self.vtable.on_drain)(self.owner.reborrow());
    }

    pub(crate) fn on_trace(&mut self) {
        (self.vtable.on_trace)(self.owner.reborrow());
    }
}

impl Default for AnyRequestOwner {
    fn default() -> Self {
        Self::new(Unique::from(Box::new(())))
    }
}

/// A request with its owner set, ready for [`HTTPThread::schedule`](crate::HTTPThread::schedule).
#[must_use]
pub struct ReadyRequest(pub(crate) Box<AsyncHTTP<'static>>);

impl AsyncHTTP<'static> {
    pub fn with_owner<T: RequestOwner>(mut self: Box<Self>, owner: Unique<T>) -> ReadyRequest {
        self.client.owner = AnyRequestOwner::new(owner);
        ReadyRequest(self)
    }
}
