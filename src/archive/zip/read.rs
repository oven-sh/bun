use core::cmp::Reverse;
use core::ops::Range;
use core::sync::atomic::{AtomicUsize, Ordering};
use std::borrow::Cow;
use std::sync::OnceLock;

use bun_collections::DynamicBitSet;
use bun_collections::index_sort::try_sort_slice_unstable_by as sort_by;
use bun_core::{slice_as_bytes, strings};
use bun_paths::{MAX_PATH_BYTES, OSPath, OSPathChar, Path};
use bun_sys::{E, Mode, S, Stat, Tag};
use bun_threading::{Guarded, Mutex};
use bun_zip::{
    Archive, Checksum, Contents, Decode, Encryption, Entry, EntryKind, Kind, Limit, Modified,
    Problem, Progress, Reader, Source, decode_name,
};

use crate::Failure;
use crate::crew::{Shift, Work, work_together};
use crate::extract::{
    DIRECTORY_LEN, DeferredSymlinks, Destination, Filter, Identity, destination_of, identity,
    is_excluded, most_contents_of, path_for, selects, with_path,
};
use crate::input::{Input, Result, SharedBytes, View};

const MIB: u64 = 1024 * 1024;

#[derive(Default)]
pub struct ReadOptions<'a> {
    pub password: Option<SharedBytes>,
    /// For the names that the archive does not have in Unicode
    pub encoding: Option<Decode<'a>>,
    /// Of the contents of all entries that are read
    pub max_size: Option<u64>,
}

/// What it takes to get at the contents, on any thread
struct Access {
    password: Option<SharedBytes>,
    limit: Limit,
}

