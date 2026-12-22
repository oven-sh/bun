//! Core `webcore` data types — `Blob`, `Blob::Store`.
//!
//! LAYERING: these are the **single nominal definitions**. `bun_runtime::webcore`
//! re-exports them (`pub use bun_jsc::webcore_types::*`) and layers behaviour
//! (S3 I/O, streaming, JS host-fns, async readers) on top via the `BlobExt` /
//! `StoreExt` / … extension traits in that crate. Defining the data shapes here
//! lets lower-tier crates (`bun_http_jsc`, `bun_sql_jsc`) downcast a `JSValue`
//! to `Blob` and read its bytes without a `bun_runtime` forward-dep.
//!
//! Everything that touches the
//! event loop / fs / network stays in `bun_runtime`.
//!
//! `BuildArtifact` is **not** hoisted here: its accessors call `BlobExt` methods. With no lower-tier
//! consumer, the canonical `BuildArtifact` stays in `bun_runtime::api`.

use core::cell::Cell;
use core::ffi::c_void;
use core::mem::ManuallyDrop;

use bun_core::strings::AsciiStatus;
use bun_http_types::Encoding::Encoding;
use bun_http_types::MimeType::MimeType;
use bun_ptr::{RefCount, RefPtr};

use crate::JsCell;
use crate::node_path::{PathLike, PathOrFileDescriptor};
use crate::{JSGlobalObject, JSValue, JsClass, WrapperGuard};

/// Blob size type. Values are masked to 52 bits at the boundary.
pub type SizeType = u64;
/// Maximum blob size (52 bits).
pub const MAX_SIZE: SizeType = (1u64 << 52) - 1;

/// Behind the counts of an `Arc<[u8]>` the text, which input chooses, would lie among Rust's objects. With domains it has a block of its own.
#[cfg(bun_hardened_malloc)]
type OwnedContentType = std::sync::Arc<Box<[u8]>>;
#[cfg(not(bun_hardened_malloc))]
type OwnedContentType = std::sync::Arc<[u8]>;

/// A Blob's `type` string with ownership encoded in the variant, so assigning
/// a new value drops the old one and a static pointer can never be freed.
/// `Owned` is `Arc` so `clone()` just bumps a refcount.
#[derive(Clone)]
pub enum BlobContentType {
    Static(&'static [u8]),
    Owned(OwnedContentType),
    /// Script named a type that Bun sends with a charset: `type` is `given`, a `Content-Type` header is `header`.
    Named {
        given: &'static [u8],
        header: &'static [u8],
    },
}

impl Default for BlobContentType {
    #[inline]
    fn default() -> Self {
        Self::Static(b"")
    }
}

impl BlobContentType {
    #[cfg(bun_hardened_malloc)]
    #[inline]
    pub fn owned(text: impl Into<Box<[u8]>>) -> Self {
        Self::Owned(OwnedContentType::new(text.into()))
    }

    #[cfg(not(bun_hardened_malloc))]
    #[inline]
    pub fn owned(text: impl Into<OwnedContentType>) -> Self {
        Self::Owned(text.into())
    }

    #[inline]
    pub fn as_slice(&self) -> &[u8] {
        match self {
            Self::Static(s) => s,
            Self::Owned(b) => b,
            Self::Named { header, .. } => header,
        }
    }

    /// What the `type` attribute answers.
    #[inline]
    pub fn given(&self) -> &[u8] {
        match self {
            Self::Named { given, .. } => given,
            _ => self.as_slice(),
        }
    }

    #[inline]
    pub fn is_empty(&self) -> bool {
        self.as_slice().is_empty()
    }

    #[inline]
    pub fn is_owned(&self) -> bool {
        matches!(self, Self::Owned(_))
    }

    /// Borrow a `MimeType`'s value: `'static` stays static, `Owned` is copied.
    #[inline]
    pub fn from_mime(mime: &MimeType) -> Self {
        match &mime.value {
            std::borrow::Cow::Borrowed(s) => Self::Static(s),
            std::borrow::Cow::Owned(v) => Self::owned(v.as_slice()),
        }
    }

    /// The type that script gave to `new Blob()`, `new File()` or `slice()`.
    pub fn from_script(slice: &[u8]) -> Self {
        Self::from_known_name(slice).unwrap_or_else(|| Self::from_lowercased(slice))
    }

    /// The `type` of the Blob that a clone is made from. Not every Blob's is lowercase.
    pub fn from_clone(given: &[u8]) -> Self {
        Self::from_known_name(given)
            .filter(|known| known.given() == given)
            .unwrap_or_else(|| Self::owned(given))
    }

    fn from_known_name(slice: &[u8]) -> Option<Self> {
        let given = bun_http_types::MimeType::interned_name(slice)?;
        Some(
            match bun_http_types::MimeType::by_name_static(given).map(|mime| mime.value) {
                Some(std::borrow::Cow::Borrowed(header)) if header != given => {
                    Self::Named { given, header }
                }
                _ => Self::Static(given),
            },
        )
    }

