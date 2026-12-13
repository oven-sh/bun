//! What the ZIP classes of `node:zlib` stand on: `src/js/internal/zip.ts`.

use core::cell::Cell;
use core::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Arc;

use bun_archive::Failure;
use bun_archive::input::{FileRange, Location, View};
use bun_jsc::bindgen::{
    self, BufferSource, JsHeap, JsLocal, JsPayload as _, JsScope, JsWrapper, PinnedBytes,
};
use bun_jsc::job::WithArg;
use bun_jsc::{
    JSGlobalObject, JSPromiseStrong, JSString, JSValue, Job, JobContext, JsCell, JsResult,
    JsThread, Ticket,
};
use bun_sys::{Fd, File};
use bun_threading::Guarded;
use bun_zip::{
    Archive, Checksum, Compression, Compressor, Contents, Directory, EntryKind, Header, Member,
    Modified, NewEntry, PART_LEN, Problem, Progress, Reader, Sizes, Source, Sum, ZstdStream,
    decode_comment, method,
};
use bun_zlib::one_shot::Level;

use crate::api::archive::{dos_time_to_ms, error_to_js, ms_to_dos_time};
use crate::generated_bindgen::node_zip_binding::js_ZipMember;

type Buffer<'a> = bindgen::Result<'a, JsLocal<'a, BufferSource>>;

#[cold]
fn thrown<'a>(heap: &JsHeap<'a>, error: impl Into<Failure>) -> bindgen::Error<'a> {
    // SAFETY: making an error runs no JavaScript.
    let error = error_to_js(unsafe { heap.global() }, &error.into());
    bindgen::Error::from_value(JsLocal::new(heap, error))
}

fn checksum(verify: bool) -> Checksum {
    match verify {
        true => Checksum::Verify,
        false => Checksum::Ignore,
    }
}

fn compression(method: u16) -> Compression {
    match method {
        method::DEFLATE => Compression::Deflate(Level::DEFAULT),
        method::ZSTD => Compression::Zstd(bun_zstd::DEFAULT_LEVEL),
        _ => Compression::Store,
    }
}

fn view_of_file(fd: &Fd) -> View<'_> {
    View::File {
        file: File::borrow(fd),
        start: 0,
        size: u64::MAX,
    }
}

pub(crate) struct ZipIndex(Arc<Archive>);

impl ZipIndex {
    fn read(source: View<'_>) -> Result<Self, Failure> {
        let mut archive = Archive::open(&source)?;
        if archive.names_other_disks() {
            return Err(Problem::MultiDisk.into());
        }
        archive.locate(&source, &|_| true)?;
        Ok(Self(Arc::new(archive)))
    }

    #[optimize(size)]
    fn open(fd: Fd) -> Result<Self, Failure> {
        let file = FileRange {
            location: Location::Fd(fd),
            offset: 0,
            max_len: u64::MAX,
        };
        let (input, _) = file.open()?;
        // What `node:fs` truncates to.
        if input.view().size() >= 1 << 52 {
            return Err(Problem::UnsafeInteger.into());
        }
        Self::read(input.view()).map_err(|error| file.name_in(error))
    }

    pub(crate) fn estimated_size(&self) -> usize {
        self.0.memory_cost()
    }

