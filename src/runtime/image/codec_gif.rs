//! GIF89a/87a first-frame decode and single-frame encode for `Bun.Image`.
//!
//! LZW is inherently serial — each code's expansion depends on the dictionary
//! built from all prior codes — so the bitstream decode is scalar by
//! construction. The post-LZW palette→RGBA expand is a 4-byte gather per
//! pixel; on the sizes GIF is actually used at it's memory-bandwidth-bound
//! and a tight scalar loop already saturates that, so no Highway kernel here.
//!
//! Scope: single-image, first frame; honours interlace and the GCE
//! transparency index. Animated/disposal/NETSCAPE loop are skipped — Sharp's
//! default `pages:1` does the same.

use core::mem::MaybeUninit;
use std::collections::HashMap;

use super::{codecs, quantize};

const SUB_BLOCK_BYTES: usize = 256; // Length byte plus up to 255 bytes of data.

pub(crate) fn encode(
    rgba: &[u8],
    width: u32,
    height: u32,
    icc: Option<&[u8]>,
) -> Result<Vec<u8>, codecs::Error> {
    let w = u16::try_from(width).map_err(|_| codecs::Error::EncodeFailed)?;
    let h = u16::try_from(height).map_err(|_| codecs::Error::EncodeFailed)?;
    if w == 0 || h == 0 {
        return Err(codecs::Error::EncodeFailed);
    }
    let q = quantize::quantize_gif(rgba)?;
    let (palette, _) = q.palette.as_chunks::<4>();
    let table_size = palette.len().next_power_of_two().max(2);
    let table_bits = table_size.ilog2() as u8;
    // GIF has RGB palette entries. A grayscale profile from a PNG cannot
    // describe them. See ICC.1:2010 §7.2 and Annex B.5.
    let profile = icc.filter(|p| p.len() >= 128 && &p[16..20] == b"RGB " && &p[36..40] == b"acsp");

    let mut out = Vec::new();
    let profile_bytes = profile.map_or(0, |p| 15 + p.len() + p.len().div_ceil(255));
    out.try_reserve_exact(13 + table_size * 3 + profile_bytes + 8 + 11 + SUB_BLOCK_BYTES + 2)
        .map_err(|_| codecs::Error::OutOfMemory)?;

    // GIF89a §§17–23: the logical screen and image share the same dimensions.
    let signature = if q.has_alpha || profile.is_some() {
        b"GIF89a"
    } else {
        b"GIF87a"
    };
    out.extend_from_slice(signature);
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    // Global color table present, 8 bits per source channel, table size 2^table_bits.
    out.extend_from_slice(&[0xf0 | (table_bits - 1), 0, 0]);
    for color in palette {
        out.extend_from_slice(&color[..3]);
    }
    out.resize(13 + table_size * 3, 0);

    if let Some(profile) = profile {
        // ICC.1:2010 Annex B.5: https://www.color.org/specification/ICC1v43_2010-12.pdf#page=102
        out.extend_from_slice(b"\x21\xff\x0bICCRGBG1012");
        for block in profile.chunks(255) {
            out.push(block.len() as u8);
            out.extend_from_slice(block);
        }
        out.push(0);
    }
    if q.has_alpha {
        // Graphic control extension with transparent color index 0.
        out.extend_from_slice(&[0x21, 0xf9, 4, 1, 0, 0, 0, 0]);
    }
    out.extend_from_slice(&[0x2c, 0, 0, 0, 0]); // Image descriptor at (0, 0).
    out.extend_from_slice(&w.to_le_bytes());
    out.extend_from_slice(&h.to_le_bytes());
    out.push(0); // Non-interlaced image using the global color table.
    let min_code = table_bits.max(2);
    out.push(min_code);
    encode_lzw(&mut out, &q.indices, min_code)?;
    Ok(out)
}

