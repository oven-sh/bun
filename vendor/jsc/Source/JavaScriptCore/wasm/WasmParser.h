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

#pragma once

#if ENABLE(WEBASSEMBLY)

#include "B3Procedure.h"
#include "JITCompilation.h"
#include "SIMDInfo.h"
#include "VirtualRegister.h"
#include "WasmFormat.h"
#include "WasmLimits.h"
#include "WasmModuleInformation.h"
#include "WasmOps.h"
#include "WasmSections.h"
#include "WasmTypeDefinitionInlines.h"
#include "WasmTypeSectionState.h"
#include "Width.h"
#include <array>
#include <memory>
#include <optional>
#include <span>
#include <type_traits>
#include <wtf/LEBDecoder.h>
#include <wtf/StdLibExtras.h>
#include <wtf/StringPrintStream.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/WTFString.h>
#include <wtf/unicode/UTF8Conversion.h>

namespace JSC::Wasm {

namespace FailureHelper {
template<typename T>
inline String makeString(const T& failure) { return WTF::toString(failure); }

// A name goes into the message whole: WTF::toString() would print it up to its first NUL.
inline String makeString(const String& text) { return text; }
inline String makeString(const AtomString& text) { return text.string(); }

// So that a message is put together by the same code whatever its parts are.
struct MessagePart {
    const void* value;
    String (*makeText)(const void* value, const void* context);
};

template<typename T> String makeTextOfPart(const void* value, const void*)
{
    using FailureHelper::makeString;
    using Wasm::makeString;
    return makeString(*static_cast<const T*>(value));
}
template<typename T> MessagePart messagePart(const T& value) { return { std::addressof(value), makeTextOfPart<T> }; }

NEVER_INLINE inline String makeMessage(ASCIILiteral prefix, std::optional<size_t> offset, std::span<const MessagePart> parts, const void* context = nullptr)
{
    StringBuilder builder;
    builder.append(prefix);
    if (offset)
        builder.append(*offset, ": "_s);
    for (const MessagePart& part : parts)
        builder.append(part.makeText(part.value, context));
    return builder.toString();
}
}

class ParserBase {
public:
    typedef String ErrorType;
    typedef std::unexpected<ErrorType> UnexpectedResult;
    typedef std::expected<void, ErrorType> PartialResult;

    std::span<const uint8_t> source() const { return m_source; }
    bool hasAllocatorFailure() const { return m_hasAllocatorFailure; }

protected:
    explicit ParserBase(std::span<const uint8_t>);

    size_t offsetFromPC(std::span<const uint8_t> pc) const
    {
        ASSERT(pc.size() <= m_source.size());
        ASSERT(std::to_address(pc.end()) == std::to_address(m_source.end()));
        return m_source.size() - pc.size();
    }

    [[nodiscard]] bool consumeCharacter(std::span<const uint8_t>& pc, char) const;
    [[nodiscard]] bool consumeString(std::span<const uint8_t>& pc, ASCIILiteral) const;
    [[nodiscard]] bool consumeUTF8String(std::span<const uint8_t>& pc, String&, size_t) const;
    [[nodiscard]] bool skipUTF8String(std::span<const uint8_t>& pc, size_t) const;

    [[nodiscard]] bool parseVarUInt1(std::span<const uint8_t>& pc, uint8_t&) const;
    [[nodiscard]] bool parseInt7(std::span<const uint8_t>& pc, int8_t&) const;
    [[nodiscard]] bool peekInt7(std::span<const uint8_t> pc, int8_t&) const;
    [[nodiscard]] bool parseUInt7(std::span<const uint8_t>& pc, uint8_t&) const;
    [[nodiscard]] bool peekUInt8(std::span<const uint8_t> pc, uint8_t&) const;
    [[nodiscard]] bool parseUInt8(std::span<const uint8_t>& pc, uint8_t&) const;
    [[nodiscard]] bool parseUInt32(std::span<const uint8_t>& pc, uint32_t&) const;
    [[nodiscard]] bool parseUInt64(std::span<const uint8_t>& pc, uint64_t&) const;
    [[nodiscard]] bool parseImmByteArray16(std::span<const uint8_t>& pc, v128_t&) const;
    [[nodiscard]] bool parseVarUInt32(std::span<const uint8_t>& pc, uint32_t&) const;
    [[nodiscard]] bool peekVarUInt32(std::span<const uint8_t> pc, uint32_t&) const;
    [[nodiscard]] bool parseVarUInt64(std::span<const uint8_t>& pc, uint64_t&) const;

