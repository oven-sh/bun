use bun_collections::smallvec::SmallVec;
use bun_core::SharedString;
use bun_removable_features::removable_body_behind_value;
use bun_webcrypto::Secret;

use super::deserializer::{self, Envelope, Receiver};
use super::format::{Writer, tag};
use super::serializer::{self, Dialect, Request};
use super::table::Addresses;
use super::transferable::{self, Transferable, is_js_transferable, port_of};
use super::value::Kind;
use super::{Failure, LONG_STRING, Purpose, Result};
use crate::bindgen::{JsHeap, JsLocal, JsScope, OrdinaryElements};
use crate::js_array_buffer::ArrayBufferContents;
use crate::web_assembly::{SharedWasmMemory, WasmModule};
use crate::webcore_types::serializable;
use crate::{DOMExceptionCode, JSArrayBuffer, JSObject, MarkedList};

/// A value on its way to another realm of this process.
pub(crate) struct Message {
    attachments: Attachments,
    bytes: Bytes,
}

#[cfg(not(any(debug_assertions, bun_hardened_malloc)))]
const _: () = assert!(size_of::<Message>() == 128);

pub(crate) type TransferList<'l, 'a> = Option<MarkedList<'l, JsLocal<'a, JSObject>>>;
/// What has become of a port, by its index among those in the transfer list.
pub(crate) type Ports<'p, 'a> = Option<&'p dyn Fn(&JsHeap<'a>, usize) -> Option<JsLocal<'a>>>;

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
    /// All of a message, in its last attachment.
    Transferables(Box<[Transferable]>),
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
            Self::Native(shared) => shared.memory_cost(),
            Self::Module(_) | Self::Transferables(_) | Self::Nothing => 0,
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
pub(super) struct Transferred<'l, 'a> {
    pub(super) list: TransferList<'l, 'a>,
    /// Of the objects at the start of `list`. The others are nested in these.
    pub(super) given_count: usize,
    pub(super) buffers: Addresses,
    pub(super) ports: Addresses,
    /// What script transfers.
    pub(super) transferables: Addresses,
}

pub(crate) fn each_in<'a>(
    list: TransferList<'_, 'a>,
) -> impl Iterator<Item = JsLocal<'a, JSObject>> {
    (0..).map_while(move |index| list?.get(index))
}

fn buffers_in<'a>(list: TransferList<'_, 'a>) -> impl Iterator<Item = JsLocal<'a, JSArrayBuffer>> {
    each_in(list).filter_map(JsLocal::downcast)
}

impl<'l, 'a> Transferred<'l, 'a> {
    /// What has to be transferred with an object is added to `list`.
    fn collect(cx: &mut JsScope<'a>, list: TransferList<'l, 'a>, purpose: Purpose) -> Result<Self> {
        let mut this = Self {
            list,
            given_count: list.map_or(0, MarkedList::len),
            ..Self::default()
        };
        for object in each_in(list) {
            let heap = &cx.heap;
            if object.is_marked_as_untransferable(heap) {
                return Err(Failure::Untransferable);
            }
            if let Kind::Buffer(buffer) = Kind::of(object) {
                if this.buffers.find_or_push(object.address()).is_some() {
                    return Err(Failure::BufferListedTwice);
                }
                if buffer.is_shared() {
                    return Err(Failure::InvalidTransferable);
                }
                if buffer.is_detached() {
                    return Err(Failure::Untransferable);
                }
                if buffer.is_wasm_memory() {
                    return Err(Failure::BufferOfWasmMemory);
                }
            } else if let Some(port) = port_of(heap, object) {
                if this.ports.find_or_push(port.as_value().address()).is_some() {
                    return Err(Failure::PortListedTwice);
                }
                if port.payload_guard().is_gone() {
                    return Err(Failure::PortIsGone);
                }
            } else if !purpose.has_transferables() || !is_js_transferable(heap, object) {
                return Err(Failure::InvalidTransferable);
            } else if this.transferables.find_or_push(object.address()).is_some() {
                return Err(duplicate_transferable_error(cx, object));
            }
        }
        if let Some(list) = list.filter(|_| this.transferables.len() != 0) {
            this.add_nested(cx, list)?;
        }
        Ok(this)
    }

    #[cold]
    fn add_nested(
        &mut self,
        cx: &mut JsScope<'a>,
        list: MarkedList<'l, JsLocal<'a, JSObject>>,
    ) -> Result<()> {
        for object in each_in(Some(list)) {
            if self.transferables.find(object.address()).is_none() {
                continue;
            }
            let Some(nested) = transferable::nested_transferables(cx, object)? else {
                continue;
            };
            let element = |index| nested.upcast::<OrdinaryElements>().direct_element(index);
            for object in (0..nested.length()).filter_map(|it| element(it).downcast::<JSObject>()) {
                let known = match port_of(&cx.heap, object) {
                    Some(port) => self.ports.find_or_push(port.as_value().address()),
                    None if is_js_transferable(&cx.heap, object) => {
                        self.transferables.find_or_push(object.address())
                    }
                    None => continue,
                };
                if known.is_some() {
                    return Err(Failure::DuplicateNestedTransferable);
                }
                list.push(object);
            }
        }
        Ok(())
    }
}

