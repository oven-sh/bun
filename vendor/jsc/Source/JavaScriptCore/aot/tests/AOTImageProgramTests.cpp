/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#include "config.h"

#if ENABLE(AOT)

#include "AOTBodyFactsForTables.h"
#include "AOTCompileQueue.h"
#include "AOTConvention.h"
#include "AOTIRParser.h"
#include "AOTImage.h"
#include "AOTImageBuilder.h"
#include "AOTImageTestSupport.h"
#include "AOTLoadedProgramTestSupport.h"
#include "AOTModuleHost.h"
#include "AOTNumbering.h"
#include "AOTOperationCallScope.h"
#include "AOTProgramFile.h"
#include "AOTProgramIdentifiers.h"
#include "AOTProgramTables.h"
#include "AOTRegExpCompiler.h"
#include "AOTRegExpRequests.h"
#include "AOTSchemaRuntimeOperations.h"
#include "AOTStages.h"
#include "AOTVector.h"
#include "AOTWasmInterface.h"
#include "ErrorInstance.h"
#include "FreeList.h"
#include "GlobalObjectMethodTable.h"
#include "JSCInlines.h"
#include "JSGlobalObject.h"
#include "JSLock.h"
#include "LocalAllocator.h"
#include "ObjectConstructor.h"
#include "TopExceptionScope.h"
#include "VM.h"
#include <algorithm>
#include <array>
#include <bit>
#include <initializer_list>
#include <memory>
#include <optional>
#include <span>
#include <stdio.h>
#include <utility>
#include <wtf/BitSet.h>
#include <wtf/DataLog.h>
#include <wtf/HexNumber.h>
#include <wtf/StdLibExtras.h>
#include <wtf/Threading.h>
#include <wtf/text/AtomStringImpl.h>
#include <wtf/text/CString.h>
#include <wtf/text/MakeString.h>
#include <wtf/text/StringBuilder.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::AOT::ImageTests {

using RegExpFlags = OptionSet<Yarr::Flags>;

namespace {

struct ParsedProgram {
    BuildContext context;
    std::unique_ptr<Typed::Program> program;

    ParsedProgram(const String& text, const TestOptions& = { });
};

struct CompiledWholeProgram {
    PreparedProgram prepared;
    CompiledProgram units;

    explicit CompiledWholeProgram(ParsedProgram&);
};

struct PatternUse {
    UTF8CString bytes;
    RegExpFlags flags { };
};

struct CompiledRequests {
    ParsedProgram parsed;
    CompiledWholeProgram code;
    ImageNumbers numbers;
    const RegExpRequests& requests;
    CompiledRegExps regExps;

    CompiledRequests(const Vector<PatternUse>&, const TestOptions& = { });

    const Typed::Program& program() const { return *code.prepared.program; }
    String textOf(const RegExpRequest& request) const { return program().strings.toWTFString(request.pattern); }
};

} // anonymous namespace

ParsedProgram::ParsedProgram(const String& text, const TestOptions& options)
    : context(wireOptions(options))
    , program(Typed::parseProgram(text, context))
{
    AOT_TEST_CHECK(context.threadCount() == options.threadCount);
    AOT_TEST_CHECK(program);
}

static void checkBuildHasNoErrors(BuildContext& context, const Typed::Program* program)
{
    if (!context.diagnostics().hasErrors())
        return;
    context.diagnostics().finish(program);
    Typed::printDiagnostics(context.diagnostics(), WTF::dataFile());
    failNativeTest(__FILE__, __LINE__, "the build reports no error");
}

CompiledWholeProgram::CompiledWholeProgram(ParsedProgram& parsed)
{
    BuildContext& context = parsed.context;
    prepared.program = WTF::move(parsed.program);
    prepared.mechanisms = Typed::mechanismsOfProcess();
    bool isPrepared = prepareProgram(prepared, context);
    checkBuildHasNoErrors(context, prepared.program.get());
    AOT_TEST_CHECK(isPrepared);

    units = compileQueuedUnits(*prepared.compileInputs, prepared.program->types, context);
    checkBuildHasNoErrors(context, prepared.program.get());
    AOT_TEST_CHECK(units.succeeded && !units.functions.isEmpty());
}

static std::span<const uint8_t> bytesOf(const UTF8CString& bytes)
{
    return byteCast<uint8_t>(bytes.span());
}

static void appendQuoted(StringBuilder& text, std::span<const uint8_t> bytes)
{
    text.append('"');
    for (uint8_t byte : bytes)
        text.append("\\x"_s, hex(byte, 2));
    text.append('"');
}