    [[nodiscard]] bool parseVarInt32(std::span<const uint8_t>& pc, int32_t&) const;
    [[nodiscard]] bool parseVarInt64(std::span<const uint8_t>& pc, int64_t&) const;

    [[nodiscard]] bool parseValueType(std::span<const uint8_t>& pc, const ModuleInformation&, Type&) const;
    [[nodiscard]] bool parseRefType(std::span<const uint8_t>& pc, const ModuleInformation&, Type&) const;
    [[nodiscard]] bool parseExternalKind(std::span<const uint8_t>& pc, ExternalKind&) const;
    [[nodiscard]] bool parseHeapType(std::span<const uint8_t>& pc, const ModuleInformation&, int32_t&) const;

    mutable bool m_hasAllocatorFailure { false };

    template <typename ...Args>
    [[nodiscard]] NEVER_INLINE UnexpectedResult fail(std::span<const uint8_t> pc, Args... args) const
    {
        return UnexpectedResult(FailureHelper::makeMessage("WebAssembly.Module doesn't parse at byte "_s, offsetFromPC(pc), std::array<FailureHelper::MessagePart, sizeof...(args)> { FailureHelper::messagePart(args)... }));
    }

#define WASM_PARSER_FAIL_IF(condition, ...) do { \
    if (condition) [[unlikely]]                     \
        return fail(__VA_ARGS__);                \
    } while (0)

#define WASM_ALLOCATOR_FAIL_IF(condition, ...) do { \
    if (condition) [[unlikely]] { \
        m_hasAllocatorFailure = true; \
        return fail(__VA_ARGS__); \
    } \
    } while (0)

#define WASM_FAIL_IF_HELPER_FAILS(helper) do {                      \
        auto helperResult = helper;                                 \
        if (!helperResult) [[unlikely]]                             \
            return makeUnexpected(WTF::move(helperResult.error()));   \
    } while (0)

private:
    template<typename T> [[nodiscard]] bool parseVarInt(std::span<const uint8_t>& pc, T&) const;

    std::span<const uint8_t> m_source;

protected:
    // Parser-local state for Subtype / Projection / RecursionGroup objects;
    // set by SectionParser::parseType for the duration of the type section,
    // null otherwise. Also carries the currently-active RecursionGroupInformation.
    TypeSectionState* m_typeSectionState { nullptr };
};

