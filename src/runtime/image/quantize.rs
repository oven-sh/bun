//! Colour quantizer for `.png({ palette: true, colors: N })`.
//!
//! Goal is "good enough to match Sharp's palette PNG path for screenshot
//! compression", not perceptual perfection — Sharp uses libimagequant which
//! is GPL, so we roll a small permissive one: boxes cut by squared error, each box one palette
//! entry. Mapping is nearest-entry by squared RGBA distance, optionally with
//! Floyd–Steinberg error diffusion (`dither: true`).

pub(crate) struct QuantizeResult {
    /// `[colors][4]u8` RGBA palette, of at most the requested `colors`.
    pub palette: Box<[u8]>,
    /// One palette index per input pixel.
    pub indices: Box<[u8]>,
    /// True if any palette entry has alpha < 255 — caller writes a tRNS chunk.
    pub has_alpha: bool,
}

// `palette`/`indices` are `Box<[u8]>`, so
// `Drop` is automatic — no explicit impl needed.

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
    /// cost of grain on flat areas; off by default.
    // No `Default` impl — callers must
    // pass this explicitly.
    pub(crate) dither: bool,
}

pub(crate) fn quantize(rgba: &[u8], w: u32, h: u32, opts: Options) -> QuantizeResult {
    let max_colors = opts.max_colors;
    // The sums and products below are exact for fewer than 2^32 pixels.
    let n: u32 = u32::try_from(rgba.len() / 4).expect("int cast");
    let want: u16 = 1.max(max_colors.min(256));
    let (pixels, _) = rgba.as_chunks::<4>();

    let mut indices = vec![0u8; n as usize];
    let palette: Vec<u8> = match exact_palette(pixels, usize::from(want), &mut indices) {
        // Every pixel has its own entry, so there is no error to diffuse.
        Some(palette) => palette,
        None => {
            // At most `want` entries: fewer when transparent pixels hid the colours over the limit.
            let palette = split_boxes(pixels, usize::from(want));
            if opts.dither {
                map_floyd_steinberg(rgba, w, h, &palette, &mut indices);
            } else {
                map_runs(pixels, &mut indices, |pixel| {
                    nearest_palette(&palette, shown(pixel))
                });
            }
            palette
        }
    };

    QuantizeResult {
        has_alpha: palette
            .as_chunks::<4>()
            .0
            .iter()
            .any(|entry| entry[3] < 255),
        palette: palette.into_boxed_slice(),
        indices: indices.into_boxed_slice(),
    }
}

/// A fully transparent pixel shows no colour: in an image that does not fit, it is `[0; 4]`.
fn shown(pixel: [u8; 4]) -> [u8; 4] {
    if pixel[3] == 0 { [0; 4] } else { pixel }
}

/// The palette when the image has at most `want` colours, in first-seen order. Fills `indices`.
#[inline(never)]
fn exact_palette(pixels: &[[u8; 4]], want: usize, indices: &mut [u8]) -> Option<Vec<u8>> {
    let mut seen: Vec<[u8; 4]> = Vec::with_capacity(want);
    // An open-addressing table of indices into `seen`. `want` ≤ 256 of them in 512 slots: the
    // table is never full and a probe passes at most 256.
    const SLOT_BITS: u32 = 9;
    let mut slots: [Option<u8>; 1 << SLOT_BITS] = [None; 1 << SLOT_BITS];
    // Flat images are runs of one colour: the previous pixel's answer.
    let mut last: Option<([u8; 4], u8)> = None;
    for (&pixel, out) in pixels.iter().zip(indices.iter_mut()) {
        *out = match last {
            Some((last_pixel, idx)) if last_pixel == pixel => idx,
            _ => {
                // Multiplicative hash: the top bits depend on every byte of the pixel.
                let key = u32::from_le_bytes(pixel);
                let mut i = (key.wrapping_mul(0x9E37_79B1) >> (u32::BITS - SLOT_BITS)) as usize;
                let idx = loop {
                    match slots[i] {
                        Some(idx) if seen[usize::from(idx)] == pixel => break idx,
                        Some(_) => i = (i + 1) & (slots.len() - 1),
                        None => {
                            if seen.len() == want {
                                return None;
                            }
                            // Under `want` ≤ 256 colours are in `seen`: the index fits a byte.
                            let idx = seen.len() as u8;
                            slots[i] = Some(idx);
                            seen.push(pixel);
                            break idx;
                        }
                    }
                };
                last = Some((pixel, idx));
                idx
            }
        };
    }
    Some(seen.into_flattened())
}

/// Count, sums and sums of squares of a set of pixels: enough for its mean and squared error.
#[derive(Clone, Copy, Default)]
struct Moments {
    n: u64,
    sum: [u64; 4],
    sq: [u64; 4],
}

impl Moments {
    fn add(&mut self, pixel: [u8; 4]) {
        self.n += 1;
        for c in 0..4usize {
            let v = u64::from(pixel[c]);
            self.sum[c] += v;
            self.sq[c] += v * v;
        }
    }

