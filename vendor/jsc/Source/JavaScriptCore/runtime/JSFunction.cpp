/*
 *  Copyright (C) 1999-2002 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2023 Apple Inc. All rights reserved.
 *  Copyright (C) 2007 Cameron Zwarich (cwzwarich@uwaterloo.ca)
 *  Copyright (C) 2007 Maks Orlovich
 *  Copyright (C) 2015 Canon Inc. All rights reserved.
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Library General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Library General Public License for more details.
 *
 *  You should have received a copy of the GNU Library General Public License
 *  along with this library; see the file COPYING.LIB.  If not, write to
 *  the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 *  Boston, MA 02110-1301, USA.
 *
 */

#include "config.h"
#include "JSFunction.h"

#include "AOTCompiledCallee.h"
#include "AOTBuiltinModules.h"
#include "AOTRuntimeHooks.h"
#include "AsyncGeneratorPrototype.h"
#include "BuiltinExecutables.h"
#include "BuiltinNames.h"
#include "CallFrame.h"
#include "CustomGetterSetter.h"
#include "FunctionExecutableInlines.h"
#include "GeneratorPrototype.h"
#include "JSBoundFunction.h"
#include "JSCInlines.h"
#include "JSGlobalObject.h"
#include "JSRemoteFunction.h"
#include "ObjectConstructor.h"
#include "ObjectPrototype.h"
#include "PropertyNameArray.h"
#include "StackVisitor.h"
#include "TopExceptionScope.h"
#include "TypeError.h"
#include "VMTrapsInlines.h"
#if ENABLE(WEBASSEMBLY)
#include "WebAssemblyFunction.h"
#endif

namespace JSC {

JSC_DEFINE_HOST_FUNCTION(callHostFunctionAsConstructor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSGlobalObject* callerGlobalObject = CallFrame::globalObjectOfClosestCodeBlock(vm, callFrame);
    return throwVMError(callerGlobalObject, scope, createNotAConstructorError(callerGlobalObject, callFrame->jsCallee()));
}

static JSC_DECLARE_CUSTOM_GETTER(nameOfFunctionNamedAsBound);

const ClassInfo JSFunction::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSFunction) };
const ClassInfo JSStrictFunction::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSStrictFunction) };
CLASSINFO_KEEP_ADDRESS_UNIQUE(JSStrictFunction);
const ClassInfo JSSloppyFunction::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSSloppyFunction) };
CLASSINFO_KEEP_ADDRESS_UNIQUE(JSSloppyFunction);
const ClassInfo JSArrowFunction::s_info = { "Function"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSArrowFunction) };
CLASSINFO_KEEP_ADDRESS_UNIQUE(JSArrowFunction);

bool JSFunction::isHostFunctionNonInline() const
{
    return isHostFunction();
}

Structure* JSFunction::selectStructureForNewFuncExp(JSGlobalObject* globalObject, FunctionExecutable* executable)
{
    ASSERT(!executable->isHostFunction());
    bool isBuiltin = executable->isBuiltinFunction();
    // Arrow functions will never have a prototype, so no need to check
    if (executable->isArrowFunction())
        return globalObject->arrowFunctionStructure(isBuiltin);
    if (executable->isInStrictContext()) {
        if (executable->hasPrototypeProperty())
            return globalObject->strictFunctionStructure(isBuiltin);
        return globalObject->strictMethodStructure(isBuiltin);
    }
    if (executable->hasPrototypeProperty())
        return globalObject->sloppyFunctionStructure(isBuiltin);
    return globalObject->sloppyMethodStructure(isBuiltin);
}

JSFunction* JSFunction::create(VM& vm, JSGlobalObject* globalObject, FunctionExecutable* executable, JSScope* scope)
{
    return create(vm, globalObject, executable, scope, selectStructureForNewFuncExp(globalObject, executable));
}

JSFunction* JSFunction::create(VM& vm, JSGlobalObject*, FunctionExecutable* executable, JSScope* scope, Structure* structure)
{
    JSFunction* result = createImpl(vm, executable, scope, structure);
    executable->notifyCreation(vm, result, "Allocating a function");
    return result;
}

FunctionExecutable* JSFunction::linkBuiltinCodeFromText(VM& vm, BuiltinCode code)
{
    if (code.linkFromText)
        return code.linkFromText(vm);
    RELEASE_ASSERT(code.id < numberOfBuiltinCodes);
    return vm.builtinExecutables()->linkFromText(static_cast<BuiltinCodeIndex>(code.id), NoIntrinsic);
}

JSFunction* JSFunction::create(VM& vm, JSGlobalObject* globalObject, BuiltinCode code, JSScope* scope)
{
    if (!code.executable) {
#if ENABLE(AOT)
        if (JSFunction* function = AOT::builtinFunction(globalObject, code.id))
            return function;
#endif
        code.executable = linkBuiltinCodeFromText(vm, code);
    }
    return create(vm, globalObject, code.executable, scope);
}

