//! A `fetch()` whose hops go to an undici dispatcher. The other half is `internal/fetch_dispatcher.ts`.

use core::cell::{Cell, RefCell};
use core::sync::atomic::Ordering;

use bun_core::String as BunString;
use bun_event_loop::{Task, Taskable};
use bun_http::carried_request::{Carried, CarriedHop, CarriedRequest};
use bun_http::signals::{BODY_HIGH_WATER_MARK, BodyReceiveMode};
use bun_http::{self as http, Headers, MAX_RESPONSE_HEAD_LEN, MAX_RESPONSE_HEADERS};
use bun_http_types::FetchRedirect::CommonAbortReason;
use bun_jsc::bindgen::{self, JsHeap, JsLocal, JsScope};
use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{
    self as jsc, ArrayBuffer, CommonAbortReasonExt as _, ContextId, HTTPHeaderName, JSArray,
    JSGlobalObject, JSValue, JsResult, StringJsc as _, StrongOptional, bun_string_jsc,
};
use bun_ptr::RefPtr;

use super::{AnyBlob, Blob, BodyFacts, FetchTasklet, HTTPRequestBody, ReadableStream};
use crate::generated_bindgen::fetch_tasklet::js_FetchDispatch as js;
use crate::webcore::fetch::fetch_trace::{KeptForReaders, bytes_of, call_in_stores};

#[derive(Clone, Copy)]
pub(crate) struct Selected {
    pub(crate) dispatcher: JSValue,
    /// Options for the native client, which then stands in for `dispatcher`.
    pub(crate) route: Option<JSValue>,
    pub(crate) decides_peer: bool,
}

/// `given`, or else a global one.
pub(crate) fn select_dispatcher(
    global: &JSGlobalObject,
    given: Option<JSValue>,
) -> JsResult<Option<Selected>> {
    let slot = |version| given.map_or_else(|| jsc::cpp::Bun__globalDispatcher(global, version), Ok);
    let mut slots = [slot(1)?, slot(2)?];
    if slots == [JSValue::UNDEFINED; 2] {
        return Ok(None);
    }
    if slots[0] == slots[1] {
        slots[1] = JSValue::UNDEFINED;
    } else if let Some(class) = slots[0].get(global, "constructor")?
        && class.get(global, "wrapHandler")?.is_some()
    {
        // Every version of undici writes the first. 8 writes a wrapper, which hides `isMockActive`.
        slots.reverse();
    }
    // A wrapper is called even if the second is the default: what it wraps cannot be seen.
    for dispatcher in slots.into_iter().filter(|it| it.to_boolean()) {
        let route_of = jsc::cpp::Bun__requireRouteOfFetchDispatcher(global)?;
        let route = route_of.call_for_running_script(global, JSValue::UNDEFINED, &[dispatcher])?;
        if route.is_null() {
            continue;
        }
        let has = |key| JsResult::Ok(route.get_common_string(global, key)?.is_some());
        return Ok(Some(Selected {
            dispatcher,
            route: route.is_object().then_some(route),
            decides_peer: !route.is_object()
                || has(jsc::CommonString::FetchOptionTls)?
                || has(jsc::CommonString::FetchOptionProxy)?
                || has(jsc::CommonString::FetchOptionSession)?,
        }));
    }
    Ok(None)
}

#[derive(Clone, Copy)]
pub(crate) struct Dispatcher {
    /// On the stack of `fetch()`.
    pub(crate) value: JSValue,
    pub(crate) is_global: bool,
    /// 0: never.
    pub(crate) timeout_ms: Option<f64>,
    /// A mock gets the body as a string.
    pub(crate) sends_text: bool,
    /// The `Blob` that a `Sendfile` body stands for. On the stack, too.
    pub(crate) file: JSValue,
}

impl HTTPRequestBody {
    /// Made from a string or a `URLSearchParams`.
    pub(crate) fn is_text(&self) -> bool {
        match self {
            Self::AnyBlob(AnyBlob::Blob(blob)) => {
                blob.body_facts.get().contains(BodyFacts::STRING)
                    || (blob.content_type_slice()).starts_with(b"application/x-www-form-urlencoded")
            }
            Self::AnyBlob(blob) => blob.was_string(),
            _ => false,
        }
    }
}

