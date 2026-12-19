/*
 * Copyright (C) 2019-2023 Apple Inc. All rights reserved.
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
#include "WasmBBQJIT64.h"

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#include "WasmBBQJIT.h"

#if ENABLE(WEBASSEMBLY_BBQJIT)

#include "AOTRelocation.h"
#include "B3Common.h"
#include "B3Operations.h"
#include "B3ValueRep.h"
#include "BinarySwitch.h"
#include "BytecodeStructs.h"
#include "CCallHelpers.h"
#include "CPU.h"
#include "CompilerTimingScope.h"
#include "GPRInfo.h"
#include "JSCast.h"
#include "JSWebAssemblyArrayInlines.h"
#include "JSWebAssemblyException.h"
#include "JSWebAssemblyStruct.h"
#include "MacroAssembler.h"
#include "RegisterSet.h"
#include "SIMDShuffle.h"
#include "WasmBBQDisassembler.h"
#include "WasmBinding.h"
#include "WasmCallee.h"
#include "WasmCallingConvention.h"
#include "WasmCompilationMode.h"
#include "WasmFaultSignalHandler.h"
#include "WasmFormat.h"
#include "WasmFunctionParser.h"
#include "WasmIRGeneratorHelpers.h"
#include "WasmMemoryInformation.h"
#include "WasmModule.h"
#include "WasmModuleInformation.h"
#include "WasmOMGIRGenerator.h"
#include "WasmOperations.h"
#include "WasmOps.h"
#include "WasmTable.h"
#include "WasmThunks.h"
#include "WasmTypeDefinition.h"
#include "WasmTypeDefinitionInlines.h"
#include "WebAssemblyFunctionBase.h"
#include "WebAssemblyGCStructure.h"
#include <bit>
#include <wtf/Assertions.h>
#include <wtf/Compiler.h>
#include <wtf/MathExtras.h>
#include <wtf/StdLibExtras.h>

namespace JSC::Wasm::BBQJITImpl {

Location Location::fromArgumentLocation(ArgumentLocation argLocation, TypeKind)
{
    switch (argLocation.location.kind()) {
    case ValueLocation::Kind::GPRRegister:
        return Location::fromGPR(argLocation.location.gpr());
    case ValueLocation::Kind::FPRRegister:
        return Location::fromFPR(argLocation.location.fpr());
    case ValueLocation::Kind::StackArgument:
        return Location::fromStackArgument(argLocation.location.offsetFromSP());
    case ValueLocation::Kind::Stack:
        return Location::fromStack(argLocation.location.offsetFromFP());
    }
    RELEASE_ASSERT_NOT_REACHED();
}

bool Location::isRegister() const
{
    return isGPR() || isFPR();
}

NODELETE uint32_t BBQJIT::sizeOfType(TypeKind type)
{
    switch (type) {
    case TypeKind::I32:
    case TypeKind::F32:
        return 4;
    case TypeKind::I64:
    case TypeKind::F64:
        return 8;
    case TypeKind::V128:
        return 16;
    case TypeKind::I31ref:
    case TypeKind::Funcref:
    case TypeKind::Ref:
    case TypeKind::RefNull:
    case TypeKind::Structref:
    case TypeKind::Exnref:
    case TypeKind::Externref:
    case TypeKind::Arrayref:
    case TypeKind::Eqref:
    case TypeKind::Anyref:
    case TypeKind::Noexnref:
    case TypeKind::Noneref:
    case TypeKind::Nofuncref:
    case TypeKind::Noexternref:
        return sizeof(EncodedJSValue);
    case TypeKind::Void:
        return 0;
    }
    return 0;
}

// This function is intentionally not using implicitSlots since arguments and results should not include implicit slot.
Location ControlData::allocateArgumentOrResult(BBQJIT& generator, TypeKind type, unsigned i, RegisterSet& remainingGPRs, RegisterSet& remainingFPRs)
{
    switch (type) {
    case TypeKind::V128:
    case TypeKind::F32:
    case TypeKind::F64: {
        if (remainingFPRs.isEmpty())
            return generator.canonicalSlot(Value::fromTemp(type, this->enclosedHeight() + i));
        auto reg = *remainingFPRs.begin();
        remainingFPRs.remove(reg);
        return Location::fromFPR(reg.fpr());
    }
    default:
        if (remainingGPRs.isEmpty())
            return generator.canonicalSlot(Value::fromTemp(type, this->enclosedHeight() + i));
        auto reg = *remainingGPRs.begin();
        remainingGPRs.remove(reg);
        return Location::fromGPR(reg.gpr());
    }
}

Value BBQJIT::instanceValue()
{
    return Value::pinned(TypeKind::I64, Location::fromGPR(GPRInfo::wasmContextInstancePointer));
}

// Tables
[[nodiscard]] PartialResult BBQJIT::addTableGet(unsigned tableIndex, Value index, Value& result)
{
    auto& table = m_info.table(tableIndex);
    ASSERT(index.type() == table.addressType().asWasmTypeKind());
    TypeKind returnType = table.wasmType().kind();
    ASSERT(typeKindSizeInBytes(returnType) == 8);

    emitZeroExtendAddressOperand(table.addressType().is64Bit(), index);

    {
        ScratchScope<3, 0> scratches(*this);
        GPRReg tableGPR = scratches.gpr(0);
        GPRReg scratchGPR = scratches.gpr(1);
        GPRReg valueGPR = scratches.gpr(2);

        m_jit.loadPtr(Address(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfTable(m_info, tableIndex)), tableGPR);
        m_jit.load32(Address(tableGPR, Table::offsetOfLength()), scratchGPR);

        GPRReg indexGPR;
        if (index.isConst()) {
            uint64_t indexValue = table.addressType().is64Bit() ? static_cast<uint64_t>(index.asI64()) : static_cast<uint32_t>(index.asI32());
            recordJumpToThrowException(ExceptionType::OutOfBoundsTableAccess, m_jit.branch64(RelationalCondition::BelowOrEqual, scratchGPR, TrustedImm64(indexValue)));
            m_jit.move(TrustedImm64(indexValue), scratchGPR);
            indexGPR = scratchGPR;
        } else {
            indexGPR = loadIfNecessary(index).asGPR();
            recordJumpToThrowException(ExceptionType::OutOfBoundsTableAccess, m_jit.branch64(RelationalCondition::AboveOrEqual, indexGPR, scratchGPR));
        }

        if (table.type() == TableElementType::Funcref) {
            m_jit.loadPtr(Address(tableGPR, FuncRefTable::offsetOfWrappers()), tableGPR);
            static_assert(sizeof(WriteBarrier<WebAssemblyFunctionBase>) == 8);
            m_jit.load64(MacroAssembler::BaseIndex(tableGPR, indexGPR, MacroAssembler::TimesEight), valueGPR);

            JumpList slowPath = m_jit.branchTest64(ResultCondition::Zero, valueGPR);
            MacroAssembler::Label done(m_jit);
            uint64_t constIndex = index.isConst()
                ? (table.addressType().is64Bit() ? static_cast<uint64_t>(index.asI64()) : static_cast<uint32_t>(index.asI32()))
                : 0;
            m_slowPaths.append({ origin(), WTF::move(slowPath), WTF::move(done), copyBindings(), [tableIndex, indexIsConst = index.isConst(), constIndex, indexGPR, valueGPR](BBQJIT&, CCallHelpers& jit) {
                jit.prepareWasmCallOperation(GPRInfo::wasmContextInstancePointer);
                if (indexIsConst)
                    jit.setupArguments<decltype(operationGetWasmTableElement)>(GPRInfo::wasmContextInstancePointer, TrustedImm32(tableIndex), TrustedImm64(constIndex));
                else
                    jit.setupArguments<decltype(operationGetWasmTableElement)>(GPRInfo::wasmContextInstancePointer, TrustedImm32(tableIndex), indexGPR);
                callOperation(jit, operationGetWasmTableElement);
                jit.move(GPRInfo::returnValueGPR, valueGPR);
            } });
        } else {
            m_jit.loadPtr(Address(tableGPR, ExternOrAnyRefTable::offsetOfJSValues()), tableGPR);
            static_assert(sizeof(WriteBarrier<Unknown>) == 8);
            m_jit.load64(MacroAssembler::BaseIndex(tableGPR, indexGPR, MacroAssembler::TimesEight), valueGPR);
        }

        consume(index);
        result = topValue(returnType);
        m_jit.move(valueGPR, allocate(result).asGPR());
    }

    LOG_INSTRUCTION("TableGet", tableIndex, index, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::getGlobal(uint32_t index, Value& result)
{
    const Wasm::GlobalInformation& global = m_info.globals[index];
    Type type = global.type;

    int32_t offset = JSWebAssemblyInstance::offsetOfGlobal(m_info, index);
    Value globalValue = Value::pinned(type.kind(), Location::fromGlobal(offset));

    switch (global.bindingMode) {
    case Wasm::GlobalInformation::BindingMode::EmbeddedInInstance:
        result = topValue(type.kind());
        // allocate(), not loadIfNecessary(): nothing has bound this result yet, so a load would read
        // its canonical slot, which holds nothing.
        emitLoad(globalValue, allocate(result));
        break;
    case Wasm::GlobalInformation::BindingMode::Portable:
        ASSERT(global.mutability == Wasm::Mutability::Mutable);
        m_jit.loadPtr(Address(GPRInfo::wasmContextInstancePointer, offset), wasmScratchGPR);
        result = topValue(type.kind());
        Location resultLocation = allocate(result);
        switch (type.kind()) {
        case TypeKind::I32:
            m_jit.load32(Address(wasmScratchGPR), resultLocation.asGPR());
            break;
        case TypeKind::I64:
            m_jit.load64(Address(wasmScratchGPR), resultLocation.asGPR());
            break;
        case TypeKind::F32:
            m_jit.loadFloat(Address(wasmScratchGPR), resultLocation.asFPR());
            break;
        case TypeKind::F64:
            m_jit.loadDouble(Address(wasmScratchGPR), resultLocation.asFPR());
            break;
        case TypeKind::V128:
            m_jit.loadVector(Address(wasmScratchGPR), resultLocation.asFPR());
            break;
        case TypeKind::Funcref:
        case TypeKind::Ref:
        case TypeKind::RefNull:
        case TypeKind::Structref:
        case TypeKind::Exnref:
        case TypeKind::Externref:
        case TypeKind::Arrayref:
        case TypeKind::I31ref:
        case TypeKind::Eqref:
        case TypeKind::Anyref:
        case TypeKind::Noexnref:
        case TypeKind::Noneref:
        case TypeKind::Nofuncref:
        case TypeKind::Noexternref:
            m_jit.load64(Address(wasmScratchGPR), resultLocation.asGPR());
            break;
        case TypeKind::Void:
            break;
        }
        break;
    }

    LOG_INSTRUCTION("GetGlobal", index, RESULT(result));

    return { };
}

[[nodiscard]] PartialResult BBQJIT::setGlobal(uint32_t index, Value value)
{
    const Wasm::GlobalInformation& global = m_info.globals[index];
    Type type = global.type;

    int32_t offset = JSWebAssemblyInstance::offsetOfGlobal(m_info, index);
    Location valueLocation = locationOf(value);

    switch (global.bindingMode) {
    case Wasm::GlobalInformation::BindingMode::EmbeddedInInstance: {
        emitMove(value, Location::fromGlobal(offset));
        consume(value);
        if (isRefType(type))
            emitWriteBarrier(GPRInfo::wasmContextInstancePointer);
        break;
    }
    case Wasm::GlobalInformation::BindingMode::Portable: {
        ASSERT(global.mutability == Wasm::Mutability::Mutable);
        m_jit.loadPtr(Address(GPRInfo::wasmContextInstancePointer, offset), wasmScratchGPR);

        Location valueLocation;
        if (value.isConst() && value.isFloat()) {
            ScratchScope<0, 1> scratches(*this);
            valueLocation = Location::fromFPR(scratches.fpr(0));
            emitMoveConst(value, valueLocation);
        } else if (value.isConst()) {
            ScratchScope<1, 0> scratches(*this);
            valueLocation = Location::fromGPR(scratches.gpr(0));
            emitMoveConst(value, valueLocation);
        } else
            valueLocation = loadIfNecessary(value);
        ASSERT(valueLocation.isRegister());
        consume(value);

        switch (type.kind()) {
        case TypeKind::I32:
            m_jit.store32(valueLocation.asGPR(), Address(wasmScratchGPR));
            break;
        case TypeKind::I64:
            m_jit.store64(valueLocation.asGPR(), Address(wasmScratchGPR));
            break;
        case TypeKind::F32:
            m_jit.storeFloat(valueLocation.asFPR(), Address(wasmScratchGPR));
            break;
        case TypeKind::F64:
            m_jit.storeDouble(valueLocation.asFPR(), Address(wasmScratchGPR));
            break;
        case TypeKind::V128:
            m_jit.storeVector(valueLocation.asFPR(), Address(wasmScratchGPR));
            break;
        case TypeKind::Funcref:
        case TypeKind::Ref:
        case TypeKind::RefNull:
        case TypeKind::Structref:
        case TypeKind::Exnref:
        case TypeKind::Externref:
        case TypeKind::Arrayref:
        case TypeKind::I31ref:
        case TypeKind::Eqref:
        case TypeKind::Anyref:
        case TypeKind::Noexnref:
        case TypeKind::Noneref:
        case TypeKind::Nofuncref:
        case TypeKind::Noexternref:
            m_jit.store64(valueLocation.asGPR(), Address(wasmScratchGPR));
            break;
        case TypeKind::Void:
            break;
        }
        if (isRefType(type)) {
            m_jit.loadPtr(Address(wasmScratchGPR, Wasm::Global::offsetOfOwner() - Wasm::Global::offsetOfValue()), wasmScratchGPR);
            emitWriteBarrier(wasmScratchGPR);
        }
        break;
    }
    }

    LOG_INSTRUCTION("SetGlobal", index, value, valueLocation);

    return { };
}

// Memory

[[nodiscard]] PartialResult BBQJIT::load(LoadOpType loadOp, Value pointer, Value& result, uint64_t uoffset, uint8_t memoryIndex)
{
    bool offsetAndSizeOverflows = m_info.memory(memoryIndex).doesAccessOverflow(uoffset, sizeOfLoadOp(loadOp));

    if (offsetAndSizeOverflows) [[unlikely]] {
        // FIXME: Same issue as in AirIRGenerator::load(): https://bugs.webkit.org/show_bug.cgi?id=166435
        emitThrowException(ExceptionType::OutOfBoundsMemoryAccess);
        consume(pointer);

        // Unreachable at runtime, so we just add a constant that makes the types work out.
        switch (loadOp) {
        case LoadOpType::I32Load8S:
        case LoadOpType::I32Load16S:
        case LoadOpType::I32Load:
        case LoadOpType::I32Load16U:
        case LoadOpType::I32Load8U:
            result = Value::fromI32(0);
            break;
        case LoadOpType::I64Load8S:
        case LoadOpType::I64Load8U:
        case LoadOpType::I64Load16S:
        case LoadOpType::I64Load32U:
        case LoadOpType::I64Load32S:
        case LoadOpType::I64Load:
        case LoadOpType::I64Load16U:
            result = Value::fromI64(0);
            break;
        case LoadOpType::F32Load:
            result = Value::fromF32(0);
            break;
        case LoadOpType::F64Load:
            result = Value::fromF64(0);
            break;
        }
    } else {
        result = emitCheckAndPrepareAndMaterializePointerApply(pointer, uoffset, sizeOfLoadOp(loadOp), memoryIndex, [&](auto location) -> Value {
            consume(pointer);
            Value result = topValue(typeOfLoadOp(loadOp));
            Location resultLocation = allocate(result);

            switch (loadOp) {
            case LoadOpType::I32Load8S:
                m_jit.load8SignedExtendTo32(location, resultLocation.asGPR());
                break;
            case LoadOpType::I64Load8S:
                m_jit.load8SignedExtendTo64(location, resultLocation.asGPR());
                break;
            case LoadOpType::I32Load8U:
                m_jit.load8(location, resultLocation.asGPR());
                break;
            case LoadOpType::I64Load8U:
                m_jit.load8(location, resultLocation.asGPR());
                break;
            case LoadOpType::I32Load16S:
                m_jit.load16SignedExtendTo32(location, resultLocation.asGPR());
                break;
            case LoadOpType::I64Load16S:
                m_jit.load16SignedExtendTo64(location, resultLocation.asGPR());
                break;
            case LoadOpType::I32Load16U:
                m_jit.load16(location, resultLocation.asGPR());
                break;
            case LoadOpType::I64Load16U:
                m_jit.load16(location, resultLocation.asGPR());
                break;
            case LoadOpType::I32Load:
                m_jit.load32(location, resultLocation.asGPR());
                break;
            case LoadOpType::I64Load32U:
                m_jit.load32(location, resultLocation.asGPR());
                break;
            case LoadOpType::I64Load32S:
                m_jit.load32SignedExtendTo64(location, resultLocation.asGPR());
                break;
            case LoadOpType::I64Load:
                m_jit.load64(location, resultLocation.asGPR());
                break;
            case LoadOpType::F32Load:
                m_jit.loadFloat(location, resultLocation.asFPR());
                break;
            case LoadOpType::F64Load:
                m_jit.loadDouble(location, resultLocation.asFPR());
                break;
            }

            return result;
        });
    }

    LOG_INSTRUCTION(LOAD_OP_NAMES[(unsigned)loadOp - (unsigned)I32Load], memoryIndex, pointer, uoffset, RESULT(result));

    return { };
}

[[nodiscard]] PartialResult BBQJIT::store(StoreOpType storeOp, Value pointer, Value value, uint64_t uoffset, uint8_t memoryIndex)
{
    Location valueLocation = locationOf(value);
    bool offsetAndSizeOverflows = m_info.memory(memoryIndex).doesAccessOverflow(uoffset, sizeOfStoreOp(storeOp));

    if (offsetAndSizeOverflows) [[unlikely]] {
        // FIXME: Same issue as in AirIRGenerator::load(): https://bugs.webkit.org/show_bug.cgi?id=166435
        emitThrowException(ExceptionType::OutOfBoundsMemoryAccess);
        consume(pointer);
        consume(value);
    } else {
        emitCheckAndPrepareAndMaterializePointerApply(pointer, uoffset, sizeOfStoreOp(storeOp), memoryIndex, [&](auto location) -> void {
            Location valueLocation;
            if (value.isConst() && value.isFloat()) {
                ScratchScope<0, 1> scratches(*this);
                valueLocation = Location::fromFPR(scratches.fpr(0));
                emitMoveConst(value, valueLocation);
            } else if (value.isConst()) {
                ScratchScope<1, 0> scratches(*this);
                valueLocation = Location::fromGPR(scratches.gpr(0));
                emitMoveConst(value, valueLocation);
            } else
                valueLocation = loadIfNecessary(value);
            ASSERT(valueLocation.isRegister());

            consume(value);
            consume(pointer);

            switch (storeOp) {
            case StoreOpType::I64Store8:
            case StoreOpType::I32Store8:
                m_jit.store8(valueLocation.asGPR(), location);
                return;
            case StoreOpType::I64Store16:
            case StoreOpType::I32Store16:
                m_jit.store16(valueLocation.asGPR(), location);
                return;
            case StoreOpType::I64Store32:
            case StoreOpType::I32Store:
                m_jit.store32(valueLocation.asGPR(), location);
                return;
            case StoreOpType::I64Store:
                m_jit.store64(valueLocation.asGPR(), location);
                return;
            case StoreOpType::F32Store:
                m_jit.storeFloat(valueLocation.asFPR(), location);
                return;
            case StoreOpType::F64Store:
                m_jit.storeDouble(valueLocation.asFPR(), location);
                return;
            }
        });
    }

    LOG_INSTRUCTION(STORE_OP_NAMES[(unsigned)storeOp - (unsigned)I32Store], memoryIndex, pointer, uoffset, value, valueLocation);

    return { };
}

void BBQJIT::emitSanitizeAtomicResult(ExtAtomicOpType op, TypeKind resultType, GPRReg source, GPRReg dest)
{
    switch (resultType) {
    case TypeKind::I64: {
        switch (accessWidth(op)) {
        case Width8:
            m_jit.zeroExtend8To32(source, dest);
            return;
        case Width16:
            m_jit.zeroExtend16To32(source, dest);
            return;
        case Width32:
            m_jit.zeroExtend32ToWord(source, dest);
            return;
        case Width64:
            m_jit.move(source, dest);
            return;
        case Width128:
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }
        return;
    }
    case TypeKind::I32:
        switch (accessWidth(op)) {
        case Width8:
            m_jit.zeroExtend8To32(source, dest);
            return;
        case Width16:
            m_jit.zeroExtend16To32(source, dest);
            return;
        case Width32:
        case Width64:
            m_jit.move(source, dest);
            return;
        case Width128:
            RELEASE_ASSERT_NOT_REACHED();
            return;
        }
        return;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return;
    }
}

void BBQJIT::emitSanitizeAtomicResult(ExtAtomicOpType op, TypeKind resultType, GPRReg result)
{
    emitSanitizeAtomicResult(op, resultType, result, result);
}

template<typename Functor>
void BBQJIT::emitAtomicOpGeneric(ExtAtomicOpType op, Address address, GPRReg oldGPR, GPRReg scratchGPR, NOESCAPE const Functor& functor)
{
    Width accessWidth = this->accessWidth(op);

    // We need a CAS loop or a LL/SC loop. Using prepare/attempt jargon, we want:
    //
    // Block #reloop:
    //     Prepare
    //     Operation
    //     Attempt
    //   Successors: Then:#done, Else:#reloop
    // Block #done:
    //     Move oldValue, result

    // Prepare
    auto reloopLabel = m_jit.label();
    switch (accessWidth) {
    case Width8:
#if CPU(ARM64)
        m_jit.loadLinkAcq8(address, oldGPR);
#else
        m_jit.load8SignedExtendTo32(address, oldGPR);
#endif
        break;
    case Width16:
#if CPU(ARM64)
        m_jit.loadLinkAcq16(address, oldGPR);
#else
        m_jit.load16SignedExtendTo32(address, oldGPR);
#endif
        break;
    case Width32:
#if CPU(ARM64)
        m_jit.loadLinkAcq32(address, oldGPR);
#else
        m_jit.load32(address, oldGPR);
#endif
        break;
    case Width64:
#if CPU(ARM64)
        m_jit.loadLinkAcq64(address, oldGPR);
#else
        m_jit.load64(address, oldGPR);
#endif
        break;
    case Width128:
        RELEASE_ASSERT_NOT_REACHED();
    }

    // Operation
    functor(oldGPR, scratchGPR);

#if CPU(X86_64)
    switch (accessWidth) {
    case Width8:
        m_jit.branchAtomicStrongCAS8(StatusCondition::Failure, oldGPR, scratchGPR, address).linkTo(reloopLabel, &m_jit);
        break;
    case Width16:
        m_jit.branchAtomicStrongCAS16(StatusCondition::Failure, oldGPR, scratchGPR, address).linkTo(reloopLabel, &m_jit);
        break;
    case Width32:
        m_jit.branchAtomicStrongCAS32(StatusCondition::Failure, oldGPR, scratchGPR, address).linkTo(reloopLabel, &m_jit);
        break;
    case Width64:
        m_jit.branchAtomicStrongCAS64(StatusCondition::Failure, oldGPR, scratchGPR, address).linkTo(reloopLabel, &m_jit);
        break;
    case Width128:
        RELEASE_ASSERT_NOT_REACHED();
    }
#elif CPU(ARM64)
    GPRReg statusGPR = m_jit.scratchRegister();
    switch (accessWidth) {
    case Width8:
        m_jit.storeCondRel8(scratchGPR, address, statusGPR);
        break;
    case Width16:
        m_jit.storeCondRel16(scratchGPR, address, statusGPR);
        break;
    case Width32:
        m_jit.storeCondRel32(scratchGPR, address, statusGPR);
        break;
    case Width64:
        m_jit.storeCondRel64(scratchGPR, address, statusGPR);
        break;
    case Width128:
        RELEASE_ASSERT_NOT_REACHED();
    }
    m_jit.branchTest32(ResultCondition::NonZero, statusGPR).linkTo(reloopLabel, &m_jit);
#endif
}

[[nodiscard]] Value BBQJIT::emitAtomicLoadOp(ExtAtomicOpType loadOp, Type valueType, Location pointer, uint64_t uoffset)
{
    ASSERT(pointer.isGPR());

    // For Atomic access, we need SimpleAddress (uoffset = 0).
    if (uoffset)
        m_jit.add64(TrustedImm64(uoffset), pointer.asGPR());
    Address address = Address(pointer.asGPR());

    if (accessWidth(loadOp) != Width8)
        recordJumpToThrowException(ExceptionType::UnalignedMemoryAccess, m_jit.branchTest64(ResultCondition::NonZero, pointer.asGPR(), TrustedImm64(sizeOfAtomicOpMemoryAccess(loadOp) - 1)));

    Value result = topValue(valueType.kind());
    Location resultLocation = allocate(result);

    switch (loadOp) {
    case ExtAtomicOpType::I32AtomicLoad: {
#if CPU(ARM64)
        m_jit.loadAcq32(address, resultLocation.asGPR());
#else
        m_jit.load32(address, resultLocation.asGPR());
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicLoad: {
#if CPU(ARM64)
        m_jit.loadAcq64(address, resultLocation.asGPR());
#else
        m_jit.load64(address, resultLocation.asGPR());
#endif
        break;
    }
    case ExtAtomicOpType::I32AtomicLoad8U: {
#if CPU(ARM64)
        m_jit.loadAcq8(address, resultLocation.asGPR());
#else
        m_jit.load8(address, resultLocation.asGPR());
#endif
        break;
    }
    case ExtAtomicOpType::I32AtomicLoad16U: {
#if CPU(ARM64)
        m_jit.loadAcq16(address, resultLocation.asGPR());
#else
        m_jit.load16(address, resultLocation.asGPR());
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicLoad8U: {
#if CPU(ARM64)
        m_jit.loadAcq8(address, resultLocation.asGPR());
#else
        m_jit.load8(address, resultLocation.asGPR());
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicLoad16U: {
#if CPU(ARM64)
        m_jit.loadAcq16(address, resultLocation.asGPR());
#else
        m_jit.load16(address, resultLocation.asGPR());
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicLoad32U: {
#if CPU(ARM64)
        m_jit.loadAcq32(address, resultLocation.asGPR());
#else
        m_jit.load32(address, resultLocation.asGPR());
#endif
        break;
    }
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }

    return result;
}

void BBQJIT::emitAtomicStoreOp(ExtAtomicOpType storeOp, Type, Location pointer, Value value, uint64_t uoffset)
{
    ASSERT(pointer.isGPR());

    // For Atomic access, we need SimpleAddress (uoffset = 0).
    if (uoffset)
        m_jit.add64(TrustedImm64(static_cast<int64_t>(uoffset)), pointer.asGPR());
    Address address = Address(pointer.asGPR());

    if (accessWidth(storeOp) != Width8)
        recordJumpToThrowException(ExceptionType::UnalignedMemoryAccess, m_jit.branchTest64(ResultCondition::NonZero, pointer.asGPR(), TrustedImm64(sizeOfAtomicOpMemoryAccess(storeOp) - 1)));

    GPRReg scratch1GPR = InvalidGPRReg;
    GPRReg scratch2GPR = InvalidGPRReg;
    Location valueLocation;
    if (value.isConst()) {
        ScratchScope<3, 0> scratches(*this);
        valueLocation = Location::fromGPR(scratches.gpr(0));
        emitMoveConst(value, valueLocation);
        scratch1GPR = scratches.gpr(1);
        scratch2GPR = scratches.gpr(2);
    } else {
        ScratchScope<2, 0> scratches(*this);
        valueLocation = loadIfNecessary(value);
        scratch1GPR = scratches.gpr(0);
        scratch2GPR = scratches.gpr(1);
    }
    ASSERT(valueLocation.isRegister());

    consume(value);

    if (!(supportsLSE() || isX86_64())) {
        emitAtomicOpGeneric(storeOp, address, scratch1GPR, scratch2GPR, [&](GPRReg, GPRReg newGPR) {
            m_jit.move(valueLocation.asGPR(), newGPR);
        });
        return;
    }

#if CPU(X86_64)
    m_jit.move(valueLocation.asGPR(), scratch1GPR);
#endif
    switch (storeOp) {
    case ExtAtomicOpType::I32AtomicStore: {
#if CPU(ARM64)
        m_jit.atomicXchg32(valueLocation.asGPR(), address, scratch1GPR);
#else
        m_jit.atomicXchg32(scratch1GPR, address);
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicStore: {
#if CPU(ARM64)
        m_jit.atomicXchg64(valueLocation.asGPR(), address, scratch1GPR);
#else
        m_jit.atomicXchg64(scratch1GPR, address);
#endif
        break;
    }
    case ExtAtomicOpType::I32AtomicStore8U: {
#if CPU(ARM64)
        m_jit.atomicXchg8(valueLocation.asGPR(), address, scratch1GPR);
#else
        m_jit.atomicXchg8(scratch1GPR, address);
#endif
        break;
    }
    case ExtAtomicOpType::I32AtomicStore16U: {
#if CPU(ARM64)
        m_jit.atomicXchg16(valueLocation.asGPR(), address, scratch1GPR);
#else
        m_jit.atomicXchg16(scratch1GPR, address);
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicStore8U: {
#if CPU(ARM64)
        m_jit.atomicXchg8(valueLocation.asGPR(), address, scratch1GPR);
#else
        m_jit.atomicXchg8(scratch1GPR, address);
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicStore16U: {
#if CPU(ARM64)
        m_jit.atomicXchg16(valueLocation.asGPR(), address, scratch1GPR);
#else
        m_jit.atomicXchg16(scratch1GPR, address);
#endif
        break;
    }
    case ExtAtomicOpType::I64AtomicStore32U: {
#if CPU(ARM64)
        m_jit.atomicXchg32(valueLocation.asGPR(), address, scratch1GPR);
#else
        m_jit.atomicXchg32(scratch1GPR, address);
#endif
        break;
    }
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }
}

Value BBQJIT::emitAtomicBinaryRMWOp(ExtAtomicOpType op, Type valueType, Location pointer, Value value, uint64_t uoffset)
{
    ASSERT(pointer.isGPR());

    // For Atomic access, we need SimpleAddress (uoffset = 0).
    if (uoffset)
        m_jit.add64(TrustedImm64(uoffset), pointer.asGPR());
    Address address = Address(pointer.asGPR());

    if (accessWidth(op) != Width8)
        recordJumpToThrowException(ExceptionType::UnalignedMemoryAccess, m_jit.branchTest64(ResultCondition::NonZero, pointer.asGPR(), TrustedImm64(sizeOfAtomicOpMemoryAccess(op) - 1)));

    Value result = topValue(valueType.kind());
    Location resultLocation = allocate(result);

    GPRReg scratchGPR = InvalidGPRReg;
    Location valueLocation;
    if (value.isConst()) {
        ScratchScope<2, 0> scratches(*this);
        valueLocation = Location::fromGPR(scratches.gpr(0));
        emitMoveConst(value, valueLocation);
        scratchGPR = scratches.gpr(1);
    } else {
        ScratchScope<1, 0> scratches(*this);
        valueLocation = loadIfNecessary(value);
        scratchGPR = scratches.gpr(0);
    }
    ASSERT(valueLocation.isRegister());
    consume(value);

    switch (op) {
    case ExtAtomicOpType::I32AtomicRmw8AddU:
    case ExtAtomicOpType::I32AtomicRmw16AddU:
    case ExtAtomicOpType::I32AtomicRmwAdd:
    case ExtAtomicOpType::I64AtomicRmw8AddU:
    case ExtAtomicOpType::I64AtomicRmw16AddU:
    case ExtAtomicOpType::I64AtomicRmw32AddU:
    case ExtAtomicOpType::I64AtomicRmwAdd:
        if (isX86() || supportsLSE()) {
            switch (accessWidth(op)) {
            case Width8:
#if CPU(ARM64)
                m_jit.atomicXchgAdd8(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchgAdd8(resultLocation.asGPR(), address);
#endif
                break;
            case Width16:
#if CPU(ARM64)
                m_jit.atomicXchgAdd16(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchgAdd16(resultLocation.asGPR(), address);
#endif
                break;
            case Width32:
#if CPU(ARM64)
                m_jit.atomicXchgAdd32(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchgAdd32(resultLocation.asGPR(), address);
#endif
                break;
            case Width64:
#if CPU(ARM64)
                m_jit.atomicXchgAdd64(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchgAdd64(resultLocation.asGPR(), address);
#endif
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            emitSanitizeAtomicResult(op, valueType.kind(), resultLocation.asGPR());
            return result;
        }
        break;
    case ExtAtomicOpType::I32AtomicRmw8SubU:
    case ExtAtomicOpType::I32AtomicRmw16SubU:
    case ExtAtomicOpType::I32AtomicRmwSub:
    case ExtAtomicOpType::I64AtomicRmw8SubU:
    case ExtAtomicOpType::I64AtomicRmw16SubU:
    case ExtAtomicOpType::I64AtomicRmw32SubU:
    case ExtAtomicOpType::I64AtomicRmwSub:
        if (isX86() || supportsLSE()) {
            m_jit.move(valueLocation.asGPR(), scratchGPR);
            if (valueType.isI64())
                m_jit.neg64(scratchGPR);
            else
                m_jit.neg32(scratchGPR);

            switch (accessWidth(op)) {
            case Width8:
#if CPU(ARM64)
                m_jit.atomicXchgAdd8(scratchGPR, address, resultLocation.asGPR());
#else
                m_jit.move(scratchGPR, resultLocation.asGPR());
                m_jit.atomicXchgAdd8(resultLocation.asGPR(), address);
#endif
                break;
            case Width16:
#if CPU(ARM64)
                m_jit.atomicXchgAdd16(scratchGPR, address, resultLocation.asGPR());
#else
                m_jit.move(scratchGPR, resultLocation.asGPR());
                m_jit.atomicXchgAdd16(resultLocation.asGPR(), address);
#endif
                break;
            case Width32:
#if CPU(ARM64)
                m_jit.atomicXchgAdd32(scratchGPR, address, resultLocation.asGPR());
#else
                m_jit.move(scratchGPR, resultLocation.asGPR());
                m_jit.atomicXchgAdd32(resultLocation.asGPR(), address);
#endif
                break;
            case Width64:
#if CPU(ARM64)
                m_jit.atomicXchgAdd64(scratchGPR, address, resultLocation.asGPR());
#else
                m_jit.move(scratchGPR, resultLocation.asGPR());
                m_jit.atomicXchgAdd64(resultLocation.asGPR(), address);
#endif
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            emitSanitizeAtomicResult(op, valueType.kind(), resultLocation.asGPR());
            return result;
        }
        break;
    case ExtAtomicOpType::I32AtomicRmw8AndU:
    case ExtAtomicOpType::I32AtomicRmw16AndU:
    case ExtAtomicOpType::I32AtomicRmwAnd:
    case ExtAtomicOpType::I64AtomicRmw8AndU:
    case ExtAtomicOpType::I64AtomicRmw16AndU:
    case ExtAtomicOpType::I64AtomicRmw32AndU:
    case ExtAtomicOpType::I64AtomicRmwAnd:
#if CPU(ARM64)
        if (supportsLSE()) {
            m_jit.move(valueLocation.asGPR(), scratchGPR);
            if (valueType.isI64())
                m_jit.not64(scratchGPR);
            else
                m_jit.not32(scratchGPR);

            switch (accessWidth(op)) {
            case Width8:
                m_jit.atomicXchgClear8(scratchGPR, address, resultLocation.asGPR());
                break;
            case Width16:
                m_jit.atomicXchgClear16(scratchGPR, address, resultLocation.asGPR());
                break;
            case Width32:
                m_jit.atomicXchgClear32(scratchGPR, address, resultLocation.asGPR());
                break;
            case Width64:
                m_jit.atomicXchgClear64(scratchGPR, address, resultLocation.asGPR());
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            emitSanitizeAtomicResult(op, valueType.kind(), resultLocation.asGPR());
            return result;
        }
#endif
        break;
    case ExtAtomicOpType::I32AtomicRmw8OrU:
    case ExtAtomicOpType::I32AtomicRmw16OrU:
    case ExtAtomicOpType::I32AtomicRmwOr:
    case ExtAtomicOpType::I64AtomicRmw8OrU:
    case ExtAtomicOpType::I64AtomicRmw16OrU:
    case ExtAtomicOpType::I64AtomicRmw32OrU:
    case ExtAtomicOpType::I64AtomicRmwOr:
#if CPU(ARM64)
        if (supportsLSE()) {
            switch (accessWidth(op)) {
            case Width8:
                m_jit.atomicXchgOr8(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            case Width16:
                m_jit.atomicXchgOr16(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            case Width32:
                m_jit.atomicXchgOr32(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            case Width64:
                m_jit.atomicXchgOr64(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            emitSanitizeAtomicResult(op, valueType.kind(), resultLocation.asGPR());
            return result;
        }
#endif
        break;
    case ExtAtomicOpType::I32AtomicRmw8XorU:
    case ExtAtomicOpType::I32AtomicRmw16XorU:
    case ExtAtomicOpType::I32AtomicRmwXor:
    case ExtAtomicOpType::I64AtomicRmw8XorU:
    case ExtAtomicOpType::I64AtomicRmw16XorU:
    case ExtAtomicOpType::I64AtomicRmw32XorU:
    case ExtAtomicOpType::I64AtomicRmwXor:
#if CPU(ARM64)
        if (supportsLSE()) {
            switch (accessWidth(op)) {
            case Width8:
                m_jit.atomicXchgXor8(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            case Width16:
                m_jit.atomicXchgXor16(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            case Width32:
                m_jit.atomicXchgXor32(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            case Width64:
                m_jit.atomicXchgXor64(valueLocation.asGPR(), address, resultLocation.asGPR());
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            emitSanitizeAtomicResult(op, valueType.kind(), resultLocation.asGPR());
            return result;
        }
#endif
        break;
    case ExtAtomicOpType::I32AtomicRmw8XchgU:
    case ExtAtomicOpType::I32AtomicRmw16XchgU:
    case ExtAtomicOpType::I32AtomicRmwXchg:
    case ExtAtomicOpType::I64AtomicRmw8XchgU:
    case ExtAtomicOpType::I64AtomicRmw16XchgU:
    case ExtAtomicOpType::I64AtomicRmw32XchgU:
    case ExtAtomicOpType::I64AtomicRmwXchg:
        if (isX86() || supportsLSE()) {
            switch (accessWidth(op)) {
            case Width8:
#if CPU(ARM64)
                m_jit.atomicXchg8(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchg8(resultLocation.asGPR(), address);
#endif
                break;
            case Width16:
#if CPU(ARM64)
                m_jit.atomicXchg16(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchg16(resultLocation.asGPR(), address);
#endif
                break;
            case Width32:
#if CPU(ARM64)
                m_jit.atomicXchg32(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchg32(resultLocation.asGPR(), address);
#endif
                break;
            case Width64:
#if CPU(ARM64)
                m_jit.atomicXchg64(valueLocation.asGPR(), address, resultLocation.asGPR());
#else
                m_jit.move(valueLocation.asGPR(), resultLocation.asGPR());
                m_jit.atomicXchg64(resultLocation.asGPR(), address);
#endif
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            emitSanitizeAtomicResult(op, valueType.kind(), resultLocation.asGPR());
            return result;
        }
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }

    emitAtomicOpGeneric(op, address, resultLocation.asGPR(), scratchGPR, [&](GPRReg oldGPR, GPRReg newGPR) {
        switch (op) {
        case ExtAtomicOpType::I32AtomicRmw16AddU:
        case ExtAtomicOpType::I32AtomicRmw8AddU:
        case ExtAtomicOpType::I32AtomicRmwAdd:
            m_jit.add32(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I64AtomicRmw8AddU:
        case ExtAtomicOpType::I64AtomicRmw16AddU:
        case ExtAtomicOpType::I64AtomicRmw32AddU:
        case ExtAtomicOpType::I64AtomicRmwAdd:
            m_jit.add64(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I32AtomicRmw8SubU:
        case ExtAtomicOpType::I32AtomicRmw16SubU:
        case ExtAtomicOpType::I32AtomicRmwSub:
            m_jit.sub32(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I64AtomicRmw8SubU:
        case ExtAtomicOpType::I64AtomicRmw16SubU:
        case ExtAtomicOpType::I64AtomicRmw32SubU:
        case ExtAtomicOpType::I64AtomicRmwSub:
            m_jit.sub64(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I32AtomicRmw8AndU:
        case ExtAtomicOpType::I32AtomicRmw16AndU:
        case ExtAtomicOpType::I32AtomicRmwAnd:
            m_jit.and32(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I64AtomicRmw8AndU:
        case ExtAtomicOpType::I64AtomicRmw16AndU:
        case ExtAtomicOpType::I64AtomicRmw32AndU:
        case ExtAtomicOpType::I64AtomicRmwAnd:
            m_jit.and64(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I32AtomicRmw8OrU:
        case ExtAtomicOpType::I32AtomicRmw16OrU:
        case ExtAtomicOpType::I32AtomicRmwOr:
            m_jit.or32(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I64AtomicRmw8OrU:
        case ExtAtomicOpType::I64AtomicRmw16OrU:
        case ExtAtomicOpType::I64AtomicRmw32OrU:
        case ExtAtomicOpType::I64AtomicRmwOr:
            m_jit.or64(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I32AtomicRmw8XorU:
        case ExtAtomicOpType::I32AtomicRmw16XorU:
        case ExtAtomicOpType::I32AtomicRmwXor:
            m_jit.xor32(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I64AtomicRmw8XorU:
        case ExtAtomicOpType::I64AtomicRmw16XorU:
        case ExtAtomicOpType::I64AtomicRmw32XorU:
        case ExtAtomicOpType::I64AtomicRmwXor:
            m_jit.xor64(oldGPR, valueLocation.asGPR(), newGPR);
            break;
        case ExtAtomicOpType::I32AtomicRmw8XchgU:
        case ExtAtomicOpType::I32AtomicRmw16XchgU:
        case ExtAtomicOpType::I32AtomicRmwXchg:
        case ExtAtomicOpType::I64AtomicRmw8XchgU:
        case ExtAtomicOpType::I64AtomicRmw16XchgU:
        case ExtAtomicOpType::I64AtomicRmw32XchgU:
        case ExtAtomicOpType::I64AtomicRmwXchg:
            emitSanitizeAtomicResult(op, valueType.kind(), valueLocation.asGPR(), newGPR);
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
    });
    emitSanitizeAtomicResult(op, valueType.kind(), resultLocation.asGPR());
    return result;
}

[[nodiscard]] Value BBQJIT::emitAtomicCompareExchange(ExtAtomicOpType op, Type, Location pointer, Value expected, Value value, uint64_t uoffset)
{
    ASSERT(pointer.isGPR());

    // For Atomic access, we need SimpleAddress (uoffset = 0).
    if (uoffset)
        m_jit.add64(TrustedImm64(uoffset), pointer.asGPR());
    Address address = Address(pointer.asGPR());
    Width accessWidth = this->accessWidth(op);

    if (accessWidth != Width8)
        recordJumpToThrowException(ExceptionType::UnalignedMemoryAccess, m_jit.branchTest64(ResultCondition::NonZero, pointer.asGPR(), TrustedImm64(sizeOfAtomicOpMemoryAccess(op) - 1)));

    Value result = topValue(expected.type());
    Location resultLocation = allocate(result);

    ScratchScope<1, 0> scratches(*this);
    GPRReg scratchGPR = scratches.gpr(0);

    // FIXME: We should have a better way to write this.
    Location valueLocation;
    Location expectedLocation;
    if (value.isConst()) {
        if (expected.isConst()) {
            ScratchScope<2, 0> scratches(*this);
            valueLocation = Location::fromGPR(scratches.gpr(0));
            expectedLocation = Location::fromGPR(scratches.gpr(1));
            emitMoveConst(value, valueLocation);
            emitMoveConst(expected, expectedLocation);
        } else {
            ScratchScope<1, 0> scratches(*this);
            valueLocation = Location::fromGPR(scratches.gpr(0));
            emitMoveConst(value, valueLocation);
            expectedLocation = loadIfNecessary(expected);
        }
    } else {
        valueLocation = loadIfNecessary(value);
        if (expected.isConst()) {
            ScratchScope<1, 0> scratches(*this);
            expectedLocation = Location::fromGPR(scratches.gpr(0));
            emitMoveConst(expected, expectedLocation);
        } else
            expectedLocation = loadIfNecessary(expected);
    }

    ASSERT(valueLocation.isRegister());
    ASSERT(expectedLocation.isRegister());

    consume(value);
    consume(expected);

    // The CAS compares whole registers, so the expected value is narrowed into resultGPR first.
    // Narrowing expectedGPR in place is not an option: it can be the register a local lives in.
    auto moveNarrowedExpected = [&](GPRReg expectedGPR, GPRReg resultGPR) {
        switch (accessWidth) {
        case Width8:
            m_jit.and64(TrustedImm64(0xFF), expectedGPR, resultGPR);
            break;
        case Width16:
            m_jit.and64(TrustedImm64(0xFFFF), expectedGPR, resultGPR);
            break;
        case Width32:
            m_jit.and64(TrustedImm64(0xFFFFFFFF), expectedGPR, resultGPR);
            break;
        default:
            m_jit.move(expectedGPR, resultGPR);
            break;
        }
    };

    auto emitStrongCAS = [&](GPRReg expectedGPR, GPRReg valueGPR, GPRReg resultGPR) {
        if (isX86_64() || supportsLSE()) {
            moveNarrowedExpected(expectedGPR, resultGPR);
            switch (accessWidth) {
            case Width8:
                m_jit.atomicStrongCAS8(resultGPR, valueGPR, address);
                break;
            case Width16:
                m_jit.atomicStrongCAS16(resultGPR, valueGPR, address);
                break;
            case Width32:
                m_jit.atomicStrongCAS32(resultGPR, valueGPR, address);
                break;
            case Width64:
                m_jit.atomicStrongCAS64(resultGPR, valueGPR, address);
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            return;
        }

        moveNarrowedExpected(expectedGPR, resultGPR);
        switch (accessWidth) {
        case Width8:
            m_jit.atomicStrongCAS8(StatusCondition::Success, resultGPR, valueGPR, address, scratchGPR);
            break;
        case Width16:
            m_jit.atomicStrongCAS16(StatusCondition::Success, resultGPR, valueGPR, address, scratchGPR);
            break;
        case Width32:
            m_jit.atomicStrongCAS32(StatusCondition::Success, resultGPR, valueGPR, address, scratchGPR);
            break;
        case Width64:
            m_jit.atomicStrongCAS64(StatusCondition::Success, resultGPR, valueGPR, address, scratchGPR);
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
    };

    emitStrongCAS(expectedLocation.asGPR(), valueLocation.asGPR(), resultLocation.asGPR());
    emitSanitizeAtomicResult(op, expected.type(), resultLocation.asGPR());
    return result;
}

void BBQJIT::truncInBounds(TruncationKind truncationKind, Location operandLocation, Location resultLocation, FPRReg scratch1FPR, FPRReg scratch2FPR)
{
    switch (truncationKind) {
    case TruncationKind::I32TruncF32S:
        m_jit.truncateFloatToInt32(operandLocation.asFPR(), resultLocation.asGPR());
        break;
    case TruncationKind::I32TruncF64S:
        m_jit.truncateDoubleToInt32(operandLocation.asFPR(), resultLocation.asGPR());
        break;
    case TruncationKind::I32TruncF32U:
        m_jit.truncateFloatToUint32(operandLocation.asFPR(), resultLocation.asGPR());
        break;
    case TruncationKind::I32TruncF64U:
        m_jit.truncateDoubleToUint32(operandLocation.asFPR(), resultLocation.asGPR());
        break;
    case TruncationKind::I64TruncF32S:
        m_jit.truncateFloatToInt64(operandLocation.asFPR(), resultLocation.asGPR());
        break;
    case TruncationKind::I64TruncF64S:
        m_jit.truncateDoubleToInt64(operandLocation.asFPR(), resultLocation.asGPR());
        break;
    case TruncationKind::I64TruncF32U: {
        if constexpr (isX86())
            emitMoveConst(Value::fromF32(static_cast<float>(std::numeric_limits<uint64_t>::max() - std::numeric_limits<int64_t>::max())), Location::fromFPR(scratch2FPR));
        m_jit.truncateFloatToUint64(operandLocation.asFPR(), resultLocation.asGPR(), scratch1FPR, scratch2FPR);
        break;
    }
    case TruncationKind::I64TruncF64U: {
        if constexpr (isX86())
            emitMoveConst(Value::fromF64(static_cast<double>(std::numeric_limits<uint64_t>::max() - std::numeric_limits<int64_t>::max())), Location::fromFPR(scratch2FPR));
        m_jit.truncateDoubleToUint64(operandLocation.asFPR(), resultLocation.asGPR(), scratch1FPR, scratch2FPR);
        break;
    }
    }
}

// GC
[[nodiscard]] PartialResult BBQJIT::addRefI31(ExpressionType value, ExpressionType& result)
{
    if (value.isConst()) {
        uint32_t lo32 = (value.asI32() << 1) >> 1;
        result = Value::fromI64(lo32 | JSValue::NumberTag);
        LOG_INSTRUCTION("RefI31", value, RESULT(result));
        return { };
    }

    Location initialValue = loadIfNecessary(value);
    consume(value);

    result = topValue(TypeKind::I64);
    Location resultLocation = allocateWithHint(result, initialValue);

    LOG_INSTRUCTION("RefI31", value, RESULT(result));

    m_jit.lshift32(initialValue.asGPR(), TrustedImm32(1), resultLocation.asGPR());
    m_jit.rshift32(TrustedImm32(1), resultLocation.asGPR());
    m_jit.or64(TrustedImm64(JSValue::NumberTag), resultLocation.asGPR());
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addI31GetS(TypedExpression typedValue, ExpressionType& result)
{
    auto value = typedValue.value();
    if (value.isConst()) {
        if (JSValue::decode(value.asI64()).isNumber())
            result = Value::fromI32((value.asI64() << 33) >> 33);
        else {
            emitThrowException(ExceptionType::NullI31Get);
            result = Value::fromI32(0);
        }

        LOG_INSTRUCTION("I31GetS", value, RESULT(result));

        return { };
    }


    Location initialValue = loadIfNecessary(value);
    if (typedValue.type().isNullable())
        emitThrowOnNullReference(ExceptionType::NullI31Get, initialValue);
    consume(value);

    result = topValue(TypeKind::I32);
    Location resultLocation = allocateWithHint(result, initialValue);

    LOG_INSTRUCTION("I31GetS", value, RESULT(result));

    m_jit.zeroExtend32ToWord(initialValue.asGPR(), resultLocation.asGPR());

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addI31GetU(TypedExpression typedValue, ExpressionType& result)
{
    auto value = typedValue.value();
    if (value.isConst()) {
        if (JSValue::decode(value.asI64()).isNumber())
            result = Value::fromI32(value.asI64() & 0x7fffffffu);
        else {
            emitThrowException(ExceptionType::NullI31Get);
            result = Value::fromI32(0);
        }

        LOG_INSTRUCTION("I31GetU", value, RESULT(result));

        return { };
    }


    Location initialValue = loadIfNecessary(value);
    if (typedValue.type().isNullable())
        emitThrowOnNullReference(ExceptionType::NullI31Get, initialValue);
    consume(value);

    result = topValue(TypeKind::I32);
    Location resultLocation = allocateWithHint(result, initialValue);

    LOG_INSTRUCTION("I31GetU", value, RESULT(result));

    m_jit.and32(TrustedImm32(0x7fffffff), initialValue.asGPR(), resultLocation.asGPR());

    return { };
}

// This will replace the existing value with a new value holding the same bits.
Value BBQJIT::marshallToInt(Value value)
{
    if (value.type() == TypeKind::F32 || value.type() == TypeKind::F64) {
        if (value.isConst())
            return Value::fromI64(value.type() == TypeKind::F32 ? std::bit_cast<uint32_t>(value.asI32()) : std::bit_cast<uint64_t>(value.asF64()));
        // This is a bit silly. We could just move initValue to the right argument GPR if we know it's in an FPR already.
        flushValue(value);
        // An F32's slot is only four bytes wide, so reading it as an I64 would pull in whatever sits
        // next to it in the frame. Reading it at its own width zero-extends instead.
        return Value::pinned(value.type() == TypeKind::F32 ? TypeKind::I32 : TypeKind::I64, canonicalSlot(value));
    }
    return value;
}

void BBQJIT::emitAllocateGCArrayUninitialized(GPRReg resultGPR, TypeSignatureIndex typeIndex, ExpressionType size, GPRReg scratchGPR, GPRReg scratchGPR2)
{
    RELEASE_ASSERT(m_info.hasGCObjectTypes());
    JumpList slowPath;
    const RTT& rtt = m_info.rtt(typeIndex);
    ASSERT(rtt.kind() == RTTKind::Array);
    MacroAssembler::Address allocatorBufferBase(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfAllocatorForGCObject(m_info, 0));
    MacroAssembler::Address structureIDAddress(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfGCObjectStructureID(m_info, typeIndex.rawIndex()));
    Location sizeLocation;
    size_t elementSize = rtt.elementType().type.elementSize();
    if (size.isConst()) {
        std::optional<unsigned> sizeInBytes = JSWebAssemblyArray::allocationSizeInBytes(rtt.elementType(), size.asI32());
        if (sizeInBytes)
            *sizeInBytes += paddingOverShapeWord(elementSize);

        if (sizeInBytes && sizeInBytes.value() <= MarkedSpace::largeCutoff) {
            size_t sizeClassIndex = MarkedSpace::sizeClassToIndex(sizeInBytes.value());
            m_jit.loadPtr(allocatorBufferBase.withOffset(sizeClassIndex * sizeof(Allocator)), scratchGPR2);
            JIT_COMMENT(m_jit, "Do array allocation constant sized");
            m_jit.emitAllocateWithNonNullAllocator(resultGPR, allocatorOfSizeClass(sizeClassIndex), scratchGPR2, scratchGPR, slowPath, AssemblyHelpers::SlowAllocationResult::UndefinedBehavior);
            m_jit.load32(structureIDAddress, scratchGPR);
            m_jit.move(TrustedImm32(JSWebAssemblyArray::typeInfoBlob().blob()), scratchGPR2);
            static_assert(JSCell::structureIDOffset() + sizeof(int32_t) == JSCell::indexingTypeAndMiscOffset());
            m_jit.storePair32(scratchGPR, scratchGPR2, MacroAssembler::Address(resultGPR, JSCell::structureIDOffset()));
            if (m_codeForImage)
                m_jit.store64(TrustedImm64(static_cast<uint32_t>(size.asI32())), MacroAssembler::Address(resultGPR, JSWebAssemblyArray::offsetOfSize()));
            else
                m_jit.store32(TrustedImm32(size.asI32()), MacroAssembler::Address(resultGPR, JSWebAssemblyArray::offsetOfSize()));
        } else {
            // FIXME: emitCCall can't handle being passed a destination... which is why we just jump to the slow path here.
            slowPath.append(m_jit.jump());
        }

    } else {
        sizeLocation = loadIfNecessary(size);

        JIT_COMMENT(m_jit, "Do array allocation variable sized");

        ASSERT(hasOneBitSet(elementSize));
        m_jit.zeroExtend32ToWord(sizeLocation.asGPR(), scratchGPR);
        m_jit.lshift64(scratchGPR, TrustedImm32(getLSBSet(elementSize)), scratchGPR);
        m_jit.add64(TrustedImm64(JSWebAssemblyArray::allocationMetadataSize(elementSize) + paddingOverShapeWord(elementSize)), scratchGPR);

        m_jit.emitAllocateVariableSized(resultGPR, JITAllocator::variableNonNull(), allocatorBufferBase, scratchGPR, scratchGPR, scratchGPR2, slowPath, AssemblyHelpers::SlowAllocationResult::UndefinedBehavior);
        m_jit.load32(structureIDAddress, scratchGPR);
        m_jit.move(TrustedImm32(JSWebAssemblyArray::typeInfoBlob().blob()), scratchGPR2);
        static_assert(JSCell::structureIDOffset() + sizeof(int32_t) == JSCell::indexingTypeAndMiscOffset());
        m_jit.storePair32(scratchGPR, scratchGPR2, MacroAssembler::Address(resultGPR, JSCell::structureIDOffset()));
        if (m_codeForImage) {
            m_jit.zeroExtend32ToWord(sizeLocation.asGPR(), scratchGPR);
            m_jit.store64(scratchGPR, MacroAssembler::Address(resultGPR, JSWebAssemblyArray::offsetOfSize()));
        } else
            m_jit.store32(sizeLocation.asGPR(), MacroAssembler::Address(resultGPR, JSWebAssemblyArray::offsetOfSize()));
    }

    // FIXME: Ideally we'd have a way for our caller to set the label they want us to return to since e.g. addArrayNewDefault doesn't need to initialize
    // if we hit the slow path. But the way Labels work we need to know the exact offset we're returning to when moving to the slow path.
    JIT_COMMENT(m_jit, "Slow path return");
    MacroAssembler::Label done(m_jit);
    m_slowPaths.append({ origin(), WTF::move(slowPath), WTF::move(done), copyBindings(), [typeIndex, size, sizeLocation, resultGPR](BBQJIT& bbq, CCallHelpers& jit) {
        jit.prepareWasmCallOperation(GPRInfo::wasmContextInstancePointer);
        if (size.isConst())
            jit.setupArguments<decltype(operationWasmArrayNewEmpty)>(GPRInfo::wasmContextInstancePointer, TrustedImm32(typeIndex.rawIndex()), TrustedImm32(size.asI32()));
        else
            jit.setupArguments<decltype(operationWasmArrayNewEmpty)>(GPRInfo::wasmContextInstancePointer, TrustedImm32(typeIndex.rawIndex()), sizeLocation.asGPR());
        callOperation(jit, operationWasmArrayNewEmpty);
        jit.move(GPRInfo::returnValueGPR, resultGPR);
        bbq.emitThrowOnNullReference(ExceptionType::BadArrayNew, Location::fromGPR(resultGPR));
    } });
}

[[nodiscard]] PartialResult BBQJIT::addArrayNew(TypeSignatureIndex typeIndex, ExpressionType size, ExpressionType initValue, ExpressionType& result)
{
    GPRReg resultGPR;
    {
        ScratchScope<2, 0> scratches(*this);
        resultGPR = scratches.gpr(0);
        GPRReg scratchGPR = scratches.gpr(1);
        emitAllocateGCArrayUninitialized(resultGPR, typeIndex, size, wasmScratchGPR, scratchGPR);

        JIT_COMMENT(m_jit, "Array allocation done do initialization");

        std::optional<ScratchScope<1, 0>> sizeScratch;
        Location sizeLocation = materializeToGPR(size, sizeScratch, NeedsWritableGPR::Yes);
        StorageType elementType = getArrayElementType(typeIndex);
        emitArrayGetPayload(elementType, resultGPR, scratchGPR);

        MacroAssembler::Label loop(m_jit);
        JIT_COMMENT(m_jit, "Array initialization loop header");
        Jump done = m_jit.branchTest32(MacroAssembler::Zero, sizeLocation.asGPR());
        m_jit.sub32(TrustedImm32(1), sizeLocation.asGPR());
        constexpr bool preserveIndex = true;
        emitArrayStoreElementUnchecked(elementType, scratchGPR, sizeLocation, initValue, preserveIndex);
        m_jit.jump(loop);
        done.link(m_jit);

        // Fence all initializing stores, including the cell header, before the array becomes visible to the GC.
        emitMutatorFence();

#if ASSERT_ENABLED
        if (Wasm::isRefType(elementType.unpacked())) {
            probeDebug([=] (Probe::Context& context) {
                auto* arrayPtr = context.gpr<JSWebAssemblyArray*>(resultGPR);
                if (!arrayPtr->isPreciseAllocation())
                    ASSERT(arrayPtr->sizeInBytes() + JSWebAssemblyArray::allocationMetadataSize(elementType.elementSize())
                        <= arrayPtr->markedBlock().handle().cellSize());
                auto span = arrayPtr->refTypeSpan();
                for (uint64_t value : span)
                    validateWasmValue(value, elementType.unpacked());
            });
        }
#endif

    }

    consume(size);
    consume(initValue);
    result = topValue(TypeKind::Ref);
    bind(result, Location::fromGPR(resultGPR));

    LOG_INSTRUCTION("ArrayNew", typeIndex, size, initValue, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addArrayNewFixed(TypeSignatureIndex typeIndex, ArgumentList& args, ExpressionType& result)
{
    GPRReg resultGPR;
    {
        Value size = Value::fromI32(args.size());
        ScratchScope<2, 0> scratches(*this);
        resultGPR = scratches.gpr(0);
        GPRReg scratchGPR = scratches.gpr(1);
        emitAllocateGCArrayUninitialized(resultGPR, typeIndex, size, wasmScratchGPR, scratchGPR);

        JIT_COMMENT(m_jit, "Array allocation done do initialization");
        StorageType elementType = getArrayElementType(typeIndex);
        emitArrayGetPayload(elementType, resultGPR, scratchGPR);

        for (uint32_t i = 0; i < args.size(); ++i) {
            emitArrayStoreElementUnchecked(elementType, scratchGPR, Value::fromI32(i), args[i]);
            consume(args[i]);
        }

        // Fence all initializing stores, including the cell header, before the array becomes visible to the GC.
        emitMutatorFence();
    }

    result = topValue(TypeKind::Ref);
    bind(result, Location::fromGPR(resultGPR));

    LOG_INSTRUCTION("ArrayNewFixed", typeIndex, args.size(), RESULT(result));
    return { };
}


[[nodiscard]] PartialResult BBQJIT::addArrayNewDefault(TypeSignatureIndex typeIndex, ExpressionType size, ExpressionType& result)
{
    StorageType elementType = getArrayElementType(typeIndex);

    GPRReg resultGPR;
    {
        ScratchScope<2, 0> scratches(*this);
        resultGPR = scratches.gpr(0);
        GPRReg scratchGPR = scratches.gpr(1);

        emitAllocateGCArrayUninitialized(resultGPR, typeIndex, size, wasmScratchGPR, scratchGPR);

        JIT_COMMENT(m_jit, "Array allocation done do initialization");
        std::optional<ScratchScope<1, 0>> sizeScratch;
        Location sizeLocation = materializeToGPR(size, sizeScratch, NeedsWritableGPR::Yes);
        Value initValue;
        if (elementType.unpacked().isV128()) {
            // FIXME: We should have V128 Constant.
            materializeVectorConstant(v128_t { }, Location::fromFPR(wasmScratchFPR));
            initValue = Value::pinned(TypeKind::V128, Location::fromFPR(wasmScratchFPR));
        } else
            initValue = Value::fromI64(Wasm::isRefType(elementType.unpacked()) ? JSValue::encode(jsNull()) : 0);

        emitArrayGetPayload(elementType, resultGPR, scratchGPR);

        MacroAssembler::Label loop(m_jit);
        JIT_COMMENT(m_jit, "Array initialization loop header");
        Jump done = m_jit.branchTest32(MacroAssembler::Zero, sizeLocation.asGPR());
        m_jit.sub32(TrustedImm32(1), sizeLocation.asGPR());
        constexpr bool preserveIndex = true;
        emitArrayStoreElementUnchecked(elementType, scratchGPR, sizeLocation, initValue, preserveIndex);
        m_jit.jump(loop);
        done.link(m_jit);

        // Fence all initializing stores, including the cell header, before the array becomes visible to the GC.
        emitMutatorFence();
    }

    consume(size);
    result = topValue(TypeKind::Ref);
    bind(result, Location::fromGPR(resultGPR));

    LOG_INSTRUCTION("ArrayNewDefault", typeIndex, size, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addArrayGet(ExtGCOpType arrayGetKind, TypeSignatureIndex typeIndex, TypedExpression typedArray, ExpressionType index, ExpressionType& result)
{
    auto arrayref = typedArray.value();
    StorageType elementType = getArrayElementType(typeIndex);
    Type resultType = elementType.unpacked();

    if (arrayref.isConst()) {
        ASSERT(arrayref.asI64() == JSValue::encode(jsNull()));
        consume(index);
        emitThrowException(ExceptionType::NullAccess);
        result = topValue(resultType.kind());
        return { };
    }

    Location arrayLocation = loadIfNecessary(arrayref);
    if (typedArray.type().isNullable())
        emitThrowOnNullReferenceBeforeAccess(arrayLocation, JSWebAssemblyArray::offsetOfSize());

    Location indexLocation;
    if (index.isConst()) {
        m_jit.load32(MacroAssembler::Address(arrayLocation.asGPR(), JSWebAssemblyArray::offsetOfSize()), wasmScratchGPR);
        recordJumpToThrowException(ExceptionType::OutOfBoundsArrayGet,
            m_jit.branch32(MacroAssembler::BelowOrEqual, wasmScratchGPR, TrustedImm32(index.asI32())));
    } else {
        ASSERT(index.type() == TypeKind::I32);
        indexLocation = loadIfNecessary(index);
        recordJumpToThrowException(ExceptionType::OutOfBoundsArrayGet,
            m_jit.branch32(MacroAssembler::AboveOrEqual, indexLocation.asGPR(), MacroAssembler::Address(arrayLocation.asGPR(), JSWebAssemblyArray::offsetOfSize())));
        // Clobbers the operand's own register, which for a local is the local's storage. Safe only
        // because it touches nothing but the don't-care upper half of an i32.
        m_jit.zeroExtend32ToWord(indexLocation.asGPR(), indexLocation.asGPR());
    }

    emitArrayGetPayload(elementType, arrayLocation.asGPR(), wasmScratchGPR);

    consume(arrayref);
    result = topValue(resultType.kind());
    Location resultLocation = allocate(result);

    if (index.isConst()) {
        auto fieldAddress = MacroAssembler::Address(wasmScratchGPR, elementType.elementSize() * index.asI32());

        if (elementType.is<PackedType>()) {
            switch (elementType.as<Wasm::PackedType>()) {
            case Wasm::PackedType::I8:
                m_jit.load8(fieldAddress, resultLocation.asGPR());
                break;
            case Wasm::PackedType::I16:
                m_jit.load16(fieldAddress, resultLocation.asGPR());
                break;
            }
        } else {
            ASSERT(elementType.is<Type>());
            switch (result.type()) {
            case TypeKind::I32: {
                m_jit.load32(fieldAddress, resultLocation.asGPR());
                break;
            }
            case TypeKind::I64:
                m_jit.load64(fieldAddress, resultLocation.asGPR());
                break;
            case TypeKind::F32:
                m_jit.loadFloat(fieldAddress, resultLocation.asFPR());
                break;
            case TypeKind::F64:
                m_jit.loadDouble(fieldAddress, resultLocation.asFPR());
                break;
            case TypeKind::V128:
                m_jit.loadVector(fieldAddress, resultLocation.asFPR());
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
        }
    } else {
        auto scale = static_cast<MacroAssembler::Scale>(std::bit_width(std::min(size_t { 8 }, elementType.elementSize()) - 1));
        auto fieldBaseIndex = MacroAssembler::BaseIndex(wasmScratchGPR, indexLocation.asGPR(), scale);

        if (elementType.is<PackedType>()) {
            switch (elementType.as<Wasm::PackedType>()) {
            case Wasm::PackedType::I8:
                m_jit.load8(fieldBaseIndex, resultLocation.asGPR());
                break;
            case Wasm::PackedType::I16:
                m_jit.load16(fieldBaseIndex, resultLocation.asGPR());
                break;
            }
        } else {
            ASSERT(elementType.is<Type>());
            switch (result.type()) {
            case TypeKind::I32:
                m_jit.load32(fieldBaseIndex, resultLocation.asGPR());
                break;
            case TypeKind::I64:
                m_jit.load64(fieldBaseIndex, resultLocation.asGPR());
                break;
            case TypeKind::F32:
                m_jit.loadFloat(fieldBaseIndex, resultLocation.asFPR());
                break;
            case TypeKind::F64:
                m_jit.loadDouble(fieldBaseIndex, resultLocation.asFPR());
                break;
            case TypeKind::V128: {
                // 16-byte elements need a bigger stride than BaseIndex can scale to, so fold the
                // extra factor of four into the index. Scale into a scratch, not in place: the index
                // operand can name a local, whose register is the local's storage.
                ScratchScope<1, 0> scratches(*this, indexLocation, resultLocation);
                m_jit.mul32(Imm32(4), indexLocation.asGPR(), scratches.gpr(0));
                m_jit.loadVector(MacroAssembler::BaseIndex(wasmScratchGPR, scratches.gpr(0), MacroAssembler::Scale::TimesFour), resultLocation.asFPR());
                break;
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
        }
    }

    consume(index);

    if (result.type() == TypeKind::I32) {
        switch (arrayGetKind) {
        case ExtGCOpType::ArrayGet:
            break;
        case ExtGCOpType::ArrayGetU:
            LOG_INSTRUCTION("ArrayGetU", typeIndex, arrayref, index, RESULT(result));
            return { };
        case ExtGCOpType::ArrayGetS: {
            ASSERT(resultType.kind() == TypeKind::I32);
            uint8_t bitShift = (sizeof(uint32_t) - elementType.elementSize()) * 8;

            m_jit.lshift32(TrustedImm32(bitShift), resultLocation.asGPR());
            m_jit.rshift32(TrustedImm32(bitShift), resultLocation.asGPR());
            LOG_INSTRUCTION("ArrayGetS", typeIndex, arrayref, index, RESULT(result));
            return { };
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
            return { };
        }
    }

    LOG_INSTRUCTION("ArrayGet", typeIndex, arrayref, index, RESULT(result));

    return { };
}

void BBQJIT::emitArrayStoreElementUnchecked(StorageType elementType, GPRReg payloadGPR, Location index, Value value, bool preserveIndex)
{
    ASSERT(index.isRegister());

    auto scale = static_cast<MacroAssembler::Scale>(std::bit_width(std::min(size_t { 8 }, elementType.elementSize())) - 1);
    auto fieldBaseIndex = MacroAssembler::BaseIndex(payloadGPR, index.asGPR(), scale);

    // If we need to preserve the index then we need wasmScratchGPR to hold our temporary.
    ASSERT_IMPLIES(preserveIndex, payloadGPR != wasmScratchGPR);
    if (value.type() == TypeKind::V128) {
        GPRReg scratchGPR = preserveIndex ? wasmScratchGPR : index.asGPR();
        m_jit.mul32(TrustedImm32(4), index.asGPR(), scratchGPR);
        fieldBaseIndex = MacroAssembler::BaseIndex(payloadGPR, scratchGPR, MacroAssembler::Scale::TimesFour);
    }

    emitMove(elementType, value, fieldBaseIndex);
}

void BBQJIT::emitArrayStoreElementUnchecked(StorageType elementType, GPRReg payloadGPR, Value index, Value value)
{
    if (index.isConst()) {
        auto fieldAddress = MacroAssembler::Address(payloadGPR, elementType.elementSize() * index.asI32());
        if (!value.isConst())
            loadIfNecessary(value);
        emitMove(elementType, value, fieldAddress);
    } else {
        Location indexLocation = loadIfNecessary(index);
        emitArrayStoreElementUnchecked(elementType, payloadGPR, indexLocation, value);
    }
}

void BBQJIT::emitArraySetUnchecked(TypeSignatureIndex typeIndex, Value arrayref, Value index, Value value)
{
    StorageType elementType = getArrayElementType(typeIndex);

    Location arrayLocation;
    if (arrayref.isPinned())
        arrayLocation = locationOf(arrayref);
    else
        arrayLocation = loadIfNecessary(arrayref);

    if (value.type() == TypeKind::V128 && !index.isConst()) {
        // Scaling the index for 16-byte elements needs a register besides the payload, and the index
        // operand can name a local, whose register is the local's storage. Move the payload out of
        // wasmScratchGPR so the scaled index can land there.
        ScratchScope<1, 0> scratches(*this, arrayLocation, locationOf(index), locationOf(value));
        emitArrayGetPayload(elementType, arrayLocation.asGPR(), scratches.gpr(0));
        Location indexLocation = loadIfNecessary(index);
        constexpr bool preserveIndex = true;
        emitArrayStoreElementUnchecked(elementType, scratches.gpr(0), indexLocation, value, preserveIndex);
    } else {
        emitArrayGetPayload(elementType, arrayLocation.asGPR(), wasmScratchGPR);
        emitArrayStoreElementUnchecked(elementType, wasmScratchGPR, index, value);
    }

    consume(index);
    consume(value);
}

[[nodiscard]] PartialResult BBQJIT::addArraySet(TypeSignatureIndex typeIndex, TypedExpression typedArray, ExpressionType index, ExpressionType value)
{
    auto arrayref = typedArray.value();
    if (arrayref.isConst()) {
        ASSERT(arrayref.asI64() == JSValue::encode(jsNull()));

        LOG_INSTRUCTION("ArraySet", typeIndex, arrayref, index, value);
        consume(index);
        consume(value);
        emitThrowException(ExceptionType::NullAccess);
        return { };
    }

    Location arrayLocation = loadIfNecessary(arrayref);
    if (typedArray.type().isNullable())
        emitThrowOnNullReferenceBeforeAccess(arrayLocation, JSWebAssemblyArray::offsetOfSize());

    ASSERT(index.type() == TypeKind::I32);
    if (index.isConst()) {
        m_jit.load32(MacroAssembler::Address(arrayLocation.asGPR(), JSWebAssemblyArray::offsetOfSize()), wasmScratchGPR);
        recordJumpToThrowException(ExceptionType::OutOfBoundsArraySet,
            m_jit.branch32(MacroAssembler::BelowOrEqual, wasmScratchGPR, TrustedImm32(index.asI32())));
    } else {
        Location indexLocation = loadIfNecessary(index);
        recordJumpToThrowException(ExceptionType::OutOfBoundsArraySet,
            m_jit.branch32(MacroAssembler::AboveOrEqual, indexLocation.asGPR(), MacroAssembler::Address(arrayLocation.asGPR(), JSWebAssemblyArray::offsetOfSize())));
        m_jit.zeroExtend32ToWord(indexLocation.asGPR(), indexLocation.asGPR());
    }

    bool needsWriteBarrier = isRefType(getArrayElementType(typeIndex).unpacked());
    if (needsWriteBarrier && value.isConst()) {
        ASSERT(!JSValue::decode(value.asI64()).isCell());
        needsWriteBarrier = false;
    }

    emitArraySetUnchecked(typeIndex, arrayref, index, value);

    if (needsWriteBarrier)
        emitWriteBarrier(arrayLocation.asGPR());
    consume(arrayref);

    LOG_INSTRUCTION("ArraySet", typeIndex, arrayref, index, value);
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addArrayLen(TypedExpression typedArray, ExpressionType& result)
{
    auto arrayref = typedArray.value();
    if (arrayref.isConst()) {
        ASSERT(arrayref.asI64() == JSValue::encode(jsNull()));
        emitThrowException(ExceptionType::NullAccess);
        result = Value::fromI32(0);
        LOG_INSTRUCTION("ArrayLen", arrayref, RESULT(result), "Exception");
        return { };
    }

    Location arrayLocation = loadIfNecessary(arrayref);
    consume(arrayref);
    if (typedArray.type().isNullable())
        emitThrowOnNullReferenceBeforeAccess(arrayLocation, JSWebAssemblyArray::offsetOfSize());

    result = topValue(TypeKind::I32);
    Location resultLocation = allocateWithHint(result, arrayLocation);
    m_jit.load32(MacroAssembler::Address(arrayLocation.asGPR(), JSWebAssemblyArray::offsetOfSize()), resultLocation.asGPR());

    LOG_INSTRUCTION("ArrayLen", arrayref, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addArrayFill(TypeSignatureIndex typeIndex, TypedExpression typedArray, ExpressionType offset, ExpressionType value, ExpressionType size)
{
    auto arrayref = typedArray.value();
    if (arrayref.isConst()) {
        ASSERT(arrayref.asI64() == JSValue::encode(jsNull()));

        LOG_INSTRUCTION("ArrayFill", typeIndex, arrayref, offset, value, size);

        consume(offset);
        consume(value);
        consume(size);
        emitThrowException(ExceptionType::NullAccess);
        return { };
    }

    StorageType elementType = getArrayElementType(typeIndex);
    {
        ScratchScope<1, 0> length(*this);
        emitGetArraySizeWithNullCheck(typedArray, length.gpr(0));
        emitArrayRangeCheck(length.gpr(0), offset, size, ExceptionType::OutOfBoundsArrayFill);
    }

    LOG_INSTRUCTION("ArrayFill", typeIndex, arrayref, offset, value, size);

    bool isEmptyRange = size.isConst() && !size.asI32();
    if (!isEmptyRange) {
        bool fillsVector = value.type() == TypeKind::V128;
        ASSERT_IMPLIES(fillsVector, !value.isConst());
        // Reinterpreting a float fill value as its bits flushes it, which has to happen on both edges
        // of the branch below, not just the one that calls.
        Value fillBits = fillsVector ? value : marshallToInt(value);

        // An empty range has nothing left to do once it is in bounds, and collection code fills empty
        // ranges constantly, so branch around the call. Both edges of that branch have to agree on
        // where every value lives, which is what the flush establishes.
        flushRegisters();

        Vector<Value, 8> arguments;
        JumpList isEmpty;
        {
            // emitCCall() cannot run with scratches held, so compute the arguments here and name the
            // registers they landed in once the scope has released them.
            ScratchScope<4, 0> scratches(*this);
            GPRReg payloadGPR = scratches.gpr(0);
            GPRReg countGPR = scratches.gpr(1);
            GPRReg valueGPR = scratches.gpr(2);
            GPRReg lane1GPR = scratches.gpr(3);

            emitZeroExtendI32(size, countGPR);
            if (!size.isConst())
                isEmpty.append(m_jit.branchTest32(ResultCondition::Zero, countGPR));

            emitArrayElementAddress(elementType, arrayref, offset, payloadGPR);

            Value payload = Value::pinned(TypeKind::I64, Location::fromGPR(payloadGPR));
            Value count = Value::pinned(TypeKind::I64, Location::fromGPR(countGPR));

            if (fillsVector) {
                // Read the lanes out of the slot the flush left them in; binding the vector to a
                // register here is something the branch's other edge would not have done.
                static_assert(tempSlotSize >= static_cast<int>(sizeof(v128_t)));
                ASSERT(locationOf(fillBits).isMemory());
                Address slot = locationOf(fillBits).asAddress();
                m_jit.load64(slot, valueGPR);
                m_jit.load64(slot.withOffset(sizeof(uint64_t)), lane1GPR);
                arguments = {
                    payload,
                    Value::pinned(TypeKind::I64, Location::fromGPR(valueGPR)),
                    Value::pinned(TypeKind::I64, Location::fromGPR(lane1GPR)),
                    count,
                };
            } else {
                emitMove(fillBits, Location::fromGPR(valueGPR));
                TypeKind valueType = elementType.elementSize() <= sizeof(uint32_t) ? TypeKind::I32 : TypeKind::I64;
                arguments = { payload, Value::pinned(valueType, Location::fromGPR(valueGPR)), count };
            }
        }

        if (fillsVector)
            emitCCall(&B3::operationMemoryFill128, arguments);
        else if (isRefType(elementType.unpacked())) {
            // A reference has to be stored whole or the concurrent collector could read a torn JSValue,
            // which a wider store does not promise.
            emitCCall(&B3::operationGCSafeMemoryFill64, arguments);

            // emitWriteBarrier() allocates its own scratches, so stage the cell somewhere they cannot take.
            emitMove(arrayref, Location::fromGPR(wasmScratchGPR));
            emitWriteBarrier(wasmScratchGPR);
        } else {
            switch (elementType.elementSize()) {
            case 1:
                emitCCall(&B3::operationMemoryFill8, arguments);
                break;
            case 2:
                emitCCall(&B3::operationMemoryFill16, arguments);
                break;
            case 4:
                emitCCall(&B3::operationMemoryFill32, arguments);
                break;
            case 8:
                emitCCall(&B3::operationMemoryFill64, arguments);
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        }

        isEmpty.link(m_jit);
    }

    consume(arrayref);
    consume(offset);
    consume(value);
    consume(size);

    return { };
}

bool BBQJIT::emitStructSet(GPRReg structGPR, const RTT& structType, uint32_t fieldIndex, Value value)
{
    unsigned fieldOffset = offsetOfField(structType, fieldIndex);
    RELEASE_ASSERT((std::numeric_limits<int32_t>::max() & fieldOffset) == fieldOffset);

    StorageType storageType = structType.field(fieldIndex).type;

    JIT_COMMENT(m_jit, "emitStructSet for ", fieldIndex, " (", storageType, ") in ", structType);
    emitMove(storageType, value, Address(structGPR, fieldOffset));

    if (value.isConst()) {
        ASSERT_IMPLIES(isRefType(storageType.unpacked()), !JSValue::decode(value.asI64()).isCell());
        return false;
    }

    consume(value);
    return isRefType(storageType.unpacked());
}

void BBQJIT::emitAllocateGCStructUninitialized(GPRReg resultGPR, TypeSignatureIndex typeIndex, GPRReg scratchGPR, GPRReg scratchGPR2)
{
    RELEASE_ASSERT(m_info.hasGCObjectTypes());
    JumpList slowPath;
    const RTT& rtt = m_info.rtt(typeIndex);
    ASSERT(rtt.kind() == RTTKind::Struct);
    MacroAssembler::Address allocatorBufferBase(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfAllocatorForGCObject(m_info, 0));
    MacroAssembler::Address structureIDAddress(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfGCObjectStructureID(m_info, typeIndex.rawIndex()));
    Location sizeLocation;

    size_t sizeInBytes = allocationSizeOfStruct(rtt);

    if (sizeInBytes <= MarkedSpace::largeCutoff) {
        size_t sizeClassIndex = MarkedSpace::sizeClassToIndex(sizeInBytes);
        m_jit.loadPtr(allocatorBufferBase.withOffset(sizeClassIndex * sizeof(Allocator)), scratchGPR2);
        JIT_COMMENT(m_jit, "Do struct allocation");
        m_jit.emitAllocateWithNonNullAllocator(resultGPR, allocatorOfSizeClass(sizeClassIndex), scratchGPR2, scratchGPR, slowPath, AssemblyHelpers::SlowAllocationResult::UndefinedBehavior);
        m_jit.load32(structureIDAddress, scratchGPR);
        m_jit.move(TrustedImm32(JSWebAssemblyStruct::typeInfoBlob().blob()), scratchGPR2);
        static_assert(JSCell::structureIDOffset() + sizeof(int32_t) == JSCell::indexingTypeAndMiscOffset());
        m_jit.storePair32(scratchGPR, scratchGPR2, MacroAssembler::Address(resultGPR, JSCell::structureIDOffset()));
        if (m_codeForImage)
            m_jit.store64(TrustedImm64(0), MacroAssembler::Address(resultGPR, JSWebAssemblyStruct::offsetOfData()));
    } else {
        // FIXME: emitCCall can't handle being passed a destination... which is why we just jump to the slow path here.
        slowPath.append(m_jit.jump());
    }

    JIT_COMMENT(m_jit, "Slow path return");
    MacroAssembler::Label done(m_jit);
    m_slowPaths.append({ origin(), WTF::move(slowPath), WTF::move(done), copyBindings(), [typeIndex, resultGPR](BBQJIT& bbq, CCallHelpers& jit) {
        jit.prepareWasmCallOperation(GPRInfo::wasmContextInstancePointer);
        jit.setupArguments<decltype(operationWasmStructNewEmpty)>(GPRInfo::wasmContextInstancePointer, TrustedImm32(typeIndex.rawIndex()));
        callOperation(jit, operationWasmStructNewEmpty);
        jit.move(GPRInfo::returnValueGPR, resultGPR);
        bbq.emitThrowOnNullReference(ExceptionType::BadStructNew, Location::fromGPR(resultGPR));
    }});
}

[[nodiscard]] PartialResult BBQJIT::addStructNewDefault(TypeSignatureIndex typeIndex, ExpressionType& result)
{
    const auto& structType = m_info.rtt(typeIndex);
    GPRReg resultGPR;
    {
        ScratchScope<2, 0> scratches(*this);
        resultGPR = scratches.gpr(0);
        GPRReg scratchGPR = scratches.gpr(1);
        emitAllocateGCStructUninitialized(resultGPR, typeIndex, wasmScratchGPR, scratchGPR);

        JIT_COMMENT(m_jit, "Struct allocation done, do initialization");

        bool needsWriteBarrier = false;
        for (StructFieldCount i = 0; i < structType.fieldCount(); ++i) {
            if (Wasm::isRefType(structType.field(i).type))
                needsWriteBarrier |= emitStructSet(resultGPR, structType, i, Value::fromRef(TypeKind::RefNull, JSValue::encode(jsNull())));
            else if (structType.field(i).type.unpacked().isV128()) {
                materializeVectorConstant(v128_t { }, Location::fromFPR(wasmScratchFPR));
                needsWriteBarrier |= emitStructSet(resultGPR, structType, i, Value::pinned(TypeKind::V128, Location::fromFPR(wasmScratchFPR)));
            } else
                needsWriteBarrier |= emitStructSet(resultGPR, structType, i, Value::fromI64(0));
        }
        // No write barrier is needed since the struct is not yet visible to the GC. The fields are
        // all constants, so emitStructSet doesn't ask for one anyway.
        ASSERT_UNUSED(needsWriteBarrier, !needsWriteBarrier);
        // Fence all initializing stores, including the cell header, before the struct becomes visible to the GC.
        emitMutatorFence();
    }

    result = topValue(TypeKind::Ref);
    bind(result, Location::fromGPR(resultGPR));

#if ASSERT_ENABLED
    auto debugStructType = &structType;
    probeDebug([=] (Probe::Context& context) {
        auto* structPtr = context.gpr<JSWebAssemblyStruct*>(resultGPR);
        for (unsigned i = 0; i < debugStructType->fieldCount(); ++i) {
            auto type = debugStructType->field(i).type.unpacked();
            if (type.kind() != TypeKind::V128)
                validateWasmValue(structPtr->get(i), type);
        }
    });
#endif

    LOG_INSTRUCTION("StructNewDefault", typeIndex, RESULT(result));

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addStructNew(TypeSignatureIndex typeIndex, ArgumentList& args, Value& result)
{
    const auto& structType = m_info.rtt(typeIndex);
    GPRReg resultGPR;
    {
        ScratchScope<2, 0> scratches(*this);
        resultGPR = scratches.gpr(0);
        GPRReg scratchGPR = scratches.gpr(1);
        emitAllocateGCStructUninitialized(resultGPR, typeIndex, wasmScratchGPR, scratchGPR);

        JIT_COMMENT(m_jit, "Struct allocation done, do initialization");

        bool needsWriteBarrier = false;
        for (uint32_t i = 0; i < args.size(); ++i)
            needsWriteBarrier |= emitStructSet(resultGPR, structType, i, args[i]);

        // No write barrier is needed since the struct is not yet visible to the GC.
        UNUSED_VARIABLE(needsWriteBarrier);
        // Fence all initializing stores, including the cell header, before the struct becomes visible to the GC.
        emitMutatorFence();
    }

    result = topValue(TypeKind::Ref);
    bind(result, Location::fromGPR(resultGPR));

#if ASSERT_ENABLED
    auto debugStructType = &structType;
    probeDebug([=] (Probe::Context& context) {
        auto* structPtr = context.gpr<JSWebAssemblyStruct*>(resultGPR);
        for (unsigned i = 0; i < debugStructType->fieldCount(); ++i) {
            auto type = debugStructType->field(i).type.unpacked();
            if (type.kind() != TypeKind::V128)
                validateWasmValue(structPtr->get(i), type);
        }
    });
#endif

    LOG_INSTRUCTION("StructNew", typeIndex, args, RESULT(result));

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addStructGet(ExtGCOpType structGetKind, TypedExpression typedStruct, const RTT& structType, uint32_t fieldIndex, Value& result)
{
    auto structValue = typedStruct.value();
    TypeKind resultKind = structType.field(fieldIndex).type.unpacked().kind();
    if (structValue.isConst()) {
        // This is the only constant struct currently possible.
        ASSERT(JSValue::decode(structValue.asRef()).isNull());
        emitThrowException(ExceptionType::NullAccess);
        result = topValue(resultKind);
        LOG_INSTRUCTION("StructGet", structValue, fieldIndex, "Exception");
        return { };
    }

    unsigned fieldOffset = offsetOfField(structType, fieldIndex);
    RELEASE_ASSERT((std::numeric_limits<int32_t>::max() & fieldOffset) == fieldOffset);

    Location structLocation = loadIfNecessary(structValue);
    if (typedStruct.type().isNullable())
        emitThrowOnNullReferenceBeforeAccess(structLocation, fieldOffset);

    // We're ok with reusing the struct value for our result since their live ranges don't overlap within a struct.get.
    consume(structValue);
    result = topValue(resultKind);
    Location resultLocation = allocate(result);

    JIT_COMMENT(m_jit, "emitStructGet for ", fieldIndex, " in ", structType);
    switch (result.type()) {
    case TypeKind::I32:
        if (structType.field(fieldIndex).type.is<PackedType>()) {
            switch (structType.field(fieldIndex).type.as<PackedType>()) {
            case PackedType::I8:
                m_jit.load8(MacroAssembler::Address(structLocation.asGPR(), fieldOffset), resultLocation.asGPR());
                break;
            case PackedType::I16:
                m_jit.load16(MacroAssembler::Address(structLocation.asGPR(), fieldOffset), resultLocation.asGPR());
                break;
            }
            switch (structGetKind) {
            case ExtGCOpType::StructGetU:
                LOG_INSTRUCTION("StructGetU", structValue, fieldIndex, RESULT(result));
                return { };
            case ExtGCOpType::StructGetS: {
                uint8_t bitShift = (sizeof(uint32_t) - structType.field(fieldIndex).type.elementSize()) * 8;
                m_jit.lshift32(TrustedImm32(bitShift), resultLocation.asGPR());
                m_jit.rshift32(TrustedImm32(bitShift), resultLocation.asGPR());
                LOG_INSTRUCTION("StructGetS", structValue, fieldIndex, RESULT(result));
                return { };
            }
            default:
                RELEASE_ASSERT_NOT_REACHED();
                return { };
            }
        }
        m_jit.load32(MacroAssembler::Address(structLocation.asGPR(), fieldOffset), resultLocation.asGPR());
        break;
    case TypeKind::I64:
        m_jit.load64(MacroAssembler::Address(structLocation.asGPR(), fieldOffset), resultLocation.asGPR());
        break;
    case TypeKind::F32:
        m_jit.loadFloat(MacroAssembler::Address(structLocation.asGPR(), fieldOffset), resultLocation.asFPR());
        break;
    case TypeKind::F64:
        m_jit.loadDouble(MacroAssembler::Address(structLocation.asGPR(), fieldOffset), resultLocation.asFPR());
        break;
    case TypeKind::V128:
        m_jit.loadVector(MacroAssembler::Address(structLocation.asGPR(), fieldOffset), resultLocation.asFPR());
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
        break;
    }

#if ASSERT_ENABLED
    if (isRefType(structType.field(fieldIndex).type.unpacked())) {
        auto resultGPR = resultLocation.asGPR();
        auto debugStructType = &structType;
        probeDebug([=] (Probe::Context& context) {
            auto type = debugStructType->field(fieldIndex).type.unpacked();
            validateWasmValue(context.gpr<uint64_t>(resultGPR), type);
        });
    }
#endif

    LOG_INSTRUCTION("StructGet", structValue, fieldIndex, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addStructSet(TypedExpression typedStruct, const RTT& structRTT, uint32_t fieldIndex, Value value)
{
    auto structValue = typedStruct.value();
    if (structValue.isConst()) {
        // This is the only constant struct currently possible.
        ASSERT(JSValue::decode(structValue.asRef()).isNull());

        LOG_INSTRUCTION("StructSet", structValue, fieldIndex, value, "Exception");
        consume(value);
        emitThrowException(ExceptionType::NullAccess);
        return { };
    }

    unsigned fieldOffset = offsetOfField(structRTT, fieldIndex);
    RELEASE_ASSERT((std::numeric_limits<int32_t>::max() & fieldOffset) == fieldOffset);

    Location structLocation = loadIfNecessary(structValue);
    if (typedStruct.type().isNullable())
        emitThrowOnNullReferenceBeforeAccess(structLocation, fieldOffset);

    bool needsWriteBarrier = emitStructSet(structLocation.asGPR(), structRTT, fieldIndex, value);
    if (needsWriteBarrier)
        emitWriteBarrier(structLocation.asGPR());

    LOG_INSTRUCTION("StructSet", structValue, fieldIndex, value);

    consume(structValue);

    return { };
}

void BBQJIT::emitRefTestOrCast(CastKind castKind, const TypedExpression& typedValue, GPRReg valueGPR, bool allowNull, int32_t toHeapType, JumpList& failureCases)
{
    auto castAccessOffset = [&] -> std::optional<ptrdiff_t> {
        if (castKind == CastKind::Test)
            return std::nullopt;

        if (allowNull)
            return std::nullopt;

        if (!isTypeIndexHeapType(toHeapType))
            return std::nullopt;

        Ref targetRTT = m_info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(toHeapType));
        if (targetRTT->kind() == Wasm::RTTKind::Function)
            return WebAssemblyFunctionBase::offsetOfRTT();

        if (!typedValue.type().definitelyIsCellOrNull())
            return std::nullopt;

        if (!typedValue.type().definitelyIsWasmGCObjectOrNull())
            return JSCell::typeInfoTypeOffset();
        return JSCell::structureIDOffset();
    };

    JumpList doneCases;
    if (typedValue.type().isNullable()) {
        if (auto offset = castAccessOffset(); offset && faultHandlerCatchesNullAt(offset.value())) {
            // The cast below dereferences the reference at this offset, so a null lands in the
            // guard region and the fault handler turns it into a trap. Without the handler
            // installed there is nothing to catch it, so the check must be emitted.
        } else {
            if (allowNull)
                doneCases.append(m_jit.branchIfNull(valueGPR));
            else if (m_codeForImage && castKind == CastKind::Cast && isTypeIndexHeapType(toHeapType)) {
                // The trap that the fault handler raises, and the interpreter: the flavors of a function differ in nothing that a program sees.
                recordJumpToThrowException(ExceptionType::NullAccess, m_jit.branchIfNull(valueGPR));
            } else
                failureCases.append(m_jit.branchIfNull(valueGPR));
        }
    }

    if (!isTypeIndexHeapType(toHeapType)) {
        switch (static_cast<TypeKind>(toHeapType)) {
        case Wasm::TypeKind::Funcref:
        case Wasm::TypeKind::Externref:
        case Wasm::TypeKind::Anyref:
        case Wasm::TypeKind::Exnref:
            // Casts to these types cannot fail as they are the top types of their respective hierarchies, and static type-checking does not allow cross-hierarchy casts.
            break;
        case Wasm::TypeKind::Noneref:
        case Wasm::TypeKind::Nofuncref:
        case Wasm::TypeKind::Noexternref:
        case Wasm::TypeKind::Noexnref:
            // Casts to any bottom type should always fail.
            failureCases.append(m_jit.jump());
            break;
        case Wasm::TypeKind::Eqref: {
            auto checkObjectCase = m_jit.branchIfNotInt32(valueGPR, DoNotHaveTagRegisters);
            failureCases.append(m_jit.branch32(CCallHelpers::GreaterThan, valueGPR, TrustedImm32(Wasm::maxI31ref)));
            failureCases.append(m_jit.branch32(CCallHelpers::LessThan, valueGPR, TrustedImm32(Wasm::minI31ref)));
            doneCases.append(m_jit.jump());

            checkObjectCase.link(m_jit);
            if (!typedValue.type().definitelyIsCellOrNull())
                failureCases.append(m_jit.branchIfNotCell(valueGPR, DoNotHaveTagRegisters));
            if (!typedValue.type().definitelyIsWasmGCObjectOrNull())
                failureCases.append(m_jit.branchIfNotType(valueGPR, JSType::WebAssemblyGCObjectType));
            break;
        }
        case Wasm::TypeKind::I31ref: {
            failureCases.append(m_jit.branchIfNotInt32(valueGPR, DoNotHaveTagRegisters));
            failureCases.append(m_jit.branch32(CCallHelpers::GreaterThan, valueGPR, TrustedImm32(Wasm::maxI31ref)));
            failureCases.append(m_jit.branch32(CCallHelpers::LessThan, valueGPR, TrustedImm32(Wasm::minI31ref)));
            break;
        }
        case Wasm::TypeKind::Arrayref:
        case Wasm::TypeKind::Structref: {
            if (!typedValue.type().definitelyIsCellOrNull())
                failureCases.append(m_jit.branchIfNotCell(valueGPR, DoNotHaveTagRegisters));
            if (!typedValue.type().definitelyIsWasmGCObjectOrNull())
                failureCases.append(m_jit.branchIfNotType(valueGPR, JSType::WebAssemblyGCObjectType));
            emitLoadStructure(valueGPR, wasmScratchGPR);
            m_jit.loadPtr(Address(wasmScratchGPR, WebAssemblyGCStructure::offsetOfRTT()), wasmScratchGPR);
            failureCases.append(m_jit.branch8(CCallHelpers::NotEqual, Address(wasmScratchGPR, RTT::offsetOfKind()), TrustedImm32(static_cast<int32_t>(static_cast<TypeKind>(toHeapType) == Wasm::TypeKind::Arrayref ? RTTKind::Array : RTTKind::Struct))));
            break;
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
    } else {
        ([&] {
            Ref targetRTT = m_info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(toHeapType));
            if (targetRTT->kind() == Wasm::RTTKind::Function)
                m_jit.loadPtr(Address(valueGPR, WebAssemblyFunctionBase::offsetOfRTT()), wasmScratchGPR);
            else {
                // The cell check is only needed for non-functions, as the typechecker does not allow non-Cell values for funcref casts.
                if (!typedValue.type().definitelyIsCellOrNull())
                    failureCases.append(m_jit.branchIfNotCell(valueGPR, DoNotHaveTagRegisters));
                if (!typedValue.type().definitelyIsWasmGCObjectOrNull())
                    failureCases.append(m_jit.branchIfNotType(valueGPR, JSType::WebAssemblyGCObjectType));

                if (targetRTT->isFinalType()) {
                    m_jit.load32(Address(valueGPR, JSCell::structureIDOffset()), wasmScratchGPR);
                    failureCases.append(m_jit.branch32(CCallHelpers::NotEqual, wasmScratchGPR, Address(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfGCObjectStructureID(m_info, toHeapType))));
                    return;
                }

                emitLoadStructure(valueGPR, wasmScratchGPR);
                if (targetRTT->displaySizeExcludingThis() < WebAssemblyGCStructure::inlinedDisplaySize) {
                    m_jit.load32(Address(wasmScratchGPR, WebAssemblyGCStructure::offsetOfInlinedDisplay() + targetRTT->displaySizeExcludingThis() * sizeof(WriteBarrierStructureID)), wasmScratchGPR);
                    failureCases.append(m_jit.branch32(CCallHelpers::NotEqual, wasmScratchGPR, Address(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfGCObjectStructureID(m_info, toHeapType))));
                    return;
                }

                m_jit.loadPtr(Address(wasmScratchGPR, WebAssemblyGCStructure::offsetOfRTT()), wasmScratchGPR);
            }

            if (targetRTT->isFinalType()) {
                // If signature is final type and pointer equality failed, this value must not be a subtype.
                failureCases.append(branchRTT(CCallHelpers::NotEqual, wasmScratchGPR, targetRTT.get()));
            } else {
                doneCases.append(branchRTT(CCallHelpers::Equal, wasmScratchGPR, targetRTT.get()));
                if (targetRTT->displaySizeExcludingThis() >= RTT::inlinedDisplaySize)
                    failureCases.append(m_jit.branch32(CCallHelpers::BelowOrEqual, Address(wasmScratchGPR, RTT::offsetOfDisplaySizeExcludingThis()), TrustedImm32(targetRTT->displaySizeExcludingThis())));
                failureCases.append(branchRTT(CCallHelpers::NotEqual, Address(wasmScratchGPR, (RTT::offsetOfData() + targetRTT->displaySizeExcludingThis() * sizeof(RefPtr<const RTT>))), targetRTT.get()));
            }
        }());
    }

    doneCases.link(m_jit);
}

[[nodiscard]] PartialResult BBQJIT::addRefCast(TypedExpression typedValue, bool allowNull, int32_t toHeapType, ExpressionType& result)
{
    auto value = typedValue.value();
    Location valueLocation;
    if (value.isConst()) {
        valueLocation = Location::fromGPR(wasmScratchGPR);
        emitMoveConst(value, valueLocation);
    } else
        valueLocation = loadIfNecessary(value);
    ASSERT(valueLocation.isGPR());
    consume(value);

    result = topValue(TypeKind::Ref);
    Location resultLocation = allocate(result);

    JumpList failureCases;
    emitRefTestOrCast(CastKind::Cast, typedValue, valueLocation.asGPR(), allowNull, toHeapType, failureCases);
    recordJumpToThrowException(ExceptionType::CastFailure, failureCases);
    emitMove(TypeKind::Ref, valueLocation, resultLocation);

    LOG_INSTRUCTION("RefCast", value, allowNull, toHeapType, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addRefTest(TypedExpression typedValue, bool allowNull, int32_t toHeapType, bool shouldNegate, ExpressionType& result)
{
    auto value = typedValue.value();
    Location valueLocation;
    if (value.isConst()) {
        valueLocation = Location::fromGPR(wasmScratchGPR);
        emitMoveConst(value, valueLocation);
    } else
        valueLocation = loadIfNecessary(value);
    ASSERT(valueLocation.isGPR());
    consume(value);

    result = topValue(TypeKind::I32);
    Location resultLocation = allocate(result);

    JumpList doneCases;
    JumpList failureCases;

    emitRefTestOrCast(CastKind::Test, typedValue, valueLocation.asGPR(), allowNull, toHeapType, failureCases);
    emitMoveConst(Value::fromI32(shouldNegate ? 0 : 1), resultLocation);
    doneCases.append(m_jit.jump());

    failureCases.link(m_jit);
    emitMoveConst(Value::fromI32(shouldNegate ? 1 : 0), resultLocation);

    doneCases.link(m_jit);

    LOG_INSTRUCTION("RefTest", value, allowNull, toHeapType, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addI64Add(Value lhs, Value rhs, Value& result)
{
    EMIT_BINARY(
        "I64Add", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() + rhs.asI64())),
        BLOCK(
            m_jit.add64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (isRepresentableAs<int32_t>(ImmHelpers::imm(lhs, rhs).asI64())) [[likely]]
                m_jit.add64(TrustedImm32(ImmHelpers::imm(lhs, rhs).asI64()), ImmHelpers::regLocation(lhsLocation, rhsLocation).asGPR(), resultLocation.asGPR());
            else {
                m_jit.move(ImmHelpers::regLocation(lhsLocation, rhsLocation).asGPR(), resultLocation.asGPR());
                m_jit.add64(Imm64(ImmHelpers::imm(lhs, rhs).asI64()), resultLocation.asGPR());
            }
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Sub(Value lhs, Value rhs, Value& result)
{
    EMIT_BINARY(
        "I64Sub", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() - rhs.asI64())),
        BLOCK(
            m_jit.sub64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (rhs.isConst()) {
                m_jit.sub64(ImmHelpers::regLocation(lhsLocation, rhsLocation).asGPR(), Imm64(ImmHelpers::imm(lhs, rhs).asI64()), resultLocation.asGPR());
            } else {
                emitMoveConst(lhs, Location::fromGPR(wasmScratchGPR));
                m_jit.sub64(wasmScratchGPR, rhsLocation.asGPR(), resultLocation.asGPR());
            }
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Mul(Value lhs, Value rhs, Value& result)
{
    EMIT_BINARY(
        "I64Mul", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() * rhs.asI64())),
        BLOCK(
            m_jit.mul64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            ImmHelpers::immLocation(lhsLocation, rhsLocation) = Location::fromGPR(wasmScratchGPR);
            emitMoveConst(ImmHelpers::imm(lhs, rhs), Location::fromGPR(wasmScratchGPR));
            m_jit.mul64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        )
    );
}

// Wide Arithmetic

[[nodiscard]] PartialResult BBQJIT::addI64Add128(Value lhsLo, Value lhsHi, Value rhsLo, Value rhsHi, Value& resultLo, Value& resultHi)
{
    std::optional<ScratchScope<1, 0>> lhsLoScratch, lhsHiScratch, rhsLoScratch, rhsHiScratch;
    Location lhsLoLocation = materializeToGPR(lhsLo, lhsLoScratch);
    Location lhsHiLocation = materializeToGPR(lhsHi, lhsHiScratch);
    Location rhsLoLocation = materializeToGPR(rhsLo, rhsLoScratch);
    Location rhsHiLocation = materializeToGPR(rhsHi, rhsHiScratch);
    consume(lhsLo);
    consume(lhsHi);
    consume(rhsLo);
    consume(rhsHi);

    resultLo = topValue(TypeKind::I64);
    resultHi = topValue(TypeKind::I64, 1);
    Location resultLoLocation = allocate(resultLo);
    Location resultHiLocation = allocate(resultHi);

    LOG_INSTRUCTION("I64Add128", lhsLo, lhsLoLocation, lhsHi, lhsHiLocation, rhsLo, rhsLoLocation, rhsHi, rhsHiLocation, RESULT(resultLo), RESULT(resultHi));

    if (resultLoLocation.asGPR() == lhsHiLocation.asGPR()) {
        m_jit.move(lhsHiLocation.asGPR(), wasmScratchGPR);
        lhsHiLocation = Location::fromGPR(wasmScratchGPR);
    } else if (resultLoLocation.asGPR() == rhsHiLocation.asGPR()) {
        m_jit.move(rhsHiLocation.asGPR(), wasmScratchGPR);
        rhsHiLocation = Location::fromGPR(wasmScratchGPR);
    }

#if CPU(X86_64)
    if (resultLoLocation.asGPR() == rhsLoLocation.asGPR())
        m_jit.add64(lhsLoLocation.asGPR(), resultLoLocation.asGPR());
    else {
        m_jit.move(lhsLoLocation.asGPR(), resultLoLocation.asGPR());
        m_jit.add64(rhsLoLocation.asGPR(), resultLoLocation.asGPR());
    }
    if (resultHiLocation.asGPR() == rhsHiLocation.asGPR())
        m_jit.addCarry64(lhsHiLocation.asGPR(), resultHiLocation.asGPR());
    else {
        m_jit.move(lhsHiLocation.asGPR(), resultHiLocation.asGPR());
        m_jit.addCarry64(rhsHiLocation.asGPR(), resultHiLocation.asGPR());
    }
#elif CPU(ARM64)
    m_jit.add64AndSetFlags(lhsLoLocation.asGPR(), rhsLoLocation.asGPR(), resultLoLocation.asGPR());
    m_jit.addCarry64(lhsHiLocation.asGPR(), rhsHiLocation.asGPR(), resultHiLocation.asGPR());
#endif

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addI64Sub128(Value lhsLo, Value lhsHi, Value rhsLo, Value rhsHi, Value& resultLo, Value& resultHi)
{
    std::optional<ScratchScope<1, 0>> lhsLoScratch, lhsHiScratch, rhsLoScratch, rhsHiScratch;
    Location lhsLoLocation = materializeToGPR(lhsLo, lhsLoScratch);
    Location lhsHiLocation = materializeToGPR(lhsHi, lhsHiScratch);
    Location rhsLoLocation = materializeToGPR(rhsLo, rhsLoScratch);
    Location rhsHiLocation = materializeToGPR(rhsHi, rhsHiScratch);
    consume(lhsLo);
    consume(lhsHi);
    consume(rhsLo);
    consume(rhsHi);

    resultLo = topValue(TypeKind::I64);
    resultHi = topValue(TypeKind::I64, 1);
    Location resultLoLocation = allocate(resultLo);
    Location resultHiLocation = allocate(resultHi);

    LOG_INSTRUCTION("I64Sub128", lhsLo, lhsLoLocation, lhsHi, lhsHiLocation, rhsLo, rhsLoLocation, rhsHi, rhsHiLocation, RESULT(resultLo), RESULT(resultHi));

    if (resultLoLocation.asGPR() == lhsHiLocation.asGPR()) {
        m_jit.move(lhsHiLocation.asGPR(), wasmScratchGPR);
        lhsHiLocation = Location::fromGPR(wasmScratchGPR);
    } else if (resultLoLocation.asGPR() == rhsHiLocation.asGPR()) {
        m_jit.move(rhsHiLocation.asGPR(), wasmScratchGPR);
        rhsHiLocation = Location::fromGPR(wasmScratchGPR);
    }

#if CPU(X86_64)
    if (resultLoLocation.asGPR() == rhsLoLocation.asGPR()) {
        m_jit.move(lhsLoLocation.asGPR(), wasmScratchGPR);
        m_jit.sub64(rhsLoLocation.asGPR(), wasmScratchGPR);
        m_jit.move(wasmScratchGPR, resultLoLocation.asGPR());
    } else {
        m_jit.move(lhsLoLocation.asGPR(), resultLoLocation.asGPR());
        m_jit.sub64(rhsLoLocation.asGPR(), resultLoLocation.asGPR());
    }
    if (resultHiLocation.asGPR() == rhsHiLocation.asGPR()) {
        m_jit.move(lhsHiLocation.asGPR(), wasmScratchGPR);
        m_jit.subBorrow64(rhsHiLocation.asGPR(), wasmScratchGPR);
        m_jit.move(wasmScratchGPR, resultHiLocation.asGPR());
    } else {
        m_jit.move(lhsHiLocation.asGPR(), resultHiLocation.asGPR());
        m_jit.subBorrow64(rhsHiLocation.asGPR(), resultHiLocation.asGPR());
    }
#elif CPU(ARM64)
    m_jit.sub64AndSetFlags(lhsLoLocation.asGPR(), rhsLoLocation.asGPR(), resultLoLocation.asGPR());
    m_jit.subBorrow64(lhsHiLocation.asGPR(), rhsHiLocation.asGPR(), resultHiLocation.asGPR());
#endif

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addI64MulWideU(Value lhs, Value rhs, Value& resultLo, Value& resultHi)
{
    PREPARE_FOR_MOD_OR_DIV;

    std::optional<ScratchScope<1, 0>> lhsScratch, rhsScratch;
    Location lhsLocation = materializeToGPR(lhs, lhsScratch);
    Location rhsLocation = materializeToGPR(rhs, rhsScratch);
    consume(lhs);
    consume(rhs);

    resultLo = topValue(TypeKind::I64);
    resultHi = topValue(TypeKind::I64, 1);
    Location resultLoLocation = allocate(resultLo);
    Location resultHiLocation = allocate(resultHi);

    LOG_INSTRUCTION("I64MulWideU", lhs, lhsLocation, rhs, rhsLocation, RESULT(resultLo), RESULT(resultHi));

#if CPU(X86_64)
    // x86 mul: rax * src -> rdx:rax
    if (rhsLocation.asGPR() == X86Registers::eax)
        std::swap(lhsLocation, rhsLocation);
    m_jit.move(lhsLocation.asGPR(), X86Registers::eax);
    m_jit.x86UMulHigh64(rhsLocation.asGPR(), X86Registers::eax, X86Registers::edx);
    m_jit.move(X86Registers::eax, resultLoLocation.asGPR());
    m_jit.move(X86Registers::edx, resultHiLocation.asGPR());
#elif CPU(ARM64)
    if (resultHiLocation.asGPR() == lhsLocation.asGPR()) {
        m_jit.move(lhsLocation.asGPR(), wasmScratchGPR);
        m_jit.uMulHigh64(wasmScratchGPR, rhsLocation.asGPR(), resultHiLocation.asGPR());
        m_jit.mul64(wasmScratchGPR, rhsLocation.asGPR(), resultLoLocation.asGPR());
    } else if (resultHiLocation.asGPR() == rhsLocation.asGPR()) {
        m_jit.move(rhsLocation.asGPR(), wasmScratchGPR);
        m_jit.uMulHigh64(lhsLocation.asGPR(), wasmScratchGPR, resultHiLocation.asGPR());
        m_jit.mul64(lhsLocation.asGPR(), wasmScratchGPR, resultLoLocation.asGPR());
    } else {
        m_jit.uMulHigh64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultHiLocation.asGPR());
        m_jit.mul64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLoLocation.asGPR());
    }
#endif

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addI64MulWideS(Value lhs, Value rhs, Value& resultLo, Value& resultHi)
{
    PREPARE_FOR_MOD_OR_DIV;

    std::optional<ScratchScope<1, 0>> lhsScratch, rhsScratch;
    Location lhsLocation = materializeToGPR(lhs, lhsScratch);
    Location rhsLocation = materializeToGPR(rhs, rhsScratch);
    consume(lhs);
    consume(rhs);

    resultLo = topValue(TypeKind::I64);
    resultHi = topValue(TypeKind::I64, 1);
    Location resultLoLocation = allocate(resultLo);
    Location resultHiLocation = allocate(resultHi);

    LOG_INSTRUCTION("I64MulWideS", lhs, lhsLocation, rhs, rhsLocation, RESULT(resultLo), RESULT(resultHi));

#if CPU(X86_64)
    // x86 imul: rax * src -> rdx:rax (signed)
    if (rhsLocation.asGPR() == X86Registers::eax)
        std::swap(lhsLocation, rhsLocation);
    m_jit.move(lhsLocation.asGPR(), X86Registers::eax);
    m_jit.x86MulHigh64(rhsLocation.asGPR(), X86Registers::eax, X86Registers::edx);
    m_jit.move(X86Registers::eax, resultLoLocation.asGPR());
    m_jit.move(X86Registers::edx, resultHiLocation.asGPR());
#elif CPU(ARM64)
    if (resultHiLocation.asGPR() == lhsLocation.asGPR()) {
        m_jit.move(lhsLocation.asGPR(), wasmScratchGPR);
        m_jit.mulHigh64(wasmScratchGPR, rhsLocation.asGPR(), resultHiLocation.asGPR());
        m_jit.mul64(wasmScratchGPR, rhsLocation.asGPR(), resultLoLocation.asGPR());
    } else if (resultHiLocation.asGPR() == rhsLocation.asGPR()) {
        m_jit.move(rhsLocation.asGPR(), wasmScratchGPR);
        m_jit.mulHigh64(lhsLocation.asGPR(), wasmScratchGPR, resultHiLocation.asGPR());
        m_jit.mul64(lhsLocation.asGPR(), wasmScratchGPR, resultLoLocation.asGPR());
    } else {
        m_jit.mulHigh64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultHiLocation.asGPR());
        m_jit.mul64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLoLocation.asGPR());
    }
#endif

    return { };
}

void BBQJIT::emitThrowOnNullReference(ExceptionType type, Location ref)
{
    recordJumpToThrowException(type, m_jit.branchIfNull(ref.asGPR()));
}

void BBQJIT::emitThrowOnNullReferenceBeforeAccess(Location ref, ptrdiff_t offset)
{
    if (faultHandlerCatchesNullAt(offset))
        return;
    emitThrowOnNullReference(ExceptionType::NullAccess, ref);
}

[[nodiscard]] PartialResult BBQJIT::addI64And(Value lhs, Value rhs, Value& result)
{
    EMIT_BINARY(
        "I64And", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() & rhs.asI64())),
        BLOCK(
            m_jit.and64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            m_jit.and64(Imm64(ImmHelpers::imm(lhs, rhs).asI64()), ImmHelpers::regLocation(lhsLocation, rhsLocation).asGPR(), resultLocation.asGPR());
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Xor(Value lhs, Value rhs, Value& result)
{
    EMIT_BINARY(
        "I64Xor", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() ^ rhs.asI64())),
        BLOCK(
            m_jit.xor64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            m_jit.xor64(Imm64(ImmHelpers::imm(lhs, rhs).asI64()), ImmHelpers::regLocation(lhsLocation, rhsLocation).asGPR(), resultLocation.asGPR());
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Or(Value lhs, Value rhs, Value& result)
{
    EMIT_BINARY(
        "I64Or", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() | rhs.asI64())),
        BLOCK(
            m_jit.or64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            m_jit.or64(Imm64(ImmHelpers::imm(lhs, rhs).asI64()), ImmHelpers::regLocation(lhsLocation, rhsLocation).asGPR(), resultLocation.asGPR());
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Shl(Value lhs, Value rhs, Value& result)
{
    PREPARE_FOR_SHIFT;
    EMIT_BINARY(
        "I64Shl", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() << (rhs.asI64() & 63))),
        BLOCK(
            moveShiftAmountIfNecessary(rhsLocation);
            m_jit.lshift64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (rhs.isConst())
                m_jit.lshift64(lhsLocation.asGPR(), TrustedImm32(rhs.asI64()), resultLocation.asGPR());
            else {
                moveShiftAmountIfNecessary(rhsLocation);
                emitMoveConst(lhs, lhsLocation = Location::fromGPR(wasmScratchGPR));
                m_jit.lshift64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
            }
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64ShrS(Value lhs, Value rhs, Value& result)
{
    PREPARE_FOR_SHIFT;
    EMIT_BINARY(
        "I64ShrS", TypeKind::I64,
        BLOCK(Value::fromI64(lhs.asI64() >> (rhs.asI64() & 63))),
        BLOCK(
            moveShiftAmountIfNecessary(rhsLocation);
            m_jit.rshift64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (rhs.isConst())
                m_jit.rshift64(lhsLocation.asGPR(), TrustedImm32(rhs.asI64()), resultLocation.asGPR());
            else {
                moveShiftAmountIfNecessary(rhsLocation);
                emitMoveConst(lhs, lhsLocation = Location::fromGPR(wasmScratchGPR));
                m_jit.rshift64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
            }
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64ShrU(Value lhs, Value rhs, Value& result)
{
    PREPARE_FOR_SHIFT;
    EMIT_BINARY(
        "I64ShrU", TypeKind::I64,
        BLOCK(Value::fromI64(static_cast<int64_t>(static_cast<uint64_t>(lhs.asI64()) >> (rhs.asI64() & 63)))),
        BLOCK(
            moveShiftAmountIfNecessary(rhsLocation);
            m_jit.urshift64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (rhs.isConst())
                m_jit.urshift64(lhsLocation.asGPR(), TrustedImm32(rhs.asI64()), resultLocation.asGPR());
            else {
                moveShiftAmountIfNecessary(rhsLocation);
                emitMoveConst(lhs, lhsLocation = Location::fromGPR(wasmScratchGPR));
                m_jit.urshift64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
            }
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Rotl(Value lhs, Value rhs, Value& result)
{
    PREPARE_FOR_SHIFT;
    EMIT_BINARY(
        "I64Rotl", TypeKind::I64,
        BLOCK(Value::fromI64(B3::rotateLeft(lhs.asI64(), rhs.asI64()))),
#if CPU(X86_64)
        BLOCK(
            moveShiftAmountIfNecessary(rhsLocation);
            m_jit.rotateLeft64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (rhs.isConst())
                m_jit.rotateLeft64(lhsLocation.asGPR(), TrustedImm32(rhs.asI32()), resultLocation.asGPR());
            else {
                moveShiftAmountIfNecessary(rhsLocation);
                emitMoveConst(lhs, resultLocation);
                m_jit.rotateLeft64(resultLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
            }
        )
#else
        BLOCK(
            moveShiftAmountIfNecessary(rhsLocation);
            m_jit.neg64(rhsLocation.asGPR(), wasmScratchGPR);
            m_jit.rotateRight64(lhsLocation.asGPR(), wasmScratchGPR, resultLocation.asGPR());
        ),
        BLOCK(
            if (rhs.isConst())
                m_jit.rotateRight64(lhsLocation.asGPR(), TrustedImm32(-rhs.asI64()), resultLocation.asGPR());
            else {
                moveShiftAmountIfNecessary(rhsLocation);
                m_jit.neg64(rhsLocation.asGPR(), wasmScratchGPR);
                emitMoveConst(lhs, resultLocation);
                m_jit.rotateRight64(resultLocation.asGPR(), wasmScratchGPR, resultLocation.asGPR());
            }
        )
#endif
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Rotr(Value lhs, Value rhs, Value& result)
{
    PREPARE_FOR_SHIFT;
    EMIT_BINARY(
        "I64Rotr", TypeKind::I64,
        BLOCK(Value::fromI64(B3::rotateRight(lhs.asI64(), rhs.asI64()))),
        BLOCK(
            moveShiftAmountIfNecessary(rhsLocation);
            m_jit.rotateRight64(lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (rhs.isConst())
                m_jit.rotateRight64(lhsLocation.asGPR(), TrustedImm32(rhs.asI64()), resultLocation.asGPR());
            else {
                moveShiftAmountIfNecessary(rhsLocation);
                emitMoveConst(lhs, Location::fromGPR(wasmScratchGPR));
                m_jit.rotateRight64(wasmScratchGPR, rhsLocation.asGPR(), resultLocation.asGPR());
            }
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Clz(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64Clz", TypeKind::I64,
        BLOCK(Value::fromI64(WTF::clz(operand.asI64()))),
        BLOCK(
            m_jit.countLeadingZeros64(operandLocation.asGPR(), resultLocation.asGPR());
        )
    );
}

[[nodiscard]] PartialResult BBQJIT::addI64Ctz(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64Ctz", TypeKind::I64,
        BLOCK(Value::fromI64(WTF::ctz(operand.asI64()))),
        BLOCK(
            m_jit.countTrailingZeros64(operandLocation.asGPR(), resultLocation.asGPR());
        )
    );
}

PartialResult BBQJIT::emitCompareI64(const char* opcode, Value& lhs, Value& rhs, Value& result, RelationalCondition condition, bool (*comparator)(int64_t lhs, int64_t rhs))
{
    EMIT_BINARY(
        opcode, TypeKind::I32,
        BLOCK(Value::fromI32(static_cast<int32_t>(comparator(lhs.asI64(), rhs.asI64())))),
        BLOCK(
            m_jit.compare64(condition, lhsLocation.asGPR(), rhsLocation.asGPR(), resultLocation.asGPR());
        ),
        BLOCK(
            if (lhs.isConst())
                m_jit.compare64(condition, Imm64(lhs.asI64()), rhsLocation.asGPR(), resultLocation.asGPR());
            else
                m_jit.compare64(condition, lhsLocation.asGPR(), Imm64(rhs.asI64()), resultLocation.asGPR());
        )
    )
}

PartialResult BBQJIT::addI32WrapI64(Value operand, Value& result)
{
    EMIT_UNARY(
        "I32WrapI64", TypeKind::I32,
        BLOCK(Value::fromI32(static_cast<int32_t>(operand.asI64()))),
        BLOCK(
            m_jit.zeroExtend32ToWord(operandLocation.asGPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addI64Extend8S(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64Extend8S", TypeKind::I64,
        BLOCK(Value::fromI64(static_cast<int64_t>(static_cast<int8_t>(operand.asI64())))),
        BLOCK(
            m_jit.signExtend8To64(operandLocation.asGPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addI64Extend16S(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64Extend16S", TypeKind::I64,
        BLOCK(Value::fromI64(static_cast<int64_t>(static_cast<int16_t>(operand.asI64())))),
        BLOCK(
            m_jit.signExtend16To64(operandLocation.asGPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addI64Extend32S(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64Extend32S", TypeKind::I64,
        BLOCK(Value::fromI64(static_cast<int64_t>(static_cast<int32_t>(operand.asI64())))),
        BLOCK(
            m_jit.signExtend32To64(operandLocation.asGPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addI64ExtendSI32(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64ExtendSI32", TypeKind::I64,
        BLOCK(Value::fromI64(static_cast<int64_t>(operand.asI32()))),
        BLOCK(
            m_jit.signExtend32To64(operandLocation.asGPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addI64ExtendUI32(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64ExtendUI32", TypeKind::I64,
        BLOCK(Value::fromI64(static_cast<uint64_t>(static_cast<uint32_t>(operand.asI32())))),
        BLOCK(
            m_jit.zeroExtend32ToWord(operandLocation.asGPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addI64Eqz(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64Eqz", TypeKind::I32,
        BLOCK(Value::fromI32(!operand.asI64())),
        BLOCK(
            m_jit.test64(ResultCondition::Zero, operandLocation.asGPR(), operandLocation.asGPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addI64ReinterpretF64(Value operand, Value& result)
{
    EMIT_UNARY(
        "I64ReinterpretF64", TypeKind::I64,
        BLOCK(Value::fromI64(std::bit_cast<int64_t>(operand.asF64()))),
        BLOCK(
            m_jit.moveDoubleTo64(operandLocation.asFPR(), resultLocation.asGPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64ReinterpretI64(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64ReinterpretI64", TypeKind::F64,
        BLOCK(Value::fromF64(std::bit_cast<double>(operand.asI64()))),
        BLOCK(
            m_jit.move64ToDouble(operandLocation.asGPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF32ConvertUI32(Value operand, Value& result)
{
    EMIT_UNARY(
        "F32ConvertUI32", TypeKind::F32,
        BLOCK(Value::fromF32(static_cast<uint32_t>(operand.asI32()))),
        BLOCK(
            m_jit.convertUInt32ToFloat(operandLocation.asGPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF32ConvertSI64(Value operand, Value& result)
{
    EMIT_UNARY(
        "F32ConvertSI64", TypeKind::F32,
        BLOCK(Value::fromF32(operand.asI64())),
        BLOCK(
            m_jit.convertInt64ToFloat(operandLocation.asGPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF32ConvertUI64(Value operand, Value& result)
{
    EMIT_UNARY(
        "F32ConvertUI64", TypeKind::F32,
        BLOCK(Value::fromF32(static_cast<uint64_t>(operand.asI64()))),
        BLOCK(
#if CPU(X86_64)
            m_jit.convertUInt64ToFloat(operandLocation.asGPR(), resultLocation.asFPR(), wasmScratchGPR);
#else
            m_jit.convertUInt64ToFloat(operandLocation.asGPR(), resultLocation.asFPR());
#endif
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64ConvertUI32(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64ConvertUI32", TypeKind::F64,
        BLOCK(Value::fromF64(static_cast<uint32_t>(operand.asI32()))),
        BLOCK(
            m_jit.convertUInt32ToDouble(operandLocation.asGPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64ConvertSI64(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64ConvertSI64", TypeKind::F64,
        BLOCK(Value::fromF64(operand.asI64())),
        BLOCK(
            m_jit.convertInt64ToDouble(operandLocation.asGPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64ConvertUI64(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64ConvertUI64", TypeKind::F64,
        BLOCK(Value::fromF64(static_cast<uint64_t>(operand.asI64()))),
        BLOCK(
#if CPU(X86_64)
            m_jit.convertUInt64ToDouble(operandLocation.asGPR(), resultLocation.asFPR(), wasmScratchGPR);
#else
            m_jit.convertUInt64ToDouble(operandLocation.asGPR(), resultLocation.asFPR());
#endif
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF32Floor(Value operand, Value& result)
{
    EMIT_UNARY(
        "F32Floor", TypeKind::F32,
        BLOCK(Value::fromF32(Math::floorFloat(operand.asF32()))),
        BLOCK(
            m_jit.floorFloat(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64Floor(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64Floor", TypeKind::F64,
        BLOCK(Value::fromF64(Math::floorDouble(operand.asF64()))),
        BLOCK(
            m_jit.floorDouble(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF32Ceil(Value operand, Value& result)
{
    EMIT_UNARY(
        "F32Ceil", TypeKind::F32,
        BLOCK(Value::fromF32(Math::ceilFloat(operand.asF32()))),
        BLOCK(
            m_jit.ceilFloat(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64Ceil(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64Ceil", TypeKind::F64,
        BLOCK(Value::fromF64(Math::ceilDouble(operand.asF64()))),
        BLOCK(
            m_jit.ceilDouble(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF32Nearest(Value operand, Value& result)
{
    EMIT_UNARY(
        "F32Nearest", TypeKind::F32,
        BLOCK(Value::fromF32(roundevenf(operand.asF32()))),
        BLOCK(
            m_jit.roundTowardNearestIntFloat(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64Nearest(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64Nearest", TypeKind::F64,
        BLOCK(Value::fromF64(roundeven(operand.asF64()))),
        BLOCK(
            m_jit.roundTowardNearestIntDouble(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF32Trunc(Value operand, Value& result)
{
    EMIT_UNARY(
        "F32Trunc", TypeKind::F32,
        BLOCK(Value::fromF32(Math::truncFloat(operand.asF32()))),
        BLOCK(
            m_jit.truncFloat(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

[[nodiscard]] PartialResult BBQJIT::addF64Trunc(Value operand, Value& result)
{
    EMIT_UNARY(
        "F64Trunc", TypeKind::F64,
        BLOCK(Value::fromF64(Math::truncDouble(operand.asF64()))),
        BLOCK(
            m_jit.truncDouble(operandLocation.asFPR(), resultLocation.asFPR());
        )
    )
}

// References

[[nodiscard]] PartialResult BBQJIT::addRefIsNull(Value operand, Value& result)
{
    EMIT_UNARY(
        "RefIsNull", TypeKind::I32,
        BLOCK(Value::fromI32(operand.asRef() == JSValue::encode(jsNull()))),
        BLOCK(
            ASSERT(JSValue::encode(jsNull()) >= 0 && JSValue::encode(jsNull()) <= INT32_MAX);
            m_jit.compare64(RelationalCondition::Equal, operandLocation.asGPR(), TrustedImm32(static_cast<int32_t>(JSValue::encode(jsNull()))), resultLocation.asGPR());
        )
    );
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addRefAsNonNull(TypedExpression typedValue, Value& result)
{
    auto value = typedValue.value();
    Location valueLocation;
    if (value.isConst()) {
        valueLocation = Location::fromGPR(wasmScratchGPR);
        emitMoveConst(value, valueLocation);
    } else
        valueLocation = loadIfNecessary(value);
    ASSERT(valueLocation.isGPR());
    consume(value);

    result = topValue(TypeKind::Ref);
    Location resultLocation = allocate(result);
    ASSERT(JSValue::encode(jsNull()) >= 0 && JSValue::encode(jsNull()) <= INT32_MAX);
    if (typedValue.type().isNullable())
        emitThrowOnNullReference(ExceptionType::NullRefAsNonNull, valueLocation);
    emitMove(TypeKind::Ref, valueLocation, resultLocation);

    return { };
}

void BBQJIT::emitCatchPrologue()
{
    m_jit.subPtr(GPRInfo::callFrameRegister, TrustedImm32(m_frameSize), MacroAssembler::stackPointerRegister);
    if (m_info.memoryCount())
        loadWebAssemblyGlobalState(wasmBaseMemoryPointer, wasmBoundsCheckingSizeRegister);
    static_assert(noOverlap(GPRInfo::nonPreservedNonArgumentGPR0, GPRInfo::returnValueGPR, GPRInfo::returnValueGPR2));
    // Control arrives from the runtime with registers in an unknown state, so a pinned local has to
    // be put back in the register the rest of the body expects it in.
    loadPinnedLocals();
}

void BBQJIT::emitCatchAllImpl(ControlData& dataCatch)
{
    m_catchEntrypoints.append(m_jit.label());
    m_jit.emitIndirectJumpTarget();
    emitCatchPrologue();
    bind(this->exception(dataCatch), Location::fromGPR(GPRInfo::returnValueGPR));
    Stack emptyStack { };
    dataCatch.startBlock(*this, emptyStack);
}

void BBQJIT::emitCatchImpl(ControlData& dataCatch, const RTT& exceptionSignature, ResultList& results)
{
    m_catchEntrypoints.append(m_jit.label());
    m_jit.emitIndirectJumpTarget();
    emitCatchPrologue();
    bind(this->exception(dataCatch), Location::fromGPR(GPRInfo::returnValueGPR));
    Stack emptyStack { };
    dataCatch.startBlock(*this, emptyStack);

    if (exceptionSignature.argumentCount()) {
        m_jit.loadPtr(Address(GPRInfo::returnValueGPR, JSWebAssemblyException::offsetOfPayload() + JSWebAssemblyException::Payload::offsetOfStorage()), wasmScratchGPR);
        unsigned offset = 0;
        for (unsigned i = 0; i < exceptionSignature.argumentCount(); ++i) {
            Type type = exceptionSignature.argumentType(i);
            Value result = Value::fromTemp(type.kind(), dataCatch.enclosedHeight() + dataCatch.implicitSlots() + i);
            Location slot = canonicalSlot(result);
            switch (type.kind()) {
            case TypeKind::I32:
                m_jit.transfer32(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                break;
            case TypeKind::I31ref:
            case TypeKind::I64:
            case TypeKind::Ref:
            case TypeKind::RefNull:
            case TypeKind::Arrayref:
            case TypeKind::Structref:
            case TypeKind::Funcref:
            case TypeKind::Exnref:
            case TypeKind::Externref:
            case TypeKind::Eqref:
            case TypeKind::Anyref:
            case TypeKind::Noexnref:
            case TypeKind::Noneref:
            case TypeKind::Nofuncref:
            case TypeKind::Noexternref:
                m_jit.transfer64(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                break;
            case TypeKind::F32:
                m_jit.transfer32(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                break;
            case TypeKind::F64:
                m_jit.transfer64(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                break;
            case TypeKind::V128:
                m_jit.transferVector(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                break;
            case TypeKind::Void:
                RELEASE_ASSERT_NOT_REACHED();
                break;
            }
            bind(result, slot);
            results.append(result);
            offset += type.kind() == TypeKind::V128 ? 2 : 1;
        }
    }
}

void BBQJIT::emitCatchTableImpl(ControlData& entryData, ControlType::TryTableTarget& target)
{
    HandlerType handlerType;
    switch (target.type) {
    case CatchKind::Catch:
        handlerType = HandlerType::TryTableCatch;
        break;
    case CatchKind::CatchRef:
        handlerType = HandlerType::TryTableCatchRef;
        break;
    case CatchKind::CatchAll:
        handlerType = HandlerType::TryTableCatchAll;
        break;
    case CatchKind::CatchAllRef:
        handlerType = HandlerType::TryTableCatchAllRef;
        break;
    }

    JIT_COMMENT(m_jit, "catch handler");
    m_catchEntrypoints.append(m_jit.label());
    m_jit.emitIndirectJumpTarget();
    m_exceptionHandlers.append({ handlerType, entryData.tryStart(), m_callSiteIndex, 0, m_tryCatchDepth, target.tag });
    emitCatchPrologue();

    auto& targetControl = m_parser->resolveControlRef(target.target).controlData;
    if (target.type == CatchKind::CatchRef || target.type == CatchKind::CatchAllRef) {
        if (targetControl.targetLocations().last().isGPR())
            m_jit.move(GPRInfo::returnValueGPR, targetControl.targetLocations().last().asGPR());
        else
            m_jit.storePtr(GPRInfo::returnValueGPR, targetControl.targetLocations().last().asAddress());
    }

    if (target.type == CatchKind::Catch || target.type == CatchKind::CatchRef) {
        auto signature = target.exceptionSignature;
        if (signature->argumentCount()) {
            m_jit.loadPtr(Address(GPRInfo::returnValueGPR, JSWebAssemblyException::offsetOfPayload() + JSWebAssemblyException::Payload::offsetOfStorage()), wasmScratchGPR);
            unsigned offset = 0;
            for (unsigned i = 0; i < signature->argumentCount(); ++i) {
                Type type = signature->argumentType(i);
                Location slot = targetControl.targetLocations()[i];
                switch (type.kind()) {
                case TypeKind::I32:
                    if (slot.isGPR())
                        m_jit.load32(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asGPR());
                    else
                        m_jit.transfer32(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                    break;
                case TypeKind::I31ref:
                case TypeKind::I64:
                case TypeKind::Ref:
                case TypeKind::RefNull:
                case TypeKind::Arrayref:
                case TypeKind::Structref:
                case TypeKind::Funcref:
                case TypeKind::Exnref:
                case TypeKind::Externref:
                case TypeKind::Eqref:
                case TypeKind::Anyref:
                case TypeKind::Noexnref:
                case TypeKind::Noneref:
                case TypeKind::Nofuncref:
                case TypeKind::Noexternref:
                    if (slot.isGPR())
                        m_jit.load64(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asGPR());
                    else
                        m_jit.transfer64(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                    break;
                case TypeKind::F32:
                    if (slot.isFPR())
                        m_jit.loadFloat(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asFPR());
                    else
                        m_jit.transfer32(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                    break;
                case TypeKind::F64:
                    if (slot.isFPR())
                        m_jit.loadDouble(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asFPR());
                    else
                        m_jit.transfer64(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                    break;
                case TypeKind::V128:
                    if (slot.isFPR())
                        m_jit.loadVector(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asFPR());
                    else
                        m_jit.transferVector(Address(wasmScratchGPR, JSWebAssemblyException::Payload::Storage::offsetOfData() + offset * sizeof(uint64_t)), slot.asAddress());
                    break;
                case TypeKind::Void:
                    RELEASE_ASSERT_NOT_REACHED();
                    break;
                }
                offset += type.kind() == TypeKind::V128 ? 2 : 1;
            }
        }
    }

    // jump to target
    targetControl.addBranch(m_jit.jump());
}

[[nodiscard]] PartialResult BBQJIT::addThrowRef(TypedExpression typedException, std::span<TypedExpression>)
{
    auto exception = typedException.value();
    LOG_INSTRUCTION("ThrowRef", exception);

    emitMove(exception, Location::fromGPR(GPRInfo::argumentGPR1));
    consume(exception);

    ++m_callSiteIndex;
    if (m_profiledCallee.hasExceptionHandlers()) {
        m_jit.store32(CCallHelpers::TrustedImm32(m_callSiteIndex), CCallHelpers::highWordFor(CallFrameSlot::argumentCountIncludingThis));
        flushRegisters();
    }

    if (typedException.type().isNullable()) {
        m_jit.move(CCallHelpers::TrustedImmPtr(JSValue::encode(jsNull())), wasmScratchGPR);
        auto noexnref = m_jit.branchPtr(CCallHelpers::Equal, GPRInfo::argumentGPR1, wasmScratchGPR);

        m_jit.move(GPRInfo::wasmContextInstancePointer, GPRInfo::argumentGPR0);
        emitThrowRefImpl(m_jit);

        noexnref.linkTo(m_jit.label(), &m_jit);

        emitThrowException(ExceptionType::NullExnrefReference);
    } else {
        m_jit.move(GPRInfo::wasmContextInstancePointer, GPRInfo::argumentGPR0);
        emitThrowRefImpl(m_jit);
    }

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addRethrow(unsigned, ControlType& data)
{
    LOG_INSTRUCTION("Rethrow", exception(data));

    ++m_callSiteIndex;
    if (m_profiledCallee.hasExceptionHandlers()) {
        m_jit.store32(CCallHelpers::TrustedImm32(m_callSiteIndex), CCallHelpers::highWordFor(CallFrameSlot::argumentCountIncludingThis));
        flushRegisters();
    }
    emitMove(this->exception(data), Location::fromGPR(GPRInfo::argumentGPR1));
    m_jit.move(GPRInfo::wasmContextInstancePointer, GPRInfo::argumentGPR0);
    emitThrowRefImpl(m_jit);
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addBranchNull(ControlData& data, ExpressionType reference, std::span<TypedExpression> returnValues, bool shouldNegate, ExpressionType& result)
{
    if (reference.isConst() && (reference.asRef() == JSValue::encode(jsNull())) == shouldNegate) {
        // If branch is known to be not-taken, exit early.
        if (!shouldNegate)
            result = reference;
        return { };
    }

    // The way we use referenceLocation is a little tricky, here's the breakdown:
    //
    //  - For a br_on_null, we discard the reference when the branch is taken. In
    //    this case, we consume the reference as if it was popped (since it was),
    //    but use its referenceLocation after the branch. This is safe, because
    //    in the case we don't take the branch, the only operations between
    //    materializing the ref and writing the result are (1) flushing at the
    //    block boundary, which can't overwrite non-scratch registers, and (2)
    //    emitting the branch, which uses the ref but doesn't clobber it. So the
    //    ref will be live in the same register if we didn't take the branch.
    //
    //  - For a br_on_non_null, we discard the reference when we don't take the
    //    branch. Because the ref is on the expression stack in this case when we
    //    emit the branch, we don't want to eagerly consume() it - it's not used
    //    until it's passed as a parameter to the branch target. So, we don't
    //    consume the value, and rely on block parameter passing logic to ensure
    //    it's left in the right place.
    //
    // Between these cases, we ensure that the reference value is live in
    // referenceLocation by the time we reach its use.

    Location referenceLocation;
    if (!reference.isConst())
        referenceLocation = loadIfNecessary(reference);
    if (!shouldNegate)
        consume(reference);

    LOG_INSTRUCTION(shouldNegate ? "BrOnNonNull" : "BrOnNull", reference);

    if (reference.isConst()) {
        // If we didn't exit early, the branch must be always-taken.
        currentControlData().flushAndSingleExit(*this, data, returnValues, false, false);
        data.addBranch(m_jit.jump());
    } else {
        ASSERT(referenceLocation.isGPR());
        ASSERT(JSValue::encode(jsNull()) >= 0 && JSValue::encode(jsNull()) <= INT32_MAX);
        currentControlData().flushAtBlockBoundary(*this, 0, returnValues, false);
        Jump ifNotTaken = m_jit.branch64(shouldNegate ? CCallHelpers::Equal : CCallHelpers::NotEqual, referenceLocation.asGPR(), TrustedImm32(static_cast<int32_t>(JSValue::encode(jsNull()))));
        currentControlData().addExit(*this, data.targetLocations(), returnValues);
        data.addBranch(m_jit.jump());
        ifNotTaken.link(&m_jit);
        currentControlData().finalizeBlock(*this, data.targetLocations().size(), returnValues, true);
    }

    if (!shouldNegate) {
        result = topValue(reference.type());
        Location resultLocation = allocate(result);
        if (reference.isConst())
            emitMoveConst(reference, resultLocation);
        else
            emitMove(reference.type(), referenceLocation, resultLocation);
    }

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addBranchCast(ControlData& data, ExpressionType reference, std::span<TypedExpression> returnValues, bool allowNull, int32_t heapType, bool shouldNegate)
{
    Value condition;
    if (reference.isConst()) {
        JSValue refValue = JSValue::decode(reference.asRef());
        ASSERT(refValue.isNull() || refValue.isNumber());
        if (refValue.isNull())
            condition = Value::fromI32(static_cast<uint32_t>(shouldNegate ? !allowNull : allowNull));
        else {
            // Const i31 only folds cleanly against abstract heap types.
            bool matches = !isTypeIndexHeapType(heapType)
                && isSubtype(Type { TypeKind::Ref, typeIndexFromTypeKind(TypeKind::I31ref) }, Type { TypeKind::Ref, typeIndexFromTypeKind(static_cast<TypeKind>(heapType)) });
            condition = Value::fromI32(shouldNegate ? !matches : matches);
        }
    } else {
        // Use an indirection for the reference to avoid it getting consumed here.
        Value tempReference = Value::pinned(TypeKind::Ref, Location::fromGPR(wasmScratchGPR));
        emitMove(reference, locationOf(tempReference));

        Vector<Value, 8> arguments = {
            instanceValue(),
            tempReference,
            Value::fromI32(allowNull),
            Value::fromI32(heapType),
            Value::fromI32(shouldNegate),
        };
        condition = topValue(TypeKind::I32);
        emitCCall(operationWasmRefTest, arguments, condition);
    }

    WASM_FAIL_IF_HELPER_FAILS(addBranch(data, condition, returnValues));

    LOG_INSTRUCTION("BrOnCast/CastFail", reference);

    return { };
}

NODELETE int BBQJIT::alignedFrameSize(int frameSize) const
{
    return WTF::roundUpToMultipleOf<stackAlignmentBytes()>(frameSize);
}

void BBQJIT::restoreWebAssemblyGlobalState()
{
    restoreWebAssemblyContextInstance();
    // FIXME: We should just store these registers on stack and load them.
    if (m_info.memoryCount())
        loadWebAssemblyGlobalState(wasmBaseMemoryPointer, wasmBoundsCheckingSizeRegister);
}

void BBQJIT::restoreWebAssemblyGlobalStateAfterWasmCall()
{
    if (m_info.memoryCount() && (modeOfMemory0() == MemoryMode::Signaling || m_info.memory(0).isShared())) {
        // If memory is signaling or shared, then memoryBase and memorySize will not change. This means that only thing we should check here is GPRInfo::wasmContextInstancePointer is the same or not.
        // Let's consider the case, this was calling a JS function. So it can grow / modify memory whatever. But memoryBase and memorySize are kept the same in this case.
        m_jit.loadPtr(Address(GPRInfo::callFrameRegister, CallFrameSlot::codeBlock * sizeof(Register)), wasmScratchGPR);
        Jump isSameInstanceAfter = m_jit.branchPtr(RelationalCondition::Equal, wasmScratchGPR, GPRInfo::wasmContextInstancePointer);
        m_jit.move(wasmScratchGPR, GPRInfo::wasmContextInstancePointer);
        loadWebAssemblyGlobalState(wasmBaseMemoryPointer, wasmBoundsCheckingSizeRegister);
        isSameInstanceAfter.link(&m_jit);
    } else
        restoreWebAssemblyGlobalState();
}

// SIMD

NODELETE void BBQJIT::notifyFunctionUsesSIMD()
{
    ASSERT(m_info.usesSIMD(m_functionIndex));
    m_usesSIMD = true;
}

[[nodiscard]] PartialResult BBQJIT::addSIMDLoad(ExpressionType pointer, uint64_t uoffset, ExpressionType& result, uint8_t memoryIndex)
{
    result = emitCheckAndPrepareAndMaterializePointerApply(pointer, uoffset, bytesForWidth(Width::Width128), memoryIndex, [&](auto location) -> Value {
        consume(pointer);
        Value result = topValue(TypeKind::V128);
        Location resultLocation = allocate(result);
        m_jit.loadVector(location, resultLocation.asFPR());
        LOG_INSTRUCTION("V128Load", pointer, uoffset, RESULT(result));
        return result;
    });
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDStore(ExpressionType value, ExpressionType pointer, uint64_t uoffset, uint8_t memoryIndex)
{
    emitCheckAndPrepareAndMaterializePointerApply(pointer, uoffset, bytesForWidth(Width::Width128), memoryIndex, [&](auto location) -> void {
        Location valueLocation = loadIfNecessary(value);
        consume(pointer);
        consume(value);
        m_jit.storeVector(valueLocation.asFPR(), location);
        LOG_INSTRUCTION("V128Store", pointer, uoffset, value, valueLocation);
    });
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDSplat(SIMDLane lane, ExpressionType value, ExpressionType& result)
{
    Location valueLocation;
    if (value.isConst()) {
        auto moveZeroToVector = [&] () -> PartialResult {
            result = topValue(TypeKind::V128);
            Location resultLocation = allocate(result);
            m_jit.moveZeroToVector(resultLocation.asFPR());
            LOG_INSTRUCTION("VectorSplat", lane, value, valueLocation, RESULT(result));
            return { };
        };

        auto moveOnesToVector = [&] () -> PartialResult {
            result = topValue(TypeKind::V128);
            Location resultLocation = allocate(result);
#if CPU(X86_64)
            m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::Unsigned }, resultLocation.asFPR(), resultLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
#else
            m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::Unsigned }, resultLocation.asFPR(), resultLocation.asFPR(), resultLocation.asFPR());
#endif
            LOG_INSTRUCTION("VectorSplat", lane, value, valueLocation, RESULT(result));
            return { };
        };

        switch (lane) {
        case SIMDLane::i8x16:
        case SIMDLane::i16x8:
        case SIMDLane::i32x4:
        case SIMDLane::f32x4: {
            // In theory someone could encode only the bottom bits for the i8x16/i16x8 cases but that would
            // require more bytes in the wasm encoding than just encoding 0/-1, so we don't worry about that.
            if (!value.asI32())
                return moveZeroToVector();
            if (value.asI32() == -1)
                return moveOnesToVector();
            break;
        }
        case SIMDLane::i64x2:
        case SIMDLane::f64x2: {
            if (!value.asI64())
                return moveZeroToVector();
            if (value.asI64() == -1)
                return moveOnesToVector();
            break;
        }

        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;

        }

        if (value.isFloat()) {
            ScratchScope<0, 1> scratches(*this);
            valueLocation = Location::fromFPR(scratches.fpr(0));
        } else {
            ScratchScope<1, 0> scratches(*this);
            valueLocation = Location::fromGPR(scratches.gpr(0));
        }
        emitMoveConst(value, valueLocation);
    } else
        valueLocation = loadIfNecessary(value);
    consume(value);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);
    if (valueLocation.isGPR())
        m_jit.vectorSplat(lane, valueLocation.asGPR(), resultLocation.asFPR());
    else
        m_jit.vectorSplat(lane, valueLocation.asFPR(), resultLocation.asFPR());

    LOG_INSTRUCTION("VectorSplat", lane, value, valueLocation, RESULT(result));
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDShuffle(v128_t imm, ExpressionType a, ExpressionType b, ExpressionType& result)
{
    // A shuffle reading from only one of its inputs needs neither the other input nor the
    // adjacent register pair of the two-table TBL.
    if (auto oneSide = SIMDShuffle::isOnlyOneSideMask(imm)) {
        auto [side, pattern] = *oneSide;
        // The parser rejects shuffle indices >= 32, so some lane always reads an input.
        ASSERT(side != SIMDShuffleSide::AllOutOfBounds);
        ExpressionType source = side == SIMDShuffleSide::Right ? b : a;
        Location sourceLocation = loadIfNecessary(source);
        consume(a);
        consume(b);

        result = topValue(TypeKind::V128);
        Location resultLocation = allocate(result);
        LOG_INSTRUCTION("VectorShuffle", a, b, source, sourceLocation, RESULT(result));

        if (auto dup = SIMDShuffle::isDupElement(pattern)) {
            auto [lane, index] = *dup;
            m_jit.vectorDupElement(lane, TrustedImm32(index), sourceLocation.asFPR(), resultLocation.asFPR());
        } else {
            materializeVectorConstant(pattern, Location::fromFPR(wasmScratchFPR));
            m_jit.vectorSwizzle(sourceLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        }
        return { };
    }

#if CPU(X86_64)
    ScratchScope<0, 1> scratches(*this);
#elif CPU(ARM64)
    // We need these adjacent registers for the tbl instruction, so we clobber and preserve them in this scope here.
    clobber(ARM64Registers::q28);
    clobber(ARM64Registers::q29);
    ScratchScope<0, 0> scratches(*this, Location::fromFPR(ARM64Registers::q28), Location::fromFPR(ARM64Registers::q29));
#endif
    Location aLocation = loadIfNecessary(a);
    Location bLocation = loadIfNecessary(b);
    consume(a);
    consume(b);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("VectorShuffle", a, aLocation, b, bLocation, RESULT(result));

    if constexpr (isX86()) {
        v128_t leftImm = imm;
        v128_t rightImm = imm;
        for (unsigned i = 0; i < 16; ++i) {
            if (leftImm.u8x16[i] > 15)
                leftImm.u8x16[i] = 0xFF; // Force OOB
            if (rightImm.u8x16[i] < 16 || rightImm.u8x16[i] > 31)
                rightImm.u8x16[i] = 0xFF; // Force OOB
            else
                rightImm.u8x16[i] -= 16; // Canonicalize to 0..15
        }
        // Store each byte (w/ index < 16) of `a` to result
        // and zero clear each byte (w/ index > 15) in result.
        materializeVectorConstant(SIMDShuffle::toCanonicalUnaryPattern(leftImm), Location::fromFPR(scratches.fpr(0)));
        m_jit.vectorSwizzle(aLocation.asFPR(), scratches.fpr(0), scratches.fpr(0));

        // Store each byte (w/ index - 16 >= 0) of `b` to result2
        // and zero clear each byte (w/ index - 16 < 0) in result2.
        materializeVectorConstant(SIMDShuffle::toCanonicalUnaryPattern(rightImm), Location::fromFPR(wasmScratchFPR));
        m_jit.vectorSwizzle(bLocation.asFPR(), wasmScratchFPR, wasmScratchFPR);
        m_jit.vectorOr(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, scratches.fpr(0), wasmScratchFPR, resultLocation.asFPR());
        return { };
    }

#if CPU(ARM64)
    materializeVectorConstant(imm, Location::fromFPR(wasmScratchFPR));
    if (unsigned(aLocation.asFPR()) + 1 != unsigned(bLocation.asFPR())) {
        m_jit.moveVector(aLocation.asFPR(), ARM64Registers::q28);
        m_jit.moveVector(bLocation.asFPR(), ARM64Registers::q29);
        aLocation = Location::fromFPR(ARM64Registers::q28);
        bLocation = Location::fromFPR(ARM64Registers::q29);
    }
    m_jit.vectorSwizzle2(aLocation.asFPR(), bLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
#else
    UNREACHABLE_FOR_PLATFORM();
#endif

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDShift(SIMDLaneOperation op, SIMDInfo info, ExpressionType src, ExpressionType shift, ExpressionType& result)
{
#if CPU(X86_64)
    // Clobber and preserve RCX on x86, since we need it to do shifts.
    clobber(shiftRCX);
    ScratchScope<2, 2> scratches(*this, Location::fromGPR(shiftRCX));
#endif
    Location srcLocation = loadIfNecessary(src);
    Location shiftLocation;
    if (shift.isConst()) {
        shiftLocation = Location::fromGPR(wasmScratchGPR);
        emitMoveConst(shift, shiftLocation);
    } else
        shiftLocation = loadIfNecessary(shift);
    consume(src);
    consume(shift);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    int32_t mask = (elementByteSize(info.lane) * CHAR_BIT) - 1;

    LOG_INSTRUCTION("Vector", op, src, srcLocation, shift, shiftLocation, RESULT(result));

#if CPU(ARM64)
    if (shift.isConst()) {
        int32_t shiftImm = shift.asI32() & mask;
        if (!shiftImm)
            m_jit.moveVector(srcLocation.asFPR(), resultLocation.asFPR());
        else if (op == SIMDLaneOperation::Shl)
            m_jit.vectorShl8(info, srcLocation.asFPR(), TrustedImm32(shiftImm), resultLocation.asFPR());
        else if (info.signMode == SIMDSignMode::Signed)
            m_jit.vectorSshr8(info, srcLocation.asFPR(), TrustedImm32(shiftImm), resultLocation.asFPR());
        else
            m_jit.vectorUshr8(info, srcLocation.asFPR(), TrustedImm32(shiftImm), resultLocation.asFPR());
    } else {
        m_jit.and32(Imm32(mask), shiftLocation.asGPR(), wasmScratchGPR);
        if (op == SIMDLaneOperation::Shr) {
            // ARM64 doesn't have a version of this instruction for right shift. Instead, if the input to
            // left shift is negative, it's a right shift by the absolute value of that amount.
            m_jit.neg32(wasmScratchGPR);
        }
        m_jit.vectorSplatInt8(wasmScratchGPR, wasmScratchFPR);
        if (info.signMode == SIMDSignMode::Signed)
            m_jit.vectorSshl(info, srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        else
            m_jit.vectorUshl(info, srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
    }
#else
    ASSERT(isX86());
    m_jit.move(shiftLocation.asGPR(), wasmScratchGPR);
    m_jit.and32(Imm32(mask), wasmScratchGPR);

    if (op == SIMDLaneOperation::Shr && info.signMode == SIMDSignMode::Signed && info.lane == SIMDLane::i64x2) {
        // x86 has no SIMD 64-bit signed right shift instruction, so we scalarize it here.
        m_jit.move(wasmScratchGPR, shiftRCX);
        m_jit.vectorExtractLaneInt64(TrustedImm32(0), srcLocation.asFPR(), scratches.gpr(0));
        m_jit.vectorExtractLaneInt64(TrustedImm32(1), srcLocation.asFPR(), scratches.gpr(1));
        m_jit.rshift64(shiftRCX, scratches.gpr(0));
        m_jit.rshift64(shiftRCX, scratches.gpr(1));
        m_jit.vectorSplatInt64(scratches.gpr(0), resultLocation.asFPR());
        m_jit.vectorReplaceLaneInt64(TrustedImm32(1), scratches.gpr(1), resultLocation.asFPR());
        return { };
    }

    // Unlike ARM, x86 expects the shift provided as a *scalar*, stored in the lower 64 bits of a vector register.
    // So, we don't need to splat the shift amount like we do on ARM.
    m_jit.move64ToDouble(wasmScratchGPR, wasmScratchFPR);

    // 8-bit shifts are pretty involved to implement on Intel, so they get their own instruction type with extra temps.
    if (op == SIMDLaneOperation::Shl && info.lane == SIMDLane::i8x16) {
        m_jit.vectorUshl8(srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR(), scratches.fpr(0), scratches.fpr(1));
        return { };
    }
    if (op == SIMDLaneOperation::Shr && info.lane == SIMDLane::i8x16) {
        if (info.signMode == SIMDSignMode::Signed)
            m_jit.vectorSshr8(srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR(), scratches.fpr(0), scratches.fpr(1));
        else
            m_jit.vectorUshr8(srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR(), scratches.fpr(0), scratches.fpr(1));
        return { };
    }

    if (op == SIMDLaneOperation::Shl)
        m_jit.vectorUshl(info, srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
    else if (info.signMode == SIMDSignMode::Signed)
        m_jit.vectorSshr(info, srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
    else
        m_jit.vectorUshr(info, srcLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
#endif
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDExtmul(SIMDLaneOperation op, SIMDInfo info, ExpressionType left, ExpressionType right, ExpressionType& result)
{
    ASSERT(info.signMode != SIMDSignMode::None);

    Location leftLocation = loadIfNecessary(left);
    Location rightLocation = loadIfNecessary(right);
    consume(left);
    consume(right);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("Vector", op, left, leftLocation, right, rightLocation, RESULT(result));

    if (op == SIMDLaneOperation::ExtmulLow)
        m_jit.vectorMulLow(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
    else
        m_jit.vectorMulHigh(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDLoadSplat(SIMDLaneOperation op, ExpressionType pointer, uint64_t uoffset, ExpressionType& result, uint8_t memoryIndex)
{
    Width width;
    switch (op) {
    case SIMDLaneOperation::LoadSplat8:
        width = Width::Width8;
        break;
    case SIMDLaneOperation::LoadSplat16:
        width = Width::Width16;
        break;
    case SIMDLaneOperation::LoadSplat32:
        width = Width::Width32;
        break;
    case SIMDLaneOperation::LoadSplat64:
        width = Width::Width64;
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    Location pointerLocation = emitCheckAndPreparePointer(pointer, uoffset, bytesForWidth(width), memoryIndex);
    Address address = materializePointer(pointerLocation, uoffset, width);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("Vector", op, pointer, pointerLocation, uoffset, RESULT(result));

    switch (op) {
#if CPU(X86_64)
    case SIMDLaneOperation::LoadSplat8:
        m_jit.vectorLoad8Splat(address, resultLocation.asFPR(), wasmScratchFPR);
        break;
#else
    case SIMDLaneOperation::LoadSplat8:
        m_jit.vectorLoad8Splat(address, resultLocation.asFPR());
        break;
#endif
    case SIMDLaneOperation::LoadSplat16:
        m_jit.vectorLoad16Splat(address, resultLocation.asFPR());
        break;
    case SIMDLaneOperation::LoadSplat32:
        m_jit.vectorLoad32Splat(address, resultLocation.asFPR());
        break;
    case SIMDLaneOperation::LoadSplat64:
        m_jit.vectorLoad64Splat(address, resultLocation.asFPR());
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDLoadLane(SIMDLaneOperation op, ExpressionType pointer, ExpressionType vector, uint64_t uoffset, uint8_t lane, ExpressionType& result, uint8_t memoryIndex)
{
    Width width;
    switch (op) {
    case SIMDLaneOperation::LoadLane8:
        width = Width::Width8;
        break;
    case SIMDLaneOperation::LoadLane16:
        width = Width::Width16;
        break;
    case SIMDLaneOperation::LoadLane32:
        width = Width::Width32;
        break;
    case SIMDLaneOperation::LoadLane64:
        width = Width::Width64;
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    Location pointerLocation = emitCheckAndPreparePointer(pointer, uoffset, bytesForWidth(width), memoryIndex);
    Address address = materializePointer(pointerLocation, uoffset, width);

    Location vectorLocation = loadIfNecessary(vector);
    consume(vector);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("Vector", op, pointer, pointerLocation, uoffset, RESULT(result));

    m_jit.moveVector(vectorLocation.asFPR(), resultLocation.asFPR());
    switch (op) {
    case SIMDLaneOperation::LoadLane8:
        m_jit.vectorLoad8Lane(address, TrustedImm32(lane), resultLocation.asFPR());
        break;
    case SIMDLaneOperation::LoadLane16:
        m_jit.vectorLoad16Lane(address, TrustedImm32(lane), resultLocation.asFPR());
        break;
    case SIMDLaneOperation::LoadLane32:
        m_jit.vectorLoad32Lane(address, TrustedImm32(lane), resultLocation.asFPR());
        break;
    case SIMDLaneOperation::LoadLane64:
        m_jit.vectorLoad64Lane(address, TrustedImm32(lane), resultLocation.asFPR());
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDStoreLane(SIMDLaneOperation op, ExpressionType pointer, ExpressionType vector, uint64_t uoffset, uint8_t lane, uint8_t memoryIndex)
{
    Width width;
    switch (op) {
    case SIMDLaneOperation::StoreLane8:
        width = Width::Width8;
        break;
    case SIMDLaneOperation::StoreLane16:
        width = Width::Width16;
        break;
    case SIMDLaneOperation::StoreLane32:
        width = Width::Width32;
        break;
    case SIMDLaneOperation::StoreLane64:
        width = Width::Width64;
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
    Location pointerLocation = emitCheckAndPreparePointer(pointer, uoffset, bytesForWidth(width), memoryIndex);
    Address address = materializePointer(pointerLocation, uoffset, width);

    Location vectorLocation = loadIfNecessary(vector);
    consume(vector);

    LOG_INSTRUCTION("Vector", op, vector, vectorLocation, pointer, pointerLocation, uoffset);

    switch (op) {
    case SIMDLaneOperation::StoreLane8:
        m_jit.vectorStore8Lane(vectorLocation.asFPR(), address, TrustedImm32(lane));
        break;
    case SIMDLaneOperation::StoreLane16:
        m_jit.vectorStore16Lane(vectorLocation.asFPR(), address, TrustedImm32(lane));
        break;
    case SIMDLaneOperation::StoreLane32:
        m_jit.vectorStore32Lane(vectorLocation.asFPR(), address, TrustedImm32(lane));
        break;
    case SIMDLaneOperation::StoreLane64:
        m_jit.vectorStore64Lane(vectorLocation.asFPR(), address, TrustedImm32(lane));
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }

    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDLoadExtend(SIMDLaneOperation op, ExpressionType pointer, uint64_t uoffset, ExpressionType& result, uint8_t memoryIndex)
{
    SIMDLane lane;
    SIMDSignMode signMode;

    switch (op) {
    case SIMDLaneOperation::LoadExtend8U:
        lane = SIMDLane::i16x8;
        signMode = SIMDSignMode::Unsigned;
        break;
    case SIMDLaneOperation::LoadExtend8S:
        lane = SIMDLane::i16x8;
        signMode = SIMDSignMode::Signed;
        break;
    case SIMDLaneOperation::LoadExtend16U:
        lane = SIMDLane::i32x4;
        signMode = SIMDSignMode::Unsigned;
        break;
    case SIMDLaneOperation::LoadExtend16S:
        lane = SIMDLane::i32x4;
        signMode = SIMDSignMode::Signed;
        break;
    case SIMDLaneOperation::LoadExtend32U:
        lane = SIMDLane::i64x2;
        signMode = SIMDSignMode::Unsigned;
        break;
    case SIMDLaneOperation::LoadExtend32S:
        lane = SIMDLane::i64x2;
        signMode = SIMDSignMode::Signed;
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }

    result = emitCheckAndPrepareAndMaterializePointerApply(pointer, uoffset, sizeof(double), memoryIndex, [&](auto location) -> Value {
        consume(pointer);
        Value result = topValue(TypeKind::V128);
        Location resultLocation = allocate(result);

        LOG_INSTRUCTION("Vector", op, pointer, uoffset, RESULT(result));

        m_jit.loadDouble(location, resultLocation.asFPR());
        m_jit.vectorExtendLow(SIMDInfo { lane, signMode }, resultLocation.asFPR(), resultLocation.asFPR());

        return result;
    });
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDLoadPad(SIMDLaneOperation op, ExpressionType pointer, uint64_t uoffset, ExpressionType& result, uint8_t memoryIndex)
{
    result = emitCheckAndPrepareAndMaterializePointerApply(pointer, uoffset, op == SIMDLaneOperation::LoadPad32 ? sizeof(float) : sizeof(double), memoryIndex, [&](auto location) -> Value {
        consume(pointer);
        Value result = topValue(TypeKind::V128);
        Location resultLocation = allocate(result);

        LOG_INSTRUCTION("Vector", op, pointer, uoffset, RESULT(result));

        if (op == SIMDLaneOperation::LoadPad32)
            m_jit.loadFloat(location, resultLocation.asFPR());
        else {
            ASSERT(op == SIMDLaneOperation::LoadPad64);
            m_jit.loadDouble(location, resultLocation.asFPR());
        }
        return result;
    });
    return { };
}

void BBQJIT::materializeVectorConstant(v128_t value, Location result)
{
    m_jit.move128ToVector(value, result.asFPR());
}

[[nodiscard]] ExpressionType BBQJIT::addSIMDConstant(v128_t value)
{
    // We currently don't track constant Values for V128s, since folding them seems like a lot of work that might not be worth it.
    // Maybe we can look into this eventually?
    Value temp = topValue(TypeKind::V128);
    Location tempLocation = allocate(temp);
    materializeVectorConstant(value, tempLocation);
    LOG_INSTRUCTION("V128Const", value, RESULT(temp));
    return temp;
}

// SIMD generated

[[nodiscard]] PartialResult BBQJIT::addSIMDExtractLane(SIMDInfo info, uint8_t lane, Value value, Value& result)
{
    Location valueLocation = loadIfNecessary(value);
    consume(value);

    result = topValue(simdScalarType(info.lane).kind());
    Location resultLocation = allocate(result);
    LOG_INSTRUCTION("VectorExtractLane", info.lane, lane, value, valueLocation, RESULT(result));

    if (scalarTypeIsFloatingPoint(info.lane))
        m_jit.vectorExtractLane(info.lane, TrustedImm32(lane), valueLocation.asFPR(), resultLocation.asFPR());
    else
        m_jit.vectorExtractLane(info.lane, info.signMode, TrustedImm32(lane), valueLocation.asFPR(), resultLocation.asGPR());
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDReplaceLane(SIMDInfo info, uint8_t lane, ExpressionType vector, ExpressionType scalar, ExpressionType& result)
{
    Location vectorLocation = loadIfNecessary(vector);
    Location scalarLocation;
    if (scalar.isConst()) {
        scalarLocation = scalar.isFloat() ? Location::fromFPR(wasmScratchFPR) : Location::fromGPR(wasmScratchGPR);
        emitMoveConst(scalar, scalarLocation);
    } else
        scalarLocation = loadIfNecessary(scalar);
    consume(vector);
    consume(scalar);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    if (scalarLocation == resultLocation) {
        m_jit.moveVector(scalarLocation.asFPR(), wasmScratchFPR);
        scalarLocation = Location::fromFPR(wasmScratchFPR);
    }

    LOG_INSTRUCTION("VectorReplaceLane", info.lane, lane, vector, vectorLocation, scalar, scalarLocation, RESULT(result));

    m_jit.moveVector(vectorLocation.asFPR(), resultLocation.asFPR());
    if (scalarLocation.isFPR())
        m_jit.vectorReplaceLane(info.lane, TrustedImm32(lane), scalarLocation.asFPR(), resultLocation.asFPR());
    else
        m_jit.vectorReplaceLane(info.lane, TrustedImm32(lane), scalarLocation.asGPR(), resultLocation.asFPR());
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDI_V(SIMDLaneOperation op, SIMDInfo info, ExpressionType value, ExpressionType& result)
{
    Location valueLocation = loadIfNecessary(value);
    consume(value);

    result = topValue(TypeKind::I32);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("Vector", op, value, valueLocation, RESULT(result));

    switch (op) {
    case SIMDLaneOperation::Bitmask:
#if CPU(ARM64)
        if (info.lane == SIMDLane::i64x2) {
            // This might look bad, but remember: every bit of information we destroy contributes to the heat death of the universe.
            m_jit.vectorSshr8(SIMDInfo { SIMDLane::i64x2, SIMDSignMode::None }, valueLocation.asFPR(), TrustedImm32(63), wasmScratchFPR);
            m_jit.vectorUnzipEven(SIMDInfo { SIMDLane::i8x16, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR, wasmScratchFPR);
            m_jit.moveDoubleTo64(wasmScratchFPR, wasmScratchGPR);
            m_jit.rshift64(wasmScratchGPR, TrustedImm32(31), wasmScratchGPR);
            m_jit.and32(Imm32(0b11), wasmScratchGPR, resultLocation.asGPR());
            return { };
        }

        if (m_codeForImage)
            materializeVectorConstant(*vectorBitmaskTower(info.lane), Location::fromFPR(wasmScratchFPR));
        else
            m_jit.loadVector(TrustedImmPtr(vectorBitmaskTower(info.lane)), wasmScratchFPR);

        {
            ScratchScope<0, 1> scratches(*this, valueLocation, resultLocation);

            m_jit.vectorSshr8(info, valueLocation.asFPR(), TrustedImm32(elementByteSize(info.lane) * 8 - 1), scratches.fpr(0));
            m_jit.vectorAnd(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, scratches.fpr(0), wasmScratchFPR, scratches.fpr(0));

            if (info.lane == SIMDLane::i8x16) {
                m_jit.vectorExtractPair(SIMDInfo { SIMDLane::i8x16, SIMDSignMode::None }, TrustedImm32(8), scratches.fpr(0), scratches.fpr(0), wasmScratchFPR);
                m_jit.vectorZipLower(SIMDInfo { SIMDLane::i8x16, SIMDSignMode::None }, scratches.fpr(0), wasmScratchFPR, scratches.fpr(0));
                info.lane = SIMDLane::i16x8;
            }

            m_jit.vectorHorizontalAdd(info, scratches.fpr(0), scratches.fpr(0));
            m_jit.moveFloatTo32(scratches.fpr(0), resultLocation.asGPR());
        }
#else
        ASSERT(isX86());
        m_jit.vectorBitmask(info, valueLocation.asFPR(), resultLocation.asGPR(), wasmScratchFPR);
#endif
        return { };
    case JSC::SIMDLaneOperation::AnyTrue:
#if CPU(ARM64)
        m_jit.vectorUnsignedMax(SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, valueLocation.asFPR(), wasmScratchFPR);
        m_jit.moveFloatTo32(wasmScratchFPR, resultLocation.asGPR());
        m_jit.test32(ResultCondition::NonZero, resultLocation.asGPR(), resultLocation.asGPR(), resultLocation.asGPR());
#else
        m_jit.vectorAnyTrue(valueLocation.asFPR(), resultLocation.asGPR());
#endif
        return { };
    case JSC::SIMDLaneOperation::AllTrue:
#if CPU(ARM64)
        ASSERT(scalarTypeIsIntegral(info.lane));
        switch (info.lane) {
        case SIMDLane::i64x2:
            m_jit.compareIntegerVectorWithZero(RelationalCondition::NotEqual, info, valueLocation.asFPR(), wasmScratchFPR);
            m_jit.vectorUnsignedMin(SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR);
            break;
        case SIMDLane::i32x4:
        case SIMDLane::i16x8:
        case SIMDLane::i8x16:
            m_jit.vectorUnsignedMin(info, valueLocation.asFPR(), wasmScratchFPR);
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }

        m_jit.moveFloatTo32(wasmScratchFPR, wasmScratchGPR);
        m_jit.test32(ResultCondition::NonZero, wasmScratchGPR, wasmScratchGPR, resultLocation.asGPR());
#else
        ASSERT(isX86());
        m_jit.vectorAllTrue(info, valueLocation.asFPR(), resultLocation.asGPR(), wasmScratchFPR);
#endif
        return { };
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return { };
    }
}

[[nodiscard]] PartialResult BBQJIT::addSIMDV_V(SIMDLaneOperation op, SIMDInfo info, ExpressionType value, ExpressionType& result)
{
    Location valueLocation = loadIfNecessary(value);
    consume(value);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("Vector", op, value, valueLocation, RESULT(result));

    switch (op) {
    case JSC::SIMDLaneOperation::Demote:
        m_jit.vectorDemote(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::Promote:
        m_jit.vectorPromote(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::Abs:
#if CPU(X86_64)
        if (info.lane == SIMDLane::i64x2) {
            m_jit.vectorAbsInt64(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
            return { };
        }
        if (scalarTypeIsFloatingPoint(info.lane)) {
            if (info.lane == SIMDLane::f32x4) {
                m_jit.move32ToFloat(TrustedImm32(0x7fffffff), wasmScratchFPR);
                m_jit.vectorSplatFloat32(wasmScratchFPR, wasmScratchFPR);
            } else {
                m_jit.move64ToDouble(TrustedImm64(0x7fffffffffffffffll), wasmScratchFPR);
                m_jit.vectorSplatFloat64(wasmScratchFPR, wasmScratchFPR);
            }
            m_jit.vectorAnd(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, valueLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
            return { };
        }
#endif
        m_jit.vectorAbs(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::Popcnt:
#if CPU(X86_64)
        {
            ScratchScope<0, 1> scratches(*this, valueLocation, resultLocation);
            ASSERT(info.lane == SIMDLane::i8x16);

            // x86_64 does not natively support vector lanewise popcount, so we emulate it using multiple
            // masks.

            v128_t bottomNibbleConst;
            v128_t popcntConst;
            bottomNibbleConst.u64x2[0] = 0x0f0f0f0f0f0f0f0f;
            bottomNibbleConst.u64x2[1] = 0x0f0f0f0f0f0f0f0f;
            popcntConst.u64x2[0] = 0x0302020102010100;
            popcntConst.u64x2[1] = 0x0403030203020201;

            materializeVectorConstant(bottomNibbleConst, Location::fromFPR(scratches.fpr(0)));
            m_jit.vectorAndnot(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, valueLocation.asFPR(), scratches.fpr(0), wasmScratchFPR);
            m_jit.vectorAnd(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, valueLocation.asFPR(), scratches.fpr(0), resultLocation.asFPR());
            m_jit.vectorUshr8(SIMDInfo { SIMDLane::i16x8, SIMDSignMode::None }, wasmScratchFPR, TrustedImm32(4), wasmScratchFPR);

            materializeVectorConstant(popcntConst, Location::fromFPR(scratches.fpr(0)));
            m_jit.vectorSwizzle(scratches.fpr(0), resultLocation.asFPR(), resultLocation.asFPR());
            m_jit.vectorSwizzle(scratches.fpr(0), wasmScratchFPR, wasmScratchFPR);
            m_jit.vectorAdd(SIMDInfo { SIMDLane::i8x16, SIMDSignMode::None }, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        }
#else
        m_jit.vectorPopcnt(info, valueLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case JSC::SIMDLaneOperation::Ceil:
        m_jit.vectorCeil(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::Floor:
        m_jit.vectorFloor(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::Trunc:
        m_jit.vectorTrunc(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::Nearest:
        m_jit.vectorNearest(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::Sqrt:
        m_jit.vectorSqrt(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::ExtaddPairwise:
#if CPU(X86_64)
        if (info.lane == SIMDLane::i16x8 && info.signMode == SIMDSignMode::Unsigned) {
            m_jit.vectorExtaddPairwiseUnsignedInt16(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
            return { };
        }
        m_jit.vectorExtaddPairwise(info, valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR);
#else
        m_jit.vectorExtaddPairwise(info, valueLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case JSC::SIMDLaneOperation::Convert:
#if CPU(X86_64)
        if (info.signMode == SIMDSignMode::Unsigned) {
            m_jit.vectorConvertUnsigned(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
            return { };
        }
#endif
        m_jit.vectorConvert(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::ConvertLow:
#if CPU(X86_64)
        if (info.signMode == SIMDSignMode::Signed)
            m_jit.vectorConvertLowSignedInt32(valueLocation.asFPR(), resultLocation.asFPR());
        else
            m_jit.vectorConvertLowUnsignedInt32(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR);
#else
        m_jit.vectorConvertLow(info, valueLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case JSC::SIMDLaneOperation::ExtendHigh:
        m_jit.vectorExtendHigh(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::ExtendLow:
        m_jit.vectorExtendLow(info, valueLocation.asFPR(), resultLocation.asFPR());
        return { };
    case JSC::SIMDLaneOperation::TruncSat:
    case JSC::SIMDLaneOperation::RelaxedTruncSat:
#if CPU(X86_64)
        switch (info.lane) {
        case SIMDLane::f64x2:
            if (info.signMode == SIMDSignMode::Signed)
                m_jit.vectorTruncSatSignedFloat64(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR);
            else
                m_jit.vectorTruncSatUnsignedFloat64(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR);
            break;
        case SIMDLane::f32x4: {
            ScratchScope<0, 1> scratches(*this, valueLocation, resultLocation);
            if (info.signMode == SIMDSignMode::Signed)
                m_jit.vectorTruncSat(info, valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR, scratches.fpr(0));
            else if (op == JSC::SIMDLaneOperation::RelaxedTruncSat)
                m_jit.vectorRelaxedTruncUnsignedFloat32(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR, scratches.fpr(0));
            else
                m_jit.vectorTruncSatUnsignedFloat32(valueLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR, scratches.fpr(0));
            break;
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
#else
        m_jit.vectorTruncSat(info, valueLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case JSC::SIMDLaneOperation::Not: {
#if CPU(X86_64)
        ScratchScope<0, 1> scratches(*this, valueLocation, resultLocation);
        m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR, wasmScratchFPR, scratches.fpr(0));
        m_jit.vectorXor(info, valueLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
#else
        m_jit.vectorNot(info, valueLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    }
    case JSC::SIMDLaneOperation::Neg:
#if CPU(X86_64)
        switch (info.lane) {
        case SIMDLane::i8x16:
        case SIMDLane::i16x8:
        case SIMDLane::i32x4:
        case SIMDLane::i64x2:
            // For integers, we can negate by subtracting our input from zero.
            m_jit.moveZeroToVector(wasmScratchFPR);
            m_jit.vectorSub(info, wasmScratchFPR, valueLocation.asFPR(), resultLocation.asFPR());
            break;
        case SIMDLane::f32x4:
            // For floats, we unfortunately have to flip the sign bit using XOR.
            m_jit.move32ToFloat(TrustedImm32(-0x80000000), wasmScratchFPR);
            m_jit.vectorSplatFloat32(wasmScratchFPR, wasmScratchFPR);
            m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, valueLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
            break;
        case SIMDLane::f64x2:
            m_jit.move64ToDouble(TrustedImm64(-0x8000000000000000), wasmScratchFPR);
            m_jit.vectorSplatFloat64(wasmScratchFPR, wasmScratchFPR);
            m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, valueLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
            break;
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
#else
        m_jit.vectorNeg(info, valueLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return { };
    }
}

[[nodiscard]] PartialResult BBQJIT::addSIMDBitwiseSelect(ExpressionType left, ExpressionType right, ExpressionType selector, ExpressionType& result)
{
    Location leftLocation = loadIfNecessary(left);
    Location rightLocation = loadIfNecessary(right);
    Location selectorLocation = loadIfNecessary(selector);
    consume(left);
    consume(right);
    consume(selector);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("VectorBitwiseSelect", left, leftLocation, right, rightLocation, selector, selectorLocation, RESULT(result));

#if CPU(X86_64)
    m_jit.vectorAnd(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, leftLocation.asFPR(), selectorLocation.asFPR(), wasmScratchFPR);
    m_jit.vectorAndnot(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, rightLocation.asFPR(), selectorLocation.asFPR(), resultLocation.asFPR());
    m_jit.vectorOr(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
#else
    m_jit.moveVector(selectorLocation.asFPR(), wasmScratchFPR);
    m_jit.vectorBitwiseSelect(leftLocation.asFPR(), rightLocation.asFPR(), wasmScratchFPR);
    m_jit.moveVector(wasmScratchFPR, resultLocation.asFPR());
#endif
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDRelOp(SIMDLaneOperation op, SIMDInfo info, ExpressionType left, ExpressionType right, B3::Air::Arg relOp, ExpressionType& result)
{
    Location leftLocation = loadIfNecessary(left);
    Location rightLocation = loadIfNecessary(right);
    consume(left);
    consume(right);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("Vector", op, left, leftLocation, right, rightLocation, RESULT(result));

    if (scalarTypeIsFloatingPoint(info.lane)) {
        m_jit.compareFloatingPointVector(relOp.asDoubleCondition(), info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    }

#if CPU(X86_64)
    // On Intel, the best codegen for a bitwise-complement of an integer vector is to
    // XOR with a vector of all ones. This is necessary here since Intel also doesn't
    // directly implement most relational conditions between vectors: the cases below
    // are best emitted as inversions of conditions that are supported.
    switch (relOp.asRelationalCondition()) {
    case MacroAssembler::NotEqual: {
        ScratchScope<0, 1> scratches(*this, leftLocation, rightLocation, resultLocation);
        m_jit.compareIntegerVector(RelationalCondition::Equal, info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
        m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR, wasmScratchFPR, scratches.fpr(0));
        m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        break;
    }
    case MacroAssembler::Above: {
        ScratchScope<0, 1> scratches(*this, leftLocation, rightLocation, resultLocation);
        m_jit.compareIntegerVector(RelationalCondition::BelowOrEqual, info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
        m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR, wasmScratchFPR, scratches.fpr(0));
        m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        break;
    }
    case MacroAssembler::Below: {
        ScratchScope<0, 1> scratches(*this, leftLocation, rightLocation, resultLocation);
        m_jit.compareIntegerVector(RelationalCondition::AboveOrEqual, info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
        m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR, wasmScratchFPR, scratches.fpr(0));
        m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        break;
    }
    case MacroAssembler::GreaterThanOrEqual:
        if (info.lane == SIMDLane::i64x2) {
            // Note: rhs and lhs are reversed here, we are semantically negating LessThan. GreaterThan is
            // just better supported on AVX.
            ScratchScope<0, 1> scratches(*this, leftLocation, rightLocation, resultLocation);
            m_jit.compareIntegerVector(RelationalCondition::GreaterThan, info, rightLocation.asFPR(), leftLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
            m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR, wasmScratchFPR, scratches.fpr(0));
            m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        } else
            m_jit.compareIntegerVector(relOp.asRelationalCondition(), info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
        break;
    case MacroAssembler::LessThanOrEqual:
        if (info.lane == SIMDLane::i64x2) {
            ScratchScope<0, 1> scratches(*this, leftLocation, rightLocation, resultLocation);
            m_jit.compareIntegerVector(RelationalCondition::GreaterThan, info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
            m_jit.compareIntegerVector(RelationalCondition::Equal, SIMDInfo { SIMDLane::i32x4, SIMDSignMode::None }, wasmScratchFPR, wasmScratchFPR, wasmScratchFPR, scratches.fpr(0));
            m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
        } else
            m_jit.compareIntegerVector(relOp.asRelationalCondition(), info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
        break;
    default:
        m_jit.compareIntegerVector(relOp.asRelationalCondition(), info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
    }
#else
    m_jit.compareIntegerVector(relOp.asRelationalCondition(), info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#endif
    return { };
}

void BBQJIT::emitVectorMul(SIMDInfo info, Location left, Location right, Location result)
{
    if (info.lane == SIMDLane::i64x2) {
        // Multiplication of 64-bit ints isn't natively supported on ARM or Intel (at least the ones we're targeting)
        // so we scalarize it instead.
        ScratchScope<1, 0> scratches(*this);
        GPRReg dataScratchGPR = scratches.gpr(0);
        m_jit.vectorExtractLaneInt64(TrustedImm32(0), left.asFPR(), wasmScratchGPR);
        m_jit.vectorExtractLaneInt64(TrustedImm32(0), right.asFPR(), dataScratchGPR);
        m_jit.mul64(wasmScratchGPR, dataScratchGPR, wasmScratchGPR);
        m_jit.vectorSplatInt64(wasmScratchGPR, wasmScratchFPR);
        m_jit.vectorExtractLaneInt64(TrustedImm32(1), left.asFPR(), wasmScratchGPR);
        m_jit.vectorExtractLaneInt64(TrustedImm32(1), right.asFPR(), dataScratchGPR);
        m_jit.mul64(wasmScratchGPR, dataScratchGPR, wasmScratchGPR);
        m_jit.vectorReplaceLaneInt64(TrustedImm32(1), wasmScratchGPR, wasmScratchFPR);
        m_jit.moveVector(wasmScratchFPR, result.asFPR());
    } else
        m_jit.vectorMul(info, left.asFPR(), right.asFPR(), result.asFPR());
}

[[nodiscard]] PartialResult BBQJIT::fixupOutOfBoundsIndicesForSwizzle(Location a, Location b, Location result)
{
    ASSERT(isX86());
    // Let each byte mask be 112 (0x70) then after VectorAddSat
    // each index > 15 would set the saturated index's bit 7 to 1,
    // whose corresponding byte will be zero cleared in VectorSwizzle.
    // https://github.com/WebAssembly/simd/issues/93
    v128_t mask;
    mask.u64x2[0] = 0x7070707070707070;
    mask.u64x2[1] = 0x7070707070707070;
    materializeVectorConstant(mask, Location::fromFPR(wasmScratchFPR));
    m_jit.vectorAddSat(SIMDInfo { SIMDLane::i8x16, SIMDSignMode::Unsigned }, wasmScratchFPR, b.asFPR(), wasmScratchFPR);
    m_jit.vectorSwizzle(a.asFPR(), wasmScratchFPR, result.asFPR());
    return { };
}

[[nodiscard]] PartialResult BBQJIT::addSIMDV_VV(SIMDLaneOperation op, SIMDInfo info, ExpressionType left, ExpressionType right, ExpressionType& result)
{
    Location leftLocation = loadIfNecessary(left);
    Location rightLocation = loadIfNecessary(right);
    consume(left);
    consume(right);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("Vector", op, left, leftLocation, right, rightLocation, RESULT(result));

    switch (op) {
    case SIMDLaneOperation::And:
        m_jit.vectorAnd(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Andnot:
        m_jit.vectorAndnot(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::AvgRound:
        m_jit.vectorAvgRound(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::DotProduct:
#if CPU(ARM64)
        m_jit.vectorDotProduct(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
#else
        m_jit.vectorDotProduct(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case SIMDLaneOperation::Add:
        m_jit.vectorAdd(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Mul:
        emitVectorMul(info, leftLocation, rightLocation, resultLocation);
        return { };
    case SIMDLaneOperation::MulSat:
#if CPU(X86_64)
        m_jit.vectorMulSat(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchGPR, wasmScratchFPR);
#else
        m_jit.vectorMulSat(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case SIMDLaneOperation::Sub:
        m_jit.vectorSub(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Div:
        m_jit.vectorDiv(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Pmax:
#if CPU(ARM64)
        m_jit.vectorPmax(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
#else
        m_jit.vectorPmax(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case SIMDLaneOperation::Pmin:
#if CPU(ARM64)
        m_jit.vectorPmin(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
#else
        m_jit.vectorPmin(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case SIMDLaneOperation::Or:
        m_jit.vectorOr(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Swizzle:
        if constexpr (isX86())
            return fixupOutOfBoundsIndicesForSwizzle(leftLocation, rightLocation, resultLocation);
        m_jit.vectorSwizzle(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::RelaxedSwizzle:
        m_jit.vectorSwizzle(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Xor:
        m_jit.vectorXor(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Narrow:
        m_jit.vectorNarrow(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
        return { };
    case SIMDLaneOperation::AddSat:
        m_jit.vectorAddSat(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::SubSat:
        m_jit.vectorSubSat(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::Max:
#if CPU(X86_64)
        if (scalarTypeIsFloatingPoint(info.lane)) {
            // Intel's vectorized maximum instruction has slightly different semantics to the WebAssembly vectorized
            // minimum instruction, namely in terms of signed zero values and propagating NaNs. VectorPmax implements
            // a fast version of this instruction that compiles down to a single op, without conforming to the exact
            // semantics. In order to precisely implement VectorMax, we need to do extra work on Intel to check for
            // the necessary edge cases.

            // Compute result in both directions.
            m_jit.vectorPmax(info, rightLocation.asFPR(), leftLocation.asFPR(), wasmScratchFPR);
            m_jit.vectorPmax(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());

            // Check for discrepancies by XORing the two results together.
            m_jit.vectorXor(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, wasmScratchFPR, resultLocation.asFPR(), resultLocation.asFPR());

            // OR results, propagating the sign bit for negative zeroes, and NaNs.
            m_jit.vectorOr(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, wasmScratchFPR, resultLocation.asFPR(), wasmScratchFPR);

            // Propagate discrepancies in the sign bit.
            m_jit.vectorSub(info, wasmScratchFPR, resultLocation.asFPR(), wasmScratchFPR);

            // Canonicalize NaNs by checking for unordered values and clearing payload if necessary.
            m_jit.compareFloatingPointVectorUnordered(info, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
            m_jit.vectorUshr8(SIMDInfo { info.lane == SIMDLane::f32x4 ? SIMDLane::i32x4 : SIMDLane::i64x2, SIMDSignMode::None }, resultLocation.asFPR(), TrustedImm32(info.lane == SIMDLane::f32x4 ? 10 : 13), resultLocation.asFPR());
            m_jit.vectorAndnot(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, wasmScratchFPR, resultLocation.asFPR(), resultLocation.asFPR());
        } else
            m_jit.vectorMax(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#else
        m_jit.vectorMax(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case SIMDLaneOperation::Min:
#if CPU(X86_64)
        if (scalarTypeIsFloatingPoint(info.lane)) {
            // Intel's vectorized minimum instruction has slightly different semantics to the WebAssembly vectorized
            // minimum instruction, namely in terms of signed zero values and propagating NaNs. VectorPmin implements
            // a fast version of this instruction that compiles down to a single op, without conforming to the exact
            // semantics. In order to precisely implement VectorMin, we need to do extra work on Intel to check for
            // the necessary edge cases.

            // Compute result in both directions.
            m_jit.vectorPmin(info, rightLocation.asFPR(), leftLocation.asFPR(), wasmScratchFPR);
            m_jit.vectorPmin(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());

            // OR results, propagating the sign bit for negative zeroes, and NaNs.
            m_jit.vectorOr(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, wasmScratchFPR, resultLocation.asFPR(), wasmScratchFPR);

            // Canonicalize NaNs by checking for unordered values and clearing payload if necessary.
            m_jit.compareFloatingPointVectorUnordered(info, resultLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
            m_jit.vectorOr(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, wasmScratchFPR, resultLocation.asFPR(), wasmScratchFPR);
            m_jit.vectorUshr8(SIMDInfo { info.lane == SIMDLane::f32x4 ? SIMDLane::i32x4 : SIMDLane::i64x2, SIMDSignMode::None }, resultLocation.asFPR(), TrustedImm32(info.lane == SIMDLane::f32x4 ? 10 : 13), resultLocation.asFPR());
            m_jit.vectorAndnot(SIMDInfo { SIMDLane::v128, SIMDSignMode::None }, wasmScratchFPR, resultLocation.asFPR(), resultLocation.asFPR());
        } else
            m_jit.vectorMin(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#else
        m_jit.vectorMin(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
#endif
        return { };
    case SIMDLaneOperation::RelaxedMin:
        m_jit.vectorRelaxedMin(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::RelaxedMax:
        m_jit.vectorRelaxedMax(info, leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::RelaxedQ15Mulr:
        m_jit.vectorRelaxedQ15Mulr(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR());
        return { };
    case SIMDLaneOperation::RelaxedDotI8x16I7x16:
        m_jit.vectorRelaxedDotI8x16I7x16(leftLocation.asFPR(), rightLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
        return { };
    default:
        RELEASE_ASSERT_NOT_REACHED();
        return { };
    }
}

[[nodiscard]] PartialResult BBQJIT::addSIMDRelaxedFMA(SIMDLaneOperation op, SIMDInfo info, ExpressionType mul1, ExpressionType mul2, ExpressionType addend, ExpressionType& result)
{
    Location mul1Location = loadIfNecessary(mul1);
    Location mul2Location = loadIfNecessary(mul2);
    Location addendLocation = loadIfNecessary(addend);
    consume(mul1);
    consume(mul2);
    consume(addend);

    result = topValue(TypeKind::V128);
    Location resultLocation = allocate(result);

    LOG_INSTRUCTION("VectorRelaxedMAdd", mul1, mul1Location, mul2, mul2Location, addend, addendLocation, RESULT(result));

    if (op == SIMDLaneOperation::RelaxedMAdd) {
#if CPU(X86_64)
        m_jit.vectorMul(info, mul1Location.asFPR(), mul2Location.asFPR(), wasmScratchFPR);
        m_jit.vectorAdd(info, wasmScratchFPR, addendLocation.asFPR(), resultLocation.asFPR());
#else
        m_jit.vectorFusedMulAdd(info, mul1Location.asFPR(), mul2Location.asFPR(), addendLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
#endif
    } else if (op == SIMDLaneOperation::RelaxedNMAdd) {
#if CPU(X86_64)
        m_jit.vectorMul(info, mul1Location.asFPR(), mul2Location.asFPR(), wasmScratchFPR);
        m_jit.vectorSub(info, addendLocation.asFPR(), wasmScratchFPR, resultLocation.asFPR());
#else
        m_jit.vectorFusedNegMulAdd(info, mul1Location.asFPR(), mul2Location.asFPR(), addendLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR);
#endif
    } else if (op == SIMDLaneOperation::RelaxedDotI8x16I7x16Add) {
        ScratchScope<0, 1> scratches(*this, mul1Location, mul2Location, addendLocation, resultLocation);
        m_jit.vectorRelaxedDotI8x16I7x16Add(mul1Location.asFPR(), mul2Location.asFPR(), addendLocation.asFPR(), resultLocation.asFPR(), wasmScratchFPR, scratches.fpr(0));
    } else
        RELEASE_ASSERT_NOT_REACHED();
    return { };
}

void BBQJIT::emitStoreConst(Value constant, Location loc)
{
    LOG_INSTRUCTION("Store", constant, RESULT(loc));
    // Doesn't have to be a real Type we just need the TypeKind for the StorageType.
    emitStoreConst(StorageType(Type { constant.type(), 0 }), constant, loc.asAddress());
}

void BBQJIT::emitStoreConst(StorageType type, Value constant, BaseIndex loc)
{
    ASSERT(constant.isConst());

    switch (type.elementSize()) {
    case 1:
        m_jit.store8(TrustedImm32(constant.asI32()), loc);
        break;
    case 2:
        m_jit.store16(TrustedImm32(constant.asI32()), loc);
        break;
    case 4:
        m_jit.store32(TrustedImm32(constant.asI32()), loc);
        break;
    case 8:
        m_jit.store64(TrustedImm64(constant.asI64()), loc);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented constant typekind.");
        break;
    }
}

void BBQJIT::emitStoreConst(StorageType type, Value constant, Address loc)
{
    ASSERT(constant.isConst());

    switch (type.elementSize()) {
    case 1:
        m_jit.store8(TrustedImm32(constant.asI32()), loc);
        break;
    case 2:
        m_jit.store16(TrustedImm32(constant.asI32()), loc);
        break;
    case 4:
        m_jit.store32(TrustedImm32(constant.asI32()), loc);
        break;
    case 8:
        m_jit.store64(TrustedImm64(constant.asI64()), loc);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented constant typekind.");
        break;
    }
}


void BBQJIT::emitStore(StorageType type, Location src, BaseIndex dst)
{
    ASSERT_WITH_MESSAGE(src.isRegister(), "Memory source locations not supported. Use emitMove instead");

    switch (type.elementSize()) {
    case 1:
        m_jit.store8(src.asGPR(), dst);
        break;
    case 2:
        m_jit.store16(src.asGPR(), dst);
        break;
    case 4:
        m_jit.store32FromReg(src.asReg(), dst);
        break;
    case 8:
        m_jit.store64FromReg(src.asReg(), dst);
        break;
    case 16:
        m_jit.storeVector(src.asFPR(), dst);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented constant width.");
        break;
    }
}

void BBQJIT::emitStore(StorageType type, Location src, Address dst)
{
    ASSERT_WITH_MESSAGE(src.isRegister(), "Memory source locations not supported. Use emitMove instead");

    switch (type.elementSize()) {
    case 1:
        m_jit.store8(src.asGPR(), dst);
        break;
    case 2:
        m_jit.store16(src.asGPR(), dst);
        break;
    case 4:
        m_jit.store32FromReg(src.asReg(), dst);
        break;
    case 8:
        m_jit.store64FromReg(src.asReg(), dst);
        break;
    case 16:
        m_jit.storeVector(src.asFPR(), dst);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented constant width.");
        break;
    }
}

void BBQJIT::emitStore(TypeKind type, Location src, Location dst)
{
    ASSERT(dst.isMemory());
    ASSERT(src.isRegister());

    // Doesn't have to be a real Type we just need the TypeKind for the StorageType.
    emitStore(StorageType(Type { type, 0 }), src, dst.asAddress());
}

void BBQJIT::emitMoveConst(Value constant, Location loc)
{
    ASSERT(constant.isConst());

    if (loc.isMemory())
        return emitStoreConst(constant, loc);

    ASSERT(loc.isRegister());
    ASSERT(loc.isFPR() == constant.isFloat());

    if (!isScratch(loc))
        LOG_INSTRUCTION("Move", constant, RESULT(loc));

    switch (constant.type()) {
    case TypeKind::I32:
        m_jit.move(Imm32(constant.asI32()), loc.asGPR());
        break;
    case TypeKind::I64:
        m_jit.move(Imm64(constant.asI64()), loc.asGPR());
        break;
    case TypeKind::Ref:
    case TypeKind::Funcref:
    case TypeKind::Arrayref:
    case TypeKind::Structref:
    case TypeKind::RefNull:
    case TypeKind::Exnref:
    case TypeKind::Externref:
    case TypeKind::Eqref:
    case TypeKind::Anyref:
    case TypeKind::Noexnref:
    case TypeKind::Noneref:
    case TypeKind::Nofuncref:
    case TypeKind::Noexternref:
        m_jit.move(TrustedImm64(constant.asRef()), loc.asGPR());
        break;
    case TypeKind::F32:
        m_jit.move32ToFloat(Imm32(constant.asI32()), loc.asFPR());
        break;
    case TypeKind::F64:
        m_jit.move64ToDouble(Imm64(constant.asI64()), loc.asFPR());
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented constant typekind.");
        break;
    }
}

void BBQJIT::emitMoveMemory(StorageType type, Location src, Address dst)
{
    ASSERT_WITH_MESSAGE(src.isMemory(), "Register source locations not supported. Use emitMove instead");

    switch (type.elementSize()) {
    case 1:
        m_jit.transfer8(src.asAddress(), dst);
        break;
    case 2:
        m_jit.transfer16(src.asAddress(), dst);
        break;
    case 4:
        m_jit.transfer32(src.asAddress(), dst);
        break;
    case 8:
        m_jit.transfer64(src.asAddress(), dst);
        break;
    case 16:
        m_jit.transferVector(src.asAddress(), dst);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Invalid StorageType width.");
        break;
    }
}

void BBQJIT::emitMoveMemory(StorageType type, Location src, BaseIndex dst)
{
    ASSERT_WITH_MESSAGE(src.isMemory(), "Register source locations not supported. Use emitMove instead");

    switch (type.elementSize()) {
    case 1:
        m_jit.transfer8(src.asAddress(), dst);
        break;
    case 2:
        m_jit.transfer16(src.asAddress(), dst);
        break;
    case 4:
        m_jit.transfer32(src.asAddress(), dst);
        break;
    case 8:
        m_jit.transfer64(src.asAddress(), dst);
        break;
    case 16:
        m_jit.transferVector(src.asAddress(), dst);
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Invalid StorageType width.");
        break;
    }
}

void BBQJIT::emitMoveMemory(TypeKind type, Location src, Location dst)
{
    ASSERT(dst.isMemory());
    ASSERT(src.isMemory());

    if (src == dst)
        return;

    switch (type) {
    case TypeKind::I32:
    case TypeKind::F32:
        m_jit.transfer32(src.asAddress(), dst.asAddress());
        break;
    case TypeKind::I64:
    case TypeKind::F64:
        m_jit.transfer64(src.asAddress(), dst.asAddress());
        break;
    case TypeKind::I31ref:
    case TypeKind::Exnref:
    case TypeKind::Externref:
    case TypeKind::Ref:
    case TypeKind::RefNull:
    case TypeKind::Funcref:
    case TypeKind::Structref:
    case TypeKind::Arrayref:
    case TypeKind::Eqref:
    case TypeKind::Anyref:
    case TypeKind::Noexnref:
    case TypeKind::Noneref:
    case TypeKind::Nofuncref:
    case TypeKind::Noexternref:
        m_jit.transfer64(src.asAddress(), dst.asAddress());
        break;
    case TypeKind::V128:
        m_jit.transferVector(src.asAddress(), dst.asAddress());
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented type kind move.");
    }
}

void BBQJIT::emitMoveRegister(TypeKind type, Location src, Location dst)
{
    ASSERT(dst.isRegister());
    ASSERT(src.isRegister());

    if (src == dst)
        return;

    switch (type) {
    case TypeKind::I32:
    case TypeKind::I31ref:
    case TypeKind::I64:
    case TypeKind::Exnref:
    case TypeKind::Externref:
    case TypeKind::Ref:
    case TypeKind::RefNull:
    case TypeKind::Funcref:
    case TypeKind::Arrayref:
    case TypeKind::Structref:
    case TypeKind::Eqref:
    case TypeKind::Anyref:
    case TypeKind::Noexnref:
    case TypeKind::Noneref:
    case TypeKind::Nofuncref:
    case TypeKind::Noexternref:
        m_jit.move(src.asGPR(), dst.asGPR());
        break;
    case TypeKind::F32:
    case TypeKind::F64:
        m_jit.moveDouble(src.asFPR(), dst.asFPR());
        break;
    case TypeKind::V128:
        m_jit.moveVector(src.asFPR(), dst.asFPR());
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented type kind move.");
    }
}

void BBQJIT::emitLoad(TypeKind type, Location src, Location dst)
{
    ASSERT(dst.isRegister());
    ASSERT(src.isMemory());

    switch (type) {
    case TypeKind::I32:
        m_jit.load32(src.asAddress(), dst.asGPR());
        break;
    case TypeKind::I64:
        m_jit.load64(src.asAddress(), dst.asGPR());
        break;
    case TypeKind::F32:
        m_jit.loadFloat(src.asAddress(), dst.asFPR());
        break;
    case TypeKind::F64:
        m_jit.loadDouble(src.asAddress(), dst.asFPR());
        break;
    case TypeKind::I31ref:
    case TypeKind::Ref:
    case TypeKind::RefNull:
    case TypeKind::Exnref:
    case TypeKind::Externref:
    case TypeKind::Funcref:
    case TypeKind::Arrayref:
    case TypeKind::Structref:
    case TypeKind::Eqref:
    case TypeKind::Anyref:
    case TypeKind::Noexnref:
    case TypeKind::Noneref:
    case TypeKind::Nofuncref:
    case TypeKind::Noexternref:
        m_jit.load64(src.asAddress(), dst.asGPR());
        break;
    case TypeKind::V128:
        m_jit.loadVector(src.asAddress(), dst.asFPR());
        break;
    default:
        RELEASE_ASSERT_NOT_REACHED_WITH_MESSAGE("Unimplemented type kind load.");
    }
}

Location BBQJIT::materializeToGPR(Value value, std::optional<ScratchScope<1, 0>>& sizeScratch, NeedsWritableGPR needsWritableGPR)
{
    if (value.isPinned())
        return value.asPinned();
    if (value.isConst()) {
        sizeScratch.emplace(*this);
        Location result = Location::fromGPR(sizeScratch->gpr(0));

        switch (value.type()) {
        case TypeKind::I32:
            m_jit.move(TrustedImm32(value.asI32()), result.asGPR());
            return result;
        case TypeKind::I31ref:
        case TypeKind::Ref:
        case TypeKind::RefNull:
        case TypeKind::Structref:
        case TypeKind::Arrayref:
        case TypeKind::Funcref:
        case TypeKind::Exnref:
        case TypeKind::Externref:
        case TypeKind::Eqref:
        case TypeKind::Anyref:
        case TypeKind::Noexnref:
        case TypeKind::Noneref:
        case TypeKind::Nofuncref:
        case TypeKind::Noexternref:
        case TypeKind::I64:
            m_jit.move(TrustedImm64(value.asI64()), result.asGPR());
            return result;
        default:
            RELEASE_ASSERT_NOT_REACHED();
            break;
        }
        return result;
    }

    Location location = loadIfNecessary(value);
    if (needsWritableGPR == NeedsWritableGPR::No || !value.isLocal())
        return location;

    sizeScratch.emplace(*this, location);
    Location result = Location::fromGPR(sizeScratch->gpr(0));
    emitMoveRegister(value.type(), location, result);
    return result;
}

void BBQJIT::emitMove(StorageType type, Value src, BaseIndex dst)
{
    if (src.isConst()) {
        emitStoreConst(type, src, dst);
        return;
    }

    Location srcLocation = locationOf(src);
    if (srcLocation.isMemory())
        emitMoveMemory(type, srcLocation, dst);
    else
        emitStore(type, srcLocation, dst);
}

void BBQJIT::emitMove(StorageType type, Value src, Address dst)
{
    if (src.isConst()) {
        emitStoreConst(type, src, dst);
        return;
    }

    Location srcLocation = locationOf(src);
    if (srcLocation.isMemory())
        emitMoveMemory(type, srcLocation, dst);
    else
        emitStore(type, srcLocation, dst);
}

[[nodiscard]] PartialResult BBQJIT::addCallRef(unsigned callProfileIndex, const RTT& signature, ArgumentList& args, ResultList& results, CallType callType)
{
    emitIncrementCallProfileCount(callProfileIndex);
    TypedExpression typedCallee = args.takeLast();
    Value callee = typedCallee.value();
    ASSERT(signature.argumentCount() == args.size());

    CallInformation callInfo = wasmCallingConvention().callInformationFor(signature, CallRole::Caller);
    Checked<int32_t> calleeStackSize = WTF::roundUpToMultipleOf<stackAlignmentBytes()>(callInfo.headerAndArgumentStackSizeInBytes);
    m_maxCalleeStackSizeForValidation = std::max<uint32_t>(calleeStackSize, m_maxCalleeStackSizeForValidation);
    ASSERT(static_cast<uint32_t>(alignedFrameSize(m_maxCalleeStackSizeForValidation + m_frameSizeForValidation)) <= m_frameSize);

    GPRReg importableFunction = GPRInfo::nonPreservedNonArgumentGPR1;
    {
        clobber(importableFunction);
        ScratchScope<0, 0> importableFunctionScope(*this, importableFunction);
        static_assert(GPRInfo::nonPreservedNonArgumentGPR0 == wasmScratchGPR);
        {
            ScratchScope<1, 0> otherScratch(*this);

            Location calleeLocation;
            if (callee.isConst()) {
                ASSERT(callee.asI64() == JSValue::encode(jsNull()));
                // This is going to throw anyway. It's suboptimial but probably won't happen in practice anyway.
                emitMoveConst(callee, calleeLocation = Location::fromGPR(otherScratch.gpr(0)));
            } else
                calleeLocation = loadIfNecessary(callee);
            consume(callee);
            if (typedCallee.type().isNullable()) {
                // The interpreter names the instruction in its message, and a program that is compiled ahead of time says what it says on its first call under the interpreter.
                if (m_codeForImage)
                    emitThrowOnNullReference(ExceptionType::NullReference, calleeLocation);
                else
                    emitThrowOnNullReferenceBeforeAccess(calleeLocation, WebAssemblyFunctionBase::offsetOfTargetInstance());
            }

            GPRReg calleePtr = calleeLocation.asGPR();
            m_jit.addPtr(TrustedImm32(WebAssemblyFunctionBase::offsetOfImportableFunction()), calleePtr, importableFunction);
            if (m_codeForImage) {
                // As in emitStoreImportRecordOfTableEntry(). The function has its record, and one of WebAssembly has none.
                m_jit.loadPtr(Address(calleePtr, WebAssemblyFunctionBase::offsetOfCallLinkInfo()), wasmScratchGPR);
                m_jit.storePtr(wasmScratchGPR, CCallHelpers::calleeFrameCodeBlockBeforeCall());
            }
        }
    }

    if (callType == CallType::Call)
        emitIndirectCall("CallRef", callProfileIndex, callee, importableFunction, signature, args, results);
    else
        emitIndirectTailCall("ReturnCallRef", callee, importableFunction, signature, args);
    return { };
}

MemoryMode BBQJIT::modeOfMemory0()
{
    if (m_codeForImage)
        m_codeForImage->dependsOnFlavor = true;
    return m_mode;
}

MemoryMode BBQJIT::memoryModeForAccess(unsigned memoryIndex)
{
    bool followsMemory0 = m_info.memoryModeForAccess(memoryIndex, MemoryMode::Signaling) == MemoryMode::Signaling;
    return followsMemory0 ? modeOfMemory0() : MemoryMode::BoundsChecking;
}

bool BBQJIT::faultHandlerCatchesNullAt(ptrdiff_t offsetOfAccess)
{
    if (!m_codeForImage)
        return Options::useWasmFaultSignalHandler() && offsetOfAccess <= maxAcceptableOffsetForNullReference();

    // As maxAcceptableOffsetForNullReference(), for whichever process runs the code.
    constexpr ptrdiff_t maxOffset = lowestAccessibleAddressOfEveryTarget - static_cast<ptrdiff_t>(JSValue::ValueNull) - static_cast<ptrdiff_t>(sizeof(v128_t) * 2);
    if (offsetOfAccess > maxOffset)
        return false;
    m_codeForImage->dependsOnFlavor = true;
    return m_codeForImage->flavor == ImageCodeFlavor::Trapping;
}

bool BBQJIT::supportsLSE() const
{
#if CPU(ARM64)
    return m_codeForImage ? m_jit.supportsLSE() : isARM64_LSE();
#else
    return false;
#endif
}

RegisterSet BBQJIT::registersSavedByEveryFunction() const
{
    // GPRInfo::jitDataRegister holds the profile, and code for an image keeps none: there the register is one more for a local.
    return m_codeForImage ? RegisterSet() : RegisterSet::bbqCalleeSaveRegisters();
}

JITAllocator BBQJIT::allocatorOfSizeClass(size_t sizeClassIndex) const
{
    // The sizes of cells follow Options::sizeClassProgression(), and a process that runs an image has another one than the process that builds it.
    if (m_codeForImage)
        return JITAllocator::variableNonNull();
    return JITAllocator::variableNonNullWithConstantCellSize(MarkedSpace::s_sizeClassForSizeStep[sizeClassIndex]);
}

const StructLayoutInImage* BBQJIT::layoutInImage(const RTT& structType)
{
    std::optional<uint32_t> type = m_codeForImage->typeIndices.getOptional(&structType);
    if (type)
        return &m_codeForImage->structLayouts[*type];
    if (m_codeForImage->failure == ImageCodeFailure::None)
        m_codeForImage->failure = ImageCodeFailure::NamesTypeOfOtherModule;
    return nullptr;
}

unsigned BBQJIT::offsetOfField(const RTT& structType, StructFieldCount fieldIndex)
{
    if (!m_codeForImage)
        return JSWebAssemblyStruct::offsetOfData() + structType.offsetOfFieldInPayload(fieldIndex);
    auto* layout = layoutInImage(structType);
    return JSWebAssemblyStruct::offsetOfData() + (layout ? layout->offsetsOfFieldsInPayload[fieldIndex] : 0);
}

size_t BBQJIT::allocationSizeOfStruct(const RTT& structType)
{
    if (!m_codeForImage)
        return JSWebAssemblyStruct::allocationSize(structType.instancePayloadSize());
    auto* layout = layoutInImage(structType);
    return JSWebAssemblyStruct::allocationSize(layout ? layout->payloadSize : 0);
}

ptrdiff_t BBQJIT::paddingOverShapeWord(size_t elementSize) const
{
    static_assert(JSWebAssemblyArray::offsetOfSize() + static_cast<ptrdiff_t>(sizeof(uint64_t)) == JSWebAssemblyArray::offsetPastShapeWord);
    static_assert(structPayloadOffsetPastShapeWord == sizeof(uint64_t));
    return m_codeForImage ? JSWebAssemblyArray::paddingOverShapeWordInCompiledProcess(elementSize) : 0;
}

void BBQJIT::emitMoveBoxedCallee(GPRReg dest)
{
    if (m_codeForImage) {
        loadImagePointer(m_jit, GPRInfo::wasmContextInstancePointer, m_codeForImage->pointers.callee(m_functionIndex), dest);
        return;
    }
    m_jit.move(CCallHelpers::TrustedImmPtr(CalleeBits::boxNativeCallee(&m_callee)), dest);
}

void BBQJIT::emitLoadStructure(GPRReg cell, GPRReg dest)
{
    if (!m_codeForImage) {
        m_jit.emitLoadStructure(cell, dest);
        return;
    }
    GPRReg base = m_jit.scratchRegister();
    // A constant that is cast is in the register that the structure goes to.
    ASSERT(noOverlap(base, cell) && noOverlap(base, dest));
    m_jit.load32(Address(cell, JSCell::structureIDOffset()), dest);
    loadImagePointer(m_jit, GPRInfo::wasmContextInstancePointer, ImagePointerTable::structureIDBase, base);
    m_jit.or64(base, dest);
}

void BBQJIT::loadRTTInImage(const RTT& rtt, GPRReg dest)
{
    std::optional<uint32_t> type = m_codeForImage->typeIndices.getOptional(&rtt);
    if (!type) {
        if (m_codeForImage->failure == ImageCodeFailure::None)
            m_codeForImage->failure = ImageCodeFailure::NamesTypeOfOtherModule;
        m_jit.move(TrustedImm32(0), dest);
        return;
    }
    loadImagePointer(m_jit, GPRInfo::wasmContextInstancePointer, m_codeForImage->pointers.rtt(TypeSignatureIndex(*type)), dest);
}

BBQJIT::Jump BBQJIT::branchRTT(RelationalCondition condition, GPRReg left, const RTT& right)
{
    if (!m_codeForImage)
        return m_jit.branchPtr(condition, left, TrustedImmPtr(&right));
    GPRReg scratch = m_jit.scratchRegister();
    ASSERT(left != scratch);
    loadRTTInImage(right, scratch);
    return m_jit.branchPtr(condition, left, scratch);
}

BBQJIT::Jump BBQJIT::branchRTT(RelationalCondition condition, Address left, const RTT& right)
{
    if (!m_codeForImage)
        return m_jit.branchPtr(condition, left, TrustedImmPtr(&right));
    GPRReg scratch = m_jit.scratchRegister();
    ASSERT(left.base != scratch);
    loadRTTInImage(right, scratch);
    return m_jit.branchPtr(condition, left, scratch);
}

void BBQJIT::emitCallOfOperation(void* taggedOperation)
{
    if (m_codeForImage) {
        callOperation(m_jit, CodePtr<OperationPtrTag>::fromTaggedPtr(taggedOperation));
        return;
    }
    m_jit.move(TrustedImmPtr(std::bit_cast<uintptr_t>(taggedOperation)), wasmScratchGPR);
    m_jit.call(wasmScratchGPR, OperationPtrTag);
}

void BBQJIT::emitNearCallInImage(uint32_t symbol)
{
#if ENABLE(AOT)
    m_codeForImage->recorder.call({ AOT::SymbolSpace::WebAssembly, symbol });
#else
    UNUSED_PARAM(symbol);
    RELEASE_ASSERT_NOT_REACHED();
#endif
}

void BBQJIT::emitNearJumpInImage(uint32_t symbol)
{
#if ENABLE(AOT)
    m_codeForImage->recorder.jump({ AOT::SymbolSpace::WebAssembly, symbol });
#else
    UNUSED_PARAM(symbol);
    RELEASE_ASSERT_NOT_REACHED();
#endif
}

void BBQJIT::emitJumpToImageStub(ImageStub stub)
{
    emitNearJumpInImage(imageSymbolOf(stub));
}

// The callee of an indirect call may be a function of JavaScript that a module without code in the image imports. Where nothing
// generates code, the way there is wasm_to_js_wrapper_entry, which finds the record of the import in the slot of the code block
// in the callee's frame. Every other callee writes that slot in its prologue. The table keeps the wrapper of such a function
// beside its entry, and the wrapper has the record, as prepareCallIndirectImpl() of the interpreter reads it. The slot is the
// lowest word of this frame: a call leaves it where it is, and emitIndirectTailCall() moves it to the frame of the callee.
void BBQJIT::emitStoreImportRecordOfTableEntry(unsigned tableIndex, GPRReg index, GPRReg importableFunction, GPRReg scratch)
{
    ASSERT(noOverlap(index, importableFunction, scratch, GPRInfo::wasmContextInstancePointer));
    static_assert(sizeof(WriteBarrier<WebAssemblyFunctionBase>) == 8);
    loadImagePointer(m_jit, GPRInfo::wasmContextInstancePointer, ImagePointerTable::wasmToJSCallee, scratch);
    Jump isNotJavaScript = m_jit.branchPtr(RelationalCondition::NotEqual, CCallHelpers::Address(importableFunction, WasmToWasmImportableFunction::offsetOfBoxedCallee()), scratch);
    m_jit.loadPtr(Address(GPRInfo::wasmContextInstancePointer, JSWebAssemblyInstance::offsetOfTable(m_info, tableIndex)), scratch);
    m_jit.loadPtr(Address(scratch, FuncRefTable::offsetOfWrappers()), scratch);
    m_jit.loadPtr(BaseIndex(scratch, index, MacroAssembler::TimesEight), scratch);
    m_jit.loadPtr(Address(scratch, WebAssemblyFunctionBase::offsetOfCallLinkInfo()), scratch);
    m_jit.storePtr(scratch, CCallHelpers::calleeFrameCodeBlockBeforeCall());
    isNotJavaScript.link(m_jit);
}

// The other instance may be of a module without code in the image, which has no pointer table: whatever the table is asked, it is asked in front of the switch.
void BBQJIT::emitSwitchToInstanceOf(GPRReg importableFunction)
{
    ASSERT(noOverlap(importableFunction, wasmScratchGPR, GPRInfo::wasmContextInstancePointer));
    emitPrepareToCageMemoryBase(m_jit, GPRInfo::wasmContextInstancePointer, wasmScratchGPR);
    m_jit.loadPtr(CCallHelpers::Address(importableFunction, WasmToWasmImportableFunction::offsetOfTargetInstance()), GPRInfo::wasmContextInstancePointer);
    m_jit.loadPairPtr(GPRInfo::wasmContextInstancePointer, TrustedImm32(JSWebAssemblyInstance::offsetOfCachedMemoryBaseSizePair(0)), wasmBaseMemoryPointer, wasmBoundsCheckingSizeRegister);
    emitCageMemoryBase(m_jit, wasmScratchGPR);
}

// wasmScratchGPR holds the index of an entry. The table follows the jump, and an entry is the distance from the start of the table to its target.
MacroAssembler::Label BBQJIT::emitJumpThroughTableInImage(unsigned numberOfEntries)
{
    GPRReg table = m_jit.scratchRegister();
    MacroAssembler::Label site = m_jit.movePCRelativeAddress(table, PCRelativeReach::Near);
    m_jit.load32SignedExtendTo64(BaseIndex(table, wasmScratchGPR, MacroAssembler::TimesFour), wasmScratchGPR);
    m_jit.addPtr(table, wasmScratchGPR);
    m_jit.farJump(wasmScratchGPR, JSSwitchPtrTag);

    MacroAssembler::Label start = m_jit.label();
    for (unsigned entry = 0; entry < numberOfEntries; ++entry)
        m_jit.m_assembler.buffer().putInt(0);
    m_jit.addLinkTask([site, start](LinkBuffer& linkBuffer) {
        bool isInReach = linkBuffer.link(site, RelocationKind::AddressNear, start);
        RELEASE_ASSERT(isInReach);
    });
    return start;
}

void BBQJIT::linkTableInImage(MacroAssembler::Label table, Vector<Box<CCallHelpers::Label>>&& targets)
{
    m_jit.addLinkTask([table, targets = WTF::move(targets)](LinkBuffer& linkBuffer) {
        auto* entries = static_cast<uint8_t*>(linkBuffer.locationOf<JSSwitchPtrTag>(table).dataLocation());
        int64_t start = linkBuffer.offsetOf(table);
        for (unsigned index = 0; index < targets.size(); ++index) {
            int32_t distance = safeCast<int32_t>(static_cast<int64_t>(linkBuffer.offsetOf(*targets[index])) - start);
            memcpy(entries + index * sizeof(distance), &distance, sizeof(distance));
        }
    });
}

} // namespace JSC::Wasm::BBQJITImpl

#endif // ENABLE(WEBASSEMBLY_BBQJIT)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
