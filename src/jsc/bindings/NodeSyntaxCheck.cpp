#include "root.h"

#include "headers-handwritten.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/Nodes.h>
#include <JavaScriptCore/Parser.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/SourceCode.h>
#include <JavaScriptCore/SourceProvider.h>
#include <wtf/text/MakeString.h>

namespace Bun {
using namespace JSC;

// Mirrors `ModuleKind` in src/runtime/cli/node_syntax_check.rs.
enum class CheckedModuleKind : uint8_t {
    CommonJS = 0,
    Module = 1,
    // What neither the name nor a package.json decides: it is the kind that parses.
    Either = 2,
};

// It ends on the first line of the text, so that an error has the line of the file.
static constexpr ASCIILiteral commonJSFunctionStart = "function anonymous(exports,require,module,__filename,__dirname){"_s;

static SourceCode sourceCodeOf(const String& text, const String& name, SourceProviderSourceType type)
{
    return SourceCode(StringSourceProvider::create(text, SourceOrigin(), name, SourceTaintedOrigin::Untainted, TextPosition(), type));
}

static int offsetOf(const ParserError& error)
{
    return error.token().m_startPosition.offset;
}

// The text is the body of one function. A program with the text between `(function(){` and `})` would accept
// `});(function(){`, which closes that function.
static bool parsesAsCommonJS(VM& vm, const String& text, const String& name, ParserError& error)
{
    // Where the text starts, `#!` starts a comment: in a function it does not.
    bool hasHashbang = text.startsWith("#!"_s);
    StringView body = hasHashbang ? StringView(text).substring(2) : StringView(text);
    String function = tryMakeString(commonJSFunctionStart, hasHashbang ? "//"_s : ""_s, body, "\n}"_s);
    if (function.isNull()) {
        error = ParserError(ParserError::OutOfMemory);
        return false;
    }
    return !!parseFunctionForFunctionConstructor(vm, sourceCodeOf(function, name, SourceProviderSourceType::Program), NoLexicallyScopedFeatures, error, std::nullopt);
}

static bool parsesAsModule(Zig::GlobalObject* globalObject, const SourceCode& source, ParserError& error)
{
    // Without an error of the parser, the text parses and what it imports or exports is wrong. Like Node.js, leave
    // that to a run.
    return checkModuleSyntax(globalObject, source, error) || !error.isValid();
}

// `node --check`: parses the text of the main module and runs none of it. Returns the SyntaxError, or undefined if the text
// parses. The line of the error is only right for a text that is complete: the caller reports an unclosed or a stray
// brace from Bun's parser.
extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue Bun__syntaxErrorOfMainModule(Zig::GlobalObject* globalObject, [[ZIG_NONNULL]] const BunString* textString, [[ZIG_NONNULL]] const BunString* nameString, uint8_t kindByte)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto kind = static_cast<CheckedModuleKind>(kindByte);
    String text = textString->toWTFString(BunString::ZeroCopy);
    // The caller returns early for an empty text, so this one could not be allocated.
    if (text.isNull()) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    String name = nameString->toWTFString(BunString::ZeroCopy);
    SourceCode moduleSource = sourceCodeOf(text, name, SourceProviderSourceType::Module);

    ParserError commonJSError;
    if (kind != CheckedModuleKind::Module && parsesAsCommonJS(vm, text, name, commonJSError))
        return JSValue::encode(jsUndefined());
    ParserError moduleError;
    if (kind != CheckedModuleKind::CommonJS) {
        bool parses = parsesAsModule(globalObject, moduleSource, moduleError);
        RETURN_IF_EXCEPTION(scope, {});
        if (parses)
            return JSValue::encode(jsUndefined());
    }

    // Of the two kinds, the text is of the one that parses further: the other stops at its first `import` or `return`.
    int commonJSOffset = offsetOf(commonJSError) - static_cast<int>(commonJSFunctionStart.length());
    bool isModule = kind == CheckedModuleKind::Module || (kind == CheckedModuleKind::Either && offsetOf(moduleError) > commonJSOffset);
    ParserError& error = isModule ? moduleError : commonJSError;
    JSObject* syntaxError = error.toErrorObject(globalObject, moduleSource);
    // Making the error can run the `Error.prepareStackTrace` of a preload, which can throw. The syntax error is still
    // the answer. A termination stays.
    if (syntaxError)
        (void)scope.tryClearException();
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(syntaxError);
}

}