    pub(crate) fn names<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> bindgen::Result<'a, Vec<bun_core::String>> {
        let name = |entry: bun_zip::Entry<'_>| match entry.header.name() {
            Ok(name) => Ok(bun_core::String::clone_utf8(&name)),
            Err(problem) => Err(thrown(heap, problem)),
        };
        let mut names = Vec::new();
        (names.try_reserve_exact(self.0.entry_count())).map_err(|_| bun_alloc::AllocError)?;
        for entry in self.0.entries() {
            names.push(name(entry)?);
        }
        Ok(names)
    }

    pub(crate) fn comment<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> bindgen::Result<'a, JsLocal<'a, JSString>> {
        let comment = decode_comment(self.0.comment()).map_err(|it| thrown(heap, it))?;
        heap.create_utf8_string(&comment)
    }

    pub(crate) fn raw_comment<'a>(&self, heap: &JsHeap<'a>) -> Buffer<'a> {
        heap.create_buffer(self.0.comment())
    }

    pub(crate) fn get_append_offset(&self) -> Option<u64> {
        self.0.append_offset()
    }

    pub(crate) fn check<'a>(&self, heap: &JsHeap<'a>) -> bindgen::Result<'a, ()> {
        (self.0.entries())
            .try_for_each(|entry| entry.contents().map(drop).map_err(|it| entry.error(it)))
            .map_err(|error| thrown(heap, error))
    }

    pub(crate) fn member<'a>(
        &self,
        heap: &JsHeap<'a>,
        index: usize,
    ) -> Option<JsWrapper<'a, ZipMember>> {
        let entry = self.0.entry(index)?;
        let listed = Contents {
            method: entry.header.method(),
            flags: entry.header.flags(),
            crc32: entry.header.crc32(),
            size: entry.size(),
            size_step: 0,
            compressed_size: entry.compressed_size(),
            offset: 0,
            encryption: None,
        };
        let member = ZipMember {
            headers: Headers::Read(Arc::clone(&self.0), index),
            contents: entry.contents().unwrap_or(listed),
            refused: entry.contents().err(),
            flags: entry.local_flags().unwrap_or(listed.flags),
            local_offset: entry.local_offset(),
            sizes: Sizes::of_existing(listed.flags),
            size_limit: 0,
        };
        Some(member.into_js(heap))
    }
}

pub(crate) fn read_index<'a>(
    heap: &JsHeap<'a>,
    bytes: &[u8],
) -> bindgen::Result<'a, JsWrapper<'a, ZipIndex>> {
    let index = ZipIndex::read(View::Memory(bytes)).map_err(|error| thrown(heap, error))?;
    Ok(index.into_js(heap))
}

pub(crate) fn open_index(cx: &mut JsScope<'_>, fd: i32) -> JSValue {
    schedule(cx, Work::Open(Fd::from_crt(fd)))
}

pub(crate) fn open_index_sync<'a>(
    heap: &JsHeap<'a>,
    fd: i32,
) -> bindgen::Result<'a, JsWrapper<'a, ZipIndex>> {
    let index = ZipIndex::open(Fd::from_crt(fd)).map_err(|error| thrown(heap, error))?;
    Ok(index.into_js(heap))
}

#[derive(Clone)]
enum Headers {
    Read(Arc<Archive>, usize),
    /// Of [`NewEntry::write_header`]. Not an `Arc<[u8]>`: a script chooses the bytes (`global_allocator/sorted.rs`).
    New(Arc<Box<[u8]>>),
}

#[derive(Clone)]
pub(crate) struct ZipMember {
    headers: Headers,
    contents: Contents,
    refused: Option<Problem>,
    /// Those of the local header.
    flags: u16,
    local_offset: u64,
    sizes: Sizes,
    size_limit: u64,
}

