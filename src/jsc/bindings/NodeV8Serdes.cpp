// The wire format of V8's src/objects/value-serializer.cc, with the classes of Node's src/node_serdes.cc.
#include "root.h"
#include "NodeV8Serdes.h"

#include "BunClientData.h"
#include "ErrorCode.h"
#include "GeneratedBlob.h"
#include "GeneratedBlockList.h"
#include "GeneratedDOMURL.h"
#include "GeneratedEventTarget.h"
#include "GeneratedFetchHeaders.h"
#include "GeneratedHistogram.h"
#include "GeneratedSubtleCrypto.h"
#include "JSBuffer.h"
#include "JSEnvironmentVariableMap.h"
#include "JSKeyObject.h"
#include "GeneratedDOMException.h"
#include "JSDOMExceptionHandling.h"
#include "GeneratedMessagePort.h"
#include "JSX509Certificate.h"
#include "NodeCommandLine.h"
#include "ObjectBindings.h"
#include "StructuredCloneBinding.h"
#include "ZigGlobalObject.h"
#include "helpers.h"
#include "napi.h"

#if ENABLE(AOT)
#include <JavaScriptCore/AOTPropertyWalk.h>
#endif
#include <JavaScriptCore/BigIntObject.h>
#include <JavaScriptCore/BooleanObject.h>
#include <JavaScriptCore/DateInstance.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/JSArrayBufferViewInlines.h>
#include <JavaScriptCore/JSBigInt.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSDataView.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSSetInlines.h>
#include <JavaScriptCore/JSSetIterator.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/LazyClassStructureInlines.h>
#include <JavaScriptCore/NumberObject.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ObjectPrototype.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/StringObject.h>
#include <JavaScriptCore/V8ErrorMessages.h>
#include <JavaScriptCore/YarrFlags.h>
#include <wtf/MallocSpan.h>
#include <wtf/Scope.h>
#include <wtf/SetForScope.h>

namespace Bun {

using namespace JSC;

namespace V8Serdes {

static constexpr uint32_t latestVersion = 15;
static constexpr uint32_t oldestVersion = 13;

enum class Tag : uint8_t {
    Version = 0xff,
    Padding = 0,
    VerifyObjectCount = '?',
    TheHole = '-',
    Undefined = '_',
    Null = '0',
    True = 'T',
    False = 'F',
    Int32 = 'I',
    Uint32 = 'U',
    Double = 'N',
    BigInt = 'Z',
    Utf8String = 'S',
    OneByteString = '"',
    TwoByteString = 'c',
    ObjectReference = '^',
    BeginObject = 'o',
    EndObject = '{',
    BeginSparseArray = 'a',
    EndSparseArray = '@',
    BeginDenseArray = 'A',
    EndDenseArray = '$',
    Date = 'D',
    TrueObject = 'y',
    FalseObject = 'x',
    NumberObject = 'n',
    BigIntObject = 'z',
    StringObject = 's',
    RegExp = 'R',
    BeginMap = ';',
    EndMap = ':',
    BeginSet = '\'',
    EndSet = ',',
    ArrayBuffer = 'B',
    ImmutableArrayBuffer = 'C',
    ResizableArrayBuffer = '~',
    ArrayBufferTransfer = 't',
    ArrayBufferView = 'V',
    SharedArrayBuffer = 'u',
    HostObject = '\\',
    Error = 'r',
};

enum ErrorTag : uint8_t {
    Message = 'm',
    Cause = 'c',
    Stack = 's',
    End = '.',
};

enum ViewFlag : uint32_t {
    IsLengthTracking = 1,
    IsBackedByResizable = 2,
};

// https://github.com/nodejs/node/blob/v26.12.1/src/node_ipc_serdes.cc
enum ChannelTag : uint32_t {
    View = 0,
    NotView = 1,
    // Bun's structured clone format, prefixed with its length. Far from the numbers that Node.js would use next.
    BunClone = 'B',
};

struct ViewKind {
    uint8_t tag;
    TypedArrayType type;
};

// In the order of arrayBufferViewTypeToIndex() in Node's lib/v8.js.
static constexpr std::array<ViewKind, 14> viewKinds { {
    { 'b', TypeInt8 },
    { 'B', TypeUint8 },
    { 'C', TypeUint8Clamped },
    { 'w', TypeInt16 },
    { 'W', TypeUint16 },
    { 'd', TypeInt32 },
    { 'D', TypeUint32 },
    { 'f', TypeFloat32 },
    { 'F', TypeFloat64 },
    { '?', TypeDataView },
    { 'B', TypeUint8 },
    { 'q', TypeBigInt64 },
    { 'Q', TypeBigUint64 },
    { 'h', TypeFloat16 },
} };
static constexpr uint32_t bufferKindIndex = 10;

static uint32_t viewKindIndex(JSArrayBufferView* view)
{
    return std::ranges::find(viewKinds, typedArrayType(view->type()), &ViewKind::type) - viewKinds.begin();
}

struct ErrorKind {
    uint8_t tag;
    ErrorType type;
    ASCIILiteral name;
};

static constexpr std::array<ErrorKind, 6> errorKinds { {
    { 'E', ErrorType::EvalError, "EvalError"_s },
    { 'R', ErrorType::RangeError, "RangeError"_s },
    { 'F', ErrorType::ReferenceError, "ReferenceError"_s },
    { 'S', ErrorType::SyntaxError, "SyntaxError"_s },
    { 'T', ErrorType::TypeError, "TypeError"_s },
    { 'U', ErrorType::URIError, "URIError"_s },
} };

static constexpr std::array<std::pair<Yarr::Flags, uint32_t>, 8> regExpFlags { {
    { Yarr::Flags::Global, 1 << 0 },
    { Yarr::Flags::IgnoreCase, 1 << 1 },
    { Yarr::Flags::Multiline, 1 << 2 },
    { Yarr::Flags::Sticky, 1 << 3 },
    { Yarr::Flags::Unicode, 1 << 4 },
    { Yarr::Flags::DotAll, 1 << 5 },
    { Yarr::Flags::HasIndices, 1 << 7 },
    { Yarr::Flags::UnicodeSets, 1 << 8 },
} };

// Who handles the objects that the format leaves to the host.
enum class Host : uint8_t {
    Methods,
    Default,
    Channel,
    BunChannel,
};

static bool isChannel(Host host) { return host == Host::Channel || host == Host::BunChannel; }

static std::span<const uint8_t> viewByteSpan(JSArrayBufferView* view)
{
    if (view->isOutOfBounds())
        return {};
    return { static_cast<const uint8_t*>(view->vector()), view->byteLength() };
}

static JSValue callMethodIfPresent(JSGlobalObject* globalObject, JSObject* object, ASCIILiteral name, JSValue argument = {})
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue method = object->get(globalObject, Identifier::fromString(vm, name));
    RETURN_IF_EXCEPTION(scope, {});
    auto callData = getCallData(method);
    if (callData.type == CallData::Type::None)
        return {};
    MarkedArgumentBuffer arguments;
    if (argument)
        arguments.append(argument);
    RELEASE_AND_RETURN(scope, call(globalObject, method, callData, object, arguments));
}

class JSV8Serializer final : public JSDestructibleObject {
public:
    using Base = JSDestructibleObject;
    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        if constexpr (mode == SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<JSV8Serializer, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForJSV8Serializer, m_subspaceForJSV8Serializer));
    }

    static JSV8Serializer* create(VM& vm, Structure* structure, Host host)
    {
        auto* serializer = new (NotNull, allocateCell<JSV8Serializer>(vm)) JSV8Serializer(vm, structure, host);
        serializer->finishCreation(vm);
        return serializer;
    }

    static void destroy(JSCell* cell) { static_cast<JSV8Serializer*>(cell)->~JSV8Serializer(); }
    ~JSV8Serializer() { freeData(); }

    void writeHeader()
    {
        write(Tag::Version);
        writeVarint(latestVersion);
    }

    template<typename T> ALWAYS_INLINE void writeVarint(T value)
    {
        static_assert(std::is_unsigned_v<T>);
        constexpr size_t maxLength = sizeof(T) * 8 / 7 + 1;
        uint8_t* next = reserve(maxLength);
        if (!next) [[unlikely]]
            return;
        uint8_t* end = next + maxLength;
        for (; value > 0x7f; value >>= 7)
            *next++ = static_cast<uint8_t>(value) | 0x80;
        *next++ = static_cast<uint8_t>(value);
        m_size -= end - next;
    }

    void writeDouble(double value) { writeBytes(asByteSpan(value)); }

    ALWAYS_INLINE void writeBytes(std::span<const uint8_t> bytes)
    {
        if (uint8_t* target = reserve(bytes.size())) [[likely]]
            memcpySpan(std::span { target, bytes.size() }, bytes);
    }

    void writeValue(JSGlobalObject*, JSValue);
    void writeUncloneableObject(JSGlobalObject*, JSObject*);
    void writeViewAsHostObject(JSGlobalObject*, JSValue);
    void transferArrayBuffer(VM&, JSArrayBuffer*, uint32_t id);
    void setViewsAreHostObjects(bool value) { m_viewsAreHostObjects = value; }
    void throwIfOutOfMemory(JSGlobalObject*);
    JSValue releaseBuffer(JSGlobalObject*);
    std::span<uint8_t> written() { return { m_data, m_size }; }
    bool holdsSecret() const { return m_holdsSecret; }
    void releaseMemory();

