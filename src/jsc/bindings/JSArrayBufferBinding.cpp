#include "root.h"

#include "JSDOMConvertBufferSource.h"
#include "MimallocWTFMalloc.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/GenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSCellButterfly.h>
#include <JavaScriptCore/JSDataView.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/TypedArrayInlines.h>

namespace Bun {

using namespace JSC;

extern "C" uint64_t JSC__elementSize(JSC::JSType type) { return elementSize(type); }

extern "C" uint64_t JSC__JSArrayBuffer__byteLength(JSArrayBuffer* buffer) { return buffer->impl()->byteLength(); }
extern "C" uint64_t JSC__JSArrayBuffer__maxByteLength(JSArrayBuffer* buffer) { return buffer->impl()->maxByteLength().value_or(0); }
extern "C" bool JSC__JSArrayBuffer__isDetached(JSArrayBuffer* buffer) { return buffer->impl()->isDetached(); }
extern "C" bool JSC__JSArrayBuffer__isShared(JSArrayBuffer* buffer) { return buffer->impl()->isShared(); }
extern "C" bool JSC__JSArrayBuffer__isResizableOrGrowableShared(JSArrayBuffer* buffer) { return buffer->impl()->isResizableOrGrowableShared(); }
extern "C" bool JSC__JSArrayBuffer__isWasmMemory(JSArrayBuffer* buffer) { return buffer->impl()->isWasmMemory(); }

extern "C" uint64_t JSC__JSArrayBufferView__byteOffsetRaw(JSArrayBufferView* view) { return view->byteOffsetRaw(); }
extern "C" uint64_t JSC__JSArrayBufferView__byteLengthRaw(JSArrayBufferView* view) { return view->byteLengthRaw(); }
extern "C" bool JSC__JSArrayBufferView__isDetached(JSArrayBufferView* view) { return view->isDetached(); }
extern "C" bool JSC__JSArrayBufferView__isShared(JSArrayBufferView* view) { return view->isShared(); }
extern "C" bool JSC__JSArrayBufferView__isResizableOrGrowableShared(JSArrayBufferView* view) { return view->isResizableOrGrowableShared(); }
extern "C" bool JSC__JSArrayBufferView__isOutOfBounds(JSArrayBufferView* view) { return view->isOutOfBounds(); }
extern "C" bool JSC__JSArrayBufferView__isAutoLength(JSArrayBufferView* view) { return view->isAutoLength(); }
extern "C" bool JSC__JSArrayBufferView__hasArrayBuffer(JSArrayBufferView* view) { return view->hasArrayBuffer(); }
extern "C" bool JSC__JSArrayBufferView__isFastTypedArray(JSArrayBufferView* view) { return view->mode() == FastTypedArray; }
extern "C" JSArrayBuffer* JSC__JSArrayBufferView__buffer(JSArrayBufferView* view, JSGlobalObject* globalObject) { return view->possiblySharedJSBuffer(globalObject); }

// Only call this for an `outCellToRoot` of `Bun__JSArray__collectBufferSpans`.
extern "C" void Bun__unpinBufferSpans(EncodedJSValue v)
{
    JSCell* cell = JSValue::decode(v).asCell();
    if (cell->type() != JSCellButterflyType)
        return static_cast<JSArrayBufferView*>(cell)->unpinStorage();
    auto* butterfly = static_cast<JSCellButterfly*>(cell);
    for (unsigned i = 0; i < butterfly->length(); i++)
        static_cast<JSArrayBufferView*>(butterfly->get(i).asCell())->unpinStorage();
}

static std::span<const uint8_t> contentsOf(JSObject* bufferOrView)
{
    if (auto* view = dynamicDowncast<JSArrayBufferView>(bufferOrView))
        return view->span();
    return uncheckedDowncast<JSArrayBuffer>(bufferOrView)->impl()->span();
}

extern "C" void JSC__BufferSource__contents(JSObject* bufferOrView, FfiSlice<uint8_t>& contents)
{
    auto all = contentsOf(bufferOrView);
    contents = { all.data(), all.size() };
}

extern "C" void* JSC__JSArrayBufferView__bytes(JSArrayBufferView* view, size_t& length)
{
    length = view->byteLength();
    return view->vector();
}

// Returns how many it wrote. Another thread can write to the source meanwhile.
extern "C" size_t JSC__BufferSource__copyBytes(JSObject* bufferOrView, uint8_t* destination, size_t capacity)
{
    auto source = contentsOf(bufferOrView);
    source = source.first(std::min(capacity, source.size()));
    if (!source.empty())
        memcpySpan(std::span { destination, capacity }, source);
    return source.size();
}

extern "C" ArrayBufferContents* JSC__BufferSource__tryCopyContents(JSObject* bufferOrView)
{
    auto contents = ArrayBufferContents::fromSpan(contentsOf(bufferOrView));
    return contents ? new ArrayBufferContents(WTF::move(*contents)) : nullptr;
}

extern "C" ArrayBufferContents* JSC__JSArrayBuffer__tryShareContents(JSArrayBuffer* buffer)
{
    ArrayBufferContents contents;
    if (!Options::alwaysUseSharedArrayBuffer() || !buffer->impl()->shareWith(contents))
        return nullptr;
    return new ArrayBufferContents(WTF::move(contents));
}

extern "C" size_t JSC__ArrayBufferContents__byteLength(const ArrayBufferContents& contents) { return contents.sizeInBytes(); }
extern "C" void JSC__ArrayBufferContents__delete(ArrayBufferContents* contents) { delete contents; }

static EncodedJSValue wrap(JSGlobalObject* globalObject, RefPtr<ArrayBuffer>&& buffer)
{
    Structure* structure = buffer ? globalObject->arrayBufferStructure(buffer->sharingMode()) : nullptr;
    return structure ? JSValue::encode(JSArrayBuffer::create(globalObject->vm(), structure, WTF::move(buffer))) : EncodedJSValue {};
}

extern "C" ArrayBufferContents* JSC__JSArrayBuffer__tryTransferContents(JSArrayBuffer* buffer, JSGlobalObject* globalObject)
{
    ArrayBuffer& source = *buffer->impl();
    if (source.isShared())
        return nullptr;
    ArrayBufferContents contents;
    return source.transferTo(globalObject->vm(), contents) ? new ArrayBufferContents(WTF::move(contents)) : nullptr;
}

static RefPtr<ArrayBuffer> tryAdopt(ArrayBufferContents* contents) { return ArrayBuffer::tryCreateFromContents(WTF::move(*std::unique_ptr<ArrayBufferContents>(contents))); }

extern "C" EncodedJSValue JSC__JSArrayBuffer__tryCreate(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& contents) { return wrap(globalObject, ArrayBuffer::tryCreate(contents.span())); }
extern "C" EncodedJSValue JSC__JSArrayBuffer__tryCopy(JSArrayBuffer* source, JSGlobalObject* globalObject) { return wrap(globalObject, ArrayBuffer::tryCreate(*source->impl())); }
extern "C" EncodedJSValue JSC__JSArrayBuffer__tryAdopt(JSGlobalObject* globalObject, ArrayBufferContents* contents) { return wrap(globalObject, tryAdopt(contents)); }

// Null is the data of a detached buffer, so an empty one has a byte.
extern "C" void* JSC__ArrayBuffer__tryAllocateData(size_t length) { return length <= MAX_ARRAY_BUFFER_SIZE ? Gigacage::tryMalloc(Gigacage::Primitive, std::max<size_t>(length, 1)) : nullptr; }
extern "C" void JSC__ArrayBuffer__freeData(void* data) { Gigacage::free(Gigacage::Primitive, data); }
extern "C" EncodedJSValue JSC__JSArrayBuffer__tryAdoptData(JSGlobalObject* globalObject, const uint8_t* data, size_t length) { return wrap(globalObject, ArrayBuffer::tryCreateFromContents({ std::span { data, length }, std::nullopt, ArrayBuffer::primitiveGigacageDestructor() })); }

// It takes over `bytes`, which are from the default allocator.
extern "C" EncodedJSValue JSC__JSArrayBuffer__adoptAsShared(Zig::GlobalObject* globalObject, const FfiSlice<uint8_t>& bytes, bool asNodeBuffer)
{
    auto buffer = ArrayBuffer::createFromBytes(bytes.span(), createSharedTask<void(void*)>([](void* data) { defaultAllocatorFree(data); }));
    buffer->makeShared();
    if (asNodeBuffer)
        return JSValue::encode(JSUint8Array::create(globalObject, globalObject->JSBufferSubclassStructure(), WTF::move(buffer), 0, bytes.len));
    return JSValue::encode(JSArrayBuffer::create(globalObject->vm(), globalObject->arrayBufferStructureWithSharingMode<ArrayBufferSharingMode::Shared>(), WTF::move(buffer)));
}

extern "C" ArrayBufferContents* JSC__ArrayBufferContents__tryClone(const ArrayBufferContents& source)
{
    if (source.isShared()) {
        auto* contents = new ArrayBufferContents;
        source.shareWith(*contents);
        return contents;
    }
    auto contents = ArrayBufferContents::fromSpan(source.span());
    return contents ? new ArrayBufferContents(WTF::move(*contents)) : nullptr;
}

extern "C" EncodedJSValue JSC__JSArrayBuffer__tryCreateResizable(JSGlobalObject* globalObject, const FfiSlice<uint8_t>& contents, uint64_t maxByteLength)
{
    auto buffer = ArrayBuffer::tryCreate(contents.len, 1, maxByteLength, ArrayBufferContents::InitializationPolicy::ZeroInitialize, &globalObject->vm());
    if (buffer)
        memcpySpan(buffer->mutableSpan(), contents.span());
    return wrap(globalObject, WTF::move(buffer));
}

// `null` if that is no part of the buffer.
static EncodedJSValue createView(JSGlobalObject* globalObject, JSC::JSType type, Ref<ArrayBuffer>&& buffer, uint64_t byteOffset, const uint64_t* lengthOrNull)
{
    auto length = lengthOrNull ? std::optional<size_t> { *lengthOrNull } : std::nullopt;
    RELEASE_ASSERT(isTypedArrayTypeIncludingDataView(type) && (length || buffer->isResizableOrGrowableShared()));
    size_t limit = buffer->isResizableNonShared() ? *buffer->maxByteLength() : buffer->byteLength();
    if (type != DataViewType && !ArrayBufferView::verifySubRangeLength(limit, byteOffset, length.value_or(0), elementSize(type)))
        return JSValue::encode(jsNull());
    switch (type) {
#define CASE(name)        \
    case name##ArrayType: \
        return JSValue::encode(WebCore::toJS(globalObject, globalObject, name##Array::wrappedAs(WTF::move(buffer), byteOffset, length).get()));
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(CASE)
#undef CASE
    default:
        return JSValue::encode(WebCore::toJS(globalObject, globalObject, DataView::wrappedAs(WTF::move(buffer), byteOffset, length).get()));
    }
}

extern "C" EncodedJSValue JSC__JSArrayBufferView__create(JSGlobalObject* globalObject, JSC::JSType type, JSArrayBuffer* buffer, uint64_t byteOffset, const uint64_t* length)
{
    return createView(globalObject, type, *buffer->impl(), byteOffset, length);
}

extern "C" EncodedJSValue JSC__JSArrayBufferView__createOfContents(JSGlobalObject* globalObject, JSC::JSType type, ArrayBufferContents* contents, uint64_t byteOffset, uint64_t length)
{
    auto buffer = tryAdopt(contents);
    if (!buffer) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    return createView(globalObject, type, buffer.releaseNonNull(), byteOffset, &length);
}

template<typename Source>
static EncodedJSValue createTypedArray(JSGlobalObject* globalObject, JSC::JSType type, const Source& source)
{
    RELEASE_ASSERT(isTypedArrayType(type));
    Structure* structure = globalObject->typedArrayStructure(typedArrayType(type), false);
    size_t length = source().size() / elementSize(type);
    JSArrayBufferView* view = nullptr;
    switch (type) {
#define CASE(name)                                                                    \
    case name##ArrayType:                                                             \
        view = JS##name##Array::createUninitialized(globalObject, structure, length); \
        break;
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(CASE)
#undef CASE
    default:
        break;
    }
    if (view && length) [[likely]]
        memcpySpan(std::span { static_cast<uint8_t*>(view->vector()), view->byteLengthRaw() }, source().first(view->byteLengthRaw()));
    return JSValue::encode(view);
}

extern "C" EncodedJSValue JSC__JSTypedArray__createFromBytes(JSGlobalObject* globalObject, JSC::JSType type, const FfiSlice<uint8_t>& contents)
{
    return createTypedArray(globalObject, type, [&] { return contents.span(); });
}

extern "C" EncodedJSValue JSC__JSTypedArray__copy(JSArrayBufferView* source, JSGlobalObject* globalObject)
{
    RELEASE_ASSERT(!source->isResizableOrGrowableShared());
    return createTypedArray(globalObject, source->type(), [&] { return std::as_const(*source).span(); });
}

extern "C" ArrayBuffer* JSC__ArrayBuffer__createUndetachable(JSGlobalObject* globalObject, size_t length)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto buffer = ArrayBuffer::tryCreate(length, 1);
    if (!buffer) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    buffer->pinAndLock();
    return buffer.leakRef();
}

extern "C" EncodedJSValue JSC__ArrayBuffer__toJS(ArrayBuffer* buffer, JSGlobalObject* globalObject)
{
    return JSValue::encode(WebCore::toJS(globalObject, globalObject, *buffer));
}

}
