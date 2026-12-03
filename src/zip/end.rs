//! Finds the central directory. What says where it is comes last, behind only a comment that may look like anything.

use core::cell::LazyCell;
use core::ops::Range;

use bun_core::strings;

use crate::format::{
    CentralRecord, End64Record, EndRecord, LocalRecord, Locator, SEE_ZIP64_16, SEE_ZIP64_32, WRAP,
    record_at, safe_integer,
};
use crate::source::read_at;
use crate::{Error, Problem, Source};

/// With the longest comment, and what a writer of whole blocks adds. As much as `node:zlib` searches.
pub(crate) const TAIL_LEN: usize =
    End64Record::LEN + Locator::LEN + EndRecord::LEN + u16::MAX as usize + 4096;

/// The end of the input.
pub(crate) struct Tail<'a> {
    start: u64,
    bytes: &'a [u8],
}

impl<'a> Tail<'a> {
    pub(crate) fn read<S: Source + ?Sized>(
        source: &'a S,
        buffer: &'a mut Vec<u8>,
    ) -> Result<Self, S::Error> {
        // Each record that is found has what could be its locator in front of it.
        let start = (source.size()).saturating_sub((Locator::LEN + TAIL_LEN) as u64);
        let bytes = read_at(source, start, (source.size() - start) as usize, buffer)?;
        Ok(Self { start, bytes })
    }

    /// From `offset` of the input on.
    pub(crate) fn from(&self, offset: u64) -> Option<&'a [u8]> {
        self.bytes.get(offset.checked_sub(self.start)? as usize..)
    }

    fn end(&self) -> u64 {
        self.start + self.bytes.len() as u64
    }
}

/// In front of it can be whatever is looked for.
impl Source for Tail<'_> {
    type Error = Error;

    fn size(&self) -> u64 {
        self.end()
    }

    fn read_into(&self, offset: u64, len: usize, out: &mut Vec<u8>) -> Result<(), Error> {
        (self.from(offset).ok_or(Problem::AmbiguousEnd)?).read_into(0, len, out)
    }
}

#[derive(Clone, Copy)]
pub(crate) enum Count {
    Exact(u64),
    /// Writers that do not know Zip64 go on counting at 0, or stop counting.
    Low16(u16),
}

impl Count {
    pub(crate) fn matches(self, count: usize) -> bool {
        match self {
            Self::Exact(exact) => exact == count as u64,
            Self::Low16(u16::MAX) => count >= u16::MAX.into(),
            Self::Low16(low) => low == count as u16,
        }
    }

    /// The least that it can stand for.
    pub(crate) fn least(self, directory_len: u64) -> u64 {
        match self {
            Self::Low16(0) if directory_len != 0 => 1 << 16,
            Self::Low16(low) => low.into(),
            Self::Exact(exact) => exact,
        }
    }
}

pub(crate) struct End<'a> {
    pub(crate) directory: Range<u64>,
    /// Where the first of the records behind the directory is.
    pub(crate) start: u64,
    /// How much is in front of the archive that its offsets do not count.
    pub(crate) shift: u64,
    /// How much the offset of the directory has lost by being cut to 32 bits.
    pub(crate) wrapped: u64,
    pub(crate) count: Count,
    pub(crate) comment: &'a [u8],
    pub(crate) is_followed: bool,
    /// From where on those look for the directory who pass over the Zip64 record.
    pub(crate) start_without_zip64: Option<u64>,
    /// Some go on looking otherwise.
    has_right_len: bool,
    /// Whether another record can be followed by those who do not start with the last one.
    has_loser: bool,
    /// Where the first such record is that is in front of the directory.
    pub(crate) superseded: Option<u64>,
    /// Where the directory ends for those who take the last locator.
    pub(crate) signpost: Option<u64>,
}

impl End<'_> {
    pub(crate) fn check_for_writing(&self) -> Result<(), Error> {
        match self.has_loser {
            true => refuse(Problem::AmbiguousEnd),
            false => Ok(()),
        }
    }
}

/// Bytes that look like an end of central directory record.
#[derive(Clone, Copy)]
pub(crate) struct Candidate {
    position: u64,
    record: EndRecord,
    locator: Option<Locator>,
}

