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
#include "MyaHistoryCommands.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandRegistry.h"
#include "MyaHistory.h"
#include "MyaLexer.h"
#include "MyaSession.h"
#include <limits.h>
#include <stdio.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

// command: help history
static void doHistoryHelp(FILE* out)
{
    fputs("history - show and manage the command history\n", out);
    fputs("  history                   List the command history\n", out);
    fputs("  history clear [<n>]       Clear the history, or its <n> oldest entries\n", out);
    fputs("  history size [<n>]        Show or set the max entries kept\n", out);
    fputs("  !<n>                      Replay history entry <n>\n", out);
    fputs("  !!                        Replay the previous command\n", out);
    fputs("\n", out);
    fputs("  `history` may be abbreviated as `hi` or `hist`.\n", out);
    fprintf(out, "  Command history is kept (defaults up to %u entries) in ~/%s/%s.\n",
        History::defaultMaxEntries, History::directoryName, History::fileName);
#if HAVE(READLINE)
    fputs("  It is navigable with the Up/Down arrows and Ctrl-R reverse search.\n", out);
#endif
    fputs("\n", out);
}

// command: history
static void doHistory(const CommandInvocation& invocation, Lexer&)
{
    invocation.session.history().print();
}

// command: history clear
static void doHistoryClear(const CommandInvocation& invocation, Lexer& lex)
{
    unsigned count = UINT_MAX; // Default to  "all".
    if (!lex.atEnd()) {
        unsigned parsed = 0;
        if (!lex.consumeUint32(parsed) || !lex.atEnd()) {
            fputs("Usage: history clear [<n>]\n", stderr);
            return;
        }
        count = parsed;
    }
    invocation.session.history().clear(count);
}

// command: history size
static void doHistorySize(const CommandInvocation& invocation, Lexer& lex)
{
    auto& history = invocation.session.history();
    if (lex.atEnd()) {
        history.printSize();
        return;
    }
    unsigned capacity = 0;
    if (!lex.consumeUint32(capacity) || !lex.atEnd()) {
        fputs("Usage: history size [<n>]\n", stderr);
        return;
    }
    history.setMaxSize(capacity);
}

void registerHistoryCommands(CommandRegistry& registry)
{
    registry.add({
        .names = { "history"_s, "hi"_s, "hist"_s },
        .overview = "history (hi, hist) ...    Show and manage the command history"_s,
        // A bare `history` only lists the history. Recording it would make
        // the last entry of every listing be the command that asked for it.
        .recording = HistoryRecording::UnlessBare,
        .run = doHistory,
        .subcommands = {
            { { "clear"_s }, doHistoryClear },
            { { "size"_s }, doHistorySize },
        },
        .printHelp = doHistoryHelp,
    });
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
