/*
 * Copyright (C) 2009-2024 Apple Inc. All rights reserved.
 * Copyright (C) 2012 Mathias Bynens (mathias@qiwi.be)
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
#include "LiteralParser.h"

#include "AOTRemovableFeature.h"
#include "CodeBlock.h"
#include "DecimalNumberScanner.h"
#include "GCMemoryOperations.h"
#include "JSArray.h"
#include "JSCInlines.h"
#include "JSONCacheInlines.h"
#include "Lexer.h"
#include "ObjectConstructor.h"
#include "OwedOutOfMemoryError.h"
#include "ParseInt.h"
#include "SourceCharacters.h"
#include <unicode/utf8.h>
#include <wtf/ASCIICType.h>
#include <wtf/Range.h>
#include <wtf/SIMDUTF.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/text/FastCharacterComparison.h>
#include <wtf/text/MakeString.h>
#include <wtf/unicode/UTF8Conversion.h>

#include "KeywordLookup.h"

#if ENABLE(AOT)
#include "AOTJSONHooks.h"
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

template<typename CharType, JSONReviverMode reviverMode>
inline const CharType* LiteralParser<CharType, reviverMode>::Lexer::currentTokenStart() const
{
    if constexpr (reviverMode == JSONReviverMode::Enabled)
        return m_currentTokenStart;
    return nullptr;
}

template<typename CharType, JSONReviverMode reviverMode>
inline const CharType* LiteralParser<CharType, reviverMode>::Lexer::currentTokenEnd() const
{
    if constexpr (reviverMode == JSONReviverMode::Enabled)
        return m_currentTokenEnd;
    return nullptr;
}

template<typename CharType, JSONReviverMode reviverMode>
LiteralParser<CharType, reviverMode>::LiteralParser(JSGlobalObject* globalObject, std::span<const CharType> characters, ParserMode mode, CodeBlock* nullOrCodeBlock)
    : m_globalObject(globalObject)
    , m_nullOrCodeBlock(nullOrCodeBlock)
    , m_jsonCache(globalObject->vm().jsonCache())
    , m_lexer(characters, mode)
    , m_mode(mode)
{
}

template<typename CharType, JSONReviverMode reviverMode>
NEVER_INLINE bool LiteralParser<CharType, reviverMode>::tryJSONPParse(Vector<JSONPData>& results, bool needsFullSourceInfo)
    requires (reviverMode == JSONReviverMode::Disabled)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, &LiteralParser<CharType, reviverMode>::tryJSONPParse);
    ASSERT(m_mode == JSONP);
    VM& vm = m_globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (m_lexer.next() != TokIdentifier)
        return false;
    do {
        Vector<JSONPPathEntry> path;
        // Unguarded next to start off the lexer
        Identifier name = Identifier::fromString(vm, m_lexer.currentToken()->identifier());
        JSONPPathEntry entry;
        if (name == Identifiers::varAtom()) {
            if (m_lexer.next() != TokIdentifier)
                return false;
            entry.m_type = JSONPPathEntryTypeDeclareVar;
            entry.m_pathEntryName = Identifier::fromString(vm, m_lexer.currentToken()->identifier());
            path.append(entry);
        } else {
            entry.m_type = JSONPPathEntryTypeDot;
            entry.m_pathEntryName = Identifier::fromString(vm, m_lexer.currentToken()->identifier());
            path.append(entry);
        }
        if (isLexerKeyword(entry.m_pathEntryName))
            return false;
        TokenType tokenType = m_lexer.next();
        if (entry.m_type == JSONPPathEntryTypeDeclareVar && tokenType != TokAssign)
            return false;
        while (tokenType != TokAssign) {
            switch (tokenType) {
            case TokLBracket: {
                entry.m_type = JSONPPathEntryTypeLookup;
                TokenType numberType = m_lexer.next();
                if (numberType != TokNumber && numberType != TokNumberInt32)
                    return false;
                auto token = m_lexer.currentToken();
                int index;
                if (token->type == TokNumberInt32)
                    index = token->int32Token;
                else {
                    double doubleIndex = token->numberToken;
                    index = truncateDoubleToInt32(doubleIndex);
                    if (index != doubleIndex)
                        return false;
                }
                if (index < 0)
                    return false;
                entry.m_pathIndex = index;
                if (m_lexer.next() != TokRBracket)
                    return false;
                break;
            }
            case TokDot: {
                entry.m_type = JSONPPathEntryTypeDot;
                if (m_lexer.next() != TokIdentifier)
                    return false;
                entry.m_pathEntryName = Identifier::fromString(vm, m_lexer.currentToken()->identifier());
                break;
            }
            case TokLParen: {
                if (path.last().m_type != JSONPPathEntryTypeDot || needsFullSourceInfo)
                    return false;
                path.last().m_type = JSONPPathEntryTypeCall;
                entry = path.last();
                goto startJSON;
            }
            default:
                return false;
            }
            path.append(entry);
            tokenType = m_lexer.next();
        }
    startJSON:
        m_lexer.next();
        results.append(JSONPData());
        JSValue startParseExpressionValue = parse(vm, StartParseExpression, nullptr);
        RETURN_IF_EXCEPTION(scope, false);
        results.last().m_value.set(vm, startParseExpressionValue);
        if (!results.last().m_value)
            return false;
        results.last().m_path.swap(path);
        if (entry.m_type == JSONPPathEntryTypeCall) {
            if (m_lexer.currentToken()->type != TokRParen)
                return false;
            m_lexer.next();
        }
        if (m_lexer.currentToken()->type != TokSemi)
            break;
        m_lexer.next();
    } while (m_lexer.currentToken()->type == TokIdentifier);
    return m_lexer.currentToken()->type == TokEnd;
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE bool LiteralParser<CharType, reviverMode>::equalIdentifier(UniquedStringImpl* rep, typename Lexer::LiteralParserTokenPtr token)
{
    // In the literal parser, we don't want to follow property addition transitions if the property name is a symbol.
    if (rep->isSymbol())
        return false;
    if constexpr (!Lexer::isUTF8) {
        if (token->type == TokIdentifier)
            return WTF::equal(rep, token->identifier());
    }
    ASSERT(token->type == TokString);
    if (token->stringIs8Bit)
        return WTF::equal(rep, token->string8());
    return WTF::equal(rep, token->string16());
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE AtomStringImpl* LiteralParser<CharType, reviverMode>::existingIdentifier(VM& vm, JSONCache& cache, typename Lexer::LiteralParserTokenPtr token)
{
    if constexpr (!Lexer::isUTF8) {
        if (token->type == TokIdentifier)
            return cache.existingIdentifier(vm, token->identifier());
    }
    ASSERT(token->type == TokString);
    if (token->stringIs8Bit)
        return cache.existingIdentifier(vm, token->string8());
    return cache.existingIdentifier(vm, token->string16());
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE Identifier LiteralParser<CharType, reviverMode>::makeIdentifier(VM& vm, typename Lexer::LiteralParserTokenPtr token)
{
    if constexpr (!Lexer::isUTF8) {
        if (token->type == TokIdentifier)
            return Identifier::fromString(vm, m_jsonCache.makeIdentifier(vm, token->identifier()));
    }
    ASSERT(token->type == TokString);
    if (token->stringIs8Bit)
        return Identifier::fromString(vm, m_jsonCache.makeIdentifier(vm, token->string8()));
    return Identifier::fromString(vm, m_jsonCache.makeIdentifier(vm, token->string16()));
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE JSString* LiteralParser<CharType, reviverMode>::tryMakeJSString(VM& vm, JSONCache& cache)
{
    auto token = m_lexer.currentToken();
    if constexpr (Lexer::isUTF8) {
        if (token->stringOrIdentifierLength > JSONCache::maxLongStringLength) [[unlikely]] {
            if (String string = m_lexer.takeStringOfCurrentToken(); !string.isNull())
                return jsNontrivialString(vm, string.releaseImpl());
        }
    }
    bool isSourceText = m_lexer.currentStringIsSourceText();
    if (token->stringIs8Bit)
        return cache.tryMakeJSString(vm, token->string8(), isSourceText);
    return cache.tryMakeJSString(vm, token->string16(), isSourceText);
}

NODELETE [[maybe_unused]] static ALWAYS_INLINE bool cannotBeIdentPartOrEscapeStart(Latin1Character)
{
    RELEASE_ASSERT_NOT_REACHED();
}

NODELETE [[maybe_unused]] static ALWAYS_INLINE bool cannotBeIdentPartOrEscapeStart(char16_t)
{
    RELEASE_ASSERT_NOT_REACHED();
}

// 256 Latin-1 codes
// The JSON RFC 4627 defines a list of allowed characters to be considered
// insignificant white space: http://www.ietf.org/rfc/rfc4627.txt (2. JSON Grammar).
static constexpr const TokenType tokenTypesOfLatin1Characters[256] = {
/*   0 - Null               */ TokError,
/*   1 - Start of Heading   */ TokError,
/*   2 - Start of Text      */ TokError,
/*   3 - End of Text        */ TokError,
/*   4 - End of Transm.     */ TokError,
/*   5 - Enquiry            */ TokError,
/*   6 - Acknowledgment     */ TokError,
/*   7 - Bell               */ TokError,
/*   8 - Back Space         */ TokError,
/*   9 - Horizontal Tab     */ TokErrorSpace,
/*  10 - Line Feed          */ TokErrorSpace,
/*  11 - Vertical Tab       */ TokError,
/*  12 - Form Feed          */ TokError,
/*  13 - Carriage Return    */ TokErrorSpace,
/*  14 - Shift Out          */ TokError,
/*  15 - Shift In           */ TokError,
/*  16 - Data Line Escape   */ TokError,
/*  17 - Device Control 1   */ TokError,
/*  18 - Device Control 2   */ TokError,
/*  19 - Device Control 3   */ TokError,
/*  20 - Device Control 4   */ TokError,
/*  21 - Negative Ack.      */ TokError,
/*  22 - Synchronous Idle   */ TokError,
/*  23 - End of Transmit    */ TokError,
/*  24 - Cancel             */ TokError,
/*  25 - End of Medium      */ TokError,
/*  26 - Substitute         */ TokError,
/*  27 - Escape             */ TokError,
/*  28 - File Separator     */ TokError,
/*  29 - Group Separator    */ TokError,
/*  30 - Record Separator   */ TokError,
/*  31 - Unit Separator     */ TokError,
/*  32 - Space              */ TokErrorSpace,
/*  33 - !                  */ TokError,
/*  34 - "                  */ TokString,
/*  35 - #                  */ TokError,
/*  36 - $                  */ TokIdentifier,
/*  37 - %                  */ TokError,
/*  38 - &                  */ TokError,
/*  39 - '                  */ TokString,
/*  40 - (                  */ TokLParen,
/*  41 - )                  */ TokRParen,
/*  42 - *                  */ TokError,
/*  43 - +                  */ TokError,
/*  44 - ,                  */ TokComma,
/*  45 - -                  */ TokNumber,
/*  46 - .                  */ TokDot,
/*  47 - /                  */ TokError,
/*  48 - 0                  */ TokNumber,
/*  49 - 1                  */ TokNumber,
/*  50 - 2                  */ TokNumber,
/*  51 - 3                  */ TokNumber,
/*  52 - 4                  */ TokNumber,
/*  53 - 5                  */ TokNumber,
/*  54 - 6                  */ TokNumber,
/*  55 - 7                  */ TokNumber,
/*  56 - 8                  */ TokNumber,
/*  57 - 9                  */ TokNumber,
/*  58 - :                  */ TokColon,
/*  59 - ;                  */ TokSemi,
/*  60 - <                  */ TokError,
/*  61 - =                  */ TokAssign,
/*  62 - >                  */ TokError,
/*  63 - ?                  */ TokError,
/*  64 - @                  */ TokError,
/*  65 - A                  */ TokIdentifier,
/*  66 - B                  */ TokIdentifier,
/*  67 - C                  */ TokIdentifier,
/*  68 - D                  */ TokIdentifier,
/*  69 - E                  */ TokIdentifier,
/*  70 - F                  */ TokIdentifier,
/*  71 - G                  */ TokIdentifier,
/*  72 - H                  */ TokIdentifier,
/*  73 - I                  */ TokIdentifier,
/*  74 - J                  */ TokIdentifier,
/*  75 - K                  */ TokIdentifier,
/*  76 - L                  */ TokIdentifier,
/*  77 - M                  */ TokIdentifier,
/*  78 - N                  */ TokIdentifier,
/*  79 - O                  */ TokIdentifier,
/*  80 - P                  */ TokIdentifier,
/*  81 - Q                  */ TokIdentifier,
/*  82 - R                  */ TokIdentifier,
/*  83 - S                  */ TokIdentifier,
/*  84 - T                  */ TokIdentifier,
/*  85 - U                  */ TokIdentifier,
/*  86 - V                  */ TokIdentifier,
/*  87 - W                  */ TokIdentifier,
/*  88 - X                  */ TokIdentifier,
/*  89 - Y                  */ TokIdentifier,
/*  90 - Z                  */ TokIdentifier,
/*  91 - [                  */ TokLBracket,
/*  92 - \                  */ TokError,
/*  93 - ]                  */ TokRBracket,
/*  94 - ^                  */ TokError,
/*  95 - _                  */ TokIdentifier,
/*  96 - `                  */ TokError,
/*  97 - a                  */ TokIdentifier,
/*  98 - b                  */ TokIdentifier,
/*  99 - c                  */ TokIdentifier,
/* 100 - d                  */ TokIdentifier,
/* 101 - e                  */ TokIdentifier,
/* 102 - f                  */ TokIdentifier,
/* 103 - g                  */ TokIdentifier,
/* 104 - h                  */ TokIdentifier,
/* 105 - i                  */ TokIdentifier,
/* 106 - j                  */ TokIdentifier,
/* 107 - k                  */ TokIdentifier,
/* 108 - l                  */ TokIdentifier,
/* 109 - m                  */ TokIdentifier,
/* 110 - n                  */ TokIdentifier,
/* 111 - o                  */ TokIdentifier,
/* 112 - p                  */ TokIdentifier,
/* 113 - q                  */ TokIdentifier,
/* 114 - r                  */ TokIdentifier,
/* 115 - s                  */ TokIdentifier,
/* 116 - t                  */ TokIdentifier,
/* 117 - u                  */ TokIdentifier,
/* 118 - v                  */ TokIdentifier,
/* 119 - w                  */ TokIdentifier,
/* 120 - x                  */ TokIdentifier,
/* 121 - y                  */ TokIdentifier,
/* 122 - z                  */ TokIdentifier,
/* 123 - {                  */ TokLBrace,
/* 124 - |                  */ TokError,
/* 125 - }                  */ TokRBrace,
/* 126 - ~                  */ TokError,
/* 127 - Delete             */ TokError,
/* 128 - Cc category        */ TokError,
/* 129 - Cc category        */ TokError,
/* 130 - Cc category        */ TokError,
/* 131 - Cc category        */ TokError,
/* 132 - Cc category        */ TokError,
/* 133 - Cc category        */ TokError,
/* 134 - Cc category        */ TokError,
/* 135 - Cc category        */ TokError,
/* 136 - Cc category        */ TokError,
/* 137 - Cc category        */ TokError,
/* 138 - Cc category        */ TokError,
/* 139 - Cc category        */ TokError,
/* 140 - Cc category        */ TokError,
/* 141 - Cc category        */ TokError,
/* 142 - Cc category        */ TokError,
/* 143 - Cc category        */ TokError,
/* 144 - Cc category        */ TokError,
/* 145 - Cc category        */ TokError,
/* 146 - Cc category        */ TokError,
/* 147 - Cc category        */ TokError,
/* 148 - Cc category        */ TokError,
/* 149 - Cc category        */ TokError,
/* 150 - Cc category        */ TokError,
/* 151 - Cc category        */ TokError,
/* 152 - Cc category        */ TokError,
/* 153 - Cc category        */ TokError,
/* 154 - Cc category        */ TokError,
/* 155 - Cc category        */ TokError,
/* 156 - Cc category        */ TokError,
/* 157 - Cc category        */ TokError,
/* 158 - Cc category        */ TokError,
/* 159 - Cc category        */ TokError,
/* 160 - Zs category (nbsp) */ TokError,
/* 161 - Po category        */ TokError,
/* 162 - Sc category        */ TokError,
/* 163 - Sc category        */ TokError,
/* 164 - Sc category        */ TokError,
/* 165 - Sc category        */ TokError,
/* 166 - So category        */ TokError,
/* 167 - So category        */ TokError,
/* 168 - Sk category        */ TokError,
/* 169 - So category        */ TokError,
/* 170 - Ll category        */ TokError,
/* 171 - Pi category        */ TokError,
/* 172 - Sm category        */ TokError,
/* 173 - Cf category        */ TokError,
/* 174 - So category        */ TokError,
/* 175 - Sk category        */ TokError,
/* 176 - So category        */ TokError,
/* 177 - Sm category        */ TokError,
/* 178 - No category        */ TokError,
/* 179 - No category        */ TokError,
/* 180 - Sk category        */ TokError,
/* 181 - Ll category        */ TokError,
/* 182 - So category        */ TokError,
/* 183 - Po category        */ TokError,
/* 184 - Sk category        */ TokError,
/* 185 - No category        */ TokError,
/* 186 - Ll category        */ TokError,
/* 187 - Pf category        */ TokError,
/* 188 - No category        */ TokError,
/* 189 - No category        */ TokError,
/* 190 - No category        */ TokError,
/* 191 - Po category        */ TokError,
/* 192 - Lu category        */ TokError,
/* 193 - Lu category        */ TokError,
/* 194 - Lu category        */ TokError,
/* 195 - Lu category        */ TokError,
/* 196 - Lu category        */ TokError,
/* 197 - Lu category        */ TokError,
/* 198 - Lu category        */ TokError,
/* 199 - Lu category        */ TokError,
/* 200 - Lu category        */ TokError,
/* 201 - Lu category        */ TokError,
/* 202 - Lu category        */ TokError,
/* 203 - Lu category        */ TokError,
/* 204 - Lu category        */ TokError,
/* 205 - Lu category        */ TokError,
/* 206 - Lu category        */ TokError,
/* 207 - Lu category        */ TokError,
/* 208 - Lu category        */ TokError,
/* 209 - Lu category        */ TokError,
/* 210 - Lu category        */ TokError,
/* 211 - Lu category        */ TokError,
/* 212 - Lu category        */ TokError,
/* 213 - Lu category        */ TokError,
/* 214 - Lu category        */ TokError,
/* 215 - Sm category        */ TokError,
/* 216 - Lu category        */ TokError,
/* 217 - Lu category        */ TokError,
/* 218 - Lu category        */ TokError,
/* 219 - Lu category        */ TokError,
/* 220 - Lu category        */ TokError,
/* 221 - Lu category        */ TokError,
/* 222 - Lu category        */ TokError,
/* 223 - Ll category        */ TokError,
/* 224 - Ll category        */ TokError,
/* 225 - Ll category        */ TokError,
/* 226 - Ll category        */ TokError,
/* 227 - Ll category        */ TokError,
/* 228 - Ll category        */ TokError,
/* 229 - Ll category        */ TokError,
/* 230 - Ll category        */ TokError,
/* 231 - Ll category        */ TokError,
/* 232 - Ll category        */ TokError,
/* 233 - Ll category        */ TokError,
/* 234 - Ll category        */ TokError,
/* 235 - Ll category        */ TokError,
/* 236 - Ll category        */ TokError,
/* 237 - Ll category        */ TokError,
/* 238 - Ll category        */ TokError,
/* 239 - Ll category        */ TokError,
/* 240 - Ll category        */ TokError,
/* 241 - Ll category        */ TokError,
/* 242 - Ll category        */ TokError,
/* 243 - Ll category        */ TokError,
/* 244 - Ll category        */ TokError,
/* 245 - Ll category        */ TokError,
/* 246 - Ll category        */ TokError,
/* 247 - Sm category        */ TokError,
/* 248 - Ll category        */ TokError,
/* 249 - Ll category        */ TokError,
/* 250 - Ll category        */ TokError,
/* 251 - Ll category        */ TokError,
/* 252 - Ll category        */ TokError,
/* 253 - Ll category        */ TokError,
/* 254 - Ll category        */ TokError,
/* 255 - Ll category        */ TokError
};

