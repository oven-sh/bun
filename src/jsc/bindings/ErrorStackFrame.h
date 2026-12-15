#pragma once

#include "root.h"
#include "headers-handwritten.h"
#include "JavaScriptCore/BytecodeIndex.h"

namespace Bun {

// What node:vm runs is reported as in Node.js, however the executable was started.
bool isNodeVMCode(JSC::CodeBlock*);
bool isNodeVMModuleCode(JSC::CodeBlock*);
ZigStackFramePosition getAdjustedPositionForBytecode(JSC::CodeBlock* code, JSC::BytecodeIndex bc);
// The start of the statement for a `throw`.
ZigStackFramePosition getThrowPositionForBytecode(JSC::CodeBlock* code, JSC::BytecodeIndex bc);

struct SourceLineInfo {
    StringView text;
    // One-based, in `text`.
    unsigned column;
};
// The line of the text that `code` was compiled from.
SourceLineInfo sourceLineAt(JSC::CodeBlock* code, const ZigStackFramePosition&);

} // namespace Bun
