//! https://html.spec.whatwg.org/multipage/workers.html#dedicated-workers-and-the-worker-interface

use core::cell::{Cell, RefCell};
use core::ffi::CStr;
use std::rc::Rc;
use std::sync::Arc;

use bun_core::{CodeGenerationFromStrings, SharedString, String as BunString};
use bun_event_loop::Task;

use super::active_object::{ActiveObject, OwnerContext};
use super::close_event::CloseEvent;
use super::envelope::{Envelope, Queue};
use super::error_event::ErrorEvent;
use super::event::Event;
use super::event_target::{EventTarget, Overrides, Target};
use super::global_scope::GlobalScope;
use super::ordered::Ordered;
use super::transfer_list;
use super::worker_mailbox::{
    Answer, Budget, EMPTY_CPU_PROFILE, ErrorReport, Mailbox, Question, Request, ThrownValue,
    ToParent, ToParentTask, drain, string_or_empty,
};
use super::worker_options::{Requested, RequestedEnv};
use crate::bindgen::{
    Error, IntoError as _, JsHeap, JsLocal, JsNewTarget, JsScope, JsWrapper, Result,
};
use crate::generated_bindgen::event::EventName;
use crate::generated_bindgen::worker::{
    EventLoopTimes, ThreadCpuUsage, WorkerHeapStatistics, js_Worker as js,
};
use crate::js_object::Enumerable;
use crate::process_env::SharedEnvStore;
use crate::virtual_machine::{MainEntryPoint, NodeMain, VirtualMachine, runtime_hooks};
use crate::web_worker::{self, ProcessEnv, StartError, WebWorker, WorkerKind, WorkerThread};
use crate::{
    BuiltinName, ErrorCode, JSGlobalObject, JSObject, JSPromise, JSPromiseStrong, JSValue, JsRef,
    JsResult, MarkedList, Stopped, WeakDomContext,
};

#[derive(Default)]
enum ThreadState {
    Running(WorkerThread),
    /// Its global scope is destroyed, and the last events are being dispatched.
    Closing(WorkerThread),
    #[default]
    Released,
}

/// While it has a thread, `VirtualMachine::child_workers` holds it.
pub struct Worker {
    context: OwnerContext,
    /// Strong until the thread is released or the context is stopped.
    pub(crate) this_value: JsRef,
    id: u32,
    kind: WorkerKind,
    name: Option<SharedString>,
    /// It is not borrowed while script runs.
    thread: RefCell<ThreadState>,
    was_terminated: Cell<bool>,
    /// What has left the mailbox and has not been dispatched.
    taken: RefCell<Queue>,
    unanswered: RefCell<Ordered<JSPromiseStrong, 0>>,
    next_request_id: Cell<u64>,
}

/// What the JS object holds.
pub struct WorkerRef(Rc<Worker>);

impl core::ops::Deref for WorkerRef {
    type Target = Worker;
    #[inline]
    fn deref(&self) -> &Worker {
        &self.0
    }
}

type Object<'a> = JsWrapper<'a, WorkerRef>;
type Completion = core::result::Result<(), Stopped>;

static OVERRIDES: Overrides = Overrides {
    dispatch: Some(dispatch_unless_terminated),
    ..Overrides::NONE
};

fn dispatch_unless_terminated<'a>(
    target: Target<'a>,
    cx: &mut JsScope<'a>,
    event: JsWrapper<'a, Event>,
) -> Completion {
    let worker = target.downcast::<WorkerRef>();
    if worker.is_some_and(|it| it.payload_guard().dispatches_events()) {
        return EventTarget::fire(target, cx, event);
    }
    Ok(())
}

fn read_filename<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<'a, BunString> {
    let href = (value.as_wrapper::<super::DOMURL>()).map(|it| it.valid_href(&cx.heap));
    let filename = match href.transpose()?.flatten() {
        Some(href) => href,
        None if value.as_string().is_some() => value.to_js().to_bun_string(cx.global())?,
        None => {
            let expected = c"string or an instance of URL";
            return Err((cx.throw_invalid_arg_type(c"filename", expected, value)).into());
        }
    };
    check_code_generation_allowed(&cx.heap, &filename)?;
    Ok(filename)
}

