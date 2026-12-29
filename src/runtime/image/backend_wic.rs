//! Windows system codec backend for `Bun.Image`, via the Windows Imaging
//! Component (WIC).
//!
//! WIC is COM: there is no flat C API to dlsym, so "lazy load" here means
//! `CoCreateInstance(CLSID_WICImagingFactory)` on first use. ole32 is a
//! load-time dependency of any process that touches the shell, so linking it
//! is free; `windowscodecs.dll` itself is pulled in by COM when the factory
//! is created. Any HRESULT failure on that first path (nano-server without
//! the WIC feature, sandbox blocking COM, …) yields `error.BackendUnavailable`
//! and the caller falls through to the static codecs.
//!
//! Decode:  factory.CreateStream + InitializeFromMemory(input)
//!          → factory.CreateDecoderFromStream
//!          → decoder.GetFrame(0)
//!          → frame.GetSize → guard(max_pixels)
//!          → WICConvertBitmapSource(GUID_WICPixelFormat32bppRGBA, frame)
//!          → converted.CopyPixels(null, stride, out)
//!
//! Encode:  CreateStreamOnHGlobal(null)      (growable in-memory IStream)
//!          → factory.CreateEncoder(containerGUID)
//!          → encoder.Initialize(stream)
//!          → encoder.CreateNewFrame → frame.Initialize/SetSize/SetPixelFormat
//!          → frame.WritePixels(rgba)
//!          → frame.Commit → encoder.Commit
//!          → IStream::Seek(0,CUR) for the logical length
//!          → GetHGlobalFromStream → GlobalLock → dupe to default_allocator
//!
//! Thread-safety: WIC requires COM to be initialised on the calling thread.
//! Bun's image work runs on `WorkPool` threads with no prior COM init, so we
//! call `CoInitializeEx(COINIT_MULTITHREADED)` once per thread via a
//! threadlocal flag; MTA is fine for WIC and means the factory pointer can be
//! shared across pool threads.

#![cfg(windows)]
#![allow(non_snake_case, non_upper_case_globals)]

use bun_core::{CStrRef, LosslessFrom, WStrRef, bytes_at};
use bun_sys::windows::kernel32::Null;
use core::cell::Cell;
use core::ffi::{CStr, c_int, c_uint, c_void};
use core::marker::PhantomData;
use core::mem::ManuallyDrop;
use core::ptr;
use core::sync::atomic::AtomicPtr;
use std::sync::Once;

use crate::image::codecs;

/// `codecs::Error` plus `BackendUnavailable`; the variants used in this file
/// are inlined here and `split()`
/// below maps them back onto `codecs::Error` for the caller.
#[derive(Debug, Copy, Clone, Eq, PartialEq, thiserror::Error, strum::IntoStaticStr)]
pub enum BackendError {
    #[error("BackendUnavailable")]
    BackendUnavailable,
    #[error("DecodeFailed")]
    DecodeFailed,
    #[error("EncodeFailed")]
    EncodeFailed,
    #[error("TooManyPixels")]
    TooManyPixels,
    #[error("OutOfMemory")]
    OutOfMemory,
}
use BackendError::*;

impl BackendError {
    /// Reshape into the
    /// caller's `Result<Option<T>, codecs::Error>` convention used by
    /// `codecs.rs` (`Ok(None)` = BackendUnavailable → fall through to the
    /// pure-Rust codec path).
    #[inline]
    pub(crate) fn split<T>(r: Result<T, Self>) -> Result<Option<T>, codecs::Error> {
        match r {
            Ok(v) => Ok(Some(v)),
            Err(Self::BackendUnavailable) => Ok(None),
            Err(Self::DecodeFailed) => Err(codecs::Error::DecodeFailed),
            Err(Self::EncodeFailed) => Err(codecs::Error::EncodeFailed),
            Err(Self::TooManyPixels) => Err(codecs::Error::TooManyPixels),
            Err(Self::OutOfMemory) => Err(codecs::Error::OutOfMemory),
        }
    }
}

bun_core::oom_from_alloc!(BackendError);

