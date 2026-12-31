/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"

#if ENABLE(AOT)

#include "AOTIdentifierTable.h"
#include "AOTImage.h"
#include "AOTLoadedProgramTestSupport.h"
#include "AOTProgramIdentifiers.h"
#include "AOTVector.h"
#include "BuiltinNames.h"
#include "Identifier.h"
#include "IdentifierInlines.h"
#include "Identifiers.h"
#include "JSCInlines.h"
#include <algorithm>
#include <atomic>
#include <optional>
#include <wtf/HashMap.h>
#include <wtf/NeverDestroyed.h>
#include <wtf/Threading.h>
#include <wtf/text/AtomStringImpl.h>
#include <wtf/text/CString.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>
#include <wtf/text/StringHasherInlines.h>
#include <wtf/text/SymbolImpl.h>
#include <wtf/text/SymbolRegistry.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::AOT {

std::span<const NativeTest> programIdentifiersTests();

static constexpr ASCIILiteral programWithTextNames =
    "layout L0 name=\"Names\" fields=[{key=\"alpha\" declared={type=number}}, {key=\"beta\" declared={type=number}}]\n"
    "variable g0 name=\"kept\" module=m0 declared={type=anything} initialization=Undefined\n"
    "module m0 path=\"/main.js\" displayPath=\"main.js\" body=f0 exports=[{name=\"kept\" variable=g0}]\n"
    "entry module=m0 hostReads=[{exportName=\"kept\"}]\n"
    "function f0 name=\"main\" kind=Module results=[{type=anything}] {\n"
    "  b0():\n"
    "    v0 = Integer integer=1\n"
    "    v1 = NewObject -, v0, v0 layout=L0 fields=[0, 1]\n"
    "    PutModuleVariable v1 variable=g0\n"
    "    Return\n"
    "}\n"_s;

static constexpr ASCIILiteral programWithEngineNames =
    "layout L0 name=\"Names\" fields=[{key=\"length\" declared={type=number}}, {key=\"await\" declared={type=number}}]\n"
    "variable g0 name=\"kept\" module=m0 declared={type=anything} initialization=Undefined\n"
    "module m0 path=\"/main.js\" displayPath=\"main.js\" body=f0 exports=[{name=\"kept\" variable=g0}]\n"
    "entry module=m0 hostReads=[{exportName=\"kept\"}]\n"
    "function f0 name=\"main\" kind=Module results=[{type=anything}] {\n"
    "  b0():\n"
    "    v0 = Integer integer=1\n"
    "    v1 = NewObject -, v0, v0 layout=L0 fields=[0, 1]\n"
    "    PutModuleVariable v1 variable=g0\n"
    "    Return\n"
    "}\n"_s;

static constexpr ASCIILiteral programWithSymbols =
    "layout L0 name=\"Names\" fields=["
    "{key=\"alpha\" declared={type=number}}, "
    "{key=\"\" declared={type=number}}, "
    "{key=@\"then\" declared={type=number}}, "
    "{key=@\"nameOnlyThisProgramHas\" declared={type=number}}, "
    "{key=#\"secret\"@L0 declared={type=number} flags=[IsPrivate]}, "
    "{key=symbol(\"described\")@m0:120 declared={type=number}}, "
    "{key=symbol@m0:121 declared={type=number}}]\n"
    "variable g0 name=\"kept\" module=m0 declared={type=anything} initialization=Undefined\n"
    "module m0 path=\"/main.js\" displayPath=\"main.js\" body=f0 exports=[{name=\"kept\" variable=g0}]\n"
    "entry module=m0 hostReads=[{exportName=\"kept\"}]\n"
    "function f0 name=\"main\" kind=Module results=[{type=anything}] {\n"
    "  b0():\n"
    "    v0 = Integer integer=1\n"
    "    v1 = NewObject -, v0, v0, v0, v0, v0, v0, v0 layout=L0 fields=[0, 1, 2, 3, 4, 5, 6]\n"
    "    PutModuleVariable v1 variable=g0\n"
    "    Return\n"
    "}\n"_s;

static constexpr ASCIILiteral programWithRegisteredSymbol =
    "layout L0 name=\"Names\" fields=[{key=Symbol.for(\"registeredByTheProgram\") declared={type=number}}]\n"
    "variable g0 name=\"kept\" module=m0 declared={type=anything} initialization=Undefined\n"
    "module m0 path=\"/main.js\" displayPath=\"main.js\" body=f0 exports=[{name=\"kept\" variable=g0}]\n"
    "entry module=m0 hostReads=[{exportName=\"kept\"}]\n"
    "function f0 name=\"main\" kind=Module results=[{type=anything}] {\n"
    "  b0():\n"
    "    v0 = Integer integer=1\n"
    "    v1 = NewObject -, v0 layout=L0 fields=[0]\n"
    "    PutModuleVariable v1 variable=g0\n"
    "    Return\n"
    "}\n"_s;

static const ImageText& imageText()
{
    return Image::current()->text();
}

