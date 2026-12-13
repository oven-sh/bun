#include "root.h"
#include "ZigSourceProvider.h"
#include <JavaScriptCore/ControlFlowProfiler.h>

using namespace JSC;

static_assert(sizeof(BasicBlockRange) == 24 && offsetof(BasicBlockRange, m_hasExecuted) == 8 && offsetof(BasicBlockRange, m_executionCount) == 16, "BasicBlockRange in CodeCoverage.rs");

extern "C" bool CodeCoverage__withBlocksAndFunctions(
    JSC::VM* vmPtr,
    JSC::SourceID sourceID,
    void* ctx,
    void (*blockCallback)(void* ctx, FfiSlice<JSC::BasicBlockRange> ranges, size_t functionOffset))
{
    VM& vm = *vmPtr;
    // The report is written after the tests, when the API lock has been let go.
    JSC::JSLockHolder locker(vm);

    auto basicBlocks = vm.controlFlowProfiler()->getBasicBlocksForSourceIDWithoutFunctionRange(
        sourceID, vm);

    if (basicBlocks.isEmpty()) {
        blockCallback(ctx, {}, 0);
        return true;
    }

    size_t functionStartOffset = basicBlocks.size();

    auto functionRanges = vm.functionHasExecutedCache()->getFunctionRanges(sourceID);

    basicBlocks.reserveCapacity(functionRanges.size() + basicBlocks.size());

    for (const auto& functionRange : functionRanges) {
        // A generator or an async function is one function, and a static block is none.
        auto parseMode = std::get<3>(functionRange);
        if (JSC::isProgramOrModuleParseMode(parseMode) || JSC::isGeneratorOrAsyncFunctionBodyParseMode(parseMode) || parseMode == JSC::SourceParseMode::ClassStaticBlockMode)
            continue;
        BasicBlockRange range;
        range.m_hasExecuted = std::get<0>(functionRange);
        range.m_startOffset = static_cast<int>(std::get<1>(functionRange));
        range.m_endOffset = static_cast<int>(std::get<2>(functionRange));
        range.m_executionCount = range.m_hasExecuted
            ? 1
            : 0; // This is a hack. We don't actually count this.
        basicBlocks.append(range);
    }

    blockCallback(ctx, { basicBlocks.begin(), basicBlocks.size() }, functionStartOffset);
    return true;
}
