use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::{Cell, RefCell};
use std::ptr::null_mut;
use std::rc::Rc;
use std::time::{Duration, Instant};

use bun_core::strings::ByteSet;
use bun_hpack::Decoder;
use bun_http2::server::{self, Close, Connection, Server, State};

#[unsafe(no_mangle)]
extern "Rust" fn __bun_crash_handler_out_of_memory() -> ! {
    panic!("out of memory");
}

/// Stands in for highway_byte_set.cpp.
#[unsafe(no_mangle)]
unsafe extern "C" fn highway_byte_set_prefix_length(
    text: *const u8,
    len: usize,
    set: &ByteSet,
) -> usize {
    // SAFETY: `ByteSet::prefix_len` passes a slice.
    let text = unsafe { core::slice::from_raw_parts(text, len) };
    text.iter().take_while(|&&byte| set.contains(byte)).count()
}

/// Stands in for highway_strings.cpp.
#[unsafe(no_mangle)]
unsafe extern "C" fn highway_index_of_char(text: *const u8, len: usize, byte: u8) -> usize {
    // SAFETY: the caller passes a slice, as a pointer and a length.
    let text = unsafe { core::slice::from_raw_parts(text, len) };
    text.iter().take_while(|&&other| other != byte).count()
}

struct Allocator;

// SAFETY: it forwards to `System`.
unsafe impl GlobalAlloc for Allocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        LARGEST_ALLOCATION.set(LARGEST_ALLOCATION.get().max(layout.size()));
        ALLOCATED.set(ALLOCATED.get().wrapping_add(layout.size()));
        // SAFETY: the contract of this function.
        unsafe { System.alloc(layout) }
    }
    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        ALLOCATED.set(ALLOCATED.get().wrapping_sub(layout.size()));
        // SAFETY: the contract of this function.
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: Allocator = Allocator;

type Stream = Rc<server::Stream<Host>>;
type Handler = Box<dyn Fn(&Stream)>;

const DATA: u8 = 0;
const HEADERS: u8 = 1;
const RST_STREAM: u8 = 3;
const SETTINGS: u8 = 4;
const PING: u8 = 6;
const GOAWAY: u8 = 7;
const WINDOW_UPDATE: u8 = 8;
const CONTINUATION: u8 = 9;
const END_STREAM: u8 = 1;
const END_HEADERS: u8 = 4;
const PREFACE: &[u8] = b"PRI * HTTP/2.0\r\n\r\nSM\r\n\r\n";
const GET: &[u8] = b"\x82\x86\x84\x01\x01h";
const IDLE_TIMEOUT: u8 = 10;
const MAX_BODY_SIZE: u64 = 4;

thread_local! {
    static LARGEST_ALLOCATION: Cell<usize> = const { Cell::new(0) };
    static ALLOCATED: Cell<usize> = const { Cell::new(0) };
    static CONNECTION: RefCell<Option<Rc<Connection<Host>>>> = const { RefCell::new(None) };
    static WRITTEN: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static ROOM: Cell<usize> = const { Cell::new(usize::MAX) };
    static ROOM_AFTER_REFUSAL: Cell<usize> = const { Cell::new(0) };
    static IS_SHUT_DOWN: Cell<bool> = const { Cell::new(false) };
    static HOLDS_BYTES_BACK: Cell<bool> = const { Cell::new(false) };
    static PEER_STILL_READS: Cell<bool> = const { Cell::new(false) };
    static EVENTS: RefCell<Vec<String>> = const { RefCell::new(Vec::new()) };
    static TIMEOUTS: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    static NOW: Cell<Instant> = Cell::new(Instant::now());
}

fn log(event: impl Into<String>) {
    EVENTS.with_borrow_mut(|events| events.push(event.into()));
}

#[derive(Clone, Copy)]
struct Socket;

impl server::Socket for Socket {
    fn write(self, bytes: &[u8]) -> usize {
        let len = bytes.len().min(ROOM.get());
        ROOM.set(ROOM.get() - len);
        if len == 0 {
            ROOM.set(ROOM_AFTER_REFUSAL.take());
        }
        WRITTEN.with_borrow_mut(|written| written.extend(&bytes[..len]));
        len
    }
    fn request_writable(self) {
        log("request writable");
    }
    fn pause(self) {
        log("pause");
    }
    fn resume(self) {
        log("resume");
    }
    fn shutdown(self) {
        log("shutdown");
        IS_SHUT_DOWN.set(!HOLDS_BYTES_BACK.get());
    }
    fn is_shut_down(self) -> bool {
        IS_SHUT_DOWN.get()
    }
    fn close(self, how: Close) {
        log(format!("close {how:?}"));
        match how {
            Close::Lingering => IS_SHUT_DOWN.set(true),
            Close::Normally if HOLDS_BYTES_BACK.take() => {}
            _ => CONNECTION.take().unwrap().on_close(),
        }
    }
    fn report_gone(self) {
        log("gone");
    }
    fn set_timeout(self, seconds: u8) {
        TIMEOUTS.with_borrow_mut(|timeouts| timeouts.push(seconds));
    }
    fn extend_timeout(self, seconds: u8) -> bool {
        log(format!("extend {seconds}"));
        PEER_STILL_READS.take()
    }
}