static uint32_t findNumber(const Invocable<bool(const ImageIdentifierWord&)> auto& matches)
{
    std::optional<uint32_t> found;
    for (uint32_t number = 1; number < imageText().numberOfIdentifiers(); ++number) {
        if (!matches(imageText().identifier(number)))
            continue;
        AOT_TEST_CHECK(!found);
        found = number;
    }
    AOT_TEST_CHECK(found);
    return *found;
}

static uint32_t findNumber(PropertyKeyKind kind, StringView text)
{
    return findNumber([&](const ImageIdentifierWord& record) {
        return record.kind() == kind && record.text() && imageText().equals(record.text(), text);
    });
}

static uint32_t findNumber(WellKnownSymbol symbol)
{
    return findNumber([&](const ImageIdentifierWord& record) {
        return record.kind() == PropertyKeyKind::WellKnownSymbol && record.wellKnownSymbol() == symbol;
    });
}

static uint32_t findNumberOfSymbolWithoutDescription()
{
    return findNumber([&](const ImageIdentifierWord& record) {
        return record.kind() == PropertyKeyKind::CreatedSymbol && !record.text();
    });
}

static String copyOfText(uint32_t number)
{
    AOT_TEST_CHECK(imageText().hasCharacters(number));
    String copy = imageText().recordView(number).toString();
    AOT_TEST_CHECK(!copy.impl()->isAtom() && !copy.impl()->isStatic());
    return copy;
}

static ProgramIdentifiers* identifiersOfVM(LoadedProgram& program)
{
    return program.vm().aotState().identifiers.get();
}

// Relies on: only this program has the name alpha, so nothing has asked for its uid or made an atom of its text, and the first uid() makes the atom of the table out of the characters of the image.
static void testAtomOfNumberIsAtomOfTable(LoadedProgram& program)
{
    VM& vm = program.vm();
    ProgramIdentifiers& table = *vm.aotState().identifiers;
    uint32_t alpha = findNumber(PropertyKeyKind::Text, "alpha"_s);
    static constexpr char16_t wideCharacters[] = { 'a', 'l', 'p', 'h', 'a' };
    String copy = copyOfText(alpha);
    String longer = makeString(copy, "Omega"_s);

    AOT_TEST_CHECK(!imageText().tryGetUid(alpha));
    AOT_TEST_CHECK(!AtomStringImpl::lookUp("alpha"_span8));

    UniquedStringImpl* atom = table.uid(alpha);
    // The atom that a published image makes is never counted.
    AOT_TEST_CHECK(atom->isAtom() && atom->isStatic());
    AOT_TEST_CHECK(Image::current()->containsCharactersOf(*atom));
    AOT_TEST_CHECK(imageText().tryGetUid(alpha) == atom);
    AOT_TEST_CHECK(table.numberOf(atom) == alpha);

    AOT_TEST_CHECK(Identifier::fromString(vm, "alpha"_s).impl() == atom);
    AOT_TEST_CHECK(Identifier::fromString(vm, copy).impl() == atom);
    AOT_TEST_CHECK(AtomStringImpl::add("alpha"_span).get() == atom);
    AOT_TEST_CHECK(AtomStringImpl::add(std::span<const char16_t> { wideCharacters }).get() == atom);
    AOT_TEST_CHECK(AtomStringImpl::add(longer.impl(), 0, 5).get() == atom);
    AOT_TEST_CHECK(AtomStringImpl::lookUp("alpha"_span8).get() == atom);
    AOT_TEST_CHECK(AtomStringImpl::lookUp(std::span<const char16_t> { wideCharacters }).get() == atom);
    AOT_TEST_CHECK(AtomStringImpl::lookUp(copy.impl()).get() == atom);
    AOT_TEST_CHECK(!copy.impl()->isAtom());

    AOT_TEST_CHECK(imageText().atomOfText(copy, copy.impl()->hash()) == atom);
    AOT_TEST_CHECK(!imageText().atomOfText(longer, longer.impl()->hash()));
    AOT_TEST_CHECK(!imageText().atomOfText(emptyString(), emptyString().impl()->hash()));
}

static void testUnnamedNumberZero(LoadedProgram& program)
{
    ProgramIdentifiers table(program.vm(), *Image::current());

    auto checkNumberZero = [&] {
        AOT_TEST_CHECK(!table.uid(0));
        AOT_TEST_CHECK(table.identifier(0).isNull());
        AOT_TEST_CHECK(!imageText().tryGetUid(0));
        AOT_TEST_CHECK(!table.symbols().find(0));
        AOT_TEST_CHECK(!table.tryGetIdentifierConcurrently(0));
    };

    checkNumberZero();
    table.createEngineSymbols();
    checkNumberZero();
    AOT_TEST_CHECK(ProgramIdentifiers::textOf(*Image::current(), 0).isNull());
}

static unsigned countCompleteEntries(const ProgramIdentifiers& table)
{
    unsigned count = 0;
    for (uint32_t number = 1; number < table.count(); ++number) {
        UniquedStringImpl* uid = table.tryGetIdentifierConcurrently(number);
        if (!uid)
            continue;
        ++count;
        AOT_TEST_CHECK(uid->isSymbol() || uid->isAtom());
        AOT_TEST_CHECK(table.numberOf(uid) == number);
    }
    return count;
}

