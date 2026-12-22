#include "root.h"

#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/ParserError.h>
#include <JavaScriptCore/SourceCode.h>

extern "C" [[ZIG_EXPORT(nothrow)]] bool Bun__REPL__hasSyntaxError(
    JSC::JSGlobalObject* globalObject,
    [[ZIG_NONNULL]] const unsigned char* sourcePtr,
    size_t sourceLen)
{
    auto source = WTF::String::fromUTF8ReplacingInvalidSequences(std::span { sourcePtr, sourceLen });
    JSC::ParserError error;
    JSC::checkSyntax(JSC::getVM(globalObject), JSC::makeSource(source, JSC::SourceOrigin {}, JSC::SourceTaintedOrigin::Untainted), error);
    return error.type() == JSC::ParserError::SyntaxError;
}
