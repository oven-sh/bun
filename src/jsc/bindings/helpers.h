#pragma once

#include "root.h"
#include "wtf/text/ASCIIFastPath.h"
#include "wtf/text/ASCIILiteral.h"
#include "wtf/SIMDUTF.h"

#include <JavaScriptCore/Error.h>
#include <JavaScriptCore/Exception.h>
#include <JavaScriptCore/Identifier.h>
#include <JavaScriptCore/JSGlobalObject.h>
#include <JavaScriptCore/JSString.h>
#include <JavaScriptCore/ThrowScope.h>
#include <JavaScriptCore/VM.h>
#include <limits>
#include <optional>

namespace Zig {
class GlobalObject;
}

#include "headers-handwritten.h"

#pragma clang diagnostic push
#pragma clang diagnostic ignored "-Wunused-function"

extern "C" size_t Bun__stringSyntheticAllocationLimit;
extern "C" const char* Bun__errnoName(int);

namespace Bun {

// What an entry point says of the names that its callers pass. Common: Bun's own code spells them. Such a name gets a place in the VM's cache of identifiers, which then answers for it without the atom table of the process. The name that loses the place can lose its last reference there. Rare: they come out of data, which has more names than the cache has places. Such a name goes to the atom table and takes no place.
enum class NameIs : uint8_t {
    Common,
    Rare,
};

// The cache has no place for a longer name.
inline constexpr size_t maxLengthOfCachedName = 27;

JSC::Identifier toIdentifier(JSC::VM&, const EncodedSlice&, NameIs);
JSC::Identifier toIdentifier(JSC::VM&, std::span<const Latin1Character>, NameIs);
JSC::Identifier toIdentifier(JSC::VM&, const BunString&, NameIs);

}