    fn minus(&self, other: &Moments) -> Moments {
        let mut out = *self;
        out.n -= other.n;
        for c in 0..4usize {
            out.sum[c] -= other.sum[c];
            out.sq[c] -= other.sq[c];
        }
        out
    }

    /// `n` × squared error of channel `c` about its mean. Exact: n < 2^32, sum < 2^40, sq < 2^48.
    fn error_times_n(&self, c: usize) -> u128 {
        u128::from(self.n) * u128::from(self.sq[c])
            - u128::from(self.sum[c]) * u128::from(self.sum[c])
    }

    /// `n` times the squared error over all four channels.
    fn total_error_times_n(&self) -> u128 {
        (0..4usize).map(|c| self.error_times_n(c)).sum()
    }

    /// The channel with the largest squared error.
    fn channel_to_split(&self) -> usize {
        let mut best: usize = 0;
        for c in 1..4usize {
            if self.error_times_n(c) > self.error_times_n(best) {
                best = c;
            }
        }
        best
    }

    fn mean(&self) -> [u8; 4] {
        let mut out = [0u8; 4];
        for c in 0..4usize {
            out[c] = u8::try_from((self.sum[c] + self.n / 2) / self.n).expect("int cast");
        }
        out
    }
}

#[derive(Clone, Copy)]
struct ColorBox {
    /// Slice into the copy of the pixels.
    lo: usize,
    hi: usize,
    moments: Moments,
    /// `moments.total_error_times_n()`, kept for the choice of the next box.
    error_times_n: u128,
}

impl ColorBox {
    fn new(lo: usize, hi: usize, moments: &Moments) -> ColorBox {
        ColorBox {
            lo,
            hi,
            moments: *moments,
            error_times_n: moments.total_error_times_n(),
        }
    }
}

/// Split the pixels into `want` boxes (fewer if each is one colour). Each box gives one entry.
// Out of line, like `exact_palette`: in one function with it, an 80×70 image took 20% longer.
#[inline(never)]
fn split_boxes(pixels: &[[u8; 4]], want: usize) -> Vec<u8> {
    // The boxes are ranges of a copy. A cut is a value of a channel: equal colours stay together.
    let mut pixels: Vec<[u8; 4]> = pixels.iter().map(|&pixel| shown(pixel)).collect();
    // Sums per value of the split channel. `cut` leaves it zero.
    let mut at_value = vec![Sums::default(); 256];
    let mut all = Moments::default();
    for &pixel in &pixels {
        all.add(pixel);
    }
    let mut boxes: Vec<ColorBox> = Vec::with_capacity(want);
    boxes.push(ColorBox::new(0, pixels.len(), &all));
    while boxes.len() < want {
        // The box with the most squared error: its index, `error_times_n` and `n`.
        let mut pick: Option<(usize, u128, u64)> = None;
        for (i, b) in boxes.iter().enumerate() {
            if b.hi - b.lo < 2 {
                continue;
            }
            // error_b / n_b > error_p / n_p, cross-multiplied (< 2^114).
            if pick.is_none_or(|(_, error, n)| {
                b.error_times_n * u128::from(n) > error * u128::from(b.moments.n)
            }) {
                pick = Some((i, b.error_times_n, b.moments.n));
            }
        }
        let Some((pick, _, _)) = pick else { break };
        let b = boxes[pick];
        let ch = b.moments.channel_to_split();
        let slice = &mut pixels[b.lo..b.hi];
        // A box of one colour has no cut, and then no other box has error.
        let Some(value) = cut(slice, ch, &b.moments, &mut at_value) else {
            break;
        };
        // The pixels below `value` go first.
        let mut at: usize = 0;
        let mut left = Moments::default();
        for i in 0..slice.len() {
            if slice[i][ch] < value {
                left.add(slice[i]);
                slice.swap(at, i);
                at += 1;
            }
        }
        boxes[pick] = ColorBox::new(b.lo, b.lo + at, &left);
        boxes.push(ColorBox::new(b.lo + at, b.hi, &b.moments.minus(&left)));
    }
    let mut palette: Vec<u8> = Vec::with_capacity(boxes.len() * 4);
    for b in &boxes {
        let entry = majority(&pixels[b.lo..b.hi]).unwrap_or_else(|| b.moments.mean());
        palette.extend_from_slice(&entry);
    }
    palette
}

/// The colour that more than half of `pixels` have: a flat background stays exact.
fn majority(pixels: &[[u8; 4]]) -> Option<[u8; 4]> {
    // One vote per pixel finds the only colour that can have more than half. A count confirms it.
    let (mut colour, mut votes) = ([0u8; 4], 0usize);
    for &pixel in pixels {
        if votes == 0 {
            colour = pixel;
        }
        if pixel == colour {
            votes += 1;
        } else {
            votes -= 1;
        }
    }
    let count = pixels.iter().filter(|&&pixel| pixel == colour).count();
    (count * 2 > pixels.len()).then_some(colour)
}

/// Pixel count and channel sums of the pixels that have one value of a channel.
#[derive(Clone, Copy, Default)]
struct Sums {
    n: u64,
    sum: [u64; 4],
}

