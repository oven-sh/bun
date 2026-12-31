#pragma once

// A Thread may not use a shared cache: SQLite holds its mutex around script, and whoever waits for that can neither park nor be paused.

#include "SqliteUserFunction.h"
#include <string>
#include <wtf/text/StringBuilder.h>

namespace Bun::SqliteSharedCache {

inline constexpr auto refusal = "SQLite's shared cache cannot be used on a Thread. Use a database file in WAL mode instead."_s;
inline constexpr auto nameOfCheck = "bun_checked_file"_s;

ALWAYS_INLINE bool isRefusedHere()
{
    JSC::VM* vm = JSC::threadsEnabled() ? JSC::VMGroup::currentVM() : nullptr;
    return vm && vm->isThreadVM();
}

// As sqlite3ParseUri() reads it.
inline bool isInURI(StringView uri)
{
    auto decode = [](StringView part) {
        StringBuilder decoded;
        for (unsigned i = 0; i < part.length(); ++i) {
            char16_t character = part[i];
            if (character == '%' && i + 2 < part.length() && isASCIIHexDigit(part[i + 1]) && isASCIIHexDigit(part[i + 2])) {
                character = toASCIIHexValue(part[i + 1], part[i + 2]);
                i += 2;
            }
            if (!character)
                break;
            decoded.append(character);
        }
        return decoded.toString();
    };
    // StringView::find() would inline its vector loops three times.
    auto find = [](StringView text, char character) -> size_t {
        for (unsigned i = 0; i < text.length(); ++i) {
            if (text[i] == character)
                return i;
        }
        return notFound;
    };
    uri = uri.left(find(uri, '#'));
    size_t query = find(uri, '?');
    if (query == notFound || !uri.startsWith("file:"_s))
        return false;
    bool isShared = false;
    for (auto parameter : uri.substring(query + 1).split('&')) {
        if (size_t equals = find(parameter, '='); equals != notFound && decode(parameter.left(equals)) == "cache"_s)
            isShared = decode(parameter.substring(equals + 1)) == "shared"_s;
    }
    return isShared;
}

// Without SQLITE_OPEN_URI some libraries still read URIs.
inline bool isAskedFor(const char* path, int flags)
{
    return ((flags & SQLITE_OPEN_SHAREDCACHE) && !(flags & SQLITE_OPEN_PRIVATECACHE)) || isInURI(StringView::fromLatin1(path));
}

inline bool refusesToOpen(const char* path, int flags)
{
    return isRefusedHere() && isAskedFor(path, flags);
}

// An extension can make a shared cache the default.
inline int withoutDefault(int flags)
{
    return isRefusedHere() ? flags | SQLITE_OPEN_PRIVATECACHE : flags;
}

// The first argument says that the file is known to be shared. If adding it fails, so does each statement that needs it.
inline void addCheck(sqlite3* db)
{
    if (!isRefusedHere())
        return;
    auto check = [](sqlite3_context* context, int, sqlite3_value** arguments) {
        // This comes first: a blob that has not been read as text gets another encoding when it is copied.
        auto* text = reinterpret_cast<const char*>(sqlite3_value_text(arguments[1]));
        if (sqlite3_value_int64(arguments[0]) || (text && isInURI(StringView::fromLatin1(text))))
            return sqlite3_result_error(context, refusal.characters(), -1);
        sqlite3_result_value(context, arguments[1]);
    };
    sqlite3_create_function_v2(db, nameOfCheck.characters(), 2, SQLITE_UTF8, nullptr, check, nullptr, nullptr, nullptr);
}

// Splits where sqlite3GetToken() does, and also inside of numbers, operators and blobs.
class Tokens {
public:
    explicit Tokens(const char* sql)
        : end(sql)
    {
        advance();
    }

    bool is(ASCIILiteral keyword) const { return equalIgnoringASCIICase(StringView { std::span { start, end } }, keyword); }
    bool endsStatement() const { return !*start || (*start == ';' && depth <= 0); }

    bool skip(ASCIILiteral keyword)
    {
        if (!is(keyword))
            return false;
        advance();
        return true;
    }

    void advance()
    {
        start = skipSpace(end);
        end = endOfToken(start);
        depth += (*start == '(') - (*start == ')');
    }

    // From the start of a statement. False unless that is ATTACH or VACUUM INTO.
    bool skipToFile()
    {
        while (*start == ';')
            advance();
        if (skip("attach"_s)) {
            skip("database"_s);
            return true;
        }
        if (!skip("vacuum"_s) || endsStatement())
            return false;
        if (!is("into"_s))
            advance();
        return skip("into"_s);
    }

    static bool isOfWord(char c) { return isASCIIAlphanumeric(c) || c == '_' || c == '$' || (c & 0x80); }
    static bool isQuote(char c) { return c == '\'' || c == '"' || c == '`' || c == '['; }

    const char* start;
    const char* end;
    ptrdiff_t depth { 0 };

private:
    static const char* behind(const char* text, const char* closer)
    {
        for (size_t length = strlen(closer); *text; ++text) {
            if (*text == *closer && !strncmp(text, closer, length))
                return text + length;
        }
        return text;
    }

