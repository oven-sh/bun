//! The frames of a WebSocket, for `frames.js` of `packages/bun-static/runtime/system`.

use core::cell::RefCell;
use core::ffi::c_void;
use core::mem::MaybeUninit;

use bun_core::ffi::FfiSlice;
use bun_core::strings;
use bun_websocket::deflate::{Compressor, Decompressor, InflateError, Params};
use bun_websocket::frame::{Flags, MAX_CONTROL_PAYLOAD, Opcode, write_unmasked_head};
use bun_websocket::handshake::compute_accept_value;
use bun_websocket::reader::{Failure, Reader, parse_close};

thread_local! {
    static COMPRESSOR: RefCell<Compressor> = RefCell::new(Compressor::shared());
    static DECOMPRESSOR: RefCell<Decompressor> = RefCell::new(Decompressor::shared());
}

/// Gets an opcode or a negated [`Failure::for_ws_package`], a close code, and the payload or the detail.
type OnMessage = extern "C" fn(*mut c_void, i32, u16, FfiSlice<'_>);

/// No string or Buffer could have a longer message. It is only refused once it has arrived.
fn max_payload() -> usize {
    bun_jsc::event_loop::Bun__StaticTier__mostLength()
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Side {
    Client,
    Server,
}

struct Frames {
    reader: Reader,
    side: Side,
    /// Whether it stands for a socket of uWS rather than one of `websocket_client.rs`.
    is_served: bool,
    validates_utf8: bool,
    max_len: u32,
    /// `server_*` is about what this side sends.
    params: Params,
    /// Each is made on first use. The inner `None` stands for the shared one.
    compressor: core::cell::OnceCell<RefCell<Option<Compressor>>>,
    decompressor: core::cell::OnceCell<RefCell<Option<Decompressor>>>,
}

impl Frames {
    fn inflate(&self, payload: &[u8], out: &mut Vec<u8>) -> Result<(), Failure> {
        let own = (self.decompressor).get_or_init(|| Decompressor::dedicated(self.params).into());
        let mut run = |it: &mut Decompressor| {
            it.decompress(payload, out, max_payload().min(self.max_len as usize))
        };
        let result = match &mut *own.borrow_mut() {
            Some(own) => run(own),
            None => DECOMPRESSOR.with_borrow_mut(run),
        };
        result.map_err(|error| match error {
            InflateError::Corrupt => Failure::CompressedData,
            InflateError::TooLarge => Failure::MessageTooBig,
            InflateError::OutOfMemory => Failure::OutOfMemory,
        })
    }

    fn deflate(&self, payload: &[u8], out: &mut Vec<u8>) -> bool {
        let own =
            (self.compressor).get_or_init(|| Compressor::dedicated(self.params, false).into());
        match &mut *own.borrow_mut() {
            Some(own) => own.compress(payload, out),
            None => COMPRESSOR.with_borrow_mut(|shared| shared.compress(payload, out)),
        }
    }

    /// Of several faults of a frame, `websocket_client.rs` reports another than the reader does.
    fn check_header(&self, input: &[u8]) -> Result<(), Failure> {
        let Some((header, is_in_message)) = self.reader.peek_header(input) else {
            return Ok(());
        };
        let len = header.len();
        let is_short = usize::from(len) <= MAX_CONTROL_PAYLOAD;
        Err(match header.opcode() {
            _ if header.rsv() != 0 => Failure::Rsv2Or3,
            _ if header.mask() != (self.side == Side::Server) => Failure::Unmasked,
            Opcode::Continue if !is_in_message => Failure::Continuation,
            opcode @ (Opcode::Text | Opcode::Binary) if is_in_message => {
                Failure::Interleaved(opcode)
            }
            Opcode::Close | Opcode::Ping | Opcode::Pong if !header.final_() => {
                Failure::FragmentedControlFrame
            }
            Opcode::Text | Opcode::Binary
                if header.compressed() && self.params.server_max_window_bits == 0 =>
            {
                Failure::Rsv1
            }
            Opcode::Continue | Opcode::Close | Opcode::Ping | Opcode::Pong
                if header.compressed() =>
            {
                Failure::Rsv1
            }
            Opcode::Continue | Opcode::Text | Opcode::Binary
                if is_short && u32::from(len) > self.max_len =>
            {
                Failure::MessageTooBig
            }
            Opcode::Close | Opcode::Ping | Opcode::Pong if !is_short => {
                Failure::ControlFrameTooBig(len)
            }
            Opcode::Close if len == 1 => Failure::ClosePayload,
            Opcode::Continue | Opcode::Text | Opcode::Binary => return Ok(()),
            Opcode::Close | Opcode::Ping | Opcode::Pong => return Ok(()),
            opcode => Failure::Opcode(opcode),
        })
    }

    fn read(
        &mut self,
        input: &mut &mut [u8],
        report: impl Fn(i32, u16, &[u8]),
    ) -> Result<(), Failure> {
        let mut room = [MaybeUninit::uninit(); MAX_CONTROL_PAYLOAD];
        while !input.is_empty() {
            if !self.is_served {
                self.check_header(input)?;
            }
            let message = match self.side {
                Side::Server => self.reader.read_frame(input, self.max_len, &mut room),
                Side::Client => self
                    .reader
                    .read_frame_as::<false>(input, self.max_len, &mut room),
            };
            let Some(message) = message? else {
                continue;
            };
            let mut inflated = Vec::new();
            let (code, payload) = if message.opcode == Opcode::Close {
                parse_close(&message.payload, self.validates_utf8)?
            } else if message.is_compressed {
                self.inflate(&message.payload, &mut inflated)?;
                (0, &*inflated)
            } else {
                (0, &*message.payload)
            };
            if payload.len() > max_payload() {
                return Err(Failure::MessageTooBig);
            }
            if message.opcode == Opcode::Text
                && self.validates_utf8
                && !strings::is_valid_utf8(payload)
            {
                return Err(Failure::Text);
            }
            report(message.opcode as i32, code, payload);
            break;
        }
        Ok(())
    }
}

/// `deflate` has the fields of [`Params`], or zeros for no compression.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFrames__new(
    is_server: bool,
    is_served: bool,
    validates_utf8: bool,
    max_len: u32,
    deflate: &[u8; 4],
) -> Box<Frames> {
    Box::new(Frames {
        reader: Reader::new(deflate[0] != 0),
        side: if is_server {
            Side::Server
        } else {
            Side::Client
        },
        is_served,
        validates_utf8,
        max_len,
        params: Params {
            server_max_window_bits: deflate[0],
            client_max_window_bits: deflate[1],
            server_no_context_takeover: deflate[2],
            client_no_context_takeover: deflate[3],
        },
        compressor: Default::default(),
        decompressor: Default::default(),
    })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFrames__free(frames: Box<Frames>) {
    drop(frames);
}

/// Reads until it has reported one message or failure. Returns how many bytes are left.
///
/// # Safety
/// `input` is not null and points at `length` bytes that nothing else uses meanwhile.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticFrames__read(
    frames: &mut Frames,
    input: *mut u8,
    length: usize,
    result: *mut c_void,
    on_message: OnMessage,
) -> usize {
    // SAFETY: the caller's contract.
    let mut input = unsafe { core::slice::from_raw_parts_mut(input, length) };
    let report = |kind, code, bytes: &[u8]| on_message(result, kind, code, FfiSlice::new(bytes));
    let Err(failure) = frames.read(&mut input, report) else {
        return input.len();
    };
    fail(frames, failure, result, on_message);
    0
}

fn fail(frames: &mut Frames, failure: Failure, result: *mut c_void, on_message: OnMessage) {
    frames.reader = Reader::new(false);
    let (kind, detail) = failure.for_ws_package();
    let detail = detail.map(|number| number.to_string()).unwrap_or_default();
    let detail = FfiSlice::new(detail.as_bytes());
    on_message(result, -kind, failure.close().0, detail);
}

/// Reports a failure in place of a message that there is no memory for.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFrames__refuse(
    frames: &mut Frames,
    result: *mut c_void,
    on_message: OnMessage,
) {
    fail(frames, Failure::OutOfMemory, result, on_message);
}

/// `on_frame` gets the head and the payload, without a mask.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFrames__write(
    frames: &Frames,
    payload: FfiSlice<'_>,
    opcode: u8,
    is_final: bool,
    compresses: bool,
    result: *mut c_void,
    on_frame: extern "C" fn(*mut c_void, FfiSlice<'_>, FfiSlice<'_>),
) {
    let (payload, mut deflated) = (payload.as_slice(), Vec::new());
    let (payload, flags) = match is_final {
        false => (payload, Flags::None),
        true if compresses && !payload.is_empty() && frames.deflate(payload, &mut deflated) => {
            (&*deflated, Flags::FinalCompressed)
        }
        true => (payload, Flags::Final),
    };
    let opcode = Opcode::from_raw(opcode).unwrap_or(Opcode::Binary);
    let mut head = [MaybeUninit::uninit(); 10];
    let (head, _) = write_unmasked_head(&mut head, opcode, payload.len(), flags);
    on_frame(result, FfiSlice::new(head), FfiSlice::new(payload));
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticFrames__acceptValue(key: FfiSlice<'_>, out: &mut MaybeUninit<[u8; 28]>) {
    out.write(compute_accept_value(key.as_slice()));
}
