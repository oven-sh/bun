//! The JS `Blob` class can be backed by different forms (in `Blob::Store`), which
//! represent different sources of Blob. For example, `Bun.file()` returns Blob
//! objects that reference the filesystem (`Blob::Store::File`). This is how
//! operations like writing `Store::File` to another `Store::File` knows to use a
//! basic file copy instead of a naive read write loop.

use core::cell::Cell;
use core::ffi::c_void;
#[cfg(unix)]
use core::ptr::NonNull;

use bun_jsc::JsCell;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope, JsWrapper};

use crate::permission::{self, Scope};
use crate::webcore::jsc::{
    self as jsc, JSGlobalObject, JSPromise, JSValue, JsResult, VirtualMachine,
};
#[cfg(any(target_os = "linux", target_os = "android"))]
use bun_core as bun;
use bun_core::Output;
use bun_core::{
    CStrRef, EncodedSlice, LosslessFrom, String as BunString, Utf8Bytes, WTFStringImplExt as _,
    strings,
};
use bun_http_types::MimeType::MimeType;
#[cfg(not(windows))]
use bun_io::fd_wait::JobFd;
use bun_jsc::{EncodedSliceJsc as _, StringJsc as _, bun_string_jsc};
use bun_ptr::RefPtr;
use bun_sys::{self, Fd};

use crate::webcore::node_types::{PathLike, PathOrBlob, PathOrFileDescriptor};
use crate::webcore::s3 as S3;
use crate::webcore::{self, Lifetime, ReadableStream, Request, Response, streams};

bun_core::define_scoped_log!(debug, Blob, visible);

#[path = "blob/Store.rs"]
pub(crate) mod store;
use crate::node::types::{PathLikeExt as _, PathOrFdExt as _};
pub(crate) use store::Store;
use store::{FileExt as _, S3Ext as _, StoreExt as _};

#[cfg(not(windows))]
#[path = "blob/copy_file.rs"]
pub(crate) mod copy_file;
#[cfg(not(windows))]
#[path = "blob/fd_job.rs"]
mod fd_job;
#[cfg(any(target_os = "linux", target_os = "android"))]
#[path = "blob/memfd.rs"]
mod memfd;
#[path = "blob/read_file.rs"]
pub(crate) mod read_file;
#[cfg(windows)]
#[path = "blob/windows/mod.rs"]
mod windows;
#[cfg(not(windows))]
use copy_file::CopyFile;
#[cfg(windows)]
use windows::CopyFile;
#[path = "blob/write_file.rs"]
pub(crate) mod write_file;

/// Deallocator for `ArrayBuffer`s backed by a `Blob::Store` ref.
extern "C" fn blob_store_array_buffer_deallocator(_bytes: *mut c_void, store: RefPtr<Store>) {
    drop(store);
}

/// WHATWG File API §3.1: a Blob/File `type` is only used when every character
/// is in the range U+0020 to U+007E; otherwise it is treated as the empty
/// string. Stricter than `is_all_ascii`: also rejects control characters such
/// as CR/LF, which would otherwise be stored in `content_type` and written
/// verbatim into outgoing HTTP headers.
pub(crate) fn is_valid_blob_type(slice: &[u8]) -> bool {
    slice.iter().all(|&c| matches!(c, 0x20..=0x7E))
}

/// Result delivered to `ReadBytesHandler::on_read_bytes`.
pub(crate) enum ReadBytesResult {
    /// global-allocator-owned by the callback.
    Ok(Vec<u8>),
    Err(Box<bun_jsc::SystemError>),
}

/// Handler trait for `read_bytes_to_handler` — the body only requires
/// `on_read_bytes`.
pub(crate) trait ReadBytesHandler {
    /// Invoked exactly once, on the JS thread, with the `ctx` given to
    /// `read_bytes_to_handler`.
    /// It may settle promises: an exception it leaves pending is the `Err`.
    fn on_read_bytes(self: Box<Self>, result: ReadBytesResult) -> JsResult<()>;
}

