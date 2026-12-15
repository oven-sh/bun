#pragma once

#include "../bindings/ZigGlobalObject.h"
#include <JavaScriptCore/JSGlobalObject.h>

namespace JSC {
class JSSourceCode;
}

namespace Bun {
class JSModuleGraph;
}

namespace Zig {

// Fills in the exports from `source`. The return value means the same as JSC::SyntheticSourceProvider::LazySyntheticSourceGenerator's.
using SyntheticModuleGenerator = JSC::JSObject* (*)(JSC::JSValue source, JSC::JSGlobalObject*, Vector<JSC::Identifier, 4>& exportNames, JSC::MarkedArgumentBuffer& exportValues);

// The JSSourceCode keeps `source` alive. A JSC::Strong in the provider would leak both, because `source`'s global object
// holds the module registry, which holds the JSSourceCode.
JSC::JSSourceCode* createSyntheticSourceCode(JSC::VM&, JSC::JSValue source, SyntheticModuleGenerator, const WTF::String& moduleKey, bool hasLiveExports = false);

JSC::JSSourceCode* createObjectModuleSourceCode(JSC::VM&, JSC::JSObject* object, const WTF::String& moduleKey);

// What require() of a module returns once an import has loaded it.
enum class RequireReturns : bool {
    Namespace,
    // What a loader made of a file (JSON, TOML, the path of an asset): what require() returns when it loads the file itself.
    // The record of the module says so (JSC::AbstractModuleRecord::isValue()).
    DefaultExport,
};

// Whether the properties of the value of a file of data are named exports of its module, unless the value is an array or
// no object.
enum class NamedExports : bool {
    No,
    OfObject,
};

// The source of the module that an import makes of a file of data. `value` is what the loader has made of the file for
// this import.
//
// With RequireReturns::DefaultExport, the module and the require cache of `graph` (the global object's for null) share one
// value: where require() has made the value of the file under `key` (Bun::JSCommonJSModule::holdsValueOfFile) by the time
// the module is made, the default export is that value. The named exports stay the properties of `value`, and one that is
// an object in both values is the object that require() has.
JSC::JSSourceCode* createDataModuleSourceCode(GlobalObject*, JSC::JSValue value, NamedExports, RequireReturns, Bun::JSModuleGraph* graph, JSC::JSString* key, const WTF::String& moduleKey);

JSC::JSSourceCode* createJSValueExportDefaultObjectSourceCode(JSC::VM&, JSC::JSValue value, const WTF::String& moduleKey);

// As above, without the `__esModule` marker.
JSC::JSSourceCode* createJSValueExportDefaultOnlySourceCode(GlobalObject*, JSC::JSValue value, WTF::String&& sourceURL);

} // namespace Zig
