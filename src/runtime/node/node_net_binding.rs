use bun_jsc::bindgen::{JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsResult};

use crate::generated_bindgen::socket_body::SocketHandle;
use crate::socket::{Listener, NewSocket, PreviousSocket, SocketFlags};

pub(crate) fn new_detached_socket(cx: &mut JsScope<'_>, is_ssl: bool) -> JSValue {
    fn make<const SSL: bool>(global: &JSGlobalObject) -> JSValue {
        let socket = NewSocket::<SSL>::new(None);
        // node:net and node:tls check the server's identity in JS (`checkServerIdentity`).
        socket
            .flags
            .set(SocketFlags::DEFERS_SERVER_IDENTITY | SocketFlags::BELONGS_TO_NODE_NET);
        // Weak while idle: `_handle` owns it, and `this_value_for_connect` pins each attempt.
        socket.to_js(global, false)
    }

    if !is_ssl {
        make::<false>(cx.global())
    } else {
        make::<true>(cx.global())
    }
}

pub(crate) fn do_connect<'a>(
    cx: &mut JsScope<'a>,
    socket: SocketHandle<'a>,
    options: JsLocal<'a>,
) -> JsResult<JSValue> {
    let previous = match socket {
        SocketHandle::Tcp(socket) => PreviousSocket::Tcp(socket),
        // The raw half of an `upgradeTLS` pair has no socket of its own to replace.
        SocketHandle::Tls(s) if s.flags.get().contains(SocketFlags::BYPASS_TLS) => {
            PreviousSocket::None
        }
        SocketHandle::Tls(socket) => PreviousSocket::Tls(socket),
        SocketHandle::Ignored(_) => PreviousSocket::None,
    };
    Listener::connect_inner(
        &cx.js_thread(),
        previous,
        options.to_js(),
        crate::socket::HandlersOwner::NodeNet,
    )
}
