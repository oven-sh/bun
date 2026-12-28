// The static tier runs a program before JavaScriptCore starts. Its compiler is packages/bun-static.
#include "root.h"
#include "static_tier/natives/Natives.h"
#include "static_tier/natives/Databases.h"
#include "static_tier/natives/SQLRows.h"
#include "static_tier/natives/Foreign.h"

#ifdef HAS_STATIC_TIER

#include "AsyncContextFrame.h"
#include "BunStaticTierArray.h"
#include "BunStaticTierGuard.h"
#include "BunStaticTierLikeness.h"
#include "RemovableFeatures.h"
#include "BunSignalActions.h"
#include "BunString.h"
#include "ErrorCode.h"
#include "ErrorStackTrace.h"
#include "GeneratedBlob.h"
#include "GeneratedDOMURL.h"
#include "GeneratedEventTarget.h"
#include "GeneratedTextEncoder.h"
#include "JS2Native.h"
#include "JSNextTickQueue.h"
#include "NodeAsyncHooks.h"
#include "CallSite.h"
#include "streams/JSReadableStreamAsyncIterator.h"
#include "streams/JSReadableStreamDefaultController.h"
#include "streams/JSStreamPipeToOperation.h"
#include "streams/JSTransformStream.h"
#include "streams/JSTransformStreamDefaultController.h"
#include "streams/JSWritableStreamDefaultController.h"
#include <JavaScriptCore/HeapAnalyzer.h>
#include <JavaScriptCore/HeapObserver.h>
#include <JavaScriptCore/SimpleMarkingConstraint.h>
#include <bitset>
#include <wtf/HashCountedSet.h>
#include <wtf/Bag.h>
#include <wtf/Box.h>
#include <wtf/Deque.h>
#include <JavaScriptCore/AOTImage.h>
#include <JavaScriptCore/AOTObject.h>
#include <JavaScriptCore/AOTStaticCode.h>
#include <JavaScriptCore/AOTWasmInterface.h>
#include <JavaScriptCore/ChainedWatchpoint.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/DeferTermination.h>
#include <JavaScriptCore/DateInstance.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/JSArrayBuffer.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSFinalizationRegistry.h>
#include <JavaScriptCore/JSFunctionWithFields.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include <JavaScriptCore/JSONObject.h>
#include <JavaScriptCore/JSPromiseReaction.h>
#include <JavaScriptCore/JSSetInlines.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/JSWeakObjectRef.h>
#include <JavaScriptCore/JSWeakSet.h>
#include <JavaScriptCore/JSWebAssemblyInstance.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/IntlObjectInlines.h>
#include <JavaScriptCore/IteratorOperations.h>
#include <JavaScriptCore/JSGlobalObjectInlines.h>
#include <JavaScriptCore/MicrotaskQueueInlines.h>
#include <JavaScriptCore/NumberPrototype.h>
#include <JavaScriptCore/ObjectPrototype.h>
#include <JavaScriptCore/PreventCollectionScope.h>
#include <JavaScriptCore/Protect.h>
#include <JavaScriptCore/StrongInlines.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <JavaScriptCore/TypedArrayController.h>
#include <JavaScriptCore/VMEntryRecord.h>
#include <JavaScriptCore/VMInlines.h>
#include <JavaScriptCore/VMTrapsInlines.h>
#include <JavaScriptCore/WaiterListManager.h>
#include <JavaScriptCore/WeakInlines.h>
#include <JavaScriptCore/YarrFlatProgram.h>
#include <JavaScriptCore/YarrInterpreter.h>
#include <JavaScriptCore/YarrSyntaxChecker.h>
#include <openssl/md5.h>
#include <openssl/rand.h>
#include <openssl/sha.h>
#include <unicode/ubrk.h>
#include <unicode/ucal.h>
#include <unicode/uchar.h>
#include <unicode/ucol.h>
#include <unicode/unorm2.h>
#include <unicode/ustring.h>
#include <wtf/FastFloat.h>
#include <wtf/RAMSize.h>
#include <wtf/SIMDUTF.h>
#include <wtf/Scope.h>
#include <wtf/StackPointer.h>
#include <wtf/dtoa.h>
#include <wtf/fast_float/fast_float.h>
#include <wtf/text/ExternalStringImpl.h>
#include <wtf/text/StringToIntegerConversion.h>
#include <wtf/unicode/icu/ICUHelpers.h>
#include <charconv>
#include <dirent.h>
#include <fcntl.h>
#include <fenv.h>
#include <map>
#include <set>
#include <math.h>
#include <poll.h>
#include <signal.h>
#include <sys/ioctl.h>
#include <charconv>
#include <link.h>
#include <linux/userfaultfd.h>
#include <sys/auxv.h>
#include <malloc.h>
#include <sys/eventfd.h>
#include <sys/mman.h>
#include <sys/random.h>
#include <sys/prctl.h>
#include <sys/socket.h>
#include <sys/syscall.h>
#include <sys/sysmacros.h>
#include <sys/resource.h>
#include <sys/shm.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <sys/sysmacros.h>
#include <sys/uio.h>
#include <sys/wait.h>
#include <unistd.h>
#if CPU(X86_64)
#include <immintrin.h>
#else
#include <arm_neon.h>
#endif

// Of JavaScriptCore's JSDateMath-v8.h.
namespace v8 {
double ParseDateTimeString(const unsigned char*, size_t, bool& local);
}

#if ASAN_ENABLED
#include <sanitizer/asan_interface.h>
#endif
extern "C" char __start_static_tier_bss[], __stop_static_tier_bss[], __start_static_tier_data[], __stop_static_tier_data[];
extern "C" char __start_static_tier_checked_bss[], __stop_static_tier_checked_bss[], __start_static_tier_checked_data[], __stop_static_tier_checked_data[];
extern "C" size_t Bun__process_dlopen_count;
extern "C" void Bun__ageNextTickQueue();
extern "C" uint64_t Bun__Timer__reserveId(uint64_t least);
extern "C" void Bun__StaticTier__joinTinyChunks();
extern "C" void Bun__showLoadedModulesToStaticTier(JSC::JSGlobalObject*);
extern "C" JSC::EncodedJSValue Bun__StaticTier__askPlugins(JSC::JSGlobalObject*, const BunString* name, const BunString* importer, int32_t kind);
extern "C" size_t Bun__StaticCodec__compress(const std::pair<char*, size_t>& input, std::pair<char*, size_t>&& output);
extern "C" bool Bun__StaticCodec__expand(const std::pair<char*, size_t>& input, std::pair<char*, size_t>&& output);
extern "C" void Bun__StaticCodec__freeSpare();
extern "C" WTF::StringImpl* Bun__StaticTier__parseURL(WTF::StringImpl* input, WTF::StringImpl* base);
extern "C" WTF::StringImpl* Bun__StaticTier__partOfURL(uint64_t part);
extern "C" WTF::StringImpl* Bun__StaticTier__changeURL(uint64_t part, WTF::StringImpl* value);
extern "C" void Bun__StaticTier__markURL(void* url, void* query, uint32_t id);
extern "C" size_t Bun__StaticTier__sizeOfURL(void* url, void* query);
extern "C" uint32_t Bun__StaticTier__idOfQuery(void* query);
extern "C" void Bun__StaticTier__forgetChangeOfQuery(void* query);
JSC_DECLARE_CUSTOM_GETTER(jsURLPrototypeGetter_searchParams);
extern "C" void Bun__StaticWasm__image(std::pair<const uint8_t*, size_t>* found);
extern "C" void Bun__StaticWasm__file(const uint8_t* path, size_t length, std::pair<const uint8_t*, size_t>* found);
extern "C" void mi_on_thread_idle() noexcept;
extern "C" void mi_collect(bool force) noexcept;
extern "C" bool mi_is_in_heap_region(const void*) noexcept;
extern "C" long mi_option_get(int option) noexcept;
extern "C" void mi_option_set(int option, long value) noexcept;
extern "C" char* mi_heap_dump_json(bool withBlocks, bool hideAddresses) noexcept;
extern "C" void* mi_zalloc(size_t) noexcept;
extern "C" void mi_free(void*) noexcept;
extern "C" char __data_start[], _end[];
extern "C" size_t highway_memrmem(const uint8_t*, size_t, const uint8_t*, size_t);
extern "C" size_t highway_memmem16(const uint16_t*, size_t, const uint16_t*, size_t);
extern "C" size_t highway_memrmem16(const uint16_t*, size_t, const uint16_t*, size_t);
extern "C" void Bun__ensureICUDefaultLocale();
extern "C" const char* Bun__errnoName(int);
extern "C" uint64_t* Bun__getStandaloneModuleGraphELFVaddr();
extern "C" void Bun__StaticTier__startCrashHandler();
extern "C" bool CrashHandler__getAction(struct sigaction*);

