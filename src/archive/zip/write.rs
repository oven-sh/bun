use std::collections::VecDeque;
use std::sync::Arc;

use bun_tar::Dialect;
use bun_threading::Guarded;
use bun_zip::{
    Compression, Compressor, Directory, DosTime, EntryKind, Header, Member, NewEntry, PART_LEN,
    Problem, Sizes, Source, Sum, ZstdStream, method, size_limit,
};

use crate::crew::{Shift, Work, work_together};
use crate::extract::Identity;
use crate::input::{Input, Result, SharedBytes, View};
use crate::pack::{HEAD_LEN, NewFile, Output, is_directory};
use crate::{Failure, open_memory};

#[derive(Clone, Copy)]
pub struct Settings {
    pub compression: Compression,
    pub time_zone: u32,
    /// Of milliseconds since 1970, in `time_zone`.
    pub dos_time: fn(i64, u32) -> DosTime,
}

struct Progress {
    output: Output,
    directory: Directory,
    /// The entry whose last part is still to come.
    unfinished: Option<Unfinished>,
}

struct Unfinished {
    offset: u64,
    sum: Sum,
    compressed_size: u64,
}

impl Progress {
    fn write(&mut self, piece: &Piece) -> Result<()> {
        let Piece { entry, part, done } = piece;
        if entry.header.is_empty() {
            return Ok(());
        }
        let header = Header::take(&mut entry.header.as_slice())?;
        let member = |sum: Sum, compressed_size| Member {
            header,
            local_extra: header.extra(),
            method: done.method,
            crc32: sum.crc32,
            size: sum.size,
            compressed_size,
            sizes: Sizes::InHeader,
            size_limit: match entry.parts {
                1 => 0,
                _ => size_limit(entry.size),
            },
        };
        let (mut unused, len) = (Vec::new(), PART_LEN as u64);
        let bytes = match &done.bytes {
            Bytes::Own(bytes) => bytes,
            Bytes::PartOf(all) => {
                View::Memory((**all).as_ref()).read_up_to(part * len, len, &mut unused)?
            }
        };

        let mut local_header = Vec::new();
        let mut so_far = match self.unfinished.take() {
            Some(so_far) => so_far,
            None => {
                let offset = self.output.len();
                member(done.sum, bytes.len() as u64).write_local_header(&mut local_header)?;
                self.output.append(&local_header)?;
                Unfinished {
                    offset,
                    sum: Sum::default(),
                    compressed_size: 0,
                }
            }
        };
        self.output.append(bytes)?;
        so_far.sum = so_far.sum.and(done.sum);
        so_far.compressed_size += bytes.len() as u64;
        if part + 1 < entry.parts {
            self.unfinished = Some(so_far);
            return Ok(());
        }

        let member = member(so_far.sum, so_far.compressed_size);
        if entry.parts > 1 {
            local_header.clear();
            member.write_local_header(&mut local_header)?;
            self.output.overwrite(so_far.offset, &local_header)?;
        }
        Ok(self.directory.add(&member, so_far.offset)?)
    }
}

/// What is still needed once the file has been read. Thousands of them can be waiting.
struct Outline {
    header: Vec<u8>,
    size: u64,
    parts: u64,
}

struct OpenEntry {
    outline: Arc<Outline>,
    input: Input,
    compression: Compression,
}

enum Bytes {
    Own(Vec<u8>),
    /// What is stored, and in memory anyway.
    PartOf(SharedBytes),
}

struct Compressed {
    method: u16,
    sum: Sum,
    bytes: Bytes,
}

struct Piece {
    entry: Arc<Outline>,
    part: u64,
    done: Compressed,
}

impl Piece {
    /// In the place of an entry that is left out.
    #[cold]
    fn nothing() -> Self {
        let entry = Arc::new(Outline {
            header: Vec::new(),
            size: 0,
            parts: 1,
        });
        let done = Compressed {
            method: method::STORE,
            sum: Sum::default(),
            bytes: Bytes::Own(Vec::new()),
        };
        Self {
            entry,
            part: 0,
            done,
        }
    }

