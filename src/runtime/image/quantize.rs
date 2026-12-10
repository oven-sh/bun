//! Palette quantization for indexed PNG and GIF.
//!
//! Goal is "good enough to match Sharp's palette PNG path for screenshot
//! compression", not perceptual perfection — Sharp uses libimagequant which
//! is GPL, so we roll a small permissive one. Median-cut is the classic
//! Heckbert '82 algorithm: treat the RGBA pixels as points in a 4-D box,
//! repeatedly split the box with the largest channel range at that channel's
//! median until you have N boxes, then each box's mean becomes a palette
//! entry. Mapping is nearest-entry by squared RGBA distance, optionally with
//! Floyd–Steinberg error diffusion (`dither: true`).

use bun_alloc::AllocError;
use std::collections::HashMap;

pub(crate) struct QuantizeResult {
    /// `[colors][4]u8` RGBA palette, of at most the requested `colors`.
    pub palette: Box<[u8]>,
    /// One palette index per input pixel.
    pub indices: Box<[u8]>,
    /// True if any palette entry has alpha < 255.
    pub has_alpha: bool,
}

// `palette`/`indices` are `Box<[u8]>`, so
// `Drop` is automatic — no explicit impl needed.

#[derive(Clone, Copy)]
struct ColorBox {
    /// Slice into the shared `order` index buffer.
    lo: u32,
    hi: u32,
    min: [u8; 4],
    max: [u8; 4],
}

impl ColorBox {
    fn widest_channel<const CHANNELS: usize>(self) -> u8 {
        let mut best: u8 = 0;
        let mut span: i32 = -1;
        for c in 0..CHANNELS {
            let s: i32 = i32::from(self.max[c]) - i32::from(self.min[c]);
            if s > span {
                span = s;
                best = u8::try_from(c).expect("int cast");
            }
        }
        best
    }
}

unsafe extern "C" {
    fn bun_image_nearest_palette(palette: *const u8, k: u32, r: i32, g: i32, b: i32, a: i32)
    -> u32;
}

/// The index of the RGBA entry of `palette` that is closest to the colour.
fn nearest_palette(palette: &[u8], [r, g, b, a]: [u8; 4]) -> u8 {
    let k = (palette.len() / 4) as u32;
    // SAFETY: the kernel reads `k` entries of four bytes, and channels of 8 bits do not overflow its distance.
    let index = unsafe {
        bun_image_nearest_palette(palette.as_ptr(), k, r.into(), g.into(), b.into(), a.into())
    };
    u8::try_from(index).unwrap()
}

#[derive(Clone, Copy)]
pub(crate) struct Options {
    pub(crate) max_colors: u16,
    /// Floyd–Steinberg error diffusion. Hides banding on gradients at the
    /// cost of grain on flat areas; off by default to match Sharp's
    /// `palette:true` default.
    // No `Default` impl — callers must
    // pass this explicitly.
    pub(crate) dither: bool,
}

pub(crate) fn quantize(
    rgba: &[u8],
    w: u32,
    h: u32,
    opts: Options,
) -> Result<QuantizeResult, AllocError> {
    let max_colors = opts.max_colors;
    let n: u32 = u32::try_from(rgba.len() / 4).expect("int cast");
    let want: u16 = 1.max(max_colors.min(256));

    // `order` is a permutation of pixel indices that we partition in-place;
    // each Box owns a contiguous [lo,hi) slice of it.
    let order: Vec<u32> = (0..n).collect();
    let palette = median_cut_palette::<4>(rgba, order, want);
    let has_alpha = palette.as_chunks::<4>().0.iter().any(|p| p[3] < 255);

    let mut indices = vec![0u8; n as usize];
    if opts.dither {
        map_floyd_steinberg(rgba, w, h, &palette, &mut indices)?;
    } else {
        // Direct nearest-entry mapping. k ≤ 256; the inner search is the
        // highway-dispatched kernel so it runs under the best -march.
        for px in 0..n as usize {
            let p = &rgba[px * 4..][..4];
            indices[px] = nearest_palette(&palette, [p[0], p[1], p[2], p[3]]);
        }
    }

    Ok(QuantizeResult {
        palette: palette.into_boxed_slice(),
        indices: indices.into_boxed_slice(),
        has_alpha,
    })
}

const GIF_ALPHA_THRESHOLD: u8 = 128;