fn check_code_generation_allowed<'a>(heap: &JsHeap<'a>, filename: &BunString) -> Result<'a, ()> {
    // `eval: true` of node:worker_threads arrives as a blob: URL.
    if (filename.starts_with_ascii(b"data:") || filename.starts_with_ascii(b"blob:"))
        && bun_core::code_generation_from_strings_by_flags() == CodeGenerationFromStrings::Strict
    {
        return Err(heap.code_generation_from_strings_error());
    }
    Ok(())
}

fn convert_file_url<'a>(heap: &JsHeap<'a>, specifier: &mut BunString) -> Result<'a, ()> {
    if specifier.starts_with_ascii(b"file://") {
        let path = bun_url::path_from_file_url(specifier);
        if path.is_dead() {
            return Err(heap.type_error(format_args!("Invalid file URL: \"{specifier}\"")));
        }
        *specifier = path;
    }
    Ok(())
}

impl<'a> crate::bindgen::IntoError<'a> for StartError {
    #[cold]
    fn into_error(self, heap: &JsHeap<'a>) -> Error<'a> {
        match self {
            Self::InvalidOptions(message) => heap.error_with_code(
                ErrorCode::ERR_WORKER_INVALID_EXEC_ARGV,
                format_args!("{}", bstr::BStr::new(&message)),
            ),
            Self::Other(message) => heap.type_error(format_args!("{message}")),
        }
    }
}

fn create_not_running_error(global: &JSGlobalObject) -> JSValue {
    ErrorCode::ERR_WORKER_NOT_RUNNING.fmt(global, format_args!("Worker instance not running"))
}

impl Answer {
    fn into_js<'a>(self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        match self {
            Self::Nothing => Ok(JsLocal::UNDEFINED),
            Self::Boolean(value) => Ok(JsLocal::boolean(value)),
            Self::Text(text) => Ok(heap.create_string(text)?.as_value()),
            Self::HeapStatistics {
                size,
                capacity,
                extra,
            } => WorkerHeapStatistics {
                total_heap_size: size as f64,
                total_heap_size_executable: size as f64 / 2.0,
                total_physical_size: capacity as f64,
                total_available_size: capacity.saturating_sub(size) as f64,
                used_heap_size: size as f64,
                heap_size_limit: capacity as f64 * 10.0,
                malloced_memory: size as f64,
                peak_malloced_memory: capacity as f64,
                does_zap_garbage: false,
                number_of_native_contexts: 1.0,
                number_of_detached_contexts: 0.0,
                total_global_handles_size: 8192.0,
                used_global_handles_size: 2208.0,
                external_memory: extra as f64,
                total_allocated_bytes: size as f64,
            }
            .into_js(heap),
            Self::CpuUsage([user, system]) => {
                let (user, system) = (user as f64, system as f64);
                ThreadCpuUsage { user, system }.into_js(heap)
            }
        }
    }
}

impl ThrownValue {
    /// `None` if it cannot be made here.
    fn into_js<'a>(
        mut self,
        cx: &mut JsScope<'a>,
    ) -> core::result::Result<Option<JsLocal<'a>>, Stopped> {
        let value = match self.clone.consume(cx, None) {
            Ok(value) => value,
            Err(failure) => return failure.catch(cx).map(|()| None),
        };
        if let (Some(code), Some(object)) = (self.code, value.downcast::<JSObject>()) {
            let code = cx.heap.adopt_shared_string(code);
            object.define(&cx.heap, BuiltinName::code, code, Enumerable::Yes);
        }
        Ok(Some(value))
    }
}

