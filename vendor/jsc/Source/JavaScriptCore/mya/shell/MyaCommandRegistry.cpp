/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "MyaCommandRegistry.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaLexer.h"
#include <wtf/Assertions.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/CString.h>

namespace Mya {

static bool hasMatchIn(const Vector<ASCIILiteral>& names, std::string_view word)
{
    for (auto& name : names) {
        if (equalSpans(name.span(), std::span { word }))
            return true;
    }
    return false;
}

void CommandRegistry::add(Command&& command)
{
    RELEASE_ASSERT(!command.names.isEmpty() && command.run);
    m_commands.append(WTF::move(command));
}

const Command* CommandRegistry::find(std::string_view name) const
{
    for (auto& command : m_commands) {
        if (hasMatchIn(command.names, name))
            return &command;
    }
    return nullptr;
}

const Command* CommandRegistry::find(std::string_view word, std::string_view& format) const
{
    format = { };
    if (auto* command = find(word))
        return command;
    size_t slash = word.find('/');
    if (slash == std::string_view::npos)
        return nullptr;
    auto* command = find(word.substr(0, slash));
    if (!command || !command->takesFormat)
        return nullptr;
    format = word.substr(slash + 1);
    return command;
}

void CommandRegistry::dispatch(const Command& command, const CommandInvocation& invocation, Lexer& lex) const
{
    if (command.subcommands.isEmpty() || lex.atEnd()) {
        command.run(invocation, lex);
        return;
    }
    Lexer probe = lex;
    std::string_view word = probe.nextToken();
    for (auto& subcommand : command.subcommands) {
        if (hasMatchIn(subcommand.names, word)) {
            lex = probe;
            subcommand.run(invocation, lex);
            return;
        }
    }
    if (command.runOther) {
        command.runOther(invocation, lex);
        return;
    }
    reportUnknownSubcommand(command.names[0], lex);
}

void CommandRegistry::reportUnknownSubcommand(ASCIILiteral commandName, Lexer& lex)
{
    auto token = UTF8CString::fromUTF8(std::span { lex.nextToken() });
    SAFE_FPRINTF(stderr, "mya: Unknown %s subcommand '%s'\n", commandName, token);
}

} // namespace Mya

#endif // ENABLE(LIB_JSC_TOOLS)
