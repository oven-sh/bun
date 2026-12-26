//! The protocol engine of `node:http2`, for `sessions.js` of `packages/bun-static/runtime/system`.
//! Nothing here calls the program: what the peer's frames mean is returned as a list of events.

use core::cell::{Cell, RefCell};
use core::ffi::c_void;
use std::collections::VecDeque;
use std::rc::{Rc, Weak};

use bun_core::ffi::FfiSlice;
use bun_hpack::Indexing;
use bun_http_types::h2::frame::{
    CONNECTION_PREFACE, ErrorCode, FRAME_HEADER_SIZE, FrameHeader, FrameType, MAX_STREAM_ID, flags,
    unparsed_rest,
};
use bun_http_types::h2::header_block::HeaderFields;
use bun_http_types::h2::settings::{ENTRY_SIZE, SettingId, Settings};
use bun_http_types::h2::stream::{Event as StreamEvent, State};

use super::static_results::{Item, Results};
use crate::api::h2::connection::{Connection, FeedEnd, Role, Sink};
use crate::api::h2::field_checks::Section;
use crate::api::h2::stream::{PaddingStrategy, RequestMethod, ResetBy, Stream, update};

const MAX_DATA_LEN: usize = 16384 - FRAME_HEADER_SIZE - 1;
const PRIORITY_SPEC_LEN: usize = 5;

/// Each is followed by two numbers and a third item.
enum Event {
    Error,
    InvalidFrames,
    LocalSettings,
    RemoteSettings,
    CustomSetting,
    Ping,
    GoAway,
    Window,
    AltSvc,
    Origin,
    Open,
    Promise,
    Headers,
    Data,
    End,
    Reset,
    Rejected,
}

#[derive(Default)]
struct Session {
    engine: Connection,
    input: Cell<Vec<u8>>,
    input_used: Cell<usize>,
    output: RefCell<Vec<u8>>,
    fields: RefCell<HeaderFields>,
    frames_sent: Cell<u64>,
    max_block_len: Cell<u32>,
    /// The streams whose data waits for their own window.
    stalled: RefCell<VecDeque<Weak<Stream>>>,
}

/// One call from the program.
struct Call<'a> {
    session: &'a Session,
    engine: &'a Connection,
    results: &'a Results,
    has_events: Cell<bool>,
    buffered_output: Cell<usize>,
}

fn padding_strategy(value: u32) -> PaddingStrategy {
    match value {
        1 => PaddingStrategy::Aligned,
        2 => PaddingStrategy::Max,
        _ => PaddingStrategy::None,
    }
}