    /// Heap-owned ASCII-lowercased copy of `slice`.
    #[inline]
    pub fn from_lowercased(slice: &[u8]) -> Self {
        let mut buf = vec![0u8; slice.len()];
        bun_core::strings::copy_lowercase(slice, &mut buf);
        Self::owned(buf)
    }
}

impl From<MimeType> for BlobContentType {
    #[inline]
    fn from(mime: MimeType) -> Self {
        match mime.value {
            std::borrow::Cow::Borrowed(s) => Self::Static(s),
            std::borrow::Cow::Owned(v) => Self::owned(v),
        }
    }
}

bitflags::bitflags! {
    /// What is known about a body's bytes. It moves with them through every form a body takes.
    #[derive(Clone, Copy, Default, PartialEq, Eq)]
    pub struct BodyFacts: u8 {
        /// They are a JS string's, which `Bun.serve` sends as `text/plain;charset=utf-8`.
        const STRING = 1 << 0;
        /// They reach a reader through a stream that Bun made, not one the program made.
        const NATIVE_STREAM = 1 << 1;
        const DECODED_GZIP = 1 << 2;
        const DECODED_DEFLATE = 1 << 3;
        const DECODED_BROTLI = 1 << 4;
        const DECODED_ZSTD = 1 << 5;
        /// `fetch()` took one of these codings off, so a `Content-Encoding` that names it no longer describes them.
        const DECODED = Self::DECODED_GZIP.bits()
            | Self::DECODED_DEFLATE.bits()
            | Self::DECODED_BROTLI.bits()
            | Self::DECODED_ZSTD.bits();
    }
}

impl BodyFacts {
    pub fn decoded_from(coding: Encoding) -> Self {
        match coding {
            Encoding::Gzip => Self::DECODED_GZIP,
            Encoding::Deflate => Self::DECODED_DEFLATE,
            Encoding::Brotli => Self::DECODED_BROTLI,
            Encoding::Zstd => Self::DECODED_ZSTD,
            Encoding::Identity | Encoding::Chunked => Self::empty(),
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// Blob
// ──────────────────────────────────────────────────────────────────────────

/// The Web interface that a blob is exposed as.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum BlobInterface {
    Blob,
    File,
}

/// What a JS `Blob` wraps (`src/runtime/webcore/Blob.bind.ts`).
///
/// Every JS-facing host-fn takes `&Blob` (not `&mut Blob`)
/// so re-entrant JS calls cannot stack two `&mut` to the same instance. Fields
/// mutated by host-fns are therefore wrapped in `Cell` (Copy scalars) or
/// `JsCell` (the non-Copy `store`). `Cell<T>` and `JsCell<T>` are both
/// `#[repr(transparent)]`, so `#[repr(C)]` field layout is unchanged.
#[repr(C)]
pub struct Blob {
    pub reported_estimated_size: Cell<usize>,
    pub size: Cell<SizeType>,
    pub offset: Cell<SizeType>,
    /// What the file had of a slice when it became a body whose stream was asked for, or `MAX_SIZE`. The stream ends there.
    pub asked_size: Cell<SizeType>,
    pub store: JsCell<Option<RefPtr<Store>>>,
    pub content_type: JsCell<BlobContentType>,
    pub content_type_was_set: Cell<bool>,
    /// Cached encoding probe of `shared_view()`.
    pub charset: Cell<AsciiStatus>,
    pub interface: Cell<BlobInterface>,
    /// Set while these are, or were, the bytes of a Request or Response body.
    pub body_facts: Cell<BodyFacts>,
    /// Whether this is a slice of a file, whose `size` was asked for. The `size` of a whole file is what it had when somebody
    /// looked, and it may have changed.
    pub is_file_slice: Cell<bool>,
    /// Whether it's a slice only because it was a stream of the file, which ended at the size that somebody had asked for.
    pub ends_like_stream: Cell<bool>,
    /// Whether a slice of a relative path starts or ends where the file that this process found ends. In another folder the path can be of
    /// a file with another end. After a structured clone nobody knows, so it's assumed.
    pub is_slice_of_found_file: Cell<bool>,
    pub last_modified: Cell<f64>,
    /// Only used by `<input type="file">` / `File` (issue #10178).
    /// Dead or thread-shareable if another thread clones or drops the `Blob`.
    pub name: bun_ptr::JsCell<bun_core::String>,
}

impl Default for Blob {
    fn default() -> Self {
        Self {
            reported_estimated_size: Cell::new(0),
            size: Cell::new(0),
            offset: Cell::new(0),
            is_file_slice: Cell::new(false),
            ends_like_stream: Cell::new(false),
            is_slice_of_found_file: Cell::new(false),
            asked_size: Cell::new(MAX_SIZE),
            store: JsCell::new(None),
            content_type: JsCell::new(BlobContentType::default()),
            content_type_was_set: Cell::new(false),
            charset: Cell::new(AsciiStatus::Unknown),
            interface: Cell::new(BlobInterface::Blob),
            body_facts: Cell::new(BodyFacts::empty()),
            last_modified: Cell::new(0.0),
            name: bun_ptr::JsCell::new(bun_core::String::DEAD),
        }
    }
}

const _: () = {
    // The class is generated into `bun_runtime`, which has its members (`BlobExt`).
    unsafe extern "C" {
        safe fn Bun__Bindgen__Blob__fromJS(value: JSValue) -> *mut c_void;
        fn Bun__Bindgen__Blob__fromJSDirect(value: JSValue) -> *mut c_void;
        #[allow(improper_ctypes)]
        safe fn Bun__Bindgen__Blob__create(
            global: &JSGlobalObject,
            wrapped: RefPtr<RefCountedBlob>,
        ) -> JSValue;
    }

    // `JSValue::as(Blob)` special-case: a `BuildArtifact`
    // wraps a `Blob`, so downcasting to `Blob` must also match it. The struct
    // lives in `bun_runtime`, so resolve the fallback at link time.
    bun_core::declare_linked! {
        fn __bun_blob_from_build_artifact(value: JSValue) -> *mut Blob;
    }

    impl JsClass for Blob {
        fn from_js(value: &JSValue) -> Option<WrapperGuard<'_, Self>> {
            let blob = match Bun__Bindgen__Blob__fromJS(*value) {
                blob if blob.is_null() => __bun_blob_from_build_artifact(*value),
                blob => blob.cast(),
            };
            // C++ `mayHoldBlob` (blob.h) answers for a cell of any other type without this call.
            debug_assert!(blob.is_null() || value.js_type() == crate::JSType::DOMWrapper);
            // SAFETY: a `JSBlob` owns a ref on its `RefCountedBlob`, whose first field is the `Blob`.
            // A `JSBuildArtifact` owns the struct that has the `Blob` as a field.
            unsafe { WrapperGuard::new(value, blob) }
        }
        fn from_js_direct(value: &JSValue) -> Option<WrapperGuard<'_, Self>> {
            if !value.is_cell() {
                return None;
            }
            // SAFETY: `value` is a cell, and the cast is the one for a `JSBlob` in `from_js`.
            unsafe { WrapperGuard::new(value, Bun__Bindgen__Blob__fromJSDirect(*value).cast()) }
        }
        fn to_js(self, global: &JSGlobalObject) -> JSValue {
            // Heap-promote and hand
            // ownership to the codegen wrapper. The S3File fast-path (different
            // JS wrapper) is layered on by `bun_runtime`'s `BlobExt::into_js` for
            // S3-backed blobs; lower-tier callers never construct S3 blobs.
            Bun__Bindgen__Blob__create(global, Blob::new(self))
        }
    }
};

impl Blob {
    /// Heap-promote.
    #[inline]
    pub fn new(blob: Blob) -> RefPtr<RefCountedBlob> {
        RefPtr::new(RefCountedBlob {
            blob,
            ref_count: RefCount::init(),
        })
    }

