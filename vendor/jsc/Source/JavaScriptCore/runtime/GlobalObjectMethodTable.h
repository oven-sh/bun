/*
 *  Copyright (C) 2007 Eric Seidel <eric@webkit.org>
 *  Copyright (C) 2007-2023 Apple Inc. All rights reserved.
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Library General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Library General Public License for more details.
 *
 *  You should have received a copy of the GNU Library General Public License
 *  along with this library; see the file COPYING.LIB.  If not, write to
 *  the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 *  Boston, MA 02110-1301, USA.
 *
 */

#pragma once

#include "Exception.h"
#include "ModulePhase.h"
#include "ScriptFetchParameters.h"
#include <wtf/Forward.h>
#include <wtf/RefPtr.h>

#if ENABLE(WEBASSEMBLY)
#include <JavaScriptCore/WebAssemblyCompileOptions.h>
#endif

namespace JSC {

class AbstractModuleRecord;
class Identifier;
class JSGlobalObject;
class JSModuleLoader;
class JSModuleRecord;
class JSObject;
class JSPromise;
class JSString;
class JSValue;
class Microtask;
class RuntimeFlags;
class ScriptFetcher;
class SourceOrigin;
class Structure;
class QueuedTask;

enum class CompilationType;
enum class ScriptExecutionStatus;

namespace AOT {
struct ModuleHost;
}

enum class JSPromiseRejectionOperation : unsigned {
    Reject, // When a promise is rejected without any handlers.
    Handle, // When a handler is added to a rejected promise for the first time.
};

struct GlobalObjectMethodTable {
    bool (*supportsRichSourceInfo)(const JSGlobalObject*);
    bool (*shouldInterruptScript)(const JSGlobalObject*);
    RuntimeFlags (*javaScriptRuntimeFlags)(const JSGlobalObject*);
    bool (*shouldInterruptScriptBeforeTimeout)(const JSGlobalObject*);

    // Allows the host to define which module type is allowed (can be handled by the host)
    // besides JS/WASM/JSON/text, which are handled by JSC.
    // https://html.spec.whatwg.org/multipage/webappapis.html#module-type-allowed
    bool (*moduleTypeIsAllowed)(ScriptFetchParameters::Type);

    JSPromise* (*moduleLoaderImportModule)(JSGlobalObject*, JSModuleLoader*, JSString*, RefPtr<ScriptFetchParameters>, const SourceOrigin&, ModulePhase);
    Identifier (*moduleLoaderResolve)(JSGlobalObject*, JSModuleLoader*, JSValue, JSValue, RefPtr<ScriptFetcher>, bool useImportMap);
    JSPromise* (*moduleLoaderFetch)(JSGlobalObject*, JSModuleLoader*, JSValue key, const String& referrer, RefPtr<ScriptFetchParameters>, RefPtr<ScriptFetcher>);
    JSObject* (*moduleLoaderCreateImportMetaProperties)(JSGlobalObject*, JSModuleLoader*, JSValue, JSModuleRecord*, RefPtr<ScriptFetcher>);
    JSValue (*moduleLoaderEvaluate)(JSGlobalObject*, JSModuleLoader*, JSValue key, JSValue moduleRecordValue, RefPtr<ScriptFetcher>, JSValue awaitedValue, JSValue resumeMode);

    void (*promiseRejectionTracker)(JSGlobalObject*, JSPromise*, JSPromiseRejectionOperation);
    void (*reportUncaughtExceptionAtEventLoop)(JSGlobalObject*, Exception*);

    // For most contexts this is just the global object. For JSDOMWindow, however, this is the JSDocument.
    JSObject* (*currentScriptExecutionOwner)(JSGlobalObject*);

    ScriptExecutionStatus (*scriptExecutionStatus)(JSGlobalObject*, JSObject* scriptExecutionOwner);
    void (*reportViolationForUnsafeEval)(JSGlobalObject*, const String&);
    String (*defaultLanguage)();
#if ENABLE(WEBASSEMBLY)
    void (*compileStreaming)(JSGlobalObject*, JSPromise*, JSValue, std::optional<WebAssemblyCompileOptions>&&);
    void (*instantiateStreaming)(JSGlobalObject*, JSPromise*, JSValue, JSObject* importObject, std::optional<WebAssemblyCompileOptions>&&);
#else
    void* compileStreamingPlaceholder; // placeholders to make positional initializers consistent
    void* instantiateStreamingPlaceholder;
#endif
    JSGlobalObject* (*deriveShadowRealmGlobalObject)(JSGlobalObject*);
    String (*codeForEval)(JSGlobalObject*, JSValue);
    bool (*canCompileStrings)(JSGlobalObject*, CompilationType, String, const ArgList&);
    Structure* (*trustedScriptStructure)(JSGlobalObject*);
#if USE(BUN_JSC_ADDITIONS)
    JSValue (*requireBuiltinModule)(JSGlobalObject*, uint32_t id);
    JSValue (*nativeBinding)(JSGlobalObject*, uint32_t index);
    const AOT::ModuleHost* moduleHost { nullptr };
    // The module source object of a module that the engine has none for, or nullptr. It can throw, and it is called until
    // it returns an object, which the record keeps. With a null record the loader asks before it makes one: the host throws.
    JSObject* (*moduleLoaderModuleSource)(JSGlobalObject*, JSModuleLoader*, const Identifier& moduleKey, AbstractModuleRecord* record) { nullptr };
#endif
};

} // namespace JSC
