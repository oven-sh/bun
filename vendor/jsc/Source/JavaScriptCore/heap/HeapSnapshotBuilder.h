/*
 * Copyright (C) 2016-2024 Apple Inc. All rights reserved.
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

#include "HeapAnalyzer.h"
#include "JSExportMacros.h"
#include <JavaScriptCore/HeapProfiler.h>
#include <functional>
#include <wtf/CheckedPtr.h>
#include <wtf/Forward.h>
#include <wtf/HashMap.h>
#include <wtf/HashSet.h>
#include <wtf/Lock.h>
#include <wtf/OverflowPolicy.h>
#include <wtf/RefPtr.h>
#include <wtf/TZoneMalloc.h>
#include <wtf/Vector.h>

namespace JSC {

class ConservativeRoots;
class HeapSnapshot;
class JSCell;

typedef uint32_t HeapVersion;

struct HeapSnapshotNode {
    HeapSnapshotNode(JSCell* cell, unsigned identifier)
        : cell(cell)
        , identifier(identifier)
    { }

    JSCell* cell;
    NodeIdentifier identifier;
};

enum class EdgeType : uint8_t {
    Internal,     // Normal strong reference. No name.
    Property,     // Named property. In `object.property` the name is "property"
    Index,        // Indexed property. In `array[0]` name is index "0".
    Variable,     // Variable held by a scope. In `let x, f=() => x++` name is "x" in f's captured scope.
    // FIXME: <https://webkit.org/b/154934> Heap Snapshot should include "Weak" edges
};

struct HeapSnapshotEdge {
    HeapSnapshotEdge(JSCell* fromCell, JSCell* toCell)
        : type(EdgeType::Internal)
    {
        from.cell = fromCell;
        to.cell = toCell;
    }

    HeapSnapshotEdge(JSCell* fromCell, JSCell* toCell, EdgeType type, UniquedStringImpl* name)
        : name(name)
        , type(type)
    {
        ASSERT(type == EdgeType::Property || type == EdgeType::Variable);
        from.cell = fromCell;
        to.cell = toCell;
    }

    HeapSnapshotEdge(JSCell* fromCell, JSCell* toCell, uint32_t index)
        : index(index)
        , type(EdgeType::Index)
    {
        from.cell = fromCell;
        to.cell = toCell;
    }

    union {
        JSCell *cell;
        NodeIdentifier identifier;
    } from;

    union {
        JSCell *cell;
        NodeIdentifier identifier;
    } to;

    RefPtr<UniquedStringImpl> name;
    uint32_t index { 0 };
    EdgeType type;
};
static_assert(sizeof(HeapSnapshotEdge) == 32);

class JS_EXPORT_PRIVATE HeapSnapshotBuilder final : public HeapAnalyzer {
    WTF_MAKE_TZONE_ALLOCATED(HeapSnapshotBuilder);
public:
    enum SnapshotType { InspectorSnapshot, GCDebuggingSnapshot };

    HeapSnapshotBuilder(HeapProfiler&, SnapshotType = SnapshotType::InspectorSnapshot);
    ~HeapSnapshotBuilder() final;

    // Performs a garbage collection that builds a snapshot of all live cells.
    void buildSnapshot();

    // Whether json() would still give what a new build would give. False after any garbage collection, change to the
    // profiler's snapshots or JavaScript execution, while the VM is entered or if it was at the build, and once json()
    // has consumed the edges. Changes that native code makes without running JavaScript are not detected.
    bool isSnapshotOfCurrentHeap() const;

    // A root or marked cell.
    void analyzeNode(JSCell*) final;

    // A reference from one cell to another.
    void analyzeEdge(JSCell* from, JSCell* to, RootMarkReason) final;
    void analyzePropertyNameEdge(JSCell* from, JSCell* to, UniquedStringImpl* propertyName) final;
    void analyzeVariableNameEdge(JSCell* from, JSCell* to, UniquedStringImpl* variableName) final;
    void analyzeIndexEdge(JSCell* from, JSCell* to, uint32_t index) final;

    void setOpaqueRootReachabilityReasonForCell(JSCell*, ASCIILiteral) final;
    void setWrappedObjectForCell(JSCell*, void*) final;
    void setLabelForCell(JSCell*, const String&) final;

    // KeepEdges::Yes keeps the edges so that the build can be serialized again, for example with another client. The
    // first such serialization must directly follow buildSnapshot(). Otherwise the serialization consumes the edges, to
    // avoid holding a filtered copy.
    enum class KeepEdges : bool { No, Yes };
    String json(KeepEdges = KeepEdges::No);
    void dumpToStream(PrintStream&, KeepEdges = KeepEdges::No);

    bool hasOverflowed() const { return m_hasOverflowed; }

    class Client : public CanMakeCheckedPtr<Client> {
        WTF_DEPRECATED_MAKE_FAST_ALLOCATED(Client);
        WTF_OVERRIDE_DELETE_FOR_CHECKED_PTR(Client);
    public:
        virtual ~Client() = default;

        enum class NodeInclusion : uint8_t {
            Include,
            Ignore,
            IncludeIfReachable,
        };
        virtual NodeInclusion heapSnapshotBuilderNodeInclusion(const HeapSnapshotBuilder&, const HeapSnapshotNode&) { return NodeInclusion::Include; }
        virtual void heapSnapshotBuilderDidIncludeReachableNode(const HeapSnapshotBuilder&, const HeapSnapshotNode&) { }
        virtual String heapSnapshotBuilderOverrideClassName(const HeapSnapshotBuilder&, JSCell*, const String& currentClassName) { return currentClassName; }
        virtual bool heapSnapshotBuilderIsElement(const HeapSnapshotBuilder&, JSCell*) { return false; }
    };
    void setClient(Client* client) { m_client = client; }

private:
    // Finalized snapshots are not modified during building. So searching them
    // for an existing node can be done concurrently without a lock.
    NODELETE bool previousSnapshotHasNodeForCell(JSCell*, NodeIdentifier&);

    String descriptionForNode(const HeapSnapshotNode&);

    void allowReachableNodes(HashMap<JSCell*, NodeIdentifier>& allowedNodeIdentifiers, HashMap<JSCell*, NodeIdentifier>&& nodeIdentifiersAllowedIfReachable);

    void appendEdge(HeapSnapshotEdge&&);

    struct RootData {
        ASCIILiteral reachabilityFromOpaqueRootReasons;
        RootMarkReason markReason { RootMarkReason::None };
    };

    HeapProfiler& m_profiler;
    CheckedPtr<Client> m_client;

    bool m_hasOverflowed { false };
    bool m_hasTooManyEdges { false };

    // SlotVisitors run in parallel.
    Lock m_buildingNodeMutex;
    std::unique_ptr<HeapSnapshot> m_snapshot;
    Lock m_buildingEdgeMutex;
    Vector<HeapSnapshotEdge> m_edges;
    HashMap<JSCell*, RootData> m_rootData;
    HashMap<JSCell*, void*> m_wrappedObjectPointers;
    HashMap<JSCell*, String> m_cellLabels;
    HashSet<JSCell*> m_appendedCells WTF_GUARDED_BY_LOCK(m_buildingNodeMutex);
    SnapshotType m_snapshotType;

    // The state of the heap when buildSnapshot() finished, for isSnapshotOfCurrentHeap().
    HeapSnapshot* m_builtSnapshot { nullptr };
    HeapVersion m_markingVersionAtBuild { 0 };
    HeapVersion m_edenVersionAtBuild { 0 };
    uint64_t m_outermostEntryCountAtBuild { 0 };
    bool m_wasVMEnteredAtBuild { false };
    bool m_hasConsumedEdges { false };

    // Edge names are kept alive by reference counts, not by the garbage collector, so serializations after the first
    // need their own references.
    HashSet<RefPtr<UniquedStringImpl>> m_edgeNamesForLaterSerializations;
    bool m_hasEdgeNamesForLaterSerializations { false };
};

} // namespace JSC
