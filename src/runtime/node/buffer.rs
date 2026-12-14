pub(crate) struct BufferVectorized;

mod _impl {
    use super::*;

    use crate::node::Encoding;
    use crate::webcore::encoding::{self as encoder, dispatch_encoding};
    use bun_core::EncodedSlice;

    impl BufferVectorized {
        /// # Safety
        /// `buf_ptr` must point to `fill_length` writable bytes that do not overlap `str`'s.
        #[unsafe(export_name = "Bun__Buffer_fill")]
        pub(crate) unsafe extern "C" fn fill(
            str: &EncodedSlice,
            buf_ptr: *mut u8,
            fill_length: usize,
            encoding: Encoding,
        ) -> bool {
            if str.is_empty() {
                return true;
            }

            // SAFETY: caller guarantees buf_ptr[0..fill_length] is a valid writable buffer.
            let buf = unsafe { core::slice::from_raw_parts_mut(buf_ptr, fill_length) };

            // Per Node docs, `'ascii'` on encode is equivalent to `'latin1'` (verbatim
            // byte copy, no 7-bit masking). The shared write_u8::<Ascii> helper masks
            // because the ascii decode path reuses it; fold ascii → latin1 here so
            // Buffer.fill(str, 'ascii') / Buffer.alloc(n, str, 'ascii') match Node.
            let encoding = if matches!(encoding, Encoding::Ascii) {
                Encoding::Latin1
            } else {
                encoding
            };

            // encoder::write_u8/write_u16 take the encoding as a const-generic
            // `u8` (stable-Rust workaround for `adt_const_params`) — `dispatch_encoding!`
            // expands the runtime `encoding` into nine monomorphized arms.
            // `ALLOW_PARTIAL_WRITE = true`: Node's `Fill` (node_buffer.cc) copies
            // `min(encodedLength, fillLength)` raw bytes of the encoding, so the
            // repeat loop below always doubles a seed equal to the full encoding.
            let result = if str.is_16bit() {
                let s = str.utf16_slice();
                dispatch_encoding!(encoding, {
                    Encoding::Ucs2 => encoder::write_u16::<{ Encoding::Utf16le as u8 }, true>(s, buf),
                }, |E| encoder::write_u16::<E, true>(s, buf))
            } else {
                let s = str.slice();
                dispatch_encoding!(encoding, {
                    Encoding::Ucs2 => encoder::write_u8::<{ Encoding::Utf16le as u8 }, true>(s, buf),
                }, |E| encoder::write_u8::<E, true>(s, buf))
            };
            let Ok(written) = result else {
                return false;
            };

            if written == 0 && !str.is_empty() {
                return false;
            }

            match written {
                0 => return true,
                1 => {
                    let b = buf[0];
                    buf.fill(b);
                    return true;
                }
                #[cfg(target_os = "macos")]
                4 => {
                    bun_sys::c::memset_pattern::<4>(buf);
                    return true;
                }
                #[cfg(target_os = "macos")]
                8 => {
                    bun_sys::c::memset_pattern::<8>(buf);
                    return true;
                }
                #[cfg(target_os = "macos")]
                16 => {
                    bun_sys::c::memset_pattern::<16>(buf);
                    return true;
                }
                _ => {}
            }

            // `contents` and the fill destination share the same underlying buffer,
            // so track offsets and use copy_within (src/dst overlap within `buf`).
            let mut contents_len = written;
            let mut buf_offset = written;

            while fill_length - buf_offset >= contents_len {
                buf.copy_within(0..contents_len, buf_offset);
                buf_offset += contents_len;
                contents_len *= 2;
            }

            let remaining = fill_length - buf_offset;
            if remaining > 0 {
                buf.copy_within(0..remaining, buf_offset);
            }

            true
        }
    }
} // mod _impl
