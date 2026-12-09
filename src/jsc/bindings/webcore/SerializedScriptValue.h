/*
 * Copyright (C) 2009, 2013, 2016 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 *
 */

#pragma once

#include "root.h"
#include "ExceptionOr.h"
#include <JavaScriptCore/JSCJSValue.h>
#include <JavaScriptCore/Strong.h>
#include <wtf/Forward.h>

namespace JSC {
class ArrayBuffer;
class JSObject;
class VM;
}

namespace WebCore {
class SerializedScriptValue;
}

extern "C" void Bun__SerializedScriptValue__ref(const WebCore::SerializedScriptValue*);
extern "C" void Bun__SerializedScriptValue__deref(const WebCore::SerializedScriptValue*);
extern "C" size_t Bun__SerializedScriptValue__memoryCost(const WebCore::SerializedScriptValue*);

namespace WebCore {

class MessagePort;

enum class SerializationErrorMode { NonThrowing,
    Throwing };
enum class SerializationContext : uint8_t { Default,
    WorkerPostMessage,
    WindowPostMessage };
enum class SerializationForStorage : bool { No,
    Yes };
enum class SerializationForCrossProcessTransfer : bool { No,
    Yes };

// worker_threads.markAsUncloneable() / markAsUntransferable(): create() rejects a tagged object.
void markAsUncloneable(JSC::VM&, JSC::JSObject&);
void markAsUntransferable(JSC::VM&, JSC::JSObject&);

// src/runtime/webcore/structured_clone. It can be used from any thread.
class SerializedScriptValue {
    WTF_MAKE_NONCOPYABLE(SerializedScriptValue);

public:
    SerializedScriptValue() = delete;

    static ExceptionOr<Ref<SerializedScriptValue>> create(JSC::JSGlobalObject&, JSC::JSValue, Vector<JSC::Strong<JSC::JSObject>>&& transfer, Vector<RefPtr<MessagePort>>&, SerializationForStorage = SerializationForStorage::No, SerializationContext = SerializationContext::Default, SerializationForCrossProcessTransfer = SerializationForCrossProcessTransfer::No);

    // Any number of times, if nothing was transferred.
    JSC::JSValue deserialize(JSC::JSGlobalObject&) const;
    // With the last reference, the new objects take over the memory of the message.
    static JSC::JSValue consume(Ref<SerializedScriptValue>&&, JSC::JSGlobalObject&, const Vector<RefPtr<MessagePort>>&, SerializationErrorMode = SerializationErrorMode::Throwing, bool* didFail = nullptr);

    // `structuredClone(value)` with nothing to transfer. Empty if it threw.
    static JSC::JSValue clone(JSC::JSGlobalObject&, JSC::JSValue);

    // `serialize()` and `deserialize()` of bun:jsc. Null and empty if they threw.
    static RefPtr<JSC::ArrayBuffer> toArrayBuffer(JSC::JSGlobalObject&, JSC::JSValue);
    static JSC::JSValue fromBytes(JSC::JSGlobalObject&, std::span<const uint8_t>);

    size_t memoryCost() const { return Bun__SerializedScriptValue__memoryCost(this); }

    void ref() const { Bun__SerializedScriptValue__ref(this); }
    void deref() const { Bun__SerializedScriptValue__deref(this); }
};

}
