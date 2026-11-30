//! What the central directory says about an entry.

use std::borrow::Cow;

use bun_core::{S, strings};

use crate::format::{
    CentralRecord, DOS_DIRECTORY, DOS_VOLUME_LABEL, Field, LocalRecord, flag, host, take_bytes,
};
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
            None => self.fallback_name(),
        }
    }

    /// Whether all who look at the extra fields come to the same [`name`](Self::name).
    pub fn has_one_name(&self) -> bool {
        extra::has_one_name(self.extra, self.name, self.record.flags)
    }

    /// Like [`name`](Self::name), to those who do not look at the extra fields.
    pub fn fallback_name(&self) -> Result<Cow<'a, [u8]>, Problem> {
        self.decode(self.name)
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

    fn is_marked_as_directory_or(&self, dos_attributes: u32) -> bool {
        match self.unix_mode() & S::IFMT {
            0 => self.record.external_attributes & (DOS_DIRECTORY | dos_attributes) != 0,
            file_type => file_type == S::IFDIR,
        }
    }

    pub(crate) fn has_one_type(&self, local_extra: &[u8], size: u64) -> bool {
        let is_symlink = self.unix_mode() & S::IFMT == S::IFLNK;
        let in_fields = extra::unix_modes(self.extra).chain(extra::unix_modes(local_extra));
        // Some take the attributes for those of Unix whatever the host is.
        let mut all = (in_fields.map(u32::from)).chain([self.record.external_attributes >> 16]);
        all.all(|mode| match mode & S::IFMT {
            S::IFDIR => size == 0 && !is_symlink,
            file_type => (file_type == S::IFLNK) == is_symlink,
        })
    }

    pub(crate) fn has_contents_without_file(&self, size: u64, compressed_size: u64) -> bool {
        let name = self.unicode_path().unwrap_or(self.name);
        let last = match strings::last_index_of_any(name, b"/\\") {
            // The second half of a character in Shift JIS, GBK or Big5.
            _ if matches!(name, [.., 0x81..=0xff, b'\\']) && !strings::is_valid_utf8(name) => name,
            Some(at) => name.split_at(at + 1).1,
            None => name,
        };
        let has_slash = self.name.last() == Some(&b'/');
        // DEFLATE makes 2 bytes of nothing, and more of anything. With a slash, it would take another entry to be seen.
        let nothing = if has_slash { LocalRecord::LEN } else { 2 };
        (size != 0 || compressed_size > nothing as u64)
            && (has_slash
                || matches!(last, b"" | b"." | b"..")
                || self.is_marked_as_directory_or(DOS_VOLUME_LABEL))
    }

    pub(crate) fn kind(&self, size: u64) -> EntryKind {
        let last = self.unicode_path().unwrap_or(self.name).last();
        let is_marked = self.is_marked_as_directory_or(0);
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
