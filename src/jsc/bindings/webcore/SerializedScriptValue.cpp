/*
 * Copyright (C) 2009-2023 Apple Inc. All rights reserved.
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
 *
 */

#include "config.h"
#include "SerializedScriptValue.h"

#include "BunClientData.h"
#include "BunString.h"
#include "CryptoAlgorithmChaCha20Poly1305.h"
#include "CryptoKeyAES.h"
#include "CryptoKeyAKP.h"
#include "CryptoKeyEC.h"
#include "CryptoKeyHMAC.h"
#include "CryptoKeyOKP.h"
#include "CryptoKeyRSA.h"
#include "CryptoKeyRSAComponents.h"
#include "CryptoKeyRaw.h"
#include "JSCryptoKey.h"
#include "JSDOMConvertBufferSource.h"
#include "JSDOMException.h"
#include "JSDOMExceptionHandling.h"
#include "JSEnvironmentVariableMap.h"
#include "JSKeyObject.h"
#include "JSMessagePort.h"
#include "JSPrivateKeyObject.h"
#include "JSPublicKeyObject.h"
#include "JSSecretKeyObject.h"
#include "JSX509Certificate.h"
#include "MimallocWTFMalloc.h"
#include "OpenSSLUtilities.h"
#include "ZigGlobalObject.h"
#include "headers-handwritten.h"
#include "ncrypto.h"
#include "../napi.h"
#include <JavaScriptCore/AOTHost.h>
#include <JavaScriptCore/BigIntObject.h>
#include <JavaScriptCore/BooleanObject.h>
#include <JavaScriptCore/ButterflyInlines.h>
#include <JavaScriptCore/DateInstance.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/GenericTypedArrayViewInlines.h>
#include <JavaScriptCore/IndexingTypeInlines.h>
#include <JavaScriptCore/JSArrayInlines.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSDataView.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSONCacheInlines.h>
#include <JavaScriptCore/JSSetInlines.h>
#include <JavaScriptCore/JSSetIterator.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/JSWebAssemblyMemory.h>
#include <JavaScriptCore/JSWebAssemblyModule.h>
#include <JavaScriptCore/NumberObject.h>
#include <JavaScriptCore/ObjectConstructorInlines.h>
#include <JavaScriptCore/OwedOutOfMemoryError.h>
#include <JavaScriptCore/PropertyNameArray.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/TypedArrayInlines.h>
#include <JavaScriptCore/WasmModule.h>
#include <JavaScriptCore/YarrFlags.h>
#include <wtf/UnalignedAccess.h>

// What src/jsc/bindgen/clone.rs declares. A function here is safe to call with any value of the Rust types of its parameters.
// What is an `Input` there can change at any time, so nothing here depends on two reads of it to agree.

namespace WebCore {

using namespace JSC;

using Bytes = FfiSlice<uint8_t>;
using TransferList = Vector<Strong<JSObject>>;
using Ports = Vector<RefPtr<MessagePort>>;

static std::span<const uint8_t> span(const Bytes& bytes) { return { bytes.ptr, bytes.len }; }
static Bytes bytes(std::span<const uint8_t> span) { return { span.data(), span.size() }; }

template<typename Enum>
static constexpr bool countUpFromZero(std::initializer_list<Enum> values)
{
    return std::ranges::all_of(values, [next = 0](Enum value) mutable { return static_cast<int>(value) == next++; });
}

// As clone.rs has them.
static_assert([] { using enum ErrorType; return countUpFromZero({ Error, EvalError, RangeError, ReferenceError, SyntaxError, TypeError, URIError }); }());
static_assert([] { using enum CryptoKeyType; return countUpFromZero({ Public, Private, Secret }) && static_cast<int>(Secret) == cryptoKeyTypeMaximumValue; }());
static_assert([] { using enum CryptoKeyClass; return countUpFromZero({ AES, AKP, EC, HMAC, OKP, RSA, Raw }); }());
static_assert([] {
    using enum CryptoAlgorithmIdentifier;
    return countUpFromZero({ None, RSAES_PKCS1_v1_5, RSASSA_PKCS1_v1_5, RSA_PSS, RSA_OAEP, ECDSA, ECDH, AES_CTR, AES_CBC, AES_GCM, AES_CFB, AES_KW, HMAC, SHA_1, SHA_224, SHA_256, SHA_384, SHA_512,
        SHA3_256, SHA3_384, SHA3_512, HKDF, PBKDF2, Ed25519, X25519, ChaCha20_Poly1305, ML_DSA_44, ML_DSA_65, ML_DSA_87, ML_KEM_768, ML_KEM_1024 });
}());

// Whether a name is worth a place in the cache of identifiers.
enum class NameIs : uint8_t {
    Common,
    Rare,
};

// Latin-1, or UTF-16 at any alignment.
struct Text {
    Bytes bytes;
    bool is8Bit;

    std::span<const Latin1Character> span8() const { return byteCast<Latin1Character>(span(bytes)); }

    template<typename CharacterType> RefPtr<StringImpl> tryCopy() const
    {
        std::span<CharacterType> characters;
        auto impl = StringImpl::tryCreateUninitialized(bytes.len / sizeof(CharacterType), characters);
        memcpySpan(asWritableBytes(characters), asBytes(span(bytes).first(characters.size_bytes())));
        return impl;
    }

    // Null if there is no memory for it.
    String tryCopy() const { return is8Bit ? tryCopy<Latin1Character>() : tryCopy<char16_t>(); }

    String copy() const
    {
        String result = tryCopy();
        RELEASE_ASSERT_RESOURCE_AVAILABLE(!result.isNull(), MemoryExhaustion, "Crash intentionally because memory is exhausted.");
        return result;
    }

    Identifier identifier(VM& vm, NameIs guess = NameIs::Common) const
    {
        if (is8Bit) [[likely]]
            return guess == NameIs::Common ? Identifier::fromString(vm, vm.jsonCache().makeIdentifier(vm, span8())) : Identifier::fromString(vm, span8());
        Vector<char16_t, 32> aligned(bytes.len / sizeof(char16_t));
        memcpySpan(asWritableBytes(aligned.mutableSpan()), asBytes(span(bytes).first(aligned.sizeInBytes())));
        return Identifier::fromString(vm, aligned.span());
    }
};

struct Names;
struct Parts;
extern "C" void Bun__CloneNames__push(Names&, const StringImpl&, uint32_t hash, PropertyOffset);
extern "C" void Bun__CloneNames__pushIndex(Names&, uint32_t);
extern "C" void Bun__CloneParts__push(Parts&, const uint8_t*, size_t);

static void push(Names& names, const StringImpl& name, PropertyOffset offset) { Bun__CloneNames__push(names, name, name.hash(), offset); }
static void push(Parts& parts, std::span<const uint8_t> part) { Bun__CloneParts__push(parts, part.data(), part.size()); }

// Roots

struct Roots;
struct Workspace;
extern "C" void Bun__CloneRoots__push(const Roots&, EncodedJSValue);
extern "C" Workspace* Bun__CloneWorkspace__create();
extern "C" void Bun__CloneWorkspace__destroy(Workspace*);
extern "C" void Bun__CloneWorkspace__visit(const Workspace&, AbstractSlotVisitor&);
extern "C" void Bun__CloneWorkspace__forget(const Workspace&, JSC::Heap&);
extern "C" void Bun__CloneWorkspace__trim(const Workspace&);

using Values = FfiSlice<EncodedJSValue>;

static std::span<const EncodedJSValue> span(const Values& values) { return { values.ptr, values.len }; }

class WorkspaceOwner final : public HeapObserver {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(WorkspaceOwner);

public:
    explicit WorkspaceOwner(JSC::Heap& heap)
        : m_heap(heap)
    {
        m_heap.addObserver(this);
    }

    ~WorkspaceOwner() final
    {
        m_heap.removeObserver(this);
        Bun__CloneWorkspace__destroy(workspace);
    }

    Workspace* const workspace { Bun__CloneWorkspace__create() };

private:
    void willGarbageCollect() final {}
    void visitRoots(AbstractSlotVisitor& visitor) final { Bun__CloneWorkspace__visit(*workspace, visitor); }

    void didGarbageCollect(CollectionScope scope) final
    {
        Bun__CloneWorkspace__forget(*workspace, m_heap);
        m_shouldTrim |= scope == CollectionScope::Full;
    }

    void clearCachesInEpilogue() final
    {
        if (std::exchange(m_shouldTrim, false))
            Bun__CloneWorkspace__trim(*workspace);
    }

