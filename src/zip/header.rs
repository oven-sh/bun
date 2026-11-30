//! What the central directory says about an entry.

use std::borrow::Cow;

use bun_core::S;

use crate::format::{CentralRecord, DOS_DIRECTORY, Field, flag, host, take_bytes};
use crate::time::{self, DosTime, Modified};
use crate::{Problem, extra, text};

/// What to make of an entry in a file system.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Directory,
    /// To what it contains.
    Symlink,
}

#[derive(Debug, Clone, Copy)]
pub struct Header<'a> {
    pub(crate) record: CentralRecord,
    pub(crate) name: &'a [u8],
    pub(crate) extra: &'a [u8],
    pub(crate) comment: &'a [u8],
}

impl<'a> Header<'a> {
    /// The one that `bytes` starts with, and is advanced past.
    pub fn take(bytes: &mut &'a [u8]) -> Result<Self, Problem> {
        let Some(record) = CentralRecord::take(bytes) else {
            let is_short = bytes.len() < CentralRecord::LEN;
            return Err(match is_short {
                true => Problem::CentralOutOfBounds,
                false => Problem::CentralSignature,
            });
        };
        let mut take = |len| take_bytes(bytes, len).ok_or(Problem::CentralOutOfBounds);
        Ok(Self {
            record,
            name: take(record.name_len)?,
            extra: take(record.extra_len)?,
            comment: take(record.comment_len)?,
        })
    }

    pub fn flags(&self) -> u16 {
        self.record.flags
    }

    pub fn method(&self) -> u16 {
        self.record.method
    }

    pub fn crc32(&self) -> u32 {
        self.record.crc32
    }

    pub(crate) fn host(&self) -> u8 {
        (self.record.made_by >> 8) as u8
    }

    /// As it is stored.
    pub fn raw_name(&self) -> &'a [u8] {
        self.name
    }

    pub fn extra(&self) -> &'a [u8] {
        self.extra
    }

    pub(crate) fn unicode_path(&self) -> Option<&'a [u8]> {
        extra::unicode_paths(self.extra, self.name).next()
    }

    fn decode(&self, text: &'a [u8]) -> Result<Cow<'a, [u8]>, Problem> {
        match self.record.flags & flag::UTF8 {
            0 => text::decode(text),
            _ => text::decode_utf8(text),
        }
    }

    /// UTF-8, and otherwise whatever the archive says: it need not be a path, let alone a harmless one.
    pub fn name(&self) -> Result<Cow<'a, [u8]>, Problem> {
        match self.unicode_path() {
            Some(path) => text::decode_utf8(path),
            None => self.decode(self.name),
        }
    }

    /// UTF-8
    pub fn comment(&self) -> Result<Cow<'a, [u8]>, Problem> {
        self.decode(self.comment)
    }

    /// `st_mode`, or 0 if the entry is from a system that has none.
    pub fn unix_mode(&self) -> u32 {
        match self.host() {
            host::UNIX | host::OS_X => self.record.external_attributes >> 16,
            _ => 0,
        }
    }

    pub(crate) fn kind(&self, size: u64) -> EntryKind {
        let last = self.unicode_path().unwrap_or(self.name).last();
        let is_marked = match self.unix_mode() & S::IFMT {
            0 => self.record.external_attributes & DOS_DIRECTORY != 0,
            file_type => file_type == S::IFDIR,
        };
        if last == Some(&b'/') || (size == 0 && (is_marked || last == Some(&b'\\'))) {
            EntryKind::Directory
        } else if self.unix_mode() & S::IFMT == S::IFLNK {
            EntryKind::Symlink
        } else {
            // `zip` records the mode of the pipe that it read from.
            EntryKind::File
        }
    }

    /// Some writers have the precise time in the local header only.
    pub fn modified(&self, local_extra: &[u8]) -> Modified {
        let CentralRecord { time, date, .. } = self.record;
        time::modified(DosTime { time, date }, [self.extra, local_extra])
    }
}
