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

#if ENABLE(WEBASSEMBLY)

#include "WasmCallee.h"
#include "WasmEntryPlan.h"
#include "WasmIPIntGenerator.h"

namespace JSC::Wasm {

class IPIntCallee;
struct ModuleInImage;

class IPIntPlan final : public EntryPlan {
    using Base = EntryPlan;

public:
    // No: the function bodies are kept and validated even if an image of this process holds the module's code.
    enum class UsesCodeInImage : bool { No, Yes };
    JS_EXPORT_PRIVATE IPIntPlan(VM&, Vector<uint8_t>&&, CompilerMode, ValidationMode, CompletionTask&&, UsesCodeInImage = UsesCodeInImage::Yes);
    // The bytes are read only until the constructor returns.
    IPIntPlan(VM&, std::span<const uint8_t>, CompilerMode, ValidationMode, CompletionTask&&);
    IPIntPlan(VM&, Ref<ModuleInformation>, Ref<IPIntCallees>, CompletionTask&&);
    IPIntPlan(VM&, Ref<ModuleInformation>, CompilerMode, ValidationMode, CompletionTask&&);

    Ref<IPIntCallees> takeCallees()
    {
        RELEASE_ASSERT(!failed() && !hasWork());
        return m_ipintCallees.releaseNonNull();
    }

    bool hasWork() const final
    {
        // We'll use "Compiled" here to signify that IPInt has finished parsing and
        // validating, and is ready to execute
        return m_state < State::Compiled;
    }

    void work() final;
    bool hasCodeInImage() const { return m_moduleInImage; }
    // Whether more than one thread can have a part of what is left to do. False with the code in an image, where nothing is
    // left to compile, and where one call of work() takes every function: EntryPlan::compileFunctions() hands out at least
    // wasmSmallPartialCompileLimit bytes.
    bool hasWorkForSeveralThreads() const { return hasWork() && !prefersSynchronousExecution() && !hasCodeInImage() && m_moduleInformation->totalFunctionSize() >= Options::wasmSmallPartialCompileLimit(); }

    bool didReceiveFunctionData(FunctionCodeIndex, const FunctionData&) final;

    void compileFunction(FunctionCodeIndex functionIndex) final;

    void completeInStreaming();
    void didCompileFunctionInStreaming();
    void didFailInStreaming(String&&);

    bool prefersSynchronousExecution() const final { return m_lazyParsing; }

private:
    void parseSource(VM&, std::span<const uint8_t>, UsesCodeInImage = UsesCodeInImage::Yes);
    void prepareImpl() final;
    void didCompleteCompilation() WTF_REQUIRES_LOCK(m_lock) final;

    RefPtr<IPIntCallees> m_ipintCallees;
    CodePtr<WasmEntryPtrTag> m_entrypoint;
    const ModuleInImage* m_moduleInImage { nullptr };
    bool m_calleesAlreadyRegistered { false };
    const bool m_lazyParsing { false };
};

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY)
