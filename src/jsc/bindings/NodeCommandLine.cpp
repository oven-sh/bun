// What the runtime does differently when it was started as `node`.
#include "root.h"

#include "NodeCommandLine.h"

#include "BunClientData.h"
#include "BunProcess.h"
#include "ErrorCode.h"
#include "ErrorStackFrame.h"
#include "ErrorStackTrace.h"
#include "FormatStackTraceForJS.h"
#include "InternalModuleRegistry.h"
#include "ModuleHooks.h"
#include "NodeVM.h"
#include "PathInlines.h"
#include "ZigGlobalObject.h"
#include "wtf-bindings.h"
#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/ConsoleTypes.h>
#include <JavaScriptCore/DateConstructor.h>
#include <JavaScriptCore/DateInstance.h>
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/JSModuleLoader.h>
#include <JavaScriptCore/ObjectConstructor.h>
#include <JavaScriptCore/ParserError.h>

namespace Bun {
using namespace JSC;

// Mirrors `Goal` in src/js/internal/main/syntax.ts.
enum class Goal : int32_t {
    FunctionBody,
    CommonJS,
    Module,
};

static JSC_DECLARE_HOST_FUNCTION(jsFunctionCheckSyntax);
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionCheckSyntax, __attribute__((minsize)), (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    String code = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    String name = callFrame->argument(1).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    auto goal = static_cast<Goal>(callFrame->argument(2).asInt32());

    int lineOffset = 0;
    if (goal == Goal::CommonJS && globalObject->hasOverriddenModuleWrapper)
        code = tryMakeString(globalObject->m_moduleWrapperStart, code, globalObject->m_moduleWrapperEnd);
    else if (goal != Goal::Module) {
        code = tryMakeString(goal == Goal::CommonJS ? "(function(exports,require,module,__filename,__dirname){\n"_s : "(function(){\n"_s, code, "\n})"_s);
        lineOffset = -1;
    }
    if (code.isNull()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }

    auto sourceType = goal == Goal::Module ? SourceProviderSourceType::Module : SourceProviderSourceType::Program;
    SourceCode source(StringSourceProvider::create(code, SourceOrigin(), String(name), SourceTaintedOrigin::Untainted, TextPosition(), sourceType));
    ParserError error;
    if (goal == Goal::Module ? checkModuleSyntax(globalObject, source, error) : checkSyntax(vm, source, error))
        RELEASE_AND_RETURN(scope, JSValue::encode(jsUndefined()));
    RETURN_IF_EXCEPTION(scope, {});

    auto* exception = error.toErrorObject(globalObject, source, -1);
    RETURN_IF_EXCEPTION(scope, {});
    NodeVM::decorateParseErrorStack(globalObject, vm, exception, code, name, error, OrdinalNumber::fromZeroBasedInt(lineOffset));
    RETURN_IF_EXCEPTION(scope, {});
    throwException(globalObject, scope, exception);
    return {};
}

static constexpr std::array consoleMethodNames {
    "log"_s, "info"_s, "debug"_s, "warn"_s, "error"_s, "dir"_s, "time"_s, "timeEnd"_s, "timeLog"_s, "trace"_s, "assert"_s,
    "clear"_s, "count"_s, "countReset"_s, "group"_s, "groupEnd"_s, "table"_s, "dirxml"_s, "groupCollapsed"_s
};

extern "C" int32_t bun_stdio_tty[3];
extern "C" SYSV_ABI void Bun__ConsoleObject__printOneText(uint32_t level, JSC::JSGlobalObject*, JSC::EncodedJSValue);

static bool canBypassStream(VM& vm, Process* process, int fd)
{
    return process->isStdioStreamUntouched(vm, fd) || process->isStdioStreamPristineAndIdle(vm, fd);
}

static void printLine(JSGlobalObject* globalObject, int fd, JSString* text)
{
    Bun__ConsoleObject__printOneText(static_cast<uint32_t>(fd == 1 ? MessageLevel::Log : MessageLevel::Warning), globalObject, JSValue::encode(text));
}

// (fd): undefined if script has the stream, else whether it is a terminal.
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsUntouchedStreamTTY, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    int fd = callFrame->uncheckedArgument(0).asInt32();
    bool isUntouched = defaultGlobalObject(globalObject)->processObject()->isStdioStreamUntouched(globalObject->vm(), fd);
    return JSValue::encode(isUntouched ? jsBoolean(bun_stdio_tty[fd]) : jsUndefined());
}

// (fd, text): false if it is for the stream to write.
JSC_DEFINE_HOST_FUNCTION(jsFunctionTryPrintLine, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    int fd = callFrame->uncheckedArgument(0).asInt32();
    if (!canBypassStream(globalObject->vm(), defaultGlobalObject(globalObject)->processObject(), fd))
        return JSValue::encode(jsBoolean(false));
    printLine(globalObject, fd, asString(callFrame->uncheckedArgument(1)));
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(jsBoolean(true));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionSetHasOpenGroup, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    defaultGlobalObject(globalObject)->processObject()->m_nodeConsoleHasOpenGroup = callFrame->uncheckedArgument(0).isTrue();
    return JSValue::encode(jsUndefined());
}