/// Keep in sync with internal/fetch_dispatcher.ts
#[repr(i32)]
enum Command {
    Send,
    Resume,
    Leave,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Pump {
    Idle,
    Queued,
    Running,
    /// `Running`, and there is more to do.
    Due,
    /// The request has finished.
    Over,
}

#[derive(Default)]
struct Inbox {
    head: Option<http::Result<http::Response>>,
    body: Vec<u8>,
    ended: bool,
    error: StrongOptional,
}

#[derive(bun_ptr::CellRefCounted)]
pub(crate) struct FetchDispatch {
    /// What `carry()` returned, until the request has finished.
    pub(super) control: KeptForReaders,
    /// Of `AsyncLocalStorage`, as `fetch()` was called.
    pub(super) stores: KeptForReaders,
    /// Where `control` runs, so whose sockets and timers the dispatcher makes.
    context: ContextId,
    /// `None` once `Over`, and while `receive` has it, which runs no script.
    active: RefCell<Option<(RefPtr<FetchTasklet>, CarriedRequest)>>,
    /// Waits for `run`, a task, so that the request is never entered from script that it started.
    inbox: RefCell<Inbox>,
    pump: Cell<Pump>,
    waits_for_handler: Cell<bool>,
    ref_count: Cell<u32>,
}

impl Taskable for FetchDispatch {
    const TAG: bun_event_loop::TaskTag = bun_event_loop::task_tag::FetchDispatch;
    type Payload = RefPtr<Self>;
    fn release_unrun(this: Self::Payload) {
        if let Some((tasklet, request)) = this.active.take() {
            request.fail(http::Error::Aborted);
            this.close();
            this.release();
            tasklet.progress.lock().js_ref = None;
        }
    }
    /// `run` enters it.
    fn context(_: &Self::Payload) -> bun_event_loop::ContextId {
        bun_event_loop::ContextId::NONE
    }
}

impl FetchDispatch {
    pub(super) fn start(
        global: &JSGlobalObject,
        tasklet: &RefPtr<FetchTasklet>,
        request: http::ReadyRequest,
        dispatcher: Dispatcher,
    ) -> JsResult<()> {
        let vm = global.bun_vm();
        let context = match vm.test_isolation_state.file_context.get() {
            _ if !dispatcher.is_global => tasklet.context,
            // It goes on serving the others when the `Bun.ModuleGraph` of the caller is disposed.
            ContextId::NONE => vm.root_context().id(),
            file => file,
        };
        let this = RefPtr::new(Self {
            control: Default::default(),
            stores: Default::default(),
            context,
            active: RefCell::new(Some((tasklet.clone(), CarriedRequest::new(request)))),
            inbox: Default::default(),
            pump: Cell::new(Pump::Idle),
            waits_for_handler: Cell::new(false),
            ref_count: Cell::new(1),
        });
        let _ = tasklet.dispatch.set(this.clone());
        // `run` can come before the first result.
        tasklet.progress.lock().result.has_more = true;
        // The sockets and timers of the dispatcher hold the loop.
        tasklet.poll_ref.disable();
        tasklet.abort_handle.set_only_waits_to_be_closed();
        let sent = (|| {
            let wrapper = js::wrap(this.clone(), global).to_js();
            let arguments = [
                wrapper,
                dispatcher.value,
                (dispatcher.timeout_ms).map_or(JSValue::UNDEFINED, JSValue::js_number),
                (tasklet.request_stream()).map_or(JSValue::UNDEFINED, |it| it.value()),
                JSValue::from(dispatcher.sends_text),
                dispatcher.file,
            ];
            let carry = jsc::cpp::Bun__requireCarryOfFetchDispatcher(global)?;
            let control = carry.call_for_running_script(global, JSValue::UNDEFINED, &arguments)?;
            js::control_set_cached(wrapper, global, control);
            this.control.set(global, control);
            (this.stores).set(global, jsc::cpp::Bun__currentAsyncLocalStores(global));
            this.send(tasklet)
        })();
        let sent = this.fail_if_thrown(tasklet, sent);
        this.wait_for_handler(tasklet);
        sent
    }

    /// Only what has the handler or can fire the signal ends the request now. Without these the promise stays pending.
    fn wait_for_handler(self: RefPtr<Self>, tasklet: &FetchTasklet) {
        if self.pump.get() != Pump::Idle || !tasklet.has_only_a_promise() {
            return;
        }
        let Some(control) = self.control.get() else {
            tasklet.forget_promise_of_body();
            return Self::release_unrun(self);
        };
        self.stores.tie_to(control);
        self.waits_for_handler.set(true);
        match tasklet.abort_signal() {
            Some(signal) => self.control.tie_to(signal.to_js(&tasklet.global_this)),
            None => self.control.unroot(),
        }
    }

    pub(crate) fn finalize(self: &RefPtr<Self>) {
        self.wake();
    }

