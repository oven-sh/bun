//! The ZIP format without I/O. Section numbers are those of PKWARE's APPNOTE.TXT 6.3.10.
#![forbid(unsafe_code)]
// Archives come from anywhere and a panic aborts the process.
#![deny(
    clippy::indexing_slicing,
    clippy::unwrap_used,
    clippy::expect_used,
    clippy::panic,
    clippy::unreachable
)]
#![warn(unused_must_use)]
#![feature(allocator_ext)]
// `#[optimize(size)]` is for what is large, and not where the time goes.

mod archive;
mod cipher;
mod code_page;
mod compress;
mod contents;
mod deflate64;
mod end;
mod error;
mod extra;
mod format;
mod header;
mod source;
mod text;
mod time;
mod writer;

pub use archive::{Archive, Entry};
pub use cipher::Encryption;
pub use code_page::CodePage;
pub use compress::{Compression, Compressor, PART_LEN, Sum, ZstdStream, size_limit};
pub use contents::{Checksum, Contents, Limit, Progress, Reader};
pub use error::{Error, Kind, Problem, Result};
pub use format::method;
pub use header::{EntryKind, Header};
pub use source::Source;
pub use text::{Decode, decode as decode_comment, decode_name};
pub use time::{DosTime, Modified};
pub use writer::{Directory, Member, NewEntry, Sizes};

#[inline(never)]
fn append(out: &mut Vec<u8>, bytes: &[u8]) -> Result<(), Problem> {
    out.try_reserve(bytes.len())?;
    out.extend_from_slice(bytes);
    Ok(())
}
