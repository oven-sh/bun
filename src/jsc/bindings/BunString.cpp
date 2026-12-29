

#include "BunString.h"
#include "ConvertUTF8.h"
#include "helpers.h"
#include "root.h"
#include "headers-handwritten.h"
#include <JavaScriptCore/ErrorInstanceInlines.h>
#include <JavaScriptCore/JSCJSValueInlines.h>
#if ENABLE(AOT)
#include <JavaScriptCore/AOTPropertyWalk.h>
#endif

#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/PutPropertySlot.h"

#include "wtf/SIMDUTF.h"
#include "ZigGlobalObject.h"
#include "IDLTypes.h"
#include "MimallocWTFMalloc.h"

#include <limits>
#include <wtf/Seconds.h>
#include <wtf/text/ExternalStringImpl.h>
#include <JavaScriptCore/JSONObject.h>
#include <wtf/text/AtomString.h>
#include <wtf/text/WTFString.h>
#include <wtf/unicode/UTF8Conversion.h>

#include "JSDOMWrapperCache.h"
#include "JSDOMBinding.h"
#include "JSDOMConvertBase.h"
#include "JSDOMConvertBoolean.h"
#include "JSDOMConvertInterface.h"
#include "JSDOMConvertStrings.h"
#include "JSDOMExceptionHandling.h"
#include "JSDOMGlobalObjectInlines.h"
#include "JSDOMOperation.h"

#include "GCDefferalContext.h"
#include "wtf/StdLibExtras.h"
#include "wtf/text/StringImpl.h"
#include "wtf/text/StringToIntegerConversion.h"
#include "ErrorCode.h"

using namespace JSC;
extern "C" BunString BunString__fromBytes(const char* bytes, size_t length);

// For the Rust-side inlined `deref()`, which has found the last reference.
extern "C" [[ZIG_EXPORT(nothrow)]] void Bun__WTFStringImpl__destroy(WTF::StringImpl* impl)
{
    WTF::StringImpl::destroy(impl);
}

