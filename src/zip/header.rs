//! What the central directory says about an entry.

use std::borrow::Cow;

use bun_core::S;

use crate::format::{
    CentralRecord, DOS_DIRECTORY, DOS_READ_ONLY, DOS_VOLUME_LABEL, EMPTY_STREAM_LEN, Field,
    LocalRecord, flag, host, method, take_bytes,
};
use crate::time::{self, DosTime, Modified};
use crate::{Encryption, Problem, extra, text};

/// What to make of an entry in a file system.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EntryKind {
    File,
    Directory,
    /// To what it contains.
    Symlink,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Header<'a> {
    pub(crate) record: CentralRecord,
    pub(crate) name: &'a [u8],
    pub(crate) extra: &'a [u8],
    pub(crate) comment: &'a [u8],
    /// See [`Archive::decode_names`](crate::Archive::decode_names).
    pub(crate) decoded_name: Option<&'a [u8]>,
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
            decoded_name: None,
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

    fn unicode_name(&self) -> Option<&'a [u8]> {
        self.decoded_name.or_else(|| self.unicode_path())
    }

    /// Whether `path`, which is its name or its target, is one for a [`Decode`](crate::Decode)
    pub fn lacks_encoding_of(&self, path: &[u8]) -> bool {
        text::lacks_encoding(path, self.record.flags)
    }

    /// UTF-8, and otherwise whatever the archive says: it need not be a path, let alone a harmless one.
    pub fn name(&self) -> Result<Cow<'a, [u8]>, Problem> {
        match self.unicode_name() {
            Some(path) => Ok(path.into()),
            None => text::decode_name(self.name),
        }
    }

    /// Whether all who look at the extra fields come to the same [`name`](Self::name).
    pub fn has_one_name(&self) -> bool {
        extra::has_one_name(self.extra, self.name, self.record.flags)
    }

    /// Whether those who do not look come to one that only differs outside of ASCII.
    pub fn has_similar_names(&self) -> bool {
        fn relative(mut name: &[u8]) -> &[u8] {
            while let [b'.', b'/' | b'\\', rest @ ..] | [b'/' | b'\\', rest @ ..] = name {
                name = rest;
            }
            name
        }
        (self.unicode_path())
            .is_none_or(|path| text::may_stand_for(relative(self.name), relative(path)))
    }

    /// UTF-8
    pub fn comment(&self) -> Result<Cow<'a, [u8]>, Problem> {
        text::decode(self.comment)
    }

    fn is_from_unix(&self) -> bool {
        matches!(self.host(), host::UNIX | host::OS_X)
    }

    /// `st_mode`, or 0 if the entry is from a system that has none.
    pub fn unix_mode(&self) -> u32 {
        match self.is_from_unix() {
            true => self.record.external_attributes >> 16,
            false => 0,
        }
    }

    /// Where the attributes of MS-DOS belong. Windows has no use for these bits together.
    fn has_misplaced_mode(&self) -> bool {
        let attributes = self.record.external_attributes;
        attributes & 0o400 != 0 && attributes & 0o300 != 0
    }

    /// By the attributes of MS-DOS.
    pub fn is_read_only(&self) -> bool {
        self.record.external_attributes & DOS_READ_ONLY != 0 && !self.has_misplaced_mode()
    }

    /// `dos_attributes` are those that count, unless there is a mode in their place.
    fn is_marked_as_directory(&self, dos_attributes: u32, has_misplaced_mode: bool) -> bool {
        let attributes = self.record.external_attributes;
        match self.unix_mode() & S::IFMT {
            0 if has_misplaced_mode => attributes & S::IFMT == S::IFDIR,
            0 => attributes & dos_attributes != 0,
            file_type => file_type == S::IFDIR,
        }
    }

    pub(crate) fn link_target(&self) -> Option<&'a [u8]> {
        extra::link_targets(self.extra).next()
    }

    pub fn is_symlink(&self, size: u64) -> bool {
        // PKZIP for Unix says that it is from MS-DOS.
        (self.record.external_attributes >> 16) & S::IFMT == S::IFLNK
            && (self.is_from_unix() || (size == 0 && self.link_target().is_some()))
    }

    pub(crate) fn has_one_type(&self, local_extra: &[u8], size: u64) -> bool {
        let mut targets = extra::link_targets(self.extra).chain(extra::link_targets(local_extra));
        let target = targets.next();
        let is_symlink = (self.is_symlink(size))
            && (target.is_none() || (self.kind(size) == EntryKind::Symlink && self.names_file()));
        let in_fields = extra::unix_modes(self.extra).chain(extra::unix_modes(local_extra));
        // Some take the attributes for those of Unix whatever the host is.
        let mut all = (in_fields.map(u32::from)).chain([self.record.external_attributes >> 16]);
        all.all(|mode| match mode & S::IFMT {
            S::IFDIR => (size == 0 || self.name.ends_with(b"/")) && !is_symlink,
            file_type => (file_type == S::IFLNK) == is_symlink,
        }) && (!is_symlink || targets.all(|it| Some(it) == target))
    }

    fn names_file(&self) -> bool {
        let last = text::last_part(self.unicode_name().unwrap_or(self.name));
        !matches!(last, b"" | b"." | b"..")
    }

    fn added_by_encryption(&self) -> u64 {
        let encryption = match (self.flags() & flag::ANY_ENCRYPTION, self.method()) {
            (flag::ENCRYPTED, method::AES) => extra::aes(self.extra).map(|it| it.0),
            (flag::ENCRYPTED, _) => Some(Encryption::Traditional { check: [0; 2] }),
            _ => None,
        };
        encryption.map_or(0, |it| (it.header_len() + it.code_len()) as u64)
    }

    pub(crate) fn has_contents_without_file(&self, size: u64, compressed_size: u64) -> bool {
        let has_slash = self.name.last() == Some(&b'/');
        let is_nothing = || match (has_slash, self.added_by_encryption()) {
            // It would take another entry to be seen. yeka/zip encrypts what DEFLATE makes of nothing.
            (true, added) => {
                compressed_size <= (added + EMPTY_STREAM_LEN).max(LocalRecord::LEN as u64)
            }
            (false, added) => compressed_size <= EMPTY_STREAM_LEN || compressed_size == added,
        };
        let is_marked = self.is_marked_as_directory(
            DOS_DIRECTORY | DOS_VOLUME_LABEL,
            self.is_from_unix() && self.has_misplaced_mode(),
        );
        let has_contents = match compressed_size {
            0 => size != 0 && !has_slash,
            _ => size != 0 || self.record.crc32 != 0 || !is_nothing(),
        };
        has_contents && (has_slash || !self.names_file() || is_marked || self.is_file_to_some(size))
    }

    /// Whether it is none, but only to those who look at more than the name and the mode of Unix.
    pub(crate) fn is_file_to_some(&self, size: u64) -> bool {
        match self.kind(size) {
            EntryKind::File => false,
            EntryKind::Directory => !self.name.ends_with(b"/"),
            EntryKind::Symlink => !self.is_from_unix(),
        }
    }

    pub(crate) fn kind(&self, size: u64) -> EntryKind {
        let name = self.unicode_name().unwrap_or(self.name);
        let is_marked = self.is_marked_as_directory(DOS_DIRECTORY, self.has_misplaced_mode());
        let has_backslash =
            || name.ends_with(b"\\") && text::parts(name).last() == Some((b"", None));
        if name.ends_with(b"/") || (size == 0 && (is_marked || has_backslash())) {
            EntryKind::Directory
        } else if self.is_symlink(size) {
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
