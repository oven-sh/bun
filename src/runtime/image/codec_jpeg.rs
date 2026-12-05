//! JPEG decode/encode for `Bun.Image`, on `bun_jpeg`. Dispatch lives in codecs.rs; this file is the codec body.

use super::codecs;

fn decode_error(error: bun_jpeg::Error) -> codecs::Error {
    debug_assert_ne!(error, bun_jpeg::Error::Internal);
    match error {
        bun_jpeg::Error::Alloc(_) => codecs::Error::OutOfMemory,
        _ => codecs::Error::DecodeFailed,
    }
}

fn encode_error(error: bun_jpeg::Error) -> codecs::Error {
    debug_assert_ne!(error, bun_jpeg::Error::Internal);
    match error {
        bun_jpeg::Error::Alloc(_) => codecs::Error::OutOfMemory,
        _ => codecs::Error::EncodeFailed,
    }
}

pub(crate) fn dimensions(bytes: &[u8]) -> Result<(u32, u32), codecs::Error> {
    let header = bun_jpeg::Decoder::new(bytes)
        .map_err(decode_error)?
        .header();
    Ok((header.width, header.height))
}

/// The scale with the fewest pixels that is still no smaller than the target. The resize pass goes the rest of the way.
fn eighths(width: u32, height: u32, hint: codecs::DecodeHint) -> u8 {
    if hint.target_w == 0 || hint.target_h == 0 {
        return 8;
    }
    let scaled = |eighths: u8| [width, height].map(|size| (size * u32::from(eighths)).div_ceil(8));
    // Backwards, for the largest of the scales that give the same size.
    (1..=8)
        .rev()
        .filter(|&eighths| {
            let [w, h] = scaled(eighths);
            w >= hint.target_w && h >= hint.target_h
        })
        .min_by_key(|&eighths| scaled(eighths))
        .unwrap_or(8)
}

pub(crate) fn decode(
    bytes: &[u8],
    max_pixels: u64,
    hint: codecs::DecodeHint,
) -> Result<codecs::Decoded, codecs::Error> {
    let decoder = bun_jpeg::Decoder::new(bytes).map_err(decode_error)?;
    let bun_jpeg::Header { width, height } = decoder.header();
    codecs::guard(width, height, max_pixels)?;
    let image = decoder
        .decode(eighths(width, height, hint))
        .map_err(decode_error)?;
    Ok(codecs::Decoded {
        rgba: image.rgba,
        width: image.width,
        height: image.height,
        icc_profile: image.icc_profile,
    })
}

pub(crate) fn encode(
    rgba: &[u8],
    w: u32,
    h: u32,
    quality: u8,
    progressive: bool,
    icc_profile: Option<&[u8]>,
) -> Result<Vec<u8>, codecs::Error> {
    bun_jpeg::encode(rgba, w, h, quality, progressive, icc_profile).map_err(encode_error)
}

#[derive(Copy, Clone)]
pub(crate) struct Within {
    pub(crate) max_bytes: u64,
    pub(crate) try_quality_first: bool,
}

impl Within {
    const BISECTIONS: u8 = 5;

    /// The last encode that fits, or else the smallest. `quality` is from 1 to 100.
    pub(crate) fn search(
        self,
        quality: u8,
        encode: impl Fn(u8) -> Result<Vec<u8>, codecs::Error>,
    ) -> Result<Vec<u8>, codecs::Error> {
        let fits = |out: &[u8]| out.len() as u64 <= self.max_bytes;
        let (mut low, mut high) = (1u8, quality);
        let mut best: Option<Vec<u8>> = None;
        if self.try_quality_first {
            let out = encode(quality)?;
            if fits(&out) {
                return Ok(out);
            }
            best = Some(out);
            high -= 1;
        }
        for _ in 0..Self::BISECTIONS {
            if low > high {
                break;
            }
            let middle = low.midpoint(high);
            let out = encode(middle)?;
            if fits(&out) {
                low = middle + 1;
                best = Some(out);
            } else {
                high = middle - 1;
                // One that fits is smaller than this one.
                if best.as_ref().is_none_or(|best| out.len() < best.len()) {
                    best = Some(out);
                }
            }
        }
        best.ok_or(codecs::Error::EncodeFailed)
    }
}
