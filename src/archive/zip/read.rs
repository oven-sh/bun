use core::cmp::Reverse;
use core::ops::Range;
use core::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;

use bun_collections::DynamicBitSet;
use bun_core::{slice_as_bytes, strings};
use bun_paths::{MAX_PATH_BYTES, OSPath, OSPathChar, Path};
use bun_sys::{E, Mode, S, Stat, Tag};
use bun_threading::{Guarded, Mutex};
use bun_zip::{
    Archive, Checksum, Contents, Entry, EntryKind, Modified, Problem, Progress, Reader, Source,
};

use super::destination::{
    DeferredSymlinks, Destination, Filter, Identity, Verdict, destination_of, identity, path_for,
    with_path,
};
use crate::Failure;
use crate::crew::{Shift, Work, work_together};
use crate::input::{Input, Result, View};

const MIB: u64 = 1024 * 1024;

fn gathered<T>(items: impl ExactSizeIterator<Item = T>) -> Result<Vec<T>> {
    let mut all = Vec::new();
    all.try_reserve_exact(items.len())?;
    all.extend(items);
    Ok(all)
}

/// An entry that the filter lets through.
struct Chosen<T> {
    index: usize,
    contents: Contents,
    kind: EntryKind,
    with: T,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
enum Claimant {
    FileOrSymlink,
    Directory,
    /// It is extracted somewhere else, but not by all.
    Renamed,
}

/// To a path.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Claim {
    /// Of the path.
    hash: u64,
    index: usize,
    by: Claimant,
}