/// GIF uses one transparent index (0 when present). Match opaque pixels
/// only against opaque entries, even if they have the same RGB as index 0.
pub(crate) fn quantize_gif(rgba: &[u8]) -> Result<QuantizeResult, AllocError> {
    let (pixels, _) = rgba.as_chunks::<4>();
    let has_alpha = pixels.iter().any(|p| p[3] < GIF_ALPHA_THRESHOLD);
    let reserved = u8::from(has_alpha);
    let mut indices = Vec::new();
    indices
        .try_reserve_exact(pixels.len())
        .map_err(|_| AllocError)?;
    let palette = if let Some(palette) = exact_gif_palette(pixels, reserved, &mut indices) {
        palette
    } else {
        let opaque_count = if has_alpha {
            pixels
                .iter()
                .filter(|p| p[3] >= GIF_ALPHA_THRESHOLD)
                .count()
        } else {
            pixels.len()
        };
        let mut order = Vec::new();
        order
            .try_reserve_exact(opaque_count)
            .map_err(|_| AllocError)?;
        order.extend(
            pixels
                .iter()
                .enumerate()
                .filter(|(_, p)| p[3] >= GIF_ALPHA_THRESHOLD)
                .map(|(i, _)| i as u32),
        );
        let opaque = median_cut_palette::<3>(rgba, order, 256 - u16::from(reserved));
        indices.clear();
        indices.extend(pixels.iter().map(|&[r, g, b, a]| {
            if a < GIF_ALPHA_THRESHOLD {
                0
            } else {
                reserved + nearest_palette(&opaque, [r, g, b, 255])
            }
        }));
        let mut palette = vec![0; usize::from(reserved) * 4];
        palette.extend_from_slice(&opaque);
        palette
    };
    Ok(QuantizeResult {
        palette: palette.into_boxed_slice(),
        indices: indices.into_boxed_slice(),
        has_alpha,
    })
}

fn exact_gif_palette(pixels: &[[u8; 4]], reserved: u8, indices: &mut Vec<u8>) -> Option<Vec<u8>> {
    let mut palette = vec![0; usize::from(reserved) * 4];
    let mut lookup = HashMap::new();
    for &[r, g, b, a] in pixels {
        if a < GIF_ALPHA_THRESHOLD {
            indices.push(0);
            continue;
        }
        let rgb = [r, g, b];
        let index = if let Some(&index) = lookup.get(&rgb) {
            index
        } else {
            let index = u8::try_from(palette.len() / 4).ok()?;
            lookup.insert(rgb, index);
            palette.extend_from_slice(&[r, g, b, 255]);
            index
        };
        indices.push(index);
    }
    Some(palette)
}

fn median_cut_palette<const CHANNELS: usize>(
    rgba: &[u8],
    mut order: Vec<u32>,
    want: u16,
) -> Vec<u8> {
    let mut boxes: Vec<ColorBox> = Vec::with_capacity(want as usize);
    boxes.push(shrink::<CHANNELS>(rgba, &order, 0, order.len() as u32));

    while boxes.len() < want as usize {
        // Pick the box with the largest single-channel range — the one that
        // most wants splitting.
        let mut pick: usize = 0;
        let mut best: i32 = -1;
        for (i, b) in boxes.iter().enumerate() {
            let c = b.widest_channel::<CHANNELS>();
            let s: i32 = i32::from(b.max[c as usize]) - i32::from(b.min[c as usize]);
            if s > best {
                best = s;
                pick = i;
            }
        }
        if best <= 0 {
            break; // every remaining box is a single colour
        }
        let b = boxes[pick];
        if b.hi - b.lo < 2 {
            break;
        }

        let ch = b.widest_channel::<CHANNELS>();
        // Partial sort by the chosen channel, then cut at the midpoint.
        let slice = &mut order[b.lo as usize..b.hi as usize];
        // u32 ×4 overflows past ~1.07B pixels (allowed when the user raises
        // `maxPixels`); the other order-index sites already widen first.
        slice.sort_unstable_by_key(|&p| rgba[p as usize * 4 + ch as usize]);
        let mid = b.lo + (b.hi - b.lo) / 2;
        boxes[pick] = shrink::<CHANNELS>(rgba, &order, b.lo, mid);
        boxes.push(shrink::<CHANNELS>(rgba, &order, mid, b.hi));
    }

    let mut palette = vec![255; boxes.len() * 4];
    for (i, b) in boxes.iter().enumerate() {
        let mut sum: [u64; 4] = [0, 0, 0, 0];
        for &px in &order[b.lo as usize..b.hi as usize] {
            for c in 0..CHANNELS {
                sum[c] += u64::from(rgba[px as usize * 4 + c]);
            }
        }
        let cnt: u64 = u64::from(b.hi - b.lo);
        for c in 0..CHANNELS {
            palette[i * 4 + c] = u8::try_from((sum[c] + cnt / 2) / cnt).expect("int cast");
        }
    }
    palette
}

