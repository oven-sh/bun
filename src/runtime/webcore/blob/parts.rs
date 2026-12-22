//! `new Blob([Bun.file(path), "more"])`. The files stay on disk until somebody reads the `Blob`, and reading it fails if one of them has
//! changed since, as in Node.js: the `size` of the `Blob` has been told.

use core::cell::Cell;
use std::collections::VecDeque;
use std::rc::Rc;

use bun_core::String as BunString;
use bun_core::vec::append_with;
use bun_jsc::job::JobContext;
use bun_jsc::{
    Completion, ContextId, GlobalRef, JSGlobalObject, JSValue, Job, JsResult, JsThread,
    SysErrorJsc as _, SystemError, strong,
};
use bun_ptr::{BackRef, RefPtr};
use bun_sys::{self as sys, E, File, MaybeOwnedFile, O};

use super::read_file::PendingReadFileCompletion;
use super::store::{self, Data, FileExt as _, FileVersion, Part, Parts};
use super::{Blob, BlobExt as _, MAX_SIZE, SizeType, Store};
use crate::node::types::PathLikeExt as _;
use crate::webcore::ReadableStream;
use crate::webcore::byte_stream::{self, AfterDelivery, ProducerHold};
use crate::webcore::node_types::PathOrFileDescriptor;
use crate::webcore::readable_stream::NativeRef;
use crate::webcore::streams::{SourceHandle, StreamError, StreamResult};

const CHUNK_SIZE: SizeType = 256 * 1024;

fn version_of(stat: &sys::Stat) -> Option<FileVersion> {
    let modified = sys::PosixStat::init(stat).mtime();
    Some(FileVersion {
        size: super::size_of_regular_file(stat)?,
        modified: (modified.sec, modified.nsec),
    })
}

/// Collects what `new Blob([...])` is given.
#[derive(Default)]
pub(super) struct Builder(Vec<Part>);

impl Builder {
    pub(super) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    fn push(&mut self, part: Part) {
        if part.size > 0 {
            self.0.push(part);
        }
    }

    pub(super) fn push_bytes(&mut self, bytes: Vec<u8>) {
        self.push(Part {
            size: bytes.len() as SizeType,
            store: Store::init(bytes),
            offset: 0,
            version: None,
        });
    }

    /// Of a `Blob` whose bytes are not in memory.
    pub(super) fn push_blob(&mut self, global: &JSGlobalObject, blob: &Blob) -> JsResult<()> {
        let Some(store) = blob.store() else {
            return Ok(());
        };
        let file = match &store.data {
            Data::File(file) => file,
            Data::Parts(_) | Data::Bytes(_) => {
                self.0.extend(parts_of(blob));
                return Ok(());
            }
            Data::S3(_) => {
                return Err(global.throw_invalid_arguments(format_args!(
                    "An S3 file can't be one of several parts of a Blob. Read it first, for example with `await file.bytes()`"
                )));
            }
        };
        let throw = |err: sys::Error| {
            let err = super::sys_error_with_path_like(&err, &file.pathlike);
            global.throw_value(err.to_js(global))
        };
        let stat = super::stat_file(file).map_err(throw)?;
        let Some(version) = version_of(&stat) else {
            return Err(global.throw_invalid_arguments(format_args!(
                "Only a regular file can be one of several parts of a Blob. Read it first, for example with `await file.bytes()`"
            )));
        };
        let (offset, size) = super::part_of_file(blob);
        if version.size == 0 {
            // A file in /proc says 0 and has some bytes.
            let bytes = super::read_part(file.pathlike.clone(), offset, size).map_err(throw)?;
            self.push_bytes(bytes);
            return Ok(());
        }
        let offset = offset.min(version.size);
        self.push(Part {
            store: store.clone(),
            offset,
            size: size.min(version.size - offset),
            version: Some(version),
        });
        Ok(())
    }

    /// `None` if it is too much.
    pub(super) fn finish(self) -> Option<Blob> {
        let size = (self.0.iter())
            .try_fold(0, |size: SizeType, part| size.checked_add(part.size))
            .filter(|&size| size < MAX_SIZE)?;
        if self.0.iter().all(|part| part.version.is_none()) {
            let mut bytes = Vec::new();
            bytes.try_reserve_exact(usize::try_from(size).ok()?).ok()?;
            for part in &self.0 {
                bytes.extend_from_slice(part.store.view(part.offset, part.size));
            }
            return Some(Blob::init(bytes));
        }
        let parts = Parts {
            parts: self.0.into_boxed_slice(),
            size,
        };
        Some(Blob::init_with_store(RefPtr::new(Store::new(
            Data::Parts(parts),
            bun_http_types::MimeType::NONE,
        ))))
    }
}