    /// The memory that it takes up until it is written.
    fn weight(&self) -> usize {
        (size_of::<(VecDeque<Self>, Self, Outline)>() + self.entry.header.capacity())
            + match &self.done.bytes {
                Bytes::Own(bytes) => bytes.capacity(),
                Bytes::PartOf(_) => 0,
            }
    }

    fn is_last(&self) -> bool {
        self.part + 1 == self.entry.parts
    }
}

/// The index of an entry, and of one of its parts.
type Place = (usize, u64);

/// An entry with parts that nobody has begun.
struct Split {
    index: usize,
    entry: Arc<OpenEntry>,
    next_part: u64,
    /// With it, the parts are compressed one after the other. `None` while one is.
    zstd: Option<Box<ZstdStream>>,
}

enum Job {
    Open(usize),
    Part(Place, Arc<OpenEntry>, Option<Box<ZstdStream>>),
}

#[derive(Default)]
struct State {
    next_entry: usize,
    /// No more than there are threads, as no entry is opened while one of them is free.
    splits: Vec<Split>,
    /// For each entry from that of `next_to_write` on, in order.
    waiting: VecDeque<VecDeque<Piece>>,
    waiting_weight: usize,
    /// A thread has left because too much is waiting.
    has_turned_away: bool,
    next_to_write: Place,
    /// `None` while a thread writes.
    progress: Option<Box<Progress>>,
    failure: Option<(usize, Failure)>,
}

const MAX_WAITING_WEIGHT: usize = 64 * PART_LEN;

impl State {
    fn next_job(&mut self, entries: usize) -> Option<Job> {
        // Those in front of a failure go on, so it is the same one every time.
        let end = self.failure.as_ref().map_or(entries, |failure| failure.0);
        let is_free = |split: &Split| {
            split.zstd.is_some() || !matches!(split.entry.compression, Compression::Zstd(_))
        };
        let split = (self.splits.iter_mut().enumerate())
            .filter(|(_, split)| split.index < end && is_free(split))
            .min_by_key(|(_, split)| split.index);
        let place = match &split {
            Some((_, split)) => (split.index, split.next_part),
            None if self.next_entry < end => (self.next_entry, 0),
            None => return None,
        };
        if self.waiting_weight >= MAX_WAITING_WEIGHT && place != self.next_to_write {
            self.has_turned_away = true;
            return None;
        }
        let Some((at, split)) = split else {
            self.next_entry += 1;
            return Some(Job::Open(place.0));
        };
        let job = Job::Part(place, Arc::clone(&split.entry), split.zstd.take());
        split.next_part += 1;
        if split.next_part == split.entry.outline.parts {
            self.splits.swap_remove(at);
        }
        Some(job)
    }

    #[inline(never)]
    #[optimize(size)]
    fn hold(&mut self, index: usize, piece: Piece) -> Result<()> {
        let at = index - self.next_to_write.0;
        while self.waiting.len() <= at {
            self.waiting.try_reserve(1)?;
            self.waiting.push_back(VecDeque::new());
        }
        let parts = &mut self.waiting[at];
        // Most entries have one.
        if parts.len() == parts.capacity() {
            parts.try_reserve_exact(parts.len().max(1))?;
        }
        self.waiting_weight += piece.weight();
        parts.push_back(piece);
        for at in (1..parts.len()).rev() {
            if parts[at - 1].part < parts[at].part {
                break;
            }
            parts.swap(at - 1, at);
        }
        Ok(())
    }

    fn take_next_to_write(&mut self) -> Option<(Box<Progress>, Piece)> {
        let parts = self.waiting.front_mut()?;
        let piece = parts.pop_front_if(|it| it.part == self.next_to_write.1)?;
        Some((
            self.progress.take().expect("what is written came first"),
            piece,
        ))
    }

