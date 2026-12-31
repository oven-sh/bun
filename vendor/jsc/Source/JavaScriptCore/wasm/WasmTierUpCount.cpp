/*
 * Copyright (C) 2019 Apple Inc. All rights reserved.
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
#include "WasmTierUpCount.h"

#if ENABLE(WEBASSEMBLY_OMGJIT) || ENABLE(WEBASSEMBLY_BBQJIT)

#include "WasmOSREntryData.h"
#include <wtf/TZoneMallocInlines.h>

namespace JSC::Wasm {

WTF_MAKE_TZONE_ALLOCATED_IMPL(TierUpCount);

TierUpCount::TierUpCount(size_t functionSize)
{
    // Large functions cost more to compile in OMG and their call profiles take longer to mature,
    // so BBQ->OMG thresholds scale sublinearly with bytecode size above the reference size.
    //
    // Formula:
    //   scale     = clamp(max(1, (functionSize / reference) ^ exponent), 1, maxFactor)
    //   threshold = round(baseThreshold * scale)
    //
    // Defaults (baseThreshold = 25000, reference = 128 B, exponent = 0.375, maxFactor = 16):
    //
    //   functionSize |  scale | threshold
    //   -------------+--------+----------
    //          128 B |  1.00x |     25000
    //          256 B |  1.30x |     32421
    //          512 B |  1.68x |     42045
    //         1024 B |  2.18x |     54525
    //         4096 B |  3.67x |     91700
    //        16384 B |  6.17x |    154221
    //        65536 B | 10.37x |    259368
    //       262144 B | 16.00x |    400000  (cap)
    double scale = wasmPowerLawScale(static_cast<double>(functionSize), Options::wasmOMGThresholdFunctionSizeReference(), Options::wasmOMGThresholdFunctionSizeExponent());
    float maxFactor = clampTo<float>(Options::wasmOMGThresholdMaximumFunctionSizeFactor(), 1.0f);
    m_thresholdScale = clampTo<float>(scale, 1.0f, maxFactor);
    setNewThreshold(scaledThreshold(Options::thresholdForOMGOptimizeAfterWarmUp()));
    m_compilationStatusForOMG.fill(CompilationStatus::NotCompiled);
    m_compilationStatusForOMGForOSREntry.fill(CompilationStatus::NotCompiled);
}

TierUpCount::~TierUpCount() = default;

OSREntryData& TierUpCount::addOSREntryData(FunctionCodeIndex functionIndex, uint32_t loopIndex, StackMap&& stackMap)
{
    m_osrEntryData.append(makeUnique<OSREntryData>(functionIndex, loopIndex, WTF::move(stackMap)));
    return *m_osrEntryData.last().get();
}

OSREntryData& TierUpCount::osrEntryData(uint32_t loopIndex)
{
    return *m_osrEntryData[loopIndex];
}

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY_OMGJIT) || ENABLE(WEBASSEMBLY_BBQJIT)