extern "C" [[ZIG_EXPORT(nothrow)]] bool BunString__fromJS(JSC::JSGlobalObject* globalObject, JSC::EncodedJSValue encodedValue, [[ZIG_NONNULL]] BunString* bunString)
{
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    *bunString = Bun::toStringRef(globalObject, value).leak();
    return bunString->tag != BunStringTag::Dead;
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__createAtom(const char* bytes, size_t length)
{
    ASSERT(simdutf::validate_ascii(bytes, length));
    auto atom = tryMakeAtomString(String(StringImpl::createWithoutCopying({ bytes, length })));
    return { BunStringTag::WTFStringImpl, { .wtf = atom.releaseImpl().leakRef() } };
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__tryCreateAtom(const char* bytes, size_t length)
{
    if (simdutf::validate_ascii(bytes, length)) {
        auto atom = tryMakeAtomString(String(StringImpl::createWithoutCopying({ bytes, length })));
        if (atom.isNull())
            return { BunStringTag::Dead, {} };
        return { BunStringTag::WTFStringImpl, { .wtf = atom.releaseImpl().leakRef() } };
    }

    return { BunStringTag::Dead, {} };
}

template<typename CharacterType>
static WTF::String tryCopyToString(std::span<const CharacterType> characters)
{
    std::span<CharacterType> copy;
    auto impl = WTF::StringImpl::tryCreateUninitialized(characters.size(), copy);
    if (!impl) [[unlikely]]
        return {};
    memcpySpan(copy, characters);
    return WTF::String(WTF::move(impl));
}

// Unlike String::fromUTF8ReplacingInvalidSequences, this reads each sequence once and returns null if an allocation fails.
static NEVER_INLINE WTF::String convertInvalidUTF8ToString(std::span<const unsigned char> bytes)
{
    WTF::Vector<char16_t, 1024> units;
    if (!units.tryGrow(bytes.size())) [[unlikely]]
        return {};
    return tryCopyToString<char16_t>(WTF::Unicode::convertReplacingInvalidSequences(byteCast<char8_t>(bytes), units.mutableSpan()).buffer);
}

static WTF::String convertNonASCIIUTF8ToString(std::span<const unsigned char> bytes, bool mayBeExternal = false)
{
    {
        std::span<char16_t> units;
        size_t length = simdutf::utf16_length_from_utf8(bytes);
        auto impl = mayBeExternal ? Bun::tryCreateUninitializedStringForBytes(length, units) : WTF::StringImpl::tryCreateUninitialized(length, units);
        if (!impl) [[unlikely]]
            return {};
        if (Bun::convertUTF8Exactly(bytes, units)) [[likely]]
            return WTF::String(WTF::move(impl));
    }
    return convertInvalidUTF8ToString(bytes);
}

WTF::String Zig::convertUTF8ToString(std::span<const unsigned char> bytes)
{
    if (bytes.empty())
        return bytes.data() ? WTF::emptyString() : WTF::String();
    if (simdutf::validate_ascii(bytes))
        return tryCopyToString(byteCast<Latin1Character>(bytes));
    return convertNonASCIIUTF8ToString(bytes);
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue BunString__createUTF8ForJS(JSC::JSGlobalObject* globalObject, [[ZIG_NONNULL]] const char* ptr, size_t length)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    if (length == 0) {
        return JSValue::encode(jsEmptyString(vm));
    }
    if (simdutf::validate_ascii(ptr, length)) {
        if (length > WTF::String::MaxLength) [[unlikely]] {
            return Bun::ERR::STRING_TOO_LONG(scope, globalObject);
        }
        // WTF::String(span) crashes if the allocation fails, and the caller controls the length.
        std::span<Latin1Character> characters;
        auto impl = Bun::tryCreateUninitializedStringForBytes(length, characters);
        if (!impl) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        memcpy(characters.data(), ptr, length);
        return JSValue::encode(jsString(vm, impl.releaseNonNull()));
    }

    auto str = convertNonASCIIUTF8ToString({ reinterpret_cast<const unsigned char*>(ptr), length });
    if (str.isNull()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    scope.assertNoException();
    return JSValue::encode(jsString(vm, str.releaseImpl()));
}

namespace Bun {
#if ASSERT_ENABLED
static void assertStaticStringIsNotCommon(EncodedSlice slice)
{
    if (Zig::isTaggedUTF16Ptr(slice.ptr))
        return;
    std::span<const Latin1Character> literal { byteCast<Latin1Character>(Zig::untag(slice.ptr)), slice.len };
    ASSERT_WITH_MESSAGE(!CommonStrings::isCommonStringLiteral(literal),
        "\"%.*s\" is in BunCommonStrings.h: use global.common_strings() instead of String::static_(..).to_js()",
        static_cast<int>(literal.size()), reinterpret_cast<const char*>(literal.data()));
}
#else
static inline void assertStaticStringIsNotCommon(EncodedSlice) {}
#endif
}

JSC::JSValue BunString::transferToJS(JSC::JSGlobalObject* globalObject) &&
{
    auto& vm = JSC::getVM(globalObject);

    if (this->tag == BunStringTag::Empty) [[unlikely]] {
        return JSC::jsEmptyString(vm);
    }

    if (this->tag == BunStringTag::Dead) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(vm);
        return JSValue::decode(Bun::ERR::STRING_TOO_LONG(scope, globalObject));
    }

    if (this->tag == BunStringTag::OutOfMemory) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(vm);
        return JSValue::decode(Bun::ERR::MEMORY_ALLOCATION_FAILED(scope, globalObject));
    }

    if (this->tag == BunStringTag::WTFStringImpl) [[likely]] {
        ASSERT((this->impl.wtf->isStatic() || this->impl.wtf->refCount() > 0) && !this->impl.wtf->isEmpty());
        auto str = WTF::String(adoptRef(*this->impl.wtf));
        *this = { .tag = BunStringTag::Dead };
        return jsString(vm, str.releaseImpl());
    }

    // EncodedSlice / StaticEncodedSlice: copies (the bytes are borrowed).
    if (this->tag == BunStringTag::StaticEncodedSlice)
        Bun::assertStaticStringIsNotCommon(this->impl.encoded);
    WTF::String str = this->toWTFString();
    *this = { .tag = BunStringTag::Dead };
    return jsString(vm, str.releaseImpl());
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue BunString__transferToJS([[ZIG_NONNULL]] BunString* bunString, JSC::JSGlobalObject* globalObject)
{
    return JSValue::encode(WTF::move(*bunString).transferToJS(globalObject));
}

// `message` for an Error built from a BunString: a WTF-backed string shares
// its impl, a static one is atomized, a borrowed EncodedSlice is copied.
static WTF::String errorMessage(const BunString* str)
{
    if (str->tag == BunStringTag::EncodedSlice)
        return Zig::toStringCopy(str->impl.encoded);
    return str->toWTFString(BunString::ZeroCopy);
}

extern "C" JSC::EncodedJSValue BunString__toErrorInstance(const BunString* str, JSC::JSGlobalObject* globalObject, BunErrorKind kind)
{
    WTF::String message = errorMessage(str);
    // Callers throw, reject with, or set properties on the result, so always return an error object.
    if (message.isNull() && (str->tag == BunStringTag::Dead || !str->isEmpty())) [[unlikely]]
        message = "The error message exceeds the maximum string length"_s;
    JSC::ErrorType type = JSC::ErrorType::Error;
    switch (kind) {
    case BunErrorKind::Error:
        type = JSC::ErrorType::Error;
        break;
    case BunErrorKind::TypeError:
        type = JSC::ErrorType::TypeError;
        break;
    case BunErrorKind::SyntaxError:
        type = JSC::ErrorType::SyntaxError;
        break;
    case BunErrorKind::RangeError:
        type = JSC::ErrorType::RangeError;
        break;
    }
    // Not JSC::createError(): it asserts the message is not empty, and `new Error("")` is valid.
    JSC::JSObject* result = JSC::ErrorInstance::create(globalObject->vm(), globalObject->errorStructure(type), message.impl(), JSValue(), nullptr, JSC::TypeNothing, type, true);
    JSC::EnsureStillAliveScope ensureAlive(result);
    return JSValue::encode(result);
}

namespace Bun {

static UniquedStringImpl* nameOfProgram(JSC::VM& vm, const EncodedSlice& text)
{
    if (!vm.hasCompiledCode() || !text.ptr || Zig::isTaggedUTF16Ptr(text.ptr) || Zig::isTaggedUTF8Ptr(text.ptr))
        return nullptr;
    return JSC::AOT::PropertyWalk::tryFindName(vm, { byteCast<Latin1Character>(Zig::untag(text.ptr)), text.len });
}

JSC::JSString* toJS(JSC::JSGlobalObject* globalObject, BunString bunString)
{
    if (bunString.tag == BunStringTag::Empty) {
        return JSC::jsEmptyString(globalObject->vm());
    }

    if (bunString.tag == BunStringTag::Dead) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        Bun::ERR::STRING_TOO_LONG(scope, globalObject);
        return nullptr;
    }

    if (bunString.tag == BunStringTag::OutOfMemory) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        Bun::ERR::MEMORY_ALLOCATION_FAILED(scope, globalObject);
        return nullptr;
    }

    if (bunString.tag == BunStringTag::WTFStringImpl) {
#if ASSERT_ENABLED
        ASSERT(bunString.impl.wtf->hasAtLeastOneRef() && !bunString.impl.wtf->isEmpty());
#endif

        return JSC::jsString(globalObject->vm(), bunString.impl.wtf);
    }

    if (bunString.tag == BunStringTag::StaticEncodedSlice) {
        assertStaticStringIsNotCommon(bunString.impl.encoded);
        if (auto* name = nameOfProgram(globalObject->vm(), bunString.impl.encoded))
            return JSC::jsString(globalObject->vm(), name);
        return JSC::jsString(globalObject->vm(), Zig::toStringStatic(bunString.impl.encoded).impl());
    }

    if (bunString.tag == BunStringTag::EncodedSlice) {
        return Zig::toJSStringGC(bunString.impl.encoded, globalObject);
    }

    UNREACHABLE();
}

JSC::Identifier toIdentifier(JSC::VM& vm, const BunString& bunString, NameIs guess)
{
    ASSERT(!bunString.isDead());
    if (bunString.isEmpty()) {
        return JSC::Identifiers::emptyIdentifier();
    }
    if (bunString.tag == BunStringTag::StaticEncodedSlice) {
        if (auto* name = nameOfProgram(vm, bunString.impl.encoded))
            return JSC::Identifier::fromUid(vm, name);
        if (auto name = Zig::cacheableName(bunString.impl.encoded))
            return toIdentifier(vm, *name, guess);
        return JSC::Identifier::fromString(vm, Zig::toStringStatic(bunString.impl.encoded));
    }
    // The guess is about characters that Rust lends. A string of its own asks no cache: it is the atom already, or the table makes the atom from it.
    if (bunString.tag == BunStringTag::EncodedSlice) {
        if (auto name = Zig::cacheableName(bunString.impl.encoded))
            return toIdentifier(vm, *name, guess);
    }
    return JSC::Identifier::fromString(vm, bunString.toWTFString());
}

JSC::Identifier toIdentifier(JSC::VM& vm, const BunString& bunString)
{
    return toIdentifier(vm, bunString, NameIs::Common);
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__threadIsolatedCopy(const BunString* str)
{
    if (str->tag == BunStringTag::WTFStringImpl)
        return { BunStringTag::WTFStringImpl, { .wtf = &copyCharacters(*str->impl.wtf).leakRef() } };
    return *str;
}

extern "C" [[ZIG_EXPORT(nothrow)]] void BunString__makeThreadShareable(BunString* str)
{
    if (str->tag != BunStringTag::WTFStringImpl)
        return;
    Ref<WTF::StringImpl> impl = adoptRef(*str->impl.wtf);
    str->impl.wtf = &makeThreadShareable(impl.get()).leakRef();
}

OwnedString toStringRef(JSC::JSGlobalObject* globalObject, JSValue value)
{
    WTF::String str = value.toWTFString(globalObject);
    if (str.isNull()) [[unlikely]] {
        return {};
    }

    return toStringRef(WTF::move(str));
}

BunString toString(WTF::String& wtfString)
{
    if (wtfString.isEmpty())
        return { BunStringTag::Empty };

    return { BunStringTag::WTFStringImpl, { .wtf = wtfString.impl() } };
}
BunString toString(const WTF::String& wtfString)
{
    if (wtfString.isEmpty())
        return { BunStringTag::Empty };

    return { BunStringTag::WTFStringImpl, { .wtf = wtfString.impl() } };
}
BunString toString(WTF::StringImpl* wtfString)
{
    if (wtfString->isEmpty())
        return { BunStringTag::Empty };

    return { BunStringTag::WTFStringImpl, { .wtf = wtfString } };
}

OwnedString toStringRef(WTF::String wtfString)
{
    if (wtfString.isEmpty())
        return OwnedString::adopt({ BunStringTag::Empty });

    return OwnedString::adopt({ BunStringTag::WTFStringImpl, { .wtf = wtfString.releaseImpl().leakRef() } });
}

BunString toStringView(StringView view)
{
    return {
        BunStringTag::EncodedSlice,
        { .encoded = toEncodedSlice(view) }
    };
}

template<typename CharacterType>
static RefPtr<WTF::StringImpl> tryCreateUninitializedExternal(size_t length, std::span<CharacterType>& characters)
{
    if (!WTF::StringImpl::isValidLength<CharacterType>(length)) [[unlikely]]
        return nullptr;
    // StringImplMalloc: the characters lie among bytes.
    auto* data = static_cast<CharacterType*>(WTF::StringImplMalloc::tryMalloc(length * sizeof(CharacterType)));
    if (!data) [[unlikely]]
        return nullptr;
    characters = { data, length };
    return WTF::ExternalStringImpl::create(std::span<const CharacterType> { characters }, nullptr, [](void*, void* buffer, unsigned) {
        WTF::StringImplMalloc::free(buffer);
    });
}

RefPtr<WTF::StringImpl> tryCreateUninitializedExternalString(size_t length, std::span<Latin1Character>& characters)
{
    return tryCreateUninitializedExternal(length, characters);
}

RefPtr<WTF::StringImpl> tryCreateUninitializedExternalString(size_t length, std::span<char16_t>& characters)
{
    return tryCreateUninitializedExternal(length, characters);
}

Ref<WTF::StringImpl> copyCharacters(const WTF::StringImpl& impl)
{
    return impl.is8Bit() ? WTF::StringImpl::create(impl.span8()) : WTF::StringImpl::create(impl.span16());
}

WTF::String copyCharacters(const WTF::String& string)
{
    return string.isNull() ? WTF::String() : WTF::String(copyCharacters(*string.impl()));
}

// Pre-hashed like what makeThreadShareable() shares in place. The copy of an empty string is the static one.
static Ref<WTF::StringImpl> threadShareableCopy(const WTF::StringImpl& impl)
{
    Ref<WTF::StringImpl> copy = copyCharacters(impl);
    if (!copy->isStatic())
        copy->hash();
    return copy;
}

template<typename CharacterType>
static RefPtr<WTF::StringImpl> tryCopyCharacters(std::span<const uint8_t> bytes)
{
    std::span<CharacterType> characters;
    auto impl = WTF::StringImpl::tryCreateUninitialized(bytes.size() / sizeof(CharacterType), characters);
    memcpySpan(asWritableBytes(characters), bytes.first(characters.size_bytes()));
    return impl;
}

RefPtr<WTF::StringImpl> tryCopyCharacters(std::span<const uint8_t> bytes, bool is8Bit)
{
    return is8Bit ? tryCopyCharacters<Latin1Character>(bytes) : tryCopyCharacters<char16_t>(bytes);
}

Ref<WTF::StringImpl> makeThreadShareable(WTF::StringImpl& impl)
{
    if (impl.isAtom() || impl.isSymbol() || impl.isSubString())
        return threadShareableCopy(impl);
    if (!impl.isStatic())
        impl.hash();
    return impl;
}

std::optional<UTF8View> UTF8View::tryCreate(JSC::JSGlobalObject* globalObject, JSC::ThrowScope& scope, WTF::StringView view)
{
    auto result = tryCreate(view);
    if (!result) [[unlikely]]
        throwOutOfMemoryError(globalObject, scope);
    return result;
}

}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue BunString__toJS(JSC::JSGlobalObject* globalObject, [[ZIG_NONNULL]] const BunString* bunString)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* result = Bun::toJS(globalObject, *bunString);
    RETURN_IF_EXCEPTION(scope, {});
    if (!result) [[unlikely]] {
        return {};
    }
    return JSValue::encode(result);
}

