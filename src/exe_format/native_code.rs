use crate::align_up;
use crate::image::{Architecture, ExecutableFormat};

/// Machine code with data of its own, which lies behind the payload: constants, code and data. Each has whole pages, and none is empty.
#[derive(Copy, Clone)]
pub struct NativeCode<'a> {
    pub bytes: &'a [u8],
    pub code: u64,
    pub data: u64,
    /// Of the zeros that follow the bytes in memory.
    pub end: u64,
}

pub const fn page_size(format: ExecutableFormat, architecture: Architecture) -> u64 {
    match (format, architecture) {
        (ExecutableFormat::Elf, Architecture::Aarch64) => 0x10000,
        (ExecutableFormat::MachO, _) => 0x4000,
        _ => 0x1000,
    }
}

/// From the length that stands in front of the payload.
pub fn offset_behind_payload(payload_length: u64, page_size: u64) -> u64 {
    align_up(size_of::<u64>() as u64 + payload_length, page_size)
}