/// The parts that `blob` covers, cut to what it covers of them. Of a `Blob` in memory it's one.
pub(super) fn parts_of(blob: &Blob) -> Vec<Part> {
    let Some(store) = blob.store() else {
        return Vec::new();
    };
    let (mut skip, mut rest) = blob.resolved_size();
    let Data::Parts(parts) = &store.data else {
        return vec![Part {
            store: store.clone(),
            offset: skip,
            size: rest,
            version: None,
        }];
    };
    let mut covered = Vec::new();
    for part in &parts.parts {
        let skipped = skip.min(part.size);
        let size = rest.min(part.size - skipped);
        skip -= skipped;
        rest -= size;
        if size > 0 {
            covered.push(Part {
                offset: part.offset + skipped,
                size,
                ..part.clone()
            });
        }
    }
    covered
}

/// For a structured clone.
pub(super) fn serialize(blob: &Blob, writer: &mut impl bun_io::Write) -> crate::Result<()> {
    let parts = parts_of(blob);
    writer.write_int_le::<u32>(parts.len() as u32)?;
    for part in &parts {
        writer.write_int_le::<u64>(part.size)?;
        writer.write_int_le::<u8>(part.version.is_some() as u8)?;
        match (&part.store.data, part.version) {
            (Data::File(file), Some(version)) => {
                writer.write_int_le::<u64>(part.offset)?;
                writer.write_int_le::<u64>(version.size)?;
                writer.write_int_le::<i64>(version.modified.0)?;
                writer.write_int_le::<i64>(version.modified.1)?;
                file.serialize(writer)?;
            }
            _ => writer.write_all(part.store.view(part.offset, part.size))?,
        }
    }
    Ok(())
}

pub(super) fn deserialize(
    reader: &mut bun_core::RacyBytes<'_>,
    global: &JSGlobalObject,
) -> crate::Result<Blob> {
    let mut parts = Builder::default();
    for _ in 0..super::read_number::<u32>(reader)? {
        let size = super::read_number::<u64>(reader)?;
        if super::read_number::<u8>(reader)? == 0 {
            let size = usize::try_from(size).map_err(|_| crate::Error::InvalidValue)?;
            parts.push_bytes(super::read_slice(reader, size)?);
            continue;
        }
        let offset = super::read_number::<u64>(reader)?;
        let version = FileVersion {
            size: super::read_number::<u64>(reader)?,
            modified: (
                super::read_number::<i64>(reader)?,
                super::read_number::<i64>(reader)?,
            ),
        };
        let file = super::read_file_reference(reader, global)?;
        let store = (file.store())
            .filter(|_| file.needs_to_read_file())
            .ok_or(crate::Error::InvalidValue)?;
        parts.push(Part {
            store: store.clone(),
            offset,
            size: size.min(version.size.saturating_sub(offset)),
            version: Some(version),
        });
    }
    parts.finish().ok_or(crate::Error::InvalidValue)
}

/// Reads parts one after the other, on any thread.
struct Reader {
    parts: VecDeque<Part>,
    /// Of the first part.
    file: Option<MaybeOwnedFile>,
    remaining: SizeType,
}

impl Reader {
    fn new(blob: &Blob) -> Self {
        let parts = VecDeque::from(parts_of(blob));
        Self {
            remaining: parts.iter().map(|part| part.size).sum(),
            parts,
            file: None,
        }
    }

    fn read(&mut self, bytes: &mut Vec<u8>, max: SizeType) -> sys::Result<()> {
        let mut max = max.min(self.remaining);
        usize::try_from(max)
            .ok()
            .and_then(|max| bytes.try_reserve_exact(max).ok())
            .ok_or_else(sys::Error::oom)?;
        while max > 0
            && let Some(part) = self.parts.front_mut()
        {
            let size = part.size.min(max);
            match &part.store.data {
                Data::File(file) => {
                    let opened = match &mut self.file {
                        Some(opened) => opened,
                        none => none.insert(open(file, part.version)?),
                    };
                    let count = append_with(bytes, size as usize, |spare| {
                        opened.pread_all_buf(spare, part.offset)
                    })
                    .map_err(|err| super::sys_error_with_path_like(&err, &file.pathlike))?;
                    if (count as SizeType) < size {
                        return Err(changed(file));
                    }
                }
                _ => bytes.extend_from_slice(part.store.view(part.offset, size)),
            }
            part.offset += size;
            part.size -= size;
            self.remaining -= size;
            max -= size;
            if part.size == 0 {
                self.parts.pop_front();
                self.file = None;
            }
        }
        Ok(())
    }
}

