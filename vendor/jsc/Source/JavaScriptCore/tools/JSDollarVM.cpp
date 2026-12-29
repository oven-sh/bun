/*
 * Copyright (C) 2015-2026 Apple Inc. All rights reserved.
 * Copyright (C) 2026 Igalia S.L.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"

#if !USE(BUN_JSC_ADDITIONS) || BUN_ENABLE_JSDOLLARVM || defined(BUN_JSDOLLARVM_FORCE)

#include "JSDollarVM.h"

#include "AccessCase.h"
#include "ArrayPrototype.h"
#include "BlockDirectoryInlines.h"
#include "BuiltinNames.h"
#include "CachedCall.h"
#include "CharacterPropertyDataGenerator.h"
#include "CodeBlock.h"
#include "Completion.h"
#include "ControlFlowProfiler.h"
#include "DOMAttributeGetterSetter.h"
#include "DOMJITCallDOMGetterSnippet.h"
#include "DOMJITGetterSetter.h"
#include "Debugger.h"
#include "ExecutableBaseInlines.h"
#include "FastMallocAlignedMemoryAllocator.h"
#include "FrameTracers.h"
#include "FunctionCodeBlock.h"
#include "GetterSetter.h"
#include "HeapProfiler.h"
#include "HeapSnapshotBuilder.h"
#include "HelperThreadPool.h"
#include "ImmutablePropertyNames.h"
#include "InitializeThreading.h"
#include "InterpreterInlines.h"
#include "JITSizeStatistics.h"
#include "JSArray.h"
#include "JSAsyncGenerator.h"
#include "JSCInlines.h"
#include "JSGenerator.h"
#include "JSGlobalProxyInlines.h"
#include "JSModuleNamespaceObject.h"
#include "JSModuleRecord.h"
#include "JSONObject.h"
#include "JSModuleLoader.h"
#include "JSLexicalEnvironmentInlines.h"
#include "JSPromise.h"
#include "JSString.h"
#include "LinkBuffer.h"
#include "MarkedSpaceInlines.h"
#include "NativeCallee.h"
#include "ObjectConstructor.h"
#include "ObjectPropertyCondition.h"
#include "OperationResult.h"
#include "Options.h"
#include "Parser.h"
#include "PreventCollectionScope.h"
#include "ProbeContext.h"
#include "PropertyInlineCacheClearingWatchpoint.h"
#include "PropertyRun.h"
#include "Scribble.h"
#include "ShadowChicken.h"
#include "Snippet.h"
#include "SnippetParams.h"
#include "Strong.h"
#include "StructureCreateInlines.h"
#include "TopExceptionScope.h"
#include "TerminationDeadline.h"
#include "TypeProfiler.h"
#include "TypeProfilerLog.h"
#include "VMEntryScopeInlines.h"
#include "VMInspector.h"
#include "VMTrapsInlines.h"
#include "WasmCapabilities.h"
#if USE(BUN_JSC_ADDITIONS)
#include "BufferAccessorRegistry.h"
#include "JSArrayBufferView.h"
#include "JSBigInt.h"
#include "MathCommon.h"
#include "ObjectConstructor.h"
#include <wtf/UnalignedAccess.h>
#endif
#include "AOTBuiltinTable.h"
#include <bmalloc/BPlatform.h>
#include <unicode/uversion.h>
#include <wtf/ApproximateTime.h>
#include <wtf/Box.h>
#include <wtf/CPUTime.h>
#include <wtf/DataLog.h>
#include <wtf/Language.h>
#include <wtf/MemoryPressureHandler.h>
#include <wtf/ProcessID.h>
#include <wtf/StringPrintStream.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/TimeZone.h>
#include <wtf/WTFProcess.h>
#include <wtf/threads/BinarySemaphore.h>
#include <wtf/unicode/icu/ICUHelpers.h>

#if BUSE(LIBPAS)
WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN
#include <bmalloc/pas_debug_spectrum.h>
#include <bmalloc/pas_fd_stream.h>
#include <bmalloc/pas_heap_lock.h>
WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
#endif

#if ENABLE(RETURN_ADDRESS_SIGNING)
#include <sys/auxv.h>
#endif

#if ENABLE(WEBASSEMBLY)
#include "JSWebAssemblyHelpers.h"
#include "JSWebAssemblyInstance.h"
#include "JSWebAssemblyStruct.h"
#include "WasmCallee.h"
#include "WasmCalleeGroup.h"
#include "WasmModuleInformation.h"
#include "WasmStreamingCompiler.h"
#include "WasmStreamingParser.h"
#include "WasmTypeDefinition.h"
#include "WebAssemblyFunctionBase.h"
#endif

#if ENABLE(WEBASSEMBLY_DEBUGGER)
#include "WasmDebugServer.h"
#endif

#if USE(BUN_JSC_ADDITIONS)
#include "BunFFI.h"
#include "FFIContext.h"
#include "FFIConversions.h"
#include "FFISignature.h"
#include "FFIStubs.h"
#include "FFITestFixtures.h"
#include "FFIType.h"
#include "JSFFICallback.h"
#include "JSFFIFunction.h"
#include "ObjectConstructor.h"
#include <bit>
#include <cmath>
#include <cstring>
#include <optional>
#endif

#if PLATFORM(COCOA)
#include <wtf/cocoa/CrashReporter.h>
#endif

using namespace JSC;

IGNORE_WARNINGS_BEGIN("frame-address")

extern "C" void SYSV_ABI ctiMasmProbeTrampoline();

namespace JSC {

// This class is only here as a simple way to grant JSDollarVM friend privileges
// to all the classes that it needs special access to.
class JSDollarVMHelper {
public:
    JSDollarVMHelper(VM& vm)
        : m_vm(vm)
    { }

    void updateVMStackLimits() { return m_vm.updateStackLimits(); };

    static void setOwnerIsDead(GCAwareJITStubRoutine& stub) { stub.m_ownerIsDead = true; }

    VM& m_vm;
};

} // namespace JSC

namespace {

static JSC_DECLARE_HOST_FUNCTION(functionDOMJITGetterComplexEnableException);
static JSC_DECLARE_HOST_FUNCTION(functionDOMJITFunctionObjectWithTypeCheck);
static JSC_DECLARE_HOST_FUNCTION(functionDOMJITCheckJSCastObjectWithTypeCheck);

// We must RELEASE_ASSERT(Options::useDollarVM()) in all JSDollarVM functions
// that are non-trivial at an eye's glance. This includes (but is not limited to):
//      constructors
//      create() factory
//      createStructure() factory
//      finishCreation()
//      HOST_CALL or operation functions
//      Constructors and methods of utility and test classes
//      lambda functions
//
// The way to do this RELEASE_ASSERT is with the DollarVMAssertScope below.
//
// The only exception are some constexpr constructors used for instantiating
// globals (since these must have trivial constructors) e.g. DOMJITAttribute.
// Instead, these constructors should always be ALWAYS_INLINE.

class JSDollarVMCallFrame : public JSNonFinalObject {
    using Base = JSNonFinalObject;
public:
    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    JSDollarVMCallFrame(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static JSDollarVMCallFrame* create(JSGlobalObject* globalObject, CallFrame* callFrame, unsigned requestedFrameIndex)
    {
        DollarVMAssertScope assertScope;
        VM& vm = globalObject->vm();
        Structure* structure = createStructure(vm, globalObject, jsNull());
        JSDollarVMCallFrame* frame = new (NotNull, allocateCell<JSDollarVMCallFrame>(vm)) JSDollarVMCallFrame(vm, structure);
        frame->finishCreation(vm, callFrame, requestedFrameIndex);
        return frame;
    }

    void finishCreation(VM& vm, CallFrame* callFrame, unsigned requestedFrameIndex)
    {
        DollarVMAssertScope assertScope;
        Base::finishCreation(vm);

        auto addProperty = [&] (VM& vm, ASCIILiteral name, JSValue value) {
            DollarVMAssertScope assertScope;
            JSDollarVMCallFrame::addProperty(vm, name, value);
        };

        unsigned frameIndex = 0;
        bool isValid = false;
        StackVisitor::visit(callFrame, vm, [&] (StackVisitor& visitor) {
            DollarVMAssertScope assertScope;

            if (frameIndex++ != requestedFrameIndex)
                return IterationStatus::Continue;

            addProperty(vm, "name"_s, jsString(vm, visitor->functionName().impl()));

            if (visitor->callee().isCell())
                addProperty(vm, "callee"_s, visitor->callee().asCell());

            CodeBlock* codeBlock = visitor->codeBlock();
            if (codeBlock) {
                addProperty(vm, "codeBlock"_s, codeBlock);
                addProperty(vm, "unlinkedCodeBlock"_s, codeBlock->unlinkedCodeBlock());
                addProperty(vm, "executable"_s, codeBlock->ownerExecutable());
            }
            isValid = true;

            return IterationStatus::Done;
        });

        addProperty(vm, "valid"_s, jsBoolean(isValid));
    }

    DECLARE_INFO;

private:
    void addProperty(VM& vm, ASCIILiteral name, JSValue value)
    {
        DollarVMAssertScope assertScope;
        Identifier identifier = Identifier::fromString(vm, name);
        putDirect(vm, identifier, value);
    }
};

const ClassInfo JSDollarVMCallFrame::s_info = { "CallFrame"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDollarVMCallFrame) };

class ElementHandleOwner;
class Root;

class Element : public JSNonFinalObject {
public:
    Element(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    typedef JSNonFinalObject Base;
    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    NODELETE Root* root() const { return m_root.get(); }
    void setRoot(VM& vm, Root* root) { m_root.set(vm, this, root); }

    static Element* create(VM& vm, JSGlobalObject* globalObject, Root* root)
    {
        DollarVMAssertScope assertScope;
        Structure* structure = createStructure(vm, globalObject, jsNull());
        Element* element = new (NotNull, allocateCell<Element>(vm)) Element(vm, structure);
        element->finishCreation(vm, root);
        return element;
    }

    void finishCreation(VM&, Root*);

    DECLARE_VISIT_CHILDREN;

    static ElementHandleOwner* handleOwner();

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    DECLARE_INFO;

private:
    WriteBarrier<Root> m_root;
};

template<typename Visitor>
void Element::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    DollarVMAssertScope assertScope;
    Element* thisObject = uncheckedDowncast<Element>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_root);
}

DEFINE_VISIT_CHILDREN(Element);

class ElementHandleOwner final : public WeakHandleOwner {
    WTF_MAKE_TZONE_ALLOCATED(ElementHandleOwner);
public:
    bool isReachableFromOpaqueRoots(JSC::Handle<JSC::Unknown> handle, void*, AbstractSlotVisitor& visitor, ASCIILiteral* reason) final
    {
        DollarVMAssertScope assertScope;
        if (reason) [[unlikely]]
            *reason = "JSC::Element is opaque root"_s;
        Element* element = uncheckedDowncast<Element>(handle.slot()->asCell());
        return visitor.containsOpaqueRoot(element->root());
    }
};

WTF_MAKE_TZONE_ALLOCATED_IMPL(ElementHandleOwner);

class Root final : public JSDestructibleObject {
public:
    using Base = JSDestructibleObject;
    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.destructibleObjectSpace();
    }

    Root(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    NODELETE Element* element()
    {
        return m_element.get();
    }

    void setElement(Element* element)
    {
        DollarVMAssertScope assertScope;
        Weak<Element> newElement(element, Element::handleOwner());
        m_element.swap(newElement);
    }

    static Root* create(VM& vm, JSGlobalObject* globalObject)
    {
        DollarVMAssertScope assertScope;
        Structure* structure = createStructure(vm, globalObject, jsNull());
        Root* root = new (NotNull, allocateCell<Root>(vm)) Root(vm, structure);
        root->finishCreation(vm);
        return root;
    }

    static void destroy(JSCell* cell)
    {
        DollarVMAssertScope assertScope;
        static_cast<Root*>(cell)->Root::~Root();
    }

    DECLARE_INFO;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    DECLARE_VISIT_CHILDREN;

private:
    Weak<Element> m_element;
};

template<typename Visitor>
void Root::visitChildrenImpl(JSCell* thisObject, Visitor& visitor)
{
    DollarVMAssertScope assertScope;
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.addOpaqueRoot(thisObject);
}

DEFINE_VISIT_CHILDREN(Root);

class SimpleObject : public JSNonFinalObject {
public:
    SimpleObject(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    typedef JSNonFinalObject Base;
    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static SimpleObject* create(VM& vm, JSGlobalObject* globalObject)
    {
        DollarVMAssertScope assertScope;
        Structure* structure = createStructure(vm, globalObject, jsNull());
        SimpleObject* simpleObject = new (NotNull, allocateCell<SimpleObject>(vm)) SimpleObject(vm, structure);
        simpleObject->finishCreation(vm);
        return simpleObject;
    }

    DECLARE_VISIT_CHILDREN;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    NODELETE JSValue hiddenValue()
    {
        return m_hiddenValue.get();
    }

    void setHiddenValue(VM& vm, JSValue value)
    {
        ASSERT(value.isCell());
        m_hiddenValue.set(vm, this, value);
    }

    NODELETE static CallData getConstructData(JSCell*)
    {
        CallData constructData;
        constructData.type = CallData::Type::Native;
        constructData.native.function = callHostFunctionAsConstructor;
        constructData.native.isBoundFunction = false;
        constructData.native.isWasm = false;
        return constructData;
    }

    DECLARE_INFO;

private:
    WriteBarrier<JSC::Unknown> m_hiddenValue;
};

template<typename Visitor>
void SimpleObject::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    DollarVMAssertScope assertScope;
    SimpleObject* thisObject = uncheckedDowncast<SimpleObject>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_hiddenValue);
}

DEFINE_VISIT_CHILDREN(SimpleObject);

class ImpureGetter : public JSNonFinalObject {
public:
    ImpureGetter(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef JSNonFinalObject Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags | JSC::GetOwnPropertySlotIsImpure | JSC::OverridesGetOwnPropertySlot;

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static ImpureGetter* create(VM& vm, Structure* structure, JSObject* delegate)
    {
        DollarVMAssertScope assertScope;
        ImpureGetter* getter = new (NotNull, allocateCell<ImpureGetter>(vm)) ImpureGetter(vm, structure);
        getter->finishCreation(vm, delegate);
        return getter;
    }

    void finishCreation(VM& vm, JSObject* delegate)
    {
        DollarVMAssertScope assertScope;
        Base::finishCreation(vm);
        if (delegate)
            m_delegate.set(vm, this, delegate);
    }

    static bool getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName name, PropertySlot& slot)
    {
        DollarVMAssertScope assertScope;
        VM& vm = globalObject->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        ImpureGetter* thisObject = uncheckedDowncast<ImpureGetter>(object);
        
        if (thisObject->m_delegate) {
            if (thisObject->m_delegate->getPropertySlot(globalObject, name, slot))
                return true;
            RETURN_IF_EXCEPTION(scope, false);
        }

        return Base::getOwnPropertySlot(object, globalObject, name, slot);
    }

    DECLARE_VISIT_CHILDREN;

    void setDelegate(VM& vm, JSObject* delegate)
    {
        m_delegate.set(vm, this, delegate);
    }

private:
    WriteBarrier<JSObject> m_delegate;
};

template<typename Visitor>
void ImpureGetter::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    DollarVMAssertScope assertScope;
    ASSERT_GC_OBJECT_INHERITS(cell, info());
    Base::visitChildren(cell, visitor);
    ImpureGetter* thisObject = uncheckedDowncast<ImpureGetter>(cell);
    visitor.append(thisObject->m_delegate);
}

DEFINE_VISIT_CHILDREN(ImpureGetter);

static JSC_DECLARE_CUSTOM_GETTER(customGetterValueGetter);
static JSC_DECLARE_CUSTOM_GETTER(customGetterAcessorGetter);

class CustomGetter : public JSNonFinalObject {
public:
    CustomGetter(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef JSNonFinalObject Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags | JSC::OverridesGetOwnPropertySlot;

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static CustomGetter* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        CustomGetter* getter = new (NotNull, allocateCell<CustomGetter>(vm)) CustomGetter(vm, structure);
        getter->finishCreation(vm);
        return getter;
    }

    static bool getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
    {
        DollarVMAssertScope assertScope;
        VM& vm = globalObject->vm();
        CustomGetter* thisObject = uncheckedDowncast<CustomGetter>(object);
        if (propertyName == PropertyName(Identifier::fromString(vm, "customGetter"_s))) {
            slot.setCacheableCustom(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum, customGetterValueGetter);
            return true;
        }
        
        if (propertyName == PropertyName(Identifier::fromString(vm, "customGetterAccessor"_s))) {
            slot.setCacheableCustom(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::CustomAccessor, customGetterAcessorGetter);
            return true;
        }
        
        return JSObject::getOwnPropertySlot(thisObject, globalObject, propertyName, slot);
    }
};

JSC_DEFINE_CUSTOM_GETTER(customGetterValueGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    CustomGetter* thisObject = dynamicDowncast<CustomGetter>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    bool shouldThrow = thisObject->get(globalObject, PropertyName(Identifier::fromString(vm, "shouldThrow"_s))).toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (shouldThrow)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(jsNumber(100));
}

JSC_DEFINE_CUSTOM_GETTER(customGetterAcessorGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    bool shouldThrow = thisObject->get(globalObject, PropertyName(Identifier::fromString(vm, "shouldThrow"_s))).toBoolean(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (shouldThrow)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(jsNumber(100));
}

static JSC_DECLARE_CUSTOM_GETTER(runtimeArrayLengthGetter);

class RuntimeArray : public JSArray {
public:
    typedef JSArray Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags | OverridesGetOwnPropertySlot | InterceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero;

IGNORE_WARNINGS_BEGIN("unused-const-variable")
    static constexpr DestructionMode needsDestruction = DoesNotNeedDestruction;
IGNORE_WARNINGS_END

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static RuntimeArray* create(JSGlobalObject* globalObject, CallFrame* callFrame)
    {
        DollarVMAssertScope assertScope;
        VM& vm = globalObject->vm();
        Structure* structure = createStructure(vm, globalObject, createPrototype(vm, globalObject));
        RuntimeArray* runtimeArray = new (NotNull, allocateCell<RuntimeArray>(vm)) RuntimeArray(globalObject, structure);
        runtimeArray->finishCreation(globalObject, callFrame);
        vm.heap.addFinalizer(runtimeArray, destroy);
        return runtimeArray;
    }

    ~RuntimeArray() { }

    NODELETE static void destroy(JSCell* cell)
    {
        DollarVMAssertScope assertScope;
        static_cast<RuntimeArray*>(cell)->RuntimeArray::~RuntimeArray();
    }

    static bool getOwnPropertySlot(JSObject* object, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
    {
        DollarVMAssertScope assertScope;
        RuntimeArray* thisObject = uncheckedDowncast<RuntimeArray>(object);
        if (propertyName == Identifiers::lengthAtom()) {
            slot.setCacheableCustom(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum, runtimeArrayLengthGetter);
            return true;
        }

        std::optional<uint32_t> index = parseIndex(propertyName);
        if (index && index.value() < thisObject->getLength()) {
            slot.setValue(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::DontEnum, jsNumber(thisObject->m_vector[index.value()]));
            return true;
        }

        return JSObject::getOwnPropertySlot(thisObject, globalObject, propertyName, slot);
    }

    static bool getOwnPropertySlotByIndex(JSObject* object, JSGlobalObject* globalObject, unsigned index, PropertySlot& slot)
    {
        DollarVMAssertScope assertScope;
        RuntimeArray* thisObject = uncheckedDowncast<RuntimeArray>(object);
        if (index < thisObject->getLength()) {
            slot.setValue(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::DontEnum, jsNumber(thisObject->m_vector[index]));
            return true;
        }

        return JSObject::getOwnPropertySlotByIndex(thisObject, globalObject, index, slot);
    }

    NODELETE static NO_RETURN_DUE_TO_CRASH bool put(JSCell*, JSGlobalObject*, PropertyName, JSValue, PutPropertySlot&)
    {
        RELEASE_ASSERT_NOT_REACHED();
    }

    // Bun: Reflect.deleteProperty() is a native function here, and it hands an index over by name (ReflectObject.cpp).
    // Upstream's is `delete target[key]`, which brings a number by index and does not come here with one.
    static bool deleteProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, DeletePropertySlot&)
    {
        DollarVMAssertScope assertScope;
        if (std::optional<uint32_t> index = parseIndex(propertyName))
            return cell->methodTable()->deletePropertyByIndex(cell, globalObject, index.value());
        RELEASE_ASSERT_NOT_REACHED();
    }

    NODELETE unsigned getLength() const { return m_vector.size(); }

    DECLARE_INFO;

    NODELETE static ArrayPrototype* createPrototype(VM&, JSGlobalObject* globalObject)
    {
        DollarVMAssertScope assertScope;
        return globalObject->arrayPrototype();
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(DerivedArrayType, StructureFlags), info(), NonArray);
    }

protected:
    void finishCreation(JSGlobalObject* globalObject, CallFrame* callFrame)
    {
        DollarVMAssertScope assertScope;
        VM& vm = globalObject->vm();
        Base::finishCreation(vm);
        ASSERT(inherits(info()));

        for (size_t i = 0; i < callFrame->argumentCount(); i++)
            m_vector.append(callFrame->argument(i).toInt32(globalObject));
    }

private:
    RuntimeArray(JSGlobalObject* globalObject, Structure* structure)
        : JSArray(globalObject->vm(), structure, nullptr)
    {
        DollarVMAssertScope assertScope;
    }

    Vector<int> m_vector;
};

JSC_DEFINE_CUSTOM_GETTER(runtimeArrayLengthGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    RuntimeArray* thisObject = dynamicDowncast<RuntimeArray>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(jsNumber(thisObject->getLength()));
}

static JSC_DECLARE_CUSTOM_GETTER(testStaticAccessorGetter);
static JSC_DECLARE_CUSTOM_SETTER(testStaticAccessorPutter);

JSC_DEFINE_CUSTOM_GETTER(testStaticAccessorGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    
    JSObject* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);

    if (JSValue result = thisObject->getDirect(vm, PropertyName(Identifier::fromString(vm, "testField"_s))))
        return JSValue::encode(result);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_CUSTOM_SETTER(testStaticAccessorPutter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    
    JSValue receiver = JSValue::decode(thisValue);
    JSObject* thisObject = receiver.isObject() ? asObject(receiver) : receiver.synthesizePrototype(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    RELEASE_ASSERT(thisObject);

    return thisObject->putDirect(vm, PropertyName(Identifier::fromString(vm, "testField"_s)), JSValue::decode(value));
}

static const struct CompactHashIndex staticCustomAccessorTableIndex[4] = {
    { 2, -1 },
    { 0, -1 },
    { 1, -1 },
    { -1, -1 },
};

static const struct JSC::HashTableValue staticCustomAccessorTableValues[3] = {
    { "testStaticAccessor"_s, static_cast<unsigned>(PropertyAttribute::CustomAccessor), NoIntrinsic, { JSC::HashTableValue::GetterSetterType, testStaticAccessorGetter, testStaticAccessorPutter } },
    { "testStaticAccessorDontEnum"_s, PropertyAttribute::CustomAccessor | PropertyAttribute::DontEnum, NoIntrinsic, { JSC::HashTableValue::GetterSetterType, testStaticAccessorGetter, testStaticAccessorPutter } },
    { "testStaticAccessorReadOnly"_s, PropertyAttribute::CustomAccessor | PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly, NoIntrinsic, { JSC::HashTableValue::GetterSetterType, testStaticAccessorGetter, nullptr } },
};

static const struct JSC::HashTable staticCustomAccessorTable =
    { 3, 3, PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::CustomAccessor, nullptr, staticCustomAccessorTableValues, staticCustomAccessorTableIndex };

class StaticCustomAccessor : public JSNonFinalObject {
    using Base = JSNonFinalObject;
public:
    StaticCustomAccessor(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;

    static constexpr unsigned StructureFlags = Base::StructureFlags | HasStaticPropertyTable | OverridesGetOwnPropertySlot;

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static StaticCustomAccessor* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        StaticCustomAccessor* accessor = new (NotNull, allocateCell<StaticCustomAccessor>(vm)) StaticCustomAccessor(vm, structure);
        accessor->finishCreation(vm);
        return accessor;
    }

    static bool getOwnPropertySlot(JSObject* thisObject, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
    {
        if (String(propertyName.uid()) == "thinAirCustomGetter"_s) {
            slot.setCacheableCustom(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::CustomAccessor, testStaticAccessorGetter);
            return true;
        }
        return JSNonFinalObject::getOwnPropertySlot(thisObject, globalObject, propertyName, slot);
    }
};

static JSC_DECLARE_CUSTOM_GETTER(testStaticValueGetter);
static JSC_DECLARE_CUSTOM_SETTER(testStaticValuePutter);
static JSC_DECLARE_CUSTOM_SETTER(testStaticValuePutterSetFlag);

JSC_DEFINE_CUSTOM_GETTER(testStaticValueGetter, (JSGlobalObject*, EncodedJSValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_CUSTOM_SETTER(testStaticValuePutter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    
    JSObject* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);

    return thisObject->putDirect(vm, PropertyName(Identifier::fromString(vm, "testStaticValue"_s)), JSValue::decode(value));
}

JSC_DEFINE_CUSTOM_SETTER(testStaticValuePutterSetFlag, (JSGlobalObject* globalObject, EncodedJSValue thisValue, EncodedJSValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);

    return thisObject->putDirect(vm, PropertyName(Identifier::fromString(vm, "testStaticValueSetterCalled"_s)), jsBoolean(true));
}

static const struct CompactHashIndex staticCustomValueTableIndex[5] = {
    { 1, 4 },
    { -1, -1 },
    { 0, -1 },
    { 2, -1 },
    { 3, -1 },
};

static const struct JSC::HashTableValue staticCustomValueTableValues[4] = {
    { "testStaticValue"_s, static_cast<unsigned>(PropertyAttribute::CustomValue), NoIntrinsic, { JSC::HashTableValue::GetterSetterType, testStaticValueGetter, testStaticValuePutter } },
    { "testStaticValueNoSetter"_s, PropertyAttribute::CustomValue | PropertyAttribute::DontEnum, NoIntrinsic, { JSC::HashTableValue::GetterSetterType, testStaticValueGetter, nullptr } },
    { "testStaticValueReadOnly"_s, PropertyAttribute::CustomValue | PropertyAttribute::DontEnum | PropertyAttribute::ReadOnly, NoIntrinsic, { JSC::HashTableValue::GetterSetterType, testStaticValueGetter, nullptr } },
    { "testStaticValueSetFlag"_s, static_cast<unsigned>(PropertyAttribute::CustomValue), NoIntrinsic, { JSC::HashTableValue::GetterSetterType, testStaticValueGetter, testStaticValuePutterSetFlag } },
};

static const struct JSC::HashTable staticCustomValueTable =
    { 4, 3, PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::CustomValue, nullptr, staticCustomValueTableValues, staticCustomValueTableIndex };

class StaticCustomValue : public JSNonFinalObject {
    using Base = JSNonFinalObject;
public:
    StaticCustomValue(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;

    static constexpr unsigned StructureFlags = Base::StructureFlags | HasStaticPropertyTable;

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static StaticCustomValue* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        StaticCustomValue* accessor = new (NotNull, allocateCell<StaticCustomValue>(vm)) StaticCustomValue(vm, structure);
        accessor->finishCreation(vm);
        return accessor;
    }
};

static JSC_DECLARE_HOST_FUNCTION(staticDontDeleteDontEnumMethod);

class StaticDontDeleteDontEnum : public JSNonFinalObject {
public:
    using Base = JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags | HasStaticPropertyTable;

    StaticDontDeleteDontEnum(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static StaticDontDeleteDontEnum* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        StaticDontDeleteDontEnum* result = new (NotNull, allocateCell<StaticDontDeleteDontEnum>(vm)) StaticDontDeleteDontEnum(vm, structure);
        result->finishCreation(vm);
        return result;
    }
};

JSC_DEFINE_HOST_FUNCTION(staticDontDeleteDontEnumMethod, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return encodedJSUndefined();
}

static const struct CompactHashIndex staticDontDeleteDontEnumTableIndex[5] = {
    { 0, 4 },
    { -1, -1 },
    { 2, -1 },
    { -1, -1 },
    { 1, -1 },
};

static const struct JSC::HashTableValue staticDontDeleteDontEnumTableValues[3] = {
    { "dontEnum"_s, static_cast<unsigned>(PropertyAttribute::Function | PropertyAttribute::DontEnum), NoIntrinsic, { JSC::HashTableValue::NativeFunctionType, staticDontDeleteDontEnumMethod, 0 } },
    { "dontDelete"_s, static_cast<unsigned>(PropertyAttribute::Function | PropertyAttribute::DontDelete), NoIntrinsic, { JSC::HashTableValue::NativeFunctionType, staticDontDeleteDontEnumMethod, 0 } },
    { "dontDeleteDontEnum"_s, static_cast<unsigned>(PropertyAttribute::Function | PropertyAttribute::DontDelete | PropertyAttribute::DontEnum), NoIntrinsic, { JSC::HashTableValue::NativeFunctionType, staticDontDeleteDontEnumMethod, 0 } },
};

static const struct JSC::HashTable staticDontDeleteDontEnumTable =
    { 3, 3, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete, nullptr, staticDontDeleteDontEnumTableValues, staticDontDeleteDontEnumTableIndex };

class ObjectDoingSideEffectPutWithoutCorrectSlotStatus : public JSNonFinalObject {
    using Base = JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags | OverridesPut | HasStaticPropertyTable;
public:
    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    ObjectDoingSideEffectPutWithoutCorrectSlotStatus(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    static ObjectDoingSideEffectPutWithoutCorrectSlotStatus* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        ObjectDoingSideEffectPutWithoutCorrectSlotStatus* accessor = new (NotNull, allocateCell<ObjectDoingSideEffectPutWithoutCorrectSlotStatus>(vm)) ObjectDoingSideEffectPutWithoutCorrectSlotStatus(vm, structure);
        accessor->finishCreation(vm);
        return accessor;
    }

    static bool put(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value, PutPropertySlot& slot)
    {
        DollarVMAssertScope assertScope;
        auto* thisObject = uncheckedDowncast<ObjectDoingSideEffectPutWithoutCorrectSlotStatus>(cell);
        auto throwScope = DECLARE_THROW_SCOPE(globalObject->vm());
        auto* string = value.toString(globalObject);
        RETURN_IF_EXCEPTION(throwScope, false);
        RELEASE_AND_RETURN(throwScope, Base::put(thisObject, globalObject, propertyName, string, slot));
    }
};

class DOMJITNode : public JSNonFinalObject {
public:
    DOMJITNode(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef JSNonFinalObject Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(JSC::JSType(LastJSCObjectType + 1), StructureFlags), info());
    }

#if ENABLE(JIT)
    static Ref<Snippet> checkSubClassSnippet()
    {
        DollarVMAssertScope assertScope;
        Ref<Snippet> snippet = Snippet::create();
        snippet->setGenerator([=] (CCallHelpers& jit, SnippetParams& params) {
            DollarVMAssertScope assertScope;
            CCallHelpers::JumpList failureCases;
            failureCases.append(jit.branchIfNotType(params[0].gpr(), JSC::JSType(LastJSCObjectType + 1)));
            return failureCases;
        });
        return snippet;
    }
#endif

    static DOMJITNode* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        DOMJITNode* getter = new (NotNull, allocateCell<DOMJITNode>(vm)) DOMJITNode(vm, structure);
        getter->finishCreation(vm);
        return getter;
    }

    NODELETE int32_t value() const
    {
        return m_value;
    }

    NODELETE static constexpr ptrdiff_t offsetOfValue() { return OBJECT_OFFSETOF(DOMJITNode, m_value); }

private:
    int32_t m_value { 42 };
};


static JSC_DECLARE_CUSTOM_GETTER(domJITGetterCustomGetter);
JSC_DECLARE_JIT_OPERATION(domJITGetterSlowCall, EncodedJSValue, (JSGlobalObject*, void*));

class DOMJITGetter : public DOMJITNode {
public:
    DOMJITGetter(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef DOMJITNode Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(JSC::JSType(LastJSCObjectType + 1), StructureFlags), info());
    }

    static DOMJITGetter* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        DOMJITGetter* getter = new (NotNull, allocateCell<DOMJITGetter>(vm)) DOMJITGetter(vm, structure);
        getter->finishCreation(vm);
        return getter;
    }

    class DOMJITAttribute : public DOMJIT::GetterSetter {
    public:
        ALWAYS_INLINE constexpr DOMJITAttribute()
            : DOMJIT::GetterSetter(
                domJITGetterCustomGetter,
#if ENABLE(JIT)
                &callDOMGetter,
#else
                nullptr,
#endif
                SpecInt32Only)
        {
        }

#if ENABLE(JIT)
        static Ref<DOMJIT::CallDOMGetterSnippet> callDOMGetter()
        {
            DollarVMAssertScope assertScope;
            Ref<DOMJIT::CallDOMGetterSnippet> snippet = DOMJIT::CallDOMGetterSnippet::create();
            snippet->requireGlobalObject = true;
            snippet->setGenerator([=] (CCallHelpers& jit, SnippetParams& params) {
                DollarVMAssertScope assertScope;
                GPRReg results = params[0].gpr();
                GPRReg domGPR = params[1].gpr();
                GPRReg globalObjectGPR = params[2].gpr();
                params.addSlowPathCall(jit.jump(), jit, domJITGetterSlowCall, results, globalObjectGPR, domGPR);
                return CCallHelpers::JumpList();

            });
            return snippet;
        }
#endif
    };

private:
    void finishCreation(VM&);
};

static const DOMJITGetter::DOMJITAttribute DOMJITGetterDOMJIT;

void DOMJITGetter::finishCreation(VM& vm)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);
    {
        const DOMJIT::GetterSetter* domJIT = &DOMJITGetterDOMJIT;
        auto* customGetterSetter = DOMAttributeGetterSetter::create(vm, domJIT->getter(), nullptr, DOMAttributeAnnotation { DOMJITNode::info(), domJIT });
        putDirectCustomAccessor(vm, Identifier::fromString(vm, "customGetter"_s), customGetterSetter, PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor);
    }
    {
        auto* customGetterSetter = DOMAttributeGetterSetter::create(vm, domJITGetterCustomGetter, nullptr, DOMAttributeAnnotation { DOMJITNode::info(), nullptr });
        putDirectCustomAccessor(vm, Identifier::fromString(vm, "customGetter2"_s), customGetterSetter, PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor);
    }
}

JSC_DEFINE_CUSTOM_GETTER(domJITGetterCustomGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    DOMJITNode* thisObject = dynamicDowncast<DOMJITNode>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(jsNumber(thisObject->value()));
}

JSC_DEFINE_JIT_OPERATION(domJITGetterSlowCall, EncodedJSValue, (JSGlobalObject* globalObject, void* pointer))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    CallFrame* callFrame = DECLARE_CALL_FRAME(vm);
    JITOperationPrologueCallFrameTracer tracer(vm, callFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    OPERATION_RETURN(scope, JSValue::encode(jsNumber(static_cast<DOMJITGetter*>(pointer)->value())));
}


static JSC_DECLARE_CUSTOM_GETTER(domJITGetterNoEffectCustomGetter);
JSC_DECLARE_JIT_OPERATION(domJITGetterNoEffectSlowCall, EncodedJSValue, (JSGlobalObject*, void*));

class DOMJITGetterNoEffects : public DOMJITNode {
public:
    DOMJITGetterNoEffects(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef DOMJITNode Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(JSC::JSType(LastJSCObjectType + 1), StructureFlags), info());
    }

    static DOMJITGetterNoEffects* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        DOMJITGetterNoEffects* getter = new (NotNull, allocateCell<DOMJITGetterNoEffects>(vm)) DOMJITGetterNoEffects(vm, structure);
        getter->finishCreation(vm);
        return getter;
    }

    class DOMJITAttribute : public DOMJIT::GetterSetter {
    public:
        ALWAYS_INLINE constexpr DOMJITAttribute()
            : DOMJIT::GetterSetter(
                domJITGetterNoEffectCustomGetter,
#if ENABLE(JIT)
                &callDOMGetter,
#else
                nullptr,
#endif
                SpecInt32Only)
        {
        }

#if ENABLE(JIT)
        static Ref<DOMJIT::CallDOMGetterSnippet> callDOMGetter()
        {
            DollarVMAssertScope assertScope;
            Ref<DOMJIT::CallDOMGetterSnippet> snippet = DOMJIT::CallDOMGetterSnippet::create();
            snippet->effect = DOMJIT::Effect::forRead(DOMJIT::HeapRange(10, 11));
            snippet->requireGlobalObject = true;
            snippet->setGenerator([=] (CCallHelpers& jit, SnippetParams& params) {
                DollarVMAssertScope assertScope;
                GPRReg results = params[0].gpr();
                GPRReg domGPR = params[1].gpr();
                GPRReg globalObjectGPR = params[2].gpr();
                params.addSlowPathCall(jit.jump(), jit, domJITGetterNoEffectSlowCall, results, globalObjectGPR, domGPR);
                return CCallHelpers::JumpList();

            });
            return snippet;
        }
#endif
    };

private:
    void finishCreation(VM&);
};

static const DOMJITGetterNoEffects::DOMJITAttribute DOMJITGetterNoEffectsDOMJIT;

void DOMJITGetterNoEffects::finishCreation(VM& vm)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);
    const DOMJIT::GetterSetter* domJIT = &DOMJITGetterNoEffectsDOMJIT;
    auto* customGetterSetter = DOMAttributeGetterSetter::create(vm, domJIT->getter(), nullptr, DOMAttributeAnnotation { DOMJITNode::info(), domJIT });
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customGetter"_s), customGetterSetter, PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor);
}

JSC_DEFINE_CUSTOM_GETTER(domJITGetterNoEffectCustomGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    DOMJITNode* thisObject = dynamicDowncast<DOMJITNode>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(jsNumber(thisObject->value()));
}

JSC_DEFINE_JIT_OPERATION(domJITGetterNoEffectSlowCall, EncodedJSValue, (JSGlobalObject* globalObject, void* pointer))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    CallFrame* callFrame = DECLARE_CALL_FRAME(vm);
    JITOperationPrologueCallFrameTracer tracer(vm, callFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    OPERATION_RETURN(scope, JSValue::encode(jsNumber(static_cast<DOMJITGetterNoEffects*>(pointer)->value())));
}

static JSC_DECLARE_CUSTOM_GETTER(domJITGetterComplexCustomGetter);
JSC_DECLARE_JIT_OPERATION(domJITGetterComplexSlowCall, EncodedJSValue, (JSGlobalObject*, void*));

class DOMJITGetterComplex : public DOMJITNode {
public:
    DOMJITGetterComplex(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef DOMJITNode Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(JSC::JSType(LastJSCObjectType + 1), StructureFlags), info());
    }

    static DOMJITGetterComplex* create(VM& vm, JSGlobalObject* globalObject, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        DOMJITGetterComplex* getter = new (NotNull, allocateCell<DOMJITGetterComplex>(vm)) DOMJITGetterComplex(vm, structure);
        getter->finishCreation(vm, globalObject);
        return getter;
    }

    class DOMJITAttribute : public DOMJIT::GetterSetter {
    public:
        ALWAYS_INLINE constexpr DOMJITAttribute()
            : DOMJIT::GetterSetter(
                domJITGetterComplexCustomGetter,
#if ENABLE(JIT)
                &callDOMGetter,
#else
                nullptr,
#endif
                SpecInt32Only)
        {
        }

#if ENABLE(JIT)
        static Ref<DOMJIT::CallDOMGetterSnippet> callDOMGetter()
        {
            DollarVMAssertScope assertScope;
            Ref<DOMJIT::CallDOMGetterSnippet> snippet = DOMJIT::CallDOMGetterSnippet::create();
            static_assert(GPRInfo::numberOfRegisters >= 5, "Number of registers should be larger or equal to 4.");
            unsigned numGPScratchRegisters = GPRInfo::numberOfRegisters - 5;
            snippet->numGPScratchRegisters = numGPScratchRegisters;
            snippet->numFPScratchRegisters = 3;
            snippet->requireGlobalObject = true;
            snippet->setGenerator([=] (CCallHelpers& jit, SnippetParams& params) {
                DollarVMAssertScope assertScope;
                GPRReg results = params[0].gpr();
                GPRReg domGPR = params[1].gpr();
                GPRReg globalObjectGPR = params[2].gpr();
                for (unsigned i = 0; i < numGPScratchRegisters; ++i)
                    jit.move(CCallHelpers::TrustedImm32(42), params.gpScratch(i));

                params.addSlowPathCall(jit.jump(), jit, domJITGetterComplexSlowCall, results, globalObjectGPR, domGPR);
                return CCallHelpers::JumpList();
            });
            return snippet;
        }
#endif
    };

    void finishCreation(VM&, JSGlobalObject*);

    bool m_enableException { false };
};

JSC_DEFINE_HOST_FUNCTION(functionDOMJITGetterComplexEnableException, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    auto* object = dynamicDowncast<DOMJITGetterComplex>(callFrame->thisValue());
    if (object)
        object->m_enableException = true;
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(domJITGetterComplexCustomGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<DOMJITGetterComplex>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    if (thisObject->m_enableException)
        return JSValue::encode(throwException(globalObject, scope, createError(globalObject, "DOMJITGetterComplex slow call exception"_s)));
    return JSValue::encode(jsNumber(thisObject->value()));
}

JSC_DEFINE_JIT_OPERATION(domJITGetterComplexSlowCall, EncodedJSValue, (JSGlobalObject* globalObject, void* pointer))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    CallFrame* callFrame = DECLARE_CALL_FRAME(vm);
    JITOperationPrologueCallFrameTracer tracer(vm, callFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* object = static_cast<DOMJITNode*>(pointer);
    auto* domjitGetterComplex = dynamicDowncast<DOMJITGetterComplex>(object);
    if (domjitGetterComplex) {
        if (domjitGetterComplex->m_enableException)
            OPERATION_RETURN(scope, JSValue::encode(throwException(globalObject, scope, createError(globalObject, "DOMJITGetterComplex slow call exception"_s))));
    }
    OPERATION_RETURN(scope, JSValue::encode(jsNumber(object->value())));
}

static const DOMJITGetterComplex::DOMJITAttribute DOMJITGetterComplexDOMJIT;

void DOMJITGetterComplex::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);
    const DOMJIT::GetterSetter* domJIT = &DOMJITGetterComplexDOMJIT;
    auto* customGetterSetter = DOMAttributeGetterSetter::create(vm, domJIT->getter(), nullptr, DOMAttributeAnnotation { DOMJITGetterComplex::info(), domJIT });
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customGetter"_s), customGetterSetter, PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "enableException"_s), 0, functionDOMJITGetterComplexEnableException, ImplementationVisibility::Public, NoIntrinsic, 0);
}

JSC_DECLARE_JIT_OPERATION(functionDOMJITFunctionObjectWithoutTypeCheck, EncodedJSValue, (JSGlobalObject* globalObject, DOMJITNode*));

class DOMJITFunctionObject : public DOMJITNode {
public:
    DOMJITFunctionObject(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef DOMJITNode Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(JSC::JSType(LastJSCObjectType + 1), StructureFlags), info());
    }

    static DOMJITFunctionObject* create(VM& vm, JSGlobalObject* globalObject, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        DOMJITFunctionObject* object = new (NotNull, allocateCell<DOMJITFunctionObject>(vm)) DOMJITFunctionObject(vm, structure);
        object->finishCreation(vm, globalObject);
        return object;
    }

#if ENABLE(JIT)
    static Ref<Snippet> checkSubClassSnippet()
    {
        DollarVMAssertScope assertScope;
        Ref<Snippet> snippet = Snippet::create();
        snippet->numFPScratchRegisters = 1;
        snippet->setGenerator([=] (CCallHelpers& jit, SnippetParams& params) {
            DollarVMAssertScope assertScope;
            static const double value = 42.0;
            CCallHelpers::JumpList failureCases;
            // May use scratch registers.
            jit.loadDouble(CCallHelpers::TrustedImmPtr(&value), params.fpScratch(0));
            failureCases.append(jit.branchIfNotType(params[0].gpr(), JSC::JSType(LastJSCObjectType + 1)));
            return failureCases;
        });
        return snippet;
    }
#endif

private:
    void finishCreation(VM&, JSGlobalObject*);
};

JSC_DEFINE_HOST_FUNCTION(functionDOMJITFunctionObjectWithTypeCheck, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    DOMJITNode* thisObject = dynamicDowncast<DOMJITNode>(callFrame->thisValue());
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(jsNumber(thisObject->value()));
}

JSC_DEFINE_JIT_OPERATION(functionDOMJITFunctionObjectWithoutTypeCheck, EncodedJSValue, (JSGlobalObject* globalObject, DOMJITNode* node))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    CallFrame* callFrame = DECLARE_CALL_FRAME(vm);
    JITOperationPrologueCallFrameTracer tracer(vm, callFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    OPERATION_RETURN(scope, JSValue::encode(jsNumber(node->value())));
}

static const DOMJIT::Signature DOMJITFunctionObjectSignature(functionDOMJITFunctionObjectWithoutTypeCheck, DOMJITFunctionObject::info(), DOMJIT::Effect::forRead(DOMJIT::HeapRange(DOMJIT::HeapRange::ConstExpr, 0, 1)), SpecInt32Only);

void DOMJITFunctionObject::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "func"_s), 0, functionDOMJITFunctionObjectWithTypeCheck, ImplementationVisibility::Public, NoIntrinsic, &DOMJITFunctionObjectSignature, static_cast<unsigned>(PropertyAttribute::ReadOnly));
}

JSC_DECLARE_JIT_OPERATION(functionDOMJITCheckJSCastObjectWithoutTypeCheck, EncodedJSValue, (JSGlobalObject* globalObject, DOMJITNode* node));

class DOMJITCheckJSCastObject : public DOMJITNode {
public:
    DOMJITCheckJSCastObject(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    typedef DOMJITNode Base;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(JSC::JSType(LastJSCObjectType + 1), StructureFlags), info());
    }

    static DOMJITCheckJSCastObject* create(VM& vm, JSGlobalObject* globalObject, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        DOMJITCheckJSCastObject* object = new (NotNull, allocateCell<DOMJITCheckJSCastObject>(vm)) DOMJITCheckJSCastObject(vm, structure);
        object->finishCreation(vm, globalObject);
        return object;
    }

private:
    void finishCreation(VM&, JSGlobalObject*);
};

JSC_DEFINE_HOST_FUNCTION(functionDOMJITCheckJSCastObjectWithTypeCheck, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<DOMJITCheckJSCastObject>(callFrame->thisValue());
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(jsNumber(thisObject->value()));
}

JSC_DEFINE_JIT_OPERATION(functionDOMJITCheckJSCastObjectWithoutTypeCheck, EncodedJSValue, (JSGlobalObject* globalObject, DOMJITNode* node))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    CallFrame* callFrame = DECLARE_CALL_FRAME(vm);
    JITOperationPrologueCallFrameTracer tracer(vm, callFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    OPERATION_RETURN(scope, JSValue::encode(jsNumber(node->value())));
}

static const DOMJIT::Signature DOMJITCheckJSCastObjectSignature(functionDOMJITCheckJSCastObjectWithoutTypeCheck, DOMJITCheckJSCastObject::info(), DOMJIT::Effect::forRead(DOMJIT::HeapRange::top()), SpecInt32Only);

void DOMJITCheckJSCastObject::finishCreation(VM& vm, JSGlobalObject* globalObject)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "func"_s), 0, functionDOMJITCheckJSCastObjectWithTypeCheck, ImplementationVisibility::Public, NoIntrinsic, &DOMJITCheckJSCastObjectSignature, static_cast<unsigned>(PropertyAttribute::ReadOnly));
}

static JSC_DECLARE_CUSTOM_GETTER(domJITGetterBaseJSObjectCustomGetter);
JSC_DECLARE_JIT_OPERATION(domJITGetterBaseJSObjectSlowCall, EncodedJSValue, (JSGlobalObject*, void*));

class DOMJITGetterBaseJSObject : public DOMJITNode {
public:
    DOMJITGetterBaseJSObject(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    DECLARE_INFO;
    using Base = DOMJITNode;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(JSC::JSType(LastJSCObjectType + 1), StructureFlags), info());
    }

    static DOMJITGetterBaseJSObject* create(VM& vm, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        DOMJITGetterBaseJSObject* getter = new (NotNull, allocateCell<DOMJITGetterBaseJSObject>(vm)) DOMJITGetterBaseJSObject(vm, structure);
        getter->finishCreation(vm);
        return getter;
    }

    class DOMJITAttribute : public DOMJIT::GetterSetter {
    public:
        ALWAYS_INLINE constexpr DOMJITAttribute()
            : DOMJIT::GetterSetter(
                domJITGetterBaseJSObjectCustomGetter,
#if ENABLE(JIT)
                &callDOMGetter,
#else
                nullptr,
#endif
                SpecBytecodeTop)
        {
        }

#if ENABLE(JIT)
        static Ref<DOMJIT::CallDOMGetterSnippet> callDOMGetter()
        {
            DollarVMAssertScope assertScope;
            Ref<DOMJIT::CallDOMGetterSnippet> snippet = DOMJIT::CallDOMGetterSnippet::create();
            snippet->requireGlobalObject = true;
            snippet->setGenerator([=] (CCallHelpers& jit, SnippetParams& params) {
                DollarVMAssertScope assertScope;
                GPRReg results = params[0].gpr();
                GPRReg domGPR = params[1].gpr();
                GPRReg globalObjectGPR = params[2].gpr();
                params.addSlowPathCall(jit.jump(), jit, domJITGetterBaseJSObjectSlowCall, results, globalObjectGPR, domGPR);
                return CCallHelpers::JumpList();

            });
            return snippet;
        }
#endif
    };

private:
    void finishCreation(VM&);
};

static const DOMJITGetterBaseJSObject::DOMJITAttribute DOMJITGetterBaseJSObjectDOMJIT;

void DOMJITGetterBaseJSObject::finishCreation(VM& vm)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);
    const DOMJIT::GetterSetter* domJIT = &DOMJITGetterBaseJSObjectDOMJIT;
    auto* customGetterSetter = DOMAttributeGetterSetter::create(vm, domJIT->getter(), nullptr, DOMAttributeAnnotation { JSObject::info(), domJIT });
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customGetter"_s), customGetterSetter, PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor);
}

JSC_DEFINE_CUSTOM_GETTER(domJITGetterBaseJSObjectCustomGetter, (JSGlobalObject* globalObject, EncodedJSValue thisValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* thisObject = dynamicDowncast<JSObject>(JSValue::decode(thisValue));
    if (!thisObject)
        return throwVMTypeError(globalObject, scope);
    return JSValue::encode(thisObject->getPrototypeDirect());
}

JSC_DEFINE_JIT_OPERATION(domJITGetterBaseJSObjectSlowCall, EncodedJSValue, (JSGlobalObject* globalObject, void* pointer))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    CallFrame* callFrame = DECLARE_CALL_FRAME(vm);
    JITOperationPrologueCallFrameTracer tracer(vm, callFrame);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* object = static_cast<JSObject*>(pointer);
    OPERATION_RETURN(scope, JSValue::encode(object->getPrototypeDirect()));
}

class Message : public ThreadSafeRefCounted<Message> {
public:
    Message(ArrayBufferContents&&, int32_t);
    ~Message();

    NODELETE ArrayBufferContents&& releaseContents() { return WTF::move(m_contents); }
    NODELETE int32_t index() const { return m_index; }

private:
    ArrayBufferContents m_contents;
    int32_t m_index { 0 };
};

class JSTestCustomGetterSetter : public JSNonFinalObject {
public:
    using Base = JSNonFinalObject;
    static constexpr unsigned StructureFlags = Base::StructureFlags;

    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.cellSpace();
    }

    JSTestCustomGetterSetter(VM& vm, Structure* structure)
        : Base(vm, structure)
    {
        DollarVMAssertScope assertScope;
    }

    static JSTestCustomGetterSetter* create(VM& vm, JSGlobalObject*, Structure* structure)
    {
        DollarVMAssertScope assertScope;
        JSTestCustomGetterSetter* result = new (NotNull, allocateCell<JSTestCustomGetterSetter>(vm)) JSTestCustomGetterSetter(vm, structure);
        result->finishCreation(vm);
        return result;
    }

    void finishCreation(VM&);

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, globalObject->objectPrototype(), TypeInfo(ObjectType, StructureFlags), info());
    }

    DECLARE_INFO;
};


static JSC_DECLARE_CUSTOM_GETTER(customGetAccessor);
static JSC_DECLARE_CUSTOM_GETTER(customGetValue);
static JSC_DECLARE_CUSTOM_GETTER(customGetValue2);
static JSC_DECLARE_CUSTOM_GETTER(customGetAccessorGlobalObject);
static JSC_DECLARE_CUSTOM_GETTER(customGetValueGlobalObject);
static JSC_DECLARE_CUSTOM_SETTER(customSetAccessor);
static JSC_DECLARE_CUSTOM_SETTER(customSetAccessorGlobalObject);
static JSC_DECLARE_CUSTOM_SETTER(customSetValue);
static JSC_DECLARE_CUSTOM_SETTER(customSetValue2);
static JSC_DECLARE_CUSTOM_SETTER(customSetValueGlobalObject);
static JSC_DECLARE_CUSTOM_SETTER(customFunctionSetter);

JSC_DEFINE_CUSTOM_GETTER(customGetAccessor, (JSGlobalObject*, EncodedJSValue thisValue, PropertyName))
{
    // Passed |this|
    return thisValue;
}

JSC_DEFINE_CUSTOM_GETTER(customGetValue, (JSGlobalObject*, EncodedJSValue slotValue, PropertyName))
{
    RELEASE_ASSERT(JSValue::decode(slotValue).inherits<JSTestCustomGetterSetter>());
    // Passed property holder.
    return slotValue;
}

JSC_DEFINE_CUSTOM_GETTER(customGetValue2, (JSGlobalObject* globalObject, EncodedJSValue slotValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    RELEASE_ASSERT(JSValue::decode(slotValue).inherits<JSTestCustomGetterSetter>());

    auto* target = uncheckedDowncast<JSTestCustomGetterSetter>(JSValue::decode(slotValue));
    JSValue value = target->getDirect(vm, Identifier::fromString(vm, "value2"_s));
    return JSValue::encode(value ? value : jsUndefined());
}

JSC_DEFINE_CUSTOM_GETTER(customGetAccessorGlobalObject, (JSGlobalObject* globalObject, EncodedJSValue, PropertyName))
{
    return JSValue::encode(globalObject->globalThis());
}

JSC_DEFINE_CUSTOM_GETTER(customGetValueGlobalObject, (JSGlobalObject* globalObject, EncodedJSValue, PropertyName))
{
    return JSValue::encode(globalObject->globalThis());
}

// Signs the return address that it saves, whatever this file is compiled with: a test needs an inline cache stub whose native callee does.
#if CPU(ARM64) && OS(LINUX)
__attribute__((target("branch-protection=pac-ret")))
#endif
JSC_DEFINE_CUSTOM_SETTER(customSetAccessor, (JSGlobalObject* globalObject, EncodedJSValue thisObject, EncodedJSValue encodedValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    JSValue value = JSValue::decode(encodedValue);
    if (!value.isObject())
        return false;

    JSObject* object = asObject(value);
    PutPropertySlot slot(object);
    object->put(object, globalObject, Identifier::fromString(vm, "result"_s), JSValue::decode(thisObject), slot);

    return true;
}

JSC_DEFINE_CUSTOM_SETTER(customSetAccessorGlobalObject, (JSGlobalObject* globalObject, EncodedJSValue, EncodedJSValue encodedValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    JSValue value = JSValue::decode(encodedValue);
    if (!value.isObject())
        return false;

    JSObject* object = asObject(value);
    PutPropertySlot slot(object);
    object->put(object, globalObject, Identifier::fromString(vm, "result"_s), globalObject->globalThis(), slot);

    return true;
}

JSC_DEFINE_CUSTOM_SETTER(customSetValue, (JSGlobalObject* globalObject, EncodedJSValue slotValue, EncodedJSValue encodedValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    RELEASE_ASSERT(JSValue::decode(slotValue).inherits<JSTestCustomGetterSetter>());

    JSValue value = JSValue::decode(encodedValue);
    if (!value.isObject())
        return false;

    JSObject* object = asObject(value);
    PutPropertySlot slot(object);
    object->put(object, globalObject, Identifier::fromString(vm, "result"_s), JSValue::decode(slotValue), slot);

    return true;
}

JSC_DEFINE_CUSTOM_SETTER(customSetValueGlobalObject, (JSGlobalObject* globalObject, EncodedJSValue slotValue, EncodedJSValue encodedValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    RELEASE_ASSERT(JSValue::decode(slotValue).inherits<JSTestCustomGetterSetter>());

    JSValue value = JSValue::decode(encodedValue);
    if (!value.isObject())
        return false;

    JSObject* object = asObject(value);
    PutPropertySlot slot(object);
    object->put(object, globalObject, Identifier::fromString(vm, "result"_s), globalObject->globalThis(), slot);

    return true;
}

JSC_DEFINE_CUSTOM_SETTER(customSetValue2, (JSGlobalObject* globalObject, EncodedJSValue slotValue, EncodedJSValue encodedValue, PropertyName))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    RELEASE_ASSERT(JSValue::decode(slotValue).inherits<JSTestCustomGetterSetter>());
    auto* target = uncheckedDowncast<JSTestCustomGetterSetter>(JSValue::decode(slotValue));
    PutPropertySlot slot(target);
    target->putDirect(vm, Identifier::fromString(vm, "value2"_s), JSValue::decode(encodedValue));
    return true;
}

JSC_DEFINE_CUSTOM_SETTER(customFunctionSetter, (JSGlobalObject* globalObject, EncodedJSValue, EncodedJSValue encodedValue, PropertyName))
{
    DollarVMAssertScope assertScope;

    JSValue value = JSValue::decode(encodedValue);
    JSFunction* function = dynamicDowncast<JSFunction>(value);
    if (!function)
        return false;

    auto callData = JSC::getCallData(function);
    call(globalObject, function, callData, jsUndefined(), ArgList { });

    return true;
}

void JSTestCustomGetterSetter::finishCreation(VM& vm)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);

    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customValue"_s),
        CustomGetterSetter::create(vm, customGetValue, customSetValue), 0);
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customValue2"_s),
        CustomGetterSetter::create(vm, customGetValue2, customSetValue2), static_cast<unsigned>(PropertyAttribute::CustomValue));
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customAccessor"_s),
        CustomGetterSetter::create(vm, customGetAccessor, customSetAccessor), static_cast<unsigned>(PropertyAttribute::CustomAccessor));
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customValueGlobalObject"_s),
        CustomGetterSetter::create(vm, customGetValueGlobalObject, customSetValueGlobalObject), static_cast<unsigned>(PropertyAttribute::CustomValue));
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customAccessorGlobalObject"_s),
        CustomGetterSetter::create(vm, customGetAccessorGlobalObject, customSetAccessorGlobalObject), static_cast<unsigned>(PropertyAttribute::CustomAccessor));
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customValueNoSetter"_s),
        CustomGetterSetter::create(vm, customGetValue, nullptr), static_cast<unsigned>(PropertyAttribute::CustomValue));
    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customAccessorReadOnly"_s),
        CustomGetterSetter::create(vm, customGetAccessor, nullptr), PropertyAttribute::CustomAccessor | PropertyAttribute::ReadOnly);

    putDirectCustomAccessor(vm, Identifier::fromString(vm, "customFunction"_s),
        CustomGetterSetter::create(vm, customGetAccessor, customFunctionSetter), static_cast<unsigned>(PropertyAttribute::CustomAccessor));

}

const ClassInfo Element::s_info = { "Element"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(Element) };
const ClassInfo Root::s_info = { "Root"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(Root) };
const ClassInfo SimpleObject::s_info = { "SimpleObject"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(SimpleObject) };
const ClassInfo ImpureGetter::s_info = { "ImpureGetter"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(ImpureGetter) };
const ClassInfo CustomGetter::s_info = { "CustomGetter"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(CustomGetter) };
const ClassInfo RuntimeArray::s_info = { "RuntimeArray"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(RuntimeArray) };
#if ENABLE(JIT)
const ClassInfo DOMJITNode::s_info = { "DOMJITNode"_s, &Base::s_info, nullptr, &DOMJITNode::checkSubClassSnippet, CREATE_METHOD_TABLE(DOMJITNode) };
#else
const ClassInfo DOMJITNode::s_info = { "DOMJITNode"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(DOMJITNode) };
#endif
const ClassInfo DOMJITGetter::s_info = { "DOMJITGetter"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(DOMJITGetter) };
const ClassInfo DOMJITGetterNoEffects::s_info = { "DOMJITGetterNoEffects"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(DOMJITGetterNoEffects) };
const ClassInfo DOMJITGetterComplex::s_info = { "DOMJITGetterComplex"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(DOMJITGetterComplex) };
const ClassInfo DOMJITGetterBaseJSObject::s_info = { "DOMJITGetterBaseJSObject"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(DOMJITGetterBaseJSObject) };
#if ENABLE(JIT)
const ClassInfo DOMJITFunctionObject::s_info = { "DOMJITFunctionObject"_s, &Base::s_info, nullptr, &DOMJITFunctionObject::checkSubClassSnippet, CREATE_METHOD_TABLE(DOMJITFunctionObject) };
#else
const ClassInfo DOMJITFunctionObject::s_info = { "DOMJITFunctionObject"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(DOMJITFunctionObject) };
#endif
const ClassInfo DOMJITCheckJSCastObject::s_info = { "DOMJITCheckJSCastObject"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(DOMJITCheckJSCastObject) };
const ClassInfo JSTestCustomGetterSetter::s_info = { "JSTestCustomGetterSetter"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSTestCustomGetterSetter) };

const ClassInfo StaticCustomAccessor::s_info = { "StaticCustomAccessor"_s, &Base::s_info, &staticCustomAccessorTable, nullptr, CREATE_METHOD_TABLE(StaticCustomAccessor) };
const ClassInfo StaticCustomValue::s_info = { "StaticCustomValue"_s, &Base::s_info, &staticCustomValueTable, nullptr, CREATE_METHOD_TABLE(StaticCustomValue) };
const ClassInfo StaticDontDeleteDontEnum::s_info = { "StaticDontDeleteDontEnum"_s, &Base::s_info, &staticDontDeleteDontEnumTable, nullptr, CREATE_METHOD_TABLE(StaticDontDeleteDontEnum) };
const ClassInfo ObjectDoingSideEffectPutWithoutCorrectSlotStatus::s_info = { "ObjectDoingSideEffectPutWithoutCorrectSlotStatus"_s, &Base::s_info, &staticCustomAccessorTable, nullptr, CREATE_METHOD_TABLE(ObjectDoingSideEffectPutWithoutCorrectSlotStatus) };

NODELETE ElementHandleOwner* Element::handleOwner()
{
    DollarVMAssertScope assertScope;
    static ElementHandleOwner* owner = nullptr;
    if (!owner)
        owner = new ElementHandleOwner();
    return owner;
}

void Element::finishCreation(VM& vm, Root* root)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);
    setRoot(vm, root);
    m_root->setElement(this);
}

#if ENABLE(WEBASSEMBLY)

static JSC_DECLARE_HOST_FUNCTION(functionWasmStreamingParserAddBytes);
static JSC_DECLARE_HOST_FUNCTION(functionWasmStreamingParserFinalize);

class WasmStreamingParser : public JSDestructibleObject {
public:
    using Base = JSDestructibleObject;
    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.destructibleObjectSpace();
    }

    class Client final : public Wasm::StreamingParserClient {
    public:
        explicit Client(WasmStreamingParser* parser)
            : m_parser(parser)
        {
        }

        bool didReceiveSectionData(Wasm::Section) final { return true; }
        bool didReceiveFunctionData(Wasm::FunctionCodeIndex, const Wasm::FunctionData&) final { return true; }
        void didFinishParsing() final { }

        WasmStreamingParser* m_parser;
    };

    WasmStreamingParser(VM& vm, Structure* structure)
        : Base(vm, structure)
        , m_info(Wasm::ModuleInformation::create())
        , m_client(this)
        , m_streamingParser(m_info.get(), m_client)
    {
        DollarVMAssertScope assertScope;
    }

    static WasmStreamingParser* create(VM& vm, JSGlobalObject* globalObject)
    {
        DollarVMAssertScope assertScope;
        Structure* structure = createStructure(vm, globalObject, jsNull());
        WasmStreamingParser* result = new (NotNull, allocateCell<WasmStreamingParser>(vm)) WasmStreamingParser(vm, structure);
        result->finishCreation(vm);
        return result;
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    NODELETE Wasm::StreamingParser& streamingParser() LIFETIME_BOUND { return m_streamingParser; }

    void finishCreation(VM& vm)
    {
        DollarVMAssertScope assertScope;
        Base::finishCreation(vm);

        JSGlobalObject* globalObject = this->realm();
        putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "addBytes"_s), 0, functionWasmStreamingParserAddBytes, ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
        putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "finalize"_s), 0, functionWasmStreamingParserFinalize, ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    }

    DECLARE_INFO;

    const Ref<Wasm::ModuleInformation> m_info;
    Client m_client;
    Wasm::StreamingParser m_streamingParser;
};

const ClassInfo WasmStreamingParser::s_info = { "WasmStreamingParser"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(WasmStreamingParser) };

JSC_DEFINE_HOST_FUNCTION(functionWasmStreamingParserAddBytes, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<WasmStreamingParser>(callFrame->thisValue());
    if (!thisObject)
        RELEASE_AND_RETURN(scope, JSValue::encode(jsBoolean(false)));

    JSValue value = callFrame->argument(0);
    BaseWebAssemblySourceProvider* provider = nullptr;
    if (auto* source = dynamicDowncast<JSSourceCode>(value))
        provider = static_cast<BaseWebAssemblySourceProvider*>(source->sourceCode().provider());
    SourceProviderBufferGuard guard(provider);

    auto data = getWasmBufferFromValue(globalObject, value, guard);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    RELEASE_AND_RETURN(scope, JSValue::encode(jsNumber(static_cast<int32_t>(thisObject->streamingParser().addBytes(data)))));
}

JSC_DEFINE_HOST_FUNCTION(functionWasmStreamingParserFinalize, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    auto* thisObject = dynamicDowncast<WasmStreamingParser>(callFrame->thisValue());
    if (!thisObject)
        return JSValue::encode(jsBoolean(false));
    return JSValue::encode(jsNumber(static_cast<int32_t>(thisObject->streamingParser().finalize())));
}

static JSC_DECLARE_HOST_FUNCTION(functionWasmStreamingCompilerAddBytes);

class WasmStreamingCompiler : public JSDestructibleObject {
public:
    using Base = JSDestructibleObject;
    template<typename CellType, SubspaceAccess>
    NODELETE static CompleteSubspace* subspaceFor(VM& vm)
    {
        return &vm.destructibleObjectSpace();
    }

    WasmStreamingCompiler(VM& vm, Structure* structure, Wasm::CompilerMode compilerMode, JSGlobalObject* globalObject, JSPromise* promise, JSObject* importObject, std::optional<WebAssemblyCompileOptions>&& compileOptions, const SourceCode& source, String wasmSourceURL = { })
        : Base(vm, structure)
        , m_promise(promise, WriteBarrierEarlyInit)
        , m_streamingCompiler(Wasm::StreamingCompiler::create(vm, compilerMode, globalObject, promise, importObject, WTF::move(compileOptions), source, WTF::move(wasmSourceURL)))
    {
        DollarVMAssertScope assertScope;
    }

    static WasmStreamingCompiler* create(VM& vm, JSGlobalObject* globalObject, Wasm::CompilerMode compilerMode, JSObject* importObject, const SourceCode& source, String wasmSourceURL = { })
    {
        DollarVMAssertScope assertScope;
        JSPromise* promise = JSPromise::create(vm, globalObject->promiseStructure());
        Structure* structure = createStructure(vm, globalObject, jsNull());
        WasmStreamingCompiler* result = new (NotNull, allocateCell<WasmStreamingCompiler>(vm)) WasmStreamingCompiler(vm, structure, compilerMode, globalObject, promise, importObject, std::nullopt, source, WTF::move(wasmSourceURL));
        result->finishCreation(vm);
        return result;
    }

    static Structure* createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
    {
        DollarVMAssertScope assertScope;
        return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
    }

    NODELETE Wasm::StreamingCompiler& streamingCompiler() LIFETIME_BOUND { return m_streamingCompiler.get(); }

    NODELETE JSPromise* promise() const { return m_promise.get(); }

    void finishCreation(VM& vm)
    {
        DollarVMAssertScope assertScope;
        Base::finishCreation(vm);

        JSGlobalObject* globalObject = this->realm();
        putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "addBytes"_s), 0, functionWasmStreamingCompilerAddBytes, ImplementationVisibility::Public, NoIntrinsic, static_cast<unsigned>(PropertyAttribute::DontEnum));
    }

    DECLARE_VISIT_CHILDREN;

    DECLARE_INFO;

private:
    WriteBarrier<JSPromise> m_promise;
    const Ref<Wasm::StreamingCompiler> m_streamingCompiler;
};

template<typename Visitor>
void WasmStreamingCompiler::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    DollarVMAssertScope assertScope;
    auto* thisObject = uncheckedDowncast<WasmStreamingCompiler>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_promise);
}

DEFINE_VISIT_CHILDREN(WasmStreamingCompiler);

const ClassInfo WasmStreamingCompiler::s_info = { "WasmStreamingCompiler"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(WasmStreamingCompiler) };

JSC_DEFINE_HOST_FUNCTION(functionWasmStreamingCompilerAddBytes, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* thisObject = dynamicDowncast<WasmStreamingCompiler>(callFrame->thisValue());
    if (!thisObject)
        RELEASE_AND_RETURN(scope, JSValue::encode(jsBoolean(false)));

    JSValue value = callFrame->argument(0);
    BaseWebAssemblySourceProvider* provider = nullptr;
    if (auto* source = dynamicDowncast<JSSourceCode>(value))
        provider = static_cast<BaseWebAssemblySourceProvider*>(source->sourceCode().provider());
    SourceProviderBufferGuard guard(provider);

    auto data = getWasmBufferFromValue(globalObject, value, guard);
    RETURN_IF_EXCEPTION(scope, { });
    thisObject->streamingCompiler().addBytes(data);
    return JSValue::encode(jsUndefined());
}

#endif

} // namespace

namespace JSC {

static NO_RETURN_DUE_TO_CRASH JSC_DECLARE_HOST_FUNCTION(functionCrash);
static JSC_DECLARE_HOST_FUNCTION(functionBreakpoint);
static JSC_DECLARE_HOST_FUNCTION(functionExit);
static JSC_DECLARE_HOST_FUNCTION(functionFailAssertionOnAnotherThread);
static JSC_DECLARE_HOST_FUNCTION(functionDFGTrue);
static JSC_DECLARE_HOST_FUNCTION(functionFTLTrue);
static JSC_DECLARE_HOST_FUNCTION(functionOMGTrue);
static JSC_DECLARE_HOST_FUNCTION(functionIsIPIntFrame);
static JSC_DECLARE_HOST_FUNCTION(functionIsBBQFrame);
static JSC_DECLARE_HOST_FUNCTION(functionIsOMGFrame);
static JSC_DECLARE_HOST_FUNCTION(functionIsOMGForOSREntryFrame);
static JSC_DECLARE_HOST_FUNCTION(functionCpuMfence);
static JSC_DECLARE_HOST_FUNCTION(functionCpuRdtsc);
static JSC_DECLARE_HOST_FUNCTION(functionCpuCpuid);
static JSC_DECLARE_HOST_FUNCTION(functionCpuPause);
static JSC_DECLARE_HOST_FUNCTION(functionCpuClflush);
static JSC_DECLARE_HOST_FUNCTION(functionLLintTrue);
static JSC_DECLARE_HOST_FUNCTION(functionBaselineJITTrue);
static JSC_DECLARE_HOST_FUNCTION(functionNoInline);
static JSC_DECLARE_HOST_FUNCTION(functionSetStartupJITDeferralScale);
static JSC_DECLARE_HOST_FUNCTION(functionTriggerMemoryPressure);
static JSC_DECLARE_HOST_FUNCTION(functionGC);
static JSC_DECLARE_HOST_FUNCTION(functionCallWithTimeLimit);
static JSC_DECLARE_HOST_FUNCTION(functionCancelTermination);
static JSC_DECLARE_HOST_FUNCTION(functionHasPendingTermination);
static JSC_DECLARE_HOST_FUNCTION(functionEdenGC);
static JSC_DECLARE_HOST_FUNCTION(functionGCSweepAsynchronously);
static JSC_DECLARE_HOST_FUNCTION(functionDumpSubspaceHashes);
static JSC_DECLARE_HOST_FUNCTION(functionCallFrame);
static JSC_DECLARE_HOST_FUNCTION(functionCodeBlockForFrame);
static JSC_DECLARE_HOST_FUNCTION(functionCodeBlockFor);
static JSC_DECLARE_HOST_FUNCTION(functionHasDecodedExpressionInfo);
static JSC_DECLARE_HOST_FUNCTION(functionNumberOfOwnCallLinkInfos);
static JSC_DECLARE_HOST_FUNCTION(functionHasValueProfilePredictions);
static JSC_DECLARE_HOST_FUNCTION(functionDumpSourceFor);
static JSC_DECLARE_HOST_FUNCTION(functionDumpBytecodeFor);
static JSC_DECLARE_HOST_FUNCTION(functionDataLog);
static JSC_DECLARE_HOST_FUNCTION(functionPrint);
static JSC_DECLARE_HOST_FUNCTION(functionDumpCallFrame);
static JSC_DECLARE_HOST_FUNCTION(functionDumpStack);
static JSC_DECLARE_HOST_FUNCTION(functionDumpRegisters);
static JSC_DECLARE_HOST_FUNCTION(functionDumpCell);
static JSC_DECLARE_HOST_FUNCTION(functionDumpHeapSnapshot);
static JSC_DECLARE_HOST_FUNCTION(functionIndexingMode);
static JSC_DECLARE_HOST_FUNCTION(functionInlineCapacity);
static JSC_DECLARE_HOST_FUNCTION(functionUnusedInlineStorageIsEmpty);
static JSC_DECLARE_HOST_FUNCTION(functionTryMarkPristine);
static JSC_DECLARE_HOST_FUNCTION(functionIsPristine);
static JSC_DECLARE_HOST_FUNCTION(functionHasPristineNames);
static JSC_DECLARE_HOST_FUNCTION(functionHasPristineElements);
static JSC_DECLARE_HOST_FUNCTION(functionPutDirectPropertyRun);
static JSC_DECLARE_HOST_FUNCTION(functionClearLinkBufferStats);
static JSC_DECLARE_HOST_FUNCTION(functionLinkBufferStats);
static JSC_DECLARE_HOST_FUNCTION(functionValue);
static JSC_DECLARE_HOST_FUNCTION(functionGetPID);
static JSC_DECLARE_HOST_FUNCTION(functionVMTaintedState);
static JSC_DECLARE_HOST_FUNCTION(functionHaveABadTime);
static JSC_DECLARE_HOST_FUNCTION(functionIsHavingABadTime);
static JSC_DECLARE_HOST_FUNCTION(functionMakePropertiesImmutable);
static JSC_DECLARE_HOST_FUNCTION(functionHasImmutableProperties);
static JSC_DECLARE_HOST_FUNCTION(functionCallWithStackSize);
static JSC_DECLARE_HOST_FUNCTION(functionCreateGlobalObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateProxy);
static JSC_DECLARE_HOST_FUNCTION(functionCreateRuntimeArray);
static JSC_DECLARE_HOST_FUNCTION(functionCreateImpureGetter);
static JSC_DECLARE_HOST_FUNCTION(functionCreateCustomGetterObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateDOMJITNodeObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateDOMJITGetterObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateDOMJITGetterNoEffectsObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateDOMJITGetterComplexObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateDOMJITFunctionObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateDOMJITCheckJSCastObject);
static JSC_DECLARE_HOST_FUNCTION(functionCreateDOMJITGetterBaseJSObject);
#if ENABLE(WEBASSEMBLY)
static JSC_DECLARE_HOST_FUNCTION(functionCreateWasmStreamingParser);
static JSC_DECLARE_HOST_FUNCTION(functionCreateWasmStreamingCompilerForCompile);
static JSC_DECLARE_HOST_FUNCTION(functionCreateWasmStreamingCompilerForInstantiate);
#endif
#if ENABLE(WEBASSEMBLY_DEBUGGER)
static JSC_DECLARE_HOST_FUNCTION(functionCreateWasmStreamingCompilerForInstantiateWithURL);
static JSC_DECLARE_HOST_FUNCTION(functionHasDebuggerContinued);
#endif
static JSC_DECLARE_HOST_FUNCTION(functionCreateStaticCustomAccessor);
static JSC_DECLARE_HOST_FUNCTION(functionCreateStaticCustomValue);
static JSC_DECLARE_HOST_FUNCTION(functionCreateStaticDontDeleteDontEnum);
static JSC_DECLARE_HOST_FUNCTION(functionCreateObjectDoingSideEffectPutWithoutCorrectSlotStatus);
static JSC_DECLARE_HOST_FUNCTION(functionCreateEmptyFunctionWithName);
static JSC_DECLARE_HOST_FUNCTION(functionSetImpureGetterDelegate);
static JSC_DECLARE_HOST_FUNCTION(functionCreateBuiltin);
static JSC_DECLARE_HOST_FUNCTION(functionRunTaintedString);
static JSC_DECLARE_HOST_FUNCTION(functionGetPrivateProperty);
static JSC_DECLARE_HOST_FUNCTION(functionCreateRoot);
static JSC_DECLARE_HOST_FUNCTION(functionCreateElement);
static JSC_DECLARE_HOST_FUNCTION(functionGetElement);
static JSC_DECLARE_HOST_FUNCTION(functionCreateSimpleObject);
static JSC_DECLARE_HOST_FUNCTION(functionGetHiddenValue);
static JSC_DECLARE_HOST_FUNCTION(functionSetHiddenValue);
static JSC_DECLARE_HOST_FUNCTION(functionShadowChickenFunctionsOnStack);
static JSC_DECLARE_HOST_FUNCTION(functionSetGlobalConstRedeclarationShouldNotThrow);
static JSC_DECLARE_HOST_FUNCTION(functionFindTypeForExpression);
static JSC_DECLARE_HOST_FUNCTION(functionReturnTypeFor);
static JSC_DECLARE_HOST_FUNCTION(functionFlattenDictionaryObject);
static JSC_DECLARE_HOST_FUNCTION(functionDumpBasicBlockExecutionRanges);
static JSC_DECLARE_HOST_FUNCTION(functionHasBasicBlockExecuted);
static JSC_DECLARE_HOST_FUNCTION(functionBasicBlockExecutionCount);
static JSC_DECLARE_HOST_FUNCTION(functionEnableDebuggerModeWhenIdle);
static JSC_DECLARE_HOST_FUNCTION(functionDisableDebuggerModeWhenIdle);
static JSC_DECLARE_HOST_FUNCTION(functionDeleteAllCodeWhenIdle);
static JSC_DECLARE_HOST_FUNCTION(functionShrinkFootprintWhenIdle);
static JSC_DECLARE_HOST_FUNCTION(functionIsGeneratorBodyCodeInBytecodeCache);
static JSC_DECLARE_HOST_FUNCTION(functionReturnCodeToBytecodeCacheWhenIdle);
static JSC_DECLARE_HOST_FUNCTION(functionMarkedBlockStatistics);
static JSC_DECLARE_HOST_FUNCTION(functionDecommittedMarkedBlockPagePoison);
#if USE(BUN_JSC_ADDITIONS)
static JSC_DECLARE_HOST_FUNCTION(functionEvacuateAuxiliaryBlocks);
#endif
static JSC_DECLARE_HOST_FUNCTION(functionGlobalObjectCount);
static JSC_DECLARE_HOST_FUNCTION(functionCreateModuleLoader);
static JSC_DECLARE_HOST_FUNCTION(functionModuleLoaderImport);
static JSC_DECLARE_HOST_FUNCTION(functionGlobalObjectForObject);
static JSC_DECLARE_HOST_FUNCTION(functionGetGetterSetter);
static JSC_DECLARE_HOST_FUNCTION(functionLoadGetterFromGetterSetter);
static JSC_DECLARE_HOST_FUNCTION(functionCreateCustomTestGetterSetter);
static JSC_DECLARE_HOST_FUNCTION(functionCreateCustomTestGetterSetterWithSharedStructure);
static JSC_DECLARE_HOST_FUNCTION(functionInstallPropertyInlineCacheClearingWatchpointWithDeadOwner);
static JSC_DECLARE_HOST_FUNCTION(functionDeltaBetweenButterflies);
static JSC_DECLARE_HOST_FUNCTION(functionMaxPropertyOffset);
static JSC_DECLARE_HOST_FUNCTION(functionPropertyOffsetByteDisplacement);
static JSC_DECLARE_HOST_FUNCTION(functionAssertPropertyOffsetBoundIsEnforced);
static JSC_DECLARE_HOST_FUNCTION(functionCurrentCPUTime);
static JSC_DECLARE_HOST_FUNCTION(functionTotalGCTime);
static JSC_DECLARE_HOST_FUNCTION(functionHelperThreadPoolStatistics);
static JSC_DECLARE_HOST_FUNCTION(functionWarmUpMarkedBlocksAreEnabled);
static JSC_DECLARE_HOST_FUNCTION(functionWarmUpMarkedBlockCount);
static JSC_DECLARE_HOST_FUNCTION(functionSetWarmUpMarkedBlockAllocationShouldFail);
static JSC_DECLARE_HOST_FUNCTION(functionParseCount);
static JSC_DECLARE_HOST_FUNCTION(functionIsWasmSupported);
static JSC_DECLARE_HOST_FUNCTION(functionWasmCanonicalTypeCount);
static JSC_DECLARE_HOST_FUNCTION(functionWasmStructFieldOffsets);
static JSC_DECLARE_HOST_FUNCTION(functionWasmStructPayloadSize);
static JSC_DECLARE_HOST_FUNCTION(functionWasmCalleeIDs);
static JSC_DECLARE_HOST_FUNCTION(functionMake16BitStringIfPossible);
static JSC_DECLARE_HOST_FUNCTION(functionGetStructureTransitionList);;
static JSC_DECLARE_HOST_FUNCTION(functionGetConcurrently);
static JSC_DECLARE_HOST_FUNCTION(functionHasOwnLengthProperty);
static JSC_DECLARE_HOST_FUNCTION(functionLineStartTableIsBuilt);
static JSC_DECLARE_HOST_FUNCTION(functionRejectPromiseAsHandled);
static JSC_DECLARE_HOST_FUNCTION(functionMarkPromiseAsHandled);
static JSC_DECLARE_HOST_FUNCTION(functionLastExceptionHasCapturedStack);
static JSC_DECLARE_HOST_FUNCTION(functionSetUserPreferredLanguages);
static JSC_DECLARE_HOST_FUNCTION(functionICUVersion);
static JSC_DECLARE_HOST_FUNCTION(functionICUMinorVersion);
static JSC_DECLARE_HOST_FUNCTION(functionICUHeaderVersion);
static JSC_DECLARE_HOST_FUNCTION(functionSetHostTimeZone);
static JSC_DECLARE_HOST_FUNCTION(functionOverrideDateNow);
static JSC_DECLARE_HOST_FUNCTION(functionAssertEnabled);
static JSC_DECLARE_HOST_FUNCTION(functionSecurityAssertEnabled);
static JSC_DECLARE_HOST_FUNCTION(functionAsanEnabled);
static JSC_DECLARE_HOST_FUNCTION(functionIsMemoryLimited);
static JSC_DECLARE_HOST_FUNCTION(functionUninstantiatedFunctionDeclarations);
static JSC_DECLARE_HOST_FUNCTION(functionUseJIT);
static JSC_DECLARE_HOST_FUNCTION(functionUseDFGJIT);
static JSC_DECLARE_HOST_FUNCTION(functionUseFTLJIT);
static JSC_DECLARE_HOST_FUNCTION(functionUseRegExpJIT);
static JSC_DECLARE_HOST_FUNCTION(functionUseOMGJIT);
static JSC_DECLARE_HOST_FUNCTION(functionFunctionsSignReturnAddress);
static JSC_DECLARE_HOST_FUNCTION(functionReturnAddressOfCallerIsSigned);
static JSC_DECLARE_HOST_FUNCTION(functionCorruptSignatureOfReturnAddressOfCaller);
static JSC_DECLARE_HOST_FUNCTION(functionIsGigacageEnabled);
static JSC_DECLARE_HOST_FUNCTION(functionToCacheableDictionary);
static JSC_DECLARE_HOST_FUNCTION(functionToUncacheableDictionary);
static JSC_DECLARE_HOST_FUNCTION(functionMakeGetterSetterSummaryBitStale);
static JSC_DECLARE_HOST_FUNCTION(functionIsPrivateSymbol);
static JSC_DECLARE_HOST_FUNCTION(functionIsDefinitelyAtomString);
static JSC_DECLARE_HOST_FUNCTION(functionIsAtomString);
static JSC_DECLARE_HOST_FUNCTION(functionDumpAndResetPasDebugSpectrum);
#if ENABLE(AOT)
static JSC_DECLARE_HOST_FUNCTION(functionAOTBuiltinMismatches);
#endif
static JSC_DECLARE_HOST_FUNCTION(functionMonotonicTimeNow);
static JSC_DECLARE_HOST_FUNCTION(functionWallTimeNow);
static JSC_DECLARE_HOST_FUNCTION(functionApproximateTimeNow);
static JSC_DECLARE_HOST_FUNCTION(functionEvaluateWithScopeExtension);
static JSC_DECLARE_HOST_FUNCTION(functionHeapExtraMemorySize);
#if USE(BUN_JSC_ADDITIONS)
static JSC_DECLARE_HOST_FUNCTION(functionHeapTotalBytesAllocated);
#endif
static JSC_DECLARE_HOST_FUNCTION(functionCodeBlockCensus);
#if ENABLE(JIT)
static JSC_DECLARE_HOST_FUNCTION(functionJITSizeStatistics);
static JSC_DECLARE_HOST_FUNCTION(functionDumpJITSizeStatistics);
static JSC_DECLARE_HOST_FUNCTION(functionResetJITSizeStatistics);
#endif

static JSC_DECLARE_HOST_FUNCTION(functionAllowDoubleShape);
static JSC_DECLARE_HOST_FUNCTION(functionEnsureArrayStorage);
#if PLATFORM(COCOA)
static JSC_DECLARE_HOST_FUNCTION(functionSetCrashLogMessage);
#endif
static JSC_DECLARE_HOST_FUNCTION(functionAssertFrameAligned);
static JSC_DECLARE_HOST_FUNCTION(functionCallFromCPPAsFirstEntry);
static JSC_DECLARE_HOST_FUNCTION(functionCallFromCPP);
static JSC_DECLARE_HOST_FUNCTION(functionCachedCallFromCPP);
static JSC_DECLARE_HOST_FUNCTION(functionDumpLineBreakData);
static JSC_DECLARE_HOST_FUNCTION(functionWeakCreate);
static JSC_DECLARE_HOST_FUNCTION(functionWeakBlockCount);
#if USE(BUN_JSC_ADDITIONS)
static JSC_DECLARE_HOST_FUNCTION(functionAsyncContext);
static JSC_DECLARE_HOST_FUNCTION(functionSetAsyncContext);
static JSC_DECLARE_HOST_FUNCTION(functionHasFilledSetsOfBuiltinNames);
#endif
#if ENABLE(FFI)
static JSC_DECLARE_HOST_FUNCTION(functionFFIFunction);
static JSC_DECLARE_HOST_FUNCTION(functionFFICallback);
static JSC_DECLARE_HOST_FUNCTION(functionFFIFixture);
static JSC_DECLARE_HOST_FUNCTION(functionFFIFixtures);
static JSC_DECLARE_HOST_FUNCTION(functionFFISignatureString);
static JSC_DECLARE_HOST_FUNCTION(functionFFIRead);
static JSC_DECLARE_HOST_FUNCTION(functionFFIWrite);
static JSC_DECLARE_HOST_FUNCTION(functionFFICString);
static JSC_DECLARE_HOST_FUNCTION(functionFFIArenaDepth);
static JSC_DECLARE_HOST_FUNCTION(functionFFICompileCounts);
#endif

const ClassInfo JSDollarVM::s_info = { "DollarVM"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDollarVM) };

static EncodedJSValue doPrint(JSGlobalObject* globalObject, CallFrame* callFrame, bool addLineFeed)
{
    DollarVMAssertScope assertScope;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    for (unsigned i = 0; i < callFrame->argumentCount(); ++i) {
        JSValue arg = callFrame->uncheckedArgument(i);
        if (arg.isCell()
            && !arg.isObject()
            && !arg.isString()
            && !arg.isBigInt()) {
            dataLog(arg);
            continue;
        }
        String argStr = callFrame->uncheckedArgument(i).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        dataLog(argStr);
    }
    if (addLineFeed)
        dataLog("\n");
    return JSValue::encode(jsUndefined());
}

// Triggers a crash after dumping any paramater passed to it.
// Usage: $vm.crash(...)
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(functionCrash, NO_RETURN_DUE_TO_CRASH, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;

    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (callFrame->argumentCount()) {
        dataLogLn("Dumping ", callFrame->argumentCount(), " values before crashing:");
        const bool addLineFeed = true;
        doPrint(globalObject, callFrame, addLineFeed);
        if (scope.exception()) {
            JSValue value = scope.exception()->value();
            scope.clearException();
            dataLogLn("Error thrown while crashing: ", value.toWTFString(globalObject));
        }
    }

    CRASH();
}

// Executes a breakpoint instruction if the first argument is truthy or is unset.
// Usage: $vm.breakpoint(<condition>)
JSC_DEFINE_HOST_FUNCTION(functionBreakpoint, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    // Nothing should throw here but we might as well double check...
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    UNUSED_PARAM(scope);
    if (!callFrame->argumentCount() || callFrame->argument(0).toBoolean(globalObject))
        WTFBreakpointTrap();

    return encodedJSUndefined();
}

// Executes exitProcess(EXIT_SUCCESS).
// Usage: $vm.exit()
JSC_DEFINE_HOST_FUNCTION(functionExit, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    exitProcess(EXIT_SUCCESS);
}

// Reports an assertion failure on a new thread, which crashes 10 ms later, like an assertion whose backtrace is
// still printing when the script ends. Returns once the failure is reported.
// Usage: $vm.failAssertionOnAnotherThread()
JSC_DEFINE_HOST_FUNCTION(functionFailAssertionOnAnotherThread, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    auto reported = Box<BinarySemaphore>::create();
    Thread::create("$vm Assertion Failure"_s, [reported] {
        WTFReportAssertionFailure(__FILE__, __LINE__, WTF_PRETTY_FUNCTION, "failAssertionOnAnotherThread");
        reported->signal();
        sleep(10_ms);
        CRASH();
    });
    reported->wait();
    return encodedJSUndefined();
}

// Returns true if the current frame is a DFG frame.
// Usage: isDFG = $vm.dfgTrue()
JSC_DEFINE_HOST_FUNCTION(functionDFGTrue, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(false));
}

// Returns true if the current frame is a FTL frame.
// Usage: isFTL = $vm.ftlTrue()
JSC_DEFINE_HOST_FUNCTION(functionFTLTrue, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(false));
}

// Returns true if the calling frame is an OMG frame.
// Usage: isOMG = $vm.omgTrue() (from WASM only)
JSC_DEFINE_HOST_FUNCTION(functionOMGTrue, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if ENABLE(WEBASSEMBLY)
    VM& vm = globalObject->vm();

    bool allFramesAreValid = true;
    bool seenOMGFrame = false;
    bool seenOtherWasmFrame = false;

    auto modeForWasm = [&](StackVisitor& visitor) {
        if (visitor->codeType() != StackVisitor::Frame::Wasm
            || !visitor->callee().isNativeCallee()) {
            allFramesAreValid = false;
            return Wasm::CompilationMode::IPIntMode;
        }
        return uncheckedDowncast<Wasm::Callee>(visitor->callee().asNativeCallee())->compilationMode();
    };

    auto expectWasmToJS = [&](StackVisitor& visitor) {
        if (visitor->codeType() != StackVisitor::Frame::Wasm
            || !visitor->callee().isNativeCallee()
            || !isAnyWasmToJS(uncheckedDowncast<Wasm::Callee>(visitor->callee().asNativeCallee())->compilationMode())) {
            allFramesAreValid = false;
            return;
        }
    };

    auto expectNative = [&](StackVisitor& visitor) {
        if (visitor->codeType() != StackVisitor::Frame::Native
            || !visitor->callee().isCell()) {
            allFramesAreValid = false;
            return;
        }
    };

    unsigned frameIndex = 0;
    StackVisitor::visit(callFrame, vm, [&] (StackVisitor& visitor) {
        DollarVMAssertScope assertScope;

        switch (frameIndex) {
        case 0:
            expectNative(visitor);
            break;
        case 1:
            expectWasmToJS(visitor);
            break;
        case 2: {
            auto mode = modeForWasm(visitor);
            seenOMGFrame = isAnyOMG(mode);
            seenOtherWasmFrame = isAnyBBQ(mode) || isAnyInterpreter(mode);
            return IterationStatus::Done;
        }
        default:
            return IterationStatus::Done;
        }

        ++frameIndex;
        return IterationStatus::Continue;
    });

    if (allFramesAreValid && seenOMGFrame && !seenOtherWasmFrame)
        return JSValue::encode(jsNumber(1));

    if (allFramesAreValid && !seenOMGFrame && seenOtherWasmFrame)
        return JSValue::encode(jsNumber(0));

    dataLogLn("omgTrue INVALID FRAME: ", allFramesAreValid, " ", seenOMGFrame, " ", seenOtherWasmFrame);
#else
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
#endif // ENABLE(WEBASSEMBLY)

    return JSValue::encode(jsNumber(2));
}

#if ENABLE(WEBASSEMBLY)
// Returns the compilation mode of the wasm function that called this host function through an import.
static std::optional<Wasm::CompilationMode> callingWasmFrameCompilationMode(VM& vm, CallFrame* callFrame)
{
    std::optional<Wasm::CompilationMode> result;
    unsigned frameIndex = 0;
    StackVisitor::visit(callFrame, vm, [&](StackVisitor& visitor) {
        DollarVMAssertScope assertScope;
        bool isWasmCallee = visitor->codeType() == StackVisitor::Frame::Wasm && visitor->callee().isNativeCallee();
        switch (frameIndex) {
        case 0:
            if (visitor->codeType() != StackVisitor::Frame::Native)
                return IterationStatus::Done;
            break;
        case 1:
            if (!isWasmCallee || !isAnyWasmToJS(uncheckedDowncast<Wasm::Callee>(visitor->callee().asNativeCallee())->compilationMode()))
                return IterationStatus::Done;
            break;
        default:
            if (isWasmCallee)
                result = uncheckedDowncast<Wasm::Callee>(visitor->callee().asNativeCallee())->compilationMode();
            return IterationStatus::Done;
        }
        ++frameIndex;
        return IterationStatus::Continue;
    });
    return result;
}

static EncodedJSValue isCallingWasmFrameInMode(JSGlobalObject* globalObject, CallFrame* callFrame, Wasm::CompilationMode mode)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto callerMode = callingWasmFrameCompilationMode(vm, callFrame);
    if (!callerMode)
        return throwVMTypeError(globalObject, scope, "must be called from wasm through an import"_s);
    return JSValue::encode(jsBoolean(*callerMode == mode));
}
#endif // ENABLE(WEBASSEMBLY)

// Usage: $vm.isIPIntFrame(), $vm.isBBQFrame(), $vm.isOMGFrame() and $vm.isOMGForOSREntryFrame() each
// return whether the wasm function that calls it through an import is running in that tier.
JSC_DEFINE_HOST_FUNCTION(functionIsIPIntFrame, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if ENABLE(WEBASSEMBLY)
    return isCallingWasmFrameInMode(globalObject, callFrame, Wasm::CompilationMode::IPIntMode);
#else
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsBoolean(false));
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionIsBBQFrame, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if ENABLE(WEBASSEMBLY)
    return isCallingWasmFrameInMode(globalObject, callFrame, Wasm::CompilationMode::BBQMode);
#else
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsBoolean(false));
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionIsOMGFrame, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if ENABLE(WEBASSEMBLY)
    return isCallingWasmFrameInMode(globalObject, callFrame, Wasm::CompilationMode::OMGMode);
#else
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsBoolean(false));
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionIsOMGForOSREntryFrame, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if ENABLE(WEBASSEMBLY)
    return isCallingWasmFrameInMode(globalObject, callFrame, Wasm::CompilationMode::OMGForOSREntryMode);
#else
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsBoolean(false));
#endif
}

#if ENABLE(WEBASSEMBLY_DEBUGGER)
JSC_DEFINE_HOST_FUNCTION(functionHasDebuggerContinued, (JSGlobalObject*, CallFrame*))
{
    return JSValue::encode(jsBoolean(Wasm::DebugServer::singleton().hasContinued()));
}
#endif // ENABLE(WEBASSEMBLY_DEBUGGER)

JSC_DEFINE_HOST_FUNCTION(functionCpuMfence, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if CPU(X86_64)
    asm volatile("mfence" ::: "memory");
#endif
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCpuRdtsc, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if CPU(X86_64)
    unsigned high;
    unsigned low;
    asm volatile ("rdtsc" : "=a"(low), "=d"(high));
    return JSValue::encode(jsNumber(low));
#else
    return JSValue::encode(jsNumber(0));
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionCpuCpuid, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if CPU(X86_64)
    WTF::x86_cpuid();
#endif
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCpuPause, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if CPU(X86_64)
    asm volatile ("pause" ::: "memory");
#endif
    return JSValue::encode(jsUndefined());
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

// This takes either a JSArrayBuffer, JSArrayBufferView*, or any other object as its first
// argument. The second argument is expected to be an integer.
//
// If the first argument is a JSArrayBuffer, it'll clflush on that buffer
// plus the second argument as a byte offset. It'll also flush on the object
// itself so its length, etc, aren't in the cache.
//
// If the first argument is not a JSArrayBuffer, we load the butterfly
// and clflush at the address of the butterfly.
JSC_DEFINE_HOST_FUNCTION(functionCpuClflush, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if CPU(X86_64)
    if (!callFrame->argument(1).isUInt32())
        return JSValue::encode(jsBoolean(false));

    auto clflush = [] (void* ptr) {
        DollarVMAssertScope assertScope;
        char* ptrToFlush = static_cast<char*>(ptr);
        asm volatile ("clflush %0" :: "m"(*ptrToFlush) : "memory");
    };

    Vector<void*> toFlush;

    uint32_t offset = callFrame->argument(1).asUInt32();

    if (JSArrayBufferView* view = dynamicDowncast<JSArrayBufferView>(callFrame->argument(0)))
        toFlush.append(std::bit_cast<char*>(view->vector()) + offset);
    else if (JSObject* object = dynamicDowncast<JSObject>(callFrame->argument(0))) {
        switch (object->indexingType()) {
        case ALL_INT32_INDEXING_TYPES:
        case ALL_CONTIGUOUS_INDEXING_TYPES:
        case ALL_DOUBLE_INDEXING_TYPES:
            toFlush.append(std::bit_cast<char*>(object->butterfly()) + Butterfly::offsetOfVectorLength());
            toFlush.append(std::bit_cast<char*>(object->butterfly()) + Butterfly::offsetOfPublicLength());
        }
    }

    if (!toFlush.size())
        return JSValue::encode(jsBoolean(false));

    for (void* ptr : toFlush)
        clflush(ptr);
    return JSValue::encode(jsBoolean(true));
#else
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsBoolean(false));
#endif
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

class CallerFrameJITTypeFunctor {
public:
    CallerFrameJITTypeFunctor()
    {
        DollarVMAssertScope assertScope;
    }

    NODELETE IterationStatus operator()(StackVisitor& visitor) const
    {
        unsigned index = m_currentFrame++;
        // First frame (index 0) is `llintTrue` etc. function itself.
        if (index == 1) {
            if (visitor->codeBlock())
                m_jitType = visitor->codeBlock()->jitType();
            return IterationStatus::Done;
        }
        return IterationStatus::Continue;
    }
    
    NODELETE JITType jitType() { return m_jitType; }

private:
    mutable unsigned m_currentFrame { 0 };
    mutable JITType m_jitType { JITType::None };
};

NODELETE static FunctionExecutable* getExecutableForFunction(JSValue theFunctionValue)
{
    DollarVMAssertScope assertScope;
    if (!theFunctionValue.isCell())
        return nullptr;
    
    JSFunction* theFunction = dynamicDowncast<JSFunction>(theFunctionValue);
    if (!theFunction)
        return nullptr;
    
    FunctionExecutable* executable = dynamicDowncast<FunctionExecutable>(theFunction->executable());

    return executable;
}

// Returns true if the current frame is a LLInt frame.
// Usage: isLLInt = $vm.llintTrue()
JSC_DEFINE_HOST_FUNCTION(functionLLintTrue, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    if (!callFrame)
        return JSValue::encode(jsUndefined());
    CallerFrameJITTypeFunctor functor;
    StackVisitor::visit(callFrame, vm, functor);
    return JSValue::encode(jsBoolean(functor.jitType() == JITType::InterpreterThunk));
}

// Returns true if the current frame is a baseline JIT frame.
// Usage: isBaselineJIT = $vm.baselineJITTrue()
JSC_DEFINE_HOST_FUNCTION(functionBaselineJITTrue, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    if (!callFrame)
        return JSValue::encode(jsUndefined());
    CallerFrameJITTypeFunctor functor;
    StackVisitor::visit(callFrame, vm, functor);
    return JSValue::encode(jsBoolean(functor.jitType() == JITType::BaselineJIT));
}

// Set that the argument function should not be inlined.
// Usage:
// function f() { };
// $vm.noInline(f);
JSC_DEFINE_HOST_FUNCTION(functionNoInline, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    if (callFrame->argumentCount() < 1)
        return JSValue::encode(jsUndefined());
    
    JSValue theFunctionValue = callFrame->uncheckedArgument(0);

    if (FunctionExecutable* executable = getExecutableForFunction(theFunctionValue))
        executable->setNeverInline(true);
    
    return JSValue::encode(jsUndefined());
}

// $vm.setStartupJITDeferralScale(n): VM::setStartupJITDeferralScale(n).
JSC_DEFINE_HOST_FUNCTION(functionSetStartupJITDeferralScale, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    double scale = callFrame->argument(0).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    vm.setStartupJITDeferralScale(scale);
    return JSValue::encode(jsUndefined());
}

// Whether anything has yet asked the function's source for a line or column, which is what builds
// the line-start table.
// Usage: $vm.lineStartTableIsBuilt(func)
JSC_DEFINE_HOST_FUNCTION(functionLineStartTableIsBuilt, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1)
        return throwVMError(globalObject, scope, "Not enough arguments"_s);

    FunctionExecutable* executable = getExecutableForFunction(callFrame->uncheckedArgument(0));
    if (!executable)
        return throwVMError(globalObject, scope, "Argument must be a JS function"_s);

    SourceProvider* provider = executable->source().provider();
    if (!provider)
        return throwVMError(globalObject, scope, "Function has no source provider"_s);

    return JSValue::encode(jsBoolean(provider->lineStartTableIsBuilt()));
}

// Runs a full GC synchronously.
// Usage: $vm.gc()
JSC_DEFINE_HOST_FUNCTION(functionGC, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VMInspector::gc(&globalObject->vm());
    return JSValue::encode(jsUndefined());
}

// What an embedder builds on VM::addTerminationDeadline() / VM::cancelTermination() (node:vm's `timeout`):
// call `fn` with a wall-clock limit of `ms`; if the limit cut it short, withdraw the termination and throw a
// RangeError "timed out" in its place, while an enclosing limited call whose own limit has passed by then stays
// cut short. (An embedder whose VM may also be stopped as a whole from outside checks that before withdrawing.)
// Usage: $vm.callWithTimeLimit(fn, ms)
class TimeLimitedCalls final : public SideDataRepository::SideData {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(TimeLimitedCalls);
public:
    Vector<Ref<TerminationDeadline>, 4> active;
};
static char timeLimitedCallsKey;

JSC_DEFINE_HOST_FUNCTION(functionCallWithTimeLimit, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue function = callFrame->argument(0);
    double ms = callFrame->argument(1).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto callData = JSC::getCallData(function);
    if (callData.type == CallData::Type::None)
        return throwVMTypeError(globalObject, scope, "expected a function"_s);
    if (!std::isfinite(ms) || ms < 0)
        return throwVMRangeError(globalObject, scope, "expected a finite, non-negative number of milliseconds"_s);

    auto& calls = vm.ensureSideData<TimeLimitedCalls>(&timeLimitedCallsKey, [] { return makeUnique<TimeLimitedCalls>(); });
    calls.active.append(vm.addTerminationDeadline(MonotonicTime::now() + Seconds::fromMilliseconds(ms)));
    JSValue result = call(globalObject, function, callData, jsUndefined(), ArgList());
    Ref deadline = calls.active.takeLast();
    deadline->cancel(vm);
    if (!deadline->didFire())
        RELEASE_AND_RETURN(scope, JSValue::encode(result));

    // Our limit passed: the termination — requested, thrown, or not even handled yet — is ours to withdraw.
    // (Once handled the request flag stays set even if C++ swallowed the exception, hence not `scope.exception()`.)
    bool wasCutShort = vm.hasTerminationRequest();
    vm.cancelTermination();
    // An enclosing limited call whose limit has passed as well made the same request; make it again.
    for (auto& enclosing : calls.active) {
        if (enclosing->didFire()) {
            vm.notifyNeedTermination();
            break;
        }
    }
    if (!wasCutShort)
        RELEASE_AND_RETURN(scope, JSValue::encode(result));
    return throwVMRangeError(globalObject, scope, "timed out"_s);
}

// VM::cancelTermination() / VM::hasPendingTermination().
// Usage: $vm.cancelTermination(); $vm.hasPendingTermination()
JSC_DEFINE_HOST_FUNCTION(functionCancelTermination, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(globalObject->vm().cancelTermination()));
}

JSC_DEFINE_HOST_FUNCTION(functionHasPendingTermination, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(globalObject->vm().hasPendingTermination()));
}

// Runs a full GC synchronously.
// Usage: $vm.triggerMemoryPressure()
JSC_DEFINE_HOST_FUNCTION(functionTriggerMemoryPressure, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    dataLogLn("functionTriggerMemoryPressure: ", Options::dumpHeapOnLowMemory(), " ", Options::enableStrongRefTracker());
    globalObject->vm().drainMicrotasks();
    WTF::MemoryPressureHandler::singleton().beginSimulatedMemoryPressure();
    WTF::MemoryPressureHandler::singleton().beginSimulatedMemoryWarning();
    VMInspector::gc(&globalObject->vm());
    WTF::MemoryPressureHandler::singleton().endSimulatedMemoryPressure();
    WTF::MemoryPressureHandler::singleton().endSimulatedMemoryWarning();
#if ENABLE(REFTRACKER)
    if (Options::enableStrongRefTracker())
        StrongRefTracker::refTrackerSingleton().logAllLiveReferences();
#endif
    return JSValue::encode(jsUndefined());
}

// Runs the edenGC synchronously.
// Usage: $vm.edenGC()
JSC_DEFINE_HOST_FUNCTION(functionEdenGC, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VMInspector::edenGC(&globalObject->vm());
    return JSValue::encode(jsUndefined());
}

// Runs a full GC, but sweep asynchronously.
// Usage: $vm.gcSweepAsynchronously()
JSC_DEFINE_HOST_FUNCTION(functionGCSweepAsynchronously, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    globalObject->vm().heap.collectNow(Async, CollectionScope::Full);
    return JSValue::encode(jsUndefined());
}

// Dumps the hashes of all subspaces currently registered with the VM.
// Usage: $vm.dumpSubspaceHashes()
JSC_DEFINE_HOST_FUNCTION(functionDumpSubspaceHashes, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    VMInspector::dumpSubspaceHashes(&vm);
    return JSValue::encode(jsUndefined());
}

// Gets a JSDollarVMCallFrame for a specified frame index.
// Usage: var callFrame = $vm.callFrame(0) // frame 0 is the top frame.
// Usage: var callFrame = $vm.callFrame() // implies frame 0 i.e. current frame.
//
// This gives you the ability to query the following:
//    callFrame.valid; // false if we asked for a frame beyond the end of the stack, else true.
//    callFrame.callee;
//    callFrame.codeBlock;
//    callFrame.unlinkedCodeBlock;
//    callFrame.executable;
//
// Note: you cannot toString() a codeBlock, unlinkedCodeBlock, or executable because
// there are internal objects and not a JS object. Hence, you cannot do string
// concatenation with them.
JSC_DEFINE_HOST_FUNCTION(functionCallFrame, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    unsigned frameNumber = 1;
    if (callFrame->argumentCount() >= 1) {
        JSValue value = callFrame->uncheckedArgument(0);
        if (!value.isUInt32())
            return JSValue::encode(jsUndefined());

        // We need to inc the frame number because the caller would consider
        // its own frame as frame 0. Hence, we need discount the frame for this
        // function.
        frameNumber = value.asUInt32() + 1;
    }

    return JSValue::encode(JSDollarVMCallFrame::create(globalObject, callFrame, frameNumber));
}

// Gets a token for the CodeBlock for a specified frame index.
// Usage: codeBlockToken = $vm.codeBlockForFrame(0) // frame 0 is the top frame.
// Usage: codeBlockToken = $vm.codeBlockForFrame() // implies frame 0 i.e. current frame.
JSC_DEFINE_HOST_FUNCTION(functionCodeBlockForFrame, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    unsigned frameNumber = 1;
    if (callFrame->argumentCount() >= 1) {
        JSValue value = callFrame->uncheckedArgument(0);
        if (!value.isUInt32())
            return JSValue::encode(jsUndefined());

        // We need to inc the frame number because the caller would consider
        // its own frame as frame 0. Hence, we need discount the frame for this
        // function.
        frameNumber = value.asUInt32() + 1;
    }

    CodeBlock* codeBlock = VMInspector::codeBlockForFrame(&globalObject->vm(), callFrame, frameNumber);
    if (codeBlock)
        return JSValue::encode(codeBlock);
    return JSValue::encode(jsUndefined());
}

static CodeBlock* codeBlockFromArg(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    if (callFrame->argumentCount() < 1)
        return nullptr;

    JSValue value = callFrame->uncheckedArgument(0);
    CodeBlock* candidateCodeBlock = nullptr;
    if (value.isCell()) {
        JSFunction* func = dynamicDowncast<JSFunction>(value.asCell());
        if (func) {
            if (func->isHostFunction())
                candidateCodeBlock = nullptr;
            else
                candidateCodeBlock = func->jsExecutable()->eitherCodeBlock();
        } else
            candidateCodeBlock = static_cast<CodeBlock*>(value.asCell());
    }

    if (candidateCodeBlock && VMInspector::isValidCodeBlock(&vm, candidateCodeBlock))
        return candidateCodeBlock;

    if (candidateCodeBlock)
        dataLog("Invalid codeBlock: ", RawPointer(candidateCodeBlock), " ", value, "\n");
    else
        dataLog("Invalid codeBlock: ", value, "\n");
    return nullptr;
}

// Usage: $vm.hasDecodedExpressionInfo(functionObj) or $vm.hasDecodedExpressionInfo(codeBlockToken)
// False while the source positions of the function's code are still in a bytecode cache payload, undefined if it has no code block.
JSC_DEFINE_HOST_FUNCTION(functionHasDecodedExpressionInfo, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    CodeBlock* codeBlock = codeBlockFromArg(globalObject, callFrame);
    if (!codeBlock)
        return JSValue::encode(jsUndefined());
    return JSValue::encode(jsBoolean(!!codeBlock->unlinkedCodeBlock()->expressionInfoIfDecoded()));
}

// Usage: $vm.numberOfOwnCallLinkInfos(functionObj)
// How many call sites of the function's LLInt / Baseline code own a CallLinkInfo (LazyCallLinkInfo): the ones that ran twice,
// and the tail calls that ran. Undefined if the function has no code yet.
JSC_DEFINE_HOST_FUNCTION(functionNumberOfOwnCallLinkInfos, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    CodeBlock* codeBlock = codeBlockFromArg(globalObject, callFrame);
    if (!codeBlock)
        return JSValue::encode(jsUndefined());
    MetadataTable* metadataTable = codeBlock->baselineAlternative()->metadataTable();
    return JSValue::encode(jsNumber(metadataTable ? metadataTable->numberOfOwnCallSiteDatas() : 0));
}

// Usage: $vm.hasValueProfilePredictions(functionObj)
// Whether the function's LLInt / Baseline code has the predictions of its value profiles (MetadataTable::valueProfilePredictions).
// Undefined if the function has no code yet.
JSC_DEFINE_HOST_FUNCTION(functionHasValueProfilePredictions, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    CodeBlock* codeBlock = codeBlockFromArg(globalObject, callFrame);
    if (!codeBlock)
        return JSValue::encode(jsUndefined());
    MetadataTable* metadataTable = codeBlock->baselineAlternative()->metadataTable();
    return JSValue::encode(jsBoolean(metadataTable && metadataTable->valueProfilePredictions()));
}

// Usage: $vm.print("codeblock = ", $vm.codeBlockFor(functionObj))
// Usage: $vm.print("codeblock = ", $vm.codeBlockFor(codeBlockToken))
// Note: you cannot toString() a codeBlock because it's an internal object and not
// a JS object. Hence, you cannot do string concatenation with it.
JSC_DEFINE_HOST_FUNCTION(functionCodeBlockFor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    CodeBlock* codeBlock = codeBlockFromArg(globalObject, callFrame);
    WTF::StringPrintStream stream;
    if (codeBlock) {
        stream.print(*codeBlock);
        return JSValue::encode(jsString(globalObject->vm(), stream.toString()));
    }
    return JSValue::encode(jsUndefined());
}

// Usage: $vm.dumpSourceFor(functionObj)
// Usage: $vm.dumpSourceFor(codeBlockToken)
JSC_DEFINE_HOST_FUNCTION(functionDumpSourceFor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    CodeBlock* codeBlock = codeBlockFromArg(globalObject, callFrame);
    if (codeBlock)
        codeBlock->dumpSource();
    return JSValue::encode(jsUndefined());
}

// Usage: $vm.dumpBytecodeFor(functionObj)
// Usage: $vm.dumpBytecodeFor(codeBlock)
JSC_DEFINE_HOST_FUNCTION(functionDumpBytecodeFor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    CodeBlock* codeBlock = codeBlockFromArg(globalObject, callFrame);
    if (codeBlock)
        codeBlock->dumpBytecode();
    return JSValue::encode(jsUndefined());
}

// Prints a series of comma separate strings without appending a newline.
// Usage: $vm.dataLog(str1, str2, str3)
JSC_DEFINE_HOST_FUNCTION(functionDataLog, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    const bool addLineFeed = false;
    return doPrint(globalObject, callFrame, addLineFeed);
}

// Prints a series of comma separate strings and appends a newline.
// Usage: $vm.print(str1, str2, str3)
JSC_DEFINE_HOST_FUNCTION(functionPrint, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    const bool addLineFeed = true;
    return doPrint(globalObject, callFrame, addLineFeed);
}

// Dumps the current CallFrame.
// Usage: $vm.dumpCallFrame()
JSC_DEFINE_HOST_FUNCTION(functionDumpCallFrame, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    // When the callers call this function, they are expecting to dump their
    // own frame. So skip 1 for this frame.
    VMInspector::dumpCallFrame(&globalObject->vm(), callFrame, 1);
    return JSValue::encode(jsUndefined());
}

// Dumps the JS stack.
// Usage: $vm.dumpStack()
JSC_DEFINE_HOST_FUNCTION(functionDumpStack, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    // When the callers call this function, they are expecting to dump the
    // stack starting their own frame. So skip 1 for this frame.
    VMInspector::dumpStack(&globalObject->vm(), callFrame, 1);
    return JSValue::encode(jsUndefined());
}

// Dumps the current CallFrame.
// Usage: $vm.dumpRegisters(N) // dump the registers of the Nth CallFrame.
// Usage: $vm.dumpRegisters() // dump the registers of the current CallFrame.
// FIXME: Currently, this function dumps the physical frame. We should make
// it dump the logical frame (i.e. be able to dump inlined frames as well).
JSC_DEFINE_HOST_FUNCTION(functionDumpRegisters, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    unsigned requestedFrameIndex = 1;
    if (callFrame->argumentCount() >= 1) {
        JSValue value = callFrame->uncheckedArgument(0);
        if (!value.isUInt32())
            return JSValue::encode(jsUndefined());

        // We need to inc the frame number because the caller would consider
        // its own frame as frame 0. Hence, we need discount the frame for this
        // function.
        requestedFrameIndex = value.asUInt32() + 1;
    }

    unsigned frameIndex = 0;
    StackVisitor::visit(callFrame, vm, [&] (StackVisitor& visitor) {
        DollarVMAssertScope assertScope;
        if (frameIndex++ != requestedFrameIndex)
            return IterationStatus::Continue;
        VMInspector::dumpRegisters(visitor->callFrame());
        return IterationStatus::Done;
    });

    return encodedJSUndefined();
}

// Dumps the internal memory layout of a JSCell.
// Usage: $vm.dumpCell(cell)
JSC_DEFINE_HOST_FUNCTION(functionDumpCell, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSValue value = callFrame->argument(0);
    if (!value.isCell())
        return encodedJSUndefined();
    
    VMInspector::dumpCellMemory(value.asCell());
    return encodedJSUndefined();
}

// Dumps a json of the current JS GC heap.
// Usage: $vm.dumpHeapSnapshot()
JSC_DEFINE_HOST_FUNCTION(functionDumpHeapSnapshot, (JSGlobalObject* globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    DollarVMAssertScope assertScope;

    sanitizeStackForVM(vm);

    {
        DeferGCForAWhile deferGC(vm); // Prevent concurrent GC from interfering with the full GC that the snapshot does.

        HeapSnapshotBuilder snapshotBuilder(vm.ensureHeapProfiler(), HeapSnapshotBuilder::SnapshotType::GCDebuggingSnapshot);
        snapshotBuilder.buildSnapshot();
        PrintStream& out = WTF::dataFile();
        snapshotBuilder.dumpToStream(out);
        out.println();
        out.flush();
    }

    return encodedJSUndefined();
}

// Gets the dataLog dump of the indexingMode of the passed value.
// Usage: $vm.print("indexingMode = " + $vm.indexingMode(jsValue))
JSC_DEFINE_HOST_FUNCTION(functionIndexingMode, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    if (!callFrame->argument(0).isObject())
        return encodedJSUndefined();

    WTF::StringPrintStream stream;
    stream.print(IndexingTypeDump(callFrame->uncheckedArgument(0).getObject()->indexingMode()));
    return JSValue::encode(jsString(globalObject->vm(), stream.toString()));
}

JSC_DEFINE_HOST_FUNCTION(functionInlineCapacity, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    if (auto* object = dynamicDowncast<JSObject>(callFrame->argument(0)))
        return JSValue::encode(jsNumber(object->structure()->inlineCapacity()));

    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(functionUnusedInlineStorageIsEmpty, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    auto* object = dynamicDowncast<JSFinalObject>(callFrame->argument(0));
    if (!object)
        return encodedJSUndefined();

    Structure* structure = object->structure();
    auto* slots = std::bit_cast<const EncodedJSValue*>(object->inlineStorage());
    for (unsigned i = structure->inlineSize(); i < structure->inlineCapacity(); ++i) {
        if (slots[i])
            return JSValue::encode(jsBoolean(false));
    }
    return JSValue::encode(jsBoolean(true));
}

// Clears the LinkBuffer profile statistics.
// Usage: $vm.clearLinkBufferStats()
JSC_DEFINE_HOST_FUNCTION(functionClearLinkBufferStats, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if ENABLE(ASSEMBLER)
    LinkBuffer::clearProfileStatistics();
#endif
    return JSValue::encode(jsUndefined());
}

// Dumps the LinkBuffer profile statistics as a string.
// Usage: $vm.print($vm.linkBufferStats())
JSC_DEFINE_HOST_FUNCTION(functionLinkBufferStats, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if ENABLE(ASSEMBLER)
    WTF::StringPrintStream stream;
    LinkBuffer::dumpProfileStatistics(&stream);
    return JSValue::encode(jsString(globalObject->vm(), stream.toString()));
#else
    UNUSED_PARAM(globalObject);
    return JSValue::encode(jsUndefined());
#endif
}

// Gets the dataLog dump of a given JS value as a string.
// Usage: $vm.print("value = " + $vm.value(jsValue))
JSC_DEFINE_HOST_FUNCTION(functionValue, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    WTF::StringPrintStream stream;
    for (unsigned i = 0; i < callFrame->argumentCount(); ++i) {
        if (i)
            stream.print(", ");
        stream.print(callFrame->uncheckedArgument(i));
    }
    
    return JSValue::encode(jsString(globalObject->vm(), stream.toString()));
}

// Gets the pid of the current process.
// Usage: $vm.print("pid = " + $vm.getpid())
JSC_DEFINE_HOST_FUNCTION(functionGetPID, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(getCurrentProcessID()));
}

// Returns a string describing the current taintedness state of the VM.
JSC_DEFINE_HOST_FUNCTION(functionVMTaintedState, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    auto sourceTaintedOrigin = sourceTaintedOriginFromStack(vm, callFrame).first;
    return JSValue::encode(jsString(vm, sourceTaintedOriginToString(sourceTaintedOrigin).impl()));
}

// Make the globalObject have a bad time. Does nothing if the object is not a JSGlobalObject.
// Usage: $vm.haveABadTime(globalObject)
JSC_DEFINE_HOST_FUNCTION(functionHaveABadTime, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSGlobalObject* target = globalObject;
    if (!callFrame->argument(0).isUndefined()) {
        JSObject* obj = callFrame->argument(0).getObject();
        if (!obj)
            return throwVMTypeError(globalObject, scope, "haveABadTime expects first argument to be an object if provided"_s);
        target = obj->realmMayBeNull();
        if (!target)
            return throwVMTypeError(globalObject, scope, "haveABadTime: object has no associated realm"_s);
    }

    target->haveABadTime(vm);
    return JSValue::encode(jsBoolean(true));
}

// Checks if the object (or its global if the object is not a global) is having a bad time.
// Usage: $vm.isHavingABadTime(obj)
JSC_DEFINE_HOST_FUNCTION(functionIsHavingABadTime, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSGlobalObject* target = globalObject;
    if (!callFrame->argument(0).isUndefined()) {
        JSObject* obj = callFrame->argument(0).getObject();
        if (!obj)
            return throwVMTypeError(globalObject, scope, "isHavingABadTime expects first argument to be an object if provided"_s);
        target = obj->realmMayBeNull();
        if (!target)
            return throwVMTypeError(globalObject, scope, "isHavingABadTime: object has no associated realm"_s);
    }

    return JSValue::encode(jsBoolean(target->isHavingABadTime()));
}

static Vector<Identifier> identifiersInArrayLike(JSGlobalObject* globalObject, JSObject* arrayLike)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Vector<Identifier> result;
    forEachInArrayLike(globalObject, arrayLike, [&] (JSValue name) -> bool {
        result.append(name.toPropertyKey(globalObject));
        RETURN_IF_EXCEPTION(scope, false);
        return true;
    });
    RETURN_IF_EXCEPTION(scope, { });
    return result;
}

// Calls JSObject::makePropertiesImmutable() and returns the object. Throws a TypeError for an object of a class that does not support it.
// Usage: $vm.makePropertiesImmutable(object) or $vm.makePropertiesImmutable(object, names, includesNumericKeys, includesPrototype, openStrings). With an array of
// names only those properties become immutable, with every numeric key and the prototype if asked for. With an array of open strings every other string does too.
JSC_DEFINE_HOST_FUNCTION(functionMakePropertiesImmutable, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* object = callFrame->argument(0).getObject();
    if (!object)
        return throwVMTypeError(globalObject, scope, "makePropertiesImmutable expects an object"_s);
    if (JSObject* listedNames = callFrame->argument(1).getObject()) {
        Vector<Identifier> names = identifiersInArrayLike(globalObject, listedNames);
        RETURN_IF_EXCEPTION(scope, { });
        IdentifierSet set;
        for (auto& name : names)
            set.add(name.impl());
        OptionSet<ImmutablePropertyNames::Part> parts;
        if (callFrame->argument(2).toBoolean(globalObject))
            parts.add(ImmutablePropertyNames::Part::NumericKeys);
        if (callFrame->argument(3).toBoolean(globalObject))
            parts.add(ImmutablePropertyNames::Part::Prototype);
        IdentifierSet openStrings;
        if (JSObject* listedOpenStrings = callFrame->argument(4).getObject()) {
            parts.add(ImmutablePropertyNames::Part::OtherStrings);
            Vector<Identifier> strings = identifiersInArrayLike(globalObject, listedOpenStrings);
            RETURN_IF_EXCEPTION(scope, { });
            for (auto& string : strings)
                openStrings.add(string.impl());
        }
        if (!object->makePropertiesImmutable(vm, ImmutablePropertyNames::create(WTF::move(set), parts, WTF::move(openStrings)).get()))
            return throwVMTypeError(globalObject, scope, "makePropertiesImmutable: objects of this class do not support it"_s);
        return JSValue::encode(object);
    }
    if (!object->makePropertiesImmutable(vm))
        return throwVMTypeError(globalObject, scope, "makePropertiesImmutable: objects of this class do not support it"_s);
    return JSValue::encode(object);
}

JSC_DEFINE_HOST_FUNCTION(functionTryMarkPristine, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSObject* object = callFrame->argument(0).getObject();
    if (!object || !object->structure()->tryMarkPristine(vm))
        return JSValue::encode(jsBoolean(false));
    object->setStructure(vm, object->structure());
    return JSValue::encode(jsBoolean(true));
}

JSC_DEFINE_HOST_FUNCTION(functionIsPristine, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSObject* object = callFrame->argument(0).getObject();
    return JSValue::encode(jsBoolean(object && object->isPristine()));
}

JSC_DEFINE_HOST_FUNCTION(functionHasPristineNames, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSObject* object = callFrame->argument(0).getObject();
    return JSValue::encode(jsBoolean(object && object->structure()->isPristine()));
}

JSC_DEFINE_HOST_FUNCTION(functionHasPristineElements, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSObject* object = callFrame->argument(0).getObject();
    return JSValue::encode(jsBoolean(object && object->structure()->hasPristineElements()));
}

JSC_DEFINE_HOST_FUNCTION(functionPutDirectPropertyRun, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* object = callFrame->argument(0).getObject();
    JSObject* listedNames = callFrame->argument(1).getObject();
    JSObject* listedValues = callFrame->argument(2).getObject();
    if (!object || !listedNames || !listedValues)
        return throwVMTypeError(globalObject, scope, "putDirectPropertyRun expects an object and two arrays"_s);

    Vector<Identifier> names = identifiersInArrayLike(globalObject, listedNames);
    RETURN_IF_EXCEPTION(scope, { });
    MarkedArgumentBuffer values;
    for (unsigned i = 0; i < names.size(); ++i) {
        values.append(listedValues->get(globalObject, i));
        RETURN_IF_EXCEPTION(scope, { });
    }
    if (values.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return { };
    }
    Vector<UniquedStringImpl*, 16> uids(names.size(), [&](size_t index) {
        return names[index].impl();
    });
    const PropertyRun* run = vm.propertyRuns.intern(uids.span());
    if (!run)
        return JSValue::encode(jsBoolean(false));
    return JSValue::encode(jsBoolean(object->tryPutDirectPropertyRun(vm, *run, std::span<const EncodedJSValue> { values.data(), values.size() })));
}

// Usage: $vm.hasImmutableProperties(value)
JSC_DEFINE_HOST_FUNCTION(functionHasImmutableProperties, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSObject* object = callFrame->argument(0).getObject();
    return JSValue::encode(jsBoolean(object && object->hasImmutableProperties()));
}

// Calls the specified test function after adjusting the stack to have the specified
// remaining size from the end of the physical stack.
// Usage: $vm.callWithStackSize(funcToCall, desiredStackSize)
//
// This function will only work in test configurations, specifically, only if JSC
// options are not frozen. For the jsc shell, the --disableOptionsFreezingForTesting
// argument needs to be passed in on the command line.

#if ENABLE(ASSEMBLER) && OS(DARWIN) && CPU(X86_64)
static void callWithStackSizeProbeFunction(Probe::State* state)
{
    JSGlobalObject* globalObject = std::bit_cast<JSGlobalObject*>(state->arg);
    // The bits loaded from state->probeFunction will be tagged like
    // a C function. So, we'll need to untag it to extract the bits
    // for the JSFunction*.
    JSFunction* function = std::bit_cast<JSFunction*>(untagCodePtr<CFunctionPtrTag>(state->probeFunction));
    state->initializeStackFunction = nullptr;
    state->initializeStackArg = nullptr;

    DollarVMAssertScope assertScope;

    auto callData = JSC::getCallData(function);
    call(globalObject, function, callData, jsUndefined(), ArgList { });
}
#endif // ENABLE(ASSEMBLER) && OS(DARWIN) && CPU(X86_64)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(functionCallWithStackSize, SUPPRESS_ASAN, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

#if OS(DARWIN) && CPU(X86_64)
    constexpr bool isSupportedByPlatform = true;
#else
    constexpr bool isSupportedByPlatform = false;
#endif

    if (!isSupportedByPlatform)
        return throwVMError(globalObject, throwScope, "Not supported for this platform"_s);

#if ENABLE(ASSEMBLER)
    if (g_jscConfig.isPermanentlyFrozen() || !g_wtfConfig.disabledFreezingForTesting)
        return throwVMError(globalObject, throwScope, "Options are frozen"_s);

    if (callFrame->argumentCount() < 2)
        return throwVMError(globalObject, throwScope, "Invalid number of arguments"_s);
    JSValue arg0 = callFrame->argument(0);
    JSValue arg1 = callFrame->argument(1);
    if (!arg0.isCallable())
        return throwVMError(globalObject, throwScope, "arg0 should be a function"_s);
    if (!arg1.isNumber())
        return throwVMError(globalObject, throwScope, "arg1 should be a number"_s);

    size_t desiredStackSize = arg1.asNumber();

    const StackBounds& bounds = Thread::currentSingleton().stack();
    uint8_t* currentStackPosition = std::bit_cast<uint8_t*>(currentStackPointer());
    uint8_t* end = std::bit_cast<uint8_t*>(bounds.end());
    uint8_t* desiredStart = end + desiredStackSize;
    if (desiredStart >= currentStackPosition)
        return throwVMError(globalObject, throwScope, "Unable to setup desired stack size"_s);

    JSDollarVMHelper helper(vm);

    unsigned originalMaxPerThreadStackUsage = Options::maxPerThreadStackUsage();
    void* originalVMSoftStackLimit = vm.softStackLimit();
    void* originalVMStackLimit = vm.stackLimit();

    // This is a hack to make the VM think it's stack limits are near the end
    // of the physical stack.
    uint8_t* vmStackStart = std::bit_cast<uint8_t*>(vm.stackPointerAtVMEntry());
    uint8_t* vmStackEnd = vmStackStart - originalMaxPerThreadStackUsage;
    ptrdiff_t sizeDiff = vmStackEnd - end;
    RELEASE_ASSERT(sizeDiff >= 0);
    RELEASE_ASSERT(static_cast<uint64_t>(sizeDiff) < UINT_MAX);

    Options::maxPerThreadStackUsage() = originalMaxPerThreadStackUsage + sizeDiff;
    helper.updateVMStackLimits();

#if OS(DARWIN) && CPU(X86_64)
    JSFunction* function = uncheckedDowncast<JSFunction>(arg0);

    __asm__ volatile (
        "subq %[sizeDiff], %%rsp" "\n"
        "pushq %%rax" "\n"
        "pushq %%rcx" "\n"
        "pushq %%rdx" "\n"
        "pushq %%rbx" "\n"
        "callq *%%rax" "\n"
        "addq %[sizeDiff], %%rsp" "\n"
        :
        : "a" (ctiMasmProbeTrampoline)
        , "c" (callWithStackSizeProbeFunction)
        , "d" (function)
        , "b" (globalObject)
        , [sizeDiff] "rm" (sizeDiff)
        : "memory"
    );
#endif // OS(DARWIN) && CPU(X86_64)

    Options::maxPerThreadStackUsage() = originalMaxPerThreadStackUsage;
    helper.updateVMStackLimits();
    RELEASE_ASSERT(vm.softStackLimit() == originalVMSoftStackLimit);
    RELEASE_ASSERT(vm.stackLimit() == originalVMStackLimit);

    throwScope.release();
    return encodedJSUndefined();

#else // not ENABLE(ASSEMBLER)
    UNUSED_PARAM(callFrame);
    return throwVMError(globalObject, throwScope, "Not supported for this platform"_s);
#endif // ENABLE(ASSEMBLER)
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

// Creates a new global object.
// Usage: $vm.createGlobalObject()
JSC_DEFINE_HOST_FUNCTION(functionCreateGlobalObject, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    JSValue prototype = jsNull();
    if (JSObject* object = dynamicDowncast<JSObject>(callFrame->argument(0)))
        prototype = object;
    JSGlobalObject* newGlobalObject = JSGlobalObject::create(vm, JSGlobalObject::createStructure(vm, prototype));
#if defined(BUN_JSDOLLARVM_FORCE)
    // The library omits $vm in this configuration, so JSGlobalObject::init() did not install it.
    if (Options::useDollarVM())
        newGlobalObject->exposeDollarVM(vm);
#endif
    return JSValue::encode(newGlobalObject);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateProxy, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    JSGlobalObject* target = dynamicDowncast<JSGlobalObject>(callFrame->argument(0));
    if (!target) [[unlikely]]
        return JSValue::encode(jsUndefined());
    Structure* structure = JSGlobalProxy::createStructure(vm, target, target->getPrototypeDirect());
    return JSValue::encode(JSGlobalProxy::create(vm, structure, target));
}

JSC_DEFINE_HOST_FUNCTION(functionCreateRuntimeArray, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSLockHolder lock(globalObject);
    RuntimeArray* array = RuntimeArray::create(globalObject, callFrame);
    return JSValue::encode(array);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateImpureGetter, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    JSValue target = callFrame->argument(0);
    JSObject* delegate = nullptr;
    if (target.isObject())
        delegate = asObject(target.asCell());
    Structure* structure = ImpureGetter::createStructure(vm, globalObject, jsNull());
    ImpureGetter* result = ImpureGetter::create(vm, structure, delegate);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateCustomGetterObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = CustomGetter::createStructure(vm, globalObject, jsNull());
    CustomGetter* result = CustomGetter::create(vm, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateDOMJITNodeObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = DOMJITNode::createStructure(vm, globalObject, DOMJITGetter::create(vm, DOMJITGetter::createStructure(vm, globalObject, jsNull())));
    DOMJITNode* result = DOMJITNode::create(vm, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateDOMJITGetterObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = DOMJITGetter::createStructure(vm, globalObject, jsNull());
    DOMJITGetter* result = DOMJITGetter::create(vm, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateDOMJITGetterNoEffectsObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = DOMJITGetterNoEffects::createStructure(vm, globalObject, jsNull());
    DOMJITGetterNoEffects* result = DOMJITGetterNoEffects::create(vm, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateDOMJITGetterComplexObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = DOMJITGetterComplex::createStructure(vm, globalObject, jsNull());
    DOMJITGetterComplex* result = DOMJITGetterComplex::create(vm, globalObject, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateDOMJITFunctionObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = DOMJITFunctionObject::createStructure(vm, globalObject, jsNull());
    DOMJITFunctionObject* result = DOMJITFunctionObject::create(vm, globalObject, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateDOMJITCheckJSCastObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = DOMJITCheckJSCastObject::createStructure(vm, globalObject, jsNull());
    DOMJITCheckJSCastObject* result = DOMJITCheckJSCastObject::create(vm, globalObject, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateDOMJITGetterBaseJSObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = DOMJITGetterBaseJSObject::createStructure(vm, globalObject, jsNull());
    DOMJITGetterBaseJSObject* result = DOMJITGetterBaseJSObject::create(vm, structure);
    return JSValue::encode(result);
}

#if ENABLE(WEBASSEMBLY)
JSC_DEFINE_HOST_FUNCTION(functionCreateWasmStreamingParser, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    return JSValue::encode(WasmStreamingParser::create(vm, globalObject));
}

JSC_DEFINE_HOST_FUNCTION(functionCreateWasmStreamingCompilerForCompile, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto [taintedness, url] = sourceTaintedOriginFromStack(vm, callFrame);
    auto source = makeSource("[wasm code]"_s, SourceOrigin(url), taintedness);

    auto callback = dynamicDowncast<JSFunction>(callFrame->argument(0));
    if (!callback)
        return throwVMTypeError(globalObject, scope, "First argument is not a JS function"_s);

    auto compiler = WasmStreamingCompiler::create(vm, globalObject, Wasm::CompilerMode::Validation, nullptr, source);
    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(compiler),
    });
    call(globalObject, callback, jsUndefined(), ArgList { args.data(), args.size() }, "You shouldn't see this..."_s);
    TRY_CLEAR_EXCEPTION(scope, { });
    compiler->streamingCompiler().finalize(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(compiler->promise());
}

JSC_DEFINE_HOST_FUNCTION(functionCreateWasmStreamingCompilerForInstantiate, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto [taintedness, url] = sourceTaintedOriginFromStack(vm, callFrame);
    auto source = makeSource("[wasm code]"_s, SourceOrigin(url), taintedness);

    auto callback = dynamicDowncast<JSFunction>(callFrame->argument(0));
    if (!callback)
        return throwVMTypeError(globalObject, scope, "First argument is not a JS function"_s);

    JSValue importArgument = callFrame->argument(1);
    JSObject* importObject = importArgument.getObject();
    if (!importArgument.isUndefined() && !importObject) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    auto compiler = WasmStreamingCompiler::create(vm, globalObject, Wasm::CompilerMode::FullCompile, importObject, source);
    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(compiler),
    });
    call(globalObject, callback, jsUndefined(), ArgList { args.data(), args.size() }, "You shouldn't see this..."_s);
    TRY_CLEAR_EXCEPTION(scope, { });
    compiler->streamingCompiler().finalize(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(compiler->promise());
}
#endif

#if ENABLE(WEBASSEMBLY_DEBUGGER)
JSC_DEFINE_HOST_FUNCTION(functionCreateWasmStreamingCompilerForInstantiateWithURL, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue urlArgument = callFrame->argument(0);
    if (!urlArgument.isString())
        return throwVMTypeError(globalObject, scope, "First argument must be a URL string"_s);
    String wasmSourceURL = urlArgument.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    auto callback = dynamicDowncast<JSFunction>(callFrame->argument(1));
    if (!callback)
        return throwVMTypeError(globalObject, scope, "Second argument is not a JS function"_s);

    JSValue importArgument = callFrame->argument(2);
    JSObject* importObject = importArgument.getObject();
    if (!importArgument.isUndefined() && !importObject) [[unlikely]]
        return throwVMTypeError(globalObject, scope);

    auto [taintedness, url] = sourceTaintedOriginFromStack(vm, callFrame);
    auto source = makeSource("[wasm code]"_s, SourceOrigin(url), taintedness);

    auto compiler = WasmStreamingCompiler::create(vm, globalObject, Wasm::CompilerMode::FullCompile, importObject, source, WTF::move(wasmSourceURL));
    auto args = WTF::toArray<EncodedJSValue>({
        JSValue::encode(compiler),
    });
    call(globalObject, callback, jsUndefined(), ArgList { args.data(), args.size() }, "You shouldn't see this..."_s);
    TRY_CLEAR_EXCEPTION(scope, { });
    compiler->streamingCompiler().finalize(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(compiler->promise());
}
#endif

JSC_DEFINE_HOST_FUNCTION(functionCreateStaticCustomAccessor, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = StaticCustomAccessor::createStructure(vm, globalObject, jsNull());
    auto* result = StaticCustomAccessor::create(vm, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateStaticCustomValue, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = StaticCustomValue::createStructure(vm, globalObject, jsNull());
    auto* result = StaticCustomValue::create(vm, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateStaticDontDeleteDontEnum, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Structure* structure = StaticDontDeleteDontEnum::createStructure(vm, globalObject, jsNull());
    auto* result = StaticDontDeleteDontEnum::create(vm, structure);
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateObjectDoingSideEffectPutWithoutCorrectSlotStatus, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);

    auto* dollarVM = dynamicDowncast<JSDollarVM>(callFrame->thisValue());
    RELEASE_ASSERT(dollarVM);
    auto* result = ObjectDoingSideEffectPutWithoutCorrectSlotStatus::create(vm, dollarVM->objectDoingSideEffectPutWithoutCorrectSlotStatusStructure());
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateEmptyFunctionWithName, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    const String name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    RELEASE_AND_RETURN(scope, JSValue::encode(JSFunction::create(vm, globalObject, 1, name, functionCreateEmptyFunctionWithName, ImplementationVisibility::Public)));
}

JSC_DEFINE_HOST_FUNCTION(functionSetImpureGetterDelegate, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue base = callFrame->argument(0);
    if (!base.isObject())
        return JSValue::encode(jsUndefined());
    JSValue delegate = callFrame->argument(1);
    if (!delegate.isObject())
        return JSValue::encode(jsUndefined());
    ImpureGetter* impureGetter = dynamicDowncast<ImpureGetter>(asObject(base.asCell()));
    if (!impureGetter) [[unlikely]] {
        throwTypeError(globalObject, scope, "argument is not an ImpureGetter"_s);
        return encodedJSValue();
    }
    impureGetter->setDelegate(vm, asObject(delegate.asCell()));
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCreateBuiltin, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1 || !callFrame->argument(0).isString())
        return JSValue::encode(jsUndefined());

    auto functionText = asString(callFrame->argument(0))->value(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    ImplementationVisibility visibility = ImplementationVisibility::Public;
    if (callFrame->argumentCount() >= 2 && callFrame->argument(1).isString()) {
        String visibilityString { asString(callFrame->argument(1))->value(globalObject)->get() };
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        if (visibilityString == "private"_s)
            visibility = ImplementationVisibility::Private;
    }

    SourceCode source = makeSource(functionText->get(), { }, SourceTaintedOrigin::Untainted);
    JSFunction* func = JSFunction::create(vm, globalObject, createBuiltinExecutable(vm, source, Identifier::fromString(vm, "foo"_s), visibility, ConstructorKind::None, ConstructAbility::CannotConstruct, InlineAttribute::None)->link(vm, nullptr, source, nullptr), globalObject);

    return JSValue::encode(func);
}

JSC_DEFINE_HOST_FUNCTION(functionRunTaintedString, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1 || !callFrame->argument(0).isString())
        return JSValue::encode(jsUndefined());

    auto functionText = asString(callFrame->argument(0))->value(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    SourceCode source = makeSource(functionText->get(), { }, SourceTaintedOrigin::KnownTainted);
    NakedPtr<Exception> error;
    JSValue result = evaluate(globalObject, source, JSValue(), error);

    if (error)
        return throwVMException(globalObject, scope, error.get());

    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionGetPrivateProperty, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 2 || !callFrame->argument(1).isString())
        return encodedJSUndefined();

    auto str = asString(callFrame->argument(1))->value(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());

    SymbolImpl* symbol = vm.lookUpPrivateName(str->get());
    if (!symbol)
        return throwVMError(globalObject, scope, "Unknown private name."_s);

    RELEASE_AND_RETURN(scope, JSValue::encode(callFrame->argument(0).get(globalObject, symbol)));
}

JSC_DEFINE_HOST_FUNCTION(functionCreateRoot, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    return JSValue::encode(Root::create(vm, globalObject));
}

JSC_DEFINE_HOST_FUNCTION(functionCreateElement, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    Root* root = dynamicDowncast<Root>(callFrame->argument(0));
    if (!root)
        return JSValue::encode(throwException(globalObject, scope, createError(globalObject, "Cannot create Element without a Root."_s)));
    return JSValue::encode(Element::create(vm, globalObject, root));
}

JSC_DEFINE_HOST_FUNCTION(functionGetElement, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    Root* root = dynamicDowncast<Root>(callFrame->argument(0));
    if (!root)
        return JSValue::encode(jsUndefined());
    Element* result = root->element();
    return JSValue::encode(result ? result : jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCreateSimpleObject, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    return JSValue::encode(SimpleObject::create(vm, globalObject));
}

JSC_DEFINE_HOST_FUNCTION(functionGetHiddenValue, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    SimpleObject* simpleObject = dynamicDowncast<SimpleObject>(callFrame->argument(0));
    if (!simpleObject) [[unlikely]] {
        throwTypeError(globalObject, scope, "Invalid use of getHiddenValue test function"_s);
        return encodedJSValue();
    }
    return JSValue::encode(simpleObject->hiddenValue());
}

JSC_DEFINE_HOST_FUNCTION(functionSetHiddenValue, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSLockHolder lock(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);

    SimpleObject* simpleObject = dynamicDowncast<SimpleObject>(callFrame->argument(0));
    if (!simpleObject) [[unlikely]] {
        throwTypeError(globalObject, scope, "Invalid use of setHiddenValue test function"_s);
        return encodedJSValue();
    }
    JSValue value = callFrame->argument(1);
    simpleObject->setHiddenValue(vm, value);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionShadowChickenFunctionsOnStack, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    DeferTermination deferScope(vm);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (auto* shadowChicken = vm.shadowChicken()) {
        scope.release();
        return JSValue::encode(shadowChicken->functionsOnStack(globalObject, callFrame));
    }

    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });
    StackVisitor::visit(callFrame, vm, [&] (StackVisitor& visitor) -> IterationStatus {
        DollarVMAssertScope assertScope;
        if (visitor->isInlinedDFGFrame())
            return IterationStatus::Continue;
        if (visitor->isNativeCalleeFrame())
            return IterationStatus::Continue;
        result->push(globalObject, uncheckedDowncast<JSObject>(visitor->callee().asCell()));
        scope.releaseAssertNoException(); // This function is only called from tests.
        return IterationStatus::Continue;
    });
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionSetGlobalConstRedeclarationShouldNotThrow, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    vm.setGlobalConstRedeclarationShouldThrow(false);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionFindTypeForExpression, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    RELEASE_ASSERT(vm.typeProfiler());
    vm.typeProfilerLog()->processLogEntries(vm, "jsc Testing API: functionFindTypeForExpression"_s);

    JSValue functionValue = callFrame->argument(0);
    RELEASE_ASSERT(functionValue.isCallable());
    FunctionExecutable* executable = (dynamicDowncast<JSFunction>(functionValue.asCell()->getObject()))->jsExecutable();

    RELEASE_ASSERT(callFrame->argument(1).isString());
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto substring = asString(callFrame->argument(1))->value(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    String sourceCodeText = executable->source().view().toString();
    size_t index = sourceCodeText.find(substring);
    unsigned startOffset = executable->source().startOffset();
    if (index == notFound || index > std::numeric_limits<unsigned>::max() - startOffset)
        return JSValue::encode(jsNull());
    unsigned offset = static_cast<unsigned>(index) + startOffset;

    String jsonString = vm.typeProfiler()->typeInformationForExpressionAtOffset(TypeProfilerSearchDescriptorNormal, offset, executable->sourceID(), vm);
    JSValue result = JSONParse(globalObject, jsonString);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionReturnTypeFor, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    RELEASE_ASSERT(vm.typeProfiler());
    vm.typeProfilerLog()->processLogEntries(vm, "jsc Testing API: functionReturnTypeFor"_s);

    JSValue functionValue = callFrame->argument(0);
    RELEASE_ASSERT(functionValue.isCallable());
    FunctionExecutable* executable = (dynamicDowncast<JSFunction>(functionValue.asCell()->getObject()))->jsExecutable();

    unsigned offset = executable->functionStart();
    String jsonString = vm.typeProfiler()->typeInformationForExpressionAtOffset(TypeProfilerSearchDescriptorFunctionReturn, offset, executable->sourceID(), vm);
    return JSValue::encode(JSONParse(globalObject, jsonString));
}

JSC_DEFINE_HOST_FUNCTION(functionFlattenDictionaryObject, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    JSValue value = callFrame->argument(0);
    if (value.isObject() && value.getObject()->structure()->isDictionary())
        value.getObject()->flattenDictionaryObject(vm);
    return encodedJSUndefined();
}

JSC_DEFINE_HOST_FUNCTION(functionDumpBasicBlockExecutionRanges, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    RELEASE_ASSERT(vm.controlFlowProfiler());
    vm.controlFlowProfiler()->dumpData();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionHasBasicBlockExecuted, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    RELEASE_ASSERT(vm.controlFlowProfiler());

    JSValue functionValue = callFrame->argument(0);
    RELEASE_ASSERT(functionValue.isCallable());
    FunctionExecutable* executable = (dynamicDowncast<JSFunction>(functionValue.asCell()->getObject()))->jsExecutable();

    RELEASE_ASSERT(callFrame->argument(1).isString());
    auto substring = asString(callFrame->argument(1))->value(globalObject);
    String sourceCodeText = executable->source().view().toString();
    RELEASE_ASSERT(sourceCodeText.contains(substring));
    int offset = sourceCodeText.find(substring) + executable->source().startOffset();
    
    bool hasExecuted = vm.controlFlowProfiler()->hasBasicBlockAtTextOffsetBeenExecuted(offset, executable->sourceID(), vm);
    return JSValue::encode(jsBoolean(hasExecuted));
}

JSC_DEFINE_HOST_FUNCTION(functionBasicBlockExecutionCount, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    RELEASE_ASSERT(vm.controlFlowProfiler());

    JSValue functionValue = callFrame->argument(0);
    RELEASE_ASSERT(functionValue.isCallable());
    FunctionExecutable* executable = (dynamicDowncast<JSFunction>(functionValue.asCell()->getObject()))->jsExecutable();

    RELEASE_ASSERT(callFrame->argument(1).isString());
    auto substring = asString(callFrame->argument(1))->value(globalObject);
    String sourceCodeText = executable->source().view().toString();
    RELEASE_ASSERT(sourceCodeText.contains(substring));
    int offset = sourceCodeText.find(substring) + executable->source().startOffset();
    
    size_t executionCount = vm.controlFlowProfiler()->basicBlockExecutionCountAtTextOffset(offset, executable->sourceID(), vm);
    return JSValue::encode(JSValue(executionCount));
}

class DoNothingDebugger final : public Debugger {
    WTF_MAKE_NONCOPYABLE(DoNothingDebugger);
    WTF_MAKE_TZONE_ALLOCATED(DoNothingDebugger);
public:
    DoNothingDebugger(VM& vm)
        : Debugger(vm)
    {
        DollarVMAssertScope assertScope;
        setSuppressAllPauses(true);
    }

private:
    void sourceParsed(JSGlobalObject*, SourceProvider*, int, const WTF::String&) final
    {
        DollarVMAssertScope assertScope;
    }

#if ENABLE(WEBASSEMBLY)
    void sourceParsed(JSGlobalObject*, JSWebAssemblyModule*) final
    {
        DollarVMAssertScope assertScope;
    }
#endif
};

WTF_MAKE_TZONE_ALLOCATED_IMPL(DoNothingDebugger);

static EncodedJSValue changeDebuggerModeWhenIdle(JSGlobalObject* globalObject, OptionSet<CodeGenerationMode> codeGenerationMode)
{
    DollarVMAssertScope assertScope;

    bool debuggerRequested = codeGenerationMode.contains(CodeGenerationMode::Debugger);
    if (debuggerRequested == globalObject->hasDebugger())
        return JSValue::encode(jsUndefined());

    VM* vm = &globalObject->vm();
    vm->whenIdle([=] () {
        DollarVMAssertScope assertScope;
        if (debuggerRequested) {
            Debugger* debugger = new DoNothingDebugger(globalObject->vm());
            globalObject->setDebugger(debugger);
            debugger->activateBreakpoints(); // Also deletes all code.
        } else {
            Debugger* debugger = globalObject->debugger();
            debugger->deactivateBreakpoints(); // Also deletes all code.
            globalObject->setDebugger(nullptr);
            delete debugger;
        }
    });
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionEnableDebuggerModeWhenIdle, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return changeDebuggerModeWhenIdle(globalObject, { CodeGenerationMode::Debugger });
}

JSC_DEFINE_HOST_FUNCTION(functionDisableDebuggerModeWhenIdle, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return changeDebuggerModeWhenIdle(globalObject, { });
}

JSC_DEFINE_HOST_FUNCTION(functionDeleteAllCodeWhenIdle, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM* vm = &globalObject->vm();
    vm->whenIdle([=] () {
        DollarVMAssertScope assertScope;
        vm->deleteAllCode(PreventCollectionAndDeleteAllCode);
    });
    return JSValue::encode(jsUndefined());
}

// shrinkFootprintWhenIdle(keepCodeThatNeedsParsing = true, keepCodeInUse = false): the embedder's deep-idle step, without
// the collection, once this call has returned to the event loop.
JSC_DEFINE_HOST_FUNCTION(functionShrinkFootprintWhenIdle, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM* vm = &globalObject->vm();
    OptionSet<VM::ShrinkFootprint> mode { VM::ShrinkFootprint::LeaveCollectionToCaller };
    if (!callFrame->argumentCount() || callFrame->argument(0).toBoolean(globalObject))
        mode.add(VM::ShrinkFootprint::KeepCodeThatNeedsParsing);
    if (callFrame->argument(1).toBoolean(globalObject))
        mode.add(VM::ShrinkFootprint::KeepCodeInUse);
    vm->shrinkFootprintWhenIdle(mode);
    return JSValue::encode(jsUndefined());
}

// isGeneratorBodyCodeInBytecodeCache(generator): whether the unlinked code of the function that a generator or an async
// generator resumes in has been returned to the bytecode cache it was decoded from; undefined for anything else. (The
// object behind an async function's activation cannot be reached from script.)
JSC_DEFINE_HOST_FUNCTION(functionIsGeneratorBodyCodeInBytecodeCache, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSValue next = jsUndefined();
    if (auto* generator = dynamicDowncast<JSGenerator>(callFrame->argument(0)))
        next = generator->internalField(JSGenerator::Field::Next).get();
    else if (auto* asyncGenerator = dynamicDowncast<JSAsyncGenerator>(callFrame->argument(0)))
        next = asyncGenerator->internalField(JSAsyncGenerator::Field::Next).get();
    auto* function = dynamicDowncast<JSFunction>(next);
    if (!function || function->isHostOrBuiltinFunction())
        return JSValue::encode(jsUndefined());
    return JSValue::encode(jsBoolean(function->jsExecutable()->unlinkedExecutable()->isCached()));
}

// returnCodeToBytecodeCacheWhenIdle(onlyWithoutLinkedCode = false): Heap::deleteAllUnlinkedCodeBlocks for the code that can
// be decoded again from a persistent bytecode cache and nothing else, the way an embedder can call it directly: linked
// code stays, and so do the compiler threads' plans until the call itself finishes them.
JSC_DEFINE_HOST_FUNCTION(functionReturnCodeToBytecodeCacheWhenIdle, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM* vm = &globalObject->vm();
    OptionSet<UnlinkedCodeToDelete> which { UnlinkedCodeToDelete::RecoverableFromCache };
    if (callFrame->argument(0).toBoolean(globalObject))
        which.add(UnlinkedCodeToDelete::OnlyWithoutLinkedCode);
    vm->whenIdle([=] () {
        vm->heap.deleteAllUnlinkedCodeBlocks(PreventCollectionAndDeleteAllCode, which);
    });
    return JSValue::encode(jsUndefined());
}

// { blocks, blocksWithDecommittedPages, decommittedPages, pagesPerBlock, blockSize }
JSC_DEFINE_HOST_FUNCTION(functionMarkedBlockStatistics, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    unsigned blocks = 0;
    unsigned blocksWithDecommittedPages = 0;
    unsigned decommittedPages = 0;
    vm.heap.objectSpace().forEachBlock([&](MarkedBlock::Handle* handle) {
        blocks++;
        if (unsigned count = handle->numberOfDecommittedPages()) {
            blocksWithDecommittedPages++;
            decommittedPages += count;
        }
    });
    JSObject* result = constructEmptyObject(globalObject);
    result->putDirect(vm, Identifier::fromString(vm, "blocks"_s), jsNumber(blocks));
    result->putDirect(vm, Identifier::fromString(vm, "blocksWithDecommittedPages"_s), jsNumber(blocksWithDecommittedPages));
    result->putDirect(vm, Identifier::fromString(vm, "decommittedPages"_s), jsNumber(decommittedPages));
    result->putDirect(vm, Identifier::fromString(vm, "pagesPerBlock"_s), jsNumber(static_cast<unsigned>(MarkedBlock::blockSize / WTF::pageSize())));
    result->putDirect(vm, Identifier::fromString(vm, "blockSize"_s), jsNumber(static_cast<unsigned>(MarkedBlock::blockSize)));
    return JSValue::encode(result);
}

// What poisonDecommittedMarkedBlockPages left in some decommitted page: "asan", "pattern" or "none". Does not read a poisoned byte.
JSC_DEFINE_HOST_FUNCTION(functionDecommittedMarkedBlockPagePoison, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    ASCIILiteral result = "none"_s;
    size_t pageSize = WTF::pageSize();
    vm.heap.objectSpace().forEachBlock([&](MarkedBlock::Handle* handle) {
        if (!handle->numberOfDecommittedPages())
            return;
        auto* base = std::bit_cast<uint8_t*>(&handle->block());
        for (size_t offset = pageSize; offset < MarkedBlock::blockSize; offset += pageSize) {
#if ASAN_ENABLED
            if (__asan_address_is_poisoned(base + offset))
                result = "asan"_s;
#else
            bool isPattern = true;
            for (size_t i = 0; i < 64; ++i)
                isPattern &= base[offset + i] == 0xbd;
            if (isPattern)
                result = "pattern"_s;
#endif
        }
    });
    return JSValue::encode(jsNontrivialString(vm, String(result).impl()));
}

#if USE(BUN_JSC_ADDITIONS)
// The storage of holder.target. Does not leave a pointer to the target itself in its caller's frame.
static NEVER_INLINE Butterfly* storageOfTargetOf(VM& vm, JSObject* holder)
{
    JSValue target = holder->getDirect(vm, Identifier::fromString(vm, "target"_s));
    return target.isObject() ? asObject(target)->butterfly() : nullptr;
}

// evacuateAuxiliaryBlocks(maximumOccupancy = 1, holder = undefined): Heap::evacuateSparseAuxiliaryBlocks, with JS on the stack.
// With a holder, this frame keeps a pointer to the storage of holder.target (and nothing else of the target) across the
// evacuation; heldStorageStayed says whether that is still the target's storage afterwards.
JSC_DEFINE_HOST_FUNCTION(functionEvacuateAuxiliaryBlocks, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    double maximumOccupancy = callFrame->argument(0).isUndefined() ? 1 : callFrame->argument(0).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    JSObject* holder = callFrame->argument(1).getObject();
    Butterfly* heldStorage = holder ? storageOfTargetOf(vm, holder) : nullptr;

    auto evacuation = vm.heap.evacuateSparseAuxiliaryBlocks(maximumOccupancy);

    JSObject* result = constructEmptyObject(globalObject);
    if (evacuation.skipped)
        result->putDirect(vm, Identifier::fromString(vm, "skipped"_s), jsNontrivialString(vm, String(evacuation.skipped).impl()));
    result->putDirect(vm, Identifier::fromString(vm, "candidateBlocks"_s), jsNumber(evacuation.candidateBlocks));
    result->putDirect(vm, Identifier::fromString(vm, "evacuatedBlocks"_s), jsNumber(evacuation.evacuatedBlocks));
    result->putDirect(vm, Identifier::fromString(vm, "movedCells"_s), jsNumber(evacuation.movedCells));
    result->putDirect(vm, Identifier::fromString(vm, "movedBytes"_s), jsNumber(evacuation.movedBytes));
    result->putDirect(vm, Identifier::fromString(vm, "pinnedCells"_s), jsNumber(evacuation.pinnedCells));
    result->putDirect(vm, Identifier::fromString(vm, "cellsWithoutSingleOwner"_s), jsNumber(evacuation.cellsWithoutSingleOwner));
    result->putDirect(vm, Identifier::fromString(vm, "milliseconds"_s), jsNumber(evacuation.duration.milliseconds()));
    if (heldStorage)
        result->putDirect(vm, Identifier::fromString(vm, "heldStorageStayed"_s), jsBoolean(storageOfTargetOf(vm, holder) == heldStorage));
    return JSValue::encode(result);
}
#endif

JSC_DEFINE_HOST_FUNCTION(functionGlobalObjectCount, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(globalObject->vm().heap.globalObjectCount()));
}

// $vm.createModuleLoader(bindings?, sharing?): another module loader for this global object,
// as { loader }. With `bindings`, the loader's modules see that object's own enumerable
// properties as variables of a lexical environment between them and the global scope. With
// `sharing` (an earlier result made with the same property names), that environment reuses
// the symbol table of sharing.loader's, so the two loaders' modules share executables.
static JSModuleLoader* moduleLoaderFromHolder(VM& vm, JSValue value)
{
    JSObject* holder = value.getObject();
    JSValue loader = holder ? holder->getDirect(vm, Identifier::fromString(vm, "loader"_s)) : JSValue();
    return loader ? dynamicDowncast<JSModuleLoader>(loader) : nullptr;
}

JSC_DEFINE_HOST_FUNCTION(functionCreateModuleLoader, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSScope* moduleScope = globalObject->globalLexicalEnvironment();
    if (JSObject* bindings = callFrame->argument(0).getObject()) {
        PropertyNameArrayBuilder names(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
        bindings->methodTable()->getOwnPropertyNames(bindings, globalObject, names, DontEnumPropertiesMode::Exclude);
        RETURN_IF_EXCEPTION(scope, {});
        SymbolTable* symbolTable = nullptr;
        if (!callFrame->argument(1).isUndefined()) {
            JSModuleLoader* sharing = moduleLoaderFromHolder(vm, callFrame->argument(1));
            auto* sharingScope = sharing ? dynamicDowncast<JSLexicalEnvironment>(sharing->moduleScope()) : nullptr;
            if (!sharingScope || sharingScope->symbolTable()->scopeSize() != names.size())
                return throwVMTypeError(globalObject, scope, "expected the result of $vm.createModuleLoader() with the same bindings"_s);
            symbolTable = sharingScope->symbolTable();
            for (auto& name : names) {
                if (!symbolTable->contains(NoLockingNecessary, name.impl()))
                    return throwVMTypeError(globalObject, scope, "expected the result of $vm.createModuleLoader() with the same bindings"_s);
            }
        } else {
            symbolTable = SymbolTable::create(vm);
            for (auto& name : names)
                symbolTable->add(NoLockingNecessary, name.impl(), SymbolTableEntry(VarOffset(symbolTable->takeNextScopeOffset(NoLockingNecessary))));
        }
        JSLexicalEnvironment* environment = JSLexicalEnvironment::create(vm, globalObject, moduleScope, symbolTable, jsUndefined());
        for (auto& name : names) {
            JSValue value = bindings->get(globalObject, name);
            RETURN_IF_EXCEPTION(scope, {});
            environment->variableAt(symbolTable->get(name.impl()).scopeOffset()).set(vm, environment, value);
        }
        moduleScope = environment;
    }
    JSModuleLoader* loader = JSModuleLoader::create(globalObject, vm, moduleScope);
    JSObject* result = constructEmptyObject(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    result->putDirect(vm, Identifier::fromString(vm, "loader"_s), loader);
    return JSValue::encode(result);
}

// $vm.moduleLoaderImport({ loader }, specifier): import(specifier) through that loader, relative to the caller.
JSC_DEFINE_HOST_FUNCTION(functionModuleLoaderImport, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSModuleLoader* loader = moduleLoaderFromHolder(vm, callFrame->argument(0));
    if (!loader)
        return throwVMTypeError(globalObject, scope, "expected the result of $vm.createModuleLoader()"_s);
    JSString* specifier = callFrame->argument(1).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(loader->importModule(globalObject, specifier, jsUndefined(), callFrame->callerSourceOrigin(vm))));
}

JSC_DEFINE_HOST_FUNCTION(functionGlobalObjectForObject, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSValue value = callFrame->argument(0);
    RELEASE_ASSERT(value.isObject());
    JSGlobalObject* result = uncheckedDowncast<JSObject>(value)->realmMayBeNull();
    if (!result)
        return JSValue::encode(jsUndefined());
    return JSValue::encode(result->globalThis());
}

#if USE(BUN_JSC_ADDITIONS)
// The embedder's AsyncLocalStorage frame slot (JSGlobalObject::m_asyncContextData
// field 0), which promise reactions and async continuations capture and restore.
JSC_DEFINE_HOST_FUNCTION(functionAsyncContext, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(globalObject->m_asyncContextData.get()->getInternalField(0));
}

JSC_DEFINE_HOST_FUNCTION(functionSetAsyncContext, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    globalObject->vm().setAsyncContextTrackingEnabled();
    globalObject->m_asyncContextData.get()->putInternalField(globalObject->vm(), 0, callFrame->argument(0));
    return JSValue::encode(jsUndefined());
}

// Whether a name of a builtin was looked up since the process began: BuiltinNames fills its set and its map at the first lookup.
JSC_DEFINE_HOST_FUNCTION(functionHasFilledSetsOfBuiltinNames, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(BuiltinNames::singleton().hasFilledSets()));
}
#endif

JSC_DEFINE_HOST_FUNCTION(functionGetGetterSetter, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue value = callFrame->argument(0);
    if (!value.isObject())
        return JSValue::encode(jsUndefined());

    JSValue property = callFrame->argument(1);
    if (!property.isString())
        return JSValue::encode(jsUndefined());

    auto propertyName = asString(property)->toIdentifier(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    PropertySlot slot(value, PropertySlot::InternalMethodType::VMInquiry, &vm);
    value.getPropertySlot(globalObject, propertyName, slot);
    RETURN_IF_EXCEPTION(scope, { });

    JSValue result;
    if (slot.isCacheableGetter())
        result = slot.getterSetter();
    else
        result = jsNull();

    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionLoadGetterFromGetterSetter, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    GetterSetter* getterSetter = dynamicDowncast<GetterSetter>(callFrame->argument(0));
    if (!getterSetter) [[unlikely]] {
        throwTypeError(globalObject, scope, "Invalid use of loadGetterFromGetterSetter test function: argument is not a GetterSetter"_s);
        return encodedJSValue();
    }

    JSObject* getter = getterSetter->getter();
    RELEASE_ASSERT(getter);
    return JSValue::encode(getter);
}

JSC_DEFINE_HOST_FUNCTION(functionCreateCustomTestGetterSetter, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    return JSValue::encode(JSTestCustomGetterSetter::create(vm, globalObject, JSTestCustomGetterSetter::createStructure(vm, globalObject)));
}

JSC_DEFINE_HOST_FUNCTION(functionCreateCustomTestGetterSetterWithSharedStructure, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto* dollarVM = dynamicDowncast<JSDollarVM>(callFrame->thisValue());
    RELEASE_ASSERT(dollarVM);
    return JSValue::encode(JSTestCustomGetterSetter::create(vm, globalObject, dollarVM->testCustomGetterSetterStructure()));
}

// Usage: $vm.installPropertyInlineCacheClearingWatchpointWithDeadOwner(proto, "propertyName", sibling) Creates a
//
// PolymorphicAccessJITStubRoutine with an AdaptiveValuePropertyInlineCacheClearingWatchpoint installed on
// proto's Structure for the given Equivalence property condition, then simulates the dead-owner
// state while it transitions sibling, which shares proto's Structure, to fire the watchpoint.
JSC_DEFINE_HOST_FUNCTION(functionInstallPropertyInlineCacheClearingWatchpointWithDeadOwner, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
#if ENABLE(JIT)
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    JSObject* proto = dynamicDowncast<JSObject>(callFrame->argument(0));
    RELEASE_ASSERT(proto);
    JSString* propNameStr = dynamicDowncast<JSString>(callFrame->argument(1));
    RELEASE_ASSERT(propNameStr);
    JSObject* sibling = dynamicDowncast<JSObject>(callFrame->argument(2));
    RELEASE_ASSERT(sibling);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto propertyName = propNameStr->toIdentifier(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    Structure* structure = proto->structure();
    RELEASE_ASSERT(sibling->structure() == structure);
    PropertyOffset offset = structure->get(vm, propertyName);
    RELEASE_ASSERT(isValidOffset(offset));
    JSValue value = proto->getDirect(offset);
    RELEASE_ASSERT(value.isCell() && value.asCell()->type() == CustomGetterSetterType);

    // Create Equivalence ObjectPropertyCondition: "property on proto equals value".
    ObjectPropertyCondition condition = ObjectPropertyCondition::equivalence(
        vm, proto, proto, propertyName.impl(), value);
    RELEASE_ASSERT(condition);
    RELEASE_ASSERT(condition.kind() == PropertyCondition::Equivalence);

    // Create a PolymorphicAccessJITStubRoutine.
    // Use isCodeImmutable=true so JITStubRoutineSet::add doesn't read the (empty) code address.
    MacroAssemblerCodeRef<JITStubRoutinePtrTag> emptyCode;
    Ref<PolymorphicAccessJITStubRoutine> stub = adoptRef(*new PolymorphicAccessJITStubRoutine(
        JITStubRoutine::Type::PolymorphicAccessJITStubRoutineType, emptyCode, vm,
        FixedVector<Ref<AccessCase>> { }, FixedVector<StructureID> { }, proto, true));
    stub->makeGCAware(vm);

    // Install the AdaptiveValuePropertyInlineCacheClearingWatchpoint on proto's Structure.
    // Must start watching property replacements first (as the IC does).
    structure->startWatchingPropertyForReplacements(vm, offset);
    auto& watchpointVariant = *stub->watchpoints().add(
        WTF::InPlaceType<AdaptiveValuePropertyInlineCacheClearingWatchpoint>,
        stub.ptr(), condition, stub->watchpointSet());
    auto& adaptiveWp = std::get<AdaptiveValuePropertyInlineCacheClearingWatchpoint>(watchpointVariant);
    adaptiveWp.install(vm);

    // Store the stub on $vm and set the owner as dead, simulating the window
    // between GC marking-end and CodeBlock sweep.
    JSDollarVMHelper::setOwnerIsDead(stub.get());
    auto* dollarVM = dynamicDowncast<JSDollarVM>(callFrame->thisValue());
    RELEASE_ASSERT(dollarVM);
    dollarVM->m_testStubRoutine = WTF::move(stub);

    // Scribble proto's cell header to simulate a swept dead cell. proto is live, so no collection may see it scribbled.
    PreventCollectionScope preventCollectionScope(vm.heap);
    DeferGC deferGC(vm);
    static_assert(sizeof(JSCell) == sizeof(uint64_t));
    auto* header = std::bit_cast<uint64_t*>(proto);
    uint64_t savedHeader = *header;
    scribble(proto, sizeof(JSCell));
    sibling->putDirect(vm, Identifier::fromString(vm, "triggerTransition"_s), jsBoolean(true));
    *header = savedHeader;

    return JSValue::encode(jsUndefined());
#else
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsUndefined());
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionDeltaBetweenButterflies, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSObject* a = dynamicDowncast<JSObject>(callFrame->argument(0));
    JSObject* b = dynamicDowncast<JSObject>(callFrame->argument(1));
    if (!a || !b)
        return JSValue::encode(jsNumber(PNaN));

    ptrdiff_t delta = std::bit_cast<char*>(a->butterfly()) - std::bit_cast<char*>(b->butterfly());
    if (delta < 0)
        return JSValue::encode(jsNumber(PNaN));
    if (delta > std::numeric_limits<int32_t>::max())
        return JSValue::encode(jsNumber(PNaN));
    return JSValue::encode(jsNumber(static_cast<int32_t>(delta)));
}

JSC_DEFINE_HOST_FUNCTION(functionMaxPropertyOffset, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(maxPropertyOffset));
}

JSC_DEFINE_HOST_FUNCTION(functionPropertyOffsetByteDisplacement, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    int32_t offset = callFrame->argument(0).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, encodedJSValue());
    if (offset < 0)
        return JSValue::encode(jsNumber(PNaN));
    return JSValue::encode(jsNumber(static_cast<double>(byteOffsetRelativeToBase(offset))));
}

JSC_DEFINE_HOST_FUNCTION(functionAssertPropertyOffsetBoundIsEnforced, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    // Expected to crash.
    Structure* structure = JSFinalObject::createStructure(vm, globalObject, jsNull(), JSFinalObject::defaultInlineCapacity);
    structure->setMaxOffset(vm, maxPropertyOffset + 1);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCurrentCPUTime, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(CPUTime::forCurrentThread().value()));
}

JSC_DEFINE_HOST_FUNCTION(functionTotalGCTime, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    return JSValue::encode(jsNumber(vm.heap.totalGCTime().seconds()));
}

JSC_DEFINE_HOST_FUNCTION(functionHelperThreadPoolStatistics, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    auto statistics = HelperThreadPool::singleton().statistics();
    auto put = [&](JSObject* object, ASCIILiteral name, double value) {
        object->putDirect(vm, Identifier::fromString(vm, name), jsNumber(value));
    };
    JSObject* result = constructEmptyObject(globalObject);
    put(result, "capacity"_s, statistics.capacity);
    put(result, "maxThreads"_s, statistics.maxThreads);
    put(result, "liveThreads"_s, statistics.liveThreads);
    put(result, "peakLiveThreads"_s, statistics.peakLiveThreads);
    put(result, "running"_s, statistics.running);
    put(result, "blocked"_s, statistics.blocked);
    put(result, "blockingEvents"_s, statistics.blockingEvents);
    put(result, "enteredVMs"_s, statistics.enteredVMs);
    // Bun: whether this build keeps that count at all, for the test of it.
    result->putDirect(vm, Identifier::fromString(vm, "countsEnteredVMs"_s), jsBoolean(HelperThreadPool::countsEnteredVMs));
    for (unsigned i = 0; i < numberOfHelperThreadClasses; ++i) {
        auto& classStatistics = statistics.classes[i];
        JSObject* classResult = constructEmptyObject(globalObject);
        put(classResult, "running"_s, classStatistics.running);
        put(classResult, "demand"_s, classStatistics.demand);
        put(classResult, "peakRunning"_s, classStatistics.peakRunning);
        put(classResult, "tasks"_s, classStatistics.tasks);
        put(classResult, "tasksWithNoWork"_s, classStatistics.tasksWithNoWork);
        put(classResult, "migrations"_s, classStatistics.migrations);
        result->putDirect(vm, Identifier::fromString(vm, helperThreadClassName(static_cast<HelperThreadClass>(i))), classResult);
    }
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionWarmUpMarkedBlocksAreEnabled, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(warmUpMarkedBlocksAreEnabledForTesting()));
}

JSC_DEFINE_HOST_FUNCTION(functionWarmUpMarkedBlockCount, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(warmUpMarkedBlockCountForTesting()));
}

JSC_DEFINE_HOST_FUNCTION(functionSetWarmUpMarkedBlockAllocationShouldFail, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    setWarmUpMarkedBlockAllocationShouldFailForTesting(callFrame->argument(0).toBoolean(globalObject));
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionParseCount, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(globalParseCount.load()));
}

JSC_DEFINE_HOST_FUNCTION(functionIsWasmSupported, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Wasm::isSupported()));
}

#if ENABLE(WEBASSEMBLY_BBQJIT) || ENABLE(WEBASSEMBLY_OMGJIT)
// Bun: not the address, which a new callee can reuse (wasm/stress/ipint-prologue-osr-retired-bbq-callee.js).
static uintptr_t wasmCalleeID(Wasm::Callee& callee)
{
    DollarVMAssertScope assertScope;
    static Lock lock;
    static uintptr_t lastID;
    static NeverDestroyed<HashMap<const void*, std::pair<ThreadSafeWeakPtr<Wasm::Callee>, uintptr_t>>> ids;

    Locker locker { lock };
    auto& [owner, id] = ids->add(&callee, std::pair<ThreadSafeWeakPtr<Wasm::Callee>, uintptr_t> { }).iterator->value;
    if (!owner.get()) {
        owner = callee;
        id = ++lastID;
    }
    return id;
}
#endif

// Returns the BBQ and OMG callees currently installed for an exported wasm function, as opaque
// IDs, with 0 meaning "that tier is not installed". Only equality is meaningful: comparing IDs
// tells you whether a tier has been published, and whether it is still the same callee as
// before. This lets a test wait for a specific tier-up to actually land instead of sleeping for
// an arbitrary amount of time and hoping the concurrent compile finished.
// The third element is true when the BBQ callee has been retired by releaseBBQCallee() but is
// not destroyed yet, which is the state a test needs to observe to know a re-tier is possible.
// Usage: [bbqID, omgID, bbqIsRetired] = $vm.wasmCalleeIDs(instance.exports.foo)
JSC_DEFINE_HOST_FUNCTION(functionWasmCalleeIDs, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
#if ENABLE(WEBASSEMBLY)
    auto* function = dynamicDowncast<WebAssemblyFunctionBase>(callFrame->argument(0));
    if (!function)
        return throwVMTypeError(globalObject, scope, "Expected an exported WebAssembly function"_s);

    auto* instance = function->instance();
    RefPtr calleeGroup = instance ? instance->calleeGroup() : nullptr;
    if (!calleeGroup)
        return throwVMTypeError(globalObject, scope, "Exported function has no callee group yet"_s);

    auto* wasmCallee = static_cast<Wasm::Callee*>(function->boxedCallee().asNativeCallee());
    auto functionIndex = calleeGroup->toCodeIndex(wasmCallee->index());
    UNUSED_VARIABLE(functionIndex);

    uintptr_t bbqID = 0;
    uintptr_t omgID = 0;
    bool bbqIsRetired = false;
    {
        Locker locker { calleeGroup->m_lock };
#if ENABLE(WEBASSEMBLY_BBQJIT)
        if (RefPtr bbqCallee = calleeGroup->bbqCallee(locker, functionIndex)) {
            bbqID = wasmCalleeID(*bbqCallee);
            // Indeterminate means the callee group only holds a weak reference to it, i.e. it has
            // been retired but has not been destroyed yet.
            bbqIsRetired = calleeGroup->calleeIsReferenced(locker, bbqCallee.get()) == TriState::Indeterminate;
        }
#endif
#if ENABLE(WEBASSEMBLY_OMGJIT)
        if (RefPtr omgCallee = calleeGroup->tryGetOMGCalleeConcurrently(functionIndex))
            omgID = wasmCalleeID(*omgCallee);
#endif
    }

    JSArray* result = constructEmptyArray(globalObject, nullptr, 3);
    RETURN_IF_EXCEPTION(scope, { });
    result->putDirectIndex(globalObject, 0, jsNumber(static_cast<double>(bbqID)));
    RETURN_IF_EXCEPTION(scope, { });
    result->putDirectIndex(globalObject, 1, jsNumber(static_cast<double>(omgID)));
    RETURN_IF_EXCEPTION(scope, { });
    result->putDirectIndex(globalObject, 2, jsBoolean(bbqIsRetired));
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(result);
#else
    UNUSED_PARAM(callFrame);
    return throwVMTypeError(globalObject, scope, "WebAssembly is not enabled"_s);
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionWasmCanonicalTypeCount, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if ENABLE(WEBASSEMBLY)
    return JSValue::encode(jsNumber(Wasm::TypeInformation::canonicalTypeCount()));
#else
    return JSValue::encode(jsNumber(0));
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionWasmStructFieldOffsets, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
#if ENABLE(WEBASSEMBLY)
    auto* structObject = dynamicDowncast<JSWebAssemblyStruct>(callFrame->argument(0));
    if (!structObject)
        return throwVMTypeError(globalObject, scope, "argument is not a WebAssembly GC struct"_s);

    SUPPRESS_UNCOUNTED_LOCAL const auto& rtt = structObject->structType();
    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });
    for (Wasm::StructFieldCount i = 0; i < rtt.fieldCount(); ++i) {
        result->push(globalObject, jsNumber(rtt.offsetOfFieldInPayload(i)));
        RETURN_IF_EXCEPTION(scope, { });
    }
    return JSValue::encode(result);
#else
    UNUSED_PARAM(callFrame);
    return throwVMTypeError(globalObject, scope, "WebAssembly is not enabled"_s);
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionWasmStructPayloadSize, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
#if ENABLE(WEBASSEMBLY)
    auto* structObject = dynamicDowncast<JSWebAssemblyStruct>(callFrame->argument(0));
    if (!structObject)
        return throwVMTypeError(globalObject, scope, "argument is not a WebAssembly GC struct"_s);
    return JSValue::encode(jsNumber(structObject->structType().instancePayloadSize()));
#else
    UNUSED_PARAM(callFrame);
    return throwVMTypeError(globalObject, scope, "WebAssembly is not enabled"_s);
#endif
}

JSC_DEFINE_HOST_FUNCTION(functionMake16BitStringIfPossible, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    String string = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    string.convertTo16Bit();
    return JSValue::encode(jsString(vm, string.releaseImpl()));
}

JSC_DEFINE_HOST_FUNCTION(functionGetStructureTransitionList, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* obj = callFrame->argument(0).toObject(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (!obj)
        return JSValue::encode(jsNull());
    Vector<Structure*, 8> structures;

    for (auto* structure = obj->structure(); structure; structure = structure->previousID())
        structures.append(structure);

    JSArray* result = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous), 0);
    RETURN_IF_EXCEPTION(scope, { });

    for (size_t i = 0; i < structures.size(); ++i) {
        auto* structure = structures[structures.size() - i - 1];
        result->push(globalObject, JSValue(structure->id().bits()));
        RETURN_IF_EXCEPTION(scope, { });
        result->push(globalObject, JSValue(structure->transitionOffset()));
        RETURN_IF_EXCEPTION(scope, { });
        result->push(globalObject, JSValue(structure->maxOffset()));
        RETURN_IF_EXCEPTION(scope, { });
        if (structure->transitionPropertyName())
            result->push(globalObject, jsString(vm, String(*structure->transitionPropertyName()).releaseImpl()));
        else
            result->push(globalObject, jsNull());
        RETURN_IF_EXCEPTION(scope, { });
        result->push(globalObject, jsNumber(static_cast<int32_t>(structure->transitionKind())));
        RETURN_IF_EXCEPTION(scope, { });
    }

    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionGetConcurrently, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* obj = callFrame->argument(0).toObject(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (!obj)
        return JSValue::encode(jsNull());
    String property = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    auto name = PropertyName(Identifier::fromString(vm, property));
    auto offset = obj->structure()->getConcurrently(name.uid());
    if (offset != invalidOffset)
        ASSERT(JSValue::encode(obj->getDirect(offset)));
    JSValue result = JSValue(offset != invalidOffset);
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionHasOwnLengthProperty, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    JSObject* target = asObject(callFrame->uncheckedArgument(0));
    JSFunction* function = dynamicDowncast<JSFunction>(target);
    return JSValue::encode(jsBoolean(function->canAssumeNameAndLengthAreOriginal(vm)));
}

JSC_DEFINE_HOST_FUNCTION(functionRejectPromiseAsHandled, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSPromise* promise = uncheckedDowncast<JSPromise>(callFrame->uncheckedArgument(0));
    JSValue reason = callFrame->uncheckedArgument(1);
    promise->rejectAsHandled(globalObject->vm(), reason);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionMarkPromiseAsHandled, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    JSPromise* promise = uncheckedDowncast<JSPromise>(callFrame->uncheckedArgument(0));
    promise->markAsHandled();
    return JSValue::encode(jsUndefined());
}

// Returns undefined unless the most recent throw threw the argument.
JSC_DEFINE_HOST_FUNCTION(functionLastExceptionHasCapturedStack, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    Exception* exception = globalObject->vm().lastException();
    if (!exception || exception->value() != callFrame->argument(0))
        return JSValue::encode(jsUndefined());
    return JSValue::encode(jsBoolean(!exception->stack().isEmpty()));
}

JSC_DEFINE_HOST_FUNCTION(functionSetUserPreferredLanguages, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSArray* array = dynamicDowncast<JSArray>(callFrame->argument(0));
    if (!array)
        return throwVMTypeError(globalObject, scope, "Expected first argument to be an array"_s);

    Vector<RefPtr<StringImpl>> languages;
    unsigned length = array->length();
    for (unsigned i = 0; i < length; i++) {
        String language = array->get(globalObject, i).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, encodedJSValue());
        languages.append(language.releaseImpl());
    }

    overrideUserPreferredLanguages(languages);
    return JSValue::encode(jsUndefined());
}

// Usage: $vm.icuVersion()
JSC_DEFINE_HOST_FUNCTION(functionICUVersion, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(WTF::ICU::majorVersion()));
}

// Usage: $vm.icuMinorVersion()
JSC_DEFINE_HOST_FUNCTION(functionICUMinorVersion, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(WTF::ICU::minorVersion()));
}

// Usage: $vm.icuHeaderVersion()
JSC_DEFINE_HOST_FUNCTION(functionICUHeaderVersion, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(U_ICU_VERSION_MAJOR_NUM));
}

// Usage: $vm.setHostTimeZone("Asia/Tokyo")
// Overrides the host time zone process-wide and invalidates dependent caches.
// Returns false (changing nothing) for an invalid identifier.
JSC_DEFINE_HOST_FUNCTION(functionSetHostTimeZone, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String tz { callFrame->argument(0).toWTFString(globalObject) };
    RETURN_IF_EXCEPTION(scope, { });

    return JSValue::encode(jsBoolean(WTF::setHostTimeZoneForTesting(tz.impl())));
}

// Usage: $vm.overrideDateNow(819331200000)
// Pins the current time this global object reports (Date.now(), new Date(), Date(), Intl,
// Temporal.Now) to the given epoch milliseconds, the way an embedder's setSystemTime() does
// through JSGlobalObject::overridenDateNow. $vm.overrideDateNow() (or NaN) goes back to the
// real clock.
JSC_DEFINE_HOST_FUNCTION(functionOverrideDateNow, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    double epochMilliseconds = callFrame->argument(0).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    globalObject->overridenDateNow = epochMilliseconds;
    return JSValue::encode(jsUndefined());
}

// Returns true if Debug ASSERTs are enabled.
// Usage: $vm.assertEnabled()
JSC_DEFINE_HOST_FUNCTION(functionAssertEnabled, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(ASSERT_ENABLED));
}

// Returns true if Security ASSERTs are enabled.
// Usage: $vm.securityAssertEnabled()
JSC_DEFINE_HOST_FUNCTION(functionSecurityAssertEnabled, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if ENABLE(SECURITY_ASSERTIONS)
    return JSValue::encode(jsBoolean(true));
#else
    return JSValue::encode(jsBoolean(false));
#endif
}

// Returns true if ASAN ASSERTs are enabled.
// Usage: $vm.assertEnabled()
JSC_DEFINE_HOST_FUNCTION(functionAsanEnabled, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(ASAN_ENABLED));
}

// Returns true if this platform is memory limited.
// Usage: $vm.isMemoryLimited()
JSC_DEFINE_HOST_FUNCTION(functionIsMemoryLimited, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if PLATFORM(IOS) || PLATFORM(APPLETV) || PLATFORM(WATCHOS) || PLATFORM(VISION)
    return JSValue::encode(jsBoolean(true));
#else
    return JSValue::encode(jsBoolean(false));
#endif
}

// Returns how many function declarations of a module have not been instantiated yet (Options::useLazyModuleFunctionDeclarations()).
// Usage: $vm.uninstantiatedFunctionDeclarations(moduleNamespaceObject)
JSC_DEFINE_HOST_FUNCTION(functionUninstantiatedFunctionDeclarations, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    auto* namespaceObject = dynamicDowncast<JSModuleNamespaceObject>(callFrame->argument(0));
    if (!namespaceObject)
        return JSValue::encode(jsUndefined());
    auto* moduleRecord = dynamicDowncast<JSModuleRecord>(namespaceObject->moduleRecord());
    if (!moduleRecord)
        return JSValue::encode(jsUndefined());
    return JSValue::encode(jsNumber(moduleRecord->numberOfUninstantiatedFunctionDeclarations()));
}

// Returns true if JIT is enabled.
// Usage: $vm.useJIT()
JSC_DEFINE_HOST_FUNCTION(functionUseJIT, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Options::useJIT()));
}

// Returns true if DFG JIT is enabled.
// Usage: $vm.useDFGJIT()
JSC_DEFINE_HOST_FUNCTION(functionUseDFGJIT, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Options::useDFGJIT()));
}

// Returns true if FTL JIT is enabled.
// Usage: $vm.useFTLJIT()
JSC_DEFINE_HOST_FUNCTION(functionUseFTLJIT, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Options::useFTLJIT()));
}

// Returns true if RegExp JIT is enabled.
// Usage: $vm.useRegExpJIT()
JSC_DEFINE_HOST_FUNCTION(functionUseRegExpJIT, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Options::useRegExpJIT()));
}

// Returns true if OMG JIT is enabled.
// Usage: $vm.useOMGJIT()
JSC_DEFINE_HOST_FUNCTION(functionUseOMGJIT, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Options::useOMGJIT()));
}

// Returns true with ENABLE(RETURN_ADDRESS_SIGNING) on a processor that has pointer authentication.
// Usage: $vm.functionsSignReturnAddress()
JSC_DEFINE_HOST_FUNCTION(functionFunctionsSignReturnAddress, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if ENABLE(RETURN_ADDRESS_SIGNING)
    // Not by signing something: a signature has few bits, and all of them may be zero.
    constexpr unsigned long hwcapPACA = 1UL << 30;
    return JSValue::encode(jsBoolean(getauxval(AT_HWCAP) & hwcapPACA));
#else
    return JSValue::encode(jsBoolean(false));
#endif
}

// Returns true if the return address that the calling function saved in its frame has the signature that belongs there.
// Only where $vm.functionsSignReturnAddress().
// Usage: $vm.returnAddressOfCallerIsSigned()
JSC_DEFINE_HOST_FUNCTION(functionReturnAddressOfCallerIsSigned, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if ENABLE(RETURN_ADDRESS_SIGNING)
    CallFrame* caller = callFrame->callerFrame();
    const void* stackPointerAtEntry = reinterpret_cast<const CallerFrameAndPC*>(caller) + 1;
    return JSValue::encode(jsBoolean(caller->rawReturnPC() == signReturnAddress(caller->returnPCForInspection(), stackPointerAtEntry)));
#else
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsBoolean(false));
#endif
}

// The calling function must not get to return. Only where $vm.functionsSignReturnAddress().
// Usage: $vm.corruptSignatureOfReturnAddressOfCaller()
JSC_DEFINE_HOST_FUNCTION(functionCorruptSignatureOfReturnAddressOfCaller, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    CallFrame* caller = callFrame->callerFrame();
    // Bit 54 is part of the signature however many bits of an address the kernel uses. Taking the signature off would do nothing
    // where all of its bits are zero.
    caller->setReturnPC(std::bit_cast<void*>(std::bit_cast<uintptr_t>(caller->rawReturnPC()) ^ (1ULL << 54)));
    return JSValue::encode(jsUndefined());
}

// Returns true if Gigacage is enabled.
// Usage: $vm.isGigacageEnabled()
JSC_DEFINE_HOST_FUNCTION(functionIsGigacageEnabled, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Gigacage::isEnabled()));
}

JSC_DEFINE_HOST_FUNCTION(functionToCacheableDictionary, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* object = dynamicDowncast<JSObject>(callFrame->argument(0));
    if (!object)
        return throwVMTypeError(globalObject, scope, "Expected first argument to be an object"_s);
    if (auto* objectWithButterfly = dynamicDowncast<JSObjectWithButterfly>(object)) {
        if (!objectWithButterfly->structure()->isUncacheableDictionary())
            objectWithButterfly->convertToDictionary(vm);
    }
    return JSValue::encode(object);
}

JSC_DEFINE_HOST_FUNCTION(functionToUncacheableDictionary, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* object = dynamicDowncast<JSObject>(callFrame->argument(0));
    if (!object)
        return throwVMTypeError(globalObject, scope, "Expected first argument to be an object"_s);
    if (auto* objectWithButterfly = dynamicDowncast<JSObjectWithButterfly>(object))
        objectWithButterfly->convertToUncacheableDictionary(vm);
    return JSValue::encode(object);
}

JSC_DEFINE_HOST_FUNCTION(functionMakeGetterSetterSummaryBitStale, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* object = dynamicDowncast<JSObject>(callFrame->argument(0));
    if (!object)
        return throwVMTypeError(globalObject, scope, "Expected first argument to be an object"_s);

    // Clears the getter/setter summary bit while leaving the property-table entries alone, which is the
    // state a compiler thread can observe for a structure published before the bit was stored.
    Structure* structure = object->structure();
    structure->setHasAnyKindOfGetterSetterProperties(false);
    structure->setHasReadOnlyOrGetterSetterPropertiesExcludingProto(false);
    return JSValue::encode(object);
}

JSC_DEFINE_HOST_FUNCTION(functionIsPrivateSymbol, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;

    if (!(callFrame->argument(0).isSymbol()))
        return JSValue::encode(jsBoolean(false));

    return JSValue::encode(jsBoolean(asSymbol(callFrame->argument(0))->uid().isPrivate()));
}

JSC_DEFINE_HOST_FUNCTION(functionIsDefinitelyAtomString, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;

    JSValue value = callFrame->argument(0);
    if (!value.isString())
        return JSValue::encode(jsBoolean(false));

    return JSValue::encode(jsBoolean(asString(value)->isDefinitelyAtom()));
}

JSC_DEFINE_HOST_FUNCTION(functionIsAtomString, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;

    JSValue value = callFrame->argument(0);
    if (!value.isString())
        return JSValue::encode(jsBoolean(false));

    const StringImpl* impl = asString(value)->tryGetValueImpl();
    return JSValue::encode(jsBoolean(impl && impl->isAtom()));
}

#if ENABLE(AOT)
JSC_DEFINE_HOST_FUNCTION(functionAOTBuiltinMismatches, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });
    for (auto& mismatch : AOT::BuiltinTable::singleton().mismatches(globalObject)) {
        result->push(globalObject, jsString(vm, mismatch.impl()));
        RETURN_IF_EXCEPTION(scope, { });
    }
    return JSValue::encode(result);
}
#endif

JSC_DEFINE_HOST_FUNCTION(functionDumpAndResetPasDebugSpectrum, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
#if BUSE(LIBPAS)
    pas_heap_lock_lock();
    pas_debug_spectrum_dump(&pas_log_stream.base);
    pas_debug_spectrum_reset();
    pas_heap_lock_unlock();
#endif
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionMonotonicTimeNow, (JSGlobalObject*, CallFrame*))
{
    return JSValue::encode(jsNumber(MonotonicTime::now().secondsSinceEpoch().milliseconds()));
}

JSC_DEFINE_HOST_FUNCTION(functionWallTimeNow, (JSGlobalObject*, CallFrame*))
{
    return JSValue::encode(jsNumber(WallTime::now().secondsSinceEpoch().milliseconds()));
}

JSC_DEFINE_HOST_FUNCTION(functionApproximateTimeNow, (JSGlobalObject*, CallFrame*))
{
    return JSValue::encode(jsNumber(ApproximateTime::now().secondsSinceEpoch().milliseconds()));
}

JSC_DEFINE_HOST_FUNCTION(functionEvaluateWithScopeExtension, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue scriptValue = callFrame->argument(0);
    if (!scriptValue.isString())
        return throwVMTypeError(globalObject, scope, "Expected first argument to be a string"_s);

    String program { asString(scriptValue)->value(globalObject)->get() };
    RETURN_IF_EXCEPTION(scope, { });

    SourceCode source = makeSource(WTF::move(program), callFrame->callerSourceOrigin(vm), SourceTaintedOrigin::Untainted);
    JSObject* scopeExtension = callFrame->argument(1).getObject();

    NakedPtr<Exception> exception;
    JSValue result = evaluateWithScopeExtension(globalObject, source, scopeExtension, exception);
    if (exception)
        return throwVMException(globalObject, scope, exception);

    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionCodeBlockCensus, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(VMInspector::codeBlockCensus(globalObject));
}

JSC_DEFINE_HOST_FUNCTION(functionHeapExtraMemorySize, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(globalObject->vm().heap.extraMemorySize()));
}

#if USE(BUN_JSC_ADDITIONS)
// Everything the heap counted as allocated so far, cells and reported extra memory. Collections are paced on it.
JSC_DEFINE_HOST_FUNCTION(functionHeapTotalBytesAllocated, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(globalObject->vm().heap.totalBytesAllocated()));
}
#endif

#if ENABLE(JIT)
JSC_DEFINE_HOST_FUNCTION(functionJITSizeStatistics, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;

    VM& vm = globalObject->vm();

    if (!vm.jitSizeStatistics)
        return JSValue::encode(jsUndefined());

    WTF::StringPrintStream stream;
    stream.print(*vm.jitSizeStatistics);
    return JSValue::encode(jsString(vm, stream.toString()));
}

JSC_DEFINE_HOST_FUNCTION(functionDumpJITSizeStatistics, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;

    VM& vm = globalObject->vm();

    if (!vm.jitSizeStatistics)
        return JSValue::encode(jsUndefined());

    dataLogLn(*vm.jitSizeStatistics);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionResetJITSizeStatistics, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;

    VM& vm = globalObject->vm();

    if (!vm.jitSizeStatistics)
        return JSValue::encode(jsUndefined());

    vm.jitSizeStatistics->reset();
    return JSValue::encode(jsUndefined());
}
#endif

// Checks if DoubleShape is allowed.
// Usage: var allowed = $vm.allowDoubleShape()
JSC_DEFINE_HOST_FUNCTION(functionAllowDoubleShape, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsBoolean(Options::allowDoubleShape()));
}

JSC_DEFINE_HOST_FUNCTION(functionEnsureArrayStorage, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;

    VM& vm = globalObject->vm();

    JSValue arg = callFrame->argument(0);
    if (auto* object = dynamicDowncast<JSObjectWithButterfly>(arg))
        object->ensureArrayStorage(vm);
    return JSValue::encode(jsUndefined());
}


#if PLATFORM(COCOA)
JSC_DEFINE_HOST_FUNCTION(functionSetCrashLogMessage, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String message = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    WTF::setCrashLogMessage(makeUTF8CString(message));

    return JSValue::encode(jsUndefined());
}
#endif

JSC_DEFINE_HOST_FUNCTION(functionAssertFrameAligned, (JSGlobalObject*, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
#if CPU(X86_64) || CPU(ARM64)
    RELEASE_ASSERT(!(std::bit_cast<uintptr_t>(callFrame) % stackAlignmentBytes()));
#else
    UNUSED_PARAM(callFrame);
#endif
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCallFromCPPAsFirstEntry, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    VMEntryScope* origEntryScope = vm.entryScope;
    vm.entryScope = nullptr;

    auto restoreEntryScope = makeScopeExit([&] {
        vm.entryScope = origEntryScope;
    });

    return functionCallFromCPP(globalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(functionCallFromCPP, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue callback = callFrame->argument(0);
    auto callData = JSC::getCallData(callback);
    if (callData.type == CallData::Type::None)
        return JSValue::encode(jsUndefined());
    auto* callbackObject = uncheckedDowncast<JSObject>(callback);

    int32_t count = callFrame->argument(1).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (count < 0)
        return JSValue::encode(jsUndefined());

    MarkedArgumentBuffer arguments;
    if (callFrame->argumentCount() > 2) {
        arguments.ensureCapacity(callFrame->argumentCount() - 2);
        for (unsigned i = 2; i < callFrame->argumentCount(); ++i)
            arguments.append(callFrame->argument(i));
    }
    ASSERT(!arguments.hasOverflowed());
    RETURN_IF_EXCEPTION(scope, { });

    for (int32_t i = 0; i < count; ++i) {
        call(globalObject, callbackObject, callData, jsNull(), arguments);
        RETURN_IF_EXCEPTION(scope, { });
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionCachedCallFromCPP, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue callback = callFrame->argument(0);
    auto callData = JSC::getCallData(callback);
    if (!CachedCall::supports(callData))
        return JSValue::encode(jsUndefined());
    auto* callbackObject = asObject(callback);

    int32_t count = callFrame->argument(1).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    if (count < 0)
        return JSValue::encode(jsUndefined());

    auto cachedCall = CachedCall::tryCreate(globalObject, callbackObject, callData, callFrame->argumentCount() - 2);
    RETURN_IF_EXCEPTION(scope, { });
    cachedCall->clearArguments();
    for (unsigned i = 2; i < callFrame->argumentCount(); ++i)
        cachedCall->appendArgument(callFrame->argument(i));
    cachedCall->setThis(jsNull());

    if (cachedCall->hasOverflowedArguments()) [[unlikely]]
        return JSValue::encode(jsUndefined());

    for (int32_t i = 0; i < count; ++i) {
        cachedCall->call();
        RETURN_IF_EXCEPTION(scope, { });
    }

    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionDumpLineBreakData, (JSGlobalObject*, CallFrame*))
{
    DollarVMAssertScope assertScope;
    dumpLineBreakData();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionWeakCreate, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    Weak<JSGlobalObject> unusedWeak(globalObject);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionWeakBlockCount, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(globalObject->vm().heap.weakBlockCount()));
}

#if ENABLE(FFI)

static bool dollarVMFFIJITIsUnavailable()
{
    return FFI::codeSource() == FFI::CodeSource::None;
}

static std::optional<FFI::Type> dollarVMParseFFIType(JSGlobalObject* globalObject, JSValue value)
{
    return FFI::typeFromJS(globalObject, value);
}

static void* dollarVMFFIPointerFromJS(JSGlobalObject* globalObject, JSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (auto* callback = dynamicDowncast<JSFFICallback>(value); callback && callback->isClosed()) {
        throwTypeError(globalObject, scope, "bun:ffi: the JSFFICallback has been closed"_s);
        return nullptr;
    }

    uint64_t slot = 0;
    FFI::writeSlotFromJSValue(globalObject, globalObject->ffiContext(), FFI::Type::Pointer, value, slot, nullptr);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return reinterpret_cast<void*>(static_cast<uintptr_t>(slot));
}

static bool dollarVMFFIIsRawMemoryType(FFI::Type type)
{
    switch (type) {
    case FFI::Type::Char:
    case FFI::Type::Int8:
    case FFI::Type::Uint8:
    case FFI::Type::Int16:
    case FFI::Type::Uint16:
    case FFI::Type::Int32:
    case FFI::Type::Uint32:
    case FFI::Type::Int64:
    case FFI::Type::Uint64:
    case FFI::Type::Double:
    case FFI::Type::Float:
    case FFI::Type::Bool:
    case FFI::Type::Pointer:
    case FFI::Type::Int64Fast:
    case FFI::Type::Uint64Fast:
        return true;
    case FFI::Type::Void:
    case FFI::Type::CString:
    case FFI::Type::Function:
    case FFI::Type::RESERVED_WasNapiEnv:
    case FFI::Type::JSValue:
    case FFI::Type::Buffer:
    case FFI::Type::BufferLength:
        return false;
    }
    return false;
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

static uint64_t dollarVMFFILoadSlot(FFI::Type type, const void* address)
{
    switch (type) {
    case FFI::Type::Char:
    case FFI::Type::Int8: {
        int8_t value;
        memcpy(&value, address, sizeof(value));
        return static_cast<uint64_t>(static_cast<int64_t>(value));
    }
    case FFI::Type::Uint8: {
        uint8_t value;
        memcpy(&value, address, sizeof(value));
        return value;
    }
    case FFI::Type::Bool: {
        uint8_t value;
        memcpy(&value, address, sizeof(value));
        return value ? 1 : 0;
    }
    case FFI::Type::Int16: {
        int16_t value;
        memcpy(&value, address, sizeof(value));
        return static_cast<uint64_t>(static_cast<int64_t>(value));
    }
    case FFI::Type::Uint16: {
        uint16_t value;
        memcpy(&value, address, sizeof(value));
        return value;
    }
    case FFI::Type::Int32: {
        int32_t value;
        memcpy(&value, address, sizeof(value));
        return static_cast<uint64_t>(static_cast<int64_t>(value));
    }
    case FFI::Type::Uint32:
    case FFI::Type::Float: {
        uint32_t value;
        memcpy(&value, address, sizeof(value));
        return value;
    }
    case FFI::Type::Int64:
    case FFI::Type::Uint64:
    case FFI::Type::Int64Fast:
    case FFI::Type::Uint64Fast:
    case FFI::Type::Double:
    case FFI::Type::Pointer: {
        uint64_t value;
        memcpy(&value, address, sizeof(value));
        return value;
    }
    case FFI::Type::Void:
    case FFI::Type::CString:
    case FFI::Type::Function:
    case FFI::Type::RESERVED_WasNapiEnv:
    case FFI::Type::JSValue:
    case FFI::Type::Buffer:
    case FFI::Type::BufferLength:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
    return 0;
}

static void dollarVMFFIStoreSlot(FFI::Type type, uint64_t slot, void* address)
{
    static_assert(std::endian::native == std::endian::little, "bun:ffi $vm raw memory helpers assume little-endian");
    memcpy(address, &slot, FFI::nativeSizeInBytes(type));
}

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

static void* dollarVMTestHookBefore(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    static uintptr_t tokenCounter = 0;
    uintptr_t token = ++tokenCounter;
    if (JSObject* owner = uncheckedDowncast<JSFFIFunction>(callFrame->jsCallee())->owner()) {
        JSValue logValue = owner->get(globalObject, Identifier::fromString(vm, "hookLog"_s));
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (auto* log = dynamicDowncast<JSArray>(logValue)) {
            log->push(globalObject, jsString(vm, makeString("before:"_s, token).releaseImpl()));
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
    }
    return reinterpret_cast<void*>(token);
}
static void dollarVMTestHookAfter(JSGlobalObject* globalObject, CallFrame* callFrame, void* token)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (JSObject* owner = uncheckedDowncast<JSFFIFunction>(callFrame->jsCallee())->owner()) {
        JSValue logValue = owner->get(globalObject, Identifier::fromString(vm, "hookLog"_s));
        if (scope.exception()) {
            scope.clearException();
            return;
        }
        if (auto* log = dynamicDowncast<JSArray>(logValue)) {
            log->push(globalObject, jsString(vm, makeString("after:"_s, reinterpret_cast<uintptr_t>(token)).releaseImpl()));
            if (scope.exception())
                scope.clearException();
        }
    }
}
static const FFI::CallHooks dollarVMTestHooks { dollarVMTestHookBefore, dollarVMTestHookAfter };

JSC_DEFINE_HOST_FUNCTION(functionFFIFunction, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (dollarVMFFIJITIsUnavailable())
        return throwVMTypeError(globalObject, scope, "bun:ffi requires the JIT"_s);

    RefPtr<FFI::Signature> signature = FFI::signatureFromJS(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    RELEASE_ASSERT(signature); // FFI::signatureFromJS throws on every failure.

    void* target = dollarVMFFIPointerFromJS(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    if (!target)
        return throwVMTypeError(globalObject, scope, "$vm.ffiFunction: null pointer"_s);

    String name;
    JSValue nameValue = callFrame->argument(2);
    if (nameValue.isUndefinedOrNull())
        name = signature->toString();
    else {
        name = nameValue.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
    }

    JSObject* owner = nullptr;
    const FFI::CallHooks* hooks = nullptr;
    if (JSObject* options = callFrame->argument(3).getObject()) {
        JSValue ownerValue = options->get(globalObject, Identifier::fromString(vm, "owner"_s));
        RETURN_IF_EXCEPTION(scope, { });
        if (!ownerValue.isUndefinedOrNull()) {
            owner = ownerValue.getObject();
            if (!owner)
                return throwVMTypeError(globalObject, scope, "$vm.ffiFunction: owner must be an object"_s);
        }
        JSValue hooksValue = options->get(globalObject, Identifier::fromString(vm, "hooks"_s));
        RETURN_IF_EXCEPTION(scope, { });
        if (!hooksValue.isUndefinedOrNull()) {
            String kind = hooksValue.toWTFString(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
            if (kind != "test"_s)
                return throwVMTypeError(globalObject, scope, "$vm.ffiFunction: hooks must be \"test\""_s);
            hooks = &dollarVMTestHooks;
        }
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(JSFFIFunction::create(vm, globalObject, globalObject->ffiFunctionStructure(), signature.releaseNonNull(), target, name, owner, hooks)));
}

static void dollarVMThreadsafeDispatch(FFI::ThreadsafeInvocation&); // defined below with the queue/drain model
JSC_DEFINE_HOST_FUNCTION(functionFFICallback, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (dollarVMFFIJITIsUnavailable())
        return throwVMTypeError(globalObject, scope, "bun:ffi requires the JIT"_s);

    RefPtr<FFI::Signature> signature = FFI::signatureFromJS(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    RELEASE_ASSERT(signature); // FFI::signatureFromJS throws on every failure.

    JSValue callableValue = callFrame->argument(1);
    if (!callableValue.isCallable())
        return throwVMTypeError(globalObject, scope, "$vm.ffiCallback: expected a callable"_s);

    bool threadsafe = false;
    if (JSObject* options = callFrame->argument(2).getObject()) {
        JSValue threadsafeValue = options->get(globalObject, Identifier::fromString(vm, "threadsafe"_s));
        RETURN_IF_EXCEPTION(scope, { });
        threadsafe = threadsafeValue.toBoolean(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
    }
    if (threadsafe && !FFI::FFIContext::threadsafeDispatch())
        FFI::FFIContext::setThreadsafeDispatch(dollarVMThreadsafeDispatch);

    RELEASE_AND_RETURN(scope, JSValue::encode(JSFFICallback::create(vm, globalObject, globalObject->ffiCallbackStructure(), asObject(callableValue), signature.releaseNonNull(), threadsafe, nullptr)));
}

static Lock s_threadsafeQueueLock;
static Vector<RefPtr<FFI::ThreadsafeInvocation>>& threadsafeQueue()
{
    static NeverDestroyed<Vector<RefPtr<FFI::ThreadsafeInvocation>>> queue;
    return queue.get();
}
static void dollarVMThreadsafeDispatch(FFI::ThreadsafeInvocation& invocation)
{
    Locker locker { s_threadsafeQueueLock };
    threadsafeQueue().append(&invocation);
}
static JSC_DECLARE_HOST_FUNCTION(functionDrainThreadsafeCallbacks);
JSC_DEFINE_HOST_FUNCTION(functionDrainThreadsafeCallbacks, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Vector<RefPtr<FFI::ThreadsafeInvocation>> pending;
    {
        Locker locker { s_threadsafeQueueLock };
        pending = std::exchange(threadsafeQueue(), { });
    }
    unsigned index = 0;
    for (; index < pending.size(); ++index) {
        FFI::runThreadsafeInvocation(*pending[index]);
        if (scope.exception()) [[unlikely]] {
            ++index;
            break;
        }
    }
    for (; index < pending.size(); ++index) {
        JSFFICallback* callback = pending[index]->callback();
        if (callback->endThreadsafeInvocation())
            callback->unroot();
    }
    RETURN_IF_EXCEPTION(scope, { });
    return JSValue::encode(jsNumber(pending.size()));
}

JSC_DEFINE_HOST_FUNCTION(functionFFIArenaDepth, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    return JSValue::encode(jsNumber(globalObject->ffiContext().arena().depth()));
}

JSC_DEFINE_HOST_FUNCTION(functionFFIFixture, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    String name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });

    for (auto& entry : ffiTestFixtures()) {
        if (name == String::fromLatin1(entry.name))
            return JSValue::encode(jsNumber(static_cast<double>(reinterpret_cast<uintptr_t>(entry.address))));
    }

    return throwVMTypeError(globalObject, scope, makeString("Unknown FFI fixture '"_s, name, "'"_s).impl());
}

JSC_DEFINE_HOST_FUNCTION(functionFFIFixtures, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, { });
    for (auto& entry : ffiTestFixtures()) {
        result->push(globalObject, jsString(vm, String::fromUTF8(entry.name).releaseImpl()));
        RETURN_IF_EXCEPTION(scope, { });
    }
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(functionFFISignatureString, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    RefPtr<FFI::Signature> signature = FFI::signatureFromJS(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    RELEASE_ASSERT(signature); // FFI::signatureFromJS throws on every failure.

    return JSValue::encode(jsString(vm, signature->toString().releaseImpl()));
}

JSC_DEFINE_HOST_FUNCTION(functionFFIRead, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    void* address = dollarVMFFIPointerFromJS(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    if (!address)
        return throwVMTypeError(globalObject, scope, "$vm.ffiRead: null pointer"_s);

    auto type = dollarVMParseFFIType(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    ASSERT(type);
    if (!dollarVMFFIIsRawMemoryType(*type))
        return throwVMTypeError(globalObject, scope, makeString("$vm.ffiRead: unsupported type "_s, FFI::name(*type)).impl());

    uint64_t slot = dollarVMFFILoadSlot(*type, address);
    RELEASE_AND_RETURN(scope, JSValue::encode(FFI::jsValueFromSlot(globalObject, globalObject->ffiContext(), *type, slot)));
}

JSC_DEFINE_HOST_FUNCTION(functionFFIWrite, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    void* address = dollarVMFFIPointerFromJS(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    if (!address)
        return throwVMTypeError(globalObject, scope, "$vm.ffiWrite: null pointer"_s);

    auto type = dollarVMParseFFIType(globalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, { });
    ASSERT(type);
    if (!dollarVMFFIIsRawMemoryType(*type))
        return throwVMTypeError(globalObject, scope, makeString("$vm.ffiWrite: unsupported type "_s, FFI::name(*type)).impl());

    uint64_t slot = 0;
    FFI::writeSlotFromJSValue(globalObject, globalObject->ffiContext(), *type, callFrame->argument(2), slot, nullptr);
    RETURN_IF_EXCEPTION(scope, { });

    dollarVMFFIStoreSlot(*type, slot, address);
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(functionFFICString, (JSGlobalObject* globalObject, CallFrame* callFrame))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    void* address = dollarVMFFIPointerFromJS(globalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, { });
    if (!address)
        return JSValue::encode(jsNull());

    return JSValue::encode(jsString(vm, String::fromUTF8(static_cast<const char*>(address)).releaseImpl()));
}

JSC_DEFINE_HOST_FUNCTION(functionFFICompileCounts, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    JSObject* counts = constructEmptyObject(globalObject);
    counts->putDirect(vm, Identifier::fromString(vm, "icStub"_s), jsNumber(static_cast<double>(FFI::g_ffiCompileCounts.icStub.load())));
    counts->putDirect(vm, Identifier::fromString(vm, "dfgCallFFI"_s), jsNumber(static_cast<double>(FFI::g_ffiCompileCounts.dfgCallFFI.load())));
    counts->putDirect(vm, Identifier::fromString(vm, "ftlCallFFI"_s), jsNumber(static_cast<double>(FFI::g_ffiCompileCounts.ftlCallFFI.load())));
    return JSValue::encode(counts);
}

#endif // ENABLE(FFI)

#if USE(BUN_JSC_ADDITIONS)
namespace BufferAccessorTest {

enum class Kind : uint8_t { Int8, Uint8, Int16, Uint16, Int32, Uint32, Float32, Float64, BigInt64, BigUint64 };

static constexpr uint8_t byteSizeFor(Kind kind)
{
    switch (kind) {
    case Kind::Int8:
    case Kind::Uint8:
        return 1;
    case Kind::Int16:
    case Kind::Uint16:
        return 2;
    case Kind::Int32:
    case Kind::Uint32:
    case Kind::Float32:
        return 4;
    case Kind::Float64:
    case Kind::BigInt64:
    case Kind::BigUint64:
        return 8;
    }
    return 0;
}

template<Kind kind, bool isLittleEndian, bool isWrite>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES accessor(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    constexpr size_t byteSize = byteSizeFor(kind);
    constexpr bool isBigInt = kind == Kind::BigInt64 || kind == Kind::BigUint64;
    constexpr bool isFloat = kind == Kind::Float32 || kind == Kind::Float64;

    auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->thisValue());
    if (!view)
        return throwVMTypeError(globalObject, scope, "Buffer accessor receiver must be an ArrayBufferView"_s);

    double numberValue = 0;
    uint64_t bigIntValue = 0;
    if constexpr (isWrite) {
        JSValue value = callFrame->argument(0);
        if constexpr (isBigInt) {
            if (!value.isBigInt())
                return throwVMTypeError(globalObject, scope, "Buffer accessor value must be a BigInt"_s);
            if (auto* heapBigInt = value.isCell() ? dynamicDowncast<JSBigInt>(value.asCell()) : nullptr) {
                if (heapBigInt->length() > 1)
                    return throwVMRangeError(globalObject, scope, "Buffer accessor value is out of range"_s);
                uint64_t digit = heapBigInt->length() ? heapBigInt->digit(0) : 0;
                bool outOfRange = kind == Kind::BigUint64
                    ? heapBigInt->sign() && heapBigInt->length()
                    : (heapBigInt->sign() ? digit > (1ULL << 63) : digit > static_cast<uint64_t>(std::numeric_limits<int64_t>::max()));
                if (outOfRange)
                    return throwVMRangeError(globalObject, scope, "Buffer accessor value is out of range"_s);
            }
            bigIntValue = kind == Kind::BigInt64 ? static_cast<uint64_t>(value.toBigInt64(globalObject)) : value.toBigUInt64(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
        } else {
            numberValue = value.toNumber(globalObject);
            RETURN_IF_EXCEPTION(scope, { });
        }
    }

    JSValue offsetValue = callFrame->argument(isWrite ? 1 : 0);
    double offsetNumber = 0;
    if (!offsetValue.isUndefined()) {
        if (!offsetValue.isNumber())
            return throwVMRangeError(globalObject, scope, "Buffer accessor offset must be a number"_s);
        offsetNumber = offsetValue.asNumber();
    }
    size_t byteLength = view->byteLength();
    if (std::floor(offsetNumber) != offsetNumber || byteLength < byteSize || !(offsetNumber >= 0 && offsetNumber <= static_cast<double>(byteLength - byteSize)))
        return throwVMRangeError(globalObject, scope, "Buffer accessor offset is out of range"_s);
    size_t offset = static_cast<size_t>(offsetNumber);
    uint8_t* address = static_cast<uint8_t*>(view->vector()) + offset;

    auto swapIfBigEndian = [](auto integer) {
        if constexpr (isLittleEndian || sizeof(integer) == 1)
            return integer;
        else if constexpr (sizeof(integer) == 2)
            return static_cast<decltype(integer)>(__builtin_bswap16(integer));
        else if constexpr (sizeof(integer) == 4)
            return static_cast<decltype(integer)>(__builtin_bswap32(integer));
        else
            return static_cast<decltype(integer)>(__builtin_bswap64(integer));
    };

    if constexpr (!isWrite) {
        if constexpr (kind == Kind::Int8)
            return JSValue::encode(jsNumber(WTF::unalignedLoad<int8_t>(address)));
        else if constexpr (kind == Kind::Uint8)
            return JSValue::encode(jsNumber(WTF::unalignedLoad<uint8_t>(address)));
        else if constexpr (kind == Kind::Int16)
            return JSValue::encode(jsNumber(static_cast<int16_t>(swapIfBigEndian(WTF::unalignedLoad<uint16_t>(address)))));
        else if constexpr (kind == Kind::Uint16)
            return JSValue::encode(jsNumber(swapIfBigEndian(WTF::unalignedLoad<uint16_t>(address))));
        else if constexpr (kind == Kind::Int32)
            return JSValue::encode(jsNumber(static_cast<int32_t>(swapIfBigEndian(WTF::unalignedLoad<uint32_t>(address)))));
        else if constexpr (kind == Kind::Uint32)
            return JSValue::encode(jsNumber(swapIfBigEndian(WTF::unalignedLoad<uint32_t>(address))));
        else if constexpr (kind == Kind::Float32)
            return JSValue::encode(jsNumber(purifyNaN(std::bit_cast<float>(swapIfBigEndian(WTF::unalignedLoad<uint32_t>(address))))));
        else if constexpr (kind == Kind::Float64)
            return JSValue::encode(jsNumber(purifyNaN(std::bit_cast<double>(swapIfBigEndian(WTF::unalignedLoad<uint64_t>(address))))));
        else if constexpr (kind == Kind::BigInt64) {
            int64_t loaded = static_cast<int64_t>(swapIfBigEndian(WTF::unalignedLoad<uint64_t>(address)));
            RELEASE_AND_RETURN(scope, JSValue::encode(JSBigInt::createFrom(globalObject, loaded)));
        } else {
            uint64_t loaded = swapIfBigEndian(WTF::unalignedLoad<uint64_t>(address));
            RELEASE_AND_RETURN(scope, JSValue::encode(JSBigInt::createFrom(globalObject, loaded)));
        }
    } else {
        if constexpr (isFloat) {
            if constexpr (kind == Kind::Float32)
                WTF::unalignedStore<uint32_t>(address, swapIfBigEndian(std::bit_cast<uint32_t>(static_cast<float>(numberValue))));
            else
                WTF::unalignedStore<uint64_t>(address, swapIfBigEndian(std::bit_cast<uint64_t>(numberValue)));
        } else if constexpr (isBigInt)
            WTF::unalignedStore<uint64_t>(address, swapIfBigEndian(bigIntValue));
        else {
            double minimum, maximum;
            switch (kind) {
            case Kind::Int8:
                minimum = -0x80;
                maximum = 0x7f;
                break;
            case Kind::Uint8:
                minimum = 0;
                maximum = 0xff;
                break;
            case Kind::Int16:
                minimum = -0x8000;
                maximum = 0x7fff;
                break;
            case Kind::Uint16:
                minimum = 0;
                maximum = 0xffff;
                break;
            case Kind::Int32:
                minimum = INT32_MIN;
                maximum = INT32_MAX;
                break;
            case Kind::Uint32:
            default:
                minimum = 0;
                maximum = 4294967295.0;
                break;
            }
            if (numberValue < minimum || numberValue > maximum)
                return throwVMRangeError(globalObject, scope, "Buffer accessor value is out of range"_s);
            if constexpr (byteSize == 1)
                WTF::unalignedStore<uint8_t>(address, static_cast<uint8_t>(toInt32(numberValue)));
            else if constexpr (byteSize == 2)
                WTF::unalignedStore<uint16_t>(address, swapIfBigEndian(static_cast<uint16_t>(toInt32(numberValue))));
            else if constexpr (kind == Kind::Int32)
                WTF::unalignedStore<uint32_t>(address, swapIfBigEndian(static_cast<uint32_t>(toInt32(numberValue))));
            else
                WTF::unalignedStore<uint32_t>(address, swapIfBigEndian(toUInt32(numberValue)));
        }
        return JSValue::encode(jsNumber(offset + byteSize));
    }
}

struct Entry {
    ASCIILiteral name;
    NativeFunction function;
    Kind kind;
    bool isLittleEndian;
    bool isWrite;
    unsigned arity;
};

#define BUFFER_ACCESSOR_TEST_ENTRY(name, kindName, isLittleEndian, isWrite, arity) \
    { name ""_s, accessor<Kind::kindName, isLittleEndian, isWrite>, Kind::kindName, isLittleEndian, isWrite, arity }

static const Entry entries[] = {
    BUFFER_ACCESSOR_TEST_ENTRY("readInt8", Int8, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readUInt8", Uint8, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readInt16LE", Int16, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readInt16BE", Int16, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readUInt16LE", Uint16, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readUInt16BE", Uint16, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readInt32LE", Int32, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readInt32BE", Int32, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readUInt32LE", Uint32, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readUInt32BE", Uint32, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readFloatLE", Float32, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readFloatBE", Float32, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readDoubleLE", Float64, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readDoubleBE", Float64, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readBigInt64LE", BigInt64, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readBigInt64BE", BigInt64, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readBigUInt64LE", BigUint64, true, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("readBigUInt64BE", BigUint64, false, false, 1),
    BUFFER_ACCESSOR_TEST_ENTRY("writeInt8", Int8, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeUInt8", Uint8, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeInt16LE", Int16, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeInt16BE", Int16, false, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeUInt16LE", Uint16, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeUInt16BE", Uint16, false, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeInt32LE", Int32, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeInt32BE", Int32, false, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeUInt32LE", Uint32, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeUInt32BE", Uint32, false, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeFloatLE", Float32, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeFloatBE", Float32, false, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeDoubleLE", Float64, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeDoubleBE", Float64, false, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeBigInt64LE", BigInt64, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeBigInt64BE", BigInt64, false, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeBigUInt64LE", BigUint64, true, true, 2),
    BUFFER_ACCESSOR_TEST_ENTRY("writeBigUInt64BE", BigUint64, false, true, 2),
};

#undef BUFFER_ACCESSOR_TEST_ENTRY

template<bool isSigned, bool isLittleEndian, bool isWrite>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES varWidthAccessor(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* view = dynamicDowncast<JSArrayBufferView>(callFrame->thisValue());
    if (!view)
        return throwVMTypeError(globalObject, scope, "Buffer accessor receiver must be an ArrayBufferView"_s);

    double numberValue = 0;
    if constexpr (isWrite) {
        numberValue = callFrame->argument(0).toNumber(globalObject);
        RETURN_IF_EXCEPTION(scope, { });
    }
    JSValue offsetValue = callFrame->argument(isWrite ? 1 : 0);
    JSValue byteLengthValue = callFrame->argument(isWrite ? 2 : 1);
    if (!byteLengthValue.isNumber() || byteLengthValue.asNumber() < 1 || byteLengthValue.asNumber() > 6 || std::floor(byteLengthValue.asNumber()) != byteLengthValue.asNumber())
        return throwVMRangeError(globalObject, scope, "Buffer accessor byteLength must be 1..6"_s);
    size_t byteLength = static_cast<size_t>(byteLengthValue.asNumber());
    if (!offsetValue.isNumber())
        return throwVMTypeError(globalObject, scope, "Buffer accessor offset must be a number"_s);
    double offsetNumber = offsetValue.asNumber();
    size_t viewByteLength = view->byteLength();
    if (std::floor(offsetNumber) != offsetNumber || viewByteLength < byteLength || !(offsetNumber >= 0 && offsetNumber <= static_cast<double>(viewByteLength - byteLength)))
        return throwVMRangeError(globalObject, scope, "Buffer accessor offset is out of range"_s);
    size_t offset = static_cast<size_t>(offsetNumber);
    uint8_t* address = static_cast<uint8_t*>(view->vector()) + offset;

    if constexpr (isWrite) {
        double min = isSigned ? -std::pow(2.0, 8.0 * byteLength - 1) : 0;
        double max = (isSigned ? std::pow(2.0, 8.0 * byteLength - 1) : std::pow(2.0, 8.0 * byteLength)) - 1;
        if (!(numberValue >= min && numberValue <= max))
            return throwVMRangeError(globalObject, scope, "Buffer accessor value is out of range"_s);
        int64_t bits = static_cast<int64_t>(std::trunc(numberValue));
        for (size_t i = 0; i < byteLength; ++i)
            address[isLittleEndian ? i : byteLength - 1 - i] = static_cast<uint8_t>(static_cast<uint64_t>(bits) >> (8 * i));
        return JSValue::encode(jsNumber(offset + byteLength));
    }

    uint64_t bits = 0;
    for (size_t i = 0; i < byteLength; ++i)
        bits |= static_cast<uint64_t>(address[isLittleEndian ? i : byteLength - 1 - i]) << (8 * i);
    if constexpr (isSigned) {
        unsigned shift = 64 - 8 * byteLength;
        return JSValue::encode(jsNumber(static_cast<double>(static_cast<int64_t>(bits << shift) >> shift)));
    } else
        return JSValue::encode(jsNumber(static_cast<double>(bits)));
}

struct VarWidthEntry {
    ASCIILiteral name;
    NativeFunction function;
    bool isSigned;
    bool isLittleEndian;
    bool isWrite;
    unsigned arity;
};

static const VarWidthEntry varWidthEntries[] = {
    { "readIntLE"_s, varWidthAccessor<true, true, false>, true, true, false, 2 },
    { "readIntBE"_s, varWidthAccessor<true, false, false>, true, false, false, 2 },
    { "readUIntLE"_s, varWidthAccessor<false, true, false>, false, true, false, 2 },
    { "readUIntBE"_s, varWidthAccessor<false, false, false>, false, false, false, 2 },
    { "writeIntLE"_s, varWidthAccessor<true, true, true>, true, true, true, 3 },
    { "writeIntBE"_s, varWidthAccessor<true, false, true>, true, false, true, 3 },
    { "writeUIntLE"_s, varWidthAccessor<false, true, true>, false, true, true, 3 },
    { "writeUIntBE"_s, varWidthAccessor<false, false, true>, false, false, true, 3 },
};

} // namespace BufferAccessorTest

static JSC_DECLARE_HOST_FUNCTION(functionCreateBufferAccessors);
JSC_DEFINE_HOST_FUNCTION(functionCreateBufferAccessors, (JSGlobalObject* globalObject, CallFrame*))
{
    DollarVMAssertScope assertScope;
    VM& vm = globalObject->vm();

    using namespace BufferAccessorTest;
    JSObject* result = constructEmptyObject(globalObject);
    for (auto& entry : entries) {
        DFG::DataViewData data { };
        data.byteSize = byteSizeFor(entry.kind);
        data.isSigned = entry.kind == Kind::Int8 || entry.kind == Kind::Int16 || entry.kind == Kind::Int32 || entry.kind == Kind::BigInt64;
        data.isFloatingPoint = entry.kind == Kind::Float32 || entry.kind == Kind::Float64;
        data.isResizable = false;
        data.isLittleEndian = triState(entry.isLittleEndian);
        registerBufferAccessor(toTagged(entry.function), BufferAccessorDescriptor { data, entry.isWrite });
        JSFunction* function = JSFunction::create(vm, globalObject, entry.arity, entry.name, entry.function, ImplementationVisibility::Public, BufferAccessorIntrinsic);
        result->putDirect(vm, Identifier::fromString(vm, entry.name), function);
    }
    for (auto& entry : varWidthEntries) {
        DFG::DataViewData data { };
        data.byteSize = 0;
        data.isSigned = entry.isSigned;
        data.isFloatingPoint = false;
        data.isResizable = false;
        data.isLittleEndian = triState(entry.isLittleEndian);
        registerBufferAccessor(toTagged(entry.function), BufferAccessorDescriptor { data, entry.isWrite, true });
        JSFunction* function = JSFunction::create(vm, globalObject, entry.arity, entry.name, entry.function, ImplementationVisibility::Public, BufferAccessorIntrinsic);
        result->putDirect(vm, Identifier::fromString(vm, entry.name), function);
    }
    return JSValue::encode(result);
}
#endif // USE(BUN_JSC_ADDITIONS)

constexpr unsigned jsDollarVMPropertyAttributes = PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::DontDelete;

void JSDollarVM::finishCreation(VM& vm)
{
    DollarVMAssertScope assertScope;
    Base::finishCreation(vm);

    JSGlobalObject* globalObject = this->realm();

    auto addFunction = [&] (VM& vm, bool allowed, ASCIILiteral name, NativeFunction function, unsigned arguments) {
        if (!allowed)
            return;
        DollarVMAssertScope assertScope;
        JSDollarVM::addFunction(vm, globalObject, name, function, arguments);
    };
    auto addConstructibleFunction = [&] (VM& vm, bool allowed, ASCIILiteral name, NativeFunction function, unsigned arguments) {
        if (!allowed)
            return;
        DollarVMAssertScope assertScope;
        JSDollarVM::addConstructibleFunction(vm, globalObject, name, function, arguments);
    };

    bool alwaysAllow = true;
    bool allowIfNotFuzz = !Options::useFuzzerMode();

    addFunction(vm, allowIfNotFuzz, "abort"_s, functionCrash, 0);
    addFunction(vm, allowIfNotFuzz, "crash"_s, functionCrash, 0);
    addFunction(vm, allowIfNotFuzz, "callWithTimeLimit"_s, functionCallWithTimeLimit, 2);
    addFunction(vm, allowIfNotFuzz, "cancelTermination"_s, functionCancelTermination, 0);
    addFunction(vm, allowIfNotFuzz, "hasPendingTermination"_s, functionHasPendingTermination, 0);
    addFunction(vm, allowIfNotFuzz, "breakpoint"_s, functionBreakpoint, 0);
    addFunction(vm, allowIfNotFuzz, "exit"_s, functionExit, 0);
    addFunction(vm, allowIfNotFuzz, "failAssertionOnAnotherThread"_s, functionFailAssertionOnAnotherThread, 0);

    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "dfgTrue"_s), 0, functionDFGTrue, ImplementationVisibility::Public, DFGTrueIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "ftlTrue"_s), 0, functionFTLTrue, ImplementationVisibility::Public, FTLTrueIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "omgTrue"_s), 0, functionOMGTrue, ImplementationVisibility::Public, NoIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "isIPIntFrame"_s), 0, functionIsIPIntFrame, ImplementationVisibility::Public, NoIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "isBBQFrame"_s), 0, functionIsBBQFrame, ImplementationVisibility::Public, NoIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "isOMGFrame"_s), 0, functionIsOMGFrame, ImplementationVisibility::Public, NoIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "isOMGForOSREntryFrame"_s), 0, functionIsOMGForOSREntryFrame, ImplementationVisibility::Public, NoIntrinsic, jsDollarVMPropertyAttributes);

    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "cpuMfence"_s), 0, functionCpuMfence, ImplementationVisibility::Public, CPUMfenceIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "cpuRdtsc"_s), 0, functionCpuRdtsc, ImplementationVisibility::Public, CPURdtscIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "cpuCpuid"_s), 0, functionCpuCpuid, ImplementationVisibility::Public, CPUCpuidIntrinsic, jsDollarVMPropertyAttributes);
    putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, "cpuPause"_s), 0, functionCpuPause, ImplementationVisibility::Public, CPUPauseIntrinsic, jsDollarVMPropertyAttributes);
    addFunction(vm, alwaysAllow, "cpuClflush"_s, functionCpuClflush, 2);

    addFunction(vm, alwaysAllow, "llintTrue"_s, functionLLintTrue, 0);
    addFunction(vm, alwaysAllow, "baselineJITTrue"_s, functionBaselineJITTrue, 0);

    addFunction(vm, alwaysAllow, "noInline"_s, functionNoInline, 1);
    addFunction(vm, alwaysAllow, "setStartupJITDeferralScale"_s, functionSetStartupJITDeferralScale, 1);

    addFunction(vm, alwaysAllow, "triggerMemoryPressure"_s, functionTriggerMemoryPressure, 0);
    addFunction(vm, alwaysAllow, "gc"_s, functionGC, 0);
    addFunction(vm, alwaysAllow, "gcSweepAsynchronously"_s, functionGCSweepAsynchronously, 0);
    addFunction(vm, alwaysAllow, "edenGC"_s, functionEdenGC, 0);
    addFunction(vm, alwaysAllow, "dumpSubspaceHashes"_s, functionDumpSubspaceHashes, 0);

    addFunction(vm, allowIfNotFuzz, "callFrame"_s, functionCallFrame, 1);
    addFunction(vm, allowIfNotFuzz, "codeBlockFor"_s, functionCodeBlockFor, 1);
    addFunction(vm, allowIfNotFuzz, "hasDecodedExpressionInfo"_s, functionHasDecodedExpressionInfo, 1);
    addFunction(vm, allowIfNotFuzz, "numberOfOwnCallLinkInfos"_s, functionNumberOfOwnCallLinkInfos, 1);
    addFunction(vm, allowIfNotFuzz, "hasValueProfilePredictions"_s, functionHasValueProfilePredictions, 1);
    addFunction(vm, allowIfNotFuzz, "codeBlockForFrame"_s, functionCodeBlockForFrame, 1);
    addFunction(vm, allowIfNotFuzz, "dumpSourceFor"_s, functionDumpSourceFor, 1);
    addFunction(vm, allowIfNotFuzz, "lineStartTableIsBuilt"_s, functionLineStartTableIsBuilt, 1);
    addFunction(vm, allowIfNotFuzz, "dumpBytecodeFor"_s, functionDumpBytecodeFor, 1);

    addFunction(vm, alwaysAllow, "dataLog"_s, functionDataLog, 1);
    addFunction(vm, alwaysAllow, "print"_s, functionPrint, 1);
    addFunction(vm, alwaysAllow, "dumpCallFrame"_s, functionDumpCallFrame, 0);
    addFunction(vm, alwaysAllow, "dumpStack"_s, functionDumpStack, 0);
    addFunction(vm, alwaysAllow, "dumpRegisters"_s, functionDumpRegisters, 1);

    addFunction(vm, allowIfNotFuzz, "dumpCell"_s, functionDumpCell, 1);

    addFunction(vm, allowIfNotFuzz, "dumpHeapSnapshot"_s, functionDumpHeapSnapshot, 0);

    addFunction(vm, allowIfNotFuzz, "indexingMode"_s, functionIndexingMode, 1);
    addFunction(vm, allowIfNotFuzz, "inlineCapacity"_s, functionInlineCapacity, 1);
    addFunction(vm, allowIfNotFuzz, "unusedInlineStorageIsEmpty"_s, functionUnusedInlineStorageIsEmpty, 1);
    addFunction(vm, allowIfNotFuzz, "tryMarkPristine"_s, functionTryMarkPristine, 1);
    addFunction(vm, allowIfNotFuzz, "isPristine"_s, functionIsPristine, 1);
    addFunction(vm, allowIfNotFuzz, "hasPristineNames"_s, functionHasPristineNames, 1);
    addFunction(vm, allowIfNotFuzz, "hasPristineElements"_s, functionHasPristineElements, 1);
    addFunction(vm, allowIfNotFuzz, "putDirectPropertyRun"_s, functionPutDirectPropertyRun, 3);
    addFunction(vm, allowIfNotFuzz, "clearLinkBufferStats"_s, functionClearLinkBufferStats, 0);
    addFunction(vm, allowIfNotFuzz, "linkBufferStats"_s, functionLinkBufferStats, 0);
    addFunction(vm, allowIfNotFuzz, "value"_s, functionValue, 1);
    addFunction(vm, allowIfNotFuzz, "getpid"_s, functionGetPID, 0);

    addFunction(vm, alwaysAllow, "haveABadTime"_s, functionHaveABadTime, 1);
    addFunction(vm, alwaysAllow, "isHavingABadTime"_s, functionIsHavingABadTime, 1);
    addFunction(vm, alwaysAllow, "makePropertiesImmutable"_s, functionMakePropertiesImmutable, 1);
    addFunction(vm, alwaysAllow, "hasImmutableProperties"_s, functionHasImmutableProperties, 1);

    addFunction(vm, allowIfNotFuzz, "callWithStackSize"_s, functionCallWithStackSize, 2);

    addFunction(vm, allowIfNotFuzz, "createGlobalObject"_s, functionCreateGlobalObject, 0);
    addFunction(vm, allowIfNotFuzz, "createGlobalProxy"_s, functionCreateProxy, 1);
    addFunction(vm, allowIfNotFuzz, "createRuntimeArray"_s, functionCreateRuntimeArray, 0);

    addFunction(vm, allowIfNotFuzz, "createImpureGetter"_s, functionCreateImpureGetter, 1);
    addFunction(vm, allowIfNotFuzz, "createCustomGetterObject"_s, functionCreateCustomGetterObject, 0);
    addFunction(vm, allowIfNotFuzz, "createDOMJITNodeObject"_s, functionCreateDOMJITNodeObject, 0);
    addFunction(vm, allowIfNotFuzz, "createDOMJITGetterObject"_s, functionCreateDOMJITGetterObject, 0);
    addFunction(vm, allowIfNotFuzz, "createDOMJITGetterNoEffectsObject"_s, functionCreateDOMJITGetterNoEffectsObject, 0);
    addFunction(vm, allowIfNotFuzz, "createDOMJITGetterComplexObject"_s, functionCreateDOMJITGetterComplexObject, 0);
    addFunction(vm, allowIfNotFuzz, "createDOMJITFunctionObject"_s, functionCreateDOMJITFunctionObject, 0);
    addFunction(vm, allowIfNotFuzz, "createDOMJITCheckJSCastObject"_s, functionCreateDOMJITCheckJSCastObject, 0);
    addFunction(vm, allowIfNotFuzz, "createDOMJITGetterBaseJSObject"_s, functionCreateDOMJITGetterBaseJSObject, 0);
    addFunction(vm, allowIfNotFuzz, "createBuiltin"_s, functionCreateBuiltin, 2);

    addFunction(vm, allowIfNotFuzz, "vmTaintedState"_s, functionVMTaintedState, 0);
    addFunction(vm, allowIfNotFuzz, "runTaintedString"_s, functionRunTaintedString, 1);

#if ENABLE(WEBASSEMBLY)
    addFunction(vm, allowIfNotFuzz, "createWasmStreamingParser"_s, functionCreateWasmStreamingParser, 0);
    addFunction(vm, allowIfNotFuzz, "createWasmStreamingCompilerForCompile"_s, functionCreateWasmStreamingCompilerForCompile, 0);
    addFunction(vm, allowIfNotFuzz, "createWasmStreamingCompilerForInstantiate"_s, functionCreateWasmStreamingCompilerForInstantiate, 0);
#endif
#if ENABLE(WEBASSEMBLY_DEBUGGER)
    addFunction(vm, allowIfNotFuzz, "hasDebuggerContinued"_s, functionHasDebuggerContinued, 0);
    addFunction(vm, allowIfNotFuzz, "createWasmStreamingCompilerForInstantiateWithURL"_s, functionCreateWasmStreamingCompilerForInstantiateWithURL, 2);
#endif
    addFunction(vm, allowIfNotFuzz, "createStaticCustomAccessor"_s, functionCreateStaticCustomAccessor, 0);
    addFunction(vm, allowIfNotFuzz, "createStaticCustomValue"_s, functionCreateStaticCustomValue, 0);
    addFunction(vm, allowIfNotFuzz, "createStaticDontDeleteDontEnum"_s, functionCreateStaticDontDeleteDontEnum, 0);
    addFunction(vm, allowIfNotFuzz, "createObjectDoingSideEffectPutWithoutCorrectSlotStatus"_s, functionCreateObjectDoingSideEffectPutWithoutCorrectSlotStatus, 0);
    addFunction(vm, allowIfNotFuzz, "createEmptyFunctionWithName"_s, functionCreateEmptyFunctionWithName, 1);
    addFunction(vm, allowIfNotFuzz, "getPrivateProperty"_s, functionGetPrivateProperty, 2);
    addFunction(vm, allowIfNotFuzz, "setImpureGetterDelegate"_s, functionSetImpureGetterDelegate, 2);

    addConstructibleFunction(vm, allowIfNotFuzz, "Root"_s, functionCreateRoot, 0);
    addConstructibleFunction(vm, allowIfNotFuzz, "Element"_s, functionCreateElement, 1);

    addFunction(vm, allowIfNotFuzz, "getElement"_s, functionGetElement, 1);

    addConstructibleFunction(vm, allowIfNotFuzz, "SimpleObject"_s, functionCreateSimpleObject, 0);
    addFunction(vm, allowIfNotFuzz, "getHiddenValue"_s, functionGetHiddenValue, 1);
    addFunction(vm, allowIfNotFuzz, "setHiddenValue"_s, functionSetHiddenValue, 2);

    addFunction(vm, allowIfNotFuzz, "shadowChickenFunctionsOnStack"_s, functionShadowChickenFunctionsOnStack, 0);
    addFunction(vm, allowIfNotFuzz, "setGlobalConstRedeclarationShouldNotThrow"_s, functionSetGlobalConstRedeclarationShouldNotThrow, 0);

    addFunction(vm, allowIfNotFuzz, "findTypeForExpression"_s, functionFindTypeForExpression, 2);
    addFunction(vm, allowIfNotFuzz, "returnTypeFor"_s, functionReturnTypeFor, 1);

    addFunction(vm, allowIfNotFuzz, "flattenDictionaryObject"_s, functionFlattenDictionaryObject, 1);

    addFunction(vm, allowIfNotFuzz, "dumpBasicBlockExecutionRanges"_s, functionDumpBasicBlockExecutionRanges , 0);
    addFunction(vm, allowIfNotFuzz, "hasBasicBlockExecuted"_s, functionHasBasicBlockExecuted, 2);
    addFunction(vm, allowIfNotFuzz, "basicBlockExecutionCount"_s, functionBasicBlockExecutionCount, 2);

    addFunction(vm, alwaysAllow, "enableDebuggerModeWhenIdle"_s, functionEnableDebuggerModeWhenIdle, 0);
    addFunction(vm, alwaysAllow, "disableDebuggerModeWhenIdle"_s, functionDisableDebuggerModeWhenIdle, 0);

    addFunction(vm, alwaysAllow, "deleteAllCodeWhenIdle"_s, functionDeleteAllCodeWhenIdle, 0);
    addFunction(vm, alwaysAllow, "shrinkFootprintWhenIdle"_s, functionShrinkFootprintWhenIdle, 1);
    addFunction(vm, alwaysAllow, "returnCodeToBytecodeCacheWhenIdle"_s, functionReturnCodeToBytecodeCacheWhenIdle, 1);
    addFunction(vm, alwaysAllow, "isGeneratorBodyCodeInBytecodeCache"_s, functionIsGeneratorBodyCodeInBytecodeCache, 1);
    addFunction(vm, alwaysAllow, "markedBlockStatistics"_s, functionMarkedBlockStatistics, 0);
    addFunction(vm, alwaysAllow, "decommittedMarkedBlockPagePoison"_s, functionDecommittedMarkedBlockPagePoison, 0);
#if USE(BUN_JSC_ADDITIONS)
    addFunction(vm, alwaysAllow, "evacuateAuxiliaryBlocks"_s, functionEvacuateAuxiliaryBlocks, 2);
#endif

    addFunction(vm, allowIfNotFuzz, "globalObjectCount"_s, functionGlobalObjectCount, 0);
    addFunction(vm, allowIfNotFuzz, "createModuleLoader"_s, functionCreateModuleLoader, 2);
    addFunction(vm, allowIfNotFuzz, "moduleLoaderImport"_s, functionModuleLoaderImport, 2);
    addFunction(vm, allowIfNotFuzz, "globalObjectForObject"_s, functionGlobalObjectForObject, 1);

    addFunction(vm, allowIfNotFuzz, "getGetterSetter"_s, functionGetGetterSetter, 2);
    addFunction(vm, allowIfNotFuzz, "loadGetterFromGetterSetter"_s, functionLoadGetterFromGetterSetter, 1);
    addFunction(vm, alwaysAllow, "createCustomTestGetterSetter"_s, functionCreateCustomTestGetterSetter, 1);
    addFunction(vm, allowIfNotFuzz, "createCustomTestGetterSetterWithSharedStructure"_s, functionCreateCustomTestGetterSetterWithSharedStructure, 0);
    addFunction(vm, allowIfNotFuzz, "installPropertyInlineCacheClearingWatchpointWithDeadOwner"_s, functionInstallPropertyInlineCacheClearingWatchpointWithDeadOwner, 3);

    addFunction(vm, allowIfNotFuzz, "deltaBetweenButterflies"_s, functionDeltaBetweenButterflies, 2);
    addFunction(vm, alwaysAllow, "maxPropertyOffset"_s, functionMaxPropertyOffset, 0);
    addFunction(vm, alwaysAllow, "propertyOffsetByteDisplacement"_s, functionPropertyOffsetByteDisplacement, 1);
    addFunction(vm, allowIfNotFuzz, "assertPropertyOffsetBoundIsEnforced"_s, functionAssertPropertyOffsetBoundIsEnforced, 0);
    
    addFunction(vm, alwaysAllow, "currentCPUTime"_s, functionCurrentCPUTime, 0);
    addFunction(vm, alwaysAllow, "totalGCTime"_s, functionTotalGCTime, 0);
    addFunction(vm, alwaysAllow, "helperThreadPoolStatistics"_s, functionHelperThreadPoolStatistics, 0);
    addFunction(vm, alwaysAllow, "warmUpMarkedBlocksAreEnabled"_s, functionWarmUpMarkedBlocksAreEnabled, 0);
    addFunction(vm, alwaysAllow, "warmUpMarkedBlockCount"_s, functionWarmUpMarkedBlockCount, 0);
    addFunction(vm, alwaysAllow, "setWarmUpMarkedBlockAllocationShouldFail"_s, functionSetWarmUpMarkedBlockAllocationShouldFail, 1);

    addFunction(vm, alwaysAllow, "parseCount"_s, functionParseCount, 0);

    addFunction(vm, alwaysAllow, "isWasmSupported"_s, functionIsWasmSupported, 0);
    addFunction(vm, alwaysAllow, "wasmCanonicalTypeCount"_s, functionWasmCanonicalTypeCount, 0);
    addFunction(vm, alwaysAllow, "wasmStructFieldOffsets"_s, functionWasmStructFieldOffsets, 1);
    addFunction(vm, alwaysAllow, "wasmStructPayloadSize"_s, functionWasmStructPayloadSize, 1);
    addFunction(vm, allowIfNotFuzz, "wasmCalleeIDs"_s, functionWasmCalleeIDs, 1);
    addFunction(vm, alwaysAllow, "make16BitStringIfPossible"_s, functionMake16BitStringIfPossible, 1);

    addFunction(vm, allowIfNotFuzz, "getStructureTransitionList"_s, functionGetStructureTransitionList, 1);
    addFunction(vm, allowIfNotFuzz, "getConcurrently"_s, functionGetConcurrently, 2);

    addFunction(vm, allowIfNotFuzz, "hasOwnLengthProperty"_s, functionHasOwnLengthProperty, 1);
    addFunction(vm, allowIfNotFuzz, "rejectPromiseAsHandled"_s, functionRejectPromiseAsHandled, 1);
    addFunction(vm, allowIfNotFuzz, "markPromiseAsHandled"_s, functionMarkPromiseAsHandled, 1);
    addFunction(vm, allowIfNotFuzz, "lastExceptionHasCapturedStack"_s, functionLastExceptionHasCapturedStack, 1);

    addFunction(vm, allowIfNotFuzz, "setUserPreferredLanguages"_s, functionSetUserPreferredLanguages, 1);
    addFunction(vm, allowIfNotFuzz, "icuVersion"_s, functionICUVersion, 0);
    addFunction(vm, allowIfNotFuzz, "icuMinorVersion"_s, functionICUMinorVersion, 0);
    addFunction(vm, allowIfNotFuzz, "icuHeaderVersion"_s, functionICUHeaderVersion, 0);
    addFunction(vm, alwaysAllow, "setHostTimeZone"_s, functionSetHostTimeZone, 1);
    addFunction(vm, alwaysAllow, "overrideDateNow"_s, functionOverrideDateNow, 1);

    addFunction(vm, alwaysAllow, "assertEnabled"_s, functionAssertEnabled, 0);
    addFunction(vm, alwaysAllow, "securityAssertEnabled"_s, functionSecurityAssertEnabled, 0);
    addFunction(vm, alwaysAllow, "asanEnabled"_s, functionAsanEnabled, 0);

    addFunction(vm, alwaysAllow, "isMemoryLimited"_s, functionIsMemoryLimited, 0);
    addFunction(vm, alwaysAllow, "uninstantiatedFunctionDeclarations"_s, functionUninstantiatedFunctionDeclarations, 1);
    addFunction(vm, alwaysAllow, "useJIT"_s, functionUseJIT, 0);
    addFunction(vm, alwaysAllow, "useDFGJIT"_s, functionUseDFGJIT, 0);
    addFunction(vm, alwaysAllow, "useFTLJIT"_s, functionUseFTLJIT, 0);
    addFunction(vm, alwaysAllow, "useRegExpJIT"_s, functionUseRegExpJIT, 0);
    addFunction(vm, alwaysAllow, "useOMGJIT"_s, functionUseOMGJIT, 0);
    addFunction(vm, alwaysAllow, "functionsSignReturnAddress"_s, functionFunctionsSignReturnAddress, 0);
    addFunction(vm, alwaysAllow, "returnAddressOfCallerIsSigned"_s, functionReturnAddressOfCallerIsSigned, 0);
    addFunction(vm, allowIfNotFuzz, "corruptSignatureOfReturnAddressOfCaller"_s, functionCorruptSignatureOfReturnAddressOfCaller, 0);
    addFunction(vm, alwaysAllow, "isGigacageEnabled"_s, functionIsGigacageEnabled, 0);

    addFunction(vm, allowIfNotFuzz, "toCacheableDictionary"_s, functionToCacheableDictionary, 1);
    addFunction(vm, allowIfNotFuzz, "toUncacheableDictionary"_s, functionToUncacheableDictionary, 1);
    addFunction(vm, allowIfNotFuzz, "makeGetterSetterSummaryBitStale"_s, functionMakeGetterSetterSummaryBitStale, 1);

    addFunction(vm, allowIfNotFuzz, "isPrivateSymbol"_s, functionIsPrivateSymbol, 1);
    addFunction(vm, allowIfNotFuzz, "isDefinitelyAtomString"_s, functionIsDefinitelyAtomString, 1);
    addFunction(vm, allowIfNotFuzz, "isAtomString"_s, functionIsAtomString, 1);
    addFunction(vm, allowIfNotFuzz, "dumpAndResetPasDebugSpectrum"_s, functionDumpAndResetPasDebugSpectrum, 0);
#if ENABLE(AOT)
    addFunction(vm, allowIfNotFuzz, "aotBuiltinMismatches"_s, functionAOTBuiltinMismatches, 0);
#endif

    addFunction(vm, alwaysAllow, "monotonicTimeNow"_s, functionMonotonicTimeNow, 0);
    addFunction(vm, alwaysAllow, "wallTimeNow"_s, functionWallTimeNow, 0);
    addFunction(vm, alwaysAllow, "approximateTimeNow"_s, functionApproximateTimeNow, 0);

    addFunction(vm, allowIfNotFuzz, "evaluateWithScopeExtension"_s, functionEvaluateWithScopeExtension, 1);

    addFunction(vm, alwaysAllow, "heapExtraMemorySize"_s, functionHeapExtraMemorySize, 0);
#if USE(BUN_JSC_ADDITIONS)
    addFunction(vm, alwaysAllow, "heapTotalBytesAllocated"_s, functionHeapTotalBytesAllocated, 0);
#endif
    addFunction(vm, alwaysAllow, "codeBlockCensus"_s, functionCodeBlockCensus, 0);

#if ENABLE(JIT)
    addFunction(vm, allowIfNotFuzz, "jitSizeStatistics"_s, functionJITSizeStatistics, 0);
    addFunction(vm, allowIfNotFuzz, "dumpJITSizeStatistics"_s, functionDumpJITSizeStatistics, 0);
    addFunction(vm, allowIfNotFuzz, "resetJITSizeStatistics"_s, functionResetJITSizeStatistics, 0);
#endif

    addFunction(vm, alwaysAllow, "allowDoubleShape"_s, functionAllowDoubleShape, 0);
    addFunction(vm, alwaysAllow, "ensureArrayStorage"_s, functionEnsureArrayStorage, 1);

#if PLATFORM(COCOA)
    addFunction(vm, allowIfNotFuzz, "setCrashLogMessage"_s, functionSetCrashLogMessage, 1);
#endif

    addFunction(vm, alwaysAllow, "assertFrameAligned"_s, functionAssertFrameAligned, 0);

    addFunction(vm, alwaysAllow, "callFromCPPAsFirstEntry"_s, functionCallFromCPPAsFirstEntry, 2);
    addFunction(vm, alwaysAllow, "callFromCPP"_s, functionCallFromCPP, 2);
    addFunction(vm, alwaysAllow, "cachedCallFromCPP"_s, functionCachedCallFromCPP, 2);
    addFunction(vm, alwaysAllow, "dumpLineBreakData"_s, functionDumpLineBreakData, 0);
    addFunction(vm, alwaysAllow, "weakCreate"_s, functionWeakCreate, 0);
    addFunction(vm, alwaysAllow, "weakBlockCount"_s, functionWeakBlockCount, 0);
#if USE(BUN_JSC_ADDITIONS)
    addFunction(vm, alwaysAllow, "createBufferAccessors"_s, functionCreateBufferAccessors, 0);
#endif

#if USE(BUN_JSC_ADDITIONS)
    addFunction(vm, alwaysAllow, "asyncContext"_s, functionAsyncContext, 0);
    addFunction(vm, alwaysAllow, "setAsyncContext"_s, functionSetAsyncContext, 1);
    addFunction(vm, alwaysAllow, "hasFilledSetsOfBuiltinNames"_s, functionHasFilledSetsOfBuiltinNames, 0);
#endif
#if ENABLE(FFI)
    addFunction(vm, allowIfNotFuzz, "ffiFunction"_s, functionFFIFunction, 4);
    addFunction(vm, allowIfNotFuzz, "ffiCallback"_s, functionFFICallback, 3);
    addFunction(vm, allowIfNotFuzz, "drainThreadsafeCallbacks"_s, functionDrainThreadsafeCallbacks, 0);
    addFunction(vm, allowIfNotFuzz, "ffiFixture"_s, functionFFIFixture, 1);
    addFunction(vm, allowIfNotFuzz, "ffiFixtures"_s, functionFFIFixtures, 0);
    addFunction(vm, allowIfNotFuzz, "ffiSignatureString"_s, functionFFISignatureString, 1);
    addFunction(vm, allowIfNotFuzz, "ffiRead"_s, functionFFIRead, 2);
    addFunction(vm, allowIfNotFuzz, "ffiWrite"_s, functionFFIWrite, 3);
    addFunction(vm, allowIfNotFuzz, "ffiCString"_s, functionFFICString, 1);
    addFunction(vm, allowIfNotFuzz, "ffiArenaDepth"_s, functionFFIArenaDepth, 0);
    addFunction(vm, allowIfNotFuzz, "ffiCompileCounts"_s, functionFFICompileCounts, 0);
#endif

    if (allowIfNotFuzz) {
        m_objectDoingSideEffectPutWithoutCorrectSlotStatusStructureID.set(vm, this, ObjectDoingSideEffectPutWithoutCorrectSlotStatus::createStructure(vm, globalObject, jsNull()));
        m_testCustomGetterSetterStructureID.set(vm, this, JSTestCustomGetterSetter::createStructure(vm, globalObject));
    }
}

void JSDollarVM::addFunction(VM& vm, JSGlobalObject* globalObject, ASCIILiteral name, NativeFunction function, unsigned arguments)
{
    DollarVMAssertScope assertScope;
    Identifier identifier = Identifier::fromString(vm, name);
    putDirect(vm, identifier, JSFunction::create(vm, globalObject, arguments, identifier.string(), function, ImplementationVisibility::Public), jsDollarVMPropertyAttributes);
}

void JSDollarVM::addConstructibleFunction(VM& vm, JSGlobalObject* globalObject, ASCIILiteral name, NativeFunction function, unsigned arguments)
{
    DollarVMAssertScope assertScope;
    Identifier identifier = Identifier::fromString(vm, name);
    putDirect(vm, identifier, JSFunction::create(vm, globalObject, arguments, identifier.string(), function, ImplementationVisibility::Public, NoIntrinsic, function), jsDollarVMPropertyAttributes);
}

void JSDollarVM::getOwnPropertyNames(JSObject* object, JSGlobalObject* globalObject, PropertyNameArrayBuilder& propertyNames, DontEnumPropertiesMode)
{
    Base::getOwnPropertyNames(object, globalObject, propertyNames, DontEnumPropertiesMode::Exclude);
}

template<typename Visitor>
void JSDollarVM::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSDollarVM* thisObject = uncheckedDowncast<JSDollarVM>(cell);
    Base::visitChildren(thisObject, visitor);
    visitor.append(thisObject->m_objectDoingSideEffectPutWithoutCorrectSlotStatusStructureID);
    visitor.append(thisObject->m_testCustomGetterSetterStructureID);
}

Structure* JSDollarVM::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    DollarVMAssertScope assertScope;
    return Structure::create(vm, globalObject, prototype, TypeInfo(ObjectType, StructureFlags), info());
}

DEFINE_VISIT_CHILDREN(JSDollarVM);
REFTRACKER_IMPL(StrongRefTracker, {
    JSC::initialize();
});

SUPPRESS_ASAN void JSGlobalObject::exposeDollarVM(VM& vm)
{
    RELEASE_ASSERT(g_jscConfig.restrictedOptionsEnabled && Options::useDollarVM());
    PropertySlot slot(this, PropertySlot::InternalMethodType::VMInquiry, &vm);
    if (getOwnPropertySlot(this, this, Identifiers::dollarVMPrivateName(), slot))
        return;

    JSDollarVM* dollarVM = JSDollarVM::create(vm, JSDollarVM::createStructure(vm, this, m_objectPrototype.get()));

    GlobalPropertyInfo extraStaticGlobals[] = {
        GlobalPropertyInfo(Identifiers::dollarVMPrivateName(), dollarVM, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly),
    };
    addStaticGlobals(extraStaticGlobals);

    putDirect(vm, Identifiers::dollarVMAtom(), dollarVM, static_cast<unsigned>(PropertyAttribute::DontEnum));
}

} // namespace JSC

IGNORE_WARNINGS_END

#endif // !USE(BUN_JSC_ADDITIONS) || BUN_ENABLE_JSDOLLARVM || defined(BUN_JSDOLLARVM_FORCE)
