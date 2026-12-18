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
use core::sync::atomic::AtomicUsize;
use core::sync::atomic::Ordering::{Relaxed, SeqCst};
use std::sync::Arc;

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
    /// What [`Blob::new`] counted for a JS object, without the bytes of a bytes store: see [`Blob::estimated_size`].
    reported_estimated_size: Cell<usize>,
    pub size: Cell<SizeType>,
    pub offset: Cell<SizeType>,
    pub store: StoreSlot,
    pub content_type: JsCell<BlobContentType>,
    pub content_type_was_set: Cell<bool>,
    /// Cached encoding probe of `shared_view()`.
    pub charset: Cell<AsciiStatus>,
    pub interface: Cell<BlobInterface>,
    /// Set while these are, or were, the bytes of a Request or Response body.
    pub body_facts: Cell<BodyFacts>,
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
            store: StoreSlot::new(None),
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
    /// Heap-promote, for a JS object. It reports [`Self::estimated_size`] to the GC.
    #[inline]
    pub fn new(blob: Blob) -> RefPtr<RefCountedBlob> {
        blob.reported_estimated_size.set(blob.cost_without_bytes());
        blob.store.join();
        Self::new_unreported(blob)
    }

    /// Heap-promote, for a holder that is not a JS object. The GC does not hear of it.
    #[inline]
    pub fn new_unreported(blob: Blob) -> RefPtr<RefCountedBlob> {
        RefPtr::new(RefCountedBlob {
            blob,
            ref_count: RefCount::init(),
        })
    }

    /// What the JS object reports to the GC, when it is created and each time it is marked. A marking thread
    /// calls it while JavaScript runs: it reads what [`Self::new`] wrote, and atomics.
    #[inline]
    pub fn estimated_size(&self) -> usize {
        self.reported_estimated_size.get() + self.store.reported_bytes()
    }

    /// The in-memory size of this view, for a holder that is not a JS `Blob`. It counts the viewed bytes
    /// whoever else has the store. Not the size on disk.
    pub fn memory_cost(&self) -> usize {
        let viewed = match self.store().map(|store| &store.data) {
            Some(store::Data::Bytes(bytes)) => {
                let viewed = if self.size.get() != MAX_SIZE {
                    self.size.get()
                } else {
                    bytes.len()
                };
                size_of::<Store>() + bytes.stored_name.len() + viewed as usize
            }
            _ => 0,
        };
        self.cost_without_bytes() + viewed
    }

    /// The type and name this `Blob` owns, and a file or S3 store. A bytes store is counted apart.
    fn cost_without_bytes(&self) -> usize {
        let content_type = self.content_type.get();
        let store = match self.store().map(|store| &store.data) {
            None | Some(store::Data::Bytes(_)) => 0,
            Some(store::Data::File(file)) => size_of::<Store>() + file.pathlike.estimated_size(),
            Some(store::Data::S3(s3)) => size_of::<Store>() + s3.estimated_size(),
        };
        store
            + content_type.as_slice().len() * usize::from(content_type.is_owned())
            + self.name.get().byte_slice().len()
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
            reported_estimated_size: Cell::new(0),
            size: Cell::new(self.size.get()),
            offset: Cell::new(self.offset.get()),
            store: StoreSlot::new(self.store.get().clone()),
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
            store::Data::Bytes(_) => None,
        }
    }

    /// `Blob.isS3()` — backed by an S3 `Store::S3`.
    #[inline]
    pub fn is_s3(&self) -> bool {
        matches!(self.store.get().as_deref(), Some(s) if matches!(s.data, store::Data::S3(_)))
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
        }
    }
}

// ──────────────────────────────────────────────────────────────────────────
// StoreSlot
// ──────────────────────────────────────────────────────────────────────────

use store::GcAccount;

/// A `Blob`'s ref on its store, and its part in reporting the bytes of a bytes store to the GC.
///
/// N JS `Blob`s can share a store (`slice()`, `new Blob([blob])`, `response.blob()`), and the bytes are there once.
/// One of them reports the bytes and the others report 0. It is the first that [`Blob::new`] saw. Once that one no
/// longer has the store, it is the first of the others that is marked: an object that was not marked again since
/// the last full collection is not counted, so the next full collection is the first to count the store again.
/// Until then [`report_orphans`] has the bytes counted.
///
/// A `Blob` that is not a JS object's reports nothing, and its `share` is 0.
pub struct StoreSlot {
    store: JsCell<Option<RefPtr<Store>>>,
    /// Written by [`Self::join`], before the JS object exists. A marking thread reads it.
    /// - `bytes << 2 | FIRST`: this `Blob` claimed the store, and reports `bytes`.
    /// - an `Arc<GcAccount>` pointer: the store was claimed, and this `Blob` reports once it is the `reporter`.
    /// - the pointer `| LEFT`: the same, and `store` is no longer that store.
    ///
    /// The pointer is a ref, which `drop` releases: a marking thread reads through it.
    share: AtomicUsize,
}

