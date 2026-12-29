/*
 * Copyright (C) 2008-2024 Apple Inc. All rights reserved.
 * Copyright (C) 2008 Cameron Zwarich <cwzwarich@uwaterloo.ca>
 * Copyright (C) 2012 Igalia, S.L.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "AOTRemovableFeature.h"
#include "BytecodeStructs.h"
#include "CodeBlock.h"
#include "Instruction.h"
#include "Interpreter.h"
#include "JSAsyncFunctionGenerator.h"
#include "JSAsyncGenerator.h"
#include "JSBigInt.h"
#include "JSGenerator.h"
#include "JSTemplateObjectDescriptor.h"
#include "Label.h"
#include "LabelScope.h"
#include "LinkTimeConstant.h"
#include "Nodes.h"
#include "ParserError.h"
#include "ProfileTypeBytecodeFlag.h"
#include "RegisterID.h"
#include "StaticPropertyAnalyzer.h"
#include "SymbolTable.h"
#include "UnlinkedCodeBlock.h"
#include "UnlinkedCodeBlockGenerator.h"
#include <functional>
#include <wtf/Box.h>
#include <wtf/CheckedArithmetic.h>
#include <wtf/HashFunctions.h>
#include <wtf/SegmentedVector.h>
#include <wtf/SetForScope.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/Vector.h>

namespace JSC {

    class JSCellButterfly;
    class Identifier;
    class ForInContext;
    class UnlinkedEvalCodeBlock;
    class UnlinkedModuleProgramCodeBlock;
    class UnlinkedProgramCodeBlock;

    enum ExpectedFunction {
        NoExpectedFunction,
        ExpectObjectConstructor,
        ExpectArrayConstructor
    };

    enum class EmitAwait : bool { No, Yes };

    enum class DebuggableCall : bool { No, Yes };
    enum class ThisResolutionType { Local, Scoped };
    enum class InvalidPrototypeMode : uint8_t { Throw, Ignore };
    enum class LinkTimeConstant : int32_t;
    
    class CallArguments {
    public:
        CallArguments(BytecodeGenerator&, ArgumentsNode*, unsigned additionalArguments = 0);

        RegisterID* thisRegister() { return m_argv[0].get(); }
        RegisterID* argumentRegister(unsigned i) { return m_argv[i + 1].get(); }
        unsigned stackOffset() { return -m_argv[0]->index() + CallFrame::headerSizeInRegisters; }
        unsigned argumentCountIncludingThis() { return m_argv.size(); }
        ArgumentsNode* argumentsNode() { return m_argumentsNode; }

    private:
        ArgumentsNode* m_argumentsNode;
        std::span<RefPtr<RegisterID>> m_argv;
        Vector<RefPtr<RegisterID>, 8, UnsafeVectorOverflow> m_allocatedRegisters;
    };

    class Variable {
    public:
        enum VariableKind { NormalVariable, SpecialVariable };

        Variable() = default;

        Variable(UniquedStringImpl* uid)
            : m_ident(uid)
            , m_local(nullptr)
            , m_attributes(0)
            , m_kind(NormalVariable) // This is somewhat meaningless here for this kind of Variable.
            , m_symbolTableConstantIndex(0) // This is meaningless here for this kind of Variable.
            , m_isLexicallyScoped(false)
        {
        }

        Variable(UniquedStringImpl* uid, VarOffset offset, RegisterID* local, unsigned attributes, VariableKind kind, int symbolTableConstantIndex, bool isLexicallyScoped)
            : m_ident(uid)
            , m_offset(offset)
            , m_local(local)
            , m_attributes(attributes)
            , m_kind(kind)
            , m_symbolTableConstantIndex(symbolTableConstantIndex)
            , m_isLexicallyScoped(isLexicallyScoped)
        {
        }

        // If it's unset, then it is a non-locally-scoped variable. If it is set, then it could be
        // a stack variable, a scoped variable in a local scope, or a variable captured in the
        // direct arguments object.
        bool isResolved() const { return !!m_offset; }
        int symbolTableConstantIndex() const { ASSERT(isResolved() && !isSpecial()); return m_symbolTableConstantIndex; }

        UniquedStringImpl* ident() const { return m_ident; }

        VarOffset offset() const { return m_offset; }
        bool isLocal() const { return m_offset.isStack(); }
        RegisterID* local() const { return m_local; }

        bool isReadOnly() const { return m_attributes & PropertyAttribute::ReadOnly; }
        bool isSpecial() const { return m_kind != NormalVariable; }
        bool isConst() const { return isReadOnly() && m_isLexicallyScoped; }
        void setIsReadOnly() { m_attributes |= PropertyAttribute::ReadOnly; }

        void dump(PrintStream&) const;

        friend bool operator==(const Variable&, const Variable&) = default;

    private:
        RefPtr<UniquedStringImpl> m_ident;
        VarOffset m_offset { };
        RegisterID* m_local { nullptr };
        unsigned m_attributes { 0 };
        VariableKind m_kind { NormalVariable };
        int m_symbolTableConstantIndex { 0 }; // This is meaningless here for this default NormalVariable kind of Variable.
        bool m_isLexicallyScoped { false };
    };

    // https://tc39.github.io/ecma262/#sec-completion-record-specification-type
    //
    // For the Break and Continue cases, instead of using the Break and Continue enum values
    // below, we use the unique jumpID of the break and continue statement as the encoding
    // for the CompletionType value. emitFinallyCompletion() uses this jumpID value later
    // to determine the appropriate jump target to jump to after executing the relevant finally
    // blocks. The jumpID is computed as:
    //     jumpID = bytecodeOffset (of the break/continue node) + CompletionType::NumberOfTypes.
    // Hence, there won't be any collision between jumpIDs and CompletionType enums.
    enum class CompletionType : int {
        Normal,
        Throw,
        Return,
        NumberOfTypes
    };

    inline CompletionType bytecodeOffsetToJumpID(unsigned offset)
    {
        int jumpIDAsInt = offset + static_cast<int>(CompletionType::NumberOfTypes);
        ASSERT(jumpIDAsInt >= static_cast<int>(CompletionType::NumberOfTypes));
        return static_cast<CompletionType>(jumpIDAsInt);
    }

    struct FinallyJump {
        FinallyJump(CompletionType jumpID, int targetLexicalScopeIndex, Label& targetLabel)
            : jumpID(jumpID)
            , targetLexicalScopeIndex(targetLexicalScopeIndex)
            , targetLabel(targetLabel)
        { }

        CompletionType jumpID;
        int targetLexicalScopeIndex;
        Ref<Label> targetLabel;
    };

    class FinallyContext {
    public:
        FinallyContext() { }
        FinallyContext(BytecodeGenerator&, Label& finallyLabel);

        FinallyContext* outerContext() const { return m_outerContext; }
        Label* finallyLabel() const { return m_finallyLabel; }

        RegisterID* completionTypeRegister() const { return m_completionRecord.typeRegister.get(); }
        RegisterID* completionValueRegister() const { return m_completionRecord.valueRegister.get(); }

        uint32_t numberOfBreaksOrContinues() const { return m_numberOfBreaksOrContinues; }
        void incNumberOfBreaksOrContinues() { m_numberOfBreaksOrContinues++; }

        bool handlesReturns() const { return m_handlesReturns; }
        void setHandlesReturns() { m_handlesReturns = true; }

        void registerJump(CompletionType jumpID, int lexicalScopeIndex, Label& targetLabel)
        {
            m_jumps.append(FinallyJump(jumpID, lexicalScopeIndex, targetLabel));
        }

        size_t numberOfJumps() const { return m_jumps.size(); }
        FinallyJump& jumps(size_t i) { return m_jumps[i]; }
        unsigned localScopeCountBeforeTry() const { return m_localScopeCountBeforeTry; }

    private:
        FinallyContext* m_outerContext { nullptr };
        Label* m_finallyLabel { nullptr };
        unsigned m_localScopeCountBeforeTry { 0 };
        Checked<uint32_t, WTF::CrashOnOverflow> m_numberOfBreaksOrContinues;
        bool m_handlesReturns { false };
        Vector<FinallyJump> m_jumps;
        struct {
            RefPtr<RegisterID> typeRegister;
            RefPtr<RegisterID> valueRegister;
        } m_completionRecord;
    };

    struct ControlFlowScope {
        typedef uint8_t Type;
        enum {
            Label,
            Finally
        };
        ControlFlowScope(Type type, int lexicalScopeIndex, FinallyContext* finallyContext = nullptr)
            : type(type)
            , lexicalScopeIndex(lexicalScopeIndex)
            , finallyContext(finallyContext)
        { }

        bool isLabelScope() const { return type == Label; }
        bool isFinallyScope() const { return type == Finally; }

        Type type;
        int lexicalScopeIndex;
        FinallyContext* finallyContext;
    };

    class ForInContext : public RefCounted<ForInContext> {
        WTF_MAKE_TZONE_ALLOCATED(ForInContext);
        WTF_MAKE_NONCOPYABLE(ForInContext);
    public:
        using GetInst = std::tuple<unsigned, int>;
        using PutInst = GetInst;
        using InInst = GetInst;
        using HasOwnPropertyJumpInst = std::tuple<unsigned, unsigned>;

        bool isValid() const { return m_isValid; }
        void invalidate() { m_isValid = false; }

        RegisterID* local() const { return m_localRegister.get(); }
        RegisterID* propertyName() const { return m_propertyName.get(); }
        RegisterID* propertyOffset() const LIFETIME_BOUND { return m_propertyOffset.get(); }
        RegisterID* enumerator() const LIFETIME_BOUND { return m_enumerator.get(); }
        RegisterID* mode() const LIFETIME_BOUND { return m_mode.get(); }
        const std::optional<Variable>& baseVariable() const LIFETIME_BOUND { return m_baseVariable; }

        void addGetInst(unsigned instIndex, int propertyRegIndex)
        {
            m_getInsts.append(GetInst { instIndex, propertyRegIndex });
        }

        void addPutInst(unsigned instIndex, int propertyRegIndex)
        {
            m_putInsts.append(PutInst { instIndex, propertyRegIndex });
        }

        void addInInst(unsigned instIndex, int propertyRegIndex)
        {
            m_inInsts.append(InInst { instIndex, propertyRegIndex });
        }

        void addHasOwnPropertyJump(unsigned branchInstIndex, unsigned genericPathTarget)
        {
            m_hasOwnPropertyJumpInsts.append(HasOwnPropertyJumpInst { branchInstIndex, genericPathTarget });
        }

        ForInContext(RegisterID* localRegister, RegisterID* propertyName, RegisterID* propertyOffset, RegisterID* enumerator, RegisterID* mode, std::optional<Variable> baseVariable, unsigned bodyBytecodeStartOffset)
            : m_localRegister(localRegister)
            , m_propertyName(propertyName)
            , m_propertyOffset(propertyOffset)
            , m_enumerator(enumerator)
            , m_mode(mode)
            , m_baseVariable(baseVariable)
            , m_bodyBytecodeStartOffset(bodyBytecodeStartOffset)
        { }

        unsigned bodyBytecodeStartOffset() const { return m_bodyBytecodeStartOffset; }

        void finalize(BytecodeGenerator&, UnlinkedCodeBlockGenerator*, unsigned bodyBytecodeEndOffset);

    private:
        const RefPtr<RegisterID> m_localRegister;
        const RefPtr<RegisterID> m_propertyName;
        const RefPtr<RegisterID> m_propertyOffset;
        const RefPtr<RegisterID> m_enumerator;
        const RefPtr<RegisterID> m_mode;
        std::optional<Variable> m_baseVariable;
        bool m_isValid { true };
        unsigned m_bodyBytecodeStartOffset;
        Vector<InInst> m_inInsts;
        Vector<GetInst> m_getInsts;
        Vector<PutInst> m_putInsts;
        Vector<HasOwnPropertyJumpInst> m_hasOwnPropertyJumpInsts;
    };

    struct TryData {
        Ref<Label> target;
        HandlerType handlerType;
        unsigned localScopeCountBeforeTry { 0 };
        bool scopeRegisterMayBeClobbered { false };
    };

    struct TryContext {
        Ref<Label> start;
        TryData* tryData;
    };

    struct TryRange {
        Ref<Label> start;
        Ref<Label> end;
        TryData* tryData;
    };

    struct UsingSlot {
        RefPtr<RegisterID> value;
        RefPtr<RegisterID> method;
        RefPtr<RegisterID> reached;
        bool isAsync { false };
    };

    struct UsingScope {
        Vector<UsingSlot> slots;
        unsigned nextSlot { 0 };
        bool hasAwaitUsing { false };
    };

    // One character early, on whatever is before the expression: the basic block of an arrow function's own code starts at
    // the expression, and two basic blocks with the same range share a counter.
    inline int startOffsetOfBasicBlock(ExpressionNode* node)
    {
        return node->startOffset() - 1;
    }

    class BytecodeGenerator {
        WTF_MAKE_TZONE_ALLOCATED(BytecodeGenerator);
        WTF_MAKE_NONCOPYABLE(BytecodeGenerator);

        friend class FinallyContext;
        friend class BytecodeOptimizerAccess;
        friend class ForInContext;
        friend class Label;
        friend class StrictModeScope;

        template <typename OldOpType, typename NewOpType, typename TupleType>
        friend void rewriteOp(BytecodeGenerator&, TupleType&);

    public:
        typedef DeclarationStacks::FunctionStack FunctionStack;

        BytecodeGenerator(VM&, ProgramNode*, UnlinkedProgramCodeBlock*, OptionSet<CodeGenerationMode>, const RefPtr<TDZEnvironmentLink>&, const FixedVector<Identifier>*, const PrivateNameEnvironment*, OptimizeBytecode, RefPtr<DeclaredNamesLink>&& parentDeclaredNames);
        BytecodeGenerator(VM&, FunctionNode*, UnlinkedFunctionCodeBlock*, OptionSet<CodeGenerationMode>, const RefPtr<TDZEnvironmentLink>&, const FixedVector<Identifier>*, const PrivateNameEnvironment*, OptimizeBytecode, RefPtr<DeclaredNamesLink>&& parentDeclaredNames);
        BytecodeGenerator(VM&, EvalNode*, UnlinkedEvalCodeBlock*, OptionSet<CodeGenerationMode>, const RefPtr<TDZEnvironmentLink>&, const FixedVector<Identifier>*, const PrivateNameEnvironment*, OptimizeBytecode, RefPtr<DeclaredNamesLink>&& parentDeclaredNames);
        BytecodeGenerator(VM&, ModuleProgramNode*, UnlinkedModuleProgramCodeBlock*, OptionSet<CodeGenerationMode>, const RefPtr<TDZEnvironmentLink>&, const FixedVector<Identifier>*, const PrivateNameEnvironment*, OptimizeBytecode, RefPtr<DeclaredNamesLink>&& parentDeclaredNames);

        ~BytecodeGenerator();
        
        VM& vm() const { return m_vm; }
        ParserArena& parserArena() const LIFETIME_BOUND { return m_scopeNode->parserArena(); }

        bool isConstructor() const { return m_codeBlock->isConstructor(); }
        bool allowsTailCallOptimization() const { return m_allowTailCallOptimization; }
        DerivedContextType derivedContextType() const { return m_derivedContextType; }
        bool usesArrowFunction() const { return m_scopeNode->usesArrowFunction(); }
        bool needsToUpdateArrowFunctionContext() const { return m_needsToUpdateArrowFunctionContext; }
        bool usesEval() const { return m_scopeNode->usesEval(); }
        bool usesThis() const { return m_scopeNode->usesThis(); }
        bool isFunctionNode() const { return m_scopeNode->isFunctionNode(); }
        bool hasShadowsArgumentsCodeFeature() const { return m_scopeNode->hasShadowsArgumentsFeature(); }
        bool isAsyncFunctionWithoutAwait() const { return m_scopeNode->isAsyncFunctionWithoutAwait(); }
        LexicallyScopedFeatures lexicallyScopedFeatures() const { return m_scopeNode->lexicallyScopedFeatures(); }
        PrivateBrandRequirement privateBrandRequirement() const { return m_codeBlock->privateBrandRequirement(); }
        ConstructorKind constructorKind() const { return m_codeBlock->constructorKind(); }
        SuperBinding superBinding() const { return m_codeBlock->superBinding(); }
        JSParserScriptMode scriptMode() const { return m_codeBlock->scriptMode(); }
        NeedsClassFieldInitializer needsClassFieldInitializer() const { return m_codeBlock->needsClassFieldInitializer(); }

        template<typename Node, typename UnlinkedCodeBlock>
        NEVER_INLINE static ParserError generate(VM& vm, Node* node, const SourceCode& sourceCode, UnlinkedCodeBlock* unlinkedCodeBlock, OptionSet<CodeGenerationMode> codeGenerationMode, const RefPtr<TDZEnvironmentLink>& parentScopeTDZVariables, const FixedVector<Identifier>* generatorOrAsyncWrapperFunctionParameterNames, const PrivateNameEnvironment* privateNameEnvironment, OptimizeBytecode optimize = OptimizeBytecode::No, RefPtr<DeclaredNamesLink> parentDeclaredNames = nullptr)
        {
            JSC_REMOVABLE_DEFINITION(Interpreter, &BytecodeGenerator::generate<Node, UnlinkedCodeBlock>);
            MonotonicTime before;
            if (Options::reportBytecodeCompileTimes()) [[unlikely]]
                before = MonotonicTime::now();

            DeferGC deferGC(vm);
            auto bytecodeGenerator = makeUnique<BytecodeGenerator>(vm, node, unlinkedCodeBlock, codeGenerationMode, parentScopeTDZVariables, generatorOrAsyncWrapperFunctionParameterNames, privateNameEnvironment, optimize, WTF::move(parentDeclaredNames));
            unsigned size;
            auto result = bytecodeGenerator->generate(size);

            if (Options::reportBytecodeCompileTimes()) [[unlikely]] {
                MonotonicTime after = MonotonicTime::now();
                dataLogLn(result.isValid() ? "Failed to compile #" : "Compiled #", CodeBlockHash(sourceCode, unlinkedCodeBlock->isConstructor() ? CodeSpecializationKind::CodeForConstruct : CodeSpecializationKind::CodeForCall), " into bytecode ", size, " instructions in ", (after - before).milliseconds(), " ms.");
            }
            return result;
        }

        bool isArgumentNumber(UniquedStringImpl*, int);

        Variable variable(UniquedStringImpl*, ThisResolutionType = ThisResolutionType::Local);

        enum ExistingVariableMode { VerifyExisting, IgnoreExisting };
        void createVariable(UniquedStringImpl*, VarKind, SymbolTable*, ExistingVariableMode = VerifyExisting); // Creates the variable, or asserts that the already-created variable is sufficiently compatible.
        
        // Returns the register storing "this"
        RegisterID* thisRegister() LIFETIME_BOUND { return &m_thisRegister; }
        RegisterID* argumentsRegister() { return m_argumentsRegister; }
        RegisterID* newTarget()
        {
            ASSERT(m_newTargetRegister);
            return m_newTargetRegister;
        }

        RegisterID* scopeRegister() { return m_scopeRegister; }

        RegisterID* generatorRegister() { return m_generatorRegister; }

        RegisterID* promiseRegister() { return m_promiseRegister; }

        Ref<Label> newLabel();
        Ref<Label> newEmittedLabel();
        RegisterID* newRegister();
        RegisterID* addVar();

        // Returns the next available temporary register. Registers returned by
        // newTemporary require a modified form of reference counting: any
        // register with a refcount of 0 is considered "available", meaning that
        // the next instruction may overwrite it.
        RegisterID* newTemporary();
        template<typename Functor>
        void newTemporaries(size_t count, NOESCAPE const Functor&);

        // The same as newTemporary(), but this function returns "suggestion" if
        // "suggestion" is a temporary. This function is helpful in situations
        // where you've put "suggestion" in a RefPtr, but you'd like to allow
        // the next instruction to overwrite it anyway.
        RegisterID* newTemporaryOr(RegisterID* suggestion) { return suggestion->isTemporary() ? suggestion : newTemporary(); }

        // Functions for handling of dst register

        RegisterID* ignoredResult() LIFETIME_BOUND { return &m_ignoredResultRegister; }

        // This will be allocated in the temporary region of registers, but it will
        // not be marked as a temporary. This will ensure that finalDestination() does
        // not overwrite a block scope variable that it mistakes as a temporary. These
        // registers can be (and are) reclaimed when the lexical scope they belong to
        // is no longer on the symbol table stack.
        RegisterID* newBlockScopeVariable();

        // Returns a place to write intermediate values of an operation
        // which reuses dst if it is safe to do so.
        RegisterID* tempDestination(RegisterID* dst)
        {
            return (dst && dst != ignoredResult() && dst->isTemporary()) ? dst : newTemporary();
        }

        // Returns the place to write the final output of an operation.
        RegisterID* finalDestination(RegisterID* originalDst, RegisterID* tempDst = nullptr)
        {
            if (originalDst && originalDst != ignoredResult())
                return originalDst;
            ASSERT(tempDst != ignoredResult());
            if (tempDst && tempDst->isTemporary())
                return tempDst;
            return newTemporary();
        }

        RegisterID* destinationForAssignResult(RegisterID* dst)
        {
            if (dst && dst != ignoredResult())
                return dst->isTemporary() ? dst : newTemporary();
            return nullptr;
        }

        // Moves src to dst if dst is not null and is different from src, otherwise just returns src.
        RegisterID* move(RegisterID* dst, RegisterID* src)
        {
            return dst == ignoredResult() ? nullptr : (dst && dst != src) ? emitMove(dst, src) : src;
        }

        Ref<LabelScope> newLabelScope(LabelScope::Type, UniquedStringImpl* = nullptr);

        void emitLabel(Label&);
        void recordOpcode(OpcodeID);

        template<OpcodeSize size, typename... Ops>
        void writeOpcode(OpcodeID, Ops...);

        void emitNode(RegisterID* dst, StatementNode* n)
        {
            SetForScope tailPositionPoisoner(m_allowTailCallOptimization, false);
            SetForScope callIgnoreResultPositionPoisoner(m_allowCallIgnoreResultOptimization, false);
            return emitNodeInTailPosition(dst, n);
        }

        void emitNodeInIgnoreResultPosition(StatementNode* n)
        {
            SetForScope tailPositionPoisoner(m_allowTailCallOptimization, false);
            SetForScope callIgnoreResultPositionPoisoner(m_allowCallIgnoreResultOptimization, m_defaultAllowCallIgnoreResultOptimization); // Revert it to default value.
            return emitNodeInTailPosition(ignoredResult(), n);
        }

        void emitNodeInTailPosition(RegisterID* dst, StatementNode* n)
        {
            // Node::emitCode assumes that dst, if provided, is either a local or a referenced temporary.
            ASSERT(!dst || dst == ignoredResult() || !dst->isTemporary() || dst->refCount());
            if (!m_vm.isSafeToRecurse()) [[unlikely]] {
                emitThrowExpressionTooDeepException();
                return;
            }
            if (n->needsDebugHook()) [[unlikely]]
                emitDebugHook(n);
            n->emitBytecode(*this, dst);
        }

        ALWAYS_INLINE unsigned addMetadataFor(OpcodeID opcodeID)
        {
            return m_codeBlock->metadata().addEntry(opcodeID);
        }

        ALWAYS_INLINE unsigned nextValueProfileIndex()
        {
            return m_codeBlock->metadata().addValueProfile();
        }

        // The first of `count` profiles in a row.
        ALWAYS_INLINE unsigned nextValueProfileIndices(unsigned count)
        {
            return m_codeBlock->metadata().addValueProfiles(count);
        }

        void emitNode(StatementNode* n)
        {
            emitNode(nullptr, n);
        }

        void emitNodeInTailPosition(StatementNode* n)
        {
            emitNodeInTailPosition(nullptr, n);
        }

        RefPtr<RegisterID> emitNode(RegisterID* dst, ExpressionNode* n)
        {
            SetForScope tailPositionPoisoner(m_allowTailCallOptimization, false);
            SetForScope callIgnoreResultPositionPoisoner(m_allowCallIgnoreResultOptimization, false);
            return emitNodeInTailPosition(dst, n);
        }

        RefPtr<RegisterID> emitNodeInTailPositionFromReturnNode(RegisterID* dst, ExpressionNode* n)
        {
            SetForScope callIgnoreResultPositionPoisoner(m_allowCallIgnoreResultOptimization, false);
            return emitNodeInTailPosition(dst, n);
        }

        RefPtr<RegisterID> emitNodeInTailPositionFromExprStatementNode(RegisterID* dst, ExpressionNode* n)
        {
            SetForScope tailPositionPoisoner(m_allowTailCallOptimization, false);
            return emitNodeInTailPosition(dst, n);
        }

        RefPtr<RegisterID> emitNodeInIgnoreResultPosition(ExpressionNode* n)
        {
            SetForScope tailPositionPoisoner(m_allowTailCallOptimization, false);
            SetForScope callIgnoreResultPositionPoisoner(m_allowCallIgnoreResultOptimization, m_defaultAllowCallIgnoreResultOptimization); // Revert it to default value.
            return emitNodeInTailPosition(ignoredResult(), n);
        }

        RefPtr<RegisterID> emitNodeInTailPosition(RegisterID* dst, ExpressionNode* n)
        {
            // Node::emitCode assumes that dst, if provided, is either a local or a referenced temporary.
            ASSERT(!dst || dst == ignoredResult() || !dst->isTemporary() || dst->refCount());
            if (!m_vm.isSafeToRecurse()) [[unlikely]]
                return emitThrowExpressionTooDeepException();
            if (n->needsDebugHook()) [[unlikely]]
                emitDebugHook(n);
            return n->emitBytecode(*this, dst);
        }

        RefPtr<RegisterID> emitNode(ExpressionNode* n)
        {
            return emitNode(nullptr, n);
        }

        RefPtr<RegisterID> emitNodeInTailPosition(ExpressionNode* n)
        {
            return emitNodeInTailPosition(nullptr, n);
        }

        RegisterID* emitDefineClassElements(PropertyListNode* n, RegisterID* constructor, RegisterID* prototype, Vector<UnlinkedFunctionExecutable::ClassElementDefinition>& instanceElementDefinitions, Vector<UnlinkedFunctionExecutable::ClassElementDefinition>& staticElementDefinitions)
        {
            ASSERT(constructor->refCount() && prototype->refCount());
            if (!m_vm.isSafeToRecurse()) [[unlikely]]
                return emitThrowExpressionTooDeepException();
            if (n->needsDebugHook()) [[unlikely]]
                emitDebugHook(n);
            return n->emitBytecode(*this, constructor, prototype, &instanceElementDefinitions, &staticElementDefinitions);
        }

        RefPtr<RegisterID> emitNodeForProperty(RegisterID* dst, ExpressionNode* node)
        {
            if (node->isString()) {
                if (std::optional<uint32_t> index = parseIndex(static_cast<StringNode*>(node)->value()))
                    return emitLoad(dst, jsNumber(index.value()));
            }
            return emitNode(dst, node);
        }

        RefPtr<RegisterID> emitNodeForProperty(ExpressionNode* n)
        {
            return emitNodeForProperty(nullptr, n);
        }

        void emitNodeInConditionContext(ExpressionNode* n, Label& trueTarget, Label& falseTarget, FallThroughMode fallThroughMode)
        {
            if (!m_vm.isSafeToRecurse()) [[unlikely]] {
                emitThrowExpressionTooDeepException();
                return;
            }
            n->emitBytecodeInConditionContext(*this, trueTarget, falseTarget, fallThroughMode);
        }

        void emitExpressionInfo(const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd)
        {
            ASSERT(divot && divotStart && divotEnd);
            ASSERT(divot.offset >= divotStart.offset);
            ASSERT(divotEnd.offset >= divot.offset);

            // Don't emit expression info if the data could cause us to crash later.
            // In this case we'll just use the wrong info for an error message, not crash.
            if (!divot || !divotStart || !divotEnd)
                return;

#if !ASSERT_ENABLED
            if (isPrivateBuiltinFunction())
                return;
#endif
            unsigned sourceOffset = m_scopeNode->source().startOffset();

            unsigned divotOffset = divot.offset - sourceOffset;
            unsigned startOffset = divot.offset - divotStart.offset;
            unsigned endOffset = divotEnd.offset - divot.offset;

            unsigned instructionOffset = instructions().size();
            m_codeBlock->addExpressionInfo(instructionOffset, divotOffset, startOffset, endOffset);
        }


        ALWAYS_INLINE bool leftHandSideNeedsCopy(bool rightHasAssignments, bool rightIsPure)
        {
            return (m_codeType != FunctionCode || rightHasAssignments) && !rightIsPure;
        }

        ALWAYS_INLINE bool leftHandSideNeedsCopy(ExpressionNode* leftHandSide, bool rightHasAssignments, bool rightIsPure)
        {
            // Reading |this| checks that it is bound, and super() throws instead of rebinding it, so it cannot change afterwards.
            if (leftHandSide->isThisNode())
                return false;
            if (!leftHandSideNeedsCopy(rightHasAssignments, rightIsPure))
                return false;
#if ENABLE(AOT)
            // Reading a constant checks that it is initialized, and nothing stores to its register afterwards.
            if (Options::runsCompiledImage() && leftHandSide->isResolveNode()) {
                Variable constant = variable(static_cast<ResolveNode*>(leftHandSide)->ident());
                if (constant.local() && constant.isConst())
                    return false;
            }
#endif
            return true;
        }

        ALWAYS_INLINE RefPtr<RegisterID> emitNodeForLeftHandSide(ExpressionNode* n, bool rightHasAssignments, bool rightIsPure)
        {
            if (leftHandSideNeedsCopy(n, rightHasAssignments, rightIsPure)) {
                RefPtr<RegisterID> dst = newTemporary();
                emitNode(dst.get(), n);
                return dst;
            }

            return emitNode(n);
        }

        ALWAYS_INLINE RefPtr<RegisterID> emitNodeForLeftHandSideForProperty(ExpressionNode* n, bool rightHasAssignments, bool rightIsPure)
        {
            if (leftHandSideNeedsCopy(n, rightHasAssignments, rightIsPure)) {
                RefPtr<RegisterID> dst = newTemporary();
                emitNodeForProperty(dst.get(), n);
                return dst;
            }

            return emitNodeForProperty(n);
        }

        void hoistSloppyModeFunctionIfNecessary(FunctionMetadataNode*);

        NODELETE ForInContext* findForInContext(RegisterID* property);

    private:
        void emitTypeProfilerExpressionInfo(const JSTextPosition& startDivot, const JSTextPosition& endDivot);

        enum class IsNotTypeofUndefined : uint8_t { Yes, No };
        template<IsNotTypeofUndefined isNotTypeofUndefined>
        bool tryEmitTypeofIsUndefinedForStringComparison(RegisterID* dst, RegisterID* src1, RegisterID* src2);
    public:

        // This doesn't emit expression info. If using this, make sure you shouldn't be emitting text offset.
        void emitProfileType(RegisterID* registerToProfile, ProfileTypeBytecodeFlag); 
        // These variables are associated with variables in a program. They could be Locals, ResolvedClosureVar, or ClosureVar.
        void emitProfileType(RegisterID* registerToProfile, const Variable&, const JSTextPosition& startDivot, const JSTextPosition& endDivot);

        void emitProfileType(RegisterID* registerToProfile, ProfileTypeBytecodeFlag, const JSTextPosition& startDivot, const JSTextPosition& endDivot);
        // These are not associated with variables and don't have a global id.
        void emitProfileType(RegisterID* registerToProfile, const JSTextPosition& startDivot, const JSTextPosition& endDivot);

        void emitProfileControlFlow(int);
        // For what does not always run: a part of an expression, or a statement that is a part of another. The basic block
        // it is in goes on after it.
        void emitProfileControlFlow(int textOffset, int textEndOffset)
        {
            if (shouldEmitControlFlowProfilerHooks()) [[unlikely]]
                emitProfileControlFlowSlow(textOffset, textEndOffset);
        }
        // For what `?.`, a logical assignment or a default value can skip. The text of the test of a `case` is in the basic
        // block of its clause, where a basic block of its own would mark a part of a clause that did not run as executed.
        // `&&`, `||`, `??` and `?:` have theirs there.
        void emitProfileControlFlowOutsideOfCaseTest(int textOffset, int textEndOffset)
        {
            if (!m_isInCaseTest)
                emitProfileControlFlow(textOffset, textEndOffset);
        }
        bool& isInCaseTest() { return m_isInCaseTest; }
        // For the condition, the increment or the left side in a loop header. A loop emits its condition twice, with one counter.
        void emitProfileControlFlowForLoopHeader(int textOffset, int textEndOffset)
        {
            if (shouldEmitControlFlowProfilerHooks()) [[unlikely]]
                emitProfileControlFlowSlow(textOffset, textEndOffset, true);
        }
        void emitProfileControlFlowForLoopHeader(ExpressionNode* conditionOrIncrement)
        {
            if (conditionOrIncrement)
                emitProfileControlFlowForLoopHeader(startOffsetOfBasicBlock(conditionOrIncrement), conditionOrIncrement->endOffset());
        }
        // For what is after a statement that control flow can leave, up to the end of the statements it is one of.
        // Nothing is after the last of them: what is left of the text has the count of the basic block they are in.
        bool emitProfileControlFlowAfter(StatementNode* statement)
        {
            if (shouldEmitControlFlowProfilerHooks()) [[unlikely]]
                return emitProfileControlFlowAfterSlow(statement);
            return false;
        }
        int& statementsEndOffset() { return m_statementsEndOffset; }
        unsigned yieldPoints() const { return m_yieldPoints; }
        
        RegisterID* emitLoadArrowFunctionLexicalEnvironment(UniquedStringImpl*);
        RegisterID* ensureThis() LIFETIME_BOUND;
        void emitLoadThisFromArrowFunctionLexicalEnvironment();
        RegisterID* emitLoadNewTargetFromArrowFunctionLexicalEnvironment();

        unsigned addConstantIndex();
        RegisterID* emitLoad(RegisterID* dst, bool);
        RegisterID* emitLoad(RegisterID* dst, UniquedStringImpl*);
        RegisterID* emitLoad(RegisterID* dst, JSValue, SourceCodeRepresentation = SourceCodeRepresentation::Other);
        RegisterID* emitLoad(RegisterID* dst, IdentifierSet&& excludedList);

        template<typename UnaryOp>
            requires (UnaryOp::opcodeID != op_negate)
        RegisterID* emitUnaryOp(RegisterID* dst LIFETIME_BOUND, RegisterID* src)
        {
            if constexpr (UnaryOp::opcodeID == op_unsigned)
                UnaryOp::emit(this, dst, src, m_codeBlock->addUnaryArithProfile());
            else
                UnaryOp::emit(this, dst, src);
            return dst;
        }

        RegisterID* emitUnaryOp(OpcodeID, RegisterID* dst LIFETIME_BOUND, RegisterID* src, ResultType);

        template<typename BinaryOp>
        RegisterID* emitBinaryOp(RegisterID* dst LIFETIME_BOUND, RegisterID* src1, RegisterID* src2, OperandTypes types = { })
        {
            UNUSED_PARAM(types);
            if constexpr (BinaryOp::opcodeID == op_add || BinaryOp::opcodeID == op_mul || BinaryOp::opcodeID == op_sub || BinaryOp::opcodeID == op_div || BinaryOp::opcodeID == op_bitand || BinaryOp::opcodeID == op_bitor || BinaryOp::opcodeID == op_bitxor)
                BinaryOp::emit(this, dst, src1, src2, m_codeBlock->addBinaryArithProfile(), types);
            else if constexpr (BinaryOp::opcodeID == op_lshift || BinaryOp::opcodeID == op_rshift)
                BinaryOp::emit(this, dst, src1, src2, m_codeBlock->addBinaryArithProfile());
            else
                BinaryOp::emit(this, dst, src1, src2);
            return dst;
        }

        RegisterID* emitBinaryOp(OpcodeID, RegisterID* dst LIFETIME_BOUND, RegisterID* src1, RegisterID* src2, OperandTypes);

        template<typename EqOp>
        RegisterID* emitEqualityOp(RegisterID* dst LIFETIME_BOUND, RegisterID* src1, RegisterID* src2)
        {
            static_assert(EqOp::opcodeID == op_eq || EqOp::opcodeID == op_stricteq);
            if (!emitEqualityOpImpl(dst, src1, src2))
                EqOp::emit(this, dst, src1, src2);
            return dst;
        }

        bool emitEqualityOpImpl(RegisterID* dst, RegisterID* src1, RegisterID* src2);

        RegisterID* emitCreateThis(RegisterID* dst);
        RegisterID* emitCreatePromise(RegisterID* dst, RegisterID* newTarget);
        // Returns the number of frame slots the body needs in its generator object.
        unsigned emitNewGeneratorBodyFunction(RegisterID* dst, FuncExprNode* body);
        void emitCreateGeneratorObject(unsigned numberOfFrameSlots);
        void emitResizeAsyncFunctionGeneratorIfNeeded(const JSTextPosition& divot);
        RegisterID* emitInstanceFieldInitializationIfNeeded(RegisterID* dst, RegisterID* constructor, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);
        void emitTDZCheck(RegisterID* target);
        void emitTDZCheck(RegisterID* target, const Variable&);
        bool needsTDZCheck(const Variable&);
        void emitTDZCheckIfNecessary(const Variable&, RegisterID* target, RegisterID* scope);
        void liftTDZCheckIfPossible(const Variable&);
        RegisterID* emitNewObject(RegisterID* dst);
        RegisterID* emitNewPromise(RegisterID* dst);
        RegisterID* emitNewArray(RegisterID* dst, ElementNode*, unsigned length, IndexingType recommendedIndexingType); // stops at first elision
        RegisterID* emitNewArrayByReversingArguments(RegisterID* dst, CallArguments&);
        RegisterID* emitNewArrayBuffer(RegisterID* dst, JSCellButterfly*, IndexingType recommendedIndexingType);
        // FIXME: new_array_with_spread should use an array allocation profile and take a recommendedIndexingType
        RegisterID* emitNewArrayWithSpread(RegisterID* dst, ElementNode*);
        RegisterID* emitNewArrayWithSize(RegisterID* dst, RegisterID* length);
        RegisterID* emitNewArrayWithSpecies(RegisterID* dst, RegisterID* length, RegisterID* array);

        RegisterID* emitNewFunction(RegisterID* dst, FunctionMetadataNode*);
        RegisterID* emitNewFunctionExpression(RegisterID* dst, FuncExprNode*);
        RegisterID* emitNewDefaultConstructor(RegisterID* dst, ConstructorKind, UniquedStringImpl* name, UniquedStringImpl* ecmaName, const SourceCode& classSource, NeedsClassFieldInitializer, PrivateBrandRequirement);
        RegisterID* emitNewClassFieldInitializerFunction(RegisterID* dst, Vector<UnlinkedFunctionExecutable::ClassElementDefinition>&&, bool isDerived);
        RegisterID* emitNewArrowFunctionExpression(RegisterID*, ArrowFuncExprNode*);
        RegisterID* emitNewMethodDefinition(RegisterID* dst, MethodDefinitionNode*);
        RegisterID* emitNewRegExp(RegisterID* dst, RegExp*);
        RegisterID* emitNewRegExpForReceiver(RegisterID* dst, RegExp*, bool forTest);

        bool shouldSetFunctionName(ExpressionNode*);
        void emitSetFunctionName(RegisterID* value, RegisterID* name);
        void emitSetFunctionName(RegisterID* value, UniquedStringImpl*);

        void emitAsyncIteratorOpen(RegisterID* iterator, RegisterID* next, RegisterID* symbolIterator, CallArguments& iterable, const ThrowableExpressionData* node);
        void emitGetGenericAsyncIterator(RegisterID* iterator, RegisterID* next, RegisterID* subject, const ThrowableExpressionData* node);
        RegisterID* emitAsyncIteratorNext(RegisterID* dst, RegisterID* next, RegisterID* iterator, RegisterID* value, const ThrowableExpressionData* node);

        RegisterID* moveLinkTimeConstant(RegisterID* dst, LinkTimeConstant);
        RegisterID* moveEmptyValue(RegisterID* dst);

        RegisterID* emitToNumber(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitToNumeric(RegisterID* dst, RegisterID* src);
        RegisterID* emitToString(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitToObject(RegisterID* dst LIFETIME_BOUND, RegisterID* src, UniquedStringImpl* message);
        RegisterID* emitToThis(RegisterID* srcDst LIFETIME_BOUND) { return emitToThis(srcDst, ecmaMode()); }
        RegisterID* emitToThis(RegisterID* srcDst LIFETIME_BOUND, ECMAMode);
        RegisterID* emitInc(RegisterID* srcDst);
        RegisterID* emitDec(RegisterID* srcDst);

        RegisterID* emitInstanceof(RegisterID* dst, RegisterID* value, RegisterID* constructor, RegisterID* hasInstanceOrPrototype);
        RegisterID* emitTypeOf(RegisterID* dst, RegisterID* src);
        RegisterID* emitInByVal(RegisterID* dst, RegisterID* property, RegisterID* base);
        RegisterID* emitInById(RegisterID* dst, RegisterID* base, UniquedStringImpl* property);

        RegisterID* emitGetLength(RegisterID* dst, RegisterID* base);
        RegisterID* emitGetById(RegisterID* dst, RegisterID* base, UniquedStringImpl* property);
        RegisterID* emitGetById(RegisterID* dst, RegisterID* base, RegisterID* thisVal, UniquedStringImpl* property);
        RegisterID* emitDirectGetById(RegisterID* dst, RegisterID* base, UniquedStringImpl* property);
        RegisterID* emitPutById(RegisterID* base, UniquedStringImpl* property, RegisterID* value);
        RegisterID* emitPutById(RegisterID* base, RegisterID* thisValue, UniquedStringImpl* property, RegisterID* value);
        RegisterID* emitDirectPutById(RegisterID* base, UniquedStringImpl* property, RegisterID* value LIFETIME_BOUND);
        RegisterID* emitDeleteById(RegisterID* dst, RegisterID* base, UniquedStringImpl*);
        RegisterID* emitGetByVal(RegisterID* dst LIFETIME_BOUND, RegisterID* base, RegisterID* property);
        RegisterID* emitGetByVal(RegisterID* dst LIFETIME_BOUND, RegisterID* base, RegisterID* thisValue, RegisterID* property);
        RegisterID* emitGetPrototypeOf(RegisterID* dst, RegisterID* value);

        template<InvalidPrototypeMode mode>
        RegisterID* emitDirectSetPrototypeOf(RegisterID* base, RegisterID* prototype, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd)
        {
            RefPtr<RegisterID> setPrototypeDirect = moveLinkTimeConstant(nullptr, mode == InvalidPrototypeMode::Throw ? LinkTimeConstant::setPrototypeDirectOrThrow : LinkTimeConstant::setPrototypeDirect);

            CallArguments args(*this, nullptr, 1);
            move(args.thisRegister(), base);
            move(args.argumentRegister(0), prototype);

            emitCallIgnoreResult(newTemporary(), setPrototypeDirect.get(), NoExpectedFunction, args, divot, divotStart, divotEnd, DebuggableCall::No);
            return base;
        }

        RegisterID* emitPutByVal(RegisterID* base, RegisterID* property, RegisterID* value);
        RegisterID* emitPutByVal(RegisterID* base, RegisterID* thisValue, RegisterID* property, RegisterID* value);
        RegisterID* emitPutByValWithECMAMode(RegisterID* base, RegisterID* thisValue, RegisterID* property, RegisterID* value, ECMAMode);
        RegisterID* emitEnumeratorPutByVal(ForInContext&, RegisterID* base, RegisterID* property, RegisterID* value);
        RegisterID* emitDirectPutByVal(RegisterID* base, RegisterID* property, RegisterID* value LIFETIME_BOUND);
        RegisterID* emitDeleteByVal(RegisterID* dst, RegisterID* base, RegisterID* property);

        RegisterID* emitGetInternalField(RegisterID* dst, RegisterID* base, unsigned index);
        RegisterID* emitPutInternalField(RegisterID* base, unsigned index, RegisterID* value LIFETIME_BOUND);
        RegisterID* emitDefinePrivateField(RegisterID* base, RegisterID* property, RegisterID* value);
        RegisterID* emitPrivateFieldPut(RegisterID* base, RegisterID* property, RegisterID* value);
        RegisterID* emitGetPrivateName(RegisterID* dst LIFETIME_BOUND, RegisterID* base, RegisterID* property);
        RegisterID* emitHasPrivateName(RegisterID* dst, RegisterID* base, RegisterID* property);
        RegisterID* emitHasStructureWithFlags(RegisterID* dst LIFETIME_BOUND, RegisterID* src, unsigned flags);

        void emitCreatePrivateBrand(const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);
        void emitInstallPrivateBrand(RegisterID* target);
        void emitInstallPrivateClassBrand(RegisterID* target);

        RegisterID* emitGetPrivateBrand(RegisterID* dst LIFETIME_BOUND, RegisterID* scope, bool isStatic);
        RegisterID* emitHasPrivateBrand(RegisterID* dst, RegisterID* base, RegisterID* brand, bool isStatic);
        void emitCheckPrivateBrand(RegisterID* base, RegisterID* brand, bool isStatic);

        void emitSuperSamplerBegin();
        void emitSuperSamplerEnd();

        RegisterID* emitIdWithProfile(RegisterID* src LIFETIME_BOUND, SpeculatedType profile);
        void emitUnreachable();

        void emitPutGetterById(RegisterID* base, UniquedStringImpl* property, unsigned propertyDescriptorOptions, RegisterID* getter);
        void emitPutSetterById(RegisterID* base, UniquedStringImpl* property, unsigned propertyDescriptorOptions, RegisterID* setter);
        void emitPutGetterSetter(RegisterID* base, UniquedStringImpl* property, unsigned attributes, RegisterID* getter, RegisterID* setter);
        void emitPutGetterByVal(RegisterID* base, RegisterID* property, unsigned propertyDescriptorOptions, RegisterID* getter);
        void emitPutSetterByVal(RegisterID* base, RegisterID* property, unsigned propertyDescriptorOptions, RegisterID* setter);

        RegisterID* emitGetArgument(RegisterID* dst, int32_t index);

        void emitPutGeneratorFields(RegisterID* nextFunction);
        
        void emitPutAsyncGeneratorFields(RegisterID* nextFunction);

        NODELETE ExpectedFunction expectedFunctionForIdentifier(UniquedStringImpl*);
        RegisterID* emitCall(RegisterID* dst LIFETIME_BOUND, RegisterID* func, ExpectedFunction, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);
        RegisterID* emitCallInTailPosition(RegisterID* dst LIFETIME_BOUND, RegisterID* func, ExpectedFunction, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);
        RegisterID* emitCallDirectEval(RegisterID* dst, RegisterID* func, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);
        RegisterID* emitCallVarargs(RegisterID* dst LIFETIME_BOUND, RegisterID* func, RegisterID* thisRegister, RegisterID* arguments, RegisterID* firstFreeRegister, int32_t firstVarArgOffset, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);
        RegisterID* emitCallVarargsWithSpread(RegisterID* dst LIFETIME_BOUND, RegisterID* func, RegisterID* thisRegister, ElementNode* elements, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);
        RegisterID* emitCallVarargsInTailPosition(RegisterID* dst, RegisterID* func, RegisterID* thisRegister, RegisterID* arguments, RegisterID* firstFreeRegister, int32_t firstVarArgOffset, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);
        RegisterID* emitConstructVarargs(RegisterID* dst, RegisterID* func, RegisterID* thisRegister, RegisterID* arguments, RegisterID* firstFreeRegister, int32_t firstVarArgOffset, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);

        void emitCallIgnoreResult(RegisterID* dst, RegisterID* func, ExpectedFunction, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);

        enum PropertyDescriptorOption {
            PropertyConfigurable = 1,
            PropertyWritable     = 1 << 1,
            PropertyEnumerable   = 1 << 2,
        };
        void emitCallDefineProperty(RegisterID* newObj, RegisterID* propertyNameRegister,
            RegisterID* valueRegister, RegisterID* getterRegister, RegisterID* setterRegister, unsigned options, const JSTextPosition&);

        void emitTryWithFinallyThatDoesNotShadowException(NOESCAPE const ScopedLambda<void(BytecodeGenerator&)>& emitTry, NOESCAPE const ScopedLambda<void(BytecodeGenerator&)>& emitFinally);
        void emitTryWithFinallyThatDoesNotShadowException(FinallyContext&, NOESCAPE const ScopedLambda<void(BytecodeGenerator&)>& emitTry, NOESCAPE const ScopedLambda<void(BytecodeGenerator&)>& emitFinally);

        // Explicit Resource Management: using declarations
        UsingScope& currentUsingScope() { ASSERT(!m_usingScopeStack.isEmpty()); return m_usingScopeStack.last(); }
        void emitPrepareDisposable(RegisterID* value, const JSTextPosition& divot, bool isAsync = false);
        void emitUsingBodyScope(unsigned usingCount, bool hasAwaitUsing, NOESCAPE const ScopedLambda<void(BytecodeGenerator&)>& emitBody);
        void emitBodyWithUsingIfNeeded(unsigned usingCount, bool hasAwaitUsing, NOESCAPE const ScopedLambda<void(BytecodeGenerator&)>& emitBody);

        void emitEnumeration(ThrowableExpressionData* enumerationNode, ExpressionNode* subjectNode, NOESCAPE const ScopedLambda<void(BytecodeGenerator&, RegisterID*)>& callBack, ForOfNode* = nullptr, RegisterID* forLoopSymbolTable = nullptr);

        RegisterID* emitGetTemplateObject(RegisterID* dst, TaggedTemplateNode*);
        RegisterID* emitGetGlobalPrivate(RegisterID* dst, UniquedStringImpl* property);

        RegisterID* emitReturn(RegisterID* src);

        RegisterID* emitConstruct(RegisterID* dst, RegisterID* func, RegisterID* lazyThis, ExpectedFunction, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);
        RegisterID* emitSuperConstruct(RegisterID* dst LIFETIME_BOUND, RegisterID* func, RegisterID* lazyThis, ExpectedFunction, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isDefaultDerivedConstructorCall);
        RegisterID* emitStrcat(RegisterID* dst, RegisterID* src, int count);
        void emitToPrimitive(RegisterID* dst, RegisterID* src);
        RegisterID* emitToPropertyKey(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitToPropertyKeyOrNumber(RegisterID* dst, RegisterID* src);

        NODELETE ResolveType resolveType();
        ResolveType resolveType(const Variable&);
        bool isOutsideOfVarScopeOfSloppyEval(unsigned lexicalScopeIndex) const { return m_usesSloppyEval && m_varScopeLexicalScopeStackIndex && lexicalScopeIndex < *m_varScopeLexicalScopeStackIndex; }
        bool mayBeInsideWithScope() const;
        RegisterID* emitResolveConstantLocal(RegisterID* dst, const Variable&);
        RegisterID* emitResolveScope(RegisterID* dst, const Variable&);
        RegisterID* emitGetFromScope(RegisterID* dst, RegisterID* scope, const Variable&, ResolveMode);
        bool isLazyModuleFunctionDeclaration(const Variable&) const;
        RegisterID* emitLoadPrivateName(const Variable&);
        RegisterID* emitPutToScope(RegisterID* scope, const Variable&, RegisterID* value LIFETIME_BOUND, ResolveMode, InitializationMode);
        RegisterID* emitPutToScopeDynamic(RegisterID* scope, UniquedStringImpl*, RegisterID* value, ResolveMode, InitializationMode);

        RegisterID* emitResolveScopeForHoistingFuncDeclInEval(RegisterID* dst, UniquedStringImpl*);

        RegisterID* initializeVariable(const Variable&, RegisterID* value);

        void emitLoopHint();
        void emitJump(Label& target);
        void emitJumpIfTrue(RegisterID* cond, Label& target);
        void emitJumpIfFalse(RegisterID* cond, Label& target);
        void emitJumpIfTrue(RefPtr<RegisterID>&& cond, Label& target);
        void emitJumpIfFalse(RefPtr<RegisterID>&& cond, Label& target);
        void emitJumpIfNotFunctionCall(RegisterID* cond, Label& target);
        void emitJumpIfNotFunctionApply(RegisterID* cond, Label& target);
        void emitJumpIfNotReflectConstruct(RegisterID* cond, Label& target);
        void emitJumpIfNotEvalFunction(RegisterID* cond, Label& target);
        void emitJumpIfEmptyPropertyNameEnumerator(RegisterID* cond, Label& target);
        void emitJumpIfSentinelString(RegisterID* cond, Label& target);
        unsigned emitWideJumpIfNotFunctionHasOwnProperty(RegisterID* cond, Label& target);
        void recordHasOwnPropertyInForInLoop(ForInContext&, unsigned branchOffset, Label& genericPath);

        template<typename BinOp, typename JmpOp>
        bool fuseCompareAndJump(RegisterID* cond, Label& target, bool swapOperands = false);

        template<typename UnaryOp, typename JmpOp>
        bool fuseTestAndJmp(RegisterID* cond, Label& target);

        void emitEnter();
        void emitCheckTraps();

        RegisterID* emitGetPropertyEnumerator(RegisterID* dst, RegisterID* base);
        void emitEnumeratorNext(RegisterID* propertyName, RegisterID* mode, RegisterID* index, RegisterID* base, RegisterID* enumerator);
        RegisterID* emitEnumeratorHasOwnProperty(RegisterID* dst, RegisterID* base, RegisterID* mode, RegisterID* propertyName, RegisterID* index, RegisterID* enumerator);

        RegisterID* emitIsCellWithType(RegisterID* dst, RegisterID* src, JSType);
        RegisterID* emitIsGenerator(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSGeneratorType); }
        RegisterID* emitIsIteratorHelper(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSIteratorHelperType); }
        RegisterID* emitIsJSArray(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, ArrayType); }
        RegisterID* emitIsPromise(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSPromiseType); }
        RegisterID* emitIsProxyObject(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, ProxyObjectType); }
        RegisterID* emitIsRegExpObject(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, RegExpObjectType); }
        RegisterID* emitIsMap(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSMapType); }
        RegisterID* emitIsSet(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSSetType); }
        RegisterID* emitIsShadowRealm(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, ShadowRealmType); }
        RegisterID* emitIsArrayIterator(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSArrayIteratorType); }
        RegisterID* emitIsWrapForValidIterator(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSWrapForValidIteratorType); }
        RegisterID* emitIsRegExpStringIterator(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, JSRegExpStringIteratorType); }
        RegisterID* emitIsObject(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitIsCallable(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitIsConstructor(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitIsNumber(RegisterID* dst, RegisterID* src);
        RegisterID* emitIsNull(RegisterID* dst LIFETIME_BOUND, RegisterID* src) { return emitEqualityOp<OpStricteq>(dst, src, emitLoad(nullptr, jsNull())); }
        RegisterID* emitIsUndefined(RegisterID* dst LIFETIME_BOUND, RegisterID* src) { return emitEqualityOp<OpStricteq>(dst, src, emitLoad(nullptr, jsUndefined())); }
        RegisterID* emitIsUndefinedOrNull(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitIsEmpty(RegisterID* dst LIFETIME_BOUND, RegisterID* src);
        RegisterID* emitIsDerivedArray(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, DerivedArrayType); }
        RegisterID* emitIsDisposableStack(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, DisposableStackType); }
        RegisterID* emitIsAsyncDisposableStack(RegisterID* dst, RegisterID* src) { return emitIsCellWithType(dst, src, AsyncDisposableStackType); }
        void emitRequireObjectCoercible(RegisterID* value, ASCIILiteral error);
        void emitRequireObjectCoercibleForDestructuring(RegisterID* value, UniquedStringImpl* propertyName);

        void emitIteratorOpen(RegisterID* iterator, RegisterID* nextOrIndex, RegisterID* symbolIterator, CallArguments& iterable, const ThrowableExpressionData*, bool isImmediatelyStepped);
        void emitIteratorNext(RegisterID* done, RegisterID* value, RegisterID* iterable, RegisterID* nextOrIndex, CallArguments& iterator, const ThrowableExpressionData*);

        RegisterID* emitGetGenericIterator(RegisterID*, ThrowableExpressionData*);

        RegisterID* emitIteratorGenericNext(RegisterID* dst, RegisterID* nextMethod, RegisterID* iterator, const ThrowableExpressionData* node, JSC::EmitAwait = JSC::EmitAwait::No);
        RegisterID* emitIteratorGenericNextWithValue(RegisterID* dst, RegisterID* nextMethod, RegisterID* iterator, RegisterID* value, const ThrowableExpressionData* node);
        void emitIteratorGenericClose(RegisterID* iterator, const ThrowableExpressionData* node, EmitAwait = EmitAwait::No);
        void emitIteratorClose(RegisterID* iterator, RegisterID* nextOrIndex, RegisterID* iterable, const ThrowableExpressionData* node);

        RegisterID* emitRestParameter(RegisterID* result, unsigned numParametersToSkip);

        bool emitReadOnlyExceptionIfNeeded(const Variable&);

        // Start a try block. 'start' must have been emitted.
        TryData* pushTry(Label& start, Label& handlerLabel, HandlerType);
        // End a try block. 'end' must have been emitted.
        void popTry(TryData*, Label& end);

        void emitCatchHandlerEntry(Label& catchLabel, RegisterID* thrownValueRegister, RegisterID* completionTypeRegister, TryData*);
        void emitFinallyHandlerEntry(FinallyContext&, TryData*, RegisterID* thrownValueRegister = nullptr);

        void pushClassHeadLexicalScope(VariableEnvironment&);
        void popClassHeadLexicalScope(VariableEnvironment&);

        std::optional<Variable> tryResolveVariable(ExpressionNode*);

    private:
        // Evaluates elements into a fresh descending range of registers, spreading where marked, and
        // returns the index of the bit vector that says which elements were spread.
        unsigned emitSpreadElements(ElementNode*, Vector<RefPtr<RegisterID>, 16>& argv);

        static constexpr int CurrentLexicalScopeIndex = -2;
        static constexpr int OutermostLexicalScopeIndex = -1;
        static constexpr unsigned maxPrivateNameRegisters = 16;

        int currentLexicalScopeIndex() const
        {
            int size = static_cast<int>(m_lexicalScopeStack.size());
            ASSERT(static_cast<size_t>(size) == m_lexicalScopeStack.size());
            ASSERT(size >= 0);
            if (!size)
                return OutermostLexicalScopeIndex;
            return size - 1;
        }

        void emitOutOfLineCatchHandler(RegisterID* thrownValueRegister, RegisterID* completionTypeRegister, TryData*);
        void emitOutOfLineFinallyHandler(RegisterID* exceptionRegister, RegisterID* completionTypeRegister, TryData*);
        void emitOutOfLineExceptionHandler(RegisterID* exceptionRegister, RegisterID* thrownValueRegister, RegisterID* completionTypeRegister, TryData*);
        void emitExceptionHandlerEntry(Label& handlerLabel, RegisterID* exceptionRegister, RegisterID* thrownValueRegister, RegisterID* completionTypeRegister, TryData*);
        ALWAYS_INLINE bool shouldVerifyScopeRegisterDepth() const { return ASSERT_ENABLED || Options::validateBytecode(); }
        ALWAYS_INLINE void recordExpectedScopeDepth(unsigned expectedDepth)
        {
            if (shouldVerifyScopeRegisterDepth()) [[unlikely]]
                m_expectedScopeDepths.append({ m_lastInstruction.offset(), expectedDepth });
        }
        void verifyScopeRegisterDepth();

        template<typename ConstructOp>
        RegisterID* emitConstructImpl(RegisterID* dst LIFETIME_BOUND, RegisterID* func, RegisterID* lazyThis, ExpectedFunction, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isDefaultDerivedConstructorCall);

    public:
        enum class ScopeType : uint8_t { CatchScope, CatchScopeWithSimpleParameter, LetConstScope, FunctionNameScope, ClassScope };

        void restoreScopeRegister();
        void restoreScopeRegister(int lexicalScopeIndex);

        NODELETE int labelScopeDepthToLexicalScopeIndex(int labelScopeDepth);

        void emitThrow(RegisterID*);
        RegisterID* emitArgumentCount(RegisterID*);

        void emitThrowStaticError(ErrorTypeWithExtension, RegisterID*);
        void emitThrowStaticError(ErrorTypeWithExtension, UniquedStringImpl* message);
        void emitThrowStaticError(ErrorTypeWithExtension, const String& message);
        void emitThrowReferenceError(ASCIILiteral message);
        void emitThrowTypeError(ASCIILiteral message);
        void emitThrowTypeError(UniquedStringImpl* message);
        void emitThrowTypeError(const String& message);
        void emitThrowRangeError(UniquedStringImpl* message);
        void emitThrowOutOfMemoryError();

        void emitPushCatchScope(VariableEnvironment&, ScopeType);
        void emitPopCatchScope(VariableEnvironment&);

        RegisterID* emitPushWithScope(RegisterID* objectScope);
        void emitPopWithScope();
        void emitPutThisToArrowFunctionContextScope();
        void emitPutNewTargetToArrowFunctionContextScope();
        void emitPutDerivedConstructorToArrowFunctionContextScope();
        RegisterID* emitLoadDerivedConstructorFromArrowFunctionLexicalEnvironment();
        RegisterID* emitLoadDerivedConstructor();

        void emitDebugHook(DebugHookType, const JSTextPosition&, RegisterID* data = nullptr);
        void emitDebugHook(StatementNode*, RegisterID* data = nullptr);
        void emitDebugHook(ExpressionNode*, RegisterID* data = nullptr);
        void emitWillLeaveCallFrameDebugHook();

        RegisterID* emitLoad(RegisterID* dst, CompletionType type) { return emitLoad(dst, jsNumber(static_cast<int32_t>(type))); }
        RegisterID* emitLoad(RegisterID* dst, JSGenerator::ResumeMode mode) { return emitLoad(dst, jsNumber(static_cast<int32_t>(mode))); }

        bool emitJumpViaFinallyIfNeeded(int targetLabelScopeDepth, Label& jumpTarget);
        bool emitReturnViaFinallyIfNeeded(RegisterID* returnRegister);
        void emitFinallyCompletion(FinallyContext&, Label& normalCompletionLabel);

    public:
        void pushFinallyControlFlowScope(FinallyContext&);
        void popFinallyControlFlowScope();

        bool hasFinallyScopes() const { return m_currentFinallyContext; }

        void pushOptionalChainTarget(int textEndOffset);
        void pushOptionalChainTarget(Label&, int textEndOffset);
        void popOptionalChainTarget();
        void popOptionalChainTarget(RegisterID* dst, bool isDelete);
        void discardOptionalChainTarget();
        void emitOptionalCheck(RegisterID* src, int textOffset);

        void pushForInScope(RegisterID* local, RegisterID* propertyName, RegisterID* propertyOffset, RegisterID* enumerator, RegisterID* mode, std::optional<Variable> base);
        void popForInScope(RegisterID* local);

        NODELETE LabelScope* breakTarget(UniquedStringImpl*);
        NODELETE LabelScope* continueTarget(UniquedStringImpl*);

        void beginSwitch(RegisterID*, SwitchInfo::SwitchType);
        void endSwitch(const Vector<Ref<Label>, 8>&, ExpressionNode**, Label& defaultLabel, int32_t min, int32_t range);

        void emitYieldPoint(RegisterID*, JSAsyncGenerator::AsyncGeneratorSuspendReason);

        void emitGeneratorStateLabel();
        void emitGeneratorStateChange(int32_t state);
        RegisterID* emitYield(RegisterID* argument);
        RegisterID* emitAwait(RegisterID* dst, RegisterID* src, const JSTextPosition&);
        RegisterID* emitDelegateYield(RegisterID* argument, ThrowableExpressionData*);
        RegisterID* generatorStateRegister() { return &m_parameters[static_cast<int32_t>(JSGenerator::Argument::State)]; }
        RegisterID* generatorValueRegister() { return &m_parameters[static_cast<int32_t>(JSGenerator::Argument::Value)]; }
        RegisterID* generatorResumeModeRegister() { return &m_parameters[static_cast<int32_t>(JSGenerator::Argument::ResumeMode)]; }


        CodeType codeType() const { return m_codeType; }

        bool shouldBeConcernedWithCompletionValue() const { return !m_defaultAllowCallIgnoreResultOptimization; }

        bool shouldEmitDebugHooks() const { return m_codeGenerationMode.contains(CodeGenerationMode::Debugger) && !isPrivateBuiltinFunction(); }
        bool shouldEmitTypeProfilerHooks() const { return m_codeGenerationMode.contains(CodeGenerationMode::TypeProfiler); }
        bool shouldEmitControlFlowProfilerHooks() const { return m_codeGenerationMode.contains(CodeGenerationMode::ControlFlowProfiler); }
        void emitProfileControlFlowSlow(int textOffset, int textEndOffset, bool isInLoopHeader = false);
        bool emitProfileControlFlowAfterSlow(StatementNode*);
        bool shouldRunBytecodeOptimizer() const { return m_optimizeBytecode; }
        
        ECMAMode ecmaMode() const { return m_ecmaMode; }
        void setUsesCheckpoints() { m_codeBlock->setHasCheckpoints(); }

        SourceParseMode parseMode() const { return m_codeBlock->parseMode(); }
        
        bool isBuiltinFunction() const { return m_isBuiltinFunction; }
#if USE(BUN_JSC_ADDITIONS)
        bool isPrivateBuiltinFunction() const { return m_isPrivateBuiltinFunction; }
#else
        bool isPrivateBuiltinFunction() const { return isBuiltinFunction(); }
#endif
        bool isBuiltinDefaultClassConstructor() const { return m_isBuiltinDefaultClassConstructor; }

        OpcodeID lastOpcodeID() const { return m_lastOpcodeID; }
        
        bool isDerivedConstructorContext() { return m_derivedContextType == DerivedContextType::DerivedConstructorContext; }
        bool isDerivedClassContext() { return m_derivedContextType == DerivedContextType::DerivedMethodContext; }
        bool isArrowFunction() { return m_codeBlock->isArrowFunction(); }

        enum class TDZCheckOptimization { Optimize, DoNotOptimize };
        enum class NestedScopeType { IsNested, IsNotNested };
    private:
        enum class TDZRequirement { UnderTDZ, NotUnderTDZ };
        enum class ScopeRegisterType { Var, Block };
        void pushLexicalScopeInternal(VariableEnvironment&, TDZCheckOptimization, NestedScopeType, RegisterID** constantSymbolTableResult, TDZRequirement, ScopeType, ScopeRegisterType);
        void initializeBlockScopedFunctions(VariableEnvironment&, FunctionStack&, RegisterID* constantSymbolTable);
        void popLexicalScopeInternal(VariableEnvironment&);
        template<typename LookUpVarKindFunctor>
        bool instantiateLexicalVariables(const VariableEnvironment&, ScopeType, SymbolTable*, ScopeRegisterType, LookUpVarKindFunctor);
        void emitPrefillStackTDZVariables(const VariableEnvironment&, SymbolTable*);
        RegisterID* emitGetParentScope(RegisterID* dst, RegisterID* scope);
        void emitPushFunctionNameScope(UniquedStringImpl* property, RegisterID* value, bool isCaptured);
        void emitNewFunctionExpressionCommon(RegisterID*, FunctionMetadataNode*);
        
        NODELETE bool isNewTargetUsedInInnerArrowFunction();
        NODELETE bool isArgumentsUsedInInnerArrowFunction();

        void emitToThis() { emitToThis(&m_thisRegister); }

        RegisterID* emitMove(RegisterID* dst, RegisterID* src);

        void growNumCalleeLocals();

    public:
        void disablePeepholeOptimization() { m_lastOpcodeID = op_debug; }
    private:
        bool canDoPeepholeOptimization() const { return m_lastOpcodeID != op_debug; }

    public:
        NODELETE bool isSuperUsedInInnerArrowFunction();
        NODELETE bool isSuperCallUsedInInnerArrowFunction();
        NODELETE bool isThisUsedInInnerArrowFunction();
        void pushLexicalScope(VariableEnvironmentNode*, ScopeType, TDZCheckOptimization, NestedScopeType = NestedScopeType::IsNotNested, RegisterID** constantSymbolTableResult = nullptr, bool shouldInitializeBlockScopedFunctions = true);
        void pushClassLexicalScope(VariableEnvironmentNode*);
        void popLexicalScope(VariableEnvironmentNode*);
        void prepareLexicalScopeForNextForLoopIteration(VariableEnvironmentNode*, RegisterID* loopSymbolTable);
        NODELETE int labelScopeDepth() const;

    private:
        void allocateCalleeSaveSpace();
        void reclaimFreeRegisters();

        ParserError generate(unsigned&);
        NODELETE Variable variableForLocalEntry(UniquedStringImpl*, const SymbolTableEntry::Fast&, int symbolTableConstantIndex, bool isLexicallyScoped);

        RegisterID* kill(RegisterID* dst LIFETIME_BOUND)
        {
            m_staticPropertyAnalyzer.kill(dst);
            return dst;
        }

        void retrieveLastUnaryOp(int& dstIndex, int& srcIndex);
        NODELETE ALWAYS_INLINE void rewind();
        template<typename Op, typename... Args>
        void replaceLastInstruction(Args...);

        void allocateScope();

        template<typename JumpOp>
        void setTargetForJumpInstruction(JSInstructionStream::MutableRef&, int target);

        using BigIntMapEntry = std::tuple<UniquedStringImpl*, uint8_t, bool>;

        using NumberMap = HashMap<double, JSValue>;
        using IdentifierStringMap = HashMap<UniquedStringImpl*, JSString*, IdentifierRepHash>;
        using IdentifierBigIntMap = HashMap<BigIntMapEntry, JSValue>;
        using TemplateObjectDescriptorSet = HashSet<Ref<TemplateObjectDescriptor>>;
        using TemplateDescriptorMap = HashMap<uint64_t, JSTemplateObjectDescriptor*>;

        // Helper for emitCall() and emitConstruct(). This works because the set of
        // expected functions have identical behavior for both call and construct
        // (i.e. "Object()" is identical to "new Object()").
        ExpectedFunction emitExpectedFunctionSnippet(RegisterID* dst, RegisterID* func, ExpectedFunction, CallArguments&, Label& done);

        NODELETE LexicallyScopedFeatures computeFeaturesForCallDirectEval();
        
        template<typename CallOp>
        RegisterID* emitCall(RegisterID* dst LIFETIME_BOUND, RegisterID* func, ExpectedFunction, CallArguments&, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);

        RegisterID* emitCallIterator(RegisterID* iterator, RegisterID* argument, ThrowableExpressionData*);

        // Initializes the stack form the parameter; does nothing for the symbol table.
        RegisterID* initializeNextParameter();
        UniquedStringImpl* visibleNameForParameter(DestructuringPatternNode*);
        
        RegisterID& registerFor(VirtualRegister reg)
        {
            if (reg.isLocal())
                return m_calleeLocals[reg.toLocal()];

            if (reg.offset() == CallFrameSlot::callee)
                return m_calleeRegister;

            ASSERT(m_parameters.size());
            return m_parameters[reg.toArgument()];
        }

        NODELETE bool hasConstant(UniquedStringImpl*) const;
        unsigned addConstant(UniquedStringImpl*);
        RegisterID* addConstantValue(JSValue, SourceCodeRepresentation = SourceCodeRepresentation::Other);
        RegisterID* addConstantEmptyValue();

        UnlinkedFunctionExecutable* makeFunction(FunctionMetadataNode* metadata)
        {
            DerivedContextType newDerivedContextType = DerivedContextType::None;
            EvalContextType newEvalContextType = EvalContextType::FunctionEvalContext;

            NeedsClassFieldInitializer needsClassFieldInitializer = metadata->isConstructorAndNeedsClassFieldInitializer() ? NeedsClassFieldInitializer::Yes : NeedsClassFieldInitializer::No;
            PrivateBrandRequirement privateBrandRequirement = metadata->privateBrandRequirement();
            if (SourceParseModeSet(SourceParseMode::ArrowFunctionMode, SourceParseMode::AsyncArrowFunctionMode, SourceParseMode::AsyncArrowFunctionBodyMode).contains(metadata->parseMode())) {
                if (constructorKind() == ConstructorKind::Extends || isDerivedConstructorContext()) {
                    newDerivedContextType = DerivedContextType::DerivedConstructorContext;
                    needsClassFieldInitializer = m_codeBlock->needsClassFieldInitializer();
                    privateBrandRequirement = m_codeBlock->privateBrandRequirement();
                }
                else if (m_codeBlock->isClassContext() || isDerivedClassContext())
                    newDerivedContextType = DerivedContextType::DerivedMethodContext;
                newEvalContextType = m_codeBlock->evalContextType();
            }

            auto optionalVariablesUnderTDZ = getVariablesUnderTDZ();
            Vector<Identifier> generatorOrAsyncWrapperFunctionParameterNames;
            Box<PrivateNameEnvironment> parentPrivateNameEnvironment = getAvailablePrivateAccessNames();

            // FIXME: These flags, ParserModes and propagation to XXXCodeBlocks should be reorganized.
            // https://bugs.webkit.org/show_bug.cgi?id=151547
            SourceParseMode parseMode = metadata->parseMode();
            ConstructAbility constructAbility = constructAbilityForParseMode(parseMode);
            if (parseMode == SourceParseMode::MethodMode && metadata->constructorKind() != ConstructorKind::None)
                constructAbility = ConstructAbility::CanConstruct;

            if (isGeneratorOrAsyncFunctionWrapperParseMode(m_codeBlock->parseMode()) && isGeneratorOrAsyncFunctionBodyParseMode(parseMode))
                generatorOrAsyncWrapperFunctionParameterNames = getParameterNames();

            auto* executable = UnlinkedFunctionExecutable::create(m_vm, m_scopeNode->source(), metadata, isBuiltinFunction() ? UnlinkedBuiltinFunction : UnlinkedNormalFunction, constructAbility, InlineAttribute::None, scriptMode(), WTF::move(optionalVariablesUnderTDZ), WTF::move(generatorOrAsyncWrapperFunctionParameterNames), WTF::move(parentPrivateNameEnvironment), newDerivedContextType, newEvalContextType, needsClassFieldInitializer, privateBrandRequirement);
            if (shouldRunBytecodeOptimizer()) [[unlikely]]
                executable->setParentDeclaredNames(currentDeclaredNames());
            return executable;
        }

        RefPtr<DeclaredNamesLink> currentDeclaredNames();

        RefPtr<TDZEnvironmentLink> getVariablesUnderTDZ();
        Vector<Identifier> getParameterNames() const;
        Box<PrivateNameEnvironment> getAvailablePrivateAccessNames();

        RegisterID* emitSuperConstructVarargs(RegisterID* dst, RegisterID* func, RegisterID* thisRegister, RegisterID* arguments, RegisterID* firstFreeRegister, int32_t firstVarArgOffset, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);

        template<typename CallOp>
        RegisterID* emitCallVarargs(RegisterID* dst LIFETIME_BOUND, RegisterID* func, RegisterID* thisRegister, RegisterID* arguments, RegisterID* firstFreeRegister, int32_t firstVarArgOffset, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, DebuggableCall);
        
        void emitLogShadowChickenPrologueIfNecessary();
        void emitLogShadowChickenTailIfNecessary();

        void initializeParameters(FunctionParameters&);
        void initializeVarLexicalEnvironment(int symbolTableConstantIndex, SymbolTable* functionSymbolTable, bool hasCapturedVariables);
        void pushVarScopeOfParameterExpressions();
        void initializeDefaultParameterValuesAndSetupFunctionScopeStack(FunctionParameters&, bool isSimpleParameterList, FunctionNode*, SymbolTable*, int symbolTableConstantIndex, NOESCAPE const ScopedLambda<bool(UniquedStringImpl*)>& captures, bool shouldCreateArgumentsVariableInParameterScope);
        void initializeArrowFunctionContextScopeIfNeeded(SymbolTable* functionSymbolTable = nullptr, bool canReuseLexicalEnvironment = false);
        NODELETE bool needsDerivedConstructorInArrowFunctionLexicalEnvironment();

        enum class TDZNecessityLevel {
            NotNeeded,
            Optimize,
            DoNotOptimize
        };
        typedef HashMap<RefPtr<UniquedStringImpl>, TDZNecessityLevel, IdentifierRepHash> TDZMap;

    public:
        JSString* addStringConstant(UniquedStringImpl*);
        JSString* stringForArrayBufferElement(UniquedStringImpl*);
        JSValue addBigIntConstant(UniquedStringImpl*, uint8_t radix, bool sign);
        RegisterID* addTemplateObjectConstant(Ref<TemplateObjectDescriptor>&&, int);

        const JSInstructionStreamWriter& instructions() const LIFETIME_BOUND { return m_writer; }

        RegisterID* emitThrowExpressionTooDeepException();

        using TDZStackEntry = std::pair<TDZMap, RefPtr<TDZEnvironmentLink>>;

        class PreservedTDZStack {
        private:
            Vector<TDZStackEntry> m_preservedTDZStack;
            friend class BytecodeGenerator;
        };

        void preserveTDZStack(PreservedTDZStack&);
        void restoreTDZStack(const PreservedTDZStack&);

        template<typename Func>
        void withWriter(JSInstructionStreamWriter& writer, NOESCAPE const Func& fn)
        {
            auto prevLastOpcodeID = m_lastOpcodeID;
            auto prevLastInstruction = m_lastInstruction;
            m_writer.swap(writer);
            disablePeepholeOptimization();
            m_lastInstruction = m_writer.ref();
            fn();
            m_writer.swap(writer);
            m_lastOpcodeID = prevLastOpcodeID;
            m_lastInstruction = prevLastInstruction;
        }

        NODELETE PrivateNameEntry getPrivateTraits(UniquedStringImpl*);

        void pushPrivateAccessNames(const PrivateNameEnvironment*);
        void popPrivateAccessNames();
        void invalidateLoadedPrivateNames() { m_loadedPrivateNames.shrink(0); }

        bool needsArguments() const { return m_needsArguments; };
        bool shouldGetArgumentsDotLengthFast(ExpressionNode* node) const
        {
            return isFunctionNode()
                && !needsArguments()
                && !hasShadowsArgumentsCodeFeature()
                && node->isArgumentsLengthAccess()
                && !isArrowFunctionParseMode(parseMode())
                && !isGeneratorOrAsyncFunctionBodyParseMode(parseMode());
        }

        unsigned localScopeCount() const { return m_localScopeCount; }
    private:
        JSInstructionStreamWriter m_writer;
        const std::unique_ptr<UnlinkedCodeBlockGenerator> m_codeBlock;

        bool m_outOfMemoryDuringConstruction { false };
        OpcodeID m_lastOpcodeID { op_debug };
        JSInstructionStream::MutableRef m_lastInstruction { m_writer.ref() };

        SegmentedVector<Label, 32, 32> m_labels;
        SegmentedVector<RegisterID, 32, 32> m_calleeLocals;
        // The callee local count recorded in m_codeBlock: m_calleeLocals' largest size so far, rounded up to the stack alignment.
        size_t m_numCalleeLocals { 0 };

        OptionSet<CodeGenerationMode> m_codeGenerationMode;
        bool m_optimizeBytecode;
        RefPtr<DeclaredNamesLink> m_parentDeclaredNames;
        // currentDeclaredNames() state: one shared Frame per m_lexicalScopeStack entry (built lazily, dropped when the
        // entry is popped), the module's import names, and the last link handed out.
        Vector<RefPtr<DeclaredNamesLink::Frame>> m_framesForLexicalScopeStack;
        Vector<unsigned> m_frameSymbolTableSizes; // slots each m_framesForLexicalScopeStack entry was built from
        RefPtr<DeclaredNamesLink::Names> m_functionDeclaredNames;
        RefPtr<DeclaredNamesLink> m_cachedDeclaredNames;
        void declaredNamesScopesChanged()
        {
            if (m_framesForLexicalScopeStack.size() > m_lexicalScopeStack.size()) {
                m_framesForLexicalScopeStack.shrink(m_lexicalScopeStack.size());
                m_frameSymbolTableSizes.shrink(m_lexicalScopeStack.size());
            }
        }

        struct LexicalScopeStackEntry {
            SymbolTable* m_symbolTable;
            RegisterID* m_scope;
            bool m_isWithScope;
            int m_symbolTableConstantIndex;
        };
        Vector<LexicalScopeStackEntry> m_lexicalScopeStack;

        RefPtr<TDZEnvironmentLink> m_cachedParentTDZ;
        const FixedVector<Identifier>* m_generatorOrAsyncWrapperFunctionParameterNames { nullptr };
        Vector<TDZStackEntry> m_TDZStack;
        Vector<PrivateNameEnvironment> m_privateNamesStack;
        Box<PrivateNameEnvironment> m_availablePrivateAccessNames;
        Vector<RefPtr<RegisterID>> m_privateNameRegisters;
        Vector<UniquedStringImpl*, maxPrivateNameRegisters> m_loadedPrivateNames;
        std::optional<size_t> m_varScopeLexicalScopeStackIndex;
        void pushTDZVariables(const VariableEnvironment&, TDZCheckOptimization, TDZRequirement);

        ScopeNode* const m_scopeNode;

        // Some of these objects keep pointers to one another. They are arranged
        // to ensure a sane destruction order that avoids references to freed memory.
        HashSet<RefPtr<UniquedStringImpl>, IdentifierRepHash> m_functions;
        RegisterID m_ignoredResultRegister;
        RegisterID m_thisRegister;
        RegisterID m_calleeRegister;
        RegisterID* m_scopeRegister { nullptr };
        RegisterID* m_topLevelScopeRegister { nullptr }; // This may not be set. Only Eval and Module will configure this register.
        RegisterID* m_argumentsRegister { nullptr };
        RegisterID* m_lexicalEnvironmentRegister { nullptr };
        RegisterID* m_generatorRegister { nullptr };
        RegisterID* m_emptyValueRegister { nullptr };
        RegisterID* m_newTargetRegister { nullptr };
        RegisterID* m_isDerivedConstuctor { nullptr };
        HashMap<LinkTimeConstant, RegisterID*, WTF::IntHash<LinkTimeConstant>> m_linkTimeConstantRegisters;
        RegisterID* m_arrowFunctionContextLexicalEnvironmentRegister { nullptr };
        RegisterID* m_promiseRegister { nullptr };

        FinallyContext* m_currentFinallyContext { nullptr };

        SegmentedVector<RegisterID, 32, 8> m_parameters;
        SegmentedVector<LabelScope, 32, 8> m_labelScopes;
        SegmentedVector<RegisterID, 32, 16> m_constantPoolRegisters;
        unsigned m_finallyDepth { 0 };
        unsigned m_localScopeDepth { 0 };
        unsigned m_localScopeCount { 0 };
        const CodeType m_codeType;

        NODELETE unsigned localScopeDepth() const;
        void pushLocalControlFlowScope();
        void popLocalControlFlowScope();

        // FIXME: Restore overflow checking with UnsafeVectorOverflow once SegmentVector supports it.
        // https://bugs.webkit.org/show_bug.cgi?id=165980
        SegmentedVector<ControlFlowScope, 16, 8> m_controlFlowScopeStack;
        Vector<SwitchInfo> m_switchContextStack;
        Vector<Ref<ForInContext>> m_forInContextStack;
        Vector<TryContext> m_tryContextStack;
        SegmentedVector<UsingScope, 8> m_usingScopeStack;
        unsigned m_yieldPoints { 0 };
        bool m_needsGeneratorification { false };

        Strong<SymbolTable> m_generatorFrameSymbolTable;
        // ModuleCode: the heap allocated function declarations of the module environment (see ResolvedLazyClosureVar).
        std::optional<int> m_moduleEnvironmentSymbolTableConstantIndex;
        HashSet<UniquedStringImpl*> m_lazyModuleFunctionDeclarations;

        enum FunctionVariableType : uint8_t { NormalFunctionVariable, TopLevelFunctionVariable };
        Vector<std::pair<FunctionMetadataNode*, FunctionVariableType>> m_functionsToInitialize;
        bool m_needToInitializeArguments { false };
        RestParameterNode* m_restParameter { nullptr };

        struct AsyncFuncParametersTryCatchInfo {
            RefPtr<Label> catchStartLabel { nullptr };
            RefPtr<RegisterID> thrownValue { nullptr };
        }; 
        std::optional<AsyncFuncParametersTryCatchInfo> m_asyncFuncParametersTryCatchInfo;

        template<typename EmitBytecodeFunctor>
        void asyncFuncParametersTryCatchWrap(NOESCAPE const EmitBytecodeFunctor&);

        Vector<TryRange> m_tryRanges;
        SegmentedVector<TryData, 8> m_tryData;
        Vector<std::pair<unsigned, unsigned>> m_expectedScopeDepths;

        struct OptionalChainTarget {
            Ref<Label> label;
            int textEndOffset;
        };
        Vector<OptionalChainTarget> m_optionalChainTargetStack;

        int m_nextConstantOffset { 0 };
        int m_statementsEndOffset { 0 };
        StatementNode* m_lastStatementWithProfileControlFlowAfter { nullptr };
        bool m_isInCaseTest { false };
        
        // Constant pool
        BorrowedIdentifierMap m_identifierMap;

        typedef HashMap<EncodedJSValueWithRepresentation, unsigned, EncodedJSValueWithRepresentationHash, EncodedJSValueWithRepresentationHashTraits> JSValueMap;
        JSValueMap m_jsValueMap;

        // Nearly every function loads these constants, so they get fixed slots instead of going through
        // m_jsValueMap. A slot holds the constant pool index plus one, or zero if the constant is not added yet.
        static constexpr int32_t minCommonInt32Constant = -1;
        static constexpr int32_t maxCommonInt32Constant = 8;
        static constexpr unsigned numberOfCommonInt32Constants = maxCommonInt32Constant - minCommonInt32Constant + 1;
        static constexpr unsigned numberOfCommonConstants = 4 + 2 * numberOfCommonInt32Constants;
        static std::optional<unsigned> commonConstantSlot(JSValue, SourceCodeRepresentation);
        std::array<unsigned, numberOfCommonConstants> m_commonConstantIndexPlusOne { };
        IdentifierStringMap m_stringMap;
        IdentifierBigIntMap m_bigIntMap;
        TemplateObjectDescriptorSet m_templateObjectDescriptorSet;
        TemplateDescriptorMap m_templateDescriptorMap;

        StaticPropertyAnalyzer m_staticPropertyAnalyzer;

        VM& m_vm;

        bool m_defaultAllowCallIgnoreResultOptimization { false };
        bool m_usesExceptions { false };
        bool m_expressionTooDeep { false };
        ParserError m_generatorBodyError;
        bool m_needsToResizeAsyncFunctionGenerator { false };
        bool m_isBuiltinFunction { false };
#if USE(BUN_JSC_ADDITIONS)
        bool m_isPrivateBuiltinFunction { false };
#endif
        bool m_isBuiltinDefaultClassConstructor { false };
        bool m_usesSloppyEval { false };
        bool m_allowTailCallOptimization { false };
        bool m_allowCallIgnoreResultOptimization { false };
        bool m_needsToUpdateArrowFunctionContext : 1;
        bool m_needsArguments : 1 { false };
        ECMAMode m_ecmaMode;
        DerivedContextType m_derivedContextType { DerivedContextType::None };

        struct CatchEntry {
            TryData* tryData;
            VirtualRegister exceptionRegister;
            VirtualRegister thrownValueRegister;
            VirtualRegister completionTypeRegister;
        };
        Vector<CatchEntry> m_exceptionHandlersToEmit;

        struct {
            JSTextPosition position;
            DebugHookType type { DidExecuteProgram };
        } m_lastDebugHook;
    };

    class StrictModeScope : private SetForScope<ECMAMode> {
    public:
        StrictModeScope(BytecodeGenerator& generator)
            : SetForScope(generator.m_ecmaMode, ECMAMode::strict())
        {
        }
    };

} // namespace JSC

namespace WTF {

void printInternal(PrintStream&, JSC::Variable::VariableKind);

} // namespace WTF
