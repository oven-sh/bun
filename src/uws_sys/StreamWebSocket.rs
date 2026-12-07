//! A WebSocket over one stream of a connection that carries many (RFC 8441, RFC 9220).

use core::cell::Cell;
use core::ffi::c_void;
use core::mem::MaybeUninit;
use core::ptr::NonNull;

use bun_core::strings;
use bun_ptr::BackRef;
use bun_websocket::deflate::Params;
use bun_websocket::frame::{Flags, write_unmasked_head};

use crate::Opcode;
use crate::web_socket::{
    Abort, AnyWebSocket, Event, State, TIMEOUT_REASON, Transport, WebSocketUpgradeContext,
};

/// A stream whose peer asked for a WebSocket with an Extended CONNECT.
///
/// The calls from [`Self::set_handlers`] on are for one that was told that it is a WebSocket. All of them but that one
/// may come after the stream was cancelled, until the `gone` handler runs.
pub trait Stream: Sized + 'static {
    fn web_socket(ws: StreamWebSocket<Self>) -> AnyWebSocket<'static>;

    /// The request is unanswered, and neither side has ended the stream.
    fn can_upgrade(&self) -> bool;

    fn write_status(&self, status: &[u8]);

    fn write_header(&self, key: &[u8], value: &[u8]);

    /// Sends the status and the headers that were written. What follows them in either direction is the WebSocket.
    fn accept(&self);

    /// The handlers get `user`. `gone` is the last one, and the stream is freed after it.
    fn set_handlers(&self, handlers: &Handlers<Self>, user: *mut c_void);

    /// The `data` handler runs with no bytes when the handler that is running now has returned.
    fn request_read(&self);

    /// Both in this order, with nothing between them. False if some of it waits for the peer to read.
    fn write_pair(&self, head: &[u8], payload: &[u8]) -> bool;

    /// What waits for the peer to read.
    fn buffered_amount(&self) -> usize;

    fn remote_address<'a>(&self, buf: &'a mut [u8]) -> Option<&'a [u8]>;

    /// The `deadline` handler runs after that many seconds, or never after 0.
    fn set_deadline(&self, seconds: u16);

    /// Stops allowing the peer to send more.
    fn pause(&self);

    fn resume(&self);

    /// Ends the sending side after what is buffered. The stream is gone once the peer has ended its side too.
    fn finish(&self);

    /// Ends both sides now, without what is buffered.
    fn cancel(&self);
}

pub struct Handlers<S> {
    /// What the peer sent, to change in place. The flag is set once it has ended its side.
    pub data: extern "C" fn(&S, *mut u8, usize, bool, *mut c_void),
    /// Some of what waited for the peer to read was sent.
    pub writable: extern "C" fn(&S, u64, *mut c_void) -> bool,
    pub deadline: extern "C" fn(&S, *mut c_void),
    pub gone: extern "C" fn(&S, *mut c_void),
}

struct Inner<S> {
    state: State,
    /// None once nothing can be read or written.
    stream: Cell<Option<NonNull<S>>>,
    context: BackRef<WebSocketUpgradeContext>,
    is_paused: Cell<bool>,
    /// The frames that use this.
    pins: Cell<u32>,
    /// The `gone` handler ran: the last of those frames frees this.
    is_gone: Cell<bool>,
}

/// A WebSocket that is one stream of its connection.
pub struct StreamWebSocket<S: Stream>(NonNull<Inner<S>>);

impl<S: Stream> Clone for StreamWebSocket<S> {
    fn clone(&self) -> Self {
        *self
    }
}

impl<S: Stream> Copy for StreamWebSocket<S> {}

impl<S: Stream> PartialEq for StreamWebSocket<S> {
    fn eq(&self, other: &Self) -> bool {
        self.0 == other.0
    }
}

impl<S: Stream> Eq for StreamWebSocket<S> {}

impl<S: Stream> From<StreamWebSocket<S>> for AnyWebSocket<'_> {
    fn from(ws: StreamWebSocket<S>) -> Self {
        S::web_socket(ws)
    }
}

/// Keeps what a [`StreamWebSocket`] points to while a handler that it runs closes it, or the connection.
pub(crate) struct Pin<S: Stream>(StreamWebSocket<S>);

impl<S: Stream> Drop for Pin<S> {
    fn drop(&mut self) {
        let inner = self.0.inner();
        inner.pins.update(|pins| pins - 1);
        if inner.pins.get() == 0 && inner.is_gone.get() {
            // SAFETY: `open` leaked it, the stream no longer has it, and neither has a frame.
            drop(unsafe { Box::from_raw(self.0.0.as_ptr()) });
        }
    }
}

