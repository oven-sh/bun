/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"

#if ENABLE(AOT)

#include "AOTCodeSites.h"
#include "AOTImageSiteTestBodies.h"
#include "AOTOperationData.h"
#include "AOTStubsExceptions.h"
#include "AOTVector.h"
#include <array>
#include <bit>
#include <initializer_list>
#include <limits>
#include <optional>
#include <span>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC { namespace AOT { namespace ImageTests {

using FaultWords = Vector<uint32_t, FaultSite::maxThrowSiteWords>;

namespace {

struct ExpectedFault {
    uint32_t offset;
    FaultSiteKind kind;
    bool hasFrame;
    FaultWords words;
};

struct FaultBody {
    CompiledCode code;
    Vector<ExpectedFault> faults;
};

} // anonymous namespace

static constexpr unsigned wordsInLoopPoll = (sizeOfLoopPoll + sizeof(uint32_t) - 1) / sizeof(uint32_t) + 1;

static void appendFault(CodeSketch& sketch, Vector<ExpectedFault>& faults, uint32_t word, bool hasFrame, FaultWords&& words)
{
    SiteDescription& sites = sketch.code().sites;
    if (words.isEmpty()) {
        uint32_t offset = sketch.pinned(word, wordsInLoopPoll);
        sites.rareLists.ensure().pollSites.append(PollSite { offset, !hasFrame });
        faults.append(ExpectedFault { offset, FaultSiteKind::LoopPoll, hasFrame, { } });
        return;
    }
    uint32_t offset = sketch.pinned(word);
    sites.faultingAccesses.append(FaultingAccess { offset, { }, ThrowSiteWords(words.span()) });
    faults.append(ExpectedFault { offset, FaultSiteKind::NullCheck, hasFrame, WTF::move(words) });
}

template<typename WordsOf>
static FaultBody bodyWithFaults(uint32_t function, bool hasFrame, unsigned count, const WordsOf& wordsOf)
{
    CodeSketch sketch(function);
    if (hasFrame)
        sketch.withFrame();
    sketch.plain(0x1000 + function);
    Vector<ExpectedFault> faults;
    for (unsigned i = 0; i < count; ++i) {
        appendFault(sketch, faults, i, hasFrame, wordsOf(i));
        sketch.plain(0);
    }
    sketch.pinned(0, 2);
    if (hasFrame)
        sketch.end();
    else
        sketch.jumpToStub(catchException());
    return { sketch.take(), WTF::move(faults) };
}

static void checkFaults(const TestImage& image, uint32_t function, const Vector<ExpectedFault>& faults)
{
    const uint8_t* code = image.address(function, 0);
    for (const ExpectedFault& fault : faults) {
        const uint8_t* address = code + fault.offset;
        std::optional<FaultSite> site = image.image->faultSiteAt(address);
        AOT_TEST_CHECK(site);
        AOT_TEST_CHECK(site->kind == fault.kind);
        AOT_TEST_CHECK(site->hasFrame == fault.hasFrame);
        for (size_t index = 0; index < fault.words.size(); ++index)
            AOT_TEST_CHECK(site->throwSite[index] == fault.words[index]);
        if (fault.words.isEmpty())
            AOT_TEST_CHECK(!site->throwSite[0] && !site->throwSite[1]);
        if (fault.words.size() < FaultSite::maxThrowSiteWords)
            AOT_TEST_CHECK(!site->throwSite[FaultSite::maxThrowSiteWords - 1]);
        AOT_TEST_CHECK(!image.image->faultSiteAt(address - 1));
        AOT_TEST_CHECK(!image.image->faultSiteAt(address + 1));
    }
}

static FaultWords mixedWords(unsigned i)
{
    if (i % 3 == 2)
        return { };
    return { i % 11 };
}

static FaultWords wordsOfEveryCount(unsigned i)
{
    switch (i % 4) {
    case 0:
        return { i };
    case 1:
        return { i, i % 8 == 1 ? 9u : 5u };
    case 2:
        return { i, 5, 1000 + i };
    default:
        return { };
    }
}

template<typename WordsOf>
static void checkFramedBodyFaults(unsigned count, const WordsOf& wordsOf)
{
    FaultBody body = bodyWithFaults(1, true, count, wordsOf);
    BodiesImage built(2, bodies(WTF::move(body.code)));
    checkFaults(built.image, 1, body.faults);
}

