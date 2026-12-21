//! One request and its response. "RequestContext" and "HTTPServerWritable" are the models.

use core::cell::Cell;
use core::ffi::c_void;
use std::borrow::Cow;
use std::rc::Rc;

use bun_core::{StringView, strings};
use bun_http::Method;
use bun_http_types::MimeType::{self as mime, MimeType};
use bun_ptr::BackRef;
use bun_uws::{AnyResponse, ResponseCell, StoredResponse, WriteResult};
use bun_uws_sys::Request;
use bun_uws_sys::web_socket::WebSocketUpgradeContext;

use super::calls::{Call, Lent, fields_in};
use super::server::{Handler, Server};
use super::{DONE, Event, Id, Outcome, STATE, emit, file, upload};
use crate::server::request_context::is_qdtext;
use crate::server::write_status;
use crate::webcore::request::{is_canonical_host, is_canonical_target};

/// With this much of the body unread, the socket pauses.
const MAX_UNREAD: usize = 1 << 20;
/// A whole body of this size goes to JavaScript unasked.
const SHORT_BODY: usize = 4096;

/// How much of the body the program waits for. The same as in "inflow.js".
#[derive(Clone, Copy, PartialEq, Eq, strum::FromRepr)]
enum Demand {
    NotYet,
    Chunk,
    All,
    Never,
    /// All of it has come, and the next request waits until the program has taken it.
    Pause,
}

/// The part of a body that waits for the socket.
#[derive(Default)]
pub(super) enum Rest {
    #[default]
    Nothing,
    /// JavaScript keeps the body, which has this many bytes.
    Lent(usize),
    Owned(Vec<u8>),
    File(Box<file::Sending>),
    Stream,
}

pub(super) struct Exchange {
    pub(super) id: Id,
    pub(super) server: Rc<Server>,
    /// Empty once it is over.
    pub(super) response: ResponseCell,
    pub(super) upgrade: Cell<Option<BackRef<WebSocketUpgradeContext>>>,
    awaits_body: Cell<bool>,
    demand: Cell<Demand>,
    is_paused: Cell<bool>,
    /// The file for the next answer.
    pub(super) opened: Cell<Option<bun_sys::File>>,
    pub(super) rest: Cell<Rest>,
    /// The status and the fields of a stream, which go out with its first chunk.
    head: Cell<Option<(u16, Vec<u8>)>>,
    chunks: Cell<Vec<u8>>,
}

/// A request is pending until the last callback about it has returned.
impl Drop for Exchange {
    fn drop(&mut self) {
        self.server.exchanges.update(|count| count - 1);
    }
}

impl Exchange {
    pub(super) fn new(server: Rc<Server>, response: AnyResponse) -> Rc<Self> {
        server.exchanges.update(|count| count + 1);
        let this = Rc::new(Self {
            id: Id::next(),
            server,
            // SAFETY: "finish" clears it when the response ends, is upgraded or loses its connection.
            response: ResponseCell::new(unsafe { StoredResponse::new(response) }),
            upgrade: Cell::new(None),
            awaits_body: Cell::new(false),
            demand: Cell::new(Demand::NotYet),
            is_paused: Cell::new(false),
            opened: Cell::new(None),
            rest: Cell::default(),
            head: Cell::new(None),
            chunks: Cell::default(),
        });
        STATE.exchanges.add(this.id, &this);
        response.on_aborted(on_aborted, this.id.as_pointer());
        this
    }

    /// Lets go of the response.
    pub(super) fn finish(&self) {
        let Some(response) = self.response.get() else {
            return;
        };
        self.response.clear();
        STATE.exchanges.remove(self.id);
        if self.is_paused.take() {
            response.resume();
        }
        if self.awaits_body.take() {
            response.clear_on_data();
            STATE.uploads.remove(self.id);
        }
        response.clear_aborted();
        if !matches!(self.rest.take(), Rest::Nothing) {
            response.clear_on_writable();
        }
    }