struct Host(Handler);

impl server::Host for Host {
    type Socket = Socket;
    type Field = ();

    fn field(_: &[u8], _: &[u8]) {}
    fn route(&self, stream: &Stream, _: server::Request<'_, ()>) -> bool {
        log("request");
        self.0(stream);
        true
    }
    fn date(&self) -> [u8; 29] {
        [b'd'; 29]
    }
    fn max_header_size(&self) -> usize {
        16384
    }
    fn schedule_drain(&self) {
        log("schedule");
    }
    fn now(&self) -> Instant {
        NOW.get()
    }
}

fn frame(kind: u8, flags: u8, stream: u32, payload: &[u8]) -> Vec<u8> {
    let len = (payload.len() as u32).to_be_bytes();
    [&len[1..], &[kind, flags], &stream.to_be_bytes(), payload].concat()
}

fn get(stream: u32) -> Vec<u8> {
    frame(HEADERS, END_HEADERS | END_STREAM, stream, GET)
}

fn post(stream: u32) -> Vec<u8> {
    frame(HEADERS, END_HEADERS, stream, GET)
}

fn window_update(stream: u32, increment: u32) -> Vec<u8> {
    frame(WINDOW_UPDATE, 0, stream, &increment.to_be_bytes())
}

fn setting(id: u8, value: u32) -> Vec<u8> {
    let payload = [&[0, id][..], &value.to_be_bytes()].concat();
    frame(SETTINGS, 0, 0, &payload)
}

fn connection() -> Rc<Connection<Host>> {
    CONNECTION.with_borrow(Clone::clone).unwrap()
}

fn send(bytes: &[u8]) {
    connection().on_data(bytes);
}

fn close_idle(peer: &Peer, close_when_idle: bool) -> usize {
    let connections = CONNECTION.with_borrow(Clone::clone).into_iter();
    Connection::close_idle(&peer.server, connections, close_when_idle)
}

fn make_room(room: usize) {
    ROOM.set(room);
    connection().on_writable();
}

fn log_abort(stream: &Stream) {
    stream.set_on_aborted(Some(|_, _| log("aborted")), null_mut());
}

fn log_body(stream: &Stream) {
    let handler: server::OnData<Host> = |_, chunk, is_last, _| {
        log(format!("body {} {is_last}", chunk.escape_ascii()));
    };
    stream.set_on_data(Some(handler), null_mut());
}

struct Peer {
    server: Rc<Server<Host>>,
    streams: Rc<RefCell<Vec<Stream>>>,
    decoder: RefCell<Decoder>,
}

impl Peer {
    fn before_preface(handler: impl Fn(&Stream) + 'static) -> Self {
        let streams = Rc::<RefCell<Vec<Stream>>>::default();
        let kept = Rc::clone(&streams);
        let handler = move |stream: &Stream| {
            kept.borrow_mut().push(Rc::clone(stream));
            handler(stream);
        };
        let server = Server::new(Host(Box::new(handler)), IDLE_TIMEOUT, MAX_BODY_SIZE);
        CONNECTION.set(Some(Connection::new(Rc::clone(&server), Socket, 0)));
        ROOM.set(usize::MAX);
        IS_SHUT_DOWN.set(false);
        EVENTS.take();
        Self {
            server,
            streams,
            decoder: RefCell::new(Decoder::new()),
        }
    }

    fn new(handler: impl Fn(&Stream) + 'static) -> Self {
        let peer = Self::before_preface(handler);
        send(&[PREFACE, &frame(SETTINGS, 0, 0, b"")].concat());
        WRITTEN.take();
        TIMEOUTS.take();
        peer
    }

    fn with_wide_windows(handler: impl Fn(&Stream) + 'static) -> Self {
        let peer = Self::new(handler);
        send(&[setting(4, 1 << 30), window_update(0, 1 << 30)].concat());
        WRITTEN.take();
        peer
    }

    fn stream(&self, index: usize) -> Stream {
        Rc::clone(&self.streams.borrow()[index])
    }

    /// The whole ones since the last call.
    fn frames(&self) -> Vec<String> {
        let written = WRITTEN.take();
        let mut rest = written.as_slice();
        let mut frames = Vec::new();
        while let &[a, b, c, kind, flags, _, _, d, e, ref after @ ..] = rest
            && let Some((payload, after)) =
                after.split_at_checked(u32::from_be_bytes([0, a, b, c]) as usize)
        {
            rest = after;
            let number = || u32::from_be_bytes(*payload.last_chunk().unwrap());
            let id = u16::from_be_bytes([d, e]);
            frames.push(match kind {
                DATA => format!("DATA {id} {flags} {}", payload.len()),
                HEADERS if flags & END_HEADERS != 0 => {
                    let (mut text, mut scratch) = (format!("HEADERS {id} {flags}"), Vec::new());
                    let mut decoder = self.decoder.borrow_mut();
                    let mut fields = decoder.decode(payload, &mut scratch);
                    while let Some(field) = fields.next().unwrap() {
                        if field.name != b"date" {
                            text += &format!(" {}", field.value.escape_ascii());
                        }
                    }
                    text
                }
                RST_STREAM => format!("RST_STREAM {id} {}", number()),
                GOAWAY => format!("GOAWAY {} {}", payload[3], number()),
                WINDOW_UPDATE => format!("WINDOW_UPDATE {id} {}", number()),
                _ => format!("{kind} {id} {flags} {}", payload.len()),
            });
        }
        WRITTEN.set(rest.to_vec());
        frames
    }
}

