/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#include <wtf/Platform.h>

#if ENABLE(CODE_GENERATION)

#include "CCallHelpers.h"
#include <wtf/ForbidHeapAllocation.h>
#include <wtf/UnalignedAccess.h>

namespace JSC { namespace AOT {

class ImageAssembler : public CCallHelpers {
    WTF_FORBID_HEAP_ALLOCATION;
public:
    ImageAssembler()
    {
#if ENABLE(RETURN_ADDRESS_SIGNING)
        m_assembler.signLinkRegisterFromHereOn();
#endif
    }
};

inline bool isValidIndirectCallTarget([[maybe_unused]] std::span<const uint8_t> code, [[maybe_unused]] size_t offset)
{
#if ENABLE(BRANCH_TARGET_IDENTIFICATION)
    return ARM64Assembler::isValidIndirectCallTarget(WTF::unalignedLoad<uint32_t>(code.subspan(offset, sizeof(uint32_t)).data()));
#else
    return true;
#endif
}

inline bool isValidIndirectJumpTarget([[maybe_unused]] std::span<const uint8_t> code, [[maybe_unused]] size_t offset)
{
#if ENABLE(BRANCH_TARGET_IDENTIFICATION)
    return ARM64Assembler::isValidIndirectJumpTarget(WTF::unalignedLoad<uint32_t>(code.subspan(offset, sizeof(uint32_t)).data()));
#else
    return true;
#endif
}

} } // namespace JSC::AOT

#endif // ENABLE(CODE_GENERATION)
