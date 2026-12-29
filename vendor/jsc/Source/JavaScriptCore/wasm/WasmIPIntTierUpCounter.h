/*
 * Copyright (C) 2023 Apple Inc. All rights reserved.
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

#if ENABLE(WEBASSEMBLY)

#include "ExecutionCounter.h"
#include "MemoryMode.h"
#include "Options.h"
#include <wtf/FixedVector.h>
#include <wtf/HashMap.h>
#include <wtf/MathExtras.h>

namespace JSC::Wasm {

using IPIntPC = uint32_t;

// Power-law scale factor: max(1, (value / reference) ^ exponent).
// Values at or below reference stay at 1; larger values grow linearly (exponent = 1)
// or sublinearly (0 < exponent < 1).
inline double wasmPowerLawScale(double value, double reference, double exponent)
{
    if (!(value > 0) || !(reference > 0) || !(exponent > 0))
        return 1;
    double ratio = value / reference;
    if (!(ratio > 1))
        return 1;
    if (exponent == 1)
        return ratio;
    if (exponent == 0.5)
        return std::sqrt(ratio);
    if (exponent == 0.25)
        return std::sqrt(std::sqrt(ratio));
    return std::pow(ratio, exponent);
}

// Loop tier-up increment:
//   clamp(round(max(1, (max(expectedIterationCost, 1) / reference) ^ exponent)), 1, wasmMaximumLoopTierUpCount)
//
// expectedIterationCost is the structural estimate of opcodes executed per iteration
// (computed by FunctionParser). Larger loop bodies earn more credit per iteration,
// bounded by wasmMaximumLoopTierUpCount (default 16).
inline int32_t wasmLoopTierUpIncrement(double expectedIterationCost, double reference, double exponent)
{
    double count = wasmPowerLawScale(std::max(expectedIterationCost, 1.0), reference, exponent);
    return clampTo<int32_t>(std::round(count), 1, std::max<int32_t>(1, Options::wasmMaximumLoopTierUpCount()));
}

enum class CompilationError : uint8_t {
    Default = 0,
    OutOfMemory,
    Parse
};

class IPIntTierUpCounter : public BaselineExecutionCounter {
    WTF_MAKE_NONCOPYABLE(IPIntTierUpCounter);

public:
    // Per-memory-mode BBQ compilation state for this function.
    //
    // Tracks only whether a BBQPlan is in flight or permanently failed; whether a BBQCallee
    // is currently alive (active or retired-but-uncollected) is queried directly from the
    // CalleeGroup's BBQ slot under m_lock.
    //
    //   Idle --(no live BBQCallee in slot)--> Compiling --(error)--> Failed
    //     ^                                       |
    //     +-----------(callee installed)----------+
    //
    // While Idle with a live BBQCallee in the slot, IPInt does not start a new compile:
    // loop OSR reuses the existing callee, and replacing a live retired BBQCallee would
    // hide it from CalleeGroup::updateCallsitesToCallUs() before its direct calls are repatched.
    // Once a retired BBQCallee is destroyed, the weak slot becomes empty and Idle allows a
    // fresh compile without any state transition at retirement time.
    enum class CompilationStatus : uint8_t {
        Idle = 0,
        Compiling,
        Failed,
    };

    struct OSREntryData {
        uint32_t loopIndex;
        uint32_t numberOfStackValues;
        uint32_t tryDepth;
    };

    IPIntTierUpCounter(HashMap<IPIntPC, OSREntryData>&& osrEntryData)
        : m_osrEntryData(WTF::move(osrEntryData))
    {
        optimizeAfterWarmUp();
        m_compilationStatus.fill(CompilationStatus::Idle);
    }

    // IPInt->BBQ tier-up charges the counter in proportion to the estimated opcodes executed
    // so tier-up tracks time spent in the interpreter (default threshold = 100).
    //
    // Per-call work is split across the prologue and epilogue:
    //   prologue = clamp(wasmTierUpCountPerCall, 1, maxCall)
    //   epilogue = clamp(round(expectedFunctionCost * wasmTierUpCountPerCallOpcode), 1, maxCall - prologue)
    //
    // The fixed prologue charge ensures functions that always exit via tail call (and never
    // reach the epilogue) still tier up. The epilogue adds credit for expected non-loop opcodes
    // per call, capped so a single large call does not trigger compilation on its own.
    //
    // Defaults (perCall = 5, perCallOpcode = 0.75, maxCall = 42):
    //
    //   expectedFunctionCost | prologue | epilogue | total/call
    //   ---------------------+----------+----------+-----------
    //                      0 |       +5 |       +1 |         +6
    //                      4 |       +5 |       +3 |         +8
    //                      8 |       +5 |       +6 |        +11
    //                     16 |       +5 |      +12 |        +17
    //                     32 |       +5 |      +24 |        +29
    //                     64 |       +5 |      +37 |        +42  (cap)
    static int32_t prologueIncrement()
    {
        int32_t maxCall = std::max<int32_t>(1, Options::wasmIPIntMaximumCallTierUpCount());
        return std::clamp<int32_t>(Options::wasmTierUpCountPerCall(), 1, maxCall);
    }

    static int32_t epilogueIncrement(double expectedFunctionCost)
    {
        int32_t maxEpilogue = std::max<int32_t>(0, std::max<int32_t>(1, Options::wasmIPIntMaximumCallTierUpCount()) - prologueIncrement());
        if (!maxEpilogue)
            return 0;
        double count = expectedFunctionCost * Options::wasmTierUpCountPerCallOpcode();
        return clampTo<int32_t>(std::round(count), 1, maxEpilogue);
    }

    // Interpreter cost per loop iteration scales roughly linearly with opcodes executed, so
    // IPInt loops scale linearly above wasmIPIntLoopTierUpCostReference.
    //
    // Formula: clamp(round(max(1, (max(expectedIterationCost, 1) / reference) ^ exponent)), 1, maxLoop)
    // Defaults (reference = 8, exponent = 1, maxLoop = 16):
    //
    //   expectedIterationCost | increment
    //   ----------------------+----------
    //                       4 |        +1
    //                       8 |        +1
    //                      16 |        +2
    //                      32 |        +4
    //                      64 |        +8
    //                     128 |       +16  (cap)
    static int32_t loopIncrement(double expectedIterationCost)
    {
        return wasmLoopTierUpIncrement(expectedIterationCost, Options::wasmIPIntLoopTierUpCostReference(), Options::wasmIPIntLoopTierUpCostExponent());
    }

    void optimizeAfterWarmUp()
    {
        setNewThreshold(Options::thresholdForBBQOptimizeAfterWarmUp());
        ASSERT(Options::useWasmIPInt() || checkIfOptimizationThresholdReached());
    }

    bool checkIfOptimizationThresholdReached()
    {
        return checkIfThresholdCrossedAndSet(nullptr);
    }

    void optimizeSoon()
    {
        setNewThreshold(Options::thresholdForBBQOptimizeSoon());
    }

    const OSREntryData& osrEntryDataForLoop(IPIntPC offset) const
    {
        auto entry = m_osrEntryData.find(offset);
        RELEASE_ASSERT(entry != m_osrEntryData.end());
        return entry->value;
    }

    ALWAYS_INLINE CompilationStatus compilationStatus(MemoryMode mode) WTF_REQUIRES_LOCK(m_lock) { return m_compilationStatus[static_cast<MemoryModeType>(mode)]; }
    ALWAYS_INLINE void setCompilationStatus(MemoryMode mode, CompilationStatus status) WTF_REQUIRES_LOCK(m_lock) { m_compilationStatus[static_cast<MemoryModeType>(mode)] = status; }

    void setOSREntryData(HashMap<IPIntPC, OSREntryData>&& data) { m_osrEntryData = WTF::move(data); }

    Lock m_lock;
private:
    std::array<CompilationStatus, numberOfMemoryModes> m_compilationStatus WTF_GUARDED_BY_LOCK(m_lock);
    HashMap<IPIntPC, OSREntryData> m_osrEntryData;
};

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY)
