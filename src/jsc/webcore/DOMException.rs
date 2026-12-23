//! https://webidl.spec.whatwg.org/#idl-DOMException

use core::fmt::Arguments;

use bun_core::EncodedSlice;

use crate::bindgen::{
    Error, JsHeap, JsLocal, JsNewTarget, JsPayload as _, JsScope, JsWrapper, Result,
};
use crate::generated_bindgen::dom_exception::js_DOMException as js;
use crate::js_object::Enumerable;
use crate::{BuiltinName, DOMExceptionCode, JSObject, JSString};

pub struct DOMException {
    legacy_code: u8,
}

type Text<'a> = JsLocal<'a, JSString>;

/// The name, the message and the legacy code, in the order of [`DOMExceptionCode`].
#[rustfmt::skip]
const DESCRIPTIONS: [(&str, &str, u8); DOMExceptionCode::NotAllowedError as usize + 1] = [
    ("IndexSizeError", "The index is not in the allowed range.", 1),
    ("HierarchyRequestError", "The operation would yield an incorrect node tree.", 3),
    ("WrongDocumentError", "The object is in the wrong document.", 4),
    ("InvalidCharacterError", "The string contains invalid characters.", 5),
    ("NoModificationAllowedError", "The object can not be modified.", 7),
    ("NotFoundError", "The object can not be found here.", 8),
    ("NotSupportedError", "The operation is not supported.", 9),
    ("InUseAttributeError", "The attribute is in use.", 10),
    ("InvalidStateError", "The object is in an invalid state.", 11),
    ("SyntaxError", "The string did not match the expected pattern.", 12),
    ("InvalidModificationError", " The object can not be modified in this way.", 13),
    ("NamespaceError", "The operation is not allowed by Namespaces in XML.", 14),
    ("InvalidAccessError", "The object does not support the operation or argument.", 15),
    ("TypeMismatchError", "The type of an object was incompatible with the expected type of the parameter associated to the object.", 17),
    ("SecurityError", "The operation is insecure.", 18),
    ("NetworkError", " A network error occurred.", 19),
    ("AbortError", "The operation was aborted.", 20),
    ("URLMismatchError", "The given URL does not match another URL.", 21),
    ("QuotaExceededError", "The quota has been exceeded.", 22),
    ("TimeoutError", "The operation timed out.", 23),
    ("InvalidNodeTypeError", "The supplied node is incorrect or has an incorrect ancestor for this operation.", 24),
    ("DataCloneError", "The object can not be cloned.", 25),
    ("EncodingError", "The encoding operation (either encoded or decoding) failed.", 0),
    ("NotReadableError", "The I/O read operation failed.", 0),
    ("UnknownError", "The operation failed for an unknown transient reason (e.g. out of memory).", 0),
    ("ConstraintError", "A mutation operation in a transaction failed because a constraint was not satisfied.", 0),
    ("DataError", "Provided data is inadequate.", 0),
    ("TransactionInactiveError", "A request was placed against a transaction which is currently not active, or which is finished.", 0),
    ("ReadOnlyError", "The mutating operation was attempted in a \"readonly\" transaction.", 0),
    ("VersionError", "An attempt was made to open a database using a lower version than the existing version.", 0),
    ("OperationError", "The operation failed for an operation-specific reason.", 0),
    ("NotAllowedError", "The request is not allowed by the user agent or the platform in the current context, possibly because the user denied permission.", 0),
];