impl ZipMember {
    fn member(&self) -> Member<'_> {
        let (header, local_extra) = match &self.headers {
            Headers::Read(archive, index) => {
                let entry = archive.entry(*index).expect("ZipIndex::member() found it");
                (entry.header, entry.local_extra())
            }
            Headers::New(bytes) => {
                let Ok(header) = Header::take(&mut &***bytes) else {
                    unreachable!("NewEntry wrote it");
                };
                (header, header.extra())
            }
        };
        Member {
            header,
            local_extra,
            method: self.contents.method,
            crc32: self.contents.crc32,
            size: self.contents.size,
            compressed_size: self.contents.compressed_size,
            sizes: self.sizes,
            size_limit: self.size_limit,
        }
    }

    #[cold]
    fn name_in(&self, error: Failure) -> Failure {
        match (error, self.member().header.name()) {
            (Failure::Zip(error), Ok(name)) => Failure::Zip(error.of(&name)),
            (error, _) => error,
        }
    }

    #[inline(never)]
    fn contents(&self, is_in_file: bool) -> Result<Contents, Failure> {
        match self.refused {
            Some(problem) => Err(self.name_in(problem.into())),
            None if is_in_file => Ok(self.contents),
            None => Ok(Contents {
                offset: 0,
                ..self.contents
            }),
        }
    }

    #[inline(never)]
    fn with_sizes(&self, sizes: Sizes, size_limit: u64) -> Self {
        let mut changed = Self {
            sizes,
            size_limit,
            ..self.clone()
        };
        changed.flags = changed.member().flags();
        changed
    }

    #[inline(never)]
    fn with_sum(&self, method: u16, sum: Sum, compressed_size: u64) -> Self {
        let contents = Contents {
            method,
            crc32: sum.crc32,
            size: sum.size,
            compressed_size,
            ..self.contents
        };
        Self {
            contents,
            ..self.clone()
        }
    }

    fn as_copy(&self) -> Result<Self, Failure> {
        let entry = match &self.headers {
            Headers::Read(archive, index) => archive.entry(*index),
            Headers::New(_) => None,
        };
        if entry.is_some_and(|entry| entry.has_guessed_size()) {
            return Err(self.name_in(Problem::CutSize.into()));
        }
        let contents = match entry.is_some_and(|entry| entry.hides_contents()) {
            true => self.contents(true)?,
            false => self.contents(true)?.for_copy(),
        };
        let copy = self.with_sizes(Sizes::of_copy(contents.flags), 0);
        Ok(Self { contents, ..copy })
    }

    fn read_all(&self, source: View<'_>, checksum: Checksum) -> Result<Vec<u8>, Failure> {
        let (contents, mut out) = (self.contents(source.in_memory().is_none())?, Vec::new());
        (Reader::default().read_all(&source, contents, checksum, &mut out))
            .map_err(|error| self.name_in(error))?;
        self.or_link_target(&mut out)?;
        out.try_shrink_to_fit()?;
        Ok(out)
    }

    /// PKZIP and minizip-ng have it in a header.
    #[inline(never)]
    fn link_target(&self) -> &[u8] {
        match &self.headers {
            Headers::Read(archive, index) if self.contents.size == 0 && self.get_is_symlink() => {
                let entry = archive.entry(*index);
                entry.and_then(|it| it.link_target()).unwrap_or_default()
            }
            _ => b"",
        }
    }

    fn or_link_target(&self, out: &mut Vec<u8>) -> Result<(), Failure> {
        let target = self.link_target();
        Ok(target.read_into(0, target.len(), out)?)
    }

    fn compressed(&self, data: &[u8], wanted: u16) -> Result<Compressed, Failure> {
        let mut out = Vec::new();
        let method = (Compressor::default().whole(data, compression(wanted), &mut out))
            .map_err(|problem| self.name_in(problem.into()))?;
        if method != wanted {
            // Only who has asked for `store` knows to leave `data` alone.
            data.read_into(0, data.len(), &mut out)?;
        }
        out.try_shrink_to_fit()?;
        let bytes = (wanted != method::STORE).then_some(out);
        let compressed_size = bytes.as_deref().unwrap_or(data).len() as u64;
        Ok(Compressed {
            member: self.with_sum(method, Sum::of(data), compressed_size),
            bytes,
        })
    }

    fn written<'a>(
        &self,
        heap: &JsHeap<'a>,
        write: impl FnOnce(&Member<'_>, &mut Vec<u8>) -> Result<(), Problem>,
    ) -> bindgen::Result<'a, Vec<u8>> {
        let mut out = Vec::new();
        write(&self.member(), &mut out).map_err(|it| thrown(heap, self.name_in(it.into())))?;
        Ok(out)
    }

    pub(crate) fn estimated_size(&self) -> usize {
        match &self.headers {
            Headers::Read(..) => 0,
            Headers::New(bytes) => bytes.len(),
        }
    }

    pub(crate) fn get_method(&self) -> u16 {
        self.contents.method
    }

    pub(crate) fn get_flags(&self) -> u16 {
        self.flags
    }

    pub(crate) fn get_crc32(&self) -> u32 {
        self.contents.crc32
    }

    pub(crate) fn get_size(&self) -> f64 {
        (self.contents.size + self.link_target().len() as u64) as f64
    }

    pub(crate) fn get_compressed_size(&self) -> f64 {
        self.contents.compressed_size as f64
    }

    pub(crate) fn get_data_offset(&self) -> f64 {
        self.contents.offset as f64
    }

    pub(crate) fn get_mode(&self) -> u32 {
        self.member().header.unix_mode() & 0o7777
    }

    pub(crate) fn get_is_symlink(&self) -> bool {
        self.member().header.is_symlink(self.contents.size)
    }

    pub(crate) fn name_buffer<'a>(&self, heap: &JsHeap<'a>) -> Buffer<'a> {
        heap.create_buffer(self.member().header.raw_name())
    }

    pub(crate) fn comment<'a>(
        &self,
        heap: &JsHeap<'a>,
    ) -> bindgen::Result<'a, JsLocal<'a, JSString>> {
        let comment = (self.member().header.comment()).map_err(|it| thrown(heap, it))?;
        heap.create_utf8_string(&comment)
    }

    pub(crate) fn modified<'a>(&self, heap: &JsHeap<'a>) -> bindgen::Result<'a, f64> {
        let member = self.member();
        Ok(match member.header.modified(member.local_extra) {
            Modified::Utc(milliseconds) => milliseconds as f64,
            // SAFETY: calculating with dates runs no JavaScript.
            Modified::Local(time) => dos_time_to_ms(unsafe { heap.global() }, time)?,
        })
    }

    pub(crate) fn content_of_file(&self, cx: &mut JsScope<'_>, fd: i32, verify: bool) -> JSValue {
        let work = Work::Content(self.clone(), Fd::from_crt(fd), checksum(verify));
        schedule(cx, work)
    }

    pub(crate) fn content_of_bytes(
        &self,
        cx: &mut JsScope<'_>,
        bytes: PinnedBytes,
        verify: bool,
    ) -> JSValue {
        let work = WorkOnBytes::Content(self.clone(), checksum(verify));
        schedule_on_bytes(cx, work, bytes)
    }

    fn content_sync<'a>(
        &self,
        heap: &JsHeap<'a>,
        source: View<'_>,
        checksum: Checksum,
    ) -> Buffer<'a> {
        let content = (self.read_all(source, checksum)).map_err(|it| thrown(heap, it))?;
        heap.create_buffer_from_box(content.into_boxed_slice())
    }

    pub(crate) fn content_of_file_sync<'a>(
        &self,
        heap: &JsHeap<'a>,
        fd: i32,
        verify: bool,
    ) -> Buffer<'a> {
        self.content_sync(heap, view_of_file(&Fd::from_crt(fd)), checksum(verify))
    }

    pub(crate) fn content_of_bytes_sync<'a>(
        &self,
        heap: &JsHeap<'a>,
        bytes: &[u8],
        verify: bool,
    ) -> Buffer<'a> {
        self.content_sync(heap, View::Memory(bytes), checksum(verify))
    }

    pub(crate) fn reader<'a>(
        &self,
        heap: &JsHeap<'a>,
        is_in_file: bool,
        verify: bool,
    ) -> bindgen::Result<'a, JsWrapper<'a, ZipReader>> {
        let contents = (self.contents(is_in_file)).map_err(|error| thrown(heap, error))?;
        let mut reader = Box::<Reader>::default();
        (reader.start(contents, checksum(verify)))
            .map_err(|problem| thrown(heap, self.name_in(problem.into())))?;
        let reading = Reading {
            member: self.clone(),
            reader: Guarded::init(Some(reader)),
        };
        Ok(ZipReader(Arc::new(reading)).into_js(heap))
    }

    pub(crate) fn compress(&self, cx: &mut JsScope<'_>, data: PinnedBytes, method: u16) -> JSValue {
        schedule_on_bytes(cx, WorkOnBytes::Compress(self.clone(), method), data)
    }

    pub(crate) fn compress_sync<'a>(
        &self,
        heap: &JsHeap<'a>,
        data: &[u8],
        method: u16,
    ) -> bindgen::Result<'a, JSValue> {
        let compressed = (self.compressed(data, method)).map_err(|error| thrown(heap, error))?;
        // SAFETY: making the two objects runs no JavaScript, and `data` is not read again.
        Ok(compressed.into_js(unsafe { heap.global() })?)
    }

    pub(crate) fn streamed<'a>(
        &self,
        heap: &JsHeap<'a>,
        method: u16,
        expected_size: u64,
    ) -> JsWrapper<'a, Self> {
        // What does not shrink grows by less than that. With more to spare, Java fails on files that fit.
        let size_limit = expected_size.saturating_add(expected_size / 4096);
        (self.with_sum(method, Sum::default(), 0))
            .with_sizes(Sizes::InDescriptor, size_limit)
            .into_js(heap)
    }

    pub(crate) fn local_header<'a>(&self, heap: &JsHeap<'a>) -> Buffer<'a> {
        heap.create_buffer(&self.written(heap, |it, out| it.write_local_header(out))?)
    }

    pub(crate) fn descriptor<'a>(&self, heap: &JsHeap<'a>) -> Buffer<'a> {
        heap.create_buffer(&self.written(heap, |it, out| it.write_descriptor(out))?)
    }

    pub(crate) fn copy<'a>(&self, heap: &JsHeap<'a>) -> bindgen::Result<'a, JsWrapper<'a, Self>> {
        let copy = self.as_copy().map_err(|error| thrown(heap, error))?;
        Ok(copy.into_js(heap))
    }

    pub(crate) fn placed_at<'a>(
        &self,
        heap: &JsHeap<'a>,
        local_offset: u64,
        data_offset: u64,
    ) -> JsWrapper<'a, Self> {
        let mut placed = self.clone();
        placed.local_offset = local_offset;
        placed.contents.offset = data_offset;
        placed.into_js(heap)
    }
}

