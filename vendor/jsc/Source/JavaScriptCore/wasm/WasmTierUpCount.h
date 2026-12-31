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

#if ENABLE(WEBASSEMBLY_OMGJIT) || ENABLE(WEBASSEMBLY_BBQJIT)

#include "CompilationResult.h"
#include "ExecutionCounter.h"
#include "Options.h"
#include "WasmIPIntTierUpCounter.h"
#include "WasmOSREntryData.h"
#include <wtf/Atomics.h>
#include <wtf/MathExtras.h>
#include <wtf/SegmentedVector.h>
#include <wtf/StdLibExtras.h>
#include <wtf/TZoneMalloc.h>

namespace JSC::Wasm {

class OSREntryData;

// This class manages the tier up counts for Wasm binaries. The main interesting thing about
// wasm tiering up counts is that the least significant bit indicates if the tier up has already
// started. Also, wasm code does not atomically update this count. This is because we
// don't care too much if the countdown is slightly off. The tier up trigger is atomic, however,
// so tier up will be triggered exactly once.
class TierUpCount : public UpperTierExecutionCounter {
    WTF_MAKE_TZONE_ALLOCATED(TierUpCount);
    WTF_MAKE_NONCOPYABLE(TierUpCount);
public:
    enum class TriggerReason : uint8_t {
        DontTrigger,
        CompilationDone,
        StartCompilation,
    };

    enum class CompilationStatus : uint8_t {
        NotCompiled,
        StartCompilation,
        Compiled,
    };

    explicit TierUpCount(size_t functionSize);
    ~TierUpCount();

    // BBQ->OMG entry tier-up charges a fixed per-call base plus credit for the expected non-loop
    // opcodes per call. Tiny straight-line functions earn little per call because they are cheap
    // in BBQ and are typically inlined into hot callers, while larger bodies earn proportionally
    // more up to wasmBBQMaximumCallTierUpCount.
    //
    // Formula: clamp(round(wasmTierUpCountPerCall + expectedFunctionCost * wasmTierUpCountPerCallOpcode), 1, maxCall)
    // Defaults (perCall = 5, perCallOpcode = 0.75, maxCall = 240):
    //
    //   expectedFunctionCost | increment
    //   ---------------------+----------
    //                      0 |        +5
    //                      8 |       +11
    //                     16 |       +17
    //                     32 |       +29
    //                     64 |       +53
    //                    128 |      +101
    //                    256 |      +197
    //                    512 |      +240  (cap)
    static int32_t callIncrement(double expectedFunctionCost)
    {
        double count = Options::wasmTierUpCountPerCall() + expectedFunctionCost * Options::wasmTierUpCountPerCallOpcode();
        return clampTo<int32_t>(std::round(count), 1, std::max<int32_t>(1, Options::wasmBBQMaximumCallTierUpCount()));
    }

    // A loop that runs long in one activation can trigger OMG before later phases produce call
    // profiles to inline from, so BBQ loops are charged sublinearly (sqrt above reference).
    //
    // Formula: clamp(round(max(1, (max(expectedIterationCost, 1) / reference) ^ exponent)), 1, maxLoop)
    // Defaults (reference = 32, exponent = 0.5, maxLoop = 16):
    //
    //   expectedIterationCost | increment
    //   ----------------------+----------
    //                      32 |        +1
    //                      64 |        +1
    //                     128 |        +2
    //                     512 |        +4
    //                    2048 |        +8
    //                    8192 |       +16  (cap)
    static int32_t loopIncrement(double expectedIterationCost)
    {
        return wasmLoopTierUpIncrement(expectedIterationCost, Options::wasmBBQLoopTierUpCostReference(), Options::wasmBBQLoopTierUpCostExponent());
    }

    SegmentedVector<TriggerReason, 16>& osrEntryTriggers() LIFETIME_BOUND { return m_osrEntryTriggers; }
    Vector<uint32_t>& outerLoops() LIFETIME_BOUND { return m_outerLoops; }
    Lock& getLock() LIFETIME_BOUND { return m_lock; }

    OSREntryData& addOSREntryData(FunctionCodeIndex functionIndex, uint32_t loopIndex, StackMap&&);
    NODELETE OSREntryData& osrEntryData(uint32_t loopIndex);

