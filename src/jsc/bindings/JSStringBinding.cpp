#include "root.h"

#include "Bindgen/IDLConvert.h"
#include "BunString.h"
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/StringConstructor.h>
#include <wtf/UnalignedAccess.h>

namespace Bun {

using namespace JSC;

extern "C" const StringImpl* JSC__JSString__tryGetValueImpl(JSString* string) { return string->tryGetValueImpl(); }

extern "C" bool JSC__JSString__isEmpty(JSString* string) { return !string->length(); }

extern "C" uintptr_t JSC__JSString__addressOfAtom(JSString* string)
{
    ASSERT(string->getValueImpl()->isAtom());
    return std::bit_cast<uintptr_t>(string->getValueImpl());
}

extern "C" const StringImpl* JSC__JSString__resolve(JSString* string, JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    (void)string->value(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return string->tryGetValueImpl();
}

extern "C" JSString* JSC__JSValue__toResolvedString(EncodedJSValue value, JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSString* string = JSValue::decode(value).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    (void)string->value(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return string;
}

extern "C" JSString* JSC__JSValue__callStringConstructor(EncodedJSValue value, JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSString* string = stringConstructor(globalObject, JSValue::decode(value));
    RETURN_IF_EXCEPTION(scope, nullptr);
    return string;
}

extern "C" JSString* JSC__JSValue__toAtomString(EncodedJSValue value, JSGlobalObject* globalObject)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSString* string = JSValue::decode(value).toString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    (void)string->toAtomString(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return string;
}

extern "C" JSString* JSC__JSValue__toUSVString(EncodedJSValue value, JSGlobalObject* globalObject)
{
    return WebCore::convert<Bun::Bindgen::IDLRawUSVString>(*globalObject, JSValue::decode(value));
}

extern "C" bool JSC__JSString__ownsItsCharacters(JSString* string)
{
    auto* impl = string->tryGetValueImpl();
    return impl && !impl->isSubString();
}

extern "C" StringImpl* JSC__Identifier__latin1AtomFor(JSGlobalObject* globalObject, StringImpl& string)
{
    if (string.is8Bit() || string.isAtom() || !WTF::charactersAreAllLatin1(string.span16()))
        return nullptr;
    return Identifier::fromString(globalObject->vm(), String(string)).releaseImpl().leakRef();
}

static NEVER_INLINE EncodedJSValue createAnyString(JSGlobalObject* globalObject, const uint8_t* characters, size_t byteLength, bool is8Bit)
{
    RefPtr impl = tryCopyCharacters({ characters, byteLength }, is8Bit);
    if (!impl) [[unlikely]] {
        auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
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

extern "C" EncodedJSValue JSC__JSString__createByCopying(JSGlobalObject* globalObject, const uint8_t* characters, size_t byteLength, bool is8Bit)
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

// Another holder has been charged for it, but now this heap keeps it alive, too.
extern "C" EncodedJSValue JSC__JSString__adoptShared(JSGlobalObject* globalObject, StringImpl* string)
{
    size_t cost = std::max(string->cost(), string->costDuringGC());
    JSString* result = jsString(globalObject->vm(), String(adoptRef(*string)));
    globalObject->vm().heap.reportExtraMemoryAllocated(result, cost);
    return JSValue::encode(result);
}

}