impl ErrorReport {
    /// Node's `Worker` gets an error, and that of the Web a message.
    fn into_event<'a>(
        self,
        cx: &mut JsScope<'a>,
        kind: WorkerKind,
    ) -> core::result::Result<JsWrapper<'a, Event>, Stopped> {
        const FAILED_TO_START: &str = "Failed to spawn worker thread";
        const HEAP_SIZE_LIMIT: &str =
            "Worker terminated due to reaching memory limit: JS heap out of memory";
        let error_or_message = match (self, kind == WorkerKind::Node) {
            (Self::Uncaught { message, value }, _) => {
                let value = value.map(|it| it.into_js(cx)).transpose()?;
                value.flatten().ok_or(message)
            }
            (Self::Posted, _) => Ok(JsLocal::NULL),
            (Self::OutOfMemory, true) => Ok(cx.heap.create_error_for_limit()),
            (Self::OutOfMemory, false) => Err(BunString::create_format(format_args!(
                "RangeError: Out of memory: {}",
                cx.heap.describe_limit()
            ))),
            (Self::HeapSizeLimit, true) => {
                let message = format_args!("{HEAP_SIZE_LIMIT}");
                let error = ErrorCode::ERR_WORKER_OUT_OF_MEMORY.fmt(cx.global(), message);
                cx.take_termination()?;
                Ok(JsLocal::new(&cx.heap, error))
            }
            (Self::HeapSizeLimit, false) => Err(BunString::create_format(format_args!(
                "RangeError: {HEAP_SIZE_LIMIT}"
            ))),
            (Self::FailedToStart, true) => {
                let message = format_args!("{FAILED_TO_START}");
                let error = cx.global().create_type_error_instance(message);
                Ok(JsLocal::new(&cx.heap, error))
            }
            (Self::FailedToStart, false) => Err(BunString::create_format(format_args!(
                "TypeError: {FAILED_TO_START}"
            ))),
            (Self::InitFailed(reason), true) => {
                let error = ErrorCode::ERR_WORKER_INIT_FAILED.fmt(
                    cx.global(),
                    format_args!("Worker initialization failure: {reason}"),
                );
                cx.take_termination()?;
                Ok(JsLocal::new(&cx.heap, error))
            }
            (Self::InitFailed(reason), false) => Err(BunString::create_format(format_args!(
                "Error: Worker initialization failure: {reason}"
            ))),
        };
        let (message, error) = match error_or_message {
            Ok(error) => (cx.heap.empty_string(), error),
            Err(message) => (string_or_empty(cx, message)?, JsLocal::NULL),
        };
        Ok(ErrorEvent::create(&cx.heap, message, error))
    }
}

impl Worker {
    pub(crate) fn with_thread<R>(&self, f: impl FnOnce(&WorkerThread) -> R) -> Option<R> {
        match &*self.thread.borrow() {
            ThreadState::Running(thread) | ThreadState::Closing(thread) => Some(f(thread)),
            ThreadState::Released => None,
        }
    }

    /// `None` once it has reported its end.
    pub(crate) fn with_running_thread<R>(&self, f: impl FnOnce(&WorkerThread) -> R) -> Option<R> {
        match &*self.thread.borrow() {
            ThreadState::Running(thread) => Some(f(thread)),
            ThreadState::Closing(_) | ThreadState::Released => None,
        }
    }