    #[cold]
    fn fail(&mut self, index: usize, error: Failure) {
        if self.failure.as_ref().is_none_or(|first| index < first.0) {
            self.failure = Some((index, error));
        }
    }
}

struct Packing {
    files: Arc<[NewFile]>,
    settings: Settings,
    output: Option<Identity>,
    state: Guarded<State>,
}

#[derive(Default)]
struct Scratch {
    compressor: Compressor,
    input: Vec<u8>,
}

impl Packing {
    fn open(&self, index: usize) -> Result<Option<OpenEntry>> {
        let file = &self.files[index];
        let Some(opened) = file.open(self.output)? else {
            return Ok(None);
        };
        // EPUB and OpenDocument want it at a fixed offset.
        let is_signature = index == 0 && &*file.name == b"mimetype";
        let mut header = Vec::new();
        NewEntry {
            name: &file.name,
            comment: b"",
            kind: match is_directory(&file.name) {
                true => EntryKind::Directory,
                false => EntryKind::File,
            },
            permissions: opened.permissions,
            modified: (self.settings.dos_time)(opened.modified, self.settings.time_zone),
            modified_precisely: (!is_signature).then_some(opened.modified),
        }
        .write_header(&mut header)
        .map_err(|problem| problem.of(&file.name))?;
        Ok(Some(OpenEntry {
            outline: Arc::new(Outline {
                header,
                size: opened.input.view().size(),
                parts: opened.input.parts(),
            }),
            input: opened.input,
            compression: match is_signature {
                true => Compression::Store,
                false => self.settings.compression,
            },
        }))
    }

    fn run_job(&self, job: Job, scratch: &mut Scratch, shift: &Shift<'_>) -> Result<Piece> {
        let (index, part, entry, mut zstd) = match job {
            Job::Part((index, part), entry, zstd) => (index, part, entry, zstd),
            Job::Open(index) => {
                let Some(entry) = self.open(index)?.map(Arc::new) else {
                    return Ok(Piece::nothing());
                };
                let (mut zstd, &Outline { size, parts, .. }) = (None, &*entry.outline);
                if parts > 1 {
                    let split = Split {
                        index,
                        entry: Arc::clone(&entry),
                        next_part: 1,
                        zstd: None,
                    };
                    self.state.lock().splits.push(split);
                    match entry.compression {
                        Compression::Zstd(level) => {
                            zstd = Some(Box::new(ZstdStream::new(level, Some(size))));
                            shift.invite(usize::from(index + 1 < self.files.len()));
                        }
                        _ => shift.invite(parts as usize - 1),
                    }
                }
                (index, 0, entry, zstd)
            }
        };
        let done = compress(&entry, part, zstd.as_deref_mut(), scratch)?;
        if zstd.is_some()
            && let Some(split) = (self.state.lock().splits.iter_mut()).find(|it| it.index == index)
        {
            split.zstd = zstd;
        }
        let entry = Arc::clone(&entry.outline);
        Ok(Piece { entry, part, done })
    }

    /// Whoever finds the output unattended writes what is next in line. Returns what to do next.
    fn deliver(&self, index: usize, piece: Result<Piece>, shift: &Shift<'_>) -> Option<Job> {
        let mut state = self.state.lock();
        let held = piece.and_then(|piece| match state.failure {
            Some(_) => Ok(()),
            None => state.hold(index, piece),
        });
        if let Err(error) = held {
            state.fail(index, self.files[index].with_path(error));
        }
        while state.failure.is_none()
            && let Some((mut progress, piece)) = state.take_next_to_write()
        {
            state.waiting_weight -= piece.weight();
            let has_room_again = state.waiting_weight < MAX_WAITING_WEIGHT / 2
                && core::mem::take(&mut state.has_turned_away);
            drop(state);
            if has_room_again {
                shift.invite(usize::MAX);
            }
            let written = progress.write(&piece);
            let is_last = piece.is_last();
            drop(piece);

            state = self.state.lock();
            state.progress = Some(progress);
            state.next_to_write.1 += 1;
            if is_last {
                state.next_to_write = (state.next_to_write.0 + 1, 0);
                state.waiting.pop_front();
            }
            if let Err(error) = written {
                // Nothing is worth reading any more.
                state.failure = Some((0, error));
            }
        }
        if state.failure.is_some() {
            state.waiting.clear();
            state.waiting_weight = 0;
        }
        match shift.is_over() {
            true => None,
            false => state.next_job(self.files.len()),
        }
    }
}

