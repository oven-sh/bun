/*
 * Copyright (C) 2026 Sam Weinig. All rights reserved.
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
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
 * AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
 * THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
 * BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
 * CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
 * SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
 * INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
 * CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
 * ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
 * THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <array>
#include <concepts>
#include <cstdint>
#include <tuple>
#include <type_traits>
#include <utility>
#include <wtf/Assertions.h>
#include <wtf/Compiler.h>
#include <wtf/TypeCasts.h>

namespace WTF {

// switchOnType() is switchOn() for class hierarchies. It calls the first lambda whose parameter type matches
// the object, checking each one with is<>().
//
// A lambda that takes the object's own type can be used as a catch-all, but must come last.
//
//     switchOnType(fruit,
//         [](const Banana& banana) { ... },
//         [](const Apple& apple) { ... },
//         [](const Fruit&) { ... }
//     );
//
// In some hierarchies, each object stores an enum tag value that names its class. For these, switchOnType() can
// be implemented as a single switch on the tag. It can be enabled by specializing TypeSwitchTagTraits for the
// type hierarchy.
//
//     template<std::derived_from<Root> T> struct TypeSwitchTagTraits<T> {
//         using Tag = Root::Type; // An enum with a HighestEnumValue.
//         static Tag tag(const Root& object) { return object.type(); }
//         static constexpr auto& tags = rootTypes<T>; // An EnumSet<Tag>.
//         template<Tag tag> using ClassForTag = ...; // Optional. The class of the objects with this tag.
//     };
//
// With ClassForTag, a generic lambda can also be the catch-all. It is called with the object's exact class, so
// every class that no earlier case takes must be defined.
//
// One header can declare the specialization and another can define it. Until the definition is included,
// switchOnType() on that type hierarchy does not compile. This keeps a type from quietly falling back to is<>.
template<typename> struct TypeSwitchTagTraits { };

template<typename T> concept HasTypeSwitchTags = requires {
    { TypeSwitchTagTraits<std::remove_cv_t<T>>::tags.contains(std::declval<typename TypeSwitchTagTraits<std::remove_cv_t<T>>::Tag>()) } -> std::same_as<bool>;
};

template<typename T> constexpr auto& typeSwitchTags() { return TypeSwitchTagTraits<std::remove_cv_t<T>>::tags; }

namespace TypeSwitchDetail {

template<typename> struct CallOperatorArgument;
template<typename C, typename R, typename A> struct CallOperatorArgument<R (C::*)(A)> { using type = A; };
template<typename C, typename R, typename A> struct CallOperatorArgument<R (C::*)(A) const> { using type = A; };

template<typename T> concept IsComplete = requires { sizeof(T); };

template<typename F> concept TypedCase = requires { typename CallOperatorArgument<decltype(&std::remove_cvref_t<F>::operator())>::type; };

template<typename F> struct CaseTarget { using type = void; };
template<TypedCase F> struct CaseTarget<F> { using type = std::remove_cvref_t<typename CallOperatorArgument<decltype(&std::remove_cvref_t<F>::operator())>::type>; };
template<typename F> using CaseTargetT = typename CaseTarget<F>::type;

template<typename Source, typename F> concept CatchAllCase = !TypedCase<F> || std::same_as<CaseTargetT<F>, std::remove_cv_t<Source>>;

template<typename F, typename... Rest> constexpr bool shadowsLaterCase = TypedCase<F> && (std::derived_from<CaseTargetT<Rest>, CaseTargetT<F>> || ...);

template<typename Source, typename F, typename... Rest>
ALWAYS_INLINE decltype(auto) dispatch(Source& source, F&& f, Rest&&... rest)
{
    if constexpr (CatchAllCase<Source, F>) {
        static_assert(!sizeof...(Rest), "The catch-all case must be last");
        static_assert(TypedCase<F>, "A generic lambda needs TypeSwitchTagTraits; take the object's own type instead");
        return f(source);
    } else {
        static_assert(!shadowsLaterCase<F, Rest...>, "A case for a subclass follows a case for its base class, so it is never reached");
        if (auto* target = dynamicDowncast<CaseTargetT<F>>(source))
            return f(*target);
        if constexpr (sizeof...(Rest))
            return dispatch(source, std::forward<Rest>(rest)...);
        else
            static_assert(std::is_void_v<std::invoke_result_t<F, match_constness_t<Source, CaseTargetT<F>>&>>, "A switch that returns a value needs a catch-all case");
    }
}

template<typename Source, typename... F>
consteval bool catchAllIsLast()
{
    size_t index = 0;
    return (... && (++index == sizeof...(F) || !CatchAllCase<Source, F>));
}

template<typename Source> concept TaggedSource = requires { TypeSwitchTagTraits<std::remove_cv_t<Source>>::Tag::HighestEnumValue; };

template<typename Source> using TagOf = typename TypeSwitchTagTraits<std::remove_cv_t<Source>>::Tag;
template<typename Source> inline constexpr size_t tagCount = static_cast<size_t>(TagOf<Source>::HighestEnumValue) + 1;

inline constexpr uint8_t noCase = 0xff;

template<typename Source>
consteval bool sourceCanHaveTag(size_t tag)
{
    if constexpr (HasTypeSwitchTags<Source>)
        return typeSwitchTags<Source>().contains(static_cast<TagOf<Source>>(tag));
    else
        return true;
}

template<typename Source, typename... F>
consteval auto caseTable()
{
    static_assert(sizeof...(F) < noCase);
    std::array<uint8_t, tagCount<Source>> table;
    table.fill(noCase);
    for (size_t tag = 0; tag < table.size(); ++tag) {
        if (!sourceCanHaveTag<Source>(tag))
            continue;
        uint8_t index = 0;
        ([&] {
            if (table[tag] == noCase) {
                if constexpr (CatchAllCase<Source, F>)
                    table[tag] = index;
                else if (typeSwitchTags<CaseTargetT<F>>().contains(static_cast<TagOf<Source>>(tag)))
                    table[tag] = index;
            }
            ++index;
        }(), ...);
    }
    return table;
}

template<typename Source, typename... F>
consteval bool isExhaustive()
{
    auto table = caseTable<Source, F...>();
    for (size_t tag = 0; tag < table.size(); ++tag) {
        if (sourceCanHaveTag<Source>(tag) && table[tag] == noCase)
            return false;
    }
    return true;
}

template<typename Source, typename... F>
consteval bool everyCaseIsReachable()
{
    auto table = caseTable<Source, F...>();
    for (uint8_t index = 0; index < sizeof...(F); ++index) {
        bool reached = false;
        for (auto entry : table)
            reached |= entry == index;
        if (!reached)
            return false;
    }
    return true;
}

template<typename Source, size_t tag> concept HasClassForTag = requires {
    typename TypeSwitchTagTraits<std::remove_cv_t<Source>>::template ClassForTag<static_cast<TagOf<Source>>(tag)>;
};

template<size_t index, typename Source, typename... F>
consteval size_t nextTagForCase(size_t tag)
{
    auto table = caseTable<Source, F...>();
    while (tag < table.size() && table[tag] != index)
        ++tag;
    return tag;
}

template<size_t index, size_t tag, typename... F, typename Source, typename Case>
ALWAYS_INLINE decltype(auto) invokeGenericCase(Source& source, Case& caseFunction)
{
    using Traits = TypeSwitchTagTraits<std::remove_cv_t<Source>>;
    static_assert(HasClassForTag<Source, tag>, "A generic lambda needs TypeSwitchTagTraits::ClassForTag; take the object's own type instead");
    using Class = typename Traits::template ClassForTag<static_cast<TagOf<Source>>(tag)>;
    static_assert(IsComplete<Class>, "Include the headers that define all the classes the generic lambda can be called with");

    constexpr auto nextTag = nextTagForCase<index, Source, F...>(tag + 1);
    if constexpr (nextTag < tagCount<Source>) {
        if (static_cast<size_t>(Traits::tag(source)) != tag)
            return invokeGenericCase<index, nextTag, F...>(source, caseFunction);
    }
    // The tag gives the exact class. is<>() can't always check it, because not every class has type traits for Source.
    static_assert(std::derived_from<Class, std::remove_cv_t<Source>>);
    SUPPRESS_MEMORY_UNSAFE_CAST auto& object = static_cast<match_constness_t<Source, Class>&>(source);
    return caseFunction(object);
}

template<typename Source, typename F>
bool caseMatches(Source& source)
{
    if constexpr (CatchAllCase<Source, F>)
        return true;
    else
        return is<CaseTargetT<F>>(source);
}

template<typename Source, typename Cases, size_t... earlier>
bool earlierCaseMatches(Source& source, std::index_sequence<earlier...>)
{
    return (false || ... || caseMatches<Source, std::tuple_element_t<earlier, Cases>>(source));
}

template<size_t index, typename Source, typename... F>
ALWAYS_INLINE decltype(auto) invokeCase(Source& source, F&&... f)
{
    using Case = std::tuple_element_t<index, std::tuple<F...>>;
    ASSERT((caseMatches<Source, Case>(source)));
    ASSERT((!earlierCaseMatches<Source, std::tuple<F...>>(source, std::make_index_sequence<index>())));
    auto&& caseFunction = std::get<index>(std::forward_as_tuple(std::forward<F>(f)...));
    if constexpr (!TypedCase<Case>)
        return invokeGenericCase<index, nextTagForCase<index, Source, F...>(0), F...>(source, caseFunction);
    else if constexpr (CatchAllCase<Source, Case>)
        return caseFunction(source);
    else
        return caseFunction(uncheckedDowncast<CaseTargetT<Case>>(source));
}

template<size_t index, typename Source, typename... F>
ALWAYS_INLINE decltype(auto) dispatchCaseIndex(uint8_t caseIndex, Source& source, F&&... f)
{
    if constexpr (index + 1 == sizeof...(F))
        return invokeCase<index>(source, std::forward<F>(f)...);
    else {
        if (caseIndex == index)
            return invokeCase<index>(source, std::forward<F>(f)...);
        return dispatchCaseIndex<index + 1>(caseIndex, source, std::forward<F>(f)...);
    }
}

} // namespace TypeSwitchDetail

template<typename Source, typename... F>
ALWAYS_INLINE decltype(auto) switchOnType(Source& source, NOESCAPE F&&... f)
{
    static_assert(TypeSwitchDetail::IsComplete<TypeSwitchTagTraits<std::remove_cv_t<Source>>>, "Include the header that defines TypeSwitchTagTraits for this class");
    return TypeSwitchDetail::dispatch(source, std::forward<F>(f)...);
}

template<typename Source, typename... F>
    requires TypeSwitchDetail::TaggedSource<Source>
        && (... && (TypeSwitchDetail::CatchAllCase<Source, F> || HasTypeSwitchTags<TypeSwitchDetail::CaseTargetT<F>>))
ALWAYS_INLINE decltype(auto) switchOnType(Source& source, NOESCAPE F&&... f)
{
    using Traits = TypeSwitchTagTraits<std::remove_cv_t<Source>>;
    static_assert(TypeSwitchDetail::catchAllIsLast<Source, F...>(), "The catch-all case must be last");
    static_assert(TypeSwitchDetail::isExhaustive<Source, F...>(), "Some tags reach no case; add a case or a catch-all");
    static_assert(TypeSwitchDetail::everyCaseIsReachable<Source, F...>(), "A case takes no tag that an earlier case does not already take");
    static constexpr auto table = TypeSwitchDetail::caseTable<Source, F...>();
    auto tag = static_cast<size_t>(Traits::tag(source));
    RELEASE_ASSERT(tag < table.size());
    auto caseIndex = table[tag];
    RELEASE_ASSERT(caseIndex != TypeSwitchDetail::noCase);
    return TypeSwitchDetail::dispatchCaseIndex<0>(caseIndex, source, std::forward<F>(f)...);
}

} // namespace WTF

using WTF::switchOnType;
