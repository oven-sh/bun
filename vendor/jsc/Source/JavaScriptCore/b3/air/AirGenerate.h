/*
 * Copyright (C) 2015-2017 Apple Inc. All rights reserved.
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

#include "B3Common.h"
#include <span>

namespace JSC {

class CCallHelpers;

namespace B3::Air {

class Code;
struct GenerationContext;

// This takes an Air::Code that hasn't had any stack allocation and optionally hasn't had any
// register allocation and does both of those things.
JS_EXPORT_PRIVATE void prepareForGeneration(Code&);

// This does the same to a batch of Air::Codes, one phase at a time: each Code gets the code it would
// get alone. A Code whose Procedure fails (see Procedure::report()) skips the remaining phases.
JS_EXPORT_PRIVATE void prepareForGeneration(std::span<Code* const>);

// This generates the code using the given CCallHelpers instance. Note that this may call callbacks
// in the supplied code as it is generating.
JS_EXPORT_PRIVATE void generate(Code&, CCallHelpers&);

#if HAVE(MUST_TAIL_CALL)
void generateCode(Code&, CCallHelpers&, GenerationContext&);
#endif

} // namespace B3::Air
} // namespace JSC

#endif // ENABLE(B3_JIT)
