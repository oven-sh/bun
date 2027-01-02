#include "root.h"

#include "ZigGlobalObject.h"
#include "AsyncContextFrame.h"
#include "ErrorCode.h"
#include "GeneratedTimer.h"
#include "NodeV8Serdes.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSCast.h"
#include "JavaScriptCore/JSArrayBufferView.h"
#include "JavaScriptCore/JSArrayBuffer.h"
#include "headers-handwritten.h"
#include "streams/JSReadableByteStreamController.h"
#include "streams/JSReadableStream.h"
#include "streams/JSReadableStreamDefaultController.h"
#include "streams/JSReadableStreamReaderBase.h"
#include "streams/JSWritableStream.h"
#include "streams/JSWritableStreamDefaultController.h"
#include "streams/JSWritableStreamDefaultWriter.h"
#include "JSBuffer.h"
#include "MarkedList.h"
#include "Bindgen/JSStringUTF8View.h"
#include "webcore/streams/StreamQueue.h"
#include "webcore/streams/WebStreamsInternals.h"
#include <JavaScriptCore/MicrotaskQueue.h>
#include "node/JSNodeHTTPServerSocket.h"
#include <bun-usockets/src/internal/internal.h>
#include <bun-uws/src/AsyncSocketData.h>
#include <wtf/Deque.h>
#include <wtf/Float16.h>
#include <wtf/HashMap.h>
#include <wtf/StackTrace.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/text/AtomStringImpl.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringImpl.h>
#include <wtf/text/StringToIntegerConversion.h>
#include <wtf/text/WTFString.h>
#include <atomic>
#include <memory>
#if !OS(WINDOWS)
#include <pthread.h>
#include <sched.h>
#include <unistd.h>
#endif
#include <JavaScriptCore/HeapProfiler.h>
#include <JavaScriptCore/ObjectConstructor.h>
#if ENABLE(AOT)
#include "BunAOTCompile.h"
#include <JavaScriptCore/AOTBuiltinModules.h>
#include <JavaScriptCore/AOTBuiltinTable.h>
#include <JavaScriptCore/AOTBuiltinTableBindings.h>
#include <JavaScriptCore/AOTBuiltinTableRealm.h>
#include <JavaScriptCore/AOTNameClass.h>
#include <JavaScriptCore/JSNativeStdFunction.h>
#include "JS2Native.h"
#endif
#if BUSE(HARDENED_MALLOC)
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/LiteralParser.h>
#include <JavaScriptCore/MarkedSpaceInlines.h>
#include <JavaScriptCore/SubspaceInlines.h>
#endif

extern "C" BunString BunString__threadIsolatedCopy(const BunString* str);
extern "C" void BunString__makeThreadShareable(BunString* str);
extern "C" bool WTFStringImpl__isThreadShareable(const WTF::StringImpl* wtf);
#if BUSE(HARDENED_MALLOC)
extern "C" us_loop_t* uws_get_loop();
#endif

