//! Jobs that run synchronously, or on the work pool with a callback.

#![forbid(unsafe_code)]

use bun_boringssl_sys::ClearErrorOnReturn;
use bun_jsc::bindgen::{Callable, JsLocal, JsScope, Result};
use bun_jsc::{Completion, JSObject, JSValue, Job, JobContext, JsResult, JsThread, Strong};

pub(super) trait CryptoJob: Send + Sized + 'static {
    type Output: Send;
    /// The first argument of the callback if there is no error.
    const NO_ERROR: JSValue = JSValue::NULL;

    /// On any thread. A search for primes gives up once `should_continue` returns `false`.
    fn run(self, should_continue: &dyn Fn() -> bool) -> Self::Output;

    fn output_into_js<'a>(
        output: Self::Output,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, CallbackArgs<'a>>;

    fn run_sync<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, CallbackArgs<'a>> {
        let thread = cx.js_thread();
        let _clear = ClearErrorOnReturn::new();
        let output = self.run(&|| thread.vm().script_allowed());
        cx.heap.check_termination()?;
        Self::output_into_js(output, cx)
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
        schedule(cx, Box::new(JobState::Pending(self)), callback);
    }
}

/// The callback's arguments after `err`.
pub(super) struct CallbackArgs<'a> {
    pub value: JsLocal<'a>,
    pub extra: Option<JsLocal<'a>>,
}

impl<'a, T> From<JsLocal<'a, T>> for CallbackArgs<'a> {
    fn from(value: JsLocal<'a, T>) -> Self {
        Self {
            value: value.as_value(),
            extra: None,
        }
    }
}

enum JobState<T: CryptoJob> {
    Pending(T),
    Running,
    Done(T::Output),
}

/// Type-erased, so that all jobs share one instantiation of `Job`.
trait DynJob: Send {
    fn run(&mut self, should_continue: &dyn Fn() -> bool);
    fn no_error(&self) -> JSValue;
    fn into_js<'a>(self: Box<Self>, cx: &mut JsScope<'a>) -> Option<Result<'a, CallbackArgs<'a>>>;
}

impl<T: CryptoJob> DynJob for JobState<T> {
    fn run(&mut self, should_continue: &dyn Fn() -> bool) {
        if let Self::Pending(job) = core::mem::replace(self, Self::Running) {
            *self = Self::Done(job.run(should_continue));
        }
    }

    fn no_error(&self) -> JSValue {
        T::NO_ERROR
    }

    fn into_js<'a>(self: Box<Self>, cx: &mut JsScope<'a>) -> Option<Result<'a, CallbackArgs<'a>>> {
        match *self {
            Self::Done(output) => Some(T::output_into_js(output, cx)),
            Self::Pending(_) | Self::Running => None,
        }
    }
}

struct BoxedJob(Box<dyn DynJob>);

#[derive(bun_jsc::JsAffine)]
struct CryptoJobJs {
    callback: Strong,
    /// The caller's global object, which may not be the thread's default one.
    realm: Strong,
}

fn schedule<'a>(cx: &mut JsScope<'a>, job: Box<dyn DynJob>, callback: JsLocal<'a, Callable>) {
    let global = cx.global();
    let callback = callback.to_js().with_async_context_if_needed(global);
    let js = CryptoJobJs {
        callback: Strong::create(callback, global),
        realm: Strong::create(global.to_js_value(), global),
    };
    Job::<BoxedJob>::schedule(&cx.js_thread(), BoxedJob(job), js);
}

impl JobContext for BoxedJob {
    type OffThread = Self;
    type Js = CryptoJobJs;

    fn run(this: &mut Self, done: Completion<Self>) -> Option<Completion<Self>> {
        // Leftover errors would be reported by the next job on this thread.
        let _clear = ClearErrorOnReturn::new();
        this.0.run(&|| done.ticket().script_allowed());
        Some(done)
    }

    fn then(this: Self, js: CryptoJobJs, thread: &JsThread<'_>) -> JsResult<()> {
        JsScope::of(thread.global(), |cx| {
            let realm = JsLocal::new(&cx.heap, js.realm.get()).downcast::<JSObject>();
            let cx = (realm.and_then(|it| cx.in_realm_of(it))).expect("a global object is a realm");
            let (no_error, unused) = (this.0.no_error(), JSValue::UNDEFINED);
            let (arguments, count) = match this.0.into_js(cx) {
                // It was cancelled before it ran.
                None => return Ok(()),
                Some(Ok(CallbackArgs { value, extra })) => match extra {
                    None => ([no_error, value.to_js(), unused], 2),
                    Some(extra) => ([no_error, value.to_js(), extra.to_js()], 3),
                },
                Some(Err(error)) => ([error.into_value(cx)?.to_js(), unused, unused], 1),
            };
            thread.vm().event_loop().run_callback(
                bun_event_loop::ContextId::NONE,
                js.callback.get(),
                thread.global(),
                JSValue::UNDEFINED,
                &arguments[..count],
            );
            Ok(())
        })
    }
}
