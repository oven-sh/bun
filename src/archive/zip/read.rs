use bun_sort::SortByNumber;
use core::cmp::Reverse;
use core::ops::Range;
use core::sync::atomic::{AtomicUsize, Ordering};
use std::borrow::Cow;
use std::sync::OnceLock;

use bun_collections::DynamicBitSet;
use bun_collections::index_sort::try_sort_slice_unstable_by as sort_by;
use bun_core::{slice_as_bytes, strings};
use bun_paths::{MAX_PATH_BYTES, OSPath, OSPathChar, Path};
use bun_sys::{Mode, S, Stat};
use bun_threading::{Guarded, Mutex};
use bun_zip::{
    Archive, Checksum, Contents, Decode, Encryption, Entry, EntryKind, Modified, Problem, Progress,
    Reader, Source, decode_name, method,
};

use crate::Failure;
use crate::crew::{Shift, Work, work_together};
use crate::extract::{
    Budget, DIRECTORY_LEN, DeferredSymlinks, Destination, Filter, Identity, MAX_DEPTH,
    destination_of, folded, identity, is_excluded, most_contents_of, path_for, selects, with_path,
};
use crate::input::{Input, Result, SharedBytes, View};

const MIB: u64 = 1024 * 1024;

#[derive(Default)]
pub struct ReadOptions<'a> {
    pub password: Option<SharedBytes>,
    /// For the names that the archive does not have in Unicode
    pub encoding: Option<Decode<'a>>,
    /// The most bytes that the selected files decompress to, when that is less than [`most_contents_of`] the archive. Directories and symlinks do not count.
    pub max_contents: Option<u64>,
}

fn reader_with(password: Option<&SharedBytes>) -> Reader<'_> {
    Reader::new(password.map(|it| (**it).as_ref()))
}

fn gathered<T>(items: impl ExactSizeIterator<Item = T>) -> Result<Vec<T>> {
    let mut all = Vec::new();
    all.try_reserve_exact(items.len())?;
    all.extend(items);
    Ok(all)
}

fn sort_by_key<T, K: Ord>(items: &mut [T], key: impl Fn(&T) -> K) -> Result<()> {
    Ok(sort_by(items, |a, b| key(a).cmp(&key(b)))?)
}

#[inline(never)]
fn hash(bytes: &[u8]) -> u64 {
    bun_wyhash::hash(bytes)
}

/// Hashes, each with a number in the lower half.
#[derive(Default)]
struct ByHash(Vec<u128>);

impl ByHash {
    fn add(&mut self, hash: u64, number: usize) -> Result<()> {
        self.0.try_reserve(1)?;
        self.0.push((u128::from(hash) << 64) | number as u128);
        Ok(())
    }

    /// For each hash its numbers, in order.
    fn sorted(&mut self) -> impl Iterator<Item = impl ExactSizeIterator<Item = usize>> {
        self.0.sort_numbers();
        let alike = self.0.chunk_by(|a, b| a >> 64 == b >> 64);
        alike.map(|alike| alike.iter().map(|&it| it as usize))
    }
}

/// A file up to this size is only created once it has turned out to be intact.
const PIECE_LEN: usize = 1 << 20;

/// An entry that the filter lets through.
struct Chosen {
    index: usize,
    contents: Contents,
    kind: EntryKind,
    with: Target,
}

struct Target {
    /// In what has the paths of all.
    path: Range<usize>,
    perm: Option<Mode>,
    modified: Option<i64>,
    /// The same for paths that are [`folded`] to the same, and in their order.
    first_alike: usize,
    /// In `Extraction::lanes`, of which a directory has a few.
    lane: u8,
    is_left_out: bool,
    /// Its header could be short of its size by [`Contents::size_step`], and a limit of the caller holds it to the header.
    is_held_to_header: bool,
}

impl Target {
    fn new(path: Range<usize>, perm: Option<Mode>) -> Self {
        Self {
            first_alike: path.start,
            path,
            perm,
            modified: None,
            lane: 0,
            is_left_out: false,
            is_held_to_header: false,
        }
    }

    fn path_in<'a>(&self, paths: &'a [OSPathChar]) -> &'a [OSPathChar] {
        &paths[self.path.start..self.path.end]
    }
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Claimant {
    FileOrSymlink,
    Directory,
    /// It is extracted somewhere else, but not by those who pass over the extra fields.
    Renamed,
    /// Nor by those who do not know the encoding either.
    Undecoded,
    /// Nor by those who take one of the names in the local header.
    Respelled(usize),
}

impl Claimant {
    /// With one for each of [`Entry::local_names`].
    const COUNT: usize = 6;

    /// Sorts like `(index, self)`.
    fn number(self, index: usize) -> usize {
        index * Self::COUNT
            + match self {
                Self::FileOrSymlink => 0,
                Self::Directory => 1,
                Self::Renamed => 2,
                Self::Undecoded => 3,
                Self::Respelled(nth) => 4 + nth,
            }
    }

    fn with_index(number: usize) -> (Self, usize) {
        let by = match number % Self::COUNT {
            0 => Self::FileOrSymlink,
            1 => Self::Directory,
            2 => Self::Renamed,
            3 => Self::Undecoded,
            by => Self::Respelled(by - 4),
        };
        (by, number / Self::COUNT)
    }

