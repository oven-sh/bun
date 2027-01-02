// Node.js reads the names that a CommonJS module exports from its text, so one that is assigned late or never can be imported.
// https://github.com/nodejs/node/blob/v26.12.1/lib/internal/modules/esm/translators.js (cjsPreparseModuleExports)
// This knows `exports.name =` and `module.exports = require("./file")`. Other forms count once they have run.
#include "root.h"
#include "BunPermission.h"
#include "BunString.h"
#include "ImportMetaObject.h"
#include "NodeRequireModule.h"
#include "PathInlines.h"
#include "ZigGlobalObject.h"
#include <string_view>
#include <wtf/FileSystem.h>
#include <wtf/Scope.h>

extern "C" void* highway_memmem(const uint8_t* haystack, size_t haystack_len, const uint8_t* needle, size_t needle_len);

namespace Bun {
using namespace JSC;

namespace {

struct ExportScanner {
    std::string_view text;
    size_t at = 0;
    bool afterOperand = false;
    Vector<char> brackets {};
    std::string_view lastWord {};
    char last = 0;
    // For each open `(`, whether a statement follows its `)`.
    Vector<bool> parentheses {};

    static bool isWord(char c) { return isASCIIAlphanumeric(c) || c == '_' || c == '$' || c == '#' || !isASCII(c); }
    char peek() const { return at < text.size() ? text[at] : 0; }
    String since(size_t start) const { return String::fromUTF8(std::span { text.data() + start, at - start }); }

    bool eat(std::string_view token)
    {
        while (isASCIIWhitespace(peek()))
            at++;
        if (!text.substr(at).starts_with(token))
            return false;
        at += token.size();
        return true;
    }

    String word()
    {
        size_t start = at;
        while (isWord(peek()))
            at++;
        return since(start);
    }

    // Null if it has an escape.
    String quoted()
    {
        if (!eat("'") && !eat("\""))
            return {};
        size_t start = at;
        while (peek() != text[start - 1]) {
            if (!peek() || peek() == '\\' || peek() == '\n')
                return {};
            at++;
        }
        String value = since(start);
        at++;
        return value;
    }

    void skipLiteral(char end)
    {
        last = end;
        afterOperand = true;
        for (bool inClass = false; at < text.size();) {
            char c = text[at++];
            if (c == '\\')
                at += peek() == '\r' ? 2 : 1;
            else if ((c == end && !inClass) || (c == '\n' && end != '`'))
                return;
            else if (end == '/' && (c == '[' || c == ']'))
                inClass = c == '[';
            else if (end == '`' && c == '$' && peek() == '{') {
                at++;
                brackets.append('`');
                afterOperand = false;
                return;
            }
        }
    }

    bool follows(std::initializer_list<std::string_view> words) const { return isWord(last) && std::ranges::find(words, lastWord) != words.end(); }

