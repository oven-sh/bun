// What the runtime does differently when it was started as `node`.
#include "root.h"

#include "NodeCommandLine.h"

#include "BunClientData.h"
#include "BunProcess.h"
#include "ErrorStackFrame.h"
#include "ErrorStackTrace.h"
#include "InternalModuleRegistry.h"
#include "ModuleLoader.h"
#include "NodeVM.h"
#include "PathInlines.h"
#include "ZigGlobalObject.h"
#include <JavaScriptCore/CodeBlock.h>
#include <JavaScriptCore/Completion.h>
#include <JavaScriptCore/ConsoleTypes.h>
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
JSC_DEFINE_HOST_FUNCTION(jsFunctionCheckSyntax, (JSGlobalObject * lexicalGlobalObject, CallFrame* callFrame))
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
    return process->isStdioStreamUnseen(vm, fd) || process->isStdioStreamPristineAndIdle(vm, fd);
}

static void printLine(JSGlobalObject* globalObject, int fd, JSString* text)
{
    Bun__ConsoleObject__printOneText(static_cast<uint32_t>(fd == 1 ? MessageLevel::Log : MessageLevel::Warning), globalObject, JSValue::encode(text));
}

// (fd): undefined if script has the stream, else whether it is a terminal.
JSC_DEFINE_HOST_FUNCTION(jsFunctionIsUnseenStreamTTY, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    int fd = callFrame->uncheckedArgument(0).asInt32();
    bool isUnseen = defaultGlobalObject(globalObject)->processObject()->isStdioStreamUnseen(globalObject->vm(), fd);
    return JSValue::encode(isUnseen ? jsBoolean(bun_stdio_tty[fd]) : jsUndefined());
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

static JSObject* methodsOfConsole(Zig::GlobalObject* globalObject, JSObject* console)
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    if (JSObject* methods = process->m_methodsOfNodeConsole.get())
        return methods;
    JSValue bind = DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::InternalConsoleGlobal);
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer arguments;
    arguments.append(console);
    for (auto function : { jsFunctionIsUnseenStreamTTY, jsFunctionTryPrintLine, jsFunctionSetHasOpenGroup })
        arguments.append(JSFunction::create(vm, globalObject, 0, function == jsFunctionSetHasOpenGroup ? "setHasOpenGroup"_s : String(), function, ImplementationVisibility::Private));
    JSValue methods = JSC::call(globalObject, bind, getCallData(bind), jsUndefined(), arguments);
    RETURN_IF_EXCEPTION(scope, {});
    process->m_methodsOfNodeConsole.set(vm, process, asObject(methods));
    return asObject(methods);
}

// What util.format() answers, or null if it takes util.format() to know.
static JSString* tryFormatPrimitives(Zig::GlobalObject* globalObject, CallFrame* callFrame, int fd)
{
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    size_t count = callFrame->argumentCount();
    if (count == 1 && callFrame->uncheckedArgument(0).isString()) [[likely]]
        return asString(callFrame->uncheckedArgument(0));
    // Then it has options that script can change, and costs nothing to load.
    if (!globalObject->internalModuleRegistry()->internalField(InternalModuleRegistry::InternalUtilInspect).get().isUndefined())
        return nullptr;

    bool hasOnlyStrings = true;
    for (size_t i = 0; i < count; i++) {
        JSValue value = callFrame->uncheckedArgument(i);
        if (value.isCell() && !value.isString())
            return nullptr;
        hasOnlyStrings &= value.isCell();
    }
    if (!hasOnlyStrings) {
        // Colors apply.
        if (bun_stdio_tty[fd] || !globalObject->processObject()->isStdioStreamUnseen(vm, fd))
            return nullptr;
        JSObject* env = globalObject->processEnvObject();
        RETURN_IF_EXCEPTION(scope, nullptr);
        JSValue forceColor = env->get(globalObject, Identifier::fromString(vm, "FORCE_COLOR"_s));
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!forceColor.isUndefined())
            return nullptr;
    }

    StringBuilder text { WTF::OverflowPolicy::RecordOverflow };
    for (size_t i = 0; i < count; i++) {
        JSValue value = callFrame->uncheckedArgument(i);
        String part = value.isDouble() && isNegativeZero(value.asDouble()) ? "-0"_s : value.toWTFString(globalObject);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!i && part.contains('%'))
            return nullptr;
        text.append(i ? " "_s : ""_s, part);
    }
    return text.hasOverflowed() ? nullptr : jsString(vm, text.toString());
}

