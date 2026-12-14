//! https://html.spec.whatwg.org/multipage/web-messaging.html#message-channels

use super::message_pipe::End;
use super::message_port::MessagePort;
use crate::WeakDomContext;
use crate::bindgen::{JsHeap, JsStructure, JsWrapper};
use crate::generated_bindgen::message_port::js_MessageChannel as js;

pub struct MessageChannel;

impl MessageChannel {
    pub(crate) fn constructor<'a>(
        heap: &JsHeap<'a>,
        structure: JsStructure<'a, Self>,
    ) -> JsWrapper<'a, Self> {
        let (this, context) = (structure.create(heap, Self), WeakDomContext::current(heap));
        let [first, second] = End::pair();
        js::set_port1(this, heap, MessagePort::create(heap, &context, first));
        js::set_port2(this, heap, MessagePort::create(heap, &context, second));
        this
    }
}
