/*
 *  Copyright (C) 1999-2002 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2004-2021 Apple Inc. All rights reserved.
 *
 *  This library is free software; you can redistribute it and/or
 *  modify it under the terms of the GNU Library General Public
 *  License as published by the Free Software Foundation; either
 *  version 2 of the License, or (at your option) any later version.
 *
 *  This library is distributed in the hope that it will be useful,
 *  but WITHOUT ANY WARRANTY; without even the implied warranty of
 *  MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
 *  Library General Public License for more details.
 *
 *  You should have received a copy of the GNU Library General Public License
 *  along with this library; see the file COPYING.LIB.  If not, write to
 *  the Free Software Foundation, Inc., 51 Franklin Street, Fifth Floor,
 *  Boston, MA 02110-1301, USA.
 *
 */

#include "config.h"
#include "JSString.h"

#if ENABLE(AOT)
#include "AOTPropertyCachesStringKeys.h"
#endif
#include "JSGlobalObjectFunctions.h"
#include "JSGlobalObjectInlines.h"
#include "JSObjectInlines.h"
#include "JSStringVisitInlines.h"
#include "StringObject.h"
#include "StrongInlines.h"
#include "StructureCreateInlines.h"
#include <wtf/NeverDestroyed.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC {

const ClassInfo JSString::s_info = { "string"_s, nullptr, nullptr, nullptr, CREATE_METHOD_TABLE(JSString) };

Structure* JSString::createStructure(VM& vm, JSGlobalObject* globalObject, JSValue proto)
{
    return Structure::create(vm, globalObject, proto, defaultTypeInfo(), info());
}

JSString* JSString::createEmptyString(VM& vm)
{
    JSString* newString = new (NotNull, allocateCell<JSString>(vm)) JSString(vm, *StringImpl::empty());
    newString->finishCreation(vm);
    return newString;
}

template<>
void JSRopeString::RopeBuilder<RecordOverflow>::expand()
{
    RELEASE_ASSERT(!this->hasOverflowed());
    ASSERT(m_index == JSRopeString::s_maxInternalRopeLength);
    static_assert(3 == JSRopeString::s_maxInternalRopeLength);
    ASSERT(m_length);
    ASSERT(m_strings[0]->length());
    ASSERT(m_strings[1]->length());
    ASSERT(m_strings[2]->length());

    JSString* string = JSRopeString::create(m_vm, m_strings[0], m_strings[1], m_strings[2]);
    ASSERT(string->length() == m_length);
    m_strings[0] = string;
    m_index = 1;
}

void JSString::dumpToStream(const JSCell* cell, PrintStream& out)
{
    const JSString* thisObject = uncheckedDowncast<JSString>(cell);
    out.printf("<%p, %s, [%u], ", thisObject, thisObject->className().characters(), thisObject->length());
    uintptr_t pointer = thisObject->fiberConcurrently();
    if (pointer & isRopeInPointer) {
        if (pointer & JSRopeString::isSubstringInPointer)
            out.printf("[substring]");
        else
            out.printf("[rope]");
    } else {
        if (WTF::StringImpl* ourImpl = std::bit_cast<StringImpl*>(pointer)) {
            if (ourImpl->is8Bit())
                out.printf("[8 %p]", ourImpl->span8().data());
            else
                out.printf("[16 %p]", ourImpl->span16().data());
        }
    }
    out.printf(">");
}

bool JSString::equalSlowCase(JSGlobalObject* globalObject, JSString* other) const
{
    return equalInline(globalObject, other);
}