static void appendFlags(StringBuilder& text, RegExpFlags flags)
{
    static constexpr std::array<std::pair<Yarr::Flags, ASCIILiteral>, 8> names { {
        { Yarr::Flags::HasIndices, "HasIndices"_s }, { Yarr::Flags::Global, "Global"_s }, { Yarr::Flags::IgnoreCase, "IgnoreCase"_s }, { Yarr::Flags::Multiline, "Multiline"_s },
        { Yarr::Flags::DotAll, "DotAll"_s }, { Yarr::Flags::Unicode, "Unicode"_s }, { Yarr::Flags::UnicodeSets, "UnicodeSets"_s }, { Yarr::Flags::Sticky, "Sticky"_s },
    } };
    if (flags.isEmpty())
        return;
    text.append(" regExpFlags=["_s);
    ASCIILiteral separator = ""_s;
    for (auto [flag, name] : names) {
        if (!flags.contains(flag))
            continue;
        text.append(separator, name);
        separator = ", "_s;
    }
    text.append(']');
}

static String patternsText(const Vector<PatternUse>& uses)
{
    StringBuilder text;
    text.append("module m0 path=\"main.js\" displayPath=\"main.js\" body=f0\nentry\n"_s);
    text.append("function f0 name=\"main\" kind=Module results=[{type=anything}] {\n  b0():\n"_s);
    text.append("    v0 = Builtin builtin=GlobalThis\n    v1 = PropGet v0 key=\"sink\" [isFreeName]\n"_s);
    for (size_t i = 0; i < uses.size(); ++i) {
        text.append("    v"_s, 2 * i + 2, " = NewRegExp pattern="_s);
        appendQuoted(text, bytesOf(uses[i].bytes));
        appendFlags(text, uses[i].flags);
        text.append("\n    v"_s, 2 * i + 3, " = Call v1, -, v"_s, 2 * i + 2, '\n');
    }
    text.append("    Return\n}\n"_s, runtimeFunctionsText(1));
    return text.toString();
}

static const RegExpRequests& collectRegExpRequests(CompiledWholeProgram& code, ImageNumbers& numbers, BuildContext& context)
{
    NumberingInputs inputs { *code.prepared.program, *code.prepared.facts, *code.prepared.plan, code.units.functions };
    GatheredMentions mentions = gatherMentions(inputs, context);
    NamesOfTables tables(*code.prepared.program);
    ImageNumbersBuilder builder { inputs, mentions, tables, numbers, context };
    builder.collectRegExpRequests();
    checkBuildHasNoErrors(context, code.prepared.program.get());
    return numbers.regExpRequests();
}

CompiledRequests::CompiledRequests(const Vector<PatternUse>& uses, const TestOptions& options)
    : parsed(patternsText(uses), options)
    , code(parsed)
    , requests(collectRegExpRequests(code, numbers, parsed.context))
    , regExps(compileRegExps(program(), requests, parsed.context))
{
    AOT_TEST_CHECK(regExps.results.size() == requests.all().size());
}

static const RegExpRequest& requestFor(const CompiledRequests& compiled, const String& pattern, RegExpFlags flags = { })
{
    std::span<const RegExpRequest> requests = compiled.requests.all();
    auto request = std::ranges::find_if(requests, [&](const RegExpRequest& candidate) {
        return compiled.textOf(candidate) == pattern && candidate.flags == flags;
    });
    AOT_TEST_CHECK(request != requests.end());
    return *request;
}

static void testInsignificantFlags()
{
    CompiledRequests compiled({ { "a"_s }, { "a"_s, Yarr::Flags::Global }, { "a"_s, Yarr::Flags::IgnoreCase } });
    AOT_TEST_CHECK(compiled.requests.all().size() == 2);
    const RegExpRequest& plain = requestFor(compiled, "a"_s);
    for (const RegExpRequest& request : compiled.requests.all())
        AOT_TEST_CHECK(!request.flags.contains(Yarr::Flags::Global));

    Typed::RegExpRecordID record = compiled.requests.recordOf(plain.pattern, { });
    AOT_TEST_CHECK(record);
    AOT_TEST_CHECK(&compiled.requests.at(record) == &plain);
    AOT_TEST_CHECK(compiled.requests.recordOf(plain.pattern, Yarr::Flags::Global) == record);
    Typed::RegExpRecordID recordIgnoringCase = compiled.requests.recordOf(plain.pattern, Yarr::Flags::IgnoreCase);
    AOT_TEST_CHECK(recordIgnoringCase && recordIgnoringCase != record);
    AOT_TEST_CHECK(!compiled.requests.recordOf(plain.pattern, Yarr::Flags::Multiline));
}

