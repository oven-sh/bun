/*
 * Copyright (C) 2016-2019 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include "IDLTypes.h"
#include "JSDOMConvertStrings.h"
#include "JSDOMGlobalObject.h"
#include <JavaScriptCore/AOTPropertyWalk.h>
#include <JavaScriptCore/ObjectConstructor.h>

namespace WebCore {

namespace Detail {

template<typename IDLStringType>
struct IdentifierConverter;

template<> struct IdentifierConverter<IDLDOMString> {
    static String convert(JSC::JSGlobalObject& lexicalGlobalObject, const JSC::Identifier& identifier)
    {
        return identifierToString(lexicalGlobalObject, identifier);
    }
};

template<> struct IdentifierConverter<IDLByteString> {
    static String convert(JSC::JSGlobalObject& lexicalGlobalObject, const JSC::Identifier& identifier)
    {
        return identifierToByteString(lexicalGlobalObject, identifier);
    }
};

template<> struct IdentifierConverter<IDLUSVString> {
    static String convert(JSC::JSGlobalObject& lexicalGlobalObject, const JSC::Identifier& identifier)
    {
        return identifierToUSVString(lexicalGlobalObject, identifier);
    }
};

}

template<typename K, typename V> struct Converter<IDLRecord<K, V>> : DefaultConverter<IDLRecord<K, V>> {
    using ReturnType = typename IDLRecord<K, V>::ImplementationType;
    using KeyType = typename K::ImplementationType;
    using ValueType = typename V::ImplementationType;

    static ReturnType convert(JSC::JSGlobalObject& lexicalGlobalObject, JSC::JSValue value, JSDOMGlobalObject& globalObject)
    {
        return convertRecord<JSDOMGlobalObject&>(lexicalGlobalObject, value, globalObject);
    }

    static ReturnType convert(JSC::JSGlobalObject& lexicalGlobalObject, JSC::JSValue value)
    {
        return convertRecord(lexicalGlobalObject, value);
    }

private:
    template<class... Args>
    static ReturnType convertRecord(JSC::JSGlobalObject& lexicalGlobalObject, JSC::JSValue value, Args... args)
    {
        auto& vm = JSC::getVM(&lexicalGlobalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);

        // 1. Let result be a new empty instance of record<K, V>.
        // 2. If Type(O) is Undefined or Null, return result.
        if (value.isUndefinedOrNull())
            return {};

        // 3. If Type(O) is not Object, throw a TypeError.
        if (!value.isObject()) {
            throwTypeError(&lexicalGlobalObject, scope);
            return {};
        }

        JSC::JSObject* object = JSC::asObject(value);

        ReturnType result;
        HashMap<KeyType, size_t> resultMap;

        bool canUseFastPath = false;
        JSC::Structure* structure = nullptr;

        JSC::SharedCellLocker locker { object };
        switch (object->type()) {
        case ObjectType:
        case FinalObjectType: {
            structure = object->structure();
            canUseFastPath = structure->canPerformFastPropertyEnumeration() && !structure->hasNonReifiedStaticProperties();

            if (canUseFastPath) {
                JSValue prototype = object->getPrototypeDirect();

                if (!(prototype == lexicalGlobalObject.objectPrototype() || prototype.structureOrNull() == lexicalGlobalObject.nullPrototypeObjectStructure())) {
                    canUseFastPath = false;
                }
            }
            break;
        }
        default: {
            break;
        }
        }

        if (canUseFastPath) {
            // Only the identifiers and offsets are snapshotted here: no user code runs inside
            // forEachProperty, so the property table cannot be mutated out from under it.
            Vector<JSC::Identifier, 8> identifiers;
            Vector<JSC::PropertyOffset, 8> offsets;
            structure->forEachProperty(vm, [&](const PropertyTableEntry& entry) -> bool {
                if (entry.attributes() & PropertyAttribute::DontEnum) {
                    return true;
                }

                identifiers.append(Identifier::fromUid(vm, entry.key()));
                offsets.append(entry.offset());
                return true;
            });

            for (size_t i = 0; i < identifiers.size(); ++i) {
                const auto& identifier = identifiers[i];

                // Converter<V>::convert below can run user code. The snapshotted offsets are only
                // valid while the object keeps its original structure; any mutation transitions it.
                bool structureIsUnchanged = object->structure() == structure;
                JSC::PropertySlot slot(object, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
                if (!structureIsUnchanged) [[unlikely]] {
                    // 1. Let desc be ? O.[[GetOwnProperty]](key).
                    bool hasProperty = object->methodTable()->getOwnPropertySlot(object, &lexicalGlobalObject, identifier, slot);
                    RETURN_IF_EXCEPTION(scope, {});

                    // 2. If desc is not undefined and desc.[[Enumerable]] is true:
                    if (!hasProperty || (slot.attributes() & JSC::PropertyAttribute::DontEnum))
                        continue;
                }

                // 1. Let typedKey be key converted to an IDL value of type K.
                auto typedKey = Detail::IdentifierConverter<K>::convert(lexicalGlobalObject, identifier);
                RETURN_IF_EXCEPTION(scope, {});

                // 2. Let value be ? Get(O, key).
                JSC::JSValue value;
                if (structureIsUnchanged) [[likely]]
                    value = object->getDirect(offsets[i]);
                else {
                    if (!slot.isTaintedByOpaqueObject()) [[likely]]
                        value = slot.getValue(&lexicalGlobalObject, identifier);
                    else
                        value = object->get(&lexicalGlobalObject, identifier);
                    RETURN_IF_EXCEPTION(scope, {});
                }

                // 3. Let typedValue be value converted to an IDL value of type V.
                auto typedValue = Converter<V>::convert(lexicalGlobalObject, value, args...);
                RETURN_IF_EXCEPTION(scope, {});

                // 4. Set result[typedKey] to typedValue.
                // Note: It's possible that typedKey is already in result if K is USVString and key contains unpaired surrogates.
                if constexpr (std::is_same_v<K, IDLUSVString>) {
                    if (!typedKey.is8Bit()) {
                        auto addResult = resultMap.add(typedKey, result.size());
                        if (!addResult.isNewEntry) {
                            ASSERT(result[addResult.iterator->value].key == typedKey);
                            result[addResult.iterator->value].value = WTF::move(typedValue);
                            continue;
                        }
                    }
                } else
                    UNUSED_VARIABLE(resultMap);

                // 5. Otherwise, append to result a mapping (typedKey, typedValue).
                if (!result.tryAppend({ WTF::move(typedKey), WTF::move(typedValue) })) [[unlikely]] {
                    throwTypeError(&lexicalGlobalObject, scope);
                    return {};
                }
            }

            return result;
        }

#if ENABLE(AOT)
        if (JSC::AOT::PropertyWalk::isCompiledObject(object)) {
            // As for the ordinary object that would stand in its place: below one of these two prototypes its keys are taken in the order of their creation.
            JSC::JSValue prototype = object->getPrototypeDirect();
            bool listsKeysAsCreated = prototype == lexicalGlobalObject.objectPrototype() || prototype.structureOrNull() == lexicalGlobalObject.nullPrototypeObjectStructure();
            Vector<JSC::Identifier, 8> identifiers;
            JSC::MarkedArgumentBuffer fieldValues;
            auto collect = [&](const JSC::AOT::PropertyWalk::OwnProperty& property) -> WTF::IterationStatus {
                if (property.attributes & JSC::PropertyAttribute::DontEnum)
                    return WTF::IterationStatus::Continue;
                if (!listsKeysAsCreated && property.value.isObject())
                    return WTF::IterationStatus::Done;
                identifiers.append(JSC::Identifier::fromUid(vm, property.name));
                fieldValues.appendWithCrashOnOverflow(property.value);
                return WTF::IterationStatus::Continue;
            };
            auto walkResult = listsKeysAsCreated
                ? JSC::AOT::PropertyWalk::forEachOwnPropertyAsCreated(vm, object, collect)
                : JSC::AOT::PropertyWalk::forEachOwnProperty(vm, object, JSC::AOT::PropertyWalk::Filter::StringsAndSymbols, collect);
            if (walkResult == JSC::AOT::PropertyWalk::Result::Completed) {
                // The conversion of an object runs code of the program, which may change the record.
                bool mayHaveChanged = false;
                for (size_t i = 0; i < identifiers.size(); ++i) {
                    JSC::JSValue fieldValue = fieldValues.at(i);
                    JSC::PropertySlot slot(object, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
                    if (mayHaveChanged) [[unlikely]] {
                        bool hasProperty = object->methodTable()->getOwnPropertySlot(object, &lexicalGlobalObject, identifiers[i], slot);
                        RETURN_IF_EXCEPTION(scope, {});
                        if (!hasProperty || (slot.attributes() & JSC::PropertyAttribute::DontEnum))
                            continue;
                    }
                    auto typedKey = Detail::IdentifierConverter<K>::convert(lexicalGlobalObject, identifiers[i]);
                    RETURN_IF_EXCEPTION(scope, {});
                    if (mayHaveChanged) [[unlikely]] {
                        fieldValue = slot.getValue(&lexicalGlobalObject, identifiers[i]);
                        RETURN_IF_EXCEPTION(scope, {});
                    }
                    mayHaveChanged |= fieldValue.isObject();
                    auto typedValue = Converter<V>::convert(lexicalGlobalObject, fieldValue, args...);
                    RETURN_IF_EXCEPTION(scope, {});
                    if constexpr (std::is_same_v<K, IDLUSVString>) {
                        if (!typedKey.is8Bit()) {
                            auto addResult = resultMap.add(typedKey, result.size());
                            if (!addResult.isNewEntry) {
                                result[addResult.iterator->value].value = WTF::move(typedValue);
                                continue;
                            }
                        }
                    }
                    result.append({ WTF::move(typedKey), WTF::move(typedValue) });
                }
                return result;
            }
        }
#endif

        // 4. Let keys be ? O.[[OwnPropertyKeys]]().
        JSC::PropertyNameArrayBuilder keys(vm, JSC::PropertyNameMode::StringsAndSymbols, JSC::PrivateSymbolMode::Exclude);
        object->methodTable()->getOwnPropertyNames(object, &lexicalGlobalObject, keys, JSC::DontEnumPropertiesMode::Include);
        RETURN_IF_EXCEPTION(scope, {});

        // 5. Repeat, for each element key of keys in List order:
        for (auto& key : keys) {
            // 1. Let desc be ? O.[[GetOwnProperty]](key).
            JSC::PropertySlot slot(object, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
            bool hasProperty = object->methodTable()->getOwnPropertySlot(object, &lexicalGlobalObject, key, slot);
            RETURN_IF_EXCEPTION(scope, {});

            // 2. If desc is not undefined and desc.[[Enumerable]] is true:

            // It's necessary to filter enumerable here rather than using DontEnumPropertiesMode::Exclude,
            // to prevent an observable extra [[GetOwnProperty]] operation in the case of ProxyObject records.
            if (hasProperty && !(slot.attributes() & JSC::PropertyAttribute::DontEnum)) {
                // 1. Let typedKey be key converted to an IDL value of type K.
                auto typedKey = Detail::IdentifierConverter<K>::convert(lexicalGlobalObject, key);
                RETURN_IF_EXCEPTION(scope, {});

                // 2. Let value be ? Get(O, key).
                JSC::JSValue subValue;
                if (!slot.isTaintedByOpaqueObject()) [[likely]]
                    subValue = slot.getValue(&lexicalGlobalObject, key);
                else
                    subValue = object->get(&lexicalGlobalObject, key);
                RETURN_IF_EXCEPTION(scope, {});

                // 3. Let typedValue be value converted to an IDL value of type V.
                auto typedValue = Converter<V>::convert(lexicalGlobalObject, subValue, args...);
                RETURN_IF_EXCEPTION(scope, {});

                // 4. Set result[typedKey] to typedValue.
                // Note: It's possible that typedKey is already in result if K is USVString and key contains unpaired surrogates.
                if constexpr (std::is_same_v<K, IDLUSVString>) {
                    if (!typedKey.is8Bit()) {
                        auto addResult = resultMap.add(typedKey, result.size());
                        if (!addResult.isNewEntry) {
                            ASSERT(result[addResult.iterator->value].key == typedKey);
                            result[addResult.iterator->value].value = WTF::move(typedValue);
                            continue;
                        }
                    }
                } else
                    UNUSED_VARIABLE(resultMap);

                // 5. Otherwise, append to result a mapping (typedKey, typedValue).
                if (!result.tryAppend({ WTF::move(typedKey), WTF::move(typedValue) })) [[unlikely]] {
                    throwTypeError(&lexicalGlobalObject, scope);
                    return {};
                }
            }
        }

        // 6. Return result.
        return result;
    }
};

} // namespace WebCore
