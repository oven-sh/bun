#include "root.h"

#include "NodeTTYModule.h"

using namespace JSC;

#if OS(WINDOWS)
extern "C" bool Bun__isatty(int32_t fd);
#endif

namespace Zig {

JSC_DEFINE_HOST_FUNCTION(jsFunctionTty_isatty, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    JSValue argument = callFrame->argument(0);
    if (!argument.isInt32AsAnyInt()) {
        return JSValue::encode(jsBoolean(false));
    }

    int fd = argument.asInt32AsAnyInt();

#if !OS(WINDOWS)
    bool isTTY = isatty(fd);
#else
    bool isTTY = Bun__isatty(fd);
#endif

    return JSValue::encode(jsBoolean(isTTY));
}

} // namespace Zig