    /// Safe inside a GC sweep.
    pub(super) fn wake(self: &RefPtr<Self>) {
        match self.pump.get() {
            Pump::Idle => {
                self.pump.set(Pump::Queued);
                let event_loop = VirtualMachine::get().event_loop();
                event_loop.enqueue_task(Task::new::<Self>(self.clone()));
            }
            Pump::Running => self.pump.set(Pump::Due),
            Pump::Queued | Pump::Due | Pump::Over => {}
        }
    }

    pub(crate) fn run(self: RefPtr<Self>) -> JsResult<()> {
        let Some((tasklet, request)) = self.active.take() else {
            return Ok(());
        };
        self.pump.set(Pump::Running);
        let vm = VirtualMachine::get();
        let _context = vm.enter_context(tasklet.context);
        let carried = self.receive(&tasklet, request);
        let result = self.report(&tasklet, carried);
        let result = self.fail_if_thrown(&tasklet, result);
        // `on_progress` sets it by itself when it is out of memory.
        if tasklet.signal_store.aborted.load(Ordering::Relaxed) {
            self.wake();
        }
        match self.pump.get() {
            Pump::Running => {
                self.pump.set(Pump::Idle);
                self.wait_for_handler(&tasklet);
            }
            Pump::Due => {
                self.pump.set(Pump::Queued);
                (vm.event_loop()).enqueue_task_after_yield(Task::new::<Self>(self));
            }
            Pump::Over => self.release(),
            Pump::Idle | Pump::Queued => {}
        }
        result
    }

    fn receive(self: &RefPtr<Self>, tasklet: &FetchTasklet, request: CarriedRequest) -> Carried {
        if tasklet.signal_store.aborted.load(Ordering::Relaxed) {
            return request.fail(http::Error::Aborted);
        }
        let inbox = self.inbox.take();
        if let Some(error) = inbox.error.get() {
            if inbox.head.is_none() && inbox.body.is_empty() {
                tasklet.set_abort_reason(error);
                return request.fail(http::Error::Aborted);
            }
            // What came ahead of it is delivered first.
            self.inbox.borrow_mut().error = inbox.error;
            self.wake();
        }
        match inbox.head.transpose() {
            Ok(head) => request.receive(head, &inbox.body, inbox.ended),
            Err(err) => request.fail(err),
        }
    }

    fn report(
        self: &RefPtr<Self>,
        tasklet: &RefPtr<FetchTasklet>,
        carried: Carried,
    ) -> JsResult<()> {
        let global = &*tasklet.global_this;
        let abandon_hop = || {
            let has_realm = (tasklet.realm.get()).is_none_or(|it| it.get().is_some());
            if has_realm && global.bun_vm().script_allowed() {
                let reason = CommonAbortReason::UserAbort.to_js(global);
                self.leave(global, reason);
                tasklet.cancel_waiting_request_stream(reason);
            }
        };
        let update = || {
            let js_ref = tasklet.progress.lock().js_ref.take();
            js_ref.map_or(Ok(()), FetchTasklet::on_progress_update)
        };
        match carried {
            Carried::Open(request) => {
                self.active.replace(Some((tasklet.clone(), request)));
                update()?;
                let (mode, is_behind) =
                    (tasklet.signal_store.body_receive_mode(), self.is_behind());
                if is_behind && mode != BodyReceiveMode::Paused {
                    self.wake();
                } else if !is_behind && mode != BodyReceiveMode::Unclaimed {
                    // As with undici: whenever a consumer has room, also without a pause.
                    self.control(global, &[number(Command::Resume)])?;
                }
                Ok(())
            }
            Carried::Redirected(request) => {
                self.active.replace(Some((tasklet.clone(), request)));
                abandon_hop();
                self.inbox.take();
                self.send(tasklet)
            }
            Carried::Finished => {
                self.close();
                update()
            }
            Carried::Failed => {
                self.close();
                update().map(|()| abandon_hop())
            }
        }
    }

    fn fail_if_thrown(&self, tasklet: &FetchTasklet, result: JsResult<()>) -> JsResult<()> {
        let global = &*tasklet.global_this;
        if let Err(err) = result
            && self.pump.get() != Pump::Over
        {
            tasklet.abort_transport();
            if err != jsc::JsError::Terminated && !global.has_pending_termination_exception() {
                tasklet.set_abort_reason(global.take_error(err));
                return Ok(());
            }
        }
        result
    }

    fn is_behind(&self) -> bool {
        (self.active.borrow().as_ref()).is_some_and(|it| it.1.holds_off_receiving())
    }