#if USE(BUN_JSC_ADDITIONS)
bool JSString::equalResolvingRopes(JSString* other) const
{
    if (length() != other->length())
        return false;
    const JSString* operands[2] { this, other };
    if (isNonSubstringRope() && other->isNonSubstringRope())
        static_cast<const JSRopeString*>(this)->resolveRope(nullptr);
    if (!equalWithoutResolvingRopes(other)) {
        for (auto* operand : operands) {
            if (operand->isNonSubstringRope())
                static_cast<const JSRopeString*>(operand)->resolveRope(nullptr);
        }
        return false;
    }
    if (isNonSubstringRope() && other->isRope())
        static_cast<const JSRopeString*>(this)->resolveRope(nullptr);
    else if (isRope() && other->isNonSubstringRope())
        static_cast<const JSRopeString*>(other)->resolveRope(nullptr);
    // A piece of another string takes the characters of its equal as well, where they are stored as wide as its own: whoever compares it again finds them in one piece.
    for (unsigned i = 0; i < 2; ++i) {
        const JSString* flat = operands[1 - i];
        if (!operands[i]->isRope() || flat->isRope())
            continue;
        StringImpl* impl = flat->valueInternal().get();
        if (impl && impl->is8Bit() == operands[i]->is8Bit())
            static_cast<const JSRopeString*>(operands[i])->convertToNonRope(RefPtr<StringImpl> { impl });
    }
    return true;
}

StringView JSRopeString::LeafIterator::next()
{
    while (true) {
        const JSString* string = m_pending.takeLast();
        if (!string->isRope())
            return StringView { string->valueInternal().get() };
        auto* rope = static_cast<const JSRopeString*>(string);
        if (rope->isSubstring())
            return StringView { rope->substringBase()->valueInternal().get() }.substring(rope->substringOffset(), rope->length());
        for (unsigned i = JSRopeString::s_maxInternalRopeLength; i--;) {
            if (const JSString* fiber = rope->fiber(i))
                m_pending.append(fiber);
        }
    }
}

bool JSString::equalWithoutResolvingRopes(JSString* other) const
{
    // A rope beside characters that lie in one piece, all of 8 bits: `type + "; charset=" + charset` beside the text that was there the last time. Each piece of the rope is compared where it
    // would lie. Nothing is answered for a rope that is deeper than the room here, or that holds a piece of 16 bits.
    auto ropeEqualsCharacters = [](const JSRopeString* rope, std::span<const Latin1Character> characters) -> std::optional<bool> {
        constexpr unsigned room = 24;
        std::array<const JSString*, room> pending;
        unsigned count = 0;
        pending[count++] = rope;
        size_t position = 0;
        while (count) {
            const JSString* string = pending[--count];
            std::span<const Latin1Character> piece;
            if (!string->isRope()) {
                const StringImpl* impl = string->tryGetValueImpl();
                if (!impl)
                    continue;
                if (!impl->is8Bit())
                    return std::nullopt;
                piece = impl->span8();
            } else if (auto* part = static_cast<const JSRopeString*>(string); part->isSubstring()) {
                const StringImpl* impl = part->substringBase()->tryGetValueImpl();
                if (!impl->is8Bit())
                    return std::nullopt;
                piece = impl->span8().subspan(part->substringOffset(), part->length());
            } else {
                if (count + JSRopeString::s_maxInternalRopeLength > room)
                    return std::nullopt;
                for (unsigned i = JSRopeString::s_maxInternalRopeLength; i--;) {
                    if (const JSString* fiber = part->fiber(i))
                        pending[count++] = fiber;
                }
                continue;
            }
            if (!equalSpans(piece, characters.subspan(position, piece.size())))
                return false;
            position += piece.size();
        }
        return true;
    };
    for (auto [rope, flat] : { std::pair { this, static_cast<const JSString*>(other) }, std::pair { static_cast<const JSString*>(other), this } }) {
        if (!rope->isNonSubstringRope() || flat->isRope())
            continue;
        const StringImpl* impl = flat->tryGetValueImpl();
        if (!impl || !impl->is8Bit())
            break;
        if (std::optional<bool> answer = ropeEqualsCharacters(static_cast<const JSRopeString*>(rope), impl->span8()))
            return *answer;
        break;
    }

    auto runOf = [](const JSString* string) -> StringView {
        if (!string->isRope())
            return StringView { string->valueInternal().get() };
        auto* part = static_cast<const JSRopeString*>(string);
        return StringView { part->substringBase()->valueInternal().get() }.substring(part->substringOffset(), part->length());
    };
    if (!isNonSubstringRope() && !other->isNonSubstringRope())
        return runOf(this) == runOf(other);

    unsigned remaining = length();
    ASSERT(remaining == other->length());
    JSRopeString::LeafIterator left { this };
    JSRopeString::LeafIterator right { other };
    StringView a;
    StringView b;
    while (remaining) {
        while (a.isEmpty())
            a = left.next();
        while (b.isEmpty())
            b = right.next();
        unsigned common = std::min(a.length(), b.length());
        bool isSameMemory = a.rawCharacters() == b.rawCharacters() && a.is8Bit() == b.is8Bit();
        if (!isSameMemory && a.left(common) != b.left(common))
            return false;
        a = a.substring(common);
        b = b.substring(common);
        remaining -= common;
    }
    return true;
}
#endif

