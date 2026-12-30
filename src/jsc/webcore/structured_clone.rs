//! `structuredClone()`, `postMessage()`, `serialize()` of `bun:jsc` and `node:v8`, and advanced IPC.

use core::cell::Cell;

use bun_alloc::AllocError;
use bun_core::RacyBytes;

use bun_removable_features::{removable_body, removable_body_behind_value};

use super::envelope::Envelope;
use super::transfer_list;
use crate::bindgen::{self, BufferSource, Error, IntoError, JsHeap, JsLocal, JsScope};
use crate::generated_bindgen::structured_clone::CloneContext as Context;
use crate::js_array_buffer::SharedBytesAs;
use crate::js_object::Enumerable;
use crate::virtual_machine::VirtualMachine;
use crate::webcore::DOMException;
use crate::{
    BuiltinName, DOMExceptionCode, ErrorCode, JSArray, JSArrayBuffer, JSArrayBufferView, JSObject,
    JSString, JsError, MarkedList, SerializeFor, Stopped, WeakDomContext,
};

#[path = "structured_clone/copier.rs"]
mod copier;
#[path = "structured_clone/crypto_key.rs"]
mod crypto_key;
#[path = "structured_clone/deserializer.rs"]
mod deserializer;
#[path = "structured_clone/format.rs"]
mod format;
#[path = "structured_clone/message.rs"]
mod message;
#[path = "structured_clone/names.rs"]
mod names;
#[path = "structured_clone/serializer.rs"]
mod serializer;
#[path = "structured_clone/table.rs"]
mod table;
#[path = "structured_clone/transferable.rs"]
mod transferable;
#[path = "structured_clone/value.rs"]
mod value;

use message::Attachments;
pub(crate) use message::{Message, TransferList, each_in};
use serializer::{Dialect, Request};
pub(crate) use transferable::{is_js_transferable, port_of};

/// As wide as a value, so that a `Result` of either fits two registers.
#[repr(u64)]
#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Failure {
    /// Not yet: what is left to do is in the frames, to which the caller adds its own.
    Suspended,
    /// Not yet: there was a terminator in the place of a string.
    NoString,
    /// Not yet: there was `ABSENT` in the place of a value.
    Absent,
    Thrown,
    TerminationTaken,
    OutOfMemory,
    StackOverflow,
    Invalid,
    Unspecified,
    DataClone,
    Uncloneable,
    Untransferable,
    BufferIsDetached,
    BufferListedTwice,
    BufferOfWasmMemory,
    BufferDetachedMeanwhile,
    PortListedTwice,
    PortNotListed,
    PortIsGone,
    PortIsSource,
    InvalidTransferable,
    DuplicateNestedTransferable,
    VmContextUnavailable,
}

impl From<JsError> for Failure {
    #[cold]
    fn from(error: JsError) -> Self {
        match error {
            JsError::Thrown => Self::Thrown,
            JsError::OutOfMemory => Self::OutOfMemory,
            JsError::Terminated => Self::TerminationTaken,
        }
    }
}

impl From<AllocError> for Failure {
    #[cold]
    fn from(_: AllocError) -> Self {
        Self::OutOfMemory
    }
}

