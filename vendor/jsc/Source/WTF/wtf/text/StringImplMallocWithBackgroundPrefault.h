/*
 * Copyright (C) 2026 Apple Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <wtf/FastMalloc.h>
#include <wtf/text/StringImpl.h>

namespace WTF {

// For a buffer that is written from start to end and then adopted by a StringImpl. A helper thread
// faults a large one in ahead of the writes; see pas_prefault_supply.h.
#if ENABLE(MALLOC_HEAP_BREAKDOWN) || BUSE(HARDENED_MALLOC)
// (With domains the characters of a string have a domain of their own, which StringImplMalloc names and fastMalloc does not.)
using StringImplMallocWithBackgroundPrefault = StringImplMalloc;
#else
struct StringImplMallocWithBackgroundPrefault : StringImplMalloc {
    static constexpr bool buffersAreFreeableByStringImplMalloc = true;

    static void* malloc(size_t size)
    {
        return fastMallocWithBackgroundPrefault(size, bmalloc::CompactAllocationMode::Compact);
    }

    static void* tryMalloc(size_t size)
    {
        void* result;
        if (tryFastMallocWithBackgroundPrefault(size, bmalloc::CompactAllocationMode::Compact).getValue(result))
            return result;
        return nullptr;
    }
};
#endif

} // namespace WTF

using WTF::StringImplMallocWithBackgroundPrefault;