    #[inline]
    pub fn content_type_slice(&self) -> &[u8] {
        self.content_type.get().as_slice()
    }

    /// Borrowed accessor for the `JsCell`-wrapped store.
    #[inline]
    pub fn store(&self) -> Option<&RefPtr<Store>> {
        self.store.get().as_ref()
    }

    /// Move the store ref out without releasing it —
    /// the caller adopts the existing +1. `None` if already detached.
    #[inline]
    pub fn take_store(&self) -> Option<RefPtr<Store>> {
        self.store.replace(None)
    }

    pub fn init_with_store(store: RefPtr<Store>) -> Blob {
        let size = store.size();
        let content_type = if let store::Data::File(ref f) = store.data {
            BlobContentType::from_mime(&f.mime_type)
        } else {
            BlobContentType::default()
        };
        let blob = Blob::default();
        blob.size.set(size);
        blob.store.set(Some(store));
        blob.content_type.set(content_type);
        blob
    }

    /// Takes ownership of `bytes`.
    pub fn init(bytes: Vec<u8>) -> Blob {
        let size = bytes.len() as SizeType;
        let store = if !bytes.is_empty() {
            Some(Store::init(bytes))
        } else {
            None
        };
        let blob = Blob::default();
        blob.size.set(size);
        blob.store.set(store);
        blob
    }

    /// Borrowed view of the in-memory
    /// bytes (`offset..offset+size` of the backing store). Empty for
    /// file-/S3-backed or zero-length blobs.
    pub fn shared_view(&self) -> &[u8] {
        match self.store() {
            Some(store) => store.view(self.offset.get(), self.size.get()),
            None => b"",
        }
    }

    /// Release the store ref without
    /// dropping `self`.
    #[inline]
    pub fn detach(&self) {
        self.store.set(None);
    }

