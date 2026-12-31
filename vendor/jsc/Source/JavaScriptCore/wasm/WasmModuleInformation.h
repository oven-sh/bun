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

#if ENABLE(WEBASSEMBLY)

#include "MemoryMode.h"
#include "WasmBranchHints.h"
#include "WasmFormat.h"
#include "WasmModuleDebugInfo.h"

#include <wtf/FixedBitVector.h>
#include <wtf/HashMap.h>

namespace JSC {

class WebAssemblyCompileOptions;

namespace Wasm {

struct ModuleDebugInfo;
struct FunctionDebugInfo;
struct ModuleInImage;

struct ModuleInformation final : public ThreadSafeRefCounted<ModuleInformation> {

    using BranchHints = HashMap<uint32_t, BranchHintMap>;

    ModuleInformation();
    ModuleInformation(const ModuleInformation&) = delete;
    ModuleInformation(ModuleInformation&&) = delete;

    static Ref<ModuleInformation> create()
    {
        return adoptRef(*new ModuleInformation);
    }

    JS_EXPORT_PRIVATE ~ModuleInformation();
    
    size_t functionIndexSpaceSize() const { return importFunctionTypeSignatureIndices.size() + internalFunctionTypeSignatureIndices.size(); }
    bool isImportedFunctionFromFunctionIndexSpace(FunctionSpaceIndex functionIndex) const
    {
        ASSERT(functionIndex < functionIndexSpaceSize());
        return functionIndex < importFunctionTypeSignatureIndices.size();
    }
    TypeSignatureIndex typeSignatureIndexFromFunctionIndexSpace(FunctionSpaceIndex functionIndex) const
    {
        return isImportedFunctionFromFunctionIndexSpace(functionIndex)
            ? importFunctionTypeSignatureIndices[functionIndex]
            : internalFunctionTypeSignatureIndices[functionIndex - importFunctionTypeSignatureIndices.size()];
    }
    const RTT& rtt(FunctionSpaceIndex functionIndex) const LIFETIME_BOUND
    {
        return rtt(typeSignatureIndexFromFunctionIndexSpace(functionIndex));
    }

    size_t exceptionIndexSpaceSize() const { return importExceptionTypeSignatureIndices.size() + internalExceptionTypeSignatureIndices.size(); }
    bool isImportedExceptionFromExceptionIndexSpace(size_t exceptionIndex) const
    {
        ASSERT(exceptionIndex < exceptionIndexSpaceSize());
        return exceptionIndex < importExceptionTypeSignatureIndices.size();
    }
    TypeSignatureIndex typeSignatureIndexFromExceptionIndexSpace(size_t exceptionIndex) const
    {
        return isImportedExceptionFromExceptionIndexSpace(exceptionIndex)
            ? importExceptionTypeSignatureIndices[exceptionIndex]
            : internalExceptionTypeSignatureIndices[exceptionIndex - importExceptionTypeSignatureIndices.size()];
    }
    const RTT& rttFromExceptionIndexSpace(size_t exceptionIndex) const LIFETIME_BOUND
    {
        return rtt(typeSignatureIndexFromExceptionIndexSpace(exceptionIndex));
    }

    uint32_t importFunctionCount() const { return importFunctionTypeSignatureIndices.size(); }
    uint32_t internalFunctionCount() const { return internalFunctionTypeSignatureIndices.size(); }
    uint32_t importExceptionCount() const { return importExceptionTypeSignatureIndices.size(); }
    uint32_t internalExceptionCount() const { return internalExceptionTypeSignatureIndices.size(); }

    uint32_t typeCount() const { return m_rtts.size(); }
    const RTT& rtt(TypeSignatureIndex index) const LIFETIME_BOUND { ASSERT(index.rawIndex() < m_rtts.size()); return m_rtts[index.rawIndex()]; }

    // Convert a parsed heap type (int32_t from the binary) to a TypeSignatureIndex.
    // Only valid when isTypeIndexHeapType(heapType) is true.
    static TypeSignatureIndex typeSignatureIndexFromHeapType(int32_t heapType) { ASSERT(isTypeIndexHeapType(heapType)); return TypeSignatureIndex(heapType); }

    FunctionCodeIndex toCodeIndex(FunctionSpaceIndex index) const { ASSERT(importFunctionCount() <= index && index < functionIndexSpaceSize()); return FunctionCodeIndex(index - importFunctionCount()); }
    FunctionSpaceIndex toSpaceIndex(FunctionCodeIndex index) const { ASSERT(index < internalFunctionCount()); return FunctionSpaceIndex(index + importFunctionCount()); }

#if ENABLE(WEBASSEMBLY_DEBUGGER)
    FunctionDebugInfo& ensureFunctionDebugInfo(FunctionCodeIndex) const;
    bool isInstructionStart(uint32_t moduleOffset) const;
    JS_EXPORT_PRIVATE String declaredName() const;
#endif