fn compress(
    entry: &OpenEntry,
    part: u64,
    zstd: Option<&mut ZstdStream>,
    scratch: &mut Scratch,
) -> Result<Compressed> {
    let input = entry.input.read_part(part, &mut scratch.input)?;
    let parts = entry.outline.parts;
    let (sum, is_last) = (Sum::of(input), part + 1 == parts);
    let mut bytes = Vec::new();
    let method = match (entry.compression, zstd) {
        (Compression::Deflate(level), _) if parts > 1 => {
            scratch.compressor.part(input, level, is_last, &mut bytes)?;
            method::DEFLATE
        }
        (_, Some(stream)) => {
            stream.write(input, &mut bytes)?;
            if is_last {
                stream.finish(&mut bytes)?;
            }
            method::ZSTD
        }
        (compression, None) => scratch.compressor.whole(input, compression, &mut bytes)?,
    };
    let bytes = match (method, &entry.input) {
        (method::STORE, Input::Memory(all)) => Bytes::PartOf(Arc::clone(all)),
        (method::STORE, Input::File { .. }) => Bytes::Own(core::mem::take(&mut scratch.input)),
        _ => Bytes::Own(bytes),
    };
    Ok(Compressed { method, sum, bytes })
}

impl Work for Packing {
    fn run(&self, shift: &Shift<'_>) {
        let mut scratch = Scratch::default();
        let mut next = self.state.lock().next_job(self.files.len());
        while let Some(job) = next {
            let (Job::Open(index) | Job::Part((index, _), ..)) = job;
            next = self.deliver(index, self.run_job(job, &mut scratch, shift), shift);
        }
    }
}

#[optimize(size)]
pub(crate) fn write(files: Arc<[NewFile]>, settings: Settings, output: Output) -> Result<Output> {
    const FILES_PER_HELPER: usize = 8;
    let count = files.len();
    let packing = Packing {
        files,
        settings,
        output: output.identity(),
        state: Guarded::init(State {
            progress: Some(Box::new(Progress {
                output,
                directory: Directory::default(),
                unfinished: None,
            })),
            ..State::default()
        }),
    };
    let mut packing = work_together(packing, count / FILES_PER_HELPER);
    let state = core::mem::take(packing.state.get_mut());
    if let Some((_, error)) = state.failure {
        return Err(error);
    }
    assert!(state.next_to_write == (count, 0), "all have been written");
    let Progress {
        mut output,
        mut directory,
        ..
    } = *state.progress.expect("nobody is writing");
    for _ in 0..2 {
        let rest = directory.finish(output.len(), output.tail(), b"")?;
        if !starts_like_tarball(output.head(), rest) {
            output.append(rest)?;
            return Ok(output);
        }
        /// All that it tells is how hard DEFLATE has tried.
        const HINT: u8 = 2;
        output.overwrite(6, &[output.head()[6] ^ HINT])?;
        directory.flip_flags_of_first(HINT);
    }
    Err(Problem::AmbiguousEnd.into())
}

/// Names and contents can add up to the header of a tarball, whose checksum does not outlast another bit.
#[optimize(size)]
fn starts_like_tarball(head: &[u8], rest: &[u8]) -> bool {
    let mut block = [0; HEAD_LEN];
    let both = block.iter_mut().zip(head.iter().chain(rest));
    let len = both.map(|(to, &from)| *to = from).count();
    open_memory(&block[..len], Dialect::General).is_ok()
}
