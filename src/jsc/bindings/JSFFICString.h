#pragma once

#include "root.h"
#include "BunClientData.h"

#include <JavaScriptCore/InternalFunction.h>

namespace Bun {

using namespace JSC;

class JSFFICStringConstructor final : public JSC::InternalFunction {
public:
    using Base = JSC::InternalFunction;
    static constexpr unsigned StructureFlags = Base::StructureFlags;
    static constexpr JSC::DestructionMode needsDestruction = JSC::DoesNotNeedDestruction;

    DECLARE_INFO;

    static JSFFICStringConstructor* create(JSC::VM&, JSC::JSGlobalObject*);

    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype)
    {
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::InternalFunctionType, StructureFlags), info());
    }

private:
    JSFFICStringConstructor(JSC::VM& vm, JSC::Structure* structure);
    void finishCreation(JSC::VM&);
};

// With threads. Wraps a function of cc() that returns a pointer, so that it returns the string there, or null.
JSC_DECLARE_HOST_FUNCTION(jsReturningCString);

}
