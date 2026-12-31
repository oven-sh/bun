/*
 * Copyright (C) 2016-2024 Apple Inc. All rights reserved.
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

#include "WasmOps.h"
#include <wtf/Platform.h>

#if ENABLE(WEBASSEMBLY)

#include "AirArg.h"
#include "WasmOpcodeCounter.h"
#include "WasmParser.h"
#include "WasmTypeDefinitionInlines.h"
#include <array>
#include <wtf/DataLog.h>
#include <wtf/ListDump.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/text/MakeString.h>

#if HAVE(MUST_TAIL_CALL)
#define WASM_PARSER_PRESERVE_NONE PRESERVE_NONE
#else
#define WASM_PARSER_PRESERVE_NONE
#endif

namespace JSC::Wasm {

class ConstExprGenerator;

enum class BlockType {
    If,
    Else,
    Block,
    Loop,
    TopLevel,
    Try,
    TryTable,
    Catch,
};

enum class CatchKind {
    Catch = 0x00,
    CatchRef = 0x01,
    CatchAll = 0x02,
    CatchAllRef = 0x03,
};
OVERLOAD_RELATIONAL_OPERATORS_FOR_ENUM_CLASS_WITH_INTEGRALS(CatchKind);

struct ControlRef {
    size_t m_index { 0 };
};

template<typename Control, typename Expression, typename Call, bool tracksExecutionCost = false>
struct FunctionParserTypes {
    using ControlType = Control;
    using ExpressionType = Expression;
    using CallType = Call;

    class TypedExpression {
    public:
        TypedExpression()
            : m_type(Types::Void)
        {
        }

        TypedExpression(Type type, ExpressionType value)
            : m_type(type)
            , m_value(value)
        {
        }

        Type type() const { return m_type; }
        void setType(Type type) { m_type = type; }

        ExpressionType& value() LIFETIME_BOUND { return m_value; }
        ExpressionType value() const { return m_value; }
        operator ExpressionType() const { return m_value; }

        ExpressionType operator->() const { return m_value; }

        void dump(PrintStream& out) const
        {
            out.print(m_value, ": "_s, m_type);
        }

    private:
        Type m_type;
        ExpressionType m_value;
    };
    using Stack = Vector<TypedExpression, 16, UnsafeVectorOverflow>;

    struct EmptyControlExecutionCostState { };

    // Tier-up counters are charged by the number of opcodes a loop iteration, or a call outside of
    // its loops, is expected to execute. The estimate assumes each arm of an if or br_if is taken
    // half of the time and every br_table target is equally likely, so a large switch costs about
    // one arm, not the sum of its arms.
    struct ControlExecutionCostState {
        union {
            struct {
                double endInstructionCost;
                double elseInstructionCost;
            } block { 0, 0 };
            struct {
                double savedInstructionCost;
                double savedRegionCost;
                int32_t savedInnermostRegion;
            } region;
        };
    };

    struct ControlEntry {
        // FIXME: This field is dead on every ControlEntry that isn't an `if` with
        // args. On JetStream3, 100% of `if` blocks had argumentCount==0 and 86%
        // never reached an `else`, so 100% of these slots store an empty
        // FixedVector. Consider moving this to a sparse side data structure keyed
        // by the few `if`s that actually have args. Alternatively, since control
        // is structured there could be another parser-wide expression stack for
        // else blocks.
        FixedVector<TypedExpression> elseBlockStack;
        // Offset in the parser's single contiguous expression-stack Vector where
        // this entry's own slice begins (its args followed by values pushed by
        // its body). While this entry is the innermost, equals m_currentStackBegin.
        uint32_t enclosedStackBegin;
        uint32_t localInitStackHeight;
        ControlType controlData;
        NO_UNIQUE_ADDRESS std::conditional_t<tracksExecutionCost, ControlExecutionCostState, EmptyControlExecutionCostState> executionCost { };
    };
    using ControlStack = Vector<ControlEntry, 16>;

    using ResultList = Vector<ExpressionType, 8>;

    using ArgumentList = Vector<TypedExpression, 8>;

    struct CatchHandler {
        CatchKind type;
        uint32_t tag;
        const RTT* exceptionSignature;
        ControlRef target;
    };
};

// Contexts name FunctionParser<Context> types inside their own class body, while Context is still
// incomplete, so we must not inspect Context's members here (clang drops FunctionParserTypes from
// the base list when that lookup fails). Contexts opt in by specializing this trait instead.
class IPIntGenerator;

template<typename Context>
inline constexpr bool ContextTracksExecutionCost = false;

template<>
inline constexpr bool ContextTracksExecutionCost<IPIntGenerator> = true;

inline bool shouldRunAssertionOnlyParserHooks()
{
    return ASSERT_ENABLED && !Options::useWasmParserReleaseDispatch();
}

template<typename Context>
class FunctionParser : public ParserBase, public FunctionParserTypes<typename Context::ControlType, typename Context::ExpressionType, typename Context::CallType, ContextTracksExecutionCost<Context>> {
    WTF_MAKE_TZONE_ALLOCATED_TEMPLATE(FunctionParser);
public:
    using Result = std::expected<void, ErrorType>;
    using CallType = typename FunctionParser::CallType;
    using ControlType = typename FunctionParser::ControlType;
    using ControlEntry = typename FunctionParser::ControlEntry;
    using ControlStack = typename FunctionParser::ControlStack;
    using ExpressionType = typename FunctionParser::ExpressionType;
    using TypedExpression = typename FunctionParser::TypedExpression;
    using Stack = typename FunctionParser::Stack;
    using ResultList = typename FunctionParser::ResultList;
    using ArgumentList = typename FunctionParser::ArgumentList;
    using CatchHandler = typename FunctionParser::CatchHandler;

    FunctionParser(Context&, std::span<const uint8_t> function, BlockSignature, const ModuleInformation&);
    FunctionParser(Context& context, std::span<const uint8_t> function, const RTT& signature, const ModuleInformation& info)
        : FunctionParser(context, function, BlockSignature { signature }, info)
    {
    }

    [[nodiscard]] Result parse();
    [[nodiscard]] Result parseConstantExpression(size_t& outOffset);

    size_t offset() const
    {
        ASSERT(currentInstruction().endRemaining <= source().size());
        return source().size() - currentInstruction().endRemaining;
    }
    OpType currentOpcode() const { return currentInstruction().opcode; }
    uint32_t currentExtendedOpcode() const { return currentInstruction().extendedOpcode; }
    size_t currentOpcodeStartingOffset() const
    {
        ASSERT(currentInstruction().startRemaining <= source().size());
        return source().size() - currentInstruction().startRemaining;
    }
    const RTT& signatureRTT() const { return m_signature.rtt(); }
    const Type& typeOfLocal(uint32_t localIndex) const { return m_locals[localIndex]; }
    bool unreachableBlocks() const { return m_unreachableBlocks; }
    bool usesLegacyExceptions() const { return m_usesLegacyExceptions; }
    bool usesModernExceptions() const { return m_usesModernExceptions; }
    // Expected number of opcodes executed per iteration of the loop whose end was parsed last.
    double lastLoopCost() const
    {
        if constexpr (tracksExecutionCost)
            return m_executionCost.lastLoopCost;
        return 0;
    }
    // Expected number of opcodes executed per call outside of loop iterations.
    double functionCost() const
    {
        if constexpr (tracksExecutionCost)
            return m_executionCost.functionCost;
        return 0;
    }

    ControlStack& controlStack() LIFETIME_BOUND { return m_controlStack; }

    // Returns the slice of the single backing Vector belonging to the
    // currently-active control block.
    std::span<TypedExpression> expressionStack() LIFETIME_BOUND
    {
        return m_expressionStack.mutableSpan().subspan(m_currentStackBegin);
    }
    std::span<const TypedExpression> expressionStack() const LIFETIME_BOUND
    {
        return m_expressionStack.span().subspan(m_currentStackBegin);
    }

    // Slice of m_expressionStack belonging to the parent of the entry at controlIndex:
    // the values live in that parent at the moment this entry was opened, after its
    // args were taken out. For the outermost (TopLevel) entry, this slice is empty.
    std::span<const TypedExpression> enclosedSliceOf(size_t controlIndex) const LIFETIME_BOUND
    {
        ASSERT(controlIndex < m_controlStack.size());
        uint32_t begin = controlIndex ? m_controlStack[controlIndex - 1].enclosedStackBegin : 0;
        uint32_t end = m_controlStack[controlIndex].enclosedStackBegin;
        return m_expressionStack.span().subspan(begin, end - begin);
    }
    std::span<TypedExpression> enclosedSliceOf(size_t controlIndex) LIFETIME_BOUND
    {
        ASSERT(controlIndex < m_controlStack.size());
        uint32_t begin = controlIndex ? m_controlStack[controlIndex - 1].enclosedStackBegin : 0;
        uint32_t end = m_controlStack[controlIndex].enclosedStackBegin;
        return m_expressionStack.mutableSpan().subspan(begin, end - begin);
    }

    ControlEntry& resolveControlRef(ControlRef ref) { return m_controlStack[ref.m_index]; }

    void pushLocalInitialized(uint32_t index)
    {
        if (!isDefaultableType(typeOfLocal(index)) && !localIsInitialized(index)) {
            m_localInitStack.append(index);
            m_localInitFlags.quickSet(index);
        }
    }

    uint32_t getLocalInitStackHeight() const { return m_localInitStack.size(); }

    void resetLocalInitStackToHeight(uint32_t height)
    {
        uint32_t limit = m_localInitStack.size();
        for (uint32_t i = height; i < limit; ++i)
            m_localInitFlags.quickClear(m_localInitStack.takeLast());
    };

    bool localIsInitialized(uint32_t localIndex) { return m_localInitFlags.quickGet(localIndex); }

    uint32_t getStackHeightInValues() const
    {
        return m_expressionStack.size();
    }

    uint32_t getControlEntryStackHeightInValues() const
    {
        return m_currentStackBegin;
    }

    uint32_t numCallProfiles() const { return m_callProfileIndex; }

private:
    static constexpr bool verbose = false;
    static constexpr bool tracksExecutionCost = ContextTracksExecutionCost<Context>;

    enum class DispatchResult : uint8_t {
        Continue,
        ContinueUnreachable,
        Done,
        Error,
    };

    struct HandlerResult {
        DispatchResult status;
        size_t remainingSize;
    };
    static constexpr HandlerResult errorResult() { return { DispatchResult::Error, 0 }; }
    static constexpr HandlerResult doneResult(std::span<const uint8_t> pc) { return { DispatchResult::Done, pc.size() }; }

    struct OpcodeDispatchTable;
    using OpcodeHandler = HandlerResult (WASM_PARSER_PRESERVE_NONE *)(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    struct OpcodeDispatchTable {
        std::array<OpcodeHandler, 256> entries;
        ALWAYS_INLINE constexpr OpcodeHandler& operator[](uint8_t opcode) { return entries[opcode]; }
        ALWAYS_INLINE constexpr OpcodeHandler operator[](uint8_t opcode) const { return entries[opcode]; }
        constexpr void fill(OpcodeHandler handler) { entries.fill(handler); }
    };

    // After takeLast() on m_controlStack, the new parent's enclosedStackBegin
    // is where the just-ended block's enclosed slice ends (or 0 at TopLevel).
    uint32_t parentEntryBegin() const
    {
        return m_controlStack.isEmpty() ? 0 : m_controlStack.last().enclosedStackBegin;
    }

    struct CurrentInstruction {
        size_t startRemaining;
        size_t endRemaining;
        OpType opcode;
        uint32_t extendedOpcode;
    };

    // Context reads the current instruction back through offset(), currentOpcode() and
    // currentOpcodeStartingOffset(), and it can only do so while the parser is calling into it.
    // Every such call goes through at(pc), so what Context sees is always the parser's cursor.
    class ContextGate {
    public:
        ContextGate(Context& context, size_t sourceSize)
            : m_context(context)
            , m_instruction { sourceSize, sourceSize, static_cast<OpType>(0), 0 }
        {
        }

        ALWAYS_INLINE Context& at(std::span<const uint8_t> pc)
        {
            m_instruction.endRemaining = pc.size();
            return m_context;
        }

        ALWAYS_INLINE Context& atRemaining(size_t remainingSize)
        {
            m_instruction.endRemaining = remainingSize;
            return m_context;
        }

        // Only for callbacks that never read the instruction position.
        ALWAYS_INLINE Context& withoutPosition() { return m_context; }

        ALWAYS_INLINE void beginInstruction(size_t startRemaining, OpType opcode)
        {
            m_instruction.startRemaining = startRemaining;
            m_instruction.opcode = opcode;
#if ASSERT_ENABLED
            m_instruction.endRemaining = std::numeric_limits<size_t>::max();
#endif
        }

        CurrentInstruction& instruction() LIFETIME_BOUND { return m_instruction; }
        const CurrentInstruction& instruction() const LIFETIME_BOUND { return m_instruction; }

    private:
        Context& m_context;
        CurrentInstruction m_instruction;
    };

    ALWAYS_INLINE CurrentInstruction& currentInstruction() LIFETIME_BOUND { return m_context.instruction(); }
    ALWAYS_INLINE const CurrentInstruction& currentInstruction() const LIFETIME_BOUND { return m_context.instruction(); }
    ALWAYS_INLINE void beginInstruction(std::span<const uint8_t> opcodePC, uint8_t opcode) { m_context.beginInstruction(opcodePC.size(), static_cast<OpType>(opcode)); }
    ALWAYS_INLINE void beginInstruction(size_t startRemaining, OpType opcode) { m_context.beginInstruction(startRemaining, opcode); }

    static ALWAYS_INLINE bool isInstrumentedDispatch(const OpcodeDispatchTable& dispatchTable)
    {
        return &dispatchTable != &s_opcodeDispatchTable;
    }

    template<typename... Args>
    [[nodiscard]] NEVER_INLINE HandlerResult failWithParserError(std::span<const uint8_t> pc, Args... args)
    {
        m_error = fail(pc, args...).error();
        return errorResult();
    }

    template<typename... Args>
    [[nodiscard]] NEVER_INLINE HandlerResult failWithValidationError(Args... args)
    {
        m_error = validationFail(args...).error();
        return errorResult();
    }

    [[nodiscard]] NEVER_INLINE HandlerResult failWithPartialResultError(ErrorType&& error)
    {
        m_error = WTF::move(error);
        return errorResult();
    }

    [[nodiscard]] PartialResult parseTopLevelBody(std::span<const uint8_t>& pc);
    [[nodiscard]] DispatchResult runUnreachableLoop(std::span<const uint8_t>& pc, bool useInstrumentedDispatch);
    void willParseOpcodeInstrumented(OpType, std::span<const uint8_t> pcAfterOpcode);
    [[nodiscard]] PartialResult parseUnreachableExpression(std::span<const uint8_t>& pc, OpType);
    [[nodiscard]] PartialResult unifyControl(ArgumentList&, unsigned level);
    [[nodiscard]] PartialResult checkLocalInitialized(uint32_t);
    [[nodiscard]] PartialResult checkArgumentsAndWiden(const BlockSignature&);
    [[nodiscard]] PartialResult checkResultsAndWiden(const BlockSignature&);
    [[nodiscard]] PartialResult endBlockAndCheckResultTypes(std::span<const uint8_t> pc, ControlEntry&);

    enum BranchConditionalityTag {
        Unconditional,
        Conditional
    };

    [[nodiscard]] PartialResult checkBranchTarget(const ControlType&, BranchConditionalityTag);

    [[nodiscard]] PartialResult parseImmLaneIdx(std::span<const uint8_t>& pc, uint8_t laneCount, uint8_t&);
    [[nodiscard]] PartialResult parseBlockSignature(std::span<const uint8_t>& pc, const ModuleInformation&, BlockSignature&);
    [[nodiscard]] PartialResult parseReftypeSignature(std::span<const uint8_t>& pc, const ModuleInformation&, BlockSignature&);

    [[nodiscard]] PartialResult parseNestedBlocksEagerly(std::span<const uint8_t>& pc, bool&);
    void switchToBlock(ControlType&&, uint32_t argumentCount);

#define WASM_FUNCTION_PARSER_FAIL_IF(condition, ...) do { \
        if (condition) [[unlikely]] \
            return fail(pc __VA_OPT__(, ) __VA_ARGS__); \
    } while (0)

#define WASM_FUNCTION_ALLOCATOR_FAIL_IF(condition, ...) do { \
        if (condition) [[unlikely]] { \
            m_hasAllocatorFailure = true; \
            return fail(pc __VA_OPT__(, ) __VA_ARGS__); \
        } \
    } while (0)

#define WASM_TRY_POP_EXPRESSION_STACK_INTO(result, what) do { \
        WASM_FUNCTION_PARSER_FAIL_IF(m_expressionStack.size() == m_currentStackBegin, "can't pop empty stack in "_s, what); \
        result = m_expressionStack.takeLast(); \
        m_context.withoutPosition().didPopValueFromStack(result, "WasmFunctionParser.h " STRINGIZE_VALUE_OF(__LINE__) ""_s); \
    } while (0)

#define WASM_HANDLER_PARSER_FAIL_IF(condition, ...) do { \
        if (condition) [[unlikely]] \
            return parser->failWithParserError(pc __VA_OPT__(, ) __VA_ARGS__); \
    } while (0)

#define WASM_HANDLER_VALIDATOR_FAIL_IF(condition, ...) do { \
        if (condition) [[unlikely]] \
            return parser->failWithValidationError(__VA_ARGS__); \
    } while (0)

#define WASM_HANDLER_TRY_POP_EXPRESSION_STACK_INTO(result, what) do { \
        WASM_HANDLER_PARSER_FAIL_IF(parser->m_expressionStack.size() == parser->m_currentStackBegin, "can't pop empty stack in "_s, what); \
        result = parser->m_expressionStack.takeLast(); \
        parser->m_context.withoutPosition().didPopValueFromStack(result, "WasmFunctionParser.h " STRINGIZE_VALUE_OF(__LINE__) ""_s); \
    } while (0)

#define WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, depth, result, what) do { \
        WASM_HANDLER_PARSER_FAIL_IF((stackSize) - parser->m_currentStackBegin < (depth), "can't pop empty stack in "_s, what); \
        result = parser->peekExpression((stackSize), (depth)); \
    } while (0)

#define WASM_HANDLER_FAIL_IF_HELPER_FAILS(...) do { \
        auto helperResult = __VA_ARGS__; \
        if (!helperResult) [[unlikely]] \
            return parser->failWithPartialResultError(WTF::move(helperResult.error())); \
    } while (0)

#define WASM_HANDLER_TRY_ADD_TO_CONTEXT(...) WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->m_context.at(pc).__VA_ARGS__)

    ALWAYS_INLINE TypedExpression peekExpression(size_t stackSize, size_t depthFromTop) const
    {
        ASSERT(depthFromTop >= 1 && depthFromTop <= stackSize);
        return m_expressionStack[stackSize - depthFromTop];
    }

    ALWAYS_INLINE bool needsSlowPush() const
    {
        return Context::allowsInPlaceStackUpdate && m_expressionStack.size() == m_expressionStack.capacity();
    }

    template<typename Produce>
    ALWAYS_INLINE void pushExpressionFast(Type type, Produce&& produce)
    {
        if constexpr (Context::allowsInPlaceStackUpdate) {
            m_expressionStack.constructAndAppend(type, ExpressionType { });
            m_expressionStack.last().value() = produce();
        } else
            m_expressionStack.constructAndAppend(type, produce());
    }

    template<typename Emit>
    ALWAYS_INLINE PartialResult pushExpressionFastResult(Type type, Emit&& emit)
    {
        ExpressionType result;
        if constexpr (Context::allowsInPlaceStackUpdate) {
            m_expressionStack.constructAndAppend(type, ExpressionType { });
            WASM_FAIL_IF_HELPER_FAILS(emit(result));
            m_expressionStack.last().value() = result;
        } else {
            WASM_FAIL_IF_HELPER_FAILS(emit(result));
            m_expressionStack.constructAndAppend(type, result);
        }
        return { };
    }

    template<typename... Values>
    ALWAYS_INLINE void commitPop(size_t stackSize, ASCIILiteral site, Values... values)
    {
        if constexpr (Context::allowsInPlaceStackUpdate) {
            UNUSED_PARAM(site);
            (UNUSED_PARAM(values), ...);
            m_expressionStack.shrink(stackSize - sizeof...(Values));
        } else {
            size_t nextSize = stackSize;
            ([&] {
                m_expressionStack.shrink(--nextSize);
                m_context.withoutPosition().didPopValueFromStack(values, site);
            }(), ...);
        }
    }

    template<typename Emit, typename... Values>
    ALWAYS_INLINE PartialResult commitPopAndPush(size_t stackSize, Type resultType, ASCIILiteral site, Emit&& emit, Values... values)
    {
        constexpr size_t popCount = sizeof...(Values);
        static_assert(popCount >= 1);
        ExpressionType result;
        if constexpr (Context::allowsInPlaceStackUpdate) {
            UNUSED_PARAM(site);
            (UNUSED_PARAM(values), ...);
            if constexpr (popCount > 1)
                m_expressionStack.shrink(stackSize - (popCount - 1));
            else
                UNUSED_PARAM(stackSize);
            WASM_FAIL_IF_HELPER_FAILS(emit(result));
            m_expressionStack.last() = TypedExpression(resultType, result);
        } else {
            commitPop(stackSize, site, values...);
            WASM_FAIL_IF_HELPER_FAILS(emit(result));
            m_expressionStack.constructAndAppend(resultType, result);
        }
        return { };
    }

    enum class CostMode : uint8_t {
        None,
        Charge,
        Flush,
        ChargeAndFlush,
    };

    enum class NextMode : uint8_t {
        Next,
        Unreachable,
    };

    using UnaryOperationHandler = PartialResult (Context::*)(ExpressionType, ExpressionType&);
    using BinaryOperationHandler = PartialResult (Context::*)(ExpressionType, ExpressionType, ExpressionType&);
    [[nodiscard]] PartialResult parseFusedBinaryCompare(std::span<const uint8_t>& pc, OpType, TypedExpression left, TypedExpression right, uint8_t nextOpcode, bool useInstrumentedDispatch);
    [[nodiscard]] PartialResult parseFusedUnaryCompare(std::span<const uint8_t>& pc, OpType, TypedExpression value, uint8_t nextOpcode, bool useInstrumentedDispatch);
    void consumeNextOpcode(std::span<const uint8_t>& pc, bool useInstrumentedDispatch);

    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult handleInvalidOpcode(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
#if HAVE(MUST_TAIL_CALL)
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult handleUnexpectedEOF(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult handleInstrumentedDispatch(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult handleUnreachableLoop(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
#endif

    template<auto body, CostMode costMode = CostMode::Charge, NextMode nextMode = NextMode::Next>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseBodyOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);

    template<OpType op, BinaryOperationHandler handler, TypeKind returnKind, TypeKind lhsKind, TypeKind rhsKind, bool isCompare>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseBinaryOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType op, TypeKind lhsKind>
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult failBinaryOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType op, UnaryOperationHandler handler, TypeKind returnKind, TypeKind operandKind, bool isCompare>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseUnaryOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType op>
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult failUnaryOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType op, TypeKind memoryKind>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseLoadOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType op, TypeKind memoryKind>
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult parseLoadSlow(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType op, TypeKind memoryKind>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseStoreOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType op, TypeKind memoryKind>
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult parseStoreSlow(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);

    static WASM_PARSER_PRESERVE_NONE HandlerResult parseSelectOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<TypeKind kind, typename RawType>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseFloatConstOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<TypeKind kind, typename RawType>
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult parseFloatConstSlow(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<TypeKind kind, typename IntType>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseIntConstOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<TypeKind kind, typename IntType>
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult parseIntConstSlow(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<OpType prefix>
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult handleInvalidExtendedOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseExt1Op(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseExtGCOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseExtAtomicOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseExtSIMDOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
#if ENABLE(B3_JIT)
    template<ExtSIMDOpType op, SIMDLaneOperation laneOp, SIMDLane lane, SIMDSignMode signMode>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseExtSIMDSubOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static B3::Air::Arg simdRelation(ExtSIMDOpType);
#endif
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseRefIsNullOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseRefAsNonNullOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseRefEqOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseGetLocalOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult parseGetLocalSlow(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseSetLocalOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult parseSetLocalSlow(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseTeeLocalOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult parseTeeLocalSlow(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    template<bool isBrIf>
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseBrOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseReturnOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseEndOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseUnreachableOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseDropOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static NEVER_INLINE WASM_PARSER_PRESERVE_NONE HandlerResult failDropOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);
    static WASM_PARSER_PRESERVE_NONE HandlerResult parseNopOp(FunctionParser*, std::span<const uint8_t>, const OpcodeDispatchTable&, uint32_t);

    [[nodiscard]] PartialResult parseAnnotatedSelectBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseTableGetBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseTableSetBody(std::span<const uint8_t>& pc);
    template<Ext1OpType op>
    [[nodiscard]] PartialResult parseExt1SubBody(std::span<const uint8_t>& pc);
    template<ExtGCOpType op>
    [[nodiscard]] PartialResult parseExtGCSubBody(std::span<const uint8_t>& pc);
    template<ExtAtomicOpType op>
    [[nodiscard]] PartialResult parseExtAtomicSubBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseRefNullBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseRefFuncBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseBrOnNullBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseBrOnNonNullBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseGetGlobalBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseSetGlobalBody(std::span<const uint8_t>& pc);
    template<bool isTailCall>
    [[nodiscard]] PartialResult parseCallBody(std::span<const uint8_t>& pc);
    template<bool isTailCall>
    [[nodiscard]] PartialResult parseCallIndirectBody(std::span<const uint8_t>& pc);
    template<bool isTailCall>
    [[nodiscard]] PartialResult parseCallRefBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseBlockBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseLoopBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseIfBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseElseBody(std::span<const uint8_t> pc);
    [[nodiscard]] PartialResult parseTryBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseCatchBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseCatchAllBody(std::span<const uint8_t> pc);
    [[nodiscard]] PartialResult parseTryTableBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseDelegateBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseThrowBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseThrowRefBody(std::span<const uint8_t> pc);
    [[nodiscard]] PartialResult parseRethrowBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseBrTableBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseEndBody(std::span<const uint8_t> pc);
    [[nodiscard]] PartialResult parseGrowMemoryBody(std::span<const uint8_t>& pc);
    [[nodiscard]] PartialResult parseCurrentMemoryBody(std::span<const uint8_t>& pc);

    using Ext1DispatchTable = std::array<OpcodeHandler, 32>;
    using ExtGCDispatchTable = std::array<OpcodeHandler, 32>;
    using ExtAtomicDispatchTable = std::array<OpcodeHandler, 128>;
    using ExtSIMDDispatchTable = std::array<OpcodeHandler, 512>;

    static constexpr OpcodeDispatchTable makeOpcodeDispatchTable();
    static inline constexpr OpcodeDispatchTable s_opcodeDispatchTable = makeOpcodeDispatchTable();
    static constexpr Ext1DispatchTable makeExt1DispatchTable();
    static inline constexpr Ext1DispatchTable s_ext1DispatchTable = makeExt1DispatchTable();
    static constexpr ExtGCDispatchTable makeExtGCDispatchTable();
    static inline constexpr ExtGCDispatchTable s_extGCDispatchTable = makeExtGCDispatchTable();
    static constexpr ExtAtomicDispatchTable makeExtAtomicDispatchTable();
    static inline constexpr ExtAtomicDispatchTable s_extAtomicDispatchTable = makeExtAtomicDispatchTable();
#if ENABLE(B3_JIT)
    static constexpr ExtSIMDDispatchTable makeExtSIMDDispatchTable();
    static inline constexpr ExtSIMDDispatchTable s_extSIMDDispatchTable = makeExtSIMDDispatchTable();
#endif
#if HAVE(MUST_TAIL_CALL)
    static constexpr OpcodeDispatchTable makeInstrumentedDispatchTable();
    static inline constexpr OpcodeDispatchTable s_instrumentedDispatchTable = makeInstrumentedDispatchTable();
#endif
    static constexpr bool validateOpcodeDispatchTable();

    [[nodiscard]] PartialResult truncSaturated(std::span<const uint8_t> pc, Ext1OpType, Type returnType, Type operandType);

    [[nodiscard]] PartialResult atomicLoad(std::span<const uint8_t>& pc, ExtAtomicOpType, Type memoryType);
    [[nodiscard]] PartialResult atomicStore(std::span<const uint8_t>& pc, ExtAtomicOpType, Type memoryType);
    [[nodiscard]] PartialResult atomicBinaryRMW(std::span<const uint8_t>& pc, ExtAtomicOpType, Type memoryType);
    [[nodiscard]] PartialResult atomicCompareExchange(std::span<const uint8_t>& pc, ExtAtomicOpType, Type memoryType);
    [[nodiscard]] PartialResult atomicWait(std::span<const uint8_t>& pc, ExtAtomicOpType, Type memoryType);
    [[nodiscard]] PartialResult atomicNotify(std::span<const uint8_t>& pc, ExtAtomicOpType);
    [[nodiscard]] PartialResult atomicFence(std::span<const uint8_t>& pc, ExtAtomicOpType);

#if ENABLE(B3_JIT)
    template<bool isReachable, typename = void>
    [[nodiscard]] PartialResult simd(std::span<const uint8_t>& pc, SIMDLaneOperation, SIMDLane, SIMDSignMode, B3::Air::Arg optionalRelation = { });
#endif

    [[nodiscard]] PartialResult parseTableIndex(std::span<const uint8_t>& pc, unsigned&);
    [[nodiscard]] PartialResult parseElementIndex(std::span<const uint8_t>& pc, unsigned&);
    [[nodiscard]] PartialResult parseDataSegmentIndex(std::span<const uint8_t>& pc, unsigned&);
    [[nodiscard]] PartialResult parseMemoryIndex(std::span<const uint8_t>& pc, uint8_t&);
    [[nodiscard]] PartialResult parseMemoryIndexAndFixupAlignment(std::span<const uint8_t>& pc, uint32_t&, uint8_t&);
    [[nodiscard]] PartialResult parseMemoryOffset(std::span<const uint8_t>& pc, uint8_t memoryIndex, uint64_t&);

    [[nodiscard]] PartialResult parseIndexForLocal(std::span<const uint8_t>& pc, uint32_t&);
    [[nodiscard]] PartialResult parseIndexForGlobal(std::span<const uint8_t>& pc, uint32_t&);
    [[nodiscard]] PartialResult parseFunctionIndex(std::span<const uint8_t>& pc, FunctionSpaceIndex&);
    [[nodiscard]] PartialResult parseExceptionIndex(std::span<const uint8_t>& pc, uint32_t&);
    [[nodiscard]] PartialResult parseBranchTarget(std::span<const uint8_t>& pc, uint32_t&, uint32_t = 0);
    [[nodiscard]] PartialResult parseDelegateTarget(std::span<const uint8_t>& pc, uint32_t&, uint32_t);

    struct TableInitImmediates {
        unsigned elementIndex;
        unsigned tableIndex;
    };
    [[nodiscard]] PartialResult parseTableInitImmediates(std::span<const uint8_t>& pc, TableInitImmediates&);

    struct TableCopyImmediates {
        unsigned srcTableIndex;
        unsigned dstTableIndex;
    };
    [[nodiscard]] PartialResult parseTableCopyImmediates(std::span<const uint8_t>& pc, TableCopyImmediates&);

    [[nodiscard]] PartialResult parseCallIndirectImmediates(std::span<const uint8_t>& pc, uint32_t& signatureIndex, uint32_t& tableIndex);

    struct AnnotatedSelectImmediates {
        unsigned sizeOfAnnotationVector;
        Type targetType;
    };
    [[nodiscard]] PartialResult parseAnnotatedSelectImmediates(std::span<const uint8_t>& pc, AnnotatedSelectImmediates&);

    [[nodiscard]] PartialResult parseMemoryFillImmediate(std::span<const uint8_t>& pc, uint8_t&);
    [[nodiscard]] PartialResult parseMemoryCopyImmediates(std::span<const uint8_t>& pc, uint8_t&, uint8_t&);

    struct MemoryInitImmediates {
        unsigned dataSegmentIndex;
        unsigned memoryIndex;
    };
    [[nodiscard]] PartialResult parseMemoryInitImmediates(std::span<const uint8_t>& pc, MemoryInitImmediates&);

    [[nodiscard]] PartialResult parseStructTypeIndex(std::span<const uint8_t>& pc, TypeSignatureIndex& structTypeIndex, ASCIILiteral operation);
    [[nodiscard]] PartialResult parseStructFieldIndex(std::span<const uint8_t>& pc, uint32_t& structFieldIndex, const RTT&, ASCIILiteral operation);

    struct StructTypeIndexAndFieldIndex {
        TypeSignatureIndex structTypeIndex;
        uint32_t fieldIndex;
    };
    [[nodiscard]] PartialResult parseStructTypeIndexAndFieldIndex(std::span<const uint8_t>& pc, StructTypeIndexAndFieldIndex& result, ASCIILiteral operation);

    struct StructFieldManipulation {
        StructTypeIndexAndFieldIndex indices;
        TypedExpression structReference;
        FieldType field;
    };
    [[nodiscard]] PartialResult parseStructFieldManipulation(std::span<const uint8_t>& pc, StructFieldManipulation& result, ASCIILiteral operation);

#define WASM_TRY_ADD_TO_CONTEXT(add_expression) WASM_FAIL_IF_HELPER_FAILS(m_context.at(pc).add_expression)

    template <typename ...Args>
    [[nodiscard]] NEVER_INLINE UnexpectedResult validationFail(const Args&... args) const
    {
        if (ASSERT_ENABLED && Options::crashOnFailedWasmValidate())
            WTFBreakpointTrap();

        return UnexpectedResult(FailureHelper::makeMessage("WebAssembly.Module doesn't validate: "_s, std::nullopt, std::array<FailureHelper::MessagePart, sizeof...(args)> { validationMessagePart(args)... }, &m_info));
    }

    template <typename Arg>
    static FailureHelper::MessagePart validationMessagePart(const Arg& arg)
    {
        if constexpr (std::is_same<Arg, Type>())
            return { std::addressof(arg), [](const void* type, const void* info) { return typeToStringModuleRelative(*static_cast<const Type*>(type), *static_cast<const ModuleInformation*>(info)); } };
        else
            return FailureHelper::messagePart(arg);
    }

    static String typeToStringModuleRelative(const Type& type, const ModuleInformation& info)
    {
        if (isRefType(type)) {
            StringPrintStream out;
            out.print("(ref "_s);
            if (type.isNullable())
                out.print("null "_s);
            if (isAbstractTypeIndex(type.index()))
                out.print(heapTypeKindAsString(typeIndexAsTypeKind(type.index())));
            // FIXME: use name section if it exists to provide a nicer name.
            else {
                RefPtr rtt = TypeInformation::tryGetRTT(type.index());
                if (rtt && rtt->kind() == RTTKind::Function)
                    out.print("<func:"_s);
                else if (rtt && rtt->kind() == RTTKind::Array)
                    out.print("<array:"_s);
                else {
                    ASSERT(rtt && rtt->kind() == RTTKind::Struct);
                    out.print("<struct:"_s);
                }
                // Print the type section index by searching for the matching type definition.
                for (uint32_t i = 0; i < info.typeCount(); ++i) {
                    if (info.rtt(TypeSignatureIndex(i)).asTypeIndex() == type.index()) {
                        out.print(i);
                        break;
                    }
                }
                out.print(">"_s);
            }
            out.print(")"_s);
            return out.toString();
        }
        return FailureHelper::makeString(type);
    }


#define WASM_VALIDATOR_FAIL_IF(condition, ...) do { \
        if (condition) [[unlikely]] \
            return validationFail(__VA_ARGS__); \
    } while (0) \

    // FIXME add a macro as above for WASM_TRY_APPEND_TO_CONTROL_STACK https://bugs.webkit.org/show_bug.cgi?id=165862

    [[nodiscard]] PartialResult parseArrayTypeDefinition(std::span<const uint8_t>& pc, ASCIILiteral, bool, TypeSignatureIndex&, FieldType&, Type&);
    [[nodiscard]] PartialResult parseBlockSignatureAndNotifySIMDUseIfNeeded(std::span<const uint8_t>& pc, BlockSignature&);

    ContextGate m_context;
    Stack m_expressionStack;
    // Backing offset where the currently-active control block's slice begins
    // in m_expressionStack. Every active block's live values share that one
    // Vector; m_expressionStack[m_currentStackBegin..end] is the live block.
    uint32_t m_currentStackBegin { 0 };
    ControlStack m_controlStack;
    Vector<Type, 16> m_locals;
    const BlockSignature m_signature;
    const ModuleInformation& m_info;

    Vector<uint32_t> m_localInitStack;
    BitVector m_localInitFlags;

    // Start and opcode of the instruction whose didParseOpcode() instrumented dispatch still owes.
    size_t m_instrumentedInstructionStartRemaining { 0 };
    OpType m_instrumentedInstructionOpcode { static_cast<OpType>(0) };
    // Void when the module has no memory, so it never matches an operand type.
    const TypeKind m_memory0AddressKind;

    unsigned m_unreachableBlocks { 0 };
    unsigned m_loopIndex { 0 };
    unsigned m_callProfileIndex { 0 };
    bool m_usesLegacyExceptions { false };
    bool m_usesModernExceptions { false };
    ErrorType m_error;

    static ALWAYS_INLINE void chargeExecutionCost(uint32_t& pendingCostOps)
    {
        if constexpr (tracksExecutionCost)
            ++pendingCostOps;
        else
            UNUSED_PARAM(pendingCostOps);
    }

    ALWAYS_INLINE void flushExecutionCost(uint32_t& pendingCostOps)
    {
        if constexpr (tracksExecutionCost) {
            ASSERT(m_executionCost.innermostRegion >= 0);
            if (pendingCostOps) {
                m_executionCost.regionCost += m_executionCost.instructionCost * static_cast<double>(pendingCostOps);
                pendingCostOps = 0;
            }
        } else
            UNUSED_PARAM(pendingCostOps);
    }
    void executionCostEnterIf()
    {
        if constexpr (tracksExecutionCost) {
            auto& state = m_controlStack.last().executionCost.block;
            state.elseInstructionCost = m_executionCost.instructionCost * 0.5;
            m_executionCost.instructionCost *= 0.5;
        }
    }
    // Starts a region whose cost is reported separately: the function body (per call) or a loop body (per iteration).
    void executionCostBeginRegion()
    {
        if constexpr (tracksExecutionCost) {
            auto& state = m_controlStack.last().executionCost;
            state.region = { m_executionCost.instructionCost, m_executionCost.regionCost, m_executionCost.innermostRegion };
            m_executionCost.innermostRegion = m_controlStack.size() - 1;
            m_executionCost.instructionCost = 1;
            m_executionCost.regionCost = 0;
        }
    }
    void executionCostElse(ControlEntry& entry)
    {
        if constexpr (tracksExecutionCost) {
            auto& state = entry.executionCost.block;
            state.endInstructionCost += m_executionCost.instructionCost;
            m_executionCost.instructionCost = std::exchange(state.elseInstructionCost, 0);
        } else
            UNUSED_PARAM(entry);
    }
    void executionCostCatch(ControlEntry& entry)
    {
        if constexpr (tracksExecutionCost) {
            entry.executionCost.block.endInstructionCost += m_executionCost.instructionCost;
            m_executionCost.instructionCost = 0;
        } else
            UNUSED_PARAM(entry);
    }
    void executionCostEnd(ControlEntry& entry)
    {
        if constexpr (tracksExecutionCost) {
            auto& state = entry.executionCost;
            if (static_cast<int32_t>(m_controlStack.size()) == m_executionCost.innermostRegion) {
                // Inner loop work is charged by the inner loop itself, and execution that entered it
                // is assumed to leave through its end.
                if (m_controlStack.isEmpty())
                    m_executionCost.functionCost = m_executionCost.regionCost;
                else
                    m_executionCost.lastLoopCost = m_executionCost.regionCost;
                m_executionCost.instructionCost = state.region.savedInstructionCost;
                m_executionCost.regionCost = state.region.savedRegionCost;
                m_executionCost.innermostRegion = state.region.savedInnermostRegion;
                return;
            }
            m_executionCost.instructionCost += state.block.endInstructionCost + state.block.elseInstructionCost;
        } else
            UNUSED_PARAM(entry);
    }
    void executionCostAddToBranchTarget(size_t targetIndex, double instructionCost)
    {
        if constexpr (tracksExecutionCost) {
            // Branches to the innermost loop or past it end the iteration.
            if (static_cast<int32_t>(targetIndex) > m_executionCost.innermostRegion)
                m_controlStack[targetIndex].executionCost.block.endInstructionCost += instructionCost;
        } else {
            UNUSED_PARAM(targetIndex);
            UNUSED_PARAM(instructionCost);
        }
    }
    void executionCostBranch(size_t targetIndex, double fraction)
    {
        if constexpr (tracksExecutionCost) {
            double branchInstructionCost = m_executionCost.instructionCost * fraction;
            m_executionCost.instructionCost -= branchInstructionCost;
            executionCostAddToBranchTarget(targetIndex, branchInstructionCost);
        } else {
            UNUSED_PARAM(targetIndex);
            UNUSED_PARAM(fraction);
        }
    }

    struct EmptyExecutionCostState { };
    struct ExecutionCostState {
        // Expected number of times the current opcode executes per entry of the innermost region.
        double instructionCost { 0 };
        double regionCost { 0 };
        double lastLoopCost { 0 };
        double functionCost { 0 };
        int32_t innermostRegion { -1 };
    };
    NO_UNIQUE_ADDRESS std::conditional_t<tracksExecutionCost, ExecutionCostState, EmptyExecutionCostState> m_executionCost { };
};

WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_IMPL(template<typename Context>, FunctionParser<Context>);

template<typename Context>
auto FunctionParser<Context>::parseBlockSignatureAndNotifySIMDUseIfNeeded(std::span<const uint8_t>& pc, BlockSignature& signature) -> PartialResult
{
    auto result = parseBlockSignature(pc, m_info, signature);
    if (result && signature.hasReturnedV128())
        m_context.at(pc).notifyFunctionUsesSIMD();
    return result;
}

template<typename ControlType>
bool isTryOrCatch(ControlType& data)
{
    return ControlType::isTry(data) || ControlType::isCatch(data);
}

template<typename Context>
FunctionParser<Context>::FunctionParser(Context& context, std::span<const uint8_t> function, BlockSignature signature, const ModuleInformation& info)
    : ParserBase(function)
    , m_context(context, function.size())
    , m_signature(signature)
    , m_info(info)
    , m_memory0AddressKind(info.memoryCount() ? info.memory(0).addressType().asWasmTypeKind() : TypeKind::Void)
{
    if (verbose)
        dataLogLn("Parsing function starting at: ", (uintptr_t)function.data(), " of length: ", function.size(), " with signature: ", signature);
    m_context.withoutPosition().setParser(this);
}

template<typename Context>
auto FunctionParser<Context>::parse() -> Result
{
    auto pc = source();
    uint32_t localGroupsCount;

    const auto& signature = m_signature.rtt();
    WASM_FUNCTION_PARSER_FAIL_IF(signature.kind() != RTTKind::Function, "type signature was not a function signature"_s);
    if (signature.numberOfV128() || signature.numberOfReturnedV128())
        m_context.at(pc).notifyFunctionUsesSIMD();

    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!m_context.at(pc).addArguments(signature), "can't add "_s, signature.argumentCount(), " arguments to Function"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, localGroupsCount), "can't get local groups count"_s);

    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!m_locals.tryReserveCapacity(signature.argumentCount()), "can't allocate enough memory for function's "_s, signature.argumentCount(), " arguments"_s);
    m_locals.appendUsingFunctor(signature.argumentCount(), [&](size_t i) {
        return signature.argumentType(i);
    });

    uint64_t totalNumberOfLocals = signature.argumentCount();
    uint64_t totalNonDefaultableLocals = 0;
    for (uint32_t i = 0; i < localGroupsCount; ++i) {
        uint32_t numberOfLocals;
        Type typeOfLocal;

        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, numberOfLocals), "can't get Function's number of locals in group "_s, i);
        totalNumberOfLocals += numberOfLocals;
        WASM_FUNCTION_PARSER_FAIL_IF(totalNumberOfLocals > maxFunctionLocals, "Function's number of locals is too big "_s, totalNumberOfLocals, " maximum "_s, maxFunctionLocals);
        WASM_FUNCTION_PARSER_FAIL_IF(!parseValueType(pc, m_info, typeOfLocal), "can't get Function local's type in group "_s, i);
        if (!isDefaultableType(typeOfLocal)) [[unlikely]]
            totalNonDefaultableLocals++;

        if (typeOfLocal.isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        WASM_FUNCTION_ALLOCATOR_FAIL_IF(!m_locals.tryReserveCapacity(totalNumberOfLocals), "can't allocate enough memory for function's "_s, totalNumberOfLocals, " locals"_s);
        m_locals.appendUsingFunctor(numberOfLocals, [&](size_t) {
            return typeOfLocal;
        });

        WASM_TRY_ADD_TO_CONTEXT(addLocal(typeOfLocal, numberOfLocals));
    }

    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!m_localInitStack.tryReserveCapacity(totalNonDefaultableLocals), "can't allocate enough memory for tracking function's local initialization"_s);
    m_localInitFlags.ensureSize(totalNumberOfLocals);
    // Param locals are always considered initialized, so we need to pre-set them.
    for (uint32_t i = 0; i < signature.argumentCount(); ++i) {
        if (!isDefaultableType(signature.argumentType(i)))
            m_localInitFlags.quickSet(i);
    }

    m_context.at(pc).didFinishParsingLocals();

    WASM_FAIL_IF_HELPER_FAILS(parseTopLevelBody(pc));

    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseConstantExpression(size_t& outOffset) -> Result
{
    auto pc = source();
    if (m_signature.hasReturnedV128())
        m_context.at(pc).notifyFunctionUsesSIMD();

    ASSERT(!m_signature.argumentCount());

    WASM_FAIL_IF_HELPER_FAILS(parseTopLevelBody(pc));
    outOffset = offsetFromPC(pc);

    return { };
}

#if HAVE(MUST_TAIL_CALL)
#define WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps) do { \
        if ((pc).empty()) [[unlikely]] \
            MUST_TAIL_CALL return handleUnexpectedEOF((parser), (pc), (dispatchTable), (pendingCostOps)); \
        uint8_t nextOp = (pc)[0]; \
        (parser)->beginInstruction((pc), nextOp); \
        (pc) = (pc).subspan(1); \
        MUST_TAIL_CALL return (dispatchTable)[nextOp]((parser), (pc), (dispatchTable), (pendingCostOps)); \
    } while (0)

#define WASM_DISPATCH_UNREACHABLE(parser, pc, dispatchTable, pendingCostOps) do { \
        (parser)->flushExecutionCost(pendingCostOps); \
        if constexpr (tracksExecutionCost) \
            (parser)->m_executionCost.instructionCost = 0; \
        (parser)->m_unreachableBlocks = 1; \
        MUST_TAIL_CALL return handleUnreachableLoop((parser), (pc), (dispatchTable), 0); \
    } while (0)
#else
#define WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps) do { \
        UNUSED_PARAM(dispatchTable); \
        (parser)->flushExecutionCost(pendingCostOps); \
        return { DispatchResult::Continue, (pc).size() }; \
    } while (0)

#define WASM_DISPATCH_UNREACHABLE(parser, pc, dispatchTable, pendingCostOps) do { \
        UNUSED_PARAM(dispatchTable); \
        (parser)->flushExecutionCost(pendingCostOps); \
        if constexpr (tracksExecutionCost) \
            (parser)->m_executionCost.instructionCost = 0; \
        (parser)->m_unreachableBlocks = 1; \
        return { DispatchResult::ContinueUnreachable, (pc).size() }; \
    } while (0)
#endif

template<typename Context>
void FunctionParser<Context>::willParseOpcodeInstrumented(OpType op, std::span<const uint8_t> pcAfterOpcode)
{
    ASSERT(currentInstruction().startRemaining == pcAfterOpcode.size() + 1);
    m_instrumentedInstructionStartRemaining = currentInstruction().startRemaining;
    m_instrumentedInstructionOpcode = op;
#if ENABLE(WEBASSEMBLY_OMGJIT)
    if (Options::dumpWasmOpcodeStatistics()) [[unlikely]]
        WasmOpcodeCounter::singleton().increment(op);
#endif

    if constexpr (verbose) {
        String extOpString;
        auto computeExtOpString = [&]<typename ExtOpEnum> {
            uint32_t extOpBits;
            if (peekVarUInt32(pcAfterOpcode, extOpBits))
                extOpString = makeString("::"_s, makeString(static_cast<ExtOpEnum>(extOpBits)));
            else
                extOpString = makeString(" with invalid extension: "_s, extOpBits);
        };

#define HANDLE_EXT_OP_PREFIX(name, id, b3, hasExtra, ExtOpEnumType) \
        if (op == OpType::name) \
            computeExtOpString.template operator()<ExtOpEnumType>();
        FOR_EACH_WASM_EXT_PREFIX_OP_WITH_ENUM(HANDLE_EXT_OP_PREFIX)
#undef HANDLE_EXT_OP_PREFIX

        dataLogLn("processing op (", m_unreachableBlocks, "): ", RawHex(op), ", ", makeString(op), extOpString, " at offset: ", RawHex(currentOpcodeStartingOffset()));
        m_context.withoutPosition().dump(m_controlStack, &m_expressionStack);
    }

    m_context.at(pcAfterOpcode).willParseOpcode();
}

template<typename Context>
auto FunctionParser<Context>::runUnreachableLoop(std::span<const uint8_t>& pc, bool useInstrumentedDispatch) -> DispatchResult
{
    while (m_unreachableBlocks) {
        if (pc.empty()) [[unlikely]] {
            m_error = fail(pc, "can't decode opcode"_s).error();
            return DispatchResult::Error;
        }
        uint8_t op = pc[0];
        auto opcodeStart = pc;
        pc = pc.subspan(1);
        if (!isValidOpType(op)) [[unlikely]] {
            m_error = fail(pc, "invalid opcode "_s, op).error();
            return DispatchResult::Error;
        }

        OpType opcode = static_cast<OpType>(op);
        beginInstruction(opcodeStart, op);
        if (useInstrumentedDispatch) [[unlikely]]
            willParseOpcodeInstrumented(opcode, pc);

        auto result = parseUnreachableExpression(pc, opcode);
        if (!result) [[unlikely]] {
            m_error = WTF::move(result.error());
            return DispatchResult::Error;
        }
        if constexpr (tracksExecutionCost) {
            if (m_unreachableBlocks)
                m_executionCost.instructionCost = 0;
        }
        if (useInstrumentedDispatch) [[unlikely]]
            m_context.at(pc).didParseOpcode();
        if (m_controlStack.isEmpty())
            return DispatchResult::Done;
    }
    return DispatchResult::Continue;
}

template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::handleInvalidOpcode(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable&, uint32_t) -> HandlerResult
{
    uint8_t op = static_cast<uint8_t>(parser->currentInstruction().opcode);
    return parser->failWithParserError(pc, "invalid opcode "_s, op);
}

#if HAVE(MUST_TAIL_CALL)
template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::handleUnexpectedEOF(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable&, uint32_t) -> HandlerResult
{
    return parser->failWithParserError(pc, "can't decode opcode"_s);
}

template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::handleInstrumentedDispatch(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    // The dispatcher has already begun the next opcode, so the previous one is restored while its
    // didParseOpcode() runs. nextStartRemaining is both that opcode's end and the next opcode's start.
    size_t nextStartRemaining = parser->currentInstruction().startRemaining;
    OpType nextOp = parser->currentInstruction().opcode;
    ASSERT(nextStartRemaining == pc.size() + 1);

    parser->beginInstruction(parser->m_instrumentedInstructionStartRemaining, parser->m_instrumentedInstructionOpcode);
    parser->m_context.atRemaining(nextStartRemaining).didParseOpcode();

    parser->beginInstruction(nextStartRemaining, nextOp);
    uint8_t nextOpByte = static_cast<uint8_t>(nextOp);
    if (!isValidOpType(nextOpByte)) [[unlikely]]
        MUST_TAIL_CALL return handleInvalidOpcode(parser, pc, dispatchTable, pendingCostOps);

    parser->willParseOpcodeInstrumented(nextOp, pc);
    MUST_TAIL_CALL return s_opcodeDispatchTable[nextOpByte](parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::handleUnreachableLoop(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    UNUSED_PARAM(pendingCostOps);
    const bool useInstrumentedDispatch = isInstrumentedDispatch(dispatchTable);
    if (useInstrumentedDispatch) [[unlikely]]
        parser->m_context.at(pc).didParseOpcode();

    DispatchResult step = parser->runUnreachableLoop(pc, useInstrumentedDispatch);
    if (step == DispatchResult::Error) [[unlikely]]
        return errorResult();
    if (step == DispatchResult::Done)
        return doneResult(pc);

    if (pc.empty()) [[unlikely]]
        MUST_TAIL_CALL return handleUnexpectedEOF(parser, pc, dispatchTable, 0);
    uint8_t nextOp = pc[0];
    parser->beginInstruction(pc, nextOp);
    pc = pc.subspan(1);
    if (useInstrumentedDispatch) [[unlikely]] {
        if (!isValidOpType(nextOp)) [[unlikely]]
            MUST_TAIL_CALL return handleInvalidOpcode(parser, pc, dispatchTable, 0);
        parser->willParseOpcodeInstrumented(static_cast<OpType>(nextOp), pc);
    }
    MUST_TAIL_CALL return s_opcodeDispatchTable[nextOp](parser, pc, dispatchTable, 0);
}
#endif

template<typename Context>
auto FunctionParser<Context>::parseTopLevelBody(std::span<const uint8_t>& pc) -> PartialResult
{
    static_assert(!(Context::shouldFuseBranchCompare && tracksExecutionCost));
    static_assert(validateOpcodeDispatchTable());
    const uint32_t enclosedStackBegin = 0;
    m_controlStack.constructAndAppend(FixedVector<TypedExpression> { }, enclosedStackBegin, 0, m_context.at(pc).addTopLevel(BlockSignature { m_signature }));
    executionCostBeginRegion();

    bool useInstrumentedDispatch = verbose || m_context.withoutPosition().needsPerOpcodeHooks();
#if ENABLE(WEBASSEMBLY_OMGJIT)
    useInstrumentedDispatch |= Options::dumpWasmOpcodeStatistics();
#endif

#if HAVE(MUST_TAIL_CALL)
    if (pc.empty()) [[unlikely]]
        return fail(pc, "can't decode opcode"_s);
    uint8_t firstOp = pc[0];
    beginInstruction(pc, firstOp);
    pc = pc.subspan(1);
    const OpcodeDispatchTable& dispatchTable = useInstrumentedDispatch ? s_instrumentedDispatchTable : s_opcodeDispatchTable;
    if (useInstrumentedDispatch) [[unlikely]] {
        if (!isValidOpType(firstOp)) [[unlikely]]
            return fail(pc, "invalid opcode "_s, firstOp);
        willParseOpcodeInstrumented(static_cast<OpType>(firstOp), pc);
    }
    HandlerResult result = s_opcodeDispatchTable[firstOp](this, pc, dispatchTable, 0);
    if (result.status == DispatchResult::Error) [[unlikely]]
        return makeUnexpected(WTF::move(m_error));
    ASSERT(result.status == DispatchResult::Done);
    pc = source().last(result.remainingSize);
#else
    static constexpr OpcodeDispatchTable instrumentedDispatchSentinel { };
    const OpcodeDispatchTable& dispatchTable = useInstrumentedDispatch ? instrumentedDispatchSentinel : s_opcodeDispatchTable;
    while (m_controlStack.size()) {
        if (pc.empty()) [[unlikely]]
            return fail(pc, "can't decode opcode"_s);
        uint8_t op = pc[0];
        beginInstruction(pc, op);
        pc = pc.subspan(1);
        if (useInstrumentedDispatch) [[unlikely]] {
            if (!isValidOpType(op)) [[unlikely]]
                return fail(pc, "invalid opcode "_s, op);
            willParseOpcodeInstrumented(static_cast<OpType>(op), pc);
        }
        HandlerResult step = s_opcodeDispatchTable[op](this, pc, dispatchTable, 0);
        if (step.status == DispatchResult::Error) [[unlikely]]
            return makeUnexpected(WTF::move(m_error));
        pc = source().last(step.remainingSize);
        if (useInstrumentedDispatch) [[unlikely]]
            m_context.at(pc).didParseOpcode();
        if (step.status == DispatchResult::Done)
            break;
        if (step.status == DispatchResult::ContinueUnreachable) {
            DispatchResult unreachableStep = runUnreachableLoop(pc, useInstrumentedDispatch);
            if (unreachableStep == DispatchResult::Error) [[unlikely]]
                return makeUnexpected(WTF::move(m_error));
            if (unreachableStep == DispatchResult::Done)
                break;
        }
    }
#endif
    WASM_FAIL_IF_HELPER_FAILS(m_context.at(pc).endTopLevel(m_expressionStack.span()));
    if (Context::validateFunctionBodySize)
        WASM_FUNCTION_PARSER_FAIL_IF(!pc.empty(), "function body size doesn't match the expected size");

    ASSERT(currentOpcode() == OpType::End);
    return { };
}

// For handlers that parse the following opcode themselves instead of returning to the dispatcher.
// It is still a separate instruction to the Context.
template<typename Context>
void FunctionParser<Context>::consumeNextOpcode(std::span<const uint8_t>& pc, bool useInstrumentedDispatch)
{
    ASSERT(!pc.empty() && isValidOpType(pc[0]));
    if (useInstrumentedDispatch) [[unlikely]]
        m_context.at(pc).didParseOpcode();
    uint8_t opcode = pc[0];
    beginInstruction(pc, opcode);
    pc = pc.subspan(1);
    if (useInstrumentedDispatch) [[unlikely]]
        willParseOpcodeInstrumented(static_cast<OpType>(opcode), pc);
}

template<typename Context>
auto FunctionParser<Context>::parseFusedBinaryCompare(std::span<const uint8_t>& pc, OpType op, TypedExpression left, TypedExpression right, uint8_t nextOpcode, bool useInstrumentedDispatch) -> PartialResult
{
    ASSERT(nextOpcode == OpType::BrIf || nextOpcode == OpType::If);
    consumeNextOpcode(pc, useInstrumentedDispatch);

    if (nextOpcode == OpType::BrIf) {
        uint32_t target;
        WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target));

        ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;
        WASM_FAIL_IF_HELPER_FAILS(checkBranchTarget(data, Conditional));
        WASM_TRY_ADD_TO_CONTEXT(addFusedBranchCompare(op, data, left, right, expressionStack()));
        return { };
    }

    BlockSignature inlineSignature;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, inlineSignature), "can't get if's signature"_s);

    const uint32_t argumentCount = inlineSignature.argumentCount();
    WASM_FAIL_IF_HELPER_FAILS(checkArgumentsAndWiden(inlineSignature));
    const uint32_t parentStackHeight = m_expressionStack.size() - argumentCount;

    auto args = m_expressionStack.mutableSpan().last(argumentCount);
    ControlType control;
    WASM_TRY_ADD_TO_CONTEXT(addFusedIfCompare(op, left, right, WTF::move(inlineSignature), args, control));
    FixedVector<TypedExpression> elseSave;
    if (argumentCount) {
        elseSave = FixedVector<TypedExpression>::createWithSizeFromGenerator(argumentCount, [&](size_t i) {
            return m_expressionStack[parentStackHeight + i];
        });
    }
    ASSERT(m_currentStackBegin == parentEntryBegin());
    m_controlStack.constructAndAppend(WTF::move(elseSave), parentStackHeight, getLocalInitStackHeight(), WTF::move(control));
    m_currentStackBegin = parentStackHeight;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseFusedUnaryCompare(std::span<const uint8_t>& pc, OpType op, TypedExpression value, uint8_t nextOpcode, bool useInstrumentedDispatch) -> PartialResult
{
    ASSERT(nextOpcode == OpType::BrIf || nextOpcode == OpType::If);
    consumeNextOpcode(pc, useInstrumentedDispatch);

    if (nextOpcode == OpType::BrIf) {
        uint32_t target;
        WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target));

        ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;
        WASM_FAIL_IF_HELPER_FAILS(checkBranchTarget(data, Conditional));
        WASM_TRY_ADD_TO_CONTEXT(addFusedBranchCompare(op, data, value, expressionStack()));
        return { };
    }

    BlockSignature inlineSignature;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, inlineSignature), "can't get if's signature"_s);

    const uint32_t argumentCount = inlineSignature.argumentCount();
    WASM_FAIL_IF_HELPER_FAILS(checkArgumentsAndWiden(inlineSignature));
    const uint32_t parentStackHeight = m_expressionStack.size() - argumentCount;

    auto args = m_expressionStack.mutableSpan().last(argumentCount);
    ControlType control;
    WASM_TRY_ADD_TO_CONTEXT(addFusedIfCompare(op, value, WTF::move(inlineSignature), args, control));
    FixedVector<TypedExpression> elseSave;
    if (argumentCount) {
        elseSave = FixedVector<TypedExpression>::createWithSizeFromGenerator(argumentCount, [&](size_t i) {
            return m_expressionStack[parentStackHeight + i];
        });
    }
    ASSERT(m_currentStackBegin == parentEntryBegin());
    m_controlStack.constructAndAppend(WTF::move(elseSave), parentStackHeight, getLocalInitStackHeight(), WTF::move(control));
    m_currentStackBegin = parentStackHeight;
    return { };
}

template<typename Context>
template<auto body, typename FunctionParser<Context>::CostMode costMode, typename FunctionParser<Context>::NextMode nextMode>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseBodyOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    if constexpr (costMode == CostMode::Charge || costMode == CostMode::ChargeAndFlush)
        chargeExecutionCost(pendingCostOps);
    if constexpr (costMode == CostMode::Flush || costMode == CostMode::ChargeAndFlush)
        parser->flushExecutionCost(pendingCostOps);
    WASM_HANDLER_FAIL_IF_HELPER_FAILS((parser->*body)(pc));
    if constexpr (nextMode == NextMode::Unreachable)
        WASM_DISPATCH_UNREACHABLE(parser, pc, dispatchTable, pendingCostOps);
    else
        WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<OpType op, TypeKind lhsKind>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::failBinaryOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable&, uint32_t) -> HandlerResult
{
    constexpr Type lhsType = Type::fromBareKind(lhsKind);

    size_t stackSize = parser->m_expressionStack.size();
    WASM_HANDLER_PARSER_FAIL_IF(stackSize == parser->m_currentStackBegin, "can't pop empty stack in "_s, "binary right"_s);
    WASM_HANDLER_PARSER_FAIL_IF(stackSize - parser->m_currentStackBegin < 2, "can't pop empty stack in "_s, "binary left"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(parser->peekExpression(stackSize, 2).type() != lhsType, op, " left value type mismatch"_s);
    return parser->failWithValidationError(op, " right value type mismatch"_s);
}

template<typename Context>
template<OpType op, typename FunctionParser<Context>::BinaryOperationHandler handler, TypeKind returnKind, TypeKind lhsKind, TypeKind rhsKind, bool isCompare>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseBinaryOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type returnType = Type::fromBareKind(returnKind);
    constexpr Type lhsType = Type::fromBareKind(lhsKind);
    constexpr Type rhsType = Type::fromBareKind(rhsKind);

    chargeExecutionCost(pendingCostOps);

    size_t stackSize = parser->m_expressionStack.size();
    if (stackSize - parser->m_currentStackBegin < 2) [[unlikely]]
        MUST_TAIL_CALL return failBinaryOp<op, lhsKind>(parser, pc, dispatchTable, pendingCostOps);

    TypedExpression right = parser->peekExpression(stackSize, 1);
    TypedExpression left = parser->peekExpression(stackSize, 2);

    if (left.type() != lhsType || right.type() != rhsType) [[unlikely]]
        MUST_TAIL_CALL return failBinaryOp<op, lhsKind>(parser, pc, dispatchTable, pendingCostOps);

    if constexpr (isCompare && Context::shouldFuseBranchCompare) {
        if (!pc.empty() && (pc[0] == OpType::BrIf || pc[0] == OpType::If)) {
            parser->commitPop(stackSize, "WasmFunctionParser.h binary"_s, right, left);
            uint8_t nextOpcode = pc[0];
            WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseFusedBinaryCompare(pc, op, left, right, nextOpcode, isInstrumentedDispatch(dispatchTable)));
            WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
        }
    }

    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, returnType, "WasmFunctionParser.h binary"_s, [&](ExpressionType& result) {
        return (parser->m_context.at(pc).*handler)(left, right, result);
    }, right, left));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<OpType op>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::failUnaryOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable&, uint32_t) -> HandlerResult
{
    WASM_HANDLER_PARSER_FAIL_IF(parser->m_expressionStack.size() == parser->m_currentStackBegin, "can't pop empty stack in "_s, "unary"_s);
    return parser->failWithValidationError(op, " value type mismatch"_s);
}

template<typename Context>
template<OpType op, typename FunctionParser<Context>::UnaryOperationHandler handler, TypeKind returnKind, TypeKind operandKind, bool isCompare>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseUnaryOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type returnType = Type::fromBareKind(returnKind);
    constexpr Type operandType = Type::fromBareKind(operandKind);

    chargeExecutionCost(pendingCostOps);

    size_t stackSize = parser->m_expressionStack.size();
    if (stackSize == parser->m_currentStackBegin) [[unlikely]]
        MUST_TAIL_CALL return failUnaryOp<op>(parser, pc, dispatchTable, pendingCostOps);

    TypedExpression value = parser->peekExpression(stackSize, 1);

    if (value.type() != operandType) [[unlikely]]
        MUST_TAIL_CALL return failUnaryOp<op>(parser, pc, dispatchTable, pendingCostOps);

    if constexpr (isCompare && Context::shouldFuseBranchCompare) {
        if (!pc.empty() && (pc[0] == OpType::BrIf || pc[0] == OpType::If)) {
            parser->commitPop(stackSize, "WasmFunctionParser.h unary"_s, value);
            uint8_t nextOpcode = pc[0];
            WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseFusedUnaryCompare(pc, op, value, nextOpcode, isInstrumentedDispatch(dispatchTable)));
            WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
        }
    }

    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, returnType, "WasmFunctionParser.h unary"_s, [&](ExpressionType& result) {
        return (parser->m_context.at(pc).*handler)(value, result);
    }, value));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<OpType op, TypeKind memoryKind>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseLoadSlow(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type memoryType = Type::fromBareKind(memoryKind);

    WASM_HANDLER_VALIDATOR_FAIL_IF(!parser->m_info.memoryCount(), "load instruction without memory"_s);

    uint32_t alignment;
    WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarUInt32(pc, alignment), "can't get load alignment"_s);

    uint8_t memoryIndex;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));

    const uint32_t naturalAlignment = memoryLog2Alignment(op);
    WASM_HANDLER_PARSER_FAIL_IF(alignment > naturalAlignment, "byte alignment "_s, 1ull << alignment, " exceeds load's natural alignment "_s, 1ull << naturalAlignment);

    uint64_t offset;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseMemoryOffset(pc, memoryIndex, offset));

    TypedExpression pointer;
    WASM_HANDLER_TRY_POP_EXPRESSION_STACK_INTO(pointer, "load pointer"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(pointer.type().kind() != parser->m_info.memory(memoryIndex).addressType().asWasmTypeKind(), op, " pointer type mismatch"_s);

    ExpressionType result;
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(load(static_cast<LoadOpType>(op), pointer, result, offset, memoryIndex));
    parser->m_expressionStack.constructAndAppend(memoryType, result);
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<OpType op, TypeKind memoryKind>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseLoadOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type memoryType = Type::fromBareKind(memoryKind);

    chargeExecutionCost(pendingCostOps);

    const uint32_t naturalAlignment = memoryLog2Alignment(op);
    size_t stackSize = parser->m_expressionStack.size();
    if (pc.size() < 2 || pc[0] > naturalAlignment || (pc[1] & 0x80) || stackSize == parser->m_currentStackBegin) [[unlikely]]
        MUST_TAIL_CALL return parseLoadSlow<op, memoryKind>(parser, pc, dispatchTable, pendingCostOps);

    uint64_t offset = pc[1];
    TypedExpression pointer = parser->peekExpression(stackSize, 1);
    if (pointer.type().kind() != parser->m_memory0AddressKind) [[unlikely]]
        MUST_TAIL_CALL return parseLoadSlow<op, memoryKind>(parser, pc, dispatchTable, pendingCostOps);

    pc = pc.subspan(2);
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, memoryType, "WasmFunctionParser.h load pointer"_s, [&](ExpressionType& result) {
        return parser->m_context.at(pc).load(static_cast<LoadOpType>(op), pointer, result, offset, 0);
    }, pointer));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<OpType op, TypeKind memoryKind>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseStoreSlow(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type memoryType = Type::fromBareKind(memoryKind);

    WASM_HANDLER_VALIDATOR_FAIL_IF(!parser->m_info.memoryCount(), "store instruction without memory"_s);

    uint32_t alignment;
    WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarUInt32(pc, alignment), "can't get store alignment"_s);

    uint8_t memoryIndex;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));

    const uint32_t naturalAlignment = memoryLog2Alignment(op);
    WASM_HANDLER_PARSER_FAIL_IF(alignment > naturalAlignment, "byte alignment "_s, 1ull << alignment, " exceeds store's natural alignment "_s, 1ull << naturalAlignment);

    uint64_t offset;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseMemoryOffset(pc, memoryIndex, offset));

    TypedExpression value;
    TypedExpression pointer;
    WASM_HANDLER_TRY_POP_EXPRESSION_STACK_INTO(value, "store value"_s);
    WASM_HANDLER_TRY_POP_EXPRESSION_STACK_INTO(pointer, "store pointer"_s);

    WASM_HANDLER_VALIDATOR_FAIL_IF(pointer.type().kind() != parser->m_info.memory(memoryIndex).addressType().asWasmTypeKind(), op, " pointer type mismatch"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(value.type() != memoryType, op, " value type mismatch"_s);

    WASM_HANDLER_TRY_ADD_TO_CONTEXT(store(static_cast<StoreOpType>(op), pointer, value, offset, memoryIndex));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<OpType op, TypeKind memoryKind>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseStoreOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type memoryType = Type::fromBareKind(memoryKind);

    chargeExecutionCost(pendingCostOps);

    const uint32_t naturalAlignment = memoryLog2Alignment(op);
    size_t stackSize = parser->m_expressionStack.size();
    if (pc.size() < 2 || pc[0] > naturalAlignment || (pc[1] & 0x80) || stackSize - parser->m_currentStackBegin < 2) [[unlikely]]
        MUST_TAIL_CALL return parseStoreSlow<op, memoryKind>(parser, pc, dispatchTable, pendingCostOps);

    uint64_t offset = pc[1];
    TypedExpression value = parser->peekExpression(stackSize, 1);
    TypedExpression pointer = parser->peekExpression(stackSize, 2);
    if (pointer.type().kind() != parser->m_memory0AddressKind || value.type() != memoryType) [[unlikely]]
        MUST_TAIL_CALL return parseStoreSlow<op, memoryKind>(parser, pc, dispatchTable, pendingCostOps);

    pc = pc.subspan(2);
    parser->commitPop(stackSize, "WasmFunctionParser.h store"_s, value, pointer);
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(store(static_cast<StoreOpType>(op), pointer, value, offset, 0));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::truncSaturated(std::span<const uint8_t> pc, Ext1OpType op, Type returnType, Type operandType) -> PartialResult
{
    TypedExpression value;
    WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "unary"_s);

    WASM_VALIDATOR_FAIL_IF(value.type() != operandType, "trunc-saturated value type mismatch. Expected: "_s, operandType, " but expression stack has "_s, value.type());

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(truncSaturated(op, value, result, returnType, operandType));
    m_expressionStack.constructAndAppend(returnType, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::atomicLoad(std::span<const uint8_t>& pc, ExtAtomicOpType op, Type memoryType) -> PartialResult
{
    WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "atomic instruction without memory"_s);

    uint32_t alignment;
    uint64_t offset;
    TypedExpression pointer;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get load alignment"_s);
    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
    WASM_FUNCTION_PARSER_FAIL_IF(alignment != memoryLog2Alignment(op), "byte alignment "_s, 1ull << alignment, " does not match against atomic op's natural alignment "_s, 1ull << memoryLog2Alignment(op));

    WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, offset));
    WASM_TRY_POP_EXPRESSION_STACK_INTO(pointer, "load pointer"_s);

    WASM_VALIDATOR_FAIL_IF(pointer.type().kind() != m_info.memory(memoryIndex).addressType().asWasmTypeKind(), static_cast<unsigned>(op), " pointer type mismatch"_s);

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(atomicLoad(op, memoryType, pointer, result, offset, memoryIndex));
    m_expressionStack.constructAndAppend(memoryType, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::atomicStore(std::span<const uint8_t>& pc, ExtAtomicOpType op, Type memoryType) -> PartialResult
{
    WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "atomic instruction without memory"_s);

    uint32_t alignment;
    uint64_t offset;
    TypedExpression value;
    TypedExpression pointer;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get store alignment"_s);
    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
    WASM_FUNCTION_PARSER_FAIL_IF(alignment != memoryLog2Alignment(op), "byte alignment "_s, 1ull << alignment, " does not match against atomic op's natural alignment "_s, 1ull << memoryLog2Alignment(op));
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, offset));

    WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "store value"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(pointer, "store pointer"_s);

    WASM_VALIDATOR_FAIL_IF(pointer.type().kind() != m_info.memory(memoryIndex).addressType().asWasmTypeKind(), OpType::ExtAtomic, " pointer type mismatch"_s);
    WASM_VALIDATOR_FAIL_IF(value.type() != memoryType, OpType::ExtAtomic, " value type mismatch"_s);

    WASM_TRY_ADD_TO_CONTEXT(atomicStore(op, memoryType, pointer, value, offset, memoryIndex));
    return { };
}

template<typename Context>
auto FunctionParser<Context>::atomicBinaryRMW(std::span<const uint8_t>& pc, ExtAtomicOpType op, Type memoryType) -> PartialResult
{
    WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "atomic instruction without memory"_s);

    uint32_t alignment;
    uint64_t offset;
    TypedExpression pointer;
    TypedExpression value;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get load alignment"_s);
    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
    WASM_FUNCTION_PARSER_FAIL_IF(alignment != memoryLog2Alignment(op), "byte alignment "_s, 1ull << alignment, " does not match against atomic op's natural alignment "_s, 1ull << memoryLog2Alignment(op));
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, offset));
    WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "value"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(pointer, "pointer"_s);

    WASM_VALIDATOR_FAIL_IF(pointer.type().kind() != m_info.memory(memoryIndex).addressType().asWasmTypeKind(), static_cast<unsigned>(op), " pointer type mismatch"_s);
    WASM_VALIDATOR_FAIL_IF(value.type() != memoryType, static_cast<unsigned>(op), " value type mismatch"_s);

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(atomicBinaryRMW(op, memoryType, pointer, value, result, offset, memoryIndex));
    m_expressionStack.constructAndAppend(memoryType, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::atomicCompareExchange(std::span<const uint8_t>& pc, ExtAtomicOpType op, Type memoryType) -> PartialResult
{
    WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "atomic instruction without memory"_s);

    uint32_t alignment;
    uint64_t offset;
    TypedExpression pointer;
    TypedExpression expected;
    TypedExpression value;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get load alignment"_s);
    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
    WASM_FUNCTION_PARSER_FAIL_IF(alignment !=  memoryLog2Alignment(op), "byte alignment "_s, 1ull << alignment, " does not match against atomic op's natural alignment "_s, 1ull << memoryLog2Alignment(op));
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, offset));
    WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "value"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(expected, "expected"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(pointer, "pointer"_s);

    WASM_VALIDATOR_FAIL_IF(pointer.type().kind() != m_info.memory(memoryIndex).addressType().asWasmTypeKind(), static_cast<unsigned>(op), " pointer type mismatch"_s);
    WASM_VALIDATOR_FAIL_IF(expected.type() != memoryType, static_cast<unsigned>(op), " expected type mismatch"_s);
    WASM_VALIDATOR_FAIL_IF(value.type() != memoryType, static_cast<unsigned>(op), " value type mismatch"_s);

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(atomicCompareExchange(op, memoryType, pointer, expected, value, result, offset, memoryIndex));
    m_expressionStack.constructAndAppend(memoryType, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::atomicWait(std::span<const uint8_t>& pc, ExtAtomicOpType op, Type memoryType) -> PartialResult
{
    WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "atomic instruction without memory"_s);

    uint32_t alignment;
    uint64_t offset;
    TypedExpression pointer;
    TypedExpression value;
    TypedExpression timeout;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get load alignment"_s);
    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
    WASM_FUNCTION_PARSER_FAIL_IF(alignment != memoryLog2Alignment(op), "byte alignment "_s, 1ull << alignment, " does not match against atomic op's natural alignment "_s, 1ull << memoryLog2Alignment(op));
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, offset));
    WASM_TRY_POP_EXPRESSION_STACK_INTO(timeout, "timeout"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "value"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(pointer, "pointer"_s);

    WASM_VALIDATOR_FAIL_IF(pointer.type().kind() != m_info.memory(memoryIndex).addressType().asWasmTypeKind(), static_cast<unsigned>(op), " pointer type mismatch"_s);
    WASM_VALIDATOR_FAIL_IF(value.type() != memoryType, static_cast<unsigned>(op), " value type mismatch"_s);
    WASM_VALIDATOR_FAIL_IF(!timeout.type().isI64(), static_cast<unsigned>(op), " timeout type mismatch"_s);

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(atomicWait(op, pointer, value, timeout, result, offset, memoryIndex));
    m_expressionStack.constructAndAppend(Types::I32, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::atomicNotify(std::span<const uint8_t>& pc, ExtAtomicOpType op) -> PartialResult
{
    WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "atomic instruction without memory"_s);

    uint32_t alignment;
    uint64_t offset;
    TypedExpression pointer;
    TypedExpression count;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get load alignment"_s);
    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
    WASM_FUNCTION_PARSER_FAIL_IF(alignment != memoryLog2Alignment(op), "byte alignment "_s, 1ull << alignment, " does not match against atomic op's natural alignment "_s, 1ull << memoryLog2Alignment(op));
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, offset));
    WASM_TRY_POP_EXPRESSION_STACK_INTO(count, "count"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(pointer, "pointer"_s);

    WASM_VALIDATOR_FAIL_IF(pointer.type().kind() != m_info.memory(memoryIndex).addressType().asWasmTypeKind(), static_cast<unsigned>(op), " pointer type mismatch"_s);
    WASM_VALIDATOR_FAIL_IF(!count.type().isI32(), static_cast<unsigned>(op), " count type mismatch"_s); // The spec's definition is saying i64, but all implementations (including tests) are using i32. So looks like the spec is wrong.

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(atomicNotify(op, pointer, count, result, offset, memoryIndex));
    m_expressionStack.constructAndAppend(Types::I32, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::atomicFence(std::span<const uint8_t>& pc, ExtAtomicOpType op) -> PartialResult
{
    uint8_t flags;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseUInt8(pc, flags), "can't get flags"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(flags != 0x0, "flags should be 0x0 but got "_s, flags);
    WASM_TRY_ADD_TO_CONTEXT(atomicFence(op, flags));
    return { };
}

#if ENABLE(B3_JIT)
template<typename Context>
template<bool isReachable, typename>
auto FunctionParser<Context>::simd(std::span<const uint8_t>& pc, SIMDLaneOperation op, SIMDLane lane, SIMDSignMode signMode, B3::Air::Arg optionalRelation) -> PartialResult
{
    UNUSED_PARAM(signMode);
    m_context.at(pc).notifyFunctionUsesSIMD();

    auto pushUnreachable = [&](auto type) -> PartialResult {
        ASSERT(isReachable);
        // Appease generators without SIMD support.
        m_expressionStack.constructAndAppend(type, m_context.at(pc).addConstant(Types::F64, 0));
        return { };
    };

    // only used in some specializations
    UNUSED_VARIABLE(pushUnreachable);
    UNUSED_PARAM(optionalRelation);

    auto parseMemOp = [&](uint64_t& offset, TypedExpression& pointer, uint8_t& memoryIndex) -> PartialResult {
        uint32_t maxAlignment;
        switch (op) {
        case SIMDLaneOperation::LoadLane8:
        case SIMDLaneOperation::StoreLane8:
        case SIMDLaneOperation::LoadSplat8:
            maxAlignment = 0;
            break;
        case SIMDLaneOperation::LoadLane16:
        case SIMDLaneOperation::StoreLane16:
        case SIMDLaneOperation::LoadSplat16:
            maxAlignment = 1;
            break;
        case SIMDLaneOperation::LoadLane32:
        case SIMDLaneOperation::StoreLane32:
        case SIMDLaneOperation::LoadSplat32:
        case SIMDLaneOperation::LoadPad32:
            maxAlignment = 2;
            break;
        case SIMDLaneOperation::LoadLane64:
        case SIMDLaneOperation::StoreLane64:
        case SIMDLaneOperation::LoadSplat64:
        case SIMDLaneOperation::LoadPad64:
        case SIMDLaneOperation::LoadExtend8U:
        case SIMDLaneOperation::LoadExtend8S:
        case SIMDLaneOperation::LoadExtend16U:
        case SIMDLaneOperation::LoadExtend16S:
        case SIMDLaneOperation::LoadExtend32U:
        case SIMDLaneOperation::LoadExtend32S:
            maxAlignment = 3;
            break;
        case SIMDLaneOperation::Load:
        case SIMDLaneOperation::Store:
            maxAlignment = 4;
            break;
        default: RELEASE_ASSERT_NOT_REACHED();
        }

        WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "simd memory instructions need a memory defined in the module"_s);

        uint32_t alignment;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get simd memory op alignment"_s);
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, offset));

        WASM_VALIDATOR_FAIL_IF(alignment > maxAlignment, "alignment: "_s, alignment, " can't be larger than max alignment for simd operation: "_s, maxAlignment);

        if constexpr (!isReachable)
            return { };

        WASM_TRY_POP_EXPRESSION_STACK_INTO(pointer, "simd memory op pointer"_s);
        WASM_VALIDATOR_FAIL_IF(pointer.type().kind() != m_info.memory(memoryIndex).addressType().asWasmTypeKind(), "pointer type mismatch"_s);

        return { };
    };

    if (isRelaxedSIMDOperation(op))
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmRelaxedSIMD(), "relaxed simd instructions not supported"_s);

    switch (op) {
    case SIMDLaneOperation::Const: {
        v128_t constant;
        ASSERT(lane == SIMDLane::v128);
        ASSERT(signMode == SIMDSignMode::None);
        WASM_FUNCTION_PARSER_FAIL_IF(!parseImmByteArray16(pc, constant), "can't parse 128-bit vector constant"_s);

        if constexpr (!isReachable)
            return { };

        if (Context::tierSupportsSIMD()) {
            m_expressionStack.constructAndAppend(Types::V128, m_context.at(pc).addSIMDConstant(constant));
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::Splat: {
        ASSERT(signMode == SIMDSignMode::None);

        if constexpr (!isReachable)
            return { };

        TypedExpression scalar;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(scalar, "select condition"_s);
        bool okType;
        switch (lane) {
        case SIMDLane::i8x16:
        case SIMDLane::i16x8:
        case SIMDLane::i32x4:
            okType = scalar.type().isI32();
            break;
        case SIMDLane::i64x2:
            okType = scalar.type().isI64();
            break;
        case SIMDLane::f32x4:
            okType = scalar.type().isF32();
            break;
        case SIMDLane::f64x2:
            okType = scalar.type().isF64();
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
        WASM_VALIDATOR_FAIL_IF(!okType, "Wrong type to SIMD splat"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDSplat(lane, scalar, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::Shr:
    case SIMDLaneOperation::Shl: {
        if constexpr (!isReachable)
            return { };

        TypedExpression vector;
        TypedExpression shift;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(shift, "shift i32"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(vector, "shift vector"_s);
        WASM_VALIDATOR_FAIL_IF(!vector.type().isV128(), "Shift vector must be v128"_s);
        WASM_VALIDATOR_FAIL_IF(!shift.type().isI32(), "Shift amount must be i32"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDShift(op, SIMDInfo { lane, signMode }, vector, shift, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);

    }
    case SIMDLaneOperation::ExtmulLow:
    case SIMDLaneOperation::ExtmulHigh: {
        if constexpr (!isReachable)
            return { };

        TypedExpression lhs;
        TypedExpression rhs;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(rhs, "rhs"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(lhs, "lhs"_s);
        WASM_VALIDATOR_FAIL_IF(!lhs.type().isV128(), "extmul lhs vector must be v128"_s);
        WASM_VALIDATOR_FAIL_IF(!rhs.type().isV128(), "extmul rhs vector must be v128"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDExtmul(op, SIMDInfo { lane, signMode }, lhs, rhs, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::LoadSplat8:
    case SIMDLaneOperation::LoadSplat16:
    case SIMDLaneOperation::LoadSplat32:
    case SIMDLaneOperation::LoadSplat64:
    case SIMDLaneOperation::Load: {
        uint64_t offset;
        TypedExpression pointer;
        uint8_t memoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemOp(offset, pointer, memoryIndex));

        if constexpr (!isReachable)
            return { };

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            if (op == SIMDLaneOperation::Load)
                WASM_TRY_ADD_TO_CONTEXT(addSIMDLoad(pointer, offset, result, memoryIndex));
            else
                WASM_TRY_ADD_TO_CONTEXT(addSIMDLoadSplat(op, pointer, offset, result, memoryIndex));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::Store: {
        TypedExpression val;

        if (isReachable) {
            WASM_TRY_POP_EXPRESSION_STACK_INTO(val, "val"_s);
            WASM_VALIDATOR_FAIL_IF(!val.type().isV128(), "store vector must be v128"_s);
        }

        uint64_t offset;
        TypedExpression pointer;
        uint8_t memoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemOp(offset, pointer, memoryIndex));

        if constexpr (!isReachable)
            return { };

        if (Context::tierSupportsSIMD())
            WASM_TRY_ADD_TO_CONTEXT(addSIMDStore(val, pointer, offset, memoryIndex));
        return { };
    }
    case SIMDLaneOperation::LoadLane8:
    case SIMDLaneOperation::LoadLane16:
    case SIMDLaneOperation::LoadLane32:
    case SIMDLaneOperation::LoadLane64: {
        uint64_t offset;
        TypedExpression pointer;
        TypedExpression vector;
        uint8_t laneIndex;
        uint8_t laneCount = ([&] {
            switch (op) {
            case SIMDLaneOperation::LoadLane8:
                return 16;
            case SIMDLaneOperation::LoadLane16:
                return 8;
            case SIMDLaneOperation::LoadLane32:
                return 4;
            case SIMDLaneOperation::LoadLane64:
                return 2;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        })();

        if (isReachable) {
            WASM_TRY_POP_EXPRESSION_STACK_INTO(vector, "vector"_s);
            WASM_VALIDATOR_FAIL_IF(!vector.type().isV128(), "load_lane input must be a vector"_s);
        }

        uint8_t memoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemOp(offset, pointer, memoryIndex));
        WASM_FAIL_IF_HELPER_FAILS(parseImmLaneIdx(pc, laneCount, laneIndex));

        if constexpr (!isReachable)
            return { };

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDLoadLane(op, pointer, vector, offset, laneIndex, result, memoryIndex));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::StoreLane8:
    case SIMDLaneOperation::StoreLane16:
    case SIMDLaneOperation::StoreLane32:
    case SIMDLaneOperation::StoreLane64: {
        uint64_t offset;
        TypedExpression pointer;
        TypedExpression vector;
        uint8_t laneIndex;
        uint8_t laneCount = ([&] {
            switch (op) {
            case SIMDLaneOperation::StoreLane8:
                return 16;
            case SIMDLaneOperation::StoreLane16:
                return 8;
            case SIMDLaneOperation::StoreLane32:
                return 4;
            case SIMDLaneOperation::StoreLane64:
                return 2;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        })();

        if (isReachable) {
            WASM_TRY_POP_EXPRESSION_STACK_INTO(vector, "vector"_s);
            WASM_VALIDATOR_FAIL_IF(!vector.type().isV128(), "store_lane input must be a vector"_s);
        }

        uint8_t memoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemOp(offset, pointer, memoryIndex));
        WASM_FAIL_IF_HELPER_FAILS(parseImmLaneIdx(pc, laneCount, laneIndex));

        if constexpr (!isReachable)
            return { };

        if (Context::tierSupportsSIMD())
            WASM_TRY_ADD_TO_CONTEXT(addSIMDStoreLane(op, pointer, vector, offset, laneIndex, memoryIndex));
        return { };
    }
    case SIMDLaneOperation::LoadExtend8U:
    case SIMDLaneOperation::LoadExtend8S:
    case SIMDLaneOperation::LoadExtend16U:
    case SIMDLaneOperation::LoadExtend16S:
    case SIMDLaneOperation::LoadExtend32U:
    case SIMDLaneOperation::LoadExtend32S: {
        uint64_t offset;
        TypedExpression pointer;
        uint8_t memoryIndex;

        WASM_FAIL_IF_HELPER_FAILS(parseMemOp(offset, pointer, memoryIndex));

        if constexpr (!isReachable)
            return { };

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDLoadExtend(op, pointer, offset, result, memoryIndex));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::LoadPad32:
    case SIMDLaneOperation::LoadPad64: {
        uint64_t offset;
        TypedExpression pointer;
        uint8_t memoryIndex;

        WASM_FAIL_IF_HELPER_FAILS(parseMemOp(offset, pointer, memoryIndex));

        if constexpr (!isReachable)
            return { };

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDLoadPad(op, pointer, offset, result, memoryIndex));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::Shuffle: {
        v128_t imm;
        TypedExpression a;
        TypedExpression b;

        WASM_FUNCTION_PARSER_FAIL_IF(!parseImmByteArray16(pc, imm), "can't parse 128-bit shuffle immediate"_s);
        for (uint8_t laneIndex : imm.u8x16)
            WASM_FUNCTION_PARSER_FAIL_IF(laneIndex >= 2 * elementCount(lane));

        if constexpr (!isReachable)
            return { };

        WASM_TRY_POP_EXPRESSION_STACK_INTO(b, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(!b.type().isV128(), "shuffle input must be a vector"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(a, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(!a.type().isV128(), "shuffle input must be a vector"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDShuffle(imm, a, b, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::ExtractLane: {
        uint8_t laneIdx;
        TypedExpression v;
        WASM_FAIL_IF_HELPER_FAILS(parseImmLaneIdx(pc, elementCount(lane), laneIdx));

        if constexpr (!isReachable)
            return { };

        WASM_TRY_POP_EXPRESSION_STACK_INTO(v, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(v.type() != Types::V128, "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDExtractLane(SIMDInfo { lane, signMode }, laneIdx, v, result));
            m_expressionStack.constructAndAppend(simdScalarType(lane), result);
            return { };
        }
        return pushUnreachable(simdScalarType(lane));
    }
    case SIMDLaneOperation::ReplaceLane: {
        uint8_t laneIdx;
        TypedExpression v;
        TypedExpression s;
        WASM_FAIL_IF_HELPER_FAILS(parseImmLaneIdx(pc, elementCount(lane), laneIdx));

        if constexpr (!isReachable)
            return { };

        WASM_TRY_POP_EXPRESSION_STACK_INTO(s, "scalar argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(v, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(v.type() != Types::V128, "type mismatch for argument 1"_s);
        WASM_VALIDATOR_FAIL_IF(s.type() != simdScalarType(lane), "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDReplaceLane(SIMDInfo { lane, signMode }, laneIdx, v, s, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::Bitmask:
    case SIMDLaneOperation::AnyTrue:
    case SIMDLaneOperation::AllTrue: {
        if constexpr (!isReachable)
            return { };

        TypedExpression v;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(v, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(v.type() != Types::V128, "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDI_V(op, SIMDInfo { lane, signMode }, v, result));
            m_expressionStack.constructAndAppend(Types::I32, result);
            return { };
        }
        return pushUnreachable(Types::I32);
    }
    case SIMDLaneOperation::ExtaddPairwise:
    case SIMDLaneOperation::Convert:
    case SIMDLaneOperation::ConvertLow:
    case SIMDLaneOperation::ExtendHigh:
    case SIMDLaneOperation::ExtendLow:
    case SIMDLaneOperation::TruncSat:
    case SIMDLaneOperation::RelaxedTruncSat:
    case SIMDLaneOperation::Not:
    case SIMDLaneOperation::Demote:
    case SIMDLaneOperation::Promote:
    case SIMDLaneOperation::Abs:
    case SIMDLaneOperation::Neg:
    case SIMDLaneOperation::Popcnt:
    case SIMDLaneOperation::Ceil:
    case SIMDLaneOperation::Floor:
    case SIMDLaneOperation::Trunc:
    case SIMDLaneOperation::Nearest:
    case SIMDLaneOperation::Sqrt: {
        if constexpr (!isReachable)
            return { };

        TypedExpression v;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(v, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(v.type() != Types::V128, "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDV_V(op, SIMDInfo { lane, signMode }, v, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::BitwiseSelect:
    case SIMDLaneOperation::RelaxedLaneSelect: {
        if constexpr (!isReachable)
            return { };

        TypedExpression v1;
        TypedExpression v2;
        TypedExpression c;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(c, "vector argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(v2, "vector argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(v1, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(v1.type() != Types::V128, "type mismatch for argument 2"_s);
        WASM_VALIDATOR_FAIL_IF(v2.type() != Types::V128, "type mismatch for argument 1"_s);
        WASM_VALIDATOR_FAIL_IF(c.type() != Types::V128, "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDBitwiseSelect(v1, v2, c, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::GreaterThan:
    case SIMDLaneOperation::GreaterThanOrEqual:
    case SIMDLaneOperation::LessThan:
    case SIMDLaneOperation::LessThanOrEqual: {
        if constexpr (!isReachable)
            return { };

        TypedExpression rhs;
        TypedExpression lhs;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(rhs, "vector argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(lhs, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(lhs.type() != Types::V128, "type mismatch for argument 1"_s);
        WASM_VALIDATOR_FAIL_IF(rhs.type() != Types::V128, "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDRelOp(op, SIMDInfo { lane, signMode }, lhs, rhs, optionalRelation, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::Equal:
    case SIMDLaneOperation::NotEqual: {
        if constexpr (!isReachable)
            return { };

        TypedExpression rhs;
        TypedExpression lhs;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(rhs, "vector argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(lhs, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(lhs.type() != Types::V128, "type mismatch for argument 1"_s);
        WASM_VALIDATOR_FAIL_IF(rhs.type() != Types::V128, "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDRelOp(op, SIMDInfo { lane, signMode }, lhs, rhs, optionalRelation, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::And:
    case SIMDLaneOperation::Andnot:
    case SIMDLaneOperation::AvgRound:
    case SIMDLaneOperation::DotProduct:
    case SIMDLaneOperation::Add:
    case SIMDLaneOperation::Mul:
    case SIMDLaneOperation::MulSat:
    case SIMDLaneOperation::Sub:
    case SIMDLaneOperation::Div:
    case SIMDLaneOperation::Pmax:
    case SIMDLaneOperation::Pmin:
    case SIMDLaneOperation::Or:
    case SIMDLaneOperation::Swizzle:
    case SIMDLaneOperation::RelaxedSwizzle:
    case SIMDLaneOperation::Xor:
    case SIMDLaneOperation::Narrow:
    case SIMDLaneOperation::AddSat:
    case SIMDLaneOperation::SubSat:
    case SIMDLaneOperation::Max:
    case SIMDLaneOperation::Min:
    case SIMDLaneOperation::RelaxedMin:
    case SIMDLaneOperation::RelaxedMax:
    case SIMDLaneOperation::RelaxedQ15Mulr:
    case SIMDLaneOperation::RelaxedDotI8x16I7x16: {
        if constexpr (!isReachable)
            return { };

        TypedExpression a;
        TypedExpression b;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(b, "vector argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(a, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(a.type() != Types::V128, "type mismatch for argument 1"_s);
        WASM_VALIDATOR_FAIL_IF(b.type() != Types::V128, "type mismatch for argument 0"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDV_VV(op, SIMDInfo { lane, signMode }, a, b, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    case SIMDLaneOperation::RelaxedMAdd:
    case SIMDLaneOperation::RelaxedNMAdd:
    case SIMDLaneOperation::RelaxedDotI8x16I7x16Add: {
        if constexpr (!isReachable)
            return { };
        TypedExpression a;
        TypedExpression b;
        TypedExpression c;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(c, "vector argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(b, "vector argument"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(a, "vector argument"_s);
        WASM_VALIDATOR_FAIL_IF(a.type() != Types::V128, "type mismatch for argument 0"_s);
        WASM_VALIDATOR_FAIL_IF(b.type() != Types::V128, "type mismatch for argument 1"_s);
        WASM_VALIDATOR_FAIL_IF(c.type() != Types::V128, "type mismatch for argument 2"_s);

        if (Context::tierSupportsSIMD()) {
            ExpressionType result;
            WASM_TRY_ADD_TO_CONTEXT(addSIMDRelaxedFMA(op, SIMDInfo { lane, signMode }, a, b, c, result));
            m_expressionStack.constructAndAppend(Types::V128, result);
            return { };
        }
        return pushUnreachable(Types::V128);
    }
    default:
        ASSERT_NOT_REACHED();
        WASM_FUNCTION_PARSER_FAIL_IF(true, "invalid simd op "_s, SIMDLaneOperationDump(op));
        break;
    }
    return { };
}
#endif

template<typename Context>
auto FunctionParser<Context>::parseTableIndex(std::span<const uint8_t>& pc, unsigned& result) -> PartialResult
{
    unsigned tableIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, tableIndex), "can't parse table index"_s);
    WASM_VALIDATOR_FAIL_IF(tableIndex >= m_info.tableCount(), "table index "_s, tableIndex, " is invalid, limit is "_s, m_info.tableCount());
    result = tableIndex;
    return { };
}

template<typename Context>
ALWAYS_INLINE auto FunctionParser<Context>::parseIndexForLocal(std::span<const uint8_t>& pc, uint32_t& resultIndex) -> PartialResult
{
    uint32_t index;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, index), "can't get index for local"_s);
    WASM_VALIDATOR_FAIL_IF(index >= m_locals.size(), "attempt to use unknown local "_s, index, ", the number of locals is "_s, m_locals.size());
    resultIndex = index;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseIndexForGlobal(std::span<const uint8_t>& pc, uint32_t& resultIndex) -> PartialResult
{
    uint32_t index;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, index), "can't get global's index"_s);
    WASM_VALIDATOR_FAIL_IF(index >= m_info.globals.size(), index, " of unknown global, limit is "_s, m_info.globals.size());
    resultIndex = index;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseFunctionIndex(std::span<const uint8_t>& pc, FunctionSpaceIndex& resultIndex) -> PartialResult
{
    uint32_t functionIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, functionIndex), "can't parse function index"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(functionIndex >= m_info.functionIndexSpaceSize(), "function index "_s, functionIndex, " exceeds function index space "_s, m_info.functionIndexSpaceSize());
    resultIndex = FunctionSpaceIndex(functionIndex);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseExceptionIndex(std::span<const uint8_t>& pc, uint32_t& result) -> PartialResult
{
    uint32_t exceptionIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, exceptionIndex), "can't parse exception index"_s);
    WASM_VALIDATOR_FAIL_IF(exceptionIndex >= m_info.exceptionIndexSpaceSize(), "exception index "_s, exceptionIndex, " is invalid, limit is "_s, m_info.exceptionIndexSpaceSize());
    result = exceptionIndex;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseBranchTarget(std::span<const uint8_t>& pc, uint32_t& resultTarget, uint32_t unreachableBlocks) -> PartialResult
{
    uint32_t target;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, target), "can't get br / br_if's target"_s);

    auto controlStackSize = m_controlStack.size();
    // Take into account the unreachable blocks in the control stack that were not added because they were unrechable
    if (unreachableBlocks)
        controlStackSize += (unreachableBlocks - 1);
    WASM_FUNCTION_PARSER_FAIL_IF(target >= controlStackSize, "br / br_if's target "_s, target, " exceeds control stack size "_s, controlStackSize);

    resultTarget = target;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseDelegateTarget(std::span<const uint8_t>& pc, uint32_t& resultTarget, uint32_t unreachableBlocks) -> PartialResult
{
    // Right now, control stack includes try-delegate block, and delegate needs to specify outer scope.
    uint32_t target;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, target), "can't get delegate target"_s);
    Checked<uint32_t, RecordOverflow> controlStackSize { m_controlStack.size() };
    if (unreachableBlocks)
        controlStackSize += (unreachableBlocks - 1); // The first block is in the control stack already.
    controlStackSize -= 1; // delegate target does not include the current block.
    WASM_FUNCTION_PARSER_FAIL_IF(controlStackSize.hasOverflowed(), "invalid control stack size"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(target >= controlStackSize.value(), "delegate target "_s, target, " exceeds control stack size "_s, controlStackSize.value());
    resultTarget = target;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseElementIndex(std::span<const uint8_t>& pc, unsigned& result) -> PartialResult
{
    unsigned elementIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, elementIndex), "can't parse element index"_s);
    WASM_VALIDATOR_FAIL_IF(elementIndex >= m_info.elementCount(), "element index "_s, elementIndex, " is invalid, limit is "_s, m_info.elementCount());
    result = elementIndex;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseDataSegmentIndex(std::span<const uint8_t>& pc, unsigned& result) -> PartialResult
{
    unsigned dataSegmentIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, dataSegmentIndex), "can't parse data segment index"_s);
    WASM_VALIDATOR_FAIL_IF(dataSegmentIndex >= m_info.dataSegmentsCount(), "data segment index "_s, dataSegmentIndex, " is invalid, limit is "_s, m_info.dataSegmentsCount());
    result = dataSegmentIndex;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseMemoryIndex(std::span<const uint8_t>& pc, uint8_t& result) -> PartialResult {
    uint32_t memoryIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, memoryIndex), "can't get memory index"_s);
    WASM_VALIDATOR_FAIL_IF(memoryIndex >= m_info.memoryCount(), "memory index "_s, memoryIndex, " is out of range"_s);
    result = memoryIndex;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseMemoryIndexAndFixupAlignment(std::span<const uint8_t>& pc, uint32_t& alignment, uint8_t& result) -> PartialResult {
    // memarg ::= a:u32 o:u64 (if a < 2^6) | a:u32 x:memidx o:u64 (if 2^6 <= a < 2^7)
    WASM_FUNCTION_PARSER_FAIL_IF(alignment >= (1 << 7), "byte alignment immediate "_s, alignment, " is too large"_s);
    bool hasMemoryIndex = alignment & (1 << 6);
    alignment = alignment & 0b111111;
    result = 0;
    if (hasMemoryIndex)
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, result));
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseMemoryOffset(std::span<const uint8_t>& pc, uint8_t memoryIndex, uint64_t& result) -> PartialResult
{
    // The offset is encoded as a u64 whatever the memory's address type is; only its value is
    // restricted to the range the address type can hold.
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt64(pc, result), "can't get memory offset"_s);
    WASM_VALIDATOR_FAIL_IF(!m_info.memory(memoryIndex).isMemory64() && result > UINT32_MAX, "memory offset "_s, result, " is out of range for an i32 memory"_s);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseTableInitImmediates(std::span<const uint8_t>& pc, TableInitImmediates& result) -> PartialResult
{
    unsigned elementIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseElementIndex(pc, elementIndex));

    unsigned tableIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseTableIndex(pc, tableIndex));

    result.elementIndex = elementIndex;
    result.tableIndex = tableIndex;

    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseTableCopyImmediates(std::span<const uint8_t>& pc, TableCopyImmediates& result) -> PartialResult
{
    unsigned dstTableIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, dstTableIndex), "can't parse destination table index"_s);
    WASM_VALIDATOR_FAIL_IF(dstTableIndex >= m_info.tableCount(), "table index "_s, dstTableIndex, " is invalid, limit is "_s, m_info.tableCount());

    unsigned srcTableIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, srcTableIndex), "can't parse source table index"_s);
    WASM_VALIDATOR_FAIL_IF(srcTableIndex >= m_info.tableCount(), "table index "_s, srcTableIndex, " is invalid, limit is "_s, m_info.tableCount());

    result.dstTableIndex = dstTableIndex;
    result.srcTableIndex = srcTableIndex;

    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseCallIndirectImmediates(std::span<const uint8_t>& pc, uint32_t& signatureIndex, uint32_t& tableIndex) -> PartialResult
{
    WASM_FUNCTION_PARSER_FAIL_IF(!m_info.tableCount(), "call_indirect is only valid when a table is defined or imported"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, signatureIndex), "can't get call_indirect's signature index"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, tableIndex), "can't get call_indirect's table index"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(tableIndex >= m_info.tableCount(), "call_indirect's table index "_s, tableIndex, " invalid, limit is "_s, m_info.tableCount());
    WASM_FUNCTION_PARSER_FAIL_IF(m_info.typeCount() <= signatureIndex, "call_indirect's signature index "_s, signatureIndex, " exceeds known signatures "_s, m_info.typeCount());
    WASM_FUNCTION_PARSER_FAIL_IF(m_info.tables[tableIndex].type() != TableElementType::Funcref, "call_indirect is only valid when a table has type funcref"_s);
    WASM_VALIDATOR_FAIL_IF(m_info.rtt(TypeSignatureIndex(signatureIndex)).kind() != RTTKind::Function, "invalid type index (not a function signature) for call_indirect, got ", signatureIndex);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseAnnotatedSelectImmediates(std::span<const uint8_t>& pc, AnnotatedSelectImmediates& result) -> PartialResult
{
    uint32_t sizeOfAnnotationVector;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, sizeOfAnnotationVector), "select can't parse the size of annotation vector"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(sizeOfAnnotationVector != 1, "select invalid result arity for"_s);

    Type targetType;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseValueType(pc, m_info, targetType), "select can't parse annotations"_s);

    result.sizeOfAnnotationVector = sizeOfAnnotationVector;
    result.targetType = targetType;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseMemoryFillImmediate(std::span<const uint8_t>& pc, uint8_t& memoryIndex) -> PartialResult
{
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, memoryIndex));
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseMemoryCopyImmediates(std::span<const uint8_t>& pc, uint8_t& dstMemoryIndex, uint8_t& srcMemoryIndex) -> PartialResult
{
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, dstMemoryIndex));

    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, srcMemoryIndex));
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseMemoryInitImmediates(std::span<const uint8_t>& pc, MemoryInitImmediates& result) -> PartialResult
{
    unsigned dataSegmentIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseDataSegmentIndex(pc, dataSegmentIndex));

    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, memoryIndex));

    result.memoryIndex = memoryIndex;
    result.dataSegmentIndex = dataSegmentIndex;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseStructTypeIndex(std::span<const uint8_t>& pc, TypeSignatureIndex& structTypeIndex, ASCIILiteral operation) -> PartialResult
{
    uint32_t typeIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, typeIndex), "can't get type index for "_s, operation);
    WASM_VALIDATOR_FAIL_IF(typeIndex >= m_info.typeCount(), operation, " index "_s, typeIndex, " is out of bound"_s);
    structTypeIndex = TypeSignatureIndex(typeIndex);
    const auto& typeRTT = m_info.rtt(structTypeIndex);
    WASM_VALIDATOR_FAIL_IF(typeRTT.kind() != RTTKind::Struct, operation, ": invalid type index "_s, typeIndex);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseStructFieldIndex(std::span<const uint8_t>& pc, uint32_t& structFieldIndex, const RTT& structType, ASCIILiteral operation) -> PartialResult
{
    uint32_t fieldIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, fieldIndex), "can't get type index for "_s, operation);
    WASM_FUNCTION_PARSER_FAIL_IF(fieldIndex >= structType.fieldCount(), operation, " field immediate "_s, fieldIndex, " is out of bounds"_s);

    structFieldIndex = fieldIndex;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseStructTypeIndexAndFieldIndex(std::span<const uint8_t>& pc, StructTypeIndexAndFieldIndex& result, ASCIILiteral operation) -> PartialResult
{
    TypeSignatureIndex structTypeIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndex(pc, structTypeIndex, operation));

    const auto& typeRTT = m_info.rtt(structTypeIndex);
    uint32_t fieldIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseStructFieldIndex(pc, fieldIndex, typeRTT, operation));

    result.fieldIndex = fieldIndex;
    result.structTypeIndex = structTypeIndex;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseStructFieldManipulation(std::span<const uint8_t>& pc, StructFieldManipulation& result, ASCIILiteral operation) -> PartialResult
{
    StructTypeIndexAndFieldIndex typeIndexAndFieldIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndexAndFieldIndex(pc, typeIndexAndFieldIndex, operation));

    TypedExpression structRef;
    WASM_TRY_POP_EXPRESSION_STACK_INTO(structRef, "struct reference"_s);
    Type structRefType = Type { TypeKind::RefNull, m_info.rtt(typeIndexAndFieldIndex.structTypeIndex).asTypeIndex() };
    WASM_VALIDATOR_FAIL_IF(!isSubtype(structRef.type(), structRefType), operation, " structref to type "_s, structRef.type(), " expected "_s, structRefType);

    const auto& structType = m_info.rtt(typeIndexAndFieldIndex.structTypeIndex);
    WASM_VALIDATOR_FAIL_IF(structType.kind() != RTTKind::Struct, operation, " type index points into a non struct type"_s);

    result.structReference = structRef;
    result.indices.fieldIndex = typeIndexAndFieldIndex.fieldIndex;
    result.indices.structTypeIndex = typeIndexAndFieldIndex.structTypeIndex;
    result.field = structType.field(result.indices.fieldIndex);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::checkBranchTarget(const ControlType& target, BranchConditionalityTag conditionality) -> PartialResult
{
    if (!target.branchTargetArity())
        return { };

    const uint32_t sliceSize = m_expressionStack.size() - m_currentStackBegin;
    WASM_VALIDATOR_FAIL_IF(sliceSize < target.branchTargetArity(), ControlType::isTopLevel(target) ? "branch out of function"_s : "branch to block"_s, " on expression stack of size "_s, sliceSize, ", but block, "_s, target.signature() , " expects "_s, target.branchTargetArity(), " values"_s);

    const unsigned offset = m_expressionStack.size() - target.branchTargetArity();
    for (unsigned i = 0; i < target.branchTargetArity(); ++i) {
        WASM_VALIDATOR_FAIL_IF(!isSubtype(m_expressionStack[offset + i].type(), target.branchTargetType(i)), "branch's stack type is not a subtype of block's type branch target type. Stack value has type "_s, m_expressionStack[offset + i].type(), " but branch target expects a value of "_s, target.branchTargetType(i), " at index "_s, i);

        if (conditionality == Conditional) {
            // Types must widen to the branch target type via subtyping. See https://github.com/WebAssembly/gc/issues/516.
            // We only do this for conditional branches, because in unconditional branches we cannot observe the
            // broadening of our local values after the branch - we instead jump to a different block with exactly its
            // parameter types.
            m_expressionStack[offset + i].setType(target.branchTargetType(i));
        }
    }

    return { };
}

template<typename Context>
auto FunctionParser<Context>::checkLocalInitialized(uint32_t index) -> PartialResult
{
    // If typed funcrefs are off, non-defaultable locals fail earlier.
    if (isDefaultableType(typeOfLocal(index)))
        return { };

    WASM_VALIDATOR_FAIL_IF(!localIsInitialized(index), "non-defaultable function local "_s, index, " is accessed before initialization"_s);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::checkArgumentsAndWiden(const BlockSignature& blockSignature) -> PartialResult
{
    const uint32_t argumentCount = blockSignature.argumentCount();
    const uint32_t sliceSize = m_expressionStack.size() - m_currentStackBegin;
    WASM_VALIDATOR_FAIL_IF(sliceSize < argumentCount, "Too few values on stack for block. Block expects "_s, argumentCount, ", but only "_s, sliceSize, " were present. Block has signature: "_s, blockSignature);
    const uint32_t offset = m_expressionStack.size() - argumentCount;
    for (unsigned i = 0; i < argumentCount; ++i) {
        auto& slot = m_expressionStack[offset + i];
        const auto expectedType = blockSignature.argumentType(i);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(slot.type(), expectedType), "Block expects the argument at index "_s, i, " to be "_s, expectedType, " but argument has type "_s, slot.type());
        // Widen the operand to the block's declared parameter type, per the spec's
        // push_ctrl(op, in, out) doing push_vals(in): the block body must be validated
        // against its declared parameter types, not the narrower subtype that flowed in.
        // https://webassembly.github.io/spec/core/bikeshed/#validation-of-opcode-sequences
        slot.setType(expectedType);
    }

    return { };
}

template<typename Context>
auto FunctionParser<Context>::checkResultsAndWiden(const BlockSignature& blockSignature) -> PartialResult
{
    const uint32_t sliceSize = m_expressionStack.size() - m_currentStackBegin;
    WASM_VALIDATOR_FAIL_IF(blockSignature.returnCount() != sliceSize, " block with type: "_s, blockSignature, " returns: "_s, blockSignature.returnCount(), " but stack has: "_s, sliceSize, " values"_s);
    for (unsigned i = 0; i < blockSignature.returnCount(); ++i) {
        auto& slot = m_expressionStack[m_currentStackBegin + i];
        const auto expectedType = blockSignature.returnType(i);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(slot.type(), expectedType), "control flow returns with unexpected type. "_s, slot.type(), " is not a "_s, expectedType);
        // Widen the operand to the block's declared result type, per the spec's
        // end doing push_vals(frame.end_types): results leave the block as the
        // declared type, not the narrower subtype that reached the end.
        // https://webassembly.github.io/spec/core/bikeshed/#validation-of-opcode-sequences
        slot.setType(expectedType);
    }

    return { };
}

template<typename Context>
auto FunctionParser<Context>::endBlockAndCheckResultTypes(std::span<const uint8_t> pc, ControlEntry& entry) -> PartialResult
{
    // Widen each result to the block signature type before ending the block.
    // FIXME: mutating the expression stack for the block result is effectful, but there's no
    // better API yet. See https://bugs.webkit.org/show_bug.cgi?id=164353
    WASM_FAIL_IF_HELPER_FAILS(checkResultsAndWiden(entry.controlData.signature()));
    const uint32_t parentBegin = parentEntryBegin();
    auto enclosedStack = m_expressionStack.mutableSpan().subspan(parentBegin);
    // We should avoid adding other callsites of endBlock. Since a new block is a sign of a
    // merge point and it would be a security bug to fail to widen the types.
    WASM_TRY_ADD_TO_CONTEXT(endBlock(entry, enclosedStack));
    m_currentStackBegin = parentBegin;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseArrayTypeDefinition(std::span<const uint8_t>& pc, ASCIILiteral operation, bool isNullable, TypeSignatureIndex& typeIndex, FieldType& elementType, Type& arrayRefType) -> PartialResult
{
    // Parse type index
    uint32_t rawTypeIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, rawTypeIndex), "can't get type index for "_s, operation);
    WASM_VALIDATOR_FAIL_IF(rawTypeIndex >= m_info.typeCount(), operation, " index "_s, rawTypeIndex, " is out of bounds"_s);

    typeIndex = TypeSignatureIndex(rawTypeIndex);

    // Get the corresponding RTT (post-canonicalization)
    const auto& expandedRTT = m_info.rtt(typeIndex);

    // Check that it's an array type
    WASM_VALIDATOR_FAIL_IF(expandedRTT.kind() != RTTKind::Array, operation, " index "_s, rawTypeIndex, " does not reference an array definition"_s);

    // Extract the field type
    elementType = expandedRTT.elementType();

    // Construct the reference type for references to this array, it's important that the
    // index is for the un-expanded original type definition.
    arrayRefType = Type { isNullable ? TypeKind::RefNull : TypeKind::Ref, m_info.rtt(typeIndex).asTypeIndex() };

    return { };
}

// Sets shouldContinue to true if parsing should continue after, false if parseBlockBody() should return.
template <typename Context>
ALWAYS_INLINE auto FunctionParser<Context>::parseNestedBlocksEagerly(std::span<const uint8_t>& pc, bool& shouldContinue) -> PartialResult
{
    shouldContinue = true;
    while (true) {
        int8_t kindByte;
        BlockSignature inlineSignature;

        // Only attempt to parse the most optimistic case of a single non-ref or void return signature.
        if (peekInt7(pc, kindByte) && isValidTypeKind(kindByte)) [[likely]] {
            TypeKind typeKind = static_cast<TypeKind>(kindByte);
            Type type = { typeKind, invalidTypeIndex };
            if (!(type.isVoid() || isValueType(type))) [[unlikely]]
                return { };
            inlineSignature = BlockSignature { type };
            pc = pc.subspan(1);
        } else
            return { };

        ASSERT(!inlineSignature.argumentCount());

        ControlType block;
        WASM_TRY_ADD_TO_CONTEXT(addBlock(WTF::move(inlineSignature), std::span<TypedExpression>(), block));
        switchToBlock(WTF::move(block), 0);

        if (pc.empty()) {
            shouldContinue = false;
            return { };
        }

        OpType nextOpcode = static_cast<OpType>(pc[0]);
        if (nextOpcode != OpType::Block) {
            shouldContinue = false;
            return { };
        }

        // A run of nested blocks is reported to the Context as the single outermost block instruction.
        pc = pc.subspan(1);
    }
}

template<typename Context>
ALWAYS_INLINE auto FunctionParser<Context>::parseImmLaneIdx(std::span<const uint8_t>& pc, uint8_t laneCount, uint8_t& result) -> PartialResult
{
    RELEASE_ASSERT(laneCount == 2 || laneCount == 4 || laneCount == 8 || laneCount == 16 || laneCount == 32);
    WASM_FUNCTION_PARSER_FAIL_IF(!parseUInt8(pc, result), "Could not parse the lane index immediate byte."_s);
    WASM_FUNCTION_PARSER_FAIL_IF(result >= laneCount, "Lane index immediate is too large, saw "_s, laneCount, ", expected an ImmLaneIdx"_s, laneCount);
    return { };
}

template<typename Context>
ALWAYS_INLINE auto FunctionParser<Context>::parseBlockSignature(std::span<const uint8_t>& pc, const ModuleInformation& info, BlockSignature& result) -> PartialResult
{
    int8_t kindByte;
    if (peekInt7(pc, kindByte) && isValidTypeKind(kindByte)) {
        TypeKind typeKind = static_cast<TypeKind>(kindByte);

        if ((isValidHeapTypeKind(kindByte) || typeKind == TypeKind::Ref || typeKind == TypeKind::RefNull))
            return parseReftypeSignature(pc, info, result);

        Type type = { typeKind, invalidTypeIndex };
        WASM_FUNCTION_PARSER_FAIL_IF(!(isValueType(type) || type.isVoid()), "result type of block: "_s, makeString(type.kind()), " is not a value type or Void"_s);

        result = BlockSignature { type };
        pc = pc.subspan(1);
        return { };
    }

    int64_t index;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarInt64(pc, index), "Block-like instruction doesn't return value type but can't decode type section index"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(index < 0, "Block-like instruction signature index is negative"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(static_cast<size_t>(index) >= info.typeCount(), "Block-like instruction signature index is out of bounds. Index: "_s, index, " type index space: "_s, info.typeCount());

    TypeSignatureIndex typeSignatureIndex(index);
    const auto& signatureRTT = info.rtt(typeSignatureIndex);
    WASM_FUNCTION_PARSER_FAIL_IF(signatureRTT.kind() != RTTKind::Function, "Block-like instruction signature index does not refer to a function type definition"_s);

    result = BlockSignature { signatureRTT };
    return { };
}

template<typename Context>
inline auto FunctionParser<Context>::parseReftypeSignature(std::span<const uint8_t>& pc, const ModuleInformation& info, BlockSignature& result) -> PartialResult
{
    Type resultType;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseValueType(pc, info, resultType), "result type of block is not a valid ref type"_s);
    result = BlockSignature { resultType };

    return { };
}

template <typename Context>
ALWAYS_INLINE void FunctionParser<Context>::switchToBlock(ControlType&& block, uint32_t argumentCount)
{
    ASSERT(m_currentStackBegin == parentEntryBegin());
    const uint32_t newBegin = m_expressionStack.size() - argumentCount;
    m_controlStack.constructAndAppend(FixedVector<TypedExpression> { }, newBegin, getLocalInitStackHeight(), WTF::move(block));
    m_currentStackBegin = newBegin;
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseSelectOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    TypedExpression condition;
    TypedExpression zero;
    TypedExpression nonZero;
    size_t stackSize = parser->m_expressionStack.size();
    WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, 1, condition, "select condition"_s);
    WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, 2, zero, "select zero"_s);
    WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, 3, nonZero, "select non-zero"_s);

    WASM_HANDLER_PARSER_FAIL_IF(isRefType(nonZero.type()) || isRefType(zero.type()), "can't use ref-types with unannotated select"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(!condition.type().isI32(), "select condition must be i32, got "_s, condition.type());
    WASM_HANDLER_VALIDATOR_FAIL_IF(nonZero.type() != zero.type(), "select result types must match, got "_s, nonZero.type(), " and "_s, zero.type());

    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, zero.type(), "WasmFunctionParser.h select"_s, [&](ExpressionType& result) {
        return parser->m_context.at(pc).addSelect(condition, nonZero, zero, result);
    }, condition, zero, nonZero));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseAnnotatedSelectBody(std::span<const uint8_t>& pc) -> PartialResult
{
    AnnotatedSelectImmediates immediates;
    WASM_FAIL_IF_HELPER_FAILS(parseAnnotatedSelectImmediates(pc, immediates));

    TypedExpression condition;
    TypedExpression zero;
    TypedExpression nonZero;

    WASM_TRY_POP_EXPRESSION_STACK_INTO(condition, "select condition"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(zero, "select zero"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(nonZero, "select non-zero"_s);

    WASM_VALIDATOR_FAIL_IF(!condition.type().isI32(), "select condition must be i32, got "_s, condition.type());
    WASM_VALIDATOR_FAIL_IF(!isSubtype(nonZero.type(), immediates.targetType), "select result types must match, got "_s, nonZero.type(), " and "_s, immediates.targetType);
    WASM_VALIDATOR_FAIL_IF(!isSubtype(zero.type(), immediates.targetType), "select result types must match, got "_s, zero.type(), " and "_s, immediates.targetType);

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(addSelect(condition, nonZero, zero, result));

    m_expressionStack.constructAndAppend(immediates.targetType, result);
    return { };
}

template<typename Context>
template<TypeKind kind, typename RawType>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseFloatConstSlow(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type type = Type::fromBareKind(kind);
    RawType constant;
    if constexpr (sizeof(RawType) == sizeof(uint32_t))
        WASM_HANDLER_PARSER_FAIL_IF(!parser->parseUInt32(pc, constant), "can't parse 32-bit floating-point constant"_s);
    else
        WASM_HANDLER_PARSER_FAIL_IF(!parser->parseUInt64(pc, constant), "can't parse 64-bit floating-point constant"_s);
    parser->m_expressionStack.constructAndAppend(type, parser->m_context.at(pc).addConstant(type, constant));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<TypeKind kind, typename RawType>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseFloatConstOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type type = Type::fromBareKind(kind);
    chargeExecutionCost(pendingCostOps);

    if (pc.size() < sizeof(RawType) || parser->needsSlowPush()) [[unlikely]]
        MUST_TAIL_CALL return parseFloatConstSlow<kind, RawType>(parser, pc, dispatchTable, pendingCostOps);

    RawType constant;
    memcpySpan(asMutableByteSpan(constant), pc.template first<sizeof(RawType)>());
    pc = pc.subspan(sizeof(RawType));
    parser->pushExpressionFast(type, [&] {
        return parser->m_context.at(pc).addConstant(type, constant);
    });
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<TypeKind kind, typename IntType>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseIntConstSlow(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type type = Type::fromBareKind(kind);
    IntType constant;
    if constexpr (sizeof(IntType) == sizeof(int32_t))
        WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarInt32(pc, constant), "can't parse 32-bit constant"_s);
    else
        WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarInt64(pc, constant), "can't parse 64-bit constant"_s);
    parser->m_expressionStack.constructAndAppend(type, parser->m_context.at(pc).addConstant(type, constant));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<TypeKind kind, typename IntType>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseIntConstOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr Type type = Type::fromBareKind(kind);
    chargeExecutionCost(pendingCostOps);

    if (pc.empty() || (pc[0] & 0x80) || parser->needsSlowPush()) [[unlikely]]
        MUST_TAIL_CALL return parseIntConstSlow<kind, IntType>(parser, pc, dispatchTable, pendingCostOps);

    IntType constant = static_cast<int8_t>(pc[0] << 1) >> 1;
    pc = pc.subspan(1);
    parser->pushExpressionFast(type, [&] {
        return parser->m_context.at(pc).addConstant(type, constant);
    });
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseTableGetBody(std::span<const uint8_t>& pc) -> PartialResult
{
    unsigned tableIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, tableIndex), "can't parse table index"_s);
    WASM_VALIDATOR_FAIL_IF(tableIndex >= m_info.tableCount(), "table index "_s, tableIndex, " is invalid, limit is "_s, m_info.tableCount());

    TypedExpression index;
    WASM_TRY_POP_EXPRESSION_STACK_INTO(index, "table.get"_s);
    Wasm::TypeKind tableAddressType = m_info.tables[tableIndex].addressType().asWasmTypeKind();
    WASM_VALIDATOR_FAIL_IF(tableAddressType != index.type().kind(), "table.get index to type "_s, index.type(), " expected "_s, tableAddressType);

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(addTableGet(tableIndex, index, result));
    Type resultType = m_info.tables[tableIndex].wasmType();
    m_expressionStack.constructAndAppend(resultType, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseTableSetBody(std::span<const uint8_t>& pc) -> PartialResult
{
    unsigned tableIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, tableIndex), "can't parse table index"_s);
    WASM_VALIDATOR_FAIL_IF(tableIndex >= m_info.tableCount(), "table index "_s, tableIndex, " is invalid, limit is "_s, m_info.tableCount());
    TypedExpression value, index;
    WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "table.set"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(index, "table.set"_s);
    Wasm::TypeKind tableAddressType = m_info.tables[tableIndex].addressType().asWasmTypeKind();
    WASM_VALIDATOR_FAIL_IF(tableAddressType != index.type().kind(), "table.set index to type "_s, index.type(), " expected "_s, tableAddressType);
    Type type = m_info.tables[tableIndex].wasmType();
    WASM_VALIDATOR_FAIL_IF(!isSubtype(value.type(), type), "table.set value to type "_s, value.type(), " expected "_s, type);
    RELEASE_ASSERT(m_info.tables[tableIndex].type() == TableElementType::Externref || m_info.tables[tableIndex].type() == TableElementType::Funcref);
    WASM_TRY_ADD_TO_CONTEXT(addTableSet(tableIndex, index, value));
    return { };
}

template<typename Context>
template<Ext1OpType op>
auto FunctionParser<Context>::parseExt1SubBody(std::span<const uint8_t>& pc) -> PartialResult
{
    if constexpr (op == Ext1OpType::TableInit) {
        TableInitImmediates immediates;
        WASM_FAIL_IF_HELPER_FAILS(parseTableInitImmediates(pc, immediates));

        WASM_VALIDATOR_FAIL_IF(!isSubtype(m_info.elements[immediates.elementIndex].elementType, m_info.tables[immediates.tableIndex].wasmType()), "table.init requires table's type \"", m_info.tables[immediates.tableIndex].wasmType(), "\" and element's type \"", m_info.elements[immediates.elementIndex].elementType, "\" are the same");

        TypedExpression dstOffset;
        TypedExpression srcOffset;
        TypedExpression length;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(length, "table.init"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(srcOffset, "table.init"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstOffset, "table.init"_s);

        Wasm::TypeKind tableAddressType = m_info.tables[immediates.tableIndex].addressType().asWasmTypeKind();
        WASM_VALIDATOR_FAIL_IF(dstOffset.type().kind() != tableAddressType, "table.init dst_offset to type "_s, dstOffset.type(), " expected "_s, tableAddressType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != srcOffset.type().kind(), "table.init src_offset to type "_s, srcOffset.type(), " expected "_s, TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != length.type().kind(), "table.init length to type "_s, length.type(), " expected "_s, TypeKind::I32);

        WASM_TRY_ADD_TO_CONTEXT(addTableInit(immediates.elementIndex, immediates.tableIndex, dstOffset, srcOffset, length));
    } else if constexpr (op == Ext1OpType::ElemDrop) {
        unsigned elementIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseElementIndex(pc, elementIndex));

        WASM_TRY_ADD_TO_CONTEXT(addElemDrop(elementIndex));
    } else if constexpr (op == Ext1OpType::TableSize) {
        unsigned tableIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseTableIndex(pc, tableIndex));

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addTableSize(tableIndex, result));

        Wasm::Type tableAddressType = m_info.table(tableIndex).addressType().asWasmType();
        m_expressionStack.constructAndAppend(tableAddressType, result);
    } else if constexpr (op == Ext1OpType::TableGrow) {
        unsigned tableIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseTableIndex(pc, tableIndex));

        TypedExpression fill;
        TypedExpression delta;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(delta, "table.grow"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(fill, "table.grow"_s);

        Type tableType = m_info.tables[tableIndex].wasmType();
        WASM_VALIDATOR_FAIL_IF(!isSubtype(fill.type(), tableType), "table.grow expects fill value of type "_s, tableType, " got "_s, fill.type());
        AddressType addressType = m_info.table(tableIndex).addressType();
        WASM_VALIDATOR_FAIL_IF(delta.type().kind() != addressType.asWasmTypeKind(), "table.grow expects an "_s, addressType.is64Bit() ? "i64"_s : "i32"_s, " delta value, got "_s, delta.type());

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addTableGrow(tableIndex, fill, delta, result));

        Wasm::Type tableAddressType = m_info.table(tableIndex).addressType().asWasmType();
        m_expressionStack.constructAndAppend(tableAddressType, result);
    } else if constexpr (op == Ext1OpType::TableFill) {
        unsigned tableIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseTableIndex(pc, tableIndex));

        TypedExpression offset, fill, count;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(count, "table.fill"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(fill, "table.fill"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(offset, "table.fill"_s);

        auto table = m_info.tables[tableIndex];
        auto tableType = table.wasmType();
        auto addressTypeKind = table.addressType().asWasmTypeKind();
        WASM_VALIDATOR_FAIL_IF(!isSubtype(fill.type(), tableType), "table.fill expects fill value of type "_s, tableType, " got "_s, fill.type());
        WASM_VALIDATOR_FAIL_IF(offset.type().kind() != addressTypeKind, "table.fill expects an "_s, addressTypeKind, " offset value, got "_s, offset.type());
        WASM_VALIDATOR_FAIL_IF(count.type().kind() != addressTypeKind, "table.fill expects an "_s, addressTypeKind, " count value, got "_s, count.type());

        WASM_TRY_ADD_TO_CONTEXT(addTableFill(tableIndex, offset, fill, count));
    } else if constexpr (op == Ext1OpType::TableCopy) {
        TableCopyImmediates immediates;
        WASM_FAIL_IF_HELPER_FAILS(parseTableCopyImmediates(pc, immediates));

        const auto srcType = m_info.table(immediates.srcTableIndex).wasmType();
        const auto dstType = m_info.table(immediates.dstTableIndex).wasmType();
        WASM_VALIDATOR_FAIL_IF(!isSubtype(srcType, dstType), "type mismatch at table.copy. got "_s, srcType, " and "_s, dstType);

        TypedExpression dstOffset;
        TypedExpression srcOffset;
        TypedExpression length;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(length, "table.copy"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(srcOffset, "table.copy"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstOffset, "table.copy"_s);

        auto dstTableAddressType = m_info.tables[immediates.dstTableIndex].addressType();
        auto srcTableAddressType = m_info.tables[immediates.srcTableIndex].addressType();
        WASM_VALIDATOR_FAIL_IF(dstOffset.type().kind() != dstTableAddressType.asWasmTypeKind(), "table.copy dst_offset to type "_s, dstOffset.type(), " expected "_s, dstTableAddressType.asWasmTypeKind());
        WASM_VALIDATOR_FAIL_IF(srcOffset.type().kind() != srcTableAddressType.asWasmTypeKind(), "table.copy src_offset to type "_s, srcOffset.type(), " expected "_s, srcTableAddressType.asWasmTypeKind());

        if (dstTableAddressType.is64Bit() && srcTableAddressType.is64Bit())
            WASM_VALIDATOR_FAIL_IF(length.type().kind() != TypeKind::I64, "table.copy length to type "_s, length.type(), " expected "_s, TypeKind::I64);
        else
            WASM_VALIDATOR_FAIL_IF(length.type().kind() != TypeKind::I32, "table.copy length to type "_s, length.type(), " expected "_s, TypeKind::I32);

        WASM_TRY_ADD_TO_CONTEXT(addTableCopy(immediates.dstTableIndex, immediates.srcTableIndex, dstOffset, srcOffset, length));
    } else if constexpr (op == Ext1OpType::MemoryFill) {
        WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "memory must be present");

        uint8_t memoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryFillImmediate(pc, memoryIndex));

        TypedExpression dstAddress;
        TypedExpression targetValue;
        TypedExpression count;

        WASM_TRY_POP_EXPRESSION_STACK_INTO(count, "memory.fill");
        WASM_TRY_POP_EXPRESSION_STACK_INTO(targetValue, "memory.fill");
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstAddress, "memory.fill");

        if (m_info.memory(memoryIndex).isMemory64()) {
            WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != dstAddress.type().kind(), "memory.fill dstAddress to type ", dstAddress.type(), " expected ", TypeKind::I64);
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != targetValue.type().kind(), "memory.fill targetValue to type ", targetValue.type(), " expected ", TypeKind::I32);
            WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != count.type().kind(), "memory.fill size to type ", count.type(), " expected ", TypeKind::I64);
        } else {
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != dstAddress.type().kind(), "memory.fill dstAddress to type ", dstAddress.type(), " expected ", TypeKind::I32);
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != targetValue.type().kind(), "memory.fill targetValue to type ", targetValue.type(), " expected ", TypeKind::I32);
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != count.type().kind(), "memory.fill size to type ", count.type(), " expected ", TypeKind::I32);
        }

        WASM_TRY_ADD_TO_CONTEXT(addMemoryFill(dstAddress, targetValue, count, memoryIndex));
    } else if constexpr (op == Ext1OpType::MemoryCopy) {
        uint8_t dstMemoryIndex, srcMemoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryCopyImmediates(pc, dstMemoryIndex, srcMemoryIndex));

        WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "memory must be present");

        TypedExpression dstAddress;
        TypedExpression srcAddress;
        TypedExpression count;

        WASM_TRY_POP_EXPRESSION_STACK_INTO(count, "memory.copy");
        WASM_TRY_POP_EXPRESSION_STACK_INTO(srcAddress, "memory.copy");
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstAddress, "memory.copy");

        if (m_info.memory(dstMemoryIndex).isMemory64())
            WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != dstAddress.type().kind(), "memory.copy dstAddress to type ", dstAddress.type(), " expected ", TypeKind::I64);
        else
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != dstAddress.type().kind(), "memory.copy dstAddress to type ", dstAddress.type(), " expected ", TypeKind::I32);

        if (m_info.memory(srcMemoryIndex).isMemory64())
            WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != srcAddress.type().kind(), "memory.copy targetValue to type ", srcAddress.type(), " expected ", TypeKind::I64);
        else
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != srcAddress.type().kind(), "memory.copy targetValue to type ", srcAddress.type(), " expected ", TypeKind::I32);

        if (m_info.memory(dstMemoryIndex).isMemory64() && m_info.memory(srcMemoryIndex).isMemory64())
            WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != count.type().kind(), "memory.copy size to type ", count.type(), " expected ", TypeKind::I64);
        else
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != count.type().kind(), "memory.copy size to type ", count.type(), " expected ", TypeKind::I32);

        WASM_TRY_ADD_TO_CONTEXT(addMemoryCopy(dstAddress, srcAddress, count, dstMemoryIndex, srcMemoryIndex));
    } else if constexpr (op == Ext1OpType::MemoryInit) {
        MemoryInitImmediates immediates;
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryInitImmediates(pc, immediates));

        WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "memory must be present");

        TypedExpression dstAddress;
        TypedExpression srcAddress;
        TypedExpression length;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(length, "memory.init");
        WASM_TRY_POP_EXPRESSION_STACK_INTO(srcAddress, "memory.init");
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstAddress, "memory.init");

        if (m_info.memory(immediates.memoryIndex).isMemory64())
            WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != dstAddress.type().kind(), "memory.init dst address to type ", dstAddress.type(), " expected ", TypeKind::I64);
        else
            WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != dstAddress.type().kind(), "memory.init dst address to type ", dstAddress.type(), " expected ", TypeKind::I32);

        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != srcAddress.type().kind(), "memory.init src address to type ", srcAddress.type(), " expected ", TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != length.type().kind(), "memory.init length to type ", length.type(), " expected ", TypeKind::I32);

        WASM_TRY_ADD_TO_CONTEXT(addMemoryInit(immediates.dataSegmentIndex, dstAddress, srcAddress, length, immediates.memoryIndex));
    } else if constexpr (op == Ext1OpType::DataDrop) {
        unsigned dataSegmentIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseDataSegmentIndex(pc, dataSegmentIndex));

        WASM_TRY_ADD_TO_CONTEXT(addDataDrop(dataSegmentIndex));
#define CREATE_CASE(name, id, b3op, inc, operandType, returnType) } else if constexpr (op == Ext1OpType::name) { return truncSaturated(pc, op, Types::returnType, Types::operandType);
    FOR_EACH_WASM_TRUNC_SATURATED_OP(CREATE_CASE)
#undef CREATE_CASE
    } else if constexpr (op == Ext1OpType::I64Add128 || op == Ext1OpType::I64Sub128) {
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmWideArithmetic(), "wasm wide arithmetic is not enabled"_s);

        TypedExpression rhsHi;
        TypedExpression rhsLo;
        TypedExpression lhsHi;
        TypedExpression lhsLo;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(rhsHi, "i64.add128/sub128"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(rhsLo, "i64.add128/sub128"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(lhsHi, "i64.add128/sub128"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(lhsLo, "i64.add128/sub128"_s);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != lhsLo.type().kind(), "i64.add128/sub128 lhs_lo to type "_s, lhsLo.type(), " expected "_s, TypeKind::I64);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != lhsHi.type().kind(), "i64.add128/sub128 lhs_hi to type "_s, lhsHi.type(), " expected "_s, TypeKind::I64);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != rhsLo.type().kind(), "i64.add128/sub128 rhs_lo to type "_s, rhsLo.type(), " expected "_s, TypeKind::I64);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != rhsHi.type().kind(), "i64.add128/sub128 rhs_hi to type "_s, rhsHi.type(), " expected "_s, TypeKind::I64);

        ExpressionType resultLo;
        ExpressionType resultHi;
        if constexpr (op == Ext1OpType::I64Add128)
            WASM_TRY_ADD_TO_CONTEXT(addI64Add128(lhsLo, lhsHi, rhsLo, rhsHi, resultLo, resultHi));
        else
            WASM_TRY_ADD_TO_CONTEXT(addI64Sub128(lhsLo, lhsHi, rhsLo, rhsHi, resultLo, resultHi));
        m_expressionStack.constructAndAppend(Types::I64, resultLo);
        m_expressionStack.constructAndAppend(Types::I64, resultHi);

    } else if constexpr (op == Ext1OpType::I64MulWideS || op == Ext1OpType::I64MulWideU) {
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmWideArithmetic(), "wasm wide arithmetic is not enabled"_s);

        TypedExpression rhs;
        TypedExpression lhs;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(rhs, "i64.mul_wide"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(lhs, "i64.mul_wide"_s);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != lhs.type().kind(), "i64.mul_wide lhs to type "_s, lhs.type(), " expected "_s, TypeKind::I64);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I64 != rhs.type().kind(), "i64.mul_wide rhs to type "_s, rhs.type(), " expected "_s, TypeKind::I64);

        ExpressionType resultLo;
        ExpressionType resultHi;
        if constexpr (op == Ext1OpType::I64MulWideS)
            WASM_TRY_ADD_TO_CONTEXT(addI64MulWideS(lhs, rhs, resultLo, resultHi));
        else
            WASM_TRY_ADD_TO_CONTEXT(addI64MulWideU(lhs, rhs, resultLo, resultHi));
        m_expressionStack.constructAndAppend(Types::I64, resultLo);
        m_expressionStack.constructAndAppend(Types::I64, resultHi);
    } else
        static_assert(!sizeof(Context), "unhandled 0xfc extended op");
    return { };
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseExt1Op(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    uint32_t extOp;
    WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarUInt32(pc, extOp), "can't parse 0xfc extended opcode"_s);

    parser->currentInstruction().extendedOpcode = extOp;
    parser->m_context.at(pc).willParseExtendedOpcode();

    if (extOp >= s_ext1DispatchTable.size()) [[unlikely]]
        MUST_TAIL_CALL return handleInvalidExtendedOp<OpType::Ext1>(parser, pc, dispatchTable, pendingCostOps);
    MUST_TAIL_CALL return s_ext1DispatchTable[extOp](parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<ExtGCOpType op>
auto FunctionParser<Context>::parseExtGCSubBody(std::span<const uint8_t>& pc) -> PartialResult
{
    if constexpr (op == ExtGCOpType::RefI31) {
        TypedExpression value;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "ref.i31");
        WASM_VALIDATOR_FAIL_IF(!value.type().isI32(), "ref.i31 value to type ", value.type(), " expected ", TypeKind::I32);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addRefI31(value, result));

        m_expressionStack.constructAndAppend(Type { TypeKind::Ref, typeIndexFromTypeKind(TypeKind::I31ref) }, result);
    } else if constexpr (op == ExtGCOpType::I31GetS) {
        TypedExpression ref;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(ref, "i31.get_s");
        WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), Type { TypeKind::RefNull, typeIndexFromTypeKind(TypeKind::I31ref) }), "i31.get_s ref to type ", ref.type(), " expected ", TypeKind::I31ref);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addI31GetS(ref, result));

        m_expressionStack.constructAndAppend(Types::I32, result);
    } else if constexpr (op == ExtGCOpType::I31GetU) {
        TypedExpression ref;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(ref, "i31.get_u");
        WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), Type { TypeKind::RefNull, typeIndexFromTypeKind(TypeKind::I31ref) }), "i31.get_u ref to type ", ref.type(), " expected ", TypeKind::I31ref);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addI31GetU(ref, result));

        m_expressionStack.constructAndAppend(Types::I32, result);
    } else if constexpr (op == ExtGCOpType::ArrayNew) {
        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.new"_s, false, typeIndex, fieldType, arrayRefType));
        Type unpackedElementType = fieldType.type.unpacked();

        TypedExpression value, size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.new");
        WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "array.new");
        WASM_VALIDATOR_FAIL_IF(!isSubtype(value.type(), unpackedElementType), "array.new value to type ", value.type(), " expected ", unpackedElementType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.new index to type ", size.type(), " expected ", TypeKind::I32);

        if (unpackedElementType.isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addArrayNew(typeIndex, size, value, result));

        m_expressionStack.constructAndAppend(arrayRefType, result);

    } else if constexpr (op == ExtGCOpType::ArrayNewDefault) {
        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.new_default"_s, false, typeIndex, fieldType, arrayRefType));
        WASM_VALIDATOR_FAIL_IF(!isDefaultableType(fieldType.type), "array.new_default index ", typeIndex, " does not reference an array definition with a defaultable type");

        TypedExpression size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.new_default");
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.new_default index to type ", size.type(), " expected ", TypeKind::I32);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addArrayNewDefault(typeIndex, size, result));

        m_expressionStack.constructAndAppend(arrayRefType, result);
    } else if constexpr (op == ExtGCOpType::ArrayNewFixed) {
        // Get the array type and element type
        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.new_fixed"_s, false, typeIndex, fieldType, arrayRefType));
        const Type elementType = fieldType.type.unpacked();

        // Get number of arguments
        uint32_t argc;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, argc), "can't get argument count for array.new_fixed"_s);

        WASM_VALIDATOR_FAIL_IF(argc > maxArrayNewFixedArgs, "array_new_fixed can take at most "_s, maxArrayNewFixedArgs, " operands. Got "_s, argc);

        // If more arguments are expected than the current stack size, that's an error
        WASM_VALIDATOR_FAIL_IF(argc > m_expressionStack.size() - m_currentStackBegin, "array_new_fixed: found ", m_expressionStack.size() - m_currentStackBegin, " operands on stack; expected ", argc, " operands");

        ArgumentList args;
        size_t firstArgumentIndex = m_expressionStack.size() - argc;
        WASM_FUNCTION_ALLOCATOR_FAIL_IF(!args.tryReserveInitialCapacity(argc), "can't allocate enough memory for array.new_fixed "_s, argc, " values"_s);

        // Start parsing arguments; the expected type for each one is the unpacked version of the array element type
        for (size_t i = 0; i < argc; ++i) {
            TypedExpression arg = m_expressionStack.at(m_expressionStack.size() - i - 1);
            WASM_VALIDATOR_FAIL_IF(!isSubtype(arg.type(), elementType), "argument type mismatch in array.new_fixed, got ", arg.type(), ", expected a subtype of ", elementType);
            m_context.withoutPosition().didPopValueFromStack(arg, "GC ArrayNew"_s);
        }
        args.append(m_expressionStack.span().subspan(firstArgumentIndex, argc));
        m_expressionStack.shrink(firstArgumentIndex);
        // We already checked that the expression stack was deep enough, so it's safe to assert this
        RELEASE_ASSERT(argc == args.size());

        if (elementType.isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addArrayNewFixed(typeIndex, args, result));
        m_expressionStack.constructAndAppend(arrayRefType, result);
    } else if constexpr (op == ExtGCOpType::ArrayNewData) {
        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.new_data"_s, false, typeIndex, fieldType, arrayRefType));

        const StorageType storageType = fieldType.type;
        WASM_VALIDATOR_FAIL_IF(storageType.is<Type>() && isRefType(storageType.as<Type>()), "array.new_data expected numeric, packed, or vector type; found ", storageType.as<Type>());

        uint32_t dataIndex;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, dataIndex), "can't get data segment index for array.new_data"_s);
        WASM_VALIDATOR_FAIL_IF(!(m_info.dataSegmentsCount()), "array.new_data in module with no data segments");
        WASM_VALIDATOR_FAIL_IF(dataIndex >= m_info.dataSegmentsCount(), "array.new_data segment index ",
            dataIndex, " is out of bounds (maximum data segment index is ", *m_info.numberOfDataSegments -1, ")");

        // Get the array size
        TypedExpression size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.new_data");
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.new_data: size has type ", size.type().kind(), " expected ", TypeKind::I32);

        // Get the offset into the data segment
        TypedExpression offset;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(offset, "array.new_data");
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != offset.type().kind(), "array.new_data: offset has type ", offset.type().kind(), " expected ", TypeKind::I32);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addArrayNewData(typeIndex, dataIndex, size, offset, result));
        m_expressionStack.constructAndAppend(arrayRefType, result);
    } else if constexpr (op == ExtGCOpType::ArrayNewElem) {
        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.new_elem"_s, false, typeIndex, fieldType, arrayRefType));

        // Get the element segment index
        uint32_t elemSegmentIndex;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, elemSegmentIndex), "can't get elements segment index for array.new_elem"_s);
        uint32_t numElementsSegments = m_info.elements.size();
        WASM_VALIDATOR_FAIL_IF(!(numElementsSegments), "array.new_elem in module with no elements segments");
        WASM_VALIDATOR_FAIL_IF(elemSegmentIndex >= numElementsSegments, "array.new_elem segment index ",
            elemSegmentIndex, " is out of bounds (maximum element segment index is ", numElementsSegments -1, ")");

        // Get the element type for this segment
        const Element& elementsSegment = m_info.elements[elemSegmentIndex];

        // Array element type must be a supertype of the element type for this element segment
        const StorageType storageType = fieldType.type;
        WASM_VALIDATOR_FAIL_IF(storageType.is<PackedType>(), "type mismatch in array.new_elem: expected `funcref` or `externref`");

        WASM_VALIDATOR_FAIL_IF(!isSubtype(elementsSegment.elementType, storageType.unpacked()), "type mismatch in array.new_elem: segment elements have type ", elementsSegment.elementType, " but array.new_elem operation expects elements of type ", storageType.unpacked());

        // Get the array size
        TypedExpression size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.new_elem");
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.new_elem: size has type ", size.type().kind(), " expected ", TypeKind::I32);

        // Get the offset into the data segment
        TypedExpression offset;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(offset, "array.new_elem");
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != offset.type().kind(), "array.new_elem: offset has type ", offset.type().kind(), " expected ", TypeKind::I32);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addArrayNewElem(typeIndex, elemSegmentIndex, size, offset, result));
        m_expressionStack.constructAndAppend(arrayRefType, result);
    } else if constexpr (op == ExtGCOpType::ArrayGet || op == ExtGCOpType::ArrayGetS || op == ExtGCOpType::ArrayGetU) {
        auto opName = op == ExtGCOpType::ArrayGet ? "array.get"_s : op == ExtGCOpType::ArrayGetS ? "array.get_s"_s : "array.get_u"_s;

        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, opName, true, typeIndex, fieldType, arrayRefType));
        StorageType elementType = fieldType.type;

        // array.get_s and array.get_u are only valid for packed arrays
        if constexpr (op == ExtGCOpType::ArrayGetS || op == ExtGCOpType::ArrayGetU)
            WASM_FUNCTION_PARSER_FAIL_IF(!elementType.is<PackedType>(), opName, " applied to wrong type of array -- expected: i8 or i16, found "_s, elementType.as<Type>().kind());

        // array.get is not valid for packed arrays
        if constexpr (op == ExtGCOpType::ArrayGet)
            WASM_FUNCTION_PARSER_FAIL_IF(elementType.is<PackedType>(), opName, " applied to packed array of "_s, elementType.as<PackedType>(), " -- use array.get_s or array.get_u"_s);

        // The type of the result will be unpacked if the array is packed.
        const Type resultType = elementType.unpacked();
        TypedExpression arrayref, index;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(index, "array.get"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(arrayref, "array.get"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(arrayref.type(), arrayRefType), opName, " arrayref to type ", arrayref.type(), " expected ", arrayRefType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != index.type().kind(), "array.get index to type ", index.type(), " expected ", TypeKind::I32);

        if (resultType.isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addArrayGet(op, typeIndex, arrayref, index, result));

        m_expressionStack.constructAndAppend(resultType, result);
    } else if constexpr (op == ExtGCOpType::ArraySet) {
        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.set"_s, true, typeIndex, fieldType, arrayRefType));

        // The type of the result will be unpacked if the array is packed.
        const Type unpackedElementType = fieldType.type.unpacked();

        WASM_VALIDATOR_FAIL_IF(fieldType.mutability != Mutability::Mutable, "array.set index ", typeIndex, " does not reference a mutable array definition");

        TypedExpression arrayref, index, value;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "array.set"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(index, "array.set"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(arrayref, "array.set"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(arrayref.type(), arrayRefType), "array.set arrayref to type ", arrayref.type(), " expected ", arrayRefType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != index.type().kind(), "array.set index to type ", index.type(), " expected ", TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(value.type(), unpackedElementType), "array.set value to type ", value.type(), " expected ", unpackedElementType);

        if (unpackedElementType.isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        WASM_TRY_ADD_TO_CONTEXT(addArraySet(typeIndex, arrayref, index, value));
    } else if constexpr (op == ExtGCOpType::ArrayLen) {
        TypedExpression arrayref;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(arrayref, "array.len"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(arrayref.type(), Type { TypeKind::RefNull, typeIndexFromTypeKind(TypeKind::Arrayref) }), "array.len value to type ", arrayref.type(), " expected arrayref");

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addArrayLen(arrayref, result));

        m_expressionStack.constructAndAppend(Types::I32, result);
    } else if constexpr (op == ExtGCOpType::ArrayFill) {
        TypeSignatureIndex typeIndex;
        FieldType fieldType;
        Type arrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.fill"_s, true, typeIndex, fieldType, arrayRefType));

        const Type unpackedElementType = fieldType.type.unpacked();
        WASM_VALIDATOR_FAIL_IF(fieldType.mutability != Mutability::Mutable, "array.fill index ", typeIndex, " does not reference a mutable array definition");

        TypedExpression arrayref, offset, value, size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.fill"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "array.fill"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(offset, "array.fill"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(arrayref, "array.fill"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(arrayref.type(), arrayRefType), "array.fill arrayref to type ", arrayref.type(), " expected ", arrayRefType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != offset.type().kind(), "array.fill offset to type ", offset.type(), " expected ", TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(value.type(), unpackedElementType), "array.fill value to type ", value.type(), " expected ", unpackedElementType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.fill size to type ", size.type(), " expected ", TypeKind::I32);

        if (unpackedElementType.isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        WASM_TRY_ADD_TO_CONTEXT(addArrayFill(typeIndex, arrayref, offset, value, size));
    } else if constexpr (op == ExtGCOpType::ArrayCopy) {
        TypeSignatureIndex dstTypeIndex;
        FieldType dstFieldType;
        Type dstArrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.copy"_s, true, dstTypeIndex, dstFieldType, dstArrayRefType));
        TypeSignatureIndex srcTypeIndex;
        FieldType srcFieldType;
        Type srcArrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.copy"_s, true, srcTypeIndex, srcFieldType, srcArrayRefType));

        WASM_VALIDATOR_FAIL_IF(dstFieldType.mutability != Mutability::Mutable, "array.copy index ", dstTypeIndex, " does not reference a mutable array definition");
        WASM_VALIDATOR_FAIL_IF(!isSubtype(srcFieldType.type, dstFieldType.type), "array.copy src index ", srcTypeIndex, " does not reference a subtype of dst index ", dstTypeIndex);

        TypedExpression dst, dstOffset, src, srcOffset, size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.copy"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(srcOffset, "array.copy"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(src, "array.copy"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstOffset, "array.copy"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dst, "array.copy"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(dst.type(), dstArrayRefType), "array.copy dst to type ", dst.type(), " expected ", dstArrayRefType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != dstOffset.type().kind(), "array.copy dstOffset to type ", dstOffset.type(), " expected ", TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(src.type(), srcArrayRefType), "array.copy src to type ", src.type(), " expected ", srcArrayRefType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != srcOffset.type().kind(), "array.copy srcOffset to type ", srcOffset.type(), " expected ", TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.copy size to type ", size.type(), " expected ", TypeKind::I32);

        WASM_TRY_ADD_TO_CONTEXT(addArrayCopy(dstTypeIndex, dst, dstOffset, srcTypeIndex, src, srcOffset, size));
    } else if constexpr (op == ExtGCOpType::ArrayInitElem) {
        TypeSignatureIndex dstTypeIndex;
        FieldType dstFieldType;
        Type dstArrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.init_elem"_s, true, dstTypeIndex, dstFieldType, dstArrayRefType));

        uint32_t elemSegmentIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseElementIndex(pc, elemSegmentIndex));

        const Element& elementsSegment = m_info.elements[elemSegmentIndex];
        Type segmentElementType = elementsSegment.elementType;

        const Type unpackedElementType = dstFieldType.type.unpacked();
        WASM_VALIDATOR_FAIL_IF(dstFieldType.mutability != Mutability::Mutable, "array.init_elem index ", dstTypeIndex, " does not reference a mutable array definition");

        WASM_VALIDATOR_FAIL_IF(!isSubtype(segmentElementType, unpackedElementType), "type mismatch in array.init_elem: segment elements have type ", segmentElementType, " but array.init_elem operation expects elements of type ", unpackedElementType);

        TypedExpression dst, dstOffset, srcOffset, size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.init_elem"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(srcOffset, "array.init_elem"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstOffset, "array.init_elem"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dst, "array.init_elem"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(dst.type(), dstArrayRefType), "array.init_elem dst to type ", dst.type(), " expected ", dstArrayRefType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != dstOffset.type().kind(), "array.init_elem dstOffset to type ", dstOffset.type(), " expected ", TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != srcOffset.type().kind(), "array.init_elem srcOffset to type ", srcOffset.type(), " expected ", TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.init_elem size to type ", size.type(), " expected ", TypeKind::I32);

        WASM_TRY_ADD_TO_CONTEXT(addArrayInitElem(dstTypeIndex, dst, dstOffset, elemSegmentIndex, srcOffset, size));
    } else if constexpr (op == ExtGCOpType::ArrayInitData) {
        TypeSignatureIndex dstTypeIndex;
        FieldType dstFieldType;
        Type dstArrayRefType;
        WASM_FAIL_IF_HELPER_FAILS(parseArrayTypeDefinition(pc, "array.init_data"_s, true, dstTypeIndex, dstFieldType, dstArrayRefType));

        uint32_t dataSegmentIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseDataSegmentIndex(pc, dataSegmentIndex));

        WASM_VALIDATOR_FAIL_IF(dstFieldType.mutability != Mutability::Mutable, "array.init_data index ", dstTypeIndex, " does not reference a mutable array definition");
        WASM_VALIDATOR_FAIL_IF(!dstFieldType.type.is<PackedType>() && isRefType(dstFieldType.type.unpacked()), "array.init_data index ", dstTypeIndex, " must refer to an array definition with numeric or vector type");

        TypedExpression dst, dstOffset, srcOffset, size;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(size, "array.init_data"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(srcOffset, "array.init_data"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dstOffset, "array.init_data"_s);
        WASM_TRY_POP_EXPRESSION_STACK_INTO(dst, "array.init_data"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(dst.type(), dstArrayRefType), "array.init_data dst to type "_s, dst.type(), " expected "_s, dstArrayRefType);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != dstOffset.type().kind(), "array.init_data dstOffset to type "_s, dstOffset.type(), " expected "_s, TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != srcOffset.type().kind(), "array.init_data srcOffset to type "_s, srcOffset.type(), " expected "_s, TypeKind::I32);
        WASM_VALIDATOR_FAIL_IF(TypeKind::I32 != size.type().kind(), "array.init_data size to type "_s, size.type(), " expected "_s, TypeKind::I32);

        WASM_TRY_ADD_TO_CONTEXT(addArrayInitData(dstTypeIndex, dst, dstOffset, dataSegmentIndex, srcOffset, size));
    } else if constexpr (op == ExtGCOpType::StructNew) {
        TypeSignatureIndex typeIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndex(pc, typeIndex, "struct.new"_s));

        const auto& structType = m_info.rtt(typeIndex);
        WASM_FUNCTION_PARSER_FAIL_IF(structType.fieldCount() > m_expressionStack.size() - m_currentStackBegin, "struct.new "_s, typeIndex, " requires "_s, structType.fieldCount(), " values, but the expression stack currently holds "_s, m_expressionStack.size() - m_currentStackBegin, " values"_s);

        size_t fieldCount = structType.fieldCount();
        ArgumentList args;
        size_t firstArgumentIndex = m_expressionStack.size() - fieldCount;
        WASM_FUNCTION_ALLOCATOR_FAIL_IF(!args.tryReserveInitialCapacity(fieldCount), "can't allocate enough memory for struct.new "_s, fieldCount, " values"_s);

        bool hasV128Args = false;
        for (size_t i = 0; i < fieldCount; ++i) {
            TypedExpression arg = m_expressionStack.at(m_expressionStack.size() - i - 1);
            const auto& fieldType = structType.field(StructFieldCount(fieldCount - i - 1)).type.unpacked();
            WASM_VALIDATOR_FAIL_IF(!isSubtype(arg.type(), fieldType), "argument type mismatch in struct.new, got "_s, arg.type(), ", expected "_s, fieldType);
            if (fieldType.isV128())
                hasV128Args = true;
            m_context.withoutPosition().didPopValueFromStack(arg, "StructNew*"_s);
        }
        args.append(m_expressionStack.span().subspan(firstArgumentIndex, fieldCount));
        m_expressionStack.shrink(firstArgumentIndex);
        RELEASE_ASSERT(fieldCount == args.size());

        if (hasV128Args)
            m_context.at(pc).notifyFunctionUsesSIMD();

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addStructNew(typeIndex, args, result));
        m_expressionStack.constructAndAppend(Type { TypeKind::Ref, structType.asTypeIndex() }, result);
    } else if constexpr (op == ExtGCOpType::StructNewDefault) {
        TypeSignatureIndex typeIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndex(pc, typeIndex, "struct.new_default"_s));

        const auto& structType = m_info.rtt(typeIndex);

        for (StructFieldCount i = 0; i < structType.fieldCount(); i++)
            WASM_FUNCTION_PARSER_FAIL_IF(!isDefaultableType(structType.field(i).type), "struct.new_default "_s, typeIndex, " requires all fields to be defaultable, but field "_s, i, " has type "_s, structType.field(i).type);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addStructNewDefault(typeIndex, result));
        m_expressionStack.constructAndAppend(Type { TypeKind::Ref, structType.asTypeIndex() }, result);
    } else if constexpr (op == ExtGCOpType::StructGet || op == ExtGCOpType::StructGetS || op == ExtGCOpType::StructGetU) {
        auto opName = op == ExtGCOpType::StructGet ? "struct.get"_s : op == ExtGCOpType::StructGetS ? "struct.get_s"_s : "struct.get_u"_s;

        StructFieldManipulation structGetInput;
        WASM_FAIL_IF_HELPER_FAILS(parseStructFieldManipulation(pc, structGetInput, opName));

        if constexpr (op == ExtGCOpType::StructGetS || op == ExtGCOpType::StructGetU)
            WASM_FUNCTION_PARSER_FAIL_IF(!structGetInput.field.type.template is<PackedType>(), opName, " applied to wrong type of struct -- expected: i8 or i16, found "_s, structGetInput.field.type.template as<Type>().kind());

        if constexpr (op == ExtGCOpType::StructGet)
            WASM_FUNCTION_PARSER_FAIL_IF(structGetInput.field.type.template is<PackedType>(), opName, " applied to packed array of "_s, structGetInput.field.type.template as<PackedType>(), " -- use struct.get_s or struct.get_u"_s);

        if (structGetInput.field.type.unpacked().isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        ExpressionType result;
        const RTT& rtt = m_info.rtt(structGetInput.indices.structTypeIndex);
        WASM_TRY_ADD_TO_CONTEXT(addStructGet(op, structGetInput.structReference, rtt, structGetInput.indices.fieldIndex, result));

        m_expressionStack.constructAndAppend(structGetInput.field.type.unpacked(), result);
    } else if constexpr (op == ExtGCOpType::StructSet) {
        TypedExpression value;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "struct.set value"_s);

        StructFieldManipulation structSetInput;
        WASM_FAIL_IF_HELPER_FAILS(parseStructFieldManipulation(pc, structSetInput, "struct.set"_s));

        const auto& field = structSetInput.field;
        WASM_FUNCTION_PARSER_FAIL_IF(field.mutability != Mutability::Mutable, "the field "_s, structSetInput.indices.fieldIndex, " can't be set because it is immutable"_s);
        WASM_FUNCTION_PARSER_FAIL_IF(!isSubtype(value.type(), field.type.unpacked()), "type mismatch in struct.set"_s);

        if (field.type.unpacked().isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();

        const RTT& rtt = m_info.rtt(structSetInput.indices.structTypeIndex);
        WASM_TRY_ADD_TO_CONTEXT(addStructSet(structSetInput.structReference, rtt, structSetInput.indices.fieldIndex, value));
    } else if constexpr (op == ExtGCOpType::RefTest || op == ExtGCOpType::RefTestNull || op == ExtGCOpType::RefCast || op == ExtGCOpType::RefCastNull) {
        auto opName = op == ExtGCOpType::RefCast || op == ExtGCOpType::RefCastNull ? "ref.cast"_s : "ref.test"_s;
        int32_t heapType;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, heapType), "can't get heap type for "_s, opName);

        TypedExpression ref;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(ref, opName);
        WASM_VALIDATOR_FAIL_IF(!isRefType(ref.type()), opName, " to type "_s, ref.type(), " expected a reference type"_s);

        TypeIndex resultTypeIndex;
        if (!isTypeIndexHeapType(heapType)) {
            resultTypeIndex = typeIndexFromTypeKind(static_cast<TypeKind>(heapType));
            switch (static_cast<TypeKind>(heapType)) {
            case TypeKind::Funcref:
            case TypeKind::Nofuncref:
                WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), funcrefType()), opName, " to type "_s, ref.type(), " expected a funcref"_s);
                break;
            case TypeKind::Externref:
            case TypeKind::Noexternref:
                WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), externrefType()), opName, " to type "_s, ref.type(), " expected an externref"_s);
                break;
            case TypeKind::Exnref:
            case TypeKind::Noexnref:
                WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), exnrefType()), opName, " to type "_s, ref.type(), " expected an exnref"_s);
                break;
            case TypeKind::Eqref:
            case TypeKind::Anyref:
            case TypeKind::Noneref:
            case TypeKind::I31ref:
            case TypeKind::Arrayref:
            case TypeKind::Structref:
                WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), anyrefType()), "ref.cast to type "_s, ref.type(), " expected a subtype of anyref"_s);
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        } else {
            auto heapTypeSignatureIndex = ModuleInformation::typeSignatureIndexFromHeapType(heapType);
            const auto& expandedRTT = m_info.rtt(heapTypeSignatureIndex);
            if (expandedRTT.kind() == RTTKind::Function)
                WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), funcrefType()), opName, " to type "_s, ref.type(), " expected a funcref"_s);
            else
                WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), anyrefType()), opName, " to type "_s, ref.type(), " expected a subtype of anyref"_s);
            resultTypeIndex = expandedRTT.asTypeIndex();
        }

        ExpressionType result;
        bool allowNull = op == ExtGCOpType::RefCastNull || op == ExtGCOpType::RefTestNull;
        if constexpr (op == ExtGCOpType::RefCast || op == ExtGCOpType::RefCastNull) {
            WASM_TRY_ADD_TO_CONTEXT(addRefCast(ref, allowNull, heapType, result));
            m_expressionStack.constructAndAppend(Type { allowNull ? TypeKind::RefNull : TypeKind::Ref, resultTypeIndex }, result);
        } else {
            WASM_TRY_ADD_TO_CONTEXT(addRefTest(ref, allowNull, heapType, false, result));
            m_expressionStack.constructAndAppend(Types::I32, result);
        }
    } else if constexpr (op == ExtGCOpType::BrOnCast || op == ExtGCOpType::BrOnCastFail) {
        auto opName = op == ExtGCOpType::BrOnCast ? "br_on_cast"_s : "br_on_cast_fail"_s;
        uint8_t flags;
        WASM_VALIDATOR_FAIL_IF(!parseUInt8(pc, flags), "can't get flags byte for "_s, opName);
        WASM_VALIDATOR_FAIL_IF(flags & 0xFC, "reserved bits set in flags byte for "_s, opName);
        bool hasNull1 = flags & 0x1;
        bool hasNull2 = flags & 0x2;

        uint32_t target;
        WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target));

        int32_t heapType1, heapType2;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, heapType1), "can't get first heap type for "_s, opName);
        WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, heapType2), "can't get second heap type for "_s, opName);

        TypeIndex typeIndex1, typeIndex2;
        if (isTypeIndexHeapType(heapType1))
            typeIndex1 = m_info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(heapType1)).asTypeIndex();
        else
            typeIndex1 = typeIndexFromTypeKind(static_cast<TypeKind>(heapType1));

        if (isTypeIndexHeapType(heapType2))
            typeIndex2 = m_info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(heapType2)).asTypeIndex();
        else
            typeIndex2 = typeIndexFromTypeKind(static_cast<TypeKind>(heapType2));

        // Manually pop the stack in order to avoid decreasing the stack size, as we will immediately put it back.
        TypedExpression ref;
        WASM_FUNCTION_PARSER_FAIL_IF(m_expressionStack.size() == m_currentStackBegin, "can't pop empty stack in "_s, opName);
        ref = m_expressionStack.takeLast();

        WASM_VALIDATOR_FAIL_IF(!isSubtype(ref.type(), Type { hasNull1 ? TypeKind::RefNull : TypeKind::Ref, typeIndex1 }), opName, " to type "_s, ref.type(), " expected a reference type with source heaptype"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(Type { hasNull2 ? TypeKind::RefNull : TypeKind::Ref, typeIndex2 }, Type { hasNull1 ? TypeKind::RefNull : TypeKind::Ref, typeIndex1 }), "target heaptype was not a subtype of source heaptype for "_s, opName);

        Type branchTargetType;
        Type nonTakenType;
        // Depending on the op, the ref gets typed with targetType or srcType \ targetType in the branches.
        if (op == ExtGCOpType::BrOnCast) {
            branchTargetType = Type { hasNull2 ? TypeKind::RefNull : TypeKind::Ref, typeIndex2 };
            nonTakenType = Type { hasNull1 && !hasNull2 ? TypeKind::RefNull : TypeKind::Ref, typeIndex1 };
        } else {
            branchTargetType = Type { hasNull1 && !hasNull2 ? TypeKind::RefNull : TypeKind::Ref, typeIndex1 };
            nonTakenType = Type { hasNull2 ? TypeKind::RefNull : TypeKind::Ref, typeIndex2 };
        }

        // Put the ref back on the stack to check the branch type.
        m_expressionStack.constructAndAppend(branchTargetType, ref.value());
        ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;
        WASM_FAIL_IF_HELPER_FAILS(checkBranchTarget(data, Conditional));

        m_expressionStack.takeLast();
        m_expressionStack.constructAndAppend(nonTakenType, ref.value());

        executionCostBranch(m_controlStack.size() - 1 - target, 0.5);
        WASM_TRY_ADD_TO_CONTEXT(addBranchCast(data, ref, expressionStack(), hasNull2, heapType2, op == ExtGCOpType::BrOnCastFail));

    } else if constexpr (op == ExtGCOpType::AnyConvertExtern) {
        TypedExpression reference;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(reference, "any.convert_extern"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(reference.type(), externrefType()), "any.convert_extern reference to type "_s, reference.type(), " expected "_s, externrefType());

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addAnyConvertExtern(reference, result));
        m_expressionStack.constructAndAppend(anyrefType(reference.type().isNullable()), result);
    } else if constexpr (op == ExtGCOpType::ExternConvertAny) {
        TypedExpression reference;
        WASM_TRY_POP_EXPRESSION_STACK_INTO(reference, "extern.convert_any"_s);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(reference.type(), anyrefType()), "extern.convert_any reference to type "_s, reference.type(), " expected "_s, TypeKind::Anyref);

        ExpressionType result;
        WASM_TRY_ADD_TO_CONTEXT(addExternConvertAny(reference, result));
        m_expressionStack.constructAndAppend(externrefType(reference.type().isNullable()), result);
    } else
        static_assert(!sizeof(Context), "unhandled extended GC op");
    return { };
}

template<typename Context>
template<OpType prefix>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::handleInvalidExtendedOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable&, uint32_t) -> HandlerResult
{
    uint32_t extOp = parser->currentInstruction().extendedOpcode;
    if constexpr (prefix == OpType::Ext1)
        return parser->failWithParserError(pc, "invalid 0xfc extended op "_s, extOp);
    else if constexpr (prefix == OpType::ExtGC)
        return parser->failWithParserError(pc, "invalid extended GC op "_s, extOp);
    else if constexpr (prefix == OpType::ExtAtomic)
        return parser->failWithParserError(pc, "invalid extended atomic op "_s, extOp);
    else if constexpr (prefix == OpType::ExtSIMD)
        return parser->failWithParserError(pc, "invalid extended simd op "_s, extOp);
    else
        static_assert(!sizeof(Context), "not an extended opcode prefix");
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseExtGCOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    uint32_t extOp;
    WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarUInt32(pc, extOp), "can't parse extended GC opcode"_s);

    parser->currentInstruction().extendedOpcode = extOp;
    parser->m_context.at(pc).willParseExtendedOpcode();

    if (extOp >= s_extGCDispatchTable.size()) [[unlikely]]
        MUST_TAIL_CALL return handleInvalidExtendedOp<OpType::ExtGC>(parser, pc, dispatchTable, pendingCostOps);
    MUST_TAIL_CALL return s_extGCDispatchTable[extOp](parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
template<ExtAtomicOpType op>
auto FunctionParser<Context>::parseExtAtomicSubBody(std::span<const uint8_t>& pc) -> PartialResult
{
#define CREATE_CASE(name, id, b3op, inc, memoryType) if constexpr (op == ExtAtomicOpType::name) return atomicLoad(pc, op, Types::memoryType); else
    FOR_EACH_WASM_EXT_ATOMIC_LOAD_OP(CREATE_CASE)
#undef CREATE_CASE
#define CREATE_CASE(name, id, b3op, inc, memoryType) if constexpr (op == ExtAtomicOpType::name) return atomicStore(pc, op, Types::memoryType); else
    FOR_EACH_WASM_EXT_ATOMIC_STORE_OP(CREATE_CASE)
#undef CREATE_CASE
#define CREATE_CASE(name, id, b3op, inc, memoryType) if constexpr (op == ExtAtomicOpType::name) return atomicBinaryRMW(pc, op, Types::memoryType); else
    FOR_EACH_WASM_EXT_ATOMIC_BINARY_RMW_OP(CREATE_CASE)
#undef CREATE_CASE
    if constexpr (op == ExtAtomicOpType::MemoryAtomicWait64)
        return atomicWait(pc, op, Types::I64);
    else if constexpr (op == ExtAtomicOpType::MemoryAtomicWait32)
        return atomicWait(pc, op, Types::I32);
    else if constexpr (op == ExtAtomicOpType::MemoryAtomicNotify)
        return atomicNotify(pc, op);
    else if constexpr (op == ExtAtomicOpType::AtomicFence)
        return atomicFence(pc, op);
    else if constexpr (op == ExtAtomicOpType::I32AtomicRmw8CmpxchgU || op == ExtAtomicOpType::I32AtomicRmw16CmpxchgU || op == ExtAtomicOpType::I32AtomicRmwCmpxchg)
        return atomicCompareExchange(pc, op, Types::I32);
    else if constexpr (op == ExtAtomicOpType::I64AtomicRmw8CmpxchgU || op == ExtAtomicOpType::I64AtomicRmw16CmpxchgU || op == ExtAtomicOpType::I64AtomicRmw32CmpxchgU || op == ExtAtomicOpType::I64AtomicRmwCmpxchg)
        return atomicCompareExchange(pc, op, Types::I64);
    else
        static_assert(!sizeof(Context), "unhandled extended atomic op");
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseExtAtomicOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    uint32_t extOp;
    WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarUInt32(pc, extOp), "can't parse atomic extended opcode"_s);

    parser->currentInstruction().extendedOpcode = extOp;
    parser->m_context.at(pc).willParseExtendedOpcode();
#if ENABLE(WEBASSEMBLY_OMGJIT)
    if (Options::dumpWasmOpcodeStatistics()) [[unlikely]]
        WasmOpcodeCounter::singleton().increment(static_cast<ExtAtomicOpType>(extOp));
#endif

    if (extOp >= s_extAtomicDispatchTable.size()) [[unlikely]]
        MUST_TAIL_CALL return handleInvalidExtendedOp<OpType::ExtAtomic>(parser, pc, dispatchTable, pendingCostOps);
    MUST_TAIL_CALL return s_extAtomicDispatchTable[extOp](parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseRefNullBody(std::span<const uint8_t>& pc) -> PartialResult
{
    Type typeOfNull;
    int32_t heapType;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, heapType), "ref.null heaptype must be funcref, externref or type_idx"_s);
    if (isTypeIndexHeapType(heapType)) {
        TypeIndex typeIndex = m_info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(heapType)).asTypeIndex();
        typeOfNull = Type { TypeKind::RefNull, typeIndex };
    } else
        typeOfNull = Type { TypeKind::RefNull, typeIndexFromTypeKind(static_cast<TypeKind>(heapType)) };
    m_expressionStack.constructAndAppend(typeOfNull, m_context.at(pc).addConstant(typeOfNull, JSValue::encode(jsNull())));
    return { };
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseRefIsNullOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    TypedExpression value;
    size_t stackSize = parser->m_expressionStack.size();
    WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, 1, value, "ref.is_null"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(!isRefType(value.type()), "ref.is_null to type "_s, value.type(), " expected a reference type"_s);

    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, Types::I32, "WasmFunctionParser.h ref.is_null"_s, [&](ExpressionType& result) {
        return parser->m_context.at(pc).addRefIsNull(value, result);
    }, value));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseRefFuncBody(std::span<const uint8_t>& pc) -> PartialResult
{
    FunctionSpaceIndex index;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseFunctionIndex(pc, index), "can't get index for ref.func"_s);
    // Function references don't need to be declared in constant expression contexts.
    if constexpr (!std::is_same<Context, ConstExprGenerator>())
        WASM_VALIDATOR_FAIL_IF(!m_info.isDeclaredFunction(index), "ref.func index "_s, index, " isn't declared"_s);

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(addRefFunc(index, result));

    TypeIndex typeIndex = m_info.rtt(index).asTypeIndex();
    m_expressionStack.constructAndAppend(Type { TypeKind::Ref, typeIndex }, result);
    return { };
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseRefAsNonNullOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    TypedExpression ref;
    size_t stackSize = parser->m_expressionStack.size();
    WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, 1, ref, "ref.as_non_null"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(!isRefType(ref.type()), "ref.as_non_null ref to type ", ref.type(), " expected a reference type");

    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, Type { TypeKind::Ref, ref.type().index() }, "WasmFunctionParser.h ref.as_non_null"_s, [&](ExpressionType& result) {
        return parser->m_context.at(pc).addRefAsNonNull(ref, result);
    }, ref));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseBrOnNullBody(std::span<const uint8_t>& pc) -> PartialResult
{
    uint32_t target;
    WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target));

    TypedExpression ref;
    WASM_TRY_POP_EXPRESSION_STACK_INTO(ref, "br_on_null"_s);
    WASM_VALIDATOR_FAIL_IF(!isRefType(ref.type()), "br_on_null ref to type "_s, ref.type(), " expected a reference type"_s);

    ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;

    WASM_FAIL_IF_HELPER_FAILS(checkBranchTarget(data, Conditional));

    ExpressionType result;
    executionCostBranch(m_controlStack.size() - 1 - target, 0.5);
    WASM_TRY_ADD_TO_CONTEXT(addBranchNull(data, ref, expressionStack(), false, result));
    m_expressionStack.constructAndAppend(Type { TypeKind::Ref, ref.type().index() }, result);

    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseBrOnNonNullBody(std::span<const uint8_t>& pc) -> PartialResult
{
    uint32_t target;
    WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target));

    TypedExpression ref;
    // Pop the stack manually to avoid changing the stack size, because the branch needs the value with a different type.
    WASM_FUNCTION_PARSER_FAIL_IF(m_expressionStack.size() == m_currentStackBegin, "can't pop empty stack in br_on_non_null"_s);
    ref = m_expressionStack.takeLast();
    m_expressionStack.constructAndAppend(Type { TypeKind::Ref, ref.type().index() }, ref.value());
    WASM_VALIDATOR_FAIL_IF(!isRefType(ref.type()), "br_on_non_null ref to type "_s, ref.type(), " expected a reference type"_s);

    ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;
    WASM_FAIL_IF_HELPER_FAILS(checkBranchTarget(data, Conditional));

    ExpressionType unused;
    executionCostBranch(m_controlStack.size() - 1 - target, 0.5);
    WASM_TRY_ADD_TO_CONTEXT(addBranchNull(data, ref, expressionStack(), true, unused));

    // On a non-taken branch, the value is null so it's not needed on the stack.
    // We add a drop to ensure the context knows we are discarding this ref value,
    // not popping it before use in some operation.
    WASM_TRY_POP_EXPRESSION_STACK_INTO(ref, "br_on_non_null"_s);
    WASM_TRY_ADD_TO_CONTEXT(addDrop(ref));

    return { };
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseRefEqOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    TypedExpression ref0;
    TypedExpression ref1;
    size_t stackSize = parser->m_expressionStack.size();
    WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, 1, ref0, "ref.eq"_s);
    WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO(stackSize, 2, ref1, "ref.eq"_s);

    WASM_HANDLER_VALIDATOR_FAIL_IF(!isSubtype(ref0.type(), eqrefType()), "ref.eq ref0 to type "_s, ref0.type().kind(), " expected "_s, TypeKind::Eqref);
    WASM_HANDLER_VALIDATOR_FAIL_IF(!isSubtype(ref1.type(), eqrefType()), "ref.eq ref1 to type "_s, ref1.type().kind(), " expected "_s, TypeKind::Eqref);

    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, Types::I32, "WasmFunctionParser.h ref.eq"_s, [&](ExpressionType& result) {
        return parser->m_context.at(pc).addRefEq(ref0, ref1, result);
    }, ref0, ref1));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseGetLocalSlow(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    uint32_t index;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseIndexForLocal(pc, index));

    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->checkLocalInitialized(index));
    Type localType = parser->m_locals[index];

    ExpressionType result;
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(getLocal(index, result));
    parser->m_expressionStack.constructAndAppend(localType, result);
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseGetLocalOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    if (pc.empty() || (pc[0] & 0x80) || pc[0] >= parser->m_locals.size() || parser->needsSlowPush()) [[unlikely]]
        MUST_TAIL_CALL return parseGetLocalSlow(parser, pc, dispatchTable, pendingCostOps);

    uint8_t firstByte = pc[0];
    Type localType = parser->m_locals[firstByte];
    if (!isDefaultableType(localType)) [[unlikely]]
        MUST_TAIL_CALL return parseGetLocalSlow(parser, pc, dispatchTable, pendingCostOps);

    pc = pc.subspan(1);
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->pushExpressionFastResult(localType, [&](ExpressionType& result) {
        return parser->m_context.at(pc).getLocal(firstByte, result);
    }));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseSetLocalSlow(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    uint32_t index;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseIndexForLocal(pc, index));

    Type localType = parser->m_locals[index];
    if (!isDefaultableType(localType)) [[unlikely]]
        parser->pushLocalInitialized(index);

    TypedExpression value;
    WASM_HANDLER_TRY_POP_EXPRESSION_STACK_INTO(value, "set_local"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(!isSubtype(value.type(), localType), "set_local to type "_s, value.type(), " expected "_s, localType);

    WASM_HANDLER_TRY_ADD_TO_CONTEXT(setLocal(index, value));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseSetLocalOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    size_t stackSize = parser->m_expressionStack.size();
    if (pc.empty() || (pc[0] & 0x80) || pc[0] >= parser->m_locals.size() || stackSize == parser->m_currentStackBegin) [[unlikely]]
        MUST_TAIL_CALL return parseSetLocalSlow(parser, pc, dispatchTable, pendingCostOps);

    uint8_t firstByte = pc[0];
    Type localType = parser->m_locals[firstByte];
    TypedExpression value = parser->peekExpression(stackSize, 1);
    if (!isDefaultableType(localType) || value.type() != localType) [[unlikely]]
        MUST_TAIL_CALL return parseSetLocalSlow(parser, pc, dispatchTable, pendingCostOps);

    pc = pc.subspan(1);
    parser->commitPop(stackSize, "WasmFunctionParser.h set_local"_s, value);
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(setLocal(firstByte, value));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseTeeLocalSlow(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    uint32_t index;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseIndexForLocal(pc, index));

    Type localType = parser->m_locals[index];
    if (!isDefaultableType(localType)) [[unlikely]]
        parser->pushLocalInitialized(index);

    WASM_HANDLER_PARSER_FAIL_IF(parser->m_expressionStack.size() == parser->m_currentStackBegin, "can't tee_local on empty expression stack"_s);
    TypedExpression value = parser->m_expressionStack.takeLast();
    parser->m_context.withoutPosition().didPopValueFromStack(value, "WasmFunctionParser.h tee_local"_s);
    WASM_HANDLER_VALIDATOR_FAIL_IF(!isSubtype(value.type(), localType), "set_local to type "_s, value.type(), " expected "_s, localType);

    ExpressionType result;
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(teeLocal(index, value, result));
    parser->m_expressionStack.constructAndAppend(localType, result);
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseTeeLocalOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    size_t stackSize = parser->m_expressionStack.size();
    if (pc.empty() || (pc[0] & 0x80) || pc[0] >= parser->m_locals.size() || stackSize == parser->m_currentStackBegin) [[unlikely]]
        MUST_TAIL_CALL return parseTeeLocalSlow(parser, pc, dispatchTable, pendingCostOps);

    uint8_t firstByte = pc[0];
    Type localType = parser->m_locals[firstByte];
    TypedExpression value = parser->peekExpression(stackSize, 1);
    if (!isDefaultableType(localType) || value.type() != localType) [[unlikely]]
        MUST_TAIL_CALL return parseTeeLocalSlow(parser, pc, dispatchTable, pendingCostOps);

    pc = pc.subspan(1);
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->commitPopAndPush(stackSize, localType, "WasmFunctionParser.h tee_local"_s, [&](ExpressionType& result) {
        return parser->m_context.at(pc).teeLocal(firstByte, value, result);
    }, value));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseGetGlobalBody(std::span<const uint8_t>& pc) -> PartialResult
{
    uint32_t index;
    WASM_FAIL_IF_HELPER_FAILS(parseIndexForGlobal(pc, index));
    Type resultType = m_info.globals[index].type;
    ASSERT(isValueType(resultType));

    if (resultType.isV128())
        m_context.at(pc).notifyFunctionUsesSIMD();

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(getGlobal(index, result));
    m_expressionStack.constructAndAppend(resultType, result);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseSetGlobalBody(std::span<const uint8_t>& pc) -> PartialResult
{
    uint32_t index;
    WASM_FAIL_IF_HELPER_FAILS(parseIndexForGlobal(pc, index));
    WASM_VALIDATOR_FAIL_IF(index >= m_info.globals.size(), "set_global "_s, index, " of unknown global, limit is "_s, m_info.globals.size());
    WASM_VALIDATOR_FAIL_IF(m_info.globals[index].mutability == Mutability::Immutable, "set_global "_s, index, " is immutable"_s);

    TypedExpression value;
    WASM_TRY_POP_EXPRESSION_STACK_INTO(value, "set_global value"_s);

    Type globalType = m_info.globals[index].type;
    ASSERT(isValueType(globalType));

    WASM_VALIDATOR_FAIL_IF(!isSubtype(value.type(), globalType), "set_global "_s, index, " with type "_s, globalType.kind(), " with a variable of type "_s, value.type().kind());

    if (globalType.isV128())
        m_context.at(pc).notifyFunctionUsesSIMD();

    WASM_TRY_ADD_TO_CONTEXT(setGlobal(index, value));
    return { };
}

template<typename Context>
template<bool isTailCall>
auto FunctionParser<Context>::parseCallBody(std::span<const uint8_t>& pc) -> PartialResult
{
    if constexpr (isTailCall)
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmTailCalls(), "wasm tail calls are not enabled"_s);

    FunctionSpaceIndex functionIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseFunctionIndex(pc, functionIndex));

    const auto& calleeSignature = m_info.rtt(m_info.typeSignatureIndexFromFunctionIndexSpace(functionIndex));
    WASM_FUNCTION_PARSER_FAIL_IF(calleeSignature.argumentCount() > m_expressionStack.size() - m_currentStackBegin, "call function index "_s, functionIndex, " has "_s, calleeSignature.argumentCount(), " arguments, but the expression stack currently holds "_s, m_expressionStack.size() - m_currentStackBegin, " values"_s);

    size_t argCount = calleeSignature.argumentCount();
    size_t firstArgumentIndex = m_expressionStack.size() - argCount;
    ArgumentList args;
    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!args.tryReserveInitialCapacity(argCount), "can't allocate enough memory for call's "_s, argCount, " arguments"_s);
    for (size_t i = 0; i < argCount; ++i) {
        size_t stackIndex = m_expressionStack.size() - i - 1;
        TypedExpression arg = m_expressionStack.at(stackIndex);
        WASM_VALIDATOR_FAIL_IF(!isSubtype(arg.type(), calleeSignature.argumentType(argCount - i - 1)), "argument type mismatch in call, got "_s, arg.type(), ", expected "_s, calleeSignature.argumentType(argCount - i - 1));
        m_context.withoutPosition().didPopValueFromStack(arg, "Call"_s);
    }
    args.append(m_expressionStack.span().subspan(firstArgumentIndex, argCount));
    m_expressionStack.shrink(firstArgumentIndex);

    RELEASE_ASSERT(argCount == args.size());

    ResultList results;

    if constexpr (isTailCall) {
        WASM_FUNCTION_PARSER_FAIL_IF(calleeSignature.returnCount() != m_signature.returnCount(), "tail call function index "_s, functionIndex, " with return count "_s, calleeSignature.returnCount(), ", but the caller's signature has "_s, m_signature.returnCount(), " return values"_s);

        for (unsigned i = 0; i < calleeSignature.returnCount(); ++i)
            WASM_VALIDATOR_FAIL_IF(!isSubtype(calleeSignature.returnType(i), m_signature.returnType(i)), "tail call function index "_s, functionIndex, " return type mismatch: "_s , "expected "_s, m_signature.returnType(i), ", got "_s, calleeSignature.returnType(i));

        WASM_TRY_ADD_TO_CONTEXT(addCall(m_callProfileIndex++, functionIndex, calleeSignature, args, results, CallType::TailCall));
        return { };
    }

    WASM_TRY_ADD_TO_CONTEXT(addCall(m_callProfileIndex++, functionIndex, calleeSignature, args, results));
    RELEASE_ASSERT(calleeSignature.returnCount() == results.size());

    for (unsigned i = 0; i < calleeSignature.returnCount(); ++i) {
        Type returnType = calleeSignature.returnType(i);
        if (returnType.isV128()) {
            // We care SIMD only when it is not a tail-call: in tail-call case, return values are not visible to this function.
            m_context.at(pc).notifyFunctionUsesSIMD();
        }
        m_expressionStack.constructAndAppend(returnType, results[i]);
    }

    return { };
}

template<typename Context>
template<bool isTailCall>
auto FunctionParser<Context>::parseCallIndirectBody(std::span<const uint8_t>& pc) -> PartialResult
{
    if constexpr (isTailCall)
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmTailCalls(), "wasm tail calls are not enabled"_s);

    uint32_t signatureIndex;
    uint32_t tableIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseCallIndirectImmediates(pc, signatureIndex, tableIndex));

    const auto& calleeSignature = m_info.rtt(TypeSignatureIndex(signatureIndex));
    size_t argumentCount = calleeSignature.argumentCount() + 1; // Add the callee's index.
    WASM_FUNCTION_PARSER_FAIL_IF(argumentCount > m_expressionStack.size() - m_currentStackBegin, "call_indirect expects "_s, argumentCount, " arguments, but the expression stack currently holds "_s, m_expressionStack.size() - m_currentStackBegin, " values"_s);

    Wasm::Type tableAddressType = m_info.table(tableIndex).addressType().asWasmType();
    WASM_VALIDATOR_FAIL_IF(tableAddressType != m_expressionStack.last().type(), "call_indirect index to type "_s, m_expressionStack.last().type().kind(), " expected "_s, tableAddressType.kind());

    ArgumentList args;
    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!args.tryReserveInitialCapacity(argumentCount), "can't allocate enough memory for "_s, argumentCount, " call_indirect arguments"_s);
    size_t firstArgumentIndex = m_expressionStack.size() - argumentCount;
    for (size_t i = 0; i < argumentCount; ++i) {
        size_t stackIndex = m_expressionStack.size() - i - 1;
        TypedExpression arg = m_expressionStack.at(stackIndex);
        if (i > 0)
            WASM_VALIDATOR_FAIL_IF(!isSubtype(arg.type(), calleeSignature.argumentType(argumentCount - i - 1)), "argument type mismatch in call_indirect, got "_s, arg.type(), ", expected "_s, calleeSignature.argumentType(argumentCount - i - 1));
        m_context.withoutPosition().didPopValueFromStack(arg, "CallIndirect"_s);
    }
    args.append(m_expressionStack.span().subspan(firstArgumentIndex, argumentCount));
    m_expressionStack.shrink(firstArgumentIndex);

    ResultList results;

    if constexpr (isTailCall) {
        WASM_FUNCTION_PARSER_FAIL_IF(calleeSignature.returnCount() != m_signature.returnCount(), "tail call indirect function with return count "_s, calleeSignature.returnCount(), "_s, but the caller's signature has "_s, m_signature.returnCount(), " return values"_s);

        for (unsigned i = 0; i < calleeSignature.returnCount(); ++i)
            WASM_VALIDATOR_FAIL_IF(!isSubtype(calleeSignature.returnType(i), m_signature.returnType(i)), "tail call indirect return type mismatch: "_s , "expected "_s, m_signature.returnType(i), ", got "_s, calleeSignature.returnType(i));

        WASM_TRY_ADD_TO_CONTEXT(addCallIndirect(m_callProfileIndex++, tableIndex, calleeSignature, args, results, CallType::TailCall));
        return { };
    }

    WASM_TRY_ADD_TO_CONTEXT(addCallIndirect(m_callProfileIndex++, tableIndex, calleeSignature, args, results));

    for (unsigned i = 0; i < calleeSignature.returnCount(); ++i) {
        Type returnType = calleeSignature.returnType(i);
        if (returnType.isV128()) {
            // We care SIMD only when it is not a tail-call: in tail-call case, return values are not visible to this function.
            m_context.at(pc).notifyFunctionUsesSIMD();
        }
        m_expressionStack.constructAndAppend(returnType, results[i]);
    }

    return { };
}

template<typename Context>
template<bool isTailCall>
auto FunctionParser<Context>::parseCallRefBody(std::span<const uint8_t>& pc) -> PartialResult
{
    if constexpr (isTailCall)
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmTailCalls(), "wasm tail calls are not enabled"_s);

    uint32_t rawTypeIndex;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, rawTypeIndex), "can't get call_ref's signature index"_s);
    WASM_VALIDATOR_FAIL_IF(rawTypeIndex >= m_info.typeCount(), "call_ref index ", rawTypeIndex, " is out of bounds");

    WASM_FUNCTION_PARSER_FAIL_IF(m_expressionStack.size() == m_currentStackBegin, "can't call_ref on empty expression stack"_s);

    TypeSignatureIndex typeIndex(rawTypeIndex);
    const auto& calleeSignature = m_info.rtt(typeIndex);
    WASM_VALIDATOR_FAIL_IF(calleeSignature.kind() != RTTKind::Function, "invalid type index (not a function signature) for call_ref, got ", rawTypeIndex);
    Type calleeType = Type { TypeKind::RefNull, calleeSignature.asTypeIndex() };
    WASM_VALIDATOR_FAIL_IF(!isSubtype(m_expressionStack.last().type(), calleeType), "invalid type for call_ref value, expected ", calleeType, " got ", m_expressionStack.last().type());

    size_t argumentCount = calleeSignature.argumentCount() + 1; // Add the callee's value.
    WASM_FUNCTION_PARSER_FAIL_IF(argumentCount > m_expressionStack.size() - m_currentStackBegin, "call_ref expects ", argumentCount, " arguments, but the expression stack currently holds ", m_expressionStack.size() - m_currentStackBegin, " values");

    ArgumentList args;
    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!args.tryReserveInitialCapacity(argumentCount), "can't allocate enough memory for ", argumentCount, " call_indirect arguments");
    size_t firstArgumentIndex = m_expressionStack.size() - argumentCount;
    for (size_t i = 0; i < argumentCount; ++i) {
        size_t stackIndex = m_expressionStack.size() - i - 1;
        TypedExpression arg = m_expressionStack.at(stackIndex);
        if (i > 0)
            WASM_VALIDATOR_FAIL_IF(!isSubtype(arg.type(), calleeSignature.argumentType(argumentCount - i - 1)), "argument type mismatch in call_ref, got ", arg.type(), ", expected ", calleeSignature.argumentType(argumentCount - i - 1));
        m_context.withoutPosition().didPopValueFromStack(arg, "CallRef"_s);
    }
    args.append(m_expressionStack.span().subspan(firstArgumentIndex, argumentCount));
    m_expressionStack.shrink(firstArgumentIndex);

    ResultList results;

    if constexpr (isTailCall) {
        WASM_FUNCTION_PARSER_FAIL_IF(calleeSignature.returnCount() != m_signature.returnCount(), "tail call indirect function with return count "_s, calleeSignature.returnCount(), "_s, but the caller's signature has "_s, m_signature.returnCount(), " return values"_s);

        for (unsigned i = 0; i < calleeSignature.returnCount(); ++i)
            WASM_VALIDATOR_FAIL_IF(!isSubtype(calleeSignature.returnType(i), m_signature.returnType(i)), "tail call ref return type mismatch: "_s , "expected "_s, m_signature.returnType(i), ", got "_s, calleeSignature.returnType(i));

        WASM_TRY_ADD_TO_CONTEXT(addCallRef(m_callProfileIndex++, calleeSignature, args, results, CallType::TailCall));
        return { };
    }

    WASM_TRY_ADD_TO_CONTEXT(addCallRef(m_callProfileIndex++, calleeSignature, args, results));

    for (unsigned i = 0; i < calleeSignature.returnCount(); ++i) {
        Type returnType = calleeSignature.returnType(i);
        if (returnType.isV128()) {
            // We care SIMD only when it is not a tail-call: in tail-call case, return values are not visible to this function.
            m_context.at(pc).notifyFunctionUsesSIMD();
        }
        m_expressionStack.constructAndAppend(returnType, results[i]);
    }

    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseBlockBody(std::span<const uint8_t>& pc) -> PartialResult
{
    // First try parsing the simple cases with potentially repeated block instructions.
    bool shouldContinue;
    WASM_FAIL_IF_HELPER_FAILS(parseNestedBlocksEagerly(pc, shouldContinue));
    if (!shouldContinue)
        return { };

    BlockSignature inlineSignature;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, inlineSignature), "can't get block's signature"_s);

    const uint32_t argumentCount = inlineSignature.argumentCount();
    WASM_FAIL_IF_HELPER_FAILS(checkArgumentsAndWiden(inlineSignature));

    auto args = m_expressionStack.mutableSpan().last(argumentCount);
    ControlType block;
    WASM_TRY_ADD_TO_CONTEXT(addBlock(WTF::move(inlineSignature), args, block));
    switchToBlock(WTF::move(block), argumentCount);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseLoopBody(std::span<const uint8_t>& pc) -> PartialResult
{
    BlockSignature inlineSignature;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, inlineSignature), "can't get loop's signature"_s);

    const uint32_t argumentCount = inlineSignature.argumentCount();
    WASM_FAIL_IF_HELPER_FAILS(checkArgumentsAndWiden(inlineSignature));
    const uint32_t parentStackHeight = m_expressionStack.size() - argumentCount;

    auto args = m_expressionStack.mutableSpan().last(argumentCount);
    ControlType loop;
    WASM_TRY_ADD_TO_CONTEXT(addLoop(WTF::move(inlineSignature), args, loop, m_loopIndex++));

    ASSERT(m_currentStackBegin == parentEntryBegin());
    m_controlStack.constructAndAppend(FixedVector<TypedExpression> { }, parentStackHeight, getLocalInitStackHeight(), WTF::move(loop));
    executionCostBeginRegion();
    m_currentStackBegin = parentStackHeight;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseIfBody(std::span<const uint8_t>& pc) -> PartialResult
{
    BlockSignature inlineSignature;
    TypedExpression condition;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, inlineSignature), "can't get if's signature"_s);
    WASM_TRY_POP_EXPRESSION_STACK_INTO(condition, "if condition"_s);

    WASM_VALIDATOR_FAIL_IF(!condition.type().isI32(), "if condition must be i32, got ", condition.type());
    const uint32_t argumentCount = inlineSignature.argumentCount();
    WASM_FAIL_IF_HELPER_FAILS(checkArgumentsAndWiden(inlineSignature));
    const uint32_t parentStackHeight = m_expressionStack.size() - argumentCount;

    auto args = m_expressionStack.mutableSpan().last(argumentCount);
    ControlType control;
    WASM_TRY_ADD_TO_CONTEXT(addIf(condition, WTF::move(inlineSignature), args, control));

    FixedVector<TypedExpression> elseSave;
    if (argumentCount) {
        elseSave = FixedVector<TypedExpression>::createWithSizeFromGenerator(argumentCount, [&](size_t i) {
            return m_expressionStack[parentStackHeight + i];
        });
    }
    ASSERT(m_currentStackBegin == parentEntryBegin());
    m_controlStack.constructAndAppend(WTF::move(elseSave), parentStackHeight, getLocalInitStackHeight(), WTF::move(control));
    executionCostEnterIf();
    m_currentStackBegin = parentStackHeight;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseElseBody(std::span<const uint8_t> pc) -> PartialResult
{
    WASM_FUNCTION_PARSER_FAIL_IF(m_controlStack.size() == 1, "can't use else block at the top-level of a function"_s);

    ControlEntry& controlEntry = m_controlStack.last();

    WASM_VALIDATOR_FAIL_IF(!ControlType::isIf(controlEntry.controlData), "else block isn't associated to an if");
    WASM_FAIL_IF_HELPER_FAILS(checkResultsAndWiden(controlEntry.controlData.signature()));
    auto ifBranchResults = m_expressionStack.mutableSpan().subspan(m_currentStackBegin);
    WASM_TRY_ADD_TO_CONTEXT(addElse(controlEntry.controlData, ifBranchResults));
    executionCostElse(controlEntry);
    m_expressionStack.shrink(m_currentStackBegin);
    m_expressionStack.append(controlEntry.elseBlockStack.span());
    resetLocalInitStackToHeight(controlEntry.localInitStackHeight);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseTryBody(std::span<const uint8_t>& pc) -> PartialResult
{
    m_usesLegacyExceptions = true;
    BlockSignature inlineSignature;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, inlineSignature), "can't get try's signature"_s);

    const uint32_t argumentCount = inlineSignature.argumentCount();
    WASM_FAIL_IF_HELPER_FAILS(checkArgumentsAndWiden(inlineSignature));
    const uint32_t parentStackHeight = m_expressionStack.size() - argumentCount;

    auto args = m_expressionStack.mutableSpan().last(argumentCount);
    ControlType control;
    WASM_TRY_ADD_TO_CONTEXT(addTry(WTF::move(inlineSignature), args, control));

    ASSERT(m_currentStackBegin == parentEntryBegin());
    m_controlStack.constructAndAppend(FixedVector<TypedExpression> { }, parentStackHeight, getLocalInitStackHeight(), WTF::move(control));
    m_currentStackBegin = parentStackHeight;
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseCatchBody(std::span<const uint8_t>& pc) -> PartialResult
{
    WASM_FUNCTION_PARSER_FAIL_IF(m_controlStack.size() == 1, "can't use catch block at the top-level of a function"_s);

    uint32_t exceptionIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseExceptionIndex(pc, exceptionIndex));
    const auto& exceptionSignature = m_info.rtt(m_info.typeSignatureIndexFromExceptionIndexSpace(exceptionIndex));

    ControlEntry& controlEntry = m_controlStack.last();
    WASM_VALIDATOR_FAIL_IF(!isTryOrCatch(controlEntry.controlData), "catch block isn't associated to a try");
    WASM_FAIL_IF_HELPER_FAILS(checkResultsAndWiden(controlEntry.controlData.signature()));

    ResultList results;
    auto preCatchStack = m_expressionStack.mutableSpan().subspan(m_currentStackBegin);
    WASM_TRY_ADD_TO_CONTEXT(addCatch(exceptionIndex, exceptionSignature, preCatchStack, controlEntry.controlData, results));
    executionCostCatch(controlEntry);

    m_expressionStack.shrink(m_currentStackBegin);
    RELEASE_ASSERT(exceptionSignature.argumentCount() == results.size());
    for (unsigned i = 0; i < exceptionSignature.argumentCount(); ++i) {
        Type argumentType = exceptionSignature.argumentType(i);
        if (argumentType.isV128())
            m_context.at(pc).notifyFunctionUsesSIMD();
        m_expressionStack.constructAndAppend(argumentType, results[i]);
    }
    resetLocalInitStackToHeight(controlEntry.localInitStackHeight);

    ASSERT(m_usesLegacyExceptions);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseCatchAllBody(std::span<const uint8_t> pc) -> PartialResult
{
    WASM_FUNCTION_PARSER_FAIL_IF(m_controlStack.size() == 1, "can't use catch block at the top-level of a function"_s);

    ControlEntry& controlEntry = m_controlStack.last();

    WASM_VALIDATOR_FAIL_IF(!isTryOrCatch(controlEntry.controlData), "catch block isn't associated to a try");
    WASM_FAIL_IF_HELPER_FAILS(checkResultsAndWiden(controlEntry.controlData.signature()));

    auto preCatchStack = m_expressionStack.mutableSpan().subspan(m_currentStackBegin);
    WASM_TRY_ADD_TO_CONTEXT(addCatchAll(preCatchStack, controlEntry.controlData));
    executionCostCatch(controlEntry);
    m_expressionStack.shrink(m_currentStackBegin);
    resetLocalInitStackToHeight(controlEntry.localInitStackHeight);

    ASSERT(m_usesLegacyExceptions);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseTryTableBody(std::span<const uint8_t>& pc) -> PartialResult
{
    m_usesModernExceptions = true;
    BlockSignature inlineSignature;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, inlineSignature), "can't get try_table's signature"_s);

    const uint32_t argumentCount = inlineSignature.argumentCount();
    WASM_FAIL_IF_HELPER_FAILS(checkArgumentsAndWiden(inlineSignature));

    uint32_t numberOfCatches;
    Vector<CatchHandler> targets;
    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, numberOfCatches), "can't get the number of catch statements for try_table"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(numberOfCatches == std::numeric_limits<uint32_t>::max(), "try_table's number of catch targets is too big "_s, numberOfCatches);

    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!targets.tryReserveCapacity(numberOfCatches), "can't allocate try_table target"_s);

    for (size_t i = 0; i < numberOfCatches; ++i) {
        // catch = (opcode), (tag?), (label)
        uint8_t catchOpcode = 0;
        uint32_t exceptionTag = std::numeric_limits<uint32_t>::max();
        uint32_t exceptionLabel;
        const RTT* signature = nullptr;

        WASM_FUNCTION_PARSER_FAIL_IF(!parseUInt8(pc, catchOpcode), "can't read opcode of try_table catch at index "_s, i);
        WASM_FUNCTION_PARSER_FAIL_IF(catchOpcode > CatchKind::CatchAllRef, "invalid opcode of try_table catch at index "_s, i, ",  opcode "_s, catchOpcode, " is invalid"_s);

        if (catchOpcode < CatchKind::CatchAll) {
            WASM_FUNCTION_PARSER_FAIL_IF(!parseExceptionIndex(pc, exceptionTag), "can't read tag of try_table catch at index "_s, i);
            const auto& exceptionSignature = m_info.rtt(m_info.typeSignatureIndexFromExceptionIndexSpace(exceptionTag));

            signature = &exceptionSignature;
            for (unsigned i = 0; i < exceptionSignature.argumentCount(); ++i) {
                Type argumentType = exceptionSignature.argumentType(i);
                if (argumentType.isV128())
                    m_context.at(pc).notifyFunctionUsesSIMD();
            }
        }
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, exceptionLabel), "can't read label of try_table catch at index "_s, i);

        WASM_FUNCTION_PARSER_FAIL_IF(exceptionLabel >= m_controlStack.size(), "try_table's catch target "_s, exceptionLabel, " exceeds control stack size "_s, m_controlStack.size());

        // Type checking
        targets.append({
            static_cast<CatchKind>(catchOpcode),
            exceptionTag,
            signature,
            { m_controlStack.size() - 1 - exceptionLabel },
        });
    }

    for (auto& catchTarget : targets) {
        auto& target = resolveControlRef(catchTarget.target).controlData;

        Stack results(ReserveCapacityTag { }, target.branchTargetArity());
        if (catchTarget.type == CatchKind::Catch || catchTarget.type == CatchKind::CatchRef) {
            for (unsigned arg = 0; arg < catchTarget.exceptionSignature->argumentCount(); ++arg) {
                ExpressionType exp;
                results.constructAndAppend(catchTarget.exceptionSignature->argumentType(arg), exp);
            }
        }
        if (catchTarget.type == CatchKind::CatchRef || catchTarget.type == CatchKind::CatchAllRef) {
            ExpressionType exp;
            results.constructAndAppend(Type { TypeKind::Ref, typeIndexFromTypeKind(TypeKind::Exnref) }, exp);
        }

        WASM_VALIDATOR_FAIL_IF(results.size() != target.branchTargetArity());
        for (unsigned i = 0; i < target.branchTargetArity(); ++i)
            WASM_VALIDATOR_FAIL_IF(!isSubtype(results[i].type(), target.branchTargetType(i)), "try_table target type mismatch");
    }

    auto args = m_expressionStack.mutableSpan().last(argumentCount);
    ControlType block;
    WASM_TRY_ADD_TO_CONTEXT(addTryTable(WTF::move(inlineSignature), args, targets, block));

    switchToBlock(WTF::move(block), argumentCount);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseDelegateBody(std::span<const uint8_t>& pc) -> PartialResult
{
    WASM_FUNCTION_PARSER_FAIL_IF(m_controlStack.size() == 1, "can't use delegate at the top-level of a function"_s);

    uint32_t target;
    WASM_FAIL_IF_HELPER_FAILS(parseDelegateTarget(pc, target, /* unreachableBlocks */ 0));

    ControlEntry controlEntry = m_controlStack.takeLast();
    executionCostEnd(controlEntry);
    WASM_VALIDATOR_FAIL_IF(!ControlType::isTry(controlEntry.controlData), "delegate isn't associated to a try");

    ControlType& targetData = m_controlStack[m_controlStack.size() - 1 - target].controlData;
    WASM_VALIDATOR_FAIL_IF(!ControlType::isTry(targetData) && !ControlType::isTopLevel(targetData), "delegate target isn't a try or the top level block");

    WASM_TRY_ADD_TO_CONTEXT(addDelegate(targetData, controlEntry.controlData));
    // Delegate ends the try block, so its results must be widened like an end.
    WASM_FAIL_IF_HELPER_FAILS(endBlockAndCheckResultTypes(pc, controlEntry));
    resetLocalInitStackToHeight(controlEntry.localInitStackHeight);
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseThrowBody(std::span<const uint8_t>& pc) -> PartialResult
{
    uint32_t exceptionIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseExceptionIndex(pc, exceptionIndex));
    const auto& exceptionSignature = m_info.rtt(m_info.typeSignatureIndexFromExceptionIndexSpace(exceptionIndex));

    const uint32_t sliceSize = m_expressionStack.size() - m_currentStackBegin;
    WASM_VALIDATOR_FAIL_IF(sliceSize < exceptionSignature.argumentCount(), "Too few arguments on stack for the exception being thrown. The exception expects ", exceptionSignature.argumentCount(), ", but only ", sliceSize, " were present. Exception has signature: ", exceptionSignature);
    unsigned offset = m_expressionStack.size() - exceptionSignature.argumentCount();
    ArgumentList args;
    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!args.tryReserveInitialCapacity(exceptionSignature.argumentCount()), "can't allocate enough memory for throw's "_s, exceptionSignature.argumentCount(), " arguments"_s);
    args.grow(exceptionSignature.argumentCount());
    for (unsigned i = 0; i < exceptionSignature.argumentCount(); ++i) {
        TypedExpression arg = m_expressionStack[m_expressionStack.size() - i - 1];
        WASM_VALIDATOR_FAIL_IF(!isSubtype(arg.type(), exceptionSignature.argumentType(exceptionSignature.argumentCount() - i - 1)), "The exception being thrown expects the argument at index ", i, " to be ", exceptionSignature.argumentType(exceptionSignature.argumentCount() - i - 1), " but argument has type ", arg.type());
        args[args.size() - i - 1] = arg;
        m_context.withoutPosition().didPopValueFromStack(arg, "Throw"_s);
    }
    m_expressionStack.shrink(offset);

    WASM_TRY_ADD_TO_CONTEXT(addThrow(exceptionIndex, args, expressionStack()));
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseThrowRefBody(std::span<const uint8_t> pc) -> PartialResult
{
    TypedExpression exnref;
    WASM_TRY_POP_EXPRESSION_STACK_INTO(exnref, "exception reference"_s);
    WASM_VALIDATOR_FAIL_IF(!isSubtype(exnref.type(), exnrefType()), "throw_ref expected an exception reference"_s);

    WASM_TRY_ADD_TO_CONTEXT(addThrowRef(exnref, expressionStack()));
    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseRethrowBody(std::span<const uint8_t>& pc) -> PartialResult
{
    uint32_t target;
    WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target));

    ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;
    WASM_VALIDATOR_FAIL_IF(!ControlType::isAnyCatch(data), "rethrow doesn't refer to a catch block");

    WASM_TRY_ADD_TO_CONTEXT(addRethrow(target, data));
    return { };
}