impl Call<'_> {
    fn add(&self, item: Item, number: f64, bytes: &[u8]) {
        self.results.add(item, number, bytes);
    }

    fn numbers(&self, numbers: &[u32]) {
        for &number in numbers {
            self.add(Item::Number, number.into(), b"");
        }
    }

    fn begin_event(&self, event: Event, a: impl Into<f64>, b: u32) {
        self.has_events.set(true);
        for number in [(event as u32).into(), a.into(), b.into()] {
            self.add(Item::Number, number, b"");
        }
    }

    fn event(&self, event: Event, a: u32, b: u32) {
        self.begin_event(event, a, b);
        self.numbers(&[0]);
    }

    fn event_with_bytes(&self, event: Event, a: impl Into<f64>, b: u32, bytes: &[u8]) {
        self.begin_event(event, a, b);
        self.add(Item::Bytes, 0.0, bytes);
    }

    fn settings_event(&self, event: Event, settings: &Settings) {
        self.begin_event(event, 0, 0);
        let values = [
            settings.header_table_size,
            settings.enable_push.into(),
            settings.max_concurrent_streams,
            settings.initial_window_size,
            settings.max_frame_size,
            settings.max_header_list_size,
            settings.enable_connect_protocol.into(),
        ];
        self.numbers(&values);
        self.add(Item::Group, values.len() as f64, b"");
    }

    /// The keys are indexes of `OPTIONS`.
    fn configure(&self, key: u32, value: u32, more: u32) {
        let engine = self.engine;
        match key {
            0 => engine.max_session_memory.set((value.max(1) as usize) << 20),
            1 => engine.max_header_list_pairs.set(value.max(4)),
            2 => engine.max_settings.set(value.max(1)),
            3 => engine.max_invalid_frames.set(value),
            4 => engine.padding_strategy.set(padding_strategy(value)),
            5 => self.session.max_block_len.set(value),
            6 => engine.strict_field_whitespace.set(value != 0),
            _ => engine.set_stream_reset_limit(value.max(1), more.max(1)),
        }
    }

    /// The first `count` entries are the standard ones. The limits of the first frame hold at once.
    fn send_settings(&self, payload: &[u8], count: u32, is_first: bool) {
        let engine = self.engine;
        let (mut settings, mut has_table_size) = (engine.local_settings.get(), false);
        let entries = payload.as_chunks::<ENTRY_SIZE>().0;
        for &[high, low, value @ ..] in entries.iter().take(count as usize) {
            if let Some(id) = SettingId::from_u16(u16::from_be_bytes([high, low])) {
                has_table_size |= matches!(id, SettingId::HeaderTableSize);
                settings.apply(id, u32::from_be_bytes(value));
            }
        }
        engine.local_settings.set(settings);
        if is_first {
            engine
                .enforced_max_header_list_size
                .set(settings.max_header_list_size);
            engine.enforced_enable_push.set(settings.enable_push);
        }
        engine.note_settings_sent(has_table_size);
        self.write_frame(FrameType::Settings, 0, 0, &[payload]);
    }

    /// Reads until there are events. Returns 1 if it has to be called again, or else the size of what a pause holds back, negated.
    fn receive(&self, is_paused: bool) -> f64 {
        let (mut input, used) = (self.session.input.take(), self.session.input_used.take());
        let end = match is_paused {
            true => used + self.engine.admit_in_pause(&mut input[used..]),
            false => input.len(),
        };
        let mut feed = self.engine.receive(self, &input[used..end]);
        let (used, held) = (used + feed.consumed, input.len() - end);
        if feed.end == FeedEnd::Drained && feed.consumed > 0 && held > 0 {
            feed.end = FeedEnd::Yielded;
        }
        match feed.end {
            FeedEnd::Fatal => {}
            FeedEnd::Drained if used == input.len() => {}
            FeedEnd::Drained => self.session.input.set(unparsed_rest(input, used)),
            FeedEnd::Yielded => {
                self.session.input.set(input);
                self.session.input_used.set(used);
            }
        }
        match feed.end {
            FeedEnd::Yielded => 1.0,
            FeedEnd::Drained if held > 0 => -(held as f64),
            _ => 0.0,
        }
    }

    /// How far it is from `id` to the nearest other id of this side.
    fn step_from(&self, id: u32) -> u32 {
        1 + u32::from(id.is_multiple_of(2) == (self.engine.role.get() == Role::Server))
    }

    fn next_id(&self) -> u32 {
        let last = self.engine.last_stream_id.get();
        last.saturating_add(self.step_from(last))
    }

    /// 0 if the peer allows no more for now, and -1 if the ids are used up.
    fn open_stream(&self) -> i32 {
        let (engine, id) = (self.engine, self.next_id());
        if id > MAX_STREAM_ID {
            return -1;
        }
        let limit = engine.remote_settings.get().max_concurrent_streams;
        if engine.role.get() == Role::Client && engine.streams.open_local() >= limit {
            return 0;
        }
        engine.last_stream_id.set(id);
        engine.insert_stream(id, State::Idle);
        id as i32
    }

    fn describe(&self, id: u32) {
        let engine = self.engine;
        let local = engine.local_settings.get();
        self.numbers(&[
            self.next_id(),
            engine.last_stream_id.get(),
            engine.remote_settings.get().initial_window_size,
            local.header_table_size,
        ]);
        let window = engine.streams.get(id).map(|it| it.recv_window.get().size());
        for number in [
            engine.recv_window.get().size() as f64,
            window.unwrap_or_else(|| local.initial_window_size.into()) as f64,
            engine.frames_received.get() as f64,
            self.session.frames_sent.get() as f64,
        ] {
            self.add(Item::Number, number, b"");
        }
    }

    /// Writes one frame. Returns how many bytes the windows had room for.
    fn send_data(&self, stream: &Stream, data: &[u8], wanted: u8) -> usize {
        let room = MAX_DATA_LEN
            .min(self.engine.send_window.get().available())
            .min(stream.send_window.get().available());
        if room == 0 && !data.is_empty() {
            return 0;
        }
        let (data, rest) = data.split_at(data.len().min(room));
        let end = if rest.is_empty() {
            wanted & flags::END_STREAM
        } else {
            0
        };
        let padding = match wanted & flags::PADDED {
            0 => 0,
            _ => stream.padding_for(data.len(), room.saturating_sub(1)),
        };
        let mut len = data.len();
        if padding == 0 {
            self.write_frame(FrameType::Data, end, stream.id, &[data]);
        } else {
            let parts = [&[padding][..], data, &[0; 255][..padding.into()]];
            self.write_frame(FrameType::Data, end | flags::PADDED, stream.id, &parts);
            len += usize::from(padding) + 1;
        }
        update(&stream.send_window, |window| window.consume(len));
        update(&self.engine.send_window, |window| window.consume(len));
        data.len()
    }

    /// Takes the result of `encodeFields`. The error is 1 for a block over `limit`, and 2 for a field that is too long.
    fn encode(&self, stream: Option<&Stream>, text: &[u8], limit: usize) -> Result<Vec<u8>, i32> {
        let mut fields = HeaderFields::default();
        let mut parts = bun_core::strings::split(text, b"\0");
        while let (Some([mark, name @ ..]), Some(value)) = (parts.next(), parts.next()) {
            fields.push(name, value, *mark == b'!').map_err(|_| 2)?;
        }
        if let Some(stream) = stream {
            stream
                .request_method
                .set(fields.get(b":method").map(RequestMethod::from_method));
        }
        if fields.deflate_bound() + PRIORITY_SPEC_LEN > limit {
            return Err(1);
        }
        if fields
            .iter()
            .any(|(name, value, _)| name.len() + value.len() > bun_hpack::MAX_FIELD_LEN)
        {
            return Err(2);
        }
        let mut block = Vec::with_capacity(fields.deflate_bound());
        self.engine.encoder.with_mut(|encoder| {
            let mut out = encoder.block(&mut block);
            for (name, value, is_sensitive) in fields.iter() {
                out.field(
                    name,
                    value,
                    if is_sensitive {
                        Indexing::Never
                    } else {
                        Indexing::Allowed
                    },
                );
            }
        });
        Ok(block)
    }

    fn write_block(&self, mut kind: FrameType, mut bits: u8, id: u32, mut block: &[u8]) {
        let max_len = self.engine.remote_settings.get().max_frame_size as usize;
        while block.len() > max_len {
            self.write_frame(kind, bits, id, &[&block[..max_len]]);
            (kind, bits, block) = (FrameType::Continuation, 0, &block[max_len..]);
        }
        self.write_frame(kind, bits | flags::END_HEADERS, id, &[block]);
    }

    fn send_headers(
        &self,
        stream: &Stream,
        text: &[u8],
        ends: bool,
        is_final: bool,
    ) -> Result<(), i32> {
        let mut block = self.encode(
            Some(stream),
            text,
            self.session.max_block_len.get() as usize,
        )?;
        let max_len = self.engine.remote_settings.get().max_frame_size as usize;
        let mut bits = if ends { flags::END_STREAM } else { 0 };
        let padding = stream.padding_for(block.len(), max_len - 1);
        if padding != 0 {
            bits |= flags::PADDED;
            block.insert(0, padding);
            block.resize(block.len() + usize::from(padding), 0);
        }
        let _ = self.engine.streams.apply(stream, StreamEvent::SendHeaders);
        stream.sent_final_headers.set(is_final);
        stream.final_headers_end_stream.set(ends);
        self.write_block(FrameType::Headers, bits, stream.id, &block);
        Ok(())
    }

    fn send_trailers(&self, stream: &Stream, text: &[u8]) -> Result<(), i32> {
        let block = self.encode(None, text, self.session.max_block_len.get() as usize)?;
        self.write_block(FrameType::Headers, flags::END_STREAM, stream.id, &block);
        Ok(())
    }

    fn send_promise(&self, stream: &Stream, parent: u32, text: &[u8]) -> Result<(), i32> {
        let block = [
            &stream.id.to_be_bytes()[..],
            &self.encode(None, text, usize::MAX)?,
        ]
        .concat();
        let _ = self
            .engine
            .streams
            .apply(stream, StreamEvent::SendPushPromise);
        self.write_block(FrameType::PushPromise, 0, parent, &block);
        Ok(())
    }

    /// Returns false if it has a window, or is gone.
    fn stall(&self, id: u32) -> bool {
        let stream = self.engine.streams.get(id);
        let Some(stream) = stream.filter(|it| it.send_window.get().available() == 0) else {
            return false;
        };
        let mut stalled = self.session.stalled.borrow_mut();
        if stalled.len() == stalled.capacity() {
            stalled.retain(|it| it.strong_count() > 0);
            let count = stalled.len();
            stalled.reserve(count);
        }
        stalled.push_back(Rc::downgrade(&stream));
        true
    }

    fn next_unstalled(&self) -> Option<u32> {
        let has_window = |it: Rc<Stream>| it.send_window.get().available() > 0;
        let mut stalled = self.session.stalled.borrow_mut();
        let index = stalled
            .iter()
            .position(|it| it.upgrade().is_some_and(has_window))?;
        Some(stalled.remove(index)?.upgrade()?.id)
    }

    /// One that the table has forgotten is closed.
    fn run_on_stream(&self, operation: Operation, id: u32, a: u32, b: u32, bytes: &[u8]) -> i32 {
        let streams = &self.engine.streams;
        let Some(stream) = streams.get(id) else {
            return match operation {
                Operation::State | Operation::End => State::Closed as i32,
                _ => 0,
            };
        };
        let mut result = Ok(());
        match operation {
            Operation::State => return stream.state() as i32,
            Operation::TakesData => return stream.takes_data().into(),
            Operation::End => {
                let event = if a == 0 {
                    StreamEvent::RecvEndStream
                } else {
                    StreamEvent::SendEndStream
                };
                return streams
                    .apply(&stream, event)
                    .unwrap_or_else(|_| stream.state()) as i32;
            }
            Operation::Close => {
                let was_open = streams.close(&stream);
                if was_open && a != 0 {
                    stream.reset.set(Some(ResetBy::Us));
                }
                return was_open.into();
            }
            Operation::Release => return streams.release(&stream).into(),
            Operation::Pause => stream.reading_paused.set(true),
            Operation::Resume => {
                stream.reading_paused.set(false);
                match streams.is_reading() {
                    true => self.engine.queue_replenish(&stream),
                    false => self.engine.replenish_stream(self, &stream),
                }
            }
            Operation::Padding => stream.padding_strategy.set(padding_strategy(a)),
            Operation::Data => {
                let data = bytes.get(a as usize..).unwrap_or_default();
                return self.send_data(&stream, data, b as u8) as i32;
            }
            Operation::Headers => result = self.send_headers(&stream, bytes, a != 0, b != 0),
            Operation::Trailers => result = self.send_trailers(&stream, bytes),
            _ => result = self.send_promise(&stream, a, bytes),
        }
        result.err().unwrap_or(0)
    }

    fn run(&self, operation: Operation, id: u32, a: u32, b: u32, bytes: &[u8]) -> i32 {
        let (session, engine) = (self.session, self.engine);
        match operation {
            Operation::Configure => self.configure(id, a, b),
            Operation::Settings => self.send_settings(bytes, a, b != 0),
            Operation::Feed => {
                let mut input = session.input.take();
                input.extend_from_slice(bytes);
                session.input.set(input);
            }
            Operation::BeginRead => {
                if a == 0 {
                    engine.note_outbound_drained();
                }
                engine.streams.begin_read();
            }
            Operation::Receive => {
                self.buffered_output.set(a as usize);
                self.add(Item::Number, self.receive(b != 0), b"");
            }
            Operation::EndRead => engine.streams.end_read(),
            Operation::Frame => {
                if let Some(kind) = FrameType::from_u8(a as u8) {
                    self.write_frame(kind, 0, id, &[bytes]);
                }
            }
            Operation::GoAway => {
                let last = if id == 0 {
                    engine.last_peer_id.get()
                } else {
                    id
                };
                engine.write_go_away(self, last, ErrorCode(a), bytes);
            }
            Operation::Window => {
                let increment = i64::from(a) - engine.recv_window.get().size();
                if increment > 0 {
                    update(&engine.recv_window, |window| window.grow(increment));
                    engine.send_window_update(self, 0, increment as u32);
                }
            }
            Operation::Open => return self.open_stream(),
            Operation::SkipTo => {
                let before = id.saturating_sub(self.step_from(id));
                update(&engine.last_stream_id, |last| *last = before.max(*last));
            }
            Operation::Describe => self.describe(id),
            Operation::CountOpen => {
                return (engine.streams.open_local() + engine.streams.open_peer()) as i32;
            }
            Operation::OutputSize => {
                return session.output.borrow().len().try_into().unwrap_or(i32::MAX);
            }
            Operation::IsOverMemory => {
                return (a as usize > engine.max_session_memory.get()).into();
            }
            Operation::HasWindow => return (engine.send_window.get().available() > 0).into(),
            Operation::Stall => return self.stall(id).into(),
            Operation::NextUnstalled => return self.next_unstalled().unwrap_or(0) as i32,
            Operation::Clear => engine.streams.clear(),
            _ => return self.run_on_stream(operation, id, a, b, bytes),
        }
        0
    }
}

