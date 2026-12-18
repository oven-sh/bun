// Async stack recovery for errors created from native code with no JavaScript frames on
// the stack: walk the pending promise's reaction chain to the async functions awaiting it
// and use their frames as the error's stack. See AsyncStackTrace.cpp.
#pragma once

#include "root.h"

#include <JavaScriptCore/BytecodeIndex.h>
#include <JavaScriptCore/JSPromise.h>

namespace JSC {
class CodeBlock;
}

// Attaches an async stack (from `promise`'s await chain) to `errorValue` when it is an
// ErrorInstance with no stack of its own; no-op otherwise. Never throws.
extern "C" void Bun__attachAsyncStackFromPromise(JSC::JSGlobalObject*, JSC::EncodedJSValue errorValue, JSC::JSPromise*);

// JavaScriptCore calls this before it rejects `promise` with an exception that it caught or an error that it made
// (JSPromise::rejectWithCaughtException, Wasm::StreamingCompiler::fail). Script can have thrown that exception. The
// error takes the frames only while nothing has decided its stack: it has no frame of its own, no stack kept as text,
// no place from the parser, no own `stack` property, it is extensible, and it is no error of the module loader.
// JavaScriptCore's own definition is weak and does nothing. Never throws.
extern "C" void Bun__attachAsyncStackToEngineRejection(JSC::JSGlobalObject*, JSC::EncodedJSValue errorValue, JSC::JSPromise*);

namespace Bun {

// Where the suspended body of a generator, an async function or a module resumes. `state` is its State field. Offset 0: unknown.
JSC::BytecodeIndex bytecodeIndexOfSuspension(JSC::CodeBlock*, JSC::JSValue state);

// C++ convenience wrapper over Bun__attachAsyncStackFromPromise.
inline void attachAsyncStackFromPromise(JSC::JSGlobalObject* globalObject, JSC::JSValue error, JSC::JSPromise* promise)
{
    Bun__attachAsyncStackFromPromise(globalObject, JSC::JSValue::encode(error), promise);
}

} // namespace Bun