pub(crate) fn decode(bytes: &[u8], max_pixels: u64) -> Result<codecs::Decoded, BackendError> {
    let f = factory()?;
    // IWICStream::InitializeFromMemory takes a DWORD count, and the method truncates.
    // Drop to BackendUnavailable so codecs.decode() falls
    // through to the static decoder (bmp/gif) or surfaces UnsupportedOn
    // Platform (tiff/heic/avif) on a >4 GiB input.
    if bytes.len() as u64 > u32::MAX as u64 {
        return Err(BackendUnavailable);
    }

    let stream = create(|out| f.create_stream(out)).ok_or(BackendUnavailable)?;
    if stream.initialize_from_memory(bytes) < 0 {
        return Err(DecodeFailed);
    }

    // vendor GUID null = let WIC pick.
    let opts = WICDecodeOptions::MetadataCacheOnDemand;
    let dec =
        create(|out| f.create_decoder_from_stream(&stream, None, opts, out)).ok_or(DecodeFailed)?;

    let frame = create(|out| dec.get_frame(Frame::First, out)).ok_or(DecodeFailed)?;

    let mut w: u32 = 0;
    let mut h: u32 = 0;
    if frame.get_size(&mut w, &mut h) < 0 || w == 0 || h == 0 {
        return Err(DecodeFailed);
    }
    if (w as u64) * (h as u64) > max_pixels {
        return Err(TooManyPixels);
    }

    // WIC frames come in whatever pixel format the codec emits; normalise to
    // straight-alpha RGBA8 in one hop.
    let convert_fn = wicConvertBitmapSource
        .get()
        .copied()
        .ok_or(BackendUnavailable)?;
    let conv =
        create(|out| convert_fn(&GUID_WICPixelFormat32bppRGBA, &frame, out)).ok_or(DecodeFailed)?;

    // Compute stride/size in u64 first: with `maxPixels` raised past ~1.07B,
    // `w * 4` can wrap u32 (0x4000_0001×4 → 4); the checked cast below is a
    // process abort, not silent truncation.
    let stride: u64 = (w as u64) * 4;
    let out_len: u64 = stride * (h as u64);
    // CopyPixels takes UINT byte-count + UINT stride — same DWORD ceiling.
    if out_len > u32::MAX as u64 {
        return Err(TooManyPixels);
    }
    let mut out = vec![0u8; usize::lossless_from(out_len)];
    // SAFETY: `conv` has the `w` by `h` pixels of `frame`, 4 bytes each.
    if unsafe { conv.copy_pixels(u32::try_from(stride).expect("int cast"), &mut out) } < 0 {
        return Err(DecodeFailed);
    }

    // System backends colour-manage into sRGB during decode (WICConvertBitmapSource
    // → 32bppRGBA), so the source ICC profile is consumed, not forwarded.
    Ok(codecs::Decoded {
        rgba: out,
        width: w,
        height: h,
        icc_profile: None,
    })
}

pub(crate) fn encode(
    rgba: &[u8],
    width: u32,
    height: u32,
    opts: &codecs::EncodeOptions,
) -> Result<Vec<u8>, BackendError> {
    // Punt to the static codecs for everything WIC can't express the same way:
    //   • palette PNG — WIC's PNG encoder won't quantise for us;
    //   • lossless WebP — Windows ships a WebP *decoder* only, and even where
    //     an encoder exists there's no lossless flag in the property bag;
    // codecs.encode() only routes .heic/.avif here; jpeg/png/webp use the
    // static codecs unconditionally so output (and the quality scale) is
    // identical across platforms.
    debug_assert!(opts.format == codecs::Format::Heic || opts.format == codecs::Format::Avif);
    // WritePixels/WriteSource take a UINT byte count — same DWORD ceiling
    // as CopyPixels (maxPixels-raised edge).
    if rgba.len() as u64 > u32::MAX as u64 {
        return Err(BackendUnavailable);
    }
    if u64::from(width) * u64::from(height) > rgba.len() as u64 / 4 {
        return Err(EncodeFailed);
    }

    let f = factory()?;

    // null hglobal = let COM allocate.
    let stream = create(|out| CreateStreamOnHGlobal(None, 1, out)).ok_or(BackendUnavailable)?;

    // WINCODEC_ERR_COMPONENTNOTFOUND when the HEIF/AV1 store extension isn't
    // installed → BackendUnavailable so codecs.encode() falls through to
    // UnsupportedOnPlatform instead of a generic "encode failed".
    let guid = container_guid(opts.format).ok_or(BackendUnavailable)?;
    let enc = create(|out| f.create_encoder(guid, None, out)).ok_or(BackendUnavailable)?;
    if enc.initialize(&stream, WICBitmapEncoderCacheOption::NoCache) < 0 {
        return Err(EncodeFailed);
    }

    let (frame, bag) = enc.create_new_frame().ok_or(EncodeFailed)?;
    let props = bag.as_deref();

    // Thread `quality` and the HEIF sub-codec through the IPropertyBag2 the
    // encoder hands back. Both go via the C++ shim so the SDK's own VARIANT/
    // PROPBAG2 layout is authoritative. ImageQuality (VT_R4 [0,1]) is best-
    // effort; HeifCompressionMethod is load-bearing — see the comment on the
    // constant — so a Write failure on it means the codec doesn't recognise
    // the option (pre-21H2 encoder, or AV1 extension missing) and we surface
    // BackendUnavailable → UnsupportedOnPlatform instead of risking the
    // wrong container.
    let _ = bun_wic_propbag_write_f32(
        props,
        bun_core::wstr!("ImageQuality").into(),
        (opts.quality as f32) / 100.0,
    );
    let method: u8 = if opts.format == codecs::Format::Avif {
        WICHeifCompressionAV1
    } else {
        WICHeifCompressionHEVC
    };
    let name = bun_core::wstr!("HeifCompressionMethod");
    if bun_wic_propbag_write_u8(props, name.into(), method) == 0 {
        return Err(BackendUnavailable);
    }
    if frame.initialize(props) < 0 {
        return Err(EncodeFailed);
    }
    if frame.set_size(width, height) < 0 {
        return Err(EncodeFailed);
    }
    // SetPixelFormat is in/out — the codec rewrites `pf` to its native sink
    // (the HEIF encoder wants 32bppBGRA, not RGBA). When it doesn't move,
    // WritePixels straight from our buffer; when it does, wrap our RGBA as a
    // WIC bitmap, let WICConvertBitmapSource do the channel swap, and feed
    // the result via WriteSource. This is the documented dance; without it
    // .heic()/.avif() always rejected on Windows.
    let mut pf = GUID_WICPixelFormat32bppRGBA;
    if frame.set_pixel_format(&mut pf) < 0 {
        return Err(EncodeFailed);
    }
    let stride: u32 = width * 4;
    if pf == GUID_WICPixelFormat32bppRGBA {
        // SAFETY: tested at the top, for the size and the format that `frame` was given.
        if unsafe { frame.write_pixels(height, stride, rgba) } < 0 {
            return Err(EncodeFailed);
        }
    } else {
        // SAFETY: tested at the top.
        let src = unsafe {
            f.create_bitmap_from_memory(width, height, &GUID_WICPixelFormat32bppRGBA, stride, rgba)
        }
        .ok_or(EncodeFailed)?;
        let convert_fn = wicConvertBitmapSource
            .get()
            .copied()
            .ok_or(BackendUnavailable)?;
        let conv = create(|out| convert_fn(&pf, &src, out)).ok_or(EncodeFailed)?;
        if frame.write_source(&conv, None) < 0 {
            return Err(EncodeFailed);
        }
    }
    if frame.commit() < 0 {
        return Err(EncodeFailed);
    }
    if enc.commit() < 0 {
        return Err(EncodeFailed);
    }

    // Logical length, not allocation size: GlobalSize() returns the HGLOBAL's
    // rounded-up allocation, which is ≥ what the encoder actually wrote and
    // would tack uninitialised heap bytes onto every output. The encoder writes
    // sequentially from offset 0 and never seeks back, so the stream's current
    // position IS the byte count. (MSDN GetHGlobalFromStream: "use IStream::Stat
    // to obtain the actual size".)
    let mut pos: u64 = 0;
    if stream.seek(0, STREAM_SEEK_CUR, &mut pos) < 0 {
        return Err(EncodeFailed);
    }

    let mut hg: *mut c_void = ptr::null_mut();
    if GetHGlobalFromStream(&stream, &mut hg) < 0 || hg.is_null() {
        return Err(EncodeFailed);
    }
    // SAFETY: the stream's memory, which outlives the lock.
    let locked = unsafe { LockedGlobal::new(hg) }.ok_or(EncodeFailed)?;
    let len = usize::lossless_from(pos);
    // SAFETY: the stream wrote `pos` bytes.
    let slice = unsafe { bun_core::ffi::slice(locked.bytes, len) };
    Ok(slice.to_vec())
}