JSFunction* JSFunction::create(VM& vm, JSGlobalObject* globalObject, BuiltinCode code, JSScope* scope, Structure* structure)
{
    if (!code.executable) {
#if ENABLE(AOT)
        if (JSFunction* function = AOT::builtinFunction(globalObject, code.id, structure->storedPrototypeObject()))
            return function;
#endif
        code.executable = linkBuiltinCodeFromText(vm, code);
    }
    return create(vm, globalObject, code.executable, scope, structure);
}

// A generator or async function body has no observable identity, so every call of a wrapper whose
// scope is the body's scope can share one body function.
JSFunction* JSFunction::createGeneratorBody(VM& vm, JSGlobalObject* globalObject, FunctionExecutable* executable, JSScope* scope, JSValue wrapper)
{
    ASSERT(isGeneratorOrAsyncFunctionBodyParseMode(executable->parseMode()));
    auto* wrapperFunction = dynamicDowncast<JSFunction>(wrapper);
    if (!wrapperFunction || wrapperFunction->scope() != scope)
        return create(vm, globalObject, executable, scope);

    if (JSFunction* body = wrapperFunction->cachedGeneratorBody(executable, scope))
        return body;

    JSFunction* body = create(vm, globalObject, executable, scope);
    wrapperFunction->ensureRareData(vm)->setGeneratorBodyFunction(vm, body);
    return body;
}

JSFunction* JSFunction::cachedGeneratorBody(FunctionExecutable* executable, JSScope* scope)
{
    if (this->scope() != scope)
        return nullptr;
    FunctionRareData* rareData = this->rareData();
    if (!rareData)
        return nullptr;
    JSFunction* body = rareData->generatorBodyFunction();
    if (!body || body->executable() != executable)
        return nullptr;
    return body;
}

JSFunction* JSFunction::create(VM& vm, JSGlobalObject* globalObject, unsigned length, const String& name, NativeFunction nativeFunction, ImplementationVisibility implementationVisibility, Intrinsic intrinsic, NativeFunction nativeConstructor, const DOMJIT::Signature* signature)
{
    NativeExecutable* executable = vm.getHostFunction(nativeFunction, implementationVisibility, intrinsic, nativeConstructor, signature, length, name);
    Structure* structure = globalObject->hostFunctionStructure();
    JSFunction* function = new (NotNull, allocateCell<JSFunction>(vm)) JSFunction(vm, executable, globalObject, structure);
    function->finishCreation(vm);
    return function;
}

JSFunction::JSFunction(VM& vm, NativeExecutable* executable, JSGlobalObject* globalObject, Structure* structure)
    : Base(vm, globalObject, structure)
    , m_executableOrRareData(std::bit_cast<uintptr_t>(executable))
{
    assertTypeInfoFlagInvariants();
    ASSERT(structure->realm() == globalObject);
}

FunctionRareData* JSFunction::allocateRareData(VM& vm)
{
    uintptr_t executableOrRareData = m_executableOrRareData;
    ASSERT(!(executableOrRareData & rareDataTag));
    FunctionRareData* rareData = FunctionRareData::create(vm, std::bit_cast<ExecutableBase*>(executableOrRareData));
    executableOrRareData = std::bit_cast<uintptr_t>(rareData) | rareDataTag;

    // A DFG compilation thread may be trying to read the rare data
    // We want to ensure that it sees it properly allocated
    WTF::storeStoreFence();

    m_executableOrRareData = executableOrRareData;
    vm.writeBarrier(this, rareData);

    return rareData;
}

JSObject* JSFunction::prototypeForConstruction(VM& vm, JSGlobalObject* globalObject)
{
    // This code assumes getting the prototype is not effectful. That's only
    // true when we can use the allocation profile.
    ASSERT(canUseAllocationProfiles());
    DeferTermination deferScope(vm);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue prototype = get(globalObject, Identifiers::prototypeAtom());
    scope.releaseAssertNoException();
    if (prototype.isObject()) [[likely]]
        return asObject(prototype);
    if (isHostOrBuiltinFunction())
        return this->realm()->objectPrototype();

    JSGlobalObject* scopeGlobalObject = this->scope()->realm();
    // https://tc39.github.io/ecma262/#sec-generator-function-definitions-runtime-semantics-evaluatebody
    if (isGeneratorWrapperParseMode(jsExecutable()->parseMode()))
        return scopeGlobalObject->generatorPrototype();
    // https://tc39.github.io/ecma262/#sec-asyncgenerator-definitions-evaluatebody
    if (isAsyncGeneratorWrapperParseMode(jsExecutable()->parseMode()))
        return scopeGlobalObject->asyncGeneratorPrototype();
    return scopeGlobalObject->objectPrototype();
}

