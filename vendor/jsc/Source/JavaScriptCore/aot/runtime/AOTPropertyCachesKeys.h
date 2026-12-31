/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTInstance.h"
#include "AOTPropertyCaches.h"
#include "AOTState.h"
#include "Identifier.h"
#include "JSCJSValue.h"
#include <optional>
#include <wtf/text/UniquedStringImpl.h>

namespace JSC {

class JSCell;
class JSGlobalObject;
class JSObject;
class JSString;
class VM;

namespace AOT {

enum class KeyAtomization : bool { OnlyExisting, Atomize };
enum class KeyNameKind : uint8_t { NotAName, HasNoAtom, Index, Name };

struct KeyName {
    KeyNameKind kind { KeyNameKind::NotAName };
    UniquedStringImpl* uid { nullptr };
    uint32_t index { 0 };
};

KeyName nameOfKeyWithoutAllocating(JSGlobalObject*, JSCell* key, KeyAtomization);
std::optional<uint32_t> indexOfKey(JSValue key);
std::optional<Identifier> nameForKeyedCache(JSGlobalObject*, JSValue key);
std::optional<Identifier> nameOfShortArray(Instance*, JSValue key);
Identifier toPropertyKey(Instance*, JSValue key);
UniquedStringImpl* atomOfKey(JSValue key);
UniquedStringImpl* uidOfKey(JSCell* key);
std::optional<UniquedStringImpl*> findNameEqualToLongString(JSValue base, JSValue key, bool checksPrototypes = true);
bool hasOnlyOrdinaryLookupsOnChain(JSObject* base);
// For a key that has no atom. It is false also when the image of a compiled object on the chain has the key's text as a name: the text may
// name a field, and the name has its atom from then on.
bool hasOnlyOrdinaryLookupsOnChain(JSGlobalObject*, JSObject* base, JSString* keyWithoutAtom);

bool hasStructureAtHand(VM&);
bool canCreateFieldInSlot(VM&, const Object&, const FieldData&);

struct NamedAccess {
    CachedName name() const { return { ident.impl(), number }; }
    PropertyCaches& caches() const { return *instance->state->propertyCaches; }

    Instance* instance;
    Identifier ident;
    std::optional<uint32_t> number;
};

enum class StaticFieldIsRead : bool { AsProperty, InVariable };
JSValue getAndCache(const NamedAccess&, JSValue base, JSValue receiver, StaticFieldIsRead = StaticFieldIsRead::AsProperty);
inline JSValue getAndCache(const NamedAccess& access, JSValue base) { return getAndCache(access, base, base); }
void fileReadWithoutCode(Instance*, JSObject* base, const Identifier&);
JSValue getUnderKeyForReceiver(Instance*, JSObject* base, const Identifier&, JSValue receiver);
void putAndCache(const NamedAccess&, JSCell* base, JSValue, PutMode);
bool tryRepeatFieldExit(Instance*, JSValue base, uint32_t key, JSValue, PutMode);
bool tryStoreBySlot(Instance&, JSObject* target, UniquedStringImpl*, JSValue);
bool tryReplaceGlobalProperty(Instance*, VM&, JSValue base, UniquedStringImpl*, JSValue);
bool hasPropertyAndCache(Instance*, JSObject*, const CachedName&);
bool instanceOfAndCache(Instance*, JSValue, JSValue constructor);

} } // namespace JSC::AOT

#endif // ENABLE(AOT)
