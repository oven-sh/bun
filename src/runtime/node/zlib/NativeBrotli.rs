use core::ffi::c_int;

use bun_brotli::{DecodeError, DecodeStatus, Decoder, Encoder, Operation};

use crate::node::node_zlib_binding::{NodeMode, Z_BUF_ERROR};

// ─── type defs (real) ─────────────────────────────────────────────────────

/// What `reset()` gives the next decoder.
#[derive(Default)]
struct NextDecoder {
    dictionary: Vec<u8>,
    params: [u32; 2],
}

enum Codec {
    Encoder {
        state: Option<Box<Encoder>>,
        encoded: bool,
    },
    Decoder {
        state: Option<Box<Decoder>>,
        next: NextDecoder,
        needs_input: bool,
        /// Outlives `reset()`, like in node.
        error: Option<DecodeError>,
    },
}

pub(crate) struct Context {
    codec: Codec,

    avail_in: usize,
    avail_out: usize,

    flush: Operation,
    quality: u32,
    has_dictionary: bool,
}

// ─── the class + Context method bodies ────────────────────────────────────

mod _impl {
    use super::*;
    use core::cell::Cell;
    use core::ffi::c_uint;

    use bun_core::vec::BorrowedCursor;
    use bun_jsc::bindgen::{JsLocal, JsScope, JsWrapper};
    use bun_jsc::{ErrorCode, JsResult};

    use crate::node::node_zlib_binding::{
        CompressionContext, CompressionStreamImpl as _, Error, SpareCodecMemory, Stream, Unseen,
    };
    use crate::node::util::validators;

    pub(crate) struct NativeBrotli {
        stream: Cell<Option<Box<Stream<Context>>>>,
        pending_close: Cell<bool>,
        closed: Cell<bool>,
        /// Fixed at construction: `estimated_size` runs on a GC marking thread, which cannot read `stream`.
        estimated_external_size: usize,
    }

    // `CompressionStreamImpl` (node_zlib_binding.rs) has write, writeSync, reset, close and onerror.

    impl NativeBrotli {
        pub(crate) fn constructor(mode: u8) -> Self {
            let mode = NodeMode::from_int(mode);
            Self {
                stream: Cell::new(Some(Stream::new(Context::new(mode)))),
                pending_close: Cell::new(false),
                closed: Cell::new(false),
                estimated_external_size: Self::external_size_for(mode),
            }
        }

        /// Per-mode external-allocation footprint, fixed at construction.
        fn external_size_for(mode: NodeMode) -> usize {
            // What a stream takes depends on its parameters and input, so these only pace the collector.
            const ENCODER_ESTIMATE: usize = 5143;
            const DECODER_ESTIMATE: usize = 855;
            match mode {
                NodeMode::BROTLI_ENCODE => ENCODER_ESTIMATE,
                NodeMode::BROTLI_DECODE => DECODER_ESTIMATE,
                _ => 0,
            }
        }

        /// Called from any thread (concurrent GC marking). Reads only the
        /// immutable `estimated_external_size` field, never `self.stream`.
        pub(crate) fn estimated_size(&self) -> usize {
            self.estimated_external_size
        }