impl Drop for Peer {
    fn drop(&mut self) {
        Connection::close_all(CONNECTION.with_borrow(Clone::clone).into_iter(), Close::Now);
        self.server.cancel_drain();
        self.streams.take();
        WRITTEN.take();
        if !std::thread::panicking() {
            assert_eq!(Rc::strong_count(&self.server), 1, "a connection is left");
        }
    }
}

#[test]
fn reads_may_end_anywhere() {
    let conversation = [
        PREFACE,
        &frame(SETTINGS, 0, 0, b"\0\x04\0\0\0\x02"),
        &frame(HEADERS, 0x28, 1, b"\x01\0\0\0\0\x10\x82\x86\0"),
        &frame(CONTINUATION, END_HEADERS, 1, &GET[2..]),
        &frame(DATA, 8, 1, b"\x02ab\0\0"),
        &frame(PING, 0, 0, b"12345678"),
        &frame(DATA, END_STREAM, 1, b"c"),
        &frame(0xff, 0, 0, b""),
    ]
    .concat();
    for first in 1..conversation.len() {
        for second in [1, 2, 8, 9, 10, 40] {
            let peer = Peer::before_preface(|stream| {
                log_body(stream);
                assert_eq!(stream.write(b"xyz"), Err(2));
            });
            let (first, rest) = conversation.split_at(first);
            send(first);
            rest.chunks(second).for_each(send);
            assert_eq!(EVENTS.take(), ["request", "body ab false", "body c true"]);
            assert_eq!(
                peer.frames(),
                [
                    "4 0 0 24",
                    "WINDOW_UPDATE 0 16711681",
                    "4 0 1 0",
                    "HEADERS 1 4 200",
                    "DATA 1 0 2",
                    "6 0 1 8"
                ]
            );
        }
    }
}

#[test]
fn a_handler_may_run_the_event_loop() {
    let (head, tail) = GET.split_at(2);
    let second = [get(3), frame(HEADERS, END_STREAM, 5, head)].concat();
    let third = frame(CONTINUATION, END_HEADERS, 5, tail);
    for first in [
        get(1),
        [
            frame(HEADERS, END_STREAM, 1, head),
            frame(CONTINUATION, END_HEADERS, 1, tail),
        ]
        .concat(),
    ] {
        for at in 1..=first.len() {
            let nested = Cell::new([&second, &third[..4]].concat());
            let peer = Peer::new(move |stream| {
                nested.take().chunks(20).for_each(send);
                stream.end(b"");
            });
            send(&first[..at]);
            send(&first[at..]);
            send(&third[4..]);
            assert_eq!(
                peer.frames(),
                [
                    "HEADERS 1 5 200 0",
                    "HEADERS 3 5 200 0",
                    "HEADERS 5 5 200 0"
                ]
            );
            assert_eq!(
                EVENTS.take(),
                ["request", "pause", "pause", "resume", "request", "request"]
            );
        }
    }
}

#[test]
fn short_writes_lose_nothing() {
    let whole = {
        let _peer = Peer::new(|stream| stream.end(&[7; 40_000]));
        send(&get(1));
        WRITTEN.take()
    };
    for room in [1000, 4096, 16393] {
        let _peer = Peer::new(|stream| stream.end(&[7; 40_000]));
        ROOM.set(5);
        send(&get(1));
        for _ in 0..=whole.len() / room {
            make_room(room);
        }
        assert!(WRITTEN.take() == whole);
    }
}

#[test]
fn what_a_slow_peer_has_read_is_not_kept() {
    let _peer = Peer::new(|stream| {
        stream.write_header(b"a", &[0xff; 5000]);
        stream.end_without_body();
    });
    LARGEST_ALLOCATION.take();
    for id in (1..2000).step_by(2) {
        ROOM.set(0);
        send(&get(id));
        make_room(if id < 20 { 0 } else { 5000 });
        WRITTEN.take();
    }
    assert!(LARGEST_ALLOCATION.get() < 200_000);
}

#[test]
fn a_response_that_waits_does_not_hold_the_room_of_a_long_one() {
    let is_long = Cell::new(true);
    let _peer = Peer::new(move |stream| {
        if is_long.replace(!is_long.get()) {
            stream.write_header(b"a", &[b'a'; 30_000]);
            stream.end_without_body();
        } else {
            stream.write_header(b"a", b"a");
        }
    });
    let before = ALLOCATED.get();
    for id in (1..200).step_by(2) {
        send(&get(id));
        WRITTEN.take();
    }
    assert!(ALLOCATED.get().wrapping_sub(before) < 200_000);
}

#[test]
fn a_few_bytes_do_not_double_a_long_body() {
    let peer = Peer::new(|_| {});
    send(&[setting(4, 0), get(1)].concat());
    assert_eq!(peer.stream(0).write(&[0; 100_000]), Err(0));
    LARGEST_ALLOCATION.take();
    assert_eq!(peer.stream(0).write(&[0; 12]), Err(0));
    assert!(LARGEST_ALLOCATION.get() < 100_000);
}