#if ENABLE(WEBASSEMBLY_OMGJIT)

namespace {

} // anonymous namespace

#endif // ENABLE(WEBASSEMBLY_OMGJIT)

static constexpr ASCIILiteral functionsWithOwnSpaces =
    "function f1 name=\"addsConstant\" parameters=[{type=number}] results=[{type=number}] {\n"
    "  b0(v0: number):\n"
    "    v1 = Double number=0.1\n"
    "    v2 = Add v0, v1\n"
    "    Return v2\n"
    "}\n"
    "function f2 name=\"makesRegExp\" results=[{type=anything}] {\n"
    "  b0():\n"
    "    v0 = NewRegExp pattern=\"ab+c\"\n"
    "    Return v0\n"
    "}\n"_s;

static void appendFunctionWithSwitch(StringBuilder& text, unsigned function)
{
    constexpr unsigned numberOfCases = 8;
    text.append("function f"_s, function, " name=\"switches\" parameters=[{type=anything}] results=[{type=anything}] {\n  b0(v0: anything):\n    Switch v0 cases=["_s);
    for (unsigned i = 0; i < numberOfCases; ++i)
        text.append(i ? ", "_s : ""_s, i);
    text.append("] -> "_s);
    for (unsigned i = 0; i < numberOfCases; ++i)
        text.append("case b"_s, i + 1, "(), "_s);
    text.append("otherwise b"_s, numberOfCases + 1, "()\n"_s);
    for (unsigned i = 0; i < numberOfCases; ++i)
        text.append("  b"_s, i + 1, "():\n    v"_s, i + 1, " = PropGet v0 key=\"k"_s, i, "\"\n    Return v"_s, i + 1, '\n');
    text.append("  b"_s, numberOfCases + 1, "():\n    Return v0\n}\n"_s);
}

static void appendFunctionWithAccesses(StringBuilder& text, unsigned function)
{
    text.append("function f"_s, function, " name=\"f"_s, function, "\" parameters=[{type=anything}] results=[{type=anything}] {\n  b0(v0: anything):\n"_s);
    text.append("    v1 = PropGet v0 key=\"a\"\n    v2 = PropGet v1 key=\"b\"\n    v3 = PropGet v2 key=\"c\"\n"_s);
    text.append("    v4 = Integer integer="_s, function, "\n    v5 = Call v3, v2, v4, v1, v1, v1, v1, v1, v1, v1, v1\n    Return v5\n}\n"_s);
}

static void appendFunctionThatCallsItself(StringBuilder& text, unsigned function)
{
    text.append("function f"_s, function, " name=\"callsItself\" parameters=[{type=anything}] results=[{type=anything}] {\n  b0(v0: anything):\n"_s);
    text.append("    v1 = ToBoolean v0\n    Branch v1 -> taken b1(), notTaken b2()\n  b1():\n    v2 = PropGet v0 key=\"next\"\n"_s);
    text.append("    v3 = CallDirect v2 function=f"_s, function, "\n    v4 = CallDirect v3 function=f"_s, function, "\n    Return v4\n  b2():\n    Return v0\n}\n"_s);
}

static void appendFunctionWithArrayLiteral(StringBuilder& text, unsigned function)
{
    constexpr unsigned numberOfElements = maxArrayElementsInRegisters + 1;
    static_assert(numberOfElements <= maxArrayLengthInStubKey);
    text.append("function f"_s, function, " name=\"listsValues\" parameters=[{type=anything}] results=[{type=anything}] {\n  b0(v0: anything):\n    v1 = NewArray "_s);
    for (unsigned i = 0; i < numberOfElements; ++i)
        text.append(i ? ", v0"_s : "v0"_s);
    text.append(" contents=anything\n    Return v1\n}\n"_s);
}