FunctionRareData* JSFunction::allocateAndInitializeRareData(JSGlobalObject* globalObject, size_t inlineCapacity)
{
    uintptr_t executableOrRareData = m_executableOrRareData;
    ASSERT(!(executableOrRareData & rareDataTag));
    ASSERT(canUseAllocationProfiles());
    VM& vm = globalObject->vm();
    JSObject* prototype = prototypeForConstruction(vm, globalObject);
    FunctionRareData* rareData = FunctionRareData::create(vm, std::bit_cast<ExecutableBase*>(executableOrRareData));
    rareData->initializeObjectAllocationProfile(vm, this->realm(), prototype, inlineCapacity, this);
    executableOrRareData = std::bit_cast<uintptr_t>(rareData) | rareDataTag;

    // A DFG compilation thread may be trying to read the rare data
    // We want to ensure that it sees it properly allocated
    WTF::storeStoreFence();

    m_executableOrRareData = executableOrRareData;
    vm.writeBarrier(this, rareData);

    return rareData;
}

FunctionRareData* JSFunction::initializeRareData(JSGlobalObject* globalObject, size_t inlineCapacity)
{
    uintptr_t executableOrRareData = m_executableOrRareData;
    ASSERT(executableOrRareData & rareDataTag);
    ASSERT(canUseAllocationProfiles());
    VM& vm = globalObject->vm();
    JSObject* prototype = prototypeForConstruction(vm, globalObject);
    FunctionRareData* rareData = std::bit_cast<FunctionRareData*>(executableOrRareData & ~rareDataTag);
    rareData->initializeObjectAllocationProfile(vm, this->realm(), prototype, inlineCapacity, this);
    return rareData;
}

String JSFunction::name(VM& vm)
{
    if (isHostFunction()) {
        if (this->inherits<JSBoundFunction>())
            return uncheckedDowncast<JSBoundFunction>(this)->nameString(vm);
#if ENABLE(AOT)
        if (isCompiledClosure())
            return AOT::CompiledCallee::name(this);
#endif
        NativeExecutable* executable = uncheckedDowncast<NativeExecutable>(this->executable());
        return executable->name();
    }
    const Identifier identifier = jsExecutable()->name();
    if (identifier == Identifiers::starDefaultPrivateName())
        return emptyString();
    return identifier.string();
}

String JSFunction::nameWithoutGC(VM& vm)
{
    AssertNoGC assertNoGC;
    if (isHostFunction()) {
        if (this->inherits<JSBoundFunction>())
            return uncheckedDowncast<JSBoundFunction>(this)->nameStringWithoutGC(vm);
#if ENABLE(AOT)
        if (isCompiledClosure())
            return AOT::CompiledCallee::name(this);
#endif
        NativeExecutable* executable = uncheckedDowncast<NativeExecutable>(this->executable());
        return executable->name();
    }
    String name = jsExecutable()->nameWithoutGC();
    if (name.impl() == Identifiers::starDefaultPrivateName().impl())
        return emptyString();
    return name;
}

String JSFunction::displayName(VM& vm)
{
    JSValue displayName = getDirect(vm, Identifiers::displayNameAtom());
    
    if (displayName && isJSString(displayName))
        return String { asString(displayName)->tryGetValue()->get() };
    
    return String();
}

const String JSFunction::calculatedDisplayName(VM& vm)
{
    const String explicitName = displayName(vm);
    
    if (!explicitName.isEmpty())
        return explicitName;

#if ENABLE(AOT)
    if (isCompiledClosure()) {
        // Anonymous functions have no name, as below. The caller then uses the name of the built-in class.
        if (String displayName = AOT::CompiledCallee::displayName(this); !displayName.isNull())
            return displayName.isEmpty() ? String() : displayName;
    }
#endif
    
    const String actualName = name(vm);
    if (!actualName.isEmpty() || isHostOrBuiltinFunction())
        return actualName;

    return jsExecutable()->ecmaName().string();
}

JSString* JSFunction::toString(JSGlobalObject* globalObject)
{
    VM& vm = getVM(globalObject);
    if (inherits<JSBoundFunction>()) {
        JSBoundFunction* function = uncheckedDowncast<JSBoundFunction>(this);
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSValue string = jsMakeNontrivialString(globalObject, "function "_s, function->nameString(vm), "() { [native code] }"_s);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return asString(string);
    } else if (inherits<JSRemoteFunction>()) {
        JSRemoteFunction* function = uncheckedDowncast<JSRemoteFunction>(this);
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSValue string = jsMakeNontrivialString(globalObject, "function "_s, function->nameString(), "() { [native code] }"_s);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return asString(string);
    }

    if (isHostFunction()) {
#if ENABLE(AOT)
        if (isCompiledClosure()) {
            auto scope = DECLARE_THROW_SCOPE(vm);
            JSValue string = AOT::CompiledCallee::sourceText(globalObject, this);
            RETURN_IF_EXCEPTION(scope, nullptr);
            return asString(string);
        }
#endif
        return static_cast<NativeExecutable*>(executable())->toString(globalObject);
    }
    return jsExecutable()->toString(globalObject);
}