    JSC::Heap& m_heap;
    bool m_shouldTrim { false };
};

static NEVER_INLINE void createWorkspace(VM& vm) { clientData(vm)->structuredCloneWorkspace = makeUnique<WorkspaceOwner>(vm.heap); }

extern "C" const Workspace* Bun__Clone__workspace(JSGlobalObject* globalObject)
{
    auto& owner = clientData(globalObject->vm())->structuredCloneWorkspace;
    if (!owner) [[unlikely]]
        createWorkspace(globalObject->vm());
    return static_cast<WorkspaceOwner&>(*owner).workspace;
}

extern "C" void Bun__Clone__visit(AbstractSlotVisitor& visitor, const Values& values)
{
    for (EncodedJSValue value : span(values))
        visitor.appendUnbarriered(JSValue::decode(value));
}

extern "C" bool Bun__Clone__hasSurvived(JSC::Heap& heap, JSCell* cell) { return heap.isMarked(cell); }

// What a value is

enum class Class : uint8_t {
    Other,
    Date,
    Boxed,
    Error,
    MessagePort,
    CryptoKey,
    WasmModule,
    WasmMemory,
    DOMException,
    X509Certificate,
    KeyObject,
};

extern "C" Class Bun__Clone__classOf(JSObject* object)
{
    for (const ClassInfo* info = object->classInfo(); info; info = info->parentClass) {
        if (info == DateInstance::info())
            return Class::Date;
        if (info == ErrorInstance::info())
            return Class::Error;
        if (info == BooleanObject::info() || info == StringObject::info() || info == NumberObject::info() || info == BigIntObject::info())
            return Class::Boxed;
        if (info == JSMessagePort::info())
            return Class::MessagePort;
        if (info == JSCryptoKey::info())
            return Class::CryptoKey;
        if (info == JSWebAssemblyModule::info())
            return Class::WasmModule;
        if (info == JSWebAssemblyMemory::info())
            return Class::WasmMemory;
        if (info == JSDOMException::info())
            return Class::DOMException;
        if (info == Bun::JSX509Certificate::info())
            return Class::X509Certificate;
        if (info == Bun::JSKeyObject::info())
            return Class::KeyObject;
    }
    return Class::Other;
}

extern "C" bool Bun__Clone__isMarkedAsUncloneable(JSGlobalObject* globalObject, JSObject* object)
{
    VM& vm = globalObject->vm();
    return object->structure()->hasNonEnumerableProperties() && object->getDirect(vm, builtinNames(vm).isUncloneablePrivateName());
}

extern "C" bool Bun__Clone__isMarkedAsUntransferable(JSGlobalObject* globalObject, JSObject* object)
{
    VM& vm = globalObject->vm();
    return !!object->getDirect(vm, builtinNames(vm).isUntransferablePrivateName());
}

extern "C" bool Bun__Clone__clonesAsPlainObject(JSGlobalObject* globalObject, JSObject* object)
{
    const ClassInfo* info = object->classInfo();
    if (info == JSFinalObject::info() || info == Zig::NapiPrototype::info() || info == ObjectPrototype::info() || Bun::isProcessEnvClassInfo(info) || AOT::PropertyWalk::isCompiledObject(object))
        return true;
    VM& vm = globalObject->vm();
    if (!vm.hasCompiledCode()) [[likely]]
        return false;
    AOT::PropertyWalk::materializeLazyProperties(vm, object);
    return object->classInfo() == JSFinalObject::info();
}

extern "C" JSGlobalObject* Bun__Clone__defaultGlobal(JSGlobalObject* globalObject) { return defaultGlobalObject(globalObject); }

extern "C" bool Bun__Clone__mayHaveToStop(JSGlobalObject* globalObject)
{
    auto& traps = globalObject->vm().traps();
    return traps.maybeNeedHandling() | traps.needsOutOfMemoryError();
}

extern "C" bool Bun__Clone__checkOutOfMemory(JSGlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    return !throwOutOfMemoryErrorIfOwed(vm, globalObject, scope);
}

static NEVER_INLINE EncodedJSValue throwOutOfMemory(JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    throwOutOfMemoryError(globalObject, scope);
    return {};
}

// Strings

extern "C" const StringImpl* Bun__Clone__resolvedString(JSString* string) { return string->tryGetValueImpl(); }

extern "C" const StringImpl* Bun__Clone__resolveString(JSGlobalObject* globalObject, JSString* string)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    (void)string->value(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return string->tryGetValueImpl();
}

extern "C" bool Bun__Clone__ownsItsCharacters(JSString* string)
{
    auto* impl = string->tryGetValueImpl();
    return impl && !impl->isSubString();
}

extern "C" uint32_t Bun__Clone__hash(const StringImpl& string) { return string.hash(); }

// The atom of a 16-bit string that could be an 8-bit one.
extern "C" bool Bun__Clone__atomIfLatin1(JSGlobalObject* globalObject, StringImpl& string, Bun::OwnedString& atom)
{
    if (string.is8Bit() || string.isAtom() || !WTF::charactersAreAllLatin1(string.span16()))
        return false;
    atom = Bun::toStringRef(Identifier::fromString(globalObject->vm(), String(string)).string());
    return true;
}

static NEVER_INLINE EncodedJSValue createAnyString(JSGlobalObject* globalObject, const uint8_t* characters, size_t byteLength, bool is8Bit)
{
    Text text { { characters, byteLength }, is8Bit };
    RefPtr impl = is8Bit ? text.tryCopy<Latin1Character>() : text.tryCopy<char16_t>();
    if (!impl) [[unlikely]]
        return throwOutOfMemory(globalObject);
    if (byteLength > 3) [[likely]]
        return JSValue::encode(jsNontrivialString(globalObject->vm(), String(WTF::move(impl))));
    return JSValue::encode(jsString(globalObject->vm(), String(WTF::move(impl))));
}

template<typename Word>
static void copyFirstAndLast(uint8_t* to, const uint8_t* from, size_t length)
{
    WTF::unalignedStore(to, WTF::unalignedLoad<Word>(from));
    WTF::unalignedStore(to + length - sizeof(Word), WTF::unalignedLoad<Word>(from + length - sizeof(Word)));
}

extern "C" EncodedJSValue Bun__Clone__createString(JSGlobalObject* globalObject, const uint8_t* characters, size_t byteLength, bool is8Bit)
{
    if (!is8Bit || byteLength - 1 >= 32)
        return createAnyString(globalObject, characters, byteLength, is8Bit);
    if (byteLength == 1)
        return JSValue::encode(jsSingleCharacterString(globalObject->vm(), byteCast<Latin1Character>(*characters)));
    std::span<Latin1Character> room;
    Ref impl = StringImpl::createUninitialized(byteLength, room);
    auto* to = byteCast<uint8_t>(room).data();
    if (byteLength >= 16)
        copyFirstAndLast<std::array<uint64_t, 2>>(to, characters, byteLength);
    else if (byteLength >= 8)
        copyFirstAndLast<uint64_t>(to, characters, byteLength);
    else if (byteLength >= 4)
        copyFirstAndLast<uint32_t>(to, characters, byteLength);
    else
        copyFirstAndLast<uint16_t>(to, characters, byteLength);
    return JSValue::encode(jsNontrivialString(globalObject->vm(), String(WTF::move(impl))));
}

extern "C" bool Bun__Clone__belongsToItsThread(const StringImpl& string) { return Bun::belongsToItsThread(string); }

extern "C" StringImpl* Bun__Clone__tryShare(StringImpl& string)
{
    if (!Bun::belongsToItsThread(string))
        return &Bun::makeThreadShareable(string).leakRef();
    String copy = Text { bytes(string.is8Bit() ? asBytes(string.span8()) : asBytes(string.span16())), string.is8Bit() }.tryCopy();
    return copy.isNull() ? nullptr : &Bun::makeThreadShareable(*copy.impl()).leakRef();
}

// The sender has been charged for it, but now this heap keeps it alive, too.
extern "C" EncodedJSValue Bun__Clone__adoptString(JSGlobalObject* globalObject, StringImpl* string)
{
    size_t cost = std::max(string->cost(), string->costDuringGC());
    JSString* result = jsString(globalObject->vm(), String(adoptRef(*string)));
    globalObject->vm().heap.reportExtraMemoryAllocated(result, cost);
    return JSValue::encode(result);
}

// Reading properties

extern "C" uint32_t Bun__Clone__structureID(JSObject* object) { return object->structureID().bits(); }
extern "C" EncodedJSValue Bun__Clone__structure(JSObject* object) { return JSValue::encode(object->structure()); }
extern "C" bool Bun__Clone__hasElements(JSObject* object) { return hasIndexedProperties(object->indexingType()) && object->canHaveExistingOwnIndexedProperties(); }

enum class Listing : uint8_t {
    None,
    OfStructure,
    OfObject,
};

extern "C" Listing Bun__Clone__listing(JSFinalObject* object)
{
    Structure* structure = object->structure();
    if (structure->typeInfo().overridesGetOwnPropertySlot() || structure->typeInfo().overridesAnyFormOfGetOwnPropertyNames() || structure->hasNonReifiedStaticProperties())
        return Listing::None;
    return structure->isDictionary() ? Listing::OfObject : Listing::OfStructure;
}

extern "C" void Bun__Clone__listSlots(JSGlobalObject* globalObject, JSFinalObject* object, Names& names)
{
    object->structure()->forEachProperty(globalObject->vm(), [&](const PropertyTableEntry& entry) {
        if (!(entry.attributes() & PropertyAttribute::DontEnum) && !entry.key()->isSymbol())
            push(names, *entry.key(), entry.offset());
        return true;
    });
}

extern "C" void Bun__Clone__listIndices(JSFinalObject* object, Names& names)
{
    if (!hasAnyArrayStorage(object->indexingType())) {
        for (unsigned i = 0; i < object->getArrayLength(); ++i) {
            if (object->tryGetIndexQuickly(i))
                Bun__CloneNames__pushIndex(names, i);
        }
        return;
    }
    ArrayStorage* storage = object->butterfly()->arrayStorage();
    for (unsigned i = 0; i < std::min(storage->length(), storage->vectorLength()); ++i) {
        if (storage->m_vector[i])
            Bun__CloneNames__pushIndex(names, i);
    }
    if (SparseArrayValueMap* map = storage->m_sparseMap.get()) {
        Vector<unsigned> indices;
        for (auto& entry : *map) {
            if (!(entry.attributes() & PropertyAttribute::DontEnum))
                indices.append(entry.index());
        }
        std::ranges::sort(indices);
        for (unsigned index : indices)
            Bun__CloneNames__pushIndex(names, index);
    }
}

// The offset of a name is where `values` has its value.
extern "C" bool Bun__Clone__listCompiledFields(JSGlobalObject* globalObject, JSObject* object, Names& names, const Roots& values, PropertyOffset nextIndex)
{
#if ENABLE(AOT)
    return AOT::PropertyWalk::Result::Completed == AOT::PropertyWalk::forEachOwnProperty(globalObject->vm(), object, AOT::PropertyWalk::Filter::EnumerableStrings, [&](const AOT::PropertyWalk::OwnProperty& property) {
        push(names, *property.name, nextIndex++);
        Bun__CloneRoots__push(values, JSValue::encode(property.value));
        return IterationStatus::Continue;
    });
#else
    return false;
#endif
}

extern "C" bool Bun__Clone__listNames(JSGlobalObject* globalObject, JSObject* object, Names& names)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    PropertyNameArrayBuilder found(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
    if (object->inherits<JSArray>())
        object->getOwnNonIndexPropertyNames(globalObject, found, DontEnumPropertiesMode::Exclude);
    else
        object->methodTable()->getOwnPropertyNames(object, globalObject, found, DontEnumPropertiesMode::Exclude);
    RETURN_IF_EXCEPTION(scope, false);
    for (auto& name : found)
        push(names, *name.impl(), invalidOffset);
    return true;
}

// For an array, a Map or a Set.
extern "C" bool Bun__Clone__mayHaveNames(JSObject* collection)
{
    Structure* structure = collection->structure();
    if (structure->maxOffset() != invalidOffset || structure->hasNonReifiedStaticProperties())
        return true;
    return collection->type() != ArrayType && (collection->type() == DerivedArrayType || hasIndexedProperties(structure->indexingType()));
}

extern "C" EncodedJSValue Bun__Clone__slot(JSFinalObject* object, PropertyOffset offset)
{
    return object->structure()->isValidOffset(offset) ? JSValue::encode(object->getDirect(offset)) : EncodedJSValue {};
}

extern "C" uint32_t Bun__Clone__inlineSize(JSFinalObject* object) { return object->structure()->inlineSize(); }
extern "C" uint32_t Bun__Clone__inlineCapacityOf(JSFinalObject* object) { return object->structure()->inlineCapacity(); }

// Below the inline capacity.
extern "C" EncodedJSValue Bun__Clone__inlineSlot(JSFinalObject* object, uint32_t index) { return JSValue::encode(object->inlineStorage()[index].get()); }
extern "C" void Bun__Clone__setInlineSlot(JSGlobalObject* globalObject, JSFinalObject* object, uint32_t index, EncodedJSValue value) { object->inlineStorage()[index].set(globalObject->vm(), object, JSValue::decode(value)); }

extern "C" EncodedJSValue Bun__Clone__callGetter(JSGlobalObject* globalObject, JSObject* object, GetterSetter* accessor)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue result = accessor->callGetter(globalObject, object);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(result);
}

extern "C" EncodedJSValue Bun__Clone__getOwnProperty(JSGlobalObject* globalObject, JSObject* object, const Text& name, StringImpl* atomOrNull)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    Identifier identifier = atomOrNull ? Identifier::fromString(vm, String(*atomOrNull)) : name.identifier(vm);
    PropertySlot slot(object, PropertySlot::InternalMethodType::Get);
    bool found = object->methodTable()->getOwnPropertySlot(object, globalObject, identifier, slot);
    RETURN_IF_EXCEPTION(scope, {});
    if (!found)
        return {};
    RELEASE_AND_RETURN(scope, JSValue::encode(slot.getValue(globalObject, identifier)));
}

extern "C" uint32_t Bun__Clone__arrayLength(JSArray* array) { return array->length(); }

// As JSObject::getOwnPropertySlotByIndex() finds it, for a final object or an array.
static NEVER_INLINE EncodedJSValue elementInAnyStorage(JSObject* object, uint32_t index)
{
    if (JSValue value = object->tryGetIndexQuickly(index))
        return JSValue::encode(value);
    if (!hasAnyArrayStorage(object->indexingType()))
        return {};
    ArrayStorage* storage = object->butterfly()->arrayStorage();
    SparseArrayValueMap* map = storage->m_sparseMap.get();
    if (!map || index >= storage->length() || index < storage->vectorLength())
        return {};
    auto entry = map->find(index);
    return entry == map->notFound() ? EncodedJSValue {} : JSValue::encode(entry->get());
}