template<size_t index, DiagnosticsHook hook, int fd>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES printLikeNode(JSGlobalObject* lexicalGlobalObject, CallFrame* callFrame)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* process = globalObject->processObject();
    if (!globalObject->inspectable() && !globalObject->diagnosticsHook(hook) && !process->m_nodeConsoleHasOpenGroup) {
        JSString* text = tryFormatPrimitives(globalObject, callFrame, fd);
        RETURN_IF_EXCEPTION(scope, {});
        if (text && canBypassStream(vm, process, fd)) {
            printLine(globalObject, fd, text);
            RETURN_IF_EXCEPTION(scope, {});
            return JSValue::encode(jsUndefined());
        }
    }
    JSObject* methods = process->m_methodsOfNodeConsole.get();
    if (!methods) [[unlikely]] {
        methods = methodsOfConsole(globalObject, asObject(callFrame->jsCallee()->getDirect(vm, WebCore::builtinNames(vm).selfPrivateName())));
        RETURN_IF_EXCEPTION(scope, {});
    }
    JSValue method = methods->getIndex(globalObject, index);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(JSC::call(globalObject, method, jsUndefined(), ArgList(callFrame), "The method of console is not a function"_s)));
}

// In the order of consoleMethodNames.
static constexpr std::array nativeConsoleMethods {
    printLikeNode<0, DiagnosticsHook::ConsoleLog, 1>,
    printLikeNode<1, DiagnosticsHook::ConsoleInfo, 1>,
    printLikeNode<2, DiagnosticsHook::ConsoleDebug, 1>,
    printLikeNode<3, DiagnosticsHook::ConsoleWarn, 2>,
    printLikeNode<4, DiagnosticsHook::ConsoleError, 2>,
};

JSC_DEFINE_CUSTOM_GETTER(getConsoleMethodOfNode, (JSGlobalObject * globalObject, EncodedJSValue thisValue, PropertyName property))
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
        JSObject* methods = methodsOfConsole(defaultGlobalObject(console->globalObject()), console);
        RETURN_IF_EXCEPTION(scope, {});
        method = methods->get(globalObject, property);
        RETURN_IF_EXCEPTION(scope, {});
    }
    unsigned attributes = 0;
    console->getDirect(vm, property, attributes);
    console->putDirect(vm, property, method, attributes & ~static_cast<unsigned>(PropertyAttribute::CustomValue));
    return JSValue::encode(method);
}

JSC_DEFINE_CUSTOM_SETTER(setConsoleMethodOfNode, (JSGlobalObject * globalObject, EncodedJSValue thisValue, EncodedJSValue value, PropertyName property))
{
    JSObject* console = JSValue::decode(thisValue).getObject();
    return console && console->putDirect(JSC::getVM(globalObject), property, JSValue::decode(value), 0);
}

NEVER_INLINE void makeConsoleLikeNode(JSGlobalObject* globalObject, JSObject* console)
{
    BUN_REMOVABLE_DEFINITION(Tools, makeConsoleLikeNode);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto* accessor = CustomGetterSetter::create(vm, getConsoleMethodOfNode, setConsoleMethodOfNode);
    for (auto name : consoleMethodNames) {
        auto identifier = Identifier::fromString(vm, name);
        console->deleteProperty(globalObject, identifier);
        RETURN_IF_EXCEPTION(scope, );
        console->putDirectCustomAccessor(vm, identifier, accessor, PropertyAttribute::CustomValue | 0);
    }
}

NEVER_INLINE String urlOfModuleLikeNode(const String& url)
{
    BUN_REMOVABLE_DEFINITION(Tools, urlOfModuleLikeNode);
    constexpr auto escaped = "/%5Beval1%5D"_s;
    return url.endsWith(escaped) ? makeString(StringView(url).left(url.length() - escaped.length()), "/[eval1]"_s) : url;
}

NEVER_INLINE String sourceURLLikeNode(const StackFrame& frame, const String& url)
{
    BUN_REMOVABLE_DEFINITION(Tools, sourceURLLikeNode);
    if (url.startsWith("internal:"_s))
        return makeString("node:internal/"_s, StringView(url).substring(9));
    auto* provider = frame.codeBlock() ? frame.codeBlock()->source().provider() : nullptr;
    if (provider && provider->sourceType() == SourceProviderSourceType::Module && isAbsolutePath(url) && !isOfNodeVM(frame.codeBlock()))
        return urlOfModuleLikeNode(URL::fileURLWithFileSystemPath(url).string());
    return url;
}