template<typename SuccessType> class Parser : public ParserBase {
public:
    using Result = std::expected<SuccessType, ErrorType>;

    explicit Parser(std::span<const uint8_t> span)
        : ParserBase { span }
    { }

    size_t offset() const { return m_offset; }

protected:
    template<typename Func>
    ALWAYS_INLINE bool withCursor(NOESCAPE const Func& func)
    {
        ASSERT(m_offset <= source().size());
        auto pc = source().subspan(m_offset);
        bool result = func(pc);
        m_offset = offsetFromPC(pc);
        return result;
    }

    [[nodiscard]] ALWAYS_INLINE bool consumeCharacter(char c) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::consumeCharacter(pc, c); }); }
    [[nodiscard]] ALWAYS_INLINE bool consumeString(ASCIILiteral str) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::consumeString(pc, str); }); }
    [[nodiscard]] ALWAYS_INLINE bool consumeUTF8String(String& result, size_t stringLength) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::consumeUTF8String(pc, result, stringLength); }); }
    [[nodiscard]] ALWAYS_INLINE bool skipUTF8String(size_t stringLength) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::skipUTF8String(pc, stringLength); }); }

    [[nodiscard]] ALWAYS_INLINE bool parseVarUInt1(uint8_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseVarUInt1(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseInt7(int8_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseInt7(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool peekInt7(int8_t& result) const { return ParserBase::peekInt7(source().subspan(m_offset), result); }
    [[nodiscard]] ALWAYS_INLINE bool parseUInt7(uint8_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseUInt7(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool peekUInt8(uint8_t& result) const { return ParserBase::peekUInt8(source().subspan(m_offset), result); }
    [[nodiscard]] ALWAYS_INLINE bool parseUInt8(uint8_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseUInt8(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseUInt32(uint32_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseUInt32(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseUInt64(uint64_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseUInt64(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseImmByteArray16(v128_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseImmByteArray16(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseVarUInt32(uint32_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseVarUInt32(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool peekVarUInt32(uint32_t& result) const { return ParserBase::peekVarUInt32(source().subspan(m_offset), result); }
    [[nodiscard]] ALWAYS_INLINE bool parseVarUInt64(uint64_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseVarUInt64(pc, result); }); }

    [[nodiscard]] ALWAYS_INLINE bool parseVarInt32(int32_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseVarInt32(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseVarInt64(int64_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseVarInt64(pc, result); }); }

    [[nodiscard]] ALWAYS_INLINE bool parseValueType(const ModuleInformation& info, Type& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseValueType(pc, info, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseRefType(const ModuleInformation& info, Type& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseRefType(pc, info, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseExternalKind(ExternalKind& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseExternalKind(pc, result); }); }
    [[nodiscard]] ALWAYS_INLINE bool parseHeapType(const ModuleInformation& info, int32_t& result) { return withCursor([&](std::span<const uint8_t>& pc) { return ParserBase::parseHeapType(pc, info, result); }); }

    template <typename ...Args>
    [[nodiscard]] NEVER_INLINE UnexpectedResult fail(Args... args) const
    {
        return ParserBase::fail(source().subspan(m_offset), args...);
    }

    size_t m_offset = 0;
};

ALWAYS_INLINE ParserBase::ParserBase(std::span<const uint8_t> source)
    : m_source(source)
{
}

ALWAYS_INLINE bool ParserBase::consumeCharacter(std::span<const uint8_t>& pc, char c) const
{
    if (pc.empty())
        return false;
    if (c == pc[0]) {
        pc = pc.subspan(1);
        return true;
    }
    return false;
}

ALWAYS_INLINE bool ParserBase::consumeString(std::span<const uint8_t>& pc, ASCIILiteral str) const
{
    auto start = pc;
    if (pc.empty())
        return false;
    for (char c : str.span()) {
        if (!consumeCharacter(pc, c)) {
            pc = start;
            return false;
        }
    }
    return true;
}

ALWAYS_INLINE bool ParserBase::consumeUTF8String(std::span<const uint8_t>& pc, String& result, size_t stringLength) const
{
    if (!stringLength) {
        result = emptyString();
        return true;
    }
    if (pc.size() < stringLength)
        return false;

    auto string = byteCast<char8_t>(pc.first(stringLength));
    auto checked = WTF::Unicode::checkUTF8(string);
    if (checked.characters.size() != string.size())
        return false;

    if (checked.isAllASCII) {
        std::span<Latin1Character> buffer;
        RefPtr impl = StringImpl::tryCreateUninitialized(string.size(), buffer);
        if (!impl)
            return false;
        memcpySpan(buffer, byteCast<Latin1Character>(string));
        result = impl.releaseNonNull();
    } else {
        std::span<char16_t> buffer;
        RefPtr impl = StringImpl::tryCreateUninitialized(checked.lengthUTF16, buffer);
        if (!impl)
            return false;
        auto converted = WTF::Unicode::convert(string, buffer);
        ASSERT_UNUSED(converted, converted.code == WTF::Unicode::ConversionResultCode::Success && converted.buffer.size() == checked.lengthUTF16);
        result = impl.releaseNonNull();
    }

    pc = pc.subspan(string.size());
    return true;
}

ALWAYS_INLINE bool ParserBase::skipUTF8String(std::span<const uint8_t>& pc, size_t stringLength) const
{
    if (!stringLength)
        return true;
    if (pc.size() < stringLength)
        return false;

    auto string = byteCast<char8_t>(pc.first(stringLength));
    if (auto checkResult = WTF::Unicode::checkUTF8WithoutUTF16Length(string); checkResult.size() != string.size())
        return false;

    pc = pc.subspan(string.size());
    return true;
}

template<typename T>
ALWAYS_INLINE bool ParserBase::parseVarInt(std::span<const uint8_t>& pc, T& result) const
{
    auto remaining = pc;
    if (remaining.empty()) [[unlikely]]
        return false;
    uint8_t firstByte = remaining[0];
    if (!(firstByte & 0x80)) [[likely]] {
        if constexpr (std::is_signed_v<T>)
            result = static_cast<int8_t>(firstByte << 1) >> 1;
        else
            result = firstByte;
        pc = remaining.subspan(1);
        return true;
    }
    std::pair<std::optional<T>, size_t> decoded;
    if constexpr (std::is_signed_v<T>)
        decoded = WTF::LEBDecoder::decodeIntMultiByte<T>(remaining, 0);
    else
        decoded = WTF::LEBDecoder::decodeUIntMultiByte<T>(remaining, 0);
    auto [multiByteResult, bytesConsumed] = decoded;
    pc = remaining.subspan(bytesConsumed);
    if (!multiByteResult) [[unlikely]]
        return false;
    result = *multiByteResult;
    return true;
}

ALWAYS_INLINE bool ParserBase::parseVarUInt32(std::span<const uint8_t>& pc, uint32_t& result) const
{
    return parseVarInt(pc, result);
}

ALWAYS_INLINE bool ParserBase::peekVarUInt32(std::span<const uint8_t> pc, uint32_t& result) const
{
    return parseVarUInt32(pc, result);
}

ALWAYS_INLINE bool ParserBase::parseVarUInt64(std::span<const uint8_t>& pc, uint64_t& result) const
{
    return parseVarInt(pc, result);
}

ALWAYS_INLINE bool ParserBase::parseVarInt32(std::span<const uint8_t>& pc, int32_t& result) const
{
    return parseVarInt(pc, result);
}

ALWAYS_INLINE bool ParserBase::parseVarInt64(std::span<const uint8_t>& pc, int64_t& result) const
{
    return parseVarInt(pc, result);
}

ALWAYS_INLINE bool ParserBase::parseUInt32(std::span<const uint8_t>& pc, uint32_t& result) const
{
    if (pc.size() < sizeof(uint32_t))
        return false;
    memcpySpan(asMutableByteSpan(result), pc.first<sizeof(uint32_t)>()); // src can be unaligned
    pc = pc.subspan(sizeof(uint32_t));
    return true;
}

ALWAYS_INLINE bool ParserBase::parseUInt64(std::span<const uint8_t>& pc, uint64_t& result) const
{
    if (pc.size() < sizeof(uint64_t))
        return false;
    memcpySpan(asMutableByteSpan(result), pc.first<sizeof(uint64_t)>()); // src can be unaligned
    pc = pc.subspan(sizeof(uint64_t));
    return true;
}

ALWAYS_INLINE bool ParserBase::parseImmByteArray16(std::span<const uint8_t>& pc, v128_t& result) const
{
    if (pc.size() < 16)
        return false;
    memcpySpan(std::span { result.u8x16 }, pc.first<16>());
    pc = pc.subspan(16);
    return true;
}

ALWAYS_INLINE bool ParserBase::peekUInt8(std::span<const uint8_t> pc, uint8_t& result) const
{
    if (pc.empty())
        return false;
    result = pc[0];
    return true;
}

ALWAYS_INLINE bool ParserBase::parseUInt8(std::span<const uint8_t>& pc, uint8_t& result) const
{
    if (pc.empty())
        return false;
    result = pc[0];
    pc = pc.subspan(1);
    return true;
}

ALWAYS_INLINE bool ParserBase::parseInt7(std::span<const uint8_t>& pc, int8_t& result) const
{
    if (pc.empty())
        return false;
    uint8_t v = pc[0];
    pc = pc.subspan(1);
    result = (v & 0x40) ? std::bit_cast<int8_t>(uint8_t(v | 0x80)) : v;
    return !(v & 0x80);
}

ALWAYS_INLINE bool ParserBase::peekInt7(std::span<const uint8_t> pc, int8_t& result) const
{
    if (pc.empty())
        return false;
    uint8_t v = pc[0];
    result = (v & 0x40) ? std::bit_cast<int8_t>(uint8_t(v | 0x80)) : v;
    return !(v & 0x80);
}

ALWAYS_INLINE bool ParserBase::parseUInt7(std::span<const uint8_t>& pc, uint8_t& result) const
{
    if (pc.empty())
        return false;
    result = pc[0];
    pc = pc.subspan(1);
    return result < 0x80;
}

ALWAYS_INLINE bool ParserBase::parseVarUInt1(std::span<const uint8_t>& pc, uint8_t& result) const
{
    uint32_t temp;
    if (!parseVarUInt32(pc, temp))
        return false;
    if (temp > 1)
        return false;
    result = static_cast<uint8_t>(temp);
    return true;
}

ALWAYS_INLINE bool ParserBase::parseHeapType(std::span<const uint8_t>& pc, const ModuleInformation& info, int32_t& result) const
{
    int32_t heapType;
    if (!parseVarInt32(pc, heapType))
        return false;

    if (heapType < 0) {
        if (isValidHeapTypeKind(heapType)) {
            result = heapType;
            return true;
        }
        return false;
    }

    if (static_cast<size_t>(heapType) >= info.typeCount() && (!m_typeSectionState || !m_typeSectionState->recursionGroupInformation.inRecursionGroup || !(static_cast<uint32_t>(heapType) >= m_typeSectionState->recursionGroupInformation.start && static_cast<uint32_t>(heapType) < m_typeSectionState->recursionGroupInformation.end)))
        return false;

    result = heapType;
    return true;
}

ALWAYS_INLINE bool ParserBase::parseValueType(std::span<const uint8_t>& pc, const ModuleInformation& info, Type& result) const
{
    int8_t kind;
    if (!parseInt7(pc, kind))
        return false;
    if (!isValidTypeKind(kind))
        return false;

    TypeKind typeKind = static_cast<TypeKind>(kind);
    TypeIndex typeIndex = 0;
    if (isValidHeapTypeKind(kind)) {
        typeIndex = typeIndexFromTypeKind(typeKind);
        typeKind = TypeKind::RefNull;
    } else if (typeKind == TypeKind::Ref || typeKind == TypeKind::RefNull) {
        int32_t heapType;
        if (!parseHeapType(pc, info, heapType))
            return false;
        if (heapType < 0)
            typeIndex = typeIndexFromTypeKind(static_cast<TypeKind>(heapType));
        else {
            // For recursive references inside recursion groups, we construct a
            // placeholder projection with an invalid group index. These should
            // be replaced with a real type index in expand() before use.
            if (m_typeSectionState && m_typeSectionState->recursionGroupInformation.inRecursionGroup && static_cast<uint32_t>(heapType) >= m_typeSectionState->recursionGroupInformation.start) {
                ASSERT(static_cast<uint32_t>(heapType) >= info.typeCount() && static_cast<uint32_t>(heapType) < m_typeSectionState->recursionGroupInformation.end);
                ProjectionIndex groupIndex = static_cast<ProjectionIndex>(heapType - m_typeSectionState->recursionGroupInformation.start);
                const Projection* def = m_typeSectionState->createPlaceholderProjection(groupIndex);
                typeIndex = tagAsProjection(def); // Tagged so isRefWithRecursiveReference can detect.
            } else {
                ASSERT(static_cast<uint32_t>(heapType) < info.typeCount());
                typeIndex = info.rtt(ModuleInformation::typeSignatureIndexFromHeapType(heapType)).asTypeIndex();
            }
        }
    }

    Type type = { typeKind, typeIndex };
    if (!isValueType(type))
        return false;
    result = type;
    return true;
}

ALWAYS_INLINE bool ParserBase::parseRefType(std::span<const uint8_t>& pc, const ModuleInformation& info, Type& result) const
{
    const bool parsed = parseValueType(pc, info, result);
    return parsed && isRefType(result);
}

ALWAYS_INLINE bool ParserBase::parseExternalKind(std::span<const uint8_t>& pc, ExternalKind& result) const
{
    uint8_t value;
    if (!parseUInt7(pc, value))
        return false;
    if (!isValidExternalKind(value))
        return false;
    result = static_cast<ExternalKind>(value);
    return true;
}

ALWAYS_INLINE I32InitExpr makeI32InitExpr(uint8_t opcode, bool isExtendedConstantExpression, uint64_t bits)
{
    RELEASE_ASSERT(opcode == I32Const || opcode == GetGlobal);
    if (isExtendedConstantExpression)
        return I32InitExpr::extendedExpression(bits);
    if (opcode == I32Const)
        return I32InitExpr::constValue(bits);
    return I32InitExpr::globalImport(bits);
}

ALWAYS_INLINE I64InitExpr makeI64InitExpr(uint8_t opcode, bool isExtendedConstantExpression, uint64_t bits)
{
    RELEASE_ASSERT(opcode == I64Const || opcode == GetGlobal);
    if (isExtendedConstantExpression)
        return I64InitExpr::extendedExpression(bits);
    if (opcode == I64Const)
        return I64InitExpr::constValue(bits);
    return I64InitExpr::globalImport(bits);
}

} // namespace JSC::Wasm

#endif // ENABLE(WEBASSEMBLY)
