/*
 * Copyright (C) 2007-2017 Apple Inc. All rights reserved.
 * Copyright (C) 2021 Sony Interactive Entertainment Inc.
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

#include <dirent.h>
#include <sys/statvfs.h>
#include <wtf/Function.h>
#include <wtf/posix/POSIXExtras.h>
#include <wtf/text/MakeString.h>

namespace WTF::FileSystemImpl {

enum class ShouldFollowSymbolicLinks : bool { No, Yes };
static std::optional<FileType> fileTypePotentiallyFollowingSymLinks(StringImpl* path, ShouldFollowSymbolicLinks shouldFollowSymbolicLinks)
{
    auto fsRep = fileSystemRepresentation(path);

    if (fsRep.isEmpty())
        return std::nullopt;

    struct stat fileInfo;
    if (shouldFollowSymbolicLinks == ShouldFollowSymbolicLinks::Yes ? posixStat(fsRep, &fileInfo) : posixLstat(fsRep, &fileInfo))
        return std::nullopt;

    if (S_ISDIR(fileInfo.st_mode))
        return FileType::Directory;
    if (S_ISLNK(fileInfo.st_mode))
        return FileType::SymbolicLink;
    return FileType::Regular;
}

bool moveFile(StringImpl* oldPath, StringImpl* newPath)
{
    auto oldFilename = fileSystemRepresentation(oldPath);
    if (oldFilename.isNull())
        return false;

    auto newFilename = fileSystemRepresentation(newPath);
    if (newFilename.isNull())
        return false;

    return posixRename(oldFilename, newFilename) != -1;
}

std::optional<uint64_t> volumeFreeSpace(StringImpl* path)
{
    struct statvfs fileSystemStat;
    if (!posixStatvfs(fileSystemRepresentation(path), &fileSystemStat))
        return fileSystemStat.f_bavail * fileSystemStat.f_frsize;
    return std::nullopt;
}

std::optional<uint64_t> volumeCapacity(StringImpl* path)
{
    struct statvfs fileSystemStat;
    if (!posixStatvfs(fileSystemRepresentation(path), &fileSystemStat))
        return fileSystemStat.f_blocks * fileSystemStat.f_frsize;
    return std::nullopt;
}

Vector<RefPtr<StringImpl>> listDirectorySub(StringImpl* path, bool fullPath)
{
    Vector<RefPtr<StringImpl>> entries;
    auto cpath = fileSystemRepresentation(path);
    DIR* dir = posixOpendir(cpath);
    if (dir) {
        struct dirent* dp;
        while ((dp = readdir(dir))) {
            const char* name = dp->d_name;
            if (!strcmp(name, ".") || !strcmp(name, ".."))
                continue;
            RefPtr<StringImpl> newEntry;
            if (fullPath)
                newEntry = makeString(path, '/', stringFromFileSystemRepresentation(name)).releaseImpl();
            else
                newEntry = stringFromFileSystemRepresentation(name);

            // Some file system representations cannot be represented as a UTF-16 string,
            // so this newEntry might be null.
            if (newEntry)
                entries.append(WTF::move(newEntry));
        }
        closedir(dir);
    }
    return entries;
}

Vector<RefPtr<StringImpl>> listDirectory(StringImpl* path)
{
    return listDirectorySub(path, false);
}

void traverseDirectory(StringImpl* path, NOESCAPE const Function<void(StringImpl*, FileType)>& function)
{
    for (auto& fileName : listDirectory(path)) {
        auto type = fileTypePotentiallyFollowingSymLinks(pathByAppendingComponent(path, fileName).get(), ShouldFollowSymbolicLinks::No).value_or(FileType::Regular);
        function(fileName.get(), type);
    }
}

bool deleteNonEmptyDirectory(StringImpl* path)
{
    auto entries = listDirectorySub(path, true);
    for (auto& entry : entries) {
        if (fileTypePotentiallyFollowingSymLinks(entry.get(), ShouldFollowSymbolicLinks::No) == FileType::Directory)
            deleteNonEmptyDirectory(entry.get());
        else
            deleteFile(entry.get());
    }
    return deleteEmptyDirectory(path);
}


RefPtr<StringImpl> realPath(StringImpl* filePath)
{
    auto fsRep = fileSystemRepresentation(filePath);
    std::unique_ptr<char, decltype(free)*> resolvedPath(posixRealpath(fsRep, nullptr), free);
    return resolvedPath ? StringImpl::fromUTF8(resolvedPath.get()) : RefPtr { filePath };
}



} // namespace WTF::FileSystemImpl