/// As in `sessions.js`. Those from `State` to `Promise` are about a stream.
#[derive(Clone, Copy, strum::FromRepr)]
#[repr(u8)]
enum Operation {
    Configure,
    Settings,
    Feed,
    BeginRead,
    Receive,
    EndRead,
    Frame,
    GoAway,
    Window,
    Open,
    SkipTo,
    Describe,
    CountOpen,
    OutputSize,
    Clear,
    State,
    TakesData,
    End,
    Close,
    Release,
    Pause,
    Resume,
    Padding,
    Data,
    Headers,
    Trailers,
    Promise,
    IsOverMemory,
    HasWindow,
    Stall,
    NextUnstalled,
}

impl Sink for Call<'_> {
    fn write_frame(&self, kind: FrameType, bits: u8, id: u32, payload: &[&[u8]]) -> bool {
        let len: usize = payload.iter().map(|part| part.len()).sum();
        let mut output = self.session.output.borrow_mut();
        output.reserve((FRAME_HEADER_SIZE + len).max(256));
        output.extend_from_slice(&FrameHeader::new(kind, bits, id, len).to_bytes());
        for part in payload {
            output.extend_from_slice(part);
        }
        update(&self.session.frames_sent, |count| *count += 1);
        true
    }
    fn prepare_write(&self) {}
    fn buffered_output(&self) -> usize {
        self.buffered_output.get()
    }
    fn should_stop(&self) -> bool {
        self.has_events.get()
    }

    fn on_error(&self, code: i32, debug: &[u8]) {
        self.event_with_bytes(Event::Error, code, self.engine.last_stream_id.get(), debug);
    }
    fn on_too_many_invalid_frames(&self) {
        self.event(Event::InvalidFrames, 0, 0);
    }
    fn on_local_settings(&self, settings: &Settings) {
        self.settings_event(Event::LocalSettings, settings);
    }
    fn on_remote_settings(&self, settings: &Settings) {
        self.settings_event(Event::RemoteSettings, settings);
    }
    fn on_remote_custom_setting(&self, id: u16, value: u32) {
        self.event(Event::CustomSetting, id.into(), value);
    }
    fn on_ping(&self, payload: &[u8], is_ack: bool) {
        self.event_with_bytes(Event::Ping, is_ack, 0, payload);
    }
    fn on_go_away(&self, code: u32, last_id: u32, debug: &[u8]) {
        self.event_with_bytes(Event::GoAway, code, last_id, debug);
    }
    fn on_send_window_increased(&self) {
        self.event(Event::Window, 0, 0);
    }
    fn on_altsvc(&self, id: u32, origin: &[u8], value: &[u8]) {
        self.begin_event(Event::AltSvc, id, origin.len() as u32);
        self.add(Item::Latin1, 0.0, &[origin, value].concat());
    }
    fn on_origin(&self, payload: &[u8]) {
        self.event_with_bytes(Event::Origin, 0, 0, payload);
    }

    fn on_stream_open(&self, stream: &Stream) {
        self.event(Event::Open, stream.id, 0);
    }
    fn on_push_promise(&self, _: u32, id: u32) {
        self.event(Event::Promise, id, 0);
    }
    fn on_header(&self, _: u32, name: &[u8], value: &[u8], is_sensitive: bool) {
        if self
            .session
            .fields
            .borrow_mut()
            .push(name, value, is_sensitive)
            .is_err()
        {
            bun_core::out_of_memory();
        }
    }
    fn on_headers_refused(&self) {
        self.session.fields.take();
    }
    fn on_headers_complete(&self, id: u32, bits: u8, section: Section) {
        let fields = self.session.fields.take();
        self.begin_event(Event::Headers, id, bits.into());
        for (name, value, _) in fields.iter() {
            self.add(Item::Latin1, 0.0, name);
            self.add(Item::Latin1, 0.0, value);
        }
        self.add(Item::Group, (2 * fields.len()) as f64, b"");
        self.numbers(&[section.opens_stream().into()]);
        let mut count = 2.0;
        for (name, ..) in fields.iter().filter(|field| field.2) {
            self.add(Item::Latin1, 0.0, name);
            count += 1.0;
        }
        self.add(Item::Group, count, b"");
    }
    fn on_data(&self, id: u32, data: &[u8]) {
        self.event_with_bytes(Event::Data, id, 0, data);
    }
    fn on_stream_end(&self, stream: &Rc<Stream>) {
        self.event(Event::End, stream.id, 0);
    }
    fn on_stream_reset(&self, stream: &Rc<Stream>, code: u32) {
        self.event(Event::Reset, stream.id, code);
    }
    fn on_stream_rejected(&self) {
        self.event(Event::Rejected, 0, 0);
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticH2__new(is_server: bool) -> Box<Session> {
    let mut session = Box::<Session>::default();
    session.max_block_len.set(65536);
    match is_server {
        true => session.engine.role.set(Role::Server),
        false => session
            .output
            .get_mut()
            .extend_from_slice(CONNECTION_PREFACE),
    }
    session
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticH2__free(session: Box<Session>) {
    drop(session);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticH2__run(
    session: &Session,
    operation: u8,
    id: u32,
    a: u32,
    b: u32,
    bytes: &FfiSlice<'_>,
    results: &Results,
) -> i32 {
    let call = Call {
        session,
        engine: &session.engine,
        results,
        has_events: Cell::new(false),
        buffered_output: Cell::new(0),
    };
    Operation::from_repr(operation).map_or(0, |it| call.run(it, id, a, b, bytes.as_slice()))
}

/// Gives away the frames that have been written.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticH2__output(
    session: &Session,
    result: *mut c_void,
    take: extern "C" fn(*mut c_void, FfiSlice<'_>),
) {
    take(result, FfiSlice::new(&session.output.take()));
}
