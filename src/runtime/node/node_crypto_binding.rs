//! `node:crypto` native binding — `random*`, and the stubs for FIPS, engines and the secure heap. The rest is in `crypto/`.

use bun_boringssl as boringssl;
use bun_core::String as BunString;
use bun_jsc::bindgen::{self, BufferSource, Callable, JsHeap, JsLocal, JsScope};
use bun_jsc::{
    self as jsc, ArrayBuffer, ErrorCode, JSGlobalObject, JSType, JSValue, Job, JobContext, JsPtr,
    JsResult, JsThread, ProtectedJSValue, Strong, UUID, UUID7,
};

use crate::generated_bindgen::node_crypto_binding::RandomUUIDOptions;

#[path = "crypto/byte_source.rs"]
mod byte_source;
#[path = "crypto/cell.rs"]
mod cell;
#[path = "crypto/cipher.rs"]
pub(crate) mod cipher;
#[path = "crypto/crypto_job.rs"]
mod crypto_job;
#[path = "crypto/diffie_hellman.rs"]
pub(crate) mod diffie_hellman;
#[path = "crypto/hash.rs"]
pub(crate) mod hash;
#[path = "crypto/kdf.rs"]
pub(crate) mod kdf;
#[path = "crypto/key_encoding.rs"]
mod key_encoding;
#[path = "crypto/key_input.rs"]
mod key_input;
#[path = "crypto/key_object.rs"]
pub(crate) mod key_object;
#[path = "crypto/keygen.rs"]
pub(crate) mod keygen;
#[path = "crypto/prime.rs"]
pub(crate) mod prime;
#[path = "crypto/sign.rs"]
pub(crate) mod sign;
#[path = "crypto/spkac.rs"]
pub(crate) mod spkac;
#[path = "crypto/util.rs"]
mod util;
#[path = "crypto/x509_certificate.rs"]
pub(crate) mod x509_certificate;

// `&JSGlobalObject` is ABI-identical to a non-null pointer; remaining params
// are by-value `JSValue`, so no caller-side preconditions remain.
unsafe extern "C" {
    safe fn Bun__Process__queueNextTick2(
        global: &JSGlobalObject,
        func: JSValue,
        arg1: JSValue,
        arg2: JSValue,
    );
}

/// Local extension surface for `JSValue` methods not yet on `bun_jsc::JSValue`.
/// (`with_async_context_if_needed` graduated to an inherent method upstream.)
trait JSValueCryptoExt {
    fn call_next_tick_2(self, global: &JSGlobalObject, a: JSValue, b: JSValue) -> JsResult<()>;
}

impl JSValueCryptoExt for JSValue {
    #[inline]
    fn call_next_tick_2(self, global: &JSGlobalObject, a: JSValue, b: JSValue) -> JsResult<()> {
        jsc::from_js_host_call_generic(global, || Bun__Process__queueNextTick2(global, self, a, b))
    }
}

/// `crypto.randomFill` / `randomBytes` off the JS thread.
enum RandomFillJob {
    /// `randomBytes`: the ArrayBuffer was allocated by us and nothing else
    /// can observe it yet, so fill its bytes directly (under the job's ticket,
    /// which keeps its VM alive).
    InPlace { bytes: JsPtr<[u8]> },
    /// `randomFill`: the caller's buffer stays untouched until completion;
    /// `scratch` (empty, `size` bytes reserved) is filled off-thread and copied in at `offset` on the JS thread.
    /// `offset` counts from the start of `memory` if the job has one.
    Scratch {
        scratch: Vec<u8>,
        size: usize,
        offset: usize,
    },
}

#[derive(bun_jsc::JsAffine)]
struct RandomFillJs {
    callback: Strong,
    /// The caller's global object, which may not be the thread's default one.
    realm: Strong,
    value: ProtectedJSValue,
    /// The `WebAssembly.Memory` that `value` is a view of. `grow()` detaches `value`.
    memory: Option<ProtectedJSValue>,
}