impl<'a> IntoError<'a> for Failure {
    #[cold]
    fn into_error(self, heap: &JsHeap<'a>) -> Error<'a> {
        let message = match self {
            Self::Thrown => return JsError::Thrown.into(),
            Self::TerminationTaken => return JsError::Terminated.into(),
            Self::OutOfMemory => return JsError::OutOfMemory.into(),
            Self::StackOverflow => return heap.stack_overflow(),
            Self::Invalid | Self::Suspended | Self::NoString | Self::Absent => {
                return heap.type_error(format_args!("Unable to deserialize data."));
            }
            Self::Unspecified => return heap.type_error(format_args!("Type error")),
            Self::BufferOfWasmMemory => {
                return heap.type_error(format_args!("Cannot transfer a WebAssembly.Memory"));
            }
            Self::VmContextUnavailable => return vm_context_unavailable_error(heap),
            Self::DataClone => "",
            Self::Uncloneable => "Cannot clone object of unsupported type.",
            Self::Untransferable => "Cannot transfer object of unsupported type.",
            Self::BufferIsDetached => "An ArrayBuffer is detached and could not be cloned.",
            Self::BufferListedTwice => "Transfer list contains duplicate ArrayBuffer",
            Self::BufferDetachedMeanwhile => {
                "ArrayBuffer in transfer list was detached during serialization"
            }
            Self::PortListedTwice => "Transfer list contains duplicate MessagePort",
            Self::PortNotListed => {
                "Object that needs transfer was found in message but not listed in transferList"
            }
            Self::PortIsGone => "MessagePort in transfer list is already detached",
            Self::PortIsSource => "Transfer list contains source port",
            Self::InvalidTransferable => "Found invalid value in transferList.",
            Self::DuplicateNestedTransferable => "The transfer list is invalid.",
        };
        heap.dom_exception(DOMExceptionCode::DataCloneError, format_args!("{message}"))
    }
}

/// `error_with_code` makes its errors in the realm of the thread.
fn vm_context_unavailable_error<'a>(heap: &JsHeap<'a>) -> Error<'a> {
    let error = heap.create_error(format_args!(
        "A message object could not be deserialized successfully in the target vm.Context"
    ));
    if let Some(error) = error.downcast::<JSObject>() {
        let code = heap.create_latin1_string(b"ERR_MESSAGE_TARGET_CONTEXT_UNAVAILABLE");
        error.define(heap, BuiltinName::code, code, Enumerable::Yes);
    }
    Error::from_value(error)
}

impl Failure {
    /// `message` is no rope.
    #[cold]
    fn throw_data_clone_error<'a>(cx: &mut JsScope<'a>, message: JsLocal<'a, JSString>) -> Self {
        let code = DOMExceptionCode::DataCloneError as u8;
        let exception = DOMException::create_with_code(&cx.heap, code, message);
        (Error::from_value(exception.as_value()).into_js_error(cx.global())).into()
    }

    /// As [`JsScope::catch`].
    #[cold]
    pub(crate) fn catch(self, cx: &mut JsScope<'_>) -> core::result::Result<(), Stopped> {
        match self {
            Self::Thrown => cx.catch(JsError::Thrown),
            Self::TerminationTaken => Err(Stopped),
            _ => cx.take_termination(),
        }
    }
}

pub(crate) type Result<T> = core::result::Result<T, Failure>;

#[derive(Clone, Copy)]
pub(crate) struct Purpose {
    pub(crate) context: Context,
    /// `None` if the copy stays in this process's memory.
    pub(crate) destination: Option<SerializeFor>,
}

impl Purpose {
    pub(crate) const COPY: Self = Self {
        context: Context::Default,
        destination: None,
    };
    pub(crate) const POST_MESSAGE: Self = Self {
        context: Context::WorkerPostMessage,
        ..Self::COPY
    };
    const STORAGE: Self = Self {
        destination: Some(SerializeFor::Storage),
        ..Self::COPY
    };

    fn has_blobs(self) -> bool {
        self.destination != Some(SerializeFor::AnotherProcess)
    }

    fn has_transferables(self) -> bool {
        self.context == Context::WorkerPostMessage && !self.leaves_memory()
    }

    fn leaves_memory(self) -> bool {
        self.destination.is_some()
    }
}

impl From<SerializeFor> for Purpose {
    fn from(destination: SerializeFor) -> Self {
        Self {
            destination: Some(destination),
            ..Self::COPY
        }
    }
}

/// How deep the graph is followed on the native stack at a time.
const MAX_NESTED_CALLS: u32 = 16;

/// `minBytesOfSharedString`. A message shares such a string with the sender.
const LONG_STRING: usize = 256;
/// How many cheap steps there are between two looks at whether to stop.
const STEPS_PER_POLL: u32 = 1 << 16;

#[inline]
fn poll(heap: &JsHeap<'_>, step: u32) -> Result<()> {
    if step % STEPS_PER_POLL == STEPS_PER_POLL - 1 {
        heap.check_termination()?;
    }
    Ok(())
}