// 256 Latin-1 codes
static constexpr const bool safeStringLatin1CharactersInStrictJSON[256] = {
/*   0 - Null               */ false,
/*   1 - Start of Heading   */ false,
/*   2 - Start of Text      */ false,
/*   3 - End of Text        */ false,
/*   4 - End of Transm.     */ false,
/*   5 - Enquiry            */ false,
/*   6 - Acknowledgment     */ false,
/*   7 - Bell               */ false,
/*   8 - Back Space         */ false,
/*   9 - Horizontal Tab     */ false,
/*  10 - Line Feed          */ false,
/*  11 - Vertical Tab       */ false,
/*  12 - Form Feed          */ false,
/*  13 - Carriage Return    */ false,
/*  14 - Shift Out          */ false,
/*  15 - Shift In           */ false,
/*  16 - Data Line Escape   */ false,
/*  17 - Device Control 1   */ false,
/*  18 - Device Control 2   */ false,
/*  19 - Device Control 3   */ false,
/*  20 - Device Control 4   */ false,
/*  21 - Negative Ack.      */ false,
/*  22 - Synchronous Idle   */ false,
/*  23 - End of Transmit    */ false,
/*  24 - Cancel             */ false,
/*  25 - End of Medium      */ false,
/*  26 - Substitute         */ false,
/*  27 - Escape             */ false,
/*  28 - File Separator     */ false,
/*  29 - Group Separator    */ false,
/*  30 - Record Separator   */ false,
/*  31 - Unit Separator     */ false,
/*  32 - Space              */ true,
/*  33 - !                  */ true,
/*  34 - "                  */ false,
/*  35 - #                  */ true,
/*  36 - $                  */ true,
/*  37 - %                  */ true,
/*  38 - &                  */ true,
/*  39 - '                  */ true,
/*  40 - (                  */ true,
/*  41 - )                  */ true,
/*  42 - *                  */ true,
/*  43 - +                  */ true,
/*  44 - ,                  */ true,
/*  45 - -                  */ true,
/*  46 - .                  */ true,
/*  47 - /                  */ true,
/*  48 - 0                  */ true,
/*  49 - 1                  */ true,
/*  50 - 2                  */ true,
/*  51 - 3                  */ true,
/*  52 - 4                  */ true,
/*  53 - 5                  */ true,
/*  54 - 6                  */ true,
/*  55 - 7                  */ true,
/*  56 - 8                  */ true,
/*  57 - 9                  */ true,
/*  58 - :                  */ true,
/*  59 - ;                  */ true,
/*  60 - <                  */ true,
/*  61 - =                  */ true,
/*  62 - >                  */ true,
/*  63 - ?                  */ true,
/*  64 - @                  */ true,
/*  65 - A                  */ true,
/*  66 - B                  */ true,
/*  67 - C                  */ true,
/*  68 - D                  */ true,
/*  69 - E                  */ true,
/*  70 - F                  */ true,
/*  71 - G                  */ true,
/*  72 - H                  */ true,
/*  73 - I                  */ true,
/*  74 - J                  */ true,
/*  75 - K                  */ true,
/*  76 - L                  */ true,
/*  77 - M                  */ true,
/*  78 - N                  */ true,
/*  79 - O                  */ true,
/*  80 - P                  */ true,
/*  81 - Q                  */ true,
/*  82 - R                  */ true,
/*  83 - S                  */ true,
/*  84 - T                  */ true,
/*  85 - U                  */ true,
/*  86 - V                  */ true,
/*  87 - W                  */ true,
/*  88 - X                  */ true,
/*  89 - Y                  */ true,
/*  90 - Z                  */ true,
/*  91 - [                  */ true,
/*  92 - \                  */ false,
/*  93 - ]                  */ true,
/*  94 - ^                  */ true,
/*  95 - _                  */ true,
/*  96 - `                  */ true,
/*  97 - a                  */ true,
/*  98 - b                  */ true,
/*  99 - c                  */ true,
/* 100 - d                  */ true,
/* 101 - e                  */ true,
/* 102 - f                  */ true,
/* 103 - g                  */ true,
/* 104 - h                  */ true,
/* 105 - i                  */ true,
/* 106 - j                  */ true,
/* 107 - k                  */ true,
/* 108 - l                  */ true,
/* 109 - m                  */ true,
/* 110 - n                  */ true,
/* 111 - o                  */ true,
/* 112 - p                  */ true,
/* 113 - q                  */ true,
/* 114 - r                  */ true,
/* 115 - s                  */ true,
/* 116 - t                  */ true,
/* 117 - u                  */ true,
/* 118 - v                  */ true,
/* 119 - w                  */ true,
/* 120 - x                  */ true,
/* 121 - y                  */ true,
/* 122 - z                  */ true,
/* 123 - {                  */ true,
/* 124 - |                  */ true,
/* 125 - }                  */ true,
/* 126 - ~                  */ true,
/* 127 - Delete             */ true,
/* 128 - Cc category        */ true,
/* 129 - Cc category        */ true,
/* 130 - Cc category        */ true,
/* 131 - Cc category        */ true,
/* 132 - Cc category        */ true,
/* 133 - Cc category        */ true,
/* 134 - Cc category        */ true,
/* 135 - Cc category        */ true,
/* 136 - Cc category        */ true,
/* 137 - Cc category        */ true,
/* 138 - Cc category        */ true,
/* 139 - Cc category        */ true,
/* 140 - Cc category        */ true,
/* 141 - Cc category        */ true,
/* 142 - Cc category        */ true,
/* 143 - Cc category        */ true,
/* 144 - Cc category        */ true,
/* 145 - Cc category        */ true,
/* 146 - Cc category        */ true,
/* 147 - Cc category        */ true,
/* 148 - Cc category        */ true,
/* 149 - Cc category        */ true,
/* 150 - Cc category        */ true,
/* 151 - Cc category        */ true,
/* 152 - Cc category        */ true,
/* 153 - Cc category        */ true,
/* 154 - Cc category        */ true,
/* 155 - Cc category        */ true,
/* 156 - Cc category        */ true,
/* 157 - Cc category        */ true,
/* 158 - Cc category        */ true,
/* 159 - Cc category        */ true,
/* 160 - Zs category (nbsp) */ true,
/* 161 - Po category        */ true,
/* 162 - Sc category        */ true,
/* 163 - Sc category        */ true,
/* 164 - Sc category        */ true,
/* 165 - Sc category        */ true,
/* 166 - So category        */ true,
/* 167 - So category        */ true,
/* 168 - Sk category        */ true,
/* 169 - So category        */ true,
/* 170 - Ll category        */ true,
/* 171 - Pi category        */ true,
/* 172 - Sm category        */ true,
/* 173 - Cf category        */ true,
/* 174 - So category        */ true,
/* 175 - Sk category        */ true,
/* 176 - So category        */ true,
/* 177 - Sm category        */ true,
/* 178 - No category        */ true,
/* 179 - No category        */ true,
/* 180 - Sk category        */ true,
/* 181 - Ll category        */ true,
/* 182 - So category        */ true,
/* 183 - Po category        */ true,
/* 184 - Sk category        */ true,
/* 185 - No category        */ true,
/* 186 - Ll category        */ true,
/* 187 - Pf category        */ true,
/* 188 - No category        */ true,
/* 189 - No category        */ true,
/* 190 - No category        */ true,
/* 191 - Po category        */ true,
/* 192 - Lu category        */ true,
/* 193 - Lu category        */ true,
/* 194 - Lu category        */ true,
/* 195 - Lu category        */ true,
/* 196 - Lu category        */ true,
/* 197 - Lu category        */ true,
/* 198 - Lu category        */ true,
/* 199 - Lu category        */ true,
/* 200 - Lu category        */ true,
/* 201 - Lu category        */ true,
/* 202 - Lu category        */ true,
/* 203 - Lu category        */ true,
/* 204 - Lu category        */ true,
/* 205 - Lu category        */ true,
/* 206 - Lu category        */ true,
/* 207 - Lu category        */ true,
/* 208 - Lu category        */ true,
/* 209 - Lu category        */ true,
/* 210 - Lu category        */ true,
/* 211 - Lu category        */ true,
/* 212 - Lu category        */ true,
/* 213 - Lu category        */ true,
/* 214 - Lu category        */ true,
/* 215 - Sm category        */ true,
/* 216 - Lu category        */ true,
/* 217 - Lu category        */ true,
/* 218 - Lu category        */ true,
/* 219 - Lu category        */ true,
/* 220 - Lu category        */ true,
/* 221 - Lu category        */ true,
/* 222 - Lu category        */ true,
/* 223 - Ll category        */ true,
/* 224 - Ll category        */ true,
/* 225 - Ll category        */ true,
/* 226 - Ll category        */ true,
/* 227 - Ll category        */ true,
/* 228 - Ll category        */ true,
/* 229 - Ll category        */ true,
/* 230 - Ll category        */ true,
/* 231 - Ll category        */ true,
/* 232 - Ll category        */ true,
/* 233 - Ll category        */ true,
/* 234 - Ll category        */ true,
/* 235 - Ll category        */ true,
/* 236 - Ll category        */ true,
/* 237 - Ll category        */ true,
/* 238 - Ll category        */ true,
/* 239 - Ll category        */ true,
/* 240 - Ll category        */ true,
/* 241 - Ll category        */ true,
/* 242 - Ll category        */ true,
/* 243 - Ll category        */ true,
/* 244 - Ll category        */ true,
/* 245 - Ll category        */ true,
/* 246 - Ll category        */ true,
/* 247 - Sm category        */ true,
/* 248 - Ll category        */ true,
/* 249 - Ll category        */ true,
/* 250 - Ll category        */ true,
/* 251 - Ll category        */ true,
/* 252 - Ll category        */ true,
/* 253 - Ll category        */ true,
/* 254 - Ll category        */ true,
/* 255 - Ll category        */ true,
};

template <typename CharType>
NODELETE static ALWAYS_INLINE bool isJSONWhiteSpace(const CharType& c)
{
    return tokenTypesOfLatin1Characters[static_cast<uint8_t>(c)] == TokErrorSpace && isLatin1(c);
}

// Scans (0 | [1-9][0-9]*) from a digit and returns the end of the scan. The value can wrap beyond
// maxMantissaDigitsForDecimalNumber digits, so the caller must check the length before using it.
template<typename CharType>
static ALWAYS_INLINE const CharType* scanJSONIntegerDigits(const CharType* ptr, const CharType* end, uint64_t& accumulated)
{
    ASSERT(ptr < end && isASCIIDigit(*ptr));
    auto character = *ptr++;
    accumulated = character - '0';
    if (character != '0') {
        while (ptr < end && isASCIIDigit(*ptr)) {
            accumulated = accumulated * 10 + (*ptr - '0');
            ++ptr;
        }
    }
    return ptr;
}