    fn object<'a>(&self, heap: &JsHeap<'a>) -> Option<Object<'a>> {
        JsLocal::new(heap, self.this_value.try_get()?).as_wrapper()
    }

    #[inline]
    fn dispatches_events(&self) -> bool {
        !self.was_terminated.get() && !matches!(*self.thread.borrow(), ThreadState::Released)
    }

    #[inline]
    fn has_exited(&self) -> bool {
        !matches!(*self.thread.borrow(), ThreadState::Running(_))
    }

    // ── what script asks for ──

    pub(crate) fn terminate(&self) {
        if !self.was_terminated.replace(true) {
            self.with_thread(WorkerThread::request_termination);
        }
    }

    fn set_keeps_loop_alive(&self, keeps_alive: bool) {
        if !self.was_terminated.get() {
            self.with_thread(|it| it.set_ref(keeps_alive));
        }
    }

    pub(crate) fn do_ref(&self) {
        self.set_keeps_loop_alive(true);
    }

    pub(crate) fn do_unref(&self) {
        self.set_keeps_loop_alive(false);
    }

    pub(crate) fn get_thread_id(&self) -> f64 {
        match self.has_exited() {
            true => -1.0,
            false => web_worker::thread_id_for(self.id).into(),
        }
    }

    /// One that has exited gets nothing, but what is in the transfer list is gone.
    pub(crate) fn post_message<'a>(
        &self,
        cx: &mut JsScope<'a>,
        message: JsLocal<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, ()> {
        let envelope = if options.is_undefined_or_null() {
            Envelope::new(cx, message, None)
        } else {
            MarkedList::scope(|list| {
                transfer_list::read_for_worker(cx, options, list)?;
                Result::Ok(Envelope::new(
                    cx,
                    message,
                    transfer_list::unless_empty(list),
                ))
            })?
        };
        let envelope = envelope.map_err(|failure| failure.into_error(&cx.heap))?;
        self.with_running_thread(|it| it.mailbox.send_to_worker(envelope));
        Ok(())
    }

    fn ask<'a>(&self, cx: &mut JsScope<'a>, question: Question) -> Result<'a, JsLocal<'a>> {
        let cx = cx.default_realm();
        cx.heap.check_termination()?;
        let id = self.next_request_id.replace(self.next_request_id.get() + 1);
        let ask = |thread: &WorkerThread| thread.mailbox.ask(Request { id, question });
        let promise = if self.with_running_thread(ask) == Some(true) {
            let promise = JSPromiseStrong::init(cx.global());
            let value = promise.value();
            self.unanswered.borrow_mut().push(id, promise);
            value
        } else if let Question::StopCpuProfile = question {
            let profile = cx.heap.create_latin1_string(EMPTY_CPU_PROFILE.as_bytes());
            JSPromise::resolved_promise_value(cx.global(), profile.to_js())
        } else {
            let global = cx.global();
            JSPromise::rejected_promise(global, create_not_running_error(global)).to_js()
        };
        Ok(JsLocal::new(&cx.heap, promise))
    }

    pub(crate) fn get_heap_snapshot<'a>(
        &self,
        cx: &mut JsScope<'a>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        const FLAGS: [(&str, &CStr); 2] = [
            ("exposeInternals", c"options.exposeInternals"),
            ("exposeNumericValues", c"options.exposeNumericValues"),
        ];
        let cx = cx.default_realm();
        let mut exposes_numeric_values = false;
        if !options.is_undefined() {
            cx.validate_object(options, c"options")?;
            let options = options.downcast::<JSObject>().expect("it is valid");
            for (key, name) in FLAGS {
                let value = options.get_named(cx, key)?;
                if !value.is_undefined() && !value.to_js().is_boolean() {
                    return Err(cx.throw_invalid_arg_type(name, c"boolean", value).into());
                }
                // It is the last.
                exposes_numeric_values = value.to_boolean();
            }
        }
        let question = Question::HeapSnapshot {
            exposes_numeric_values,
        };
        self.ask(cx, question)
    }

    pub(crate) fn get_heap_statistics<'a>(&self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
        self.ask(cx, Question::HeapStatistics)
    }

    pub(crate) fn start_cpu_profile_internal<'a>(
        &self,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.ask(cx, Question::StartCpuProfile)
    }

    pub(crate) fn stop_cpu_profile_internal<'a>(
        &self,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        self.ask(cx, Question::StopCpuProfile)
    }

    /// With two numbers it starts, and the answer is whether it did. Without, it stops, and the answer is the profile.
    pub(crate) fn heap_profile_internal<'a>(
        &self,
        cx: &mut JsScope<'a>,
        interval: JsLocal<'a>,
        stack_depth: JsLocal<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let (interval, stack_depth) = (interval.to_js(), stack_depth.to_js());
        let question = match (interval.get_number(), stack_depth.get_number()) {
            (Some(interval), Some(stack_depth)) => Question::StartHeapProfile {
                interval: (interval as usize).max(1),
                stack_depth: stack_depth as u32,
            },
            _ => Question::StopHeapProfile,
        };
        self.ask(cx, question)
    }

    pub(crate) fn cpu_usage_internal<'a>(&self, cx: &mut JsScope<'a>) -> Result<'a, JsLocal<'a>> {
        self.ask(cx, Question::CpuUsage)
    }

    pub(crate) fn loop_times_internal<'a>(&self, heap: &JsHeap<'a>) -> Result<'a, JsLocal<'a>> {
        match self.with_running_thread(|it| it.idle_and_active_time()) {
            Some(Some((idle, active))) => EventLoopTimes { idle, active }.into_js(heap),
            _ => Ok(JsLocal::NULL),
        }
    }

    // ── for the inspector ──

    pub(crate) fn name<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        let name = self.name.clone().map(|it| heap.adopt_shared_string(it));
        name.map_or(JsLocal::UNDEFINED, JsLocal::as_value)
    }

    pub(crate) fn was_terminated(&self) -> bool {
        self.was_terminated.get() || self.has_exited()
    }

    // ── what the thread reports ──

    /// The last argument is the async context that the `Worker` was made in.
    fn with_object(
        &self,
        f: impl for<'a> FnOnce(&mut JsScope<'a>, Target<'a>, Option<JsLocal<'a>>) -> Completion,
    ) -> Completion {
        let result = self.context.with_scope(|cx| match self.object(&cx.heap) {
            Some(object) => {
                let stores = js::async_context(object, &cx.heap);
                f(cx, object.base(), stores)
            }
            None => Ok(()),
        });
        result.unwrap_or(Ok(()))
    }

    fn dispatch_open_event(&self) -> Completion {
        self.with_object(|cx, target, stores| {
            let (heap, name) = (&cx.heap, EventName::Open);
            if !target.payload_guard().has_listeners(heap, name) {
                return Ok(());
            }
            let event = Event::create(heap, name);
            cx.with_async_context(stores, |cx| EventTarget::dispatch(target, cx, event))
        })
    }

    fn dispatch_error_event(&self, report: ErrorReport) -> Completion {
        self.with_object(|cx, target, stores| {
            // Node emits an error that was already sent when terminate() was called.
            let dispatch = match report {
                ErrorReport::Posted => EventTarget::fire,
                _ => EventTarget::dispatch,
            };
            let event = report.into_event(cx, self.kind)?;
            cx.with_async_context(stores, |cx| dispatch(target, cx, event))
        })
    }

    /// Whether or not it has been terminated.
    fn fail_without_script(&self, vm: &VirtualMachine, message: BunString) -> Completion {
        drop((vm.child_workers).with_mut(|it| it.fetch_swap_remove(&self.id)));
        let result = self.with_object(|cx, target, stores| {
            let message = string_or_empty(cx, message)?;
            let event = ErrorEvent::create(&cx.heap, message, JsLocal::NULL);
            event.payload_guard().make_cancelable();
            cx.with_async_context(stores, |cx| EventTarget::fire(target, cx, event))
        });
        self.this_value.downgrade();
        result
    }

    /// Returns whether to go on in the next turn.
    fn dispatch_messages(&self, budget: Budget) -> core::result::Result<bool, Stopped> {
        let Some(worker) = self.with_thread(|it| Arc::clone(it.worker())) else {
            return Ok(false);
        };
        let mut has_more = false;
        self.with_object(|cx, target, stores| {
            let (inbox, taken) = (&worker.mailbox.to_parent, &self.taken);
            let target = |_: &_| self.dispatches_events().then_some(target);
            has_more = drain(cx, &self.context, inbox, taken, budget, stores, &target)?;
            Ok(())
        })?;
        Ok(has_more)
    }

    fn dispatch_close_event(&self, exit_code: i32) -> Completion {
        self.with_object(|cx, target, stores| {
            let heap = &cx.heap;
            if !(target.payload_guard()).has_listeners(heap, EventName::Close) {
                return Ok(());
            }
            let reason = heap.create_latin1_string(match exit_code {
                0 => b"Worker terminated normally",
                _ => b"Worker exited abnormally",
            });
            let event = CloseEvent::create(heap, exit_code == 0, exit_code as u16, reason);
            cx.with_async_context(stores, |cx| EventTarget::fire(target, cx, event))
        })
    }

    fn resolve(&self, global: &JSGlobalObject, id: u64, answer: Answer) -> JsResult<()> {
        let promise = self.unanswered.borrow_mut().remove(id);
        let Some(mut promise) = promise.filter(|_| global.bun_vm().script_allowed()) else {
            return Ok(());
        };
        let value = JsScope::of(global, |cx| match answer.into_js(&cx.heap) {
            Ok(value) => Ok(value.to_js()),
            Err(error) => Err(error.into_js_error(cx.global())),
        });
        promise.settle(global, value)
    }

    fn reject_unanswered(&self) -> Completion {
        let unanswered = self.unanswered.take();
        if unanswered.is_empty() || self.context.is_js_execution_forbidden() {
            return Ok(());
        }
        let result = self.context.with_scope(|cx| {
            unanswered.into_values().try_for_each(|mut promise| {
                let global = cx.global();
                let result = promise.reject(global, Ok(create_not_running_error(global)));
                result.or_else(|error| cx.catch(error))
            })
        });
        result.unwrap_or(Ok(()))
    }

    fn global_scope_destroyed(&self, exit_code: i32, stopped_by_parent: bool) -> Completion {
        let is_failure = self.kind == WorkerKind::Node && stopped_by_parent;
        let exit_code = if is_failure { 1 } else { exit_code };
        if let ThreadState::Running(thread) | ThreadState::Closing(thread) = self.thread.take() {
            self.thread.replace(ThreadState::Closing(thread));
        }
        let result = (self.reject_unanswered())
            .and_then(|()| self.dispatch_messages(Budget::Unlimited).map(drop))
            .and_then(|()| self.dispatch_close_event(exit_code));
        self.release_thread();
        result
    }

    /// The ports that have not arrived are closed.
    fn release_thread(&self) {
        if let ThreadState::Running(thread) | ThreadState::Closing(thread) = self.thread.take() {
            thread.release(VirtualMachine::get());
        }
        self.taken.take();
        self.unanswered.take();
        self.this_value.downgrade();
    }

    /// In place of what the last task from the thread would have done.
    pub(crate) fn parent_will_be_destroyed(&self) {
        self.terminate();
        self.release_thread();
    }
}

