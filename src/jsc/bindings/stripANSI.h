#pragma once

#include "root.h"

namespace Bun {

JSC_DECLARE_HOST_FUNCTION(jsFunctionBunStripANSI);

// Nothing if there is nothing to strip, and a null string if there is no memory.
std::optional<WTF::String> stripANSIFrom(WTF::StringView);

}
