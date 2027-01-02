//! The coder of a compression stream for `static_tier/natives/StaticWeb.cpp`, without the engine.

use super::{CodecError, CompressionStreamCoder, Direction, Format};
use crate::webcore::static_tier::{Lent, Results};

/// A negative level stands for the default.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__coderOpen(
    format: u8,
    decompress: bool,
    high_water_mark: usize,
    level: i32,
) -> Option<Box<CompressionStreamCoder>> {
    let direction = if decompress {
        Direction::Decompress
    } else {
        Direction::Compress {
            level: (level >= 0).then_some(level),
        }
    };
    let (format, context) = (Format::from_u8(format)?, bun_jsc::ContextId::NONE);
    CompressionStreamCoder::new(format, direction, high_water_mark.max(1), context).ok()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__coderClose(coder: Option<Box<CompressionStreamCoder>>) {
    drop(coder);
}

/// Gives the output, or the message and the code of an error. Returns whether there is more output.
#[unsafe(no_mangle)]
extern "C" fn Bun__StaticWeb__coderStep(
    coder: &mut CompressionStreamCoder,
    input: &Lent,
    finish: bool,
    out: &Results,
) -> bool {
    let mut output = Vec::new();
    let (message, code): (&str, &[u8]) = match coder.step(input.bytes(), finish, &mut output) {
        Ok(has_more) => {
            out.buffer(&output);
            return has_more;
        }
        Err(CodecError::TrailingJunk) => (
            "Trailing junk found after the end of the compressed stream",
            b"ERR_TRAILING_JUNK_AFTER_STREAM_END",
        ),
        Err(CodecError::OutOfMemory) => ("", b""),
        Err(CodecError::Message(message)) => (message, b""),
        Err(CodecError::Brotli(error)) => ("brotli decode failed", error.code().to_bytes()),
    };
    out.text(message.as_bytes());
    out.text(code);
    false
}
