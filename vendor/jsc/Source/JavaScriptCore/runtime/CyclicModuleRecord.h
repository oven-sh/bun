/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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

#include <JavaScriptCore/AbstractModuleRecord.h>

namespace JSC {

class ErrorInstance;

class CyclicModuleRecord : public AbstractModuleRecord {
    friend class LLIntOffsetsExtractor;
public:
    using Base = AbstractModuleRecord;

    enum class Status : uint8_t {
        New,
        Unlinked,
        Linking,
        Linked,
        Evaluating,
        EvaluatingAsync,
        Evaluated,
    };

    DECLARE_EXPORT_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename CellType, SubspaceAccess>
    static void subspaceFor(VM&)
    {
        RELEASE_ASSERT_NOT_REACHED();
    }

    void initializeEnvironment(JSGlobalObject*, RefPtr<ScriptFetcher>);
    void link(JSGlobalObject*, RefPtr<ScriptFetcher>);
#if USE(BUN_JSC_ADDITIONS)
    void readLazyExportsOfImports(JSGlobalObject*, std::span<const LinkPreparation::Request>, bool mayImportThroughOthers);
    bool didReadLazyExportsOfImports() const { return m_didReadLazyExportsOfImports; }
    void setDidReadLazyExportsOfImports() { m_didReadLazyExportsOfImports = true; }
#if ASSERT_ENABLED
    bool hasLazyExportsOfImports(JSGlobalObject*);
#endif
    // Linked while the getter of an export that it imports was running, so without the value of that.
    bool wasLinkedWithoutLazyExport() const { return m_wasLinkedWithoutLazyExport; }
    void setWasLinkedWithoutLazyExport(bool wasLinkedWithoutLazyExport) { m_wasLinkedWithoutLazyExport = wasLinkedWithoutLazyExport; }
    // It is evaluating because of a require() that was refused, and nobody else has asked for it.
    bool wasRequireRefused() const { return m_wasRequireRefused; }
    void setWasRequireRefused(bool wasRequireRefused) { m_wasRequireRefused = wasRequireRefused; }
    // An import() has asked for it, or for a module of the cycle that it is the root of.
    bool wasEvaluatedByImport() const { return m_wasEvaluatedByImport; }
    void setWasEvaluatedByImport() { m_wasEvaluatedByImport = true; }
    unsigned numberOfEvaluateCalls() const { return m_numberOfEvaluateCalls; }
    JSPromise* evaluate(JSGlobalObject*, int64_t referrerAsyncOrder = -1, JSPromise* dynamicImportPromise = nullptr);
#else
    JSPromise* evaluate(JSGlobalObject*);
#endif
    void execute(JSGlobalObject*, JSPromise* = nullptr);
    void executeAsync(JSGlobalObject*);
    void asyncExecutionFulfilled(JSGlobalObject*);
    void asyncExecutionRejected(JSGlobalObject*, JSValue);

    Status status() const { return m_status; }
    JSValue evaluationError() const { return m_evaluationError.get(); }
    unsigned dfsAncestorIndex() const { return m_dfsAncestorIndex; }

    // https://tc39.es/proposal-defer-import-eval/#sec-IsModuleSCCEvaluated
    // A module in an import cycle reaches EVALUATED once its own body has run, so only its cycle
    // root reaching EVALUATED tells you the whole cycle is done.
    bool isSCCEvaluated() const
    {
        // 1. If module.[[CycleRoot]] is not EMPTY, then
        //   1.a. If module.[[CycleRoot]].[[Status]] is EVALUATED, return true.
        //   1.b. Return false.
        if (CyclicModuleRecord* root = cycleRoot())
            return root->status() == Status::Evaluated;
        // 2. If module.[[Status]] is EVALUATED, return true.
        // 3. Return false.
        return status() == Status::Evaluated;
    }

    void setStatus(Status newStatus) { m_status = newStatus; }
    // For a module that is taken off the stack of InnerModuleLinking.
    void finishLinking(VM&, Status);
    void setEvaluationError(VM&, JSValue);
    void setDFSAncestorIndex(unsigned newIndex) { m_dfsAncestorIndex = newIndex; }

protected:
    CyclicModuleRecord(VM&, Structure*, JSModuleLoader*, const Identifier&, SourceProviderSourceType);
    void finishCreation(JSGlobalObject*, VM&);

    WriteBarrier<Unknown> m_evaluationError;
    unsigned m_dfsAncestorIndex { 0 };
    Status m_status { Status::New };
    bool m_initialized { false };
    bool m_wasLinkedWithoutLazyExport { false };
    bool m_didReadLazyExportsOfImports { false };
    bool m_wasRequireRefused { false };
    bool m_wasEvaluatedByImport { false };
    unsigned m_numberOfEvaluateCalls { 0 };
};

} // namespace JSC
