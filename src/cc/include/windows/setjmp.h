#pragma once
#include <vcruntime.h>
#define _INC_SETJMP
#define _JMP_BUF_DEFINED
#ifdef _M_X64
typedef struct __declspec(align(16)) _SETJMP_FLOAT128 {
    unsigned long long Part[2];
} SETJMP_FLOAT128;
#define _JBLEN 16
typedef SETJMP_FLOAT128 _JBTYPE;
typedef struct _JUMP_BUFFER {
    unsigned long long Frame, Rbx, Rsp, Rbp, Rsi, Rdi, R12, R13, R14, R15, Rip;
    unsigned long MxCsr;
    unsigned short FpCsr, Spare;
    SETJMP_FLOAT128 Xmm6, Xmm7, Xmm8, Xmm9, Xmm10, Xmm11, Xmm12, Xmm13, Xmm14, Xmm15;
} _JUMP_BUFFER;
#else
#define _JBLEN 24
typedef unsigned long long _JBTYPE;
typedef struct _JUMP_BUFFER {
    unsigned long long Frame, Reserved, X19, X20, X21, X22, X23, X24, X25, X26, X27, X28, Fp, Lr, Sp;
    unsigned int Fpcr, Fpsr;
    double D[8];
} _JUMP_BUFFER;
#endif
typedef _JBTYPE jmp_buf[_JBLEN];
#define setjmp _setjmp
int _setjmp(jmp_buf);
_Noreturn void longjmp(jmp_buf, int);