    fn close(&self) {
        self.pump.set(Pump::Over);
        self.inbox.take();
    }

    fn release(&self) {
        self.control.clear();
        self.stores.clear();
    }

    fn send(self: &RefPtr<Self>, tasklet: &FetchTasklet) -> JsResult<()> {
        if tasklet.signal_store.aborted.load(Ordering::Relaxed) {
            return Ok(());
        }
        let global = &*tasklet.global_this;
        let arguments = (self.active.borrow_mut().as_mut())
            .map(|it| it.1.with_hop(|hop| arguments_of_hop(global, hop)));
        match arguments {
            Some(Ok(arguments)) => return self.control(global, &arguments?),
            Some(Err(err)) => self.post(|inbox| inbox.head = Some(Err(err))),
            None => {}
        }
        Ok(())
    }

    /// Aborts the hop, unless the dispatcher is done with it, and hears no more of it.
    pub(super) fn leave(&self, global: &JSGlobalObject, reason: JSValue) {
        crate::dispatch::fold(self.control(global, &[number(Command::Leave), reason]));
    }

    fn control(&self, global: &JSGlobalObject, arguments: &[JSValue]) -> JsResult<()> {
        if let Some(control) = self.control.get() {
            let _context = global.bun_vm().enter_context(self.context);
            let stores = self.stores.get().unwrap_or(JSValue::UNDEFINED);
            call_in_stores(global, control, stores, arguments)?;
        }
        Ok(())
    }

    fn post(self: &RefPtr<Self>, write: impl FnOnce(&mut Inbox)) {
        if self.pump.get() != Pump::Over {
            write(&mut self.inbox.borrow_mut());
            self.wake();
        }
    }

    pub(crate) fn head(
        self: &RefPtr<Self>,
        cx: &mut JsScope<'_>,
        status: f64,
        status_text: &[u8],
        fields: JsLocal<'_, JSArray>,
    ) -> JsResult<()> {
        let head = match headers_from_js(cx.global(), fields.to_js(), status_text.len())? {
            Some(headers) => http::Response::from_unparsed(status as u32, status_text, headers)
                .map_err(Into::into),
            None => Err(http::Error::ResponseHeadersTooLarge),
        };
        self.waits_for_handler.set(false);
        self.control.root(cx.global());
        self.stores.root(cx.global());
        self.post(|inbox| {
            let is_late = inbox.head.is_some() || !inbox.body.is_empty();
            inbox.head =
                (is_late.then_some(Err(http::Error::MalformedHTTPResponse))).or(Some(head));
        });
        Ok(())
    }

    pub(crate) fn data(
        self: &RefPtr<Self>,
        _: &JsHeap<'_>,
        chunk: &[u8],
    ) -> JsResult<Option<bool>> {
        if self.pump.get() == Pump::Over {
            return Ok(None);
        }
        let body = &mut self.inbox.borrow_mut().body;
        (body.try_reserve(chunk.len())).map_err(|_| jsc::JsError::OutOfMemory)?;
        body.extend_from_slice(chunk);
        if self.waits_for_handler.take() {
            self.control.root(VirtualMachine::get().global());
        }
        self.wake();
        Ok(Some(!self.is_behind() && body.len() < BODY_HIGH_WATER_MARK))
    }

    pub(crate) fn end(self: &RefPtr<Self>) {
        self.post(|inbox| inbox.ended = true);
    }

    pub(crate) fn fail(
        self: &RefPtr<Self>,
        cx: &mut JsScope<'_>,
        message: Option<BunString>,
        cause: JsLocal<'_>,
        code: JsLocal<'_>,
    ) {
        let (global, code) = (cx.global(), code.to_js());
        let Some(message) = message else {
            return self.post(|inbox| inbox.error.set(global, cause.to_js()));
        };
        let code = (!code.is_undefined()).then_some(code);
        let error = error_with_cause(global, &message, cause.to_js(), code);
        self.post(|inbox| inbox.error.set(global, error));
    }

    /// `Object.entries(headers).flat()`
    pub(crate) fn to_fields(
        &self,
        cx: &mut JsScope<'_>,
        headers: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let global = cx.global();
        let fields = JSValue::create_empty_array(global, 0)?;
        if let Some(headers) = headers.to_js().get_object() {
            let options = jsc::JSPropertyIteratorOptions::with_values();
            let properties = jsc::JSPropertyIterator::init(global, headers, options)?;
            while let Some((name, value)) = properties.next()? {
                fields.push(global, name.to_js(global)?)?;
                fields.push(global, value)?;
            }
        }
        Ok(fields)
    }