    /// New view onto the same store, +1 ref.
    #[inline]
    pub fn dupe(&self) -> Blob {
        Blob {
            reported_estimated_size: Cell::new(self.reported_estimated_size.get()),
            size: Cell::new(self.size.get()),
            offset: Cell::new(self.offset.get()),
            is_file_slice: Cell::new(self.is_file_slice.get()),
            ends_like_stream: Cell::new(self.ends_like_stream.get()),
            is_slice_of_found_file: Cell::new(self.is_slice_of_found_file.get()),
            asked_size: Cell::new(self.asked_size.get()),
            store: JsCell::new(self.store.get().clone()),
            content_type: JsCell::new(self.content_type.get().clone()),
            content_type_was_set: Cell::new(self.content_type_was_set.get()),
            charset: Cell::new(self.charset.get()),
            interface: Cell::new(self.interface.get()),
            body_facts: Cell::new(self.body_facts.get()),
            last_modified: Cell::new(self.last_modified.get()),
            name: self.name.clone(),
        }
    }

    // ────────────────────────────────────────────────────────────────────
    // Data-only predicates. LAYERING: hoisted from
    // `bun_runtime::webcore::blob::BlobExt` — these read only the `Store`
    // discriminant / `content_type` / `pathlike`, so lower-tier crates
    // (`bun_http_jsc`, `bun_runtime::server`, …) can call them without
    // pulling the whole `BlobExt` trait into scope.
    // ────────────────────────────────────────────────────────────────────

    /// Returns true if the type isn't empty and the user set it or the store is file/S3-backed (whose mime is sniffed).
    #[inline]
    pub fn has_content_type_from_user(&self) -> bool {
        !self.content_type_slice().is_empty()
            && (self.content_type_was_set.get()
                || self
                    .store()
                    .map(|s| matches!(s.data, store::Data::File(_) | store::Data::S3(_)))
                    .unwrap_or(false))
    }

    /// `Blob.contentTypeOrMimeType()` — explicit `content_type` if set, else
    /// the store-derived mime (file extension / S3 metadata), else `None`.
    pub fn content_type_or_mime_type(&self) -> Option<&[u8]> {
        let ct = self.content_type_slice();
        if !ct.is_empty() {
            return Some(ct);
        }
        match &self.store()?.data {
            store::Data::File(file) => Some(&file.mime_type.value),
            store::Data::S3(s3) => Some(&s3.mime_type.value),
            store::Data::Bytes(_) | store::Data::Parts(_) => None,
        }
    }

    /// `Blob.isS3()` — backed by an S3 `Store::S3`.
    #[inline]
    pub fn is_s3(&self) -> bool {
        matches!(self.store.get().as_deref(), Some(s) if matches!(s.data, store::Data::S3(_)))
    }

    /// `new Blob([Bun.file(path), "more"])`: see [`store::Parts`].
    #[inline]
    pub fn is_parts(&self) -> bool {
        matches!(self.store.get().as_deref(), Some(s) if matches!(s.data, store::Data::Parts(_)))
    }

    /// Whether some or all of the bytes are in files.
    #[inline]
    pub fn is_on_disk(&self) -> bool {
        self.needs_to_read_file() || self.is_parts()
    }

    /// `Blob.needsToReadFile()` — backed by a filesystem `Store::File` (a
    /// `Bun.file()`), so the bytes must be fetched off-disk before any
    /// in-memory consumer can see them.
    #[inline]
    pub fn needs_to_read_file(&self) -> bool {
        matches!(self.store.get().as_deref(), Some(s) if matches!(s.data, store::Data::File(_)))
    }

    /// A usable filename: a non-empty `name`, else [`store_path`]. (`file.name`
    /// itself may be `""`; that is not a filename.)
    ///
    /// [`store_path`]: Self::store_path
    pub fn get_file_name(&self) -> Option<bun_core::Utf8Bytes<'_>> {
        let name = self.name.get();
        if !name.is_empty() {
            return Some(name.to_utf8());
        }
        self.store_path().map(bun_core::Utf8Bytes::Borrowed)
    }

    /// `Bytes.stored_name`, the file path, or the S3 key, ignoring `name`.
    /// `None` for fd-backed or unnamed stores.
    pub fn store_path(&self) -> Option<&[u8]> {
        match &self.store.get().as_deref()?.data {
            store::Data::Bytes(bytes) => {
                let n = &bytes.stored_name[..];
                if n.is_empty() { None } else { Some(n) }
            }
            store::Data::File(file) => match &file.pathlike {
                PathOrFileDescriptor::Path(path) => Some(path.slice()),
                PathOrFileDescriptor::Fd(_) => None,
            },
            // Use `s3.path()` (URL-normalized), NOT `s3.pathlike.slice()`.
            store::Data::S3(s3) => Some(s3.path()),
            store::Data::Parts(_) => None,
        }
    }
}

