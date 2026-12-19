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

#if ENABLE(LIB_JSC_TOOLS)

#include "MyaHistory.h"
#include <JavaScriptCore/CorpseProcess.h>
#include <JavaScriptCore/CorpseSnapshot.h>
#include <memory>
#include <sys/types.h>
#include <wtf/DoublyLinkedList.h>
#include <wtf/HashMap.h>
#include <wtf/RefPtr.h>

namespace Mya {

// What commands work on: the processes mya has attached to, the snapshots taken
// of them, which of each is in use, and the command history.
class Session {
public:
    using Process = JSC::Corpse::Process;
    using Snapshot = JSC::Corpse::Snapshot;

    ~Session() { cleanup(); }

    History& history() { return m_history; }

    void attach(pid_t);
    void detach();
    // `mya --pid <pid>` and `snapshot --pid <pid>` both attach then snapshot.
    void attachAndSnapshot(pid_t);
    Process* currentProcess() const { return m_currentProcess.get(); }

    void captureSnapshot();
    // Sets the current snapshot used by subsequent commands.
    void useSnapshot(unsigned id);
    // Returns the snapshot with the given id, or nullptr if there is none.
    Snapshot* snapshotById(unsigned id) const;
    unsigned currentSnapshotID() const { return m_currentSnapshot; }
    // The snapshot in use, or null having said why there is none.
    Snapshot* snapshotInUseOrReport() const;
    // In the order they were captured.
    const DoublyLinkedList<Snapshot>& snapshots() const { return m_snapshots; }
    // False if there is no such snapshot.
    bool deleteSnapshot(unsigned id);

    bool isQuitting() const { return m_isQuitting; }
    void setIsQuitting(bool isQuitting) { m_isQuitting = isQuitting; }

    // Releases resources without extra output. Dropping the current selection
    // and clearing the containers runs ~Process / ~Snapshot, which release the
    // task and corpse ports. Idempotent: safe from the quit path and destructor.
    void cleanup();

private:
    History m_history;
    HashMap<pid_t, RefPtr<Process>> m_processes;
    // m_snapshotsById owns the Snapshots; m_snapshots only records capture order.
    HashMap<unsigned, std::unique_ptr<Snapshot>> m_snapshotsById;
    DoublyLinkedList<Snapshot> m_snapshots;
    RefPtr<Process> m_currentProcess;
    unsigned m_currentSnapshot { 0 }; // Snapshot id in use; 0 means none.
    bool m_isQuitting { false };
};

} // namespace Mya

#endif // ENABLE(LIB_JSC_TOOLS)
