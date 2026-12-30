use bun_collections::smallvec::SmallVec;
use bun_core::SharedString;
use bun_removable_features::removable_body_behind_value;
use bun_webcrypto::Secret;

use super::deserializer::{self, Envelope};
use super::format::{Writer, tag};
use super::serializer::{self, Dialect, Request};
use super::table::Addresses;
use super::value::{Class, Kind};
use super::{Failure, LONG_STRING, Purpose, Result};
use crate::bindgen::{JsHeap, JsLocal, JsScope};
use crate::js_array_buffer::ArrayBufferContents;
use crate::web_assembly::{SharedWasmMemory, WasmModule};
use crate::webcore::MessagePortRef;
use crate::webcore_types::serializable;
use crate::{JSArrayBuffer, JSObject, MarkedList};

/// A value on its way to another realm of this process.
pub(crate) struct Message {
    attachments: Attachments,
    bytes: Bytes,
}

#[cfg(not(any(debug_assertions, bun_hardened_malloc)))]
const _: () = assert!(size_of::<Message>() == 128);

pub(crate) type TransferList<'l, 'a> = Option<MarkedList<'l, JsLocal<'a, JSObject>>>;
/// What has become of a port, by its index among those in the transfer list.
pub(crate) type Ports<'p, 'a> = Option<&'p dyn Fn(usize) -> Option<JsLocal<'a>>>;

pub(super) type Attachments = SmallVec<[Attachment; 1]>;

/// A script chooses them, and a queued message lies among Rust's objects (`global_allocator/sorted.rs`).
#[cfg(bun_hardened_malloc)]
type FewBytes = Box<[u8; Bytes::FEW]>;
#[cfg(not(bun_hardened_malloc))]
type FewBytes = [u8; Bytes::FEW];

enum Bytes {
    /// What follows the value means nothing.
    Few(FewBytes),
    Many(Vec<u8>),
    /// However few they are: each move of a `Few` leaves a copy behind.
    Secret(Secret),
}

impl Bytes {
    const FEW: usize = 95;
    /// With that much after it, the last value is read as quickly as any.
    const PADDING: usize = 8;

    #[inline]
    fn take_from(&mut self, writer: &mut Writer) {
        if let (Self::Few(few), Some(written)) = (&mut *self, writer.padded(Self::PADDING))
            && !writer.holds_secret
        {
            let few: &mut [u8; Self::FEW] = few;
            *few = *written;
        } else {
            writer.u64(0);
            let bytes = writer.take();
            *self = match writer.holds_secret {
                true => Self::Secret(bytes.into()),
                false => Self::Many(bytes),
            };
        }
    }

    #[inline]
    fn as_slice(&self) -> &[u8] {
        match self {
            Self::Few(few) => few.as_slice(),
            Self::Many(many) => many,
            Self::Secret(secret) => secret,
        }
    }
}

pub(super) enum Attachment {
    /// Transferred, shared or copied.
    Buffer(ArrayBufferContents),
    String(SharedString),
    Module(WasmModule),
    Memory(Option<SharedWasmMemory>),
    Native(Box<dyn serializable::Shared>),
    Nothing,
}

impl Attachment {
    #[inline]
    pub(super) fn string(&self) -> Option<&SharedString> {
        match self {
            Self::String(string) => Some(string),
            _ => None,
        }
    }

    fn memory_cost(&self) -> usize {
        match self {
            Self::Buffer(contents) => contents.byte_length(),
            Self::String(string) => string.byte_length(),
            Self::Memory(memory) => memory.as_ref().map_or(0, SharedWasmMemory::byte_length),
            Self::Module(_) | Self::Native(_) | Self::Nothing => 0,
        }
    }
}

