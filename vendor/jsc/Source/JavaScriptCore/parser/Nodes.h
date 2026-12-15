/*
 *  Copyright (C) 1999-2000 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2025 Apple Inc. All rights reserved.
 *  Copyright (C) 2007 Cameron Zwarich (cwzwarich@uwaterloo.ca)
 *  Copyright (C) 2007 Maks Orlovich
 *  Copyright (C) 2007 Eric Seidel <eric@webkit.org>
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Library General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Library General Public License for more details.
 *
 *  You should have received a copy of the GNU Library General Public License
 *  along with this library; see the file COPYING.LIB.  If not, write to
 *  the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 *  Boston, MA 02110-1301, USA.
 *
 */

#pragma once

#include "BytecodeIntrinsicRegistry.h"
#include "ImplementationVisibility.h"
#include "JITCode.h"
#include "Label.h"
#include "ModuleScopeData.h"
#include "ParserArena.h"
#include "ParserModes.h"
#include "ParserTokens.h"
#include "ResultType.h"
#include "SourceCode.h"
#include "SymbolTable.h"
#include "UnlinkedFunctionExecutable.h"
#include "VariableEnvironment.h"
#include <wtf/FixedVector.h>
#include <wtf/MathExtras.h>
#include <wtf/SmallSet.h>

namespace JSC {

    enum OpcodeID : unsigned;

    class ArgumentListNode;
    class BytecodeGenerator;
    class FunctionMetadataNode;
    class FunctionParameters;
    class ModuleAnalyzer;
    class PropertyListNode;
    class ReadModifyResolveNode;
    class RegisterID;
    class ScopeNode;

    typedef SmallSet<UniquedStringImpl*> UniquedStringImplPtrSet;

    enum class Operator : uint8_t {
        Equal,
        PlusEq,
        MinusEq,
        MultEq,
        DivEq,
        PlusPlus,
        MinusMinus,
        BitAndEq,
        BitXOrEq,
        BitOrEq,
        ModEq,
        PowEq,
        CoalesceEq,
        OrEq,
        AndEq,
        LShift,
        RShift,
        URShift
    };
    
    enum class LogicalOperator : uint8_t {
        And,
        Or
    };

    enum FallThroughMode : uint8_t {
        FallThroughMeansTrue = 0,
        FallThroughMeansFalse = 1
    };
    inline FallThroughMode invert(FallThroughMode fallThroughMode) { return static_cast<FallThroughMode>(!fallThroughMode); }

    namespace DeclarationStacks {
        typedef Vector<FunctionMetadataNode*> FunctionStack;
    }

    struct SwitchInfo {
        enum class SwitchType : uint8_t { None, Immediate, Character, ImmediateList, CharacterList, String };
        uint32_t bytecodeOffset;
        SwitchType switchType;
    };

    enum class AssignmentContext : uint8_t {
        DeclarationStatement,
        ConstDeclarationStatement,
        UsingDeclarationStatement,
        AwaitUsingDeclarationStatement,
        AssignmentExpression
    };

    class ParserArenaFreeable {
    public:
        // ParserArenaFreeable objects are freed when the arena is deleted.
        // Destructors are not called. Clients must not call delete on such objects.
        void* operator new(size_t, ParserArena&);
    };

    class ParserArenaDeletable {
    public:
        virtual ~ParserArenaDeletable() { }

        // ParserArenaDeletable objects are deleted when the arena is deleted.
        // Clients must not call delete directly on such objects.
        template<typename T> void* operator new(size_t, ParserArena&);
    };

#define JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED_IMPL(__classToNew) \
        void* operator new(size_t size, ParserArena& parserArena) \
        { \
            return ParserArenaDeletable::operator new<__classToNew>(size, parserArena); \
        }

#define JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(__classToNew) \
    public: \
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED_IMPL(__classToNew) \
    private: \
        typedef int __thisIsHereToForceASemicolonAfterThisMacro UNUSED_TYPE_ALIAS

    DECLARE_ALLOCATOR_WITH_HEAP_IDENTIFIER(ParserArenaRoot);
    class ParserArenaRoot {
        WTF_DEPRECATED_MAKE_FAST_ALLOCATED_WITH_HEAP_IDENTIFIER(ParserArenaRoot, ParserArenaRoot);
    protected:
        ParserArenaRoot(ParserArena&);

    public:
        ParserArena& parserArena() LIFETIME_BOUND { return m_arena; }
        virtual ~ParserArenaRoot() { }

    protected:
        ParserArena m_arena;
    };

    class Node : public ParserArenaFreeable {
    protected:
        Node(const JSTokenLocation&);

    public:
        virtual ~Node() { }

        int startOffset() const { return m_position.offset; }
        int endOffset() const { return m_endOffset; }
        const JSTextPosition& position() const LIFETIME_BOUND { return m_position; }
        void setEndOffset(int offset) { m_endOffset = offset; }
        void setStartOffset(int offset) { m_position.offset = offset; }

        bool needsDebugHook() const { return m_needsDebugHook; }
        void setNeedsDebugHook() { m_needsDebugHook = true; }

    protected:
        JSTextPosition m_position;
        int m_endOffset { -1 };
        bool m_needsDebugHook { false };
    };

    class ExpressionNode : public Node {
    protected:
        ExpressionNode(const JSTokenLocation&, ResultType = ResultType::unknownType());

    public:
        virtual RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* destination = nullptr) = 0;

        virtual bool isNumber() const { return false; }
        virtual bool isString() const { return false; }
        virtual bool isBigInt() const { return false; }
        virtual bool isObjectLiteral() const { return false; }
        virtual bool isArrayLiteral() const { return false; }
        virtual bool isNull() const { return false; }
        virtual bool isPure(BytecodeGenerator&) const { return false; }        
        virtual bool isConstant() const { return false; }
        virtual bool isLocation() const { return false; }
        virtual bool isPrivateLocation() const { return false; }
        virtual bool isAssignmentLocation() const { return isLocation(); }
        virtual bool isResolveNode() const { return false; }
        virtual bool isAssignResolveNode() const { return false; }
        virtual bool isBracketAccessorNode() const { return false; }
        virtual bool isDotAccessorNode() const { return false; }
        virtual bool isDestructuringNode() const { return false; }
        virtual bool isBaseFuncExprNode() const { return false; }
        virtual bool isFuncExprNode() const { return false; }
        virtual bool isArrowFuncExprNode() const { return false; }
        virtual bool isClassExprNode() const { return false; }
        virtual bool isCommaNode() const { return false; }
        virtual bool isSimpleArray() const { return false; }
        virtual bool isAdd() const { return false; }
        virtual bool isSubtract() const { return false; }
        virtual bool isBoolean() const { return false; }
        virtual bool isThisNode() const { return false; }
        virtual bool isSpreadExpression() const { return false; }
        virtual bool isSuperNode() const { return false; }
        virtual bool isRegExpNode() const { return false; }
        virtual bool isImportNode() const { return false; }
        virtual bool isMetaProperty() const { return false; }
        virtual bool isNewTarget() const { return false; }
        virtual bool isImportMeta() const { return false; }
        virtual bool isBytecodeIntrinsicNode() const { return false; }
        virtual bool isBinaryOpNode() const { return false; }
        virtual bool isFunctionCall() const { return false; }
        virtual bool isDeleteNode() const { return false; }
        virtual bool isOptionalChain() const { return false; }
        virtual bool isOptionalCall() const { return false; }
        virtual bool isPrivateIdentifier() const { return false; }
        virtual bool isArgumentsLengthAccess(VM&) const { return false; }
        virtual bool isArguments(VM&) const { return false; }

        virtual void emitBytecodeInConditionContext(BytecodeGenerator&, Label&, Label&, FallThroughMode);

        ResultType resultDescriptor() const { return m_resultType; }

        bool isOptionalChainBase() const { return m_isOptionalChainBase; }
        void setIsOptionalChainBase() { m_isOptionalChainBase = true; }

        // Parentheses are otherwise transparent here, but `(x) = f` must not name f "x" the way
        // `x = f` does: the spec's IsIdentifierRef is false for a parenthesized operand.
        bool isParenthesized() const { return m_isParenthesized; }
        void setIsParenthesized() { m_isParenthesized = true; }

