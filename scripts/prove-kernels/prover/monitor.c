// An illegal instruction at either end of an `asm!` block has its contract checked.
#define _GNU_SOURCE
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <ucontext.h>

static __thread uint64_t witnesses[1 << 12], variables[VARIABLES];
#include "contracts.h"

static struct Kernel {
    const char* name;
    uint64_t site, instance;
    const char* (*ways[2][3])(const uint64_t* registers);
    uint64_t count;
} kernels[] = { KERNELS, {} };
static __thread struct Kernel* entered;

void prove_witness(uint64_t index, uint64_t value) { witnesses[index] = value; }

static int check(uint64_t site, int is_exit, const uint64_t* registers, int reports)
{
    for (struct Kernel* it = kernels; it->name; it++) {
        if (is_exit ? it != entered : it->site != site || it->instance != witnesses[INSTANCE])
            continue;
        if (!it->ways[is_exit][0])
            return 1;
        for (int way = 0; it->ways[is_exit][way]; way++) {
            const char* violated = it->ways[is_exit][way](registers);
            if (!violated) {
                it->count += !is_exit;
                entered = it;
                return 1;
            }
            if (reports)
                fprintf(stderr, "%s, %s %d: not `%s`\n", it->name, is_exit ? "exit" : "entry", way, violated);
        }
    }
    return 0;
}

static void trap(int signal, siginfo_t* info, void* context)
{
    mcontext_t* machine = &((ucontext_t*)context)->uc_mcontext;
#ifdef __x86_64__
    static const int order[] = { REG_RAX, REG_RCX, REG_RDX, REG_RBX, REG_RSP, REG_RBP, REG_RSI, REG_RDI, REG_R8, REG_R9,
        REG_R10, REG_R11, REG_R12, REG_R13, REG_R14, REG_R15 };
    uint64_t registers[16], *pc = (uint64_t*)&machine->gregs[REG_RIP];
    for (int index = 0; index < 16; index++)
        registers[index] = machine->gregs[order[index]];
#else
    uint64_t *registers = (uint64_t*)machine->regs, *pc = (uint64_t*)&machine->pc;
#endif
    const uint8_t* mark = (const uint8_t*)*pc + 4;
    if (memcmp(mark, "PK", 2) || !check(mark[2], mark[3], registers, 0)) {
        check(mark[2], mark[3], registers, 1);
        abort();
    }
    *pc += 8;
}

static void report(void)
{
    for (struct Kernel* it = kernels; it->name; it++)
        fprintf(stderr, "checked %s: %llu\n", it->name, (unsigned long long)it->count);
}

__attribute__((constructor)) static void install(void)
{
    sigaction(SIGILL, &(struct sigaction) { .sa_sigaction = trap, .sa_flags = SA_SIGINFO }, 0);
    atexit(report);
}
