

#include "root.h"

#include "ZigGlobalObject.h"
#include "WebCoreJSBuiltins.h"
#include "JavaScriptCore/ExceptionHelpers.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/Error.h"
#include "JavaScriptCore/JSArrayBufferView.h"
#include "JavaScriptCore/JSCell.h"
#include "JavaScriptCore/JSGlobalObject.h"
#include "BufferEncodingType.h"
#include "JavaScriptCore/JSCJSValue.h"

#include "JSBuffer.h"
#include "DecodedString.h"
#include "BunString.h"

#include "JavaScriptCore/ArgList.h"
#include "JavaScriptCore/ExceptionScope.h"

#include "ExtendedDOMClientIsoSubspaces.h"
#include "ExtendedDOMIsoSubspaces.h"
#include "IDLTypes.h"
// #include "JSBlob.h"
#include "JSDOMBinding.h"
#include "JSDOMConvertBase.h"
#include "JSDOMConvertInterface.h"
#include "JSDOMConvertStrings.h"
#include "JSDOMExceptionHandling.h"
#include "JSDOMGlobalObject.h"
#include "JSDOMGlobalObjectInlines.h"
#include "JSDOMOperation.h"
#include "JSDOMWrapperCache.h"
#include "GeneratedDomContext.h"
#include "WebCoreJSClientData.h"
#include <JavaScriptCore/FunctionPrototype.h>
#include <JavaScriptCore/HeapAnalyzer.h>

#include <JavaScriptCore/JSFunction.h>
#include <JavaScriptCore/InternalFunction.h>
#include <JavaScriptCore/LazyClassStructure.h>
#include <JavaScriptCore/LazyClassStructureInlines.h>
#include <JavaScriptCore/FunctionPrototype.h>

#include <JavaScriptCore/JSDestructibleObjectHeapCellType.h>
#include <JavaScriptCore/SlotVisitorMacros.h>
#include <JavaScriptCore/SubspaceInlines.h>
#include <wtf/MathExtras.h>
#include <wtf/GetPtr.h>
#include <wtf/PointerPreparations.h>
#include <wtf/URL.h>
#include <wtf/text/Base64.h>
#include <wtf/text/WTFString.h>
#include <JavaScriptCore/BuiltinNames.h>

#include "JSBufferEncodingType.h"
#include "BunProcess.h"
#include "ErrorCode.h"
#include "FormatStackTraceForJS.h"
#include <JavaScriptCore/StackVisitor.h>
#include "NodeValidator.h"
#include "wtf/Assertions.h"
#include "wtf/Forward.h"
#include <JavaScriptCore/JSBase.h>
#if ENABLE(MEDIA_SOURCE)
#include "BufferMediaSource.h"
#include "JSMediaSource.h"
#endif

#if OS(WINDOWS)
#include <windows.h>
#endif

#include <JavaScriptCore/DOMJITAbstractHeap.h>
#include <JavaScriptCore/DFGAbstractHeap.h>

// #include <JavaScriptCore/JSTypedArrayViewPrototype.h>
#include <JavaScriptCore/BufferAccessorRegistry.h>
#include <JavaScriptCore/JSArrayBufferViewInlines.h>
#include <JavaScriptCore/MathCommon.h>
#include <wtf/FlipBytes.h>
#include <wtf/UnalignedAccess.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSObjectInlines.h>

extern "C" bool Bun__Node__ZeroFillBuffers;

// SIMD-optimized search functions from highway_strings.cpp
extern "C" void* highway_memmem(const uint8_t* haystack, size_t haystack_len, const uint8_t* needle, size_t needle_len);
extern "C" size_t highway_memrmem(const uint8_t* haystack, size_t haystack_len, const uint8_t* needle, size_t needle_len);
extern "C" size_t highway_memmem16(const uint16_t* haystack, size_t haystack_len, const uint16_t* needle, size_t needle_len);
extern "C" size_t highway_memrmem16(const uint16_t* haystack, size_t haystack_len, const uint16_t* needle, size_t needle_len);
extern "C" void highway_bswap16(uint8_t* data, size_t len);
extern "C" void highway_bswap32(uint8_t* data, size_t len);
extern "C" void highway_bswap64(uint8_t* data, size_t len);
extern "C" size_t highway_index_of_char(const uint8_t* haystack, size_t haystack_len, uint8_t needle);
extern "C" size_t highway_last_index_of_char(const uint8_t* haystack, size_t haystack_len, uint8_t needle);
static constexpr size_t kHighwayNotFound = ~static_cast<size_t>(0);

// export fn Bun__inspect_singleline(globalThis: *JSGlobalObject, value: JSValue) bun.String
extern "C" BunString Bun__inspect_singleline(Zig::GlobalObject* globalObject, JSC::JSValue value);

using namespace JSC;
using namespace WebCore;

static_assert(std::is_same_v<JSBigInt::Digit, uint64_t>, "all Buffer BigInt functions assume bigint digits are 64 bits");

JSC_DECLARE_HOST_FUNCTION(constructJSBuffer);
JSC_DECLARE_HOST_FUNCTION(callJSBuffer);

JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_alloc);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_allocUnsafe);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_allocUnsafeSlow);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_byteLength);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_stringLength);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_compare);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_concat);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_copyBytesFrom);
JSC_DECLARE_HOST_FUNCTION(jsBufferConstructorFunction_isEncoding);

JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_compare);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_copy);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_equals);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_fill);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_includes);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_indexOf);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_inspect);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_lastIndexOf);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_swap16);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_swap32);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_swap64);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_toString);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_slice);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_subarray);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_write);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigInt64LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigInt64BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigUInt64LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigUInt64BE);

// Fixed-width readers / writers. Each is registered as a JSC "buffer accessor" (BufferAccessorIntrinsic +
// runtime/BufferAccessorRegistry.h) so DFG/FTL compile call sites into bounds-checked loads / stores.
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readInt8);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readUInt8);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readInt16LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readInt16BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readUInt16LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readUInt16BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readInt32LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readInt32BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readUInt32LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readUInt32BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readFloatLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readFloatBE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readDoubleLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readDoubleBE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readBigInt64LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readBigInt64BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readBigUInt64LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readBigUInt64BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeInt8);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUInt8);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeInt16LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeInt16BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUInt16LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUInt16BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeInt32LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeInt32BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUInt32LE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUInt32BE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeFloatLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeFloatBE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeDoubleLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeDoubleBE);
// Variable-width (byteLength 1..6) readers / writers. JIT-inlined when byteLength is a constant 1, 2 or 4.
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readIntLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readIntBE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readUIntLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_readUIntBE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeIntLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeIntBE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUIntLE);
JSC_DECLARE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUIntBE);

extern "C" EncodedJSValue WebCore_BufferEncodingType_toJS(JSC::JSGlobalObject* lexicalGlobalObject, WebCore::BufferEncodingType encoding)
{
    return JSC::JSValue::encode(WebCore::convertEnumerationToJS(*lexicalGlobalObject, encoding));
}

namespace Bun {

// Use a JSString* here to avoid unnecessarily joining the rope string.
// If we're only getting the length property, it won't join the rope string.
std::optional<size_t> byteLength(JSC::JSString* str, JSC::JSGlobalObject* lexicalGlobalObject, WebCore::BufferEncodingType encoding)
{
    if (str->length() == 0)
        return 0;

    switch (encoding) {

    case WebCore::BufferEncodingType::ucs2:
    case WebCore::BufferEncodingType::utf16le: {
        // https://github.com/nodejs/node/blob/e676942f814915b2d24fc899bb42dc71ae6c8226/lib/buffer.js#L600
        return str->length() * 2;
    }

    case WebCore::BufferEncodingType::latin1:
    case WebCore::BufferEncodingType::ascii: {
        // https://github.com/nodejs/node/blob/e676942f814915b2d24fc899bb42dc71ae6c8226/lib/buffer.js#L627
        return str->length();
    }

    case WebCore::BufferEncodingType::base64:
    case WebCore::BufferEncodingType::base64url: {
        int64_t length = str->length();
        const auto view = str->view(lexicalGlobalObject);
        if (view->isNull()) [[unlikely]] {
            return std::nullopt;
        }

        if (view->is8Bit()) {
            const auto span = view->span8();
            if (span.data()[length - 1] == 0x3D) {
                length--;

                if (length > 1 && span.data()[length - 1] == '=')
                    length--;
            }
        } else {
            const auto span = view->span16();
            if (span.data()[length - 1] == 0x3D) {
                length--;

                if (length > 1 && span.data()[length - 1] == '=')
                    length--;
            }
        }

        // https://github.com/nodejs/node/blob/e676942f814915b2d24fc899bb42dc71ae6c8226/lib/buffer.js#L579
        return static_cast<size_t>((length * 3) >> 2);
    }

    case WebCore::BufferEncodingType::hex: {
        return str->length() >> 1;
    }

    case WebCore::BufferEncodingType::utf8: {
        const auto view = str->view(lexicalGlobalObject);
        if (view->isNull()) [[unlikely]] {
            return std::nullopt;
        }

        if (view->is8Bit()) {
            const auto span = view->span8();
            return Bun__encoding__byteLengthLatin1AsUTF8(span.data(), span.size());
        } else {
            const auto span = view->span16();
            return Bun__encoding__byteLengthUTF16AsUTF8(span.data(), span.size());
        }
    }
    default: {
        RELEASE_ASSERT_NOT_REACHED();
    }
    }

    return std::nullopt;
}
}

static JSUint8Array* allocBuffer(JSC::JSGlobalObject* lexicalGlobalObject, size_t byteLength)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* subclassStructure = globalObject->JSBufferSubclassStructure();

    auto* uint8Array = JSC::JSUint8Array::create(lexicalGlobalObject, subclassStructure, byteLength);
    // it should have thrown an exception already
    EXCEPTION_ASSERT(!!throwScope.exception() == !uint8Array);

    return uint8Array;
}

static JSUint8Array* allocBufferUnsafe(JSC::JSGlobalObject* lexicalGlobalObject, size_t byteLength)
{

    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto* result = createUninitializedBuffer(lexicalGlobalObject, byteLength);

    // it should have thrown an exception already
    EXCEPTION_ASSERT(!!throwScope.exception() == !result);

    return result;
}

// Normalize val to be an integer in the range of [1, -1] since
// implementations of memcmp() can vary by platform.
static int normalizeCompareVal(int val, size_t a_length, size_t b_length)
{
    if (val == 0) {
        if (a_length > b_length)
            return 1;
        else if (a_length < b_length)
            return -1;
    } else {
        if (val > 0)
            return 1;
        else
            return -1;
    }
    return val;
}

// Out of line, create() spills its std::optional field by field and reloads it whole, which stalls the CPU.
static ALWAYS_INLINE JSC::JSUint8Array* createFixedLengthView(JSC::JSGlobalObject* globalObject, JSC::Structure* structure, RefPtr<JSC::ArrayBuffer>&& buffer, size_t byteOffset, size_t length)
{
    [[clang::always_inline]] return JSC::JSUint8Array::create(globalObject, structure, WTF::move(buffer), byteOffset, length);
}

// `arg` is the original, uncoerced encoding argument; it only shapes the
// ERR_INVALID_ARG_TYPE message. `argString` is its resolved JSString.
static WebCore::BufferEncodingType parseEncoding(JSC::ThrowScope& scope, JSC::JSGlobalObject* lexicalGlobalObject, JSString* argString, JSValue arg, bool validateUnknown)
{
    const auto& view = argString->view(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, WebCore::BufferEncodingType::utf8);

    if (auto common = parseCommonEncodingName(view)) [[likely]]
        return *common;

    std::optional<BufferEncodingType> encoded = parseEnumerationFromView<BufferEncodingType>(view);
    if (!encoded) [[unlikely]] {
        if (validateUnknown) {
            Bun::V::validateString(scope, lexicalGlobalObject, arg, "encoding"_s);
            RETURN_IF_EXCEPTION(scope, WebCore::BufferEncodingType::utf8);
        }
        Bun::ERR::UNKNOWN_ENCODING(scope, lexicalGlobalObject, view);
        return WebCore::BufferEncodingType::utf8;
    }

    return encoded.value();
}

static WebCore::BufferEncodingType parseEncoding(JSC::ThrowScope& scope, JSC::JSGlobalObject* lexicalGlobalObject, JSValue arg, bool validateUnknown)
{
    auto arg_ = arg.toString(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return parseEncoding(scope, lexicalGlobalObject, arg_, arg, validateUnknown);
}

// Node's normalizeEncoding treats undefined, null, and the primitive empty string
// as an absent encoding (utf8); buf.toString (Node's getEncodingOps) rejects all
// three, so this lives at the fill/alloc gates and hands back the resolved JSString.
static std::optional<JSString*> resolveEncodingString(JSC::ThrowScope& scope, JSC::JSGlobalObject* lexicalGlobalObject, JSValue value)
{
    if (value.isUndefinedOrNull())
        return std::nullopt;
    if (value.isString()) {
        auto* str = asString(value);
        if (!str->length())
            return std::nullopt;
        return str;
    }
    // toString() can run user JS and throw; unlike toStringOrNull it returns the
    // empty string on the exception path, so an engaged optional never holds null.
    auto* str = value.toString(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return str;
}

// Matches Node's validateOffset (lib/buffer.js), which is validateInteger and
// therefore renders its range as ">= min && <= max", unlike boundsError's
// ">= min and <= max".
static NEVER_INLINE size_t validateOffsetSlow(JSC::ThrowScope& scope, JSC::JSGlobalObject* globalObject, JSC::JSValue value, WTF::ASCIILiteral name, size_t min, size_t max)
{
    if (!value.isNumber()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, globalObject, name, "number"_s, value);
    auto value_num = value.asNumber();
    if (!JSC::isInteger(value_num)) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, globalObject, name, "an integer"_s, value);
    if (value_num < min || value_num > max) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, globalObject, name, makeString(">= "_s, min, " && <= "_s, max), value);
    return static_cast<size_t>(value_num);
}

static ALWAYS_INLINE size_t validateOffset(JSC::ThrowScope& scope, JSC::JSGlobalObject* globalObject, JSC::JSValue value, WTF::ASCIILiteral name, size_t min, size_t max)
{
    if (value.isUInt32() && value.asUInt32() >= min && value.asUInt32() <= max) [[likely]]
        return value.asUInt32();
    return validateOffsetSlow(scope, globalObject, value, name, min, max);
}

namespace WebCore {
using namespace JSC;

template<> class IDLOperation<JSArrayBufferView> {
public:
    using ClassParameter = JSC::JSUint8Array*;
    using Operation = JSC::EncodedJSValue(JSC::JSGlobalObject*, JSC::CallFrame*, ClassParameter);

    template<Operation operation>
    static JSC::EncodedJSValue call(JSC::JSGlobalObject& lexicalGlobalObject, JSC::CallFrame& callFrame, ASCIILiteral operationName)
    {
        auto& vm = JSC::getVM(&lexicalGlobalObject);
        auto throwScope = DECLARE_THROW_SCOPE(vm);

        auto thisValue = callFrame.thisValue().toThis(&lexicalGlobalObject, JSC::ECMAMode::strict());
        if (thisValue.isUndefinedOrNull()) {
            throwTypeError(&lexicalGlobalObject, throwScope, "Cannot convert undefined or null to object"_s);
            return {};
        }

        auto thisObject = dynamicDowncast<JSC::JSUint8Array>(thisValue);
        if (!thisObject) [[unlikely]]
            return throwThisTypeError(lexicalGlobalObject, throwScope, "Buffer"_s, operationName);

        RELEASE_AND_RETURN(throwScope, (operation(&lexicalGlobalObject, &callFrame, thisObject)));
    }
};

}

bool Bun::rejectBytesNoCopyAboveArrayBufferLimit(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, const void* bytes, size_t length, JSTypedArrayBytesDeallocator deallocator, void* deallocatorContext)
{
    if (length <= MAX_ARRAY_BUFFER_SIZE) [[likely]]
        return false;

    if (deallocator)
        deallocator(const_cast<void*>(bytes), deallocatorContext);
    JSC::throwOutOfMemoryError(globalObject, scope);
    return true;
}

JSC::ArrayBufferDestructorFunction Bun::destructorForBytesNoCopy(JSTypedArrayBytesDeallocator deallocator, void* deallocatorContext)
{
    if (!deallocator)
        return nullptr;
    return createSharedTask<void(void*)>([=](void* bytes) {
        deallocator(bytes, deallocatorContext);
    });
}

WTF::MallocSpan<uint8_t, WTF::StringImplMalloc> Bun::copySharedBytes(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, std::span<const uint8_t> bytes)
{
    if (bytes.empty())
        return {};
    auto copy = WTF::MallocSpan<uint8_t, WTF::StringImplMalloc>::tryMalloc(bytes.size());
    if (!copy) [[unlikely]] {
        JSC::throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    memcpySpan(copy.mutableSpan(), bytes);
    return copy;
}

static JSC::EncodedJSValue bufferFromPointer(JSC::JSGlobalObject* lexicalGlobalObject, char* ptr, size_t length, void* ctx, JSTypedArrayBytesDeallocator bytesDeallocator, decltype(&ArrayBuffer::createFromBytes) createFromBytes)
{
    JSC::JSUint8Array* uint8Array = nullptr;

    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* subclassStructure = globalObject->JSBufferSubclassStructure();
    auto scope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());

    if (length > 0) [[likely]] {
        if (Bun::rejectBytesNoCopyAboveArrayBufferLimit(lexicalGlobalObject, scope, ptr, length, bytesDeallocator, ctx)) [[unlikely]]
            return {};

        auto buffer = createFromBytes({ reinterpret_cast<const uint8_t*>(ptr), length }, Bun::destructorForBytesNoCopy(bytesDeallocator, ctx));

        uint8Array = JSC::JSUint8Array::create(lexicalGlobalObject, subclassStructure, WTF::move(buffer), 0, length);
    } else {
        // Ownership of ptr was transferred to us. Even though the resulting Buffer is empty,
        // the caller may have handed over a live allocation (e.g. FFI toBuffer with a
        // finalizer, or sqlite3_serialize returning a non-null pointer with length 0), so
        // honor the deallocator instead of silently leaking it.
        if (bytesDeallocator) {
            bytesDeallocator(ptr, ctx);
        }
        uint8Array = JSC::JSUint8Array::create(lexicalGlobalObject, subclassStructure, 0);
    }

    // JSUint8Array::create throws only on OOM — or with a termination request
    // pending on this VM (a worker being stopped), which any exception check
    // materialises. Either way there is no buffer.
    RETURN_IF_EXCEPTION(scope, {});
    ASSERT(uint8Array);

    return JSC::JSValue::encode(uint8Array);
}

JSC::EncodedJSValue JSBuffer__bufferFromPointerAndLengthAndDeinit(JSC::JSGlobalObject* globalObject, char* ptr, size_t length, void* ctx, JSTypedArrayBytesDeallocator bytesDeallocator)
{
    ASSERT(!length || bytesDeallocator);
    return bufferFromPointer(globalObject, ptr, length, ctx, bytesDeallocator, &ArrayBuffer::createFromBytes);
}

// For bun:ffi, whose libraries go on using the bytes.
extern "C" JSC::EncodedJSValue JSBuffer__bufferFromPointerInPlace(JSC::JSGlobalObject* globalObject, char* ptr, size_t length, void* ctx, JSTypedArrayBytesDeallocator bytesDeallocator)
{
    return bufferFromPointer(globalObject, ptr, length, ctx, bytesDeallocator, &ArrayBuffer::createFromBytesInPlace);
}

namespace WebCore {
using namespace JSC;

static JSC::EncodedJSValue writeToBuffer(JSC::JSGlobalObject* lexicalGlobalObject, JSArrayBufferView* castedThis, JSString* str, size_t offset, size_t length, BufferEncodingType encoding)
{
    if (str->length() == 0) [[unlikely]]
        return JSC::JSValue::encode(JSC::jsNumber(0));

    const auto& view = str->view(lexicalGlobalObject);
    if (view->isNull()) {
        return {};
    }

    size_t written = 0;

    // Per Node docs, `'ascii'` on write is equivalent to `'latin1'` —
    // verbatim byte copy, no 7-bit masking. The writeLatin1/writeUTF16
    // ascii arm masks because the ascii *decode* path (jsBufferToStringFromBytes)
    // reuses it; on encode we route ascii through the latin1 branch instead.
    auto encodingForWrite = encoding == WebCore::BufferEncodingType::ascii
        ? WebCore::BufferEncodingType::latin1
        : encoding;

    switch (encoding) {
    case WebCore::BufferEncodingType::utf8:
    case WebCore::BufferEncodingType::latin1:
    case WebCore::BufferEncodingType::ascii:
    case WebCore::BufferEncodingType::ucs2:
    case WebCore::BufferEncodingType::utf16le:
    case WebCore::BufferEncodingType::base64:
    case WebCore::BufferEncodingType::base64url:
    case WebCore::BufferEncodingType::hex: {

        if (view->is8Bit()) {
            const auto span = view->span8();
            written = Bun__encoding__writeLatin1(span.data(), span.size(), reinterpret_cast<unsigned char*>(castedThis->vector()) + offset, length, static_cast<uint8_t>(encodingForWrite));
        } else {
            const auto span = view->span16();
            written = Bun__encoding__writeUTF16(span.data(), span.size(), reinterpret_cast<unsigned char*>(castedThis->vector()) + offset, length, static_cast<uint8_t>(encodingForWrite));
        }
        break;
    }
    default: {
        break;
    }
    }

    return JSC::JSValue::encode(JSC::jsNumber(written));
}

JSC::JSUint8Array* createBuffer(JSC::JSGlobalObject* lexicalGlobalObject, Ref<JSC::ArrayBuffer>&& backingStore)
{
    size_t length = backingStore->byteLength();
    return JSC::JSUint8Array::create(lexicalGlobalObject, defaultGlobalObject(lexicalGlobalObject)->JSBufferSubclassStructure(), WTF::move(backingStore), 0, length);
}

JSC::JSUint8Array* createBuffer(JSC::JSGlobalObject* lexicalGlobalObject, const uint8_t* ptr, size_t length)
{
    auto* buffer = createUninitializedBuffer(lexicalGlobalObject, length);

    if (ptr && length > 0 && buffer) [[likely]]
        memcpy(buffer->typedVector(), ptr, length);

    return buffer;
}

JSC::JSUint8Array* createBuffer(JSC::JSGlobalObject* lexicalGlobalObject, const std::span<const uint8_t> data)
{
    return createBuffer(lexicalGlobalObject, data.data(), data.size());
}

JSC::JSUint8Array* createEmptyBuffer(JSC::JSGlobalObject* lexicalGlobalObject)
{
    return createUninitializedBuffer(lexicalGlobalObject, 0);
}

JSC::JSUint8Array* createUninitializedBuffer(JSC::JSGlobalObject* lexicalGlobalObject, size_t length)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* subclassStructure = globalObject->JSBufferSubclassStructure();

    return JSC::JSUint8Array::createUninitialized(lexicalGlobalObject, subclassStructure, length);
}

static JSC::JSUint8Array* JSBuffer__bufferFromLengthAsArray(JSC::JSGlobalObject* lexicalGlobalObject, int64_t length)
{
    auto throwScope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());

    if (length < 0) [[unlikely]] {
        throwNodeRangeError(lexicalGlobalObject, throwScope, "Invalid array length"_s);
        return nullptr;
    }
    if (length > MAX_ARRAY_BUFFER_SIZE) {
        Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "size"_s, 0, MAX_ARRAY_BUFFER_SIZE, jsNumber(length));
        return nullptr;
    }

    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto* subclassStructure = globalObject->JSBufferSubclassStructure();
    JSC::JSUint8Array* uint8Array = JSC::JSUint8Array::create(lexicalGlobalObject, subclassStructure, static_cast<size_t>(length));
    RELEASE_AND_RETURN(throwScope, uint8Array);
}