pub(crate) fn create_member<'a>(
    heap: &JsHeap<'a>,
    name: &[u8],
    comment: &[u8],
    is_symlink: bool,
    mode: u32,
    modified: f64,
) -> bindgen::Result<'a, JsWrapper<'a, ZipMember>> {
    let milliseconds = modified as i64;
    // SAFETY: looking up the time zone runs no JavaScript.
    let time_zone = unsafe { heap.global() }.local_time_zone_id();

    let mut header = Vec::new();
    NewEntry {
        name,
        comment,
        kind: match (is_symlink, name.last()) {
            (true, _) => EntryKind::Symlink,
            (false, Some(b'/')) => EntryKind::Directory,
            (false, _) => EntryKind::File,
        },
        permissions: mode,
        modified: ms_to_dos_time(milliseconds, time_zone),
        // https://github.com/nodejs/node/blob/v26.13.0/doc/api/zlib.md#static-method-zlibzipentrycreatefilename-data-options
        modified_precisely: (milliseconds % 2000 != 0).then_some(milliseconds),
    }
    .write_header(&mut header)
    .map_err(|problem| thrown(heap, problem))?;
    let member = ZipMember {
        headers: Headers::New(Arc::new(header.into())),
        contents: Contents {
            method: method::STORE,
            flags: 0,
            crc32: 0,
            size: 0,
            size_step: 0,
            compressed_size: 0,
            offset: 0,
            encryption: None,
        },
        refused: None,
        flags: 0,
        local_offset: 0,
        sizes: Sizes::InHeader,
        size_limit: 0,
    };
    Ok(member.with_sizes(Sizes::InHeader, 0).into_js(heap))
}