    uint32_t memoryCount() const { return memories.size(); }
    uint32_t tableCount() const { return tables.size(); }
    uint32_t elementCount() const { return elements.size(); }
    uint32_t globalCount() const { return globals.size(); }
    uint32_t dataSegmentsCount() const { return numberOfDataSegments.value_or(0); }

    const MemoryInformation& memory(unsigned index) const { return memories[index]; }
    const TableInformation& table(unsigned index) const { return tables[index]; }
    const GlobalInformation& global(unsigned index) const { return globals[index]; }

    // Signaling relies on 32-bit addresses + PROT_NONE redzone. Memory64 and non-zero
    // multi-memories must always use explicit bounds checks.
    MemoryMode memoryModeForAccess(unsigned memoryIndex, MemoryMode memory0Mode) const
    {
        if (memoryIndex || memory(memoryIndex).isMemory64())
            return MemoryMode::BoundsChecking;
        return memory0Mode;
    }

    bool isDeclaredFunction(FunctionSpaceIndex index) const { return m_declaredFunctions.contains(index); }
    void addDeclaredFunction(FunctionSpaceIndex index) { m_declaredFunctions.set(index); }

    bool isDeclaredException(uint32_t index) const { return m_declaredExceptions.contains(index); }
    void addDeclaredException(uint32_t index) { m_declaredExceptions.set(index); }

    size_t functionWasmSizeImportSpace(FunctionSpaceIndex index) const { return functionWasmSize(toCodeIndex(index)); }

    uint8_t functionFlags(FunctionCodeIndex index) const
    {
        return functions[index].flags.load();
    }

    size_t functionWasmSize(FunctionCodeIndex index) const
    {
        ASSERT(index < internalFunctionCount());
        return functions[index].end - functions[index].start;
    }

    bool usesSIMDImportSpace(FunctionSpaceIndex index) const { return usesSIMD(toCodeIndex(index)); }
    bool usesSIMD(FunctionCodeIndex index) const
    {
        ASSERT(index < internalFunctionCount());
        ASSERT(functionFlags(index) & FunctionData::finishedValidatingBit);

        // See also: B3Procedure::usesSIMD().
        if (!Options::useWasmSIMD())
            return false;
        if (Options::forceAllFunctionsToUseSIMD())
            return true;
        ASSERT(Options::useWasmIPInt());

        return functionFlags(index) & FunctionData::usesSIMDBit;
    }

    void markFunctionSeen(FunctionCodeIndex index, bool usesSIMD) const
    {
        ASSERT(index < internalFunctionCount());
        uint8_t bits = FunctionData::finishedValidatingBit | (usesSIMD ? FunctionData::usesSIMDBit : 0);
        functions[index].flags.setBits(bits);
    }

    bool hasGCObjectTypes() const { return m_hasGCObjectTypes; }

    bool hasMemoryImport() const
    {
        for (auto& m : memories) {
            if (m.isImport())
                return true;
        }
        return false;
    }

    BranchHint getBranchHint(uint32_t functionOffset, uint32_t branchOffset) const
    {
        auto it = branchHints.find(functionOffset);
        return it == branchHints.end()
            ? BranchHint::Invalid
            : it->value.getBranchHint(branchOffset);
    }

    void setTotalFunctionSize(size_t totalFunctionSize)
    {
        m_totalFunctionSize = totalFunctionSize;
    }
    size_t totalFunctionSize() const { return m_totalFunctionSize; }

    void applyCompileOptions(const WebAssemblyCompileOptions&);
    bool importedStringConstantsEquals(const String& moduleName) const { return m_importedStringConstants && m_importedStringConstants.value() == moduleName; }
    bool builtinSetsInclude(const String& moduleName) const { return m_qualifiedBuiltinSetNames.contains(moduleName); }

    // nameSection is read from compiler threads (lock-free via atomic pointer)
    // and written from the main thread when the custom "name" section is parsed.
    NameSection& nameSection() const { return *m_nameSectionPtr.load(std::memory_order_acquire); }
    void setNameSection(Ref<NameSection>&&);

    // FIXME: These should probably be FixedVectors.
    Vector<Import> imports;
    FixedBitVector importShouldBeHidden; // filter imports[i] from the result of Module.imports(moduleObject)
    Vector<TypeSignatureIndex> importFunctionTypeSignatureIndices;
    Vector<TypeSignatureIndex> internalFunctionTypeSignatureIndices;
    Vector<TypeSignatureIndex> importExceptionTypeSignatureIndices;
    Vector<TypeSignatureIndex> internalExceptionTypeSignatureIndices;