private:
    JSV8Serializer(VM& vm, Structure* structure, Host host)
        : Base(vm, structure)
        , m_host(host)
        , m_viewsAreHostObjects(host != Host::Methods)
    {
    }

    ALWAYS_INLINE uint8_t* reserve(size_t length)
    {
        if (length >= m_capacity - m_size && !grow(length)) [[unlikely]]
            return nullptr;
        return m_data + std::exchange(m_size, m_size + length);
    }

    ALWAYS_INLINE void write(uint8_t byte)
    {
        if (uint8_t* target = reserve(1)) [[likely]]
            *target = byte;
    }

    ALWAYS_INLINE void write(Tag tag) { write(static_cast<uint8_t>(tag)); }

    bool grow(size_t length);
    void freeData();
    std::optional<uint32_t> findOrAssignId(VM&, JSObject*);
    void writeNumber(double);
    void writeInt32(int32_t);
    void writeBigInt(JSValue);
    void writeString(StringView);
    void writeString(JSGlobalObject*, JSString*);
    void writeObject(JSGlobalObject*, JSObject*);
    void writePlainObject(JSGlobalObject*, JSObject*);
    uint32_t writeProperties(JSGlobalObject*, JSObject*, bool includesIndices);
    uint32_t writePropertiesByName(JSGlobalObject*, JSObject*, bool includesIndices);
    bool writeProperty(JSGlobalObject*, JSObject*, UniquedStringImpl*);
    void writeArray(JSGlobalObject*, JSArray*);
    void writeCollection(JSGlobalObject*, JSObject*);
    void writeArrayBuffer(JSGlobalObject*, JSArrayBuffer*);
    void writeView(JSGlobalObject*, JSArrayBufferView*);
    void writeError(JSGlobalObject*, JSObject*);
    void writeBunClone(JSGlobalObject*, JSObject*);
    void writeOtherObject(JSGlobalObject*, JSObject*);
    void writeHostObject(JSGlobalObject*, JSObject*);
    void throwDataCloneError(JSGlobalObject*, const String& message);
    void throwUncloneable(JSGlobalObject*, JSValue);

    uint8_t* m_data { nullptr };
    size_t m_size { 0 };
    size_t m_capacity { 0 };
    // Both are read by the collector, under cellLock().
    HashMap<JSObject*, uint32_t> m_ids;
    HashMap<JSArrayBuffer*, uint32_t> m_transfers;
    Host m_host;
    bool m_viewsAreHostObjects;
    // If so, m_data is never reallocated or handed over, and is zeroed before it is freed.
    bool m_holdsSecret { false };
    bool m_isOutOfMemory { false };
};

const ClassInfo JSV8Serializer::s_info = { "Serializer"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSV8Serializer) };

template<typename Visitor>
void JSV8Serializer::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSV8Serializer>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    Locker locker { thisObject->cellLock() };
    for (auto* object : thisObject->m_ids.keys())
        visitor.appendUnbarriered(object);
    for (auto* buffer : thisObject->m_transfers.keys())
        visitor.appendUnbarriered(buffer);
}

DEFINE_VISIT_CHILDREN(JSV8Serializer);

NEVER_INLINE bool JSV8Serializer::grow(size_t length)
{
    if (m_isOutOfMemory || length > Buffer::kMaxLength - m_size) {
        m_isOutOfMemory = true;
        return false;
    }
    size_t capacity = std::max(m_size + length, m_capacity * 2) + 64;
    uint8_t* data = nullptr;
    if (!WTF::tryFastRealloc(m_holdsSecret ? nullptr : m_data, capacity).getValue(data)) {
        m_isOutOfMemory = true;
        return false;
    }
    if (m_holdsSecret) {
        memcpySpan(std::span { data, capacity }, written());
        freeData();
    }
    m_data = data;
    m_capacity = capacity;
    return true;
}

void JSV8Serializer::freeData()
{
    if (m_holdsSecret && m_data)
        WTF::secureZeroSpan(written());
    fastFree(std::exchange(m_data, nullptr));
}

void JSV8Serializer::throwIfOutOfMemory(JSGlobalObject* globalObject)
{
    if (std::exchange(m_isOutOfMemory, false)) [[unlikely]]
        throwDataCloneError(globalObject, "Data cannot be cloned, out of memory."_s);
}

JSValue JSV8Serializer::releaseBuffer(JSGlobalObject* globalObject)
{
    if (m_holdsSecret)
        return WebCore::createBuffer(globalObject, m_data, m_size);
    size_t size = std::exchange(m_size, 0);
    if (size <= JSArrayBufferView::fastSizeLimit)
        return WebCore::createBuffer(globalObject, m_data, size);
    m_capacity = 0;
    auto* data = static_cast<uint8_t*>(fastRealloc(std::exchange(m_data, nullptr), size));
    return WebCore::createBuffer(globalObject, ArrayBuffer::createFromBytes({ data, size }, createSharedTask<void(void*)>([](void* data) { fastFree(data); })));
}

void JSV8Serializer::releaseMemory()
{
    freeData();
    m_size = m_capacity = 0;
    Locker locker { cellLock() };
    m_ids.clear();
}

ALWAYS_INLINE std::optional<uint32_t> JSV8Serializer::findOrAssignId(VM& vm, JSObject* object)
{
    {
        Locker locker { cellLock() };
        auto result = m_ids.add(object, m_ids.size());
        if (!result.isNewEntry)
            return result.iterator->value;
    }
    vm.writeBarrier(this, object);
    return std::nullopt;
}

void JSV8Serializer::transferArrayBuffer(VM& vm, JSArrayBuffer* buffer, uint32_t id)
{
    {
        Locker locker { cellLock() };
        m_transfers.set(buffer, id);
    }
    vm.writeBarrier(this, buffer);
}

__attribute__((minsize)) void JSV8Serializer::throwDataCloneError(JSGlobalObject* globalObject, const String& message)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue error;
    if (m_host == Host::Methods) {
        error = callMethodIfPresent(globalObject, this, "_getDataCloneError"_s, jsString(vm, message.impl()));
        RETURN_IF_EXCEPTION(scope, );
    }
    throwException(globalObject, scope, error ? error : createError(globalObject, message.impl()));
}

__attribute__((minsize)) static String uncloneableValueMessage(JSGlobalObject* globalObject, JSValue value)
{
    String message = tryMakeString(describeAsV8(globalObject, value), " could not be cloned."_s);
    return message.isNull() ? "Data cannot be cloned, out of memory."_s : message;
}

__attribute__((minsize)) NEVER_INLINE void JSV8Serializer::throwUncloneable(JSGlobalObject* globalObject, JSValue value)
{
    throwDataCloneError(globalObject, uncloneableValueMessage(globalObject, value));
}

ALWAYS_INLINE void JSV8Serializer::writeInt32(int32_t value)
{
    write(Tag::Int32);
    writeVarint((static_cast<uint32_t>(value) << 1) ^ static_cast<uint32_t>(value >> 31));
}

void JSV8Serializer::writeNumber(double value)
{
    if (auto integer = tryConvertToStrictInt32(value))
        return writeInt32(*integer);
    write(Tag::Double);
    writeDouble(value);
}

void JSV8Serializer::writeBigInt(JSValue value)
{
    static_assert(sizeof(JSBigInt::Digit) == sizeof(uint64_t));
    auto* bigInt = value.asHeapBigInt();
    writeVarint(static_cast<uint32_t>(bigInt->length() * sizeof(uint64_t)) << 1 | bigInt->sign());
    for (unsigned i = 0; i < bigInt->length(); i++) {
        uint64_t digit = bigInt->digit(i);
        writeBytes(asByteSpan(digit));
    }
}

void JSV8Serializer::writeString(StringView string)
{
    if (string.is8Bit()) [[likely]] {
        write(Tag::OneByteString);
        writeVarint(string.length());
        return writeBytes(asByteSpan(string.span8()));
    }
    if (WTF::charactersAreAllLatin1(string.span16())) {
        write(Tag::OneByteString);
        writeVarint(string.length());
        if (uint8_t* target = reserve(string.length()))
            StringImpl::copyCharacters(byteCast<Latin1Character>(std::span { target, string.length() }), string.span16());
        return;
    }
    uint32_t byteLength = string.length() * sizeof(char16_t);
    size_t varintLength = (std::bit_width(byteLength) + 6) / 7;
    if ((m_size + 1 + varintLength) & 1)
        write(Tag::Padding);
    write(Tag::TwoByteString);
    writeVarint(byteLength);
    writeBytes(asByteSpan(string.span16()));
}

void JSV8Serializer::writeString(JSGlobalObject* globalObject, JSString* string)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto view = string->view(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    writeString(view);
}

void JSV8Serializer::writeValue(JSGlobalObject* globalObject, JSValue value)
{
    if (value.isInt32())
        return writeInt32(value.asInt32());
    if (value.isDouble())
        return writeNumber(value.asDouble());
    if (value.isBoolean())
        return write(value.isTrue() ? Tag::True : Tag::False);
    if (value.isUndefinedOrNull())
        return write(value.isNull() ? Tag::Null : Tag::Undefined);
    if (value.isString())
        return writeString(globalObject, asString(value));
    if (value.isObject())
        return writeObject(globalObject, asObject(value));
    if (!value.isBigInt())
        return throwUncloneable(globalObject, value);
    write(Tag::BigInt);
    writeBigInt(value);
}

void JSV8Serializer::writeObject(JSGlobalObject* globalObject, JSObject* object)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurse()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return;
    }

    JSC::JSType type = object->type();
    if ((object->structure()->hasNonEnumerableProperties() || type == CompiledObjectType) && type != ArrayBufferType && !isTypedArrayTypeIncludingDataView(type)
        && object->getDirect(vm, WebCore::builtinNames(vm).isUncloneablePrivateName())) [[unlikely]]
        RELEASE_AND_RETURN(scope, writeUncloneableObject(globalObject, object));
    if (isTypedArrayTypeIncludingDataView(type) && !m_viewsAreHostObjects && !m_ids.contains(object)) {
        auto* buffer = uncheckedDowncast<JSArrayBufferView>(object)->possiblySharedJSBuffer(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        writeObject(globalObject, buffer);
        RETURN_IF_EXCEPTION(scope, );
    }

    if (auto id = findOrAssignId(vm, object)) {
        write(Tag::ObjectReference);
        return writeVarint(*id);
    }

    scope.release();
    switch (type) {
    case FinalObjectType:
    case CompiledObjectType:
        return writePlainObject(globalObject, object);
    case ArrayType:
    case DerivedArrayType:
        return writeArray(globalObject, uncheckedDowncast<JSArray>(object));
    case JSMapType:
    case JSSetType:
        return writeCollection(globalObject, object);
    case ArrayBufferType:
        return writeArrayBuffer(globalObject, uncheckedDowncast<JSArrayBuffer>(object));
    case ErrorInstanceType:
        if (m_host == Host::BunChannel && object->inherits<Bindgen::Generated::JSDOMException>())
            return writeBunClone(globalObject, object);
        return writeError(globalObject, object);
    default:
        if (isTypedArrayTypeIncludingDataView(type))
            return m_viewsAreHostObjects ? writeHostObject(globalObject, object) : writeView(globalObject, uncheckedDowncast<JSArrayBufferView>(object));
        return writeOtherObject(globalObject, object);
    }
}