/// How a file read reports to the `ctx` of `read_bytes_to_handler`.
impl<H: ReadBytesHandler> read_file::ReadFileCompletion for H {
    fn run(self: Box<Self>, r: read_file::ReadFileResult) -> JsResult<()> {
        self.on_read_bytes(match r {
            Ok(bytes) => ReadBytesResult::Ok(bytes.into_vec()),
            Err(e) => ReadBytesResult::Err(e),
        })
    }
    fn cancel(self: Box<Self>) {
        let err = jsc::SystemError {
            code: BunString::static_("ECANCELED"),
            message: BunString::static_("The file read did not complete before its thread stopped"),
            syscall: BunString::static_("read"),
            ..Default::default()
        };
        // The read's thread stopped; this runs when the unrun job is released (VM teardown, or a
        // test file that `--isolate` retired), where what the handler leaves stays pending.
        let _ = self.on_read_bytes(ReadBytesResult::Err(Box::new(err)));
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Blob — single nominal definition lives in `bun_jsc::webcore_types`.
// This crate layers behaviour via the `BlobExt` extension trait below.
// ──────────────────────────────────────────────────────────────────────────

pub(crate) use bun_jsc::webcore_types::{
    Blob, BlobContentType, BodyFacts, MAX_SIZE, RefCountedBlob, SizeType,
};

/// 1: Initial
/// 2: Added byte for whether it's a dom file, length and bytes for `stored_name`,
///    and f64 for `last_modified`.
/// 3: Added File name serialization for File objects
/// 4: Added the blob's `size` to file-backed stores so a sliced Bun.file()
///    keeps its window's end across structuredClone/postMessage
const SERIALIZATION_VERSION: u8 = 4;

pub(crate) use crate::generated_bindgen::blob::js_Blob as js;
use crate::generated_bindgen::blob::{
    BlobOrBuildArtifact, BlobType, BunFileOptions, BunWriteOptions,
};

// ──────────────────────────────────────────────────────────────────────────

// is_all_ascii: canonical impl lives later in this file (pub). Duplicate
// private helper removed here to fix E0592.

// ──────────────────────────────────────────────────────────────────────────
// BlobExt — `bun_runtime`-tier behaviour layered on the `bun_jsc` data type.
// Inherent methods (`new`/`init`/`shared_view`/`dupe`/`detach`/…)
// live on `bun_jsc::webcore_types::Blob`; everything that touches the event
// loop / S3 / fs / `VirtualMachine` is here.
// ──────────────────────────────────────────────────────────────────────────

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum JsSource {
    Move,
    Clone,
    CloneArray,
}

pub(crate) trait BlobExt {
    fn get_form_data_encoding(&self) -> Option<bun_core::form_data::Encoding>;
    // `has_content_type_from_user`/`content_type_or_mime_type`/`is_s3`/
    // `needs_to_read_file`/`get_file_name`: data-only predicates, hoisted to
    // inherent `impl Blob` in `bun_jsc::webcore_types` (LAYERING).
    fn do_read_from_s3<F: read_file::ReadFileToJs>(
        &self,
        cx: &bun_jsc::JsThread<'_>,
    ) -> JsResult<JSValue>;
    fn do_read_file<F: read_file::ReadFileToJs + 'static>(
        &self,
        cx: &bun_jsc::JsThread<'_>,
    ) -> JSValue;
    fn read_bytes_to_handler<H: ReadBytesHandler + 'static>(
        &self,
        ctx: Box<H>,
        cx: &bun_jsc::JsThread<'_>,
    ) -> JsResult<()>;
    fn image(
        &self,
        this_value: JsWrapper<'_, RefCountedBlob>,
        cx: &mut JsScope<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<JSValue>;
    fn do_read_file_internal(
        &self,
        ctx: Box<dyn read_file::ReadFileCompletion>,
        cx: &bun_jsc::JsThread<'_>,
    );
    fn get_content_type(&self) -> Option<Utf8Bytes<'_>>;
    fn on_structured_clone_serialize<W: bun_io::Write>(&self, writer: &mut W) -> crate::Result<()>;
    fn from_url_encoded_form(bytes: Vec<u8>) -> Blob
    where
        Self: Sized;
    /// Returns the error instead of throwing it if a file-backed entry can't be read.
    fn from_dom_form_data(
        global_this: &JSGlobalObject,
        form_data: &DOMFormData,
    ) -> bun_sys::Result<Blob>
    where
        Self: Sized;
    fn content_type(&self) -> &[u8];
    fn is_detached(&self) -> bool;
    fn write_format<F, W, const ENABLE_ANSI_COLORS: bool>(
        &self,
        formatter: &mut F,
        writer: &mut W,
    ) -> core::fmt::Result
    where
        F: jsc::ConsoleFormatter,
        W: core::fmt::Write;
    fn stream(
        &self,
        this_value: JsWrapper<'_, RefCountedBlob>,
        cx: &mut JsScope<'_>,
        chunk_size: JsLocal<'_>,
    ) -> JsResult<JSValue>;
    fn get_stream_with_cache(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        this_value: JSValue,
        chunk_size: JSValue,
        get_cached: fn(JSValue) -> Option<JSValue>,
        set_cached: fn(JSValue, &JSGlobalObject, JSValue),
    ) -> JsResult<JSValue>;
    fn text(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn text_stream(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn json(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn array_buffer(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn bytes(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn form_data(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn get_exists_sync(&self) -> JSValue;
    fn write(
        &self,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<JSValue>;
    fn unlink(&self, cx: &mut JsScope<'_>, options: JsLocal<'_>) -> JsResult<JSValue>;
    fn exists(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn pipe_readable_stream_to_blob(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        readable_stream: ReadableStream,
        options: &WriteFileOptions,
    ) -> JsResult<JSValue>;
    fn writer(&self, cx: &mut JsScope<'_>, options: JsLocal<'_>) -> JsResult<JSValue>;
    fn get_slice_from(
        &self,
        global_this: &JSGlobalObject,
        relative_start: i64,
        relative_end: i64,
        content_type: BlobContentType,
    ) -> JSValue;
    fn slice(
        &self,
        cx: &mut JsScope<'_>,
        start: JsLocal<'_>,
        end: JsLocal<'_>,
        content_type: JsLocal<'_>,
    ) -> JsResult<JSValue>;
    fn get_mime_type_or_content_type(&self) -> Option<MimeType>;
    fn get_type(&self, cx: &mut JsScope<'_>) -> JSValue;
    fn get_name_string(&self) -> Option<&BunString>;
    fn get_name(&self, _: JsWrapper<'_, RefCountedBlob>, cx: &mut JsScope<'_>)
    -> JsResult<JSValue>;
    fn set_name(
        &self,
        this_value: JsWrapper<'_, RefCountedBlob>,
        cx: &mut JsScope<'_>,
        value: JsLocal<'_>,
    ) -> JsResult<()>;
    fn get_loader(&self, jsc_vm: &VirtualMachine) -> Option<bun_ast::Loader>;
    fn get_last_modified(&self) -> f64;
    fn get_size_for_bindings(&self) -> u64;
    fn stat(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue>;
    fn get_size(&self) -> f64;
    fn resolve_size(&self);
    fn resolve_size_for_stream(&self);
    fn resolved_size(&self) -> (SizeType, SizeType);
    fn constructor(
        cx: &mut JsScope<'_>,
        parts: JsLocal<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<RefPtr<RefCountedBlob>>
    where
        Self: Sized;
    fn init_with_all_ascii(bytes: Vec<u8>, is_all_ascii: bool) -> Blob
    where
        Self: Sized;
    fn create_with_bytes_and_allocator(bytes: Vec<u8>, was_string: bool) -> Blob
    where
        Self: Sized;
    fn try_create(bytes_: &[u8], was_string: bool) -> Result<Blob, bun_alloc::AllocError>
    where
        Self: Sized;
    fn create(bytes_: &[u8], was_string: bool) -> Blob
    where
        Self: Sized;
    /// The Blob's bytes, or `None` for a file- or S3-backed Blob, which has to be read first.
    fn in_memory_view(&self) -> Option<&[u8]>;
    fn set_is_ascii_flag(&self, is_all_ascii: bool);
    fn to_string(&self, cx: &bun_jsc::JsThread<'_>, lifetime: Lifetime) -> JsResult<JSValue>;
    fn to_json(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue>;
    fn to_json_with_bytes(&self, global: &JSGlobalObject, raw_bytes: &[u8]) -> JsResult<JSValue>;
    fn to_form_data_with_bytes(&self, global: &JSGlobalObject, buf: &[u8]) -> JSValue;
    fn to_array_buffer_view_with_bytes<const TYPED_ARRAY_VIEW: jsc::JSType>(
        &self,
        global: &JSGlobalObject,
        buf: &[u8],
    ) -> JsResult<JSValue>;
    fn to_array_buffer(&self, cx: &bun_jsc::JsThread<'_>, lifetime: Lifetime) -> JsResult<JSValue>;
    fn to_uint8_array(&self, cx: &bun_jsc::JsThread<'_>, lifetime: Lifetime) -> JsResult<JSValue>;
    fn to_array_buffer_view<const TYPED_ARRAY_VIEW: jsc::JSType>(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        lifetime: Lifetime,
    ) -> JsResult<JSValue>;
    fn to_form_data(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue>;
    fn get<const MOVE: bool, const REQUIRE_ARRAY: bool>(
        global: &JSGlobalObject,
        arg: JSValue,
    ) -> JsResult<Blob>
    where
        Self: Sized;
    fn from_js_move(global: &JSGlobalObject, arg: JSValue) -> JsResult<Blob>
    where
        Self: Sized;
    fn from_js_clone(global: &JSGlobalObject, arg: JSValue) -> JsResult<Blob>
    where
        Self: Sized;
    fn from_js_clone_optional_array(global: &JSGlobalObject, arg: JSValue) -> JsResult<Blob>
    where
        Self: Sized;
    fn from_js_without_defer_gc(
        global: &JSGlobalObject,
        arg: JSValue,
        source: JsSource,
    ) -> JsResult<Blob>
    where
        Self: Sized;
    fn calculate_estimated_byte_size(&self);
    fn estimated_size(&self) -> usize;
    /// A new JS `Blob` (an `S3File` over an S3 store) that owns `self`. `JsClass::to_js` makes no `S3File` and reports no size to the GC.
    fn into_js(self, global_object: &JSGlobalObject) -> JSValue;
    /// A new JS `File` that owns `self`.
    fn into_file_js(self, global_object: &JSGlobalObject) -> JSValue;
    fn find_or_create_file_from_path(
        path_or_fd: &mut PathOrFileDescriptor<'static>,
        global_this: &JSGlobalObject,
        check_s3: bool,
    ) -> Blob
    where
        Self: Sized;
    fn is_all_ascii(&self) -> Option<bool>;
}

/// A Blob of several parts holds its bytes, so a part that is a regular file is read now. What may have no end adds nothing.
fn push_file_part(
    joiner: &mut bun_core::string_joiner::StringJoiner<'_>,
    blob: &Blob,
    global: &JSGlobalObject,
) -> JsResult<()> {
    let Some(store::Data::File(file)) = blob.store.get().as_deref().map(|store| &store.data) else {
        return Ok(());
    };
    let (offset, max_size) = part_of_file(blob);
    let path = match &file.pathlike {
        PathOrFileDescriptor::Path(path) => path,
        PathOrFileDescriptor::Fd(fd) => {
            use bun_sys::E;
            match read_regular_file_part(*fd, offset, max_size) {
                Ok(bytes) => joiner.push_cloned(&bytes),
                // Not open for reading.
                Err(err) if matches!(err.get_errno(), E::EBADF | E::EACCES | E::EPERM) => {}
                Err(err) => return Err(global.throw_value(err.to_js(global))),
            }
            return Ok(());
        }
    };
    let stat = bun_sys::stat(path.slice_z(&mut bun_paths::Path::new()));
    if stat.is_ok_and(|stat| !bun_sys::S::ISREG(stat.st_mode as _)) {
        return Ok(());
    }
    let args = node::fs::args::ReadFile {
        encoding: node::types::Encoding::Buffer,
        path: file.pathlike.clone(),
        extent: node::fs::args::ReadFileExtent::Part { offset, max_size },
        ..Default::default()
    };
    match node::fs::NodeFS::default().read_file(&args, node::fs::Flavor::Sync) {
        Ok(bytes) => {
            joiner.push_cloned(bytes.slice());
            Ok(())
        }
        Err(err) => Err(global.throw_value(err.to_js(global))),
    }
}

/// Leaves the position of `fd` where it is.
fn read_regular_file_part(fd: Fd, offset: SizeType, size: SizeType) -> bun_sys::Result<Vec<u8>> {
    let stat = bun_sys::fstat(fd)?;
    if !bun_sys::S::ISREG(stat.st_mode as _) {
        return Ok(Vec::new());
    }
    let len = size.min((stat.st_size as SizeType).saturating_sub(offset)) as usize;
    let mut bytes = Vec::new();
    if bytes.try_reserve_exact(len).is_err() {
        return Err(bun_sys::Error::from_code(
            bun_sys::E::ENOMEM,
            bun_sys::Tag::read,
        ));
    }
    bytes.resize(len, 0);
    let read = bun_sys::File::borrow(&fd).pread_all(&mut bytes, offset)?;
    bytes.truncate(read);
    Ok(bytes)
}

/// `size`, which is not remembered: a file is read up to the size that was last asked for.
pub(crate) fn display_size(blob: JsLocal<'_>) -> f64 {
    let blob = blob.to_js();
    let Some(blob) = blob.as_class_ref::<Blob>() else {
        return f64::NAN;
    };
    let copy = blob.dupe();
    if let Some(store::Data::File(file)) = blob.store.get().as_deref().map(|store| &store.data) {
        let store = Store::init_file(file.pathlike.clone(), None);
        copy.store.set(Some(bun_core::handle_oom(store)));
    }
    copy.get_size()
}

/// `parts` with what `convert` makes of each part that it does not leave as it is.
fn map_parts(
    global: &JSGlobalObject,
    parts: JSValue,
    convert: impl Fn(JSValue) -> JsResult<Option<JSValue>>,
) -> JsResult<JSValue> {
    if !parts.is_array() {
        return Ok(parts);
    }
    let mut iter = jsc::JSArrayIterator::init(parts, global)?;
    let mapped = JSValue::create_empty_array(global, 0)?;
    let mut index = 0;
    while let Some(part) = iter.next()? {
        mapped.put_index(global, index, convert(part)?.unwrap_or(part))?;
        index += 1;
    }
    Ok(mapped)
}

/// https://w3c.github.io/FileAPI/#convert-line-endings-to-native
fn with_native_line_endings(global: &JSGlobalObject, part: JSValue) -> JsResult<Option<JSValue>> {
    if !part.is_string() {
        return Ok(None);
    }
    let native: &[u8] = if cfg!(windows) { b"\r\n" } else { b"\n" };
    let utf8 = part.to_utf8(global)?;
    let mut rest = utf8.slice();
    let mut converted = Vec::with_capacity(rest.len());
    while let Some(index) = strings::index_of_any(rest, b"\r\n") {
        let (line, ending) = rest.split_at(index as usize);
        converted.extend_from_slice(line);
        converted.extend_from_slice(native);
        rest = ending.strip_prefix(b"\r\n").unwrap_or_else(|| &ending[1..]);
    }
    converted.extend_from_slice(rest);
    jsc::ArrayBuffer::create_buffer(global, &converted).map(Some)
}

fn content_type_from_js(global: &JSGlobalObject, value: JSValue) -> JsResult<BlobContentType> {
    let utf8 = value.to_utf8(global)?;
    Ok(match is_valid_blob_type(utf8.slice()) {
        true => BlobContentType::from_script(utf8.slice()),
        false => BlobContentType::default(),
    })
}

/// An array of what `arg` yields, or `arg` itself if it needs no iterating.
fn collect_parts(global: &JSGlobalObject, arg: JSValue) -> JsResult<JSValue> {
    if arg.is_null() && bun_core::node_module_flags::pretends_to_be_node() {
        return Err(global.throw_invalid_arguments(format_args!("new Blob() expects an Array")));
    }
    // Bun takes a buffer or a wrapper as the only part.
    let ty = arg.js_type_loose();
    if ty.is_array() || is_buffer_or_wrapper(ty) {
        return Ok(arg);
    }
    JsScope::of(global, |cx| {
        let Some(object) = JsLocal::new(&cx.heap, arg).downcast::<jsc::JSObject>() else {
            return Ok(arg);
        };
        let Some(method) = object.iterator_property(cx)?.and_then(JsLocal::as_callable) else {
            return Ok(arg);
        };
        let parts = JSValue::create_empty_array(global, 0)?;
        let mut len = 0;
        let mut append = |mut part: JSValue| -> JsResult<()> {
            if part.is_object() && !is_buffer_or_wrapper(part.js_type_loose()) {
                part = part.to_js_string(global)?.to_js();
            }
            parts.put_index(global, len, part)?;
            len += 1;
            Ok(())
        };
        if ty == jsc::JSType::Set {
            // This one has a fast path for a `Set`.
            arg.try_for_each(global, append)?;
        } else {
            object.try_for_each_with(cx, method, |_, part| append(part.to_js()))?;
        }
        Ok(parts)
    })
}

fn is_buffer_or_wrapper(ty: jsc::JSType) -> bool {
    ty.is_array_buffer_like() || ty == jsc::JSType::DOMWrapper
}

/// An argument of `slice()`, which is a `[Clamp] long long`, as an offset in `0..=size`.
fn slice_offset(index: JSValue, size: i64) -> Option<i64> {
    let index = match index.get_int32() {
        Some(index) => index.into(),
        None => index.get_number()?.round_ties_even() as i64,
    };
    Some(match index {
        ..0 => index.saturating_add(size).max(0),
        _ => index.min(size),
    })
}

/// What `new Blob()` and `new File()` share.
fn blob_from_parts(global: &JSGlobalObject, parts: JSValue, options: JSValue) -> JsResult<Blob> {
    let mut parts = collect_parts(global, parts)?;
    if options.is_undefined_or_null() {
        return Blob::get::<false, true>(global, parts);
    }
    if !options.is_object() {
        return Err(global.throw_invalid_argument_type_value("options", "object", options));
    }

    if let Some(endings) = options.get_dictionary_member(global, b"endings")? {
        match endings.to_utf8(global)?.slice() {
            b"transparent" => {}
            b"native" => {
                parts = map_parts(global, parts, |part| with_native_line_endings(global, part))?
            }
            _ => return Err(global.throw_invalid_argument_value(b"options.endings", endings)),
        }
    }
    let blob = Blob::get::<false, true>(global, parts)?;
    if let Some(content_type) = options.get_dictionary_member(global, b"type")? {
        let content_type = content_type_from_js(global, content_type)?;
        if !content_type.is_empty() {
            blob.content_type_was_set.set(true);
            blob.content_type.set(content_type);
        }
    }
    if blob.content_type_slice().is_empty() {
        blob.content_type.set(BlobContentType::default());
        blob.content_type_was_set.set(false);
    }
    Ok(blob)
}

impl BlobExt for Blob {
    fn get_form_data_encoding(&self) -> Option<bun_core::form_data::Encoding> {
        bun_core::form_data::Encoding::get(self.get_content_type()?.slice())
    }

    /// `Function` is the `*WithBytes` callback.
    /// Modeled as a [`read_file::ReadFileToJs`] impl so the wrapped fn-pointer
    /// monomorphizes per call site without `fn_traits`.
    fn do_read_from_s3<F: read_file::ReadFileToJs>(
        &self,
        cx: &bun_jsc::JsThread<'_>,
    ) -> JsResult<JSValue> {
        debug!("doReadFromS3");
        fn wrapped<F: read_file::ReadFileToJs>(
            b: &Blob,
            g: &JSGlobalObject,
            store: &RefPtr<Store>,
        ) -> JSValue {
            jsc::host_fn::to_js_host_call(g, || F::from_store(b, g, store))
        }
        S3BlobDownloadTask::init(cx, self, wrapped::<F>)
    }

    fn do_read_file<F: read_file::ReadFileToJs + 'static>(
        &self,
        cx: &bun_jsc::JsThread<'_>,
    ) -> JSValue {
        debug!("doReadFile");

        type Handler<F> = read_file::NewReadFileHandler<F>;

        // The callback may read context.content_type (e.g. to_form_data_with_bytes),
        // which is heap-owned by the source JS Blob and freed on finalize(). Take
        // an owning dupe so the handler outliving the source can't dangle.
        let mut handler = Box::new(Handler::<F>::new(self.dupe(), cx.global()));

        handler.promise = jsc::JSPromiseStrong::init(cx.global());
        let promise_value = handler.promise.value();
        promise_value.ensure_still_alive();

        read_file::ReadFile::start(self, handler, cx);

        debug!("doReadFile: read_file_task scheduled");
        promise_value
    }
    /// Read this Blob's bytes — file (`ReadFile`), S3 (`S3.download`),
    /// or in-memory — and deliver them to `Handler::on_read_bytes(ctx, result)` on the
    /// JS thread without ever materialising a JSValue. `.ok` bytes are
    /// global-allocator-OWNED by the callback. The point is to give callers
    /// the same store-agnostic dispatch as `.bytes()` while staying in native land,
    /// so e.g. `Bun.Image` can read a `Bun.file`/`Bun.s3` source straight into its
    /// `.owned` buffer with no JS-heap copy in between.
    ///
    /// In-memory stores are duped before the callback so the ownership contract is
    /// uniform (and so the source Blob can outlive or be re-sliced independently);
    /// callers that already special-case `shared_view()` can keep doing that and
    /// only call this when it's empty.
    ///
    /// Every store kind hands `ctx` to exactly one `H::on_read_bytes` call:
    /// in-memory stores synchronously below, file stores from the read's
    /// `run`/`cancel` completion (exactly one of which fires), S3 from the
    /// download callback (which `execute_simple_s3_request` also invokes
    /// synchronously when it cannot start the request). An `Err` here is an
    /// exception a synchronous delivery left pending, so the handler has
    /// already been consumed in that case too.
    fn read_bytes_to_handler<H: ReadBytesHandler + 'static>(
        &self,
        ctx: Box<H>,
        cx: &bun_jsc::JsThread<'_>,
    ) -> JsResult<()> {
        if self.needs_to_read_file() {
            self.do_read_file_internal(ctx, cx);
            return Ok(());
        }
        if let Some(store) = self.store()
            && let store::Data::S3(s3) = &store.data
        {
            let store = store.clone();
            let callback = Box::new(move |result: S3DownloadResult<'_>| {
                let result = match result {
                    // `body` is owned by us (simple_request.rs); take the Vec's items as-is.
                    S3DownloadResult::Success(response) => ReadBytesResult::Ok(response.body.list),
                    // Flattened to a SystemError so the callback has one shape to handle.
                    S3DownloadResult::NotFound(e) | S3DownloadResult::Failure(e) => {
                        ReadBytesResult::Err(Box::new(bun_jsc::SystemError {
                            code: BunString::clone_utf8(e.code),
                            message: BunString::clone_utf8(e.message),
                            path: BunString::clone_utf8(store.get_path().unwrap_or(b"")),
                            syscall: BunString::static_("fetch"),
                            ..Default::default()
                        }))
                    }
                };
                drop(store);
                ctx.on_read_bytes(result)
            });
            if self.offset.get() > 0 || self.size.get() != MAX_SIZE {
                let len: Option<usize> = if self.size.get() != MAX_SIZE {
                    Some(self.size.get() as usize)
                } else {
                    None
                };
                crate::webcore::__s3_client::download_slice(
                    s3.get_credentials(),
                    cx.context(),
                    s3.path(),
                    self.offset.get() as usize,
                    len,
                    callback,
                    s3.request_payer,
                )?;
            } else {
                crate::webcore::__s3_client::download(
                    s3.get_credentials(),
                    cx.context(),
                    s3.path(),
                    callback,
                    s3.request_payer,
                )?;
            }
            return Ok(());
        }
        // In-memory or detached.
        let view = self.shared_view();
        let owned = view.to_vec();
        ctx.on_read_bytes(ReadBytesResult::Ok(owned))
    }

    /// `Bun.file("…").image(opts?)` ≡ `new Bun.Image(this, opts?)`. Lives here so
    /// the proto entry covers Blob/BunFile/S3File in one place; the actual
    /// construction is `Image::from_blob_js` so Blob.rs doesn't grow image
    /// knowledge.
    fn image(
        &self,
        this_value: JsWrapper<'_, RefCountedBlob>,
        cx: &mut JsScope<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        Image::from_blob_js(cx.global(), this_value.to_js(), options.to_js())
    }

    fn do_read_file_internal(
        &self,
        ctx: Box<dyn read_file::ReadFileCompletion>,
        cx: &bun_jsc::JsThread<'_>,
    ) {
        read_file::ReadFile::start(self, ctx, cx);
    }
    fn get_content_type(&self) -> Option<Utf8Bytes<'_>> {
        let ct = self.content_type_slice();
        if !ct.is_empty() {
            return Some(Utf8Bytes::Borrowed(ct));
        }
        None
    }
    fn on_structured_clone_serialize<W: bun_io::Write>(&self, writer: &mut W) -> crate::Result<()> {
        let is_memory_backed = if let Some(store) = self.store.get() {
            matches!(store.data, store::Data::Bytes(_))
        } else {
            false
        };

        writer.write_int_le::<u8>(SERIALIZATION_VERSION)?;
        writer.write_int_le::<u64>(if is_memory_backed {
            0
        } else {
            self.offset.get()
        })?;

        let ct = self.content_type.get().given();
        writer.write_int_le::<u32>(ct.len() as u32)?;
        writer.write_all(ct)?;
        writer.write_int_le::<u8>(self.content_type_was_set.get() as u8)?;

        let store_tag = match self.store.get().as_ref().map(|store| &store.data) {
            Some(store::Data::File(_)) => store::SerializeTag::File,
            Some(store::Data::Bytes(_)) => store::SerializeTag::Bytes,
            Some(store::Data::S3(_)) => store::SerializeTag::S3,
            None => store::SerializeTag::Empty,
        };

        writer.write_int_le::<u8>(store_tag as u8)?;

        if let Some(store) = self.store.get() {
            if let store::Data::Bytes(bytes) = &store.data {
                let view = self.shared_view();
                writer.write_int_le::<u32>(view.len() as u32)?;
                writer.write_all(view)?;

                let stored_name = &bytes.stored_name[..];
                writer.write_int_le::<u32>(stored_name.len() as u32)?;
                writer.write_all(stored_name)?;
            } else if let store::Data::File(file) = &store.data {
                // Version 4: a file-backed slice's window end. A whole file
                // is MAX_SIZE (unknown) on the wire, whatever its size was
                // here, and the receiver stats it locally, like v3.
                let (_, size) = part_to_copy(self);
                writer.write_int_le::<u64>(size)?;
                file.serialize(writer)?;
            }
        }

        writer.write_int_le::<u8>((self.interface.get() == BlobInterface::File) as u8)?;
        write_float::<W>(self.last_modified.get(), writer)?;

        // Serialize File name if this is a File object
        if self.interface.get() == BlobInterface::File {
            if let Some(name_string) = self.get_name_string() {
                let name_slice = name_string.to_utf8();
                writer.write_int_le::<u32>(name_slice.slice().len() as u32)?;
                writer.write_all(name_slice.slice())?;
            } else {
                // No name available, write empty string
                writer.write_int_le::<u32>(0)?;
            }
        }
        Ok(())
    }
    fn from_url_encoded_form(bytes: Vec<u8>) -> Blob {
        let store = RefPtr::new(Store::new(
            store::Data::Bytes(store::Bytes::init(bytes)),
            bun_http_types::MimeType::Compact::from(
                // The bare tag, *without* `;charset=UTF-8` (charset promotion is
                // Compact::to_mime_type's job, applied when read).
                bun_http_types::MimeType::Table::from_mime_literal(
                    "application/x-www-form-urlencoded",
                ),
            )
            .to_mime_type(),
        ));
        let content_type = BlobContentType::from_mime(&store.mime_type);

        let blob = Blob::init_with_store(store);
        blob.content_type.set(content_type);
        blob.content_type_was_set.set(true);
        blob
    }

    fn from_dom_form_data(
        global_this: &JSGlobalObject,
        form_data: &DOMFormData,
    ) -> bun_sys::Result<Blob> {
        // "----WebKitFormBoundary" (22 bytes) + 32 lowercase-hex chars of a fresh UUID.
        const BOUNDARY_PREFIX: &[u8; 22] = b"----WebKitFormBoundary";
        let mut boundary_buf = [0u8; BOUNDARY_PREFIX.len() + 32];
        let boundary: &[u8] = {
            let random = global_this.bun_vm().rare_data().next_uuid().bytes;
            boundary_buf[..BOUNDARY_PREFIX.len()].copy_from_slice(BOUNDARY_PREFIX);
            bun_core::fmt::bytes_to_hex_lower(&random, &mut boundary_buf[BOUNDARY_PREFIX.len()..]);
            &boundary_buf
        };

        let entries = form_data.entry_list();
        let mut context = FormDataContext {
            joiner: bun_core::string_joiner::StringJoiner::default(),
            boundary,
            read_error: None,
        };
        // Size the node list up front: a file entry pushes at most 13 slices, a
        // string entry 8, plus 3 for the closing boundary.
        context.joiner.reserve(entries.len() * 13 + 3);
        entries.iter().for_each(|entry| context.on_entry(entry));
        if let Some(err) = context.read_error {
            // Drop the joiner (Drop runs StringJoiner::deinit) so every
            // heap-owned slice already pushed — escaped names, non-ASCII
            // conversions, NodeFS read_file result buffers — is freed.
            drop(context.joiner);
            return Err(err);
        }

        context.joiner.push_static(b"--");
        context.joiner.push_static(boundary);
        context.joiner.push_static(b"--\r\n");

        let store = Store::init(context.joiner.done().into_vec());
        let blob = Blob::init_with_store(store);
        const CONTENT_TYPE_PREFIX: &[u8] = b"multipart/form-data; boundary=";
        let mut ct = Vec::with_capacity(CONTENT_TYPE_PREFIX.len() + boundary.len());
        ct.extend_from_slice(CONTENT_TYPE_PREFIX);
        ct.extend_from_slice(boundary);
        blob.content_type.set(BlobContentType::owned(ct));
        blob.content_type_was_set.set(true);

        Ok(blob)
    }

    fn content_type(&self) -> &[u8] {
        self.content_type_slice()
    }

    fn is_detached(&self) -> bool {
        self.store.get().is_none()
    }
    fn write_format<F, W, const ENABLE_ANSI_COLORS: bool>(
        &self,
        formatter: &mut F,
        writer: &mut W,
    ) -> core::fmt::Result
    where
        F: jsc::ConsoleFormatter,
        W: core::fmt::Write,
    {
        if let Some(store) = self.store() {
            let content_type = self.content_type_slice();
            let offset = self.offset.get();
            match &store.data {
                store::Data::S3(s3) => {
                    S3File::write_format::<F, W, ENABLE_ANSI_COLORS>(
                        s3,
                        formatter,
                        writer,
                        content_type,
                        offset as u64,
                    )
                    .map_err(|_| core::fmt::Error)?;
                }
                store::Data::File(file) => {
                    bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>FileRef<r>")?;
                    match &file.pathlike {
                        PathOrFileDescriptor::Path(path) => {
                            bun_core::write_pretty!(
                                writer,
                                ENABLE_ANSI_COLORS,
                                " (<green>\"{s}\"<r>)<r>",
                                bstr::BStr::new(path.slice()),
                            )?;
                        }
                        PathOrFileDescriptor::Fd(fd) => {
                            #[cfg(windows)]
                            match fd.decode_windows() {
                                bun_sys::fd::DecodeWindows::Crt(crt_fd) => {
                                    bun_core::write_pretty!(
                                        writer,
                                        ENABLE_ANSI_COLORS,
                                        " (<r>fd<d>:<r> <yellow>{d}<r>)<r>",
                                        crt_fd,
                                    )?;
                                }
                                bun_sys::fd::DecodeWindows::Windows(handle) => {
                                    if cfg!(debug_assertions) {
                                        panic!("this shouldn't be reachable.");
                                    }
                                    // pretty_fmt! doesn't rewrite `{x}`,
                                    // so use the Rust hex spec inline.
                                    bun_core::write_pretty!(
                                        writer,
                                        ENABLE_ANSI_COLORS,
                                        " (<r>fd<d>:<r> <yellow>0x{:x}<r>)<r>",
                                        handle as usize,
                                    )?;
                                }
                            }
                            #[cfg(not(windows))]
                            bun_core::write_pretty!(
                                writer,
                                ENABLE_ANSI_COLORS,
                                " (<r>fd<d>:<r> <yellow>{d}<r>)<r>",
                                fd.native(),
                            )?;
                        }
                    }
                }
                store::Data::Bytes(_) => {
                    write_format_for_size::<W, ENABLE_ANSI_COLORS>(
                        self.interface.get(),
                        self.size.get() as usize,
                        writer,
                    )?;
                }
            }
        } else {
            // A blob with no store and size > 0 was genuinely detached (e.g. after
            // transferring its contents). An empty `new Blob([])` or `new File([])`
            // also has no store but is a valid zero-byte blob — render it like a
            // normal zero-sized blob instead of calling it "detached".
            if self.size.get() > 0 {
                if self.interface.get() == BlobInterface::File {
                    bun_core::write_pretty!(
                        writer,
                        ENABLE_ANSI_COLORS,
                        "<d>[<r>File<r> detached<d>]<r>"
                    )?;
                } else {
                    bun_core::write_pretty!(
                        writer,
                        ENABLE_ANSI_COLORS,
                        "<d>[<r>Blob<r> detached<d>]<r>"
                    )?;
                }
                return Ok(());
            }
            write_format_for_size::<W, ENABLE_ANSI_COLORS>(self.interface.get(), 0, writer)?;
        }

        let show_name = (self.interface.get() == BlobInterface::File
            && self.get_name_string().is_some())
            || (!self.name.get().is_empty()
                && self
                    .store()
                    .is_some_and(|store| matches!(store.data, store::Data::Bytes(_))));
        if !self.is_s3()
            && (!self.content_type_slice().is_empty()
                || self.offset.get() > 0
                || show_name
                || self.last_modified.get() != 0.0)
        {
            writer.write_str(" {\n")?;
            {
                let mut formatter = formatter.indented();

                if show_name {
                    formatter.write_indent(writer)?;
                    bun_core::write_pretty!(
                        writer,
                        ENABLE_ANSI_COLORS,
                        "name<d>:<r> <green>\"{f}\"<r>",
                        self.get_name_string().unwrap_or(&BunString::EMPTY),
                    )?;
                    if !self.content_type_slice().is_empty()
                        || self.offset.get() > 0
                        || self.last_modified.get() != 0.0
                    {
                        formatter.print_comma::<W, ENABLE_ANSI_COLORS>(writer)?;
                    }
                    writer.write_str("\n")?;
                }

                if !self.content_type_slice().is_empty() {
                    formatter.write_indent(writer)?;
                    bun_core::write_pretty!(
                        writer,
                        ENABLE_ANSI_COLORS,
                        "type<d>:<r> <green>\"{s}\"<r>",
                        bstr::BStr::new(self.content_type.get().given()),
                    )?;
                    if self.offset.get() > 0 || self.last_modified.get() != 0.0 {
                        formatter.print_comma::<W, ENABLE_ANSI_COLORS>(writer)?;
                    }
                    writer.write_str("\n")?;
                }

                if self.offset.get() > 0 {
                    formatter.write_indent(writer)?;
                    bun_core::write_pretty!(
                        writer,
                        ENABLE_ANSI_COLORS,
                        "offset<d>:<r> <yellow>{d}<r>\n",
                        self.offset.get(),
                    )?;
                    if self.last_modified.get() != 0.0 {
                        formatter.print_comma::<W, ENABLE_ANSI_COLORS>(writer)?;
                    }
                    writer.write_str("\n")?;
                }

                if self.last_modified.get() != 0.0 {
                    formatter.write_indent(writer)?;
                    bun_core::write_pretty!(
                        writer,
                        ENABLE_ANSI_COLORS,
                        "lastModified<d>:<r> <yellow>{d}<r>\n",
                        self.last_modified.get(),
                    )?;
                }
            }
            formatter.write_indent(writer)?;
            writer.write_str("}")?;
        }
        Ok(())
    }
    fn stream(
        &self,
        this_value: JsWrapper<'_, RefCountedBlob>,
        cx: &mut JsScope<'_>,
        chunk_size: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        self.get_stream_with_cache(
            &cx.js_thread(),
            this_value.to_js(),
            chunk_size.to_js(),
            js::stream_get_cached,
            js::stream_set_cached,
        )
    }

    fn text_stream(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let bytes = ReadableStream::from_blob_copy_ref(&cx, self, 0)?;
        ReadableStream::text_decode_from(cx.global(), bytes)
    }

    /// Shared body of `.stream()` for every class whose receiver wraps a
    /// `Blob` (`Blob` itself and `BuildArtifact`). `this_value` is that
    /// receiver, so its cached-stream slot accessors must come from the caller.
    fn get_stream_with_cache(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        this_value: JSValue,
        chunk_size: JSValue,
        get_cached: fn(JSValue) -> Option<JSValue>,
        set_cached: fn(JSValue, &JSGlobalObject, JSValue),
    ) -> JsResult<JSValue> {
        let global_this = cx.global();
        if let Some(cached) = get_cached(this_value) {
            return Ok(cached);
        }
        let mut recommended_chunk_size: SizeType = 0;
        if !chunk_size.is_undefined_or_null() {
            if !chunk_size.is_number() {
                return Err(
                    global_this.throw_invalid_arguments(format_args!("chunkSize must be a number"))
                );
            }
            // `(x << 12) >> 12` on i64 truncates to a sign-extended i52
            // (arithmetic right-shift sign-extends bit 51), so negatives clamp to 0
            // via `.max(0)` instead of becoming the 52-bit zero-extended mask.
            let v = (chunk_size.to_int64() << 12) >> 12;
            recommended_chunk_size = v.max(0) as SizeType;
        }
        let stream = ReadableStream::from_blob_copy_ref(cx, self, recommended_chunk_size)?;

        if let Some(store) = self.store.get() {
            if let store::Data::File(f) = &store.data {
                // A slice of a regular file is read at its own place, also a second time.
                let is_slice_of_regular_file = |fd: bun_sys::Fd| {
                    self.is_file_slice.get()
                        && bun_sys::fstat(fd)
                            .is_ok_and(|stat| bun_sys::is_regular_file(stat.st_mode as _))
                };
                if let PathOrFileDescriptor::Fd(fd) = f.pathlike
                    && !is_slice_of_regular_file(fd)
                {
                    // in the case we have a file descriptor store, we want to de-duplicate
                    // readable streams. in every other case we want `.stream()` to be its
                    // own stream.
                    set_cached(this_value, global_this, stream);
                }
            }
        }

        Ok(stream)
    }
    fn text(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let _store = self.store.get().clone(); // hold a ref across the call
        let cx = cx.js_thread();
        JSPromise::wrap(cx.global(), |_| self.to_string(&cx, Lifetime::Clone))
    }

    fn json(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let _store = self.store.get().clone();
        let cx = cx.js_thread();
        JSPromise::wrap(cx.global(), |_| self.to_json(&cx))
    }

    fn array_buffer(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let _store = self.store.get().clone();
        let cx = cx.js_thread();
        JSPromise::wrap(cx.global(), |_| self.to_array_buffer(&cx, Lifetime::Clone))
    }

    fn bytes(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let _store = self.store.get().clone();
        let cx = cx.js_thread();
        JSPromise::wrap(cx.global(), |_| self.to_uint8_array(&cx, Lifetime::Clone))
    }

    fn form_data(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let _store = self.store.get().clone();
        let cx = cx.js_thread();
        JSPromise::wrap(cx.global(), |_| self.to_form_data(&cx))
    }

    fn get_exists_sync(&self) -> JSValue {
        // A failed stat is not an answer to keep: the file may exist by now.
        if let Some(store::Data::File(file)) = self.store().map(|store| &store.data)
            && file.seekable().is_none()
        {
            resolve_file_stat(file);
        }

        // If there's no store that means it's empty and we just return true
        let Some(store) = self.store.get() else {
            return JSValue::TRUE;
        };

        if matches!(store.data, store::Data::Bytes(_)) {
            // Bytes will never error
            return JSValue::TRUE;
        }

        // We say regular files and pipes exist.
        let store::Data::File(file) = &store.data else {
            return JSValue::FALSE;
        };
        let mode = file.mode();
        JSValue::from(bun_sys::S::ISREG(mode) || bun_sys::S::ISFIFO(mode))
    }
    fn write(
        &self,
        cx: &mut JsScope<'_>,
        data: JsLocal<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global_this = cx.global();
        let data = data.to_js();

        validate_writable_blob(global_this, self)?;

        if data.is_undefined_or_null() {
            return Err(global_this.throw_invalid_arguments(format_args!(
                "blob.write(pathOrFdOrBlob, data) expects data to write: a string, ArrayBuffer, TypedArray, Blob, Response or Request"
            )));
        }
        let mut mkdirp_if_not_exists: Option<bool> = None;
        let options = (!options.is_undefined()).then(|| options.to_js());
        if let Some(options_object) = options {
            if options_object.is_object() {
                if let Some(create_directory) =
                    options_object.get_truthy(global_this, "createPath")?
                {
                    let Some(create_directory) = create_directory.get_boolean() else {
                        return Err(global_this.throw_invalid_argument_type(
                            "write",
                            "options.createPath",
                            "boolean",
                        ));
                    };
                    mkdirp_if_not_exists = Some(create_directory);
                }
                if let Some(content_type) = options_object.get_truthy(global_this, "type")? {
                    // override the content type
                    set_content_type_from_js(global_this, self, content_type)?;
                }
            } else if !options_object.is_null() {
                return Err(global_this.throw_invalid_argument_type("write", "options", "object"));
            }
        }
        // A borrowed view with NO ref bumps; `write_file_internal` then `dupe()`s
        // its own owned `destination_blob` from it.
        let mut blob_internal = PathOrBlob::Blob(Box::new(self.dupe()));
        let written = write_file_internal(
            &cx,
            &mut blob_internal,
            data,
            WriteFileOptions {
                mkdirp_if_not_exists,
                extra_options: options,
                mode: None,
            },
        );
        forget_size_of_file(self);
        written
    }

    fn unlink(&self, cx: &mut JsScope<'_>, options: JsLocal<'_>) -> JsResult<JSValue> {
        let cx = cx.js_thread();

        let store = validate_writable_blob(cx.global(), self)?.clone();
        match &store.data {
            store::Data::S3(s3) => s3.unlink(store.clone(), &cx, Some(options.to_js())),
            store::Data::File(file) => file.unlink(&cx),
            store::Data::Bytes(_) => unreachable!(), // validate_writable_blob should have caught this
        }
    }

    // This mostly means 'can it be read?'
    fn exists(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        if self.is_s3() {
            return crate::webcore::s3_file::S3BlobStatTask::exists(&cx.js_thread(), self);
        }
        Ok(JSPromise::resolved_promise_value(
            cx.global(),
            self.get_exists_sync(),
        ))
    }
    fn pipe_readable_stream_to_blob(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        readable_stream: ReadableStream,
        options: &WriteFileOptions,
    ) -> JsResult<JSValue> {
        let extra_options = options.extra_options;
        let Some(store) = self.store.get().clone() else {
            return Ok(JSPromise::rejected_promise(
                cx.global(),
                cx.global()
                    .create_error_instance(format_args!("Blob is detached")),
            )
            .to_js());
        };

        if let store::Data::S3(s3) = &store.data {
            let aws_options = match s3.get_credentials_with_options(extra_options, cx.global()) {
                Ok(o) => o,
                Err(err) => {
                    return Ok(JSPromise::rejected_promise_with_caught_exception(
                        cx.global(),
                        err,
                    )?
                    .to_js());
                }
            };

            let path = s3.path();
            readable_stream.extend_to_end_of_file();

            // When no JS overrides were supplied, hand the store's *base*
            // credentials to the upload.
            return Ok(crate::webcore::__s3_client::upload_stream(
                if extra_options.is_some() {
                    aws_options.credentials.dupe()
                } else {
                    s3.get_credentials().clone()
                },
                path,
                readable_stream,
                cx,
                aws_options.options,
                aws_options.acl,
                aws_options.storage_class,
                self.content_type_or_mime_type(),
                // SAFETY: option-wrapped raw `*const [u8]` borrowed back; the
                // backing storage is owned by `aws_options` which outlives this call.
                aws_options.content_disposition.as_deref(),
                aws_options.content_encoding.as_deref(),
                None,
                aws_options.request_payer,
                None,
            ));
        }

        let store::Data::File(file) = &store.data else {
            return Ok(JSPromise::rejected_promise(
                cx.global(),
                cx.global()
                    .create_error_instance(format_args!("Blob is read-only")),
            )
            .to_js());
        };

        if let Some(err) = readable_stream.error_if_failed(cx.global()) {
            return Ok(JSPromise::rejected_promise(cx.global(), err).to_js());
        }

        let is_path = matches!(file.pathlike, PathOrFileDescriptor::Path(_));
        let reads_the_destination = readable_stream
            .stat_file()
            .is_some_and(|source| is_same_regular_file(&source, stat_file(file)));
        if (reads_the_destination || (is_path && readable_stream.waits_for_handler_only()))
            && has_content_to_lose(&file.pathlike)
        {
            if let Some(promise) = write_whole_stream(self, cx, readable_stream, options)? {
                return Ok(promise);
            }
            if reads_the_destination && is_path {
                return Ok(cx
                    .global()
                    .err(
                        jsc::ErrorCode::INVALID_STATE_TypeError,
                        format_args!(
                            "Invalid state: ReadableStream has had a reader, and writing it to the file that it reads would empty the file. Read the file first, for example with `await file.bytes()`"
                        ),
                    )
                    .reject());
            }
        }

        let file = &file.pathlike;
        let options = streams::FileSinkOptions {
            truncate: matches!(file, PathOrFileDescriptor::Path(_)),
            mkdirp: options.mkdirp_if_not_exists.unwrap_or(true),
            mode: options.mode.unwrap_or(WRITE_PERMISSIONS),
            ..Default::default()
        };
        let file_sink = match start_file_sink(cx, file, options) {
            Ok(sink) => sink,
            Err(err) => {
                return Ok(
                    JSPromise::rejected_promise(cx.global(), err.to_js(cx.global())).to_js(),
                );
            }
        };

        // Not before the destination is open: the stream is still the program's if it can't be.
        readable_stream.extend_to_end_of_file();
        // `pipe_stream` takes its own refs; init's +1 drops with `file_sink` on return.
        let mut readable_stream = readable_stream;
        match file_sink.pipe_stream(&mut readable_stream, cx.global()) {
            Ok(promise) => Ok(promise),
            Err(err) => {
                Ok(JSPromise::rejected_promise_with_caught_exception(cx.global(), err)?.to_js())
            }
        }
    }

    fn writer(&self, cx: &mut JsScope<'_>, options: JsLocal<'_>) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global_this = cx.global();
        let options = options.to_js();

        if !options.is_undefined_or_null() && !options.is_object() {
            return Err(global_this
                .throw_invalid_arguments(format_args!("options must be an object or undefined")));
        }

        let store = validate_writable_blob(global_this, self)?.clone();
        forget_size_of_file(self);
        if self.is_s3() {
            // Borrow `s3` through the
            // cloned `store: RefPtr<Store>` (independent of `self`) so the
            // content-type writes below don't conflict.
            let s3 = store.data.as_s3();
            let path = s3.path();

            if options.is_object() {
                if let Some(content_type) = options.get_truthy(global_this, "type")? {
                    // override the content type
                    set_content_type_from_js(global_this, self, content_type)?;
                }

                let content_disposition_str: Option<Utf8Bytes> =
                    match options.get_truthy(global_this, "contentDisposition")? {
                        Some(v) if !v.is_string() => {
                            return Err(global_this.throw_invalid_argument_type(
                                "write",
                                "options.contentDisposition",
                                "string",
                            ));
                        }
                        Some(v) => Some(v.to_utf8(global_this)?),
                        None => None,
                    };
                let content_encoding_str: Option<Utf8Bytes> =
                    match options.get_truthy(global_this, "contentEncoding")? {
                        Some(v) if !v.is_string() => {
                            return Err(global_this.throw_invalid_argument_type(
                                "write",
                                "options.contentEncoding",
                                "string",
                            ));
                        }
                        Some(v) => Some(v.to_utf8(global_this)?),
                        None => None,
                    };

                let credentials_with_options =
                    s3.get_credentials_with_options(Some(options), global_this)?;
                // `defer credentialsWithOptions.deinit()` → Drop handles slices.
                return crate::webcore::s3::client::writable_stream(
                    credentials_with_options.credentials.dupe(),
                    path,
                    &cx,
                    credentials_with_options.options,
                    self.content_type_or_mime_type(),
                    content_disposition_str.as_ref().map(|s| s.slice()),
                    content_encoding_str.as_ref().map(|s| s.slice()),
                    credentials_with_options.storage_class,
                    credentials_with_options.request_payer,
                );
            }

            return crate::webcore::s3::client::writable_stream(
                s3.get_credentials().clone(),
                path,
                &cx,
                Default::default(),
                self.content_type_or_mime_type(),
                None,
                None,
                None,
                s3.request_payer,
            );
        }

        if options.is_object()
            && let streams::Start::Err(err) =
                crate::generated_bindgen::sink::FileSinkStartOptions::from_js(
                    global_this,
                    options,
                    |options| Ok(streams::Start::file_sink(&options.path, options.fd)),
                )?
        {
            return Err(global_this.throw_value(err.to_js(global_this)));
        }
        match start_file_sink(&cx, &store.data.as_file().pathlike, Default::default()) {
            Ok(sink) => Ok(sink.to_js(global_this)),
            Err(err) => Err(global_this.throw_value(err.to_js(global_this))),
        }
    }
    fn get_slice_from(
        &self,
        global_this: &JSGlobalObject,
        relative_start: i64,
        relative_end: i64,
        content_type: BlobContentType,
    ) -> JSValue {
        let offset = self
            .offset
            .get()
            .saturating_add(SizeType::try_from(relative_start).expect("int cast"));
        let len: SizeType = relative_end
            .saturating_sub(relative_start)
            .max(0)
            .unsigned_abs();

        // This copies over the charset field
        // which is okay because this will only be a <= slice
        let blob = self.dupe();
        blob.ends_like_stream.set(false);
        blob.asked_size.set(MAX_SIZE);
        blob.offset.set(offset);
        blob.size.set(len);

        let content_type_was_allocated = content_type.is_owned() && !content_type.is_empty();
        // infer the content type if it was not specified
        if content_type.is_empty()
            && !self.content_type.get().is_owned()
            && !self.content_type.get().is_empty()
        {
            blob.content_type.set(self.content_type.get().clone());
        } else {
            blob.content_type.set(content_type);
        }
        blob.content_type_was_set
            .set(self.content_type_was_set.get() || content_type_was_allocated);

        blob.into_js(global_this)
    }

    /// https://w3c.github.io/FileAPI/#slice-method-algo
    fn slice(
        &self,
        cx: &mut JsScope<'_>,
        start: JsLocal<'_>,
        end: JsLocal<'_>,
        content_type: JsLocal<'_>,
    ) -> JsResult<JSValue> {
        let global_this = cx.global();

        for (name, index) in [("start", start.to_js()), ("end", end.to_js())] {
            if index.is_big_int() || index.is_symbol() {
                let kind = if index.is_symbol() {
                    "Symbol"
                } else {
                    "BigInt"
                };
                return Err(global_this
                    .err(
                        jsc::ErrorCode::INVALID_ARG_TYPE,
                        format_args!("{name} is a {kind} and cannot be converted to a number."),
                    )
                    .throw());
            }
        }

        // A file that was empty when its size was asked for may have bytes by now, and those in /proc always say 0.
        let is_empty =
            self.size.get() == 0 && (self.is_file_slice.get() || size_on_disk(self).is_none());
        let known_size = match self.size.get() {
            0 => MAX_SIZE,
            size => size,
        };

        // A string in place of `start` or `end` is the content type, unless the Blob is empty.
        let (start, end, content_type) = match (start.to_js(), end.to_js(), content_type.to_js()) {
            args if is_empty => args,
            (start, _, _) if start.is_string() => (JSValue::UNDEFINED, JSValue::UNDEFINED, start),
            (start, end, _) if end.is_string() => (start, JSValue::UNDEFINED, end),
            args => args,
        };

        let blob_content_type = match content_type.is_undefined() {
            true => BlobContentType::default(),
            false => content_type_from_js(global_this, content_type)?,
        };

        if is_empty {
            let empty = Blob::default();
            empty
                .content_type_was_set
                .set(!blob_content_type.is_empty());
            empty.content_type.set(blob_content_type);
            return Ok(empty.into_js(global_this));
        }

        // `slice_offset` rounds -0.5 to 0.
        let is_negative = |index: JSValue| index.get_number().is_some_and(|it| it < -0.5);
        let size = match is_negative(start) || is_negative(end) {
            true => size_on_disk(self),
            false => None,
        };
        let size_i64 = i64::try_from(size.unwrap_or(known_size)).unwrap_or(i64::MAX);
        let relative_start = slice_offset(start, size_i64).unwrap_or(0);
        let mut relative_end = slice_offset(end, size_i64).unwrap_or(size_i64);

        // More from the end than there is: that's the whole file, which can grow.
        if relative_start == 0 && !end.is_number() && known_size == MAX_SIZE {
            relative_end = i64::try_from(known_size).unwrap_or(i64::MAX);
            // Its size is the one that `start` was counted from, also if somebody has asked about the file before.
            if size.is_some()
                && let Some(store::Data::File(file)) = self.store().map(|store| &store.data)
            {
                resolve_file_stat(file);
            }
        }

        let blob =
            self.get_slice_from(global_this, relative_start, relative_end, blob_content_type);
        if (relative_start > 0 || end.is_number())
            && let Some(slice) = blob.as_class_ref::<Blob>()
            && slice.needs_to_read_file()
        {
            // Without a start and an end that matters it is the whole file.
            (slice.is_file_slice).set(slice.offset.get() > 0 || slice.size.get() != MAX_SIZE);
        } else if let Some(slice) = blob.as_class_ref::<Blob>() {
            // It ends where this one does.
            (slice.ends_like_stream).set(self.ends_like_stream.get());
            slice.asked_size.set(self.asked_size.get());
        }
        Ok(blob)
    }

    fn get_mime_type_or_content_type(&self) -> Option<MimeType> {
        if self.content_type_was_set.get() {
            return Some(MimeType::init(self.content_type_slice()));
        }
        self.store().map(|s| s.mime_type.clone())
    }

    fn get_type(&self, cx: &mut JsScope<'_>) -> JSValue {
        let global_this = cx.global();
        let ct = self.content_type.get().given();
        if !ct.is_empty() {
            return EncodedSlice::latin1(ct).to_js(global_this);
        }
        if let Some(store) = self.store.get() {
            return EncodedSlice::latin1(&store.mime_type.value).to_js(global_this);
        }
        JSValue::js_empty_string(global_this)
    }

    fn get_name_string(&self) -> Option<&BunString> {
        if self.name.get().tag() != bun_core::Tag::Dead {
            return Some(self.name.get());
        }
        if let Some(path) = self.store_path() {
            self.name.set(BunString::clone_utf8(path));
            return Some(self.name.get());
        }
        None
    }

    // TODO: Move this to a separate `File` object or BunFile
    fn get_name(
        &self,
        _: JsWrapper<'_, RefCountedBlob>,
        cx: &mut JsScope<'_>,
    ) -> JsResult<JSValue> {
        let may_be_empty = self.interface.get() == BlobInterface::File
            || !bun_core::node_module_flags::pretends_to_be_node();
        let name = (self.get_name_string()).filter(|it| may_be_empty || !it.is_empty());
        Ok(match name {
            Some(name) => name.to_js(cx.global())?,
            None => JSValue::UNDEFINED,
        })
    }

    fn set_name(
        &self,
        this_value: JsWrapper<'_, RefCountedBlob>,
        cx: &mut JsScope<'_>,
        value: JsLocal<'_>,
    ) -> JsResult<()> {
        let (global_this, js_this, value) = (cx.global(), this_value.to_js(), value.to_js());
        // by default we don't have a name so lets allow it to be set undefined
        if value.is_undefined_or_null() {
            // `DEAD` is computed again. `EMPTY` stays, also in a copy.
            let stays = bun_core::node_module_flags::pretends_to_be_node();
            self.name.set(if stays {
                BunString::EMPTY
            } else {
                BunString::DEAD
            });
            js::name_set_cached(js_this, global_this, value);
            return Ok(());
        }
        if value.is_string() {
            self.name.set(BunString::from_js(value, global_this)?);
            js::name_set_cached(js_this, global_this, value);
        }
        Ok(())
    }

    fn get_loader(&self, jsc_vm: &VirtualMachine) -> Option<bun_ast::Loader> {
        use bun_resolver::fs::PathResolverExt as _;
        if let Some(filename) = self.get_file_name() {
            let current_path = bun_resolver::fs::Path::init(&filename);
            return Some(
                current_path
                    .loader(&jsc_vm.transpiler.get().options.loaders)
                    .unwrap_or(bun_ast::Loader::Tsx),
            );
        } else if let Some(mime_type) = self.get_mime_type_or_content_type() {
            return Some(bun_ast::Loader::from_mime_type(mime_type));
        } else {
            // Be maximally permissive.
            return Some(bun_ast::Loader::Tsx);
        }
    }

    // TODO: Move this to a separate `File` object or BunFile
    fn get_last_modified(&self) -> f64 {
        if let Some(store) = self.store.get() {
            if let store::Data::File(file) = &store.data {
                // last_modified can be already set during read.
                if file.last_modified() == jsc::INIT_TIMESTAMP {
                    resolve_file_stat(file);
                }
                return file.last_modified() as f64;
            }
        }

        if self.interface.get() == BlobInterface::File {
            return self.last_modified.get();
        }

        jsc::INIT_TIMESTAMP as f64
    }

    fn get_size_for_bindings(&self) -> u64 {
        let has_size = self.size.get() != MAX_SIZE;
        if !has_size {
            self.resolve_size();
        }

        // If the file doesn't exist or is not seekable
        // signal that the size is unknown.
        if let Some(store) = self.store.get() {
            if let store::Data::File(file) = &store.data {
                // A slice has its size without a stat, and `clone()` learns the mode without filling `seekable`.
                let mode_seen_by_clone = file.mode_seen_by_clone().filter(|_| has_size);
                let seekable = file.seekable();
                if !seekable
                    .or_else(|| mode_seen_by_clone.map(bun_sys::S::ISREG))
                    .unwrap_or(false)
                {
                    // Printing is not to leave the 0 of a failed stat behind: the body would read as empty.
                    if !has_size && seekable.is_none() {
                        self.size.set(MAX_SIZE);
                    }
                    return u64::MAX;
                }
            }
        }

        if self.size.get() == MAX_SIZE {
            return u64::MAX;
        }

        self.size.get()
    }
    fn stat(&self, cx: &mut JsScope<'_>) -> JsResult<JSValue> {
        let cx = cx.js_thread();
        let global_this = cx.global();
        // TODO: make this async for files
        check_file_permission(global_this, Scope::FileSystemRead, self)?;
        let Some(store) = self.store() else {
            return Ok(JSValue::UNDEFINED);
        };
        match &store.data {
            store::Data::File(file) => match &file.pathlike {
                PathOrFileDescriptor::Path(path_like) => {
                    let vm = global_this.bun_vm();
                    Ok(crate::node::fs::async_::Stat::schedule(
                        &cx,
                        crate::node::fs::args::Stat::owned_copy_of(path_like),
                        vm,
                        None,
                    ))
                }
                PathOrFileDescriptor::Fd(fd) => {
                    let vm = global_this.bun_vm();
                    Ok(crate::node::fs::async_::Fstat::schedule(
                        &cx,
                        crate::node::fs::args::Fstat::for_fd(*fd),
                        vm,
                        None,
                    ))
                }
            },
            store::Data::S3(_) => crate::webcore::s3_file::S3BlobStatTask::stat(&cx, self),
            store::Data::Bytes(bytes) => {
                let name = &bytes.stored_name;
                if !bun_standalone_graph::Graph::get_ref().is_some_and(|graph| {
                    graph.compiled_program.is_some() && graph.contains_file(name)
                }) {
                    return Ok(JSValue::UNDEFINED);
                }
                let vm = global_this.bun_vm();
                Ok(crate::node::fs::async_::Stat::schedule(
                    &cx,
                    crate::node::fs::args::Stat::owned(name.to_vec()),
                    vm,
                    None,
                ))
            }
        }
    }

    fn get_size(&self) -> f64 {
        match knows_size(self) {
            true => self.size.get() as i64 as f64,
            false => ask_for_size(self),
        }
    }

    fn resolve_size(&self) {
        let Some(store) = self.store.get() else {
            self.size.set(0);
            return;
        };
        match &store.data {
            store::Data::Bytes(_) => {
                let offset = self.offset.get();
                let store_size = store.size();
                if store_size != MAX_SIZE {
                    self.offset.set(store_size.min(offset));
                    let available = store_size - self.offset.get();
                    self.size.set(window_size(self.size.get(), available));
                }
            }
            // What was asked for. The file may have changed since somebody looked at it.
            store::Data::File(_) if self.is_file_slice.get() && self.size.get() != MAX_SIZE => {}
            store::Data::File(file) => {
                if file.seekable().is_none() {
                    resolve_file_stat(file);
                }

                let (seekable, store_size) = (file.seekable(), file.max_size());
                if seekable.is_some() && store_size != MAX_SIZE {
                    let offset = self.offset.get();
                    self.offset.set(store_size.min(offset));
                    let available = store_size - self.offset.get();
                    self.size.set(window_size(self.size.get(), available));
                    return;
                }

                // For non-seekable files (pipes, FIFOs), the size is genuinely
                // unknown — leave it as max_size so that stream readers don't
                // treat it as an empty file.
                if seekable == Some(false) {
                    return;
                }
                self.size.set(0);
            }
            store::Data::S3(_) => self.size.set(0),
        }
    }

    /// For the stream of a body, which ends there: also a slice ends where the file does now.
    fn resolve_size_for_stream(&self) {
        if self.size.get() == MAX_SIZE {
            update_file_stat(self);
        }
        self.resolve_size();
        if self.is_file_slice.get()
            && let Some(size @ 1..) = size_on_disk(self)
        {
            if is_slice_of_its_own(self) {
                // It keeps its own end, for what copies the stream.
                self.asked_size.set(size.min(self.asked_size.get()));
            } else {
                self.size.set(size);
            }
        }
    }

    /// Non-mutating variant of [`resolve_size`]: returns the `(offset, size)` that
    /// `resolve_size` would assign without touching `self`. For callers
    /// (e.g. `ByteBlobLoader::setup`) that need the resolved size of a `Blob`
    /// they don't own mutably — `Blob` is not `Clone`.
    fn resolved_size(&self) -> (SizeType, SizeType) {
        let Some(store) = self.store.get() else {
            return (self.offset.get(), 0);
        };
        match &store.data {
            store::Data::Bytes(_) => {
                let offset = self.offset.get();
                let store_size = store.size();
                if store_size != MAX_SIZE {
                    let offset = store_size.min(offset);
                    let available = store_size - offset;
                    return (offset, window_size(self.size.get(), available));
                }
                (self.offset.get(), self.size.get())
            }
            store::Data::File(file) => {
                if file.seekable().is_none() {
                    resolve_file_stat(file);
                }
                let (seekable, store_size) = (file.seekable(), file.max_size());
                if seekable.is_some() && store_size != MAX_SIZE {
                    let offset = store_size.min(self.offset.get());
                    let available = store_size - offset;
                    return (offset, window_size(self.size.get(), available));
                }
                if seekable == Some(false) {
                    return (self.offset.get(), self.size.get());
                }
                (self.offset.get(), 0)
            }
            store::Data::S3(_) => (self.offset.get(), 0),
        }
    }
    fn constructor(
        cx: &mut JsScope<'_>,
        parts: JsLocal<'_>,
        options: JsLocal<'_>,
    ) -> JsResult<RefPtr<RefCountedBlob>> {
        let global_this = cx.global();
        let parts = parts.to_js();
        let options = options.to_js();
        let blob = blob_from_parts(global_this, parts, options)?;
        blob.calculate_estimated_byte_size();
        Ok(Blob::new(blob))
    }

    fn init_with_all_ascii(bytes: Vec<u8>, is_all_ascii: bool) -> Blob {
        // avoid allocating a Blob.Store if the buffer is actually empty
        let mut store: Option<RefPtr<Store>> = None;
        let len = bytes.len();
        if len > 0 {
            let s = Store::init(bytes);
            s.is_all_ascii.set(is_all_ascii);
            store = Some(s);
        }
        let blob = Blob::default();
        blob.size.set(len as SizeType);
        blob.store.set(store);
        blob.charset
            .set(strings::AsciiStatus::from_bool(Some(is_all_ascii)));
        blob
    }

    fn create_with_bytes_and_allocator(bytes: Vec<u8>, was_string: bool) -> Blob {
        let len = bytes.len();
        let blob = Blob::default();
        blob.size.set(len as SizeType);
        blob.store.set(if len > 0 {
            Some(Store::init(bytes))
        } else {
            None
        });
        if was_string {
            blob.content_type
                .set(BlobContentType::from_mime(&bun_http_types::MimeType::TEXT));
        }
        blob
    }

    fn try_create(bytes_: &[u8], was_string: bool) -> Result<Blob, bun_alloc::AllocError> {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            if memfd::should_use(bytes_) {
                if let Ok(result) = memfd::create(bytes_) {
                    let store = RefPtr::new(Store::new(
                        store::Data::Bytes(result),
                        bun_http_types::MimeType::NONE,
                    ));
                    let blob = Blob::init_with_store(store);
                    if was_string && blob.content_type_slice().is_empty() {
                        blob.content_type
                            .set(BlobContentType::from_mime(&bun_http_types::MimeType::TEXT));
                    }
                    return Ok(blob);
                }
            }
        }

        let mut bytes = Vec::new();
        bytes
            .try_reserve_exact(bytes_.len())
            .map_err(|_| bun_alloc::AllocError)?;
        bytes.extend_from_slice(bytes_);
        Ok(Self::create_with_bytes_and_allocator(bytes, was_string))
    }

    fn create(bytes_: &[u8], was_string: bool) -> Blob {
        bun_core::handle_oom(Self::try_create(bytes_, was_string))
    }
    fn in_memory_view(&self) -> Option<&[u8]> {
        if self.needs_to_read_file() || self.is_s3() {
            return None;
        }
        Some(self.shared_view())
    }

    fn set_is_ascii_flag(&self, is_all_ascii: bool) {
        self.charset
            .set(strings::AsciiStatus::from_bool(Some(is_all_ascii)));
        // if this Blob represents the entire binary data
        // we can update the store's is_all_ascii flag
        if self.offset.get() == 0 {
            if let Some(store) = self.store() {
                if let store::Data::Bytes(bytes) = &store.data
                    && self.size.get() >= bytes.len()
                {
                    store.is_all_ascii.set(is_all_ascii);
                }
            }
        }
    }

    fn to_string(&self, cx: &bun_jsc::JsThread<'_>, lifetime: Lifetime) -> JsResult<JSValue> {
        if self.needs_to_read_file() {
            return Ok(self.do_read_file::<ToStringWithBytesFn>(cx));
        }
        if self.is_s3() {
            return self.do_read_from_s3::<ToStringWithBytesFn>(cx);
        }

        let view_ptr: *const [u8] = self.shared_view();
        if view_ptr.len() == 0 {
            return Ok(JSValue::js_empty_string(cx.global()));
        }
        let global = cx.global();
        // SAFETY: `self` owns a ref on the store during `decode_text`. The `Ascii` arm, which still uses the bytes
        // afterwards, first clones or moves that ref.
        match decode_text::<true>(self, global, unsafe { &*view_ptr })? {
            Text::Decoded(value) => Ok(value),
            Text::Latin1(external) => {
                if lifetime == Lifetime::Transfer {
                    self.detach();
                }
                bun_string_jsc::owned_latin1_into_js(global, external)
            }
            Text::Utf16(external) => {
                if lifetime == Lifetime::Transfer {
                    self.detach();
                }
                bun_string_jsc::owned_utf16_into_js(global, external)
            }
            Text::Ascii(buf) => {
                let store = match lifetime {
                    Lifetime::Clone => self.store().cloned(),
                    Lifetime::Transfer => self.take_store(),
                };
                let store = store.expect("infallible: store present");
                // SAFETY: `buf` is a subslice of `view_ptr`, which points into the bytes that `store` owns.
                // They are moved or written only at refcount one.
                unsafe { EncodedSlice::latin1(buf).external(global, store) }
            }
        }
    }

    fn to_json(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        if self.needs_to_read_file() {
            return Ok(self.do_read_file::<ToJsonWithBytesFn>(cx));
        }
        if self.is_s3() {
            return self.do_read_from_s3::<ToJsonWithBytesFn>(cx);
        }
        self.to_json_with_bytes(cx.global(), self.shared_view())
    }

    fn to_json_with_bytes(&self, global: &JSGlobalObject, raw_bytes: &[u8]) -> JsResult<JSValue> {
        let (bom, buf) = strings::BOM::detect_and_split(raw_bytes);
        if buf.is_empty() {
            return Err(global.throw_value(
                global.create_syntax_error_instance(format_args!("Unexpected end of JSON input")),
            ));
        }

        if bom == Some(strings::BOM::Utf16Le) {
            return BunString::clone_utf16_bytes(buf).to_js_by_parse_json(global);
        }
        if could_be_all_ascii(self) == Some(true) {
            return EncodedSlice::latin1(buf).to_json_object(global);
        }
        EncodedSlice::utf8(buf).to_json_object(global)
    }

    fn to_form_data_with_bytes(&self, global: &JSGlobalObject, buf: &[u8]) -> JSValue {
        let Some(encoding) = self.get_form_data_encoding() else {
            return global.create_error_instance(format_args!("Invalid encoding"));
        };

        // `crate::webcore::form_data::Encoding` re-exports
        // `bun_core::form_data::Encoding` — same type, no re-tagging needed.
        crate::webcore::form_data::FormData::to_js(global, buf, &encoding)
            .unwrap_or_else(|err| global.take_error(err))
    }

    fn to_array_buffer_view_with_bytes<const TYPED_ARRAY_VIEW: jsc::JSType>(
        &self,
        global: &JSGlobalObject,
        buf: &[u8],
    ) -> JsResult<JSValue> {
        #[cfg(any(target_os = "linux", target_os = "android"))]
        {
            // If we can use a copy-on-write clone of the buffer, do so.
            if let Some(store) = self.store.get() {
                if let store::Data::Bytes(bytes) = &store.data {
                    let store_bytes = bytes.slice();
                    if bun::is_slice_in_buffer(buf, store_bytes) {
                        if let Some(memfd) = bytes.memfd() {
                            let byte_offset = buf.as_ptr().addr() - store_bytes.as_ptr().addr();
                            let result = jsc::ArrayBuffer::to_array_buffer_from_shared_memfd(
                                memfd.native() as i64,
                                global,
                                byte_offset,
                                buf.len(),
                                store_bytes.len(),
                                TYPED_ARRAY_VIEW,
                            );
                            let result = result?;
                            debug!(
                                "toArrayBuffer COW clone({}, {}) = {}",
                                byte_offset,
                                buf.len(),
                                (result != JSValue::ZERO) as u8
                            );
                            if result != JSValue::ZERO {
                                return Ok(result);
                            }
                        }
                    }
                }
            }
        }
        jsc::ArrayBuffer::create::<TYPED_ARRAY_VIEW>(global, buf)
    }

    fn to_array_buffer(&self, cx: &bun_jsc::JsThread<'_>, lifetime: Lifetime) -> JsResult<JSValue> {
        debug!("toArrayBuffer");
        self.to_array_buffer_view::<{ jsc::JSType::ArrayBuffer }>(cx, lifetime)
    }

    fn to_uint8_array(&self, cx: &bun_jsc::JsThread<'_>, lifetime: Lifetime) -> JsResult<JSValue> {
        debug!("toUin8Array");
        self.to_array_buffer_view::<{ jsc::JSType::Uint8Array }>(cx, lifetime)
    }

    fn to_array_buffer_view<const TYPED_ARRAY_VIEW: jsc::JSType>(
        &self,
        cx: &bun_jsc::JsThread<'_>,
        lifetime: Lifetime,
    ) -> JsResult<JSValue> {
        if self.needs_to_read_file() {
            return Ok(self.do_read_file::<ToArrayBufferViewWithBytesFn<TYPED_ARRAY_VIEW>>(cx));
        }
        if self.is_s3() {
            return self.do_read_from_s3::<ToArrayBufferViewWithBytesFn<TYPED_ARRAY_VIEW>>(cx);
        }

        let view_ptr: *const [u8] = self.shared_view();
        if view_ptr.len() == 0 {
            return jsc::ArrayBuffer::create::<TYPED_ARRAY_VIEW>(cx.global(), b"");
        }
        let global = cx.global();
        if is_over_allocation_limit::<TYPED_ARRAY_VIEW>(view_ptr.len()) {
            self.detach();
            return Err(global.throw_out_of_memory());
        }
        // SAFETY: `view_ptr` points into the store, and `self` owns a ref on it for as long as an arm reads `buf`.
        let buf = unsafe { &*view_ptr };
        match lifetime {
            Lifetime::Clone => {
                self.to_array_buffer_view_with_bytes::<TYPED_ARRAY_VIEW>(global, buf)
            }
            Lifetime::Transfer => {
                // Move the existing +1 out. Cloning then `transfer()` would leak a ref.
                let mut store = self.take_store().expect("transfer with null store");
                let start = match Store::get_mut(&mut store) {
                    Some(store::Data::Bytes(bytes)) => bytes.as_mut_ptr(),
                    _ => None,
                };
                let Some(start) = start else {
                    self.store.set(Some(store));
                    let copied =
                        self.to_array_buffer_view_with_bytes::<TYPED_ARRAY_VIEW>(global, buf);
                    self.detach();
                    return copied;
                };
                let start = start.with_addr(view_ptr.addr());
                let view_ptr = core::ptr::slice_from_raw_parts_mut(start, view_ptr.len());
                // SAFETY: `buf` is not used again and nothing else borrows the bytes. After `take()` the
                // store ref is moved out of `self`, so JSC becomes the sole owner via the deallocator.
                // A `RefPtr` is a thin pointer.
                unsafe {
                    jsc::ArrayBuffer::from_bytes(&mut *view_ptr, TYPED_ARRAY_VIEW)
                        .to_js_with_context(
                            global,
                            store.into_raw().cast::<c_void>(),
                            Some(bun_ptr::cast_fn_ptr::<
                                extern "C" fn(*mut c_void, RefPtr<Store>),
                                unsafe extern "C" fn(*mut c_void, *mut c_void),
                            >(
                                blob_store_array_buffer_deallocator
                            )),
                        )
                }
            }
        }
    }

    fn to_form_data(&self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        if self.needs_to_read_file() {
            return Ok(self.do_read_file::<ToFormDataWithBytesFn>(cx));
        }
        if self.is_s3() {
            return self.do_read_from_s3::<ToFormDataWithBytesFn>(cx);
        }

        let view = self.shared_view();
        if view.is_empty() {
            return Ok(DOMFormData::default().to_js(cx.global()));
        }
        Ok(self.to_form_data_with_bytes(cx.global(), view))
    }
    #[inline]
    fn get<const MOVE: bool, const REQUIRE_ARRAY: bool>(
        global: &JSGlobalObject,
        arg: JSValue,
    ) -> JsResult<Blob> {
        match (MOVE, REQUIRE_ARRAY) {
            (true, false) => Self::from_js_move(global, arg),
            (false, false) => Self::from_js_clone_optional_array(global, arg),
            (_, true) => Self::from_js_clone(global, arg),
        }
    }

    #[inline]
    fn from_js_move(global: &JSGlobalObject, arg: JSValue) -> JsResult<Blob> {
        Self::from_js_without_defer_gc(global, arg, JsSource::Move)
    }

    #[inline]
    fn from_js_clone(global: &JSGlobalObject, arg: JSValue) -> JsResult<Blob> {
        Self::from_js_without_defer_gc(global, arg, JsSource::CloneArray)
    }

    #[inline]
    fn from_js_clone_optional_array(global: &JSGlobalObject, arg: JSValue) -> JsResult<Blob> {
        Self::from_js_without_defer_gc(global, arg, JsSource::Clone)
    }

    fn from_js_without_defer_gc(
        global: &JSGlobalObject,
        arg: JSValue,
        source: JsSource,
    ) -> JsResult<Blob> {
        let mut current = arg;
        if current.is_undefined_or_null() {
            return Ok(Blob::default());
        }

        let mut top_value = current;
        let might_only_be_one_thing: bool;
        arg.ensure_still_alive();
        let _keep = jsc::EnsureStillAlive(arg);
        let mut fail_if_top_value_is_not_typed_array_like = false;
        match current.js_type_loose() {
            jsc::JSType::Array | jsc::JSType::DerivedArray => {
                let mut top_iter = jsc::JSArrayIterator::init(current, global)?;
                might_only_be_one_thing = top_iter.len == 1;
                if top_iter.len <= 1 {
                    let Some(only) = top_iter.next()? else {
                        return Ok(Blob::default());
                    };
                    top_value = only;
                }
            }
            _ => {
                might_only_be_one_thing = true;
                if source == JsSource::CloneArray {
                    fail_if_top_value_is_not_typed_array_like = true;
                }
            }
        }

        if might_only_be_one_thing || source != JsSource::Move {
            // Fast path: one item, we don't need to join
            match top_value.js_type_loose() {
                jsc::JSType::Cell
                | jsc::JSType::NumberObject
                | jsc::JSType::String
                | jsc::JSType::StringObject
                | jsc::JSType::DerivedStringObject => {
                    if !fail_if_top_value_is_not_typed_array_like {
                        let str = top_value.to_bun_string(global)?;
                        let bytes = str.to_owned_slice();
                        let ascii = strings::is_all_ascii(&bytes);
                        return Ok(Blob::init_with_all_ascii(bytes, ascii));
                    }
                }

                t if t.is_array_buffer_like() => {
                    return Blob::try_create(
                        top_value.as_array_buffer(global).unwrap().byte_slice(),
                        false,
                    )
                    .map_err(Into::into);
                }

                jsc::JSType::DOMWrapper => {
                    if !fail_if_top_value_is_not_typed_array_like {
                        if let Some(blob) = top_value.as_class_ref::<Blob>() {
                            if source == JsSource::Move {
                                // Move the store without bumping its refcount, but take
                                // independent ownership of name/content_type so the
                                // source's eventual finalize() doesn't double-free them.
                                // *Take* the RefPtr<Store> out of `blob`
                                // (no clone, no into_raw leak) and field-copy the
                                // rest, deep-owning `name`/`content_type` — net 0 on
                                // the store refcount.
                                let _blob = Blob {
                                    reported_estimated_size: Cell::new(
                                        blob.reported_estimated_size.get(),
                                    ),
                                    size: Cell::new(blob.size.get()),
                                    offset: Cell::new(blob.offset.get()),
                                    is_file_slice: Cell::new(blob.is_file_slice.get()),
                                    ends_like_stream: Cell::new(blob.ends_like_stream.get()),
                                    asked_size: Cell::new(blob.asked_size.get()),
                                    store: JsCell::new(blob.take_store()), // ← the move
                                    content_type: JsCell::new(blob.content_type.get().clone()),
                                    content_type_was_set: Cell::new(
                                        blob.content_type_was_set.get(),
                                    ),
                                    charset: Cell::new(blob.charset.get()),
                                    interface: Cell::new(blob.interface.get()),
                                    body_facts: Cell::new(blob.body_facts.get()),
                                    last_modified: Cell::new(blob.last_modified.get()),
                                    name: blob.name.clone(),
                                };
                                return Ok(_blob);
                            } else {
                                return Ok(blob.dupe());
                            }
                        } else if let Some(artifact) =
                            top_value.as_class_ref::<crate::api::BuildArtifact>()
                        {
                            // The previous "move" path here only nulled the store on a
                            // local copy and left `build.blob` fully intact, so it was
                            // never a real move. Share the store and deep-copy owned
                            // buffers instead — regardless of `source`.
                            return Ok(artifact.blob.dupe());
                        } else {
                            let view = current.to_js_string_view(global)?;
                            if !view.is_empty() {
                                return Ok(Blob::init_with_all_ascii(view.to_owned_slice(), false));
                            }
                        }
                    }
                }

                _ => {}
            }

            // new Blob("ok")
            // new File("ok", "file.txt")
            if fail_if_top_value_is_not_typed_array_like {
                return Err(
                    global.throw_invalid_arguments(format_args!("new Blob() expects an Array"))
                );
            }
        }

        // Every value pushed here is
        // reachable from `arg` (rooted by `_keep: EnsureStillAlive` above) via the
        // JS object graph, so a heap `Vec<JSValue>` is GC-safe with
        // unbounded capacity (a prior `BoundedArray<_, 128>` panicked on overflow).
        let mut stack: Vec<JSValue> = Vec::new();
        let mut joiner = bun_core::string_joiner::StringJoiner::default();
        let mut could_have_non_ascii = false;
        let mut part_ends: Vec<SizeType> = Vec::new();
        let is_sequence = source == JsSource::CloneArray;
        let is_as_in_node = is_sequence && bun_core::node_module_flags::pretends_to_be_node();

        loop {
            match current.js_type_loose() {
                jsc::JSType::NumberObject
                | jsc::JSType::String
                | jsc::JSType::StringObject
                | jsc::JSType::DerivedStringObject => {
                    let utf8 = current.to_utf8(global)?;
                    could_have_non_ascii = could_have_non_ascii || utf8.is_owned();
                    joiner.push_cloned(utf8.slice());
                }

                jsc::JSType::Array | jsc::JSType::DerivedArray => {
                    let mut iter = jsc::JSArrayIterator::init(current, global)?;
                    stack.reserve(iter.len as usize);

                    // Decide up front whether processing any part (or any entry
                    // still pending on `stack`) can re-enter user JS (toString /
                    // Symbol.toPrimitive / proxy traps / getters) and detach a
                    // borrowed buffer before `joiner.move_to()` copies it out. If
                    // nothing can, typed-array parts are borrowed (`push_static`)
                    // instead of cloned, which would double peak memory for
                    // `new Blob(largeChunks)`. Non-fast arrays are conservatively
                    // treated as able to run user JS.
                    let mut parts_can_run_js = !iter.is_fast() || !stack.is_empty();
                    if !parts_can_run_js {
                        let mut prescan = jsc::JSArrayIterator::init(current, global)?;
                        while let Some(item) = prescan.next()? {
                            if item.is_undefined_or_null() {
                                continue;
                            }
                            match item.js_type_loose() {
                                jsc::JSType::String => {}
                                t if t.is_array_buffer_like() => {}
                                jsc::JSType::DOMWrapper if item.is::<Blob>() => {}
                                _ => {
                                    parts_can_run_js = true;
                                    break;
                                }
                            }
                        }
                    }

                    loop {
                        // The `toString()` of a part can change the length.
                        if is_sequence && parts_can_run_js {
                            let index = iter.i;
                            iter = jsc::JSArrayIterator::init(current, global)?;
                            iter.i = index;
                        }
                        let Some(item) = iter.next()? else { break };
                        if !is_as_in_node && item.is_undefined_or_null() {
                            continue;
                        }
                        if is_as_in_node && joiner.len > 0 {
                            part_ends.push(joiner.len as SizeType);
                        }

                        {
                            match item.js_type_loose() {
                                jsc::JSType::NumberObject
                                | jsc::JSType::Cell
                                | jsc::JSType::String
                                | jsc::JSType::StringObject
                                | jsc::JSType::DerivedStringObject => {
                                    let utf8 = item.to_utf8(global)?;
                                    could_have_non_ascii = could_have_non_ascii || utf8.is_owned();
                                    joiner.push_cloned(utf8.slice());
                                    continue;
                                }
                                t if t.is_array_buffer_like() => {
                                    could_have_non_ascii = true;
                                    let buf = item.as_array_buffer(global).unwrap();
                                    if parts_can_run_js {
                                        // A later part may run user JS that detaches
                                        // or resizes this buffer before `move_to()`.
                                        joiner.push_cloned(buf.byte_slice());
                                    } else {
                                        // SAFETY: the prescan above proved no remaining
                                        // part can run user JS, so this buffer (rooted
                                        // via `_keep`/`arg`) stays attached and valid
                                        // until `joiner.move_to()` below.
                                        joiner.push(unsafe {
                                            bun_ptr::detach_lifetime(buf.byte_slice())
                                        });
                                    }
                                    continue;
                                }
                                jsc::JSType::Array | jsc::JSType::DerivedArray => {
                                    let utf8 = item.to_utf8(global)?;
                                    could_have_non_ascii = could_have_non_ascii || utf8.is_owned();
                                    joiner.push_cloned(utf8.slice());
                                    continue;
                                }
                                jsc::JSType::DOMWrapper => {
                                    if let Some(blob) = item.as_class_ref::<Blob>() {
                                        could_have_non_ascii = could_have_non_ascii
                                            || blob.charset.get() != strings::AsciiStatus::AllAscii;
                                        // A later part may run user JS that drops the
                                        // last ref to this Blob's Store before `move_to()`.
                                        if blob.needs_to_read_file() {
                                            push_file_part(&mut joiner, &blob, global)?;
                                        } else if parts_can_run_js {
                                            joiner.push_cloned(blob.shared_view());
                                        } else {
                                            // SAFETY: the prescan above proved no
                                            // remaining part can run user JS, so this
                                            // Blob (rooted via `_keep`/`arg`) keeps its
                                            // Store alive until `joiner.move_to()` below.
                                            joiner.push(unsafe {
                                                bun_ptr::detach_lifetime(blob.shared_view())
                                            });
                                        }
                                        continue;
                                    } else {
                                        let utf8 = item.to_utf8(global)?;
                                        could_have_non_ascii =
                                            could_have_non_ascii || utf8.is_owned();
                                        joiner.push_cloned(utf8.slice());
                                        continue;
                                    }
                                }
                                _ => {
                                    let utf8 = item.to_utf8(global)?;
                                    could_have_non_ascii = could_have_non_ascii || utf8.is_owned();
                                    joiner.push_cloned(utf8.slice());
                                }
                            }
                        }
                    }
                }

                jsc::JSType::DOMWrapper => {
                    if let Some(blob) = current.as_class_ref::<Blob>() {
                        could_have_non_ascii = could_have_non_ascii
                            || blob.charset.get() != strings::AsciiStatus::AllAscii;
                        // This arm only handles entries deferred onto the walk
                        // stack; other pending entries may still run user JS and
                        // free this Blob's Store before `move_to()`, so always copy.
                        if blob.needs_to_read_file() {
                            push_file_part(&mut joiner, &blob, global)?;
                        } else {
                            joiner.push_cloned(blob.shared_view());
                        }
                    } else {
                        let utf8 = current.to_utf8(global)?;
                        could_have_non_ascii = could_have_non_ascii || utf8.is_owned();
                        joiner.push_cloned(utf8.slice());
                    }
                }

                t if t.is_array_buffer_like() => {
                    let buf = current.as_array_buffer(global).unwrap();
                    // SAFETY: this arm is only reached when the typed array is the
                    // top-level value (the walk stack is empty), so no user JS runs
                    // between this push and `joiner.move_to()` below; `_keep`/`arg` keeps
                    // the buffer alive for that span.
                    joiner.push(unsafe { bun_ptr::detach_lifetime(buf.slice()) });
                    could_have_non_ascii = true;
                }

                _ => {
                    let utf8 = current.to_utf8(global)?;
                    could_have_non_ascii = could_have_non_ascii || utf8.is_owned();
                    joiner.push_cloned(utf8.slice());
                }
            }
            current = match stack.pop() {
                Some(v) => v,
                None => break,
            };
        }

        let mut joined = Vec::new();
        joined
            .try_reserve_exact(joiner.len)
            .map_err(|_| jsc::JsError::OutOfMemory)?;
        joiner.move_to(&mut joined);

        let blob = match could_have_non_ascii {
            true => Blob::init(joined),
            false => Blob::init_with_all_ascii(joined, true),
        };
        if !part_ends.is_empty()
            && let Some(store) = blob.store.get()
        {
            let _ = store.part_ends.set(part_ends.into());
        }
        Ok(blob)
    }

    // is_detached: defined once above; duplicate removed to fix E0034.

    fn calculate_estimated_byte_size(&self) {
        // in-memory size. not the size on disk.
        let mut size: usize = 0;

        if let Some(store) = self.store.get() {
            size += core::mem::size_of::<Store>();
            match &store.data {
                store::Data::Bytes(bytes) => {
                    size += bytes.stored_name.len();
                    size += if self.size.get() != MAX_SIZE {
                        self.size.get() as usize
                    } else {
                        bytes.len() as usize
                    };
                }
                store::Data::File(file) => size += file.pathlike.estimated_size(),
                store::Data::S3(s3) => size += s3.estimated_size(),
            }
        }

        let ct = self.content_type.get();
        self.reported_estimated_size.set(
            size + (ct.as_slice().len() * (ct.is_owned() as usize))
                + self.name.get().byte_slice().len(),
        );
    }

    fn estimated_size(&self) -> usize {
        self.reported_estimated_size.get()
    }

    fn into_js(self, global_object: &JSGlobalObject) -> JSValue {
        self.calculate_estimated_byte_size();

        let is_s3 = self.is_s3();
        let this = Blob::new(self);
        if is_s3 {
            return crate::webcore::s3_file::to_js_unchecked(global_object, this);
        }

        js::to_js(this, global_object)
    }

    fn into_file_js(self, global_object: &JSGlobalObject) -> JSValue {
        self.calculate_estimated_byte_size();
        Bun__createJSFile(global_object, Blob::new(self))
    }

    /// `Bun.file(pathOrFd)` core: wrap a path-or-fd in a `Store::File` and
    /// return a Blob viewing it. Runtime `check_s3` matches the call shape used
    /// by `server_body.rs` / `fetch.rs` (collapsed from a const generic since
    /// it only guards a string prefix check).
    fn find_or_create_file_from_path(
        path_or_fd: &mut PathOrFileDescriptor<'static>,
        global_this: &JSGlobalObject,
        check_s3: bool,
    ) -> Blob {
        // ─── S3 (`s3://…`) branch ──────────────────────────────────────────
        if check_s3
            && !bun_removable_features::is_removed(bun_removable_features::Feature::S3Client)
        {
            if let PathOrFileDescriptor::Path(p) = path_or_fd {
                if p.as_written().starts_with(b"s3://") {
                    let vm = global_this.bun_vm();
                    // `bun_dotenv::Loader` (T2) returns its local POD mirror by
                    // reference; lift it into the refcounted
                    // `bun_s3_signing::S3Credentials` here at the T6 call site
                    // (dotenv cannot name the s3_signing type — upward dep).
                    let env_creds = vm.env_loader().get_s3_credentials();
                    let credentials = crate::webcore::fetch::s3_credentials_from_env(env_creds);
                    let path = core::mem::take(p);
                    return Blob::init_with_store(
                        bun_core::handle_oom(Store::init_s3(path, None, credentials)).into(),
                    );
                }
            }
        }

        // `name` is the path as it was written.
        let named = |blob: Blob, written: Option<BunString>| {
            if let Some(written) = written {
                blob.name.set(written);
            }
            blob
        };
        let written = match path_or_fd {
            PathOrFileDescriptor::Path(PathLike::Joined(path)) => {
                Some(BunString::clone_utf8(&path.written))
            }
            _ => None,
        };
        let path: PathOrFileDescriptor = match path_or_fd {
            PathOrFileDescriptor::Path(p) => {
                #[cfg(windows)]
                if p.slice() == b"/dev/null" {
                    // The assignment below drops the old `PathLike` (releasing
                    // the caller-owned path) as part of the `*p = …` write.
                    *p = PathLike::borrowed(b"\\\\.\\NUL");
                }

                if let Some(file) = bun_standalone_graph::Graph::get_ref()
                    .and_then(|graph| graph.find_data(p.slice()))
                {
                    return named(crate::api::standalone_graph_jsc::file_blob(file), written);
                }

                PathOrFileDescriptor::Path(core::mem::take(p))
            }
            PathOrFileDescriptor::Fd(fd) => {
                if let Some(tag) = fd.stdio_tag() {
                    let vm = global_this.bun_vm();
                    let store = vm.rare_data().stdio_store(tag).clone();
                    return Blob::init_with_store(store);
                }
                PathOrFileDescriptor::Fd(*fd)
            }
        };

        named(
            Blob::init_with_store(bun_core::handle_oom(Store::init_file(path, None))),
            written,
        )
    }
    fn is_all_ascii(&self) -> Option<bool> {
        match self.charset.get() {
            strings::AsciiStatus::Unknown => None,
            strings::AsciiStatus::AllAscii => Some(true),
            strings::AsciiStatus::NonAscii => Some(false),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Basic accessors
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// JSC-integration methods (host fns, to_js/from_js, S3/file I/O state machines)
// ──────────────────────────────────────────────────────────────────────────

use self::write_file::WriteFileWaitFromLockedValueTask;
use crate::api::archive::Archive;
use crate::image::Image;
use crate::node;
use crate::webcore::dom_form_data::{self, DOMFormData};
use crate::webcore::s3::client as s3_client;
use crate::webcore::s3::simple_request::{S3DownloadResult, S3UploadResult};
use crate::webcore::s3_file as S3File;
use bun_bundler::options_impl::LoaderExt as _;
use bun_core::string_joiner::StringJoiner;
use bun_jsc::JsClass as _;
use bun_jsc::SysErrorJsc as _;
use bun_jsc::webcore_types::BlobInterface;

// ──────────────────────────────────────────────────────────────────────────
// FormDataContext
// ──────────────────────────────────────────────────────────────────────────

/// Stack-local helper for `Blob::from_dom_form_data`.
struct FormDataContext<'a> {
    joiner: StringJoiner<'a>,
    boundary: &'a [u8], // borrowed; outlives the joiner
    /// Set by the first file-backed entry that can't be read. Later entries are skipped.
    read_error: Option<bun_sys::Error>,
}

/// Which piece of a `multipart/form-data` entry a string is, selecting the
/// transforms the WHATWG "multipart/form-data encoding algorithm" applies to
/// it: <https://html.spec.whatwg.org/multipage/form-control-infrastructure.html#multipart-form-data>
#[derive(Clone, Copy, PartialEq, Eq)]
enum FormDataComponent {
    /// Entry name: newlines normalized to CRLF, then `"`/CR/LF percent-encoded.
    Name,
    /// Non-File entry value: newlines normalized to CRLF, emitted unescaped.
    StringValue,
    /// Filename: `"`/CR/LF percent-encoded only; the spec does not normalize it.
    Filename,
}

/// WHATWG HTML "multipart/form-data encoding algorithm". Names and non-File
/// values first have every CR, LF, and CRLF replaced with CRLF; names and
/// filenames are then percent-encoded (`"` -> `%22`, CR -> `%0D`, LF -> `%0A`)
/// so they cannot terminate the quoted-string or inject part headers. Returns
/// `None` when no byte needs either transform so the caller can keep using the
/// original bytes without a copy.
fn encode_form_data_component(bytes: &[u8], component: FormDataComponent) -> Option<Box<[u8]>> {
    let escape = component != FormDataComponent::StringValue;
    let normalize = component != FormDataComponent::Filename;
    // Only the bytes a transform rewrites are needles; for a string value a
    // `"` stays literal and must not force a copy.
    let needles: &'static [u8] = if escape { b"\"\r\n" } else { b"\r\n" };

    // SIMD scan; the first hit doubles as the "needs a copy at all?" fast
    // path. `highway` directly: `bun_core::immutable::index_of_any` narrows
    // the index to `u32`, which a multi-GiB string value can overflow.
    let mut i = bun_highway::index_of_any_char(bytes, needles)?;
    let mut remain = bytes;
    let mut out = Vec::with_capacity(bytes.len() + 8);
    loop {
        out.extend_from_slice(&remain[..i]);
        let b = remain[i];
        let mut consumed = 1;
        match b {
            // `"` is a needle only when `escape` is set.
            b'"' => out.extend_from_slice(b"%22"),
            _ if normalize => {
                // CR, LF, and CRLF all normalize to one CRLF before escaping.
                out.extend_from_slice(if escape { b"%0D%0A" } else { b"\r\n" });
                if b == b'\r' && remain.get(i + 1) == Some(&b'\n') {
                    consumed = 2;
                }
            }
            b'\r' => out.extend_from_slice(b"%0D"),
            _ => out.extend_from_slice(b"%0A"),
        }
        remain = &remain[i + consumed..];
        match bun_highway::index_of_any_char(remain, needles) {
            Some(next) => i = next,
            None => break,
        }
    }
    out.extend_from_slice(remain);
    Some(out.into_boxed_slice())
}

impl<'a> FormDataContext<'a> {
    /// Append the UTF-8 view of a form-data string without copying it: the
    /// borrowed case points into a WTF string owned by the `DOMFormData` being
    /// serialized, which outlives `joiner.done()` in `from_dom_form_data`; an owned slice
    /// (UTF-16 / non-ASCII Latin-1 conversion) transfers its allocation to the
    /// joiner. `component` selects the spec's newline-normalization and
    /// percent-encoding transforms, which copy when they apply.
    fn push_string_slice(
        joiner: &mut StringJoiner<'a>,
        slice: Utf8Bytes<'a>,
        component: FormDataComponent,
    ) {
        if let Some(encoded) = encode_form_data_component(slice.slice(), component) {
            joiner.push_owned(encoded);
            return;
        }
        match slice {
            // `into_vec` moves the buffer out of an `Owned` slice without copying.
            Utf8Bytes::Owned(_) => joiner.push_owned(slice.into_vec().into_boxed_slice()),
            Utf8Bytes::Borrowed(b) => joiner.push(b),
            // Releases its ref on drop — copy rather than borrow past it.
            Utf8Bytes::Shared(_) => joiner.push_cloned(slice.slice()),
        }
    }

    fn on_entry(&mut self, (name, value): &'a dom_form_data::Entry) {
        if self.read_error.is_some() {
            return;
        }
        // Copy the borrowed refs out first (disjoint-field reads) so the
        // long-lived `&mut self.joiner` below doesn't conflict.
        let boundary = self.boundary;
        let joiner = &mut self.joiner;

        joiner.push_static(b"--");
        joiner.push_static(boundary); // note: "static" here means "outlives the joiner"
        joiner.push_static(b"\r\n");

        joiner.push_static(b"Content-Disposition: form-data; name=\"");
        let to_utf8 = |string: &'a bun_core::WTFString| string.to_encoded_slice().to_utf8();
        Self::push_string_slice(joiner, to_utf8(name), FormDataComponent::Name);

        match value {
            dom_form_data::Value::String(value) => {
                joiner.push_static(b"\"\r\n\r\n");
                Self::push_string_slice(joiner, to_utf8(value), FormDataComponent::StringValue);
            }
            dom_form_data::Value::File(file) => {
                let blob: &Blob = &file.blob;
                joiner.push_static(b"\"; filename=\"");
                Self::push_string_slice(joiner, to_utf8(&file.name), FormDataComponent::Filename);
                joiner.push_static(b"\"\r\n");

                // Borrowed from the blob, which the `DOMFormData` keeps alive
                // past `joiner.done()`.
                let blob_ct = blob.content_type_slice();
                let content_type: &[u8] =
                    if !blob_ct.is_empty() && !strings::contains_any(blob_ct, b"\r\n") {
                        blob_ct
                    } else {
                        b"application/octet-stream"
                    };
                joiner.push_static(b"Content-Type: ");
                joiner.push(content_type);
                joiner.push_static(b"\r\n\r\n");

                if let Some(store) = blob.store() {
                    // `read_file` reads a file of unknown size to EOF. macOS reports only the buffered bytes as a pipe's `st_size`.
                    if blob.size.get() == MAX_SIZE && !blob.needs_to_read_file() {
                        blob.resolve_size();
                    }
                    match &store.data {
                        store::Data::S3(_) => {
                            // TODO: s3
                            // we need to make this async and use download/downloadSlice
                        }
                        store::Data::File(file) => {
                            // TODO: make this async + lazy
                            // Use a fresh stack
                            // `NodeFS` (it is stateless aside from a path scratch
                            // buffer; a per-VM cache would be purely a perf reuse).
                            let mut node_fs = crate::node::fs::NodeFS::default();
                            let (offset, size) = part_of_file(blob);
                            let rf_args = crate::node::fs::args::ReadFile {
                                encoding: crate::node::types::Encoding::Buffer,
                                path: file.pathlike.clone(),
                                extent: crate::node::fs::args::ReadFileExtent::Part {
                                    offset,
                                    max_size: size,
                                },
                                ..Default::default()
                            };
                            let res = node_fs.read_file(&rf_args, crate::node::fs::Flavor::Sync);
                            match res {
                                Err(err) => self.read_error = Some(err),
                                Ok(result) => joiner.push_cloned(result.slice()),
                            }
                        }
                        store::Data::Bytes(_) => joiner.push(blob.shared_view()),
                    }
                }
            }
        }

        joiner.push_static(b"\r\n");
    }
}

// ──────────────────────────────────────────────────────────────────────────
// getContentType
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// Structured clone serialize / deserialize
// ──────────────────────────────────────────────────────────────────────────

// Only ever called with f64 (Blob.last_modified). A concrete impl
// because Rust forbids `[u8; size_of::<F>()]`
// without `generic_const_exprs`. Bit-cast → native-endian bytes.
fn write_float<W: bun_io::Write>(value: f64, writer: &mut W) -> crate::Result<()> {
    Ok(writer.write_all(&value.to_ne_bytes())?)
}

fn read_number<T: bun_core::AnyBitPattern>(
    reader: &mut bun_core::RacyBytes<'_>,
) -> crate::Result<T> {
    let (number, rest) = (reader.split_at(size_of::<T>())).ok_or(crate::Error::TooSmall)?;
    *reader = rest;
    number.first().ok_or(crate::Error::TooSmall)
}

fn read_slice(reader: &mut bun_core::RacyBytes<'_>, len: usize) -> crate::Result<Vec<u8>> {
    let (slice, rest) = reader.split_at(len).ok_or(crate::Error::TooSmall)?;
    *reader = rest;
    Ok(slice.try_to_vec()?)
}

pub(crate) fn on_structured_clone_deserialize(
    global_this: &JSGlobalObject,
    reader: &mut bun_core::RacyBytes<'_>,
) -> crate::Result<JSValue> {
    let version = read_number::<u8>(reader)?;
    let offset = read_number::<u64>(reader)?;

    let content_type_len = read_number::<u32>(reader)?;
    let content_type = read_slice(reader, content_type_len as usize)?;

    let content_type_was_set: bool = read_number::<u8>(reader)? != 0;

    let store_tag = store::SerializeTag::from_raw(read_number::<u8>(reader)?)
        .ok_or(crate::Error::InvalidValue)?;

    // Version 4: file-backed records carry the blob's own size so a sliced
    // Bun.file() keeps its window's end. MAX_SIZE means unknown.
    let mut file_size: Option<u64> = None;

    let blob: Blob = match store_tag {
        store::SerializeTag::Bytes => 'bytes: {
            let bytes_len = read_number::<u32>(reader)?;
            let bytes = read_slice(reader, bytes_len as usize)?;

            let mut blob = Blob::init(bytes);

            'versions: {
                if version == 1 {
                    break 'versions;
                }

                let name_len = read_number::<u32>(reader)?;
                let name = read_slice(reader, name_len as usize)?;

                let store = blob.store.as_mut().as_mut().and_then(Store::get_mut);
                if let Some(store::Data::Bytes(bytes_store)) = store {
                    bytes_store.stored_name = name.into_boxed_slice();
                }
                // else: `name` drops here.

                if version == 2 {
                    break 'versions;
                }
            }

            break 'bytes blob;
        }
        store::SerializeTag::File => 'file: {
            use crate::node::types::PathOrFileDescriptorSerializeTag;
            if version >= 4 {
                file_size = Some(read_number::<u64>(reader)?);
            }
            let pathlike_tag =
                PathOrFileDescriptorSerializeTag::from_raw(read_number::<u8>(reader)?)
                    .ok_or(crate::Error::InvalidValue)?;

            match pathlike_tag {
                PathOrFileDescriptorSerializeTag::Fd => {
                    let fd = Fd(read_number(reader)?);
                    // Wire bytes are untrusted: enforce the same range as `FdJsc::from_js_validated`
                    // so a crafted record cannot materialize an fd no JS could construct.
                    #[cfg(not(windows))]
                    if fd.0 < 0 {
                        return Err(crate::Error::InvalidValue);
                    }
                    #[cfg(windows)]
                    if !matches!(fd.decode_windows(), bun_core::DecodeWindows::Crt(0..)) {
                        return Err(crate::Error::InvalidValue);
                    }
                    let mut path_or_fd = PathOrFileDescriptor::Fd(Fd::from_crt(fd.crt()));
                    break 'file Blob::find_or_create_file_from_path(
                        &mut path_or_fd,
                        global_this,
                        true,
                    );
                }
                PathOrFileDescriptorSerializeTag::Path => {
                    let path_len = read_number::<u32>(reader)?;
                    // Apply the same checks as the JS API (`Valid::path_string_length`, `Valid::path_null_bytes`).
                    if path_len as usize >= bun_paths::MAX_PATH_BYTES {
                        return Err(crate::Error::InvalidValue);
                    }
                    let path = read_slice(reader, path_len as usize)?;
                    if strings::index_of_char(&path, 0).is_some() {
                        return Err(crate::Error::InvalidValue);
                    }
                    let mut dest = PathOrFileDescriptor::Path(PathLike::owned(path));
                    if !is_s3_path(&dest)
                        && let PathOrFileDescriptor::Path(path) = &mut dest
                    {
                        if let Some(pinned) = bun_sys::permission::pin(path.slice()) {
                            *path = PathLike::owned(pinned);
                        }
                        check_file_path_permission(global_this, path)?;
                    }
                    break 'file try_find_or_create_file_from_path(&mut dest, global_this)?;
                }
            }
        }
        store::SerializeTag::Empty => Blob::default(),
        store::SerializeTag::S3 => return Err(crate::Error::InvalidValue),
    };

    'versions: {
        if version == 1 {
            break 'versions;
        }

        blob.interface.set(if read_number::<u8>(reader)? != 0 {
            BlobInterface::File
        } else {
            BlobInterface::Blob
        });
        blob.last_modified.set(read_number::<f64>(reader)?);

        if version == 2 {
            break 'versions;
        }

        // Version 3: Read File name if this is a File object
        if blob.interface.get() == BlobInterface::File {
            let name_len = read_number::<u32>(reader)?;
            let name_bytes = read_slice(reader, name_len as usize)?;
            blob.name.set(BunString::clone_utf8(&name_bytes));
        }

        if version == 3 {
            break 'versions;
        }
    }

    // `offset` comes from untrusted bytes. Clamp it so a crafted payload cannot
    // make shared_view() slice past the end of the backing store (OOB heap read).
    blob.offset.set(offset as SizeType); // intentional truncate
    if let Some(size) = file_size {
        // resolve_size() clamps this to the actual file size on first use.
        // A size of MAX_SIZE or more means the size is unknown.
        if size < MAX_SIZE {
            blob.size.set(size as SizeType);
        }
    }
    blob.is_file_slice
        .set(blob.needs_to_read_file() && (offset > 0 || blob.size.get() < MAX_SIZE));
    if let Some(store) = blob.store.get() {
        let store_size = store.size();
        if store_size != MAX_SIZE {
            blob.offset.set(blob.offset.get().min(store_size));
            blob.size
                .set(blob.size.get().min(store_size - blob.offset.get()));
        }
    } else {
        blob.offset.set(0);
    }

    if !content_type.is_empty() {
        blob.content_type
            .set(BlobContentType::from_clone(&content_type));
        blob.content_type_was_set.set(content_type_was_set);
    }

    if blob.interface.get() == BlobInterface::File {
        return Ok(blob.into_file_js(global_this));
    }
    Ok(blob.into_js(global_this))
}

// ──────────────────────────────────────────────────────────────────────────
// writeFormat
// ──────────────────────────────────────────────────────────────────────────

pub(crate) fn write_format_for_size<W: core::fmt::Write, const ENABLE_ANSI_COLORS: bool>(
    interface: BlobInterface,
    size: usize,
    writer: &mut W,
) -> core::fmt::Result {
    match interface {
        BlobInterface::File => {
            bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>File<r>")?;
        }
        BlobInterface::Blob => {
            bun_core::write_pretty!(writer, ENABLE_ANSI_COLORS, "<r>Blob<r>")?;
        }
    }
    bun_core::write_pretty!(
        writer,
        ENABLE_ANSI_COLORS,
        " (<yellow>{f}<r>)",
        bun_core::fmt::size(size, Default::default()),
    )
}

/// Create the parent directories of `path`.
#[inline(never)]
pub(crate) fn mkdirp_parent(path: &[u8]) -> bun_sys::Result<()> {
    let Some(dirname) = bun_paths::dirname(path) else {
        return Err(bun_sys::Error::from_code(
            bun_sys::E::ENOENT,
            bun_sys::Tag::mkdir,
        ));
    };
    mkdirp(dirname)
}

/// `file` overrides `options.input_path`.
#[cfg(not(windows))]
fn start_file_sink(
    cx: &bun_jsc::JsThread<'_>,
    file: &PathOrFileDescriptor,
    mut options: streams::FileSinkOptions,
) -> bun_sys::Result<RefPtr<webcore::FileSink>> {
    options.input_path = match file {
        PathOrFileDescriptor::Fd(fd) => webcore::PathOrFileDescriptor::Fd(*fd),
        PathOrFileDescriptor::Path(path) => {
            webcore::PathOrFileDescriptor::Path(Utf8Bytes::Owned(path.slice().to_vec()))
        }
    };
    let event_loop = jsc::EventLoopHandle::init(cx.global().bun_vm().event_loop_ptr());
    let sink = webcore::FileSink::init(Fd::INVALID, event_loop);
    sink.start(&streams::Start::FileSink(options), cx.context())?;
    Ok(sink)
}

/// Resolves a path like `node:fs`, and borrows a descriptor instead of duplicating it.
#[cfg(windows)]
fn start_file_sink(
    cx: &bun_jsc::JsThread<'_>,
    file: &PathOrFileDescriptor,
    options: streams::FileSinkOptions,
) -> bun_sys::Result<RefPtr<webcore::FileSink>> {
    let event_loop = jsc::EventLoopHandle::init(cx.global().bun_vm().event_loop_ptr());
    let path = match file {
        PathOrFileDescriptor::Path(path) => path,
        PathOrFileDescriptor::Fd(fd) => {
            let sink = webcore::FileSink::init(*fd, event_loop);
            sink.start_writer(bun_sys::MaybeOwnedFile::Borrowed(*fd))?;
            return Ok(sink);
        }
    };
    let flags = options.flags();
    let streams::FileSinkOptions {
        mode,
        truncate,
        mkdirp,
        ..
    } = options;
    if let Some(err) = node::fs::refuse_open_for_write(path.slice(), flags) {
        return Err(err);
    }
    let mut buf = bun_paths::Path::new();
    let path_z = path.slice_z(&mut buf);
    let open =
        || bun_sys::File::open(path_z, flags, mode).map_err(|err| err.with_path(path.slice()));
    let file = match open() {
        Err(err) if err.get_errno() == bun_sys::E::ENOENT && mkdirp => {
            let parent = bun_paths::dirname(path.slice()).unwrap_or_else(|| path.slice());
            mkdirp_parent(path.slice()).map_err(|err| err.with_path(parent))?;
            open()?
        }
        file => file?,
    };
    node::fs::note_opened_for_write(path.slice(), truncate);
    let sink = webcore::FileSink::init(file.fd(), event_loop);
    sink.start_writer(file.into())?;
    sink.close_with_graph(cx.context());
    Ok(sink)
}

fn mkdirp(directory: &[u8]) -> bun_sys::Result<()> {
    node::fs::NodeFS::default()
        .mkdir_recursive(&node::fs::args::Mkdir {
            path: PathLike::borrowed(directory),
            recursive: true,
            always_return_none: true,
            ..Default::default()
        })
        .map(|_| ())
}

/// Runs `create` again if the parents of `path` were missing and could be made, which clears `mkdirp`.
pub(crate) fn creating_parents<T>(
    mkdirp: &mut bool,
    path: &[u8],
    create: impl Fn() -> bun_sys::Result<T>,
) -> bun_sys::Result<T> {
    match create() {
        Err(err)
            if *mkdirp && err.get_errno() == bun_sys::E::ENOENT && mkdirp_parent(path).is_ok() =>
        {
            *mkdirp = false;
            create()
        }
        result => result,
    }
}

/// `bun_sys::Error` only
/// exposes `with_path(&[u8])`, so route through the
/// `PathOrFileDescriptor`'s slice when it's a path and leave the error
/// unchanged for fds.
#[inline]
fn sys_error_with_path_like(
    err: &bun_sys::Error,
    pathlike: &PathOrFileDescriptor,
) -> bun_sys::Error {
    match pathlike {
        PathOrFileDescriptor::Path(p) => {
            node::fs::error_for_caller([Some(p), None], err.with_path(p.slice()))
        }
        PathOrFileDescriptor::Fd(_) => err.clone(),
    }
}

// ──────────────────────────────────────────────────────────────────────────
// writeFileWithEmptySourceToDestination / writeFileWithSourceDestination
// ──────────────────────────────────────────────────────────────────────────

fn body_used_rejection(global: &JSGlobalObject) -> JSValue {
    global
        .err(
            jsc::ErrorCode::BODY_ALREADY_USED,
            format_args!("Body already used"),
        )
        .reject()
}

#[derive(Default, Clone, Copy)]
pub(crate) struct WriteFileOptions {
    pub(crate) mkdirp_if_not_exists: Option<bool>,
    pub(crate) extra_options: Option<JSValue>,
    pub(crate) mode: Option<bun_sys::Mode>,
}

/// Write an empty string to a file by truncating it.
///
/// This behavior matches what we do with the fast path.
fn write_file_with_empty_source_to_destination(
    cx: &bun_jsc::JsThread<'_>,
    destination_blob: &Blob,
    options: &WriteFileOptions,
) -> JsResult<JSValue> {
    let destination_store = destination_blob.store().expect("infallible: store present");

    match &destination_store.data {
        store::Data::File(file) => {
            // Writing zero bytes to a caller-supplied fd is a no-op; don't truncate it.
            let PathOrFileDescriptor::Path(path) = &file.pathlike else {
                return Ok(JSPromise::resolved_promise_value(
                    cx.global(),
                    JSValue::js_number(0.0),
                ));
            };
            // TODO: make this async
            let mut node_fs = node::fs::NodeFS::default();
            let mut result = node_fs.truncate(
                &node::fs::args::Truncate {
                    path: file.pathlike.clone(),
                    len: 0,
                    flags: bun_sys::O::CREAT,
                },
                node::fs::Flavor::Sync,
            );

            if let bun_sys::Result::Err(ref mut err) = result {
                // truncate might return EPERM when the parent directory doesn't exist
                // #6336
                if matches!(err.get_errno(), bun_sys::E::EPERM | bun_sys::E::ENOENT) {
                    if options.mkdirp_if_not_exists != Some(false)
                        && let Some(dirpath) = bun_paths::dirname(path.slice())
                        && let Err(e) = mkdirp(dirpath)
                    {
                        *err = e;
                    } else {
                        let mut buf = bun_paths::Path::new();
                        let mode: bun_sys::Mode =
                            options.mode.unwrap_or(node::fs::DEFAULT_PERMISSION);
                        match bun_sys::File::open(
                            path.slice_z(&mut buf),
                            bun_sys::O::CREAT | bun_sys::O::TRUNC,
                            mode,
                        ) {
                            Err(e) => *err = e,
                            Ok(_) => {
                                node::fs::note_opened_for_write(path.slice(), true);
                                return Ok(JSPromise::resolved_promise_value(
                                    cx.global(),
                                    JSValue::js_number(0.0),
                                ));
                            }
                        }
                    }
                }

                *err = sys_error_with_path_like(err, &file.pathlike);
                return Ok(
                    JSPromise::rejected_promise(cx.global(), err.to_js(cx.global())).to_js(),
                );
            }
        }
        store::Data::S3(s3) => {
            // create empty file
            let aws_options =
                match s3.get_credentials_with_options(options.extra_options, cx.global()) {
                    Ok(o) => o,
                    Err(err) => {
                        return Ok(JSPromise::rejected_promise_with_caught_exception(
                            cx.global(),
                            err,
                        )?
                        .to_js());
                    }
                };

            let mut promise = jsc::JSPromiseStrong::init(cx.global());
            let promise_value = promise.value();
            let store = destination_store.clone();
            let global = jsc::GlobalRef::from(cx.global());
            s3_client::upload(
                &aws_options.credentials,
                cx.context(),
                s3.path(),
                b"",
                destination_blob.content_type_or_mime_type(),
                aws_options.content_disposition.as_deref(),
                aws_options.content_encoding.as_deref(),
                aws_options.acl,
                aws_options.storage_class,
                aws_options.request_payer,
                Box::new(move |result| match result {
                    S3UploadResult::Success => promise.resolve(&global, JSValue::js_number(0.0)),
                    S3UploadResult::Failure(err) => {
                        let err_js = s3_client::error_jsc::s3_error_to_js_with_async_stack(
                            &err,
                            &global,
                            store.get_path(),
                            promise.get(),
                        );
                        promise.reject(&global, Ok(err_js))
                    }
                }),
            )?;
            return Ok(promise_value);
        }
        // Writing to a buffer-backed blob should be a type error,
        // making this unreachable. TODO: `{}` -> `unreachable`
        store::Data::Bytes(_) => {}
    }

    Ok(JSPromise::resolved_promise_value(
        cx.global(),
        JSValue::js_number(0.0),
    ))
}

pub(crate) fn write_file_with_source_destination(
    cx: &bun_jsc::JsThread<'_>,
    source_blob: &mut Blob,
    destination_blob: &mut Blob,
    options: &WriteFileOptions,
) -> JsResult<JSValue> {
    let destination_store = destination_blob
        .store
        .get()
        .clone()
        .unwrap_or_else(|| Output::panic(format_args!("Destination blob is detached")));
    let destination_type = destination_store.data.tag();

    // TODO: make sure this invariant isn't being broken elsewhere, then upgrade to allow_assert
    debug_assert!(
        destination_type != store::DataTag::Bytes,
        "Cannot write to a Blob backed by a Buffer or TypedArray. This is a bug in the caller."
    );

    let Some(source_store) = source_blob.store.get().clone() else {
        return write_file_with_empty_source_to_destination(cx, destination_blob, options);
    };
    let source_type = source_store.data.tag();

    if destination_type == store::DataTag::File && source_type == store::DataTag::Bytes {
        return Ok(write_file::WriteFile::start(
            destination_store,
            source_store,
            source_blob,
            options.mkdirp_if_not_exists.unwrap_or(true),
            cx,
        ));
    }
    // If this is file <> file, we can just copy the file
    else if destination_type == store::DataTag::File && source_type == store::DataTag::File {
        let (offset, length) = part_to_copy(source_blob);
        // A slice of the destination limits what is written.
        let (_, limit) = part_of_file(destination_blob);
        return Ok(CopyFile::create(
            destination_store,
            source_store,
            offset,
            length.min(limit),
            cx,
            options.mkdirp_if_not_exists.unwrap_or(true),
            options.mode,
        ));
    } else if destination_type == store::DataTag::File && source_type == store::DataTag::S3 {
        let s3 = source_store.data.as_s3();
        if let Some(stream) = ReadableStream::from_js(
            ReadableStream::from_blob_copy_ref(
                cx,
                source_blob,
                s3.options.part_size as crate::webcore::blob::SizeType,
            )?,
            cx.global(),
        )? {
            return destination_blob.pipe_readable_stream_to_blob(cx, stream, options);
        } else {
            return Ok(JSPromise::rejected_promise(
                cx.global(),
                cx.global()
                    .create_error_instance(format_args!("Failed to stream bytes from s3 bucket")),
            )
            .to_js());
        }
    } else if destination_type == store::DataTag::Bytes && source_type == store::DataTag::Bytes {
        // If this is bytes <> bytes, we can just duplicate it
        // this is an edgecase
        // it will happen if someone did Bun.write(new Blob([123]), new Blob([456]))
        return Ok(JSPromise::resolved_promise_value(
            cx.global(),
            source_blob.dupe().into_js(cx.global()),
        ));
    } else if destination_type == store::DataTag::Bytes
        && (source_type == store::DataTag::File || source_type == store::DataTag::S3)
    {
        let blob_value = source_blob.get_slice_from(cx.global(), 0, 0, BlobContentType::default());
        return Ok(JSPromise::resolved_promise_value(cx.global(), blob_value));
    } else if destination_type == store::DataTag::S3 {
        let s3 = destination_store.data.as_s3();
        let aws_options = match s3.get_credentials_with_options(options.extra_options, cx.global())
        {
            Ok(o) => o,
            Err(err) => {
                return Ok(
                    JSPromise::rejected_promise_with_caught_exception(cx.global(), err)?.to_js(),
                );
            }
        };
        match &source_store.data {
            store::Data::Bytes(_) => {
                let bytes = source_blob.shared_view();
                if bytes.len() > S3::MultiPartUploadOptions::MAX_SINGLE_UPLOAD_SIZE {
                    if let Some(stream) = ReadableStream::from_js(
                        ReadableStream::from_blob_copy_ref(
                            cx,
                            source_blob,
                            s3.options.part_size as crate::webcore::blob::SizeType,
                        )?,
                        cx.global(),
                    )? {
                        return Ok(s3_client::upload_stream(
                            if options.extra_options.is_some() {
                                aws_options.credentials.dupe()
                            } else {
                                s3.get_credentials().clone()
                            },
                            s3.path(),
                            stream,
                            cx,
                            aws_options.options,
                            aws_options.acl,
                            aws_options.storage_class,
                            destination_blob.content_type_or_mime_type(),
                            aws_options.content_disposition.as_deref(),
                            aws_options.content_encoding.as_deref(),
                            None,
                            aws_options.request_payer,
                            None,
                        ));
                    } else {
                        return Ok(JSPromise::rejected_promise(
                            cx.global(),
                            cx.global().create_error_instance(format_args!(
                                "Failed to stream bytes to s3 bucket"
                            )),
                        )
                        .to_js());
                    }
                } else {
                    let mut promise = jsc::JSPromiseStrong::init(cx.global());
                    let promise_value = promise.value();
                    let store = source_store.clone();
                    let written = bytes.len();
                    let global = jsc::GlobalRef::from(cx.global());
                    s3_client::upload(
                        &aws_options.credentials,
                        cx.context(),
                        s3.path(),
                        bytes,
                        destination_blob.content_type_or_mime_type(),
                        aws_options.content_disposition.as_deref(),
                        aws_options.content_encoding.as_deref(),
                        aws_options.acl,
                        aws_options.storage_class,
                        aws_options.request_payer,
                        Box::new(move |result| match result {
                            S3UploadResult::Success => {
                                promise.resolve(&global, JSValue::js_number(written as f64))
                            }
                            S3UploadResult::Failure(err) => {
                                let err_js = s3_client::error_jsc::s3_error_to_js_with_async_stack(
                                    &err,
                                    &global,
                                    store.get_path(),
                                    promise.get(),
                                );
                                promise.reject(&global, Ok(err_js))
                            }
                        }),
                    )?;
                    return Ok(promise_value);
                }
            }
            store::Data::File(_) | store::Data::S3(_) => {
                // A file or a slice is uploaded to its end, whatever size somebody has asked for before.
                if source_store.data.tag() == store::DataTag::File {
                    read_to_its_end(source_blob);
                }
                // stream
                if let Some(stream) = ReadableStream::from_js(
                    ReadableStream::from_blob_copy_ref(
                        cx,
                        source_blob,
                        s3.options.part_size as crate::webcore::blob::SizeType,
                    )?,
                    cx.global(),
                )? {
                    return Ok(s3_client::upload_stream(
                        if options.extra_options.is_some() {
                            aws_options.credentials.dupe()
                        } else {
                            s3.get_credentials().clone()
                        },
                        s3.path(),
                        stream,
                        cx,
                        s3.options,
                        aws_options.acl,
                        aws_options.storage_class,
                        destination_blob.content_type_or_mime_type(),
                        aws_options.content_disposition.as_deref(),
                        aws_options.content_encoding.as_deref(),
                        None,
                        aws_options.request_payer,
                        None,
                    ));
                } else {
                    return Ok(JSPromise::rejected_promise(
                        cx.global(),
                        cx.global().create_error_instance(format_args!(
                            "Failed to stream bytes to s3 bucket"
                        )),
                    )
                    .to_js());
                }
            }
        }
    }

    unreachable!()
}

// ──────────────────────────────────────────────────────────────────────────
// writeFileInternal / writeFile (Bun.write)
// ──────────────────────────────────────────────────────────────────────────

/// ## Errors
/// - If `path_or_blob` is a detached blob
/// ## Panics
/// - If `path_or_blob` is a `Blob` backed by a byte store. A destination that
///   comes from JS must go through [`write_destination_from_js`] first.
pub(crate) fn write_file_internal(
    cx: &bun_jsc::JsThread<'_>,
    path_or_blob_: &mut PathOrBlob,
    data: JSValue,
    options: WriteFileOptions,
) -> JsResult<JSValue> {
    if data.is_empty_or_undefined_or_null() {
        return Err(cx.global().throw_invalid_arguments(format_args!(
            "Bun.write(pathOrFdOrBlob, data) expects data to write: a string, ArrayBuffer, TypedArray, Blob, Response or Request"
        )));
    }
    if permission::is_enabled() {
        if let PathOrBlob::Path(PathOrFileDescriptor::Path(path)) = &*path_or_blob_ {
            permission::check_path(cx.global(), Scope::FileSystemWrite, path)?;
        }
        if let Some(source) = data.as_class_ref::<Blob>() {
            check_file_permission(cx.global(), Scope::FileSystemRead, &source)?;
        }
    }
    // Blob is non-Clone, so reborrow.
    let path_or_blob = &mut *path_or_blob_;
    if let PathOrBlob::Blob(ref blob) = *path_or_blob {
        let Some(blob_store) = blob.store.get() else {
            return Err(cx
                .global()
                .throw_invalid_arguments(format_args!("Blob is detached")));
        };
        debug_assert!(!matches!(blob_store.data, store::Data::Bytes(_)));
        // TODO only reset last_modified on success paths instead of resetting
        // last_modified at the beginning for better performance.
        if let store::Data::File(file) = &blob_store.data {
            file.set_last_modified(jsc::INIT_TIMESTAMP);
        }
    }

    let destination: Option<&PathOrFileDescriptor> = match &*path_or_blob {
        PathOrBlob::Path(path) => Some(path),
        PathOrBlob::Blob(blob) => match blob.store.get().as_ref().map(|store| &store.data) {
            Some(store::Data::File(file)) => Some(&file.pathlike),
            _ => None,
        },
    };
    if let Some(PathOrFileDescriptor::Path(path)) = destination
        && let Some(err) = node::fs::refuse_embedded_write(path.slice())
    {
        return Ok(JSPromise::rejected_promise(cx.global(), err.to_js(cx.global())).to_js());
    }

    if let Some(mkdir) = options.mkdirp_if_not_exists {
        if mkdir
            && let PathOrBlob::Blob(blob) = &*path_or_blob
            && let Some(store::Data::File(file)) = blob.store().map(|store| &store.data)
            && file.pathlike.is_fd()
        {
            return Err(cx.global().throw_invalid_arguments(format_args!(
                "Cannot create a directory for a file descriptor"
            )));
        }
    }

    // If you're doing Bun.write(), try to go fast by writing short input on the main thread.
    // This is a heuristic, but it's a good one.
    #[cfg(not(windows))]
    let mut unfinished = None;
    {
        let fast_path_ok = matches!(*path_or_blob, PathOrBlob::Path(ref p) if !is_s3_path(p))
            || (matches!(*path_or_blob, PathOrBlob::Blob(ref b)
                if b.offset.get() == 0 && !b.is_s3()
                    && !(b.store.get().is_some()
                        && matches!(b.store().expect("infallible: store present").data, store::Data::File(ref f)
                            if bun_core::kind_from_mode(f.mode()) == bun_core::FileKind::File))));
        if fast_path_ok && let Some(pathlike) = destination {
            let mut short_write = ShortWrite::NotStarted;
            if data.is_string() {
                let len = data.get_length(cx.global())?;
                if len < 256 * 1024 {
                    let str = data.to_bun_string(cx.global())?;
                    short_write = write_bytes_to_file_fast(cx.global(), pathlike, &str.to_utf8());
                }
            } else if let Some(buffer_view) = data.as_array_buffer(cx.global()) {
                if buffer_view.byte_len < 256 * 1024 {
                    short_write =
                        write_bytes_to_file_fast(cx.global(), pathlike, buffer_view.byte_slice());
                }
            }
            match short_write {
                ShortWrite::Settled(promise) => return Ok(promise),
                ShortWrite::NotStarted => {}
                #[cfg(not(windows))]
                ShortWrite::Unfinished(write) => unfinished = Some(write),
            }
        }
    }

    // if path_or_blob is a path, convert it into a file blob
    let mut destination_blob: Blob = match path_or_blob {
        PathOrBlob::Path(path) => {
            // What is written lies on the disk from then on, which is asked first.
            let new_blob = match is_held_at_source_path(path) {
                true => {
                    let empty = PathOrFileDescriptor::Path(PathLike::default());
                    let path = core::mem::replace(path, empty);
                    let store = bun_core::handle_oom(Store::init_file(path, None));
                    Blob::init_with_store(store)
                }
                false => try_find_or_create_file_from_path(path, cx.global())?,
            };
            if new_blob.store.get().is_none() {
                return Err(cx.global().throw_invalid_arguments(format_args!(
                    "Writing to an empty blob is not implemented yet"
                )));
            }
            new_blob
        }
        PathOrBlob::Blob(b) => {
            debug_assert!(b.store.get().is_some());
            b.dupe()
        }
    };

    #[cfg(not(windows))]
    if let Some(unfinished) = unfinished
        && let Some(destination) = destination_blob.store.get().clone()
    {
        return Ok(write_file::WriteFile::finish(destination, unfinished, cx));
    }

    // TODO: implement a writev() fast path
    let mut source_blob: Blob = 'brk: {
        // `Response` and `Request` both expose `get_body_value()` /
        // `get_body_readable_stream()`; one helper takes the
        // body-value pointer and a `get_stream` closure.
        let mut body_dispatch = |body_value: *mut webcore::body::Value,
                                 get_stream: &mut dyn FnMut() -> Option<ReadableStream>|
         -> JsResult<core::ops::ControlFlow<JSValue, Blob>> {
            use core::ops::ControlFlow;
            use webcore::body::Value as BodyValue;
            enum BodyTag {
                Use,
                Locked,
            }
            // `body_value` is `&mut Body::Value` from a live JS heap
            // Response/Request, held raw so every borrow below is
            // scoped and none spans the JS-running calls in the arms.
            // A stream someone holds a reader on, or has read from, is theirs.
            let existing = get_stream().or_else(|| {
                // SAFETY: scoped exclusive borrow; runs no JS.
                match unsafe { &mut *body_value } {
                    BodyValue::Locked(locked) => locked.readable.get(),
                    _ => None,
                }
            });
            if let Some(readable) = existing {
                if readable.is_locked(cx.global()) || readable.is_disturbed(cx.global()) {
                    return Ok(ControlFlow::Break(body_used_rejection(cx.global())));
                }
            }
            // A body that is all here (also behind an untouched `.body` stream) is written as a blob.
            // SAFETY: scoped exclusive borrow; runs no JS.
            unsafe { (*body_value).to_blob_if_possible() };
            // SAFETY: scoped exclusive borrow; ends before `use_()` below.
            let tag = match unsafe { &mut *body_value } {
                BodyValue::Error(err_ref) => {
                    let err_js = err_ref.to_js(cx.global());
                    // SAFETY: exclusive borrow scoped to the call; no other
                    // borrow of the body value is live.
                    let _ = unsafe { (*body_value).use_() };
                    return Ok(ControlFlow::Break(
                        JSPromise::rejected_promise(cx.global(), err_js).to_js(),
                    ));
                }
                BodyValue::Locked(locked) if !locked.has_consumer() => BodyTag::Locked,
                BodyValue::Locked(_) | BodyValue::Used => {
                    return Ok(ControlFlow::Break(body_used_rejection(cx.global())));
                }
                _ => BodyTag::Use,
            };
            match tag {
                BodyTag::Use => {
                    // SAFETY: exclusive borrow scoped to the call; `use_()` runs no JS.
                    Ok(ControlFlow::Continue(unsafe { (*body_value).use_() }))
                }
                BodyTag::Locked => {
                    if let Some(dest_store) = destination_blob.store()
                        && destination_blob.is_s3()
                    {
                        let dest_store = dest_store.clone();
                        let s3 = dest_store.data.as_s3();
                        let aws_options =
                            s3.get_credentials_with_options(options.extra_options, cx.global())?;
                        // SAFETY: exclusive borrow scoped to the call (may run JS).
                        let _ = unsafe { (*body_value).to_readable_stream(cx) }?;
                        let readable_opt = get_stream().or_else(|| {
                            // SAFETY: re-borrow after `to_readable_stream`.
                            let BodyValue::Locked(locked) = (unsafe { &mut *body_value }) else {
                                return None;
                            };
                            locked.readable.get()
                        });
                        if let Some(readable) = readable_opt {
                            if readable.is_disturbed(cx.global()) {
                                return Err(cx.global().throw_invalid_arguments(format_args!(
                                    "ReadableStream has already been used"
                                )));
                            }
                            return Ok(ControlFlow::Break(s3_client::upload_stream(
                                if options.extra_options.is_some() {
                                    aws_options.credentials.dupe()
                                } else {
                                    s3.get_credentials().clone()
                                },
                                s3.path(),
                                readable,
                                cx,
                                aws_options.options,
                                aws_options.acl,
                                aws_options.storage_class,
                                destination_blob.content_type_or_mime_type(),
                                aws_options.content_disposition.as_deref(),
                                aws_options.content_encoding.as_deref(),
                                None,
                                aws_options.request_payer,
                                None,
                            )));
                        }
                        return Err(cx.global().throw_invalid_arguments(format_args!(
                            "ReadableStream has already been used"
                        )));
                    }
                    // A body that is a stream, or that its producer can stream (fetch, the
                    // server, HTMLRewriter): pipe it into the file instead of collecting it in
                    // memory first. The stream also outlives the Response it came from.
                    let streamable = get_stream().is_some() || {
                        // SAFETY: scoped exclusive borrow; runs no JS.
                        let BodyValue::Locked(locked) = (unsafe { &mut *body_value }) else {
                            unreachable!()
                        };
                        locked.readable.has() || locked.body_source.is_some()
                    };
                    if streamable {
                        // SAFETY: exclusive borrow scoped to the call (may run JS).
                        let _ = unsafe { (*body_value).to_readable_stream(cx) }?;
                        let readable = get_stream().or_else(|| {
                            // SAFETY: re-borrow after `to_readable_stream`.
                            let BodyValue::Locked(locked) = (unsafe { &mut *body_value }) else {
                                return None;
                            };
                            locked.readable.get()
                        });
                        // SAFETY: scoped; `to_readable_stream` may have replaced the value.
                        let body = unsafe { &*body_value };
                        if let (Some(readable), BodyValue::Locked(_)) = (readable, body) {
                            let promise = destination_blob
                                .pipe_readable_stream_to_blob(cx, readable, &options)?;
                            // The destination could not be opened: the stream was not touched and
                            // is still the body's.
                            let failed = promise.as_any_promise().is_some_and(|p| {
                                matches!(p.status(), jsc::js_promise::Status::Rejected)
                            });
                            if !failed {
                                // SAFETY: scoped exclusive write; the stream now belongs to the sink.
                                unsafe { *body_value = BodyValue::Used };
                            }
                            return Ok(ControlFlow::Break(promise));
                        }
                        // The producer settled the body while the stream was being made.
                        // SAFETY: scoped borrows, as in the arms above.
                        match unsafe { &mut *body_value } {
                            BodyValue::Locked(_) => {}
                            BodyValue::Error(err) => {
                                let err_js = err.to_js(cx.global());
                                // SAFETY: `err` is not used after `to_js`, so this is the only
                                // live borrow of the value.
                                let _ = unsafe { (*body_value).use_() };
                                return Ok(ControlFlow::Break(
                                    JSPromise::rejected_promise(cx.global(), err_js).to_js(),
                                ));
                            }
                            // SAFETY: the match borrow ended with the pattern; no other borrow is live.
                            _ => return Ok(ControlFlow::Continue(unsafe { (*body_value).use_() })),
                        }
                    }
                    let task = Box::new(WriteFileWaitFromLockedValueTask {
                        global_this: bun_ptr::BackRef::new(cx.global()),
                        context: cx.context().id(),
                        // Move `destination_blob` by value into the task.
                        file_blob: core::mem::take(&mut destination_blob),
                        promise: jsc::JSPromiseStrong::init(cx.global()),
                        mkdirp_if_not_exists: options.mkdirp_if_not_exists.unwrap_or(true),
                    });
                    let promise = task.promise.value();
                    // SAFETY: re-borrow after the early-return paths.
                    let BodyValue::Locked(locked) = (unsafe { &mut *body_value }) else {
                        unreachable!()
                    };
                    locked.set_on_receive_value(webcore::body::OnReceiveValue::WriteFile(
                        task,
                        WriteFileWaitFromLockedValueTask::then,
                    ));
                    Ok(ControlFlow::Break(promise))
                }
            }
        };

        if let Some(response) = data.as_class_ref::<Response>() {
            let bv = std::ptr::from_mut(response.get_body_value());
            match body_dispatch(bv, &mut || response.get_body_readable_stream())? {
                core::ops::ControlFlow::Break(v) => return Ok(v),
                core::ops::ControlFlow::Continue(b) => break 'brk b,
            }
        }

        if let Some(request) = data.as_class_ref::<Request>() {
            let bv = std::ptr::from_mut(request.get_body_value());
            match body_dispatch(bv, &mut || request.get_body_readable_stream())? {
                core::ops::ControlFlow::Break(v) => return Ok(v),
                core::ops::ControlFlow::Continue(b) => break 'brk b,
            }
        }

        // Check for Archive - allows Bun.write() and S3 writes to accept Archive instances
        if let Some(archive) = data.as_class_ref::<Archive>() {
            if options.mode.is_none()
                && let Some(ready) = archive.as_ready_blob()
            {
                break 'brk ready.dupe();
            }
            return archive.write_to_blob(cx, destination_blob, &options);
        }

        if let Some(readable) = ReadableStream::from_js_direct(data) {
            if readable.is_locked(cx.global()) || readable.is_disturbed(cx.global()) {
                return Ok(body_used_rejection(cx.global()));
            }
            return destination_blob.pipe_readable_stream_to_blob(cx, readable, &options);
        }

        break 'brk match Blob::get::<false, false>(cx.global(), data) {
            Err(err @ jsc::JsError::OutOfMemory) => {
                return Ok(
                    JSPromise::rejected_promise_with_caught_exception(cx.global(), err)?.to_js(),
                );
            }
            blob => blob?,
        };
    };

    write_file_with_source_destination(cx, &mut source_blob, &mut destination_blob, &options)
}

/// Takes all of `stream` before `destination` is opened, which would empty it. `None`: the stream can't be taken.
fn write_whole_stream(
    destination: &Blob,
    cx: &bun_jsc::JsThread<'_>,
    mut stream: ReadableStream,
    options: &WriteFileOptions,
) -> JsResult<Option<JSValue>> {
    stream.extend_to_end_of_file();
    if let Some(content) = stream.to_any_blob(cx.global()) {
        let mut source = webcore::body::Value::from(content).use_();
        let mut destination = destination.dupe();
        // A stream doesn't change the mode of a file that exists.
        let options = WriteFileOptions {
            mode: None,
            ..*options
        };
        return write_file_with_source_destination(cx, &mut source, &mut destination, &options)
            .map(Some);
    }
    let source = stream.source();
    let Some(bytes) = source.bytes() else {
        return Ok(None);
    };
    if !stream.try_lock_native(cx.global()) {
        return Ok(None);
    }
    let task = Box::new(WriteFileWaitFromLockedValueTask {
        global_this: bun_ptr::BackRef::new(cx.global()),
        context: cx.context().id(),
        file_blob: destination.dupe(),
        promise: jsc::JSPromiseStrong::init(cx.global()),
        mkdirp_if_not_exists: options.mkdirp_if_not_exists.unwrap_or(true),
    });
    let promise = task.promise.value();
    bytes.collect_for(
        task,
        WriteFileWaitFromLockedValueTask::then,
        stream.value(),
        cx,
    );
    Ok(Some(promise))
}

fn validate_writable_blob<'a>(
    global_this: &JSGlobalObject,
    blob: &'a Blob,
) -> JsResult<&'a RefPtr<Store>> {
    check_file_permission(global_this, Scope::FileSystemWrite, blob)?;
    let Some(store) = blob.store.get() else {
        return Err(global_this.throw(format_args!("Cannot write to a detached Blob")));
    };
    if matches!(store.data, store::Data::Bytes(_)) {
        return Err(global_this.throw_invalid_arguments(format_args!(
            "Cannot write to a Blob backed by bytes, which are always read-only"
        )));
    }
    Ok(store)
}

fn check_file_path_permission(global: &JSGlobalObject, path: &PathLike<'_>) -> JsResult<()> {
    if permission::is_granted(Scope::FileSystemWrite, path.slice()) {
        return Ok(());
    }
    permission::check_path(global, Scope::FileSystemRead, path)
}

/// Calls the subscribers of a diagnostics channel, which can replace the store of `blob`.
fn check_file_permission(global: &JSGlobalObject, scope: Scope, blob: &Blob) -> JsResult<()> {
    if permission::is_enabled()
        && let Some(store) = blob.store.get().clone()
        && let store::Data::File(file) = &store.data
        && let PathOrFileDescriptor::Path(path) = &file.pathlike
    {
        permission::check_path(global, scope, path)?;
    }
    Ok(())
}

/// Parses the destination argument of `Bun.write` (shared by `Image.write`):
/// a path, a file descriptor, or a `Bun.file()` / S3 blob. A `Blob` that is
/// not backed by a file or S3 is rejected here; that is the precondition
/// [`write_file_internal`] relies on for a `PathOrBlob::Blob` destination.
pub(crate) fn write_destination_from_js(
    global_this: &JSGlobalObject,
    args: &mut jsc::ArgumentsSlice,
) -> JsResult<PathOrBlob> {
    let path_or_blob = PathOrBlob::from_js_no_copy(global_this, args)?;
    if let PathOrBlob::Blob(ref blob) = path_or_blob {
        validate_writable_blob(global_this, blob)?;
    }
    Ok(path_or_blob)
}

/// Applies a write-path `options.type` override to `blob`. Throws if the
/// value is not a string; an invalid blob type is silently ignored.
fn set_content_type_from_js(
    global_this: &JSGlobalObject,
    blob: &Blob,
    content_type: JSValue,
) -> JsResult<()> {
    if !content_type.is_string() {
        return Err(global_this.throw_invalid_argument_type("write", "options.type", "string"));
    }
    let content_type_str = content_type.to_utf8(global_this)?;
    let slice = content_type_str.slice();
    if is_valid_blob_type(slice) {
        blob.content_type_was_set.set(true);
        blob.content_type
            .set(match global_this.bun_vm().mime_type(slice) {
                Some(mime) => BlobContentType::from(mime),
                None => BlobContentType::from_lowercased(slice),
            });
    }
    Ok(())
}

/// `Bun.write(destination, input, options?)`
pub(crate) fn write(
    cx: &mut JsScope<'_>,
    destination: JsLocal<'_>,
    data: JsLocal<'_>,
    options: JsLocal<'_>,
) -> JsResult<JSValue> {
    let cx = cx.js_thread();
    let global_this = cx.global();
    let destination = destination.to_js();
    let mut args =
        jsc::ArgumentsSlice::init(global_this.bun_vm(), core::slice::from_ref(&destination));

    let mut path_or_blob = write_destination_from_js(global_this, &mut args)?;

    let options = (!options.is_undefined()).then(|| options.to_js());
    let own_options = match options {
        Some(options) if !options.is_null() => BunWriteOptions::from_js(global_this, options)?,
        _ => BunWriteOptions::default(),
    };
    let mode = match own_options.mode {
        Some(mode) => {
            let mode_int = mode as i64;
            if mode_int < 0 || mode_int > 0o777 {
                return Err(global_this.throw_range_error(
                    mode_int,
                    jsc::RangeErrorOptions {
                        field_name: b"mode",
                        min: 0,
                        max: 0o777,
                        msg: b"",
                    },
                ));
            }
            Some(mode_int as bun_sys::Mode)
        }
        None => None,
    };
    let written = write_file_internal(
        &cx,
        &mut path_or_blob,
        data.to_js(),
        WriteFileOptions {
            mkdirp_if_not_exists: own_options.create_path,
            extra_options: options,
            mode,
        },
    );
    if let Some(blob) = destination.as_class_ref::<Blob>() {
        forget_size_of_file(&blob);
    }
    written
}

/// The program writes to the file of `blob`, so the size that somebody has asked for is out of date. A page that is rewritten in place once
/// more would lose its end. A stream or body that was made of `blob` before keeps the old store, as it ends at that size.
fn forget_size_of_file(blob: &Blob) {
    let Some(store::Data::File(file)) = blob.store().map(|store| &store.data) else {
        return;
    };
    if blob.is_file_slice.get()
        || file.pathlike.is_fd()
        || (blob.size.get() == MAX_SIZE && file.seekable() != Some(true))
    {
        return;
    }
    let store = Store::init_file(file.pathlike.clone(), Some(file.mime_type.clone()));
    blob.store.set(Some(bun_core::handle_oom(store)));
    blob.size.set(MAX_SIZE);
}

const WRITE_PERMISSIONS: bun_sys::Mode = 0o664;

/// What became of a short write on the JS thread.
enum ShortWrite {
    /// The promise.
    Settled(JSValue),
    /// Nothing is written.
    NotStarted,
    /// The file has no room for the rest at the moment.
    #[cfg(not(windows))]
    Unfinished(write_file::Unfinished),
}

#[cfg(windows)]
fn write_bytes_to_file_fast(
    global_this: &JSGlobalObject,
    pathlike: &PathOrFileDescriptor,
    bytes: &[u8],
) -> ShortWrite {
    // `write_file_with_empty_source_to_destination` is synchronous too.
    (!bytes.is_empty())
        .then(|| write_file::WriteFile::start_small(pathlike, bytes, global_this))
        .flatten()
        .map_or(ShortWrite::NotStarted, ShortWrite::Settled)
}

#[cfg(not(windows))]
fn write_bytes_to_file_fast(
    global_this: &JSGlobalObject,
    pathlike: &PathOrFileDescriptor,
    bytes: &[u8],
) -> ShortWrite {
    let rejected = |err: bun_sys::Error| {
        let err_js = match pathlike {
            PathOrFileDescriptor::Fd(_) => err.to_js(global_this),
            PathOrFileDescriptor::Path(path) => err.with_path(path.slice()).to_js(global_this),
        };
        ShortWrite::Settled(JSPromise::rejected_promise(global_this, err_js).to_js())
    };
    let file = match pathlike {
        PathOrFileDescriptor::Fd(fd) => JobFd::Borrowed(*fd),
        PathOrFileDescriptor::Path(path) => {
            let mut file_path = bun_paths::Path::new();
            match bun_sys::File::open(
                path.slice_z(&mut file_path),
                // we deliberately don't use O_TRUNC here
                // it's a perf optimization
                bun_sys::O::WRONLY | bun_sys::O::CREAT | bun_sys::O::NONBLOCK,
                WRITE_PERMISSIONS,
            ) {
                Ok(file) => {
                    node::fs::note_opened_for_write(path.slice(), true);
                    JobFd::opened(file)
                }
                Err(err) if err.get_errno() == bun_sys::E::ENOENT => return ShortWrite::NotStarted,
                Err(err) => return rejected(err),
            }
        }
    };

    let mut written: usize = 0;
    let mut is_full = false;
    while written < bytes.len() {
        match bun_sys::write(file.get(), &bytes[written..]) {
            Ok(0) => break,
            Ok(wrote) => written += wrote,
            Err(err) if err.get_errno() == bun_sys::E::EAGAIN => {
                is_full = true;
                break;
            }
            Err(err) => return rejected(err),
        }
    }

    // we only truncate if it's a path
    // if it's a file descriptor, we assume they want manual control over that behavior
    if matches!(pathlike, PathOrFileDescriptor::Path(_)) {
        let _ = bun_sys::ftruncate(file.get(), i64::try_from(written).expect("int cast"));
    }

    if is_full {
        return ShortWrite::Unfinished(write_file::Unfinished {
            file,
            written,
            rest: bytes[written..].to_vec(),
        });
    }
    ShortWrite::Settled(JSPromise::resolved_promise_value(
        global_this,
        JSValue::js_number(written as f64),
    ))
}

// ──────────────────────────────────────────────────────────────────────────
// JSDOMFile constructor
// ──────────────────────────────────────────────────────────────────────────

bun_jsc::jsc_abi_extern! {
    #[allow(improper_ctypes)]
    safe fn Bun__createJSFile(global: &JSGlobalObject, blob: RefPtr<RefCountedBlob>) -> JSValue;
}

pub(super) fn create_file<'a>(heap: &JsHeap<'a>, blob: Blob) -> JsLocal<'a, bun_jsc::JSObject> {
    // SAFETY: allocating runs no JavaScript.
    let file = blob.into_file_js(unsafe { heap.global() });
    (JsLocal::new(heap, file).downcast()).expect("a File is an object")
}

// C++ side declares `extern "C" SYSV_ABI void* JSDOMFile__construct(...)` (JSDOMFile.cpp).
bun_jsc::jsc_host_abi! {
    #[unsafe(no_mangle)]
    pub unsafe fn JSDOMFile__construct(
        global_this: &JSGlobalObject,
        bits: JSValue,
        name: JSValue,
        options: JSValue,
    ) -> Option<RefPtr<RefCountedBlob>> {
        match jsdom_file_construct(global_this, bits, name, options) {
            Ok(b) => Some(b),
            Err(jsc::JsError::Thrown) => None,
            Err(jsc::JsError::Terminated) => {
                // A constructor runs beneath script: rethrow so the caller keeps unwinding.
                let _ = bun_jsc::Stopped.throw(global_this);
                None
            }
            Err(jsc::JsError::OutOfMemory) => {
                let _ = global_this.throw_out_of_memory();
                None
            }
        }
    }
}

pub(crate) fn jsdom_file_construct(
    global_this: &JSGlobalObject,
    bits: JSValue,
    name: JSValue,
    options: JSValue,
) -> JsResult<RefPtr<RefCountedBlob>> {
    jsc::mark_binding();

    let name = BunString::from_js(name, global_this)?;
    let blob = blob_from_parts(global_this, bits, options)?;
    // The store may be shared with the source blob (`dupe()`); never rename it.
    blob.name.set(name);

    let mut set_last_modified = false;

    if options.is_object() {
        // WebIDL dictionary member: only `undefined` / not-present falls
        // through to the Date.now() default. Any present value (including
        // `null`) goes through ToNumber, with NaN normalized to 0.
        if let Some(last_modified) = options.get(global_this, "lastModified")? {
            set_last_modified = true;
            let n = last_modified.to_number(global_this)?;
            blob.last_modified.set(if n.is_nan() { 0.0 } else { n });
        }
    }

    if !set_last_modified {
        // `lastModified` should be the current date in milliseconds if unspecified.
        blob.last_modified
            .set(bun_core::time::milli_timestamp() as f64);
    }

    blob.calculate_estimated_byte_size();
    blob.interface.set(BlobInterface::File);
    Ok(Blob::new(blob))
}

// ──────────────────────────────────────────────────────────────────────────
// estimatedSize / constructBunFile / findOrCreateFileFromPath
// ──────────────────────────────────────────────────────────────────────────

// `calculate_estimated_byte_size` / `estimated_size`: canonical impls live
// later in this file (near `dupe`/`into_js`). Duplicates removed here.

impl<'a> BlobOrBuildArtifact<'a> {
    pub(crate) fn blob(self) -> &'a Blob {
        match self {
            Self::Blob(blob) => blob,
            Self::BuildArtifact(artifact) => &artifact.blob,
        }
    }
}

pub(crate) fn file(
    cx: &mut JsScope<'_>,
    path: JsLocal<'_>,
    options: JsLocal<'_>,
) -> JsResult<JSValue> {
    let global_object = cx.global();
    // SAFETY: bun_vm() never returns null for a Bun-owned global.
    let vm = global_object.bun_vm();
    let path = path.to_js();
    let mut args = jsc::ArgumentsSlice::init(vm, core::slice::from_ref(&path));

    let Some(mut path) = PathOrFileDescriptor::from_js(global_object, &mut args)? else {
        return Err(global_object.throw_invalid_arguments(format_args!(
            "Expected file path string or file descriptor"
        )));
    };
    let options = (!options.is_undefined()).then(|| options.to_js());

    if let PathOrFileDescriptor::Path(ref p) = path {
        if p.as_written().starts_with(b"s3://") {
            // The clone owns a copy of a buffer's bytes; `path` unpins at scope exit.
            return bun_removable_features::call_removable_or!(
                S3Client,
                Throw,
                { Err(throw_for_removed_s3_client(global_object)) },
                construct_s3_file,
                global_object,
                p.clone(),
                options
            );
        }
    }

    if let PathOrFileDescriptor::Path(path) = &path {
        check_file_path_permission(global_object, path)?;
    }

    let blob = Blob::find_or_create_file_from_path(&mut path, global_object, false);

    if let Some(options) = options {
        BunFileOptions::from_js(global_object, options, |options| {
            let file_type = match options.r#type {
                BlobType::Text(text) => Some(text).filter(|text| !text.is_empty()),
                BlobType::StringObject(text) => Some(text),
                BlobType::Ignored(_) => None,
            };
            if let Some(file_type) = file_type {
                let str = file_type.to_utf8();
                let slice = str.slice();
                if is_valid_blob_type(slice) {
                    blob.content_type_was_set.set(true);
                    blob.content_type.set(match vm.mime_type(slice) {
                        Some(mime) => BlobContentType::from(mime),
                        None => BlobContentType::from_lowercased(slice),
                    });
                }
            }
            if let Some(n) = options.last_modified {
                blob.last_modified.set(if n.is_nan() { 0.0 } else { n });
            }
            Ok(())
        })?;
    }