struct Compressed {
    member: ZipMember,
    /// `None` for what was to be stored.
    bytes: Option<Vec<u8>>,
}

impl Compressed {
    fn into_js(self, global: &JSGlobalObject) -> JsResult<JSValue> {
        let member = self.member.into_js_wrapper(global).to_js();
        if let Some(bytes) = self.bytes {
            let bytes = JSValue::create_buffer(global, bytes)?;
            js_ZipMember::compressed_set_cached(member, global, bytes);
        }
        Ok(member)
    }
}

struct Reading {
    member: ZipMember,
    /// `None` when it is over.
    reader: Guarded<Option<Box<Reader<'static>>>>,
}

impl Reading {
    #[inline(never)]
    #[optimize(size)]
    fn read(&self, source: View<'_>) -> Result<Vec<u8>, Failure> {
        let (mut state, mut out) = (self.reader.lock(), Vec::new());
        if let Some(mut reader) = state.take() {
            let progress = (reader.read(&source, &mut out, PART_LEN))
                .map_err(|error| self.member.name_in(error))?;
            if progress == Progress::Done {
                self.member.or_link_target(&mut out)?;
            }
            *state = (progress == Progress::More).then_some(reader);
        }
        out.try_shrink_to_fit()?;
        Ok(out)
    }
}

pub(crate) struct ZipReader(Arc<Reading>);