static JSObject* getNodeConsoleMethods(Zig::GlobalObject* globalObject, JSObject* console)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    if (JSObject* methods = process->m_nodeConsoleMethods.get())
        return methods;
    JSValue bind = DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::InternalConsoleGlobal);
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer arguments;
    arguments.append(console);
    for (auto function : { jsFunctionIsUntouchedStreamTTY, jsFunctionTryPrintLine, jsFunctionSetHasOpenGroup })
        arguments.append(JSFunction::create(vm, globalObject, 0, String(), function, ImplementationVisibility::Private));
    JSValue methods = JSC::call(globalObject, bind, getCallData(bind), jsUndefined(), arguments);
    RETURN_IF_EXCEPTION(scope, {});
    process->m_nodeConsoleMethods.set(vm, process, asObject(methods));
    return asObject(methods);
}

static bool mayHaveProperty(JSGlobalObject* globalObject, JSObject* object, PropertyName name)
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    PropertySlot slot(object, PropertySlot::InternalMethodType::VMInquiry, &globalObject->vm());
    bool isFound = object->getPropertySlot(globalObject, name, slot);
    scope.assertNoExceptionExceptTermination();
    return isFound || slot.isTaintedByOpaqueObject();
}

// util.inspect() of plain data, with its default options and no colors, without loading it. No script runs and nothing is thrown. A null string says that it takes util.inspect() to know.
class PlainDataInspector {
    WTF_FORBID_HEAP_ALLOCATION;

public:
    explicit PlainDataInspector(Zig::GlobalObject* globalObject)
        : m_globalObject(globalObject)
        , m_vm(globalObject->vm())
    {
    }

    // Checks the first `budget` values, so that inspect() does not build text and then discard it at a Set or a Map.
    static bool looksLikePlainData(JSValue value, unsigned& budget, unsigned level = 0)
    {
        if (!value || !value.isCell() || value.isString())
            return true;
        if (!value.isObject() || level > depth)
            return false;
        JSObject* object = asObject(value);
        bool isArray = object->type() == ArrayType;
        if (!isArray && object->type() != FinalObjectType)
            return object->type() == ErrorInstanceType || object->type() == JSDateType;
        Structure* structure = object->structure();
        unsigned count = isArray ? asArray(object)->length() : numberOfSlotsForMaxOffset(structure->maxOffset(), structure->inlineCapacity());
        if (isArray && count > maxArrayLength)
            return false;
        for (unsigned i = 0; i < count && budget; i++) {
            budget--;
            if (!looksLikePlainData(isArray ? object->tryGetIndexQuickly(i) : object->getDirect(offsetForPropertyNumber(i, structure->inlineCapacity())), budget, level + 1))
                return false;
        }
        return true;
    }

    bool hasDefaultOptions()
    {
        JSValue module = m_globalObject->internalModuleRegistry()->internalField(InternalModuleRegistry::InternalUtilInspect).get();
        if (!module.isObject())
            return true;
        // In the order of inspectDefaultOptions, which is sealed.
        const std::array defaults { jsBoolean(false), jsNumber(depth), jsBoolean(false), jsBoolean(true), jsBoolean(false), jsNumber(100), jsNumber(maxStringLength), jsNumber(breakLength), jsNumber(3), jsBoolean(false), jsBoolean(false), jsBoolean(false) };
        JSValue exported = asObject(module)->getDirect(m_vm, Identifier::fromString(m_vm, "inspectDefaultOptions"_s));
        JSObject* options = exported ? exported.getObject() : nullptr;
        if (!options)
            return false;
        size_t same = 0;
        options->structure()->forEachProperty(m_vm, [&](const PropertyTableEntry& entry) {
            return same < defaults.size() && options->getDirect(entry.offset()) == defaults[same] && ++same;
        });
        return same == defaults.size();
    }