    pub(super) fn is_over(&self) -> bool {
        self.response.get().is_none()
    }

    /// What the functions that can end it return: whether it is over, or -1 while the body is lent.
    pub(super) fn outcome(&self) -> f64 {
        let rest = self.rest.take();
        let is_lent = matches!(rest, Rest::Lent(_));
        self.rest.set(rest);
        if is_lent { -1.0 } else { self.is_over().into() }
    }

    fn pause_or_resume(&self) {
        let pauses = match self.demand.get() {
            Demand::NotYet => self.awaits_body.get() && upload::size_of(self.id) >= MAX_UNREAD,
            demand => demand == Demand::Pause,
        };
        match (self.response.get(), self.is_paused.replace(pauses), pauses) {
            (Some(response), false, true) => response.pause(),
            (Some(response), true, false) => response.resume(),
            _ => {}
        }
    }

    pub(super) fn wait_for_socket(&self, rest: Rest) {
        if let Some(response) = self.response.get() {
            self.rest.set(rest);
            response.on_writable(on_writable, self.id.as_pointer());
        }
    }

    /// Sends a whole body, of which the socket has taken the first "offset" bytes.
    fn send_from(&self, body: Cow<'_, [u8]>, offset: u64) {
        let Some(response) = self.response.get() else {
            return;
        };
        let unsent = body.get(offset as usize..).unwrap_or_default();
        if response.try_end(unsent, body.len(), response.should_close_connection()) {
            return self.finish();
        }
        self.wait_for_socket(match body {
            Cow::Borrowed(body) => Rest::Lent(body.len()),
            Cow::Owned(body) => Rest::Owned(body),
        });
    }

    fn after_head(&self, write: impl FnOnce(AnyResponse)) {
        let Some(response) = self.response.get() else {
            return;
        };
        response.corked(|| {
            if let Some((status, lines)) = self.head.take() {
                write_status(response, status);
                fields_in(&lines).for_each(|(name, value)| response.write_header(name, value));
            }
            if !self.is_over() {
                write(response);
            }
        });
    }

    /// Returns whether the stream has to wait for the socket.
    fn send_chunk(&self, chunk: &[u8]) -> bool {
        let mut is_blocked = false;
        self.after_head(|response| match chunk {
            [] => response.commit_head(),
            _ => is_blocked = matches!(response.write(chunk), WriteResult::Backpressure(_)),
        });
        is_blocked
    }
}

fn url_of(server: &Server, request: &Request, response: AnyResponse, url: &mut Vec<u8>) {
    let target = crate::webcore::Request::request_target_path(request.url());
    let host = request.header(b"host").filter(|host| !host.is_empty());
    let mut usual_host = server.usual_host.borrow_mut();
    let mut is_usual = host == Some(&usual_host);
    let host = host.filter(|host| {
        target.starts_with(b"/")
            && (is_usual || crate::webcore::Request::is_valid_host_header(host))
    });
    let Some(host) = host else {
        return url.extend_from_slice(&target);
    };
    let (scheme, default_port) = if matches!(response, AnyResponse::SSL(_)) {
        ("https://", 443)
    } else {
        ("http://", 80)
    };
    for part in [scheme.as_bytes(), host, &target] {
        url.extend_from_slice(part);
    }
    if !is_usual && is_canonical_host(host, default_port) {
        host.clone_into(&mut usual_host);
        is_usual = true;
    }
    if !is_usual || !is_canonical_target(&target) {
        let href = bun_url::href_from_string(&StringView::from_bytes(url));
        if !href.is_empty() {
            href.to_utf8().slice().clone_into(url);
        }
    }
}

