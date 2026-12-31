//! node:fs, `Bun.file()` and `Bun.write()`. A call without a path has no span: a stream or a logger makes one on its
//! descriptor for each chunk, and they would take the room in the queue.

use bun_jsc::JSGlobalObject;
use bun_telemetry::{Instrument, Record};

use crate::native::NativeSpan;
use crate::promise::PromiseSpan;

fn describe(record: &mut Record, name: [&str; 3], path: &[u8]) {
    record.set_name(name.concat().as_bytes());
    record.attr_opt("file.path", path);
}

#[inline(always)]
fn if_enabled<'a>(path: impl FnOnce() -> Option<&'a [u8]>) -> Option<&'a [u8]> {
    bun_telemetry::enabled(Instrument::Fs).then(path).flatten()
}

/// `suffix` is `"Sync"` or empty.
#[inline(always)]
pub fn begin<'a>(
    global: &JSGlobalObject,
    operation: &str,
    suffix: &str,
    path: impl FnOnce() -> Option<&'a [u8]>,
) -> NativeSpan {
    if_enabled(path).map_or(NativeSpan::NONE, |path| {
        NativeSpan::start(global, Instrument::Fs, |r| {
            describe(r, ["fs.", operation, suffix], path);
        })
    })
}

#[inline(always)]
pub fn begin_promise<'a>(
    global: &JSGlobalObject,
    operation: &str,
    path: impl FnOnce() -> Option<&'a [u8]>,
) -> PromiseSpan {
    if_enabled(path).map_or_else(PromiseSpan::default, |path| {
        PromiseSpan::start(global, Instrument::Fs, |r| {
            describe(r, ["fs.", operation, ""], path);
        })
    })
}