template<typename WordsOf>
static void checkFramedBodiesFaults(uint32_t numberOfBodies, unsigned faultsPerBody, const WordsOf& wordsOf)
{
    Vector<CompiledCode> codes;
    Vector<Vector<ExpectedFault>> expectedFaultsByBody;
    for (uint32_t function = 1; function <= numberOfBodies; ++function) {
        FaultBody body = bodyWithFaults(function, true, faultsPerBody, [&](unsigned i) {
            return wordsOf(function, i);
        });
        codes.append(WTF::move(body.code));
        expectedFaultsByBody.append(WTF::move(body.faults));
    }
    BodiesImage built(numberOfBodies + 1, WTF::move(codes));
    for (uint32_t function = 1; function <= numberOfBodies; ++function)
        checkFaults(built.image, function, expectedFaultsByBody[function - 1]);
}

static void testFaultSitesNone()
{
    SiteBody body = bodyWithCalls(1, 3);
    uint32_t size = static_cast<uint32_t>(body.code.body.bytes.size());
    BodiesImage built(2, bodies(WTF::move(body.code)));
    AOT_TEST_CHECK(built.table().section<uint8_t>(ImageSection::FaultSites).empty());
    const uint8_t* code = built.image.address(1, 0);
    for (uint32_t offset = 0; offset < size; ++offset)
        AOT_TEST_CHECK(!built.table().faultSiteAt(code + offset));
}

static void testFaultSitesFrames()
{
    FaultBody framed = bodyWithFaults(1, true, 10, mixedWords);
    FaultBody frameless = bodyWithFaults(2, false, 10, mixedWords);
    BodiesImage built(3, bodies(WTF::move(framed.code), WTF::move(frameless.code)));
    checkFaults(built.image, 1, framed.faults);
    checkFaults(built.image, 2, frameless.faults);
}

static void testFaultSitesFrameInTheMiddle()
{
    CodeSketch sketch(1);
    Vector<ExpectedFault> faults;
    sketch.plain(0x1001);
    for (uint32_t word : { 1u, 2u })
        appendFault(sketch, faults, word, false, word == 1 ? FaultWords { 7 } : FaultWords { });
    uint32_t begin = sketch.size();
    for (uint32_t word : { 3u, 4u, 5u })
        appendFault(sketch, faults, word, true, word == 4 ? FaultWords { } : FaultWords { 7 + word, 5 });
    uint32_t end = sketch.size();
    appendFault(sketch, faults, 6, false, { 20 });
    sketch.pinned(0, 2);
    sketch.end();
    sketch.code().frame.frameSizeInBytes = 16;
    sketch.code().frame.frameRanges.append(CodeRange { begin, end });

    BodiesImage built(2, bodies(sketch.take()));
    checkFaults(built.image, 1, faults);
}

static void testFaultSitesCallSitesShareWords()
{
    auto callSite = [](uint32_t name, unsigned registerNumber) {
        ThrowSiteWord word { };
        word.kind = static_cast<uint32_t>(ThrowKind::NotAFunction);
        word.representation = static_cast<uint32_t>(Typed::Representation::Void);
        word.registerNumber = registerNumber;
        word.a = name;
        return std::bit_cast<uint32_t>(word);
    };
    ThrowSiteWord read = std::bit_cast<ThrowSiteWord>(callSite(1, 0));
    read.kind = static_cast<uint32_t>(ThrowKind::NullishRead);
    std::array<uint32_t, 8> words { callSite(1, 0), callSite(1, 3), callSite(1, 5), callSite(2, 0), callSite(3, 7), std::bit_cast<uint32_t>(read), std::bit_cast<uint32_t>(read) + 1, callSite(1, 0) };
    FaultBody body = bodyWithFaults(1, true, words.size(), [&](unsigned i) -> FaultWords {
        return { words[i] };
    });
    for (ExpectedFault& fault : body.faults) {
        if (fault.words[0] == callSite(1, 0))
            fault.words[0] = callSite(1, 3);
    }
    BodiesImage built(2, bodies(WTF::move(body.code)));
    checkFaults(built.image, 1, body.faults);
}

