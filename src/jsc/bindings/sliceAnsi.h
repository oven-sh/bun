#pragma once

#include "root.h"

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionBunSliceAnsi);

// A null string stands for the whole text, and nothing for no memory.
std::optional<WTF::String> sliceAnsiText(WTF::StringView, double start, double end, WTF::StringView ellipsis, size_t ellipsisWidth, bool ambiguousIsWide);

}