    /// What those go by, as it is stored and in UTF-8
    #[optimize(size)]
    fn names_of<'a>(
        self,
        entry: &Entry<'a>,
        encoding: Option<Decode<'_>>,
    ) -> Result<(&'a [u8], Cow<'a, [u8]>)> {
        let central = entry.header.raw_name();
        let (raw_name, lacks_encoding) = match self {
            Self::FileOrSymlink | Self::Directory => return Ok((central, entry.header.name()?)),
            Self::Renamed => (central, entry.header.lacks_encoding_of(central)),
            Self::Undecoded => (central, false),
            Self::Respelled(nth) => (
                entry.local_names()[nth],
                nth == 0 && entry.lacks_local_encoding(),
            ),
        };
        let name = decode_for_others(raw_name, encoding.filter(|_| lacks_encoding))?;
        Ok((raw_name, name.into()))
    }
}

/// One entry hides another only if it does so for everybody. An empty file makes way for a directory.
#[inline(never)]
#[optimize(size)]
fn settle_shared_paths(
    archive: &Archive,
    mut claims: ByHash,
    is_picked: &mut DynamicBitSet,
    encoding: Option<Decode<'_>>,
) -> Result<()> {
    for alike in claims.sorted().filter(|it| it.len() > 1) {
        let mut entries = Vec::new();
        entries.try_reserve_exact(alike.len())?;
        for (by, index) in alike.map(Claimant::with_index) {
            let Some(entry) = archive.entry(index) else {
                continue;
            };
            let (_, name) = by.names_of(&entry, encoding)?;
            entries.push((destination_of(&name, EntryKind::File)?, by, index, entry));
        }
        sort_by(&mut entries, |a, b| (&a.0, a.1, a.2).cmp(&(&b.0, b.1, b.2)))?;
        for same in entries.chunk_by(|a, b| a.0 == b.0) {
            let files = same.partition_point(|it| it.1 == Claimant::FileOrSymlink);
            let (files, others) = same.split_at(files);
            let Some((.., first)) = files.first() else {
                continue;
            };
            // To those who go by the local headers, the place can be free.
            let mut is_free = true;
            for (here, .., entry) in files {
                let (local, name) = Claimant::Respelled(0).names_of(entry, encoding)?;
                is_free = is_free
                    && !local.is_empty()
                    && destination_of(&name, EntryKind::File)? != *here;
            }
            let others = || (others.iter()).filter(|it| !is_free || it.1 != Claimant::Respelled(0));
            let make_way = others().all(|it| it.1 == Claimant::Directory)
                && files.iter().all(|it| it.3.is_empty_file());
            let different = files.iter().find(|(.., entry)| {
                entry.header.raw_name() != first.header.raw_name() || entry.kind() != first.kind()
            });
            if let Some((.., entry)) = different.or_else(|| others().next().filter(|_| !make_way)) {
                return Err(entry.error(Problem::SharedPath).into());
            }
            if others().next().is_some() {
                files.iter().for_each(|it| is_picked.unset(it.2));
            }
        }
    }
    Ok(())
}

/// Some let such a `..` undo the name in front of it, and some drop it.
fn turns_back(name: &[u8]) -> bool {
    let names = strings::tokenize_any(name, b"/\\");
    strings::contains(name, b"..")
        && (names.skip_while(|it| matches!(*it, b"." | b".."))).any(|it| it == b"..")
}

/// To those who know the encoding, or else do not take a backslash for half of a character.
#[optimize(size)]
fn decode_for_others(raw_name: &[u8], encoding: Option<Decode<'_>>) -> Result<Vec<u8>> {
    if let Some(decode) = encoding {
        let mut decoded = Vec::new();
        match decode(raw_name, &mut decoded) {
            Err(Problem::OtherEncoding) => {}
            result => return Ok(result.map(|()| decoded)?),
        }
    }
    let slashed = gathered(
        raw_name
            .iter()
            .map(|&it| if it == b'\\' { b'/' } else { it }),
    )?;
    Ok(match decode_name(&slashed)? {
        Cow::Owned(decoded) => decoded,
        Cow::Borrowed(_) => slashed,
    })
}

