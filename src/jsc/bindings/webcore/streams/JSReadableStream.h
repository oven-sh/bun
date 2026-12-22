// JSReadableStream — the ReadableStream instance cell. ONE GC cell IS the stream: no
// wrapped impl, no RefCounted, no toWrapped.
#pragma once

#include "root.h"
#include "StreamsForward.h"

#include "JSDOMGlobalObject.h"
#include "StreamConstructor.h"
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/WriteBarrier.h>
#include <limits>

namespace WebCore {

// Non-destructible (owns no WTF container).
class JSReadableStream final : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags;
    static constexpr JSC::DestructionMode needsDestruction = JSC::DoesNotNeedDestruction;

    // Internal (non-user) allocation entry point; callers use getDOMStructure<JSReadableStream>().
    static JSReadableStream* create(JSC::VM&, JSC::Structure*);

    static JSC::JSObject* createPrototype(JSC::VM&, JSDOMGlobalObject&);
    static JSC::JSObject* prototype(JSC::VM&, JSDOMGlobalObject&);
    static JSC::JSValue getConstructor(JSC::VM&, const JSC::JSGlobalObject*);
    static JSC::Structure* createStructure(JSC::VM&, JSC::JSGlobalObject*, JSC::JSValue prototype);

    DECLARE_INFO;
    // visitChildrenImpl MUST visit: m_reader, m_storedError, m_controller, m_nativePtr,
    // m_directSource, m_asyncContext, m_closedPromise. No barrier container ⇒ no
    // cellLock needed.
    DECLARE_VISIT_CHILDREN;
    static void analyzeHeap(JSCell*, JSC::HeapAnalyzer&);