extern "C" EncodedJSValue Bun__Clone__element(JSObject* object, uint32_t index)
{
    if (hasContiguous(object->indexingType()) && index < object->butterfly()->publicLength()) [[likely]]
        return JSValue::encode(object->butterfly()->contiguous().atUnsafe(index).get());
    return elementInAnyStorage(object, index);
}

extern "C" uint32_t Bun__Clone__vectorLength(JSArray* array) { return array->getVectorLength(); }

static SparseArrayValueMap* sparseMapOf(JSArray* array) { return hasAnyArrayStorage(array->indexingType()) ? array->butterfly()->arrayStorage()->m_sparseMap.get() : nullptr; }

extern "C" uint32_t Bun__Clone__sparseCount(JSArray* array)
{
    SparseArrayValueMap* map = sparseMapOf(array);
    return map ? map->size() : 0;
}

extern "C" void Bun__Clone__listSparseIndices(JSArray* array, uint32_t first, Names& names)
{
    Vector<unsigned> indices;
    if (SparseArrayValueMap* map = sparseMapOf(array)) {
        for (auto& entry : *map) {
            if (entry.index() >= first)
                indices.append(entry.index());
        }
    }
    std::ranges::sort(indices);
    for (unsigned index : indices)
        Bun__CloneNames__pushIndex(names, index);
}

// No index from `index` up to the result has an element.
extern "C" uint32_t Bun__Clone__skipHoles(JSArray* array, uint32_t index, uint32_t end)
{
    for (unsigned endOfVector = std::min(end, array->getVectorLength()); index < endOfVector; ++index) {
        if (array->tryGetIndexQuickly(index))
            return index;
    }
    SparseArrayValueMap* map = sparseMapOf(array);
    if (!map || index == end)
        return end;
    // Going through the whole map is cheaper once the gap is longer than the map.
    for (size_t probes = map->size(); probes && index < end; --probes, ++index) {
        if (map->contains(index))
            return index;
    }
    for (auto& entry : *map) {
        if (entry.index() >= index)
            end = std::min(end, entry.index());
    }
    return end;
}

enum class Storage : uint8_t {
    Other,
    Int32,
    Double,
    Contiguous,
};

extern "C" Storage Bun__Clone__storage(JSArray* array, FfiSlice<uint64_t>& elements)
{
    IndexingType type = array->indexingType();
    if (!hasInt32(type) && !hasDouble(type) && !hasContiguous(type))
        return Storage::Other;
    elements = { std::bit_cast<const uint64_t*>(array->butterfly()->contiguous().data()), array->length() };
    return hasContiguous(type) ? Storage::Contiguous : hasInt32(type) ? Storage::Int32
                                                                      : Storage::Double;
}

extern "C" EncodedJSValue Bun__Clone__mapEntries(JSGlobalObject* globalObject, JSMap* map)
{
    return JSValue::encode(JSMapIterator::create(globalObject->vm(), globalObject->mapIteratorStructure(), map, IterationKind::Entries));
}

extern "C" EncodedJSValue Bun__Clone__setEntries(JSGlobalObject* globalObject, JSSet* set)
{
    return JSValue::encode(JSSetIterator::create(globalObject->vm(), globalObject->setIteratorStructure(), set, IterationKind::Keys));
}

extern "C" EncodedJSValue Bun__Clone__nextEntry(JSGlobalObject* globalObject, JSObject* iterator, EncodedJSValue& value)
{
    if (auto* setIterator = dynamicDowncast<JSSetIterator>(iterator))
        return JSValue::encode(setIterator->nextWithAdvance(globalObject->vm()));
    auto entry = uncheckedDowncast<JSMapIterator>(iterator)->nextWithAdvance(globalObject->vm());
    value = JSValue::encode(entry.value);
    return JSValue::encode(entry.key);
}

// The entries that an iterator gets to next, where they are. Deleted ones are among them.
struct Upcoming {
    const EncodedJSValue* first;
    uint32_t firstEntry;
    uint32_t count;
    uint32_t stride;
    bool hasValues;
    EncodedJSValue deleted;
    JSCell* storage;
};

template<typename Traits, typename Iterator>
static void findUpcoming(VM& vm, Iterator* iterator, Upcoming& upcoming)
{
    using Helper = JSOrderedHashTableHelper<Traits>;
    JSCell* cell = iterator->tryGetStorage();
    if (!cell || Helper::isCompact(*cell) || cell == vm.orderedHashTableSentinel() || Helper::isObsolete(Helper::ordinary(*cell)))
        return;
    auto& storage = Helper::ordinary(*cell);
    unsigned first = Helper::entryDataStartIndex(Helper::dataTableStartIndex(Helper::capacity(storage)), iterator->entry());
    upcoming = {
        std::bit_cast<const EncodedJSValue*>(storage.toButterfly()->contiguous().data()) + first,
        iterator->entry(),
        Helper::usedCapacity(storage) - iterator->entry(),
        Traits::EntrySize,
        Traits::hasValueData,
        JSValue::encode(vm.orderedHashTableDeletedValue()),
        cell,
    };
}

extern "C" void Bun__Clone__upcomingEntries(JSGlobalObject* globalObject, JSObject* iterator, Upcoming& upcoming)
{
    if (auto* setIterator = dynamicDowncast<JSSetIterator>(iterator))
        return findUpcoming<SetTraits>(globalObject->vm(), setIterator, upcoming);
    findUpcoming<MapTraits>(globalObject->vm(), uncheckedDowncast<JSMapIterator>(iterator), upcoming);
}

// To an entry that was upcoming in `storage`, or to the one after them.
extern "C" void Bun__Clone__moveToEntry(JSGlobalObject* globalObject, JSObject* iterator, JSCell* storage, uint32_t entry)
{
    auto move = [&](auto* iterator) {
        if (iterator->tryGetStorage() == storage)
            iterator->setEntry(globalObject->vm(), entry);
    };
    if (auto* setIterator = dynamicDowncast<JSSetIterator>(iterator))
        return move(setIterator);
    move(uncheckedDowncast<JSMapIterator>(iterator));
}

// Creating objects

static Structure* emptyStructure(JSGlobalObject* globalObject, size_t propertyCount)
{
    // As for an object literal: all of the room in the cell is used, and cells grow in steps of two properties.
    unsigned capacity = std::min<size_t>(roundUpToMultipleOf<2>(propertyCount), JSFinalObject::maxInlineCapacity);
    if (!capacity || capacity == JSFinalObject::defaultInlineCapacity)
        return globalObject->objectStructureForObjectConstructor();
    size_t cellSize = MarkedSpace::optimalSizeFor(JSFinalObject::allocationSize(capacity));
    capacity = std::min<size_t>((cellSize - JSFinalObject::allocationSize(0)) / sizeof(EncodedJSValue), JSFinalObject::maxInlineCapacity);
    return globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), capacity);
}

static bool makesDictionary(size_t propertyCount) { return propertyCount > Structure::s_maxTransitionLength + 1; }
static size_t slotCount(Structure* structure) { return numberOfSlotsForMaxOffset(structure->maxOffset(), structure->inlineCapacity()); }

extern "C" EncodedJSValue Bun__Clone__createEmptyObject(JSGlobalObject* globalObject, size_t propertyCount)
{
    VM& vm = globalObject->vm();
    if (!propertyCount)
        return JSValue::encode(constructEmptyObject(globalObject));
    JSObject* object = JSFinalObject::create(vm, emptyStructure(globalObject, propertyCount));
    if (makesDictionary(propertyCount))
        object->convertToDictionary(vm);
    return JSValue::encode(object);
}

extern "C" bool Bun__Clone__putProperty(JSGlobalObject* globalObject, JSObject* object, const Text& name, NameIs guess, EncodedJSValue value)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (auto index = name.is8Bit ? parseIndex(name.span8()) : std::nullopt)
        object->putDirectIndex(globalObject, *index, JSValue::decode(value));
    else
        object->putDirectMayBeIndex(globalObject, name.identifier(vm, guess), JSValue::decode(value));
    return !scope.exception();
}

// The name is made an atom once, however many objects have it.
extern "C" bool Bun__Clone__putPropertyNamedBy(JSGlobalObject* globalObject, JSObject* object, JSString* name, EncodedJSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto* impl = name->tryGetValueImpl();
    RefPtr latin1IfPossible = impl && !impl->is8Bit() && !impl->isAtom() ? AtomStringImpl::add(impl->span16()) : nullptr;
    Identifier identifier = name->toIdentifier(globalObject);
    RETURN_IF_EXCEPTION(scope, false);
    object->putDirectMayBeIndex(globalObject, identifier, JSValue::decode(value));
    return !scope.exception();
}

extern "C" bool Bun__Clone__deleteProperty(JSGlobalObject* globalObject, JSFinalObject* object, const Text& name)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSCell::deleteProperty(object, globalObject, name.identifier(globalObject->vm()));
    return !scope.exception();
}

extern "C" EncodedJSValue Bun__Clone__emptyShape(JSGlobalObject* globalObject, size_t propertyCount)
{
    return makesDictionary(propertyCount) ? EncodedJSValue {} : JSValue::encode(emptyStructure(globalObject, propertyCount));
}

static NEVER_INLINE Structure* findAmongTransitions(VM& vm, Structure* shape, std::span<const Latin1Character> name)
{
    if (Structure* next = vm.jsonCache().getTransition(shape, name))
        return next;
    if (shape->isDictionary())
        return nullptr;
    PropertyOffset offset;
    AtomStringImpl* cached = vm.jsonCache().existingIdentifier(vm, name);
    RefPtr found = cached ? nullptr : AtomStringImpl::lookUp(name);
    if (!cached && !found)
        return nullptr;
    Structure* next = Structure::addPropertyTransitionToExistingStructure(shape, cached ? cached : found.get(), 0, offset);
    if (next && (!vm.mayHaveUncacheableTransitions() || next->isCacheableTransitionFrom(shape)))
        vm.jsonCache().addTransition(shape, next, name);
    return next;
}

// As JSON.parse finds it.
extern "C" EncodedJSValue Bun__Clone__existingShapeWith(JSGlobalObject* globalObject, Structure* shape, const Bytes& latin1Name)
{
    VM& vm = globalObject->vm();
    auto name = byteCast<Latin1Character>(span(latin1Name));
    Structure* next = shape->trySingleTransition();
    if (!next)
        next = findAmongTransitions(vm, shape, name);
    else if (next->transitionKind() != TransitionKind::PropertyAddition || next->transitionPropertyAttributes() || !WTF::equal(next->transitionPropertyName(), name) || next->transitionPropertyName()->isSymbol())
        return {};
    if (!next || (vm.mayHaveUncacheableTransitions() && !next->isCacheableTransitionFrom(shape)))
        return {};
    PropertyOffset nextOffset = shape->maxOffset() + 1;
    return next->transitionOffset() == (nextOffset == static_cast<PropertyOffset>(shape->inlineCapacity()) ? firstOutOfLineOffset : nextOffset) ? JSValue::encode(next) : EncodedJSValue {};
}

extern "C" EncodedJSValue Bun__Clone__shapeOf(JSFinalObject* object)
{
    Structure* structure = object->structure();
    return checkStructureForClone(structure) && !structure->hasAnyKindOfGetterSetterProperties() ? JSValue::encode(structure) : EncodedJSValue {};
}

extern "C" size_t Bun__Clone__shapeLength(Structure* shape) { return slotCount(shape); }

