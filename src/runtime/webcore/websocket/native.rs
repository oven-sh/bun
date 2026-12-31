//! A socket that native code has to itself. It has no JS object and fires no events.

use core::cell::Cell;
use std::rc::Rc;

use bun_core::String as BunString;
use bun_jsc::WeakDomContext;
use bun_jsc::bindgen::JsScope;
use bun_websocket::frame::Opcode;

use super::client::{Copy, Frame};
use super::options::Options;
use super::request::{Request, Target};
use super::{Connection, State, WebSocket, with_client};

pub(crate) struct NativeHandlers {
    pub on_open: fn(&mut JsScope<'_>),
    /// UTF-8. Other frames are dropped.
    pub on_text: fn(&mut JsScope<'_>, &[u8]),
    pub on_close: fn(&mut JsScope<'_>, u16),
}

static NOBODY: NativeHandlers = NativeHandlers {
    on_open: |_| {},
    on_text: |_, _| {},
    on_close: |_, _| {},
};

#[derive(Default)]
pub(super) struct Native {
    handlers: Cell<Option<&'static NativeHandlers>>,
    /// For the closing handshake, which nobody waits for.
    socket: Cell<Option<Rc<WebSocket>>>,
}

impl Native {
    #[inline]
    pub(super) fn handlers(&self) -> Option<&'static NativeHandlers> {
        self.handlers.get()
    }

    /// The caller has a ref.
    pub(super) fn release_socket(&self) {
        self.socket.take();
    }
}

pub(crate) struct NativeWebSocket(Rc<WebSocket>);

impl NativeWebSocket {
    /// `None` if `url` is not that of a WebSocket.
    pub(crate) fn connect(
        context: &WeakDomContext,
        url: &BunString,
        handlers: &'static NativeHandlers,
    ) -> Option<Self> {
        if context.has_stopped_active_objects() {
            return Some(Self(WebSocket::new_closed(context)));
        }
        let options = Options::default();
        let target = Target::new(url, &[], true).ok()?;
        let (request, _) = Request::new(target, options.tls, options.extensions);
        let socket = WebSocket::new_for(context, &request, options.connected);
        socket.native.handlers.set(Some(handlers));
        socket.native.socket.set(Some(Rc::clone(&socket)));
        socket.connect(request);
        Some(Self(socket))
    }

    /// It is dropped unless the socket is open.
    pub(crate) fn send_text(&self, text: &BunString) {
        if self.0.state.get() != State::Open {
            return;
        }
        let mut inline = [const { core::mem::MaybeUninit::uninit() }; _];
        with_client!(self.0, client => {
            let encoded = client.encode(Copy::from(text), Frame::whole(Opcode::Text), &mut inline);
            client.write(encoded);
        });
    }
}

/// It closes, and the handlers hear no more of it.
impl Drop for NativeWebSocket {
    fn drop(&mut self) {
        self.0.native.handlers.set(Some(&NOBODY));
        self.0.close(None, b"");
    }
}