void JSV8Serializer::writePlainObject(JSGlobalObject* globalObject, JSObject* object)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    write(Tag::BeginObject);
    uint32_t count = writeProperties(globalObject, object, true);
    RETURN_IF_EXCEPTION(scope, );
    write(Tag::EndObject);
    writeVarint(count);
}

// False if the object has lost it meanwhile.
NEVER_INLINE bool JSV8Serializer::writeProperty(JSGlobalObject* globalObject, JSObject* object, UniquedStringImpl* key)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    PropertySlot slot(object, PropertySlot::InternalMethodType::Get);
    bool hasProperty = object->methodTable()->getOwnPropertySlot(object, globalObject, key, slot);
    RETURN_IF_EXCEPTION(scope, false);
    if (!hasProperty)
        return false;
    JSValue value = slot.getValue(globalObject, key);
    RETURN_IF_EXCEPTION(scope, false);
    if (auto index = parseIndex(*key))
        writeNumber(*index);
    else
        writeString(StringView(*key));
    scope.release();
    writeValue(globalObject, value);
    return true;
}

ALWAYS_INLINE uint32_t JSV8Serializer::writeProperties(JSGlobalObject* globalObject, JSObject* object, bool includesIndices)
{
    Structure* structure = object->structure();
    if (object->type() != FinalObjectType || structure->isDictionary() || !structure->canPerformFastPropertyEnumeration()) [[unlikely]]
        return writePropertiesByName(globalObject, object, includesIndices);

    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    Vector<std::pair<RefPtr<UniquedStringImpl>, PropertyOffset>, 8> properties;
    structure->forEachProperty(vm, [&](const PropertyTableEntry& entry) {
        if (!(entry.attributes() & PropertyAttribute::DontEnum) && !entry.key()->isSymbol())
            properties.append({ entry.key(), entry.offset() });
        return true;
    });
    uint32_t count = 0;
    for (auto& [key, offset] : properties) {
        if (object->structure() == structure) [[likely]] {
            writeString(StringView(*key));
            writeValue(globalObject, object->getDirect(offset));
            count++;
        } else
            count += writeProperty(globalObject, object, key.get());
        RETURN_IF_EXCEPTION(scope, 0);
    }
    ensureStillAliveHere(structure);
    return count;
}

NEVER_INLINE uint32_t JSV8Serializer::writePropertiesByName(JSGlobalObject* globalObject, JSObject* object, bool includesIndices)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    PropertyNameArrayBuilder names(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    if (includesIndices)
        object->methodTable()->getOwnPropertyNames(object, globalObject, names, DontEnumPropertiesMode::Exclude);
    else
        object->getOwnNonIndexPropertyNames(globalObject, names, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, 0);
    uint32_t count = 0;
    for (auto& name : names) {
        count += writeProperty(globalObject, object, name.impl());
        RETURN_IF_EXCEPTION(scope, 0);
    }
    return count;
}

void JSV8Serializer::writeArray(JSGlobalObject* globalObject, JSArray* array)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    uint32_t length = array->length();

    bool isDense = !array->vectorElementAttributes();
    for (uint32_t i = 0; isDense && i < length; i++)
        isDense = array->canGetIndexQuickly(i);

    write(isDense ? Tag::BeginDenseArray : Tag::BeginSparseArray);
    writeVarint(length);
    for (uint32_t i = 0; isDense && i < length; i++) {
        JSValue element = array->tryGetIndexQuickly(i);
        if (!element) [[unlikely]] {
            bool hasElement = array->hasOwnProperty(globalObject, i);
            RETURN_IF_EXCEPTION(scope, );
            if (!hasElement) {
                write(Tag::TheHole);
                continue;
            }
            element = array->get(globalObject, i);
            RETURN_IF_EXCEPTION(scope, );
        }
        writeValue(globalObject, element);
        RETURN_IF_EXCEPTION(scope, );
    }

    uint32_t count = 0;
    if (!isDense || array->type() != ArrayType || array->structure()->maxOffset() != invalidOffset) {
        count = writePropertiesByName(globalObject, array, !isDense);
        RETURN_IF_EXCEPTION(scope, );
    }
    write(isDense ? Tag::EndDenseArray : Tag::EndSparseArray);
    writeVarint(count);
    writeVarint(length);
}

NEVER_INLINE void JSV8Serializer::writeCollection(JSGlobalObject* globalObject, JSObject* object)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool isMap = object->type() == JSMapType;

    MarkedArgumentBuffer entries;
    JSValue key, value;
    if (isMap) {
        auto* iterator = JSMapIterator::create(vm, globalObject->mapIteratorStructure(), uncheckedDowncast<JSMap>(object), IterationKind::Entries);
        while (iterator->nextKeyValue(globalObject, key, value)) {
            entries.append(key);
            entries.append(value);
        }
    } else {
        auto* iterator = JSSetIterator::create(vm, globalObject->setIteratorStructure(), uncheckedDowncast<JSSet>(object), IterationKind::Keys);
        while (iterator->next(globalObject, key))
            entries.append(key);
    }
    if (entries.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return;
    }

    write(isMap ? Tag::BeginMap : Tag::BeginSet);
    for (size_t i = 0; i < entries.size(); i++) {
        writeValue(globalObject, entries.at(i));
        RETURN_IF_EXCEPTION(scope, );
    }
    write(isMap ? Tag::EndMap : Tag::EndSet);
    writeVarint(static_cast<uint32_t>(entries.size()));
}

NEVER_INLINE void JSV8Serializer::writeArrayBuffer(JSGlobalObject* globalObject, JSArrayBuffer* object)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    ArrayBuffer* buffer = object->impl();
    if (buffer->isShared() && !isChannel(m_host)) {
        JSValue id;
        if (m_host == Host::Methods) {
            id = callMethodIfPresent(globalObject, this, "_getSharedArrayBufferId"_s, object);
            RETURN_IF_EXCEPTION(scope, );
        }
        if (!id) {
            throwException(globalObject, scope, createError(globalObject, uncloneableValueMessage(globalObject, object).impl()));
            return;
        }
        uint32_t number = id.toUInt32(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        write(Tag::SharedArrayBuffer);
        return writeVarint(number);
    }
    if (auto transfer = m_transfers.getOptional(object)) {
        write(Tag::ArrayBufferTransfer);
        return writeVarint(*transfer);
    }
    scope.release();
    if (buffer->isDetached())
        return throwDataCloneError(globalObject, "An ArrayBuffer is detached and could not be cloned."_s);
    auto bytes = buffer->span();
    auto maxByteLength = buffer->isShared() ? std::nullopt : buffer->maxByteLength();
    if (maxByteLength.value_or(bytes.size()) > std::numeric_limits<uint32_t>::max())
        return throwUncloneable(globalObject, object);
    write(maxByteLength ? Tag::ResizableArrayBuffer : Tag::ArrayBuffer);
    writeVarint(bytes.size());
    if (maxByteLength)
        writeVarint(*maxByteLength);
    writeBytes(bytes);
}

NEVER_INLINE void JSV8Serializer::writeView(JSGlobalObject* globalObject, JSArrayBufferView* view)
{
    if (view->isOutOfBounds() || view->byteOffset() > std::numeric_limits<uint32_t>::max() || view->byteLength() > std::numeric_limits<uint32_t>::max())
        return throwUncloneable(globalObject, view);
    write(Tag::ArrayBufferView);
    write(viewKinds[viewKindIndex(view)].tag);
    writeVarint(view->byteOffset());
    writeVarint(view->isAutoLength() ? 0 : view->byteLength());
    writeVarint((view->isAutoLength() ? IsLengthTracking : 0u) | (view->isResizableNonShared() ? IsBackedByResizable : 0u));
}

NEVER_INLINE void JSV8Serializer::writeError(JSGlobalObject* globalObject, JSObject* error)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    PropertyDescriptor message;
    bool hasMessage = error->getOwnPropertyDescriptor(globalObject, JSC::Identifiers::messageAtom(), message) && message.isDataDescriptor();
    RETURN_IF_EXCEPTION(scope, );
    PropertyDescriptor cause;
    bool hasCause = error->getOwnPropertyDescriptor(globalObject, JSC::Identifiers::causeAtom(), cause) && cause.isDataDescriptor();
    RETURN_IF_EXCEPTION(scope, );

    write(Tag::Error);
    JSValue nameValue = error->get(globalObject, JSC::Identifiers::nameAtom());
    RETURN_IF_EXCEPTION(scope, );
    String name = nameValue.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, );
    for (auto& kind : errorKinds) {
        if (name == kind.name)
            write(kind.tag);
    }
    if (hasMessage) {
        String text = message.value().toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, );
        write(ErrorTag::Message);
        writeString(text);
    }
    JSValue stack = error->get(globalObject, JSC::Identifiers::stackAtom());
    RETURN_IF_EXCEPTION(scope, );
    if (stack.isString()) {
        write(ErrorTag::Stack);
        writeString(globalObject, asString(stack));
        RETURN_IF_EXCEPTION(scope, );
    }
    if (hasCause) {
        write(ErrorTag::Cause);
        writeValue(globalObject, cause.value());
        RETURN_IF_EXCEPTION(scope, );
    }
    write(ErrorTag::End);
}

// What structuredClone() takes for a plain object besides a JSFinalObject, and what it clones that the format has no tag for.
static bool isClonedAsPlainObject(JSGlobalObject* globalObject, JSObject* object)
{
    if (object->classInfo() == Zig::NapiPrototype::info() || object->classInfo() == ObjectPrototype::info() || isProcessEnv(globalObject, object))
        return true;
    using namespace Bindgen::Generated;
    if (object->inherits<JSBlob>() || object->inherits<JSBlockList>() || object->inherits<JSELDHistogram>())
        return true;
#if ENABLE(AOT)
    if (auto& vm = getVM(globalObject); vm.hasCompiledCode()) {
        AOT::PropertyWalk::materializeLazyProperties(vm, object);
        return object->classInfo() == JSFinalObject::info();
    }
#endif
    return false;
}

