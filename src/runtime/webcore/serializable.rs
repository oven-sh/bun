//! What `bun_jsc::webcore_types::serializable` declares.

use bun_alloc::AllocError;
use bun_core::RacyBytes;
use bun_jsc::JSValue;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload as _};
use bun_jsc::webcore_types::serializable::{Class, Shared};
use bun_ptr::RefPtr;

use crate::generated_bindgen::blob::js_Blob;
use crate::generated_bindgen::block_list::js_BlockList;
use crate::generated_bindgen::histogram::js_Histogram;
use crate::node::histogram;
use crate::node::net::block_list::BlockList;
use crate::socket::SocketAddress;
use crate::socket::socket_address::sockaddr;
use crate::webcore::blob::{self, BlobExt as _};

struct SharedBlockList(RefPtr<BlockList>);

impl Shared for SharedBlockList {
    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        // SAFETY: it only allocates.
        let global = unsafe { heap.global() };
        JsLocal::new(heap, js_BlockList::to_js(self.0.clone(), global))
    }
}

struct SharedSocketAddress(sockaddr);

impl Shared for SharedSocketAddress {
    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        let address = SocketAddress::from_sockaddr(self.0).into_js(heap);
        JsLocal::new(heap, address.to_js())
    }
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_serializable_class(value: JSValue) -> Option<Class> {
    (js_Blob::from_js(&value).map(|_| Class::Blob))
        .or_else(|| js_BlockList::from_js(&value).map(|_| Class::BlockList))
        .or_else(|| js_Histogram::from_js(&value).map(|_| Class::Histogram))
        .or_else(|| value.is::<SocketAddress>().then_some(Class::SocketAddress))
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_share_with_clones(value: JSValue) -> Option<Box<dyn Shared>> {
    if let Some(list) = js_BlockList::ref_from_js(value) {
        return Some(Box::new(SharedBlockList(list)));
    }
    if let Some(address) = value.as_class_ref::<SocketAddress>() {
        return Some(Box::new(SharedSocketAddress(address._addr)));
    }
    let histogram = js_Histogram::from_js(&value)?;
    Some(Box::new(histogram::Shared::new(&histogram, value)))
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_write_blob(value: JSValue, mut to: &mut dyn bun_io::Write) -> bool {
    let Some(blob) = js_Blob::from_js(&value) else {
        return false;
    };
    // The writer knows if it has failed.
    _ = blob.on_structured_clone_serialize(&mut to);
    true
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_read_blob(
    heap: &JsHeap<'_>,
    from: &mut RacyBytes<'_>,
) -> Result<Option<JSValue>, AllocError> {
    // SAFETY: it allocates, and may look at a file.
    match blob::on_structured_clone_deserialize(unsafe { heap.global() }, from) {
        Err(error) if error.name() == "OutOfMemory" => Err(AllocError),
        result => Ok(result.ok()),
    }
}
