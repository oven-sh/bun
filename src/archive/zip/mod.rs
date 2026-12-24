//! Each entry of a zip archive is compressed by itself, so threads share them out.

mod read;
mod write;

pub use read::{ReadFile, ReadOptions, count_files, extract, is_embedded, read_files};
pub use write::Settings;
pub(crate) use write::write;