    __attribute__((minsize)) NEVER_INLINE String inspect(JSValue value, unsigned level = 0)
    {
        if (value.isInt32())
            return String::number(value.asInt32());
        if (value.isNumber())
            return isNegativeZero(value.asNumber()) ? "-0"_s : String::number(value.asNumber());
        if (value.isBoolean())
            return value.isTrue() ? "true"_s : "false"_s;
        if (!value.isCell())
            return value.isNull() ? "null"_s : "undefined"_s;
        if (value.isString())
            return quote(asString(value)->tryGetValue()->get());
        // A cycle ends here too.
        if (!value.isObject() || level > depth)
            return {};
        JSObject* object = asObject(value);
        auto type = object->type();
        bool isArray = type == ArrayType && m_globalObject->isOriginalArrayStructure(object->structure()) && m_globalObject->isArrayPrototypeIteratorProtocolFastAndNonObservable();
        bool isPlain = type == FinalObjectType && object->getPrototypeDirect() == m_globalObject->objectPrototype();
        bool isDate = type == JSDateType && object->structure() == m_globalObject->dateStructure();
        if (!isArray && !isPlain && !isDate && (type != ErrorInstanceType || level))
            return {};
        if (mayHaveProperty(m_globalObject, object, JSC::Identifiers::toStringTagSymbol()) || mayHaveProperty(m_globalObject, object, WebCore::builtinNames(m_vm).inspectCustomPublicName()))
            return {};
        if (isDate)
            return plainDate(uncheckedDowncast<DateInstance>(object));

        String base;
        if (type == ErrorInstanceType && (base = plainErrorStack(uncheckedDowncast<ErrorInstance>(object))).isNull())
            return {};
        Vector<String, 8> entries;
        if (!(isArray ? collectElements(asArray(object), level, entries) : collectProperties(object, level, entries)))
            return {};
        if (entries.isEmpty())
            return isArray ? "[]"_s : isPlain ? "{}"_s
                                              : base;

        size_t length = 2 * entries.size() + 2 * level + 11;
        for (auto& entry : entries)
            length += entry.length();
        // util.inspect() stops going deeper when its text gets huge.
        if ((m_length += length) > 1 << 24)
            return {};
        bool isOneLine = length <= breakLength && base.isNull();
        auto space = isOneLine ? StringView(" "_s) : StringView("\n    "_s).left(2 * level + 1);
        StringBuilder text { WTF::OverflowPolicy::RecordOverflow };
        text.append(base, base.isNull() ? ""_s : " "_s, isArray ? '[' : '{');
        for (auto& entry : entries)
            text.append(&entry == entries.begin() ? ""_s : ","_s, space, isOneLine ? ""_s : "  "_s, entry);
        text.append(space, isArray ? ']' : '}');
        return text.hasOverflowed() ? String() : text.toString();
    }

private:
    static constexpr unsigned depth = 2;
    static constexpr unsigned breakLength = 80;
    static constexpr unsigned maxStringLength = 10000;
    // More are laid out in columns.
    static constexpr unsigned maxArrayLength = 6;

    static String quote(const String& text)
    {
        auto isEscaped = [](char16_t c) { return c < ' ' || c == '\'' || c == '\\' || (c >= 0x7f && c <= 0x9f) || U16_IS_SURROGATE(c); };
        return text.isNull() || text.length() > maxStringLength || text.contains(isEscaped) ? String() : makeString('\'', text, '\'');
    }

    String plainDate(DateInstance* date)
    {
        JSObject* prototype = asObject(date->getPrototypeDirect());
        JSValue constructor = prototype->getDirect(m_vm, JSC::Identifiers::constructorAtom());
        if (!constructor || !constructor.inherits<DateConstructor>())
            return {};
        // util.inspect() takes these when it loads, which can be after a program has replaced them. Empty: not reified yet.
        for (auto name : { "getTime"_s, "toISOString"_s }) {
            JSValue method = prototype->getDirect(m_vm, Identifier::fromString(m_vm, name));
            auto* function = method ? dynamicDowncast<JSFunction>(method) : nullptr;
            if (method && (!function || !function->isNonBoundHostFunction() || function->name(m_vm) != name))
                return {};
        }
        char text[64];
        return toISOString(m_vm, date->internalNumber(), text) ? String::fromLatin1(text) : String();
    }

    bool collectElements(JSArray* array, unsigned level, Vector<String, 8>& entries)
    {
        if (array->length() > maxArrayLength)
            return false;
        for (unsigned i = 0; i < array->length(); i++) {
            JSValue element = array->tryGetIndexQuickly(i);
            entries.append(element ? inspect(element, level + 1) : String());
            if (entries.last().isNull())
                return false;
        }
        return true;
    }

    bool collectProperties(JSObject* object, unsigned level, Vector<String, 8>& entries)
    {
        bool isKnown = !hasIndexedProperties(object->indexingType());
        object->structure()->forEachProperty(m_vm, [&](const PropertyTableEntry& entry) {
            PropertyName name(entry.key());
            if (name.isPrivateName())
                return true;
            bool isErrorObject = object->type() == ErrorInstanceType;
            if (entry.attributes() & PropertyAttribute::DontEnum)
                return isKnown &= isErrorObject && name != JSC::Identifiers::constructorAtom();
            if (name.isSymbol() || entry.attributes() & PropertyAttribute::AccessorOrCustomAccessorOrValue || name == JSC::Identifiers::underscoreProtoAtom() || (isErrorObject && (name == JSC::Identifiers::stackAtom() || name == JSC::Identifiers::messageAtom())))
                return isKnown = false;
            String key(entry.key());
            if (key.isEmpty() || isASCIIDigit(key[0]) || key.contains([](char16_t c) { return !isASCIIAlphanumeric(c) && c != '_'; }))
                key = quote(key);
            String value = inspect(object->getDirect(entry.offset()), level + 1);
            entries.append(key.isNull() || value.isNull() ? String() : tryMakeString(key, ": "_s, value));
            return isKnown &= !entries.last().isNull();
        });
        return isKnown;
    }

