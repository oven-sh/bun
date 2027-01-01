#pragma once

#include "root.h"
#include <JavaScriptCore/Strong.h>
#include <wtf/Deque.h>
#include <wtf/ThreadSafeRefCounted.h>

#include "BunClientData.h"

// process.stdout and process.stderr with threads. A FileSink would wait on one event loop, which may be in join().
namespace Bun {

// Bytes for which a pipe or a socket had no room.
struct QueuedOutput : ThreadSafeRefCounted<QueuedOutput> {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(QueuedOutput);

    Vector<char> bytes;
    // Null until the write returns: only its Thread can claim an event loop.
    RefPtr<const BunVmHandleRef> writer;
    const void* addressee { nullptr };
    size_t written { 0 };
    int error { 0 };
    std::atomic<bool> isDone { false };
};

struct UnsettledOutput {
    Ref<QueuedOutput> output;
    JSC::Strong<JSC::JSPromise> promise;
};

enum class StandardOutputKind : uint8_t {
    Synchronous,
    Pipe,
    Socket,
};

// Answers as write() of a FileSink does: a number, or a promise, which settles on this thread.
JSC::JSValue writeToSharedStandardOutput(JSC::JSGlobalObject*, int fd, StandardOutputKind, std::span<const char>);
// Waits until it is written, as console.error() does. JavaScript must not own the bytes: other threads collect and detach meanwhile.
void writeAllToSharedStandardError(std::span<const char>);

// BunProcess.cpp
StandardOutputKind kindOfStandardOutput(JSC::VM&, int fd);
int writeToStandardDescriptor(int descriptor, std::span<const char>);
#if !OS(WINDOWS)
bool waitUntilWritable(int descriptor);
#endif

}