// ───────────────────────────── COM scaffolding ──────────────────────────────
//
// A COM interface pointer is `*{ *const VTable }` — exactly one pointer in the
// object, and the vtable lays out IUnknown's three slots first, then each
// parent interface's slots, then the interface's own. Only slots we call are
// typed; the rest are `*const c_void` placeholders so offsets stay correct.

type HRESULT = i32;

#[repr(C)]
#[derive(Clone, Copy, PartialEq, Eq)]
struct GUID {
    d1: u32,
    d2: u16,
    d3: u16,
    d4: [u8; 8],
}

#[repr(C)]
struct IUnknownVTable {
    QueryInterface: *const c_void,
    AddRef: *const c_void,
    Release: unsafe extern "system" fn(*mut c_void) -> u32,
}

/// `Slot` is not called, `Slot as method(..)` gets a method, and `Slot(..)` has one written by hand.
macro_rules! interface {
    (unsafe $name:ident$(<$a:lifetime>)?, $vtable:ident {$(
        $slot:ident $(($($raw:ty),*))?
        $(as $method:ident$(<$b:lifetime>)?($($arg:ident: $ty:ty),*))?,
    )*}) => {
        // `'a`: the bytes that the object may keep.
        #[repr(C)]
        struct $name$(<$a>)? {
            vt: VTablePtr<$vtable<$($a,)? Self>>,
        }
        #[repr(C)]
        struct $vtable<$($a,)? This> {
            unk: IUnknownVTable,
            $($slot: interface!(@slot $(() ($($raw),*))? $(($(for<$b>)?) ($($ty),*))?),)*
            _m: PhantomData<($(&$a (),)? This,)>,
        }
        impl$(<$a>)? $name$(<$a>)? {$($(
            #[inline]
            fn $method$(<$b>)?(&self, $($arg: $ty),*) -> HRESULT {
                // SAFETY: only COM makes a `Self`, and this is its own vtable. The invocation vouches, like an
                // `unsafe extern` block, for slots and signatures. `decode` and `encode` call in WIC's order.
                unsafe { ((*self.vt.get()).$slot)(self, $($arg),*) }
            }
        )?)*}
    };
    (@slot) => { *const c_void };
    (@slot ($($for:tt)*) ($($ty:ty),*)) => {
        $($for)* unsafe extern "system" fn(&This, $($ty),*) -> HRESULT
    };
}

interface!(unsafe IPropertyBag2, IPropertyBag2VTable {});

// VARIANT/PROPBAG2 layout is fiddly enough (union padding, BRECORD/DECIMAL
// arms) that hand-rolling it as `extern struct` is asking for an ABI drift.
// The C++ shim uses the SDK's own headers; we just hand it the bag pointer.
unsafe extern "C" {
    safe fn bun_wic_propbag_write_f32(
        props: Option<&IPropertyBag2>,
        name: WStrRef<'static>,
        value: f32,
    ) -> i32;
    safe fn bun_wic_propbag_write_u8(
        props: Option<&IPropertyBag2>,
        name: WStrRef<'static>,
        value: u8,
    ) -> i32;
}