const SourceCode* JSFunction::sourceCode() const
{
    if (isHostOrBuiltinFunction())
        return nullptr;
    return &jsExecutable()->source();
}
    
template<typename Visitor>
void JSFunction::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSFunction* thisObject = uncheckedDowncast<JSFunction>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    visitFields(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(JSFunction);

CallData JSFunction::getCallData(JSCell* cell)
{
    return getCallDataInline(cell);
}

static constexpr unsigned prototypeAttributesForNonClass = PropertyAttribute::DontEnum | PropertyAttribute::DontDelete;

static inline JSObject* constructPrototypeObject(JSGlobalObject* globalObject, JSFunction* thisObject)
{
    VM& vm = globalObject->vm();
    JSGlobalObject* scopeGlobalObject = thisObject->scope()->realm();
    // Unlike Function instances, the prototype object of GeneratorFunction instances lacks own "constructor" property.
    // https://tc39.es/ecma262/#sec-runtime-semantics-instantiategeneratorfunctionobject (step 6)
    if (isGeneratorWrapperParseMode(thisObject->jsExecutable()->parseMode()))
        return constructEmptyObject(globalObject, scopeGlobalObject->generatorPrototype());
    // Unlike Function instances, the prototype object of AsyncGeneratorFunction instances lacks own "constructor" property.
    // https://tc39.es/ecma262/#sec-runtime-semantics-instantiateasyncgeneratorfunctionobject (step 6)
    if (isAsyncGeneratorWrapperParseMode(thisObject->jsExecutable()->parseMode()))
        return constructEmptyObject(globalObject, scopeGlobalObject->asyncGeneratorPrototype());

    JSObject* prototype = constructEmptyObject(globalObject, scopeGlobalObject->objectPrototype());
    prototype->putDirect(vm, Identifiers::constructorAtom(), thisObject, static_cast<unsigned>(PropertyAttribute::DontEnum));
    return prototype;
}

bool JSFunction::getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSFunction* thisObject = uncheckedDowncast<JSFunction>(object);

    if (propertyName == Identifiers::prototypeAtom()) {
        if (thisObject->mayHaveNonReifiedPrototype()) {
            unsigned attributes;
            PropertyOffset offset = thisObject->getDirectOffset(vm, propertyName, attributes);
            if (!isValidOffset(offset)) {
                // For class constructors, prototype object is initialized from bytecode via defineOwnProperty().
                ASSERT(!thisObject->jsExecutable()->isClassConstructorFunction());
                AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
                thisObject->putDirect(vm, propertyName, constructPrototypeObject(globalObject, thisObject), prototypeAttributesForNonClass);
                offset = thisObject->getDirectOffset(vm, Identifiers::prototypeAtom(), attributes);
                ASSERT(isValidOffset(offset));
            }
            slot.setValue(thisObject, attributes, thisObject->getDirect(offset), offset);
            return true;
        }
    }

    thisObject->reifyLazyPropertyIfNeeded<JSFunction::SetHasModifiedLengthOrName::No>(vm, globalObject, propertyName);
    RETURN_IF_EXCEPTION(scope, false);

    RELEASE_AND_RETURN(scope, Base::getOwnPropertySlot(thisObject, globalObject, propertyName, slot));
}

void JSFunction::getOwnSpecialPropertyNames(JSObject* object, JSGlobalObject* globalObject, PropertyNameArrayBuilder& propertyNames, DontEnumPropertiesMode mode)
{
    JSFunction* thisObject = uncheckedDowncast<JSFunction>(object);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);

    if (mode == DontEnumPropertiesMode::Include) {
        bool hasLength = thisObject->hasOwnProperty(globalObject, Identifiers::lengthAtom());
        if (scope.exception()) [[unlikely]] {
            hasLength = false;
            scope.clearException();
        }
        if (!thisObject->hasReifiedLength() || hasLength)
            propertyNames.add(Identifiers::lengthAtom());
        bool hasName = thisObject->hasOwnProperty(globalObject, Identifiers::nameAtom());
        if (scope.exception()) [[unlikely]] {
            hasName = false;
            scope.clearException();
        }
        if (!thisObject->hasReifiedName() || hasName)
            propertyNames.add(Identifiers::nameAtom());
        if (!thisObject->isHostOrBuiltinFunction() && thisObject->jsExecutable()->hasPrototypeProperty())
            propertyNames.add(Identifiers::prototypeAtom());
    } else if (mode == DontEnumPropertiesMode::Exclude) {
        PropertyDescriptor descriptor;

        thisObject->getOwnPropertyDescriptor(globalObject, Identifiers::lengthAtom(), descriptor);
        if (scope.exception()) [[unlikely]]
            scope.clearException();
        else if (descriptor.enumerable())
            propertyNames.add(Identifiers::lengthAtom());

        thisObject->getOwnPropertyDescriptor(globalObject, Identifiers::nameAtom(), descriptor);
        if (scope.exception()) [[unlikely]]
            scope.clearException();
        else if (descriptor.enumerable())
            propertyNames.add(Identifiers::nameAtom());
    }
}

