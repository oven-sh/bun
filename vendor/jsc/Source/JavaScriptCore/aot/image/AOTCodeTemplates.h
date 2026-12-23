/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTRelocation.h"

namespace JSC { namespace AOT {

struct CodeTemplates {
    JS_EXPORT_PRIVATE static std::expected<CodeTemplates, LinkFailure> create(const AssemblerPolicy&, BuildContext*);

    size_t sizeOfVeneer() const { return veneer.bytes.size(); }
    const RelocatableCode& veneerForTarget(std::span<const uint8_t> code, size_t offsetOfTarget) const { return isValidIndirectCallTarget(code, offsetOfTarget) ? veneer : veneerToCodeWithoutBTI; }
    JS_EXPORT_PRIVATE void fillWithBreakpoints(std::span<uint8_t>) const;

    Vector<uint8_t> nearCall;
    Vector<uint8_t> nearJump;
    Vector<uint8_t> returnToCaller;
    Vector<uint8_t> breakpoint;
    RelocatableCode veneer;
    RelocatableCode veneerToCodeWithoutBTI;
};

JS_EXPORT_PRIVATE void fillWithNops(std::span<uint8_t>);

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