/// One entry hides another only if it does so for everybody.
fn check_for_shared_paths(archive: &Archive, mut claims: Vec<Claim>) -> Result<()> {
    claims.sort_unstable();
    for alike in (claims.chunk_by(|a, b| a.hash == b.hash)).filter(|it| it.len() > 1) {
        let mut entries = Vec::new();
        entries.try_reserve_exact(alike.len())?;
        for claim in alike {
            let Some(entry) = archive.entry(claim.index) else {
                continue;
            };
            let name = match claim.by {
                Claimant::Renamed => entry.header.fallback_name()?,
                _ => entry.header.name()?,
            };
            entries.push((destination_of(&name, false)?, claim.by, claim.index, entry));
        }
        entries.sort_unstable_by(|a, b| (&a.0, a.1, a.2).cmp(&(&b.0, b.1, b.2)));
        for [(path, by, _, first), (next_path, next_by, _, next)] in entries.array_windows() {
            let is_repeated = by == next_by
                && first.header.raw_name() == next.header.raw_name()
                && first.kind() == next.kind();
            if path == next_path && *by == Claimant::FileOrSymlink && !is_repeated {
                return Err(next.error(Problem::SharedPath).into());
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

/// Every code page has ASCII. The last letter in front of something else can be a part of it.
fn may_stand_for(fallback: &[u8], path: &[u8]) -> bool {
    let start = path.iter().take_while(|it| it.is_ascii()).count();
    let end = path.iter().rev().take_while(|it| it.is_ascii()).count();
    start != path.len()
        && fallback.starts_with(&path[..start.saturating_sub(1)])
        && fallback.ends_with(&path[path.len() - end..])
}

/// Fails for all that can be told from the headers, before anything is decompressed. `pick` gets the destination.
fn choose<T>(
    archive: &mut Archive,
    input: View<'_>,
    filter: Option<Filter<'_>>,
    mut pick: impl FnMut(&Entry<'_>, Vec<u8>) -> Result<Option<T>>,
) -> Result<Vec<Chosen<T>>> {
    /// On disk. In the archive, it takes 2 bytes in each header.
    const DIRECTORY_LEN: u64 = 4096;
    let (mut picked, mut claims, mut total) = (Vec::new(), Vec::new(), 0u64);
    let mut is_picked = DynamicBitSet::init_empty(archive.entry_count())?;
    for (index, entry) in archive.entries().enumerate() {
        let (name, raw_name) = (entry.header.name()?, entry.header.raw_name());
        if strings::contains_char(&name, 0) || strings::contains_char(raw_name, 0) {
            return Err(entry.error(Problem::NulInName).into());
        }
        if !entry.header.has_one_name() {
            return Err(entry.error(Problem::AmbiguousName).into());
        }
        if turns_back(&name) || turns_back(raw_name) {
            return Err(entry.error(Problem::NameTurnsBack).into());
        }
        if entry.has_contents_without_file() {
            return Err(entry.error(Problem::ContentsWithoutFile).into());
        }
        let is_directory = entry.kind() == EntryKind::Directory;
        let destination = destination_of(&name, is_directory)?;
        let mut claim = |destination: &[u8], by| {
            let hash = bun_wyhash::hash(strings::trim_right(destination, b"/"));
            (claims.try_reserve(1)).map(|()| claims.push(Claim { hash, index, by }))
        };
        if *name != *raw_name {
            let fallback = destination_of(&entry.header.fallback_name()?, is_directory)?;
            if fallback != destination {
                let path = destination.as_deref().unwrap_or_default();
                let Some(fallback) = fallback.filter(|it| may_stand_for(it, path)) else {
                    return Err(entry.error(Problem::AmbiguousName).into());
                };
                claim(&fallback, Claimant::Renamed)?;
            }
        }
        let Some(destination) = destination else {
            continue;
        };
        if is_directory {
            claim(&destination, Claimant::Directory)?;
        }
        if filter.is_some_and(|filter| filter(&destination) != Verdict::Selected) {
            continue;
        }
        if !is_directory {
            claim(&destination, Claimant::FileOrSymlink)?;
        }
        let directories = strings::count_char(&destination, b'/') as u64;
        if let Some(with) = pick(&entry, destination)? {
            total += directories * DIRECTORY_LEN;
            picked.try_reserve(1)?;
            picked.push((index, with));
            is_picked.set(index);
        }
    }
    check_for_shared_paths(archive, claims)?;
    archive.locate(&input, |index| is_picked.is_set(index))?;

    // What DEFLATE can make of the input, 258 bytes of 2 bits, as for a tarball.
    let limit = input.size().saturating_mul(1032).max(64 * MIB);
    let mut chosen = Vec::new();
    chosen.try_reserve_exact(picked.len())?;
    for (index, with) in picked {
        let Some(entry) = archive.entry(index) else {
            continue;
        };
        let contents = entry.contents().map_err(|problem| entry.error(problem))?;
        if !entry.has_one_type() {
            return Err(entry.error(Problem::AmbiguousType).into());
        }
        let kind = entry.kind();
        if kind != EntryKind::Directory {
            contents.check().map_err(|problem| entry.error(problem))?;
            total = total.saturating_add(contents.size);
        }
        chosen.push(Chosen {
            index,
            contents,
            kind,
            with,
        });
    }
    match total <= limit {
        true => Ok(chosen),
        false => Err(Problem::ContentsTooLarge(limit).into()),
    }
}

fn with_name(error: Failure, archive: &Archive, index: usize) -> Failure {
    match (error, archive.entry(index)) {
        (Failure::Zip(error), Some(entry)) => entry.error(error.problem).into(),
        (error, _) => error,
    }
}

struct Queue<T> {
    input: Input,
    files: Vec<Chosen<T>>,
    /// Of `files`. One thread takes all of it, in order.
    batches: Vec<Range<usize>>,
    next_batch: AtomicUsize,
    /// The index of the first entry that failed. Those in front of it go on, so it is the same one every time.
    first_failure: AtomicUsize,
    failure: Guarded<Option<Failure>>,
}

impl<T> Queue<T> {
    fn new(
        input: Input,
        files: Vec<Chosen<T>>,
        stay_together: impl Fn(&T, &T) -> bool,
    ) -> Result<Self> {
        const FULL_BATCH: u64 = 256 * 1024;
        /// What any file weighs, in bytes.
        const OVERHEAD: u64 = FULL_BATCH / 16;
        let (mut weighed, mut start, mut weight) = (Vec::new(), 0, 0);
        for (at, file) in files.iter().enumerate() {
            weight += OVERHEAD + file.contents.size;
            let next = files.get(at + 1);
            if next
                .is_none_or(|next| weight >= FULL_BATCH && !stay_together(&file.with, &next.with))
            {
                weighed.try_reserve(1)?;
                weighed.push((weight, start..at + 1));
                (start, weight) = (at + 1, 0);
            }
        }
        // What takes long begins first.
        weighed.sort_unstable_by_key(|(weight, batch)| (Reverse(weight / MIB), batch.start));
        Ok(Self {
            input,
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

    fn work_off<W: Work>(
        &self,
        shift: &Shift<'_, W>,
        mut read: impl FnMut(&Chosen<T>) -> Result<()>,
    ) {
        let take = || (self.batches).get(self.next_batch.fetch_add(1, Ordering::Relaxed));
        while !shift.is_over()
            && let Some(batch) = take()
        {
            for file in &self.files[batch.start..batch.end] {
                if file.index > self.first_failure.load(Ordering::Relaxed) {
                    continue;
                }
                if let Err(error) = read(file) {
                    let mut failure = self.failure.lock();
                    if file.index < self.first_failure.fetch_min(file.index, Ordering::Relaxed) {
                        *failure = Some(error);
                    }
                }
            }
        }
    }

    fn finish(mut self, archive: &Archive) -> Result<Vec<Chosen<T>>> {
        match self.failure.get_mut().take() {
            Some(error) => Err(with_name(error, archive, self.first_failure.into_inner())),
            None => Ok(self.files),
        }
    }
}

struct Target {
    /// In `Extraction::paths`.
    path: Range<usize>,
    perm: Option<Mode>,
    /// The same for paths that differ in case at most, and in their order.
    first_alike: usize,
    /// In `Extraction::lanes`, of which a directory has a few.
    lane: u8,
    is_left_out: bool,
}

impl Target {
    fn path_in<'a>(&self, paths: &'a [OSPathChar]) -> &'a [OSPathChar] {
        &paths[self.path.start..self.path.end]
    }
}

struct Extraction {
    queue: Queue<Target>,
    paths: Vec<OSPathChar>,
    disk: Destination,
    /// A directory takes one new file at a time, and the threads that wait for it in the kernel spin.
    lanes: [Mutex; 256],
}

impl Extraction {
    fn extract(
        &self,
        file: &Chosen<Target>,
        path: &OSPath,
        reader: &mut Reader,
        buffer: &mut Vec<u8>,
    ) -> Result<()> {
        /// A file up to this size is only created once it has turned out to be intact.
        const PIECE_LEN: usize = 1 << 20;
        let input = self.queue.input.view();
        let mut read = |buffer: &mut Vec<u8>| {
            buffer.clear();
            reader.read(&input, buffer, PIECE_LEN)
        };
        let mut progress = read(buffer)?;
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
            match read(buffer) {
                Ok(next) => progress = next,
                Err(err) => break Err(err),
            }
        };
        drop(output);
        result.inspect_err(|_| _ = self.disk.remove_file(path))
    }
}

impl Work for Extraction {
    fn run(&self, shift: &Shift<'_, Self>) {
        let (mut reader, mut buffer, mut path) = (Reader::default(), Vec::new(), OSPath::new());
        self.queue.work_off(shift, |file| {
            path.set(file.with.path_in(&self.paths));
            reader.start(file.contents, Checksum::Verify)?;
            self.extract(file, &path, &mut reader, &mut buffer)
        });
    }
}

/// For each of `hashes`, where it occurs first.
fn first_of_each(hashes: &[u64]) -> Result<Vec<usize>> {
    let mut sorted = gathered(hashes.iter().enumerate().map(|(at, hash)| (hash, at)))?;
    sorted.sort_unstable();
    let mut first = gathered(0..hashes.len())?;
    for same in sorted.chunk_by(|a, b| a.0 == b.0) {
        same.iter().for_each(|&(_, at)| first[at] = same[0].1);
    }
    Ok(first)
}

/// Returns whether symlinks that are there lead to any of `chosen`, and leaves out what they lead to a path that is excluded.
fn follow_symlinks(
    chosen: &mut Vec<Chosen<Target>>,
    paths: &[OSPathChar],
    disk: &Destination,
    filter: Option<Filter<'_>>,
) -> Result<bool> {
    let folder = |entry: &Chosen<Target>| match entry.kind {
        EntryKind::Directory => entry.with.path_in(paths),
        _ => bun_paths::dirname(entry.with.path_in(paths)).unwrap_or_default(),
    };
    let mut by_folder = gathered(chosen.iter().map(folder).zip(0..chosen.len()))?;
    by_folder.sort_unstable();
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
    chosen.retain(|entry| !entry.with.is_left_out);
    Ok(has_followed)
}

/// A symlink can stand for a file or for a directory.
fn is_excluded(filter: Filter<'_>, path: &[u8], kind: EntryKind) -> bool {
    let mut as_directory = Path::from(path);
    as_directory.extend_from_slice(b"/");
    (kind != EntryKind::Directory && filter(path) == Verdict::Excluded)
        || (kind != EntryKind::File && filter(&as_directory) == Verdict::Excluded)
}

/// Whether `filter` selects what the symlink at `path` leads to.
fn selects_target(filter: Filter<'_>, path: &[u8], target: &[u8]) -> bool {
    let mut target = Path::join(&[bun_paths::dirname_or_root(path), target]);
    let len = strings::trim_right(&target, b"/").len();
    target.truncate(len);
    if target.as_bytes() == b"." {
        return filter(b"") == Verdict::Selected;
    }
    let as_file = filter(&target);
    target.extend_from_slice(b"/");
    let verdicts = [as_file, filter(&target)];
    verdicts.contains(&Verdict::Selected) && !verdicts.contains(&Verdict::Excluded)
}

/// Sorted. Fails if the file system has made one file of entries with different paths, which it does not leave there.
fn identities(
    files: &[Chosen<Target>],
    paths: &[OSPathChar],
    disk: &Destination,
) -> Result<Vec<(Identity, usize)>> {
    let (mut all, mut path) = (Vec::new(), OSPath::new());
    all.try_reserve_exact(files.len())?;
    for (at, file) in files.iter().enumerate() {
        path.set(file.with.path_in(paths));
        all.extend(disk.identity_of(&path).map(|identity| (identity, at)));
    }
    all.sort_unstable_by_key(|&(identity, at)| (identity, files[at].index));
    let mut first_failure: Option<&Chosen<Target>> = None;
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

/// Returns how many files, directories and symlinks there are now.
pub fn extract(input: Input, root: &[u8], filter: Option<Filter<'_>>) -> Result<u32> {
    let mut archive = Archive::open(&input.view())?;
    let mut paths: Vec<OSPathChar> = Vec::new();
    let mut chosen = choose(&mut archive, input.view(), filter, |entry, destination| {
        let path = path_for(&destination).map_err(Failure::Write)?;
        let start = paths.len();
        paths.try_reserve(path.len())?;
        paths.extend_from_slice(&path);
        Ok(Some(Target {
            path: start..paths.len(),
            perm: Some(entry.header.unix_mode())
                .filter(|&mode| mode != 0)
                .map(|mode| mode & 0o777),
            first_alike: 0,
            lane: 0,
            is_left_out: false,
        }))
    })?;

    let disk = Destination::make(root).map_err(Failure::Write)?;
    let has_links = chosen.iter().any(|it| it.kind == EntryKind::Symlink);
    let has_followed = cfg!(unix)
        && (has_links || filter.is_some())
        && !disk.is_empty()
        && follow_symlinks(&mut chosen, &paths, &disk, filter)?;

    // Otherwise a directory that is listed behind what it contains would not get its permissions.
    chosen.sort_unstable_by_key(|entry| match entry.kind {
        EntryKind::File => (0, 0, entry.index),
        EntryKind::Directory => (1, entry.with.path.len(), entry.index),
        EntryKind::Symlink => (2, 0, entry.index),
    });
    let count = chosen.partition_point(|it| it.kind != EntryKind::Symlink);
    let file_count = chosen.partition_point(|it| it.kind == EntryKind::File);
    let mut path = OSPath::new();

    let may_lead = |path: &[u8], target: &[u8]| {
        filter.is_none_or(|filter| {
            !is_excluded(filter, path, EntryKind::Symlink) && selects_target(filter, path, target)
        })
    };
    let (mut symlinks, mut reader, mut target) =
        (DeferredSymlinks::default(), Reader::default(), Vec::new());
    for link in (chosen[count..].iter()).filter(|it| it.contents.size < MAX_PATH_BYTES as u64) {
        target.clear();
        let read = reader.read_all(&input.view(), link.contents, Checksum::Verify, &mut target);
        read.map_err(|error| with_name(error, &archive, link.index))?;
        path.set(link.with.path_in(&paths));
        symlinks.add(&path, &target, &may_lead)?;
    }

    for directory in &chosen[file_count..count] {
        path.set(directory.with.path_in(&paths));
        (disk.make_directory(&path, directory.with.perm)).map_err(Failure::Write)?;
    }

    let mut files = chosen;
    files.truncate(file_count);
    let folders = gathered(files.iter().map(|file| {
        let folder = bun_paths::dirname(file.with.path_in(&paths));
        bun_wyhash::hash(slice_as_bytes(folder.unwrap_or_default()))
    }))?;
    for (at, first) in first_of_each(&folders)?.into_iter().enumerate() {
        if at == first {
            path.set(files[at].with.path_in(&paths));
            disk.make_folder_of(&path);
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
    files.sort_unstable_by_key(|file| (file.with.first_alike, file.index));

    let queue = Queue::new(input, files, |a, b| a.first_alike == b.first_alike)?;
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
    Ok(count as u32 + symlinks.create(&disk, &is_kept, &may_lead))
}

pub struct ReadFile {
    pub name: Vec<u8>,
    pub modified: Modified,
    pub data: Vec<u8>,
}

struct Reading(Queue<(Vec<u8>, OnceLock<Vec<u8>>)>);

impl Work for Reading {
    fn run(&self, shift: &Shift<'_, Self>) {
        let (mut reader, input) = (Reader::default(), self.0.input.view());
        self.0.work_off(shift, |file| {
            let mut data = Vec::new();
            reader.read_all(&input, file.contents, Checksum::Verify, &mut data)?;
            let _ = file.with.1.set(data);
            Ok(())
        });
    }
}

/// Only regular files, each named by its [`destination_of`].
pub fn read_files(input: Input, filter: Option<Filter<'_>>) -> Result<Vec<ReadFile>> {
    let mut archive = Archive::open(&input.view())?;
    let files = choose(&mut archive, input.view(), filter, |entry, destination| {
        Ok((entry.kind() == EntryKind::File).then(|| (destination, OnceLock::new())))
    })?;
    let queue = Queue::new(input, files, |_, _| false)?;
    let helpers = queue.helpers();
    let files = work_together(Reading(queue), helpers).0.finish(&archive)?;
    let mut read = Vec::new();
    read.try_reserve_exact(files.len())?;
    read.extend(files.into_iter().filter_map(|file| {
        Some(ReadFile {
            name: file.with.0,
            modified: archive.entry(file.index)?.modified(),
            data: file.with.1.into_inner()?,
        })
    }));
    Ok(read)
}

/// See [`Archive::is_embedded`].
pub fn is_embedded(input: View<'_>) -> Result<bool> {
    Ok(Archive::open(&input)?.is_embedded())
}

/// Only regular files.
pub fn count_files(input: View<'_>) -> Result<usize> {
    let archive = Archive::open(&input)?;
    let files = archive.entries().filter(|it| it.kind() == EntryKind::File);
    Ok(files.count())
}