// Node.js has these classes in JavaScript, so V8 writes their own properties.
static bool isPlainObjectInNode(JSObject* object)
{
    using namespace Bindgen::Generated;
    return object->inherits<JSURL>() || object->inherits<JSURLSearchParams>() || object->inherits<JSHeaders>()
        || object->inherits<JSAbortController>() || object->inherits<JSEventTarget>();
}

NEVER_INLINE void JSV8Serializer::writeOtherObject(JSGlobalObject* globalObject, JSObject* object)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    switch (object->type()) {
    case JSDateType:
        write(Tag::Date);
        return writeDouble(uncheckedDowncast<DateInstance>(object)->internalNumber());
    case RegExpObjectType: {
        auto* regExp = uncheckedDowncast<RegExpObject>(object)->regExp();
        write(Tag::RegExp);
        writeString(RegExp::escapedPattern(regExp->pattern()));
        uint32_t bits = 0;
        for (auto [flag, bit] : regExpFlags)
            bits |= regExp->flags().contains(flag) ? bit : 0;
        return writeVarint(bits);
    }
    case BooleanObjectType:
        return write(uncheckedDowncast<BooleanObject>(object)->internalValue().isTrue() ? Tag::TrueObject : Tag::FalseObject);
    case NumberObjectType:
        write(Tag::NumberObject);
        return writeDouble(uncheckedDowncast<NumberObject>(object)->internalValue().asNumber());
    case StringObjectType:
    case DerivedStringObjectType:
        write(Tag::StringObject);
        RELEASE_AND_RETURN(scope, writeString(globalObject, uncheckedDowncast<StringObject>(object)->internalValue()));
    default:
        break;
    }

    if (auto* bigInt = dynamicDowncast<BigIntObject>(object)) {
        write(Tag::BigIntObject);
        return writeBigInt(bigInt->internalValue());
    }
    scope.release();
    bool isKeyOrCertificate = object->inherits<JSKeyObject>() || object->inherits<Bindgen::Generated::JSCryptoKey>() || object->inherits<JSX509Certificate>();
    if (isChannel(m_host) && isKeyOrCertificate)
        return m_host == Host::BunChannel ? writeBunClone(globalObject, object) : throwUncloneable(globalObject, object);
    bool isPort = object->inherits<Bindgen::Generated::JSMessagePort>();
    if (isPort && isChannel(m_host) && Bun__pretendsToBeNode)
        return writePlainObject(globalObject, object);
    if (isKeyOrCertificate || isPort)
        return writeHostObject(globalObject, object);
    if (isClonedAsPlainObject(globalObject, object) || (Bun__pretendsToBeNode && isPlainObjectInNode(object)))
        return writePlainObject(globalObject, object);
    throwUncloneable(globalObject, object);
}

NEVER_INLINE void JSV8Serializer::writeBunClone(JSGlobalObject* globalObject, JSObject* object)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    bool isSecret = false;
    JSValue buffer = JSValue::decode(Bun__StructuredClone__serializeForAnotherProcess(globalObject, JSValue::encode(object), &isSecret));
    RETURN_IF_EXCEPTION(scope, );
    EnsureStillAliveScope ensureBufferStillAlive { buffer };
    auto bytes = uncheckedDowncast<JSUint8Array>(buffer)->typedSpan();
    m_holdsSecret |= isSecret;
    write(Tag::HostObject);
    writeVarint<uint32_t>(ChannelTag::BunClone);
    writeVarint<uint32_t>(bytes.size());
    writeBytes(bytes);
    WTF::secureZeroSpan(bytes);
}

NEVER_INLINE void JSV8Serializer::writeHostObject(JSGlobalObject* globalObject, JSObject* object)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    write(Tag::HostObject);
    if (m_host == Host::Methods) {
        JSValue result = callMethodIfPresent(globalObject, this, "_writeHostObject"_s, object);
        RETURN_IF_EXCEPTION(scope, );
        if (!result)
            throwException(globalObject, scope, createError(globalObject, uncloneableValueMessage(globalObject, object).impl()));
        return;
    }
    if (isChannel(m_host))
        writeVarint<uint32_t>(ChannelTag::View);
    RELEASE_AND_RETURN(scope, writeViewAsHostObject(globalObject, object));
}

NEVER_INLINE void JSV8Serializer::writeUncloneableObject(JSGlobalObject* globalObject, JSObject* object)
{
    auto& vm = getVM(globalObject);
    if (object->getDirect(vm, WebCore::builtinNames(vm).isUncloneablePrivateName()) != hostObjectMark())
        return throwDataCloneError(globalObject, "Cannot clone object of unsupported type."_s);
    if (auto id = findOrAssignId(vm, object)) {
        write(Tag::ObjectReference);
        return writeVarint(*id);
    }
    writeHostObject(globalObject, object);
}

void JSV8Serializer::writeViewAsHostObject(JSGlobalObject* globalObject, JSValue value)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* view = dynamicDowncast<JSArrayBufferView>(value);
    if (!view) {
        // Node.js has util.inspect() of it, which would run code of the program.
        constexpr unsigned maxClassNameLength = 256;
        String name = value.isObject() ? JSObject::calculatedClassName(asObject(value)) : "primitive"_s;
        RETURN_IF_EXCEPTION(scope, );
        RELEASE_AND_RETURN(scope, throwDataCloneError(globalObject, makeString("Unserializable host object: "_s, name.left(maxClassNameLength), value.isObject() ? " {}"_s : ""_s)));
    }
    JSValue constructor = view->get(globalObject, JSC::Identifiers::constructorAtom());
    RETURN_IF_EXCEPTION(scope, );
    auto bytes = viewByteSpan(view);
    if (bytes.size() > std::numeric_limits<uint32_t>::max())
        RELEASE_AND_RETURN(scope, throwUncloneable(globalObject, view));
    writeVarint(constructor == defaultGlobalObject(globalObject)->JSBufferConstructor() ? bufferKindIndex : viewKindIndex(view));
    writeVarint(bytes.size());
    writeBytes(bytes);
}

class JSV8Deserializer final : public JSDestructibleObject {
public:
    using Base = JSDestructibleObject;
    DECLARE_INFO;
    DECLARE_VISIT_CHILDREN;

    template<typename, SubspaceAccess mode>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        if constexpr (mode == SubspaceAccess::Concurrently)
            return nullptr;
        return WebCore::subspaceForImpl<JSV8Deserializer, WebCore::UseCustomHeapCellType::No>(vm, BUN_SUBSPACE_SLOTS(m_clientSubspaceForJSV8Deserializer, m_subspaceForJSV8Deserializer));
    }

    // No script runs while it reads, and none gets hold of it.
    static JSV8Deserializer* createBorrowing(VM& vm, Structure* structure, Host host, std::span<const uint8_t> bytes)
    {
        ASSERT(host != Host::Methods);
        auto* deserializer = new (NotNull, allocateCell<JSV8Deserializer>(vm)) JSV8Deserializer(vm, structure, host, bytes, {});
        deserializer->finishCreation(vm);
        return deserializer;
    }

    static JSV8Deserializer* createOwning(VM& vm, Structure* structure, MallocSpan<uint8_t>&& bytes)
    {
        auto span = bytes.span();
        auto* deserializer = new (NotNull, allocateCell<JSV8Deserializer>(vm)) JSV8Deserializer(vm, structure, Host::Methods, span, WTF::move(bytes));
        deserializer->finishCreation(vm);
        vm.heap.reportExtraMemoryAllocated(deserializer, span.size());
        return deserializer;
    }

    static void destroy(JSCell* cell) { static_cast<JSV8Deserializer*>(cell)->~JSV8Deserializer(); }

    template<typename T> ALWAYS_INLINE std::optional<T> readVarint()
    {
        T value = 0;
        for (unsigned shift = 0; shift < sizeof(T) * 8 && m_position < m_bytes.size(); shift += 7) {
            uint8_t byte = m_bytes[m_position++];
            value |= static_cast<T>(byte & 0x7f) << shift;
            if (!(byte & 0x80))
                return value;
        }
        return std::nullopt;
    }

    ALWAYS_INLINE std::optional<std::span<const uint8_t>> readBytes(size_t length)
    {
        if (length > remaining()) [[unlikely]]
            return std::nullopt;
        return m_bytes.subspan(std::exchange(m_position, m_position + length), length);
    }

    std::optional<double> readDouble()
    {
        auto bytes = readBytes(sizeof(double));
        if (!bytes)
            return std::nullopt;
        double value;
        memcpySpan(asMutableByteSpan(value), *bytes);
        return purifyNaN(value);
    }

    void readHeader(JSGlobalObject*);
    JSValue readValueOrThrow(JSGlobalObject*);
    JSValue readViewAsHostObjectOrThrow(JSGlobalObject*);
    void transferArrayBuffer(VM&, uint32_t id, JSArrayBuffer*);
    size_t position() const { return m_position; }
    uint32_t version() const { return m_version; }
    bool hasReadBunClone() const { return m_hasReadBunClone; }
    void releaseMemory();