extern "C" JSC::EncodedJSValue JSBuffer__bufferFromLength(JSC::JSGlobalObject* lexicalGlobalObject, int64_t length)
{
    return JSC::JSValue::encode(JSBuffer__bufferFromLengthAsArray(lexicalGlobalObject, length));
}

static size_t paddingForAlignment(const void* start, size_t alignment)
{
    return -reinterpret_cast<uintptr_t>(start) & (alignment - 1);
}

static RefPtr<ArrayBuffer> tryCreateUnsafeArrayBuffer(size_t length)
{
    return Bun__Node__ZeroFillBuffers ? ArrayBuffer::tryCreate(length, 1) : ArrayBuffer::tryCreateUninitialized(length, 1);
}

enum class MayUsePool : bool { No,
    Yes };

// https://github.com/nodejs/node/blob/v26.12.1/lib/buffer.js#L505-L550
static NEVER_INLINE JSC::EncodedJSValue allocAlignedBuffer(JSC::JSGlobalObject* lexicalGlobalObject, size_t length, JSValue alignmentValue, MayUsePool mayUsePool)
{
    static constexpr size_t poolAlignment = 64;
    static constexpr size_t poolSize = 64 * 1024;

    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    size_t alignment = 0;
    Bun::V::validateInteger(scope, lexicalGlobalObject, alignmentValue, "alignment"_s, jsNumber(1), jsNumber(1 << 30), &alignment);
    RETURN_IF_EXCEPTION(scope, {});
    if (alignment & (alignment - 1))
        return Bun::ERR::INVALID_ARG_VALUE(scope, lexicalGlobalObject, "alignment"_s, alignmentValue, "must be a power of two"_s);
    size_t padding = std::max<size_t>(alignment, 8);
    if (length > Bun::Buffer::kMaxLength - padding)
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "size"_s, makeString("<= "_s, Bun::Buffer::kMaxLength - padding), jsNumber(length));
    if (!length)
        RELEASE_AND_RETURN(scope, JSValue::encode(createEmptyBuffer(lexicalGlobalObject)));

    RefPtr<ArrayBuffer> memory;
    size_t offset;
    if (mayUsePool == MayUsePool::No || alignment > poolAlignment || length >= poolSize / 2) {
        memory = tryCreateUnsafeArrayBuffer(length + padding);
        if (!memory) [[unlikely]] {
            throwOutOfMemoryError(lexicalGlobalObject, scope);
            return {};
        }
        offset = paddingForAlignment(memory->data(), alignment);
    } else {
        auto& pool = globalObject->alignedBufferPool;
        size_t used = roundUpToMultipleOf(alignment, pool.used);
        if (!pool.memory || pool.memory->isDetached() || length > poolSize - used) {
            RefPtr fresh = tryCreateUnsafeArrayBuffer(poolSize + poolAlignment);
            if (!fresh) [[unlikely]] {
                throwOutOfMemoryError(lexicalGlobalObject, scope);
                return {};
            }
            fresh->pinAndLock();
            pool.memory = WTF::move(fresh);
            used = 0;
        }
        memory = pool.memory;
        offset = paddingForAlignment(memory->data(), poolAlignment) + used;
        pool.used = roundUpToMultipleOf<8>(used + length);
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::JSUint8Array::create(lexicalGlobalObject, globalObject->JSBufferSubclassStructure(), WTF::move(memory), offset, length)));
}

// https://github.com/nodejs/node/blob/v22.9.0/lib/buffer.js#L404
static JSC::EncodedJSValue allocUnsafe(JSC::JSGlobalObject* lexicalGlobalObject, JSValue lengthValue, JSValue alignmentValue, MayUsePool mayUsePool)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    Bun::V::validateNumber(throwScope, lexicalGlobalObject, lengthValue, "size"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength));
    RETURN_IF_EXCEPTION(throwScope, {});
    size_t length = lengthValue.toLength(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(throwScope, {});
    if (!alignmentValue.isUndefined()) [[unlikely]]
        RELEASE_AND_RETURN(throwScope, allocAlignedBuffer(lexicalGlobalObject, length, alignmentValue, mayUsePool));
    auto result = allocBufferUnsafe(lexicalGlobalObject, length);
    RETURN_IF_EXCEPTION(throwScope, {});
    if (Bun__Node__ZeroFillBuffers) memset(result->typedVector(), 0, length);
    RELEASE_AND_RETURN(throwScope, JSValue::encode(result));
}

static JSC::EncodedJSValue jsBufferConstructorFunction_allocUnsafeBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    return allocUnsafe(lexicalGlobalObject, callFrame->argument(0), callFrame->argument(1), MayUsePool::Yes);
}

// new Buffer()
static JSC::EncodedJSValue constructBufferEmpty(JSGlobalObject* lexicalGlobalObject)
{
    return JSBuffer__bufferFromLength(lexicalGlobalObject, 0);
}

JSC::EncodedJSValue constructFromEncoding(JSGlobalObject* lexicalGlobalObject, WTF::StringView view, WebCore::BufferEncodingType encoding)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSC::EncodedJSValue result;

    if (view.is8Bit()) {
        const auto span = view.span8();

        switch (encoding) {
        case WebCore::BufferEncodingType::utf8:
            if (WTF::charactersAreAllASCII(span)) {
                result = JSValue::encode(createBuffer(lexicalGlobalObject, byteCast<uint8_t>(span.data()), span.size()));
                break;
            }
            [[fallthrough]];
        case WebCore::BufferEncodingType::ucs2:
        case WebCore::BufferEncodingType::utf16le:
        case WebCore::BufferEncodingType::base64:
        case WebCore::BufferEncodingType::base64url:
        case WebCore::BufferEncodingType::hex: {

            result = Bun__encoding__constructFromLatin1(lexicalGlobalObject, span.data(), span.size(), static_cast<uint8_t>(encoding));
            break;
        }
        case WebCore::BufferEncodingType::ascii: // ascii is a noop for latin1
        case WebCore::BufferEncodingType::latin1: { // The native encoding is latin1, so we don't need to do any conversion.
            result = JSValue::encode(createBuffer(lexicalGlobalObject, byteCast<uint8_t>(span.data()), span.size()));
            break;
        }
        default: {
            result = 0;
            break;
        }
        }
    } else {
        const auto span = view.span16();
        switch (encoding) {
        case WebCore::BufferEncodingType::utf8:
        case WebCore::BufferEncodingType::base64:
        case WebCore::BufferEncodingType::base64url:
        case WebCore::BufferEncodingType::hex:
        case WebCore::BufferEncodingType::ascii:
        case WebCore::BufferEncodingType::latin1: {
            result = Bun__encoding__constructFromUTF16(lexicalGlobalObject, span.data(), span.size(), static_cast<uint8_t>(encoding));
            break;
        }
        case WebCore::BufferEncodingType::ucs2:
        case WebCore::BufferEncodingType::utf16le: {
            // The native encoding is UTF-16
            // so we don't need to do any conversion.
            result = JSValue::encode(createBuffer(lexicalGlobalObject, reinterpret_cast<const unsigned char*>(span.data()), span.size() * 2));
            break;
        }
        default: {
            result = 0;
            break;
        }
        }
    }
    RETURN_IF_EXCEPTION(scope, {});

    JSC::JSValue decoded = JSC::JSValue::decode(result);
    if (!result) [[unlikely]] {
        throwTypeError(lexicalGlobalObject, scope, "An error occurred while decoding the string"_s);
        return {};
    }

    if (decoded.isCell() && decoded.getObject()->isErrorInstance()) {
        scope.throwException(lexicalGlobalObject, decoded);
        return {};
    }
    return result;
}

static JSC::EncodedJSValue constructBufferFromStringAndEncoding(JSC::JSGlobalObject* lexicalGlobalObject, JSValue arg0, JSValue arg1)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    WebCore::BufferEncodingType encoding = WebCore::BufferEncodingType::utf8;

    auto* str = arg0.toString(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    auto view = str->view(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (arg1 && arg1.isString()) {
        std::optional<BufferEncodingType> encoded = parseEnumeration<BufferEncodingType>(*lexicalGlobalObject, arg1);
        RETURN_IF_EXCEPTION(scope, {});
        if (!encoded) {
            auto* encodingString = arg1.toString(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
            const auto& view = encodingString->view(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
            return Bun::ERR::UNKNOWN_ENCODING(scope, lexicalGlobalObject, view);
        }

        encoding = encoded.value();
    }

    if (str->length() == 0)
        RELEASE_AND_RETURN(scope, constructBufferEmpty(lexicalGlobalObject));

    JSC::EncodedJSValue result = constructFromEncoding(lexicalGlobalObject, view, encoding);

    RELEASE_AND_RETURN(scope, result);
}

// https://github.com/nodejs/node/blob/v22.9.0/lib/buffer.js#L391
static JSC::EncodedJSValue jsBufferConstructorFunction_allocBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue lengthValue = callFrame->argument(0);
    Bun::V::validateNumber(scope, lexicalGlobalObject, lengthValue, "size"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength));
    RETURN_IF_EXCEPTION(scope, {});
    size_t length = lengthValue.toLength(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (length == 0) {
        RELEASE_AND_RETURN(scope, JSValue::encode(createEmptyBuffer(lexicalGlobalObject)));
    }
    // fill argument
    if (callFrame->argumentCount() > 1) [[unlikely]] {
        auto* uint8Array = createUninitializedBuffer(lexicalGlobalObject, length);
        RETURN_IF_EXCEPTION(scope, {});

        auto value = callFrame->argument(1);

        if (value.isString()) {
            size_t length = uint8Array->byteLength();
            size_t start = 0;
            size_t end = length;
            WebCore::BufferEncodingType encoding = WebCore::BufferEncodingType::utf8;
            if (callFrame->argumentCount() > 2) {
                EnsureStillAliveScope arg2 = callFrame->uncheckedArgument(2);
                std::optional<JSString*> encodingString = resolveEncodingString(scope, lexicalGlobalObject, arg2.value());
                RETURN_IF_EXCEPTION(scope, {});
                if (encodingString) {
                    encoding = parseEncoding(scope, lexicalGlobalObject, *encodingString, arg2.value(), true);
                    RETURN_IF_EXCEPTION(scope, {});
                }
            }
            auto startPtr = uint8Array->typedVector() + start;
            auto str_ = value.toString(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
            const auto& view = str_->view(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (view->isEmpty()) {
                memset(startPtr, 0, length);
                RELEASE_AND_RETURN(scope, JSC::JSValue::encode(uint8Array));
            }

            EncodedSlice str = Zig::toEncodedSlice(view);

            if (!Bun__Buffer_fill(&str, startPtr, end - start, encoding)) [[unlikely]] {
                return Bun::ERR::INVALID_ARG_VALUE(scope, lexicalGlobalObject, "value"_s, value);
            }
        } else if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(value)) {
            // A detached view has byteLength() 0 and is rejected as an empty fill value, like in Node.
            size_t length = view->byteLength();
            if (length == 0) [[unlikely]] {
                return Bun::ERR::INVALID_ARG_VALUE(scope, lexicalGlobalObject, "value"_s, value);
            }

            auto* start = uint8Array->typedVector();
            auto* head = start;
            size_t remain = uint8Array->byteLength();
            length = std::min(length, remain);

            memmove(head, view->vector(), length);
            remain -= length;
            head += length;
            while (remain >= length && length > 0) {
                memmove(head, start, length);
                remain -= length;
                head += length;
                length <<= 1;
            }
            if (remain > 0) {
                memmove(head, start, remain);
            }
        } else {
            auto value_ = value.toInt32(lexicalGlobalObject) & 0xFF;

            auto value_uint8 = static_cast<uint8_t>(value_);
            RETURN_IF_EXCEPTION(scope, {});

            auto length = uint8Array->byteLength();
            auto start = 0;
            auto end = length;

            auto startPtr = uint8Array->typedVector() + start;
            auto endPtr = uint8Array->typedVector() + end;
            memset(startPtr, value_uint8, endPtr - startPtr);
        }

        RELEASE_AND_RETURN(scope, JSC::JSValue::encode(uint8Array));
    } else {
        RELEASE_AND_RETURN(scope, JSValue::encode(allocBuffer(lexicalGlobalObject, length)));
    }
}

static JSC::EncodedJSValue jsBufferConstructorFunction_allocUnsafeSlowBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    return allocUnsafe(lexicalGlobalObject, callFrame->argument(0), callFrame->argument(1), MayUsePool::No);
}

// new SlowBuffer(size)
JSC_DEFINE_HOST_FUNCTION(constructSlowBuffer, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return allocUnsafe(lexicalGlobalObject, callFrame->argument(0), jsUndefined(), MayUsePool::No);
}

// One U+FFFD takes the place of each maximal subpart of an invalid sequence.
static size_t utf16LengthOfInvalidUTF8(std::span<const uint8_t> bytes)
{
    size_t units = 0;
    for (size_t i = 0; i < bytes.size(); units++) {
        uint8_t lead = bytes[i];
        size_t length = lead >= 0xC2 && lead <= 0xDF ? 2 : lead >= 0xE0 && lead <= 0xEF ? 3
            : lead >= 0xF0 && lead <= 0xF4                                              ? 4
                                                                                        : 1;
        uint8_t low = lead == 0xE0 ? 0xA0 : lead == 0xF0 ? 0x90
                                                         : 0x80;
        uint8_t high = lead == 0xED ? 0x9F : lead == 0xF4 ? 0x8F
                                                          : 0xBF;
        size_t taken = 1;
        for (; taken < length && i + taken < bytes.size(); taken++) {
            if (bytes[i + taken] < low || bytes[i + taken] > high)
                break;
            low = 0x80;
            high = 0xBF;
        }
        i += taken;
        units += taken == 4;
    }
    return units;
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_stringLength, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSValue input = callFrame->argument(0);
    std::span<const uint8_t> bytes;
    if (auto* view = dynamicDowncast<JSArrayBufferView>(input); view && view->type() != DataViewType)
        bytes = { static_cast<const uint8_t*>(view->vector()), view->byteLength() };
    else if (auto* arrayBuffer = dynamicDowncast<JSArrayBuffer>(input))
        bytes = arrayBuffer->impl()->span();
    else
        return Bun::ERR::INVALID_ARG_INSTANCE(scope, lexicalGlobalObject, "input"_s, "ArrayBuffer, Buffer, or TypedArray"_s, input);

    auto encoding = BufferEncodingType::utf8;
    if (JSValue encodingValue = callFrame->argument(1); !encodingValue.isUndefined()) {
        Bun::V::validateString(scope, lexicalGlobalObject, encodingValue, "encoding"_s);
        RETURN_IF_EXCEPTION(scope, {});
        auto name = asString(encodingValue)->view(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto parsed = parseEnumerationFromView<BufferEncodingType>(name);
        if (!parsed || *parsed == BufferEncodingType::buffer)
            return Bun::ERR::UNKNOWN_ENCODING(scope, lexicalGlobalObject, name);
        encoding = *parsed;
    }

    size_t length = bytes.size();
    switch (encoding) {
    case BufferEncodingType::utf8: {
        if (!length)
            break;
        auto* data = reinterpret_cast<const char*>(bytes.data());
        auto result = simdutf::validate_utf8_with_errors(data, length);
        size_t valid = result.error == simdutf::error_code::SUCCESS ? length : result.count;
        length = simdutf::utf16_length_from_utf8(data, valid) + utf16LengthOfInvalidUTF8(bytes.subspan(valid));
        break;
    }
    case BufferEncodingType::ucs2:
    case BufferEncodingType::utf16le:
        length /= 2;
        break;
    case BufferEncodingType::hex:
        length *= 2;
        break;
    case BufferEncodingType::base64:
        length = (length + 2) / 3 * 4;
        break;
    case BufferEncodingType::base64url:
        length = (length * 4 + 2) / 3;
        break;
    default:
        break;
    }
    return JSValue::encode(jsNumber(length));
}

static JSC::EncodedJSValue jsBufferByteLengthFromStringAndEncoding(JSC::JSGlobalObject* lexicalGlobalObject, JSString* str, WebCore::BufferEncodingType encoding)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (!str) {
        throwTypeError(lexicalGlobalObject, scope, "byteLength() expects a string"_s);
        return {};
    }

    auto length = Bun::byteLength(str, lexicalGlobalObject, encoding);
    RETURN_IF_EXCEPTION(scope, {});
    if (length) {
        return JSValue::encode(jsNumber(*length));
    }
    throwOutOfMemoryError(lexicalGlobalObject, scope);
    return {};
}

static JSC::EncodedJSValue jsBufferConstructorFunction_byteLengthBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    WebCore::BufferEncodingType encoding = WebCore::BufferEncodingType::utf8;

    EnsureStillAliveScope arg0 = callFrame->argument(0);
    EnsureStillAliveScope arg1 = callFrame->argument(1);

    if (arg0.value().isString()) [[likely]] {
        if (arg1.value().isString()) {
            std::optional<BufferEncodingType> encoded = parseEnumeration<BufferEncodingType>(*lexicalGlobalObject, arg1.value());
            RETURN_IF_EXCEPTION(scope, {});

            // this one doesn't fail
            if (encoded) {
                encoding = encoded.value();
            }
        }
        RELEASE_AND_RETURN(scope, jsBufferByteLengthFromStringAndEncoding(lexicalGlobalObject, asString(arg0.value()), encoding));
    }

    if (auto* arrayBufferView = dynamicDowncast<JSC::JSArrayBufferView>(arg0.value())) {
        return JSValue::encode(jsNumber(arrayBufferView->byteLength()));
    }

    if (auto* arrayBuffer = dynamicDowncast<JSC::JSArrayBuffer>(arg0.value())) {
        return JSValue::encode(jsNumber(arrayBuffer->impl()->byteLength()));
    }

    return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "string"_s, "string or an instance of Buffer or ArrayBuffer"_s, callFrame->argument(0));
}

static JSC::EncodedJSValue jsBufferConstructorFunction_compareBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto castedThisValue = callFrame->argument(0);
    JSC::JSArrayBufferView* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(castedThisValue);
    if (!castedThis) [[unlikely]] {
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "buf1"_s, "Buffer or Uint8Array"_s, castedThisValue);
    }

    auto buffer = callFrame->argument(1);
    JSC::JSArrayBufferView* view = dynamicDowncast<JSC::JSArrayBufferView>(buffer);
    if (!view) [[unlikely]] {
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "buf2"_s, "Buffer or Uint8Array"_s, buffer);
    }

    // A detached view has byteLength() 0 and compares as empty, like in Node. Its
    // vector() is null, but the memcmp below is skipped for a zero length.
    size_t targetStart = 0;
    size_t targetEndInit = view->byteLength();
    size_t targetEnd = targetEndInit;

    size_t sourceStart = 0;
    size_t sourceEndInit = castedThis->byteLength();
    size_t sourceEnd = sourceEndInit;

    targetStart = std::min(targetStart, std::min(targetEnd, targetEndInit));
    sourceStart = std::min(sourceStart, std::min(sourceEnd, sourceEndInit));

    auto sourceLength = sourceEnd - sourceStart;
    auto targetLength = targetEnd - targetStart;
    auto actualLength = std::min(sourceLength, targetLength);

    auto sourceStartPtr = reinterpret_cast<unsigned char*>(castedThis->vector()) + sourceStart;
    auto targetStartPtr = reinterpret_cast<unsigned char*>(view->vector()) + targetStart;

    auto result = actualLength > 0 ? memcmp(sourceStartPtr, targetStartPtr, actualLength) : 0;

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(JSC::jsNumber(normalizeCompareVal(result, sourceLength, targetLength))));
}

// Leaves `elements` empty if reading `list` could run JavaScript.
static ALWAYS_INLINE bool tryAppendDenseElements(MarkedArgumentBuffer& elements, JSValue list)
{
    if (!isJSArray(list) || !hasContiguous(asArray(list)->indexingType()))
        return false;
    auto* butterfly = asArray(list)->butterfly();
    for (auto& element : std::span { butterfly->contiguous().data(), butterfly->publicLength() }) {
        if (!element) [[unlikely]] {
            elements.overflowCheckNotNeeded();
            elements.clear();
            return false;
        }
        elements.append(element.get());
    }
    return true;
}

static JSC::EncodedJSValue jsBufferConstructorFunction_concatBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto listValue = callFrame->argument(0);

    // Node's validateArray(list, 'list') renders this as "an instance of Array".
    {
        bool isArray = JSC::isArray(lexicalGlobalObject, listValue);
        RETURN_IF_EXCEPTION(throwScope, {});
        if (!isArray) [[unlikely]]
            return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "list"_s, "Array"_s, listValue);
    }

    JSValue totalLengthValue = callFrame->argument(1);

    // Resolve every element of `list` into a MarkedArgumentBuffer first so
    // that all user-observable side effects (index getters, proxy traps)
    // run to completion before we read any byte lengths or allocate the
    // output buffer. This avoids a TOCTOU where a getter at index N detaches
    // or resizes the buffer backing index M < N after M's length was
    // measured, which previously left uninitialized bytes in the output.
    //
    // Note: `validateArray` uses `JSC::isArray()` which returns true for
    // Proxy->Array. `forEachInArrayLike` reads `.length` and each index via
    // `JSObject::getIndex`, which fast-paths dense JSArrays and falls back
    // to [[Get]] for proxies and sparse arrays.
    MarkedArgumentBuffer args;
    if (auto* array = dynamicDowncast<JSC::JSArray>(listValue)) [[likely]] {
        args.ensureCapacity(array->length());
        if (args.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(lexicalGlobalObject, throwScope);
            return {};
        }
    }

    if (!tryAppendDenseElements(args, listValue)) {
        JSC::forEachInArrayLike(lexicalGlobalObject, asObject(listValue), [&](JSValue element) -> bool {
            args.append(element);
            return true;
        });
        RETURN_IF_EXCEPTION(throwScope, (args.overflowCheckNotNeeded(), encodedJSValue()));
    }
    if (args.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(lexicalGlobalObject, throwScope);
        return {};
    }
    // Node.js: `if (list.length === 0) return new FastBuffer();`
    // — an empty list returns an empty buffer regardless of totalLength.
    if (args.isEmpty()) {
        RELEASE_AND_RETURN(throwScope, constructBufferEmpty(lexicalGlobalObject));
    }

    // All user code is done running. Validate each element and sum their
    // byte lengths. Nothing between here and the final memcpy loop can call
    // back into JavaScript, so the lengths we measure now are the lengths we
    // copy below.
    size_t availableLength = 0;
    for (unsigned i = 0; i < args.size(); i++) {
        JSValue element = args.at(i);
        auto* typedArray = dynamicDowncast<JSC::JSUint8Array>(element);
        if (!typedArray) [[unlikely]] {
            return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, makeString("list["_s, i, "]"_s), "Buffer or Uint8Array"_s, element);
        }
        if (typedArray->isDetached()) [[unlikely]] {
            return throwVMTypeError(lexicalGlobalObject, throwScope, "ArrayBufferView is detached"_s);
        }
        availableLength += typedArray->byteLength();
    }

    size_t byteLength = availableLength;
    if (!totalLengthValue.isUndefined()) {
        // Matches Node's `validateOffset(length, 'length')`: an integer in [0, kMaxLength].
        if (!totalLengthValue.isNumber()) [[unlikely]] {
            return Bun::ERR::INVALID_ARG_TYPE(throwScope, lexicalGlobalObject, "length"_s, "number"_s, totalLengthValue);
        }
        double totalLength = totalLengthValue.asNumber();
        if (!std::isfinite(totalLength) || std::trunc(totalLength) != totalLength) [[unlikely]] {
            return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "length"_s, "an integer"_s, totalLengthValue);
        }
        if (totalLength < 0 || totalLength > static_cast<double>(Bun::Buffer::kMaxLength)) [[unlikely]] {
            return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "length"_s, makeString(">= 0 && <= "_s, static_cast<uint64_t>(Bun::Buffer::kMaxLength)), totalLengthValue);
        }
        byteLength = static_cast<size_t>(totalLength);
    }

    if (byteLength == 0) {
        RELEASE_AND_RETURN(throwScope, constructBufferEmpty(lexicalGlobalObject));
    } else if (byteLength > MAX_ARRAY_BUFFER_SIZE) [[unlikely]] {
        throwRangeError(lexicalGlobalObject, throwScope, makeString("JavaScriptCore typed arrays are currently limited to "_s, MAX_ARRAY_BUFFER_SIZE, " bytes. To use an array this large, use an ArrayBuffer instead. If this is causing issues for you, please file an issue in Bun's GitHub repository."_s).impl());
        return {};
    }

    JSC::JSUint8Array* outBuffer = byteLength <= availableLength
        ?
        // all pages will be copied in, so we can use uninitialized buffer
        createUninitializedBuffer(lexicalGlobalObject, byteLength)
        :
        // there will be some data that needs to be zeroed out
        // let's let the operating system do that for us
        allocBuffer(lexicalGlobalObject, byteLength);
    RETURN_IF_EXCEPTION(throwScope, {});

    auto output = outBuffer->typedSpan();
    for (size_t i = 0; i < args.size() && output.size() > 0; i++) {
        auto* bufferView = uncheckedDowncast<JSC::JSUint8Array>(args.at(i));
        auto source = bufferView->span();
        if (source.empty())
            continue;
        size_t length = std::min(output.size(), source.size());
        WTF::memcpySpan(output.first(length), source.first(length));
        output = output.subspan(length);
    }

    ASSERT(byteLength > availableLength || output.empty());

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(outBuffer));
}