pub(super) fn dispatch(
    server: Rc<Server>,
    handler: Handler,
    method: Option<Method>,
    request: &Request,
    response: AnyResponse,
    upgrade: Option<&WebSocketUpgradeContext>,
) {
    let may_have_body = method.is_none_or(Method::has_request_body);
    if may_have_body && !response.accept_request_body() {
        return;
    }
    response.send_corked();
    if response.is_closed() {
        return;
    }
    response.send_when_complete();
    request.set_yield(false);
    let exchange = Exchange::new(server, response);
    exchange.upgrade.set(upgrade.map(BackRef::new));
    if exchange.server.warns_of_timeout {
        response.on_timeout(
            |id: *mut c_void, _| _ = emit(Event::Timeout, Id::of_pointer(id), &[]),
            exchange.id.as_pointer(),
        );
    }
    let length = request.content_length().unwrap_or(0);
    let has_body = may_have_body && (length > 0 || request.has_transfer_encoding());
    if has_body {
        exchange.awaits_body.set(true);
        response.on_data(on_data, exchange.id.as_pointer());
    }

    let mut text = Vec::with_capacity(1024);
    url_of(&exchange.server, request, response, &mut text);
    let end_of_url = text.len();
    for field in request.parsed().fields() {
        text.extend_from_slice(field.name);
        text.push(b'\n');
        text.extend_from_slice(field.value);
        text.push(b'\n');
    }
    let end_of_lines = text.len();
    for index in 0..handler.parameters {
        text.extend_from_slice(request.parameter(index));
        text.push(b'/');
    }
    let (head, parameters) = text.split_at(end_of_lines);
    let (url, lines) = head.split_at(end_of_url);
    let details = [
        Lent::number(handler.key),
        Lent::latin1(method.unwrap_or(Method::GET).as_str().as_bytes()),
        Lent::utf8(url),
        Lent::latin1(lines),
        Lent::utf8(parameters),
        Lent::number(has_body),
        Lent::number(upgrade.is_some()),
        match url.ends_with(request.url()) {
            true => Lent::number(false),
            false => Lent::utf8(request.url()),
        },
    ];
    if !emit(Event::Request, exchange.id, &details) {
        break_off(&exchange);
    }
}

fn on_data(id: *mut c_void, _: AnyResponse, chunk: &[u8], is_last: bool) {
    let id = Id::of_pointer(id);
    let Some(exchange) = STATE
        .exchanges
        .get(id)
        .filter(|_| is_last || !chunk.is_empty())
    else {
        return;
    };
    exchange.awaits_body.set(!is_last);
    let is_all = is_last && upload::size_of(id) == 0;
    let is_passed_on = match exchange.demand.get() {
        Demand::NotYet => is_all && chunk.len() <= SHORT_BODY,
        Demand::Chunk => {
            exchange.demand.set(Demand::NotYet);
            true
        }
        Demand::All => is_all,
        Demand::Never | Demand::Pause => return,
    };
    if is_passed_on {
        emit(
            Event::Data,
            id,
            &[Lent::plain_bytes(chunk), Lent::number(is_last)],
        );
        return;
    }
    upload::append(id, chunk);
    if is_last {
        emit(Event::Data, id, &[Lent::number(0), Lent::number(true)]);
    }
    exchange.pause_or_resume();
}

fn on_aborted(id: *mut c_void, response: AnyResponse) {
    let Some(exchange) = STATE.exchanges.get(Id::of_pointer(id)) else {
        return;
    };
    // The body of a CONNECT ends with its connection.
    if exchange.awaits_body.get() && response.is_connect_request() && response.is_closed() {
        on_data(id, response, b"", true);
    }
    if !exchange.is_over() {
        let is_too_large = response.state().is_request_body_too_large();
        exchange.finish();
        emit(Event::Aborted, exchange.id, &[Lent::number(is_too_large)]);
    }
}

fn on_writable(id: *mut c_void, offset: u64, _: AnyResponse) -> bool {
    let Some(exchange) = STATE.exchanges.get(Id::of_pointer(id)) else {
        return true;
    };
    match exchange.rest.take() {
        Rest::Nothing => {}
        Rest::Owned(body) => exchange.send_from(body.into(), offset),
        Rest::File(sending) => sending.send(&exchange),
        rest @ (Rest::Lent(_) | Rest::Stream) => {
            exchange.rest.set(rest);
            emit(Event::Writable, exchange.id, &[Lent::number(offset as f64)]);
        }
    }
    if exchange.is_over() {
        emit(Event::Ended, exchange.id, &[]);
    }
    true
}

