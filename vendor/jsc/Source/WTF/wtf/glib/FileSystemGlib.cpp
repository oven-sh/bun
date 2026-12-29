/*
 * Copyright (C) 2007, 2009 Holger Hans Peter Freyther
 * Copyright (C) 2008 Collabora, Ltd.
 * Copyright (C) 2008 Apple Inc. All rights reserved.
 * Portions Copyright (c) 2010 Motorola Mobility, Inc. All rights reserved.
 *
 * This library is free software; you can redistribute it and/or
 * modify it under the terms of the GNU Library General Public
 * License as published by the Free Software Foundation; either
 * version 2 of the License, or (at your option) any later version.
 *
 * This library is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 * Library General Public License for more details.
 *
 * You should have received a copy of the GNU Library General Public License
 * along with this library; see the file COPYING.LIB.  If not, write to
 * the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 * Boston, MA 02110-1301, USA.
 */

#include "config.h"
#include <wtf/FileSystem.h>

#include <wtf/glib/GLibExtras.h>
#include <wtf/glib/GUniquePtr.h>
#include <wtf/text/CString.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/WTFString.h>

#if !OS(WINDOWS)
#include <limits.h>
#include <unistd.h>
#endif

namespace WTF::FileSystemImpl {

bool validRepresentation(const UTF8CString& representation)
{
    return !representation.isEmpty();
}

// Converts a string to something suitable to be displayed to the user.
RefPtr<StringImpl> filenameForDisplay(StringImpl* string)
{
#if OS(WINDOWS)
    return string;
#else
    auto filename = fileSystemRepresentation(string);
    if (!validRepresentation(filename))
        return string;

    GUniquePtr<gchar> display(g_filename_display_name(filename.legacyCStringPointer()));
    if (!display)
        return string;
    return StringImpl::fromUTF8(display.get());
#endif
}

#if OS(LINUX)
UTF8CString currentExecutablePath()
{
    static std::array<char, PATH_MAX> readLinkBuffer;
    ssize_t result = readlink("/proc/self/exe", readLinkBuffer.data(), readLinkBuffer.size());
    if (result <= 0)
        return { };
    return UTF8CString::fromUTF8(unsafeMakeSpan(readLinkBuffer.data(), static_cast<size_t>(result)));
}
#elif OS(HURD)
UTF8CString currentExecutablePath()
{
    return { };
}
#elif OS(QNX)
#include <fcntl.h>

UTF8CString currentExecutablePath()
{
    static char readBuffer[PATH_MAX];
    int selfFd = open("/proc/self/exefile", O_RDONLY);
    ssize_t result = read(selfFd, readBuffer, sizeof(readBuffer));
    close(selfFd);
    if (result <= 0)
        return { };
    return UTF8CString::fromUTF8(unsafeMakeSpan(readBuffer, static_cast<size_t>(result)));
}
#elif OS(UNIX)
#if OS(NETBSD)
#define _PROC_CURPROC_PATH "/proc/curproc/exe"
#else
#define _PROC_CURPROC_PATH "/proc/curproc/file"
#endif
UTF8CString currentExecutablePath()
{
    static char readLinkBuffer[PATH_MAX];
    ssize_t result = readlink(_PROC_CURPROC_PATH, readLinkBuffer, PATH_MAX);
    if (result <= 0)
        return { };
    return UTF8CString::fromUTF8(unsafeMakeSpan(readLinkBuffer, static_cast<size_t>(result)));
}
#elif OS(WINDOWS)
UTF8CString currentExecutablePath()
{
    static WCHAR buffer[MAX_PATH];
    DWORD length = GetModuleFileNameW(0, buffer, MAX_PATH);
    if (!length || (length == MAX_PATH && GetLastError() == ERROR_INSUFFICIENT_BUFFER))
        return { };

    String path(buffer, length);
    return makeUTF8CString(path);
}
#endif

UTF8CString currentExecutableName()
{
    auto executablePath = currentExecutablePath();
    if (!executablePath.isNull()) {
        GUniquePtr<char> basename(g_path_get_basename(executablePath.legacyCStringPointer()));
        return UTF8CString::unsafeFromUTF8(basename.get());
    }

    return UTF8CString::unsafeFromUTF8(g_get_prgname());
}

RefPtr<StringImpl> userCacheDirectory()
{
    return stringFromFileSystemRepresentation(g_get_user_cache_dir());
}

RefPtr<StringImpl> userDataDirectory()
{
    return stringFromFileSystemRepresentation(g_get_user_data_dir());
}

RefPtr<StringImpl> createTemporaryDirectory(StringImpl* directoryPrefix)
{
    String newTempDir = makeString(directoryPrefix, "XXXXXX"_s);
    GUniqueOutPtr<GError> error;
    GUniquePtr<char> tempDir(g_dir_make_tmp(makeUTF8CString(newTempDir).legacyCStringPointer(), &error.outPtr()));
    if (!tempDir) {
        SAFE_G_WARNING("Creating temporary directory at %s failed: %s", makeUTF8CString(directoryPrefix), error->message);
        return { };
    }

    return stringFromFileSystemRepresentation(tempDir.get());
}

#if ENABLE(DEVELOPER_MODE)
UTF8CString webkitTopLevelDirectory()
{
    if (const char* topLevelDirectory = g_getenv("WEBKIT_TOP_LEVEL")) {
        if (g_file_test(topLevelDirectory, G_FILE_TEST_IS_DIR))
            return UTF8CString::unsafeFromUTF8(topLevelDirectory);
    }
    // The tooling to run tests should provide the above environment variable with
    // the right value, but if that was not the case, then do an attempt to guess
    // it assuming that we were built in the standard WebKitBuild subdirectory.
    GUniquePtr<char*> parentPath(g_strsplit(currentExecutablePath().legacyCStringPointer(), "/WebKitBuild", -1));
    GUniquePtr<char> absoluteTopLevelPath(realpath(parentPath.get()[0], nullptr));
    return UTF8CString::unsafeFromUTF8(absoluteTopLevelPath.get());
}
#endif

} // namespace WTF::FileSystemImpl