    template<typename, JSC::SubspaceAccess mode>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        if constexpr (mode == JSC::SubspaceAccess::Concurrently)
            return nullptr;
        return subspaceForImpl(vm);
    }
    static JSC::GCClient::IsoSubspace* subspaceForImpl(JSC::VM&);

    // Spec internal slots

    // [[state]]
    ReadableStreamState m_state { ReadableStreamState::Readable };
    // The Bun lazy-start mode; tells materializeIfNeeded() what to do.
    BunStreamMode m_bunMode { BunStreamMode::Default };
    // Bun: that lazy start failed and was thrown to its consumer. cancel() then fulfills, where the Streams standard rejects with the stored error.
    bool m_lazyStartFailed { false };
    // The tag for the ERASED m_controller below. Every switch over it is TOTAL.
    ControllerKind m_controllerKind { ControllerKind::None };
    // [[disturbed]]
    bool m_disturbed : 1 { false };
    // Bun: locked by a native/direct consumer WITHOUT a real reader object. Part of every
    // isReadableStreamLocked() check.
    bool m_lockedWithoutReader : 1 { false };
    // Bun: a Body consumer drained this stream. Its spec reader is never released: never cleared.
    bool m_consumedAsBody : 1 { false };
    // Set by jsFunctionTransferToNativeReadableStream.
    bool m_transferred : 1 { false };
    // `typeof rawHighWaterMark === "number"` at construction time.
    bool m_bunHighWaterMarkIsNumber : 1 { false };
    // Body.textStream(): the native source adapter decodes each chunk as UTF-8
    // text before enqueue.
    bool m_nativeTextMode : 1 { false };
    // Made by Bun for a body without bytes, so it has no native source.
    bool m_isEmptyNativeStream : 1 { false };
    // Rust's `BodyFacts` for the bytes of a Request or Response body. tee() copies them to both branches.
    uint8_t m_bodyFacts { 0 };

    // [[reader]] — a default reader, a BYOB reader, or null (undefined).
    JSC::WriteBarrier<JSReadableStreamReaderBase> m_reader;
    // [[storedError]] — gate reads on m_state == Errored (an errored stream's stored error
    // can legitimately BE `undefined`).
    JSC::WriteBarrier<JSC::Unknown> m_storedError;
    // [[controller]] — the subsystem's ONE mandatory ERASED back-pointer: a spec controller,
    // a JSDirectStreamController, or a JSReadableSinkController. Raw
    // jsCast/jsDynamicCast on this slot is BANNED; dispatch on m_controllerKind through the
    // total switch.
    JSC::WriteBarrier<JSC::JSObject> m_controller;

    // Bun extension state

    // `$bunNativePtr`: empty = not native; a JSCell = the JS{Blob,File,Bytes}Internal-
    // ReadableStreamSource handle from Rust. Set once: ReadableStream::source() borrows the wrapped source.
    JSC::WriteBarrier<JSC::Unknown> m_nativePtr;
    // The converted type:"direct" source. Non-null ⇔ type:"direct" AND not yet consumed.
    JSC::WriteBarrier<JSDirectStreamSource> m_directSource;
    // `$asyncContext` snapshot at construction. Written once in finishCreation.
    JSC::WriteBarrier<JSC::Unknown> m_asyncContext;
    // Settles when the stream reaches a terminal state, for observers that must not lock it
    // (node:stream's finished()). Created on first request; empty until then.
    JSC::WriteBarrier<JSC::JSPromise> m_closedPromise;
    // `$highWaterMark` on the STREAM (the raw strategy HWM, ToNumber'd once). NaN = unset.
    // Written by ALL FOUR constructor arms.
    double m_bunHighWaterMark { std::numeric_limits<double>::quiet_NaN() };
    // autoAllocateChunkSize from $createNativeReadableStream. 0 = unset (=> 256 KiB default).
    uint64_t m_autoAllocateChunkSize { 0 };

    // Bun helpers

    // Runs the lazy-start thunk if any. Idempotent. MUST be the first thing every consumer
    // does. A start that fails leaves the stream errored and is thrown. userJS: YES (direct pull setup / native handle.start()).
    void materializeIfNeeded(JSC::JSGlobalObject* globalObject)
    {
        if (m_bunMode == BunStreamMode::Default) [[likely]]
            return;
        materializeSlow(globalObject, NativeControllerKind::Default);
    }
    // Made by Bun for a Blob, a file, a pipe or a body: a BYOB reader can have it.
    bool isNativeByteStream() const { return m_isEmptyNativeStream || (m_nativePtr && !m_nativeTextMode); }
    // As materializeIfNeeded, for a BYOB reader of a native stream.
    void materializeForBYOB(JSC::JSGlobalObject* globalObject) { materializeSlow(globalObject, NativeControllerKind::Byte); }
    // For a consumer whose contract reports a source failure through the stream: a failed start is not thrown.
    void materializeOrError(JSC::JSGlobalObject*);

    // The value the old `$bunNativePtr` DOMAttribute getter returned.
    JSC::JSValue nativePtrForJS() const
    {
        if (nativeHandleDetached())
            return JSC::jsNumber(-1);
        // A text-mode native stream's handle wraps a raw byte source; hide it
        // from JS-side native-transfer fast paths (Readable.fromWeb) so they
        // fall back to a reader that sees decoded strings. ReadableStreamTag__tagged
        // reads the raw slot, so the fetch/server push-side is unaffected.
        if (m_nativeTextMode)
            return {};
        // The native source of an errored stream only knows that it ended; the stored error is here.
        if (m_state == ReadableStreamState::Errored)
            return {};
        return m_nativePtr.get(); // may be empty
    }
    // Transferred to a node:stream Readable or drained as a Body: the handle is off limits.
    bool nativeHandleDetached() const
    {
        return m_transferred || m_consumedAsBody;
    }
    // Nothing has started or locked the native source: every byte is behind its handle, none in a controller's queue.
    bool hasPendingNativeSource() const
    {
        return m_bunMode == BunStreamMode::NativePending && m_state == ReadableStreamState::Readable && !m_reader && !m_lockedWithoutReader && !nativeHandleDetached();
    }
    // A Body consumer holds this stream now. It stays disturbed and locked after the consumer lets go of it.
    void markConsumedAsBody()
    {
        m_disturbed = true;
        m_consumedAsBody = true;
    }

private:
    JSReadableStream(JSC::VM&, JSC::Structure*);
    void finishCreation(JSC::VM&);
    void materializeSlow(JSC::JSGlobalObject*, NativeControllerKind);
};

using JSReadableStreamConstructor = JSStreamConstructor<JSReadableStream>;

} // namespace WebCore