/// How an answer goes on after its fields. The same as in "answers.js".
#[derive(Clone, Copy, PartialEq, Eq, strum::FromRepr)]
enum Framing {
    Bytes,
    File,
    Stream,
    /// The others have no body. This one has its length.
    LengthOfBytes,
    HeadOfStream,
    HeadOfUnknown,
    Head,
    LastHead,
}

/// What Bun derives fields from. A text is missing if JavaScript passes a number for it.
struct Description<'a> {
    /// The value among the fields, which have it if this is a text.
    given_type: Lent<'a>,
    type_of_body: Lent<'a>,
    was_text: bool,
    file_name: Lent<'a>,
}

impl Description<'_> {
    fn each_field(&self, bytes: &[u8], is_file: bool, add: &mut dyn FnMut(&[u8], &[u8])) {
        let has_type = self.given_type.is_text();
        if has_type && !self.file_name.is_text() {
            return;
        }
        let known = if has_type {
            self.given_type
        } else {
            self.type_of_body
        }
        .to_latin1();
        let content_type = match has_type || !known.is_empty() {
            true => MimeType::init(&known),
            false => mime::sniff(bytes).unwrap_or(if self.was_text {
                mime::TEXT
            } else {
                mime::OTHER
            }),
        };
        let says_something =
            is_file || !bytes.is_empty() || content_type.value != mime::OTHER.value;
        if !has_type && says_something && !strings::contains_any(&content_type.value, b"\r\n\0") {
            add(b"content-type", &content_type.value);
        }
        if self.file_name.is_text() && content_type.category.autoset_filename() {
            let path = self.file_name.to_utf8();
            let name = bun_paths::basename(&path);
            let name = &name[..name.len().min(1024 - 32)];
            if !name.is_empty() && name.iter().copied().all(is_qdtext) {
                let value = format!("inline; filename=\"{}\"", bstr::BStr::new(name));
                add(b"content-disposition", value.as_bytes());
            }
        }
    }
}

pub(super) fn answer(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let response = exchange.response.get()?;
    let (framing, status) = (
        Framing::from_repr(call.count() as usize)?,
        call.number() as u16,
    );
    let (first_lines, last_lines, bytes) = (call.latin1(), call.latin1(), call.utf8());
    let description = Description {
        given_type: call.any(),
        type_of_body: call.any(),
        was_text: call.flag(),
        file_name: call.any(),
    };
    let opened = exchange.opened.take();
    let is_file = opened.is_some();
    let each_field = |bytes: &[u8], add: &mut dyn FnMut(&[u8], &[u8])| {
        fields_in(&first_lines).for_each(|(name, value)| add(name, value));
        description.each_field(bytes, is_file, add);
    };
    exchange.upgrade.set(None);

    if framing == Framing::Stream {
        let mut lines = Vec::new();
        each_field(b"", &mut |name, value| {
            lines.extend([name, b"\n", value, b"\n"].concat())
        });
        exchange.head.set(Some((status, lines)));
        exchange.wait_for_socket(Rest::Stream);
        return DONE;
    }
    response.corked(|| {
        write_status(response, status);
        each_field(&bytes, &mut |name, value| {
            response.write_header(name, value)
        });
        for (name, value) in fields_in(&last_lines) {
            match name {
                b"content-length" => {
                    response.write_header_int(name, bun_core::parse_decimal(value).unwrap_or(0))
                }
                _ => response.write_header(name, value),
            }
        }
        match framing {
            Framing::Bytes => exchange.send_from(bytes, 0),
            Framing::File => {}
            _ => end_head(&exchange, framing, bytes.len()),
        }
    });
    if framing == Framing::File {
        let (offset, length) = (call.count(), call.number());
        file::start(
            &exchange,
            opened?,
            offset,
            length.is_finite().then_some(length as u64),
            call.count(),
        );
    }
    Some(exchange.outcome())
}

