/*
 * Copyright (C) 2016-2017 Apple Inc. All rights reserved.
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

#include "WasmFormat.h"

#if ENABLE(WEBASSEMBLY)

#include "HeapVerifier.h"
#include "JSWebAssemblyArray.h"
#include "JSWebAssemblyStruct.h"
#include "WasmCallee.h"
#include <wtf/FastMalloc.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/text/MakeString.h>

namespace JSC::Wasm {

WTF_MAKE_TZONE_ALLOCATED_IMPL(BlockSignature);

bool WasmCallableFunction::isJS() const
{
    return boxedCallee == CalleeBits { &WasmToJSCallee::singleton() };
}

bool Segments::tryReserve(size_t numberOfSegments, size_t numberOfBytes, size_t numberOfIndices, SectionPayloadLifetime lifetime)
{
    m_hasIndices = numberOfIndices;
    m_borrowsBytes = lifetime == SectionPayloadLifetime::RetainedInModule;
    if (m_borrowsBytes)
        numberOfBytes = numberOfSegments * sizeof(const uint8_t*);
    // Passive segments are the usual ones with a long header, and only an index can name them.
    size_t sizeOfHeaders = numberOfSegments * sizeof(Header) + numberOfIndices * sizeof(LongHeader);
    return m_buffer.tryReserveInitialCapacity(sizeOfHeaders + numberOfBytes) && m_segmentOffsets.tryReserveInitialCapacity(numberOfIndices);
}

bool Segments::tryAppend(const Segment& segment)
{
    if (m_hasIndices && !m_segmentOffsets.tryAppend(static_cast<uint32_t>(m_buffer.size())))
        return false;

    Header header { static_cast<uint32_t>(segment.bytes.size()), 0 };
    if (segment.isActive() && segment.offsetIfActive->isConst() && segment.offsetIfActive->bits() <= std::numeric_limits<uint32_t>::max() && !segment.memoryIndex) [[likely]] {
        header.offset = static_cast<uint32_t>(segment.offsetIfActive->bits());
        if (!m_buffer.tryAppend(asByteSpan(header)))
            return false;
    } else {
        LongHeader longHeader { };
        longHeader.memoryIndex = segment.memoryIndex;
        longHeader.isPassive = segment.isPassive();
        if (segment.isActive()) {
            longHeader.offset = segment.offsetIfActive->bits();
            longHeader.isGlobalImport = segment.offsetIfActive->isGlobalImport();
            longHeader.isExtendedExpression = segment.offsetIfActive->isExtendedExpression();
        }
        header.size |= hasLongHeaderBit;
        if (!m_buffer.tryAppend(asByteSpan(header)) || !m_buffer.tryAppend(asByteSpan(longHeader)))
            return false;
    }
    if (m_borrowsBytes) {
        const uint8_t* bytes = segment.bytes.data();
        if (!m_buffer.tryAppend(asByteSpan(bytes)))
            return false;
    } else if (!m_buffer.tryAppend(segment.bytes))
        return false;
    ++m_size;
    return true;
}

void Segments::readLongHeader(size_t& place, Segment& segment) const
{
    auto header = read<LongHeader>(place);
    segment.memoryIndex = header.memoryIndex;
    if (header.isPassive) {
        segment.kind = Segment::Kind::Passive;
        segment.offsetIfActive = std::nullopt;
    } else if (header.isGlobalImport)
        segment.offsetIfActive = I32InitExpr::globalImport(header.offset);
    else if (header.isExtendedExpression)
        segment.offsetIfActive = I32InitExpr::extendedExpression(header.offset);
    else
        segment.offsetIfActive = I32InitExpr::constValue(header.offset);
}

#if ASSERT_ENABLED
void validateWasmValue(uint64_t wasmValue, Type expectedType)
{
    // FIXME: Add more validations
    auto value = std::bit_cast<JSValue>(wasmValue);
    if (isRefType(expectedType)) {
        if (value.isNull()) {
            ASSERT(expectedType.isNullable());
            return;
        }

        if (isExternref(expectedType)) {
            if (value.isCell())
                HeapVerifier::validateCell(value.asCell());
        }

        if (isI31ref(expectedType))
            ASSERT(value.isInt32());

        if (isStructref(expectedType))
            ASSERT(is<JSWebAssemblyStruct>(value));

        if (isArrayref(expectedType))
            ASSERT(is<JSWebAssemblyArray>(value));

        if (isRefWithTypeIndex(expectedType)) {
            Ref expectedRTT = Wasm::TypeInformation::canonicalRTT(expectedType.index());
            if (expectedRTT->kind() == RTTKind::Function) {
                ASSERT(is<JSFunction>(value));
                return;
            }
            auto objectPtr = uncheckedDowncast<WebAssemblyGCObjectBase>(value);
            Ref objectRTT = objectPtr->rtt();
            ASSERT(objectRTT->isSubRTT(expectedRTT));
        }
    }
}
#endif

void BlockSignature::dump(PrintStream& out) const
{
    {
        out.print("("_s);
        CommaPrinter comma;
        for (FunctionArgCount arg = 0; arg < argumentCount(); ++arg)
            out.print(comma, makeString(argumentType(arg).kind()));
        out.print(")"_s);
    }

    {
        CommaPrinter comma;
        out.print(" -> ["_s);
        for (FunctionArgCount ret = 0; ret < returnCount(); ++ret)
            out.print(comma, makeString(returnType(ret).kind()));
        out.print("]"_s);
    }
}

} // namespace JSC::Wasm

namespace WTF {

void printInternal(PrintStream& out, JSC::Wasm::TableElementType type)
{
    switch (type) {
    case JSC::Wasm::TableElementType::Externref:
        out.print("Externref");
        break;
    case JSC::Wasm::TableElementType::Funcref:
        out.print("Funcref");
        break;
    }
}

} // namespace WTF

#endif // ENABLE(WEBASSEMBLY)