#if ENABLE(AOT)
static NEVER_INLINE bool rejectsNewProperty(VM& vm, JSFunction* function, PropertyName propertyName)
{
    return AOT::RuntimeHooks::rejectsNativeConstructorProperty(function->realm(), propertyName) && !function->isHostFunction() && function->jsExecutable()->isPrivateBuiltinFunction() && !isValidOffset(function->structure()->get(vm, propertyName));
}
#endif

bool JSFunction::put(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value, PutPropertySlot& slot)
{
    if (!isThisValueAltered(slot, asObject(cell)) && cell->structure()->isImmutableProperty(propertyName.uid())) [[unlikely]]
        return JSObject::put(cell, globalObject, propertyName, value, slot);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSFunction* thisObject = uncheckedDowncast<JSFunction>(cell);

    if (propertyName == Identifiers::prototypeAtom()) {
        slot.disableCaching();
        if (FunctionRareData* rareData = thisObject->rareData())
            rareData->clear("Store to prototype property of a function");
        if (thisObject->mayHaveNonReifiedPrototype()) {
            if (!isValidOffset(thisObject->getDirectOffset(vm, propertyName))) {
                // For class constructors, prototype object is initialized from bytecode via defineOwnProperty().
                ASSERT(!thisObject->jsExecutable()->isClassConstructorFunction());
                if (slot.thisValue() != thisObject) [[unlikely]]
                    RELEASE_AND_RETURN(scope, JSObject::definePropertyOnReceiver(globalObject, propertyName, value, slot));
                thisObject->putDirect(vm, propertyName, value, prototypeAttributesForNonClass);
                return true;
            }
            RELEASE_AND_RETURN(scope, Base::put(thisObject, globalObject, propertyName, value, slot));
        }
    }

    PropertyStatus propertyType = thisObject->reifyLazyPropertyIfNeeded<>(vm, globalObject, propertyName);
    RETURN_IF_EXCEPTION(scope, false);
    if (propertyType != PropertyStatus::Eager) {
        if (isLazy(propertyType) || slot.thisValue() == JSValue(thisObject))
            slot.disableCaching();
#if ENABLE(AOT)
        if (propertyType == PropertyStatus::Locked && slot.thisValue() == JSValue(thisObject)) {
            bool shouldThrow = slot.isStrictMode() || (slot.context() != PutPropertySlot::ReflectSet && propertyName != Identifiers::hasInstanceSymbol());
            return typeError(globalObject, scope, shouldThrow, AOT::RuntimeHooks::lockedBuiltinPropertyErrorMessage(propertyName).impl());
        }
#endif
    }
    RELEASE_AND_RETURN(scope, Base::put(thisObject, globalObject, propertyName, value, slot));
}

bool JSFunction::deleteProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, DeletePropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSFunction* thisObject = uncheckedDowncast<JSFunction>(cell);

    PropertyStatus propertyType = thisObject->reifyLazyPropertyIfNeeded<>(vm, globalObject, propertyName);
    RETURN_IF_EXCEPTION(scope, false);
    if (isLazy(propertyType))
        slot.disableCaching();
    RELEASE_AND_RETURN(scope, Base::deleteProperty(thisObject, globalObject, propertyName, slot));
}