/// WICHeifCompressionOption — the encoder defaults to `DontCare` (= picks
/// whichever codec extension is installed), so without this `.avif()` could
/// silently emit HEIC on a machine with only the HEVC extension.
const WICHeifCompressionHEVC: u8 = 2;
const WICHeifCompressionAV1: u8 = 3;

// IStream : ISequentialStream(Read,Write) : IUnknown.
interface!(unsafe IStream, IStreamVTable {
    Read,
    Write,
    Seek as seek(dlib_move: i64, origin: u32, new_pos: &mut u64),
    // SetSize..Clone unused.
});
const STREAM_SEEK_CUR: u32 = 1;

/// What the rest of the file cannot make up.
mod com {
    use super::*;

    /// A `Cell`, so that a reference does not call COM's object frozen.
    #[repr(transparent)]
    pub(super) struct VTablePtr<V>(Cell<*const V>);

    impl<V> VTablePtr<V> {
        pub(super) fn get(&self) -> *const V {
            self.0.get()
        }
    }

    /// Owns one reference to a COM interface.
    #[repr(transparent)]
    pub(super) struct ComPtr<T>(ptr::NonNull<T>);

    impl<T> core::ops::Deref for ComPtr<T> {
        type Target = T;
        #[inline]
        fn deref(&self) -> &T {
            // SAFETY: `self` owns a reference.
            unsafe { self.0.as_ref() }
        }
    }

    impl<T> Drop for ComPtr<T> {
        fn drop(&mut self) {
            let unk = self.0.as_ptr().cast::<*const IUnknownVTable>();
            // SAFETY: every COM vtable begins with IUnknownVTable, and `self` owns a reference.
            unsafe { ((**unk).Release)(unk.cast()) };
        }
    }
}
use com::{ComPtr, VTablePtr};

/// What a creation call fills in. A call that fails leaves nothing to release.
type Out<T> = ManuallyDrop<Option<ComPtr<T>>>;

#[inline]
fn create<T>(call: impl FnOnce(&mut Out<T>) -> HRESULT) -> Option<ComPtr<T>> {
    let mut out = ManuallyDrop::new(None);
    if call(&mut out) < 0 {
        return None;
    }
    ManuallyDrop::into_inner(out)
}

#[repr(u32)]
enum WICDecodeOptions {
    MetadataCacheOnDemand = 0,
}

interface!(unsafe IWICImagingFactory, IWICImagingFactoryVTable {
    CreateDecoderFromFilename,
    CreateDecoderFromStream as create_decoder_from_stream<'a>(
        stream: &IWICStream<'a>,
        vendor: Null,
        opts: WICDecodeOptions,
        out: &mut Out<IWICBitmapDecoder<'a>>
    ),
    CreateDecoderFromFileHandle,
    CreateComponentInfo,
    CreateDecoder,
    CreateEncoder as create_encoder(
        container: &GUID,
        vendor: Null,
        out: &mut Out<IWICBitmapEncoder<'_>>
    ),
    CreatePalette,
    CreateFormatConverter,
    CreateBitmapScaler,
    CreateBitmapClipper,
    CreateBitmapFlipRotator,
    CreateStream as create_stream(out: &mut Out<IWICStream<'_>>),
    CreateColorContext,
    CreateColorTransformer,
    CreateBitmap,
    CreateBitmapFromSource,
    CreateBitmapFromSourceRect,
    CreateBitmapFromMemory(u32, u32, &GUID, u32, u32, *const u8, &mut Out<IWICBitmapSource<'_>>),
    // …remaining slots unused.
});

impl IWICImagingFactory {
    /// SAFETY: a row has at most `stride` bytes, and `buf` has `stride` bytes for each row.
    #[inline]
    unsafe fn create_bitmap_from_memory<'a>(
        &self,
        width: u32,
        height: u32,
        fmt: &GUID,
        stride: u32,
        buf: &'a [u8],
    ) -> Option<ComPtr<IWICBitmapSource<'a>>> {
        let (size, buf) = (buf.len() as u32, buf.as_ptr());
        create(|out| {
            // SAFETY: as in `interface!`, and the caller's.
            unsafe {
                ((*self.vt.get()).CreateBitmapFromMemory)(
                    self, width, height, fmt, stride, size, buf, out,
                )
            }
        })
    }
}

// IWICStream : IStream(9) : ISequentialStream(2) : IUnknown(3).
interface!(unsafe IWICStream<'a>, IWICStreamVTable {
    Read, Write,
    Seek, SetSize, CopyTo, Commit, Revert, LockRegion, UnlockRegion, Stat, Clone,
    InitializeFromIStream,
    InitializeFromFilename,
    InitializeFromMemory(*const u8, u32),
    InitializeFromIStreamRegion,
});

impl<'a> IWICStream<'a> {
    /// The stream keeps `buf`, and what is made from the stream reads it.
    #[inline]
    fn initialize_from_memory(&self, buf: &'a [u8]) -> HRESULT {
        // SAFETY: as in `interface!`. Only a decoder gets the stream, so nothing writes to it.
        unsafe { ((*self.vt.get()).InitializeFromMemory)(self, buf.as_ptr(), buf.len() as u32) }
    }
}

