//! The connection to a Chrome that is running already, for `CDP::Transport` (ChromeBackend.cpp).
#![forbid(unsafe_code)]

use std::rc::Rc;

use bun_core::String as BunString;
use bun_jsc::WeakDomContext;
use bun_jsc::bindgen::{JsHeap, JsScope};

use crate::generated_bindgen::chrome_socket::cpp_ChromeSocket as cpp;
use crate::webcore::websocket::{NativeHandlers, NativeWebSocket};

static TRANSPORT: NativeHandlers = NativeHandlers {
    on_open: |cx| cpp::did_open(cx),
    on_text: |cx, utf8| cpp::did_receive(cx, utf8),
    on_close: |cx, code| cpp::did_close(cx, code),
};

pub(crate) struct ChromeSocket(NativeWebSocket);

impl ChromeSocket {
    pub(crate) fn connect(heap: &JsHeap<'_>, url: &BunString) -> Option<Rc<Self>> {
        let socket = NativeWebSocket::connect(&WeakDomContext::of_realm(heap), url, &TRANSPORT)?;
        Some(Rc::new(Self(socket)))
    }

    pub(crate) fn send(&self, _: &mut JsScope<'_>, text: &BunString) {
        self.0.send_text(text);
    }
}
