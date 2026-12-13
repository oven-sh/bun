//! What is computed at once, or on the work pool for a callback.

#![forbid(unsafe_code)]

use bun_boringssl_sys::ClearErrorOnReturn;
use bun_jsc::bindgen::{Callable, JsLocal, JsScope, Result};
use bun_jsc::{Completion, JSObject, JSValue, Job, JobContext, JsResult, JsThread, Strong};

pub(super) trait CryptoJob: Send + Sized + 'static {
    type Outcome: Send;
    /// The first argument of the callback if there is no error.
    const NO_ERROR: JSValue = JSValue::NULL;

    /// On any thread. A search for primes gives up once `should_continue` returns `false`.
    fn run(self, should_continue: &dyn Fn() -> bool) -> Self::Outcome;

    fn outcome_into_js<'a>(
        outcome: Self::Outcome,
        cx: &mut JsScope<'a>,
    ) -> Result<'a, CallbackArgs<'a>>;

    fn run_sync<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, CallbackArgs<'a>> {
        let thread = cx.js_thread();
        let _clear = ClearErrorOnReturn::enter();
        let outcome = self.run(&|| thread.vm().script_allowed());
        cx.heap.check_termination()?;
        Self::outcome_into_js(outcome, cx)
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
        schedule(cx, Box::new(JobState::Waiting(self)), callback);
    }
}

/// What follows the error.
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
    Waiting(T),
    Running,
    Done(T::Outcome),
}

/// An object, so that all the jobs share one instantiation of `Job`.
trait AnyJob: Send {
    fn run(&mut self, should_continue: &dyn Fn() -> bool);
    fn no_error(&self) -> JSValue;
    fn into_js<'a>(self: Box<Self>, cx: &mut JsScope<'a>) -> Option<Result<'a, CallbackArgs<'a>>>;
}

impl<T: CryptoJob> AnyJob for JobState<T> {
    fn run(&mut self, should_continue: &dyn Fn() -> bool) {
        if let Self::Waiting(job) = core::mem::replace(self, Self::Running) {
            *self = Self::Done(job.run(should_continue));
        }
    }

    fn no_error(&self) -> JSValue {
        T::NO_ERROR
    }

    fn into_js<'a>(self: Box<Self>, cx: &mut JsScope<'a>) -> Option<Result<'a, CallbackArgs<'a>>> {
        match *self {
            Self::Done(outcome) => Some(T::outcome_into_js(outcome, cx)),
            Self::Waiting(_) | Self::Running => None,
        }
    }
}

struct ErasedJob(Box<dyn AnyJob>);

#[derive(bun_jsc::JsAffine)]
struct CryptoJobJs {
    callback: Strong,
    /// That of the caller, which need not be the first of the thread.
    realm: Strong,
}

fn schedule<'a>(cx: &mut JsScope<'a>, state: Box<dyn AnyJob>, callback: JsLocal<'a, Callable>) {
    let global = cx.global();
    let callback = callback.to_js().with_async_context_if_needed(global);
    let js = CryptoJobJs {
        callback: Strong::create(callback, global),
        realm: Strong::create(global.to_js_value(), global),
    };
    Job::<ErasedJob>::schedule(&cx.js_thread(), ErasedJob(state), js);
}

impl JobContext for ErasedJob {
    type OffThread = Self;
    type Js = CryptoJobJs;

    fn run(this: &mut Self, done: Completion<Self>) -> Option<Completion<Self>> {
        // The next job on this thread reports what it finds in the queue.
        let _clear = ClearErrorOnReturn::enter();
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
