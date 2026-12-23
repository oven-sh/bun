/*
 * Copyright (C) 2017-2024 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <wtf/Platform.h>

#if ENABLE(WEBASSEMBLY_DEBUGGER)

#include "JSExportMacros.h"
#include "WasmModuleInformation.h"
#include <cstdint>
#include <optional>
#include <wtf/DataLog.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/Vector.h>
#include <wtf/text/WTFString.h>

namespace JSC::Wasm {

struct Type;
class FunctionCodeIndex;

struct FunctionDebugInfo {
    NODELETE JS_EXPORT_PRIVATE HashSet<uint32_t>* findNextInstructions(uint32_t offset);
    void addNextInstruction(uint32_t offset, uint32_t nextInstruction);
    void addInstructionStart(uint32_t offset) { instructionStarts.add(offset); }
    void addLocalType(Type);

    using OffsetToNextInstructions = HashMap<uint32_t, HashSet<uint32_t>>;
    OffsetToNextInstructions offsetToNextInstructions;
    HashSet<uint32_t> instructionStarts;
    Vector<Type> locals;
};

struct ModuleDebugInfo {
    WTF_MAKE_TZONE_ALLOCATED(ModuleDebugInfo);

public:
    ModuleDebugInfo() = default;

    void takeSource(Vector<uint8_t>&& source) { this->source = WTF::move(source); }

    Vector<uint8_t> source;
    using FunctionIndexToData = HashMap<size_t, FunctionDebugInfo>;
    FunctionIndexToData functionIndexToData;

    mutable std::optional<String> cachedDeclaredName;
};

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY_DEBUGGER)
