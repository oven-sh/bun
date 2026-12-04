#if defined(__APPLE__)
.section __TEXT,__const
#define BUN_SYM(x) _##x
#elif defined(_WIN32)
.section .rdata,"dr"
#define BUN_SYM(x) x
#else
.pushsection .note.GNU-stack, "", %progbits
.popsection
.section .rodata,"a",%progbits
#define BUN_SYM(x) x
#endif

.globl BUN_SYM(bun_python_library)
.globl BUN_SYM(bun_python_library_end)
.p2align 4
BUN_SYM(bun_python_library):
.incbin "python-library.bin"
BUN_SYM(bun_python_library_end):

#if defined(__linux__)
/* An executable that replaces itself with the one whose path is appended to it. As the loader of another program, it makes the path of that the first argument. See installation.rs. */
#if defined(__x86_64__)
#define MACHINE 62
#define LOADER "/lib/ld-musl-x86_64.so.1"
#else
#define MACHINE 183
#define LOADER "/lib/ld-musl-aarch64.so.1"
#endif
#define AT_EXECFN 31 /* After AT_ENTRY. */
#define OFFSET(label) (label - bun_python_launcher)
#define SEGMENT(type, start, size, alignment) .long type, 5; .quad OFFSET(start), OFFSET(start), OFFSET(start), size, size, alignment

.globl bun_python_launcher
.globl bun_python_launcher_end
.p2align 4
bun_python_launcher:
.ascii "\177ELF\2\1\1\0\0\0\0\0\0\0\0\0"
.short 3, MACHINE
.long 1
.quad OFFSET(.Lentry), OFFSET(.Lsegments), 0
.long 0
.short 64, 56, (.Lsegments_end - .Lsegments) / 56, 0, 0, 0
.Lsegments:
#if defined(BUN_MUSL)
/* Installers of packages find out about the C library from the loader that sys.executable names. */
SEGMENT(6, .Lsegments, .Lsegments_end - .Lsegments, 8)
SEGMENT(3, .Lloader, .Lloader_end - .Lloader, 1)
SEGMENT(2, .Ldynamic, .Lhash - .Ldynamic, 8)
#endif
SEGMENT(1, bun_python_launcher, OFFSET(bun_python_launcher_end) + 4096, 65536)
.long 0x6474e551, 6; .quad 0, 0, 0, 0, 0, 16
.Lsegments_end:
#if defined(BUN_MUSL)
.Ldynamic:
.quad 4, OFFSET(.Lhash), 5, OFFSET(.Lnothing), 6, OFFSET(.Lnothing), 0, 0
.Lhash:
.long 1, 1
.Lnothing:
.quad 0, 0, 0
.Lloader:
.asciz LOADER
.Lloader_end:
.p2align 2
#endif
.Lentry:
#if defined(__x86_64__)
pop %rax
mov %rsp, %rsi
lea 8(%rsi, %rax, 8), %rdx
mov %rdx, %rcx
1: add $8, %rcx
cmpq $0, -8(%rcx)
jne 1b
lea .Lentry(%rip), %rdi
2: add $16, %rcx
cmp -8(%rcx), %rdi
je 3f
cmpq $AT_EXECFN, -16(%rcx)
jne 2b
push -8(%rcx)
mov %rsp, %rsi
3:
lea .Lpath(%rip), %rdi
mov $59, %eax
syscall
mov $2, %edi
lea .Lmessage(%rip), %rsi
mov $(.Lpath - .Lmessage), %edx
mov $1, %eax
syscall
mov $127, %edi
mov $60, %eax
syscall
#else
ldr x2, [sp]
add x1, sp, #8
add x2, x1, x2, lsl #3
add x2, x2, #8
mov x3, x2
1: ldr x4, [x3], #8
cbnz x4, 1b
adr x0, .Lentry
2: ldp x4, x5, [x3], #16
cmp x5, x0
b.eq 3f
cmp x4, #AT_EXECFN
b.ne 2b
str x5, [x1, #-8]!
3: adr x0, .Lpath
mov x8, #221
svc #0
mov x0, #2
adr x1, .Lmessage
mov x2, #(.Lpath - .Lmessage)
mov x8, #64
svc #0
mov x0, #127
mov x8, #93
svc #0
#endif
.Lmessage:
.ascii "python: the bun executable that this installation belongs to is gone\n"
.Lpath:
bun_python_launcher_end:
#endif
