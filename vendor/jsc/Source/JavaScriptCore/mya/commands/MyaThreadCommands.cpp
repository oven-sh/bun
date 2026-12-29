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
#include "MyaThreadCommands.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandRegistry.h"
#include "MyaFormat.h"
#include "MyaLexer.h"
#include "MyaSession.h"
#include <JavaScriptCore/CorpseRegion.h>
#include <JavaScriptCore/CorpseSnapshot.h>
#include <JavaScriptCore/CorpseThread.h>
#include <algorithm>
#include <span>
#include <stdio.h>
#include <string.h>
#include <string>
#include <wtf/StdLibExtras.h>
#include <wtf/Vector.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

using JSC::Corpse::Snapshot;
using JSC::Corpse::Thread;

// command: help thread
static void doThreadHelp(FILE* out)
{
    fputs("thread - inspect the threads captured in a snapshot\n", out);
    fputs("  thread list (li)          List the threads in the snapshot in use\n", out);
    fputs("\n", out);
    fputs("  `thread` may be abbreviated as `th`, and lists by default.\n", out);
    fputs("  Threads are read from the snapshot in use; see `help snapshot`.\n", out);
    fputs("\n", out);
}

// Lists the threads captured in the snapshot currently in use.
static void listThreads(Session& session)
{
    Snapshot* snapshot = session.snapshotInUseOrReport();
    if (!snapshot)
        return;

    const Vector<Thread>& threads = snapshot->threads();
    if (threads.isEmpty()) {
        fputs("No threads.\n", stdout);
        return;
    }

    printf("Threads in snapshot #%u (pid %d):\n", snapshot->id(), static_cast<int>(snapshot->process()->pid()));

    // Build the rows as text first so each column can be sized to its widest entry.
    static constexpr size_t columnCount = 12;
    static const char* const headings[columnCount] = {
        "INDEX", "TID", "STATE", "USER(ms)", "SYS(ms)", "SP", "STACK", "SIZE",
        "PAGES", "RESIDENT", "DIRTY", "NAME"
    };
    static const bool rightAligned[columnCount] = {
        true, false, false, true, true, false, false, true, true, true, true, false
    };

    struct Row {
        std::string cells[columnCount];
    };
    Vector<Row> rows;
    rows.reserveCapacity(threads.size());

    char buffer[64];
    for (size_t i = 0; i < threads.size(); ++i) {
        const Thread& thread = threads[i];
        Row row;

        SAFE_SPRINTF(std::span { buffer }, "%zu", i + 1);
        row.cells[0] = buffer;
        SAFE_SPRINTF(std::span { buffer }, "0x%llx", static_cast<unsigned long long>(thread.id()));
        row.cells[1] = buffer;
        row.cells[2] = thread.runStateDescription();
        SAFE_SPRINTF(std::span { buffer }, "%.3f", thread.userTimeUsec() / 1000.0);
        row.cells[3] = buffer;
        SAFE_SPRINTF(std::span { buffer }, "%.3f", thread.systemTimeUsec() / 1000.0);
        row.cells[4] = buffer;
        if (thread.stackPointer()) {
            SAFE_SPRINTF(std::span { buffer }, "0x%llx",
                static_cast<unsigned long long>(thread.stackPointer().primitive()));
            row.cells[5] = buffer;
        } else
            row.cells[5] = "-";
        if (thread.hasStack()) {
            const auto& stack = thread.stackRegion();
            SAFE_SPRINTF(std::span { buffer }, "0x%llx-0x%llx",
                static_cast<unsigned long long>(stack.base().primitive()),
                static_cast<unsigned long long>(stack.end().primitive()));
            row.cells[6] = buffer;
            formatByteSize(stack.size(), std::span { buffer });
            row.cells[7] = buffer;
            SAFE_SPRINTF(std::span { buffer }, "%llu",
                static_cast<unsigned long long>(stack.pageCount()));
            row.cells[8] = buffer;
            SAFE_SPRINTF(std::span { buffer }, "%llu",
                static_cast<unsigned long long>(stack.residentPageCount()));
            row.cells[9] = buffer;
            SAFE_SPRINTF(std::span { buffer }, "%llu",
                static_cast<unsigned long long>(stack.dirtyPageCount()));
            row.cells[10] = buffer;
        } else {
            row.cells[6] = "-";
            row.cells[7] = "-";
            row.cells[8] = "-";
            row.cells[9] = "-";
            row.cells[10] = "-";
        }
        row.cells[11] = thread.name().empty() ? "-" : thread.name();

        rows.append(WTF::move(row));
    }

    size_t widths[columnCount];
    for (size_t column = 0; column < columnCount; ++column) {
        widths[column] = strlen(headings[column]);
        for (const Row& row : rows)
            widths[column] = std::max(widths[column], row.cells[column].length());
    }

    auto printRow = [&](auto&& cellAt) {
        fputs("  ", stdout);
        for (size_t column = 0; column < columnCount; ++column) {
            if (column)
                fputs("  ", stdout);
            const char* text = cellAt(column);
            // The last column needs no padding, which also avoids trailing
            // whitespace on every line.
            if (column == columnCount - 1)
                fputs(text, stdout);
            else if (rightAligned[column])
                printf("%*s", static_cast<int>(widths[column]), text);
            else
                printf("%-*s", static_cast<int>(widths[column]), text);
        }
        putchar('\n');
    };

    printRow([&](size_t column) {
        return headings[column];
    });
    for (const Row& row : rows)
        printRow([&](size_t column) { return row.cells[column].c_str(); });
}

// Listing is the default, so a bare `thread` lists too.
// command: thread list
static void doThreadList(const CommandInvocation& invocation, Lexer& lex)
{
    if (!lex.atEnd()) {
        fputs("Usage: thread list\n", stderr);
        return;
    }
    listThreads(invocation.session);
}

void registerThreadCommands(CommandRegistry& registry)
{
    registry.add({
        .names = { "thread"_s, "th"_s },
        .overview = "thread (th) ...           Inspect the threads in a snapshot"_s,
        .run = doThreadList,
        .subcommands = {
            { { "list"_s, "li"_s }, doThreadList },
        },
        .printHelp = doThreadHelp,
    });
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