template<typename ValueAt>
static Butterfly* createOutOfLineStorage(VM& vm, Structure* shape, const ValueAt& valueAt)
{
    Butterfly* butterfly = Butterfly::create(vm, nullptr, 0, shape->outOfLineCapacity(), false, IndexingHeader(), 0);
    for (size_t i = 0, first = shape->inlineCapacity(), count = shape->outOfLineSize(); i < count; ++i)
        butterfly->propertyStorage()[offsetInOutOfLineStorage(firstOutOfLineOffset + i)].setWithoutWriteBarrier(valueAt(first + i));
    return butterfly;
}

extern "C" size_t Bun__Clone__inlineCapacity(Structure* shape) { return shape->inlineCapacity(); }

static Structure* structureForNewObject(VM& vm, Structure* shape) { return shape->isDictionary() ? Structure::toCacheableDictionaryTransition(vm, shape) : shape; }

static NEVER_INLINE JSFinalObject* createObjectWithButterfly(VM& vm, Structure* shape, std::span<const EncodedJSValue> values)
{
    RELEASE_ASSERT(values.size() == slotCount(shape) && values.size() > shape->inlineCapacity());
    Butterfly* butterfly = createOutOfLineStorage(vm, shape, [&](size_t i) { return JSValue::decode(values[i]); });
    return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, butterfly, std::bit_cast<const WriteBarrierBase<Unknown>*>(values.data()));
}

// The first `count` are values. Empty ones follow, up to the inline capacity.
extern "C" EncodedJSValue Bun__Clone__createObject(JSGlobalObject* globalObject, Structure* shape, const Values& values, size_t count)
{
    VM& vm = globalObject->vm();
    if (values.len == shape->inlineCapacity() && static_cast<size_t>(shape->maxOffset() + 1) == count) [[likely]]
        return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, nullptr, std::bit_cast<const WriteBarrierBase<Unknown>*>(values.ptr)));
    return JSValue::encode(createObjectWithButterfly(vm, structureForNewObject(vm, shape), span(values)));
}

static const WriteBarrierBase<Unknown>* undefinedThenEmpty(size_t count)
{
    static constexpr auto values = [] {
        std::array<EncodedJSValue, 2 * firstOutOfLineOffset> values {};
        std::fill_n(values.begin(), firstOutOfLineOffset, JSValue::ValueUndefined);
        return values;
    }();
    return std::bit_cast<const WriteBarrierBase<Unknown>*>(values.data() + firstOutOfLineOffset - count);
}

static NEVER_INLINE JSFinalObject* createBlankObjectWithButterfly(VM& vm, Structure* shape)
{
    Butterfly* butterfly = createOutOfLineStorage(vm, shape, [](size_t) { return jsUndefined(); });
    return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, butterfly, undefinedThenEmpty(shape->inlineCapacity()));
}

extern "C" EncodedJSValue Bun__Clone__createBlankObject(JSGlobalObject* globalObject, Structure* shape)
{
    PropertyOffset maxOffset = shape->maxOffset();
    if (isInlineOffset(maxOffset)) [[likely]]
        return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(globalObject->vm(), shape, nullptr, undefinedThenEmpty(maxOffset + 1)));
    return JSValue::encode(createBlankObjectWithButterfly(globalObject->vm(), structureForNewObject(globalObject->vm(), shape)));
}

// The names differ, none is that of an element, and something keeps them alive.
static Structure* createDictionary(JSGlobalObject* globalObject, std::span<UniquedStringImpl* const> names)
{
    RELEASE_ASSERT(makesDictionary(names.size()));
    return Structure::createForOneObject(globalObject->vm(), emptyStructure(globalObject, names.size()), names);
}

class Dictionary {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(Dictionary);

public:
    explicit Dictionary(size_t propertyCount)
        : m_set(FillWith {}, roundUpToPowerOfTwo(propertyCount) * 2, nullptr)
    {
        m_names.reserveInitialCapacity(propertyCount);
    }

    ~Dictionary()
    {
        for (auto* name : m_names)
            name->deref();
    }

    bool tryAdd(Identifier&& name)
    {
        if (m_names.size() * 2 == m_set.size() || parseIndex(name))
            return false;
        size_t mask = m_set.size() - 1;
        size_t index = (std::bit_cast<uintptr_t>(name.impl()) * 0x9E3779B97F4A7C15 >> 24) & mask;
        for (; m_set[index]; index = (index + 1) & mask) {
            if (m_set[index] == name.impl())
                return false;
        }
        m_set[index] = name.impl();
        m_names.append(name.releaseImpl().leakRef());
        return true;
    }

    std::span<UniquedStringImpl* const> names() const { return m_names.span(); }

private:
    Vector<UniquedStringImpl*> m_names;
    Vector<UniquedStringImpl*> m_set;
};

extern "C" Dictionary* Bun__Clone__tryStartDictionary(size_t propertyCount) { return makesDictionary(propertyCount) ? new Dictionary(propertyCount) : nullptr; }
extern "C" void Bun__Clone__deleteDictionary(Dictionary* dictionary) { delete dictionary; }

extern "C" bool Bun__Clone__tryAddToDictionary(JSGlobalObject* globalObject, Dictionary& dictionary, const Text& name)
{
    return dictionary.tryAdd(name.identifier(globalObject->vm(), NameIs::Rare));
}

extern "C" EncodedJSValue Bun__Clone__createObjectOfDictionary(JSGlobalObject* globalObject, const Dictionary& dictionary, const Values& values)
{
    return JSValue::encode(createObjectWithButterfly(globalObject->vm(), createDictionary(globalObject, dictionary.names()), span(values)));
}

extern "C" EncodedJSValue Bun__Clone__shapeOfDictionary(JSGlobalObject* globalObject, const Dictionary& dictionary) { return JSValue::encode(createDictionary(globalObject, dictionary.names())); }

// Null if there is no memory, or if arrays of this realm have no such storage. `fill` writes `length` elements.
template<typename Fill>
static JSArray* tryCreateArray(JSGlobalObject* globalObject, IndexingType type, size_t length, const Fill& fill)
{
    VM& vm = globalObject->vm();
    Structure* structure = globalObject->arrayStructureForIndexingTypeDuringAllocation(type);
    if (structure->indexingType() != type || length > MAX_STORAGE_VECTOR_LENGTH) [[unlikely]]
        return nullptr;
    ASSERT(!structure->outOfLineCapacity());
    unsigned vectorLength = Butterfly::optimalContiguousVectorLength(static_cast<size_t>(0), length);
    void* memory = vm.auxiliarySpace().allocate(vm, Butterfly::totalSize(0, 0, true, vectorLength * sizeof(EncodedJSValue)), nullptr, AllocationFailureMode::ReturnNull);
    if (!memory) [[unlikely]]
        return nullptr;
    Butterfly* butterfly = Butterfly::fromBase(memory, 0, 0);
    butterfly->setVectorLength(vectorLength);
    butterfly->setPublicLength(length);
    fill(std::span { std::bit_cast<uint64_t*>(butterfly->contiguous().data()), length });
    Butterfly::clearRange(type, butterfly, length, vectorLength);
    return JSArray::createWithButterfly(vm, nullptr, structure, butterfly);
}

// `likeFirstElement` is empty if there is none.
extern "C" EncodedJSValue Bun__Clone__createArray(JSGlobalObject* globalObject, uint32_t length, EncodedJSValue likeFirstElement, bool isSparse)
{
    IndexingType type = ArrayWithUndecided;
    if (isSparse || length >= MIN_ARRAY_STORAGE_CONSTRUCTION_LENGTH) [[unlikely]]
        type = ArrayWithArrayStorage;
    else if (likeFirstElement)
        type = IsArray | indexingTypeForValue(JSValue::decode(likeFirstElement));
    if (JSArray* array = JSArray::tryCreate(globalObject->vm(), globalObject->arrayStructureForIndexingTypeDuringAllocation(type), length)) [[likely]]
        return JSValue::encode(array);
    return throwOutOfMemory(globalObject);
}

extern "C" bool Bun__Clone__tryPutInContiguousStorage(JSGlobalObject* globalObject, JSArray* array, uint32_t index, EncodedJSValue value)
{
    if (array->indexingMode() != ArrayWithContiguous || index >= array->butterfly()->publicLength())
        return false;
    array->butterfly()->contiguous().atUnsafe(index).set(globalObject->vm(), array, JSValue::decode(value));
    return true;
}

extern "C" bool Bun__Clone__tryPutInInt32Storage(JSArray* array, uint32_t index, int32_t value)
{
    if (array->indexingMode() != ArrayWithInt32 || index >= array->butterfly()->publicLength())
        return false;
    array->butterfly()->contiguous().atUnsafe(index).setWithoutWriteBarrier(jsNumber(value));
    return true;
}

extern "C" bool Bun__Clone__tryPutInDoubleStorage(JSArray* array, uint32_t index, double value)
{
    if (array->indexingMode() != ArrayWithDouble || index >= array->butterfly()->publicLength() || value != value)
        return false;
    array->butterfly()->contiguousDouble().atUnsafe(index) = value;
    return true;
}

extern "C" bool Bun__Clone__putElement(JSGlobalObject* globalObject, JSArray* array, uint32_t index, EncodedJSValue value)
{
    RELEASE_ASSERT(index <= MAX_ARRAY_INDEX);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    array->putDirectIndex(globalObject, index, JSValue::decode(value));
    return !scope.exception();
}

extern "C" EncodedJSValue Bun__Clone__tryCreateInt32Array(JSGlobalObject* globalObject, const Bytes& numbers)
{
    return JSValue::encode(tryCreateArray(globalObject, ArrayWithInt32, numbers.len / sizeof(int32_t), [&](std::span<uint64_t> elements) {
        for (size_t i = 0; i < elements.size(); ++i)
            elements[i] = JSValue::encode(jsNumber(WTF::unalignedLoad<int32_t>(numbers.ptr + i * sizeof(int32_t))));
    }));
}

// A NaN is a hole.
extern "C" EncodedJSValue Bun__Clone__tryCreateDoubleArray(JSGlobalObject* globalObject, const Bytes& numbers)
{
    return JSValue::encode(tryCreateArray(globalObject, ArrayWithDouble, numbers.len / sizeof(double), [&](std::span<uint64_t> elements) {
        memcpySpan(asWritableBytes(elements), asBytes(span(numbers).first(elements.size_bytes())));
        auto doubles = spanReinterpretCast<double>(elements);
        bool hasNaN = false;
        for (size_t i = 0, half = doubles.size() / 2; i < doubles.size() - half; ++i)
            hasNaN |= std::isunordered(doubles[i], doubles[i + half]);
        if (hasNaN)
            std::ranges::transform(doubles, doubles.begin(), purifyNaN);
    }));
}

// What is not the encoding of a number, a boolean, null or a hole becomes undefined. There is only one NaN.
extern "C" EncodedJSValue Bun__Clone__tryCreateArrayOfImmediates(JSGlobalObject* globalObject, const Bytes& values)
{
    return JSValue::encode(tryCreateArray(globalObject, ArrayWithContiguous, values.len / sizeof(uint64_t), [&](std::span<uint64_t> elements) {
        for (size_t i = 0; i < elements.size(); ++i) {
            uint64_t bits = WTF::unalignedLoad<uint64_t>(values.ptr + i * sizeof(uint64_t));
            double number = std::bit_cast<double>(bits - JSValue::DoubleEncodeOffset);
            bool isValid = (bits >> 32 == static_cast<uint64_t>(JSValue::NumberTag) >> 32) | (number == number) | !bits | (bits == JSValue::ValueNull) | ((bits | 1) == JSValue::ValueTrue);
            elements[i] = isValid ? bits : bits & JSValue::NumberTag ? JSValue::encode(jsNaN())
                                                                     : JSValue::ValueUndefined;
        }
    }));
}

