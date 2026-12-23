#include "../bindings/ZigGlobalObject.h"
#include "GeneratedStringDecoder.h"
#include <JavaScriptCore/JSGlobalObject.h>

namespace Zig {

DEFINE_NATIVE_MODULE(NodeStringDecoder)
{
    INIT_NATIVE_MODULE(NodeStringDecoder, 1);

    put(JSC::Identifier::fromString(vm, "StringDecoder"_s),
        Bun::Bindgen::constructorForClass<Bun::Bindgen::Generated::JSStringDecoder>(globalObject));

    RETURN_NATIVE_MODULE();
}

} // namespace Zig