    // Reading it makes it.
    bool makeStack(ErrorInstance* error)
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(m_vm);
        bool hasStack = error->hasOwnProperty(m_globalObject, JSC::Identifiers::stackAtom());
        if (!scope.exception()) [[likely]]
            return hasStack;
        (void)scope.tryClearException();
        return false;
    }

    // The stack of an error of a built-in class, if formatError() would leave it unchanged. Null otherwise.
    String plainErrorStack(ErrorInstance* error)
    {
        JSObject* prototype = m_globalObject->errorStructure(error->errorType())->storedPrototypeObject();
        if (error->getPrototypeDirect() != prototype)
            return {};
        auto stringOrEmpty = [](JSValue value) { return value && value.isString() ? String(asString(value)->tryGetValue()->get()) : String(); };
        String name = stringOrEmpty(prototype->getDirect(m_vm, JSC::Identifiers::nameAtom()));
        JSValue constructor = prototype->getDirect(m_vm, JSC::Identifiers::constructorAtom());
        if (name != errorTypeName(error->errorType()) || !constructor || !constructor.inherits<InternalFunction>() || stringOrEmpty(asObject(constructor)->getDirect(m_vm, JSC::Identifiers::nameAtom())) != name || error->getDirect(m_vm, JSC::Identifiers::nameAtom()))
            return {};
        for (auto* other : { &JSC::Identifiers::causeAtom(), &JSC::Identifiers::errorsAtom(), &JSC::Identifiers::errorAtom(), &JSC::Identifiers::suppressedAtom() }) {
            if (mayHaveProperty(m_globalObject, error, *other))
                return {};
        }
        String message = stringOrEmpty(error->getDirect(m_vm, JSC::Identifiers::messageAtom()));
        // Making the stack runs the Error.prepareStackTrace() of the realm in which the error was made.
        if (message.isEmpty() || error->globalObject() != m_globalObject || customPrepareStackTrace(m_vm, m_globalObject) || !makeStack(error))
            return {};
        String stack = stringOrEmpty(error->getDirect(m_vm, JSC::Identifiers::stackAtom()));
        if (!stack.startsWith(name))
            return {};
        size_t start = stack.find(message);
        start = stack.find("\n    at"_s, start == notFound || !start ? 0 : start + message.length());
        // Among more than ten frames those that repeat are collapsed.
        for (unsigned frames = 0; start != notFound && frames < 10; frames++) {
            if ((start = stack.find('\n', start + 1)) == notFound)
                return stack;
        }
        return {};
    }

    Zig::GlobalObject* m_globalObject;
    VM& m_vm;
    size_t m_length { 0 };
};

static bool mayHaveColors(Zig::GlobalObject* globalObject, int fd)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    if (bun_stdio_tty[fd] || !canBypassStream(vm, process, fd))
        return true;
    if (!process->isStdioStreamUntouched(vm, fd) && mayHaveProperty(globalObject, process->stdioWriteStream(vm, fd), Identifier::fromString(vm, "isTTY"_s)))
        return true;
    JSObject* env = globalObject->processEnvObject();
    RETURN_IF_EXCEPTION(scope, true);
    JSValue forceColor = env->get(globalObject, Identifier::fromString(vm, "FORCE_COLOR"_s));
    RETURN_IF_EXCEPTION(scope, true);
    return !forceColor.isUndefined();
}

// What util.format() answers, or null if it takes util.format() to know.
static NEVER_INLINE JSString* tryFormatPlainData(Zig::GlobalObject* globalObject, CallFrame* callFrame, int fd)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t count = callFrame->argumentCount();
    for (unsigned i = 0, budget = 64; i < count; i++) {
        if (!PlainDataInspector::looksLikePlainData(callFrame->uncheckedArgument(i), budget))
            return nullptr;
    }
    PlainDataInspector inspector(globalObject);
    if (!inspector.hasDefaultOptions())
        return nullptr;

    StringBuilder text { WTF::OverflowPolicy::RecordOverflow };
    size_t next = 0;
    if (count && callFrame->uncheckedArgument(0).isString()) {
        String format = callFrame->uncheckedArgument(next++).toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        size_t start = 0;
        for (size_t at = format.find('%'); at != notFound && at + 1 < format.length(); at = format.find('%', at + 2)) {
            char16_t letter = format[at + 1];
            if (letter != '%' && (next == count || !StringView("sdjOoifc"_s).contains(letter)))
                continue;
            text.append(StringView(format).substring(start, at - start));
            start = at + 2;
            if (letter == '%') {
                text.append('%');
                continue;
            }
            JSValue value = callFrame->uncheckedArgument(next++);
            if (letter == 's' ? value.isCell() && !value.isString() : letter != 'd' || !value.isNumber())
                return nullptr;
            text.append(value.isString() ? value.toWTFString(globalObject) : inspector.inspect(value));
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        text.append(StringView(format).substring(start));
    }
    // Deciding on colors can warn, also for an empty line.
    if (!count && bun_stdio_tty[fd])
        return nullptr;
    for (bool didCheckColors = false; next < count; next++) {
        JSValue value = callFrame->uncheckedArgument(next);
        if (!value.isString() && !std::exchange(didCheckColors, true)) {
            bool hasColors = mayHaveColors(globalObject, fd);
            RETURN_IF_EXCEPTION(scope, nullptr);
            if (hasColors)
                return nullptr;
        }
        String part = value.isString() ? value.toWTFString(globalObject) : inspector.inspect(value);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (part.isNull())
            return nullptr;
        text.append(next ? " "_s : ""_s, part);
    }
    return text.hasOverflowed() ? nullptr : jsString(vm, text.toString().impl());
}