static void testFaultSitesWideNamesKeepRegister()
{
    constexpr unsigned numberOfRegisters = 15;
    constexpr uint32_t firstWideName = ThrowSiteWord::narrowNone + 1;
    auto nameAt = [](unsigned i) { return firstWideName + (numberOfRegisters + 1) * firstWideName / 2 * (i % 3) + i; };
    auto wordAt = [](unsigned i) {
        ThrowSiteWord word { };
        word.kind = static_cast<uint32_t>(ThrowKind::UninitializedBinding);
        word.representation = static_cast<uint32_t>(i % 2 ? Typed::Representation::JSValue : Typed::Representation::Cell32);
        word.registerNumber = i % numberOfRegisters;
        word.hasWideA = true;
        return word;
    };
    constexpr unsigned count = 300;
    FaultBody body = bodyWithFaults(1, true, count, [&](unsigned i) -> FaultWords {
        uint32_t first = std::bit_cast<uint32_t>(wordAt(i));
        if (std::optional<uint32_t> narrow = ThrowSiteWord::withNarrowA(first, nameAt(i)))
            return { *narrow };
        return { first, nameAt(i) };
    });
    BodiesImage built(2, bodies(WTF::move(body.code)));
    checkFaults(built.image, 1, body.faults);

    const uint8_t* code = built.image.address(1, 0);
    for (unsigned i = 0; i < count; ++i) {
        std::optional<FaultSite> site = built.table().faultSiteAt(code + body.faults[i].offset);
        AOT_TEST_CHECK(site);
        ThrowSiteWord word = std::bit_cast<ThrowSiteWord>(site->throwSite[0]);
        AOT_TEST_CHECK((word.hasWideA ? site->throwSite[1] : word.narrowA()) == nameAt(i));
        AOT_TEST_CHECK(word.holdsNameInRegisterNumber() == !word.faultSiteChecksRegister());
        if (word.faultSiteChecksRegister())
            AOT_TEST_CHECK(word.hasWideA && word.registerNumber == wordAt(i).registerNumber);
    }
}

static void testFaultSitesSecondWords()
{
    checkFramedBodyFaults(13, [](unsigned i) -> FaultWords {
        return { i, 5 };
    });
    checkFramedBodyFaults(13, [](unsigned i) -> FaultWords {
        return { i, i % 4 == 1 ? 9u : 5u };
    });
    checkFramedBodyFaults(5, [](unsigned i) -> FaultWords {
        return { i };
    });
    checkFramedBodyFaults(12, [](unsigned i) -> FaultWords {
        if (i % 2)
            return { i };
        return { i, 5 };
    });
    for (uint32_t distinct : { 1u, 60u, 61u, 62u, 64u }) {
        checkFramedBodyFaults(300, [&](unsigned i) -> FaultWords {
            return { i, i % 64 < 2 ? 5u : 1000 + i % distinct };
        });
    }
    for (uint32_t first : { 0x80u, 0xff00u, 0xbfff80u, 0xffff00u, 0xfffffe00u }) {
        checkFramedBodyFaults(300, [&](unsigned i) -> FaultWords {
            if (i % 5 == 4)
                return { i };
            return { i, i % 7 ? first + i : 5u };
        });
    }
}

static void testFaultSitesThirdWords()
{
    checkFramedBodyFaults(9, [](unsigned i) -> FaultWords {
        return { i, 5, 40 + i };
    });
    for (unsigned count : { 64u, 65u, 300u })
        checkFramedBodyFaults(count, wordsOfEveryCount);
}

static void testFaultSitesOutside()
{
    BodiesImage built(2, bodies(bodyWithFaults(1, true, 65, mixedWords).code));
    const Image& table = built.table();
    const uint8_t* code = table.code().data();
    AOT_TEST_CHECK(!table.faultSiteAt(code));
    AOT_TEST_CHECK(!table.faultSiteAt(code + table.header().code.functionsEnd));
    AOT_TEST_CHECK(!table.faultSiteAt(code + table.header().codeSize));
    AOT_TEST_CHECK(!table.faultSiteAt(code - 1));
    AOT_TEST_CHECK(!table.faultSiteAt(nullptr));
    AOT_TEST_CHECK(!table.faultSiteAt(table.sharedCodeCopy(0)));
}