// https://github.com/nodejs/node/blob/v22.9.0/lib/buffer.js#L337
static JSC::EncodedJSValue jsBufferConstructorFunction_copyBytesFromBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto viewValue = callFrame->argument(0);
    auto offsetValue = callFrame->argument(1);
    auto lengthValue = callFrame->argument(2);

    auto view = dynamicDowncast<JSArrayBufferView>(viewValue);
    if (!view) {
        return Bun::ERR::INVALID_ARG_TYPE(throwScope, lexicalGlobalObject, "view"_s, "TypedArray"_s, viewValue);
    }

    auto ty = JSC::typedArrayType(view->type());

    auto viewLength = view->length();
    if (viewLength == 0) {
        RELEASE_AND_RETURN(throwScope, JSValue::encode(createEmptyBuffer(lexicalGlobalObject)));
    }

    size_t offset;
    size_t length;

    if (!offsetValue.isUndefined() || !lengthValue.isUndefined()) {
        if (!offsetValue.isUndefined()) {
            Bun::V::validateInteger(throwScope, lexicalGlobalObject, offsetValue, "offset"_s, jsNumber(0), jsUndefined(), &offset);
            RETURN_IF_EXCEPTION(throwScope, {});
            if (offset >= viewLength) RELEASE_AND_RETURN(throwScope, JSValue::encode(createEmptyBuffer(lexicalGlobalObject)));
        } else {
            offset = 0;
        }

        double end = 0;
        if (!lengthValue.isUndefined()) {
            Bun::V::validateInteger(throwScope, lexicalGlobalObject, lengthValue, "length"_s, jsNumber(0), jsUndefined(), &length);
            RETURN_IF_EXCEPTION(throwScope, {});
            end = offset + length;
        } else {
            end = viewLength;
        }
        end = std::min(end, (double)viewLength);

        auto elemSize = JSC::elementSize(ty);
        auto offset_r = offset * elemSize;
        auto end_r = end * elemSize;
        auto span = view->span().subspan(offset_r, end_r - offset_r);
        RELEASE_AND_RETURN(throwScope, JSValue::encode(createBuffer(lexicalGlobalObject, span.data(), span.size())));
    }

    auto span = view->span();
    RELEASE_AND_RETURN(throwScope, JSValue::encode(createBuffer(lexicalGlobalObject, span.data(), span.size())));
}

static JSC::EncodedJSValue jsBufferConstructorFunction_isEncodingBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto encodingValue = callFrame->argument(0);
    if (!encodingValue.isString()) {
        return JSValue::encode(jsBoolean(false));
    }
    auto* encoding = encodingValue.toString(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(throwScope, {});
    std::optional<BufferEncodingType> encoded = parseEnumeration<BufferEncodingType>(*lexicalGlobalObject, encoding);
    RETURN_IF_EXCEPTION(throwScope, {});
    return JSValue::encode(jsBoolean(!!encoded));
}

class JSBufferPrototype : public JSC::JSNonFinalObject {
public:
    using Base = JSC::JSNonFinalObject;
    static JSBufferPrototype* create(JSC::VM& vm, JSGlobalObject* globalObject, JSC::Structure* structure)
    {
        JSBufferPrototype* ptr = new (NotNull, Bun::allocatePlainObjectCell(vm, sizeof(JSBufferPrototype))) JSBufferPrototype(vm, globalObject, structure);
        ptr->finishCreation(vm, globalObject);
        return ptr;
    }

    DECLARE_INFO;
    template<typename CellType, JSC::SubspaceAccess>
    static JSC::GCClient::IsoSubspace* subspaceFor(JSC::VM& vm)
    {
        STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSBufferPrototype, Base);
        return &vm.plainObjectSpace();
    }
    static JSC::Structure* createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype)
    {
        return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(JSC::ObjectType, StructureFlags), info());
    }

private:
    JSBufferPrototype(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::Structure* structure)
        : Base(vm, structure)
    {
    }

    void finishCreation(JSC::VM&, JSC::JSGlobalObject*);
};
STATIC_ASSERT_ISO_SUBSPACE_SHARABLE(JSBufferPrototype, JSBufferPrototype::Base);

static JSC::EncodedJSValue jsBufferPrototypeFunction_compareBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto arg0 = callFrame->argument(0);
    JSC::JSUint8Array* view = dynamicDowncast<JSC::JSUint8Array>(arg0);

    if (!view) [[unlikely]] {
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "target"_s, "Buffer or Uint8Array"_s, arg0);
    }

    // Either side may be detached: it then has byteLength() 0, so the explicit
    // targetEnd/sourceEnd are validated against 0 and the empty-range returns
    // below fire before either vector is read, like in Node.
    size_t targetStart = 0;
    size_t targetEndInit = view->byteLength();
    size_t targetEnd = targetEndInit;

    size_t sourceStart = 0;
    size_t sourceEndInit = castedThis->byteLength();
    size_t sourceEnd = sourceEndInit;

    JSValue targetStartValue = jsUndefined();
    JSValue targetEndValue = jsUndefined();
    JSValue sourceStartValue = jsUndefined();
    JSValue sourceEndValue = jsUndefined();

    switch (callFrame->argumentCount()) {
    default:
        sourceEndValue = callFrame->uncheckedArgument(4);
        if (sourceEndValue != jsUndefined()) {
            Bun::V::validateInteger(throwScope, lexicalGlobalObject, sourceEndValue, "sourceEnd"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength), &sourceEnd);
            RETURN_IF_EXCEPTION(throwScope, {});
        }
        [[fallthrough]];
    case 4:
        sourceStartValue = callFrame->uncheckedArgument(3);
        if (sourceStartValue != jsUndefined()) {
            Bun::V::validateInteger(throwScope, lexicalGlobalObject, sourceStartValue, "sourceStart"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength), &sourceStart);
            RETURN_IF_EXCEPTION(throwScope, {});
        }
        [[fallthrough]];
    case 3:
        targetEndValue = callFrame->uncheckedArgument(2);
        if (targetEndValue != jsUndefined()) {
            Bun::V::validateInteger(throwScope, lexicalGlobalObject, targetEndValue, "targetEnd"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength), &targetEnd);
            RETURN_IF_EXCEPTION(throwScope, {});
        }
        [[fallthrough]];
    case 2:
        targetStartValue = callFrame->uncheckedArgument(1);
        if (targetStartValue != jsUndefined()) {
            Bun::V::validateInteger(throwScope, lexicalGlobalObject, targetStartValue, "targetStart"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength), &targetStart);
            RETURN_IF_EXCEPTION(throwScope, {});
        }
        break;
    case 1:
    case 0:
        break;
    }

    // Validate end values against their respective buffer lengths to prevent OOB access.
    // This matches Node.js behavior where targetEnd is validated against target.length
    // and sourceEnd is validated against source.length.
    if (targetEnd > targetEndInit) {
        return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "targetEnd"_s, 0, targetEndInit, targetEndValue);
    }
    if (sourceEnd > sourceEndInit) {
        return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "sourceEnd"_s, 0, sourceEndInit, sourceEndValue);
    }

    // When start >= end for either side, return early per Node.js semantics.
    // This must be checked before validating start against buffer length, because
    // Node.js allows start > buffer.length when it forms a zero-length range.
    if (sourceStart >= sourceEnd)
        RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(JSC::jsNumber(targetStart >= targetEnd ? 0 : -1)));
    if (targetStart >= targetEnd)
        RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(JSC::jsNumber(1)));

    auto sourceLength = sourceEnd - sourceStart;
    auto targetLength = targetEnd - targetStart;
    auto actualLength = std::min(sourceLength, targetLength);

    auto sourceStartPtr = castedThis->typedVector() + sourceStart;
    auto targetStartPtr = view->typedVector() + targetStart;

    auto result = actualLength > 0 ? memcmp(sourceStartPtr, targetStartPtr, actualLength) : 0;

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(JSC::jsNumber(normalizeCompareVal(result, sourceLength, targetLength))));
}

// Node coerces each Buffer#copy offset with `NumberIsInteger(n) ? n : toInteger(n, 0)`:
// an integral number is used as is, whatever its magnitude, so 2**53 is still
// compared against the buffer lengths below (and rejected or clamped there)
// instead of turning into offset 0. Everything else goes through toInteger():
// NaN, +-Infinity and values outside the safe-integer range become 0, and
// fractions round down (-0.5 becomes -1, which the callers reject).
static double toCopyOffset(JSC::ThrowScope& scope, JSC::JSGlobalObject* globalObject, JSValue value)
{
    if (value.isNumber()) {
        double n = value.asNumber();
        if (std::isfinite(n) && std::trunc(n) == n) return n;
    }
    double n = value.toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (std::isnan(n)) return 0;
    if (n < JSC::minSafeInteger()) return 0;
    if (n > JSC::maxSafeInteger()) return 0;
    return std::floor(n);
}

