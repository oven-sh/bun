#include "root.h"

#if !OS(WINDOWS)

#include "BunProcess.h"
#include "BunString.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/DeferGCInlines.h>
#include <JavaScriptCore/MarkedSpaceInlines.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <wtf/HexNumber.h>

#include <arpa/inet.h>
#include <netdb.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <sys/un.h>

namespace Bun {
using namespace JSC;

// `Handle` in process_report.rs
struct ReportedHandle {
    enum class Kind : uint8_t {
        Stream,
        Datagram,
        Process,
        FsEvent,
        FsPoll,
        Timer,
        Loop,
    };
    Kind kind;
    bool isActive;
    bool isReferenced;
    bool isReadable;
    bool isWritable;
    int32_t fdOrPid;
    uintptr_t address;
    double amount;
    BunString path;
};

extern "C" void Bun__describeHandlesForReport(void* bunVM, const EncodedJSValue* objects, size_t count, void* context, void (*report)(void*, const ReportedHandle*));

struct Endpoint {
    sockaddr_storage storage {};
    socklen_t size { sizeof(storage) };
    bool exists;

    Endpoint(int fd, int (*getName)(int, sockaddr*, socklen_t*))
        : exists(getName(fd, reinterpret_cast<sockaddr*>(&storage), &size) == 0)
    {
    }

