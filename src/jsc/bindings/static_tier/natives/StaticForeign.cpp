// For runtime/system/ffi.js.
#include "Foreign.h"

#ifdef HAS_STATIC_TIER

#include "BunSignalActions.h"
#include "headers-handwritten.h"
#include <dlfcn.h>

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

void prepareProcess()
{
    savedHandlers = new std::remove_pointer_t<decltype(savedHandlers)>;
    expectCompiledCode();
    setvbuf(stdout, nullptr, _IONBF, 0);
    setvbuf(stderr, nullptr, _IONBF, 0);
    if (!Threads::pidOfProgram)
        bun_note_terminals_early();
}

void saveSignalHandlers()
{
    for (int number = 1; savedHandlers && number < NSIG; number++) {
        struct sigaction action;
        if (sigaction(number, nullptr, &action) || action.sa_handler == SIG_DFL || action.sa_handler == SIG_IGN)
            continue;
        if (auto* code = (char*)action.sa_handler; code < __executable_start || code >= etext || (uint64_t)code - addressOfEntry(0) < ENTRY_SIZE * entryCount)
            savedHandlers->append({ number, action });
    }
}

void restoreSignalHandlers()
{
    if (!savedHandlers)
        return;
    for (auto& [number, action] : std::exchange(*savedHandlers, {})) {
        if (number != g_wtfConfig.sigThreadSuspendResume)
            sigaction(number, &action, nullptr);
    }
}

std::span<const Native> all()
{
    static constexpr Native natives[] = { STATIC_NATIVE(addressOfEntry), STATIC_NATIVE(addressOfSymbol), STATIC_NATIVE(pathOfLibrary) };
    return natives;
}

} // namespace Bun::StaticTier::Natives::Foreign

#endif
