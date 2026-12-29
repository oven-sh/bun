/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#include "Error.h"
#include "ExceptionHelpers.h"
#include "MarkedBlockCage.h"
#include "VM.h"

namespace JSC {

JS_EXPORT_PRIVATE String describeLimitOfMarkedBlockCage();

ALWAYS_INLINE void didThrowOwedOutOfMemoryError(VM& vm)
{
    vm.traps().setNeedsOutOfMemoryError(false);
    vm.heap.cage().didThrowOutOfMemoryError(vm);
}

ALWAYS_INLINE bool throwOutOfMemoryErrorIfOwed(VM& vm, JSGlobalObject* globalObject, ThrowScope& scope)
{
    if (!vm.traps().needsOutOfMemoryError()) [[likely]]
        return false;
    if (vm.heap.cage().errorWaitsForPoll())
        return false;
    if (vm.heap.cage().owesEndOfProcess()) {
        // As at a poll, a termination that may be thrown here goes first. The debt stays, since a termination can be withdrawn.
        vm.throwTerminationExceptionIfNeeded();
        if (scope.exception() && vm.hasPendingTerminationException())
            return true;
        // End here: making the error may collect, and that collection may take the debt back while the error is on its way.
        didThrowOwedOutOfMemoryError(vm);
        RELEASE_ASSERT_NOT_REACHED();
    }
    throwOutOfMemoryError(globalObject, scope, vm.heap.cage().describeExhaustedLimit().impl());
    didThrowOwedOutOfMemoryError(vm);
    return true;
}

} // namespace JSC
