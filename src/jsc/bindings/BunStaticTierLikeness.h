#pragma once

#include "root.h"

extern "C" bool Bun__StaticTier__isRunning();

extern "C" JSC::EncodedJSValue Bun__StaticTier__likenessOf(JSC::JSGlobalObject*, JSC::EncodedJSValue);

// For the value that is about to be serialized: a deep copy if it is plain data of the static tier, and otherwise the value itself. May throw.
// The search for buffers, which comes right before, gets undefined if it would find none.
extern "C" JSC::EncodedJSValue Bun__StaticTier__wholeOf(JSC::EncodedJSValue, bool isForSearch);

// Whether an object stands for one of the static tier.
extern "C" bool Bun__StaticTier__isWrapper(JSC::EncodedJSValue);

// A property of such an object that is not one of Object.prototype, or else empty. May throw.
extern "C" JSC::EncodedJSValue Bun__StaticTier__optionOf(JSC::JSObject*, JSC::EncodedJSValue key, JSC::EncodedJSValue receiver);

// Whether such an object would have an ordinary type in the engine, unlike a Map, an iterator or a function. May throw.
extern "C" bool Bun__StaticTier__isOrdinary(JSC::JSObject*);

// Whether an object stands for the namespace of a module of the static tier. May throw.
extern "C" bool Bun__StaticTier__isNamespace(JSC::JSObject*);

// Has to come before another realm is made, or a script is run that may be stopped. May throw.
extern "C" void Bun__StaticTier__expectRealms(bool hasTimeout = false);

// An element of an array that stands for one of the static tier, or for undefined its length. Empty if it takes a request to find out.
extern "C" JSC::EncodedJSValue Bun__StaticTier__peek(JSC::JSObject*, JSC::EncodedJSValue key);
// The same for its attributes. They are negative if the object itself has no such property.
extern "C" JSC::EncodedJSValue Bun__StaticTier__peekFlags(JSC::JSObject*, JSC::EncodedJSValue key);

// Has to come before something is tied to the identity or the life of a value. If that stands for an object of the static tier, it then lives as long as that does.
extern "C" void Bun__StaticTier__anchor(JSC::EncodedJSValue);

namespace Bun {
enum class PropertyChange : uint8_t {
    Store,
    Definition,
    Deletion,
    // These have no key, and engine.js has their numbers. The first comes before an object is sealed or frozen.
    Closing,
    Sealing,
    Freezing,
};
// Spares other programs the call below.
inline std::atomic<bool> staticTierMakesCopies;
}
// Has to follow what an addon does to an object. If the object is a copy of one of the static tier, that gets the change. Only throws for a termination.
extern "C" void Bun__StaticTier__shareProperty(JSC::JSObject*, WTF::UniquedStringImpl* key, Bun::PropertyChange);

// Has to come before the text of a module runs.
extern "C" void Bun__StaticTier__noteSource(const WTF::String& text);

// For a store to process.env, or to a member of a built-in whose value native code keeps. The static tier has these too.
extern "C" void Bun__StaticTier__noteStore(JSC::JSObject*, const JSC::PropertyName&);

// Has to come before code gets a built-in module, which it may change.
extern "C" void Bun__StaticTier__noteModule(JSC::EncodedJSValue, const WTF::String& name);
// The object to take the named exports of a built-in module from. Static code may have imported the module, and changed it since.
extern "C" JSC::JSObject* Bun__StaticTier__importedExports(JSC::JSObject* module);
// The same, for an import. That of a module which AOT has compiled does not pass through the registry.
extern "C" void Bun__StaticTier__noteImport(const WTF::String& key);

// See HeldEntry in BunStaticTier.cpp.
extern "C" void Bun__StaticTier__willRunPreloads(JSC::JSGlobalObject*);
// Whether the entry has only been loaded ahead of the preloads, and has yet to run.
extern "C" bool Bun__StaticTier__holdsEntry();
// Takes the promise of a module that is loaded as the main one, and returns the one to wait for.
extern "C" JSC::JSPromise* Bun__StaticTier__continueEntry(JSC::JSGlobalObject*, const WTF::String& key, JSC::JSPromise*);

// Has to follow the disposal of a Bun.ModuleGraph. May throw.
extern "C" void Bun__StaticTier__noteDisposal();
extern "C" void Bun__StaticTier__noteGraph();
// Runs static code's version of the current function for timers, if that code has called a replacement of it. Returns whether it has.
extern "C" bool Bun__StaticTier__passTimer(JSC::CallFrame*, WTF::ASCIILiteral name, JSC::EncodedJSValue* result);

namespace Bun {
// Spares most programs that call.
inline std::atomic<bool> staticTierPassesTimers;
inline bool passTimerToStaticTier(JSC::CallFrame* frame, WTF::ASCIILiteral name, JSC::EncodedJSValue* result)
{
    return staticTierPassesTimers.load(std::memory_order_relaxed) && Bun__StaticTier__passTimer(frame, name, result);
}
}

// Puts the frames of static code in the place of the bridge's, in a list of CallSite objects.
extern "C" void Bun__StaticTier__addCallSites(JSC::JSObject* error, JSC::MarkedArgumentBuffer*);
extern "C" void Bun__StaticTier__noteCapture(JSC::JSObject* error);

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