static String programUsingSymbolSpaces()
{
    constexpr unsigned functionWithSwitch = 3;
    constexpr unsigned functionThatCallsItself = 4;
    constexpr unsigned functionWithArrayLiteral = 5;
    constexpr unsigned lastFunction = functionWithArrayLiteral + 40;
    StringBuilder text;
    text.append("module m0 path=\"main.js\" displayPath=\"main.js\" body=f0\nentry\n"_s);
    text.append("function f0 name=\"main\" kind=Module results=[{type=anything}] {\n  b0():\n"_s);
    text.append("    v0 = Builtin builtin=GlobalThis\n    v1 = PropGet v0 key=\"sink\" [isFreeName]\n"_s);
    for (unsigned function = 1; function <= lastFunction; ++function) {
        text.append("    v"_s, 2 * function, " = NewClosure function=f"_s, function, '\n');
        text.append("    v"_s, 2 * function + 1, " = Call v1, -, v"_s, 2 * function, '\n');
    }
    text.append("    Return\n}\n"_s, functionsWithOwnSpaces);
    appendFunctionWithSwitch(text, functionWithSwitch);
    appendFunctionThatCallsItself(text, functionThatCallsItself);
    appendFunctionWithArrayLiteral(text, functionWithArrayLiteral);
    for (unsigned function = functionWithArrayLiteral + 1; function <= lastFunction; ++function)
        appendFunctionWithAccesses(text, function);
    text.append(runtimeFunctionsText(lastFunction + 1));
    return text.toString();
}

static BuiltImage buildWholeProgram(ParsedProgram& parsed)
{
    BuildContext& context = parsed.context;
    CompiledWholeProgram code(parsed);
    Typed::Program& program = *code.prepared.program;
    BodyFactsForTables bodyFacts = collectBodyFactsForTables(program, *code.prepared.plan, code.units.functions, context);
    checkBuildHasNoErrors(context, &program);

    BuiltImage built = buildImage(ImageInputs {
        .program = program,
        .facts = *code.prepared.facts,
        .plan = *code.prepared.plan,
        .stubCatalog = *code.prepared.stubCatalog,
        .functions = WTF::move(code.units.functions),
        .bodyFacts = WTF::move(bodyFacts),
        .entriesUsedByFunctions = code.units.entriesUsed,
    }, context);
    checkBuildHasNoErrors(context, &program);
    AOT_TEST_CHECK(Image::check(AlignedBytes(built.image.span()).span(), testIdentity) == Wire::ImageVerdict::Accepted);
    return built;
}

static void testSymbolSpacesOfProgram()
{
    using enum SymbolSpace;
    WTF::BitSet<numberOfSymbolSpaces> usedSpaces;
    auto addSpacesOf = [&](std::span<const Relocation> relocations) {
        for (const Relocation& relocation : relocations)
            usedSpaces.set(static_cast<size_t>(relocation.space));
    };
    ParsedProgram parsed(programUsingSymbolSpaces());
    BuiltImage built = buildWholeProgram(parsed);
    bool mentionsRegExp = false;
    for (const CompiledCode& function : built.functions) {
        addSpacesOf(function.body.relocations);
        mentionsRegExp |= std::ranges::any_of(function.body.mentions, [](const Mention& mention) {
            return mention.space == NumberSpace::RegExp;
        });
    }
    addSpacesOf(built.sharedCode.blob.code.relocations);
    addSpacesOf(built.sharedCode.argumentThunks.code.relocations);
    for (SymbolSpace space : { Function, Stub, ArgumentThunk, Constant, JumpTable, Number, InstanceWord }) {
        if (!usedSpaces.get(static_cast<size_t>(space)))
            dataLogLn("no relocation names symbol space ", static_cast<size_t>(space));
        AOT_TEST_CHECK(usedSpaces.get(static_cast<size_t>(space)));
    }
    AOT_TEST_CHECK(mentionsRegExp);
}

static constexpr ASCIILiteral programForOneInstance = "module m0 path=\"main.js\" displayPath=\"main.js\" body=f0\n"
    "entry\n"
    "function f0 name=\"main\" kind=Module results=[{type=anything}] {\n"
    "  b0():\n"
    "    Return\n"
    "}\n"_s;

static JSGlobalObject* createRealmWithHostOf(LoadedProgram& program, VM& vm)
{
    JSGlobalObject* realm = JSGlobalObject::createWithCustomMethodTable(vm, JSGlobalObject::createStructure(vm, jsNull()), program.realm()->globalObjectMethodTable());
    AOT_TEST_CHECK(realm->globalObjectMethodTable()->moduleHost);
    return realm;
}

static JSGlobalObject* createRealmWithHostOf(LoadedProgram& program)
{
    return createRealmWithHostOf(program, program.vm());
}