    static const char* skipSpace(const char* at)
    {
        for (;;) {
            if (isUnicodeCompatibleASCIIWhitespace(*at))
                ++at;
            else if (!strncmp(at, "\xEF\xBB\xBF", 3))
                at += 3;
            else if (at[0] == '-' && at[1] == '-')
                at = behind(at, "\n");
            else if (at[0] == '/' && at[1] == '*')
                at = behind(at + 2, "*/");
            else
                return at;
        }
    }

    static const char* endOfToken(const char* at)
    {
        const char first = *at;
        if (!first)
            return at;
        if (first == '[')
            return behind(at, "]");
        if (isQuote(first)) {
            for (const char quote[] = { first, 0 }; *at == first;)
                at = behind(at + 1, quote);
            return at;
        }
        ++at;
        if (first == '?')
            return at + strspn(at, "0123456789");
        bool isVariable = strchr("$@:#", first);
        if (!isVariable && !isOfWord(first))
            return at;
        while (isOfWord(*at) || (isVariable && at[0] == ':' && at[1] == ':'))
            at += *at == ':' ? 2 : 1;
        if (isVariable && *at == '(') {
            at += strcspn(at, ") \t\n\v\f\r");
            at += *at == ')';
        }
        return at;
    }
};

// The file of ATTACH and VACUUM INTO is an expression, whose value no interface of SQLite shows in time. This passes it through the check.
class CheckedSQL {
public:
    enum Extent : bool { FirstStatement,
        Script };

    ALWAYS_INLINE CheckedSQL(const char* sql, Extent extent)
        : m_original(sql)
        , m_rest(sql)
    {
        if (isRefusedHere()) [[unlikely]]
            addChecks(extent);
    }

    // For the main thread, where nothing is checked.
    static bool wouldNeedCheck(const char* statement)
    {
        CheckedSQL checked { statement, FirstStatement };
        checked.addChecks(FirstStatement);
        return checked.text() != statement;
    }

    const char* text() const { return m_text.empty() ? m_original : m_text.c_str(); }
    // Where the first statement ends in the original, from its length in text().
    size_t originalLength(size_t length) const { return m_text.empty() ? length : m_rest - m_original; }

    // For showing the text of a statement.
    static String withoutCheck(const char* sql)
    {
        String text = sqliteText(sql);
        if (!isRefusedHere() || !sql || !Tokens { sql }.skipToFile())
            return text;
        for (auto [before, after] : { aroundName, aroundExpression }) {
            size_t first = text.find(before), last = text.reverseFind(after);
            if (first != notFound && last != notFound && first < last)
                return makeStringByRemoving(makeStringByRemoving(text, last, after.length()), first, before.length());
        }
        return text;
    }

private:
    using Wrapper = std::pair<ASCIILiteral, ASCIILiteral>;
    // As a first argument it could start with DISTINCT.
    static constexpr Wrapper aroundExpression { " bun_checked_file(0, "_s, ")/*bun_checked_file*/"_s };
    // A quoted name only stands for a string when it is all of the expression.
    static constexpr Wrapper aroundName { " bun_checked_file(1, (SELECT 0 AS "_s, "))/*bun_checked_file*/"_s };

    NEVER_INLINE void addChecks(Extent extent)
    {
        Tokens tokens { m_original };
        do {
            if (tokens.skipToFile())
                addCheckOfFile(tokens);
            if (extent == FirstStatement && m_text.empty())
                return;
            while (!tokens.endsStatement())
                tokens.advance();
        } while (extent == Script && *tokens.start);
        if (!m_text.empty())
            m_text.append(std::exchange(m_rest, tokens.end), tokens.end);
    }

    void addCheckOfFile(Tokens& tokens)
    {
        std::span<const char> all, operand;
        size_t count = 0;
        for (const char* start = tokens.start; !tokens.endsStatement() && tokens.depth >= 0 && (tokens.depth || !tokens.is("as"_s)); tokens.advance()) {
            all = { start, tokens.end };
            if (*tokens.start != '(' && *tokens.start != ')') {
                operand = { tokens.start, tokens.end };
                ++count;
            }
        }
        if (!count)
            return;
        // An authorizer is only told the name of a file that is written out, so that stays as it is.
        if (count == 1 && Tokens::isQuote(operand[0]) && operand.size() > 1 && !isCalled(operand)) {
            if (isInURI(StringView { operand.subspan(1, operand.size() - 2) }))
                wrap(operand, operand[0] == '\'' ? aroundExpression : aroundName);
        } else if (count > 1 || !Tokens::isOfWord(operand[0]) || operand[0] == '$' || isCalled(operand))
            wrap(all, aroundExpression);
    }

    static bool isCalled(std::span<const char> name)
    {
        Tokens tokens { name.data() };
        if (tokens.is("current_date"_s) || tokens.is("current_time"_s) || tokens.is("current_timestamp"_s))
            return true;
        tokens.advance();
        return *tokens.start == '(';
    }

    void wrap(std::span<const char> part, Wrapper wrapper)
    {
        m_text.append(m_rest, part.data()).append(wrapper.first.characters()).append(part.data(), part.size()).append(wrapper.second.characters());
        m_rest = part.data() + part.size();
    }

    const char* m_original;
    // What m_text does not have.
    const char* m_rest;
    // Empty if there is nothing to check.
    std::string m_text;
};

} // namespace Bun::SqliteSharedCache
