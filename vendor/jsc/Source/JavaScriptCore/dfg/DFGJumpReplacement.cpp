/*
 * Copyright (C) 2013-2017 Apple Inc. All rights reserved.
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

#include "config.h"
#include "DFGJumpReplacement.h"

#if ENABLE(DFG_JIT)

#include "MacroAssembler.h"
#include "Options.h"

namespace JSC::DFG {

void JumpReplacement::fire()
{
    dataLogLnIf(Options::dumpDisassembly(),
        "Firing jump replacement watchpoint from ", RawPointer(m_source.dataLocation()),
        " to ", RawPointer(m_destination.dataLocation()));
    MacroAssembler::replaceWithJump(m_source, m_destination);
}

void JumpReplacement::installVMTrapBreakpoint()
{
    dataLogLnIf(Options::dumpDisassembly(),
        "Inserting VMTrap breakpoint at ", RawPointer(m_source.dataLocation()));
#if ENABLE(SIGNAL_BASED_VM_TRAPS)
    MacroAssembler::replaceWithVMHalt(m_source);
#else
    UNREACHABLE_FOR_PLATFORM();
#endif
}

void JumpReplacement::installCrash()
{
    dataLogLnIf(Options::dumpDisassembly(),
        "Inserting crash at ", RawPointer(m_source.dataLocation()));
    MacroAssembler::replaceWithVMHalt(m_source);
}

} // namespace JSC::DFG

#endif // ENABLE(DFG_JIT)

