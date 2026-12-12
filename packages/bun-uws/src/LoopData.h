/*
 * Authored by Alex Hultman, 2018-2020.
 * Intellectual property of third-party.

 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at

 *     http://www.apache.org/licenses/LICENSE-2.0

 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

#ifndef UWS_LOOPDATA_H
#define UWS_LOOPDATA_H

#include <cstdint>
#include <cstdio>
#include <ctime>
#include <map>
#include <memory>
#include <utility>

#include <wtf/Assertions.h>

#include "PeerString.h"
#include "bun-usockets/src/internal/internal.h"
// clang-format off

/* src/uws_sys/WebSocket.rs */
struct SharedDeflate;
extern "C" SharedDeflate *Bun__SharedDeflate__create();
extern "C" void Bun__SharedDeflate__destroy(SharedDeflate *);

struct us_socket_t;

namespace uWS {

struct Loop;

struct alignas(16) LoopData {
    friend struct Loop;
private:
    /* Called with their key, before and after an iteration */
    std::map<const void *, void (*)(const void *)> tickHandlers;

    /* Cork data: two independent slots so a nested cork (e.g. a resumed async
     * request writing while the outer request is still corked) doesn't force
     * the outer socket down the uncorked slow path. cork() grabs whichever
     * slot is free; uncork() releases the slot you're in. No ordering. */
    struct CorkBufferDeleter {
        void operator()(char *buffer) const { us_free(buffer); }
    };
    static std::unique_ptr<char[], CorkBufferDeleter> allocateCorkBuffer() {
        char *buffer = (char *) us_malloc_bytes(CORK_BUFFER_SIZE);
        if (!buffer) Bun__outOfMemory();
        return std::unique_ptr<char[], CorkBufferDeleter>(buffer);
    }
    struct CorkSlot {
        std::unique_ptr<char[], CorkBufferDeleter> buffer;
        void *socket = nullptr;
        unsigned int offset = 0;
        unsigned int ssl : 1 = 0;
    };

    CorkSlot corkSlots[2];

    /* 1 = slot 1 was touched most recently, 0 = slot 0. Used to pick the LRU
     * victim when both slots have data and we must force-uncork one. */
    unsigned int lastTouchedSlot1 : 1 = 0;

public:
    /* INVALID_CORK_SLOT means "not corked with us". */
    static constexpr int INVALID_CORK_SLOT = -1;

    LoopData() {
        corkSlots[0].buffer = allocateCorkBuffer();
        corkSlots[1].buffer = allocateCorkBuffer();
    }

    /* Returns the slot index this socket is corked in, or INVALID_CORK_SLOT. */
    int findCorkSlot(void *socket) {
        if (corkSlots[0].socket == socket) return 0;
        if (corkSlots[1].socket == socket) return 1;
        return INVALID_CORK_SLOT;
    }

    /* Returns a slot we can borrow: prefers a free slot, falls back to a
     * borrowed-but-unwritten slot (offset == 0) that we can steal without
     * flushing. Returns INVALID_CORK_SLOT only if both slots hold data. */
    int findBorrowableCorkSlot() {
        if (corkSlots[0].socket == nullptr) return 0;
        if (corkSlots[1].socket == nullptr) return 1;
        if (corkSlots[0].offset == 0) return 0;
        if (corkSlots[1].offset == 0) return 1;
        return INVALID_CORK_SLOT;
    }

    /* Borrow a slot for this socket. Returns the slot index, or
     * INVALID_CORK_SLOT if both slots have data that must be flushed. */
    int acquireCorkSlot(void *socket, bool ssl) {
        int slot = findBorrowableCorkSlot();
        if (slot != INVALID_CORK_SLOT) {
            corkSlots[slot].socket = socket;
            corkSlots[slot].ssl = ssl;
            corkSlots[slot].offset = 0;
            lastTouchedSlot1 = (slot == 1);
        }
        return slot;
    }

    /* Mark a slot as recently used. Call when writing into it so LRU eviction
     * picks the other slot. */
    void touchCorkSlot(int slot) {
        lastTouchedSlot1 = (slot == 1);
    }

    /* Returns the least-recently-used slot index for force-uncork eviction. */
    int getLRUCorkSlot() {
        return lastTouchedSlot1 ? 0 : 1;
    }

