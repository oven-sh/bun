// The static tier runs a program before JavaScriptCore starts. Its compiler is packages/bun-static.
#include "root.h"

#if OS(LINUX) && defined(__GLIBC__) && !defined(BUN_HARDENED) && __has_include(<JavaScriptCore/AOTStaticCode.h>)

#include "BunStaticTierArray.h"
#include <JavaScriptCore/AOTRemovableFeature.h>
#include <JavaScriptCore/AOTStaticCode.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/JSCInlines.h>
#include <openssl/md5.h>
#include <openssl/sha.h>
#include <unicode/uchar.h>
#include <wtf/FastFloat.h>
#include <wtf/StackPointer.h>
#include <wtf/dtoa.h>
#include <fcntl.h>
#include <fenv.h>
#include <math.h>
#include <poll.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/syscall.h>
#include <unistd.h>
#if CPU(X86_64)
#include <emmintrin.h>
#endif

extern "C" const char* Bun__errnoName(int);
extern "C" uint64_t* Bun__getStandaloneModuleGraphELFVaddr();

namespace Bun {

const JSC::ClassInfo StaticTierArray::s_info = { "Array"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(StaticTierArray) };

template<typename Visitor> void StaticTierArray::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    Base::visitChildren(cell, visitor);
    visitor.append(uncheckedDowncast<StaticTierArray>(cell)->m_proxy);
}
DEFINE_VISIT_CHILDREN(StaticTierArray);

} // namespace Bun

#pragma clang fp contract(off)
#pragma clang diagnostic ignored "-Wc++11-narrowing"
#pragma clang diagnostic ignored "-Wsign-compare"
// The runtime is on a stack that the sanitizer does not know. `--check` has checks of its own.
#pragma clang attribute push(__attribute__((no_sanitize("address", "undefined"))), apply_to = function)

namespace Bun::StaticTier {

#include "static_tier/layout.h"

static void *engineStack, *programStack;
static int argumentCount;
static char** arguments;
static thread_local bool awaitsEngine;

// One message at a time goes either way. runtime/host.js of packages/bun-static has the format.
struct Mailbox {
    struct Item {
        f64 number { 0 };
        String text {};
        RefPtr<JSC::ArrayBuffer> (*wrap)(P) { nullptr };
        P bytes { nullptr };
    };
    WTF::Vector<Item> outgoing, incoming;
    size_t taken { 0 };
    HashMap<u32, String> constants;
    // Parsers pass the same long string over and over.
    P longString { nullptr };
    String longText;
    Lock lock;
    WTF::Vector<P> releasedBytes;
};
static Mailbox& mailbox()
{
    static Mailbox* mailbox = new Mailbox;
    return *mailbox;
}

// These continue at `resume` with the stack pointer at `stack`. The caller's registers stay on its stack for leaveStack.
// clang-format off
#if CPU(X86_64)
[[gnu::naked, gnu::noinline]] static void enterStack(void** saved, u64 stack, void (*resume)())
{
    asm("push %rbp; push %rbx; push %r12; push %r13; push %r14; push %r15; mov %rsp, (%rdi); mov %rsi, %rsp; call *%rdx; ud2");
}
[[gnu::naked, gnu::noinline, noreturn]] static void leaveStack(void* saved)
{
    asm("mov %rdi, %rsp; pop %r15; pop %r14; pop %r13; pop %r12; pop %rbx; pop %rbp; ret");
}
#else
#define SAVED_REGISTERS(op) op " x19, x20, [sp]\n" op " x21, x22, [sp, 16]\n" op " x23, x24, [sp, 32]\n" op " x25, x26, [sp, 48]\n" op " x27, x28, [sp, 64]\n" \
    op " x29, x30, [sp, 80]\n" op " d8, d9, [sp, 96]\n" op " d10, d11, [sp, 112]\n" op " d12, d13, [sp, 128]\n" op " d14, d15, [sp, 144]\n"
[[gnu::naked, gnu::noinline]] static void enterStack(void** saved, u64 stack, void (*resume)())
{
    asm("sub sp, sp, 160\n" SAVED_REGISTERS("stp") "mov x3, sp\n str x3, [x0]\n mov sp, x1\n blr x2\n brk 0");
}
[[gnu::naked, gnu::noinline, noreturn]] static void leaveStack(void* saved)
{
    asm("mov sp, x0\n" SAVED_REGISTERS("ldp") "add sp, sp, 160\n ret");
}
#endif
// clang-format on

static void continueEngine() { leaveStack(engineStack); }
static void continueProgram() { leaveStack(programStack); }

[[noreturn]] RARE void die(const char* message)
{
    fprintf(stderr, "fatal: %s\n", message);
    _exit(70);
}

namespace Fast {
constexpr bool CHECKING = false;
#include "static_tier/runtime.h"
}
namespace Checked {
constexpr bool CHECKING = true;
#include "static_tier/runtime.h"
}

// Returns why the image cannot be mapped, or null once the program needs the engine.
static const char* runImage(const char* path, u64 offset, int argc, char** argv)
{
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0)
        return strerror(errno);
    Program header;
    constexpr u64 reserved = HEAP_END + PAGE - IMAGE;
    bool isValid = pread(fd, &header, sizeof header, offset + HEADER_OFFSET) == sizeof header && header.interface == INTERFACE
        && header.data_size <= CODE - IMAGE && header.code_size <= STATE - CODE && getpagesize() <= PAGE
        && offset + SEGMENT + header.data_size + header.code_size <= lseek(fd, 0, SEEK_END);
    errno = isValid ? EADDRINUSE : ENOEXEC;
    void* base = isValid ? mmap((P)IMAGE, reserved, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0) : MAP_FAILED;
    bool isMapped = base == (P)IMAGE
        && mmap((P)IMAGE, header.data_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_FIXED, fd, offset + SEGMENT) != MAP_FAILED
        && mmap((P)CODE, header.code_size, PROT_READ | PROT_EXEC, MAP_PRIVATE | MAP_FIXED, fd, offset + SEGMENT + header.data_size) != MAP_FAILED
        && !mprotect((P)STATE, sizeof(State), PROT_READ | PROT_WRITE)
        && !mprotect((P)STACK_BOTTOM, HEAP_END + PAGE - STACK_BOTTOM, PROT_READ | PROT_WRITE);
    const char* failure = isMapped ? nullptr : strerror(errno);
    close(fd);
    if (failure)
        return failure;
    program = header;
    argumentCount = argc;
    arguments = argv;
    signal(SIGPIPE, SIG_IGN);
    signal(SIGXFSZ, SIG_IGN);
    // Objects on the stack need 32-bit addresses too.
    enterStack(&engineStack, HEAP, header.checking ? Checked::start : Fast::start);
    if (getenv("BUN_STATIC_STATS"))
        fputs("starting the engine\n", stderr);
    awaitsEngine = true;
    return nullptr;
}

