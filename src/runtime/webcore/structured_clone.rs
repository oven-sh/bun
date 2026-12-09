//! `structuredClone()`, `postMessage()`, `serialize()` of `bun:jsc` and `node:v8`, and advanced IPC.

use core::ffi::{CStr, c_char};

use bun_core::ffi::FfiSlice;
use bun_jsc::bindgen::clone::{Input, Ports, SlotVisitor, Survivors, TransferList};
use bun_jsc::bindgen::{JsHeap, JsLocal, JsScope};
use bun_jsc::{JSGlobalObject, JSValue, JsError};
use bun_ptr::RefPtr;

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
#[path = "structured_clone/native.rs"]
mod native;
#[path = "structured_clone/serializer.rs"]
mod serializer;
#[path = "structured_clone/table.rs"]
mod table;

use format::Writer;
use message::{Attachments, Message};
use serializer::{Dialect, Request};

/// As wide as a value, so that a `Result` of either fits two registers.
#[repr(u64)]
#[derive(Clone, Copy, PartialEq, Eq)]
enum Failure {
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
    Untransferable,
    BufferListedTwice,
    BufferOfWasmMemory,
    BufferDetachedMeanwhile,
    PortListedTwice,
    PortNotListed,
    PortIsGone,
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

type Result<T> = core::result::Result<T, Failure>;

/// `WebCore::SerializationContext`.
#[repr(u8)]
#[derive(Clone, Copy, PartialEq, Eq)]
#[expect(dead_code, reason = "C++ makes them")]
enum Context {
    Default,
    WorkerPostMessage,
    WindowPostMessage,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct Purpose {
    context: Context,
    is_for_storage: bool,
    crosses_processes: bool,
}

impl Purpose {
    fn leaves_memory(self) -> bool {
        self.is_for_storage || self.crosses_processes
    }
}

/// How deep the graph is followed on the native stack at a time.
const MAX_NESTED_CALLS: u32 = 16;

/// In bytes. A message shares such a string with the sender, where it can no longer become an atom.
const LONG_STRING: usize = 256;
/// How many cheap steps there are between two looks at whether to stop.
const STEPS_PER_POLL: u32 = 1 << 16;

#[inline]
fn poll(heap: &JsHeap<'_>, step: u32) -> Result<()> {
    if step % STEPS_PER_POLL == STEPS_PER_POLL - 1 {
        bun_jsc::bindgen::clone::check_termination(heap)?;
    }
    Ok(())
}

/// The allocations, which the next call uses again.
#[derive(Default)]
struct Scratch {
    serializer: serializer::Scratch,
    deserializer: deserializer::Scratch,
    copier: copier::Scratch,
}

type Workspace = bun_jsc::bindgen::clone::Workspace<Scratch>;

#[expect(improper_ctypes, reason = "C++ only hands it back")]
unsafe extern "C" {
    #[link_name = "Bun__Clone__workspace"]
    safe fn workspace<'a>(heap: &JsHeap<'a>) -> &'a Workspace;
}

/// # Safety
/// As [`Workspace::new`].
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__CloneWorkspace__create() -> Box<Workspace> {
    // SAFETY: forwarded.
    Box::new(unsafe { Workspace::new() })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__CloneWorkspace__destroy(workspace: Box<Workspace>) {
    drop(workspace);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__CloneWorkspace__visit(workspace: &Workspace, visitor: &SlotVisitor) {
    workspace.visit(visitor);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__CloneWorkspace__forget(workspace: &Workspace, survivors: &Survivors) {
    workspace.forget(survivors);
}

#[unsafe(no_mangle)]
extern "C" fn Bun__CloneWorkspace__trim(workspace: &Workspace) {
    workspace.trim(|it| it.serializer.is_large() || it.deserializer.is_large());
}

#[repr(C)]
struct ExternFailure {
    kind: u8,
    message: *const c_char,
}

impl ExternFailure {
    #[inline]
    fn report<T>(&mut self, result: Result<T>) -> Option<T> {
        result.map_err(|failure| self.set(failure)).ok()
    }

    #[cold]
    fn set(&mut self, failure: Failure) {
        const DATA_CLONE_ERROR: u8 = 4;
        const TYPE_ERROR: u8 = 5;
        // An empty message is the usual one.
        let (kind, message): (_, &'static CStr) = match failure {
            Failure::Thrown => (0, c""),
            Failure::TerminationTaken => (1, c""),
            Failure::OutOfMemory => (2, c""),
            Failure::StackOverflow => (3, c""),
            Failure::Invalid | Failure::Suspended | Failure::NoString | Failure::Absent => {
                (TYPE_ERROR, c"Unable to deserialize data.")
            }
            Failure::Unspecified => (TYPE_ERROR, c""),
            Failure::DataClone => (DATA_CLONE_ERROR, c""),
            Failure::Untransferable => (
                DATA_CLONE_ERROR,
                c"Cannot transfer object marked as untransferable",
            ),
            Failure::BufferListedTwice => (
                DATA_CLONE_ERROR,
                c"Transfer list contains duplicate ArrayBuffer",
            ),
            Failure::BufferOfWasmMemory => (TYPE_ERROR, c"Cannot transfer a WebAssembly.Memory"),
            Failure::BufferDetachedMeanwhile => (
                DATA_CLONE_ERROR,
                c"ArrayBuffer in transfer list was detached during serialization",
            ),
            Failure::PortListedTwice => (
                DATA_CLONE_ERROR,
                c"Transfer list contains duplicate MessagePort",
            ),
            Failure::PortNotListed => (
                DATA_CLONE_ERROR,
                c"Object that needs transfer was found in message but not listed in transferList",
            ),
            Failure::PortIsGone => (
                DATA_CLONE_ERROR,
                c"MessagePort in transfer list is already detached",
            ),
        };
        (self.kind, self.message) = (kind, message.as_ptr());
    }
}

/// # Safety
/// As [`JsScope::with`].
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__SerializedScriptValue__create(
    global: *mut JSGlobalObject,
    value: JSValue,
    purpose: &Purpose,
    transfer_list: &TransferList,
    ports: &mut Ports,
    failure: &mut ExternFailure,
) -> Option<RefPtr<Message>> {
    let create = |cx: &mut JsScope<'_>| {
        let value = JsLocal::new(&cx.heap, value);
        Message::create(cx, value, *purpose, transfer_list, ports)
    };
    // SAFETY: forwarded.
    failure.report(unsafe { JsScope::with(global, create) })
}

#[unsafe(no_mangle)]
extern "C" fn Bun__SerializedScriptValue__deserialize(
    global: &JSGlobalObject,
    message: &Message,
    ports: &Ports,
    failure: &mut ExternFailure,
) -> JSValue {
    let value = message.read(JsHeap::from_global(global), ports);
    failure.report(value).map_or(JSValue::ZERO, JsLocal::to_js)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__SerializedScriptValue__consume(
    global: &JSGlobalObject,
    message: RefPtr<Message>,
    ports: &Ports,
    failure: &mut ExternFailure,
) -> JSValue {
    let heap = JsHeap::from_global(global);
    let value = if message.has_one_ref() {
        // SAFETY: `Message::create` has boxed it, and nothing points to it without a ref.
        unsafe { bun_core::heap::take(message.into_raw()) }.consume(heap, ports)
    } else {
        message.read(heap, ports)
    };
    failure.report(value).map_or(JSValue::ZERO, JsLocal::to_js)
}

#[unsafe(no_mangle)]
extern "C" fn Bun__SerializedScriptValue__memoryCost(message: &Message) -> usize {
    message.memory_cost()
}

/// # Safety
/// The caller holds a ref.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__SerializedScriptValue__ref(message: *mut Message) {
    // SAFETY: forwarded.
    unsafe { RefPtr::init_ref(message) }.into_raw();
}

/// # Safety
/// The caller gives up a ref that it holds.
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__SerializedScriptValue__deref(message: RefPtr<Message>) {
    drop(message);
}

/// `copy` stays empty if it takes a message.
#[unsafe(no_mangle)]
extern "C" fn Bun__StructuredClone__tryCopy(
    global: &JSGlobalObject,
    value: JSValue,
    copy: &mut JSValue,
    failure: &mut ExternFailure,
) -> bool {
    let heap = JsHeap::from_global(global);
    let result = failure.report(copier::try_copy(heap, JsLocal::new(heap, value)));
    *copy = result.flatten().map_or(JSValue::ZERO, JsLocal::to_js);
    result.is_some()
}

fn to_bytes(cx: &mut JsScope<'_>, value: JSValue, purpose: Purpose) -> Result<Vec<u8>> {
    assert!(purpose.context == Context::Default && purpose.leaves_memory());
    let value = JsLocal::new(&cx.heap, value);
    let request = Request {
        purpose,
        dialect: Dialect::Wire,
        has_version: true,
        transferred: None,
        attachments: &mut Attachments::new(),
    };
    serializer::serialize(cx, value, request, Writer::take)
}

/// # Safety
/// As [`JsScope::with`].
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StructuredClone__serialize(
    global: *mut JSGlobalObject,
    value: JSValue,
    purpose: &Purpose,
    result: &mut Vec<u8>,
    failure: &mut ExternFailure,
) -> bool {
    // SAFETY: forwarded.
    let bytes = unsafe { JsScope::with(global, |cx| to_bytes(cx, value, *purpose)) };
    failure.report(bytes).map(|bytes| *result = bytes).is_some()
}

/// # Safety
/// As [`JsScope::with`].
#[unsafe(no_mangle)]
unsafe extern "C" fn Bun__StructuredClone__serializeForStorageAndLeak(
    global: *mut JSGlobalObject,
    value: JSValue,
    result: &mut FfiSlice<'static>,
    failure: &mut ExternFailure,
) -> bool {
    let purpose = Purpose {
        context: Context::Default,
        is_for_storage: true,
        crosses_processes: false,
    };
    // SAFETY: forwarded.
    let bytes = unsafe { JsScope::with(global, |cx| to_bytes(cx, value, purpose)) };
    let leak = |bytes| *result = FfiSlice::new(Vec::leak(bytes));
    failure.report(bytes).map(leak).is_some()
}

#[unsafe(no_mangle)]
extern "C" fn Bun__StructuredClone__deserialize(
    global: &JSGlobalObject,
    bytes: &Input<'_>,
    failure: &mut ExternFailure,
) -> JSValue {
    if bytes.is_empty() {
        return JSValue::NULL;
    }
    let value = deserializer::read_bytes(JsHeap::from_global(global), *bytes);
    failure.report(value).map_or(JSValue::ZERO, JsLocal::to_js)
}