size_t JSString::estimatedSize(JSCell* cell, VM& vm)
{
    JSString* thisObject = asString(cell);
    uintptr_t pointer = thisObject->fiberConcurrently();
    if (pointer & isRopeInPointer)
        return Base::estimatedSize(cell, vm);
    return Base::estimatedSize(cell, vm) + std::bit_cast<StringImpl*>(pointer)->costDuringGC();
}

template<typename Visitor>
void JSString::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSString* thisObject = asString(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);

    visitFields(thisObject, visitor);
}

DEFINE_VISIT_CHILDREN(JSString);

template<typename CharacterType>
void JSRopeString::resolveRopeInternalNoSubstring(std::span<CharacterType> buffer, uint8_t* stackLimit) const
{
    resolveToBuffer(fiber0(), fiber1(), fiber2(), buffer, stackLimit);
}

#if ENABLE(AOT)
static NEVER_INLINE AtomString atomStringOfWideSubstring(std::span<const char16_t> characters)
{
    std::array<Latin1Character, AOT::SharedPart::maxLength> buffer;
    if (std::optional latin1 = AOT::latin1CharactersOf(characters, buffer))
        return *latin1;
    return characters;
}

static NEVER_INLINE RefPtr<StringImpl> tryMakeCharactersOfWideSubstring(AOT::Instance& instance, const JSRopeString& string, std::span<const char16_t> characters)
{
    if (characters.size() < AOT::SharedPart::minLength || characters.size() > AOT::SharedPart::maxLength)
        return nullptr;
    return AOT::makeCharactersOfShortPart(instance, string, characters);
}
#endif

// The characters of a substring that becomes flat. It is shorter than its base.
static NEVER_INLINE Ref<StringImpl> makeCharactersOfSubstring(const JSRopeString& string, StringImpl& base, unsigned offset, unsigned length)
{
#if ENABLE(AOT)
    // The end of a collection names stack frames by strings that are dead, and has already swept the cache of short parts.
    if (!base.is8Bit() && !string.vm().heap.worldIsStopped()) {
        if (AOT::Instance* instance = string.vm().aotState().onlyInstance) [[unlikely]] {
            if (RefPtr impl = tryMakeCharactersOfWideSubstring(*instance, string, base.span16().subspan(offset, length)))
                return impl.releaseNonNull();
        }
    }
#else
    UNUSED_PARAM(string);
#endif
    return StringImpl::createSubstringSharingImpl(base, offset, length);
}

GCOwnedDataScope<AtomStringImpl*> JSRopeString::resolveRopeToAtomString(JSGlobalObject* globalObject) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto convertToAtomString = [this](StringImpl* string) -> GCOwnedDataScope<AtomStringImpl*> {
        ASSERT(!string || string->isAtom());
        return { this, static_cast<AtomStringImpl*>(string) };
    };

    if (length() > maxLengthForOnStackResolve) {
        scope.release();
        constexpr bool reportAllocation = true;
        return convertToAtomString(resolveRopeWithFunction<reportAllocation>(globalObject, [&](Ref<StringImpl>&& newImpl) {
            return AtomStringImpl::add(Ref { WTF::move(newImpl) }.ptr());
        }));
    }

    RefPtr<AtomStringImpl> atomString;
    uint8_t* stackLimit = std::bit_cast<uint8_t*>(vm.softStackLimit());
    if (!isSubstring()) {
        if (is8Bit()) {
            std::array<Latin1Character, maxLengthForOnStackResolve> buffer;
            resolveRopeInternalNoSubstring(std::span { buffer }.first(length()), stackLimit);
            atomString = AtomStringImpl::add(std::span<const Latin1Character> { buffer }.first(length()));
        } else {
            std::array<char16_t, maxLengthForOnStackResolve> buffer;
            resolveRopeInternalNoSubstring(std::span { buffer }.first(length()), stackLimit);
            atomString = AtomStringImpl::add(std::span<const char16_t> { buffer }.first(length()));
        }
    } else {
        const StringImpl& base = *substringBase()->valueInternal().get();
        if (base.is8Bit())
            atomString = AtomStringImpl::add(base.span8().subspan(substringOffset(), length()));
        else {
            std::span<const char16_t> characters = base.span16().subspan(substringOffset(), length());
#if ENABLE(AOT)
            if (vm.hasCompiledCode()) [[unlikely]]
                atomString = atomStringOfWideSubstring(characters).releaseImpl();
            else
#endif
                atomString = AtomStringImpl::add(characters);
        }
    }

    size_t sizeToReport = atomString->hasOneRef() ? atomString->cost() : 0;
    convertToNonRope(RefPtr<StringImpl> { WTF::move(atomString) });
    // If we resolved a string that didn't previously exist, notify the heap that we've grown.
    vm.heap.reportExtraMemoryAllocated(this, sizeToReport);
    return { this, static_cast<AtomStringImpl*>(valueInternal().get()) };
}

