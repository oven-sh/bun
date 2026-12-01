//! Writes headers. Not every reader knows Zip64, which is used where 32 bits are too few, or something else could be taken for it.

use bun_core::{S, strings};

use crate::end::{self, Candidate, TAIL_LEN};
use crate::format::{
    CentralRecord, DOS_DIRECTORY, Descriptor, Descriptor64, End64Record, EndRecord, LocalRecord,
    Locator, SEE_ZIP64_16, SEE_ZIP64_32, flag, host, method, narrow, needs_zip64, version,
};
use crate::header::{EntryKind, Header};
use crate::time::{self, DosTime};
use crate::{Problem, append, extra};

fn len_of(bytes: &[u8], too_long: Problem) -> Result<u16, Problem> {
    u16::try_from(bytes.len()).map_err(|_| too_long)
}

fn made_on_unix(version: u16) -> u16 {
    (u16::from(host::UNIX) << 8) | version
}

/// What is known about an entry before its contents are.
pub struct NewEntry<'a> {
    /// UTF-8, like the comment.
    pub name: &'a [u8],
    pub comment: &'a [u8],
    pub kind: EntryKind,
    pub permissions: u32,
    pub modified: DosTime,
    /// The same time in milliseconds since 1970, for an extra field that has it without the shortcomings of the other.
    pub modified_precisely: Option<i64>,
}

impl NewEntry<'_> {
    /// For [`Member::header`].
    pub fn write_header(&self, out: &mut Vec<u8>) -> Result<(), Problem> {
        let mut extra = Vec::new();
        if let Some(milliseconds) = self.modified_precisely {
            time::write_extra(&mut extra, milliseconds)?;
        }
        let (file_type, dos_attributes) = match self.kind {
            EntryKind::File => (S::IFREG, 0),
            EntryKind::Directory => (S::IFDIR, DOS_DIRECTORY),
            EntryKind::Symlink => (S::IFLNK, 0),
        };
        CentralRecord {
            made_by: made_on_unix(version::DEFLATE),
            version_needed: version::DEFLATE,
            flags: flag::UTF8,
            method: method::STORE,
            time: self.modified.time,
            date: self.modified.date,
            crc32: 0,
            compressed_size: 0,
            size: 0,
            name_len: len_of(self.name, Problem::NameTooLong)?,
            extra_len: extra.len() as u16,
            comment_len: len_of(self.comment, Problem::EntryCommentTooLong)?,
            disk: 0,
            internal_attributes: 0,
            external_attributes: ((file_type | (self.permissions & 0o7777)) << 16) | dos_attributes,
            local_offset: 0,
        }
        .write(out)?;
        [self.name, &extra, self.comment]
            .into_iter()
            .try_for_each(|part| append(out, part))
    }
}

/// Where a reader that starts at the local header finds the sizes and the CRC-32.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sizes {
    InHeader,
    InDescriptor,
    InBoth,
}

impl Sizes {
    /// For an entry whose compressed bytes are copied, and that has `flags` in either header.
    pub fn of_copy(flags: u16) -> Self {
        // 6.1.6: with a descriptor, a password is checked against the time and not against the CRC-32.
        const BOTH: u16 = flag::ENCRYPTED | flag::DESCRIPTOR;
        match flags & BOTH {
            BOTH => Self::InBoth,
            _ => Self::InHeader,
        }
    }

    /// For an entry that stays where it is, and whose central header has `flags`.
    pub fn of_existing(flags: u16) -> Self {
        match flags & flag::DESCRIPTOR {
            0 => Self::InHeader,
            _ => Self::InDescriptor,
        }
    }
}

/// An entry on its way into an archive.
pub struct Member<'a> {
    /// Of another archive, or of a [`NewEntry`]. The fields below go before what it says.
    pub header: Header<'a>,
    /// In the local header, these go before those of `header`.
    pub local_extra: &'a [u8],
    pub method: u16,
    pub crc32: u32,
    pub size: u64,
    pub compressed_size: u64,
    pub sizes: Sizes,
    /// What neither size is going to exceed, if they are not final when the local header is written and that is known.
    pub size_limit: u64,
}

