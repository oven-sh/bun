#include "root.h"

#include "JSQuotaExceededError.h"

#include "ErrorCode.h"
#include "JSDOMAttribute.h"
#include "JSDOMBinding.h"
#include "JSDOMConstructor.h"
#include "JSDOMGlobalObjectInlines.h"
#include "JSDOMPrototype.h"
#include <wtf/text/MakeString.h>

namespace WebCore {
using namespace JSC;

static JSC_DECLARE_CUSTOM_GETTER(jsQuotaExceededError_quota);
static JSC_DECLARE_CUSTOM_GETTER(jsQuotaExceededError_requested);

using JSQuotaExceededErrorPrototype = JSDOMPrototype<JSQuotaExceededError>;
using JSQuotaExceededErrorDOMConstructor = JSDOMConstructor<JSQuotaExceededError>;

static std::optional<double> readAmount(JSGlobalObject* globalObject, ThrowScope& scope, JSObject* options, ASCIILiteral name)
{
    JSValue value = options->getIfPropertyExists(globalObject, Identifier::fromString(JSC::getVM(globalObject), name));
    RETURN_IF_EXCEPTION(scope, {});
    if (!value)
        return std::nullopt;
    double amount = value.toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!std::isfinite(amount)) {
        throwTypeError(globalObject, scope, makeString("Cannot convert options."_s, name, " to a double: the value is "_s, std::isnan(amount) ? "NaN"_s : "Infinity"_s));
        return {};
    }
    if (amount < 0) {
        throwRangeError(globalObject, scope, makeString("options."_s, name, " must not be negative"_s));
        return {};
    }
    return amount;
}

template<> JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES JSQuotaExceededErrorDOMConstructor::construct(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue messageValue = callFrame->argument(0);
    String message = messageValue.isUndefined() ? emptyString() : messageValue.toWTFString(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    std::optional<double> quota, requested;
    JSValue optionsValue = callFrame->argument(1);
    if (JSObject* options = optionsValue.getObject()) {
        quota = readAmount(lexicalGlobalObject, scope, options, "quota"_s);
        RETURN_IF_EXCEPTION(scope, {});
        requested = readAmount(lexicalGlobalObject, scope, options, "requested"_s);
        RETURN_IF_EXCEPTION(scope, {});
    } else if (!optionsValue.isUndefinedOrNull())
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "options"_s, "object"_s, optionsValue);

    if (quota && requested && *requested < *quota) {
        throwRangeError(lexicalGlobalObject, scope, "options.requested must not be less than options.quota"_s);
        return {};
    }

    JSObject* constructor = callFrame->jsCallee();
    Structure* structure = callFrame->newTarget() == constructor
        ? getDOMStructure<JSQuotaExceededError>(vm, *uncheckedDowncast<JSDOMGlobalObject>(constructor->globalObject()))
        : subclassStructure(lexicalGlobalObject, callFrame, getDOMStructure<JSQuotaExceededError>);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(JSQuotaExceededError::create(vm, structure, message, quota, requested, asObject(callFrame->newTarget())));
}
JSC_ANNOTATE_HOST_FUNCTION(JSQuotaExceededErrorDOMConstructorConstruct, JSQuotaExceededErrorDOMConstructor::construct);

template<> const ClassInfo JSQuotaExceededErrorDOMConstructor::s_info = { "QuotaExceededError"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSQuotaExceededErrorDOMConstructor) };

template<> void JSQuotaExceededErrorDOMConstructor::initializeProperties(VM& vm, JSDOMGlobalObject& globalObject)
{
    initializeBaseProperties(vm, 0, "QuotaExceededError"_s, JSQuotaExceededError::prototype(vm, globalObject));
}

static const HashTableValue JSQuotaExceededErrorPrototypeTableValues[] = {
    { "constructor"_s, static_cast<unsigned>(JSC::PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::GetterSetterType, JSQuotaExceededErrorPrototype::constructorGetter, 0 } },
    { "quota"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, jsQuotaExceededError_quota, 0 } },
    { "requested"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, jsQuotaExceededError_requested, 0 } },
};

template<> const ClassInfo JSQuotaExceededErrorPrototype::s_info = { "QuotaExceededError"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSQuotaExceededErrorPrototype) };

template<> void JSQuotaExceededErrorPrototype::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    Bun::reifyStaticPropertyTable(vm, JSQuotaExceededError::info(), JSQuotaExceededErrorPrototypeTableValues, *this);
    Bun::putToStringTagWithoutTransition(vm, this, info());
}

const ClassInfo JSQuotaExceededError::s_info = { "QuotaExceededError"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSQuotaExceededError) };

JSQuotaExceededError::JSQuotaExceededError(VM& vm, Structure* structure, const String& message, std::optional<double> quota, std::optional<double> requested)
    : Base(vm, structure, DOMException::create(message, "QuotaExceededError"_s))
    , m_quota(quota)
    , m_requested(requested)
{
}

JSQuotaExceededError* JSQuotaExceededError::create(VM& vm, Structure* structure, const String& message, std::optional<double> quota, std::optional<double> requested, JSObject* newTarget)
{
    auto* error = new (NotNull, allocateCell<JSQuotaExceededError>(vm)) JSQuotaExceededError(vm, structure, message, quota, requested);
    error->finishCreation(vm, newTarget);
    return error;
}

Structure* JSQuotaExceededError::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Bun::createClassStructure(vm, globalObject, prototype, TypeInfo(ErrorInstanceType, StructureFlags), info());
}

JSObject* JSQuotaExceededError::createPrototype(VM& vm, JSDOMGlobalObject& globalObject)
{
    return JSQuotaExceededErrorPrototype::create(vm, globalObject, JSDOMException::prototype(vm, globalObject));
}

JSValue JSQuotaExceededError::getConstructor(VM& vm, const JSGlobalObject* globalObject)
{
    return getDOMConstructor<JSQuotaExceededErrorDOMConstructor, DOMConstructorID::QuotaExceededError>(vm, *uncheckedDowncast<const JSDOMGlobalObject>(globalObject));
}

static inline JSValue jsQuotaExceededError_quotaGetter(JSGlobalObject&, JSQuotaExceededError& thisObject)
{
    auto quota = thisObject.quota();
    return quota ? jsNumber(*quota) : jsNull();
}

JSC_DEFINE_CUSTOM_GETTER(jsQuotaExceededError_quota, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName attributeName))
{
    return IDLAttribute<JSQuotaExceededError>::getOrThrowInvalidThis<jsQuotaExceededError_quotaGetter>(*lexicalGlobalObject, thisValue, attributeName);
}

static inline JSValue jsQuotaExceededError_requestedGetter(JSGlobalObject&, JSQuotaExceededError& thisObject)
{
    auto requested = thisObject.requested();
    return requested ? jsNumber(*requested) : jsNull();
}

JSC_DEFINE_CUSTOM_GETTER(jsQuotaExceededError_requested, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName attributeName))
{
    return IDLAttribute<JSQuotaExceededError>::getOrThrowInvalidThis<jsQuotaExceededError_requestedGetter>(*lexicalGlobalObject, thisValue, attributeName);
}

} // namespace WebCore
