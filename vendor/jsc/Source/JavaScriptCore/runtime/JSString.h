/*
 *  Copyright (C) 1999-2001 Harri Porten (porten@kde.org)
 *  Copyright (C) 2001 Peter Kelly (pmk@post.com)
 *  Copyright (C) 2003-2023 Apple Inc. All rights reserved.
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

#pragma once

#include "ArgList.h"
#include "BuiltinNames.h"
#include "CallFrame.h"
#include "EnsureStillAliveHere.h"
#include "ExceptionEventLocation.h"
#include "GCOwnedDataScope.h"
#include "GetVM.h"
#include "Identifier.h"
#include "PropertyDescriptor.h"
#include "PropertySlot.h"
#include "Structure.h"
#include "ThrowScope.h"
#include <array>
#include <wtf/CheckedArithmetic.h>
#include <wtf/ForbidHeapAllocation.h>
#include <wtf/UnalignedAccess.h>
#include <wtf/text/StringView.h>

#if USE(BUN_JSC_ADDITIONS)
#include <wtf/ForkExtras.h>
#endif

#if OS(DARWIN)
#include <mach/vm_param.h>
#endif

namespace JSC {

class JSString;
class JSRopeString;
class LLIntOffsetsExtractor;
class RegExpObject;

JSString* jsEmptyString(VM&);
// All of these return the empty string if passed a null string.
JSString* jsString(VM&, StringImpl*);
JSString* jsString(VM&, RefPtr<StringImpl>&&);
JSString* jsString(VM&, StringView);
JSString* jsString(VM&, const String&) = delete;
JSString* jsString(VM&, const AtomString&) = delete;
template<WTF::StringImplClass T> JSString* jsString(VM&, const RefPtr<T>&);
template<WTF::StringImplClass T> requires (!std::same_as<T, StringImpl>) JSString* jsString(VM&, RefPtr<T>&&);
template<WTF::StringImplClass T> JSString* jsString(VM&, const Ref<T>&);
template<WTF::StringImplClass T> JSString* jsString(VM&, Ref<T>&&);

JSString* jsSingleCharacterString(VM&, char16_t);
JSString* jsSingleCharacterString(VM&, Latin1Character);
JSString* jsSubstring(VM&, StringImpl*, unsigned offset, unsigned length);

// Non-trivial strings are two or more characters long.
// These functions are faster than just calling jsString.
JSString* jsNontrivialString(VM&, StringImpl*);
JSString* jsNontrivialString(VM&, RefPtr<StringImpl>&&);
JSString* jsNontrivialString(VM&, ASCIILiteral);
JSString* jsShortString(VM&, Ref<StringImpl>&&);

// Should be used for strings that are owned by an object that will
// likely outlive the JSValue this makes, such as the parse tree or a
// DOM object that contains a String
JSString* jsOwnedString(VM&, StringImpl*);
JSString* jsOwnedStringKeepingImpl(VM&, StringImpl&);

bool isJSString(JSCell*);
bool isJSString(JSValue);
JSString* asString(JSValue);

// In 64bit architecture, JSString and JSRopeString have the following memory layout to make sizeof(JSString) == 16 and sizeof(JSRopeString) == 32.
// JSString has only one pointer. We use it for String. length() and is8Bit() queries go to StringImpl. In JSRopeString, we reuse the above pointer
// place for the 1st fiber. JSRopeString has three fibers so its size is 48. To keep length and is8Bit flag information in JSRopeString, JSRopeString
// encodes these information into the fiber pointers. is8Bit flag is encoded in the 1st fiber pointer. length is embedded directly, and two fibers
// are compressed into 12bytes. isRope information is encoded in the first fiber's LSB.
//
// Since length of JSRopeString should be frequently accessed compared to each fiber, we put length in contiguous 32byte field, and compress 2nd
// and 3rd fibers into the following 80byte fields. One problem is that now 2nd and 3rd fibers are split. Storing and loading 2nd and 3rd fibers
// are not one pointer load operation. To make concurrent collector work correctly, we must initialize 2nd and 3rd fibers at JSRopeString creation
// and we must not modify these part later.
//
//              0                        8        10               16          20           24           26           28           32
// JSString     [   ID      ][  header  ][   String pointer      0]
// JSRopeString [   ID      ][  header  ][   1st fiber         xyz][  length  ][2nd lower32][2nd upper16][3rd lower16][3rd upper32]
//                                                               ^
//                                            x:(is8Bit),y:(isSubstring),z:(isRope) bit flags
class JSString : public JSCell {
public:
    friend class JIT;
    friend class VM;
    friend class SpecializedThunkJIT;
    friend class JSRopeString;
    friend class MarkStack;
    friend class NonLatin1SingleCharacterStringCache;
    friend class SlotVisitor;
    friend class SmallStrings;

    typedef JSCell Base;
    // Do we really need OverridesGetOwnPropertySlot?
    // FIXME: https://bugs.webkit.org/show_bug.cgi?id=212956
    // Do we really need InterceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero?
    // FIXME: https://bugs.webkit.org/show_bug.cgi?id=212958
    static constexpr unsigned StructureFlags = Base::StructureFlags | OverridesGetOwnPropertySlot | InterceptsGetOwnPropertySlotByIndexEvenWhenLengthIsNotZero | StructureIsImmortal | OverridesPut;
    static constexpr uint8_t numberOfLowerTierPreciseCells = 0;

    static constexpr DestructionMode needsDestruction = NeedsDestruction;
    static void destroy(JSCell*);

    // We specialize the string subspace to get the fastest possible sweep. This wouldn't be
    // necessary if JSString didn't have a destructor.
    template<typename, SubspaceAccess>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return &vm.stringSpace();
    }

    // We employ overflow checks in many places with the assumption that MaxLength
    // is INT_MAX. Hence, it cannot be changed into another length value without
    // breaking all the bounds and overflow checks that assume this.
    static constexpr unsigned MaxLength = std::numeric_limits<int32_t>::max();
    static_assert(MaxLength == StringImpl::MaxLength);

    // Minimum rope length for rope-walk optimizations (tryFindOneChar, tryReplaceOneChar).
    static constexpr unsigned minLengthForRopeWalk = 0x128;
    static constexpr unsigned maxDepthOfWalkToSubstring = 8;

    static constexpr uintptr_t isRopeInPointer = 0x1;

    static constexpr unsigned maxLengthForOnStackResolve = 2048;

    template<typename CharacterType>
    inline void resolveToBuffer(std::span<CharacterType>);

private:
    RefPtr<StringImpl>& uninitializedValueInternal() const
    {
        return *std::bit_cast<RefPtr<StringImpl>*>(&m_fiber);
    }

    RefPtr<StringImpl>& valueInternal() const
    {
        ASSERT(!isRope());
        return uninitializedValueInternal();
    }

    static constexpr TypeInfo defaultTypeInfo() { return TypeInfo(StringType, StructureFlags); }
    static constexpr int32_t defaultTypeInfoBlob()
    {
        return TypeInfoBlob::typeInfoBlob(NonArray, defaultTypeInfo().type(), defaultTypeInfo().inlineTypeFlags());
    }

    static constexpr int32_t typeInfoBlobForAtomness(bool isAtom)
    {
        auto flags = static_cast<TypeInfo::InlineTypeFlags>(defaultTypeInfo().inlineTypeFlags() | (isAtom ? TypeInfoPerCellBit : 0));
        return TypeInfoBlob::typeInfoBlob(NonArray, defaultTypeInfo().type(), flags);
    }

    JSString(VM& vm, Ref<StringImpl>&& value)
        : JSCell(CreatingWellDefinedBuiltinCell, vm.stringStructure.get()->id(), typeInfoBlobForAtomness(value->isAtom()))
    {
        new (&uninitializedValueInternal()) RefPtr<StringImpl>(WTF::move(value));
    }

    JSString(VM& vm)
        : JSCell(CreatingWellDefinedBuiltinCell, vm.stringStructure.get()->id(), defaultTypeInfoBlob())
        , m_fiber(isRopeInPointer)
    {
    }

    void finishCreation(VM& vm, unsigned length)
    {
        ASSERT_UNUSED(length, length > 0);
        ASSERT(valueInternal());
        Base::finishCreation(vm);
    }

    void finishCreation(VM& vm, unsigned length, size_t cost)
    {
        ASSERT_UNUSED(length, length > 0);
        ASSERT(valueInternal());
        Base::finishCreation(vm);
        vm.heap.reportExtraMemoryAllocated(this, cost);
    }

    void finishCreation(VM& vm, GCDeferralContext* deferralContext, unsigned length, size_t cost)
    {
        ASSERT_UNUSED(length, length > 0);
        ASSERT(valueInternal());
        Base::finishCreation(vm);
        vm.heap.reportExtraMemoryAllocated(deferralContext, this, cost);
    }

    static JSString* createEmptyString(VM&);

    static JSString* create(VM& vm, Ref<StringImpl>&& value)
    {
        unsigned length = value->length();
        ASSERT(length > 0);
        size_t cost = value->cost();
        JSString* newString = new (NotNull, allocateCell<JSString>(vm)) JSString(vm, WTF::move(value));
        newString->finishCreation(vm, length, cost);
        return newString;
    }

    static JSString* create(VM& vm, GCDeferralContext* deferralContext, Ref<StringImpl>&& value)
    {
        unsigned length = value->length();
        ASSERT(length > 0);
        size_t cost = value->cost();
        JSString* newString = new (NotNull, allocateCell<JSString>(vm, deferralContext)) JSString(vm, WTF::move(value));
        newString->finishCreation(vm, deferralContext, length, cost);
        return newString;
    }
    static JSString* createHasOtherOwner(VM& vm, Ref<StringImpl>&& value)
    {
        unsigned length = value->length();
        JSString* newString = new (NotNull, allocateCell<JSString>(vm)) JSString(vm, WTF::move(value));
        newString->finishCreation(vm, length);
        return newString;
    }

protected:
    DECLARE_DEFAULT_FINISH_CREATION;

public:
    Identifier toIdentifier(JSGlobalObject*) const;
    GCOwnedDataScope<AtomStringImpl*> toAtomString(JSGlobalObject*) const;
    GCOwnedDataScope<AtomStringImpl*> toExistingAtomString(JSGlobalObject*) const;

    GCOwnedDataScope<StringView> view(JSGlobalObject*) const;
    GCOwnedDataScope<StringView> tryGetView() const;

    ALWAYS_INLINE bool equalInline(JSGlobalObject*, JSString* other) const;
    inline bool equal(JSGlobalObject*, JSString* other) const;
#if USE(BUN_JSC_ADDITIONS)
    JS_EXPORT_PRIVATE bool equalResolvingRopes(JSString* other) const;
#endif
    GCOwnedDataScope<const RefPtr<StringImpl>&> value(JSGlobalObject*) const;
    inline GCOwnedDataScope<const RefPtr<StringImpl>&> tryGetValue(bool allocationAllowed = true) const;
    GCOwnedDataScope<const RefPtr<StringImpl>&> tryGetValueWithoutGC() const;
    StringImpl* getValueImpl() const;
    StringImpl* tryGetValueImpl() const;
    ALWAYS_INLINE unsigned length() const;

    NODELETE JSValue toPrimitive(JSGlobalObject*, PreferredPrimitiveType) const;
    bool toBoolean() const { return !!length(); }
    JSObject* toObject(JSGlobalObject*) const;
    double toNumber(JSGlobalObject*) const;

    bool getStringPropertySlot(JSGlobalObject*, PropertyName, PropertySlot&);
    bool getStringPropertySlot(JSGlobalObject*, unsigned propertyName, PropertySlot&);
    bool getStringPropertyDescriptor(JSGlobalObject*, PropertyName, PropertyDescriptor&);

    bool canGetIndex(unsigned i) { return i < length(); }
    JSString* getIndex(JSGlobalObject*, unsigned);

    static Structure* createStructure(VM&, JSGlobalObject*, JSValue);

    static constexpr ptrdiff_t offsetOfValue() { return OBJECT_OFFSETOF(JSString, m_fiber); }

    DECLARE_EXPORT_INFO;

    static void dumpToStream(const JSCell*, PrintStream&);
    static size_t estimatedSize(JSCell*, VM&);
    DECLARE_VISIT_CHILDREN;
    template<typename Visitor> ALWAYS_INLINE static void visitFields(JSString*, Visitor&);

    ALWAYS_INLINE bool isRope() const
    {
        return m_fiber & isRopeInPointer;
    }
    ALWAYS_INLINE JSRopeString* asRope()
    {
        ASSERT(isRope());
        return uncheckedDowncast<JSRopeString>(this);
    }

    ALWAYS_INLINE bool isNonSubstringRope() const
    {
        return isRope() && !isSubstring();
    }

    bool is8Bit() const;

#if USE(BUN_JSC_ADDITIONS)
    inline void value(jsstring_iterator* iterator) const;
#endif

    // Set only when this string is known to hold an AtomStringImpl. A clear bit proves nothing, since
    // AtomStringImpl::add can atomize a StringImpl that several JSStrings already share, so never
    // conclude from it that a string is not an atom. A concurrent reader (a compiler thread) that sees
    // the bit set must not go on to load the StringImpl: it has no ordering against the impl store,
    // which is the whole reason value profiling consults the bit. The mutator may load it.
    ALWAYS_INLINE bool isDefinitelyAtom() const { return perCellBit(); }

    void markAsAtom() const
    {
        ASSERT(!isCompilationThread() && !Thread::mayBeGCThread());
        ASSERT(!isRope() && getValueImpl()->isAtom());
        const_cast<JSString*>(this)->setPerCellBit(true);
    }

    AtomStringImpl* existingAtomOrNull() const
    {
        StringImpl* impl = valueInternal().get();
        if (!impl->isAtom())
            return nullptr;
        // Record for profiling.
        markAsAtom();
        return static_cast<AtomStringImpl*>(impl);
    }

    ALWAYS_INLINE JSString* tryReplaceOneChar(JSGlobalObject*, char16_t, JSString* replacement);
    inline std::optional<size_t> tryFindOneChar(JSGlobalObject*, char16_t character, unsigned& startPosition) const;
    inline std::optional<size_t> tryFindLastOneChar(JSGlobalObject*, char16_t character, unsigned& startPosition) const;
    ALWAYS_INLINE std::optional<char16_t> tryGetCharAt(JSGlobalObject*, unsigned index) const;

    bool isSubstring() const;
protected:
    friend class JSValue;
    friend class JSCell;

    JS_EXPORT_PRIVATE bool equalSlowCase(JSGlobalObject*, JSString* other) const;
#if USE(BUN_JSC_ADDITIONS)
    bool equalWithoutResolvingRopes(JSString* other) const;
#endif

    inline JSString* tryReplaceOneCharImpl(JSGlobalObject*, char16_t search, JSString* replacement, uint8_t* stackLimit, bool& found);

    uintptr_t fiberConcurrently() const { return m_fiber; }

    mutable uintptr_t m_fiber;

private:
    friend class LLIntOffsetsExtractor;

    void swapToAtomString(VM&, RefPtr<AtomStringImpl>&&) const;

    friend JSString* jsString(VM&, StringImpl&);
    friend JSString* jsString(VM&, StringImpl*);
    friend JSString* jsString(VM&, RefPtr<StringImpl>&&);
    friend JSString* jsString(VM&, StringView);
    friend JSString* jsString(JSGlobalObject*, JSString*, JSString*);
    friend JSString* jsString(JSGlobalObject*, StringImpl*, JSString*);
    friend JSString* jsString(JSGlobalObject*, JSString*, StringImpl*);
    friend JSString* jsString(JSGlobalObject*, StringImpl*, StringImpl*);
    friend JSString* jsString(JSGlobalObject*, JSString*, JSString*, JSString*);
    friend JSString* jsString(JSGlobalObject*, StringImpl*, StringImpl*, StringImpl*);
    friend JS_EXPORT_PRIVATE JSString* jsStringWithCacheSlowCase(VM&, StringImpl&);
    friend JSString* jsSingleCharacterString(VM&, char16_t);
    friend JSString* jsSingleCharacterString(VM&, Latin1Character);
    friend JSString* jsNontrivialString(VM&, StringImpl*);
    friend JSString* jsNontrivialString(VM&, RefPtr<StringImpl>&&);
    friend JSString* jsShortString(VM&, Ref<StringImpl>&&);
    friend JSString* jsSubstring(VM&, StringImpl*, unsigned, unsigned);
    friend JSString* jsSubstring(JSGlobalObject*, VM&, JSString*, unsigned, unsigned);
    friend JSString* tryJSSubstringImpl(VM&, JSString*, unsigned, unsigned);
    friend JSString* jsSubstringOfResolved(VM&, GCDeferralContext*, JSString*, unsigned, unsigned);
    friend JSString* jsOwnedString(VM&, StringImpl&);
    friend JSString* jsOwnedString(VM&, StringImpl*);
    friend JSString* jsOwnedStringKeepingImpl(VM&, StringImpl&);
    friend class DecoderStringTable;
    friend JSString* jsAtomString(JSGlobalObject*, VM&, JSString*);
    friend JSString* jsAtomString(JSGlobalObject*, VM&, JSString*, JSString*);
    friend JSString* jsAtomString(JSGlobalObject*, VM&, JSString*, JSString*, JSString*);
};

// NOTE: This class cannot override JSString's destructor. JSString's destructor is called directly
// from JSStringSubspace::
class JSRopeString final : public JSString {
    friend class JSString;
    friend class RegExpObject;
    friend class RegExpSubstringGlobalAtomCache;
public:
    static constexpr DestructionMode needsDestruction = MayNeedDestruction;
    static constexpr uint8_t numberOfLowerTierPreciseCells = 0;
    static void destroy(JSCell*);

    template<typename, SubspaceAccess>
    static GCClient::IsoSubspace* subspaceFor(VM& vm)
    {
        return &vm.ropeStringSpace();
    }

    // We use lower 3bits of fiber0 for flags. These bits are usable due to alignment, and it is OK even in 32bit architecture.
    static constexpr unsigned s_maxInternalRopeLength = 3;
    static constexpr uintptr_t is8BitInPointer = static_cast<uintptr_t>(StringImpl::flagIs8Bit());
    static constexpr uintptr_t isSubstringInPointer = 0x2;
    static_assert(is8BitInPointer == 0b100);
    static_assert(isSubstringInPointer == 0b010);
    static_assert(isRopeInPointer == 0b001);
    static constexpr uintptr_t stringMask = ~(isRopeInPointer | is8BitInPointer | isSubstringInPointer);
#if CPU(ADDRESS64)
    static_assert(sizeof(uintptr_t) == sizeof(uint64_t));
    class CompactFibers {
    public:
        static constexpr uintptr_t addressMask = (1ULL << OS_CONSTANT(EFFECTIVE_ADDRESS_WIDTH)) - 1;
        JSString* fiber1() const
        {
            return std::bit_cast<JSString*>(WTF::unalignedLoad<uintptr_t>(&m_fiber1Lower) & addressMask);
        }

        void initializeFiber1(JSString* fiber)
        {
            uintptr_t pointer = std::bit_cast<uintptr_t>(fiber);
            m_fiber1Lower = static_cast<uint32_t>(pointer);
            m_fiber1Upper = static_cast<uint16_t>(pointer >> 32);
        }

        JSString* fiber2() const
        {
            return std::bit_cast<JSString*>(WTF::unalignedLoad<uintptr_t>(&m_fiber1Upper) >> 16);
        }
        void initializeFiber2(JSString* fiber)
        {
            uintptr_t pointer = std::bit_cast<uintptr_t>(fiber);
            m_fiber2Lower = static_cast<uint16_t>(pointer);
            m_fiber2Upper = static_cast<uint32_t>(pointer >> 16);
        }

        unsigned length() const { return m_length; }
        void initializeLength(unsigned length)
        {
            m_length = length;
        }

        static constexpr ptrdiff_t offsetOfLength() { return OBJECT_OFFSETOF(CompactFibers, m_length); }
        static constexpr ptrdiff_t offsetOfFiber1() { return OBJECT_OFFSETOF(CompactFibers, m_length); }
        static constexpr ptrdiff_t offsetOfFiber2() { return OBJECT_OFFSETOF(CompactFibers, m_fiber1Upper); }
        static constexpr ptrdiff_t offsetOfFiber1Lower() { return OBJECT_OFFSETOF(CompactFibers, m_fiber1Lower); }
        static constexpr ptrdiff_t offsetOfFiber2Lower() { return OBJECT_OFFSETOF(CompactFibers, m_fiber2Lower); }

        static constexpr unsigned shiftOfFiber1LowerInLengthWord = 32;
        static constexpr unsigned widthOfFiber1LowerInLengthWord = 64 - shiftOfFiber1LowerInLengthWord;
        static constexpr unsigned shiftOfFiber2InUpperWord = 16;

    private:
        friend class LLIntOffsetsExtractor;

        uint32_t m_length { 0 };
        uint32_t m_fiber1Lower { 0 };
        uint16_t m_fiber1Upper { 0 };
        uint16_t m_fiber2Lower { 0 };
        uint32_t m_fiber2Upper { 0 };
    };
    static_assert(sizeof(CompactFibers) == sizeof(void*) * 2);
#else
    class CompactFibers {
    public:
        JSString* fiber1() const
        {
            return m_fiber1;
        }
        void initializeFiber1(JSString* fiber)
        {
            m_fiber1 = fiber;
        }

        JSString* fiber2() const
        {
            return m_fiber2;
        }
        void initializeFiber2(JSString* fiber)
        {
            m_fiber2 = fiber;
        }

        unsigned length() const { return m_length; }
        void initializeLength(unsigned length)
        {
            m_length = length;
        }

        static constexpr ptrdiff_t offsetOfLength() { return OBJECT_OFFSETOF(CompactFibers, m_length); }
        static constexpr ptrdiff_t offsetOfFiber1() { return OBJECT_OFFSETOF(CompactFibers, m_fiber1); }
        static constexpr ptrdiff_t offsetOfFiber2() { return OBJECT_OFFSETOF(CompactFibers, m_fiber2); }

    private:
        friend class LLIntOffsetsExtractor;

        uint32_t m_length { 0 };
        JSString* m_fiber1 { nullptr };
        JSString* m_fiber2 { nullptr };
    };
#endif

    template <class OverflowHandler = CrashOnOverflow>
    class RopeBuilder : public OverflowHandler {
        WTF_FORBID_HEAP_ALLOCATION;
    public:
        RopeBuilder(VM& vm)
            : m_vm(vm)
        {
        }

        bool append(JSString* jsString)
        {
            static_assert(3 == JSRopeString::s_maxInternalRopeLength);
            if (this->hasOverflowed()) [[unlikely]]
                return false;
            if (!jsString->length())
                return true;
            if (m_index == JSRopeString::s_maxInternalRopeLength)
                expand();

            static_assert(JSString::MaxLength == std::numeric_limits<int32_t>::max());
            auto sum = checkedSum<int32_t>(m_length, jsString->length());
            if (sum.hasOverflowed()) {
                this->overflowed();
                return false;
            }
            ASSERT(static_cast<unsigned>(sum) <= MaxLength);
            m_strings[m_index++] = jsString;
            m_length = static_cast<unsigned>(sum);
            return true;
        }

        JSString* release()
        {
            RELEASE_ASSERT(!this->hasOverflowed());
            JSString* result = nullptr;
            static_assert(3 == JSRopeString::s_maxInternalRopeLength);
            switch (m_index) {
            case 0: {
                ASSERT(!m_length);
                result = jsEmptyString(m_vm);
                break;
            }
            case 1: {
                result = m_strings[0];
                break;
            }
            case 2: {
                result = JSRopeString::create(m_vm, m_strings[0], m_strings[1]);
                break;
            }
            case 3: {
                result = JSRopeString::create(m_vm, m_strings[0], m_strings[1], m_strings[2]);
                break;
            }
            default:
                ASSERT_NOT_REACHED();
                break;
            }
            ASSERT(result->length() == m_length);
            m_index = 0;
            m_length = 0;
            return result;
        }

        unsigned length() const
        {
            ASSERT(!this->hasOverflowed());
            return m_length;
        }

    private:
        void expand();

        VM& m_vm;
        std::array<JSString*, JSRopeString::s_maxInternalRopeLength> m_strings { };
        unsigned m_index { 0 };
        unsigned m_length { 0 };
    };

    inline unsigned length() const
    {
        return m_compactFibers.length();
    }

private:
    friend class LLIntOffsetsExtractor;

    void convertToNonRope(RefPtr<StringImpl>&&) const;

    void initializeIs8Bit(bool flag) const
    {
        if (flag)
            m_fiber |= is8BitInPointer;
        else
            m_fiber &= ~is8BitInPointer;
    }

    void initializeIsSubstring(bool flag) const
    {
        if (flag)
            m_fiber |= isSubstringInPointer;
        else
            m_fiber &= ~isSubstringInPointer;
    }

    ALWAYS_INLINE void initializeLength(unsigned length)
    {
        ASSERT(length <= MaxLength);
        m_compactFibers.initializeLength(length);
    }

    JSRopeString(VM& vm)
        : JSString(vm)
    {
        initializeIsSubstring(false);
        initializeLength(0);
        initializeIs8Bit(true);
        initializeFiber0(nullptr);
        initializeFiber1(nullptr);
        initializeFiber2(nullptr);
    }

    JSRopeString(VM& vm, unsigned length, bool is8Bit, JSString* s1, JSString* s2)
        : JSString(vm)
    {
        ASSERT(!sumOverflows<int32_t>(s1->length(), s2->length()));
        initializeIsSubstring(false);
        initializeLength(length);
        initializeIs8Bit(is8Bit);
        initializeFiber0(s1);
        initializeFiber1(s2);
        initializeFiber2(nullptr);
        ASSERT((s1->length() + s2->length()) == this->length());
    }

    JSRopeString(VM& vm, unsigned length, bool is8Bit, JSString* s1, JSString* s2, JSString* s3)
        : JSString(vm)
    {
        ASSERT(!sumOverflows<int32_t>(s1->length(), s2->length(), s3->length()));
        initializeIsSubstring(false);
        initializeLength(length);
        initializeIs8Bit(is8Bit);
        initializeFiber0(s1);
        initializeFiber1(s2);
        initializeFiber2(s3);
        ASSERT((s1->length() + s2->length() + s3->length()) == this->length());
    }

    JSRopeString(VM& vm, unsigned length, bool is8Bit, JSString* base, unsigned offset)
        : JSString(vm)
    {
        ASSERT(!sumOverflows<int32_t>(offset, length));
        ASSERT(offset + length <= base->length());
        initializeIsSubstring(true);
        initializeLength(length);
        initializeIs8Bit(is8Bit);
        initializeSubstringBase(base);
        initializeSubstringOffset(offset);
        ASSERT(length == this->length());
        ASSERT(!base->isRope());
    }

    ALWAYS_INLINE void finishCreationSubstringOfResolved(VM& vm)
    {
        Base::finishCreation(vm);
    }

public:
    static constexpr ptrdiff_t offsetOfLength() { return OBJECT_OFFSETOF(JSRopeString, m_compactFibers) + CompactFibers::offsetOfLength(); } // 32byte width.
    static constexpr ptrdiff_t offsetOfFlags() { return offsetOfValue(); }
    static constexpr ptrdiff_t offsetOfFiber0() { return offsetOfValue(); }
    static constexpr ptrdiff_t offsetOfFiber1() { return OBJECT_OFFSETOF(JSRopeString, m_compactFibers) + CompactFibers::offsetOfFiber1(); }
    static constexpr ptrdiff_t offsetOfFiber2() { return OBJECT_OFFSETOF(JSRopeString, m_compactFibers) + CompactFibers::offsetOfFiber2(); }
#if CPU(ADDRESS64)
    static constexpr ptrdiff_t offsetOfFiber1Lower() { return OBJECT_OFFSETOF(JSRopeString, m_compactFibers) + CompactFibers::offsetOfFiber1Lower(); }
    static constexpr ptrdiff_t offsetOfFiber2Lower() { return OBJECT_OFFSETOF(JSRopeString, m_compactFibers) + CompactFibers::offsetOfFiber2Lower(); }
#endif

    // If nullOrExecForOOM is null, resolveRope() will be do nothing in the event of an OOM error.
    // The rope value will remain a null string in that case.
    JS_EXPORT_PRIVATE const RefPtr<StringImpl>& resolveRope(JSGlobalObject* nullOrGlobalObjectForOOM) const;
    JS_EXPORT_PRIVATE const RefPtr<StringImpl>& resolveRopeWithoutGC() const;

    JSString* substringBase() const { return fiber1(); }

#if CPU(ADDRESS64)
    // A substring has no first fiber. This word caches the hash of its characters. It is zero until the hash is computed.
    static constexpr unsigned substringHashShift = 32;
    unsigned hashOfSubstring() const { return static_cast<unsigned>(m_fiber >> substringHashShift); }
    void setHashOfSubstring(unsigned hash) const { m_fiber |= static_cast<uintptr_t>(hash) << substringHashShift; }
#endif

    unsigned substringOffset() const
    {
        return static_cast<unsigned>(std::bit_cast<uintptr_t>(fiber2()));
    }

#if ENABLE(AOT)
    void resolveBySharing(StringImpl&) const;
    void resolveTo(VM&, Ref<StringImpl>&&) const;
    bool tryResolveFlatLatin1Parts(VM&) const;
    template<typename CharactersOf> bool tryResolveLatin1Parts(VM&, NOESCAPE const CharactersOf&) const;
#endif

    class LeafIterator {
    public:
        explicit LeafIterator(const JSString* string) { m_pending.append(string); }
        bool isAtEnd() const { return m_pending.isEmpty(); }
        JS_EXPORT_PRIVATE StringView next();

    private:
        Vector<const JSString*, 16> m_pending;
    };

    template<typename CharacterType>
    static void resolveToBuffer(JSString*, JSString*, JSString*, std::span<CharacterType> buffer, uint8_t* stackLimit);

private:
    template<typename CharacterType>
    static void resolveToBufferSlow(JSString*, JSString*, JSString*, std::span<CharacterType> buffer, uint8_t* stackLimit);

    static JSRopeString* create(VM& vm, JSString* s1, JSString* s2)
    {
        unsigned length = s1->length() + s2->length();
        bool is8Bit = !!(static_cast<unsigned>(!!s1->is8Bit()) & static_cast<unsigned>(!!s2->is8Bit()));
        JSRopeString* newString = new (NotNull, allocateCell<JSRopeString>(vm)) JSRopeString(vm, length, is8Bit, s1, s2);
        newString->finishCreation(vm);
        ASSERT(newString->length());
        ASSERT(newString->isRope());
        return newString;
    }
    static JSRopeString* create(VM& vm, JSString* s1, JSString* s2, JSString* s3)
    {
        unsigned length = s1->length() + s2->length() + s3->length();
        bool is8Bit = !!(static_cast<unsigned>(!!s1->is8Bit()) & static_cast<unsigned>(!!s2->is8Bit()) & static_cast<unsigned>(!!s3->is8Bit()));
        JSRopeString* newString = new (NotNull, allocateCell<JSRopeString>(vm)) JSRopeString(vm, length, is8Bit, s1, s2, s3);
        newString->finishCreation(vm);
        ASSERT(newString->length());
        ASSERT(newString->isRope());
        return newString;
    }

    ALWAYS_INLINE static JSRopeString* createSubstringOfResolved(VM& vm, GCDeferralContext* deferralContext, JSString* base, unsigned offset, unsigned length, bool is8Bit)
    {
        JSRopeString* newString = new (NotNull, allocateCell<JSRopeString>(vm, deferralContext)) JSRopeString(vm, length, is8Bit, base, offset);
        newString->finishCreationSubstringOfResolved(vm);
        ASSERT(newString->length());
        ASSERT(newString->isRope());
        return newString;
    }

    friend JSValue jsStringFromRegisterArray(JSGlobalObject*, Register*, unsigned);
    friend RegExpObject* regExpCreate(JSGlobalObject*, JSValue newTarget, JSValue patternArg, JSValue flagsArg);

    template<bool reportAllocation, typename Function> const RefPtr<StringImpl>& resolveRopeWithFunction(JSGlobalObject* nullOrGlobalObjectForOOM, NOESCAPE const Function&) const;
    JS_EXPORT_PRIVATE GCOwnedDataScope<AtomStringImpl*> resolveRopeToAtomString(JSGlobalObject*) const;
    JS_EXPORT_PRIVATE GCOwnedDataScope<AtomStringImpl*> resolveRopeToExistingAtomString(JSGlobalObject*) const;
    template<typename CharacterType> void resolveRopeInternalNoSubstring(std::span<CharacterType>, uint8_t* stackLimit) const;
    Identifier toIdentifier(JSGlobalObject*) const;
    void outOfMemory(JSGlobalObject* nullOrGlobalObjectForOOM) const;
    GCOwnedDataScope<StringView> view(JSGlobalObject*) const;

    JSString* fiber0() const
    {
        return std::bit_cast<JSString*>(m_fiber & stringMask);
    }

    JSString* fiber1() const
    {
        return m_compactFibers.fiber1();
    }

    JSString* fiber2() const
    {
        return m_compactFibers.fiber2();
    }

    JSString* fiber(unsigned i) const
    {
        ASSERT(!isSubstring());
        ASSERT(i < s_maxInternalRopeLength);
        switch (i) {
        case 0:
            return fiber0();
        case 1:
            return fiber1();
        case 2:
            return fiber2();
        }
        ASSERT_NOT_REACHED();
        return nullptr;
    }

    void initializeFiber0(JSString* fiber)
    {
        uintptr_t pointer = std::bit_cast<uintptr_t>(fiber);
        ASSERT(!(pointer & ~stringMask));
        m_fiber = (pointer | (m_fiber & ~stringMask));
    }

    void initializeFiber1(JSString* fiber)
    {
        m_compactFibers.initializeFiber1(fiber);
    }

    void initializeFiber2(JSString* fiber)
    {
        m_compactFibers.initializeFiber2(fiber);
    }

    void initializeSubstringBase(JSString* fiber)
    {
        initializeFiber1(fiber);
    }

    void initializeSubstringOffset(unsigned offset)
    {
        m_compactFibers.initializeFiber2(std::bit_cast<JSString*>(static_cast<uintptr_t>(offset)));
    }

    static_assert(s_maxInternalRopeLength >= 2);
    mutable CompactFibers m_compactFibers;

    friend JSString* jsString(JSGlobalObject*, JSString*, JSString*);
    friend JSString* jsString(JSGlobalObject*, StringImpl*, JSString*);
    friend JSString* jsString(JSGlobalObject*, JSString*, StringImpl*);
    friend JSString* jsString(JSGlobalObject*, StringImpl*, StringImpl*);
    friend JSString* jsString(JSGlobalObject*, JSString*, JSString*, JSString*);
    friend JSString* jsString(JSGlobalObject*, StringImpl*, StringImpl*, StringImpl*);
    friend JSString* jsSubstringOfResolved(VM&, GCDeferralContext*, JSString*, unsigned, unsigned);
    friend JSString* jsSubstring(JSGlobalObject*, VM&, JSString*, unsigned, unsigned);

#if USE(BUN_JSC_ADDITIONS)
    JS_EXPORT_PRIVATE void iterRope(jsstring_iterator*) const;
    NEVER_INLINE void iterRopeSlowCase(jsstring_iterator*) const;
    void iterRopeInternalNoSubstring(jsstring_iterator*) const;
#endif

    friend JSString* tryJSSubstringImpl(VM&, JSString*, unsigned, unsigned);
    friend JSString* jsAtomString(JSGlobalObject*, VM&, JSString*);
    friend JSString* jsAtomString(JSGlobalObject*, VM&, JSString*, JSString*);
    friend JSString* jsAtomString(JSGlobalObject*, VM&, JSString*, JSString*, JSString*);
};

#if CPU(ADDRESS64)
static_assert(8 * (JSRopeString::CompactFibers::offsetOfFiber1Lower() - JSRopeString::CompactFibers::offsetOfLength()) == static_cast<ptrdiff_t>(JSRopeString::CompactFibers::shiftOfFiber1LowerInLengthWord));
static_assert(8 * (JSRopeString::CompactFibers::offsetOfFiber2Lower() - JSRopeString::CompactFibers::offsetOfFiber2()) == static_cast<ptrdiff_t>(JSRopeString::CompactFibers::shiftOfFiber2InUpperWord));
static_assert(JSRopeString::CompactFibers::offsetOfFiber2() - JSRopeString::CompactFibers::offsetOfLength() == static_cast<ptrdiff_t>(sizeof(uint64_t)));
#endif

template<> void JSRopeString::RopeBuilder<RecordOverflow>::expand();

JS_EXPORT_PRIVATE JSString* jsStringWithCacheSlowCase(VM&, StringImpl&);

// JSString::is8Bit is safe to be called concurrently. Concurrent threads can access is8Bit even if the main thread
// is in the middle of converting JSRopeString to JSString.
ALWAYS_INLINE bool JSString::is8Bit() const
{
    uintptr_t pointer = fiberConcurrently();
    if (pointer & isRopeInPointer) {
        // Do not load m_fiber twice. We should use the information in pointer.
        // Otherwise, JSRopeString may be converted to JSString between the first and second accesses.
        return pointer & JSRopeString::is8BitInPointer;
    }
    return std::bit_cast<StringImpl*>(pointer)->is8Bit();
}

// JSString::length is safe to be called concurrently. Concurrent threads can access length even if the main thread
// is in the middle of converting JSRopeString to JSString. This is OK because we never override the length bits
// when we resolve a JSRopeString.
ALWAYS_INLINE unsigned JSString::length() const
{
    uintptr_t pointer = fiberConcurrently();
    if (pointer & isRopeInPointer)
        return uncheckedDowncast<JSRopeString>(this)->length();
    return std::bit_cast<StringImpl*>(pointer)->length();
}

inline StringImpl* JSString::getValueImpl() const
{
    ASSERT(!isRope());
    return std::bit_cast<StringImpl*>(m_fiber);
}

inline StringImpl* JSString::tryGetValueImpl() const
{
    uintptr_t pointer = fiberConcurrently();
    if (pointer & isRopeInPointer)
        return nullptr;
    return std::bit_cast<StringImpl*>(pointer);
}

inline JSString* asString(JSValue value)
{
    ASSERT(value.isStringSlow());
    return uncheckedDowncast<JSString>(value.asCell());
}

// This MUST NOT GC.
inline JSString* jsEmptyString(VM& vm)
{
    return vm.smallStrings.emptyString();
}

ALWAYS_INLINE JSString* jsSingleCharacterString(VM& vm, char16_t c)
{
    if constexpr (validateDFGDoesGC)
        vm.verifyCanGC();
    if (c <= maxSingleCharacterString)
        return vm.smallStrings.singleCharacterString(c);
    return vm.nonLatin1SingleCharacterStringCache.make(vm, nullptr, c);
}

ALWAYS_INLINE JSString* jsSingleCharacterString(VM& vm, Latin1Character c)
{
    if constexpr (validateDFGDoesGC)
        vm.verifyCanGC();
    ASSERT(maxSingleCharacterString >= 0xff);
    return vm.smallStrings.singleCharacterString(c);
}

inline JSString* jsNontrivialString(VM& vm, StringImpl* s)
{
    ASSERT(length(s) > 1);
    return JSString::create(vm, *s);
}

inline JSString* jsNontrivialString(VM& vm, RefPtr<StringImpl>&& s)
{
    ASSERT(length(s) > 1);
    return JSString::create(vm, WTF::move(s).releaseNonNull());
}

inline JSString* jsNontrivialString(VM& vm, ASCIILiteral s)
{
    return jsNontrivialString(vm, RefPtr<StringImpl> { StringImpl::create(s) });
}

ALWAYS_INLINE JSString* jsShortString(VM& vm, Ref<StringImpl>&& impl)
{
    ASSERT(impl->length() > 1);
    ASSERT(!Heap::shouldReportExtraMemory(impl->sizeInBytes()));
    return JSString::createHasOtherOwner(vm, WTF::move(impl));
}

ALWAYS_INLINE Identifier JSRopeString::toIdentifier(JSGlobalObject* globalObject) const
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto atomString = static_cast<const JSRopeString*>(this)->resolveRopeToAtomString(globalObject);
    RETURN_IF_EXCEPTION(scope, { });
    return Identifier::fromString(vm, Ref { *atomString });
}

ALWAYS_INLINE void JSString::swapToAtomString(VM& vm, RefPtr<AtomStringImpl>&& atom) const
{
    // When we swap a JSString's value to an AtomString, the old StringImpl can still be accessed
    // by concurrent JIT compiler threads, GC threads, or via GCOwnedDataScope references on the stack.
    // We keep the old string alive by appending it (paired with its owning JSString*) to
    // Heap::m_possiblyAccessedStringsFromConcurrentThreadsOrGCOwnedDataScope.
    // During GC, conservative root scanning discovers which JSStrings are still on the stack; at GC
    // end we prune entries whose JSString was not discovered. Between GCs,
    // Heap::clearConcurrentRetainedDataIfPossible clears the vector entirely when no JS is executing
    // and no JIT compilations are in progress.
    // Code compiled ahead of time keeps the characters, length and width of a flat string it holds in a
    // live JSString* across calls, and relies on the old StringImpl staying alive as described above.
    ASSERT(!isCompilationThread() && !Thread::mayBeGCThread());
    ASSERT(atom && atom->isAtom());
    RefPtr<StringImpl> target(WTF::move(atom));
    WTF::storeStoreFence(); // Ensure AtomStringImpl's string is fully initialized when it is exposed to concurrent threads.
    valueInternal().swap(target);
    WTF::storeStoreFence(); // Publish the impl before the per-cell bit that advertises it.
    markAsAtom();
    vm.heap.appendPossiblyAccessedStringFromConcurrentThreadsOrGCOwnedDataScope(this, WTF::move(target));
}

ALWAYS_INLINE Identifier JSString::toIdentifier(JSGlobalObject* globalObject) const
{
    if constexpr (validateDFGDoesGC)
        getVM(globalObject).verifyCanGC();
    if (isRope())
        return static_cast<const JSRopeString*>(this)->toIdentifier(globalObject);
    VM& vm = getVM(globalObject);
    if (SUPPRESS_UNCOUNTED_LOCAL AtomStringImpl* atom = existingAtomOrNull())
        return Identifier::fromString(vm, Ref { *atom });
    if (vm.lastAtomizedIdentifierStringImpl.ptr() != valueInternal().get()) {
        vm.lastAtomizedIdentifierStringImpl = *valueInternal().get();
        vm.lastAtomizedIdentifierAtomStringImpl = AtomStringImpl::add(protect(valueInternal())).releaseNonNull();
        // It is possible that AtomStringImpl::add converts existing valueInternal()'s StringImpl to AtomicStringImpl,
        // thus we need to recheck atomicity status here.
        if (!existingAtomOrNull())
            swapToAtomString(vm, RefPtr { vm.lastAtomizedIdentifierAtomStringImpl.ptr() });
    }
    return Identifier::fromString(vm, Ref { vm.lastAtomizedIdentifierAtomStringImpl });
}

ALWAYS_INLINE GCOwnedDataScope<AtomStringImpl*> JSString::toAtomString(JSGlobalObject* globalObject) const
{
    if constexpr (validateDFGDoesGC)
        getVM(globalObject).verifyCanGC();
    if (isRope())
        return { this, static_cast<const JSRopeString*>(this)->resolveRopeToAtomString(globalObject) };
    if (SUPPRESS_UNCOUNTED_LOCAL AtomStringImpl* atom = existingAtomOrNull())
        return { this, atom };
    RefPtr<AtomStringImpl> atom(AtomStringImpl::add(protect(valueInternal())));
    swapToAtomString(getVM(globalObject), WTF::move(atom));
    return { this, static_cast<AtomStringImpl*>(valueInternal().get()) };
}

ALWAYS_INLINE GCOwnedDataScope<AtomStringImpl*> JSString::toExistingAtomString(JSGlobalObject* globalObject) const
{
    if constexpr (validateDFGDoesGC)
        getVM(globalObject).verifyCanGC();
    if (isRope())
        return static_cast<const JSRopeString*>(this)->resolveRopeToExistingAtomString(globalObject);
    if (SUPPRESS_UNCOUNTED_LOCAL AtomStringImpl* atom = existingAtomOrNull())
        return { this, atom };
    if (auto atom = AtomStringImpl::lookUp(protect(valueInternal()).get())) {
        swapToAtomString(getVM(globalObject), WTF::move(atom));
        return { this, static_cast<AtomStringImpl*>(valueInternal().get()) };
    }
    return { };
}

inline GCOwnedDataScope<const RefPtr<StringImpl>&> JSString::value(JSGlobalObject* globalObject) const
{
    if constexpr (validateDFGDoesGC)
        getVM(globalObject).verifyCanGC();
    if (isRope())
        return { this, static_cast<const JSRopeString*>(this)->resolveRope(globalObject) };
    return { this, valueInternal() };
}
#if USE(BUN_JSC_ADDITIONS)
inline void JSString::value(jsstring_iterator* iterator) const
{
      if (isRope()) {
          static_cast<const JSRopeString*>(this)->iterRope(iterator);
          return;
      }


    auto internal = valueInternal().get();
    if (this->is8Bit()) {
        auto span8 = internal->span8();
        iterator->append8(iterator, (void*)span8.data(), span8.size());
    } else {
        auto span16 = internal->span16();
        iterator->append16(iterator, (void*)span16.data(), span16.size());
    }
}
#endif

inline GCOwnedDataScope<const RefPtr<StringImpl>&> JSString::tryGetValue(bool allocationAllowed) const
{
    if (allocationAllowed) {
        if (isRope()) {
            // Pass nullptr for the JSGlobalObject so that resolveRope does not throw in the event of an OOM error.
            return { this, static_cast<const JSRopeString*>(this)->resolveRope(nullptr) };
        }
    } else
        RELEASE_ASSERT(!isRope());
    return { this, valueInternal() };
}

ALWAYS_INLINE GCOwnedDataScope<StringView> JSString::tryGetView() const
{
    if (isRope()) {
        auto* rope = static_cast<const JSRopeString*>(this);
        if (isSubstring())
            return { rope->substringBase(), StringView { rope->substringBase()->valueInternal() }.substring(rope->substringOffset(), length()) };
        return { this, rope->resolveRope(nullptr) };
    }
    return { this, *getValueImpl() };
}

inline JSString* JSString::getIndex(JSGlobalObject* globalObject, unsigned i)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    ASSERT(canGetIndex(i));
    auto view = this->view(globalObject);
    RETURN_IF_EXCEPTION(scope, nullptr);
    return jsSingleCharacterString(vm, view[i]);
}

// (1) Cost of making JSString    : sizeof(JSString) (for new string) + sizeof(StringImpl header) + totalLength
// (2) Cost of making JSRopeString: sizeof(JSRopeString) + newFiberCount * sizeof(JSString) (for fibers not already wrapped in a JSString)
ALWAYS_INLINE bool shouldMakeRope(size_t totalLength, unsigned newFiberCount)
{
    return StringImpl::headerSize<Latin1Character>() + totalLength >= sizeof(JSRopeString) + (newFiberCount - 1) * sizeof(JSString);
}

inline JSString* jsString(VM& vm, StringImpl& s)
{
    int size = s.length();
    if (!size)
        return vm.smallStrings.emptyString();
    if (size == 1) {
        if (auto c = s[0]; c <= maxSingleCharacterString)
            return vm.smallStrings.singleCharacterString(c);
    }
    return JSString::create(vm, Ref { s });
}

inline JSString* jsString(VM& vm, StringImpl* s)
{
    if (!s)
        return vm.smallStrings.emptyString();
    return jsString(vm, *s);
}

inline JSString* jsString(VM& vm, StringView s)
{
    int size = s.length();
    if (!size)
        return vm.smallStrings.emptyString();
    if (size == 1) {
        if (auto c = s.codeUnitAt(0); c <= maxSingleCharacterString)
            return vm.smallStrings.singleCharacterString(c);
    }
    auto impl = s.is8Bit() ? StringImpl::create(s.span8()) : StringImpl::create(s.span16());
    return JSString::create(vm, WTF::move(impl));
}

template<WTF::StringImplClass T> ALWAYS_INLINE JSString* jsString(VM& vm, const RefPtr<T>& s)
{
    return jsString(vm, static_cast<StringImpl*>(s.get()));
}

inline JSString* jsString(VM& vm, RefPtr<StringImpl>&& s)
{
    int size = length(s);
    if (!size)
        return vm.smallStrings.emptyString();
    if (size == 1) {
        if (auto c = codeUnitAt(s, 0); c <= maxSingleCharacterString)
            return vm.smallStrings.singleCharacterString(c);
    }
    return JSString::create(vm, WTF::move(s).releaseNonNull());
}

template<WTF::StringImplClass T> requires (!std::same_as<T, StringImpl>) ALWAYS_INLINE JSString* jsString(VM& vm, RefPtr<T>&& s)
{
    return jsString(vm, RefPtr<StringImpl> { WTF::move(s) });
}

template<WTF::StringImplClass T> ALWAYS_INLINE JSString* jsString(VM& vm, const Ref<T>& s)
{
    return jsString(vm, static_cast<StringImpl*>(s.ptr()));
}

template<WTF::StringImplClass T> ALWAYS_INLINE JSString* jsString(VM& vm, Ref<T>&& s)
{
    return jsString(vm, RefPtr<StringImpl> { WTF::move(s) });
}

inline JSString* tryJSSubstringImpl(VM& vm, JSString* base, unsigned offset, unsigned length)
{
    // Cap traversal depth to avoid O(n^2) slicing on deep ropes (e.g. repeated s += 'A').
    // Exceeding the limit returns nullptr, letting jsSubstring flatten via resolveRope.
    static constexpr unsigned maxTraversalDepth = JSString::maxDepthOfWalkToSubstring;

    for (unsigned depth = 0; ; ++depth) {
        ASSERT(offset <= base->length());
        ASSERT(length <= base->length());
        ASSERT(offset + length <= base->length());
        if (!length)
            return vm.smallStrings.emptyString();
        if (!offset && length == base->length())
            return base;

        // For now, let's not allow substrings with a rope base.
        // Resolve non-substring rope bases so we don't have to deal with it.
        // FIXME: Evaluate if this would be worth adding more branches.
        if (base->isSubstring()) {
            JSRopeString* baseRope = uncheckedDowncast<JSRopeString>(base);
            ASSERT(!baseRope->substringBase()->isRope());
            return jsSubstringOfResolved(vm, nullptr, baseRope->substringBase(), baseRope->substringOffset() + offset, length);
        }

        if (!base->isRope())
            return jsSubstringOfResolved(vm, nullptr, base, offset, length);

        if (depth >= maxTraversalDepth)
            return nullptr;

        auto* rope = uncheckedDowncast<JSRopeString>(base);
        auto* fiber0 = rope->fiber0();
        ASSERT(fiber0);
        if (offset < fiber0->length()) {
            if ((offset + length) <= fiber0->length()) {
                base = fiber0;
                continue;
            }
            return nullptr; // Crossing multiple fibers.
        }

        unsigned adjustedOffset = offset - fiber0->length();
        auto* fiber1 = rope->fiber1();
        ASSERT(fiber1);
        if (adjustedOffset < fiber1->length()) {
            if ((adjustedOffset + length) <= fiber1->length()) {
                base = fiber1;
                offset = adjustedOffset;
                continue;
            }
            return nullptr; // Crossing multiple fibers.
        }

        adjustedOffset -= fiber1->length();
        auto* fiber2 = rope->fiber2();
        ASSERT(fiber2);
        ASSERT(adjustedOffset < fiber2->length());
        ASSERT((adjustedOffset + length) <= fiber2->length());
        base = fiber2;
        offset = adjustedOffset;
    }
}

inline JSString* jsSubstring(JSGlobalObject* globalObject, VM& vm, JSString* base, unsigned offset, unsigned length)
{
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSString* result = tryJSSubstringImpl(vm, base, offset, length);
    RETURN_IF_EXCEPTION(scope, nullptr);

    if (!result) {
        uncheckedDowncast<JSRopeString>(base)->resolveRope(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        return jsSubstringOfResolved(vm, nullptr, base, offset, length);
    }

    return result;
}

inline JSString* jsSubstringOfResolved(VM& vm, JSString* s, unsigned offset, unsigned length)
{
    return jsSubstringOfResolved(vm, nullptr, s, offset, length);
}

inline JSString* jsSubstring(JSGlobalObject* globalObject, JSString* s, unsigned offset, unsigned length)
{
    return jsSubstring(globalObject, getVM(globalObject), s, offset, length);
}

inline JSString* jsSubstring(VM& vm, StringImpl* s, unsigned offset, unsigned length)
{
    ASSERT(offset <= WTF::length(s));
    ASSERT(length <= WTF::length(s));
    ASSERT(offset + length <= WTF::length(s));
    if (!length)
        return vm.smallStrings.emptyString();
    if (length == 1)
        return jsSingleCharacterString(vm, codeUnitAt(s, offset));
    auto impl = StringImpl::createSubstringSharingImpl(*s, offset, length);
    if (impl->isSubString())
        return JSString::createHasOtherOwner(vm, WTF::move(impl));
    return JSString::create(vm, WTF::move(impl));
}

inline JSString* jsOwnedString(VM& vm, StringImpl& s)
{
    int size = s.length();
    if (!size)
        return vm.smallStrings.emptyString();
    if (size == 1)
        return jsSingleCharacterString(vm, s[0]);
    return JSString::createHasOtherOwner(vm, Ref { s });
}

inline JSString* jsOwnedString(VM& vm, StringImpl* s)
{
    if (!s)
        return vm.smallStrings.emptyString();
    return jsOwnedString(vm, *s);
}

// Bun: jsOwnedString() as it was before 328205@main. Since then it answers one character beyond Latin-1 with the cell that the
// VM shares for it, and that cell holds a StringImpl of its own. This one is for whoever reads the StringImpl back out of the cell
// (an atom that is the name of a property, the header of a text in a compiled image) or marks the cell as its own.
inline JSString* jsOwnedStringKeepingImpl(VM& vm, StringImpl& s)
{
    int size = s.length();
    if (!size)
        return vm.smallStrings.emptyString();
    if (size == 1) {
        if (auto c = s[0]; c <= maxSingleCharacterString)
            return vm.smallStrings.singleCharacterString(c);
    }
    return JSString::createHasOtherOwner(vm, Ref { s });
}

inline JSString* jsOwnedStringKeepingImpl(VM& vm, const String& s)
{
    if (!s.impl())
        return vm.smallStrings.emptyString();
    return jsOwnedStringKeepingImpl(vm, *s.impl());
}

ALWAYS_INLINE JSString* jsStringWithCache(VM& vm, StringImpl* s)
{
    unsigned length = WTF::length(s);
    if (!length)
        return jsEmptyString(vm);

    auto& stringImpl = *s;
    if (length == 1)
        return jsSingleCharacterString(vm, stringImpl[0]);

    if (auto* lastCachedString = vm.lastCachedString.get()) {
        if (lastCachedString->getValueImpl() == &stringImpl)
            return lastCachedString;
    }

    return jsStringWithCacheSlowCase(vm, stringImpl);
}

ALWAYS_INLINE bool JSString::getStringPropertySlot(JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (propertyName == Identifiers::lengthAtom()) {
        slot.setValue(this, PropertyAttribute::DontEnum | PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly, jsNumber(length()));
        return true;
    }

    std::optional<uint32_t> index = parseIndex(propertyName);
    if (index && index.value() < length()) {
        JSValue value = getIndex(globalObject, index.value());
        RETURN_IF_EXCEPTION(scope, false);
        slot.setValue(this, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly, value);
        return true;
    }

    return false;
}

ALWAYS_INLINE bool JSString::getStringPropertySlot(JSGlobalObject* globalObject, unsigned propertyName, PropertySlot& slot)
{
    VM& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    if (propertyName < length()) {
        JSValue value = getIndex(globalObject, propertyName);
        RETURN_IF_EXCEPTION(scope, false);
        slot.setValue(this, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly, value);
        return true;
    }

    return false;
}

inline bool isJSString(JSCell* cell)
{
    return cell->type() == StringType;
}

inline bool isJSString(JSValue v)
{
    return v.isCell() && isJSString(v.asCell());
}

ALWAYS_INLINE GCOwnedDataScope<StringView> JSRopeString::view(JSGlobalObject* globalObject) const
{
    if constexpr (validateDFGDoesGC)
        getVM(globalObject).verifyCanGC();
    if (isSubstring()) {
        auto& base = substringBase()->valueInternal();
        // We return the substring as that's the owner and JSStringJoiner will end up retaining a reference to the underlying string.
        return { substringBase(), StringView { base }.substring(substringOffset(), length()) };
    }
    auto& string = resolveRope(globalObject);
    return { this, string };
}

ALWAYS_INLINE GCOwnedDataScope<StringView> JSString::view(JSGlobalObject* globalObject) const
{
    if (isRope())
        return static_cast<const JSRopeString&>(*this).view(globalObject);
    return { this, valueInternal() };
}

inline bool JSString::isSubstring() const
{
    return fiberConcurrently() & JSRopeString::isSubstringInPointer;
}

} // namespace JSC

SPECIALIZE_TYPE_TRAITS_BEGIN(JSC::JSRopeString)
    static bool isType(const JSC::JSCell& cell)
    {
        auto* string = dynamicDowncast<JSC::JSString>(cell);
        return string && string->isRope();
    }
SPECIALIZE_TYPE_TRAITS_END()

namespace WTF {

template<>
class StringTypeAdapter<JSC::JSString*> {
public:
    StringTypeAdapter(JSC::JSString* string)
        : m_string(string)
    {
    }

    unsigned length() const { return m_string->length(); }
    bool is8Bit() const { return m_string->is8Bit(); }
    template<typename CharacterType>
    void writeTo(std::span<CharacterType> destination) const
    {
        m_string->resolveToBuffer(destination.first(m_string->length()));
    }

private:
    JSC::JSString* m_string { nullptr };
};

} // namespace WTF