impl StoreSlot {
    const FIRST: usize = 0b01;
    const LEFT: usize = 0b10;
    const TAG: usize = 0b11;

    #[inline]
    pub const fn new(store: Option<RefPtr<Store>>) -> Self {
        Self {
            store: JsCell::new(store),
            share: AtomicUsize::new(0),
        }
    }

    #[inline(always)]
    pub fn get(&self) -> &Option<RefPtr<Store>> {
        self.store.get()
    }

    #[inline]
    pub fn set(&self, store: Option<RefPtr<Store>>) {
        drop(self.replace(store));
    }

    /// A JS `Blob` reports nothing for the store it is given here.
    #[inline]
    pub fn replace(&self, store: Option<RefPtr<Store>>) -> Option<RefPtr<Store>> {
        let old = self.store.replace(store);
        if let Some(old) = &old {
            self.leave(old, false);
        }
        old
    }

    /// The data of the store, if this is the only ref on it. As [`Store::get_mut`].
    #[inline]
    pub fn data_mut(&mut self) -> Option<&mut store::Data> {
        self.store.as_mut().as_mut().and_then(Store::get_mut)
    }

    /// The address is the same for as long as a JS object has the `Blob`.
    #[inline(always)]
    fn id(&self) -> usize {
        core::ptr::from_ref(self).addr()
    }

    fn join(&self) {
        debug_assert_eq!(self.share.load(Relaxed), 0);
        let Some(store) = self.store.get() else {
            return;
        };
        let Some(bytes) = store.bytes_for_gc() else {
            return;
        };
        let share = match store.gc_report.join(store, bytes) {
            None => bytes << 2 | Self::FIRST,
            Some(account) => {
                report_orphans();
                Arc::into_raw(account).expose_provenance()
            }
        };
        // Relaxed: no other thread has this `Blob` before it is a JS object's.
        self.share.store(share, Relaxed);
    }

    /// On any thread.
    #[inline]
    fn reported_bytes(&self) -> usize {
        let share = self.share.load(SeqCst);
        if share & Self::TAG == Self::FIRST {
            return share >> 2;
        }
        if share == 0 || share & Self::TAG == Self::LEFT {
            return 0;
        }
        // SAFETY: `share` is a ref on the account, which `drop` releases, and the JS object is alive.
        let account = unsafe { &*core::ptr::with_exposed_provenance::<GcAccount>(share) };
        let reporter = account.reporter.load(SeqCst);
        if reporter == self.id() {
            return account.bytes.load(SeqCst);
        }
        if reporter != GcAccount::OPEN {
            return 0;
        }
        self.take_over(account, share)
    }

    #[cold]
    fn take_over(&self, account: &GcAccount, share: usize) -> usize {
        let id = self.id();
        match account
            .reporter
            .compare_exchange(GcAccount::OPEN, id, SeqCst, SeqCst)
        {
            Ok(_) => {}
            // The JS thread and a marking thread can both ask.
            Err(now) if now == id => {}
            Err(_) => return 0,
        }
        // `leave` wrote `LEFT` and then gave up the report. If that came before the exchange, it gave up nothing.
        if self.share.load(SeqCst) != share {
            let _ = account
                .reporter
                .compare_exchange(id, GcAccount::OPEN, SeqCst, SeqCst);
            return 0;
        }
        account.bytes.load(SeqCst)
    }

    /// This `Blob` no longer has `store`. On the thread of the `Blob`.
    fn leave(&self, store: &Store, dropped: bool) {
        // Relaxed: only this thread writes it.
        let share = self.share.load(Relaxed);
        if share == 0 || share & Self::TAG == Self::LEFT {
            return;
        }
        if share & Self::TAG == Self::FIRST {
            if dropped {
                // The store goes with the last ref.
                if store.has_one_ref() {
                    return;
                }
            } else {
                // Relaxed: a marking thread that reads the old value reports the bytes once more.
                self.share.store(0, Relaxed);
            }
            let Some(account) = store.gc_report.leave() else {
                return;
            };
            if account
                .reporter
                .compare_exchange(GcAccount::FIRST, GcAccount::OPEN, SeqCst, SeqCst)
                .is_ok()
            {
                orphaned(account, 2);
            }
            return;
        }
        if !dropped {
            self.share.store(share | Self::LEFT, SeqCst);
        }
        // SAFETY: as in `reported_bytes`.
        let account = unsafe { &*core::ptr::with_exposed_provenance::<GcAccount>(share) };
        if account
            .reporter
            .compare_exchange(self.id(), GcAccount::OPEN, SeqCst, SeqCst)
            .is_ok()
        {
            // SAFETY: `share` is a ref on the account.
            let account = unsafe {
                Arc::increment_strong_count(account);
                Arc::from_raw(account)
            };
            orphaned(account, 3);
        }
    }
}

