#pragma once

#include <atomic>

extern "C" void* Bun__vmLocal(std::atomic<uint8_t>* index, void* (*create)(), void (*destroy)(void*));

namespace Bun {

// `thread_local` for what belongs to the VM of a thread. See vm_local.rs.
template<typename T> class VMLocal {
public:
    T* operator->() { return static_cast<T*>(Bun__vmLocal(&m_index, []() -> void* { return new T {}; }, [](void* value) { delete static_cast<T*>(value); })); }
    T& operator*() { return *operator->(); }

private:
    std::atomic<uint8_t> m_index { 0 };
};

}