#[test]
fn an_event_tries_a_refused_write_again() {
    let peer = Peer::new(|stream| stream.end(b"x"));
    ROOM.set(0);
    ROOM_AFTER_REFUSAL.set(100);
    send(&get(1));
    assert_eq!(peer.frames(), ["HEADERS 1 4 200 1", "DATA 1 1 1"]);
}

#[test]
fn long_bodies_take_turns() {
    let peer = Peer::with_wide_windows(|stream| stream.end(&vec![0; 600_000]));
    ROOM.set(0);
    send(&[setting(5, 100_000), get(1), get(3), get(5)].concat());
    make_room(usize::MAX);
    let frames = peer.frames();
    let data = frames.iter().filter(|frame| frame.starts_with("DATA"));
    assert_eq!(
        data.take(12).collect::<Vec<_>>(),
        [
            "DATA 1 0 100000",
            "DATA 1 0 100000",
            "DATA 1 0 62095",
            "DATA 1 0 100000",
            "DATA 3 0 100000",
            "DATA 5 0 62126",
            "DATA 1 0 100000",
            "DATA 3 0 100000",
            "DATA 5 0 62126",
            "DATA 1 0 100000",
            "DATA 3 0 100000",
            "DATA 5 0 62126",
        ]
    );
}

#[test]
fn those_that_had_no_turn_go_first() {
    let peer = Peer::new(|stream| stream.end(&[0; 65535]));
    send(&[setting(4, 1 << 20), get(1), get(3), get(5), get(7)].concat());
    peer.frames();
    for _ in 0..4 {
        send(&window_update(0, 1));
    }
    assert_eq!(
        peer.frames(),
        ["DATA 3 0 1", "DATA 5 0 1", "DATA 7 0 1", "DATA 3 0 1"]
    );
}

#[test]
fn a_writable_handler_goes_on() {
    let peer = Peer::new(|stream| {
        let handler: server::OnWritable<Host> = |stream, sent, _| {
            log(format!("writable {sent}"));
            stream.try_end(&b"abcde"[sent as usize..], 5)
        };
        stream.set_on_writable(Some(handler), null_mut());
        assert!(!stream.try_end(b"abcde", 5));
        assert_eq!(stream.buffered_amount(), 0);
    });
    send(&[setting(4, 1), get(1)].concat());
    send(&[window_update(1, 1), window_update(1, 1)].concat());
    send(&setting(4, 9));
    assert_eq!(EVENTS.take(), ["request", "writable 1", "writable 3"]);
    assert_eq!(
        peer.frames(),
        [
            "4 0 1 0",
            "HEADERS 1 4 200 5",
            "DATA 1 0 1",
            "DATA 1 0 2",
            "4 0 1 0",
            "DATA 1 1 2"
        ]
    );
}

#[test]
fn the_end_waits_for_what_is_unsent() {
    let ends: [fn(&Stream); 3] = [
        |stream| stream.end(b""),
        |stream| stream.end_stream(),
        |stream| stream.end_without_body(),
    ];
    for end in ends {
        let peer = Peer::new(move |stream| {
            assert_eq!(stream.write(b"ab"), Err(1));
            assert_eq!(stream.write(b"c"), Err(0));
            end(stream);
        });
        send(&[setting(4, 1), get(1)].concat());
        send(&window_update(1, 1));
        assert!(!peer.stream(0).is_retired());
        send(&window_update(1, 1));
        assert!(peer.stream(0).is_retired());
        assert_eq!(
            peer.frames()[2..],
            ["DATA 1 0 1", "DATA 1 0 1", "DATA 1 1 1"]
        );
    }
}

#[test]
fn a_long_header_block_is_split() {
    for (len, frames) in [
        (16353, &["HEADERS 1 5"][..]),
        (16354, &["1 1 1 16384", "9 1 4 1"]),
        (32737, &["1 1 1 16384", "9 1 0 16384", "9 1 4 1"]),
    ] {
        let peer = Peer::new(move |stream| {
            stream.write_header(b"A", &vec![0xff; len]);
            stream.end_without_body();
        });
        send(&get(1));
        let sent = peer.frames();
        let sent = sent.iter().map(|frame| &frame[..frame.len().min(11)]);
        assert_eq!(sent.collect::<Vec<_>>(), frames);
    }
}

#[test]
fn receive_windows() {
    let chunk = frame(DATA, 0, 1, &[0; 16384]);
    let peer = Peer::new(|_| {});
    send(&[post(1), chunk.repeat(4)].concat());
    assert_eq!(peer.frames(), [""; 0]);

    let stream = peer.stream(0);
    stream.widen_receive_window();
    stream.widen_receive_window();
    send(&chunk.repeat(31));
    assert_eq!(peer.frames(), ["WINDOW_UPDATE 1 1048576"]);
    send(&chunk);
    assert_eq!(peer.frames(), ["WINDOW_UPDATE 1 524288"]);

    stream.pause();
    send(&chunk.repeat(64));
    stream.resume();
    stream.resume();
    send(&chunk.repeat(155));
    assert_eq!(peer.frames()[0], "WINDOW_UPDATE 1 1048576");
    send(&chunk);
    assert_eq!(peer.frames(), ["WINDOW_UPDATE 0 4194304"]);

    stream.pause();
    send(&[chunk.repeat(64 - 28), frame(DATA, 0, 1, b"x")].concat());
    assert_eq!(peer.frames(), ["RST_STREAM 1 3"]);
}