/// GIF89a Appendix F: https://www.w3.org/Graphics/GIF/spec-gif89a.txt
fn encode_lzw(out: &mut Vec<u8>, indices: &[u8], min_code: u8) -> Result<(), codecs::Error> {
    const MAX_CODES: u16 = 1 << 12;
    let (&first, rest) = indices.split_first().ok_or(codecs::Error::EncodeFailed)?;
    let clear = 1u16 << min_code;
    let end = clear + 1;
    let mut next = end + 1;
    let mut width = min_code + 1;
    let mut dictionary = HashMap::new();
    let mut bits = CodeWriter::new(out)?;
    bits.write(clear, width)?;

    let mut prefix = u16::from(first);
    for &suffix in rest {
        if let Some(&code) = dictionary.get(&(prefix, suffix)) {
            prefix = code;
            continue;
        }
        bits.write(prefix, width)?;
        if next == MAX_CODES {
            bits.write(clear, width)?;
            width = min_code + 1;
            next = end + 1;
            dictionary.clear();
        } else {
            // The decoder adds the entry one code later than the encoder.
            // Emit the preceding prefix at the old width before growing it.
            if next == 1 << width {
                width += 1;
            }
            dictionary.insert((prefix, suffix), next);
            next += 1;
        }
        prefix = u16::from(suffix);
    }
    bits.write(prefix, width)?;
    let end_width = width + u8::from(next == 1 << width && next < MAX_CODES);
    bits.write(end, end_width)?;
    bits.finish()
}

/// Writes LSB-first codes directly into GIF data sub-blocks.
struct CodeWriter<'a> {
    out: &'a mut Vec<u8>,
    block: usize,
    acc: u32,
    nbits: u8,
}

impl<'a> CodeWriter<'a> {
    fn new(out: &'a mut Vec<u8>) -> Result<Self, codecs::Error> {
        out.try_reserve(SUB_BLOCK_BYTES)
            .map_err(|_| codecs::Error::OutOfMemory)?;
        let block = out.len();
        out.push(0);
        Ok(Self {
            out,
            block,
            acc: 0,
            nbits: 0,
        })
    }

    fn byte(&mut self, byte: u8) -> Result<(), codecs::Error> {
        if self.out.len() - self.block == SUB_BLOCK_BYTES {
            self.out
                .try_reserve(SUB_BLOCK_BYTES)
                .map_err(|_| codecs::Error::OutOfMemory)?;
            self.out[self.block] = 255;
            self.block = self.out.len();
            self.out.push(0);
        }
        self.out.push(byte);
        Ok(())
    }

    fn write(&mut self, code: u16, width: u8) -> Result<(), codecs::Error> {
        self.acc |= u32::from(code) << self.nbits;
        self.nbits += width;
        while self.nbits >= 8 {
            self.byte(self.acc as u8)?;
            self.acc >>= 8;
            self.nbits -= 8;
        }
        Ok(())
    }

    fn finish(mut self) -> Result<(), codecs::Error> {
        if self.nbits != 0 {
            self.byte(self.acc as u8)?;
        }
        self.out[self.block] = (self.out.len() - self.block - 1) as u8;
        self.out
            .try_reserve(2)
            .map_err(|_| codecs::Error::OutOfMemory)?;
        self.out.extend_from_slice(&[0, 0x3b]); // Sub-block terminator, then GIF trailer.
        Ok(())
    }
}

/// Sub-block-aware bit reader. GIF wraps the LZW bitstream in length-
/// prefixed sub-blocks (≤255 bytes each, terminated by a 0 block), and
/// codes are LSB-first across byte boundaries — so this pulls one byte at
/// a time from the sub-block stream into a 32-bit accumulator.
// Stack-local helper; `'a` borrows the input byte slice for the
// duration of the decode call.
struct Bits<'a> {
    src: &'a [u8],
    /// Index into `src` of the next byte to consume.
    i: usize,
    /// Bytes remaining in the current sub-block. 0 ⇒ need to read a length.
    block: usize,
    acc: u32,
    nbits: u8,
    /// We hit the 0-length terminator or ran off the end — every subsequent
    /// `read` returns 0 so the LZW loop sees an EOI-shaped value and stops
    /// instead of looping forever on truncated input.
    eof: bool,
}