namespace Bun {

using namespace JSC;

JSC_DEFINE_HOST_FUNCTION(jsFunction_arrayBufferViewHasBuffer, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto value = callFrame->argument(0);
    auto view = uncheckedDowncast<WebCore::JSArrayBufferView>(value);
    return JSValue::encode(jsBoolean(view->hasArrayBuffer()));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_hasReifiedStatic, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto object = callFrame->argument(0).getObject();
    if (!object) {
        return JSValue::encode(jsBoolean(false));
    }

    if (object->hasNonReifiedStaticProperties()) {
        return JSValue::encode(jsBoolean(true));
    }

    return JSValue::encode(jsBoolean(false));
}

// Side-effect-free report of whether this binary was compiled with
// AddressSanitizer. Lets the test harness detect ASAN cheaply.
JSC_DEFINE_HOST_FUNCTION(jsFunction_isASANEnabled, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
#if ASAN_ENABLED
    return JSValue::encode(jsBoolean(true));
#else
    return JSValue::encode(jsBoolean(false));
#endif
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_heapProfilerHasSnapshot, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto* heapProfiler = JSC::getVM(globalObject).heapProfiler();
    return JSValue::encode(jsBoolean(heapProfiler && heapProfiler->mostRecentSnapshot()));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_readFreedStringUnderASAN, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
#if ASAN_ENABLED
    WTF::StringImpl* volatile freed = nullptr;
    {
        WTF::String string = WTF::makeString("freed "_s, callFrame->argumentCount());
        freed = string.impl();
    }
    return JSValue::encode(jsNumber(freed->length()));
#else
    return JSValue::encode(jsUndefined());
#endif
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_nativeStackTrace, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSValue::encode(jsString(globalObject->vm(), WTF::StackTrace::captureStackTrace(31)->toString()));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_describeRejectedValuesWithoutScript, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    describeRejectedValuesWithoutScriptForTesting();
    return JSValue::encode(jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_aotBuiltinMismatches, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSArray* result = constructEmptyArray(globalObject, nullptr);
    RETURN_IF_EXCEPTION(scope, {});
#if ENABLE(AOT)
    if (!JSC::AOT::BuiltinBindings::hasHost())
        Bun__AOT__registerHostBindings();
    for (auto& mismatch : JSC::AOT::BuiltinTable::singleton().mismatches(globalObject)) {
        result->push(globalObject, jsString(vm, mismatch.impl()));
        RETURN_IF_EXCEPTION(scope, {});
    }
#endif
    return JSValue::encode(result);
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_aotBuiltinEntries, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSValue::encode(JSC::AOT::BuiltinTable::singleton().describeForTesting(globalObject));
}

#if ENABLE(AOT)
// A function that passes its receiver and its arguments to the native code that compiled code calls for the overload without a function object.
static JSValue functionCallingDirectly(JSC::JSGlobalObject* globalObject, JSC::AOT::BuiltinOverloadID overload)
{
    using namespace JSC::AOT;
    std::optional<uint32_t> number = BuiltinBindings::directFunctionNumberOf(overload);
    if (!number)
        return jsUndefined();
    const BuiltinDirectFunctionBinding& binding = BuiltinBindings::directFunctionAt(*number);
    auto parameters = std::span(binding.parameters).first(binding.parameterCount);
    bool takesOnlyWords = std::ranges::all_of(parameters, [](BuiltinDirectValue parameter) {
        return parameter == BuiltinDirectValue::Realm || parameter == BuiltinDirectValue::Receiver || parameter == BuiltinDirectValue::Value || parameter == BuiltinDirectValue::ValueOrEmpty;
    });
    if (!takesOnlyWords)
        return jsUndefined();

    return JSNativeStdFunction::create(globalObject->vm(), globalObject, 0, {}, [&binding](JSGlobalObject* realm, CallFrame* frame) -> EncodedJSValue {
        std::array<uint64_t, BuiltinDirectFunctionBinding::maxParameterCount> words {};
        static_assert(words.size() == 6);
        size_t argument = 0;
        for (size_t index = 0; index < binding.parameterCount; ++index) {
            switch (binding.parameters[index]) {
            case BuiltinDirectValue::Realm:
                words[index] = std::bit_cast<uintptr_t>(realm);
                break;
            case BuiltinDirectValue::Receiver:
                words[index] = JSValue::encode(frame->thisValue());
                break;
            case BuiltinDirectValue::Value:
                words[index] = JSValue::encode(frame->argument(argument++));
                break;
            case BuiltinDirectValue::ValueOrEmpty:
                words[index] = JSValue::encode(argument < frame->argumentCount() ? frame->uncheckedArgument(argument) : JSValue());
                ++argument;
                break;
            default:
                RELEASE_ASSERT_NOT_REACHED();
            }
        }
        using Function = EncodedJSValue(SYSV_ABI*)(uint64_t, uint64_t, uint64_t, uint64_t, uint64_t, uint64_t);
        return reinterpret_cast<Function>(const_cast<void*>(binding.function))(words[0], words[1], words[2], words[3], words[4], words[5]);
    });
}
#endif

JSC_DEFINE_HOST_FUNCTION(jsFunction_aotBuiltinValue, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    using namespace JSC::AOT;
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    uint32_t index = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String part = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto& table = BuiltinTable::singleton();
    if (index >= table.builtinCount())
        return JSValue::encode(jsUndefined());
    if (!BuiltinBindings::hasHost())
        Bun__AOT__registerHostBindings();

    BuiltinID id(index);
    if (part.startsWith("direct:"_s)) {
        std::optional<uint32_t> position = parseInteger<uint32_t>(StringView(part).substring(7));
        uint32_t seen = 0;
        for (BuiltinOverloadID overload : table.overloadIDsOf(id)) {
            if (position && seen++ == *position)
                return JSValue::encode(functionCallingDirectly(globalObject, overload));
        }
        return JSValue::encode(jsUndefined());
    }
    if (table.at(id).kind == BuiltinKind::NativeBinding) {
        // What native code hands over by itself has no number: no text evaluates it.
        std::optional<uint16_t> hostNumber = BuiltinBindings::hostNumberOf(id);
        if (!hostNumber)
            return JSValue::encode(jsUndefined());
        RELEASE_AND_RETURN(scope, JSValue::encode(JS2Native::nativeBinding(globalObject, *hostNumber)));
    }

    auto key = part == "getter"_s ? BuiltinCellKey::getter(id) : part == "setter"_s ? BuiltinCellKey::setter(id)
                                                                                    : BuiltinCellKey::object(id);
    auto cell = findInRealm(globalObject, key);
    return JSValue::encode(cell ? JSValue(*cell) : jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_builtinFeatureUses, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
#if OS(DARWIN)
    constexpr auto platform = JSC::AOT::BuiltinPlatform::Darwin;
#elif OS(ANDROID)
    constexpr auto platform = JSC::AOT::BuiltinPlatform::Android;
#elif OS(LINUX)
    constexpr auto platform = JSC::AOT::BuiltinPlatform::Linux;
#elif OS(WINDOWS)
    constexpr auto platform = JSC::AOT::BuiltinPlatform::Windows;
#elif OS(FREEBSD)
    constexpr auto platform = JSC::AOT::BuiltinPlatform::FreeBSD;
#else
#error "The built-ins table has no platform for this operating system"
#endif
    return JSValue::encode(JSC::AOT::BuiltinTable::singleton().describeFeatureUsesForTesting(globalObject, platform));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_aotRunEveryLibraryModule, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    return JSValue::encode(JSC::AOT::evaluateEveryBuiltinModuleForTesting(globalObject));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_aotNameClass, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto text = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto utf8 = makeUTF8CString(text);
    auto nameClass = JSC::AOT::Typed::classifyName(byteCast<uint8_t>(utf8.span()));
    return JSValue::encode(jsNontrivialString(vm, String(JSC::AOT::Typed::nameOf(nameClass)).releaseImpl()));
}

// False where the allocator has no domains.
static bool isAmongBytes(const void* block)
{
    return WTF::mallocDomainOf(block) >= 0 && WTF::isInDomainOfBytesOrForeign(block);
}

// Whether the bytes of an ArrayBuffer or of a view lie where JSC allocates such bytes (and the characters of strings that own a buffer, and Bun its own bytes).
JSC_DEFINE_HOST_FUNCTION(jsFunction_bytesAreInDedicatedRange, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSValue value = callFrame->argument(0);
    const void* bytes = nullptr;
    if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(value))
        bytes = view->vector();
    else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(value))
        bytes = buffer->impl()->data();
    return JSValue::encode(jsBoolean(bytes && isAmongBytes(bytes)));
}

// Whether a block of the given size from either allocator that native code uses lies among bytes that scripts read and write.
JSC_DEFINE_HOST_FUNCTION(jsFunction_nativeBlockIsInDedicatedRange, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    double size = callFrame->argument(0).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!(size >= 0 && size <= GB))
        return throwVMRangeError(globalObject, scope, "The size must be between 0 and 1 GB"_s);
    void* fromWTF = WTF::fastMalloc(static_cast<size_t>(size));
    void* fromLibC = ::malloc(static_cast<size_t>(size));
    bool result = isAmongBytes(fromWTF) || isAmongBytes(fromLibC);
    ::free(fromLibC);
    WTF::fastFree(fromWTF);
    return JSValue::encode(jsBoolean(result));
}

