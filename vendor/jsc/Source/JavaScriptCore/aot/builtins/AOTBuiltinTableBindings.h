/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTBuiltinIDTypes.h"
#include "JSExportMacros.h"
#include "NativeFunction.h"
#include "PropertySlot.h"
#include <optional>
#include <span>
#include <wtf/ScopedLambda.h>

namespace WTF {
class UniquedStringImpl;
}

namespace JSC {

class JSCell;
class JSGlobalObject;
class JSObject;
class Structure;
struct ClassInfo;
enum class LinkTimeConstant : int32_t;

namespace AOT {

class BuiltinTable;
enum class BuiltinOrigin : uint8_t;

struct BuiltinClassBinding {
    BuiltinClassID builtinClass { };
    const ClassInfo* instanceClassInfo { nullptr };
    JSObject* (*findPrototype)(JSGlobalObject*) { nullptr };
    bool namesInstanceStructure { false };
};

struct BuiltinCachedGetterBinding {
    BuiltinOverloadID overload { };
    uint32_t offsetOfCachedValue { 0 };
};

enum class BuiltinDirectValue : uint8_t {
    Realm,
    NativeObjectOfReceiver,
    Receiver,
    Value,
    ValueOrEmpty,
    RestOfValues,
    FrameOfValues,
    Boolean,
    Int32,
    Double,
};

struct BuiltinDirectFunctionBinding {
    static constexpr unsigned maxParameterCount = 6;

    static constexpr bool takesReceiver(BuiltinDirectValue parameter) { return parameter == BuiltinDirectValue::NativeObjectOfReceiver || parameter == BuiltinDirectValue::Receiver || parameter == BuiltinDirectValue::FrameOfValues; }
    static constexpr bool takesArgument(BuiltinDirectValue parameter) { return parameter == BuiltinDirectValue::FrameOfValues || (parameter != BuiltinDirectValue::Realm && !takesReceiver(parameter)); }
    bool takesReceiver() const { return std::ranges::any_of(std::span(parameters).first(parameterCount), [](BuiltinDirectValue parameter) { return takesReceiver(parameter); }); }
    bool takesFrame() const { return std::ranges::contains(std::span(parameters).first(parameterCount), BuiltinDirectValue::FrameOfValues); }
    bool entersHostFunction() const { return parameterCount == 2 && parameters[0] == BuiltinDirectValue::Realm && parameters[1] == BuiltinDirectValue::FrameOfValues; }
    size_t minArgumentCount() const
    {
        return std::ranges::count_if(std::span(parameters).first(parameterCount), [](BuiltinDirectValue parameter) {
            return takesArgument(parameter) && parameter != BuiltinDirectValue::RestOfValues && parameter != BuiltinDirectValue::FrameOfValues && parameter != BuiltinDirectValue::ValueOrEmpty;
        });
    }

    BuiltinOverloadID overload { };
    const void* function { nullptr };
    std::array<BuiltinDirectValue, maxParameterCount> parameters { };
    uint8_t parameterCount { 0 };
    bool returnsNumber { false };
    uint16_t offsetOfNativeObject { 0 };
};

struct BuiltinNativeFunctionBinding {
    BuiltinID builtin { };
    NativeFunction::Ptr function { nullptr };
    unsigned length { 0 };
    ASCIILiteral name { };
};

struct BuiltinHostNumberBinding {
    BuiltinID builtin { };
    uint16_t number { 0 };
};

struct BuiltinBindingSet {
    std::span<const BuiltinClassBinding> classes { };
    void (*findInstanceStructures)(JSGlobalObject*, std::span<Structure*>) { nullptr };
    std::span<const BuiltinCachedGetterBinding> cachedGetters { };
    std::span<const BuiltinDirectFunctionBinding> directFunctions { };
    std::span<const BuiltinNativeFunctionBinding> nativeFunctions { };
    std::span<const BuiltinHostNumberBinding> hostNumbers { };
};

struct EngineClassBinding {
    NamedBuiltinClass builtinClass;
    const ClassInfo* instanceClassInfo { nullptr };
};

struct EngineNativeFunctionBinding {
    NamedBuiltin builtin;
    NativeFunction::Ptr function { nullptr };
    unsigned length { 0 };
    ASCIILiteral name { };
    std::optional<BuiltinBoxedStub> boxedCallStub { };
};

struct EngineLinkTimeConstantBinding {
    NamedBuiltin builtin;
    LinkTimeConstant constant { };
};

struct EngineBindingSet {
    std::span<const EngineClassBinding> classes { };
    std::span<const EngineNativeFunctionBinding> nativeFunctions { };
    std::span<const EngineLinkTimeConstantBinding> linkTimeConstants { };
};

extern const EngineBindingSet engineBuiltinBindings;

struct BuiltinNativeFunction {
    NativeFunction::Ptr function { nullptr };
    unsigned length { 0 };
    ASCIILiteral name { };
};

class BuiltinBindings {
public:
    JS_EXPORT_PRIVATE static void registerHost(const BuiltinBindingSet&);
    JS_EXPORT_PRIVATE static bool hasHost();
    JS_EXPORT_PRIVATE static void bindNativeHelpersOfEngine();
    static bool provides(BuiltinOrigin);

    static const ClassInfo* instanceClassInfoOf(BuiltinClassID);
    static void fillInstanceClassInfos(std::span<const ClassInfo*> infosByClass);
    static BuiltinClassID classOf(const ClassInfo*);
    static JSObject* findPrototype(JSGlobalObject*, BuiltinClassID);
    static std::span<const BuiltinClassBinding> classesOfHost();
    static BuiltinClassID findHostClass(JSGlobalObject*, Structure*);
    static void forEachInstanceStructureOfHost(JSGlobalObject*, const ScopedLambda<void(const BuiltinClassBinding&, Structure*)>&);
    static std::optional<uint32_t> cachedValueOffsetOf(BuiltinOverloadID);
    static std::optional<uint32_t> cachedValueOffsetOf(const ClassInfo*, WTF::UniquedStringImpl* getterName);
    JS_EXPORT_PRIVATE static std::optional<uint16_t> hostNumberOf(BuiltinID);
    static std::optional<uint32_t> directFunctionNumberOf(BuiltinOverloadID);
    static std::optional<uint32_t> directFunctionNumberOf(BuiltinOverloadID, size_t argumentCount);
    static const BuiltinDirectFunctionBinding& directFunctionAt(uint32_t number);
    static std::span<const BuiltinDirectFunctionBinding> directFunctions();
    static std::optional<BuiltinNativeFunction> nativeFunctionOf(BuiltinID);
    static std::span<const BuiltinNativeFunctionBinding> nativeFunctionsOfHost();
    static std::optional<LinkTimeConstant> linkTimeConstantOf(BuiltinID);
};

std::optional<bool> passesInstanceTest(const BuiltinTable&, BuiltinClassID, JSCell*);

} // namespace AOT
} // namespace JSC

#endif // ENABLE(AOT)
