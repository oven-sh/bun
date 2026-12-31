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
#include "MyaCommandModules.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandRegistry.h"
#include "MyaHistoryCommands.h"
#include "MyaPrintCommands.h"
#include "MyaProcessCommands.h"
#include "MyaShellCommands.h"
#include "MyaSnapshotCommands.h"
#include "MyaThreadCommands.h"
#include <wtf/Assertions.h>
#include <wtf/HashMap.h>
#include <wtf/StdLibExtras.h>
#include <wtf/text/StringHash.h>
#include <wtf/text/WTFString.h>

namespace Mya {

void registerAllCommands(CommandRegistry& registry)
{
    // The following are sorted in the order that we wish their commands to be
    // presented in the top level help text. The order we want is generally in
    // the order of commands a user would use in a typical workflow (upon entering
    // mya) from top to bottom.

    registerProcessCommands(registry);
    registerSnapshotCommands(registry);
    registerThreadCommands(registry);
    registerPrintCommands(registry);
    registerHistoryCommands(registry);
    registerShellCommands(registry);
}

static void reportDuplicate(ASCIILiteral name, ASCIILiteral primary, ASCIILiteral firstOwner, ASCIILiteral parentCommand)
{
    bool isAlias = !equalSpans(name.span(), primary.span());
    if (parentCommand.isNull()) {
        // Command case.
        if (isAlias)
            SAFE_FPRINTF(stderr, "mya: Duplicate command name '%s' (alias of '%s'); first used by '%s'\n", name, primary, firstOwner);
        else
            SAFE_FPRINTF(stderr, "mya: Duplicate command '%s'; first used by '%s'\n", name, firstOwner);
        return;
    }

    // Sub-command case.
    if (isAlias)
        SAFE_FPRINTF(stderr, "mya: Duplicate sub-command name '%s' (alias of '%s') of command '%s'; first used by '%s'\n", name, primary, parentCommand, firstOwner);
    else
        SAFE_FPRINTF(stderr, "mya: Duplicate sub-command '%s' of command '%s'; first used by '%s'\n", name, parentCommand, firstOwner);
}

void verifyNoDuplicateCommands(const CommandRegistry& registry)
{
    bool foundDuplicate = false;

    HashMap<String, ASCIILiteral> seenCommandNames;
    for (auto& command : registry.commands()) {
        for (auto name : command.names) {
            auto result = seenCommandNames.add(String { name }, command.names[0]);
            if (result.isNewEntry)
                continue;
            reportDuplicate(name, command.names[0], result.iterator->value, ASCIILiteral());
            foundDuplicate = true;
        }

        HashMap<String, ASCIILiteral> seenSubcommandNames;
        for (auto& subcommand : command.subcommands) {
            for (auto name : subcommand.names) {
                auto result = seenSubcommandNames.add(String { name }, subcommand.names[0]);
                if (result.isNewEntry)
                    continue;
                reportDuplicate(name, subcommand.names[0], result.iterator->value, command.names[0]);
                foundDuplicate = true;
            }
        }
    }

    RELEASE_ASSERT(!foundDuplicate);
}

} // namespace Mya

#endif // ENABLE(LIB_JSC_TOOLS)
