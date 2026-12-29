/*
 * Copyright (C) 2025 Apple Inc. All rights reserved.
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

#include <bit>
#include <initializer_list>
#include <iterator>
#include <optional>
#include <type_traits>
#include <wtf/Assertions.h>
#include <wtf/BitSet.h>
#include <wtf/EnumTraits.h>
#include <wtf/Forward.h>
#include <wtf/StdLibExtras.h>

namespace WTF {

// EnumSet is a class that represents a set of enumerators in a space-efficient manner.
// Unlike with OptionSet the enumerators don't need be powers of two. If the enum has a
// member called HighestEnumValue it will be used to compute the storage size. Otherwise
// 64 bits are used.
template<typename E> class EnumSet {
    static_assert(std::is_enum_v<E>, "E is not an enum type");

    static constexpr size_t bitCount()
    {
        if constexpr (requires { E::HighestEnumValue; })
            return static_cast<size_t>(E::HighestEnumValue) + 1;
        return 64;
    }
    static constexpr bool isOneWord = bitCount() <= 64;

    template<bool, typename = void> struct Word { using Type = BitSetWordType<bitCount()>; };
    template<typename Unused> struct Word<true, Unused> { using Type = SizedUnsignedTrait<std::bit_ceil(((bitCount() - 1) >> 3) + 1)>::Type; };
    using Bits = BitSet<bitCount(), typename Word<isOneWord>::Type>;

public:
    using value_type = E;
    using StorageType = std::conditional_t<isOneWord, typename Bits::WordType, Bits>;

    class iterator {
    public:
        E operator*() const { return static_cast<E>(m_bits.findBit(0, true)); }

        // Iterates from smallest to largest enum value by turning off the lowest set bit.
        iterator& operator++()
        {
            m_bits.clear(m_bits.findBit(0, true));
            return *this;
        }

        iterator& operator++(int) = delete;

        bool operator==(const iterator&) const = default;

    private:
        iterator(const Bits& bits)
            : m_bits(bits)
        { }
        friend EnumSet;

        Bits m_bits;
    };

    static constexpr EnumSet fromRaw(StorageType rawValue)
    {
        EnumSet result;
        if constexpr (isOneWord)
            result.m_bits.storage()[0] = rawValue;
        else
            result.m_bits = rawValue;
        return result;
    }

    constexpr EnumSet() = default;

    constexpr EnumSet(E e)
    {
        set(e);
    }

    constexpr EnumSet(std::initializer_list<E> initializerList)
    {
        for (auto& e : initializerList)
            set(e);
    }

    constexpr EnumSet(std::optional<E> optional)
    {
        if (optional)
            set(*optional);
    }

    constexpr StorageType toRaw() const
    {
        if constexpr (isOneWord)
            return m_bits.storage()[0];
        else
            return m_bits;
    }

    constexpr bool isEmpty() const { return m_bits.isEmpty(); }
    constexpr size_t size() const { return m_bits.count(); }

    constexpr iterator begin() const { return m_bits; }
    constexpr iterator end() const { return Bits { }; }

    constexpr explicit operator bool() const { return !isEmpty(); }

    constexpr bool contains(E e) const
    {
        return get(e);
    }

    constexpr bool containsAny(EnumSet other) const
    {
        return !!(*this & other);
    }

    constexpr bool containsAll(EnumSet other) const
    {
        return (*this & other) == other;
    }

    constexpr bool containsOnly(EnumSet other) const
    {
        return *this == (*this & other);
    }

    constexpr void add(EnumSet other)
    {
        m_bits.merge(other.m_bits);
    }

    constexpr void remove(EnumSet optionSet)
    {
        m_bits.exclude(optionSet.m_bits);
    }

    constexpr void set(EnumSet optionSet, bool value)
    {
        if (value)
            add(optionSet);
        else
            remove(optionSet);
    }

    constexpr bool hasExactlyOneBitSet() const
    {
        return m_bits.count() == 1;
    }

    constexpr std::optional<E> toSingleValue() const
    {
        return hasExactlyOneBitSet() ? std::optional<E>(static_cast<E>(m_bits.findBit(0, true))) : std::nullopt;
    }

    friend constexpr bool operator==(const EnumSet&, const EnumSet&) = default;

    constexpr friend EnumSet operator|(EnumSet lhs, EnumSet rhs)
    {
        lhs.add(rhs);
        return lhs;
    }

    constexpr EnumSet& operator|=(const EnumSet& other)
    {
        add(other);
        return *this;
    }

    constexpr friend EnumSet operator&(EnumSet lhs, EnumSet rhs)
    {
        lhs.m_bits.filter(rhs.m_bits);
        return lhs;
    }

    constexpr friend EnumSet operator-(EnumSet lhs, EnumSet rhs)
    {
        lhs.remove(rhs);
        return lhs;
    }

    constexpr friend EnumSet operator^(EnumSet lhs, EnumSet rhs)
    {
        lhs.m_bits ^= rhs.m_bits;
        return lhs;
    }

    static constexpr ptrdiff_t storageMemoryOffset() { return OBJECT_OFFSETOF(EnumSet, m_bits); }

private:
    constexpr bool get(E e) const
    {
        ASSERT_UNDER_CONSTEXPR_CONTEXT(static_cast<size_t>(e) < bitCount());
        return m_bits.get(static_cast<size_t>(e));
    }

    constexpr void set(E e)
    {
        ASSERT_UNDER_CONSTEXPR_CONTEXT(static_cast<size_t>(e) < bitCount());
        m_bits.set(static_cast<size_t>(e));
    }

    Bits m_bits;
};

} // namespace WTF

using WTF::EnumSet;