/// The attachments, as a reader has them.
pub(super) enum Attached<'m> {
    Shared(&'m [Attachment]),
    /// Nobody will read the message again.
    Owned(&'m mut [Attachment]),
}

impl Attached<'_> {
    #[inline]
    pub(super) fn all(&self) -> &[Attachment] {
        match self {
            Self::Shared(all) => all,
            Self::Owned(all) => all,
        }
    }

    #[inline]
    fn take(&mut self, index: usize) -> Option<Attachment> {
        match self {
            Self::Owned(all) => Some(core::mem::replace(all.get_mut(index)?, Attachment::Nothing)),
            Self::Shared(all) => match all.get(index)? {
                Attachment::Buffer(it) => it.try_clone().map(Attachment::Buffer),
                Attachment::String(it) => Some(Attachment::String(it.clone())),
                _ => None,
            },
        }
    }

    pub(super) fn take_contents(&mut self, index: usize) -> Result<ArrayBufferContents> {
        match self.take(index) {
            Some(Attachment::Buffer(contents)) => Ok(contents),
            _ => Err(Failure::Invalid),
        }
    }

    #[inline]
    pub(super) fn take_string(&mut self, index: usize) -> Result<SharedString> {
        match self.take(index) {
            Some(Attachment::String(string)) => Ok(string),
            _ => Err(Failure::Invalid),
        }
    }
}

/// The number of a buffer is its index in the attachments, that of a port its index in [`Ports`].
#[derive(Default)]
pub(super) struct Transferred {
    pub(super) buffers: Addresses,
    pub(super) ports: Addresses,
}

pub(crate) fn each_in<'a>(
    list: TransferList<'_, 'a>,
) -> impl Iterator<Item = JsLocal<'a, JSObject>> {
    (0..).map_while(move |index| list?.get(index))
}

fn buffers_in<'a>(list: TransferList<'_, 'a>) -> impl Iterator<Item = JsLocal<'a, JSArrayBuffer>> {
    each_in(list).filter_map(JsLocal::downcast)
}

impl Transferred {
    fn collect<'a>(heap: &JsHeap<'a>, list: TransferList<'_, 'a>) -> Result<Self> {
        let mut this = Self::default();
        for object in each_in(list) {
            if object.is_marked_as_untransferable(heap) {
                return Err(Failure::Untransferable);
            }
            if let Kind::Buffer(buffer) = Kind::of(object) {
                if this.buffers.find_or_push(object.address()).is_some() {
                    return Err(Failure::BufferListedTwice);
                }
                if buffer.is_detached() || buffer.is_shared() {
                    return Err(Failure::DataClone);
                }
                if buffer.is_wasm_memory() {
                    return Err(Failure::BufferOfWasmMemory);
                }
            } else if let Class::Port(port) = Class::of(object) {
                if this.ports.find_or_push(object.address()).is_some() {
                    return Err(Failure::PortListedTwice);
                }
                if port.payload_guard().is_gone() {
                    return Err(Failure::PortIsGone);
                }
            } else {
                return Err(Failure::DataClone);
            }
        }
        Ok(this)
    }
}

/// Getters can have changed what `Transferred::collect` accepted. Nothing has been detached yet.
fn check_again<'a>(heap: &JsHeap<'a>, list: TransferList<'_, 'a>) -> Result<()> {
    if each_in(list).any(|it| it.is_marked_as_untransferable(heap)) {
        return Err(Failure::Untransferable);
    }
    if buffers_in(list).any(|it| it.is_detached()) {
        return Err(Failure::BufferDetachedMeanwhile);
    }
    let mut ports = each_in(list).filter_map(JsLocal::as_wrapper::<MessagePortRef>);
    if ports.any(|it| it.payload_guard().is_gone()) {
        return Err(Failure::PortIsGone);
    }
    Ok(())
}

fn detach_buffers<'a>(
    cx: &mut JsScope<'a>,
    list: TransferList<'_, 'a>,
    attachments: &mut [Attachment],
) -> Result<()> {
    for (buffer, place) in buffers_in(list).zip(attachments) {
        let contents = buffer.try_transfer_contents(cx);
        // By another thread.
        if contents.is_none() && buffer.is_detached() {
            return Err(Failure::BufferDetachedMeanwhile);
        }
        *place = Attachment::Buffer(contents.ok_or(Failure::Unspecified)?);
    }
    Ok(())
}

/// False if it takes the serializer.
#[inline]
fn write_quickly<'a>(
    heap: &JsHeap<'a>,
    value: JsLocal<'a>,
    few: &mut [u8; Bytes::FEW],
    attachments: &mut Attachments,
) -> Result<bool> {
    let value = Kind::of(value);
    if let Kind::FinalObject(object) = value {
        let unpadded: &mut [u8; Bytes::FEW - Bytes::PADDING] = few.first_chunk_mut().unwrap();
        return Ok(serializer::write_flat_object(heap, object, unpadded));
    }
    if let Kind::Array(array) = value {
        return Ok(serializer::write_short_array(heap, array, few));
    }
    if let Kind::String(string) = value {
        let characters = string.resolve(heap)?;
        if characters.byte_length() >= LONG_STRING {
            let shared = heap
                .try_share_string(&characters)
                .ok_or(Failure::OutOfMemory)?;
            attachments.push(Attachment::String(shared));
            few[0] = tag::ATTACHED_TEXT;
            return Ok(true);
        }
    }
    Ok(serializer::write_simple_value(heap, value, few).is_some())
}