impl DOMException {
    fn named<'a>(heap: &JsHeap<'a>, name: Text<'a>) -> Self {
        let has_name = |it: &&(&str, &str, u8)| name.eq_ascii(heap, it.0.as_bytes());
        Self {
            legacy_code: DESCRIPTIONS.iter().find(has_name).map_or(0, |it| it.2),
        }
    }

    fn describe<'a>(
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        message: Text<'a>,
        name: Text<'a>,
    ) -> JsWrapper<'a, Self> {
        js::set_message(this, heap, message);
        js::set_name(this, heap, name);
        this
    }

    /// `new DOMException(message, name)`. Neither is a rope.
    pub(crate) fn create<'a>(
        heap: &JsHeap<'a>,
        message: Text<'a>,
        name: Text<'a>,
    ) -> JsWrapper<'a, Self> {
        let this = Self::named(heap, name).into_js(heap);
        Self::describe(this, heap, message, name)
    }

    /// One that native code throws, which has a `stack`. An empty `message` is the usual one.
    pub(crate) fn create_with_code<'a>(
        heap: &JsHeap<'a>,
        code: u8,
        message: Text<'a>,
    ) -> JsWrapper<'a, Self> {
        let described = DESCRIPTIONS.get(usize::from(code)).copied();
        let (name, usual_message, legacy_code) = described.unwrap_or_default();
        let message = if message.is_empty() {
            heap.create_latin1_string(usual_message.as_bytes())
        } else {
            message
        };
        let name = heap.create_latin1_string(name.as_bytes());
        let this = Self { legacy_code }.into_js(heap);
        Self::describe(this, heap, message, name);
        this.as_value().add_error_info(heap);
        this
    }

    pub(crate) fn message<'a>(this: JsWrapper<'a, Self>, heap: &JsHeap<'a>) -> Text<'a> {
        js::message(this, heap).unwrap_or_else(|| heap.empty_string())
    }

    pub(crate) fn name<'a>(this: JsWrapper<'a, Self>, heap: &JsHeap<'a>) -> Text<'a> {
        js::name(this, heap).unwrap_or_else(|| heap.empty_string())
    }

    pub(crate) fn constructor<'a>(
        cx: &mut JsScope<'a>,
        new_target: JsNewTarget<'a, Self>,
        message: Option<Text<'a>>,
        options: JsLocal<'a>,
    ) -> Result<'a, JsWrapper<'a, Self>> {
        let object = options.downcast::<JSObject>();
        let name = match object {
            Some(options) => options.get(cx, BuiltinName::name)?,
            None => options,
        };
        let name = if name.is_undefined() {
            cx.heap.create_latin1_string(b"Error")
        } else {
            name.to_string(cx)?
        };
        let cause = match object {
            Some(options) => options.get_if_exists(cx, BuiltinName::cause)?,
            None => None,
        };
        let structure = new_target.structure(cx)?;
        let heap = &cx.heap;
        let this = structure.create(heap, Self::named(heap, name));
        let message = message.unwrap_or_else(|| heap.empty_string());
        Self::describe(this, heap, message, name);
        if let Some(cause) = cause {
            (this.as_value()).define(heap, BuiltinName::cause, cause, Enumerable::No);
        }
        Ok(this)
    }

    pub(crate) fn get_code(&self) -> u16 {
        self.legacy_code.into()
    }
}

impl<'a> JsHeap<'a> {
    /// `undefined` while the script is being terminated. An empty message is the usual one.
    #[cold]
    pub fn create_dom_exception(&self, code: DOMExceptionCode, args: Arguments<'_>) -> JsLocal<'a> {
        if self.has_pending_termination() {
            return JsLocal::UNDEFINED;
        }
        let text = std::fmt::format(args);
        let message = self.try_create_string(EncodedSlice::utf8(text.as_bytes()));
        let message = message.unwrap_or_else(|_| self.empty_string());
        let exception = DOMException::create_with_code(self, code as u8, message);
        exception.as_value().as_value()
    }

    /// As [`error`](Self::error), a `DOMException`.
    #[cold]
    pub fn dom_exception(&self, code: DOMExceptionCode, args: Arguments<'_>) -> Error<'a> {
        Error::from_value(self.create_dom_exception(code, args))
    }
}

impl<'a> JsScope<'a> {
    #[cold]
    pub(crate) fn dom_exception_with_cause(
        &mut self,
        code: DOMExceptionCode,
        args: Arguments<'_>,
        cause: Error<'a>,
    ) -> Error<'a> {
        let cause = match cause.into_value(self) {
            Ok(cause) => cause,
            Err(termination) => return termination.into(),
        };
        let exception = self.heap.create_dom_exception(code, args);
        if let Some(exception) = exception.downcast::<JSObject>() {
            exception.define(&self.heap, BuiltinName::cause, cause, Enumerable::No);
        }
        Error::from_value(exception)
    }
}
