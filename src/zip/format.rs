//! The fixed part of each record, for reading and for writing.

use crate::{Problem, append};

/// 4.4.5
pub mod method {
    pub const STORE: u16 = 0;
    pub const DEFLATE: u16 = 8;
    pub const DEFLATE64: u16 = 9;
    pub const ZSTD: u16 = 93;
    /// What APPNOTE.TXT 6.3.7 assigned to it.
    pub const ZSTD_DEPRECATED: u16 = 20;
    /// The method is in an extra field.
    pub(crate) const AES: u16 = 99;
}

/// 4.4.4
pub(crate) mod flag {
    pub(crate) const ENCRYPTED: u16 = 1 << 0;
    pub(crate) const DESCRIPTOR: u16 = 1 << 3;
    pub(crate) const PATCH_DATA: u16 = 1 << 5;
    pub(crate) const STRONG_ENCRYPTION: u16 = 1 << 6;
    pub(crate) const UTF8: u16 = 1 << 11;
    pub(crate) const MASKED_LOCAL_HEADER: u16 = 1 << 13;
    pub(crate) const ANY_ENCRYPTION: u16 = ENCRYPTED | STRONG_ENCRYPTION | MASKED_LOCAL_HEADER;
}

/// 4.4.2.2
pub(crate) mod host {
    pub(crate) const UNIX: u8 = 3;
    pub(crate) const OS_X: u8 = 19;
}

/// 4.4.3.2
pub(crate) mod version {
    pub(crate) const DEFLATE: u16 = 20;
    pub(crate) const ZIP64: u16 = 45;
    pub(crate) const ZSTD: u16 = 63;
}

/// 4.4.15: the low byte has the attributes of MS-DOS.
pub(crate) const DOS_READ_ONLY: u32 = 0x01;
pub(crate) const DOS_VOLUME_LABEL: u32 = 0x08;
pub(crate) const DOS_DIRECTORY: u32 = 0x10;

/// In a field whose value is in a Zip64 record.
pub(crate) const SEE_ZIP64_16: u16 = u16::MAX;
pub(crate) const SEE_ZIP64_32: u32 = u32::MAX;

/// Where writers that do not know Zip64 go on counting at 0.
pub(crate) const WRAP: u64 = 1 << 32;

/// DEFLATE makes 2 bytes of nothing, or 5 in a stored block.
pub(crate) const EMPTY_STREAM_LEN: u64 = 5;

/// 4.3.13: it can end the central directory. The length of the rest follows, in 16 bits.
pub(crate) const DIGITAL_SIGNATURE: &[u8; 4] = b"PK\x05\x05";

/// A value that scripts get as a number.
pub(crate) fn safe_integer(value: u64) -> Result<u64, Problem> {
    const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
    match value {
        ..=MAX_SAFE_INTEGER => Ok(value),
        _ => Err(Problem::UnsafeInteger),
    }
}

/// What a field of 32 bits has for `value`.
pub(crate) fn narrow(value: u64) -> u32 {
    u32::try_from(value).unwrap_or(SEE_ZIP64_32)
}

pub(crate) fn needs_zip64(value: u64) -> bool {
    narrow(value) == SEE_ZIP64_32
}

pub(crate) trait Field: Sized {
    fn take(bytes: &mut &[u8]) -> Option<Self>;
}

macro_rules! fields {
    ($($type:ty),*) => {$(
        impl Field for $type {
            #[inline]
            fn take(bytes: &mut &[u8]) -> Option<Self> {
                let (field, rest) = bytes.split_first_chunk()?;
                *bytes = rest;
                Some(Self::from_le_bytes(*field))
            }
        }
    )*};
}
fields!(u8, u16, u32, u64);

/// Returns what is behind it. With `out` an array, all that is left of it is a store.
#[inline(always)]
fn put<const LEN: usize>(out: &mut [u8], field: [u8; LEN]) -> &mut [u8] {
    let (place, rest) = out.split_at_mut(LEN);
    place.copy_from_slice(&field);
    rest
}

macro_rules! records {
    ($($(#[$doc:meta])* $name:ident = $signature:literal { $($field:ident: $type:ty,)* })*) => {$(
        $(#[$doc])*
        #[derive(Debug, Clone, Copy, PartialEq)]
        pub(crate) struct $name {
            $(pub(crate) $field: $type,)*
        }

        impl $name {
            pub(crate) const SIGNATURE: &[u8; 4] = $signature;
            pub(crate) const LEN: usize = Self::SIGNATURE.len() $(+ size_of::<$type>())*;

            pub(crate) fn write(&self, out: &mut Vec<u8>) -> Result<(), Problem> {
                let mut bytes = [0; Self::LEN];
                let rest = put(&mut bytes, *Self::SIGNATURE);
                $(let rest = put(rest, self.$field.to_le_bytes());)*
                debug_assert!(rest.is_empty());
                append(out, &bytes)
            }
        }

        impl Field for $name {
            #[inline]
            fn take(bytes: &mut &[u8]) -> Option<Self> {
                let mut rest = bytes.strip_prefix(Self::SIGNATURE)?;
                let record = Self { $($field: Field::take(&mut rest)?,)* };
                *bytes = rest;
                Some(record)
            }
        }
    )*};
}

records! {
    /// 4.3.7
    LocalRecord = b"PK\x03\x04" {
        version_needed: u16,
        flags: u16,
        method: u16,
        time: u16,
        date: u16,
        crc32: u32,
        compressed_size: u32,
        size: u32,
        name_len: u16,
        extra_len: u16,
    }
    /// 4.3.9
    Descriptor = b"PK\x07\x08" {
        crc32: u32,
        compressed_size: u32,
        size: u32,
    }
    Descriptor64 = b"PK\x07\x08" {
        crc32: u32,
        compressed_size: u64,
        size: u64,
    }
    /// 4.3.12
    CentralRecord = b"PK\x01\x02" {
        made_by: u16,
        version_needed: u16,
        flags: u16,
        method: u16,
        time: u16,
        date: u16,
        crc32: u32,
        compressed_size: u32,
        size: u32,
        name_len: u16,
        extra_len: u16,
        comment_len: u16,
        disk: u16,
        internal_attributes: u16,
        external_attributes: u32,
        local_offset: u32,
    }
    /// 4.3.14
    End64Record = b"PK\x06\x06" {
        rest_len: u64,
        made_by: u16,
        version_needed: u16,
        disk: u32,
        directory_disk: u32,
        count_on_disk: u64,
        count: u64,
        directory_len: u64,
        directory_offset: u64,
    }
    /// 4.3.15
    Locator = b"PK\x06\x07" {
        disk: u32,
        offset: u64,
        disks: u32,
    }
    /// 4.3.16
    EndRecord = b"PK\x05\x06" {
        disk: u16,
        directory_disk: u16,
        count_on_disk: u16,
        count: u16,
        directory_len: u32,
        directory_offset: u32,
        comment_len: u16,
    }
}

impl End64Record {
    /// What `rest_len` does not count.
    pub(crate) const START_LEN: usize = Self::SIGNATURE.len() + size_of::<u64>();
}

/// The record that `bytes` has at `at`.
pub(crate) fn record_at<R: Field>(bytes: &[u8], at: usize) -> Option<R> {
    R::take(&mut bytes.get(at..)?)
}

pub(crate) fn take_bytes<'a>(bytes: &mut &'a [u8], len: u16) -> Option<&'a [u8]> {
    let (taken, rest) = bytes.split_at_checked(len.into())?;
    *bytes = rest;
    Some(taken)
}
