//! The connections behind ServerWebSocket. A peer has the number of the exchange that it has come from.

use core::cell::Cell;
use core::ptr::NonNull;
use std::rc::Rc;

use bun_uws::{AnyResponse, AnyWebSocket};
use bun_uws_sys::web_socket::{Event as SocketEvent, UserData, WebSocketHandler};
use bun_uws_sys::{Opcode, SendStatus};
use bun_websocket::frame::MAX_CONTROL_PAYLOAD;

use super::calls::{Call, Lent, NO_ROOM, fields_in};
use super::server::{Server, give_address};
use super::{DONE, Event, Id, Outcome, STATE, emit, offer};

pub(super) struct Peer {
    server: Rc<Server>,
    /// None before it has opened.
    socket: Cell<Option<NonNull<AnyWebSocket>>>,
}

fn forget(id: Id) {
    if let Some(peer) = STATE.peers.remove(id) {
        peer.server.connections.update(|count| count - 1);
    }
}

/// The socket of the peer that the next argument names.
fn socket_of<'a>(call: &mut Call<'a>) -> Option<&'a AnyWebSocket> {
    let socket = STATE.peers.named_by(call)?.socket.get()?;
    // SAFETY: a peer leaves the table when it closes, and the loop frees a closed socket only at the end of its outermost tick.
    Some(unsafe { socket.as_ref() })
}

/// If a shorter one does not fit in memory, nothing else would either. As in `StaticFrames.h`.
const LONG_MESSAGE: usize = 128 << 10;

pub(super) struct PeerHandler;

