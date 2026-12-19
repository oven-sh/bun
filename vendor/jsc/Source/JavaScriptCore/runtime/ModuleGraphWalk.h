/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#include <wtf/Compiler.h>

namespace JSC {

enum class ModuleVisit : uint8_t {
    IsOver, // The module was visited before, or its requests have been made.
    WasResumed, // A nested load has gone on with this one.
    EndedLoad,
    Threw,
};

// InnerModuleLoading(state, module), https://tc39.es/ecma262/#sec-InnerModuleLoading, as a loop. JSModuleLoader walks records with it, and
// compiled code the modules of its table.
template<typename State, typename Module>
ALWAYS_INLINE void walkModules(State& state, Module start, const auto& visit, const auto& end)
{
    state.enqueueInnerLoad(start);
    if (state.drainingInnerLoad())
        return;
    state.setDrainingInnerLoad(true);
    while (Module module = state.takeInnerLoad()) {
        switch (visit(module)) {
        case ModuleVisit::IsOver:
            break;
        case ModuleVisit::WasResumed:
            continue;
        case ModuleVisit::EndedLoad:
        case ModuleVisit::Threw:
            state.setDrainingInnerLoad(false);
            return;
        }
        if (!state.takePendingModule()) {
            end(module);
            break;
        }
    }
    state.setDrainingInnerLoad(false);
}

} // namespace JSC