    Ok(blob.into_js(global_object))
}

// `find_or_create_file_from_path`: canonical impl lives later in this file
// (runtime `check_s3: bool` form). Const-generic duplicate removed here.

fn throw_for_removed_s3_client(global_this: &JSGlobalObject) -> jsc::JsError {
    crate::removed_feature::throw_for_removed_feature(
        global_this,
        bun_removable_features::Feature::S3Client,
    )
}

#[inline(never)]
fn construct_s3_file(
    global_object: &JSGlobalObject,
    path: PathLike<'static>,
    options: Option<JSValue>,
) -> JsResult<JSValue> {
    S3File::construct_internal_js(global_object, path, options)
}

#[inline(never)]
fn find_or_create_s3_file(
    path_or_fd: &mut PathOrFileDescriptor<'static>,
    global_this: &JSGlobalObject,
) -> Blob {
    Blob::find_or_create_file_from_path(path_or_fd, global_this, true)
}

/// Whether the executable holds a file for `path`, which names a place on the disk of the build and not one inside the executable.
fn is_held_at_source_path(path: &PathOrFileDescriptor<'static>) -> bool {
    let PathOrFileDescriptor::Path(path) = path else {
        return false;
    };
    !bun_standalone_graph::is_bun_standalone_file_path(path.slice())
        && bun_standalone_graph::Graph::get_ref()
            .is_some_and(|graph| graph.find_data(path.slice()).is_some())
}