    Vector<MemoryInformation> memories;
    bool m_hasGCObjectTypes { false };
    static constexpr uint8_t legacyExceptionsBit = 1 << 0;
    static constexpr uint8_t modernExceptionsBit = 1 << 1;

    void recordExceptionProposals(bool usesLegacy, bool usesModern) const
    {
        uint8_t bits = (usesLegacy ? legacyExceptionsBit : 0) | (usesModern ? modernExceptionsBit : 0);
        if (bits)
            m_exceptionProposals.exchangeOr<MemoryOrder::Relaxed>(bits);
    }

    bool hasMixedExceptionProposals() const
    {
        constexpr uint8_t bothBits = legacyExceptionsBit | modernExceptionsBit;
        return (m_exceptionProposals.loadRelaxed() & bothBits) == bothBits;
    }

    // With lazy parsing we let the first type of exception handling win. Any functions using the other
    // proposal will fail to validate.
    bool claimExceptionProposal(bool usesLegacy, bool usesModern) const
    {
        if (usesLegacy == usesModern)
            return !usesLegacy;
        uint8_t desired = usesLegacy ? legacyExceptionsBit : modernExceptionsBit;
        uint8_t current = m_exceptionProposals.loadRelaxed();
        if (current == desired)
            return true;
        if (current)
            return false;
        uint8_t previous = m_exceptionProposals.compareExchangeStrong<MemoryOrder::Relaxed>(0, desired);
        return !previous || previous == desired;
    }

    bool allowsSpeculativeExceptionProposal(bool usesLegacy, bool usesModern) const
    {
        if (usesLegacy == usesModern)
            return !usesLegacy;
        uint8_t desired = usesLegacy ? legacyExceptionsBit : modernExceptionsBit;
        return m_exceptionProposals.loadRelaxed() == desired;
    }

    mutable Atomic<uint8_t> m_exceptionProposals { 0 };
    mutable Atomic<bool> m_usesTailCalls { false };

    std::span<const uint8_t> retainedBinary() const LIFETIME_BOUND { return m_retainedBinary.span(); }
    bool hasRetainedBinary() const { return !m_retainedBinary.isEmpty(); }
    bool isRetainedBinary(std::span<const uint8_t> bytes) const
    {
        return hasRetainedBinary() && m_retainedBinary.span().data() == bytes.data() && m_retainedBinary.size() == bytes.size();
    }
    void setRetainedBinary(Vector<uint8_t>&& binary)
    {
        ASSERT(m_retainedBinary.isEmpty());
        m_retainedBinary = WTF::move(binary);
    }

    Vector<FunctionData> functions;
    const ModuleInImage* moduleWithSkippedFunctions { nullptr };
    Lock interpreterMetadataLock;

    Vector<Export> exports;
    std::optional<uint32_t> startFunctionIndexSpace;
    Segments data;
    Vector<Element> elements;
    Vector<TableInformation> tables;
    Vector<GlobalInformation> globals;
    unsigned firstInternalGlobal { 0 };
    uint32_t codeSectionSize { 0 };
    Vector<CustomSection> customSections;
    BranchHints branchHints;
    std::optional<uint32_t> numberOfDataSegments;
    struct ConstantExpression {
        BorrowedOrOwnedBytes bytes;
        size_t sourceOffset { 0 };
        uint32_t maxStackHeight { 0 };
    };
    Vector<ConstantExpression> constantExpressions;
    String sourceURL;
    std::array<uint8_t, 20> sourceDigest { };
    size_t sourceSize { 0 };
    bool hasSourceDigest { false };
    uint64_t requestIdentifier { 0 };
    String sourceMappingURL;
#if ENABLE(WEBASSEMBLY_DEBUGGER)
    std::unique_ptr<Wasm::ModuleDebugInfo> debugInfo;
#endif

    Vector<uint8_t> m_retainedBinary;

    BitVector m_declaredFunctions;
    BitVector m_declaredExceptions;
    size_t m_totalFunctionSize { 0 };
    uint32_t m_numSmallFunctions { 0 };

private:
    void populateImportShouldBeHidden();

    friend class SectionParser;

    Vector<Ref<const RTT>> m_rtts;

    std::optional<String> m_importedStringConstants;
    Vector<String> m_qualifiedBuiltinSetNames;
    Ref<NameSection> m_nameSection;
    RefPtr<NameSection> m_retiredNameSection;
    std::atomic<NameSection*> m_nameSectionPtr { nullptr };
    bool m_hasCustomNameSection { false };
};

    
} } // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY)