// Only the errors of lib/internal/errors.js have their code in the stack. These come from src/node_errors.h.
static bool isThrownByNativeCodeOfNode(VM& vm, ErrorInstance* error, StringView code)
{
    static constexpr std::array codes {
        "ERR_CLOSED_MESSAGE_PORT"_s,
        "ERR_CONSTRUCT_CALL_INVALID"_s,
        "ERR_CPU_PROFILE_TOO_MANY"_s,
        "ERR_CRYPTO_INVALID_AUTH_TAG"_s,
        "ERR_CRYPTO_INVALID_CURVE"_s,
        "ERR_CRYPTO_INVALID_IV"_s,
        "ERR_CRYPTO_INVALID_KEYLEN"_s,
        "ERR_CRYPTO_INVALID_KEYPAIR"_s,
        "ERR_CRYPTO_INVALID_KEYTYPE"_s,
        "ERR_CRYPTO_INVALID_MESSAGELEN"_s,
        "ERR_CRYPTO_INVALID_SCRYPT_PARAMS"_s,
        "ERR_CRYPTO_JWK_UNSUPPORTED_CURVE"_s,
        "ERR_CRYPTO_JWK_UNSUPPORTED_KEY_TYPE"_s,
        "ERR_CRYPTO_OPERATION_FAILED"_s,
        "ERR_CRYPTO_TIMING_SAFE_EQUAL_LENGTH"_s,
        "ERR_CRYPTO_UNKNOWN_CIPHER"_s,
        "ERR_CRYPTO_UNKNOWN_DH_GROUP"_s,
        "ERR_CRYPTO_UNSUPPORTED_OPERATION"_s,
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
        "ERR_OSSL_EVP_INVALID_DIGEST"_s,
        "ERR_PROTO_ACCESS"_s,
        "ERR_SCRIPT_EXECUTION_TIMEOUT"_s,
        "ERR_STRING_TOO_LONG"_s,
        "ERR_TLS_INVALID_PROTOCOL_METHOD"_s,
        "ERR_TLS_PSK_SET_IDENTITY_HINT_FAILED"_s,
        "ERR_VM_MODULE_CACHED_DATA_REJECTED"_s,
        "ERR_WASI_NOT_STARTED"_s,
        "ERR_ZLIB_INITIALIZATION_FAILED"_s,
    };
    if (code != "ERR_ACCESS_DENIED"_s)
        return std::ranges::any_of(codes, [&](auto it) { return code == it; });
    JSValue message = error->getDirect(vm, vm.propertyNames->message);
    auto text = message && message.isString() ? asString(message)->tryGetValueImpl() : nullptr;
    return text && text->startsWith("Access to this API has been restricted. "_s);
}

NEVER_INLINE String nameWithCodeOfNodeError(VM& vm, ErrorInstance* error, const String& name)
{
    BUN_REMOVABLE_DEFINITION(Tools, nameWithCodeOfNodeError);
    auto* prototype = error->getPrototypeDirect().getObject();
    JSValue code = prototype ? prototype->getDirect(vm, WebCore::builtinNames(vm).codePublicName()) : JSValue();
    if (!code || !code.isString())
        return name;
    JSValue toString = prototype->getDirect(vm, vm.propertyNames->toString);
    auto* function = toString ? dynamicDowncast<JSFunction>(toString) : nullptr;
    auto text = asString(code)->tryGetValueImpl();
    if (!function || !function->isHostFunction() || !text || !text->startsWith("ERR_"_s) || name.endsWith(']') || isThrownByNativeCodeOfNode(vm, error, *text))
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
    object->putDirect(vm, Identifier::fromString(vm, "functionName"_s), jsString(vm, functionName));
    object->putDirect(vm, Identifier::fromString(vm, "url"_s), jsString(vm, url));
    object->putDirect(vm, vm.propertyNames->line, jsNumber(line));
    object->putDirect(vm, vm.propertyNames->column, jsNumber(column));
    return object;
}