#[inline]
fn read<'a>(
    heap: &JsHeap<'a>,
    bytes: &Bytes,
    attached: Attached<'_>,
    ports: Ports<'_, 'a>,
) -> Result<JsLocal<'a>> {
    removable_body_behind_value!(StructuredClone, {
        deserializer::read_message(heap, bytes.as_slice(), Envelope { attached, ports })
    })
}

impl Message {
    #[inline]
    pub(crate) fn empty() -> Self {
        #[cfg(not(bun_hardened_malloc))]
        let bytes = Bytes::Few([0; Bytes::FEW]);
        #[cfg(bun_hardened_malloc)]
        let bytes = bun_core::vec::try_zeroed::<u8>(Bytes::FEW)
            .ok()
            .and_then(|few| few.try_into().ok())
            .map_or(Bytes::Many(Vec::new()), Bytes::Few);
        Self {
            attachments: Attachments::new(),
            bytes,
        }
    }

    /// Into one that is [`empty`](Self::empty).
    #[inline]
    pub(crate) fn write<'a>(
        &mut self,
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        purpose: Purpose,
        transfer_list: TransferList<'_, 'a>,
    ) -> Result<()> {
        let (attachments, bytes) = (&mut self.attachments, &mut self.bytes);
        // `empty` found no memory.
        if cfg!(bun_hardened_malloc) && bytes.as_slice().is_empty() {
            return Err(Failure::OutOfMemory);
        }
        if purpose.leaves_memory() || transfer_list.is_some() {
            return self.serialize_and_transfer(cx, value, purpose, transfer_list);
        }
        if let Bytes::Few(few) = bytes
            && !write_quickly(&cx.heap, value, few, attachments)?
        {
            let request = Request {
                purpose,
                dialect: Dialect::Message,
                has_version: false,
                transferred: None,
                attachments,
            };
            serializer::serialize(cx, value, request, &mut |writer| bytes.take_from(writer))?;
        }
        Ok(cx.heap.check_termination()?)
    }

    #[inline(never)]
    fn serialize_and_transfer<'a>(
        &mut self,
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        purpose: Purpose,
        transfer_list: TransferList<'_, 'a>,
    ) -> Result<()> {
        let transferred = Transferred::collect(&cx.heap, transfer_list)?;
        let (attachments, bytes) = (&mut self.attachments, &mut self.bytes);
        attachments.extend((0..transferred.buffers.len()).map(|_| Attachment::Nothing));
        let request = Request {
            purpose,
            dialect: match purpose.leaves_memory() {
                true => Dialect::Wire,
                false => Dialect::Message,
            },
            has_version: false,
            transferred: Some(&transferred),
            attachments,
        };
        serializer::serialize(cx, value, request, &mut |writer| bytes.take_from(writer))?;
        cx.heap.check_termination()?;
        check_again(&cx.heap, transfer_list)?;
        detach_buffers(cx, transfer_list, attachments)
    }

    /// Any number of times, if nothing was transferred.
    pub(crate) fn read<'a>(&self, heap: &JsHeap<'a>) -> Result<JsLocal<'a>> {
        read(heap, &self.bytes, Attached::Shared(&self.attachments), None)
    }

    /// For the last time. The new objects take over its memory.
    #[inline]
    pub(crate) fn consume<'a>(
        &mut self,
        heap: &JsHeap<'a>,
        ports: Ports<'_, 'a>,
    ) -> Result<JsLocal<'a>> {
        read(
            heap,
            &self.bytes,
            Attached::Owned(&mut self.attachments),
            ports,
        )
    }

    pub(crate) fn bytes(&self) -> &[u8] {
        self.bytes.as_slice()
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let attached: usize = self.attachments.iter().map(Attachment::memory_cost).sum();
        self.bytes().len() + attached
    }
}