// `tryCreateUninitialized` returns null both for a length it refuses and for a
// failed allocation; the tag tells transferToJS/toJS which error to throw.
template<typename CharacterType>
static BunString uninitializedStringFailure(size_t length)
{
    if (!WTF::StringImpl::isValidLength<CharacterType>(length))
        return { .tag = BunStringTag::Dead };
    return { .tag = BunStringTag::OutOfMemory };
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__fromUTF16Unitialized(size_t length)
{
    ASSERT(length > 0);
    std::span<char16_t> ptr;
    auto impl = Bun::tryCreateUninitializedStringForBytes(length, ptr);
    if (!impl) [[unlikely]] {
        return uninitializedStringFailure<char16_t>(length);
    }
    return { BunStringTag::WTFStringImpl, { .wtf = impl.leakRef() } };
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__fromLatin1Unitialized(size_t length)
{
    ASSERT(length > 0);
    std::span<Latin1Character> ptr;
    auto impl = Bun::tryCreateUninitializedStringForBytes(length, ptr);
    if (!impl) [[unlikely]] {
        return uninitializedStringFailure<Latin1Character>(length);
    }
    return { BunStringTag::WTFStringImpl, { .wtf = impl.leakRef() } };
}

extern "C" BunString BunString__fromUTF8(const char* bytes, size_t length)
{
    ASSERT(length > 0);
    auto str = convertNonASCIIUTF8ToString({ reinterpret_cast<const unsigned char*>(bytes), length }, /* mayBeExternal */ true);
    if (str.isNull()) [[unlikely]] {
        if (simdutf::validate_utf8(bytes, length))
            return uninitializedStringFailure<char16_t>(simdutf::utf16_length_from_utf8(bytes, length));
        return { .tag = BunStringTag::Dead };
    }
    auto impl = str.releaseImpl();
    return Bun::toString(impl.leakRef());
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__fromLatin1(const char* bytes, size_t length)
{
    ASSERT(length > 0);
    std::span<Latin1Character> ptr;
    auto impl = Bun::tryCreateUninitializedStringForBytes(length, ptr);
    if (!impl) [[unlikely]] {
        return uninitializedStringFailure<Latin1Character>(length);
    }
    memcpy(ptr.data(), bytes, length);

    return { BunStringTag::WTFStringImpl, { .wtf = impl.leakRef() } };
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__fromUTF16ToLatin1(const char16_t* bytes, size_t length)
{
    ASSERT(length > 0);
    ASSERT_WITH_MESSAGE(simdutf::validate_utf16le(bytes, length), "This function only accepts ascii UTF16 strings");
    size_t outLength = simdutf::latin1_length_from_utf16(length);
    std::span<Latin1Character> ptr;
    auto impl = Bun::tryCreateUninitializedStringForBytes(outLength, ptr);
    if (!impl) [[unlikely]] {
        return uninitializedStringFailure<Latin1Character>(outLength);
    }

    size_t latin1_length = simdutf::convert_valid_utf16le_to_latin1(bytes, length, reinterpret_cast<char*>(ptr.data()));
    ASSERT_WITH_MESSAGE(latin1_length == outLength, "Failed to convert UTF16 to Latin1");
    return { BunStringTag::WTFStringImpl, { .wtf = impl.leakRef() } };
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__fromUTF16(const char16_t* bytes, size_t length)
{
    ASSERT(length > 0);
    std::span<char16_t> ptr;
    auto impl = Bun::tryCreateUninitializedStringForBytes(length, ptr);
    if (!impl) [[unlikely]] {
        return uninitializedStringFailure<char16_t>(length);
    }
    memcpy(ptr.data(), bytes, length * sizeof(char16_t));
    return { BunStringTag::WTFStringImpl, { .wtf = impl.leakRef() } };
}

extern "C" BunString BunString__createSubstringSharingImpl(const BunString* string, size_t offset, size_t length)
{
    RELEASE_ASSERT(string->tag == BunStringTag::WTFStringImpl);
    auto& impl = *string->impl.wtf;
    RELEASE_ASSERT(length > 0 && offset <= impl.length() && length <= impl.length() - offset);
    return { BunStringTag::WTFStringImpl, { .wtf = &WTF::StringImpl::createSubstringSharingImpl(impl, offset, length).leakRef() } };
}

extern "C" [[ZIG_EXPORT(nothrow)]] BunString BunString__fromBytes(const char* bytes, size_t length)
{
    ASSERT(length > 0);
    if (simdutf::validate_ascii(bytes, length)) {
        return BunString__fromLatin1(bytes, length);
    }

    return BunString__fromUTF8(bytes, length);
}

extern "C" BunString BunString__createStaticExternal(const char* bytes, size_t length, bool isLatin1)
{
    Ref<WTF::ExternalStringImpl> impl = isLatin1 ? WTF::ExternalStringImpl::createStatic({ reinterpret_cast<const Latin1Character*>(bytes), length }) :

                                                 WTF::ExternalStringImpl::createStatic({ reinterpret_cast<const char16_t*>(bytes), length });

    return { BunStringTag::WTFStringImpl, { .wtf = &impl.leakRef() } };
}

extern "C" BunString BunString__createStaticExternalLatin1WithHash(const char* bytes, size_t length, unsigned hash)
{
    Ref<WTF::ExternalStringImpl> impl = WTF::ExternalStringImpl::createStatic({ reinterpret_cast<const Latin1Character*>(bytes), length }, hash);
    return { BunStringTag::WTFStringImpl, { .wtf = &impl.leakRef() } };
}

extern "C" BunString BunString__createStaticExternalUTF16WithHash(const char16_t* units, size_t length, unsigned hash)
{
    Ref<WTF::ExternalStringImpl> impl = WTF::ExternalStringImpl::createStatic({ units, length }, hash);
    return { BunStringTag::WTFStringImpl, { .wtf = &impl.leakRef() } };
}

extern "C" BunString BunString__createExternal(const char* bytes, size_t length, bool isLatin1, void* ctx, void (*callback)(void* arg0, void* arg1, size_t arg2))
{
    Ref<WTF::ExternalStringImpl> impl = isLatin1 ? WTF::ExternalStringImpl::create({ reinterpret_cast<const Latin1Character*>(bytes), length }, ctx, callback) :

                                                 WTF::ExternalStringImpl::create({ reinterpret_cast<const char16_t*>(bytes), length }, ctx, callback);

    return { BunStringTag::WTFStringImpl, { .wtf = &impl.leakRef() } };
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue BunString__toJSON(
    JSC::JSGlobalObject* globalObject,
    [[ZIG_NONNULL]] const BunString* bunString)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    // toWTFString() is null for an empty string, and JSONParseWithException throws nothing for null.
    WTF::String string = !bunString->isDead() && bunString->isEmpty() ? emptyString() : bunString->toWTFString();
    JSC::JSValue result = JSC::JSONParseWithException(globalObject, string);

    if (!result && !scope.exception()) {
        scope.throwException(globalObject, createSyntaxError(globalObject, "Failed to parse JSON"_s));
    }

    RETURN_IF_EXCEPTION(scope, {});

    return JSC::JSValue::encode(result);
}

extern "C" [[ZIG_EXPORT(zero_is_throw)]] JSC::EncodedJSValue BunString__createArray(
    JSC::JSGlobalObject* globalObject,
    [[ZIG_NONNULL]] const BunString* ptr, size_t length)
{
    if (length == 0)
        return JSValue::encode(JSC::constructEmptyArray(globalObject, nullptr));

    auto& vm = JSC::getVM(globalObject);
    auto throwScope = DECLARE_THROW_SCOPE(vm);

    // Using tryCreateUninitialized here breaks stuff..
    // https://github.com/oven-sh/bun/issues/3931
    JSC::JSArray* array = constructEmptyArray(globalObject, nullptr, length);
    RETURN_IF_EXCEPTION(throwScope, {});

    for (size_t i = 0; i < length; ++i) {
        auto* str = Bun::toJS(globalObject, *ptr++);
        RETURN_IF_EXCEPTION(throwScope, {});
        array->putDirectIndex(globalObject, i, str);
        RETURN_IF_EXCEPTION(throwScope, {});
    }

    return JSValue::encode(array);
}

extern "C" BunString URL__getFileURLString(const BunString* filePath)
{
    return Bun::toStringRef(WTF::URL::fileURLWithFileSystemPath(filePath->toWTFString()).stringWithoutFragmentIdentifier()).leak();
}

extern "C" size_t URL__originLength(const char* latin1_slice, size_t len)
{
    WTF::String string = WTF::StringView(latin1_slice, len, true).toString();
    if (!string)
        return 0;
    WTF::URL url(string.impl());
    if (!url.isValid())
        return 0;
    return url.pathStart();
}

extern "C" BunString URL__getHrefFromJS(EncodedJSValue encodedValue, JSC::JSGlobalObject* globalObject)
{
    auto throwScope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    WTF::String str = value.toWTFString(globalObject);
    RETURN_IF_EXCEPTION(throwScope, { BunStringTag::Dead });
    if (str.isEmpty()) {
        return { BunStringTag::Dead };
    }

    auto url = WTF::URL(str.impl());
    if (!url.isValid() || url.isEmpty())
        return { BunStringTag::Dead };

    return Bun::toStringRef(url.string()).leak();
}

extern "C" BunString URL__getHref(const BunString* input, bool excludeFragment)
{
    auto&& str = input->toWTFString();
    auto url = WTF::URL(str.impl());
    if (!url.isValid() || url.isEmpty())
        return { BunStringTag::Dead };

    if (excludeFragment && url.hasFragmentIdentifier())
        return Bun::toStringRef(url.stringWithoutFragmentIdentifier()).leak();
    return Bun::toStringRef(url.string()).leak();
}

extern "C" BunString URL__pathFromFileURL(const BunString* input)
{
    auto&& str = input->toWTFString();
    auto url = WTF::URL(str.impl());
    if (!url.isValid() || url.isEmpty())
        return { BunStringTag::Dead };

    return Bun::toStringRef(url.fileSystemPath()).leak();
}

extern "C" BunString URL__getHrefJoin(const BunString* baseStr, const BunString* relativeStr, bool excludeFragment)
{
    auto base = baseStr->toWTFString();
    auto relative = relativeStr->toWTFString();
    auto url = WTF::URL(WTF::URL(base.impl()), relative.impl());
    if (!url.isValid() || url.isEmpty())
        return { BunStringTag::Dead };

    return Bun::toStringRef(excludeFragment ? url.stringWithoutFragmentIdentifier() : RefPtr<WTF::StringImpl> { url.string() }).leak();
}

// `whatwg::URL` in src/url/lib.rs is the storage.
static_assert(sizeof(WTF::URL) == 40 && alignof(WTF::URL) == 8);

// Leaves a URL in `storage` exactly when it returns true.
extern "C" bool URL__fromString(void* storage, const BunString* input, const WTF::URL* base)
{
    auto string = input->toWTFString();
    auto* url = base
        ? new (NotNull, storage) WTF::URL(*base, string.isNull() ? WTF::StringImpl::empty() : string.impl())
        : new (NotNull, storage) WTF::URL(string.releaseImpl());
    if (url->isValid())
        return true;
    url->~URL();
    return false;
}

extern "C" void URL__fromStringImpl(void* storage, WTF::StringImpl& input, const WTF::URL* base)
{
    if (base)
        new (NotNull, storage) WTF::URL(*base, &input);
    else
        new (NotNull, storage) WTF::URL(&input);
}

extern "C" void URL__copy(void* storage, const WTF::URL* url)
{
    new (NotNull, storage) WTF::URL(*url);
}

extern "C" bool URL__isValid(const WTF::URL* url)
{
    return url->isValid();
}

extern "C" const WTF::StringImpl* URL__string(const WTF::URL* url)
{
    auto* string = url->string();
    return string ? string : WTF::StringImpl::empty();
}

extern "C" bool URL__hasSpecialScheme(const WTF::URL* url)
{
    return url->hasSpecialScheme();
}

extern "C" bool URL__protocolIsInHTTPFamily(const WTF::URL* url)
{
    return url->protocolIsInHTTPFamily();
}

extern "C" bool URL__isDefaultPort(const WTF::URL* url, uint16_t port)
{
    return WTF::isDefaultPortForProtocol(port, url->protocol());
}

extern "C" EncodedSlice URL__fragmentIdentifierWithLeadingNumberSign(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->fragmentIdentifierWithLeadingNumberSign());
}

extern "C" BunString URL__fileSystemPath(const WTF::URL* url)
{
    return Bun::toStringRef(url->fileSystemPath()).leak();
}

extern "C" void URL__setHostAndPort(WTF::URL* url, const EncodedSlice* value)
{
    url->setHostAndPort(Zig::toStringView(*value));
}

extern "C" void URL__setPort(WTF::URL* url, uint16_t port)
{
    url->setPort(port);
}

extern "C" void URL__removePort(WTF::URL* url)
{
    url->setPort(std::nullopt);
}

extern "C" void URL__removeQuery(WTF::URL* url)
{
    url->setQuery({});
}

extern "C" void URL__removeFragmentIdentifier(WTF::URL* url)
{
    url->removeFragmentIdentifier();
}

extern "C" void URL__deinit(WTF::URL* url)
{
    url->~URL();
}

extern "C" EncodedSlice URL__protocol(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->protocol());
}

extern "C" EncodedSlice URL__encodedUsername(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->username());
}

extern "C" EncodedSlice URL__encodedPassword(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->password());
}

extern "C" EncodedSlice URL__query(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->query());
}

