/*
 * Copyright (C) 2015-2016 Apple Inc. All rights reserved.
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

namespace JSC::B3 {

class Procedure;

// Does strength reduction, constant folding, canonicalization, CFG simplification, DCE, and CSE of
// values that a dominating block already computed. The goal of the phase is to dramatically reduce
// the complexity of the code. In the future, it's preferable to add optimizations to this phase
// rather than creating new optimizations because then the optimizations can feed each other.
// However, because of the many interlocking optimizations, it can be difficult to add sophisticated
// optimizations to it. For that reason CSE that has to synthesize Phis for values arriving on
// several paths lives in eliminateCommonSubexpressions.

enum class ReduceStrengthPass : uint8_t {
    Initial,
    Final,
};

JS_EXPORT_PRIVATE bool reduceStrength(Procedure&, ReduceStrengthPass = ReduceStrengthPass::Final);

} // namespace JSC::B3

#endif // ENABLE(B3_JIT)