        pub(crate) fn init(
            &self,
            this_value: JsWrapper<'_, Self>,
            cx: &mut JsScope<'_>,
            init_params_array: JsLocal<'_>,
            write_state: JsLocal<'_>,
            process_callback: JsLocal<'_>,
            dictionary: JsLocal<'_>,
        ) -> JsResult<bool> {
            let global_this = cx.global();
            let this_value = this_value.to_js();
            let feature = match self.borrow_idle_stream(global_this)?.context.codec {
                Codec::Encoder { .. } => bun_removable_features::Feature::BrotliEncoder,
                Codec::Decoder { .. } => bun_removable_features::Feature::BrotliDecoder,
            };
            if bun_removable_features::is_removed(feature) {
                return Err(crate::removed_feature::throw_for_removed_feature(
                    global_this,
                    feature,
                ));
            }

            // `flush_write_result` writes two u32s into this array, so the
            // caller-supplied array must hold at least 2 elements.
            let write_result_value = write_state.to_js();
            let Some(mut write_result_buf) = write_result_value.as_array_buffer(global_this) else {
                return Err(global_this.throw_invalid_argument_type_value(
                    "writeResult",
                    "Uint32Array",
                    write_result_value,
                ));
            };
            if write_result_buf.typed_array_type != bun_jsc::JSType::Uint32Array {
                return Err(global_this.throw_invalid_argument_type_value(
                    "writeResult",
                    "Uint32Array",
                    write_result_value,
                ));
            }
            let write_result_slice = write_result_buf.as_u32();
            if write_result_slice.len() < 2 {
                return Err(global_this
                    .err(
                        ErrorCode::INVALID_ARG_VALUE,
                        format_args!("writeResult must be a Uint32Array with at least 2 elements"),
                    )
                    .throw());
            }
            let write_callback = validators::validate_function(
                global_this,
                "writeCallback",
                process_callback.to_js(),
            )?;

            // Validate `params` before any native state is initialized so the
            // error path needs no cleanup. `as_u32` reinterprets the view's
            // bytes, so the element type must actually be Uint32Array.
            let params_value = init_params_array.to_js();
            let Some(mut params_buf) = params_value.as_array_buffer(global_this) else {
                return Err(global_this.throw_invalid_argument_type_value(
                    "params",
                    "Uint32Array",
                    params_value,
                ));
            };
            if params_buf.typed_array_type != bun_jsc::JSType::Uint32Array {
                return Err(global_this.throw_invalid_argument_type_value(
                    "params",
                    "Uint32Array",
                    params_value,
                ));
            }

            // Bind the ArrayBuffer view to a local so the borrowed byte_slice()
            // outlives the `Context::init` call below (E0716 otherwise).
            let dictionary_buf;
            let dictionary = if dictionary.is_undefined() {
                &[]
            } else {
                let dictionary_value = dictionary.to_js();
                dictionary_buf = match dictionary_value.as_array_buffer(global_this) {
                    Some(buf) => buf,
                    None => {
                        return Err(global_this.throw_invalid_argument_type_value(
                            "dictionary",
                            "Buffer, TypedArray, or DataView",
                            dictionary_value,
                        ));
                    }
                };
                dictionary_buf.byte_slice()
            };

            js::write_result_set_cached(this_value, global_this, write_result_value);

            js::write_callback_set_cached(
                this_value,
                global_this,
                write_callback.with_async_context_if_needed(global_this),
            );

            let mut stream = self.borrow_idle_stream(global_this)?;
            if let Err(err) = stream.context_to_init().init(dictionary) {
                drop(stream);
                self.emit_error(global_this, this_value, &err);
                return Ok(false);
            }

            let params_ = params_buf.as_u32();

            for (i, d) in params_.iter().map(|d| d.get()).enumerate() {
                // (d == -1) {
                if d == u32::MAX {
                    continue;
                }
                if !stream
                    .context
                    .set_params(u32::try_from(i).expect("int cast") as c_uint, d)
                {
                    // No `emit_error`: zlib.ts sets `onerror` after `init()`.
                    drop(stream);
                    self.close();
                    return Ok(false);
                }
            }
            Ok(true)
        }

        pub(crate) fn params(&self) {
            // intentionally left empty
        }
    }

    impl Context {
        fn new(mode: NodeMode) -> Self {
            Self {
                codec: if mode == NodeMode::BROTLI_ENCODE {
                    Codec::Encoder {
                        state: None,
                        encoded: false,
                    }
                } else {
                    Codec::Decoder {
                        state: None,
                        next: NextDecoder::default(),
                        needs_input: false,
                        error: None,
                    }
                },
                avail_in: 0,
                avail_out: 0,
                flush: Operation::Process,
                quality: 0,
                has_dictionary: false,
            }
        }

