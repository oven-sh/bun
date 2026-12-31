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
#include "MyaPrintCommands.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaCommandRegistry.h"
#include "MyaLexer.h"
#include "MyaSession.h"
#include <JavaScriptCore/CorpseAddress.h>
#include <JavaScriptCore/CorpseSnapshot.h>
#include <span>
#include <stdio.h>
#include <string_view>
#include <wtf/StdLibExtras.h>
#include <wtf/text/CString.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

using JSC::Corpse::Address;
using JSC::Corpse::Snapshot;

// command: print ... | p ... | p/x ...
static void doPrint(const CommandInvocation& invocation, Lexer& lex)
{
    // Dispatches `p[/<format>] <expression>`. The only expression understood so
    // far is `&<symbol>`, which resolves the symbol in the snapshot in use.
    // `format` is the text after the '/', empty when none was given.

    std::string_view format = invocation.format;
    bool hex = false;
    if (!format.empty()) {
        if (format == "x")
            hex = true;
        else if (format != "d") {
            fprintf(stderr, "mya: Unknown print format '%.*s'; use x or d\n",
                static_cast<int>(format.length()), format.data());
            return;
        }
    }

    Snapshot* snapshot = invocation.session.snapshotInUseOrReport();
    if (!snapshot)
        return;

    // Taking a symbol's address is all we can do without type information.
    if (!lex.consumeChar('&')) {
        fputs("Usage: p[/x] &<symbol>\n", stderr);
        return;
    }
    std::string_view token = lex.nextToken();
    if (token.empty() || !lex.atEnd()) {
        fputs("Usage: p[/x] &<symbol>\n", stderr);
        return;
    }

    UTF8CString name = UTF8CString::fromUTF8(std::span { token });
    Address address = snapshot->symbol(name.legacyCStringPointer());
    if (!address) {
        SAFE_FPRINTF(stderr, "mya: No symbol '%s' in snapshot #%u\n", name, snapshot->id());
        return;
    }
    if (hex)
        SAFE_PRINTF("&%s = 0x%llx\n", name, static_cast<unsigned long long>(address.primitive()));
    else
        SAFE_PRINTF("&%s = %llu\n", name, static_cast<unsigned long long>(address.primitive()));
}

void registerPrintCommands(CommandRegistry& registry)
{
    registry.add({
        .names = { "p"_s, "print"_s },
        .overview = "p[/x] &<symbol>           Print a symbol's address, /x for hex"_s,
        .takesFormat = true,
        .run = doPrint,
    });
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
