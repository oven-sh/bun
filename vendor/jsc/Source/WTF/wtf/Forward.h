/**
 *  Copyright (C) 2006-2025 Apple Inc. All rights reserved.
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

#include <stddef.h>
#include <stdint.h>
#include <wtf/Platform.h>
#include <wtf/text/Latin1Character.h>

#ifndef __OBJC__
WTF_EXTERN_C_BEGIN
typedef struct objc_object* id;
WTF_EXTERN_C_END
#endif

namespace WTF {

class ASCIILiteral;
class AbstractLocker;
class AtomString;
class AtomStringImpl;
class BinarySemaphore;
class CStringBase;
class ConcurrentWorkQueue;
class CrashOnOverflow;
class DefaultWeakPtrImpl;
class FunctionDispatcher;
class Hasher;
class Lock;
class Logger;
class MachSendRight;
class MainThreadDispatcher;
class MediaTime;
class MonotonicTime;
class OrdinalNumber;
class PrintStream;
class ReducedResolutionSeconds;
class SHA1;
class Seconds;
class SerialFunctionDispatcher;
class GuaranteedSerialFunctionDispatcher;
class String;
class StringBuilder;
class StringImpl;
class StringView;
class SuspendableWorkQueue;
class TextPosition;
class TextStream;
class URL;
class UUID;
class UniquedStringImpl;
class WallTime;
class WorkQueue;

struct AnyThreadsAccessTraits;
struct ARCEnabled;
struct FastMalloc;
struct FillWith { };
struct MachSendRightAnnotated;
struct MainThreadAccessTraits;
struct ObjectIdentifierMainThreadAccessTraits;
struct ObjectIdentifierThreadSafeAccessTraits;
struct ReserveCapacityTag { };

#if USE(PROTECTED_JIT)
struct SequesteredArenaMalloc;
#else
using SequesteredArenaMalloc = FastMalloc;
#endif

namespace JSONImpl {
class Array;
class Object;
class Value;
template<typename> class ArrayOf;
}

#if ENABLE(MALLOC_HEAP_BREAKDOWN)
struct VectorBufferMalloc;
struct EmbeddedFixedVectorMalloc;
struct SegmentedVectorMalloc;
struct HashTableMalloc;
#else
using VectorBufferMalloc = FastMalloc;
using EmbeddedFixedVectorMalloc = FastMalloc;
using SegmentedVectorMalloc = FastMalloc;
using HashTableMalloc = FastMalloc;
#endif

enum class ConcurrencyTag : uint8_t {
    None,
    Atomic
};

template<typename, typename> struct DefaultOSObjectRetainTraits;
template<typename> struct DefaultRefDerefTraits;

template<typename> class Awaitable;
template<typename> class Borrow;
template<typename> class CString;
template<typename> class CompactPtr;
template<typename> class CompletionHandler;
template<typename, size_t = 0> class Deque;
template<typename Key, typename, Key> class EnumeratedArray;
template<typename> class EnumSet;
template<typename, typename = EmbeddedFixedVectorMalloc> class FixedVector;
enum class SegmentedVectorGrowthPolicy : uint8_t { Constant, Doubling };
template<typename, size_t = 8, size_t = 0, SegmentedVectorGrowthPolicy = SegmentedVectorGrowthPolicy::Constant, typename = SegmentedVectorMalloc> class SegmentedVector;
template<typename> class Function;
template<typename> struct FlatteningVariantTraits;
template<typename> struct IsSmartPtr;
template<typename, typename = AnyThreadsAccessTraits> class LazyNeverDestroyed;
template<typename, typename> class LazyUniqueRef;
template<typename> struct MarkableTraits;
template<typename T, typename Traits = MarkableTraits<T>> class Markable;
template<typename> class MonotonicObjectIdentifier;
template<typename, typename = AnyThreadsAccessTraits> class NeverDestroyed;
template<typename T, typename = DefaultOSObjectRetainTraits<T, ARCEnabled>> class OSObjectPtr;
template<typename, typename> class ObjectIdentifierGeneric;
template<typename T> using ObjectIdentifier = ObjectIdentifierGeneric<T, ObjectIdentifierMainThreadAccessTraits>;
template<typename T> using AtomicObjectIdentifier = ObjectIdentifierGeneric<T, ObjectIdentifierThreadSafeAccessTraits>;
template<typename> class Observer;
template<typename, ConcurrencyTag = ConcurrencyTag::None> class OptionSet;
template<typename> class Packed;
template<typename T, size_t = alignof(T)> class PackedAlignedPtr;
template<typename> struct RawPtrTraits;
template<typename T, typename = RawPtrTraits<T>> class CheckedRef;
template<typename T, typename = RawPtrTraits<T>> class CheckedPtr;
template<typename T, typename = RawPtrTraits<T>, typename = DefaultRefDerefTraits<T>> class Ref;
template<typename T, typename = RawPtrTraits<T>, typename = DefaultRefDerefTraits<T>> class RefPtr;
template<typename> class RetainPtr;
template<typename> class RetainRef;
template<typename> class ScopedLambda;
template<typename> class StringBuffer;
template<typename> class StringParsingBuffer;
template<typename> class StringTypeAdapter;
template<typename> struct TypeSwitchTagTraits;
template<typename> class UniqueRef;
template<typename T, class... Args> UniqueRef<T> makeUniqueRef(Args&&...);
template<typename, size_t = 0> class VariantList;
template<typename, size_t = 0> struct VariantListConstIterator;
template<typename> struct VariantListProxy;
template<typename> struct VariantListSizer;
template<typename T, size_t inlineCapacity = 0, typename OverflowHandler = CrashOnOverflow, size_t minCapacity = 16, typename Malloc = VectorBufferMalloc> class Vector;
template<typename, typename WeakPtrImpl = DefaultWeakPtrImpl, typename = RawPtrTraits<WeakPtrImpl>> class WeakPtr;
template<typename, typename = DefaultWeakPtrImpl> class WeakRef;
template<typename T> class InlineWeakPtr;
template<typename T> struct NoTaggingTraits;
template<typename T> class ThreadSafeWeakPtr;
template<typename T> class ThreadSafeWeakRef;

using UTF8CString = CString<char8_t>;
using Latin1CString = CString<Latin1Character>;
using ASCIICString = CString<char>;

template <typename T>
using SaSegmentedVector = SegmentedVector<T, 8, 0, SegmentedVectorGrowthPolicy::Constant, SequesteredArenaMalloc>;
template <typename T>
using SaFixedVector = FixedVector<T, SequesteredArenaMalloc>;
template <typename T>
using SaVector = Vector<T, 0, CrashOnOverflow, 16, SequesteredArenaMalloc>;

template<typename> struct DefaultHash;
template<> struct DefaultHash<AtomString>;
template<> struct DefaultHash<RefPtr<AtomStringImpl>>;
template<typename T, ConcurrencyTag C> struct DefaultHash<OptionSet<T, C>>;
template<> struct DefaultHash<String>;
template<> struct DefaultHash<RefPtr<StringImpl>>;
template<> struct DefaultHash<StringImpl*>;
template<> struct DefaultHash<URL>;

// Specialize to true for types whose plain copies can be sent to another thread.
template<typename> inline constexpr bool isCrossThreadShareable = false;

template<typename> struct RawValueTraits;
template<typename> struct EnumTraits;
template<typename> struct EnumTraitsForPersistence;
template<typename E, E...> struct EnumValues;
template<typename> struct HashTraits;

struct HashTableTraits;
struct IdentityExtractor;
template<typename T> struct KeyValuePairKeyExtractor;
template<typename KeyTraits, typename MappedTraits> struct KeyValuePairTraits;
template<typename KeyTypeArg, typename ValueTypeArg> struct KeyValuePair;
template<typename Key, typename Value, typename Extractor, typename HashFunctions, typename Traits, typename KeyTraits, typename Malloc = HashTableMalloc> class HashTable;
template<typename Value, typename = DefaultHash<Value>, typename = HashTraits<Value>> class HashCountedSet;
template<typename KeyArg, typename MappedArg, typename = DefaultHash<KeyArg>, typename = HashTraits<KeyArg>, typename = HashTraits<MappedArg>, typename = HashTableTraits, typename = HashTableMalloc> class HashMap;
template<typename ValueArg, typename = DefaultHash<ValueArg>, typename = HashTraits<ValueArg>, typename = HashTableTraits> class HashSet;
template<typename ValueArg, typename = DefaultHash<ValueArg>> class ListHashSet;
template<typename KeyArg, typename MappedArg, typename = DefaultHash<KeyArg>, typename = HashTraits<KeyArg>, typename = HashTraits<MappedArg>, typename = HashTableMalloc> class OrderedHashMap;
template<typename ValueArg, typename = DefaultHash<ValueArg>, typename = HashTraits<ValueArg>, typename = HashTableMalloc> class OrderedHashSet;
template<typename ResolveValueT, typename RejectValueT, unsigned options = 0> class NativePromise;
using GenericPromise = NativePromise<void, void>;
using GenericNonExclusivePromise = NativePromise<void, void, 1>;
class NativePromiseRequest;

template<typename ValueArg, typename HashArg = DefaultHash<WeakPtr<ValueArg>>, typename HashTraitsArg = HashTraits<WeakPtr<ValueArg>>, typename HashTableTraitsArg = HashTableTraits>
using WeakKeyHashSet = HashSet<WeakPtr<ValueArg>, HashArg, HashTraitsArg, HashTableTraitsArg>;
template<typename KeyArg, typename MappedArg, typename HashArg = DefaultHash<WeakPtr<KeyArg>>, typename KeyTraitsArg = HashTraits<WeakPtr<KeyArg>>, typename MappedTraitsArg = HashTraits<MappedArg>>
using WeakKeyHashMap = HashMap<WeakPtr<KeyArg>, MappedArg, HashArg, KeyTraitsArg, MappedTraitsArg>;
template<typename ValueArg, typename HashArg = DefaultHash<WeakPtr<ValueArg>>>
using WeakKeyListHashSet = ListHashSet<WeakPtr<ValueArg>, HashArg>;

class SingleThreadWeakPtrImpl;

template<typename ValueArg, typename HashArg = DefaultHash<WeakPtr<ValueArg, SingleThreadWeakPtrImpl>>, typename HashTraitsArg = HashTraits<WeakPtr<ValueArg, SingleThreadWeakPtrImpl>>, typename HashTableTraitsArg = HashTableTraits>
using SingleThreadWeakKeyHashSet = HashSet<WeakPtr<ValueArg, SingleThreadWeakPtrImpl>, HashArg, HashTraitsArg, HashTableTraitsArg>;
template<typename KeyArg, typename MappedArg, typename HashArg = DefaultHash<WeakPtr<KeyArg, SingleThreadWeakPtrImpl>>, typename KeyTraitsArg = HashTraits<WeakPtr<KeyArg, SingleThreadWeakPtrImpl>>, typename MappedTraitsArg = HashTraits<MappedArg>>
using SingleThreadWeakKeyHashMap = HashMap<WeakPtr<KeyArg>, MappedArg, HashArg, KeyTraitsArg, MappedTraitsArg>;
template<typename ValueArg, typename HashArg = DefaultHash<WeakPtr<ValueArg, SingleThreadWeakPtrImpl>>>
using SingleThreadWeakKeyListHashSet = ListHashSet<WeakPtr<ValueArg, SingleThreadWeakPtrImpl>, HashArg>;

template<typename ValueArg, typename HashArg = DefaultHash<InlineWeakPtr<ValueArg>>, typename HashTraitsArg = HashTraits<InlineWeakPtr<ValueArg>>, typename HashTableTraitsArg = HashTableTraits>
using InlineWeakKeyHashSet = HashSet<InlineWeakPtr<ValueArg>, HashArg, HashTraitsArg, HashTableTraitsArg>;
template<typename KeyArg, typename MappedArg, typename HashArg = DefaultHash<InlineWeakPtr<KeyArg>>, typename KeyTraitsArg = HashTraits<InlineWeakPtr<KeyArg>>, typename MappedTraitsArg = HashTraits<MappedArg>>
using InlineWeakKeyHashMap = HashMap<InlineWeakPtr<KeyArg>, MappedArg, HashArg, KeyTraitsArg, MappedTraitsArg>;
template<typename ValueArg, typename HashArg = DefaultHash<InlineWeakPtr<ValueArg>>>
using InlineWeakKeyListHashSet = ListHashSet<InlineWeakPtr<ValueArg>, HashArg>;
}

namespace JSON {
using namespace WTF::JSONImpl;
}

namespace std {
namespace experimental {
inline namespace fundamentals_v3 {
template<class, class> class expected;
}}} // namespace std::experimental::fundamentals_v3

using WTF::SaSegmentedVector;
using WTF::SaFixedVector;
using WTF::SaVector;

using WTF::ASCIICString;
using WTF::ASCIILiteral;
using WTF::AbstractLocker;
using WTF::AtomString;
using WTF::AtomStringImpl;
using WTF::AtomicObjectIdentifier;
using WTF::Awaitable;
using WTF::Borrow;
using WTF::BinarySemaphore;
using WTF::CStringBase;
using WTF::CString;
using WTF::CompletionHandler;
using WTF::ConcurrencyTag;
using WTF::ConcurrentWorkQueue;
using WTF::Deque;
using WTF::EnumSet;
using WTF::EnumeratedArray;
using WTF::FillWith;
using WTF::FixedVector;
using WTF::Function;
using WTF::FunctionDispatcher;
using WTF::GenericPromise;
using WTF::GuaranteedSerialFunctionDispatcher;
using WTF::HashCountedSet;
using WTF::HashMap;
using WTF::HashSet;
using WTF::Hasher;
using WTF::InlineWeakKeyHashMap;
using WTF::InlineWeakKeyHashSet;
using WTF::InlineWeakKeyListHashSet;
using WTF::Latin1CString;
using WTF::LazyNeverDestroyed;
using WTF::LazyUniqueRef;
using WTF::ListHashSet;
using WTF::Lock;
using WTF::Logger;
using WTF::MachSendRight;
using WTF::MachSendRightAnnotated;
using WTF::MainThreadDispatcher;
using WTF::MarkableTraits;
using WTF::MediaTime;
using WTF::MonotonicObjectIdentifier;
using WTF::MonotonicTime;
using WTF::NativePromise;
using WTF::NativePromiseRequest;
using WTF::NeverDestroyed;
using WTF::OSObjectPtr;
using WTF::ObjectIdentifier;
using WTF::ObjectIdentifierGeneric;
using WTF::Observer;
using WTF::OptionSet;
using WTF::OrderedHashMap;
using WTF::OrderedHashSet;
using WTF::OrdinalNumber;
using WTF::PrintStream;
using WTF::RawPtrTraits;
using WTF::RawValueTraits;
using WTF::ReserveCapacityTag;
using WTF::ReducedResolutionSeconds;
using WTF::Ref;
using WTF::RefPtr;
using WTF::RetainPtr;
using WTF::RetainRef;
using WTF::SHA1;
using WTF::ScopedLambda;
using WTF::SerialFunctionDispatcher;
using WTF::SingleThreadWeakKeyHashMap;
using WTF::SingleThreadWeakKeyHashSet;
using WTF::SingleThreadWeakKeyListHashSet;
using WTF::String;
using WTF::StringBuffer;
using WTF::StringBuilder;
using WTF::StringImpl;
using WTF::StringParsingBuffer;
using WTF::StringView;
using WTF::SuspendableWorkQueue;
using WTF::TextPosition;
using WTF::TextStream;
using WTF::URL;
using WTF::UTF8CString;
using WTF::UniqueRef;
using WTF::Vector;
using WTF::WallTime;
using WTF::WeakKeyHashMap;
using WTF::WeakKeyHashSet;
using WTF::WeakKeyListHashSet;
using WTF::WeakPtr;
using WTF::WeakRef;
using WTF::WorkQueue;
using WTF::makeUniqueRef;

// Sometimes an inline method simply forwards to another one and does nothing else. If it were
// just a forward declaration of that method then you would only need a forward declaration of
// its return types and parameter types too, but because it's inline and it actually needs to
// return / pass these types (even though it's just passing through whatever it called) you
// now find yourself having to actually have a full declaration of these types. That might be
// an include you'd rather avoid.
//
// No more. Enter template magic to lazily instantiate that method!
//
// This macro makes the method work as if you'd declared the return / parameter types as normal,
// but forces lazy instantiation of the method at the call site, at which point the caller (not
// the declaration) had better have a full declaration of the return / parameter types.
//
// Simply pass the forward-declared types to the macro, with an alias for each, and then define
// your function as you otherwise would have but using the aliased name. Why the alias? So you
// can be lazy on templated types! Sample usage:
//
// struct Foo; // No need to define Foo!
// template<typename T>
// struct A {
//     Foo declared(Bar); // Forward declarations of Foo and Bar are sufficient here.
//     // The below code would normally require a definition of Foo and Bar.
//     WTF_LAZY_INSTANTIATE(Foo=Foo, Bar=Bar) Foo forwarder(Bar b) { return declared(b); }
// };
#define WTF_LAZY_JOIN_UNLAZE(A, B) A##B
#define WTF_LAZY_JOIN(A, B) WTF_LAZY_JOIN_UNLAZE(A, B)
#define WTF_LAZY_ARGUMENT_NUMBER(_1, _2, _3, _4, _5, _6, _7, _8, N, ...) N
#define WTF_LAZY_AUGMENT(...) unused, __VA_ARGS__
#define WTF_LAZY_EXPAND(x) x
#define WTF_LAZY_NUM_ARGS_(...) WTF_LAZY_EXPAND(WTF_LAZY_ARGUMENT_NUMBER(__VA_ARGS__, 7, 6, 5, 4, 3, 2, 1, 0))
#define WTF_LAZY_NUM_ARGS(...) WTF_LAZY_NUM_ARGS_(WTF_LAZY_AUGMENT(__VA_ARGS__))
#define WTF_LAZY_FOR_EACH_TERM(F, ...) \
    WTF_LAZY_JOIN(WTF_LAZY_FOR_EACH_TERM_, WTF_LAZY_NUM_ARGS(__VA_ARGS__))(F, (__VA_ARGS__))
#define WTF_LAZY_FIRST(_1, ...) _1
#define WTF_LAZY_REST(_1, ...) (__VA_ARGS__)
#define WTF_LAZY_REST_(_1, ...) __VA_ARGS__
#define WTF_LAZY_CALL(F, ARG) F(ARG)
#define WTF_LAZY_FOR_EACH_TERM_0(...)
#define WTF_LAZY_FOR_EACH_TERM_1(F, ARGS) WTF_LAZY_CALL(F, WTF_LAZY_FIRST ARGS) WTF_LAZY_FOR_EACH_TERM_0(F, WTF_LAZY_REST ARGS)
#define WTF_LAZY_FOR_EACH_TERM_2(F, ARGS) WTF_LAZY_CALL(F, WTF_LAZY_FIRST ARGS) WTF_LAZY_FOR_EACH_TERM_1(F, WTF_LAZY_REST ARGS)
#define WTF_LAZY_FOR_EACH_TERM_3(F, ARGS) WTF_LAZY_CALL(F, WTF_LAZY_FIRST ARGS) WTF_LAZY_FOR_EACH_TERM_2(F, WTF_LAZY_REST ARGS)
#define WTF_LAZY_FOR_EACH_TERM_4(F, ARGS) WTF_LAZY_CALL(F, WTF_LAZY_FIRST ARGS) WTF_LAZY_FOR_EACH_TERM_3(F, WTF_LAZY_REST ARGS)
#define WTF_LAZY_FOR_EACH_TERM_5(F, ARGS) WTF_LAZY_CALL(F, WTF_LAZY_FIRST ARGS) WTF_LAZY_FOR_EACH_TERM_4(F, WTF_LAZY_REST ARGS)
#define WTF_LAZY_FOR_EACH_TERM_6(F, ARGS) WTF_LAZY_CALL(F, WTF_LAZY_FIRST ARGS) WTF_LAZY_FOR_EACH_TERM_5(F, WTF_LAZY_REST ARGS)
#define WTF_LAZY_FOR_EACH_TERM_7(F, ARGS) WTF_LAZY_CALL(F, WTF_LAZY_FIRST ARGS) WTF_LAZY_FOR_EACH_TERM_6(F, WTF_LAZY_REST ARGS)
#define WTF_LAZY_DECLARE_ALIAS_AND_TYPE(ALIAS_AND_TYPE) typename ALIAS_AND_TYPE,
#define WTF_LAZY_INSTANTIATE(...)                                        \
    template<                                                            \
    WTF_LAZY_FOR_EACH_TERM(WTF_LAZY_DECLARE_ALIAS_AND_TYPE, __VA_ARGS__) \
    typename = void>

#define WTF_LAZY_HAS_REST_0(...)
#define WTF_LAZY_HAS_REST_1(...)
#define WTF_LAZY_HAS_REST_2 WTF_LAZY_EXPAND
#define WTF_LAZY_HAS_REST_3 WTF_LAZY_EXPAND
#define WTF_LAZY_HAS_REST_4 WTF_LAZY_EXPAND
#define WTF_LAZY_HAS_REST_5 WTF_LAZY_EXPAND
#define WTF_LAZY_HAS_REST_6 WTF_LAZY_EXPAND
#define WTF_LAZY_HAS_REST_7 WTF_LAZY_EXPAND
#define WTF_LAZY_HAS_REST_8 WTF_LAZY_EXPAND
#define WTF_LAZY_HAS_REST(...) \
    WTF_LAZY_JOIN(WTF_LAZY_HAS_REST_, WTF_LAZY_NUM_ARGS(__VA_ARGS__))