GCOwnedDataScope<AtomStringImpl*> JSRopeString::resolveRopeToExistingAtomString(JSGlobalObject* globalObject) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (length() > maxLengthForOnStackResolve) {
        RefPtr<AtomStringImpl> existingAtomString;
        constexpr bool reportAllocation = true;
        resolveRopeWithFunction<reportAllocation>(globalObject, [&](Ref<StringImpl>&& newImplMoveIn) -> Ref<StringImpl> {
            Ref newImpl = WTF::move(newImplMoveIn);
            existingAtomString = AtomStringImpl::lookUp(newImpl.ptr());
            if (existingAtomString)
                return Ref { *existingAtomString };
            return WTF::move(newImpl);
        });
        RETURN_IF_EXCEPTION(scope, { });
        return { this, existingAtomString.get() };
    }

    RefPtr<AtomStringImpl> existingAtomString;
    if (!isSubstring()) {
        uint8_t* stackLimit = std::bit_cast<uint8_t*>(vm.softStackLimit());
        if (is8Bit()) {
            std::array<Latin1Character, maxLengthForOnStackResolve> buffer;
            resolveRopeInternalNoSubstring(std::span { buffer }.first(length()), stackLimit);
            existingAtomString = AtomStringImpl::lookUp(std::span { buffer }.first(length()));
        } else {
            std::array<char16_t, maxLengthForOnStackResolve> buffer;
            resolveRopeInternalNoSubstring(std::span { buffer }.first(length()), stackLimit);
            existingAtomString = AtomStringImpl::lookUp(std::span { buffer }.first(length()));
        }
    } else
        existingAtomString = StringView { substringBase()->valueInternal() }.substring(substringOffset(), length()).toExistingAtomString().releaseImpl();

    if (existingAtomString)
        convertToNonRope(existingAtomString.get());
    return { this, existingAtomString.get() };
}

static const RefPtr<StringImpl>& nullStringImpl()
{
    static NeverDestroyed<const RefPtr<StringImpl>> null;
    return null.get();
}

static uint8_t* stackLimitOfCurrentThread(VM& vm)
{
    const StackBounds& stack = Thread::currentSingleton().stack();
    void* limit = vm.softStackLimit();
    return static_cast<uint8_t*>(stack.contains(limit) ? limit : stack.recursionLimit());
}