static bool isLoadedModule(Zig::GlobalObject* globalObject, const String& pathOrURL)
{
    auto& vm = getVM(globalObject);
    String path = pathOrURL.startsWith("file:"_s) ? URL(pathOrURL).fileSystemPath() : pathOrURL;
    if (path.isEmpty())
        return false;
    if (globalObject->moduleLoader()->getRegisteredMayBeNull(Identifier::fromString(vm, path), ScriptFetchParameters::Type::JavaScript))
        return true;
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    bool isRequired = globalObject->requireMap()->has(globalObject, jsString(vm, path));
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
        JSValue url = error ? error->getDirect(vm, vm.propertyNames->sourceURL) : JSValue();
        if (url && url.isString() && error->line()) {
            String path = asString(url)->tryGetValue().data;
            frames.append(createFrame(globalObject, emptyString(), path, error->line(), error->column(), isLoadedModule(globalObject, path)));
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
        auto position = getPositionOfThrowForBytecode(codeBlock, frame.bytecodeIndex());
        ZigStackFrame remapped;
        remapped.position = position;
        remapped.source_url = Bun::toStringRef(url);
        bool isAsWritten = isOfNodeVM(codeBlock) || url != provider->sourceURL();
        if (!isAsWritten)
            Bun__remapStackFramePositions(globalObject->bunVM(), &remapped, 1, BunPositionSpace::Original);
        bool wasMoved = remapped.position.line_zero_based != position.line_zero_based || remapped.position.column_zero_based != position.column_zero_based;
        bool isInFile = !isAsWritten && (wasMoved || provider->provenance() == SourceProvenance::Static);
        unsigned flags = 0;
        String shownURL = remapped.source_url.toWTFString();
        auto* object = createFrame(globalObject, Zig::functionName(vm, frame, &flags), remapped.by_own_source_map ? shownURL : sourceURLLikeNode(frame, shownURL), remapped.position.line().oneBasedInt(), remapped.position.column().oneBasedInt(), isInFile);
        if (frames.isEmpty() && !isInFile) {
            auto [text, column] = lineOfSourceAt(codeBlock, position);
            object->putDirect(vm, Identifier::fromString(vm, "isAsWritten"_s), jsBoolean(isAsWritten));
            object->putDirect(vm, Identifier::fromString(vm, "lineText"_s), jsString(vm, text.toString()));
            object->putDirect(vm, Identifier::fromString(vm, "columnInLineText"_s), jsNumber(column));
        }
        if (frames.isEmpty() && remapped.by_own_source_map) {
            ZigStackFrame loaded;
            loaded.position = getPositionOfThrowForBytecode(codeBlock, frame.bytecodeIndex());
            loaded.source_url = Bun::toStringRef(url);
            Bun__remapStackFramePositions(globalObject->bunVM(), &loaded, 1, BunPositionSpace::Loaded);
            object->putDirect(vm, Identifier::fromString(vm, "loaded"_s), createFrame(globalObject, emptyString(), sourceURLLikeNode(frame, url), loaded.position.line().oneBasedInt(), loaded.position.column().oneBasedInt(), isInFile));
        }
        frames.append(object);
    }
}

extern "C" EncodedJSValue Bun__exceptionThatThrew(JSGlobalObject* globalObject, EncodedJSValue value)
{
    auto* last = getVM(globalObject).lastException();
    return last && last->value() == JSValue::decode(value) ? JSValue::encode(last) : value;
}

extern "C" EncodedJSValue Bun__locateFatalException(JSGlobalObject* lexicalGlobalObject, EncodedJSValue encodedValue, bool isRejection)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (scope.exception())
        return JSValue::encode(jsUndefined());

    JSValue value = JSValue::decode(Bun__exceptionThatThrew(globalObject, encodedValue));
    auto* thrown = dynamicDowncast<JSC::Exception>(value);
    if (thrown)
        value = thrown->value();
    if (isRejection && value.inherits<ErrorInstance>())
        thrown = nullptr;

    MarkedArgumentBuffer frames;
    appendFrames(globalObject, thrown, value, frames);
    JSArray* array = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), frames);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return JSValue::encode(jsUndefined());
    }
    return JSValue::encode(array);
}

static JSFunction* createCheckSyntax(JSGlobalObject* globalObject)
{
    return JSFunction::create(getVM(globalObject), globalObject, 3, "checkSyntax"_s, jsFunctionCheckSyntax, ImplementationVisibility::Private);
}

static JSValue callFatalExceptionModule(Zig::GlobalObject* globalObject, ASCIILiteral name, const ArgList& arguments)
{
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue module = DeclaredModuleLoad::requireForCommandLine(globalObject, InternalModuleRegistry::InternalProcessFatalException);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue function = module.get(globalObject, Identifier::fromString(vm, name));
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSC::call(globalObject, function, getCallData(function), jsUndefined(), arguments));
}

NEVER_INLINE String textOfUnsettledAwait(Zig::GlobalObject* globalObject, const String& key, int line, int column)
{
    BUN_REMOVABLE_DEFINITION(Tools, textOfUnsettledAwait);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    bool isFile = isAbsolutePath(key) && !key.endsWith(']');
    MarkedArgumentBuffer arguments;
    arguments.append(jsString(vm, isFile ? URL::fileURLWithFileSystemPath(key).string() : key));
    arguments.append(jsNumber(line));
    arguments.append(jsNumber(column));
    JSValue text = callFatalExceptionModule(globalObject, "textOfUnsettledAwait"_s, arguments);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, text.toWTFString(globalObject));
}

extern "C" EncodedJSValue Bun__buildErrorAsSyntaxError(JSGlobalObject* lexicalGlobalObject, EncodedJSValue error)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(getVM(globalObject));
    if (scope.exception())
        return error;
    MarkedArgumentBuffer arguments;
    arguments.append(JSValue::decode(error));
    arguments.append(createCheckSyntax(globalObject));
    JSValue result = callFatalExceptionModule(globalObject, "asSyntaxError"_s, arguments);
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
    JSValue result = callFatalExceptionModule(globalObject, "textOfFatalException"_s, arguments);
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

}
