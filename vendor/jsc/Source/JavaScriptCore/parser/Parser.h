/*
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2024 Apple Inc. All rights reserved.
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

#include "AOTRemovableFeature.h"
#include "ExecutableInfo.h"
#include "Lexer.h"
#include "ModuleScopeData.h"
#include "Nodes.h"
#include "ParseHash.h"
#include "ParserArena.h"
#include "ParserError.h"
#include "ParserFunctionInfo.h"
#include "ParserTokens.h"
#include "SourceProvider.h"
#include "SourceProviderCache.h"
#include "SourceProviderCacheItem.h"
#include "VariableEnvironment.h"
#include <wtf/FixedVector.h>
#include <wtf/Forward.h>
#include <wtf/IterationStatus.h>
#include <wtf/Noncopyable.h>
#include <wtf/RefPtr.h>
#include <wtf/SegmentedVector.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/text/MakeString.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class FunctionMetadataNode;
class FunctionParameters;
class Identifier;
class VM;
class SourceCode;
class SyntaxChecker;
struct DebuggerParseData;

// Macros to make the more common TreeBuilder types a little less verbose
#define TreeStatement typename TreeBuilder::Statement
#define TreeExpression typename TreeBuilder::Expression
#define TreeFormalParameterList typename TreeBuilder::FormalParameterList
#define TreeSourceElements typename TreeBuilder::SourceElements
#define TreeClause typename TreeBuilder::Clause
#define TreeClauseList typename TreeBuilder::ClauseList
#define TreeArguments typename TreeBuilder::Arguments
#define TreeArgumentsList typename TreeBuilder::ArgumentsList
#define TreeFunctionBody typename TreeBuilder::FunctionBody
#define TreeClassExpression typename TreeBuilder::ClassExpression
#define TreeProperty typename TreeBuilder::Property
#define TreePropertyList typename TreeBuilder::PropertyList
#define TreeDestructuringPattern typename TreeBuilder::DestructuringPattern

static_assert(LastUntaggedToken < 64, "Less than 64 untagged tokens");

enum SourceElementsMode { CheckForStrictMode, DontCheckForStrictMode };
enum FunctionBodyType { ArrowFunctionBodyExpression, ArrowFunctionBodyBlock, StandardFunctionBodyBlock };
enum class FunctionNameRequirements { None, Named, Unnamed };

enum class DestructuringKind {
    DestructureToVariables,
    DestructureToLet,
    DestructureToConst,
    DestructureToCatchParameters,
    DestructureToParameters,
    DestructureToExpressions
};

enum class DeclarationType {
    VarDeclaration,
    LetDeclaration,
    ConstDeclaration,
    UsingDeclaration,
    AwaitUsingDeclaration,
};

enum class DeclarationImportType {
    Imported,
    ImportedNamespace,
    NotImported
};

enum DeclarationResult {
    Valid = 0,
    InvalidStrictMode = 1 << 0,
    InvalidDuplicateDeclaration = 1 << 1,
    InvalidPrivateStaticNonStatic = 1 << 2
};

typedef uint8_t DeclarationResultMask;

enum class DeclarationDefaultContext {
    Standard,
    ExportDefault,
};

enum class InferName {
    Allowed,
    Disallowed,
};

template <typename T> inline bool isEvalNode() { return false; }
template <> inline bool isEvalNode<EvalNode>() { return true; }

struct ScopeLabelInfo {
    UniquedStringImpl* uid;
    bool isLoop;
};

ALWAYS_INLINE static bool isArguments(UniquedStringImpl* ident)
{
    return Identifiers::argumentsAtom().impl() == ident;
}
ALWAYS_INLINE static bool isEval(UniquedStringImpl* ident)
{
    return Identifiers::evalAtom().impl() == ident;
}
ALWAYS_INLINE static bool isEvalOrArgumentsIdentifier(UniquedStringImpl* ident)
{
    return isEval(ident) || isArguments(ident);
}
ALWAYS_INLINE static bool isStrictModeReservedWord(UniquedStringImpl* ident)
{
    return Identifiers::implementsAtom().impl() == ident
        || Identifiers::interfaceAtom().impl() == ident
        || Identifiers::letAtom().impl() == ident
        || Identifiers::packageAtom().impl() == ident
        || Identifiers::privateAtom().impl() == ident
        || Identifiers::protectedAtom().impl() == ident
        || Identifiers::publicAtom().impl() == ident
        || Identifiers::staticAtom().impl() == ident
        || Identifiers::yieldAtom().impl() == ident;
}
ALWAYS_INLINE static bool isIdentifierOrKeyword(const JSToken& token)
{
    return token.m_type == IDENT || token.m_type & KeywordTokenFlag;
}
// "let", "yield", and "await" may be keywords or identifiers depending on context.
ALWAYS_INLINE static bool isContextualKeyword(const JSToken& token)
{
    return token.m_type >= FirstContextualKeywordToken && token.m_type <= LastContextualKeywordToken;
}

JS_EXPORT_PRIVATE extern std::atomic<unsigned> globalParseCount;

struct Scope {
    WTF_MAKE_NONCOPYABLE(Scope);

public:
    Scope(Scope* containingScope, ImplementationVisibility implementationVisibility, LexicallyScopedFeatures lexicallyScopedFeatures, bool isFunction, bool isGeneratorFunction, bool isArrowFunction, bool isAsyncFunction, bool isStaticBlock)
        : m_containingScope(containingScope)
        , m_isFunction(isFunction)
        , m_isGeneratorFunction(isGeneratorFunction)
        , m_isArrowFunction(isArrowFunction)
        , m_isAsyncFunction(isAsyncFunction)
        , m_isStaticBlock(isStaticBlock)
        , m_implementationVisibility(implementationVisibility)
        , m_lexicallyScopedFeatures(lexicallyScopedFeatures)
    {
        m_usedVariables.append(UniquedStringImplPtrSet());
    }

    Scope(Scope&&) = default;

    ImplementationVisibility implementationVisibility() const { return m_implementationVisibility; }
    void resetImplementationVisibility()
    {
        setImplementationVisibility(ImplementationVisibility::Public);
    }
    void setImplementationVisibility(ImplementationVisibility implementationVisibility)
    {
        m_implementationVisibility = implementationVisibility;
    }

    void startSwitch() { m_switchDepth++; }
    void endSwitch() { m_switchDepth--; }
    bool isSwitchBlockScope() const { return !!m_switchDepth; }
    void startLoop() { m_loopDepth++; }
    void endLoop() { ASSERT(m_loopDepth); m_loopDepth--; }
    bool inLoop() { return !!m_loopDepth; }
    bool breakIsValid() { return m_loopDepth || m_switchDepth; }
    bool continueIsValid() { return m_loopDepth; }

    void pushLabel(UniquedStringImpl* label, bool isLoop)
    {
        if (!m_labels)
            m_labels = makeUnique<LabelStack>();
        m_labels->append(ScopeLabelInfo { label, isLoop });
    }

    void popLabel()
    {
        ASSERT(m_labels);
        ASSERT(m_labels->size());
        m_labels->removeLast();
    }

    ScopeLabelInfo* getLabel(UniquedStringImpl* label)
    {
        if (!m_labels)
            return nullptr;
        for (int i = m_labels->size(); i > 0; i--) {
            if (m_labels->at(i - 1).uid == label)
                return &m_labels->at(i - 1);
        }
        return nullptr;
    }

    Scope* containingScope() const { return m_containingScope; }
    bool hasContainingScope() const { return m_containingScope && !isFunctionBoundary(); }

    void setSourceParseMode(SourceParseMode mode)
    {
        switch (mode) {
        case SourceParseMode::AsyncGeneratorBodyMode:
            setIsAsyncGeneratorFunctionBody();
            break;
        case SourceParseMode::AsyncArrowFunctionBodyMode:
            setIsAsyncArrowFunctionBody();
            break;

        case SourceParseMode::AsyncFunctionBodyMode:
            setIsAsyncFunctionBody();
            break;

        case SourceParseMode::GeneratorBodyMode:
            setIsGeneratorFunctionBody();
            break;

        case SourceParseMode::GeneratorWrapperFunctionMode:
        case SourceParseMode::GeneratorWrapperMethodMode:
            setIsGeneratorFunction();
            break;

        case SourceParseMode::AsyncGeneratorWrapperMethodMode:
        case SourceParseMode::AsyncGeneratorWrapperFunctionMode:
            setIsAsyncGeneratorFunction();
            break;
    
        case SourceParseMode::NormalFunctionMode:
        case SourceParseMode::GetterMode:
        case SourceParseMode::SetterMode:
        case SourceParseMode::MethodMode:
        case SourceParseMode::ClassFieldInitializerMode:
            setIsFunction();
            break;

        case SourceParseMode::ClassStaticBlockMode:
            setIsFunction();
            setIsStaticBlock();
            break;

        case SourceParseMode::ArrowFunctionMode:
            setIsArrowFunction();
            break;

        case SourceParseMode::AsyncFunctionMode:
        case SourceParseMode::AsyncMethodMode:
            setIsAsyncFunction();
            break;

        case SourceParseMode::AsyncArrowFunctionMode:
            setIsAsyncArrowFunction();
            break;

        case SourceParseMode::ProgramMode:
            setIsGlobalCode();
            break;

        case SourceParseMode::ModuleAnalyzeMode:
        case SourceParseMode::ModuleEvaluateMode:
            setIsModuleCode();
            break;
        }
    }

    bool isFunction() const { return m_isFunction; }
    bool isFunctionBoundary() const { return m_isFunctionBoundary; }
    bool isGeneratorFunction() const { return m_isGeneratorFunction; }
    bool isGeneratorFunctionBoundary() const { return m_isGeneratorFunctionBoundary; }
    bool isAsyncFunction() const { return m_isAsyncFunction; }
    bool isAsyncFunctionBoundary() const { return m_isAsyncFunctionBoundary; }
    bool isPrivateNameScope() const { return m_isClassScope; }
    bool isClassScope() const { return m_isClassScope; }
    bool isGlobalCode() const { return m_isGlobalCode; }
    bool isModuleCode() const { return m_isModuleCode; }

    bool hasArguments() const { return m_hasArguments; }

    void setIsSimpleCatchParameterScope() { m_isSimpleCatchParameterScope = true; }
    bool isSimpleCatchParameterScope() { return m_isSimpleCatchParameterScope; }

    void setIsCatchBlockScope() { m_isCatchBlockScope = true; }
    bool isCatchBlockScope() { return m_isCatchBlockScope; }

    void setIsStaticBlock()
    {
        m_isStaticBlock = true;
        m_isStaticBlockBoundary = true;
    }
    bool isStaticBlock() { return m_isStaticBlock; }
    bool isStaticBlockBoundary() { return m_isStaticBlockBoundary; }

    void setIsLexicalScope() 
    { 
        m_isLexicalScope = true;
        m_allowsLexicalDeclarations = true;
    }

    void setIsPrivateNameScope()
    {
        // FIXME: Currently, isPrivateNameScope is an alias for isClassScope --- This is potentially misleading,
        // particularly when parsing direct eval code which occurs within a class.
        setIsClassScope();
    }

    void setIsClassScope()
    {
        m_isClassScope = true;
    }

    bool isLexicalScope() const { return m_isLexicalScope; }
    bool usesEval() const { return m_usesEval; }
    bool usesImportMeta() const { return m_usesImportMeta; }

    const HashSet<UniquedStringImpl*>& closedVariableCandidates() const LIFETIME_BOUND { return m_closedVariableCandidates; }
    VariableEnvironment& declaredVariables() LIFETIME_BOUND { return m_declaredVariables; }
    VariableEnvironment& lexicalVariables() LIFETIME_BOUND { return m_lexicalVariables; }
    void finalizeLexicalEnvironment()
    {
        if (m_usesEval || m_needsFullActivation)
            m_lexicalVariables.markAllVariablesAsCaptured();
        else
            computeLexicallyCapturedVariablesAndPurgeCandidates();
    }

    VariableEnvironment takeLexicalEnvironment() { return WTF::move(m_lexicalVariables); }
    VariableEnvironment takeDeclaredVariables() { return WTF::move(m_declaredVariables); }

    void computeLexicallyCapturedVariablesAndPurgeCandidates()
    {
        // Because variables may be defined at any time in the range of a lexical scope, we must
        // track lexical variables that might be captured. Then, when we're preparing to pop the top
        // lexical scope off the stack, we should find which variables are truly captured, and which
        // variable still may be captured in a parent scope.
        if (m_lexicalVariables.size() && m_closedVariableCandidates.size()) {
            for (UniquedStringImpl* impl : m_closedVariableCandidates)
                m_lexicalVariables.markVariableAsCapturedIfDefined(impl);
        }

        // We can now purge values from the captured candidates because they're captured in this scope.
        {
            for (const auto& entry : m_lexicalVariables) {
                if (entry.value.isCaptured())
                    m_closedVariableCandidates.remove(entry.key.get());
            }
        }
    }

    DeclarationResultMask declareCallee(UniquedStringImpl* ident)
    {
        auto addResult = m_declaredVariables.add(ident);
        // We want to track if callee is captured, but we don't want to act like it's a 'var'
        // because that would cause the BytecodeGenerator to emit bad code.
        addResult.iterator->value.clearIsVar();

        DeclarationResultMask result = DeclarationResult::Valid;
        if (isEvalOrArgumentsIdentifier(ident))
            result |= DeclarationResult::InvalidStrictMode;
        return result;
    }

    DeclarationResultMask declareVariable(UniquedStringImpl* ident)
    {
        ASSERT(m_allowsVarDeclarations);
        DeclarationResultMask result = DeclarationResult::Valid;
        bool isValidStrictMode = !isEvalOrArgumentsIdentifier(ident);
        m_isValidStrictMode = m_isValidStrictMode && isValidStrictMode;
        auto addResult = m_declaredVariables.add(ident);
        addResult.iterator->value.setIsVar();
        if (!isValidStrictMode)
            result |= DeclarationResult::InvalidStrictMode;
        return result;
    }

    DeclarationResultMask declareFunctionAsVar(UniquedStringImpl* ident)
    {
        ASSERT(m_allowsVarDeclarations);
        DeclarationResultMask result = DeclarationResult::Valid;
        bool isValidStrictMode = !isEvalOrArgumentsIdentifier(ident);
        if (!isValidStrictMode)
            result |= DeclarationResult::InvalidStrictMode;
        m_isValidStrictMode = m_isValidStrictMode && isValidStrictMode;

        auto addResult = m_declaredVariables.add(ident);
        addResult.iterator->value.setIsVar();
        addResult.iterator->value.setIsFunction();

        if (m_lexicalVariables.contains(ident))
            result |= DeclarationResult::InvalidDuplicateDeclaration;
        return result;
    }

    DeclarationResultMask declareFunctionAsLet(UniquedStringImpl* ident, bool isFunctionDeclaration)
    {
        ASSERT(m_allowsLexicalDeclarations);
        DeclarationResultMask result = DeclarationResult::Valid;
        bool isValidStrictMode = !isEvalOrArgumentsIdentifier(ident);
        if (!isValidStrictMode)
            result |= DeclarationResult::InvalidStrictMode;
        m_isValidStrictMode = m_isValidStrictMode && isValidStrictMode;

        auto addResult = m_lexicalVariables.add(ident);
        if (!addResult.isNewEntry) {
            if (strictMode() || !addResult.iterator->value.isFunctionDeclaration() || !isFunctionDeclaration)
                result |= DeclarationResult::InvalidDuplicateDeclaration;
        }
        if (m_declaredVariables.contains(ident) || m_variablesBeingHoisted.contains(ident))
            result |= DeclarationResult::InvalidDuplicateDeclaration;

        addResult.iterator->value.setIsLet();
        addResult.iterator->value.setIsFunction();
        if (isFunctionDeclaration)
            addResult.iterator->value.setIsFunctionDeclaration();

        return result;
    }

    void addVariableBeingHoisted(UniquedStringImpl* ident)
    {
        ASSERT(!m_allowsVarDeclarations);
        m_variablesBeingHoisted.add(ident);
    }

    enum class NeedsDuplicateDeclarationCheck : bool { No, Yes };
    template<NeedsDuplicateDeclarationCheck needsCheck>
    void addSloppyModeFunctionHoistingCandidate(FunctionMetadataNode* node)
    {
        ASSERT(node);
        ASSERT(!strictMode());
        ASSERT(!m_sloppyModeFunctionHoistingCandidates.containsIf([&](auto& candidate) { return candidate.key == node; })); // declared in one scope, bubbled up once per scope
        m_sloppyModeFunctionHoistingCandidates.append({ node, needsCheck });
    }

    void appendFunction(FunctionMetadataNode* node)
    { 
        ASSERT(node);
        m_functionDeclarations.append(node);
    }
    DeclarationStacks::FunctionStack takeFunctionDeclarations() { return WTF::move(m_functionDeclarations); }
    

    DeclarationResultMask declareLexicalVariable(UniquedStringImpl* ident, bool isConstant, DeclarationImportType importType = DeclarationImportType::NotImported, bool isUsing = false, bool isAwaitUsing = false)
    {
        ASSERT(m_allowsLexicalDeclarations);
        DeclarationResultMask result = DeclarationResult::Valid;
        bool isValidStrictMode = !isEvalOrArgumentsIdentifier(ident);
        m_isValidStrictMode = m_isValidStrictMode && isValidStrictMode;
        auto addResult = m_lexicalVariables.add(ident);
        if (isConstant)
            addResult.iterator->value.setIsConst();
        else
            addResult.iterator->value.setIsLet();
        if (isUsing)
            addResult.iterator->value.setIsUsing();
        if (isAwaitUsing)
            m_lexicalVariables.setHasAwaitUsingDeclaration();

        if (importType == DeclarationImportType::Imported)
            addResult.iterator->value.setIsImported();
        else if (importType == DeclarationImportType::ImportedNamespace) {
            addResult.iterator->value.setIsImported();
            addResult.iterator->value.setIsImportedNamespace();
        }

        if (!addResult.isNewEntry || m_variablesBeingHoisted.contains(ident))
            result |= DeclarationResult::InvalidDuplicateDeclaration;
        if (!isValidStrictMode)
            result |= DeclarationResult::InvalidStrictMode;

        return result;
    }

    ALWAYS_INLINE bool hasDeclaredGlobalArguments()
    {
        UniquedStringImpl* ident = Identifiers::argumentsAtom().impl();
        return hasLexicallyDeclaredVariable(ident) || hasDeclaredVariable(ident) || shadowsArguments();
    }

    bool hasDeclaredVariable(const UniquedStringImpl* ident)
    {
        auto iter = m_declaredVariables.find(ident);
        if (iter == m_declaredVariables.end())
            return false;
        VariableEnvironmentEntry entry = iter->value;
        return entry.isVar(); // The callee isn't a "var".
    }

    bool hasLexicallyDeclaredVariable(const UniquedStringImpl* ident) const
    {
        return m_lexicalVariables.contains(ident);
    }

    bool hasVariableBeingHoisted(UniquedStringImpl* ident) const
    {
        return m_variablesBeingHoisted.contains(ident);
    }

    bool hasPrivateName(UniquedStringImpl* ident)
    {
        return m_lexicalVariables.hasPrivateName(ident);
    }

    DeclarationResultMask declarePrivateMethod(UniquedStringImpl* ident, ClassElementTag tag)
    {
        ASSERT(m_allowsLexicalDeclarations);
        DeclarationResultMask result = DeclarationResult::Valid;
        auto staticTraits = tag == ClassElementTag::Static ? PrivateNameEntry::Traits::IsStatic : PrivateNameEntry::Traits::None;
        bool addResult = m_lexicalVariables.declarePrivateMethod(ident, staticTraits);

        if (!addResult) {
            result |= DeclarationResult::InvalidDuplicateDeclaration;
            return result;
        }

        return result;
    }

    enum class PrivateAccessorType { Setter, Getter };

    DeclarationResultMask declarePrivateAccessor(UniquedStringImpl* ident, ClassElementTag tag, PrivateAccessorType accessorType)
    {
        DeclarationResultMask result = DeclarationResult::Valid;
        VariableEnvironment::PrivateDeclarationResult addResult;
        auto staticTraits = tag == ClassElementTag::Static ? PrivateNameEntry::Traits::IsStatic : PrivateNameEntry::Traits::None;
        if (accessorType == PrivateAccessorType::Setter)
            addResult = m_lexicalVariables.declarePrivateSetter(RefPtr<UniquedStringImpl>(ident), staticTraits);
        else
            addResult = m_lexicalVariables.declarePrivateGetter(RefPtr<UniquedStringImpl>(ident), staticTraits);

        if (addResult == VariableEnvironment::PrivateDeclarationResult::DuplicatedName)
            result |= DeclarationResult::InvalidDuplicateDeclaration;

        if (addResult == VariableEnvironment::PrivateDeclarationResult::InvalidStaticNonStatic)
            result |= DeclarationResult::InvalidPrivateStaticNonStatic;

        return result;
    }

    DeclarationResultMask declarePrivateSetter(UniquedStringImpl* ident, ClassElementTag tag)
    {
        ASSERT(m_allowsLexicalDeclarations);
        return declarePrivateAccessor(ident, tag, PrivateAccessorType::Setter);
    }

    DeclarationResultMask declarePrivateGetter(UniquedStringImpl* ident, ClassElementTag tag)
    {
        ASSERT(m_allowsLexicalDeclarations);
        return declarePrivateAccessor(ident, tag, PrivateAccessorType::Getter);
    }

    DeclarationResultMask declarePrivateField(UniquedStringImpl* ident)
    {
        ASSERT(m_allowsLexicalDeclarations);
        DeclarationResultMask result = DeclarationResult::Valid;
        auto addResult = m_lexicalVariables.declarePrivateField(RefPtr<UniquedStringImpl>(ident));
        if (!addResult.isNewEntry)
            result |= DeclarationResult::InvalidDuplicateDeclaration;
        return result;
    }

    ALWAYS_INLINE bool hasDeclaredParameter(UniquedStringImpl* ident)
    {
        return m_declaredParameters.contains(ident) || hasDeclaredVariable(ident);
    }

    void preventAllVariableDeclarations()
    {
        m_allowsVarDeclarations = false; 
        m_allowsLexicalDeclarations = false;
    }
    void preventVarDeclarations() { m_allowsVarDeclarations = false; }
    bool allowsVarDeclarations() const { return m_allowsVarDeclarations; }
    bool allowsLexicalDeclarations() const { return m_allowsLexicalDeclarations; }

    DeclarationResultMask declareParameter(UniquedStringImpl* ident)
    {
        ASSERT(m_allowsVarDeclarations);
        DeclarationResultMask result = DeclarationResult::Valid;
        bool isArgumentsIdent = isArguments(ident);
        auto addResult = m_declaredVariables.add(ident);
        bool isDuplicateParameter = !addResult.isNewEntry && addResult.iterator->value.isParameter();
        bool isValidStrictMode = !isDuplicateParameter && Identifiers::evalAtom().impl() != ident && !isArgumentsIdent && !isStrictModeReservedWord(ident);
        addResult.iterator->value.clearIsVar();
        addResult.iterator->value.setIsParameter();
        m_isValidStrictMode = m_isValidStrictMode && isValidStrictMode;
        m_declaredParameters.add(ident);
        if (!isValidStrictMode)
            result |= DeclarationResult::InvalidStrictMode;
        if (isArgumentsIdent)
            m_shadowsArguments = true;
        if (isDuplicateParameter)
            result |= DeclarationResult::InvalidDuplicateDeclaration;

        return result;
    }
    
    bool usedVariablesContains(UniquedStringImpl* impl) const
    { 
        for (const UniquedStringImplPtrSet& set : m_usedVariables) {
            if (set.contains(impl))
                return true;
        }
        return false;
    }
    template <typename Func>
    void forEachUsedVariable(NOESCAPE const Func& func)
    {
        for (const UniquedStringImplPtrSet& set : m_usedVariables) {
            for (UniquedStringImpl* impl : set) {
                if (func(impl) == IterationStatus::Done)
                    return;
            }
        }
    }
    void useVariable(UniquedStringImpl* impl, bool isEval)
    {
        m_usesEval |= isEval;
        if (impl == m_lastAddedUsedVariable) {
            // A failure indicates that m_usedVariables was changed (a set added or removed)
            // without clearing m_lastAddedUsedVariable.
            ASSERT(m_usedVariables.last().contains(impl));
            return;
        }
        m_lastAddedUsedVariable = impl;
        m_usedVariables.last().add(impl);
    }
    void usePrivateName(UniquedStringImpl* ident)
    {
        useVariable(ident, false);
    }

    void setUsesImportMeta() { m_usesImportMeta = true; }

    void pushUsedVariableSet()
    {
        m_usedVariables.append(UniquedStringImplPtrSet());
        m_lastAddedUsedVariable = nullptr;
    }
    size_t currentUsedVariablesSize() { return m_usedVariables.size(); }
    void revertToPreviousUsedVariables(size_t size)
    {
        m_usedVariables.resize(size);
        m_lastAddedUsedVariable = nullptr;
    }
    void mergeIntoPreviousUsedVariables(size_t size)
    {
        ASSERT(size);
        if (m_usedVariables.size() <= size)
            return;
        UniquedStringImplPtrSet& destinationSet = m_usedVariables[size - 1];
        for (size_t index = size; index < m_usedVariables.size(); ++index) {
            for (UniquedStringImpl* impl : m_usedVariables[index])
                destinationSet.add(impl);
        }
        m_usedVariables.shrink(size);
        m_lastAddedUsedVariable = nullptr;
    }

    void setNeedsFullActivation() { m_needsFullActivation = true; }
    bool needsFullActivation() const { return m_needsFullActivation; }
    bool isArrowFunctionBoundary() { return m_isArrowFunctionBoundary; }
    bool isArrowFunction() { return m_isArrowFunction; }

    void setAsyncFunctionBodyDoesNotUseAwait() { m_asyncFunctionBodyDoesNotUseAwait = true; }
    bool asyncFunctionBodyDoesNotUseAwait() const { return m_asyncFunctionBodyDoesNotUseAwait; }

    void setUsesAwait() { m_usesAwait = true; }
    bool usesAwait() const { return m_usesAwait; }

    bool hasUsingDeclaration() const { return m_lexicalVariables.hasUsingDeclaration(); }

    bool hasDirectSuper() const { return m_hasDirectSuper; }
    void setHasDirectSuper() { m_hasDirectSuper = true; }

    bool needsSuperBinding() const { return m_needsSuperBinding; }
    void setNeedsSuperBinding() { m_needsSuperBinding = true; }
    
    void setEvalContextType(EvalContextType evalContextType) { m_evalContextType = evalContextType; }
    EvalContextType evalContextType() { return m_evalContextType; }

    void setDerivedContextType(DerivedContextType derivedContextType) { m_derivedContextType = derivedContextType; }
    DerivedContextType derivedContextType() const { return m_derivedContextType; }
    
    InnerArrowFunctionCodeFeatures innerArrowFunctionFeatures() { return m_innerArrowFunctionFeatures; }
    
    void setExpectedSuperBinding(SuperBinding superBinding) { m_expectedSuperBinding = superBinding; }
    SuperBinding expectedSuperBinding() const { return m_expectedSuperBinding; }
    void setConstructorKind(ConstructorKind constructorKind) { m_constructorKind = constructorKind; }
    ConstructorKind constructorKind() const { return m_constructorKind; }

    void setInnerArrowFunctionUsesSuperCall() { m_innerArrowFunctionFeatures |= SuperCallInnerArrowFunctionFeature; }
    void setInnerArrowFunctionUsesSuperProperty() { m_innerArrowFunctionFeatures |= SuperPropertyInnerArrowFunctionFeature; }
    void setInnerArrowFunctionUsesEval() { m_innerArrowFunctionFeatures |= EvalInnerArrowFunctionFeature; }
    void setInnerArrowFunctionUsesThis() { m_innerArrowFunctionFeatures |= ThisInnerArrowFunctionFeature; }
    void setInnerArrowFunctionUsesNewTarget() { m_innerArrowFunctionFeatures |= NewTargetInnerArrowFunctionFeature; }
    void setInnerArrowFunctionUsesArguments() { m_innerArrowFunctionFeatures |= ArgumentsInnerArrowFunctionFeature; }
    
    bool isEvalContext() const { return m_isEvalContext; }
    void setIsEvalContext(bool isEvalContext) { m_isEvalContext = isEvalContext; }

    void setInnerArrowFunctionUsesEvalAndUseArgumentsIfNeeded()
    {
        ASSERT(m_isArrowFunction);

        if (m_usesEval)
            setInnerArrowFunctionUsesEval();
        
        UniquedStringImpl* arguments = Identifiers::argumentsAtom().impl();
        if (usedVariablesContains(arguments) && !m_declaredVariables.contains(arguments) && !m_lexicalVariables.contains(arguments))
            setInnerArrowFunctionUsesArguments();
    }

    void addClosedVariableCandidateUnconditionally(UniquedStringImpl* impl)
    {
        m_closedVariableCandidates.add(impl);
    }

    void markLastUsedVariablesSetAsCaptured(unsigned from)
    {
        for (unsigned index = from; index < m_usedVariables.size(); ++index) {
            for (UniquedStringImpl* impl : m_usedVariables[index])
                m_closedVariableCandidates.add(impl);
        }
    }
    
    void collectFreeVariablesFrom(Scope* nestedScope, bool shouldTrackClosedVariables, bool hasPrecomputedFreeVariables = false, std::span<UniquedStringImpl* const> precomputedFreeVariables = { })
    {
        if (nestedScope->m_usesEval)
            m_usesEval = true;
        if (nestedScope->m_usesImportMeta)
            m_usesImportMeta = true;

        {
            UniquedStringImplPtrSet& destinationSet = m_usedVariables.last();
            // If nestedScope is a non-arrow function and there is an "arguments" reference,
            // we need to filter it because it should not propagate out.
            UniquedStringImpl* argumentsIdentifierOrNull = nestedScope->isFunctionBoundary() && nestedScope->hasArguments() && !nestedScope->isArrowFunctionBoundary()
                ? Identifiers::argumentsAtom().impl() : nullptr;
            // We don't want a declared variable that is used in an inner scope to be thought of as captured if
            // that inner scope is both a lexical scope and not a function. Only inner functions and "catch"
            // statements can cause variables to be captured.
            bool doTrackClosedVariables = shouldTrackClosedVariables && (nestedScope->m_isFunctionBoundary || !nestedScope->m_isLexicalScope);
            auto propagateFreeVariable = [&](UniquedStringImpl* impl) ALWAYS_INLINE_LAMBDA {
                if (impl == argumentsIdentifierOrNull)
                    return;
                destinationSet.add(impl);
                if (doTrackClosedVariables)
                    m_closedVariableCandidates.add(impl);
            };

            if (hasPrecomputedFreeVariables) {
#if ASSERT_ENABLED
                for (UniquedStringImpl* impl : precomputedFreeVariables)
                    ASSERT(!nestedScope->m_declaredVariables.contains(impl) && !nestedScope->m_lexicalVariables.contains(impl));
#endif
                for (UniquedStringImpl* impl : precomputedFreeVariables)
                    propagateFreeVariable(impl);
            } else {
                for (const UniquedStringImplPtrSet& usedVariablesSet : nestedScope->m_usedVariables) {
                    for (UniquedStringImpl* impl : usedVariablesSet) {
                        if (nestedScope->m_declaredVariables.contains(impl) || nestedScope->m_lexicalVariables.contains(impl))
                            continue;
                        propagateFreeVariable(impl);
                    }
                }
            }
        }
        // Propagate closed variable candidates downwards within the same function.
        // Cross function captures will be realized via m_usedVariables propagation.
        if (shouldTrackClosedVariables && !nestedScope->m_isFunctionBoundary && nestedScope->m_closedVariableCandidates.size())
            m_closedVariableCandidates.addAll(nestedScope->m_closedVariableCandidates);
    }
    
    void mergeInnerArrowFunctionFeatures(InnerArrowFunctionCodeFeatures arrowFunctionCodeFeatures)
    {
        m_innerArrowFunctionFeatures = m_innerArrowFunctionFeatures | arrowFunctionCodeFeatures;
    }
    
    void finalizeSloppyModeFunctionHoisting()
    {
        ASSERT(allowsVarDeclarations());
        ASSERT(!isSimpleCatchParameterScope());

        for (const auto& iter : m_sloppyModeFunctionHoistingCandidates) {
            // ES6 Annex B.3.3. The only time we can't hoist a function is if a syntax error would
            // be caused by declaring a var with that function's name or if we have a parameter with
            // that function's name. Note that we would only cause a syntax error if we had a let/const/class
            // variable with the same name.
            FunctionMetadataNode* metadata = iter.key;
            auto* function = metadata->ident();
            if (!m_lexicalVariables.contains(function)) {
                auto addResult = m_declaredVariables.add(function);
                if (addResult.isNewEntry)
                    addResult.iterator->value.setIsSloppyModeHoistedFunction();
                else if (addResult.iterator->value.isParameter())
                    continue;

                addResult.iterator->value.setIsVar();
                metadata->setIsSloppyModeHoistedFunction();
            }
        }
    }

    NEVER_INLINE void bubbleSloppyModeFunctionHoistingCandidates(Scope* parentScope)
    {
        for (const auto& iter : m_sloppyModeFunctionHoistingCandidates) {
            FunctionMetadataNode* metadata = iter.key;
            bool needsCheck = iter.value == NeedsDuplicateDeclarationCheck::Yes;
            if (!needsCheck || !m_lexicalVariables.contains(metadata->ident()) || isSimpleCatchParameterScope())
                parentScope->addSloppyModeFunctionHoistingCandidate<NeedsDuplicateDeclarationCheck::Yes>(metadata);
        }
    }

    void getCapturedVars(IdentifierSet& capturedVariables)
    {
        if (m_needsFullActivation || m_usesEval) {
            for (auto& entry : m_declaredVariables)
                capturedVariables.add(entry.key);
            return;
        }
        for (UniquedStringImpl* impl : m_closedVariableCandidates) {
            // We refer to m_declaredVariables here directly instead of a hasDeclaredVariable because we want to mark the callee as captured.
            if (!m_declaredVariables.contains(impl)) 
                continue;
            capturedVariables.add(impl);
        }
    }
    LexicallyScopedFeatures lexicallyScopedFeatures() const { return m_lexicallyScopedFeatures; }
    void setLexicallyScopedFeatures(LexicallyScopedFeatures features) { m_lexicallyScopedFeatures = features; }
    void setStrictMode() { m_lexicallyScopedFeatures |= StrictModeLexicallyScopedFeature; }
    void setTaintedByWithScope() { m_lexicallyScopedFeatures |= TaintedByWithScopeLexicallyScopedFeature; }
    bool strictMode() const { return m_lexicallyScopedFeatures & StrictModeLexicallyScopedFeature; }
    bool isValidStrictMode() const { return m_isValidStrictMode; }
    bool shadowsArguments() const { return m_shadowsArguments; }
    void setHasNonSimpleParameterList()
    {
        m_isValidStrictMode = false;
        m_hasNonSimpleParameterList = true;
    }
    bool hasNonSimpleParameterList() const { return m_hasNonSimpleParameterList; }

    bool hasSloppyModeFunctionHoistingCandidates() const { return !m_sloppyModeFunctionHoistingCandidates.isEmpty(); }

    void copyCapturedVariablesToVector(const UniquedStringImplPtrSet& usedVariables, Vector<UniquedStringImpl*, 8>& vector)
    {
        for (UniquedStringImpl* impl : usedVariables) {
            if (m_declaredVariables.contains(impl) || m_lexicalVariables.contains(impl))
                continue;
            vector.append(impl);
        }
    }

    void fillParametersForSourceProviderCache(SourceProviderCacheItemCreationParameters& parameters, const UniquedStringImplPtrSet& capturesFromParameterExpressions)
    {
        ASSERT(m_isFunction);
        ASSERT(parameters.usedVariables.isEmpty());
        parameters.usesEval = m_usesEval;
        parameters.usesImportMeta = m_usesImportMeta;
        parameters.lexicallyScopedFeatures = m_lexicallyScopedFeatures;
        parameters.needsFullActivation = m_needsFullActivation;
        parameters.innerArrowFunctionFeatures = m_innerArrowFunctionFeatures;
        parameters.needsSuperBinding = m_needsSuperBinding;
        for (const UniquedStringImplPtrSet& set : m_usedVariables)
            copyCapturedVariablesToVector(set, parameters.usedVariables);
        parameters.freeVariableCount = parameters.usedVariables.size();

        // FIXME: https://bugs.webkit.org/show_bug.cgi?id=156962
        // We add these unconditionally because we currently don't keep a separate
        // declaration scope for a function's parameters and its var/let/const declarations.
        // This is somewhat unfortunate and we should refactor to do this at some point
        // because parameters logically form a parent scope to var/let/const variables.
        // But because we don't do this, we must grab capture candidates from a parameter
        // list before we parse the body of a function because the body's declarations
        // might make us believe something isn't actually a capture candidate when it really
        // is.
        for (UniquedStringImpl* impl : capturesFromParameterExpressions)
            parameters.usedVariables.append(impl);
        ASSERT(parameters.freeVariableCount + capturesFromParameterExpressions.size() == parameters.usedVariables.size());
    }

    void restoreFromSourceProviderCache(const SourceProviderCacheItem* info)
    {
        ASSERT(m_isFunction);
        m_usesEval = info->usesEval;
        m_usesImportMeta = info->usesImportMeta;
        m_lexicallyScopedFeatures = info->lexicallyScopedFeatures();
        m_innerArrowFunctionFeatures = info->innerArrowFunctionFeatures;
        m_implementationVisibility = static_cast<ImplementationVisibility>(info->implementationVisibility);
        m_needsFullActivation = info->needsFullActivation;
        m_needsSuperBinding = info->needsSuperBinding;
        UniquedStringImplPtrSet& destSet = m_usedVariables.last();
        for (RefPtr variable : info->usedVariables())
            destSet.add(variable.get());
    }

    class MaybeParseAsGeneratorFunctionForScope;

private:
    void setIsFunction()
    {
        m_isFunction = true;
        m_isFunctionBoundary = true;
        m_hasArguments = true;
        setIsLexicalScope();
        m_isGeneratorFunction = false;
        m_isGeneratorFunctionBoundary = false;
        m_isArrowFunctionBoundary = false;
        m_isArrowFunction = false;
        m_isAsyncFunction = false;
        m_isAsyncFunctionBoundary = false;
        m_isStaticBlock = false;
        m_isStaticBlockBoundary = false;
    }

    void setIsGeneratorFunction()
    {
        setIsFunction();
        m_isGeneratorFunction = true;
    }

    void setIsGeneratorFunctionBody()
    {
        setIsFunction();
        m_hasArguments = false;
        m_isGeneratorFunction = true;
        m_isGeneratorFunctionBoundary = true;
    }
    
    void setIsArrowFunction()
    {
        setIsFunction();
        m_isArrowFunctionBoundary = true;
        m_isArrowFunction = true;
    }

    void setIsAsyncArrowFunction()
    {
        setIsArrowFunction();
        m_isAsyncFunction = true;
    }

    void setIsAsyncFunction()
    {
        setIsFunction();
        m_isAsyncFunction = true;
    }

    void setIsAsyncGeneratorFunction()
    {
        setIsFunction();
        m_isAsyncFunction = true;
        m_isGeneratorFunction = true;
    }

    void setIsAsyncGeneratorFunctionBody()
    {
        setIsFunction();
        m_hasArguments = false;
        m_isGeneratorFunction = true;
        m_isGeneratorFunctionBoundary = true;
        m_isAsyncFunction = true;
        m_isAsyncFunctionBoundary = true;
    }

    void setIsAsyncFunctionBody()
    {
        setIsFunction();
        m_hasArguments = false;
        m_isAsyncFunction = true;
        m_isAsyncFunctionBoundary = true;
    }

    void setIsAsyncArrowFunctionBody()
    {
        setIsArrowFunction();
        m_hasArguments = false;
        m_isAsyncFunction = true;
        m_isAsyncFunctionBoundary = true;
    }

    void setIsGlobalCode()
    {
        m_isGlobalCode = true;
    }

    void setIsModuleCode()
    {
        setIsGlobalCode();
        m_isModuleCode = true;
    }

    // Fields up to m_lexicalVariables are arranged to share a cache line.
    Scope* m_containingScope;
    DeclarationStacks::FunctionStack m_functionDeclarations;
    bool m_shadowsArguments : 1 { false };
    bool m_usesEval : 1 { false };
    bool m_usesImportMeta : 1 { false };
    bool m_needsFullActivation : 1 { false };
    bool m_hasDirectSuper : 1 { false };
    bool m_needsSuperBinding : 1 { false };
    bool m_allowsVarDeclarations : 1 { true };
    bool m_allowsLexicalDeclarations : 1 { true };
    bool m_isFunction : 1;
    bool m_isGeneratorFunction : 1;
    bool m_isGeneratorFunctionBoundary : 1 { false };
    bool m_isArrowFunction : 1;
    bool m_isArrowFunctionBoundary : 1 { false };
    bool m_isAsyncFunction : 1;
    bool m_isAsyncFunctionBoundary : 1 { false };
    bool m_isLexicalScope : 1 { false };
    bool m_isGlobalCode : 1 { false };
    bool m_isModuleCode : 1 { false };
    bool m_isSimpleCatchParameterScope : 1 { false };
    bool m_isCatchBlockScope : 1 { false };
    bool m_isStaticBlock : 1 { false };
    bool m_isStaticBlockBoundary : 1 { false };
    bool m_isFunctionBoundary : 1 { false };
    bool m_isValidStrictMode : 1 { true };
    bool m_hasArguments : 1 { false };
    bool m_isEvalContext : 1 { false };
    bool m_hasNonSimpleParameterList : 1 { false };
    bool m_isClassScope : 1 { false };
    bool m_asyncFunctionBodyDoesNotUseAwait : 1 { false };
    bool m_usesAwait : 1 { false };
    int m_loopDepth { 0 };
    int m_switchDepth { 0 };
    EvalContextType m_evalContextType { EvalContextType::None };
    DerivedContextType m_derivedContextType { DerivedContextType::None };
    SuperBinding m_expectedSuperBinding { SuperBinding::NotNeeded };
    ImplementationVisibility m_implementationVisibility;
    LexicallyScopedFeatures m_lexicallyScopedFeatures;
    ConstructorKind m_constructorKind { ConstructorKind::None };
    InnerArrowFunctionCodeFeatures m_innerArrowFunctionFeatures { 0 };
    Vector<KeyValuePair<FunctionMetadataNode*, NeedsDuplicateDeclarationCheck>> m_sloppyModeFunctionHoistingCandidates; // in declaration order

    // offset 64 in release mode
    VariableEnvironment m_lexicalVariables;
    VariableEnvironment m_declaredVariables;
    UniquedStringImplPtrSet m_declaredParameters;
    UniquedStringImplPtrSet m_variablesBeingHoisted;
    typedef Vector<ScopeLabelInfo, 2> LabelStack;
    std::unique_ptr<LabelStack> m_labels;

    UniquedStringImpl* m_lastAddedUsedVariable { nullptr };
    Vector<UniquedStringImplPtrSet, 6> m_usedVariables;
    HashSet<UniquedStringImpl*> m_closedVariableCandidates;

    static void verifyLayout();
};

inline void Scope::verifyLayout()
{
#if !ASSERT_ENABLED && !ASAN_ENABLED && CPU(ARM64) && CPU(ADDRESS64)
    static_assert(OBJECT_OFFSETOF(Scope, m_lexicalVariables) == JSC_CACHE_LINE_SIZE, "Scope hot field layout drifted.");
#endif
}

typedef SegmentedVector<Scope, 20, 10> ScopeStack;

enum class ArgumentType { Normal, Spread };
enum class ParsingContext { Normal, FunctionConstructor };

template <typename LexerType>
class JSC_CACHE_LINE_ALIGNED Parser {
    WTF_MAKE_NONCOPYABLE(Parser);
    WTF_MAKE_TZONE_NON_HEAP_ALLOCATABLE(Parser);

public:
    Parser(VM&, const SourceCode&, ImplementationVisibility, JSParserBuiltinMode, LexicallyScopedFeatures, JSParserScriptMode, SourceParseMode, FunctionMode, SuperBinding, ConstructorKind = ConstructorKind::None, DerivedContextType = DerivedContextType::None, bool isEvalContext = false, EvalContextType = EvalContextType::None, DebuggerParseData* = nullptr, bool isInsideOrdinaryFunction = false);
    ~Parser();

    template <class ParsedNode>
    std::unique_ptr<ParsedNode> parse(ParserError&, const Identifier&, ParsingContext, std::optional<int> functionConstructorParametersEndPosition = std::nullopt, const PrivateNameEnvironment* = nullptr, const FixedVector<UnlinkedFunctionExecutable::ClassElementDefinition>* = nullptr);

    void overrideConstructorKindForTopLevelFunctionExpressions(ConstructorKind constructorKind) { m_constructorKindForTopLevelFunctionExpressions = constructorKind; }

    JSTokenLocation locationBeforeLastToken() const { return m_lastTokenLocation; }

    struct CallOrApplyDepthScope {
        CallOrApplyDepthScope(Parser* parser)
            : m_parser(parser)
            , m_parent(parser->m_callOrApplyDepthScope)
            , m_depth(m_parent ? m_parent->m_depth + 1 : 0)
            , m_depthOfInnermostChild(m_depth)
        {
            parser->m_callOrApplyDepthScope = this;
        }

        size_t distanceToInnermostChild() const
        {
            ASSERT(m_depthOfInnermostChild >= m_depth);
            return m_depthOfInnermostChild - m_depth;
        }

        ~CallOrApplyDepthScope()
        {
            if (m_parent)
                m_parent->m_depthOfInnermostChild = std::max(m_depthOfInnermostChild, m_parent->m_depthOfInnermostChild);
            m_parser->m_callOrApplyDepthScope = m_parent;
        }

    private:

        Parser* m_parser;
        CallOrApplyDepthScope* m_parent;
        size_t m_depth;
        size_t m_depthOfInnermostChild;
    };

private:
    struct AllowInOverride {
        AllowInOverride(Parser* parser)
            : m_parser(parser)
            , m_oldAllowsIn(parser->m_allowsIn)
        {
            parser->m_allowsIn = true;
        }
        ~AllowInOverride()
        {
            m_parser->m_allowsIn = m_oldAllowsIn;
        }
        Parser* m_parser;
        bool m_oldAllowsIn;
    };

    struct AutoPopScope {
        AutoPopScope(Parser* parser, Scope* scope)
            : m_scope(scope)
            , m_parser(parser)
        {
        }

        ~AutoPopScope()
        {
            if (m_parser)
                m_parser->popScope(m_scope, false);
        }

        void setPopped() { m_parser = nullptr; }

        Scope* operator->() { return m_scope; }
        Scope* scope() { return m_scope; }

    private:
        Scope* m_scope;
        Parser* m_parser;
    };

    struct AutoCleanupLexicalScope {
        // We can allocate this object on the stack without actually knowing beforehand if we're
        // going to create a new lexical scope. If we decide to create a new lexical scope, we
        // can pass the scope into this obejct and it will take care of the cleanup for us if the parse fails.
        // This is helpful if we may fail from syntax errors after creating a lexical scope conditionally.
        AutoCleanupLexicalScope()
            : m_scope(nullptr)
            , m_parser(nullptr)
        {
        }

        ~AutoCleanupLexicalScope()
        {
            // This should only ever be called if we fail from a syntax error. Otherwise
            // it's the intention that a user of this class pops this scope manually on a
            // successful parse.
            if (isValid())
                m_parser->popScope(m_scope, false);
        }

        void setIsValid(Scope* scope, Parser* parser)
        {
            RELEASE_ASSERT(scope->isLexicalScope());
            m_scope = scope;
            m_parser = parser;
        }

        bool isValid() const { return !!m_parser; }
        void setPopped() { m_parser = nullptr; }
        Scope* scope() { return m_scope; }

    private:
        Scope* m_scope;
        Parser* m_parser;
    };

    ALWAYS_INLINE DestructuringKind destructuringKindFromDeclarationType(DeclarationType type)
    {
        switch (type) {
        case DeclarationType::VarDeclaration:
            return DestructuringKind::DestructureToVariables;
        case DeclarationType::LetDeclaration:
            return DestructuringKind::DestructureToLet;
        case DeclarationType::ConstDeclaration:
            return DestructuringKind::DestructureToConst;
        case DeclarationType::UsingDeclaration:
        case DeclarationType::AwaitUsingDeclaration:
            RELEASE_ASSERT_NOT_REACHED();
            return DestructuringKind::DestructureToVariables;
        }

        RELEASE_ASSERT_NOT_REACHED();
        return DestructuringKind::DestructureToVariables;
    }

    ALWAYS_INLINE const char* declarationTypeToVariableKind(DeclarationType type)
    {
        switch (type) {
        case DeclarationType::VarDeclaration:
            return "variable name";
        case DeclarationType::LetDeclaration:
        case DeclarationType::ConstDeclaration:
            return "lexical variable name";
        case DeclarationType::UsingDeclaration:
        case DeclarationType::AwaitUsingDeclaration:
            return "using variable name";
        }
        RELEASE_ASSERT_NOT_REACHED();
        return "invalid";
    }

    ALWAYS_INLINE AssignmentContext assignmentContextFromDeclarationType(DeclarationType type)
    {
        switch (type) {
        case DeclarationType::ConstDeclaration:
            return AssignmentContext::ConstDeclarationStatement;
        case DeclarationType::UsingDeclaration:
            return AssignmentContext::UsingDeclarationStatement;
        case DeclarationType::AwaitUsingDeclaration:
            return AssignmentContext::AwaitUsingDeclarationStatement;
        default:
            return AssignmentContext::DeclarationStatement;
        }
    }

    ALWAYS_INLINE SourceParseMode sourceParseMode() const { return m_parseMode; }
    ALWAYS_INLINE FunctionMode functionMode() const { return m_functionMode; }
    ALWAYS_INLINE bool isEvalOrArguments(UniquedStringImpl* ident) { return isEvalOrArgumentsIdentifier(ident); }

    Scope* upperScope(int n)
    {
        ASSERT(m_scopeStack.size() >= size_t(1 + n));
        return &m_scopeStack[m_scopeStack.size() - 1 - n];
    }

    Scope* currentScope()
    {
        return m_currentScope;
    }

    Scope* currentVariableScope()
    {
        Scope* scope = currentScope();
        while (!scope->allowsVarDeclarations())
            scope = scope->containingScope();
        return scope;
    }

    Scope* currentLexicalDeclarationScope()
    {
        Scope* scope = currentScope();
        while (!scope->allowsLexicalDeclarations())
            scope = scope->containingScope();
        return scope;
    }

    Scope* currentFunctionScope()
    {
        Scope* scope = currentScope();
        while (scope->containingScope() && !scope->isFunctionBoundary())
            scope = scope->containingScope();
        // When reaching the top level scope (it can be non function scope), we return it.
        return scope;
    }

    Scope* findPrivateNameScope()
    {
        Scope* scope = currentScope();
        while (scope->containingScope() && !scope->isPrivateNameScope())
            scope = scope->containingScope();
        if (scope->isPrivateNameScope())
            return scope;
        return nullptr;
    }

    Scope* closestParentOrdinaryFunctionNonLexicalScope()
    {
        Scope* scope = currentScope();
        while (scope->containingScope()) {
            if (scope->isFunctionBoundary() && !scope->isGeneratorFunctionBoundary() && !scope->isAsyncFunctionBoundary() && !scope->isArrowFunctionBoundary())
                break;
            scope = scope->containingScope();
        }
        // When reaching the top level scope (it can be non ordinary function scope), we return it.
        return scope;
    }

    bool declaresArgumentsVariable(Scope* scope) { return scope->declaredVariables().contains(Identifiers::argumentsAtom().impl()); }

    // Holds the first value of the body's `var arguments` until the body starts, out of reach of the parameters' closures.
    void declareArgumentsVariableInWrapper()
    {
        UniquedStringImpl* arguments = Identifiers::argumentsAtom().impl();
        currentScope()->declareVariable(arguments);
        currentScope()->useVariable(arguments, false);
    }

    // Walk to the closest scope that has its own `arguments` binding (or the top-level
    // scope). Arrow functions and lexical scopes are transparent for `arguments`.
    Scope* closestScopeOwningArguments()
    {
        Scope* scope = currentScope();
        while (scope->containingScope()) {
            if (scope->isFunctionBoundary() && !scope->isArrowFunctionBoundary())
                break;
            scope = scope->containingScope();
        }
        return scope;
    }

    Scope* closestClassScopeOrTopLevelScope()
    {
        Scope* scope = currentScope();
        while (scope->containingScope() && !scope->isClassScope())
            scope = scope->containingScope();
        return scope;
    }

    Scope* pushScope()
    {
        ImplementationVisibility implementationVisibility = m_implementationVisibility;
        LexicallyScopedFeatures lexicallyScopedFeatures = NoLexicallyScopedFeatures;
        bool isFunction = false;
        bool isGeneratorFunction = false;
        bool isArrowFunction = false;
        bool isAsyncFunction = false;
        bool isStaticBlock = false;
        Scope* parentScope = m_currentScope;
        if (parentScope) {
            implementationVisibility = parentScope->implementationVisibility();
            lexicallyScopedFeatures = parentScope->lexicallyScopedFeatures();
            isFunction = parentScope->isFunction();
            isGeneratorFunction = parentScope->isGeneratorFunction();
            isArrowFunction = parentScope->isArrowFunction();
            isAsyncFunction = parentScope->isAsyncFunction();
            isStaticBlock = parentScope->isStaticBlock();
        }
        m_currentScope = &m_scopeStack.alloc(parentScope, implementationVisibility, lexicallyScopedFeatures, isFunction, isGeneratorFunction, isArrowFunction, isAsyncFunction, isStaticBlock);
        return m_currentScope;
    }

    void resetImplementationVisibilityIfNeeded()
    {
        // Find the closest function boundary that is not the current scope (if the current scope
        // is also a function boundary). If the implementation visibility of that scope is not
        // recursive, reset the implementation visibility of the current scope.

        if (!m_currentScope->isFunctionBoundary())
            return;

        for (Scope* scope = m_currentScope->containingScope(); scope; scope = scope->containingScope()) {
            if (!scope->isFunctionBoundary())
                continue;

            if (scope->implementationVisibility() != ImplementationVisibility::PrivateRecursive)
                m_currentScope->resetImplementationVisibility();
            break;
        }
    }

    std::tuple<VariableEnvironment, DeclarationStacks::FunctionStack> popScopeInternal(Scope* scope, bool shouldTrackClosedVariables, bool hasPrecomputedFreeVariables = false, std::span<UniquedStringImpl* const> precomputedFreeVariables = { })
    {
        EXCEPTION_ASSERT_UNUSED(scope, scope == m_currentScope);
        ASSERT(m_scopeStack.size() > 1);
        Scope* lastScope = m_currentScope;
        Scope* parentScope = lastScope->containingScope();

        lastScope->finalizeLexicalEnvironment();

        parentScope->collectFreeVariablesFrom(lastScope, shouldTrackClosedVariables, hasPrecomputedFreeVariables, precomputedFreeVariables);

        if (lastScope->hasSloppyModeFunctionHoistingCandidates())
            lastScope->bubbleSloppyModeFunctionHoistingCandidates(parentScope);

        if (lastScope->isArrowFunction())
            lastScope->setInnerArrowFunctionUsesEvalAndUseArgumentsIfNeeded();

        if (!(lastScope->isFunctionBoundary() && !lastScope->isArrowFunctionBoundary()))
            parentScope->mergeInnerArrowFunctionFeatures(lastScope->innerArrowFunctionFeatures());

        if (!lastScope->isFunctionBoundary() && lastScope->needsFullActivation())
            parentScope->setNeedsFullActivation();
        std::tuple result { lastScope->takeLexicalEnvironment(), lastScope->takeFunctionDeclarations() };
        m_scopeStack.removeLast();
        m_currentScope = parentScope;
        return result;
    }

    ALWAYS_INLINE std::tuple<VariableEnvironment, DeclarationStacks::FunctionStack> popScope(Scope* scope, bool shouldTrackClosedVariables)
    {
        return popScopeInternal(scope, shouldTrackClosedVariables);
    }

    // If hasPrecomputedFreeVariables is true, precomputedFreeVariables contains nestedScope's
    // free variables already computed by the caller. Conceptually these two parameters form an
    // std::optional<std::span>, but we keep them separate so they are passed in registers.
    // This code is hot enough that it makes a difference.
    ALWAYS_INLINE std::tuple<VariableEnvironment, DeclarationStacks::FunctionStack> popScope(AutoPopScope& scope, bool shouldTrackClosedVariables, bool hasPrecomputedFreeVariables = false, std::span<UniquedStringImpl* const> precomputedFreeVariables = { })
    {
        scope.setPopped();
        return popScopeInternal(scope.scope(), shouldTrackClosedVariables, hasPrecomputedFreeVariables, precomputedFreeVariables);
    }

    ALWAYS_INLINE std::tuple<VariableEnvironment, DeclarationStacks::FunctionStack> popScope(AutoCleanupLexicalScope& cleanupScope, bool shouldTrackClosedVariables)
    {
        RELEASE_ASSERT(cleanupScope.isValid());
        Scope* scope = cleanupScope.scope();
        cleanupScope.setPopped();
        return popScopeInternal(scope, shouldTrackClosedVariables);
    }

    NEVER_INLINE DeclarationResultMask declareHoistedVariable(UniquedStringImpl* ident)
    {
        Scope* scope = currentScope();
        while (true) {
            // Annex B.3.5 exempts `try {} catch (e) { var e; }` from being a syntax error.
            if (scope->hasLexicallyDeclaredVariable(ident) && !scope->isSimpleCatchParameterScope())
                return DeclarationResult::InvalidDuplicateDeclaration;

            if (scope->allowsVarDeclarations())
                return scope->declareVariable(ident);

            scope->addVariableBeingHoisted(ident);
            scope = scope->containingScope();
        }
    }

    DeclarationResultMask declareVariable(UniquedStringImpl* ident, DeclarationType type = DeclarationType::VarDeclaration, DeclarationImportType importType = DeclarationImportType::NotImported)
    {
        if (type == DeclarationType::VarDeclaration)
            return declareHoistedVariable(ident);

        ASSERT(type == DeclarationType::LetDeclaration || type == DeclarationType::ConstDeclaration || type == DeclarationType::UsingDeclaration || type == DeclarationType::AwaitUsingDeclaration);
        // Lexical variables declared at a top level scope that shadow arguments or vars are not allowed.
        if (!m_lexer->isReparsingFunction() && m_statementDepth == 1 && (hasDeclaredParameter(ident) || hasDeclaredVariable(ident)))
            return DeclarationResult::InvalidDuplicateDeclaration;

        Scope* scope = currentLexicalDeclarationScope();
        if (scope->isCatchBlockScope() && scope->containingScope()->hasLexicallyDeclaredVariable(ident))
            return DeclarationResult::InvalidDuplicateDeclaration;

        bool isAwaitUsing = type == DeclarationType::AwaitUsingDeclaration;
        bool isUsing = type == DeclarationType::UsingDeclaration || isAwaitUsing;
        return scope->declareLexicalVariable(ident, type == DeclarationType::ConstDeclaration || isUsing, importType, isUsing, isAwaitUsing);
    }

    std::pair<DeclarationResultMask, Scope*> declareFunction(UniquedStringImpl* ident)
    {
        if (m_statementDepth == 1 && !currentScope()->isModuleCode()) {
            // Functions declared at the top-most scope (both in sloppy and strict mode) are declared as vars
            // for backwards compatibility, allowing us to declare functions with the same name more than once, except
            // Module code. Please see https://webkit.org/b/263269 for detailed explanation and ECMA-262 references.
            Scope* variableScope = currentVariableScope();
            return std::make_pair(variableScope->declareFunctionAsVar(ident), variableScope);
        }

        Scope* lexicalVariableScope = currentLexicalDeclarationScope();
        if (lexicalVariableScope->isCatchBlockScope() && lexicalVariableScope->containingScope()->hasLexicallyDeclaredVariable(ident))
            return std::make_pair(DeclarationResult::InvalidDuplicateDeclaration, lexicalVariableScope);

        bool isFunctionDeclaration = m_parseMode == SourceParseMode::NormalFunctionMode;
        return std::make_pair(lexicalVariableScope->declareFunctionAsLet(ident, isFunctionDeclaration), lexicalVariableScope);
    }

    NEVER_INLINE bool hasDeclaredVariable(UniquedStringImpl* ident)
    {
        Scope* scope = currentScope();
        while (!scope->allowsVarDeclarations())
            scope = scope->containingScope();
        return scope->hasDeclaredVariable(ident);
    }

    NEVER_INLINE bool hasDeclaredParameter(UniquedStringImpl* ident)
    {
        // FIXME: hasDeclaredParameter() is not valid during reparsing of generator or async function bodies, because their formal
        // parameters are declared in a scope unavailable during reparsing. Note that it is redundant to call this function during
        // reparsing anyways, as the function is already guaranteed to be valid by the original parsing.
        // https://bugs.webkit.org/show_bug.cgi?id=164087
        ASSERT(!m_lexer->isReparsingFunction());

        Scope* scope = currentScope();
        while (!scope->allowsVarDeclarations())
            scope = scope->containingScope();

        if (scope->isGeneratorFunctionBoundary() || scope->isAsyncFunctionBoundary()) {
            // The formal parameters which need to be verified for Generators and Async Function bodies occur
            // in the outer wrapper function, so pick the outer scope here.
            scope = scope->containingScope();
        }
        return scope->hasDeclaredParameter(ident);
    }

    bool exportName(UniquedStringImpl* ident)
    {
        ASSERT(!currentScope()->containingScope());
        ASSERT(m_moduleScopeData);
        return m_moduleScopeData->exportName(ident);
    }
    
    const SourceProviderCacheItem* findCachedFunctionInfo(int openBracePos) 
    {
        return m_functionCache ? m_functionCache->get(openBracePos) : nullptr;
    }

    Parser();

    struct ParseInnerResult {
        FunctionParameters* parameters;
        SourceElements* sourceElements;
        DeclarationStacks::FunctionStack functionDeclarations;
        VariableEnvironment varDeclarations;
        VariableEnvironment lexicalVariables;
        CodeFeatures features;
        unsigned usedPrivateNameCount;
    };
    std::expected<ParseInnerResult, String> parseInner(const Identifier&, ParsingContext, std::optional<int> functionConstructorParametersEndPosition, const FixedVector<UnlinkedFunctionExecutable::ClassElementDefinition>*, const PrivateNameEnvironment* parentScopePrivateNames);

    enum class FunctionParsePhase { Parameters, Body };

    struct ParserState {
        int assignmentCount { 0 };
        int nonLHSCount { 0 };
        int nonTrivialExpressionCount { 0 };
        int returnStatementCount { 0 };
        int unaryTokenStackDepth { 0 };
        FunctionParsePhase functionParsePhase { FunctionParsePhase::Body };
        UniquedStringImpl* lastIdentifier { nullptr };
        UniquedStringImpl* lastFunctionName { nullptr };
        UniquedStringImpl* lastPrivateName { nullptr };
        bool allowAwait { true };
        bool isParsingClassFieldInitializer { false };
        bool classFieldInitMasksAsync { false };
    };

    struct LexerState {
        int startOffset;
        JSTokenLocation lastTokenLocation;
        bool hasLineTerminatorBeforeToken;
        JSTokenType lastTokenType;
    };

    struct SavePoint {
        ParserState parserState;
        LexerState lexerState;
    };

    struct SavePointWithError : public SavePoint {
        bool lexerError;
        String lexerErrorMessage;
        String parserErrorMessage;
    };

    // Used to determine type of error to report.
    bool isFunctionMetadataNode(ScopeNode*) { return false; }
    bool isFunctionMetadataNode(FunctionMetadataNode*) { return true; }

    ALWAYS_INLINE void next(OptionSet<LexerFlags> lexerFlags = { })
    {
        m_lastTokenLocation = m_token.location();
        m_lastTokenType = m_token.m_type;
        m_lexer->setHasLineTerminatorBeforeToken(false);
        if (auto token = m_lexer->tryLexSingleCharacterToken(&m_token))
            m_token.m_type = *token;
        else
            m_token.m_type = m_lexer->lexSlow(&m_token, lexerFlags, strictMode());
    }

    ALWAYS_INLINE void nextWithoutClearingLineTerminator(OptionSet<LexerFlags> lexerFlags = { })
    {
        m_lastTokenLocation = m_token.location();
        m_lastTokenType = m_token.m_type;
        if (auto token = m_lexer->tryLexSingleCharacterToken(&m_token))
            m_token.m_type = *token;
        else
            m_token.m_type = m_lexer->lexSlow(&m_token, lexerFlags, strictMode());
    }

    template <class TreeBuilder>
    ALWAYS_INLINE void lexCurrentTokenAgainUnderCurrentContext(TreeBuilder& context)
    {
        auto savePoint = createSavePoint(context);
        restoreSavePoint(context, savePoint);
    }

    ALWAYS_INLINE bool nextTokenIsColon()
    {
        return m_lexer->nextTokenIsColon();
    }

    ALWAYS_INLINE bool nextCharacterEndsOperand() const
    {
        switch (m_lexer->nextCharacter()) {
        case ',':
        case ')':
        case ']':
        case ';':
        case '}':
        case ':':
            return true;
        default:
            return false;
        }
    }

    ALWAYS_INLINE bool consume(JSTokenType expected, OptionSet<LexerFlags> flags = { })
    {
        bool result = m_token.m_type == expected;
        if (result)
            next(flags);
        return result;
    }

    void printUnexpectedTokenText(WTF::PrintStream&);
    ALWAYS_INLINE StringView getToken()
    {
        return m_lexer->getToken(m_token);
    }

    ALWAYS_INLINE StringView getToken(const JSToken& token)
    {
        return m_lexer->getToken(token);
    }

    ALWAYS_INLINE bool match(JSTokenType expected)
    {
        return m_token.m_type == expected;
    }

    ALWAYS_INLINE bool matchAndUpdate(JSTokenType expected, const JSToken& token)
    {
        if (match(expected)) {
            m_token = token;
            return true;
        }

        return false;
    }

    ALWAYS_INLINE bool matchContextualKeyword(UniquedStringImpl* identifier)
    {
        return m_token.m_type == IDENT && m_token.m_data.ident == identifier && !m_token.m_data.escaped;
    }

    ALWAYS_INLINE bool matchIdentifierOrKeyword()
    {
        return isIdentifierOrKeyword(m_token);
    }
    
    ALWAYS_INLINE unsigned tokenStart()
    {
        return m_token.m_startPosition.offset;
    }
    
    ALWAYS_INLINE const JSTextPosition& tokenStartPosition() LIFETIME_BOUND
    {
        return m_token.m_startPosition;
    }

    ALWAYS_INLINE const JSTextPosition& tokenEndPosition() LIFETIME_BOUND
    {
        return m_token.m_endPosition;
    }
    
    ALWAYS_INLINE JSTokenLocation tokenLocation()
    {
        return m_token.location();
    }

    void setErrorMessage(const String& message)
    {
        ASSERT_WITH_MESSAGE(!message.isEmpty(), "Attempted to set the empty string as an error message. Likely caused by invalid UTF8 used when creating the message.");
        m_errorMessage = message;
        if (m_errorMessage.isEmpty())
            m_errorMessage = "Unparseable script"_s;
    }
    
    NEVER_INLINE void logError(bool);
    template <typename... Args>
    NEVER_INLINE void logError(bool, Args&&...);
    
    NEVER_INLINE void updateErrorWithNameAndMessage(ASCIILiteral beforeMessage, const String& name, ASCIILiteral afterMessage)
    {
        m_errorMessage = makeString(beforeMessage, " '"_s, name, "' "_s, afterMessage);
    }
    
    NEVER_INLINE void updateErrorMessage(const char* msg)
    {
        ASSERT(msg);
        m_errorMessage = String::fromLatin1(msg);
        ASSERT(!m_errorMessage.isNull());
    }

    ALWAYS_INLINE void recordPauseLocation(const JSTextPosition&);
    ALWAYS_INLINE void recordFunctionEntryLocation(const JSTextPosition&);
    ALWAYS_INLINE void recordFunctionLeaveLocation(const JSTextPosition&);

    void startLoop() { currentScope()->startLoop(); }
    void endLoop() { currentScope()->endLoop(); }
    void startSwitch() { currentScope()->startSwitch(); }
    void endSwitch() { currentScope()->endSwitch(); }
    ImplementationVisibility implementationVisibility() { return currentScope()->implementationVisibility(); }
    LexicallyScopedFeatures lexicallyScopedFeatures() { return currentScope()->lexicallyScopedFeatures(); }
    void setStrictMode() { currentScope()->setStrictMode(); }
    bool strictMode() { return currentScope()->strictMode(); }
    bool isValidStrictMode()
    {
        if (!m_currentScope->isValidStrictMode())
            return false;

        // In the case of Generator or Async function bodies, also check the wrapper function, whose name or
        // arguments may be invalid.
        if ((m_currentScope->isGeneratorFunctionBoundary() || m_currentScope->isAsyncFunctionBoundary()) && m_currentScope->containingScope()) [[unlikely]]
            return m_currentScope->containingScope()->isValidStrictMode();
        return true;
    }
    DeclarationResultMask declareParameter(UniquedStringImpl* ident) { return currentScope()->declareParameter(ident); }
    bool declareRestOrNormalParameter(UniquedStringImpl*, UniquedStringImpl**);

    bool breakIsValid()
    {
        Scope* current = currentScope();
        while (!current->breakIsValid()) {
            if (!current->hasContainingScope() || current->isStaticBlockBoundary())
                return false;
            current = current->containingScope();
        }
        return true;
    }
    bool continueIsValid()
    {
        Scope* current = currentScope();
        while (!current->continueIsValid()) {
            if (!current->hasContainingScope() || current->isStaticBlockBoundary())
                return false;
            current = current->containingScope();
        }
        return true;
    }
    void pushLabel(UniquedStringImpl* label, bool isLoop) { currentScope()->pushLabel(label, isLoop); }
    void popLabel(Scope* scope) { scope->popLabel(); }
    ScopeLabelInfo* getLabel(UniquedStringImpl* label)
    {
        Scope* current = currentScope();
        ScopeLabelInfo* result = nullptr;
        while (!(result = current->getLabel(label))) {
            if (!current->hasContainingScope())
                return nullptr;
            current = current->containingScope();
        }
        return result;
    }

    ALWAYS_INLINE bool matchSpecIdentifier()
    {
        return match(IDENT) || isAllowedIdentifierLet(m_token) || isAllowedIdentifierYield(m_token) || isPossiblyEscapedAwait(m_token);
    }

    // Special case where some information is already known.
    ALWAYS_INLINE bool matchSpecIdentifier(bool canUseYield, bool isAwait)
    {
        return isAwait || match(IDENT) || isAllowedIdentifierLet(m_token) || (canUseYield && isPossiblyEscapedYield(m_token));
    }

    ALWAYS_INLINE bool matchIdentifierOrPossiblyEscapedContextualKeyword()
    {
        return match(IDENT) || isPossiblyEscapedLet(m_token) || isPossiblyEscapedYield(m_token) || isPossiblyEscapedAwait(m_token);
    }

    template <class TreeBuilder> TreeSourceElements parseSourceElements(TreeBuilder&, SourceElementsMode);
    template <class TreeBuilder> TreeSourceElements parseGeneratorFunctionSourceElements(TreeBuilder&, UniquedStringImpl* name, SourceElementsMode);
    template <class TreeBuilder> TreeSourceElements parseAsyncFunctionSourceElements(TreeBuilder&, UniquedStringImpl* calleeName, bool isArrowFunctionBodyExpression, SourceElementsMode);
    template <class TreeBuilder> TreeSourceElements parseAsyncGeneratorFunctionSourceElements(TreeBuilder&, UniquedStringImpl* calleeName, bool isArrowFunctionBodyExpression, SourceElementsMode);
    template <class TreeBuilder> TreeSourceElements parseSingleFunction(TreeBuilder&, std::optional<int> functionConstructorParametersEndPosition);
    template <class TreeBuilder> TreeSourceElements parseClassFieldInitializerSourceElements(TreeBuilder&, const FixedVector<UnlinkedFunctionExecutable::ClassElementDefinition>&);
    template <class TreeBuilder> TreeStatement parseStatementListItem(TreeBuilder&, UniquedStringImpl*& directive, unsigned* directiveLiteralLength);
    template <class TreeBuilder> TreeStatement parseStatement(TreeBuilder&, UniquedStringImpl*& directive, unsigned* directiveLiteralLength = nullptr);
    enum class ExportType { Exported, NotExported };
    template <class TreeBuilder> TreeStatement parseClassDeclaration(TreeBuilder&, ExportType = ExportType::NotExported, DeclarationDefaultContext = DeclarationDefaultContext::Standard);
    enum class FunctionDeclarationType { Declaration, Statement };
    template <class TreeBuilder> TreeStatement parseFunctionDeclaration(TreeBuilder&, FunctionDeclarationType = FunctionDeclarationType::Declaration, ExportType = ExportType::NotExported, DeclarationDefaultContext = DeclarationDefaultContext::Standard, std::optional<int> functionConstructorParametersEndPosition = std::nullopt);
    template <class TreeBuilder> TreeStatement parseFunctionDeclarationStatement(TreeBuilder&, bool parentAllowsFunctionDeclarationAsStatement);
    template <class TreeBuilder> TreeStatement parseAsyncFunctionDeclaration(TreeBuilder&, unsigned functionStart, ExportType = ExportType::NotExported, DeclarationDefaultContext = DeclarationDefaultContext::Standard, std::optional<int> functionConstructorParametersEndPosition = std::nullopt);
    template <class TreeBuilder> TreeStatement parseVariableDeclaration(TreeBuilder&, DeclarationType, ExportType = ExportType::NotExported);
    template <class TreeBuilder> TreeStatement parseDoWhileStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseWhileStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseForStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseBreakStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseContinueStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseReturnStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseThrowStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseWithStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseSwitchStatement(TreeBuilder&);
    template <class TreeBuilder> TreeClauseList parseSwitchClauses(TreeBuilder&);
    template <class TreeBuilder> TreeClause parseSwitchDefaultClause(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseTryStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseDebuggerStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseExpressionStatement(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseExpressionOrLabelStatement(TreeBuilder&, bool allowFunctionDeclarationAsStatement);
    template <class TreeBuilder> TreeStatement parseIfStatement(TreeBuilder&);
    enum class BlockType : uint8_t { Normal, CatchBlock, StaticBlock };
    template <class TreeBuilder> TreeStatement parseBlockStatement(TreeBuilder&, BlockType = BlockType::Normal);
    template <class TreeBuilder> TreeExpression parseExpression(TreeBuilder&);
    template <class TreeBuilder> TreeExpression parseAssignmentExpression(TreeBuilder&);
    template <typename TreeBuilder> NEVER_INLINE TreeExpression parseArrowFunctionCandidate(TreeBuilder&, SavePoint&, const JSTokenLocation&, bool isArrowFunctionToken, bool wasOpenParen, size_t usedVariablesSize, bool& shouldReturnResult);
    template <typename TreeBuilder> NEVER_INLINE TreeExpression parseDestructuringAssignment(TreeBuilder&, SavePoint&, const JSTokenLocation&, bool isPossiblePattern);
    template <class TreeBuilder> TreeExpression parseYieldExpression(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseConditionalExpression(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseBinaryExpression(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseUnaryExpression(TreeBuilder&);
    template <class TreeBuilder> NEVER_INLINE TreeExpression parseAwaitExpression(TreeBuilder&);
    template <class TreeBuilder> TreeExpression parseMemberExpression(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression tryParseArgumentsDotLengthForFastPath(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parsePrimaryExpression(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseArrayLiteral(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseArrayElement(TreeBuilder&);
    template <typename Functor> ALWAYS_INLINE void scanSimpleArrayElementsAfterComma(const Functor&);
    template <class TreeBuilder> ALWAYS_INLINE void parseSimpleArrayElementsAfterComma(TreeBuilder&, typename TreeBuilder::ElementList& tail);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseConstantArrayPrefix(TreeBuilder&, const JSTokenLocation&, typename TreeBuilder::ElementList& head, typename TreeBuilder::ElementList& tail);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseObjectLiteral(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeClassExpression parseClassExpression(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseFunctionExpression(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseAsyncFunctionExpression(TreeBuilder&, const JSTokenLocation&);
    template <class TreeBuilder> ALWAYS_INLINE TreeArguments parseArguments(TreeBuilder&);
    template <class TreeBuilder> ALWAYS_INLINE TreeExpression parseArgument(TreeBuilder&, ArgumentType&);
    template <class TreeBuilder> TreeProperty parseProperty(TreeBuilder&);
    template <class TreeBuilder> TreeExpression parsePropertyMethod(TreeBuilder& context, UniquedStringImpl* methodName, unsigned functionStart);
    template <class TreeBuilder> TreeProperty parseGetterSetter(TreeBuilder&, PropertyNode::Type, unsigned getterOrSetterStartOffset, ConstructorKind, ClassElementTag);
    template <class TreeBuilder> ALWAYS_INLINE TreeFunctionBody parseFunctionBody(TreeBuilder&, SyntaxChecker&, const JSTokenLocation&, unsigned functionStart, int functionNameStart, int parametersStart, ConstructorKind, SuperBinding, FunctionBodyType, unsigned);
    template <class TreeBuilder> ALWAYS_INLINE bool parseFormalParameters(TreeBuilder&, TreeFormalParameterList, bool isArrowFunction, bool isMethod, unsigned&);
    enum VarDeclarationListContext { ForLoopContext, VarDeclarationContext };
    template <class TreeBuilder> TreeExpression parseVariableDeclarationList(TreeBuilder&, int& declarations, TreeDestructuringPattern& lastPattern, TreeExpression& lastInitializer, JSTextPosition& identStart, JSTextPosition& initStart, JSTextPosition& initEnd, VarDeclarationListContext, DeclarationType, ExportType, bool& forLoopConstDoesNotHaveInitializer, bool isLetKeywordConsumed);
    template <class TreeBuilder> TreeSourceElements parseArrowFunctionSingleExpressionBodySourceElements(TreeBuilder&);
    template <class TreeBuilder> TreeExpression parseArrowFunctionExpression(TreeBuilder&, bool isAsync, const JSTokenLocation&);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern createBindingPattern(TreeBuilder&, DestructuringKind, ExportType, UniquedStringImpl*, const JSToken&, AssignmentContext, UniquedStringImpl** duplicateIdentifier);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern createAssignmentElement(TreeBuilder&, TreeExpression&, const JSTextPosition&, const JSTextPosition&);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern parseObjectRestBindingOrAssignmentElement(TreeBuilder& context, DestructuringKind, ExportType, UniquedStringImpl** duplicateIdentifier, AssignmentContext bindingContext);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern parseBindingOrAssignmentElement(TreeBuilder& context, DestructuringKind, ExportType, UniquedStringImpl** duplicateIdentifier, bool* hasDestructuringPattern, AssignmentContext bindingContext, int depth);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern parseObjectRestAssignmentElement(TreeBuilder& context);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern parseAssignmentElement(TreeBuilder& context, DestructuringKind, ExportType, UniquedStringImpl** duplicateIdentifier, bool* hasDestructuringPattern, AssignmentContext bindingContext, int depth);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern parseObjectRestElement(TreeBuilder&, DestructuringKind, ExportType, UniquedStringImpl** duplicateIdentifier = nullptr, AssignmentContext = AssignmentContext::DeclarationStatement);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern parseDestructuringPattern(TreeBuilder&, DestructuringKind, ExportType, UniquedStringImpl** duplicateIdentifier = nullptr, bool* hasDestructuringPattern = nullptr, AssignmentContext = AssignmentContext::DeclarationStatement, int depth = 0);
    template <class TreeBuilder> NEVER_INLINE TreeDestructuringPattern tryParseDestructuringPatternExpression(TreeBuilder&, AssignmentContext);
    template <class TreeBuilder> NEVER_INLINE TreeExpression parseDefaultValueForDestructuringPattern(TreeBuilder&);
    template <class TreeBuilder> TreeSourceElements parseModuleSourceElements(TreeBuilder&);
    enum class ImportSpecifierType { NamespaceImport, NamedImport, DefaultImport, SourceImport };
    template <class TreeBuilder> typename TreeBuilder::ImportSpecifier parseImportClauseItem(TreeBuilder&, ImportSpecifierType);
    template <class TreeBuilder> typename TreeBuilder::ModuleName parseModuleName(TreeBuilder&);
    template <class TreeBuilder> typename TreeBuilder::ImportAttributesList parseImportAttributes(TreeBuilder&);
    template <class TreeBuilder> TreeStatement parseImportDeclaration(TreeBuilder&);
    template <class TreeBuilder> typename TreeBuilder::ExportSpecifier parseExportSpecifier(TreeBuilder& context, Vector<std::pair<UniquedStringImpl*, UniquedStringImpl*>, 8>& maybeExportedLocalNames, bool& hasKeywordForLocalBindings, bool& hasReferencedModuleExportNames);
    template <class TreeBuilder> TreeStatement parseExportDeclaration(TreeBuilder&);

    template <class TreeBuilder> ALWAYS_INLINE TreeExpression createResolveAndUseVariable(TreeBuilder&, UniquedStringImpl*, bool isEval, const JSTextPosition&, const JSTokenLocation&);

    enum class FunctionDefinitionType { Expression, Declaration, Method };
    template <class TreeBuilder> NEVER_INLINE bool parseFunctionInfo(TreeBuilder&, FunctionNameRequirements, bool nameIsInContainingScope, ConstructorKind, SuperBinding, unsigned functionStart, ParserFunctionInfo<TreeBuilder>&, FunctionDefinitionType, std::optional<int> functionConstructorParametersEndPosition = std::nullopt);
    
    template <class TreeBuilder> ALWAYS_INLINE bool isArrowFunctionParameters(TreeBuilder&);
    
    template <class TreeBuilder, class FunctionInfoType> NEVER_INLINE typename TreeBuilder::FormalParameterList parseFunctionParameters(TreeBuilder&, FunctionInfoType&);
    template <class TreeBuilder> NEVER_INLINE typename TreeBuilder::FormalParameterList createGeneratorParameters(TreeBuilder&, unsigned& parameterCount);

    template <class TreeBuilder> NEVER_INLINE TreeClassExpression parseClass(TreeBuilder&, FunctionNameRequirements, ParserClassInfo<TreeBuilder>&);

    template <class TreeBuilder> NEVER_INLINE typename TreeBuilder::TemplateString parseTemplateString(TreeBuilder& context, bool isTemplateHead, typename LexerType::RawStringsBuildMode, bool& elementIsTail);
    template <class TreeBuilder> NEVER_INLINE typename TreeBuilder::TemplateLiteral parseTemplateLiteral(TreeBuilder&, typename LexerType::RawStringsBuildMode);

    template <class TreeBuilder> NEVER_INLINE const char* metaPropertyName(TreeBuilder&, TreeExpression);

    template <class TreeBuilder> ALWAYS_INLINE bool isSimpleAssignmentTarget(TreeBuilder&, TreeExpression, bool ignoreStrictCheck = false);

    NODELETE ALWAYS_INLINE int isBinaryOperator(JSTokenType);
    NODELETE bool allowAutomaticSemicolon();
    
    bool autoSemiColon()
    {
        if (m_token.m_type == SEMICOLON) {
            next();
            return true;
        }
        return allowAutomaticSemicolon();
    }
    
    bool canRecurse()
    {
        return m_vm.isSafeToRecurse();
    }
    
    JSTextPosition lastTokenEndPosition() const
    {
        return JSTextPosition(m_lastTokenLocation.endOffset);
    }

    bool hasError() const
    {
        return !m_errorMessage.isNull();
    }

    bool isAllowedIdentifierLet(const JSToken& token)
    {
        return isPossiblyEscapedLet(token) && !strictMode();
    }

    ALWAYS_INLINE bool isPossiblyEscapedLet(const JSToken& token)
    {
        if (token.m_type == LET)
            return true;
        if (token.m_type == ESCAPED_KEYWORD && token.m_data.ident == Identifiers::letAtom().impl()) [[unlikely]]
            return true;
        return false;
    }

    bool isDisallowedIdentifierAwait(const JSToken& token)
    {
        return isPossiblyEscapedAwait(token) && !canUseIdentifierAwait();
    }

    bool isAllowedIdentifierAwait(const JSToken& token)
    {
        return isPossiblyEscapedAwait(token) && canUseIdentifierAwait();
    }

    ALWAYS_INLINE bool isPossiblyEscapedAwait(const JSToken& token)
    {
        if (token.m_type == AWAIT)
            return true;
        if (token.m_type == ESCAPED_KEYWORD && token.m_data.ident == Identifiers::awaitAtom().impl()) [[unlikely]]
            return true;
        return false;
    }

    ALWAYS_INLINE bool canUseIdentifierAwait()
    {
        return m_parserState.allowAwait && !currentScope()->isAsyncFunction() && !currentScope()->isStaticBlock() && m_scriptMode != JSParserScriptMode::Module;
    }

    bool isDisallowedIdentifierYield(const JSToken& token)
    {
        return isPossiblyEscapedYield(token) && !canUseIdentifierYield();
    }

    bool isAllowedIdentifierYield(const JSToken& token)
    {
        return isPossiblyEscapedYield(token) && canUseIdentifierYield();
    }

    ALWAYS_INLINE bool isPossiblyEscapedYield(const JSToken& token)
    {
        if (token.m_type == YIELD)
            return true;
        if (token.m_type == ESCAPED_KEYWORD && token.m_data.ident == Identifiers::yieldAtom().impl()) [[unlikely]]
            return true;
        return false;
    }

    ALWAYS_INLINE bool canUseIdentifierYield()
    {
        return !strictMode() && !currentScope()->isGeneratorFunction();
    }

    bool matchAllowedEscapedContextualKeyword()
    {
        ASSERT(m_token.m_type == ESCAPED_KEYWORD);
        return (m_token.m_data.ident == Identifiers::letAtom().impl() && !strictMode())
            || (m_token.m_data.ident == Identifiers::awaitAtom().impl() && canUseIdentifierAwait())
            || (m_token.m_data.ident == Identifiers::yieldAtom().impl() && canUseIdentifierYield());
    }

    const char* disallowedIdentifierLetReason()
    {
        ASSERT(strictMode());
        return "in strict mode";
    }

    const char* disallowedIdentifierAwaitReason()
    {
        if (!m_parserState.allowAwait || currentScope()->isAsyncFunction())
            return "in an async function";
        if (currentScope()->isStaticBlock())
            return "in a static block";
        if (m_scriptMode == JSParserScriptMode::Module)
            return "in a module";
        RELEASE_ASSERT_NOT_REACHED();
        return nullptr;
    }

    const char* disallowedIdentifierYieldReason()
    {
        if (strictMode())
            return "in strict mode";
        if (currentScope()->isGeneratorFunction())
            return "in a generator function";
        RELEASE_ASSERT_NOT_REACHED();
        return nullptr;
    }

    ALWAYS_INLINE bool isArgumentsIdentifier()
    {
        return m_token.m_data.ident == Identifiers::argumentsAtom().impl();
    }

    // If you're using this directly, you probably should be using
    // createSavePoint() instead.
    template <class TreeBuilder>
    ALWAYS_INLINE ParserState internalSaveParserState(TreeBuilder& context)
    {
        auto parserState = m_parserState;
        parserState.unaryTokenStackDepth = context.unaryTokenStackDepth();
        return parserState;
    }

    template <class TreeBuilder>
    ALWAYS_INLINE void restoreParserState(TreeBuilder& context, const ParserState& state)
    {
        m_parserState = state;
        context.setUnaryTokenStackDepth(m_parserState.unaryTokenStackDepth);
    }

    // If you're using this directly, you probably should be using
    // createSavePoint() instead.
    // i.e, if you parse any kind of AssignmentExpression between
    // saving/restoring, you should definitely not be using this directly.
    ALWAYS_INLINE LexerState internalSaveLexerState()
    {
        LexerState result;
        result.startOffset = m_token.m_startPosition.offset;
        result.lastTokenLocation = m_lastTokenLocation;
        // Why is this reading from Lexer fine while we are re-lexing the same token?
        // This is because this flag is updated and indicating whether we have a line
        // terminator before the lexed token, and based on that, we already moved startOffset.
        // So getting this flag and setting it before lexing this token is right.
        result.hasLineTerminatorBeforeToken = m_lexer->hasLineTerminatorBeforeToken();
        result.lastTokenType = m_lastTokenType;
        return result;
    }

    ALWAYS_INLINE void restoreLexerState(const LexerState& lexerState)
    {
        // setOffset clears lexer errors.
        m_lexer->setOffset(lexerState.startOffset);
        m_lexer->setHasLineTerminatorBeforeToken(lexerState.hasLineTerminatorBeforeToken);
        m_lastTokenType = lexerState.lastTokenType;
        m_token.m_type = lexerState.lastTokenType;
        m_token.m_startPosition.offset = lexerState.lastTokenLocation.startOffset;
        m_token.m_endPosition.offset = lexerState.lastTokenLocation.endOffset;
        nextWithoutClearingLineTerminator();
    }

    template <class TreeBuilder>
    ALWAYS_INLINE void internalSaveState(TreeBuilder& context, SavePoint& savePoint)
    {
        savePoint.parserState = internalSaveParserState(context);
        savePoint.lexerState = internalSaveLexerState();
    }
    
    template <class TreeBuilder>
    ALWAYS_INLINE SavePointWithError swapSavePointForError(TreeBuilder& context, SavePoint& oldSavePoint)
    {
        SavePointWithError savePoint;
        internalSaveState(context, savePoint);
        savePoint.lexerError = m_lexer->sawError();
        savePoint.lexerErrorMessage = m_lexer->getErrorMessage();
        savePoint.parserErrorMessage = m_errorMessage;
        // Make sure we set our new savepoints unary stack to what oldSavePoint had as it currently may contain stale info.
        savePoint.parserState.unaryTokenStackDepth = oldSavePoint.parserState.unaryTokenStackDepth;
        restoreSavePoint(context, oldSavePoint);
        return savePoint;
    }
    
    template <class TreeBuilder>
    ALWAYS_INLINE SavePoint createSavePoint(TreeBuilder& context)
    {
        ASSERT(!hasError());
        SavePoint savePoint;
        internalSaveState(context, savePoint);
        return savePoint;
    }

    template <class TreeBuilder>
    ALWAYS_INLINE void internalRestoreState(TreeBuilder& context, const SavePoint& savePoint)
    {
        restoreLexerState(savePoint.lexerState);
        restoreParserState(context, savePoint.parserState);
    }

    template <class TreeBuilder>
    ALWAYS_INLINE void restoreSavePointWithError(TreeBuilder& context, const SavePointWithError& savePoint)
    {
        internalRestoreState(context, savePoint);
        m_lexer->setSawError(savePoint.lexerError);
        m_lexer->setErrorMessage(savePoint.lexerErrorMessage);
        m_errorMessage = savePoint.parserErrorMessage;
    }

    template <class TreeBuilder>
    ALWAYS_INLINE void restoreSavePoint(TreeBuilder& context, const SavePoint& savePoint)
    {
        internalRestoreState(context, savePoint);
        m_errorMessage = String();
    }

    // Fields up to m_seenArgumentsDotLength are grouped so that each group fills one cache line.
    // The grouping follows measured co-access during parsing, not the order the code reads in, so
    // do not rearrange without careful analysis.
    VM& m_vm;
    JSToken m_token;
    JSTokenLocation m_lastTokenLocation;
    Scope* m_currentScope { nullptr };
    // offset 64
    const SourceCode* m_source;
    std::unique_ptr<LexerType> m_lexer;
    String m_errorMessage;
    DebuggerParseData* m_debuggerParseData;
    RefPtr<SourceProviderCache> m_functionCache;
    RefPtr<ModuleScopeData> m_moduleScopeData;
    JSTokenType m_lastTokenType { ERRORTOK };
    int m_statementDepth;
    FunctionMode m_functionMode;
    bool m_immediateParentAllowsFunctionDeclarationInStatement;
    bool m_parsingBuiltin;
    bool m_isEvalContext;
    // offset 128
    ParserState m_parserState;
    bool m_allowsIn;
    ImplementationVisibility m_implementationVisibility;
    SourceParseMode m_parseMode;
    ConstructorKind m_constructorKindForTopLevelFunctionExpressions { ConstructorKind::None };
    bool m_isInsideOrdinaryFunction;
    bool m_seenTaggedTemplateInNonReparsingFunctionMode { false };
    bool m_seenPrivateNameUse { false };
    bool m_seenArgumentsDotLength { false };
    // offset 192; too rarely touched for grouping to pay.
    ParserArena m_parserArena;
    CallOrApplyDepthScope* m_callOrApplyDepthScope { nullptr };
    JSParserScriptMode m_scriptMode;
    SuperBinding m_superBinding;
    bool m_hasStackOverflow;
    ScopeStack m_scopeStack;
    // Scratch buffer for parseConstantArrayPrefix, kept as a member so one allocation serves every array literal
    // in the source. It holds only numbers and null, which are not cells, so the GC does not need to see them.
    Vector<JSValue> m_constantArrayValues;

    static void verifyLayout();
};

#define LAYOUT_DRIFTED_ERROR "Parser hot field layout drifted."

template<>
inline void Parser<Lexer<Latin1Character>>::verifyLayout()
{
#if !ASSERT_ENABLED && !ASAN_ENABLED && CPU(ARM64) && CPU(ADDRESS64)
    static_assert(OBJECT_OFFSETOF(Parser<Lexer<Latin1Character>>, m_source) == JSC_CACHE_LINE_SIZE, LAYOUT_DRIFTED_ERROR);
    static_assert(OBJECT_OFFSETOF(Parser<Lexer<Latin1Character>>, m_parserState) == 2 * JSC_CACHE_LINE_SIZE, LAYOUT_DRIFTED_ERROR);
    static_assert(OBJECT_OFFSETOF(Parser<Lexer<Latin1Character>>, m_parserArena) == 3 * JSC_CACHE_LINE_SIZE, LAYOUT_DRIFTED_ERROR);
#endif
}

template<>
inline void Parser<Lexer<char16_t>>::verifyLayout()
{
#if !ASSERT_ENABLED && !ASAN_ENABLED && CPU(ARM64) && CPU(ADDRESS64)
    static_assert(OBJECT_OFFSETOF(Parser<Lexer<char16_t>>, m_source) == JSC_CACHE_LINE_SIZE, LAYOUT_DRIFTED_ERROR);
    static_assert(OBJECT_OFFSETOF(Parser<Lexer<char16_t>>, m_parserState) == 2 * JSC_CACHE_LINE_SIZE, LAYOUT_DRIFTED_ERROR);
    static_assert(OBJECT_OFFSETOF(Parser<Lexer<char16_t>>, m_parserArena) == 3 * JSC_CACHE_LINE_SIZE, LAYOUT_DRIFTED_ERROR);
#endif
}

#undef LAYOUT_DRIFTED_ERROR

template <typename LexerType>
template <class ParsedNode>
std::unique_ptr<ParsedNode> Parser<LexerType>::parse(ParserError& error, const Identifier& calleeName, ParsingContext parsingContext, std::optional<int> functionConstructorParametersEndPosition, const PrivateNameEnvironment* parentScopePrivateNames, const FixedVector<UnlinkedFunctionExecutable::ClassElementDefinition>* classElementDefinitions)
{
    int errLine;
    String errMsg;
    SourceParseMode parseMode = sourceParseMode();

    if (ParsedNode::scopeIsFunction)
        m_lexer->setIsReparsingFunction();

    errLine = -1;
    errMsg = String();

    JSTokenLocation startLocation(tokenLocation());

    auto parseResult = parseInner(calleeName, parsingContext, functionConstructorParametersEndPosition, classElementDefinitions, parentScopePrivateNames);

    int errorOffset = m_lexer->currentOffset();
    bool lexError = m_lexer->sawError();
    String lexErrorMessage = lexError ? m_lexer->getErrorMessage() : String();
    ASSERT(lexErrorMessage.isNull() != lexError);
    m_lexer->clear();

    if (!parseResult || lexError) {
        errLine = static_cast<int>(m_source->provider()->documentLineColumnForOffset(errorOffset).line);
        errMsg = !lexErrorMessage.isNull() ? lexErrorMessage : parseResult.error();
    }

    std::unique_ptr<ParsedNode> result;
    if (parseResult) {
        if (auto lineStarts = m_lexer->takeLineStarts(); lineStarts && !lexError)
            m_source->provider()->setLineStarts(LineStartTable::encode(*lineStarts));

        JSTokenLocation endLocation;
        endLocation.startOffset = m_lexer->currentOffset();
        result = makeUnique<ParsedNode>(m_parserArena,
                                    startLocation,
                                    endLocation,
                                    parseResult.value().sourceElements,
                                    WTF::move(parseResult.value().varDeclarations),
                                    WTF::move(parseResult.value().functionDeclarations),
                                    WTF::move(parseResult.value().lexicalVariables),
                                    parseResult.value().parameters,
                                    *m_source,
                                    parseResult.value().features,
                                    currentScope()->lexicallyScopedFeatures(),
                                    currentScope()->innerArrowFunctionFeatures(),
                                    WTF::move(m_moduleScopeData));
        result->setStartOffset(m_lexer->currentOffset());
        result->setEndOffset(m_lexer->currentOffset());
        result->setUsedPrivateNameCount(parseResult.value().usedPrivateNameCount);

        if (!isFunctionParseMode(parseMode)) {
            m_source->provider()->setSourceURLDirective(m_lexer->sourceURLDirective());
            m_source->provider()->setSourceMappingURLDirective(m_lexer->sourceMappingURLDirective());
        }
    } else {
        // We can never see a syntax error when reparsing a function, since we should have
        // reported the error when parsing the containing program or eval code. So if we're
        // parsing a function body node, we assume that what actually happened here is that
        // we ran out of stack while parsing. If we see an error while parsing eval or program
        // code we assume that it was a syntax error since running out of stack is much less
        // likely, and we are currently unable to distinguish between the two cases.
        if (isFunctionMetadataNode(static_cast<ParsedNode*>(nullptr)) || m_hasStackOverflow)
            error = ParserError(ParserError::StackOverflow, ParserError::SyntaxErrorNone, m_token);
        else {
            ParserError::SyntaxErrorType errorType = ParserError::SyntaxErrorIrrecoverable;
            if (m_token.m_type == EOFTOK)
                errorType = ParserError::SyntaxErrorRecoverable;
            else if (m_token.m_type & UnterminatedCanBeErrorTokenFlag) {
                // Treat multiline capable unterminated literals as recoverable.
                if (m_token.m_type == UNTERMINATED_MULTILINE_COMMENT_ERRORTOK || m_token.m_type == UNTERMINATED_TEMPLATE_LITERAL_ERRORTOK)
                    errorType = ParserError::SyntaxErrorRecoverable;
                else
                    errorType = ParserError::SyntaxErrorUnterminatedLiteral;
            }
            
            if (isEvalNode<ParsedNode>())
                error = ParserError(ParserError::EvalError, errorType, m_token, errMsg, errLine);
            else
                error = ParserError(ParserError::SyntaxError, errorType, m_token, errMsg, errLine);
        }
    }

    return result;
}

template <class ParsedNode>
NEVER_INLINE std::unique_ptr<ParsedNode> parse(
    VM& vm, const SourceCode& source,
    const Identifier& name, ImplementationVisibility implementationVisibility, JSParserBuiltinMode builtinMode,
    LexicallyScopedFeatures lexicallyScopedFeatures, JSParserScriptMode scriptMode, SourceParseMode parseMode, FunctionMode functionMode, SuperBinding superBinding,
    ParserError& error,
    ConstructorKind constructorKind = ConstructorKind::None,
    DerivedContextType derivedContextType = DerivedContextType::None,
    EvalContextType evalContextType = EvalContextType::None,
    const PrivateNameEnvironment* parentScopePrivateNames = nullptr,
    const FixedVector<UnlinkedFunctionExecutable::ClassElementDefinition>* classElementDefinitions = nullptr,
    bool isInsideOrdinaryFunction = false)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, parse<ParsedNode>);
    ASSERT(!source.provider()->source().isNull());

    MonotonicTime before;
    if (Options::reportParseTimes()) [[unlikely]]
        before = MonotonicTime::now();

    std::unique_ptr<ParsedNode> result;
    if (source.provider()->source().is8Bit()) {
        Parser<Lexer<Latin1Character>> parser(vm, source, implementationVisibility, builtinMode, lexicallyScopedFeatures, scriptMode, parseMode, functionMode, superBinding, constructorKind, derivedContextType, isEvalNode<ParsedNode>(), evalContextType, nullptr, isInsideOrdinaryFunction);
        result = parser.parse<ParsedNode>(error, name, ParsingContext::Normal, std::nullopt, parentScopePrivateNames, classElementDefinitions);
        if (builtinMode == JSParserBuiltinMode::Builtin) {
            if (!result) {
                ASSERT(error.isValid());
                if (error.type() != ParserError::StackOverflow)
                    dataLogLn("Unexpected error compiling builtin: ", error.message(), " on line ", error.line(), " for function ", name.impl(), ".");
            }
        }
    } else {
        Parser<Lexer<char16_t>> parser(vm, source, implementationVisibility, builtinMode, lexicallyScopedFeatures, scriptMode, parseMode, functionMode, superBinding, constructorKind, derivedContextType, isEvalNode<ParsedNode>(), evalContextType, nullptr, isInsideOrdinaryFunction);
        result = parser.parse<ParsedNode>(error, name, ParsingContext::Normal, std::nullopt, parentScopePrivateNames, classElementDefinitions);
    }

    if (Options::countParseTimes()) [[unlikely]]
        globalParseCount++;

    if (Options::reportParseTimes()) [[unlikely]] {
        MonotonicTime after = MonotonicTime::now();
        ParseHash hash(source);
        dataLogLn(result ? "Parsed #" : "Failed to parse #", hash.hashForCall(), "/#", hash.hashForConstruct(), " in ", (after - before).milliseconds(), " ms.");
    }

    return result;
}

template <class ParsedNode>
NEVER_INLINE std::unique_ptr<ParsedNode> parseRootNode(
    VM& vm, const SourceCode& source,
    ImplementationVisibility implementationVisibility, JSParserBuiltinMode builtinMode,
    LexicallyScopedFeatures lexicallyScopedFeatures, JSParserScriptMode scriptMode, SourceParseMode parseMode,
    ParserError& error,
    ConstructorKind constructorKindForTopLevelFunctionExpressions = ConstructorKind::None,
    DebuggerParseData* debuggerParseData = nullptr)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, parseRootNode<ParsedNode>);
    static_assert(std::is_same_v<ParsedNode, ProgramNode> || std::is_same_v<ParsedNode, ModuleProgramNode>);
    ASSERT(!source.provider()->source().isNull());

    MonotonicTime before;
    if (Options::reportParseTimes()) [[unlikely]]
        before = MonotonicTime::now();

    Identifier name;
    bool isEvalNode = false;
    bool isInsideOrdinaryFunction = false;
    std::unique_ptr<ParsedNode> result;
    if (source.provider()->source().is8Bit()) {
        Parser<Lexer<Latin1Character>> parser(vm, source, implementationVisibility, builtinMode, lexicallyScopedFeatures, scriptMode, parseMode, FunctionMode::None, SuperBinding::NotNeeded, ConstructorKind::None, DerivedContextType::None, isEvalNode, EvalContextType::None, debuggerParseData, isInsideOrdinaryFunction);
        parser.overrideConstructorKindForTopLevelFunctionExpressions(constructorKindForTopLevelFunctionExpressions);
        result = parser.parse<ParsedNode>(error, name, ParsingContext::Normal);
    } else {
        ASSERT_WITH_MESSAGE(constructorKindForTopLevelFunctionExpressions == ConstructorKind::None, "BuiltinExecutables' special constructors should always use a 8-bit string");
        Parser<Lexer<char16_t>> parser(vm, source, implementationVisibility, builtinMode, lexicallyScopedFeatures, scriptMode, parseMode, FunctionMode::None, SuperBinding::NotNeeded, ConstructorKind::None, DerivedContextType::None, isEvalNode, EvalContextType::None, debuggerParseData, isInsideOrdinaryFunction);
        result = parser.parse<ParsedNode>(error, name, ParsingContext::Normal);
    }

    if (Options::countParseTimes()) [[unlikely]]
        globalParseCount++;

    if (Options::reportParseTimes()) [[unlikely]] {
        MonotonicTime after = MonotonicTime::now();
        ParseHash hash(source);
        dataLogLn(result ? "Parsed #" : "Failed to parse #", hash.hashForCall(), "/#", hash.hashForConstruct(), " in ", (after - before).milliseconds(), " ms.");
    }

    return result;
}

NEVER_INLINE inline std::unique_ptr<ProgramNode> parseFunctionForFunctionConstructor(VM& vm, const SourceCode& source, LexicallyScopedFeatures lexicallyScopedFeatures, ParserError& error, std::optional<int> functionConstructorParametersEndPosition)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, parseFunctionForFunctionConstructor);
    ASSERT(!source.provider()->source().isNull());

    MonotonicTime before;
    if (Options::reportParseTimes()) [[unlikely]]
        before = MonotonicTime::now();

    Identifier name;
    bool isEvalNode = false;
    std::unique_ptr<ProgramNode> result;
    if (source.provider()->source().is8Bit()) {
        Parser<Lexer<Latin1Character>> parser(vm, source, ImplementationVisibility::Public, JSParserBuiltinMode::NotBuiltin, lexicallyScopedFeatures, JSParserScriptMode::Classic, SourceParseMode::ProgramMode, FunctionMode::None, SuperBinding::NotNeeded, ConstructorKind::None, DerivedContextType::None, isEvalNode, EvalContextType::None, nullptr);
        result = parser.parse<ProgramNode>(error, name, ParsingContext::FunctionConstructor, functionConstructorParametersEndPosition);
    } else {
        Parser<Lexer<char16_t>> parser(vm, source, ImplementationVisibility::Public, JSParserBuiltinMode::NotBuiltin, lexicallyScopedFeatures, JSParserScriptMode::Classic, SourceParseMode::ProgramMode, FunctionMode::None, SuperBinding::NotNeeded, ConstructorKind::None, DerivedContextType::None, isEvalNode, EvalContextType::None, nullptr);
        result = parser.parse<ProgramNode>(error, name, ParsingContext::FunctionConstructor, functionConstructorParametersEndPosition);
    }

    if (Options::countParseTimes()) [[unlikely]]
        globalParseCount++;

    if (Options::reportParseTimes()) [[unlikely]] {
        MonotonicTime after = MonotonicTime::now();
        ParseHash hash(source);
        dataLogLn(result ? "Parsed #" : "Failed to parse #", hash.hashForCall(), "/#", hash.hashForConstruct(), " in ", (after - before).milliseconds(), " ms.");
    }

    return result;
}


} // namespace

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