const MAX_POSSIBLE_LENGTH: usize = {
    let a = ArrayBuffer::MAX_SIZE;
    let b = i32::MAX as usize;
    if a < b { a } else { b }
};
const MAX_RANGE: i64 = 0xffff_ffff_ffff;

impl JobContext for RandomFillJob {
    type OffThread = Self;
    type Js = RandomFillJs;

    fn run(this: &mut Self, done: bun_jsc::Completion<Self>) -> Option<bun_jsc::Completion<Self>> {
        match this {
            RandomFillJob::Scratch { scratch, size, .. } => {
                bun_core::vec::append_with(scratch, *size, boringssl::c::rand_bytes_buf);
                assert!(scratch.len() == *size);
            }
            RandomFillJob::InPlace { bytes } => {
                // SAFETY: `bytes` is the ArrayBuffer `value` keeps alive;
                // the ticket keeps the VM (and so that buffer) alive.
                boringssl::rand_bytes(unsafe { bytes.under_ticket(done.ticket()) });
            }
        }
        Some(done)
    }

    fn then(this: Self, js: RandomFillJs, cx: &JsThread<'_>) -> JsResult<()> {
        let global = cx.global();
        let mut args = [JSValue::NULL, js.value.value()];
        if let RandomFillJob::Scratch {
            scratch, offset, ..
        } = this
        {
            let target = js.memory.as_ref().unwrap_or(&js.value).value();
            if !ArrayBuffer::write_to_live(target, offset, &scratch) {
                let error = JsScope::of(global, |cx| {
                    let realm = JsLocal::new(&cx.heap, js.realm.get()).downcast();
                    let cx = (realm.and_then(|it| cx.in_realm_of(it)))
                        .expect("a global object is a realm");
                    let message = "The buffer was detached or resized before it was filled";
                    (util::operation_failed(&cx.heap, message).into_value(cx)).map(JsLocal::to_js)
                });
                args = [error?, JSValue::UNDEFINED];
            }
        }
        global.bun_vm().event_loop().run_callback(
            bun_event_loop::ContextId::NONE,
            js.callback.get(),
            global,
            JSValue::UNDEFINED,
            &args,
        );
        Ok(())
    }
}

fn schedule(
    cx: &JsThread<'_>,
    callback: JSValue,
    job: RandomFillJob,
    value: JSValue,
    memory: Option<JSValue>,
) {
    let global = cx.global();
    Job::<RandomFillJob>::schedule(
        cx,
        job,
        RandomFillJs {
            callback: Strong::create(callback.with_async_context_if_needed(global), global),
            realm: Strong::create(global.to_js_value(), global),
            value: value.protected(),
            memory: memory.map(JSValue::protected),
        },
    );
}

pub(crate) fn random_int_between<'a>(
    cx: &mut JsScope<'a>,
    min: f64,
    max: f64,
    callback: Option<JsLocal<'a, Callable>>,
) -> JsResult<Option<f64>> {
    random_int(cx, Some(min), max, callback)
}

pub(crate) fn random_int_below<'a>(
    cx: &mut JsScope<'a>,
    max: f64,
    callback: Option<JsLocal<'a, Callable>>,
) -> JsResult<Option<f64>> {
    random_int(cx, None, max, callback)
}

/// `Number.isSafeInteger`.
fn is_safe_integer(number: f64) -> bool {
    number.trunc() == number && number.abs() <= jsc::MAX_SAFE_INTEGER as f64
}

