/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDER ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL THE COPYRIGHT HOLDER OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "VM.h"
#include <wtf/ForbidHeapAllocation.h>
#include <wtf/Noncopyable.h>

namespace JSC {

// A job has no frame. This tells a stack walk the realm of the running jobs, and where the frames of whoever drains the queue begin.
class MicrotaskRealmScope {
    WTF_MAKE_NONCOPYABLE(MicrotaskRealmScope);
    WTF_FORBID_HEAP_ALLOCATION;
public:
    MicrotaskRealmScope(VM& vm, JSGlobalObject* realm)
        : m_vm(vm)
        , m_realm(realm)
        , m_outerEntryFrame(vm.topEntryFrame)
        , m_previous(std::exchange(s_current, this))
    {
    }

    ~MicrotaskRealmScope() { s_current = m_previous; }

    static const MicrotaskRealmScope* current(VM& vm) { return s_current && &s_current->m_vm == &vm ? s_current : nullptr; }

    JSGlobalObject* realm() const { return m_realm; }
    EntryFrame* outerEntryFrame() const { return m_outerEntryFrame; }

private:
    static inline thread_local MicrotaskRealmScope* s_current { nullptr };

    VM& m_vm;
    JSGlobalObject* m_realm;
    EntryFrame* m_outerEntryFrame;
    MicrotaskRealmScope* m_previous;
};

} // namespace JSC
