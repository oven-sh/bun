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
#include "MyaSnapshotCommands.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandRegistry.h"
#include "MyaLexer.h"
#include "MyaSession.h"
#include <JavaScriptCore/CorpseSnapshot.h>
#include <stdio.h>
#include <sys/types.h>
#include <wtf/ASCIICType.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

using JSC::Corpse::Snapshot;

namespace Mya {

// command: help snapshot
static void doSnapshotHelp(FILE* out)
{
    fputs("snapshot - capture and manage snapshots of a process\n", out);
    fputs("  snapshot                  Capture a snapshot of the current process\n", out);
    fputs("  snapshot --pid|-p <pid>   Attach to <pid> and capture a snapshot of it\n", out);
    fputs("  snapshot <n>              Switch to using snapshot <n>\n", out);
    fputs("  snapshot list (li)        List captured snapshots (* marks the one in use)\n", out);
    fputs("  snapshot info (inf) <n>   Show details of snapshot <n>\n", out);
    fputs("  snapshot delete (del) <n> Delete snapshot <n>\n", out);
    fputs("  snapshot diff <a> <b>     Diff snapshot <a> against snapshot <b>\n", out);
    fputs("\n", out);
    fputs("  `snapshot` may be abbreviated as `sn` or `snap`.\n", out);
    fputs("  Capturing a snapshot switches to using it.\n", out);
    fputs("\n", out);
}

static void listSnapshots(const Session& session)
{
    auto& snapshots = session.snapshots();
    if (snapshots.isEmpty()) {
        fputs("No snapshots.\n", stdout);
        return;
    }
    for (Snapshot* snapshot = snapshots.head(); snapshot; snapshot = snapshot->next()) {
        // Mark the snapshot currently in use.
        const char* marker = snapshot->id() == session.currentSnapshotID() ? "*" : " ";
        printf("%s #%u: pid %d\n", marker, snapshot->id(), static_cast<int>(snapshot->process()->pid()));
    }
}

static void dumpSnapshotInfo(const Session& session, unsigned id)
{
    Snapshot* snapshot = session.snapshotById(id);
    if (!snapshot) {
        fprintf(stderr, "mya: No snapshot #%u\n", id);
        return;
    }
    printf("Snapshot #%u: pid %d, corpse %s\n", id,
        static_cast<int>(snapshot->process()->pid()), snapshot->isValid() ? "valid" : "invalid");
}

static void deleteSnapshot(Session& session, unsigned id)
{
    if (!session.deleteSnapshot(id)) {
        fprintf(stderr, "mya: No snapshot #%u\n", id);
        return;
    }
    printf("Deleted Snapshot #%u.\n", id);
}

static void diffSnapshots(const Session& session, unsigned a, unsigned b)
{
    if (!session.snapshotById(a)) {
        fprintf(stderr, "mya: No snapshot #%u\n", a);
        return;
    }
    if (!session.snapshotById(b)) {
        fprintf(stderr, "mya: No snapshot #%u\n", b);
        return;
    }
    printf("Snapshot diff #%u vs #%u is not implemented yet.\n", a, b);
}

// command: snapshot
static void doSnapshotCapture(const CommandInvocation& invocation, Lexer&)
{
    invocation.session.captureSnapshot();
}

// command: snapshot <target snapshot #>
static void doSnapshotSwitch(const CommandInvocation& invocation, Lexer& lex)
{
    if (!isASCIIDigit(static_cast<unsigned char>(lex.peek()))) {
        CommandRegistry::reportUnknownSubcommand("snapshot"_s, lex);
        return;
    }
    unsigned number = 0;
    if (!lex.consumeUint32(number) || !lex.atEnd()) {
        fputs("Usage: snapshot <n>\n", stderr);
        return;
    }
    invocation.session.useSnapshot(number);
}

// command: snapshot [--pid|-p] <pid>
static void doSnapshotAttachAndCapture(const CommandInvocation& invocation, Lexer& lex)
{
    pid_t pid = -1;
    if (!lex.consumePID(pid) || !lex.atEnd()) {
        fputs("Usage: snapshot [--pid|-p] <pid>\n", stderr);
        return;
    }
    invocation.session.attachAndSnapshot(pid);
}

// command: snapshot list
static void doSnapshotList(const CommandInvocation& invocation, Lexer&)
{
    listSnapshots(invocation.session);
}

// command: snapshot info <snapshot #>
static void doSnapshotInfo(const CommandInvocation& invocation, Lexer& lex)
{
    unsigned number = 0;
    if (!lex.consumeUint32(number) || !lex.atEnd()) {
        fputs("Usage: snapshot info <n>\n", stderr);
        return;
    }
    dumpSnapshotInfo(invocation.session, number);
}

// command: snapshot delete <snapshot #>
static void doSnapshotDelete(const CommandInvocation& invocation, Lexer& lex)
{
    unsigned number = 0;
    if (!lex.consumeUint32(number) || !lex.atEnd()) {
        fputs("Usage: snapshot delete <n>\n", stderr);
        return;
    }
    deleteSnapshot(invocation.session, number);
}

// command: snapshot diff <snapshot #1> <snapshot #2>
static void doSnapshotDiff(const CommandInvocation& invocation, Lexer& lex)
{
    unsigned a = 0;
    unsigned b = 0;
    if (!lex.consumeUint32(a) || !lex.consumeUint32(b) || !lex.atEnd()) {
        fputs("Usage: snapshot diff <a> <b>\n", stderr);
        return;
    }
    diffSnapshots(invocation.session, a, b);
}

void registerSnapshotCommands(CommandRegistry& registry)
{
    registry.add({
        .names = { "snapshot"_s, "sn"_s, "snap"_s },
        .overview = "snapshot (sn, snap) ...   Capture and manage snapshots"_s,
        .run = doSnapshotCapture,
        .subcommands = {
            { { "--pid"_s, "-p"_s }, doSnapshotAttachAndCapture },
            { { "list"_s, "li"_s }, doSnapshotList },
            { { "info"_s, "inf"_s }, doSnapshotInfo },
            { { "delete"_s, "del"_s }, doSnapshotDelete },
            { { "diff"_s }, doSnapshotDiff },
        },
            .runOther = doSnapshotSwitch,
            .printHelp = doSnapshotHelp,
    });
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