fn open(file: &store::File, version: Option<FileVersion>) -> sys::Result<MaybeOwnedFile> {
    let opened = match &file.pathlike {
        PathOrFileDescriptor::Fd(fd) => MaybeOwnedFile::Borrowed(*fd),
        PathOrFileDescriptor::Path(path) => {
            // A FIFO may have its name by now.
            let flags = O::RDONLY | O::NONBLOCK | O::NOCTTY | O::CLOEXEC;
            File::open(path.slice_z(&mut bun_paths::Path::new()), flags, 0)
                .map_err(|err| err.with_path(path.slice()))?
                .into()
        }
    };
    let stat =
        (opened.stat()).map_err(|err| super::sys_error_with_path_like(&err, &file.pathlike))?;
    if version_of(&stat) != version {
        return Err(changed(file));
    }
    Ok(opened)
}

/// Fails if a file in `blob` has changed by now. For what loses something, or starts a child, before it reads.
pub(crate) fn check_files(blob: &Blob) -> sys::Result<()> {
    for part in parts_of(blob) {
        if let Data::File(file) = &part.store.data {
            let stat = super::stat_file(file)
                .map_err(|err| super::sys_error_with_path_like(&err, &file.pathlike))?;
            if version_of(&stat) != part.version {
                return Err(changed(file));
            }
        }
    }
    Ok(())
}

/// See [`describe`].
fn changed(file: &store::File) -> sys::Error {
    let err = sys::Error::from_code(E::ESTALE, sys::Tag::read);
    super::sys_error_with_path_like(&err, &file.pathlike)
}

fn describe(err: sys::Error) -> Box<SystemError> {
    let is_changed = err.get_errno() == E::ESTALE;
    let mut err = Box::<SystemError>::from(err);
    if is_changed {
        err.message = BunString::static_("The file was changed after the Blob was made of it");
    }
    err
}

pub(crate) fn error_to_js(err: sys::Error, global: &JSGlobalObject) -> JSValue {
    describe(err).to_error_instance(global)
}

/// For what can't wait for the pool.
pub(crate) fn read_blocking(blob: &Blob) -> sys::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    Reader::new(blob).read(&mut bytes, SizeType::MAX)?;
    Ok(bytes)
}

/// `blob`, read if it has parts.
pub(crate) fn in_memory(blob: &Blob) -> sys::Result<Blob> {
    let copy = blob.dupe();
    if blob.is_parts() {
        let bytes = read_blocking(blob)?;
        copy.offset.set(0);
        copy.size.set(bytes.len() as SizeType);
        copy.store.set(Some(Store::init(bytes)));
    }
    Ok(copy)
}

/// Whether writing to `file` would change what is still to be read of `store`.
fn contains(store: &Store, file: &store::File) -> bool {
    let Data::Parts(parts) = &store.data else {
        return false;
    };
    let Ok(stat) = super::stat_file(file) else {
        return false;
    };
    parts.parts.iter().any(|part| match &part.store.data {
        Data::File(part) => super::is_same_regular_file(&stat, super::stat_file(part)),
        _ => false,
    })
}

struct Read {
    reader: Reader,
    max: SizeType,
    bytes: Vec<u8>,
    result: sys::Result<()>,
}

impl Read {
    fn new(reader: Reader, max: SizeType) -> Self {
        Self {
            reader,
            max,
            bytes: Vec::new(),
            result: Ok(()),
        }
    }

    fn run(&mut self) {
        self.result = self.reader.read(&mut self.bytes, self.max);
    }
}

struct ReadAll;

impl JobContext for ReadAll {
    type OffThread = Read;
    type Js = PendingReadFileCompletion;

    fn run(read: &mut Read, done: Completion<Self>) -> Option<Completion<Self>> {
        read.run();
        Some(done)
    }

    fn then(read: Read, completion: PendingReadFileCompletion, _: &JsThread<'_>) -> JsResult<()> {
        let bytes = read.bytes;
        completion.complete(
            (read.result)
                .map(|()| bytes.into_boxed_slice())
                .map_err(describe),
        )
    }
}

pub(super) fn read_all(blob: &Blob, completion: PendingReadFileCompletion, cx: &JsThread<'_>) {
    Job::<ReadAll>::schedule(cx, Read::new(Reader::new(blob), SizeType::MAX), completion);
}

/// Feeds a stream, one chunk after the other.
pub struct PartsStream {
    stream: ProducerHold,
    /// What is read, without its name and type.
    blob: Blob,
    /// `None` while the pool reads.
    reader: Cell<Option<Reader>>,
    /// The ref of the stream's `producer`, until `stream` is released.
    this: Cell<Option<Rc<Self>>>,
    global: GlobalRef,
    context: ContextId,
}

fn part_of_store(store: RefPtr<Store>, of: &Blob) -> Blob {
    let blob = Blob::init_with_store(store);
    blob.offset.set(of.offset.get());
    blob.size.set(of.size.get());
    blob
}