static void testSecondRealmHasNoInstance(LoadedProgram& program)
{
    AOT_TEST_CHECK(!(Image::current()->programTables().flags & ProgramTables::mayRunInMultipleInstances));
    JSGlobalObject* second = createRealmWithHostOf(program);
    AOT_TEST_CHECK(!Instance::of(second));
    AOT_TEST_CHECK(Instance::of(program.realm()) == &program.instance());

    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(program.vm());
    AOT_TEST_CHECK(!AOT::importModule(second, ModuleID(0u), std::nullopt));
    AOT_TEST_CHECK(scope.exception());
    auto* error = dynamicDowncast<ErrorInstance>(scope.exception()->value());
    AOT_TEST_CHECK(error && error->errorType() == ErrorType::SyntaxError);
    scope.clearException();
}

static void testRealmAfterCollectedRealm(LoadedProgram& program)
{
    RefPtr<VM> vm = VM::create();
    Thread::create("AOT realm test"_s, [&] {
        JSLockHolder locker(*vm);
        AOT_TEST_CHECK(Instance::of(createRealmWithHostOf(program, *vm)));
        AOT_TEST_CHECK(!Instance::of(createRealmWithHostOf(program, *vm)));
    })->waitForCompletion();

    JSLockHolder locker(*vm);
    vm->heap.collectNow(Sync, CollectionScope::Full);
    AOT_TEST_CHECK(Instance::of(createRealmWithHostOf(program, *vm)));
    vm = nullptr;
}

static void testRealmAfterRetiredRealm(LoadedProgram& program)
{
    AOT_TEST_CHECK(!(Image::current()->programTables().flags & ProgramTables::mayRunInMultipleInstances));
    program.realm()->setMicrotaskRunnability(QueuedTaskResult::Discard);
    Instance* second = Instance::of(createRealmWithHostOf(program));
    AOT_TEST_CHECK(second);
    AOT_TEST_CHECK(second != &program.instance());
    AOT_TEST_CHECK(second->state);
    AOT_TEST_CHECK(second->state != program.instance().state);
    AOT_TEST_CHECK(!Instance::of(createRealmWithHostOf(program)));
}

// Only this program has the names of its four fields: none is a static atom of the engine or a name of the BuiltinTable, so no start of a VM makes
// the atom of one or fills its slot in the image. Each test below runs in a process of its own and is the first there to ask under a name.
static constexpr ASCIILiteral literalThatNamesAField = "literalThatNamesAField"_s;
static constexpr ASCIILiteral fieldWithALongName = "fieldWithALongName"_s;
static constexpr ASCIILiteral firstFieldNothingUses = "firstFieldNothingUses"_s;
static constexpr ASCIILiteral secondFieldNothingUses = "secondFieldNothingUses"_s;

static constexpr ASCIILiteral programWithNamesOfItsOwn = R"IR(layout L0 fields=[{key="literalThatNamesAField" declared={type=anything} flags=[IsRequired]}, {key="fieldWithALongName" declared={type=anything} flags=[IsRequired]}, {key="firstFieldNothingUses" declared={type=anything} flags=[IsRequired]}, {key="secondFieldNothingUses" declared={type=anything} flags=[IsRequired]}]
module m0 path="/main.js" displayPath="main.js" body=f0
entry module=m0
function f0 name="main" kind=Module results=[{type=anything}] {
    v0 = Builtin builtin=GlobalThis
    v1 = PropGet v0 key="registry" [isFreeName]
    v2 = NewClosure function=f1
    PropSet v1, v2 key="returnLiteral" mode=Strict
    v4 = NewClosure function=f2
    PropSet v1, v4 key="makeRecord" mode=Strict
    v6 = NewClosure function=f3
    PropSet v1, v6 key="readByKey" mode=Strict
    Return
}
function f1 name="returnLiteral" results=[{type=anything}] {
    v0 = String string="literalThatNamesAField"
    Return v0
}
function f2 name="makeRecord" parameters=[{type=anything}, {type=anything}, {type=anything}, {type=anything}] results=[{type=anything}] {
    v4 = NewObject -, v0, v1, v2, v3 layout=L0 fields=[0, 1, 2, 3]
    v5 = FinishObject v4
    Return v5
}
function f3 name="readByKey" parameters=[{type=anything}, {type=anything}] results=[{type=anything}] {
    v2 = ElemGet v0, v1
    Return v2
}
)IR"_s;

static uint32_t numberOfNameWithoutAtom(ASCIILiteral name)
{
    const ImageText& imageText = Image::current()->text();
    String text { name };
    std::optional<uint32_t> number = imageText.numberOfText(text, text.hash());
    AOT_TEST_CHECK(number && imageText.hasCharacters(*number));
    AOT_TEST_CHECK(!imageText.tryGetUid(*number) && !AtomStringImpl::lookUp(name.span8()));
    return *number;
}

