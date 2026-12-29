/*
 *  Copyright (C) 1999-2000 Harri Porten (porten@kde.org)
 *  Copyright (C) 2002-2023 Apple Inc. All rights reserved.
 *  Copyright (C) 2010 Zoltan Herczeg (zherczeg@inf.u-szeged.hu)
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

#include "Lookup.h"
#include "ParserArena.h"
#include "ParserModes.h"
#include "ParserTokens.h"
#include "SourceCode.h"
#include <array>
#include <optional>
#include <wtf/ASCIICType.h>
#include <wtf/Markable.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/Vector.h>
#include <wtf/text/ASCIIFastPath.h>
#include <wtf/text/FastCharacterComparison.h>
#include <wtf/unicode/CharacterNames.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

struct ParsedUnicodeEscapeValue;

enum class LexerFlags : uint8_t {
    IgnoreReservedWords = 1 << 0, 
    DontBuildStrings = 1 << 1,
    DontBuildKeywords = 1 << 2
};

bool isLexerKeyword(const Identifier&);

using MarkableJSTokenType = Markable<JSTokenType, EnumMarkableTraits<JSTokenType, 0>>;

template <typename T>
class JSC_CACHE_LINE_ALIGNED Lexer {
    WTF_MAKE_NONCOPYABLE(Lexer);
    WTF_MAKE_TZONE_ALLOCATED_TEMPLATE(Lexer);
public:
    Lexer(VM&, JSParserBuiltinMode, JSParserScriptMode);
    ~Lexer();

    // Functions to set up parsing.
    void setCode(const SourceCode&, ParserArena*);
    void setIsReparsingFunction() { m_isReparsingFunction = true; }
    bool isReparsingFunction() const { return m_isReparsingFunction; }

    ALWAYS_INLINE MarkableJSTokenType tryLexSingleCharacterToken(JSToken*);
    ALWAYS_INLINE JSTokenType lex(JSToken*, OptionSet<LexerFlags>, bool strictMode);
    ALWAYS_INLINE JSTokenType lexWithoutClearingLineTerminator(JSToken*, OptionSet<LexerFlags>, bool strictMode);
    JSTokenType lexSlow(JSToken*, OptionSet<LexerFlags>, bool strictMode);
    bool nextTokenIsColon();
    ALWAYS_INLINE int currentOffset() const { return offsetFromSourcePtr(m_code); }
    ALWAYS_INLINE JSTextPosition currentPosition() const
    {
        return JSTextPosition(currentOffset());
    }

    bool hasLineTerminatorBeforeToken() const { return m_hasLineTerminatorBeforeToken; }
    bool nextCharacterIsCloseParen() const { return m_current == ')'; }
    bool nextCharacterIsCommaOrCloseBracket() const { return m_current == ',' || m_current == ']'; }
    ALWAYS_INLINE T nextCharacter() const { return m_current; }
    ALWAYS_INLINE JSTokenType scanSimpleArrayElementFollowedByComma(double& value);
    JSTokenType scanRegExp(JSToken*, char16_t patternPrefix = 0);
    enum class RawStringsBuildMode { BuildRawStrings, DontBuildRawStrings };
    JSTokenType scanTemplateString(JSToken*, RawStringsBuildMode);

    // Functions for use after parsing.
    bool sawError() const { return m_error; }
    void setSawError(bool sawError) { m_error = sawError; }
    String getErrorMessage() const { return m_lexErrorMessage; }
    void setErrorMessage(const String& errorMessage) { m_lexErrorMessage = errorMessage; }
    String sourceURLDirective() const { return m_sourceURLDirective; }
    String sourceMappingURLDirective() const { return m_sourceMappingURLDirective; }
    void clear();

    // For a parse of all of a source: where its lines start, for the source's LineStartTable.
    void collectLineStarts() { m_lineStarts = Vector<unsigned> { 0 }; }
    std::optional<Vector<unsigned>> takeLineStarts() { return std::exchange(m_lineStarts, std::nullopt); }
    void clearErrorCodeAndBuffers()
    {
        m_error = 0;
        m_lexErrorMessage = String();

        m_buffer8.shrink(0);
        m_buffer16.shrink(0);
    }
    void setOffset(int offset)
    {
        m_error = 0;
        m_lexErrorMessage = String();

        m_code = sourcePtrFromOffset(offset);

        m_buffer8.shrink(0);
        m_buffer16.shrink(0);
        if (m_code < m_codeEnd) [[likely]]
            m_current = *m_code;
        else
            m_current = 0;
    }
    void setHasLineTerminatorBeforeToken(bool terminator)
    {
        m_hasLineTerminatorBeforeToken = terminator;
    }

    ALWAYS_INLINE StringView getToken(const JSToken& token)
    {
        SourceProvider* sourceProvider = m_source->provider();
        ASSERT_WITH_MESSAGE(token.m_startPosition.offset <= token.m_endPosition.offset, "Calling this function with the baked token.");
        return sourceProvider->getRange(token.m_startPosition.offset, token.m_endPosition.offset);
    }

    size_t codeLength() { return m_codeEnd - m_codeStart; }

private:
    void record8(int);
    void append8(std::span<const T>);
    void record16(int);
    void record16(T);
    void recordUnicodeCodePoint(char32_t);
    void append16(std::span<const Latin1Character>);
    void append16(std::span<const char16_t> characters) { m_buffer16.append(characters); }

    static constexpr char32_t errorCodePoint = 0xFFFFFFFFu;
    NODELETE char32_t currentCodePoint() const;
    ALWAYS_INLINE void shift();
    ALWAYS_INLINE bool atEnd() const;
    ALWAYS_INLINE T peek(int offset) const;

    ParsedUnicodeEscapeValue parseUnicodeEscape();
    void shiftLineTerminator();

    ALWAYS_INLINE int offsetFromSourcePtr(const T* ptr) const { return ptr - m_codeStart; }
    ALWAYS_INLINE const T* sourcePtrFromOffset(int offset) const { return m_codeStart + offset; }

    String invalidCharacterMessage() const;
    ALWAYS_INLINE const T* currentSourcePtr() const;

    ALWAYS_INLINE void setCodeStart(StringView);

    template<typename CharacterType>
    ALWAYS_INLINE UniquedStringImpl* makeIdentifier(std::span<const CharacterType>);

    ALWAYS_INLINE UniquedStringImpl* makeLatin1Identifier(std::span<const Latin1Character>);
    ALWAYS_INLINE UniquedStringImpl* makeLatin1Identifier(std::span<const char16_t>);
    ALWAYS_INLINE UniquedStringImpl* makeRightSizedIdentifier(std::span<const char16_t>, char16_t orAllChars);

    ALWAYS_INLINE void skipWhitespace();

    template <int shiftAmount> void internalShift();
    template <bool shouldCreateIdentifier> ALWAYS_INLINE JSTokenType parseKeyword(JSTokenData*);
    template <bool shouldBuildIdentifiers> ALWAYS_INLINE JSTokenType parseIdentifier(JSTokenData*, OptionSet<LexerFlags>, bool strictMode);
    template <bool shouldBuildIdentifiers> NEVER_INLINE JSTokenType parseIdentifierSlowCase(JSTokenData*, OptionSet<LexerFlags>, bool strictMode, const T* identifierStart);
    enum StringParseResult {
        StringParsedSuccessfully,
        StringUnterminated,
        StringCannotBeParsed
    };
    template <bool shouldBuildStrings> ALWAYS_INLINE StringParseResult parseString(JSTokenData*, bool strictMode);
    template <bool shouldBuildStrings> NEVER_INLINE StringParseResult parseStringSlowCase(JSTokenData*, bool strictMode);


    template <bool shouldBuildStrings> ALWAYS_INLINE StringParseResult parseComplexEscape(bool strictMode);
    ALWAYS_INLINE StringParseResult parseTemplateLiteral(JSTokenData*, RawStringsBuildMode);
    
    using NumberParseResult = Variant<double, UniquedStringImpl*>;
    ALWAYS_INLINE std::optional<NumberParseResult> parseHex();
    ALWAYS_INLINE std::optional<NumberParseResult> parseBinary();
    ALWAYS_INLINE std::optional<NumberParseResult> parseOctal();
    JSTokenType lexDecimalWithoutSeparators(JSTokenData*, const T* start, const T* integerEnd, uint64_t integer);
    JSTokenType scanDecimalArrayElementFollowedByComma(double& value, const T* start, const T* integerEnd, uint64_t integer);
    ALWAYS_INLINE std::optional<NumberParseResult> parseDecimal();
    ALWAYS_INLINE bool parseNumberAfterDecimalPoint();
    ALWAYS_INLINE bool parseNumberAfterExponentIndicator();
    ALWAYS_INLINE bool parseMultilineComment();
    NEVER_INLINE std::optional<JSTokenType> scanSingleLineComment(JSToken*, bool checkForDirectives);

    ALWAYS_INLINE void parseCommentDirective();
    ALWAYS_INLINE String parseCommentDirectiveValue();

    template <unsigned length>
    ALWAYS_INLINE bool consume(const char (&input)[length]);

    void fillTokenInfo(JSToken*, JSTextPosition endPosition);

    static constexpr size_t initialReadBufferCapacity = 32;
    // The limit is 1 << (52 - 1) = 2251799813685248
    static constexpr ptrdiff_t numberOfDigitsForSafeInt52 = 15;

    // Fields up to m_sourceURLDirective are arranged according to access frequency
    // and affinity; do not rearrange without careful analysis.
    VM& m_vm;
    IdentifierArena* m_arena;
    const SourceCode* m_source;
    const T* m_code;
    const T* m_codeStart;
    const T* m_codeEnd;
    String m_lexErrorMessage;
    T m_current;
    bool m_hasLineTerminatorBeforeToken;
    bool m_atLineStart;
    bool m_parsingBuiltinFunction;

    // offset 64 if T == Latin1Character
    Vector<Latin1Character> m_buffer8;
    Vector<char16_t> m_buffer16;
    Vector<char16_t> m_bufferForRawTemplateString16;
    bool m_isReparsingFunction;
    bool m_error;

    String m_sourceURLDirective;
    String m_sourceMappingURLDirective;
    JSParserScriptMode m_scriptMode;
    unsigned m_sourceOffset;
    const T* m_codeStartPlusOffset;
    std::optional<Vector<unsigned>> m_lineStarts;

    static void verifyLayout();
};

template<>
inline void Lexer<Latin1Character>::verifyLayout()
{
#if !ASSERT_ENABLED && !ASAN_ENABLED && CPU(ARM64) && CPU(ADDRESS64)
    static_assert(OBJECT_OFFSETOF(Lexer<Latin1Character>, m_buffer8) == JSC_CACHE_LINE_SIZE, "Lexer hot field layout drifted.");
#endif
}

WTF_MAKE_TZONE_ALLOCATED_TEMPLATE_IMPL(template<typename T>, Lexer<T>);

template<typename T>
template<typename CharacterType>
ALWAYS_INLINE UniquedStringImpl* Lexer<T>::makeIdentifier(std::span<const CharacterType> characters)
{
    return m_arena->makeIdentifier(m_vm, characters);
}

template <>
ALWAYS_INLINE UniquedStringImpl* Lexer<Latin1Character>::makeRightSizedIdentifier(std::span<const char16_t> characters, char16_t)
{
    return m_arena->makeLatin1Identifier(m_vm, characters);
}

template <>
ALWAYS_INLINE UniquedStringImpl* Lexer<char16_t>::makeRightSizedIdentifier(std::span<const char16_t> characters, char16_t orAllChars)
{
    if (!(orAllChars & ~0xff))
        return m_arena->makeLatin1Identifier(m_vm, characters);

    return m_arena->makeIdentifier(m_vm, characters);
}

template <>
ALWAYS_INLINE void Lexer<Latin1Character>::setCodeStart(StringView sourceString)
{
    ASSERT(sourceString.is8Bit());
    m_codeStart = sourceString.span8().data();
}

template <>
ALWAYS_INLINE void Lexer<char16_t>::setCodeStart(StringView sourceString)
{
    ASSERT(!sourceString.is8Bit());
    m_codeStart = sourceString.span16().data();
}

template <typename T>
ALWAYS_INLINE UniquedStringImpl* Lexer<T>::makeLatin1Identifier(std::span<const Latin1Character> characters)
{
    return m_arena->makeIdentifier(m_vm, characters);
}

template <typename T>
ALWAYS_INLINE UniquedStringImpl* Lexer<T>::makeLatin1Identifier(std::span<const char16_t> characters)
{
    return m_arena->makeLatin1Identifier(m_vm, characters);
}

#if ASSERT_ENABLED
bool isSafeBuiltinIdentifier(UniquedStringImpl*);
#else
ALWAYS_INLINE bool isSafeBuiltinIdentifier(UniquedStringImpl*) { return true; }
#endif // ASSERT_ENABLED

namespace LexerDetail {

struct SingleCharacterTokenEntry {
    Latin1Character character;
    JSTokenType token;
};

inline constexpr std::array singleCharacterTokenEntries {
    SingleCharacterTokenEntry { '(', OPENPAREN },
    SingleCharacterTokenEntry { ')', CLOSEPAREN },
    SingleCharacterTokenEntry { '[', OPENBRACKET },
    SingleCharacterTokenEntry { ']', CLOSEBRACKET },
    SingleCharacterTokenEntry { ',', COMMA },
    SingleCharacterTokenEntry { ':', COLON },
    SingleCharacterTokenEntry { ';', SEMICOLON },
    SingleCharacterTokenEntry { '{', OPENBRACE },
    SingleCharacterTokenEntry { '}', CLOSEBRACE },
    SingleCharacterTokenEntry { '`', BACKQUOTE },
    SingleCharacterTokenEntry { '~', TILDE },
    SingleCharacterTokenEntry { '.', DOT },
};

static_assert([] {
    for (auto entry : singleCharacterTokenEntries) {
        if (!entry.token || static_cast<uint16_t>(entry.token) != static_cast<unsigned>(entry.token))
            return false;
    }
    return true;
}());

inline constexpr auto singleCharacterTokens = [] {
    std::array<uint16_t, 256> tokens { };
    for (auto entry : singleCharacterTokenEntries)
        tokens[entry.character] = static_cast<uint16_t>(entry.token);
    return tokens;
}();

} // namespace LexerDetail

template <typename T>
ALWAYS_INLINE MarkableJSTokenType Lexer<T>::tryLexSingleCharacterToken(JSToken* tokenRecord)
{
    ASSERT(!m_error);
    ASSERT(m_buffer8.isEmpty());
    ASSERT(m_buffer16.isEmpty());

    T current = m_current;
    if (isLatin1(current)) [[likely]] {
        if (uint16_t rawToken = LexerDetail::singleCharacterTokens[static_cast<Latin1Character>(current)]) {
            const T* code = m_code;
            const T* codeEnd = m_codeEnd;
            ASSERT(code < codeEnd);
            const T* nextCode = code + 1;
            T nextChar = 0;
            if (nextCode < codeEnd) [[likely]]
                nextChar = *nextCode;
            if (rawToken == DOT) {
                if (isASCIIDigit(nextChar) || nextChar == '.') [[unlikely]]
                    return std::nullopt;
            }
            int startOffset = offsetFromSourcePtr(code);
            m_code = nextCode;
            m_current = nextChar;
            m_atLineStart = false;
            tokenRecord->m_startPosition = JSTextPosition(startOffset);
            tokenRecord->m_endPosition = JSTextPosition(startOffset + 1);
            return static_cast<JSTokenType>(rawToken);
        }
    }
    return std::nullopt;
}

template <typename T>
ALWAYS_INLINE JSTokenType Lexer<T>::lex(JSToken* tokenRecord, OptionSet<LexerFlags> lexerFlags, bool strictMode)
{
    m_hasLineTerminatorBeforeToken = false;
    return lexWithoutClearingLineTerminator(tokenRecord, lexerFlags, strictMode);
}

template <typename T>
ALWAYS_INLINE JSTokenType Lexer<T>::lexWithoutClearingLineTerminator(JSToken* tokenRecord, OptionSet<LexerFlags> lexerFlags, bool strictMode)
{
    if (auto token = tryLexSingleCharacterToken(tokenRecord))
        return *token;
    return lexSlow(tokenRecord, lexerFlags, strictMode);
}

// Consumes a decimal literal or `null` immediately followed by ',' (including the ',') and returns the
// literal's token type. Otherwise consumes nothing and returns ERRORTOK.
template <typename T>
ALWAYS_INLINE JSTokenType Lexer<T>::scanSimpleArrayElementFollowedByComma(double& value)
{
    const T* start = m_code;
    const T* ptr = start;
    JSTokenType type;
    if (ptr < m_codeEnd && isASCIIDigit(*ptr)) {
        uint64_t result = *ptr++ - '0';
        if (result) {
            while (ptr < m_codeEnd && isASCIIDigit(*ptr))
                result = result * 10 + (*ptr++ - '0');
        }
        if (ptr - start > numberOfDigitsForSafeInt52 || (ptr < m_codeEnd && (*ptr == '.' || isASCIIAlphaCaselessEqual(*ptr, 'e'))))
            return scanDecimalArrayElementFollowedByComma(value, start, ptr, result);
        value = result;
        type = INTEGER;
    } else if (m_codeEnd - ptr >= 2 && *ptr == '.' && isASCIIDigit(ptr[1]))
        return scanDecimalArrayElementFollowedByComma(value, start, start, 0);
    else if (m_codeEnd - ptr >= 4 &&  compareCharacters(ptr, 'n', 'u', 'l', 'l')) {
        ptr += 4;
        type = NULLTOKEN;
    } else
        return ERRORTOK;

    if (ptr >= m_codeEnd || *ptr != ',')
        return ERRORTOK;

    m_code = ptr + 1;
    m_current = m_code < m_codeEnd ? *m_code : T { };
    m_hasLineTerminatorBeforeToken = false;
    return type;
}

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