/// The pointee of a `JSBlob` and of an `IDLBlobRef`. `Blob::from_js` reads the pointer as `&Blob`.
#[repr(C)]
#[derive(bun_ptr::RefCounted)]
pub struct RefCountedBlob {
    blob: Blob,
    ref_count: RefCount<Self>,
}

const _: () = assert!(core::mem::offset_of!(RefCountedBlob, blob) == 0);

impl core::ops::Deref for RefCountedBlob {
    type Target = Blob;
    fn deref(&self) -> &Blob {
        &self.blob
    }
}

/// SAFETY: the caller owns a ref on `this`, and runs on the thread that owns the `Blob`: the refcount is not atomic.
#[unsafe(no_mangle)]
unsafe extern "C" fn Blob__ref(this: ManuallyDrop<RefPtr<RefCountedBlob>>) {
    let _ = RefPtr::clone(&this).into_raw();
}

/// SAFETY: as [`Blob__ref`], and the caller transfers ownership of the ref.
#[unsafe(no_mangle)]
unsafe extern "C" fn Blob__deref(_: RefPtr<RefCountedBlob>) {}

// ──────────────────────────────────────────────────────────────────────────
// Store
// ──────────────────────────────────────────────────────────────────────────

pub mod store {
    use core::sync::atomic::Ordering::{Acquire, Relaxed, Release};
    use core::sync::atomic::{AtomicBool, AtomicU32, AtomicU64};

    use bun_sys::Mode;

    use super::*;

    /// Intrusively-refcounted; always
    /// heap-allocated.
    #[derive(bun_ptr::ThreadSafeRefCounted)]
    pub struct Store {
        pub data: Data,
        pub mime_type: MimeType,
        ref_count: bun_ptr::ThreadSafeRefCount<Store>,
        pub is_all_ascii: IsAllAscii,
    }

    /// Tri-state "are the bytes all ASCII", learned lazily by whichever
    /// thread's dupe reads or writes the full store first.
    #[derive(Default)]
    pub struct IsAllAscii(core::sync::atomic::AtomicU8);

    impl IsAllAscii {
        #[inline]
        pub fn get(&self) -> Option<bool> {
            match self.0.load(core::sync::atomic::Ordering::Relaxed) {
                0 => None,
                v => Some(v == 2),
            }
        }
        #[inline]
        pub fn set(&self, is_all_ascii: bool) {
            self.0.store(
                1 + u8::from(is_all_ascii),
                core::sync::atomic::Ordering::Relaxed,
            );
        }
    }

    /// Backing data for a `Store`.
    #[derive(bun_core::EnumTag)]
    #[enum_tag(existing = DataTag)]
    pub enum Data {
        Bytes(Bytes),
        File(File),
        S3(S3),
        Parts(Parts),
    }

    /// Discriminant-only tag for `Data`.
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub enum DataTag {
        Bytes,
        File,
        S3,
        Parts,
    }

    impl Data {
        bun_core::enum_unwrap!(pub Data, File  => fn as_file  / as_file_mut  -> File);
        bun_core::enum_unwrap!(pub Data, S3    => fn as_s3    / as_s3_mut    -> S3);
        bun_core::enum_unwrap!(pub Data, Parts => fn as_parts / as_parts_mut -> Parts);
    }

    #[repr(u8)]
    pub enum SerializeTag {
        File = 0,
        Bytes = 1,
        Empty = 2,
        /// Nobody can read it: the credentials are not in the record.
        S3 = 3,
        Parts = 4,
    }

    impl SerializeTag {
        #[inline]
        pub fn from_raw(raw: u8) -> Option<Self> {
            match raw {
                0 => Some(Self::File),
                1 => Some(Self::Bytes),
                2 => Some(Self::Empty),
                3 => Some(Self::S3),
                4 => Some(Self::Parts),
                _ => None,
            }
        }
    }

    // ────────────────────────────────────────────────────────────────────
    // Bytes
    // ────────────────────────────────────────────────────────────────────

    pub struct Bytes {
        storage: Storage,
        /// What `Storage::Mapped` maps, if it can be mapped again for a copy-on-write clone.
        #[cfg(any(target_os = "linux", target_os = "android"))]
        memfd: Option<bun_sys::File>,
        /// Used by standalone module graph and the `File` constructor.
        pub stored_name: Box<[u8]>,
    }

    enum Storage {
        Heap(Vec<u8>),
        Static(&'static [u8]),
        #[cfg(unix)]
        Mapped(bun_sys::Mmap),
    }

    impl Bytes {
        fn new(storage: Storage) -> Bytes {
            Bytes {
                storage,
                #[cfg(any(target_os = "linux", target_os = "android"))]
                memfd: None,
                stored_name: Box::default(),
            }
        }

        pub fn init(bytes: Vec<u8>) -> Bytes {
            Self::new(Storage::Heap(bytes))
        }

        pub fn init_static(bytes: &'static [u8]) -> Bytes {
            Self::new(Storage::Static(bytes))
        }