extern "C" EncodedJSValue Bun__Clone__createMap(JSGlobalObject* globalObject) { return JSValue::encode(JSMap::create(globalObject->vm(), globalObject->mapStructure())); }
extern "C" EncodedJSValue Bun__Clone__createSet(JSGlobalObject* globalObject) { return JSValue::encode(JSSet::create(globalObject->vm(), globalObject->setStructure())); }

template<typename Traits>
static NEVER_INLINE bool addEntriesOneByOne(JSGlobalObject* globalObject, JSOrderedHashTable<Traits>* table, std::span<const EncodedJSValue> entries)
{
    constexpr size_t stride = Traits::hasValueData ? 2 : 1;
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    for (; entries.size() >= stride; skip(entries, stride)) {
        table->add(globalObject, JSValue::decode(entries[0]), JSValue::decode(entries[stride - 1]));
        RETURN_IF_EXCEPTION(scope, false);
    }
    return true;
}

// The collector knows of `entries`.
template<typename Traits>
static bool addEntries(JSGlobalObject* globalObject, JSOrderedHashTable<Traits>* table, std::span<const EncodedJSValue> entries)
{
    using Helper = JSOrderedHashTableHelper<Traits>;
    constexpr size_t stride = Traits::hasValueData ? 2 : 1;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t count = entries.size() / stride;
    if (!count || count > IndexingHeader::maximumLength / 8 || table->storage() || vm.hasCompiledCode())
        RELEASE_AND_RETURN(scope, addEntriesOneByOne(globalObject, table, entries));
    unsigned capacity = Helper::InitialCapacity;
    while (Helper::dataCapacity(capacity) < count)
        capacity *= 2;
    auto* storage = Helper::tryCreate(globalObject, 0, 0, capacity);
    RETURN_IF_EXCEPTION(scope, false);
    unsigned start = Helper::dataTableStartIndex(capacity);
    unsigned next = start;
    for (size_t i = 0; i < count; ++i) {
        JSValue key = normalizeMapKey(JSValue::decode(entries[i * stride]));
        unsigned hash = jsMapHash(globalObject, vm, key);
        RETURN_IF_EXCEPTION(scope, false);
        auto found = Helper::find(globalObject, *storage, key, hash);
        RETURN_IF_EXCEPTION(scope, false);
        if (!Helper::isValidTableIndex(found.entryKeyIndex)) [[likely]] {
            found.entryKeyIndex = std::exchange(next, next + Traits::EntrySize);
            Helper::addToChain(*storage, found.bucketIndex, found.entryKeyIndex);
            Helper::set(*storage, found.entryKeyIndex, key);
        }
        if constexpr (Traits::hasValueData)
            Helper::set(*storage, found.entryKeyIndex + 1, JSValue::decode(entries[i * stride + 1]));
    }
    Helper::set(*storage, Helper::aliveEntryCountIndex(), (next - start) / Traits::EntrySize);
    vm.writeBarrier(storage);
    table->m_storage.set(vm, table, storage);
    return true;
}

extern "C" bool Bun__Clone__addToMap(JSGlobalObject* globalObject, JSMap* map, const Values& keysAndValues) { return addEntries<MapTraits>(globalObject, map, span(keysAndValues)); }
extern "C" bool Bun__Clone__addToSet(JSGlobalObject* globalObject, JSSet* set, const Values& keys) { return addEntries<SetTraits>(globalObject, set, span(keys)); }

// Copying within a realm. A copy starts with the values of its source.

// The structure of `source`, if that is one that a copy can have.
extern "C" EncodedJSValue Bun__Clone__shapeForCopy(JSGlobalObject* globalObject, JSFinalObject* source)
{
    Structure* structure = source->structure();
    if (!structure->canPerformFastPropertyEnumerationCommon() || structure->realm() != globalObject || !checkStructureForClone(structure) || structure->storedPrototype() != globalObject->objectPrototype())
        return {};
    // Compiled code gets its clones with the properties inline.
    if (structure->outOfLineSize() && globalObject->vm().hasCompiledCode())
        return {};
    return structure->didTransition() || structure == globalObject->objectStructureForObjectConstructor() ? JSValue::encode(structure) : EncodedJSValue {};
}

static NEVER_INLINE JSFinalObject* copyObjectWithButterfly(VM& vm, JSFinalObject* source, Structure* shape)
{
    Butterfly* butterfly = createOutOfLineStorage(vm, shape, [&](size_t i) { return source->getDirect(offsetForPropertyNumber(i, shape->inlineCapacity())); });
    return JSFinalObject::createWithButterflyCopyingInlineStorage(vm, shape, butterfly, source->inlineStorageUnsafe());
}

extern "C" EncodedJSValue Bun__Clone__tryCopyObject(JSGlobalObject* globalObject, JSFinalObject* source, Structure* shape)
{
    if (source->structure() != shape)
        return {};
    if (isInlineOffset(shape->maxOffset())) [[likely]]
        return JSValue::encode(JSFinalObject::createWithButterflyCopyingInlineStorage(globalObject->vm(), shape, nullptr, source->inlineStorageUnsafe()));
    return JSValue::encode(copyObjectWithButterfly(globalObject->vm(), source, shape));
}

extern "C" EncodedJSValue Bun__Clone__tryCopyProperties(JSGlobalObject* globalObject, JSObject* source)
{
    VM& vm = globalObject->vm();
    Vector<UniquedStringImpl*, 16> names;
    MarkedArgumentBufferWithSize<16> values;
    auto add = [&](UniquedStringImpl* name, JSValue value) {
        names.append(name);
        values.appendWithCrashOnOverflow(value);
    };
    Structure* structure = source->structure();
    if (source->type() == FinalObjectType) {
        if (Bun__Clone__listing(uncheckedDowncast<JSFinalObject>(source)) == Listing::None || structure->hasAnyKindOfGetterSetterProperties() || Bun__Clone__hasElements(source))
            return {};
        structure->forEachProperty(vm, [&](const PropertyTableEntry& entry) {
            if (!(entry.attributes() & PropertyAttribute::DontEnum) && !entry.key()->isSymbol())
                add(entry.key(), source->getDirect(entry.offset()));
            return true;
        });
    } else {
#if ENABLE(AOT)
        auto result = AOT::PropertyWalk::forEachOwnProperty(vm, source, AOT::PropertyWalk::Filter::EnumerableStrings, [&](const AOT::PropertyWalk::OwnProperty& property) {
            add(property.name, property.value);
            return property.value.isGetterSetter() || property.value.isCustomGetterSetter() || parseIndex(*property.name) ? IterationStatus::Done : IterationStatus::Continue;
        });
        if (result != AOT::PropertyWalk::Result::Completed)
#endif
            return {};
    }
    if (makesDictionary(names.size())) {
        JSObject* copy = createObjectWithButterfly(vm, createDictionary(globalObject, names.span()), { values.data(), values.size() });
        ensureStillAliveHere(source);
        return JSValue::encode(copy);
    }
    JSObject* copy = asObject(JSValue::decode(Bun__Clone__createEmptyObject(globalObject, names.size())));
    copy->putOwnDataPropertyBatching(vm, names.mutableSpan().data(), values.data(), names.size());
    ensureStillAliveHere(source);
    return JSValue::encode(copy);
}

// Whether slot n has property n, for every slot.
static bool hasSlotsInOrder(JSFinalObject* object)
{
    Structure* structure = object->structure();
    return structure->canAccessPropertiesQuicklyForEnumeration() && !structure->isDictionary() && !Bun__Clone__hasElements(object);
}

extern "C" EncodedJSValue Bun__Clone__tryCopySlots(JSGlobalObject* globalObject, JSFinalObject* source, Structure* shape)
{
    VM& vm = globalObject->vm();
    Structure* structure = source->structure();
    if (!hasSlotsInOrder(source) || shape->isDictionary() || slotCount(structure) != slotCount(shape))
        return {};
    auto valueAt = [&](size_t i) { return source->getDirect(offsetForPropertyNumber(i, structure->inlineCapacity())); };
    Butterfly* butterfly = shape->outOfLineCapacity() ? createOutOfLineStorage(vm, shape, valueAt) : nullptr;
    JSFinalObject* copy = JSFinalObject::createWithButterfly(vm, shape, butterfly);
    for (size_t i = 0; i < shape->inlineSize(); ++i)
        copy->putDirectWithoutBarrier(i, valueAt(i));
    vm.mutatorFence();
    return JSValue::encode(copy);
}

extern "C" uint32_t Bun__Clone__outOfLineSize(JSFinalObject* object) { return object->structure()->outOfLineSize(); }

extern "C" void Bun__Clone__setSlot(JSGlobalObject* globalObject, JSFinalObject* copy, PropertyOffset offset, EncodedJSValue value)
{
    RELEASE_ASSERT(copy->structure()->isValidOffset(offset));
    copy->putDirectOffset(globalObject->vm(), offset, JSValue::decode(value));
}

static_assert(firstOutOfLineOffset == 64);

extern "C" EncodedJSValue Bun__Clone__tryCopyArray(JSGlobalObject* globalObject, JSArray* source)
{
    if (hasAnyArrayStorage(source->indexingType()) || !hasIndexedProperties(source->indexingType()))
        return {};
    return JSValue::encode(tryCreateArray(globalObject, source->indexingType(), source->length(), [&](std::span<uint64_t> elements) {
        if (hasUndecided(source->indexingType()))
            zeroSpan(elements);
        else
            memcpySpan(elements, std::span { std::bit_cast<const uint64_t*>(source->butterfly()->contiguous().data()), elements.size() });
    }));
}

extern "C" bool Bun__Clone__holdsNumbers(JSArray* array) { return hasInt32(array->indexingType()) || hasDouble(array->indexingType()); }
extern "C" bool Bun__Clone__canHoldCells(JSArray* array) { return hasContiguous(array->indexingType()); }

// Dates, boxed primitives, regular expressions, errors and big integers

extern "C" double Bun__Clone__dateValue(DateInstance* date) { return date->internalNumber(); }

extern "C" EncodedJSValue Bun__Clone__createDate(JSGlobalObject* globalObject, double value)
{
    // timeClip() preserves a NaN's payload and getTime() boxes the number as-is.
    return JSValue::encode(DateInstance::create(globalObject->vm(), globalObject->dateStructure(), purifyNaN(value)));
}

extern "C" EncodedJSValue Bun__Clone__unbox(JSWrapperObject* object) { return JSValue::encode(object->internalValue()); }

extern "C" EncodedJSValue Bun__Clone__box(JSGlobalObject* globalObject, EncodedJSValue value)
{
    return JSValue::encode(JSValue::decode(value).toObject(globalObject));
}

extern "C" size_t Bun__Clone__regExpParts(RegExpObject* object, Bun::OwnedString& pattern, std::array<Latin1Character, 16>& flags)
{
    pattern = Bun::toStringRef(object->regExp()->pattern());
    auto letters = Yarr::flagsString(object->regExp()->flags());
    memcpySpan(std::span { flags }, letters.span());
    return letters.span().size();
}

extern "C" EncodedJSValue Bun__Clone__copyRegExp(JSGlobalObject* globalObject, RegExpObject* source)
{
    return JSValue::encode(RegExpObject::create(globalObject->vm(), globalObject->regExpStructure(), source->regExp()));
}

static String valueOf(JSString* stringOrNull) { return stringOrNull ? stringOrNull->tryGetValue().data : String(); }

extern "C" EncodedJSValue Bun__Clone__tryCreateRegExp(JSGlobalObject* globalObject, JSString* pattern, JSString* flags)
{
    VM& vm = globalObject->vm();
    auto parsedFlags = Yarr::parseFlags(valueOf(flags));
    if (!parsedFlags)
        return {};
    RegExp* regExp = RegExp::create(vm, valueOf(pattern), *parsedFlags);
    if (!regExp->isValid())
        return {};
    return JSValue::encode(RegExpObject::create(vm, globalObject->regExpStructure(), regExp));
}