// Takes a message, or none the first time, and whether it is a request. Returns the program's next message.
static JSC_DECLARE_HOST_FUNCTION(exchange);
JSC_DEFINE_HOST_FUNCTION(exchange, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    Mailbox& box = mailbox();
    if (auto* message = dynamicDowncast<JSC::JSArray>(callFrame->argument(0))) {
        // An overflow between a request and its reply would leave the program waiting in the wrong call.
        if (callFrame->argument(1).isTrue() && (P)currentStackPointer() < (P)vm.softStackLimit() + 256 * KB)
            return JSC::JSValue::encode(JSC::throwStackOverflowError(globalObject, scope));
        box.incoming.shrink(box.taken = 0);
        for (unsigned index = 0; index < message->length(); index++) {
            JSC::JSValue item = message->getIndex(globalObject, index);
            RETURN_IF_EXCEPTION(scope, {});
            box.incoming.append({ item.isNumber() ? item.asNumber() : 0, item.getString(globalObject) });
            RETURN_IF_EXCEPTION(scope, {});
        }
        enterStack(&engineStack, (u64)programStack & -16, continueProgram);
    }
    JSC::MarkedArgumentBuffer items;
    for (auto& item : box.outgoing) {
        if (item.bytes)
            items.append(JSC::JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(JSC::ArrayBufferSharingMode::Default), item.wrap(item.bytes)));
        else
            items.append(item.text.isNull() ? JSC::jsNumber(JSC::purifyNaN(item.number)) : JSC::jsString(vm, item.text));
    }
    box.outgoing.shrink(0);
    if (items.hasOverflowed())
        die("out of memory");
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(JSC::constructArray(globalObject, static_cast<JSC::ArrayAllocationProfile*>(nullptr), items)));
}

// Takes a proxy, and another array to share a structure with.
static JSC_DECLARE_HOST_FUNCTION(newArray);
JSC_DEFINE_HOST_FUNCTION(newArray, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto* other = dynamicDowncast<StaticTierArray>(callFrame->argument(1));
    auto* structure = other ? other->structure() : StaticTierArray::createStructure(vm, globalObject);
    return JSC::JSValue::encode(StaticTierArray::create(vm, structure, downcast<JSC::ProxyObject>(callFrame->argument(0))));
}

static JSC_DECLARE_HOST_FUNCTION(setKnownLength);
JSC_DEFINE_HOST_FUNCTION(setKnownLength, (JSC::JSGlobalObject*, JSC::CallFrame* callFrame))
{
    downcast<StaticTierArray>(callFrame->argument(0))->setKnownLength(callFrame->argument(1).asNumber());
    return JSC::JSValue::encode(callFrame->argument(1));
}

