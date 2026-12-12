//! What is computed at once, or on the work pool for a callback.

#![forbid(unsafe_code)]

use bun_boringssl_sys::ClearErrorOnReturn;
use bun_jsc::bindgen::{Callable, JsLocal, JsScope, Result};
use bun_jsc::{Completion, JSObject, JSValue, Job, JobContext, JsResult, JsThread, Strong};

pub(super) trait Task: Send + Sized + 'static {
    type Outcome: Send;
    /// The first argument of the callback if there is no error.
    const NO_ERROR: JSValue = JSValue::NULL;

    /// On any thread. What may not end gives up once `go_on` returns `false`.
    fn run(self, go_on: &dyn Fn() -> bool) -> Self::Outcome;

    fn to_js<'a>(outcome: Self::Outcome, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>>;

    fn run_now<'a>(self, cx: &mut JsScope<'a>) -> Result<'a, Answer<'a>> {
        let (thread, _clear) = (cx.js_thread(), ClearErrorOnReturn::enter());
        let outcome = self.run(&|| thread.vm().script_allowed());
        cx.heap.check_termination()?;
        Self::to_js(outcome, cx)
    }

    fn run_or_schedule<'a>(
        self,
        cx: &mut JsScope<'a>,
        callback: Option<JsLocal<'a, Callable>>,
    ) -> Result<'a, JsLocal<'a>> {
        let Some(callback) = callback else {
            return Ok(self.run_now(cx)?.0);
        };
        self.schedule(cx, callback);
        Ok(JsLocal::UNDEFINED)
    }

    fn schedule<'a>(self, cx: &mut JsScope<'a>, callback: JsLocal<'a, Callable>) {
        schedule(cx, Box::new(State::Waiting(self)), callback);
    }
}

pub(super) struct Answer<'a>(pub JsLocal<'a>, pub Option<JsLocal<'a>>);

impl<'a, T> From<JsLocal<'a, T>> for Answer<'a> {
    fn from(value: JsLocal<'a, T>) -> Self {
        Self(value.as_value(), None)
    }
}

enum State<T: Task> {
    Waiting(T),
    Running,
    Done(T::Outcome),
}

trait AnyState: Send {
    fn run(&mut self, go_on: &dyn Fn() -> bool);
    fn no_error(&self) -> JSValue;
    fn to_js<'a>(self: Box<Self>, cx: &mut JsScope<'a>) -> Option<Result<'a, Answer<'a>>>;
}

impl<T: Task> AnyState for State<T> {
    fn run(&mut self, go_on: &dyn Fn() -> bool) {
        if let Self::Waiting(task) = core::mem::replace(self, Self::Running) {
            *self = Self::Done(task.run(go_on));
        }
    }

    fn no_error(&self) -> JSValue {
        T::NO_ERROR
    }

    fn to_js<'a>(self: Box<Self>, cx: &mut JsScope<'a>) -> Option<Result<'a, Answer<'a>>> {
        match *self {
            Self::Done(outcome) => Some(T::to_js(outcome, cx)),
            Self::Waiting(_) | Self::Running => None,
        }
    }
}

struct Scheduled(Box<dyn AnyState>);

#[derive(bun_jsc::JsAffine)]
struct Caller {
    callback: Strong,
    realm: Strong,
}

fn schedule<'a>(cx: &mut JsScope<'a>, state: Box<dyn AnyState>, callback: JsLocal<'a, Callable>) {
    let global = cx.global();
    let callback = callback.to_js().with_async_context_if_needed(global);
    let caller = Caller {
        callback: Strong::create(callback, global),
        realm: Strong::create(global.to_js_value(), global),
    };
    Job::<Scheduled>::schedule(&cx.js_thread(), Scheduled(state), caller);
}

impl JobContext for Scheduled {
    type OffThread = Self;
    type Js = Caller;

    fn run(this: &mut Self, done: Completion<Self>) -> Option<Completion<Self>> {
        let _clear = ClearErrorOnReturn::enter();
        this.0.run(&|| done.ticket().script_allowed());
        Some(done)
    }

    fn then(this: Self, caller: Caller, thread: &JsThread<'_>) -> JsResult<()> {
        JsScope::of(thread.global(), |cx| {
            let realm = JsLocal::new(&cx.heap, caller.realm.get()).downcast::<JSObject>();
            let Some(cx) = realm.and_then(|it| cx.in_realm_of(it)) else {
                return Ok(());
            };
            let (no_error, unused) = (this.0.no_error(), JSValue::UNDEFINED);
            let (arguments, count) = match this.0.to_js(cx) {
                None => return Ok(()),
                Some(Ok(Answer(value, None))) => ([no_error, value.to_js(), unused], 2),
                Some(Ok(Answer(value, Some(other)))) => {
                    ([no_error, value.to_js(), other.to_js()], 3)
                }
                Some(Err(error)) => ([error.into_value(cx)?.to_js(), unused, unused], 1),
            };
            thread.vm().event_loop().run_callback(
                bun_event_loop::ContextId::NONE,
                caller.callback.get(),
                thread.global(),
                JSValue::UNDEFINED,
                &arguments[..count],
            );
            Ok(())
        })
    }
}