template<typename Context>
template<bool isBrIf>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseBrOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    uint32_t target;
    WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarUInt32(pc, target), "can't get br / br_if's target"_s);

    auto controlStackSize = parser->m_controlStack.size();
    WASM_HANDLER_PARSER_FAIL_IF(target >= controlStackSize, "br / br_if's target "_s, target, " exceeds control stack size "_s, controlStackSize);

    TypedExpression condition;
    if constexpr (isBrIf) {
        WASM_HANDLER_TRY_POP_EXPRESSION_STACK_INTO(condition, "br / br_if condition"_s);
        WASM_HANDLER_VALIDATOR_FAIL_IF(!condition.type().isI32(), "conditional branch with non-i32 condition ", condition.type());
    } else
        condition = TypedExpression { Types::Void, Context::emptyExpression() };

    size_t targetIndex = controlStackSize - 1 - target;
    ControlType& data = parser->m_controlStack[targetIndex].controlData;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->checkBranchTarget(data, isBrIf ? Conditional : Unconditional));
    parser->flushExecutionCost(pendingCostOps);
    parser->executionCostBranch(targetIndex, isBrIf ? 0.5 : 1);
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(addBranch(data, condition, parser->expressionStack()));
    if constexpr (isBrIf)
        WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
    else
        WASM_DISPATCH_UNREACHABLE(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseBrTableBody(std::span<const uint8_t>& pc) -> PartialResult
{
    uint32_t numberOfTargets;
    uint32_t defaultTargetIndex;
    TypedExpression condition;
    Vector<ControlType*> targets;

    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, numberOfTargets), "can't get the number of targets for br_table"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(numberOfTargets == std::numeric_limits<uint32_t>::max(), "br_table's number of targets is too big "_s, numberOfTargets);

    WASM_FUNCTION_ALLOCATOR_FAIL_IF(!targets.tryReserveCapacity(numberOfTargets), "can't allocate memory for "_s, numberOfTargets, " br_table targets"_s);
    String errorMessage;
    double switchShare = 0;
    if constexpr (tracksExecutionCost)
        switchShare = m_executionCost.instructionCost / (static_cast<double>(numberOfTargets) + 1);
    targets.appendUsingFunctor(numberOfTargets, [&](size_t i) -> ControlType* {
        uint32_t target;
        if (!parseVarUInt32(pc, target)) [[unlikely]] {
            if (errorMessage.isNull())
                errorMessage = WTF::makeString("can't get "_s, i, "th target for br_table"_s);
            return nullptr;
        }
        if (target >= m_controlStack.size()) [[unlikely]] {
            if (errorMessage.isNull())
                errorMessage = WTF::makeString("br_table's "_s, i, "th target "_s, target, " exceeds control stack size "_s, m_controlStack.size());
            return nullptr;
        }
        size_t targetIndex = m_controlStack.size() - 1 - target;
        executionCostAddToBranchTarget(targetIndex, switchShare);
        return &m_controlStack[targetIndex].controlData;
    });
    WASM_FUNCTION_PARSER_FAIL_IF(!errorMessage.isNull(), errorMessage);

    WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, defaultTargetIndex), "can't get default target for br_table"_s);
    WASM_FUNCTION_PARSER_FAIL_IF(defaultTargetIndex >= m_controlStack.size(), "br_table's default target "_s, defaultTargetIndex, " exceeds control stack size "_s, m_controlStack.size());
    size_t defaultIndex = m_controlStack.size() - 1 - defaultTargetIndex;
    ControlType& defaultTarget = m_controlStack[defaultIndex].controlData;

    WASM_TRY_POP_EXPRESSION_STACK_INTO(condition, "br_table condition"_s);
    WASM_VALIDATOR_FAIL_IF(!condition.type().isI32(), "br_table with non-i32 condition ", condition.type());

    for (unsigned i = 0; i < targets.size(); ++i) {
        ControlType* target = targets[i];
        WASM_VALIDATOR_FAIL_IF(defaultTarget.branchTargetArity() != target->branchTargetArity(), "br_table target type size mismatch. Default has size: ", defaultTarget.branchTargetArity(), "but target: ", i, " has size: ", target->branchTargetArity());
        // In the presence of subtyping, we need to check each branch target.
        WASM_FAIL_IF_HELPER_FAILS(checkBranchTarget(*target, Unconditional));
    }

    WASM_FAIL_IF_HELPER_FAILS(checkBranchTarget(defaultTarget, Unconditional));
    executionCostAddToBranchTarget(defaultIndex, switchShare);
    if constexpr (tracksExecutionCost)
        m_executionCost.instructionCost = 0;
    WASM_TRY_ADD_TO_CONTEXT(addSwitch(condition, targets, defaultTarget, expressionStack()));
    return { };
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseReturnOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->checkBranchTarget(parser->m_controlStack[0].controlData, Unconditional));
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(addReturn(parser->m_controlStack[0].controlData, parser->expressionStack()));
    WASM_DISPATCH_UNREACHABLE(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseEndBody(std::span<const uint8_t> pc) -> PartialResult
{
    ControlEntry data = m_controlStack.takeLast();
    executionCostEnd(data);
    if (ControlType::isIf(data.controlData)) {
        WASM_FAIL_IF_HELPER_FAILS(checkResultsAndWiden(data.controlData.signature()));
        auto ifBranchResults = m_expressionStack.mutableSpan().subspan(m_currentStackBegin);
        WASM_TRY_ADD_TO_CONTEXT(addElse(data.controlData, ifBranchResults));
        m_expressionStack.shrink(m_currentStackBegin);
        m_expressionStack.append(data.elseBlockStack.span());
    }
    WASM_FAIL_IF_HELPER_FAILS(endBlockAndCheckResultTypes(pc, data));
    if (!ControlType::isTopLevel(data.controlData))
        resetLocalInitStackToHeight(data.localInitStackHeight);
    return { };
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseEndOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    parser->flushExecutionCost(pendingCostOps);
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->parseEndBody(pc));
    if (parser->m_controlStack.isEmpty()) {
#if HAVE(MUST_TAIL_CALL)
        if (isInstrumentedDispatch(dispatchTable)) [[unlikely]]
            parser->m_context.at(pc).didParseOpcode();
#endif
        return doneResult(pc);
    }
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseUnreachableOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(addUnreachable());
    WASM_DISPATCH_UNREACHABLE(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
NEVER_INLINE WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::failDropOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable&, uint32_t) -> HandlerResult
{
    return parser->failWithParserError(pc, "can't pop empty stack in "_s, "can't drop on empty stack"_s);
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseDropOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);

    size_t stackSize = parser->m_expressionStack.size();
    if (stackSize == parser->m_currentStackBegin) [[unlikely]]
        MUST_TAIL_CALL return failDropOp(parser, pc, dispatchTable, pendingCostOps);
    TypedExpression last = parser->peekExpression(stackSize, 1);
    parser->commitPop(stackSize, "WasmFunctionParser.h drop"_s, last);
    WASM_HANDLER_TRY_ADD_TO_CONTEXT(addDrop(last));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseNopOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}

