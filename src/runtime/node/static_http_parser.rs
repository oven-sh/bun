//! The parsers of HTTP, for `http.js` and `connections.js` of `packages/bun-static/runtime/system`.

use core::ffi::c_void;

use bun_http1::message::{Eof, Event, Lenient, MessageKind, MessageParser, ParseError};
use bun_http1::request::{
    Connection, Outcome, Request, RequestOptions, RequestParser, parse_trailers, read,
};

use crate::server::node_http_response::capture_headers;

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticHTTP__new(
    lenient: u32,
    max_header_size: u32,
    is_of_server: bool,
) -> Box<MessageParser> {
    Box::new(MessageParser::new(
        match is_of_server {
            true => MessageKind::Request,
            false => MessageKind::Response,
        },
        Lenient::from_bits_truncate(lenient),
        max_header_size.into(),
    ))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticHTTP__free(parser: Box<MessageParser>) {
    drop(parser);
}

/// Does one of the operations that `http.js` lists. `add` gets each result: Latin-1 text, or null and a number.
///
/// # Safety
/// `input` is not null and points at `length` bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticHTTP__step(
    parser: &mut MessageParser,
    operation: u32,
    input: *const u8,
    length: usize,
    max_fields: u32,
    results: *mut c_void,
    add: extern "C" fn(*mut c_void, *const u8, usize),
) {
    // SAFETY: the caller's contract.
    let input = unsafe { core::slice::from_raw_parts(input, length) };
    let text = |text: &[u8]| add(results, text.as_ptr(), text.len());
    let event = |name: &str, numbers: &[usize]| {
        text(name.as_bytes());
        for &number in numbers {
            add(results, core::ptr::null(), number);
        }
    };
    let fail = |parser: &MessageParser, error: ParseError, consumed: usize| {
        let name = if parser.is_upgrade() { "done" } else { "error" };
        event(name, &[consumed]);
        text(error.code().as_bytes());
        text(error.reason().as_bytes());
    };
    let fields = |parser: &MessageParser| {
        for (name, value) in parser.fields(input) {
            text(name);
            text(value);
        }
    };
    match operation {
        1 => parser.skip_body(),
        2 => parser.switch_protocol(),
        3 => {
            parser.abort(&[], ParseError::Callback);
            return;
        }
        4 => {
            return match parser.finish() {
                Eof::Ignored => event("done", &[]),
                Eof::CutsMessageShort => fail(parser, ParseError::UnexpectedEof, 0),
                Eof::CompletesMessage => event("end", &[]),
            };
        }
        5 => return parser.pause(),
        6 => return parser.resume(),
        _ => {}
    }
    if let Some(error) = parser.error() {
        return fail(parser, error, length);
    }
    match parser.advance(input) {
        Event::MessageBegin => event("begin", &[]),
        Event::FieldLimitNeeded if max_fields > 0 => parser.set_max_fields(max_fields.into()),
        Event::FieldLimitNeeded => {}
        Event::FieldsFull => {
            event("fields", &[]);
            fields(parser);
        }
        Event::HeadComplete => {
            let (major, minor) = parser.version();
            let numbers = [
                major.into(),
                minor.into(),
                match parser.kind() {
                    MessageKind::Request => parser.method().into(),
                    MessageKind::Response => parser.status_code().into(),
                },
                parser.is_upgrade().into(),
                parser.should_keep_alive().into(),
            ];
            event("head", &numbers);
            text(parser.start_line_text(input));
            fields(parser);
            parser.clear_fields();
        }
        Event::Body(range) => event("body", &[range.start, range.end]),
        Event::DoneInBody(start) => event("rest", &[start, length]),
        Event::MessageComplete => {
            event("end", &[]);
            fields(parser);
        }
        Event::Done(consumed) => event("done", &[consumed]),
        Event::Failed(error, consumed) => fail(parser, error, consumed),
    }
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticHTTP__newForServer(default_header_size: u32) -> Box<RequestParser> {
    Box::new(RequestParser::new(default_header_size as usize))
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticHTTP__freeForServer(parser: Box<RequestParser>) {
    drop(parser);
}

#[derive(Clone, Copy)]
enum RequestEvent {
    Head,
    Body,
    End,
    Done,
}

/// Lists what the parser of Bun's servers finds, up to the end of one request.
struct Recorder<'a> {
    parser: &'a mut RequestParser,
    input: &'a [u8],
    is_lenient: bool,
    /// With more, they are passed as one text. That costs another copy if they are read.
    max_separate_fields: usize,
    results: *mut c_void,
    add: extern "C" fn(*mut c_void, *const u8, usize),
}

impl Recorder<'_> {
    /// Adds the event, the number of its facts, and those.
    fn event(&self, event: RequestEvent, numbers: &[usize], texts: &[&[u8]]) {
        let start = [event as usize, numbers.len() + texts.len()];
        for &number in start.iter().chain(numbers) {
            (self.add)(self.results, core::ptr::null(), number);
        }
        for text in texts {
            (self.add)(self.results, text.as_ptr(), text.len());
        }
    }
}

