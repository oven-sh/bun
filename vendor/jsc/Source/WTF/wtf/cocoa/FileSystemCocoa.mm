/*
 * Copyright (C) 2007-2022 Apple Inc. All rights reserved.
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

#if !__has_feature(objc_arc)
#error This file requires ARC. Add the "-fobjc-arc" compiler flag for this file.
#endif

#import "config.h"
#import <wtf/FileSystem.h>

#import <sys/resource.h>
#import <wtf/FileHandle.h>
#import <wtf/Logging.h>
#import <wtf/SafeStrerror.h>
#import <wtf/SoftLinking.h>
#import <wtf/StdLibExtras.h>
#import <wtf/cocoa/TypeCastsCocoa.h>
#import <wtf/spi/cocoa/BOMSPI.h>
#import <wtf/text/CString.h>
#import <wtf/text/MakeString.h>
#import <wtf/text/StringCommon.h>

#if HAVE(APFS_CACHEDELETE_PURGEABLE)
#import <apfs/apfs_fsctl.h>
#endif

#if PLATFORM(MAC) || PLATFORM(MACCATALYST)
#import <pwd.h>
#endif

SOFT_LINK_PRIVATE_FRAMEWORK(Bom)
SOFT_LINK(Bom, BOMCopierNew, BOMCopier, (), ())
SOFT_LINK(Bom, BOMCopierFree, void, (BOMCopier copier), (copier))
SOFT_LINK(Bom, BOMCopierCopyWithOptions, int, (BOMCopier copier, const char* fromObj, const char* toObj, CFDictionaryRef options), (copier, fromObj, toObj, options))

#define kBOMCopierOptionCreatePKZipKey CFSTR("createPKZip")
#define kBOMCopierOptionExtractPKZipKey CFSTR("extractPKZip")
#define kBOMCopierOptionSequesterResourcesKey CFSTR("sequesterResources")
#define kBOMCopierOptionKeepParentKey CFSTR("keepParent")
#define kBOMCopierOptionCopyResourcesKey CFSTR("copyResources")

@interface WTFWebFileManagerDelegate : NSObject <NSFileManagerDelegate>
@end

@implementation WTFWebFileManagerDelegate

- (BOOL)fileManager:(NSFileManager *)fileManager shouldProceedAfterError:(NSError *)error movingItemAtURL:(NSURL *)srcURL toURL:(NSURL *)dstURL
{
    UNUSED_PARAM(fileManager);
    UNUSED_PARAM(srcURL);
    UNUSED_PARAM(dstURL);
    return error.code == NSFileWriteFileExistsError;
}

@end

namespace WTF::FileSystemImpl {

RefPtr<StringImpl> createTemporaryZipArchive(StringImpl* path)
{
    RefPtr<StringImpl> temporaryFile;

    RetainPtr coordinator = adoptNS([[NSFileCoordinator alloc] initWithFilePresenter:nil]);
    [coordinator coordinateReadingItemAtURL:[NSURL fileURLWithPath:createNSString(path).get()] options:NSFileCoordinatorReadingWithoutChanges error:nullptr byAccessor:[&](NSURL *newURL) mutable {
        auto archivePath = UTF8CString::unsafeFromUTF8([NSTemporaryDirectory() stringByAppendingPathComponent:@"WebKitGeneratedFileXXXXXX"].fileSystemRepresentation);
        int fd = mkostemp(byteCast<char>(archivePath.mutableSpanIncludingNullTerminator().data()), O_CLOEXEC);
        if (fd == -1)
            return;
        close(fd);

        auto *options = @{
            bridge_id_cast(kBOMCopierOptionCreatePKZipKey): @YES,
            bridge_id_cast(kBOMCopierOptionSequesterResourcesKey): @YES,
            bridge_id_cast(kBOMCopierOptionKeepParentKey): @YES,
            bridge_id_cast(kBOMCopierOptionCopyResourcesKey): @YES,
        };

        auto copier = BOMCopierNew();
        if (!BOMCopierCopyWithOptions(copier, newURL.path.fileSystemRepresentation, archivePath.legacyCStringPointer(), bridge_cast(options)))
            temporaryFile = StringImpl::create(archivePath.span());
        BOMCopierFree(copier);
    }];

    return temporaryFile;
}

RefPtr<StringImpl> extractTemporaryZipArchive(StringImpl* path)
{
    RefPtr temporaryDirectory = StringImpl::create(createTemporaryDirectory(@"WebKitExtractedArchive"));
    if (!temporaryDirectory)
        return nullptr;

    RetainPtr coordinator = adoptNS([[NSFileCoordinator alloc] initWithFilePresenter:nil]);
    [coordinator coordinateReadingItemAtURL:[NSURL fileURLWithPath:createNSString(path).get()] options:NSFileCoordinatorReadingWithoutChanges error:nullptr byAccessor:[&](NSURL *newURL) mutable {
        auto *options = @{
            bridge_id_cast(kBOMCopierOptionExtractPKZipKey): @YES,
            bridge_id_cast(kBOMCopierOptionSequesterResourcesKey): @YES,
            bridge_id_cast(kBOMCopierOptionCopyResourcesKey): @YES,
        };

        auto copier = BOMCopierNew();
        if (BOMCopierCopyWithOptions(copier, newURL.path.fileSystemRepresentation, fileSystemRepresentation(temporaryDirectory).legacyCStringPointer(), bridge_cast(options)))
            temporaryDirectory = nullptr;
        BOMCopierFree(copier);
    }];

    RetainPtr nsTemporaryDirectory = createNSString(temporaryDirectory);
    auto *contentsOfTemporaryDirectory = [NSFileManager.defaultManager contentsOfDirectoryAtPath:nsTemporaryDirectory.get() error:nil];
    if (contentsOfTemporaryDirectory.count == 1) {
        auto *subdirectoryPath = [nsTemporaryDirectory stringByAppendingPathComponent:contentsOfTemporaryDirectory.firstObject];
        BOOL isDirectory;
        if ([NSFileManager.defaultManager fileExistsAtPath:subdirectoryPath isDirectory:&isDirectory] && isDirectory)
            temporaryDirectory = StringImpl::create(subdirectoryPath);
    }

    return temporaryDirectory;
}

std::pair<RefPtr<StringImpl>, FileHandle> openTemporaryFile(StringView prefix, StringView suffix, StringImpl* temporaryDirectory)
{
    Vector<char> temporaryFilePath(PATH_MAX);
    if (isEmpty(temporaryDirectory)) {
        if (!confstr(_CS_DARWIN_USER_TEMP_DIR, temporaryFilePath.mutableSpan().data(), temporaryFilePath.size()))
            return { nullptr, FileHandle() };
        // Shrink the vector.
        temporaryFilePath.shrink(strlenSpan(temporaryFilePath.span()));
    } else {
        const auto temporaryDirectoryUtf8 = makeUTF8CString(temporaryDirectory);
        memcpySpan(temporaryFilePath.mutableSpan(), temporaryDirectoryUtf8.span());
        // Shrink the vector.
        temporaryFilePath.shrink(temporaryDirectoryUtf8.length());
        if (temporaryDirectoryUtf8.span().back() != '/')
            temporaryFilePath.append('/');
    }

    ASSERT(temporaryFilePath.last() == '/');

    // Append the file name.
    temporaryFilePath.append(makeUTF8CString(prefix).span());
    temporaryFilePath.append("XXXXXX"_span);
    
    // Append the file name suffix.
    auto suffixUTF8 = makeUTF8CString(suffix);
    temporaryFilePath.append(suffixUTF8.spanIncludingNullTerminator());

    auto fileHandle = FileHandle::adopt(mkostemps(temporaryFilePath.mutableSpan().data(), suffixUTF8.length(), O_CLOEXEC));
    if (!fileHandle)
        return { nullptr, FileHandle() };

    return { StringImpl::fromUTF8(temporaryFilePath.span().data()), WTF::move(fileHandle) };
}

NSString *createTemporaryDirectory(NSString *directoryPrefix)
{
    NSString *tempDirectory = NSTemporaryDirectory();
    if (!tempDirectory || ![tempDirectory length])
        return nil;

    if (!directoryPrefix || ![directoryPrefix length])
        return nil;

    NSString *tempDirectoryComponent = [directoryPrefix stringByAppendingString:@"-XXXXXXXX"];
    auto tempDirectorySpanIncludingNullTerminator = unsafeSpanIncludingNullTerminator([[tempDirectory stringByAppendingPathComponent:tempDirectoryComponent] fileSystemRepresentation]);
    if (tempDirectorySpanIncludingNullTerminator.empty())
        return nil;

    const size_t length = tempDirectorySpanIncludingNullTerminator.size() - 1;
    ASSERT(length <= MAXPATHLEN);
    if (length > MAXPATHLEN)
        return nil;

    Vector<char, MAXPATHLEN + 1> path(tempDirectorySpanIncludingNullTerminator.size());
    memcpySpan(path.mutableSpan(), tempDirectorySpanIncludingNullTerminator);

    if (!mkdtemp(path.mutableSpan().data()))
        return nil;

    return [[NSFileManager defaultManager] stringWithFileSystemRepresentation:path.span().data() length:length];
}

RefPtr<StringImpl> createTemporaryDirectory(StringImpl* directoryPrefix)
{
    return StringImpl::create(createTemporaryDirectory(createNSString(directoryPrefix).get()));
}

std::pair<FileHandle, RefPtr<StringImpl>> createTemporaryFileInDirectory(StringImpl* directory, StringImpl* suffix)
{
    auto fsSuffix = fileSystemRepresentation(suffix);
    auto templatePath = pathByAppendingComponents(directory, { { makeString("XXXXXX"_s, suffix) } });
    auto fsTemplatePath = fileSystemRepresentation(templatePath);
    auto fileHandle = FileHandle::adopt(mkstemps(byteCast<char>(fsTemplatePath.mutableSpanIncludingNullTerminator()).data(), fsSuffix.length()));
    return { WTF::move(fileHandle), StringImpl::fromUTF8(fsTemplatePath.span()) };
}

#ifdef IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES
NODELETE static int toIOPolicyScope(PolicyScope scope)
{
    switch (scope) {
    case PolicyScope::Process:
        return IOPOL_SCOPE_PROCESS;
    case PolicyScope::Thread:
        return IOPOL_SCOPE_THREAD;
    }
}
#endif

bool setAllowsMaterializingDatalessFiles(bool allow, PolicyScope scope)
{
#ifdef IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES
    if (setiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, toIOPolicyScope(scope), allow ? IOPOL_MATERIALIZE_DATALESS_FILES_ON : IOPOL_MATERIALIZE_DATALESS_FILES_OFF) == -1) {
        LOG_ERROR("FileSystem::setAllowsMaterializingDatalessFiles(%d): setiopolicy_np call failed, errno: %d", allow, errno);
        return false;
    }
    return true;
#else
    UNUSED_PARAM(allow);
    UNUSED_PARAM(scope);
    return false;
#endif
}

std::optional<bool> allowsMaterializingDatalessFiles(PolicyScope scope)
{
#ifdef IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES
    int ret = getiopolicy_np(IOPOL_TYPE_VFS_MATERIALIZE_DATALESS_FILES, toIOPolicyScope(scope));
    if (ret == IOPOL_MATERIALIZE_DATALESS_FILES_ON)
        return true;
    if (ret == IOPOL_MATERIALIZE_DATALESS_FILES_OFF)
        return false;
    LOG_ERROR("FileSystem::allowsMaterializingDatalessFiles(): getiopolicy_np call failed, errno: %d", errno);
    return std::nullopt;
#else
    UNUSED_PARAM(scope);
    return std::nullopt;
#endif
}

#if PLATFORM(IOS_FAMILY)
bool isSafeToUseMemoryMapForPath(StringImpl* path)
{
    NSError *error = nil;
    NSDictionary<NSFileAttributeKey, id> *attributes = [[NSFileManager defaultManager] attributesOfItemAtPath:createNSString(path).get() error:&error];
    if (error) {
        LOG_ERROR("Unable to get path protection class");
        return false;
    }
    if ([[attributes objectForKey:NSFileProtectionKey] isEqualToString:NSFileProtectionComplete]) {
        LOG_ERROR("Path protection class is NSFileProtectionComplete, so it is not safe to use memory map");
        return false;
    }
    return true;
}

bool makeSafeToUseMemoryMapForPath(StringImpl* path)
{
    if (isSafeToUseMemoryMapForPath(path))
        return true;
    
    NSError *error = nil;
    BOOL success = [[NSFileManager defaultManager] setAttributes:@{ NSFileProtectionKey: NSFileProtectionCompleteUnlessOpen } ofItemAtPath:createNSString(path).get() error:&error];
    if (error || !success) {
        SAFE_WTFLOGALWAYS("makeSafeToUseMemoryMapForPath(%s) failed with error %@", path, error);
        return false;
    }
    return true;
}
#endif

bool setExcludedFromBackup(StringImpl* path, bool excluded)
{
    if (isEmpty(path))
        return false;

    NSError *error;
    if (![[NSURL fileURLWithPath:createNSString(path).get() isDirectory:YES] setResourceValue:[NSNumber numberWithBool:excluded] forKey:NSURLIsExcludedFromBackupKey error:&error]) {
        LOG_ERROR("Cannot exclude path '%s' from backup with error '%@'", path, error.localizedDescription);
        return false;
    }

    return true;
}

bool markPurgeable(StringImpl* path)
{
    auto fileSystemPath = fileSystemRepresentation(path);
    if (fileSystemPath.isNull())
        return false;

#if HAVE(APFS_CACHEDELETE_PURGEABLE)
    uint64_t flags = APFS_MARK_PURGEABLE | APFS_PURGEABLE_DATA_TYPE | APFS_PURGEABLE_MARK_CHILDREN;
    return !fsctl(fileSystemPath.legacyCStringPointer(), APFSIOC_MARK_PURGEABLE, &flags, 0);
#else
    return false;
#endif
}

NSString *systemDirectoryPath()
{
    static NeverDestroyed<RetainPtr<NSString>> path = ^{
#if PLATFORM(IOS_FAMILY_SIMULATOR)
        char *simulatorRoot = getenv("SIMULATOR_ROOT");
        return simulatorRoot ? [NSString stringWithFormat:@"%s/System/", simulatorRoot] : @"/System/";
#else
        return @"/System/";
#endif
    }();

    return path.get().get();
}

RefPtr<StringImpl> darwinCacheDirectory()
{
    char temp[PATH_MAX];
    size_t length = confstr(_CS_DARWIN_USER_CACHE_DIR, temp, sizeof(temp));
    if (!length) {
        RELEASE_LOG_ERROR(Process, "Could not retrieve cache directory path: %s\n", safeStrerror(errno));
        return { };
    }
    RELEASE_ASSERT(length <= sizeof(temp));
    char resolvedPath[PATH_MAX];
    if (!realpath(temp, resolvedPath)) {
        RELEASE_LOG_ERROR(Process, "Could not canonicalize cache directory path: %s\n", safeStrerror(errno));
        return { };
    }
    return StringImpl::fromUTF8(resolvedPath);
}

RefPtr<StringImpl> darwinTempDirectory()
{
    char temp[PATH_MAX];
    size_t length = confstr(_CS_DARWIN_USER_TEMP_DIR, temp, sizeof(temp));
    if (!length) {
        RELEASE_LOG_ERROR(Process, "Could not retrieve temporary directory path: %s\n", safeStrerror(errno));
        return { };
    }
    RELEASE_ASSERT(length <= sizeof(temp));
    char resolvedPath[PATH_MAX];
    if (!realpath(temp, resolvedPath)) {
        RELEASE_LOG_ERROR(Process, "Could not canonicalize temporary directory path: %s\n", safeStrerror(errno));
        return { };
    }
    return StringImpl::fromUTF8(resolvedPath);
}

#if PLATFORM(MAC) || PLATFORM(MACCATALYST)
std::optional<RefPtr<StringImpl>> homeDirectory()
{
    // According to the man page for getpwuid_r, we should use sysconf(_SC_GETPW_R_SIZE_MAX) to determine the size of the buffer.
    // However, a buffer size of 4096 should be sufficient, since PATH_MAX is 1024.
    std::array<char, 4096> buffer;
    passwd pwd;
    passwd* result = nullptr;
    if (getpwuid_r(getuid(), &pwd, buffer.data(), buffer.size(), &result) || !result) {
        RELEASE_LOG_ERROR(Process, "Couldn't find home directory, errno=%d", errno);
        return std::nullopt;
    }
    return StringImpl::fromUTF8(pwd.pw_dir);
}
#endif // PLATFORM(MAC) || PLATFORM(MACCATALYST)

UTF8CString currentExecutableName()
{
    return UTF8CString::unsafeFromUTF8(getprogname());
}

} // namespace WTF::FileSystemImpl