bool JSFunction::defineOwnProperty(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, const PropertyDescriptor& descriptor, bool throwException)
{
    if (object->structure()->isImmutableProperty(propertyName.uid())) [[unlikely]]
        return JSObject::defineOwnProperty(object, globalObject, propertyName, descriptor, throwException);
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSFunction* thisObject = uncheckedDowncast<JSFunction>(object);

    if (propertyName == Identifiers::prototypeAtom()) {
        if (FunctionRareData* rareData = thisObject->rareData())
            rareData->clear("Store to prototype property of a function");
    }

    if (propertyName == Identifiers::prototypeAtom() && thisObject->mayHaveNonReifiedPrototype()) {
        if (!isValidOffset(thisObject->getDirectOffset(vm, propertyName))) {
            if (thisObject->jsExecutable()->isClassConstructorFunction()) {
                // Fast path for prototype object initialization from bytecode that avoids calling into getOwnPropertySlot().
                ASSERT(descriptor.isDataDescriptor());
                thisObject->putDirect(vm, propertyName, descriptor.value(), descriptor.attributes());
                return true;
            }
            thisObject->putDirect(vm, propertyName, constructPrototypeObject(globalObject, thisObject), prototypeAttributesForNonClass);
        }
    } else {
        PropertyStatus propertyType = thisObject->reifyLazyPropertyIfNeeded<>(vm, globalObject, propertyName);
        RETURN_IF_EXCEPTION(scope, false);
#if ENABLE(AOT)
        if (propertyType == PropertyStatus::Locked && (!AOT::RuntimeHooks::definesInheritedValue(object, propertyName, descriptor) || !AOT::RuntimeHooks::closeNamesOfFunction(vm, object, propertyName))) [[unlikely]]
            return typeError(globalObject, scope, throwException, AOT::RuntimeHooks::lockedBuiltinPropertyErrorMessage(propertyName).impl());
#else
        UNUSED_VARIABLE(propertyType);
#endif
    }

    RELEASE_AND_RETURN(scope, Base::defineOwnProperty(object, globalObject, propertyName, descriptor, throwException));
}

// ECMA 13.2.2 [[Construct]]
CallData JSFunction::getConstructData(JSCell* cell)
{
    return getConstructDataInline(cell);
}

String getCalculatedDisplayName(VM& vm, JSObject* object)
{
    if (!is<JSFunction>(object) && !is<InternalFunction>(object) && !isSlimClosureType(object->type()))
        return emptyString();

    Structure* structure = object->structure();
    unsigned attributes;
    // This function may be called when the mutator isn't running and we are lazily generating a stack trace.
    PropertyOffset offset = structure->getConcurrently(Identifiers::displayNameAtom().impl(), attributes);
    if (offset != invalidOffset && !(attributes & (PropertyAttribute::Accessor | PropertyAttribute::CustomAccessorOrValue))) {
        JSValue displayName = object->getDirect(offset);
        if (displayName && displayName.isString())
            return String { asString(displayName)->tryGetValueWithoutGC()->get() };
    }

    if (auto* function = dynamicDowncast<JSFunction>(object)) {
#if ENABLE(AOT)
        if (function->isCompiledClosure()) {
            if (String displayName = AOT::CompiledCallee::displayName(function); !displayName.isNull())
                return displayName;
        }
#endif
        String actualName = function->nameWithoutGC(vm);
        if (!actualName.isEmpty() || function->isHostOrBuiltinFunction())
            return actualName;

        return function->jsExecutable()->ecmaNameWithoutGC();
    }
    if (auto* function = dynamicDowncast<InternalFunction>(object))
        return function->name();

#if ENABLE(AOT)
    if (String displayName = AOT::CompiledCallee::displayName(object); !displayName.isNull())
        return displayName;
#endif
    return emptyString();
}

void JSFunction::setFunctionName(JSGlobalObject* globalObject, JSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    // The "name" property may have been already been defined as part of a property list in an
    // object literal (and therefore reified).
    if (hasReifiedName())
        return;

    ASSERT(!isHostFunction());
    ASSERT(jsExecutable()->ecmaName().isNull());
    String name;
    if (value.isSymbol()) {
        PrivateName privateName = asSymbol(value)->privateName();
        SymbolImpl& uid = privateName.uid();
        if (uid.isNullSymbol())
            name = emptyString();
        else {
            name = makeNameWithOutOfMemoryCheck(globalObject, scope, "Function "_s, '[', String(&uid), ']');
            RETURN_IF_EXCEPTION(scope, void());
        }
    } else {
        ASSERT(value.isString());
        name = asString(value)->value(globalObject)->get();
        RETURN_IF_EXCEPTION(scope, void());
    }
    RELEASE_AND_RETURN(scope, (void)reifyName(vm, globalObject, name));
}

void JSFunction::reifyLength(VM& vm)
{
    FunctionRareData* rareData = this->ensureRareData(vm);

    ASSERT(!hasReifiedLength());
    double length = originalLength(vm);
    JSValue initialValue = jsNumber(length);
    unsigned initialAttributes = PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly;
    const Identifier& identifier = Identifiers::lengthAtom();
    rareData->setHasReifiedLength();
    AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
    putDirect(vm, identifier, initialValue, initialAttributes);
}