impl Connection for &mut Recorder<'_> {
    fn parser(&mut self) -> &mut RequestParser {
        self.parser
    }

    fn on_request(self, request: &Request<'_>) -> Option<Self> {
        let numbers = [
            capture_headers(request).1.bits() as usize,
            request.is_http_1_0().into(),
            self.parser.is_closing.into(),
            (request.content_length().unwrap_or(0) > 0).into(),
            request.has_transfer_encoding().into(),
            request.after_head().len(),
        ];
        if request.fields().len() <= self.max_separate_fields {
            let mut texts = Vec::with_capacity(32);
            texts.extend([request.method(), request.target()]);
            texts.extend(request.fields().flat_map(|field| [field.name, field.value]));
            self.event(RequestEvent::Head, &numbers, &texts);
            return Some(self);
        }
        // A string for each takes several times the memory. Not even a lenient value has a line feed.
        // The form is that of `joinedFields` in responses.js.
        const LONG_VALUE: usize = 512;
        let sizes = request.fields().map(|f| f.name.len() + f.value.len() + 2);
        let mut lines = Vec::with_capacity(sizes.sum());
        let mut texts = vec![request.method(), request.target(), b""];
        for field in request.fields() {
            lines.extend_from_slice(field.name);
            if field.value.len() < LONG_VALUE {
                lines.push(b'\n');
                lines.extend_from_slice(field.value);
            } else {
                lines.extend_from_slice(b":\n");
                texts.push(field.value);
            }
            lines.push(b'\n');
        }
        texts[2] = &lines;
        self.event(RequestEvent::Head, &numbers, &texts);
        Some(self)
    }

    fn on_body(self, data: &[u8], is_last: bool) -> Option<Self> {
        if !data.is_empty() {
            let start = data.as_ptr().addr() - self.input.as_ptr().addr();
            let numbers = [start, start + data.len(), is_last.into()];
            self.event(RequestEvent::Body, &numbers, &[]);
        }
        if !is_last {
            return Some(self);
        }
        let section = self.parser.take_trailers();
        let fields = parse_trailers(&section, self.is_lenient);
        let texts: Vec<_> = fields.iter().flat_map(|f| [f.name, f.value]).collect();
        self.event(RequestEvent::End, &[], &texts);
        None
    }
}

/// Reads on from `start`. `add` is as for `Bun__StaticHTTP__step`.
///
/// # Safety
/// `input` is not null and points at `length` bytes.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticHTTP__readForServer(
    parser: &mut RequestParser,
    input: *const u8,
    length: usize,
    start: usize,
    max_header_size: u32,
    max_headers_count: u32,
    leniency: u32,
    max_separate_fields: u32,
    results: *mut c_void,
    add: extern "C" fn(*mut c_void, *const u8, usize),
) {
    // SAFETY: the caller's contract.
    let input = unsafe { core::slice::from_raw_parts(input, length) };
    let options = RequestOptions {
        max_header_size: max_header_size.into(),
        max_headers_count,
        requires_host: false,
        has_lenient_values: leniency & 1 != 0,
        has_lenient_transfer_encoding: leniency & 2 != 0,
    };
    let mut recorder = Recorder {
        parser,
        input,
        is_lenient: leniency & 3 != 0,
        max_separate_fields: max_separate_fields as usize,
        results,
        add,
    };
    let unread = input.get(start..).unwrap_or_default();
    let (end, error) = match read::<true>(&mut recorder, unread, &options) {
        Outcome::Consumed => (length, 0),
        Outcome::Stopped { consumed } | Outcome::Parked { consumed } => (start + consumed, 0),
        Outcome::Failed(error) => (length, error as usize),
    };
    let numbers = [
        end,
        error,
        recorder.parser.has_partial_head().into(),
        recorder.parser.has_incomplete_body().into(),
        recorder.parser.is_body_until_eof.into(),
    ];
    recorder.event(RequestEvent::Done, &numbers, &[]);
}

/// The code that `fetch` gives an `X509_V_ERR_*`. It knows more of them than `node:tls` does.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticHTTP__nameOfCertificateError(error: i32, length: &mut usize) -> *const u8 {
    let name = bun_http::get_cert_error_from_no(error).name();
    *length = name.len();
    name.as_ptr()
}
