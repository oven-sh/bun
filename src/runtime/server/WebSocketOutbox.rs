//! WebSocket messages of other threads, which only the thread of their server can write.
//!
//! That thread flushes them in a task, and before anything it does itself that could overtake them.

use std::collections::VecDeque;

use bun_jsc::virtual_machine::VirtualMachine;
use bun_jsc::{JSGlobalObject, JSValue, JsError, JsResult, js_threads};
use bun_ptr::BackRef;
use bun_threading::Guarded;
use bun_uws_sys::Opcode;
use bun_uws_sys::web_socket::{Burst, WebSockets};

use super::{AnyServer, NewServer, ServerWebSocket};
use crate::generated_bindgen::server::{js_HTTPSServer, js_HTTPServer};
use crate::jsc_hooks::runtime_state_of;

const MAX_SENT_BYTES: usize = 64 << 20;
/// Less, because one flush can buffer this much for every subscriber.
const MAX_PUBLISHED_BYTES: usize = 16 << 20;

/// `Bytes` are borrowed from the caller until the message is queued.
pub(super) struct Message<Bytes> {
    /// The receiver or, with a `topic`, the publisher. It is rooted until it has called `stop_taking_messages`.
    pub(super) socket: Option<BackRef<ServerWebSocket>>,
    pub(super) topic: Option<Bytes>,
    pub(super) payload: Bytes,
    pub(super) opcode: Opcode,
    pub(super) compress: bool,
}

type Queued = Message<Vec<u8>>;

impl Queued {
    fn cost(&self) -> usize {
        size_of::<Self>() + self.topic.as_ref().map_or(0, Vec::len) + self.payload.len()
    }

    fn write(&self, app: &WebSockets, burst: &mut Burst<'_>) {
        let socket = self.socket.as_deref();
        match (&self.topic, socket) {
            (Some(topic), _) => {
                burst.will_publish(topic, self.payload.len());
                match socket.and_then(ServerWebSocket::excluded_publisher) {
                    Some(ws) => ws.publish(topic, &self.payload, self.opcode, self.compress),
                    None => app.publish(topic, &self.payload, self.opcode, self.compress),
                };
            }
            (None, Some(socket)) => {
                socket.write_queued(burst, &self.payload, self.opcode, self.compress)
            }
            (None, None) => unreachable!(),
        }
    }
}

#[derive(Default)]
pub(super) struct Queue {
    messages: VecDeque<Queued>,
    sent_bytes: usize,
    published_bytes: usize,
    has_task: bool,
    is_closed: bool,
}

impl Queue {
    fn bytes_and_limit(&mut self, message: &Queued) -> (&mut usize, usize) {
        match message.topic {
            Some(_) => (&mut self.published_bytes, MAX_PUBLISHED_BYTES),
            None => (&mut self.sent_bytes, MAX_SENT_BYTES),
        }
    }

    fn pop(&mut self) -> Option<Queued> {
        let message = self.messages.pop_front()?;
        *self.bytes_and_limit(&message).0 -= message.cost();
        if self.messages.is_empty() {
            self.messages.shrink_to(64);
        }
        Some(message)
    }
}

/// Never locked across a write, JavaScript or an allocation in its heap.
pub(super) type Outbox = Guarded<Queue>;

/// On any thread. It lives as long as `wrapper`.
fn server_of(wrapper: JSValue) -> AnyServer {
    // SAFETY: a thread other than the owner only uses `outbox`, which is set before there is a wrapper.
    unsafe {
        match js_HTTPServer::from_js_of_any_thread(&wrapper) {
            Some(server) => AnyServer::from(&raw const *server),
            None => {
                let server = js_HTTPSServer::from_js_of_any_thread(&wrapper).expect("a server");
                AnyServer::from(&raw const *server)
            }
        }
    }
}

fn try_copy(bytes: &[u8]) -> JsResult<Vec<u8>> {
    let mut copy = Vec::new();
    (copy.try_reserve_exact(bytes.len())).map_err(|_| JsError::OutOfMemory)?;
    copy.extend_from_slice(bytes);
    Ok(copy)
}