impl Member<'_> {
    pub fn flags(&self) -> u16 {
        match self.sizes {
            Sizes::InHeader => self.header.flags() & !flag::DESCRIPTOR,
            Sizes::InDescriptor | Sizes::InBoth => self.header.flags() | flag::DESCRIPTOR,
        }
    }

    fn version_needed(&self, has_zip64: bool) -> u16 {
        let least = match (self.method, has_zip64) {
            (method::ZSTD, _) => version::ZSTD,
            (_, true) => version::ZIP64,
            (_, false) => 0,
        };
        at_least(self.header.record.version_needed, least)
    }

    fn has_wide_sizes(&self) -> bool {
        needs_zip64(self.size.max(self.compressed_size).max(self.size_limit))
    }

    /// It is as long for any sizes within [`Self::size_limit`].
    pub fn write_local_header(&self, out: &mut Vec<u8>) -> Result<(), Problem> {
        let (crc32, size, compressed_size) = match self.sizes {
            Sizes::InDescriptor => (0, 0, 0),
            Sizes::InHeader | Sizes::InBoth => (self.crc32, self.size, self.compressed_size),
        };
        let (is_wide, mut extra) = (self.has_wide_sizes(), Vec::new());
        // 4.5.3: both or none.
        let wide = |size| is_wide.then_some(size);
        extra::write_zip64(&mut extra, [wide(size), wide(compressed_size), None])?;
        extra::write_kept(&mut extra, self.local_extra, b"")?;
        extra::write_kept(&mut extra, self.header.extra, self.local_extra)?;
        let narrow = |size| if is_wide { SEE_ZIP64_32 } else { size as u32 };

        let record = &self.header.record;
        LocalRecord {
            version_needed: self.version_needed(is_wide),
            flags: self.flags(),
            method: self.method,
            time: record.time,
            date: record.date,
            crc32,
            compressed_size: narrow(compressed_size),
            size: narrow(size),
            name_len: record.name_len,
            extra_len: len_of(&extra, Problem::ExtraTooLong)?,
        }
        .write(out)?;
        append(out, self.header.name)?;
        append(out, &extra)
    }

    /// What follows the compressed bytes, if anything.
    pub fn write_descriptor(&self, out: &mut Vec<u8>) -> Result<(), Problem> {
        let Self {
            crc32,
            size,
            compressed_size,
            ..
        } = *self;
        match self.sizes {
            Sizes::InHeader => Ok(()),
            // Also if the local header could not tell, like Go and Java.
            _ if self.has_wide_sizes() => Descriptor64 {
                crc32,
                compressed_size,
                size,
            }
            .write(out),
            _ => Descriptor {
                crc32,
                compressed_size: compressed_size as u32,
                size: size as u32,
            }
            .write(out),
        }
    }
}

/// The low byte is the version.
fn at_least(field: u16, version: u16) -> u16 {
    (field & 0xff00) | (field & 0xff).max(version & 0xff)
}

/// The central directory in the making.
#[derive(Default)]
pub struct Directory {
    bytes: Vec<u8>,
    /// Without what `finish()` added.
    len: usize,
    /// What `finish()` put in front.
    padding: usize,
    count: u64,
}

impl Directory {
    pub fn add(&mut self, member: &Member<'_>, local_offset: u64) -> Result<(), Problem> {
        let wide = [member.size, member.compressed_size, local_offset]
            .map(|value| needs_zip64(value).then_some(value));
        let mut extra = Vec::new();
        extra::write_zip64(&mut extra, wide)?;
        let version_needed = member.version_needed(!extra.is_empty() || member.has_wide_sizes());
        extra::write_kept(&mut extra, member.header.extra, b"")?;

        let Header {
            record,
            name,
            comment,
            ..
        } = member.header;
        let record = CentralRecord {
            made_by: at_least(record.made_by, version_needed),
            version_needed,
            flags: member.flags(),
            method: member.method,
            crc32: member.crc32,
            compressed_size: narrow(member.compressed_size),
            size: narrow(member.size),
            extra_len: len_of(&extra, Problem::ExtraTooLong)?,
            disk: 0,
            external_attributes: match member.header.has_one_type(b"", member.size) {
                true => record.external_attributes,
                false => (member.header.unix_mode() << 16) | (record.external_attributes & 0xffff),
            },
            local_offset: narrow(local_offset),
            ..record
        };
        let len = CentralRecord::LEN + name.len() + extra.len() + comment.len();
        self.reopen();
        self.bytes.try_reserve(len)?;
        record.write(&mut self.bytes)?;
        for part in [name, &extra, comment] {
            self.bytes.extend_from_slice(part);
        }
        (self.len, self.count) = (self.bytes.len(), self.count + 1);
        Ok(())
    }

    pub fn check_comment(comment: &[u8]) -> Result<u16, Problem> {
        len_of(comment, Problem::CommentTooLong)
    }