#[repr(u32)]
enum Frame {
    First = 0,
}

interface!(unsafe IWICBitmapDecoder<'a>, IWICBitmapDecoderVTable {
    QueryCapability,
    Initialize,
    GetContainerFormat,
    GetDecoderInfo,
    CopyPalette,
    GetMetadataQueryReader,
    GetPreview,
    GetColorContexts,
    GetThumbnail,
    GetFrameCount,
    GetFrame as get_frame(index: Frame, out: &mut Out<IWICBitmapSource<'a>>),
});

// The prefix of IWICBitmapFrameDecode, IWICBitmap and IWICFormatConverter.
interface!(unsafe IWICBitmapSource<'a>, IWICBitmapSourceVTable {
    GetSize as get_size(w: &mut u32, h: &mut u32),
    GetPixelFormat,
    GetResolution,
    CopyPalette,
    CopyPixels(Null, u32, u32, *mut u8),
});

impl IWICBitmapSource<'_> {
    /// SAFETY: a row has at most `stride` bytes, and `out` has `stride` bytes for each row.
    #[inline]
    unsafe fn copy_pixels(&self, stride: u32, out: &mut [u8]) -> HRESULT {
        // SAFETY: as in `interface!`, and the caller's.
        unsafe {
            ((*self.vt.get()).CopyPixels)(self, None, stride, out.len() as u32, out.as_mut_ptr())
        }
    }
}

#[repr(u32)]
enum WICBitmapEncoderCacheOption {
    NoCache = 2,
}

interface!(unsafe IWICBitmapEncoder<'a>, IWICBitmapEncoderVTable {
    Initialize as initialize(stream: &IStream, cache: WICBitmapEncoderCacheOption),
    GetContainerFormat,
    GetEncoderInfo,
    SetColorContexts,
    SetPalette,
    SetThumbnail,
    SetPreview,
    CreateNewFrame as create_new_frame_into(
        frame: &mut Out<IWICBitmapFrameEncode<'a>>,
        props: &mut Out<IPropertyBag2>
    ),
    Commit as commit(),
    // GetMetadataQueryWriter unused.
});

impl<'a> IWICBitmapEncoder<'a> {
    #[inline]
    fn create_new_frame(
        &self,
    ) -> Option<(
        ComPtr<IWICBitmapFrameEncode<'a>>,
        Option<ComPtr<IPropertyBag2>>,
    )> {
        let mut frame = ManuallyDrop::new(None);
        let mut props = ManuallyDrop::new(None);
        if self.create_new_frame_into(&mut frame, &mut props) < 0 {
            return None;
        }
        let props = ManuallyDrop::into_inner(props);
        ManuallyDrop::into_inner(frame).map(|f| (f, props))
    }
}

interface!(unsafe IWICBitmapFrameEncode<'a>, IWICBitmapFrameEncodeVTable {
    Initialize as initialize(props: Option<&IPropertyBag2>),
    SetSize as set_size(w: u32, h: u32),
    SetResolution,
    SetPixelFormat as set_pixel_format(pf: &mut GUID),
    SetColorContexts,
    SetPalette,
    SetThumbnail,
    WritePixels(u32, u32, u32, *const u8),
    WriteSource as write_source(src: &IWICBitmapSource<'a>, rc: Null),
    Commit as commit(),
    // GetMetadataQueryWriter unused.
});

impl<'a> IWICBitmapFrameEncode<'a> {
    /// SAFETY: a row has at most `stride` bytes, and `buf` has `stride` bytes for each line.
    #[inline]
    unsafe fn write_pixels(&self, lines: u32, stride: u32, buf: &'a [u8]) -> HRESULT {
        // SAFETY: as in `interface!`, and the caller's.
        unsafe {
            ((*self.vt.get()).WritePixels)(self, lines, stride, buf.len() as u32, buf.as_ptr())
        }
    }
}

// ───────────────────────────── GUIDs ────────────────────────────────────────

const CLSID_WICImagingFactory: GUID = GUID {
    d1: 0xcacaf262,
    d2: 0x9370,
    d3: 0x4615,
    d4: [0xa1, 0x3b, 0x9f, 0x55, 0x39, 0xda, 0x4c, 0x0a],
};
const IID_IWICImagingFactory: GUID = GUID {
    d1: 0xec5ec8a9,
    d2: 0xc395,
    d3: 0x4314,
    d4: [0x9c, 0x77, 0x54, 0xd7, 0xa9, 0x35, 0xff, 0x70],
};
const GUID_WICPixelFormat32bppRGBA: GUID = GUID {
    d1: 0xf5c7ad2d,
    d2: 0x6a8d,
    d3: 0x43dd,
    d4: [0xa7, 0xa8, 0xa2, 0x99, 0x35, 0x26, 0x1a, 0xe9],
};
const GUID_ContainerFormatJpeg: GUID = GUID {
    d1: 0x19e4a5aa,
    d2: 0x5662,
    d3: 0x4fc5,
    d4: [0xa0, 0xc0, 0x17, 0x58, 0x02, 0x8e, 0x10, 0x57],
};
const GUID_ContainerFormatPng: GUID = GUID {
    d1: 0x1b7cfaf4,
    d2: 0x713f,
    d3: 0x473c,
    d4: [0xbb, 0xcd, 0x61, 0x37, 0x42, 0x5f, 0xae, 0xaf],
};
const GUID_ContainerFormatWebp: GUID = GUID {
    d1: 0xe094b0e2,
    d2: 0x67f2,
    d3: 0x45b3,
    d4: [0xb0, 0xea, 0x11, 0x53, 0x37, 0xca, 0x7c, 0xf3],
};
const GUID_ContainerFormatHeif: GUID = GUID {
    d1: 0xe1e62521,
    d2: 0x6787,
    d3: 0x405b,
    d4: [0xa3, 0x39, 0x50, 0x07, 0x15, 0xb5, 0x76, 0x3f],
};