#[test]
fn what_restarts_the_idle_timeout() {
    let peer = Peer::new(|_| {});
    let restarts = |bytes: &[u8]| {
        send(bytes);
        TIMEOUTS.take().len()
    };
    let ping = frame(PING, 0, 0, &[0; 8]);
    assert_eq!(restarts(&ping), 1);
    assert_eq!(restarts(&[setting(4, 0), post(1)].concat()), 1);
    assert_eq!(restarts(&ping), 0);
    assert_eq!(restarts(&frame(DATA, 0, 1, b"")), 0);
    assert_eq!(restarts(&frame(DATA, 8, 1, b"\0")), 0);
    assert_eq!(restarts(&frame(DATA, 0, 1, b"x")), 1);
    assert_eq!(restarts(&window_update(0, 1)), 0);
    assert_eq!(restarts(&window_update(1, 65536)), 1);
    assert_eq!(restarts(&window_update(1, 1)), 0);

    assert_eq!(peer.stream(0).write(&[0; 65536]), Ok(65536));
    assert!(!peer.server.drain());
    assert_eq!(TIMEOUTS.take().len(), 1);
    assert_eq!(restarts(&ping), 0);
    assert_eq!(restarts(&window_update(0, 1)), 1);
    assert_eq!(restarts(&frame(DATA, END_STREAM, 1, b"")), 1);
    assert_eq!(restarts(&get(3)), 1);
    assert_eq!(restarts(&frame(RST_STREAM, 0, 3, &[0, 0, 0, 8])), 1);
}

#[test]
fn the_most_permissive_timeout_counts() {
    let peer = Peer::new(|_| {});
    send(&[get(1), get(3)].concat());
    let (a, b) = (peer.stream(0), peer.stream(1));
    TIMEOUTS.take();
    a.set_timeout(5);
    b.set_timeout(6);
    a.set_timeout(255);
    a.set_timeout(0);
    a.set_timeout(4);
    b.pause();
    b.pause();
    b.set_timeout(7);
    b.resume();
    b.end(b"");
    b.set_timeout(9);
    b.reset_timeout();
    a.reset_timeout();
    a.end(b"");
    assert_eq!(TIMEOUTS.take(), [10, 6, 254, 0, 6, 0, 7, 4, 4, 10]);

    send(&[get(5), get(7)].concat());
    peer.stream(2).set_timeout(3);
    TIMEOUTS.take();
    peer.stream(3).end(b"");
    assert_eq!(TIMEOUTS.take(), [3]);
}

#[test]
fn a_timeout_tells_the_streams_and_closes() {
    let peer = Peer::new(|stream| {
        log_abort(stream);
        stream.set_on_timeout(Some(|_, _| log("timeout")), null_mut());
    });
    send(&[get(1), get(3)].concat());
    EVENTS.take();
    PEER_STILL_READS.set(true);
    connection().on_timeout();
    assert_eq!(EVENTS.take(), ["extend 10"]);
    connection().on_timeout();
    assert_eq!(
        EVENTS.take()[1..],
        ["timeout", "timeout", "close Now", "aborted", "aborted"]
    );
    assert_eq!(peer.frames(), ["GOAWAY 3 0"]);

    drop(peer);
    let _peer = Peer::new(|_| {});
    connection().on_timeout();
    assert_eq!(EVENTS.take(), ["extend 10", "close Normally"]);
}

#[test]
fn a_stream_goes_after_the_call_that_ends_it() {
    let peer = Peer::new(|stream| {
        log_abort(stream);
        if stream.has_request_body_ended() {
            stream.end(b"");
            log("ended");
        }
    });
    send(&[get(1), post(3), post(5)].concat());
    assert_eq!(
        EVENTS.take(),
        ["request", "ended", "request", "request", "aborted"]
    );
    peer.frames();

    peer.stream(1).end(b"");
    peer.stream(2).abort();
    assert_eq!(EVENTS.take(), ["schedule"]);
    assert_eq!(peer.frames(), [""; 0]);
    assert!(!peer.server.drain());
    assert_eq!(EVENTS.take(), ["aborted", "aborted"]);
    assert_eq!(
        peer.frames(),
        ["HEADERS 3 5 200 0", "RST_STREAM 3 0", "RST_STREAM 5 2"]
    );
}

#[test]
fn a_drain_under_a_drain_leaves_the_next_one_to_be_scheduled() {
    thread_local!(static SERVER: RefCell<Option<Rc<Server<Host>>>> = const { RefCell::new(None) });
    let peer = Peer::new(|stream| {
        let on_writable = |_: &Stream, _, _| {
            log("writable");
            !SERVER.take().is_some_and(|server| server.drain())
        };
        stream.set_on_writable(Some(on_writable), null_mut());
    });
    SERVER.set(Some(Rc::clone(&peer.server)));
    send(
        &[
            setting(4, 1 << 20),
            window_update(0, 1 << 20),
            get(1),
            get(3),
        ]
        .concat(),
    );
    for index in 0..2 {
        assert!(peer.stream(index).write(&[0; 256 * 1024]).is_err());
    }
    assert!(!peer.server.drain());
    assert_eq!(
        EVENTS.take(),
        ["request", "request", "schedule", "writable", "writable"]
    );
    assert_eq!(peer.stream(0).write(b"x"), Ok(1));
    assert_eq!(EVENTS.take(), ["schedule"]);
}

