#pragma once

#include "root.h"

namespace Bun {

void setOptionsForPython();
JSC_DECLARE_HOST_FUNCTION(functionBunPython);

// What a mock stands for, if anything. Empty unless it is a mock.
JSC::JSValue modelOfMockFunction(JSC::JSObject*);

class JSCommonJSModule;
JSC::JSValue requirePythonModule(JSC::JSGlobalObject*, JSCommonJSModule* target, const WTF::String& key);
String keyOfPythonFileInExecutable(const String& path);
bool isKeyOfPythonModule(StringView);
bool isKeyOfPythonLibrary(StringView);
// A module of Python can be named by its path or by its name.
String keyToMock(JSC::JSGlobalObject*, const String& key);
String keyToImport(JSC::JSGlobalObject*, const String& key);
// Lists them as requests of the modules that have yet to run, if `key` may depend on one.
void guessImportsOfPythonModules(JSC::JSGlobalObject*, const String& key);
void setTextOfPythonModule(JSC::JSGlobalObject*, const WTF::String& key, const WTF::String& text); // Empty if it is in the file.
JSC::JSSourceCode* createPythonModuleSourceCode(JSC::VM&, const WTF::String& key);

}
