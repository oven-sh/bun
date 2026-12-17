#include "config.h"
#include "JSReadableStream.h"

#include "BunClientData.h"
#include "DOMClientIsoSubspaces.h"
#include "DOMIsoSubspaces.h"
#include "ErrorCode.h"
#include "GeneratedEventTarget.h"
#include "JSDirectStreamSource.h"
#include "JSReadableStreamDefaultController.h"
#include "JSStreamTeeState.h"
#include "JSStreamsRuntime.h"
#include "JSDOMBinding.h"
#include "JSDOMConvertNumbers.h"
#include "JSDOMExceptionHandling.h"
#include "JSDOMGlobalObject.h"
#include "JSDOMGlobalObjectInlines.h"
#include "JSDOMPrototype.h"
#include "JSDOMWrapperCache.h"
#include "JSReadableStreamAsyncIterator.h"
#include "JSReadableStreamBYOBReader.h"
#include "JSReadableStreamDefaultReader.h"
#include "JSWritableStream.h"
#include "WebCoreJSClientData.h"
#include "WebStreamsHeapAnalyzer.h"
#include "WebStreamsInspectCustom.h"
#include "WebStreamsInternals.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/DOMAttributeGetterSetter.h>
#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSPromise.h>
#include <JavaScriptCore/Lookup.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/SlotVisitorMacros.h>
#include <JavaScriptCore/SubspaceInlines.h>

namespace WebCore {

using namespace JSC;
using namespace Bun::WebStreams;

static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_cancel);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_getReader);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_pipeThrough);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_pipeTo);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_tee);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_values);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_text);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_json);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_bytes);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_blob);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamStaticFunction_from);
static JSC_DECLARE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_locked);
static JSC_DECLARE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_nodeReadable);
static JSC_DECLARE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_nodeErrored);
static JSC_DECLARE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_nodeDisturbed);
static JSC_DECLARE_CUSTOM_GETTER(jsReadableStreamPrototype_nativePtrGetter);
static JSC_DECLARE_HOST_FUNCTION(jsReadableStreamPrototype_inspectCustom);

using JSReadableStreamPrototype = JSDOMPrototype<JSReadableStream>;

// WebIDL dictionary conversions. Each [[Get]] is observable and happens in alphabetical
// member order; a present, non-callable callback member throws during conversion.

struct ConvertedQueuingStrategy {
    QueuingStrategyDict dict {};
    // Bun deviation from WebIDL: `typeof rawHighWaterMark === "number"` before the ToNumber.
    bool rawHighWaterMarkIsNumber { false };
};

static ConvertedQueuingStrategy convertQueuingStrategy(JSC::VM& vm, JSGlobalObject* globalObject, JSValue strategy)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    ConvertedQueuingStrategy result;
    if (strategy.isUndefinedOrNull())
        return result;
    if (!strategy.isObject()) {
        Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "ReadableStream constructor takes an object as second argument, if any"_s);
        return result;
    }
    auto* strategyObject = asObject(strategy);
    auto& names = builtinNames(vm);

    JSValue highWaterMark = strategyObject->get(globalObject, names.highWaterMarkPublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!highWaterMark.isUndefined()) {
        result.rawHighWaterMarkIsNumber = highWaterMark.isNumber();
        double value = highWaterMark.toNumber(globalObject);
        RETURN_IF_EXCEPTION(scope, result);
        result.dict.highWaterMark = value;
    }

    JSValue size = strategyObject->get(globalObject, names.sizePublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!size.isUndefined()) {
        if (!size.isCallable()) {
            Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The queuing strategy's 'size' property must be a function"_s);
            return result;
        }
        result.dict.size = size;
    }
    return result;
}

// Bun extends the WebIDL `ReadableStreamType` enum with "direct".
enum class BunUnderlyingSourceType : uint8_t { None,
    Bytes,
    Direct };

struct ConvertedUnderlyingSource {
    UnderlyingSourceDict dict {};
    BunUnderlyingSourceType type { BunUnderlyingSourceType::None };
};