fn container_guid(f: codecs::Format) -> Option<&'static GUID> {
    use codecs::Format::*;
    match f {
        Jpeg => Some(&GUID_ContainerFormatJpeg),
        Png => Some(&GUID_ContainerFormatPng),
        Webp => Some(&GUID_ContainerFormatWebp),
        // WIC routes HEIC and AVIF through the same HEIF container; the
        // installed encoder (HEVC vs AV1) decides the codec. CreateEncoder
        // returns WINCODEC_ERR_COMPONENTNOTFOUND if the extension isn't
        // present, which surfaces as BackendUnavailable.
        Heic | Avif => Some(&GUID_ContainerFormatHeif),
        // Decode-only formats — codecs.encode() short-circuits before this
        // path, so this arm exists for switch exhaustiveness only.
        Bmp | Tiff | Gif => None,
    }
}

// ───────────────────────────── lazy factory ─────────────────────────────────

#[link(name = "ole32")]
unsafe extern "system" {
    safe fn CoInitializeEx(reserved: Null, flags: u32) -> HRESULT;
    fn CoCreateInstance(
        clsid: *const GUID,
        outer: *mut c_void,
        ctx: u32,
        iid: *const GUID,
        out: *mut *mut c_void,
    ) -> HRESULT;
    safe fn CreateStreamOnHGlobal(
        hglobal: Null,
        delete_on_release: c_int,
        out: &mut Out<IStream>,
    ) -> HRESULT;
    safe fn GetHGlobalFromStream(stream: &IStream, out: &mut *mut c_void) -> HRESULT;
}
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GlobalLock(h: *mut c_void) -> *mut c_void;
    fn GlobalUnlock(h: *mut c_void) -> c_int;
}

struct LockedGlobal {
    handle: *mut c_void,
    bytes: *const u8,
}

impl LockedGlobal {
    /// SAFETY: `handle` is an HGLOBAL that outlives the lock.
    unsafe fn new(handle: *mut c_void) -> Option<Self> {
        // SAFETY: fn contract.
        let bytes = unsafe { GlobalLock(handle) }.cast_const().cast::<u8>();
        (!bytes.is_null()).then(|| Self { handle, bytes })
    }
}

impl Drop for LockedGlobal {
    fn drop(&mut self) {
        // SAFETY: locked in `new`.
        unsafe { GlobalUnlock(self.handle) };
    }
}

/// `WICConvertBitmapSource` is the one flat export from windowscodecs.dll we
/// need. Loaded lazily (`DynLib::open` inside `load_factory`) so the binary
/// carries no import-table dependency on windowscodecs — nano-server / stripped
/// containers without the WIC feature still launch and just fall back.
type WICConvertBitmapSourceFn = for<'a> extern "system" fn(
    dst_fmt: &GUID,
    src: &IWICBitmapSource<'a>,
    out: &mut Out<IWICBitmapSource<'a>>,
) -> HRESULT;
// PORTING.md §Global mutable state: written once under `FACTORY_ONCE`,
// read-only thereafter. Fn pointers are `Send + Sync + Copy`, so a plain
// `OnceLock` gives a safe write-once slot (`.get().copied()` ⇔ the old
// `Option<fn>` read).
static wicConvertBitmapSource: std::sync::OnceLock<WICConvertBitmapSourceFn> =
    std::sync::OnceLock::new();

const COINIT_MULTITHREADED: u32 = 0;
const CLSCTX_INPROC_SERVER: u32 = 1;

fn factory() -> Result<&'static IWICImagingFactory, BackendError> {
    thread_local! {
        static COM_INITIALISED: Cell<bool> = const { Cell::new(false) };
    }
    static FACTORY_PTR: AtomicPtr<IWICImagingFactory> = AtomicPtr::new(ptr::null_mut());
    static FACTORY_ONCE: Once = Once::new();

    // COM apartment must be entered on the *calling* thread; the factory
    // itself is created once and shared (valid in the MTA).
    if !COM_INITIALISED.get() {
        // S_OK or S_FALSE (already initialised) are both fine.
        if CoInitializeEx(None, COINIT_MULTITHREADED) < 0 {
            return Err(BackendUnavailable);
        }
        COM_INITIALISED.set(true);
    }
    FACTORY_ONCE.call_once(|| load_factory(&FACTORY_PTR));
    // FACTORY_PTR is only written inside FACTORY_ONCE; happens-before via call_once.
    let factory = FACTORY_PTR.load(core::sync::atomic::Ordering::Relaxed);
    // SAFETY: null, or the process's factory: never released, its library stays loaded, and it is
    // free-threaded in the MTA, which this thread has entered.
    unsafe { factory.as_ref() }.ok_or(BackendUnavailable)
}