static Vector<SiteHandler> handlersAt(std::initializer_list<std::array<uint32_t, 2>> sitesAndTargets, HandlerType type = HandlerType::Catch)
{
    Vector<SiteHandler> handlers;
    for (const std::array<uint32_t, 2>& siteAndTarget : sitesAndTargets)
        handlers.append(SiteHandler { siteAndTarget[0], siteAndTarget[1], type });
    return handlers;
}

static Vector<uint8_t> encodeHandlerList(const Vector<SiteHandler>& handlers)
{
    Vector<uint8_t> bytes;
    encodeHandlers(bytes, handlers.span());
    return bytes;
}

static std::optional<HandlerRecord> handlerIn(const Vector<uint8_t>& bytes, uint32_t site)
{
    return findHandler(bytes.span(), CallSiteIndex(site));
}

static HandlerRecord handlerRecord(uint32_t codeOffset, HandlerType type = HandlerType::Catch)
{
    return { codeOffset, type };
}

static Vector<uint8_t> checkEncodedHandlers(const Vector<SiteHandler>& handlers)
{
    Vector<uint8_t> bytes = encodeHandlerList(handlers);
    for (const SiteHandler& handler : handlers)
        AOT_TEST_CHECK(handlerIn(bytes, handler.site) == handlerRecord(handler.codeOffset, handler.type));
    return bytes;
}

static void testHandlersOne()
{
    Vector<uint8_t> bytes = checkEncodedHandlers(handlersAt({ { 5, 40 } }));
    for (uint32_t site : { 4u, 6u, 0u, std::numeric_limits<uint32_t>::max() })
        AOT_TEST_CHECK(!handlerIn(bytes, site));
}

static void testHandlersMerging()
{
    Vector<SiteHandler> twoTypes = handlersAt({ { 5, 40 }, { 6, 40 } });
    twoTypes.append(SiteHandler { 7, 40, HandlerType::Finally });

    size_t threeSites = checkEncodedHandlers(handlersAt({ { 5, 40 }, { 6, 40 }, { 7, 40 } })).size();
    size_t oneSite = checkEncodedHandlers(handlersAt({ { 5, 40 } })).size();
    size_t twoTargetsSize = checkEncodedHandlers(handlersAt({ { 5, 40 }, { 6, 40 }, { 7, 44 } })).size();
    size_t twoTypesSize = checkEncodedHandlers(twoTypes).size();
    Vector<uint8_t> gap = checkEncodedHandlers(handlersAt({ { 5, 40 }, { 7, 40 } }));

    AOT_TEST_CHECK(threeSites == oneSite);
    AOT_TEST_CHECK(threeSites < twoTargetsSize);
    AOT_TEST_CHECK(threeSites < twoTypesSize);
    AOT_TEST_CHECK(threeSites < gap.size());
    AOT_TEST_CHECK(!handlerIn(gap, 6));
}

static void testHandlersSizes()
{
    constexpr std::array<std::array<uint32_t, 3>, 7> cases { { { 1, 15, 3 }, { 1, 16, 4 }, { 254, 255, 5 }, { 255, 1, 4 }, { 1, 256, 4 }, { 65535, 1, 5 }, { 1, 65536, 5 } } };
    for (auto [site, target, size] : cases)
        AOT_TEST_CHECK(checkEncodedHandlers(handlersAt({ { site, target } })).size() == size);
}

static void testHandlersOfLargeBody()
{
    constexpr uint32_t count = 1000;
    Vector<SiteHandler> handlers;
    for (uint32_t k = 0; k < count; ++k)
        handlers.append(SiteHandler { 70000 + 2 * k, 2000000 + 64 * (k % 2), HandlerType::Catch });
    AOT_TEST_CHECK(checkEncodedHandlers(handlers).size() <= 4 * count + 8);
}

static size_t checkManyHandlers(uint32_t count)
{
    Vector<SiteHandler> handlers;
    for (uint32_t k = 0; k < count; ++k)
        handlers.append(SiteHandler { 3 * k + 1, 8 * k, HandlerType::Catch });
    Vector<uint8_t> bytes = checkEncodedHandlers(handlers);
    for (uint32_t k = 0; k < count; ++k) {
        AOT_TEST_CHECK(!handlerIn(bytes, 3 * k));
        AOT_TEST_CHECK(!handlerIn(bytes, 3 * k + 2));
    }
    return bytes.size();
}