JSFunction::PropertyStatus JSFunction::reifyName(VM& vm, JSGlobalObject* globalObject)
{
    const Identifier& ecmaName = jsExecutable()->ecmaName();
    String name;
    // https://tc39.github.io/ecma262/#sec-exports-runtime-semantics-evaluation
    // When the ident is "*default*", we need to set "default" for the ecma name.
    // This "*default*" name is never shown to users.
    if (ecmaName == Identifiers::starDefaultPrivateName())
        name = Identifiers::defaultAtom().string();
    else
        name = ecmaName.string();
    return reifyName(vm, globalObject, name);
}

JSFunction::PropertyStatus JSFunction::reifyName(VM& vm, JSGlobalObject* globalObject, String name)
{
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    FunctionRareData* rareData = this->ensureRareData(vm);

    ASSERT(!hasReifiedName());
    ASSERT(!isHostFunction());
    unsigned initialAttributes = PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly;
    const Identifier& propID = Identifiers::nameAtom();

    if (jsExecutable()->isGetter())
        name = makeNameWithOutOfMemoryCheck(globalObject, throwScope, "Getter "_s, "get "_s, name);
    else if (jsExecutable()->isSetter())
        name = makeNameWithOutOfMemoryCheck(globalObject, throwScope, "Setter "_s, "set "_s, name);
    RETURN_IF_EXCEPTION(throwScope, PropertyStatus::Lazy);

    rareData->setHasReifiedName();
    AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
    putDirect(vm, propID, jsString(vm, name.releaseImpl()), initialAttributes);
    return PropertyStatus::Reified;
}

template <JSFunction::SetHasModifiedLengthOrName set>
JSFunction::PropertyStatus JSFunction::reifyLazyPropertyIfNeeded(VM& vm, JSGlobalObject* globalObject, PropertyName propertyName)
{
    JSFunction::PropertyStatus status;
    if (isHostOrBuiltinFunction()) {
        status = reifyLazyPropertyForHostOrBuiltinIfNeeded(vm, globalObject, propertyName);
#if ENABLE(AOT)
        if constexpr (set == SetHasModifiedLengthOrName::Yes) {
            if (vm.mayLockBuiltins() && status == PropertyStatus::Eager && rejectsNewProperty(vm, this, propertyName)) [[unlikely]] {
                // Only the outermost built-in function refuses, as in compiled code (Closure::isBuiltinFunction()). An inner one takes the name, uncached.
                return jsExecutable()->topLevelExecutable() == jsExecutable() ? PropertyStatus::Locked : PropertyStatus::Lazy;
            }
        }
#endif
    } else if (PropertyStatus lazyPrototype = reifyLazyPrototypeIfNeeded(vm, globalObject, propertyName); isLazy(lazyPrototype))
        status = lazyPrototype;
    else if (PropertyStatus lazyLength = reifyLazyLengthIfNeeded(vm, globalObject, propertyName); isLazy(lazyLength))
        status = lazyLength;
    else if (PropertyStatus lazyName = reifyLazyNameIfNeeded(vm, globalObject, propertyName); isLazy(lazyName))
        status = lazyName;
    else
        status = PropertyStatus::Eager;

    if constexpr (set == SetHasModifiedLengthOrName::Yes) {
        // Skip if length/name haven't been reified yet (no transition = no own length/name slot),
        // or if this is a JSBoundFunction (which tracks modifications differently).
        if (!structure()->didTransition() || this->inherits<JSBoundFunction>())
            return status;
        bool isLengthProperty = propertyName == Identifiers::lengthAtom();
        bool isNameProperty = propertyName == Identifiers::nameAtom();
        if (!isLengthProperty && !isNameProperty)
            return status;
        FunctionRareData* rareData = ensureRareData(vm);
        if (isLengthProperty)
            rareData->setHasModifiedLengthForBoundOrNonHostFunction();
        else
            rareData->setHasModifiedNameForBoundOrNonHostFunction();
    }

    return status;
}

JSFunction::PropertyStatus JSFunction::reifyLazyPropertyForHostOrBuiltinIfNeeded(VM& vm, JSGlobalObject* globalObject, PropertyName propertyName)
{
    ASSERT(isHostOrBuiltinFunction());
    // length is lazy for everything in here (host, builtin, bound, remote).
    PropertyStatus lazyLength = reifyLazyLengthIfNeeded(vm, globalObject, propertyName);
    if (isLazy(lazyLength))
        return lazyLength;
    return reifyLazyBoundNameIfNeeded(vm, globalObject, propertyName);
}