static ConvertedUnderlyingSource convertUnderlyingSource(JSC::VM& vm, JSGlobalObject* globalObject, JSValue underlyingSource)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    ConvertedUnderlyingSource result;
    if (underlyingSource.isUndefinedOrNull())
        return result;
    auto* sourceObject = asObject(underlyingSource);
    auto& names = builtinNames(vm);

    JSValue autoAllocateChunkSize = sourceObject->get(globalObject, names.autoAllocateChunkSizePublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!autoAllocateChunkSize.isUndefined()) {
        uint64_t value = convertToIntegerEnforceRange<uint64_t>(*globalObject, autoAllocateChunkSize);
        RETURN_IF_EXCEPTION(scope, result);
        result.dict.autoAllocateChunkSize = value;
    }

    JSValue cancel = sourceObject->get(globalObject, names.cancelPublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!cancel.isUndefined()) {
        if (!cancel.isCallable()) {
            Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The underlying source's 'cancel' property must be a function"_s);
            return result;
        }
        result.dict.cancel = cancel;
    }

    JSValue pull = sourceObject->get(globalObject, names.pullPublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!pull.isUndefined()) {
        if (!pull.isCallable()) {
            Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The underlying source's 'pull' property must be a function"_s);
            return result;
        }
        result.dict.pull = pull;
    }

    JSValue start = sourceObject->get(globalObject, names.startPublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!start.isUndefined()) {
        if (!start.isCallable()) {
            Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The underlying source's 'start' property must be a function"_s);
            return result;
        }
        result.dict.start = start;
    }

    JSValue type = sourceObject->get(globalObject, names.typePublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!type.isUndefined()) {
        auto typeString = type.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, result);
        if (typeString == "bytes"_s) {
            result.type = BunUnderlyingSourceType::Bytes;
            result.dict.type = ReadableStreamType::Bytes;
        } else if (typeString == "direct"_s)
            result.type = BunUnderlyingSourceType::Direct;
        else
            Bun::ERR::INVALID_ARG_VALUE(scope, globalObject, "source.type"_s, type);
    }
    return result;
}

struct ConvertedStreamPipeOptions {
    bool preventAbort { false };
    bool preventCancel { false };
    bool preventClose { false };
    JSC::JSObject* signal { nullptr };
};

static ConvertedStreamPipeOptions convertStreamPipeOptions(JSC::VM& vm, JSGlobalObject* globalObject, JSValue options)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    ConvertedStreamPipeOptions result;
    if (options.isUndefinedOrNull())
        return result;
    if (!options.isObject()) {
        Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The pipe options must be an object"_s);
        return result;
    }
    auto* optionsObject = asObject(options);

    JSValue preventAbort = optionsObject->get(globalObject, builtinNames(vm).preventAbortPublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!preventAbort.isUndefined())
        result.preventAbort = preventAbort.toBoolean(globalObject);

    JSValue preventCancel = optionsObject->get(globalObject, builtinNames(vm).preventCancelPublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!preventCancel.isUndefined())
        result.preventCancel = preventCancel.toBoolean(globalObject);

    JSValue preventClose = optionsObject->get(globalObject, builtinNames(vm).preventClosePublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!preventClose.isUndefined())
        result.preventClose = preventClose.toBoolean(globalObject);

    JSValue signal = optionsObject->get(globalObject, builtinNames(vm).signalPublicName());
    RETURN_IF_EXCEPTION(scope, result);
    if (!signal.isUndefined()) {
        auto* abortSignal = dynamicDowncast<Bun::Bindgen::Generated::JSAbortSignal>(signal);
        if (!abortSignal) {
            Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The pipe options' 'signal' property must be an AbortSignal"_s);
            return result;
        }
        result.signal = abortSignal;
    }
    return result;
}

// JSReadableStreamConstructor = JSStreamConstructor<JSReadableStream>.
// Every member specialization is declared before the ClassInfo (whose method table
// instantiates them).

template<> JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES JSReadableStreamConstructor::construct(JSGlobalObject*, CallFrame*);
template<> void JSReadableStreamConstructor::finishCreation(JSC::VM&, JSDOMGlobalObject&);
template<> GCClient::IsoSubspace* JSReadableStreamConstructor::subspaceForImpl(JSC::VM&);