/// The cut of `pixels` along `ch` with the least squared error, as the value that starts part two.
fn cut(pixels: &[[u8; 4]], ch: usize, total: &Moments, at_value: &mut [Sums]) -> Option<u8> {
    // One bit per value of `ch` that the box has: a box of a few pixels has few of the 256.
    let mut has = [0u64; 4];
    // One step per run of equal pixels: a flat area would write the same sums once per pixel.
    for run in pixels.chunk_by(|a, b| a == b) {
        let pixel = run[0];
        let count = run.len() as u64;
        let value = usize::from(pixel[ch]);
        has[value >> 6] |= 1 << (value & 63);
        let sums = &mut at_value[value];
        sums.n += count;
        for c in 0..4usize {
            sums.sum[c] += count * u64::from(pixel[c]);
        }
    }
    // The sum of squares is fixed: least error is the largest L²/nL + R²/nR over the parts' sums.
    let mut left = Sums::default();
    let mut best: Option<(u128, u8)> = None;
    for (word, mut bits) in has.into_iter().enumerate() {
        while bits != 0 {
            let value = word * 64 + bits.trailing_zeros() as usize;
            bits &= bits - 1;
            let sums = core::mem::take(&mut at_value[value]);
            left.n += sums.n;
            // Nothing is past the last value, so no cut is there.
            if left.n == total.n {
                break;
            }
            let mut left_sq: u128 = 0;
            let mut right_sq: u128 = 0;
            for c in 0..4usize {
                left.sum[c] += sums.sum[c];
                let l = u128::from(left.sum[c]);
                let r = u128::from(total.sum[c] - left.sum[c]);
                left_sq += l * l;
                right_sq += r * r;
            }
            // 32 fraction bits (< 2^115 in all): whole units tie in a box of a few pixels.
            let score = (left_sq << 32) / u128::from(left.n)
                + (right_sq << 32) / u128::from(total.n - left.n);
            if best.is_none_or(|(s, _)| score > s) {
                best = Some((score, u8::try_from(value + 1).expect("int cast")));
            }
        }
    }
    best.map(|(_, value)| value)
}

/// Write every pixel's palette index, asking `index_of` once per run of equal pixels.
fn map_runs(pixels: &[[u8; 4]], indices: &mut [u8], mut index_of: impl FnMut([u8; 4]) -> u8) {
    let mut last: Option<([u8; 4], u8)> = None;
    for (&pixel, out) in pixels.iter().zip(indices.iter_mut()) {
        *out = match last {
            Some((last_pixel, idx)) if last_pixel == pixel => idx,
            _ => {
                let idx = index_of(pixel);
                last = Some((pixel, idx));
                idx
            }
        };
    }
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
fn map_floyd_steinberg(rgba: &[u8], w: u32, h: u32, palette: &[u8], indices: &mut [u8]) {
    // Two rows of accumulated error in sixteenths of a level, ×4 channels.
    // `cur` carries error pushed *into* the current row from the row above;
    // `nxt` collects error for the row below.
    let (pixels, _) = rgba.as_chunks::<4>();
    let stride: usize = w as usize * 4;
    let mut cur: Vec<i32> = vec![0i32; stride];
    let mut nxt: Vec<i32> = vec![0i32; stride];

    let mut y: u32 = 0;
    while y < h {
        let ltr = (y & 1) == 0;
        for visited in 0..w {
            let x = if ltr { visited } else { w - 1 - visited };
            let px: usize = y as usize * w as usize + x as usize;
            let off: usize = x as usize * 4;
            let (left, right) = (off.checked_sub(4), Some(off + 4).filter(|&it| it < stride));
            let (ahead, behind) = if ltr { (right, left) } else { (left, right) };

            // Source + carried error, in sixteenths, kept inside 0..255. `cand`: nearest level.
            let source = shown(pixels[px]);
            let mut wanted: [i32; 4] = [0; 4];
            let mut cand: [u8; 4] = [0; 4];
            for c in 0..4usize {
                wanted[c] = (16 * i32::from(source[c]) + cur[off + c]).clamp(0, 16 * 255);
                cand[c] = ((wanted[c] + 8) >> 4) as u8;
            }

            let idx = nearest_palette(palette, cand);
            indices[px] = idx;

            for c in 0..4usize {
                let err: i32 = wanted[c] - 16 * i32::from(palette[idx as usize * 4 + c]);
                // Three shares round toward zero; the pixel below takes the rest, so they sum to `err`.
                let to_ahead = err * 7 / 16;
                let to_below_behind = err * 3 / 16;
                let to_below_ahead = err / 16;
                // Push to the four neighbours.
                if let Some(ahead) = ahead {
                    cur[ahead + c] += to_ahead;
                    nxt[ahead + c] += to_below_ahead;
                }
                if let Some(behind) = behind {
                    nxt[behind + c] += to_below_behind;
                }
                nxt[off + c] += err - to_ahead - to_below_behind - to_below_ahead;
            }
        }
        // Slide: next row's error becomes current; clear next.
        core::mem::swap(&mut cur, &mut nxt);
        nxt.fill(0);

        y += 1;
    }
}