    // False in a comment or a literal. Offsets have to ascend.
    bool isCode(size_t offset)
    {
        while (at < offset) {
            size_t start = at;
            char c = text[at++];
            if (isASCIIWhitespace(c))
                continue;
            if (isWord(c)) {
                while (isWord(peek()))
                    at++;
                lastWord = last == '.' ? std::string_view() : text.substr(start, at - start);
                last = c;
                afterOperand = true;
            } else if (c == '/' && peek() == '/')
                at = text.find('\n', at);
            else if (c == '/' && peek() == '*')
                at = std::min(text.find("*/", at + 1), text.size()) + 2;
            else if (c == '"' || c == '\'' || c == '`' || (c == '/' && (!afterOperand || follows({ "await", "case", "delete", "do", "else", "in", "instanceof", "new", "of", "return", "throw", "typeof", "void", "yield" }))))
                skipLiteral(c);
            else if (c == '}' && !brackets.isEmpty() && brackets.takeLast() == '`')
                skipLiteral('`');
            else if ((c == '+' || c == '-') && peek() == c)
                at++;
            else if (c == '!' && start && !isASCIIWhitespace(text[start - 1]))
                continue; // TypeScript's `a! / b`
            else {
                if (c == '(')
                    parentheses.append(follows({ "for", "if", "while", "with" }));
                if (c == '{')
                    brackets.append(c);
                afterOperand = c == ']' || (c == ')' && (parentheses.isEmpty() || !parentheses.takeLast()));
                last = c;
            }
        }
        return at == offset;
    }
};

// Returns the specifier that the module exports again. Only a match that would add something pays for tokenizing.
String scanExports(VM& vm, std::span<const uint8_t> bytes, IdentifierSet& seen, Vector<Identifier, 4>& names)
{
    std::string_view text { reinterpret_cast<const char*>(bytes.data()), bytes.size() };
    ExportScanner match { text }, tokens { text };
    String reexport;
    auto needle = "exports"_s.span8();
    while (match.at < bytes.size()) {
        auto* hit = static_cast<uint8_t*>(highway_memmem(bytes.data() + match.at, bytes.size() - match.at, byteCast<uint8_t>(needle.data()), needle.size()));
        if (!hit)
            break;
        size_t start = hit - bytes.data();
        match.at = start + needle.size();
        bool ofModule = text.substr(0, start).ends_with("module.");
        if (ofModule)
            start -= "module."_s.length();
        if (start && (ExportScanner::isWord(text[start - 1]) || text[start - 1] == '.'))
            continue;

        String name;
        if (match.eat("."))
            name = match.word();
        else if (match.eat("[")) {
            name = match.quoted();
            if (name.isNull() || !match.eat("]"))
                continue;
        }
        if (!match.eat("=") || match.peek() == '=')
            continue;
        if (!name.isEmpty()) {
            auto identifier = Identifier::fromString(vm, name);
            if (identifier != JSC::Identifiers::__esModuleAtom() && !seen.contains(identifier.impl()) && tokens.isCode(start)) {
                seen.add(identifier.impl());
                names.append(identifier);
            }
        } else if (ofModule) {
            String specifier = match.eat("require") && match.eat("(") ? match.quoted() : String();
            if (!match.eat(")"))
                specifier = {};
            if (specifier != reexport && tokens.isCode(start))
                reexport = specifier;
        }
    }
    return reexport;
}

// Not JSX, whose text the scanner would take for code.
bool canScanExportsOnDisk(const String& path)
{
    return isAbsolutePath(path) && (path.endsWith(".js"_s) || path.endsWith(".cjs"_s) || path.endsWith(".ts"_s) || path.endsWith(".cts"_s));
}

}

bool loadsTextFromDisk(Zig::GlobalObject* globalObject)
{
    return !globalObject->moduleHooks() && globalObject->onLoadPlugins.isEmpty() && !globalObject->onLoadPlugins.hasVirtualModules();
}

void addStaticExportNames(Zig::GlobalObject* globalObject, String path, const SourceCode& loaded, JSValue exports, Vector<Identifier, 4>& names, MarkedArgumentBuffer& values)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    IdentifierSet seen;
    MarkedArgumentBuffer kept;
    auto uncheckedOnThrow = makeScopeExit([&] { kept.overflowCheckNotNeeded(); });
    size_t index = 0;
    names.removeAllMatching([&](const Identifier& name) {
        JSValue value = values.at(index++);
        // No `import` can spell a lone surrogate. Of two "module.exports", the first is the module's value.
        if (hasUnpairedSurrogate(StringView(name.string())) || !seen.add(name.impl()).isNewEntry)
            return true;
        kept.append(value);
        return false;
    });

    path = path.left(path.find('?'));
    // readEntireFile() does not ask the permission model.
    bool readsFile = !Bun__Permission__isEnabled() && loadsTextFromDisk(globalObject) && canScanExportsOnDisk(path);
    // The second choice: it is transpiled, so dead code is gone, and an earlier require() has released it.
    if (!readsFile && !loaded.isNull()) {
        if (auto text = UTF8View::tryCreate(loaded.view()))
            scanExports(vm, text->bytes(), seen, names);
    }
    for (HashSet<String> visited; readsFile && canScanExportsOnDisk(path) && visited.add(path).isNewEntry;) {
        auto bytes = FileSystem::readEntireFile(path.impl());
        String specifier = bytes ? scanExports(vm, bytes->span(), seen, names) : String();
        // Resolving a package could install it.
        if (!specifier.startsWith("./"_s) && !specifier.startsWith("../"_s))
            break;
        JSValue resolved = JSValue::decode(Bun__resolveSync(globalObject, JSValue::encode(jsString(vm, specifier.impl())), JSValue::encode(jsString(vm, path.impl())), false, false));
        if (scope.exception()) {
            if (!scope.tryClearException())
                return;
            break;
        }
        path = resolved.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
    }

    for (size_t i = kept.size(); i < names.size(); ++i) {
        JSValue value = jsUndefined();
        if (auto* object = exports.getObject()) {
            bool isOwn = object->hasOwnProperty(globalObject, names[i]);
            if (!scope.exception() && isOwn)
                value = object->get(globalObject, names[i]);
            // Node.js ignores a getter that throws.
            if (scope.exception()) {
                if (!scope.tryClearException())
                    return;
                value = jsUndefined();
            }
        }
        kept.append(value);
    }

    if (kept.hasOverflowed() || values.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return;
    }
    values.clear();
    for (size_t i = 0; i < names.size(); ++i)
        values.append(kept.at(i));
}

}
