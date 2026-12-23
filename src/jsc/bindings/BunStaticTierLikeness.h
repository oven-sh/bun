#pragma once

#include "root.h"

extern "C" bool Bun__StaticTier__isRunning();

// Whether the input of that socket has been left unread within that time, because memory was short.
extern "C" bool Bun__StaticTier__wasKeptWaiting(int fd, double milliseconds);

extern "C" JSC::EncodedJSValue Bun__StaticTier__likenessOf(JSC::JSGlobalObject*, JSC::EncodedJSValue);

// Whether an object stands for one of the static tier.
extern "C" bool Bun__StaticTier__isWrapper(JSC::EncodedJSValue);

// A property of such an object that is not one of Object.prototype, or else empty. May throw.
extern "C" JSC::EncodedJSValue Bun__StaticTier__optionOf(JSC::JSObject*, JSC::EncodedJSValue key, JSC::EncodedJSValue receiver);

// Whether such an object would have an ordinary type in the engine, unlike a Map, an iterator or a function. May throw.
extern "C" bool Bun__StaticTier__isOrdinary(JSC::JSObject*);

// Has to come before another realm is made, or a script is run that may be stopped. May throw.
extern "C" void Bun__StaticTier__expectRealms(bool hasTimeout = false);

// An element of an array that stands for one of the static tier, or for undefined its length. Empty if it takes a request to find out.
extern "C" JSC::EncodedJSValue Bun__StaticTier__peek(JSC::JSObject*, JSC::EncodedJSValue key);
// The same for its attributes. They are negative if the object itself has no such property.
extern "C" JSC::EncodedJSValue Bun__StaticTier__peekFlags(JSC::JSObject*, JSC::EncodedJSValue key);

// Has to come before something is tied to the identity or the life of a value. If that stands for an object of the static tier, it then lives as long as that does.
extern "C" void Bun__StaticTier__anchor(JSC::EncodedJSValue);

// Has to come before the text of a module runs.
extern "C" void Bun__StaticTier__noteSource();

// For the buffer of a WebAssembly.Memory of the static tier, one with the same bytes that its growth does not detach. Otherwise empty.
extern "C" JSC::EncodedJSValue Bun__StaticTier__lastingWasmBuffer(JSC::ArrayBuffer*);

namespace Bun {

// For code that reads an object's internals: a shallow copy of an object of the static tier, and any other value itself. May throw.
inline JSC::JSValue likenessOf(JSC::JSGlobalObject* globalObject, JSC::JSValue value)
{
    if (!value || !value.isCell())
        return value;
    auto type = value.asCell()->type();
    if (type != JSC::ProxyObjectType && type != JSC::DerivedArrayType && type != JSC::ErrorInstanceType) [[likely]]
        return value;
    return JSC::JSValue::decode(Bun__StaticTier__likenessOf(globalObject, JSC::JSValue::encode(value)));
}

} // namespace Bun
