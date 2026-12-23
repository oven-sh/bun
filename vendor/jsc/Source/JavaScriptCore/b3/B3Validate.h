/*
 * Copyright (C) 2015 Apple Inc. All rights reserved.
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

#if ENABLE(B3_JIT)

#include <memory>
#include <optional>
#include <wtf/FastMalloc.h>
#include <wtf/Vector.h>
#include <wtf/text/UTF8CStringView.h>

namespace JSC::B3 {

class BasicBlock;
class Dominators;
class Procedure;

enum class ValidationRule : uint8_t {
    Upstream,
    LoopPoll,
    PureFunction,
    Relocatable,
    KnownRange,
    KnownDereferenceableBytes,
    KnownInduction,
    TerminalResult,
    SuccessorClobbers,
    OpcodeEverAdded,
};

// What the last validation of a procedure looked at, for a client that validates after each phase.
struct ValidatedForm {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(ValidatedForm);

    ValidatedForm();
    ~ValidatedForm();

    uint64_t hashOfControlFlow { 0 };
    uint64_t hashOfValues { 0 };
    // These follow from the control flow alone.
    std::unique_ptr<Dominators> dominators;
    Vector<BasicBlock*> blocksInPostOrder;
};

JS_EXPORT_PRIVATE void validate(Procedure&, UTF8CStringView dumpBefore = { });

// The same, but for a phase that left the procedure as the last validation found it.
void validateAfterPhase(Procedure&, UTF8CStringView dumpBefore = { });

JS_EXPORT_PRIVATE std::optional<ValidationRule> findViolatedRule(Procedure&);

} // namespace JSC::B3

#endif // ENABLE(B3_JIT)
