use core::cell::{Cell, UnsafeCell};
use core::sync::atomic::Ordering;

use bun_core::{MutableString, from_field_ptr};
use bun_event_loop::ConcurrentTask::{ConcurrentTask, OwnedConcurrentTask};
use bun_event_loop::{Task, TaskTag, Taskable, task_tag};
use bun_http::{FinishedRequest, HTTPClientResult, HTTPThread, Method, headers, signals};
use bun_io::JsKeepAlive;
use bun_jsc::virtual_machine::VirtualMachine;
use bun_ptr::{AliasableBox, BackRef, Unique, UniqueMut};
use bun_s3_signing::error::S3Error;
use bun_threading::guarded::GuardedLock;
use bun_threading::{Guarded, Mutex};

use crate::webcore::s3::client::S3DownloadStreamWrapper;
use crate::webcore::s3::simple_request::SignedRequest;
use crate::webcore::s3::xml_response;
use crate::webcore::streams::SourceHandle;

bun_core::declare_scope!(S3, hidden);

pub struct S3HttpDownloadStreamingTask {
    request: SignedRequest,
    pub(crate) signal_store: signals::Store,
    pub(crate) wrapper: S3DownloadStreamWrapper,
    pub(crate) is_cancelled: Cell<bool>,
    pub(crate) poll_ref: JsKeepAlive,
    progress: Guarded<Progress>,
    http_state: UnsafeCell<HttpThreadState>,
    concurrent_task: UnsafeCell<ConcurrentTask>,
    async_http_id: u64,
    abort_handle: bun_jsc::AbortHandleOf<Self>,
}

/// Shared by the HTTP thread, which stores results, and the JS thread, which consumes them.
#[derive(Default)]
struct Progress {
    /// Owns the task. `None` while it is queued, and during `on_response_unlocked`.
    update: Option<OwnedConcurrentTask>,
    body: MutableString,
    request_error: Option<bun_http::Error>,
    /// Whether the first response head has status 200, 204 or 206.
    has_ok_status: Option<bool>,
    is_done: bool,
    /// `body` could not grow. HTTP thread only.
    is_out_of_memory: bool,
}

/// Owned by the HTTP thread.
#[derive(Default)]
struct HttpThreadState {
    /// Posts chunks to the JS thread and makes VM teardown wait.
    ticket: Option<bun_jsc::Ticket>,
}

bun_jsc::impl_abort_handle_owner!(S3HttpDownloadStreamingTask, abort_handle, |this, _cause| {
    // SAFETY: trait contract — `this` is live (armed ⇒ not yet freed by `on_response`).
    let this = unsafe { &*this };
    this.abort();
    // No other Thread can use its stream, so this one waits for the last update.
    if VirtualMachine::get().is_ending_js_thread.get() && !this.is_cancelled.replace(true) {
        this.poll_ref.ref_(bun_io::js_vm_ctx());
    }
});

impl Taskable for S3HttpDownloadStreamingTask {
    const TAG: TaskTag = task_tag::S3HttpDownloadStreamingTask;
    type Payload = AliasableBox<Self>;
    /// The completion frees the task; run it.
    fn release_unrun(this: Self::Payload) {
        this.on_response();
    }
    /// The completion frees the request; the stream it feeds was aborted with its context
    /// (`abort_handle`).
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl Progress {
    fn failed(&self) -> bool {
        self.has_ok_status != Some(true) || self.request_error.is_some()
    }
}

impl S3HttpDownloadStreamingTask {
    pub(crate) fn send(
        context: &bun_jsc::ScriptExecutionContext,
        request: SignedRequest,
        headers: headers::EntryList,
        wrapper: S3DownloadStreamWrapper,
    ) {
        let mut task = AliasableBox::new(Self {
            request,
            signal_store: Default::default(),
            wrapper,
            is_cancelled: Cell::new(false),
            poll_ref: JsKeepAlive::active(),
            progress: Default::default(),
            http_state: Default::default(),
            concurrent_task: Default::default(),
            async_http_id: 0,
            abort_handle: bun_jsc::AbortHandle::for_owner::<Self>(),
        });
        let this = task.as_ptr();
        // SAFETY: the task is freed only after `is_done` is set, and `http` is dropped before that.
        let (request, signal_store): (&'static SignedRequest, &'static signals::Store) =
            unsafe { (&(*this).request, &(*this).signal_store) };
        let signals = signal_store.to_with_backpressure();
        let http = request.to_async_http(Method::GET, headers, b"", signals);
        task.async_http_id = http.client.async_http_id;
        bun_http::http_thread::init(&Default::default());
        task.http_state.get_mut().ticket = Some(VirtualMachine::get().ticket());
        task.wrapper
            .stream
            .set_producer(SourceHandle::S3DownloadBody(BackRef::new(&task)));
        let update = task.into_concurrent_task();
        // SAFETY: the task is not shared with another thread yet, its abort handle is dropped with it, and nothing
        // else accesses `http_state`.
        let http_state = unsafe {
            (*this).progress.get_mut().update = Some(update);
            bun_jsc::AbortHandle::arm_owner(this, context);
            Unique::from_raw(UnsafeCell::raw_get(&raw const (*this).http_state))
        };
        HTTPThread::schedule([http.with_owner(http_state)]);
    }

