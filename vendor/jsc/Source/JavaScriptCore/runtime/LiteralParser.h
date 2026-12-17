/*
 * Copyright (C) 2009-2024 Apple Inc. All rights reserved.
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

#include "ArgList.h"
#include "GetVM.h"
#include "Identifier.h"
#include "JSCJSValue.h"
#include "Strong.h"
#if USE(BUN_JSC_ADDITIONS)
#include "JSONObject.h"
#endif
#include <array>
#include <wtf/Range.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/WTFString.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

class JSArray;
class JSONCache;

enum ParserMode : uint8_t { StrictJSON, SloppyJSON, JSONP };
enum class SafeStringCharacterSet : uint8_t { Strict, Sloppy };
enum class JSONReviverMode : uint8_t { Disabled, Enabled };

enum JSONPPathEntryType : uint8_t {
    JSONPPathEntryTypeDeclareVar, // var pathEntryName = JSON
    JSONPPathEntryTypeDot, // <prior entries>.pathEntryName = JSON
    JSONPPathEntryTypeLookup, // <prior entries>[pathIndex] = JSON
    JSONPPathEntryTypeCall // <prior entries>(JSON)
};

enum ParserState : uint8_t {
    StartParseObject, StartParseArray, StartParseExpression,
    StartParseStatement, StartParseStatementEndStatement,
    DoParseObjectStartExpression, DoParseObjectEndExpression,
    DoParseArrayStartExpression, DoParseArrayEndExpression };

enum TokenType : uint8_t {
    TokLBracket, TokRBracket, TokLBrace, TokRBrace,
    TokString, TokIdentifier, TokNumber, TokNumberInt32, TokColon,
    TokLParen, TokRParen, TokComma, TokTrue, TokFalse,
    TokNull, TokEnd, TokDot, TokAssign, TokSemi, TokError, TokErrorSpace };

enum class JSONIdentifierHint : uint8_t { MaybeIdentifier, Unknown };
enum class JSONStringScan : bool { PassesOverNonASCII, StopsAtNonASCII };

struct JSONPPathEntry {
    Identifier m_pathEntryName;
    int m_pathIndex;
    JSONPPathEntryType m_type;
};

struct JSONPData {
    Vector<JSONPPathEntry> m_path;
    Strong<Unknown> m_value;
};

class JSONRanges {
public:
    struct Entry {
        enum class Kind : uint8_t { Primitive, Array, Object };

        unsigned value { 0 }; // Where record() put it.
        WTF::Range<unsigned> range;
        unsigned firstMember { 0 };
        unsigned numberOfMembers { 0 };
        Kind kind { Kind::Primitive };
        bool mayRepeatKeys { false };
        RefPtr<UniquedStringImpl> key;
    };

    struct OpenEntry {
        unsigned value;
        unsigned begin;
        unsigned firstPendingMember;
    };

    JSONRanges() = default;

    const Entry& root() const LIFETIME_BOUND { return m_root; }

    unsigned record(JSValue value)
    {
        m_values.appendWithCrashOnOverflow(value);
        return m_values.size() - 1;
    }

    JSValue valueOf(const Entry& entry) const { return m_values.at(entry.value); }
    std::span<const Entry> membersOf(const Entry& entry) const LIFETIME_BOUND { return m_members.span().subspan(entry.firstMember, entry.numberOfMembers); }
    const Entry* findMember(const Entry& object, unsigned expectedIndex, UniquedStringImpl* key) const LIFETIME_BOUND;

    OpenEntry open(JSValue arrayOrObject, unsigned begin) { return { record(arrayOrObject), begin, static_cast<unsigned>(m_pendingMembers.size()) }; }
    [[nodiscard]] bool tryAppendMember(Entry&& member) { return m_pendingMembers.tryAppend(WTF::move(member)); }
    [[nodiscard]] bool tryClose(const OpenEntry&, unsigned end, Entry& closed);

    void setRoot(Entry&& root)
    {
        m_root = WTF::move(root);
    }

private:
    using IndexOfKeys = HashMap<RefPtr<UniquedStringImpl>, unsigned, IdentifierRepHash>;

    const Entry* findMemberSlow(const Entry& object, UniquedStringImpl* key) const;

    Entry m_root { };
    Vector<Entry> m_members;
    Vector<Entry> m_pendingMembers;
    MarkedArgumentBuffer m_values;
    mutable HashMap<const Entry*, std::unique_ptr<IndexOfKeys>> m_indexesOfKeys;
};

inline const JSONRanges::Entry* JSONRanges::findMember(const Entry& object, unsigned expectedIndex, UniquedStringImpl* key) const
{
    std::span members = membersOf(object);
    if (!object.mayRepeatKeys && expectedIndex < members.size() && members[expectedIndex].key == key) [[likely]]
        return &members[expectedIndex];
    return findMemberSlow(object, key);
}


template<typename CharacterType> struct LiteralParserToken {
    WTF_MAKE_NONCOPYABLE(LiteralParserToken);

    LiteralParserToken() = default;

    TokenType type;
    unsigned stringIs8Bit : 1; // Only used for TokString.
    unsigned stringOrIdentifierLength : 31;
    union {
        double numberToken; // Only used for TokNumber.
        int32_t int32Token; // Only used for TokNumberInt32.
        const CharacterType* identifierStart;
        const Latin1Character* stringStart8;
        const char16_t* stringStart16;
    };

    std::span<const CharacterType> identifier() const { return { identifierStart, stringOrIdentifierLength }; }
    std::span<const Latin1Character> string8() const { return { stringStart8, stringOrIdentifierLength }; }
    std::span<const char16_t> string16() const { return { stringStart16, stringOrIdentifierLength }; }
};

template <typename CharType>
NODELETE ALWAYS_INLINE void setParserTokenString(LiteralParserToken<CharType>&, const CharType* string);

// CharType is Latin1Character or char16_t for the characters of a string, and char8_t for UTF-8 bytes. Each string in UTF-8
// bytes is decoded by itself, with U+FFFD in place of an invalid sequence: the bytes are never converted as a whole. That form
// knows strict JSON alone and makes no error messages.
template <typename CharType, JSONReviverMode reviverMode>
class LiteralParser {
public:
    LiteralParser(JSGlobalObject*, std::span<const CharType> characters, ParserMode, CodeBlock* nullOrCodeBlock = nullptr);
    
    String getErrorMessage()
    { 
        if (!m_lexer.getErrorMessage().isEmpty())
            return makeString("JSON Parse error: "_s, m_lexer.getErrorMessage());
        if (!m_parseErrorMessage.isEmpty())
            return makeString("JSON Parse error: "_s, m_parseErrorMessage);
        return "JSON Parse error: Unable to parse JSON string"_s;
    }
    
    JSValue tryLiteralParse()
        requires (reviverMode == JSONReviverMode::Disabled)
    {
        ASSERT(m_mode == StrictJSON);
        m_lexer.next();
        VM& vm = getVM(m_globalObject);
        JSValue result = parseRecursivelyEntry(vm);
        if (m_lexer.currentToken()->type != TokEnd)
            return didFailToParse();
        return result;
    }

    JSValue tryLiteralParse(JSONRanges* sourceRanges)
        requires (reviverMode == JSONReviverMode::Enabled)
    {
        ASSERT(m_mode == StrictJSON);
        m_lexer.next();
        JSValue result = parse(getVM(m_globalObject), StartParseExpression, sourceRanges);
        if (m_lexer.currentToken()->type != TokEnd)
            return didFailToParse();
        return result;
    }

    JSValue tryEval()
        requires (reviverMode == JSONReviverMode::Disabled)
    {
        ASSERT(m_mode == SloppyJSON);
        m_lexer.next();
        VM& vm = getVM(m_globalObject);
        JSValue result = evalRecursivelyEntry(vm);
        if (m_lexer.currentToken()->type == TokSemi)
            m_lexer.next();
        if (m_lexer.currentToken()->type != TokEnd)
            return JSValue();
        return result;
    }

    JSValue tryLiteralParsePrimitiveValue()
        requires (reviverMode == JSONReviverMode::Disabled)
    {
        ASSERT(m_mode == StrictJSON);
        m_lexer.next();
        JSValue result = parsePrimitiveValue(getVM(m_globalObject));
        if (!result)
            return didFailToParse();
        if (m_lexer.currentToken()->type != TokEnd) {
            m_parseErrorMessage = "Unexpected content at end of JSON literal"_s;
            return JSValue();
        }
        return result;
    }

    bool tryJSONPParse(Vector<JSONPData>&, bool needsFullSourceInfo)
        requires (reviverMode == JSONReviverMode::Disabled);

#if USE(BUN_JSC_ADDITIONS)
    StreamingJSONParseResult tryStreamingParse(MarkedArgumentBuffer& results)
        requires (reviverMode == JSONReviverMode::Disabled);
#endif

private:
    class Lexer {
    public:
        Lexer(std::span<const CharType> characters, ParserMode mode)
            : m_mode(mode)
            , m_ptr(characters.data())
            , m_end(std::to_address(characters.end()))
            , m_start(characters.data())
        {
        }
        
        TokenType next();
        TokenType nextMaybeIdentifier();
        TokenType nextAfterValue();
        TokenType nextValueStart();
        bool consumeColon();
        CharType peek() const { return m_ptr < m_end ? *m_ptr : CharType { }; }
        TokenType nextString();
        TokenType nextNumber();
        bool tryConsumeStringEqualTo(std::span<const Latin1Character>);
        static constexpr bool isUTF8 = std::is_same_v<CharType, char8_t>;
        using CachedCharType = std::conditional_t<isUTF8, Latin1Character, CharType>;
        std::span<const CachedCharType> remaining() const { return { std::bit_cast<const CachedCharType*>(m_ptr), static_cast<size_t>(m_end - m_ptr) }; }
        void advance(unsigned length)
        {
            ASSERT(length <= static_cast<size_t>(m_end - m_ptr));
            m_ptr += length;
        }
        // The source text of the current string token, from its opening quote.
        std::span<const CachedCharType> currentStringSource() const { return { std::bit_cast<const CachedCharType*>(m_currentStringStart), static_cast<size_t>(m_end - m_currentStringStart) }; }
        // Whether the current string token is JSON text whose characters, between its quotes, are the string's characters.
        bool currentStringIsSourceText() const;
        void cacheString(JSONCache&, JSString*);
        // At a quote. Of the texts in UTF-8 bytes only ASCII ones are cached.
        static bool mayHaveCachedString(const CharType* quote, const CharType* end) { return !isUTF8 || end - quote < 2 || isASCII(quote[1]); }
        bool mayHaveCachedString() const { return mayHaveCachedString(m_ptr, m_end); }
        String takeStringOfCurrentToken() requires isUTF8;
        bool failedToAllocate() const { return m_failedToAllocate; }

#if !ASSERT_ENABLED
        using LiteralParserTokenPtr = const LiteralParserToken<CharType>*;

        LiteralParserTokenPtr currentToken()
        {
            return &m_currentToken;
        }
#else
        class LiteralParserTokenPtr;
        friend class LiteralParserTokenPtr;
        class LiteralParserTokenPtr {
        public:
            LiteralParserTokenPtr(Lexer& lexer)
                : m_lexer(lexer)
                , m_tokenID(lexer.m_currentTokenID)
            {
            }

            ALWAYS_INLINE const LiteralParserToken<CharType>* operator->() const
            {
                ASSERT(m_tokenID == m_lexer.m_currentTokenID);
                return &m_lexer.m_currentToken;
            }

        private:
            Lexer& m_lexer;
            unsigned m_tokenID;
        };

        LiteralParserTokenPtr currentToken()
        {
            return LiteralParserTokenPtr(*this);
        }
#endif // ASSERT_ENABLED
        
        String getErrorMessage() { return m_lexErrorMessage; }

        const CharType* ptr() const { return m_ptr; }
        const CharType* start() const { return m_start; }
        const CharType* end() const { return m_end; }
        void setPtr(const CharType* ptr)
        {
            ASSERT(m_start <= ptr && ptr <= m_end);
            m_ptr = ptr;
        }
#if USE(BUN_JSC_ADDITIONS)
        bool isAtEnd() const { return m_ptr >= m_end; }
        const CharType* positionAfterLastToken() const { return m_positionAfterLastToken; }
        void advanceTo(const CharType* p) { m_ptr = p; }
#endif
        NODELETE inline const CharType* currentTokenStart() const;
        NODELETE inline const CharType* currentTokenEnd() const;
        
    private:
        template<JSONIdentifierHint>
        TokenType lex(LiteralParserToken<CharType>&);
        ALWAYS_INLINE TokenType lexIdentifier(LiteralParserToken<CharType>&);
        template<JSONIdentifierHint>
        ALWAYS_INLINE TokenType lexString(LiteralParserToken<CharType>&, CharType terminator);
        template<JSONStringScan = isUTF8 ? JSONStringScan::StopsAtNonASCII : JSONStringScan::PassesOverNonASCII>
        ALWAYS_INLINE const CharType* findUnsafeStringCharacter(const CharType* start, const CharType* end, CharType terminator) const;
        bool tryLexThreeByteCharacters(LiteralParserToken<CharType>&) requires isUTF8;
        ALWAYS_INLINE std::span<const char16_t> decodeInPlace(std::span<const char8_t>) requires isUTF8;
        ALWAYS_INLINE TokenType decodeString(LiteralParserToken<CharType>&, std::span<const char8_t>) requires isUTF8;
        TokenType lexStringSlow(LiteralParserToken<CharType>&, const CharType* runStart, CharType terminator);
        template<SafeStringCharacterSet>
        ALWAYS_INLINE TokenType lexStringWithEscapes(LiteralParserToken<CharType>&, const CharType* runStart, CharType terminator);
        template<SafeStringCharacterSet, typename OutputCharType>
        TokenType lexStringWithEscapesImpl(LiteralParserToken<CharType>&, Vector<OutputCharType>&, size_t length, const CharType*, CharType terminator);
        TokenType lexStringError(const CharType*);
        ALWAYS_INLINE TokenType lexNumber(LiteralParserToken<CharType>&);
        TokenType lexDouble(LiteralParserToken<CharType>&, const CharType* initial, const CharType* start, uint64_t integer);
        TokenType lexNumberError(LiteralParserToken<CharType>&);

        ALWAYS_INLINE ParserMode mode() const { return isUTF8 ? StrictJSON : m_mode; }

        String m_lexErrorMessage;
        LiteralParserToken<CharType> m_currentToken;
        ParserMode m_mode;
        const CharType* m_ptr;
        const CharType* m_end;
        // What a string with escapes is unescaped into. Of UTF-8 bytes the first holds decoded Latin-1 characters, not bytes.
        Vector<CachedCharType> m_unescapedCharacters;
        Vector<char16_t> m_widenedUnescapedCharacters;
        static constexpr size_t maxLengthDecodedInPlace = 256;
        struct Nothing { };
        NO_UNIQUE_ADDRESS std::conditional_t<isUTF8, std::array<char16_t, maxLengthDecodedInPlace>, Nothing> m_decodedCharacters;
        NO_UNIQUE_ADDRESS std::conditional_t<isUTF8, String, Nothing> m_decodedString;
        bool m_failedToAllocate { false };
        const CharType* m_start;
#if USE(BUN_JSC_ADDITIONS)
        const CharType* m_positionAfterLastToken { nullptr };
#endif
        const CharType* m_currentTokenStart { nullptr };
        const CharType* m_currentTokenEnd { nullptr };
        const CharType* m_currentStringStart { nullptr };
#if ASSERT_ENABLED
        unsigned m_currentTokenID { 0 };
#endif
    };
    
    class StackGuard;
    JSValue parseRecursivelyEntry(VM&) requires (reviverMode == JSONReviverMode::Disabled);
    JSValue evalRecursivelyEntry(VM&) requires (reviverMode == JSONReviverMode::Disabled);
    template<ParserMode> JSValue parseRecursively(VM&, uint8_t* stackLimit) requires (reviverMode == JSONReviverMode::Disabled);
    JSValue parse(VM&, ParserState, JSONRanges*);
    // There is none for UTF-8 bytes: the caller makes a string of them.
    JSValue parseIteratively(VM&);

    JSValue parsePrimitiveValue(VM&);

    JSArray* materializeArray(VM&, unsigned stackBase);

    static ALWAYS_INLINE bool equalIdentifier(UniquedStringImpl*, typename Lexer::LiteralParserTokenPtr);
    static ALWAYS_INLINE AtomStringImpl* existingIdentifier(VM&, JSONCache&, typename Lexer::LiteralParserTokenPtr);
    ALWAYS_INLINE Identifier makeIdentifier(VM&, typename Lexer::LiteralParserTokenPtr);
    ALWAYS_INLINE JSString* tryMakeJSString(VM&, JSONCache&);

    JSValue didFailToParse();
    void setErrorMessageForToken(TokenType);

    JSGlobalObject* const m_globalObject;
    CodeBlock* const m_nullOrCodeBlock;
    JSONCache& m_jsonCache;
    Lexer m_lexer;
    const ParserMode m_mode;
    bool m_needsIterativeParser { false };
    String m_parseErrorMessage;
    HashSet<JSObject*> m_visitedUnderscoreProto;
    MarkedArgumentBuffer m_objectStack;
    MarkedArgumentBuffer m_elementStack;
    Vector<ParserState, 16, UnsafeVectorOverflow> m_stateStack;
    Vector<Identifier, 16, UnsafeVectorOverflow> m_identifierStack;
    Vector<JSONRanges::OpenEntry, 8> m_rangesStack;
};

JSValue tryEvalAsJSON(JSGlobalObject*, StringView, CodeBlock*);

} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