#if BUSE(HARDENED_MALLOC)
namespace {
struct ObjectOfFastAllocatedClass {
    WTF_DEPRECATED_MAKE_STRUCT_FAST_ALLOCATED(ObjectOfFastAllocatedClass);
    void* pointers[6];
};
struct ObjectOfTZoneAllocatedClass {
    WTF_MAKE_STRUCT_TZONE_ALLOCATED(ObjectOfTZoneAllocatedClass);
    void* pointers[6];
};
struct ObjectOfPlainClass {
    void* pointers[6];
};
}
#endif

// Where the part of the first argument is that the second one names ("bytes" by default), or null. An "address" is a number, and stands for itself.
static const void* addressOfPart(JSC::JSGlobalObject* globalObject, JSC::CallFrame* callFrame)
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    JSValue value = callFrame->argument(0);
    WTF::String part = callFrame->argument(1).isUndefined() ? "bytes"_s : callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    const void* address = nullptr;
    if (part == "bytes"_s) {
        if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(value))
            address = view->vector();
        else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(value))
            address = buffer->impl()->data();
    } else if (part == "arrayBufferObject"_s) {
        if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(value))
            address = view->possiblySharedBuffer();
        else if (auto* buffer = dynamicDowncast<JSC::JSArrayBuffer>(value))
            address = buffer->impl();
    } else if (part == "string"_s || part == "characters"_s) {
        if (value.isString()) {
            auto string = asString(value)->value(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            auto* impl = string->get();
            if (impl && part == "string"_s)
                address = impl;
            else if (impl)
                address = impl->is8Bit() ? static_cast<const void*>(impl->span8().data()) : static_cast<const void*>(impl->span16().data());
        }
    } else if (part == "butterfly"_s) {
        if (auto* object = value.getObject())
            address = object->butterfly();
    } else if (part == "cell"_s) {
        if (value.isCell())
            address = value.asCell();
    } else if (part == "address"_s) {
        if (value.isNumber() && value.asNumber() >= 0 && value.asNumber() < 0x1p64)
            address = reinterpret_cast<const void*>(static_cast<uintptr_t>(value.asNumber()));
    }
    return address;
}

