// For runtime/system/ffi.js.
#include "Foreign.h"

#ifdef HAS_STATIC_TIER

#include "BunSignalActions.h"
#include "headers-handwritten.h"
#include <dlfcn.h>
#include <wtf/SetForScope.h>

extern "C" char __executable_start[], etext[];
extern "C" void bun_note_terminals_early();
extern "C" void* Bun__FFI__replaceSignalFunction(void*);
extern "C" bool Bun__StaticFiles__writeLibrary(const char* name, size_t, BunString* path);

namespace Bun::StaticTier::Natives::Foreign {

uint64_t (*enter)(uint32_t, const uint64_t*);

// The result goes to the registers of both an integer and a float.
// clang-format off
[[gnu::naked, gnu::noinline]] static void entries()
{
#if CPU(X86_64)
#define ENTRY_SIZE 10
    asm(".set .Lindex, 0\n .rept %c0\n .byte 0xb8\n .long .Lindex\n .byte 0xe9\n .long 1f - . - 4\n .set .Lindex, .Lindex + 1\n .endr\n"
        "1: push %%rbp; mov %%rsp, %%rbp; sub $128, %%rsp;"
        "mov %%rdi, (%%rsp); mov %%rsi, 8(%%rsp); mov %%rdx, 16(%%rsp); mov %%rcx, 24(%%rsp); mov %%r8, 32(%%rsp); mov %%r9, 40(%%rsp)\n"
        ".irp n, 0, 1, 2, 3, 4, 5, 6, 7\n movq %%xmm\\n, 64 + 8 * \\n(%%rsp)\n .endr\n"
        "mov %%eax, %%edi; mov %%rsp, %%rsi; call *%c1(%%rip); movq %%rax, %%xmm0; leave; ret" : : "i"(entryCount), "i"(&enter));
#else
#define ENTRY_SIZE 8
    asm(".set .Lindex, 0\n .rept %c0\n mov w9, .Lindex\n b 1f\n .set .Lindex, .Lindex + 1\n .endr\n"
        "1: stp x29, x30, [sp, -16]!\n mov x29, sp\n stp x0, x1, [sp, -128]!\n stp x2, x3, [sp, 16]\n stp x4, x5, [sp, 32]\n stp x6, x7, [sp, 48]\n"
        "stp d0, d1, [sp, 64]\n stp d2, d3, [sp, 80]\n stp d4, d5, [sp, 96]\n stp d6, d7, [sp, 112]\n"
        "mov w0, w9\n mov x1, sp\n adrp x9, %c1\n ldr x9, [x9, :lo12:%c1]\n blr x9\n fmov d0, x0\n mov sp, x29\n ldp x29, x30, [sp], 16\n ret" : : "i"(entryCount), "S"(&enter));
#endif
}

// As a variadic function, in case it is one.
[[gnu::naked, gnu::noinline]] void call(uint64_t*, uint64_t, uint64_t, std::atomic<void*>*)
{
#if CPU(X86_64)
    asm("push %rbp; mov %rsp, %rbp; push %rdi; push %rsi; lea 3f(%rip), %rax; mov %rax, (%rcx); inc %rdx; and $-2, %rdx; jz 2f\n"
        "1: pushq 136(%rdi, %rdx, 8); dec %rdx; jnz 1b\n"
        "2:\n .irp n, 0, 1, 2, 3, 4, 5, 6, 7\n movq 64 + 8 * \\n(%rdi), %xmm\\n\n .endr\n"
        "mov 8(%rdi), %rsi; mov 16(%rdi), %rdx; mov 24(%rdi), %rcx; mov 32(%rdi), %r8; mov 40(%rdi), %r9; mov (%rdi), %rdi; mov $8, %eax; call *-16(%rbp)\n"
        "3: mov -8(%rbp), %rcx; mov %rax, (%rcx); movq %xmm0, 64(%rcx); leave; ret");
#else
    asm("stp x29, x30, [sp, -32]!\n mov x29, sp\n str x0, [sp, 16]\n adr x9, 3f\n str x9, [x3]\n mov x9, x1\n add x2, x2, 1\n ands x2, x2, -2\n b.eq 2f\n"
        "1: add x3, x0, x2, lsl 3\n ldp x4, x5, [x3, 128]\n stp x4, x5, [sp, -16]!\n subs x2, x2, 2\n b.ne 1b\n"
        "2: ldp d0, d1, [x0, 64]\n ldp d2, d3, [x0, 80]\n ldp d4, d5, [x0, 96]\n ldp d6, d7, [x0, 112]\n"
        "ldp x6, x7, [x0, 48]\n ldp x4, x5, [x0, 32]\n ldp x2, x3, [x0, 16]\n ldp x0, x1, [x0]\n blr x9\n"
        "3: ldr x9, [x29, 16]\n str x0, [x9]\n str d0, [x9, 64]\n mov sp, x29\n ldp x29, x30, [sp], 32\n ret");
#endif
}
// clang-format on

static uint64_t addressOfEntry(uint32_t index) { return (uint64_t)entries + ENTRY_SIZE * index; }

// Without a library, it is one that the process has already.
static uint64_t addressOfSymbol(uint64_t library, std::string name)
{
    return (uint64_t)Bun__FFI__replaceSignalFunction(dlsym(library ? (void*)library : RTLD_DEFAULT, name.c_str()));
}

// Where a library of the executable has been written, or else the name itself. It is empty if that has failed.
static String pathOfLibrary(std::string name)
{
    BunString path = { BunStringTag::Empty, {} };
    Files::Bun__StaticFiles__prepare(true);
    if (!Bun__StaticFiles__writeLibrary(name.data(), name.size(), &path))
        return emptyString();
    return WTF::move(path).transferToWTFString();
}

static Vector<std::pair<int, struct sigaction>>* savedHandlers;

// A library may change "environ", of which Bun has made a copy by then.
static char **copiedEnvironment, **changedEnvironment;

static std::span<char*> variablesIn(char** list)
{
    size_t count = 0;
    while (list && list[count])
        count++;
    return { list, count };
}

void prepareProcess()
{
    savedHandlers = new std::remove_pointer_t<decltype(savedHandlers)>;
    Processes::keepEnvironment();
    copiedEnvironment = Processes::startupEnvironment();
    Processes::shareDirectory();
    expectCompiledCode();
    setvbuf(stdout, nullptr, _IONBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (!Threads::pidOfProgram)
        bun_note_terminals_early();
}

bool handlesSignal(uint32_t index, int number)
{
    if (number < 1 || number >= NSIG || (number >= SIGILL && number <= SIGFPE) || number == SIGSEGV || number == SIGSYS)
        return false;
    SetForScope keepsError(errno, errno);
    struct sigaction action;
    return !setSignalAction(number, nullptr, &action) && (uint64_t)action.sa_handler == addressOfEntry(index);
}

void beforeEngine()
{
    if (copiedEnvironment && (!environ || !std::ranges::equal(variablesIn(environ), variablesIn(copiedEnvironment))))
        changedEnvironment = std::exchange(environ, copiedEnvironment);
    for (int number = 1; savedHandlers && number < NSIG; number++) {
        struct sigaction action;
        if (setSignalAction(number, nullptr, &action) || action.sa_handler == SIG_DFL || action.sa_handler == SIG_IGN)
            continue;
        if (auto* code = (char*)action.sa_handler; code < __executable_start || code >= etext || (uint64_t)code - addressOfEntry(0) < ENTRY_SIZE * entryCount)
            savedHandlers->append({ number, action });
    }
}

// For each of the signals up to SIGSEGV.
static struct sigaction *firstActions, *actionsOfEngine;

static bool passFaultToEngine(int number, siginfo_t* info, void* context)
{
    static thread_local bool isPassing;
    if (!actionsOfEngine || (number != SIGSEGV && number != SIGBUS && number != SIGILL) || !(actionsOfEngine[number].sa_flags & SA_SIGINFO) || isPassing)
        return false;
    // The action that has led here was only for once.
    if (struct sigaction present; !setSignalAction(number, nullptr, &present) && present.sa_handler == SIG_DFL)
        setSignalAction(number, actionsOfEngine + number, nullptr);
    SetForScope scope(isPassing, true);
    return actionsOfEngine[number].sa_sigaction(number, info, context), true;
}

static void relayFault(int number, siginfo_t* info, void* context)
{
    if (!passFaultToEngine(number, info, context))
        firstActions[number].sa_sigaction(number, info, context);
}

void relayFaults()
{
    firstActions = new struct sigaction[SIGSEGV + 1]();
    suspendFirstFaultHandler();
    for (int number : { SIGILL, SIGBUS, SIGSEGV }) {
        sigaction(number, nullptr, firstActions + number);
        if (auto action = firstActions[number]; action.sa_flags & SA_SIGINFO)
            action.sa_sigaction = relayFault, sigaction(number, &action, nullptr);
    }
    resumeFirstFaultHandler();
}

void afterEngineStarted()
{
    if (!savedHandlers)
        return;
    if (environ == copiedEnvironment)
        environ = changedEnvironment;
    actionsOfEngine = new struct sigaction[SIGSEGV + 1]();
    for (int number : { SIGILL, SIGBUS, SIGSEGV })
        setSignalAction(number, nullptr, actionsOfEngine + number);
    for (auto& [number, action] : std::exchange(*savedHandlers, {})) {
        if (number != g_wtfConfig.sigThreadSuspendResume)
            setSignalAction(number, &action, nullptr);
    }
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(addressOfEntry), STATIC_NATIVE(addressOfSymbol), STATIC_NATIVE(pathOfLibrary) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Foreign

#endif