static JSString* createKeyWithoutAtom(VM& vm, ASCIILiteral name)
{
    numberOfNameWithoutAtom(name);
    return jsString(vm, RefPtr<StringImpl> { StringImpl::create(name.span8()) });
}

static JSObject* functionsOfProgram(JSGlobalObject* realm)
{
    VM& vm = realm->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSObject* registry = constructEmptyObject(realm);
    realm->putDirect(vm, Identifier::fromString(vm, "registry"_s), registry);
    evaluateModuleSynchronously(realm, ModuleID(0u));
    AOT_TEST_CHECK(!scope.exception());
    return registry;
}

static JSValue callFunctionOfProgram(JSGlobalObject* realm, JSObject* functions, ASCIILiteral name, std::initializer_list<JSValue> arguments = { })
{
    VM& vm = realm->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue function = functions->getDirect(vm, Identifier::fromString(vm, name));
    AOT_TEST_CHECK(function && function.isCallable());
    MarkedArgumentBuffer list;
    for (JSValue argument : arguments)
        list.append(argument);
    JSValue result = JSC::call(realm, function, list, "the program stores its functions"_s);
    AOT_TEST_CHECK(!scope.exception());
    return result;
}

static JSObject* makeRecord(JSGlobalObject* realm, JSObject* functions)
{
    JSValue record = callFunctionOfProgram(realm, functions, "makeRecord"_s, { jsNumber(1), jsNumber(2), jsNumber(3), jsNumber(4) });
    AOT_TEST_CHECK(record.isObject());
    return asObject(record);
}

// Fails if the slot of a name owns no reference to its atom: the atom then dies with the cell of the VM that ended.
static void testSlotOutlivesVM(LoadedProgram& program)
{
    // A thread of WTF can have less stack than a VM with an image keeps from its program.
    constexpr size_t sizeOfStack = 4 * MB;
    const ImageText& imageText = Image::current()->text();
    uint32_t number = numberOfNameWithoutAtom(literalThatNamesAField);
    Thread::create("AOT slot test"_s, [&] {
        RefPtr<VM> vm = VM::create();
        JSLockHolder locker(*vm);
        JSGlobalObject* realm = createRealmWithHostOf(program, *vm);
        AOT_TEST_CHECK(Instance::of(realm));
        JSObject* functions = functionsOfProgram(realm);
        // The slot is empty, so the stub leaves the cell of the literal to C++, which makes the atom and fills the slot.
        AOT_TEST_CHECK(!imageText.tryGetUid(number));
        JSValue literal = callFunctionOfProgram(realm, functions, "returnLiteral"_s);
        AOT_TEST_CHECK(literal.isString());
        StringImpl* text = asString(literal)->tryGetValueImpl();
        AOT_TEST_CHECK(text && text == imageText.tryGetUid(number));
        vm->heap.collectNow(Sync, CollectionScope::Full);
        vm = nullptr;
    }, ThreadType::Unknown, Thread::defaultQOS, Thread::defaultSchedulingPolicy, StackAllocationSpecification::RequestSize(sizeOfStack))->waitForCompletion();

    VM& vm = program.vm();
    UniquedStringImpl* uid = vm.aotState().identifiers->uid(number);
    AOT_TEST_CHECK(uid && uid->isAtom() && StringView { *uid } == literalThatNamesAField);
    AOT_TEST_CHECK(Identifier::fromString(vm, literalThatNamesAField).impl() == uid);
}

static bool hasStringCellAtHand(LoadedProgram& program)
{
    void* allocator = program.instance().runtime.constants.stringAllocator;
    return std::bit_cast<FreeList*>(static_cast<char*>(allocator) + LocalAllocator::offsetOfFreeList())->allocationWillSucceed();
}

// Fails if the image counts the atom that it makes for a name: every thread that uses the name would then write the one count.
static void testAtomMadeForNameIsNeverCounted(LoadedProgram& program)
{
    VM& vm = program.vm();
    uint32_t number = numberOfNameWithoutAtom(literalThatNamesAField);
    UniquedStringImpl* uid = vm.aotState().identifiers->uid(number);
    AOT_TEST_CHECK(uid && uid->isAtom() && uid->isStatic() && StringView { *uid } == literalThatNamesAField);
    AOT_TEST_CHECK(AtomStringImpl::lookUp(literalThatNamesAField.span8()).get() == uid);
    uint32_t countBefore = uid->refCount();
    {
        Identifier name = Identifier::fromUid(vm, uid);
        String copy { name.impl() };
        AOT_TEST_CHECK(uid->refCount() == countBefore);
    }
    AOT_TEST_CHECK(uid->refCount() == countBefore);
}

