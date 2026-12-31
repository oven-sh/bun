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

#include "config.h"
#include "MyaSession.h"

#if ENABLE(LIB_JSC_TOOLS)

#include <stdio.h>
#include <wtf/StdLibExtras.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace Mya {

using JSC::Corpse::Snapshot;

void Session::attach(pid_t pid)
{
    RefPtr<Process> process;
    auto existing = m_processes.find(pid);
    if (existing != m_processes.end())
        process = existing->value;
    else {
        process = Process::create(pid);
        m_processes.add(pid, process);
    }

    if (!process->attach())
        return;

    if (m_currentProcess && m_currentProcess != process)
        m_currentProcess->detach();

    m_currentProcess = WTF::move(process);
    printf("Attached to %d\n", static_cast<int>(m_currentProcess->pid()));
}

void Session::detach()
{
    if (!m_currentProcess) {
        fputs("Not attached to any process.\n", stdout);
        return;
    }
    pid_t pid = m_currentProcess->pid();
    m_currentProcess->detach();
    m_currentProcess = nullptr;
    printf("Detached from %d\n", static_cast<int>(pid));
}

void Session::attachAndSnapshot(pid_t pid)
{
    attach(pid);
    if (m_currentProcess && m_currentProcess->pid() == pid)
        captureSnapshot();
}

void Session::captureSnapshot()
{
    if (!m_currentProcess) {
        fputs("Unable to capture snapshot. Not attached to any process. Use `attach` command or specify `--pid` argument for the snapshot command.\n", stderr);
        return;
    }
    auto snapshot = WTF::makeUnique<Snapshot>(m_currentProcess);
    if (!snapshot->isValid())
        return; // The Snapshot constructor already logged the failure.
    unsigned id = snapshot->id();
    // The map owns the Snapshot and the list only records capture order.
    Snapshot* node = snapshot.get();
    m_snapshotsById.add(id, WTF::move(snapshot));
    m_snapshots.append(node);
    printf("Captured Snapshot #%u of %d\n", id, static_cast<int>(m_currentProcess->pid()));
    useSnapshot(id); // Capturing switches to the new snapshot.
}

void Session::useSnapshot(unsigned id)
{
    if (!snapshotById(id)) {
        fprintf(stderr, "mya: No snapshot #%u\n", id);
        return;
    }
    if (m_currentSnapshot) {
        if (m_currentSnapshot == id)
            printf("Already using snapshot %u\n", id);
        else
            printf("Switching to using snapshot %u\n", id);
    }
    m_currentSnapshot = id;
}

Snapshot* Session::snapshotById(unsigned id) const
{
    auto entry = m_snapshotsById.find(id);
    return entry != m_snapshotsById.end() ? entry->value.get() : nullptr;
}

Snapshot* Session::snapshotInUseOrReport() const
{
    Snapshot* snapshot = snapshotById(m_currentSnapshot);
    if (!snapshot)
        fputs("No snapshot in use. Capture one with `snapshot`, or select one with `snapshot <n>`.\n", stderr);
    return snapshot;
}

bool Session::deleteSnapshot(unsigned id)
{
    Snapshot* snapshot = snapshotById(id);
    if (!snapshot)
        return false;
    // Unlink before dropping the owning entry: the list does not own its
    // nodes, so it must not be left pointing at a destroyed Snapshot.
    m_snapshots.remove(snapshot);
    m_snapshotsById.remove(id);
    if (id == m_currentSnapshot)
        m_currentSnapshot = 0;
    return true;
}

void Session::cleanup()
{
    m_currentProcess = nullptr;
    m_processes.clear();
    // Unlink the non-owning list before destroying the Snapshots it points at.
    m_snapshots.clear();
    m_snapshotsById.clear();
    m_history.close();
}

} // namespace Mya

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(LIB_JSC_TOOLS)