namespace Bun {
namespace StaticSolver {
void solve(const char* directory);
}
namespace StaticOptimizer {
void optimize(std::string_view input);
}

const JSC::ClassInfo StaticTierArray::s_info = { "Array"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(StaticTierArray) };
const JSC::ClassInfo StaticTierGuard::s_info = { "Object"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(StaticTierGuard) };

const JSC::ClassInfo StaticTierError::s_info = { "Error"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(StaticTierError) };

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
#if ASAN_ENABLED
// The offsets of fields are taken from null pointers, and objects are aligned to four bytes.
#pragma clang attribute push(__attribute__((no_sanitize("null", "alignment"))), apply_to = function)
#else
#pragma clang attribute push(__attribute__((no_sanitize("address", "undefined"))), apply_to = function)
#endif

namespace Bun::StaticTier {

#include "static_tier/layout.h"

static void *engineStack, *programStack;
// Where native code that has called back waits, if any does. See outings.h.
static void* foreignStack;
// The thread's stack is free below this.
static ALWAYS_INLINE void* threadStack() { return foreignStack && foreignStack < engineStack ? foreignStack : engineStack; }
static int argumentCount;
static bool isBeforeMain;
static char** arguments;
// In milliseconds of CLOCK_MONOTONIC, from whichever runtime runs.
static double startOfClock;
static const u8* notes;
extern "C" void openDevNullIfStdioIsClosed(int fd);
// Each literal would bring in another 64 KB of the executable.
[[gnu::used]] static struct {
    char beBun[16] = "BUN_BE_BUN", self[16] = "/proc/self/exe", statistics[24] = "BUN_STATIC_STATS", command[16] = "--static-tier", fork[12] = "--bun-fork=", noOrphans[28] = "BUN_FEATURE_FLAG_NO_ORPHANS";
    char overcommit[32] = "/proc/sys/vm/overcommit_memory";
} names;
static thread_local bool awaitsEngine;
// The engine cannot start without a few descriptors. With the system library, Natives::Processes keeps those.
static struct {
    int all[8];
    unsigned count;
    bool isSettled;
} spareDescriptors;
// Only the thread that has the bridge has this.
static thread_local JSC::JSValue (*likenessOf)(JSC::JSObject*);
static thread_local JSC::JSValue (*readerOf)(JSC::JSObject*, uint32_t);
static JSC::JSValue (*wholeOf)(JSC::JSObject*, bool);
static void (*expectHandler)(JSC::JSValue);
static JSC::JSValue (*takeResult)(JSC::JSValue, bool);
static JSC::JSValue (*optionOf)(JSC::JSObject*, JSC::JSValue, JSC::JSValue);
static bool (*isOrdinary)(JSC::JSObject*);
static bool (*isNamespace)(JSC::JSObject*);
// Only an open program has this.
static void (*noteSource)(const WTF::String&);
static void (*noteDisposal)();
static void (*noteChangedText)(const void* payload, uint32_t id, uint32_t kind, WTF::StringImpl* name, WTF::StringImpl* value, uint32_t pairs);
static bool hasGraphs;
static bool (*passTimer)(JSC::CallFrame*, WTF::ASCIILiteral, JSC::EncodedJSValue*);
// For a call of engine.js in the middle of other code, which may be about to read RegExp.$1.
struct KeepLastMatch {
    JSC::JSGlobalObject* realm;
    JSC::RegExpCachedResult match { realm->regExpGlobalData().cachedResult() };
    ~KeepLastMatch()
    {
        realm->regExpGlobalData().cachedResult() = match;
        realm->vm().writeBarrier(realm);
    }
};
static JSC::JSValue (*noteModule)(JSC::JSValue, const WTF::String&);
static void (*noteStore)(JSC::JSObject*, const JSC::PropertyName&);
// The same goes for "observe" of engine.js.
static JSC::JSObject* observer;
// The bridge has to be connected before a preload gets a module of the network, or the system library would miss its hooks.
// The entry cannot be loaded in the middle of that. So it is loaded ahead of the preloads, and only leaves a function here.
static thread_local struct HeldEntry {
    enum { Unexpected,
        Expected,
        Loading,
        Held,
        Connected } stage;
    JSC::JSObject* rest;
    // What all wait for that load it as the main module. A preload may be the first.
    JSC::JSPromise* result;
    // Of the modules that have run before the bridge.
    WTF::Vector<String>* sources;

    void hold(JSC::JSValue f) { JSC::gcProtect(rest = JSC::asObject(f)); }
    JSC::JSValue run()
    {
        auto* f = std::exchange(rest, nullptr);
        JSC::gcUnprotect(f);
        return JSC::call(f->globalObject(), f, JSC::getCallData(f), JSC::jsUndefined(), JSC::ArgList());
    }
} heldEntry;

// Leaves the caller's registers on its stack, calls `run` below `stack` or else in place, and returns on the stack that `run` names.
// Calls and returns pair up, so a round trip leaves the processor's prediction of returns intact.
// `run` gets cleared registers. The program's outer frames would save them, and half of any address of Bun may pass for a reference there.
// clang-format off
[[gnu::naked, gnu::noinline]] static void switchStack(void** saved, void* stack, void* (*run)())
{
#if CPU(X86_64)
    asm("push %rbp; push %rbx; push %r12; push %r13; push %r14; push %r15; mov %rsp, (%rdi); test %rsi, %rsi; cmovnz %rsi, %rsp; and $-16, %rsp;"
        "xor %ebx, %ebx; xor %r12d, %r12d; xor %r13d, %r13d; xor %r14d, %r14d; xor %r15d, %r15d;"
        "call *%rdx; mov %rax, %rsp; pop %r15; pop %r14; pop %r13; pop %r12; pop %rbx; pop %rbp; ret");
#else
#define SAVED_REGISTERS(op) op " x19, x20, [sp]\n" op " x21, x22, [sp, 16]\n" op " x23, x24, [sp, 32]\n" op " x25, x26, [sp, 48]\n" op " x27, x28, [sp, 64]\n" \
    op " x29, x30, [sp, 80]\n" op " d8, d9, [sp, 96]\n" op " d10, d11, [sp, 112]\n" op " d12, d13, [sp, 128]\n" op " d14, d15, [sp, 144]\n"
    asm("sub sp, sp, 160\n" SAVED_REGISTERS("stp") "mov x3, sp\n str x3, [x0]\n cmp x1, 0\n csel x1, x1, x3, ne\n mov sp, x1\n"
        ".irp n, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28\n mov x\\n, xzr\n .endr\n .irp n, 8, 9, 10, 11, 12, 13, 14, 15\n movi d\\n, 0\n .endr\n"
        "blr x2\n mov sp, x0\n" SAVED_REGISTERS("ldp") "add sp, sp, 160\n ret");
#endif
}
// clang-format on
// Where, in words, a stack that has been left has its frame pointer and return address.
constexpr size_t SAVED_FRAME = JSC::isX86_64() ? 5 : 10;

#include "static_tier/lean.h"
#include "static_tier/pages.h"
#include "static_tier/reads.h"
#include "static_tier/ahead.h"
#include "static_tier/sanitizer.h"

std::span<uint8_t> Natives::roomForInput() { return { (uint8_t*)DESK.sheets, sizeof DESK.sheets }; }

static void* stackOfNative;
void Natives::onThreadStack(void (*run)(void*), void* argument)
{
    static struct {
        void (*run)(void*);
        void* argument;
    } call;
    call = { run, argument };
    switchStack(&stackOfNative, threadStack(), [] { return call.run(call.argument), stackOfNative; });
}

#if ASSERT_ENABLED
// Yarr's locks count in this private variable, which the engine insists on initializing itself.
static void forgetAssertNoGC();
template<auto* counter> struct CounterOfAssertNoGC {
    friend void forgetAssertNoGC() { memset(static_cast<void*>(counter), 0, sizeof *counter); }
};
template struct CounterOfAssertNoGC<&JSC::AssertNoGC::s_scopeReentryCount>;
#endif

[[noreturn]] RARE void die(const char* message)
{
    Natives::Processes::finish();
    Natives::Threads::beforeDying(message);
    fprintf(stderr, "fatal: %s\n", message);
#if ASAN_ENABLED
    if (STRESSING)
        __sanitizer_print_stack_trace();
#endif
    _exit(70);
}

// An executable that is trimmed of "spawn" has no call that starts a process.
static NEVER_INLINE pid_t callFork() { return fork(); }
static pid_t fork_process() { return JSC::callRemovable<Bun::Feature::Spawn, JSC::RemovedFeatureStub::Abort, callFork>(); }

#include "static_tier/sites.h"
#include "static_tier/chance.h"

// The variables in these sections go from the build to each run, and are roots. See prebuilt.h and tracing.h.
#define KEPT_VARIABLES _Pragma("clang section bss = \"static_tier_bss\" data = \"static_tier_data\"")
#define PROCESS_VARIABLES _Pragma("clang section bss = \"\" data = \"\"")
namespace Fast {
constexpr bool CHECKING = false;
#include "static_tier/runtime.h"
#pragma clang section text = ".text.static_tier_inspector"
BEGIN_UNSANITIZED
#include "static_tier/inspector.h"
END_UNSANITIZED
}
#undef KEPT_VARIABLES
#define KEPT_VARIABLES _Pragma("clang section bss = \"static_tier_checked_bss\" data = \"static_tier_checked_data\"")
// Or the linker would mix the copies, and a program would map the pages of both.
#pragma clang section text = ".text.static_tier_checked"
// To check a program is to keep it under stress. See stress.h.
namespace Checked {
constexpr bool CHECKING = true, CAN_STRESS = true;
#include "static_tier/runtime.h"
}
#pragma clang section text = ""
// An executable without an image is trimmed of the runtime, so nothing else may lead there.
#define REMOVABLE(...) JSC::callRemovable<Bun::Feature::StaticTier, JSC::RemovedFeatureStub::Abort, __VA_ARGS__>
// One that is not built with --check is trimmed of the second copy.
#define IF_CHECKED(...) JSC::callRemovable<Bun::Feature::StaticChecks, JSC::RemovedFeatureStub::Abort, __VA_ARGS__>
template<auto target> static NEVER_INLINE decltype(target) addressInRuntime()
{
    decltype(target) volatile address = target;
    return address;
}
#define RUNTIME_ENTRIES(X) X(start) X(new_binding) X(expect_realms) X(anchor_wrapper) X(lasting_wasm_buffer) X(with_static_frames) X(add_static_sites) X(note_capture) X(handler_of) X(native_hooks) X(is_pristine) X(has_likeness) X(peek_member)
static constexpr struct CheckedEntries {
#define X(name) decltype(&Checked::name) name = Checked::name;
    RUNTIME_ENTRIES(X)
#undef X
} checkedEntries;
// Every executable keeps this function. If only the first copy did, the second would be kept with it.
static NEVER_INLINE const CheckedEntries* entriesOfChecked() { return IF_CHECKED(addressInRuntime<&checkedEntries>)(); }
#define OF_RUNTIME(name) (program.checking ? entriesOfChecked()->name : REMOVABLE(addressInRuntime<Fast::name>)())

// Bun's crash handler is on other pages, so it is only set up for a crash.
RARE void reportCrash(int number, siginfo_t* info, void* context)
{
    Bun__StaticTier__startCrashHandler();
    if (struct sigaction action; CrashHandler__getAction(&action))
        action.sa_sigaction(number, info, context);
    raise(number);
}
// `main` replaces the stack and the actions. The signals are CRASH_HANDLER_SIGNALS of Global.rs.
static ALWAYS_INLINE void expectCrashes()
{
    stack_t stack {};
    stack.ss_sp = ((LargeTables*)LARGE_TABLES)->signal_stack, stack.ss_size = sizeof(LargeTables::signal_stack);
    sigaltstack(&stack, nullptr);
    struct sigaction action {};
    action.sa_sigaction = reportCrash, action.sa_flags = SA_SIGINFO | SA_ONSTACK | SA_RESETHAND;
    for (int number : { SIGSEGV, SIGILL, SIGBUS, SIGFPE, SIGABRT, SIGTRAP })
        sigaction(number, &action, nullptr);
}

RARE const char* explainRefusal(int error)
{
    if (error == ENOEXEC)
        return "this file has lost it, or is for another version of Bun";
    if (error == EEXIST)
        return "something else is mapped at its addresses";
    if (error != ENOMEM)
        return strerror(error);
    if (limit_on(RLIMIT_AS) < UNLIMITED && still_allowed().addresses < still_allowed().writable)
        return "the limit on address space (ulimit -v) is too low. Raise it";
    return limit_on(RLIMIT_DATA) < UNLIMITED ? "the limit on data (ulimit -d) is too low. Raise it" : "the system has refused the memory. See vm.overcommit_memory";
}

// All but the first part of the heap, which depends on its gap.
RARE bool provideLeanly(const Program& header)
{
    return provide(IMAGE, header.data_size, PROT_NONE) && provide(CODE, header.code_size, PROT_NONE) && provide(HEAP, header.heap_size, PROT_NONE)
        && provide(SHAPES, first_room_for_shapes(header))
        && provide_on_touch(STACK_BOTTOM, HEAP - STACK_BOTTOM, STACK_SLIDE) && provide_on_touch(CARDS, roundUpToMultipleOf(SEGMENT, STATE + sizeof(State) - CARDS), 0);
}
static bool provideAddresses(const Program& header)
{
    claim_addresses();
    // What a build leaves in the executable must not depend on its limits.
    bool mayBeLean = header.prebuilt != PREBUILDS;
    if (!mayBeLean && std::exchange(lean.is_on, false) && !reserve_addresses())
        return false;
    if (!lean.is_on) {
        // Some systems make huge pages unasked, and little of the tables and the stack is ever touched.
        madvise((P)LARGE_TABLES, HEAP - LARGE_TABLES, MADV_NOHUGEPAGE);
        // Without /proc, this is the first sign of a limit on commits.
        if (!provide(STACK_BOTTOM, LOWER_END + MAX_SYSTEM_PAGE - STACK_BOTTOM)) {
            if (!mayBeLean)
                return false;
            munmap((P)LARGE_TABLES, std::exchange(lean.bytes, 0)), become_lean();
        }
    }
    return (lean.is_on ? provideLeanly(header) : provide(CARDS, STATE + sizeof(State) - CARDS)) && provide(LARGE_TABLES, sizeof(LargeTables)) && provide(WIDE_UNITS, CODE - WIDE_UNITS)
        && (!BLANK || map_at(BLANK, MAX_SYSTEM_PAGE, PROT_READ));
}

static bool isHeaderOfImage(const Program& header, i64 size)
{
    return header.interface == INTERFACE && header.data_size <= WIDE_UNITS - IMAGE && header.code_size <= CARDS - CODE && header.heap_size <= HEAP_END - HEAP
        && (u64)header.shapes + header.shapes_size <= header.data_size && (u64)header.shapes_size + header.built_shapes_size <= LOWER_END - SHAPES
        && size > 0 && header.heap_offset + header.heap_size + header.built_shapes_size <= size && SEGMENT + header.data_size + header.code_size + header.notes_size + header.prebuilt_size <= size;
}

// The image as the system has loaded it with the executable. It is for when the file cannot be read, since not every sandbox can move a mapping.
static std::span<char> imageInMemory;
RARE bool canMoveMappings()
{
    SetForScope keeps(errno, +errno);
    P room = (P)mmap(0, 2 * SEGMENT, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (room == MAP_FAILED)
        return false;
    bool hasMoved = mremap(room + SEGMENT, SEGMENT, SEGMENT, MREMAP_MAYMOVE | MREMAP_FIXED, room) == room;
    return munmap(room, hasMoved ? SEGMENT : 2 * SEGMENT), hasMoved;
}
RARE bool moveLoadedImage(Program& header)
{
    // The file may have been cut short.
    if (!can_read((u64)&imageInMemory.back() - 7))
        return errno = ENOEXEC, false;
    if (memcpy(&header, &imageInMemory[HEADER_OFFSET], sizeof header); !isHeaderOfImage(header, imageInMemory.size()))
        return errno = ENOEXEC, false;
    auto move = [](u64 offset, u64 size, u64 to, bool isWritable) {
        return !size || (mremap(&imageInMemory[offset], size, size, MREMAP_MAYMOVE | MREMAP_FIXED, to) != MAP_FAILED && (!isWritable || !mprotect((P)to, size, PROT_READ | PROT_WRITE)));
    };
    if (header.notes_size)
        notes = (u8*)&imageInMemory[SEGMENT + header.data_size + header.code_size];
    if (!provideAddresses(header))
        return false;
    memcpy((P)SHAPES, imageInMemory.data() + SEGMENT + header.shapes, header.shapes_size);
    memcpy((P)SHAPES + header.shapes_size, imageInMemory.data() + header.heap_offset + header.heap_size, header.built_shapes_size);
    return move(SEGMENT, header.data_size, IMAGE, true) && move(SEGMENT + header.data_size, header.code_size, CODE, false) && move(header.heap_offset, header.heap_size, HEAP, true);
}

// Returns why it cannot be mapped, or null.
static const char* mapImage(const char* path, u64 offset, int argc, char** argv)
{
    if (getpagesize() > MAX_SYSTEM_PAGE)
        return "the page size of this kernel is too large";
    int fd = open(path, O_RDONLY | O_CLOEXEC);
    if (fd < 0 && (imageInMemory.empty() || !canMoveMappings()))
        return strerror(errno);
    Program header;
    bool isValid = pread(fd, &header, sizeof header, offset + HEADER_OFFSET) == sizeof header && isHeaderOfImage(header, lseek(fd, 0, SEEK_END) - offset);
    if (isValid && lean.is_on && !imageInMemory.empty())
        munmap(imageInMemory.data(), imageInMemory.size());
    errno = isValid ? 0 : ENOEXEC;
    bool isMapped = isValid && provideAddresses(header)
        && mmap((P)IMAGE, header.data_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_FIXED, fd, offset + SEGMENT) != MAP_FAILED
        && mmap((P)CODE, header.code_size, PROT_READ | PROT_EXEC, MAP_PRIVATE | MAP_FIXED, fd, offset + SEGMENT + header.data_size) != MAP_FAILED
        && (!header.notes_size || (notes = (u8*)map_askew(fd, offset + SEGMENT + header.data_size + header.code_size, header.notes_size + header.prebuilt_size)) != MAP_FAILED)
        && (!header.shapes_size || mmap((P)SHAPES, header.shapes_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_FIXED, fd, offset + SEGMENT + header.shapes) != MAP_FAILED)
        && (!header.built_shapes_size || mmap((P)SHAPES + header.shapes_size, header.built_shapes_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_FIXED, fd, offset + header.heap_offset + header.heap_size) != MAP_FAILED)
        && (!header.heap_size || mmap((P)HEAP, header.heap_size, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_FIXED, fd, offset + header.heap_offset) != MAP_FAILED);
    // Otherwise another path may lead to the file.
    if (!isValid && !imageInMemory.empty() && canMoveMappings())
        isMapped = moveLoadedImage(header), ahead.file = 0;
    const char* failure = isMapped ? nullptr : explainRefusal(errno);
    ColdRead coldReads[32];
    bool hasColdReads = sparing.is_cold && isValid && pread(fd, coldReads, sizeof coldReads, offset + HEADER_OFFSET + sizeof header) == sizeof coldReads;
    close(fd);
    if (failure)
        return failure;
    // The next file would get that number too, and with it what the program prints.
    for (fd = std::max(fd, 0); fd <= STDERR_FILENO; fd++)
        openDevNullIfStdioIsClosed(fd);
    program = header;
    argumentCount = argc;
    arguments = argv;
    protect_relocated();
    choose_layout();
    // Nor would a small heap fill one.
    u64 ownHeap = roundUpToMultipleOf(MAX_SYSTEM_PAGE, HEAP + header.heap_size);
    madvise((P)ownHeap, std::min(state.gap + 2 * HUGE_PAGE + delay_of_huge_pages(), HEAP_END - ownHeap), MADV_NOHUGEPAGE);
    if (hasColdReads)
        read_image_sparingly(coldReads);
    if (header.reads)
        plan_reads();
    else if (header.maps_by_page && (paging.watcher = open_watcher()) >= 0)
        map_all_sparsely();
    if (ahead.file)
        start_ahead(offset, argc == 2 && (!strcmp(argv[1], "--version") || (!strcmp(argv[1], "--help") && !paging.began_cold)));
    signal(SIGPIPE, SIG_IGN);
    signal(SIGXFSZ, SIG_IGN);
    if (isBeforeMain)
        expectCrashes();
    if (header.inlines_files)
        Natives::Files::areInline = true;
    if (header.has_system)
        Natives::Processes::start(), Natives::Threads::start({ (u8*)CODE, header.code_size });
#if ASSERT_ENABLED
    // The assertions of WTF ask for the thread, which can only be set up on its own stack.
    Thread::currentSingleton();
    JSC::AssertNoGC::initialize();
#endif
    return nullptr;
}

static void enterImage(decltype(&Fast::start) start)
{
    // Objects on the stack need 32-bit addresses too.
    switchStack(&engineStack, (P)state.stack_top, start);
    if (getenv("BUN_STATIC_STATS"))
        fputs("starting the engine\n", stderr);
#if ASSERT_ENABLED
    forgetAssertNoGC();
#endif
    if (program.has_system)
        Natives::Foreign::beforeEngine(), Natives::Processes::beforeEngine();
    for (spareDescriptors.isSettled = true; spareDescriptors.count;)
        close(spareDescriptors.all[--spareDescriptors.count]);
    Bun::suspendFirstFaultHandler();
    awaitsEngine = true;
}

// Returns why the image cannot be mapped, or null once the program needs the engine.
static ALWAYS_INLINE const char* runImage(const char* path, u64 offset, int argc, char** argv)
{
    const char* failure = REMOVABLE(mapImage)(path, offset, argc, argv);
    if (!failure)
        REMOVABLE(enterImage)(OF_RUNTIME(start));
    return failure;
}

size_t Natives::Processes::heapSize() { return (state.used_pages - (program.checking ? Checked::enclosed_pages : Fast::enclosed_pages)) * PAGE + state.outside_bytes; }

// For a build that records. See src/parts/orders.ts.
extern "C" const char* Bun__StaticTier__newOrderFile()
{
    u64 profile = !awaitsEngine ? 0 : program.checking ? Checked::parts.profile
                                                       : Fast::parts.profile;
    if (!profile)
        return nullptr;
    static NeverDestroyed<std::string> path = std::string((P)profile) + ".engine/XXXXXX.order";
    int fd = mkostemps(path->data(), strlen(".order"), O_CLOEXEC);
    return fd < 0 ? nullptr : (close(fd), path->c_str());
}

// Only the first caller gets it, which is the generated entry point.
extern "C" JSC::JSObject* Bun__StaticTier__takeExchange(JSC::JSGlobalObject* globalObject)
{
    if (heldEntry.stage == HeldEntry::Loading) [[unlikely]] {
        return JSC::JSNativeStdFunction::create(globalObject->vm(), globalObject, 1, {}, [](JSC::JSGlobalObject*, JSC::CallFrame* frame) {
            heldEntry.hold(frame->argument(0));
            return JSC::encodedJSUndefined();
        });
    }
    if (!std::exchange(awaitsEngine, false))
        return nullptr;
    Natives::Processes::keepEnvironment();
    if (program.has_system)
        Natives::Processes::afterEngineStarted();
    return OF_RUNTIME(new_binding)(globalObject);
}

extern "C" JSC::JSObject* Bun__StaticTier__withoutElements(JSC::JSGlobalObject* globalObject, JSC::JSObject* object)
{
    if (object->classInfo() != StaticTierArray::info() || object->getArrayLength() <= 1024)
        return object;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSC::JSValue handler = StaticTierArray::proxyOf(object)->handler();
    JSC::JSValue method = handler.get(globalObject, JSC::Identifier::fromString(globalObject->vm(), "withoutElements"_s));
    RETURN_IF_EXCEPTION(scope, nullptr);
    JSC::JSValue copy = JSC::call(globalObject, method, handler, JSC::ArgList(), "not a wrapper"_s);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return JSC::asObject(copy);
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__wholeOf(JSC::EncodedJSValue value, bool isForSearch)
{
    JSC::JSObject* object = JSC::JSValue::decode(value).getObject();
    return object && Bun__StaticTier__isWrapper(value) ? JSC::JSValue::encode(wholeOf(object, isForSearch)) : value;
}

extern "C" void Bun__StaticTier__expectHandler(JSC::EncodedJSValue handler)
{
    if (likenessOf)
        expectHandler(JSC::JSValue::decode(handler));
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__takeResult(JSC::EncodedJSValue given, bool subscribes)
{
    return likenessOf ? JSC::JSValue::encode(takeResult(JSC::JSValue::decode(given), subscribes)) : given;
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__readerOf(JSC::EncodedJSValue wrapper, uint32_t epoch)
{
    return JSC::JSValue::encode(readerOf(JSC::asObject(JSC::JSValue::decode(wrapper)), epoch));
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__likenessOf(JSC::JSGlobalObject*, JSC::EncodedJSValue value)
{
    return likenessOf ? JSC::JSValue::encode(likenessOf(JSC::asObject(JSC::JSValue::decode(value)))) : value;
}

extern "C" void Bun__StaticTier__expectRealms(bool hasTimeout)
{
    if (likenessOf)
        OF_RUNTIME(expect_realms)(hasTimeout);
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__peek(JSC::JSObject* wrapper, JSC::EncodedJSValue key)
{
    return likenessOf ? JSC::JSValue::encode(OF_RUNTIME(peek_member)(wrapper, JSC::JSValue::decode(key), false)) : 0;
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__peekFlags(JSC::JSObject* wrapper, JSC::EncodedJSValue key)
{
    return likenessOf ? JSC::JSValue::encode(OF_RUNTIME(peek_member)(wrapper, JSC::JSValue::decode(key), true)) : 0;
}

extern "C" void Bun__StaticTier__noteSource(const WTF::String& text)
{
    if (likenessOf && noteSource)
        noteSource(text);
    else if (heldEntry.stage == HeldEntry::Held)
        heldEntry.sources->append(text);
}

extern "C" void Bun__StaticTier__noteStore(JSC::JSObject* object, const JSC::PropertyName& key)
{
    if (likenessOf && noteStore)
        noteStore(object, key);
}

extern "C" void Bun__StaticTier__observe(JSC::JSGlobalObject* globalObject, const WTF::String& name, JSC::EncodedJSValue module, bool isNested)
{
    if (!likenessOf || !observer || observer->globalObject() != globalObject)
        return;
    JSC::MarkedArgumentBuffer args;
    args.append(JSC::jsString(globalObject->vm(), name));
    args.append(JSC::JSValue::decode(module));
    args.append(JSC::jsBoolean(isNested));
    KeepLastMatch kept { globalObject };
    JSC::call(globalObject, observer, JSC::getCallData(observer), JSC::jsUndefined(), args);
}

extern "C" void Bun__StaticTier__anchor(JSC::EncodedJSValue encoded)
{
    if (auto value = JSC::JSValue::decode(encoded); likenessOf && value && value.isObject())
        OF_RUNTIME(anchor_wrapper)(JSC::asObject(value));
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__lastingWasmBuffer(JSC::ArrayBuffer* buffer)
{
    return JSC::JSValue::encode(likenessOf ? OF_RUNTIME(lasting_wasm_buffer)(buffer) : JSC::JSValue());
}

// "nativeHooks" of engine.js, if the program of this thread has a static tier.
extern "C" JSC::EncodedJSValue Bun__StaticTier__hooks()
{
    return likenessOf ? JSC::JSValue::encode(OF_RUNTIME(native_hooks)()) : 0;
}

extern "C" bool Bun__StaticTier__isRunning()
{
    return arguments;
}

// Since the program has started, or 0 before that.
extern "C" uint64_t Bun__StaticTier__nanoseconds()
{
    timespec now;
    clock_gettime(CLOCK_MONOTONIC, &now);
    return startOfClock ? now.tv_sec * 1'000'000'000ull + now.tv_nsec - static_cast<uint64_t>(startOfClock * 1e6) : 0;
}

// The engine fits what it reserves to a limit on addresses, but not to one on what is writable. This is what the latter leaves, or 0 if it does not matter.
extern "C" size_t Bun__StaticTier__writableBytesLeft()
{
    if (!arguments || !lean.is_on)
        return 0;
    auto [addresses, writable] = still_allowed();
    return writable < std::min(addresses, UNLIMITED / 2) ? writable + 1 : 0;
}

// Under a limit, a program that has yet to start is not refused for what the engine would need.
extern "C" bool Bun__StaticTier__mayDoWithoutEngine()
{
    return lean.is_on && !arguments;
}

extern "C" bool Bun__StaticTier__hasFrames()
{
    return likenessOf;
}

extern "C" void Bun__StaticTier__addFrames(JSC::JSObject* error, WTF::String* stack, unsigned count)
{
    if (likenessOf)
        *stack = OF_RUNTIME(with_static_frames)(error, *stack, count);
}

extern "C" void Bun__StaticTier__addCallSites(JSC::JSObject* error, JSC::MarkedArgumentBuffer* sites)
{
    if (likenessOf)
        OF_RUNTIME(add_static_sites)(error, *sites);
}

extern "C" void Bun__StaticTier__noteCapture(JSC::JSObject* error)
{
    if (likenessOf)
        OF_RUNTIME(note_capture)(error);
}

extern "C" void Bun__StaticTier__expectPreloads()
{
    heldEntry.stage = HeldEntry::Expected;
}

extern "C" BunString Bun__VM__entryRootKey(void*);
static String keyOfEntry(JSC::JSGlobalObject* globalObject)
{
    return Bun__VM__entryRootKey(defaultGlobalObject(globalObject)->bunVM()).toWTFString();
}

extern "C" void Bun__StaticTier__willRunPreloads(JSC::JSGlobalObject* globalObject)
{
    if (heldEntry.stage != HeldEntry::Expected)
        return;
    heldEntry.stage = HeldEntry::Loading;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    JSC::VM::SynchronousModuleQueueScope queue(globalObject->vm());
    JSC::loadAndEvaluateModule(globalObject, keyOfEntry(globalObject), nullptr, nullptr);
    scope.releaseAssertNoException();
    JSC::JSModuleLoader::drainSynchronousModuleQueue(globalObject);
    scope.releaseAssertNoException();
    RELEASE_ASSERT(heldEntry.rest);
    heldEntry.stage = HeldEntry::Held;
    heldEntry.sources = new WTF::Vector<String>;
}

static NEVER_INLINE bool connectHeldEntry(const String& module)
{
    auto starts = { "node:net"_s, "node:tls"_s, "node:_tls"_s, "node:http"_s, "node:_http"_s, "node:dns"_s, "node:dgram"_s, "node:diagnostics_channel"_s };
    if (std::ranges::none_of(starts, [&](auto start) { return module.startsWith(start); }))
        return true;
    auto* globalObject = heldEntry.rest->globalObject();
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    // It must not stop halfway.
    if (static_cast<char*>(currentStackPointer()) < static_cast<char*>(vm.softStackLimit()) + 640 * KB)
        return JSC::throwStackOverflowError(globalObject, scope), false;
    JSC::DeferTerminationForAWhile uninterrupted(vm);
    auto* contexts = globalObject->m_asyncContextData.get();
    auto context = contexts->getInternalField(0);
    heldEntry.stage = HeldEntry::Connected;
    heldEntry.run();
    for (auto& text : *heldEntry.sources) {
        if (!scope.exception())
            Bun__StaticTier__noteSource(text);
    }
    contexts->putInternalField(vm, 0, context);
    auto* exception = scope.exception();
    if (!exception)
        return true;
    // The preload may catch it, but the program cannot run.
    JSC::gcProtect(exception);
    heldEntry.hold(JSC::JSNativeStdFunction::create(vm, globalObject, 0, {}, [exception](JSC::JSGlobalObject* globalObject, JSC::CallFrame*) {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        return JSC::throwVMError(globalObject, scope, exception->value());
    }));
    return false;
}

// Returns false if it has thrown.
static ALWAYS_INLINE bool connectForPreload(const String& module)
{
    return heldEntry.stage != HeldEntry::Held || connectHeldEntry(module);
}

extern "C" bool Bun__StaticTier__holdsEntry()
{
    return heldEntry.stage >= HeldEntry::Loading;
}

static NEVER_INLINE JSC::JSPromise* continueHeldEntry(JSC::JSGlobalObject* globalObject, const WTF::String& key, JSC::JSPromise* loaded)
{
    if (!loaded || key != keyOfEntry(globalObject))
        return loaded;
    if (heldEntry.result)
        return heldEntry.result;
    auto& vm = globalObject->vm();
    auto* run = JSC::JSNativeStdFunction::create(vm, globalObject, 0, {}, [](JSC::JSGlobalObject* globalObject, JSC::CallFrame*) {
        // A module does not run in the context of what has loaded it.
        globalObject->m_asyncContextData.get()->putInternalField(globalObject->vm(), 0, JSC::jsUndefined());
        heldEntry.stage = HeldEntry::Unexpected;
        delete heldEntry.sources;
        return JSC::JSValue::encode(heldEntry.run());
    });
    auto* result = JSC::JSPromise::create(vm, globalObject->promiseStructure());
    JSC::gcProtect(heldEntry.result = result);
    result->markAsHandled();
    loaded->performPromiseThenExported(vm, globalObject, run, JSC::jsUndefined(), result);
    return result;
}

extern "C" JSC::JSPromise* Bun__StaticTier__continueEntry(JSC::JSGlobalObject* globalObject, const WTF::String& key, JSC::JSPromise* loaded)
{
    return heldEntry.rest || heldEntry.result ? continueHeldEntry(globalObject, key, loaded) : loaded;
}

extern "C" void Bun__StaticTier__noteModule(JSC::EncodedJSValue module, const WTF::String& name)
{
    if (connectForPreload(name) && likenessOf && noteModule)
        noteModule(JSC::JSValue::decode(module), name);
}

extern "C" JSC::JSObject* Bun__StaticTier__importedExports(JSC::JSObject* module)
{
    JSC::JSObject* exports = likenessOf && noteModule ? noteModule(module, emptyString()).getObject() : nullptr;
    return exports ? exports : module;
}

extern "C" void Bun__StaticTier__noteImport(const WTF::String& key)
{
    if (connectForPreload(key) && likenessOf && noteModule && (key.startsWith("node:"_s) || key == "bun:sqlite"_s || key == "ws"_s))
        noteModule(JSC::jsNull(), key);
}

extern "C" void Bun__StaticTier__noteGraph()
{
    if (likenessOf)
        hasGraphs = true;
}

extern "C" bool Bun__StaticTier__passTimer(JSC::CallFrame* frame, WTF::ASCIILiteral name, JSC::EncodedJSValue* result)
{
    return likenessOf && passTimer && passTimer(frame, name, result);
}

extern "C" void Bun__StaticTier__noteChangedText(const void* payload, uint32_t id, uint32_t kind, WTF::StringImpl* name, WTF::StringImpl* value, uint32_t pairs)
{
    if (likenessOf && noteChangedText)
        noteChangedText(payload, id, kind, name, value, pairs);
}

extern "C" void Bun__StaticTier__noteDisposal()
{
    if (likenessOf && noteDisposal)
        noteDisposal();
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__optionOf(JSC::JSObject* wrapper, JSC::EncodedJSValue key, JSC::EncodedJSValue receiver)
{
    return JSC::JSValue::encode(optionOf(wrapper, JSC::JSValue::decode(key), JSC::JSValue::decode(receiver)));
}

extern "C" JSC::EncodedJSValue Bun__StaticTier__ownOrPrototype(JSC::JSGlobalObject* caller, JSC::JSObject* wrapper, const JSC::PropertyName& name)
{
    return Bun::StaticTierGuard::ownOrPrototype(caller, wrapper, OF_RUNTIME(handler_of)(wrapper), name);
}

extern "C" bool Bun__StaticTier__isOrdinary(JSC::JSObject* wrapper)
{
    return isOrdinary(wrapper);
}

extern "C" bool Bun__StaticTier__isNamespace(JSC::JSObject* object)
{
    return Bun__StaticTier__isWrapper(JSC::JSValue::encode(object)) && isNamespace(object);
}

extern "C" bool Bun__StaticTier__hasLikeness(JSC::EncodedJSValue value)
{
    return likenessOf && OF_RUNTIME(has_likeness)(JSC::asObject(JSC::JSValue::decode(value)));
}

extern "C" bool Bun__StaticTier__isWrapper(JSC::EncodedJSValue value)
{
    return likenessOf && OF_RUNTIME(handler_of)(JSC::asObject(JSC::JSValue::decode(value)));
}

extern "C" bool Bun__StaticTier__isPristine(JSC::EncodedJSValue value)
{
    return likenessOf && OF_RUNTIME(is_pristine)(JSC::asObject(JSC::JSValue::decode(value)));
}

template<typename T> constexpr char letterOf = std::is_void_v<T> ? 'v' : std::is_same_v<T, f64> ? 'd'
    : std::is_same_v<T, B>                                                                      ? 'b'
    : std::is_same_v<T, i32> || std::is_same_v<T, u32>                                          ? 'w'
                                                                                                : 'i';
template<typename Result, typename... Parameters> static void describeFunction(const char* name, const char* effects, Result (*fast)(Parameters...), void* checked)
{
    const char letters[] = { letterOf<Result>, letterOf<Parameters>..., 0 };
    printf("function %s %s %s %lu %lu\n", name, letters, effects, (u64)fast, (u64)checked);
}

#define X(name, effects) (void*)Checked::name,
static void* const checkedFunctions[] = { RUNTIME_FUNCTIONS(X) };
#undef X

static void describe(void* const* checked)
{
#define X(name, effects) describeFunction(#name, #effects, Fast::name, *checked++);
    RUNTIME_FUNCTIONS(X)
#undef X
#define X(_, name, code) printf("shortcut %s %s\n", #name, code);
    SHORTCUTS(X, )
#undef X
#define X(name, link) printf("link %s\n", link);
    PART_LINKS(X)
#undef X
#define X(name) printf("field %s\n", #name);
    PROGRAM_FIELDS(X)
#undef X
#define X(name) printf("constant %s %lu\n", #name, (u64)(name));
    SHARED_CONSTANTS(X)
#undef X
#ifdef STACK_CANARY
    puts("constant HAS_CANARIES 1");
#endif
    Natives::describe();
}

#include "static_tier/engines.h"
#include "static_tier/lowering.h"

static std::string readInput()
{
    std::string text;
    if (struct stat file; !fstat(0, &file))
        text.reserve(file.st_size);
    char chunk[1 << 16];
    while (size_t length = fread(chunk, 1, sizeof chunk, stdin))
        text.append(chunk, length);
    return text;
}

// Functions, with an empty line behind each, from stdin to machine code on stdout.
static void assemble(bool links)
{
    std::string text = readInput();
    WTF::Vector<std::string_view> functions;
    for (size_t at = 0, end; (end = text.find("\n\n", at)) != text.npos; at = end + 2)
        functions.append(std::string_view(text).substr(at, end - at));
#if defined(JSC_STATIC_CODE_HAS_SITES)
    bool makesSites = !links && !getenv("BUN_STATIC_NO_SITES");
#else
    bool makesSites = false;
#endif
    WTF::Vector<std::string> lowered(functions.size(), [&](size_t n) { return WordLowering(makesSites).run(functions[n]); });
    for (size_t n = 0; n < functions.size(); n++) {
        if (lowered[n].size())
            functions[n] = lowered[n];
    }
    auto code = links ? JSC::callRemovable<JSC::RemovableFeature::ImageCompiler, JSC::RemovedFeatureStub::Abort, JSC::AOT::compileStaticCode>(functions.span(), (u32)CODE)
                      : JSC::callRemovable<JSC::RemovableFeature::ImageCompiler, JSC::RemovedFeatureStub::Abort, JSC::AOT::compileUnlinkedStaticCode>(functions.span());
    fwrite(code.span().data(), 1, code.size(), stdout);
}

// The build finds this in the executable by its name and fills it in.
[[gnu::used]] static volatile struct {
    char name[24];
    u64 offset, hasPayload, hasSystem, plansReads, rehearsal;
    // How far behind this the system has loaded the image, if it has. See src/segments.ts.
    u64 distance, size;
    // The second is 1 if a start from the disk only reads ahead, and 2 if it also reads small pieces.
    u64 hasWorkers, readsSparingly;
    // Only ld.so reads this. See "keepVersions" there.
    char versions[64];
} embedded = { "bun static tier image:", 0, 0, 0, 0, 0, 0, 0, 0, 0, {} };
static P loadedImage() { return embedded.distance ? (P)&embedded + embedded.distance : nullptr; }
// A tool may have moved it.
static u64 offsetOfImage() { return (embedded.distance ? offset_in_file(loadedImage()) : 0) ?: embedded.offset; }

// A program with runtime/system uses threads, signals and the terminal, so it waits until Bun has set up the process and parsed its options.
extern "C" bool Bun__StaticTier__isEmbedded(bool isProcessReady)
{
    return embedded.offset && isProcessReady == !!embedded.hasSystem;
}
// It is 2 with --exec-argv.
extern "C" bool Bun__StaticTier__hasNoOptions() { return embedded.hasSystem == 1; }

// What an executable without a payload compiles has the offset too, but is another program.
static bool hasOwnImage() { return embedded.offset && embedded.hasPayload == !!*Bun__getStandaloneModuleGraphELFVaddr(); }

// As env_var.rs reads a feature flag. It may be too early for getenv(), and for the tracer that makes the order file.
static ALWAYS_INLINE bool isToBeBun(char** variables)
{
    for (size_t length = strlen(names.beBun); *variables; variables++) {
        if (strncmp(*variables, names.beBun, length) || (*variables)[length] != '=')
            continue;
        auto value = StringView::fromLatin1(*variables + length + 1);
        return std::ranges::none_of(std::array { ""_s, "0"_s, "false"_s, "no"_s, "off"_s }, [&](ASCIILiteral no) { return equalIgnoringASCIICase(value, no); });
    }
    return false;
}
// Only the payload tells which module fork() has asked for.
static bool mayRunOtherEntry(int argc, char** argv) { return embedded.hasPayload && argc > 1 && !strncmp(argv[1], names.fork, sizeof names.fork - 1); }

// The plans are for the pages that the static program uses.
static void planPages()
{
    static bool isDone;
    if ((!embedded.plansReads && !embedded.readsSparingly) || Natives::Threads::pidOfProgram || std::exchange(isDone, true))
        return;
    // A rehearsal goes by offsets in the file, and maps all of that once more.
    bool isRehearsed = embedded.rehearsal && offsetOfImage() == embedded.offset && (!lean.is_on || still_allowed().addresses > 32 * embedded.rehearsal);
    if (embedded.readsSparingly && !isRehearsed)
        begin_sparing(names.self, offsetOfImage(), !!embedded.plansReads, embedded.readsSparingly == 2);
    if (embedded.plansReads)
        plan_reads_of_bun(names.self, embedded.offset, embedded.plansReads == 2 || embedded.rehearsal % 2, isRehearsed);
    if (isRehearsed)
        load_rehearsal(names.self, embedded.rehearsal);
}

#if !ASAN_ENABLED
// The heap of libc starts anywhere in the gigabyte behind the executable, unless that place is taken. The initializer of any library may use it.
extern "C" void Bun__StaticTier__reserveAddresses(int argc, char** argv, char** variables)
{
    // The arguments of a compiled executable are its program's.
    bool namesImage = argc > 2 && !strcmp(argv[1], names.command) && argv[2][0] != '-';
    if (hasOwnImage() ? namesImage || !isToBeBun(variables) : namesImage && (isToBeBun(variables) || !*Bun__getStandaloneModuleGraphELFVaddr()))
        claim_addresses();
}
[[gnu::used, gnu::section(".preinit_array")]] static auto* reserveFirst = Bun__StaticTier__reserveAddresses;
#endif

#ifdef BUN_HARDENED
extern "C" void Bun__StaticTier__denyWriteExecute();
#else
// As "write_execute::deny" of compiled_program.rs, which only runs once the engine starts, and needs the allocator.
static void Bun__StaticTier__denyWriteExecute()
{
    constexpr unsigned long setMDWE = 65, refuseExecGain = 1, noInherit = 2;
    [[gnu::used]] static char path[] = "/proc/sys/kernel/arch";
    int error = errno;
    bool isTranslated = false;
    if (int fd = isX86_64() ? open(path, O_RDONLY | O_CLOEXEC) : -1; fd >= 0) {
        char name[6] {};
        isTranslated = syscall(SYS_read, fd, name, sizeof name) > 0 && memcmp(name, "x86_64", sizeof name);
        close(fd);
    }
    // This fails and changes nothing if the parent has set it for all its children.
    if (!isTranslated)
        syscall(SYS_prctl, setMDWE, refuseExecGain | noInherit, 0ul, 0ul, 0ul);
    errno = error;
}
#endif

extern "C" void Bun__StaticTier__runEmbedded(int argc, char** argv, bool isEntryKnown)
{
    if (arguments || !hasOwnImage() || (!isEntryKnown && mayRunOtherEntry(argc, argv)))
        return;
    planPages();
    Bun__StaticTier__denyWriteExecute();
    imageInMemory = { loadedImage(), embedded.size };
    const char* failure = runImage(names.self, offsetOfImage(), argc, argv);
    // There may be no /proc, or its link may lead to ld.so. The caller chooses this path, so it is not for a process with more privileges.
    if (failure && (errno == ENOENT || errno == ENOEXEC) && !getauxval(AT_SECURE))
        failure = runImage((const char*)getauxval(AT_EXECFN), offsetOfImage(), argc, argv);
    if (failure) {
        fprintf(stderr, "fatal: cannot map the static program: %s\n", failure);
        _exit(70);
    }
    // The engine needs much more of Bun.
    REMOVABLE(end_sparing)(true);
    REMOVABLE(work_ahead)(WITH_ENGINE);
}

// Setting up the allocator touches a megabyte, and most programs never use it. `main` knows what the two variables mean.
extern "C" void Bun__StaticTier__runBeforeInitializers(int argc, char** argv)
{
    if (embedded.hasWorkers && hasOwnImage() && !isToBeBun(environ))
        REMOVABLE(Natives::Threads::startZygote)();
    // The main thread has read all that.
    if (Natives::Threads::pidOfProgram)
        return;
    if ((embedded.plansReads || embedded.readsSparingly) && hasOwnImage() && !isToBeBun(environ) && !mayRunOtherEntry(argc, argv))
        planPages();
    if (Bun__StaticTier__isEmbedded(false) && !getenv(names.beBun) && !getenv(names.noOrphans)) {
        isBeforeMain = true;
        Bun__StaticTier__runEmbedded(argc, argv, false);
        isBeforeMain = false;
    }
}

extern "C" void Bun__StaticTier__runCommand(int argc, char** argv, void (*initializeEngine)())
{
    if (!strcmp(argv[0], "--describe"))
        REMOVABLE(describe)(IF_CHECKED(addressInRuntime<checkedFunctions>)());
    else if (!strcmp(argv[0], "--rename") && argc == 6)
        _exit(!JSC::callRemovable<Bun::Feature::StaticCommand, JSC::RemovedFeatureStub::Abort, StaticEngines::renameEntry>(argv[1], argv[2], argv[3], argv[4], argv[5]));
    else if (!strcmp(argv[0], "--solve") && argc == 2)
        JSC::callRemovable<Bun::Feature::StaticCommand, JSC::RemovedFeatureStub::Abort, StaticSolver::solve>(argv[1]);
    else if (!strcmp(argv[0], "--optimize"))
        JSC::callRemovable<Bun::Feature::StaticCommand, JSC::RemovedFeatureStub::Abort, StaticOptimizer::optimize>(std::string_view(readInput()));
    else if (!strcmp(argv[0], "--assemble")) {
        bool links = argc < 2 || strcmp(argv[1], "--unlinked");
        // With that, the caller says that it can read them.
        if (!links && (argc < 3 || strcmp(argv[2], "--live-words"))) {
            fputs("error: this bun-static is older than this Bun: --unlinked needs --live-words\n", stderr);
            _exit(1);
        }
        initializeEngine();
        assemble(links);
    } else {
        fprintf(stderr, "error: cannot run the static image \"%s\": %s\n", argv[0], runImage(argv[0], 0, argc, argv) ?: "it needs AOT");
        _exit(1);
    }
    _exit(fflush(stdout) || ferror(stdout));
}

} // namespace Bun::StaticTier

#pragma clang attribute pop

#else

extern "C" bool Bun__StaticTier__isEmbedded(bool) { return false; }
extern "C" bool Bun__StaticTier__hasNoOptions() { return false; }
extern "C" const char* Bun__StaticTier__newOrderFile() { return nullptr; }
extern "C" JSC::JSObject* Bun__StaticTier__takeExchange(JSC::JSGlobalObject*) { return nullptr; }
extern "C" JSC::EncodedJSValue Bun__StaticTier__likenessOf(JSC::JSGlobalObject*, JSC::EncodedJSValue value) { return value; }
extern "C" JSC::EncodedJSValue Bun__StaticTier__optionOf(JSC::JSObject*, JSC::EncodedJSValue, JSC::EncodedJSValue) { return {}; }
extern "C" JSC::EncodedJSValue Bun__StaticTier__ownOrPrototype(JSC::JSGlobalObject*, JSC::JSObject*, const JSC::PropertyName&) { return 0; }
extern "C" JSC::JSObject* Bun__StaticTier__withoutElements(JSC::JSGlobalObject*, JSC::JSObject* object) { return object; }
extern "C" bool Bun__StaticTier__isOrdinary(JSC::JSObject*) { return true; }
extern "C" JSC::EncodedJSValue Bun__StaticTier__wholeOf(JSC::EncodedJSValue value, bool) { return value; }
extern "C" void Bun__StaticTier__expectHandler(JSC::EncodedJSValue) {}
extern "C" JSC::EncodedJSValue Bun__StaticTier__takeResult(JSC::EncodedJSValue given, bool) { return given; }
extern "C" JSC::EncodedJSValue Bun__StaticTier__readerOf(JSC::EncodedJSValue, uint32_t) { return JSC::encodedJSUndefined(); }
extern "C" bool Bun__StaticTier__isNamespace(JSC::JSObject*) { return false; }
extern "C" bool Bun__StaticTier__hasLikeness(JSC::EncodedJSValue) { return false; }
extern "C" bool Bun__StaticTier__isWrapper(JSC::EncodedJSValue) { return false; }
extern "C" bool Bun__StaticTier__isPristine(JSC::EncodedJSValue) { return false; }
extern "C" void Bun__StaticTier__expectRealms(bool) {}
extern "C" void Bun__StaticTier__noteSource(const WTF::String&) {}
extern "C" JSC::EncodedJSValue Bun__StaticTier__hooks() { return 0; }
extern "C" void Bun__StaticTier__noteStore(JSC::JSObject*, const JSC::PropertyName&) {}
extern "C" void Bun__StaticTier__observe(JSC::JSGlobalObject*, const WTF::String&, JSC::EncodedJSValue, bool) {}
extern "C" JSC::EncodedJSValue Bun__StaticTier__peek(JSC::JSObject*, JSC::EncodedJSValue) { return 0; }
extern "C" JSC::EncodedJSValue Bun__StaticTier__peekFlags(JSC::JSObject*, JSC::EncodedJSValue) { return 0; }
extern "C" void Bun__StaticTier__anchor(JSC::EncodedJSValue) {}
extern "C" JSC::EncodedJSValue Bun__StaticTier__lastingWasmBuffer(JSC::ArrayBuffer*) { return {}; }
extern "C" void Bun__StaticTier__expectTimeouts(bool) {}
extern "C" uint64_t Bun__StaticTier__firstTimeout() { return 0; }
extern "C" bool Bun__StaticTier__hasArrivals(uint64_t) { return false; }
extern "C" bool Bun__StaticTier__takeArrivals(uint64_t, uint64_t) { return false; }
extern "C" bool Bun__StaticTier__hasWorkLeft() { return false; }
extern "C" bool Bun__StaticTier__hasPoll() { return false; }
extern "C" bool Bun__StaticTier__watches(int) { return false; }
extern "C" bool Bun__StaticTier__fireTimeouts(uint64_t) { return false; }
extern "C" bool Bun__StaticTier__putTasksFirst(size_t, bool) { return false; }
extern "C" bool Bun__StaticTier__hasNewTasks() { return false; }
extern "C" bool Bun__StaticTier__postTasks() { return false; }
extern "C" void Bun__StaticTier__afterPoll() {}
extern "C" void Bun__StaticTier__afterTimers() {}
extern "C" void Bun__StaticTier__awaitReport(JSC::JSGlobalObject*, bool) {}
extern "C" void Bun__StaticTier__takeRejections(JSC::JSGlobalObject*) {}
extern "C" uint64_t Bun__StaticTier__runEntry(JSC::JSGlobalObject*) { return 0; }
extern "C" bool Bun__StaticTier__runTimer(JSC::EncodedJSValue, JSC::EncodedJSValue, JSC::EncodedJSValue) { return false; }
extern "C" bool Bun__StaticTier__runImmediates(bool, bool, bool) { return false; }
extern "C" bool Bun__StaticTier__isRunning() { return false; }
extern "C" uint64_t Bun__StaticTier__nanoseconds() { return 0; }
extern "C" void Bun__StaticTier__beforeWrite() {}
extern "C" void Bun__StaticTier__noteChangedText(const void*, uint32_t, uint32_t, WTF::StringImpl*, WTF::StringImpl*, uint32_t) {}
extern "C" bool Bun__StaticTier__isNearLimit() { return false; }
extern "C" size_t Bun__StaticTier__mostLength() { return 0; }
extern "C" size_t Bun__StaticTier__writableBytesLeft() { return 0; }
extern "C" bool Bun__StaticTier__mayDoWithoutEngine() { return false; }
extern "C" bool Bun__StaticTier__hasFrames() { return false; }
extern "C" void Bun__StaticTier__addFrames(JSC::JSObject*, WTF::String*, unsigned) {}
extern "C" void Bun__StaticTier__addCallSites(JSC::JSObject*, JSC::MarkedArgumentBuffer*) {}
extern "C" void Bun__StaticTier__noteCapture(JSC::JSObject*) {}
extern "C" void Bun__StaticTier__noteDisposal() {}
extern "C" void Bun__StaticTier__noteGraph() {}
extern "C" bool Bun__StaticTier__passTimer(JSC::CallFrame*, WTF::ASCIILiteral, JSC::EncodedJSValue*) { return false; }
extern "C" void Bun__StaticTier__noteModule(JSC::EncodedJSValue, const WTF::String&) {}
extern "C" JSC::JSObject* Bun__StaticTier__importedExports(JSC::JSObject* module) { return module; }
extern "C" void Bun__StaticTier__noteImport(const WTF::String&) {}
extern "C" void Bun__StaticTier__willRunPreloads(JSC::JSGlobalObject*) {}
extern "C" bool Bun__StaticTier__holdsEntry() { return false; }
extern "C" JSC::JSPromise* Bun__StaticTier__continueEntry(JSC::JSGlobalObject*, const WTF::String&, JSC::JSPromise* loaded) { return loaded; }
extern "C" const char* Bun__StaticTier__workingDirectory() { return nullptr; }
extern "C" void Bun__StaticTier__runEmbedded(int, char**, bool) {}
extern "C" void Bun__StaticTier__runBeforeInitializers(int, char**) {}
extern "C" void Bun__StaticTier__runCommand(int, char**, void (*)()) {}

#endif