template<typename CharType, JSONReviverMode reviverMode>
template <JSONIdentifierHint hint>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::lex(LiteralParserToken<CharType>& token)
{
#if ASSERT_ENABLED
    m_currentTokenID++;
#endif

#if USE(BUN_JSC_ADDITIONS)
    m_positionAfterLastToken = m_ptr;
#endif
    while (m_ptr < m_end && isJSONWhiteSpace(*m_ptr))
        ++m_ptr;

    if constexpr (reviverMode == JSONReviverMode::Enabled) {
        m_currentTokenStart = m_ptr;
        m_currentTokenEnd = m_ptr;
    }

    ASSERT(m_ptr <= m_end);
    if (m_ptr == m_end) {
        token.type = TokEnd;
        return TokEnd;
    }
    ASSERT(m_ptr < m_end);
    token.type = TokError;
    CharType character = *m_ptr;
    if (isLatin1(character)) [[likely]] {
        TokenType tokenType = tokenTypesOfLatin1Characters[character];
        switch (tokenType) {
        case TokString: {
            if (character == '\'' && mode() == StrictJSON) [[unlikely]] {
                m_lexErrorMessage = "Single quotes (\') are not allowed in JSON"_s;
                if constexpr (reviverMode == JSONReviverMode::Enabled)
                    m_currentTokenEnd = m_ptr;
                return TokError;
            }
            auto result = lexString<hint>(token, character);
            if constexpr (reviverMode == JSONReviverMode::Enabled)
                m_currentTokenEnd = m_ptr;
            return result;
        }

        case TokIdentifier: {
            switch (character) {
            case 't':
                if (m_end - m_ptr >= 4 && compareCharacters(m_ptr + 1, 'r', 'u', 'e')) {
                    m_ptr += 4;
                    token.type = TokTrue;
                    if constexpr (reviverMode == JSONReviverMode::Enabled)
                        m_currentTokenEnd = m_ptr;
                    return TokTrue;
                }
                break;
            case 'f':
                if (m_end - m_ptr >= 5 && compareCharacters(m_ptr + 1, 'a', 'l', 's', 'e')) {
                    m_ptr += 5;
                    token.type = TokFalse;
                    if constexpr (reviverMode == JSONReviverMode::Enabled)
                        m_currentTokenEnd = m_ptr;
                    return TokFalse;
                }
                break;
            case 'n':
                if (m_end - m_ptr >= 4 && compareCharacters(m_ptr + 1, 'u', 'l', 'l')) {
                    m_ptr += 4;
                    token.type = TokNull;
                    if constexpr (reviverMode == JSONReviverMode::Enabled)
                        m_currentTokenEnd = m_ptr;
                    return TokNull;
                }
                break;
            }
            auto result = lexIdentifier(token);
            if constexpr (reviverMode == JSONReviverMode::Enabled)
                m_currentTokenEnd = m_ptr;
            return result;
        }

        case TokNumber: {
            auto result = lexNumber(token);
            if constexpr (reviverMode == JSONReviverMode::Enabled)
                m_currentTokenEnd = m_ptr;
            return result;
        }

        case TokError:
        case TokErrorSpace:
            break;

        default:
            ASSERT(tokenType == TokLBracket
                || tokenType == TokRBracket
                || tokenType == TokLBrace
                || tokenType == TokRBrace
                || tokenType == TokColon
                || tokenType == TokLParen
                || tokenType == TokRParen
                || tokenType == TokComma
                || tokenType == TokDot
                || tokenType == TokAssign
                || tokenType == TokSemi);
            token.type = tokenType;
            ++m_ptr;
            if constexpr (reviverMode == JSONReviverMode::Enabled)
                m_currentTokenEnd = m_ptr;
            return tokenType;
        }
    }
    if constexpr (!isUTF8)
        m_lexErrorMessage = makeString("Unrecognized token '"_s, span(*m_ptr), '\'');
    if constexpr (reviverMode == JSONReviverMode::Enabled)
        m_currentTokenEnd = m_ptr;
    return TokError;
}

template <typename CharType>
ALWAYS_INLINE static bool isValidIdentifierCharacter(CharType c)
{
    if constexpr (sizeof(CharType) == 1)
        return isASCIIAlphanumeric(c) || c == '_' || c == '$';
    else
        return isASCIIAlphanumeric(c) || c == '_' || c == '$' || c == 0x200C || c == 0x200D;
}