template<> const ClassInfo JSReadableStreamConstructor::s_info = { "ReadableStream"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSReadableStreamConstructor) };

template<> GCClient::IsoSubspace* JSReadableStreamConstructor::subspaceForImpl(JSC::VM& vm)
{
    return WebCore::subspaceForImpl<JSReadableStreamConstructor, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForReadableStreamConstructor, m_subspaceForReadableStreamConstructor));
}

template<> void JSReadableStreamConstructor::finishCreation(VM& vm, JSDOMGlobalObject& globalObject)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    initializeBaseProperties(vm, 0, "ReadableStream"_s, JSReadableStream::prototype(vm, globalObject));

    auto* fromFunction = JSFunction::create(vm, &globalObject, 1, "from"_s, jsReadableStreamStaticFunction_from, ImplementationVisibility::Public, NoIntrinsic);
    putDirect(vm, vm.propertyNames->from, fromFunction, 0);

    m_instanceStructure.set(vm, this, getDOMStructure<JSReadableStream>(vm, globalObject));
}

template<> JSC::EncodedJSValue JSC_HOST_CALL_ATTRIBUTES JSReadableStreamConstructor::construct(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* constructor = uncheckedDowncast<JSReadableStreamConstructor>(callFrame->jsCallee());

    // `optional object underlyingSource`: missing => null; a present non-object is a TypeError.
    JSValue underlyingSource = callFrame->argument(0);
    if (underlyingSource.isUndefined())
        underlyingSource = jsNull();
    else if (!underlyingSource.isObject())
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "ReadableStream constructor takes an object as first argument"_s);

    // WebIDL converts the strategy ARGUMENT before the constructor steps convert the source.
    auto strategy = convertQueuingStrategy(vm, lexicalGlobalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});

    auto* structure = structureForNewTarget(vm, constructor, lexicalGlobalObject, asObject(callFrame->newTarget()));
    RETURN_IF_EXCEPTION(scope, {});
    auto* stream = JSReadableStream::create(vm, structure);

    auto source = convertUnderlyingSource(vm, lexicalGlobalObject, underlyingSource);
    RETURN_IF_EXCEPTION(scope, {});

    initializeReadableStream(stream);
    stream->m_bunHighWaterMarkIsNumber = strategy.rawHighWaterMarkIsNumber;
    if (strategy.dict.highWaterMark)
        stream->m_bunHighWaterMark = *strategy.dict.highWaterMark;

    switch (source.type) {
    case BunUnderlyingSourceType::Direct: {
        // Bun's close(reason) hook is not a dictionary member; it is converted like one.
        JSValue close = asObject(underlyingSource)->get(lexicalGlobalObject, builtinNames(vm).closePublicName());
        RETURN_IF_EXCEPTION(scope, {});
        if (!close.isUndefined() && !close.isCallable())
            return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The underlying source's 'close' property must be a function"_s);
        auto* directSource = JSDirectStreamSource::create(vm, JSStreamsRuntime::from(lexicalGlobalObject)->directStreamSourceStructure(defaultGlobalObject(lexicalGlobalObject)), underlyingSource,
            source.dict.pull ? source.dict.pull.getObject() : nullptr, source.dict.cancel ? source.dict.cancel.getObject() : nullptr, close.isUndefined() ? nullptr : close.getObject());
        // A direct stream has no controller yet; materializeIfNeeded() builds it on first use.
        stream->m_bunMode = BunStreamMode::DirectPending;
        stream->m_directSource.set(vm, stream, directSource);
        break;
    }
    case BunUnderlyingSourceType::Bytes: {
        if (strategy.dict.size)
            return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_VALUE_RangeError, "The queuing strategy of a readable byte stream cannot have a size function"_s);
        double highWaterMark = extractHighWaterMark(lexicalGlobalObject, strategy.dict, 0);
        RETURN_IF_EXCEPTION(scope, {});
        setUpReadableByteStreamControllerFromUnderlyingSource(lexicalGlobalObject, stream, underlyingSource, source.dict, highWaterMark);
        RETURN_IF_EXCEPTION(scope, {});
        break;
    }
    case BunUnderlyingSourceType::None: {
        auto* sizeAlgorithm = extractSizeAlgorithm(strategy.dict);
        double highWaterMark = extractHighWaterMark(lexicalGlobalObject, strategy.dict, 1);
        RETURN_IF_EXCEPTION(scope, {});
        setUpReadableStreamDefaultControllerFromUnderlyingSource(lexicalGlobalObject, stream, underlyingSource, source.dict, highWaterMark, sizeAlgorithm);
        RETURN_IF_EXCEPTION(scope, {});
        break;
    }
    }
    return JSValue::encode(stream);
}
JSC_ANNOTATE_HOST_FUNCTION(JSReadableStreamConstructorConstruct, JSReadableStreamConstructor::construct);

