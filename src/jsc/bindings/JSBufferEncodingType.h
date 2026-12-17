#pragma once

#include "root.h"
#include "BufferEncodingType.h"
#include "JSDOMConvertEnumeration.h"

namespace WebCore {

template<> JSC::JSString* convertEnumerationToJS(JSC::JSGlobalObject&, BufferEncodingType);

template<> std::optional<BufferEncodingType> parseEnumeration<BufferEncodingType>(JSC::JSGlobalObject&, JSValue);
std::optional<BufferEncodingType> parseEnumerationAllowBuffer(JSC::JSGlobalObject&, JSValue);
template<> std::optional<BufferEncodingType> parseEnumerationFromString(const WTF::String&);
template<> std::optional<BufferEncodingType> parseEnumerationFromView(const WTF::StringView&);

ALWAYS_INLINE std::optional<BufferEncodingType> parseCommonEncodingName(WTF::StringView view)
{
    if (view.is8Bit()) [[likely]] {
        std::string_view name { reinterpret_cast<const char*>(view.span8().data()), view.length() };
        if (name == "utf8" || name == "utf-8")
            return BufferEncodingType::utf8;
        if (name == "hex")
            return BufferEncodingType::hex;
        if (name == "base64")
            return BufferEncodingType::base64;
        if (name == "latin1")
            return BufferEncodingType::latin1;
        if (name == "ascii")
            return BufferEncodingType::ascii;
    }
    return std::nullopt;
}

} // namespace WebCore
