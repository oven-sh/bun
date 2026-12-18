#pragma once

#include "root.h"
#include "headers-handwritten.h"
#include "JavaScriptCore/BytecodeIndex.h"

namespace Bun {

/// Where the lines of a stack frame end in the code that Bun prints.
inline bool endsLine(char16_t character) { return character == '\n' || character == 0x2028 || character == 0x2029; }

ZigStackFramePosition getAdjustedPositionForBytecode(JSC::CodeBlock* code, JSC::BytecodeIndex bc);

} // namespace Bun