// The domain that holds it, or -1 if none does.
JSC_DEFINE_HOST_FUNCTION(jsFunction_domainOfBytes, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    const void* address = addressOfPart(globalObject, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsNumber(address ? WTF::mallocDomainOf(address) : -1));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_addressOfPart, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(JSC::getVM(globalObject));
    const void* address = addressOfPart(globalObject, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsNumber(static_cast<double>(reinterpret_cast<uintptr_t>(address))));
}

// The domains that the ways to allocate native memory lead to, and what the check of blocks that are handed to an ArrayBuffer has counted.
JSC_DEFINE_HOST_FUNCTION(jsFunction_domainsOfAllocators, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    JSObject* result = constructEmptyObject(globalObject);
#if BUSE(HARDENED_MALLOC)
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto put = [&](ASCIILiteral name, JSValue value) {
        result->putDirect(vm, Identifier::fromString(vm, name), value);
    };
    void* fromLibC = ::malloc(48);
    put("malloc"_s, jsNumber(WTF::mallocDomainOf(fromLibC)));
    ::free(fromLibC);
    auto* plain = new ObjectOfPlainClass;
    put("operatorNew"_s, jsNumber(WTF::mallocDomainOf(plain)));
    delete plain;
    void* fromWTF = WTF::fastMalloc(48);
    put("fastMalloc"_s, jsNumber(WTF::mallocDomainOf(fromWTF)));
    fromWTF = WTF::fastRealloc(fromWTF, 4000);
    put("fastRealloc"_s, jsNumber(WTF::mallocDomainOf(fromWTF)));
    WTF::fastFree(fromWTF);
    void* fromNothing = WTF::fastRealloc(nullptr, 48);
    put("fastReallocOfNull"_s, jsNumber(WTF::mallocDomainOf(fromNothing)));
    WTF::fastFree(fromNothing);
    void* stored = WTF::StorageMalloc::malloc(100);
    stored = WTF::fastRealloc(stored, 4000);
    put("storageAfterFastRealloc"_s, jsNumber(WTF::mallocDomainOf(stored)));
    WTF::fastFree(stored);
    WTF::Vector<uint8_t> bytes(100);
    put("storageOfVectorOfBytes"_s, jsNumber(WTF::mallocDomainOf(bytes.span().data())));
    WTF::Vector<Latin1Character> characters(100);
    put("storageOfVectorOfCharacters"_s, jsNumber(WTF::mallocDomainOf(characters.span().data())));
    // The object, which has a class operator new, and its storage.
    auto heapAllocatedVector = makeUnique<WTF::Vector<void*>>(100);
    put("heapAllocatedVector"_s, jsNumber(WTF::mallocDomainOf(heapAllocatedVector.get())));
    put("storageOfVectorOfPointers"_s, jsNumber(WTF::mallocDomainOf(heapAllocatedVector->span().data())));
    WTF::Deque<ObjectOfPlainClass> deque;
    deque.append(ObjectOfPlainClass {});
    put("storageOfDeque"_s, jsNumber(WTF::mallocDomainOf(&deque.first())));
    // Of numbers only: a table is storage whatever its keys are.
    WTF::HashMap<int, int> map;
    map.add(1, 1);
    put("tableOfHashMap"_s, jsNumber(WTF::mallocDomainOf(map.begin().get())));
    // Values of scripts: input chooses how many there are, and the numbers among them.
    MarkedArgumentBuffer values;
    for (unsigned i = 0; i < 100; ++i)
        values.append(jsNumber(i + 0.5));
    if (!values.hasOverflowed())
        put("spilledArguments"_s, jsNumber(WTF::mallocDomainOf(values.data())));
    JSObject* sparse = constructEmptyObject(globalObject);
    sparse->putDirectIndex(globalObject, 12288, jsNumber(0.5));
    RETURN_IF_EXCEPTION(scope, {});
    if (auto* map = sparse->butterfly()->arrayStorage()->m_sparseMap.get())
        put("tableOfSparseMap"_s, jsNumber(WTF::mallocDomainOf(&*map->begin())));
    WTF::Vector<JSValue> vectorOfValues(100);
    put("vectorOfValues"_s, jsNumber(WTF::mallocDomainOf(vectorOfValues.span().data())));
    WTF::Vector<WriteBarrier<Unknown>> vectorOfBarriers(100);
    put("vectorOfBarriers"_s, jsNumber(WTF::mallocDomainOf(vectorOfBarriers.span().data())));
    WTF::FixedVector<WriteBarrier<Unknown>> fixedVectorOfBarriers(100);
    put("fixedVectorOfBarriers"_s, jsNumber(WTF::mallocDomainOf(fixedVectorOfBarriers.span().data())));
    put("globalVariables"_s, jsNumber(WTF::mallocDomainOf(&globalObject->variableAt(ScopeOffset(0)))));
    MarkedList list(vm);
    list.pushEmpty(100);
    put("spilledMarkedList"_s, jsNumber(WTF::mallocDomainOf(list.begin())));
    // Chunks that scripts enqueue, and the queue of microtasks.
    WTF::Deque<WebStreams::ValueWithSize> chunksOfScripts;
    chunksOfScripts.append(WebStreams::ValueWithSize {});
    put("queueOfStream"_s, jsNumber(WTF::mallocDomainOf(&chunksOfScripts.first())));
    using MallocForMicrotasks = WTF::MallocForElements<JSC::QueuedTask, WTF::VectorBufferMalloc>;
    void* microtasks = MallocForMicrotasks::malloc(sizeof(JSC::QueuedTask));
    put("queueOfMicrotasks"_s, jsNumber(WTF::mallocDomainOf(microtasks)));
    MallocForMicrotasks::free(microtasks);
    // What JSON.parse notes of each value for a reviver lies among pointers and sizes, so it is no number of the text.
    JSONRanges ranges;
    WTF::Vector<JSONRanges::Entry> entries;
    auto chosen = JSValue::encode(jsNumber(0.1234));
    entries.append(JSONRanges::Entry { .value = ranges.record(JSValue::decode(chosen)) });
    put("rangesForReviverHoldNumber"_s, jsBoolean(memmem(entries.span().data(), entries.span().size_bytes(), &chosen, sizeof(chosen))));
    // Numbers that scripts choose bit by bit.
    WTF::Vector<WTF::Float16> halves(100);
    put("storageOfVectorOfFloat16"_s, jsNumber(WTF::mallocDomainOf(halves.span().data())));
    WTF::FixedVector<uint64_t, WTF::BufferMalloc> words(10);
    put("fixedVectorOfChosenWords"_s, jsNumber(WTF::mallocDomainOf(words.span().data())));
    // Engine's: a table of numbers, and one of pointers.
    WTF::FixedVector<int32_t> offsets(10);
    put("fixedVectorOfNumbers"_s, jsNumber(WTF::mallocDomainOf(offsets.span().data())));
    WTF::FixedVector<void*> pointers(10);
    put("fixedVectorOfPointers"_s, jsNumber(WTF::mallocDomainOf(pointers.span().data())));
    auto* fast = new ObjectOfFastAllocatedClass;
    put("fastAllocatedClass"_s, jsNumber(WTF::mallocDomainOf(fast)));
    delete fast;
    auto* tzone = new ObjectOfTZoneAllocatedClass;
    put("tzoneAllocatedClass"_s, jsNumber(WTF::mallocDomainOf(tzone)));
    delete tzone;
    put("vm"_s, jsNumber(WTF::mallocDomainOf(&vm)));
    // What comes in: an argument of a native function, what a peer sent in two parts, a stream, and bytes that another thread may write to.
    WTF::Vector<Latin1Character> latin1;
    latin1.fill(0xE9, 4000);
    Bindgen::JSStringUTF8View view;
    bool isConverted = view.initialize(*globalObject, jsString(vm, WTF::String(latin1.span()).releaseImpl()));
    RETURN_IF_EXCEPTION(scope, {});
    if (isConverted)
        put("utf8OfArgument"_s, jsNumber(WTF::mallocDomainOf(view.bytes().data())));
    uWS::PeerString fromPeer(100, 'a');
    put("stringOfPeer"_s, jsNumber(WTF::mallocDomainOf(fromPeer.data())));
    put("receiveBufferOfLoop"_s, jsNumber(WTF::mallocDomainOf(uws_get_loop()->data.recv_buf)));
    put("udpSendHeadersOfLoop"_s, jsNumber(WTF::mallocDomainOf(uws_get_loop()->data.send_buf)));
    WebStreams::ChunkBytes chunks(100);
    put("chunksOfStream"_s, jsNumber(WTF::mallocDomainOf(chunks.span().data())));
    auto copy = copySharedBytes(globalObject, scope, byteCast<uint8_t>(latin1.span()));
    RETURN_IF_EXCEPTION(scope, {});
    put("copyOfSharedBytes"_s, jsNumber(WTF::mallocDomainOf(copy.span().data())));
    put("adoptedBlocksMoved"_s, jsNumber(JSC::ArrayBufferContents::s_adoptedBlocksMoved.load()));
    put("borrowedBlocksAmongOtherData"_s, jsNumber(JSC::ArrayBufferContents::s_borrowedBlocksAmongOtherData.load()));
#endif
    return JSValue::encode(result);
}

