#pragma once

#include "root.h"

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionBunWrapAnsi);

// Nothing if there is no memory.
std::optional<WTF::String> wrapAnsiText(WTF::StringView, size_t columns, bool hard, bool wordWrap, bool trim, bool ambiguousIsNarrow);

}