template<typename Context>
auto FunctionParser<Context>::parseGrowMemoryBody(std::span<const uint8_t>& pc) -> PartialResult
{
    WASM_FUNCTION_PARSER_FAIL_IF(!m_info.memoryCount(), "grow_memory is only valid if a memory is defined or imported"_s);

    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, memoryIndex));

    TypedExpression delta;
    bool isMemory64 = m_info.memory(memoryIndex).isMemory64();
    if (isMemory64) {
        WASM_TRY_POP_EXPRESSION_STACK_INTO(delta, "expect an i64 argument to grow_memory on the stack"_s);
        WASM_VALIDATOR_FAIL_IF(!delta.type().isI64(), "grow_memory with non-i64 delta argument has type: ", delta.type());
    } else {
        WASM_TRY_POP_EXPRESSION_STACK_INTO(delta, "expect an i32 argument to grow_memory on the stack"_s);
        WASM_VALIDATOR_FAIL_IF(!delta.type().isI32(), "grow_memory with non-i32 delta argument has type: ", delta.type());
    }

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(addGrowMemory(delta, result, memoryIndex));
    m_expressionStack.constructAndAppend(isMemory64 ? Types::I64 : Types::I32, result);

    return { };
}

template<typename Context>
auto FunctionParser<Context>::parseCurrentMemoryBody(std::span<const uint8_t>& pc) -> PartialResult
{
    WASM_FUNCTION_PARSER_FAIL_IF(!m_info.memoryCount(), "current_memory is only valid if a memory is defined or imported"_s);

    uint8_t memoryIndex;
    WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, memoryIndex));

    ExpressionType result;
    WASM_TRY_ADD_TO_CONTEXT(addCurrentMemory(result, memoryIndex));
    m_expressionStack.constructAndAppend(m_info.memory(memoryIndex).isMemory64() ? Types::I64 : Types::I32, result);

    return { };
}