private:
    JSV8Deserializer(VM& vm, Structure* structure, Host host, std::span<const uint8_t> bytes, MallocSpan<uint8_t>&& owned)
        : Base(vm, structure)
        , m_bytes(bytes)
        , m_ownedBytes(WTF::move(owned))
        , m_host(host)
    {
    }

    size_t remaining() const { return m_bytes.size() - m_position; }

    // Padding at the end of the data.
    ALWAYS_INLINE Tag readTag()
    {
        while (m_position < m_bytes.size()) {
            if (auto tag = static_cast<Tag>(m_bytes[m_position++]); tag != Tag::Padding) [[likely]]
                return tag;
        }
        return Tag::Padding;
    }

    ALWAYS_INLINE bool consume(Tag tag)
    {
        size_t position = m_position;
        if (readTag() == tag)
            return true;
        m_position = position;
        return false;
    }

    size_t reserveId();
    JSObject* remember(VM&, JSObject*);
    JSObject* remember(VM&, JSObject*, size_t id);

    // These answer an empty value for data that is not valid, or with an exception.
    JSValue readValue(JSGlobalObject*);
    JSValue readObject(JSGlobalObject*, Tag);
    JSValue readOtherObject(JSGlobalObject*, Tag);
    JSValue readBigInt(JSGlobalObject*);
    JSValue readStringValue(VM&, Tag);
    String readText(Tag);
    String readString(JSGlobalObject*);
    Identifier readKey(JSGlobalObject*, JSObject*);
    Structure* tryReadTransitionKey(VM&, Structure*);
    std::optional<uint32_t> readProperties(JSGlobalObject*, JSObject*, Tag end);
    JSValue readArray(JSGlobalObject*, Tag);
    JSValue readCollection(JSGlobalObject*, Tag);
    JSValue readRegExp(JSGlobalObject*);
    JSValue readArrayBuffer(JSGlobalObject*, Tag);
    JSValue readView(JSGlobalObject*, JSArrayBuffer*);
    JSValue readError(JSGlobalObject*);
    JSValue readHostObject(JSGlobalObject*);

    std::span<const uint8_t> m_bytes;
    MallocSpan<uint8_t> m_ownedBytes;
    size_t m_position { 0 };
    // Elements not yet read for the dense arrays in progress. Each takes at least one byte.
    size_t m_pendingElementCount { 0 };
    // Both are read by the collector, under cellLock().
    Vector<JSObject*, 4> m_objects;
    HashMap<uint64_t, JSArrayBuffer*, IntHash<uint64_t>, WTF::UnsignedWithZeroKeyHashTraits<uint64_t>> m_transfers;
    uint32_t m_version { 0 };
    Host m_host;
    // _readHostObject() can get hold of an object that is still being read.
    bool m_hasCalledScript { false };
    bool m_hasReadBunClone { false };
};

const ClassInfo JSV8Deserializer::s_info = { "Deserializer"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSV8Deserializer) };

template<typename Visitor>
void JSV8Deserializer::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    auto* thisObject = uncheckedDowncast<JSV8Deserializer>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.reportExtraMemoryVisited(thisObject->m_ownedBytes.span().size());
    Locker locker { thisObject->cellLock() };
    for (auto* object : thisObject->m_objects)
        visitor.appendUnbarriered(object);
    for (auto* buffer : thisObject->m_transfers.values())
        visitor.appendUnbarriered(buffer);
}

DEFINE_VISIT_CHILDREN(JSV8Deserializer);

ALWAYS_INLINE size_t JSV8Deserializer::reserveId()
{
    Locker locker { cellLock() };
    m_objects.append(nullptr);
    return m_objects.size() - 1;
}

ALWAYS_INLINE JSObject* JSV8Deserializer::remember(VM& vm, JSObject* object, size_t id)
{
    m_objects[id] = object;
    vm.writeBarrier(this, object);
    return object;
}

ALWAYS_INLINE JSObject* JSV8Deserializer::remember(VM& vm, JSObject* object)
{
    return remember(vm, object, reserveId());
}

void JSV8Deserializer::releaseMemory()
{
    m_bytes = {};
    m_position = 0;
    Locker locker { cellLock() };
    m_objects.clear();
}

void JSV8Deserializer::transferArrayBuffer(VM& vm, uint32_t id, JSArrayBuffer* buffer)
{
    {
        Locker locker { cellLock() };
        m_transfers.set(id, buffer);
    }
    vm.writeBarrier(this, buffer);
}

void JSV8Deserializer::readHeader(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto tag = readBytes(1);
    auto version = tag && static_cast<Tag>(tag->front()) == Tag::Version ? readVarint<uint32_t>() : std::nullopt;
    if (!version || *version < oldestVersion || *version > latestVersion) {
        throwException(globalObject, scope, createError(globalObject, "Unable to deserialize cloned data due to invalid or unsupported version."_s));
        return;
    }
    m_version = *version;
}

__attribute__((minsize)) static void throwInvalidData(JSGlobalObject* globalObject, ThrowScope& scope)
{
    throwException(globalObject, scope, createError(globalObject, "Unable to deserialize cloned data."_s));
}

JSValue JSV8Deserializer::readValueOrThrow(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    SetForScope restorePendingElementCount(m_pendingElementCount, m_pendingElementCount);
    JSValue value = readValue(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!value)
        throwInvalidData(globalObject, scope);
    return value;
}

String JSV8Deserializer::readText(Tag tag)
{
    auto byteLength = readVarint<uint32_t>();
    auto bytes = byteLength ? readBytes(*byteLength) : std::nullopt;
    if (!bytes)
        return {};
    if (bytes->empty())
        return emptyString();
    if (tag == Tag::TwoByteString) {
        if (bytes->size() % sizeof(char16_t))
            return {};
        std::span<char16_t> characters;
        String string = StringImpl::tryCreateUninitialized(bytes->size() / sizeof(char16_t), characters);
        if (!string.isNull())
            memcpySpan(asMutableByteSpan(characters), *bytes);
        return string;
    }
    if (bytes->size() > String::MaxLength)
        return {};
    if (tag == Tag::Utf8String)
        return Zig::convertUTF8ToString(*bytes);
    std::span<Latin1Character> characters;
    String string = StringImpl::tryCreateUninitialized(bytes->size(), characters);
    if (!string.isNull())
        memcpySpan(asMutableByteSpan(characters), *bytes);
    return string;
}

NEVER_INLINE JSValue JSV8Deserializer::readStringValue(VM& vm, Tag tag)
{
    String string = readText(tag);
    return string.isNull() ? JSValue() : jsString(vm, string.releaseImpl());
}

String JSV8Deserializer::readString(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    JSValue value = readValue(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!value || !value.isString())
        return {};
    RELEASE_AND_RETURN(scope, asString(value)->value(globalObject)->get());
}

NEVER_INLINE JSValue JSV8Deserializer::readBigInt(JSGlobalObject* globalObject)
{
    auto bitfield = readVarint<uint32_t>();
    auto bytes = bitfield ? readBytes(*bitfield >> 1) : std::nullopt;
    if (!bytes || (bytes->empty() && *bitfield & 1))
        return {};
    Vector<uint64_t, 4> words;
    words.fill(0, (bytes->size() + sizeof(uint64_t) - 1) / sizeof(uint64_t));
    memcpySpan(asMutableByteSpan(words.mutableSpan()), *bytes);
    return JSBigInt::tryCreateFromWords(getVM(globalObject), words.span(), *bitfield & 1);
}

JSValue JSV8Deserializer::readValue(JSGlobalObject* globalObject)
{
    Tag tag = readTag();
    while (tag == Tag::VerifyObjectCount) [[unlikely]] {
        if (!readVarint<uint32_t>())
            return {};
        tag = readTag();
    }
    switch (tag) {
    case Tag::Undefined:
        return jsUndefined();
    case Tag::Null:
        return jsNull();
    case Tag::True:
        return jsBoolean(true);
    case Tag::False:
        return jsBoolean(false);
    case Tag::Int32: {
        auto value = readVarint<uint32_t>();
        return value ? jsNumber(static_cast<int32_t>((*value >> 1) ^ (0 - (*value & 1)))) : JSValue();
    }
    case Tag::Uint32: {
        auto value = readVarint<uint32_t>();
        return value ? jsNumber(*value) : JSValue();
    }
    case Tag::Double: {
        auto value = readDouble();
        return value ? jsNumber(*value) : JSValue();
    }
    case Tag::BigInt:
        return readBigInt(globalObject);
    case Tag::Utf8String:
    case Tag::OneByteString:
    case Tag::TwoByteString:
        return readStringValue(getVM(globalObject), tag);
    default:
        return readObject(globalObject, tag);
    }
}

NEVER_INLINE JSValue JSV8Deserializer::readObject(JSGlobalObject* globalObject, Tag tag)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (!vm.isSafeToRecurse()) [[unlikely]] {
        throwStackOverflowError(globalObject, scope);
        return {};
    }

    switch (tag) {
    case Tag::BeginObject: {
        JSObject* object = remember(vm, constructEmptyObject(globalObject));
        auto count = readProperties(globalObject, object, Tag::EndObject);
        RETURN_IF_EXCEPTION(scope, {});
        return count && count == readVarint<uint32_t>() ? object : nullptr;
    }
    case Tag::BeginDenseArray:
    case Tag::BeginSparseArray:
        RELEASE_AND_RETURN(scope, readArray(globalObject, tag));
    case Tag::BeginMap:
    case Tag::BeginSet:
        RELEASE_AND_RETURN(scope, readCollection(globalObject, tag));
    default:
        break;
    }

    JSValue value = readOtherObject(globalObject, tag);
    RETURN_IF_EXCEPTION(scope, {});
    if (auto* buffer = value ? dynamicDowncast<JSArrayBuffer>(value) : nullptr; buffer && consume(Tag::ArrayBufferView))
        RELEASE_AND_RETURN(scope, readView(globalObject, buffer));
    return value;
}

NEVER_INLINE JSValue JSV8Deserializer::readOtherObject(JSGlobalObject* globalObject, Tag tag)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue primitive;
    switch (tag) {
    case Tag::ObjectReference: {
        auto id = readVarint<uint32_t>();
        return id && *id < m_objects.size() ? m_objects[*id] : nullptr;
    }
    case Tag::Date: {
        auto time = readDouble();
        return time ? remember(vm, DateInstance::create(vm, globalObject->dateStructure(), *time)) : nullptr;
    }
    case Tag::RegExp:
        RELEASE_AND_RETURN(scope, readRegExp(globalObject));
    case Tag::ArrayBuffer:
    case Tag::ImmutableArrayBuffer:
    case Tag::ResizableArrayBuffer:
        RELEASE_AND_RETURN(scope, readArrayBuffer(globalObject, tag));
    case Tag::ArrayBufferTransfer: {
        auto id = readVarint<uint32_t>();
        auto* buffer = id ? m_transfers.get(*id) : nullptr;
        return buffer ? remember(vm, buffer) : nullptr;
    }
    case Tag::Error:
        RELEASE_AND_RETURN(scope, readError(globalObject));
    case Tag::HostObject:
        RELEASE_AND_RETURN(scope, readHostObject(globalObject));
    case Tag::TrueObject:
    case Tag::FalseObject:
        primitive = jsBoolean(tag == Tag::TrueObject);
        break;
    case Tag::NumberObject:
        if (auto value = readDouble())
            primitive = jsNumber(*value);
        break;
    case Tag::BigIntObject:
        primitive = readBigInt(globalObject);
        break;
    case Tag::StringObject: {
        size_t id = reserveId();
        String string = readString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        return string.isNull() ? nullptr : remember(vm, constructString(vm, globalObject, jsString(vm, string.releaseImpl())), id);
    }
    default:
        break;
    }
    if (!primitive)
        return {};
    JSObject* wrapper = primitive.toObject(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return remember(vm, wrapper);
}