// https://github.com/nodejs/node/blob/v22.9.0/lib/buffer.js#L825
// https://github.com/nodejs/node/blob/v22.9.0/lib/buffer.js#L205
static JSC::EncodedJSValue jsBufferPrototypeFunction_copyBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    auto targetValue = callFrame->argument(0);
    auto targetStartValue = callFrame->argument(1);
    auto sourceStartValue = callFrame->argument(2);
    auto sourceEndValue = callFrame->argument(3);

    auto source = castedThis;
    auto target = dynamicDowncast<JSArrayBufferView>(targetValue);
    if (!target) {
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "target"_s, "Buffer or Uint8Array"_s, targetValue);
    }

    // Coerce each argument, then immediately bound-check against the
    // buffer state AT THAT POINT — matches Node's lib/buffer.js evaluation
    // order. Each coerce+check pair reads byteLength() fresh because an
    // earlier argument's valueOf may have shrunk the source, and a
    // sourceStart that was valid against the pre-coercion length must not
    // be retroactively invalidated by a later sourceEnd's side effect
    // (Node returns 0 in that case). After all coercions finish, a final
    // byteLength() read clamps sourceEnd to the post-side-effect length
    // so the memmove stays inside the current logical range, even if
    // valueOf resized the buffer after its own argument was checked.
    //
    // toCopyOffset() calls toNumber() which invokes user valueOf /
    // Symbol.toPrimitive. Those callbacks can transfer() (detach →
    // vector() returns nullptr) or resize() a resizable ArrayBuffer
    // (pointer stays valid, logical length shrinks). The final clamp
    // handles both: a detached buffer has byteLength 0 → sourceStart >=
    // sourceEnd → we return 0 without touching the null vector.
    //
    // The offsets stay doubles until the range checks are done: a
    // coerced offset can be any integral double (2**53, 1e308), and
    // converting one of those to size_t before comparing it against the
    // buffer lengths is undefined behavior.
    double targetStartD = 0;
    if (!targetStartValue.isUndefined()) {
        targetStartD = toCopyOffset(throwScope, lexicalGlobalObject, targetStartValue);
        RETURN_IF_EXCEPTION(throwScope, {});
        if (targetStartD < 0) return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "targetStart"_s, ">= 0"_s, jsNumber(targetStartD));
    }

    double sourceStartD = 0;
    if (!sourceStartValue.isUndefined()) {
        sourceStartD = toCopyOffset(throwScope, lexicalGlobalObject, sourceStartValue);
        RETURN_IF_EXCEPTION(throwScope, {});
        // sourceStart is bound-checked against source.length as seen
        // here — BEFORE the later sourceEnd coercion gets a chance to
        // shrink the source. A primitive sourceStart valid against the
        // original length must stay valid even if sourceEnd's valueOf
        // resizes mid-call (Node behavior: the call then just copies 0).
        auto sourceLengthAtCheck = source->byteLength();
        if (sourceStartD < 0 || sourceStartD > static_cast<double>(sourceLengthAtCheck)) return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "sourceStart"_s, makeString(">= 0 && <= "_s, sourceLengthAtCheck), jsNumber(sourceStartD));
    }

    bool sourceEndGiven = !sourceEndValue.isUndefined();
    double sourceEndD = 0;
    if (sourceEndGiven) {
        sourceEndD = toCopyOffset(throwScope, lexicalGlobalObject, sourceEndValue);
        RETURN_IF_EXCEPTION(throwScope, {});
        if (sourceEndD < 0) return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "sourceEnd"_s, ">= 0"_s, jsNumber(sourceEndD));
    }

    // Single post-coercion read for the hot path. byteLength is 0 for a
    // detached buffer so the range checks below naturally no-op a detach
    // into "copy 0".
    auto sourceLength = source->byteLength();
    auto targetLength = target->byteLength();

    // If valueOf resized the source smaller, don't read past the new end
    // even if the user passed a larger sourceEnd — that would bypass the
    // JS-enforced resize boundary and leak hidden bytes into target.
    if (!sourceEndGiven || sourceEndD > static_cast<double>(sourceLength))
        sourceEndD = static_cast<double>(sourceLength);

    if (targetStartD >= static_cast<double>(targetLength) || sourceStartD >= sourceEndD) {
        return JSValue::encode(jsNumber(0));
    }

    // Every offset is now below the length of a live buffer, so it fits a size_t.
    size_t targetStart = static_cast<size_t>(targetStartD);
    size_t sourceStart = static_cast<size_t>(sourceStartD);
    size_t sourceEnd = static_cast<size_t>(sourceEndD);

    if (sourceEnd - sourceStart > targetLength - targetStart)
        sourceEnd = sourceStart + (targetLength - targetStart);

    // nb > 0 here: `sourceStart >= sourceEnd` and `targetStart >=
    // targetLength` were both ruled out above, so the clamp on the
    // preceding line assigns `sourceStart + (targetLength - targetStart)`
    // with a strictly positive addend, keeping sourceEnd > sourceStart.
    // vector() is only nullptr when byteLength == 0, which would have
    // forced sourceStart >= sourceEnd and returned above.
    size_t nb = sourceEnd - sourceStart;
    auto sourceStartPtr = reinterpret_cast<unsigned char*>(source->vector()) + sourceStart;
    auto targetStartPtr = reinterpret_cast<unsigned char*>(target->vector()) + targetStart;
    memmove(targetStartPtr, sourceStartPtr, nb);

    return JSValue::encode(jsNumber(nb));
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_equalsBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    if (callFrame->argumentCount() < 1) {
        throwVMError(lexicalGlobalObject, throwScope, createNotEnoughArgumentsError(lexicalGlobalObject));
        return {};
    }

    auto buffer = callFrame->uncheckedArgument(0);
    JSC::JSArrayBufferView* view = dynamicDowncast<JSC::JSArrayBufferView>(buffer);
    if (!view) [[unlikely]] {
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "otherBuffer"_s, "Buffer or Uint8Array"_s, buffer);
    }

    // Either side may be detached: it then has byteLength() 0 and a null vector,
    // and only equals another empty view, like in Node. The memcmp below is
    // skipped for a zero length, so the null vector is never read.
    size_t length = castedThis->byteLength();
    if (length != view->byteLength())
        return JSValue::encode(jsBoolean(false));

    return JSValue::encode(jsBoolean(!length || castedThis->vector() == view->vector() || !memcmp(castedThis->vector(), view->vector(), length)));
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_fillBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // No early return for 0 arguments: Node's fill() forwards an undefined
    // value into the numeric path, which zero-fills the whole buffer.
    auto value = callFrame->argument(0);
    // Capture byteLength up front for two orthogonal purposes:
    //  1. The upper-bound argument to validateInteger(end) so `end >
    //     buf.length` throws ERR_OUT_OF_RANGE with Node's wording and
    //     against the length the caller saw (matches Node: parseEncoding
    //     may run a user toString before this check, but the Node-
    //     compat error message still uses the pre-call length).
    //  2. The default for `end` when the caller omitted it.
    // This read is pre-coercion; it's only ever compared against the
    // user's raw number or used as a default. The actual write range is
    // clamped against a single post-coercion byteLength read (after all
    // observable side effects) right before the memset/memmove — THAT
    // read is what keeps the write inside the current logical length
    // even if valueOf detached or resized the buffer.
    size_t limit = castedThis->byteLength();
    bool hasOwnLength = false;
    if (castedThis->structure()->maxOffset() != invalidOffset) [[unlikely]] {
        if (JSValue length = castedThis->getDirect(vm, JSC::Identifiers::lengthAtom()); length && length.isUInt32()) {
            limit = length.asUInt32();
            hasOwnLength = true;
        }
    } else if (value.isInt32() && callFrame->argumentCount() == 1 && limit) {
        // Nothing is coerced here, so `limit` is still the length.
        memset(castedThis->typedVector(), static_cast<uint8_t>(value.asInt32()), limit);
        return JSValue::encode(castedThis);
    }
    size_t offset = 0;
    size_t end = limit;
    WebCore::BufferEncodingType encoding = WebCore::BufferEncodingType::utf8;
    // argument() (not uncheckedArgument) so trailing positional arguments past
    // the fourth are ignored like Node's plain-JS fill(value, offset, end,
    // encoding) signature, instead of degrading every slot to undefined.
    JSValue offsetValue = callFrame->argument(1);
    JSValue endValue = callFrame->argument(2);
    JSValue encodingValue = callFrame->argument(3);

    // Node's _fill only reinterprets a string offset/end as the encoding when the
    // fill value is itself a string; otherwise validateInteger below rejects them.
    // The offset-slot branch also discards end: fill("a", "hex", 3) fills everything.
    if (value.isString()) {
        if (offsetValue.isUndefined() || offsetValue.isString()) {
            encodingValue = offsetValue;
            offsetValue = jsUndefined();
            endValue = jsUndefined();
        } else if (endValue.isString()) {
            encodingValue = endValue;
            endValue = jsUndefined();
        }
    }

    // ── 1. Encoding parse (FIRST validation) ────────────────────────────
    // Node validates encoding before either `validateInteger` call, so
    // `fill("a", 0, buf.length + 1, "bogus")` and `fill("a", -1, 0,
    // "bogus")` throw ERR_UNKNOWN_ENCODING (not ERR_OUT_OF_RANGE) — the
    // encoding error wins. Resolving the encoding is also the first
    // user-JS-visible call: `toString` on an object encoding can detach
    // or resize castedThis; the post-coercion clamp further down reads
    // byteLength() once more to catch any such effect.
    if (value.isString()) {
        std::optional<JSString*> encodingString = resolveEncodingString(scope, lexicalGlobalObject, encodingValue);
        RETURN_IF_EXCEPTION(scope, {});
        if (encodingString) {
            encoding = parseEncoding(scope, lexicalGlobalObject, *encodingString, encodingValue, true);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    // ── 2. Pure offset / end coercion (no user JS) ──────────────────────
    // Node routes both through validateOffset (= validateInteger), so a
    // fractional or NaN offset/end throws ERR_OUT_OF_RANGE "an integer"
    // instead of being truncated. parseEncoding above may have
    // detached/resized the buffer, but the `limit` captured pre-coercion
    // is still the correct Node-compat upper bound for ERR_OUT_OF_RANGE;
    // the final write range is clamped against a separate post-coercion
    // byteLength read further down.
    //     https://github.com/nodejs/node/blob/v22.9.0/lib/buffer.js#L1066-L1079
    if (!offsetValue.isUndefined()) {
        Bun::V::validateInteger(scope, lexicalGlobalObject, offsetValue, "offset"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength), &offset);
        RETURN_IF_EXCEPTION(scope, {});
        // Node only reads `end` once `offset` is present: fill(v, undefined, end)
        // ignores end (it is never validated) and fills the whole buffer.
        if (!endValue.isUndefined()) {
            Bun::V::validateInteger(scope, lexicalGlobalObject, endValue, "end"_s, jsNumber(0), jsNumber(limit), &end);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    // Node short-circuits empty/inverted ranges before coercing `value`,
    // so a throwing valueOf / empty Uint8Array / detached view passed
    // with an empty range stays a no-op.
    if (offset >= end) {
        RELEASE_AND_RETURN(scope, JSValue::encode(castedThis));
    }

    // ── 3. Value coercion per branch ────────────────────────────────────
    // toInt32 / toWTFString can invoke user valueOf / toString that
    // detaches or resizes castedThis. Captures enough to do the write
    // without touching `value` again.
    WTF::String stringValue;
    JSC::JSArrayBufferView* viewValue = nullptr;
    size_t viewValueLength = 0;
    uint8_t byteValue = 0;
    enum { StringBranch,
        ViewBranch,
        ByteBranch } branch;

    if (value.isString()) {
        branch = StringBranch;
        stringValue = value.toWTFString(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
    } else if (auto* view = dynamicDowncast<JSC::JSArrayBufferView>(value)) {
        branch = ViewBranch;
        viewValue = view;
        // Single read of viewValue->byteLength() — used both for the
        // empty check here and for the repeat length in the write loop.
        // No further side effects can run before the write, so the value
        // is stable. A detached view reads as 0 and is rejected as an
        // empty fill value, like in Node.
        viewValueLength = viewValue->byteLength();
        if (viewValueLength == 0) [[unlikely]] {
            scope.throwException(lexicalGlobalObject, createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_ARG_VALUE, "Buffer cannot be empty"_s));
            return {};
        }
    } else {
        branch = ByteBranch;
        byteValue = static_cast<uint8_t>(value.toInt32(lexicalGlobalObject) & 0xFF);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // ── 4. Post-coercion clamp ──────────────────────────────────────────
    // Read castedThis->byteLength() once here, after every observable
    // side effect has run, and clamp the write range into it. This is
    // what keeps the write inside the current logical length if valueOf
    // shrank a resizable ArrayBuffer, and folds detach into a clean
    // return (byteLength 0 → offset >= end → return below).
    const size_t postLimit = castedThis->byteLength();
    if (hasOwnLength && end > postLimit) [[unlikely]]
        return Bun::ERR::BUFFER_OUT_OF_BOUNDS(scope, lexicalGlobalObject, ""_s);
    if (offset > postLimit) offset = postLimit;
    if (end > postLimit) end = postLimit;
    if (offset >= end) {
        RELEASE_AND_RETURN(scope, JSValue::encode(castedThis));
    }

    // ── 5. Write. typedVector() is non-null here (postLimit > 0). ───────
    auto* startPtr = castedThis->typedVector() + offset;
    size_t span = end - offset;

    switch (branch) {
    case StringBranch: {
        EncodedSlice str = Zig::toEncodedSlice(stringValue);
        if (str.len == 0) {
            memset(startPtr, 0, span);
        } else if (!Bun__Buffer_fill(&str, startPtr, span, encoding)) [[unlikely]] {
            return Bun::ERR::INVALID_ARG_VALUE(scope, lexicalGlobalObject, "value"_s, value);
        }
        break;
    }
    case ViewBranch: {
        auto* head = startPtr;
        size_t remain = span;
        size_t length = std::min<size_t>(viewValueLength, remain);

        memmove(head, viewValue->vector(), length);
        remain -= length;
        head += length;
        while (remain >= length && length > 0) {
            memmove(head, startPtr, length);
            remain -= length;
            head += length;
            length <<= 1;
        }
        if (remain > 0) {
            memmove(head, startPtr, remain);
        }
        break;
    }
    case ByteBranch:
        memset(startPtr, byteValue, span);
        break;
    }

    RELEASE_AND_RETURN(scope, JSValue::encode(castedThis));
}

static ssize_t indexOfOffset(size_t length, ssize_t offset_i64, ssize_t needle_length, bool is_forward)
{
    auto length_i64 = static_cast<ssize_t>(length);
    if (offset_i64 < 0) {
        if (offset_i64 + length_i64 >= 0) {
            // Negative offsets count backwards from the end of the buffer.
            return length_i64 + offset_i64;
        } else if (is_forward || needle_length == 0) {
            // indexOf from before the start of the buffer: search the whole buffer.
            return 0;
        } else {
            // lastIndexOf from before the start of the buffer: no match.
            return -1;
        }
    } else {
        if (offset_i64 + needle_length <= length_i64) {
            // Valid positive offset.
            return offset_i64;
        } else if (needle_length == 0) {
            // Out of buffer bounds, but empty needle: point to end of buffer.
            return length_i64;
        } else if (is_forward) {
            // indexOf from past the end of the buffer: no match.
            return -1;
        } else {
            // lastIndexOf from past the end of the buffer: search the whole buffer.
            return length_i64 - 1;
        }
    }
}

static int64_t indexOf(const uint8_t* thisPtr, int64_t thisLength, const uint8_t* valuePtr, int64_t valueLength, int64_t byteOffset)
{
    const size_t haystackLen = static_cast<size_t>(thisLength - byteOffset);
    const uint8_t* haystackPtr = thisPtr + byteOffset;

    if (valueLength == 1) {
        // Use SIMD-optimized single-byte search
        size_t result = highway_index_of_char(haystackPtr, haystackLen, valuePtr[0]);
        if (result == haystackLen) return -1;
        return byteOffset + static_cast<int64_t>(result);
    }

    // Use SIMD-optimized multi-byte search
    void* result = highway_memmem(haystackPtr, haystackLen, valuePtr, static_cast<size_t>(valueLength));
    if (result == nullptr) return -1;
    return byteOffset + static_cast<int64_t>(static_cast<const uint8_t*>(result) - haystackPtr);
}

// UCS2 searches operate on whole uint16_t units (Node's SearchString<uint16_t>),
// so a match can only start on an even byte offset.
static int64_t indexOf16(const uint8_t* thisPtr, int64_t thisLength, const uint8_t* valuePtr, int64_t valueLength, int64_t byteOffset)
{
    if (thisLength == 1) return -1;
    if (valueLength == 1) return -1;
    thisLength /= 2;
    valueLength /= 2;
    byteOffset /= 2;
    const uint16_t* haystack = reinterpret_cast<const uint16_t*>(thisPtr);
    size_t result = highway_memmem16(haystack + byteOffset, static_cast<size_t>(thisLength - byteOffset),
        reinterpret_cast<const uint16_t*>(valuePtr), static_cast<size_t>(valueLength));
    if (result == kHighwayNotFound) return -1;
    return (byteOffset + static_cast<int64_t>(result)) * 2;
}

static int64_t lastIndexOf16(const uint8_t* thisPtr, int64_t thisLength, const uint8_t* valuePtr, int64_t valueLength, int64_t byteOffset)
{
    if (thisLength == 1) return -1;
    if (valueLength == 1) return -1;
    thisLength /= 2;
    valueLength /= 2;
    byteOffset /= 2;
    int64_t haystackLen = std::min(thisLength, byteOffset + valueLength);
    if (haystackLen < valueLength) return -1;
    size_t result = highway_memrmem16(reinterpret_cast<const uint16_t*>(thisPtr), static_cast<size_t>(haystackLen),
        reinterpret_cast<const uint16_t*>(valuePtr), static_cast<size_t>(valueLength));
    if (result == kHighwayNotFound) return -1;
    return static_cast<int64_t>(result) * 2;
}

static int64_t lastIndexOf(const uint8_t* thisPtr, int64_t thisLength, const uint8_t* valuePtr, int64_t valueLength, int64_t byteOffset)
{
    int64_t haystackLen = std::min(thisLength, byteOffset + valueLength);
    if (haystackLen < valueLength) return -1;
    size_t result = highway_memrmem(thisPtr, static_cast<size_t>(haystackLen),
        valuePtr, static_cast<size_t>(valueLength));
    if (result == kHighwayNotFound) return -1;
    return static_cast<int64_t>(result);
}

// Port of the search-range handling in Node's src/node_buffer.cc
// (IndexOfString / IndexOfBuffer / IndexOfNumber): `end` is the exclusive
// upper bound of the search range. Returns true when a real search should run,
// with *offsetOut / *searchEndOut set; otherwise *immediateResult holds the
// value to return (the clamped offset for an empty needle, or -1).
static bool computeIndexOfRange(size_t haystackLength, double byteOffsetD, double endD, size_t needleLength, bool isForward, bool isUTF16, size_t* offsetOut, size_t* searchEndOut, int64_t* immediateResult)
{
    size_t searchEnd = static_cast<size_t>(std::min<double>(std::max<double>(endD, 0), static_cast<double>(haystackLength)));
    if (isUTF16) searchEnd &= ~static_cast<size_t>(1);
    ssize_t optOffset = indexOfOffset(haystackLength, static_cast<ssize_t>(byteOffsetD), static_cast<ssize_t>(needleLength), isForward);

    if (needleLength == 0) {
        // Match String#indexOf()/lastIndexOf() behavior, but clamp to searchEnd.
        *immediateResult = std::min<int64_t>(optOffset, static_cast<int64_t>(searchEnd));
        return false;
    }
    if (haystackLength == 0 || optOffset <= -1) {
        *immediateResult = -1;
        return false;
    }
    size_t offset = static_cast<size_t>(optOffset);
    if (!isForward && offset >= searchEnd) {
        // For backward search, clamp the start to within the search range.
        if (searchEnd == 0) {
            *immediateResult = -1;
            return false;
        }
        offset = searchEnd - 1;
    } else if (isForward && offset >= searchEnd) {
        *immediateResult = -1;
        return false;
    }
    if ((isForward && needleLength + offset > searchEnd) || needleLength > searchEnd) {
        *immediateResult = -1;
        return false;
    }
    *offsetOut = offset;
    *searchEndOut = searchEnd;
    return true;
}

static int64_t indexOfNumber(JSC::JSGlobalObject* lexicalGlobalObject, bool last, const uint8_t* typedVector, size_t byteLength, double byteOffsetD, double endD, uint8_t byteValue)
{
    size_t byteOffset = 0;
    size_t searchEnd = 0;
    int64_t immediateResult = -1;
    if (!computeIndexOfRange(byteLength, byteOffsetD, endD, 1, !last, false, &byteOffset, &searchEnd, &immediateResult))
        return immediateResult;

    if (last) {
        size_t len = byteOffset + 1;
        size_t result = highway_last_index_of_char(typedVector, len, byteValue);
        return result == len ? -1 : static_cast<int64_t>(result);
    }
    size_t len = searchEnd - byteOffset;
    size_t result = highway_index_of_char(typedVector + byteOffset, len, byteValue);
    if (result == len) return -1;
    return static_cast<int64_t>(result + byteOffset);
}

// ucs2 and utf16le name the same encoding (the parser normalizes every alias
// to utf16le); UTF-16 searches operate on whole 16-bit units.
static inline bool isUTF16Encoding(BufferEncodingType encoding)
{
    return encoding == BufferEncodingType::utf16le || encoding == BufferEncodingType::ucs2;
}

static int64_t indexOfString(JSC::JSGlobalObject* lexicalGlobalObject, bool last, const uint8_t* typedVector, size_t byteLength, double byteOffsetD, double endD, JSString* str, BufferEncodingType encoding)
{
    VM& vm = lexicalGlobalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto view = str->view(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, -1);
    const bool isUTF16 = isUTF16Encoding(encoding);

    // Where the string's own bytes are its encoding, they are searched for in place.
    std::span<const uint8_t> needle;
    if (view->is8Bit() && (encoding == BufferEncodingType::latin1 || encoding == BufferEncodingType::ascii || (encoding == BufferEncodingType::utf8 && WTF::charactersAreAllASCII(view->span8())))) {
        needle = byteCast<uint8_t>(view->span8());
    } else if (!view->is8Bit() && isUTF16) {
        needle = asBytes(view->span16());
    } else {
        JSC::EncodedJSValue encodedBuffer = constructFromEncoding(lexicalGlobalObject, view, encoding);
        RETURN_IF_EXCEPTION(scope, -1);
        needle = uncheckedDowncast<JSC::JSUint8Array>(JSC::JSValue::decode(encodedBuffer))->typedSpan();
    }
    size_t needleLength = needle.size();

    // Node's IndexOfString rounds haystack_length down to even for UCS2 before
    // IndexOfOffset (unlike IndexOfBuffer, which uses the raw byte length).
    size_t haystackLength = isUTF16 ? byteLength & ~static_cast<size_t>(1) : byteLength;

    size_t byteOffset = 0;
    size_t searchEnd = 0;
    int64_t immediateResult = -1;
    if (!computeIndexOfRange(haystackLength, byteOffsetD, endD, needleLength, !last, isUTF16, &byteOffset, &searchEnd, &immediateResult))
        return immediateResult;

    const uint8_t* typedVectorValue = needle.data();
    if (isUTF16) {
        if (!last)
            byteOffset += byteOffset % 2;
        return last ? lastIndexOf16(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset)
                    : indexOf16(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset);
    }
    return last ? lastIndexOf(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset)
                : indexOf(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset);
}

static int64_t indexOfBuffer(JSC::JSGlobalObject* lexicalGlobalObject, bool last, const uint8_t* typedVector, size_t byteLength, double byteOffsetD, double endD, JSC::JSGenericTypedArrayView<JSC::Uint8Adaptor>* array, BufferEncodingType encoding)
{
    size_t needleLength = array->byteLength();
    const bool isUTF16 = isUTF16Encoding(encoding);

    size_t byteOffset = 0;
    size_t searchEnd = 0;
    int64_t immediateResult = -1;
    // Node's IndexOfBuffer wraps negative offsets against the raw byte length,
    // then floors to 16-bit units only for the search itself.
    if (!computeIndexOfRange(byteLength, byteOffsetD, endD, needleLength, !last, isUTF16, &byteOffset, &searchEnd, &immediateResult))
        return immediateResult;

    const uint8_t* typedVectorValue = array->typedVector();
    if (isUTF16) {
        return last ? lastIndexOf16(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset)
                    : indexOf16(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset);
    }
    return last ? lastIndexOf(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset)
                : indexOf(typedVector, searchEnd, typedVectorValue, needleLength, byteOffset);
}

static int64_t indexOf(JSC::JSGlobalObject* lexicalGlobalObject, ThrowScope& scope, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter buffer, bool last)
{
    bool dir = !last;
    size_t byteLength = buffer->byteLength();
    std::optional<BufferEncodingType> encoding = std::nullopt;
    double byteOffsetD = 0;

    // An empty haystack is NOT an immediate -1: Node still finds an empty
    // needle in it (Buffer.alloc(0).indexOf(Buffer.alloc(0)) === 0).
    // computeIndexOfRange handles both the empty haystack and empty needle.

    auto valueValue = callFrame->argument(0);
    auto byteOffsetValue = callFrame->argument(1);
    auto endValue = callFrame->argument(2);
    auto encodingValue = callFrame->argument(3);

    // Buffer.prototype.indexOf(value[, byteOffset[, end]][, encoding]):
    // a string `end` is an encoding (Node's lib/buffer.js wrapper), and a
    // string `byteOffset` is an encoding that takes precedence over it
    // (bidirectionalIndexOf).
    if (endValue.isString()) {
        encodingValue = endValue;
        endValue = jsUndefined();
    }

    double endD = std::numeric_limits<double>::infinity();
    if (!endValue.isUndefined()) {
        endD = endValue.toNumber(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, -1);
        if (std::isnan(endD)) endD = std::numeric_limits<double>::infinity();
    }

    if (byteOffsetValue.isString()) {
        encodingValue = byteOffsetValue;
        byteOffsetValue = jsUndefined();
        byteOffsetD = std::numeric_limits<double>::quiet_NaN();
    } else {
        // toNumber() can trigger JavaScript execution (valueOf/Symbol.toPrimitive),
        // which could detach the underlying ArrayBuffer. We must re-fetch the
        // pointer and length after this call.
        byteOffsetD = byteOffsetValue.toNumber(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, -1);
        if (byteOffsetD > 0x7fffffffp0f) byteOffsetD = 0x7fffffffp0f;
        if (byteOffsetD < -0x80000000p0f) byteOffsetD = -0x80000000p0f;
    }

    // After any call that can trigger JS execution (toNumber, toWTFString,
    // toString), the buffer may have been detached. We must re-fetch typedVector
    // and byteLength from the buffer right before use, and check for detachment
    // after all JS calls in each code path are complete.

    // Helper: re-fetch buffer state after JS calls. Returns false if the buffer
    // was detached; the caller returns -1 (matches Node.js for a detached
    // haystack). A merely EMPTY haystack is not -1; see computeIndexOfRange.
    auto refetchBufferState = [&](const uint8_t*& typedVector, size_t& len) -> bool {
        if (buffer->isDetached()) [[unlikely]] {
            typedVector = nullptr;
            len = 0;
            return false;
        }
        typedVector = buffer->typedVector();
        len = buffer->byteLength();
        return true;
    };

    if (std::isnan(byteOffsetD)) byteOffsetD = dir ? 0 : byteLength;

    if (valueValue.isNumber()) {
        auto byteValue = static_cast<uint8_t>((valueValue.toInt32(lexicalGlobalObject)) % 256);
        RETURN_IF_EXCEPTION(scope, -1);
        const uint8_t* typedVector;
        if (!refetchBufferState(typedVector, byteLength)) return -1;
        return indexOfNumber(lexicalGlobalObject, last, typedVector, byteLength, byteOffsetD, endD, byteValue);
    }

    WTF::String encodingString;
    if (!encodingValue.isUndefined()) {
        encodingString = encodingValue.toWTFString(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        encoding = parseEnumerationFromString<BufferEncodingType>(encodingString);
    } else {
        encoding = BufferEncodingType::utf8;
    }

    if (valueValue.isString()) {
        if (!encoding.has_value()) {
            return Bun::ERR::UNKNOWN_ENCODING(scope, lexicalGlobalObject, encodingString);
        }
        auto* str = valueValue.toString(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, -1);
        const uint8_t* typedVector;
        if (!refetchBufferState(typedVector, byteLength)) return -1;
        return indexOfString(lexicalGlobalObject, last, typedVector, byteLength, byteOffsetD, endD, str, encoding.value());
    }

    if (auto* array = dynamicDowncast<JSC::JSUint8Array>(valueValue)) {
        if (!encoding.has_value()) encoding = BufferEncodingType::utf8;
        const uint8_t* typedVector;
        if (!refetchBufferState(typedVector, byteLength)) return -1;
        // A needle whose backing buffer was detached by a valueOf/toPrimitive
        // callback above reports byteLength()==0; computeIndexOfRange's
        // empty-needle path handles that (clamped to `end`) without touching
        // typedVector(), so no explicit isDetached() branch is needed here.
        return indexOfBuffer(lexicalGlobalObject, last, typedVector, byteLength, byteOffsetD, endD, array, encoding.value());
    }

    {
        // Matches Node's ERR_INVALID_ARG_TYPE('value', ['number', 'string', 'Buffer', 'Uint8Array'], val).
        Bun::MessageBuilder messageBuilder;
        messageBuilder.append("The \"value\" argument must be one of type number or string or an instance of Buffer or Uint8Array. Received "_s);
        Bun::determineSpecificType(JSC::getVM(lexicalGlobalObject), lexicalGlobalObject, messageBuilder, valueValue);
        RETURN_IF_EXCEPTION(scope, -1);
        scope.throwException(lexicalGlobalObject, Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, messageBuilder));
        return -1;
    }
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_includesBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto index = indexOf(lexicalGlobalObject, scope, callFrame, castedThis, false);
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(jsBoolean(index != -1));
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_indexOfBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto index = indexOf(lexicalGlobalObject, scope, callFrame, castedThis, false);
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(jsNumber(index));
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_inspectBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto recurseTimes = callFrame->argument(0);
    UNUSED_PARAM(recurseTimes);
    auto ctx = callFrame->argument(1);

    WTF::StringBuilder result;
    if (castedThis->getPrototypeDirect() == lexicalGlobalObject->typedArrayPrototype(TypeUint8)) [[unlikely]]
        result.append("<Uint8Array"_s);
    else
        result.append("<Buffer"_s);
    auto data = castedThis->span();
    auto alphabet = "0123456789abcdef"_s;
    auto any = false;

    auto max = globalObject->INSPECT_MAX_BYTES;
    auto actualMaxD = std::min<double>(max, data.size());
    size_t actualMax = actualMaxD;

    for (auto item : data.first(actualMax)) {
        any = true;
        result.append(' ');
        result.append(alphabet[item / 16]);
        result.append(alphabet[item % 16]);
    }
    if (data.size() > max) {
        auto remaining = data.size() - max;
        result.append(makeString(" ... "_s, remaining, " more byte"_s));
        if (remaining > 1) result.append('s');
    }

    // Inspect special properties as well, if possible.
    if (ctx.toBoolean(globalObject)) {
        auto showHidden = ctx.get(globalObject, Identifier::fromString(vm, "showHidden"_s));
        RETURN_IF_EXCEPTION(scope, {});
        JSC::PropertyNameArrayBuilder array(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Exclude);

        auto filter = showHidden.toBoolean(globalObject) ? DontEnumPropertiesMode::Include : DontEnumPropertiesMode::Exclude;

        if (castedThis->hasNonReifiedStaticProperties()) [[unlikely]] {
            castedThis->reifyAllStaticProperties(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
        castedThis->getOwnNonIndexPropertyNames(globalObject, array, filter);
        RETURN_IF_EXCEPTION(scope, {});

        if (array.size() > 0) {
            any = true;
            if (data.size() > 0) {
                result.append(',');
            }
            result.append(' ');
            size_t i = 0;
            for (auto ident : array) {
                if (i > 0) result.append(", "_s);
                result.append(ident.string());
                result.append(": "_s);
                auto value = castedThis->get(globalObject, ident);
                RETURN_IF_EXCEPTION(scope, {});
                auto inspected = Bun__inspect_singleline(globalObject, value).transferToWTFString();
                RETURN_IF_EXCEPTION(scope, {});
                result.append(inspected);
                i++;
            }
        }
    }
    if (!any) result.append(' ');
    result.append('>');
    return JSValue::encode(JSC::jsString(vm, result.toString().impl()));
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_lastIndexOfBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto index = indexOf(lexicalGlobalObject, scope, callFrame, castedThis, true);
    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(jsNumber(index));
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_swap16Body(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // A detached buffer has byteLength() 0: nothing below touches its null vector
    // and it is returned unchanged, like in Node.
    constexpr size_t elemSize = 2;
    size_t length = castedThis->byteLength();
    if (length % elemSize != 0) {
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_BUFFER_SIZE, "Buffer size must be a multiple of 16-bits"_s);
    }

    highway_bswap16(castedThis->typedVector(), length);

    return JSC::JSValue::encode(castedThis);
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_swap32Body(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // A detached buffer has byteLength() 0: nothing below touches its null vector
    // and it is returned unchanged, like in Node.
    constexpr size_t elemSize = 4;
    size_t length = castedThis->byteLength();
    if (length % elemSize != 0) {
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_BUFFER_SIZE, "Buffer size must be a multiple of 32-bits"_s);
    }

    highway_bswap32(castedThis->typedVector(), length);

    return JSC::JSValue::encode(castedThis);
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_swap64Body(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    // A detached buffer has byteLength() 0: nothing below touches its null vector
    // and it is returned unchanged, like in Node.
    constexpr size_t elemSize = 8;
    size_t length = castedThis->byteLength();
    if (length % elemSize != 0) {
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_BUFFER_SIZE, "Buffer size must be a multiple of 64-bits"_s);
    }

    highway_bswap64(castedThis->typedVector(), length);

    return JSC::JSValue::encode(castedThis);
}

JSC::EncodedJSValue jsBufferToStringFromBytes(JSGlobalObject* lexicalGlobalObject, ThrowScope& scope, std::span<const uint8_t> bytes, BufferEncodingType encoding)
{
    auto& vm = lexicalGlobalObject->vm();

    if (bytes.size() == 0) [[unlikely]] {
        RELEASE_AND_RETURN(scope, JSValue::encode(jsEmptyString(vm)));
    }

    if (bytes.size() > WTF::String::MaxLength) {
        return Bun::ERR::STRING_TOO_LONG(scope, lexicalGlobalObject);
    }

    // Check encoding-specific output size limits
    // For hex, output is 2x input size
    if (encoding == BufferEncodingType::hex && bytes.size() > WTF::String::MaxLength / 2) {
        return Bun::ERR::STRING_TOO_LONG(scope, lexicalGlobalObject);
    }
    // For base64, output is ceil(input * 4 / 3)
    if ((encoding == BufferEncodingType::base64 || encoding == BufferEncodingType::base64url) && bytes.size() > (WTF::String::MaxLength / 4) * 3) {
        return Bun::ERR::STRING_TOO_LONG(scope, lexicalGlobalObject);
    }

    switch (encoding) {
    case WebCore::BufferEncodingType::buffer: {
        auto* buffer = createUninitializedBuffer(lexicalGlobalObject, bytes.size());
        RETURN_IF_EXCEPTION(scope, {});
        if (!buffer) [[unlikely]] {
            throwOutOfMemoryError(lexicalGlobalObject, scope);
            return {};
        }
        memcpy(buffer->vector(), bytes.data(), bytes.size());
        return JSC::JSValue::encode(buffer);
    }
    case BufferEncodingType::latin1: {
        std::span<Latin1Character> data;
        String str = Bun::tryCreateUninitializedStringForBytes(bytes.size(), data);
        if (str.isNull()) [[unlikely]] {
            return Bun::ERR::MEMORY_ALLOCATION_FAILED(scope, lexicalGlobalObject);
        }

        memcpy(data.data(), bytes.data(), bytes.size());
        return JSValue::encode(Bun::jsDecodedString(vm, WTF::move(str)));
    }
    case BufferEncodingType::ucs2:
    case BufferEncodingType::utf16le: {
        std::span<char16_t> data;
        size_t u16length = bytes.size() / 2;
        if (u16length == 0) {
            return JSValue::encode(jsEmptyString(vm));
        }
        String str = Bun::tryCreateUninitializedStringForBytes(u16length, data);
        if (str.isNull()) [[unlikely]] {
            return Bun::ERR::MEMORY_ALLOCATION_FAILED(scope, lexicalGlobalObject);
        }
        memcpy(reinterpret_cast<void*>(data.data()), bytes.data(), u16length * 2);
        return JSValue::encode(Bun::jsDecodedString(vm, WTF::move(str)));
    }
    case BufferEncodingType::ascii: {
        std::span<Latin1Character> data;
        String str = Bun::tryCreateUninitializedStringForBytes(bytes.size(), data);
        if (str.isNull()) [[unlikely]] {
            return Bun::ERR::MEMORY_ALLOCATION_FAILED(scope, lexicalGlobalObject);
        }
        Bun__encoding__writeLatin1(byteCast<Latin1Character>(bytes.data()), bytes.size(), byteCast<uint8_t>(data.data()), data.size(), static_cast<uint8_t>(encoding));
        return JSValue::encode(Bun::jsDecodedString(vm, WTF::move(str)));
    }

    case WebCore::BufferEncodingType::utf8:
    case WebCore::BufferEncodingType::base64:
    case WebCore::BufferEncodingType::base64url:
    case WebCore::BufferEncodingType::hex: {
        constexpr size_t lengthOfLongestDigest = 64;
        if (bytes.size() <= lengthOfLongestDigest && encoding == BufferEncodingType::base64)
            return JSValue::encode(Bun::jsDecodedString(vm, WTF::base64EncodeToString(bytes)));
        if (bytes.size() <= lengthOfLongestDigest && encoding == BufferEncodingType::hex) {
            std::span<Latin1Character> digits;
            auto text = String::createUninitialized(bytes.size() * 2, digits);
            // Unlike a table or an index into a span, this is vectorized.
            auto digit = [](uint8_t nibble) -> uint8_t { return nibble + (nibble < 10 ? '0' : 'a' - 10); };
            auto* next = digits.data();
            for (uint8_t byte : bytes) {
                *next++ = digit(byte >> 4);
                *next++ = digit(byte & 15);
            }
            return JSValue::encode(Bun::jsDecodedString(vm, WTF::move(text)));
        }
        EncodedJSValue res = Bun__encoding__toString(bytes.data(), bytes.size(), lexicalGlobalObject, static_cast<uint8_t>(encoding));
        RETURN_IF_EXCEPTION(scope, {});

        JSValue stringValue = JSValue::decode(res);
        if (!stringValue.isString()) [[unlikely]] {
            scope.throwException(lexicalGlobalObject, stringValue);
            return {};
        }

        RELEASE_AND_RETURN(scope, JSValue::encode(stringValue));
    }
    default: {
        throwTypeError(lexicalGlobalObject, scope, "Unsupported encoding? This shouldn't happen"_s);
        return {};
    }
    }
}

JSC::EncodedJSValue jsBufferToString(JSC::JSGlobalObject* lexicalGlobalObject, ThrowScope& scope, JSC::JSArrayBufferView* castedThis, size_t offset, size_t length, WebCore::BufferEncodingType encoding)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);

    auto byteLength = castedThis->byteLength();

    if (!byteLength) [[unlikely]] {
        RELEASE_AND_RETURN(scope, JSValue::encode(jsEmptyString(vm)));
    }

    // Callers snapshot byteLength before coercing their arguments, and the user JS
    // those coercions can run may shrink a resizable buffer underneath us, so
    // `offset` and `length` are clamped here rather than asserted.
    if (offset >= byteLength) {
        offset = byteLength;
    }

    if (length > byteLength) {
        length = byteLength;
    }

    if (offset + length > byteLength) {
        length = byteLength - offset;
    }

    auto bytes = castedThis->span().subspan(offset, length);
    if (castedThis->isShared() && encoding == BufferEncodingType::utf8) [[unlikely]] {
        auto copy = Bun::copySharedBytes(lexicalGlobalObject, scope, bytes);
        RETURN_IF_EXCEPTION(scope, {});
        return jsBufferToStringFromBytes(lexicalGlobalObject, scope, copy.span(), encoding);
    }
    return jsBufferToStringFromBytes(lexicalGlobalObject, scope, bytes, encoding);
}

// Mirrors v8::Value::IntegerValue(): NaN becomes 0 and anything outside the
// int64 range saturates instead of wrapping to the cvttsd2si sentinel.
static ALWAYS_INLINE int64_t toIntegerValue(double number)
{
    if (std::isnan(number)) return 0;
    if (number >= static_cast<double>(std::numeric_limits<int64_t>::max())) return std::numeric_limits<int64_t>::max();
    if (number <= static_cast<double>(std::numeric_limits<int64_t>::min())) return std::numeric_limits<int64_t>::min();
    return truncateDoubleToInt64(number);
}

// https://github.com/nodejs/node/blob/v26.3.0/src/node_internals.h#L208-L233
// `out` keeps its incoming value when `value` is undefined: that is the default.
bool inline parseArrayIndex(JSC::ThrowScope& scope, JSC::JSGlobalObject* globalObject, JSC::JSValue value, size_t& out)
{
    if (value.isUndefined()) {
        return true;
    }

    double number = value.toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, false);

    int64_t index = toIntegerValue(number);
    if (index < 0) {
        throwNodeRangeError(globalObject, scope, "Index out of range"_s);
        return false;
    }

    out = static_cast<size_t>(index);
    return true;
}

static ALWAYS_INLINE size_t adjustSliceOffsetInt32(int32_t offset, size_t length)
{
    if (offset < 0) {
        int64_t adjusted = static_cast<int64_t>(offset) + static_cast<int64_t>(length);
        return adjusted > 0 ? static_cast<size_t>(adjusted) : 0;
    }
    return static_cast<size_t>(offset) < length ? static_cast<size_t>(offset) : length;
}

static ALWAYS_INLINE size_t adjustSliceOffsetDouble(double offset, size_t length)
{
    if (std::isnan(offset)) {
        return 0;
    }
    offset = std::trunc(offset);
    if (offset == 0) {
        return 0;
    } else if (offset < 0) {
        double adjusted = offset + static_cast<double>(length);
        return adjusted > 0 ? static_cast<size_t>(adjusted) : 0;
    } else {
        return offset < static_cast<double>(length) ? static_cast<size_t>(offset) : length;
    }
}

// A `Buffer` over `length` bytes of the ArrayBuffer of `view`, from `byteOffset` in that ArrayBuffer.
static ALWAYS_INLINE JSC::EncodedJSValue createBufferOverView(JSC::JSGlobalObject* lexicalGlobalObject, JSC::JSArrayBufferView* view, size_t byteOffset, size_t length)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    if (view->isDetached()) [[unlikely]] {
        throwVMTypeError(lexicalGlobalObject, throwScope, "Buffer is detached"_s);
        return {};
    }

    RefPtr<ArrayBuffer> buffer = view->possiblySharedBuffer();
    if (!buffer) {
        throwOutOfMemoryError(globalObject, throwScope);
        return {};
    }

    auto* subclassStructure = view->isResizableOrGrowableShared()
        ? globalObject->JSResizableOrGrowableSharedBufferSubclassStructure()
        : globalObject->JSBufferSubclassStructure();
    auto* uint8Array = createFixedLengthView(lexicalGlobalObject, subclassStructure, WTF::move(buffer), byteOffset, length);
    RETURN_IF_EXCEPTION(throwScope, {});
    if (!uint8Array) [[unlikely]] {
        throwOutOfMemoryError(globalObject, throwScope);
        return {};
    }

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(uint8Array));
}

