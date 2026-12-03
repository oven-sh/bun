use std::collections::BTreeMap;
use std::sync::Arc;

use bun_core::strings;
use bun_tar::Dialect;
use bun_threading::Guarded;
use bun_zip::{
    Archive, Compression, Compressor, Directory, DosTime, EntryKind, Header, Member, NewEntry,
    PART_LEN, Sizes, Source, Sum, ZstdStream, method, size_limit,
};

use crate::crew::{Shift, Work, work_together};
use crate::input::{Input, Result, SharedBytes, View};
use crate::pack::{NewFile, Output, is_directory};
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
    /// The memory that it takes up until it is written.
    fn weight(&self) -> usize {
        (size_of::<(Place, Self, Outline)>() + self.entry.header.capacity())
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
    splits: BTreeMap<usize, Split>,
    waiting: BTreeMap<Place, Piece>,
    waiting_weight: usize,
    /// A thread has left because too much is waiting.
    has_turned_away: bool,
    next_to_write: Place,
    /// `None` while a thread writes.
    progress: Option<Progress>,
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
        let split = (self.splits.range_mut(..end)).find(|(_, split)| is_free(split));
        let place = match &split {
            Some((index, split)) => (**index, split.next_part),
            None if self.next_entry < end => (self.next_entry, 0),
            None => return None,
        };
        if self.waiting_weight >= MAX_WAITING_WEIGHT && place != self.next_to_write {
            self.has_turned_away = true;
            return None;
        }
        let Some((_, split)) = split else {
            self.next_entry += 1;
            return Some(Job::Open(place.0));
        };
        let job = Job::Part(place, Arc::clone(&split.entry), split.zstd.take());
        split.next_part += 1;
        if split.next_part == split.entry.outline.parts {
            self.splits.remove(&place.0);
        }
        Some(job)
    }

    fn fail(&mut self, index: usize, error: Failure) {
        if self.failure.as_ref().is_none_or(|first| index < first.0) {
            self.failure = Some((index, error));
        }
    }
}

struct Packing {
    files: Arc<[NewFile]>,
    settings: Settings,
    state: Guarded<State>,
}

#[derive(Default)]
struct Scratch {
    compressor: Compressor,
    input: Vec<u8>,
}

impl Packing {
    fn open(&self, index: usize) -> Result<OpenEntry> {
        let file = &self.files[index];
        let opened = file.open()?;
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
        Ok(OpenEntry {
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
        })
    }

    fn run_job(&self, job: Job, scratch: &mut Scratch, shift: &Shift<'_, Self>) -> Result<Piece> {
        let (index, part, entry, mut zstd) = match job {
            Job::Part((index, part), entry, zstd) => (index, part, entry, zstd),
            Job::Open(index) => {
                let entry = Arc::new(self.open(index)?);
                let (mut zstd, &Outline { size, parts, .. }) = (None, &*entry.outline);
                if parts > 1 {
                    let split = Split {
                        entry: Arc::clone(&entry),
                        next_part: 1,
                        zstd: None,
                    };
                    self.state.lock().splits.insert(index, split);
                    match entry.compression {
                        Compression::Zstd(level) => {
                            zstd = Some(Box::new(ZstdStream::new(level, Some(size))));
                        }
                        _ => shift.invite(parts as usize - 1),
                    }
                }
                (index, 0, entry, zstd)
            }
        };
        let done = compress(&entry, part, zstd.as_deref_mut(), scratch)?;
        if zstd.is_some()
            && let Some(split) = self.state.lock().splits.get_mut(&index)
        {
            split.zstd = zstd;
        }
        let entry = Arc::clone(&entry.outline);
        Ok(Piece { entry, part, done })
    }

    /// Whoever finds the output unattended writes what is next in line. Returns what to do next.
    fn deliver(&self, place: Place, piece: Result<Piece>, shift: &Shift<'_, Self>) -> Option<Job> {
        let mut state = self.state.lock();
        match piece {
            Ok(piece) => {
                state.waiting_weight += piece.weight();
                state.waiting.insert(place, piece);
            }
            Err(error) => state.fail(place.0, self.files[place.0].with_path(error)),
        }
        while state.failure.is_none()
            && state.waiting.keys().next() == Some(&state.next_to_write)
            && let Some(mut progress) = state.progress.take()
            && let Some((place, piece)) = state.waiting.pop_first()
        {
            state.waiting_weight -= piece.weight();
            let has_room_again = state.waiting_weight < MAX_WAITING_WEIGHT / 2
                && core::mem::take(&mut state.has_turned_away);
            drop(state);
            if has_room_again {
                shift.invite(usize::MAX);
            }
            let written = progress.write(&piece);
            let next = match piece.is_last() {
                true => (place.0 + 1, 0),
                false => (place.0, place.1 + 1),
            };
            drop(piece);

            state = self.state.lock();
            state.progress = Some(progress);
            state.next_to_write = next;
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
    fn run(&self, shift: &Shift<'_, Self>) {
        let mut scratch = Scratch::default();
        let mut next = self.state.lock().next_job(self.files.len());
        while let Some(job) = next {
            let place = match job {
                Job::Open(index) => (index, 0),
                Job::Part(place, ..) => place,
            };
            next = self.deliver(place, self.run_job(job, &mut scratch, shift), shift);
        }
    }
}

#[optimize(size)]
pub(crate) fn write(files: Arc<[NewFile]>, settings: Settings, output: Output) -> Result<Output> {
    const FILES_PER_HELPER: usize = 8;
    let helpers = files.len() / FILES_PER_HELPER;
    let packing = Packing {
        files,
        settings,
        state: Guarded::init(State {
            progress: Some(Progress {
                output,
                directory: Directory::default(),
                unfinished: None,
            }),
            ..State::default()
        }),
    };
    let state = core::mem::take(work_together(packing, helpers).state.get_mut());
    if let Some((_, error)) = state.failure {
        return Err(error);
    }
    let Progress {
        mut output,
        mut directory,
        ..
    } = state.progress.expect("nobody is writing");
    let (len, mut buffer) = (output.len(), Vec::new());
    let lookbehind = len.min(Directory::LOOKBEHIND as u64);
    let in_front = (output.view()?).read_up_to(len - lookbehind, lookbehind, &mut buffer)?;
    let rest = directory.finish(len, in_front, b"")?;
    let padding = strings::index_of_not_char(rest, 0).unwrap_or_default();
    output.append(rest)?;

    // Names and contents can add up to the header of a tarball, whose checksum does not outlast another bit.
    let first_block = (output.view()?).read_up_to(0, 512, &mut buffer)?;
    if open_memory(first_block, Dialect::General).is_ok() {
        /// All that it tells is how hard DEFLATE has tried.
        const HINT: u8 = 2;
        let flags = [first_block[6] ^ HINT];
        output.overwrite(6, &flags)?;
        output.overwrite(len + u64::from(padding) + 8, &flags)?;
        Archive::check_end(&output.view()?)?;
    }
    Ok(output)
}