ALWAYS_INLINE Identifier JSV8Deserializer::readKey(JSGlobalObject* globalObject, JSObject* object)
{
    auto& vm = getVM(globalObject);
    if (consume(Tag::OneByteString)) [[likely]] {
        auto length = readVarint<uint32_t>();
        auto bytes = length && *length <= String::MaxLength ? readBytes(*length) : std::nullopt;
        if (!bytes)
            return {};
        auto characters = byteCast<Latin1Character>(*bytes);
        // Objects of one shape repeat their keys.
        if (Structure* next = object->structure()->trySingleTransition()) {
            if (auto* name = next->transitionPropertyName(); name && !name->isSymbol() && WTF::equal(name, characters))
                return Identifier::fromUid(vm, name);
        }
        return characters.empty() ? JSC::Identifiers::emptyIdentifier() : Identifier::fromString(vm, characters);
    }

    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue key = readValue(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (!key || !(key.isString() || key.isNumber()))
        return {};
    RELEASE_AND_RETURN(scope, key.toPropertyKey(globalObject));
}

// What the next key turns `structure` into, if that is known and takes no more storage. Otherwise it reads nothing.
ALWAYS_INLINE Structure* JSV8Deserializer::tryReadTransitionKey(VM& vm, Structure* structure)
{
    if (structure->isDictionary())
        return nullptr;
    size_t position = m_position;
    auto length = consume(Tag::OneByteString) ? readVarint<uint32_t>() : std::nullopt;
    auto bytes = length && *length <= String::MaxLength ? readBytes(*length) : std::nullopt;
    if (bytes && !bytes->empty() && !isASCIIDigit(bytes->front())) {
        Structure* next = existingTransitionLatin1(vm, structure, byteCast<Latin1Character>(*bytes));
        if (next && next->outOfLineCapacity() == structure->outOfLineCapacity())
            return next;
    }
    m_position = position;
    return nullptr;
}

std::optional<uint32_t> JSV8Deserializer::readProperties(JSGlobalObject* globalObject, JSObject* object, Tag end)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    // With this host no script runs, so nothing else changes the object while a value is read.
    bool followsTransitions = end == Tag::EndObject && m_host == Host::Default;
    uint32_t count = 0;
    for (; !consume(end); count++) {
        if (Structure* next = followsTransitions ? tryReadTransitionKey(vm, object->structure()) : nullptr) {
            JSValue value = readValue(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (!value)
                return {};
            object->putDirectOffset(vm, next->transitionOffset(), value);
            object->setStructure(vm, next);
            continue;
        }

        Identifier key = readKey(globalObject, object);
        RETURN_IF_EXCEPTION(scope, {});
        if (key.isNull() || (end != Tag::EndObject && key == JSC::Identifiers::lengthAtom()))
            return {};
        JSValue value = readValue(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (!value)
            return {};
        if (m_hasCalledScript) [[unlikely]]
            object->createDataProperty(globalObject, key, value, true);
        else if (auto index = parseIndex(key)) [[unlikely]]
            object->putDirectIndex(globalObject, *index, value);
        else
            object->putDirect(vm, key, value);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return count;
}

JSValue JSV8Deserializer::readArray(JSGlobalObject* globalObject, Tag tag)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool isDense = tag == Tag::BeginDenseArray;
    auto length = readVarint<uint32_t>();
    if (!length || (isDense && m_pendingElementCount + *length > remaining()))
        return {};

    // An array with ArrayStorage takes no memory for its length.
    bool hasRoomForElements = *length < (isDense ? MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH : BASE_CONTIGUOUS_VECTOR_LEN);
    IndexingType indexingType = hasRoomForElements ? ArrayWithUndecided : ArrayWithArrayStorage;
    if (hasRoomForElements && isDense && *length && static_cast<Tag>(m_bytes[m_position]) == Tag::Int32)
        indexingType = ArrayWithInt32;
    JSArray* array = JSArray::tryCreate(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(indexingType), *length);
    if (!array) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    remember(vm, array);

    if (isDense) {
        m_pendingElementCount += *length;
        for (uint32_t i = 0; i < *length; i++) {
            m_pendingElementCount--;
            if (consume(Tag::TheHole)) [[unlikely]]
                continue;
            JSValue element = readValue(globalObject);
            RETURN_IF_EXCEPTION(scope, {});
            if (!element)
                return {};
            if (element.isInt32() && hasInt32(array->indexingType()) && i < array->butterfly()->publicLength()) {
                array->butterfly()->contiguousInt32().at(array, i).setWithoutWriteBarrier(element);
                continue;
            }
            array->putDirectIndex(globalObject, i, element, 0, PutDirectIndexShouldThrow);
            RETURN_IF_EXCEPTION(scope, {});
        }
    }

    auto count = readProperties(globalObject, array, isDense ? Tag::EndDenseArray : Tag::EndSparseArray);
    RETURN_IF_EXCEPTION(scope, {});
    return count && count == readVarint<uint32_t>() && length == readVarint<uint32_t>() ? array : nullptr;
}

NEVER_INLINE JSValue JSV8Deserializer::readCollection(JSGlobalObject* globalObject, Tag tag)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* map = tag == Tag::BeginMap ? JSMap::create(vm, globalObject->mapStructure()) : nullptr;
    auto* set = map ? nullptr : JSSet::create(vm, globalObject->setStructure());
    JSObject* collection = remember(vm, map ? static_cast<JSObject*>(map) : set);

    uint32_t count = 0;
    while (!consume(map ? Tag::EndMap : Tag::EndSet)) {
        JSValue key = readValue(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (!key)
            return {};
        count++;
        if (set) {
            set->add(globalObject, key);
            RETURN_IF_EXCEPTION(scope, {});
            continue;
        }
        JSValue value = readValue(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (!value)
            return {};
        count++;
        map->set(globalObject, key, value);
        RETURN_IF_EXCEPTION(scope, {});
    }
    return count == readVarint<uint32_t>() ? collection : nullptr;
}

JSValue JSV8Deserializer::readRegExp(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t id = reserveId();
    String pattern = readString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto bits = readVarint<uint32_t>();
    if (pattern.isNull() || !bits)
        return {};
    OptionSet<Yarr::Flags> flags;
    for (auto [flag, bit] : regExpFlags) {
        flags.set(flag, *bits & bit);
        *bits &= ~bit;
    }
    if (*bits || flags.containsAll({ Yarr::Flags::Unicode, Yarr::Flags::UnicodeSets }))
        return {};
    auto* regExp = RegExp::create(vm, pattern, flags);
    if (!regExp->isValid()) {
        throwException(globalObject, scope, regExp->errorToThrow(globalObject));
        return {};
    }
    return remember(vm, RegExpObject::create(vm, globalObject->regExpStructure(), regExp), id);
}

JSValue JSV8Deserializer::readArrayBuffer(JSGlobalObject* globalObject, Tag tag)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto byteLength = readVarint<uint32_t>();
    auto maxByteLength = tag == Tag::ResizableArrayBuffer ? readVarint<uint32_t>() : byteLength;
    auto bytes = byteLength && maxByteLength && *byteLength <= *maxByteLength ? readBytes(*byteLength) : std::nullopt;
    if (!bytes)
        return {};
    auto buffer = tag == Tag::ResizableArrayBuffer ? ArrayBuffer::tryCreate(bytes->size(), 1, *maxByteLength) : ArrayBuffer::tryCreateUninitialized(bytes->size(), 1);
    if (!buffer) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    memcpySpan(buffer->mutableSpan(), *bytes);
    return remember(vm, JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(ArrayBufferSharingMode::Default), WTF::move(buffer)));
}

static JSArrayBufferView* createView(JSGlobalObject* globalObject, TypedArrayType type, RefPtr<ArrayBuffer>&& buffer, size_t byteOffset, std::optional<size_t> length)
{
    Structure* structure = globalObject->typedArrayStructure(type, buffer->isResizableOrGrowableShared());
    switch (type) {
#define CREATE_VIEW(name) \
    case Type##name:      \
        return JS##name##Array::create(globalObject, structure, WTF::move(buffer), byteOffset, length);
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(CREATE_VIEW)
#undef CREATE_VIEW
    case TypeDataView:
        return JSDataView::create(globalObject, structure, WTF::move(buffer), byteOffset, length);
    case NotTypedArray:
        break;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

JSValue JSV8Deserializer::readView(JSGlobalObject* globalObject, JSArrayBuffer* object)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    RefPtr buffer = object->impl();
    auto tag = readVarint<uint32_t>();
    auto byteOffset = readVarint<uint32_t>();
    auto byteLength = readVarint<uint32_t>();
    auto flags = m_version == oldestVersion ? 0 : readVarint<uint32_t>();
    if (!tag || !byteOffset || !byteLength || !flags || buffer->isDetached())
        return {};
    if (*byteOffset > buffer->byteLength() || *byteLength > buffer->byteLength() - *byteOffset)
        return {};
    auto kind = std::ranges::find(viewKinds, *tag, &ViewKind::tag);
    if (kind == viewKinds.end() || *byteOffset % elementSize(kind->type) || *byteLength % elementSize(kind->type))
        return {};
    bool isLengthTracking = *flags & IsLengthTracking;
    if ((isLengthTracking && buffer->isFixedLength()) || !!(*flags & IsBackedByResizable) != buffer->isResizableNonShared())
        return {};
    auto* view = createView(globalObject, kind->type, WTF::move(buffer), *byteOffset, isLengthTracking ? std::nullopt : std::optional<size_t> { *byteLength / elementSize(kind->type) });
    RETURN_IF_EXCEPTION(scope, {});
    return remember(vm, view);
}

JSValue JSV8Deserializer::readError(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t id = reserveId();
    auto nextTag = [&] { return readVarint<uint32_t>().value_or(0); };

    uint32_t tag = nextTag();
    auto kind = std::ranges::find(errorKinds, tag, &ErrorKind::tag);
    if (kind != errorKinds.end())
        tag = nextTag();
    String message;
    String stack;
    for (auto [expected, text] : { std::pair { ErrorTag::Message, &message }, std::pair { ErrorTag::Stack, &stack } }) {
        if (tag != expected)
            continue;
        *text = readString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (text->isNull())
            return {};
        tag = nextTag();
    }

    JSObject* error = ErrorInstance::create(globalObject, message.releaseImpl(), kind != errorKinds.end() ? kind->type : ErrorType::Error, {}, {}, {});
    error->putDirect(vm, JSC::Identifiers::stackAtom(), stack.isNull() ? jsUndefined() : jsString(vm, stack.releaseImpl()), static_cast<unsigned>(PropertyAttribute::DontEnum));
    remember(vm, error, id);
    if (tag == ErrorTag::Cause) {
        JSValue cause = readValue(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        if (!cause)
            return {};
        error->methodTable()->defineOwnProperty(error, globalObject, JSC::Identifiers::causeAtom(), PropertyDescriptor(cause, static_cast<unsigned>(PropertyAttribute::DontEnum)), true);
        RETURN_IF_EXCEPTION(scope, {});
        tag = nextTag();
    }
    return tag == ErrorTag::End ? error : nullptr;
}

JSValue JSV8Deserializer::readHostObject(JSGlobalObject* globalObject)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t id = reserveId();
    JSValue object;
    if (m_host == Host::Methods) {
        m_hasCalledScript = true;
        object = callMethodIfPresent(globalObject, this, "_readHostObject"_s);
        RETURN_IF_EXCEPTION(scope, {});
        if (object && !object.isObject()) {
            throwTypeError(globalObject, scope, "readHostObject must return an object"_s);
            return {};
        }
    } else if (auto tag = m_host == Host::Default ? ChannelTag::View : readVarint<uint32_t>(); tag == ChannelTag::View) {
        object = readViewAsHostObjectOrThrow(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    } else if (tag == ChannelTag::NotView) {
        object = readValue(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
    } else if (tag == ChannelTag::BunClone) {
        m_hasReadBunClone = true;
        auto length = readVarint<uint32_t>();
        auto bytes = length ? readBytes(*length) : std::nullopt;
        Vector<uint8_t> copy;
        if (!bytes || !copy.tryAppend(*bytes))
            return {};
        m_hasCalledScript = true;
        object = JSValue::decode(Bun__StructuredClone__deserializeFromAnotherProcess(globalObject, copy.span().data(), copy.size()));
        WTF::secureZeroSpan(copy.mutableSpan());
        RETURN_IF_EXCEPTION(scope, {});
    } else if (tag) {
        throwError(globalObject, scope, ErrorCode::ERR_INVALID_STATE, "Invalid host object tag"_s);
        return {};
    }
    return object && object.isObject() ? remember(vm, asObject(object), id) : nullptr;
}

JSValue JSV8Deserializer::readViewAsHostObjectOrThrow(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    auto index = readVarint<uint32_t>();
    auto byteLength = readVarint<uint32_t>();
    auto bytes = index && byteLength && *index < viewKinds.size() ? readBytes(*byteLength) : std::nullopt;
    if (!bytes || bytes->size() % elementSize(viewKinds[*index].type)) {
        throwInvalidData(globalObject, scope);
        return {};
    }
    if (*index == bufferKindIndex)
        RELEASE_AND_RETURN(scope, WebCore::createBuffer(globalObject, *bytes));
    auto buffer = ArrayBuffer::tryCreate(*bytes);
    if (!buffer) {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    auto type = viewKinds[*index].type;
    RELEASE_AND_RETURN(scope, createView(globalObject, type, WTF::move(buffer), 0, bytes->size() / elementSize(type)));
}

static JSValue serialize(Zig::GlobalObject* globalObject, JSValue value, Host host, bool* holdsSecret = nullptr)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* serializer = JSV8Serializer::create(vm, globalObject->m_JSV8SerializerClassStructure.get(globalObject), host);
    auto releaseMemory = WTF::makeScopeExit([&] { serializer->releaseMemory(); });
    uint32_t length = 0;
    if (isChannel(host))
        serializer->writeBytes(asByteSpan(length));
    serializer->writeHeader();
    serializer->writeValue(globalObject, value);
    RETURN_IF_EXCEPTION(scope, {});
    serializer->throwIfOutOfMemory(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (isChannel(host)) {
        length = std::byteswap(static_cast<uint32_t>(serializer->written().size() - sizeof(length)));
        memcpySpan(serializer->written(), asByteSpan(length));
    }
    if (holdsSecret)
        *holdsSecret = serializer->holdsSecret();
    RELEASE_AND_RETURN(scope, serializer->releaseBuffer(globalObject));
}

// As for every error that Node.js throws from native code, toString() leaves the code out.
__attribute__((minsize)) static EncodedJSValue throwInvalidArgument(JSGlobalObject* globalObject, ThrowScope& scope, ASCIILiteral message)
{
    auto& vm = getVM(globalObject);
    auto* error = createTypeError(globalObject, message);
    error->putDirect(vm, WebCore::builtinNames(vm).codePublicName(), jsNontrivialString(vm, "ERR_INVALID_ARG_TYPE"_s));
    return throwVMError(globalObject, scope, error);
}

static JSArrayBufferView* toView(JSGlobalObject* globalObject, ThrowScope& scope, JSValue value, ASCIILiteral message)
{
    auto* view = dynamicDowncast<JSArrayBufferView>(value);
    if (!view)
        throwInvalidArgument(globalObject, scope, message);
    return view;
}

static JSValue deserialize(Zig::GlobalObject* globalObject, JSValue value, Host host)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* view = toView(globalObject, scope, value, "buffer must be a TypedArray or a DataView"_s);
    RETURN_IF_EXCEPTION(scope, {});
    Structure* structure = globalObject->m_JSV8DeserializerClassStructure.get(globalObject);
    auto bytes = viewByteSpan(view);
    // Another thread can write to it meanwhile.
    Vector<uint8_t> sharedBytesCopy;
    if (view->isShared()) [[unlikely]] {
        if (!sharedBytesCopy.tryAppend(bytes)) {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        bytes = sharedBytesCopy.span();
    }
    auto* deserializer = JSV8Deserializer::createBorrowing(vm, structure, host, bytes);
    deserializer->readHeader(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue result = deserializer->readValueOrThrow(globalObject);
    // There can also be a key behind what could not be read.
    if (isChannel(host) && (scope.exception() || deserializer->hasReadBunClone())) [[unlikely]]
        WTF::secureZeroSpan(uncheckedDowncast<JSUint8Array>(view)->typedSpan());
    deserializer->releaseMemory();
    ensureStillAliveHere(view);
    RETURN_IF_EXCEPTION(scope, {});
    return result;
}

#define DEFINE_METHOD(Class, name)                                                         \
    static EncodedJSValue name##Impl(JSGlobalObject*, ThrowScope&, CallFrame*, Class&);    \
    JSC_DEFINE_HOST_FUNCTION(name, (JSGlobalObject * globalObject, CallFrame * callFrame)) \
    {                                                                                      \
        auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));                             \
        auto* thisObject = dynamicDowncast<Class>(callFrame->thisValue());                 \
        if (!thisObject) [[unlikely]]                                                      \
            return throwVMTypeError(globalObject, scope, "Illegal invocation"_s);          \
        return name##Impl(globalObject, scope, callFrame, *thisObject);                    \
    }                                                                                      \
    static EncodedJSValue name##Impl(JSGlobalObject* globalObject, ThrowScope& scope, CallFrame* callFrame, Class& thisObject)

static EncodedJSValue didWrite(JSGlobalObject* globalObject, ThrowScope& scope, JSV8Serializer& serializer, JSValue result = jsUndefined())
{
    RETURN_IF_EXCEPTION(scope, {});
    serializer.throwIfOutOfMemory(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(result);
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerWriteHeader)
{
    thisObject.writeHeader();
    return didWrite(globalObject, scope, thisObject);
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerWriteValue)
{
    thisObject.writeValue(globalObject, callFrame->argument(0));
    return didWrite(globalObject, scope, thisObject, jsBoolean(true));
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerReleaseBuffer)
{
    RELEASE_AND_RETURN(scope, JSValue::encode(thisObject.releaseBuffer(globalObject)));
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerTransferArrayBuffer)
{
    uint32_t id = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto* buffer = dynamicDowncast<JSArrayBuffer>(callFrame->argument(1));
    if (!buffer || buffer->isShared())
        return throwInvalidArgument(globalObject, scope, "arrayBuffer must be an ArrayBuffer"_s);
    thisObject.transferArrayBuffer(getVM(globalObject), buffer, id);
    return JSValue::encode(jsUndefined());
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerWriteUint32)
{
    uint32_t value = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    thisObject.writeVarint(value);
    return didWrite(globalObject, scope, thisObject);
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerWriteUint64)
{
    uint64_t high = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    uint64_t low = callFrame->argument(1).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    thisObject.writeVarint(high << 32 | low);
    return didWrite(globalObject, scope, thisObject);
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerWriteDouble)
{
    double value = callFrame->argument(0).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    thisObject.writeDouble(value);
    return didWrite(globalObject, scope, thisObject);
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerWriteRawBytes)
{
    auto* view = toView(globalObject, scope, callFrame->argument(0), "source must be a TypedArray or a DataView"_s);
    RETURN_IF_EXCEPTION(scope, {});
    thisObject.writeBytes(viewByteSpan(view));
    return didWrite(globalObject, scope, thisObject);
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerSetTreatArrayBufferViewsAsHostObjects)
{
    thisObject.setViewsAreHostObjects(callFrame->argument(0).toBoolean(globalObject));
    return JSValue::encode(jsUndefined());
}

DEFINE_METHOD(JSV8Serializer, jsV8SerializerWriteHostObject)
{
    thisObject.writeViewAsHostObject(globalObject, callFrame->argument(0));
    return didWrite(globalObject, scope, thisObject);
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerReadHeader)
{
    thisObject.readHeader(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(true));
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerReadValue)
{
    RELEASE_AND_RETURN(scope, JSValue::encode(thisObject.readValueOrThrow(globalObject)));
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerGetWireFormatVersion)
{
    return JSValue::encode(jsNumber(thisObject.version()));
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerTransferArrayBuffer)
{
    uint32_t id = callFrame->argument(0).toUInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto* buffer = dynamicDowncast<JSArrayBuffer>(callFrame->argument(1));
    if (!buffer)
        return throwInvalidArgument(globalObject, scope, "arrayBuffer must be an ArrayBuffer or SharedArrayBuffer"_s);
    thisObject.transferArrayBuffer(getVM(globalObject), id, buffer);
    return JSValue::encode(jsUndefined());
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerReadUint32)
{
    auto value = thisObject.readVarint<uint32_t>();
    if (!value)
        return throwVMError(globalObject, scope, "ReadUint32() failed"_s);
    return JSValue::encode(jsNumber(*value));
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerReadUint64)
{
    auto value = thisObject.readVarint<uint64_t>();
    if (!value)
        return throwVMError(globalObject, scope, "ReadUint64() failed"_s);
    std::array halves { jsNumber(static_cast<uint32_t>(*value >> 32)), jsNumber(static_cast<uint32_t>(*value)) };
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), halves.data(), halves.size())));
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerReadDouble)
{
    auto value = thisObject.readDouble();
    if (!value)
        return throwVMError(globalObject, scope, "ReadDouble() failed"_s);
    return JSValue::encode(jsNumber(*value));
}

static std::optional<std::span<const uint8_t>> readRawBytes(JSGlobalObject* globalObject, ThrowScope& scope, CallFrame* callFrame, JSV8Deserializer& deserializer)
{
    double length = callFrame->argument(0).toIntegerOrInfinity(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto bytes = length >= 0 && length <= maxSafeInteger() ? deserializer.readBytes(static_cast<size_t>(length)) : std::nullopt;
    if (!bytes)
        throwException(globalObject, scope, createError(globalObject, "ReadRawBytes() failed"_s));
    return bytes;
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerReadRawBytes)
{
    auto bytes = readRawBytes(globalObject, scope, callFrame, thisObject);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(WebCore::createBuffer(globalObject, *bytes)));
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerSkipRawBytes)
{
    auto bytes = readRawBytes(globalObject, scope, callFrame, thisObject);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsNumber(thisObject.position() - bytes->size()));
}