// A Buffer of `bytes` in the memory of `spare`, all of which is the caller's to overwrite. Undefined if they do not fit.
extern "C" JSC::EncodedJSValue JSBuffer__refill(JSC::JSGlobalObject* lexicalGlobalObject, JSC::EncodedJSValue spare, const uint8_t* bytes, size_t length)
{
    auto* view = dynamicDowncast<JSC::JSUint8Array>(JSC::JSValue::decode(spare));
    RefPtr<ArrayBuffer> memory = view && !view->isDetached() ? view->possiblySharedBuffer() : nullptr;
    if (!memory || memory->byteLength() < length)
        return JSC::JSValue::encode(JSC::jsUndefined());
    memcpy(memory->data(), bytes, length);
    return createBufferOverView(lexicalGlobalObject, view, 0, length);
}

// What `readFile` answers for its `buffer` option: `Buffer.from(view.buffer, view.byteOffset, view.byteLength).subarray(0, length)`.
extern "C" JSC::EncodedJSValue JSBuffer__fromViewPrefix(JSC::JSGlobalObject* lexicalGlobalObject, JSC::EncodedJSValue encodedView, size_t length)
{
    auto* view = uncheckedDowncast<JSC::JSArrayBufferView>(JSC::JSValue::decode(encodedView));
    return createBufferOverView(lexicalGlobalObject, view, view->byteOffset(), length);
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_sliceBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    size_t byteLength = castedThis->byteLength();
    size_t byteOffset = castedThis->byteOffset();

    size_t startOffset = 0;
    size_t endOffset = byteLength;

    unsigned argCount = callFrame->argumentCount();

    if (argCount > 0) {
        JSValue startArg = callFrame->uncheckedArgument(0);
        if (startArg.isInt32()) {
            startOffset = adjustSliceOffsetInt32(startArg.asInt32(), byteLength);
        } else if (!startArg.isUndefined()) {
            double startD = startArg.toNumber(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(throwScope, {});
            startOffset = adjustSliceOffsetDouble(startD, byteLength);
        }
    }

    if (argCount > 1) {
        JSValue endArg = callFrame->uncheckedArgument(1);
        if (endArg.isInt32()) {
            endOffset = adjustSliceOffsetInt32(endArg.asInt32(), byteLength);
        } else if (!endArg.isUndefined()) {
            double endD = endArg.toNumber(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(throwScope, {});
            endOffset = adjustSliceOffsetDouble(endD, byteLength);
        }
    }

    size_t newLength = endOffset > startOffset ? endOffset - startOffset : 0;

    RELEASE_AND_RETURN(throwScope, createBufferOverView(lexicalGlobalObject, castedThis, byteOffset + startOffset, newLength));
}

// https://github.com/nodejs/node/blob/v22.9.0/lib/buffer.js#L834
// using byteLength and byte offsets here is intentional
static JSC::EncodedJSValue jsBufferPrototypeFunction_toStringBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    size_t start = 0;
    size_t end = castedThis->byteLength();
    size_t byteLength = end;
    WebCore::BufferEncodingType encoding = WebCore::BufferEncodingType::utf8;

    if (end == 0)
        return JSC::JSValue::encode(JSC::jsEmptyString(vm));

    size_t argsCount = callFrame->argumentCount();

    JSC::JSValue arg1 = callFrame->argument(0);
    JSC::JSValue arg2 = callFrame->argument(1);
    JSC::JSValue arg3 = callFrame->argument(2);

    if (argsCount == 0)
        return jsBufferToString(lexicalGlobalObject, scope, castedThis, start, end, encoding);

    if (!arg1.isUndefined()) {
        encoding = parseEncoding(scope, lexicalGlobalObject, arg1, false);
        RETURN_IF_EXCEPTION(scope, {});
    }

    auto fstart = arg2.toNumber(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!(fstart >= 0)) {
        start = 0;
    } else if (fstart > byteLength) {
        return JSC::JSValue::encode(JSC::jsEmptyString(vm));
    } else {
        start = static_cast<size_t>(fstart);
    }

    if (!arg3.isUndefined()) {
        auto lend = arg3.toLength(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (lend < byteLength) end = lend;
    }

    if (end <= start)
        return JSC::JSValue::encode(JSC::jsEmptyString(vm));

    auto offset = start;
    auto length = end > start ? end - start : 0;
    return jsBufferToString(lexicalGlobalObject, scope, castedThis, offset, length, encoding);
}

// https://github.com/nodejs/node/blob/v26.3.0/src/node_buffer.cc#L544
// These are node's raw bindings, not the `toString()` wrapper: an empty range
// short-circuits before the range check, so `buf.hexSlice(pastEnd)` is "".
template<BufferEncodingType encoding>
static JSC::EncodedJSValue jsBufferPrototypeFunction_SliceWithEncoding(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());
    const JSValue startValue = callFrame->argument(0);
    const JSValue endValue = callFrame->argument(1);

    if (!castedThis) [[unlikely]] {
        throwTypeError(lexicalGlobalObject, scope, "Expected ArrayBufferView"_s);
        return {};
    }

    const size_t length = castedThis->byteLength();
    if (length == 0) [[unlikely]] {
        return JSC::JSValue::encode(JSC::jsEmptyString(vm));
    }

    size_t start = 0;
    size_t end = length;

    if (!parseArrayIndex(scope, lexicalGlobalObject, startValue, start)) [[unlikely]] {
        return {};
    }

    if (!parseArrayIndex(scope, lexicalGlobalObject, endValue, end)) [[unlikely]] {
        return {};
    }

    if (start >= end) {
        return JSC::JSValue::encode(JSC::jsEmptyString(vm));
    }

    if (end > length) {
        throwNodeRangeError(lexicalGlobalObject, scope, "Index out of range"_s);
        return {};
    }

    return jsBufferToString(lexicalGlobalObject, scope, castedThis, start, end - start, encoding);
}

// Node's native writers reject a non-string value and never coerce it (THROW_AND_RETURN_IF_NOT_STRING, src/node_errors.h).
static JSString* stringArgumentOrThrow(JSC::ThrowScope& scope, JSC::JSGlobalObject* globalObject, JSValue value)
{
    if (value.isString()) [[likely]]
        return asString(value);
    Bun::throwError(globalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, "argument must be a string"_s);
    return nullptr;
}

// https://github.com/nodejs/node/blob/v26.3.0/lib/internal/buffer.js#L962-L990
// Only utf8Write/latin1Write/asciiWrite go through this strict JS wrapper in node;
// the other encodings use jsBufferPrototypeFunction_StringWriteWithEncoding below.
template<BufferEncodingType encoding>
static JSC::EncodedJSValue jsBufferPrototypeFunction_writeEncodingBody(JSC::VM& vm, JSC::JSGlobalObject* lexicalGlobalObject, JSArrayBufferView* castedThis, JSValue stringValue, JSValue offsetValue, JSValue lengthValue)
{
    auto scope = DECLARE_THROW_SCOPE(vm);

    double offset;
    double length = 0;
    bool lengthWasUndefined = lengthValue.isUndefined();

    // Convert offset and length to numbers BEFORE caching byteLength,
    // as toNumber can call arbitrary JS (via Symbol.toPrimitive) which
    // could detach the buffer or cause GC.
    if (offsetValue.isUndefined()) {
        offset = 0;
    } else if (offsetValue.isNumber()) {
        offset = offsetValue.asNumber();
    } else {
        offset = offsetValue.toNumber(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }
    if (!lengthWasUndefined) {
        if (lengthValue.isNumber()) {
            length = lengthValue.asNumber();
        } else {
            length = lengthValue.toNumber(lexicalGlobalObject);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    // Now safe to cache byteLength after all JS calls. A detached view reports 0, so it
    // goes through the same bounds checks as an empty buffer and writes nothing, as in node.
    size_t byteLength = castedThis->byteLength();

    // Node.js JS wrapper checks: if (offset < 0 || offset > this.byteLength)
    // When offset is NaN, both comparisons return false, so no error is thrown.
    // We need to match this behavior exactly.
    bool offsetWasNaN = std::isnan(offset);
    if (!offsetWasNaN && (offset < 0 || offset > byteLength)) {
        return Bun::ERR::BUFFER_OUT_OF_BOUNDS(scope, lexicalGlobalObject, "offset");
    }
    // Convert NaN offset to 0 for actual use (matching V8's IntegerValue behavior)
    size_t safeOffset = offsetWasNaN ? 0 : static_cast<size_t>(offset);

    // Calculate max_length
    size_t maxLength;
    if (lengthWasUndefined) {
        // The wrapper's default is `length = buf.byteLength - offset`, which is NaN
        // when offset is NaN; the native call then truncates that NaN to 0.
        maxLength = offsetWasNaN ? 0 : byteLength - safeOffset;
    } else {
        // Node.js JS wrapper checks: if (length < 0 || length > this.byteLength - offset)
        // When offset is NaN, (byteLength - offset) is NaN, so (length > NaN) is false.
        // This means the check passes even for large lengths when offset is NaN.
        if (!offsetWasNaN && (length < 0 || length > byteLength - offset)) {
            return Bun::ERR::BUFFER_OUT_OF_BOUNDS(scope, lexicalGlobalObject, "length");
        }
        // Convert NaN length to 0, negative to 0 (for NaN offset case)
        int64_t intLength = (std::isnan(length) || length < 0) ? 0 : truncateDoubleToInt64(length);
        // Clamp to available buffer space
        maxLength = std::min(byteLength - safeOffset, static_cast<size_t>(intLength));
    }

    // Node's JS wrapper checks the bounds first, so a bounds error wins over a non-string value.
    JSString* str = stringArgumentOrThrow(scope, lexicalGlobalObject, stringValue);
    RETURN_IF_EXCEPTION(scope, {});

    RELEASE_AND_RETURN(scope, writeToBuffer(lexicalGlobalObject, castedThis, str, safeOffset, maxLength, encoding));
}

template<BufferEncodingType encoding>
static JSC::EncodedJSValue jsBufferPrototypeFunctionWriteWithEncoding(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());

    JSValue stringValue = callFrame->argument(0);
    JSValue offsetValue = callFrame->argument(1);
    JSValue lengthValue = callFrame->argument(2);

    if (!castedThis) [[unlikely]] {
        throwTypeError(lexicalGlobalObject, scope, "Expected ArrayBufferView"_s);
        return {};
    }

    RELEASE_AND_RETURN(scope, jsBufferPrototypeFunction_writeEncodingBody<encoding>(vm, lexicalGlobalObject, castedThis, stringValue, offsetValue, lengthValue));
}

// https://github.com/nodejs/node/blob/v26.3.0/src/node_buffer.cc#L711-L741
// base64/base64url/hex/ucs2 are still node's raw binding: an out-of-range `length`
// clamps to the space left instead of throwing, and a negative offset or length
// is ERR_OUT_OF_RANGE rather than ERR_BUFFER_OUT_OF_BOUNDS.
template<BufferEncodingType encoding>
static JSC::EncodedJSValue jsBufferPrototypeFunction_StringWriteWithEncoding(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());
    if (!castedThis) [[unlikely]] {
        throwTypeError(lexicalGlobalObject, scope, "Expected ArrayBufferView"_s);
        return {};
    }

    const JSValue strValue = callFrame->argument(0);
    const JSValue offsetValue = callFrame->argument(1);
    const JSValue lengthValue = callFrame->argument(2);

    // The binding rejects the value before it reads offset or length.
    JSString* text = stringArgumentOrThrow(scope, lexicalGlobalObject, strValue);
    RETURN_IF_EXCEPTION(scope, {});

    size_t offset = 0;
    if (!parseArrayIndex(scope, lexicalGlobalObject, offsetValue, offset)) [[unlikely]] {
        return {};
    }

    // toNumber only runs user-overridable code for an object argument, and
    // that code can detach or resize the view, so re-validate only when it could have run.
    if (offsetValue.isObject() && castedThis->isDetached()) [[unlikely]] {
        throwTypeError(lexicalGlobalObject, scope, "ArrayBufferView is detached"_s);
        return {};
    }
    size_t byteLength = castedThis->byteLength();

    if (offset > byteLength) {
        return Bun::ERR::BUFFER_OUT_OF_BOUNDS(scope, lexicalGlobalObject, "offset"_s);
    }

    size_t maxLength = byteLength - offset;
    if (!parseArrayIndex(scope, lexicalGlobalObject, lengthValue, maxLength)) [[unlikely]] {
        return {};
    }

    // A length argument that is an object may have detached or resized the view too.
    if (lengthValue.isObject()) {
        if (castedThis->isDetached()) [[unlikely]] {
            throwTypeError(lexicalGlobalObject, scope, "ArrayBufferView is detached"_s);
            return {};
        }
        byteLength = castedThis->byteLength();
    }

    maxLength = std::min(offset < byteLength ? byteLength - offset : 0, maxLength);
    if (maxLength == 0) {
        return JSC::JSValue::encode(JSC::jsNumber(0));
    }

    RELEASE_AND_RETURN(scope, writeToBuffer(lexicalGlobalObject, castedThis, text, offset, maxLength, encoding));
}

static JSC::EncodedJSValue jsBufferPrototypeFunction_writeBody(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, typename IDLOperation<JSArrayBufferView>::ClassParameter castedThis)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto stringValue = callFrame->argument(0);
    auto offsetValue = callFrame->argument(1);
    auto lengthValue = callFrame->argument(2);
    auto encodingValue = callFrame->argument(3);

    size_t offset;
    size_t length;

    if (offsetValue.isUndefined()) {
        Bun::V::validateString(scope, lexicalGlobalObject, stringValue, "string"_s);
        RETURN_IF_EXCEPTION(scope, {});
        auto* str = stringValue.toString(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        offset = 0;
        length = castedThis->byteLength();
        RELEASE_AND_RETURN(scope, writeToBuffer(lexicalGlobalObject, castedThis, str, offset, length, WebCore::BufferEncodingType::utf8));
    }
    if (lengthValue.isUndefined() && offsetValue.isString()) {
        encodingValue = offsetValue;

        auto* str = stringValue.toString(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
        auto encoding = parseEncoding(scope, lexicalGlobalObject, encodingValue, false);
        RETURN_IF_EXCEPTION(scope, {});
        if (castedThis->isDetached()) [[unlikely]] {
            throwTypeError(lexicalGlobalObject, scope, "ArrayBufferView is detached"_s);
            return {};
        }
        offset = 0;
        length = castedThis->byteLength();
        RELEASE_AND_RETURN(scope, writeToBuffer(lexicalGlobalObject, castedThis, str, offset, length, encoding));
    } else {
        length = castedThis->byteLength();
        offset = validateOffset(scope, lexicalGlobalObject, offsetValue, "offset"_s, 0, length);
        RETURN_IF_EXCEPTION(scope, {});
        size_t remaining = castedThis->byteLength() - offset;

        if (lengthValue.isUndefined()) {
            length = remaining;
        } else if (lengthValue.isString()) {
            encodingValue = lengthValue;
            length = remaining;
        } else {
            length = validateOffset(scope, lexicalGlobalObject, lengthValue, "length"_s, 0, length);
            RETURN_IF_EXCEPTION(scope, {});
            if (length > remaining) {
                length = remaining;
            }
        }
    }

    Bun::V::validateString(scope, lexicalGlobalObject, stringValue, "string"_s);
    RETURN_IF_EXCEPTION(scope, {});
    auto* str = stringValue.toString(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (!encodingValue.toBoolean(lexicalGlobalObject)) {
        RELEASE_AND_RETURN(scope, writeToBuffer(lexicalGlobalObject, castedThis, str, offset, length, WebCore::BufferEncodingType::utf8));
    }

    auto encoding = parseEncoding(scope, lexicalGlobalObject, encodingValue, false);
    RETURN_IF_EXCEPTION(scope, {});

    if (castedThis->isDetached()) [[unlikely]] {
        throwTypeError(lexicalGlobalObject, scope, "ArrayBufferView is detached"_s);
        return {};
    }
    size_t currentByteLength = castedThis->byteLength();
    if (offset >= currentByteLength)
        RELEASE_AND_RETURN(scope, JSValue::encode(jsNumber(0)));
    size_t currentRemaining = currentByteLength - offset;
    if (length > currentRemaining) length = currentRemaining;

    RELEASE_AND_RETURN(scope, writeToBuffer(lexicalGlobalObject, castedThis, str, offset, length, encoding));
}

static void unmapBufferBytes(void* mapping, void* lengthAsContext)
{
#if !OS(WINDOWS)
    munmap(mapping, reinterpret_cast<size_t>(lengthAsContext));
#else
    UNUSED_PARAM(lengthAsContext);
    UnmapViewOfFile(mapping);
#endif
}

extern "C" JSC::EncodedJSValue JSBuffer__fromMmap(Zig::GlobalObject* globalObject, void* ptr, size_t length)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    void* lengthAsContext = reinterpret_cast<void*>(length);
    if (Bun::rejectBytesNoCopyAboveArrayBufferLimit(globalObject, scope, ptr, length, unmapBufferBytes, lengthAsContext)) [[unlikely]]
        return {};

    auto* structure = globalObject->JSBufferSubclassStructure();

    auto buffer = ArrayBuffer::createFromBytes({ static_cast<const uint8_t*>(ptr), length }, createSharedTask<void(void*)>([lengthAsContext](void* p) {
        unmapBufferBytes(p, lengthAsContext);
    }));

    auto* view = JSC::JSUint8Array::create(globalObject, structure, WTF::move(buffer), 0, length);
    RETURN_IF_EXCEPTION(scope, {});

    if (!view) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    return JSC::JSValue::encode(view);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_alloc, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_allocBody(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_allocUnsafe, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_allocUnsafeBody(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_allocUnsafeSlow, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_allocUnsafeSlowBody(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_byteLength, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_byteLengthBody(lexicalGlobalObject, callFrame);
}

JSC::Structure* JSBufferConstructor::createStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    JSValue prototype = globalObject->m_typedArrayUint8.constructorInitializedOnMainThread(globalObject);
    return Bun::createClassStructure(vm, globalObject, prototype, JSC::TypeInfo(prototype.asCell()->type(), StructureFlags), info());
}

JSBufferConstructor* JSBufferConstructor::create(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::Structure* structure, JSC::JSObject* prototype)
{
    JSBufferConstructor* constructor = new (NotNull, JSC::allocateCell<JSBufferConstructor>(vm)) JSBufferConstructor(vm, structure);
    constructor->finishCreation(vm, globalObject, prototype);
    return constructor;
}

JSBufferConstructor::JSBufferConstructor(JSC::VM& vm, JSC::Structure* structure)
    : Base(vm, structure, callJSBuffer, constructJSBuffer)
{
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_isEncoding, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_isEncodingBody(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_compare, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_compareBody(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_concat, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_concatBody(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferConstructorFunction_copyBytesFrom, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferConstructorFunction_copyBytesFromBody(lexicalGlobalObject, callFrame);
}

static size_t validateOffsetBigInt64(JSC::JSGlobalObject* lexicalGlobalObject, JSC::ThrowScope& scope, JSC::JSValue offsetVal, size_t byteLength, bool viewHasLength = true)
{
    // Node's checkBounds/boundsError validates the offset's type and
    // integer-ness before reporting a too-short buffer, and reports a
    // too-short buffer (its `length < 0` test) before the offset's range.
    double offsetD = 0;
    if (!offsetVal.isUndefined()) {
        if (offsetVal.isInt32()) {
            offsetD = offsetVal.asInt32();
        } else if (!offsetVal.isNumber()) [[unlikely]] {
            Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "offset"_s, "number"_s, offsetVal);
            return 0;
        } else {
            offsetD = offsetVal.asNumber();
            // Node tests `Math.floor(value) !== value`: true for NaN and
            // fractions, false for +-Infinity (which get a later error).
            if (std::floor(offsetD) != offsetD) [[unlikely]] {
                Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "offset"_s, "an integer"_s, offsetVal);
                return 0;
            }
        }
    }

    if (!viewHasLength) [[unlikely]] {
        // A DataView receiver has no `length`, so boundsError() compares against NaN.
        Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "offset"_s, ">= 0 and <= NaN"_s, jsNumber(offsetD));
        return 0;
    }

    if (byteLength < 8) [[unlikely]] {
        auto* error = Bun::createError(lexicalGlobalObject, Bun::ErrorCode::ERR_BUFFER_OUT_OF_BOUNDS, "Attempt to access memory outside buffer bounds"_s);
        scope.throwException(lexicalGlobalObject, error);
        return 0;
    }

    size_t maxOffset = byteLength - 8;
    // Range-check the double before truncating so +-Infinity never reaches
    // truncateDoubleToUint64.
    if (offsetD < 0 || offsetD > static_cast<double>(maxOffset)) [[unlikely]] {
        Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "offset"_s, 0, maxOffset, offsetVal);
        return 0;
    }

    return truncateDoubleToUint64(offsetD);
}

JSC_ANNOTATE_HOST_FUNCTION(JSBufferConstructorConstruct, JSBufferConstructor::construct);

class JSBuffer : public JSC::JSNonFinalObject {

    DECLARE_INFO;

    static constexpr JSC::JSTypeRange typeRange = { Uint8ArrayType, Uint8ArrayType };
};

const ClassInfo JSBuffer::s_info = {
    "Buffer"_s,
    &JSC::JSUint8Array::s_info,
    nullptr,
    nullptr,
    CREATE_METHOD_TABLE(JSBuffer)
};

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_compare, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_compareBody>(*lexicalGlobalObject, *callFrame, "compare");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_copy, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    // Node's copyImpl() validates `source` (the receiver) with
    // ERR_INVALID_ARG_TYPE('source', ['Buffer', 'Uint8Array'], source) rather
    // than a generic this-type error.
    auto thisValue = callFrame->thisValue().toThis(lexicalGlobalObject, JSC::ECMAMode::strict());
    auto* thisObject = dynamicDowncast<JSC::JSUint8Array>(thisValue);
    if (!thisObject) [[unlikely]]
        return Bun::ERR::INVALID_ARG_INSTANCE(throwScope, lexicalGlobalObject, "source"_s, "Buffer or Uint8Array"_s, thisValue);

    RELEASE_AND_RETURN(throwScope, jsBufferPrototypeFunction_copyBody(lexicalGlobalObject, callFrame, thisObject));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_equals, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_equalsBody>(*lexicalGlobalObject, *callFrame, "equals");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_fill, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_fillBody>(*lexicalGlobalObject, *callFrame, "fill");
}

static JSC::EncodedJSValue throwInvalidSearchReceiver(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame, ASCIILiteral name)
{
    auto scope = DECLARE_THROW_SCOPE(lexicalGlobalObject->vm());
    // Under `new`, the slot of the receiver holds new.target.
    if (callFrame->thisValue() == callFrame->jsCallee())
        return Bun::throwError(lexicalGlobalObject, scope, Bun::ErrorCode::ERR_INVALID_ARG_TYPE, makeString("The \"buffer\" argument must be an instance of Buffer, TypedArray, or DataView. Received an instance of "_s, name));
    return Bun::ERR::INVALID_ARG_INSTANCE(scope, lexicalGlobalObject, "buffer"_s, "Buffer, TypedArray, or DataView"_s, callFrame->thisValue().toThis(lexicalGlobalObject, ECMAMode::strict()));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_includes, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    if (!callFrame->thisValue().inherits<JSUint8Array>()) [[unlikely]]
        return throwInvalidSearchReceiver(lexicalGlobalObject, callFrame, "includes"_s);
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_includesBody>(*lexicalGlobalObject, *callFrame, "includes");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_indexOf, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    if (!callFrame->thisValue().inherits<JSUint8Array>()) [[unlikely]]
        return throwInvalidSearchReceiver(lexicalGlobalObject, callFrame, "indexOf"_s);
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_indexOfBody>(*lexicalGlobalObject, *callFrame, "indexOf");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_inspect, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_inspectBody>(*lexicalGlobalObject, *callFrame, "inspect");
}

bool isInspectFunctionOfBuffer(JSValue value)
{
    auto* function = dynamicDowncast<JSFunction>(value);
    return function && function->isHostFunction() && function->nativeFunction() == JSC::toTagged(jsBufferPrototypeFunction_inspect);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_lastIndexOf, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    if (!callFrame->thisValue().inherits<JSUint8Array>()) [[unlikely]]
        return throwInvalidSearchReceiver(lexicalGlobalObject, callFrame, "lastIndexOf"_s);
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_lastIndexOfBody>(*lexicalGlobalObject, *callFrame, "lastIndexOf");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_swap16, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_swap16Body>(*lexicalGlobalObject, *callFrame, "swap16");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_swap32, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_swap32Body>(*lexicalGlobalObject, *callFrame, "swap32");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_swap64, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_swap64Body>(*lexicalGlobalObject, *callFrame, "swap64");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_subarray, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_sliceBody>(*lexicalGlobalObject, *callFrame, "subarray");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_slice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    // In Node.js it is `this.subarray(start, end)`.
    if (auto* view = dynamicDowncast<JSUint8Array>(callFrame->thisValue()); view && view->getPrototypeDirect() == lexicalGlobalObject->typedArrayPrototype(TypeUint8)) [[unlikely]] {
        auto& vm = JSC::getVM(lexicalGlobalObject);
        auto scope = DECLARE_THROW_SCOPE(vm);
        JSValue subarray = view->get(lexicalGlobalObject, JSC::Identifiers::subarrayAtom());
        RETURN_IF_EXCEPTION(scope, {});
        JSValue result = JSC::call(lexicalGlobalObject, subarray, view, ArgList(callFrame), "this.subarray is not a function"_s);
        RETURN_IF_EXCEPTION(scope, {});
        // What the table of built-ins promises compiled code.
        if (vm.hasCompiledCode() && !result.inherits<JSUint8Array>()) [[unlikely]]
            return throwVMTypeError(lexicalGlobalObject, scope, "this.subarray() did not return a Uint8Array"_s);
        return JSValue::encode(result);
    }
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_sliceBody>(*lexicalGlobalObject, *callFrame, "slice");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_toString, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_toStringBody>(*lexicalGlobalObject, *callFrame, "toString");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_write, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return IDLOperation<JSArrayBufferView>::call<jsBufferPrototypeFunction_writeBody>(*lexicalGlobalObject, *callFrame, "write");
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_utf16leWrite, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_StringWriteWithEncoding<WebCore::BufferEncodingType::utf16le>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_utf8Write, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunctionWriteWithEncoding<WebCore::BufferEncodingType::utf8>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_latin1Write, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunctionWriteWithEncoding<WebCore::BufferEncodingType::latin1>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_asciiWrite, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunctionWriteWithEncoding<WebCore::BufferEncodingType::ascii>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_base64Write, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_StringWriteWithEncoding<WebCore::BufferEncodingType::base64>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_base64urlWrite, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_StringWriteWithEncoding<WebCore::BufferEncodingType::base64url>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_hexWrite, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_StringWriteWithEncoding<WebCore::BufferEncodingType::hex>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_utf8Slice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_SliceWithEncoding<WebCore::BufferEncodingType::utf8>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_utf16leSlice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_SliceWithEncoding<WebCore::BufferEncodingType::utf16le>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_latin1Slice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_SliceWithEncoding<WebCore::BufferEncodingType::latin1>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_asciiSlice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_SliceWithEncoding<WebCore::BufferEncodingType::ascii>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_base64Slice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_SliceWithEncoding<WebCore::BufferEncodingType::base64>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_base64urlSlice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_SliceWithEncoding<WebCore::BufferEncodingType::base64url>(lexicalGlobalObject, callFrame);
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_hexSlice, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    return jsBufferPrototypeFunction_SliceWithEncoding<WebCore::BufferEncodingType::hex>(lexicalGlobalObject, callFrame);
}

// Fixed-width read* / write* (readInt8 ... writeDoubleBE, plus the BigInt64 reads). JSC JITs call
// sites of these (BufferAccessorIntrinsic) and OSR-exits back here for anything it doesn't speculate,
// so these functions own the error behavior: they follow lib/internal/buffer.js exactly.
namespace {

// Any ArrayBufferView receiver is accepted (bounded by its element count, like `this.length`); anything else is
// ERR_INVALID_ARG_TYPE("buf").
static JSC::JSArrayBufferView* bufferAccessReceiver(JSC::JSGlobalObject* lexicalGlobalObject, JSC::ThrowScope& scope, JSC::JSValue thisValue)
{
    auto* view = dynamicDowncast<JSC::JSArrayBufferView>(thisValue);
    if (!view) [[unlikely]] {
        // In a bare call `this` is the caller's scope object. toThis() converts it to undefined, which is what a strict JS callee sees.
        Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "buf"_s, "Buffer"_s, thisValue.toThis(lexicalGlobalObject, JSC::ECMAMode::strict()));
        return nullptr;
    }
    return view;
}

// validateNumber(offset, 'offset')
static bool bufferAccessCheckOffsetType(JSC::JSGlobalObject* lexicalGlobalObject, JSC::ThrowScope& scope, JSC::JSValue offsetValue)
{
    if (!offsetValue.isNumber()) [[unlikely]] {
        Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "offset"_s, "number"_s, offsetValue);
        return false;
    }
    return true;
}

// boundsError(offset, byteLength - byteSize): the same ERR_OUT_OF_RANGE / ERR_BUFFER_OUT_OF_BOUNDS as
// lib/internal/buffer.js. Returns the offset when it is in range after all (an integral double).
static std::optional<size_t> bufferAccessCheckOffsetBounds(JSC::JSGlobalObject* lexicalGlobalObject, JSC::ThrowScope& scope, JSC::JSValue offsetValue, size_t viewLength, size_t byteSize, bool viewHasLength = true)
{
    double offset = offsetValue.asNumber();
    // Math.floor(value) !== value: NaN and fractions are "an integer"; +-Infinity get the range error.
    if (std::floor(offset) != offset) [[unlikely]] {
        Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "offset"_s, "an integer"_s, offsetValue);
        return std::nullopt;
    }
    if (!viewHasLength) [[unlikely]] {
        // A DataView receiver has no `length`, so boundsError() compares against NaN.
        Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "offset"_s, ">= 0 and <= NaN"_s, offsetValue);
        return std::nullopt;
    }
    if (viewLength < byteSize) [[unlikely]] {
        Bun::ERR::BUFFER_OUT_OF_BOUNDS(scope, lexicalGlobalObject, ""_s);
        return std::nullopt;
    }
    size_t maxOffset = viewLength - byteSize;
    if (!(offset >= 0 && offset <= static_cast<double>(maxOffset))) [[unlikely]] {
        Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "offset"_s, makeString(">= 0 and <= "_s, maxOffset), offsetValue);
        return std::nullopt;
    }
    return static_cast<size_t>(offset);
}

