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
#include "MyaShellCommands.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandRegistry.h"
#include "MyaLexer.h"
#include "MyaReadline.h"
#include "MyaSession.h"
#include <stdio.h>
#include <stdlib.h>
#include <string>
#include <string_view>
#include <wtf/ASCIICType.h>
#include <wtf/Vector.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

void printUsage(FILE* out, const CommandRegistry& registry)
{
    fputs("Mya (MY-uh /ˈmaɪə/) - MemorY Analyzer\n", out);
    fputs("Usage:\n", out);
    fputs("  mya [--pid|-p <pid>]\n", out);
    fputs("  mya [--help|-h [<command>]]\n", out);
    fputs("Options (may be combined with the above, in any order):\n", out);
    fputs("  --validateCommands  Check that no command or subcommand name is used twice\n", out);
    fputs("  --batch             Exit after processing the arguments instead of entering the shell\n", out);
    fputs("Commands:\n", out);
    Vector<const Command*> withHelp;
    for (auto& command : registry.commands()) {
        fprintf(out, "  %s\n", command.overview.characters());
        if (command.printHelp)
            withHelp.append(&command);
    }
    fputs("\n", out);
    if (!withHelp.isEmpty()) {
        fputs("  Use ", out);
        for (size_t i = 0; i < withHelp.size(); ++i) {
            if (i)
                fputs(i == withHelp.size() - 1 ? " or " : ", ", out);
            fprintf(out, "`help %s`", withHelp[i]->names[0].characters());
        }
        fputs(withHelp.size() == 1 ? " for its subcommands.\n" : " for their subcommands.\n", out);
        fputs("\n", out);
    }
}

// Dispatches `help [<command>]`. `lex` is positioned after the "help" word.
bool handleHelp(Lexer lex, const CommandRegistry& registry)
{
    if (lex.atEnd()) {
        printUsage(stdout, registry);
        return true;
    }
    std::string_view topic = lex.nextToken();
    if (auto* command = registry.find(topic); command && command->printHelp) {
        command->printHelp(stdout);
        return true;
    }
    fprintf(stderr, "mya: No help for '%.*s'\n", static_cast<int>(topic.length()), topic.data());
    return false;
}

// command: help [<command>]
static void doHelp(const CommandInvocation& invocation, Lexer& lex)
{
    handleHelp(lex, invocation.registry);
}

// Prompts for confirmation before quitting. Enter (empty) defaults to yes.
static bool confirmQuit()
{
    for (;;) {
        std::string response;
#if HAVE(READLINE)
        char* input = readline("Really quit? [Y/n] ");
        if (!input) {
            putchar('\n');
            return true; // EOF: treat as yes.
        }
        response = input;
        free(input);
#else
        fputs("Really quit? [Y/n] ", stdout);
        fflush(stdout);
        char buffer[64];
        if (!fgets(buffer, sizeof(buffer), stdin)) {
            putchar('\n');
            return true; // EOF: treat as yes.
        }
        // Without a newline the answer was longer than the buffer, and the rest
        // would be read as the answer to the next prompt. Discard it.
        if (!std::string_view(buffer).contains('\n')) {
            int discarded = 0;
            while ((discarded = getchar()) != '\n' && discarded != EOF) { }
        }
        response = buffer;
#endif
        size_t start = 0;
        while (start < response.size() && isASCIIWhitespace(static_cast<unsigned char>(response[start])))
            ++start;
        size_t stop = response.size();
        while (stop > start && isASCIIWhitespace(static_cast<unsigned char>(response[stop - 1])))
            --stop;
        response = response.substr(start, stop - start);

        if (response.empty() || response[0] == 'y' || response[0] == 'Y')
            return true;
        if (response[0] == 'n' || response[0] == 'N')
            return false;
        fputs("Please answer 'y' or 'n'.\n", stdout);
    }
}

// command: quit | exit
static void doQuit(const CommandInvocation& invocation, Lexer&)
{
    invocation.session.setIsQuitting(confirmQuit());
}

void registerShellCommands(CommandRegistry& registry)
{
    registry.add({
        .names = { "help"_s },
        .overview = "help [<command>]          Show this help, or help for <command>"_s,
        .recording = HistoryRecording::Never,
        .run = doHelp,
    });
    registry.add({
        .names = { "quit"_s, "q"_s, "exit"_s },
        .overview = "quit (q, exit)            Exit mya"_s,
        .recording = HistoryRecording::Never,
        .run = doQuit,
    });
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
