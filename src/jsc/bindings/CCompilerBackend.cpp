#include "root.h"

#if ENABLE(AOT)
#include <JavaScriptCore/AOTCFunction.h>
#endif

extern "C" void* Bun__C__optimize(const void* input)
{
#if ENABLE(AOT)
    return JSC::AOT::C::compile(*static_cast<const JSC::AOT::C::Input*>(input));
#else
    UNUSED_PARAM(input);
    return nullptr;
#endif
}

// Zero where there is no optimizing back end.
extern "C" uint32_t Bun__C__hashOfDeclarations()
{
#if ENABLE(AOT)
    return JSC::AOT::C::hashOfDeclarations();
#else
    return 0;
#endif
}