enum class ErrorField : uint8_t {
    Name,
    Message,
    Line,
    Column,
    SourceURL,
    Stack,
};

static const Identifier& nameOf(VM& vm, ErrorField field)
{
    switch (field) {
    case ErrorField::Name:
        return vm.propertyNames->name;
    case ErrorField::Message:
        return vm.propertyNames->message;
    case ErrorField::Line:
        return vm.propertyNames->line;
    case ErrorField::Column:
        return vm.propertyNames->column;
    case ErrorField::SourceURL:
        return vm.propertyNames->sourceURL;
    case ErrorField::Stack:
        return vm.propertyNames->stack;
    }
    RELEASE_ASSERT_NOT_REACHED();
}

extern "C" EncodedJSValue Bun__Clone__getErrorField(JSGlobalObject* globalObject, ErrorInstance* error, ErrorField field)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue value = error->get(globalObject, nameOf(globalObject->vm(), field));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(value);
}

extern "C" EncodedJSValue Bun__Clone__getOwnErrorData(JSGlobalObject* globalObject, ErrorInstance* error, ErrorField field)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    PropertyDescriptor descriptor;
    bool found = error->getOwnPropertyDescriptor(globalObject, nameOf(globalObject->vm(), field), descriptor);
    RETURN_IF_EXCEPTION(scope, {});
    return found && descriptor.isDataDescriptor() ? JSValue::encode(descriptor.value()) : EncodedJSValue {};
}

extern "C" void Bun__Clone__materializeError(JSGlobalObject* globalObject, ErrorInstance* error) { error->materializeErrorInfoIfNeeded(globalObject->vm()); }

extern "C" EncodedJSValue Bun__Clone__createError(JSGlobalObject* globalObject, ErrorType type, JSString* message, uint32_t line, uint32_t column, JSString* sourceURL, JSString* stack)
{
    return JSValue::encode(ErrorInstance::create(globalObject, valueOf(message), type, { line, column }, valueOf(sourceURL), valueOf(stack)));
}

extern "C" void Bun__Clone__domExceptionParts(JSDOMException* exception, Bun::OwnedString& message, Bun::OwnedString& name)
{
    message = Bun::toStringRef(exception->wrapped().message());
    name = Bun::toStringRef(exception->wrapped().name());
}

extern "C" EncodedJSValue Bun__Clone__copyDOMException(JSGlobalObject* globalObject, JSDOMException* source)
{
    return JSValue::encode(toJS(globalObject, defaultGlobalObject(globalObject), DOMException::create(source->wrapped().message(), source->wrapped().name()).get()));
}

extern "C" EncodedJSValue Bun__Clone__createDOMException(JSGlobalObject* globalObject, JSString* message, JSString* name)
{
    return JSValue::encode(toJS(globalObject, defaultGlobalObject(globalObject), DOMException::create(valueOf(message), valueOf(name)).get()));
}

static_assert(sizeof(JSBigInt::Digit) == sizeof(uint64_t));

extern "C" bool Bun__Clone__bigIntSign(JSBigInt* value) { return value->sign(); }
extern "C" uint32_t Bun__Clone__bigIntLength(JSBigInt* value) { return value->length(); }

extern "C" uint64_t Bun__Clone__bigIntDigit(JSBigInt* value, uint32_t index)
{
    RELEASE_ASSERT(index < value->length());
    return value->digit(index);
}

extern "C" EncodedJSValue Bun__Clone__tryCreateBigInt(JSGlobalObject* globalObject, bool sign, const Bytes& digits)
{
    auto digit = [&](size_t index) { return WTF::unalignedLoad<JSBigInt::Digit>(digits.ptr + index * sizeof(JSBigInt::Digit)); };
    size_t length = digits.len / sizeof(JSBigInt::Digit);
    JSBigInt::Digit last = 0;
    while (length && !(last = digit(length - 1)))
        --length;
    if (!length)
        return JSValue::encode(JSBigInt::tryCreateZero(globalObject->vm()));
    JSBigInt* result = JSBigInt::tryCreateWithLength(globalObject->vm(), clampTo<unsigned>(length));
    if (!result) [[unlikely]]
        return {};
    for (size_t i = 0; i < length - 1; ++i)
        result->setDigit(i, digit(i));
    result->setDigit(length - 1, last);
    result->setSign(sign);
    return JSValue::encode(result);
}

// ArrayBuffers and their views

extern "C" uint64_t Bun__Clone__elementSize(JSC::JSType type) { return elementSize(type); }

struct BufferFacts {
    uint64_t byteLength;
    uint64_t maxByteLength;
    bool isDetached;
    bool isShared;
    bool isResizable;
    bool isWasmMemory;
};

extern "C" void Bun__Clone__bufferFacts(JSArrayBuffer* wrapper, BufferFacts& facts)
{
    ArrayBuffer* buffer = wrapper->impl();
    facts = { buffer->byteLength(), buffer->maxByteLength().value_or(0), buffer->isDetached(), buffer->isShared(), buffer->isResizableOrGrowableShared(), buffer->isWasmMemory() };
}

struct ViewFacts {
    uint64_t byteOffset;
    uint64_t byteLength;
    bool isOutOfBounds;
    bool isAutoLength;
    bool hasBuffer;
};

extern "C" void Bun__Clone__viewFacts(JSArrayBufferView* view, ViewFacts& facts)
{
    facts = { view->byteOffsetRaw(), view->byteLengthRaw(), view->isOutOfBounds(), view->isAutoLength(), view->hasArrayBuffer() };
}

extern "C" EncodedJSValue Bun__Clone__bufferOf(JSGlobalObject* globalObject, JSArrayBufferView* view) { return JSValue::encode(view->possiblySharedJSBuffer(globalObject)); }

static std::span<const uint8_t> contentsOf(JSObject* bufferOrView)
{
    if (auto* view = dynamicDowncast<JSArrayBufferView>(bufferOrView))
        return view->span();
    return uncheckedDowncast<JSArrayBuffer>(bufferOrView)->impl()->span();
}

// Returns how many it wrote. Another thread can write to the source meanwhile.
extern "C" size_t Bun__Clone__copyBytes(JSObject* bufferOrView, uint8_t* destination, size_t capacity)
{
    auto source = contentsOf(bufferOrView);
    source = source.first(std::min(capacity, source.size()));
    if (!source.empty())
        memcpySpan(std::span { destination, capacity }, source);
    return source.size();
}

extern "C" ArrayBufferContents* Bun__Clone__tryCopyContents(JSObject* bufferOrView)
{
    auto contents = ArrayBufferContents::fromSpan(contentsOf(bufferOrView));
    return contents ? new ArrayBufferContents(WTF::move(*contents)) : nullptr;
}

extern "C" ArrayBufferContents* Bun__Clone__tryShareContents(JSArrayBuffer* buffer)
{
    ArrayBufferContents contents;
    if (!Options::alwaysUseSharedArrayBuffer() || !buffer->impl()->shareWith(contents))
        return nullptr;
    return new ArrayBufferContents(WTF::move(contents));
}

extern "C" ArrayBufferContents* Bun__Clone__tryTransferContents(JSGlobalObject* globalObject, JSArrayBuffer* buffer)
{
    ArrayBufferContents contents;
    // A buffer that native code has pinned is copied.
    if (buffer->impl()->isShared() || !buffer->impl()->transferTo(globalObject->vm(), contents))
        return nullptr;
    return new ArrayBufferContents(WTF::move(contents));
}

extern "C" size_t Bun__Clone__contentsLength(const ArrayBufferContents& contents) { return contents.sizeInBytes(); }
extern "C" void Bun__Clone__deleteContents(ArrayBufferContents* contents) { delete contents; }

static EncodedJSValue wrap(JSGlobalObject* globalObject, RefPtr<ArrayBuffer>&& buffer)
{
    Structure* structure = buffer ? globalObject->arrayBufferStructure(buffer->sharingMode()) : nullptr;
    return structure ? JSValue::encode(JSArrayBuffer::create(globalObject->vm(), structure, WTF::move(buffer))) : EncodedJSValue {};
}

static Ref<ArrayBuffer> adopt(ArrayBufferContents* contents) { return ArrayBuffer::create(WTF::move(*std::unique_ptr<ArrayBufferContents>(contents))); }

extern "C" EncodedJSValue Bun__Clone__tryCreateBuffer(JSGlobalObject* globalObject, const Bytes& contents) { return wrap(globalObject, ArrayBuffer::tryCreate(span(contents))); }
extern "C" EncodedJSValue Bun__Clone__tryCopyBuffer(JSGlobalObject* globalObject, JSArrayBuffer* source) { return wrap(globalObject, ArrayBuffer::tryCreate(*source->impl())); }
extern "C" EncodedJSValue Bun__Clone__tryAdoptContents(JSGlobalObject* globalObject, ArrayBufferContents* contents) { return wrap(globalObject, adopt(contents)); }

extern "C" ArrayBufferContents* Bun__Clone__tryCloneContents(const ArrayBufferContents& source)
{
    if (source.isShared()) {
        auto* contents = new ArrayBufferContents;
        source.shareWith(*contents);
        return contents;
    }
    auto contents = ArrayBufferContents::fromSpan(source.span());
    return contents ? new ArrayBufferContents(WTF::move(*contents)) : nullptr;
}

extern "C" EncodedJSValue Bun__Clone__tryCreateResizableBuffer(JSGlobalObject* globalObject, const Bytes& contents, uint64_t maxByteLength)
{
    auto buffer = ArrayBuffer::tryCreate(contents.len, 1, maxByteLength);
    if (buffer)
        memcpySpan(buffer->mutableSpan(), span(contents));
    return wrap(globalObject, WTF::move(buffer));
}