template<bool reportAllocation, typename Function>
const RefPtr<StringImpl>& JSRopeString::resolveRopeWithFunction(JSGlobalObject* nullOrGlobalObjectForOOM, NOESCAPE const Function& function) const
{
    ASSERT(isRope());

    VM& vm = this->vm();
    if constexpr (validateDFGDoesGC)
        vm.verifyCanGC();

    if (isSubstring()) {
        ASSERT(!substringBase()->isRope());
        convertToNonRope(function(makeCharactersOfSubstring(*this, *substringBase()->valueInternal().get(), substringOffset(), length())));
        return valueInternal();
    }

    auto stackLimit = [&] {
        if constexpr (reportAllocation)
            return std::bit_cast<uint8_t*>(vm.softStackLimit());
        else
            return stackLimitOfCurrentThread(vm);
    };

    if (is8Bit()) {
        std::span<Latin1Character> buffer;
        auto newImpl = StringImpl::tryCreateUninitialized(length(), buffer);
        if (!newImpl) {
            outOfMemory(nullOrGlobalObjectForOOM);
            return nullStringImpl();
        }

        size_t sizeToReport = newImpl->cost();
        resolveRopeInternalNoSubstring(buffer, stackLimit());
        convertToNonRope(function(newImpl.releaseNonNull()));
        if constexpr (reportAllocation)
            vm.heap.reportExtraMemoryAllocated(this, sizeToReport);
        return valueInternal();
    }
    
    std::span<char16_t> buffer;
    auto newImpl = StringImpl::tryCreateUninitialized(length(), buffer);
    if (!newImpl) {
        outOfMemory(nullOrGlobalObjectForOOM);
        return nullStringImpl();
    }

    size_t sizeToReport = newImpl->cost();
    resolveRopeInternalNoSubstring(buffer, stackLimit());
    convertToNonRope(function(newImpl.releaseNonNull()));
    if constexpr (reportAllocation)
        vm.heap.reportExtraMemoryAllocated(this, sizeToReport);
    return valueInternal();
}

const RefPtr<StringImpl>& JSRopeString::resolveRope(JSGlobalObject* nullOrGlobalObjectForOOM) const
{
    constexpr bool reportAllocation = true;
    return resolveRopeWithFunction<reportAllocation>(nullOrGlobalObjectForOOM, [](Ref<StringImpl>&& newImpl) {
        return WTF::move(newImpl);
    });
}

const RefPtr<StringImpl>& JSRopeString::resolveRopeWithoutGC() const
{
    constexpr bool reportAllocation = false;
    return resolveRopeWithFunction<reportAllocation>(nullptr, [](Ref<StringImpl>&& newImpl) {
        return WTF::move(newImpl);
    });
}

void JSRopeString::outOfMemory(JSGlobalObject* nullOrGlobalObjectForOOM) const
{
    ASSERT(isRope());
    if (nullOrGlobalObjectForOOM) {
        VM& vm = nullOrGlobalObjectForOOM->vm();
        auto scope = DECLARE_THROW_SCOPE(vm);
        throwOutOfMemoryError(nullOrGlobalObjectForOOM, scope);
    }
}

JSValue JSString::toPrimitive(JSGlobalObject*, PreferredPrimitiveType) const
{
    return const_cast<JSString*>(this);
}

double JSString::toNumber(JSGlobalObject* globalObject) const
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto view = this->view(globalObject);
    RETURN_IF_EXCEPTION(scope, 0);
    return jsToNumber(view);
}

inline StringObject* StringObject::create(VM& vm, JSGlobalObject* globalObject, JSString* string)
{
    StringObject* object = new (NotNull, allocateCell<StringObject>(vm)) StringObject(vm, globalObject->stringObjectStructure());
    object->finishCreation(vm, string);
    return object;
}

JSObject* JSString::toObject(JSGlobalObject* globalObject) const
{
    return StringObject::create(globalObject->vm(), globalObject, const_cast<JSString*>(this));
}