#if ENABLE(B3_JIT)
template<typename Context>
ALWAYS_INLINE B3::Air::Arg FunctionParser<Context>::simdRelation(ExtSIMDOpType op)
{
    switch (op) {
#define CREATE_CASE(name, id, laneOp, lane, signMode, relArg) case ExtSIMDOpType::name: return relArg;
        FOR_EACH_WASM_EXT_SIMD_REL_OP(CREATE_CASE)
#undef CREATE_CASE
    default:
        return { };
    }
}

template<typename Context>
template<ExtSIMDOpType op, SIMDLaneOperation laneOp, SIMDLane lane, SIMDSignMode signMode>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseExtSIMDSubOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    constexpr bool isReachable = true;
    WASM_HANDLER_FAIL_IF_HELPER_FAILS(parser->simd<isReachable>(pc, laneOp, lane, signMode, simdRelation(op)));
    WASM_DISPATCH_NEXT(parser, pc, dispatchTable, pendingCostOps);
}
#endif

template<typename Context>
WASM_PARSER_PRESERVE_NONE auto FunctionParser<Context>::parseExtSIMDOp(FunctionParser* parser, std::span<const uint8_t> pc, const OpcodeDispatchTable& dispatchTable, uint32_t pendingCostOps) -> HandlerResult
{
    chargeExecutionCost(pendingCostOps);
#if ENABLE(B3_JIT)
    WASM_HANDLER_PARSER_FAIL_IF(!Options::useWasmSIMD(), "wasm-simd is not enabled"_s);
    parser->m_context.at(pc).notifyFunctionUsesSIMD();

    uint32_t extOp;
    WASM_HANDLER_PARSER_FAIL_IF(!parser->parseVarUInt32(pc, extOp), "can't parse wasm extended opcode"_s);

    parser->currentInstruction().extendedOpcode = extOp;
    parser->m_context.at(pc).willParseExtendedOpcode();
    if (Options::dumpWasmOpcodeStatistics()) [[unlikely]]
        WasmOpcodeCounter::singleton().increment(static_cast<ExtSIMDOpType>(extOp));

    if (extOp >= s_extSIMDDispatchTable.size()) [[unlikely]]
        MUST_TAIL_CALL return handleInvalidExtendedOp<OpType::ExtSIMD>(parser, pc, dispatchTable, pendingCostOps);
    MUST_TAIL_CALL return s_extSIMDDispatchTable[extOp](parser, pc, dispatchTable, pendingCostOps);
#else
    UNUSED_PARAM(dispatchTable);
    return parser->failWithParserError(pc, "wasm-simd is not supported"_s);
#endif
}

