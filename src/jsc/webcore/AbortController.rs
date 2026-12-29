//! https://dom.spec.whatwg.org/#interface-abortcontroller

use super::abort_signal::{AbortSignal, AbortSignalRef, Outcome, for_native_caller};
use crate::bindgen::{JsHeap, JsLocal, JsPayload as _, JsScope, JsStructure, JsWrapper};
use crate::generated_bindgen::event_target::js_AbortController as js;
use crate::{CommonAbortReason, Stopped, WeakDomContext};

pub struct AbortController {
    /// For the signal, which is made when it is first needed.
    context: WeakDomContext,
}

impl AbortController {
    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
    ) -> JsWrapper<'a, Self> {
        let context = WeakDomContext::current(heap);
        structure.create(heap, Self { context })
    }

    pub(crate) fn create_for_stream<'a>(heap: &JsHeap<'a>) -> JsWrapper<'a, Self> {
        let context = WeakDomContext::current(heap);
        Self { context }.into_js(heap)
    }

    pub(crate) fn get_signal<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> JsWrapper<'a, AbortSignalRef> {
        js::signal(this, heap).unwrap_or_else(|| {
            let signal = AbortSignal::in_context(self.context.clone()).object_in(this.realm(heap));
            js::set_signal(this, heap, signal);
            signal
        })
    }

    pub(crate) fn abort<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        reason: JsLocal<'a>,
    ) -> Result<(), Stopped> {
        Ok(self.signal_abort(this, cx, reason)?)
    }

    pub(crate) fn abort_for_stream<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        reason: JsLocal<'a>,
    ) -> Result<(), Stopped> {
        for_native_caller(self.signal_abort(this, cx, reason))
    }

    fn signal_abort<'a>(
        &self,
        this: JsWrapper<'a, Self>,
        cx: &mut JsScope<'a>,
        reason: JsLocal<'a>,
    ) -> Outcome {
        let signal = self.get_signal(this, &cx.heap).payload_guard();
        if reason.is_undefined() {
            signal.abort_for(cx, CommonAbortReason::UserAbort)
        } else {
            signal.abort_with(cx, reason)
        }
    }
}