// JSReadableStreamPrototype

static const HashTableValue JSReadableStreamPrototypeTableValues[] = {
    { "constructor"_s, static_cast<unsigned>(JSC::PropertyAttribute::DontEnum), NoIntrinsic, { HashTableValue::GetterSetterType, JSReadableStreamPrototype::constructorGetter, 0 } },
    { "locked"_s, static_cast<unsigned>(JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::CustomAccessor), NoIntrinsic, { HashTableValue::GetterSetterType, jsReadableStreamPrototypeGetter_locked, 0 } },
    { "cancel"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_cancel, 0 } },
    { "getReader"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_getReader, 0 } },
    { "pipeThrough"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_pipeThrough, 1 } },
    { "pipeTo"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_pipeTo, 1 } },
    { "tee"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_tee, 0 } },
    { "values"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_values, 0 } },
    { "blob"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_blob, 0 } },
    { "bytes"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_bytes, 0 } },
    { "json"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_json, 0 } },
    { "text"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsReadableStreamPrototypeFunction_text, 0 } },
};

template<> const ClassInfo JSReadableStreamPrototype::s_info = { "ReadableStream"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSReadableStreamPrototype) };

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototype_inspectCustom, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue thisValue = callFrame->thisValue().toThis(lexicalGlobalObject, JSC::ECMAMode::strict());
    auto* thisObject = dynamicDowncast<JSReadableStream>(thisValue);
    if (!thisObject) [[unlikely]]
        return JSValue::encode(thisValue);
    JSObject* data = constructEmptyObject(lexicalGlobalObject);
    Bun::putDirectNamed(vm, data, "locked"_s, jsBoolean(isReadableStreamLocked(thisObject)));
    ASCIILiteral state;
    switch (thisObject->m_state) {
    case ReadableStreamState::Readable:
        state = "readable"_s;
        break;
    case ReadableStreamState::Closed:
        state = "closed"_s;
        break;
    case ReadableStreamState::Errored:
        state = "errored"_s;
        break;
    }
    Bun::putDirectNamed(vm, data, "state"_s, jsNontrivialString(vm, state));
    Bun::putDirectNamed(vm, data, "supportsBYOB"_s, jsBoolean(thisObject->m_controllerKind == ControllerKind::Byte));
    RELEASE_AND_RETURN(scope, Bun::WebStreams::customInspect(lexicalGlobalObject, callFrame, thisValue, "ReadableStream"_s, data));
}