static void testReaderSeesNullOrCompleteEntry(LoadedProgram& program)
{
    ProgramIdentifiers table(program.vm(), *Image::current(), identifiersOfVM(program));
    // Only the two names of the program are sure to be without a uid here. The first Instance has asked for names and symbols of the table of built-ins.
    for (ASCIILiteral name : { "alpha"_s, "beta"_s })
        AOT_TEST_CHECK(!table.tryGetIdentifierConcurrently(findNumber(PropertyKeyKind::Text, name)));

    std::atomic<bool> hasCreatedAll { false };
    unsigned lastCount = 0;
    Ref<Thread> reader = Thread::create("program-identifiers-tests"_s, [&] {
        bool isLastRound = false;
        while (!isLastRound) {
            isLastRound = hasCreatedAll.load();
            unsigned count = countCompleteEntries(table);
            AOT_TEST_CHECK(count >= lastCount);
            lastCount = count;
        }
    });
    for (uint32_t number = 1; number < table.count(); ++number)
        table.uid(number);
    hasCreatedAll = true;
    reader->waitForCompletion();
    AOT_TEST_CHECK(lastCount == table.count() - 1);
}

static void testNameOutsideProgramHasNoNumber(LoadedProgram& program)
{
    VM& vm = program.vm();
    ProgramIdentifiers table(vm, *Image::current(), identifiersOfVM(program));
    Identifier name = Identifier::fromString(vm, "nameThatNoProgramHas"_s);
    Ref<SymbolImpl> symbol = SymbolImpl::create(*name.impl());
    AOT_TEST_CHECK(!name.impl()->isStatic());

    auto checkBothHaveNoNumber = [&] {
        AOT_TEST_CHECK(!table.numberOf(name.impl()));
        AOT_TEST_CHECK(!table.numberOf(symbol.ptr()));
    };

    checkBothHaveNoNumber();
    for (uint32_t number = 1; number < table.count(); ++number)
        table.uid(number);
    checkBothHaveNoNumber();
}

// Relies on: an atom finds its number by the probe of the hashed table and the text of the record, so the slot of the name need not be filled, and the slot holds that atom from then on.
static void testNamesOfOneBucket(LoadedProgram& program)
{
    VM& vm = program.vm();
    ProgramIdentifiers& table = *vm.aotState().identifiers;
    IdentifierTable byHash(Image::current()->programTables().identifiersByHash());
    AOT_TEST_CHECK(!byHash.isEmpty() && hasOneBitSet(byHash.header().numberOfBuckets));
    Vector<unsigned> namesInBucket(FillWith { }, byHash.header().numberOfBuckets, 0u);
    unsigned mostNamesInBucket = 0;
    auto checkAtomFindsNumber = [&](uint32_t number) {
        String copy = copyOfText(number);
        unsigned hash = copy.impl()->hash();
        AOT_TEST_CHECK(imageText().stringRecords()[number].hash() == hash && imageText().hash(imageText().identifier(number).text()) == hash);

        Identifier name = Identifier::fromString(vm, copy);
        AOT_TEST_CHECK(name.impl()->existingHash() == hash);
        AOT_TEST_CHECK(table.numberOf(name.impl()) == number);
        AOT_TEST_CHECK(imageText().tryGetUid(number) == name.impl());
        AOT_TEST_CHECK(table.uid(number) == name.impl());
    };
    for (uint32_t entry : byHash.slots()) {
        if (!entry || !imageText().hasCharacters(byHash.numberIn(entry)))
            continue;
        uint32_t number = byHash.numberIn(entry);
        mostNamesInBucket = std::max(mostNamesInBucket, ++namesInBucket[imageText().stringRecords()[number].hash() & (byHash.header().numberOfBuckets - 1)]);
        checkAtomFindsNumber(number);
    }
    for (const IdentifierTable::Key& other : byHash.others()) {
        if (imageText().hasCharacters(other.number))
            checkAtomFindsNumber(other.number);
    }
    AOT_TEST_CHECK(mostNamesInBucket > 1);
}

// Relies on: the table remembers an answer under the address of the characters that it was asked with, as for a text of native code, so every text of the test lives as long as the test.
static void testNativeTextFindsItsName(LoadedProgram& program)
{
    ProgramIdentifiers& table = *program.vm().aotState().identifiers;
    struct Texts {
        uint32_t number;
        String name;
        String withOtherEnd;
        String longer;
    };
    Vector<Texts> texts;
    for (uint32_t number = 1; number < table.count(); ++number) {
        if (!imageText().hasCharacters(number) || imageText().stringRecords()[number].is16Bit())
            continue;
        String name = copyOfText(number);
        texts.append({ number, name, makeString(name.left(name.length() - 1), name[name.length() - 1] == '~' ? '!' : '~'), makeString(name, '~') });
    }

    unsigned numberOfTextsThatAreNoNames = 0;
    for (unsigned round = 0; round < 2; ++round) {
        for (const Texts& text : texts) {
            for (unsigned time = 0; time < 2; ++time) {
                AtomStringImpl* atom = table.findAtomOfNativeText(text.name.span8());
                AOT_TEST_CHECK(atom && atom == table.uid(text.number));
            }
            for (const String& other : { text.withOtherEnd, text.longer }) {
                if (imageText().numberOfText(other, other.impl()->hash()))
                    continue;
                ++numberOfTextsThatAreNoNames;
                for (unsigned time = 0; time < 2; ++time)
                    AOT_TEST_CHECK(!table.findAtomOfNativeText(other.span8()));
            }
        }
    }
    AOT_TEST_CHECK(!texts.isEmpty() && numberOfTextsThatAreNoNames);
}