impl ZipReader {
    pub(crate) fn get_is_done(&self) -> bool {
        self.0.reader.lock().is_none()
    }

    pub(crate) fn read_file(&self, cx: &mut JsScope<'_>, fd: i32) -> JSValue {
        schedule(cx, Work::Read(Arc::clone(&self.0), Fd::from_crt(fd)))
    }

    pub(crate) fn read_bytes(&self, cx: &mut JsScope<'_>, bytes: PinnedBytes) -> JSValue {
        schedule_on_bytes(cx, WorkOnBytes::Read(Arc::clone(&self.0)), bytes)
    }

    pub(crate) fn close(&self) {
        *self.0.reader.lock() = None;
    }
}

type SharedZstd = Arc<Guarded<ZstdStream>>;

pub(crate) struct ZipEncoder {
    member: ZipMember,
    sum: Cell<Sum>,
    part: JsCell<Vec<u8>>,
    /// With it, a part has to wait for the one before.
    zstd: JsCell<Option<SharedZstd>>,
}

impl ZipEncoder {
    pub(crate) fn push<'a>(
        &self,
        _: &JsHeap<'a>,
        chunk: &[u8],
        from: usize,
    ) -> bindgen::Result<'a, usize> {
        let taken = chunk.get(from..).unwrap_or_default();
        let taken = &taken[..taken.len().min(PART_LEN - self.part.get().len())];
        if self.member.contents.method != method::STORE {
            self.part.with_mut(|part| {
                part.try_reserve(taken.len())
                    .map(|()| part.extend_from_slice(taken))
                    .map_err(|_| bun_alloc::AllocError)
            })?;
        }
        let Sum { crc32, size } = self.sum.get();
        self.sum.set(Sum {
            crc32: bun_highway::crc32(crc32, taken),
            size: size + taken.len() as u64,
        });
        Ok(taken.len())
    }

    pub(crate) fn get_is_full(&self) -> bool {
        self.part.get().len() == PART_LEN
    }

    pub(crate) fn flush(&self, cx: &mut JsScope<'_>, is_last: bool) -> JSValue {
        let part = Part {
            input: self.part.replace(Vec::new()),
            is_last,
            zstd: self.zstd.get().clone(),
        };
        schedule(cx, Work::Part(part))
    }

    pub(crate) fn finish<'a>(
        &self,
        heap: &JsHeap<'a>,
        compressed_size: u64,
    ) -> JsWrapper<'a, ZipMember> {
        let method = self.member.contents.method;
        (self
            .member
            .with_sum(method, self.sum.get(), compressed_size))
        .into_js(heap)
    }

    pub(crate) fn close(&self) {
        self.part.set(Vec::new());
        self.zstd.set(None);
    }
}

#[inline(never)]
#[optimize(size)]
pub(crate) fn create_encoder<'a>(
    heap: &JsHeap<'a>,
    member: &ZipMember,
) -> JsWrapper<'a, ZipEncoder> {
    let zstd = match compression(member.contents.method) {
        Compression::Zstd(level) => Some(Arc::new(Guarded::init(ZstdStream::new(level, None)))),
        Compression::Store | Compression::Deflate(_) => None,
    };
    let encoder = ZipEncoder {
        member: member.clone(),
        sum: Cell::default(),
        part: JsCell::new(Vec::new()),
        zstd: JsCell::new(zstd),
    };
    encoder.into_js(heap)
}

struct Part {
    input: Vec<u8>,
    is_last: bool,
    zstd: Option<SharedZstd>,
}

impl Part {
    #[inline(never)]
    #[optimize(size)]
    fn compress(&mut self) -> Result<Vec<u8>, Problem> {
        let (input, mut out) = (core::mem::take(&mut self.input), Vec::new());
        match self.zstd.take() {
            Some(stream) => {
                let mut stream = stream.lock();
                stream.write(&input, &mut out)?;
                if self.is_last {
                    stream.finish(&mut out)?;
                }
            }
            None => Compressor::default().part(&input, Level::DEFAULT, self.is_last, &mut out)?,
        }
        out.try_shrink_to_fit()?;
        Ok(out)
    }
}

