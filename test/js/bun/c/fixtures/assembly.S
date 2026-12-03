#include "assembly.h"
# a comment that isn't a directive
	.include "assembly.inc"
	.text
#ifdef __x86_64__
#ifdef _WIN32
#define FIRST %ecx
#else
#define FIRST %edi
#endif
#define IMMEDIATE(x) $x
#define ADD(a, b) \
	addl a, b

FUNCTION(add_fifteen) /* comment */
	movl $FIVE, %eax // another
	ADD(FIRST,
	    %eax)
	addl IMMEDIATE(FIVE), %eax
	addl $(FIVE * 2 - 5), %PASTE(e, ax) # it's fine
	jmp PASTE(1, f)
	ud2
1:	ret

.macro sum a, b=2
	movl $\a, %eax
	addl $\b, %eax
.endm
FUNCTION(by_macro)
	sum 40
	ret

FUNCTION(calls_c)
#ifdef _WIN32
	.seh_proc calls_c
	subq $40, %rsp
	.seh_stackalloc 40
	.seh_endprologue
	call from_c
	addq $40, %rsp
	ret
	.seh_endproc
#else
	.cfi_startproc
	pushq %rbx
	.cfi_adjust_cfa_offset 8
	call NAME(from_c)
	popq %rbx
	ret
	.cfi_endproc
#endif

FUNCTION(counts_to_ten)
	xorl %eax, %eax
1:	incl %eax
	cmpl $PASTE(1, 0), %eax
	jne 1b
	ret

FUNCTION(included)
	movl $included_value, %eax
	ret

FUNCTION(chooses)
	movslq FIRST, %rax
	leaq 9f(%rip), %rdx
	movslq (%rdx,%rax,4), %rax
	addq %rdx, %rax
	jmp *%rax
	.irp n, 1, 2, 3
\n:	movl $\n * 11, %eax
	ret
	.endr
#else
#define ADD(a, b) \
	add a, a, b

FUNCTION(add_fifteen) /* comment */
	add w0, w0, #FIVE // another
	ADD(w0,
	    #FIVE)
	add PASTE(w, 0), w0, #(FIVE * 2 - 5)
	b PASTE(1, f)
	brk #1
1:	ret

.macro sum a, b=2
	mov w0, #\a
	add w0, w0, #\b
.endm
FUNCTION(by_macro)
	sum 40
	ret

FUNCTION(calls_c)
#ifdef _WIN32
	.seh_proc calls_c
	stp x29, x30, [sp, #-16]!
	.seh_save_fplr_x 16
	.seh_endprologue
	bl from_c
	.seh_startepilogue
	ldp x29, x30, [sp], #16
	.seh_save_fplr_x 16
	.seh_endepilogue
	ret
	.seh_endproc
#else
	.cfi_startproc
	stp x29, x30, [sp, #-16]!
	.cfi_adjust_cfa_offset 16
	bl NAME(from_c)
	ldp x29, x30, [sp], #16
	ret
	.cfi_endproc
#endif

FUNCTION(counts_to_ten)
	mov w0, wzr
1:	add w0, w0, #1
	cmp w0, #PASTE(1, 0)
	b.ne 1b
	ret

FUNCTION(included)
	ldr w0, =included_value
	ret
	.ltorg

FUNCTION(chooses)
	adr x1, 9f
	ldrsw x0, [x1, w0, sxtw #2]
	add x0, x0, x1
	br x0
	.irp n, 1, 2, 3
\n:	mov w0, #\n * 11
	ret
	.endr
#endif
	.p2align 2
9:	.long 1b - 9b, 2b - 9b, 3b - 9b

	.data
	.globl NAME(message), NAME(table)
NAME(message):
	.asciz "FIVE is not replaced; /* nor */ # this"
	.p2align 3
NAME(table):
	.quad FIVE, NAME(message), 0x10 + FIVE, 2f - 1f
1:	.rept 3
	.byte 1, 'a'
	.endr
	.if FIVE > 4
	.fill 2, 2, 7
	.else
	.error "no"
	.endif
2:
#ifdef __ELF__
	.section .note.GNU-stack,"",%progbits
#endif