extern "C" EncodedSlice URL__fragmentIdentifier(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->fragmentIdentifier());
}

extern "C" bool URL__hasOpaquePath(const WTF::URL* url)
{
    return url->hasOpaquePath();
}

extern "C" bool URL__hasFragmentIdentifier(const WTF::URL* url)
{
    return url->hasFragmentIdentifier();
}

extern "C" EncodedSlice URL__queryWithLeadingQuestionMark(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->queryWithLeadingQuestionMark());
}

extern "C" BunString URL__protocolHostAndPort(const WTF::URL* url)
{
    return Bun::toStringRef(url->protocolHostAndPort()).leak();
}

extern "C" void URL__setProtocol(WTF::URL* url, const EncodedSlice* value)
{
    url->setProtocol(Zig::toStringView(*value));
}

extern "C" void URL__removeCredentials(WTF::URL* url)
{
    url->removeCredentials();
}

extern "C" void URL__setUsername(WTF::URL* url, const EncodedSlice* value)
{
    url->setUser(Zig::toStringView(*value));
}

extern "C" void URL__setPassword(WTF::URL* url, const EncodedSlice* value)
{
    url->setPassword(Zig::toStringView(*value));
}

extern "C" bool URL__setHost(WTF::URL* url, const EncodedSlice* value)
{
    return url->setHost(Zig::toStringView(*value));
}

