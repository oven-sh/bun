#include "root.h"
#include "JS2Native.h"

#include <JavaScriptCore/BuiltinUtils.h>
#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/JSGlobalObject.h>

#include "ZigGlobalObject.h"

#include "GeneratedJS2Native.h"
#include "wtf/Assertions.h"

namespace Bun {
namespace JS2Native {

JSC::JSValue nativeBinding(JSC::JSGlobalObject* globalObject, uint32_t index)
{
    RELEASE_ASSERT(
        index < JS2NATIVE_COUNT,
        "In call to $lazy, got invalid id '%u'. This is a bug in Bun's JS2Native code generator.",
        index);
    return JS2NativeGenerated::callJS2Native(index, uncheckedDowncast<Zig::GlobalObject>(globalObject));
}

JSC::JSValue nativeBindingNamed(JSC::JSGlobalObject* globalObject, const WTF::String& fileAndSymbol)
{
    for (uint32_t index = 0; auto name : StringView(JS2NATIVE_NAMES ""_s).split(' ')) {
        if (name == fileAndSymbol)
            return nativeBinding(globalObject, index);
        index++;
    }
    return JSC::jsUndefined();
}

// This is the implementation of the generated $lazy
JSC_DEFINE_HOST_FUNCTION(jsDollarLazy, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    JSC::JSValue target = callFrame->uncheckedArgument(0);

#if ASSERT_ENABLED
    ASSERT_WITH_MESSAGE(target.isInt32(), "In call to $lazy: expected Int32, got %s", makeUTF8CString(target.toWTFString(lexicalGlobalObject)).legacyCStringPointer());
#endif

    return JSValue::encode(nativeBinding(lexicalGlobalObject, target.asInt32()));
}

} // namespace JS2Native
} // namespace Bun