fn load_factory(factory: &AtomicPtr<IWICImagingFactory>) {
    // Resolve the one flat C export first; if windowscodecs.dll isn't present
    // we never attempt CoCreateInstance and the whole backend stays disabled.
    // SAFETY: a library of the system, which stays loaded, and the type of its export, for every
    // value of its arguments.
    let convert = unsafe {
        bun_sys::DynLib::open(b"windowscodecs.dll")
            .ok()
            .and_then(|dll| {
                dll.leak()
                    .lookup_as(bun_core::zstr!("WICConvertBitmapSource"))
            })
    };
    let Some(convert) = convert else {
        return;
    };
    let _ = wicConvertBitmapSource.set(convert);

    let mut out: *mut c_void = ptr::null_mut();
    // SAFETY: GUIDs are static; out is a valid out-param.
    if unsafe {
        CoCreateInstance(
            &CLSID_WICImagingFactory,
            ptr::null_mut(),
            CLSCTX_INPROC_SERVER,
            &IID_IWICImagingFactory,
            &mut out,
        )
    } < 0
    {
        return;
    }
    factory.store(
        out as *mut IWICImagingFactory,
        core::sync::atomic::Ordering::Relaxed,
    );
}

// ───────────────────────────── Win32 clipboard ──────────────────────────────
//
// JS-thread only — `OpenClipboard` is process-serialised and the static
// `fromClipboard()` accessor calls this synchronously, so no cross-thread
// HGLOBAL hand-off. We prefer the registered "PNG" format (Chrome/Edge/
// Snipping Tool put it; no transcode loss) and fall back to CF_DIBV5/CF_DIB,
// which we re-wrap as a BMP file by prepending the 14-byte BITMAPFILEHEADER
// the clipboard omits. Either way the result is bytes the regular Bun.Image
// decoder understands; nothing is decoded here.