fn is_s3_path(path: &PathOrFileDescriptor<'_>) -> bool {
    matches!(path, PathOrFileDescriptor::Path(path) if path.as_written().starts_with(b"s3://"))
}

/// `find_or_create_file_from_path` with `check_s3`.
#[inline(always)]
fn try_find_or_create_file_from_path(
    path_or_fd: &mut PathOrFileDescriptor<'static>,
    global_this: &JSGlobalObject,
) -> JsResult<Blob> {
    if !is_s3_path(path_or_fd) {
        return Ok(Blob::find_or_create_file_from_path(
            path_or_fd,
            global_this,
            false,
        ));
    }
    Ok(bun_removable_features::call_removable_or!(
        S3Client,
        Throw,
        { return Err(throw_for_removed_s3_client(global_this)) },
        find_or_create_s3_file,
        path_or_fd,
        global_this
    ))
}

// ──────────────────────────────────────────────────────────────────────────
// getStream / toStreamWithOffset / lifetimeWrap / accessor host fns
// ──────────────────────────────────────────────────────────────────────────

// The `Lifetime` collapses to a
// captured constant inside `JSPromise::wrap`'s `FnOnce(&JSGlobalObject)`, so
// no dedicated wrap helper is needed at each call site.

// ──────────────────────────────────────────────────────────────────────────
// S3BlobDownloadTask
// ──────────────────────────────────────────────────────────────────────────