        /// # Safety
        /// As [`bun_sys::Mmap::as_mut_slice`], until `mapping` is dropped.
        #[cfg(unix)]
        pub unsafe fn from_mapping(mapping: bun_sys::Mmap) -> Bytes {
            Self::new(Storage::Mapped(mapping))
        }

        /// # Safety
        /// As [`Self::from_mapping`], and `mapping` maps `memfd` from its start.
        #[cfg(any(target_os = "linux", target_os = "android"))]
        pub unsafe fn from_memfd_mapping(mapping: bun_sys::Mmap, memfd: bun_sys::File) -> Bytes {
            Bytes {
                memfd: Some(memfd),
                ..Self::new(Storage::Mapped(mapping))
            }
        }

        #[cfg(any(target_os = "linux", target_os = "android"))]
        pub fn memfd(&self) -> Option<bun_sys::Fd> {
            self.memfd.as_ref().map(|file| file.handle)
        }

        #[inline]
        pub fn len(&self) -> SizeType {
            self.slice().len() as SizeType
        }

        pub fn slice(&self) -> &[u8] {
            match &self.storage {
                Storage::Heap(bytes) => bytes,
                Storage::Static(bytes) => bytes,
                // SAFETY: the contract of `from_mapping`.
                #[cfg(unix)]
                Storage::Mapped(mapping) => unsafe { mapping.as_slice() },
            }
        }

        /// `None` for the bytes of [`Self::init_static`], which are read-only.
        pub fn as_mut_ptr(&mut self) -> Option<*mut u8> {
            match &mut self.storage {
                Storage::Heap(bytes) => Some(bytes.as_mut_ptr()),
                Storage::Static(_) => None,
                #[cfg(unix)]
                Storage::Mapped(mapping) => Some(mapping.as_ptr()),
            }
        }

        /// Moves the bytes out if they are on the heap, and copies them otherwise.
        pub fn take_vec(&mut self) -> Vec<u8> {
            match &mut self.storage {
                Storage::Heap(bytes) => core::mem::take(bytes),
                _ => self.slice().to_vec(),
            }
        }
    }

    // ────────────────────────────────────────────────────────────────────
    // File
    // ────────────────────────────────────────────────────────────────────

    /// A blob store referencing a file on disk. `Relaxed` fields are cached values that need no ordering.
    pub struct File {
        /// Thread-isolated or owned, because thread pool jobs read the path.
        pub pathlike: PathOrFileDescriptor<'static>,
        pub mime_type: MimeType,
        is_atty: AtomicBool,
        mode: AtomicU32,
        /// Release store, acquire load: publishes `mode` and `max_size`.
        has_stat: AtomicBool,
        max_size: AtomicU64,
        /// Milliseconds since ECMAScript epoch.
        last_modified: AtomicU64,
        /// `st_mode` as a body's `clone()` saw it, kept apart from what the `Bun.file()` sharing this store answers from.
        mode_seen_by_clone: AtomicU32,
    }

    impl File {
        #[inline]
        pub fn init(pathlike: PathOrFileDescriptor<'static>, mime_type: Option<MimeType>) -> File {
            File {
                pathlike: pathlike.thread_isolated_copy(),
                mime_type: mime_type.unwrap_or(bun_http_types::MimeType::OTHER),
                is_atty: AtomicBool::new(false),
                mode: AtomicU32::new(0),
                has_stat: AtomicBool::new(false),
                max_size: AtomicU64::new(MAX_SIZE),
                last_modified: AtomicU64::new(crate::INIT_TIMESTAMP),
                mode_seen_by_clone: AtomicU32::new(Mode::MAX),
            }
        }

        pub fn init_stdio(fd: bun_sys::Fd, is_atty: bool, mode: Mode) -> File {
            File {
                is_atty: AtomicBool::new(is_atty),
                mode: AtomicU32::new(mode),
                ..File::init(PathOrFileDescriptor::Fd(fd), None)
            }
        }

        pub fn is_atty(&self) -> bool {
            self.is_atty.load(Relaxed)
        }

        pub fn set_is_atty(&self) {
            self.is_atty.store(true, Relaxed);
        }

        /// `None` before [`Self::set_stat`].
        pub fn seekable(&self) -> Option<bool> {
            self.has_stat
                .load(Acquire)
                .then(|| bun_sys::S::ISREG(self.mode()))
        }

        pub fn mode(&self) -> Mode {
            self.mode.load(Relaxed)
        }

        pub fn max_size(&self) -> SizeType {
            self.max_size.load(Relaxed)
        }

        pub fn set_stat(&self, mode: Mode, max_size: SizeType) {
            self.max_size.store(max_size, Relaxed);
            self.mode.store(mode, Relaxed);
            self.has_stat.store(true, Release);
        }

        pub fn last_modified(&self) -> crate::JSTimeType {
            self.last_modified.load(Relaxed)
        }

        pub fn set_last_modified(&self, time: crate::JSTimeType) {
            self.last_modified.store(time, Relaxed);
        }