template<> void JSReadableStreamPrototype::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    Bun::reifyStaticPropertyTable(vm, JSReadableStream::info(), JSReadableStreamPrototypeTableValues, *this);

    // @@asyncIterator is the SAME function object as values() (WebIDL async_iterable).
    JSValue valuesFunction = getDirect(vm, vm.propertyNames->builtinNames().valuesPublicName());
    putDirectWithoutTransition(vm, vm.propertyNames->asyncIteratorSymbol, valuesFunction, static_cast<unsigned>(JSC::PropertyAttribute::DontEnum));

    // Bun private-name accessor read by surviving builtins (`stream.$bunNativePtr`).
    auto& names = builtinNames(vm);
    putDirectCustomAccessor(vm, names.bunNativePtrPrivateName(), DOMAttributeGetterSetter::create(vm, jsReadableStreamPrototype_nativePtrGetter, nullptr, DOMAttributeAnnotation { JSReadableStream::info(), nullptr }), JSC::PropertyAttribute::CustomAccessor | JSC::PropertyAttribute::DOMAttribute | JSC::PropertyAttribute::DontDelete | JSC::PropertyAttribute::ReadOnly);

    const auto nodeStreamStateAttributes = JSC::PropertyAttribute::CustomAccessor | JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::ReadOnly;
    const auto nodeStreamStateAnnotation = DOMAttributeAnnotation { JSReadableStream::info(), nullptr };
    putDirectCustomAccessor(vm, Identifier::fromUid(vm.symbolRegistry().symbolForKey("nodejs.stream.readable"_s)), DOMAttributeGetterSetter::create(vm, jsReadableStreamPrototypeGetter_nodeReadable, nullptr, nodeStreamStateAnnotation), nodeStreamStateAttributes);
    putDirectCustomAccessor(vm, Identifier::fromUid(vm.symbolRegistry().symbolForKey("nodejs.stream.errored"_s)), DOMAttributeGetterSetter::create(vm, jsReadableStreamPrototypeGetter_nodeErrored, nullptr, nodeStreamStateAnnotation), nodeStreamStateAttributes);
    putDirectCustomAccessor(vm, Identifier::fromUid(vm.symbolRegistry().symbolForKey("nodejs.stream.disturbed"_s)), DOMAttributeGetterSetter::create(vm, jsReadableStreamPrototypeGetter_nodeDisturbed, nullptr, nodeStreamStateAnnotation), nodeStreamStateAttributes);

    Bun::WebStreams::installInspectCustom(vm, this, jsReadableStreamPrototype_inspectCustom);
    Bun::putToStringTagWithoutTransition(vm, this, info());
}

// JSReadableStream

const ClassInfo JSReadableStream::s_info = { "ReadableStream"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSReadableStream) };

JSReadableStream::JSReadableStream(VM& vm, Structure* structure)
    : Base(vm, structure)
{
}

void JSReadableStream::finishCreation(VM& vm)
{
    Base::finishCreation(vm);
    ASSERT(inherits(info()));
    // Bun snapshots the ambient AsyncContext at construction; source callbacks restore it.
    if (auto* asyncContextData = globalObject()->m_asyncContextData.get())
        m_asyncContext.set(vm, this, asyncContextData->getInternalField(0));
}

JSReadableStream* JSReadableStream::create(VM& vm, Structure* structure)
{
    auto* stream = new (NotNull, allocateCell<JSReadableStream>(vm)) JSReadableStream(vm, structure);
    stream->finishCreation(vm);
    return stream;
}

Structure* JSReadableStream::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue prototype)
{
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(ObjectType, StructureFlags), info());
}

JSObject* JSReadableStream::createPrototype(VM& vm, JSDOMGlobalObject& globalObject)
{
    return JSReadableStreamPrototype::create(vm, globalObject, globalObject.objectPrototype());
}

JSObject* JSReadableStream::prototype(VM& vm, JSDOMGlobalObject& globalObject)
{
    return getDOMPrototype<JSReadableStream>(vm, globalObject);
}

JSValue JSReadableStream::getConstructor(VM& vm, const JSGlobalObject* globalObject)
{
    return getDOMConstructor<JSReadableStreamConstructor, DOMConstructorID::ReadableStream>(vm, *uncheckedDowncast<const JSDOMGlobalObject>(globalObject));
}

GCClient::IsoSubspace* JSReadableStream::subspaceForImpl(VM& vm)
{
    return WebCore::subspaceForImpl<JSReadableStream, UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForReadableStream, m_subspaceForReadableStream));
}

DEFINE_VISIT_CHILDREN(JSReadableStream);

template<typename Visitor>
void JSReadableStream::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSReadableStream>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.appendHidden(thisObject->m_reader);
    visitor.appendHidden(thisObject->m_storedError);
    visitor.appendHidden(thisObject->m_controller);
    visitor.appendHidden(thisObject->m_nativePtr);
    visitor.appendHidden(thisObject->m_directSource);
    visitor.appendHidden(thisObject->m_asyncContext);
    visitor.appendHidden(thisObject->m_closedPromise);
}