impl<'a> Bits<'a> {
    fn read(&mut self, n: u8) -> u16 {
        while self.nbits < n && !self.eof {
            if self.block == 0 {
                if self.i >= self.src.len() {
                    self.eof = true;
                    break;
                }
                self.block = self.src[self.i] as usize;
                self.i += 1;
                if self.block == 0 {
                    self.eof = true;
                    break;
                }
            }
            if self.i >= self.src.len() {
                self.eof = true;
                break;
            }
            self.acc |= (self.src[self.i] as u32) << self.nbits;
            self.i += 1;
            self.block -= 1;
            self.nbits += 8;
        }
        let v: u16 = (self.acc & ((1u32 << n) - 1)) as u16;
        self.acc >>= n;
        self.nbits = self.nbits.saturating_sub(n);
        v
    }

    /// Skip the rest of this image's sub-blocks (after EOI we may still be
    /// mid-block, and there can be trailing padding sub-blocks).
    fn drain(&mut self) {
        let mut i = self.i + self.block;
        while i < self.src.len() {
            // Widen before the add: `1 + u8(255)` overflows u8 (peer-type
            // resolution) before reaching the usize lhs — Debug panics,
            // ReleaseFast wraps to 0 and loops forever.
            let n: usize = self.src[i] as usize;
            i += 1 + n;
            if n == 0 {
                break;
            }
        }
        self.i = i.min(self.src.len());
    }
}

/// One node per dictionary entry. The classic LZW dict is "string = previous
/// string + one byte"; we store `(prefix, suffix)` and reconstruct each string
/// by walking `prefix` back to a root code (< clear). 4096 codes is the GIF
/// hard cap (12-bit codes), so the table is fixed-size — heap-allocated in
/// `decode_frame` (12 KiB) to keep WorkPool stacks small.
struct Dict {
    prefix: [u16; 4096],
    suffix: [u8; 4096],
}
// SAFETY: plain integer arrays; all-zero is a valid `Dict`.
unsafe impl bun_core::Zeroable for Dict {}

impl Dict {
    /// Appends `code_`'s string to `out` (never past `npix` entries) and returns its FIRST byte, which the K-ω-K case needs.
    fn emit(
        &self,
        code_: u16,
        clear: u16,
        out: &mut Vec<u8>,
        npix: usize,
        scratch: &mut [u8],
    ) -> u8 {
        let mut code = code_;
        let mut n: usize = 0;
        while code >= clear {
            // The chain is bounded ≤4096 because every entry was written with
            // `prefix[avail] = p` where p < avail at the time (see the
            // `if (avail < 4096)` block in decode), so following `prefix`
            // strictly decreases. Hostile streams can't break that — `code >
            // avail` is rejected before emit() is called. Asserted so a future
            // edit that loosens the rejection trips loudly.
            debug_assert!(n < 4096);
            scratch[n] = self.suffix[code as usize];
            code = self.prefix[code as usize];
            n += 1;
        }
        scratch[n] = code as u8; // root: literal byte
        n += 1;
        let first: u8 = scratch[n - 1];
        let take = n.min(npix - out.len());
        out.extend(scratch[n - take..n].iter().rev());
        first
    }
}

/// Everything in front of the first frame's LZW data.
pub(crate) struct Frame<'a> {
    pub(crate) width: u32,
    pub(crate) height: u32,
    interlace: bool,
    color_table: &'a [u8],
    min_code: u8,
    transparent: Option<u8>,
    lzw_off: usize,
}

