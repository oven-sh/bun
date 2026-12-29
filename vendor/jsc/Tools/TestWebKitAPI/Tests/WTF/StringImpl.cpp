/*
 * Copyright (C) 2012-2020 Apple Inc. All rights reserved.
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

#include "config.h"

#include <latch>
#include <wtf/Atomics.h>
#include <wtf/Hasher.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Threading.h>
#include <wtf/text/AtomStrings.h>
#include <wtf/text/ExternalStringImpl.h>
#include <wtf/text/StringImplMallocWithBackgroundPrefault.h>
#include <wtf/text/SymbolImpl.h>
#include <wtf/text/SymbolRegistry.h>
#include <wtf/text/WTFString.h>

namespace TestWebKitAPI {

TEST(WTF, StringImplCreationFromLiteral)
{
    // Constructor taking an ASCIILiteral.
    auto stringWithTemplate = StringImpl::create("Template Literal"_s);
    ASSERT_EQ(strlen("Template Literal"), stringWithTemplate->length());
    ASSERT_TRUE(equal(stringWithTemplate.get(), "Template Literal"_s));
    ASSERT_TRUE(stringWithTemplate->is8Bit());

    // Constructor taking the size explicitly.
    const char* programmaticStringData = "Explicit Size Literal";
    auto programmaticString = StringImpl::createWithoutCopying(unsafeSpan(programmaticStringData));
    ASSERT_EQ(strlen(programmaticStringData), programmaticString->length());
    ASSERT_TRUE(equal(programmaticString.get(), StringView::fromLatin1(programmaticStringData)));
    ASSERT_EQ(programmaticStringData, reinterpret_cast<const char*>(programmaticString->span8().data()));
    ASSERT_TRUE(programmaticString->is8Bit());

    // AtomStringImpl from createWithoutCopying should use the same underlying string.
    auto atomStringWithTemplate = AtomStringImpl::add(stringWithTemplate.ptr());
    ASSERT_TRUE(atomStringWithTemplate->is8Bit());
    ASSERT_EQ(atomStringWithTemplate->span8().data(), stringWithTemplate->span8().data());
    auto atomicProgrammaticString = AtomStringImpl::add(programmaticString.ptr());
    ASSERT_TRUE(atomicProgrammaticString->is8Bit());
    ASSERT_EQ(atomicProgrammaticString->span8().data(), programmaticString->span8().data());
}

TEST(WTF, StringImplReplaceWithLiteral)
{
    auto testStringImpl = StringImpl::create("1224"_s);
    ASSERT_TRUE(testStringImpl->is8Bit());

    // Cases for 8Bit source.
    testStringImpl = testStringImpl->replace('2', ""_span);
    ASSERT_TRUE(equal(testStringImpl.get(), "14"_s));

    testStringImpl = StringImpl::create("1224"_s);
    ASSERT_TRUE(testStringImpl->is8Bit());

    testStringImpl = testStringImpl->replace('3', "NotFound"_span);
    ASSERT_TRUE(equal(testStringImpl.get(), "1224"_s));

    testStringImpl = testStringImpl->replace('2', "3"_span);
    ASSERT_TRUE(equal(testStringImpl.get(), "1334"_s));

    testStringImpl = StringImpl::create("1224"_s);
    ASSERT_TRUE(testStringImpl->is8Bit());
    testStringImpl = testStringImpl->replace('2', "555"_span);
    ASSERT_TRUE(equal(testStringImpl.get(), "15555554"_s));

    // Cases for 16Bit source.
    String testString = String::fromUTF8("résumé");
    ASSERT_FALSE(testString.impl()->is8Bit());

    testStringImpl = testString.impl()->replace('2', "NotFound"_span);
    ASSERT_TRUE(equal(testStringImpl.get(), String::fromUTF8("résumé").impl()));

    testStringImpl = testString.impl()->replace(char16_t(0x00E9 /*U+00E9 is 'é'*/), "e"_span);
    ASSERT_TRUE(equal(testStringImpl.get(), "resume"_s));

    testString = String::fromUTF8("résumé");
    ASSERT_FALSE(testString.impl()->is8Bit());
    testStringImpl = testString.impl()->replace(char16_t(0x00E9 /*U+00E9 is 'é'*/), ""_span);
    ASSERT_TRUE(equal(testStringImpl.get(), "rsum"_s));

    testString = String::fromUTF8("résumé");
    ASSERT_FALSE(testString.impl()->is8Bit());
    testStringImpl = testString.impl()->replace(char16_t(0x00E9 /*U+00E9 is 'é'*/), "555"_span);
    ASSERT_TRUE(equal(testStringImpl.get(), "r555sum555"_s));
}

TEST(WTF, StringImplContainsOnlyLatin1)
{
    ASSERT_TRUE(StringImpl::create("abc"_s)->containsOnlyLatin1());
    ASSERT_TRUE(StringImpl::create(""_span)->containsOnlyLatin1());

    // 8-bit strings are Latin1 by construction, regardless of content (unchanged branch).
    Latin1Character eightBitChars[] = { 0xFF, 0x00, 0x80 };
    auto eightBit = StringImpl::create(std::span<const Latin1Character> { eightBitChars });
    ASSERT_TRUE(eightBit->is8Bit());
    ASSERT_TRUE(eightBit->containsOnlyLatin1());

    // Explicitly char16_t-backed (so always 16-bit, regardless of String's own up/downconvert
    // heuristics), with every code point still <= 0xFF: containsOnlyLatin1 must be true.
    char16_t allLatin1Chars[] = { 'a', 'b', 0x00E9 /* é */, 0xFF, 'c' };
    auto allLatin1Sixteen = StringImpl::create(std::span<const char16_t> { allLatin1Chars });
    ASSERT_FALSE(allLatin1Sixteen->is8Bit());
    ASSERT_TRUE(allLatin1Sixteen->containsOnlyLatin1());

    // Same, but with one genuine non-Latin1 code point (> 0xFF).
    char16_t nonLatin1Chars[] = { 'a', 'b', 0x00E9 /* é */, 0x65E5 /* 日 */, 'c' };
    auto nonLatin1 = StringImpl::create(std::span<const char16_t> { nonLatin1Chars });
    ASSERT_FALSE(nonLatin1->is8Bit());
    ASSERT_FALSE(nonLatin1->containsOnlyLatin1());
}