void JSReadableStream::analyzeHeap(JSCell* cell, HeapAnalyzer& analyzer)
{
    auto* thisObject = uncheckedDowncast<JSReadableStream>(cell);
    auto& vm = cell->vm();
    Base::analyzeHeap(cell, analyzer);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->m_reader, "reader"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->m_storedError, "storedError"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->m_controller, "controller"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->m_nativePtr, "bunNativePtr"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->m_directSource, "directSource"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->m_asyncContext, "asyncContext"_s);
    analyzeBarrierEdge(vm, analyzer, cell, thisObject->m_closedPromise, "closedPromise"_s);
}

NEVER_INLINE void JSReadableStream::materializeSlow(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    const auto mode = m_bunMode;
    // A native sink locked this stream without a reader (ReadableStream__tryLockNative) and didn't start it.
    // Don't start its source here. The caller's acquire will fail on the lock.
    if (m_lockedWithoutReader)
        return;
    // Clear the mode BEFORE running the thunk so re-entrant consumers see it done.
    m_bunMode = BunStreamMode::Default;
    if (mode == BunStreamMode::DirectPending)
        setUpDirectStreamController(globalObject, this, DirectSinkKind::ArrayBuffer);
    else
        materializeNativeSource(globalObject, this);
    if (JSC::Exception* exception = scope.exception()) [[unlikely]] {
        // The lazy state is spent, so the failure goes on the stream (File API "get stream": a chunk that cannot be read errors it).
        TRY_CLEAR_EXCEPTION(scope, );
        webStreamControllerError(globalObject, this, exception->value());
        RETURN_IF_EXCEPTION(scope, );
        m_lazyStartFailed = true;
        // Still thrown: getReader(), tee() and pipeThrough() always threw it, and that throw is how a Bun.serve handler reaches error().
        throwException(globalObject, scope, exception);
    }
}

void JSReadableStream::materializeOrError(JSGlobalObject* globalObject)
{
    // The gate already errored the stream with what it throws.
    atStreamsBoundary(
        globalObject, [&] { materializeIfNeeded(globalObject); }, [](JSValue) {});
}

// Prototype host functions

JSC_DEFINE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_locked, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(thisValue));
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    return JSValue::encode(jsBoolean(isReadableStreamLocked(stream)));
}

JSC_DEFINE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_nodeReadable, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(thisValue));
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    return JSValue::encode(jsBoolean(stream->m_state == ReadableStreamState::Readable));
}

JSC_DEFINE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_nodeErrored, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(thisValue));
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    return JSValue::encode(jsBoolean(stream->m_state == ReadableStreamState::Errored));
}

