/*
 * Copyright (C) 2012-2025 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE. 
 */

#pragma once

#include "InPlaceInterpreter.h"
#include "LLIntCommon.h"
#include "StructureID.h"
#include <wtf/Assertions.h>
#include <wtf/FastMalloc.h>

#if ENABLE(C_LOOP)
#define OFFLINE_ASM_C_LOOP 1
#define OFFLINE_ASM_ARM64 0
#define OFFLINE_ASM_ARM64E 0
#define OFFLINE_ASM_X86_64 0
#define OFFLINE_ASM_RISCV64 0

#else // ENABLE(C_LOOP)

#define OFFLINE_ASM_C_LOOP 0

#if CPU(X86_64)
#define OFFLINE_ASM_X86_64 1
#else
#define OFFLINE_ASM_X86_64 0
#endif

#if CPU(ARM64)
#define OFFLINE_ASM_ARM64 1
#else
#define OFFLINE_ASM_ARM64 0
#endif

#if CPU(ARM64E)
#define OFFLINE_ASM_ARM64E 1
#undef OFFLINE_ASM_ARM64
#define OFFLINE_ASM_ARM64 0 // Pretend that ARM64 and ARM64E are mutually exclusive to please the offlineasm.
#else
#define OFFLINE_ASM_ARM64E 0
#endif

#if CPU(RISCV64)
#define OFFLINE_ASM_RISCV64 1
#else
#define OFFLINE_ASM_RISCV64 0
#endif

#endif // ENABLE(C_LOOP)

#if ENABLE(RETURN_ADDRESS_SIGNING)
#define OFFLINE_ASM_RETURN_ADDRESS_SIGNING 1
#else
#define OFFLINE_ASM_RETURN_ADDRESS_SIGNING 0
#endif

#if ENABLE(BRANCH_TARGET_IDENTIFICATION)
#define OFFLINE_ASM_BRANCH_TARGET_IDENTIFICATION 1
#else
#define OFFLINE_ASM_BRANCH_TARGET_IDENTIFICATION 0
#endif

#if USE(LARGE_TYPED_ARRAYS)
#define OFFLINE_ASM_LARGE_TYPED_ARRAYS 1
#else
#define OFFLINE_ASM_LARGE_TYPED_ARRAYS 0
#endif

#if CPU(ADDRESS64)
#define OFFLINE_ASM_ADDRESS64 1
#else
#define OFFLINE_ASM_ADDRESS64 0
#endif

#if ASSERT_ENABLED
#define OFFLINE_ASM_ASSERT_ENABLED 1
#else
#define OFFLINE_ASM_ASSERT_ENABLED 0
#endif

#if LLINT_TRACING
#define OFFLINE_ASM_TRACING 1
#else
#define OFFLINE_ASM_TRACING 0
#endif

#define OFFLINE_ASM_GIGACAGE_ENABLED GIGACAGE_ENABLED

#if ENABLE(JIT)
#define OFFLINE_ASM_JIT 1
#else
#define OFFLINE_ASM_JIT 0
#endif

#if ENABLE(JIT_CAGE)
#define OFFLINE_ASM_JIT_CAGE 1
#else
#define OFFLINE_ASM_JIT_CAGE 0
#endif

#if ENABLE(JIT_CAGE_RELAXATION)
#define OFFLINE_ASM_JIT_CAGE_RELAXATION 1
#else
#define OFFLINE_ASM_JIT_CAGE_RELAXATION 0
#endif

#if ENABLE(AOT) && !ENABLE(C_LOOP)
#define OFFLINE_ASM_AOT 1
#else
#define OFFLINE_ASM_AOT 0
#endif

#if ENABLE(WEBASSEMBLY)
#define OFFLINE_ASM_WEBASSEMBLY 1
#else
#define OFFLINE_ASM_WEBASSEMBLY 0
#endif

#if ENABLE(WEBASSEMBLY_OMGJIT)
#define OFFLINE_ASM_WEBASSEMBLY_OMGJIT 1
#else
#define OFFLINE_ASM_WEBASSEMBLY_OMGJIT 0
#endif

#if ENABLE(WEBASSEMBLY_BBQJIT)
#define OFFLINE_ASM_WEBASSEMBLY_BBQJIT 1
#else
#define OFFLINE_ASM_WEBASSEMBLY_BBQJIT 0
#endif

#if HAVE(FAST_TLS)
#define OFFLINE_ASM_HAVE_FAST_TLS 1
#else
#define OFFLINE_ASM_HAVE_FAST_TLS 0
#endif