// Fails if the stub that makes the cell of a string constant stores the atom of a name into the cell without counting a reference for it.
static void testCellOfNameCountsItsReference(LoadedProgram& program)
{
    VM& vm = program.vm();
    JSGlobalObject* realm = program.realm();
    const ImageText& imageText = Image::current()->text();
    uint32_t number = numberOfNameWithoutAtom(literalThatNamesAField);
    JSObject* functions = functionsOfProgram(realm);
    AOT_TEST_CHECK(!imageText.tryGetUid(number));
    // An atom that the image makes is never counted. One that the process had before the first use is, and the slot takes that one.
    Ref<AtomStringImpl> atomOfProcess = AtomStringImpl::add(literalThatNamesAField.span8()).releaseNonNull();
    // The stub makes the cell only of a slot that is filled, and only while the allocator has a cell at hand. Else C++ makes it, and C++ counts.
    UniquedStringImpl* uid = vm.aotState().identifiers->uid(number);
    AOT_TEST_CHECK(uid == atomOfProcess.ptr() && !uid->isStatic() && imageText.tryGetUid(number) == uid);
    DeferGC deferGC(vm);
    while (!hasStringCellAtHand(program))
        jsNontrivialString(vm, "a string that takes a cell"_s);

    uint32_t countBefore = uid->refCount();
    JSValue literal = callFunctionOfProgram(realm, functions, "returnLiteral"_s);
    AOT_TEST_CHECK(literal.isString() && asString(literal)->tryGetValueImpl() == uid);
    AOT_TEST_CHECK(uid->refCount() == countBefore + 1);
}

static String textAround(ASCIILiteral name, unsigned offset, unsigned length)
{
    constexpr ASCIILiteral filler = "----------------------------------------------------------------"_s;
    unsigned lengthOfName = static_cast<unsigned>(name.length());
    AOT_TEST_CHECK(offset + lengthOfName <= length && length <= filler.length());
    return makeString(StringView { filler }.left(offset), name, StringView { filler }.left(length - offset - lengthOfName));
}

static void checkKeyThatSharesLongerStringIsNotKept(LoadedProgram& program, ASCIILiteral name, JSValue valueOfField, const Invocable<JSValue(JSString*)> auto& ask)
{
    constexpr unsigned lengthOfLongerString = 64;
    constexpr unsigned offsetOfKey = 16;
    VM& vm = program.vm();
    uint32_t number = numberOfNameWithoutAtom(name);
    String longer = textAround(name, offsetOfKey, lengthOfLongerString);
    Ref part = StringImpl::createSubstringSharingImpl(*longer.impl(), offsetOfKey, static_cast<unsigned>(name.length()));
    AOT_TEST_CHECK(part->isSubString() && !part->isAtom());
    JSString* key = jsNontrivialString(vm, part.ptr());

    AOT_TEST_CHECK(ask(key) == valueOfField);

    UniquedStringImpl* uid = vm.aotState().identifiers->uid(number);
    AOT_TEST_CHECK(uid != part.ptr() && key->tryGetValueImpl() == uid);
    AOT_TEST_CHECK(AtomStringImpl::ownsCharacters(*uid));
}

// Fails if the key's own string becomes the atom of the name: the slot then keeps that string for good, and the longer one that it shares.
static void testKeyThatSharesLongerStringIsNotKept(LoadedProgram& program)
{
    VM& vm = program.vm();
    JSGlobalObject* realm = program.realm();
    JSObject* functions = functionsOfProgram(realm);
    JSObject* record = makeRecord(realm, functions);

    // Compiled code asks the leaf operation first, and what the leaf asks the image makes the image's atom of the name.
    checkKeyThatSharesLongerStringIsNotKept(program, fieldWithALongName, jsNumber(2), [&](JSString* key) {
        return callFunctionOfProgram(realm, functions, "readByKey"_s, { record, key });
    });
    // Asked without the leaf, the operation makes an atom of the key's string. The atom table gives a string that shares another one a new atom,
    // with a copy of the characters (AtomStringImpl::ownsCharacters()).
    checkKeyThatSharesLongerStringIsNotKept(program, firstFieldNothingUses, jsNumber(3), [&](JSString* key) {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        auto read = callOperationFromTest(vm, operationAOTGetByValAndCache, &program.instance(), JSValue::encode(record), JSValue::encode(key));
        AOT_TEST_CHECK(!scope.exception() && !read.exception);
        return JSValue::decode(read.value);
    });
    // A store asked without the leaf has a line of its own that makes an atom of the key's string, in putByValAndCache().
    checkKeyThatSharesLongerStringIsNotKept(program, secondFieldNothingUses, jsNumber(7), [&](JSString* key) {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        auto stored = callOperationFromTest(vm, operationAOTPutByValAndCache, &program.instance(), JSValue::encode(record), JSValue::encode(key), JSValue::encode(jsNumber(7)));
        AOT_TEST_CHECK(!scope.exception() && !stored.exception);
        return callFunctionOfProgram(realm, functions, "readByKey"_s, { record, key });
    });
    // The leaf of a store makes the atom at its first ask, where the leaf of a read only looks for one: in nameOfKeyForLeaf().
    checkKeyThatSharesLongerStringIsNotKept(program, literalThatNamesAField, jsNumber(7), [&](JSString* key) {
        operationAOTPutByValGeneric(&program.instance(), record, key, JSValue::encode(jsNumber(7)));
        return callFunctionOfProgram(realm, functions, "readByKey"_s, { record, key });
    });
}

