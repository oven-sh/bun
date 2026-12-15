/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

namespace JSC {

class JSGlobalObject;
class JSObject;
class JSString;
class RegExpObject;
class VM;
struct CallData;

namespace AOT {

JSString* tryReplaceByCompiledCode(JSGlobalObject*, VM&, JSString*, RegExpObject*, JSObject* replacer, const CallData&);

} // namespace AOT
} // namespace JSC

#endif // ENABLE(AOT)
