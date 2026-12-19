/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"
#include "AOTImageLoading.h"

#if ENABLE(AOT)

#include "AOTImage.h"
#include "AOTLoadedObject.h"
#include "AOTRuntimeReporter.h"
#include "CPU.h"
#include "Options.h"
#include "ReservedRangeHeap.h"
#include "WasmCodeInImage.h"
#include <wtf/AccessibleAddress.h>
#include <wtf/CryptographicallyRandomNumber.h>
#include <wtf/Lock.h>
#include <wtf/OSAllocator.h>
#include <wtf/PageBlock.h>
#include <wtf/Scope.h>
#include <wtf/StdLibExtras.h>
#include <wtf/Vector.h>
#include <wtf/threads/Signals.h>

#if OS(DARWIN) || OS(LINUX) || OS(FREEBSD)
#include <algorithm>
#include <array>
#include <errno.h>
#include <signal.h>
#include <stdlib.h>
#include <sys/mman.h>
#if OS(DARWIN)
#include <crt_externs.h>
#include <mach-o/loader.h>
#include <mach/mach.h>
#include <mach/mach_vm.h>
#endif
#if OS(LINUX) || OS(FREEBSD)
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#if OS(LINUX)
#include <sys/auxv.h>
#include <sys/personality.h>
#endif
#endif
#elif OS(WINDOWS)
#include <windows.h>
#else
#error "An AOT image is loaded on Darwin, Linux, FreeBSD and Windows only"
#endif

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT {

#if OS(LINUX)
// mincore() is outside systemd's @system-service, and such a filter kills, so it comes last. madvise() says 0 whatever is asked under gVisor and qemu, and msync() where qemu has reserved the address space.
static bool isUnmapped(void* page, size_t size)
{
    unsigned char isResident;
    return (madvise(page, size, MADV_NORMAL) == -1 && errno == ENOMEM)
        || (msync(page, size, MS_ASYNC) == -1 && errno == ENOMEM)
        || (mincore(page, size, &isResident) == -1 && errno == ENOMEM);
}

// A context of SELinux is user:role:type.
static bool mayBeUnderSELinux()
{
    int descriptor = open("/proc/self/attr/current", O_RDONLY | O_CLOEXEC);
    if (descriptor < 0)
        return errno != ENOENT || access("/proc/self/maps", F_OK);
    std::array<char, 256> context;
    ssize_t length = read(descriptor, context.data(), context.size());
    close(descriptor);
    return length > 0 && std::ranges::count(std::span { context }.first(length), ':') >= 2;
}

// SELinux refuses a mapping down here and writes a denial of mmap_zero to the audit log.
static bool tryReserveLowPage(void* page, size_t size)
{
    static const bool isReserving = !mayBeUnderSELinux();
    if (!isUnmapped(page, size))
        return false;
    if (isReserving)
        mmap(page, size, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
    return true;
}
#elif OS(FREEBSD)
static bool tryReserveLowPage(void* page, size_t size)
{
    void* mapped = mmap(page, size, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED | MAP_EXCL, -1, 0);
    if (mapped == page)
        return true;
    if (mapped != MAP_FAILED) {
        munmap(mapped, size);
        if (page)
            return false;
    } else if (errno != EINVAL && errno != EPERM && errno != EACCES && errno != ENOMEM)
        return false;
    char isResident;
    return mincore(page, size, &isResident) == -1 && errno == ENOMEM;
}
#endif

static bool tryReserveLowPages()
{
    static bool s_hasReservedPages;
    if (lowestAccessibleAddress() >= FaultSite::reach || s_hasReservedPages)
        return true;
#if OS(LINUX) || OS(FREEBSD)
    size_t pageBytes = pageSize();
    for (uintptr_t page = 0; page < FaultSite::reach; page += pageBytes) {
        if (!tryReserveLowPage(std::bit_cast<void*>(page), pageBytes))
            return false;
    }
    s_hasReservedPages = true;
    return true;
#else
    return false;
#endif
}

#if OS(DARWIN) || OS(LINUX) || OS(FREEBSD)

#if OS(LINUX)
#if ENABLE(AOT_GUARDED_PAGES)
using WTF::isAddressRandomizationDisabled;
#else
static bool isAddressRandomizationDisabled()
{
    static const bool result = [] {
        // Some seccomp filters kill a process that calls personality().
        int file = open("/proc/self/personality", O_RDONLY | O_CLOEXEC);
        if (file == -1)
            return WTF::stackEndsWhereUserSpaceEnds();
        std::array<char, 16> digits { };
        ssize_t length = read(file, digits.data(), digits.size() - 1);
        close(file);
        return length > 0 && strtoul(digits.data(), nullptr, 16) & ADDR_NO_RANDOMIZE;
    }();
    return result;
}
#endif
#endif

static void* chooseAddressForCode(size_t size)
{
#if OS(LINUX) && CPU(ADDRESS64)
#if BUSE(HARDENED_MALLOC)
    static constexpr uintptr_t lowestRandomAddress = ReservedRangeHeap::lowestRandomAddress;
#else
    static constexpr uintptr_t lowestRandomAddress = 64 * GB;
#endif
    static constexpr uintptr_t highestRandomAddress = 124 * 1024 * GB;
    uintptr_t numberOfSlots = (highestRandomAddress - lowestRandomAddress - size) / imagePageSize;
    if (!isAddressRandomizationDisabled())
        return std::bit_cast<void*>(lowestRandomAddress + cryptographicallyRandomNumber<uint64_t>() % numberOfSlots * imagePageSize);
#else
    UNUSED_PARAM(size);
#endif
    return nullptr;
}

static void* mapAtAddressForCode(size_t size, int protection, int flags, int fileDescriptor, int64_t fileOffset)
{
    static constexpr unsigned numberOfDraws = 8;
    for (unsigned draw = 0; draw < numberOfDraws; ++draw) {
        void* address = chooseAddressForCode(size);
        void* mapping = mmap(address, size, protection, flags, fileDescriptor, fileOffset);
        if (mapping != MAP_FAILED || !address || (errno != ENOMEM && errno != EEXIST))
            return mapping;
    }
    return mmap(nullptr, size, protection, flags, fileDescriptor, fileOffset);
}

static void* mapCode(intptr_t descriptor, int64_t fileOffset, size_t size, size_t executableSize)
{
    int fileDescriptor = static_cast<int>(descriptor);
#if OS(LINUX)
    if (size == executableSize) {
        void* code = mapAtAddressForCode(size, protectionForCodeWithBTI(), MAP_PRIVATE, fileDescriptor, fileOffset);
        return code == MAP_FAILED ? nullptr : code;
    }
#endif
    void* code = mapAtAddressForCode(size, PROT_READ, MAP_PRIVATE, fileDescriptor, fileOffset);
    if (code == MAP_FAILED)
        return nullptr;
    bool isExecutable = mmap(code, executableSize, protectionForCodeWithBTI(), MAP_PRIVATE | MAP_FIXED, fileDescriptor, fileOffset) != MAP_FAILED;
#if !OS(LINUX)
    if (!isExecutable && errno == EPERM)
        isExecutable = !mprotect(code, executableSize, PROT_READ | PROT_EXEC);
#endif
    if (!isExecutable) {
        munmap(code, size);
        return nullptr;
    }
#if OS(DARWIN)
    mach_vm_protect(mach_task_self(), reinterpret_cast<mach_vm_address_t>(code), size, true, VM_PROT_READ | VM_PROT_EXECUTE);
#endif
    return code;
}

#if OS(LINUX) && !defined(BUN_REFUSES_EXECUTE_ONLY_START)
#ifndef MREMAP_DONTUNMAP
#define MREMAP_DONTUNMAP 4
#endif
#ifndef MAP_FIXED_NOREPLACE
#define MAP_FIXED_NOREPLACE 0x100000
#endif

static void layMemoryWhereCallLeftNone(void* target, size_t size)
{
    void* laid = mmap(target, size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED_NOREPLACE, -1, 0);
    if (laid == target)
        return;
    RELEASE_ASSERT(laid != MAP_FAILED || errno == EEXIST);
    if (laid != MAP_FAILED)
        munmap(laid, size);
}

static bool tryMoveLoadedPages(std::span<const uint8_t> pages, void* target)
{
    void* clone = mremap(const_cast<uint8_t*>(pages.data()), pages.size(), pages.size(), MREMAP_MAYMOVE | MREMAP_DONTUNMAP, nullptr);
    if (clone == MAP_FAILED)
        return false;
    if (mremap(clone, pages.size(), pages.size(), MREMAP_MAYMOVE | MREMAP_FIXED, target) == target)
        return true;
    munmap(clone, pages.size());
    layMemoryWhereCallLeftNone(target, pages.size());
    return false;
}

// Linux before 5.13 refuses MREMAP_DONTUNMAP for the pages of a file. The image still owns the addresses where the code was loaded, and the program's tables reach the shape sets among the constants there.
static bool tryMoveLoadedCodeForGood(std::span<const uint8_t> code, const ImageHeader& header, uint8_t* target)
{
    size_t executableSize = header.executableSize;
    auto* loaded = const_cast<uint8_t*>(code.data());
    auto move = [](uint8_t* from, uint8_t* to, size_t size) {
        return !size || mremap(from, size, size, MREMAP_MAYMOVE | MREMAP_FIXED, to) == to;
    };
    if (!move(loaded, target, executableSize))
        return false;
    if (!move(loaded + executableSize, target + executableSize, code.size() - executableSize)) {
        RELEASE_ASSERT(move(target, loaded, executableSize));
        return false;
    }
    RELEASE_ASSERT(mmap(loaded, code.size(), PROT_READ, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0) == loaded);
    size_t start = WTF::roundDownToMultipleOf(pageSize(), static_cast<size_t>(header.code.constantsOffset));
    size_t size = header.code.constantsOffset + header.code.constantsSize - start;
    RELEASE_ASSERT(!mprotect(loaded + start, size, PROT_READ | PROT_WRITE));
    memcpy(loaded + start, target + start, size);
    RELEASE_ASSERT(!mprotect(loaded + start, size, PROT_READ));
    return true;
}

static void* moveLoadedCode(std::span<const uint8_t> code, const ImageHeader& header, bool mayRunWhereLoaded)
{
    size_t executableSize = header.executableSize;
    void* target = mapAtAddressForCode(code.size(), PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
    if (target == MAP_FAILED)
        return nullptr;
    auto move = [&](size_t offset, size_t size) {
        return !size || tryMoveLoadedPages(code.subspan(offset, size), static_cast<uint8_t*>(target) + offset);
    };
    bool isMoved = move(0, executableSize)
        ? move(executableSize, code.size() - executableSize)
        : !mayRunWhereLoaded && tryMoveLoadedCodeForGood(code, header, static_cast<uint8_t*>(target));
    if (isMoved)
        return target;
    munmap(target, code.size());
    return nullptr;
}
#endif

#elif OS(WINDOWS)

static size_t allocationGranularity()
{
    SYSTEM_INFO info;
    GetSystemInfo(&info);
    return info.dwAllocationGranularity;
}

static void* mapCode(intptr_t descriptor, int64_t fileOffset, size_t size, size_t executableSize)
{
    HANDLE file = ReOpenFile(reinterpret_cast<HANDLE>(descriptor), GENERIC_READ | GENERIC_EXECUTE, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, 0);
    if (file == INVALID_HANDLE_VALUE)
        return nullptr;
    HANDLE mapping = CreateFileMappingW(file, nullptr, PAGE_EXECUTE_WRITECOPY, 0, 0, nullptr);
    CloseHandle(file);
    if (!mapping)
        return nullptr;
    uint64_t start = static_cast<uint64_t>(fileOffset) & ~static_cast<uint64_t>(allocationGranularity() - 1);
    size_t skipped = static_cast<uint64_t>(fileOffset) - start;
    void* view = MapViewOfFile(mapping, FILE_MAP_COPY | FILE_MAP_EXECUTE, static_cast<DWORD>(start >> 32), static_cast<DWORD>(start), size + skipped);
    CloseHandle(mapping);
    if (!view)
        return nullptr;
    DWORD previousProtection;
    if (!VirtualProtect(view, executableSize + skipped, PAGE_EXECUTE_READ, &previousProtection)
        || (size > executableSize && !VirtualProtect(static_cast<uint8_t*>(view) + skipped + executableSize, size - executableSize, PAGE_READONLY, &previousProtection))) {
        UnmapViewOfFile(view);
        return nullptr;
    }
    return static_cast<uint8_t*>(view) + skipped;
}

#endif

static constexpr bool isOnPageBoundaries(uint64_t position, size_t codeOffset, size_t imageSize, size_t pageSize)
{
    return !(position % pageSize) && !(codeOffset % pageSize) && !(imageSize % pageSize);
}
static_assert(isOnPageBoundaries(3 * AOT::imagePageSize, AOT::imagePageSize, 5 * AOT::imagePageSize, CeilingOnPageSize));

#if !OS(LINUX)
static const void* protectLoadedSection(std::span<const uint8_t> executableCode)
{
#if OS(FREEBSD)
    if (mprotect(const_cast<uint8_t*>(executableCode.data()), executableCode.size(), PROT_READ | PROT_EXEC))
        return nullptr;
#elif OS(WINDOWS)
    void* code = const_cast<uint8_t*>(executableCode.data());
    MEMORY_BASIC_INFORMATION region;
    if (VirtualQuery(code, &region, sizeof(region)) && region.Protect == PAGE_EXECUTE_READ && static_cast<uint8_t*>(region.BaseAddress) + region.RegionSize >= executableCode.data() + executableCode.size())
        return code;
    DWORD previousProtection;
    if (!VirtualProtect(code, executableCode.size(), PAGE_EXECUTE_READ, &previousProtection))
        return nullptr;
    FlushInstructionCache(GetCurrentProcess(), code, executableCode.size());
#endif
    return executableCode.data();
}
#endif

namespace {

struct SegmentOfExecutable {
    uint64_t sizeFromAddress;
    bool mayBeWritten;
    bool mayBeExecuted;
    int64_t offsetInFile { 0 };
    bool isWhereItWasLinked { false };
};

} // anonymous namespace

#if OS(LINUX) || OS(FREEBSD)

static constexpr bool dataHasSegmentsOfItsOwn = true;

const ProgramHeader* LoadedObject::findSegment(uintptr_t address) const
{
    for (const ProgramHeader& header : programHeaders) {
        uintptr_t start = loadBias + header.p_vaddr;
        if (header.p_type == PT_LOAD && address >= start && address - start < header.p_filesz)
            return &header;
    }
    return nullptr;
}

int LoadedObjectSearch::visit(const LoadedObject& object)
{
    if (!object.findSegment(m_address))
        return 0;
    m_found = object;
    return 1;
}

const LoadedObject& loadedExecutable()
{
    static const LoadedObject executable = [] {
        static constexpr uint8_t byteInEngine { };
        LoadedObjectSearch search(reinterpret_cast<uintptr_t>(&byteInEngine));
        dl_iterate_phdr([](struct dl_phdr_info* object, size_t, void* data) {
            size_t numberOfHeaders = object->dlpi_phdr ? object->dlpi_phnum : 0;
            return static_cast<LoadedObjectSearch*>(data)->visit({ object->dlpi_addr, { object->dlpi_phdr, numberOfHeaders } });
        }, &search);
        return search.found().value_or(LoadedObject { });
    }();
    return executable;
}

static std::optional<SegmentOfExecutable> findSegmentOfExecutable(const uint8_t* address)
{
    const LoadedObject& executable = loadedExecutable();
    const ProgramHeader* segment = executable.findSegment(reinterpret_cast<uintptr_t>(address));
    if (!segment)
        return std::nullopt;
    uint64_t offsetInSegment = reinterpret_cast<uintptr_t>(address) - (executable.loadBias + segment->p_vaddr);
    return SegmentOfExecutable { segment->p_filesz - offsetInSegment, !!(segment->p_flags & PF_W), !!(segment->p_flags & PF_X), static_cast<int64_t>(segment->p_offset + offsetInSegment), !executable.loadBias };
}

#elif OS(DARWIN)

static constexpr bool dataHasSegmentsOfItsOwn = false;

static std::optional<SegmentOfExecutable> findSegmentOfExecutable(const uint8_t* address)
{
    const mach_header_64* executable = _NSGetMachExecuteHeader();
    if (!executable || executable->magic != MH_MAGIC_64)
        return std::nullopt;
    auto findSegment = [&](auto&& isWanted) -> const segment_command_64* {
        auto* command = reinterpret_cast<const uint8_t*>(executable + 1);
        for (uint32_t index = 0; index < executable->ncmds; ++index) {
            auto* segment = reinterpret_cast<const segment_command_64*>(command);
            if (segment->cmd == LC_SEGMENT_64 && isWanted(*segment))
                return segment;
            command += segment->cmdsize;
        }
        return nullptr;
    };
    auto* segmentOfHeader = findSegment([](const segment_command_64& candidate) { return !candidate.fileoff && candidate.filesize; });
    if (!segmentOfHeader)
        return std::nullopt;
    uintptr_t position = reinterpret_cast<uintptr_t>(address) - (reinterpret_cast<uintptr_t>(executable) - segmentOfHeader->vmaddr);
    auto* segment = findSegment([&](const segment_command_64& candidate) { return position >= candidate.vmaddr && position - candidate.vmaddr < candidate.filesize; });
    if (!segment)
        return std::nullopt;
    return SegmentOfExecutable { segment->filesize - (position - segment->vmaddr), !!((segment->initprot | segment->maxprot) & VM_PROT_WRITE), !!(segment->initprot & VM_PROT_EXECUTE) };
}

#elif OS(WINDOWS)

static constexpr bool dataHasSegmentsOfItsOwn = false;

static std::optional<SegmentOfExecutable> findSegmentOfExecutable(const uint8_t* address)
{
    auto* executable = reinterpret_cast<const uint8_t*>(GetModuleHandleW(nullptr));
    if (!executable)
        return std::nullopt;
    auto* headers = reinterpret_cast<const IMAGE_NT_HEADERS*>(executable + reinterpret_cast<const IMAGE_DOS_HEADER*>(executable)->e_lfanew);
    const IMAGE_SECTION_HEADER* sections = IMAGE_FIRST_SECTION(headers);
    for (unsigned index = 0; index < headers->FileHeader.NumberOfSections; ++index) {
        const IMAGE_SECTION_HEADER& section = sections[index];
        const uint8_t* start = executable + section.VirtualAddress;
        if (address < start || static_cast<uint64_t>(address - start) >= section.Misc.VirtualSize)
            continue;
        return SegmentOfExecutable { section.Misc.VirtualSize - static_cast<uint64_t>(address - start), !!(section.Characteristics & IMAGE_SCN_MEM_WRITE), !!(section.Characteristics & IMAGE_SCN_MEM_EXECUTE) };
    }
    return std::nullopt;
}

#endif

#if OS(LINUX) || OS(FREEBSD)
static int openExecutable(const Invocable<bool(int)> auto& isWanted)
{
    auto closeUnlessWanted = [&](int& descriptor) {
        if (descriptor >= 0 && !isWanted(descriptor)) {
            close(descriptor);
            descriptor = -1;
        }
    };
    int descriptor = open("/proc/self/exe", O_RDONLY | O_CLOEXEC);
    closeUnlessWanted(descriptor);
#if OS(LINUX)
    if (descriptor < 0) {
        if (auto* path = std::bit_cast<const char*>(getauxval(AT_EXECFN)))
            descriptor = open(path, O_RDONLY | O_CLOEXEC);
        closeUnlessWanted(descriptor);
    }
#endif
    return descriptor;
}

static int openExecutableAt(std::span<const uint8_t> bytes, int64_t offsetInFile)
{
    return openExecutable([&](int descriptor) {
        std::array<uint8_t, offsetof(ImageHeader, codeSize) + sizeof(ImageHeader::codeSize)> header;
        return pread(descriptor, header.data(), header.size(), offsetInFile) == static_cast<ssize_t>(header.size()) && !memcmp(header.data(), bytes.data(), header.size());
    });
}

int openExecutableContaining(const Image& image)
{
    const std::optional<Image::PlaceInExecutable>& place = image.placeInExecutable();
    if (!place)
        return -1;
    return openExecutable([&](int descriptor) {
        struct stat status;
        return !fstat(descriptor, &status) && static_cast<uint64_t>(status.st_dev) == place->device && static_cast<uint64_t>(status.st_ino) == place->inode;
    });
}
#endif

static bool removeWriteAccessFromLoadedSection(std::span<const uint8_t> image)
{
#if OS(LINUX) || OS(FREEBSD)
    if (std::optional<SegmentOfExecutable> segment = findSegmentOfExecutable(image.data()); segment && !segment->mayBeWritten)
        return true;
    return !mprotect(const_cast<uint8_t*>(image.data()), image.size(), PROT_READ);
#else
    UNUSED_PARAM(image);
    return true;
#endif
}

static bool liesInOneSegmentOfExecutable(std::span<const uint8_t> range, bool isExecuted)
{
    if (range.empty())
        return !isExecuted;
    std::optional<SegmentOfExecutable> segment = findSegmentOfExecutable(range.data());
    if (!segment || range.size() > segment->sizeFromAddress || segment->mayBeWritten)
        return false;
    return segment->mayBeExecuted == isExecuted || (!isExecuted && !dataHasSegmentsOfItsOwn);
}

static bool isLoadedAsItsHeaderSays(std::span<const uint8_t> bytes, const ImageHeader& header)
{
#if (OS(LINUX) || OS(FREEBSD)) && !defined(BUN_HARDENED)
    if (std::optional<SegmentOfExecutable> segment = findSegmentOfExecutable(bytes.data()); segment && header.size <= segment->sizeFromAddress && !segment->mayBeExecuted)
        return true;
#endif
    size_t endOfExecutedPart = header.codeOffset + header.executableSize;
    return liesInOneSegmentOfExecutable(bytes.first(header.codeOffset), false)
        && liesInOneSegmentOfExecutable(bytes.subspan(header.codeOffset, header.executableSize), true)
        && liesInOneSegmentOfExecutable(bytes.subspan(endOfExecutedPart, header.size - endOfExecutedPart), false);
}

#if ENABLE(BRANCH_TARGET_IDENTIFICATION)
static void enableBTIOnLoadedCode(std::span<const uint8_t> executableCode, const std::optional<Image::PositionInFile>& position, size_t codeOffset)
{
    auto* code = const_cast<uint8_t*>(executableCode.data());
    const int protection = protectionForCodeWithBTI();
    // An inherited seccomp filter may refuse mprotect() with PROT_EXEC. Where it refuses mmap() too, the code runs without BTI.
    if (protection != (PROT_READ | PROT_EXEC) && mprotect(code, executableCode.size(), protection) && position)
        (void)mmap(code, executableCode.size(), protection, MAP_PRIVATE | MAP_FIXED, static_cast<int>(position->descriptor), position->offset + codeOffset);
}
#elif OS(LINUX) || OS(FREEBSD)
static void enableBTIOnLoadedCode(std::span<const uint8_t>, const std::optional<Image::PositionInFile>&, size_t) { }
#endif

static const void* mapCodeOfImage(std::span<const uint8_t> bytes, std::optional<ImageFile> file, const std::optional<Image::PositionInFile>& position, const ImageHeader& header, Wire::ImageVerdict& refusal)
{
    UNUSED_PARAM(position);
    refusal = Wire::ImageVerdict::CannotMapCode;
    size_t size = header.size - header.codeOffset;
    size_t executableSize = header.executableSize;
    std::span<const uint8_t> code = bytes.subspan(header.codeOffset, size);
    if (file)
        return mapCode(file->descriptor, file->offset + header.codeOffset, size, executableSize);
#if OS(LINUX) || OS(FREEBSD)
    std::optional<SegmentOfExecutable> segment = findSegmentOfExecutable(code.data());
    bool isLoadedExecutable = segment && segment->mayBeExecuted;
    bool positionMatchesSegment = position && segment && segment->offsetInFile == position->offset + static_cast<int64_t>(header.codeOffset);
#if OS(LINUX)
    if (isLoadedExecutable && isAddressRandomizationDisabled()) {
        enableBTIOnLoadedCode(code.first(executableSize), positionMatchesSegment ? position : std::nullopt, header.codeOffset);
        return code.data();
    }
#endif
    if (position && !positionMatchesSegment) {
        refusal = Wire::ImageVerdict::OutsideItsSegments;
        return nullptr;
    }
    void* mapping = nullptr;
    if (position)
        mapping = mapCode(position->descriptor, position->offset + header.codeOffset, size, executableSize);
#if OS(LINUX) && !defined(BUN_REFUSES_EXECUTE_ONLY_START)
    if (!mapping && isLoadedExecutable) {
        enableBTIOnLoadedCode(code.first(executableSize), position, header.codeOffset);
        mapping = moveLoadedCode(code, header, !segment->isWhereItWasLinked);
    }
#endif
    if (mapping) {
#if defined(BUN_HARDENED)
        if (isLoadedExecutable)
            OSAllocator::protect(const_cast<uint8_t*>(code.data()), code.size(), true, false);
#else
        if (isLoadedExecutable)
            mprotect(const_cast<uint8_t*>(code.data()), code.size(), PROT_READ);
#endif
        return mapping;
    }
#if OS(LINUX)
    if (isLoadedExecutable && segment->isWhereItWasLinked) {
        refusal = Wire::ImageVerdict::CodeAtFixedAddress;
        return nullptr;
    }
#endif
    if (isLoadedExecutable) {
        enableBTIOnLoadedCode(code.first(executableSize), position, header.codeOffset);
        return code.data();
    }
#endif
#if OS(LINUX)
    return nullptr;
#else
    return protectLoadedSection(code.first(executableSize));
#endif
}

#if OS(DARWIN)
bool mapPrivateCloneOfImagePages(const Image& image, std::span<const uint8_t> pages, void* target)
{
    RELEASE_ASSERT(!(pages.size() % pageSize()) && !(reinterpret_cast<uintptr_t>(target) % pageSize()));
    RELEASE_ASSERT(pages.data() >= image.bytes().data() && pages.data() + pages.size() <= image.bytes().data() + image.bytes().size());
    if (reinterpret_cast<uintptr_t>(pages.data()) % pageSize())
        return false;
    mach_vm_address_t address = reinterpret_cast<mach_vm_address_t>(target);
    vm_prot_t currentProtection;
    vm_prot_t maxProtection;
    kern_return_t result = mach_vm_remap(mach_task_self(), &address, pages.size(), 0, VM_FLAGS_FIXED | VM_FLAGS_OVERWRITE, mach_task_self(),
        reinterpret_cast<mach_vm_address_t>(pages.data()), true, &currentProtection, &maxProtection, VM_INHERIT_COPY);
    if (result != KERN_SUCCESS)
        return false;
    RELEASE_ASSERT(mach_vm_protect(mach_task_self(), address, pages.size(), true, VM_PROT_READ | VM_PROT_WRITE | VM_PROT_COPY) == KERN_SUCCESS);
    RELEASE_ASSERT(mach_vm_protect(mach_task_self(), address, pages.size(), false, VM_PROT_READ) == KERN_SUCCESS);
    return true;
}
#endif

#if OS(LINUX)
bool mapPrivateCloneOfImagePages(const Image& image, std::span<const uint8_t> pages, void* target)
{
    RELEASE_ASSERT(!(pages.size() % pageSize()) && !(reinterpret_cast<uintptr_t>(target) % pageSize()));
    RELEASE_ASSERT(pages.data() >= image.bytes().data() && pages.data() + pages.size() <= image.bytes().data() + image.bytes().size());
    const std::optional<Image::PlaceInExecutable>& place = image.placeInExecutable();
    if (!place)
        return false;
    int64_t offsetInFile = place->offset + (pages.data() - image.bytes().data());
    if (offsetInFile % static_cast<int64_t>(pageSize()))
        return false;
    int descriptor = openExecutableContaining(image);
    if (descriptor < 0)
        return false;
    bool isMapped = mmap(target, pages.size(), PROT_READ, MAP_PRIVATE | MAP_FIXED, descriptor, offsetInFile) == target;
    close(descriptor);
    return isMapped;
}
#endif

static void unblockAccessFaults()
{
#if OS(DARWIN) || OS(LINUX) || OS(FREEBSD)
    sigset_t accessFaults;
    sigemptyset(&accessFaults);
    sigaddset(&accessFaults, SIGSEGV);
    sigaddset(&accessFaults, SIGBUS);
    pthread_sigmask(SIG_UNBLOCK, &accessFaults, nullptr);
#endif
}

#if OS(LINUX) && !defined(BUN_HARDENED)
static void moveCodeToAnonymousMemory(const Image& image)
{
    const ImageHeader& header = image.header();
    std::span<uint8_t> code { const_cast<uint8_t*>(image.code().data()), static_cast<size_t>(header.size - header.codeOffset) };
    Vector<uint8_t> kept(code);
    RELEASE_ASSERT(mmap(code.data(), code.size(), protectionForCodeWithBTI(), MAP_SHARED | MAP_ANONYMOUS | MAP_FIXED, -1, 0) == code.data());
    void* window = mremap(code.data(), 0, code.size(), MREMAP_MAYMOVE);
    RELEASE_ASSERT(window != MAP_FAILED && !mprotect(window, code.size(), PROT_READ | PROT_WRITE));
    memcpySpan(std::span { static_cast<uint8_t*>(window), code.size() }, kept.span());
    munmap(window, code.size());
    RELEASE_ASSERT(!mprotect(code.data() + header.executableSize, code.size() - header.executableSize, PROT_READ));
    __builtin___clear_cache(byteCast<char>(code.data()), byteCast<char>(code.data()) + header.executableSize);
}
#endif

static void didPublishImage(const Image& image)
{
#if ENABLE(WEBASSEMBLY_OMGJIT)
    Wasm::CodeInImage::addImage(image.section<uint8_t>(ImageSection::WebAssemblyDirectory), image.webAssemblyCode());
#else
    UNUSED_PARAM(image);
#endif
    unblockAccessFaults();
    activateSignalHandlersFor(Signal::AccessFault);
#if OS(LINUX) && !defined(BUN_HARDENED)
    if (Options::useAOTPerfMap()) [[unlikely]] {
        moveCodeToAnonymousMemory(image);
        writePerfMap(image);
    }
#endif
}

#if OS(LINUX) && defined(BUN_REFUSES_EXECUTE_ONLY_START)
extern "C" __attribute__((used, retain)) const char JSC__AOT__startsOnlyWhereItsFileCanBeRead[] = "execute-only start: nothing moves the code that the loader mapped";
#endif

#if ENABLE(RETURN_ADDRESS_SIGNING)
extern "C" __attribute__((used, retain)) const char JSC__AOT__savesSignedReturnAddresses[] = "return addresses: what a compiled program saves of them is signed";
#endif

#if ENABLE(BRANCH_TARGET_IDENTIFICATION)
extern "C" __attribute__((used, retain)) const char JSC__AOT__usesBranchTargetIdentification[] = "indirect branches: their targets in a compiled program start with BTI, and its code is mapped with PROT_BTI";
#endif

#if OS(LINUX) || OS(WINDOWS)
static void readAheadOfStart(std::span<const uint8_t> bytes, const ImageHeader& header)
{
#if OS(LINUX)
    static constexpr size_t sizeOfRequest = 128 * KB;
    auto request = [](std::span<const uint8_t> range) {
        uintptr_t end = std::bit_cast<uintptr_t>(range.data()) + range.size();
        for (uintptr_t start = WTF::roundDownToMultipleOf(WTF::pageSize(), std::bit_cast<uintptr_t>(range.data())); start < end; start += sizeOfRequest)
            madvise(std::bit_cast<void*>(start), std::min<size_t>(sizeOfRequest, end - start), MADV_WILLNEED);
    };
#else
    Vector<WIN32_MEMORY_RANGE_ENTRY, 8> ranges;
    auto request = [&](std::span<const uint8_t> range) {
        if (!range.empty())
            ranges.append(WIN32_MEMORY_RANGE_ENTRY { const_cast<uint8_t*>(range.data()), range.size() });
    };
#endif
    request(bytes.subspan(header.codeOffset, std::min<uint64_t>(header.sizeOfCodeOfStart, header.executableSize)));
    for (ImageSection section : { ImageSection::ProgramTables, ImageSection::StringHeaders, ImageSection::ClosureWords, ImageSection::RegExps, ImageSection::RegExpHashes, ImageSection::Identifiers }) {
        const ImageSectionRange& range = header.sections[static_cast<size_t>(section)];
        request(bytes.subspan(range.offset, range.size));
    }
#if OS(WINDOWS)
    if (!ranges.isEmpty())
        PrefetchVirtualMemory(GetCurrentProcess(), ranges.size(), ranges.mutableSpan().data(), 0);
#endif
}
#endif

Wire::ImageVerdict useImage(std::span<const uint8_t> bytes, std::optional<ImageFile> file, const std::array<uint8_t, 16>& identity)
{
    using Wire::ImageVerdict;

    if (!Options::useAOT())
        return ImageVerdict::CompiledCodeDisabled;
    static Lock lock;
    Locker locker { lock };
    if (const Image* image = Image::find(bytes)) {
        Image::setCurrentOfThread(image);
        return ImageVerdict::Accepted;
    }
    if (ImageVerdict verdict = Image::check(bytes, identity); verdict != ImageVerdict::Accepted)
        return verdict;

    auto& header = *reinterpret_cast<const ImageHeader*>(bytes.data());
    uint64_t position = file ? static_cast<uint64_t>(file->offset) : reinterpret_cast<uintptr_t>(bytes.data());
    if (!isOnPageBoundaries(position, header.codeOffset, header.size, WTF::pageSize()))
        return ImageVerdict::Misaligned;
    if (!file && !isLoadedAsItsHeaderSays(bytes, header))
        return ImageVerdict::OutsideItsSegments;
#if OS(LINUX)
    if (header.sizeOfCodeOfStart)
        readAheadOfStart(bytes, header);
#elif OS(WINDOWS)
    readAheadOfStart(bytes, header);
#endif
    if (header.sections[static_cast<size_t>(ImageSection::FaultSites)].size && !tryReserveLowPages())
        return ImageVerdict::LowPagesAccessible;

    if (!relocateLoadedImage(bytes.first(header.size)))
        return ImageVerdict::CannotMapCode;
    if (!removeWriteAccessFromLoadedSection(bytes.first(header.size)))
        return ImageVerdict::CannotMapCode;
    std::optional<Image::PositionInFile> positionInFile;
#if OS(LINUX) || OS(FREEBSD)
    if (std::optional<SegmentOfExecutable> segment = file ? std::nullopt : findSegmentOfExecutable(bytes.data())) {
        if (int descriptor = openExecutableAt(bytes, segment->offsetInFile); descriptor >= 0)
            positionInFile = Image::PositionInFile { descriptor, segment->offsetInFile };
    }
    auto closeExecutable = makeScopeExit([&] {
        if (positionInFile)
            close(positionInFile->descriptor);
    });
#endif
#if OS(LINUX) && defined(BUN_REFUSES_EXECUTE_ONLY_START)
    if (!file && !positionInFile)
        return ImageVerdict::CannotReadExecutable;
#endif
    ImageVerdict refusal;
    const void* code = mapCodeOfImage(bytes, file, positionInFile, header, refusal);
    if (!code)
        return refusal;
    std::unique_ptr<Image> image = Image::create(bytes, static_cast<const uint8_t*>(code));
#if OS(LINUX) || OS(FREEBSD)
    if (file)
        image->setPositionOfCodeInFile(Image::PositionInFile { static_cast<int>(file->descriptor), file->offset + static_cast<int64_t>(header.codeOffset) });
    else if (struct stat status; positionInFile && !fstat(positionInFile->descriptor, &status))
        image->setPlaceInExecutable({ positionInFile->offset, static_cast<uint64_t>(status.st_dev), static_cast<uint64_t>(status.st_ino) });
#endif
    Image::publish(WTF::move(image));
    didPublishImage(*Image::current());
    return ImageVerdict::Accepted;
}

} } // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#else // ENABLE(AOT)

namespace JSC { namespace AOT {

Wire::ImageVerdict useImage(std::span<const uint8_t>, std::optional<ImageFile>, const std::array<uint8_t, 16>&)
{
    return Wire::ImageVerdict::Unsupported;
}

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