template<size_t index, DiagnosticsHook hook, int fd>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES nodeConsolePrint(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    if (!globalObject->inspectable() && !globalObject->diagnosticsHook(hook) && !process->m_nodeConsoleHasOpenGroup) {
        bool isSingleString = callFrame->argumentCount() == 1 && callFrame->uncheckedArgument(0).isString();
        JSString* text = isSingleString ? asString(callFrame->uncheckedArgument(0)) : tryFormatPlainData(globalObject, callFrame, fd);
        RETURN_IF_EXCEPTION(scope, {});
        if (text && canBypassStream(vm, process, fd)) {
            printLine(globalObject, fd, text);
            RETURN_IF_EXCEPTION(scope, {});
            return JSValue::encode(jsUndefined());
        }
    }
    JSObject* methods = process->m_nodeConsoleMethods.get();
    if (!methods) [[unlikely]] {
        methods = getNodeConsoleMethods(globalObject, asObject(callFrame->jsCallee()->getDirect(vm, WebCore::builtinNames(vm).selfPrivateName())));
        RETURN_IF_EXCEPTION(scope, {});
    }
    JSValue method = methods->getIndex(globalObject, index);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::call(globalObject, method, jsUndefined(), ArgList(callFrame), "The method of console is not a function"_s)));
}

// In the order of consoleMethodNames.
static constexpr std::array nativeConsoleMethods {
    nodeConsolePrint<0, DiagnosticsHook::ConsoleLog, 1>,
    nodeConsolePrint<1, DiagnosticsHook::ConsoleInfo, 1>,
    nodeConsolePrint<2, DiagnosticsHook::ConsoleDebug, 1>,
    nodeConsolePrint<3, DiagnosticsHook::ConsoleWarn, 2>,
    nodeConsolePrint<4, DiagnosticsHook::ConsoleError, 2>,
};

JSC_DEFINE_CUSTOM_GETTER(nodeConsoleMethodGetter, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName property))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSObject* console = JSValue::decode(thisValue).getObject();
    JSValue method;
    for (size_t i = 0; i < nativeConsoleMethods.size(); i++) {
        if (!WTF::equal(property.uid(), consoleMethodNames[i]))
            continue;
        method = JSFunction::create(vm, console->globalObject(), 0, consoleMethodNames[i], nativeConsoleMethods[i], ImplementationVisibility::Private);
        asObject(method)->putDirect(vm, WebCore::builtinNames(vm).selfPrivateName(), console);
    }
    if (!method) {
        JSObject* methods = getNodeConsoleMethods(defaultGlobalObject(console->globalObject()), console);
        RETURN_IF_EXCEPTION(scope, {});
        method = methods->get(globalObject, property);
        RETURN_IF_EXCEPTION(scope, {});
    }
    unsigned attributes = 0;
    console->getDirect(vm, property, attributes);
    console->putDirect(vm, property, method, attributes & ~static_cast<unsigned>(PropertyAttribute::CustomValue));
    return JSValue::encode(method);
}

JSC_DEFINE_CUSTOM_SETTER(nodeConsoleMethodSetter, (JSGlobalObject * globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName property))
{
    JSObject* console = JSValue::decode(thisValue).getObject();
    return console && console->putDirect(JSC::getVM(globalObject), property, JSValue::decode(value), 0);
}

__attribute__((minsize)) NEVER_INLINE void installNodeConsoleMethods(JSGlobalObject* globalObject, JSObject* console)
{
    BUN_REMOVABLE_DEFINITION(Tools, installNodeConsoleMethods);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* accessor = CustomGetterSetter::create(vm, nodeConsoleMethodGetter, nodeConsoleMethodSetter);
    for (auto name : consoleMethodNames) {
        auto identifier = Identifier::fromString(vm, name);
        console->deleteProperty(globalObject, identifier);
        RETURN_IF_EXCEPTION(scope, );
        console->putDirectCustomAccessor(vm, identifier, accessor, PropertyAttribute::CustomValue | 0);
    }
}