// A WeakRef keeps its target until the turn ends, which a loop of the static program can put off for good.
static JSC_DECLARE_HOST_FUNCTION(collect);
JSC_DEFINE_HOST_FUNCTION(collect, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    auto& vm = JSC::getVM(globalObject);
    vm.finalizeSynchronousJSExecution();
    vm.heap.collectNow(JSC::Sync, JSC::CollectionScope::Full);
    return JSC::JSValue::encode(JSC::jsNumber(vm.heap.size()));
}

// Only the first caller gets it, which is the generated entry point.
extern "C" JSC::JSObject* Bun__StaticTier__takeExchange(JSC::JSGlobalObject* globalObject)
{
    if (!std::exchange(awaitsEngine, false))
        return nullptr;
    auto& vm = globalObject->vm();
    auto* binding = JSC::constructEmptyObject(globalObject);
    for (auto [name, function] : { std::pair { "exchange"_s, &exchange }, { "collect"_s, &collect }, { "newArray"_s, &newArray }, { "setKnownLength"_s, &setKnownLength } })
        binding->putDirect(vm, JSC::Identifier::fromString(vm, name), JSC::JSFunction::create(vm, globalObject, 2, name, function, JSC::ImplementationVisibility::Private));
    return binding;
}

template<typename T> constexpr char letterOf = std::is_void_v<T> ? 'v' : std::is_same_v<T, f64> ? 'd'
    : std::is_same_v<T, B>                                                                      ? 'b'
    : std::is_same_v<T, i32> || std::is_same_v<T, u32>                                          ? 'w'
                                                                                                : 'i';
template<typename Result, typename... Parameters> static void describeFunction(const char* name, const char* effects, Result (*)(Parameters...))
{
    const char letters[] = { letterOf<Result>, letterOf<Parameters>..., 0 };
    printf("function %s %s %s\n", name, letters, effects);
}

static void describe()
{
#define X(name, effects) describeFunction(#name, #effects, Fast::name);
    RUNTIME_FUNCTIONS(X)
#undef X
#define X(name) printf("field %s\n", #name);
    PROGRAM_FIELDS(X)
#undef X
#define X(name) printf("constant %s %lu\n", #name, (u64)(name));
    SHARED_CONSTANTS(X)
#undef X
}

// Functions, with an empty line behind each, from stdin to machine code on stdout.
static void assemble()
{
    std::string text;
    char chunk[1 << 16];
    while (size_t length = fread(chunk, 1, sizeof chunk, stdin))
        text.append(chunk, length);
    WTF::Vector<std::string_view> functions;
    for (size_t at = 0, end; (end = text.find("\n\n", at)) != text.npos; at = end + 2)
        functions.append(std::string_view(text).substr(at, end - at));
    auto code = JSC::callRemovable<JSC::RemovableFeature::ImageCompiler, JSC::RemovedFeatureStub::Abort, JSC::AOT::compileStaticCode>(functions.span(), (u32)CODE);
    fwrite(code.span().data(), 1, code.size(), stdout);
}

// The build finds this in the executable by its name and fills it in.
[[gnu::used]] static volatile struct {
    char name[24];
    u64 offset, hasPayload;
} embedded = { "bun static tier image:", 0, 0 };

extern "C" bool Bun__StaticTier__isEmbedded() { return embedded.offset; }

extern "C" void Bun__StaticTier__runEmbedded(int argc, char** argv)
{
    // What an executable without a payload compiles has the offset too, but is another program.
    if (embedded.hasPayload != !!*Bun__getStandaloneModuleGraphELFVaddr())
        return;
    if (const char* failure = runImage("/proc/self/exe", embedded.offset, argc, argv)) {
        fprintf(stderr, "fatal: cannot map the static program: %s\n", failure);
        _exit(70);
    }
}

extern "C" void Bun__StaticTier__runCommand(int argc, char** argv, void (*initializeEngine)())
{
    if (!strcmp(argv[0], "--describe"))
        describe();
    else if (!strcmp(argv[0], "--assemble")) {
        initializeEngine();
        assemble();
    } else {
        fprintf(stderr, "error: cannot run the static image \"%s\": %s\n", argv[0], runImage(argv[0], 0, argc, argv) ?: "it needs AOT");
        _exit(1);
    }
    _exit(fflush(stdout) || ferror(stdout));
}

} // namespace Bun::StaticTier

#pragma clang attribute pop

#else

extern "C" bool Bun__StaticTier__isEmbedded() { return false; }
extern "C" JSC::JSObject* Bun__StaticTier__takeExchange(JSC::JSGlobalObject*) { return nullptr; }
extern "C" void Bun__StaticTier__runEmbedded(int, char**) {}
extern "C" void Bun__StaticTier__runCommand(int, char**, void (*)()) {}

#endif
