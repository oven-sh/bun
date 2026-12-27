//! The promise of a method, and the work that it waits for.

use bun_alloc::AllocError;
use bun_webcrypto::{
    self as webcrypto, Cause, Cipher, Derivation, Digest, ErrorKind, Hash, Secret, Signing,
    Verification,
};

use super::Import;
use super::convert::array_buffer;
use crate::bindgen::{self, JsLocal, JsScope};
use crate::job::{Completion, Job, JobContext, JsThread};
use crate::js_array_buffer::UnexposedBuffer;
use crate::js_object::Enumerable;
use crate::webcore::WeakDomContext;
use crate::{
    BuiltinName, DOMExceptionCode, ErrorCode, JSObject, JSPromise, JSValue, JsError, JsResult,
    js_promise,
};

pub(super) enum Failure<'a> {
    Js(bindgen::Error<'a>),
    Crypto(webcrypto::Error),
}

pub(super) type Fallible<'a, T> = Result<T, Failure<'a>>;

impl<'a> From<bindgen::Error<'a>> for Failure<'a> {
    fn from(error: bindgen::Error<'a>) -> Self {
        Self::Js(error)
    }
}

impl From<JsError> for Failure<'_> {
    fn from(error: JsError) -> Self {
        Self::Js(error.into())
    }
}

impl From<webcrypto::Error> for Failure<'_> {
    fn from(error: webcrypto::Error) -> Self {
        Self::Crypto(error)
    }
}

/// `catch {}`, which leaves a termination to unwind.
pub(super) fn discard(cx: &mut JsScope<'_>, error: JsError) -> JsResult<()> {
    match error {
        JsError::OutOfMemory => Ok(()),
        JsError::Thrown if cx.global().clear_exception_except_termination() => Ok(()),
        JsError::Thrown | JsError::Terminated => Err(error),
    }
}

/// If it has no message, it gets the usual one of a `DOMException`.
#[cold]
pub(super) fn error_to_js<'a>(
    cx: &mut JsScope<'a>,
    error: &webcrypto::Error,
) -> JsResult<JsLocal<'a>> {
    let message = format_args!("{}", error.message);
    let code = match error.kind {
        ErrorKind::Data => DOMExceptionCode::DataError,
        ErrorKind::InvalidAccess => DOMExceptionCode::InvalidAccessError,
        ErrorKind::NotSupported => DOMExceptionCode::NotSupportedError,
        ErrorKind::Operation => DOMExceptionCode::OperationError,
        ErrorKind::Syntax => DOMExceptionCode::SyntaxError,
        ErrorKind::Type => {
            let error = cx.global().create_type_error_instance(message);
            return Ok(JsLocal::new(&cx.heap, error));
        }
    };
    let cause = match error.cause {
        None => None,
        Some(Cause::ContextTooLong) => {
            let message = format_args!("context string must be at most 255 bytes");
            let cause = ErrorCode::ERR_OUT_OF_RANGE.fmt(cx.global(), message);
            Some(JsLocal::new(&cx.heap, cause))
        }
        Some(Cause::BoringSsl(code)) => Some(match cx.create_crypto_error(code) {
            Ok(cause) => cause,
            Err(error) => discard(cx, error).map(|()| JsLocal::UNDEFINED)?,
        }),
    };
    let exception = cx.heap.create_dom_exception(code, message);
    if let (Some(exception), Some(cause)) = (exception.downcast::<JSObject>(), cause) {
        exception.define(&cx.heap, BuiltinName::cause, cause, Enumerable::Yes);
    }
    Ok(exception)
}

fn usual_message(kind: ErrorKind) -> &'static str {
    match kind {
        ErrorKind::Data => "Data provided to an operation does not meet requirements",
        ErrorKind::InvalidAccess => "The requested operation is not valid for the provided key",
        ErrorKind::NotSupported => "The algorithm is not supported",
        ErrorKind::Operation => "The operation failed for an operation-specific reason",
        ErrorKind::Syntax => "A required parameter was missing or out-of-range",
        ErrorKind::Type => "Type error",
    }
}

pub(super) enum Outcome<'a> {
    /// The promise is settled when the method returns.
    Now(JsLocal<'a>),
    /// A task of the event loop settles it: with the output, or with the key that is imported from that.
    Later(Work, Option<Import>),
}

/// A buffer that is `None` could not be had, which is reported when any failure of the cipher is.
pub(super) enum Work {
    Digest(Hash, Vec<u8>),
    Cipher(Cipher, Option<UnexposedBuffer>),
    /// Its buffer never becomes an `ArrayBuffer`.
    CipherOfKey(Cipher, Option<Secret>),
    Sign(Signing),
    Verify(Verification),
    Derive(Derivation),
    Done(webcrypto::Result<Output>),
}

pub(super) enum Output {
    Boolean(bool),
    Digest(Digest),
    Bytes(Secret),
    /// And how much of it.
    Buffer(UnexposedBuffer, usize),
}

impl Work {
    fn run(self) -> webcrypto::Result<Output> {
        match self {
            Self::Digest(hash, message) => hash.digest(&message).map(Output::Digest),
            Self::Cipher(cipher, Some(mut it)) => {
                cipher.run(it.bytes()).map(|len| Output::Buffer(it, len))
            }
            Self::CipherOfKey(cipher, Some(mut it)) => cipher
                .run(&mut it)
                .map(|len| Output::Bytes(it.truncated(len))),
            Self::Cipher(_, None) | Self::CipherOfKey(_, None) => Err(ErrorKind::Operation.into()),
            Self::Sign(signing) => signing.run().map(Output::Bytes),
            Self::Verify(verification) => verification.run().map(Output::Boolean),
            Self::Derive(derivation) => derivation.run().map(Output::Bytes),
            Self::Done(output) => output,
        }
    }

