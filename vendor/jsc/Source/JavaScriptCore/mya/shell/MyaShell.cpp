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
#include "MyaShell.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandModules.h"
#include "MyaHistory.h"
#include "MyaLexer.h"
#include "MyaReadline.h"
#include "MyaShellCommands.h"
#include <JavaScriptCore/CorpseClient.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <string>
#include <string_view>
#include <sys/types.h>
#include <wtf/Assertions.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/ASCIILiteral.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

Shell::Shell()
{
    registerAllCommands(m_registry);
}

int Shell::run(int argc, char** argv)
{
    JSC::Corpse::Client::setName("mya"_s);
    auto action = parseArguments(argc, argv);
    switch (action) {
    case ContinuationAction::Continue:
        m_session.history().open();
        runInteractive();
        return 0;
    case ContinuationAction::Exit:
        return 0;
    case ContinuationAction::Error:
        return 1;
    }
    RELEASE_ASSERT_NOT_REACHED();
    return 1;
}

auto Shell::parseArguments(int argc, char** argv) -> ContinuationAction
{
    // Help is answered before anything else is acted on, so that asking for it
    // never attaches to a process or takes a snapshot along the way.
    for (int i = 1; i < argc; ++i) {
        std::string_view arg = argv[i];
        if (arg != "--help" && arg != "-h")
            continue;
        if (i + 1 >= argc) {
            printUsage(stdout, m_registry);
            return ContinuationAction::Exit;
        }
        Lexer lex(argv[i + 1]);
        return handleHelp(lex, m_registry) ? ContinuationAction::Exit : ContinuationAction::Error;
    }

    bool exitAfterArguments = false;
    for (int i = 1; i < argc; ++i) {
        const char* argText = argv[i];
        std::string_view arg = argText;
        const char* pidText = nullptr;
        if (arg == "--validateCommands") {
            verifyNoDuplicateCommands(m_registry);
            continue;
        }
        if (arg == "--batch") {
            exitAfterArguments = true;
            continue;
        }
        if (arg == "--pid" || arg == "-p") {
            if (i + 1 >= argc) {
                fprintf(stderr, "mya: %s requires an argument\n", argText);
                return ContinuationAction::Error;
            }
            pidText = argv[++i];
        } else if (arg.starts_with("--pid="))
            pidText = argText + 6;
        else if (arg.starts_with("-p") && arg.size() > 2)
            pidText = argText + 2; // "-p12345"
        else {
            fprintf(stderr, "mya: Unknown option '%s'\n", argText);
            return ContinuationAction::Error;
        }

        pid_t pid = -1;
        Lexer lex(pidText);
        if (!lex.consumePID(pid) || !lex.atEnd()) {
            fprintf(stderr, "mya: Invalid PID '%s'\n", pidText);
            return ContinuationAction::Error;
        }

        m_session.attachAndSnapshot(pid);
    }
    return exitAfterArguments ? ContinuationAction::Exit : ContinuationAction::Continue;
}

// Resolves a history reference ("!!" or "!<n>") to a stored command and
// replays it. `lex` is positioned after the leading '!'; `line` is the whole
// input, used for error reporting.
void Shell::replayHistory(const char* line, Lexer lex)
{
    std::string command;
    if (lex.consumeChar('!') && lex.atEnd()) {
        if (m_session.history().entries().empty()) {
            fputs("mya: No commands in history\n", stderr);
            return;
        }
        command = m_session.history().entries().back();
    } else {
        unsigned index = 0;
        if (!lex.consumeUint32(index) || !lex.atEnd() || index > m_session.history().entries().size()) {
            fprintf(stderr, "mya: %s: event not found\n", line);
            return;
        }
        if (!index) {
            fprintf(stderr, "mya: %s: invalid history entry\n", line);
            return;
        }
        command = m_session.history().entries()[index - 1];
    }
    // Echo the resolved command, then run it as if it had been typed. The
    // replayed command records itself; the "!" reference is not recorded.
    printf("%s\n", command.c_str());
    handleLine(command.c_str());
}

void Shell::handleLine(const char* line)
{
    Lexer lex(line);
    if (lex.atEnd())
        return; // Blank line: not a command, not an error.

    // History replay ("!!" / "!<n>") is expanded before command dispatch.
    if (lex.consumeChar('!'))
        return replayHistory(line, lex);

    std::string_view word = lex.nextToken();
    std::string_view format;
    if (const Command* registered = m_registry.find(word, format)) {
        switch (registered->recording) {
        case HistoryRecording::Always:
            m_session.history().record(line);
            break;
        case HistoryRecording::Never:
            break;
        case HistoryRecording::UnlessBare:
            if (!lex.atEnd())
                m_session.history().record(line);
            break;
        }
        CommandInvocation invocation { m_session, m_registry, line, format };
        m_registry.dispatch(*registered, invocation, lex);
        return;
    }

    m_session.history().record(line);
    fprintf(stderr, "mya: Unknown command '%.*s'\n", static_cast<int>(word.length()), word.data());
}

void Shell::runInteractive()
{
#if HAVE(READLINE)
    for (;;) {
        char* line = readline(prompt);
        if (!line) {
            putchar('\n');
            break;
        }
        handleLine(line);
        free(line);
        if (m_session.isQuitting())
            break;
    }
#else
    char line[4096];
    fputs(prompt, stdout);
    fflush(stdout);
    while (fgets(line, sizeof(line), stdin)) {
        line[strcspn(line, "\n")] = '\0';
        handleLine(line);
        if (m_session.isQuitting())
            break;
        fputs(prompt, stdout);
        fflush(stdout);
    }
    putchar('\n');
#endif
    m_session.cleanup(); // About to quit.
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