fn random_int<'a>(
    cx: &mut JsScope<'a>,
    min: Option<f64>,
    max: f64,
    callback: Option<JsLocal<'a, Callable>>,
) -> JsResult<Option<f64>> {
    let global = cx.global();
    let min_specified = min.is_some();
    let min = min.unwrap_or(0.0);

    if !is_safe_integer(min) {
        return Err(global.throw_invalid_argument_type_value2(
            b"min",
            b"a safe integer",
            JSValue::js_number(min),
        ));
    }
    if !is_safe_integer(max) {
        return Err(global.throw_invalid_argument_type_value2(
            b"max",
            b"a safe integer",
            JSValue::js_number(max),
        ));
    }

    let min = min as i64;
    let max = max as i64;

    if max <= min {
        return Err(global
            .err(
                jsc::ErrorCode::OUT_OF_RANGE,
                format_args!(
                    "The value of \"max\" is out of range. It must be greater than the value of \"min\" ({}). Received {}",
                    min, max
                ),
            )
            .throw());
    }

    if max - min > MAX_RANGE {
        let received = bun_core::fmt::NodeNumber((max - min) as f64);
        if min_specified {
            return Err(global
                .err(
                    jsc::ErrorCode::OUT_OF_RANGE,
                    format_args!(
                        "The value of \"max - min\" is out of range. It must be <= {}. Received {}",
                        MAX_RANGE, received
                    ),
                )
                .throw());
        }
        return Err(global
            .err(
                jsc::ErrorCode::OUT_OF_RANGE,
                format_args!(
                    "The value of \"max\" is out of range. It must be <= {}. Received {}",
                    MAX_RANGE, received
                ),
            )
            .throw());
    }

    // Uniform random in [min, max) via Lemire's nearly-divisionless
    // rejection sampling on the VM's entropy cache (`RAND_bytes` costs ~0.5 µs per call).
    let res: i64 = {
        let range = (max - min) as u64;
        debug_assert!(range > 0);
        let rare_data = global.bun_vm().rare_data();
        let x = loop {
            let x = u64::from_ne_bytes(rare_data.entropy());
            let m = (x as u128).wrapping_mul(range as u128);
            let l = m as u64;
            if l < range {
                let t = range.wrapping_neg() % range;
                if l >= t {
                    break (m >> 64) as u64;
                }
                // else: rejected, loop again
            } else {
                break (m >> 64) as u64;
            }
        };
        min.wrapping_add(x as i64)
    };

    if let Some(callback) = callback {
        callback.to_js().call_next_tick_2(
            global,
            JSValue::UNDEFINED,
            JSValue::js_number(res as f64),
        )?;
        return Ok(None);
    }

    Ok(Some(res as f64))
}

pub(crate) fn random_uuid(heap: &JsHeap<'_>, options: &RandomUUIDOptions) -> BunString {
    let (str, bytes) = BunString::create_uninitialized_latin1(36);

    let uuid = if options.disable_entropy_cache {
        UUID::init()
    } else {
        // SAFETY: it only leads to the VM's entropy cache.
        let global = unsafe { heap.global() };
        global.bun_vm().rare_data().next_uuid()
    };

    uuid.print(
        (&mut bytes[..36])
            .try_into()
            .expect("infallible: size matches"),
    );
    str
}

pub(crate) fn random_uuid_v7(heap: &JsHeap<'_>, options: &RandomUUIDOptions) -> BunString {
    // SAFETY: it only reads the clock and leads to the VM's entropy cache.
    let global = unsafe { heap.global() };

    // jsDateNow() is exactly what JS Date.now() returns, so the embedded
    // timestamp is never behind a Date.now() sample taken by the caller.
    let now_ms = global.js_date_now().max(0.0) as u64;
    let mut entropy = [0u8; 10];
    if options.disable_entropy_cache {
        boringssl::rand_bytes(&mut entropy);
    } else {
        entropy = global.bun_vm().rare_data().entropy();
    }
    let uuid = UUID7::init(now_ms, entropy, bun_jsc::uuid::TimestampSource::Clock);

    let (str, bytes) = BunString::create_uninitialized_latin1(36);
    uuid.print(
        (&mut bytes[..36])
            .try_into()
            .expect("infallible: size matches"),
    );
    str
}

