use core::cmp::Reverse;
use core::ops::Range;
use core::sync::atomic::{AtomicUsize, Ordering};
use std::sync::OnceLock;

use bun_collections::DynamicBitSet;
use bun_core::slice_as_bytes;
use bun_core::strings::{self, NormalizationForm};
use bun_paths::{MAX_PATH_BYTES, OSPath, OSPathChar, Path};
use bun_sys::Mode;
use bun_threading::{Guarded, Mutex};
use bun_zip::{
    Archive, Checksum, Contents, Entry, EntryKind, Modified, Problem, Progress, Reader, Source,
};

use super::destination::{
    DeferredSymlinks, Destination, Filter, destination_of, path_for, with_path,
};
use crate::Failure;
use crate::crew::{Shift, Work, work_together};
use crate::input::{Input, Result, View};

const MIB: u64 = 1024 * 1024;

/// An entry that the filter lets through.
struct Chosen<T> {
    index: usize,
    contents: Contents,
    kind: EntryKind,
    with: T,
}

/// Fails for all that can be told from the headers, before anything is decompressed.
fn choose<T>(
    archive: &mut Archive,
    input: View<'_>,
    mut pick: impl FnMut(&Entry<'_>, &[u8]) -> Result<Option<T>>,
) -> Result<Vec<Chosen<T>>> {
    let mut picked = Vec::new();
    let mut is_picked = DynamicBitSet::init_empty(archive.entry_count())?;
    for (index, entry) in archive.entries().enumerate() {
        let name = entry.header.name()?;
        let Some(with) = pick(&entry, &name)? else {
            continue;
        };
        if strings::contains_char(&name, 0) {
            return Err(entry.error(Problem::NulInName).into());
        }
        picked.try_reserve(1)?;
        picked.push((index, with));
        is_picked.set(index);
    }
    archive.locate(&input, |index| is_picked.is_set(index))?;

    // What DEFLATE can make of the input, 258 bytes of 2 bits, as for a tarball.
    let limit = input.size().saturating_mul(1032).max(64 * MIB);
    let (mut chosen, mut total) = (Vec::new(), 0u64);
    chosen.try_reserve_exact(picked.len())?;
    for (index, with) in picked {
        let Some(entry) = archive.entry(index) else {
            continue;
        };
        let contents = entry.contents().map_err(|problem| entry.error(problem))?;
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
            batches: weighed.into_iter().map(|(_, batch)| batch).collect(),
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
    /// The same for entries that may be the same file, and in their order.
    first_alias: usize,
    /// In `Extraction::lanes`, of which a directory has a few.
    lane: u8,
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

/// The same for names that a file system may take for the same: it can ignore case, how characters are composed, and dots and spaces at the end.
fn alias_hash(folder: u64, name: &[OSPathChar]) -> u64 {
    let name = Path::from(name);
    let name = strings::trim_right(&name, b". ");
    if name.is_ascii() {
        return bun_wyhash::hash_ascii_lowercase(folder, name);
    }
    let name = strings::normalize(name, NormalizationForm::Nfd);
    let chars = name.utf8_chunks().flat_map(|chunk| chunk.valid().chars());
    let is_ignored_by_hfs = |c: &char| matches!(c, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}');
    let chars = chars.filter(|c| !is_ignored_by_hfs(c));
    let folded = (chars.flat_map(char::to_lowercase)).flat_map(char::to_uppercase);
    bun_wyhash::hash_ascii_lowercase(folder, String::from_iter(folded).as_bytes())
}

/// For each of `hashes`, where it occurs first.
fn first_of_each(hashes: &[u64]) -> Vec<usize> {
    let mut sorted: Vec<_> = hashes.iter().zip(0..).collect();
    sorted.sort_unstable();
    let mut first = vec![0; hashes.len()];
    for same in sorted.chunk_by(|a, b| a.0 == b.0) {
        same.iter().for_each(|&(_, at)| first[at] = same[0].1);
    }
    first
}

fn wanted_destination(
    entry: &Entry<'_>,
    name: &[u8],
    filter: Option<Filter<'_>>,
) -> Option<Vec<u8>> {
    let destination = destination_of(name, entry.kind() == EntryKind::Directory);
    destination.filter(|it| filter.is_none_or(|filter| filter(it)))
}

/// Returns how many files, directories and symlinks there are now.
pub fn extract(input: Input, root: &[u8], filter: Option<Filter<'_>>) -> Result<u32> {
    let mut archive = Archive::open(&input.view())?;
    let mut paths: Vec<OSPathChar> = Vec::new();
    let chosen = choose(&mut archive, input.view(), |entry, name| {
        let Some(destination) = wanted_destination(entry, name, filter) else {
            return Ok(None);
        };
        let path = path_for(&destination).map_err(Failure::Write)?;
        let start = paths.len();
        paths.extend_from_slice(&path);
        Ok(Some(Target {
            path: start..paths.len(),
            perm: Some(entry.header.unix_mode())
                .filter(|&mode| mode != 0)
                .map(|mode| mode & 0o777),
            first_alias: 0,
            lane: 0,
        }))
    })?;

    let disk = Destination::make(root).map_err(Failure::Write)?;
    let (mut directories, rest): (Vec<_>, Vec<_>) =
        (chosen.into_iter()).partition(|entry| entry.kind == EntryKind::Directory);
    let (mut files, mut links): (Vec<_>, Vec<_>) =
        (rest.into_iter()).partition(|entry| entry.kind == EntryKind::File);
    let count = directories.len() + files.len();
    let mut path = OSPath::new();

    if !links.is_empty() {
        // What is there can be a symlink, which these are extracted through.
        let others = directories.iter().chain(&files);
        let mut others = Vec::from_iter(others.map(|other| other.with.path_in(&paths)));
        others.sort_unstable();
        links.retain(|link| {
            let link = link.with.path_in(&paths);
            path.set(link);
            path.push_trailing_sep();
            let inside = others.get(others.partition_point(|other| **other < path[..]));
            others.binary_search(&link).is_err() && !inside.is_some_and(|it| it.starts_with(&path))
        });
    }

    let (mut symlinks, mut reader, mut target) =
        (DeferredSymlinks::default(), Reader::default(), Vec::new());
    for link in links
        .iter()
        .filter(|it| it.contents.size < MAX_PATH_BYTES as u64)
    {
        target.clear();
        let read = reader.read_all(&input.view(), link.contents, Checksum::Verify, &mut target);
        read.map_err(|error| with_name(error, &archive, link.index))?;
        path.set(link.with.path_in(&paths));
        symlinks.add(&path, &target)?;
    }

    // Otherwise one that is listed behind what it contains would not get its permissions.
    directories.sort_unstable_by_key(|entry| (entry.with.path.len(), entry.index));
    for directory in &directories {
        path.set(directory.with.path_in(&paths));
        (disk.make_directory(&path, directory.with.perm)).map_err(Failure::Write)?;
    }

    let spelled = |file: &Chosen<Target>| {
        let folder = bun_paths::dirname(file.with.path_in(&paths));
        bun_wyhash::hash(slice_as_bytes(folder.unwrap_or_default()))
    };
    let mut folders: Vec<u64> = files.iter().map(spelled).collect();
    let mut aliases = Vec::with_capacity(files.len());
    for (at, first) in first_of_each(&folders).into_iter().enumerate() {
        path.set(files[at].with.path_in(&paths));
        folders[at] = match at == first {
            true => disk.make_folder_of(&path),
            false => folders[first],
        };
        // With fewer, the directory is idle while a thread wakes up.
        files[at].with.lane = (folders[at] as usize)
            .wrapping_mul(3)
            .wrapping_add(at / 16 % 3) as u8;
        aliases.push(alias_hash(folders[at], bun_paths::basename(&path)));
    }
    for (file, alias) in files.iter_mut().zip(first_of_each(&aliases)) {
        file.with.first_alias = alias;
    }
    files.sort_unstable_by_key(|file| (file.with.first_alias, file.index));

    let queue = Queue::new(input, files, |a, b| a.first_alias == b.first_alias)?;
    let helpers = queue.helpers();
    let extraction = Extraction {
        queue,
        paths,
        disk,
        lanes: [const { Mutex::new() }; _],
    };
    let extraction = work_together(extraction, helpers);
    extraction.queue.finish(&archive)?;

    let disk = &extraction.disk;
    aliases.sort_unstable();
    let may_be_extracted = |path: &OSPath| {
        let alias = alias_hash(disk.make_folder_of(path), bun_paths::basename(path));
        aliases.binary_search(&alias).is_ok()
    };
    Ok(count as u32 + symlinks.create(disk, may_be_extracted))
}

pub struct ReadFile {
    pub name: Box<[u8]>,
    pub modified: Modified,
    pub data: Vec<u8>,
}

struct Reading(Queue<(Box<[u8]>, OnceLock<Vec<u8>>)>);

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
    let files = choose(&mut archive, input.view(), |entry, name| {
        if entry.kind() != EntryKind::File {
            return Ok(None);
        }
        Ok(wanted_destination(entry, name, filter).map(|it| (it.into(), OnceLock::new())))
    })?;
    let queue = Queue::new(input, files, |_, _| false)?;
    let helpers = queue.helpers();
    let files = work_together(Reading(queue), helpers).0.finish(&archive)?;
    let files = files.into_iter().filter_map(|file| {
        Some(ReadFile {
            name: file.with.0,
            modified: archive.entry(file.index)?.modified(),
            data: file.with.1.into_inner()?,
        })
    });
    Ok(files.collect())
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