        /// The file is being read. If nobody has asked for the time yet, it's still looked up when somebody does.
        pub fn refresh_last_modified(&self, time: crate::JSTimeType) {
            let _ = self.last_modified.try_update(Relaxed, Relaxed, |old| {
                (old != crate::INIT_TIMESTAMP).then_some(time)
            });
        }

        pub fn mode_seen_by_clone(&self) -> Option<Mode> {
            Some(self.mode_seen_by_clone.load(Relaxed)).filter(|&mode| mode != Mode::MAX)
        }

        pub fn set_mode_seen_by_clone(&self, mode: Mode) {
            self.mode_seen_by_clone.store(mode, Relaxed);
        }
    }

    // ────────────────────────────────────────────────────────────────────
    // S3
    // ────────────────────────────────────────────────────────────────────

    /// An S3 blob store. Data-only at this tier;
    /// I/O methods (`unlink`/`stat`/`listObjects`/`getCredentialsWithOptions`)
    /// live in `bun_runtime` because they reach the HTTP client / event loop.
    pub struct S3 {
        pub pathlike: PathLike<'static>,
        pub(crate) mime_type: MimeType,
        pub(crate) credentials: Option<RefPtr<bun_s3_signing::S3Credentials>>,
        pub options: bun_s3_signing::MultiPartUploadOptions,
        pub acl: Option<bun_s3_signing::ACL>,
        pub storage_class: Option<bun_s3_signing::StorageClass>,
        pub request_payer: bool,
    }

    impl S3 {
        pub fn get_credentials(&self) -> &RefPtr<bun_s3_signing::S3Credentials> {
            debug_assert!(self.credentials.is_some());
            self.credentials.as_ref().unwrap()
        }

        pub fn estimated_size(&self) -> usize {
            self.pathlike.estimated_size()
                + self
                    .credentials
                    .as_ref()
                    .map(|c| c.estimated_size())
                    .unwrap_or(0)
        }

        pub fn path(&self) -> &[u8] {
            let mut path_name = bun_url::URL::parse(self.pathlike.slice()).s3_path();
            // normalize start and ending
            if bun_core::strings::ends_with(path_name, b"/") {
                path_name = &path_name[0..path_name.len()];
            } else if let Some(rest) = path_name.strip_suffix(b"\\") {
                path_name = rest;
            }
            if let [b'/' | b'\\', rest @ ..] = path_name {
                path_name = rest;
            }
            path_name
        }

        pub fn init(
            pathlike: PathLike<'static>,
            mime_type: Option<MimeType>,
            credentials: bun_s3_signing::S3Credentials,
        ) -> S3 {
            S3 {
                credentials: Some(RefPtr::new(credentials)),
                pathlike,
                mime_type: mime_type.unwrap_or(bun_http_types::MimeType::OTHER),
                options: bun_s3_signing::MultiPartUploadOptions::default(),
                acl: None,
                storage_class: None,
                request_payer: false,
            }
        }
    }

    // No explicit `Drop`: the owned fields (`pathlike`, `credentials`) are
    // all released by `PathLike::drop` / `Option<Arc<_>>::drop`.

    // ────────────────────────────────────────────────────────────────────
    // Parts
    // ────────────────────────────────────────────────────────────────────

    /// What a `Blob` with files in it is made of, in order. The files stay on disk until somebody reads the `Blob`.
    pub struct Parts {
        pub parts: Box<[Part]>,
        pub size: SizeType,
    }

    #[derive(Clone)]
    pub struct Part {
        /// `Bytes`, or a regular `File`.
        pub store: RefPtr<Store>,
        pub offset: SizeType,
        pub size: SizeType,
        /// Of the file when it became a part.
        pub version: Option<FileVersion>,
    }

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub struct FileVersion {
        pub size: SizeType,
        /// Seconds and nanoseconds.
        pub modified: (i64, i64),
    }

    impl Parts {
        pub fn memory_cost(&self) -> usize {
            let parts = self.parts.iter().map(|part| part.store.memory_cost());
            size_of_val(&*self.parts) + parts.sum::<usize>()
        }

        fn memory_per_holder(&self) -> usize {
            let parts = (self.parts.iter()).map(|part| part.store.memory_per_holder());
            size_of_val(&*self.parts) + parts.sum::<usize>()
        }
    }

    // ────────────────────────────────────────────────────────────────────
    // Store impl
    // ────────────────────────────────────────────────────────────────────

    impl Store {
        #[inline]
        pub fn new(data: Data, mime_type: MimeType) -> Store {
            Store {
                data,
                mime_type,
                ref_count: bun_ptr::ThreadSafeRefCount::init(),
                is_all_ascii: IsAllAscii::default(),
            }
        }

        /// Takes ownership of
        /// `bytes`. Returns a +1-ref heap `Store`.
        pub fn init(bytes: Vec<u8>) -> RefPtr<Store> {
            RefPtr::new(Store::new(
                Data::Bytes(Bytes::init(bytes)),
                bun_http_types::MimeType::NONE,
            ))
        }