template<typename Context>
constexpr auto FunctionParser<Context>::makeOpcodeDispatchTable() -> OpcodeDispatchTable
{
    OpcodeDispatchTable table { };
    table.fill(&FunctionParser::handleInvalidOpcode);

#define SET_BINARY_HANDLER(name, id, b3op, inc, lhsType, rhsType, returnType) \
    table[static_cast<uint8_t>(OpType::name)] = &FunctionParser::parseBinaryOp<OpType::name, &Context::add##name, TypeKind::returnType, TypeKind::lhsType, TypeKind::rhsType, false>;
    FOR_EACH_WASM_NON_COMPARE_BINARY_OP(SET_BINARY_HANDLER)
#undef SET_BINARY_HANDLER

#define SET_BINARY_COMPARE_HANDLER(name, id, b3op, inc, lhsType, rhsType, returnType) \
    table[static_cast<uint8_t>(OpType::name)] = &FunctionParser::parseBinaryOp<OpType::name, &Context::add##name, TypeKind::returnType, TypeKind::lhsType, TypeKind::rhsType, true>;
    FOR_EACH_WASM_COMPARE_BINARY_OP(SET_BINARY_COMPARE_HANDLER)
#undef SET_BINARY_COMPARE_HANDLER

#define SET_UNARY_HANDLER(name, id, b3op, inc, operandType, returnType) \
    table[static_cast<uint8_t>(OpType::name)] = &FunctionParser::parseUnaryOp<OpType::name, &Context::add##name, TypeKind::returnType, TypeKind::operandType, false>;
    FOR_EACH_WASM_NON_COMPARE_UNARY_OP(SET_UNARY_HANDLER)
#undef SET_UNARY_HANDLER

#define SET_UNARY_COMPARE_HANDLER(name, id, b3op, inc, operandType, returnType) \
    table[static_cast<uint8_t>(OpType::name)] = &FunctionParser::parseUnaryOp<OpType::name, &Context::add##name, TypeKind::returnType, TypeKind::operandType, true>;
    FOR_EACH_WASM_COMPARE_UNARY_OP(SET_UNARY_COMPARE_HANDLER)
#undef SET_UNARY_COMPARE_HANDLER

#define SET_LOAD_HANDLER(name, id, b3op, inc, memoryType) \
    table[static_cast<uint8_t>(OpType::name)] = &FunctionParser::parseLoadOp<OpType::name, TypeKind::memoryType>;
    FOR_EACH_WASM_MEMORY_LOAD_OP(SET_LOAD_HANDLER)
#undef SET_LOAD_HANDLER

#define SET_STORE_HANDLER(name, id, b3op, inc, memoryType) \
    table[static_cast<uint8_t>(OpType::name)] = &FunctionParser::parseStoreOp<OpType::name, TypeKind::memoryType>;
    FOR_EACH_WASM_MEMORY_STORE_OP(SET_STORE_HANDLER)
#undef SET_STORE_HANDLER

    table[static_cast<uint8_t>(OpType::Select)] = &FunctionParser::parseSelectOp;
    table[static_cast<uint8_t>(OpType::AnnotatedSelect)] = &FunctionParser::parseBodyOp<&FunctionParser::parseAnnotatedSelectBody>;
    table[static_cast<uint8_t>(OpType::F32Const)] = &FunctionParser::parseFloatConstOp<TypeKind::F32, uint32_t>;
    table[static_cast<uint8_t>(OpType::I32Const)] = &FunctionParser::parseIntConstOp<TypeKind::I32, int32_t>;
    table[static_cast<uint8_t>(OpType::F64Const)] = &FunctionParser::parseFloatConstOp<TypeKind::F64, uint64_t>;
    table[static_cast<uint8_t>(OpType::I64Const)] = &FunctionParser::parseIntConstOp<TypeKind::I64, int64_t>;
    table[static_cast<uint8_t>(OpType::TableGet)] = &FunctionParser::parseBodyOp<&FunctionParser::parseTableGetBody>;
    table[static_cast<uint8_t>(OpType::TableSet)] = &FunctionParser::parseBodyOp<&FunctionParser::parseTableSetBody>;
    table[static_cast<uint8_t>(OpType::Ext1)] = &FunctionParser::parseExt1Op;
    table[static_cast<uint8_t>(OpType::ExtGC)] = &FunctionParser::parseExtGCOp;
    table[static_cast<uint8_t>(OpType::ExtAtomic)] = &FunctionParser::parseExtAtomicOp;
    table[static_cast<uint8_t>(OpType::ExtSIMD)] = &FunctionParser::parseExtSIMDOp;
    table[static_cast<uint8_t>(OpType::RefNull)] = &FunctionParser::parseBodyOp<&FunctionParser::parseRefNullBody>;
    table[static_cast<uint8_t>(OpType::RefIsNull)] = &FunctionParser::parseRefIsNullOp;
    table[static_cast<uint8_t>(OpType::RefFunc)] = &FunctionParser::parseBodyOp<&FunctionParser::parseRefFuncBody>;
    table[static_cast<uint8_t>(OpType::RefAsNonNull)] = &FunctionParser::parseRefAsNonNullOp;
    table[static_cast<uint8_t>(OpType::BrOnNull)] = &FunctionParser::parseBodyOp<&FunctionParser::parseBrOnNullBody, CostMode::ChargeAndFlush>;
    table[static_cast<uint8_t>(OpType::BrOnNonNull)] = &FunctionParser::parseBodyOp<&FunctionParser::parseBrOnNonNullBody, CostMode::ChargeAndFlush>;
    table[static_cast<uint8_t>(OpType::RefEq)] = &FunctionParser::parseRefEqOp;
    table[static_cast<uint8_t>(OpType::GetLocal)] = &FunctionParser::parseGetLocalOp;
    table[static_cast<uint8_t>(OpType::SetLocal)] = &FunctionParser::parseSetLocalOp;
    table[static_cast<uint8_t>(OpType::TeeLocal)] = &FunctionParser::parseTeeLocalOp;
    table[static_cast<uint8_t>(OpType::GetGlobal)] = &FunctionParser::parseBodyOp<&FunctionParser::parseGetGlobalBody>;
    table[static_cast<uint8_t>(OpType::SetGlobal)] = &FunctionParser::parseBodyOp<&FunctionParser::parseSetGlobalBody>;
    table[static_cast<uint8_t>(OpType::Call)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCallBody<false>>;
    table[static_cast<uint8_t>(OpType::TailCall)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCallBody<true>, CostMode::Charge, NextMode::Unreachable>;
    table[static_cast<uint8_t>(OpType::CallIndirect)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCallIndirectBody<false>>;
    table[static_cast<uint8_t>(OpType::TailCallIndirect)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCallIndirectBody<true>, CostMode::Charge, NextMode::Unreachable>;
    table[static_cast<uint8_t>(OpType::CallRef)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCallRefBody<false>>;
    table[static_cast<uint8_t>(OpType::TailCallRef)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCallRefBody<true>, CostMode::Charge, NextMode::Unreachable>;
    table[static_cast<uint8_t>(OpType::Block)] = &FunctionParser::parseBodyOp<&FunctionParser::parseBlockBody, CostMode::None>;
    table[static_cast<uint8_t>(OpType::Loop)] = &FunctionParser::parseBodyOp<&FunctionParser::parseLoopBody, CostMode::Flush>;
    table[static_cast<uint8_t>(OpType::If)] = &FunctionParser::parseBodyOp<&FunctionParser::parseIfBody, CostMode::ChargeAndFlush>;
    table[static_cast<uint8_t>(OpType::Else)] = &FunctionParser::parseBodyOp<&FunctionParser::parseElseBody, CostMode::Flush>;
    table[static_cast<uint8_t>(OpType::Try)] = &FunctionParser::parseBodyOp<&FunctionParser::parseTryBody, CostMode::None>;
    table[static_cast<uint8_t>(OpType::Catch)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCatchBody, CostMode::Flush>;
    table[static_cast<uint8_t>(OpType::CatchAll)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCatchAllBody, CostMode::Flush>;
    table[static_cast<uint8_t>(OpType::TryTable)] = &FunctionParser::parseBodyOp<&FunctionParser::parseTryTableBody, CostMode::None>;
    table[static_cast<uint8_t>(OpType::Delegate)] = &FunctionParser::parseBodyOp<&FunctionParser::parseDelegateBody, CostMode::Flush>;
    table[static_cast<uint8_t>(OpType::Throw)] = &FunctionParser::parseBodyOp<&FunctionParser::parseThrowBody, CostMode::Charge, NextMode::Unreachable>;
    table[static_cast<uint8_t>(OpType::ThrowRef)] = &FunctionParser::parseBodyOp<&FunctionParser::parseThrowRefBody, CostMode::Charge, NextMode::Unreachable>;
    table[static_cast<uint8_t>(OpType::Rethrow)] = &FunctionParser::parseBodyOp<&FunctionParser::parseRethrowBody, CostMode::Charge, NextMode::Unreachable>;
    table[static_cast<uint8_t>(OpType::Br)] = &FunctionParser::parseBrOp<false>;
    table[static_cast<uint8_t>(OpType::BrIf)] = &FunctionParser::parseBrOp<true>;
    table[static_cast<uint8_t>(OpType::BrTable)] = &FunctionParser::parseBodyOp<&FunctionParser::parseBrTableBody, CostMode::ChargeAndFlush, NextMode::Unreachable>;
    table[static_cast<uint8_t>(OpType::Return)] = &FunctionParser::parseReturnOp;
    table[static_cast<uint8_t>(OpType::End)] = &FunctionParser::parseEndOp;
    table[static_cast<uint8_t>(OpType::Unreachable)] = &FunctionParser::parseUnreachableOp;
    table[static_cast<uint8_t>(OpType::Drop)] = &FunctionParser::parseDropOp;
    table[static_cast<uint8_t>(OpType::Nop)] = &FunctionParser::parseNopOp;
    table[static_cast<uint8_t>(OpType::GrowMemory)] = &FunctionParser::parseBodyOp<&FunctionParser::parseGrowMemoryBody>;
    table[static_cast<uint8_t>(OpType::CurrentMemory)] = &FunctionParser::parseBodyOp<&FunctionParser::parseCurrentMemoryBody>;

    return table;
}

template<typename Context>
constexpr auto FunctionParser<Context>::makeExtGCDispatchTable() -> ExtGCDispatchTable
{
    ExtGCDispatchTable table { };
    table.fill(&FunctionParser::handleInvalidExtendedOp<OpType::ExtGC>);

#define SET_GC_HANDLER(name, id, ...) \
    static_assert(static_cast<uint32_t>(ExtGCOpType::name) < 32); \
    table[static_cast<uint32_t>(ExtGCOpType::name)] = &FunctionParser::parseBodyOp<&FunctionParser::parseExtGCSubBody<ExtGCOpType::name>, (ExtGCOpType::name == ExtGCOpType::BrOnCast || ExtGCOpType::name == ExtGCOpType::BrOnCastFail) ? CostMode::Flush : CostMode::None>;
    FOR_EACH_WASM_GC_OP(SET_GC_HANDLER)
#undef SET_GC_HANDLER

    return table;
}

template<typename Context>
constexpr auto FunctionParser<Context>::makeExt1DispatchTable() -> Ext1DispatchTable
{
    Ext1DispatchTable table { };
    table.fill(&FunctionParser::handleInvalidExtendedOp<OpType::Ext1>);

#define SET_EXT1_HANDLER(name, id, ...) \
    static_assert(static_cast<uint32_t>(Ext1OpType::name) < std::tuple_size_v<Ext1DispatchTable>); \
    table[static_cast<uint32_t>(Ext1OpType::name)] = &FunctionParser::parseBodyOp<&FunctionParser::parseExt1SubBody<Ext1OpType::name>, CostMode::None>;
    FOR_EACH_WASM_TABLE_OP(SET_EXT1_HANDLER)
    FOR_EACH_WASM_TRUNC_SATURATED_OP(SET_EXT1_HANDLER)
    FOR_EACH_WASM_WIDE_ARITHMETIC_OP(SET_EXT1_HANDLER)
#undef SET_EXT1_HANDLER

    return table;
}

template<typename Context>
constexpr auto FunctionParser<Context>::makeExtAtomicDispatchTable() -> ExtAtomicDispatchTable
{
    ExtAtomicDispatchTable table { };
    table.fill(&FunctionParser::handleInvalidExtendedOp<OpType::ExtAtomic>);

#define SET_ATOMIC_HANDLER(name, id, ...) \
    static_assert(static_cast<uint32_t>(ExtAtomicOpType::name) < std::tuple_size_v<ExtAtomicDispatchTable>); \
    table[static_cast<uint32_t>(ExtAtomicOpType::name)] = &FunctionParser::parseBodyOp<&FunctionParser::parseExtAtomicSubBody<ExtAtomicOpType::name>, CostMode::None>;
    FOR_EACH_WASM_EXT_ATOMIC_LOAD_OP(SET_ATOMIC_HANDLER)
    FOR_EACH_WASM_EXT_ATOMIC_STORE_OP(SET_ATOMIC_HANDLER)
    FOR_EACH_WASM_EXT_ATOMIC_BINARY_RMW_OP(SET_ATOMIC_HANDLER)
    FOR_EACH_WASM_EXT_ATOMIC_OTHER_OP(SET_ATOMIC_HANDLER)
#undef SET_ATOMIC_HANDLER

    return table;
}

#if ENABLE(B3_JIT)
template<typename Context>
constexpr auto FunctionParser<Context>::makeExtSIMDDispatchTable() -> ExtSIMDDispatchTable
{
    ExtSIMDDispatchTable table { };
    table.fill(&FunctionParser::handleInvalidExtendedOp<OpType::ExtSIMD>);

#define SET_SIMD_HANDLER(name, id, laneOp, lane, signMode, ...) \
    static_assert(static_cast<uint32_t>(ExtSIMDOpType::name) < std::tuple_size_v<ExtSIMDDispatchTable>); \
    table[static_cast<uint32_t>(ExtSIMDOpType::name)] = &FunctionParser::parseExtSIMDSubOp<ExtSIMDOpType::name, SIMDLaneOperation::laneOp, lane, signMode>;
    FOR_EACH_WASM_EXT_SIMD_OP(SET_SIMD_HANDLER)
#undef SET_SIMD_HANDLER

    return table;
}
#endif

#if HAVE(MUST_TAIL_CALL)
template<typename Context>
constexpr auto FunctionParser<Context>::makeInstrumentedDispatchTable() -> OpcodeDispatchTable
{
    OpcodeDispatchTable table { };
    table.fill(&FunctionParser::handleInstrumentedDispatch);
    return table;
}
#endif

template<typename Context>
constexpr bool FunctionParser<Context>::validateOpcodeDispatchTable()
{
#define CHECK_OP_HANDLER(name, id, ...) \
    if (s_opcodeDispatchTable[static_cast<uint8_t>(OpType::name)] == &FunctionParser::handleInvalidOpcode) \
        return false;
    FOR_EACH_WASM_OP(CHECK_OP_HANDLER)
#undef CHECK_OP_HANDLER
    return true;
}

// FIXME: We should try to use the same decoder function for both unreachable and reachable code. https://bugs.webkit.org/show_bug.cgi?id=165965
template<typename Context>
auto FunctionParser<Context>::parseUnreachableExpression(std::span<const uint8_t>& pc, OpType opcode) -> PartialResult
{
    ASSERT(m_unreachableBlocks);
#define CREATE_CASE(name, ...) case OpType::name:
    switch (opcode) {
    case Else: {
        if (m_unreachableBlocks > 1)
            return { };

        ControlEntry& data = m_controlStack.last();
        m_unreachableBlocks = 0;
        WASM_VALIDATOR_FAIL_IF(!ControlType::isIf(data.controlData), "else block isn't associated to an if");
        WASM_TRY_ADD_TO_CONTEXT(addElseToUnreachable(data.controlData));
        executionCostElse(data);
        m_expressionStack.shrink(m_currentStackBegin);
        m_expressionStack.append(data.elseBlockStack.span());
        resetLocalInitStackToHeight(data.localInitStackHeight);
        return { };
    }

    case Catch: {
        uint32_t exceptionIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseExceptionIndex(pc, exceptionIndex));
        const auto& exceptionSignature = m_info.rtt(m_info.typeSignatureIndexFromExceptionIndexSpace(exceptionIndex));

        if (m_unreachableBlocks > 1)
            return { };

        ControlEntry& data = m_controlStack.last();
        WASM_VALIDATOR_FAIL_IF(!isTryOrCatch(data.controlData), "catch block isn't associated to a try");

        m_unreachableBlocks = 0;
        m_expressionStack.shrink(m_currentStackBegin);
        ResultList results;
        WASM_TRY_ADD_TO_CONTEXT(addCatchToUnreachable(exceptionIndex, exceptionSignature, data.controlData, results));
        executionCostCatch(data);

        RELEASE_ASSERT(exceptionSignature.argumentCount() == results.size());
        for (unsigned i = 0; i < exceptionSignature.argumentCount(); ++i) {
            Type argumentType = exceptionSignature.argumentType(i);
            if (argumentType.isV128())
                m_context.at(pc).notifyFunctionUsesSIMD();
            m_expressionStack.constructAndAppend(argumentType, results[i]);
        }
        resetLocalInitStackToHeight(data.localInitStackHeight);
        return { };
    }

    case CatchAll: {
        if (m_unreachableBlocks > 1)
            return { };

        ControlEntry& data = m_controlStack.last();
        m_unreachableBlocks = 0;
        m_expressionStack.shrink(m_currentStackBegin);
        WASM_VALIDATOR_FAIL_IF(!isTryOrCatch(data.controlData), "catch block isn't associated to a try");
        WASM_TRY_ADD_TO_CONTEXT(addCatchAllToUnreachable(data.controlData));
        executionCostCatch(data);
        resetLocalInitStackToHeight(data.localInitStackHeight);
        return { };
    }

    case Delegate: {
        WASM_FUNCTION_PARSER_FAIL_IF(m_controlStack.size() == 1, "can't use delegate at the top-level of a function"_s);

        uint32_t target;
        WASM_FAIL_IF_HELPER_FAILS(parseDelegateTarget(pc, target, m_unreachableBlocks));

        if (m_unreachableBlocks == 1) {
            ControlEntry controlEntry = m_controlStack.takeLast();
            executionCostEnd(controlEntry);
            WASM_VALIDATOR_FAIL_IF(!ControlType::isTry(controlEntry.controlData), "delegate isn't associated to a try");

            ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;
            WASM_VALIDATOR_FAIL_IF(!ControlType::isTry(data) && !ControlType::isTopLevel(data), "delegate target isn't a try block");

            WASM_TRY_ADD_TO_CONTEXT(addDelegateToUnreachable(data, controlEntry.controlData));

            // Drop child's slice and pre-allocate result placeholder slots that the generator
            // will fill in.
            m_expressionStack.shrink(m_currentStackBegin);
            const auto& sig = controlEntry.controlData.signature();
            for (unsigned i = 0; i < sig.returnCount(); ++i)
                m_expressionStack.constructAndAppend(sig.returnType(i), Context::emptyExpression());
            const uint32_t parentBegin = parentEntryBegin();
            auto enclosedStack = m_expressionStack.mutableSpan().subspan(parentBegin);
            WASM_TRY_ADD_TO_CONTEXT(addEndToUnreachable(controlEntry, enclosedStack));

            m_currentStackBegin = parentBegin;
            resetLocalInitStackToHeight(controlEntry.localInitStackHeight);
        }
        m_unreachableBlocks--;
        return { };
    }

    case End: {
        if (m_unreachableBlocks == 1) {
            ControlEntry data = m_controlStack.takeLast();
            executionCostEnd(data);
            const uint32_t parentBegin = parentEntryBegin();
            if (ControlType::isIf(data.controlData)) {
                WASM_TRY_ADD_TO_CONTEXT(addElseToUnreachable(data.controlData));
                m_expressionStack.shrink(m_currentStackBegin);
                m_expressionStack.append(data.elseBlockStack.span());
                WASM_FAIL_IF_HELPER_FAILS(endBlockAndCheckResultTypes(pc, data));
            } else {
                m_expressionStack.shrink(m_currentStackBegin);
                const auto& sig = data.controlData.signature();
                for (unsigned i = 0; i < sig.returnCount(); ++i)
                    m_expressionStack.constructAndAppend(sig.returnType(i), Context::emptyExpression());
                auto enclosedStack = m_expressionStack.mutableSpan().subspan(parentBegin);
                WASM_TRY_ADD_TO_CONTEXT(addEndToUnreachable(data, enclosedStack));
            }

            m_currentStackBegin = parentBegin;
            if (!ControlType::isTopLevel(data.controlData))
                resetLocalInitStackToHeight(data.localInitStackHeight);
        }
        m_unreachableBlocks--;
        return { };
    }

    case Try:
    case Loop:
    case If:
    case Block: {
        m_unreachableBlocks++;
        BlockSignature unused;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, unused), "can't get inline type for "_s, opcode, " in unreachable context"_s);
        return { };
    }

    case BrTable: {
        uint32_t numberOfTargets;
        uint32_t unused;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, numberOfTargets), "can't get the number of targets for br_table in unreachable context"_s);
        WASM_FUNCTION_PARSER_FAIL_IF(numberOfTargets == std::numeric_limits<uint32_t>::max(), "br_table's number of targets is too big "_s, numberOfTargets);

        for (uint32_t i = 0; i < numberOfTargets; ++i)
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get "_s, i, "th target for br_table in unreachable context"_s);

        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get default target for br_table in unreachable context"_s);
        return { };
    }

    case TryTable: {
        m_unreachableBlocks++;

        BlockSignature unused;
        uint32_t numberOfCatches;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseBlockSignatureAndNotifySIMDUseIfNeeded(pc, unused), "can't get try_table's signature in unreachable context"_s);
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, numberOfCatches), "can't get the number of catch statements for try_table in unreachable context"_s);

        for (uint32_t i = 0; i < numberOfCatches; ++i) {
            uint8_t catchOpcode = 0;
            uint32_t unusedTag;
            uint32_t unusedLabel;

            WASM_FUNCTION_PARSER_FAIL_IF(!parseUInt8(pc, catchOpcode), "can't get catch opcode for try_table in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(catchOpcode > 0x03, "invalid catch opcode for try_table in unreachable context"_s);
            if (catchOpcode < 2)
                WASM_FUNCTION_PARSER_FAIL_IF(!parseExceptionIndex(pc, unusedTag), "invalid exception tag for try_table in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unusedLabel), "invalid destination label for try_table in unreachable context"_s);
        }
        return { };
    }

    case TailCallIndirect:
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmTailCalls(), "wasm tail calls are not enabled"_s);
        [[fallthrough]];
    case CallIndirect: {
        uint32_t signatureIndex;
        uint32_t tableIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseCallIndirectImmediates(pc, signatureIndex, tableIndex));
        return { };
    }

    case TailCallRef:
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmTailCalls(), "wasm tail calls are not enabled"_s);
        [[fallthrough]];
    case CallRef: {
        uint32_t unused;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't call_ref's signature index in unreachable context"_s);
        return { };
    }

    case F32Const: {
        uint32_t unused;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseUInt32(pc, unused), "can't parse 32-bit floating-point constant"_s);
        return { };
    }

    case F64Const: {
        uint64_t constant;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseUInt64(pc, constant), "can't parse 64-bit floating-point constant"_s);
        return { };
    }

    // two immediate cases
    FOR_EACH_WASM_MEMORY_LOAD_OP(CREATE_CASE)
    FOR_EACH_WASM_MEMORY_STORE_OP(CREATE_CASE) {
        WASM_FUNCTION_PARSER_FAIL_IF(!m_info.memoryCount(), "load/store instruction without memory"_s);
        uint32_t alignment;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get first immediate for "_s, opcode, " in unreachable context"_s);
        uint8_t memoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
        WASM_FUNCTION_PARSER_FAIL_IF(alignment > memoryLog2Alignment(opcode), "byte alignment "_s, 1ull << alignment, " exceeds "_s, opcode, "'s natural alignment "_s, 1ull << memoryLog2Alignment(opcode));
        uint64_t unusedOffset;
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, unusedOffset));
        return { };
    }

    case GetLocal: {
        uint32_t index;
        WASM_FAIL_IF_HELPER_FAILS(parseIndexForLocal(pc, index));
        WASM_FAIL_IF_HELPER_FAILS(checkLocalInitialized(index));
        return { };
    }

    case SetLocal:
    case TeeLocal: {
        uint32_t index;
        WASM_FAIL_IF_HELPER_FAILS(parseIndexForLocal(pc, index));
        pushLocalInitialized(index);
        return { };
    }

    case GetGlobal:
    case SetGlobal: {
        uint32_t index;
        WASM_FAIL_IF_HELPER_FAILS(parseIndexForGlobal(pc, index));
        return { };
    }

    case TailCall:
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmTailCalls(), "wasm tail calls are not enabled"_s);
        [[fallthrough]];
    case Call: {
        FunctionSpaceIndex functionIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseFunctionIndex(pc, functionIndex));
        return { };
    }

    case Rethrow: {
        uint32_t target;
        WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target));

        ControlType& data = m_controlStack[m_controlStack.size() - 1 - target].controlData;
        WASM_VALIDATOR_FAIL_IF(!ControlType::isAnyCatch(data), "rethrow doesn't refer to a catch block"_s);
        return { };
    }

    case Br:
    case BrIf: {
        uint32_t target;
        WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target, m_unreachableBlocks));
        return { };
    }

    case Throw: {
        uint32_t exceptionIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseExceptionIndex(pc, exceptionIndex));

        return { };
    }

    case ThrowRef: {
        return { };
    }

    case I32Const: {
        int32_t unused;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarInt32(pc, unused), "can't get immediate for "_s, opcode, " in unreachable context"_s);
        return { };
    }

    case I64Const: {
        int64_t unused;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarInt64(pc, unused), "can't get immediate for "_s, opcode, " in unreachable context"_s);
        return { };
    }

    case Ext1: {
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, currentInstruction().extendedOpcode), "can't parse extended 0xfc opcode"_s);
        m_context.at(pc).willParseExtendedOpcode();

        switch (static_cast<Ext1OpType>(currentInstruction().extendedOpcode)) {
        case Ext1OpType::TableInit: {
            TableInitImmediates immediates;
            WASM_FAIL_IF_HELPER_FAILS(parseTableInitImmediates(pc, immediates));
            return { };
        }
        case Ext1OpType::ElemDrop: {
            unsigned elementIndex;
            WASM_FAIL_IF_HELPER_FAILS(parseElementIndex(pc, elementIndex));
            return { };
        }
        case Ext1OpType::TableSize:
        case Ext1OpType::TableGrow:
        case Ext1OpType::TableFill: {
            unsigned tableIndex;
            WASM_FAIL_IF_HELPER_FAILS(parseTableIndex(pc, tableIndex));
            return { };
        }
        case Ext1OpType::TableCopy: {
            TableCopyImmediates immediates;
            WASM_FAIL_IF_HELPER_FAILS(parseTableCopyImmediates(pc, immediates));
            return { };
        }
        case Ext1OpType::MemoryFill: {
            uint8_t memoryIndex;
            WASM_FAIL_IF_HELPER_FAILS(parseMemoryFillImmediate(pc, memoryIndex));
            return { };
        }
        case Ext1OpType::MemoryCopy: {
            uint8_t dstMemoryIndex, srcMemoryIndex;
            WASM_FAIL_IF_HELPER_FAILS(parseMemoryCopyImmediates(pc, dstMemoryIndex, srcMemoryIndex));
            return { };
        }
        case Ext1OpType::MemoryInit: {
            MemoryInitImmediates immediates;
            WASM_FAIL_IF_HELPER_FAILS(parseMemoryInitImmediates(pc, immediates));
            return { };
        }
        case Ext1OpType::DataDrop: {
            unsigned dataSegmentIndex;
            WASM_FAIL_IF_HELPER_FAILS(parseDataSegmentIndex(pc, dataSegmentIndex));
            return { };
        }
#define CREATE_EXT1_CASE(name, ...) case Ext1OpType::name:
        FOR_EACH_WASM_TRUNC_SATURATED_OP(CREATE_EXT1_CASE)
        FOR_EACH_WASM_WIDE_ARITHMETIC_OP(CREATE_EXT1_CASE)
            return { };
#undef CREATE_EXT1_CASE
        default:
            WASM_FUNCTION_PARSER_FAIL_IF(true, "invalid extended 0xfc op "_s, currentInstruction().extendedOpcode);
            break;
        }

        return { };
    }

    case AnnotatedSelect: {
        AnnotatedSelectImmediates immediates;
        WASM_FAIL_IF_HELPER_FAILS(parseAnnotatedSelectImmediates(pc, immediates));
        return { };
    }

    case TableGet:
    case TableSet: {
        unsigned tableIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseTableIndex(pc, tableIndex));
        return { };
    }

    case RefIsNull: {
        return { };
    }

    case RefNull: {
        int32_t unused;
        WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, unused), "can't get heap type for "_s, opcode, " in unreachable context"_s);
        return { };
    }

    case RefFunc: {
        FunctionSpaceIndex index;
        WASM_FAIL_IF_HELPER_FAILS(parseFunctionIndex(pc, index));
        // Function references don't need to be declared in constant expression contexts.
        if constexpr (!std::is_same<Context, ConstExprGenerator>())
            WASM_VALIDATOR_FAIL_IF(!m_info.isDeclaredFunction(index), "ref.func index "_s, index, " isn't declared"_s);
        return { };
    }

    case RefAsNonNull:
    case RefEq: {
        return { };
    }

    case BrOnNull:
    case BrOnNonNull: {
        uint32_t target;
        WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, target, m_unreachableBlocks));
        return { };
    }

    case ExtGC: {
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, currentInstruction().extendedOpcode), "can't parse extended GC opcode"_s);
        m_context.at(pc).willParseExtendedOpcode();

        ExtGCOpType op = static_cast<ExtGCOpType>(currentInstruction().extendedOpcode);
