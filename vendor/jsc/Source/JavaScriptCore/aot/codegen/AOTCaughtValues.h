/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTID.h"
#include <algorithm>
#include <utility>
#include <wtf/BitVector.h>
#include <wtf/Vector.h>

namespace JSC { namespace AOT { namespace Typed {

// Finds the caught values that a function does nothing with but throw them again.
class CaughtValues {
    WTF_MAKE_NONCOPYABLE(CaughtValues);
public:
    CaughtValues() = default;

    void noteUse(ValueID value) { m_used.set(value.index()); }
    void noteThrowOutOfFunction(ValueID value) { m_leaving.set(value.index()); }
    void noteFlow(ValueID from, ValueID to) { m_flows.append({ from, to }); }

    void finish()
    {
        uint32_t numberOfTargets = 0;
        for (const Flow& flow : m_flows)
            numberOfTargets = std::max(numberOfTargets, flow.to.index() + 1);
        if (!numberOfTargets)
            return;
        Vector<uint32_t> lastFlowInto;
        lastFlowInto.fill(0, numberOfTargets);
        for (uint32_t i = 0; i < m_flows.size(); ++i)
            m_flows[i].previousPlusOne = std::exchange(lastFlowInto[m_flows[i].to.index()], i + 1);

        Vector<uint32_t, 32> marked;
        for (size_t value : m_used)
            marked.append(value);
        for (size_t value : m_leaving)
            marked.append(value);
        while (!marked.isEmpty()) {
            uint32_t value = marked.takeLast();
            if (value >= numberOfTargets)
                continue;
            bool isUsed = m_used.get(value);
            bool isLeaving = m_leaving.get(value);
            for (uint32_t next = lastFlowInto[value]; next; next = m_flows[next - 1].previousPlusOne) {
                uint32_t from = m_flows[next - 1].from.index();
                bool isNew = isUsed && !m_used.set(from);
                isNew |= isLeaving && !m_leaving.set(from);
                if (isNew)
                    marked.append(from);
            }
        }
    }

    bool isOnlyThrownAgain(ValueID value) const { return !m_used.get(value.index()); }
    bool isThrownOutOfFunction(ValueID value) const { return m_leaving.get(value.index()); }

private:
    struct Flow {
        ValueID from;
        ValueID to;
        uint32_t previousPlusOne { 0 };
    };

    BitVector m_used;
    BitVector m_leaving;
    Vector<Flow, 16> m_flows;
};

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