        fn init(&mut self, dictionary: &[u8]) -> Result<(), Error> {
            // Mirrors node's Init(): free the previous instance and dictionary
            // before building new ones. `init` is JS-reachable twice on one
            // handle, and `reset()` lands here when the handle has no instance.
            self.free_state();
            self.quality = bun_brotli::MAX_QUALITY.cast_unsigned();
            self.has_dictionary = !dictionary.is_empty();
            let error = |message| Error::init(message, -1, c"ERR_ZLIB_DICTIONARY_LOAD_FAILED");
            match &mut self.codec {
                Codec::Encoder { state, .. } => {
                    let encoder = Encoder::with_dictionary(dictionary).map(Box::new);
                    let message = c"Failed to prepare brotli dictionary";
                    *state = Some(encoder.ok_or_else(|| error(message))?);
                }
                Codec::Decoder { state, next, .. } => {
                    *next = NextDecoder::default();
                    let decoder = Decoder::with_dictionary(dictionary).and_then(|decoder| {
                        next.dictionary.try_reserve_exact(dictionary.len()).ok()?;
                        next.dictionary.extend_from_slice(dictionary);
                        Some(Box::new(decoder))
                    });
                    let message = c"Failed to attach brotli dictionary";
                    *state = Some(decoder.ok_or_else(|| error(message))?);
                }
            }
            Ok(())
        }

        fn set_params(&mut self, key: c_uint, value: u32) -> bool {
            const BROTLI_PARAM_QUALITY: c_uint = 1;
            if key == BROTLI_PARAM_QUALITY {
                self.quality = value;
            }
            match &mut self.codec {
                Codec::Encoder {
                    state: Some(it), ..
                } => it.set_parameter(key, value),
                Codec::Decoder {
                    state: Some(it),
                    next,
                    ..
                } => {
                    let is_set = it.set_parameter(key, value);
                    if is_set && let Some(kept) = next.params.get_mut(key as usize) {
                        *kept = value;
                    }
                    is_set
                }
                Codec::Encoder { state: None, .. } | Codec::Decoder { state: None, .. } => {
                    unreachable!()
                }
            }
        }
    }

    impl CompressionContext for Context {
        fn do_all_work(
            &mut self,
            input: &[u8],
            out: &mut Vec<u8>,
            max: usize,
        ) -> Option<Result<usize, Error>> {
            match &mut self.codec {
                Codec::Encoder { state, encoded } => {
                    *encoded = state.as_mut()?.compress_whole(input, out).is_ok();
                    Some(self.write_result().map(|_| 0))
                }
                Codec::Decoder { state, .. } => {
                    let read = state.as_mut()?.decompress_whole(input, out, max)?;
                    Some(Ok(input.len() - read))
                }
            }
        }

        fn quick_input_len(&self) -> Option<usize> {
            match self.quality {
                _ if !self.is_encoder() => Some(6144),
                _ if self.has_dictionary => None,
                0..6 => Some(4096),
                6..10 => Some(2048),
                _ => Some(128),
            }
        }

        fn fills_window_first(&self) -> bool {
            !self.is_encoder()
        }

        fn can_just_copy(&mut self, in_len: usize, out_len: usize) -> bool {
            match &self.codec {
                Codec::Encoder { state: None, .. } | Codec::Decoder { state: None, .. } => false,
                Codec::Encoder {
                    state: Some(it), ..
                } => self.flush == Operation::Process && in_len < it.room_in_block().min(1 << 18),
                Codec::Decoder {
                    state: Some(it),
                    needs_input,
                    ..
                } => (*needs_input && in_len == 0) || it.only_flushes(out_len),
            }
        }

        fn is_eager(&self) -> bool {
            self.is_encoder() && self.quality < 2
        }

        fn is_encoder(&self) -> bool {
            matches!(self.codec, Codec::Encoder { .. })
        }