extern "C" void URL__setPathname(WTF::URL* url, const EncodedSlice* value)
{
    url->setPath(Zig::toStringView(*value));
}

extern "C" void URL__setQuery(WTF::URL* url, const EncodedSlice* value)
{
    url->setQuery(Zig::toStringView(*value));
}

extern "C" void URL__setFragmentIdentifier(WTF::URL* url, const EncodedSlice* value)
{
    url->setFragmentIdentifier(Zig::toStringView(*value));
}

extern "C" BunString URL__href(WTF::URL* url)
{
    return Bun::toStringRef(url->string()).leak();
}

extern "C" BunString URL__username(WTF::URL* url)
{
    return Bun::toStringRef(url->decodedUsername()).leak();
}

extern "C" BunString URL__password(WTF::URL* url)
{
    return Bun::toStringRef(url->decodedPassword()).leak();
}

/// Returns the host WITHOUT the port.
///
/// Note that this does NOT match JS behavior, which returns the host with the port.
///
/// ```
/// URL("http://example.com:8080").host() => "example.com"
/// ```
extern "C" EncodedSlice URL__host(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->host());
}

/// Returns the host WITH the port.
///
/// Note that this does NOT match JS behavior which returns the host without the port.
///
/// ```
/// URL("http://example.com:8080").hostname() => "example.com:8080"
/// ```
extern "C" BunString URL__hostname(WTF::URL* url)
{
    return Bun::toStringRef(url->hostAndPort()).leak();
}