#[cold]
fn duplicate_transferable_error<'a>(
    cx: &mut JsScope<'a>,
    object: JsLocal<'a, JSObject>,
) -> Failure {
    let name = match object.to_js().get_class_name(cx.global()) {
        Ok(name) => name,
        Err(error) => return error.into(),
    };
    let message = format_args!("Transfer list contains duplicate {name}");
    let error = (cx.heap).dom_exception(DOMExceptionCode::DataCloneError, message);
    error.into_js_error(cx.global()).into()
}

/// Of the first `count`. Getters can have changed what `Transferred::collect` accepted. Nothing has been detached yet.
pub(super) fn check_again<'a>(
    heap: &JsHeap<'a>,
    list: TransferList<'_, 'a>,
    count: usize,
) -> Result<()> {
    let objects = || each_in(list).take(count);
    if objects().any(|it| it.is_marked_as_untransferable(heap)) {
        return Err(Failure::Untransferable);
    }
    if buffers_in(list).any(|it| it.is_detached()) {
        return Err(Failure::BufferDetachedMeanwhile);
    }
    let mut ports = objects().filter_map(|it| port_of(heap, it));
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
        return Ok(serializer::write_flat_object(heap, object, unpadded)
            && !transferable::is_marked(heap, object.upcast()));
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
    receiver: Receiver<'_, 'a>,
) -> Result<JsLocal<'a>> {
    removable_body_behind_value!(StructuredClone, {
        let envelope = Envelope {
            attached,
            ports,
            receiver,
        };
        deserializer::read_message(heap, bytes.as_slice(), envelope)
    })
}

#[cold]
fn read_with_transferables<'a>(
    cx: &mut JsScope<'a>,
    bytes: &Bytes,
    attached: Attached<'_>,
    ports: Ports<'_, 'a>,
    transferables: &[Transferable],
) -> Result<JsLocal<'a>> {
    removable_body_behind_value!(StructuredClone, {
        Transferable::receive(cx, transferables, |heap, received| {
            let receiver = Receiver::WithTransferables(received);
            read(heap, bytes, attached, ports, receiver)
        })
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
        let transferred = Transferred::collect(cx, transfer_list, purpose)?;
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
        check_again(&cx.heap, transfer_list, usize::MAX)?;
        detach_buffers(cx, transfer_list, attachments)
    }

    /// Any number of times, if nothing was transferred.
    pub(crate) fn read<'a>(&self, cx: &mut JsScope<'a>) -> Result<JsLocal<'a>> {
        let attached = Attached::Shared(&self.attachments);
        if let Some(Attachment::Transferables(all)) = self.attachments.last() {
            return read_with_transferables(cx, &self.bytes, attached, None, all);
        }
        read(&cx.heap, &self.bytes, attached, None, Receiver::Ordinary)
    }

    /// For the last time. The new objects take over its memory.
    #[inline]
    pub(crate) fn consume<'a>(
        &mut self,
        cx: &mut JsScope<'a>,
        ports: Ports<'_, 'a>,
    ) -> Result<JsLocal<'a>> {
        match &mut self.attachments[..] {
            [others @ .., Attachment::Transferables(all)] => {
                read_with_transferables(cx, &self.bytes, Attached::Owned(others), ports, all)
            }
            all => {
                let attached = Attached::Owned(all);
                read(&cx.heap, &self.bytes, attached, ports, Receiver::Ordinary)
            }
        }
    }

    /// As [`consume`](Self::consume), for a port that has been moved to the `vm` context of `heap`.
    #[cold]
    pub(crate) fn consume_in_vm_context<'a>(
        &mut self,
        heap: &JsHeap<'a>,
        ports: Ports<'_, 'a>,
    ) -> Result<JsLocal<'a>> {
        if let Some(Attachment::Transferables(_)) = self.attachments.last() {
            return Err(Failure::VmContextUnavailable);
        }
        let attached = Attached::Owned(&mut self.attachments);
        read(heap, &self.bytes, attached, ports, Receiver::VmContext)
    }

    pub(crate) fn bytes(&self) -> &[u8] {
        self.bytes.as_slice()
    }

    pub(crate) fn memory_cost(&self) -> usize {
        let attached: usize = self.attachments.iter().map(Attachment::memory_cost).sum();
        self.bytes().len() + attached
    }
}