pub(crate) fn first_frame(bytes: &[u8]) -> Result<Frame<'_>, codecs::Error> {
    // ── header + LSD ───────────────────────────────────────────────────────
    if bytes.len() < 13 || !(&bytes[0..6] == b"GIF89a" || &bytes[0..6] == b"GIF87a") {
        return Err(codecs::Error::DecodeFailed);
    }
    let lsd_packed = bytes[10];
    let has_gct = lsd_packed & 0x80 != 0;
    let gct_size: u16 = if has_gct {
        1u16 << ((lsd_packed & 7) + 1)
    } else {
        0
    };

    let mut i: usize = 13 + (gct_size as usize) * 3;
    if i > bytes.len() {
        return Err(codecs::Error::DecodeFailed);
    }
    let gct: &[u8] = if has_gct {
        &bytes[13..][..(gct_size as usize) * 3]
    } else {
        &[]
    };

    let mut trns: Option<u8> = None; // transparency index from the most recent GCE

    // ── block stream: skip extensions, take the first Image Descriptor ─────
    while i < bytes.len() {
        match bytes[i] {
            0x3B => return Err(codecs::Error::DecodeFailed), // trailer before any image
            0x21 => {
                // extension introducer
                if i + 2 > bytes.len() {
                    return Err(codecs::Error::DecodeFailed);
                }
                let label = bytes[i + 1];
                i += 2;
                if label == 0xF9 && i + 6 <= bytes.len() && bytes[i] == 4 {
                    // Graphics Control Extension: blocksize=4 · packed ·
                    // delay(u16) · trns-idx · 0
                    if bytes[i + 1] & 1 != 0 {
                        trns = Some(bytes[i + 4]);
                    }
                }
                // Skip sub-blocks regardless of label. Widen `n` first — a
                // legal max-size 255-byte sub-block (XMP/ICC application
                // extensions emit these) would overflow `1 + u8` and either
                // panic or spin a WorkPool thread forever.
                while i < bytes.len() {
                    let n: usize = bytes[i] as usize;
                    i += 1 + n;
                    if n == 0 {
                        break;
                    }
                }
            }
            0x2C => {
                // Image Descriptor
                if i + 10 > bytes.len() {
                    return Err(codecs::Error::DecodeFailed);
                }
                let w: u32 = u16::from_le_bytes([bytes[i + 5], bytes[i + 6]]) as u32;
                let h: u32 = u16::from_le_bytes([bytes[i + 7], bytes[i + 8]]) as u32;
                let ipacked = bytes[i + 9];
                let interlace = ipacked & 0x40 != 0;
                let has_lct = ipacked & 0x80 != 0;
                let lct_size: usize = if has_lct {
                    1usize << ((ipacked & 7) + 1)
                } else {
                    0
                };
                i += 10;
                if w == 0 || h == 0 {
                    return Err(codecs::Error::DecodeFailed);
                }
                let ct: &[u8] = if has_lct {
                    if i + lct_size * 3 > bytes.len() {
                        return Err(codecs::Error::DecodeFailed);
                    }
                    let s = &bytes[i..][..lct_size * 3];
                    i += lct_size * 3;
                    s
                } else {
                    gct
                };
                if ct.is_empty() {
                    return Err(codecs::Error::DecodeFailed); // no palette at all
                }

                if i >= bytes.len() {
                    return Err(codecs::Error::DecodeFailed);
                }
                let min_code: u8 = bytes[i].clamp(2, 11);
                i += 1;
                return Ok(Frame {
                    width: w,
                    height: h,
                    interlace,
                    color_table: ct,
                    min_code,
                    transparent: trns,
                    lzw_off: i,
                });
            }
            _ => return Err(codecs::Error::DecodeFailed),
        }
    }
    Err(codecs::Error::DecodeFailed)
}

pub(crate) fn decode(bytes: &[u8], max_pixels: u64) -> Result<codecs::Decoded, codecs::Error> {
    let frame = first_frame(bytes)?;
    codecs::guard(frame.width, frame.height, max_pixels)?;
    decode_frame(
        bytes,
        frame.lzw_off,
        frame.width,
        frame.height,
        frame.interlace,
        frame.color_table,
        frame.min_code,
        frame.transparent,
    )
}

