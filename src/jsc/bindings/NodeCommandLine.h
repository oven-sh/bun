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

void makeConsoleLikeNode(JSC::JSGlobalObject*, JSC::JSObject* console);
WTF::String urlOfModuleLikeNode(const WTF::String&);
WTF::String sourceURLLikeNode(const JSC::StackFrame&, const WTF::String&);
// `TypeError [ERR_INVALID_ARG_TYPE]`, which heads the stack.
WTF::String nameWithCodeOfNodeError(JSC::VM&, JSC::ErrorInstance*, const WTF::String& name);
bool isCommonJSWrapper(const JSC::StackFrame&);
// The position, and the line that it points into.
WTF::String textOfUnsettledAwait(Zig::GlobalObject*, const WTF::String& key, int line, int column);

}