pub(crate) fn stream(blob: &Blob, cx: &JsThread<'_>) -> JsResult<JSValue> {
    let reader = Reader::new(blob);
    let Some(store) = blob.store().filter(|_| reader.remaining > 0) else {
        return ReadableStream::empty(cx.global());
    };
    let source = byte_stream::Source::new(cx.global(), Default::default());
    let source = byte_stream::Source::wrap(source, cx);
    let stream = ReadableStream::from_native(cx.global(), source.to_js())?;
    let this = Rc::new(PartsStream {
        stream: ProducerHold::default(),
        blob: part_of_store(store.clone(), blob),
        reader: Cell::new(None),
        this: Cell::new(None),
        global: GlobalRef::from(cx.global()),
        context: cx.context().id(),
    });
    this.stream.hold(&source);
    (this.stream).set_producer(SourceHandle::Parts(BackRef::new(&*this)));
    this.this.set(Some(Rc::clone(&this)));
    PartsStream::read(this, reader, cx);
    Ok(stream)
}

impl PartsStream {
    fn read(this: Rc<Self>, reader: Reader, cx: &JsThread<'_>) {
        Job::<ReadChunk>::schedule(cx, Read::new(reader, CHUNK_SIZE), Delivery(Some(this)));
    }

    /// `None` once it is through.
    pub(crate) fn ref_guard(&self) -> Option<Rc<Self>> {
        let this = self.this.take()?;
        self.this.set(Some(Rc::clone(&this)));
        Some(this)
    }

    /// Whether nothing more is read.
    pub(crate) fn is_through(&self) -> bool {
        self.ref_guard().is_none()
    }

    pub(crate) fn size(&self) -> SizeType {
        self.blob.size.get()
    }

    /// The stream took what there was, or got a consumer.
    pub(crate) fn on_ready(&self) {
        self.stream.unpark();
        let Some(reader) = self.reader.take() else {
            return;
        };
        let Some(this) = self.ref_guard() else {
            return;
        };
        let context = self.global.bun_vm().context_of(self.context);
        Self::read(this, reader, &self.global.js_thread(context));
    }

    /// Touches no JS cell. The caller drops the ref when it is done with `self`.
    #[must_use]
    pub(crate) fn release(&self) -> Option<Rc<Self>> {
        self.stream.release();
        self.this.take()
    }

    /// Stops being the producer, for the last delivery.
    fn finish(&self) -> Option<NativeRef<byte_stream::ByteStream>> {
        let stream = self.stream.take();
        drop(self.this.take());
        stream
    }

    fn fail(&self, err: sys::Error) {
        if let Some(stream) = self.finish() {
            let err = strong::Optional::create(error_to_js(err, &self.global), &self.global);
            stream.on_data(StreamResult::Err(StreamError::JSValue(err)));
        }
    }

    /// Whether `file` is one of the files that this reads.
    pub(crate) fn is_reading(&self, file: &store::File) -> bool {
        self.blob.store().is_some_and(|store| contains(store, file))
    }

    /// All of it, also what the stream has got by now.
    pub(crate) fn blob(&self) -> Blob {
        self.blob.dupe()
    }
}

/// A job that is released instead of delivered ends the stream.
struct Delivery(Option<Rc<PartsStream>>);

impl Drop for Delivery {
    fn drop(&mut self) {
        if let Some(this) = self.0.take() {
            drop(this.release());
        }
    }
}

struct ReadChunk;

impl JobContext for ReadChunk {
    type OffThread = Read;
    type Js = Delivery;

    fn run(read: &mut Read, done: Completion<Self>) -> Option<Completion<Self>> {
        read.run();
        Some(done)
    }

    fn then(read: Read, mut delivery: Delivery, cx: &JsThread<'_>) -> JsResult<()> {
        let Some(this) = delivery.0.take() else {
            return Ok(());
        };
        let Read {
            reader,
            bytes,
            result,
            ..
        } = read;
        if let Err(err) = result {
            this.fail(err);
            return Ok(());
        }
        if reader.remaining == 0 {
            if let Some(stream) = this.finish() {
                stream.on_data(StreamResult::OwnedAndDone(bytes));
            }
            return Ok(());
        }
        // `None`: it was canceled while the pool read.
        let Some(stream) = this.stream.bytes() else {
            return Ok(());
        };
        if stream.try_on_data(StreamResult::Owned(bytes)).is_err() {
            this.fail(sys::Error::oom());
            return Ok(());
        }
        if !this.stream.is_held() {
            return Ok(());
        }
        match this.stream.after_delivery(&stream) {
            AfterDelivery::Resume => PartsStream::read(this, reader, cx),
            AfterDelivery::Pause | AfterDelivery::Park => {
                this.stream.park();
                this.reader.set(Some(reader));
            }
        }
        Ok(())
    }
}
