#pragma once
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

#ifndef UWS_LOOP_H
#define UWS_LOOP_H

/* The loop is lazily created per-thread */

#include "LoopData.h"
#include <cerrno>
#include <libusockets.h>
#include "AsyncSocket.h"

extern "C" void __attribute__((__noreturn__)) Bun__panic(const char *message, size_t length);
#ifndef _WIN32
extern "C" void __attribute__((__noreturn__)) Bun__loopInitFailed(int err);
#endif

namespace uWS {
struct Loop {
private:
    static void preCb(us_loop_t *loop) {
        LoopData *loopData = (LoopData *) us_loop_ext(loop);

        for (LoopData::Read *read = loopData->reading; read && !read->isHeld; read = read->outer) {
            read->isHeld = true;
            read->hold(read->socket);
        }

        postCb(loop);

        /* Drain any leftover corks. Two slots max. */
        for (int i = 0; i < 2; i++) {
            bool ssl;
            void *corkedSocket = loopData->getAnyCorkedSocket(&ssl);
            if (!corkedSocket) break;
            if (ssl) {
                ((uWS::AsyncSocket<true> *) corkedSocket)->uncork();
            } else {
                ((uWS::AsyncSocket<false> *) corkedSocket)->uncork();
            }
        }
    }

    static void postCb(us_loop_t *loop) {
        LoopData *loopData = (LoopData *) us_loop_ext(loop);

        for (auto [key, handler] : loopData->tickHandlers) {
            handler(key);
        }
    }

    Loop() = delete;
    ~Loop() = default;

    Loop *init() {
        new (us_loop_ext((us_loop_t *) this)) LoopData;
        return this;
    }

    static Loop *create() {
        Loop *loop = (Loop *) us_create_loop(preCb, postCb, sizeof(LoopData));
        if (!loop) {
            /* The per-thread loop is not recoverable; every caller of get()
             * dereferences it. Only Bun.spawnSync's isolated loop (created
             * through the Rust uws::Loop::create) surfaces this as an error. */
#ifndef _WIN32
            Bun__loopInitFailed(errno);
#else
            static const char msg[] = "failed to create the event loop";
            Bun__panic(msg, sizeof(msg) - 1);
#endif
        }
        return loop->init();
    }

    static Loop *&getLazyLoop() {
        static thread_local Loop *lazyLoop = nullptr;
        return lazyLoop;
    }

public:
    /* Lazily initializes a per-thread loop and returns it. */
    static Loop *get() {
        if (!getLazyLoop()) {
            getLazyLoop() = create();
        }

        return getLazyLoop();
    }

    /* Like get(), but null with errno set if the loop cannot be created. */
    static Loop *tryGet() {
        if (!getLazyLoop()) {
            Loop *loop = (Loop *) us_create_loop(preCb, postCb, sizeof(LoopData));
            if (!loop) {
                return nullptr;
            }
            getLazyLoop() = loop->init();
        }

        return getLazyLoop();
    }

    static void freeLoopAtThreadExit() {
        if (getLazyLoop()) {
            getLazyLoop()->free();
        }
    }

    /* Freeing the default loop should be done once */
    void free() {
        LoopData *loopData = (LoopData *) us_loop_ext((us_loop_t *) this);
        
        loopData->~LoopData();
        us_loop_free((us_loop_t *) this);

        /* Reset lazyLoop */
        getLazyLoop() = nullptr;
    }

    static LoopData* data(struct us_loop_t *loop) {
        return (LoopData *) us_loop_ext(loop);
    }

    /* Runs the tick handlers and drains leftover corks. For callers that won't tick the loop again. */
    void flushPendingWrites() {
        preCb((us_loop_t *) this);
    }

    void addTickHandler(const void *key, void (*handler)(const void *)) {
        data((us_loop_t *) this)->tickHandlers.emplace(key, handler);
    }

    void removeTickHandler(const void *key) {
        data((us_loop_t *) this)->tickHandlers.erase(key);
    }
};

}

#endif // UWS_LOOP_H