// Fails if one of the two operations answers "no property" under a key that has no atom without asking the image of the compiled object.
static void testKeyWithoutAtomAtSlowOperations(LoadedProgram& program)
{
    VM& vm = program.vm();
    JSGlobalObject* realm = program.realm();
    Instance* instance = &program.instance();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSObject* record = makeRecord(realm, functionsOfProgram(realm));

    // A stub asks a leaf operation first, which makes the atom. These are the operations as the callers that pass no leaf ask them.
    JSString* keyAskedWithIn = createKeyWithoutAtom(vm, firstFieldNothingUses);
    auto isIn = callOperationFromTest(vm, operationAOTInByValAndCache, instance, JSValue::encode(record), JSValue::encode(keyAskedWithIn));
    AOT_TEST_CHECK(!scope.exception() && !isIn.exception && isIn.value == 1);

    JSObject* below = constructEmptyObject(realm, record);
    JSString* keyReadBelow = createKeyWithoutAtom(vm, secondFieldNothingUses);
    auto read = callOperationFromTest(vm, operationAOTGetByValAndCache, instance, JSValue::encode(below), JSValue::encode(keyReadBelow));
    AOT_TEST_CHECK(!scope.exception() && !read.exception && JSValue::decode(read.value) == jsNumber(4));
}

#if OS(LINUX)
namespace {

} // anonymous namespace

#endif

std::span<const NativeTest> programInputTests();

std::span<const NativeTest> programInputTests()
{
    static constexpr NativeTest tests[] = {
        { "image/regexp-queue/insignificant-flags"_s, testInsignificantFlags },
        { "image/programs/symbol-spaces"_s, testSymbolSpacesOfProgram },
        { "image/instances/second-realm-has-no-instance"_s, runNativeTestWithLoadedProgram<programInputTests, programForOneInstance, testSecondRealmHasNoInstance> },
        { "image/instances/realm-after-collected-realm"_s, runNativeTestWithLoadedProgram<programInputTests, programForOneInstance, testRealmAfterCollectedRealm> },
        { "image/instances/realm-after-retired-realm"_s, runNativeTestWithLoadedProgram<programInputTests, programForOneInstance, testRealmAfterRetiredRealm> },
        { "image/instances/a-slot-outlives-a-vm"_s, runNativeTestWithLoadedProgram<programInputTests, programWithNamesOfItsOwn, testSlotOutlivesVM> },
        { "image/instances/an-atom-made-for-a-name-is-never-counted"_s, runNativeTestWithLoadedProgram<programInputTests, programWithNamesOfItsOwn, testAtomMadeForNameIsNeverCounted> },
        { "stubs/constants/a-cell-of-a-name-counts-its-reference"_s, runNativeTestWithLoadedProgram<programInputTests, programWithNamesOfItsOwn, testCellOfNameCountsItsReference> },
        { "image/instances/a-key-that-shares-a-longer-string-is-not-kept"_s, runNativeTestWithLoadedProgram<programInputTests, programWithNamesOfItsOwn, testKeyThatSharesLongerStringIsNotKept> },
        { "image/instances/a-key-without-an-atom-at-the-slow-operations"_s, runNativeTestWithLoadedProgram<programInputTests, programWithNamesOfItsOwn, testKeyWithoutAtomAtSlowOperations> },
#if OS(LINUX)
#endif
#if ENABLE(WEBASSEMBLY_OMGJIT)
#endif
    };
    return tests;
}

} // namespace JSC::AOT::ImageTests

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(AOT)