impl WebSocketHandler for PeerHandler {
    fn on_event(data: UserData<'_, Self>, socket: &AnyWebSocket, event: SocketEvent<'_>) {
        let id = Id::of_pointer(data.into_ptr());
        let corked = |event, details: &[Lent<'_>]| socket.cork(|| emit(event, id, details));
        match event {
            SocketEvent::Open => {
                if let Some(peer) = STATE.peers.get(id) {
                    peer.socket.set(Some(NonNull::from(socket)));
                }
                corked(Event::Open, &[])
            }
            SocketEvent::Message(bytes, _)
                if bytes.len() > bun_jsc::event_loop::Bun__StaticTier__mostLength() =>
            {
                return socket.close();
            }
            SocketEvent::Message(bytes, opcode) => {
                let message = match opcode {
                    Opcode::Text => Lent::utf8(bytes),
                    _ => Lent::bytes(bytes),
                };
                let is_long = bytes.len() > LONG_MESSAGE;
                if socket.cork(|| offer(Event::Message, id, &[message], is_long)) == NO_ROOM {
                    socket.fail_out_of_memory();
                }
                return;
            }
            SocketEvent::Drain => corked(Event::Writable, &[]),
            SocketEvent::Ping(bytes) => emit(Event::Ping, id, &[Lent::bytes(bytes)]),
            SocketEvent::Pong(bytes) => emit(Event::Pong, id, &[Lent::bytes(bytes)]),
            SocketEvent::Close(code, reason) => {
                forget(id);
                emit(Event::Close, id, &[Lent::number(code), Lent::utf8(reason)])
            }
        };
    }
}

pub(super) fn can_upgrade(call: &mut Call<'_>) -> Outcome {
    Some(
        STATE
            .exchanges
            .named_by(call)?
            .response
            .get()?
            .can_upgrade()
            .into(),
    )
}

/// Returns whether it has worked. The exchange is over either way, unless the result is NaN.
pub(super) fn upgrade(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let response = exchange.response.get().filter(|it| it.can_upgrade())?;
    let context = exchange.upgrade.take()?;
    let (lines, key, protocol, extensions) = (call.latin1(), call.utf8(), call.utf8(), call.utf8());
    let (id, mut is_upgraded) = (exchange.id, false);
    response.corked(|| {
        response.write_status(b"101 Switching Protocols");
        fields_in(&lines).for_each(|(name, value)| response.write_header(name, value));
        if exchange.is_over() {
            return;
        }
        exchange.finish();
        response.clear_timeout();
        let server = Rc::clone(&exchange.server);
        server.connections.update(|count| count + 1);
        STATE.peers.add(
            id,
            &Rc::new(Peer {
                server,
                socket: Cell::new(None),
            }),
        );
        // SAFETY: the context is one of the app, which the peer keeps, and has PeerHandler. Nothing uses the response afterwards.
        is_upgraded = unsafe {
            match response {
                AnyResponse::TCP(it) => {
                    it.upgrade(id.as_pointer(), &key, &protocol, &extensions, &context)
                }
                AnyResponse::SSL(it) => {
                    it.upgrade(id.as_pointer(), &key, &protocol, &extensions, &context)
                }
                AnyResponse::H2(_) | AnyResponse::H3(_) => false,
            }
        };
        if !is_upgraded {
            forget(id);
        }
    });
    Some(is_upgraded.into())
}

fn result_of(status: SendStatus, length: usize) -> f64 {
    match status {
        SendStatus::Backpressure => -1.0,
        SendStatus::Success => length as f64,
        SendStatus::Dropped => 0.0,
    }
}

fn opcode_of(message: Lent<'_>) -> Opcode {
    if message.is_text() {
        Opcode::Text
    } else {
        Opcode::Binary
    }
}

/// The last argument is the opcode of a ping or a pong.
pub(super) fn send(call: &mut Call<'_>) -> Outcome {
    let (socket, message, compresses) = (socket_of(call)?, call.any(), call.flag());
    let opcode = match call.count() {
        9 => Opcode::Ping,
        10 => Opcode::Pong,
        _ => opcode_of(message),
    };
    let bytes = message.to_utf8();
    Some(result_of(
        socket.send(&bytes, opcode, compresses),
        bytes.len(),
    ))
}

/// The second argument is the peer that does not get the message, or 0.
pub(super) fn publish(call: &mut Call<'_>) -> Outcome {
    let (server, sender) = (STATE.servers.named_by(call)?, socket_of(call));
    let (topic, message, compresses) = (call.utf8(), call.any(), call.flag());
    let (bytes, opcode) = (message.to_utf8(), opcode_of(message));
    STATE.has_published.set(true);
    let status = match sender {
        Some(sender) => sender.publish(&topic, &bytes, opcode, compresses),
        None => server
            .web_sockets()
            .publish(&topic, &bytes, opcode, compresses),
    };
    Some(result_of(status, bytes.len()))
}

pub(super) fn subscribers(call: &mut Call<'_>) -> Outcome {
    let server = STATE.servers.named_by(call)?;
    Some(server.web_sockets().num_subscribers(&call.utf8()).into())
}

pub(super) fn end(call: &mut Call<'_>) -> Outcome {
    let (socket, code, reason) = (socket_of(call)?, call.number() as i32, call.utf8());
    // The code takes two bytes.
    socket.end(
        code,
        bun_core::strings::truncate_to_char_boundary(&reason, MAX_CONTROL_PAYLOAD - 2),
    );
    DONE
}

pub(super) fn close(call: &mut Call<'_>) -> Outcome {
    socket_of(call)?.close();
    DONE
}

pub(super) fn cork(call: &mut Call<'_>) -> Outcome {
    socket_of(call)?.cork(|| emit(Event::Corked, Id(0), &[]));
    DONE
}

pub(super) fn pause(call: &mut Call<'_>) -> Outcome {
    let socket = socket_of(call)?;
    match call.flag() {
        true => socket.pause(),
        false => socket.resume(),
    }
    DONE
}

pub(super) fn is_paused(call: &mut Call<'_>) -> Outcome {
    Some(socket_of(call)?.is_paused().into())
}

pub(super) fn buffered(call: &mut Call<'_>) -> Outcome {
    Some(socket_of(call)?.get_buffered_amount() as f64)
}

pub(super) fn address(call: &mut Call<'_>) -> Outcome {
    let socket = socket_of(call)?;
    give_address(call, socket.get_remote_address(&mut [0; 64])?)
}

pub(super) fn subscribe(call: &mut Call<'_>) -> Outcome {
    Some(socket_of(call)?.subscribe(&call.utf8()).into())
}

pub(super) fn unsubscribe(call: &mut Call<'_>) -> Outcome {
    Some(socket_of(call)?.unsubscribe(&call.utf8()).into())
}

pub(super) fn is_subscribed(call: &mut Call<'_>) -> Outcome {
    Some(socket_of(call)?.is_subscribed(&call.utf8()).into())
}

pub(super) fn subscriptions(call: &mut Call<'_>) -> Outcome {
    socket_of(call)?.subscriptions(|topics| topics.for_each(|topic| call.give(Lent::utf8(topic))));
    DONE
}
