// Runs one instruction for each record that it reads, and writes the record back as that leaves it.
#define _GNU_SOURCE
#include <setjmp.h>
#include <signal.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
#include <sys/mman.h>

enum { PAGE = 4096, EDGE = 128, FAULT = 2 };
// Pages with nothing around them.
#define CODE ((uint8_t*)0x10000000)
#define DATA ((uint8_t*)0x10002000)

_Alignas(16) struct {
#ifdef __x86_64__
    uint64_t gprs[16];
#else
    uint64_t gprs[32];
#endif
    uint8_t vectors[512];
    uint64_t flags, code_len, outcome;
    uint8_t code[16], first_data[EDGE], last_data[EDGE];
} record;
uint64_t saved[32];
static sigjmp_buf on_fault;

void run(void), fell_through(void), jumped(void);

#ifdef __x86_64__
asm(".intel_syntax noprefix\n"
    ".macro all_registers with_gpr, with_vector\n"
    ".set at, 0\n"
    ".irp r, rax, rcx, rdx, rbx, rsp, rbp, rsi, rdi, r8, r9, r10, r11, r12, r13, r14, r15\n"
    "\\with_gpr \\r\n"
    ".set at, at + 8\n"
    ".endr\n"
    ".irp r, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15\n"
    "\\with_vector ymm\\r\n"
    ".set at, at + 32\n"
    ".endr\n"
    ".endm\n"
    ".macro load_gpr r\n mov \\r, [rip + record + at]\n .endm\n"
    ".macro save_gpr r\n mov [rip + record + at], \\r\n .endm\n"
    ".macro load_vector r\n vmovdqu \\r, [rip + record + at]\n .endm\n"
    ".macro save_vector r\n vmovdqu [rip + record + at], \\r\n .endm\n"
    "run:\n"
    ".irp r, rbx, rbp, r12, r13, r14, r15\n push \\r\n .endr\n"
    "mov [rip + saved], rsp\n"
    "push [rip + record + 640]\n"
    "popfq\n"
    "all_registers load_gpr, load_vector\n"
    "jmp [rip + 2f]\n"
    "2: .quad 0x10000000\n"
    "fell_through:\n"
    "mov qword ptr [rip + record + 656], 0\n"
    "jmp 3f\n"
    "jumped:\n"
    "mov qword ptr [rip + record + 656], 1\n"
    "3:\n"
    "all_registers save_gpr, save_vector\n"
    "mov rsp, [rip + saved]\n"
    "pushfq\n"
    "pop [rip + record + 640]\n"
    ".irp r, r15, r14, r13, r12, rbp, rbx\n pop \\r\n .endr\n"
    "vzeroupper\n"
    "ret\n"
    ".att_syntax\n");

static void jump_from(uint8_t* at, void (*to)(void))
{
    memcpy(at, "\xFF\x25\0\0\0\0", 6);
    memcpy(at + 6, &to, 8);
}

#else
// The thread pointer is the only place for x0 once the instruction has run.
asm(".macro all_registers with\n"
    ".irp r, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, "
    "28, 29, 30, 31\n"
    "\\with q\\r, [x0, #256 + 16 * \\r]\n"
    ".if \\r % 31\n"
    "\\with x\\r, [x0, #8 * \\r]\n"
    ".endif\n"
    ".endr\n"
    ".endm\n"
    ".macro callee_saved with\n"
    "ldr x0, =saved\n"
    ".irp r, 8, 9, 10, 11, 12, 13, 14, 15\n \\with d\\r, [x0, #8 * \\r]\n .endr\n"
    ".irp r, 1, 2, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30\n \\with x\\r, [x0, #8 * \\r]\n .endr\n"
    ".endm\n"
    ".macro finish outcome\n"
    "msr tpidr_el0, x0\n"
    "ldr x0, =record\n"
    "all_registers str\n"
    "mov x1, #\\outcome\n str x1, [x0, #784]\n"
    "mrs x1, tpidr_el0\n str x1, [x0]\n"
    "mov x1, sp\n str x1, [x0, #248]\n"
    "mrs x1, nzcv\n str x1, [x0, #768]\n"
    "callee_saved ldr\n"
    "mov sp, x1\n msr tpidr_el0, x2\n"
    "ret\n"
    ".endm\n"
    "run:\n"
    "mov x1, sp\n mrs x2, tpidr_el0\n"
    "callee_saved str\n"
    "ldr x0, =record\n"
    "ldr x1, [x0, #248]\n mov sp, x1\n"
    "ldr x1, [x0, #768]\n msr nzcv, x1\n"
    "all_registers ldr\n"
    "ldr x0, [x0]\n"
    "b code\n"
    "fell_through: finish 0\n"
    "jumped: finish 1\n"
    ".ltorg\n");

static void jump_from(uint8_t* at, void (*to)(void))
{
    *(uint32_t*)at = 0x14000000 | ((uint8_t*)to - at) / 4 & 0x3FFFFFF;
}
#endif

static void fault(int signal) { siglongjmp(on_fault, signal); }

int main(void)
{
    static uint8_t stack[1 << 16];
    sigaltstack(&(stack_t) { .ss_sp = stack, .ss_size = sizeof stack }, 0);
    for (int* signal = (int[]) { SIGSEGV, SIGBUS, SIGILL, SIGTRAP, SIGFPE, 0 }; *signal; signal++)
        sigaction(*signal, &(struct sigaction) { .sa_handler = fault, .sa_flags = SA_ONSTACK }, 0);
    mmap(CODE, 4 * PAGE, PROT_NONE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_FIXED, -1, 0);
    mprotect(CODE, PAGE, PROT_READ | PROT_WRITE | PROT_EXEC);
    mprotect(DATA, PAGE, PROT_READ | PROT_WRITE);
    while (fread(&record, sizeof record, 1, stdin)) {
        if (memcmp(CODE, record.code, record.code_len)) {
            memcpy(CODE, record.code, record.code_len);
            jump_from(CODE + record.code_len, fell_through);
            jump_from(CODE + 64, jumped);
            __builtin___clear_cache((char*)CODE, (char*)CODE + 128);
        }
        memcpy(DATA, record.first_data, EDGE);
        memcpy(DATA + PAGE - EDGE, record.last_data, EDGE);
        if (sigsetjmp(on_fault, 1))
            record.outcome = FAULT;
        else
            run();
        memcpy(record.first_data, DATA, EDGE);
        memcpy(record.last_data, DATA + PAGE - EDGE, EDGE);
        fwrite(&record, sizeof record, 1, stdout);
    }
}