    void optimizeAfterWarmUp(FunctionCodeIndex functionIndex)
    {
        dataLogLnIf(Options::verboseOSR(), "\t[", functionIndex, "] OMG-optimizing after warm-up.");
        setNewThreshold(scaledThreshold(Options::thresholdForOMGOptimizeAfterWarmUp()));
    }

    bool checkIfOptimizationThresholdReached()
    {
        return checkIfThresholdCrossedAndSet(nullptr);
    }

    void dontOptimizeAnytimeSoon(FunctionCodeIndex functionIndex)
    {
        dataLogLnIf(Options::verboseOSR(), functionIndex, ": Not OMG-optimizing anytime soon.");
        deferIndefinitely();
    }

    void optimizeNextInvocation(FunctionCodeIndex functionIndex)
    {
        dataLogLnIf(Options::verboseOSR(), functionIndex, ": OMG-optimizing next invocation.");
        setNewThreshold(0);
    }

    void optimizeSoon(FunctionCodeIndex functionIndex)
    {
        dataLogLnIf(Options::verboseOSR(), functionIndex, ": OMG-optimizing soon.");
        // FIXME: Need adjustment once we get more information about wasm functions.
        setNewThreshold(scaledThreshold(Options::thresholdForOMGOptimizeSoon()));
    }

    void setOptimizationThresholdBasedOnCompilationResult(FunctionCodeIndex functionIndex, CompilationResult result)
    {
        switch (result) {
        case CompilationResult::CompilationSuccessful:
            optimizeNextInvocation(functionIndex);
            return;
        case CompilationResult::CompilationFailed:
            dontOptimizeAnytimeSoon(functionIndex);
            return;
        case CompilationResult::CompilationDeferred:
            optimizeAfterWarmUp(functionIndex);
            return;
        case CompilationResult::CompilationInvalidated:
            // This is weird - it will only happen in cases when the DFG code block (i.e.
            // the code block that this JITCode belongs to) is also invalidated. So it
            // doesn't really matter what we do. But, we do the right thing anyway. Note
            // that us counting the reoptimization actually means that we might count it
            // twice. But that's generally OK. It's better to overcount reoptimizations
            // than it is to undercount them.
            optimizeAfterWarmUp(functionIndex);
            return;
        }
        RELEASE_ASSERT_NOT_REACHED();
    }

    ALWAYS_INLINE CompilationStatus compilationStatusForOMG(MemoryMode mode) { return m_compilationStatusForOMG[static_cast<MemoryModeType>(mode)]; }
    ALWAYS_INLINE void setCompilationStatusForOMG(MemoryMode mode, CompilationStatus status) { m_compilationStatusForOMG[static_cast<MemoryModeType>(mode)] = status; }

    ALWAYS_INLINE CompilationStatus compilationStatusForOMGForOSREntry(MemoryMode mode) { return m_compilationStatusForOMGForOSREntry[static_cast<MemoryModeType>(mode)]; }
    ALWAYS_INLINE void setCompilationStatusForOMGForOSREntry(MemoryMode mode, CompilationStatus status) { m_compilationStatusForOMGForOSREntry[static_cast<MemoryModeType>(mode)] = status; }

    Lock m_lock;
    std::array<CompilationStatus, numberOfMemoryModes> m_compilationStatusForOMG;
    std::array<CompilationStatus, numberOfMemoryModes> m_compilationStatusForOMGForOSREntry;
    float m_thresholdScale { 1 };
    SegmentedVector<TriggerReason, 16> m_osrEntryTriggers;
    Vector<uint32_t> m_outerLoops;
    Vector<std::unique_ptr<OSREntryData>> m_osrEntryData;

private:
    int32_t scaledThreshold(int32_t threshold) const
    {
        if (threshold == std::numeric_limits<int32_t>::max() || threshold <= 0)
            return threshold;
        return clampTo<int32_t>(std::round(threshold * static_cast<double>(m_thresholdScale)), 1, std::numeric_limits<int32_t>::max() / 2);
    }
};

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY_OMGJIT) || ENABLE(WEBASSEMBLY_BBQJIT)