JSC_DEFINE_CUSTOM_GETTER(jsReadableStreamPrototypeGetter_nodeDisturbed, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(thisValue));
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    return JSValue::encode(jsBoolean(stream->m_disturbed));
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_cancel, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseRejectedWith(lexicalGlobalObject, Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_THIS, "Value of \"this\" must be of type ReadableStream"_s))));
    if (isReadableStreamLocked(stream))
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseRejectedWith(lexicalGlobalObject, Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_STATE_TypeError, "Invalid state: ReadableStream is locked"_s))));
    auto* promise = readableStreamCancel(lexicalGlobalObject, stream, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(promise);
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_getReader, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);

    // ReadableStreamGetReaderOptions { ReadableStreamReaderMode mode; }
    bool isBYOB = false;
    JSValue options = callFrame->argument(0);
    if (!options.isUndefinedOrNull()) {
        if (!options.isObject())
            return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "options"_s, "object"_s, options);
        JSValue mode = asObject(options)->get(lexicalGlobalObject, builtinNames(vm).modePublicName());
        RETURN_IF_EXCEPTION(scope, {});
        if (!mode.isUndefined()) {
            auto modeString = mode.toWTFString(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (modeString != "byob"_s)
                return Bun::ERR::INVALID_ARG_VALUE(scope, lexicalGlobalObject, "options.mode"_s, mode);
            isBYOB = true;
        }
    }

    if (isBYOB) {
        auto* reader = acquireReadableStreamBYOBReader(lexicalGlobalObject, stream);
        RETURN_IF_EXCEPTION(scope, {});
        return JSValue::encode(reader);
    }

    stream->materializeIfNeeded(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto* reader = acquireReadableStreamDefaultReader(lexicalGlobalObject, stream);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(reader);
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_pipeThrough, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);

    // ReadableWritablePair { required ReadableStream readable; required WritableStream writable; }
    JSValue transform = callFrame->argument(0);
    if (!transform.isObject())
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "pipeThrough() expects an object with 'readable' and 'writable' properties"_s);
    auto* transformObject = asObject(transform);
    JSValue readableValue = transformObject->get(lexicalGlobalObject, builtinNames(vm).readablePublicName());
    RETURN_IF_EXCEPTION(scope, {});
    auto* transformReadable = dynamicDowncast<JSReadableStream>(readableValue);
    if (!transformReadable)
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The transform's 'readable' property must be a ReadableStream"_s);
    JSValue writableValue = transformObject->get(lexicalGlobalObject, builtinNames(vm).writablePublicName());
    RETURN_IF_EXCEPTION(scope, {});
    auto* transformWritable = dynamicDowncast<JSWritableStream>(writableValue);
    if (!transformWritable)
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "The transform's 'writable' property must be a WritableStream"_s);

    auto options = convertStreamPipeOptions(vm, lexicalGlobalObject, callFrame->argument(1));
    RETURN_IF_EXCEPTION(scope, {});

    if (isReadableStreamLocked(stream))
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_STATE_TypeError, "Invalid state: The ReadableStream is locked"_s);
    if (isWritableStreamLocked(transformWritable))
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_STATE_TypeError, "Invalid state: The WritableStream is locked"_s);

    auto* promise = readableStreamPipeTo(lexicalGlobalObject, stream, transformWritable, options.preventClose, options.preventAbort, options.preventCancel, options.signal);
    RETURN_IF_EXCEPTION(scope, {});
    markPromiseAsHandled(vm, promise);
    return JSValue::encode(transformReadable);
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_pipeTo, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseRejectedWith(lexicalGlobalObject, Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_THIS, "Value of \"this\" must be of type ReadableStream"_s))));
    auto* destination = dynamicDowncast<JSWritableStream>(callFrame->argument(0));
    if (!destination)
        RELEASE_AND_RETURN(scope, JSValue::encode(promiseRejectedWith(lexicalGlobalObject, Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "ReadableStream.prototype.pipeTo requires a WritableStream destination"_s))));

    // WebIDL: a promise-returning operation turns an argument-conversion failure into a rejection.
    RELEASE_AND_RETURN(scope, JSValue::encode(promiseFromSteps(lexicalGlobalObject, [&] -> JSPromise* {
        auto scope = DECLARE_THROW_SCOPE(vm);
        ConvertedStreamPipeOptions options = convertStreamPipeOptions(vm, lexicalGlobalObject, callFrame->argument(1));
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (isReadableStreamLocked(stream))
            RELEASE_AND_RETURN(scope, promiseRejectedWith(lexicalGlobalObject, Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_STATE_TypeError, "Invalid state: The ReadableStream is locked"_s)));
        if (isWritableStreamLocked(destination))
            RELEASE_AND_RETURN(scope, promiseRejectedWith(lexicalGlobalObject, Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_STATE_TypeError, "Invalid state: The WritableStream is locked"_s)));
        // A source that fails to start is an errored source: the pipe aborts the destination with its error.
        stream->materializeOrError(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        RELEASE_AND_RETURN(scope, readableStreamPipeTo(lexicalGlobalObject, stream, destination, options.preventClose, options.preventAbort, options.preventCancel, options.signal));
    })));
}

