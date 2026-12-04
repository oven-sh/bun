#pragma once

#include <dlfcn.h>

namespace JSC::Py {

// A library of the system, without which a module does not exist.
struct SystemLibrary {
    bool load();
    void* find(const char* name) { return dlsym(handle, name); }
    const char* module;
    const char* names; // The first that is there.
    void* handle { nullptr };
    int chosen { 0 };
};
extern SystemLibrary readline, curses, panel, ndbm, gdbm, tcl, tk;

template<typename Result, typename... Arguments> Result callAddress(void* address, Arguments... arguments) { return address ? reinterpret_cast<Result (*)(Arguments...)>(address)(arguments...) : Result(); }
#define ADDRESS_IN(library, name) ({ static void* address = library.find(#name); address; })
#define CALL_IN(library, Result, name, ...) callAddress<Result>(ADDRESS_IN(library, name) __VA_OPT__(,) __VA_ARGS__)
#define VARIABLE_IN(library, Type, name) (*({ static Type spare; static_cast<Type*>(ADDRESS_IN(library, name) ?: &spare); }))

} // namespace JSC::Py