static ALWAYS_INLINE bool startsWithZeroWidthJoinerOrNonJoiner(std::span<const char8_t> bytes)
{
    return bytes.size() >= 3 && bytes[0] == 0xE2 && bytes[1] == 0x80 && (bytes[2] == 0x8C || bytes[2] == 0x8D);
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::lexIdentifier(LiteralParserToken<CharType>& token)
{
    token.identifierStart = m_ptr;
    while (m_ptr < m_end) {
        if (isValidIdentifierCharacter(*m_ptr)) {
            ++m_ptr;
            continue;
        }
        if constexpr (isUTF8) {
            if (startsWithZeroWidthJoinerOrNonJoiner({ m_ptr, m_end })) {
                m_ptr += 3;
                continue;
            }
        }
        break;
    }
    token.stringOrIdentifierLength = m_ptr - token.identifierStart;
    token.type = TokIdentifier;
    return TokIdentifier;
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::next()
{
    TokenType result = lex<JSONIdentifierHint::Unknown>(m_currentToken);
    ASSERT(m_currentToken.type == result);
    return result;
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::nextMaybeIdentifier()
{
    TokenType result = lex<JSONIdentifierHint::MaybeIdentifier>(m_currentToken);
    ASSERT(m_currentToken.type == result);
    return result;
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::nextAfterValue()
{
    if constexpr (reviverMode == JSONReviverMode::Enabled)
        return next();
    if (m_ptr < m_end) [[likely]] {
        TokenType type;
        switch (*m_ptr) {
        case ',':
            type = TokComma;
            break;
        case '}':
            type = TokRBrace;
            break;
        case ']':
            type = TokRBracket;
            break;
        default:
            return next();
        }
        ++m_ptr;
#if ASSERT_ENABLED
        m_currentTokenID++;
#endif
        m_currentToken.type = type;
        return type;
    }
    return next();
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::nextValueStart()
{
    if constexpr (reviverMode == JSONReviverMode::Disabled) {
        if (m_ptr < m_end && *m_ptr == '{') [[likely]] {
            ++m_ptr;
#if ASSERT_ENABLED
            m_currentTokenID++;
#endif
            m_currentToken.type = TokLBrace;
            return TokLBrace;
        }
    }
    return next();
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::nextString()
{
    if constexpr (reviverMode == JSONReviverMode::Enabled)
        return next();
    ASSERT(peek() == '"');
#if ASSERT_ENABLED
    m_currentTokenID++;
#endif
    m_currentToken.type = TokError;
    return lexString<JSONIdentifierHint::Unknown>(m_currentToken, '"');
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::nextNumber()
{
    if constexpr (reviverMode == JSONReviverMode::Enabled)
        return next();
    ASSERT(peek() == '-' || isASCIIDigit(peek()));
#if ASSERT_ENABLED
    m_currentTokenID++;
#endif
    m_currentToken.type = TokError;
    return lexNumber(m_currentToken);
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE bool LiteralParser<CharType, reviverMode>::Lexer::consumeColon()
{
    if constexpr (reviverMode == JSONReviverMode::Enabled)
        return next() == TokColon;
    if (m_ptr < m_end && *m_ptr == ':') [[likely]] {
        ++m_ptr;
        return true;
    }
    return next() == TokColon;
}

static ALWAYS_INLINE simde_uint8x16_t lessThanOrNotASCII(simde_uint8x16_t input, simde_uint8x16_t limit)
{
    return simde_vcltq_s8(simde_vreinterpretq_s8_u8(input), simde_vreinterpretq_s8_u8(limit));
}

// findUnsafeJSONStringCharacter() for UTF-8 bytes: a byte that is not ASCII is unsafe too.
static ALWAYS_INLINE auto findUnsafeOrNonASCIIJSONStringCharacter(simde_uint8x16_t input)
{
    auto quotes = SIMD::equal(input, SIMD::splat<uint8_t>('"'));
    auto escapes = SIMD::equal(input, SIMD::splat<uint8_t>('\\'));
    auto controls = lessThanOrNotASCII(input, SIMD::splat<uint8_t>(' '));
    return SIMD::findFirstNonZeroIndex(SIMD::bitOr(quotes, escapes, controls));
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE bool LiteralParser<CharType, reviverMode>::Lexer::tryConsumeStringEqualTo(std::span<const Latin1Character> expected)
{
    ASSERT(m_mode == StrictJSON);
    constexpr size_t stride8 = SIMD::stride<uint8_t>;
    const CharType* body = m_ptr + 1;
    if (sizeof(CharType) == 1 && expected.size() < stride8) {
        if (m_end - body < static_cast<ptrdiff_t>(stride8) || *m_ptr != '"')
            return false;
        auto input = SIMD::load(std::bit_cast<const uint8_t*>(body));
        auto index = isUTF8 ? findUnsafeOrNonASCIIJSONStringCharacter(input) : findUnsafeJSONStringCharacter<uint8_t>(input);
        if (!index || *index != expected.size() || body[expected.size()] != '"')
            return false;
    } else {
        if (m_end - body <= static_cast<ptrdiff_t>(expected.size()) || *m_ptr != '"')
            return false;
        const CharType* terminator = body + expected.size();
        if (*terminator != '"' || findUnsafeStringCharacter(body, terminator, '"') != terminator)
            return false;
    }
    if (!WTF::equal(expected.data(), std::span { std::bit_cast<const CachedCharType*>(body), expected.size() }))
        return false;
    m_ptr = body + expected.size() + 1;
    return true;
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE bool LiteralParser<CharType, reviverMode>::Lexer::currentStringIsSourceText() const
{
    // The token only points into the source when the string had no escapes. Only strict JSON quotes
    // every string with '"' and escapes every character that needs it.
    // (In UTF-8 bytes it also had ASCII characters only: the lexer copies every other character.)
    if (m_mode != StrictJSON)
        return false;
    if constexpr (sizeof(CharType) == 1)
        return m_currentToken.stringStart8 == std::bit_cast<const Latin1Character*>(m_currentStringStart) + 1;
    else
        return !m_currentToken.stringIs8Bit && m_currentToken.stringStart16 == m_currentStringStart + 1;
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE void LiteralParser<CharType, reviverMode>::Lexer::cacheString(JSONCache& cache, JSString* string)
{
    if constexpr (sizeof(CharType) == 1) {
        if (!currentStringIsSourceText())
            return;
        cache.addString(currentStringSource(), m_ptr - m_currentStringStart, string, isUTF8);
    } else
        UNUSED_PARAM(cache), UNUSED_PARAM(string);
}

template <>
ALWAYS_INLINE void setParserTokenString<Latin1Character>(LiteralParserToken<Latin1Character>& token, const Latin1Character* string)
{
    token.stringIs8Bit = 1;
    token.stringStart8 = string;
}

template <>
ALWAYS_INLINE void setParserTokenString<char16_t>(LiteralParserToken<char16_t>& token, const char16_t* string)
{
    token.stringIs8Bit = 0;
    token.stringStart16 = string;
}

template <>
ALWAYS_INLINE void setParserTokenString<char8_t>(LiteralParserToken<char8_t>& token, const char8_t* ascii)
{
    token.stringIs8Bit = 1;
    token.stringStart8 = byteCast<Latin1Character>(ascii);
}

template <SafeStringCharacterSet set>
NODELETE static ALWAYS_INLINE bool isSafeStringCharacter(Latin1Character c, Latin1Character terminator)
{
    if constexpr (set == SafeStringCharacterSet::Strict)
        return safeStringLatin1CharactersInStrictJSON[c];
    else
        return (c >= ' ' && c != '\\' && c != terminator) || (c == '\t');
}

template <SafeStringCharacterSet set>
NODELETE static ALWAYS_INLINE bool isSafeStringCharacter(char8_t c, char8_t terminator)
{
    return isSafeStringCharacter<set>(Latin1Character { c }, Latin1Character { terminator });
}

template <SafeStringCharacterSet set>
NODELETE static ALWAYS_INLINE bool isSafeStringCharacter(char16_t c, char16_t terminator)
{
    if (!isLatin1(c))
        return true;
    return isSafeStringCharacter<set>(static_cast<Latin1Character>(c), static_cast<Latin1Character>(terminator));
}

template <SafeStringCharacterSet set>
NODELETE static ALWAYS_INLINE bool isSafeStringCharacterForIdentifier(char16_t c, char16_t terminator)
{
    if constexpr (set == SafeStringCharacterSet::Strict)
        return isSafeStringCharacter<set>(static_cast<Latin1Character>(c), static_cast<Latin1Character>(terminator)) || !isLatin1(c);
    else
        return (c >= ' ' && isLatin1(c) && c != '\\' && c != terminator) || (c == '\t');
}

template<SafeStringCharacterSet set, typename UnsignedType, typename VectorType>
static ALWAYS_INLINE auto findUnsafeStringCharacterInVector(VectorType input, UnsignedType terminator)
{
    if constexpr (set == SafeStringCharacterSet::Strict) {
        ASSERT_UNUSED(terminator, terminator == '"');
        return findUnsafeJSONStringCharacter<UnsignedType>(input);
    } else {
        auto quotes = SIMD::equal(input, SIMD::splat<UnsignedType>(terminator));
        auto escapes = SIMD::equal(input, SIMD::splat<UnsignedType>('\\'));
        auto controls = SIMD::lessThan(input, SIMD::splat<UnsignedType>(' '));
        auto notTabs = SIMD::bitNot(SIMD::equal(input, SIMD::splat<UnsignedType>('\t')));
        auto controlsExceptTabs = SIMD::bitAnd(notTabs, controls);
        return SIMD::findFirstNonZeroIndex(SIMD::bitOr(quotes, escapes, controlsExceptTabs));
    }
}

template<SafeStringCharacterSet set, typename CharType>
static ALWAYS_INLINE const CharType* findUnsafeStringCharacterInRange(const CharType* start, const CharType* end, CharType terminator)
{
    using UnsignedType = SameSizeUnsignedInteger<CharType>;
    auto vectorMatch = [&](auto input) ALWAYS_INLINE_LAMBDA {
        return findUnsafeStringCharacterInVector<set>(input, static_cast<UnsignedType>(terminator));
    };
    auto scalarMatch = [&](CharType character) ALWAYS_INLINE_LAMBDA {
        return !isSafeStringCharacter<set>(character, terminator);
    };
    return SIMD::find(std::span { start, end }, vectorMatch, scalarMatch);
}

template<typename CharType, JSONReviverMode reviverMode>
template<JSONStringScan scan>
ALWAYS_INLINE const CharType* LiteralParser<CharType, reviverMode>::Lexer::findUnsafeStringCharacter(const CharType* start, const CharType* end, CharType terminator) const
{
    if (mode() == StrictJSON) {
        if constexpr (scan == JSONStringScan::StopsAtNonASCII) {
            ASSERT(terminator == '"');
            auto vectorMatch = [](auto input) ALWAYS_INLINE_LAMBDA {
                return findUnsafeOrNonASCIIJSONStringCharacter(input);
            };
            auto scalarMatch = [&](CharType character) ALWAYS_INLINE_LAMBDA {
                if (!isASCII(character))
                    return true;
                return !isSafeStringCharacter<SafeStringCharacterSet::Strict>(character, terminator);
            };
            return SIMD::find(std::span { start, end }, vectorMatch, scalarMatch);
        } else
            return findUnsafeStringCharacterInRange<SafeStringCharacterSet::Strict>(start, end, terminator);
    }
    return findUnsafeStringCharacterInRange<SafeStringCharacterSet::Sloppy>(start, end, terminator);
}

template<typename CharType, JSONReviverMode reviverMode>
template <JSONIdentifierHint hint>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::lexString(LiteralParserToken<CharType>& token, CharType terminator)
{
    m_currentStringStart = m_ptr++;
    const CharType* runStart = m_ptr;

    if constexpr (hint == JSONIdentifierHint::MaybeIdentifier) {
        if (mode() == StrictJSON) {
            ASSERT(terminator == '"');
            while (m_ptr < m_end && isSafeStringCharacterForIdentifier<SafeStringCharacterSet::Strict>(*m_ptr, terminator))
                ++m_ptr;
        } else {
            while (m_ptr < m_end && isSafeStringCharacterForIdentifier<SafeStringCharacterSet::Sloppy>(*m_ptr, terminator))
                ++m_ptr;
        }
    } else
        m_ptr = findUnsafeStringCharacter(m_ptr, m_end, terminator);

    if (m_ptr < m_end && *m_ptr == terminator) [[likely]] {
        setParserTokenString<CharType>(token, runStart);
        token.stringOrIdentifierLength = m_ptr++ - runStart;
        token.type = TokString;
        return TokString;
    }
    if constexpr (isUTF8) {
        if (m_ptr == runStart && tryLexThreeByteCharacters(token))
            return TokString;
    }
    return lexStringSlow(token, runStart, terminator);
}

// Up to five characters of three bytes each and the closing quote: a short text in most scripts of Asia.
template<typename CharType, JSONReviverMode reviverMode>
bool LiteralParser<CharType, reviverMode>::Lexer::tryLexThreeByteCharacters(LiteralParserToken<CharType>& token)
    requires isUTF8
{
    if (m_end - m_ptr < static_cast<ptrdiff_t>(SIMD::stride<uint8_t>))
        return false;
    auto input = SIMD::load(std::bit_cast<const uint8_t*>(m_ptr));
    auto size = SIMD::findFirstNonZeroIndex(SIMD::lessThan(input, SIMD::splat<uint8_t>(0x80)));
    if (!size || m_ptr[*size] != '"' || *size % 3)
        return false;
    unsigned length = *size / 3;

    constexpr uint8_t zero = 0xFF;
    constexpr simde_uint8x16_t firstBytes { 0, zero, 3, zero, 6, zero, 9, zero, 12, zero, zero, zero, zero, zero, zero, zero };
    constexpr simde_uint8x16_t secondBytes { 1, zero, 4, zero, 7, zero, 10, zero, 13, zero, zero, zero, zero, zero, zero, zero };
    constexpr simde_uint8x16_t thirdBytes { 2, zero, 5, zero, 8, zero, 11, zero, 14, zero, zero, zero, zero, zero, zero, zero };
    constexpr simde_uint16x8_t lanes { 0, 1, 2, 3, 4, 5, 6, 7 };
    auto all = [](uint16_t value) ALWAYS_INLINE_LAMBDA {
        return SIMD::splat<uint16_t>(value);
    };
    auto first = simde_vreinterpretq_u16_u8(simde_vqtbl1q_u8(input, firstBytes));
    auto second = simde_vreinterpretq_u16_u8(simde_vqtbl1q_u8(input, secondBytes));
    auto third = simde_vreinterpretq_u16_u8(simde_vqtbl1q_u8(input, thirdBytes));
    auto characters = SIMD::bitOr(simde_vshlq_n_u16(first, 12), simde_vshlq_n_u16(SIMD::bitAnd(second, all(0x3F)), 6), SIMD::bitAnd(third, all(0x3F)));
    auto isWellFormed = SIMD::bitAnd(
        SIMD::equal(SIMD::bitAnd(first, all(0xF0)), all(0xE0)),
        SIMD::equal(SIMD::bitAnd(second, all(0xC0)), all(0x80)),
        SIMD::equal(SIMD::bitAnd(third, all(0xC0)), all(0x80)),
        SIMD::greaterThanOrEqual(characters, all(0x800)),
        SIMD::bitNot(SIMD::equal(SIMD::bitAnd(characters, all(0xF800)), all(0xD800))));
    if (SIMD::isNonZero(SIMD::bitAnd(SIMD::lessThan(lanes, all(length)), SIMD::bitNot(isWellFormed))))
        return false;

    SIMD::store(characters, std::bit_cast<uint16_t*>(m_decodedCharacters.data()));
    m_ptr += *size + 1;
    token.type = TokString;
    token.stringIs8Bit = 0;
    token.stringStart16 = m_decodedCharacters.data();
    token.stringOrIdentifierLength = length;
    return true;
}

static bool hasCharacterBeyondLatin1(std::span<const char8_t> validUTF8)
{
    constexpr uint8_t lastLeadByteOfLatin1 = 0xC3;
    auto vectorMatch = [&](auto input) ALWAYS_INLINE_LAMBDA {
        return SIMD::findFirstNonZeroIndex(SIMD::greaterThan(input, SIMD::splat<uint8_t>(lastLeadByteOfLatin1)));
    };
    auto scalarMatch = [&](char8_t byte) ALWAYS_INLINE_LAMBDA {
        return byte > lastLeadByteOfLatin1;
    };
    return SIMD::find(validUTF8, vectorMatch, scalarMatch) != std::to_address(validUTF8.end());
}

// What the buffer of a string with escapes or a new string copies its characters from: 8-bit if no character lies beyond Latin-1.
class DecodedUTF8 {
public:
    explicit DecodedUTF8(std::span<const char8_t> bytes)
        : m_bytes(bytes)
        , m_isValid(simdutf::validate_utf8(byteCast<char>(bytes.data()), bytes.size()))
    {
        if (m_isValid) [[likely]] {
            m_length = simdutf::utf16_length_from_utf8(byteCast<char>(bytes.data()), bytes.size());
            m_is8Bit = !hasCharacterBeyondLatin1(bytes);
            return;
        }
        for (size_t offset = 0; offset < bytes.size(); ++m_length) {
            char32_t character;
            U8_NEXT_OR_FFFD(bytes.data(), offset, bytes.size(), character);
            m_length += !U_IS_BMP(character);
        }
    }

    unsigned length() const { return m_length; }
    bool is8Bit() const { return m_is8Bit; }

    void writeTo(std::span<Latin1Character> destination) const
    {
        simdutf::convert_valid_utf8_to_latin1(byteCast<char>(m_bytes.data()), m_bytes.size(), byteCast<char>(destination.data()));
    }

    void writeTo(std::span<char16_t> destination) const
    {
        if (m_isValid) [[likely]]
            simdutf::convert_valid_utf8_to_utf16(byteCast<char>(m_bytes.data()), m_bytes.size(), destination.data());
        else
            WTF::Unicode::convertReplacingInvalidSequences(m_bytes, destination);
    }

private:
    std::span<const char8_t> m_bytes;
    unsigned m_length { 0 };
    bool m_isValid;
    bool m_is8Bit { false };
};

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE std::span<const char16_t> LiteralParser<CharType, reviverMode>::Lexer::decodeInPlace(std::span<const char8_t> bytes)
    requires isUTF8
{
    ASSERT(bytes.size() <= maxLengthDecodedInPlace);
    constexpr size_t minLengthForVectors = 64;
    if (bytes.size() >= minLengthForVectors) {
        if (size_t length = simdutf::convert_utf8_to_utf16(byteCast<char>(bytes.data()), bytes.size(), m_decodedCharacters.data())) [[likely]]
            return std::span { m_decodedCharacters }.first(length);
    }
    size_t length = 0;
    for (size_t offset = 0; offset < bytes.size();) {
        char32_t character;
        U8_NEXT_OR_FFFD(bytes.data(), offset, bytes.size(), character);
        if (U_IS_BMP(character)) [[likely]]
            m_decodedCharacters[length++] = character;
        else {
            m_decodedCharacters[length++] = U16_LEAD(character);
            m_decodedCharacters[length++] = U16_TRAIL(character);
        }
    }
    return std::span { m_decodedCharacters }.first(length);
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::decodeString(LiteralParserToken<CharType>& token, std::span<const char8_t> bytes)
    requires isUTF8
{
    static_assert(maxLengthDecodedInPlace == JSONCache::maxLongStringLength);
    token.type = TokString;
    if (bytes.size() <= maxLengthDecodedInPlace) {
        token.stringIs8Bit = 0;
        token.stringStart16 = m_decodedCharacters.data();
        token.stringOrIdentifierLength = decodeInPlace(bytes).size();
        return TokString;
    }

    m_decodedString = WTF::tryMakeStringFromAdapters(DecodedUTF8 { bytes });
    if (m_decodedString.isNull()) [[unlikely]] {
        m_failedToAllocate = true;
        token.type = TokError;
        return TokError;
    }
    token.stringIs8Bit = m_decodedString.is8Bit();
    if (token.stringIs8Bit)
        token.stringStart8 = m_decodedString.span8().data();
    else
        token.stringStart16 = m_decodedString.span16().data();
    token.stringOrIdentifierLength = m_decodedString.length();
    return TokString;
}

template<typename CharType, JSONReviverMode reviverMode>
String LiteralParser<CharType, reviverMode>::Lexer::takeStringOfCurrentToken()
    requires isUTF8
{
    if (m_decodedString.isNull() || m_decodedString.is8Bit() != m_currentToken.stringIs8Bit)
        return { };
    const void* characters = m_decodedString.is8Bit() ? static_cast<const void*>(m_decodedString.span8().data()) : m_decodedString.span16().data();
    if (characters != static_cast<const void*>(m_currentToken.stringStart8))
        return { };
    return std::exchange(m_decodedString, String());
}

template<typename CharType>
static constexpr size_t escapedStringBufferRoom = SIMD::stride<SameSizeUnsignedInteger<CharType>> + 1;

// The character that each single-character escape stands for, indexed by the character after the backslash, or 0.
static constexpr auto singleCharacterEscapes = [] {
    std::array<Latin1Character, 256> table { };
    table['"'] = '"';
    table['\\'] = '\\';
    table['/'] = '/';
    table['b'] = '\b';
    table['f'] = '\f';
    table['n'] = '\n';
    table['r'] = '\r';
    table['t'] = '\t';
    return table;
}();

template<typename CharType>
NODELETE static ALWAYS_INLINE Latin1Character decodeSingleCharacterEscape(CharType escaped)
{
    if (!isLatin1(escaped))
        return { };
    return singleCharacterEscapes[escaped];
}

template<typename CharType, JSONReviverMode reviverMode>
TokenType LiteralParser<CharType, reviverMode>::Lexer::lexStringSlow(LiteralParserToken<CharType>& token, const CharType* runStart, CharType terminator)
{
    if constexpr (isUTF8) {
        if (m_ptr < m_end && !isASCII(*m_ptr)) {
            const CharType* end = findUnsafeStringCharacter<JSONStringScan::PassesOverNonASCII>(m_ptr, m_end, terminator);
            if (end < m_end && *end == terminator) [[likely]] {
                m_ptr = end + 1;
                return decodeString(token, std::span { runStart, end });
            }
        }
    }

    switch (mode()) {
    case StrictJSON:
        return lexStringWithEscapes<SafeStringCharacterSet::Strict>(token, runStart, terminator);
    case JSONP:
        return lexStringWithEscapes<SafeStringCharacterSet::Sloppy>(token, runStart, terminator);
    case SloppyJSON:
        // The eval pre-parser leaves every string it cannot take directly from the source to the full parser.
        m_lexErrorMessage = "Unterminated string"_s;
        return TokError;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

template<typename CharType, JSONReviverMode reviverMode>
template<SafeStringCharacterSet set>
ALWAYS_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::lexStringWithEscapes(LiteralParserToken<CharType>& token, const CharType* runStart, CharType terminator)
{
    const CharType* ptr = m_ptr;
    if (ptr >= m_end || (*ptr != '\\' && !isSafeStringCharacter<set>(*ptr, terminator))) [[unlikely]]
        return lexStringError(ptr);

    size_t length = ptr - runStart;
    size_t needed = length + escapedStringBufferRoom<CharType>;
    if (m_unescapedCharacters.size() < needed && !m_unescapedCharacters.tryGrow(needed)) [[unlikely]] {
        m_failedToAllocate = true;
        m_lexErrorMessage = "Out of memory"_s;
        token.type = TokError;
        return TokError;
    }
    memcpySpan(m_unescapedCharacters.mutableSpan().first(length), std::span { runStart, length });
    return lexStringWithEscapesImpl<set>(token, m_unescapedCharacters, length, ptr, terminator);
}

template<typename CharType, JSONReviverMode reviverMode>
template<SafeStringCharacterSet set, typename OutputCharType>
TokenType LiteralParser<CharType, reviverMode>::Lexer::lexStringWithEscapesImpl(LiteralParserToken<CharType>& token, Vector<OutputCharType>& characters, size_t length, const CharType* ptr, CharType terminator)
{
    static_assert(sizeof(OutputCharType) >= sizeof(CharType));
    using UnsignedType = SameSizeUnsignedInteger<CharType>;
    constexpr size_t stride = SIMD::stride<UnsignedType>;
    constexpr size_t room = escapedStringBufferRoom<CharType>;
    const CharType* end = m_end;

    // Writes go at most room characters past length before the room is checked again. Decoding never makes the string
    // longer, so the buffer never needs more than the characters decoded so far plus the rest of the input.
    size_t maximumCapacity = length + (end - ptr) + room;
    SUPPRESS_UNBORROWED_LOCAL OutputCharType* buffer = characters.mutableSpan().data();
    size_t capacity = characters.size();
    ASSERT(capacity >= length);
    // False if the buffer cannot be allocated: JSON text can hold a string of any length.
    auto reserve = [&](size_t needed) ALWAYS_INLINE_LAMBDA {
        if (needed > capacity) [[unlikely]] {
            ASSERT(needed <= maximumCapacity);
            size_t newCapacity = std::min(std::max(needed, capacity * 2), maximumCapacity);
            if (!characters.tryGrow(newCapacity)) [[unlikely]]
                return false;
            buffer = characters.mutableSpan().data();
            capacity = characters.size();
        }
        return true;
    };
    auto failToAllocate = [&] {
        m_failedToAllocate = true;
        m_lexErrorMessage = "Out of memory"_s;
        token.type = TokError;
        return TokError;
    };
    if (!reserve(length + room)) [[unlikely]]
        return failToAllocate();

    while (true) {
        if (ptr >= end) [[unlikely]]
            break;
        CharType character = *ptr;
        if (character == terminator) {
            m_ptr = ptr + 1;
            if constexpr (sizeof(OutputCharType) == 1) {
                token.stringIs8Bit = 1;
                token.stringStart8 = buffer;
            } else {
                token.stringIs8Bit = 0;
                token.stringStart16 = buffer;
            }
            token.stringOrIdentifierLength = length;
            token.type = TokString;
            return TokString;
        }
        if (character == '\\') {
            if (end - ptr < 2) [[unlikely]]
                break;
            CharType escaped = ptr[1];
            if (escaped == 'u') {
                if (end - ptr < 6 || !isASCIIHexDigit(ptr[2]) || !isASCIIHexDigit(ptr[3]) || !isASCIIHexDigit(ptr[4]) || !isASCIIHexDigit(ptr[5])) [[unlikely]]
                    break;
                char16_t unicode = convertUnicode(ptr[2], ptr[3], ptr[4], ptr[5]);
                if constexpr (sizeof(OutputCharType) == 1) {
                    if (!isLatin1(unicode)) {
                        size_t needed = length + room;
                        if (m_widenedUnescapedCharacters.size() < needed && !m_widenedUnescapedCharacters.tryGrow(needed)) [[unlikely]]
                            return failToAllocate();
                        StringImpl::copyCharacters(m_widenedUnescapedCharacters.mutableSpan().first(length), std::span<const Latin1Character> { buffer, length });
                        return lexStringWithEscapesImpl<set>(token, m_widenedUnescapedCharacters, length, ptr, terminator);
                    }
                }
                buffer[length++] = unicode;
                ptr += 6;
            } else if (Latin1Character decoded = decodeSingleCharacterEscape(escaped)) {
                buffer[length++] = decoded;
                ptr += 2;
            } else if (set == SafeStringCharacterSet::Sloppy && escaped == '\'') {
                buffer[length++] = '\'';
                ptr += 2;
            } else [[unlikely]]
                break;
        } else if (isUTF8 && !isASCII(character)) {
            // lexString stops at every UTF-8 byte that is not ASCII. The text from that byte on is decoded below.
        } else if (isSafeStringCharacter<set>(character, terminator)) {
            // lexString stops at characters outside Latin-1 when it scans for an identifier.
            buffer[length++] = character;
            ++ptr;
        } else [[unlikely]]
            break;

        if constexpr (isUTF8) {
            // ASCII is copied as it is. From a byte that is not ASCII, the text up to the next unsafe character is decoded, with
            // U+FFFD in place of an invalid sequence. The string stays in 8 bits while no character lies beyond Latin-1.
            const CharType* runEnd = findUnsafeStringCharacter(ptr, end, terminator);
            size_t runLength = runEnd - ptr;
            if (!reserve(length + runLength + room)) [[unlikely]]
                return failToAllocate();
            StringImpl::copyCharacters(unsafeMakeSpan(buffer + length, runLength), byteCast<Latin1Character>(unsafeMakeSpan(ptr, runLength)));
            ptr = runEnd;
            length += runLength;
            if (ptr < end && !isASCII(*ptr)) {
                runEnd = findUnsafeStringCharacter<JSONStringScan::PassesOverNonASCII>(ptr, end, terminator);
                DecodedUTF8 decodedRun { std::span { ptr, runEnd } };
                if constexpr (sizeof(OutputCharType) == 1) {
                    if (!decodedRun.is8Bit()) {
                        size_t needed = length + room;
                        if (m_widenedUnescapedCharacters.size() < needed && !m_widenedUnescapedCharacters.tryGrow(needed)) [[unlikely]]
                            return failToAllocate();
                        StringImpl::copyCharacters(m_widenedUnescapedCharacters.mutableSpan().first(length), std::span<const Latin1Character> { buffer, length });
                        return lexStringWithEscapesImpl<set>(token, m_widenedUnescapedCharacters, length, ptr, terminator);
                    }
                }
                if (!reserve(length + decodedRun.length() + room)) [[unlikely]]
                    return failToAllocate();
                decodedRun.writeTo(unsafeMakeSpan(buffer + length, decodedRun.length()));
                ptr = runEnd;
                length += decodedRun.length();
            }
        } else if constexpr (sizeof(OutputCharType) != sizeof(CharType)) {
            const CharType* runEnd = findUnsafeStringCharacterInRange<set>(ptr, end, terminator);
            size_t runLength = runEnd - ptr;
            if (!reserve(length + runLength + room)) [[unlikely]]
                return failToAllocate();
            StringImpl::copyCharacters(unsafeMakeSpan(buffer + length, runLength), unsafeMakeSpan(ptr, runLength));
            ptr = runEnd;
            length += runLength;
        } else {
            // When input and output characters are the same, we do check and copy in the same tight loop.
            // Microbenchmarks showed this is faster.
            while (true) {
                if (static_cast<size_t>(end - ptr) < stride) {
                    while (ptr < end && isSafeStringCharacter<set>(*ptr, terminator))
                        buffer[length++] = *ptr++;
                    break;
                }
                auto input = SIMD::load(std::bit_cast<const UnsignedType*>(ptr));
                SIMD::store(input, std::bit_cast<UnsignedType*>(buffer + length));
                if (auto index = findUnsafeStringCharacterInVector<set>(input, static_cast<UnsignedType>(terminator))) {
                    ptr += *index;
                    length += *index;
                    break;
                }
                ptr += stride;
                length += stride;
                if (!reserve(length + room)) [[unlikely]]
                    return failToAllocate();
            }
        }
        if (!reserve(length + room)) [[unlikely]]
            return failToAllocate();
    }

    return lexStringError(ptr);
}

template<typename CharType, JSONReviverMode reviverMode>
NEVER_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::lexStringError(const CharType* ptr)
{
    m_ptr = ptr;
    if (ptr >= m_end || *ptr != '\\' || m_end - ptr < 2) {
#if USE(BUN_JSC_ADDITIONS)
        // Text that ends after a backslash ends in a string, as text without the closing quote does: tryStreamingParse()
        // asks for more text only where the lexer is at the end.
        if (ptr < m_end && *ptr == '\\')
            m_ptr = m_end;
#endif
        m_lexErrorMessage = "Unterminated string"_s;
        return TokError;
    }
    const CharType* escaped = ptr + 1;
    if (*escaped != 'u') {
        if constexpr (!isUTF8)
            m_lexErrorMessage = makeString("Invalid escape character "_s, span(*escaped));
    } else if (m_end - escaped < 5)
        m_lexErrorMessage = "\\u must be followed by 4 hex digits"_s;
    else {
        if constexpr (!isUTF8)
            m_lexErrorMessage = makeString("\"\\"_s, std::span { escaped, 5 }, "\" is not a valid unicode escape"_s);
    }
    return TokError;
}

template<typename CharType, JSONReviverMode reviverMode>
TokenType LiteralParser<CharType, reviverMode>::Lexer::lexNumber(LiteralParserToken<CharType>& token)
{
    // ES5 and json.org define numbers as
    // number
    //     int
    //     int frac? exp?
    //
    // int
    //     -? 0
    //     -? digit1-9 digits?
    //
    // digits
    //     digit digits?
    //
    // -?(0 | [1-9][0-9]*) ('.' [0-9]+)? ([eE][+-]? [0-9]+)?

    auto* initial = m_ptr;
    bool negative = false;
    if (m_ptr < m_end && *m_ptr == '-') {
        // -?
        negative = true;
        ++m_ptr;
    }
    auto* start = m_ptr; // Do not include '-'.

    // (0 | [1-9][0-9]*)
    uint64_t accumulated = 0;
    if (m_ptr < m_end && isASCIIDigit(*m_ptr)) [[likely]]
        m_ptr = scanJSONIntegerDigits(m_ptr, m_end, accumulated);
    else {
        m_lexErrorMessage = "Invalid number"_s;
        return TokError;
    }

    if (m_ptr < m_end && (*m_ptr != '.' && *m_ptr != 'e' && *m_ptr != 'E') && static_cast<size_t>(m_ptr - start) <= numberOfDigitsForSafeInt32) {
        int32_t result = static_cast<int32_t>(accumulated);

        if (!negative) [[likely]] {
            token.type = TokNumberInt32;
            token.int32Token = result;
            return TokNumberInt32;
        }
        if (!result) [[unlikely]] {
            token.type = TokNumber;
            token.numberToken = -0.0;
            return TokNumber;
        }
        token.type = TokNumberInt32;
        token.int32Token = -result;
        return TokNumberInt32;
    }

    return lexDouble(token, initial, start, accumulated);
}

// Out of line, so that lexing the integers that most JSON numbers are does not pay for converting doubles.
template<typename CharType, JSONReviverMode reviverMode>
NEVER_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::lexDouble(LiteralParserToken<CharType>& token, const CharType* initial, const CharType* start, uint64_t integer)
{
    bool negative = initial != start;
    if (auto decimal = scanDecimalNumber<DecimalFractionSyntax::RequiresDigit>(start, m_ptr, m_end, integer)) {
        double value = WTF::parseDoubleFromDecimalDigits(decimal->mantissa, decimal->exponent, decimal->digitCount);
        m_ptr = decimal->end;
        token.type = TokNumber;
        token.numberToken = negative ? -value : value;
        return TokNumber;
    }

    size_t parsedLength = 0;
    auto result = WTF::parseJSONDouble(std::span { std::bit_cast<const CachedCharType*>(initial), std::bit_cast<const CachedCharType*>(m_end) }, parsedLength);
    if (result) [[likely]] {
        m_ptr = initial + parsedLength;
        token.type = TokNumber;
        token.numberToken = result.value();
        return TokNumber;
    }

    return lexNumberError(token);
}

template<typename CharType, JSONReviverMode reviverMode>
NEVER_INLINE TokenType LiteralParser<CharType, reviverMode>::Lexer::lexNumberError(LiteralParserToken<CharType>&)
{
    // ('.' [0-9]+)?
    if (m_ptr < m_end && *m_ptr == '.') {
        ++m_ptr;
        // [0-9]+
        if (m_ptr >= m_end || !isASCIIDigit(*m_ptr)) {
            m_lexErrorMessage = "Invalid digits after decimal point"_s;
            return TokError;
        }

        ++m_ptr;
        while (m_ptr < m_end && isASCIIDigit(*m_ptr))
            ++m_ptr;
    }

    //  ([eE][+-]? [0-9]+)?
    if (m_ptr < m_end && (*m_ptr == 'e' || *m_ptr == 'E')) { // [eE]
        ++m_ptr;

        // [-+]?
        if (m_ptr < m_end && (*m_ptr == '-' || *m_ptr == '+'))
            ++m_ptr;

        // [0-9]+
        if (m_ptr >= m_end || !isASCIIDigit(*m_ptr)) {
            m_lexErrorMessage = "Exponent symbols should be followed by an optional '+' or '-' and then by at least one number"_s;
            return TokError;
        }

        ++m_ptr;
        while (m_ptr < m_end && isASCIIDigit(*m_ptr))
            ++m_ptr;
    }

    ASSERT_NOT_REACHED();
    m_lexErrorMessage = "Invalid number"_s;
    return TokError;
}

template<typename CharType, JSONReviverMode reviverMode>
JSValue LiteralParser<CharType, reviverMode>::didFailToParse()
{
    if (m_lexer.failedToAllocate()) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(getVM(m_globalObject));
        if (!scope.exception())
            throwOutOfMemoryError(m_globalObject, scope);
    }
    return { };
}

template<typename CharType, JSONReviverMode reviverMode>
void LiteralParser<CharType, reviverMode>::setErrorMessageForToken(TokenType tokenType)
{
    switch (tokenType) {
    case TokRBrace:
        m_parseErrorMessage = "Expected '}'"_s;
        break;
    case TokRBracket:
        m_parseErrorMessage = "Expected ']'"_s;
        break;
    case TokColon:
        m_parseErrorMessage = "Expected ':' before value in object property definition"_s;
        break;
    default: {
        RELEASE_ASSERT_NOT_REACHED();
    }
    }
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE JSValue LiteralParser<CharType, reviverMode>::parsePrimitiveValue(VM& vm)
{
    switch (m_lexer.currentToken()->type) {
    case TokString: {
        JSString* result = tryMakeJSString(vm, m_jsonCache);
        if (!result) [[unlikely]] {
            auto scope = DECLARE_THROW_SCOPE(vm);
            throwOutOfMemoryError(m_globalObject, scope);
            return { };
        }
        if (vm.traps().needsOutOfMemoryError()) [[unlikely]] {
            auto scope = DECLARE_THROW_SCOPE(vm);
            if (throwOutOfMemoryErrorIfOwed(vm, m_globalObject, scope))
                return { };
        }
        m_lexer.nextAfterValue();
        return result;
    }
    case TokNumberInt32: {
        JSValue result = jsNumber(m_lexer.currentToken()->int32Token);
        m_lexer.nextAfterValue();
        return result;
    }
    case TokNumber: {
        JSValue result = jsNumber(m_lexer.currentToken()->numberToken);
        m_lexer.nextAfterValue();
        return result;
    }
    case TokNull:
        m_lexer.nextAfterValue();
        return jsNull();
    case TokTrue:
        m_lexer.nextAfterValue();
        return jsBoolean(true);
    case TokFalse:
        m_lexer.nextAfterValue();
        return jsBoolean(false);
    case TokRBracket:
        m_parseErrorMessage = "Unexpected token ']'"_s;
        return { };
    case TokRBrace:
        m_parseErrorMessage = "Unexpected token '}'"_s;
        return { };
    case TokIdentifier: {
        if constexpr (Lexer::isUTF8) {
            m_parseErrorMessage = "Unexpected identifier"_s;
            return { };
        }
        auto token = m_lexer.currentToken();

        auto tryMakeErrorString = [&] (unsigned length) -> String {
            bool addEllipsis = length != token->stringOrIdentifierLength;
            return tryMakeString("Unexpected identifier \""_s, std::span { token->identifierStart, length }, addEllipsis ? "..."_s : ""_s, '"');
        };

        constexpr unsigned maxLength = 200;

        String errorString = tryMakeErrorString(std::min(token->stringOrIdentifierLength, maxLength));
        if (!errorString) {
            constexpr unsigned shortLength = 10;
            if (token->stringOrIdentifierLength > shortLength)
                errorString = tryMakeErrorString(shortLength);
            if (!errorString)
                errorString = "Unexpected identifier"_s;
        }

        m_parseErrorMessage = errorString;
        return { };
    }
    case TokColon:
        m_parseErrorMessage = "Unexpected token ':'"_s;
        return { };
    case TokLParen:
        m_parseErrorMessage = "Unexpected token '('"_s;
        return { };
    case TokRParen:
        m_parseErrorMessage = "Unexpected token ')'"_s;
        return { };
    case TokComma:
        m_parseErrorMessage = "Unexpected token ','"_s;
        return { };
    case TokDot:
        m_parseErrorMessage = "Unexpected token '.'"_s;
        return { };
    case TokAssign:
        m_parseErrorMessage = "Unexpected token '='"_s;
        return { };
    case TokSemi:
        m_parseErrorMessage = "Unexpected token ';'"_s;
        return { };
    case TokEnd:
        m_parseErrorMessage = "Unexpected EOF"_s;
        return { };
    case TokError:
    default:
        // Error
        m_parseErrorMessage = "Could not parse value expression"_s;
        return { };
    }
}

template<typename CharType, JSONReviverMode reviverMode>
ALWAYS_INLINE JSValue LiteralParser<CharType, reviverMode>::parseIteratively(VM& vm)
{
    if constexpr (Lexer::isUTF8) {
        m_needsIterativeParser = true;
        m_parseErrorMessage = "Nested too deeply"_s;
        return { };
    } else
        return parse(vm, StartParseExpression, nullptr);
}

template<typename CharType, JSONReviverMode reviverMode>
JSValue LiteralParser<CharType, reviverMode>::parseRecursivelyEntry(VM& vm)
    requires (reviverMode == JSONReviverMode::Disabled)
{
    ASSERT(m_mode == StrictJSON);
    if (!Options::useRecursiveJSONParse()) [[unlikely]]
        return parseIteratively(vm);
    TokenType type = m_lexer.currentToken()->type;
    if (type == TokLBrace || type == TokLBracket) {
        JSONCache::ParsingScope parsingScope(m_jsonCache);
        return parseRecursively<ParserMode::StrictJSON>(vm, std::bit_cast<uint8_t*>(vm.softStackLimit()));
    }
    return parsePrimitiveValue(vm);
}

template<typename CharType, JSONReviverMode reviverMode>
JSValue LiteralParser<CharType, reviverMode>::evalRecursivelyEntry(VM& vm)
    requires (reviverMode == JSONReviverMode::Disabled)
{
    ASSERT(m_mode == SloppyJSON);
    if (!Options::useRecursiveJSONParse()) [[unlikely]]
        return parse(vm, StartParseStatement, nullptr);
    TokenType type = m_lexer.currentToken()->type;
    if (type == TokLParen) {
        type = m_lexer.next();

        JSValue result;
        if (type == TokLBrace || type == TokLBracket)
            result = parseRecursively<ParserMode::SloppyJSON>(vm, std::bit_cast<uint8_t*>(vm.softStackLimit()));
        else
            result = parsePrimitiveValue(vm);

        if (m_lexer.currentToken()->type != TokRParen) [[unlikely]] {
            m_parseErrorMessage = "Unexpected content at end of JSON literal"_s;
            return { };
        }
        m_lexer.next();
        return result;
    }

    if (type == TokLBrace) [[unlikely]] {
        m_parseErrorMessage = "Unexpected token '{'"_s;
        return { };
    }

    if (type == TokLBracket)
        return parseRecursively<ParserMode::SloppyJSON>(vm, std::bit_cast<uint8_t*>(vm.softStackLimit()));
    return parsePrimitiveValue(vm);
}

template<typename CharType, JSONReviverMode reviverMode>
JSArray* LiteralParser<CharType, reviverMode>::materializeArray(VM& vm, unsigned stackBase)
{
    unsigned length = m_elementStack.size() - stackBase;
    RELEASE_ASSERT(length);

    auto scope = DECLARE_THROW_SCOPE(vm);

    auto values = unsafeMakeSpan(m_elementStack.begin() + stackBase, length);

    // putDirectIndex would have discovered this while growing the butterfly one element at a time.
    IndexingType indexingType = ArrayWithInt32;
    for (JSValue value : values) {
        if (value.isInt32())
            continue;
        if (value.isDouble()) {
            indexingType = ArrayWithDouble;
            continue;
        }
        indexingType = ArrayWithContiguous;
        break;
    }

    Structure* structure = m_globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType);
    IndexingType actualIndexingType = structure->indexingType();
    if (!hasAnyArrayStorage(actualIndexingType) && length <= MAX_STORAGE_VECTOR_LENGTH) [[likely]] {
        ASSERT(!structure->outOfLineCapacity());
        unsigned vectorLength = Butterfly::optimalContiguousVectorLength(static_cast<size_t>(0), length);
        void* memory = vm.auxiliarySpace().allocate(
            vm,
            Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)),
            nullptr, AllocationFailureMode::ReturnNull);
        if (memory) [[likely]] {
            Butterfly* butterfly = Butterfly::fromBase(memory, 0, 0);
            butterfly->setVectorLength(vectorLength);
            butterfly->setPublicLength(length);
            if (hasDouble(actualIndexingType)) {
                // JSON has no NaN, so every element can be stored as a double.
                auto data = unsafeMakeSpan(butterfly->contiguousDouble().data(), length);
                for (unsigned i = 0; i < length; ++i)
                    data[i] = values[i].asNumber();
            } else {
                auto dst = unsafeMakeSpan(std::bit_cast<JSValue*>(butterfly->contiguous().data()), length);
                if (length == 1)
                    dst[0] = values[0];
                else if (length <= 4) {
                    dst[0] = values[0];
                    dst[1] = values[1];
                    dst[length - 2] = values[length - 2];
                    dst[length - 1] = values[length - 1];
                } else
                    memcpySpan(dst, values);
            }
            Butterfly::clearRange(actualIndexingType, butterfly, length, vectorLength);
            return JSArray::createWithButterfly(vm, nullptr, structure, butterfly);
        }
    }

    // Array storage shapes take the general path, and so do lengths beyond what a contiguous vector
    // can hold and allocation failures, which have to report out of memory rather than crash.
    JSArray* array = constructEmptyArray(m_globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, nullptr);
    for (auto [i, value] : indexedRange(values)) {
        array->putDirectIndex(m_globalObject, i, value);
        RETURN_IF_EXCEPTION(scope, nullptr);
    }
    return array;
}

template<typename CharType, JSONReviverMode reviverMode>
template<ParserMode parserMode>
JSValue LiteralParser<CharType, reviverMode>::parseRecursively(VM& vm, uint8_t* stackLimit)
    requires (reviverMode == JSONReviverMode::Disabled)
{
    if (std::bit_cast<uint8_t*>(currentStackPointer()) < stackLimit) [[unlikely]]
        return parseIteratively(vm);

    auto scope = DECLARE_THROW_SCOPE(vm);
    if (throwOutOfMemoryErrorIfOwed(vm, m_globalObject, scope)) [[unlikely]]
        return { };
    JSONCache& jsonCache = m_jsonCache;
    TokenType type = m_lexer.currentToken()->type;
    // Objects are parsed by this lambda, which has a single call site in the element loop below, so that the
    // objects in an array are parsed in the array's frame rather than by a recursive call each.
    auto parseObject = [&] ALWAYS_INLINE_LAMBDA -> JSValue {
        ASSERT(m_lexer.currentToken()->type == TokLBrace);
        // The objects of an array are made in the array's frame, so the check above is not made for each of them.
        if (throwOutOfMemoryErrorIfOwed(vm, m_globalObject, scope)) [[unlikely]]
            return { };
        JSObject* object = constructEmptyObject(m_globalObject);

        struct ExistingProperty {
            Structure* structure;
            PropertyOffset offset;
        };

        // Dispatching on the first character skips the generic token dispatch that
        // parsePrimitiveValue would otherwise repeat on the token type.
        auto parseValue = [&, &vm = vm](bool lookUpCachedStrings) ALWAYS_INLINE_LAMBDA -> JSValue {
            UNUSED_PARAM(lookUpCachedStrings);
            switch (m_lexer.peek()) {
            case '"': {
                if constexpr (parserMode == StrictJSON && sizeof(CharType) == 1) {
                    if (lookUpCachedStrings) {
                        if (auto* entry = m_lexer.mayHaveCachedString() ? jsonCache.findOrCreateString(vm, m_lexer.remaining(), StructureID(), !Lexer::isUTF8) : nullptr) {
                            m_lexer.advance(entry->textLength());
                            m_lexer.nextAfterValue();
                            return entry->string();
                        }
                    }
                }
                if (m_lexer.nextString() == TokString) [[likely]] {
                    JSString* result = tryMakeJSString(vm, jsonCache);
                    if (!result) [[unlikely]]
                        return parsePrimitiveValue(vm); // Throws the out of memory error.
                    if constexpr (parserMode == StrictJSON && sizeof(CharType) == 1)
                        m_lexer.cacheString(jsonCache, result);
                    m_lexer.nextAfterValue();
                    return result;
                }
                return parsePrimitiveValue(vm);
            }
            case '-':
            case '0': case '1': case '2': case '3': case '4':
            case '5': case '6': case '7': case '8': case '9':
                if (m_lexer.nextNumber() == TokNumberInt32) [[likely]] {
                    JSValue result = jsNumber(m_lexer.currentToken()->int32Token);
                    m_lexer.nextAfterValue();
                    return result;
                }
                return parsePrimitiveValue(vm);
            default: {
                TokenType type = m_lexer.next();
                if (type == TokLBrace || type == TokLBracket)
                    return parseRecursively<parserMode>(vm, stackLimit);
                return parsePrimitiveValue(vm);
            }
            }
        };

        // Objects from JSON are JSFinalObjects that rarely have duplicate keys and usually share an existing
        // Structure, so adding a property is a store plus a StructureID swap with no generic put machinery.
        auto putWithTransition = [&, &vm = vm](StructureID originalStructureID, StructureID newStructureID, PropertyOffset offset, JSValue value) ALWAYS_INLINE_LAMBDA {
            ASSERT(object->structureID() == originalStructureID);
            Structure* originalStructure = originalStructureID.decode();
            Structure* newStructure = newStructureID.decode();
            // Both capacities are zero while the properties still fit in inline storage, which
            // is the common case, and reading them means touching two Structures.
            if (offset >= firstOutOfLineOffset) [[unlikely]] {
                if (originalStructure->outOfLineCapacity() != newStructure->outOfLineCapacity()) {
                    ASSERT(newStructure != originalStructure);
                    Butterfly* newButterfly = object->allocateMoreOutOfLineStorage(vm, originalStructure->outOfLineCapacity(), newStructure->outOfLineCapacity());
                    object->nukeStructureAndSetButterfly(vm, originalStructureID, newButterfly);
                }
            }

            validateOffset(offset);
            ASSERT(newStructure->isValidOffset(offset));
            // This assertion verifies that the concurrent GC won't read garbage if the concurrentGC
            // is running at the same time we put without transitioning.
            ASSERT(!object->getDirect(offset) || !JSValue::encode(object->getDirect(offset)));
            // A property addition transition keeps the cell's type, inline flags, and indexing type,
            // so only the StructureID changes, and one barrier covers both stores.
            ASSERT(newStructure->typeInfo().type() == originalStructure->typeInfo().type());
            ASSERT(newStructure->typeInfo().inlineTypeFlags() == originalStructure->typeInfo().inlineTypeFlags());
            ASSERT(newStructure->indexingModeIncludingHistory() == originalStructure->indexingModeIncludingHistory());
            ASSERT(!newStructure->mayBePrototype()); // There is no way to make it prototype object.
            object->putDirectWithoutBarrier(offset, value);
            object->setStructureIDDirectly(newStructureID);
            vm.writeBarrier(object);
        };

        auto finishObject = [&](TokenType type) ALWAYS_INLINE_LAMBDA -> JSValue {
            if (type != TokRBrace) [[unlikely]] {
                setErrorMessageForToken(TokRBrace);
                return { };
            }
            m_lexer.nextAfterValue();
            return object;
        };

        Structure* structure = object->structure();
        // The index of the current Structure in JSONCache's name table. A name entry stores the index of the
        // Structure it transitions to, so the next key's lookup does not wait on hashing that Structure's ID.
        unsigned structureNameIndex = 0;
        if constexpr (parserMode == StrictJSON)
            structureNameIndex = JSONCache::nameIndex(StructureID::encode(structure));
        auto existingProperty = [&](Structure* structure, PropertyOffset offset) ALWAYS_INLINE_LAMBDA {
            if constexpr (parserMode == StrictJSON)
                structureNameIndex = JSONCache::nameIndex(StructureID::encode(structure));
            return ExistingProperty { structure, offset };
        };

        bool afterComma = false;
        while (true) {
            if constexpr (parserMode == StrictJSON) {
                // JSON.parse will encounter the same-shaped objects repeatedly, so the next key is likely one that an
                // existing transition adds, and it can be compared against the source directly. This loop reads such
                // keys, and string values found in JSONCache, through a local cursor, which unlike the lexer's position
                // can stay in a register. The lexer gets the position back only for values that it has to read.
                StructureID structureID = StructureID::encode(structure);
                const CharType* cursor = m_lexer.ptr();
                const CharType* end = m_lexer.end();
                while (true) {
                    if (cursor < end && *cursor != '"') [[unlikely]] {
                        while (cursor < end && isJSONWhiteSpace(*cursor))
                            ++cursor;
                    }
                    auto* entry = jsonCache.findName(structureID, structureNameIndex, std::span { std::bit_cast<const typename Lexer::CachedCharType*>(cursor), static_cast<size_t>(end - cursor) });
                    if (!entry || (Lexer::isUTF8 && !entry->textIsASCII))
                        break;
                    cursor += entry->textLength;
                    StructureID newStructureID = entry->to.value();
                    PropertyOffset offset = entry->offset;
                    structureNameIndex = entry->toNameIndex;

                    // The name text ends at the colon. Whitespace after it, which only indented JSON has, is left to
                    // the lexer, so that compact JSON does not pay for checking it here.
                    JSValue value;
                    if (cursor < end) [[likely]] {
                        if (*cursor == '"') {
                            if constexpr (sizeof(CharType) == 1) {
                                std::span source { std::bit_cast<const typename Lexer::CachedCharType*>(cursor), static_cast<size_t>(end - cursor) };
                                if (auto* stringEntry = Lexer::mayHaveCachedString(cursor, end) ? jsonCache.findOrCreateString(vm, source, newStructureID, !Lexer::isUTF8) : nullptr) {
                                    value = stringEntry->string();
                                    cursor += stringEntry->textLength();
                                }
                            }
                        } else if (isASCIIDigit(*cursor)) {
                            auto endsProperty = [&](const CharType* position) ALWAYS_INLINE_LAMBDA {
                                return position < end && (*position == ',' || *position == '}');
                            };
                            uint64_t integer;
                            const CharType* digits = scanJSONIntegerDigits(cursor, end, integer);
                            if (static_cast<size_t>(digits - cursor) <= numberOfDigitsForSafeInt32 && endsProperty(digits)) {
                                value = jsNumber(static_cast<int32_t>(integer));
                                cursor = digits;
                            } else if (auto decimal = scanDecimalNumber<DecimalFractionSyntax::RequiresDigit>(cursor, digits, end, integer); decimal && endsProperty(decimal->end)) {
                                value = jsNumber(WTF::parseDoubleFromDecimalDigits(decimal->mantissa, decimal->exponent, decimal->digitCount));
                                cursor = decimal->end;
                            }
                        }
                    }

                    TokenType type;
                    if (value) {
                        putWithTransition(structureID, newStructureID, offset, value);
                        structureID = newStructureID;
                        if (cursor < end) [[likely]] {
                            if (*cursor == ',') {
                                ++cursor;
                                afterComma = true;
                                continue;
                            }
                            if (*cursor == '}') {
                                m_lexer.setPtr(cursor + 1);
                                m_lexer.nextAfterValue();
                                return object;
                            }
                        }
                        m_lexer.setPtr(cursor);
                        type = m_lexer.next();
                    } else {
                        // JSONCache keeps the Structure alive only while the entry stays in it. Parsing the value can
                        // evict the entry and run a GC, and conservative scanning does not recognize a StructureID.
                        EnsureStillAliveScope newStructureScope(newStructureID.decode());
                        m_lexer.setPtr(cursor);
                        value = parseValue(/* lookUpCachedStrings */ false);
                        EXCEPTION_ASSERT((!!scope.exception() || !m_parseErrorMessage.isNull()) == !value);
                        if (!value) [[unlikely]]
                            return { };
                        putWithTransition(structureID, newStructureID, offset, value);
                        structureID = newStructureID;
                        type = m_lexer.currentToken()->type;
                    }

                    cursor = m_lexer.ptr();
                    if (type == TokComma) [[likely]] {
                        afterComma = true;
                        continue;
                    }
                    return finishObject(type);
                }
                m_lexer.setPtr(cursor);
                structure = structureID.decode();
            }

            std::optional<ExistingProperty> consumedProperty;
            if constexpr (parserMode == StrictJSON) {
                if (Structure* transition = structure->trySingleTransition()) {
                    SUPPRESS_UNCOUNTED_LOCAL UniquedStringImpl* name = transition->transitionPropertyName();
                    if (transition->transitionKind() == TransitionKind::PropertyAddition
                        && (!vm.mayHaveUncacheableTransitions() || transition->isCacheableTransitionFrom(structure))
                        && !transition->transitionPropertyAttributes()
                        && !name->isSymbol()
                        && name->is8Bit()
                        && m_lexer.tryConsumeStringEqualTo(name->span8())) {
                        PropertyOffset offset = transition->transitionOffset();
                        jsonCache.addName(structure, transition, offset);
                        consumedProperty = existingProperty(transition, offset);
                    }
                }
            }

            if (!consumedProperty) {
                TokenType type;
                if (sizeof(CharType) == 2 && !afterComma)
                    type = m_lexer.nextMaybeIdentifier();
                else
                    type = m_lexer.next();
                bool isPropertyKey = type == TokString;
                if constexpr (parserMode != StrictJSON)
                    isPropertyKey |= type == TokIdentifier;
                if (!isPropertyKey) [[unlikely]] {
                    if (afterComma) {
                        m_parseErrorMessage = "Property name must be a string literal"_s;
                        return { };
                    }
                    return finishObject(type);
                }
            }

            ASSERT(object->structure() == structure);
            auto* originalStructure = structure;
            auto property = [&, &vm = vm] ALWAYS_INLINE_LAMBDA -> Variant<ExistingProperty, Identifier> {
                if (consumedProperty)
                    return *consumedProperty;
                if (Structure* transition = originalStructure->trySingleTransition()) {
                    // This check avoids hash lookup and refcount churn in the common case of a matching single transition.
                    SUPPRESS_UNCOUNTED_ARG if (transition->transitionKind() == TransitionKind::PropertyAddition
                        && (!vm.mayHaveUncacheableTransitions() || transition->isCacheableTransitionFrom(originalStructure))
                        && !transition->transitionPropertyAttributes()
                        && equalIdentifier(transition->transitionPropertyName(), m_lexer.currentToken())) {
                        if constexpr (parserMode == StrictJSON)
                            return existingProperty(transition, transition->transitionOffset());
                        else if (transition->transitionPropertyName() != Identifiers::underscoreProtoAtom() && m_visitedUnderscoreProto.isEmpty())
                            return existingProperty(transition, transition->transitionOffset());
                    }
                } else if (!originalStructure->isDictionary()) {
                    bool isCacheable = false;
                    if constexpr (parserMode == StrictJSON) {
                        auto token = m_lexer.currentToken();
                        auto tryCachedTransition = [&]<typename KeyCharacterType>(std::span<const KeyCharacterType> key) ALWAYS_INLINE_LAMBDA -> Structure* {
                            isCacheable = true;
                            Structure* transition = jsonCache.getTransition(originalStructure, key);
#if ASSERT_ENABLED
                            if (transition) {
                                PropertyOffset expectedOffset = 0;
                                RefPtr<AtomStringImpl> expectedName = key.empty() ? RefPtr { emptyAtom().impl() } : AtomStringImpl::lookUp(key);
                                ASSERT(expectedName);
                                ASSERT(Structure::addPropertyTransitionToExistingStructure(originalStructure, expectedName.get(), 0, expectedOffset) == transition);
                                ASSERT(expectedOffset == transition->transitionOffset());
                            }
#endif
                            return transition;
                        };
                        Structure* transition = nullptr;
                        if (token->type == TokString) {
                            if (token->stringIs8Bit)
                                transition = tryCachedTransition(token->string8());
                            else if constexpr (sizeof(CharType) == 2)
                                transition = tryCachedTransition(token->string16());
                        }
                        if (transition) {
                            PropertyOffset offset = transition->transitionOffset();
                            jsonCache.addPrefixedName(originalStructure, transition, offset);
                            return existingProperty(transition, offset);
                        }
                    }
                    // This check avoids refcount churn in the common case of a cached Identifier.
                    if (SUPPRESS_UNCOUNTED_LOCAL AtomStringImpl* ident = existingIdentifier(vm, jsonCache, m_lexer.currentToken())) {
                        PropertyOffset offset = 0;
                        Structure* newStructure = Structure::addPropertyTransitionToExistingStructure(originalStructure, ident, 0, offset);
                        if (newStructure && (!vm.mayHaveUncacheableTransitions() || newStructure->isCacheableTransitionFrom(originalStructure))) [[likely]] {
                            if constexpr (parserMode == StrictJSON) {
                                if (isCacheable) {
                                    auto token = m_lexer.currentToken();
                                    if (sizeof(CharType) == 1 || token->stringIs8Bit)
                                        jsonCache.addTransition(originalStructure, newStructure, token->string8());
                                    else
                                        jsonCache.addTransition(originalStructure, newStructure, token->string16());
                                    jsonCache.addPrefixedName(originalStructure, newStructure, offset);
                                }
                                return existingProperty(newStructure, offset);
                            } else if (newStructure->transitionPropertyName() != Identifiers::underscoreProtoAtom() && m_visitedUnderscoreProto.isEmpty())
                                return existingProperty(newStructure, offset);
                        }
                        return Identifier::fromString(vm, ident);
                    }
                }

                return makeIdentifier(vm, m_lexer.currentToken());
            }();

            if (!m_lexer.consumeColon()) [[unlikely]] {
                setErrorMessageForToken(TokColon);
                return { };
            }

            JSValue value = parseValue(/* lookUpCachedStrings */ true);
            EXCEPTION_ASSERT((!!scope.exception() || !m_parseErrorMessage.isNull()) == !value);
            if (!value) [[unlikely]]
                return { };

            // After parseRecursively, user code may have run (e.g. due to a __proto__ setter in a
            // nested object), which may have changed the structure of the object. This invalidates
            // any cached transition, so reset it to Identifier to take the slow path.
            if constexpr (parserMode != StrictJSON) {
                if (object->structure() != originalStructure && std::holds_alternative<ExistingProperty>(property)) [[unlikely]]
                    property = Identifier::fromUid(vm, std::get<ExistingProperty>(property).structure->transitionPropertyName());
            } else {
                // A strict JSON value cannot run user code, so parsing it cannot have changed the parent's Structure,
                // but for a dictionary that was being filled and has been given its shared Structure meanwhile.
                ASSERT(object->structure() == originalStructure || (originalStructure->isDictionary() && std::holds_alternative<Identifier>(property)));
            }

            if (std::holds_alternative<ExistingProperty>(property)) {
                auto& [newStructure, offset] = std::get<ExistingProperty>(property);
                ASSERT(newStructure != originalStructure);
                putWithTransition(StructureID::encode(originalStructure), StructureID::encode(newStructure), offset, value);
                structure = newStructure;
            } else {
                ASSERT(std::holds_alternative<Identifier>(property));
                auto& ident = std::get<Identifier>(property);
                if (parserMode != StrictJSON && ident == Identifiers::underscoreProtoAtom()) [[unlikely]] {
                    if (!m_visitedUnderscoreProto.add(object).isNewEntry) [[unlikely]] {
                        m_parseErrorMessage = "Attempted to redefine __proto__ property"_s;
                        return { };
                    }
                    PutPropertySlot slot(object, m_nullOrCodeBlock && m_nullOrCodeBlock->ownerExecutable()->isInStrictContext());
                    JSValue(object).put(m_globalObject, ident, value, slot);
                    RETURN_IF_EXCEPTION(scope, { });
                } else if (std::optional<uint32_t> index = parseIndex(ident)) {
                    object->putDirectIndex(m_globalObject, index.value(), value);
                    RETURN_IF_EXCEPTION(scope, { });
                } else
                    object->putDirect(vm, ident, value);
                structure = object->structure();
                if constexpr (parserMode == StrictJSON)
                    structureNameIndex = JSONCache::nameIndex(StructureID::encode(structure));
            }

            TokenType separator = m_lexer.currentToken()->type;
            if (separator == TokComma) {
                afterComma = true;
                continue;
            }
            return finishObject(separator);
        }
    };

    bool isArray = type == TokLBracket;
    ASSERT(isArray || type == TokLBrace);
    unsigned stackBase = 0;
    if (isArray) {
        type = m_lexer.next();
        if (type == TokRBracket) {
            m_lexer.nextAfterValue();
            RELEASE_AND_RETURN(scope, constructEmptyArray(m_globalObject, nullptr));
        }
        // Elements are collected first so that the array is allocated once at its final length and
        // indexing type, rather than growing a butterfly once per element.
        stackBase = m_elementStack.size();
    }

    while (true) {
        JSValue value;
        if (type == TokLBrace)
            value = parseObject();
        else if (type == TokLBracket)
            value = parseRecursively<parserMode>(vm, stackLimit);
        else
            value = parsePrimitiveValue(vm);
        if (!isArray)
            return value;
        EXCEPTION_ASSERT((!!scope.exception() || !m_parseErrorMessage.isNull()) == !value);
        if (!value) [[unlikely]] {
            m_elementStack.shrink(stackBase);
            return { };
        }
        m_elementStack.append(value);
        if (m_elementStack.hasOverflowed()) [[unlikely]] {
            m_elementStack.shrink(stackBase);
            throwOutOfMemoryError(m_globalObject, scope);
            return { };
        }

        type = m_lexer.currentToken()->type;
        if (type == TokComma) {
            type = m_lexer.nextValueStart();
            if (type == TokRBracket) [[unlikely]] {
                m_parseErrorMessage = "Unexpected comma at the end of array expression"_s;
                m_elementStack.shrink(stackBase);
                return { };
            }
            continue;
        }

        if (type != TokRBracket) [[unlikely]] {
            setErrorMessageForToken(TokRBracket);
            m_elementStack.shrink(stackBase);
            return { };
        }

        m_lexer.nextAfterValue();
        break;
    }

    JSArray* array = materializeArray(vm, stackBase);
    m_elementStack.shrink(stackBase);
    RETURN_IF_EXCEPTION(scope, { });
    return array;
}

const JSONRanges::Entry* JSONRanges::findMemberSlow(const Entry& object, UniquedStringImpl* key) const
{
    constexpr unsigned mostMembersWithoutIndex = 16;
    std::span members = membersOf(object);
    if (members.size() <= mostMembersWithoutIndex) {
        for (size_t index = members.size(); index--;) {
            if (members[index].key == key)
                return &members[index];
        }
        return nullptr;
    }
    auto& indexOfKeys = m_indexesOfKeys.ensure(&object, [&] {
        auto result = makeUnique<IndexOfKeys>();
        for (unsigned index = 0; index < members.size(); ++index)
            result->set(members[index].key, index);
        return result;
    }).iterator->value;
    auto found = indexOfKeys->find(key);
    return found == indexOfKeys->end() ? nullptr : &members[found->value];
}

bool JSONRanges::tryClose(const OpenEntry& open, unsigned end, Entry& closed)
{
    JSObject* object = asObject(m_values.at(open.value));
    std::span members = m_pendingMembers.mutableSpan().subspan(open.firstPendingMember);
    bool isArray = isJSArray(object);
    closed = Entry {
        .value = open.value,
        .range = { open.begin, end },
        .firstMember = static_cast<unsigned>(m_members.size()),
        .numberOfMembers = static_cast<unsigned>(members.size()),
        .kind = isArray ? Entry::Kind::Array : Entry::Kind::Object,
        .mayRepeatKeys = !isArray && object->structure()->inlineSize() + object->structure()->outOfLineSize() != members.size(),
    };
    for (Entry& member : members) {
        if (!m_members.tryAppend(WTF::move(member))) [[unlikely]]
            return false;
    }
    m_pendingMembers.shrink(open.firstPendingMember);
    return true;
}

constexpr unsigned maximumRangesStackRecursion = 4500;

template <typename CharType, JSONReviverMode reviverMode>
JSValue LiteralParser<CharType, reviverMode>::parse(VM& vm, ParserState initialState, JSONRanges* sourceRanges)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    ParserState state = initialState;
    JSValue lastValue;
    JSONRanges::Entry lastValueRange;

    while (1) {
        switch(state) {
        startParseArray:
        case StartParseArray: {
            if (throwOutOfMemoryErrorIfOwed(vm, m_globalObject, scope)) [[unlikely]]
                return { };
            JSArray* array = constructEmptyArray(m_globalObject, nullptr);
            RETURN_IF_EXCEPTION(scope, { });
            m_objectStack.appendWithCrashOnOverflow(array);
            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges) {
                    if (m_rangesStack.size() >= maximumRangesStackRecursion) [[unlikely]]
                        return throwStackOverflowError(m_globalObject, scope);

                    unsigned startOffset = static_cast<unsigned>(m_lexer.currentTokenStart() - m_lexer.start());
                    m_rangesStack.append(sourceRanges->open(array, startOffset));
                }
            }
        }
        doParseArrayStartExpression:
        [[fallthrough]];
        case DoParseArrayStartExpression: {
            TokenType lastToken = m_lexer.currentToken()->type;
            if (m_lexer.next() == TokRBracket) {
                if (lastToken == TokComma) [[unlikely]] {
                    m_parseErrorMessage = "Unexpected comma at the end of array expression"_s;
                    return { };
                }
                if constexpr (reviverMode == JSONReviverMode::Enabled) {
                    if (sourceRanges && !sourceRanges->tryClose(m_rangesStack.takeLast(), static_cast<unsigned>(m_lexer.currentTokenEnd() - m_lexer.start()), lastValueRange)) [[unlikely]] {
                        throwOutOfMemoryError(m_globalObject, scope);
                        return { };
                    }
                }
                m_lexer.next();
                lastValue = m_objectStack.takeLast();
                break;
            }

            m_stateStack.append(DoParseArrayEndExpression);
            goto startParseExpression;
        }
        case DoParseArrayEndExpression: {
            JSArray* array = asArray(m_objectStack.last());
            array->putDirectIndex(m_globalObject, array->length(), lastValue);
            RETURN_IF_EXCEPTION(scope, { });
            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges && !sourceRanges->tryAppendMember(WTF::move(lastValueRange))) [[unlikely]] {
                    throwOutOfMemoryError(m_globalObject, scope);
                    return { };
                }
            }

            if (m_lexer.currentToken()->type == TokComma)
                goto doParseArrayStartExpression;

            if (m_lexer.currentToken()->type != TokRBracket) [[unlikely]] {
                setErrorMessageForToken(TokRBracket);
                return { };
            }
            
            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges && !sourceRanges->tryClose(m_rangesStack.takeLast(), static_cast<unsigned>(m_lexer.currentTokenEnd() - m_lexer.start()), lastValueRange)) [[unlikely]] {
                    throwOutOfMemoryError(m_globalObject, scope);
                    return { };
                }
            }
            m_lexer.next();
            lastValue = m_objectStack.takeLast();
            break;
        }
        startParseObject:
        case StartParseObject: {
            if (throwOutOfMemoryErrorIfOwed(vm, m_globalObject, scope)) [[unlikely]]
                return { };
            JSObject* object = constructEmptyObject(m_globalObject);
            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges) {
                    if (m_rangesStack.size() >= maximumRangesStackRecursion) [[unlikely]]
                        return throwStackOverflowError(m_globalObject, scope);

                    unsigned startOffset = static_cast<unsigned>(m_lexer.currentTokenStart() - m_lexer.start());
                    m_rangesStack.append(sourceRanges->open(object, startOffset));
                }
            }

            TokenType type = m_lexer.next();
            if (type == TokString || (m_mode != StrictJSON && type == TokIdentifier)) {
                while (true) {
                    Identifier ident = makeIdentifier(vm, m_lexer.currentToken());

                    if (m_lexer.next() != TokColon) [[unlikely]] {
                        setErrorMessageForToken(TokColon);
                        return { };
                    }

                    TokenType nextType = m_lexer.next();
                    if (nextType == TokLBrace || nextType == TokLBracket) {
                        if (!m_identifierStack.tryAppend(WTF::move(ident))) [[unlikely]] {
                            throwOutOfMemoryError(m_globalObject, scope);
                            return { };
                        }
                        m_objectStack.appendWithCrashOnOverflow(object);
                        m_stateStack.append(DoParseObjectEndExpression);
                        if (nextType == TokLBrace)
                            goto startParseObject;
                        ASSERT(nextType == TokLBracket);
                        goto startParseArray;
                    }

                    // Leaf object construction fast path.
                    WTF::Range<unsigned> propertyRange {
                        static_cast<unsigned>(m_lexer.currentTokenStart() - m_lexer.start()),
                        static_cast<unsigned>(m_lexer.currentTokenEnd() - m_lexer.start())
                    };
                    JSValue primitive = parsePrimitiveValue(vm);
                    if (!primitive) [[unlikely]]
                        RELEASE_AND_RETURN(scope, { });

                    if (m_mode != StrictJSON && ident == Identifiers::underscoreProtoAtom()) [[unlikely]] {
                        ASSERT(!sourceRanges);
                        if (!m_visitedUnderscoreProto.add(object).isNewEntry) [[unlikely]] {
                            m_parseErrorMessage = "Attempted to redefine __proto__ property"_s;
                            return { };
                        }
                        PutPropertySlot slot(object, m_nullOrCodeBlock && m_nullOrCodeBlock->ownerExecutable()->isInStrictContext());
                        JSValue(object).put(m_globalObject, ident, primitive, slot);
                        RETURN_IF_EXCEPTION(scope, { });
                    } else {
                        if (std::optional<uint32_t> index = parseIndex(ident)) {
                            object->putDirectIndex(m_globalObject, index.value(), primitive);
                            RETURN_IF_EXCEPTION(scope, { });
                        } else
                            object->putDirect(vm, ident, primitive);

                        if constexpr (reviverMode == JSONReviverMode::Enabled) {
                            if (sourceRanges && !sourceRanges->tryAppendMember({ .value = sourceRanges->record(primitive), .range = propertyRange, .key = ident.impl() })) [[unlikely]] {
                                throwOutOfMemoryError(m_globalObject, scope);
                                return { };
                            }
                        }
                    }

                    if (m_lexer.currentToken()->type != TokComma)
                        break;

                    nextType = m_lexer.next();
                    if (nextType != TokString && (m_mode == StrictJSON || nextType != TokIdentifier)) [[unlikely]] {
                        m_parseErrorMessage = "Property name must be a string literal"_s;
                        return { };
                    }
                }

                if (m_lexer.currentToken()->type != TokRBrace) [[unlikely]] {
                    setErrorMessageForToken(TokRBrace);
                    return { };
                }

                if constexpr (reviverMode == JSONReviverMode::Enabled) {
                    if (sourceRanges && !sourceRanges->tryClose(m_rangesStack.takeLast(), static_cast<unsigned>(m_lexer.currentTokenEnd() - m_lexer.start()), lastValueRange)) [[unlikely]] {
                        throwOutOfMemoryError(m_globalObject, scope);
                        return { };
                    }
                }
                m_lexer.next();
                lastValue = object;
                break;
            }

            if (type != TokRBrace) [[unlikely]] {
                setErrorMessageForToken(TokRBrace);
                return { };
            }

            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges && !sourceRanges->tryClose(m_rangesStack.takeLast(), static_cast<unsigned>(m_lexer.currentTokenEnd() - m_lexer.start()), lastValueRange)) [[unlikely]] {
                    throwOutOfMemoryError(m_globalObject, scope);
                    return { };
                }
            }
            m_lexer.next();
            lastValue = object;
            break;
        }
        doParseObjectStartExpression:
        case DoParseObjectStartExpression: {
            TokenType type = m_lexer.next();
            if (type != TokString && (m_mode == StrictJSON || type != TokIdentifier)) [[unlikely]] {
                m_parseErrorMessage = "Property name must be a string literal"_s;
                return { };
            }
            m_identifierStack.append(makeIdentifier(vm, m_lexer.currentToken()));

            // Check for colon
            if (m_lexer.next() != TokColon) [[unlikely]] {
                setErrorMessageForToken(TokColon);
                return { };
            }

            m_lexer.next();
            m_stateStack.append(DoParseObjectEndExpression);
            goto startParseExpression;
        }
        case DoParseObjectEndExpression:
        {
            JSObject* object = asObject(m_objectStack.last());
            Identifier ident = m_identifierStack.takeLast();
            if (m_mode != StrictJSON && ident == Identifiers::underscoreProtoAtom()) [[unlikely]] {
                ASSERT(!sourceRanges);
                if (!m_visitedUnderscoreProto.add(object).isNewEntry) [[unlikely]] {
                    m_parseErrorMessage = "Attempted to redefine __proto__ property"_s;
                    return { };
                }
                PutPropertySlot slot(object, m_nullOrCodeBlock && m_nullOrCodeBlock->ownerExecutable()->isInStrictContext());
                JSValue(object).put(m_globalObject, ident, lastValue, slot);
                RETURN_IF_EXCEPTION(scope, { });
            } else {
                if (std::optional<uint32_t> index = parseIndex(ident)) {
                    object->putDirectIndex(m_globalObject, index.value(), lastValue);
                    RETURN_IF_EXCEPTION(scope, { });
                } else
                    object->putDirect(vm, ident, lastValue);

                if constexpr (reviverMode == JSONReviverMode::Enabled) {
                    if (sourceRanges) {
                        lastValueRange.key = ident.impl();
                        if (!sourceRanges->tryAppendMember(WTF::move(lastValueRange))) [[unlikely]] {
                            throwOutOfMemoryError(m_globalObject, scope);
                            return { };
                        }
                    }
                }
            }
            if (m_lexer.currentToken()->type == TokComma)
                goto doParseObjectStartExpression;
            if (m_lexer.currentToken()->type != TokRBrace) [[unlikely]] {
                setErrorMessageForToken(TokRBrace);
                return { };
            }

            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges && !sourceRanges->tryClose(m_rangesStack.takeLast(), static_cast<unsigned>(m_lexer.currentTokenEnd() - m_lexer.start()), lastValueRange)) [[unlikely]] {
                    throwOutOfMemoryError(m_globalObject, scope);
                    return { };
                }
            }
            m_lexer.next();
            lastValue = m_objectStack.takeLast();
            break;
        }
        startParseExpression:
        case StartParseExpression: {
            TokenType type = m_lexer.currentToken()->type;
            if (type == TokLBracket)
                goto startParseArray;
            if (type == TokLBrace)
                goto startParseObject;

            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges) {
                    lastValueRange = JSONRanges::Entry {
                        .range = {
                            static_cast<unsigned>(m_lexer.currentTokenStart() - m_lexer.start()),
                            static_cast<unsigned>(m_lexer.currentTokenEnd() - m_lexer.start())
                        },
                    };
                }
            }
            lastValue = parsePrimitiveValue(vm);
            if (!lastValue) [[unlikely]]
                RELEASE_AND_RETURN(scope, { });
            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges)
                    lastValueRange.value = sourceRanges->record(lastValue);
            }
            break;
        }
        case StartParseStatement: {
            ASSERT(!sourceRanges);
            switch (m_lexer.currentToken()->type) {
            case TokLBracket:
            case TokNumber:
            case TokNumberInt32:
            case TokString: {
                lastValue = parsePrimitiveValue(vm);
                if (!lastValue) [[unlikely]]
                    RELEASE_AND_RETURN(scope, { });
                break;
            }

            case TokLParen: {
                m_lexer.next();
                m_stateStack.append(StartParseStatementEndStatement);
                goto startParseExpression;
            }
            case TokRBracket:
                m_parseErrorMessage = "Unexpected token ']'"_s;
                return { };
            case TokLBrace:
                m_parseErrorMessage = "Unexpected token '{'"_s;
                return { };
            case TokRBrace:
                m_parseErrorMessage = "Unexpected token '}'"_s;
                return { };
            case TokIdentifier:
                m_parseErrorMessage = "Unexpected identifier"_s;
                return { };
            case TokColon:
                m_parseErrorMessage = "Unexpected token ':'"_s;
                return { };
            case TokRParen:
                m_parseErrorMessage = "Unexpected token ')'"_s;
                return { };
            case TokComma:
                m_parseErrorMessage = "Unexpected token ','"_s;
                return { };
            case TokTrue:
                m_parseErrorMessage = "Unexpected token 'true'"_s;
                return { };
            case TokFalse:
                m_parseErrorMessage = "Unexpected token 'false'"_s;
                return { };
            case TokNull:
                m_parseErrorMessage = "Unexpected token 'null'"_s;
                return { };
            case TokEnd:
                m_parseErrorMessage = "Unexpected EOF"_s;
                return { };
            case TokDot:
                m_parseErrorMessage = "Unexpected token '.'"_s;
                return { };
            case TokAssign:
                m_parseErrorMessage = "Unexpected token '='"_s;
                return { };
            case TokSemi:
                m_parseErrorMessage = "Unexpected token ';'"_s;
                return { };
            case TokError:
            default:
                m_parseErrorMessage = "Could not parse statement"_s;
                return { };
            }
            break;
        }
        case StartParseStatementEndStatement: {
            ASSERT(!sourceRanges);
            ASSERT(m_stateStack.isEmpty());
            if (m_lexer.currentToken()->type != TokRParen)
                return { };
            if (m_lexer.next() == TokEnd)
                return lastValue;
            m_parseErrorMessage = "Unexpected content at end of JSON literal"_s;
            return { };
        }
        default:
            RELEASE_ASSERT_NOT_REACHED();
        }
        if (m_stateStack.isEmpty()) {
            if constexpr (reviverMode == JSONReviverMode::Enabled) {
                if (sourceRanges)
                    sourceRanges->setRoot(WTF::move(lastValueRange));
            }
            return lastValue;
        }
        state = m_stateStack.takeLast();
        continue;
    }
}

