#pragma once

#include "root.h"

namespace Bun {

JSC::Structure* createUtilInspectOptionsStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject);

// internalBinding('util').getOwnNonIndexProperties(object, filter)
JSC_DECLARE_HOST_FUNCTION(jsFunctionGetOwnNonIndexProperties);
JSC_DECLARE_HOST_FUNCTION(jsFunctionPreviewEntries);
JSC_DECLARE_HOST_FUNCTION(jsFunctionGetCallerSource);
JSC_DECLARE_HOST_FUNCTION(jsFunctionGetOriginalConstructorName);

// `util.inspect(value, options)`. Not for a program that was compiled ahead of time.
WTF::String inspectLikeNode(Zig::GlobalObject*, JSC::JSValue value, JSC::JSValue options);

}