        pub fn get_path(&self) -> Option<&[u8]> {
            match &self.data {
                Data::Bytes(bytes) => {
                    let n = &bytes.stored_name[..];
                    if n.is_empty() { None } else { Some(n) }
                }
                Data::File(file) => {
                    if let PathOrFileDescriptor::Path(path) = &file.pathlike {
                        Some(path.slice())
                    } else {
                        None
                    }
                }
                Data::S3(s3) => Some(s3.pathlike.slice()),
                Data::Parts(_) => None,
            }
        }

        pub fn memory_cost(&self) -> usize {
            if self.has_one_ref() {
                core::mem::size_of::<Self>()
                    + match &self.data {
                        Data::Bytes(bytes) => bytes.len() as usize,
                        Data::File(_) => 0,
                        Data::S3(s3) => s3.estimated_size(),
                        Data::Parts(parts) => parts.memory_cost(),
                    }
            } else {
                0
            }
        }

        /// The bytes in memory, divided among those who hold them now. For an owner that goes on to hold them when the others
        /// are gone.
        pub fn memory_per_holder(&self) -> usize {
            let size = match &self.data {
                Data::Bytes(bytes) => bytes.len() as usize,
                Data::File(_) | Data::S3(_) => 0,
                Data::Parts(parts) => parts.memory_per_holder(),
            };
            size / self.ref_count.get().max(1) as usize
        }

        #[inline]
        pub fn size(&self) -> SizeType {
            match &self.data {
                Data::Bytes(b) => b.len(),
                Data::File(_) | Data::S3(_) => MAX_SIZE,
                Data::Parts(parts) => parts.size,
            }
        }

        #[inline]
        pub fn shared_view(&self) -> &[u8] {
            if let Data::Bytes(bytes) = &self.data {
                return bytes.slice();
            }
            &[]
        }

        /// Clamped: `offset` and `size` may come from untrusted structured-clone data.
        pub fn view(&self, offset: SizeType, size: SizeType) -> &[u8] {
            let slice = self.shared_view();
            let slice = &slice[slice.len().min(offset as usize)..];
            &slice[..slice.len().min(size as usize)]
        }

        #[inline]
        fn has_one_ref(&self) -> bool {
            self.ref_count.has_one_ref()
        }

        /// As `Arc::get_mut`.
        #[inline]
        pub fn get_mut(this: &mut RefPtr<Store>) -> Option<&mut Data> {
            // SAFETY: `this` is the only ref, and is borrowed mutably.
            this.has_one_ref()
                .then(|| unsafe { &mut (*this.as_ptr()).data })
        }
    }

    // SAFETY: `Store`'s refcount is atomic and its payload is either
    // immutable-after-init or guarded by callers.
    unsafe impl Send for Store {}
    // SAFETY: `Store::ref_count` is atomic; `&Store` gives no unguarded
    // interior mutation.
    unsafe impl Sync for Store {}
}
pub use store::Store;

/// The classes of `bun_runtime` that a structured clone takes.
pub mod serializable {
    use bun_alloc::AllocError;
    use bun_core::RacyBytes;

    use crate::JSValue;
    use crate::bindgen::{JsHeap, JsLocal};

    #[derive(Clone, Copy, PartialEq, Eq)]
    pub enum Class {
        Blob,
        BlockList,
        Histogram,
    }

    /// What an object and its clones have in common.
    pub trait Shared: Send + Sync {
        fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a>;
    }

    bun_core::declare_linked! {
        fn __bun_serializable_class(value: JSValue) -> Option<Class>;
        fn __bun_share_with_clones(value: JSValue) -> Option<Box<dyn Shared>>;
        fn __bun_write_blob(value: JSValue, to: &mut dyn bun_io::Write) -> bool;
        fn __bun_read_blob(
            heap: &JsHeap<'_>,
            from: &mut RacyBytes<'_>,
        ) -> Result<Option<JSValue>, AllocError>;
    }

    impl Class {
        pub(crate) fn of(value: JSValue) -> Option<Self> {
            __bun_serializable_class(value)
        }
    }

    /// `None` unless it is a `BlockList` or a `Histogram`.
    pub(crate) fn share(value: JSValue) -> Option<Box<dyn Shared>> {
        __bun_share_with_clones(value)
    }

    /// False if it is no `Blob`.
    pub(crate) fn write_blob(value: JSValue, to: &mut dyn bun_io::Write) -> bool {
        __bun_write_blob(value, to)
    }

    /// `None` if the record is not valid.
    pub(crate) fn read_blob<'a>(
        heap: &JsHeap<'a>,
        from: &mut RacyBytes<'_>,
    ) -> Result<Option<JsLocal<'a>>, AllocError> {
        Ok(__bun_read_blob(heap.default_realm(), from)?.map(|it| JsLocal::new(heap, it)))
    }
}