fn end_head(exchange: &Exchange, framing: Framing, length: usize) {
    let Some(response) = exchange.response.get() else {
        return;
    };
    let closes = framing == Framing::LastHead || response.should_close_connection();
    exchange.finish();
    if framing == Framing::LengthOfBytes {
        response.write_header_int(b"content-length", length as u64);
    } else if framing == Framing::HeadOfUnknown
        && !closes
        && !response.state().wrote_connection_header()
    {
        response.write_header(b"Connection", b"keep-alive");
    }
    match framing {
        Framing::HeadOfStream => response.end_head_of_stream(closes),
        _ => response.end_without_body(closes),
    }
    response.close_if_done_and_marked();
}

/// Takes the body again, and the offset that the event has had.
pub(super) fn go_on(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let body = call.latin1();
    match exchange.rest.take() {
        Rest::Lent(length) if length == body.len() => exchange.send_from(body, call.count()),
        _ => break_off(&exchange),
    }
    Some(exchange.outcome())
}

/// Takes the body again, which JavaScript then need not keep.
pub(super) fn keep(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    exchange.rest.set(Rest::Owned(call.latin1().into_owned()));
    DONE
}

/// A count of bytes, which is inverted if the stream has to wait for the socket.
fn progress(count: usize, is_blocked: bool) -> f64 {
    if is_blocked {
        -1.0 - count as f64
    } else {
        count as f64
    }
}

pub(super) fn write(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let (given, chunk_size) = (call.any(), call.count() as usize);
    let (chunk, mut chunks) = (given.to_utf8(), exchange.chunks.take());
    // Bun counts the characters of 8-bit text.
    let count = if given.narrow().is_empty() {
        chunk.len()
    } else {
        given.narrow().len()
    };
    if chunks.is_empty() && chunk.len() >= chunk_size {
        return Some(progress(count, exchange.send_chunk(&chunk)));
    }
    chunks.extend_from_slice(&chunk);
    if chunks.len() >= chunk_size {
        return Some(progress(count, exchange.send_chunk(&chunks)));
    }
    exchange.chunks.set(chunks);
    exchange.response.get()?.reset_timeout();
    Some(progress(count, false))
}

pub(super) fn flush(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let chunks = exchange.chunks.take();
    Some(progress(chunks.len(), exchange.send_chunk(&chunks)))
}

pub(super) fn end(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let chunks = exchange.chunks.take();
    exchange.after_head(|response| {
        if chunks.is_empty() {
            exchange.finish();
            response.end(b"", false);
        } else {
            exchange.send_from(chunks.into(), 0);
        }
    });
    Some(exchange.outcome())
}

/// The client must not take what it has got for the whole response.
pub(super) fn break_off(exchange: &Exchange) {
    if let Some(response) = exchange.response.get() {
        exchange.finish();
        response.force_close();
    }
}

pub(super) fn close(call: &mut Call<'_>) -> Outcome {
    break_off(&*STATE.exchanges.named_by(call)?);
    DONE
}

/// The program only waits for a chunk once it has taken the upload.
pub(super) fn demand(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    exchange
        .demand
        .set(Demand::from_repr(call.count() as usize)?);
    exchange.pause_or_resume();
    DONE
}

pub(super) fn timeout(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let (response, seconds) = (exchange.response.get()?, call.number() as u8);
    response.timeout(seconds);
    if seconds == 0 {
        response.clear_timeout();
    }
    DONE
}

/// Gives the address and the port of the client.
pub(super) fn address(call: &mut Call<'_>) -> Outcome {
    let exchange = STATE.exchanges.named_by(call)?;
    let address = exchange.response.get()?.get_remote_socket_info()?;
    call.give(Lent::latin1(address.ip()));
    call.give(Lent::number(address.port));
    DONE
}
