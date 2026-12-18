#include "MarkedList.h"

#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/ResourceExhaustion.h>

namespace Bun {

using namespace JSC;

NEVER_INLINE bool MarkedList::tryGrow(size_t additional)
{
    CheckedInt32 capacity = std::max<size_t>({ CheckedSize { additional } + m_size, m_capacity * size_t { 2 }, 128 });
    if (capacity.hasOverflowed())
        return false;
    size_t bytes = capacity.value() * sizeof(JSValue);
    auto* old = mallocBase();
    void* buffer = old ? ValuesMalloc::tryRealloc(old, bytes) : ValuesMalloc::tryMalloc(bytes);
    if (!buffer)
        return false;
    m_buffer = buffer;
    m_capacity = capacity;
    if (!old) {
        memcpy(buffer, m_inlineBuffer, m_size * sizeof(JSValue));
        m_markSet = &m_vm.heap.markListSet();
        m_markSet->add(this);
    }
    return true;
}

NEVER_INLINE void MarkedList::grow(size_t additional)
{
    RELEASE_ASSERT_RESOURCE_AVAILABLE(tryGrow(additional), MemoryExhaustion, "Crash intentionally because memory is exhausted.");
}

void MarkedList::pushEmpty(size_t count)
{
    if (count > m_capacity - m_size)
        grow(count);
    std::fill_n(begin() + m_size, count, encodedJSValue());
    m_size += count;
}

static_assert(sizeof(MarkedList) <= 21 * sizeof(void*) && alignof(MarkedList) == alignof(void*), "Storage in MarkedList.rs");
extern "C" void Bun__MarkedList__construct(MarkedList* local, VM& vm) { ::new (local) MarkedList(vm); }

static NEVER_INLINE void destroyOutgrownList(MarkedList& list)
{
    list.~MarkedList();
}

extern "C" void Bun__MarkedList__destroy(MarkedList& list)
{
    if (list.hasOutgrownStack()) [[unlikely]]
        destroyOutgrownList(list);
}

extern "C" void Bun__MarkedList__push(MarkedList& list, EncodedJSValue value) { list.push(JSValue::decode(value)); }
extern "C" bool Bun__MarkedList__tryPush(MarkedList& list, EncodedJSValue value) { return list.tryPush(JSValue::decode(value)); }
extern "C" void Bun__MarkedList__pushEmpty(MarkedList& list, size_t count) { list.pushEmpty(count); }
extern "C" size_t Bun__MarkedList__size(const MarkedList& list) { return list.size(); }
extern "C" EncodedJSValue* Bun__MarkedList__data(MarkedList& list) { return list.begin(); }
extern "C" void Bun__MarkedList__truncate(MarkedList& list, size_t length) { list.shrink(std::min(length, list.size())); }

}