// The unsigned integer type a scalar's bytes are moved in.
template<typename T> struct BufferAccessStorage {
    using Type = std::make_unsigned_t<T>;
};
template<> struct BufferAccessStorage<float> {
    using Type = uint32_t;
};
template<> struct BufferAccessStorage<double> {
    using Type = uint64_t;
};

// Reads / stores in the accessor's byte order, on an unaligned pointer.
static_assert(std::endian::native == std::endian::little);
template<typename Storage, bool isLittleEndian>
static ALWAYS_INLINE Storage bufferAccessLoad(const uint8_t* address)
{
    Storage value = WTF::unalignedLoad<Storage>(address);
    if constexpr (!isLittleEndian && sizeof(Storage) > 1)
        value = WTF::flipBytes(value);
    return value;
}

template<typename Storage, bool isLittleEndian>
static ALWAYS_INLINE void bufferAccessStore(uint8_t* address, Storage value)
{
    if constexpr (!isLittleEndian && sizeof(Storage) > 1)
        value = WTF::flipBytes(value);
    WTF::unalignedStore<Storage>(address, value);
}

// read*(offset = 0). `T` is the scalar type (int8_t ... double, int64_t / uint64_t for the BigInt reads).
template<typename T, bool isLittleEndian>
static JSC::EncodedJSValue bufferRead(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    using Storage = typename BufferAccessStorage<T>::Type;
    constexpr size_t byteSize = sizeof(T);
    JSValue thisValue = callFrame->thisValue();
    JSValue offsetValue = callFrame->argument(0);

    auto* view = dynamicDowncast<JSC::JSArrayBufferView>(thisValue);
    size_t offset;
    // The fast path: an int32 (or missing) offset inside a real ArrayBufferView -- what the JIT'd form assumes.
    if (view && view->type() != JSC::DataViewType && (offsetValue.isInt32() || offsetValue.isUndefined())) [[likely]] {
        int32_t offset32 = offsetValue.isInt32() ? offsetValue.asInt32() : 0;
        size_t viewLength = view->length();
        if (offset32 >= 0 && static_cast<size_t>(offset32) + byteSize <= viewLength) [[likely]] {
            offset = offset32;
            goto fastPath;
        }
    }

    {
        // The slow path: same errors, in the same order, as the JS implementation.
        if (offsetValue.isUndefined())
            offsetValue = jsNumber(0);
        if (!bufferAccessCheckOffsetType(lexicalGlobalObject, scope, offsetValue))
            return {};
        if (!view) [[unlikely]] {
            bufferAccessReceiver(lexicalGlobalObject, scope, thisValue);
            return {};
        }
        auto checkedOffset = bufferAccessCheckOffsetBounds(lexicalGlobalObject, scope, offsetValue, view->length(), byteSize, view->type() != JSC::DataViewType);
        if (!checkedOffset)
            return {};
        offset = *checkedOffset;
    }

fastPath:
    const uint8_t* address = static_cast<const uint8_t*>(view->vector()) + offset;
    Storage raw = bufferAccessLoad<Storage, isLittleEndian>(address);
    if constexpr (std::is_floating_point_v<T>) {
        // The bytes may be any NaN; a boxed JS double must be the purified one (DataView does the same).
        return JSValue::encode(jsNumber(JSC::purifyNaN(static_cast<double>(std::bit_cast<T>(raw)))));
    } else if constexpr (byteSize == 8) {
        // readBigInt64* / readBigUInt64*
        RELEASE_AND_RETURN(scope, JSValue::encode(JSBigInt::createFrom(lexicalGlobalObject, std::bit_cast<T>(raw))));
    } else
        return JSValue::encode(jsNumber(std::bit_cast<T>(raw)));
}

// write*(value, offset = 0). Ints: `value = +value` then checkInt() / writeU_Int8() (which range-check the
// number and throw ERR_OUT_OF_RANGE("value")); the stored bytes are the number truncated the way a
// DataView / typed array store truncates (ToInt32). Floats: checkBounds() only.
template<typename T, bool isLittleEndian>
static JSC::EncodedJSValue bufferWrite(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    using Storage = typename BufferAccessStorage<T>::Type;
    constexpr size_t byteSize = sizeof(T);
    constexpr bool isFloat = std::is_floating_point_v<T>;
    JSValue thisValue = callFrame->thisValue();
    JSValue valueValue = callFrame->argument(0);
    JSValue offsetValue = callFrame->argument(1);

    auto* view = dynamicDowncast<JSC::JSArrayBufferView>(thisValue);

    // `value = +value` comes first (it can run user code and throw), before any offset validation.
    double number;
    if (valueValue.isNumber()) [[likely]]
        number = valueValue.asNumber();
    else {
        number = valueValue.toNumber(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // The value range check of writeU_Int8() / checkInt() (floats and NaN are never out of range).
    auto valueIsInRange = [&] {
        if constexpr (isFloat)
            return true;
        else
            return !(number < static_cast<double>(std::numeric_limits<T>::min()) || number > static_cast<double>(std::numeric_limits<T>::max()));
    };
    auto throwValueOutOfRange = [&] {
        // Node reports the coerced number ("Received 40000" for the string "40000"), not the argument.
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, static_cast<double>(std::numeric_limits<T>::min()), static_cast<double>(std::numeric_limits<T>::max()), jsNumber(number));
    };

    size_t offset;
    // The fast path: an in-range value at an int32 (or missing) offset inside a real ArrayBufferView.
    if (view && view->type() != JSC::DataViewType && (offsetValue.isInt32() || offsetValue.isUndefined())) [[likely]] {
        int32_t offset32 = offsetValue.isInt32() ? offsetValue.asInt32() : 0;
        size_t viewLength = view->length();
        if (offset32 >= 0 && static_cast<size_t>(offset32) + byteSize <= viewLength && valueIsInRange()) [[likely]] {
            offset = offset32;
            goto fastPath;
        }
    }

    {
        // The slow path. The odd argument-validation order is Node's own: writeU_Int8() (the one-byte
        // writers) validates the offset before the value's range, checkInt() (2 and 4 bytes) the other
        // way around; the float writers have no value range at all (checkBounds()).
        if (offsetValue.isUndefined())
            offsetValue = jsNumber(0);
        if constexpr (byteSize == 1) {
            if (!bufferAccessCheckOffsetType(lexicalGlobalObject, scope, offsetValue))
                return {};
            if (!valueIsInRange())
                return throwValueOutOfRange();
        } else if constexpr (!isFloat) {
            if (!valueIsInRange())
                return throwValueOutOfRange();
            if (!bufferAccessCheckOffsetType(lexicalGlobalObject, scope, offsetValue))
                return {};
        } else {
            if (!bufferAccessCheckOffsetType(lexicalGlobalObject, scope, offsetValue))
                return {};
        }
        if (!view) [[unlikely]] {
            bufferAccessReceiver(lexicalGlobalObject, scope, thisValue);
            return {};
        }
        auto checkedOffset = bufferAccessCheckOffsetBounds(lexicalGlobalObject, scope, offsetValue, view->length(), byteSize, view->type() != JSC::DataViewType);
        if (!checkedOffset)
            return {};
        offset = *checkedOffset;
    }

fastPath:
    uint8_t* address = static_cast<uint8_t*>(view->vector()) + offset;
    if constexpr (isFloat) {
        if constexpr (byteSize == 4)
            bufferAccessStore<Storage, isLittleEndian>(address, std::bit_cast<uint32_t>(static_cast<float>(number)));
        else
            bufferAccessStore<Storage, isLittleEndian>(address, std::bit_cast<uint64_t>(number));
    } else if constexpr (std::is_signed_v<T>)
        bufferAccessStore<Storage, isLittleEndian>(address, static_cast<Storage>(JSC::toInt32(number)));
    else
        bufferAccessStore<Storage, isLittleEndian>(address, static_cast<Storage>(JSC::toUInt32(number)));
    return JSValue::encode(jsNumber(offset + byteSize));
}

} // namespace

#define DEFINE_BUFFER_READ(name, T, isLittleEndian)                                                                           \
    JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_##name, (JSGlobalObject * lexicalGlobalObject, CallFrame * callFrame)) \
    {                                                                                                                         \
        return bufferRead<T, isLittleEndian>(lexicalGlobalObject, callFrame);                                                 \
    }
#define DEFINE_BUFFER_WRITE(name, T, isLittleEndian)                                                                          \
    JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_##name, (JSGlobalObject * lexicalGlobalObject, CallFrame * callFrame)) \
    {                                                                                                                         \
        return bufferWrite<T, isLittleEndian>(lexicalGlobalObject, callFrame);                                                \
    }

