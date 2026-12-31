#pragma once

#include "root.h"
#include <JavaScriptCore/MarkedVector.h>

namespace Bun {

// The collector knows of it from the moment it outgrows the stack, so that any slot can be written.
class MarkedList final : private JSC::MarkedVectorBase {
public:
    using MarkedVectorBase::shrink;
    using MarkedVectorBase::size;

    explicit MarkedList(JSC::VM& vm)
        : MarkedVectorBase(inlineCapacity)
        , m_vm(vm)
    {
        static_assert(OBJECT_OFFSETOF(MarkedList, m_inlineBuffer) == sizeof(MarkedVectorBase));
    }

    JSC::EncodedJSValue* begin() { return &jsValueSlotFor(0); }
    bool hasOutgrownStack() const { return m_markSet; }

    void push(JSC::JSValue value)
    {
        if (m_size == m_capacity) [[unlikely]]
            grow(1);
        begin()[m_size++] = JSC::JSValue::encode(value);
    }

    bool tryPush(JSC::JSValue value)
    {
        if (m_size == m_capacity && !tryGrow(1)) [[unlikely]]
            return false;
        begin()[m_size++] = JSC::JSValue::encode(value);
        return true;
    }

    void pushEmpty(size_t count);

private:
    static constexpr size_t inlineCapacity = 16;

    bool tryGrow(size_t additional);
    void grow(size_t additional);

    JSC::EncodedJSValue m_inlineBuffer[inlineCapacity];
    JSC::VM& m_vm;
};

}
