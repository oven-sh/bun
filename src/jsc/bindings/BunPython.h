#pragma once

#include "root.h"

namespace Bun {

void setOptionsForPython();
JSC_DECLARE_HOST_FUNCTION(functionBunPython);

class JSCommonJSModule;
JSC::JSValue requirePythonModule(JSC::JSGlobalObject*, JSCommonJSModule* target, const WTF::String& pathOrName);
JSC::JSSourceCode* createPythonModuleSourceCode(JSC::VM&, const WTF::String& key, const WTF::String& pathOrName);

}
