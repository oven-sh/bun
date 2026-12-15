/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#include "AOTImage.h"

#if ENABLE(AOT)

#include "AOTBuiltinCells.h"
#include "AOTBuiltinModules.h"
#include "AOTCompiledCallee.h"
#include "AOTGenerator.h"
#include "AOTModuleHost.h"
#include "AOTPropertyWalk.h"
#include "AOTRealmStartup.h"
#include "AOTStackTrace.h"
#include "Identifier.h"
#include "JSCJSValue.h"
#include <span>
#include <wtf/text/ASCIILiteral.h>

namespace JSC {

class JSGlobalObject;
class JSObject;

namespace AOT {

JS_EXPORT_PRIVATE JSObject* withAllPropertiesInline(JSGlobalObject*, JSObject*);

// For a native function that is about to make an error, throw it and return. Throws undefined in its place if no code can tell the difference.
JS_EXPORT_PRIVATE bool tryThrowWithoutError(JSGlobalObject*);

consteval uint32_t fingerprintOfNames(std::span<const ASCIILiteral> names)
{
    uint32_t result = 2166136261u;
    for (ASCIILiteral text : names) {
        for (size_t index = 0; index <= text.length(); ++index)
            result = (result ^ static_cast<uint8_t>(index < text.length() ? text.codeUnitAt(index) : 0)) * 16777619u;
    }
    return result;
}

JS_EXPORT_PRIVATE void setNamesOfHost(std::span<const ASCIILiteral>, uint32_t fingerprint);
JS_EXPORT_PRIVATE Identifier identifierOfNameOfHost(VM&, unsigned index, ASCIILiteral);

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