impl Candidate {
    /// Those in `bytes`, which are at `start`, from the last to the first.
    pub(crate) fn all_in(bytes: &[u8], start: u64) -> impl Iterator<Item = Self> {
        let fields_len = EndRecord::LEN - EndRecord::SIGNATURE.len();
        let mut searched = bytes.len().saturating_sub(fields_len);
        core::iter::from_fn(move || {
            searched = strings::last_index_of(bytes.get(..searched)?, EndRecord::SIGNATURE)?;
            let locator_at = searched.checked_sub(Locator::LEN);
            Some(Self {
                position: start + searched as u64,
                record: record_at(bytes, searched)?,
                locator: locator_at.and_then(|at| record_at(bytes, at)),
            })
        })
    }

    fn comment_start(&self) -> u64 {
        self.position + EndRecord::LEN as u64
    }

    fn end(&self) -> u64 {
        self.comment_start() + u64::from(self.record.comment_len)
    }

    /// Where the directory starts if it ends at this record.
    fn adjoining_directory(&self) -> Option<u64> {
        self.position.checked_sub(self.record.directory_len.into())
    }

    /// Whether any way to follow it stays inside an input of `size` bytes.
    pub(crate) fn leads_somewhere(&self, size: u64) -> bool {
        self.locator.is_some()
            || self.has_zeros()
            || self.adjoining_directory().is_some()
            || u64::from(self.record.directory_offset) < size
    }

    /// Text makes for large numbers, which fit a large input but only lead to a signature by chance.
    fn may_be_text(&self, size: u64) -> bool {
        let least = self.record.directory_len.min(self.record.directory_offset);
        self.locator.is_none() && !self.has_zeros() && least >= 1 << 24 && self.end() != size
    }

    fn short_fields(&self) -> [u16; 4] {
        let record = &self.record;
        [
            record.disk,
            record.directory_disk,
            record.count_on_disk,
            record.count,
        ]
    }

    /// Text has none, and readers that make sure of one disk stop at a record that has.
    fn has_zeros(&self) -> bool {
        self.short_fields().contains(&0u16)
    }

    fn needs_zip64(&self) -> bool {
        let record = &self.record;
        self.short_fields().contains(&SEE_ZIP64_16)
            || [record.directory_len, record.directory_offset].contains(&SEE_ZIP64_32)
    }
}

pub(crate) fn has<S: Source + ?Sized>(
    source: &S,
    offset: u64,
    signature: &[u8],
) -> Result<bool, S::Error> {
    let len = signature.len();
    Ok(offset.saturating_add(len as u64) <= source.size()
        && read_at(source, offset, len, &mut Vec::new())? == signature)
}

fn refuse<T, E: From<Error>>(problem: Problem) -> Result<T, E> {
    Err(Error::from(problem).into())
}

/// Of the last directory, with those who compare it to others: libzip before 1.11 takes the one that spans most of what it approves of.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Standing {
    Unknown,
    Preferred,
    Disapproved,
}

