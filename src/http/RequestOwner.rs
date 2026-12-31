use bun_ptr::{Unique, UniqueMut};

use crate::{AsyncHTTP, FinishedRequest, HTTPClient, HTTPClientResult};

/// Receives the results of a request, on the thread that carries it.
pub trait RequestOwner: Send + 'static {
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

pub(crate) fn no_owner() -> Unique<dyn RequestOwner> {
    Unique::<()>::from(Box::new(()))
}

impl HTTPClient<'_> {
    pub(crate) fn take_owner(&mut self) -> Unique<dyn RequestOwner> {
        core::mem::replace(&mut self.owner, no_owner())
    }
}

/// A request with its owner set, ready for [`HTTPThread::schedule`](crate::HTTPThread::schedule).
#[must_use]
pub struct ReadyRequest(pub(crate) Box<AsyncHTTP<'static>>);

impl AsyncHTTP<'static> {
    pub fn with_owner(mut self: Box<Self>, owner: Unique<dyn RequestOwner>) -> ReadyRequest {
        self.client.owner = owner;
        ReadyRequest(self)
    }
}