    /* Release a slot. */
    void releaseCorkSlot(int slot) {
        ASSERT(slot == 0 || slot == 1);
        corkSlots[slot].socket = nullptr;
        corkSlots[slot].offset = 0;
    }

    CorkSlot *getCorkSlot(int slot) {
        ASSERT(slot == 0 || slot == 1);
        return &corkSlots[slot];
    }

    bool canCork() {
        return findBorrowableCorkSlot() != INVALID_CORK_SLOT;
    }

    /* Remove this socket from any cork slot it occupies. Must be called from
     * socket close/destroy paths to avoid leaving a dangling pointer that the
     * drain loop would later dereference. */
    void unborrowCorkSlot(void *socket) {
        if (corkSlots[0].socket == socket) { corkSlots[0].socket = nullptr; corkSlots[0].offset = 0; }
        if (corkSlots[1].socket == socket) { corkSlots[1].socket = nullptr; corkSlots[1].offset = 0; }
    }

    /* Legacy accessor for drain loops: returns any corked socket (slot 0 first)
     * so the caller can uncork it. Returns nullptr if both slots are empty. */
    void *getAnyCorkedSocket(bool *outSsl) {
        if (corkSlots[0].socket) { *outSsl = corkSlots[0].ssl; return corkSlots[0].socket; }
        if (corkSlots[1].socket) { *outSsl = corkSlots[1].ssl; return corkSlots[1].socket; }
        return nullptr;
    }

    /* The value of the `Date` header for a response that this turn of `loop` writes. Nothing keeps the text current
     * for a loop that writes none: the first response of a turn that finds it a second old formats it again. */
    std::string_view dateHeader(struct us_loop_t *loop) {
        /* tick_ns is -1 in a turn that has not read the clock yet, which is past every time as unsigned. */
        if ((uint64_t) loop->data.tick_ns >= dateDueNs) [[unlikely]] {
            refreshDate(loop);
        }
        return {date, 29};
    }

private:
    [[gnu::noinline, gnu::cold]] void refreshDate(struct us_loop_t *loop) {
        uint64_t now = (uint64_t) loop->data.tick_ns;
        if (loop->data.tick_ns < 0) {
            now = us_internal_monotonic_ns();
            loop->data.tick_ns = (long long) now;
            if (now < dateDueNs) {
                return;
            }
        }
        struct timespec wall;
#ifdef _WIN32
        timespec_get(&wall, TIME_UTC);
#else
        clock_gettime(CLOCK_REALTIME, &wall);
#endif
        /* `now` is no later than `wall`, so this is no later than the start of the next second. */
        dateDueNs = now + (uint64_t) (1000000000 - wall.tv_nsec);
        /* Not <: the wall clock can step back. */
        if (std::exchange(dateSecond, wall.tv_sec) == wall.tv_sec) {
            return;
        }
        struct tm tstruct = {};
#ifdef _WIN32
        gmtime_s(&tstruct, &wall.tv_sec);
#else
        gmtime_r(&wall.tv_sec, &tstruct);
#endif
        static const char wday_name[][4] = {
            "Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"
        };
        static const char mon_name[][4] = {
            "Jan", "Feb", "Mar", "Apr", "May", "Jun",
            "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"
        };
        snprintf(date, 32, "%.3s, %.2u %.3s %.4u %.2u:%.2u:%.2u GMT",
            wday_name[tstruct.tm_wday],
            tstruct.tm_mday % 99,
            mon_name[tstruct.tm_mon],
            (1900 + tstruct.tm_year) % 9999,
            tstruct.tm_hour % 99,
            tstruct.tm_min % 99,
            tstruct.tm_sec % 99);
    }

    char date[32];
    time_t dateSecond = -1;
    /* The tick_ns from which `date` is a second behind. 0 until the first format. */
    uint64_t dateDueNs = 0;

public:
    /* Good 16k for SSL perf. */
    static constexpr unsigned int CORK_BUFFER_SIZE = 128 * 1024;
    /* A longer write is not copied into the cork buffer: it goes out behind it in one vectored write. */
    static constexpr unsigned int CORK_COPY_MAX = 16 * 1024;

    struct DestroySharedDeflate {
        void operator()(SharedDeflate *shared) const { Bun__SharedDeflate__destroy(shared); }
    };
    std::unique_ptr<SharedDeflate, DestroySharedDeflate> sharedDeflate;
};

}

#endif // UWS_LOOPDATA_H