pub(crate) struct ZipWriter {
    directory: JsCell<Directory>,
    pending: JsCell<Vec<u8>>,
    /// Ends with what is in front of the directory.
    passed: JsCell<Vec<u8>>,
    size: AtomicUsize,
}

impl ZipWriter {
    pub(crate) fn estimated_size(&self) -> usize {
        self.size.load(Ordering::Relaxed)
    }

    pub(crate) fn add<'a>(
        &self,
        heap: &JsHeap<'a>,
        member: &ZipMember,
        local_offset: u64,
    ) -> bindgen::Result<'a, ()> {
        (self.directory)
            .with_mut(|directory| directory.add(&member.member(), local_offset))
            .map_err(|problem| thrown(heap, member.name_in(problem.into())))
    }

    pub(crate) fn keep<'a>(
        &self,
        heap: &JsHeap<'a>,
        member: &ZipMember,
    ) -> bindgen::Result<'a, ()> {
        (self.directory)
            .with_mut(|directory| directory.keep(&member.member(), member.local_offset))
            .map_err(|problem| thrown(heap, member.name_in(problem.into())))
    }

    pub(crate) fn add_copy<'a>(
        &self,
        heap: &JsHeap<'a>,
        member: &ZipMember,
        bytes: &[u8],
        local_offset: u64,
    ) -> bindgen::Result<'a, usize> {
        let copy = member.as_copy().map_err(|error| thrown(heap, error))?;
        let to_write = copy.member();
        let append = |out: &mut Vec<u8>| -> Result<(), Failure> {
            to_write.write_local_header(out)?;
            bytes.read_into(0, to_write.compressed_size as usize, out)?;
            Ok(to_write.write_descriptor(out)?)
        };
        let start = self.pending.get().len();
        (self.pending)
            .with_mut(|out| append(out).inspect_err(|_| out.truncate(start)))
            .map_err(|error| thrown(heap, member.name_in(error)))?;
        self.add(heap, &copy, local_offset)?;
        Ok(self.pending.get().len() - start)
    }

    pub(crate) fn pass<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
        bytes: &[u8],
    ) -> bindgen::Result<'a, ()> {
        const KEPT: usize = Directory::LOOKBEHIND;
        const { assert!(KEPT <= 70 * 1024, "kLookbehind of internal/zip.ts") };
        let last = &bytes[bytes.len().saturating_sub(KEPT)..];
        let passed = self.passed.with_mut(|passed| {
            if passed.len() + last.len() > 2 * KEPT {
                passed.drain(..passed.len() + last.len() - KEPT);
            }
            (passed.try_reserve(last.len())).map(|()| passed.extend_from_slice(last))
        });
        passed.map_err(|_| bun_alloc::AllocError)?;

        let size = self.directory.get().memory_cost()
            + (self.pending.get().capacity() + self.passed.get().capacity());
        let before = self.size.swap(size, Ordering::Relaxed);
        if size > before {
            heap.report_extra_memory(this_value.as_value(), size - before);
        }
        Ok(())
    }

    pub(crate) fn take<'a>(
        &self,
        this_value: JsWrapper<'a, Self>,
        heap: &JsHeap<'a>,
    ) -> Buffer<'a> {
        self.pass(this_value, heap, self.pending.get())?;
        let taken = heap.create_buffer(self.pending.get())?;
        self.pending.with_mut(Vec::clear);
        Ok(taken)
    }

    pub(crate) fn finish<'a>(&self, heap: &JsHeap<'a>, offset: u64, comment: &[u8]) -> Buffer<'a> {
        let mut directory = self.directory.replace(Directory::default());
        let finished = match directory.finish(offset, &self.passed.replace(Vec::new()), comment) {
            Ok(bytes) => heap.create_buffer(bytes),
            Err(problem) => Err(thrown(heap, problem)),
        };
        self.directory.set(directory);
        finished
    }

    pub(crate) fn close(&self) {
        self.directory.set(Directory::default());
        self.pending.set(Vec::new());
        self.passed.set(Vec::new());
        self.size.store(0, Ordering::Relaxed);
    }
}

pub(crate) fn create_writer<'a>(heap: &JsHeap<'a>) -> JsWrapper<'a, ZipWriter> {
    let writer = ZipWriter {
        directory: JsCell::new(Directory::default()),
        pending: JsCell::new(Vec::new()),
        passed: JsCell::new(Vec::new()),
        size: AtomicUsize::new(0),
    };
    writer.into_js(heap)
}