#[optimize(size)]
pub(crate) fn find<'a, S: Source + ?Sized>(
    source: &S,
    tail: &Tail<'a>,
    standing: Standing,
) -> Result<End<'a>, S::Error> {
    let first = tail.end().saturating_sub(TAIL_LEN as u64);
    let all = || Candidate::all_in(tail.bytes, tail.start).take_while(|it| it.position >= first);
    let longest_comment = LazyCell::new(|| all().filter(|it| it.end() == tail.end()).last());
    let is_text_in_comment = |it: &Candidate| -> Result<bool, S::Error> {
        Ok(it.may_be_text(tail.end())
            && longest_comment.is_some_and(|around| around.comment_start() <= it.position)
            && !(leads_to_signature(source, it)? || ends_part_of_it(source, it)?))
    };

    let (mut candidates, mut passed_over) = (all(), None);
    let last = loop {
        match candidates.next() {
            Some(it) if it.leads_somewhere(tail.end()) && !is_text_in_comment(&it)? => break it,
            Some(candidate) => passed_over = passed_over.or(Some(candidate)),
            // It has the more telling error.
            None => break passed_over.ok_or(Problem::NoEnd).map_err(Error::from)?,
        }
    };
    let mut end = follow(source, tail, &last)?;

    // Some take the last locator, wherever it is.
    if let Some(at) = strings::last_index_of(tail.bytes, Locator::SIGNATURE)
        && tail.start + (at + Locator::LEN) as u64 != last.position
        && let Some(stray) = record_at::<Locator>(tail.bytes, at)
        && has(source, stray.offset, End64Record::SIGNATURE)?
    {
        if !is_for(&end, source, stray.offset)? {
            return refuse(Problem::AmbiguousEnd);
        }
        end.signpost = Some(stray.offset);
    }

    let is_exact = last.end() == tail.end() && end.directory.end == end.start && end.has_right_len;
    let mut is_convincing = is_exact;
    let Range { start, end: stop } = end.directory;
    // Firefox has the directory in front of the entries, and the record behind both.
    let is_copy = |it: &Candidate| it.position == stop && it.record == last.record;
    for earlier in candidates.filter(|it| !is_copy(it)) {
        // Readers that distrust a record with anything but its directory and its comment around it look for these.
        is_convincing = is_convincing
            || (start != stop
                && stop == last.position
                && end.has_right_len
                && has(source, end.shift, LocalRecord::SIGNATURE)?);
        // An archive that is stored in an entry can have been cut off, and a name can end with the signature.
        let overruns = earlier.end() > tail.end();
        let reach = match overruns || (is_exact && earlier.end() != tail.end()) {
            true => earlier.position,
            false => earlier.end(),
        };
        let is_content = earlier.position >= end.shift && reach <= end.start;
        // SQLite only ever appends.
        let is_superseded = is_content && earlier.position != 0 && earlier.end() <= start;
        if is_superseded && standing == Standing::Preferred {
            continue;
        }
        let is_rival = match is_content && (is_convincing || overruns) {
            _ if earlier.position == 0 => earlier.has_zeros(),
            true => {
                (standing == Standing::Disapproved && can_stand_in(source, &earlier)?)
                    || ends_this_input(source, &earlier)?
            }
            false => leads_to_signature(source, &earlier)? || ends_part_of_it(source, &earlier)?,
        };
        if !is_rival {
            continue;
        }
        // The lengths and offsets in the Zip64 records can spell the signature.
        let is_in_last = |len, end: u64| (end.saturating_sub(len)..end).contains(&earlier.position);
        let is_number = (reach == earlier.position && reach >= end.start)
            && (is_in_last(16, end.start + End64Record::LEN as u64)
                || is_in_last(12, last.position));
        if !(is_exact && (is_superseded || is_number)) {
            return refuse(Problem::AmbiguousEnd);
        }
        end.has_loser = true;
        if is_superseded {
            end.superseded = Some(earlier.position);
        }
    }
    Ok(end)
}

/// Fails if [`find`] can fail for an input whose last `bytes` are at `start`.
#[optimize(size)]
pub(crate) fn check(start: u64, bytes: &[u8], standing: Standing) -> Result<(), Problem> {
    let tail = Tail { start, bytes };
    let checked = find(&tail, &tail, standing).and_then(|end| end.check_for_writing());
    checked.map_err(|error| error.problem)
}

/// Whether the Zip64 record at `offset` leads to the directory of `end`, also for those who take it to be in front of the record.
#[optimize(size)]
fn is_for<S: Source + ?Sized>(end: &End<'_>, source: &S, offset: u64) -> Result<bool, S::Error> {
    let Range { start, end: stop } = end.directory;
    let (len, mut buffer) = (source.size() - offset, Vec::new());
    let bytes = read_at(
        source,
        offset,
        len.min(End64Record::LEN as u64) as usize,
        &mut buffer,
    )?;
    Ok(record_at::<End64Record>(bytes, 0).is_some_and(|record| {
        record.count == end.count.least(stop - start)
            && record.directory_offset == start
            && offset.checked_sub(record.directory_len) == Some(start)
    }))
}

/// Among archives that are stored in entries, that happens by chance.
fn leads_to_signature<S: Source + ?Sized>(
    source: &S,
    earlier: &Candidate,
) -> Result<bool, S::Error> {
    let offset = earlier.record.directory_offset;
    has(source, offset.into(), CentralRecord::SIGNATURE)
}

