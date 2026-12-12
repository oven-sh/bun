//! Manages the DEFLATE compression and decompression streams for a WebSocket connection.

use bun_core::handle_oom;
use bun_zlib::{Deflater, Inflater, deflate, inflate};

use crate::webcore::websocket::client::Role;
pub(crate) use bun_websocket::deflate::Params;
use bun_websocket::deflate::{
    InflateError, MIN_RAW_DEFLATE_WINDOW_BITS, deflate_message, inflate_message,
};

/// Parent module references this type as `WebSocketDeflate`.
pub(crate) type WebSocketDeflate = PerMessageDeflate;
/// Parent module matches `websocket_deflate::Error::*` against `decompress()`'s
/// error type.
pub(crate) type Error = InflateError;

/// The streams are per connection: with context takeover (the default)
/// each message's back-references reach into the previous message's window.
pub(crate) struct PerMessageDeflate {
    deflater: Box<Deflater>,
    inflater: Inflater,
    compress_no_context_takeover: bool,
    decompress_no_context_takeover: bool,
}

/// Output space reserved up front for one message.
const INFLATE_BUFFER_SIZE: usize = 128 * 1024;

impl PerMessageDeflate {
    /// RFC 7692 names each parameter after the side whose compressor it limits: `server_*`
    /// configures the server's compressor and the client's decompressor.
    pub(crate) fn init(params: Params, role: Role) -> Box<Self> {
        let server = (
            params.server_max_window_bits,
            params.server_no_context_takeover == 1,
        );
        let client = (
            params.client_max_window_bits,
            params.client_no_context_takeover == 1,
        );
        let (ours, theirs) = match role {
            Role::Server => (server, client),
            Role::Client => (client, server),
        };

        let compress_window_bits = ours
            .0
            .clamp(MIN_RAW_DEFLATE_WINDOW_BITS, Params::MAX_WINDOW_BITS);
        let decompress_window_bits = theirs
            .0
            .clamp(Params::MIN_WINDOW_BITS, Params::MAX_WINDOW_BITS);
        let options = deflate::Options {
            window_bits: compress_window_bits,
            ..Default::default()
        };

        let mut inflater = handle_oom(Inflater::with_window_bits(
            inflate::Container::Raw,
            decompress_window_bits,
        ));
        if theirs.1 {
            inflater.end_with_flush();
        }

        Box::new(Self {
            deflater: handle_oom(Deflater::new(deflate::Container::Raw, options)),
            inflater,
            compress_no_context_takeover: ours.1,
            decompress_no_context_takeover: theirs.1,
        })
    }

    /// Inflate one message onto `out`, failing if it exceeds `max_len` bytes.
    pub(crate) fn decompress(
        &mut self,
        in_buf: &[u8],
        out: &mut Vec<u8>,
        max_len: usize,
    ) -> Result<(), InflateError> {
        out.try_reserve_exact(INFLATE_BUFFER_SIZE)
            .map_err(|_| InflateError::OutOfMemory)?;

        let has_ended = inflate_message(&mut self.inflater, in_buf, out, max_len)?;
        if has_ended || self.decompress_no_context_takeover {
            self.inflater.reset_and_wait();
        }
        Ok(())
    }

    pub(crate) fn compress(&mut self, in_buf: &[u8], out: &mut Vec<u8>) -> bun_zlib::Result<()> {
        deflate_message(&mut self.deflater, in_buf, out)?;
        if self.compress_no_context_takeover {
            self.deflater.reset();
        }
        Ok(())
    }
}