#if ENABLE(WEBASSEMBLY_OMGJIT)
        if (Options::dumpWasmOpcodeStatistics()) [[unlikely]]
            WasmOpcodeCounter::singleton().increment(op);
#endif

        switch (op) {
        case ExtGCOpType::RefI31:
        case ExtGCOpType::I31GetS:
        case ExtGCOpType::I31GetU:
            return { };
        case ExtGCOpType::ArrayNew: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.new in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayNewDefault: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.new_default in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayNewFixed: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.new_fixed in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get argument count for array.new_fixed in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayNewData: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.new_data in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get data segment index for array.new_data in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayNewElem: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.new_elem in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get elements segment index for array.new_elem in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayGet: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.get in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayGetS: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.get_s in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayGetU: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.get_u in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArraySet: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.set in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayLen:
            return { };
        case ExtGCOpType::ArrayFill: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get type index immediate for array.fill in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayCopy: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get first type index immediate for array.copy in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get second type index immediate for array.copy in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayInitElem: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get first type index immediate for array.init_elem in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get second type index immediate for array.init_elem in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::ArrayInitData: {
            uint32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get first type index immediate for array.init_data in unreachable context"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, unused), "can't get second type index immediate for array.init_data in unreachable context"_s);
            return { };
        }
        case ExtGCOpType::StructNew: {
            TypeSignatureIndex unused;
            WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndex(pc, unused, "struct.new"_s));
            return { };
        }
        case ExtGCOpType::StructNewDefault: {
            TypeSignatureIndex unused;
            WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndex(pc, unused, "struct.new_default"_s));
            return { };
        }
        case ExtGCOpType::StructGet: {
            StructTypeIndexAndFieldIndex unused;
            WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndexAndFieldIndex(pc, unused, "struct.get"_s));
            return { };
        }
        case ExtGCOpType::StructGetS: {
            StructTypeIndexAndFieldIndex unused;
            WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndexAndFieldIndex(pc, unused, "struct.get_s"_s));
            return { };
        }
        case ExtGCOpType::StructGetU: {
            StructTypeIndexAndFieldIndex unused;
            WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndexAndFieldIndex(pc, unused, "struct.get_u"_s));
            return { };
        }
        case ExtGCOpType::StructSet: {
            StructTypeIndexAndFieldIndex unused;
            WASM_FAIL_IF_HELPER_FAILS(parseStructTypeIndexAndFieldIndex(pc, unused, "struct.set"_s));
            return { };
        }
        case ExtGCOpType::RefTest:
        case ExtGCOpType::RefTestNull:
        case ExtGCOpType::RefCast:
        case ExtGCOpType::RefCastNull: {
            auto opName = op == ExtGCOpType::RefCast || op == ExtGCOpType::RefCastNull ? "ref.cast"_s : "ref.test"_s;
            int32_t unused;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, unused), "can't get heap type for "_s, opName);
            return { };
        }
        case ExtGCOpType::BrOnCast:
        case ExtGCOpType::BrOnCastFail: {
            auto opName = op == ExtGCOpType::BrOnCast ? "br_on_cast"_s : "br_on_cast_fail"_s;
            uint8_t flags;
            WASM_VALIDATOR_FAIL_IF(!parseUInt8(pc, flags), "can't get flags byte for "_s, opName);
            WASM_VALIDATOR_FAIL_IF(flags & 0xFC, "reserved bits set in flags byte for "_s, opName);
            bool hasNull1 = flags & 0x1;
            bool hasNull2 = flags & 0x2;

            uint32_t unused;
            WASM_FAIL_IF_HELPER_FAILS(parseBranchTarget(pc, unused, m_unreachableBlocks));

            int32_t heapType1, heapType2;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, heapType1), "can't get first heap type for "_s, opName);
            WASM_FUNCTION_PARSER_FAIL_IF(!parseHeapType(pc, m_info, heapType2), "can't get second heap type for "_s, opName);

            TypeIndex typeIndex1, typeIndex2;
            if (isTypeIndexHeapType(heapType1))
                typeIndex1 = m_info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(heapType1)).asTypeIndex();
            else
                typeIndex1 = typeIndexFromTypeKind(static_cast<TypeKind>(heapType1));

            if (isTypeIndexHeapType(heapType2))
                typeIndex2 = m_info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(heapType2)).asTypeIndex();
            else
                typeIndex2 = typeIndexFromTypeKind(static_cast<TypeKind>(heapType2));

            WASM_VALIDATOR_FAIL_IF(!isSubtype(Type { hasNull2 ? TypeKind::RefNull : TypeKind::Ref, typeIndex2 }, Type { hasNull1 ? TypeKind::RefNull : TypeKind::Ref, typeIndex1 }), "target heaptype was not a subtype of source heaptype for "_s, opName);
            return { };
        }
        case ExtGCOpType::AnyConvertExtern:
        case ExtGCOpType::ExternConvertAny:
            return { };
        default:
            WASM_FUNCTION_PARSER_FAIL_IF(true, "invalid extended GC op "_s, currentInstruction().extendedOpcode);
            break;
        }

        return { };
    }

    case GrowMemory:
    case CurrentMemory: {
        WASM_FUNCTION_PARSER_FAIL_IF(!m_info.memoryCount(), "grow_memory/current_memory is only valid if a memory is defined or imported"_s);
        uint8_t memoryIndex;
        WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndex(pc, memoryIndex));
        return { };
    }