DEFINE_METHOD(JSV8Deserializer, jsV8DeserializerReadHostObject)
{
    RELEASE_AND_RETURN(scope, JSValue::encode(thisObject.readViewAsHostObjectOrThrow(globalObject)));
}

#undef DEFINE_METHOD

JSC_DEFINE_HOST_FUNCTION(callV8Serializer, (JSGlobalObject * globalObject, CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    return throwError(globalObject, scope, ErrorCode::ERR_CONSTRUCT_CALL_REQUIRED, "Class constructor Serializer cannot be invoked without 'new'"_s);
}

JSC_DEFINE_HOST_FUNCTION(callV8Deserializer, (JSGlobalObject * globalObject, CallFrame*))
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    return throwError(globalObject, scope, ErrorCode::ERR_CONSTRUCT_CALL_REQUIRED, "Class constructor Deserializer cannot be invoked without 'new'"_s);
}

JSC_DEFINE_HOST_FUNCTION(constructV8Serializer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    Structure* structure = structureForNewTarget(globalObject, callFrame->newTarget(), &Zig::GlobalObject::m_JSV8SerializerClassStructure);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(JSV8Serializer::create(vm, structure, Host::Methods));
}

JSC_DEFINE_HOST_FUNCTION(constructV8Deserializer, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* view = toView(globalObject, scope, callFrame->argument(0), "buffer must be a TypedArray or a DataView"_s);
    RETURN_IF_EXCEPTION(scope, {});
    Structure* structure = structureForNewTarget(globalObject, callFrame->newTarget(), &Zig::GlobalObject::m_JSV8DeserializerClassStructure);
    RETURN_IF_EXCEPTION(scope, {});
    auto bytes = viewByteSpan(view);
    MallocSpan<uint8_t> copy;
    if (!bytes.empty()) {
        copy = MallocSpan<uint8_t>::tryMalloc(bytes.size());
        if (!copy) {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        memcpySpan(copy.mutableSpan(), bytes);
    }
    auto* deserializer = JSV8Deserializer::createOwning(vm, structure, WTF::move(copy));
    deserializer->putDirect(vm, Identifier::fromString(vm, "buffer"_s), view);
    return JSValue::encode(deserializer);
}

JSC_DEFINE_HOST_FUNCTION(jsV8Serialize, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(serialize(defaultGlobalObject(globalObject), callFrame->argument(0), Host::Default));
}

JSC_DEFINE_HOST_FUNCTION(jsV8Deserialize, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    return JSValue::encode(deserialize(defaultGlobalObject(globalObject), callFrame->argument(0), Host::Default));
}

struct Method {
    ASCIILiteral name;
    unsigned length;
    NativeFunction function;
};

static void putMethods(VM& vm, JSGlobalObject* globalObject, JSObject* object, std::initializer_list<Method> methods)
{
    for (auto& method : methods)
        object->putDirectNativeFunction(vm, globalObject, Identifier::fromString(vm, method.name), method.length, method.function, ImplementationVisibility::Public, NoIntrinsic, 0);
}

static JSObject* setupClassStructure(LazyClassStructure::Initializer& init, const ClassInfo* info, unsigned length, NativeFunction call, NativeFunction construct, std::initializer_list<Method> methods)
{
    auto* prototype = constructEmptyObject(init.global);
    putMethods(init.vm, init.global, prototype, methods);
    auto* constructor = JSFunction::create(init.vm, init.global, length, info->className, call, ImplementationVisibility::Public, NoIntrinsic, construct);
    constructor->putDirect(init.vm, JSC::Identifiers::prototypeAtom(), prototype, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
    init.setPrototype(prototype);
    init.setStructure(createClassStructure(init.vm, init.global, prototype, TypeInfo(ObjectType, JSDestructibleObject::StructureFlags), info));
    init.setConstructor(constructor);
    return prototype;
}

} // namespace V8Serdes

void setupV8SerializerClassStructure(LazyClassStructure::Initializer& init)
{
    using namespace V8Serdes;
    auto* prototype = setupClassStructure(init, JSV8Serializer::info(), 0, callV8Serializer, constructV8Serializer,
        {
            { "writeHeader"_s, 0, jsV8SerializerWriteHeader },
            { "writeValue"_s, 0, jsV8SerializerWriteValue },
            { "releaseBuffer"_s, 0, jsV8SerializerReleaseBuffer },
            { "transferArrayBuffer"_s, 0, jsV8SerializerTransferArrayBuffer },
            { "writeUint32"_s, 0, jsV8SerializerWriteUint32 },
            { "writeUint64"_s, 0, jsV8SerializerWriteUint64 },
            { "writeDouble"_s, 0, jsV8SerializerWriteDouble },
            { "writeRawBytes"_s, 0, jsV8SerializerWriteRawBytes },
            { "_setTreatArrayBufferViewsAsHostObjects"_s, 0, jsV8SerializerSetTreatArrayBufferViewsAsHostObjects },
        });
    prototype->putDirect(init.vm, Identifier::fromString(init.vm, "_getDataCloneError"_s), init.global->m_errorStructure.constructor(init.global));
}

void setupV8DeserializerClassStructure(LazyClassStructure::Initializer& init)
{
    using namespace V8Serdes;
    setupClassStructure(init, JSV8Deserializer::info(), 1, callV8Deserializer, constructV8Deserializer,
        {
            { "readHeader"_s, 0, jsV8DeserializerReadHeader },
            { "readValue"_s, 0, jsV8DeserializerReadValue },
            { "getWireFormatVersion"_s, 0, jsV8DeserializerGetWireFormatVersion },
            { "transferArrayBuffer"_s, 0, jsV8DeserializerTransferArrayBuffer },
            { "readUint32"_s, 0, jsV8DeserializerReadUint32 },
            { "readUint64"_s, 0, jsV8DeserializerReadUint64 },
            { "readDouble"_s, 0, jsV8DeserializerReadDouble },
            { "_readRawBytes"_s, 0, jsV8DeserializerSkipRawBytes },
            { "readRawBytes"_s, 1, jsV8DeserializerReadRawBytes },
        });
}

__attribute__((minsize)) JSValue createV8SerdesBinding(Zig::GlobalObject* globalObject)
{
    using namespace V8Serdes;
    auto& vm = getVM(globalObject);
    auto* binding = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    binding->putDirect(vm, Identifier::fromString(vm, "Serializer"_s), globalObject->m_JSV8SerializerClassStructure.constructor(globalObject));
    binding->putDirect(vm, Identifier::fromString(vm, "Deserializer"_s), globalObject->m_JSV8DeserializerClassStructure.constructor(globalObject));
    putMethods(vm, globalObject, binding,
        {
            { "_writeHostObject"_s, 1, jsV8SerializerWriteHostObject },
            { "_readHostObject"_s, 0, jsV8DeserializerReadHostObject },
            { "serialize"_s, 1, jsV8Serialize },
            { "deserialize"_s, 1, jsV8Deserialize },
        });
    return binding;
}

JSValue serializeForChannel(Zig::GlobalObject* globalObject, JSValue message, bool isPeerBun, bool* holdsSecret)
{
    return V8Serdes::serialize(globalObject, message, isPeerBun ? V8Serdes::Host::BunChannel : V8Serdes::Host::Channel, holdsSecret);
}

JSValue deserializeFromChannel(Zig::GlobalObject* globalObject, JSValue bytes)
{
    return V8Serdes::deserialize(globalObject, bytes, V8Serdes::Host::Channel);
}

} // namespace Bun