/// See [`Standing::Disapproved`].
fn can_stand_in<S: Source + ?Sized>(source: &S, earlier: &Candidate) -> Result<bool, S::Error> {
    Ok(earlier.locator.is_some()
        || (claim_of_classic(&earlier.record).is_ok()
            && (earlier.record.count == 0 || leads_to_signature(source, earlier)?)))
}

/// Whether it ends another archive that starts where the input does.
#[optimize(size)]
fn ends_this_input<S: Source + ?Sized>(source: &S, earlier: &Candidate) -> Result<bool, S::Error> {
    if let Some(locator) = earlier.locator
        && let Some(len) = (earlier.position - Locator::LEN as u64).checked_sub(locator.offset)
        && len >= End64Record::LEN as u64
    {
        let mut buffer = Vec::new();
        let bytes = read_at(source, locator.offset, End64Record::LEN, &mut buffer)?;
        if record_at::<End64Record>(bytes, 0)
            .is_some_and(|record| record.rest_len == len - End64Record::START_LEN as u64)
        {
            return Ok(true);
        }
    }
    Ok(
        earlier.adjoining_directory() == Some(earlier.record.directory_offset.into())
            && leads_to_signature(source, earlier)?,
    )
}

/// Whether it ends an archive that starts further in, like one that is stored in an entry.
fn ends_part_of_it<S: Source + ?Sized>(source: &S, earlier: &Candidate) -> Result<bool, S::Error> {
    match earlier.adjoining_directory() {
        _ if earlier.locator.is_some() => Ok(true),
        Some(start) if start == earlier.position => Ok(true),
        Some(start) => has(source, start, CentralRecord::SIGNATURE),
        None => Ok(false),
    }
}

/// The record that `locator` is for, and where it is.
#[optimize(size)]
fn find_zip64<S: Source + ?Sized>(
    source: &S,
    tail: &Tail<'_>,
    locator: &Locator,
    locator_position: u64,
) -> Result<Option<(End64Record, u64)>, S::Error> {
    let Some(adjoining) = locator_position.checked_sub(End64Record::LEN as u64) else {
        return Ok(None);
    };
    if locator.offset <= adjoining {
        let mut buffer = Vec::new();
        let bytes = read_at(source, locator.offset, End64Record::LEN, &mut buffer)?;
        if let Some(record) = record_at(bytes, 0) {
            if locator.offset != adjoining && has(source, adjoining, End64Record::SIGNATURE)? {
                return refuse(Problem::AmbiguousEnd);
            }
            return Ok(Some((record, locator.offset)));
        }
    } else if has(source, locator.offset, End64Record::SIGNATURE)? {
        return refuse(Problem::AmbiguousEnd);
    }

    // The offset does not count what was put in front of the archive.
    let locator_at = (locator_position - tail.start) as usize;
    let mut before = tail.bytes.get(..locator_at).unwrap_or_default();
    let bytes = before;
    while let Some(at) = strings::last_index_of(before, End64Record::SIGNATURE) {
        if let Some(record) = record_at::<End64Record>(bytes, at)
            && record.rest_len == (locator_at - at - End64Record::START_LEN) as u64
        {
            return Ok(Some((record, tail.start + at as u64)));
        }
        before = before.split_at(at).0;
    }
    Ok(None)
}

struct Claim {
    count: Count,
    directory_len: u64,
    directory_offset: u64,
}

fn claim_of_zip64(
    last: &Candidate,
    locator: &Locator,
    record: &End64Record,
) -> Result<Claim, Problem> {
    let classic = &last.record;
    // Windows says that there are 0 disks.
    if locator.disks > 1
        || locator.disk != 0
        || record.disk != 0
        || record.directory_disk != 0
        || record.count_on_disk != record.count
    {
        return Err(Problem::MultiDisk);
    }
    let agrees = |classic: u32, wide: u64| classic == SEE_ZIP64_32 || u64::from(classic) == wide;
    let short_agrees =
        |(classic, wide): (u16, u64)| classic == SEE_ZIP64_16 || u64::from(classic) == wide;
    let mut short = (last.short_fields().into_iter()).zip([0, 0, record.count, record.count]);
    if !short.all(short_agrees)
        || !agrees(classic.directory_len, record.directory_len)
        || !agrees(classic.directory_offset, record.directory_offset)
    {
        return Err(Problem::EndsDisagree);
    }
    Ok(Claim {
        count: Count::Exact(safe_integer(record.count)?),
        directory_len: safe_integer(record.directory_len)?,
        directory_offset: safe_integer(record.directory_offset)?,
    })
}