extern "C" uint32_t URL__port(WTF::URL* url)
{
    auto port = url->port();

    if (port.has_value()) {
        return port.value();
    }

    return std::numeric_limits<uint32_t>::max();
}

extern "C" EncodedSlice URL__pathname(const WTF::URL* url)
{
    return Zig::toEncodedSlice(url->path());
}

WTF::String BunString::toWTFString() const
{
    if (this->tag == BunStringTag::EncodedSlice) {
        if (Zig::isTaggedExternalPtr(this->impl.encoded.ptr)) {
            return Zig::toString(this->impl.encoded);
        } else {
            return Zig::toStringCopy(this->impl.encoded);
        }
    } else if (this->tag == BunStringTag::StaticEncodedSlice) {
        return Zig::toStringCopy(this->impl.encoded);
    } else if (this->tag == BunStringTag::WTFStringImpl) {
        return WTF::String(this->impl.wtf);
    }

    return WTF::String();
}

void BunString::appendToBuilder(WTF::StringBuilder& builder) const
{
    if (this->tag == BunStringTag::WTFStringImpl) {
        builder.append(this->impl.wtf);
        return;
    }

    if (this->tag == BunStringTag::EncodedSlice || this->tag == BunStringTag::StaticEncodedSlice) {
        Zig::appendToBuilder(this->impl.encoded, builder);
        return;
    }

    // append nothing for BunStringTag::Dead, OutOfMemory and Empty
}

