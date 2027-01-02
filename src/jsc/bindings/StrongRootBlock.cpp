#include "StrongRootBlock.h"
#include "BunClientData.h"
#include <JavaScriptCore/MarkedSpace.h>

namespace Bun {

static_assert(sizeof(StrongRootBlock) <= JSC::MarkedSpace::largeCutoff,
    "StrongRootBlock must fit in a MarkedBlock; lower capacity if this fires");

// for CREATE_METHOD_TABLE
namespace JSCastingHelpers = JSC::JSCastingHelpers;

const JSC::ClassInfo StrongRootBlock::s_info = {
    "StrongRootBlock"_s,
    nullptr,
    nullptr,
    nullptr,
    CREATE_METHOD_TABLE(StrongRootBlock)
};

JSC::GCClient::IsoSubspace* StrongRootBlock::subspaceForImpl(JSC::VM& vm)
{
    return WebCore::subspaceForImpl<StrongRootBlock, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForStrongRootBlock, m_subspaceForStrongRootBlock));
}

StrongRootBlock* StrongRootBlock::create(JSC::VM& vm, JSC::Structure* structure)
{
    StrongRootBlock* block = new (NotNull, JSC::allocateCell<StrongRootBlock>(vm))
        StrongRootBlock(vm, structure);
    block->finishCreation(vm);
    return block;
}

template<typename Visitor>
void StrongRootBlock::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    StrongRootBlock* thisObject = uncheckedDowncast<StrongRootBlock>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    visitor.append(thisObject->m_next);
    visitor.append(thisObject->m_slots.begin(), thisObject->m_slots.end());
}

DEFINE_VISIT_CHILDREN(StrongRootBlock);

void StrongRootBlock::listAsHavingRoom(WebCore::JSVMClientData* clientData)
{
    m_previousWithRoom = nullptr;
    m_nextWithRoom = std::exchange(clientData->m_strongRootBlockWithRoom, this);
    if (m_nextWithRoom)
        m_nextWithRoom->m_previousWithRoom = this;
}

void StrongRootBlock::unlistAsHavingRoom(WebCore::JSVMClientData* clientData)
{
    auto& link = m_previousWithRoom ? m_previousWithRoom->m_nextWithRoom : clientData->m_strongRootBlockWithRoom;
    ASSERT(link == this);
    link = m_nextWithRoom;
    if (m_nextWithRoom)
        m_nextWithRoom->m_previousWithRoom = m_previousWithRoom;
}

// Returns a block with at least one free slot. Reuses the parked
// spare if nothing has room, and allocates only as a last resort. JSC does not
// relocate cells, so the returned pointer is stable while the block is on the
// active list.
//
// The head/free pointers on JSVMClientData are raw (no WriteBarrier): they are
// rooted by a SimpleMarkingConstraint (BunClientData.cpp) that runs on every
// return to Fixpoint, so a freshly-prepended block is always appended before
// marking converges.
StrongRootBlock* StrongRootBlock::acquire(WebCore::JSVMClientData* clientData, JSC::VM& vm, unsigned& outFreeSlot)
{
    while (auto* block = clientData->m_strongRootBlockWithRoom) {
        if (!block->isEmpty()) [[likely]] {
            outFreeSlot = block->findFreeSlot();
            return block;
        }
        // Emptied during a sweep (see Bun__StrongRef__delete).
        release(clientData, vm, block);
    }

    StrongRootBlock* block = clientData->m_strongRootBlockFree;
    if (block) {
        clientData->m_strongRootBlockFree = nullptr;
    } else {
        if (!clientData->m_strongRootBlockStructure)
            clientData->m_strongRootBlockStructure = StrongRootBlock::createStructure(vm, nullptr);
        block = StrongRootBlock::create(vm, clientData->m_strongRootBlockStructure);
    }

    if (auto* next = std::exchange(clientData->m_strongRootBlockHead, block)) {
        block->m_next.set(vm, block, next);
        next->m_previous = block;
    }
    block->listAsHavingRoom(clientData);
    outFreeSlot = 0;
    return block;
}

// Unlink `block` from the active list and either park it in the free slot (one
// block of slack) or leave it unreachable so GC reclaims it.
void StrongRootBlock::release(WebCore::JSVMClientData* clientData, JSC::VM& vm, StrongRootBlock* block)
{
    block->unlistAsHavingRoom(clientData);
    auto* next = block->next();
    auto* previous = std::exchange(block->m_previous, nullptr);
    if (previous)
        previous->m_next.setMayBeNull(vm, previous, next);
    else
        clientData->m_strongRootBlockHead = next;
    if (next)
        next->m_previous = previous;
    block->m_next.clear();

    if (!clientData->m_strongRootBlockFree)
        clientData->m_strongRootBlockFree = block;
}

} // namespace Bun