impl<S: Stream> StreamWebSocket<S> {
    /// Answers the request of `stream` with what headers were written, and makes the stream a WebSocket of `ctx` with
    /// `user_data`, whose open handler it runs. `early_frames` is what the peer sent before the answer.
    ///
    /// Returns false if the stream can't be upgraded (see `can_upgrade`). Nothing was written and the caller still owns `user_data`.
    /// SAFETY: `ctx` was created for the pointee type of `user_data`. The pointee is live until `Close`, and while
    /// any `UserData` for it is dereferenced.
    pub(crate) unsafe fn upgrade(
        stream: &S,
        user_data: *mut c_void,
        sec_web_socket_protocol: &[u8],
        sec_web_socket_extensions: &[u8],
        ctx: &WebSocketUpgradeContext,
        early_frames: Vec<u8>,
    ) -> bool {
        if !stream.can_upgrade() {
            return false;
        }
        stream.write_status(b"200");
        if !sec_web_socket_protocol.is_empty() {
            let first = strings::split_once_char(sec_web_socket_protocol, b',');
            let first = first.map_or(sec_web_socket_protocol, |(first, _)| first);
            stream.write_header(b"sec-websocket-protocol", first.trim_ascii());
        }
        let mut deflate_params = None;
        if let Some((params, response)) = ctx.negotiate_compression(sec_web_socket_extensions) {
            stream.write_header(b"sec-websocket-extensions", &response);
            deflate_params = Some(params);
        }
        stream.accept();
        // Every reason for a pause belonged to the request.
        stream.resume();
        Self::open(stream, user_data, deflate_params, ctx, early_frames);
        true
    }

    fn open(
        stream: &S,
        user_data: *mut c_void,
        deflate_params: Option<Params>,
        ctx: &WebSocketUpgradeContext,
        early_frames: Vec<u8>,
    ) {
        let inner = Box::new(Inner {
            state: State::new(user_data, deflate_params, ctx.behavior.get().compression),
            stream: Cell::new(Some(NonNull::from(stream))),
            context: BackRef::new(ctx),
            is_paused: Cell::new(false),
            pins: Cell::new(0),
            is_gone: Cell::new(false),
        });
        let ws = Self(NonNull::from(Box::leak(inner)));
        let handlers = Handlers {
            data: on_data::<S>,
            writable: on_writable::<S>,
            deadline: on_deadline::<S>,
            gone: on_gone::<S>,
        };
        stream.set_handlers(&handlers, ws.as_ptr());
        ctx.app.streams.borrow_mut().push(ws.into());

        let _pin = ws.pin();
        let has_early_frames = !early_frames.is_empty();
        ws.state().early_frames.set(early_frames.into());
        ws.set_timeout(ctx.timeouts.get().idle);
        ws.cork(|| ws.emit(Event::Open));
        if has_early_frames {
            ws.request_read();
        }
    }

    pub(crate) fn pin(self) -> Pin<S> {
        self.inner().pins.update(|pins| pins + 1);
        Pin(self)
    }

    pub(crate) fn as_ptr(self) -> *mut c_void {
        self.0.as_ptr().cast()
    }

    /// # Safety
    /// `ptr` is from [`Self::as_ptr`], and the close handler has not returned.
    pub(crate) unsafe fn from_ptr(ptr: *mut c_void) -> Self {
        // SAFETY: `as_ptr` took it from a `NonNull`.
        Self(unsafe { NonNull::new_unchecked(ptr.cast()) })
    }

    fn inner<'a>(self) -> &'a Inner<S> {
        // SAFETY: freed after the close handler has returned, and under no frame that has a `Pin`.
        unsafe { self.0.as_ref() }
    }

    fn stream<'a>(self) -> Option<&'a S> {
        let stream = self.inner().stream.get()?;
        // SAFETY: the stream is live until its `gone` handler runs, which clears the cell.
        Some(unsafe { stream.as_ref() })
    }

    fn request_read(self) {
        if let Some(stream) = self.stream() {
            stream.request_read();
        }
    }

    /// Gives up the stream in the way of `end`, and runs what follows the last use of a transport.
    fn release(self, end: impl FnOnce(&S), reason: &[u8]) {
        let inner = self.inner();
        if let Some(stream) = self.stream() {
            inner.stream.set(None);
            let streams = &inner.context.app.streams;
            streams.borrow_mut().retain(|&other| other != self.into());
            end(stream);
        }
        self.on_closed(reason);
    }
}