// `null` if that is no part of the buffer.
static EncodedJSValue createView(JSGlobalObject* globalObject, JSC::JSType type, Ref<ArrayBuffer>&& buffer, uint64_t byteOffset, const uint64_t* lengthOrNull)
{
    auto length = lengthOrNull ? std::optional<size_t> { *lengthOrNull } : std::nullopt;
    RELEASE_ASSERT(isTypedArrayTypeIncludingDataView(type) && (length || buffer->isResizableOrGrowableShared()));
    if (type != DataViewType && !ArrayBufferView::verifySubRangeLength(buffer->maxByteLength().value_or(buffer->byteLength()), byteOffset, length.value_or(0), elementSize(type)))
        return JSValue::encode(jsNull());
    switch (type) {
#define CASE(name)        \
    case name##ArrayType: \
        return JSValue::encode(toJS(globalObject, globalObject, name##Array::wrappedAs(WTF::move(buffer), byteOffset, length).get()));
        FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(CASE)
#undef CASE
    default:
        return JSValue::encode(toJS(globalObject, globalObject, DataView::wrappedAs(WTF::move(buffer), byteOffset, length).get()));
    }
}

extern "C" EncodedJSValue Bun__Clone__createView(JSGlobalObject* globalObject, JSC::JSType type, JSArrayBuffer* buffer, uint64_t byteOffset, const uint64_t* length)
{
    return createView(globalObject, type, *buffer->impl(), byteOffset, length);
}

extern "C" EncodedJSValue Bun__Clone__createViewOfContents(JSGlobalObject* globalObject, JSC::JSType type, ArrayBufferContents* contents, uint64_t byteOffset, const uint64_t* length)
{
    return createView(globalObject, type, adopt(contents), byteOffset, length);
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

extern "C" EncodedJSValue Bun__Clone__createTypedArray(JSGlobalObject* globalObject, JSC::JSType type, const Bytes& contents)
{
    return createTypedArray(globalObject, type, [&] { return span(contents); });
}

extern "C" EncodedJSValue Bun__Clone__copyTypedArray(JSGlobalObject* globalObject, JSArrayBufferView* source)
{
    RELEASE_ASSERT(!source->isResizableOrGrowableShared());
    return createTypedArray(globalObject, source->type(), [&] { return std::as_const(*source).span(); });
}

// WebAssembly

extern "C" Wasm::Module* Bun__Clone__refWasmModule(JSWebAssemblyModule* module) { return &Ref { module->module() }.leakRef(); }
extern "C" void Bun__Clone__derefWasmModule(Wasm::Module* module) { module->deref(); }

extern "C" EncodedJSValue Bun__Clone__createWasmModule(JSGlobalObject* globalObject, Wasm::Module& module)
{
    return JSValue::encode(JSWebAssemblyModule::create(globalObject->vm(), globalObject->webAssemblyModuleStructure(), Ref { module }));
}

extern "C" bool Bun__Clone__isSharedWasmMemory(JSWebAssemblyMemory* memory)
{
    return Options::alwaysUseSharedArrayBuffer() && memory->memory().sharingMode() == MemorySharingMode::Shared;
}

// Null for a memory with a maximum of zero.
extern "C" SharedArrayBufferContents* Bun__Clone__refWasmMemory(JSWebAssemblyMemory* memory) { return RefPtr { memory->memory().shared() }.leakRef(); }

extern "C" void Bun__Clone__derefWasmMemory(SharedArrayBufferContents* contents) { contents->deref(); }
extern "C" size_t Bun__Clone__wasmMemoryLength(const SharedArrayBufferContents& contents) { return contents.sizeInBytes(std::memory_order_relaxed); }

extern "C" EncodedJSValue Bun__Clone__tryCreateWasmMemory(JSGlobalObject* globalObject, SharedArrayBufferContents* contents)
{
    if (contents && !contents->memoryHandle())
        return {};
    VM& vm = globalObject->vm();
    auto* result = JSWebAssemblyMemory::create(vm, globalObject->webAssemblyMemoryStructure());
    auto handler = [&vm, result](Wasm::Memory::GrowSuccess, PageCount oldPageCount, PageCount newPageCount) { result->growSuccessCallback(vm, oldPageCount, newPageCount); };
    // As upstream, a 64-bit memory is not told apart.
    constexpr auto addressType = Wasm::AddressType::I32;
    result->adopt(contents ? Wasm::Memory::create(*contents, addressType, WTF::move(handler)) : Wasm::Memory::createZeroSized(MemorySharingMode::Shared, addressType, WTF::move(handler)));
    return JSValue::encode(result);
}

// Transfer lists

extern "C" EncodedJSValue Bun__Clone__transferable(JSGlobalObject*, const TransferList& list, size_t index) { return index < list.size() ? JSValue::encode(list[index].get()) : EncodedJSValue {}; }
extern "C" bool Bun__Clone__isPortGone(JSMessagePort* port) { return port->wrapped().isDetached() || port->wrapped().isClosing(); }
extern "C" void Bun__Clone__addPort(Ports& ports, JSMessagePort* port) { ports.append(&port->wrapped()); }

extern "C" EncodedJSValue Bun__Clone__port(JSGlobalObject* globalObject, const Ports& ports, size_t index)
{
    return index < ports.size() ? JSValue::encode(toJS(globalObject, defaultGlobalObject(globalObject), ports[index].get())) : EncodedJSValue {};
}

// Certificates and keys

extern "C" bool Bun__Clone__exportCertificate(Bun::JSX509Certificate* certificate, Parts& parts)
{
    uint8_t* der = nullptr;
    int size = i2d_X509(certificate->m_x509.get(), &der);
    if (size <= 0)
        return false;
    push(parts, { der, static_cast<size_t>(size) });
    OPENSSL_free(der);
    return true;
}

extern "C" EncodedJSValue Bun__Clone__tryImportCertificate(JSGlobalObject* globalObject, const Bytes& der)
{
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    Vector<uint8_t> copy(span(der));
    const uint8_t* data = copy.span().data();
    ncrypto::X509Pointer certificate(d2i_X509(nullptr, &data, copy.size()));
    if (!certificate)
        return {};
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    return JSValue::encode(Bun::JSX509Certificate::create(globalObject->vm(), zigGlobalObject->m_JSX509CertificateClassStructure.get(zigGlobalObject), globalObject, WTF::move(certificate)));
}

extern "C" bool Bun__Clone__exportKeyObject(Bun::JSKeyObject* keyObject, CryptoKeyType& type, Parts& parts)
{
    auto& handle = keyObject->handle();
    type = handle.type();
    if (type == CryptoKeyType::Secret) {
        push(parts, handle.symmetricKey().span());
        return true;
    }
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    auto* key = handle.asymmetricKey().get();
    auto bio = ncrypto::BIOPointer::NewMem();
    if (!(type == CryptoKeyType::Public ? PEM_write_bio_PUBKEY(bio.get(), key) : PEM_write_bio_PrivateKey(bio.get(), key, nullptr, nullptr, 0, nullptr, nullptr)))
        return false;
    const uint8_t* pem = nullptr;
    size_t size = 0;
    BIO_mem_contents(bio.get(), &pem, &size);
    push(parts, { pem, size });
    return true;
}

extern "C" EncodedJSValue Bun__Clone__tryImportKeyObject(JSGlobalObject* globalObject, CryptoKeyType type, const Bytes& key)
{
    VM& vm = globalObject->vm();
    auto* zigGlobalObject = defaultGlobalObject(globalObject);
    if (type == CryptoKeyType::Secret)
        return JSValue::encode(Bun::JSSecretKeyObject::create(vm, zigGlobalObject->m_JSSecretKeyObjectClassStructure.get(zigGlobalObject), globalObject, Bun::KeyObject::create(Vector<uint8_t>(span(key)))));
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    ncrypto::BIOPointer bio(BIO_new_mem_buf(key.ptr, key.len));
    if (!bio)
        return {};
    ncrypto::EVPKeyPointer parsed(type == CryptoKeyType::Public ? PEM_read_bio_PUBKEY(bio.get(), nullptr, nullptr, nullptr) : PEM_read_bio_PrivateKey(bio.get(), nullptr, nullptr, nullptr));
    if (!parsed)
        return {};
    auto keyObject = Bun::KeyObject::create(type, WTF::move(parsed));
    if (type == CryptoKeyType::Public)
        return JSValue::encode(Bun::JSPublicKeyObject::create(vm, zigGlobalObject->m_JSPublicKeyObjectClassStructure.get(zigGlobalObject), globalObject, WTF::move(keyObject)));
    return JSValue::encode(Bun::JSPrivateKeyObject::create(vm, zigGlobalObject->m_JSPrivateKeyObjectClassStructure.get(zigGlobalObject), globalObject, WTF::move(keyObject)));
}

struct CryptoKeyFacts {
    CryptoKeyUsageBitmap usages;
    CryptoKeyClass keyClass;
    CryptoAlgorithmIdentifier algorithm;
    CryptoAlgorithmIdentifier hash; // `None` unless the class is HMAC or RSA.
    bool isPrivate;
    bool isExtractable;
};

extern "C" bool Bun__Clone__isExtractable(JSCryptoKey* key) { return key->wrapped().extractable(); }

// An EC key has two parts, the name of its curve first. An RSA key has those of its record.
extern "C" bool Bun__Clone__exportCryptoKey(JSCryptoKey* wrapper, CryptoKeyFacts& facts, Parts& parts)
{
    const CryptoKey& key = wrapper->wrapped();
    RELEASE_ASSERT(key.algorithmIdentifier() <= CryptoAlgorithmIdentifier::ML_KEM_1024);
    facts = { key.usagesBitmap(), key.keyClass(), key.algorithmIdentifier(), CryptoAlgorithmIdentifier::None, key.type() == CryptoKeyType::Private, key.extractable() };
    auto pushExported = [&](ExceptionOr<Vector<uint8_t>>&& exported) {
        if (exported.hasException())
            return false;
        push(parts, exported.returnValue().span());
        return true;
    };
    switch (key.keyClass()) {
    case CryptoKeyClass::HMAC:
        facts.hash = downcast<CryptoKeyHMAC>(key).hashAlgorithmIdentifier();
        push(parts, downcast<CryptoKeyHMAC>(key).key().span());
        return true;
    case CryptoKeyClass::AES:
        push(parts, downcast<CryptoKeyAES>(key).key().span());
        return true;
    case CryptoKeyClass::Raw:
        push(parts, downcast<CryptoKeyRaw>(key).key().span());
        return true;
    case CryptoKeyClass::OKP:
        push(parts, downcast<CryptoKeyOKP>(key).platformKey().span());
        return true;
    case CryptoKeyClass::EC:
        push(parts, byteCast<uint8_t>(downcast<CryptoKeyEC>(key).namedCurveString().span8()));
        return pushExported(facts.isPrivate ? downcast<CryptoKeyEC>(key).exportPkcs8() : downcast<CryptoKeyEC>(key).exportRaw());
    case CryptoKeyClass::AKP:
        // PKCS#8 embeds the FIPS 203/204 seed when the key has one, so the clone can export it too.
        return pushExported(facts.isPrivate ? downcast<CryptoKeyAKP>(key).exportPkcs8() : downcast<CryptoKeyAKP>(key).exportRawPublic());
    case CryptoKeyClass::RSA: {
        if (!downcast<CryptoKeyRSA>(key).isRestrictedToHash(facts.hash))
            facts.hash = CryptoAlgorithmIdentifier::None;
        auto components = downcast<CryptoKeyRSA>(key).exportData();
        if (!components)
            return false;
        facts.isPrivate = components->type() == CryptoKeyRSAComponents::Type::Private;
        push(parts, components->modulus().span());
        push(parts, components->exponent().span());
        if (!facts.isPrivate)
            return true;
        push(parts, components->privateExponent().span());
        if (!components->hasAdditionalPrivateKeyParameters())
            return true;
        push(parts, components->firstPrimeInfo().primeFactor.span());
        push(parts, components->firstPrimeInfo().factorCRTExponent.span());
        auto pushPrime = [&](const CryptoKeyRSAComponents::PrimeInfo& prime) {
            push(parts, prime.primeFactor.span());
            push(parts, prime.factorCRTExponent.span());
            push(parts, prime.factorCRTCoefficient.span());
        };
        pushPrime(components->secondPrimeInfo());
        for (auto& prime : components->otherPrimeInfos())
            pushPrime(prime);
        return true;
    }
    }
    RELEASE_ASSERT_NOT_REACHED();
}

static std::unique_ptr<CryptoKeyRSAComponents> rsaComponents(bool isPrivate, Vector<Vector<uint8_t>>& parts)
{
    if (!isPrivate)
        return parts.size() == 2 ? CryptoKeyRSAComponents::createPublic(parts[0], parts[1]) : nullptr;
    if (parts.size() == 3)
        return CryptoKeyRSAComponents::createPrivate(parts[0], parts[1], parts[2]);
    if (parts.size() < 8)
        return nullptr;
    Vector<CryptoKeyRSAComponents::PrimeInfo> otherPrimes;
    for (size_t i = 8; i + 3 <= parts.size(); i += 3)
        otherPrimes.append({ parts[i], parts[i + 1], parts[i + 2] });
    return CryptoKeyRSAComponents::createPrivateWithAdditionalData(parts[0], parts[1], parts[2], { parts[3], parts[4], {} }, { parts[5], parts[6], parts[7] }, otherPrimes);
}

static RefPtr<CryptoKey> importCryptoKey(const CryptoKeyFacts& facts, const Text* curve, Vector<Vector<uint8_t>>&& parts)
{
    auto [usages, keyClass, algorithm, hash, isPrivate, isExtractable] = facts;
    if (parts.isEmpty())
        return nullptr;
    auto&& key = WTF::move(parts[0]);
    switch (keyClass) {
    case CryptoKeyClass::HMAC:
        return digestAlgorithm(hash) ? CryptoKeyHMAC::importRaw(0, hash, WTF::move(key), isExtractable, usages) : nullptr;
    case CryptoKeyClass::AES:
        return CryptoKeyAES::isValidAESAlgorithm(algorithm) ? CryptoKeyAES::importRaw(algorithm, WTF::move(key), isExtractable, usages) : nullptr;
    case CryptoKeyClass::Raw:
        if (!CryptoKeyRaw::isValidRawAlgorithm(algorithm) || (algorithm == CryptoAlgorithmIdentifier::ChaCha20_Poly1305 && key.size() * 8 != CryptoAlgorithmChaCha20Poly1305::s_keyLengthBits))
            return nullptr;
        return CryptoKeyRaw::create(algorithm, WTF::move(key), usages, isExtractable);
    case CryptoKeyClass::OKP:
        if (algorithm == CryptoAlgorithmIdentifier::X25519)
            return CryptoKeyOKP::create(algorithm, CryptoKeyOKP::NamedCurve::X25519, isPrivate ? CryptoKeyType::Private : CryptoKeyType::Public, WTF::move(key), isExtractable, usages);
        return algorithm == CryptoAlgorithmIdentifier::Ed25519 ? CryptoKeyOKP::importRaw(algorithm, CryptoKeyOKP::NamedCurve::Ed25519, WTF::move(key), isExtractable, usages) : nullptr;
    case CryptoKeyClass::EC:
        if (!curve || !CryptoKeyEC::isValidECAlgorithm(algorithm))
            return nullptr;
        return isPrivate ? CryptoKeyEC::importPkcs8(algorithm, curve->copy(), WTF::move(key), isExtractable, usages) : CryptoKeyEC::importRaw(algorithm, curve->copy(), WTF::move(key), isExtractable, usages);
    case CryptoKeyClass::AKP:
        if (!CryptoKeyAKP::isMlDsa(algorithm) && !CryptoKeyAKP::isMlKem(algorithm))
            return nullptr;
        return isPrivate ? CryptoKeyAKP::importPkcs8(algorithm, WTF::move(key), isExtractable, usages, nullptr) : CryptoKeyAKP::importRawPublic(algorithm, WTF::move(key), isExtractable, usages);
    case CryptoKeyClass::RSA: {
        auto components = CryptoKeyRSA::isValidRSAAlgorithm(algorithm) && digestAlgorithm(hash) ? rsaComponents(isPrivate, parts) : nullptr;
        return components ? CryptoKeyRSA::create(algorithm, hash, true, *components, isExtractable, usages) : nullptr;
    }
    }
    RELEASE_ASSERT_NOT_REACHED();
}

extern "C" EncodedJSValue Bun__Clone__tryImportCryptoKey(JSGlobalObject* globalObject, const CryptoKeyFacts& facts, const Text* curve, const FfiSlice<Bytes>& parts)
{
    ncrypto::ClearErrorOnReturn clearErrorOnReturn;
    auto key = importCryptoKey(facts, curve, WTF::map(std::span { parts.ptr, parts.len }, [](const Bytes& part) { return Vector<uint8_t>(span(part)); }));
    return key ? JSValue::encode(toJS(globalObject, defaultGlobalObject(globalObject), *key)) : EncodedJSValue {};
}

// Entry points

extern "C" void JSC__JSGlobalObject__throwTerminationException(JSGlobalObject*);

struct Failure {
    enum class Kind : uint8_t {
        Thrown,
        TerminationTaken,
        OutOfMemory,
        StackOverflow,
        DataClone,
        Type,
    };
    Kind kind { Kind::Thrown };
    const char* message { nullptr };

    Exception exception(JSGlobalObject& globalObject) const
    {
        switch (kind) {
        case Kind::Thrown:
            break;
        case Kind::TerminationTaken:
            JSC__JSGlobalObject__throwTerminationException(&globalObject);
            break;
        case Kind::OutOfMemory:
            return Exception { OutOfMemoryError };
        case Kind::StackOverflow:
            return Exception { StackOverflowError };
        case Kind::DataClone:
            return Exception { DataCloneError, ASCIILiteral::fromLiteralUnsafe(message) };
        case Kind::Type:
            return Exception { TypeError, ASCIILiteral::fromLiteralUnsafe(message) };
        }
        return Exception { ExistingExceptionError };
    }

    void throwIt(JSGlobalObject& globalObject, ThrowScope& scope) const
    {
        auto toThrow = exception(globalObject);
        propagateException(globalObject, scope, WTF::move(toThrow));
    }
};

struct Purpose {
    SerializationContext context;
    SerializationForStorage forStorage;
    SerializationForCrossProcessTransfer forTransfer;
};

struct RustBytes;
extern "C" SerializedScriptValue* Bun__SerializedScriptValue__create(JSGlobalObject*, EncodedJSValue, const Purpose&, const TransferList&, Ports&, Failure&);
extern "C" EncodedJSValue Bun__SerializedScriptValue__deserialize(JSGlobalObject*, const SerializedScriptValue&, const Ports&, Failure&);
extern "C" EncodedJSValue Bun__SerializedScriptValue__consume(JSGlobalObject*, SerializedScriptValue*, const Ports&, Failure&);
extern "C" bool Bun__StructuredClone__tryCopy(JSGlobalObject*, EncodedJSValue, EncodedJSValue& copy, Failure&);
extern "C" bool Bun__StructuredClone__serialize(JSGlobalObject*, EncodedJSValue, const Purpose&, RustBytes&, Failure&);
extern "C" bool Bun__StructuredClone__serializeForStorageAndLeak(JSGlobalObject*, EncodedJSValue, Bytes&, Failure&);
extern "C" EncodedJSValue Bun__StructuredClone__deserialize(JSGlobalObject*, const Bytes&, Failure&);

ExceptionOr<Ref<SerializedScriptValue>> SerializedScriptValue::create(JSGlobalObject& globalObject, JSValue value, TransferList&& transferList, Ports& ports, SerializationForStorage forStorage, SerializationContext context, SerializationForCrossProcessTransfer forTransfer)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject.vm());
    Failure failure;
    auto* result = Bun__SerializedScriptValue__create(&globalObject, JSValue::encode(value), { context, forStorage, forTransfer }, transferList, ports, failure);
    if (!result) [[unlikely]]
        RELEASE_AND_RETURN(scope, failure.exception(globalObject));
    return adoptRef(*result);
}

NEVER_INLINE JSValue SerializedScriptValue::deserialize(JSGlobalObject& globalObject) const
{
    BUN_REMOVABLE_DEFINITION(StructuredClone, &SerializedScriptValue::deserialize);
    auto scope = DECLARE_THROW_SCOPE(globalObject.vm());
    Failure failure;
    EncodedJSValue result = Bun__SerializedScriptValue__deserialize(&globalObject, *this, {}, failure);
    if (!result) [[unlikely]]
        failure.throwIt(globalObject, scope);
    return JSValue::decode(result);
}

NEVER_INLINE JSValue SerializedScriptValue::consume(Ref<SerializedScriptValue>&& value, JSGlobalObject& globalObject, const Ports& ports, SerializationErrorMode errorMode, bool* didFail)
{
    BUN_REMOVABLE_DEFINITION(StructuredClone, &SerializedScriptValue::consume);
    auto scope = DECLARE_THROW_SCOPE(globalObject.vm());
    Failure failure;
    EncodedJSValue result = Bun__SerializedScriptValue__consume(&globalObject, &value.leakRef(), ports, failure);
    if (didFail)
        *didFail = !result;
    if (result) [[likely]]
        return JSValue::decode(result);
    auto exception = failure.exception(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    if (errorMode == SerializationErrorMode::NonThrowing)
        return jsNull();
    propagateException(globalObject, scope, WTF::move(exception));
    return {};
}

JSValue SerializedScriptValue::clone(JSGlobalObject& globalObject, JSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject.vm());
    Failure failure;
    EncodedJSValue copy {};
    if (!Bun__StructuredClone__tryCopy(&globalObject, JSValue::encode(value), copy, failure)) [[unlikely]] {
        failure.throwIt(globalObject, scope);
        return {};
    }
    if (copy) [[likely]]
        return JSValue::decode(copy);
    Ports ports;
    auto serialized = create(globalObject, value, {}, ports, SerializationForStorage::No, SerializationContext::WorkerPostMessage);
    RETURN_IF_EXCEPTION(scope, {});
    if (serialized.hasException()) {
        propagateException(globalObject, scope, serialized.releaseException());
        return {};
    }
    RELEASE_AND_RETURN(scope, consume(serialized.releaseReturnValue(), globalObject, ports));
}

RefPtr<ArrayBuffer> SerializedScriptValue::toArrayBuffer(JSGlobalObject& globalObject, JSValue value)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject.vm());
    Failure failure;
    Bytes result {};
    if (!Bun__StructuredClone__serializeForStorageAndLeak(&globalObject, JSValue::encode(value), result, failure)) [[unlikely]] {
        failure.throwIt(globalObject, scope);
        return nullptr;
    }
    static NeverDestroyed<Ref<SharedTask<void(void*)>>> destructor = createSharedTask<void(void*)>([](void* data) { Bun::defaultAllocatorFree(data); });
    auto buffer = ArrayBuffer::createFromBytes(span(result), destructor->copyRef());
    buffer->makeShared();
    return buffer;
}