        fn swap_memory(&mut self, spare: &mut SpareCodecMemory) {
            match &mut self.codec {
                Codec::Encoder { state: None, .. } | Codec::Decoder { state: None, .. } => {}
                Codec::Encoder {
                    state: Some(it), ..
                } => it.swap_memory(&mut spare.brotli_encoder),
                Codec::Decoder {
                    state: Some(it), ..
                } => it.swap_tables(&mut spare.brotli_decoder),
            }
        }

        fn free_state(&mut self) {
            match &mut self.codec {
                Codec::Encoder { state, .. } => *state = None,
                Codec::Decoder { state, .. } => *state = None,
            }
        }

        /// https://github.com/nodejs/node/blob/v26.12.1/src/node_zlib.cc#L1579-L1693
        fn reset(&mut self, dropped: Unseen) -> Result<(), Error> {
            if let Codec::Decoder { error, .. } = &mut self.codec {
                error.take_if(|_| dropped.error);
            }
            match &mut self.codec {
                Codec::Encoder {
                    state: Some(it), ..
                } => it.reset_session(),
                Codec::Decoder {
                    state: Some(_),
                    next,
                    ..
                } => {
                    let NextDecoder { dictionary, params } = core::mem::take(next);
                    self.init(&dictionary)?;
                    for (key, value) in (0..).zip(params) {
                        self.set_params(key, value);
                    }
                }
                // Node's `ResetStream()` makes an instance here, too.
                Codec::Encoder { state: None, .. } | Codec::Decoder { state: None, .. } => {
                    return self.init(&[]);
                }
            }
            Ok(())
        }

        fn flush_value_is_valid(flush: u32) -> bool {
            flush <= 3
        }

        fn set_flush(&mut self, flush: c_int) {
            self.flush = match flush {
                0 => Operation::Process,
                1 => Operation::Flush,
                2 => Operation::Finish,
                3 => Operation::EmitMetadata,
                n => unreachable!("invalid BROTLI_OPERATION {n}"),
            };
        }

        fn do_work(&mut self, mut input: &[u8], mut out: BorrowedCursor<'_, u8>) {
            // No state: driven before `init()`, or after it failed.
            match &mut self.codec {
                Codec::Encoder { state, encoded } => {
                    *encoded = state.as_mut().is_some_and(|encoder| {
                        let result = encoder.compress(self.flush, &mut input, out.reborrow());
                        result.is_ok()
                    });
                }
                Codec::Decoder { state: None, .. } => {}
                Codec::Decoder {
                    state: Some(decoder),
                    needs_input,
                    error,
                    ..
                } => {
                    let result = decoder.decompress(&mut input, out.reborrow());
                    *needs_input = result == Ok(DecodeStatus::NeedsInput);
                    *error = result.err().or(*error);
                }
            }
            self.avail_in = input.len();
            self.avail_out = out.capacity();
        }

        fn write_result(&self) -> Result<[usize; 2], Error> {
            match self.codec {
                Codec::Encoder { encoded, .. } => {
                    if !encoded {
                        return Err(Error::init(
                            c"Compression failed",
                            -1,
                            c"ERR_BROTLI_COMPRESSION_FAILED",
                        ));
                    }
                }
                Codec::Decoder {
                    needs_input, error, ..
                } => {
                    if let Some(error) = error {
                        return Err(Error::init(
                            c"Decompression failed",
                            error as i32,
                            error.code(),
                        ));
                    } else if self.flush == Operation::Finish && needs_input {
                        return Err(Error::init(
                            c"unexpected end of file",
                            Z_BUF_ERROR,
                            c"Z_BUF_ERROR",
                        ));
                    }
                }
            }
            Ok([self.avail_out, self.avail_in])
        }
    }

    crate::__impl_compression_stream!(NativeBrotli, Context, js_NativeBrotli);
} // mod _impl

pub(crate) use _impl::NativeBrotli;