TEST(WTF, StringImplEqualIgnoringASCIICaseBasic)
{
    auto a = StringImpl::create("aBcDeFG"_s);
    auto b = StringImpl::create("ABCDEFG"_s);
    auto c = StringImpl::create("abcdefg"_s);
    constexpr auto d = "aBcDeFG"_s;
    auto empty = StringImpl::create(""_span);
    auto shorter = StringImpl::create("abcdef"_s);
    auto different = StringImpl::create("abcrefg"_s);

    // Identity.
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), a.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(b.ptr(), b.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(c.ptr(), c.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), d));
    ASSERT_TRUE(equalIgnoringASCIICase(b.ptr(), d));
    ASSERT_TRUE(equalIgnoringASCIICase(c.ptr(), d));

    // Transitivity.
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), b.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(b.ptr(), c.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), c.ptr()));

    // Negative cases.
    ASSERT_FALSE(equalIgnoringASCIICase(a.ptr(), empty.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(b.ptr(), empty.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(c.ptr(), empty.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(a.ptr(), shorter.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(b.ptr(), shorter.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(c.ptr(), shorter.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(a.ptr(), different.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(b.ptr(), different.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(c.ptr(), different.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(empty.ptr(), d));
    ASSERT_FALSE(equalIgnoringASCIICase(shorter.ptr(), d));
    ASSERT_FALSE(equalIgnoringASCIICase(different.ptr(), d));
}

TEST(WTF, StringImplEqualIgnoringASCIICaseWithNull)
{
    auto reference = StringImpl::create("aBcDeFG"_s);
    StringImpl* nullStringImpl = nullptr;
    ASSERT_FALSE(equalIgnoringASCIICase(nullStringImpl, reference.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(reference.ptr(), nullStringImpl));
    ASSERT_TRUE(equalIgnoringASCIICase(nullStringImpl, nullStringImpl));
}

TEST(WTF, StringImplEqualIgnoringASCIICaseWithEmpty)
{
    auto a = StringImpl::create(""_span);
    auto b = StringImpl::create(""_span);
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), b.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(b.ptr(), a.ptr()));
}

static Ref<StringImpl> stringFromUTF8(const char* characters)
{
    return String::fromUTF8(characters).releaseImpl().releaseNonNull();
}

TEST(WTF, StringImplEqualIgnoringASCIICaseWithLatin1Characters)
{
    auto a = stringFromUTF8("aBcéeFG");
    auto b = stringFromUTF8("ABCÉEFG");
    auto c = stringFromUTF8("ABCéEFG");
    auto d = stringFromUTF8("abcéefg");

    // Identity.
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), a.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(b.ptr(), b.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(c.ptr(), c.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(d.ptr(), d.ptr()));

    // All combination.
    ASSERT_FALSE(equalIgnoringASCIICase(a.ptr(), b.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), c.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(a.ptr(), d.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(b.ptr(), c.ptr()));
    ASSERT_FALSE(equalIgnoringASCIICase(b.ptr(), d.ptr()));
    ASSERT_TRUE(equalIgnoringASCIICase(c.ptr(), d.ptr()));
}

TEST(WTF, StringImplFindIgnoringASCIICaseBasic)
{
    auto referenceA = stringFromUTF8("aBcéeFG");
    auto referenceB = stringFromUTF8("ABCÉEFG");

    // Search the exact string.
    EXPECT_EQ(static_cast<size_t>(0), referenceA->findIgnoringASCIICase(referenceA.ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceB->findIgnoringASCIICase(referenceB.ptr()));

    // A and B are distinct by the non-ascii character é/É.
    EXPECT_EQ(static_cast<size_t>(notFound), referenceA->findIgnoringASCIICase(referenceB.ptr()));
    EXPECT_EQ(static_cast<size_t>(notFound), referenceB->findIgnoringASCIICase(referenceA.ptr()));

    // Find the prefix.
    EXPECT_EQ(static_cast<size_t>(0), referenceA->findIgnoringASCIICase(StringImpl::create("a"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceA->findIgnoringASCIICase(stringFromUTF8("abcé").ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceA->findIgnoringASCIICase(StringImpl::create("A"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceA->findIgnoringASCIICase(stringFromUTF8("ABCé").ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceB->findIgnoringASCIICase(StringImpl::create("a"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceB->findIgnoringASCIICase(stringFromUTF8("abcÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceB->findIgnoringASCIICase(StringImpl::create("A"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(0), referenceB->findIgnoringASCIICase(stringFromUTF8("ABCÉ").ptr()));

    // Not a prefix.
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(StringImpl::create("x"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("accé").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("abcÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(StringImpl::create("X"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("ABDé").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("ABCÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(StringImpl::create("y"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("accÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("abcé").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(StringImpl::create("Y"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("ABdÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("ABCé").ptr()));

    // Find the infix.
    EXPECT_EQ(static_cast<size_t>(2), referenceA->findIgnoringASCIICase(stringFromUTF8("cée").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceA->findIgnoringASCIICase(stringFromUTF8("ée").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceA->findIgnoringASCIICase(stringFromUTF8("cé").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceA->findIgnoringASCIICase(stringFromUTF8("c").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceA->findIgnoringASCIICase(stringFromUTF8("é").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceA->findIgnoringASCIICase(stringFromUTF8("Cée").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceA->findIgnoringASCIICase(stringFromUTF8("éE").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceA->findIgnoringASCIICase(stringFromUTF8("Cé").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceA->findIgnoringASCIICase(stringFromUTF8("C").ptr()));

    EXPECT_EQ(static_cast<size_t>(2), referenceB->findIgnoringASCIICase(stringFromUTF8("cÉe").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceB->findIgnoringASCIICase(stringFromUTF8("Ée").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceB->findIgnoringASCIICase(stringFromUTF8("cÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceB->findIgnoringASCIICase(stringFromUTF8("c").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceB->findIgnoringASCIICase(stringFromUTF8("É").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceB->findIgnoringASCIICase(stringFromUTF8("CÉe").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceB->findIgnoringASCIICase(stringFromUTF8("ÉE").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceB->findIgnoringASCIICase(stringFromUTF8("CÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(2), referenceB->findIgnoringASCIICase(stringFromUTF8("C").ptr()));

    // Not an infix.
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("céd").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("Ée").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("bé").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("x").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("É").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("CÉe").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("éd").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("CÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("Y").ptr()));

    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("cée").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("Éc").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("cé").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("W").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("é").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("bÉe").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("éE").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("BÉ").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("z").ptr()));

    // Find the suffix.
    EXPECT_EQ(static_cast<size_t>(6), referenceA->findIgnoringASCIICase(StringImpl::create("g"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(4), referenceA->findIgnoringASCIICase(stringFromUTF8("efg").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceA->findIgnoringASCIICase(stringFromUTF8("éefg").ptr()));
    EXPECT_EQ(static_cast<size_t>(6), referenceA->findIgnoringASCIICase(StringImpl::create("G"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(4), referenceA->findIgnoringASCIICase(stringFromUTF8("EFG").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceA->findIgnoringASCIICase(stringFromUTF8("éEFG").ptr()));

    EXPECT_EQ(static_cast<size_t>(6), referenceB->findIgnoringASCIICase(StringImpl::create("g"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(4), referenceB->findIgnoringASCIICase(stringFromUTF8("efg").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceB->findIgnoringASCIICase(stringFromUTF8("Éefg").ptr()));
    EXPECT_EQ(static_cast<size_t>(6), referenceB->findIgnoringASCIICase(StringImpl::create("G"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(4), referenceB->findIgnoringASCIICase(stringFromUTF8("EFG").ptr()));
    EXPECT_EQ(static_cast<size_t>(3), referenceB->findIgnoringASCIICase(stringFromUTF8("ÉEFG").ptr()));

    // Not a suffix.
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(StringImpl::create("X"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("edg").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("Éefg").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(StringImpl::create("w"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("dFG").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceA->findIgnoringASCIICase(stringFromUTF8("ÉEFG").ptr()));

    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(StringImpl::create("Z"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("ffg").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("éefg").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(StringImpl::create("r"_s).ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("EgG").ptr()));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), referenceB->findIgnoringASCIICase(stringFromUTF8("éEFG").ptr()));
}

TEST(WTF, StringImplFindIgnoringASCIICaseWithValidOffset)
{
    auto reference = stringFromUTF8("ABCÉEFGaBcéeFG");
    EXPECT_EQ(static_cast<size_t>(0), reference->findIgnoringASCIICase(stringFromUTF8("ABC").ptr(), 0));
    EXPECT_EQ(static_cast<size_t>(7), reference->findIgnoringASCIICase(stringFromUTF8("ABC").ptr(), 1));
    EXPECT_EQ(static_cast<size_t>(0), reference->findIgnoringASCIICase(stringFromUTF8("ABCÉ").ptr(), 0));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(stringFromUTF8("ABCÉ").ptr(), 1));
    EXPECT_EQ(static_cast<size_t>(7), reference->findIgnoringASCIICase(stringFromUTF8("ABCé").ptr(), 0));
    EXPECT_EQ(static_cast<size_t>(7), reference->findIgnoringASCIICase(stringFromUTF8("ABCé").ptr(), 1));
}

TEST(WTF, StringImplFindIgnoringASCIICaseWithInvalidOffset)
{
    auto reference = stringFromUTF8("ABCÉEFGaBcéeFG");
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(stringFromUTF8("ABC").ptr(), 15));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(stringFromUTF8("ABC").ptr(), 16));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(stringFromUTF8("ABCÉ").ptr(), 17));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(stringFromUTF8("ABCÉ").ptr(), 42));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(stringFromUTF8("ABCÉ").ptr(), std::numeric_limits<unsigned>::max()));
}

TEST(WTF, StringImplFindIgnoringASCIICaseOnNull)
{
    auto reference = stringFromUTF8("ABCÉEFG");
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(StringView { }));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(StringView { }, 0));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(StringView { }, 3));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(StringView { }, 7));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(StringView { }, 8));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(StringView { }, 42));
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(StringView { }, std::numeric_limits<unsigned>::max()));
}

TEST(WTF, StringImplFindIgnoringASCIICaseOnEmpty)
{
    auto reference = stringFromUTF8("ABCÉEFG");
    auto empty = StringImpl::create(""_span);
    EXPECT_EQ(static_cast<size_t>(0), reference->findIgnoringASCIICase(empty.ptr()));
    EXPECT_EQ(static_cast<size_t>(0), reference->findIgnoringASCIICase(empty.ptr(), 0));
    EXPECT_EQ(static_cast<size_t>(3), reference->findIgnoringASCIICase(empty.ptr(), 3));
    EXPECT_EQ(static_cast<size_t>(7), reference->findIgnoringASCIICase(empty.ptr(), 7));
    EXPECT_EQ(static_cast<size_t>(7), reference->findIgnoringASCIICase(empty.ptr(), 8));
    EXPECT_EQ(static_cast<size_t>(7), reference->findIgnoringASCIICase(empty.ptr(), 42));
    EXPECT_EQ(static_cast<size_t>(7), reference->findIgnoringASCIICase(empty.ptr(), std::numeric_limits<unsigned>::max()));
}

TEST(WTF, StringImplFindIgnoringASCIICaseWithPatternLongerThanReference)
{
    auto reference = stringFromUTF8("ABCÉEFG");
    auto pattern = stringFromUTF8("XABCÉEFG");
    EXPECT_EQ(static_cast<size_t>(WTF::notFound), reference->findIgnoringASCIICase(pattern.ptr()));
    EXPECT_EQ(static_cast<size_t>(1), pattern->findIgnoringASCIICase(reference.ptr()));
}

TEST(WTF, StringImplStartsWithIgnoringASCIICaseBasic)
{
    auto reference = stringFromUTF8("aBcéX");
    auto referenceEquivalent = stringFromUTF8("AbCéx");

    // Identity.
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(reference.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*reference.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(referenceEquivalent.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*referenceEquivalent.ptr()));
    ASSERT_TRUE(referenceEquivalent->startsWithIgnoringASCIICase(reference.ptr()));
    ASSERT_TRUE(referenceEquivalent->startsWithIgnoringASCIICase(*reference.ptr()));
    ASSERT_TRUE(referenceEquivalent->startsWithIgnoringASCIICase(referenceEquivalent.ptr()));
    ASSERT_TRUE(referenceEquivalent->startsWithIgnoringASCIICase(*referenceEquivalent.ptr()));

    // Proper prefixes.
    auto aLower = StringImpl::create("a"_s);
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(aLower.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*aLower.ptr()));
    auto aUpper = StringImpl::create("A"_s);
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(aUpper.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*aUpper.ptr()));

    auto abcLower = StringImpl::create("abc"_s);
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(abcLower.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*abcLower.ptr()));
    auto abcUpper = StringImpl::create("ABC"_s);
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(abcUpper.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*abcUpper.ptr()));

    auto abcAccentLower = stringFromUTF8("abcé");
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(abcAccentLower.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*abcAccentLower.ptr()));
    auto abcAccentUpper = stringFromUTF8("ABCé");
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(abcAccentUpper.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*abcAccentUpper.ptr()));

    // Negative cases.
    auto differentFirstChar = stringFromUTF8("bBcéX");
    auto differentFirstCharProperPrefix = stringFromUTF8("CBcé");
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(differentFirstChar.ptr()));
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(*differentFirstChar.ptr()));
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(differentFirstCharProperPrefix.ptr()));
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(*differentFirstCharProperPrefix.ptr()));

    auto uppercaseAccent = stringFromUTF8("aBcÉX");
    auto uppercaseAccentProperPrefix = stringFromUTF8("aBcÉX");
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(uppercaseAccent.ptr()));
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(*uppercaseAccent.ptr()));
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(uppercaseAccentProperPrefix.ptr()));
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(*uppercaseAccentProperPrefix.ptr()));
}

TEST(WTF, StringImplStartsWithIgnoringASCIICaseWithNull)
{
    auto reference = StringImpl::create("aBcDeFG"_s);
    ASSERT_FALSE(reference->startsWithIgnoringASCIICase(StringView { }));

    auto empty = StringImpl::create(""_span);
    ASSERT_FALSE(empty->startsWithIgnoringASCIICase(StringView { }));
}

TEST(WTF, StringImplStartsWithIgnoringASCIICaseWithEmpty)
{
    auto reference = StringImpl::create("aBcDeFG"_s);
    auto empty = StringImpl::create(""_span);
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(empty.ptr()));
    ASSERT_TRUE(reference->startsWithIgnoringASCIICase(*empty.ptr()));
    ASSERT_TRUE(empty->startsWithIgnoringASCIICase(empty.ptr()));
    ASSERT_TRUE(empty->startsWithIgnoringASCIICase(*empty.ptr()));
    ASSERT_FALSE(empty->startsWithIgnoringASCIICase(reference.ptr()));
    ASSERT_FALSE(empty->startsWithIgnoringASCIICase(*reference.ptr()));
}

TEST(WTF, StartsWithLettersIgnoringASCIICase)
{
    String string("Test tEST"_s);
    ASSERT_TRUE(startsWithLettersIgnoringASCIICase(string, "test t"_s));
    ASSERT_TRUE(startsWithLettersIgnoringASCIICase(string, "test te"_s));
    ASSERT_TRUE(startsWithLettersIgnoringASCIICase(string, "test test"_s));
    ASSERT_FALSE(startsWithLettersIgnoringASCIICase(string, "test tex"_s));

    ASSERT_TRUE(startsWithLettersIgnoringASCIICase(string, ""_s));
    ASSERT_TRUE(startsWithLettersIgnoringASCIICase(emptyString(), ""_s));

    ASSERT_FALSE(startsWithLettersIgnoringASCIICase(String(), "t"_s));
    ASSERT_FALSE(startsWithLettersIgnoringASCIICase(String(), ""_s));
}

TEST(WTF, StringImplEndsWithIgnoringASCIICaseBasic)
{
    auto reference = stringFromUTF8("XÉCbA");
    auto referenceEquivalent = stringFromUTF8("xÉcBa");

    // Identity.
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(reference.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*reference.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(referenceEquivalent.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*referenceEquivalent.ptr()));
    ASSERT_TRUE(referenceEquivalent->endsWithIgnoringASCIICase(reference.ptr()));
    ASSERT_TRUE(referenceEquivalent->endsWithIgnoringASCIICase(*reference.ptr()));
    ASSERT_TRUE(referenceEquivalent->endsWithIgnoringASCIICase(referenceEquivalent.ptr()));
    ASSERT_TRUE(referenceEquivalent->endsWithIgnoringASCIICase(*referenceEquivalent.ptr()));

    // Proper suffixes.
    auto aLower = StringImpl::create("a"_s);
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(aLower.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*aLower.ptr()));
    auto aUpper = StringImpl::create("a"_s);
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(aUpper.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*aUpper.ptr()));

    auto abcLower = StringImpl::create("cba"_s);
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(abcLower.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*abcLower.ptr()));
    auto abcUpper = StringImpl::create("CBA"_s);
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(abcUpper.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*abcUpper.ptr()));

    auto abcAccentLower = stringFromUTF8("Écba");
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(abcAccentLower.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*abcAccentLower.ptr()));
    auto abcAccentUpper = stringFromUTF8("ÉCBA");
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(abcAccentUpper.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*abcAccentUpper.ptr()));

    // Negative cases.
    auto differentLastChar = stringFromUTF8("XÉCbB");
    auto differentLastCharProperSuffix = stringFromUTF8("ÉCbb");
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(differentLastChar.ptr()));
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(*differentLastChar.ptr()));
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(differentLastCharProperSuffix.ptr()));
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(*differentLastCharProperSuffix.ptr()));

    auto lowercaseAccent = stringFromUTF8("aBcéX");
    auto loweraseAccentProperSuffix = stringFromUTF8("aBcéX");
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(lowercaseAccent.ptr()));
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(*lowercaseAccent.ptr()));
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(loweraseAccentProperSuffix.ptr()));
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(*loweraseAccentProperSuffix.ptr()));
}

TEST(WTF, StringImplEndsWithIgnoringASCIICaseWithNull)
{
    auto reference = StringImpl::create("aBcDeFG"_s);
    ASSERT_FALSE(reference->endsWithIgnoringASCIICase(StringView { }));

    auto empty = StringImpl::create(""_span);
    ASSERT_FALSE(empty->endsWithIgnoringASCIICase(StringView { }));
}

TEST(WTF, StringImplEndsWithIgnoringASCIICaseWithEmpty)
{
    auto reference = StringImpl::create("aBcDeFG"_s);
    auto empty = StringImpl::create(""_span);
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(empty.ptr()));
    ASSERT_TRUE(reference->endsWithIgnoringASCIICase(*empty.ptr()));
    ASSERT_TRUE(empty->endsWithIgnoringASCIICase(empty.ptr()));
    ASSERT_TRUE(empty->endsWithIgnoringASCIICase(*empty.ptr()));
    ASSERT_FALSE(empty->endsWithIgnoringASCIICase(reference.ptr()));
    ASSERT_FALSE(empty->endsWithIgnoringASCIICase(*reference.ptr()));
}

TEST(WTF, StringImplCreateNullSymbol)
{
    auto reference = SymbolImpl::createNullSymbol();
    ASSERT_TRUE(reference->isSymbol());
    ASSERT_FALSE(reference->isPrivate());
    ASSERT_TRUE(reference->isNullSymbol());
    ASSERT_FALSE(reference->isAtom());
    ASSERT_EQ(0u, reference->length());
    ASSERT_TRUE(equal(reference.ptr(), ""));
}

TEST(WTF, StringImplCreateSymbol)
{
    auto original = stringFromUTF8("original");
    auto reference = SymbolImpl::create(original);
    ASSERT_TRUE(reference->isSymbol());
    ASSERT_FALSE(reference->isPrivate());
    ASSERT_FALSE(reference->isNullSymbol());
    ASSERT_FALSE(reference->isAtom());
    ASSERT_FALSE(original->isSymbol());
    ASSERT_FALSE(original->isAtom());
    ASSERT_EQ(original->length(), reference->length());
    ASSERT_TRUE(equal(reference.ptr(), "original"));

    auto empty = stringFromUTF8("");
    auto emptyReference = SymbolImpl::create(empty);
    ASSERT_TRUE(emptyReference->isSymbol());
    ASSERT_FALSE(emptyReference->isPrivate());
    ASSERT_FALSE(emptyReference->isNullSymbol());
    ASSERT_FALSE(emptyReference->isAtom());
    ASSERT_FALSE(empty->isSymbol());
    ASSERT_TRUE(empty->isAtom());
    ASSERT_EQ(empty->length(), emptyReference->length());
    ASSERT_TRUE(equal(emptyReference.ptr(), ""));
}

TEST(WTF, StringImplCreatePrivateSymbol)
{
    auto original = stringFromUTF8("original");
    auto reference = PrivateSymbolImpl::create(original);
    ASSERT_TRUE(reference->isSymbol());
    ASSERT_TRUE(reference->isPrivate());
    ASSERT_FALSE(reference->isNullSymbol());
    ASSERT_FALSE(reference->isAtom());
    ASSERT_FALSE(original->isSymbol());
    ASSERT_FALSE(original->isAtom());
    ASSERT_EQ(original->length(), reference->length());
    ASSERT_TRUE(equal(reference.ptr(), "original"));

    auto empty = stringFromUTF8("");
    auto emptyReference = PrivateSymbolImpl::create(empty);
    ASSERT_TRUE(emptyReference->isSymbol());
    ASSERT_TRUE(emptyReference->isPrivate());
    ASSERT_FALSE(emptyReference->isNullSymbol());
    ASSERT_FALSE(emptyReference->isAtom());
    ASSERT_FALSE(empty->isSymbol());
    ASSERT_TRUE(empty->isAtom());
    ASSERT_EQ(empty->length(), emptyReference->length());
    ASSERT_TRUE(equal(emptyReference.ptr(), ""));
}

TEST(WTF, StringImplSymbolToAtomString)
{
    auto original = stringFromUTF8("original");
    auto reference = SymbolImpl::create(original);
    ASSERT_TRUE(reference->isSymbol());
    ASSERT_FALSE(reference->isPrivate());
    ASSERT_FALSE(reference->isAtom());

    auto result = AtomStringImpl::lookUp(reference.ptr());
    ASSERT_FALSE(result);

    auto atomic = AtomStringImpl::add(reference.ptr());
    ASSERT_TRUE(atomic->isAtom());
    ASSERT_FALSE(atomic->isSymbol());
    ASSERT_TRUE(reference->isSymbol());
    ASSERT_FALSE(reference->isAtom());

    auto result2 = AtomStringImpl::lookUp(reference.ptr());
    ASSERT_TRUE(result2);
}

TEST(WTF, StringImplNullSymbolToAtomString)
{
    auto reference = SymbolImpl::createNullSymbol();
    ASSERT_TRUE(reference->isSymbol());
    ASSERT_FALSE(reference->isPrivate());
    ASSERT_FALSE(reference->isAtom());

    // Because the substring of the reference is the empty string which is already interned.
    auto result = AtomStringImpl::lookUp(reference.ptr());
    ASSERT_TRUE(result);

    auto atomic = AtomStringImpl::add(reference.ptr());
    ASSERT_TRUE(atomic->isAtom());
    ASSERT_FALSE(atomic->isSymbol());
    ASSERT_TRUE(reference->isSymbol());
    ASSERT_FALSE(reference->isAtom());
    ASSERT_EQ(atomic.get(), StringImpl::empty());

    auto result2 = AtomStringImpl::lookUp(reference.ptr());
    ASSERT_TRUE(result2);
}

static StringImpl::StaticStringImpl staticString {"Cocoa"};

TEST(WTF, StringImplStaticToAtomString)
{
    StringImpl& original = staticString;
    ASSERT_FALSE(original.isSymbol());
    ASSERT_FALSE(original.isAtom());
    ASSERT_TRUE(original.isStatic());

    auto result = AtomStringImpl::lookUp(&original);
    ASSERT_FALSE(result);

    auto atomic = AtomStringImpl::add(&original);
    ASSERT_TRUE(atomic->isAtom());
    ASSERT_FALSE(atomic->isSymbol());
#if USE(BUN_JSC_ADDITIONS)
    // Bun: the atom of a static string lives as long as the atom table, and no thread counts it. Upstream's can die.
    ASSERT_TRUE(atomic->isStatic());
    ASSERT_NE(atomic.get(), &original);
#else
    ASSERT_FALSE(atomic->isStatic());
#endif
    ASSERT_FALSE(original.isSymbol());
    ASSERT_FALSE(original.isAtom());
    ASSERT_TRUE(original.isStatic());

    ASSERT_TRUE(atomic->is8Bit());
    ASSERT_EQ(atomic->span8().data(), original.span8().data());

    auto result2 = AtomStringImpl::lookUp(&original);
    ASSERT_TRUE(result2);
    ASSERT_EQ(atomic, result2);
}

TEST(WTF, StringImplConstexprHasher)
{
    ASSERT_EQ(stringFromUTF8("")->hash(), StringHasher::computeLiteralHashAndMaskTop8Bits(""));
    ASSERT_EQ(stringFromUTF8("A")->hash(), StringHasher::computeLiteralHashAndMaskTop8Bits("A"));
    ASSERT_EQ(stringFromUTF8("AA")->hash(), StringHasher::computeLiteralHashAndMaskTop8Bits("AA"));
    ASSERT_EQ(stringFromUTF8("Cocoa")->hash(), StringHasher::computeLiteralHashAndMaskTop8Bits("Cocoa"));
    ASSERT_EQ(stringFromUTF8("Cappuccino")->hash(), StringHasher::computeLiteralHashAndMaskTop8Bits("Cappuccino"));
}

TEST(WTF, StringImplEmpty)
{
    ASSERT_FALSE(StringImpl::empty()->length());
}

static const String& neverDestroyedString()
{
    static NeverDestroyed<String> str(MAKE_STATIC_STRING_IMPL("NeverDestroyedString"));
    return str;
};

static const String& getNeverDestroyedStringAtStackDepth(int i)
{
    if (--i)
        return getNeverDestroyedStringAtStackDepth(i);
    return neverDestroyedString();
};

enum class StaticStringImplTestSet {
    StaticallyAllocatedImpl,
    DynamicallyAllocatedImpl
};

static void doStaticStringImplTests(StaticStringImplTestSet testSet, String& hello, String& world, String& longer, String& hello2)
{
    ASSERT_EQ(strlen("hello"), hello.length());
    ASSERT_EQ(strlen("world"), world.length());
    ASSERT_EQ(strlen("longer"), longer.length());
    ASSERT_EQ(strlen("hello"), hello2.length());

    ASSERT_TRUE(equal(hello, "hello"_s));
    ASSERT_TRUE(equal(world, "world"_s));
    ASSERT_TRUE(equal(longer, "longer"_s));
    ASSERT_TRUE(equal(hello2, "hello"_s));

    // Each StaticStringImpl* returned by MAKE_STATIC_STRING_IMPL should be unique.
    ASSERT_NE(hello.impl(), hello2.impl());

    if (testSet == StaticStringImplTestSet::StaticallyAllocatedImpl) {
        // Test that MAKE_STATIC_STRING_IMPL isn't allocating a StaticStringImpl on the stack.
        const String& str1 = getNeverDestroyedStringAtStackDepth(10);
        ASSERT_EQ(strlen("NeverDestroyedString"), str1.length());
        ASSERT_TRUE(equal(str1, "NeverDestroyedString"_s));

        const String& str2 = getNeverDestroyedStringAtStackDepth(20);
        ASSERT_EQ(strlen("NeverDestroyedString"), str2.length());
        ASSERT_TRUE(equal(str2, "NeverDestroyedString"_s));

        ASSERT_TRUE(equal(str1, str2));
        ASSERT_EQ(&str1, &str2);
        ASSERT_EQ(str1.impl(), str2.impl());
    }

    // Test that the StaticStringImpl's hash has already been set.
    // We're relying on an ASSERT in setHash() to detect that the hash hasn't
    // already been set. If the hash has already been set, the hash() method
    // will not call setHash().
    ASSERT_EQ(hello.hash(), 14060208U);
}

TEST(WTF, StaticStringImpl)
{
    // Construct using MAKE_STATIC_STRING_IMPL.
    String hello(MAKE_STATIC_STRING_IMPL("hello"));
    String world(MAKE_STATIC_STRING_IMPL("world"));
    String longer(MAKE_STATIC_STRING_IMPL("longer"));
    String hello2(MAKE_STATIC_STRING_IMPL("hello"));

    doStaticStringImplTests(StaticStringImplTestSet::StaticallyAllocatedImpl, hello, world, longer, hello2);
}

TEST(WTF, DynamicStaticStringImpl)
{
    // Construct using MAKE_STATIC_STRING_IMPL.
    String hello = StringImpl::createStaticStringImpl("hello"_span);
    String world = StringImpl::createStaticStringImpl("world"_span);
    String longer = StringImpl::createStaticStringImpl("longer"_span);
    String hello2 = StringImpl::createStaticStringImpl("hello"_span);

    doStaticStringImplTests(StaticStringImplTestSet::DynamicallyAllocatedImpl, hello, world, longer, hello2);
}

static SymbolImpl::StaticSymbolImpl staticSymbol {"Cocoa"};
static SymbolImpl::StaticSymbolImpl staticPrivateSymbol {"Cocoa", SymbolImpl::s_flagIsPrivate };

TEST(WTF, StaticSymbolImpl)
{
    auto& symbol = static_cast<SymbolImpl&>(staticSymbol);
    ASSERT_TRUE(symbol.isSymbol());
    ASSERT_FALSE(symbol.isPrivate());
}

TEST(WTF, StaticPrivateSymbolImpl)
{
    auto& symbol = static_cast<SymbolImpl&>(staticPrivateSymbol);
    ASSERT_TRUE(symbol.isSymbol());
    ASSERT_TRUE(symbol.isPrivate());
}

TEST(WTF, ExternalStringImplCreate8bit)
{
    constexpr char buffer[] = "hello";
    constexpr size_t bufferStringLength = sizeof(buffer) - 1;
    bool freeFunctionCalled = false;

    {
        auto external = ExternalStringImpl::create({ byteCast<Latin1Character>(&buffer[0]), bufferStringLength }, nullptr, [&freeFunctionCalled](void*, void* buffer, unsigned bufferSize) mutable { // Bun: upstream has no context argument, and passes the string to the function.
            freeFunctionCalled = true;
        });

        ASSERT_TRUE(external->isExternal());
        ASSERT_TRUE(external->is8Bit());
        ASSERT_FALSE(external->isSymbol());
        ASSERT_FALSE(external->isAtom());
        ASSERT_EQ(external->length(), bufferStringLength);
        ASSERT_EQ(byteCast<char>(external->span8().data()), buffer);
    }

    ASSERT_TRUE(freeFunctionCalled);
}

TEST(WTF, ExternalStringImplCreate16bit)
{
    constexpr char16_t buffer[] = { L'h', L'e', L'l', L'l', L'o', L'\0' };
    constexpr size_t bufferStringLength = (sizeof(buffer) - 1) / sizeof(char16_t);
    bool freeFunctionCalled = false;

    {
        auto external = ExternalStringImpl::create({ buffer, bufferStringLength }, nullptr, [&freeFunctionCalled](void*, void* buffer, unsigned bufferSize) mutable { // Bun: upstream has no context argument, and passes the string to the function.
            freeFunctionCalled = true;
        });

        ASSERT_TRUE(external->isExternal());
        ASSERT_FALSE(external->is8Bit());
        ASSERT_FALSE(external->isSymbol());
        ASSERT_FALSE(external->isAtom());
        ASSERT_EQ(external->length(), bufferStringLength);
        ASSERT_EQ(external->span16().data(), buffer);
    }

    ASSERT_TRUE(freeFunctionCalled);
}

TEST(WTF, StringImplNotExternal)
{
    auto notExternal = stringFromUTF8("hello");
    ASSERT_FALSE(notExternal->isExternal());
}


TEST(WTF, ExternalStringAtom)
{
    constexpr char buffer[] = "hello";
    constexpr size_t bufferStringLength = sizeof(buffer) - 1;
    bool freeFunctionCalled = false;

    {
        auto external = ExternalStringImpl::create(byteCast<Latin1Character>(std::span { buffer, bufferStringLength }), nullptr, [&freeFunctionCalled](void*, void* buffer, unsigned bufferSize) mutable { // Bun: upstream has no context argument, and passes the string to the function.
            freeFunctionCalled = true;
        });    

        ASSERT_TRUE(external->isExternal());
        ASSERT_FALSE(external->isAtom());
        ASSERT_FALSE(external->isSymbol());
        ASSERT_TRUE(external->is8Bit());
        ASSERT_EQ(external->length(), bufferStringLength);
        ASSERT_EQ(byteCast<char>(external->span8().data()), buffer);

        auto result = AtomStringImpl::lookUp(external.ptr());
        ASSERT_FALSE(result);

        auto atomic = AtomStringImpl::add(external.ptr());
        // Bun: upstream makes the external string the atom. Here an atom owns its characters (AtomStringImpl::ownsCharacters()).
        ASSERT_FALSE(atomic->isExternal());
        ASSERT_FALSE(external->isAtom());
        ASSERT_TRUE(atomic->isAtom());
        ASSERT_FALSE(atomic->isSymbol());
        ASSERT_TRUE(atomic->is8Bit());
        ASSERT_EQ(atomic->length(), external->length());
        // Bun: upstream expects the characters of the external string.
        ASSERT_NE(atomic->span8().data(), external->span8().data());

        auto result2 = AtomStringImpl::lookUp(external.ptr());
        ASSERT_TRUE(result2);
        ASSERT_EQ(atomic, result2);
    }

    ASSERT_TRUE(freeFunctionCalled);
}

TEST(WTF, ExternalStringToSymbol)
{
    static constexpr ASCIILiteral buffer = "hello"_s;
    bool freeFunctionCalled = false;

    {
        auto external = ExternalStringImpl::create(buffer.span8(), nullptr, [&freeFunctionCalled](void*, void* buffer, unsigned bufferSize) mutable { // Bun: upstream has no context argument, and passes the string to the function.
            freeFunctionCalled = true;
        });

        ASSERT_TRUE(external->isExternal());
        ASSERT_FALSE(external->isSymbol());
        ASSERT_FALSE(external->isAtom());

        auto symbol = SymbolImpl::create(external);
        ASSERT_FALSE(symbol->isExternal());
        ASSERT_TRUE(symbol->isSymbol());
        ASSERT_FALSE(symbol->isAtom());
        ASSERT_FALSE(symbol->isPrivate());
        ASSERT_FALSE(symbol->isNullSymbol());
        ASSERT_EQ(external->length(), symbol->length());
        ASSERT_TRUE(equal(symbol.ptr(), buffer.span8()));
    }

    ASSERT_TRUE(freeFunctionCalled);
}

TEST(WTF, CreateSubstringSharingImpl)
{
    auto base = String::fromUTF8("日本語 Hello World This is a bit longer text than tested");
    ASSERT_FALSE(base.impl()->is8Bit());
    auto small8Bit = StringImpl::createSubstringSharingImpl(*base.impl(), 10, 2);
    ASSERT_TRUE(equal(small8Bit.ptr(), "Wo"));
    ASSERT_TRUE(small8Bit->is8Bit());
    auto small16Bit = StringImpl::createSubstringSharingImpl(*base.impl(), 0, 3);
    ASSERT_TRUE(!small16Bit->is8Bit());
    ASSERT_TRUE(equal(small16Bit.ptr(), String::fromUTF8("日本語").impl()));
}

TEST(WTF, StringImplCodePointAtASCII)
{
    auto string = StringImpl::create("Hello"_s);
    ASSERT_EQ(string->codePointAt(0), static_cast<char32_t>('H'));
    ASSERT_EQ(string->codePointAt(4), static_cast<char32_t>('o'));
}

TEST(WTF, StringImplCodePointAtBMP)
{
    // U+00E9 (LATIN SMALL LETTER E WITH ACUTE) - single 16-bit code unit.
    auto string = String::fromUTF8("caf\xC3\xA9");
    ASSERT_FALSE(string.impl()->is8Bit());
    ASSERT_EQ(string.impl()->codePointAt(0), static_cast<char32_t>('c'));
    ASSERT_EQ(string.impl()->codePointAt(3), 0x00E9u);
}

TEST(WTF, StringImplCodePointAtSupplementary)
{
    // U+1F600 (GRINNING FACE) is encoded as a surrogate pair: D83D DE00.
    auto string = String::fromUTF8("A\xF0\x9F\x98\x80Z");
    ASSERT_FALSE(string.impl()->is8Bit());
    ASSERT_EQ(string.impl()->length(), 4u); // 'A' + surrogate pair + 'Z'
    ASSERT_EQ(string.impl()->codePointAt(0), static_cast<char32_t>('A'));
    ASSERT_EQ(string.impl()->codePointAt(1), 0x1F600u);
    ASSERT_EQ(string.impl()->codePointAt(3), static_cast<char32_t>('Z'));
}

TEST(WTF, StringImplCodePointAtLoneSurrogate)
{
    // Construct a string with lone surrogates directly via 16-bit code units.
    std::array<char16_t, 5> data { 0xD800, u'A', 0xDC00, u'B', 0xD83D };
    auto string = StringImpl::create(std::span<const char16_t> { data });
    ASSERT_EQ(string->length(), 5u);

    // Lone lead surrogate at index 0 (not followed by a trail).
    ASSERT_EQ(string->codePointAt(0), 0xD800u);

    // Regular character.
    ASSERT_EQ(string->codePointAt(1), static_cast<char32_t>('A'));

    // Lone trail surrogate at index 2 (not preceded by a lead in terms of this API).
    ASSERT_EQ(string->codePointAt(2), 0xDC00u);

    // Regular character.
    ASSERT_EQ(string->codePointAt(3), static_cast<char32_t>('B'));

    // Lone lead surrogate at end of string.
    ASSERT_EQ(string->codePointAt(4), 0xD83Du);
}

TEST(WTF, StringImplCodePointAtNUL)
{
    // Ensure actual NUL character is distinguishable from lone surrogates.
    std::array<char16_t, 2> data { 0x0000, 0xD800 };
    auto string = StringImpl::create(std::span<const char16_t> { data });
    ASSERT_EQ(string->codePointAt(0), 0u);
    ASSERT_EQ(string->codePointAt(1), 0xD800u);
}

TEST(WTF, StringImplCreateWithHash)
{
    auto characters = "typed key"_s.span8();
    unsigned hash = StringHasher::computeHashAndMaskTop8Bits(characters);

    auto hashedString = StringImpl::create(characters, hash);
    ASSERT_TRUE(hashedString->hasHash());
    ASSERT_EQ(hash, hashedString->existingHash());
    ASSERT_NE(characters.data(), hashedString->span8().data());

    auto plainString = StringImpl::create(characters);
    ASSERT_FALSE(plainString->hasHash());
    ASSERT_EQ(hash, plainString->hash());
    ASSERT_TRUE(plainString->hasHash());
    ASSERT_TRUE(equal(hashedString.get(), plainString.get()));

    auto hashedAtom = AtomStringImpl::add(hashedString.ptr());
    auto plainAtom = AtomStringImpl::add(plainString.ptr());
    ASSERT_EQ(hashedAtom.get(), plainAtom.get());
}

TEST(WTF, StringImplCreateWithHashEmpty)
{
    std::span<const Latin1Character> characters;
    auto string = StringImpl::create(characters, StringHasher::computeHashAndMaskTop8Bits(characters));
    ASSERT_EQ(StringImpl::empty(), string.ptr());
}

TEST(WTF, StringImplAdoptWithBackgroundPrefault)
{
    constexpr size_t size = 4 * MB;
    Vector<Latin1Character, 0, CrashOnOverflow, 16, StringImplMallocWithBackgroundPrefault> buffer;
    buffer.grow(size);
    for (size_t i = 0; i < size; ++i)
        buffer[i] = 'a' + i % 26;

    auto string = StringImpl::adopt(WTF::move(buffer));
    ASSERT_EQ(string->length(), size);
    ASSERT_TRUE(string->is8Bit());
    for (size_t i = 0; i < size; ++i)
        ASSERT_EQ(string->span8()[i], 'a' + i % 26);
}

TEST(WTF, StringImplMallocWithBackgroundPrefaultGrowAndShrink)
{
    for (unsigned iteration = 0; iteration < 32; ++iteration) {
        constexpr size_t size = 4 * MB;
        Vector<char16_t, 0, CrashOnOverflow, 16, StringImplMallocWithBackgroundPrefault> buffer;
        buffer.grow(size / 2);
        buffer[0] = 'x';
        buffer.grow(size);
        buffer.shrink(iteration + 1);
        if (iteration % 2)
            buffer.shrinkToFit();
        ASSERT_EQ(buffer[0], 'x');
    }
}

TEST(WTF, StringImplStateSnapshot)
{
    auto string = StringImpl::create("StringImplStateSnapshot"_s);
    auto initialState = string->state<MemoryOrder::Acquire>();
    EXPECT_TRUE(initialState.hasOneRef());
    EXPECT_EQ(initialState.refCountValue(), 1u);
    EXPECT_FALSE(initialState.isStatic());
    EXPECT_TRUE(initialState.is8Bit());
    EXPECT_FALSE(initialState.isAtom());
    EXPECT_FALSE(initialState.isSymbol());
    EXPECT_FALSE(initialState.hasHash());
    EXPECT_FALSE(initialState.didReportCost());
    EXPECT_EQ(initialState.bufferOwnership(), StringImpl::BufferInternal);

    {
        Ref secondRef = string;
        auto sharedState = string->state<MemoryOrder::Relaxed>();
        EXPECT_FALSE(sharedState.hasOneRef());
        EXPECT_EQ(sharedState.refCountValue(), 2u);
    }

    unsigned computedHash = string->hash();
    size_t reportedCost = string->cost();
    EXPECT_EQ(reportedCost, string->length());
    EXPECT_EQ(string->cost(), 0u);

    auto afterState = string->state<MemoryOrder::Acquire>();
    EXPECT_TRUE(afterState.hasOneRef());
    EXPECT_TRUE(afterState.hasHash());
    EXPECT_EQ(afterState.rawHash(), computedHash);
    EXPECT_TRUE(afterState.didReportCost());

    auto staticString = StringImpl::createStaticStringImpl("StaticStringStateTest"_span);
    auto staticState = staticString->state<MemoryOrder::Relaxed>();
    EXPECT_TRUE(staticState.isStatic());
    EXPECT_TRUE(staticState.hasHash());
    EXPECT_TRUE(staticState.didReportCost());
    EXPECT_EQ(staticString->cost(), 0u);
}

TEST(WTF, StringImplConcurrentStateUpdates)
{
    constexpr unsigned threadCount = 4;
    constexpr unsigned iterationCount = 1000;

    for (unsigned iteration = 0; iteration < iterationCount; ++iteration) {
        auto string = StringImpl::create("ConcurrentStateUpdateString"_s);
        unsigned expectedHash = string->concurrentHash();
        std::latch start { threadCount + 1 };
        Atomic<size_t> totalCost { 0 };
        Atomic<unsigned> hashMismatch { 0 };

        Vector<Ref<Thread>> threads(ReserveCapacityTag { }, threadCount);
        for (unsigned i = 0; i < threadCount; ++i) {
            threads.append(Thread::create("StringImplConcurrentStateUpdates"_s, [&string, &start, &totalCost, &hashMismatch, expectedHash, i] {
                start.arrive_and_wait();

                switch (i) {
                case 0: {
                    Ref copy = string;
                    if (copy->hash() != expectedHash)
                        hashMismatch.exchangeAdd<MemoryOrder::Relaxed>(1);
                    break;
                }
                case 1:
                    totalCost.exchangeAdd<MemoryOrder::Relaxed>(string->cost());
                    break;
                case 2:
                    if (string->hash() != expectedHash)
                        hashMismatch.exchangeAdd<MemoryOrder::Relaxed>(1);
                    totalCost.exchangeAdd<MemoryOrder::Relaxed>(string->cost());
                    break;
                default: {
                    Ref copy1 = string;
                    Ref copy2 = string;
                    break;
                }
                }
            }));
        }

        start.arrive_and_wait();

        for (auto& thread : threads)
            thread->waitForCompletion();

        EXPECT_EQ(hashMismatch.load<MemoryOrder::Relaxed>(), 0u);
        EXPECT_EQ(totalCost.load<MemoryOrder::Relaxed>(), string->length());
        EXPECT_TRUE(string->hasOneRef());
        EXPECT_EQ(string->existingHash(), expectedHash);
    }
}

TEST(WTF, StringImplConcurrentSubstringBaseCostAndRef)
{
    constexpr unsigned threadCount = 4;
    constexpr unsigned iterationCount = 500;

    for (unsigned iteration = 0; iteration < iterationCount; ++iteration) {
        auto base = StringImpl::create("0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"_s);
        auto sub = StringImpl::createSubstringSharingImpl(base.get(), 4, 40);
        // Drop direct ref to base so only sub holds the 1 ref to base.
        base = StringImpl::create("x"_s);

        std::latch start { threadCount + 1 };
        Atomic<size_t> totalCost { 0 };

        Vector<Ref<Thread>> threads(ReserveCapacityTag { }, threadCount);
        for (unsigned i = 0; i < threadCount; ++i) {
            threads.append(Thread::create("StringImplConcurrentSubstring"_s, [&sub, &start, &totalCost, i] {
                start.arrive_and_wait();

                if (i % 2)
                    totalCost.exchangeAdd<MemoryOrder::Relaxed>(sub->cost());
                else {
                    auto nested = StringImpl::createSubstringSharingImpl(sub.get(), 2, 32);
                    totalCost.exchangeAdd<MemoryOrder::Relaxed>(nested->cost());
                }
            }));
        }

        start.arrive_and_wait();

        for (auto& thread : threads)
            thread->waitForCompletion();

        EXPECT_EQ(totalCost.load<MemoryOrder::Relaxed>(), 62u);
        EXPECT_TRUE(sub->hasOneRef());
    }
}

TEST(WTF, SymbolRegistryIsSameObjectOnAllThreads)
{
    String key { "SymbolRegistryIsSameObjectOnAllThreads"_s };
    Ref publicSymbol = SymbolRegistry::symbolForKey(*key.impl());
    Ref privateSymbol = SymbolRegistry::privateSymbolForKey(*key.impl());

    EXPECT_NE(publicSymbol.ptr(), privateSymbol.ptr());
    EXPECT_TRUE(publicSymbol->isRegistered());
    EXPECT_FALSE(publicSymbol->isPrivate());
    EXPECT_TRUE(privateSymbol->isRegistered());
    EXPECT_TRUE(privateSymbol->isPrivate());

    RefPtr<RegisteredSymbolImpl> otherThreadPublic;
    RefPtr<RegisteredSymbolImpl> otherThreadPrivate;
    RefPtr<RegisteredSymbolImpl> otherThreadLookUpPublic;
    RefPtr<RegisteredSymbolImpl> otherThreadLookUpPrivate;
    Thread::create("SymbolRegistryIsSameObjectOnAllThreads"_s, [&] {
        String threadKey { "SymbolRegistryIsSameObjectOnAllThreads"_s };
        otherThreadPublic = SymbolRegistry::symbolForKey(*threadKey.impl());
        otherThreadPrivate = SymbolRegistry::privateSymbolForKey(*threadKey.impl());
        otherThreadLookUpPublic = SymbolRegistry::lookUp(*threadKey.impl());
        otherThreadLookUpPrivate = SymbolRegistry::lookUpPrivate(*threadKey.impl());
    })->waitForCompletion();

    EXPECT_EQ(otherThreadPublic.get(), publicSymbol.ptr());
    EXPECT_EQ(otherThreadPrivate.get(), privateSymbol.ptr());
    EXPECT_EQ(otherThreadLookUpPublic.get(), publicSymbol.ptr());
    EXPECT_EQ(otherThreadLookUpPrivate.get(), privateSymbol.ptr());
}

TEST(WTF, SymbolRegistryEmptyKey)
{
    String empty { emptyString() };
    {
        Ref publicEmpty = SymbolRegistry::symbolForKey(*empty.impl());
        Ref privateEmpty = SymbolRegistry::privateSymbolForKey(*empty.impl());
        EXPECT_NE(publicEmpty.ptr(), privateEmpty.ptr());
        EXPECT_EQ(publicEmpty->length(), 0u);
        EXPECT_FALSE(publicEmpty->isNullSymbol());
        EXPECT_TRUE(publicEmpty->isRegistered());
        EXPECT_EQ(SymbolRegistry::lookUp(*empty.impl()).get(), publicEmpty.ptr());
        EXPECT_EQ(SymbolRegistry::lookUpPrivate(*empty.impl()).get(), privateEmpty.ptr());
    }
    EXPECT_FALSE(SymbolRegistry::lookUp(*empty.impl()));
    EXPECT_FALSE(SymbolRegistry::lookUpPrivate(*empty.impl()));
}

TEST(WTF, SymbolRegistryDestroyedOnAnotherThread)
{
    String key { "SymbolRegistryDestroyedOnAnotherThread"_s };
    RefPtr<RegisteredSymbolImpl> symbol = SymbolRegistry::symbolForKey(*key.impl());
    EXPECT_EQ(SymbolRegistry::lookUp(*key.impl()).get(), symbol.get());

    Thread::create("SymbolRegistryDestroyedOnAnotherThread"_s, [symbol = WTF::move(symbol)] mutable {
        symbol = nullptr;
    })->waitForCompletion();
    EXPECT_FALSE(SymbolRegistry::lookUp(*key.impl()));

    Ref newSymbol = SymbolRegistry::symbolForKey(*key.impl());
    EXPECT_EQ(SymbolRegistry::lookUp(*key.impl()).get(), newSymbol.ptr());
}

// Bun: a private registered symbol hashes by the characters of its key (RegisteredSymbolImpl::create()), so the symbol that
// the registry makes for a key after the last one was destroyed hashes as that one did. Upstream numbers every symbol.
TEST(WTF, SymbolRegistryPrivateSymbolHashesByKey)
{
    String key { "SymbolRegistryPrivateSymbolHashesByKey"_s };
    unsigned hash = key.impl()->hash();
    {
        Ref symbol = SymbolRegistry::privateSymbolForKey(*key.impl());
        EXPECT_EQ(symbol->hashForSymbol(), hash);
    }
    EXPECT_FALSE(SymbolRegistry::lookUpPrivate(*key.impl()));

    String equalKey { "SymbolRegistryPrivateSymbolHashesByKey"_s };
    Ref symbol = SymbolRegistry::privateSymbolForKey(*equalKey.impl());
    EXPECT_EQ(symbol->hashForSymbol(), hash);
}

TEST(WTF, SymbolRegistryConcurrentAddAndRemove)
{
    static constexpr std::array literals { "SymbolRegistryConcurrent0"_s, "SymbolRegistryConcurrent1"_s, "SymbolRegistryConcurrent2"_s, "SymbolRegistryConcurrent3"_s, ""_s };
    constexpr unsigned threadCount = 8;
    constexpr unsigned iterationCount = 5000;

    std::atomic<unsigned> failureCount { 0 };
    Vector<Ref<Thread>> threads(ReserveCapacityTag { }, threadCount);
    for (unsigned i = 0; i < threadCount; ++i) {
        threads.append(Thread::create("SymbolRegistryConcurrentAddAndRemove"_s, [&failureCount, i] {
            for (unsigned j = 0; j < iterationCount; ++j) {
                auto literal = literals[(i + j) % literals.size()];
                String key { literal.span8() };

                Ref publicSymbol = SymbolRegistry::symbolForKey(*key.impl());
                Ref privateSymbol = SymbolRegistry::privateSymbolForKey(*key.impl());
                if (publicSymbol.ptr() == privateSymbol.ptr())
                    ++failureCount;
                if (SymbolRegistry::symbolForKey(*key.impl()).ptr() != publicSymbol.ptr())
                    ++failureCount;
                if (SymbolRegistry::privateSymbolForKey(*key.impl()).ptr() != privateSymbol.ptr())
                    ++failureCount;
                if (SymbolRegistry::lookUp(*key.impl()).get() != publicSymbol.ptr())
                    ++failureCount;
                if (SymbolRegistry::lookUpPrivate(*key.impl()).get() != privateSymbol.ptr())
                    ++failureCount;
            }
        }));
    }
    for (auto& thread : threads)
        thread->waitForCompletion();

    EXPECT_EQ(failureCount.load(), 0u);

    for (auto literal : literals) {
        String key { literal.span8() };
        EXPECT_FALSE(SymbolRegistry::lookUp(*key.impl()));
        EXPECT_FALSE(SymbolRegistry::lookUpPrivate(*key.impl()));
    }
}

static StringImpl::StaticStringImpl staticStringThatThreadsShare { "StringImplStaticStringIsNotCounted" };

// Bun: ref(), tryRef() and deref() return at once for a static string. Every thread uses the same static strings, and
// a count that moved would be a write to memory that all of them read.
TEST(WTF, StringImplStaticStringIsNotCounted)
{
    Ref madeStaticAtRunTime = StringImpl::createStaticStringImpl("StringImplStaticStringIsNotCounted, made at run time"_span);
    const std::array<StringImpl*, 4> strings {
        &static_cast<StringImpl&>(staticStringThatThreadsShare),
        madeStaticAtRunTime.ptr(),
        StringImpl::empty(),
        WTF::AtomStrings::lengthAtom().impl(),
    };
    // The count and the static flag, as they are in the state word.
    auto countOf = [](const StringImpl* string) {
        return string->state<MemoryOrder::Relaxed>().refCount;
    };
    std::array<uint32_t, 4> countsBefore;
    for (size_t i = 0; i < strings.size(); ++i) {
        ASSERT_TRUE(strings[i]->isStatic());
        countsBefore[i] = countOf(strings[i]);
    }

    constexpr unsigned threadCount = 4;
    constexpr unsigned referencesPerThread = 1000;
    std::latch allThreadsHoldTheirReferences { threadCount };
    std::latch threadsMayDropTheirReferences { 1 };
    std::atomic<unsigned> refusedCount { 0 };
    Vector<Ref<Thread>> threads(ReserveCapacityTag { }, threadCount);
    for (unsigned i = 0; i < threadCount; ++i) {
        threads.append(Thread::create("StringImplStaticStringIsNotCounted"_s, [&] {
            for (auto* string : strings) {
                for (unsigned reference = 0; reference < referencesPerThread; ++reference) {
                    if (reference % 2)
                        string->ref();
                    else if (!string->tryRef())
                        ++refusedCount;
                }
            }
            allThreadsHoldTheirReferences.count_down();
            threadsMayDropTheirReferences.wait();
            for (auto* string : strings) {
                for (unsigned reference = 0; reference < referencesPerThread; ++reference)
                    string->deref();
            }
        }));
    }

    allThreadsHoldTheirReferences.wait();
    for (size_t i = 0; i < strings.size(); ++i)
        EXPECT_EQ(countOf(strings[i]), countsBefore[i]);
    threadsMayDropTheirReferences.count_down();
    for (auto& thread : threads)
        thread->waitForCompletion();

    EXPECT_EQ(refusedCount.load(), 0u);
    for (size_t i = 0; i < strings.size(); ++i)
        EXPECT_EQ(countOf(strings[i]), countsBefore[i]);
}

// Bun: the last deref() of a string that is in no table destroys the string without counting the reference down, so
// the count still reads one while the string gives back its characters. A symbol is counted down, as an atom is: those
// are the two kinds of string that a table can hold (StringImpl::derefSlowCase()).
TEST(WTF, StringImplOnlyReferenceIsNotCountedDown)
{
    static constexpr ASCIILiteral characters = "StringImplOnlyReferenceIsNotCountedDown"_s;
    struct Seen {
        StringImpl* string { nullptr };
        StringImpl* symbol { nullptr };
        unsigned callCount { 0 };
        uint32_t countOfString { 0 };
        uint32_t countOfSymbol { 0 };
    };
    // An external string calls its function while it is destroyed, to give back its characters.
    auto createString = [](Seen& seen) {
        Ref<StringImpl> string = ExternalStringImpl::create(characters.span8(), &seen, [](void* context, void*, unsigned) {
            auto& seen = *static_cast<Seen*>(context);
            ++seen.callCount;
            seen.countOfString = seen.string->refCount();
            if (seen.symbol)
                seen.countOfSymbol = seen.symbol->refCount();
        });
        seen.string = string.ptr();
        return string;
    };

    Seen seen;
    {
        Ref string = createString(seen);
        {
            Ref secondReference = string;
        }
        EXPECT_EQ(seen.callCount, 0u);
        EXPECT_TRUE(string->hasOneRef());
    }
    EXPECT_EQ(seen.callCount, 1u);
    EXPECT_EQ(seen.countOfString, 1u);

    Seen seenBelowSymbol;
    {
        RefPtr<StringImpl> string = createString(seenBelowSymbol);
        Ref symbol = SymbolImpl::create(*string);
        seenBelowSymbol.symbol = symbol.ptr();
        // From here on the symbol alone holds the string.
        string = nullptr;
        EXPECT_EQ(seenBelowSymbol.callCount, 0u);
        EXPECT_TRUE(symbol->hasOneRef());
    }
    EXPECT_EQ(seenBelowSymbol.callCount, 1u);
    EXPECT_EQ(seenBelowSymbol.countOfSymbol, 0u);
    EXPECT_EQ(seenBelowSymbol.countOfString, 1u);
}

// Bun: a string that two threads hold can become an atom in place, by the hand of either. From then on the atom table
// gives a reference to it to whoever asks for its text, so the last reference to it is counted down atomically, which
// the last reference to a string that is in no table is not. Here one thread makes the string an atom while the other
// drops a reference. Then the other thread drops the last reference while the first asks the table for the text: what
// the table gives out has to be alive.
TEST(WTF, StringImplSharedStringBecomesAtomWhileOtherHolderDrops)
{
    constexpr unsigned roundCount = 500;
    // The text is long: a thread that asks the table for it compares the characters under the lock of the table, and
    // in nearly every round the other thread drops the last reference during that time.
    Vector<Latin1Character> characters(64 * KB, [](size_t) -> Latin1Character {
        return 'a';
    });
    // What this thread asks the table with. It has its hash, so the table takes its lock at once.
    Ref key = StringImpl::create(characters.span());
    key->hash();

    // For each step that this thread starts, the other thread drops one reference to sharedString. A thread polls for
    // its turn, so that it acts within nanoseconds of the other one.
    std::atomic<unsigned> stepsStarted { 0 };
    std::atomic<unsigned> stepsFinished { 0 };
    StringImpl* sharedString = nullptr;
    bool isLastStep = false;
    auto waitUntil = [](const auto& condition) {
        for (unsigned polls = 0; !condition(); ++polls) {
            if (polls > 100000)
                Thread::yield();
        }
    };
    Ref otherThread = Thread::create("StringImplSharedStringBecomesAtomWhileOtherHolderDrops"_s, [&] {
        for (unsigned step = 1; ; ++step) {
            waitUntil([&] {
                return stepsStarted.load() == step;
            });
            if (isLastStep)
                return;
            sharedString->deref();
            stepsFinished.store(step);
        }
    });
    auto startStep = [&] {
        ++stepsStarted;
    };
    auto waitForStep = [&] {
        waitUntil([&] {
            return stepsFinished.load() == stepsStarted.load();
        });
    };

    unsigned failureCount = 0;
    for (unsigned round = 0; round < roundCount && !failureCount; ++round) {
        RefPtr<StringImpl> string = StringImpl::create(characters.span());
        string->hash();
        // The two references of the other thread.
        string->ref();
        string->ref();
        sharedString = string.get();

        // The other thread drops a reference while this one makes the string an atom.
        startStep();
        RefPtr<AtomStringImpl> atom = AtomStringImpl::add(string.get());
        waitForStep();
        if (atom.get() != string.get() || !string->isAtom() || string->refCount() != 3)
            ++failureCount;
        if (AtomStringImpl::lookUp(key.ptr()).get() != string.get())
            ++failureCount;

        // The other thread drops the last reference while this one asks the table for the text.
        atom = nullptr;
        string = nullptr;
        startStep();
        RefPtr<AtomStringImpl> found = AtomStringImpl::lookUp(key.ptr());
        waitForStep();
        if (found) {
            // The table gave the atom out before its count reached zero, so the atom lives on with this reference.
            if (AtomStringImpl::lookUp(key.ptr()).get() != found.get()) {
                // The table has lost the string, so the string was destroyed, and this is a reference to freed memory.
                ++failureCount;
                static_cast<void>(found.leakRef());
                break;
            }
            if (found.get() != sharedString || !found->hasOneRef())
                ++failureCount;
            found = nullptr;
        }
        if (AtomStringImpl::lookUp(key.ptr()))
            ++failureCount;
    }

    isLastStep = true;
    startStep();
    otherThread->waitForCompletion();
    EXPECT_EQ(failureCount, 0u);
}

} // namespace TestWebKitAPI
