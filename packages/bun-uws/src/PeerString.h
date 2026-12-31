#ifndef UWS_PEERSTRING_H
#define UWS_PEERSTRING_H

#include "libusockets.h"
#include <cstdint>
#include <string>

extern "C" void __attribute__((__noreturn__)) Bun__outOfMemory(void);

namespace uWS {

/* Characters that a peer chooses, see us_malloc_bytes. (Up to 15 of them lie in the string itself, wherever that is.) */
#if defined(BUN_HARDENED_MALLOC) && !defined(LIBUS_ASAN)
template <typename T>
struct BytesAllocator {
    using value_type = T;
    BytesAllocator() = default;
    template <typename U> BytesAllocator(const BytesAllocator<U> &) {}
    T *allocate(size_t n) {
        void *block = n > SIZE_MAX / sizeof(T) ? nullptr : us_malloc_bytes(n * sizeof(T));
        if (!block) Bun__outOfMemory();
        return (T *) block;
    }
    void deallocate(T *block, size_t) { us_free(block); }
    template <typename U> bool operator==(const BytesAllocator<U> &) const { return true; }
};
using PeerString = std::basic_string<char, std::char_traits<char>, BytesAllocator<char>>;
#else
using PeerString = std::string;
#endif

}

#endif // UWS_PEERSTRING_H