// Relies on: the atom table has the static atoms of the engine from its construction, so the atom of the table for such a text is the static atom, in every image that names the text.
static void testNameOfEngineIsTheEnginesAtom(LoadedProgram& program)
{
    ProgramIdentifiers& table = *program.vm().aotState().identifiers;

    auto checkNumberIsOfEnginesAtom = [&](ASCIILiteral text, const Identifier& name) {
        UniquedStringImpl* atom = name.impl();
        uint32_t number = findNumber(PropertyKeyKind::Text, text);
        AOT_TEST_CHECK(table.numberOf(atom) == number);
        AOT_TEST_CHECK(table.uid(number) == atom);
        AOT_TEST_CHECK(imageText().tryGetUid(number) == atom);
    };
    checkNumberIsOfEnginesAtom("length"_s, Identifiers::lengthAtom());
    checkNumberIsOfEnginesAtom("await"_s, Identifiers::awaitAtom());
    // The program spells neither of these two. Each is a name of the table of built-ins, which every image has: the guards of classes ask for the number of constructor whether or not a program spells it.
    checkNumberIsOfEnginesAtom("constructor"_s, Identifiers::constructorAtom());
    checkNumberIsOfEnginesAtom("valueOf"_s, Identifiers::valueOfAtom());

    unsigned numberOfAtomsWithNumber = 0;
    unsigned numberOfAtomsWithoutNumber = 0;
    auto checkStaticAtom = [&](const Identifier& name) {
        UniquedStringImpl* atom = name.impl();
        std::optional<uint32_t> number = table.numberOf(atom);
        AOT_TEST_CHECK(number == imageText().numberOfText(StringView { *atom }, atom->existingHash()));
        if (!number) {
            ++numberOfAtomsWithoutNumber;
            return;
        }
        ++numberOfAtomsWithNumber;
        AOT_TEST_CHECK(table.uid(*number) == atom);
    };
#define AOT_CHECK_STATIC_ATOM(name) \
    checkStaticAtom(Identifiers::name##Atom());
    WTF_FOR_EACH_STATIC_ATOM_STRING(AOT_CHECK_STATIC_ATOM)
#undef AOT_CHECK_STATIC_ATOM
    // No text is an identifier because the engine has an atom for it: only what the program or the table of built-ins names has a number.
    AOT_TEST_CHECK(numberOfAtomsWithNumber && numberOfAtomsWithoutNumber);
}

static void testTableOfIdentifiers()
{
    AOT_TEST_CHECK(IdentifierTable::create({ }).isEmpty());
    AOT_TEST_CHECK(!IdentifierTable({ }).find(7, [](uint32_t) { return true; }));

    Vector<IdentifierTable::Key> keys;
    for (uint32_t number = 1; number <= 5000; ++number)
        keys.append({ (number * 0x9e3779b1u) >> 8, number });
    keys.appendList<IdentifierTable::Key>({ { 0x123456, 6000 }, { 0x123456, 6001 }, { 0x123456, 6002 }, { 0x923456, 6003 }, { 0x123457, 6004 }, { 0, 6005 }, { 0xffffff, 70000 } });
    Vector<uint32_t> words = IdentifierTable::create(keys.span());
    Vector<IdentifierTable::Key> sortedKeys = keys;
    std::ranges::sort(sortedKeys, IdentifierTable::isOrderedBefore);
    AOT_TEST_CHECK(IdentifierTable::createFromSortedKeys(sortedKeys.span()) == words);
    IdentifierTable table(words.span());
    AOT_TEST_CHECK(table.header().numberOfOthers == 2 && table.others()[0].number == 6001 && table.others()[1].number == 6002);
    AOT_TEST_CHECK(table.header().numberOfSlots < keys.size() * 3 / 2);
    AOT_TEST_CHECK(words.size() == IdentifierTable::wordsInHeader + table.header().numberOfSlots + (table.header().numberOfBuckets + 1) / 2 + 2 * table.header().numberOfOthers);
    for (const IdentifierTable::Key& key : keys) {
        unsigned numberOfLooks = 0;
        std::optional<uint32_t> found = table.find(key.hash, [&](uint32_t number) {
            ++numberOfLooks;
            return number == key.number;
        });
        AOT_TEST_CHECK(found == key.number && numberOfLooks <= (key.hash == 0x123456 ? 3u : 1u));
    }
    unsigned numberOfLooks = 0;
    auto isNoText = [&](uint32_t) {
        ++numberOfLooks;
        return false;
    };
    AOT_TEST_CHECK(!table.find(0x123456, isNoText) && numberOfLooks == 3);
    numberOfLooks = 0;
    HashSet<uint32_t, IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> hashes;
    for (const IdentifierTable::Key& key : keys)
        hashes.add(key.hash);
    unsigned numberOfSearches = 0;
    for (uint32_t hash = 1; hash < 1u << 24; hash += 1009) {
        if (hashes.contains(hash))
            continue;
        ++numberOfSearches;
        AOT_TEST_CHECK(!table.find(hash, isNoText));
    }
    AOT_TEST_CHECK(numberOfSearches > 16000 && numberOfLooks < numberOfSearches / 100);
}

static void testSymbolIsCreatedOnce(LoadedProgram& program)
{
    ProgramIdentifiers table(program.vm(), *Image::current(), identifiersOfVM(program));
    uint32_t numbers[] = {
        findNumber(PropertyKeyKind::CreatedSymbol, "described"_s),
        findNumberOfSymbolWithoutDescription(),
        findNumber(PropertyKeyKind::PrivateName, "secret"_s),
    };

    Vector<UniquedStringImpl*, 3> symbols;
    for (uint32_t number : numbers) {
        AOT_TEST_CHECK(!imageText().tryGetUid(number));
        AOT_TEST_CHECK(!table.symbols().find(number));
        AOT_TEST_CHECK(table.tryGetIdentifierConcurrently(number) == identifiersOfVM(program)->tryGetIdentifierConcurrently(number));

        UniquedStringImpl* symbol = table.uid(number);
        AOT_TEST_CHECK(symbol->isSymbol());
        AOT_TEST_CHECK(table.uid(number) == symbol);
        AOT_TEST_CHECK(table.identifier(number).impl() == symbol);
        AOT_TEST_CHECK(table.symbols().find(number) == symbol);
        AOT_TEST_CHECK(table.tryGetIdentifierConcurrently(number) == symbol);
        AOT_TEST_CHECK(!symbols.contains(symbol));
        symbols.append(symbol);
    }
    AOT_TEST_CHECK(table.symbols().count == symbols.size());
}

static void testEmptyTextIsTheEngines(LoadedProgram& program)
{
    VM& vm = program.vm();
    ProgramIdentifiers table(vm, *Image::current());
    uint32_t number = findNumber(PropertyKeyKind::Text, ""_s);
    UniquedStringImpl* empty = Identifiers::emptyIdentifier().impl();
    AOT_TEST_CHECK(empty == StringImpl::empty());

    AOT_TEST_CHECK(!imageText().tryGetUid(number));
    AOT_TEST_CHECK(!table.tryGetIdentifierConcurrently(number));
    AOT_TEST_CHECK(table.numberOf(empty) == number);

    AOT_TEST_CHECK(table.uid(number) == empty);
    AOT_TEST_CHECK(table.identifier(number) == Identifiers::emptyIdentifier());
    AOT_TEST_CHECK(!table.symbols().find(number));
    AOT_TEST_CHECK(imageText().tryGetUid(number) == empty);
    AOT_TEST_CHECK(table.tryGetIdentifierConcurrently(number) == empty);
    AOT_TEST_CHECK(table.numberOf(empty) == number);

    String text = ProgramIdentifiers::textOf(*Image::current(), number);
    AOT_TEST_CHECK(!text.isNull() && text.isEmpty());
}

static Vector<char> charactersOfProgram(const String& text)
{
    Vector<char> characters;
    for (Latin1Character character : text.span8())
        characters.append(static_cast<char>(character));
    characters.append('\0');
    return characters;
}

static constexpr ASCIILiteral tableOfSymbolsGrowsTest = "program-identifiers/table-of-symbols-grows"_s;
static constexpr unsigned numberOfLayoutsWithSymbols = 8;
static constexpr unsigned numberOfSymbolsPerLayout = 16;

static Vector<char> createProgramWithManySymbols()
{
    StringBuilder builder;
    for (unsigned layout = 0; layout < numberOfLayoutsWithSymbols; ++layout) {
        builder.append("layout L"_s, layout, " name=\"Symbols"_s, layout, "\" fields=["_s);
        for (unsigned field = 0; field < numberOfSymbolsPerLayout; ++field)
            builder.append(field ? ", "_s : ""_s, "{key=symbol@m0:"_s, 100 + layout * numberOfSymbolsPerLayout + field, " declared={type=number}}"_s);
        builder.append("]\n"_s);
    }
    builder.append("module m0 path=\"/main.js\" displayPath=\"main.js\" body=f0\n"
        "entry module=m0\n"
        "function f0 name=\"main\" kind=Module results=[{type=anything}] {\n"
        "  b0():\n"
        "    v0 = Integer integer=1\n"_s);
    for (unsigned layout = 0; layout < numberOfLayoutsWithSymbols; ++layout) {
        builder.append("    v"_s, layout + 1, " = NewObject -"_s);
        for (unsigned field = 0; field < numberOfSymbolsPerLayout; ++field)
            builder.append(", v0"_s);
        builder.append(" layout=L"_s, layout, " fields=["_s);
        for (unsigned field = 0; field < numberOfSymbolsPerLayout; ++field)
            builder.append(field ? ", "_s : ""_s, field);
        builder.append("]\n"_s);
    }
    builder.append("    v"_s, numberOfLayoutsWithSymbols + 1, " = NewArray "_s);
    for (unsigned layout = 0; layout < numberOfLayoutsWithSymbols; ++layout)
        builder.append(layout ? ", v"_s : "v"_s, layout + 1);
    builder.append(" contents=anything\n    Return v"_s, numberOfLayoutsWithSymbols + 1, "\n}\n"_s);
    return charactersOfProgram(builder.toString());
}

static ASCIILiteral programWithManySymbols()
{
    static NeverDestroyed<Vector<char>> text(createProgramWithManySymbols());
    return ASCIILiteral::fromLiteralUnsafe(text->span().data());
}

static void checkTableOfSymbolsGrows(LoadedProgram& program)
{
    ProgramIdentifiers table(program.vm(), *Image::current(), identifiersOfVM(program));
    const ProgramSymbols& symbols = table.symbols();
    uint32_t numberOfPlacesAtStart = symbols.mask + 1;

    Vector<uint32_t> numbers;
    for (uint32_t number = 1; number < table.count(); ++number) {
        PropertyKeyKind kind = imageText().kindOfIdentifier(number);
        if (kind == PropertyKeyKind::PrivateName || kind == PropertyKeyKind::CreatedSymbol) {
            numbers.append(number);
            continue;
        }
        if (imageText().hasCharacters(number))
            continue;
        // A symbol of the engine and the empty text are one for the process: the uid is in the slot of the image, and a table files none of them.
        UniquedStringImpl* uid = table.uid(number);
        AOT_TEST_CHECK(uid && !symbols.find(number) && imageText().tryGetUid(number) == uid);
    }
    AOT_TEST_CHECK(numbers.size() >= numberOfLayoutsWithSymbols * numberOfSymbolsPerLayout);
    AOT_TEST_CHECK(numbers.size() > numberOfPlacesAtStart / 2);

    Vector<UniquedStringImpl*> uids;
    for (uint32_t number : numbers) {
        uids.append(table.uid(number));
        AOT_TEST_CHECK(symbols.count == uids.size());
        AOT_TEST_CHECK(symbols.count * 2 <= symbols.mask + 1);
    }
    AOT_TEST_CHECK(symbols.mask + 1 > numberOfPlacesAtStart);

    for (size_t index = 0; index < numbers.size(); ++index) {
        AOT_TEST_CHECK(symbols.find(numbers[index]) == uids[index]);
        AOT_TEST_CHECK(table.uid(numbers[index]) == uids[index]);
        AOT_TEST_CHECK(table.tryGetIdentifierConcurrently(numbers[index]) == uids[index]);
        AOT_TEST_CHECK(table.numberOf(uids[index]) == numbers[index]);
    }
    AOT_TEST_CHECK(symbols.count == numbers.size());
}

static void testTableOfSymbolsGrows()
{
    runWithLoadedProgram(tableOfSymbolsGrowsTest, programWithManySymbols(), checkTableOfSymbolsGrows);
}

// Relies on: nothing in the process names beta before the test, so the Identifier makes its own string the atom of the table, and the slot takes the atom that the table has.
static void testAtomMadeBeforeFirstUseIsTaken(LoadedProgram& program)
{
    VM& vm = program.vm();
    ProgramIdentifiers& table = *vm.aotState().identifiers;
    uint32_t beta = findNumber(PropertyKeyKind::Text, "beta"_s);
    String copy = copyOfText(beta);

    Identifier early = Identifier::fromString(vm, copy);
    AOT_TEST_CHECK(early.impl() == copy.impl() && !Image::current()->containsCharactersOf(*early.impl()));
    AOT_TEST_CHECK(!imageText().tryGetUid(beta));

    AOT_TEST_CHECK(table.numberOf(early.impl()) == beta);
    AOT_TEST_CHECK(imageText().tryGetUid(beta) == early.impl());
    AOT_TEST_CHECK(table.uid(beta) == early.impl());
}

// Relies on: the atom table takes a string that is no atom yet as the atom itself, so an atom first made from a 16-bit string is that string, and the slot of an 8-bit record holds it.
static void testAtomMadeFirstFromWideStringIsTaken(LoadedProgram& program)
{
    VM& vm = program.vm();
    ProgramIdentifiers& table = *vm.aotState().identifiers;
    uint32_t alpha = findNumber(PropertyKeyKind::Text, "alpha"_s);
    static constexpr char16_t wideCharacters[] = { 'a', 'l', 'p', 'h', 'a' };
    String wide { std::span<const char16_t> { wideCharacters } };
    AOT_TEST_CHECK(!imageText().stringRecords()[alpha].is16Bit());

    RefPtr early = AtomStringImpl::add(wide.impl());
    AOT_TEST_CHECK(early.get() == wide.impl() && !early->is8Bit());

    AOT_TEST_CHECK(table.numberOf(early.get()) == alpha);
    AOT_TEST_CHECK(imageText().tryGetUid(alpha) == early.get());
    AOT_TEST_CHECK(table.uid(alpha) == early.get());
    AOT_TEST_CHECK(Identifier::fromString(vm, "alpha"_s).impl() == early.get());
    // The answers for native texts are compared as 8-bit characters, so such a name is not answered there.
    for (unsigned time = 0; time < 2; ++time)
        AOT_TEST_CHECK(!table.findAtomOfNativeText("alpha"_span8));
}

struct NamesWithOneHash {
    String first;
    String second;
    unsigned hash;
};

static NamesWithOneHash findNamesWithOneHash()
{
    HashMap<uint32_t, unsigned, IntHash<uint32_t>, WTF::UnsignedWithZeroKeyHashTraits<uint32_t>> indicesByHash;
    for (unsigned index = 0;; ++index) {
        String name = makeString('a', index);
        unsigned hash = StringHasher::computeHashAndMaskTop8Bits(name.span8());
        auto added = indicesByHash.add(hash, index);
        if (!added.isNewEntry)
            return { makeString('a', added.iterator->value), name, hash };
    }
}

static constexpr ASCIILiteral namesWithOneHashTest = "program-identifiers/names-with-one-hash-have-two-numbers"_s;

static Vector<char> createProgramWithNamesOfOneHash()
{
    NamesWithOneHash names = findNamesWithOneHash();
    StringBuilder builder;
    builder.append("layout L0 name=\"Names\" fields=[{key=\""_s, names.first, "\" declared={type=number}}, {key=\""_s, names.second, "\" declared={type=number}}]\n"
        "variable g0 name=\"kept\" module=m0 declared={type=anything} initialization=Undefined\n"
        "module m0 path=\"/main.js\" displayPath=\"main.js\" body=f0 exports=[{name=\"kept\" variable=g0}]\n"
        "entry module=m0 hostReads=[{exportName=\"kept\"}]\n"
        "function f0 name=\"main\" kind=Module results=[{type=anything}] {\n"
        "  b0():\n"
        "    v0 = Integer integer=1\n"
        "    v1 = NewObject -, v0, v0 layout=L0 fields=[0, 1]\n"
        "    PutModuleVariable v1 variable=g0\n"
        "    Return\n"
        "}\n"_s);
    return charactersOfProgram(builder.toString());
}

static ASCIILiteral programWithNamesOfOneHash()
{
    static NeverDestroyed<Vector<char>> text(createProgramWithNamesOfOneHash());
    return ASCIILiteral::fromLiteralUnsafe(text->span().data());
}

// Relies on: two names of one hash differ in their text, and the probe compares the text, so an atom finds its own number among the names of its hash, whichever of their slots are filled.
static void checkNamesWithOneHashHaveTwoNumbers(LoadedProgram& program)
{
    VM& vm = program.vm();
    ProgramIdentifiers& table = *vm.aotState().identifiers;
    NamesWithOneHash names = findNamesWithOneHash();
    uint32_t numbers[] = { findNumber(PropertyKeyKind::Text, names.first), findNumber(PropertyKeyKind::Text, names.second) };
    for (uint32_t number : numbers)
        AOT_TEST_CHECK(imageText().stringRecords()[number].hash() == names.hash && !imageText().tryGetUid(number));

    // The table has one slot for a hash. Every other name of that hash is listed behind the slots.
    IdentifierTable byHash(Image::current()->programTables().identifiersByHash());
    std::optional<uint32_t> numberInSlot = byHash.inSlotFor(names.hash);
    AOT_TEST_CHECK(numberInSlot);
    for (uint32_t number : numbers) {
        bool isListedBehindSlots = std::ranges::any_of(byHash.others(), [&](const IdentifierTable::Key& other) {
            return other.hash == names.hash && other.number == number;
        });
        AOT_TEST_CHECK(isListedBehindSlots == (numberInSlot != number));
    }

    Identifier atoms[] = { Identifier::fromString(vm, names.first), Identifier::fromString(vm, names.second) };
    AOT_TEST_CHECK(atoms[0].impl() != atoms[1].impl() && atoms[0].impl()->existingHash() == names.hash && atoms[1].impl()->existingHash() == names.hash);
    // A name that is listed behind the slots is asked first: the probe then meets the empty slot of a name with the same hash and another text, and must leave it empty.
    unsigned askedFirst = numberInSlot == numbers[0] ? 1 : 0;
    unsigned askedSecond = 1 - askedFirst;
    AOT_TEST_CHECK(table.numberOf(atoms[askedFirst].impl()) == numbers[askedFirst]);
    AOT_TEST_CHECK(imageText().tryGetUid(numbers[askedFirst]) == atoms[askedFirst].impl() && !imageText().tryGetUid(numbers[askedSecond]));
    AOT_TEST_CHECK(table.numberOf(atoms[askedSecond].impl()) == numbers[askedSecond]);
    for (unsigned index = 0; index < 2; ++index) {
        AOT_TEST_CHECK(imageText().tryGetUid(numbers[index]) == atoms[index].impl());
        AOT_TEST_CHECK(table.numberOf(atoms[index].impl()) == numbers[index]);
        AOT_TEST_CHECK(table.uid(numbers[index]) == atoms[index].impl());
    }
}

static void testNamesWithOneHashHaveTwoNumbers()
{
    runWithLoadedProgram(namesWithOneHashTest, programWithNamesOfOneHash(), checkNamesWithOneHashHaveTwoNumbers);
}

// Relies on: a symbol of Symbol.for() is one for the process, so its slot holds the symbol of the registry, every VM reads that slot, and a VM that did not fill it learns the number before its first Instance.
static void testRegisteredSymbolIsOneForTheProcess(LoadedProgram& program)
{
    static constexpr ASCIILiteral key = "registeredByTheProgram"_s;
    ProgramIdentifiers& table = *program.vm().aotState().identifiers;
    uint32_t number = findNumber(PropertyKeyKind::RegisteredSymbol, key);

    UniquedStringImpl* symbol = table.uid(number);
    AOT_TEST_CHECK(symbol->isSymbol() && static_cast<SymbolImpl*>(symbol)->isRegistered());
    AOT_TEST_CHECK(SymbolRegistry::symbolForKey(*String(key).impl()).ptr() == symbol);
    AOT_TEST_CHECK(imageText().tryGetUid(number) == symbol && !table.symbols().find(number));
    AOT_TEST_CHECK(table.numberOf(symbol) == number);

    RefPtr<VM> otherVM = VM::create();
    Thread::create("program-identifiers-tests"_s, [&] {
        JSLockHolder locker(*otherVM);
        ProgramIdentifiers& tableOfOtherVM = *otherVM->aotState().identifiers;
        AOT_TEST_CHECK(&tableOfOtherVM != &table && tableOfOtherVM.uid(number) == symbol);
        AOT_TEST_CHECK(SymbolRegistry::symbolForKey(*String(key).impl()).ptr() == symbol);
        AOT_TEST_CHECK(Instance::of(JSGlobalObject::createWithCustomMethodTable(*otherVM, JSGlobalObject::createStructure(*otherVM, jsNull()), program.realm()->globalObjectMethodTable())));
        AOT_TEST_CHECK(tableOfOtherVM.numberOf(symbol) == number);
    })->waitForCompletion();
    {
        JSLockHolder locker(*otherVM);
        otherVM = nullptr;
    }

    // The other VM is gone. The slot has a reference of its own, so the registry still has the symbol.
    AOT_TEST_CHECK(table.uid(number) == symbol && SymbolRegistry::symbolForKey(*String(key).impl()).ptr() == symbol);
}

template<LoadedProgramTest body>
static constexpr void (*withTextNames)() = runNativeTestWithLoadedProgram<programIdentifiersTests, programWithTextNames, body>;

template<LoadedProgramTest body>
static constexpr void (*withEngineNames)() = runNativeTestWithLoadedProgram<programIdentifiersTests, programWithEngineNames, body>;

template<LoadedProgramTest body>
static constexpr void (*withSymbols)() = runNativeTestWithLoadedProgram<programIdentifiersTests, programWithSymbols, body>;

template<LoadedProgramTest body>
static constexpr void (*withRegisteredSymbol)() = runNativeTestWithLoadedProgram<programIdentifiersTests, programWithRegisteredSymbol, body>;

std::span<const NativeTest> programIdentifiersTests()
{
    static constexpr NativeTest tests[] = {
        { "program-identifiers/atom-of-number-is-atom-of-table"_s, withTextNames<testAtomOfNumberIsAtomOfTable> },
        { "program-identifiers/unnamed-number-zero"_s, withTextNames<testUnnamedNumberZero> },
        { "program-identifiers/reader-sees-null-or-complete-entry"_s, withTextNames<testReaderSeesNullOrCompleteEntry> },
        { "program-identifiers/name-outside-program-has-no-number"_s, withTextNames<testNameOutsideProgramHasNoNumber> },
        { "program-identifiers/names-of-one-bucket"_s, withTextNames<testNamesOfOneBucket> },
        { "program-identifiers/native-text-finds-its-name"_s, withTextNames<testNativeTextFindsItsName> },
        { "program-identifiers/name-of-engine-is-the-engines-atom"_s, withEngineNames<testNameOfEngineIsTheEnginesAtom> },
        { "program-identifiers/table-of-identifiers"_s, testTableOfIdentifiers },
        { "program-identifiers/symbol-is-created-once"_s, withSymbols<testSymbolIsCreatedOnce> },
        { "program-identifiers/empty-text-is-the-engines"_s, withSymbols<testEmptyTextIsTheEngines> },
        { tableOfSymbolsGrowsTest, testTableOfSymbolsGrows },
        { "program-identifiers/atom-made-before-first-use-is-taken"_s, withTextNames<testAtomMadeBeforeFirstUseIsTaken> },
        { "program-identifiers/atom-made-first-from-a-wide-string-is-taken"_s, withTextNames<testAtomMadeFirstFromWideStringIsTaken> },
        { namesWithOneHashTest, testNamesWithOneHashHaveTwoNumbers },
        { "program-identifiers/registered-symbol-is-one-for-the-process"_s, withRegisteredSymbol<testRegisteredSymbolIsOneForTheProcess> },
    };
    return tests;
}

} // namespace JSC::AOT

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