// Counts the live cells of each kind that has a space of its own, and those that lie in the space of another kind. Undefined in a build where they all share one.
JSC_DEFINE_HOST_FUNCTION(jsFunction_cellsAmongOtherKinds, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
#if BUSE(HARDENED_MALLOC)
    auto& vm = JSC::getVM(globalObject);
    JSC::Heap& heap = vm.heap;
    struct Kind {
        ASCIILiteral name;
        JSC::Subspace* space;
        unsigned count { 0 };
        unsigned countElsewhere { 0 };
        unsigned countOfOthersHere { 0 };
    };
    Kind kinds[] = {
        { "arraysWithStorage"_s, &heap.arrayWithStorageSpace() },
        { "bigInts"_s, &heap.bigIntSpace() },
        { "savedFrames"_s, &heap.savedFrameSpace() },
        { "compactTables"_s, &heap.compactTableSpace() },
    };
    auto kindOf = [&](JSC::JSCell* cell) -> Kind* {
        if (cell->isHeapBigInt())
            return &kinds[1];
        if (cell->classInfo()->className == "SavedFrame"_s)
            return &kinds[2];
        if (cell->classInfo()->className == "CompactTable"_s)
            return &kinds[3];
        if (!cell->isObject())
            return nullptr;
        uintptr_t offsetOfStorage = std::bit_cast<uintptr_t>(asObject(cell)->butterfly()) - std::bit_cast<uintptr_t>(cell);
        return offsetOfStorage < cell->cellSize() ? &kinds[0] : nullptr;
    };
    {
        JSC::HeapIterationScope iterationScope(heap);
        heap.objectSpace().forEachLiveCell(iterationScope, [&](JSC::HeapCell* heapCell, JSC::HeapCell::Kind kindOfCell) {
            JSC::Subspace* space = heapCell->subspace();
            Kind* kind = isJSCellKind(kindOfCell) ? kindOf(static_cast<JSC::JSCell*>(heapCell)) : nullptr;
            if (kind) {
                ++kind->count;
                kind->countElsewhere += kind->space != space;
            }
            // An array that has outgrown its cell stays where it is, with its storage elsewhere. So does the object `arguments`.
            bool hasOutgrownCell = !kind && space == kinds[0].space && isJSCellKind(kindOfCell) && (dynamicDowncast<JSC::JSArray>(static_cast<JSC::JSCell*>(heapCell)) || static_cast<JSC::JSCell*>(heapCell)->classInfo()->className == "Arguments"_s);
            for (auto& other : kinds)
                other.countOfOthersHere += other.space == space && &other != kind && !hasOutgrownCell;
            return IterationStatus::Continue;
        });
    }
    JSObject* result = constructEmptyObject(globalObject);
    for (auto& kind : kinds) {
        JSObject* counts = constructEmptyObject(globalObject);
        counts->putDirect(vm, Identifier::fromString(vm, "count"_s), jsNumber(kind.count));
        counts->putDirect(vm, Identifier::fromString(vm, "elsewhere"_s), jsNumber(kind.countElsewhere));
        counts->putDirect(vm, Identifier::fromString(vm, "othersHere"_s), jsNumber(kind.countOfOthersHere));
        result->putDirect(vm, Identifier::fromString(vm, kind.name), counts);
    }
    return JSValue::encode(result);
#else
    UNUSED_PARAM(globalObject);
    return JSValue::encode(jsUndefined());
#endif
}