impl Access {
    fn reader(&self) -> Reader<'_> {
        Reader::new(
            self.password.as_ref().map(|it| (**it).as_ref()),
            &self.limit,
        )
    }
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
        self.0.sort_unstable();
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
    /// The same for paths that differ in case at most, and in their order.
    first_alike: usize,
    /// In `Extraction::lanes`, of which a directory has a few.
    lane: u8,
    is_left_out: bool,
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
            entries.push((destination_of(&name, false)?, by, index, entry));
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
                is_free = is_free && !local.is_empty() && destination_of(&name, false)? != *here;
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
    if destination_of(&dropped, true)?.is_none() {
        return Ok(true);
    }
    for name in [name, &dropped[..len], &dropped] {
        if let Some(directory) = destination_of(name, true)?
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
    match destination_of(&name, entry.kind() == EntryKind::Directory)? {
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

/// Where an entry goes, and whether it is selected. Of those that are not, only the directories are of interest.
#[inline(never)]
fn place_of(
    entry: &Entry<'_>,
    index: usize,
    filter: Option<Filter<'_>>,
    encoding: Option<Decode<'_>>,
    claims: &mut ByHash,
) -> Result<Option<(Vec<u8>, bool)>> {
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
                Ok(None)
            }
            _ => Err(entry.error(problem).into()),
        };
    }
    let is_directory = entry.kind() == EntryKind::Directory;
    let destination = match is_nameless {
        true => Some(Vec::new()),
        false => destination_of(&name, is_directory)?,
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
        return Ok(None);
    };
    let is_selected = filter.is_none_or(|filter| selects(filter, &destination));
    match (is_directory, is_selected) {
        (true, _) => claim(claims, &destination, index, Claimant::Directory)?,
        (false, true) => claim(claims, &destination, index, Claimant::FileOrSymlink)?,
        (false, false) => return Ok(None),
    }
    Ok(Some((destination, is_selected)))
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
            let is_directory = entry.kind() == EntryKind::Directory;
            let destination = destination_of(&entry.header.name()?, is_directory)?;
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
    access: &Access,
) -> Result<()> {
    let encrypted = chosen.iter().filter(|it| it.contents.encryption.is_some());
    // The traditional kind checks one byte.
    for entry in encrypted.take(3) {
        let checked = access.reader().check_password(&input, &entry.contents);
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
    options: ReadOptions<'_>,
    pick: &mut dyn FnMut(&Entry<'_>, Vec<u8>) -> Result<Option<Target>>,
) -> Result<(Vec<Chosen>, Vec<Target>, Access)> {
    let encoding = options.encoding;
    if let Some(decode) = encoding {
        archive.decode_names(decode)?;
    }
    let (limit, directory_len) = match options.max_size {
        Some(max) => (Limit::new(max, Problem::ContentsOverLimit(max)), 0),
        None => {
            let max = most_contents_of(input.size());
            (
                Limit::new(max, Problem::ContentsTooLarge(max)),
                DIRECTORY_LEN,
            )
        }
    };
    let (mut picked, mut claims, mut total) = (Vec::new(), ByHash::default(), 0u64);
    let mut passed_over = Vec::new();
    let mut is_picked = DynamicBitSet::init_empty(archive.entry_count())?;
    for (index, entry) in archive.entries().enumerate() {
        let place = place_of(&entry, index, filter, encoding, &mut claims)?;
        let Some((destination, is_selected)) = place else {
            continue;
        };
        if !is_selected {
            if let Ok(Some(with)) = pick(&entry, destination) {
                passed_over.try_reserve(1)?;
                passed_over.push(with);
            }
            continue;
        }
        let directories = strings::count_char(&destination, b'/') as u64;
        if let Some(with) = pick(&entry, destination)? {
            total += directories * directory_len;
            picked.try_reserve(1)?;
            picked.push((index, with));
            is_picked.set(index);
        }
    }
    archive.locate(&input, &|index| is_picked.is_set(index))?;
    claim_for_local_names(archive, encoding, &mut claims)?;
    settle_shared_paths(archive, claims, &mut is_picked, encoding)?;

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
    limit.take(total)?;
    let password = options.password;
    let access = Access { password, limit };
    try_password(archive, input, &chosen, &access)?;
    Ok((chosen, passed_over, access))
}

#[optimize(size)]
fn with_name(error: Failure, archive: &Archive, index: usize) -> Failure {
    match (error, archive.entry(index)) {
        (Failure::Zip(error), Some(entry)) if error.problem.kind() != Kind::ArchiveTooLarge => {
            entry.error(error.problem).into()
        }
        (error, _) => error,
    }
}

struct Queue {
    input: Input,
    access: Access,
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
    fn new(input: Input, access: Access, files: Vec<Chosen>) -> Result<Self> {
        const FULL_BATCH: u64 = 256 * 1024;
        /// What any file weighs, in bytes.
        const OVERHEAD: u64 = FULL_BATCH / 16;
        let (mut weighed, mut start, mut weight) = (Vec::new(), 0, 0);
        for (at, file) in files.iter().enumerate() {
            weight = (OVERHEAD + file.contents.size).saturating_add(weight);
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
            access,
            files,
            batches: gathered(weighed.into_iter().map(|(_, batch)| batch))?,
            next_batch: AtomicUsize::new(0),
            first_failure: AtomicUsize::new(usize::MAX),
            failure: Guarded::init(None),
        })
    }

    fn helpers(&self) -> usize {
        self.batches.len().saturating_sub(1)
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
        match self.failure.get_mut().take() {
            Some(error) => Err(with_name(error, archive, self.first_failure.into_inner())),
            None => Ok(self.files),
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
        // Only the CRC-32 tells for sure that it is the right password.
        if let (Progress::More, Some(Encryption::Traditional { .. })) =
            (progress, file.contents.encryption)
            && self.disk.has(path)
        {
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
        let (mut reader, mut buffer) = (self.queue.access.reader(), Vec::new());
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
                    is_excluded(
                        filter,
                        &Path::join(&[real, &name]),
                        *kind == EntryKind::File,
                    )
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

/// Sorted. Fails if the file system has made one file of entries with different paths, which it does not leave there.
#[optimize(size)]
fn identities(
    files: &[Chosen],
    paths: &[OSPathChar],
    disk: &Destination,
) -> Result<Vec<(Identity, usize)>> {
    let (mut all, mut path) = (Vec::new(), OSPath::new());
    all.try_reserve_exact(files.len())?;
    for (at, file) in files.iter().enumerate() {
        path.set(file.with.path_in(paths));
        all.extend(disk.identity_of(&path).map(|identity| (identity, at)));
    }
    sort_by_key(&mut all, |&(identity, at)| (identity, files[at].index))?;
    let mut first_failure: Option<&Chosen> = None;
    for &[(identity, first), (next_identity, next)] in all.array_windows() {
        let (first, next) = (files[first].with.path_in(paths), &files[next]);
        if identity != next_identity || first == next.with.path_in(paths) {
            continue;
        }
        // Somebody else can have replaced one, and the other can have got its number.
        let mut is_still = |it| {
            path.set(it);
            disk.identity_of(&path) == Some(identity)
        };
        if is_still(first) && is_still(next.with.path_in(paths)) {
            let _ = disk.remove_file(&path);
            first_failure = first_failure
                .filter(|it| it.index < next.index)
                .or(Some(next));
        }
    }
    let Some(file) = first_failure else {
        return Ok(all);
    };
    path.set(file.with.path_in(paths));
    let taken = bun_sys::Error::from_code(E::EEXIST, Tag::open);
    Err(Failure::Write(with_path(&taken, &path)))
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

fn last_name(path: &[u8]) -> &[u8] {
    let path = strings::trim_right(path, b"/");
    strings::last_index_of_char(path, b'/').map_or(path, |at| &path[at + 1..])
}

/// As it is stored, and in UTF-8
type Spelling<'a> = (&'a [u8], Cow<'a, [u8]>);

/// Of the last name in each path, unless it is ASCII. Sorted.
#[optimize(size)]
fn spellings_in(archive: &Archive) -> Result<Vec<Spelling<'_>>> {
    let mut all = Vec::new();
    for Entry { header, .. } in archive.entries() {
        let stored = last_name(header.raw_name());
        if stored.is_ascii() {
            continue;
        }
        let name = match header.name()? {
            Cow::Borrowed(path) => last_name(path).into(),
            Cow::Owned(path) => gathered(last_name(&path).iter().copied())?.into(),
        };
        all.try_reserve(1)?;
        all.push((stored, name));
    }
    sort_by(&mut all, Ord::cmp)?;
    Ok(all)
}

/// Like the names that it leads to, and `None` if that is too long. `encoding` is for those that are not in `spellings`.
#[optimize(size)]
fn decode_target(
    target: &[u8],
    spellings: &[Spelling<'_>],
    encoding: Option<Decode<'_>>,
    may_be_utf8: bool,
) -> Result<Option<Vec<u8>>> {
    let (usual, mut decoded, mut other) = (decode_name(target)?, Vec::new(), Vec::new());
    decoded.try_reserve_exact(MAX_PATH_BYTES)?;
    // Otherwise, the path of what it leads to is not either, whatever its folders are flagged as.
    let is_utf8 = *usual == *target;
    for (stored, usual) in strings::split(target, b"/").zip(strings::split(&usual, b"/")) {
        let listed = spellings.get(spellings.partition_point(|it| it.0 < stored));
        let listed = listed.filter(|it| it.0 == stored && (is_utf8 || *it.1 != *stored));
        let is_unicode = stored.is_ascii() || (may_be_utf8 && is_utf8);
        other.clear();
        let name = match (listed, encoding) {
            (Some((_, name)), _) => name,
            (None, Some(decode)) if !is_unicode => match decode(stored, &mut other) {
                Err(Problem::OtherEncoding) => usual,
                result => result.map(|()| &*other)?,
            },
            (None, _) => usual,
        };
        if decoded.len() + name.len() >= MAX_PATH_BYTES {
            return Ok(None);
        }
        decoded.extend_from_slice(name);
        decoded.push(b'/');
    }
    decoded.pop();
    Ok(Some(decoded))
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
    let (mut archive, encoding) = (Archive::open(&input.view())?, options.encoding);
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
    let (mut chosen, mut others, access) =
        choose(&mut archive, input.view(), filter, options, &mut pick)?;
    if let Some(to_ms) = to_ms {
        for Chosen { index, with, .. } in &mut chosen {
            with.modified = archive.entry(*index).map(|it| to_ms(it.modified()));
        }
    }

    let disk = Destination::make(root).map_err(Failure::Write)?;
    let has_links = chosen.iter().any(|it| it.kind == EntryKind::Symlink);
    let has_followed = cfg!(unix)
        && (has_links || filter.is_some())
        && !disk.is_empty()
        && follow_symlinks(&mut chosen, &mut others, &paths, &disk, filter)?;

    // Otherwise a directory that is listed behind what it contains would not get its permissions.
    sort_by_key(&mut chosen, |entry| match entry.kind {
        EntryKind::File => (0, 0, entry.index),
        EntryKind::Directory => (1, entry.with.path.len(), entry.index),
        EntryKind::Symlink => (2, 0, entry.index),
    })?;
    let count = chosen.partition_point(|it| it.kind != EntryKind::Symlink);
    let file_count = chosen.partition_point(|it| it.kind == EntryKind::File);
    let mut path = OSPath::new();

    let (mut symlinks, mut reader, mut target) =
        (DeferredSymlinks::default(), access.reader(), Vec::new());
    let spellings = match cfg!(unix) && has_links {
        true => spellings_in(&archive)?,
        false => Vec::new(),
    };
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
        if entry.is_some_and(|it| it.header.lacks_encoding_of(&target)) {
            let may_be_utf8 = !archive.has_decoded_names();
            match decode_target(&target, &spellings, encoding, may_be_utf8)? {
                Some(decoded) => target = decoded.into(),
                None => continue,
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
        bun_wyhash::hash_ascii_lowercase(0, slice_as_bytes(file.with.path_in(&paths)))
    }))?;
    for (file, first) in files.iter_mut().zip(first_of_each(&spellings)?) {
        file.with.first_alike = first;
    }
    sort_by_key(&mut files, |file| (file.with.first_alike, file.index))?;

    let queue = Queue::new(input, access, files)?;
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
    let extracted = match disk.has_made_way() || symlinks.may_replace(&disk) {
        true => identities(&queue.files, &paths, &disk),
        false => Ok(Vec::new()),
    };
    let extracted = queue.finish(&archive).and(extracted)?;
    let is_extracted = |identity| (extracted.binary_search_by_key(&identity, |it| it.0)).is_ok();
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
        let (mut reader, input) = (self.queue.access.reader(), self.queue.input.view());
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
    let (mut files, _, access) = choose(&mut archive, input.view(), filter, options, &mut pick)?;
    files.retain(|it| it.kind == EntryKind::File);
    let data = gathered(files.iter().map(|_| OnceLock::new()))?;
    let queue = Queue::new(input, access, files)?;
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
