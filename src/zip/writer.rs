//! Writes headers. Not every reader knows Zip64, which is used where 32 bits are too few, or nothing else keeps the end from being mistaken.

use bun_core::{S, strings};

use crate::end::{self, Candidate, Standing, TAIL_LEN};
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

    fn new_local_extra(&self, size: u64, compressed_size: u64) -> Result<Vec<u8>, Problem> {
        let mut extra = Vec::new();
        // 4.5.3: both or none.
        let wide = |size| self.has_wide_sizes().then_some(size);
        extra::write_zip64(&mut extra, [wide(size), wide(compressed_size), None])?;
        let has_one_type = self.header.has_one_type(self.local_extra, self.size);
        // It has room for another target.
        let may_differ = !has_one_type || self.header.is_symlink(self.size);
        let is_at_odds = |id| id == extra::id::ASI_UNIX && may_differ;
        let has_target = self.header.link_target().is_some();
        let is_central = |id| id == extra::id::PKWARE_UNIX && has_target;
        extra::write_kept(&mut extra, self.local_extra, |id| {
            is_at_odds(id) || is_central(id)
        })?;
        extra::write_kept(&mut extra, self.header.extra, |id| {
            extra::is_summary(id)
                || is_at_odds(id)
                || (extra::fields(self.local_extra).any(|it| it.0 == id) && !is_central(id))
        })?;
        Ok(extra)
    }

    /// It is as long for any sizes within [`Self::size_limit`].
    pub fn write_local_header(&self, out: &mut Vec<u8>) -> Result<(), Problem> {
        let (crc32, size, compressed_size) = match self.sizes {
            Sizes::InDescriptor => (0, 0, 0),
            Sizes::InHeader | Sizes::InBoth => (self.crc32, self.size, self.compressed_size),
        };
        let is_wide = self.has_wide_sizes();
        let extra = self.new_local_extra(size, compressed_size)?;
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

/// See [`Standing`].
fn is_objectionable(header: &Header<'_>) -> bool {
    let is_control = |byte: &u8| *byte < b' ' && !matches!(byte, b'\t' | b'\n' | b'\r');
    let is_text = |it: &[u8]| !it.iter().any(is_control) && strings::is_valid_utf8(it);
    header.method() == method::AES
        || (header.flags() & flag::UTF8 != 0 && !(is_text(header.name) && is_text(header.comment)))
}

/// In a tenth of the code that the method takes.
#[optimize(size)]
fn rotate_right(bytes: &mut [u8], by: usize) {
    if by != 0 {
        bytes.reverse();
        let (moved, rest) = bytes.split_at_mut(by);
        moved.reverse();
        rest.reverse();
    }
}

/// What says where the directory is.
#[derive(Clone, Copy, PartialEq, Eq)]
enum Ending {
    Classic,
    /// With the Zip64 records in an extra field of the last header, for those who follow the last ones wherever they are.
    Signposted,
    Zip64,
}

const ZIP64_RECORDS_LEN: usize = End64Record::LEN + Locator::LEN;
/// One byte more, or the locator would be where everybody looks.
const SIGNPOST_LEN: usize = extra::START_LEN + ZIP64_RECORDS_LEN + 1;

#[derive(Default, Clone, Copy)]
struct LastHeader {
    start: usize,
    extra_len: u16,
    comment_start: usize,
    /// Of its local header, by libzip: the extra fields, and a name for which there is another one.
    uncounted_len: usize,
}

/// The central directory in the making.
#[derive(Default)]
pub struct Directory {
    bytes: Vec<u8>,
    /// Without what `finish()` added.
    len: usize,
    /// What `finish()` put in front.
    padding: usize,
    is_signposted: bool,
    last: LastHeader,
    has_entry_at_start: bool,
    has_kept_entries: bool,
    is_objectionable: bool,
    count: u64,
}

impl Directory {
    pub fn add(&mut self, member: &Member<'_>, local_offset: u64) -> Result<(), Problem> {
        let wide = [member.size, member.compressed_size, local_offset]
            .map(|value| needs_zip64(value).then_some(value));
        let mut extra = Vec::new();
        extra::write_zip64(&mut extra, wide)?;
        let version_needed = member.version_needed(!extra.is_empty() || member.has_wide_sizes());
        let has_one_type = member.header.has_one_type(b"", member.size);
        let is_symlink = member.header.kind(member.size) == EntryKind::Symlink;
        extra::write_kept(&mut extra, member.header.extra, |id| {
            id == extra::id::ASI_UNIX && (!has_one_type || is_symlink)
        })?;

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
            external_attributes: match has_one_type || is_symlink {
                true => record.external_attributes,
                false => {
                    (member.header.unix_mode() << 16)
                        | (record.external_attributes & !(S::IFMT << 16))
                }
            },
            local_offset: narrow(local_offset),
            ..record
        };
        let has_other_name = extra::fields(&extra).any(|it| it.0 == extra::id::UNICODE_PATH);
        let uncounted_len =
            member.new_local_extra(0, 0)?.len() + if has_other_name { name.len() } else { 0 };
        let len = CentralRecord::LEN + name.len() + extra.len() + comment.len();
        self.reopen();
        self.bytes.try_reserve(len)?;
        record.write(&mut self.bytes)?;
        for part in [name, &extra, comment] {
            self.bytes.extend_from_slice(part);
        }
        self.last = LastHeader {
            start: self.len,
            extra_len: record.extra_len,
            comment_start: self.bytes.len() - comment.len(),
            uncounted_len,
        };
        (self.len, self.count) = (self.bytes.len(), self.count + 1);
        self.has_entry_at_start |= local_offset == 0;
        self.is_objectionable |= is_objectionable(&member.header);
        Ok(())
    }

    /// An entry whose local header somebody else may have written.
    pub fn keep(&mut self, member: &Member<'_>, local_offset: u64) -> Result<(), Problem> {
        self.has_kept_entries = true;
        self.add(member, local_offset)
    }

    /// In their lower byte.
    pub fn flip_flags_of_first(&mut self, bits: u8) {
        const FIELD_AT: usize = 8;
        self.reopen();
        if let Some(flags) = self.bytes.get_mut(FIELD_AT) {
            *flags ^= bits;
        }
    }

    pub fn check_comment(comment: &[u8]) -> Result<u16, Problem> {
        len_of(comment, Problem::CommentTooLong)
    }

    /// How much of what is in front of the directory matters to [`finish`](Self::finish).
    pub const LOOKBEHIND: usize = TAIL_LEN;

    /// The rest of the archive, which goes to `offset`, behind `in_front` as far as that is known. More entries can take its place.
    #[optimize(size)]
    pub fn finish(
        &mut self,
        offset: u64,
        mut in_front: &[u8],
        comment: &[u8],
    ) -> Result<&[u8], Problem> {
        // Contents can add up to the end of another archive, and so can an offset. Nobody looks so far back.
        for padding in [0, TAIL_LEN, 2 * TAIL_LEN] {
            for ending in [Ending::Classic, Ending::Signposted, Ending::Zip64] {
                self.reopen();
                match self.write_end(ending, offset + padding as u64, in_front, comment) {
                    Err(Problem::AmbiguousEnd) => {}
                    Err(problem) => return Err(problem),
                    Ok(()) => {
                        self.bytes.try_reserve(padding)?;
                        self.bytes.extend(core::iter::repeat_n(0, padding));
                        rotate_right(&mut self.bytes, padding);
                        self.padding = padding;
                        return Ok(&self.bytes);
                    }
                }
            }
            in_front = b"";
        }
        Err(Problem::AmbiguousEnd)
    }

    fn reopen(&mut self) {
        self.bytes.drain(..core::mem::take(&mut self.padding));
        if core::mem::take(&mut self.is_signposted) {
            let at = self.last.comment_start;
            self.bytes.drain(at..at + SIGNPOST_LEN);
            self.set_last_extra_len(self.last.extra_len);
        }
        self.bytes.truncate(self.len);
    }

    fn set_last_extra_len(&mut self, len: u16) {
        const FIELD_AT: usize = 30;
        let field = self.bytes.split_at_mut(self.last.start + FIELD_AT).1;
        field.split_at_mut(2).0.copy_from_slice(&len.to_le_bytes());
    }

    /// For a directory at `offset`. They go to the end, and are going to be `at` bytes into it.
    #[optimize(size)]
    fn write_zip64_records(&mut self, offset: u64, at: usize) -> Result<(), Problem> {
        End64Record {
            rest_len: (End64Record::LEN - End64Record::START_LEN) as u64,
            made_by: made_on_unix(version::ZIP64),
            version_needed: version::ZIP64,
            disk: 0,
            directory_disk: 0,
            count_on_disk: self.count,
            count: self.count,
            directory_len: at as u64,
            directory_offset: offset,
        }
        .write(&mut self.bytes)?;
        Locator {
            disk: 0,
            offset: offset + at as u64,
            disks: 1,
        }
        .write(&mut self.bytes)
    }

    /// Returns where the Zip64 records are.
    fn write_signpost(&mut self, offset: u64) -> Result<usize, Problem> {
        let last = self.last;
        // 4.4.12: Java insists on this limit.
        if self.count == 0 || self.len - last.start + SIGNPOST_LEN > u16::MAX.into() {
            return Err(Problem::AmbiguousEnd);
        }
        let body_len = (SIGNPOST_LEN - extra::START_LEN) as u16;
        let start = [extra::id::SIGNPOST, body_len].map(u16::to_le_bytes);
        let records_at = last.comment_start + extra::START_LEN;
        append(&mut self.bytes, start.as_flattened())?;
        self.write_zip64_records(offset, records_at)?;
        append(&mut self.bytes, &[0])?;
        rotate_right(self.bytes.split_at_mut(last.comment_start).1, SIGNPOST_LEN);
        self.set_last_extra_len(last.extra_len + SIGNPOST_LEN as u16);
        self.is_signposted = true;
        Ok(records_at)
    }

    #[optimize(size)]
    fn write_end(
        &mut self,
        ending: Ending,
        offset: u64,
        in_front: &[u8],
        comment: &[u8],
    ) -> Result<(), Problem> {
        let comment_len = Self::check_comment(comment)?;
        let records_at = match ending {
            Ending::Classic => None,
            Ending::Signposted => Some(self.write_signpost(offset)?),
            Ending::Zip64 => {
                self.write_zip64_records(offset, self.len)?;
                Some(self.len)
            }
        };
        let (bytes, count) = (&mut self.bytes, self.count);
        let end_at = bytes.len();
        let (count, directory_len) = match ending {
            // Some only look for the other record if they have to. BusyBox makes do with the offset.
            Ending::Zip64 => (SEE_ZIP64_16, SEE_ZIP64_32),
            _ if count >= SEE_ZIP64_16.into() || needs_zip64(offset.max(end_at as u64)) => {
                return Err(Problem::AmbiguousEnd);
            }
            _ => (count as u16, end_at as u32),
        };
        EndRecord {
            disk: 0,
            directory_disk: 0,
            count_on_disk: count,
            count,
            directory_len,
            directory_offset: narrow(offset),
            comment_len,
        }
        .write(bytes)?;

        let has_classic = |it: &[u8]| strings::contains(it, EndRecord::SIGNATURE);
        let has_zip64 = |it: &[u8]| {
            strings::contains(it, End64Record::SIGNATURE)
                || strings::contains(it, Locator::SIGNATURE)
        };
        let numbers_at = end_at + EndRecord::SIGNATURE.len();
        let numbers = bytes.split_at(numbers_at).1;
        if has_classic(numbers) || has_zip64(numbers) {
            return Err(Problem::AmbiguousEnd);
        }
        append(bytes, comment)?;

        let (size, behind) = (offset + bytes.len() as u64, bytes.split_at(numbers_at).1);
        let mut candidates = Candidate::all_in(behind, offset + numbers_at as u64);
        if candidates.any(|it| it.leads_somewhere(size)) || has_zip64(behind) {
            return Err(Problem::EndInComment);
        }

        let search_start = self.len.saturating_sub(TAIL_LEN);
        let rest = bytes.split_at(search_start).1;
        let searched = rest.split_at(end_at - search_start).0;
        let lookbehind = offset.min((TAIL_LEN - (self.len - search_start)) as u64) as usize;
        let in_front = (in_front.split_at(in_front.len().saturating_sub(lookbehind))).1;
        let last = |signature| strings::last_index_of(searched, signature);
        let has_last_word = match records_at.map(|at| at - search_start) {
            Some(at) => {
                last(End64Record::SIGNATURE) == Some(at)
                    && last(Locator::SIGNATURE) == Some(at + End64Record::LEN)
            }
            None => !has_zip64(searched) && !has_zip64(in_front),
        };
        if !has_last_word {
            return Err(Problem::AmbiguousEnd);
        }

        // An archive in an entry has such a record too.
        if has_classic(searched) || has_classic(in_front) {
            let mut known = Vec::new();
            known.try_reserve_exact(in_front.len() + rest.len())?;
            known.extend_from_slice(in_front);
            known.extend_from_slice(rest);
            // Another directory takes up so much.
            let spans_most = self.has_entry_at_start
                && !self.has_kept_entries
                && self.last.uncounted_len < CentralRecord::LEN;
            // PclZip searches from the front if there is a comment.
            let standing = match spans_most && !self.is_objectionable && comment.is_empty() {
                true => Standing::Preferred,
                false => Standing::Doubtful,
            };
            end::check(size - known.len() as u64, &known, standing)?;
        }
        Ok(())
    }

    pub fn memory_cost(&self) -> usize {
        self.bytes.capacity()
    }
}
