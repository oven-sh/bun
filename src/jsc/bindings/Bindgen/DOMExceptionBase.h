#pragma once

#include "root.h"
#include <JavaScriptCore/ErrorInstance.h>

namespace Bun::Bindgen {

class DOMExceptionBase : public JSC::ErrorInstance {
public:
    using Base = JSC::ErrorInstance;

    static void willMaterializeErrorInfo(JSC::JSGlobalObject*, JSC::ErrorInstance*);

    WTF::String displayName(JSC::JSGlobalObject*);
    WTF::String displayMessage(JSC::JSGlobalObject*);
    WTF::String displayHeader(JSC::JSGlobalObject*);

    static bool getOwnPropertySlot(JSC::JSObject*, JSC::JSGlobalObject*, JSC::PropertyName, JSC::PropertySlot&);
    static void getOwnSpecialPropertyNames(JSC::JSObject*, JSC::JSGlobalObject*, JSC::PropertyNameArrayBuilder&, JSC::DontEnumPropertiesMode);
    static bool defineOwnProperty(JSC::JSObject*, JSC::JSGlobalObject*, JSC::PropertyName, const JSC::PropertyDescriptor&, bool shouldThrow);
    static bool put(JSC::JSCell*, JSC::JSGlobalObject*, JSC::PropertyName, JSC::JSValue, JSC::PutPropertySlot&);
    static bool deleteProperty(JSC::JSCell*, JSC::JSGlobalObject*, JSC::PropertyName, JSC::DeletePropertySlot&);

protected:
    DOMExceptionBase(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure, JSC::ErrorType::Error)
    {
    }

    void finishCreation(JSC::VM&);

private:
    static void prepareProperty(JSC::JSCell*, JSC::JSGlobalObject*, JSC::PropertyName);
    WTF::String headerPart(JSC::JSGlobalObject*, JSC::PropertyName, JSC::JSString*, ASCIILiteral);
    void prependStackHeaderIfFramesOnly(JSC::JSGlobalObject*);
};

} // namespace Bun::Bindgen