    /// How much of what is in front of the directory matters to [`finish`](Self::finish).
    pub const LOOKBEHIND: usize = TAIL_LEN;

    /// The rest of the archive, which goes to `offset`, behind `in_front` as far as that is known. More entries can take its place.
    pub fn finish(
        &mut self,
        offset: u64,
        mut in_front: &[u8],
        comment: &[u8],
    ) -> Result<&[u8], Problem> {
        // Contents can add up to the end of another archive, and so can an offset. Nobody looks so far back.
        for padding in [0, TAIL_LEN, 2 * TAIL_LEN] {
            self.reopen();
            match self.write_end(offset + padding as u64, in_front, comment) {
                Err(Problem::AmbiguousEnd) => in_front = b"",
                Err(problem) => return Err(problem),
                Ok(()) => {
                    self.bytes.try_reserve(padding)?;
                    self.bytes.extend(core::iter::repeat_n(0, padding));
                    self.bytes.rotate_right(padding);
                    self.padding = padding;
                    return Ok(&self.bytes);
                }
            }
        }
        Err(Problem::AmbiguousEnd)
    }

    fn reopen(&mut self) {
        self.bytes.truncate(self.padding + self.len);
        self.bytes.drain(..core::mem::take(&mut self.padding));
    }

    fn write_end(&mut self, offset: u64, in_front: &[u8], comment: &[u8]) -> Result<(), Problem> {
        let (bytes, len, count) = (&mut self.bytes, self.len as u64, self.count);
        let comment_len = Self::check_comment(comment)?;
        let record = |count, directory_len, directory_offset| EndRecord {
            disk: 0,
            directory_disk: 0,
            count_on_disk: count,
            count,
            directory_len,
            directory_offset,
            comment_len,
        };
        record(count as u16, len as u32, offset as u32).write(bytes)?;

        // Readers search in all sorts of ways, and find the real ones first. An archive in an entry has an `EndRecord` too.
        let search_start = self.len.saturating_sub(TAIL_LEN);
        let (searched, classic) =
            (bytes.split_at(search_start).1).split_at(self.len - search_start);
        let numbers = classic.split_at(EndRecord::SIGNATURE.len()).1;
        let lookbehind = offset.min((TAIL_LEN - searched.len()) as u64) as usize;
        let in_front = (in_front.split_at(in_front.len().saturating_sub(lookbehind))).1;
        let has =
            |signature, parts: &[&[u8]]| parts.iter().any(|it| strings::contains(it, signature));
        let has_zip64 = count >= SEE_ZIP64_16.into()
            || needs_zip64(len.max(offset))
            || has(EndRecord::SIGNATURE, &[searched, numbers])
            || has(End64Record::SIGNATURE, &[searched, in_front])
            || has(Locator::SIGNATURE, &[searched, numbers, in_front]);
        if has_zip64 {
            bytes.truncate(self.len);
            End64Record {
                rest_len: (End64Record::LEN - End64Record::START_LEN) as u64,
                made_by: made_on_unix(version::ZIP64),
                version_needed: version::ZIP64,
                disk: 0,
                directory_disk: 0,
                count_on_disk: count,
                count,
                directory_len: len,
                directory_offset: offset,
            }
            .write(bytes)?;
            Locator {
                disk: 0,
                offset: offset + len,
                disks: 1,
            }
            .write(bytes)?;
            // Some only look for the other record if they have to.
            record(SEE_ZIP64_16, SEE_ZIP64_32, SEE_ZIP64_32).write(bytes)?;
        }
        let behind = bytes.len() - EndRecord::LEN + EndRecord::SIGNATURE.len();
        append(bytes, comment)?;

        let size = offset + bytes.len() as u64;
        let mut candidates = Candidate::all_in(bytes.split_at(behind).1, offset + behind as u64);
        if candidates.any(|it| it.leads_somewhere(size))
            || strings::contains(bytes.split_at(behind).1, Locator::SIGNATURE)
        {
            return Err(Problem::EndInComment);
        }

        if has_zip64 || strings::contains(in_front, EndRecord::SIGNATURE) {
            let (rest, mut known) = (bytes.split_at(search_start).1, Vec::new());
            known.try_reserve_exact(in_front.len() + rest.len())?;
            known.extend_from_slice(in_front);
            known.extend_from_slice(rest);
            end::check(size - known.len() as u64, &known)?;
        }
        Ok(())
    }

    pub fn memory_cost(&self) -> usize {
        self.bytes.capacity()
    }
}