DEFINE_BUFFER_READ(readInt8, int8_t, true)
DEFINE_BUFFER_READ(readUInt8, uint8_t, true)
DEFINE_BUFFER_READ(readInt16LE, int16_t, true)
DEFINE_BUFFER_READ(readInt16BE, int16_t, false)
DEFINE_BUFFER_READ(readUInt16LE, uint16_t, true)
DEFINE_BUFFER_READ(readUInt16BE, uint16_t, false)
DEFINE_BUFFER_READ(readInt32LE, int32_t, true)
DEFINE_BUFFER_READ(readInt32BE, int32_t, false)
DEFINE_BUFFER_READ(readUInt32LE, uint32_t, true)
DEFINE_BUFFER_READ(readUInt32BE, uint32_t, false)
DEFINE_BUFFER_READ(readFloatLE, float, true)
DEFINE_BUFFER_READ(readFloatBE, float, false)
DEFINE_BUFFER_READ(readDoubleLE, double, true)
DEFINE_BUFFER_READ(readDoubleBE, double, false)
DEFINE_BUFFER_READ(readBigInt64LE, int64_t, true)
DEFINE_BUFFER_READ(readBigInt64BE, int64_t, false)
DEFINE_BUFFER_READ(readBigUInt64LE, uint64_t, true)
DEFINE_BUFFER_READ(readBigUInt64BE, uint64_t, false)
DEFINE_BUFFER_WRITE(writeInt8, int8_t, true)
DEFINE_BUFFER_WRITE(writeUInt8, uint8_t, true)
DEFINE_BUFFER_WRITE(writeInt16LE, int16_t, true)
DEFINE_BUFFER_WRITE(writeInt16BE, int16_t, false)
DEFINE_BUFFER_WRITE(writeUInt16LE, uint16_t, true)
DEFINE_BUFFER_WRITE(writeUInt16BE, uint16_t, false)
DEFINE_BUFFER_WRITE(writeInt32LE, int32_t, true)
DEFINE_BUFFER_WRITE(writeInt32BE, int32_t, false)
DEFINE_BUFFER_WRITE(writeUInt32LE, uint32_t, true)
DEFINE_BUFFER_WRITE(writeUInt32BE, uint32_t, false)
DEFINE_BUFFER_WRITE(writeFloatLE, float, true)
DEFINE_BUFFER_WRITE(writeFloatBE, float, false)
DEFINE_BUFFER_WRITE(writeDoubleLE, double, true)
DEFINE_BUFFER_WRITE(writeDoubleBE, double, false)

#undef DEFINE_BUFFER_READ
#undef DEFINE_BUFFER_WRITE

// Variable-width readers/writers: read(U)Int{LE,BE}(offset, byteLength) and
// write(U)Int{LE,BE}(value, offset, byteLength) with byteLength 1..6, per lib/internal/buffer.js.
namespace {

// The byteLength argument: the two errors boundsError(byteLength, 6, "byteLength") produces.
static EncodedJSValue throwBufferInvalidByteLength(JSC::JSGlobalObject* lexicalGlobalObject, JSC::ThrowScope& scope, JSValue byteLengthValue)
{
    double byteLength = byteLengthValue.asNumber();
    if (std::floor(byteLength) != byteLength)
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "byteLength"_s, "an integer"_s, byteLengthValue);
    return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "byteLength"_s, ">= 1 and <= 6"_s, byteLengthValue);
}

// checkInt()'s value range for byteLength <= 4 and the ">= -(2 ** N) and < 2 ** N" wording it uses
// for the 5- and 6-byte widths.
static bool bufferWriteVarWidthCheckValue(JSC::JSGlobalObject* lexicalGlobalObject, JSC::ThrowScope& scope, double number, size_t byteLength, bool isSigned)
{
    double min = isSigned ? -std::pow(2.0, 8.0 * byteLength - 1) : 0;
    double max = (isSigned ? std::pow(2.0, 8.0 * byteLength - 1) : std::pow(2.0, 8.0 * byteLength)) - 1;
    if (!(number > max || number < min)) [[likely]]
        return true;
    if (byteLength > 4) {
        if (isSigned)
            Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, makeString(">= -(2 ** "_s, 8 * byteLength - 1, ") and < 2 ** "_s, 8 * byteLength - 1), jsNumber(number));
        else
            Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, makeString(">= 0 and < 2 ** "_s, 8 * byteLength), jsNumber(number));
    } else
        Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, min, max, jsNumber(number));
    return false;
}

// Empty unless the receiver is a Uint8Array and both arguments are valid int32s.
static ALWAYS_INLINE std::span<uint8_t> bufferVarWidthBytes(JSValue thisValue, JSValue offsetValue, JSValue byteLengthValue)
{
    auto* view = dynamicDowncast<JSC::JSUint8Array>(thisValue);
    if (!view || view->isResizableOrGrowableShared() || !offsetValue.isUInt32() || !byteLengthValue.isUInt32()) [[unlikely]]
        return {};
    size_t offset = offsetValue.asUInt32();
    size_t byteLength = byteLengthValue.asUInt32();
    if (byteLength > 6 || offset + byteLength > view->lengthRaw()) [[unlikely]]
        return {};
    return { view->typedVector() + offset, byteLength };
}

// The integer that the low `byteLength` bytes of `bits` stand for.
template<bool isSigned>
static ALWAYS_INLINE int64_t bufferVarWidthInteger(uint64_t bits, size_t byteLength)
{
    unsigned shift = 64 - 8 * byteLength;
    return static_cast<std::conditional_t<isSigned, int64_t, uint64_t>>(bits << shift) >> shift;
}

template<bool isSigned, bool isLittleEndian>
static ALWAYS_INLINE JSValue bufferVarWidthLoad(const uint8_t* address, size_t byteLength)
{
    ASSERT(byteLength >= 1 && byteLength <= 6);
    uint64_t bits = 0;
#pragma clang loop unroll(full)
    for (size_t i = 0; i < 6; ++i) {
        uint64_t byte = address[i];
        bits = isLittleEndian ? bits | byte << 8 * i : bits << 8 | byte;
        if (i + 1 == byteLength)
            break;
    }
    return jsNumber(isSigned ? bufferVarWidthInteger<true>(bits, byteLength) : static_cast<int64_t>(bits));
}

template<bool isLittleEndian>
static ALWAYS_INLINE void bufferVarWidthStore(uint8_t* address, size_t byteLength, uint64_t bits)
{
    ASSERT(byteLength >= 1 && byteLength <= 6);
#pragma clang loop unroll(full)
    for (size_t i = 0; i < 6; ++i, bits >>= 8) {
        address[isLittleEndian ? i : byteLength - 1 - i] = static_cast<uint8_t>(bits);
        if (i + 1 == byteLength)
            break;
    }
}

template<bool isSigned, bool isLittleEndian>
static NEVER_INLINE JSC::EncodedJSValue bufferReadVarWidthSlow(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue offsetValue = callFrame->argument(0);
    JSValue byteLengthValue = callFrame->argument(1);

    if (offsetValue.isUndefined()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "offset"_s, "number"_s, offsetValue);
    if (!byteLengthValue.isNumber()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "byteLength"_s, "number"_s, byteLengthValue);
    double byteLengthNumber = byteLengthValue.asNumber();
    if (!(byteLengthNumber >= 1 && byteLengthNumber <= 6 && std::floor(byteLengthNumber) == byteLengthNumber)) [[unlikely]]
        return throwBufferInvalidByteLength(lexicalGlobalObject, scope, byteLengthValue);
    size_t byteLength = static_cast<size_t>(byteLengthNumber);

    if (!bufferAccessCheckOffsetType(lexicalGlobalObject, scope, offsetValue)) [[unlikely]]
        return {};
    auto* view = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());
    if (!view) [[unlikely]] {
        bufferAccessReceiver(lexicalGlobalObject, scope, callFrame->thisValue());
        return {};
    }
    auto checkedOffset = bufferAccessCheckOffsetBounds(lexicalGlobalObject, scope, offsetValue, view->length(), byteLength, view->type() != JSC::DataViewType);
    if (!checkedOffset)
        return {};

    const uint8_t* address = static_cast<const uint8_t*>(view->vector()) + *checkedOffset;
    return JSValue::encode(bufferVarWidthLoad<isSigned, isLittleEndian>(address, byteLength));
}

template<bool isSigned, bool isLittleEndian>
static ALWAYS_INLINE JSC::EncodedJSValue bufferReadVarWidth(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto bytes = bufferVarWidthBytes(callFrame->thisValue(), callFrame->argument(0), callFrame->argument(1));
    if (bytes.empty()) [[unlikely]]
        return bufferReadVarWidthSlow<isSigned, isLittleEndian>(lexicalGlobalObject, callFrame);
    return JSValue::encode(bufferVarWidthLoad<isSigned, isLittleEndian>(bytes.data(), bytes.size()));
}

template<bool isSigned, bool isLittleEndian>
static NEVER_INLINE JSC::EncodedJSValue bufferWriteVarWidthSlow(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue valueValue = callFrame->argument(0);
    JSValue offsetValue = callFrame->argument(1);
    JSValue byteLengthValue = callFrame->argument(2);

    if (!byteLengthValue.isNumber()) [[unlikely]] {
        // boundsError(byteLength, 6, "byteLength") -> validateNumber(byteLength, "byteLength")
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "byteLength"_s, "number"_s, byteLengthValue);
    }
    double byteLengthNumber = byteLengthValue.asNumber();
    if (!(byteLengthNumber >= 1 && byteLengthNumber <= 6 && std::floor(byteLengthNumber) == byteLengthNumber)) [[unlikely]]
        return throwBufferInvalidByteLength(lexicalGlobalObject, scope, byteLengthValue);
    size_t byteLength = static_cast<size_t>(byteLengthNumber);

    // value = +value: after the byteLength dispatch, as in lib/internal/buffer.js
    double number;
    if (valueValue.isNumber()) [[likely]]
        number = valueValue.asNumber();
    else {
        number = valueValue.toNumber(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(scope, {});
    }

    // The one-byte writers dispatch to writeU_Int8(), which validates the offset before the value's
    // range; wider widths go through checkInt(), which is the other way around.
    if (byteLength == 1) {
        if (!bufferAccessCheckOffsetType(lexicalGlobalObject, scope, offsetValue)) [[unlikely]]
            return {};
        if (!bufferWriteVarWidthCheckValue(lexicalGlobalObject, scope, number, byteLength, isSigned)) [[unlikely]]
            return {};
    } else {
        if (!bufferWriteVarWidthCheckValue(lexicalGlobalObject, scope, number, byteLength, isSigned)) [[unlikely]]
            return {};
        if (!bufferAccessCheckOffsetType(lexicalGlobalObject, scope, offsetValue)) [[unlikely]]
            return {};
    }
    auto* view = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());
    if (!view) [[unlikely]] {
        bufferAccessReceiver(lexicalGlobalObject, scope, callFrame->thisValue());
        return {};
    }
    // checkBounds(): the offset type was validated above; the range check is boundsError().
    auto checkedOffset = bufferAccessCheckOffsetBounds(lexicalGlobalObject, scope, offsetValue, view->length(), byteLength, view->type() != JSC::DataViewType);
    if (!checkedOffset)
        return {};

    // The stored bytes are the JS arithmetic of lib/internal/buffer.js: the low 32 bits are
    // ToInt32(value); the high bytes (5/6-byte widths) are ToInt32(Math.floor(value * 2 ** -32)).
    uint64_t bits = JSC::toUInt32(number) | static_cast<uint64_t>(JSC::toUInt32(std::floor(number / 4294967296.0))) << 32;
    bufferVarWidthStore<isLittleEndian>(static_cast<uint8_t*>(view->vector()) + *checkedOffset, byteLength, bits);
    return JSValue::encode(jsNumber(*checkedOffset + byteLength));
}

template<bool isSigned, bool isLittleEndian>
static ALWAYS_INLINE JSC::EncodedJSValue bufferWriteVarWidth(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame)
{
    JSValue value = callFrame->argument(0);
    JSValue offset = callFrame->argument(1);
    auto bytes = bufferVarWidthBytes(callFrame->thisValue(), offset, callFrame->argument(2));
    if (bytes.empty() || !value.isAnyInt() || bufferVarWidthInteger<isSigned>(value.asAnyInt(), bytes.size()) != value.asAnyInt()) [[unlikely]]
        return bufferWriteVarWidthSlow<isSigned, isLittleEndian>(lexicalGlobalObject, callFrame);
    bufferVarWidthStore<isLittleEndian>(bytes.data(), bytes.size(), value.asAnyInt());
    return JSValue::encode(jsNumber(offset.asUInt32() + bytes.size()));
}

} // namespace

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_readIntLE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferReadVarWidth<true, true>(lexicalGlobalObject, callFrame); }
JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_readIntBE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferReadVarWidth<true, false>(lexicalGlobalObject, callFrame); }
JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_readUIntLE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferReadVarWidth<false, true>(lexicalGlobalObject, callFrame); }
JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_readUIntBE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferReadVarWidth<false, false>(lexicalGlobalObject, callFrame); }
JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeIntLE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferWriteVarWidth<true, true>(lexicalGlobalObject, callFrame); }
JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeIntBE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferWriteVarWidth<true, false>(lexicalGlobalObject, callFrame); }
JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUIntLE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferWriteVarWidth<false, true>(lexicalGlobalObject, callFrame); }
JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeUIntBE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame)) { return bufferWriteVarWidth<false, false>(lexicalGlobalObject, callFrame); }

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigInt64LE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());

    auto valueVal = callFrame->argument(0);
    auto offsetVal = callFrame->argument(1);

    if (!valueVal.isBigInt()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "value"_s, "bigint"_s, valueVal);
    auto* bigint = valueVal.asHeapBigInt();
    if (bigint->length() > 1) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= -(2n ** 63n) and < 2n ** 63n"_s, valueVal);
    auto limb = valueVal.toBigUInt64(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!bigint->sign() && limb > 0x7fffffffffffffff) return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= -(2n ** 63n) and < 2n ** 63n"_s, valueVal);
    if (bigint->sign() && limb - 0x8000000000000000 > 0x7fffffffffffffff) return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= -(2n ** 63n) and < 2n ** 63n"_s, valueVal);
    int64_t value = static_cast<int64_t>(limb);

    if (!castedThis) [[unlikely]] {
        // The offset's type is validated before the receiver in every accessor, so a non-number
        // offset still wins over a garbage receiver.
        if (!offsetVal.isUndefined() && !offsetVal.isNumber())
            return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "offset"_s, "number"_s, offsetVal);
        bufferAccessReceiver(lexicalGlobalObject, scope, callFrame->thisValue());
        return {};
    }
    size_t byteLength = castedThis->length();
    size_t offset = validateOffsetBigInt64(lexicalGlobalObject, scope, offsetVal, byteLength, castedThis->type() != JSC::DataViewType);
    RETURN_IF_EXCEPTION(scope, {});
    bufferAccessStore<uint64_t, true>(static_cast<uint8_t*>(castedThis->vector()) + offset, static_cast<uint64_t>(value));
    return JSValue::encode(jsNumber(offset + 8));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigInt64BE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());

    auto valueVal = callFrame->argument(0);
    auto offsetVal = callFrame->argument(1);

    if (!valueVal.isBigInt()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "value"_s, "bigint"_s, valueVal);
    auto* bigint = valueVal.asHeapBigInt();
    if (bigint->length() > 1) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= -(2n ** 63n) and < 2n ** 63n"_s, valueVal);
    auto limb = valueVal.toBigUInt64(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!bigint->sign() && limb > 0x7fffffffffffffff) return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= -(2n ** 63n) and < 2n ** 63n"_s, valueVal);
    if (bigint->sign() && limb - 0x8000000000000000 > 0x7fffffffffffffff) return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= -(2n ** 63n) and < 2n ** 63n"_s, valueVal);
    int64_t value = static_cast<int64_t>(limb);

    if (!castedThis) [[unlikely]] {
        // The offset's type is validated before the receiver in every accessor, so a non-number
        // offset still wins over a garbage receiver.
        if (!offsetVal.isUndefined() && !offsetVal.isNumber())
            return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "offset"_s, "number"_s, offsetVal);
        bufferAccessReceiver(lexicalGlobalObject, scope, callFrame->thisValue());
        return {};
    }
    size_t byteLength = castedThis->length();
    size_t offset = validateOffsetBigInt64(lexicalGlobalObject, scope, offsetVal, byteLength, castedThis->type() != JSC::DataViewType);
    RETURN_IF_EXCEPTION(scope, {});
    bufferAccessStore<uint64_t, false>(static_cast<uint8_t*>(castedThis->vector()) + offset, static_cast<uint64_t>(value));
    return JSValue::encode(jsNumber(offset + 8));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigUInt64LE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());

    auto valueVal = callFrame->argument(0);
    auto offsetVal = callFrame->argument(1);

    if (!valueVal.isBigInt()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "value"_s, "bigint"_s, valueVal);
    auto* bigint = valueVal.asHeapBigInt();
    if (bigint->sign()) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= 0n and < 2n ** 64n"_s, valueVal);
    if (bigint->length() > 1) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= 0n and < 2n ** 64n"_s, valueVal);
    uint64_t value = valueVal.toBigUInt64(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (!castedThis) [[unlikely]] {
        // The offset's type is validated before the receiver in every accessor, so a non-number
        // offset still wins over a garbage receiver.
        if (!offsetVal.isUndefined() && !offsetVal.isNumber())
            return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "offset"_s, "number"_s, offsetVal);
        bufferAccessReceiver(lexicalGlobalObject, scope, callFrame->thisValue());
        return {};
    }
    size_t byteLength = castedThis->length();
    size_t offset = validateOffsetBigInt64(lexicalGlobalObject, scope, offsetVal, byteLength, castedThis->type() != JSC::DataViewType);
    RETURN_IF_EXCEPTION(scope, {});
    bufferAccessStore<uint64_t, true>(static_cast<uint8_t*>(castedThis->vector()) + offset, static_cast<uint64_t>(value));
    return JSValue::encode(jsNumber(offset + 8));
}

JSC_DEFINE_HOST_FUNCTION(jsBufferPrototypeFunction_writeBigUInt64BE, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto* castedThis = dynamicDowncast<JSC::JSArrayBufferView>(callFrame->thisValue());

    auto valueVal = callFrame->argument(0);
    auto offsetVal = callFrame->argument(1);

    if (!valueVal.isBigInt()) [[unlikely]]
        return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "value"_s, "bigint"_s, valueVal);
    auto* bigint = valueVal.asHeapBigInt();
    if (bigint->sign()) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= 0n and < 2n ** 64n"_s, valueVal);
    if (bigint->length() > 1) [[unlikely]]
        return Bun::ERR::OUT_OF_RANGE(scope, lexicalGlobalObject, "value"_s, ">= 0n and < 2n ** 64n"_s, valueVal);
    uint64_t value = valueVal.toBigUInt64(lexicalGlobalObject);
    RETURN_IF_EXCEPTION(scope, {});

    if (!castedThis) [[unlikely]] {
        // The offset's type is validated before the receiver in every accessor, so a non-number
        // offset still wins over a garbage receiver.
        if (!offsetVal.isUndefined() && !offsetVal.isNumber())
            return Bun::ERR::INVALID_ARG_TYPE(scope, lexicalGlobalObject, "offset"_s, "number"_s, offsetVal);
        bufferAccessReceiver(lexicalGlobalObject, scope, callFrame->thisValue());
        return {};
    }
    size_t byteLength = castedThis->length();
    size_t offset = validateOffsetBigInt64(lexicalGlobalObject, scope, offsetVal, byteLength, castedThis->type() != JSC::DataViewType);
    RETURN_IF_EXCEPTION(scope, {});
    bufferAccessStore<uint64_t, false>(static_cast<uint8_t*>(castedThis->vector()) + offset, static_cast<uint64_t>(value));
    return JSValue::encode(jsNumber(offset + 8));
}

/* */

/* Hash table for prototype */

// The columns of JSBufferAccessors.def. An 8-byte Signed or Unsigned accessor reads or writes a BigInt.
enum class BufferAccessorDirection : bool { Read,
    Write };
enum class BufferAccessorEndianness : bool { Little,
    Big };
template<size_t byteCount> using BufferAccessorUnsigned = typename WTF::SizedUnsignedTrait<byteCount>::Type;
template<size_t byteCount> using BufferAccessorSigned = std::make_signed_t<BufferAccessorUnsigned<byteCount>>;
template<size_t byteCount>
    requires(byteCount == 4 || byteCount == 8)
using BufferAccessorFloat = std::conditional_t<byteCount == 4, float, double>;