    fn into_js<'a>(
        self,
        cx: &mut JsScope<'a>,
        import: Option<&Import>,
    ) -> Fallible<'a, JsLocal<'a>> {
        // The pool hands back what it has not run when the VM stops.
        let Self::Done(output) = self else {
            return Err(Failure::Crypto(ErrorKind::Operation.into()));
        };
        Ok(match (output?, import) {
            (Output::Bytes(bytes), Some(import)) => import.finish(cx, &bytes)?,
            (Output::Bytes(bytes), None) => array_buffer(&cx.heap, &bytes)?,
            (Output::Digest(digest), _) => array_buffer(&cx.heap, &digest)?,
            (Output::Boolean(it), _) => JsLocal::boolean(it),
            (Output::Buffer(buffer, len), _) => {
                let buffer = buffer.try_into_js(&cx.heap, len);
                buffer
                    .ok_or_else(|| bindgen::Error::from(AllocError))?
                    .as_value()
            }
        })
    }
}

struct Pending {
    promise: js_promise::Strong,
    caller: WeakDomContext,
    import: Option<Import>,
}

impl JobContext for Pending {
    type OffThread = Work;
    type Js = Self;
    /// `settle` asks whether the caller is still there, and does not run in its context.
    const OUTLIVES_SCRIPT: bool = true;

    fn run(work: &mut Work, done: Completion<Self>) -> Option<Completion<Self>> {
        let taken = core::mem::replace(work, Work::Done(Ok(Output::Boolean(false))));
        *work = Work::Done(taken.run());
        Some(done)
    }

    fn then(work: Work, this: Self, thread: &JsThread<'_>) -> JsResult<()> {
        JsScope::of(thread.global(), |cx| {
            let promise = JsLocal::new(&cx.heap, this.promise.value()).downcast();
            let Some(cx) = promise.and_then(|it| cx.in_realm_of(it)) else {
                return Ok(());
            };
            // The import of a JWK can call getters, and `bun test --isolate` may be done with the realm.
            if WeakDomContext::of_realm(&cx.heap).is_js_execution_forbidden() {
                return Ok(());
            }
            match work.into_js(cx, this.import.as_ref()) {
                // With no promise to reject, what the conversion of a JWK throws is uncaught.
                Err(Failure::Js(error)) if this.import.is_some() && this.caller.is_stopped() => {
                    Err(error.into_js_error(cx.global()))
                }
                result => settle(cx, this.promise.value(), &this.caller, result),
            }
        })
    }
}

/// The promise of a script that has been stopped stays pending.
fn settle<'a>(
    cx: &mut JsScope<'a>,
    promise: JSValue,
    caller: &WeakDomContext,
    result: Fallible<'a, JsLocal<'a>>,
) -> JsResult<()> {
    let is_awaited = || !caller.is_stopped() && !caller.is_js_execution_forbidden();
    let Some(promise) = promise.as_promise().filter(|_| is_awaited()) else {
        return ignore(cx, result).map(drop);
    };
    let reason = match result {
        Ok(value) => return promise.resolve_for_running_script(cx.global(), value.to_js()),
        Err(Failure::Js(error)) => {
            let error = error.into_js_error(cx.global());
            let thrown = cx.global().take_error(error);
            if thrown.is_termination_exception() {
                return Err(error);
            }
            thrown
        }
        Err(Failure::Crypto(mut error)) => {
            if error.message.is_empty() {
                error.message = usual_message(error.kind).into();
            }
            error_to_js(cx, &error)?.to_js()
        }
    };
    // Making a `cause` calls the setters that errors inherit.
    if !is_awaited() {
        return Ok(());
    }
    promise.reject_for_running_script(cx.global(), reason)
}

/// `None` for any failure but a termination.
pub(super) fn ignore<'a, T>(cx: &mut JsScope<'a>, result: Fallible<'a, T>) -> JsResult<Option<T>> {
    match result {
        Ok(value) => Ok(Some(value)),
        Err(Failure::Crypto(_)) => Ok(None),
        Err(Failure::Js(error)) => {
            let error = error.into_js_error(cx.global());
            discard(cx, error).map(|()| None)
        }
    }
}

pub(super) fn promise<'a>(
    cx: &mut JsScope<'a>,
    start: impl FnOnce(&mut JsScope<'a>) -> Fallible<'a, Outcome<'a>>,
) -> JsResult<JSValue> {
    // `start` runs getters, and a Thread that waits in one has to come back to the same context.
    crate::js_threads::runner::will_use_event_loop();
    let caller = WeakDomContext::current(&cx.heap);
    let value = JSPromise::create(cx.global()).to_js();
    match start(cx) {
        Ok(Outcome::Now(result)) => settle(cx, value, &caller, Ok(result))?,
        Err(failure) => settle(cx, value, &caller, Err(failure))?,
        Ok(Outcome::Later(work, import)) => {
            let mut promise = js_promise::Strong::empty();
            promise.set(cx.global(), value);
            let pending = Pending {
                promise,
                caller,
                import,
            };
            match work {
                Work::Done(_) => Job::<Pending>::run_inline(&cx.js_thread(), work, pending),
                _ => Job::<Pending>::schedule(&cx.js_thread(), work, pending),
            }
        }
    }
    Ok(value)
}
