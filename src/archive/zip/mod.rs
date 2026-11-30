//! Each entry of a zip archive is compressed by itself, so threads share them out.

mod destination;
mod read;
mod write;

pub use destination::{Filter, Verdict, destination_of, folded, resolved};
pub use read::{ReadFile, count_files, extract, is_embedded, read_files};
pub use write::Settings;
pub(crate) use write::write;
