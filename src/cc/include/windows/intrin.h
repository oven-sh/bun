#pragma once
#include <intrin0.h>
#ifdef _M_X64
#include <immintrin.h>
#else
#include <arm_acle.h>
#include <arm_neon.h>
#endif
