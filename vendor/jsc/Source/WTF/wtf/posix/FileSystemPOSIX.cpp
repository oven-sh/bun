/*
 * Copyright (C) 2007-2017 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include <wtf/FileSystem.h>

#include <errno.h>
#include <fcntl.h>
#include <sys/stat.h>
#include <sys/statvfs.h>
#include <unistd.h>
#include <wtf/FileHandle.h>
#include <wtf/SafeStrerror.h>
#include <wtf/posix/POSIXExtras.h>
#include <wtf/text/CString.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/WTFString.h>

#if !HAVE(MKOSTEMPS)
#include <wtf/UniStdExtras.h>
#endif

#if USE(GLIB)
#include <glib.h>
#endif

#if OS(HAIKU)
#include "FindDirectory.h"
#include "Path.h"
#endif

namespace WTF::FileSystemImpl {

FileHandle openFile(StringImpl* path, FileOpenMode mode, FileAccessPermission permission, OptionSet<FileLockMode> lockMode, bool failIfFileExists)
{
    auto fsRep = fileSystemRepresentation(path);

    if (fsRep.isNull())
        return { };

    int platformFlag = O_CLOEXEC;
    switch (mode) {
    case FileOpenMode::Read:
        platformFlag |= O_RDONLY;
        break;
    case FileOpenMode::Truncate:
        platformFlag |= (O_WRONLY | O_CREAT | O_TRUNC);
        break;
    case FileOpenMode::ReadWrite:
        platformFlag |= (O_RDWR | O_CREAT);
        break;
#if OS(DARWIN)
    case FileOpenMode::EventsOnly:
        platformFlag |= O_EVTONLY;
        break;
#endif
    }

    if (failIfFileExists)
        platformFlag |= (O_CREAT | O_EXCL);

    int permissionFlag = 0;
    if (permission == FileAccessPermission::User)
        permissionFlag |= (S_IRUSR | S_IWUSR);
    else if (permission == FileAccessPermission::All)
        permissionFlag |= (S_IRUSR | S_IWUSR | S_IRGRP | S_IWGRP | S_IROTH | S_IWOTH);

    return FileHandle::adopt(posixOpen(fsRep, platformFlag, permissionFlag), lockMode);
}

std::optional<WallTime> fileCreationTime(StringImpl* path)
{
#if (OS(LINUX) && HAVE(STATX)) || OS(DARWIN) || OS(OPENBSD) || OS(NETBSD) || OS(FREEBSD)
    auto fsRep = fileSystemRepresentation(path);
    if (fsRep.isEmpty())
        return std::nullopt;

#if OS(LINUX) && HAVE(STATX)
    struct statx fileInfo;

    if (posixStatx(-1, fsRep, 0, STATX_BTIME, &fileInfo) == -1)
        return std::nullopt;

    return WallTime::fromRawSeconds(fileInfo.stx_btime.tv_sec);
#elif OS(DARWIN) || OS(OPENBSD) || OS(NETBSD) || OS(FREEBSD) || OS(HAIKU)
    struct stat fileInfo;

    if (statFile(fsRep.spanIncludingNullTerminator(), fileInfo) == -1)
        return std::nullopt;

    return WallTime::fromRawSeconds(fileInfo.st_birthtime);
#endif
#endif

    UNUSED_PARAM(path);
    return std::nullopt;
}

bool fileIDsAreEqual(std::optional<PlatformFileID> a, std::optional<PlatformFileID> b)
{
    return a == b;
}

std::optional<uint32_t> volumeFileBlockSize(StringImpl* path)
{
    struct statvfs fileStat;
    if (!posixStatvfs(fileSystemRepresentation(path), &fileStat))
        return fileStat.f_frsize;

    return std::nullopt;
}

#if !USE(CF)
RefPtr<StringImpl> stringFromFileSystemRepresentation(UTF8CStringView path)
{
    if (path.isNull())
        return nullptr;

    return StringImpl::fromUTF8(path.span());
}

UTF8CString fileSystemRepresentation(StringImpl* path)
{
    return makeUTF8CString(path);
}
#endif

#if !PLATFORM(COCOA)
static inline RefPtr<StringImpl> defaultTemporaryDirectory()
{
    RefPtr<StringImpl> directoryPath;

#if USE(GLIB)
    directoryPath = StringImpl::fromUTF8(g_get_tmp_dir());
#elif OS(HAIKU)
    BPath path;
    if (find_directory(B_SYSTEM_TEMP_DIRECTORY, &path) == B_OK)
        directoryPath = StringImpl::fromUTF8(path.Path());
#else
    static const char* tmpDir = getenv("TMPDIR");
    if (tmpDir)
        directoryPath = StringImpl::fromUTF8(UTF8CString::unsafeFromUTF8(tmpDir).span());
#endif

    if (!isEmpty(directoryPath))
        return directoryPath;

    return "/tmp"_si;
}

std::pair<RefPtr<StringImpl>, FileHandle> openTemporaryFile(StringView prefix, StringView suffix, StringImpl* temporaryDirectory)
{
#if PLATFORM(PLAYSTATION)
    // Suffix is not supported because there is no mkostemps() nor mkstemps() in the PlayStation libc.
    ASSERT_UNUSED(suffix, suffix.isEmpty());

    // In release builds, fall back to not using the suffix.
    suffix = ""_s;
#endif // PLATFORM(PLAYSTATION)

    auto templatePath = makeString(isEmpty(temporaryDirectory) ? defaultTemporaryDirectory() : RefPtr { temporaryDirectory }, "/"_s, prefix, "-XXXXXX"_s, suffix);
    UTF8CString templatePathUTF8 = makeUTF8CString(templatePath);
    UTF8CString suffixUTF8 = makeUTF8CString(suffix);

#if HAVE(MKOSTEMPS)
    auto handle = FileHandle::adopt(mkostemps(byteCast<char>(templatePathUTF8.mutableSpanIncludingNullTerminator().data()), suffixUTF8.length(), O_CLOEXEC));
#else
    static const auto openTemporaryFileWithSuffixTemplate = [](char* templatePathBuffer, int suffixLength) -> int {
        if (!suffixLength)
            return mkostemp(templatePathBuffer, O_CLOEXEC);

#if !PLATFORM(PLAYSTATION)
        int fd = mkstemps(templatePathBuffer, suffixLength);
        if (fd >= 0 && setCloseOnExec(fd))
            return fd;

        closeWithRetry(fd);
#endif // !PLATFORM(PLAYSTATION)

        return -1;
    };
    auto handle = FileHandle::adopt(openTemporaryFileWithSuffixTemplate(byteCast<char>(templatePathUTF8.mutableSpanIncludingNullTerminator().data()), suffixUTF8.length()));
#endif // HAVE(MKOSTEMPS)
    if (!handle)
        return { nullptr, FileHandle() };

    return { StringImpl::fromUTF8(templatePathUTF8.span()), WTF::move(handle) };
}
#endif // !PLATFORM(COCOA)

std::optional<int32_t> getFileDeviceId(StringImpl* path)
{
    auto fsFile = fileSystemRepresentation(path);
    if (fsFile.isNull())
        return std::nullopt;

    struct stat fileStat;
    if (statFile(fsFile.spanIncludingNullTerminator(), fileStat) == -1)
        return std::nullopt;

    return fileStat.st_dev;
}

// On macOS, stat() used by std::filesystem is much slower than access() when sandboxed.
// This fast path exists to avoid calls to stat(). It's not needed on other platforms.
#if ENABLE(FILESYSTEM_POSIX_FAST_PATH)

bool fileExists(StringImpl* path)
{
    return posixAccess(fileSystemRepresentation(path), F_OK) != -1;
}

bool deleteFile(StringImpl* path)
{
    // unlink(...) returns 0 on successful deletion of the path and non-zero in any other case (including invalid permissions or non-existent file)
    bool unlinked = !posixUnlink(fileSystemRepresentation(path));
    if (!unlinked && errno != ENOENT)
        LOG_ERROR("File failed to delete. Error message: %s", safeStrerror(errno));

    return unlinked;
}

bool makeAllDirectories(StringImpl* path)
{
    auto fullPath = fileSystemRepresentation(path);
    int length = fullPath.length();
    if (!length)
        return false;

    if (!posixAccess(fullPath, F_OK))
        return true;

    auto p = byteCast<char>(fullPath.mutableSpanIncludingNullTerminator()).subspan(1);
    if (p[length - 1] == '/')
        p[length - 1] = '\0';
    for (; p[0]; skip(p, 1)) {
        if (p[0] == '/') {
            p[0] = '\0';
            if (posixAccess(fullPath, F_OK)) {
                if (posixMkdir(fullPath, S_IRWXU) && errno != EEXIST)
                    return false;
            }
            p[0] = '/';
        }
    }
    if (posixAccess(fullPath, F_OK)) {
        if (posixMkdir(fullPath, S_IRWXU) && errno != EEXIST)
            return false;
    }

    return true;
}

RefPtr<StringImpl> pathByAppendingComponent(StringView path, StringView component)
{
    if (path.endsWith('/'))
        return makeString(path, component).releaseImpl();
    return makeString(path, '/', component).releaseImpl();
}

RefPtr<StringImpl> pathByAppendingComponents(StringView path, std::span<const StringView> components)
{
    StringBuilder builder;
    builder.append(path);
    bool isFirstComponent = true;
    for (auto& component : components) {
        if (isFirstComponent) {
            isFirstComponent = false;
            if (path.endsWith('/')) {
                builder.append(component);
                continue;
            }
        }
        builder.append('/', component);
    }
    return builder.releaseStringImpl();
}

#endif

} // namespace WTF::FileSystemImpl
