#![forbid(unsafe_code)]

use bun_collections::smallvec::SmallVec;
use bun_jsc::bindgen::clone::{
    self as engine, Class, Contents, Kind, Module, Ports, SharedMemory, SharedString, TransferList,
};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope};
use bun_ptr::{RefPtr, ThreadSafeRefCount};

use super::deserializer::{self, Envelope};
use super::format::{Writer, tag};
use super::serializer::{self, Dialect, Request};
use super::table::Addresses;
use super::{Failure, LONG_STRING, Purpose, Result};
use crate::node::histogram;
use crate::node::net::block_list::BlockList;

/// `WebCore::SerializedScriptValue`: a value on its way to another realm of this process.
#[derive(bun_ptr::ThreadSafeRefCounted)]
pub(crate) struct Message {
    ref_count: ThreadSafeRefCount<Message>,
    attachments: Attachments,
    bytes: Bytes,
}

#[cfg(not(debug_assertions))]
const _: () = assert!(size_of::<Message>() == 128);

/// C++ hands messages to other threads.
const _: fn(Message) -> Box<dyn Send + Sync> = |it| Box::new(it);

pub(super) type Attachments = SmallVec<[Attachment; 1]>;

enum Bytes {
    /// What follows the value means nothing.
    Few([u8; Bytes::FEW]),
    Many(Vec<u8>),
}

impl Bytes {
    const FEW: usize = 95;
    /// With that much after it, the last value is read as quickly as any.
    const PADDING: usize = 8;

    #[inline]
    fn take_from(&mut self, writer: &mut Writer) {
        if let (Self::Few(few), Some(written)) = (&mut *self, writer.padded(Self::PADDING)) {
            *few = *written;
        } else {
            writer.u64(0);
            *self = Self::Many(writer.take());
        }
    }

    #[inline]
    fn as_slice(&self) -> &[u8] {
        match self {
            Self::Few(few) => few,
            Self::Many(many) => many,
        }
    }
}

pub(super) enum Attachment {
    /// Transferred, shared or copied.
    Buffer(Contents),
    String(SharedString),
    Module(Module),
    Memory(Option<SharedMemory>),
    BlockList(RefPtr<BlockList>),
    Histogram(Box<histogram::Shared>),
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
            Self::Buffer(contents) => engine::contents_length(contents),
            Self::String(string) => string.byte_length(),
            Self::Memory(memory) => memory.as_deref().map_or(0, engine::wasm_memory_length),
            Self::Module(_) | Self::BlockList(_) | Self::Histogram(_) | Self::Nothing => 0,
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
                Attachment::Buffer(it) => engine::try_clone_contents(it).map(Attachment::Buffer),
                Attachment::String(it) => Some(Attachment::String(it.clone())),
                _ => None,
            },
        }
    }

    pub(super) fn take_contents(&mut self, index: usize) -> Result<Contents> {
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

/// The number of a buffer is its index in the attachments, that of a port its index in `Ports`.
#[derive(Default)]
pub(super) struct Transferred {
    pub(super) buffers: Addresses,
    pub(super) ports: Addresses,
}

fn each_in<'a>(
    heap: &JsHeap<'a>,
    list: &TransferList,
) -> impl Iterator<Item = JsLocal<'a, bun_jsc::JSObject>> {
    (0..).map_while(move |index| engine::transferable(heap, list, index).get())
}

impl Transferred {
    fn collect(heap: &JsHeap<'_>, list: &TransferList, ports: &mut Ports) -> Result<Self> {
        let mut this = Self::default();
        for object in each_in(heap, list) {
            if engine::is_marked_as_untransferable(heap, object) {
                return Err(Failure::Untransferable);
            }
            if let Kind::Buffer(buffer) = engine::kind(object) {
                if this.buffers.find_or_push(object.address()).is_some() {
                    return Err(Failure::BufferListedTwice);
                }
                let facts = engine::buffer_facts(buffer);
                if facts.is_detached || facts.is_shared {
                    return Err(Failure::DataClone);
                }
                if facts.is_wasm_memory {
                    return Err(Failure::BufferOfWasmMemory);
                }
            } else if let Class::Port(port) = engine::class(object) {
                if this.ports.find_or_push(object.address()).is_some() {
                    return Err(Failure::PortListedTwice);
                }
                if engine::is_port_gone(port) {
                    return Err(Failure::PortIsGone);
                }
                engine::add_port(ports, port);
            } else {
                return Err(Failure::DataClone);
            }
        }
        Ok(this)
    }
}