WTF::String BunString::toWTFString(ZeroCopyTag) const
{
    if (this->tag == BunStringTag::EncodedSlice) {
        if (Zig::isTaggedUTF8Ptr(this->impl.encoded.ptr)) {
            return Zig::toStringCopy(this->impl.encoded);
        } else {
            return Zig::toString(this->impl.encoded);
        }
    } else if (this->tag == BunStringTag::StaticEncodedSlice) {
        return Zig::toStringStatic(this->impl.encoded);
    } else if (this->tag == BunStringTag::WTFStringImpl) {
        ASSERT((this->impl.wtf->isStatic() || this->impl.wtf->refCount() > 0) && !this->impl.wtf->isEmpty());
        return WTF::String(this->impl.wtf);
    }

    return WTF::String();
}

WTF::String BunString::toWTFString(NonNullTag) const
{
    WTF::String res = toWTFString(ZeroCopy);
    if (res.isNull()) {
        // TODO(dylan-conway): also use emptyString in toWTFString(ZeroCopy) and toWTFString. This will
        // require reviewing each call site for isNull() checks and most likely changing them to isEmpty()
        return WTF::emptyString();
    }
    return res;
}

WTF::String BunString::transferToWTFString() &&
{
    if (this->tag == BunStringTag::EncodedSlice) {
        if (Zig::isTaggedUTF8Ptr(this->impl.encoded.ptr)) {
            auto str = Zig::toStringCopy(this->impl.encoded);
            *this = Zig::BunStringEmpty;
            return str;
        } else {
            auto str = Zig::toString(this->impl.encoded);
            *this = Zig::BunStringEmpty;
            return str;
        }
    } else if (this->tag == BunStringTag::StaticEncodedSlice) {
        auto str = Zig::toStringStatic(this->impl.encoded);
        *this = Zig::BunStringEmpty;
        return str;
    } else if (this->tag == BunStringTag::WTFStringImpl) {
        ASSERT((this->impl.wtf->isStatic() || this->impl.wtf->refCount() > 0) && !this->impl.wtf->isEmpty());

        auto str = WTF::String(adoptRef(*this->impl.wtf));
        *this = Zig::BunStringEmpty;
        return str;
    }

    return WTF::String();
}

extern "C" BunString BunString__createExternalGloballyAllocatedLatin1(
    const Latin1Character* bytes,
    size_t length)
{
    ASSERT(length > 0);
    Ref<WTF::ExternalStringImpl> impl = WTF::ExternalStringImpl::create({ bytes, length }, nullptr, [](void*, void* ptr, size_t) {
        // `bytes` came from a Rust `Vec` (the global allocator); free with
        // `defaultAllocatorFree` so it agrees with the `#[global_allocator]`.
        Bun::defaultAllocatorFree(ptr);
    });
    return { BunStringTag::WTFStringImpl, { .wtf = &impl.leakRef() } };
}

extern "C" BunString BunString__createExternalGloballyAllocatedUTF16(
    const char16_t* bytes,
    size_t length)
{
    ASSERT(length > 0);
    Ref<WTF::ExternalStringImpl> impl = WTF::ExternalStringImpl::create({ bytes, length }, nullptr, [](void*, void* ptr, size_t) {
        // `bytes` came from a Rust `Vec` (the global allocator); free with
        // `defaultAllocatorFree` so it agrees with the `#[global_allocator]`.
        Bun::defaultAllocatorFree(ptr);
    });
    return { BunStringTag::WTFStringImpl, { .wtf = &impl.leakRef() } };
}

// What BunString__threadIsolatedCopy yields: no atom-table membership and no base impl.
extern "C" [[ZIG_EXPORT(nothrow)]] bool WTFStringImpl__isThreadIsolated(
    const WTF::StringImpl* wtf)
{
    return !wtf->isAtom() && !wtf->isSymbol() && !wtf->isSubString();
}

