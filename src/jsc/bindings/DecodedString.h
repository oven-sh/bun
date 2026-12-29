#pragma once

#include "root.h"
#include "BunClientData.h"

namespace Bun {

// Counting smaller strings, or all of the bytes, costs CPU for little memory.
constexpr size_t largestUncountedString = 64;
constexpr size_t stringBytesPerCountedByte = 4;
static_assert(largestUncountedString == 64, "mirrored in src/jsc/bindgen.rs");

// JSC does not count the characters of a new string of up to 256 bytes towards the next collection.
ALWAYS_INLINE JSC::JSString* didDecodeString(JSC::VM& vm, JSC::JSString* string)
{
    size_t length = string->length();
    size_t size = string->is8Bit() ? length : length * sizeof(char16_t);
    if (size <= largestUncountedString || JSC::Heap::shouldReportExtraMemory(size))
        return string;
    size_t& unreported = WebCore::clientData(vm)->unreportedStringBytes;
    unreported += size / stringBytesPerCountedByte;
    if (unreported >= JSC::MarkedBlock::blockSize) [[unlikely]]
        vm.heap.reportExtraMemoryAllocated(string, std::exchange(unreported, 0));
    return string;
}

ALWAYS_INLINE JSC::JSString* jsDecodedString(JSC::VM& vm, WTF::String&& string)
{
    return didDecodeString(vm, JSC::jsString(vm, string.releaseImpl()));
}

}