    /// `on_chunk` and `on_error` run JS, which can re-enter this task through its stream.
    fn report_progress(&self, progress: &mut Progress) {
        bun_core::scoped_log!(
            S3,
            "reportProgres failed: {} is_done: {} len: {}",
            progress.failed(),
            progress.is_done,
            progress.body.list.len()
        );

        if progress.failed() {
            if !progress.is_done {
                return;
            }
            let mut code: &[u8] = b"UnknownError";
            let mut message: &[u8] = b"an unexpected error has occurred";
            let parsed;
            if let Some(req_err) = progress.request_error {
                code = req_err.name().as_bytes();
            } else {
                let bytes = progress.body.list.as_slice();
                if !bytes.is_empty() {
                    message = bytes;
                }
                parsed = xml_response::parse_error(bytes);
                if let Some(error) = &parsed {
                    code = error.code.as_deref().unwrap_or(code);
                    message = error.message.as_deref().unwrap_or(message);
                }
            }
            return self.wrapper.on_error(&S3Error { code, message });
        }

        // dont report empty chunks if we have more data to read
        if progress.is_done || !progress.body.list.is_empty() {
            self.on_chunk(&core::mem::take(&mut progress.body), !progress.is_done);
        }
    }

    /// this is the task callback from the last task result and is always in the main thread
    pub(crate) fn on_response(self: AliasableBox<Self>) {
        if bun_jsc::js_threads::enabled() {
            return self.on_response_unlocked();
        }
        // SAFETY: only this thread frees the task: at the end of this function, or in a later task.
        let this = unsafe { &*self.as_ptr() };
        let mut progress = this.progress.lock();
        let finished = if progress.is_done {
            Some(self)
        } else {
            progress.update = Some(self.into_concurrent_task());
            None
        };
        this.report_progress(&mut progress);
        drop(progress);
        drop(finished);
    }

    /// Script can wait for a Thread that needs the HTTP thread, so it runs without the lock.
    #[inline(never)]
    fn on_response_unlocked(self: AliasableBox<Self>) {
        // SAFETY: only this thread frees the task: when this function returns, or in a later task.
        let this = unsafe { &*self.as_ptr() };
        let mut progress = this.progress.lock();
        let mut taken = Progress {
            update: None,
            body: core::mem::take(&mut progress.body),
            ..*progress
        };
        drop(progress);
        this.report_progress(&mut taken);
        if taken.is_done {
            return;
        }

        let mut progress = this.progress.lock();
        if progress.is_done || !progress.body.list.is_empty() {
            drop(progress);
            // A fast peer always has more, so timers and I/O go first.
            (VirtualMachine::get().event_loop()).enqueue_task_after_yield(Task::new::<Self>(self));
        } else {
            progress.update = Some(self.into_concurrent_task());
        }
    }

    fn into_concurrent_task(self: AliasableBox<Self>) -> OwnedConcurrentTask {
        let node = self.concurrent_task.get();
        // SAFETY: `node` is a field of the task, and is not queued while the box exists.
        unsafe { ConcurrentTask::in_place(node, Task::new::<Self>(self)) }
    }