#[test]
fn what_is_written_when_a_stream_goes_waits_for_the_next_event() {
    thread_local!(static OTHER: RefCell<Option<Stream>> = const { RefCell::new(None) });
    for going_away in [
        |_| {},
        |_| send(&frame(GOAWAY, 0, 0, &[0; 8])),
        |peer| _ = close_idle(peer, true),
    ] as [fn(&Peer); 3]
    {
        let peer = Peer::new(|stream| {
            let on_aborted = |_: &Stream, _| OTHER.take().iter().for_each(|other| other.end(b""));
            stream.set_on_aborted(Some(on_aborted), null_mut());
        });
        send(&[get(1), get(3)].concat());
        going_away(&peer);
        OTHER.set(Some(peer.stream(1)));
        EVENTS.take();
        peer.stream(0).end(b"");
        assert!(!peer.server.drain());
        assert_eq!(EVENTS.take(), ["schedule", "request writable"]);
        assert_eq!(peer.frames().last().unwrap(), "HEADERS 1 5 200 0");
        make_room(100);
        assert_eq!(peer.frames(), ["HEADERS 3 5 200 0"]);
    }
}

#[test]
fn nothing_is_sent_under_cork() {
    let peer = Peer::new(log_abort);
    send(&get(1));
    let stream = peer.stream(0);
    stream.cork(|| {
        stream.cork(|| stream.end(b"x"));
        assert!(!peer.server.drain());
        assert_eq!(EVENTS.take(), ["request"]);
    });
    stream.cork(|| assert!(!peer.server.drain()));
    assert_eq!(peer.frames(), [""; 0]);
    assert!(!peer.server.drain());
    assert_eq!(EVENTS.take(), ["schedule", "schedule", "aborted"]);
    assert_eq!(peer.frames(), ["HEADERS 1 4 200 1", "DATA 1 1 1"]);
}

#[test]
fn a_handler_may_close_the_connection() {
    let peer = Peer::new(|stream| {
        log_abort(stream);
        log_body(stream);
        connection().on_end();
        assert!(stream.is_retired() && stream.socket().is_none());
        assert_eq!(stream.write(b"x"), Err(0));
        assert!(!stream.try_end(b"x", 1));
        stream.pause();
        stream.resume();
        stream.end(b"x");
    });
    send(&[get(1), get(3)].concat());
    assert_eq!(EVENTS.take(), ["request", "close Normally", "aborted"]);
    assert_eq!(peer.frames(), [""; 0]);
}

#[test]
fn a_stream_outlasts_the_call_that_closes_its_connection() {
    let peer = Peer::new(|_| {});
    send(&get(1));
    let stream = peer.streams.take().remove(0);
    stream.cork(|| {
        connection().on_end();
        assert_eq!(Rc::strong_count(&stream), 2);
    });
    assert_eq!(Rc::strong_count(&stream), 1);
}

#[test]
fn closing_idle_connections() {
    let peer = Peer::new(|_| {});
    send(&get(1));
    assert_eq!(close_idle(&peer, false), 0);
    assert_eq!(peer.frames(), [""; 0]);
    assert_eq!(close_idle(&peer, true), 0);
    send(&[post(3), frame(DATA, 0, 3, b"x")].concat());
    assert_eq!(peer.frames(), ["GOAWAY 1 0"]);

    ROOM.set(0);
    peer.stream(0).end(b"");
    assert!(!peer.server.drain());
    assert_eq!(EVENTS.take(), ["request", "schedule"]);
    assert_eq!(close_idle(&peer, false), 0);
    make_room(100);
    make_room(100);
    assert_eq!(EVENTS.take(), ["close Lingering"]);
    assert_eq!(close_idle(&peer, true), 0);
    assert_eq!(close_idle(&peer, false), 0);
    assert_eq!(EVENTS.take(), ["gone"]);

    drop(peer);
    for (close_when_idle, events) in [
        (false, &["close Lingering", "gone"][..]),
        (true, &["close Lingering"]),
    ] {
        let peer = Peer::new(|_| {});
        assert_eq!(close_idle(&peer, close_when_idle), 1);
        assert_eq!(peer.frames(), ["GOAWAY 0 0"]);
        assert_eq!(EVENTS.take(), events);
    }
}