// Net refcount change on the *original* StringImpl after a BunString owning
// one ref to it goes through BunString__threadIsolatedCopy and both are
// released. 0 is correct; positive means the original was leaked.
JSC_DEFINE_HOST_FUNCTION(jsFunction_BunString_threadIsolatedCopyRefCountDelta, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    Ref<WTF::StringImpl> original = WTF::String::fromLatin1("BunString__threadIsolatedCopy leak test").releaseImpl().releaseNonNull();
    const unsigned before = original->refCount();

    original->ref();
    BunString str = { BunStringTag::WTFStringImpl, { .wtf = original.ptr() } };
    BunString copy = BunString__threadIsolatedCopy(&str);
    ASSERT(copy.tag == BunStringTag::WTFStringImpl && copy.impl.wtf != original.ptr());
    copy.impl.wtf->deref();
    str.impl.wtf->deref();

    const unsigned after = original->refCount();
    return JSValue::encode(jsNumber(static_cast<int32_t>(after) - static_cast<int32_t>(before)));
}

// Same for BunString__makeThreadShareable on an atom: it must swap in an
// isolated copy and release exactly the one ref the BunString held on the atom.
JSC_DEFINE_HOST_FUNCTION(jsFunction_BunString_makeThreadShareableRefCountDelta, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    Ref<WTF::StringImpl> original = WTF::AtomStringImpl::add(WTF::String::fromLatin1("BunString__makeThreadShareable leak test").impl()).releaseNonNull();
    ASSERT(original->isAtom());
    const unsigned before = original->refCount();

    original->ref();
    BunString str = { BunStringTag::WTFStringImpl, { .wtf = original.ptr() } };
    BunString__makeThreadShareable(&str);
    ASSERT(str.tag == BunStringTag::WTFStringImpl && str.impl.wtf != original.ptr() && !str.impl.wtf->isAtom());
    str.impl.wtf->deref();

    const unsigned after = original->refCount();
    return JSValue::encode(jsNumber(static_cast<int32_t>(after) - static_cast<int32_t>(before)));
}

