#pragma once

#include "root.h"
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/StackFrame.h>

// The executable was started as `node`. Written before any thread is started.
extern "C" const bool Bun__pretendsToBeNode;

namespace Zig {
class GlobalObject;
}

namespace Bun {

// The checker of internal/main/syntax.ts.
JSC::JSFunction* createCheckSyntax(JSC::JSGlobalObject*);

void installNodeConsoleMethods(JSC::JSGlobalObject*, JSC::JSObject* console);
WTF::String nodeStyleModuleURL(const WTF::String&);
WTF::String nodeStyleSourceURL(const JSC::StackFrame&, const WTF::String&);
// `TypeError [ERR_INVALID_ARG_TYPE]`, which heads the stack.
WTF::String nodeErrorNameWithCode(JSC::VM&, JSC::ErrorInstance*, const WTF::String& name);
bool isCommonJSWrapper(const JSC::StackFrame&);
// The position, and the line that it points into.
WTF::String formatUnsettledAwait(Zig::GlobalObject*, const WTF::String& key, int line, int column);

}