#[test]
fn a_writable_handler_may_stop_the_server() {
    thread_local! {
        static SERVER: Cell<Option<Rc<Server<Host>>>> = const { Cell::new(None) };
        static OTHER: Cell<Option<Stream>> = const { Cell::new(None) };
    }
    let handler: server::OnWritable<Host> = |stream, _, _| {
        stream.end_stream();
        OTHER.take().unwrap().end_stream();
        let connections = core::iter::once(connection());
        Connection::close_idle(&SERVER.take().unwrap(), connections, true);
        true
    };
    // The other one has had its turn, or loses it.
    for (stops, other, expected) in [
        (1, 0, ["DATA 3 1 0", "GOAWAY 3 0", "DATA 1 1 6784"]),
        (0, 1, ["DATA 1 1 0", "GOAWAY 3 0", "DATA 3 1 6784"]),
    ] {
        let peer = Peer::new(|_| {});
        send(&[setting(4, 0), get(1), get(3)].concat());
        peer.stream(stops)
            .set_on_writable(Some(handler), null_mut());
        for index in 0..2 {
            if index == stops {
                assert!(!peer.stream(index).try_end(b"x", 1));
            } else {
                assert_eq!(peer.stream(index).write(&vec![0; 400_000]), Err(0));
            }
        }
        assert!(!peer.server.drain());
        SERVER.set(Some(Rc::clone(&peer.server)));
        OTHER.set(Some(peer.stream(other)));
        peer.frames();
        EVENTS.take();
        send(&[setting(4, 1 << 30), window_update(0, 1 << 30)].concat());
        let mut frames = peer.frames();
        frames.retain(|frame| !frame.ends_with(" 0 16384") && frame != "4 0 1 0");
        assert_eq!(frames, expected);
        assert_eq!(EVENTS.take(), ["close Lingering"]);
    }
}

#[test]
fn a_writable_handler_that_sends_nothing_has_one_turn() {
    let handler: server::OnWritable<Host> = |_, _, _| {
        log("writable");
        send(&frame(PING, 0, 0, &[0; 8]));
        EVENTS.with_borrow(Vec::len) > 3
    };
    let peer = Peer::new(|_| {});
    send(&get(1));
    peer.stream(0).set_on_writable(Some(handler), null_mut());
    EVENTS.take();
    send(&window_update(1, 1));
    assert_eq!(EVENTS.take(), ["writable"]);
}

#[test]
fn nothing_is_read_or_timed_after_the_shutdown() {
    let peer = Peer::new(|stream| {
        server::Socket::shutdown(Socket);
        stream.reset_timeout();
    });
    send(&[get(1), get(3)].concat());
    assert_eq!(EVENTS.take(), ["request", "shutdown"]);
    assert_eq!(TIMEOUTS.take(), [0; 0]);
    assert_eq!(peer.frames(), [""; 0]);
}

#[test]
fn nothing_is_read_after_an_error_of_the_connection() {
    let peer = Peer::new(log_body);
    send(&post(1));
    ROOM.set(0);
    HOLDS_BYTES_BACK.set(true);
    TIMEOUTS.take();
    send(&frame(PING, 0, 1, &[0; 8]));
    ROOM.set(100);
    send(&frame(DATA, END_STREAM, 1, b"x"));
    assert_eq!(EVENTS.take(), ["request", "shutdown", "close Normally"]);
    assert_eq!(TIMEOUTS.take(), [0; 0]);
    assert_eq!(peer.frames(), ["GOAWAY 1 1"]);
}

#[test]
fn a_connection_that_comes_after_the_stop_gets_one_stream() {
    let peer = Peer::new(|stream| stream.end(b""));
    let late = CONNECTION.take();
    assert_eq!(close_idle(&peer, false), 0);
    assert!(!peer.server.is_stopping());
    assert_eq!(close_idle(&peer, true), 0);
    assert_eq!(close_idle(&peer, false), 0);
    CONNECTION.set(late);
    send(&frame(PING, 0, 0, &[0; 8]));
    assert_eq!(TIMEOUTS.take(), [0; 0]);
    send(&[get(1), get(3)].concat());
    assert_eq!(
        peer.frames(),
        ["6 0 1 8", "GOAWAY 1 0", "HEADERS 1 5 200 0"]
    );
    assert_eq!(EVENTS.take(), ["request", "close Lingering"]);
}

#[test]
fn the_size_of_a_body_is_limited() {
    const EXPECT: &[u8] = b"\x0f\x14\x0c100-Continue";
    let declares = |len: &[u8]| {
        let block = [GET, b"\x0f\x0d", &[len.len() as u8], len, EXPECT].concat();
        frame(HEADERS, END_HEADERS, 1, &block)
    };
    let accept = |stream: &Stream| {
        stream.set_on_aborted(
            Some(|stream, _| {
                let is_too_large = stream.state().contains(State::REQUEST_BODY_TOO_LARGE);
                log(format!("aborted {is_too_large}"));
            }),
            null_mut(),
        );
        if stream.accept_request_body() {
            log_body(stream);
        }
    };
    for (len, frames) in [
        (&b"4"[..], &["HEADERS 1 4 100"][..]),
        (b"5", &["HEADERS 1 5 413", "RST_STREAM 1 0"]),
        (&[b'9'; 18], &["HEADERS 1 5 413", "RST_STREAM 1 0"]),
        (&[b'0'; 19], &["RST_STREAM 1 1"]),
        (b"", &["RST_STREAM 1 1"]),
        (b"+1", &["RST_STREAM 1 1"]),
    ] {
        let peer = Peer::new(accept);
        send(&declares(len));
        assert_eq!(peer.frames(), frames);
    }

    for (flags, has_begun, frames) in [
        (0, false, &["HEADERS 1 5 413", "RST_STREAM 1 0"][..]),
        (END_STREAM, false, &["HEADERS 1 5 413"]),
        (0, true, &["RST_STREAM 1 2"]),
    ] {
        let peer = Peer::new(accept);
        send(&[post(1), frame(DATA, 0, 1, b"ab"), frame(DATA, 0, 1, b"cd")].concat());
        if has_begun {
            peer.stream(0).write_status(b"200");
        }
        send(&frame(DATA, flags, 1, b"e"));
        assert_eq!(peer.frames(), frames);
        assert_eq!(
            EVENTS.take(),
            ["request", "body ab false", "body cd false", "aborted true"]
        );
    }

    let _peer = Peer::new(log_body);
    send(&[post(1), frame(DATA, END_STREAM, 1, b"abcde")].concat());
    assert_eq!(EVENTS.take(), ["request", "body abcde true"]);
}