impl<'a, S: Stream> Transport<'a> for StreamWebSocket<S> {
    fn state(self) -> &'a State {
        &self.inner().state
    }

    fn context(self) -> &'a WebSocketUpgradeContext {
        // SAFETY: the app has it, and closes its streams before it goes.
        unsafe { &*self.inner().context.as_const_ptr() }
    }

    fn is_closed(self) -> bool {
        self.inner().stream.get().is_none()
    }

    fn memory_cost(self) -> usize {
        size_of::<Inner<S>>() + self.get_buffered_amount()
    }

    fn get_buffered_amount(self) -> usize {
        self.stream().map_or(0, S::buffered_amount)
    }

    fn get_remote_address<'b>(self, buf: &'b mut [u8]) -> Option<&'b [u8]> {
        self.stream()?.remote_address(buf)
    }

    fn cork<R>(self, f: impl FnOnce() -> R) -> R {
        // A connection sends what its streams wrote at once, when the event that it is in ends or the application yields.
        f()
    }

    fn cork_for_event(self) {}

    fn uncork(self) {}

    fn set_timeout(self, seconds: u16) {
        if let Some(stream) = self.stream() {
            stream.set_deadline(seconds);
        }
    }

    fn is_paused(self) -> bool {
        self.inner().is_paused.get()
    }

    fn pause_reading(self) {
        if let Some(stream) = self.stream() {
            self.inner().is_paused.set(true);
            stream.pause();
        }
    }

    fn resume_reading(self) {
        if self.inner().is_paused.replace(false) {
            // For the early frames that the pause held back.
            self.request_read();
        }
        if let Some(stream) = self.stream() {
            stream.resume();
        }
    }

    fn stop_reading(self) {
        // Not `abort`: this is under a send, where no handler may run.
        if let Some(stream) = self.stream() {
            stream.cancel();
        }
    }

    fn write_frame(self, payload: &[u8], opcode: Opcode, flags: Flags) -> bool {
        let Some(stream) = self.stream() else {
            return false;
        };
        let mut head = [MaybeUninit::uninit(); 10];
        let (head, _) = write_unmasked_head(&mut head, opcode, payload.len(), flags);
        !stream.write_pair(head, payload)
    }

    fn write_ping(self) {
        self.write_frame(b"", Opcode::Ping, Flags::Final);
    }

    fn finish(self) {
        if let Some(stream) = self.stream() {
            stream.finish();
        }
    }

    fn abort(self, abort: Abort) {
        let reason = match abort {
            Abort::Timeout => TIMEOUT_REASON,
            Abort::Close | Abort::Failure => b"",
        };
        self.release(S::cancel, reason);
    }
}

fn from_user<S: Stream>(user: *mut c_void) -> (StreamWebSocket<S>, Pin<S>) {
    // SAFETY: `open` gave the stream this pointer, and `on_gone` has not run.
    let ws = unsafe { StreamWebSocket::<S>::from_ptr(user) };
    (ws, ws.pin())
}

extern "C" fn on_data<S: Stream>(
    _: &S,
    data: *mut u8,
    len: usize,
    is_last: bool,
    user: *mut c_void,
) {
    let (ws, _pin) = from_user::<S>(user);
    // Only what the stream read itself arrives after a pause.
    if len != 0 || !ws.is_paused() {
        ws.read_early_frames();
    }
    if len != 0 {
        // SAFETY: the stream lends what it read for the call, and reads none of it again.
        ws.on_data(unsafe { core::slice::from_raw_parts_mut(data, len) });
    }
    // The peer ended its side with no Close frame, or without waiting for the answer to it.
    if is_last && !ws.is_closed() {
        let answer = ws.context().timeouts.get().answer;
        ws.release(
            |stream| {
                // A peer that does not read what is buffered keeps the stream for no longer than that.
                stream.set_deadline(answer);
                stream.finish();
            },
            b"",
        );
    }
}

extern "C" fn on_writable<S: Stream>(_: &S, _: u64, user: *mut c_void) -> bool {
    let (ws, _pin) = from_user::<S>(user);
    let state = ws.state();
    if state.is_shutting_down() {
        ws.set_timeout(ws.context().timeouts.get().answer);
        return true;
    }
    if !ws.is_paused() {
        ws.restart_idle_timeout();
    }
    if state.needs_drain_event.get() {
        state.needs_drain_event.set(ws.get_buffered_amount() != 0);
        ws.emit(Event::Drain);
    }
    true
}

extern "C" fn on_deadline<S: Stream>(stream: &S, user: *mut c_void) {
    let (ws, _pin) = from_user::<S>(user);
    if ws.is_closed() {
        stream.cancel();
    } else {
        ws.on_timeout();
    }
}

extern "C" fn on_gone<S: Stream>(_: &S, user: *mut c_void) {
    let (ws, _pin) = from_user::<S>(user);
    ws.inner().is_gone.set(true);
    ws.release(|_| {}, b"");
}