NEVER_INLINE String nodeStyleModuleURL(const String& url)
{
    BUN_REMOVABLE_DEFINITION(Tools, nodeStyleModuleURL);
    constexpr auto escaped = "/%5Beval1%5D"_s;
    return url.endsWith(escaped) ? makeString(StringView(url).left(url.length() - escaped.length()), "/[eval1]"_s) : url;
}

NEVER_INLINE String nodeStyleSourceURL(const StackFrame& frame, const String& url)
{
    BUN_REMOVABLE_DEFINITION(Tools, nodeStyleSourceURL);
    if (url.startsWith("internal:"_s))
        return makeString("node:internal/"_s, StringView(url).substring(9));
    auto* provider = frame.codeBlock() ? frame.codeBlock()->source().provider() : nullptr;
    if (!provider || provider->sourceType() != SourceProviderSourceType::Module || !isAbsolutePath(url) || isNodeVMCode(frame.codeBlock()))
        return url;
    // Of a path that needs no escapes, the origin of the module is the URL already.
    const URL& origin = provider->sourceOrigin().url();
    const String& text = origin.string();
    bool matchesOrigin = text.length() == "file://"_s.length() + url.length() && origin.pathEnd() == text.length() && text.startsWith("file:///"_s) && text.endsWith(url);
    return matchesOrigin ? text : nodeStyleModuleURL(URL::fileURLWithFileSystemPath(url).string());
}

// Only the errors of lib/internal/errors.js have their code in the stack. These come from src/node_errors.h.
static bool isNodeNativeError(VM& vm, ErrorInstance* error, StringView code)
{
    static constexpr std::array codes {
        "ERR_CLOSED_MESSAGE_PORT"_s,
        "ERR_CONSTRUCT_CALL_INVALID"_s,
        "ERR_CPU_PROFILE_TOO_MANY"_s,
        "ERR_DLOPEN_DISABLED"_s,
        "ERR_DLOPEN_FAILED"_s,
        "ERR_HEAP_PROFILE_HAVE_BEEN_STARTED"_s,
        "ERR_HEAP_PROFILE_NOT_STARTED"_s,
        "ERR_INVALID_ADDRESS"_s,
        "ERR_INVALID_MODULE"_s,
        "ERR_INVALID_OBJECT_DEFINE_PROPERTY"_s,
        "ERR_INVALID_URL_PATTERN"_s,
        "ERR_LOAD_SQLITE_EXTENSION"_s,
        "ERR_MEMORY_ALLOCATION_FAILED"_s,
        "ERR_MESSAGE_TARGET_CONTEXT_UNAVAILABLE"_s,
        "ERR_MISSING_PASSPHRASE"_s,
        "ERR_PROTO_ACCESS"_s,
        "ERR_SCRIPT_EXECUTION_TIMEOUT"_s,
        "ERR_STRING_TOO_LONG"_s,
        "ERR_VM_MODULE_CACHED_DATA_REJECTED"_s,
        "ERR_WASI_NOT_STARTED"_s,
        "ERR_ZLIB_INITIALIZATION_FAILED"_s,
    };
    if (code != "ERR_ACCESS_DENIED"_s)
        return isNodeNativeCryptoErrorCode(code) || std::ranges::any_of(codes, [&](auto it) { return code == it; });
    JSValue message = error->getDirect(vm, JSC::Identifiers::messageAtom());
    auto text = message && message.isString() ? asString(message)->tryGetValueImpl() : nullptr;
    return text && text->startsWith("Access to this API has been restricted. "_s);
}

NEVER_INLINE String nodeErrorNameWithCode(VM& vm, ErrorInstance* error, const String& name)
{
    BUN_REMOVABLE_DEFINITION(Tools, nodeErrorNameWithCode);
    auto* prototype = error->getPrototypeDirect().getObject();
    JSValue code = prototype ? prototype->getDirect(vm, WebCore::builtinNames(vm).codePublicName()) : JSValue();
    if (!code || !code.isString())
        return name;
    JSValue toString = prototype->getDirect(vm, JSC::Identifiers::toStringAtom());
    auto* function = toString ? dynamicDowncast<JSFunction>(toString) : nullptr;
    auto text = asString(code)->tryGetValueImpl();
    if (!function || !function->isHostFunction() || !text || !text->startsWith("ERR_"_s) || name.endsWith(']') || isNodeNativeError(vm, error, *text))
        return name;
    return makeString(name, " ["_s, StringView(*text), ']');
}

NEVER_INLINE bool isCommonJSWrapper(const StackFrame& frame)
{
    BUN_REMOVABLE_DEFINITION(Tools, isCommonJSWrapper);
    auto* codeBlock = frame.codeBlock();
    if (!codeBlock || codeBlock->codeType() != FunctionCode)
        return false;
    auto text = codeBlock->source().view();
    return text.startsWith("(exports, require, module, __filename, __dirname)"_s) || text.startsWith("(exports,require,module,__filename,__dirname)"_s);
}