struct S3BlobDownloadTask {
    pub(crate) blob: Blob,
    /// JSC_BORROW: the global outlives the task; `BackRef` so the deref is safe.
    pub global_this: bun_ptr::BackRef<JSGlobalObject>,
    pub(crate) promise: jsc::JSPromiseStrong,
    pub(crate) handler: S3ReadHandler,
}

type S3ReadHandler = fn(&Blob, &JSGlobalObject, &RefPtr<Store>) -> JSValue;

impl S3BlobDownloadTask {
    fn on_s3_download_resolved(&mut self, result: S3DownloadResult) -> JsResult<()> {
        let global = self.global_this.get();
        match result {
            S3DownloadResult::Success(response) => {
                let store = Store::init(response.body.list);
                self.blob.detach();
                let value = JSPromise::wrap(global, |g| Ok((self.handler)(&self.blob, g, &store)))?;
                self.promise.resolve(global, value)?;
            }
            S3DownloadResult::NotFound(err) | S3DownloadResult::Failure(err) => {
                let path = self.blob.store().and_then(|s| s.get_path());
                let promise = self.promise.get();
                let value = crate::webcore::s3::client::error_jsc::s3_error_to_js_with_async_stack(
                    &err, global, path, promise,
                );
                self.promise.reject(global, Ok(value))?;
            }
        }
        Ok(())
    }

