//! The pipeline of `Bun.Image` without the engine, for `static_tier/natives/StaticUtilities.cpp`.

use core::ffi::c_void;

use bun_core::strings;

use super::{
    Fit, Input, Kind, Pipeline, PipelineTask, Resize, TaskResult, codecs, error_code,
    error_message, format_name,
};

/// Each setting is `name=value`. `runtime/system/images.js` has checked their types.
fn apply(task: &mut PipelineTask, name: &[u8], value: &[u8]) -> Option<()> {
    let number = || core::str::from_utf8(value).ok()?.parse::<f64>().ok();
    let between = |least: f64, most: f64| Some(number()?.max(least).min(most));
    let (it, is_on) = (&mut task.pipeline, value == b"true");
    match name {
        b"maxPixels" => task.max_pixels = between(0.0, 1e15)? as u64,
        b"autoOrient" => task.auto_orient = is_on,
        b"rotate" => it.rotate = between(0.0, 3.0)? as u16 * 90,
        b"flip" => it.flip = true,
        b"flop" => it.flop = true,
        b"width" => it.resize.insert(Resize::default()).w = between(1.0, 262_143.0)? as u32,
        b"height" => it.resize.as_mut()?.h = between(0.0, 262_143.0)? as u32,
        b"filter" => it.resize.as_mut()?.filter = *codecs::FILTER_MAP.get(value)?,
        b"fit" if value == b"inside" => it.resize.as_mut()?.fit = Fit::Inside,
        b"fit" if value == b"fill" => {}
        b"withoutEnlargement" => it.resize.as_mut()?.without_enlargement = is_on,
        b"brightness" => it.modulate.get_or_insert_default().brightness = between(0.0, 1e4)? as f32,
        b"saturation" => it.modulate.get_or_insert_default().saturation = between(0.0, 1e4)? as f32,
        b"format" => {
            let output = it.output.get_or_insert_default();
            (output.format, output.max_bytes) = (codecs::Format::from_extension(value)?, None);
        }
        b"quality" => it.output.as_mut()?.quality = between(1.0, 100.0)? as u8,
        b"compressionLevel" => it.output.as_mut()?.compression_level = between(0.0, 9.0)? as i8,
        b"colors" => it.output.as_mut()?.colors = between(2.0, 256.0)? as u16,
        b"maxBytes" => it.output.as_mut()?.max_bytes = Some(between(0.0, 1e15)? as u64),
        b"lossless" => it.output.as_mut()?.lossless = is_on,
        b"palette" => it.output.as_mut()?.palette = is_on,
        b"dither" => it.output.as_mut()?.dither = is_on,
        b"progressive" => it.output.as_mut()?.progressive = is_on,
        b"encode" => task.kind = Kind::Encode(it.output),
        _ => return None,
    }
    Some(())
}

/// Gives `finish` the size, the format and the bytes, or no size, a code and a message. It is not called after a bad setting.
///
/// # Safety
/// Both inputs are readable for their lengths.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StaticTier__image(
    input: *const u8,
    input_len: usize,
    settings: *const u8,
    settings_len: usize,
    result: *mut c_void,
    finish: extern "C" fn(*mut c_void, u32, u32, *const u8, usize, *const u8, usize),
) {
    bun_removable_features::removable_definition!(Image, Bun__StaticTier__image);
    // SAFETY: the caller's contract.
    let [input, settings] = [(input, input_len), (settings, settings_len)]
        .map(|(data, len)| unsafe { bun_core::ffi::slice(data, len) });
    let mut task = PipelineTask {
        pipeline: Pipeline::default(),
        input: Input::Borrowed(bun_ptr::RawSlice::new(input)),
        kind: Kind::Metadata,
        max_pixels: codecs::DEFAULT_MAX_PIXELS,
        auto_orient: true,
        result: TaskResult::Err(codecs::Error::DecodeFailed),
    };
    for setting in strings::split(settings, b" ").filter(|it| !it.is_empty()) {
        let pair = strings::split_once_char(setting, b'=');
        if pair.and_then(|it| apply(&mut task, it.0, it.1)).is_none() {
            return;
        }
    }
    task.run();
    let (w, h, name, bytes): (_, _, &[u8], &[u8]) = match &task.result {
        TaskResult::Encoded { out, format, w, h } => (*w, *h, format.mime().as_bytes(), out),
        TaskResult::Meta { w, h, format } => (*w, *h, format_name(*format).as_bytes(), b""),
        TaskResult::Err(e) => (
            0,
            0,
            error_code(*e).as_bytes(),
            error_message(*e).as_bytes(),
        ),
        TaskResult::IoErr(_) => return,
    };
    finish(
        result,
        w,
        h,
        name.as_ptr(),
        name.len(),
        bytes.as_ptr(),
        bytes.len(),
    );
}
