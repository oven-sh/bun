/*
 * Copyright (C) 2016 Apple Inc. All rights reserved.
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
#include "WasmCallingConvention.h"

#if ENABLE(WEBASSEMBLY)

#include <wtf/NeverDestroyed.h>

namespace JSC::Wasm {

const JSCallingConvention& jsCallingConvention()
{
    static NeverDestroyed<JSCallingConvention> staticJSCallingConvention(Vector<GPRReg>(), Vector<FPRReg>(), RegisterSet::calleeSaveRegisters());

    return staticJSCallingConvention;
}

const WasmCallingConvention& wasmCallingConvention()
{
    static NeverDestroyed<WasmCallingConvention> staticWasmCallingConvention(
        [] {
            // One value per GPR.
            constexpr unsigned numberOfArgumentGPRs = GPRInfo::numberOfArgumentRegisters;
            Vector<GPRReg> gprArgumentRegisters(numberOfArgumentGPRs);
            for (unsigned i = 0; i < numberOfArgumentGPRs; ++i)
                gprArgumentRegisters[i] = GPRInfo::toArgumentRegister(i);
            return gprArgumentRegisters;
        }(),
        [] {
            Vector<FPRReg> fprArgumentRegisters(FPRInfo::numberOfArgumentRegisters);
            for (unsigned i = 0; i < FPRInfo::numberOfArgumentRegisters; ++i)
                fprArgumentRegisters[i] = FPRInfo::toArgumentRegister(i);
            return fprArgumentRegisters;
        }(),
        [] {
            RegisterSet scratch = RegisterSet::allGPRs();
            scratch.exclude(RegisterSet::vmCalleeSaveRegisters().includeWholeRegisterWidth());
            scratch.exclude(RegisterSet::macroClobberedGPRs());
            scratch.exclude(RegisterSet::reservedHardwareRegisters());
            scratch.exclude(RegisterSet::stackRegisters());
            for (unsigned i = 0; i < GPRInfo::numberOfArgumentRegisters; ++i)
                scratch.remove(GPRInfo::toArgumentRegister(i));

            Vector<GPRReg> scratchGPRs;
            for (Reg reg : scratch)
                scratchGPRs.append(reg.gpr());

            // Need at least one JSValue and an additional GPR
            RELEASE_ASSERT(scratchGPRs.size() >= 2);

            return scratchGPRs;
        }(),
        RegisterSet::calleeSaveRegisters());

    return staticWasmCallingConvention;
}

} // namespace JSC::Wasm

#endif // ENABLE(B3_JIT)
