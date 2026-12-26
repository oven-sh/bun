//! What `bun_jsc::webcore_types::serializable` declares.

use bun_alloc::AllocError;
use bun_core::RacyBytes;
use bun_jsc::JSValue;
use bun_jsc::bindgen::{JsHeap, JsLocal, JsPayload as _};
use bun_jsc::webcore_types::serializable::{Class, Shared};
use bun_jsc::webcore_types::{Blob, BlobContentType, BlobInterface, Store};
use bun_ptr::RefPtr;

use crate::generated_bindgen::blob::js_Blob;
use crate::generated_bindgen::block_list::js_BlockList;
use crate::generated_bindgen::histogram::js_Histogram;
use crate::node::histogram;
use crate::node::net::block_list::BlockList;
use crate::socket::socket_address::{SocketAddress, sockaddr};
use crate::webcore::blob::{self, BlobExt as _};

/// What `on_structured_clone_serialize` writes, with the bytes left where they are.
struct SharedBlob {
    store: RefPtr<Store>,
    content_type: Box<[u8]>,
    content_type_was_set: bool,
    last_modified: f64,
    /// `None` unless it is a `File`.
    file_name: Option<Box<[u8]>>,
}

impl SharedBlob {
    /// Fewer bytes are as fast to copy.
    const MIN_SIZE: usize = 4096;

    fn new(blob: &Blob) -> Option<Self> {
        let (store, size) = (blob.store.get().as_ref()?, blob.shared_view().len());
        // The clone of a slice must not keep the rest of the bytes alive.
        if size < Self::MIN_SIZE || size != store.shared_view().len() {
            return None;
        }
        Some(Self {
            store: Store::share_bytes(store)?,
            content_type: blob.content_type.get().given().into(),
            content_type_was_set: blob.content_type_was_set.get(),
            last_modified: blob.last_modified.get(),
            file_name: (blob.interface.get() == BlobInterface::File).then(|| {
                (blob.get_name_string()).map_or_else(Box::default, |it| it.to_utf8().slice().into())
            }),
        })
    }
}

impl Shared for SharedBlob {
    fn to_js<'a>(&self, heap: &JsHeap<'a>) -> JsLocal<'a> {
        // A store caches what a read found out, and a broadcast has many readers.
        let store = Store::share_bytes(&self.store).expect("shared once already");
        let blob = Blob::init_with_store(store);
        blob.last_modified.set(self.last_modified);
        if !self.content_type.is_empty() {
            (blob.content_type).set(BlobContentType::from_clone(&self.content_type));
            blob.content_type_was_set.set(self.content_type_was_set);
        }
        // SAFETY: it only allocates.
        let global = unsafe { heap.global() };
        let Some(name) = &self.file_name else {
            return JsLocal::new(heap, blob::BlobExt::into_js(blob, global));
        };
        blob.interface.set(BlobInterface::File);
        blob.name.set(bun_core::String::clone_utf8(name));
        JsLocal::new(heap, blob.into_file_js(global))
    }

    fn memory_cost(&self) -> usize {
        self.store.shared_view().len()
    }
}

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
        address.as_value().as_value()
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
    if let Some(blob) = js_Blob::from_js(&value) {
        return Some(Box::new(SharedBlob::new(&blob)?));
    }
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
