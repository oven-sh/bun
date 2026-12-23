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
#include "MyaHistory.h"

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaLexer.h"
#include "MyaReadline.h"
#include <algorithm>
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <pwd.h>
#include <span>
#include <stdlib.h>
#include <string.h>
#include <string_view>
#include <sys/stat.h>
#include <sys/types.h>
#include <unistd.h>
#include <wtf/CheckedArithmetic.h>
#include <wtf/StdLibExtras.h>
#include <wtf/Vector.h>
#include <wtf/text/ASCIILiteral.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

void History::print() const
{
    if (!m_entries.size()) {
        printf("History is empty.\n");
        return;
    }
    for (size_t i = 0; i < m_entries.size(); ++i)
        printf("%5zu  %s\n", i + 1, m_entries[i].c_str());
}

void History::clear(unsigned count)
{
    if (!count) {
        fputs("Nothing to do for clearing 0 history entries.\n", stdout);
        return;
    }
    if (m_entries.empty()) {
        fputs("History is already empty.\n", stdout);
        return;
    }
    unsigned removeCount = count >= m_entries.size() ? safeCast<unsigned>(m_entries.size()) : count;
    m_entries.erase(m_entries.begin(), m_entries.begin() + removeCount);
#if HAVE(READLINE)
    // readline has no way to drop individual entries, so rebuild its history
    // from the cache to keep the arrow keys in sync.
    clear_history();
    for (const std::string& command : m_entries)
        add_history(command.c_str());
#endif
    if (m_file && !rewriteFile()) {
        fputs("mya: Failed to clear history file.\n", stderr);
        return;
    }
    if (m_entries.empty()) {
        if (removeCount == 1)
            printf("Cleared 1 history entry.\n");
        else
            printf("Cleared %u history entries.\n", removeCount);
    } else if (removeCount == 1)
        printf("Cleared the oldest history entry.\n");
    else
        printf("Cleared the %u oldest history entries.\n", removeCount);
}

void History::printSize() const
{
    printf("History holds %zu of %u entries.\n", m_entries.size(), m_maxEntries);
}

// Sets how many entries the history keeps, purging the oldest if the new
// capacity is smaller than what is currently stored.
void History::setMaxSize(unsigned capacity)
{
    if (capacity < minSize) {
        capacity = minSize;
        printf("Minimum history size is %u.\n", minSize);
    }
    if (m_maxEntries == capacity) {
        printf("Maximum history size is already %u.\n", m_maxEntries);
        return;
    }
    m_maxEntries = capacity;
    boundReadlineHistory();
    if (m_entries.size() > m_maxEntries) {
        m_entries.erase(m_entries.begin(), m_entries.end() - m_maxEntries);
#if HAVE(READLINE)
        clear_history();
        for (const std::string& command : m_entries)
            add_history(command.c_str());
#endif
    }
    if (!rewriteFile())
        fputs("mya: The new size applies to this session only.\n", stderr);
    printSize();
}

bool History::isRunningAsRoot() { return !geteuid(); }

// The directory that holds the history file, empty if the user has no home
// directory to put it in.
//
// We deliberately keep root (when run with sudo)'s history file distinct from
// the non-root user's. This is better for security (root is not dependent on
// non-root user data), and does not block the non-root user from accessing
// their history if the last mya run was via sudo and the history file was
// updated by root (and ownership changed).
std::string History::historyDirectory()
{
    const char* home = nullptr;
    if (isRunningAsRoot()) {
        if (const struct passwd* entry = getpwuid(0))
            home = entry->pw_dir;
    } else {
        home = getenv("HOME");
        if (!home || !*home) {
            if (const struct passwd* entry = getpwuid(getuid()))
                home = entry->pw_dir;
        }
    }
    if (!home || !*home)
        return { };

    std::string directory = home;
    if (directory.back() != '/')
        directory += '/';
    directory += directoryName;
    return directory;
}

void History::boundReadlineHistory()
{
#if HAVE(READLINE)
    // libedit only applies the bound when an entry is added, so lowering it does
    // not shorten the existing list: callers that shrink the cache must rebuild
    // readline's list as well for the change to take effect immediately.
    stifle_history(safeCast<int>(m_maxEntries));
#endif
}

