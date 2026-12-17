#pragma once
#include "root.h"
#include "BunClientData.h"
#include "Bindgen/ExternTraits.h"
#include "Bindgen/IDLConvert.h"
#include "ErrorCode.h"
#include "JSDOMWrapper.h"
#include "JSDOMWrapperCache.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/InternalFunction.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSDestructibleObject.h>
#include <JavaScriptCore/Lookup.h>

namespace Bun::Bindgen {

// For a `type` that only a JSDestructibleObject has, whose ClassInfo is in the cell: no Structure load.
template<typename To, uint8_t type>
struct InheritsTraits {
    static constexpr std::optional<JSC::JSTypeRange> typeRange { std::nullopt };
    template<typename From>
    static inline bool inherits(From* from)
    {
        if (from->type() != static_cast<JSC::JSType>(type)) {
            ASSERT(!from->JSCell::inheritsSlow(To::info()));
            return false;
        }
        const JSC::ClassInfo* classInfo = uncheckedDowncast<const JSC::JSDestructibleObject>(from)->classInfo();
        ASSERT(classInfo == from->JSCell::classInfo());
        return classInfo == To::info();
    }
};

// For a class whose instances have a type that no other cell has.
template<typename To, uint8_t type>
struct InheritsByTypeTraits {
    static constexpr std::optional<JSC::JSTypeRange> typeRange { { static_cast<JSC::JSType>(type), static_cast<JSC::JSType>(type) } };

    template<typename From>
    static inline bool inherits(From* from)
    {
        return JSC::JSCastingHelpers::inheritsJSTypeImpl<To>(from, *typeRange);
    }
};

// The bound `this` of `value` as a `T`, or null if `value` is not a function bound to one.
template<typename T>
inline T* boundThisAs(JSC::JSValue value)
{
    auto* function = dynamicDowncast<JSC::JSBoundFunction>(value);
    return function ? dynamicDowncast<T>(function->boundThis()) : nullptr;
}

JSC::GCClient::IsoSubspace* createSubspaceForClass(JSC::VM&, unsigned classIndex, size_t cellSize);

inline JSC::GCClient::IsoSubspace* subspaceForClass(JSC::VM& vm, unsigned classIndex, size_t cellSize)
{
    if (auto* space = downcast<WebCore::JSVMClientData>(vm.clientData)->clientSubspaces().m_clientSubspaceForBindgenClass[classIndex]) [[likely]]
        return space;
    return createSubspaceForClass(vm, classIndex, cellSize);
}

// `bindgen::SharedPayload` in Rust: bytes that more than one object can hold. Each of them has the same `key`.
struct SharedPayload {
    // A stamp in memory that is never unmapped: the object can have let go of the bytes since it published the key.
    std::atomic<std::atomic<uint64_t>*> key;
    std::atomic<size_t> bytes;

    // For a heap snapshot, which shows the bytes for each object that holds them.
    size_t size() const { return key.load(std::memory_order_relaxed) ? bytes.load(std::memory_order_relaxed) : 0; }