static void testHandlersMany()
{
    AOT_TEST_CHECK(checkManyHandlers(31) == 93);
    AOT_TEST_CHECK(checkManyHandlers(32) == 96);
    checkManyHandlers(1000);
}

static void testHandlersTypes()
{
    constexpr std::array<HandlerType, 4> types { HandlerType::Catch, HandlerType::Finally, HandlerType::SynthesizedCatch, HandlerType::SynthesizedFinally };
    Vector<SiteHandler> oneOfEach;
    for (uint32_t i = 0; i < types.size(); ++i)
        oneOfEach.append(SiteHandler { 2 * i + 1, 40, types[i] });
    checkEncodedHandlers(oneOfEach);

    Vector<SiteHandler> cycle;
    for (uint32_t k = 0; k < 40; ++k)
        cycle.append(SiteHandler { 2 * k + 1, 100 + k, types[k % types.size()] });
    checkEncodedHandlers(cycle);
}

static std::optional<HandlerRecord> handlerAt(const Image& image, uint32_t function, CallSiteIndex site)
{
    return image.handlerAt(function, site);
}

static void testHandlersThroughImage()
{
    CodeSketch sketch(1);
    startFramedBody(sketch, 1);
    Vector<ExpectedSite> sites;
    for (unsigned i = 0; i < 3; ++i)
        appendCall(sketch, sites, i);
    uint32_t landingPad = sketch.end();
    sketch.code().sites.rareLists.ensure().handlers.append(SiteHandler { 2, landingPad, HandlerType::Catch });

    BodiesImage built(3, bodies(sketch.take(), bodyWithCalls(2, 3).code));
    const Image& table = built.table();
    uint32_t first = built.image.indexOf(1);
    AOT_TEST_CHECK(handlerAt(table, first, CallSiteIndex(2)) == handlerRecord(landingPad));
    AOT_TEST_CHECK(!handlerAt(table, first, CallSiteIndex(1)));
    AOT_TEST_CHECK(!handlerAt(table, first, CallSiteIndex(3)));
    AOT_TEST_CHECK(!handlerAt(table, built.image.indexOf(2), CallSiteIndex(1)));
}

std::span<const NativeTest> faultTableTests()
{
    static constexpr NativeTest tests[] = {
        { "image/fault-sites/none"_s, testFaultSitesNone },
        { "image/fault-sites/counts"_s, [] { for (unsigned count : { 1u, 64u, 65u, 1000u }) checkFramedBodyFaults(count, mixedWords); } },
        { "image/fault-sites/frames"_s, testFaultSitesFrames },
        { "image/fault-sites/frame-in-the-middle"_s, testFaultSitesFrameInTheMiddle },
        { "image/fault-sites/several-bodies"_s, [] { checkFramedBodiesFaults(20, 7, [](uint32_t function, unsigned i) -> FaultWords { return { 7 * function + i }; }); } },
        { "image/fault-sites/wide-word-numbers"_s, [] { checkFramedBodiesFaults(70, 1000, [](uint32_t function, unsigned i) -> FaultWords { return { ThrowSiteWord::numberOfRegistersPerBank * (1000 * (function - 1) + i) }; }); } },
        { "image/fault-sites/call-sites-share-words"_s, testFaultSitesCallSitesShareWords },
        { "image/fault-sites/wide-names-keep-register"_s, testFaultSitesWideNamesKeepRegister },
        { "image/fault-sites/second-words"_s, testFaultSitesSecondWords },
        { "image/fault-sites/third-words"_s, testFaultSitesThirdWords },
        { "image/fault-sites/outside"_s, testFaultSitesOutside },
        { "image/handlers/one"_s, testHandlersOne },
        { "image/handlers/merging"_s, testHandlersMerging },
        { "image/handlers/sizes"_s, testHandlersSizes },
        { "image/handlers/large-body"_s, testHandlersOfLargeBody },
        { "image/handlers/many"_s, testHandlersMany },
        { "image/handlers/types"_s, testHandlersTypes },
        { "image/handlers/empty"_s, [] { AOT_TEST_CHECK(encodeHandlerList({ }).isEmpty()); AOT_TEST_CHECK(!findHandler({ }, CallSiteIndex(1))); } },
        { "image/handlers/through-image"_s, testHandlersThroughImage },
    };
    return tests;
}

} } } // namespace JSC::AOT::ImageTests

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