fn assert_offset(
    global: &JSGlobalObject,
    offset: f64,
    element_size: u8,
    length: usize,
) -> JsResult<u32> {
    let offset = offset * (element_size as f64);

    let max_length = length.min(MAX_POSSIBLE_LENGTH);
    if offset.is_nan() || offset > (max_length as f64) || offset < 0.0 {
        // Node spells this range with "&&" (lib/internal/crypto/random.js assertOffset).
        let range = format!(">= 0 && <= {max_length}");
        return Err(global.throw_range_error(
            offset,
            jsc::RangeErrorOptions {
                field_name: b"offset",
                msg: range.as_bytes(),
                ..Default::default()
            },
        ));
    }

    Ok(offset as u32)
}

fn assert_size(
    global: &JSGlobalObject,
    size: f64,
    element_size: u8,
    offset: u32,
    length: usize,
) -> JsResult<u32> {
    let size = size * (element_size as f64);

    if size.is_nan() || size > (MAX_POSSIBLE_LENGTH as f64) || size < 0.0 {
        // Node spells this range with "&&" (lib/internal/crypto/random.js assertSize).
        let range = format!(">= 0 && <= {MAX_POSSIBLE_LENGTH}");
        return Err(global.throw_range_error(
            size,
            jsc::RangeErrorOptions {
                field_name: b"size",
                msg: range.as_bytes(),
                ..Default::default()
            },
        ));
    }

    if size + (offset as f64) > (length as f64) {
        return Err(global.throw_range_error(
            size + (offset as f64),
            jsc::RangeErrorOptions {
                field_name: b"size + offset",
                max: i64::try_from(length).expect("int cast"),
                ..Default::default()
            },
        ));
    }

    Ok(size as u32)
}

pub(crate) fn random_bytes<'a>(
    cx: &mut JsScope<'a>,
    size: f64,
    callback: Option<JsLocal<'a, Callable>>,
) -> JsResult<Option<JSValue>> {
    let global = cx.global();

    let size = assert_size(global, size, 1, 0, MAX_POSSIBLE_LENGTH + 1)?;

    let (result, bytes) = ArrayBuffer::alloc::<{ JSType::ArrayBuffer }>(global, size)?;

    let Some(callback) = callback else {
        // sync
        boringssl::rand_bytes(bytes);
        return Ok(Some(result));
    };

    schedule(
        &cx.js_thread(),
        callback.to_js(),
        RandomFillJob::InPlace {
            // SAFETY: `bytes` is `result`'s backing store, kept alive by the job's
            // Js side.
            bytes: unsafe { JsPtr::new(core::ptr::NonNull::from_mut(bytes)) },
        },
        result,
        None,
    );

    Ok(None)
}

pub(crate) fn random_fill_sync<'a>(
    heap: &JsHeap<'a>,
    buf: JsLocal<'a, BufferSource>,
    offset: f64,
    size: Option<f64>,
) -> JsResult<JsLocal<'a, BufferSource>> {
    // SAFETY: it only says where the bytes of `buf` are, and throws.
    let global = unsafe { heap.global() };
    let mut bytes = ArrayBuffer::from_typed_array(global, buf.to_js());

    let element_size = bytes.bytes_per_element().unwrap_or(1);

    let offset = assert_offset(global, offset, element_size, bytes.byte_len)?;

    // `size` is usize (`bytes.byte_len - offset`, both usize). The
    // `assert_size` branch is bounded by `MAX_POSSIBLE_LENGTH` (≤ i32::MAX) so widening
    // its `u32` result is lossless; the default branch must NOT truncate to `u32` —
    // a >4 GiB ArrayBuffer remainder would silently fill only `(n % 2^32)` bytes.
    let size: usize = match size {
        None => bytes.byte_len - offset as usize,
        Some(size) => assert_size(global, size, element_size, offset, bytes.byte_len)? as usize,
    };

    if size == 0 {
        return Ok(buf);
    }

    boringssl::rand_bytes(&mut bytes.slice_mut()[offset as usize..][..size]);

    Ok(buf)
}