    JSValue toJS(JSGlobalObject* globalObject, bool excludeNetwork) const
    {
        auto& vm = globalObject->vm();
        if (!exists)
            return jsNull();

        if (storage.ss_family == AF_UNIX) {
            auto& address = reinterpret_cast<const sockaddr_un&>(storage);
            size_t length = std::min<size_t>(size - std::min<size_t>(size, offsetof(sockaddr_un, sun_path)), sizeof(address.sun_path));
            // An abstract name starts with a zero.
            if (length && address.sun_path[0])
                length = strnlen(address.sun_path, length);
#if !OS(LINUX)
            else
                length = 0;
#endif
            if (!length)
                return jsNull();
            return jsString(vm, String::fromUTF8ReplacingInvalidSequences(byteCast<Latin1Character>(std::span { address.sun_path, length })).releaseImpl());
        }

        bool isIPv4 = storage.ss_family == AF_INET;
        auto& ipv4 = reinterpret_cast<const sockaddr_in&>(storage);
        auto& ipv6 = reinterpret_cast<const sockaddr_in6&>(storage);
        char ip[INET6_ADDRSTRLEN] {};
        inet_ntop(storage.ss_family, isIPv4 ? static_cast<const void*>(&ipv4.sin_addr) : &ipv6.sin6_addr, ip, sizeof(ip));
        char host[NI_MAXHOST];
        bool hasHost = !excludeNetwork && !getnameinfo(reinterpret_cast<const sockaddr*>(&storage), size, host, sizeof(host), nullptr, 0, 0);

        auto* endpoint = constructEmptyObject(globalObject);
        if (hasHost)
            putDirectNamed(vm, endpoint, "host"_s, jsString(vm, String::fromUTF8(host).releaseImpl()));
        putDirectNamed(vm, endpoint, isIPv4 ? "ip4"_s : "ip6"_s, jsString(vm, String::fromLatin1(ip).releaseImpl()));
        if (!hasHost)
            putDirectNamed(vm, endpoint, "host"_s, jsString(vm, String::fromLatin1(ip).releaseImpl()));
        putDirectNamed(vm, endpoint, "port"_s, jsNumber(ntohs(isIPv4 ? ipv4.sin_port : ipv6.sin6_port)));
        return endpoint;
    }
};

static int socketOption(int fd, int name)
{
    int value = 0;
    socklen_t size = sizeof(value);
    getsockopt(fd, SOL_SOCKET, name, &value, &size);
    return value;
}

// WalkHandle(): https://github.com/nodejs/node/blob/v26.12.1/src/node_report_utils.cc
__attribute__((minsize)) static JSObject* describe(JSGlobalObject* globalObject, const ReportedHandle& handle, bool excludeNetwork)
{
    using Kind = ReportedHandle::Kind;
    auto& vm = globalObject->vm();
    auto* object = constructEmptyObject(globalObject);
    auto put = [&](ASCIILiteral name, JSValue value) { putDirectNamed(vm, object, name, value); };
    auto start = [&](ASCIILiteral type) {
        put("type"_s, jsString(vm, String(type).releaseImpl()));
        put("is_active"_s, jsBoolean(handle.isActive));
        if (handle.kind != Kind::Loop)
            put("is_referenced"_s, jsBoolean(handle.isReferenced));
        put("address"_s, jsString(vm, makeString("0x"_s, hex(handle.address, sizeof(void*) * 2, Lowercase)).releaseImpl()));
    };

    switch (handle.kind) {
    case Kind::Stream:
    case Kind::Datagram: {
        int fd = handle.fdOrPid;
        Endpoint local { fd, getsockname };
        if (!local.exists)
            return nullptr;
        start(handle.kind == Kind::Datagram ? "udp"_s : local.storage.ss_family == AF_UNIX ? "pipe"_s
                                                                                           : "tcp"_s);
        put("localEndpoint"_s, local.toJS(globalObject, excludeNetwork));
        put("remoteEndpoint"_s, Endpoint { fd, getpeername }.toJS(globalObject, excludeNetwork));
        put("sendBufferSize"_s, jsNumber(socketOption(fd, SO_SNDBUF)));
        put("recvBufferSize"_s, jsNumber(socketOption(fd, SO_RCVBUF)));
        put("fd"_s, jsNumber(fd));
        static constexpr std::array stdioNames { "stdin"_s, "stdout"_s, "stderr"_s };
        if (static_cast<size_t>(fd) < stdioNames.size())
            put("stdio"_s, jsString(vm, String(stdioNames[fd]).releaseImpl()));
        put("writeQueueSize"_s, jsNumber(handle.amount));
        if (handle.kind == Kind::Datagram) {
            put("writeQueueCount"_s, jsNumber(0));
        } else {
            put("readable"_s, jsBoolean(handle.isReadable));
            put("writable"_s, jsBoolean(handle.isWritable));
        }
        break;
    }
    case Kind::Process:
        start("process"_s);
        put("pid"_s, jsNumber(handle.fdOrPid));
        break;
    case Kind::FsEvent:
    case Kind::FsPoll:
        start(handle.kind == Kind::FsEvent ? "fs_event"_s : "fs_poll"_s);
        put("filename"_s, jsString(vm, handle.path.toWTFString().impl()));
        break;
    case Kind::Timer:
        start("timer"_s);
        put("repeat"_s, jsNumber(0));
        put("firesInMsFromNow"_s, jsNumber(handle.amount));
        put("expired"_s, jsBoolean(handle.amount <= 0));
        break;
    case Kind::Loop:
        start("loop"_s);
        put("loopIdleTimeSeconds"_s, jsNumber(handle.amount));
        break;
    }
    return object;
}

__attribute__((minsize)) JSValue constructReportHandles(VM& vm, Zig::GlobalObject* globalObject, bool excludeNetwork)
{
    // Nothing is collected while these are held.
    DeferGC deferGC(vm);
    Vector<EncodedJSValue> objects;
    {
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.objectSpace().forEachLiveCell(iterationScope, [&](HeapCell* cell, HeapCell::Kind kind) {
            if (isJSCellKind(kind) && static_cast<JSCell*>(cell)->type() > LastJSCObjectType)
                objects.append(JSValue::encode(static_cast<JSCell*>(cell)));
            return IterationStatus::Continue;
        });
    }

    struct Context {
        Zig::GlobalObject* globalObject;
        bool excludeNetwork;
        MarkedArgumentBuffer handles;
    } context { globalObject, excludeNetwork, {} };
    Bun__describeHandlesForReport(globalObject->bunVM(), objects.span().data(), objects.size(), &context, [](void* pointer, const ReportedHandle* handle) {
        auto& context = *static_cast<Context*>(pointer);
        if (auto* object = describe(context.globalObject, *handle, context.excludeNetwork))
            context.handles.append(object);
    });
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (context.handles.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    RELEASE_AND_RETURN(scope, constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), context.handles));
}

}

#endif