    pub(crate) fn init(
        cx: &bun_jsc::JsThread<'_>,
        blob: &Blob,
        handler: S3ReadHandler,
    ) -> JsResult<JSValue> {
        // The callback may read this.blob.content_type, which is heap-owned by the
        // source JS Blob and freed on finalize(). Take an owning dupe so the task
        // outliving the source can't dangle.
        let mut this = S3BlobDownloadTask {
            global_this: bun_ptr::BackRef::new(cx.global()),
            blob: Blob::dupe(blob),
            promise: jsc::JSPromiseStrong::init(cx.global()),
            handler,
        };
        let promise = this.promise.value();
        let callback =
            Box::new(move |result: S3DownloadResult<'_>| this.on_s3_download_resolved(result));
        let Some(store::Data::S3(s3_store)) = blob.store().map(|store| &store.data) else {
            unreachable!("S3BlobDownloadTask::init on non-S3 blob")
        };
        let credentials = s3_store.get_credentials();
        let path = s3_store.path();

        if blob.offset.get() > 0 {
            let len: Option<usize> = if blob.size.get() != MAX_SIZE {
                Some(usize::lossless_from(blob.size.get()))
            } else {
                None
            };
            let offset: usize = usize::lossless_from(blob.offset.get());
            crate::webcore::__s3_client::download_slice(
                credentials,
                cx.context(),
                path,
                offset,
                len,
                callback,
                s3_store.request_payer,
            )?;
        } else if blob.size.get() == MAX_SIZE {
            crate::webcore::__s3_client::download(
                credentials,
                cx.context(),
                path,
                callback,
                s3_store.request_payer,
            )?;
        } else {
            let len: usize = usize::lossless_from(blob.size.get());
            let offset: usize = usize::lossless_from(blob.offset.get());
            crate::webcore::__s3_client::download_slice(
                credentials,
                cx.context(),
                path,
                offset,
                Some(len),
                callback,
                s3_store.request_payer,
            )?;
        }
        Ok(promise)
    }
}

// ──────────────────────────────────────────────────────────────────────────
// doWrite / doUnlink / getExists
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// getSliceFrom / getSlice / type/name/lastModified/size getters
// ──────────────────────────────────────────────────────────────────────────

#[unsafe(no_mangle)]
pub(crate) extern "C" fn Bun__Blob__getSizeForBindings(this: &RefCountedBlob) -> u64 {
    this.get_size_for_bindings()
}

/// What [`Blob__sharedView`] found in a value.
#[repr(u8)] // C++: `BlobBytes` (blob.h)
pub(crate) enum BlobBytes {
    /// The value holds no Blob.
    NotABlob = 0,
    InMemory = 1,
    /// A file- or S3-backed Blob, which has to be read first.
    NotInMemory = 2,
}

/// Borrows the bytes of the Blob that `value` holds: a Blob, or a `Bun.build()` output. Writes `ptr` and `len` only for [`BlobBytes::InMemory`].
#[unsafe(no_mangle)]
pub(crate) extern "C" fn Blob__sharedView(
    value: JSValue,
    ptr: &mut *const u8,
    len: &mut usize,
) -> BlobBytes {
    let Some(blob) = value.as_class_ref::<Blob>() else {
        return BlobBytes::NotABlob;
    };
    let Some(view) = blob.in_memory_view() else {
        return BlobBytes::NotInMemory;
    };
    *ptr = view.as_ptr();
    *len = view.len();
    BlobBytes::InMemory
}

fn from_bytes(bytes: &[u8]) -> bun_ptr::RefPtr<crate::webcore::blob::RefCountedBlob> {
    if bytes.is_empty() {
        return Blob::new(Blob::default());
    }
    let store = Store::init(bytes.to_vec());
    Blob::new(Blob::init_with_store(store))
}

/// Same as [`from_bytes`] but stamps content_type with a copy of `mime`.
// HOST_EXPORT(Blob__fromBytesWithType, c)
pub(crate) fn from_bytes_with_type(
    bytes: &[u8],
    mime: bun_core::CStrRef<'_>,
) -> bun_ptr::RefPtr<crate::webcore::blob::RefCountedBlob> {
    let blob = from_bytes(bytes);
    let mime_slice = mime.to_cstr().to_bytes();
    if !mime_slice.is_empty() {
        blob.content_type.set(BlobContentType::owned(mime_slice));
        blob.content_type_was_set.set(true);
    }
    blob
}

/// Adopts an mmap'd region — no copy. The Blob's store unmaps it when dropped.
///
/// # Safety
/// `[ptr, ptr+len)` must be a valid page-aligned mmap'd region whose ownership
/// is transferred to the returned Blob.
#[unsafe(no_mangle)]
pub(crate) unsafe extern "C" fn Blob__fromMmapWithType(
    ptr: *mut u8,
    len: usize,
    mime: CStrRef<'_>,
) -> RefPtr<RefCountedBlob> {
    #[cfg(not(unix))]
    {
        // Windows Chrome backend never calls this; if it ever does, fall back to copying.
        // SAFETY: forwarded from caller's contract.
        let bytes = unsafe { bun_core::ffi::slice(ptr, len) };
        return from_bytes_with_type(bytes, mime);
    }
    #[cfg(unix)]
    {
        // SAFETY: caller (C++ WebKit screenshot path) guarantees `[ptr, ptr+len)`
        // is a valid page-aligned mmap'd region we now own.
        let bytes = unsafe {
            let bytes = NonNull::slice_from_raw_parts(NonNull::new_unchecked(ptr), len);
            store::Bytes::from_mapping(bun_sys::Mmap::from_raw(bytes))
        };
        let store = RefPtr::new(Store::new(
            store::Data::Bytes(bytes),
            bun_http_types::MimeType::NONE,
        ));
        let blob = Blob::init_with_store(store);
        let mime_slice = mime.to_cstr().to_bytes();
        if !mime_slice.is_empty() {
            blob.content_type.set(BlobContentType::owned(mime_slice));
            blob.content_type_was_set.set(true);
        }
        Blob::new(blob)
    }
}

#[inline]
fn stat_to_js_mtime(stat: &bun_sys::Stat) -> jsc::JSTimeType {
    let mtime = bun_sys::stat_mtime(stat);
    jsc::to_js_time(mtime.sec as isize, mtime.nsec as isize)
}

/// Window clamp shared by the `resolve_size`/`resolved_size` arms: only an
/// unknown (`MAX_SIZE`) size resolves to the store's remainder; a concrete
/// size (a slice's window) is authoritative, clamped so a bogus or stale
/// value can't report past the end of the backing store.
fn window_size(current: SizeType, available: SizeType) -> SizeType {
    if current == MAX_SIZE {
        available
    } else {
        current.min(available)
    }
}

/// Where the file of `blob` is read from, and how much of it: `MAX_SIZE` for all that there is. The `size` of a whole file is not that: it
/// is what the file had when somebody asked.
pub(crate) fn part_of_file(blob: &Blob) -> (SizeType, SizeType) {
    let (offset, size) = (blob.offset.get(), blob.size.get());
    match blob.is_file_slice.get() {
        true if blob.ends_like_stream.get() => (offset, size.min(blob.asked_size.get())),
        true => (offset, size),
        false => (0, MAX_SIZE),
    }
}

/// Whether `blob` is a slice for what copies the file or passes it on: `Bun.write()` and the stdin of a child. The end of a stream is no end
/// for them, as a file that has grown would be cut off without an error.
pub(crate) fn is_slice_of_its_own(blob: &Blob) -> bool {
    blob.is_file_slice.get() && (!blob.ends_like_stream.get() || blob.asked_size.get() != MAX_SIZE)
}

/// `part_of_file` for what copies `blob` or passes it on: a slice to its own end, or all of the file.
pub(crate) fn part_to_copy(blob: &Blob) -> (SizeType, SizeType) {
    match is_slice_of_its_own(blob) {
        true => (blob.offset.get(), blob.size.get()),
        false => (0, MAX_SIZE),
    }
}

/// Takes the end of a stream off `blob`, for what passes a file on: what is left is `part_to_copy`.
pub(crate) fn read_to_its_end(blob: &Blob) {
    let (_, size) = part_to_copy(blob);
    blob.is_file_slice.set(is_slice_of_its_own(blob));
    blob.size.set(size);
    blob.asked_size.set(MAX_SIZE);
    blob.ends_like_stream.set(false);
}

/// Where a stream of `blob` ends: not behind the size that somebody has asked for. It may be the `Content-Length`, and what is appended later
/// can be made of what the stream has given, as when HTMLRewriter rewrites a file in place. A whole file that was empty or missing then may have
/// some bytes by now, and the stream ends there. Those in /proc always say 0, which is no end.
pub(crate) fn part_of_stream(blob: &Blob) -> SizeType {
    if knows_size(blob) && blob.size.get() == 0 {
        return (size_on_disk(blob).filter(|&size| size > 0)).unwrap_or(MAX_SIZE);
    }
    part_of_pipe(blob).min(blob.asked_size.get())
}

/// How much of `blob` is read if its file is a pipe by now, whose end may never come: no more than the file had when somebody asked. Of a
/// slice it's its own end.
pub(crate) fn part_of_pipe(blob: &Blob) -> SizeType {
    let was_regular =
        (blob.store()).is_some_and(|store| bun_sys::is_regular_file(store.data.as_file().mode()));
    match was_regular || is_slice_of_its_own(blob) {
        true => blob.size.get(),
        false => part_of_file(blob).1,
    }
}

/// Whether the size of `blob` is the answer: somebody has asked for it, and it's not a slice of a file, which may have changed.
#[inline]
fn knows_size(blob: &Blob) -> bool {
    blob.size.get() != MAX_SIZE && !blob.is_file_slice.get()
}

// Not inlined, so that `get_size` has no registers to save.
#[inline(never)]
fn ask_for_size(blob: &Blob) -> f64 {
    if blob.size.get() == MAX_SIZE {
        if blob.is_s3() {
            return f64::NAN;
        }
        update_file_stat(blob);
        blob.resolve_size();
        if blob.size.get() == MAX_SIZE && blob.store.get().is_some() {
            return f64::INFINITY;
        } else if blob.size.get() == 0
            && let Some(store) = blob.store()
            && let store::Data::File(file) = &store.data
            && !file.seekable().unwrap_or(true)
            && file.max_size() == MAX_SIZE
        {
            return f64::INFINITY;
        }
    } else if let Some(size) = size_of_part(blob) {
        return size;
    }
    blob.size.get() as f64
}

/// The `size` of a slice of a file, or `None` if `blob` is something else. A slice only knows what it was asked for, and the file may
/// have changed since the last time.
fn size_of_part(blob: &Blob) -> Option<f64> {
    if !blob.is_file_slice.get() {
        return None;
    }
    let (offset, size) = (blob.offset.get(), blob.size.get());
    let available = match stat_file(blob.store()?.data.as_file()) {
        Ok(stat) => size_of_regular_file(&stat).map(|size| size.saturating_sub(offset)),
        Err(_) => Some(0),
    };
    Some(match available {
        Some(available) => size.min(available) as f64,
        None if is_open_ended(blob) => f64::INFINITY,
        None => size as f64,
    })
}

/// Whether a slice of a file has no end of its own.
fn is_open_ended(slice: &Blob) -> bool {
    slice.offset.get().saturating_add(slice.size.get()) >= MAX_SIZE
}

/// What a child process reads for a slice of a file. Not the file itself, whose position is not where every program starts to read.
pub(crate) enum PartForChild {
    Bytes(Vec<u8>),
    /// A pipe, whose next byte is the first of the slice.
    Pipe(bun_sys::File),
    Stream,
}

/// `None` unless `blob` is a slice of a file. Only a synchronous call reads it here.
pub(crate) fn part_for_child(
    blob: &Blob,
    flavor: crate::node::types::Flavor,
) -> Option<bun_sys::Result<PartForChild>> {
    use crate::node::types::Flavor;
    if !is_slice_of_its_own(blob) {
        return None;
    }
    let file = blob.store()?.data.as_file();
    let stat = match stat_file(file) {
        Ok(stat) => stat,
        Err(err) => {
            return Some(Err(match &file.pathlike {
                PathOrFileDescriptor::Path(path) => err.with_path(path.slice()),
                PathOrFileDescriptor::Fd(fd) => err.with_fd(*fd),
            }));
        }
    };
    let (offset, size) = (blob.offset.get(), blob.size.get());
    if size == 0 {
        return Some(Ok(PartForChild::Bytes(Vec::new())));
    }
    if flavor == Flavor::Async {
        return Some(check_readable(&file.pathlike, &stat).map(|()| PartForChild::Stream));
    }
    if let Some(size_of_file) = size_of_regular_file(&stat) {
        let read = match &file.pathlike {
            // A file that reports no size, as in /proc, is read to its end.
            PathOrFileDescriptor::Fd(fd) if size_of_file > 0 => {
                read_at(*fd, offset, size.min(size_of_file.saturating_sub(offset)))
            }
            pathlike => read_part(pathlike.clone(), offset, size),
        };
        return Some(read.map(PartForChild::Bytes));
    }
    // A pipe cannot seek.
    Some(if is_open_ended(blob) {
        pipe_behind(file, offset).map(PartForChild::Pipe)
    } else {
        read_part(file.pathlike.clone(), 0, offset + size).map(|mut bytes| {
            bytes.drain(..bytes.len().min(offset as usize));
            PartForChild::Bytes(bytes)
        })
    })
}

/// The child runs while its stdin is read, and would take an error for the end. Opening a FIFO here would let its writer go on.
fn check_readable(file: &PathOrFileDescriptor, stat: &bun_sys::Stat) -> bun_sys::Result<()> {
    let is_folder = bun_sys::S::ISDIR(stat.st_mode as _);
    let folder_error = || bun_sys::Error::from_code(bun_sys::E::EISDIR, bun_sys::Tag::read);
    match file {
        PathOrFileDescriptor::Fd(fd) if is_folder => Err(folder_error().with_fd(*fd)),
        PathOrFileDescriptor::Path(path) if is_folder => {
            Err(folder_error().with_path(path.slice()))
        }
        PathOrFileDescriptor::Path(path) if bun_sys::S::ISREG(stat.st_mode as _) => {
            let flags = bun_sys::O::RDONLY | bun_sys::O::CLOEXEC;
            bun_sys::File::open(path.slice_z(&mut bun_paths::Path::new()), flags, 0)
                .map(drop)
                .map_err(|err| err.with_path(path.slice()))
        }
        _ => Ok(()),
    }
}

fn read_part(
    path: PathOrFileDescriptor<'static>,
    offset: SizeType,
    size: SizeType,
) -> bun_sys::Result<Vec<u8>> {
    use crate::node::fs;
    let args = fs::args::ReadFile {
        encoding: crate::node::types::Encoding::Buffer,
        path,
        extent: fs::args::ReadFileExtent::Part {
            offset,
            max_size: size,
        },
        ..Default::default()
    };
    let read = fs::NodeFS::default().read_file(&args, fs::Flavor::Sync)?;
    Ok(read.slice().to_vec())
}

/// Leaves the position of `fd` as it is.
fn read_at(fd: Fd, offset: SizeType, size: SizeType) -> bun_sys::Result<Vec<u8>> {
    let size = size as usize;
    let mut bytes = Vec::new();
    if bytes.try_reserve_exact(size).is_err() {
        return Err(bun_sys::Error::oom().with_fd(fd));
    }
    while bytes.len() < size {
        let (position, rest) = (offset as i64 + bytes.len() as i64, size - bytes.len());
        let count = bun_core::vec::append_with(&mut bytes, rest, |spare| {
            bun_sys::pread_buf(fd, spare, position)
        })?;
        if count == 0 {
            break;
        }
    }
    Ok(bytes)
}

/// Reads and drops the first `count` bytes. The writer may never close the pipe, so the child gets it and not its bytes.
fn pipe_behind(file: &store::File, count: SizeType) -> bun_sys::Result<bun_sys::File> {
    let pipe = match &file.pathlike {
        PathOrFileDescriptor::Fd(fd) => bun_sys::File::from_fd(bun_sys::dup(*fd)?),
        PathOrFileDescriptor::Path(path) => {
            let mut buf = bun_paths::Path::new();
            let flags = bun_sys::O::RDONLY | bun_sys::O::CLOEXEC;
            bun_sys::File::open(path.slice_z(&mut buf), flags, 0)
                .map_err(|err| err.with_path(path.slice()))?
        }
    };
    if count > 0 {
        read_part(PathOrFileDescriptor::Fd(pipe.fd()), 0, count)?;
    }
    Ok(pipe)
}

/// The end that a negative index of `slice` counts from, if `blob` is a file on disk with a size.
pub(crate) fn size_on_disk(blob: &Blob) -> Option<SizeType> {
    let store::Data::File(file) = &blob.store.get().as_ref()?.data else {
        return None;
    };
    let size = size_of_regular_file(&stat_file(file).ok()?)?;
    Some(match blob.is_file_slice.get() {
        true => window_size(blob.size.get(), size.saturating_sub(blob.offset.get())),
        false => size,
    })
}

/// Whether `file` can be opened for writing and holds something that this would lose.
fn has_content_to_lose(file: &PathOrFileDescriptor) -> bool {
    let PathOrFileDescriptor::Path(path) = file else {
        return true;
    };
    let mut buf = bun_paths::Path::new();
    let path = path.slice_z(&mut buf);
    let has_content = |stat: bun_sys::Result<bun_sys::Stat>| {
        stat.is_ok_and(|stat| size_of_regular_file(&stat).is_some_and(|size| size > 0))
    };
    // The reader of a pipe would see its end when this closes it again.
    if !has_content(bun_sys::stat(path)) {
        return false;
    }
    let flags = bun_sys::O::WRONLY | bun_sys::O::NONBLOCK | bun_sys::O::CLOEXEC;
    has_content(bun_sys::File::open(path, flags, 0).and_then(|file| file.stat()))
}

fn is_same_regular_file(a: &bun_sys::Stat, b: bun_sys::Result<bun_sys::Stat>) -> bool {
    bun_sys::S::ISREG(a.st_mode as _)
        && !matches!(a.st_ino, 0 | u64::MAX)
        && b.is_ok_and(|b| (a.st_dev, a.st_ino) == (b.st_dev, b.st_ino))
}

pub(crate) fn stat_file(file: &store::File) -> bun_sys::Result<bun_sys::Stat> {
    match &file.pathlike {
        PathOrFileDescriptor::Path(path) => {
            if permission::refuses(Scope::FileSystemRead, path.slice()) {
                return Err(bun_sys::Error::from_code(
                    bun_sys::E::EACCES,
                    bun_sys::Tag::stat,
                ));
            }
            bun_sys::stat(path.slice_z(&mut bun_paths::Path::new()))
        }
        PathOrFileDescriptor::Fd(fd) => bun_sys::fstat(*fd),
    }
}

/// Some systems report the unread bytes of a pipe as its size.
fn size_of_regular_file(stat: &bun_sys::Stat) -> Option<SizeType> {
    bun_sys::S::ISREG(stat.st_mode as _).then(|| stat.st_size.max(0) as SizeType)
}

/// The store of a `Bun.file()` that the program keeps only knows what the file had when somebody looked at it first.
fn update_file_stat(blob: &Blob) {
    if let Some(store::Data::File(file)) = blob.store().map(|store| &store.data)
        && file.seekable() == Some(true)
    {
        resolve_file_stat(file);
    }
}

/// resolve file stat like size, last_modified
fn resolve_file_stat(file: &store::File) {
    // the file may not exist yet. That's okay.
    let Ok(stat) = stat_file(file) else { return };
    let max_size = if bun_sys::S::ISREG(stat.st_mode as _) || stat.st_size > 0 {
        ((stat.st_size.max(0)) as u64) as SizeType
    } else {
        MAX_SIZE
    };
    file.set_stat(stat.st_mode as bun_sys::Mode, max_size);
    file.set_last_modified(stat_to_js_mtime(&stat));
}

/// Whether a second Blob over `store` reads the same bytes from the start.
/// Memory and S3 do. A path does when it names a regular file (each read
/// opens it again); it is stat'd here if that is not yet known. A file
/// descriptor never does: its offset, and for a pipe its bytes, are shared.
pub(crate) fn store_reads_repeatably(store: &RefPtr<Store>) -> bool {
    match &store.data {
        store::Data::Bytes(_) | store::Data::S3(_) => true,
        store::Data::File(file) => {
            if file.pathlike.is_fd() {
                return false;
            }
            if file.seekable().is_none() {
                resolve_file_stat(file);
            }
            file.seekable() != Some(false)
        }
    }
}

/// Whether two Blobs over `store` would compete for its bytes (an fd, a pipe, a terminal). A directory or a closed fd has none: each Blob fails when read.
pub(crate) fn store_yields_bytes_once(store: &RefPtr<Store>) -> bool {
    let store::Data::File(file) = &store.data else {
        return false;
    };
    let is_fd = file.pathlike.is_fd();
    // What the tee of an fd does next, so this costs no extra `fstat`.
    if is_fd && file.seekable().is_none() {
        resolve_file_stat(file);
    }
    let mode = if file.seekable().is_some() {
        Some(file.mode())
    } else if let PathOrFileDescriptor::Path(path) = &file.pathlike {
        // Not `resolve_file_stat`: the `Bun.file()` sharing `store` answers from what that caches.
        if file.mode_seen_by_clone().is_none() {
            let mut buffer = bun_paths::Path::new();
            if let bun_sys::Result::Ok(stat) = bun_sys::stat(path.slice_z(&mut buffer)) {
                file.set_mode_seen_by_clone(stat.st_mode as bun_sys::Mode);
            }
        }
        file.mode_seen_by_clone()
    } else {
        None
    };
    mode.is_some_and(|mode| !bun_sys::S::ISDIR(mode) && (is_fd || !bun_sys::S::ISREG(mode)))
}

// ──────────────────────────────────────────────────────────────────────────
// toString / toJSON / toFormData / toArrayBuffer{View}
// ──────────────────────────────────────────────────────────────────────────

/// `None`: unknown.
fn could_be_all_ascii(blob: &Blob) -> Option<bool> {
    blob.is_all_ascii()
        .or_else(|| blob.store().and_then(|s| s.is_all_ascii.get()))
}

/// The synthetic allocation limit does not apply to `ArrayBuffer`.
fn is_over_allocation_limit<const TYPED_ARRAY_VIEW: jsc::JSType>(len: usize) -> bool {
    TYPED_ARRAY_VIEW != jsc::JSType::ArrayBuffer
        && len > jsc::virtual_machine::synthetic_allocation_limit()
}

enum Text<'a> {
    Decoded(JSValue),
    Latin1(Vec<u8>),
    Utf16(Vec<u16>),
    /// Without its BOM.
    Ascii(&'a [u8]),
}

/// `IN_STORE`: what the scan finds holds for the next read too.
fn decode_text<'a, const IN_STORE: bool>(
    blob: &Blob,
    global: &JSGlobalObject,
    raw_bytes: &'a [u8],
) -> JsResult<Text<'a>> {
    let (bom, buf) = strings::BOM::detect_and_split(raw_bytes);
    if buf.is_empty() {
        return Ok(Text::Decoded(JSValue::js_empty_string(global)));
    }
    if bom == Some(strings::BOM::Utf16Le) {
        let string = BunString::clone_utf16_bytes(buf);
        return string.into_js(global).map(Text::Decoded);
    }
    if could_be_all_ascii(blob) == Some(true) {
        return Ok(Text::Ascii(buf));
    }
    let text = match strings::decode_utf8_alloc(buf, false) {
        Ok(strings::DecodedUtf8::Ascii) => Text::Ascii(buf),
        Ok(strings::DecodedUtf8::Latin1(latin1)) => Text::Latin1(latin1),
        Ok(strings::DecodedUtf8::Utf16(utf16)) => Text::Utf16(utf16),
        Err(_) => return Err(bun_string_jsc::throw_utf16_transcode_failure(global, buf)),
    };
    if IN_STORE {
        blob.set_is_ascii_flag(bom.is_none() && matches!(text, Text::Ascii(_)));
    }
    Ok(text)
}