/// Of each list in [`Scratch`].
const MAX_KEPT_ITEMS: usize = 1 << 12;

/// What a VM keeps from one call to the next.
#[derive(Default)]
pub(crate) struct Scratch {
    serializer: Kept<serializer::Scratch>,
    deserializer: Kept<deserializer::Scratch>,
    copier: Kept<copier::Scratch>,
    memory_of_strings: deserializer::UnreportedMemory,
}

impl Scratch {
    #[inline]
    fn get() -> &'static Self {
        &VirtualMachine::get().structured_clone_scratch
    }
}

/// Empty while a call has it.
#[derive(Default)]
struct Kept<T>(Cell<Option<Box<T>>>);

impl<T: Default> Kept<T> {
    #[inline]
    fn take(&self) -> Result<Box<T>> {
        self.0.take().map_or_else(Self::create, Ok)
    }

    #[cold]
    fn create() -> Result<Box<T>> {
        Box::try_new(T::default()).map_err(|_| Failure::OutOfMemory)
    }

    #[inline]
    fn put(&self, it: Box<T>) {
        self.0.set(Some(it));
    }
}

/// Zeroed when it is dropped, if there is a key in it.
#[derive(Default)]
pub struct Serialized {
    bytes: Vec<u8>,
    holds_secret: bool,
}

impl Serialized {
    pub fn bytes(&self) -> &[u8] {
        &self.bytes
    }

    pub fn holds_secret(&self) -> bool {
        self.holds_secret
    }

    fn into_vec(mut self) -> Vec<u8> {
        core::mem::take(&mut self.bytes)
    }
}

impl Drop for Serialized {
    fn drop(&mut self) {
        if self.holds_secret {
            bun_alloc::secure_zero(&mut self.bytes);
        }
    }
}

pub(crate) fn to_bytes<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    purpose: Purpose,
) -> Result<Serialized> {
    assert!(purpose.context == Context::Default && purpose.leaves_memory());
    let request = Request {
        purpose,
        dialect: Dialect::Wire,
        has_version: true,
        transferred: None,
        attachments: &mut Attachments::new(),
    };
    let mut serialized = Serialized::default();
    serializer::serialize(cx, value, request, &mut |writer| {
        serialized.bytes = writer.take();
        serialized.holds_secret = writer.holds_secret;
    })?;
    cx.heap.check_termination()?;
    Ok(serialized)
}

/// `purpose` is what they have been written for.
pub(crate) fn from_bytes<'a>(
    heap: &JsHeap<'a>,
    bytes: RacyBytes<'_>,
    purpose: Purpose,
) -> Result<JsLocal<'a>> {
    removable_body_behind_value!(StructuredClone, {
        heap.check_termination()?;
        if bytes.is_empty() {
            return Ok(JsLocal::NULL);
        }
        deserializer::read_bytes(heap, bytes, purpose)
    })
}

/// A port in the transfer list stays what it is.
fn clone_through_message<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    purpose: Purpose,
    transfer_list: TransferList<'_, 'a>,
) -> Result<JsLocal<'a>> {
    let mut message = Message::empty();
    message.write(cx, value, purpose, transfer_list)?;
    let ports = each_in(transfer_list).enumerate();
    let ports: Vec<_> = ports
        .filter_map(|it| port_of(&cx.heap, it.1).map(|_| it.0))
        .collect();
    let port_at =
        |_: &JsHeap<'a>, index: usize| Some(transfer_list?.get(*ports.get(index)?)?.as_value());
    message.consume(cx, Some(&port_at))
}

/// As `structuredClone(value)`, but nothing is shared and no script takes part.
pub(crate) fn copy<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<JsLocal<'a>> {
    clone_through_message(cx, value, Purpose::COPY, None)
}

#[inline]
fn clone<'a>(cx: &mut JsScope<'a>, value: JsLocal<'a>) -> Result<JsLocal<'a>> {
    match copier::try_copy(&cx.heap, value)? {
        Some(copy) => Ok(copy),
        None => clone_through_message(cx, value, Purpose::POST_MESSAGE, None),
    }
}