impl Drop for StoreSlot {
    fn drop(&mut self) {
        let share = *self.share.get_mut();
        if share == 0 {
            return;
        }
        if let Some(store) = self.store.get() {
            self.leave(store, true);
        }
        if share & Self::TAG != Self::FIRST {
            // SAFETY: the ref that `join` stored. No marking thread reads it: the JS object is dead.
            drop(unsafe {
                Arc::from_raw(core::ptr::with_exposed_provenance::<GcAccount>(
                    share & !Self::TAG,
                ))
            });
        }
    }
}

/// The `Blob` that reported the store of `account` no longer has it. `held` is the refs that the store and the
/// caller have on `account`: any more is another JS `Blob`, which reports once it is marked. Its object can be
/// dead and not yet swept, and the sweep that runs this destroys it next. So the report waits for
/// [`report_orphans`].
fn orphaned(account: Arc<GcAccount>, held: usize) {
    if Arc::strong_count(&account) <= held {
        return;
    }
    let Some(vm) = crate::virtual_machine::VirtualMachine::get_or_null() else {
        return;
    };
    if vm.is_shutting_down() {
        return;
    }
    vm.orphaned_blob_stores.with_mut(|list| list.push(account));
}

/// Has the GC count the stores whose reporter is gone while another JS `Blob` has them, until the next full
/// collection marks that one. Otherwise an old object keeps the store, the heap looks small, and no full collection
/// comes to free it. It runs when a JS `Blob` is made for a store that has one: no store is orphaned without that.
fn report_orphans() {
    let Some(vm) = crate::virtual_machine::VirtualMachine::get_or_null() else {
        return;
    };
    if vm.orphaned_blob_stores.get().is_empty() {
        return;
    }
    // Taken out first: the report can collect, and a sweep adds to the list.
    let orphans = vm.orphaned_blob_stores.replace(Vec::new());
    let mut bytes: usize = 0;
    for account in orphans {
        let size = account.bytes.load(SeqCst);
        // One ref is this one, one is the store's (`size` is 0 without it), and the rest are JS `Blob`s.
        if size != 0
            && account.reporter.load(SeqCst) == GcAccount::OPEN
            && Arc::strong_count(&account) > 2
        {
            bytes = bytes.saturating_add(size);
        }
    }
    if bytes != 0 {
        vm.jsc_vm().report_extra_memory(bytes);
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
        pub(super) gc_report: GcReport,
    }

    /// Which JS `Blob` reports the bytes of a [`Store`] to the GC: see [`StoreSlot`].
    pub(super) struct GcReport(AtomicUsize);

    /// What the JS `Blob`s of a store share, once there is a second one. The store has a ref, and so has each of
    /// them but the first.
    pub(crate) struct GcAccount {
        /// [`Self::OPEN`], [`Self::FIRST`], or the [`StoreSlot::id`] of the one that reports.
        pub(super) reporter: AtomicUsize,
        /// 0 once the store is freed.
        pub(super) bytes: AtomicUsize,
    }

    impl GcAccount {
        /// The one that reported no longer has the store. The first that is marked takes over.
        pub(super) const OPEN: usize = 0;
        /// The `Blob` that claimed the store reports, from its own `share`.
        pub(super) const FIRST: usize = 1;
    }

    impl GcReport {
        const UNCLAIMED: usize = 0;
        /// One JS `Blob` reports the store, and there is no [`GcAccount`].
        const CLAIMED: usize = 1;
        // Otherwise an `Arc<GcAccount>` pointer, which is a ref, until the store is dropped.

        /// For a `Blob` of `store` that a JS object is about to have. `None`: it is the first, and reports `bytes`.
        pub(super) fn join(&self, store: &Store, bytes: usize) -> Option<Arc<GcAccount>> {
            let mut state = self.0.load(SeqCst);
            loop {
                match state {
                    Self::UNCLAIMED => {
                        if store.has_one_ref() {
                            // Relaxed: the caller has the only ref, so no other thread has the store.
                            self.0.store(Self::CLAIMED, Relaxed);
                            return None;
                        }
                        match self
                            .0
                            .compare_exchange(state, Self::CLAIMED, SeqCst, SeqCst)
                        {
                            Ok(_) => return None,
                            Err(now) => state = now,
                        }
                    }
                    Self::CLAIMED => {
                        let account = Arc::new(GcAccount {
                            reporter: AtomicUsize::new(GcAccount::FIRST),
                            bytes: AtomicUsize::new(bytes),
                        });
                        let new = Arc::into_raw(account.clone());
                        match self.0.compare_exchange(
                            state,
                            new.expose_provenance(),
                            SeqCst,
                            SeqCst,
                        ) {
                            Ok(_) => return Some(account),
                            Err(now) => {
                                // SAFETY: the ref that `into_raw` made.
                                drop(unsafe { Arc::from_raw(new) });
                                state = now;
                            }
                        }
                    }
                    _ => return Some(Self::account(state)),
                }
            }
        }

        /// The `Blob` that [`Self::join`] gave `None` no longer has the store. The account, if there are others.
        pub(super) fn leave(&self) -> Option<Arc<GcAccount>> {
            match self
                .0
                .compare_exchange(Self::CLAIMED, Self::UNCLAIMED, SeqCst, SeqCst)
            {
                Ok(_) => None,
                Err(state) => {
                    debug_assert_ne!(state, Self::UNCLAIMED);
                    Some(Self::account(state))
                }
            }
        }

        fn account(state: usize) -> Arc<GcAccount> {
            let account = core::ptr::with_exposed_provenance::<GcAccount>(state);
            // SAFETY: the store has a ref on the account until it is dropped, and the caller has the store.
            unsafe {
                Arc::increment_strong_count(account);
                Arc::from_raw(account)
            }
        }
    }

    impl Drop for GcReport {
        fn drop(&mut self) {
            let state = *self.0.get_mut();
            if state > Self::CLAIMED {
                // SAFETY: the ref of the store.
                let account = unsafe {
                    Arc::from_raw(core::ptr::with_exposed_provenance::<GcAccount>(state))
                };
                account.bytes.store(0, SeqCst);
            }
        }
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
    }

    /// Discriminant-only tag for `Data`.
    #[derive(Clone, Copy, PartialEq, Eq, Debug)]
    pub enum DataTag {
        Bytes,
        File,
        S3,
    }

    impl Data {
        bun_core::enum_unwrap!(pub Data, File  => fn as_file  / as_file_mut  -> File);
        bun_core::enum_unwrap!(pub Data, S3    => fn as_s3    / as_s3_mut    -> S3);
    }

    #[repr(u8)]
    pub enum SerializeTag {
        File = 0,
        Bytes = 1,
        Empty = 2,
        /// Nobody can read it: the credentials are not in the record.
        S3 = 3,
    }

    impl SerializeTag {
        #[inline]
        pub fn from_raw(raw: u8) -> Option<Self> {
            match raw {
                0 => Some(Self::File),
                1 => Some(Self::Bytes),
                2 => Some(Self::Empty),
                3 => Some(Self::S3),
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
            if bun_core::strings::starts_with(path_name, b"/")
                || bun_core::strings::starts_with(path_name, b"\\")
            {
                path_name = &path_name[1..];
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
                gc_report: GcReport(AtomicUsize::new(GcReport::UNCLAIMED)),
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
            }
        }

        pub fn memory_cost(&self) -> usize {
            if self.has_one_ref() {
                core::mem::size_of::<Self>()
                    + match &self.data {
                        Data::Bytes(bytes) => bytes.len() as usize,
                        Data::File(_) => 0,
                        Data::S3(s3) => s3.estimated_size(),
                    }
            } else {
                0
            }
        }

        #[inline]
        pub fn size(&self) -> SizeType {
            match &self.data {
                Data::Bytes(b) => b.len(),
                Data::File(_) | Data::S3(_) => MAX_SIZE,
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
        pub(super) fn has_one_ref(&self) -> bool {
            self.ref_count.has_one_ref()
        }

        /// What the JS `Blob` that reports a bytes store counts for it. Bytes in the executable are not allocated.
        pub(super) fn bytes_for_gc(&self) -> Option<usize> {
            let Data::Bytes(bytes) = &self.data else {
                return None;
            };
            let allocated = match &bytes.storage {
                Storage::Static(_) => 0,
                _ => bytes.slice().len(),
            };
            Some(size_of::<Self>() + bytes.stored_name.len() + allocated)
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
