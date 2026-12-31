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

#include <stdio.h>
#include <string>
#include <vector>

namespace Mya {

// The command history: kept in memory for the session, and in a file under the
// user's home directory across sessions; also handed to readline, if mya has
// it, for the arrow keys and Ctrl-R.
class History {
public:
    static constexpr const char* directoryName = ".mya";
    static constexpr const char* fileName = "history";
    static constexpr unsigned defaultMaxEntries = 50;
    static constexpr unsigned minSize = 5;

    ~History() { close(); }

    // Opens the history file, creating it if absent, and loads the commands it
    // holds. If it cannot be opened, the history is kept in memory only.
    void open();
    // Closes the history file, if open. Idempotent.
    void close();

    // Adds a command typed or replayed, unless it is a replay ("!...") or
    // repeats the previous one.
    void record(const char* line);
    static bool isReplayCommand(const char* line);

    const std::vector<std::string>& entries() const { return m_entries; }

    // The `history` command's operations.
    void print() const;
    void clear(unsigned count); // Drops the `count` oldest entries.
    void printSize() const;
    void setMaxSize(unsigned capacity);

private:
    // The history file records the target max history entries in its first line, followed by
    // historical commands. To avoid re-writing the file on every new command, we allow the file
    // to exceed the max entries by maxOverflowEntries, before we do a re-write to purge
    // the extra entries. We will keep appending to the same file until the re-write is needed.
    static constexpr const char* maxEntriesHeaderPrefix = "max entries ";
    static constexpr unsigned maxOverflowEntries = 100;

    static bool isRunningAsRoot();
    static std::string historyDirectory();
    static unsigned parseMaxEntriesHeader(const char* line);
    void boundReadlineHistory();
    void load();
    void fallBackToMemoryOnly(const char* what, int error);
    bool rewriteFile();

    std::vector<std::string> m_entries;
    unsigned m_maxEntries { defaultMaxEntries };
    unsigned m_entriesInFile { 0 }; // Actual number of commands in the file (may exceed target capacity).
    FILE* m_file { nullptr };
    int m_directoryDescriptor { -1 };
};

} // namespace Mya

#endif // ENABLE(LIB_JSC_TOOLS)