// ── bindings ──

pub(crate) fn structured_clone<'a>(
    cx: &mut JsScope<'a>,
    value: Option<JsLocal<'a>>,
    options: JsLocal<'a>,
) -> bindgen::Result<'a, JsLocal<'a>> {
    let Some(value) = value else {
        // As Node words it.
        let message =
            format_args!("The \"The value argument must be specified\" argument must be specified");
        return Err(cx.heap.error_with_code(ErrorCode::MISSING_ARGS, message));
    };
    let copy = if options.is_undefined_or_null() {
        clone(cx, value)
    } else {
        MarkedList::scope(|list| {
            transfer_list::read_for_structured_clone(cx, options, list)?;
            bindgen::Result::Ok(match transfer_list::unless_empty(list) {
                None => clone(cx, value),
                list => Envelope::new(cx, value, list).and_then(|envelope| {
                    let context = WeakDomContext::current(&cx.heap);
                    envelope.into_value(cx, &context)
                }),
            })
        })?
    };
    copy.map_err(|failure| failure.into_error(&cx.heap))
}

pub(crate) fn structured_clone_advanced<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    transferred: JsLocal<'a, JSArray>,
    crosses_processes: bool,
    is_for_storage: bool,
    context: Context,
) -> bindgen::Result<'a, JsLocal<'a>> {
    let purpose = Purpose {
        context,
        destination: match (crosses_processes, is_for_storage) {
            (true, _) => Some(SerializeFor::AnotherProcess),
            (false, true) => Some(SerializeFor::Storage),
            (false, false) => None,
        },
    };
    MarkedList::scope(|list| {
        transfer_list::read_sequence(cx, transferred.as_value(), list)?;
        clone_through_message(cx, value, purpose, transfer_list::unless_empty(list))
            .map_err(|failure| failure.into_error(&cx.heap))
    })
}

pub(crate) fn serialize<'a>(
    cx: &mut JsScope<'a>,
    value: JsLocal<'a>,
    options: JsLocal<'a>,
) -> bindgen::Result<'a, JsLocal<'a>> {
    let mut kind = SharedBytesAs::SharedArrayBuffer;
    if let Some(options) = options.downcast::<JSObject>()
        && let Some(binary_type) = options.get_named_if_exists(cx, "binaryType")?
    {
        let Some(binary_type) = binary_type.as_string() else {
            return Err((cx.heap).type_error(format_args!("binaryType must be a string")));
        };
        binary_type.resolve(&cx.heap)?;
        if binary_type.eq_ascii(&cx.heap, b"nodebuffer") {
            kind = SharedBytesAs::Buffer;
        }
    }
    let bytes = to_bytes(cx, value, Purpose::STORAGE);
    let bytes = bytes.map_err(|failure| failure.into_error(&cx.heap))?;
    Ok(cx.heap.share_bytes(bytes.into_vec(), kind)?)
}

pub(crate) fn deserialize<'a>(
    heap: &JsHeap<'a>,
    bytes: JsLocal<'a>,
) -> bindgen::Result<'a, JsLocal<'a>> {
    let buffer = (bytes.downcast::<JSArrayBuffer>()).map(|it| (it.upcast(), it.is_detached()));
    let view =
        || Some(bytes.downcast::<JSArrayBufferView>()?).map(|it| (it.upcast(), it.is_detached()));
    let Some::<(JsLocal<'a, BufferSource>, _)>((source, is_detached)) = buffer.or_else(view) else {
        return Err(heap.type_error(format_args!("First argument must be an ArrayBuffer")));
    };
    if is_detached {
        return Err(heap.type_error(format_args!("Cannot deserialize a detached ArrayBuffer")));
    }
    removable_body!(StructuredClone, Abort, {
        source.with_racy_bytes(heap, |bytes| from_bytes(heap, bytes, Purpose::STORAGE))
    })
    .map_err(|failure| failure.into_error(heap))
}