#[test]
fn the_body_that_is_sent_decides_its_length() {
    let peer = Peer::new(|stream| {
        for name in ["Content-Length", "connection", "TE", "upgrade", "a"] {
            stream.write_header(name.as_bytes(), b"7");
        }
        stream.end(b"x");
    });
    send(&get(1));
    assert_eq!(peer.frames(), ["HEADERS 1 4 200 7 1", "DATA 1 1 1"]);

    drop(peer);
    let peer = Peer::new(|stream| {
        stream.write_header_int(b"Content-Length", 7);
        stream.end(b"");
    });
    send(&get(1));
    assert_eq!(peer.frames(), ["HEADERS 1 5 200 7"]);
}

#[test]
fn resets_are_rationed() {
    let peer = Peer::new(|_| {});
    let mut ids = (1..).step_by(2);
    let mut reset = |count| {
        for id in ids.by_ref().take(count) {
            send(&[get(id), frame(RST_STREAM, 0, id, &[0, 0, 0, 8])].concat());
        }
        peer.frames().len()
    };
    NOW.set(NOW.get() + Duration::from_secs(5));
    assert_eq!(reset(1000), 0);
    NOW.set(NOW.get() + Duration::from_secs(2));
    assert_eq!(reset(66), 0);
    assert_eq!(reset(1), 1);
}

#[test]
fn answers_that_nobody_reads_are_limited() {
    let pings = |count| frame(PING, 0, 0, &[0; 8]).repeat(count);
    let (limit, _peer) = ((1 << 20) / 17, Peer::new(|_| {}));
    ROOM.set(0);
    send(&pings(limit));
    make_room(limit * 17);
    send(&pings(limit));
    make_room(limit * 17 - 1);
    send(&pings(1));
    assert_eq!(EVENTS.take(), [""; 0]);
    send(&pings(1));
    assert_eq!(EVENTS.take(), ["shutdown", "close Normally"]);
}

#[test]
fn only_the_last_resets_are_remembered() {
    for (resets, last_frame) in [(256, "RST_STREAM 511 0"), (257, "GOAWAY 1 5")] {
        let peer = Peer::new(|stream| stream.end(b""));
        for id in (1..).step_by(2).take(resets) {
            send(&post(id));
        }
        send(&frame(DATA, 0, 1, b"x"));
        assert_eq!(peer.frames().last().unwrap(), last_frame);
    }
}

#[test]
fn limits_of_a_header_block() {
    let fields = |count: usize| [GET, &b"\0\x01a\0".repeat(count - 4)].concat();
    let sized = |size: usize| {
        let len = size - 59 - 127;
        let len_bytes = [
            127,
            len as u8 | 128,
            (len >> 7) as u8 | 128,
            (len >> 14) as u8,
        ];
        [GET, b"\0\x01a", &len_bytes, &vec![b'v'; len + 127]].concat()
    };
    for (block, fragment_len, answer) in [
        (fields(200), 16384, "HEADERS 1 5 200 0"),
        (fields(201), 16384, "HEADERS 1 5 431 0"),
        (fields(400), 16384, "HEADERS 1 5 431 0"),
        (fields(401), 16384, "GOAWAY 0 11"),
        (sized(16384), 16384, "HEADERS 1 5 200 0"),
        (sized(16385), 16384, "HEADERS 1 5 431 0"),
        (sized(32768), 16384, "HEADERS 1 5 431 0"),
        (sized(32769), 16384, "GOAWAY 0 11"),
        ([GET, &b"\x90".repeat(27)].concat(), 1, "HEADERS 1 5 200 0"),
        ([GET, &b"\x90".repeat(28)].concat(), 1, "GOAWAY 0 11"),
    ] {
        let peer = Peer::new(|stream| stream.end(b""));
        let mut fragments = block.chunks(fragment_len).enumerate().peekable();
        let mut frames = Vec::new();
        while let Some((index, fragment)) = fragments.next() {
            let (kind, flags) = match index {
                0 => (HEADERS, END_STREAM),
                _ => (CONTINUATION, 0),
            };
            let is_last = fragments.peek().is_none();
            let flags = flags | if is_last { END_HEADERS } else { 0 };
            frames.extend(frame(kind, flags, 1, fragment));
        }
        send(&frames);
        assert_eq!(peer.frames(), [answer]);
    }
}