static const HashTableValue JSBufferPrototypeTableValues[]
    = {
          { "asciiSlice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_asciiSlice, 2 } },
          { "asciiWrite"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_asciiWrite, 3 } },
          { "base64Slice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_base64Slice, 2 } },
          { "base64Write"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_base64Write, 3 } },
          { "base64urlSlice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_base64urlSlice, 2 } },
          { "base64urlWrite"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_base64urlWrite, 3 } },
          { "compare"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_compare, 5 } },
          { "copy"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_copy, 4 } },
          { "equals"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_equals, 1 } },
          { "fill"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_fill, 4 } },
          { "hexSlice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_hexSlice, 2 } },
          { "hexWrite"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_hexWrite, 3 } },
          { "includes"_s, JSC::PropertyAttribute::Function | JSC::PropertyAttribute::Constructable, NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_includes, 3 } },
          { "indexOf"_s, JSC::PropertyAttribute::Function | JSC::PropertyAttribute::Constructable, NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_indexOf, 3 } },
          { "inspect"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_inspect, 2 } },
          { "lastIndexOf"_s, JSC::PropertyAttribute::Function | JSC::PropertyAttribute::Constructable, NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_lastIndexOf, 3 } },
          { "latin1Slice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_latin1Slice, 2 } },
          { "latin1Write"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_latin1Write, 3 } },
          { "offset"_s, static_cast<unsigned>(JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::Accessor | JSC::PropertyAttribute::Builtin), NoIntrinsic, { HashTableValue::BuiltinAccessorType, jsBufferPrototypeOffsetCodeGenerator, 0 } },
          { "parent"_s, static_cast<unsigned>(JSC::PropertyAttribute::DontEnum | JSC::PropertyAttribute::ReadOnly | JSC::PropertyAttribute::Accessor | JSC::PropertyAttribute::Builtin), NoIntrinsic, { HashTableValue::BuiltinAccessorType, jsBufferPrototypeParentCodeGenerator, 0 } },
          { "readBigInt64BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readBigInt64BE, 1 } },
          { "readBigInt64LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readBigInt64LE, 1 } },
          { "readBigUInt64BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readBigUInt64BE, 1 } },
          { "readBigUInt64LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readBigUInt64LE, 1 } },
          { "readDoubleBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readDoubleBE, 1 } },
          { "readDoubleLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readDoubleLE, 1 } },
          { "readFloatBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readFloatBE, 1 } },
          { "readFloatLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readFloatLE, 1 } },
          { "readInt16BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readInt16BE, 1 } },
          { "readInt16LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readInt16LE, 1 } },
          { "readInt32BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readInt32BE, 1 } },
          { "readInt32LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readInt32LE, 1 } },
          { "readInt8"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readInt8, 1 } },
          { "readIntBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readIntBE, 2 } },
          { "readIntLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readIntLE, 2 } },
          { "readUInt16BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readUInt16BE, 1 } },
          { "readUInt16LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readUInt16LE, 1 } },
          { "readUInt32BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readUInt32BE, 1 } },
          { "readUInt32LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readUInt32LE, 1 } },
          { "readUInt8"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readUInt8, 1 } },
          { "readUIntBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readUIntBE, 2 } },
          { "readUIntLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_readUIntLE, 2 } },

          { "slice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_slice, 2 } },
          { "subarray"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_subarray, 2 } },
          { "swap16"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_swap16, 0 } },
          { "swap32"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_swap32, 0 } },
          { "swap64"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_swap64, 0 } },
          { "toJSON"_s, static_cast<unsigned>(JSC::PropertyAttribute::Builtin), NoIntrinsic, { HashTableValue::BuiltinGeneratorType, jsBufferPrototypeToJSONCodeGenerator, 1 } },
          { "toLocaleString"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_toString, 4 } },
          { "toString"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_toString, 4 } },
          { "ucs2Slice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_utf16leSlice, 2 } },
          { "ucs2Write"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_utf16leWrite, 3 } },
          { "utf8Slice"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_utf8Slice, 2 } },
          { "utf8Write"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_utf8Write, 3 } },
          { "write"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), NoIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_write, 4 } },
          { "writeBigInt64BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeBigInt64BE, 3 } },
          { "writeBigInt64LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeBigInt64LE, 3 } },
          { "writeBigUInt64BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeBigUInt64BE, 3 } },
          { "writeBigUInt64LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeBigUInt64LE, 3 } },
          { "writeDoubleBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeDoubleBE, 2 } },
          { "writeDoubleLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeDoubleLE, 2 } },
          { "writeFloatBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeFloatBE, 2 } },
          { "writeFloatLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeFloatLE, 2 } },
          { "writeInt16BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeInt16BE, 2 } },
          { "writeInt16LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeInt16LE, 2 } },
          { "writeInt32BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeInt32BE, 2 } },
          { "writeInt32LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeInt32LE, 2 } },
          { "writeInt8"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeInt8, 2 } },
          { "writeIntBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeIntBE, 3 } },
          { "writeIntLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeIntLE, 3 } },
          { "writeUInt16BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeUInt16BE, 2 } },
          { "writeUInt16LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeUInt16LE, 2 } },
          { "writeUInt32BE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeUInt32BE, 2 } },
          { "writeUInt32LE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeUInt32LE, 2 } },
          { "writeUInt8"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeUInt8, 2 } },
          { "writeUIntBE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeUIntBE, 3 } },
          { "writeUIntLE"_s, static_cast<unsigned>(JSC::PropertyAttribute::Function), JSC::BufferAccessorIntrinsic, { HashTableValue::NativeFunctionType, jsBufferPrototypeFunction_writeUIntLE, 3 } },
      };

// TODO: add this as a feature to the hash table generator mechanism above so that we can avoid all the unnecessary extra calls to `Identifier::fromString` and `this->getDirect`.
#define ALIAS(to, from)                                                                          \
    do {                                                                                         \
        auto original_ident = Identifier::fromString(vm, ASCIILiteral::fromLiteralUnsafe(from)); \
        auto original = this->getDirect(vm, original_ident);                                     \
        auto alias_ident = Identifier::fromString(vm, ASCIILiteral::fromLiteralUnsafe(to));      \
        this->putDirect(vm, alias_ident, original, PropertyAttribute::Builtin | 0);              \
    } while (false);

// The accessor descriptor JSC's DFG needs, derived from the same template arguments the host
// function is instantiated with so the two cannot disagree.
template<typename T, bool isLittleEndian, bool isWrite>
static void registerBufferAccessor(JSC::NativeFunction function)
{
    JSC::DFG::DataViewData data {};
    data.byteSize = sizeof(T);
    data.isSigned = std::is_signed_v<T> && !std::is_floating_point_v<T>;
    data.isFloatingPoint = std::is_floating_point_v<T>;
    data.isResizable = false;
    data.isLittleEndian = triState(isLittleEndian);
    JSC::registerBufferAccessor(JSC::toTagged(function), { data, isWrite });
}

// read(U)Int{LE,BE} / write(U)Int{LE,BE}: the width comes from the byteLength argument, so the JIT
// only inlines call sites whose byteLength is a constant 1, 2 or 4.
template<bool isSigned, bool isLittleEndian, bool isWrite>
static void registerBufferVarWidthAccessor(JSC::NativeFunction function)
{
    JSC::DFG::DataViewData data {};
    data.byteSize = 0;
    data.isSigned = isSigned;
    data.isFloatingPoint = false;
    data.isResizable = false;
    data.isLittleEndian = triState(isLittleEndian);
    JSC::registerBufferAccessor(JSC::toTagged(function), { data, isWrite, /* byteLengthFromArgument */ true });
}

// Process-global (the descriptor belongs to the function pointer): once, before the functions are
// reachable from JS.
static void registerBufferAccessorsWithJSC()
{
    static std::once_flag registered;
    std::call_once(registered, [] {
#define BUFFER_ACCESSOR(name, direction, byteCount, numberKind, endianness) \
    registerBufferAccessor<BufferAccessor##numberKind<byteCount>, BufferAccessorEndianness::endianness == BufferAccessorEndianness::Little, BufferAccessorDirection::direction == BufferAccessorDirection::Write>(jsBufferPrototypeFunction_##name);
#define BUFFER_ACCESSOR_ALIAS(alias, name)
#include "JSBufferAccessors.def"
#undef BUFFER_ACCESSOR
#undef BUFFER_ACCESSOR_ALIAS
        registerBufferVarWidthAccessor<true, true, false>(jsBufferPrototypeFunction_readIntLE);
        registerBufferVarWidthAccessor<true, false, false>(jsBufferPrototypeFunction_readIntBE);
        registerBufferVarWidthAccessor<false, true, false>(jsBufferPrototypeFunction_readUIntLE);
        registerBufferVarWidthAccessor<false, false, false>(jsBufferPrototypeFunction_readUIntBE);
        registerBufferVarWidthAccessor<true, true, true>(jsBufferPrototypeFunction_writeIntLE);
        registerBufferVarWidthAccessor<true, false, true>(jsBufferPrototypeFunction_writeIntBE);
        registerBufferVarWidthAccessor<false, true, true>(jsBufferPrototypeFunction_writeUIntLE);
        registerBufferVarWidthAccessor<false, false, true>(jsBufferPrototypeFunction_writeUIntBE);
    });
}

void JSBufferPrototype::finishCreation(VM& vm, JSC::JSGlobalObject* globalThis)
{
    Base::finishCreation(vm);
    Bun::putToStringTagWithoutTransition(vm, this, info());
    registerBufferAccessorsWithJSC();
    Bun::reifyStaticPropertyTable(vm, JSBuffer::info(), JSBufferPrototypeTableValues, *this);

    ALIAS("toLocaleString", "toString");

    ALIAS("readUintBE", "readUIntBE");
    ALIAS("readUintLE", "readUIntLE");
    ALIAS("readUint8", "readUInt8");
    ALIAS("readUint16BE", "readUInt16BE");
    ALIAS("readUint16LE", "readUInt16LE");
    ALIAS("readUint32BE", "readUInt32BE");
    ALIAS("readUint32LE", "readUInt32LE");
    ALIAS("readBigUint64BE", "readBigUInt64BE");
    ALIAS("readBigUint64LE", "readBigUInt64LE");

    ALIAS("writeUintBE", "writeUIntBE");
    ALIAS("writeUintLE", "writeUIntLE");
    ALIAS("writeUint8", "writeUInt8");
    ALIAS("writeUint16BE", "writeUInt16BE");
    ALIAS("writeUint16LE", "writeUInt16LE");
    ALIAS("writeUint32BE", "writeUInt32BE");
    ALIAS("writeUint32LE", "writeUInt32LE");
    ALIAS("writeBigUint64BE", "writeBigUInt64BE");
    ALIAS("writeBigUint64LE", "writeBigUInt64LE");

    this->putDirect(vm, Identifier::fromUid(WTF::SymbolRegistry::symbolForKey(*"nodejs.util.inspect.custom"_si)), this->getDirect(vm, Identifier::fromString(vm, "inspect"_s)), PropertyAttribute::Builtin | 0);
}
#undef ALIAS

const ClassInfo JSBufferPrototype::s_info = {
    // In Node.js, Object.prototype.toString.call(new Buffer(0)) returns "[object Uint8Array]".
    // We must use the same naming convention to match Node
    // Some packages (like MongoDB's official Node.js client) rely on this behavior.
    "Uint8Array"_s,
    &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSBufferPrototype)
};

/* Source for JSBuffer.lut.h
@begin jsBufferConstructorTable
    alloc           jsBufferConstructorFunction_alloc              Constructable|Function 1
    allocUnsafe     jsBufferConstructorFunction_allocUnsafe        Constructable|Function 2
    allocUnsafeSlow jsBufferConstructorFunction_allocUnsafeSlow    Constructable|Function 2
    byteLength      jsBufferConstructorFunction_byteLength         Function 2
    compare         jsBufferConstructorFunction_compare            Function 2
    concat          jsBufferConstructorFunction_concat             Function 2
    copyBytesFrom   jsBufferConstructorFunction_copyBytesFrom      Function 1
    from            JSBuiltin                                      Builtin|Function 1
    isBuffer        JSBuiltin                                      Builtin|Function 1
    isEncoding      jsBufferConstructorFunction_isEncoding         Function 1
    stringLength    jsBufferConstructorFunction_stringLength       Function 1
@end
*/
#include "JSBuffer.lut.h"

const ClassInfo JSBufferConstructor::s_info = { "Buffer"_s, &Base::s_info, &jsBufferConstructorTable, nullptr, CREATE_METHOD_TABLE(JSBufferConstructor) };

void JSBufferConstructor::finishCreation(VM& vm, JSGlobalObject* globalObject, JSC::JSObject* prototype)
{
    Base::finishCreation(vm, 3, "Buffer"_s, PropertyAdditionMode::WithoutStructureTransition);
    putDirectWithoutTransition(vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    putDirectWithoutTransition(vm, Identifier::fromString(vm, "poolSize"_s), jsNumber(64 * 1024));
}

JSC::Structure* createBufferStructure(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSValue prototype)
{
    return JSBuffer::createStructure(vm, globalObject, prototype);
}

JSC::JSObject* createBufferPrototype(JSC::VM& vm, JSC::JSGlobalObject* globalObject)
{
    return JSBufferPrototype::create(vm, globalObject, JSBufferPrototype::createStructure(vm, globalObject, globalObject->m_typedArrayUint8.prototype(globalObject)));
}

JSC::JSObject* createBufferConstructor(JSC::VM& vm, JSC::JSGlobalObject* globalObject, JSC::JSObject* bufferPrototype)
{
    return JSBufferConstructor::create(
        vm,
        globalObject,
        JSBufferConstructor::createStructure(vm, globalObject),
        bufferPrototype);
}

} // namespace WebCore

EncodedJSValue constructBufferFromArray(JSC::ThrowScope& throwScope, JSGlobalObject* lexicalGlobalObject, JSValue arrayValue)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    // FIXME: Further optimization possible by calling copyFromInt32ShapeArray/copyFromDoubleShapeArray.
    if (JSArray* array = dynamicDowncast<JSArray>(arrayValue)) {
        if (isJSArray(array)) {
            size_t length = array->length();

            // Empty array case
            if (length == 0)
                RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(createEmptyBuffer(lexicalGlobalObject)));

            // Allocate uninitialized buffer
            auto* uint8Array = createUninitializedBuffer(lexicalGlobalObject, length);
            RETURN_IF_EXCEPTION(throwScope, {});
            if (!uint8Array) [[unlikely]] {
                throwOutOfMemoryError(lexicalGlobalObject, throwScope);
                return {};
            }

            // setFromArrayLike internally detects Int32Shape/DoubleShape and uses
            // copyFromInt32ShapeArray/copyFromDoubleShapeArray for bulk copy
            bool success = uint8Array->setFromArrayLike(lexicalGlobalObject, 0, array, 0, length);
            RETURN_IF_EXCEPTION(throwScope, {});
            if (!success)
                return {};
            RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(uint8Array));
        }
    }

    // Slow path: array-like objects, iterables
    auto* constructor = lexicalGlobalObject->m_typedArrayUint8.constructor(lexicalGlobalObject);
    MarkedArgumentBuffer argsBuffer;
    argsBuffer.append(arrayValue);
    JSValue target = globalObject->JSBufferConstructor();
    auto* object = JSC::construct(lexicalGlobalObject, constructor, target, argsBuffer, "Buffer failed to construct"_s);
    RETURN_IF_EXCEPTION(throwScope, {});
    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(object));
}

EncodedJSValue constructBufferFromArrayBuffer(JSC::ThrowScope& throwScope, JSGlobalObject* lexicalGlobalObject, size_t argsCount, JSValue arrayBufferValue, JSValue offsetValue, JSValue lengthValue)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);

    auto* jsBuffer = uncheckedDowncast<JSC::JSArrayBuffer>(arrayBufferValue.asCell());
    RefPtr<ArrayBuffer> buffer = jsBuffer->impl();
    if (buffer->isDetached()) {
        return throwVMTypeError(globalObject, throwScope, "Buffer is detached"_s);
    }
    size_t byteLength = buffer->byteLength();
    size_t offset = 0;
    size_t length = byteLength;
    double offsetD = 0;

    if (!offsetValue.isUndefined()) {
        offsetD = offsetValue.toNumber(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
        if (std::isnan(offsetD)) offsetD = 0;
        // Node range-checks the offset before truncating it, so a fractional
        // offset past the end is out of bounds. Offsets at or below -1 must be
        // rejected here: truncateDoubleToUint64 would wrap them.
        if (offsetD > static_cast<double>(byteLength) || std::trunc(offsetD) < 0)
            return Bun::ERR::BUFFER_OUT_OF_BOUNDS(throwScope, lexicalGlobalObject, "offset"_s);
        offset = truncateDoubleToUint64(offsetD);
        length -= offset;
    }

    if (!lengthValue.isUndefined()) {
        double lengthD = lengthValue.toNumber(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
        // Node range-checks a positive length, before truncating it, against the
        // capacity left by the un-truncated offset, and clamps everything else
        // (NaN, -0, negative) to an empty view.
        if (lengthD > 0) {
            if (lengthD > static_cast<double>(byteLength) - offsetD) return Bun::ERR::BUFFER_OUT_OF_BOUNDS(throwScope, lexicalGlobalObject, "length"_s);
            length = truncateDoubleToUint64(lengthD);
        } else {
            length = 0;
        }
    }

    auto isResizableOrGrowableShared = jsBuffer->isResizableOrGrowableShared();
    if (isResizableOrGrowableShared) {
        auto* subclassStructure = globalObject->JSResizableOrGrowableSharedBufferSubclassStructure();
        // Node only returns a length-tracking Buffer when no explicit length is given.
        std::optional<size_t> viewLength;
        if (!lengthValue.isUndefined()) viewLength = length;
        auto* uint8Array = JSC::JSUint8Array::create(lexicalGlobalObject, subclassStructure, WTF::move(buffer), offset, viewLength);
        RETURN_IF_EXCEPTION(throwScope, {});
        if (!uint8Array) [[unlikely]] {
            throwOutOfMemoryError(globalObject, throwScope);
            return {};
        }
        RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(uint8Array));
    }
    auto* subclassStructure = globalObject->JSBufferSubclassStructure();
    auto* uint8Array = createFixedLengthView(lexicalGlobalObject, subclassStructure, WTF::move(buffer), offset, length);
    RETURN_IF_EXCEPTION(throwScope, {});
    if (!uint8Array) [[unlikely]] {
        throwOutOfMemoryError(globalObject, throwScope);
        return {};
    }

    RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(uint8Array));
}

// setFromTypedArray() converts one element at a time. `source` has at least as many as `target`.
template<typename Element>
static void copyLowBytes(JSC::JSUint8Array* target, JSC::JSArrayBufferView* source)
{
    std::copy_n(static_cast<const Element*>(source->vector()), target->length(), target->typedVector());
}

static JSC::EncodedJSValue createJSBufferFromJS(JSC::JSGlobalObject* lexicalGlobalObject, JSValue newTarget, ArgList args)
{
    auto& vm = JSC::getVM(lexicalGlobalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    size_t argsCount = args.size();
    if (argsCount == 0) {
        RELEASE_AND_RETURN(throwScope, constructBufferEmpty(lexicalGlobalObject));
    }
    JSValue distinguishingArg = args.at(0);
    JSValue encodingArg = argsCount > 1 ? args.at(1) : JSValue();
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    if (distinguishingArg.isAnyInt()) {
        throwScope.release();
        if (args.at(1).isString()) {
            return Bun::ERR::INVALID_ARG_TYPE(throwScope, lexicalGlobalObject, "string"_s, "string"_s, distinguishingArg);
        }
        auto anyint = distinguishingArg.asAnyInt();
        if (anyint < 0 or anyint > Bun::Buffer::kMaxLength) return Bun::ERR::OUT_OF_RANGE(throwScope, lexicalGlobalObject, "size"_s, 0, Bun::Buffer::kMaxLength, distinguishingArg);
        RELEASE_AND_RETURN(throwScope, JSValue::encode(allocBuffer(lexicalGlobalObject, anyint)));
    } else if (distinguishingArg.isNumber()) {
        JSValue lengthValue = distinguishingArg;
        Bun::V::validateNumber(throwScope, lexicalGlobalObject, lengthValue, "size"_s, jsNumber(0), jsNumber(Bun::Buffer::kMaxLength));
        RETURN_IF_EXCEPTION(throwScope, {});
        size_t length = lengthValue.toLength(lexicalGlobalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
        RELEASE_AND_RETURN(throwScope, JSValue::encode(allocBuffer(lexicalGlobalObject, length)));
    } else if (distinguishingArg.isUndefinedOrNull() || distinguishingArg.isBoolean()) {
        auto arg_string = distinguishingArg.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(throwScope, {});
        auto message = makeString("The first argument must be of type string or an instance of Buffer, ArrayBuffer, Array or an Array-like object. Received "_s, arg_string);
        return throwVMTypeError(globalObject, throwScope, message.impl());
    } else if (distinguishingArg.isCell()) {
        auto type = distinguishingArg.asCell()->type();
        switch (type) {
        case StringType:
        case StringObjectType:
        case DerivedStringObjectType: {
            throwScope.release();
            return constructBufferFromStringAndEncoding(lexicalGlobalObject, distinguishingArg, encodingArg);
        }
        case Uint16ArrayType:
        case Uint32ArrayType:
        case Int8ArrayType:
        case Int16ArrayType:
        case Int32ArrayType:
        case Float16ArrayType:
        case Float32ArrayType:
        case Float64ArrayType:
        case BigInt64ArrayType:
        case BigUint64ArrayType: {
            // byteOffset and byteLength are ignored in this case, which is consitent with Node.js and new Uint8Array()
            JSC::JSArrayBufferView* view = uncheckedDowncast<JSC::JSArrayBufferView>(distinguishingArg.asCell());
            void* data = view->vector();
            size_t byteLength = view->length();
            if (!data) [[unlikely]] {
                throwException(globalObject, throwScope, createRangeError(globalObject, "Buffer is detached"_s));
                return {};
            }
            auto* uint8Array = createUninitializedBuffer(lexicalGlobalObject, byteLength);
            RETURN_IF_EXCEPTION(throwScope, {});
            if (type == Uint16ArrayType || type == Int16ArrayType)
                copyLowBytes<uint16_t>(uint8Array, view);
            else if (type == Uint32ArrayType || type == Int32ArrayType)
                copyLowBytes<uint32_t>(uint8Array, view);
            else if (byteLength) {
                uint8Array->setFromTypedArray(lexicalGlobalObject, 0, view, 0, byteLength, CopyType::LeftToRight);
                RETURN_IF_EXCEPTION(throwScope, {});
            }
            return JSC::JSValue::encode(uint8Array);
        }
        case DataViewType:
        case Uint8ArrayType:
        case Uint8ClampedArrayType: {
            // byteOffset and byteLength are ignored in this case, which is consitent with Node.js and new Uint8Array()
            JSC::JSArrayBufferView* view = uncheckedDowncast<JSC::JSArrayBufferView>(distinguishingArg.asCell());
            void* data = view->vector();
            size_t byteLength = view->byteLength();
            if (!data) [[unlikely]] {
                throwException(globalObject, throwScope, createRangeError(globalObject, "Buffer is detached"_s));
                return {};
            }
            auto* uint8Array = createBuffer(lexicalGlobalObject, static_cast<uint8_t*>(data), byteLength);
            RELEASE_AND_RETURN(throwScope, JSC::JSValue::encode(uint8Array));
        }
        case ArrayBufferType: {
            // This closely matches `new Uint8Array(buffer, byteOffset, length)` in JavaScriptCore's implementation.
            // See Source/JavaScriptCore/runtime/JSGenericTypedArrayViewConstructorInlines.h
            return constructBufferFromArrayBuffer(throwScope, lexicalGlobalObject, args.size(), distinguishingArg, args.at(1), args.at(2));
        }
        default: {
            break;
        }
        }
    }

    return constructBufferFromArray(throwScope, lexicalGlobalObject, distinguishingArg);
}
extern "C" bool Bun__Node__ProcessPendingDeprecation;

// DEP0005. The built-in modules, Buffer.from() among them, call the constructor too.
static NEVER_INLINE void warnIfUserCodeCallsConstructor(Zig::GlobalObject* globalObject, JSC::CallFrame* callFrame)
{
    auto& vm = globalObject->vm();
    if (vm.hasCompiledCode()) {
        globalObject->remainingBufferDeprecationChecks = 0;
        return;
    }
    globalObject->remainingBufferDeprecationChecks--;

    bool shouldWarn = false;
    JSC::StackVisitor::visit(callFrame, vm, [&](JSC::StackVisitor& visitor) {
        if (!visitor->index())
            return IterationStatus::Continue;
        auto* codeBlock = visitor->codeBlock();
        if (!codeBlock || codeBlock->unlinkedCodeBlock()->isBuiltinFunction())
            return IterationStatus::Done;
        if (Bun__Node__ProcessPendingDeprecation) {
            shouldWarn = true;
            return IterationStatus::Done;
        }
        shouldWarn = !Bun::isPathInsideNodeModules(visitor->sourceURL());
        return IterationStatus::Done;
    });
    if (!shouldWarn)
        return;
    globalObject->remainingBufferDeprecationChecks = 0;
    Bun::Process::emitWarning(globalObject,
        jsString(vm, String("Buffer() is deprecated due to security and usability issues. Please use the Buffer.alloc(), Buffer.allocUnsafe(), or Buffer.from() methods instead."_s).releaseImpl()),
        jsString(vm, String("DeprecationWarning"_s).releaseImpl()), jsString(vm, String("DEP0005"_s).releaseImpl()), jsUndefined());
}

static NEVER_INLINE JSC::EncodedJSValue createBufferAfterDeprecationCheck(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, JSValue newTarget)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    if (globalObject->remainingBufferDeprecationChecks) {
        warnIfUserCodeCallsConstructor(globalObject, callFrame);
        RETURN_IF_EXCEPTION(scope, {});
    }
    RELEASE_AND_RETURN(scope, createJSBufferFromJS(lexicalGlobalObject, newTarget, ArgList(callFrame)));
}

// Both ways end in a tail call, so that it saves no registers.
static ALWAYS_INLINE JSC::EncodedJSValue createBufferForConstructor(JSC::JSGlobalObject* lexicalGlobalObject, JSC::CallFrame* callFrame, JSValue newTarget)
{
    if (lexicalGlobalObject->classInfo() == Zig::GlobalObject::info() && !uncheckedDowncast<Zig::GlobalObject>(lexicalGlobalObject)->remainingBufferDeprecationChecks) [[likely]]
        return createJSBufferFromJS(lexicalGlobalObject, newTarget, ArgList(callFrame));
    return createBufferAfterDeprecationCheck(lexicalGlobalObject, callFrame, newTarget);
}

JSC_DEFINE_HOST_FUNCTION(callJSBuffer, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    return createBufferForConstructor(lexicalGlobalObject, callFrame, callFrame->thisValue());
}

JSC_DEFINE_HOST_FUNCTION(constructJSBuffer, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    return createBufferForConstructor(lexicalGlobalObject, callFrame, callFrame->newTarget());
}

bool JSBuffer__isBuffer(JSC::JSGlobalObject* lexicalGlobalObject, JSC::EncodedJSValue value)
{
    JSC::JSValue jsValue = JSC::JSValue::decode(value);
    if (!jsValue || !jsValue.isCell())
        return false;

    JSC::JSUint8Array* cell = dynamicDowncast<JSC::JSUint8Array>(jsValue.asCell());
    if (!cell)
        return false;

    JSValue prototype = cell->getPrototype(lexicalGlobalObject);
    return prototype.inherits<WebCore::JSBufferPrototype>();
}
