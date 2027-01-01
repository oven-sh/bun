//! State and stats in one `ArrayBuffer`, like Node's `AliasedStruct` (node/src/aliased_struct.h).

use core::cell::Cell;
use core::mem::offset_of;
use core::ops::Deref;

use bun_core::{ExternalShared, Pod};
use bun_jsc::{JSCArrayBuffer, JSGlobalObject, JSValue, JsResult};

#[repr(transparent)]
pub(super) struct QuicStat(Cell<u64>);

impl QuicStat {
    pub(super) fn add(&self, delta: u64) {
        self.update(|current| current.wrapping_add(delta));
    }
}

impl Deref for QuicStat {
    type Target = Cell<u64>;
    fn deref(&self) -> &Cell<u64> {
        &self.0
    }
}

#[repr(C)]
pub(super) struct StateAndStats<S, const N: usize> {
    pub(super) state: Cell<S>,
    pub(super) stats: [QuicStat; N],
}

impl<S: Pod, const N: usize> StateAndStats<S, N> {
    pub(super) fn with_state<R>(&self, f: impl FnOnce(&mut S) -> R) -> R {
        let mut state = self.state.get();
        let result = f(&mut state);
        self.state.set(state);
        result
    }
}

/// The `state` and `stats` of a handle: an `ArrayBuffer` that the JS layer reads and writes in place.
pub(super) struct StateAndStatsBuffer<S, const N: usize> {
    contents: *const StateAndStats<S, N>,
    buffer: ExternalShared<JSCArrayBuffer>,
}

impl<S: Pod, const N: usize> StateAndStatsBuffer<S, N> {
    pub(super) fn new(global: &JSGlobalObject) -> JsResult<Self> {
        const { assert!(size_of::<S>().is_multiple_of(8) && align_of::<S>() <= 8) };
        let buffer = JSCArrayBuffer::create_undetachable(global, size_of::<StateAndStats<S, N>>())?;
        Ok(Self {
            contents: buffer.as_array_buffer().ptr.cast_const().cast(),
            buffer,
        })
    }

    pub(super) fn expose_on(&self, global: &JSGlobalObject, handle: JSValue) {
        let buffer = self.buffer.to_js(global);
        handle.put(global, b"state", buffer);
        handle.put(global, b"stats", buffer);
        handle.put(global, b"stateByteOffset", JSValue::js_number(0.0));
        let stats_offset = JSValue::js_number(offset_of!(StateAndStats<S, N>, stats) as f64);
        handle.put(global, b"statsByteOffset", stats_offset);
    }
}

impl<S, const N: usize> Deref for StateAndStatsBuffer<S, N> {
    type Target = StateAndStats<S, N>;
    fn deref(&self) -> &Self::Target {
        // SAFETY: `buffer` is undetachable and `self` owns a ref, so its `malloc`-aligned bytes are live. `new`
        // requires that every byte is in a `Cell` of plain data. Unchecked invariant: no other thread accesses them.
        unsafe { &*self.contents }
    }
}