fn decode_frame(
    bytes: &[u8],
    lzw_off: usize,
    w: u32,
    h: u32,
    interlace: bool,
    ct: &[u8],
    min_code: u8,
    trns: Option<u8>,
) -> Result<codecs::Decoded, codecs::Error> {
    let npix: usize = (w as usize) * (h as usize);

    // LZW dictionary state. `clear` and `eoi` are the two reserved codes
    // immediately after the literal range; the first assignable code is
    // `eoi + 1`. Code width starts at min_code+1 and grows to 12.
    let clear: u16 = 1u16 << min_code;
    let eoi: u16 = clear + 1;
    let mut size: u8 = min_code + 1;
    let mut avail: u16 = eoi + 1;
    let mut prev: Option<u16> = None;

    // PERF: zero-init for safety; uninitialized would be faster if hot.
    let mut dict: Box<Dict> = bun_core::boxed_zeroed();
    let mut scratch = [0u8; 4096];

    let mut idx: Vec<u8> = Vec::with_capacity(npix);

    let mut bits = Bits {
        src: bytes,
        i: lzw_off,
        block: 0,
        acc: 0,
        nbits: 0,
        eof: false,
    };
    while idx.len() < npix {
        let code = bits.read(size);
        if bits.eof && code == 0 {
            break;
        }
        if code == clear {
            size = min_code + 1;
            avail = eoi + 1;
            prev = None;
            continue;
        }
        if code == eoi {
            break;
        }

        // Emit the string for `code`. If `code == avail` (the K-ω-K case: the
        // encoder referenced the entry it's about to create), the string is
        // prev's expansion + prev's first byte — so we emit prev, then append
        // its own first byte.
        let first: u8;
        if code < avail {
            first = dict.emit(code, clear, &mut idx, npix, &mut scratch);
        } else if code == avail
            && let Some(prev) = prev
        {
            first = dict.emit(prev, clear, &mut idx, npix, &mut scratch);
            if idx.len() < npix {
                idx.push(first);
            }
        } else {
            return Err(codecs::Error::DecodeFailed); // out-of-range code
        }

        // Add prev+first to the dictionary, then bump code width when the
        // table fills the current width's range. GIF uses *deferred* clear:
        // once avail hits 4096 the encoder may keep emitting 12-bit codes
        // without growing further until it sends a clear.
        if let Some(p) = prev {
            if avail < 4096 {
                dict.prefix[avail as usize] = p;
                dict.suffix[avail as usize] = first;
                avail += 1;
                if avail == (1u16 << size) && size < 12 {
                    size += 1;
                }
            }
        }
        prev = Some(code);
    }
    bits.drain();
    // Short/truncated stream: pad the tail with the transparent index (or 0), as browsers do.
    idx.resize(npix, trns.unwrap_or(0));

    // ── interlace reorder ──────────────────────────────────────────────────
    // GIF interlacing writes rows in 4 passes (every 8th from 0, every 8th
    // from 4, every 4th from 2, every 2nd from 1). The decoded `idx` is in
    // pass order; remap to scan order while expanding so we don't allocate a
    // second index buffer.
    let mut out: Vec<u8> = Vec::with_capacity(npix * 4);
    let (pixels, _) = out.spare_capacity_mut().as_chunks_mut::<4>();

    let mut pal: [[u8; 4]; 256] = [[0, 0, 0, 255]; 256];
    for c in 0..ct.len() / 3 {
        pal[c] = [ct[c * 3], ct[c * 3 + 1], ct[c * 3 + 2], 255];
    }
    if let Some(t) = trns {
        pal[t as usize] = [0, 0, 0, 0];
    }

    if interlace {
        const PASSES: [[u32; 2]; 4] = [[0, 8], [4, 8], [2, 4], [1, 2]];
        let mut src_y: u32 = 0;
        for p in PASSES {
            let mut y: u32 = p[0];
            while y < h {
                expand_row(
                    &idx[(src_y as usize) * (w as usize)..][..w as usize],
                    &mut pixels[(y as usize) * (w as usize)..][..w as usize],
                    &pal,
                );
                y += p[1];
                src_y += 1;
            }
        }
    } else {
        let mut y: u32 = 0;
        while y < h {
            expand_row(
                &idx[(y as usize) * (w as usize)..][..w as usize],
                &mut pixels[(y as usize) * (w as usize)..][..w as usize],
                &pal,
            );
            y += 1;
        }
    }
    // SAFETY: every row in 0..h was expanded above (the passes partition 0..h): all npix slots set.
    unsafe { bun_core::vec::commit_spare(&mut out, npix * 4) };
    Ok(codecs::Decoded {
        rgba: out,
        width: w,
        height: h,
        icc_profile: None,
    })
}

/// One row of palette indices → RGBA slots. Scalar 4-byte copy per pixel — see file
/// comment for why this isn't a Highway kernel.
#[inline]
fn expand_row(idx: &[u8], out: &mut [[MaybeUninit<u8>; 4]], pal: &[[u8; 4]; 256]) {
    for (x, &c) in idx.iter().enumerate() {
        out[x] = pal[c as usize].map(MaybeUninit::new);
    }
}
