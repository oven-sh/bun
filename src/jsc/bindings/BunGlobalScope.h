#pragma once

#include "root.h"
#include "JavaScriptCore/JSGlobalObject.h"

namespace Bun {

using namespace JSC;

class GlobalScope : public JSC::JSGlobalObject {
    using Base = JSC::JSGlobalObject;

public:
    GlobalScope(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure)
    {
    }

    GlobalScope(JSC::VM& vm, JSC::Structure* structure, const JSC::GlobalObjectMethodTable* methodTable)
        : Base(vm, structure, methodTable)
    {
    }

    DECLARE_INFO;

    static bool setPrototype(JSC::JSObject*, JSC::JSGlobalObject*, JSC::JSValue prototype, bool shouldThrowIfCantSet);

#if OS(DARWIN) || defined(BUN_SYSTEM_ICU)
    static constexpr WTF::String (*defaultLanguage)() = nullptr;
#else
    // The language of the system, or en-US if `--trim` removed its data (bun_icu_default_locale.cpp).
    static WTF::String defaultLanguage();
#endif
};

} // namespace Bun