#[link(name = "user32")]
unsafe extern "system" {
    fn OpenClipboard(hwnd: *mut c_void) -> c_int;
    fn CloseClipboard() -> c_int;
    safe fn IsClipboardFormatAvailable(format: c_uint) -> c_int;
    safe fn EnumClipboardFormats(format: c_uint) -> c_uint;
    fn GetClipboardData(format: c_uint) -> *mut c_void;
    safe fn RegisterClipboardFormatA(name: CStrRef<'_>) -> c_uint;
    safe fn GetClipboardSequenceNumber() -> u32;
}
#[link(name = "kernel32")]
unsafe extern "system" {
    fn GlobalSize(h: *mut c_void) -> usize;
}

const CF_BITMAP: c_uint = 2;
const CF_DIB: c_uint = 8;
const CF_DIBV5: c_uint = 17;

/// Registered formats we'll take as-is (already a valid file). Preference
/// order matters: PNG/JFIF/WebP need no header surgery and preserve whatever
/// the source app wrote.
const NAMED_FORMATS: [&CStr; 4] = [c"PNG", c"image/png", c"JFIF", c"image/webp"];

pub(crate) fn clipboard_change_count() -> i64 {
    GetClipboardSequenceNumber() as i64
}

pub(crate) fn has_clipboard_image() -> bool {
    // IsClipboardFormatAvailable doesn't require OpenClipboard.
    if IsClipboardFormatAvailable(CF_DIBV5) != 0 || IsClipboardFormatAvailable(CF_DIB) != 0 {
        return true;
    }
    for name in NAMED_FORMATS {
        let id = RegisterClipboardFormatA(name.into());
        if id != 0 && IsClipboardFormatAvailable(id) != 0 {
            return true;
        }
    }
    false
}

struct Clipboard(());

impl Clipboard {
    fn open() -> Option<Self> {
        // SAFETY: a null hwnd associates the open with the current task; fine for read-only.
        (unsafe { OpenClipboard(ptr::null_mut()) } != 0).then(|| Self(()))
    }

    fn data(&self, format: c_uint) -> *mut c_void {
        // SAFETY: the clipboard is open.
        unsafe { GetClipboardData(format) }
    }

    /// The owner's formats in the order it put them, then the ones Windows converts them to.
    fn formats(&self) -> impl Iterator<Item = c_uint> {
        let after = |format: &c_uint| Some(EnumClipboardFormats(*format)).filter(|&f| f != 0);
        core::iter::successors(after(&0), after)
    }

    /// Call before asking for CF_DIBV5. Once Windows has made one, it converts to CF_BITMAP or CF_DIB
    /// from that and takes its own repeated masks for pixels, so every app pastes a shifted image.
    fn convert_ahead_of_dibv5(&self) {
        let mut bitmaps = self
            .formats()
            .filter(|&f| matches!(f, CF_BITMAP | CF_DIB | CF_DIBV5));
        if let (Some(second), Some(CF_DIBV5)) = (bitmaps.nth(1), bitmaps.next()) {
            self.data(second);
        }
    }
}

impl Drop for Clipboard {
    fn drop(&mut self) {
        // SAFETY: the clipboard is open.
        unsafe { CloseClipboard() };
    }
}

// The wider `BackendError` type matches the macOS backend so the caller in
// Image.rs handles both identically.
pub(crate) fn clipboard() -> Result<Option<Vec<u8>>, BackendError> {
    let clipboard = Clipboard::open().ok_or(BackendUnavailable)?;

    // 1. Registered file-format chunks — copy verbatim.
    for name in NAMED_FORMATS {
        let id = RegisterClipboardFormatA(name.into());
        if id != 0 {
            let h = clipboard.data(id);
            if !h.is_null() {
                if let Some(b) = dup_global::<0>(h) {
                    return Ok(Some(b));
                }
            }
        }
    }
    // 2. Packed DIB — needs a synthetic BITMAPFILEHEADER so the BMP sniffer
    //    and decoder accept it. CF_DIBV5 first (carries alpha mask). The
    //    clipboard is writable by any local process, so treat the payload as
    //    hostile: a 1-byte CF_DIB or a header with biSize≈u32::MAX must drop
    //    the format, not panic the process.
    clipboard.convert_ahead_of_dibv5();
    for cf in [CF_DIBV5, CF_DIB] {
        let h = clipboard.data(cf);
        if h.is_null() {
            continue;
        }
        let Some(mut buf) = dup_global::<14>(h) else {
            continue;
        };
        let Ok(file_size) = u32::try_from(buf.len()) else {
            continue;
        };
        let Some(pixels) = dib_pixel_offset(&buf[14..]) else {
            continue;
        };
        // BITMAPFILEHEADER: 'BM' · u32 file-size · 2×u16 reserved · u32 bfOffBits.
        let off = 14 + pixels;
        buf[0] = b'B';
        buf[1] = b'M';
        buf[2..6].copy_from_slice(&file_size.to_le_bytes());
        buf[6..10].copy_from_slice(&0u32.to_le_bytes());
        buf[10..14].copy_from_slice(&u32::try_from(off).expect("int cast").to_le_bytes());
        return Ok(Some(buf));
    }
    Ok(None)
}

/// Where the pixels start in a packed DIB (header · masks · colour table · profile · pixels), at most
/// `dib.len()`. They can't be found from the end, which may hold padding or the profile.
fn dib_pixel_offset(dib: &[u8]) -> Option<u64> {
    const INFO_HEADER_SIZE: usize = 40;
    const V5_HEADER_SIZE: usize = 124;
    const MASKS_SIZE: usize = 12;
    const BI_RGB: u32 = 0;
    const BI_BITFIELDS: u32 = 3;

    let header_size = usize::lossless_from(u32::from_le_bytes(*dib.first_chunk()?));
    let (header, rest) = dib.split_at_checked(header_size)?;
    let extended_fields = header.get(INFO_HEADER_SIZE..)?;
    let u32_at = |at| u32::from_le_bytes(bytes_at(header, at));

    let width = u64::from(u32_at(4));
    let height = u64::from(i32::from_le_bytes(bytes_at(header, 8)).unsigned_abs());
    let bpp = u16::from_le_bytes(bytes_at(header, 14));
    let compression = u32_at(16);
    let pixels_size = match compression {
        BI_RGB | BI_BITFIELDS => ((width * u64::from(bpp)).div_ceil(32) * 4).saturating_mul(height),
        _ => u64::from(u32_at(20)),
    };
    // An optional part is only there if the pixels fit after it, whatever the header says.
    let last_start = (dib.len() as u64).saturating_sub(pixels_size);
    let skip = |at: u64, size: u64| {
        if at + size <= last_start {
            at + size
        } else {
            at
        }
    };

    let mut at = header_size as u64;
    if compression == BI_BITFIELDS {
        if header_size == INFO_HEADER_SIZE {
            at += rest.get(..MASKS_SIZE)?.len() as u64;
        } else if extended_fields
            .get(..MASKS_SIZE)
            .is_some_and(|masks| rest.starts_with(masks))
        {
            // A V4/V5 header contains the masks, but Windows and some apps repeat them after it.
            at = skip(at, MASKS_SIZE as u64);
        }
    }
    let colors = match (u32_at(32), bpp) {
        (0, 1..=8) => 1 << bpp,
        (colors_used, _) => u64::from(colors_used),
    };
    at = skip(at, colors * 4);
    if header_size >= V5_HEADER_SIZE {
        let (profile_at, profile_size) = (u32_at(112), u32_at(116));
        if u64::from(profile_at) == at {
            at = skip(at, u64::from(profile_size));
        }
    }
    Some(at)
}

/// Copy a clipboard HGLOBAL into the global allocator, optionally leaving
/// `PREFIX` zero bytes at the front for the caller to fill (BITMAPFILEHEADER).
fn dup_global<const PREFIX: usize>(h: *mut c_void) -> Option<Vec<u8>> {
    // SAFETY: h is a non-null HGLOBAL from GetClipboardData.
    let size = unsafe { GlobalSize(h) };
    if size == 0 {
        return None;
    }
    // SAFETY: h is a non-null HGLOBAL, and the clipboard is open.
    let locked = unsafe { LockedGlobal::new(h) }?;
    let mut out = vec![0u8; PREFIX + size];
    // SAFETY: `size` valid bytes inside the locked HGLOBAL.
    out[PREFIX..].copy_from_slice(unsafe { bun_core::ffi::slice(locked.bytes, size) });
    Some(out)
}