namespace Zig {

// 8 bit byte
// we tag the final two bits
// so 56 bits are copied over
// rest we zero out for consistentcy
static const unsigned char* untag(const unsigned char* ptr)
{
    return reinterpret_cast<const unsigned char*>(
        (((reinterpret_cast<uintptr_t>(ptr) & ~(static_cast<uint64_t>(1) << 63) & ~(static_cast<uint64_t>(1) << 62)) & ~(static_cast<uint64_t>(1) << 61)) & ~(static_cast<uint64_t>(1) << 60)));
}

static void* untagVoid(const unsigned char* ptr)
{
    return const_cast<void*>(reinterpret_cast<const void*>(untag(ptr)));
}

static void* untagVoid(const char16_t* ptr)
{
    return untagVoid(reinterpret_cast<const unsigned char*>(ptr));
}

static bool isTaggedUTF16Ptr(const unsigned char* ptr)
{
    return (reinterpret_cast<uintptr_t>(ptr) & (static_cast<uint64_t>(1) << 63)) != 0;
}

// Do we need to convert the string from UTF-8 to UTF-16?
static bool isTaggedUTF8Ptr(const unsigned char* ptr)
{
    return (reinterpret_cast<uintptr_t>(ptr) & (static_cast<uint64_t>(1) << 61)) != 0;
}

static bool isTaggedExternalPtr(const unsigned char* ptr)
{
    return (reinterpret_cast<uintptr_t>(ptr) & (static_cast<uint64_t>(1) << 62)) != 0;
}

static void free_global_string(void* str, void* ptr, unsigned len)
{
    // i don't understand why this happens
    if (ptr == nullptr)
        return;

    EncodedSlice__freeGlobal(reinterpret_cast<const unsigned char*>(ptr), len);
}

// Invalid sequences become U+FFFD. Returns null if the allocation fails or the result exceeds the max string length.
WTF::String convertUTF8ToString(std::span<const unsigned char> bytes);

// Switching to AtomString doesn't yield a perf benefit because we're recreating it each time.
static const WTF::String toString(EncodedSlice str)
{
    if (str.len == 0 || str.ptr == nullptr) {
        return WTF::String();
    }
    if (isTaggedUTF8Ptr(str.ptr)) [[unlikely]] {
        ASSERT_WITH_MESSAGE(!isTaggedExternalPtr(str.ptr), "UTF8 and external ptr are mutually exclusive. The external will never be freed.");
        // Check if the resulting UTF-16 string could possibly exceed the maximum length.
        // For valid UTF-8, the number of UTF-16 code units is <= the number of UTF-8 bytes
        // (ASCII is 1:1; other code points use multiple UTF-8 bytes per UTF-16 code unit).
        // We only need to compute the actual UTF-16 length when the byte length exceeds the limit.
        size_t maxLength = std::min(Bun__stringSyntheticAllocationLimit, static_cast<size_t>(WTF::String::MaxLength));
        if (str.len > maxLength) [[unlikely]] {
            // UTF-8 byte length != UTF-16 length, so use simdutf to calculate the actual UTF-16 length.
            size_t utf16Length = simdutf::utf16_length_from_utf8(reinterpret_cast<const char*>(untag(str.ptr)), str.len);
            if (utf16Length > maxLength) {
                return {};
            }
        }
        return convertUTF8ToString(std::span { untag(str.ptr), str.len });
    }

    if (isTaggedExternalPtr(str.ptr)) [[unlikely]] {
        // This will fail if the string is too long. Let's make it explicit instead of an ASSERT.
        if (str.len > Bun__stringSyntheticAllocationLimit || str.len > WTF::String::MaxLength) [[unlikely]] {
            free_global_string(nullptr, reinterpret_cast<void*>(const_cast<unsigned char*>(untag(str.ptr))), static_cast<unsigned>(str.len));
            return {};
        }

        return !isTaggedUTF16Ptr(str.ptr)
            ? WTF::String(WTF::ExternalStringImpl::create({ byteCast<Latin1Character>(untag(str.ptr)), str.len }, untagVoid(str.ptr), free_global_string))
            : WTF::String(WTF::ExternalStringImpl::create({ reinterpret_cast<const char16_t*>(untag(str.ptr)), str.len }, untagVoid(str.ptr), free_global_string));
    }

    // This will fail if the string is too long. Let's make it explicit instead of an ASSERT.
    if (str.len > Bun__stringSyntheticAllocationLimit || str.len > WTF::String::MaxLength) [[unlikely]] {
        return {};
    }

    // The caller keeps the characters only for the call. An external string gets a copy for its atom, whereas one of
    // StringImpl::createWithoutCopying() becomes the atom itself, and any thread can then hold it past the call.
    return !isTaggedUTF16Ptr(str.ptr)
        ? WTF::String(WTF::ExternalStringImpl::createStatic({ byteCast<Latin1Character>(untag(str.ptr)), str.len }))
        : WTF::String(WTF::ExternalStringImpl::createStatic({ reinterpret_cast<const char16_t*>(untag(str.ptr)), str.len }));
}

static const WTF::String toStringCopy(EncodedSlice str)
{
    if (str.len == 0 || str.ptr == nullptr) {
        return WTF::String();
    }
    if (isTaggedUTF8Ptr(str.ptr)) [[unlikely]] {
        // Check if the resulting UTF-16 string could possibly exceed the maximum length.
        size_t maxLength = std::min(Bun__stringSyntheticAllocationLimit, static_cast<size_t>(WTF::String::MaxLength));
        if (str.len > maxLength) [[unlikely]] {
            size_t utf16Length = simdutf::utf16_length_from_utf8(reinterpret_cast<const char*>(untag(str.ptr)), str.len);
            if (utf16Length > maxLength) {
                return {};
            }
        }
        return convertUTF8ToString(std::span { untag(str.ptr), str.len });
    }

    if (isTaggedUTF16Ptr(str.ptr)) {
        std::span<char16_t> out;
        auto impl = WTF::StringImpl::tryCreateUninitialized(str.len, out);
        if (!impl) [[unlikely]] {
            return WTF::String();
        }
        memcpy(out.data(), untag(str.ptr), str.len * sizeof(char16_t));
        return WTF::String(WTF::move(impl));
    } else {
        std::span<Latin1Character> out;
        auto impl = WTF::StringImpl::tryCreateUninitialized(str.len, out);
        if (!impl) [[unlikely]]
            return WTF::String();
        memcpy(out.data(), untag(str.ptr), str.len * sizeof(Latin1Character));
        return WTF::String(WTF::move(impl));
    }
}

static void appendToBuilder(EncodedSlice str, WTF::StringBuilder& builder)
{
    if (str.len == 0 || str.ptr == nullptr) {
        return;
    }
    if (isTaggedUTF8Ptr(str.ptr)) [[unlikely]] {
        // Check if the resulting UTF-16 string could possibly exceed the maximum length.
        size_t maxLength = std::min(Bun__stringSyntheticAllocationLimit, static_cast<size_t>(WTF::String::MaxLength));
        if (str.len > maxLength) [[unlikely]] {
            size_t utf16Length = simdutf::utf16_length_from_utf8(reinterpret_cast<const char*>(untag(str.ptr)), str.len);
            if (utf16Length > maxLength) {
                return;
            }
        }
        WTF::String converted = convertUTF8ToString(std::span { untag(str.ptr), str.len });
        builder.append(converted);
        return;
    }
    if (isTaggedUTF16Ptr(str.ptr)) {
        builder.append({ reinterpret_cast<const char16_t*>(untag(str.ptr)), str.len });
        return;
    }

    builder.append({ byteCast<Latin1Character>(untag(str.ptr)), str.len });
}

static JSC::JSString* toJSStringGC(EncodedSlice str, JSC::JSGlobalObject* global)
{
    return JSC::jsString(global->vm(), toStringCopy(str).impl());
}

static const EncodedSlice EncodedSliceEmpty = EncodedSlice { (unsigned char*)"", 0 };
static const BunString BunStringEmpty = BunString { BunStringTag::Empty, nullptr };

static const unsigned char* taggedUTF16Ptr(const char16_t* ptr)
{
    return reinterpret_cast<const unsigned char*>(reinterpret_cast<uintptr_t>(ptr) | (static_cast<uint64_t>(1) << 63));
}

// Overload for `StringImpl*` so callers like `toEncodedSlice(string.impl())` resolve here
// instead of implicitly constructing a temporary `WTF::StringView` (which, in debug builds
// with CHECK_STRINGVIEW_LIFETIME, takes a lock and heap-allocates an UnderlyingString entry).
static EncodedSlice toEncodedSlice(const WTF::StringImpl* str LIFETIME_BOUND)
{
    return (!str || str->isEmpty())
        ? EncodedSliceEmpty
        : EncodedSlice { str->is8Bit() ? byteCast<uint8_t>(str->span8().data()) : taggedUTF16Ptr(str->span16().data()),
              str->length() };
}

static EncodedSlice toEncodedSlice(const WTF::StringView& str)
{
    return str.isEmpty()
        ? EncodedSliceEmpty
        : EncodedSlice { str.is8Bit() ? byteCast<uint8_t>(str.span8().data()) : taggedUTF16Ptr(str.span16().data()),
              str.length() };
}

// `str` is Latin-1 or UTF-16.
static WTF::StringView toStringView(EncodedSlice str)
{
    RELEASE_ASSERT(!isTaggedUTF8Ptr(str.ptr));
    if (isTaggedUTF16Ptr(str.ptr))
        return std::span { reinterpret_cast<const char16_t*>(untag(str.ptr)), str.len };
    return std::span { byteCast<Latin1Character>(untag(str.ptr)), str.len };
}

static void throwException(JSC::ThrowScope& scope, JSC::EncodedJSValue err, JSC::JSGlobalObject* global)
{
    scope.throwException(global,
        JSC::Exception::create(global->vm(), JSC::JSValue::decode(err)));
}

static const WTF::String toStringStatic(EncodedSlice str)
{
    if (str.len == 0 || str.ptr == nullptr) {
        return WTF::String();
    }
    if (isTaggedUTF8Ptr(str.ptr)) [[unlikely]] {
        abort();
    }

    if (isTaggedUTF16Ptr(str.ptr)) {
        return WTF::String(AtomStringImpl::add(std::span { reinterpret_cast<const char16_t*>(untag(str.ptr)), str.len }));
    }

    // Rust `&'static str` / `&'static [u8]` literals are NOT null-terminated,
    // so the previous `ASCIILiteral::fromLiteralUnsafe` path (which `strlen`s
    // and asserts a trailing NUL) over-reads. Intern via a length-bounded span
    // instead — same atom-table caching, no NUL dependency.
    auto* untagged = untag(str.ptr);
    return WTF::String(AtomStringImpl::add(std::span { byteCast<Latin1Character>(untagged), str.len }));
}

// The characters of a name that the VM's cache of identifiers can hold: borrowed Latin-1, or UTF-8 that is all ASCII, and at most Bun::maxLengthOfCachedName of them.
static std::optional<std::span<const Latin1Character>> cacheableName(EncodedSlice str)
{
    if (str.len > Bun::maxLengthOfCachedName || isTaggedUTF16Ptr(str.ptr) || isTaggedExternalPtr(str.ptr))
        return std::nullopt;
    std::span name { byteCast<Latin1Character>(untag(str.ptr)), str.len };
    if (isTaggedUTF8Ptr(str.ptr) && !WTF::charactersAreAllASCII(name))
        return std::nullopt;
    return name;
}

static const JSC::Identifier toIdentifier(EncodedSlice str, JSC::JSGlobalObject* global, Bun::NameIs guess)
{
    if (str.len == 0 || str.ptr == nullptr) {
        return JSC::Identifiers::emptyIdentifier();
    }
    if (auto name = cacheableName(str))
        return Bun::toIdentifier(global->vm(), *name, guess);
    WTF::String wtfstr = Zig::isTaggedExternalPtr(str.ptr) ? toString(str) : Zig::toStringCopy(str);
    JSC::Identifier id = JSC::Identifier::fromString(global->vm(), wtfstr);
    return id;
}

}; // namespace Zig

JSC::JSValue createSystemError(JSC::JSGlobalObject* global, ASCIILiteral message, ASCIILiteral syscall, int err);
JSC::JSValue createSystemError(JSC::JSGlobalObject* global, ASCIILiteral syscall, int err);

static void throwSystemError(JSC::ThrowScope& scope, JSC::JSGlobalObject* globalObject, ASCIILiteral syscall, int err)
{
    scope.throwException(globalObject, createSystemError(globalObject, syscall, err));
}

static void throwSystemError(JSC::ThrowScope& scope, JSC::JSGlobalObject* globalObject, ASCIILiteral message, ASCIILiteral syscall, int err)
{
    scope.throwException(globalObject, createSystemError(globalObject, message, syscall, err));
}

#pragma clang diagnostic pop
