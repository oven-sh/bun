//! Classes whose code takes the global object.

use bun_jsc::bindgen::clone::{Input, default_global};
use bun_jsc::bindgen::{JsHeap, JsLocal};
use bun_ptr::RefPtr;

use super::{Failure, Result};
use crate::generated_bindgen::block_list::js_BlockList;
use crate::node::histogram;
use crate::node::net::block_list::BlockList;

pub(super) fn read_blob<'a>(heap: &JsHeap<'a>, input: &mut Input<'_>) -> Result<JsLocal<'a>> {
    // SAFETY: it allocates, and may look at a file.
    let global = unsafe { default_global(heap) };
    match crate::webcore::blob::on_structured_clone_deserialize(global, input) {
        Ok(blob) => Ok(JsLocal::new(heap, blob)),
        Err(error) if error.name() == "OutOfMemory" => Err(Failure::OutOfMemory),
        Err(_) => Err(Failure::Invalid),
    }
}

pub(super) fn wrap_block_list<'a>(heap: &JsHeap<'a>, list: &RefPtr<BlockList>) -> JsLocal<'a> {
    // SAFETY: it only allocates.
    let global = unsafe { default_global(heap) };
    JsLocal::new(heap, js_BlockList::to_js(list.clone(), global))
}

pub(super) fn wrap_histogram<'a>(heap: &JsHeap<'a>, shared: &histogram::Shared) -> JsLocal<'a> {
    // SAFETY: it only allocates.
    let global = unsafe { default_global(heap) };
    JsLocal::new(heap, shared.to_js(global))
}