bool JSString::getStringPropertyDescriptor(JSGlobalObject* globalObject, PropertyName propertyName, PropertyDescriptor& descriptor)
{
    if (propertyName == Identifiers::lengthAtom()) {
        descriptor.setDescriptor(jsNumber(length()), PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
        return true;
    }

    std::optional<uint32_t> index = parseIndex(propertyName);
    if (index && index.value() < length()) {
        descriptor.setDescriptor(getIndex(globalObject, index.value()), PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly);
        return true;
    }

    return false;
}

GCOwnedDataScope<const RefPtr<StringImpl>&> JSString::tryGetValueWithoutGC() const
{
    if (isRope()) {
        // Pass nullptr for the JSGlobalObject so that resolveRope does not throw in the event of an OOM error.
        return { this, static_cast<const JSRopeString*>(this)->resolveRopeWithoutGC() };
    }
    return { this, valueInternal() };
}

JSString* jsStringWithCacheSlowCase(VM& vm, StringImpl& stringImpl)
{
    ASSERT(stringImpl.length() > 1 || (stringImpl.length() == 1 && stringImpl[0] > maxSingleCharacterString));
    JSString* string = JSString::create(vm, stringImpl);
    vm.lastCachedString.setWithoutWriteBarrier(string);
    return string;
}

JSString* NonLatin1SingleCharacterStringCache::make(VM& vm, GCDeferralContext* deferralContext, char16_t c)
{
    ASSERT(c > maxSingleCharacterString);
    auto& entry = m_cache[c % capacity];
    if (entry.character == c)
        return entry.string;
    JSString* string = JSString::create(vm, deferralContext, StringImpl::create(std::span { &c, 1 }));
    entry = { string, c };
    return string;
}

#if USE(BUN_JSC_ADDITIONS)

void JSRopeString::iterRopeInternalNoSubstring(jsstring_iterator* iter) const
{
    for (size_t i = 0; i < s_maxInternalRopeLength && fiber(i) && !iter->stop; ++i) {
        if (fiber(i)->isRope()) {
            iterRopeSlowCase(iter);
            return;
        }
    }

    size_t position = 0;

    for (size_t i = 0; i < s_maxInternalRopeLength && fiber(i) && !iter->stop; ++i) {
        const StringImpl& fiberString = *fiber(i)->valueInternal().get();
        unsigned length = fiberString.length();
        if (fiberString.is8Bit())
            StringImpl::iterCharacters(iter, position, fiberString.span8().data(), length);
        else
            StringImpl::iterCharacters(iter, position, fiberString.span16().data(), length);
        position += length;
    }

    ASSERT(iter->stop || length() == position);
}

void JSRopeString::iterRope(jsstring_iterator *iter) const
{
     ASSERT(isRope());

    if (isSubstring()) {
        ASSERT(!substringBase()->isRope());
        StringImpl *impl = substringBase()->valueInternal().get();

        if (impl->is8Bit()) {
            auto ptr = impl->span8().data() + substringOffset();
            size_t end = length();
            iter->append8(iter, (void*)ptr, end);
        } else {
            auto ptr = impl->span16().data() + substringOffset();
            size_t end = length();
            iter->append16(iter, (void*)ptr, end);
        }

        return;
    }


    iterRopeInternalNoSubstring(iter);
}

void JSRopeString::iterRopeSlowCase(jsstring_iterator* iter) const
{
    size_t position = length(); // We will be working backwards over the rope.
    Vector<JSString*, 32, UnsafeVectorOverflow> workQueue; // These strings are kept alive by the parent rope, so using a Vector is OK.

    for (size_t i = 0; i < s_maxInternalRopeLength && fiber(i); ++i)
        workQueue.append(fiber(i));

    while (!workQueue.isEmpty() && !iter->stop) {
        JSString* currentFiber = workQueue.last();
        workQueue.removeLast();

        if (currentFiber->isRope()) {
            JSRopeString* currentFiberAsRope = static_cast<JSRopeString*>(currentFiber);
            if (currentFiberAsRope->isSubstring()) {
                ASSERT(!currentFiberAsRope->substringBase()->isRope());
                StringImpl* string = static_cast<StringImpl*>(
                    currentFiberAsRope->substringBase()->valueInternal().get());
                unsigned offset = currentFiberAsRope->substringOffset();
                unsigned length = currentFiberAsRope->length();
                position -= length;
                if (string->is8Bit())
                    StringImpl::iterCharacters(iter, position, string->span8().data() + offset, length);
                else
                    StringImpl::iterCharacters(iter, position, string->span16().data() + offset, length);
                continue;
            }
            for (size_t i = 0; i < s_maxInternalRopeLength && currentFiberAsRope->fiber(i) && !iter->stop; ++i)
                workQueue.append(currentFiberAsRope->fiber(i));
            continue;
        }

        StringImpl* string = static_cast<StringImpl*>(currentFiber->valueInternal().get());
        unsigned length = string->length();
        position -= length;
        if (string->is8Bit())
            StringImpl::iterCharacters(iter, position, string->span8().data(), length);
        else
            StringImpl::iterCharacters(iter, position, string->span16().data(), length);
    }

    ASSERT(position == 0 || iter->stop);
}

#endif


} // namespace JSC

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END