#if USE(BUN_JSC_ADDITIONS)
template<typename CharType, JSONReviverMode reviverMode>
StreamingJSONParseResult LiteralParser<CharType, reviverMode>::tryStreamingParse(MarkedArgumentBuffer& results)
    requires (reviverMode == JSONReviverMode::Disabled)
{
    ASSERT(m_mode == StrictJSON);
    VM& vm = getVM(m_globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t lastGoodPosition = 0;

    // parseRecursively() holds a transition that it took from JSONCache as a StructureID, which the conservative scan
    // does not see, across a collection. JSONCache marks its transitions only while a parse runs.
    JSONCache::ParsingScope parsingScope(m_jsonCache);

    m_lexer.next();

    while (true) {
        TokenType type = m_lexer.currentToken()->type;

        if (type == TokEnd)
            return { lastGoodPosition, StreamingJSONParseResult::Status::Complete };

        JSValue value;
        if (type == TokLBrace || type == TokLBracket) {
            if (Options::useRecursiveJSONParse()) [[likely]]
                value = parseRecursively<StrictJSON>(vm, std::bit_cast<uint8_t*>(vm.softStackLimit()));
            else
                value = parseIteratively(vm);
        } else
            value = parsePrimitiveValue(vm);
        RETURN_IF_EXCEPTION(scope, (StreamingJSONParseResult { lastGoodPosition, StreamingJSONParseResult::Status::Error }));

        if (!value) {
            if (m_needsIterativeParser) [[unlikely]] {
                // The caller starts again at the first byte, so it gets the values of the lines in front once more.
                results.clear();
                return { 0, StreamingJSONParseResult::Status::NeedsText };
            }
            if (m_lexer.failedToAllocate()) [[unlikely]] {
                throwOutOfMemoryError(m_globalObject, scope);
                return { lastGoodPosition, StreamingJSONParseResult::Status::Error };
            }
            if (m_lexer.isAtEnd())
                return { lastGoodPosition, StreamingJSONParseResult::Status::NeedMoreData };
            return { lastGoodPosition, StreamingJSONParseResult::Status::Error };
        }

        results.appendWithCrashOnOverflow(value);

        // The token after the value is already lexed. lex() records where the value ended, but
        // nextAfterValue() lexes `,` `}` and `]` without lex(), so walk back from the token.
        const CharType* valueEnd = m_lexer.positionAfterLastToken();
        TokenType nextType = m_lexer.currentToken()->type;
        if (nextType == TokComma || nextType == TokRBrace || nextType == TokRBracket) {
            valueEnd = m_lexer.ptr() - 1;
            while (isJSONWhiteSpace(valueEnd[-1]))
                --valueEnd;
        }
        lastGoodPosition = static_cast<size_t>(valueEnd - m_lexer.start());

        // Find the next newline and skip directly to it — one WTF::find,
        // which uses memchr for 8-bit. This is both the delimiter check
        // and the advance.
        auto remaining = std::span { valueEnd, m_lexer.end() };
        size_t nlIndex = WTF::find(std::span { std::bit_cast<const typename Lexer::CachedCharType*>(remaining.data()), remaining.size() }, static_cast<typename Lexer::CachedCharType>('\n'));
        if (nlIndex != notFound) {
            // JSONL/NDJSON: exactly one value per line. Anything other than
            // JSON whitespace between the value and the line terminator is an
            // error — otherwise a second value or arbitrary garbage on the
            // same line would be silently dropped.
            for (size_t i = 0; i < nlIndex; ++i) {
                if (!isJSONWhiteSpace(remaining[i])) {
                    m_parseErrorMessage = "Unexpected content after JSON value"_s;
                    return { lastGoodPosition, StreamingJSONParseResult::Status::Error };
                }
            }
            m_lexer.advanceTo(remaining.data() + nlIndex + 1);
            m_lexer.next();
        } else if (m_lexer.currentToken()->type != TokEnd) {
            m_parseErrorMessage = "Expected newline between JSON values"_s;
            return { lastGoodPosition, StreamingJSONParseResult::Status::Error };
        }
    }
}
#endif // USE(BUN_JSC_ADDITIONS)

// Instantiate the two flavors of LiteralParser we need instead of putting most of this file in LiteralParser.h
template class LiteralParser<Latin1Character, JSONReviverMode::Enabled>;
template class LiteralParser<char16_t, JSONReviverMode::Enabled>;
template class LiteralParser<Latin1Character, JSONReviverMode::Disabled>;
template class LiteralParser<char16_t, JSONReviverMode::Disabled>;

NEVER_INLINE JSValue tryEvalAsJSON(JSGlobalObject* globalObject, StringView source, CodeBlock* nullOrCodeBlock)
{
    JSC_REMOVABLE_DEFINITION(Interpreter, tryEvalAsJSON);
    if (source.is8Bit()) {
        LiteralParser<Latin1Character, JSONReviverMode::Disabled> preparser(globalObject, source.span8(), SloppyJSON, nullOrCodeBlock);
        return preparser.tryEval();
    }
    LiteralParser<char16_t, JSONReviverMode::Disabled> preparser(globalObject, source.span16(), SloppyJSON, nullOrCodeBlock);
    return preparser.tryEval();
}

JSValue JSONParse(JSGlobalObject* globalObject, std::span<const char8_t> utf8)
{
    RELEASE_ASSERT(utf8.size() <= String::MaxLength);
    if (!charactersAreAllASCII(utf8))
        return { };
#if ENABLE(AOT)
    if (globalObject->aotInstance()) [[unlikely]] {
        if (JSValue parsed = AOT::tryParseJSON(globalObject, StringView { byteCast<Latin1Character>(utf8) }, AOT::JSONTextMemory::MayChange))
            return parsed;
    }
#endif
    LiteralParser<Latin1Character, JSONReviverMode::Disabled> parser(globalObject, byteCast<Latin1Character>(utf8), StrictJSON);
    return parser.tryLiteralParse();
}

#if USE(BUN_JSC_ADDITIONS)
StreamingJSONParseResult streamingJSONParse(JSGlobalObject* globalObject, std::span<const char8_t> utf8, MarkedArgumentBuffer& results)
{
    RELEASE_ASSERT(utf8.size() <= String::MaxLength);
    if (!charactersAreAllASCII(utf8))
        return { 0, StreamingJSONParseResult::Status::NeedsText };
    LiteralParser<Latin1Character, JSONReviverMode::Disabled> parser(globalObject, byteCast<Latin1Character>(utf8), StrictJSON);
    return parser.tryStreamingParse(results);
}
#endif

}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
