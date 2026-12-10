// The static tier runs a program before JavaScriptCore starts. Its compiler is packages/bun-static.
#include "root.h"

#if OS(LINUX) && defined(__GLIBC__) && !defined(BUN_HARDENED) && __has_include(<JavaScriptCore/AOTStaticCode.h>)

#include <JavaScriptCore/AOTRemovableFeature.h>
#include <JavaScriptCore/AOTStaticCode.h>
#include <fcntl.h>
#include <fenv.h>
#include <math.h>
#include <poll.h>
#include <signal.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <sys/syscall.h>
#include <unistd.h>
#if CPU(X86_64)
#include <emmintrin.h>
#endif

extern "C" const char* Bun__errnoName(int);
extern "C" uint64_t* Bun__getStandaloneModuleGraphELFVaddr();

#pragma clang fp contract(off)
#pragma clang diagnostic ignored "-Wc++11-narrowing"
#pragma clang diagnostic ignored "-Wsign-compare"
// The runtime is on a stack that the sanitizer does not know. `--check` has checks of its own.
#pragma clang attribute push(__attribute__((no_sanitize("address", "undefined"))), apply_to = function)

namespace Bun::StaticTier {

#include "static_tier/layout.h"

static void* outerStack;
static int argumentCount;
static char** arguments;
// Whether running the program again from its start could be noticed.
static bool hasEffects;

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

[[noreturn]] RARE void die(const char* message)
{
    bool fallsBack = program.has_fallback && !hasEffects;
    if (!fallsBack || getenv("BUN_STATIC_STATS"))
        fprintf(stderr, "%s: %s\n", fallsBack ? "falling back" : "fatal", message);
    if (fallsBack)
        leaveStack(outerStack);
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

// An overflow may be inside of malloc. That call gets room to finish, and the next generated instruction faults.
static void onFault(int, siginfo_t* info, void*)
{
    static bool overflowed;
    u64 address = (u64)info->si_addr;
    if (overflowed && address - CODE < program.code_size)
        die("unsupported: stack overflow");
    overflowed = STACK_BOTTOM - address <= STACK_GUARD
        && !mprotect((P)(STACK_BOTTOM - STACK_GUARD), STACK_GUARD, PROT_READ | PROT_WRITE)
        && !mprotect((P)CODE, program.code_size, PROT_NONE);
    if (!overflowed)
        signal(SIGSEGV, SIG_DFL);
}

// Returns why the image cannot be mapped, or null if the program has to start over in the next tier.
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
    if (isMapped) {
        program = header;
        argumentCount = argc;
        arguments = argv;
        stack_t stack { .ss_sp = state.signal_stack, .ss_flags = 0, .ss_size = sizeof state.signal_stack }, oldStack;
        struct sigaction action {}, oldAction;
        action.sa_sigaction = onFault;
        action.sa_flags = SA_SIGINFO | SA_ONSTACK | SA_NODEFER;
        sigaltstack(&stack, &oldStack);
        sigaction(SIGSEGV, &action, &oldAction);
        signal(SIGPIPE, SIG_IGN);
        signal(SIGXFSZ, SIG_IGN);
        // Objects on the stack need 32-bit addresses too.
        enterStack(&outerStack, HEAP, header.checking ? Checked::start : Fast::start);
        sigaction(SIGSEGV, &oldAction, nullptr);
        sigaltstack(&oldStack, nullptr);
    }
    if (base != MAP_FAILED)
        munmap(base, reserved);
    return failure;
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
    u64 offset;
} embedded = { "bun static tier image:", 0 };

extern "C" bool Bun__StaticTier__isEmbedded() { return embedded.offset; }

extern "C" void Bun__StaticTier__runEmbedded(int argc, char** argv)
{
    const char* failure = runImage("/proc/self/exe", embedded.offset, argc, argv);
    // What a --strict executable compiles has the offset too, but its payload has moved the image away.
    bool fallsBack = *Bun__getStandaloneModuleGraphELFVaddr();
    if (failure && (!fallsBack || getenv("BUN_STATIC_STATS")))
        fprintf(stderr, "%s: cannot map the static program: %s\n", fallsBack ? "falling back" : "fatal", failure);
    if (!fallsBack)
        _exit(70);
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
extern "C" void Bun__StaticTier__runEmbedded(int, char**) {}
extern "C" void Bun__StaticTier__runCommand(int, char**, void (*)()) {}

#endif
