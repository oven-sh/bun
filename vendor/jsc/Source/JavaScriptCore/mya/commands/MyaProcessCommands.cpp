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
#include "MyaProcessCommands.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandRegistry.h"
#include "MyaLexer.h"
#include "MyaSession.h"
#include <JavaScriptCore/CorpseSnapshot.h>
#include <stdio.h>
#include <sys/types.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

using JSC::Corpse::Snapshot;

namespace Mya {

// command: attach [--pid|-p] <pid>
static void doAttach(const CommandInvocation& invocation, Lexer& lex)
{
    // Optional "--pid"/"-p" before the number: "attach --pid 42" == "attach 42".
    if (!lex.consumeToken("--pid"))
        lex.consumeToken("-p");
    pid_t pid = -1;
    if (!lex.consumePID(pid) || !lex.atEnd()) {
        fputs("Usage: attach [--pid|-p] <pid>\n", stderr);
        return;
    }
    invocation.session.attach(pid);
}

// command: detach
static void doDetach(const CommandInvocation& invocation, Lexer&)
{
    invocation.session.detach();
}

// command: status
static void doStatus(const CommandInvocation& invocation, Lexer&)
{
    auto& session = invocation.session;
    if (auto* process = session.currentProcess())
        printf("Attached to pid %d\n", static_cast<int>(process->pid()));
    else
        fputs("Not attached to any process.\n", stdout);

    if (Snapshot* snapshot = session.snapshotById(session.currentSnapshotID()))
        printf("Using snapshot %u of pid %d\n", snapshot->id(), static_cast<int>(snapshot->process()->pid()));
    else
        fputs("No snapshot in use.\n", stdout);
}

void registerProcessCommands(CommandRegistry& registry)
{
    registry.add({
        .names = { "attach"_s },
        .overview = "attach [--pid|-p] <pid>   Set the target PID and attach"_s,
        .run = doAttach,
    });
    registry.add({
        .names = { "detach"_s },
        .overview = "detach                    Detach from the current PID"_s,
        .run = doDetach,
    });
    registry.add({
        .names = { "status"_s, "st"_s },
        .overview = "status (st)               Show whether mya is attached"_s,
        .run = doStatus,
    });
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
