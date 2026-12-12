use crate::bindgen::{JsHeap, JsLocal, JsScope, Maybe};
use crate::{JSGlobalObject, JSString, JsResult};

bun_opaque::opaque_handle! {
    /// `JSC::ErrorInstance`.
    pub struct ErrorInstance;
}

/// `JSC::ErrorType`.
#[repr(u8)]
#[derive(Clone, Copy)]
pub enum ErrorType {
    Error,
    EvalError,
    RangeError,
    ReferenceError,
    SyntaxError,
    TypeError,
    URIError,
}

pub struct ErrorParts<'a> {
    pub kind: ErrorType,
    pub message: Option<JsLocal<'a, JSString>>,
    pub line: u32,
    pub column: u32,
    pub source_url: Option<JsLocal<'a, JSString>>,
    pub stack: Option<JsLocal<'a, JSString>>,
}

unsafe extern "C" {
    safe fn JSC__ErrorInstance__materialize(
        error: JsLocal<'_, ErrorInstance>,
        global: &JSGlobalObject,
    );
    safe fn JSC__ErrorInstance__createFromParts<'a>(
        heap: &JsHeap<'a>,
        kind: ErrorType,
        message: Maybe<'a, JSString>,
        line: u32,
        column: u32,
        source_url: Maybe<'a, JSString>,
        stack: Maybe<'a, JSString>,
    ) -> JsLocal<'a, ErrorInstance>;
}

impl<'a> JsLocal<'a, ErrorInstance> {
    /// Computes `stack`, `line`, `column` and `sourceURL`, which calls `Error.prepareStackTrace`.
    pub fn materialize(self, cx: &mut JsScope<'a>) -> JsResult<()> {
        let global = cx.global();
        crate::call_check_slow(global, || JSC__ErrorInstance__materialize(self, global))
    }
}

impl<'a> JsHeap<'a> {
    /// It captures no stack.
    pub fn create_error_from_parts(&self, parts: &ErrorParts<'a>) -> JsLocal<'a, ErrorInstance> {
        JSC__ErrorInstance__createFromParts(
            self,
            parts.kind,
            parts.message.into(),
            parts.line,
            parts.column,
            parts.source_url.into(),
            parts.stack.into(),
        )
    }
}