// Marker types for static fn dispatch through do_read_file/do_read_from_s3.
// Each implements `ReadFileToJs` so a plain fn-pointer monomorphizes per `*WithBytes` body.
pub(crate) struct ToStringWithBytesFn;
pub(crate) struct ToJsonWithBytesFn;
pub(crate) struct ToArrayBufferViewWithBytesFn<const TYPED_ARRAY_VIEW: jsc::JSType>;
pub(crate) struct ToFormDataWithBytesFn;

impl read_file::ReadFileToJs for ToStringWithBytesFn {
    fn from_owned(b: &Blob, g: &JSGlobalObject, by: Box<[u8]>) -> JsResult<JSValue> {
        match decode_text::<false>(b, g, &by)? {
            Text::Decoded(value) => Ok(value),
            Text::Latin1(external) => {
                drop(by);
                bun_string_jsc::owned_latin1_into_js(g, external)
            }
            Text::Utf16(external) => {
                drop(by);
                bun_string_jsc::owned_utf16_into_js(g, external)
            }
            // An external string can't start past a BOM.
            Text::Ascii(buf) if buf.len() != by.len() => BunString::clone_latin1(buf).into_js(g),
            Text::Ascii(_) => bun_string_jsc::owned_latin1_into_js(g, by.into_vec()),
        }
    }
    fn from_store(b: &Blob, g: &JSGlobalObject, store: &RefPtr<Store>) -> JsResult<JSValue> {
        match decode_text::<true>(b, g, store.shared_view())? {
            Text::Decoded(value) => Ok(value),
            Text::Latin1(external) => bun_string_jsc::owned_latin1_into_js(g, external),
            Text::Utf16(external) => bun_string_jsc::owned_utf16_into_js(g, external),
            // SAFETY: `buf` is a subslice of the bytes that `store` owns, which are moved or written only at refcount one.
            Text::Ascii(buf) => unsafe { EncodedSlice::latin1(buf).external(g, store.clone()) },
        }
    }
}
impl read_file::ReadFileToJs for ToJsonWithBytesFn {
    fn from_owned(b: &Blob, g: &JSGlobalObject, by: Box<[u8]>) -> JsResult<JSValue> {
        b.to_json_with_bytes(g, &by)
    }
    fn from_store(b: &Blob, g: &JSGlobalObject, store: &RefPtr<Store>) -> JsResult<JSValue> {
        b.to_json_with_bytes(g, store.shared_view())
    }
}
impl<const TYPED_ARRAY_VIEW: jsc::JSType> read_file::ReadFileToJs
    for ToArrayBufferViewWithBytesFn<TYPED_ARRAY_VIEW>
{
    fn from_owned(_: &Blob, g: &JSGlobalObject, by: Box<[u8]>) -> JsResult<JSValue> {
        if is_over_allocation_limit::<TYPED_ARRAY_VIEW>(by.len()) {
            return Err(g.throw_out_of_memory());
        }
        jsc::ArrayBuffer::from_default_allocator(g, TYPED_ARRAY_VIEW, by.into_vec())
    }
    fn from_store(_: &Blob, g: &JSGlobalObject, store: &RefPtr<Store>) -> JsResult<JSValue> {
        let by = store.shared_view();
        if is_over_allocation_limit::<TYPED_ARRAY_VIEW>(by.len()) {
            return Err(g.throw_out_of_memory());
        }
        jsc::ArrayBuffer::create::<TYPED_ARRAY_VIEW>(g, by)
    }
}
impl read_file::ReadFileToJs for ToFormDataWithBytesFn {
    fn from_owned(b: &Blob, g: &JSGlobalObject, by: Box<[u8]>) -> JsResult<JSValue> {
        Ok(b.to_form_data_with_bytes(g, &by))
    }
    fn from_store(b: &Blob, g: &JSGlobalObject, store: &RefPtr<Store>) -> JsResult<JSValue> {
        Ok(b.to_form_data_with_bytes(g, store.shared_view()))
    }
}