impl ActiveObject for Worker {
    fn stop(&self) {
        self.terminate();
        self.this_value.downgrade();
    }
}

impl ToParentTask {
    pub fn run(self: Box<Self>, global: &JSGlobalObject) -> JsResult<()> {
        let vm = global.bun_vm();
        let Some(worker) = vm.child_workers.get().get(&self.worker_id).cloned() else {
            return Ok(());
        };
        let result = match self.news {
            ToParent::Messages => worker.dispatch_messages(Budget::OneTurn).map(|has_more| {
                if has_more {
                    (vm.event_loop()).enqueue_task_after_yield(Task::from_boxed(self));
                }
            }),
            ToParent::Online => worker.dispatch_open_event(),
            ToParent::Error(report) => worker.dispatch_error_event(report),
            ToParent::Answer(id, answer) => return worker.resolve(global, id, answer),
            ToParent::NoScript(message) => worker.fail_without_script(vm, message),
            ToParent::Destroyed {
                exit_code,
                stopped_by_parent,
            } => worker.global_scope_destroyed(exit_code, stopped_by_parent),
        };
        result.map_err(|stopped| stopped.throw(global))
    }
}

impl Worker {
    fn create(
        context: &WeakDomContext,
        id: u32,
        kind: WorkerKind,
        name: Option<SharedString>,
        thread: Option<WorkerThread>,
    ) -> Rc<Self> {
        context.create_active_object(|_, context| Worker {
            context,
            this_value: JsRef::empty(),
            id,
            kind,
            name,
            thread: RefCell::new(thread.map_or(ThreadState::Released, ThreadState::Running)),
            was_terminated: Cell::new(false),
            taken: RefCell::default(),
            unanswered: RefCell::default(),
            next_request_id: Cell::new(0),
        })
    }