#define CREATE_ATOMIC_CASE(name, ...) case ExtAtomicOpType::name:
    case ExtAtomic: {
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, currentInstruction().extendedOpcode), "can't parse atomic extended opcode"_s);
        m_context.at(pc).willParseExtendedOpcode();

        ExtAtomicOpType op = static_cast<ExtAtomicOpType>(currentInstruction().extendedOpcode);
        switch (op) {
        FOR_EACH_WASM_EXT_ATOMIC_LOAD_OP(CREATE_ATOMIC_CASE)
        FOR_EACH_WASM_EXT_ATOMIC_STORE_OP(CREATE_ATOMIC_CASE)
        FOR_EACH_WASM_EXT_ATOMIC_BINARY_RMW_OP(CREATE_ATOMIC_CASE)
        case ExtAtomicOpType::MemoryAtomicWait64:
        case ExtAtomicOpType::MemoryAtomicWait32:
        case ExtAtomicOpType::MemoryAtomicNotify:
        case ExtAtomicOpType::I32AtomicRmw8CmpxchgU:
        case ExtAtomicOpType::I32AtomicRmw16CmpxchgU:
        case ExtAtomicOpType::I32AtomicRmwCmpxchg:
        case ExtAtomicOpType::I64AtomicRmw8CmpxchgU:
        case ExtAtomicOpType::I64AtomicRmw16CmpxchgU:
        case ExtAtomicOpType::I64AtomicRmw32CmpxchgU:
        case ExtAtomicOpType::I64AtomicRmwCmpxchg:
        {
            WASM_VALIDATOR_FAIL_IF(!m_info.memoryCount(), "atomic instruction without memory"_s);
            uint32_t alignment;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, alignment), "can't get load alignment"_s);
            uint8_t memoryIndex;
            WASM_FAIL_IF_HELPER_FAILS(parseMemoryIndexAndFixupAlignment(pc, alignment, memoryIndex));
            WASM_FUNCTION_PARSER_FAIL_IF(alignment != memoryLog2Alignment(op), "byte alignment "_s, 1ull << alignment, " does not match against atomic op's natural alignment "_s, 1ull << memoryLog2Alignment(op));
            uint64_t unusedOffset;
            WASM_FAIL_IF_HELPER_FAILS(parseMemoryOffset(pc, memoryIndex, unusedOffset));
            break;
        }
        case ExtAtomicOpType::AtomicFence: {
            uint8_t flags;
            WASM_FUNCTION_PARSER_FAIL_IF(!parseUInt8(pc, flags), "can't get flags"_s);
            WASM_FUNCTION_PARSER_FAIL_IF(flags != 0x0, "flags should be 0x0 but got "_s, flags);
            break;
        }
        default:
            WASM_FUNCTION_PARSER_FAIL_IF(true, "invalid extended atomic op "_s, currentInstruction().extendedOpcode);
            break;
        }

        return { };
    }