NEVER_INLINE JSValue SerializedScriptValue::fromBytes(JSGlobalObject& globalObject, std::span<const uint8_t> input)
{
    BUN_REMOVABLE_DEFINITION(StructuredClone, &SerializedScriptValue::fromBytes);
    auto scope = DECLARE_THROW_SCOPE(globalObject.vm());
    Failure failure;
    EncodedJSValue result = Bun__StructuredClone__deserialize(&globalObject, bytes(input), failure);
    if (!result) [[unlikely]]
        failure.throwIt(globalObject, scope);
    return JSValue::decode(result);
}

extern "C" bool Bun__serializeJSValue(JSGlobalObject* globalObject, EncodedJSValue value, SerializationForStorage forStorage, SerializationForCrossProcessTransfer forTransfer, RustBytes& result)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    Failure failure;
    if (Bun__StructuredClone__serialize(globalObject, value, { SerializationContext::Default, forStorage, forTransfer }, result, failure)) [[likely]]
        return true;
    failure.throwIt(*globalObject, scope);
    return false;
}

extern "C" EncodedJSValue Bun__JSValue__deserialize(JSGlobalObject* globalObject, const Bytes& input)
{
    return JSValue::encode(SerializedScriptValue::fromBytes(*globalObject, span(input)));
}

static void markObjectWithPrivateName(VM& vm, JSObject& object, const Identifier& privateName)
{
    // A WebAssembly GC object's Structure can't transition, and these objects aren't cloneable or transferable anyway.
    if (object.type() == WebAssemblyGCObjectType)
        return;
    if (object.getDirect(vm, privateName))
        return;
    object.putDirect(vm, privateName, jsBoolean(true), PropertyAttribute::ReadOnly | PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | 0);
}

void markAsUncloneable(VM& vm, JSObject& object)
{
    markObjectWithPrivateName(vm, object, builtinNames(vm).isUncloneablePrivateName());
}

void markAsUntransferable(VM& vm, JSObject& object)
{
    markObjectWithPrivateName(vm, object, builtinNames(vm).isUntransferablePrivateName());
}

} // namespace WebCore