    // The bytes for the first object with this key that the heap marks since its last full collection began, which
    // is when the heap zeroes the extra memory it has visited and moves to the next marking version. Else 0.
    template<typename Visitor>
    ALWAYS_INLINE size_t sizeToVisit(Visitor& visitor, JSC::JSCell* owner) const
    {
        // Any other visitor counts no extra memory.
        if constexpr (!std::is_same_v<Visitor, JSC::SlotVisitor>) {
            UNUSED_PARAM(visitor);
            UNUSED_PARAM(owner);
            return 0;
        } else {
            auto* stamp = key.load(std::memory_order_acquire);
            if (!stamp) [[likely]]
                return 0;
            size_t size = bytes.load(std::memory_order_acquire);
            // The JavaScript thread clears `key` before it writes `bytes`.
            if (key.load(std::memory_order_acquire) != stamp || !visitor.isFirstVisit())
                return 0;
            uint64_t cycle = (static_cast<uint64_t>(visitor.markingVersion()) << 32) | static_cast<uint32_t>(reinterpret_cast<uintptr_t>(&owner->vm()) >> 4);
            if (stamp->load(std::memory_order_relaxed) == cycle || stamp->exchange(cycle, std::memory_order_relaxed) == cycle)
                return 0;
            return size;
        }
    }
};

// Reports a field that holds a cell to a heap snapshot, as a property of that name.
void analyzeInternalField(JSC::JSCell*, JSC::HeapAnalyzer&, JSC::JSValue field, WTF::ASCIILiteral name);
// And what it holds, which it does not report itself.
void analyzeInternalField(JSC::JSCell*, JSC::HeapAnalyzer&, JSC::JSCellButterfly* field, WTF::ASCIILiteral name);

// Whether object[Symbol.iterator] is that function. False if it takes JavaScript to find out.
bool isIteratedBy(JSC::JSObject*, JSC::NativeFunction);

// What the JIT takes for SpecDoubleReal: a double even if it is an integer, and not NaN.
inline JSC::EncodedJSValue encodeRealNumber(double number)
{
    RELEASE_ASSERT(number == number);
    return JSC::JSValue::encode(JSC::jsDoubleNumber(number));
}

// The constructor object of every generated class that has one.
class JSClassConstructor final : public JSC::InternalFunction {
public:
    using Base = JSC::InternalFunction;
    DECLARE_INFO;

    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype)
    {
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::InternalFunctionType, StructureFlags), info());
    }

    // It inherits from `base`, the constructor of the class that this one extends, or from `Function.prototype`.
    static JSClassConstructor* create(JSC::VM&, JSC::JSGlobalObject*, WTF::ASCIILiteral name, JSC::NativeFunction call, JSC::NativeFunction construct, unsigned length, std::span<const JSC::HashTableValue>, JSC::JSObject* prototype, JSC::JSObject* base = nullptr);

private:
    JSClassConstructor(JSC::VM&, JSC::Structure*, JSC::NativeFunction call, JSC::NativeFunction construct);
};

// A class called without `new`.
JSC_DECLARE_HOST_FUNCTION(callJSClassConstructor);

// `new` on a class that only native code makes.
JSC_DECLARE_HOST_FUNCTION(illegalConstructor);

// A plain object with the properties of the table, that inherits from `prototypeBase`.
JSC::JSObject* createClassPrototype(JSC::VM&, JSC::JSGlobalObject*, JSC::JSObject* prototypeBase, const JSC::ClassInfo*, std::span<const JSC::HashTableValue>);

JSC::Structure* structureForClass(JSC::JSGlobalObject*, unsigned classIndex);
JSC::JSObject* prototypeForClass(JSC::JSGlobalObject*, unsigned classIndex);
JSC::JSObject* constructorForClass(JSC::JSGlobalObject*, unsigned classIndex);
template<typename T> JSC::Structure* structureForClass(JSC::JSGlobalObject* globalObject) { return structureForClass(globalObject, T::classIndex); }
template<typename T> JSC::JSObject* prototypeForClass(JSC::JSGlobalObject* globalObject) { return prototypeForClass(globalObject, T::classIndex); }
template<typename T> JSC::JSObject* constructorForClass(JSC::JSGlobalObject* globalObject) { return constructorForClass(globalObject, T::classIndex); }
// A new instance of a `refCounted` class. Takes the caller's ref on `wrapped`.
template<typename T> T* createWrapper(JSC::JSGlobalObject* globalObject, void* wrapped) { return T::create(JSC::getVM(globalObject), structureForClass<T>(globalObject), wrapped); }
// The class's own, or one for `new.target` (a subclass, Reflect.construct). May throw.
JSC::Structure* structureForNewTarget(JSC::JSGlobalObject*, JSC::CallFrame*, unsigned classIndex);
// The same for a `webIDL` class, which also throws if `new.target` is a revoked Proxy.
template<typename T> JSC::Structure* structureForNewTargetAsWebIDL(JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame)
{
    auto structureIn = [](JSC::VM&, Zig::GlobalObject& realm) { return realm.m_bindgenAdditions.m_classes[T::classIndex].get(&realm); };
    JSC::JSObject* constructor = callFrame->jsCallee();
    if (callFrame->newTarget() != constructor) [[unlikely]]
        return WebCore::subclassStructure(globalObject, callFrame, structureIn);
    return structureIn(JSC::getVM(globalObject), *uncheckedDowncast<Zig::GlobalObject>(constructor->globalObject()));
}

}
