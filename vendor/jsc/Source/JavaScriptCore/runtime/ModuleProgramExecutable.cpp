/*
 * Copyright (C) 2009-2021 Apple Inc. All rights reserved.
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
#include "ModuleProgramExecutable.h"

#include "AOTRemovableFeature.h"
#include "CodeCache.h"
#include "Debugger.h"
#include "Error.h"
#include "FunctionExecutable.h"
#include "JSModuleRecord.h"
#include "UnlinkedFunctionExecutable.h"
#include "UnlinkedModuleProgramCodeBlock.h"
#include "WeakInlines.h"

namespace JSC {

const ClassInfo ModuleProgramExecutable::s_info = { "ModuleProgramExecutable"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(ModuleProgramExecutable) };

ModuleProgramExecutable::ModuleProgramExecutable(JSGlobalObject* globalObject, const SourceCode& source, JSModuleRecord* linker, const Vector<SymbolTable*>& moduleScopeSymbolTables, const String& liveImports)
    : Base(globalObject->vm().moduleProgramExecutableStructure.get(), globalObject->vm(), source, StrictModeLexicallyScopedFeature, DerivedContextType::None, false, false, EvalContextType::None, NoIntrinsic)
    , m_linker(linker)
    , m_moduleScopeSymbolTables(moduleScopeSymbolTables.size())
    , m_liveImports(liveImports)
{
    for (unsigned i = 0; i < moduleScopeSymbolTables.size(); ++i)
        m_moduleScopeSymbolTables[i].setWithoutWriteBarrier(moduleScopeSymbolTables[i]);
#if USE(BUN_JSC_ADDITIONS)
    if (linker && linker->isPrelinked()) {
        m_linkerPrelinkedGraph = linker->prelinkedGraph();
        m_linkerPrelinkedIndex = linker->prelinkedIndex();
    }
#endif
    SourceProviderSourceType sourceType = source.provider()->sourceType();
    ASSERT(sourceType == SourceProviderSourceType::Module
    #if USE(BUN_JSC_ADDITIONS)
    || sourceType == SourceProviderSourceType::BunTranspiledModule
    #endif
    );
    VM& vm = globalObject->vm();
    if (vm.typeProfiler() || vm.controlFlowProfiler())
        vm.functionHasExecutedCache()->insertUnexecutedRange(sourceID(), typeProfilingStartOffset(), typeProfilingEndOffset(), SourceParseMode::ModuleEvaluateMode);
}


NEVER_INLINE UnlinkedModuleProgramCodeBlock* ModuleProgramExecutable::getUnlinkedCodeBlock(JSGlobalObject* globalObject)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &ModuleProgramExecutable::getUnlinkedCodeBlock);
    VM& vm = globalObject->vm();
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    UnlinkedModuleProgramCodeBlock* unlinkedModuleProgramCode = unlinkedCodeBlock();
    if (unlinkedModuleProgramCode) {
        if (globalObject->hasDebugger())
            globalObject->debugger()->sourceParsed(globalObject, source().provider(), -1, nullString());
        RELEASE_AND_RETURN(throwScope, unlinkedModuleProgramCode);
    }

    ParserError error;
    // Once there is a symbol table for the module environment, code fetched again has to lay the environment out as the
    // code the table came from did: same source, same mode (BytecodeGenerator captures every variable for the debugger).
    // The same goes for the registers of a module that is suspended at a top-level await, which are in a generator frame.
    OptionSet<CodeGenerationMode> codeGenerationMode = m_moduleEnvironmentSymbolTable ? m_codeGenerationMode : globalObject->defaultCodeGenerationMode();
    unlinkedModuleProgramCode = vm.codeCache()->getUnlinkedModuleProgramCodeBlock(vm, this, source(), codeGenerationMode, error);

    if (globalObject->hasDebugger())
        globalObject->debugger()->sourceParsed(globalObject, source().provider(), error.line(), error.message());

    if (error.isValid()) {
        throwVMError(globalObject, throwScope, error.toErrorObject(globalObject, source()));
        return nullptr;
    }

    VirtualRegister symbolTableReg = VirtualRegister(unlinkedModuleProgramCode->moduleEnvironmentSymbolTableConstantRegisterOffset());
    SymbolTable* symbolTable = uncheckedDowncast<SymbolTable>(unlinkedModuleProgramCode->getConstant(symbolTableReg));
    SymbolTable* clone = m_moduleEnvironmentSymbolTable.get();

    // After releaseUnlinkedCodeIfRecoverable() this has to be the very same code again, decoded from the same payload:
    // the module's environment and the symbol table kept for it were made for that code's layout.
    if (clone) {
        bool hasSameScope = clone->clonedFrom() == symbolTable || clone->isCloneOfScopePartOf(*symbolTable);
        if (!hasFinishedEvaluation() || !unlinkedModuleProgramCode->cachedPayloadIndex() || !hasSameScope) [[unlikely]] {
            throwVMError(globalObject, throwScope, createError(globalObject, "The module's code is no longer available from its bytecode cache"_s));
            return nullptr;
        }
    }

    m_unlinkedCodeBlock.set(vm, this, unlinkedModuleProgramCode);
    // The symbol table and the function declarations' executables are made once and stay for as long as the executable
    // does, whatever happens to its code (ScriptExecutable::clearCode, releaseUnlinkedCodeIfRecoverable). The
    // declarations' code is shared by every record of the executable and the optimizing tiers treat the scope of a symbol
    // table that has only seen one environment as a constant (SymbolTable::singleton()), so every environment this code
    // can run in has to come from the one table: the second one made from it invalidates that inference. A record that
    // leaves its declarations uninstantiated reads m_functionDeclarations long after it made its environment.
    if (clone) {
        // It is the clone of the constant of the code that was fetched again from now on (as for the other scopes of a
        // body that can be suspended, CodeBlock::setConstantRegisters).
        if (clone->clonedFrom() != symbolTable)
            clone->adoptOriginal(vm, *symbolTable);
    } else {
        m_moduleEnvironmentSymbolTable.set(vm, this, symbolTable->cloneScopePart(vm, SymbolTable::PropagateCloneInvalidationToOriginal::Yes));
        m_codeGenerationMode = codeGenerationMode;
        Locker locker { cellLock() };
        m_functionDeclarations = FixedVector<WriteBarrier<FunctionExecutable>>(unlinkedModuleProgramCode->numberOfFunctionDecls());
    }
    ASSERT(m_functionDeclarations.size() == unlinkedModuleProgramCode->numberOfFunctionDecls());
    RELEASE_AND_RETURN(throwScope, unlinkedModuleProgramCode);
}

JSModuleRecord* ModuleProgramExecutable::linker() const
{
    return m_linker.get();
}

void ModuleProgramExecutable::setLinkerImportedBindings(std::optional<ImportedBindings>&& bindings)
{
    m_linkerImportedBindings = WTF::move(bindings);
    m_linker.clear();
}

bool ModuleProgramExecutable::hasModuleScopeSymbolTables(const Vector<SymbolTable*>& symbolTables) const
{
    if (m_moduleScopeSymbolTables.size() != symbolTables.size())
        return false;
    for (unsigned i = 0; i < symbolTables.size(); ++i) {
        if (m_moduleScopeSymbolTables[i].get() != symbolTables[i])
            return false;
    }
    return true;
}

bool ModuleProgramExecutable::ImportedBinding::operator==(const ImportedBinding& other) const
{
    if (localName != other.localName || exporterLocalName != other.exporterLocalName || offset != other.offset || importSlot != other.importSlot || exporterHasLiveExports != other.exporterHasLiveExports || !exporterSource != !other.exporterSource)
        return false;
    if (!exporterSource || exporterSource == other.exporterSource)
        return true;
    return exporterSource->hash() == other.exporterSource->hash() && exporterSource->source() == other.exporterSource->source();
}

FunctionExecutable* ModuleProgramExecutable::functionDeclaration(VM& vm, JSGlobalObject* globalObject, unsigned index)
{
    if (FunctionExecutable* executable = m_functionDeclarations[index].get())
        return executable;
    return linkFunctionDeclaration(vm, globalObject, index, unlinkedCodeBlock()->functionDecl(index));
}

FunctionExecutable* ModuleProgramExecutable::linkFunctionDeclaration(VM& vm, JSGlobalObject* globalObject, unsigned index, UnlinkedFunctionExecutable* unlinkedExecutable)
{
    ASSERT(!linkedFunctionDeclaration(index));
    FunctionExecutable* executable = unlinkedExecutable->link(vm, this, source(), globalObject);
    if (index < m_functionDeclarations.size()) {
        Locker locker { cellLock() };
        m_functionDeclarations[index].set(vm, this, executable);
    }
    return executable;
}

ModuleProgramExecutable* ModuleProgramExecutable::tryCreate(JSGlobalObject* globalObject, const SourceCode& source, JSModuleRecord* linker, const Vector<SymbolTable*>& moduleScopeSymbolTables, const String& liveImports)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    ModuleProgramExecutable* executable = new (NotNull, allocateCell<ModuleProgramExecutable>(vm)) ModuleProgramExecutable(globalObject, source, linker, moduleScopeSymbolTables, liveImports);
    executable->finishCreation(vm);
    executable->getUnlinkedCodeBlock(globalObject); // This generates and binds unlinked code block. Null: it has thrown.
    RETURN_IF_EXCEPTION(scope, nullptr);
    return executable;
}

FunctionExecutable* ModuleProgramExecutable::functionExpression(VM& vm, JSGlobalObject* globalObject, unsigned index, unsigned numberOfFunctionExpressions, UnlinkedFunctionExecutable* unlinkedExecutable)
{
    if (m_functionExpressions.size() != numberOfFunctionExpressions) {
        RELEASE_ASSERT(m_functionExpressions.isEmpty());
        FixedVector<WriteBarrier<FunctionExecutable>> functionExpressions(numberOfFunctionExpressions);
        Locker locker { cellLock() };
        m_functionExpressions = WTF::move(functionExpressions);
    }
    if (FunctionExecutable* executable = m_functionExpressions[index].get())
        return executable;
    FunctionExecutable* executable = unlinkedExecutable->link(vm, this, source(), globalObject);
    m_functionExpressions[index].set(vm, this, executable);
    return executable;
}

void ModuleProgramExecutable::didFinishEvaluation(VM& vm)
{
    ASSERT(m_recordsYetToFinishEvaluation);
    m_hasBeenEvaluated = true;
    if (m_recordsYetToFinishEvaluation && --m_recordsYetToFinishEvaluation)
        return; // Another record has yet to run the code, or is suspended in it.
    // Code that a second record has taken is going to be run again by the records of loaders still to come: they link
    // nothing of their own while it is there, and the function expressions and classes of the top-level code keep their
    // executables (and so their CodeBlocks and JIT code) only as long as the linked code they belong to does.
    if (m_isShared)
        return;
    if (!Options::useRunOnceCodeRelease() || !canReleaseLinkedCodeNow(vm))
        return;
    clearCode(Heap::ScriptExecutableSpaceAndSets::clearableCodeSetFor(*subspace()), ClearCode::KeepWhatNeedsParsing);
}

void ModuleProgramExecutable::releaseUnlinkedCodeIfRecoverable(VM& vm)
{
    // The environment's symbol table stays: environments already made from it and any code linked later must agree on
    // the one table.
    UnlinkedModuleProgramCodeBlock* unlinkedCode = unlinkedCodeBlock();
    if (!hasFinishedEvaluation() || !unlinkedCode || !unlinkedCode->cachedPayloadIndex())
        return;
    vm.codeCache()->forgetUnlinkedModuleProgramCodeBlock(this, source(), unlinkedCode);
    m_hasReleasedUnlinkedCode = true;
    m_unlinkedCodeBlock.clear();
}

void ModuleProgramExecutable::destroy(JSCell* cell)
{
    static_cast<ModuleProgramExecutable*>(cell)->ModuleProgramExecutable::~ModuleProgramExecutable();
}

auto ModuleProgramExecutable::ensureTemplateObjectMap(VM&) -> TemplateObjectMap&
{
    return ensureTemplateObjectMapImpl(m_templateObjectMap);
}

template<typename Visitor>
void ModuleProgramExecutable::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    ModuleProgramExecutable* thisObject = uncheckedDowncast<ModuleProgramExecutable>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_moduleEnvironmentSymbolTable);
    visitor.append(thisObject->m_moduleScopeSymbolTables.begin(), thisObject->m_moduleScopeSymbolTables.end());
    {
        Locker locker { thisObject->cellLock() };
        for (auto& functionDeclaration : thisObject->m_functionDeclarations)
            visitor.append(functionDeclaration);
        for (auto& functionExpression : thisObject->m_functionExpressions)
            visitor.append(functionExpression);
    }
    if (TemplateObjectMap* map = thisObject->m_templateObjectMap.get()) {
        Locker locker { thisObject->cellLock() };
        for (auto& entry : *map)
            visitor.append(entry.value);
    }
}

DEFINE_VISIT_CHILDREN(ModuleProgramExecutable);

} // namespace JSC