    pub(crate) fn to_bytes<'a>(
        &self,
        heap: &JsHeap<'a>,
        (bytes, chunk): (&[u8], JsLocal<'a>),
    ) -> bindgen::Result<'a, JsLocal<'a>> {
        Ok(match chunk.to_js().js_type() {
            jsc::JSType::Uint8Array => chunk,
            _ => heap.create_uint8_array(bytes)?.as_value(),
        })
    }

    pub(crate) fn to_stream(&self, cx: &mut JsScope<'_>, file: JsLocal<'_>) -> JsResult<JSValue> {
        match file.to_js().as_class_ref::<Blob>() {
            Some(file) => ReadableStream::from_blob_copy_ref(&cx.js_thread(), &file, 0),
            None => Ok(JSValue::UNDEFINED),
        }
    }

    pub(crate) fn to_text<'a>(&self, chunk: &'a [u8]) -> &'a [u8] {
        chunk
    }
}

pub(super) fn error_with_cause(
    global: &JSGlobalObject,
    message: &dyn core::fmt::Display,
    cause: JSValue,
    code: Option<JSValue>,
) -> JSValue {
    let error = global.create_type_error_instance(format_args!("{message}"));
    error.put_non_enumerable(global, b"cause", cause);
    error.put_optional(global, b"code", code);
    error
}

fn number(command: Command) -> JSValue {
    JSValue::js_number_from_int32(command as i32)
}

fn arguments_of_hop(global: &JSGlobalObject, hop: &CarriedHop<'_>) -> JsResult<[JSValue; 7]> {
    let headers = JSValue::create_empty_object(global, 0);
    for header in hop.headers {
        use HTTPHeaderName::{Connection, Expect, Host, KeepAlive, TransferEncoding, Upgrade};
        let known = HTTPHeaderName::from_bytes(header.name());
        if let Some(Connection | Expect | Host | KeepAlive | TransferEncoding | Upgrade) = known {
            continue;
        }
        let name =
            BunString::clone_latin1(known.map_or_else(|| header.name(), |it| it.lowercase()));
        let value = BunString::clone_latin1(header.value()).into_js(global)?;
        headers.put_bun_string_one_or_array(global, &name, value)?;
    }
    Ok([
        number(Command::Send),
        BunString::clone_latin1(hop.method).into_js(global)?,
        bun_string_jsc::create_utf8_for_js(global, &hop.origin)?,
        bun_string_jsc::create_utf8_for_js(global, hop.path)?,
        headers,
        match hop.body {
            Some([]) => JSValue::NULL,
            Some(bytes) => ArrayBuffer::create_uint8_array(global, bytes)?,
            None => JSValue::UNDEFINED,
        },
        JSValue::from(hop.closes_connection),
    ])
}

/// `fields` is `[name, value, ..]`, where a value can be an array of them. `None` past the limits of the native client.
fn headers_from_js(
    global: &JSGlobalObject,
    fields: JSValue,
    mut len: usize,
) -> JsResult<Option<Headers>> {
    let bytes = |value: JSValue| -> JsResult<Vec<u8>> {
        if let Some(buffer) = value.as_array_buffer(global) {
            return Ok(buffer.byte_slice().to_vec());
        }
        let text = value.to_bun_string(global)?;
        // undici 7.0 to 7.19 has decoded it as UTF-8.
        if text.is_utf16() && text.utf16().iter().any(|&unit| unit > 0xff) {
            return Ok(text.to_utf8().to_vec());
        }
        Ok(bytes_of(&text).into_owned())
    };
    let mut headers = Headers::default();
    let mut fields = fields.array_iterator(global)?;
    while let (Some(name), Some(value)) = (fields.next()?, fields.next()?) {
        let name = bytes(name)?;
        let mut values = (value.is_array().then(|| value.array_iterator(global))).transpose()?;
        let mut only = Some(value);
        while let Some(value) = (values.as_mut()).map_or_else(|| Ok(only.take()), |it| it.next())? {
            let value = bytes(value)?;
            len += name.len() + value.len() + b": \r\n".len();
            if len > MAX_RESPONSE_HEAD_LEN || headers.entries.len() == MAX_RESPONSE_HEADERS {
                return Ok(None);
            }
            // Not HTTP/2's `:status`.
            if !name.starts_with(b":") {
                headers.append(&name, value.trim_ascii());
            }
        }
    }
    Ok((len <= MAX_RESPONSE_HEAD_LEN).then_some(headers))
}