// A string that several threads hold becomes an atom in place when one of them names a property with it. This shares a new string, makes it the atom as a property key does, and reports what it is before and after.
JSC_DEFINE_HOST_FUNCTION(jsFunction_BunString_makeThreadShareableThenAtomize, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    Ref<WTF::StringImpl> original = WTF::String::fromLatin1("BunString__makeThreadShareable then a property key").releaseImpl().releaseNonNull();

    original->ref();
    BunString str = { BunStringTag::WTFStringImpl, { .wtf = original.ptr() } };
    BunString__makeThreadShareable(&str);
    Ref<WTF::StringImpl> shared = adoptRef(*str.impl.wtf);

    JSObject* result = constructEmptyObject(globalObject);
    result->putDirect(vm, Identifier::fromString(vm, "sharedInPlace"_s), jsBoolean(shared.ptr() == original.ptr()));
    result->putDirect(vm, Identifier::fromString(vm, "wasHashed"_s), jsBoolean(shared->hasHash()));
    result->putDirect(vm, Identifier::fromString(vm, "wasAtom"_s), jsBoolean(shared->isAtom()));
    result->putDirect(vm, Identifier::fromString(vm, "wasThreadShareable"_s), jsBoolean(WTFStringImpl__isThreadShareable(shared.ptr())));

    RefPtr<WTF::AtomStringImpl> atom = WTF::AtomStringImpl::add(shared.ptr());
    result->putDirect(vm, Identifier::fromString(vm, "atomizedInPlace"_s), jsBoolean(atom.get() == shared.ptr()));
    result->putDirect(vm, Identifier::fromString(vm, "isAtom"_s), jsBoolean(shared->isAtom()));
    result->putDirect(vm, Identifier::fromString(vm, "isThreadShareable"_s), jsBoolean(WTFStringImpl__isThreadShareable(shared.ptr())));
    return JSValue::encode(result);
}

extern "C" void Bun__MemoryPressure__emit(JSC::JSGlobalObject* global, int level);
extern "C" bool Bun__MemoryPressure__isInstalled(JSC::JSGlobalObject* global);

// Synthetically fire process.on("memoryPressure") so tests can exercise the
// emit path without depending on real OS memory pressure.
JSC_DEFINE_HOST_FUNCTION(jsFunction_emitMemoryPressure, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto str = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    int level = str == "warning"_s ? 2 : 4;
    Bun__MemoryPressure__emit(defaultGlobalObject(globalObject), level);
    return encodedJSUndefined();
}

// Whether the per-VM memory-pressure watcher is currently installed, so tests
// can observe that process.on/off actually arm/disarm the OS backend.
JSC_DEFINE_HOST_FUNCTION(jsFunction_isMemoryPressureWatcherInstalled, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    return JSValue::encode(jsBoolean(Bun__MemoryPressure__isInstalled(defaultGlobalObject(globalObject))));
}

#if !OS(WINDOWS)
static void* spawnThreadsForTestingEntry(void* arg)
{
    return arg;
}

struct SpawnThreadsForTestingLoop {
    int32_t iterations;
    int fd;
    bool detached;
    // Lives on the caller's stack; each loop bumps it exactly once, after its first spawn attempt.
    std::atomic<int32_t>* runningLoops;
};

// Written at once: the exec this thread races may kill it microseconds later.
static void recordSpawnThreadsForTesting(int fd, const char* what, int value)
{
    char message[96];
    int length = snprintf(message, sizeof message, "%s %d\n", what, value);
    if (fd >= 0 && length > 0)
        (void)write(fd, message, static_cast<size_t>(length));
}

// Spawns `iterations` detached no-op threads; stops at and records the first failure.
static void* spawnThreadsForTestingLoop(void* arg)
{
    std::unique_ptr<SpawnThreadsForTestingLoop> loop(static_cast<SpawnThreadsForTestingLoop*>(arg));
    // Small detached stacks keep each spawn cheap (ASAN clears a whole stack's shadow at start).
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setstacksize(&attr, 64 * 1024);
    pthread_attr_setdetachstate(&attr, PTHREAD_CREATE_DETACHED);
    intptr_t result = 0;
    // The caller waits for this; it happens once the first spawn attempt has returned.
    bool reportedRunning = false;
    for (int32_t i = 0; i < loop->iterations; i++) {
        pthread_t thread;
        int rc = pthread_create(&thread, &attr, spawnThreadsForTestingEntry, nullptr);
        if (!reportedRunning) {
            reportedRunning = true;
            loop->runningLoops->fetch_add(1, std::memory_order_release);
        }
        if (rc != 0) {
            recordSpawnThreadsForTesting(loop->fd, "pthread_create failed: errno", rc);
            result = rc;
            break;
        }
    }
    if (!reportedRunning)
        loop->runningLoops->fetch_add(1, std::memory_order_release);
    pthread_attr_destroy(&attr);
    // A detached loop has no return value, so a test that expects the loop to outlive it
    // can see in the file when it ran out of iterations instead.
    if (loop->detached && result == 0)
        recordSpawnThreadsForTesting(loop->fd, "loop finished after spawning", loop->iterations);
    return reinterpret_cast<void*>(result);
}
#endif