// Opens the history file for read+write, creating it if absent, and loads any
// stored commands into the cache. If it cannot be opened, the cache stays in
// memory only for the session.
//
// The file lives under the user's home directory, not the working directory:
// mya carries a debugger entitlement and its own usage suggests running it as
// root, so it must not be steered into writing through a path controlled by
// whoever owns the directory it happens to be started in. Both path
// components are opened O_NOFOLLOW, so a symlink planted at either one is
// refused rather than followed, and the file is never opened with O_TRUNC.
void History::open()
{
    boundReadlineHistory();

    std::string directory = historyDirectory();
    if (directory.empty()) {
        fputs("mya: No home directory, so command history will not be saved.\n", stderr);
        return;
    }

    if (isRunningAsRoot()) {
        fprintf(stderr, "mya: Running as root: using history file %s/%s.\n",
            directory.c_str(), fileName);
    }

    if (mkdir(directory.c_str(), 0700) && errno != EEXIST) {
        fprintf(stderr, "mya: Could not create %s: %s\n", directory.c_str(), strerror(errno));
        return;
    }

    int directoryDescriptor = ::open(directory.c_str(), O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_CLOEXEC);
    if (directoryDescriptor < 0) {
        fprintf(stderr, "mya: Could not open %s: %s\n", directory.c_str(), strerror(errno));
        return;
    }

    int fileDescriptor = openat(directoryDescriptor, fileName, O_RDWR | O_CREAT | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (fileDescriptor < 0) {
        fprintf(stderr, "mya: Could not open %s/%s: %s\n", directory.c_str(), fileName, strerror(errno));
        ::close(directoryDescriptor);
        return;
    }

    // Anything other than a regular file is not something mya wrote: reading a
    // FIFO here would block the shell before it ever prompted. So, we decline to open
    // any non-regular files.
    struct stat status;
    if (fstat(fileDescriptor, &status) || !S_ISREG(status.st_mode)) {
        fprintf(stderr, "mya: %s/%s is not a regular file, so command history will not be saved.\n",
            directory.c_str(), fileName);
        ::close(fileDescriptor);
        ::close(directoryDescriptor);
        return;
    }

    m_file = fdopen(fileDescriptor, "r+");
    if (!m_file) {
        ::close(fileDescriptor);
        ::close(directoryDescriptor);
        return;
    }

    // Held for the session: rewriting the file creates and renames through this
    // descriptor, so the replacement lands in the directory that was checked
    // here rather than wherever the path may point by then.
    m_directoryDescriptor = directoryDescriptor;

    load();
}

void History::close()
{
    if (m_file) {
        fclose(m_file);
        m_file = nullptr;
    }
    if (m_directoryDescriptor >= 0) {
        ::close(m_directoryDescriptor);
        m_directoryDescriptor = -1;
    }
}

// Reads the cap out of a "max entries <n>" header line. Returns 0 if `line` does not
// contain the header, which means the file is corrupted.
unsigned History::parseMaxEntriesHeader(const char* line)
{
    size_t prefixLength = strlen(maxEntriesHeaderPrefix);
    if (!std::string_view(line).starts_with(maxEntriesHeaderPrefix))
        return 0;
    Lexer lex(line + prefixLength);
    unsigned entries = 0;
    if (!lex.consumeUint32<1>(entries) || !lex.atEnd())
        return 0;
    // We deliberately allow reading a capacity value below minSize so that we can
    // print a meaningful error message about it in the caller.
    return entries;
}

void History::load()
{
    if (!m_file)
        return;
    rewind(m_file);

    char buffer[4096];
    unsigned capacity = 0;
    if (fgets(buffer, sizeof(buffer), m_file)) {
        buffer[strcspn(buffer, "\n")] = '\0';
        capacity = parseMaxEntriesHeader(buffer);
        if (!capacity) {
            fprintf(stderr, "mya: Corrupted file: ~/%s/%s does not start with a valid header (\"%s<n>\"); starting a new one.\n",
                directoryName, fileName, maxEntriesHeaderPrefix);
        } else if (capacity < minSize) {
            fprintf(stderr, "mya: Corrupted file: ~/%s/%s header asks for fewer than the minimum %u entries;"
                " starting a new one.\n", directoryName, fileName, minSize);
            capacity = 0; // Treat as error.
        }
    }
    if (!capacity) {
        rewriteFile(); // Invalid header. Reset the history file.
        return;
    }
    m_maxEntries = capacity;
    boundReadlineHistory();

    Vector<std::string> entries;
    while (fgets(buffer, sizeof(buffer), m_file)) {
        buffer[strcspn(buffer, "\n")] = '\0';
        if (!buffer[0])
            continue;
        if (isReplayCommand(buffer))
            continue; // A ! replay command in history is invalid and not allowed. Skip.
        entries.append(buffer);
    }
    m_entriesInFile = safeCast<unsigned>(entries.size());

    // The cache never holds more than the capacity, however much the file holds.
    unsigned keep = std::min(m_entriesInFile, m_maxEntries);
    for (size_t i = entries.size() - keep; i < entries.size(); ++i) {
        m_entries.push_back(entries[i]);
#if HAVE(READLINE)
        add_history(entries[i].c_str());
#endif
    }

    // Seek to the end so later commands append, and to satisfy the C rule
    // that a positioning call separates a read from a following write.
    if (fseek(m_file, 0, SEEK_END))
        fallBackToMemoryOnly("Could not read the history file", errno);
}

// Report the failure condition and switch to in-memory cache only history.
// The history file itself is left exactly as it was, and whatever was already
// read from it stays in the cache.
void History::fallBackToMemoryOnly(const char* what, int error)
{
    fprintf(stderr, "mya: %s: %s\n", what, strerror(error));
    fputs("mya: Command history is kept in memory only from here, and the saved"
        " history is left as it is.\n", stderr);
    close();
}

// Replaces the history file as a transaction i.e. the file either has the new
// history or remains the old one if something went wrong. It is never left half
// modified. This is done by writing the new file completely before replacing the
// old history file with it.
//
// In the event something went wrong, the in-memory cache retains its state, and
// may become out of sync with the history file.
bool History::rewriteFile()
{
    if (!m_file || m_directoryDescriptor < 0)
        return false;

    // Qualified by pid so two mya instances cannot land on the same temporary.
    char temporaryName[64];
    SAFE_SPRINTF(std::span { temporaryName }, "%s.%d.tmp", ASCIILiteral::fromLiteralUnsafe(fileName),
        static_cast<int>(getpid()));

    int descriptor = openat(m_directoryDescriptor, temporaryName,
        O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    if (descriptor < 0 && errno == EEXIST) {
        // Left behind by a run that died between creating and renaming.
        unlinkat(m_directoryDescriptor, temporaryName, 0);
        descriptor = openat(m_directoryDescriptor, temporaryName,
            O_RDWR | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0600);
    }
    if (descriptor < 0) {
        fallBackToMemoryOnly("Could not create a temporary history file", errno);
        return false;
    }

    FILE* replacement = fdopen(descriptor, "w+");
    if (!replacement) {
        int error = errno;
        ::close(descriptor);
        unlinkat(m_directoryDescriptor, temporaryName, 0);
        fallBackToMemoryOnly("Could not rewrite the history file", error);
        return false;
    }

    fprintf(replacement, "%s%u\n", maxEntriesHeaderPrefix, m_maxEntries);
    for (const std::string& command : m_entries)
        fprintf(replacement, "%s\n", command.c_str());

    // Commit the contents before publishing them, so a crash cannot leave the
    // rename pointing at a file that was never written.
    int error = 0;
    if (fflush(replacement) || fsync(fileno(replacement)))
        error = errno;
    else if (ferror(replacement))
        error = EIO;
    if (!error && renameat(m_directoryDescriptor, temporaryName, m_directoryDescriptor, fileName))
        error = errno;
    if (error) {
        fclose(replacement);
        unlinkat(m_directoryDescriptor, temporaryName, 0);
        fallBackToMemoryOnly("Could not rewrite the history file", error);
        return false;
    }

    // The rename published the temporary file, so it is the history file now.
    fclose(m_file);
    m_file = replacement;
    m_entriesInFile = safeCast<unsigned>(m_entries.size());
    if (fseek(m_file, 0, SEEK_END)) {
        fallBackToMemoryOnly("Could not rewrite the history file", errno);
        return false;
    }
    return true;
}

bool History::isReplayCommand(const char* line)
{
    Lexer lex(line);
    return lex.peek() == '!';
}

void History::record(const char* line)
{
    // Do not allow replay commands in the history. They just pollute the history, and
    // add recursion complexities in the replay execution code, which we want to prevent.
    if (isReplayCommand(line))
        return;

    // Only filter an immediate repeat of the previous command.
    if (!m_entries.empty() && m_entries.back() == line)
        return;

    m_entries.push_back(line);
#if HAVE(READLINE)
    add_history(line);
#endif
    if (m_entries.size() > m_maxEntries)
        m_entries.erase(m_entries.begin());

    if (!m_file)
        return;

    fprintf(m_file, "%s\n", line);
    int error = 0;
    if (fflush(m_file))
        error = errno;
    else if (ferror(m_file))
        error = EIO;
    if (error) {
        fallBackToMemoryOnly("Could not append to the history file", error);
        return;
    }
    ++m_entriesInFile;
    // The sum cannot overflow: the capacity only ever comes from Lexer::consumeUint32,
    // which rejects anything above INT_MAX, leaving room for the overflow
    // allowance on top.
    if (m_entriesInFile >= m_maxEntries + maxOverflowEntries)
        rewriteFile();
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