static EncodedJSValue teeIntoArray(JSGlobalObject* lexicalGlobalObject, JSReadableStream* stream, bool structuredCloneForBranch2)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(lexicalGlobalObject));
    auto branches = readableStreamTee(lexicalGlobalObject, stream, /* isBodyClone */ false);
    RETURN_IF_EXCEPTION(scope, {});
    if (structuredCloneForBranch2 && branches.first->m_controllerKind == ControllerKind::Default)
        uncheckedDowncast<JSStreamTeeState>(uncheckedDowncast<JSReadableStreamDefaultController>(branches.first->m_controller.get())->m_algorithms.algorithmContext.get())->m_structuredCloneForBranch2 = true;
    auto* array = constructEmptyArray(lexicalGlobalObject, nullptr, 2);
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(lexicalGlobalObject, 0, branches.first);
    RETURN_IF_EXCEPTION(scope, {});
    array->putDirectIndex(lexicalGlobalObject, 1, branches.second);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(array);
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_tee, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    RELEASE_AND_RETURN(scope, teeIntoArray(lexicalGlobalObject, stream, false));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionReadableStreamTee, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(lexicalGlobalObject));
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->argument(0));
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_ARG_INSTANCE(scope, lexicalGlobalObject, "stream"_s, "ReadableStream"_s, callFrame->argument(0));
    JSValue cloneForBranch2 = callFrame->argument(1);
    if (!cloneForBranch2.isUndefined() && !cloneForBranch2.isBoolean()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "cloneForBranch2"_s, "boolean"_s, cloneForBranch2);
    RELEASE_AND_RETURN(scope, teeIntoArray(lexicalGlobalObject, stream, cloneForBranch2.isTrue()));
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_values, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);

    // ReadableStreamIteratorOptions { boolean preventCancel = false; }
    bool preventCancel = false;
    JSValue options = callFrame->argument(0);
    if (!options.isUndefinedOrNull()) {
        if (!options.isObject())
            return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "values() options must be an object"_s);
        JSValue preventCancelValue = asObject(options)->get(lexicalGlobalObject, builtinNames(vm).preventCancelPublicName());
        RETURN_IF_EXCEPTION(scope, {});
        if (!preventCancelValue.isUndefined())
            preventCancel = preventCancelValue.toBoolean(lexicalGlobalObject);
    }

    stream->materializeIfNeeded(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto* domGlobalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* iterator = JSReadableStreamAsyncIterator::create(vm, getDOMStructure<JSReadableStreamAsyncIterator>(vm, *domGlobalObject));
    auto* reader = acquireReadableStreamDefaultReader(lexicalGlobalObject, stream);
    RETURN_IF_EXCEPTION(scope, {});
    iterator->m_reader.set(vm, iterator, reader);
    iterator->m_preventCancel = preventCancel;
    return JSValue::encode(iterator);
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamStaticFunction_from, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = readableStreamFromIterable(lexicalGlobalObject, callFrame->argument(0));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(stream);
}

// Bun-only prototype methods. Each is a one-line delegation.

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_text, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToText(lexicalGlobalObject, stream)));
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_json, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToJSON(lexicalGlobalObject, stream)));
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_bytes, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToBytes(lexicalGlobalObject, stream)));
}

JSC_DEFINE_HOST_FUNCTION(jsReadableStreamPrototypeFunction_blob, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(callFrame->thisValue());
    if (!stream) [[unlikely]]
        return Bun::ERR::INVALID_THIS(scope, lexicalGlobalObject, "ReadableStream"_s);
    RELEASE_AND_RETURN(scope, JSValue::encode(readableStreamToBlob(lexicalGlobalObject, stream)));
}

// Bun private-name accessor ($bunNativePtr).

JSC_DEFINE_CUSTOM_GETTER(jsReadableStreamPrototype_nativePtrGetter, (JSGlobalObject * lexicalGlobalObject, JSC::EncodedJSValue thisValue, PropertyName propertyName))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* stream = dynamicDowncast<JSReadableStream>(JSValue::decode(thisValue));
    if (!stream) [[unlikely]]
        return throwVMDOMAttributeGetterTypeError(lexicalGlobalObject, scope, JSReadableStream::info(), propertyName);
    JSValue nativePtr = stream->nativePtrForJS();
    return JSValue::encode(nativePtr.isEmpty() ? jsUndefined() : nativePtr);
}

} // namespace WebCore