enum Work {
    Open(Fd),
    Content(ZipMember, Fd, Checksum),
    Read(Arc<Reading>, Fd),
    Part(Part),
}

/// Its job borrows the compressed bytes of the member and nothing else, or the data to `Compress`.
enum WorkOnBytes {
    Content(ZipMember, Checksum),
    Read(Arc<Reading>),
    Compress(ZipMember, u16),
}

enum Outcome {
    Index(ZipIndex),
    Bytes(Vec<u8>),
    Compressed(Compressed),
}

struct Task<W> {
    work: W,
    outcome: Result<Outcome, Failure>,
}

impl<W> Task<W> {
    fn new(work: W) -> Self {
        Self {
            work,
            outcome: Ok(Outcome::Bytes(Vec::new())),
        }
    }
}

impl JobContext for Task<Work> {
    type OffThread = Self;
    type Js = JSPromiseStrong;

    #[inline(never)]
    #[optimize(size)]
    fn run(task: &mut Self, _: (), _: &Ticket) {
        task.outcome = match &mut task.work {
            Work::Open(fd) => ZipIndex::open(*fd).map(Outcome::Index),
            Work::Content(member, fd, checksum) => member
                .read_all(view_of_file(fd), *checksum)
                .map(Outcome::Bytes),
            Work::Read(reading, fd) => reading.read(view_of_file(fd)).map(Outcome::Bytes),
            Work::Part(part) => part.compress().map(Outcome::Bytes).map_err(Failure::from),
        };
    }

    fn then(task: Self, promise: JSPromiseStrong, cx: &JsThread<'_>) -> JsResult<()> {
        settle(cx.global(), promise, task.outcome)
    }
}

impl JobContext for Task<WorkOnBytes> {
    type OffThread = Self;
    type Js = WithArg<PinnedBytes, JSPromiseStrong>;

    #[inline(never)]
    #[optimize(size)]
    fn run(task: &mut Self, bytes: &[u8], _: &Ticket) {
        task.outcome = match &task.work {
            WorkOnBytes::Content(member, checksum) => member
                .read_all(View::Memory(bytes), *checksum)
                .map(Outcome::Bytes),
            WorkOnBytes::Read(reading) => reading.read(View::Memory(bytes)).map(Outcome::Bytes),
            WorkOnBytes::Compress(member, method) => {
                member.compressed(bytes, *method).map(Outcome::Compressed)
            }
        };
    }

    fn then(task: Self, WithArg(_bytes, promise): Self::Js, cx: &JsThread<'_>) -> JsResult<()> {
        settle(cx.global(), promise, task.outcome)
    }
}

#[inline(never)]
#[optimize(size)]
fn settle(
    global: &JSGlobalObject,
    mut promise: JSPromiseStrong,
    outcome: Result<Outcome, Failure>,
) -> JsResult<()> {
    let value = match outcome {
        Ok(Outcome::Index(index)) => Ok(index.into_js_wrapper(global).to_js()),
        Ok(Outcome::Bytes(bytes)) => JSValue::create_buffer(global, bytes),
        Ok(Outcome::Compressed(compressed)) => compressed.into_js(global),
        Err(error) => {
            return promise.reject_with_async_stack(global, Ok(error_to_js(global, &error)));
        }
    };
    promise.settle(global, value)
}

#[inline(never)]
#[optimize(size)]
fn schedule(cx: &mut JsScope<'_>, work: Work) -> JSValue {
    let promise = JSPromiseStrong::init(cx.global());
    let value = promise.value();
    Job::<Task<Work>>::schedule(&cx.js_thread(), Task::new(work), promise);
    value
}

#[inline(never)]
#[optimize(size)]
fn schedule_on_bytes(cx: &mut JsScope<'_>, work: WorkOnBytes, bytes: PinnedBytes) -> JSValue {
    let promise = JSPromiseStrong::init(cx.global());
    let value = promise.value();
    Job::<Task<WorkOnBytes>>::schedule(&cx.js_thread(), Task::new(work), WithArg(bytes, promise));
    value
}