/// Wherever anybody extracts it, as whatever.
#[optimize(size)]
fn may_select(filter: Filter<'_>, name: &[u8]) -> Result<bool> {
    let mut dropped = Vec::new();
    dropped.try_reserve_exact(name.len() + 3)?;
    for part in strings::tokenize_any(name, b"/\\").filter(|it| *it != b"..") {
        dropped.extend_from_slice(part);
        dropped.push(b'/');
    }
    let len = dropped.len();
    // unzip makes underscores of them.
    if let Some(dots @ (b"." | b"..")) = strings::tokenize_any(name, b"/\\").last() {
        dropped.extend(dots.iter().map(|_| b'_'));
    }
    if destination_of(&dropped, EntryKind::Directory)?.is_none() {
        return Ok(true);
    }
    for name in [name, &dropped[..len], &dropped] {
        if let Some(directory) = destination_of(name, EntryKind::Directory)?
            && (selects(filter, &directory) || selects(filter, &directory[..directory.len() - 1]))
        {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Unless that leads to `destination`.
#[optimize(size)]
fn claim_for_others(
    claims: &mut ByHash,
    (entry, index): (&Entry<'_>, usize),
    by: Claimant,
    destination: Option<&[u8]>,
    encoding: Option<Decode<'_>>,
) -> Result<()> {
    let (raw_name, name) = by.names_of(entry, encoding)?;
    if turns_back(raw_name) {
        return Err(entry.error(Problem::NameTurnsBack).into());
    }
    match destination_of(&name, entry.kind())? {
        Some(other) if Some(&*other) != destination => claim(claims, &other, index, by),
        _ => Ok(()),
    }
}

fn claim(claims: &mut ByHash, destination: &[u8], index: usize, by: Claimant) -> Result<()> {
    claims.add(
        hash(strings::trim_right(destination, b"/")),
        by.number(index),
    )
}

enum Place {
    Nowhere,
    PassedOver(Vec<u8>),
    Selected(Vec<u8>),
}

/// Of the entries that are not selected, only the directories are of interest.
#[inline(never)]
fn place_of(
    entry: &Entry<'_>,
    index: usize,
    filter: Option<Filter<'_>>,
    encoding: Option<Decode<'_>>,
    claims: &mut ByHash,
) -> Result<Place> {
    let (name, raw_name) = (entry.header.name()?, entry.header.raw_name());
    if strings::contains_char(&name, 0) {
        return Err(entry.error(Problem::NulInName).into());
    }
    if !entry.header.has_one_name() || !entry.header.has_similar_names() {
        return Err(entry.error(Problem::AmbiguousName).into());
    }
    // 4.4.17.1: it was read from standard input.
    let is_nameless = name.is_empty() && entry.kind() == EntryKind::File;
    // unzip keeps to the name in front of it.
    if raw_name.is_empty() && index != 0 {
        return Err(entry.error(Problem::AmbiguousName).into());
    }
    let problem = match turns_back(&name) || turns_back(raw_name) {
        true => Some(Problem::NameTurnsBack),
        false => (entry.has_contents_without_file() && !is_nameless)
            .then_some(Problem::ContentsWithoutFile),
    };
    if let Some(problem) = problem {
        return match filter {
            Some(filter)
                if !may_select(filter, &name)?
                    && !may_select(filter, &Claimant::Renamed.names_of(entry, encoding)?.1)?
                    && !may_select(filter, &Claimant::Undecoded.names_of(entry, encoding)?.1)? =>
            {
                Ok(Place::Nowhere)
            }
            _ => Err(entry.error(problem).into()),
        };
    }
    let kind = entry.kind();
    let destination = match is_nameless {
        true => Some(Vec::new()),
        false => destination_of(&name, kind)?,
    };
    if *name != *raw_name {
        let (entry, destination) = ((entry, index), destination.as_deref());
        claim_for_others(claims, entry, Claimant::Renamed, destination, encoding)?;
        // Otherwise, the bytes are those of no name in Unicode.
        if encoding.is_some() && strings::is_valid_utf8(raw_name) {
            claim_for_others(claims, entry, Claimant::Undecoded, destination, encoding)?;
        }
    }
    let Some(destination) = destination else {
        return Ok(Place::Nowhere);
    };
    let is_selected = filter.is_none_or(|filter| selects(filter, &destination));
    match kind {
        EntryKind::Directory => claim(claims, &destination, index, Claimant::Directory)?,
        EntryKind::File | EntryKind::Symlink if is_selected => {
            claim(claims, &destination, index, Claimant::FileOrSymlink)?;
        }
        EntryKind::File | EntryKind::Symlink => return Ok(Place::Nowhere),
    }
    Ok(match is_selected {
        true => Place::Selected(destination),
        false => Place::PassedOver(destination),
    })
}

#[inline(never)]
fn claim_for_local_names(
    archive: &Archive,
    encoding: Option<Decode<'_>>,
    claims: &mut ByHash,
) -> Result<()> {
    for (index, entry) in archive.entries().enumerate() {
        let names = entry.local_names().into_iter().enumerate();
        for (nth, _) in names.filter(|(_, name)| !name.is_empty()) {
            let destination = destination_of(&entry.header.name()?, entry.kind())?;
            let (by, destination) = (Claimant::Respelled(nth), destination.as_deref());
            claim_for_others(claims, (&entry, index), by, destination, encoding)?;
        }
    }
    Ok(())
}

#[inline(never)]
fn contents_of(entry: &Entry<'_>) -> Result<(Contents, EntryKind)> {
    let kind = entry.kind();
    let contents = match kind {
        EntryKind::Directory => entry.contents(),
        _ => entry.contents_to_decrypt(),
    };
    let contents = Contents {
        // There is nobody to count on the size.
        size_step: entry.size_step() * u64::from(entry.size() > PIECE_LEN as u64),
        ..contents.map_err(|problem| entry.error(problem))?
    };
    if !entry.has_one_type() {
        return Err(entry.error(Problem::AmbiguousType).into());
    }
    if kind != EntryKind::Directory {
        contents.check().map_err(|problem| entry.error(problem))?;
    }
    Ok((contents, kind))
}

/// A slip of the finger should come up as that, and before anything is written.
#[inline(never)]
#[optimize(size)]
fn try_password(
    archive: &Archive,
    input: View<'_>,
    chosen: &[Chosen],
    password: Option<&SharedBytes>,
) -> Result<()> {
    let encrypted = chosen.iter().filter(|it| it.contents.encryption.is_some());
    // The traditional kind checks one byte.
    for entry in encrypted.take(3) {
        let checked = reader_with(password).check_password(&input, &entry.contents);
        checked.map_err(|error| with_name(error, archive, entry.index))?;
        if let Some(Encryption::Aes { .. }) = entry.contents.encryption {
            break;
        }
    }
    Ok(())
}

/// Fails for all that can be told from the headers, before anything is decompressed. `pick` gets the destination. The directories that are not selected come second.
// Its callers are compiled for size. What is out of line above would take half as much code again in here.
#[inline(never)]
fn choose(
    archive: &mut Archive,
    input: View<'_>,
    filter: Option<Filter<'_>>,
    options: &ReadOptions<'_>,
    pick: &mut dyn FnMut(&Entry<'_>, Vec<u8>) -> Result<Option<Target>>,
) -> Result<(Vec<Chosen>, Vec<Target>)> {
    let encoding = options.encoding;
    if let Some(decode) = encoding {
        archive.decode_names(decode)?;
    }
    let (mut picked, mut claims, mut total) = (Vec::new(), ByHash::default(), 0u64);
    let mut passed_over = Vec::new();
    let mut is_picked = DynamicBitSet::init_empty(archive.entry_count())?;
    for (index, entry) in archive.entries().enumerate() {
        let destination = match place_of(&entry, index, filter, encoding, &mut claims)? {
            Place::Nowhere => continue,
            Place::PassedOver(destination) => {
                if let Ok(Some(with)) = pick(&entry, destination) {
                    passed_over.try_reserve(1)?;
                    passed_over.push(with);
                }
                continue;
            }
            Place::Selected(destination) => destination,
        };
        let directories = strings::count_char(&destination, b'/') as u64;
        if let Some(with) = pick(&entry, destination)? {
            total += directories * DIRECTORY_LEN;
            picked.try_reserve(1)?;
            picked.push((index, with));
            is_picked.set(index);
        }
    }
    archive.locate(&input, &|index| is_picked.is_set(index))?;
    claim_for_local_names(archive, encoding, &mut claims)?;
    settle_shared_paths(archive, claims, &mut is_picked, encoding)?;

    let limit = most_contents_of(input.size());
    let mut chosen = Vec::new();
    chosen.try_reserve_exact(picked.len())?;
    for (index, with) in picked {
        let Some(entry) = archive.entry(index).filter(|_| is_picked.is_set(index)) else {
            continue;
        };
        let (contents, kind) = contents_of(&entry)?;
        if kind != EntryKind::Directory {
            total = total.saturating_add(contents.size);
        }
        chosen.push(Chosen {
            index,
            contents,
            kind,
            with,
        });
    }
    // DEFLATE keeps to the limit by itself, but leaves nothing of it for others then.
    if !(chosen.iter()).all(|it| matches!(it.contents.method, method::STORE | method::DEFLATE)) {
        chosen.iter_mut().for_each(|it| it.contents.size_step = 0);
    }
    if total > limit {
        return Err(Problem::ContentsTooLarge(limit).into());
    }
    try_password(archive, input, &chosen, options.password.as_ref())?;
    Ok((chosen, passed_over))
}

/// Takes what the headers of `files` say from [`ReadOptions::max_contents`], and lets none of them be longer than that. Below [`most_contents_of`], not even DEFLATE keeps to a limit by itself.
fn hold_to_limit(files: &mut [Chosen], input: View<'_>, options: &ReadOptions<'_>) -> Result<()> {
    let limit = most_contents_of(input.size());
    let Some(max) = options.max_contents.filter(|max| *max < limit) else {
        return Ok(());
    };
    let mut budget = Budget::new(max);
    for file in files.iter_mut().filter(|it| it.kind == EntryKind::File) {
        budget.spend(file.contents.size)?;
        file.with.is_held_to_header = file.contents.size_step != 0;
        file.contents.size_step = 0;
    }
    Ok(())
}

#[optimize(size)]
fn with_name(error: Failure, archive: &Archive, index: usize) -> Failure {
    match (error, archive.entry(index)) {
        (Failure::Zip(error), Some(entry)) => entry.error(error.problem).into(),
        (error, _) => error,
    }
}

struct Queue {
    input: Input,
    password: Option<SharedBytes>,
    files: Vec<Chosen>,
    /// Of `files`. One thread takes all of it, in order.
    batches: Vec<Range<usize>>,
    next_batch: AtomicUsize,
    /// The index of the first entry that failed. Those in front of it go on, so it is the same one every time.
    first_failure: AtomicUsize,
    failure: Guarded<Option<Failure>>,
}

impl Queue {
    #[optimize(size)]
    fn new(input: Input, password: Option<SharedBytes>, files: Vec<Chosen>) -> Result<Self> {
        const FULL_BATCH: u64 = 256 * 1024;
        /// What any file weighs, in bytes.
        const OVERHEAD: u64 = FULL_BATCH / 16;
        let (mut weighed, mut start, mut weight) = (Vec::new(), 0, 0);
        for (at, file) in files.iter().enumerate() {
            weight += OVERHEAD + file.contents.size;
            if (files.get(at + 1)).is_none_or(|next| {
                weight >= FULL_BATCH && file.with.first_alike != next.with.first_alike
            }) {
                weighed.try_reserve(1)?;
                weighed.push((weight, start..at + 1));
                (start, weight) = (at + 1, 0);
            }
        }
        // What takes long begins first.
        sort_by_key(&mut weighed, |(weight, batch)| {
            (Reverse(weight / MIB), batch.start)
        })?;
        Ok(Self {
            input,
            password,
            files,
            batches: gathered(weighed.into_iter().map(|(_, batch)| batch))?,
            next_batch: AtomicUsize::new(0),
            first_failure: AtomicUsize::new(usize::MAX),
            failure: Guarded::init(None),
        })
    }

    fn reader(&self) -> Reader<'_> {
        reader_with(self.password.as_ref())
    }

    fn helpers(&self) -> usize {
        self.batches.len().saturating_sub(1)
    }

    /// The reader takes an encrypted file that goes on behind its size for one with another password. Another look tells them apart: with another password, it comes to an end long before.
    #[cold]
    #[optimize(size)]
    fn past_header(&self, file: &Chosen, error: Failure) -> Failure {
        let is_either = |error: &Failure| match error {
            Failure::Zip(error) => matches!(error.problem, Problem::DamagedOrWrongPassword),
            _ => false,
        };
        if !file.with.is_held_to_header || !is_either(&error) {
            return error;
        }
        let (mut reader, input) = (self.reader(), self.input.view());
        let (mut piece, mut produced) = (Vec::new(), 0);
        if reader.start(file.contents, Checksum::Verify).is_err() {
            return error;
        }
        loop {
            piece.clear();
            let read = reader.read(&input, &mut piece, PIECE_LEN);
            produced += piece.len() as u64;
            match read {
                Ok(Progress::More) => {}
                Err(_) if produced > file.contents.size => {
                    return Problem::InflatesBeyond(file.contents.size).into();
                }
                Ok(Progress::Done) | Err(_) => return error,
            }
        }
    }

    /// `read` gets a place in `files`.
    #[optimize(size)]
    fn work_off(&self, shift: &Shift<'_>, read: &mut dyn FnMut(usize) -> Result<()>) {
        let take = || (self.batches).get(self.next_batch.fetch_add(1, Ordering::Relaxed));
        while !shift.is_over()
            && let Some(batch) = take()
        {
            for at in batch.start..batch.end {
                let index = self.files[at].index;
                if index > self.first_failure.load(Ordering::Relaxed) {
                    continue;
                }
                if let Err(error) = read(at) {
                    let error = self.past_header(&self.files[at], error);
                    let mut failure = self.failure.lock();
                    if index < self.first_failure.fetch_min(index, Ordering::Relaxed) {
                        *failure = Some(error);
                    }
                }
            }
        }
    }

    #[optimize(size)]
    fn finish(mut self, archive: &Archive) -> Result<Vec<Chosen>> {
        let Some(error) = self.failure.get_mut().take() else {
            return Ok(self.files);
        };
        let index = self.first_failure.into_inner();
        let mut failed = self.files.iter().filter(|it| it.index == index);
        match with_name(error, archive, index) {
            Failure::Zip(bun_zip::Error {
                problem: Problem::InflatesBeyond(size),
                entry: Some(name),
            }) if failed.any(|it| it.with.is_held_to_header) => {
                Err(Failure::LongerThanHeader(name, size))
            }
            error => Err(error),
        }
    }
}

struct Extraction {
    queue: Queue,
    paths: Vec<OSPathChar>,
    disk: Destination,
    /// A directory takes one new file at a time, and the threads that wait for it in the kernel spin.
    lanes: [Mutex; 256],
}

impl Extraction {
    #[optimize(size)]
    fn extract(
        &self,
        file: &Chosen,
        path: &OSPath,
        reader: &mut Reader<'_>,
        buffer: &mut Vec<u8>,
    ) -> Result<()> {
        let input = self.queue.input.view();
        let read = |reader: &mut Reader<'_>, buffer: &mut Vec<u8>| {
            buffer.clear();
            reader.read(&input, buffer, PIECE_LEN)
        };
        let mut progress = read(reader, buffer)?;
        // Only the end tells for sure that it is the right password, or that the file is not longer than its header says.
        let is_in_doubt = file.contents.encryption.is_some() || file.with.is_held_to_header;
        if progress == Progress::More && is_in_doubt && self.disk.has(path) {
            while read(reader, buffer)? == Progress::More {}
            reader.start(file.contents, Checksum::Verify)?;
            progress = read(reader, buffer)?;
        }
        let turn = self.lanes[usize::from(file.with.lane)].lock_guard();
        let output = (self.disk.create_file(path, file.with.perm)).map_err(Failure::Write)?;
        drop(turn);
        let result = loop {
            if let Err(err) = output.write_all(buffer) {
                break Err(Failure::Write(with_path(&err, path)));
            }
            if progress == Progress::Done {
                break Ok(());
            }
            match read(reader, buffer) {
                Ok(next) => progress = next,
                Err(err) => break Err(err),
            }
        };
        self.disk.set_modified(output.fd(), file.with.modified);
        drop(output);
        result.inspect_err(|_| _ = self.disk.remove_file(path))
    }
}

impl Work for Extraction {
    #[optimize(size)]
    fn run(&self, shift: &Shift<'_>) {
        let (mut reader, mut buffer) = (self.queue.reader(), Vec::new());
        let mut path = OSPath::new();
        self.queue.work_off(shift, &mut |at| {
            let file = &self.queue.files[at];
            path.set(file.with.path_in(&self.paths));
            reader.start(file.contents, Checksum::Verify)?;
            self.extract(file, &path, &mut reader, &mut buffer)
        });
    }
}

/// For each of `hashes`, where it occurs first.
fn first_of_each(hashes: &[u64]) -> Result<Vec<usize>> {
    let mut by_hash = ByHash::default();
    by_hash.0.try_reserve_exact(hashes.len())?;
    (hashes.iter().enumerate()).try_for_each(|(at, &hash)| by_hash.add(hash, at))?;
    let mut first = gathered(0..hashes.len())?;
    for mut places in by_hash.sorted() {
        if let Some(head) = places.next() {
            places.for_each(|at| first[at] = head);
        }
    }
    Ok(first)
}

/// Returns whether symlinks that are there lead to any of `chosen`, and leaves out what they lead to a path that is excluded.
#[optimize(size)]
fn follow_symlinks(
    chosen: &mut Vec<Chosen>,
    passed_over: &mut Vec<Target>,
    paths: &[OSPathChar],
    disk: &Destination,
    filter: Option<Filter<'_>>,
) -> Result<bool> {
    let folder = |entry: &Chosen| match entry.kind {
        EntryKind::Directory => entry.with.path_in(paths),
        _ => bun_paths::dirname(entry.with.path_in(paths)).unwrap_or_default(),
    };
    let mut by_folder = gathered(chosen.iter().map(folder).zip(0..chosen.len()))?;
    sort_by(&mut by_folder, Ord::cmp)?;
    let mut has_followed = false;
    for same in by_folder.chunk_by(|a, b| a.0 == b.0) {
        let folder = same[0].0;
        let Some(real) = disk.where_symlinks_lead(folder) else {
            continue;
        };
        has_followed = true;
        let Some(filter) = filter else {
            break;
        };
        for &(_, at) in same {
            let Chosen { kind, with, .. } = &mut chosen[at];
            let path = OSPath::from(with.path_in(paths));
            with.is_left_out = match &real {
                Ok(real) => {
                    let name = Path::from(&path[folder.len()..]);
                    is_excluded(filter, &Path::join(&[real, &name]), *kind)
                }
                Err(_) if *kind == EntryKind::Symlink => true,
                Err(err) => return Err(Failure::Write(with_path(err, &path))),
            };
        }
    }
    let left_out = chosen.extract_if(.., |entry| entry.with.is_left_out);
    for directory in left_out.filter(|it| it.kind == EntryKind::Directory) {
        passed_over.try_reserve(1)?;
        passed_over.push(directory.with);
    }
    Ok(has_followed)
}

/// Sorted
#[optimize(size)]
fn identities(files: &[Chosen], paths: &[OSPathChar], disk: &Destination) -> Result<Vec<Identity>> {
    let (mut all, mut path) = (Vec::new(), OSPath::new());
    all.try_reserve_exact(files.len())?;
    for file in files {
        path.set(file.with.path_in(paths));
        all.extend(disk.identity_of(&path));
    }
    sort_by(&mut all, Ord::cmp)?;
    Ok(all)
}

/// Those of `directories` that have one of `taken` in them, outer ones first.
#[optimize(size)]
fn on_the_way<'a>(
    mut directories: Vec<Target>,
    paths: &[OSPathChar],
    taken: impl Iterator<Item = &'a [OSPathChar]>,
) -> Result<Vec<Target>> {
    if cfg!(windows) || directories.iter().all(|it| it.perm.is_none()) {
        return Ok(Vec::new());
    }
    let mut sorted = Vec::new();
    for path in taken {
        sorted.try_reserve(1)?;
        sorted.push(path);
    }
    sort_by(&mut sorted, Ord::cmp)?;
    directories.retain(|directory| {
        let slash = OSPathChar::from(b'/');
        let inside = || directory.path_in(paths).iter().chain([&slash]);
        let first = sorted.partition_point(|it| it.iter().lt(inside()));
        (sorted.get(first)).is_some_and(|it| it.iter().take(directory.path.len() + 1).eq(inside()))
    });
    sort_by_key(&mut directories, |it| (it.path.len(), it.path.start))?;
    Ok(directories)
}

/// Those with more than ASCII in them, in whatever folder: the way to one can lead through symlinks.
struct Names {
    /// Sorted
    hashes: Vec<u64>,
    /// Whether any is stored in another encoding
    are_mixed: bool,
}

impl Names {
    #[optimize(size)]
    fn of(archive: &Archive) -> Result<Self> {
        let (mut hashes, mut are_mixed) = (Vec::new(), false);
        for Entry { header, .. } in archive.entries() {
            let (stored, path) = (header.raw_name(), header.name()?);
            are_mixed |= !stored.is_ascii() && *path != *stored;
            for name in strings::tokenize_any(&path, b"/\\").filter(|it| !it.is_ascii()) {
                hashes.try_reserve(1)?;
                hashes.push(hash(name));
            }
        }
        hashes.sort_numbers();
        Ok(Self { hashes, are_mixed })
    }

    /// For a target that can be UTF-8 as well as what it is `decoded` from
    #[optimize(size)]
    fn speak_for(&self, target: &[u8], decoded: &[u8]) -> bool {
        let is_known = |name: &&[u8]| self.hashes.binary_search(&hash(name)).is_ok();
        let [known, others] =
            [target, decoded].map(|it| strings::split(it, b"/").filter(is_known).count());
        known >= others && (known > 0 || !self.are_mixed)
    }
}

/// Name by name, each of which need not be in `encoding`
#[optimize(size)]
fn decode_target(target: &[u8], encoding: Option<Decode<'_>>) -> Result<Vec<u8>> {
    // Where there are symlinks, a backslash is no slash. `decode_name` goes by whether there is one.
    let mut with_slash = Path::from(target);
    with_slash.extend_from_slice(b"/");
    let usual = decode_name(&with_slash)?;
    let (mut decoded, mut other) = (Vec::new(), Vec::new());
    for (stored, usual) in strings::split(target, b"/").zip(strings::split(&usual, b"/")) {
        other.clear();
        let name = match encoding.filter(|_| !stored.is_ascii()) {
            Some(decode) => match decode(stored, &mut other) {
                Err(Problem::OtherEncoding) => usual,
                result => result.map(|()| &*other)?,
            },
            None => usual,
        };
        decoded.try_reserve(name.len() + 1)?;
        decoded.extend_from_slice(name);
        decoded.push(b'/');
    }
    decoded.pop();
    Ok(decoded)
}

/// Returns how many files, directories and symlinks there are now. With `to_ms`, they have the times of their entries.
#[optimize(size)]
pub fn extract(
    input: Input,
    root: &[u8],
    filter: Option<Filter<'_>>,
    to_ms: Option<&dyn Fn(Modified) -> i64>,
    options: ReadOptions<'_>,
) -> Result<u32> {
    let mut archive = Archive::open(&input.view())?;
    let mut paths: Vec<OSPathChar> = Vec::new();
    let mut pick = |entry: &Entry<'_>, destination: Vec<u8>| {
        if destination.is_empty() {
            return match entry.has_contents_without_file() {
                true => Err(entry.error(Problem::ContentsWithoutFile).into()),
                false => Ok(None),
            };
        }
        let path = path_for(&destination).map_err(Failure::Write)?;
        let perm = match entry.header.unix_mode() {
            // To Windows, it means something else for a directory.
            0 if entry.kind() == EntryKind::Directory => None,
            0 => entry.header.is_read_only().then_some(0o444),
            mode => Some(mode & 0o777),
        };
        let start = paths.len();
        paths.try_reserve(path.len())?;
        paths.extend_from_slice(&path);
        Ok(Some(Target::new(start..paths.len(), perm)))
    };
    let (mut chosen, mut others) = choose(&mut archive, input.view(), filter, &options, &mut pick)?;
    if let Some(to_ms) = to_ms {
        for Chosen { index, with, .. } in &mut chosen {
            with.modified = archive.entry(*index).map(|it| to_ms(it.modified()));
        }
    }

    // Symlinks leave a file out only for a filter, and only in a destination that is there. Otherwise too much is known to be that before the destination is made.
    let is_settled = cfg!(not(unix))
        || filter.is_none()
        || (options.max_contents.is_some() && !bun_sys::exists(root));
    if is_settled {
        hold_to_limit(&mut chosen, input.view(), &options)?;
    }
    let disk = Destination::make(root).map_err(Failure::Write)?;
    let has_links = chosen.iter().any(|it| it.kind == EntryKind::Symlink);
    let has_followed = cfg!(unix)
        && (has_links || filter.is_some())
        && !disk.is_empty()
        && follow_symlinks(&mut chosen, &mut others, &paths, &disk, filter)?;
    if !is_settled {
        hold_to_limit(&mut chosen, input.view(), &options)?;
    }

    // Otherwise a directory that is listed behind what it contains would not get its permissions.
    sort_by_key(&mut chosen, |entry| match entry.kind {
        EntryKind::File => (0, 0, entry.index),
        EntryKind::Directory => (1, entry.with.path.len(), entry.index),
        EntryKind::Symlink => (2, 0, entry.index),
    })?;
    let count = chosen.partition_point(|it| it.kind != EntryKind::Symlink);
    let file_count = chosen.partition_point(|it| it.kind == EntryKind::File);
    let mut path = OSPath::new();

    let (mut symlinks, mut target) = (DeferredSymlinks::default(), Vec::new());
    let mut reader = reader_with(options.password.as_ref());
    let mut names = None;
    for link in (chosen[count..].iter()).filter(|it| it.contents.size < MAX_PATH_BYTES as u64) {
        target.clear();
        let read = reader.read_all(&input.view(), link.contents, Checksum::Verify, &mut target);
        read.map_err(|error| with_name(error, &archive, link.index))?;
        let entry = archive.entry(link.index);
        let in_header = entry.and_then(|it| it.link_target());
        if in_header.is_some_and(|it| !target.is_empty() && it != target) {
            return Err(with_name(
                Problem::AmbiguousType.into(),
                &archive,
                link.index,
            ));
        }
        let mut target = Cow::Borrowed(in_header.unwrap_or(&target));
        if cfg!(unix)
            && entry.is_some_and(|it| it.header.lacks_encoding_of(&target))
            && strings::count_char(&target, b'/') < MAX_DEPTH
        {
            let decoded = decode_target(&target, options.encoding)?;
            // A symlink whose own name is ASCII has no reason to be flagged.
            let is_utf8 = *decoded != *target && strings::is_valid_utf8(&target) && {
                let names = match &names {
                    Some(names) => names,
                    None => names.insert(Names::of(&archive)?),
                };
                names.speak_for(&target, &decoded)
            };
            if !is_utf8 {
                target = decoded.into();
            }
        }
        path.set(link.with.path_in(&paths));
        symlinks.add(&path, &target, link.with.modified, filter)?;
    }

    let taken = chosen[..count].iter().map(|it| it.with.path_in(&paths));
    let on_the_way = on_the_way(others, &paths, taken.chain(symlinks.paths()))?;
    let mut on_the_way = on_the_way.iter().peekable();
    // Whatever is wrong with one of them comes up later.
    let mut make_up_to = |len, path: &mut OSPath| {
        while let Some(directory) = on_the_way.next_if(|it| it.path.len() < len) {
            path.set(directory.path_in(&paths));
            let _ = disk.make_directory(path, directory.perm);
        }
    };
    for directory in &chosen[file_count..count] {
        make_up_to(directory.with.path.len(), &mut path);
        path.set(directory.with.path_in(&paths));
        (disk.make_directory(&path, directory.with.perm)).map_err(Failure::Write)?;
    }
    make_up_to(usize::MAX, &mut path);

    let directories = gathered(chosen.drain(file_count..count).map(|it| it.with))?;
    let mut files = chosen;
    files.truncate(file_count);
    let folders = gathered(files.iter().map(|file| {
        let folder = bun_paths::dirname(file.with.path_in(&paths));
        hash(slice_as_bytes(folder.unwrap_or_default()))
    }))?;
    for (at, first) in first_of_each(&folders)?.into_iter().enumerate() {
        if at == first {
            path.set(files[at].with.path_in(&paths));
            disk.make_folder_of(&path, &mut |_| {});
        }
        // With fewer, the directory is idle while a thread wakes up.
        files[at].with.lane = (folders[at] as usize)
            .wrapping_mul(3)
            .wrapping_add(at / 16 % 3) as u8;
    }
    let spellings = gathered(files.iter().map(|file| {
        path.set(file.with.path_in(&paths));
        hash(&folded(&Path::from(&path).into_portable()))
    }))?;
    for (file, first) in files.iter_mut().zip(first_of_each(&spellings)?) {
        file.with.first_alike = first;
    }
    sort_by_key(&mut files, |file| (file.with.first_alike, file.index))?;

    let queue = Queue::new(input, options.password, files)?;
    let helpers = queue.helpers();
    let extraction = Extraction {
        queue,
        paths,
        disk,
        lanes: [const { Mutex::new() }; _],
    };
    let Extraction {
        queue, paths, disk, ..
    } = work_together(extraction, helpers);
    let files = queue.finish(&archive)?;
    let extracted = match symlinks.may_replace(&disk) {
        true => identities(&files, &paths, &disk)?,
        false => Vec::new(),
    };
    let is_extracted = |identity| extracted.binary_search(&identity).is_ok();
    let is_kept = |stat: &Stat| match S::ISLNK(stat.st_mode as _) {
        true => has_followed,
        false => identity(stat).is_none_or(is_extracted),
    };
    let created = (symlinks.create(&disk, &is_kept, filter)).map_err(Failure::Write)?;
    for directory in &directories {
        path.set(directory.path_in(&paths));
        disk.set_modified_of_directory(&path, directory.modified);
    }
    Ok(count as u32 + created)
}

pub struct ReadFile {
    pub name: Vec<u8>,
    pub modified: Modified,
    pub data: Vec<u8>,
}

struct Reading {
    queue: Queue,
    data: Vec<OnceLock<Vec<u8>>>,
}

impl Work for Reading {
    #[optimize(size)]
    fn run(&self, shift: &Shift<'_>) {
        let (mut reader, input) = (self.queue.reader(), self.queue.input.view());
        self.queue.work_off(shift, &mut |at| {
            let (contents, mut data) = (self.queue.files[at].contents, Vec::new());
            reader.read_all(&input, contents, Checksum::Verify, &mut data)?;
            let _ = self.data[at].set(data);
            Ok(())
        });
    }
}

/// Only regular files, each named by its [`destination_of`].
#[optimize(size)]
pub fn read_files(
    input: Input,
    filter: Option<Filter<'_>>,
    options: ReadOptions<'_>,
) -> Result<Vec<ReadFile>> {
    let mut archive = Archive::open(&input.view())?;
    let mut names = Vec::new();
    let mut pick = |entry: &Entry<'_>, destination: Vec<u8>| {
        if entry.kind() != EntryKind::File && !entry.is_file_to_some() {
            return Ok(None);
        }
        names.try_reserve(1)?;
        names.push(destination);
        Ok(Some(Target::new(names.len() - 1..names.len(), None)))
    };
    let (mut files, _) = choose(&mut archive, input.view(), filter, &options, &mut pick)?;
    files.retain(|it| it.kind == EntryKind::File);
    hold_to_limit(&mut files, input.view(), &options)?;
    let data = gathered(files.iter().map(|_| OnceLock::new()))?;
    let queue = Queue::new(input, options.password, files)?;
    let helpers = queue.helpers();
    let Reading { queue, data } = work_together(Reading { queue, data }, helpers);
    let (files, mut read) = (queue.finish(&archive)?, Vec::new());
    read.try_reserve_exact(files.len())?;
    for (file, data) in files.iter().zip(data) {
        if let (Some(entry), Some(data)) = (archive.entry(file.index), data.into_inner()) {
            read.push(ReadFile {
                name: core::mem::take(&mut names[file.with.path.start]),
                modified: entry.modified(),
                data,
            });
        }
    }
    Ok(read)
}

/// See [`Archive::is_embedded`].
pub fn is_embedded(input: View<'_>) -> Result<bool> {
    Ok(Archive::open(&input)?.is_embedded())
}

/// Only regular files.
#[optimize(size)]
pub fn count_files(input: View<'_>) -> Result<usize> {
    let archive = Archive::open(&input)?;
    let files = archive.entries().filter(|it| it.kind() == EntryKind::File);
    Ok(files.count())
}