// ──────────────────────────────────────────────────────────────────────────
// get / fromJSMove / fromJSClone / fromJSWithoutDeferGC
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// Core constructors / JS bridging (init_with_store / into_js /
// find_or_create_file_from_path). These are referenced by `Bun.file` /
// `Bun.stdin` / `Bun.stdout` / `Bun.stderr` callers in BunObject /
// ReadableStream / Archive / server.
// ──────────────────────────────────────────────────────────────────────────

// ──────────────────────────────────────────────────────────────────────────
// Any (AnyBlob)
// ──────────────────────────────────────────────────────────────────────────

// Constructed/matched by-value
// across many crates (spawn stdio, shell, ReadableStream, DevServer, fetch);
// boxing the `Blob` arm would change the public ABI in all of them.
#[allow(clippy::large_enum_variant)]
pub enum Any {
    Blob(Blob),
    InternalBlob(Internal),
    WTFStringImpl(bun_core::WTFString),
}

impl Any {
    /// Unwrap the `InternalBlob` payload. Panics on any other variant — callers
    /// (e.g. DevServer asset bundling) only invoke this on values they
    /// constructed via `from_owned_slice`.
    pub(crate) fn internal_blob(&self) -> &Internal {
        match self {
            Any::InternalBlob(ib) => ib,
            _ => unreachable!("Any::internal_blob called on non-InternalBlob variant"),
        }
    }

    pub(crate) fn from_owned_slice(bytes: Vec<u8>) -> Any {
        Any::InternalBlob(bytes.into())
    }

    /// Assumed that AnyBlob itself is covered by the caller.
    pub(crate) fn memory_cost(&self) -> usize {
        match self {
            Any::Blob(blob) => blob.store().map(|s| s.memory_cost()).unwrap_or(0),
            Any::WTFStringImpl(s) => {
                if s.ref_count() == 1 {
                    s.memory_cost()
                } else {
                    0
                }
            }
            Any::InternalBlob(ib) => ib.memory_cost(),
        }
    }

    pub(crate) fn get_file_name(&self) -> Option<bun_core::Utf8Bytes<'_>> {
        match self {
            Any::Blob(b) => b.get_file_name(),
            Any::WTFStringImpl(_) | Any::InternalBlob(_) => None,
        }
    }

    #[inline]
    pub(crate) fn fast_size(&self) -> SizeType {
        match self {
            Any::Blob(b) => b.size.get(),
            Any::WTFStringImpl(s) => s.byte_length() as SizeType,
            Any::InternalBlob(_) => self.slice().len() as SizeType,
        }
    }

    #[inline]
    pub(crate) fn size(&self) -> SizeType {
        match self {
            Any::Blob(b) => b.size.get(),
            Any::WTFStringImpl(s) => s.utf8_byte_length() as SizeType,
            _ => self.slice().len() as SizeType,
        }
    }

    pub(crate) fn has_content_type_from_user(&self) -> bool {
        match self {
            Any::Blob(b) => b.has_content_type_from_user(),
            Any::WTFStringImpl(_) | Any::InternalBlob(_) => false,
        }
    }
}

// ─── Any: JSC-integration (to_js/from_js paths) ──────────────────────────────

impl Any {
    /// Moves the string out of the `WTFStringImpl` arm and leaves an empty `Blob`.
    fn take_string(&mut self) -> BunString {
        match core::mem::replace(self, Any::Blob(Blob::default())) {
            Any::WTFStringImpl(string) => BunString::adopt_wtf_impl(string.into_raw()),
            _ => unreachable!("Any::take_string on a variant that is not a string"),
        }
    }

    /// Returns the code units after a leading U+FEFF. `text()` and `json()` drop one, like a UTF-8 decode does.
    fn units_after_bom(&self) -> Option<&[u16]> {
        let Any::WTFStringImpl(string) = self else {
            return None;
        };
        if string.is_8bit() {
            return None;
        }
        match string.utf16_slice() {
            [0xFEFF, rest @ ..] => Some(rest),
            _ => None,
        }
    }

    fn to_internal_blob_if_possible(&mut self) {
        let Any::Blob(blob) = self else {
            return;
        };
        let data = blob.store.as_mut().as_mut().and_then(Store::get_mut);
        let Some(store::Data::Bytes(bytes)) = data else {
            return;
        };
        // A slice can hold the last reference to its parent's store.
        if blob.offset.get() == 0 && blob.size.get() >= bytes.len() {
            *self = Any::from_owned_slice(bytes.take_vec());
        }
    }

    pub(crate) fn to_action_value(
        &mut self,
        cx: &bun_jsc::JsThread<'_>,
        action: streams::BufferActionTag,
    ) -> JsResult<JSValue> {
        if action != streams::BufferActionTag::Blob {
            self.to_internal_blob_if_possible();
        }

        match action {
            streams::BufferActionTag::Text => {
                if matches!(self, Any::Blob(_)) {
                    return self.to_string(cx, Lifetime::Clone);
                }
                self.to_string(cx, Lifetime::Transfer)
            }
            streams::BufferActionTag::Bytes => {
                if matches!(self, Any::Blob(_)) {
                    return self
                        .to_array_buffer_view::<{ jsc::JSType::Uint8Array }>(cx, Lifetime::Clone);
                }
                self.to_uint8_array(cx, Lifetime::Transfer)
            }
            streams::BufferActionTag::Blob => Ok(self.to_blob().into_js(cx.global())),
            streams::BufferActionTag::ArrayBuffer => {
                if matches!(self, Any::Blob(_)) {
                    return self
                        .to_array_buffer_view::<{ jsc::JSType::ArrayBuffer }>(cx, Lifetime::Clone);
                }
                self.to_array_buffer(cx, Lifetime::Transfer)
            }
            streams::BufferActionTag::Json => self.to_json(cx),
        }
    }

    pub(crate) fn to_promise(
        &mut self,
        cx: &bun_jsc::JsThread<'_>,
        action: streams::BufferActionTag,
    ) -> JsResult<JSValue> {
        // `JSPromise::wrap` takes a `FnOnce(&JSGlobalObject) -> JsResult<JSValue>`;
        // capture `self`/`action` in the closure.
        JSPromise::wrap(cx.global(), |_| self.to_action_value(cx, action))
    }

    pub(crate) fn wrap(
        &mut self,
        promise: jsc::AnyPromise,
        cx: &bun_jsc::JsThread<'_>,
        action: streams::BufferActionTag,
    ) -> JsResult<()> {
        // Must route through `AnyPromise::wrap` (NOT open-coded resolve/reject):
        // it opens a `top_scope!` and calls `to_action_value` via
        // `JSC__AnyPromise__wrap` → `to_js_host_call`, so the C++ ThrowScope inside
        // `JSGenericTypedArrayView::create` (reached unscoped via
        // `JSUint8Array__fromDefaultAllocator` on the `InternalBlob` →
        // `from_default_allocator` path) has a parent that observes its
        // `simulateThrow()`. The previous open-coded form ran `to_action_value`
        // at scope-depth 0 from the event-loop `ByteStream::on_data` → `fulfill`
        // path, then constructed the `cpp::JSC__JSPromise__resolve` `top_scope!`
        // — whose ctor asserted (`verifyExceptionCheckNeedIsSatisfied`) on the
        // unchecked simulated throw under `BUN_JSC_validateExceptionChecks=1`.
        promise.wrap(cx.global(), |_| self.to_action_value(cx, action))
    }

    /// Whether `json()` answers null and parses nothing: the body is empty and no Blob holds it.
    fn is_null_without_parsing(&self) -> bool {
        match self {
            Any::Blob(_) => false,
            Any::InternalBlob(ib) => ib.bytes.is_empty(),
            Any::WTFStringImpl(s) => s.length() == 0,
        }
    }

    pub(crate) fn to_json(&mut self, cx: &bun_jsc::JsThread<'_>) -> JsResult<JSValue> {
        if self.is_null_without_parsing() {
            return Ok(JSValue::NULL);
        }
        match self {
            Any::Blob(b) => b.to_json(cx),
            Any::InternalBlob(ib) => {
                let str = ib.to_json(cx.global());
                // the GC will collect the string
                *self = Any::Blob(Blob::default());
                str
            }
            Any::WTFStringImpl(_) => {
                if let Some(units) = self.units_after_bom() {
                    let json = EncodedSlice::utf16(units).to_json_object(cx.global());
                    *self = Any::Blob(Blob::default());
                    return json;
                }
                self.take_string().to_js_by_parse_json(cx.global())
            }
        }
    }

    pub(crate) fn to_blob(&mut self) -> Blob {
        if self.size() == 0 {
            return Blob::default();
        }

        match self {
            Any::Blob(b) => b.dupe(),
            Any::WTFStringImpl(_) => {
                let blob = Blob::create(self.slice(), true);
                // `Blob::create(.., true)` copied the bytes, so release the string.
                self.detach();
                blob
            }
            Any::InternalBlob(ib) => {
                let blob = ib.to_blob();
                *self = Any::Blob(Blob::default());
                blob
            }
        }
    }

    pub(crate) fn to_string(
        &mut self,
        cx: &bun_jsc::JsThread<'_>,
        lifetime: Lifetime,
    ) -> JsResult<JSValue> {
        match self {
            Any::Blob(b) => b.to_string(cx, lifetime),
            Any::InternalBlob(ib) => {
                if ib.bytes.is_empty() {
                    return Ok(JSValue::js_empty_string(cx.global()));
                }
                let owned = ib.to_string_owned(cx.global())?;
                *self = Any::Blob(Blob::default());
                Ok(owned)
            }
            Any::WTFStringImpl(_) => {
                if let Some(units) = self.units_after_bom() {
                    let mut text = Vec::new();
                    if text.try_reserve_exact(units.len()).is_err() {
                        return Err(cx.global().throw_memory_allocation_failed());
                    }
                    text.extend_from_slice(units);
                    *self = Any::Blob(Blob::default());
                    return bun_string_jsc::owned_utf16_into_js(cx.global(), text);
                }
                self.take_string().into_js(cx.global())
            }
        }
    }

    pub(crate) fn to_array_buffer(
        &mut self,
        cx: &bun_jsc::JsThread<'_>,
        lifetime: Lifetime,
    ) -> JsResult<JSValue> {
        self.to_array_buffer_view::<{ jsc::JSType::ArrayBuffer }>(cx, lifetime)
    }

    pub(crate) fn to_uint8_array(
        &mut self,
        cx: &bun_jsc::JsThread<'_>,
        lifetime: Lifetime,
    ) -> JsResult<JSValue> {
        self.to_array_buffer_view::<{ jsc::JSType::Uint8Array }>(cx, lifetime)
    }

    pub(crate) fn to_array_buffer_view<const TYPED_ARRAY_VIEW: jsc::JSType>(
        &mut self,
        cx: &bun_jsc::JsThread<'_>,
        lifetime: Lifetime,
    ) -> JsResult<JSValue> {
        match self {
            Any::Blob(b) => b.to_array_buffer_view::<TYPED_ARRAY_VIEW>(cx, lifetime),
            Any::InternalBlob(ib) => {
                // Ownership transfers to JSC via the default-allocator path.
                let bytes = ib.to_owned_slice();
                *self = Any::Blob(Blob::default());
                jsc::ArrayBuffer::from_default_allocator(cx.global(), TYPED_ARRAY_VIEW, bytes)
            }
            Any::WTFStringImpl(_) => {
                let str = self.take_string();

                let out_bytes = str.to_utf8();
                if out_bytes.is_owned() {
                    let owned = out_bytes.into_vec();
                    return jsc::ArrayBuffer::from_default_allocator(
                        cx.global(),
                        TYPED_ARRAY_VIEW,
                        owned,
                    );
                }
                jsc::ArrayBuffer::create::<TYPED_ARRAY_VIEW>(cx.global(), out_bytes.slice())
            }
        }
    }

    pub(crate) fn is_detached(&self) -> bool {
        match self {
            Any::Blob(blob) => blob.is_detached(),
            Any::InternalBlob(ib) => ib.bytes.is_empty(),
            Any::WTFStringImpl(s) => s.length() == 0,
        }
    }
}

impl Any {
    pub(crate) fn store(&self) -> Option<&Store> {
        // Returns a borrow with no refcount change.
        if let Any::Blob(b) = self {
            return b.store.get().as_deref();
        }
        None
    }

    pub(crate) fn content_type(&self) -> &[u8] {
        match self {
            Any::Blob(b) => b.content_type_slice(),
            // MimeType::TEXT is `const` — see Internal::content_type.
            Any::WTFStringImpl(_) => b"text/plain;charset=utf-8",
            Any::InternalBlob(ib) => ib.content_type(),
        }
    }

    pub(crate) fn was_string(&self) -> bool {
        match self {
            Any::Blob(b) => {
                b.body_facts.get().contains(BodyFacts::STRING)
                    || b.charset.get() == strings::AsciiStatus::AllAscii
            }
            Any::WTFStringImpl(_) => true,
            Any::InternalBlob(ib) => ib.facts.contains(BodyFacts::STRING),
        }
    }

    pub(crate) fn set_facts(&mut self, facts: BodyFacts) {
        match self {
            Any::Blob(blob) => blob.body_facts.set(facts),
            Any::InternalBlob(internal) => internal.facts = facts,
            Any::WTFStringImpl(_) => {}
        }
    }

    #[inline]
    pub(crate) fn slice(&self) -> &[u8] {
        match self {
            Any::Blob(b) => b.shared_view(),
            Any::WTFStringImpl(s) => s.utf8_slice(),
            Any::InternalBlob(ib) => ib.slice_const(),
        }
    }

    pub(crate) fn needs_to_read_file(&self) -> bool {
        match self {
            Any::Blob(b) => b.needs_to_read_file(),
            Any::WTFStringImpl(_) | Any::InternalBlob(_) => false,
        }
    }

    pub(crate) fn is_s3(&self) -> bool {
        match self {
            Any::Blob(b) => b.is_s3(),
            Any::WTFStringImpl(_) | Any::InternalBlob(_) => false,
        }
    }

    pub(crate) fn detach(&mut self) {
        *self = Any::Blob(Blob::default());
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Internal (InternalBlob)
// ──────────────────────────────────────────────────────────────────────────

/// A single-use Blob backed by an allocation of memory.
#[derive(Default)]
pub struct Internal {
    pub(crate) bytes: Vec<u8>,
    pub(crate) facts: BodyFacts,
}

impl From<Vec<u8>> for Internal {
    fn from(bytes: Vec<u8>) -> Self {
        Self {
            bytes,
            facts: BodyFacts::empty(),
        }
    }
}

impl Internal {
    /// The UTF-8 bytes of a JS string.
    pub(crate) fn from_string_bytes(bytes: Vec<u8>) -> Self {
        Self {
            bytes,
            facts: BodyFacts::STRING,
        }
    }

    /// Moves the bytes into a `Blob`, which can be shared.
    pub(crate) fn to_blob(&mut self) -> Blob {
        let blob = Blob::init(self.to_owned_slice());
        blob.body_facts.set(self.facts);
        blob
    }

    pub(crate) fn memory_cost(&self) -> usize {
        self.bytes.capacity()
    }

    pub(crate) fn to_string_owned(&mut self, global_this: &JSGlobalObject) -> JsResult<JSValue> {
        let mut bytes = self.to_owned_slice();
        let bom_len = bytes.len() - strings::without_utf8_bom(&bytes).len();
        if bom_len == 0 {
            return bun_string_jsc::owned_utf8_into_js(global_this, bytes);
        }
        match strings::decode_utf8_alloc(&bytes[bom_len..], false) {
            Ok(strings::DecodedUtf8::Latin1(latin1)) => {
                bun_string_jsc::owned_latin1_into_js(global_this, latin1)
            }
            Ok(strings::DecodedUtf8::Utf16(utf16)) => {
                bun_string_jsc::owned_utf16_into_js(global_this, utf16)
            }
            Ok(strings::DecodedUtf8::Ascii) => {
                bytes.drain(..bom_len);
                bun_string_jsc::owned_latin1_into_js(global_this, bytes)
            }
            Err(_) => Err(bun_string_jsc::throw_utf16_transcode_failure(
                global_this,
                &bytes[bom_len..],
            )),
        }
    }

    pub(crate) fn to_json(&mut self, global_this: &JSGlobalObject) -> JsResult<JSValue> {
        let str_bytes = EncodedSlice::utf8(strings::without_utf8_bom(&self.bytes));
        let json = str_bytes.to_json_object(global_this);
        self.bytes = Vec::new();
        json
    }

    #[inline]
    pub(crate) fn slice_const(&self) -> &[u8] {
        &self.bytes
    }

    pub(crate) fn to_owned_slice(&mut self) -> Vec<u8> {
        if self.bytes.is_empty() && self.bytes.capacity() > 0 {
            self.bytes = Vec::new();
            return Vec::new();
        }
        core::mem::take(&mut self.bytes)
    }

    pub(crate) fn content_type(&self) -> &'static [u8] {
        // MimeType::{TEXT,OTHER} are `const` (not `static`), so
        // borrowing `.value` would borrow a temporary. Inline the literals
        // (matches `MimeType::init_comptime` values).
        if self.facts.contains(BodyFacts::STRING) {
            return b"text/plain;charset=utf-8"; // MimeType::TEXT
        }
        b"application/octet-stream" // MimeType::OTHER
    }
}

// C++ side declares `extern "C" SYSV_ABI bool JSDOMFile__hasInstance(...)` (JSDOMFile.cpp).
bun_jsc::jsc_host_abi! {
    #[unsafe(no_mangle)]
    pub unsafe fn JSDOMFile__hasInstance(
        _a: JSValue,
        _b: &JSGlobalObject,
        value: JSValue,
    ) -> bool {
        jsc::mark_binding();
        let Some(blob) = value.as_class_ref::<Blob>() else { return false };
        blob.interface.get() == BlobInterface::File
    }
}
