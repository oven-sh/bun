//! What `bun_jsc::webcore_types::serializable` declares.

use bun_alloc::AllocError;
use bun_boringssl_sys::OwnedX509;
use bun_core::RacyBytes;
use bun_crypto::key::KeyObjectData;
use bun_jsc::JSValue;
use bun_jsc::bindgen::{JsHeap, JsLocal};
use bun_jsc::webcore_types::serializable::{Class, Shared};
use bun_ptr::RefPtr;

use crate::generated_bindgen::blob::js_Blob;
use crate::generated_bindgen::block_list::js_BlockList;
use crate::generated_bindgen::histogram::js_Histogram;
use crate::generated_bindgen::key_object::js_KeyObject;
use crate::generated_bindgen::x509_certificate::js_X509Certificate;
use crate::node::crypto::key_object::KeyObject;
use crate::node::crypto::x509_certificate::X509Certificate;
use crate::node::histogram;
use crate::node::net::block_list::BlockList;
use crate::webcore::blob::{self, BlobExt as _};

struct SharedBlockList(RefPtr<BlockList>);

impl Shared for SharedBlockList {
    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        // SAFETY: it only allocates.
        let global = unsafe { heap.global() };
        JsLocal::new(heap, js_BlockList::to_js(self.0.clone(), global))
    }
}

struct SharedKeyObject(KeyObjectData);

impl Shared for SharedKeyObject {
    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        KeyObject::create(heap, self.0.clone())
            .as_value()
            .as_value()
    }

    fn memory_cost(&self) -> usize {
        self.0.estimated_size()
    }
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_serializable_class(value: JSValue) -> Option<Class> {
    (js_Blob::from_js(&value).map(|_| Class::Blob))
        .or_else(|| js_BlockList::from_js(&value).map(|_| Class::BlockList))
        .or_else(|| js_Histogram::from_js(&value).map(|_| Class::Histogram))
        .or_else(|| js_KeyObject::from_js(&value).map(|_| Class::KeyObject))
        .or_else(|| js_X509Certificate::from_js(&value).map(|_| Class::X509Certificate))
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_share_with_clones(value: JSValue) -> Option<Box<dyn Shared>> {
    if let Some(list) = js_BlockList::ref_from_js(value) {
        return Some(Box::new(SharedBlockList(list)));
    }
    if let Some(object) = js_KeyObject::from_js(&value) {
        return Some(Box::new(SharedKeyObject(object.data().clone())));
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

#[bun_core::define_linked(bun_jsc)]
fn __bun_key_object_data_from_js(value: JSValue) -> Option<KeyObjectData> {
    Some(js_KeyObject::from_js(&value)?.data().clone())
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_create_key_object(heap: &JsHeap<'_>, data: KeyObjectData) -> JSValue {
    KeyObject::create(heap, data).to_js()
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_x509_from_js(value: JSValue) -> Option<OwnedX509> {
    Some(OwnedX509::retain(
        js_X509Certificate::from_js(&value)?.x509(),
    ))
}

#[bun_core::define_linked(bun_jsc)]
fn __bun_create_x509_certificate(heap: &JsHeap<'_>, cert: OwnedX509) -> JSValue {
    X509Certificate::create(heap, cert).to_js()
}
