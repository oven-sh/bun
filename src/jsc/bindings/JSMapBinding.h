#pragma once

#include "root.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/JSSet.h>

extern "C" bool JSC__JSSet__addAll(JSC::JSSet*, JSC::JSGlobalObject*, const FfiSlice<JSC::EncodedJSValue>&);