static JSObject* createFrame(JSGlobalObject* globalObject, const String& functionName, const String& url, int line, int column, bool isInFile)
{
    auto& vm = getVM(globalObject);
    auto* object = constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure());
    object->putDirect(vm, Identifier::fromString(vm, "isInFile"_s), jsBoolean(isInFile));
    object->putDirect(vm, Identifier::fromString(vm, "functionName"_s), jsString(vm, functionName.impl()));
    object->putDirect(vm, Identifier::fromString(vm, "url"_s), jsString(vm, url.impl()));
    object->putDirect(vm, JSC::Identifiers::lineAtom(), jsNumber(line));
    object->putDirect(vm, JSC::Identifiers::columnAtom(), jsNumber(column));
    return object;
}

static bool isLoadedModule(Zig::GlobalObject* globalObject, const String& pathOrURL)
{
    auto& vm = getVM(globalObject);
    String path = pathOrURL.startsWith("file:"_s) ? URL(pathOrURL.impl()).fileSystemPath() : pathOrURL;
    if (path.isEmpty())
        return false;
    if (globalObject->moduleLoader()->getRegisteredMayBeNull(Identifier::fromString(vm, path), ScriptFetchParameters::Type::JavaScript))
        return true;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    bool isRequired = globalObject->requireMap()->has(globalObject, jsString(vm, path.impl()));
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return false;
    }
    return isRequired;
}

// Where `thrown` was thrown. Without that, where the error was made.
static void appendFrames(Zig::GlobalObject* globalObject, JSC::Exception* thrown, JSValue value, MarkedArgumentBuffer& frames)
{
    auto& vm = getVM(globalObject);
    auto* error = dynamicDowncast<ErrorInstance>(value);
    const Vector<StackFrame>* stack = thrown ? &thrown->stackForReporting(vm) : nullptr;
    if ((!stack || stack->isEmpty()) && error)
        stack = error->stackTrace();
    if (!stack || stack->isEmpty()) {
        JSValue url = error ? error->getDirect(vm, JSC::Identifiers::sourceURLAtom()) : JSValue();
        auto position = [&](const Identifier& name) -> unsigned {
            JSValue number = error->getDirect(vm, name);
            return number && number.isUInt32() ? number.asUInt32() : 0;
        };
        if (unsigned line = url && url.isString() ? position(JSC::Identifiers::lineAtom()) : 0) {
            String path = asString(url)->tryGetValue()->get();
            frames.append(createFrame(globalObject, emptyString(), path, line, position(JSC::Identifiers::columnAtom()), isLoadedModule(globalObject, path)));
        }
        return;
    }

    for (auto& frame : *stack) {
        auto* codeBlock = frame.codeBlock();
        if (!codeBlock || !frame.hasBytecodeIndex())
            continue;
        String url = Zig::sourceURL(vm, frame);
        auto* provider = codeBlock->source().provider();
        if (url.isEmpty() || !provider)
            continue;
        auto position = getThrowPositionForBytecode(codeBlock, frame.bytecodeIndex());
        ZigStackFrame remapped;
        remapped.position = position;
        remapped.source_url = Bun::toStringRef(url);
        bool isOriginalSource = isNodeVMCode(codeBlock) || url != provider->sourceURL();
        if (!isOriginalSource)
            Bun__remapStackFramePositions(globalObject->bunVM(), &remapped, 1, BunPositionSpace::Original);
        bool didPositionChange = remapped.position.line_zero_based != position.line_zero_based || remapped.position.column_zero_based != position.column_zero_based;
        bool isInFile = !isOriginalSource && (didPositionChange || provider->provenance() == SourceProvenance::Static);
        unsigned flags = 0;
        String shownURL = remapped.source_url.toWTFString();
        auto* object = createFrame(globalObject, Zig::functionName(vm, frame, &flags), remapped.uses_own_source_map ? shownURL : nodeStyleSourceURL(frame, shownURL), remapped.position.line().oneBasedInt(), remapped.position.column().oneBasedInt(), isInFile);
        if (frames.isEmpty() && !isInFile) {
            auto [text, column] = sourceLineAt(codeBlock, position);
            object->putDirect(vm, Identifier::fromString(vm, "isOriginalSource"_s), jsBoolean(isOriginalSource));
            object->putDirect(vm, Identifier::fromString(vm, "lineText"_s), jsString(vm, text.toString().impl()));
            object->putDirect(vm, Identifier::fromString(vm, "columnInLineText"_s), jsNumber(column));
        }
        if (frames.isEmpty() && remapped.uses_own_source_map) {
            ZigStackFrame loaded;
            loaded.position = getThrowPositionForBytecode(codeBlock, frame.bytecodeIndex());
            loaded.source_url = Bun::toStringRef(url);
            Bun__remapStackFramePositions(globalObject->bunVM(), &loaded, 1, BunPositionSpace::Loaded);
            object->putDirect(vm, Identifier::fromString(vm, "loaded"_s), createFrame(globalObject, emptyString(), nodeStyleSourceURL(frame, url), loaded.position.line().oneBasedInt(), loaded.position.column().oneBasedInt(), isInFile));
        }
        frames.append(object);
    }
}

