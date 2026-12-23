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

#pragma once

#if ENABLE(LIB_JSC_TOOLS)

#include <stdint.h>
#include <stdio.h>
#include <string_view>
#include <wtf/Vector.h>
#include <wtf/text/ASCIILiteral.h>

namespace Mya {

class CommandRegistry;
class Lexer;
class Session;

// What a command runs with: the session, the registry (for `help`), the whole
// line as typed (for messages), and, for a command that takes one (`p/x`), the
// format after the '/' in the command word (empty if none).
struct CommandInvocation {
    Session& session;
    const CommandRegistry& registry;
    const char* line;
    std::string_view format;
};

// Runs a command or subcommand on the rest of the line, which `lex` is at.
using CommandFunction = void (*)(const CommandInvocation&, Lexer& lex);

// Whether running a command adds its line to the history.
enum class HistoryRecording : uint8_t {
    Always,
    Never,
    UnlessBare, // Only with something after the command word.
};

struct Subcommand {
    Vector<ASCIILiteral> names; // The name, then its abbreviations.
    CommandFunction run;
};

struct Command {
    Vector<ASCIILiteral> names; // The name, then its abbreviations.
    ASCIILiteral overview; // Its line in `help`, after the indentation.
    HistoryRecording recording { HistoryRecording::Always };
    bool takesFormat { false }; // The command word may end in "/<format>", as in "p/x".
    // Runs the command with nothing after it, or with whatever follows when it
    // has no subcommands.
    CommandFunction run { nullptr };
    Vector<Subcommand> subcommands;
    // Runs the command when what follows names none of its subcommands (e.g.
    // `snapshot 3`). Null to say there is no such subcommand.
    CommandFunction runOther { nullptr };
    // Prints `help <name>`. Null if the command has no help of its own.
    void (*printHelp)(FILE*) { nullptr };
};

// The commands mya knows. Each command module adds its own (see
// MyaCommandModules.h); the shell finds the command a line names, `help` lists
// them, and each gets the rest of the line.
class CommandRegistry {
public:
    void add(Command&&);

    const Vector<Command>& commands() const { return m_commands; }
    // The command named `word`, or, for a command that takes a format, named by
    // what comes before a '/' in it, with `format` set to what comes after.
    const Command* find(std::string_view word, std::string_view& format) const;
    // The command named `name`, by its name or an abbreviation.
    const Command* find(std::string_view name) const;

    // Runs `command`: the subcommand the next word names, or else its run or
    // runOther function.
    void dispatch(const Command&, const CommandInvocation&, Lexer&) const;
    // Says that the next word names no subcommand of the command `commandName`.
    static void reportUnknownSubcommand(ASCIILiteral commandName, Lexer&);

private:
    Vector<Command> m_commands;
};

} // namespace Mya

#endif // ENABLE(LIB_JSC_TOOLS)