#undef CREATE_ATOMIC_CASE

#if ENABLE(B3_JIT)
    case ExtSIMD: {
        WASM_FUNCTION_PARSER_FAIL_IF(!Options::useWasmSIMD(), "wasm-simd is not enabled"_s);
        m_context.at(pc).notifyFunctionUsesSIMD();
        WASM_FUNCTION_PARSER_FAIL_IF(!parseVarUInt32(pc, currentInstruction().extendedOpcode), "can't parse wasm extended opcode"_s);
        m_context.at(pc).willParseExtendedOpcode();

        constexpr bool isReachable = false;

        ExtSIMDOpType op = static_cast<ExtSIMDOpType>(currentInstruction().extendedOpcode);
        switch (op) {
#define CREATE_SIMD_CASE(name, _, laneOp, lane, signMode) case ExtSIMDOpType::name: return simd<isReachable>(pc, SIMDLaneOperation::laneOp, lane, signMode);
            FOR_EACH_WASM_EXT_SIMD_GENERAL_OP(CREATE_SIMD_CASE)
#undef CREATE_SIMD_CASE
#define CREATE_SIMD_CASE(name, _, laneOp, lane, signMode, relArg) case ExtSIMDOpType::name: return simd<isReachable>(pc, SIMDLaneOperation::laneOp, lane, signMode, relArg);
            FOR_EACH_WASM_EXT_SIMD_REL_OP(CREATE_SIMD_CASE)
#undef CREATE_SIMD_CASE
        default:
            WASM_FUNCTION_PARSER_FAIL_IF(true, "invalid extended simd op "_s, currentInstruction().extendedOpcode);
            break;
        }
        return { };
    }
#else
    case ExtSIMD:
        WASM_FUNCTION_PARSER_FAIL_IF(true, "wasm-simd is not supported"_s);
        return { };
#endif

    // no immediate cases
    FOR_EACH_WASM_BINARY_OP(CREATE_CASE)
    FOR_EACH_WASM_UNARY_OP(CREATE_CASE)
    case Unreachable:
    case Nop:
    case Return:
    case Select:
    case Drop: {
        return { };
    }
    }
#undef CREATE_CASE
    RELEASE_ASSERT_NOT_REACHED();
}

} // namespace JSC::Wasm

#undef WASM_PARSER_PRESERVE_NONE
#undef WASM_FUNCTION_PARSER_FAIL_IF
#undef WASM_FUNCTION_ALLOCATOR_FAIL_IF
#undef WASM_TRY_POP_EXPRESSION_STACK_INTO
#undef WASM_HANDLER_PARSER_FAIL_IF
#undef WASM_HANDLER_VALIDATOR_FAIL_IF
#undef WASM_HANDLER_TRY_POP_EXPRESSION_STACK_INTO
#undef WASM_HANDLER_TRY_PEEK_EXPRESSION_STACK_INTO
#undef WASM_HANDLER_FAIL_IF_HELPER_FAILS
#undef WASM_HANDLER_TRY_ADD_TO_CONTEXT
#undef WASM_TRY_ADD_TO_CONTEXT
#undef WASM_VALIDATOR_FAIL_IF
#undef WASM_DISPATCH_NEXT
#undef WASM_DISPATCH_UNREACHABLE

#endif // ENABLE(WEBASSEMBLY)
