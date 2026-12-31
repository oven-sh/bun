//! Jobs that run synchronously, or on the work pool with a callback.

#![forbid(unsafe_code)]

use bun_boringssl_sys::ClearErrorOnReturn;
use bun_jsc::bindgen::{Callable, JsLocal, JsScope, Result};
use bun_jsc::{
    Completion, JSGlobalObject, JSObject, JSValue, Job, JobContext, JsResult, JsThread, Strong,
};

pub(super) trait CryptoJob: Send + Sized + 'static {
    type Output: Send;
    /// The first argument of the callback if there is no error.
    const ERR_ON_SUCCESS: JSValue = JSValue::NULL;

    /// On any thread. A search for primes gives up once `should_continue` returns `false`.
    fn run(self, should_continue: &dyn Fn() -> bool) -> Self::Output;

    fn encode_output<'a>(cx: &mut JsScope<'a>, output: Self::Output) -> Result<'a, JobResult<'a>>;

    fn run_sync<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, JobResult<'a>> {
        let thread = cx.js_thread();
        let _clear = ClearErrorOnReturn::new();
        let output = self.run(&|| thread.vm().script_allowed());
        cx.heap.check_termination()?;
        Self::encode_output(cx, output)
    }

    fn run_or_schedule<'a>(
        self,
        cx: &mut JsScope<'a>,
        callback: Option<JsLocal<'a, Callable>>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(callback) = callback else {
            return Ok(self.run_sync(cx)?.value);
        };
        self.schedule(cx, callback);
        Ok(JsLocal::UNDEFINED)
    }

    fn schedule<'a>(self, cx: &mut JsScope<'a>, callback: JsLocal<'a, Callable>) {
        let callback = JobCallback::new(cx.global(), callback.to_js());
        Job::<JobState<Self>>::schedule(&cx.js_thread(), JobState::Pending(self), callback);
    }
}

pub(super) struct JobResult<'a> {
    pub(super) value: JsLocal<'a>,
    /// The private key of `generateKeyPair()`.
    pub(super) second_value: Option<JsLocal<'a>>,
}

impl<'a, T> From<JsLocal<'a, T>> for JobResult<'a> {
    fn from(value: JsLocal<'a, T>) -> Self {
        Self {
            value: value.as_value(),
            second_value: None,
        }
    }
}

enum JobState<T: CryptoJob> {
    Pending(T),
    Running,
    Done(T::Output),
}

impl<T: CryptoJob> JobContext for JobState<T> {
    type OffThread = Self;
    type Js = JobCallback;

    fn run(this: &mut Self, done: Completion<Self>) -> Option<Completion<Self>> {
        // Leftover errors would be reported by the next job on this thread.
        let _clear = ClearErrorOnReturn::new();
        if let Self::Pending(job) = core::mem::replace(this, Self::Running) {
            *this = Self::Done(job.run(&|| done.ticket().script_allowed()));
        }
        Some(done)
    }

    fn then(this: Self, callback: JobCallback, cx: &JsThread<'_>) -> JsResult<()> {
        let Self::Done(output) = this else {
            unreachable!("the event loop releases a cancelled job instead of completing it");
        };
        JsScope::of(cx.global(), |scope| {
            let scope = callback.enter_realm(scope);
            match T::encode_output(scope, output) {
                Ok(result) => callback.call_with_result(cx, T::ERR_ON_SUCCESS, &result),
                Err(error) => callback.call(cx, &[error.into_value(scope)?.to_js()]),
            }
            Ok(())
        })
    }
}

pub(super) struct JobCallback {
    function: Strong,
    /// The caller's global object, which may not be the thread's default one.
    realm: Strong,
}

impl JobCallback {
    pub(super) fn new(global: &JSGlobalObject, function: JSValue) -> Self {
        Self {
            function: Strong::create(function.with_async_context_if_needed(global), global),
            realm: Strong::create(global.to_js_value(), global),
        }
    }

    pub(super) fn enter_realm<'s, 'a>(&self, cx: &'s mut JsScope<'a>) -> &'s mut JsScope<'a> {
        let realm = JsLocal::new(&cx.heap, self.realm.get()).downcast::<JSObject>();
        (realm.and_then(|it| cx.in_realm_of(it))).expect("a global object is a realm")
    }

    pub(super) fn call(&self, cx: &JsThread<'_>, arguments: &[JSValue]) {
        cx.vm().event_loop().run_callback(
            bun_event_loop::ContextId::NONE,
            self.function.get(),
            cx.global(),
            JSValue::UNDEFINED,
            arguments,
        );
    }

    fn call_with_result(&self, cx: &JsThread<'_>, err: JSValue, result: &JobResult<'_>) {
        match result.second_value {
            None => self.call(cx, &[err, result.value.to_js()]),
            Some(second) => self.call(cx, &[err, result.value.to_js(), second.to_js()]),
        }
    }
}
