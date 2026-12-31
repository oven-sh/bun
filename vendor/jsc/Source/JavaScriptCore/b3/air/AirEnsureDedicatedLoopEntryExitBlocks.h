/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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

namespace JSC::B3::Air {

class Code;

// Ensures every natural loop has dedicated entry and exit blocks so that fixup code
// (e.g. register transfer shuffles for live range splitting) can be inserted at loop
// boundaries. Specifically:
//
// - Entry: if any non-back-edge predecessor of the loop header has multiple successors
//   (critical entry edge), all non-back-edge predecessors are redirected through a
//   dedicated pre-header block.
//
// - Exit: if any exit successor has predecessors from outside the loop (mixed
//   predecessors), all loop predecessors of that exit successor are redirected through
//   a dedicated exit block.
//
// Unneeded blocks (where no fixup was inserted) are cleaned up by simplifyCFG later.

void ensureDedicatedLoopEntryExitBlocks(Code&);

} // namespace JSC::B3::Air

#endif // ENABLE(B3_JIT)