/// Getters can have changed what `Transferred::collect` accepted. Nothing has been detached yet.
fn check_again(heap: &JsHeap<'_>, list: &TransferList) -> Result<()> {
    if each_in(heap, list).any(|it| engine::is_marked_as_untransferable(heap, it)) {
        return Err(Failure::Untransferable);
    }
    let is_detached =
        |it| matches!(engine::kind(it), Kind::Buffer(it) if engine::buffer_facts(it).is_detached);
    if each_in(heap, list).any(is_detached) {
        return Err(Failure::BufferDetachedMeanwhile);
    }
    let is_gone = |it| matches!(engine::class(it), Class::Port(it) if engine::is_port_gone(it));
    if each_in(heap, list).any(is_gone) {
        return Err(Failure::PortIsGone);
    }
    Ok(())
}

fn detach_buffers(
    cx: &mut JsScope<'_>,
    list: &TransferList,
    attachments: &mut [Attachment],
) -> Result<()> {
    let mut places = attachments.iter_mut();
    let mut index = 0;
    while let Some(object) = engine::transferable(&cx.heap, list, index).get() {
        index += 1;
        if let Kind::Buffer(buffer) = engine::kind(object) {
            let contents = engine::try_transfer_contents(cx, buffer).ok_or(Failure::Unspecified)?;
            *places.next().unwrap() = Attachment::Buffer(contents);
        }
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
    let value = engine::kind(value);
    if let Kind::FinalObject(object) = value {
        let unpadded: &mut [u8; Bytes::FEW - Bytes::PADDING] = few.first_chunk_mut().unwrap();
        return Ok(serializer::write_flat_object(heap, object, unpadded));
    }
    if let Kind::Array(array) = value {
        return Ok(serializer::write_short_array(heap, array, few));
    }
    if let Kind::String(string) = value {
        let characters = engine::characters(heap, string)?;
        if characters.byte_length() >= LONG_STRING {
            let shared = SharedString::try_new(&characters).ok_or(Failure::OutOfMemory)?;
            attachments.push(Attachment::String(shared));
            few[0] = tag::ATTACHED_TEXT;
            return Ok(true);
        }
    }
    Ok(serializer::write_simple_value(heap, value, few).is_some())
}

impl Message {
    #[inline]
    pub(super) fn create<'a>(
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        purpose: Purpose,
        transfer_list: &TransferList,
        ports: &mut Ports,
    ) -> Result<RefPtr<Self>> {
        let mut message = Box::new(Self {
            ref_count: ThreadSafeRefCount::init(),
            attachments: Attachments::new(),
            bytes: Bytes::Few([0; Bytes::FEW]),
        });
        let (attachments, bytes) = (&mut message.attachments, &mut message.bytes);
        if purpose.leaves_memory() || each_in(&cx.heap, transfer_list).next().is_some() {
            message.serialize_and_transfer(cx, value, purpose, transfer_list, ports)?;
        } else if let Bytes::Few(few) = bytes
            && !write_quickly(&cx.heap, value, few, attachments)?
        {
            let request = Request {
                purpose,
                dialect: Dialect::Message,
                has_version: false,
                transferred: None,
                attachments,
            };
            serializer::serialize(cx, value, request, |writer| bytes.take_from(writer))?;
        }
        Ok(message.into())
    }

    #[inline(never)]
    fn serialize_and_transfer<'a>(
        &mut self,
        cx: &mut JsScope<'a>,
        value: JsLocal<'a>,
        purpose: Purpose,
        transfer_list: &TransferList,
        ports: &mut Ports,
    ) -> Result<()> {
        let transferred = Transferred::collect(&cx.heap, transfer_list, ports)?;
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
        serializer::serialize(cx, value, request, |writer| bytes.take_from(writer))?;
        check_again(&cx.heap, transfer_list)?;
        detach_buffers(cx, transfer_list, attachments)
    }

    pub(super) fn has_one_ref(&self) -> bool {
        self.ref_count.has_one_ref()
    }

    pub(super) fn read<'a>(&self, heap: &JsHeap<'a>, ports: &Ports) -> Result<JsLocal<'a>> {
        let attached = Attached::Shared(&self.attachments);
        deserializer::read_message(heap, self.bytes.as_slice(), Envelope { attached, ports })
    }

    /// For the last time.
    #[inline]
    pub(super) fn consume<'a>(&mut self, heap: &JsHeap<'a>, ports: &Ports) -> Result<JsLocal<'a>> {
        let attached = Attached::Owned(&mut self.attachments);
        deserializer::read_message(heap, self.bytes.as_slice(), Envelope { attached, ports })
    }

    pub(super) fn memory_cost(&self) -> usize {
        let attached: usize = self.attachments.iter().map(Attachment::memory_cost).sum();
        self.bytes.as_slice().len() + attached
    }
}