/// Floyd–Steinberg error diffusion. Serial in raster order — each pixel's
/// quantisation error is pushed to its yet-unvisited neighbours with the
/// classic 7/3/5/1 ÷16 kernel:
///
/// ```text
/// ·   X   7
/// 3   5   1
/// ```
///
/// Serpentine scan (alternate L→R / R→L per row) so the diffusion direction
/// flips each row, avoiding the directional artefacts a fixed scan produces.
/// The diffusion itself can't be vectorised (data dependence on the previous
/// pixel), but the per-pixel palette search goes through the highway kernel.
fn map_floyd_steinberg(
    rgba: &[u8],
    w: u32,
    h: u32,
    palette: &[u8],
    indices: &mut [u8],
) -> Result<(), AllocError> {
    // Two rows of accumulated error, ×4 channels. i32 not i16: when the
    // palette doesn't span the source range (e.g. colors:2, both entries near
    // 0, source has 255s) the residual grows without bound across the row —
    // each pixel's error is `cand − nearest`, and `cand = src + carried` keeps
    // climbing. i16 overflows there; two w×4 i32 rows are still negligible.
    // `cur` carries error pushed *into* the current row from the row above;
    // `nxt` collects error for the row below.
    let stride: usize = w as usize * 4;
    let mut cur: Vec<i32> = vec![0i32; stride];
    let mut nxt: Vec<i32> = vec![0i32; stride];

    let mut y: u32 = 0;
    while y < h {
        let ltr = (y & 1) == 0;
        let step: i64 = if ltr { 1 } else { -1 };
        let mut x: i64 = if ltr { 0 } else { i64::from(w) - 1 };
        while x >= 0 && x < i64::from(w) {
            let px: usize = y as usize * w as usize + usize::try_from(x).expect("int cast");
            let off: usize = usize::try_from(x).expect("int cast") * 4;

            // Candidate colour = source + accumulated error (clamped for the
            // search; the *unclamped* error is what propagates so rounding
            // doesn't accumulate bias).
            let mut cand: [i32; 4] = [0; 4];
            for c in 0..4usize {
                cand[c] = i32::from(rgba[px * 4 + c]) + cur[off + c];
            }

            let idx = nearest_palette(palette, cand.map(clamp255));
            indices[px] = idx;

            for c in 0..4usize {
                let err: i32 = cand[c] - i32::from(palette[idx as usize * 4 + c]);
                // Push to the four neighbours. `dir` is +1 for L→R, −1 for R→L.
                let dir = step;
                let xr = x + dir;
                let xl = x - dir;
                if xr >= 0 && xr < i64::from(w) {
                    cur[usize::try_from(xr).expect("int cast") * 4 + c] += (err * 7) >> 4;
                }
                if xl >= 0 && xl < i64::from(w) {
                    nxt[usize::try_from(xl).expect("int cast") * 4 + c] += (err * 3) >> 4;
                }
                nxt[off + c] += (err * 5) >> 4;
                if xr >= 0 && xr < i64::from(w) {
                    nxt[usize::try_from(xr).expect("int cast") * 4 + c] += err >> 4;
                }
            }

            x += step;
        }
        // Slide: next row's error becomes current; clear next.
        core::mem::swap(&mut cur, &mut nxt);
        nxt.fill(0);

        y += 1;
    }

    Ok(())
}

#[inline]
fn clamp255(v: i32) -> u8 {
    v.clamp(0, 255) as u8
}

/// Recompute a box's tight min/max over its pixel slice.
fn shrink<const CHANNELS: usize>(rgba: &[u8], order: &[u32], lo: u32, hi: u32) -> ColorBox {
    let mut min: [u8; 4] = [255, 255, 255, 255];
    let mut max: [u8; 4] = [0, 0, 0, 0];
    for &px in &order[lo as usize..hi as usize] {
        for c in 0..CHANNELS {
            let v = rgba[px as usize * 4 + c];
            if v < min[c] {
                min[c] = v;
            }
            if v > max[c] {
                max[c] = v;
            }
        }
    }
    ColorBox { lo, hi, min, max }
}