/// Returns the length of the payload, or 0 if it is not queued. Never -1, which promises a `drain` event.
#[cold]
pub(super) fn enqueue(
    global: &JSGlobalObject,
    server: JSValue,
    message: &Message<&[u8]>,
) -> JsResult<JSValue> {
    let _alive = bun_jsc::EnsureStillAlive(server);
    let len = message.payload.len();
    let mut message = Queued {
        socket: message.socket,
        topic: message.topic.map(try_copy).transpose()?,
        payload: try_copy(message.payload)?,
        opcode: message.opcode,
        compress: message.compress,
    };

    let native = server_of(server);
    let mut queue = native.outbox().lock();
    // Under the lock, so that either this sees the socket closing or its last flush sees the message.
    message.socket = message.socket.filter(|socket| socket.takes_messages());
    let has_receiver =
        message.topic.is_some() || message.socket.is_some_and(|socket| !socket.is_full());
    if queue.is_closed || !has_receiver {
        return Ok(JSValue::js_number(0.0));
    }
    let (bytes, limit) = queue.bytes_and_limit(&message);
    if *bytes >= limit {
        drop(queue);
        return Err(js_threads::throw_concurrent_access_error(
            global,
            "Too many WebSocket messages are waiting for the server's thread. It sends them from its event loop, so it must not be blocked or busy",
        ));
    }
    *bytes += message.cost();
    queue.messages.push_back(message);
    let had_task = core::mem::replace(&mut queue.has_task, true);
    drop(queue);

    if !had_task {
        js_threads::post_to_owner(global, server, |_, server| {
            let server = server_of(server);
            server.outbox().lock().has_task = false;
            server.flush_outbox();
            Ok(())
        });
    }
    Ok(JSValue::js_number(len as f64))
}

/// On the thread of `server`.
pub(super) fn flush(server: JSValue) {
    server_of(server).flush_outbox();
}

/// `flush` of exactly what was queued before `mark_closing`. A later publish no longer excludes its
/// publisher, so it has to wait until that has left its topics.
pub(super) fn flush_for_closing(server: JSValue, mark_closing: impl FnOnce()) {
    let server = server_of(server);
    let queue = server.outbox().lock();
    mark_closing();
    let count = queue.messages.len();
    drop(queue);
    server.write_from_outbox(count);
}

/// The servers of a VM whose outbox is open. The function keeps their code out of an executable that has none.
pub(crate) type OpenOutboxes = bun_jsc::JsCell<Vec<(AnyServer, fn(&AnyServer))>>;

pub(crate) fn flush_before_exit(vm: &VirtualMachine) {
    for (server, flush) in runtime_state_of(vm).open_outboxes.get().clone() {
        flush(&server);
    }
}

impl<const SSL: bool> NewServer<SSL> {
    pub(crate) fn open_outbox(&self) {
        self.outbox.get_or_init(Box::default);
        (runtime_state_of(self.vm()).open_outboxes)
            .with_mut(|open| open.push((AnyServer::from(self), AnyServer::flush_outbox)));
    }

    #[inline(never)]
    pub(super) fn flush_outbox(&self) {
        if let Some(outbox) = self.outbox.get() {
            // Only those that are there now, or a busy sender could keep this thread here.
            let count = outbox.lock().messages.len();
            self.write_from_outbox(count);
        }
    }

    pub(super) fn write_from_outbox(&self, count: usize) {
        let (Some(outbox), Some(app)) = (self.outbox.get(), self.app()) else {
            return;
        };
        if count == 0 {
            return;
        }
        let mut burst = Burst::new(app.web_sockets());
        for _ in 0..count {
            let Some(message) = outbox.lock().pop() else {
                break;
            };
            message.write(app.web_sockets(), &mut burst);
        }
    }

    pub(super) fn close_outbox(&self) {
        let Some(outbox) = self.outbox.get() else {
            return;
        };
        if core::mem::replace(&mut outbox.lock().is_closed, true) {
            return;
        }
        (runtime_state_of(self.vm()).open_outboxes)
            .with_mut(|open| open.retain(|(server, _)| !core::ptr::addr_eq(server.ptr, self)));
        self.flush_outbox();
    }
}