    private:
        ResultType m_resultType;
        bool m_isOptionalChainBase { false };
        bool m_isParenthesized { false };
    };

    class StatementNode : public Node {
    protected:
        StatementNode(const JSTokenLocation&);

    public:
        virtual void emitBytecode(BytecodeGenerator&, RegisterID* destination = nullptr) = 0;


        StatementNode* next() const { return m_next; }
        void setNext(StatementNode* next) { m_next = next; }

        virtual bool hasCompletionValue() const { return true; }
        virtual bool hasEarlyBreakOrContinue() const { return false; }

        virtual bool isEmptyStatement() const { return false; }
        virtual bool isDebuggerStatement() const { return false; }
        virtual bool isFunctionNode() const { return false; }
        virtual bool isReturnNode() const { return false; }
        virtual bool isExprStatement() const { return false; }
        virtual bool isBreak() const { return false; }
        virtual bool isContinue() const { return false; }
        virtual bool isLabel() const { return false; }
        virtual bool isBlock() const { return false; }
        virtual bool isFuncDeclNode() const { return false; }
        virtual bool isModuleDeclarationNode() const { return false; }
        virtual bool isForOfNode() const { return false; }
        virtual bool isDefineFieldNode() const { return false; }

    protected:
        StatementNode* m_next { nullptr };
    };

    class VariableEnvironmentNode : public ParserArenaDeletable {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(VariableEnvironmentNode);
    public:
        typedef DeclarationStacks::FunctionStack FunctionStack;

        VariableEnvironmentNode() = default;
        VariableEnvironmentNode(VariableEnvironment&& lexicalDeclaredVariables);
        VariableEnvironmentNode(VariableEnvironment&& lexicalDeclaredVariables, FunctionStack&&);

        VariableEnvironment& lexicalVariables() LIFETIME_BOUND { return m_lexicalVariables; }
        FunctionStack& functionStack() LIFETIME_BOUND { return m_functionStack; }

        bool hasUsingDeclaration() const { return m_lexicalVariables.hasUsingDeclaration(); }
        bool hasAwaitUsingDeclaration() const { return m_lexicalVariables.hasAwaitUsingDeclaration(); }
        unsigned usingDeclarationCount() const { return m_lexicalVariables.usingDeclarationCount(); }

    protected:
        VariableEnvironment m_lexicalVariables;
        FunctionStack m_functionStack;
    };

    class ConstantNode : public ExpressionNode {
    public:
        ConstantNode(const JSTokenLocation&, ResultType);
        bool isPure(BytecodeGenerator&) const override { return true; }
        bool isConstant() const  override { return true; }
        virtual JSValue jsValue(BytecodeGenerator&) const = 0;
    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) override;
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) override;
    };

    class NullNode final : public ConstantNode {
    public:
        NullNode(const JSTokenLocation&);

    private:
        bool isNull() const final { return true; }
        JSValue jsValue(BytecodeGenerator&) const final { return jsNull(); }
    };

    class BooleanNode final : public ConstantNode {
    public:
        BooleanNode(const JSTokenLocation&, bool value);
        bool value() { return m_value; }

    private:
        bool isBoolean() const final { return true; }
        JSValue jsValue(BytecodeGenerator&) const final { return jsBoolean(m_value); }

        bool m_value;
    };

    class NumberNode : public ConstantNode {
    public:
        NumberNode(const JSTokenLocation&, double value);
        double value() const { return m_value; }
        virtual bool isIntegerNode() const = 0;
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

    private:
        bool isNumber() const final { return true; }
        JSValue jsValue(BytecodeGenerator&) const override;

        double m_value;
    };

    class DoubleNode : public NumberNode {
    public:
        DoubleNode(const JSTokenLocation&, double value);

    private:
        bool isIntegerNode() const override { return false; }
    };

    // An integer node represent a number represented as an integer (e.g. 42 instead of 42., 42.0, 42e0)
    class IntegerNode final : public DoubleNode {
    public:
        IntegerNode(const JSTokenLocation&, double value);
        bool isIntegerNode() const final { return true; }
    };

    class StringNode final : public ConstantNode {
    public:
        StringNode(const JSTokenLocation&, UniquedStringImpl*);
        UniquedStringImpl* value() { return m_value; }

    private:
        bool isString() const final { return true; }
        JSValue jsValue(BytecodeGenerator&) const final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_value;
    };

    class BigIntNode final : public ConstantNode {
    public:
        BigIntNode(const JSTokenLocation&, UniquedStringImpl*, uint8_t radix);
        BigIntNode(const JSTokenLocation&, UniquedStringImpl*, uint8_t radix, bool sign);
        UniquedStringImpl* value() { return m_value; }

        UniquedStringImpl* identifier() const { return m_value; }
        uint8_t radix() const { return m_radix; }
        bool sign() const { return m_sign; }

    private:
        bool isBigInt() const final { return true; }
        JSValue jsValue(BytecodeGenerator&) const final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_value;
        const uint8_t m_radix;
        const bool m_sign;
    };

    class ThrowableExpressionData {
    public:
        ThrowableExpressionData() = default;
        
        ThrowableExpressionData(const JSTextPosition& divot, const JSTextPosition& start, const JSTextPosition& end)
            : m_divot(divot)
            , m_divotStart(start)
            , m_divotEnd(end)
        {
            checkConsistency();
        }

        void setExceptionSourceCode(const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd)
        {
            m_divot = divot;
            m_divotStart = divotStart;
            m_divotEnd = divotEnd;
            checkConsistency();
        }

        const JSTextPosition& divot() const LIFETIME_BOUND { return m_divot; }
        const JSTextPosition& divotStart() const LIFETIME_BOUND { return m_divotStart; }
        const JSTextPosition& divotEnd() const LIFETIME_BOUND { return m_divotEnd; }

        void checkConsistency() const
        {
            ASSERT(m_divot.offset >= m_divotStart.offset);
            ASSERT(m_divotEnd.offset >= m_divot.offset);
        }
    protected:
        RegisterID* emitThrowReferenceError(BytecodeGenerator&, ASCIILiteral message, RegisterID* dst = nullptr);

    private:
        JSTextPosition m_divot;
        JSTextPosition m_divotStart;
        JSTextPosition m_divotEnd;
    };

    class ThrowableSubExpressionData : public ThrowableExpressionData {
    public:
        ThrowableSubExpressionData()
            : m_subexpressionDivotOffset(0)
            , m_subexpressionEndOffset(0)
        {
        }

        ThrowableSubExpressionData(const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd)
            : ThrowableExpressionData(divot, divotStart, divotEnd)
            , m_subexpressionDivotOffset(0)
            , m_subexpressionEndOffset(0)
        {
        }

        void setSubexpressionInfo(const JSTextPosition& subexpressionDivot, int subexpressionOffset)
        {
            ASSERT(subexpressionDivot.offset <= divot().offset);
            // Overflow means we can't do this safely, so just point at the primary divot.
            if ((divot() - subexpressionDivot.offset) & ~0xFFFF)
                return;
            if ((divotEnd() - subexpressionOffset) & ~0xFFFF)
                return;
            m_subexpressionDivotOffset = divot() - subexpressionDivot.offset;
            m_subexpressionEndOffset = divotEnd() - subexpressionOffset;
        }

        JSTextPosition subexpressionDivot() { return divot() - static_cast<int>(m_subexpressionDivotOffset); }
        JSTextPosition subexpressionStart() { return divotStart(); }
        JSTextPosition subexpressionEnd() { return divotEnd() - static_cast<int>(m_subexpressionEndOffset); }

    protected:
        uint16_t m_subexpressionDivotOffset;
        uint16_t m_subexpressionEndOffset;
    };
    
    class ThrowablePrefixedSubExpressionData : public ThrowableExpressionData {
    public:
        ThrowablePrefixedSubExpressionData()
            : m_subexpressionDivotOffset(0)
            , m_subexpressionStartOffset(0)
        {
        }

        ThrowablePrefixedSubExpressionData(const JSTextPosition& divot, const JSTextPosition& start, const JSTextPosition& end)
            : ThrowableExpressionData(divot, start, end)
            , m_subexpressionDivotOffset(0)
            , m_subexpressionStartOffset(0)
        {
        }

        void setSubexpressionInfo(const JSTextPosition& subexpressionDivot, int subexpressionOffset)
        {
            ASSERT(subexpressionDivot.offset >= divot().offset);
            // Overflow means we can't do this safely, so just point at the primary divot.
            if ((subexpressionDivot.offset - divot()) & ~0xFFFF) 
                return;
            if ((subexpressionOffset - divotStart()) & ~0xFFFF) 
                return;
            m_subexpressionDivotOffset = subexpressionDivot.offset - divot();
            m_subexpressionStartOffset = subexpressionOffset - divotStart();
        }

        JSTextPosition subexpressionDivot() { return divot() + static_cast<int>(m_subexpressionDivotOffset); }
        JSTextPosition subexpressionStart() { return divotStart() + static_cast<int>(m_subexpressionStartOffset); }
        JSTextPosition subexpressionEnd() { return divotEnd(); }

    protected:
        uint16_t m_subexpressionDivotOffset;
        uint16_t m_subexpressionStartOffset;
    };

    class TemplateExpressionListNode final : public ParserArenaFreeable {
    public:
        TemplateExpressionListNode(ExpressionNode*);
        TemplateExpressionListNode(TemplateExpressionListNode*, ExpressionNode*);

        ExpressionNode* value() { return m_node; }
        TemplateExpressionListNode* next() { return m_next; }

    private:
        TemplateExpressionListNode* m_next { nullptr };
        ExpressionNode* m_node { nullptr };
    };

    class TemplateStringNode final : public ExpressionNode {
    public:
        TemplateStringNode(const JSTokenLocation&, UniquedStringImpl* cooked, UniquedStringImpl* raw);

        UniquedStringImpl* cooked() { return m_cooked; }
        UniquedStringImpl* raw() { return m_raw; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_cooked;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_raw;
    };

    class TemplateStringListNode final : public ParserArenaFreeable {
    public:
        TemplateStringListNode(TemplateStringNode*);
        TemplateStringListNode(TemplateStringListNode*, TemplateStringNode*);

        TemplateStringNode* value() { return m_node; }
        TemplateStringListNode* next() { return m_next; }

    private:
        TemplateStringListNode* m_next { nullptr };
        TemplateStringNode* m_node { nullptr };
    };

    class TemplateLiteralNode final : public ExpressionNode {
    public:
        TemplateLiteralNode(const JSTokenLocation&, TemplateStringListNode*);
        TemplateLiteralNode(const JSTokenLocation&, TemplateStringListNode*, TemplateExpressionListNode*);

        TemplateStringListNode* templateStrings() const { return m_templateStrings; }
        TemplateExpressionListNode* templateExpressions() const { return m_templateExpressions; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        TemplateStringListNode* m_templateStrings;
        TemplateExpressionListNode* m_templateExpressions;
    };

    class TaggedTemplateNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        TaggedTemplateNode(const JSTokenLocation&, ExpressionNode*, TemplateLiteralNode*);

        TemplateLiteralNode* templateLiteral() const { return m_templateLiteral; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_tag;
        TemplateLiteralNode* m_templateLiteral;
    };

    class RegExpNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        RegExpNode(const JSTokenLocation&, UniquedStringImpl* pattern, UniquedStringImpl* flags);

        // For a literal that is the receiver of a call to the method with that name, as in /x/.test(string).
        RegisterID* emitBytecodeAsReceiverOfCallTo(BytecodeGenerator&, RegisterID* dst, UniquedStringImpl* method);

    private:
        bool isRegExpNode() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        RegisterID* emit(BytecodeGenerator&, RegisterID* dst, UniquedStringImpl* receiverOfCallTo);

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_pattern;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_flags;
    };

    class ThisNode final : public ExpressionNode {
    public:
        ThisNode(const JSTokenLocation&);

    private:
        bool isThisNode() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class SuperNode final : public ExpressionNode {
    public:
        SuperNode(const JSTokenLocation&);

    private:
        bool isSuperNode() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class ImportNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        ImportNode(const JSTokenLocation&, ExpressionNode*, ExpressionNode*, bool deferred);

    private:
        bool isImportNode() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
        ExpressionNode* m_option;
        bool m_deferred;
    };

    class MetaPropertyNode : public ExpressionNode {
    public:
        MetaPropertyNode(const JSTokenLocation&);

    private:
        bool isMetaProperty() const final { return true; }
    };

    class NewTargetNode final : public MetaPropertyNode {
    public:
        NewTargetNode(const JSTokenLocation&);

    private:
        bool isNewTarget() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class ImportMetaNode final : public MetaPropertyNode {
    public:
        ImportMetaNode(const JSTokenLocation&, ExpressionNode*);

    private:
        bool isImportMeta() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
    };

    class ResolveNode final : public ExpressionNode {
    public:
        ResolveNode(const JSTokenLocation&, UniquedStringImpl*, const JSTextPosition& start);

        UniquedStringImpl* ident() const { return m_ident; }
        bool isArguments(VM& vm) const final { return m_ident == vm.propertyNames->arguments.impl(); }
        bool getFromScopeCanThrow(BytecodeGenerator&) const;

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isPure(BytecodeGenerator&) const final;
        bool isLocation() const final { return true; }
        bool isResolveNode() const final { return true; }

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        JSTextPosition m_start;
    };

    // Dummy expression to hold the LHS of `#x in obj`.
    class PrivateIdentifierNode final : public ExpressionNode {
    public:
        PrivateIdentifierNode(const JSTokenLocation&, UniquedStringImpl*);

        UniquedStringImpl* ident() const { return m_ident; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final { RELEASE_ASSERT_NOT_REACHED(); }

        bool isPrivateIdentifier() const final { return true; }

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class ElementNode final : public ParserArenaFreeable {
    public:
        ElementNode(int elision, ExpressionNode*);
        ElementNode(ElementNode*, int elision, ExpressionNode*);

        int elision() const { return m_elision; }
        ExpressionNode* value() { return m_node; }
        ElementNode* next() { return m_next; }

    private:
        ElementNode* m_next { nullptr };
        ExpressionNode* m_node;
        int m_elision;
    };

    class ConstantArrayElements final : public ParserArenaDeletable {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ConstantArrayElements);
    public:
        ConstantArrayElements(std::span<const JSValue> values, std::span<const unsigned> int32DoubleLiteralIndices, IndexingType indexingType)
            : m_values(values)
            , m_int32DoubleLiteralIndices(int32DoubleLiteralIndices)
            , m_indexingType(indexingType)
        {
        }

        std::span<const JSValue> values() const LIFETIME_BOUND { return m_values.span(); }
        IndexingType indexingType() const { return m_indexingType; }

        void forEach(const ConstInvocable<void(JSValue, SourceCodeRepresentation)> auto& functor) const { forEach(values(), m_int32DoubleLiteralIndices.span(), functor); }

        static void forEach(std::span<const JSValue> values, std::span<const unsigned> int32DoubleLiteralIndices, const ConstInvocable<void(JSValue, SourceCodeRepresentation)> auto& functor)
        {
            size_t nextInt32DoubleLiteral = 0;
            for (size_t index = 0; index < values.size(); ++index) {
                JSValue value = values[index];
                if (value.isNull()) {
                    functor(value, SourceCodeRepresentation::Other);
                    continue;
                }
                bool isInt32DoubleLiteral = nextInt32DoubleLiteral < int32DoubleLiteralIndices.size() && int32DoubleLiteralIndices[nextInt32DoubleLiteral] == index;
                if (isInt32DoubleLiteral)
                    ++nextInt32DoubleLiteral;
                functor(value, value.isInt32() && !isInt32DoubleLiteral ? SourceCodeRepresentation::Integer : SourceCodeRepresentation::Double);
            }
        }

        static ExpressionNode* createNode(ParserArena&, const JSTokenLocation&, JSValue, SourceCodeRepresentation);

    private:
        FixedVector<JSValue> m_values;
        // Ascending indices of elements like `1.0`: an int32 value written as a double literal, which must stay a double constant.
        FixedVector<unsigned> m_int32DoubleLiteralIndices;
        IndexingType m_indexingType;
    };

    class ArrayNode final : public ExpressionNode {
    public:
        ArrayNode(const JSTokenLocation&, int elision);
        ArrayNode(const JSTokenLocation&, ElementNode*);
        ArrayNode(const JSTokenLocation&, int elision, ElementNode*);
        ArrayNode(const JSTokenLocation&, ConstantArrayElements*);

        bool isArrayLiteral() const final { return true; }

        ArgumentListNode* toArgumentList(ParserArena&, int) const;

        // A literal with constantElements() has no ElementNode list, so check that first: a null elements()
        // alone does not mean the literal is empty.
        ElementNode* elements() const
        {
            ASSERT(!m_constantElements);
            return m_element;
        }
        const ConstantArrayElements* constantElements() const { return m_constantElements; }

        // True if any array slot is a hole, either between elements or trailing. Spread-based
        // emission (op_new_array_with_spread, op_call_varargs_with_spread) cannot express holes.
        bool hasElision() const;
    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isSimpleArray() const final;

        ElementNode* m_element;
        ConstantArrayElements* m_constantElements { nullptr };
        int m_elision;
    };

    enum class ClassElementTag : uint8_t { No, Instance, Static, LastTag };
    class PropertyNode final : public ParserArenaFreeable {
    public:
        friend class ObjectLiteralNode;

        enum Type : uint16_t { Constant = 1, Getter = 2, Setter = 4, Computed = 8, Shorthand = 16, Spread = 32, PrivateField = 64, PrivateMethod = 128, PrivateSetter = 256, PrivateGetter = 512, Block = 1024 };

        PropertyNode(UniquedStringImpl*, Type, SuperBinding, ClassElementTag);
        PropertyNode(UniquedStringImpl*, ExpressionNode*, Type, SuperBinding, ClassElementTag);
        PropertyNode(ExpressionNode*, Type, SuperBinding, ClassElementTag);
        PropertyNode(ExpressionNode* propertyName, ExpressionNode*, Type, SuperBinding, ClassElementTag);
        PropertyNode(UniquedStringImpl*, ExpressionNode* propertyName, ExpressionNode*, Type, SuperBinding, ClassElementTag);

        ExpressionNode* expressionName() const { return m_expression; }
        UniquedStringImpl* name() const { return m_name; }

        Type type() const { return static_cast<Type>(m_type); }
        bool needsSuperBinding() const { return m_needsSuperBinding; }
        bool isClassProperty() const { return static_cast<ClassElementTag>(m_classElementTag) != ClassElementTag::No; }
        bool isStaticClassProperty() const { return static_cast<ClassElementTag>(m_classElementTag) == ClassElementTag::Static; }
        bool isInstanceClassProperty() const { return static_cast<ClassElementTag>(m_classElementTag) == ClassElementTag::Instance; }
        bool isClassField() const { return isClassProperty() && !needsSuperBinding(); }
        bool isInstanceClassField() const { return isInstanceClassProperty() && !needsSuperBinding(); }
        bool isStaticClassField() const { return isStaticClassProperty() && !needsSuperBinding(); }
        bool isStaticClassBlock() const { return m_type & Block; }
        bool isStaticClassElement() const { return isStaticClassBlock() || isStaticClassField(); }
        bool isOverriddenByDuplicate() const { return m_isOverriddenByDuplicate; }
        bool isPrivate() const { return m_type & (PrivateField | PrivateMethod | PrivateGetter | PrivateSetter); }
        bool hasComputedName() const { return m_expression; }
        bool isComputedClassField() const { return isClassField() && hasComputedName(); }
        void setIsOverriddenByDuplicate() { m_isOverriddenByDuplicate = true; }

        ALWAYS_INLINE static bool isUnderscoreProtoSetter(VM& vm, const PropertyNode& node)
        {
            return isUnderscoreProtoSetter(vm, node.name(), node.type(), node.needsSuperBinding(), node.isClassProperty());
        }

        ALWAYS_INLINE static bool isUnderscoreProtoSetter(VM& vm, UniquedStringImpl* name, Type type, bool needsSuperBinding, bool isClassProperty)
        {
            return name && name == vm.propertyNames->underscoreProto.impl() && type == Type::Constant && !needsSuperBinding && !isClassProperty;
        }

    private:
        friend class PropertyListNode;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* m_name { nullptr };
        ExpressionNode* m_expression { nullptr };
        ExpressionNode* m_assign { nullptr };
        unsigned m_type : 11;
        unsigned m_needsSuperBinding : 1;
        static_assert(1 << 2 > static_cast<unsigned>(ClassElementTag::LastTag), "ClassElementTag shouldn't use more than two bits");
        unsigned m_classElementTag : 2;
        unsigned m_isOverriddenByDuplicate : 1 { false };
    };

    class PropertyListNode final : public ExpressionNode {
    public:
        friend class ObjectLiteralNode;

        PropertyListNode(const JSTokenLocation&, PropertyNode*);
        PropertyListNode(const JSTokenLocation&, PropertyNode*, PropertyListNode*);

        NODELETE bool hasStaticallyNamedProperty(UniquedStringImpl* propName);
        bool isComputedClassField() const
        {
            return m_node->isComputedClassField();
        }
        bool isInstanceClassField() const
        {
            return m_node->isInstanceClassField();
        }
        NODELETE bool hasInstanceFields() const;

        bool isStaticClassField() const
        {
            return m_node->isStaticClassField();
        }

        bool isStaticClassBlock() const
        {
            return m_node->isStaticClassBlock();
        }

        bool isStaticClassElement() const
        {
            return m_node->isStaticClassElement();
        }

        void setHasPrivateAccessors(bool hasPrivateAccessors)
        {
            m_hasPrivateAccessors = hasPrivateAccessors;
        }

        bool hasPrivateAccessors() const
        {
            return m_hasPrivateAccessors;
        }

        NODELETE static bool shouldCreateLexicalScopeForClass(PropertyListNode*);

        RegisterID* emitBytecode(BytecodeGenerator&, RegisterID*, RegisterID*, Vector<UnlinkedFunctionExecutable::ClassElementDefinition>*, Vector<UnlinkedFunctionExecutable::ClassElementDefinition>*);

        void emitDeclarePrivateFieldNames(BytecodeGenerator&, RegisterID* scope);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        void emitPutConstantProperty(BytecodeGenerator&, RegisterID*, PropertyNode&);
        void emitSaveComputedFieldName(BytecodeGenerator&, PropertyNode&);

        PropertyNode* m_node;
        PropertyListNode* m_next { nullptr };
        bool m_hasPrivateAccessors { false };
    };

    class ObjectLiteralNode final : public ExpressionNode {
    public:
        ObjectLiteralNode(const JSTokenLocation&);
        ObjectLiteralNode(const JSTokenLocation&, PropertyListNode*);
        bool isObjectLiteral() const final { return true; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        PropertyListNode* m_list;
    };
    
    class BracketAccessorNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        BracketAccessorNode(const JSTokenLocation&, ExpressionNode* base, ExpressionNode* subscript, bool subscriptHasAssignments);

        ExpressionNode* base() const { return m_base; }
        ExpressionNode* subscript() const { return m_subscript; }

        bool subscriptHasAssignments() const { return m_subscriptHasAssignments; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isLocation() const final { return true; }
        bool isBracketAccessorNode() const final { return true; }

        ExpressionNode* m_base;
        ExpressionNode* m_subscript;
        bool m_subscriptHasAssignments;
    };

    enum class DotType { Name, PrivateMember };
    class BaseDotNode : public ExpressionNode {
    public:
        BaseDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType);

        ExpressionNode* base() const { return m_base; }
        UniquedStringImpl* ident() const { return m_ident; }
        DotType type() const { return m_type; }
        bool isPrivateMember() const { return m_type == DotType::PrivateMember; }
        bool isArgumentsLengthAccess(VM& vm) const final { return m_base->isArguments(vm) && ident() == vm.propertyNames->length.impl(); }

        RegisterID* emitGetPropertyValue(BytecodeGenerator&, RegisterID* dst, RegisterID* base, RefPtr<RegisterID>& thisValue);
        RegisterID* emitGetPropertyValue(BytecodeGenerator&, RegisterID* dst, RegisterID* base);
        RegisterID* emitPutProperty(BytecodeGenerator&, RegisterID* base, RegisterID* value, RefPtr<RegisterID>& thisValue);
        RegisterID* emitPutProperty(BytecodeGenerator&, RegisterID* base, RegisterID* value);

    protected:
        ExpressionNode* m_base;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        DotType m_type;
    };

    class DotAccessorNode final : public BaseDotNode, public ThrowableExpressionData {
    public:
        DotAccessorNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType);

        ExpressionNode* base() const { return m_base; }
        UniquedStringImpl* ident() const { return m_ident; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isLocation() const final { return true; }
        bool isPrivateLocation() const override { return m_type == DotType::PrivateMember; }
        bool isDotAccessorNode() const final { return true; }
    };

    class SpreadExpressionNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        SpreadExpressionNode(const JSTokenLocation&, ExpressionNode*);
        
        ExpressionNode* expression() const { return m_expression; }
        
    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        
        bool isSpreadExpression() const final { return true; }
        ExpressionNode* m_expression;
    };
    
    class ObjectSpreadExpressionNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        ObjectSpreadExpressionNode(const JSTokenLocation&, ExpressionNode*);
        
        ExpressionNode* expression() const { return m_expression; }
        
    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        
        ExpressionNode* m_expression;
    };

    class ArgumentListNode final : public ExpressionNode {
    public:
        ArgumentListNode(const JSTokenLocation&, ExpressionNode*);
        ArgumentListNode(const JSTokenLocation&, ArgumentListNode*, ExpressionNode*);

        ArgumentListNode* m_next { nullptr };
        ExpressionNode* m_expr;

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class ArgumentsNode final : public ParserArenaFreeable {
    public:
        ArgumentsNode();
        ArgumentsNode(ArgumentListNode*, bool hasAssignments);

        bool hasAssignments() const { return m_hasAssignments; }

        ArgumentListNode* m_listNode;
    private:
        bool m_hasAssignments { false };
    };

    class NewExprNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        NewExprNode(const JSTokenLocation&, ExpressionNode*);
        NewExprNode(const JSTokenLocation&, ExpressionNode*, ArgumentsNode*);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
        ArgumentsNode* m_args;
    };

    class EvalFunctionCallNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        EvalFunctionCallNode(const JSTokenLocation&, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isFunctionCall() const final { return true; }

        ArgumentsNode* m_args;
    };

    class FunctionCallValueNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        FunctionCallValueNode(const JSTokenLocation&, ExpressionNode*, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isFunctionCall() const final { return true; }
        bool isOptionalCall() const final { return m_isOptionalCall; }

        ExpressionNode* m_expr;
        ArgumentsNode* m_args;
        bool m_isOptionalCall;
    };

    class StaticBlockFunctionCallNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        StaticBlockFunctionCallNode(const JSTokenLocation&, ExpressionNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isFunctionCall() const final { return true; }

        ExpressionNode* m_expr { nullptr };
    };

    class FunctionCallResolveNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        FunctionCallResolveNode(const JSTokenLocation&, UniquedStringImpl*, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isFunctionCall() const final { return true; }
        bool isOptionalCall() const final { return m_isOptionalCall; }

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        ArgumentsNode* m_args;
        bool m_isOptionalCall;
    };
    
    class FunctionCallBracketNode final : public ExpressionNode, public ThrowableSubExpressionData {
    public:
        FunctionCallBracketNode(const JSTokenLocation&, ExpressionNode* base, ExpressionNode* subscript, bool subscriptHasAssignments, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isFunctionCall() const final { return true; }
        bool isOptionalCall() const final { return m_isOptionalCall; }

        ExpressionNode* m_base;
        ExpressionNode* m_subscript;
        ArgumentsNode* m_args;
        bool m_subscriptHasAssignments;
        bool m_isOptionalCall;
    };

    class FunctionCallDotNode : public BaseDotNode, public ThrowableSubExpressionData {
    public:
        FunctionCallDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) override;

    protected:
        bool isFunctionCall() const final { return true; }
        bool isOptionalCall() const final { return m_isOptionalCall; }

        ArgumentsNode* m_args;
        bool m_isOptionalCall;
    };

    class BytecodeIntrinsicNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        enum class Type : uint8_t {
            Constant,
            Function
        };

        BytecodeIntrinsicNode(Type, const JSTokenLocation&, BytecodeIntrinsicRegistry::Entry, UniquedStringImpl*, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

        bool isBytecodeIntrinsicNode() const final { return true; }

        Type type() const { return m_type; }
        BytecodeIntrinsicRegistry::Entry entry() const { return m_entry; }
        UniquedStringImpl* ident() const { return m_ident; }

#define JSC_DECLARE_BYTECODE_INTRINSIC_FUNCTIONS(name) RegisterID* emit_intrinsic_##name(BytecodeGenerator&, RegisterID*);
        JSC_COMMON_BYTECODE_INTRINSIC_FUNCTIONS_EACH_NAME(JSC_DECLARE_BYTECODE_INTRINSIC_FUNCTIONS)
        JSC_COMMON_BYTECODE_INTRINSIC_CONSTANTS_EACH_NAME(JSC_DECLARE_BYTECODE_INTRINSIC_FUNCTIONS)
#undef JSC_DECLARE_BYTECODE_INTRINSIC_FUNCTIONS

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isFunctionCall() const final { return m_type == Type::Function; }

        BytecodeIntrinsicRegistry::Entry m_entry;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        ArgumentsNode* m_args;
        Type m_type;
    };

    class CallFunctionCallDotNode final : public FunctionCallDotNode {
    public:
        CallFunctionCallDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall, size_t distanceToInnermostCallOrApply);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        size_t m_distanceToInnermostCallOrApply;
    };

    class ApplyFunctionCallDotNode final : public FunctionCallDotNode {
    public:
        ApplyFunctionCallDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall, size_t distanceToInnermostCallOrApply);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        size_t m_distanceToInnermostCallOrApply;
    };

    class HasOwnPropertyFunctionCallDotNode final : public FunctionCallDotNode {
    public:
        HasOwnPropertyFunctionCallDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class ReflectConstructFunctionCallDotNode final : public FunctionCallDotNode {
    public:
        ReflectConstructFunctionCallDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, ArgumentsNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd, bool isOptionalCall);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class DeleteResolveNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        DeleteResolveNode(const JSTokenLocation&, UniquedStringImpl*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isDeleteNode() const final { return true; }

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class DeleteBracketNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        DeleteBracketNode(const JSTokenLocation&, ExpressionNode* base, ExpressionNode* subscript, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isDeleteNode() const final { return true; }

        ExpressionNode* m_base;
        ExpressionNode* m_subscript;
    };

    class DeleteDotNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        DeleteDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isDeleteNode() const final { return true; }

        ExpressionNode* m_base;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class DeleteValueNode final : public ExpressionNode {
    public:
        DeleteValueNode(const JSTokenLocation&, ExpressionNode*);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isDeleteNode() const final { return true; }

        ExpressionNode* m_expr;
    };

    class VoidNode final : public ExpressionNode {
    public:
        VoidNode(const JSTokenLocation&, ExpressionNode*);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
    };

    class TypeOfResolveNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        TypeOfResolveNode(const JSTokenLocation&, UniquedStringImpl*, const JSTextPosition&, const JSTextPosition&, const JSTextPosition&);

        UniquedStringImpl* ident() const { return m_ident; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class TypeOfValueNode final : public ExpressionNode {
    public:
        TypeOfValueNode(const JSTokenLocation&, ExpressionNode*);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
    };

    class PrefixNode : public ExpressionNode, public ThrowablePrefixedSubExpressionData {
    public:
        PrefixNode(const JSTokenLocation&, ExpressionNode*, Operator, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    protected:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) override;
        virtual RefPtr<RegisterID> emitResolve(BytecodeGenerator&, RegisterID* = nullptr);
        virtual RefPtr<RegisterID> emitBracket(BytecodeGenerator&, RegisterID* = nullptr);
        virtual RefPtr<RegisterID> emitDot(BytecodeGenerator&, RegisterID* = nullptr);

        ExpressionNode* m_expr;
        Operator m_operator;
    };

    class PostfixNode final : public PrefixNode {
    public:
        PostfixNode(const JSTokenLocation&, ExpressionNode*, Operator, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        RefPtr<RegisterID> emitResolve(BytecodeGenerator&, RegisterID* = nullptr) final;
        RefPtr<RegisterID> emitBracket(BytecodeGenerator&, RegisterID* = nullptr) final;
        RefPtr<RegisterID> emitDot(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class UnaryOpNode : public ExpressionNode {
    public:
        UnaryOpNode(const JSTokenLocation&, ResultType, ExpressionNode*, OpcodeID);

    protected:
        ExpressionNode* expr() { return m_expr; }
        const ExpressionNode* expr() const { return m_expr; }
        OpcodeID opcodeID() const { return m_opcodeID; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) override;

        ExpressionNode* m_expr;
        OpcodeID m_opcodeID;
    };

    class UnaryPlusNode final : public UnaryOpNode {
    public:
        UnaryPlusNode(const JSTokenLocation&, ExpressionNode*);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class NegateNode final : public UnaryOpNode {
    public:
        NegateNode(const JSTokenLocation&, ExpressionNode*);
    };

    class BitwiseNotNode final : public UnaryOpNode {
    public:
        BitwiseNotNode(const JSTokenLocation&, ExpressionNode*);
    };
 
    class LogicalNotNode final : public UnaryOpNode {
    public:
        LogicalNotNode(const JSTokenLocation&, ExpressionNode*);
    private:
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) final;
    };

    class BinaryOpNode : public ExpressionNode {
    public:
        BinaryOpNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, OpcodeID, bool rightHasAssignments);
        BinaryOpNode(const JSTokenLocation&, ResultType, ExpressionNode* expr1, ExpressionNode* expr2, OpcodeID, bool rightHasAssignments);

        RegisterID* emitStrcat(BytecodeGenerator&, RegisterID* destination, RegisterID* lhs = nullptr, ReadModifyResolveNode* emitExpressionInfoForMe = nullptr);
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) override;

        ExpressionNode* lhs() { return m_expr1; };
        ExpressionNode* rhs() { return m_expr2; };

        bool isBinaryOpNode() const override { return true; }

    private:
        enum class UInt32Result : uint8_t { UInt32, Constant, };

        void tryFoldToBranch(BytecodeGenerator&, TriState& branchCondition, ExpressionNode*& branchExpression);
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) override;

    protected:
        OpcodeID opcodeID() const { return m_opcodeID; }

    protected:
        bool m_rightHasAssignments;
        bool m_shouldToUnsignedResult { true };
    private:
        OpcodeID m_opcodeID;
    protected:
        ExpressionNode* m_expr1;
        ExpressionNode* m_expr2;
    };

    class PowNode final : public BinaryOpNode {
    public:
        PowNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class MultNode final : public BinaryOpNode {
    public:
        MultNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class DivNode final : public BinaryOpNode {
    public:
        DivNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class ModNode final : public BinaryOpNode {
    public:
        ModNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class AddNode final : public BinaryOpNode {
    public:
        AddNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);

        bool isAdd() const final { return true; }
    };

    class SubNode final : public BinaryOpNode {
    public:
        SubNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);

        bool isSubtract() const final { return true; }
    };

    class LeftShiftNode final : public BinaryOpNode {
    public:
        LeftShiftNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class RightShiftNode final : public BinaryOpNode {
    public:
        RightShiftNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class UnsignedRightShiftNode final : public BinaryOpNode {
    public:
        UnsignedRightShiftNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class LessNode final : public BinaryOpNode {
    public:
        LessNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class GreaterNode final : public BinaryOpNode {
    public:
        GreaterNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class LessEqNode final : public BinaryOpNode {
    public:
        LessEqNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class GreaterEqNode final : public BinaryOpNode {
    public:
        GreaterEqNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class ThrowableBinaryOpNode : public BinaryOpNode, public ThrowableExpressionData {
    public:
        ThrowableBinaryOpNode(const JSTokenLocation&, ResultType, ExpressionNode* expr1, ExpressionNode* expr2, OpcodeID, bool rightHasAssignments);
        ThrowableBinaryOpNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, OpcodeID, bool rightHasAssignments);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) override;
    };
    
    class InstanceOfNode final : public ThrowableBinaryOpNode {
    public:
        InstanceOfNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class InNode final : public ThrowableBinaryOpNode {
    public:
        InNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class EqualNode final : public BinaryOpNode {
    public:
        EqualNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class NotEqualNode final : public BinaryOpNode {
    public:
        NotEqualNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class StrictEqualNode final : public BinaryOpNode {
    public:
        StrictEqualNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class NotStrictEqualNode final : public BinaryOpNode {
    public:
        NotStrictEqualNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class BitAndNode final : public BinaryOpNode {
    public:
        BitAndNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class BitOrNode final : public BinaryOpNode {
    public:
        BitOrNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    class BitXOrNode final : public BinaryOpNode {
    public:
        BitXOrNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool rightHasAssignments);
    };

    // m_expr1 && m_expr2, m_expr1 || m_expr2
    class LogicalOpNode final : public ExpressionNode {
    public:
        LogicalOpNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, LogicalOperator);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) final;

        LogicalOperator m_operator;
        ExpressionNode* m_expr1;
        ExpressionNode* m_expr2;
    };

    class CoalesceNode final : public ExpressionNode {
    public:
        CoalesceNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, bool, int optionalChainEndOffset = -1);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) final;

        ExpressionNode* m_expr1;
        ExpressionNode* m_expr2;
        bool m_hasAbsorbedOptionalChain;
        int m_optionalChainEndOffset;
    };

    class OptionalChainNode final : public ExpressionNode {
    public:
        OptionalChainNode(const JSTokenLocation&, ExpressionNode*, bool);

        void setExpr(ExpressionNode* expr) { m_expr = expr; }
        ExpressionNode* expr() const { return m_expr; }

        void emitCallee(BytecodeGenerator&, RegisterID* function, RegisterID* thisRegister);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) final;

        bool isPrivateLocation() const final { return m_expr->isPrivateLocation(); }
        bool isOptionalChain() const final { return true; }

        ExpressionNode* m_expr;
        bool m_isOutermost;
    };

    // The ternary operator, "m_logical ? m_expr1 : m_expr2"
    class ConditionalNode final : public ExpressionNode {
    public:
        ConditionalNode(const JSTokenLocation&, ExpressionNode* logical, ExpressionNode* expr1, ExpressionNode* expr2);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) final;

        ExpressionNode* m_logical;
        ExpressionNode* m_expr1;
        ExpressionNode* m_expr2;
    };

    class ReadModifyResolveNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        ReadModifyResolveNode(const JSTokenLocation&, UniquedStringImpl*, Operator, ExpressionNode*  right, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        ExpressionNode* m_right;
        Operator m_operator;
        bool m_rightHasAssignments;
    };

    class ShortCircuitReadModifyResolveNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        ShortCircuitReadModifyResolveNode(const JSTokenLocation&, UniquedStringImpl*, Operator, ExpressionNode*  right, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        ExpressionNode* m_right;
        Operator m_operator;
        bool m_rightHasAssignments;
    };

    class AssignResolveNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        AssignResolveNode(const JSTokenLocation&, UniquedStringImpl*, ExpressionNode* right, AssignmentContext);
        bool isAssignResolveNode() const final { return true; }
        UniquedStringImpl* ident() const { return m_ident; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        ExpressionNode* m_right;
        AssignmentContext m_assignmentContext;
    };

    class ReadModifyBracketNode final : public ExpressionNode, public ThrowableSubExpressionData {
    public:
        ReadModifyBracketNode(const JSTokenLocation&, ExpressionNode* base, ExpressionNode* subscript, Operator, ExpressionNode* right, bool subscriptHasAssignments, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_base;
        ExpressionNode* m_subscript;
        ExpressionNode* m_right;
        Operator m_operator;
        bool m_subscriptHasAssignments : 1;
        bool m_rightHasAssignments : 1;
    };

    class ShortCircuitReadModifyBracketNode final : public ExpressionNode, public ThrowableSubExpressionData {
    public:
        ShortCircuitReadModifyBracketNode(const JSTokenLocation&, ExpressionNode* base, ExpressionNode* subscript, Operator, ExpressionNode* right, bool subscriptHasAssignments, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_base;
        ExpressionNode* m_subscript;
        ExpressionNode* m_right;
        Operator m_operator;
        bool m_subscriptHasAssignments : 1;
        bool m_rightHasAssignments : 1;
    };

    class AssignBracketNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        AssignBracketNode(const JSTokenLocation&, ExpressionNode* base, ExpressionNode* subscript, ExpressionNode* right, bool subscriptHasAssignments, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_base;
        ExpressionNode* m_subscript;
        ExpressionNode* m_right;
        bool m_subscriptHasAssignments : 1;
        bool m_rightHasAssignments : 1;
    };

    class AssignDotNode final : public BaseDotNode, public ThrowableExpressionData {
    public:
        AssignDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, ExpressionNode* right, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_right;
        bool m_rightHasAssignments;
    };

    class ReadModifyDotNode final : public BaseDotNode, public ThrowableSubExpressionData {
    public:
        ReadModifyDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, Operator, ExpressionNode* right, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_right;
        Operator m_operator;
        bool m_rightHasAssignments : 1;
    };

    class ShortCircuitReadModifyDotNode final : public BaseDotNode, public ThrowableSubExpressionData {
    public:
        ShortCircuitReadModifyDotNode(const JSTokenLocation&, ExpressionNode* base, UniquedStringImpl*, DotType, Operator, ExpressionNode* right, bool rightHasAssignments, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_right;
        Operator m_operator;
        bool m_rightHasAssignments : 1;
    };

    class AssignErrorNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        AssignErrorNode(const JSTokenLocation&, ExpressionNode*, const JSTextPosition& divot, const JSTextPosition& divotStart, const JSTextPosition& divotEnd);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_left;
    };
    
    class CommaNode final : public ExpressionNode {
    public:
        CommaNode(const JSTokenLocation&, ExpressionNode*);

        void setNext(CommaNode* next) { m_next = next; }
        CommaNode* next() { return m_next; }

        ExpressionNode* expr() const { return m_expr; }

    private:
        bool isCommaNode() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        void emitBytecodeInConditionContext(BytecodeGenerator&, Label& trueTarget, Label& falseTarget, FallThroughMode) final;

        ExpressionNode* m_expr;
        CommaNode* m_next { nullptr };
    };
    
    class SourceElements final : public ParserArenaFreeable {
    public:
        SourceElements();

        void append(StatementNode*);

        NODELETE StatementNode* singleStatement() const;
        StatementNode* firstStatement() const;
        NODELETE StatementNode* lastStatement() const;

        bool hasCompletionValue() const;
        bool hasEarlyBreakOrContinue() const;

        void emitBytecode(BytecodeGenerator&, RegisterID* destination, int endOffset);
        bool analyzeModule(ModuleAnalyzer&);

    private:
        StatementNode* m_head { nullptr };
        StatementNode* m_tail { nullptr };
    };

    class BlockNode final : public StatementNode, public VariableEnvironmentNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(BlockNode);
    public:
        BlockNode(const JSTokenLocation&, SourceElements*, VariableEnvironment&&, FunctionStack&&);

        StatementNode* singleStatement() const;
        StatementNode* lastStatement() const;

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool hasCompletionValue() const final;
        bool hasEarlyBreakOrContinue() const final;

        bool isBlock() const final { return true; }

        SourceElements* m_statements;
    };

    class EmptyStatementNode final : public StatementNode {
    public:
        EmptyStatementNode(const JSTokenLocation&);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool hasCompletionValue() const final { return false; }
        bool isEmptyStatement() const final { return true; }
    };
    
    class DebuggerStatementNode final : public StatementNode {
    public:
        DebuggerStatementNode(const JSTokenLocation&);

        bool hasCompletionValue() const final { return false; }
        bool isDebuggerStatement() const final { return true; }
        
    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class ExprStatementNode final : public StatementNode {
    public:
        ExprStatementNode(const JSTokenLocation&, ExpressionNode*);

        ExpressionNode* expr() const { return m_expr; }

    private:
        bool isExprStatement() const final { return true; }

        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
    };

    class DeclarationStatement final : public StatementNode {
    public:
        DeclarationStatement(const JSTokenLocation&, ExpressionNode*);
    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool hasCompletionValue() const final { return false; }

        ExpressionNode* m_expr;
    };

    class EmptyVarExpression final : public ExpressionNode {
    public:
        EmptyVarExpression(const JSTokenLocation&, UniquedStringImpl*);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class EmptyLetExpression final : public ExpressionNode {
    public:
        EmptyLetExpression(const JSTokenLocation&, UniquedStringImpl*);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class IfElseNode final : public StatementNode {
    public:
        IfElseNode(const JSTokenLocation&, ExpressionNode* condition, StatementNode* ifBlock, StatementNode* elseBlock);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        bool tryFoldBreakAndContinue(BytecodeGenerator&, StatementNode* ifBlock,
            Label*& trueTarget, FallThroughMode&);

        ExpressionNode* m_condition;
        StatementNode* m_ifBlock;
        StatementNode* m_elseBlock;
    };

    class DoWhileNode final : public StatementNode {
    public:
        DoWhileNode(const JSTokenLocation&, StatementNode*, ExpressionNode*);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        StatementNode* m_statement;
        ExpressionNode* m_expr;
    };

    class WhileNode final : public StatementNode {
    public:
        WhileNode(const JSTokenLocation&, ExpressionNode*, StatementNode*);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
        StatementNode* m_statement;
    };

    class ForNode final : public StatementNode, public VariableEnvironmentNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ForNode);
    public:
        ForNode(const JSTokenLocation&, ExpressionNode* expr1, ExpressionNode* expr2, ExpressionNode* expr3, StatementNode*, VariableEnvironment&&, bool initializerContainsClosure);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr1;
        ExpressionNode* m_expr2;
        ExpressionNode* m_expr3;
        StatementNode* m_statement;
        bool m_initializerContainsClosure;
    };
    
    class DestructuringPatternNode;
    
    class EnumerationNode : public StatementNode, public ThrowableExpressionData, public VariableEnvironmentNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(EnumerationNode);
    public:
        EnumerationNode(const JSTokenLocation&, ExpressionNode*, ExpressionNode*, StatementNode*, VariableEnvironment&&);

        ExpressionNode* lexpr() const { return m_lexpr; }
        ExpressionNode* expr() const { return m_expr; }

    protected:
        ExpressionNode* m_lexpr;
        ExpressionNode* m_expr;
        StatementNode* m_statement;
    };
    
    class ForInNode final : public EnumerationNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ForInNode);
    public:
        ForInNode(const JSTokenLocation&, ExpressionNode*, ExpressionNode*, StatementNode*, VariableEnvironment&&);

    private:
        RegisterID* tryGetBoundLocal(BytecodeGenerator&);
        void emitLoopHeader(BytecodeGenerator&, RegisterID* propertyName);

        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };
    
    class ForOfNode final : public EnumerationNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ForOfNode);
    public:
        ForOfNode(bool, const JSTokenLocation&, ExpressionNode*, ExpressionNode*, StatementNode*, VariableEnvironment&&);
        bool isForOfNode() const final { return true; }
        bool isForAwait() const { return m_isForAwait; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        const bool m_isForAwait;
    };

    class ContinueNode final : public StatementNode, public ThrowableExpressionData {
    public:
        ContinueNode(const JSTokenLocation&, UniquedStringImpl*);
        NODELETE Label* trivialTarget(BytecodeGenerator&);

    private:
        bool hasCompletionValue() const final { return false; }
        bool hasEarlyBreakOrContinue() const final { return true; }
        bool isContinue() const final { return true; }
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class BreakNode final : public StatementNode, public ThrowableExpressionData {
    public:
        BreakNode(const JSTokenLocation&, UniquedStringImpl*);
        NODELETE Label* trivialTarget(BytecodeGenerator&);

    private:
        bool hasCompletionValue() const final { return false; }
        bool hasEarlyBreakOrContinue() const final { return true; }
        bool isBreak() const final { return true; }
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
    };

    class ReturnNode final : public StatementNode, public ThrowableExpressionData {
    public:
        ReturnNode(const JSTokenLocation&, ExpressionNode* value);

        ExpressionNode* value() { return m_value; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isReturnNode() const final { return true; }

        ExpressionNode* m_value;
    };

    class WithNode final : public StatementNode {
    public:
        WithNode(const JSTokenLocation&, ExpressionNode*, StatementNode*, const JSTextPosition& divot, uint32_t expressionLength);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
        StatementNode* m_statement;
        JSTextPosition m_divot;
        uint32_t m_expressionLength;
    };

    class LabelNode final : public StatementNode, public ThrowableExpressionData {
    public:
        LabelNode(const JSTokenLocation&, UniquedStringImpl* name, StatementNode*);

        bool isLabel() const final { return true; }

    private:
        bool hasCompletionValue() const final { return m_statement->hasCompletionValue(); }
        bool hasEarlyBreakOrContinue() const final { return m_statement->hasEarlyBreakOrContinue(); }
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_name;
        StatementNode* m_statement;
    };

    class ThrowNode final : public StatementNode, public ThrowableExpressionData {
    public:
        ThrowNode(const JSTokenLocation&, ExpressionNode*);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
    };

    class TryNode final : public StatementNode, public VariableEnvironmentNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(TryNode);
    public:
        TryNode(const JSTokenLocation&, StatementNode* tryBlock, DestructuringPatternNode* catchPattern, StatementNode* catchBlock, VariableEnvironment&& catchEnvironment, StatementNode* finallyBlock);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        StatementNode* m_tryBlock;
        DestructuringPatternNode* m_catchPattern;
        StatementNode* m_catchBlock;
        StatementNode* m_finallyBlock;
    };

    class ScopeNode : public StatementNode, public ParserArenaRoot, public VariableEnvironmentNode {
    public:
        // ScopeNode is never directly instantiate. The life-cycle of its derived classes are
        // managed using std::unique_ptr. Hence, though ScopeNode extends VariableEnvironmentNode,
        // which in turn extends ParserArenaDeletable, we don't want to use ParserArenaDeletable's
        // new for allocation.
        using ParserArenaRoot::operator new;

        ScopeNode(ParserArena&, const JSTokenLocation& start, const JSTokenLocation& end, LexicallyScopedFeatures);
        ScopeNode(ParserArena&, const JSTokenLocation& start, const JSTokenLocation& end, const SourceCode&, SourceElements*, VariableEnvironment&&, FunctionStack&&, VariableEnvironment&&, CodeFeatures, LexicallyScopedFeatures, InnerArrowFunctionCodeFeatures);

        const SourceCode& source() const LIFETIME_BOUND { return m_source; }
        SourceID sourceID() const { return m_source.providerID(); }

        int startStartOffset() const { return m_startStartOffset; }

        CodeFeatures features() { return m_features; }
        LexicallyScopedFeatures lexicallyScopedFeatures() { return m_lexicallyScopedFeatures; }
        InnerArrowFunctionCodeFeatures innerArrowFunctionCodeFeatures() { return m_innerArrowFunctionCodeFeatures; }
        bool doAnyInnerArrowFunctionsUseAnyFeature() { return m_innerArrowFunctionCodeFeatures != NoInnerArrowFunctionFeatures; }
        bool doAnyInnerArrowFunctionsUseArguments() { return m_innerArrowFunctionCodeFeatures & ArgumentsInnerArrowFunctionFeature; }
        bool doAnyInnerArrowFunctionsUseSuperCall() { return m_innerArrowFunctionCodeFeatures & SuperCallInnerArrowFunctionFeature; }
        bool doAnyInnerArrowFunctionsUseSuperProperty() { return m_innerArrowFunctionCodeFeatures & SuperPropertyInnerArrowFunctionFeature; }
        bool doAnyInnerArrowFunctionsUseEval() { return m_innerArrowFunctionCodeFeatures & EvalInnerArrowFunctionFeature; }
        bool doAnyInnerArrowFunctionsUseThis() { return m_innerArrowFunctionCodeFeatures & ThisInnerArrowFunctionFeature; }
        bool doAnyInnerArrowFunctionsUseNewTarget() { return m_innerArrowFunctionCodeFeatures & NewTargetInnerArrowFunctionFeature; }

        bool usesEval() const { return m_features & EvalFeature; }
        bool hasShadowsArgumentsFeature() const { return m_features & ShadowsArgumentsFeature; }
        bool usesArguments() const { return (m_features & ArgumentsFeature) && !(m_features & ShadowsArgumentsFeature); }
        bool usesArrowFunction() const { return m_features & ArrowFunctionFeature; }
        bool isStrictMode() const { return m_lexicallyScopedFeatures & StrictModeLexicallyScopedFeature; }
        bool usesThis() const { return m_features & ThisFeature; }
        bool usesSuperCall() const { return m_features & SuperCallFeature; }
        bool usesSuperProperty() const { return m_features & SuperPropertyFeature; }
        bool usesNewTarget() const { return m_features & NewTargetFeature; }
        bool isAsyncFunctionWithoutAwait() const { return m_features & AsyncFunctionWithoutAwaitFeature; }
        bool needsActivation() const { return (hasCapturedVariables()) || (m_features & (EvalFeature | WithFeature)); }
        bool hasCapturedVariables() const { return m_varDeclarations.hasCapturedVariables(); }
        bool captures(UniquedStringImpl* uid) { return m_varDeclarations.captures(uid); }
        bool usesNonSimpleParameterList() const { return m_features & NonSimpleParameterListFeature; }

        bool needsNewTargetRegisterForThisScope() const
        {
            return usesSuperCall() || usesNewTarget();
        }

        VariableEnvironment& varDeclarations() LIFETIME_BOUND { return m_varDeclarations; }

        SourceElements* statements() const { return m_statements; }
        unsigned usedPrivateNameCount() const { return m_usedPrivateNameCount; }
        void setUsedPrivateNameCount(unsigned count) { m_usedPrivateNameCount = count; }

        StatementNode* singleStatement() const;

        bool isEmptyBody() const { return !m_statements; }

        bool hasCompletionValue() const override;
        bool hasEarlyBreakOrContinue() const override;

        void emitStatementsBytecode(BytecodeGenerator&, RegisterID* destination);
        
        bool analyzeModule(ModuleAnalyzer&);

    protected:
        unsigned m_startStartOffset;

    private:
        CodeFeatures m_features;
        LexicallyScopedFeatures m_lexicallyScopedFeatures;
        InnerArrowFunctionCodeFeatures m_innerArrowFunctionCodeFeatures;
        SourceCode m_source;
        VariableEnvironment m_varDeclarations;
        unsigned m_usedPrivateNameCount { 0 };
        SourceElements* m_statements;
    };

    class ProgramNode final : public ScopeNode {
    public:
        ProgramNode(ParserArena&, const JSTokenLocation& start, const JSTokenLocation& end, SourceElements*, VariableEnvironment&&, FunctionStack&&, VariableEnvironment&&, FunctionParameters*, const SourceCode&, CodeFeatures, LexicallyScopedFeatures, InnerArrowFunctionCodeFeatures, RefPtr<ModuleScopeData>&&);

        static constexpr bool scopeIsFunction = false;

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class EvalNode final : public ScopeNode {
    public:
        EvalNode(ParserArena&, const JSTokenLocation& start, const JSTokenLocation& end, SourceElements*, VariableEnvironment&&, FunctionStack&&, VariableEnvironment&&, FunctionParameters*, const SourceCode&, CodeFeatures, LexicallyScopedFeatures, InnerArrowFunctionCodeFeatures, RefPtr<ModuleScopeData>&&);

        static constexpr bool scopeIsFunction = false;

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class ModuleProgramNode final : public ScopeNode {
    public:
        ModuleProgramNode(ParserArena&, const JSTokenLocation& start, const JSTokenLocation& end, SourceElements*, VariableEnvironment&&, FunctionStack&&, VariableEnvironment&&, FunctionParameters*, const SourceCode&, CodeFeatures, LexicallyScopedFeatures, InnerArrowFunctionCodeFeatures, RefPtr<ModuleScopeData>&&);

        bool usesAwait() const { return m_usesAwait; }

        static constexpr bool scopeIsFunction = false;

        ModuleScopeData& moduleScopeData()
        {
            return m_moduleScopeData;
        }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        bool m_usesAwait;
        const Ref<ModuleScopeData> m_moduleScopeData;
    };

    class ModuleNameNode final : public Node {
    public:
        ModuleNameNode(const JSTokenLocation&, UniquedStringImpl* moduleName);

        UniquedStringImpl* moduleName() { return m_moduleName; }

    private:
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_moduleName;
    };

    class ImportSpecifierNode final : public Node {
    public:
        ImportSpecifierNode(const JSTokenLocation&, UniquedStringImpl* importedName, UniquedStringImpl* localName);

        UniquedStringImpl* importedName() { return m_importedName; }
        UniquedStringImpl* localName() { return m_localName; }

    private:
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_importedName;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_localName;
    };

    class ImportSpecifierListNode final : public ParserArenaDeletable {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ImportSpecifierListNode);
    public:
        typedef Vector<ImportSpecifierNode*, 3> Specifiers;

        const Specifiers& specifiers() const LIFETIME_BOUND { return m_specifiers; }
        void append(ImportSpecifierNode* specifier)
        {
            m_specifiers.append(specifier);
        }

    private:
        Specifiers m_specifiers;
    };

    class ImportAttributesListNode final : public ParserArenaDeletable {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ImportAttributesListNode);
    public:
        using Attributes = Vector<std::tuple<UniquedStringImpl*, UniquedStringImpl*>, 3>;

        const Attributes& attributes() const LIFETIME_BOUND { return m_attributes; }
        void append(UniquedStringImpl* key, UniquedStringImpl* value)
        {
            m_attributes.append(std::tuple { key, value });
        }

    private:
        Attributes m_attributes;
    };

    class ModuleDeclarationNode : public StatementNode {
    public:
        virtual bool analyzeModule(ModuleAnalyzer&) = 0;
        virtual bool isImportDeclarationNode() const { return false; }
        virtual bool hasAttributesList() const { return false; }
        bool hasCompletionValue() const override { return false; }
        bool isModuleDeclarationNode() const override { return true; }

    protected:
        ModuleDeclarationNode(const JSTokenLocation&);
    };

    class ImportDeclarationNode final : public ModuleDeclarationNode {
    public:
        enum class ImportType : uint8_t {
            Normal,
            Deferred
        };
        ImportDeclarationNode(const JSTokenLocation&, ImportType, ImportSpecifierListNode*, ModuleNameNode*, ImportAttributesListNode*);

        bool isImportDeclarationNode() const override { return true; }
        bool hasAttributesList() const override { return true; }

        ImportSpecifierListNode* specifierList() const { return m_specifierList; }
        ModuleNameNode* moduleName() const { return m_moduleName; }
        ImportAttributesListNode* attributesList() const { return m_attributesList; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        bool analyzeModule(ModuleAnalyzer&) final;

        ImportSpecifierListNode* m_specifierList;
        ModuleNameNode* m_moduleName;
        ImportAttributesListNode* m_attributesList;
        ImportType m_type;
    };

    class ExportAllDeclarationNode final : public ModuleDeclarationNode {
    public:
        ExportAllDeclarationNode(const JSTokenLocation&, ModuleNameNode*, ImportAttributesListNode*);

        bool hasAttributesList() const override { return true; }

        ModuleNameNode* moduleName() const { return m_moduleName; }
        ImportAttributesListNode* attributesList() const { return m_attributesList; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        bool analyzeModule(ModuleAnalyzer&) final;

        ModuleNameNode* m_moduleName;
        ImportAttributesListNode* m_attributesList;
    };

    class ExportDefaultDeclarationNode final : public ModuleDeclarationNode {
    public:
        ExportDefaultDeclarationNode(const JSTokenLocation&, StatementNode*, UniquedStringImpl* localName);

        const StatementNode& declaration() const { return *m_declaration; }
        UniquedStringImpl* localName() const { return m_localName; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        bool analyzeModule(ModuleAnalyzer&) final;
        StatementNode* m_declaration;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_localName;
    };

    class ExportLocalDeclarationNode final : public ModuleDeclarationNode {
    public:
        ExportLocalDeclarationNode(const JSTokenLocation&, StatementNode*);

        const StatementNode& declaration() const { return *m_declaration; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        bool analyzeModule(ModuleAnalyzer&) final;
        StatementNode* m_declaration;
    };

    class ExportSpecifierNode final : public Node {
    public:
        ExportSpecifierNode(const JSTokenLocation&, UniquedStringImpl* localName, UniquedStringImpl* exportedName);

        UniquedStringImpl* exportedName() { return m_exportedName; }
        UniquedStringImpl* localName() { return m_localName; }

    private:
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_localName;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_exportedName;
    };

    class ExportSpecifierListNode final : public ParserArenaDeletable {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ExportSpecifierListNode);
    public:
        typedef Vector<ExportSpecifierNode*, 3> Specifiers;

        const Specifiers& specifiers() const LIFETIME_BOUND { return m_specifiers; }
        void append(ExportSpecifierNode* specifier)
        {
            m_specifiers.append(specifier);
        }

    private:
        Specifiers m_specifiers;
    };

    class ExportNamedDeclarationNode final : public ModuleDeclarationNode {
    public:
        ExportNamedDeclarationNode(const JSTokenLocation&, ExportSpecifierListNode*, ModuleNameNode*, ImportAttributesListNode*);

        bool hasAttributesList() const override { return true; }

        ExportSpecifierListNode* specifierList() const { return m_specifierList; }
        ModuleNameNode* moduleName() const { return m_moduleName; }
        ImportAttributesListNode* attributesList() const { return m_attributesList; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
        bool analyzeModule(ModuleAnalyzer&) final;
        ExportSpecifierListNode* m_specifierList;
        ModuleNameNode* m_moduleName { nullptr };
        ImportAttributesListNode* m_attributesList { nullptr };
    };

    class FunctionMetadataNode final : public ParserArenaDeletable, public Node {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(FunctionMetadataNode);
    public:
        FunctionMetadataNode(
            ParserArena&, const JSTokenLocation& start, const JSTokenLocation& end, 
            unsigned functionStart,
            int functionNameStart, int parametersStart, ImplementationVisibility, LexicallyScopedFeatures,
            ConstructorKind, SuperBinding, unsigned parameterCount,
            SourceParseMode, bool isArrowFunctionBodyExpression);
        FunctionMetadataNode(
            const JSTokenLocation& start, const JSTokenLocation& end, 
            unsigned functionStart,
            int functionNameStart, int parametersStart, ImplementationVisibility, LexicallyScopedFeatures,
            ConstructorKind, SuperBinding, unsigned parameterCount,
            SourceParseMode, bool isArrowFunctionBodyExpression);

        void dump(PrintStream&) const;

        void finishParsing(const SourceCode&, UniquedStringImpl*, FunctionMode);

        void overrideName(UniquedStringImpl* uid) { m_ident = uid; }
        UniquedStringImpl* ident() { return m_ident.get(); }
        void setEcmaName(UniquedStringImpl* uid) { m_ecmaName = uid; }
        UniquedStringImpl* ecmaName() { return m_ident ? m_ident.get() : m_ecmaName.get(); }

        void setPrivateBrandRequirement(PrivateBrandRequirement privateBrandRequirement) { m_privateBrandRequirement = static_cast<unsigned>(privateBrandRequirement); }
        PrivateBrandRequirement privateBrandRequirement() { return static_cast<PrivateBrandRequirement>(m_privateBrandRequirement); }

        FunctionMode functionMode() { return m_functionMode; }

        int functionNameStart() const { return m_functionNameStart; }
        unsigned functionStart() const { return m_functionStart; }
        int parametersStart() const { return m_parametersStart; }
        unsigned parameterCount() const { return m_parameterCount; }
        SourceParseMode parseMode() const { return m_parseMode; }

        const SourceCode& source() const LIFETIME_BOUND { return m_source; }
        const SourceCode& classSource() const LIFETIME_BOUND { return m_classSource; }
        void setClassSource(const SourceCode& source) { m_classSource = source; }

        int startStartOffset() const { return m_startStartOffset; }
        ImplementationVisibility implementationVisibility() const { return static_cast<ImplementationVisibility>(m_implementationVisibility); }
        LexicallyScopedFeatures lexicallyScopedFeatures() const { return m_lexicallyScopedFeatures; }
        SuperBinding superBinding() { return static_cast<SuperBinding>(m_superBinding); }
        ConstructorKind constructorKind() { return static_cast<ConstructorKind>(m_constructorKind); }
        bool isConstructorAndNeedsClassFieldInitializer() const { return m_needsClassFieldInitializer; }
        void setNeedsClassFieldInitializer(bool value)
        {
            ASSERT(!value || constructorKind() != ConstructorKind::None);
            m_needsClassFieldInitializer = value;
        }

        bool isSloppyModeHoistedFunction() const { return m_isSloppyModeHoistedFunction; }
        void setIsSloppyModeHoistedFunction() { m_isSloppyModeHoistedFunction = true; }

        bool isArrowFunctionBodyExpression() const { return m_isArrowFunctionBodyExpression; }

        bool operator==(const FunctionMetadataNode&) const;

    public:
        unsigned m_implementationVisibility : bitWidthOfImplementationVisibility;
        LexicallyScopedFeatures m_lexicallyScopedFeatures : bitWidthOfLexicallyScopedFeatures;
        unsigned m_superBinding : 1;
        unsigned m_constructorKind : 2;
        unsigned m_needsClassFieldInitializer : 1;
        unsigned m_isArrowFunctionBodyExpression : 1;
        unsigned m_isSloppyModeHoistedFunction : 1 { 0 };
        unsigned m_privateBrandRequirement : 1;
        SourceParseMode m_parseMode;
        FunctionMode m_functionMode;
        RefPtr<UniquedStringImpl> m_ident;
        RefPtr<UniquedStringImpl> m_ecmaName;
        unsigned m_functionStart;
        int m_functionNameStart;
        int m_parametersStart;
        SourceCode m_source;
        SourceCode m_classSource;
        int m_startStartOffset;
        unsigned m_parameterCount;
    };

    class FunctionNode final : public ScopeNode {
    public:
        FunctionNode(ParserArena&, const JSTokenLocation& start, const JSTokenLocation& end, SourceElements*, VariableEnvironment&&, FunctionStack&&, VariableEnvironment&&, FunctionParameters*, const SourceCode&, CodeFeatures, LexicallyScopedFeatures, InnerArrowFunctionCodeFeatures, RefPtr<ModuleScopeData>&&);

        FunctionParameters* parameters() const { return m_parameters; }

        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isFunctionNode() const final { return true; }

        void finishParsing(UniquedStringImpl*, FunctionMode);

        UniquedStringImpl* ident() { return m_ident.get(); }

        FunctionMode functionMode() const { return m_functionMode; }

        static constexpr bool scopeIsFunction = true;

    private:
        RefPtr<UniquedStringImpl> m_ident;
        FunctionMode m_functionMode;
        FunctionParameters* m_parameters;
    };

    class BaseFuncExprNode : public ExpressionNode {
    public:
        FunctionMetadataNode* metadata() { return m_metadata; }

        bool isBaseFuncExprNode() const override { return true; }

    protected:
        BaseFuncExprNode(const JSTokenLocation&, UniquedStringImpl*, FunctionMetadataNode*, const SourceCode&, FunctionMode);

        FunctionMetadataNode* m_metadata;
    };


    class FuncExprNode : public BaseFuncExprNode {
    public:
        FuncExprNode(const JSTokenLocation&, UniquedStringImpl*, FunctionMetadataNode*, const SourceCode&);

    protected:
        FuncExprNode(const JSTokenLocation&, UniquedStringImpl*, FunctionMetadataNode*, const SourceCode&, FunctionMode);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) override;

        bool isFuncExprNode() const override { return true; }
    };

    class ArrowFuncExprNode final : public BaseFuncExprNode {
    public:
        ArrowFuncExprNode(const JSTokenLocation&, UniquedStringImpl*, FunctionMetadataNode*, const SourceCode&);

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isArrowFuncExprNode() const final { return true; }
    };

    class MethodDefinitionNode final : public FuncExprNode {
    public:
        MethodDefinitionNode(const JSTokenLocation&, UniquedStringImpl*, FunctionMetadataNode*, const SourceCode&);
        
    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;
    };

    class YieldExprNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        YieldExprNode(const JSTokenLocation&, ExpressionNode* argument, bool delegate);

        ExpressionNode* argument() const { return m_argument; }
        bool delegate() const { return m_delegate; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_argument;
        bool m_delegate;
    };

    class AwaitExprNode final : public ExpressionNode, public ThrowableExpressionData {
    public:
        AwaitExprNode(const JSTokenLocation&, ExpressionNode* argument);

        ExpressionNode* argument() const { return m_argument; }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_argument;
    };

    class DefineFieldNode final : public StatementNode {
    public:
        enum class Type { Name, PrivateName, ComputedName };
        DefineFieldNode(const JSTokenLocation&, UniquedStringImpl*, ExpressionNode*, Type);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* destination = nullptr) final;

        bool isDefineFieldNode() const final { return true; }

        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_ident;
        ExpressionNode* m_assign;
        Type m_type;
    };

    class ClassExprNode final : public ExpressionNode, public ThrowableExpressionData, public VariableEnvironmentNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ClassExprNode);
    public:
        ClassExprNode(const JSTokenLocation&, UniquedStringImpl* name, const SourceCode& classSource,
            VariableEnvironment&& classHeadEnvironment, VariableEnvironment&& classEnvironment, ExpressionNode* constructorExpresssion,
            ExpressionNode* parentClass, PropertyListNode* classElements);

        UniquedStringImpl* name() { return m_name; }
        UniquedStringImpl* ecmaName() { return m_ecmaName ? m_ecmaName : m_name; }
        void setEcmaName(UniquedStringImpl* uid)
        {
            if (!m_name)
                m_ecmaName = uid;
        }

        bool hasStaticProperty(UniquedStringImpl* propName) { return m_classElements && m_classElements->hasStaticallyNamedProperty(propName); }
        bool hasInstanceFields() const { return m_classElements && m_classElements->hasInstanceFields(); }

    private:
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool isClassExprNode() const final { return true; }

        VariableEnvironment m_classHeadEnvironment;
        SourceCode m_classSource;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* m_name;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* m_ecmaName { nullptr };
        ExpressionNode* m_constructorExpression;
        ExpressionNode* m_classHeritage;
        PropertyListNode* m_classElements;
        bool m_needsLexicalScope;
    };

    class DestructuringPatternNode : public ParserArenaFreeable {
    public:
        using BaseAndPropertyName = std::pair<RefPtr<RegisterID>, RefPtr<RegisterID>>;

        virtual ~DestructuringPatternNode() { }
        virtual void collectBoundIdentifiers(Vector<UniquedStringImpl*, 8>&) const = 0;
        virtual void bindValue(BytecodeGenerator&, RegisterID* source) const = 0;
        virtual void toString(StringBuilder&) const = 0;

        virtual bool isBindingNode() const { return false; }
        virtual bool isAssignmentElementNode() const { return false; }
        virtual bool isRestParameter() const { return false; }

        virtual bool bindValueCanThrow(BytecodeGenerator&) const { return true; }
        virtual RegisterID* writableDirectBindingIfPossible(BytecodeGenerator&) const { return nullptr; }
        virtual void finishDirectBindingAssignment(BytecodeGenerator&) const { }
        
    protected:
        DestructuringPatternNode();
    };

    class ArrayPatternNode final : public DestructuringPatternNode, public ParserArenaDeletable, public ThrowableExpressionData {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ArrayPatternNode);
    public:
        ArrayPatternNode();
        enum class BindingType : uint8_t {
            Elision,
            Element,
            RestElement
        };

        void appendIndex(BindingType bindingType, const JSTokenLocation&, DestructuringPatternNode* node, ExpressionNode* defaultValue)
        {
            m_targetPatterns.append({ bindingType, node, defaultValue });
        }

    private:
        struct Entry {
            BindingType bindingType;
            DestructuringPatternNode* pattern;
            ExpressionNode* defaultValue;
        };

        void collectBoundIdentifiers(Vector<UniquedStringImpl*, 8>&) const final;
        void bindValue(BytecodeGenerator&, RegisterID*) const final;
        void toString(StringBuilder&) const final;

        Vector<Entry> m_targetPatterns;
    };
    
    class ObjectPatternNode final : public DestructuringPatternNode, public ParserArenaDeletable, public ThrowableExpressionData {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(ObjectPatternNode);
    public:
        ObjectPatternNode();
        enum class BindingType : uint8_t {
            Element,
            RestElement
        };
        void appendEntry(const JSTokenLocation&, UniquedStringImpl* identifier, bool wasString, DestructuringPatternNode* pattern, ExpressionNode* defaultValue, BindingType bindingType)
        {
            m_targetPatterns.append(Entry { identifier, nullptr, wasString, pattern, defaultValue, bindingType });
        }

        void appendEntry(const JSTokenLocation&, ExpressionNode* propertyExpression, DestructuringPatternNode* pattern, ExpressionNode* defaultValue, BindingType bindingType)
        {
            m_targetPatterns.append(Entry { nullptr, propertyExpression, false, pattern, defaultValue, bindingType });
        }
        
        void setContainsRestElement(bool containsRestElement)
        {
            m_containsRestElement = containsRestElement;
        }
        
        void setContainsComputedProperty(bool containsComputedProperty)
        {
            m_containsComputedProperty = containsComputedProperty;
        }

    private:
        void collectBoundIdentifiers(Vector<UniquedStringImpl*, 8>&) const final;
        void bindValue(BytecodeGenerator&, RegisterID*) const final;
        void toString(StringBuilder&) const final;
        struct Entry {
            SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const propertyName;
            ExpressionNode* propertyExpression;
            bool wasString;
            DestructuringPatternNode* pattern;
            ExpressionNode* defaultValue;
            BindingType bindingType;
        };
        bool m_containsRestElement { false };
        bool m_containsComputedProperty { false };
        Vector<Entry> m_targetPatterns;
    };

    class BindingNode final: public DestructuringPatternNode {
    public:
        BindingNode(UniquedStringImpl* boundProperty, const JSTextPosition& start, const JSTextPosition& end, AssignmentContext);
        UniquedStringImpl* boundProperty() const { return m_boundProperty; }

        const JSTextPosition& divotStart() const LIFETIME_BOUND { return m_divotStart; }
        const JSTextPosition& divotEnd() const LIFETIME_BOUND { return m_divotEnd; }

        bool bindValueCanThrow(BytecodeGenerator&) const final;
        RegisterID* writableDirectBindingIfPossible(BytecodeGenerator&) const final;
        void finishDirectBindingAssignment(BytecodeGenerator&) const;

    private:
        void collectBoundIdentifiers(Vector<UniquedStringImpl*, 8>&) const final;
        void bindValue(BytecodeGenerator&, RegisterID*) const final;
        void toString(StringBuilder&) const final;

        bool isBindingNode() const final { return true; }

        JSTextPosition m_divotStart;
        JSTextPosition m_divotEnd;
        SUPPRESS_UNCOUNTED_MEMBER UniquedStringImpl* const m_boundProperty;
        AssignmentContext m_bindingContext;
    };

    class RestParameterNode final : public DestructuringPatternNode {
    public:
        RestParameterNode(DestructuringPatternNode*, unsigned numParametersToSkip);

        bool isRestParameter() const final { return true; }

        void emit(BytecodeGenerator&);

    private:
        void collectBoundIdentifiers(Vector<UniquedStringImpl*, 8>&) const final;
        void bindValue(BytecodeGenerator&, RegisterID*) const final;
        void toString(StringBuilder&) const final;

        DestructuringPatternNode* m_pattern;
        unsigned m_numParametersToSkip;
    };

    class AssignmentElementNode final : public DestructuringPatternNode {
    public:
        AssignmentElementNode(ExpressionNode* assignmentTarget, const JSTextPosition& start, const JSTextPosition& end);
        const ExpressionNode* assignmentTarget() { return m_assignmentTarget; }

        const JSTextPosition& divotStart() const LIFETIME_BOUND { return m_divotStart; }
        const JSTextPosition& divotEnd() const LIFETIME_BOUND { return m_divotEnd; }

        bool bindValueCanThrow(BytecodeGenerator&) const final;
        RegisterID* writableDirectBindingIfPossible(BytecodeGenerator&) const final;
        void finishDirectBindingAssignment(BytecodeGenerator&) const;

        std::optional<BaseAndPropertyName> emitNodesForDestructuring(BytecodeGenerator&, RefPtr<RegisterID> base = nullptr, RefPtr<RegisterID> propertyName = nullptr) const;
        void bindValueWithEmittedNodes(BytecodeGenerator&, BaseAndPropertyName, RegisterID*) const;

    private:
        void collectBoundIdentifiers(Vector<UniquedStringImpl*, 8>&) const final;
        void bindValue(BytecodeGenerator&, RegisterID*) const final;
        void toString(StringBuilder&) const final;

        bool isAssignmentElementNode() const final { return true; }

        JSTextPosition m_divotStart;
        JSTextPosition m_divotEnd;
        ExpressionNode* m_assignmentTarget;
    };

    class DestructuringAssignmentNode final : public ExpressionNode {
    public:
        DestructuringAssignmentNode(const JSTokenLocation&, DestructuringPatternNode*, ExpressionNode*);
        DestructuringPatternNode* bindings() { return m_bindings; }
        
    private:
        bool isAssignmentLocation() const final { return true; }
        bool isDestructuringNode() const final { return true; }
        RefPtr<RegisterID> emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        DestructuringPatternNode* m_bindings;
        ExpressionNode* m_initializer;
    };

    class FunctionParameters final : public ParserArenaDeletable {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(FunctionParameters);
    public:
        FunctionParameters();
        ALWAYS_INLINE unsigned size() const { return m_patterns.size(); }
        ALWAYS_INLINE std::pair<DestructuringPatternNode*, ExpressionNode*> at(unsigned index) { return m_patterns[index]; }
        ALWAYS_INLINE void append(DestructuringPatternNode* pattern, ExpressionNode* defaultValue)
        {
            ASSERT(pattern);

            // http://www.ecma-international.org/ecma-262/6.0/index.html#sec-functiondeclarationinstantiation
            // This implements IsSimpleParameterList in the Ecma 2015 spec.
            // If IsSimpleParameterList is false, we will create a strict-mode like arguments object.
            // IsSimpleParameterList is false if the argument list contains any default parameter values,
            // a rest parameter, or any destructuring patterns.
            // If we do have default parameters, destructuring parameters, or a rest parameter, our parameters will be allocated in a different scope.

            bool hasDefaultParameterValue = defaultValue;
            bool isSimpleParameter = !hasDefaultParameterValue && pattern->isBindingNode();
            m_isSimpleParameterList &= isSimpleParameter;

            m_patterns.append(std::make_pair(pattern, defaultValue));
        }
        ALWAYS_INLINE bool isSimpleParameterList() const { return m_isSimpleParameterList; }

    private:

        Vector<std::pair<DestructuringPatternNode*, ExpressionNode*>, 3> m_patterns;
        bool m_isSimpleParameterList { true };
    };

    class FuncDeclNode final : public StatementNode {
    public:
        FuncDeclNode(const JSTokenLocation&, UniquedStringImpl*, FunctionMetadataNode*, const SourceCode&);

        bool hasCompletionValue() const final { return false; }
        bool isFuncDeclNode() const final { return true; }
        FunctionMetadataNode* metadata() { return m_metadata; }

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        FunctionMetadataNode* m_metadata;
    };

    class ClassDeclNode final : public StatementNode {
    public:
        ClassDeclNode(const JSTokenLocation&, ExpressionNode* classExpression);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        bool hasCompletionValue() const final { return false; }

        ExpressionNode* m_classDeclaration;
    };

    class CaseClauseNode final : public ParserArenaFreeable {
    public:
        CaseClauseNode(ExpressionNode*, SourceElements* = nullptr);

        ExpressionNode* expr() const { return m_expr; }

        void emitBytecode(BytecodeGenerator&, RegisterID* destination);
        void setStartOffset(int offset) { m_startOffset = offset; }
        void setEndOffset(int offset) { m_endOffset = offset; }

    private:
        ExpressionNode* m_expr;
        SourceElements* m_statements;
        int m_startOffset;
        int m_endOffset;
    };

    class ClauseListNode final : public ParserArenaFreeable {
    public:
        ClauseListNode(CaseClauseNode*);
        ClauseListNode(ClauseListNode*, CaseClauseNode*);

        CaseClauseNode* getClause() const { return m_clause; }
        ClauseListNode* getNext() const { return m_next; }

    private:
        CaseClauseNode* m_clause;
        ClauseListNode* m_next { nullptr };
    };

    class CaseBlockNode final : public ParserArenaFreeable {
    public:
        CaseBlockNode(ClauseListNode* list1, CaseClauseNode* defaultClause, ClauseListNode* list2);

        void emitBytecodeForBlock(BytecodeGenerator&, RegisterID* input, RegisterID* destination);

    private:
        SwitchInfo::SwitchType tryTableSwitch(Vector<ExpressionNode*, 8>& literalVector, int32_t& min_num, int32_t& max_num);
        static constexpr size_t s_tableSwitchMinimum = 3;
        ClauseListNode* m_list1;
        CaseClauseNode* m_defaultClause;
        ClauseListNode* m_list2;
    };

    class SwitchNode final : public StatementNode, public VariableEnvironmentNode {
        JSC_MAKE_PARSER_ARENA_DELETABLE_ALLOCATED(SwitchNode);
    public:
        SwitchNode(const JSTokenLocation&, ExpressionNode*, CaseBlockNode*, VariableEnvironment&&, FunctionStack&&);

    private:
        void emitBytecode(BytecodeGenerator&, RegisterID* = nullptr) final;

        ExpressionNode* m_expr;
        CaseBlockNode* m_block;
    };

    struct ElementList {
        ElementNode* head;
        ElementNode* tail;
    };

    struct PropertyList {
        PropertyListNode* head;
        PropertyListNode* tail;
    };

    struct ArgumentList {
        ArgumentListNode* head;
        ArgumentListNode* tail;
    };

    struct ClauseList {
        ClauseListNode* head;
        ClauseListNode* tail;
    };

} // namespace JSC