// (iterations, fd, parallelism, detach): see spawnThreadsForTesting in internal-for-testing.ts.
JSC_DEFINE_HOST_FUNCTION(jsFunction_spawnThreadsForTesting, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
#if OS(WINDOWS)
    UNUSED_PARAM(globalObject);
    UNUSED_PARAM(callFrame);
    return JSValue::encode(jsNumber(0));
#else
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    int32_t iterations = callFrame->argument(0).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    int32_t fd = callFrame->argument(1).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    int32_t parallelism = callFrame->argument(2).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    bool detach = callFrame->argument(3).toBoolean(globalObject);
    if (parallelism < 1)
        parallelism = 1;
    if (parallelism > 64)
        parallelism = 64;

    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_setdetachstate(&attr, detach ? PTHREAD_CREATE_DETACHED : PTHREAD_CREATE_JOINABLE);
    std::atomic<int32_t> runningLoops { 0 };
    pthread_t loops[64];
    int32_t started = 0;
    int firstError = 0;
    for (; started < parallelism; started++) {
        // Owned by the loop thread.
        auto* loop = new SpawnThreadsForTestingLoop { iterations, fd, detach, &runningLoops };
        int rc = pthread_create(&loops[started], &attr, spawnThreadsForTestingLoop, loop);
        if (rc != 0) {
            delete loop;
            recordSpawnThreadsForTesting(fd, "loop thread pthread_create failed: errno", rc);
            firstError = rc;
            break;
        }
    }
    pthread_attr_destroy(&attr);
    // Every loop has made its first spawn attempt by the time this returns.
    while (runningLoops.load(std::memory_order_acquire) < started)
        sched_yield();
    if (!detach) {
        for (int32_t i = 0; i < started; i++) {
            void* result = nullptr;
            pthread_join(loops[i], &result);
            int rc = static_cast<int>(reinterpret_cast<intptr_t>(result));
            if (rc != 0 && firstError == 0)
                firstError = rc;
        }
    }
    return JSValue::encode(jsNumber(firstError));
#endif
}

// [controller, reader or writer]
JSC_DEFINE_HOST_FUNCTION(jsFunction_webStreamParts, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    JSValue value = callFrame->argument(0);
    MarkedArgumentBuffer parts;
    auto append = [&](JSCell* cell) { parts.append(cell ? JSValue(cell) : jsUndefined()); };
    if (auto* readable = dynamicDowncast<WebCore::JSReadableStream>(value)) {
        JSObject* controller = readable->m_controller.get();
        append(controller && (controller->inherits<WebCore::JSReadableStreamDefaultController>() || controller->inherits<WebCore::JSReadableByteStreamController>()) ? controller : nullptr);
        append(readable->m_reader.get());
    } else if (auto* writable = dynamicDowncast<WebCore::JSWritableStream>(value)) {
        append(writable->m_controller.get());
        append(writable->m_writer.get());
    }
    return JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), parts));
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_asyncContextOfTimer, (JSC::JSGlobalObject*, JSC::CallFrame* callFrame))
{
    JSValue callback;
    if (auto* timeout = dynamicDowncast<Bindgen::Generated::JSTimeout>(callFrame->argument(0)))
        callback = timeout->m_callback.get();
    else if (auto* immediate = dynamicDowncast<Bindgen::Generated::JSImmediate>(callFrame->argument(0)))
        callback = immediate->m_callback.get();
    auto* frame = callback ? dynamicDowncast<AsyncContextFrame>(callback) : nullptr;
    return JSValue::encode(frame ? frame->context.get() : jsUndefined());
}

JSC_DEFINE_HOST_FUNCTION(jsFunction_deserializeFromChannel, (JSC::JSGlobalObject * globalObject, JSC::CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    JSValue message = callFrame->argument(0);
    // deserializeFromChannel() takes a Uint8Array that it may zero.
    if (auto* view = dynamicDowncast<JSArrayBufferView>(message)) {
        message = WebCore::createBuffer(globalObject, view->span());
        RETURN_IF_EXCEPTION(scope, {});
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(deserializeFromChannel(defaultGlobalObject(globalObject), message)));
}

}

// For setSocketOptions(): the sockets that C++ classes own. Null for anything else, and for one that isn't connected.
extern "C" us_socket_t* Bun__usSocketForTesting(JSC::EncodedJSValue encodedValue)
{
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    if (auto* socket = dynamicDowncast<Bun::JSNodeHTTPServerSocket>(value))
        return socket->socket;
    return nullptr;
}