    /// For `--experimental-web-worker`. It has no thread, and gets `error` in a task.
    pub(super) fn without_script<'a>(heap: &JsHeap<'a>, url: &BunString) -> Result<'a, Object<'a>> {
        check_code_generation_allowed(heap, url)?;
        let message =
            BunString::create_format(format_args!("Failed to fetch the worker script: {url}"));
        let (context, vm) = (WeakDomContext::current(heap), VirtualMachine::get());
        let id = super::DomContext::generate_identifier();
        let worker = Self::create(&context, id, WorkerKind::Web, None, None);
        (vm.child_workers).with_mut(|it| it.insert(id, Rc::clone(&worker)));
        let task = ToParentTask::new(id, ToParent::NoScript(message));
        vm.event_loop().enqueue_task(Task::from_boxed(task));
        let is_wanted = !context.has_stopped_active_objects();
        let target = EventTarget::new(context, &OVERRIDES);
        let this = js::create(heap, target, WorkerRef(worker));
        this.set_js_ref_weak();
        (this.payload_guard().this_value).keep_object_if(|| is_wanted);
        if let Some(stores) = heap.async_local_stores() {
            js::set_async_context(this, heap, stores);
        }
        Ok(this)
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, WorkerRef>,
        filename: JsLocal<'a>,
        options: JsLocal<'a>,
        rest: &[JsLocal<'a>],
    ) -> Result<'a, Object<'a>> {
        let main = VirtualMachine::get().main_entry_point.get();
        if main == MainEntryPoint::Node(NodeMain::BuildSnapshot) {
            return Err(cx.heap.error_with_code(
                ErrorCode::NOT_SUPPORTED_IN_SNAPSHOT,
                format_args!("Creating workers is not supported in startup snapshot"),
            ));
        }
        let owner = rest.first().and_then(|it| it.downcast::<JSObject>());
        if owner.is_none()
            && let Some(worker) = cx.construct_experimental_web_worker(new_target.frame())?
        {
            return (worker.as_wrapper()).ok_or_else(|| transfer_list::type_error(&cx.heap));
        }
        let context = WeakDomContext::current(&cx.heap);
        let mut specifier = read_filename(cx, filename)?;
        let node_worker = match *rest {
            [node_worker] => Some(node_worker),
            _ => None,
        };
        let kind = node_worker.map_or(WorkerKind::Web, |_| WorkerKind::Node);
        let mut is_marked = |key| match owner.filter(|_| kind == WorkerKind::Node) {
            Some(owner) => owner.get(cx, key).map(|it| !it.is_undefined()),
            None => Ok(false),
        };
        let is_module_hooks_thread = is_marked(BuiltinName::isModuleHooksThread)?;
        let is_experimental_web_worker = is_marked(BuiltinName::webWorkerURL)?;
        let hooks = runtime_hooks();
        (hooks.check_worker_permission)(cx.global())?;
        let (mut requested, structure, env, data) = MarkedList::scope(|list| {
            let mut requested = match options.downcast() {
                Some(options) => Requested::read(cx, options, kind, list)?,
                None => Requested::default(),
            };
            // Nothing from here on can be taken back.
            let structure = new_target.structure(cx)?;
            let env = match &mut requested.env {
                RequestedEnv::Shared => ProcessEnv::Shared(SharedEnvStore::ensure(cx)?),
                RequestedEnv::Given(variables) | RequestedEnv::CopyOfParent(variables) => {
                    ProcessEnv::Given(core::mem::take(variables))
                }
                RequestedEnv::OfParent => ProcessEnv::OfParent,
            };
            let mut worker_data = requested.worker_data;
            // The ports that such a context has made are closed, and a worker of it is sent nothing.
            if context.is_stopped() {
                list.truncate(0);
                worker_data = None;
            }
            let heap = cx.heap.default_realm();
            let pair = [worker_data, GlobalScope::environment_data(heap)];
            let pair = heap.create_array(pair, |_, it| Ok(it.unwrap_or(JsLocal::UNDEFINED)))?;
            let data = Envelope::new(cx, pair.as_value(), transfer_list::unless_empty(list));
            let data = data.map_err(|failure| failure.into_error(&cx.heap))?;
            Result::Ok((requested, structure, env, data))
        })?;
        convert_file_url(&cx.heap, &mut specifier)?;

        let (vm, id) = (
            VirtualMachine::get(),
            super::DomContext::generate_identifier(),
        );
        let name = requested.options.name.clone();
        let thread = if context.has_stopped_active_objects() {
            None
        } else {
            let preloads = &mut requested.preloads;
            if preloads.len() > BunString::max_length() / size_of::<BunString>() {
                return Err(bun_alloc::AllocError.into());
            }
            (preloads.iter_mut()).try_for_each(|it| convert_file_url(&cx.heap, it))?;
            cx.heap.check_termination()?;
            requested.options.kind = kind;
            requested.options.is_module_hooks_thread = is_module_hooks_thread;
            requested.options.is_experimental_web_worker = is_experimental_web_worker;
            let plan = web_worker::Plan {
                id,
                specifier: &specifier,
                preloads,
                options: requested.options,
                has_own_node_options: matches!(requested.env, RequestedEnv::Given(_))
                    && kind == WorkerKind::Node,
                env,
                mailbox: Mailbox::new(id, vm, data),
                is_unrefed: requested.is_unrefed,
            };
            Some(WebWorker::create(vm, plan).map_err(|it| it.into_error(&cx.heap))?)
        };

        let has_thread = thread.is_some();
        let worker = Self::create(&context, id, kind, name, thread);
        if has_thread {
            (vm.child_workers).with_mut(|it| it.insert(id, Rc::clone(&worker)));
        }
        let target = EventTarget::new(context, &OVERRIDES);
        let this = structure.create(&cx.heap, (target, WorkerRef(worker)));
        this.set_js_ref_weak();
        (this.payload_guard().this_value).keep_object_if(|| has_thread);
        if let Some(stores) = cx.heap.async_local_stores() {
            js::set_async_context(this, &cx.heap, stores);
        }

        if is_module_hooks_thread {
            return Ok(this);
        }
        let announced = node_worker.unwrap_or(this.as_value().as_value());
        (cx.heap.check_termination())
            .and_then(|()| cx.emit_worker_event(announced))
            .inspect_err(|_| this.payload_guard().terminate())?;
        Ok(this)
    }

    pub(crate) fn get_onerror<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let handler = EventTarget::event_handler(this.base(), heap, EventName::Error);
        Ok(handler)
    }

    pub(crate) fn set_onerror<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        EventTarget::set_event_handler(this.base(), heap, EventName::Error, value)
    }

    pub(crate) fn get_onmessage<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let handler = EventTarget::event_handler(this.base(), heap, EventName::Message);
        Ok(handler)
    }

    pub(crate) fn set_onmessage<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        EventTarget::set_event_handler(this.base(), heap, EventName::Message, value)
    }

    pub(crate) fn get_onmessageerror<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
    ) -> Result<'a, JsLocal<'a>> {
        let handler = EventTarget::event_handler(this.base(), heap, EventName::MessageError);
        Ok(handler)
    }

    pub(crate) fn set_onmessageerror<'a>(
        &self,
        this: Object<'a>,
        heap: &JsHeap<'a>,
        value: JsLocal<'a>,
    ) -> Result<'a, ()> {
        EventTarget::set_event_handler(this.base(), heap, EventName::MessageError, value)
    }
}
