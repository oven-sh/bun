#pragma once
#include <intrin0.h>
#ifdef _M_X64
#include <immintrin.h>
#else
#include <arm_acle.h>
#include <arm_neon.h>
#ifndef ARM64_SYSREG
#define ARM64_SYSREG(op0, op1, crn, crm, op2) (((op0) & 1) << 14 | ((op1) & 7) << 11 | ((crn) & 15) << 7 | ((crm) & 15) << 3 | ((op2) & 7))
#endif
#define ARM64_FPCR ARM64_SYSREG(3, 3, 4, 4, 0)
#define ARM64_FPSR ARM64_SYSREG(3, 3, 4, 4, 1)
#endif