    /// A consumer took bytes: undo a pause from either side of the hop.
    pub(crate) fn resume_receive(&self) {
        if self.signal_store.unpause_receive() {
            HTTPThread::schedule_receive_resume(self.async_http_id);
        }
    }

    pub(crate) fn abort(&self) {
        self.signal_store.aborted.store(true, Ordering::Relaxed);
        HTTPThread::schedule_shutdown(self.async_http_id);
    }
}

impl HttpThreadState {
    const HOLDS_TICKET: &str = "S3 download on the HTTP thread holds a ticket";

    /// Takes the update to post if `f` returns true. Once `is_done` is set, the task may be freed on unlock.
    fn with_progress(
        self: &UniqueMut<'_, Self>,
        f: impl FnOnce(&signals::Store, u64, &mut Progress) -> bool,
    ) -> Option<OwnedConcurrentTask> {
        // SAFETY: `send` created `self` from `http_state` and is the only writer of `async_http_id`. `is_done` is
        // not set yet.
        let (signal_store, async_http_id, progress) = unsafe {
            let task = from_field_ptr!(S3HttpDownloadStreamingTask, http_state, self.as_ptr());
            let progress = &raw const (*task).progress;
            (&(*task).signal_store, (*task).async_http_id, progress)
        };
        let f = |progress: &mut GuardedLock<'_, Progress, Mutex>| {
            f(signal_store, async_http_id, progress).then(|| progress.update.take())?
        };
        // SAFETY: the JS thread acquires the lock before it frees the task. `update` is only posted to that thread.
        unsafe { Guarded::with_lock_raw(progress, f) }
    }

    fn store(
        self: &UniqueMut<'_, Self>,
        mut result: HTTPClientResult<'_>,
    ) -> Option<OwnedConcurrentTask> {
        self.with_progress(|signal_store, async_http_id, progress| {
            if !progress.is_out_of_memory && result.try_body_into(&mut progress.body.list).is_err()
            {
                progress.body = MutableString::default();
                progress.is_out_of_memory = true;
                signal_store.aborted.store(true, Ordering::Relaxed);
                HTTPThread::schedule_shutdown(async_http_id);
            }
            if progress.is_out_of_memory {
                if result.has_more {
                    return false;
                }
                result.fail = Some(bun_alloc::AllocError.into());
            }

            debug_assert!(!progress.is_done);
            progress.is_done = !result.has_more;
            progress.request_error = result.fail;
            if progress.has_ok_status.is_none()
                && let Some(m) = &result.metadata
            {
                progress.has_ok_status = Some(matches!(m.status_code(), 200 | 204 | 206));
            }
            // An error body is collected whole before it is reported, so a pause would never be undone.
            if progress.is_done || progress.failed() {
                return progress.is_done;
            }
            if progress.body.list.len() >= signals::BODY_HIGH_WATER_MARK {
                signal_store.pause_receive();
            }
            !progress.body.list.is_empty()
        })
    }
}

impl bun_http::RequestOwner for HttpThreadState {
    fn on_progress(self: UniqueMut<'_, Self>, result: HTTPClientResult<'_>) {
        if let Some(update) = self.store(result) {
            self.ticket.as_ref().expect(Self::HOLDS_TICKET).post(update);
        }
    }

    fn on_finish(mut self: Unique<Self>, request: FinishedRequest, result: HTTPClientResult<'_>) {
        drop(request);
        let ticket = self.ticket.take().expect(Self::HOLDS_TICKET);
        if let Some(update) = self.reborrow().store(result) {
            ticket.post(update);
        }
    }

    /// Posts the download as failed, so its VM's wait ends and the JS thread frees it.
    fn on_shutdown(mut self: Unique<Self>) {
        let ticket = self.ticket.take().expect(Self::HOLDS_TICKET);
        let update = self.reborrow().with_progress(|_, _, progress| {
            progress.is_done = true;
            progress.request_error = Some(bun_http::Error::Aborted);
            true
        });
        if let Some(update) = update {
            ticket.post(update);
        }
    }
}