JSFunction::PropertyStatus JSFunction::reifyLazyPrototypeIfNeeded(VM& vm, JSGlobalObject* globalObject, PropertyName propertyName)
{
    if (propertyName == Identifiers::prototypeAtom() && mayHaveNonReifiedPrototype()) {
        if (!getDirect(vm, propertyName)) {
            // For class constructors, prototype object is initialized from bytecode via defineOwnProperty().
            ASSERT(!jsExecutable()->isClassConstructorFunction());
            AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
            putDirect(vm, propertyName, constructPrototypeObject(globalObject, this), prototypeAttributesForNonClass);
            return PropertyStatus::Reified;
        }
        return PropertyStatus::Lazy;
    }
    return PropertyStatus::Eager;
}

JSFunction::PropertyStatus JSFunction::reifyLazyLengthIfNeeded(VM& vm, JSGlobalObject*, PropertyName propertyName)
{
    if (propertyName == Identifiers::lengthAtom()) {
        if (!hasReifiedLength()) {
            reifyLength(vm);
            return PropertyStatus::Reified;
        }
        return PropertyStatus::Lazy;
    }
    return PropertyStatus::Eager;
}

JSFunction::PropertyStatus JSFunction::reifyLazyNameIfNeeded(VM& vm, JSGlobalObject* globalObject, PropertyName propertyName)
{
    if (propertyName == Identifiers::nameAtom()) {
        if (!hasReifiedName())
            return reifyName(vm, globalObject);
        return PropertyStatus::Lazy;
    }
    return PropertyStatus::Eager;
}

JSC_DEFINE_CUSTOM_GETTER(nameOfFunctionNamedAsBound, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    JSFunction* function = uncheckedDowncast<JSFunction>(JSValue::decode(thisValue));
    return JSValue::encode(uncheckedDowncast<NativeExecutable>(function->executable())->nameJSString(globalObject->vm()));
}

JSFunction::PropertyStatus JSFunction::reifyLazyBoundNameIfNeeded(VM& vm, JSGlobalObject* globalObject, PropertyName propertyName)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    const Identifier& nameIdent = Identifiers::nameAtom();
    if (propertyName != nameIdent)
        return PropertyStatus::Eager;

    if (hasReifiedName())
        return PropertyStatus::Lazy;

    if (isBuiltinFunction())
        RELEASE_AND_RETURN(scope, reifyName(vm, globalObject));
    else if (this->inherits<JSBoundFunction>()) {
        FunctionRareData* rareData = this->ensureRareData(vm);
        JSString* name = uncheckedDowncast<JSBoundFunction>(this)->name(vm);
        JSString* string = jsString(globalObject, vm.smallStrings.boundPrefixString(), name);
        RETURN_IF_EXCEPTION(scope, PropertyStatus::Lazy);
        unsigned initialAttributes = PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly;
        rareData->setHasReifiedName();
        AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
        putDirect(vm, nameIdent, string, initialAttributes);
    } else if (this->inherits<JSRemoteFunction>()) {
        FunctionRareData* rareData = this->ensureRareData(vm);
        JSString* name = uncheckedDowncast<JSRemoteFunction>(this)->nameMayBeNull();
        if (!name)
            name = jsEmptyString(vm);
        unsigned initialAttributes = PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly;
        rareData->setHasReifiedName();
        AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
        putDirect(vm, nameIdent, name, initialAttributes);
    } else {
        ASSERT(isNonBoundHostFunction());
        FunctionRareData* rareData = this->ensureRareData(vm);
        unsigned initialAttributes = PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly;
        rareData->setHasReifiedName();
        AllowLazyMaterializationOfImmutableProperties allowMaterialization(vm);
        if (uncheckedDowncast<NativeExecutable>(executable())->isNamedAsBound()) {
            // A custom value: what looks for a name that the program gave the function finds none.
            putDirectCustomAccessor(vm, nameIdent, CustomGetterSetter::create(vm, nameOfFunctionNamedAsBound, nullptr), initialAttributes | PropertyAttribute::CustomValue);
            return PropertyStatus::Reified;
        }
        JSString* name = nullptr;
#if ENABLE(AOT)
        if (isCompiledClosure())
            name = jsString(vm, AOT::CompiledCallee::name(this).releaseImpl());
        else
#endif
            name = uncheckedDowncast<NativeExecutable>(executable())->nameJSString(vm);
        putDirect(vm, nameIdent, name, initialAttributes);
    }
    return PropertyStatus::Reified;
}

#if ASSERT_ENABLED
void JSFunction::assertTypeInfoFlagInvariants()
{
    // If you change this, you'll need to update speculationFromClassInfoInheritance.
    const ClassInfo* info = classInfo();
    if (!(inlineTypeFlags() & ImplementsDefaultHasInstance))
        RELEASE_ASSERT(info->methodTable.customHasInstance != JSCell::customHasInstance);
    else
        RELEASE_ASSERT(info != JSBoundFunction::info());
}
#endif // ASSERT_ENABLED

} // namespace JSC
