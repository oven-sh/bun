//! https://html.spec.whatwg.org/multipage/web-messaging.html#message-channels

use super::message_pipe::End;
use super::message_port::MessagePort;
use crate::bindgen::{JsHeap, JsStructure, JsWrapper};
use crate::generated_bindgen::message_port::js_MessageChannel as js;
use crate::virtual_machine::AsyncHooksEvent;
use crate::{JsResult, WeakDomContext};

pub struct MessageChannel;

impl MessageChannel {
    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
    ) -> JsResult<JsWrapper<'a, Self>> {
        let (this, context) = (structure.create(heap, Self), WeakDomContext::current(heap));
        let [first, second] = End::pair().map(|end| MessagePort::create(heap, &context, end));
        js::set_port1(this, heap, first);
        js::set_port2(this, heap, second);
        for port in [first, second] {
            let event = AsyncHooksEvent::MessagePortInit;
            (port.payload_guard()).notify_async_hooks(heap, event, port.to_js());
        }
        heap.check_termination()?;
        Ok(this)
    }
}