pub(crate) fn random_fill_range<'a>(
    cx: &mut JsScope<'a>,
    buf: JsLocal<'a, BufferSource>,
    offset: f64,
    size: Option<f64>,
    callback: JsLocal<'a, Callable>,
) -> JsResult<()> {
    random_fill(cx, buf, Some(offset), size, callback)
}

pub(crate) fn random_fill_from_offset<'a>(
    cx: &mut JsScope<'a>,
    buf: JsLocal<'a, BufferSource>,
    offset: f64,
    callback: JsLocal<'a, Callable>,
) -> JsResult<()> {
    random_fill(cx, buf, Some(offset), None, callback)
}

pub(crate) fn random_fill_all<'a>(
    cx: &mut JsScope<'a>,
    buf: JsLocal<'a, BufferSource>,
    callback: JsLocal<'a, Callable>,
) -> JsResult<()> {
    random_fill(cx, buf, None, None, callback)
}

fn random_fill<'a>(
    cx: &mut JsScope<'a>,
    buf: JsLocal<'a, BufferSource>,
    offset: Option<f64>,
    size: Option<f64>,
    callback: JsLocal<'a, Callable>,
) -> JsResult<()> {
    let global = cx.global();
    let buf_value = buf.to_js();
    let callback = callback.to_js();

    let buf = ArrayBuffer::from_typed_array(global, buf_value);

    let element_size = buf.bytes_per_element().unwrap_or(1);

    // Without an offset the size is every element, which `assert_size` holds to its limit.
    let (offset, size) = match offset {
        Some(offset) => (offset, size),
        None => (0.0, Some(buf.len as f64)),
    };
    let offset = assert_offset(global, offset, element_size, buf.byte_len)?;

    // `size` is usize (`buf.byte_len - offset`, both usize). The
    // `assert_size` branch is bounded by `MAX_POSSIBLE_LENGTH` (≤ i32::MAX) so widening
    // its `u32` result is lossless; the default branch must NOT truncate to `u32` —
    // a >4 GiB ArrayBuffer remainder would silently fill only `(n % 2^32)` bytes.
    let size: usize = match size {
        None => buf.byte_len - offset as usize,
        Some(size) => assert_size(global, size, element_size, offset, buf.byte_len)? as usize,
    };

    if size == 0 {
        let _ = callback.call(global, JSValue::UNDEFINED, &[JSValue::NULL, buf_value])?;
        return Ok(());
    }

    // `vec![0u8; size]` aborts the process on OOM. The 3-arg overload
    // `randomFill(buf, offset, cb)` defaults `size` to the full
    // remaining buffer length, which can exceed allocator limits for a
    // multi-GiB ArrayBuffer — surface that as a JS error instead.
    let mut scratch = Vec::new();
    if scratch.try_reserve_exact(size).is_err() {
        return Err(global.throw_out_of_memory());
    }

    let (memory, view_offset) = buf.find_wasm_memory().unzip();
    schedule(
        &cx.js_thread(),
        callback,
        RandomFillJob::Scratch {
            scratch,
            size,
            offset: view_offset.unwrap_or(0) + offset as usize,
        },
        buf_value,
        memory,
    );

    Ok(())
}

pub(crate) fn secure_heap_used() {}

pub(crate) fn get_fips() -> i32 {
    0
}

pub(crate) fn set_fips() {}

pub(crate) fn set_engine<'a>(heap: &JsHeap<'a>) -> bindgen::Result<'a, ()> {
    Err(heap.error_with_code(
        ErrorCode::CRYPTO_CUSTOM_ENGINE_NOT_SUPPORTED,
        format_args!("Custom engines not supported by BoringSSL"),
    ))
}