extern "C" EncodedJSValue Bun__exceptionForThrownValue(JSGlobalObject* globalObject, EncodedJSValue value)
{
    auto* last = getVM(globalObject).lastException();
    return last && last->value() == JSValue::decode(value) ? JSValue::encode(last) : value;
}

// This runs once, or when an error ends the process.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

extern "C" EncodedJSValue Bun__locateFatalException(JSGlobalObject* lexicalGlobalObject, EncodedJSValue encodedValue, bool isRejection)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (scope.exception())
        return JSValue::encode(jsUndefined());

    JSValue value = JSValue::decode(Bun__exceptionForThrownValue(globalObject, encodedValue));
    auto* thrown = dynamicDowncast<JSC::Exception>(value);
    if (thrown)
        value = thrown->value();
    if (isRejection && value.inherits<ErrorInstance>())
        thrown = nullptr;

    MarkedArgumentBuffer frames;
    appendFrames(globalObject, thrown, value, frames);
    frames.overflowCheckNotNeeded();
    JSArray* array = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), frames);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return JSValue::encode(jsUndefined());
    }
    return JSValue::encode(array);
}

JSFunction* createCheckSyntax(JSGlobalObject* globalObject)
{
    return JSFunction::create(getVM(globalObject), globalObject, 3, "checkSyntax"_s, jsFunctionCheckSyntax, ImplementationVisibility::Private);
}

NEVER_INLINE String formatUnsettledAwait(Zig::GlobalObject* globalObject, const String& key, int line, int column)
{
    BUN_REMOVABLE_DEFINITION(Tools, formatUnsettledAwait);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool isFile = isAbsolutePath(key) && !key.endsWith(']');
    MarkedArgumentBuffer arguments;
    arguments.append(jsString(vm, (isFile ? URL::fileURLWithFileSystemPath(key).string() : key).impl()));
    arguments.append(jsNumber(line));
    arguments.append(jsNumber(column));
    JSValue text = callCommandLineModuleExport(globalObject, InternalModuleRegistry::InternalProcessFatalException, "formatUnsettledAwait"_s, arguments);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, text.toWTFString(globalObject));
}

extern "C" EncodedJSValue Bun__syntaxErrorFromBuildError(JSGlobalObject* lexicalGlobalObject, EncodedJSValue error)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(getVM(globalObject));
    if (scope.exception())
        return error;
    MarkedArgumentBuffer arguments;
    arguments.append(JSValue::decode(error));
    arguments.append(createCheckSyntax(globalObject));
    JSValue result = callCommandLineModuleExport(globalObject, InternalModuleRegistry::InternalProcessFatalException, "asSyntaxError"_s, arguments);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return error;
    }
    return JSValue::encode(result);
}

extern "C" void Bun__ConsoleObject__writeToStderr(const BunString*);

extern "C" bool Bun__printFatalException(JSGlobalObject* lexicalGlobalObject, EncodedJSValue encodedValue, EncodedJSValue frames)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (scope.exception())
        return false;

    JSValue value = JSValue::decode(encodedValue);
    if (auto* thrown = dynamicDowncast<JSC::Exception>(value))
        value = thrown->value();
    auto* error = dynamicDowncast<ErrorInstance>(value);
    bool isDecorated = error && error->getDirect(vm, WebCore::builtinNames(vm).vmErrorDecoratedPrivateName());

    MarkedArgumentBuffer arguments;
    arguments.append(value);
    arguments.append(JSValue::decode(frames));
    arguments.append(jsBoolean(isDecorated));
    if (PlainDataInspector inspector(globalObject); error && !bun_stdio_tty[2] && inspector.hasDefaultOptions()) {
        String inspected = inspector.inspect(error);
        RETURN_IF_EXCEPTION(scope, false);
        if (!inspected.isNull())
            arguments.append(jsString(vm, inspected.impl()));
    }
    JSValue result = callCommandLineModuleExport(globalObject, InternalModuleRegistry::InternalProcessFatalException, "formatFatalException"_s, arguments);
    String text = scope.exception() ? String() : result.toWTFString(globalObject);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return false;
    }
    BunString printed = Bun::toString(text);
    Bun__ConsoleObject__writeToStderr(&printed);
    return true;
}

extern "C" NEVER_INLINE EncodedJSValue Bun__runNodeMain(Zig::GlobalObject* globalObject, uint8_t main)
{
    BUN_REMOVABLE_DEFINITION(Tools, Bun__runNodeMain);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue function = DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::InternalProcessExecution);
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer arguments;
    arguments.append(jsNumber(main));
    arguments.append(createCheckSyntax(globalObject));
    JSValue result = JSC::call(globalObject, function, getCallData(function), jsUndefined(), arguments);
    RETURN_IF_EXCEPTION(scope, {});
    return JSValue::encode(result);
}

#pragma clang attribute pop

}
