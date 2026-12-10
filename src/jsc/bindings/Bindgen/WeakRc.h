#pragma once
#include "root.h"

namespace Bun::Bindgen {

// A `std::rc::Weak` to a class of `b.native`.
template<typename T, void (*weakRef)(const T*), void (*weakDeref)(const T*), bool (*isAlive)(const T*)>
class WeakRc {
    WTF_MAKE_NONCOPYABLE(WeakRc);

public:
    explicit WeakRc(T& object)
        : m_object(&object)
    {
        weakRef(m_object);
    }
    ~WeakRc() { weakDeref(m_object); }

    T* get() const { return isAlive(m_object) ? m_object : nullptr; }

private:
    T* const m_object;
};

}