fn claim_of_classic(record: &EndRecord) -> Result<Claim, Problem> {
    if record.disk != 0 || record.directory_disk != 0 || record.count_on_disk != record.count {
        return Err(Problem::MultiDisk);
    }
    Ok(Claim {
        count: Count::Low16(record.count),
        directory_len: record.directory_len.into(),
        directory_offset: record.directory_offset.into(),
    })
}

#[optimize(size)]
fn follow<'a, S: Source + ?Sized>(
    source: &S,
    tail: &Tail<'a>,
    last: &Candidate,
) -> Result<End<'a>, S::Error> {
    let comment = tail.from(last.comment_start());
    let Some(comment) = comment.and_then(|rest| rest.get(..last.record.comment_len.into())) else {
        return refuse(Problem::NoEnd);
    };

    let mut zip64 = None;
    if let Some(locator) = &last.locator {
        let found = find_zip64(source, tail, locator, last.position - Locator::LEN as u64)?;
        // Otherwise it can be the end of the last entry's comment.
        let can_be_followed =
            locator.disk == 0 && locator.disks <= 1 && locator.offset < tail.end();
        if found.is_none() && (last.needs_zip64() || can_be_followed) {
            return refuse(Problem::NoZip64End);
        }
        zip64 = found.map(|found| (locator, found));
    }
    let (claim, start) = match zip64 {
        Some((locator, (record, start))) => (claim_of_zip64(last, locator, &record), start),
        None => (claim_of_classic(&last.record), last.position),
    };
    let Claim {
        count,
        mut directory_len,
        directory_offset,
    } = claim.map_err(Error::from)?;

    // Adobe Animate counts too much.
    let has_right_len = !(directory_offset..directory_offset + directory_len).contains(&start);
    if !has_right_len && has(source, directory_offset, CentralRecord::SIGNATURE)? {
        if let Some(adjoining) = start.checked_sub(directory_len)
            && has(source, adjoining, CentralRecord::SIGNATURE)?
        {
            return refuse(Problem::AmbiguousEnd);
        }
        directory_len = start - directory_offset;
    }
    let Some(mut shift) = start.checked_sub(directory_offset + directory_len) else {
        return refuse(Problem::DirectoryDoesNotFit);
    };
    if count.least(directory_len) > directory_len / CentralRecord::LEN as u64 {
        return refuse(Problem::WrongCount);
    }
    if shift != 0 && has(source, directory_offset, CentralRecord::SIGNATURE)? {
        if has(source, directory_offset + shift, CentralRecord::SIGNATURE)? {
            return refuse(Problem::AmbiguousEnd);
        }
        // The bytes too many are behind the directory.
        shift = 0;
    }
    let (directory_start, mut wrapped) = (directory_offset + shift, 0);
    if shift != 0 && has(source, 0, LocalRecord::SIGNATURE)? {
        if shift % WRAP != 0 || zip64.is_some() || directory_len == 0 {
            return refuse(Problem::AmbiguousEnd);
        }
        wrapped = core::mem::take(&mut shift);
    }

    let mut start_without_zip64 = None;
    if let Some((_, (record, start))) = zip64
        && last.record.directory_len != SEE_ZIP64_32
    {
        let rest_start = start + End64Record::START_LEN as u64;
        if record.rest_len != last.position - Locator::LEN as u64 - rest_start {
            return refuse(Problem::AmbiguousEnd);
        }
        start_without_zip64 = last.adjoining_directory();
    }

    Ok(End {
        directory: directory_start..directory_start + directory_len,
        start,
        shift,
        wrapped,
        count,
        comment,
        is_followed: last.end() != tail.end(),
        start_without_zip64,
        has_right_len,
        has_loser: false,
        superseded: None,
        signpost: None,
    })
}