// What BunString__makeThreadShareable yields: no base impl, and its hash already computed. A property key of any holder makes it an atom.
extern "C" [[ZIG_EXPORT(nothrow)]] bool WTFStringImpl__isThreadShareable(
    const WTF::StringImpl* wtf)
{
    return !wtf->isSymbol() && !wtf->isSubString() && (wtf->isStatic() || wtf->hasHash());
}

extern "C" [[ZIG_EXPORT(nothrow)]] void Bun__WTFStringImpl__ensureHash(WTF::StringImpl* str)
{
    str->hash();
}

extern "C" const WTF::StringImpl* WTFStringImpl__empty() { return WTF::StringImpl::empty(); }

extern "C" WTF::StringImpl* WTFStringImpl__tryCreateUninitialized8(size_t length)
{
    std::span<Latin1Character> characters;
    return WTF::StringImpl::tryCreateUninitialized(length, characters).leakRef();
}

extern "C" WTF::StringImpl* WTFStringImpl__tryCreateUninitialized16(size_t length)
{
    std::span<char16_t> characters;
    return WTF::StringImpl::tryCreateUninitialized(length, characters).leakRef();
}

extern "C" size_t WTFStringImpl__costDuringGC(WTF::StringImpl& string) { return string.costDuringGC(); }

extern "C" WTF::StringImpl* WTFStringImpl__toWellFormed(WTF::StringImpl* string)
{
    return WTF::replaceUnpairedSurrogatesWithReplacementCharacter(WTF::String(adoptRef(*string))).releaseImpl().leakRef();
}

extern "C" bool WTFStringImpl__borrowsCharacters(const WTF::StringImpl& string) { return string.isExternal(); }

extern "C" uint32_t WTFStringImpl__hash(const WTF::StringImpl& string) { return string.hash(); }

static std::span<const uint8_t> bytesOf(const WTF::StringImpl& string) { return string.is8Bit() ? asBytes(string.span8()) : asBytes(string.span16()); }

extern "C" WTF::StringImpl* WTFStringImpl__shareInPlace(WTF::StringImpl& string, JSC::JSGlobalObject* globalObject)
{
    if (bytesOf(string).size() < Bun::minBytesOfSharedString || !WTFStringImpl__isThreadIsolated(&string))
        return nullptr;
    if (string.isExternal() && WebCore::clientData(globalObject->vm())->charactersOfAddons->contains(bytesOf(string).data()))
        return nullptr;
    return &Bun::makeThreadShareable(string).leakRef();
}

extern "C" WTF::StringImpl* WTFStringImpl__tryCopyToShare(const WTF::StringImpl& string)
{
    RefPtr copy = Bun::tryCopyCharacters(bytesOf(string), string.is8Bit());
    return copy ? &Bun::makeThreadShareable(*copy).leakRef() : nullptr;
}

extern "C" JSC::EncodedJSValue JSC__JSValue__upsertBunStringArray(
    JSC::EncodedJSValue encodedTarget,
    JSC::JSGlobalObject* global,
    const BunString* key,
    JSC::EncodedJSValue encodedValue)
{
    auto scope = DECLARE_THROW_SCOPE(global->vm());
    JSC::JSValue targetValue = JSC::JSValue::decode(encodedTarget);
    JSC::JSObject* target = targetValue.getObject();
    if (!target) {
        scope.throwException(global, createTypeError(global, "Target must be an object"_s));
        return {};
    }
    JSC::JSValue newValue = JSC::JSValue::decode(encodedValue);
    auto& vm = global->vm();
    Identifier id = Bun::toIdentifier(vm, *key);
    JSC::PropertySlot slot(target, JSC::PropertySlot::InternalMethodType::GetOwnProperty);
    bool exists = target->methodTable()->getOwnPropertySlot(target, global, id, slot);
    RETURN_IF_EXCEPTION(scope, {});

    if (exists) {
        auto existingValue = slot.getValue(global, id);
        RETURN_IF_EXCEPTION(scope, {});
        // If existing value is already an array, push to it
        if (existingValue.isObject() && existingValue.getObject()->inherits<JSC::JSArray>()) {
            JSC::JSArray* array = uncheckedDowncast<JSC::JSArray>(existingValue.getObject());
            array->putDirectIndex(global, array->length(), newValue);
        } else {
            // Create new array with both values
            JSC::JSArray* array = JSC::constructEmptyArray(global, nullptr, 2);
            RETURN_IF_EXCEPTION(scope, {});
            array->putDirectIndex(global, 0, existingValue);
            RETURN_IF_EXCEPTION(scope, {});
            array->putDirectIndex(global, 1, newValue);
            RETURN_IF_EXCEPTION(scope, {});
            target->putDirectMayBeIndex(global, id, array);
        }
    } else {
        // No existing value, just put the new value directly
        target->putDirectMayBeIndex(global, id, newValue);
    }

    RETURN_IF_EXCEPTION(scope, {});
    return JSC::JSValue::encode(JSC::jsUndefined());
}

extern "C" void JSC__JSValue__putBunString(
    JSC::EncodedJSValue encodedTarget,
    JSC::JSGlobalObject* global,
    const BunString* key,
    JSC::EncodedJSValue encodedValue)
{
    JSC::JSObject* target = JSC::JSValue::decode(encodedTarget).getObject();
    JSC::JSValue value = JSC::JSValue::decode(encodedValue);
    auto& vm = global->vm();
    Identifier id = Bun::toIdentifier(vm, *key);
    target->putDirect(vm, id, value, 0);
}

bool BunString::isEmpty() const
{
    switch (this->tag) {
    case BunStringTag::WTFStringImpl:
        return impl.wtf->isEmpty();
    case BunStringTag::EncodedSlice:
    case BunStringTag::StaticEncodedSlice:
        return impl.encoded.len == 0;
    default:
        return true;
    }
}
