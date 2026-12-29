#include "root.h"
#include "ErrorCode.h"
#include "GeneratedBlob.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/InternalFunction.h>
#include <JavaScriptCore/FunctionPrototype.h>
#include "JSDOMFile.h"
#include "RemovableFeatures.h"

using Bun::Bindgen::Generated::JSBlob;
using namespace JSC;

extern "C" SYSV_ABI void* JSDOMFile__construct(JSC::JSGlobalObject*, EncodedJSValue bits, EncodedJSValue name, EncodedJSValue options);
extern "C" SYSV_ABI bool JSDOMFile__hasInstance(EncodedJSValue, JSC::JSGlobalObject*, EncodedJSValue);

JSC_DECLARE_CUSTOM_GETTER(jsBlobPrototypeGetter_lastModified);
JSC_DECLARE_CUSTOM_GETTER(jsBlobPrototypeGetter_name);

class JSDOMFile : public JSC::InternalFunction {
    using Base = JSC::InternalFunction;

public:
    JSDOMFile(JSC::VM& vm, JSC::Structure* structure)
        : Base(vm, structure, call, construct)
    {
    }

    DECLARE_INFO;

    static constexpr unsigned StructureFlags = (Base::StructureFlags & ~ImplementsDefaultHasInstance) | ImplementsHasInstance;

    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        return &vm.internalFunctionSpace();
    }
    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype)
    {
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(InternalFunctionType, StructureFlags), info());
    }

    void finishCreation(JSC::VM& vm)
    {
        Base::finishCreation(vm, 2, "File"_s);
    }

    static JSDOMFile* create(JSC::VM& vm, JSGlobalObject* globalObject)
    {
        auto* zigGlobal = defaultGlobalObject(globalObject);
        auto structure = createStructure(vm, globalObject, Bun::Bindgen::constructorForClass<JSBlob>(zigGlobal));
        auto* object = new (NotNull, JSC::allocateCell<JSDOMFile>(vm)) JSDOMFile(vm, structure);
        object->finishCreation(vm);

        object->putDirect(vm, JSC::Identifiers::prototypeAtom(), zigGlobal->m_JSFileStructure.getInitializedOnMainThread(zigGlobal)->storedPrototypeObject(), JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::DontDelete | JSC::PropertyAttribute::ReadOnly | 0);

        return object;
    }

    static bool customHasInstance(JSObject* object, JSGlobalObject* globalObject, JSValue value)
    {
        if (!value.isObject())
            return false;

        // Note: this breaks [Symbol.hasInstance]
        // We must do this for now until we update the code generator to export classes
        return JSDOMFile__hasInstance(JSValue::encode(object), globalObject, JSValue::encode(value));
    }

    static JSC_HOST_CALL_ATTRIBUTES JSC::EncodedJSValue construct(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame)
    {
        BUN_REMOVABLE_HOST_FUNCTION_DEFINITION(Bodies, construct);
        auto& vm = JSC::getVM(lexicalGlobalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSObject* newTarget = asObject(callFrame->newTarget());
        bool isSubclass = newTarget != callFrame->jsCallee();
        auto* realm = isSubclass ? tryGetFunctionRealm(newTarget) : nullptr;
        auto* globalObject = defaultGlobalObject(realm ? realm : lexicalGlobalObject);
        Structure* structure = globalObject->m_JSFileStructure.getInitializedOnMainThread(globalObject);
        if (isSubclass) [[unlikely]] {
            structure = InternalFunction::createSubclassStructure(lexicalGlobalObject, newTarget, structure);
            RETURN_IF_EXCEPTION(scope, {});
        }

        if (callFrame->argumentCount() < 2) [[unlikely]]
            return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "new File(bits, name) expects at least 2 arguments"_s);

        void* ptr = JSDOMFile__construct(lexicalGlobalObject, JSValue::encode(callFrame->uncheckedArgument(0)), JSValue::encode(callFrame->uncheckedArgument(1)), JSValue::encode(callFrame->argument(2)));
        // Not RETURN_IF_EXCEPTION: it handles traps, and a termination thrown there would leak `ptr`.
        if (!ptr) [[unlikely]] {
            EXCEPTION_ASSERT(scope.exception());
            return {};
        }

        RELEASE_AND_RETURN(scope, JSValue::encode(Bun::JSFile::create(vm, structure, ptr)));
    }

    static JSC_HOST_CALL_ATTRIBUTES EncodedJSValue call(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame)
    {
        auto scope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
        throwTypeError(lexicalGlobalObject, scope, "Class constructor File cannot be invoked without 'new'"_s);
        return {};
    }
};

const JSC::ClassInfo JSDOMFile::s_info = { "File"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSDOMFile) };

namespace Bun {

const JSC::ClassInfo JSFile::s_info = { "File"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSFile) };

static JSC_DECLARE_CUSTOM_GETTER(jsFileConstructor);
static JSC_DEFINE_CUSTOM_GETTER(jsFileConstructor, (JSGlobalObject * globalObject, EncodedJSValue, PropertyName))
{
    return JSValue::encode(defaultGlobalObject(globalObject)->JSDOMFileConstructor());
}

static const HashTableValue JSFilePrototypeTableValues[] = {
    { "constructor"_s, static_cast<unsigned>(PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::GetterSetterType, jsFileConstructor, 0 } },
    { "name"_s, static_cast<unsigned>(PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor | PropertyAttribute::DOMAttribute), NoIntrinsic, { HashTableValue::GetterSetterType, jsBlobPrototypeGetter_name, 0 } },
    { "lastModified"_s, static_cast<unsigned>(PropertyAttribute::ReadOnly | PropertyAttribute::CustomAccessor | PropertyAttribute::DOMAttribute), NoIntrinsic, { HashTableValue::GetterSetterType, jsBlobPrototypeGetter_lastModified, 0 } },
};

JSFile* JSFile::create(VM& vm, Structure* structure, void* blob)
{
    auto* file = new (NotNull, allocateCell<JSFile>(vm)) JSFile(vm, structure, blob);
    file->finishCreation(vm);
    return file;
}

JSFile* JSFile::create(JSGlobalObject* lexicalGlobalObject, void* blob)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    return create(getVM(globalObject), globalObject->m_JSFileStructure.getInitializedOnMainThread(globalObject), blob);
}

Structure* JSFile::createStructure(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    JSC::recordRemovableTableEntry<JSFilePrototypeTableValues, Bun::Feature::Bodies, JSC::RemovedFeatureStub::Throw, jsBlobPrototypeGetter_name>();
    JSC::recordRemovableTableEntry<JSFilePrototypeTableValues, Bun::Feature::Bodies, JSC::RemovedFeatureStub::Throw, jsBlobPrototypeGetter_lastModified>();
    auto* prototype = Bun::Bindgen::createClassPrototype(vm, globalObject, Bun::Bindgen::prototypeForClass<Base>(globalObject), info(), JSFilePrototypeTableValues);
    Bun::putToStringTagWithoutTransition(vm, prototype, info());
    return Bun::createClassStructure(vm, globalObject, prototype, TypeInfo(static_cast<JSC::JSType>(WebCore::JSDOMWrapperType), StructureFlags), info(), NonArray);
}

extern "C" SYSV_ABI EncodedJSValue Bun__createJSFile(JSGlobalObject* globalObject, void* blob)
{
    return JSValue::encode(JSFile::create(globalObject, blob));
}

JSC::JSObject* createJSDOMFileConstructor(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    return JSDOMFile::create(vm, globalObject);
}

}
