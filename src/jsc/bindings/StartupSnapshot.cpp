#include "StartupSnapshot.h"
#include "StartupSnapshotFormat.h"

#include "BunProcess.h"
#include "EventEmitter.h"
#include "InternalModuleRegistry.h"
#include "InternalModuleRegistryConstants.h"
#include "JSAbortSignal.h"
#include "JSDOMExceptionHandling.h"
#include "JSEventListener.h"
#include "JSEventTarget.h"
#include "JSEventTargetCustom.h"
#include "JSPerformanceEntry.h"
#include "JSPerformanceObserver.h"
#include "MessagePort.h"
#include "NodeVM.h"
#include "PerformanceMeasure.h"
#include "RemovableFeatures.h"
#include "SerializedScriptValue.h"
#include <JavaScriptCore/ArrayIteratorPrototype.h>
#include <JavaScriptCore/AsyncFunctionPrototype.h>
#include <JavaScriptCore/AsyncGeneratorFunctionPrototype.h>
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/CachedTypes.h>
#include <JavaScriptCore/CodeCache.h>
#include <JavaScriptCore/GeneratorFunctionPrototype.h>
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/IndirectEvalExecutable.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSBoundFunctionInlines.h>
#include <JavaScriptCore/JSFinalizationRegistry.h>
#include <JavaScriptCore/JSGlobalLexicalEnvironment.h>
#include <JavaScriptCore/JSIteratorHelperPrototype.h>
#include <JavaScriptCore/JSLexicalEnvironment.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSSetInlines.h>
#include <JavaScriptCore/JSSetIterator.h>
#include <JavaScriptCore/JSWeakMap.h>
#include <JavaScriptCore/JSWeakObjectRef.h>
#include <JavaScriptCore/JSWithScope.h>
#include <JavaScriptCore/MapIteratorPrototype.h>
#include <JavaScriptCore/ProgramExecutable.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/SetIteratorPrototype.h>
#include <JavaScriptCore/SymbolTableInlines.h>
#include <JavaScriptCore/UnlinkedEvalCodeBlock.h>
#include <JavaScriptCore/UnlinkedFunctionCodeBlock.h>
#include <JavaScriptCore/UnlinkedProgramCodeBlock.h>
#include <JavaScriptCore/VariableEnvironmentInlines.h>

extern "C" uint64_t highway_xxhash3_64(const uint8_t*, size_t, uint64_t);

namespace Bun {

// One that performance.clearMeasures() has removed: the name, the start, the end and the detail.
JSC_DEFINE_HOST_FUNCTION(jsFunctionCreateUnbufferedMeasure, (JSC::JSGlobalObject * lexicalGlobalObject, JSC::CallFrame* callFrame))
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    String name = callFrame->argument(0).toWTFString(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    double start = callFrame->argument(1).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    double end = callFrame->argument(2).toNumber(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    Vector<RefPtr<WebCore::MessagePort>> ports;
    auto detail = WebCore::SerializedScriptValue::create(*globalObject, callFrame->argument(3), {}, ports);
    RETURN_IF_EXCEPTION(scope, {});
    if (detail.hasException()) {
        WebCore::propagateException(*globalObject, scope, detail.releaseException());
        return {};
    }
    auto measure = WebCore::PerformanceMeasure::create(name, start, end, detail.releaseReturnValue());
    WebCore::PerformanceEntry& entry = measure.returnValue().get();
    RELEASE_AND_RETURN(scope, JSC::JSValue::encode(WebCore::toJS(globalObject, globalObject, entry)));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionIsBuildingSnapshot, (JSC::JSGlobalObject*, JSC::CallFrame*))
{
    return JSC::JSValue::encode(JSC::jsBoolean(StartupSnapshot::isBuilding()));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionLoadSnapshotBuilder, (JSC::JSGlobalObject * globalObject, JSC::CallFrame*))
{
    return JSC::JSValue::encode(DeclaredModuleLoad::requireForCommandLine(defaultGlobalObject(globalObject), InternalModuleRegistry::InternalV8StartupSnapshot));
}

namespace StartupSnapshot {

bool g_isBuilding = false;
bool g_isReading = false;
static std::span<const uint8_t> s_heap;
static bool s_logsCodeCache = false;

bool willRead() { return !s_heap.empty(); }

using IntrinsicGetter = JSValue (*)(Zig::GlobalObject*);
#define INTRINSIC(expression) [](Zig::GlobalObject* g) -> JSValue { return expression; }
static constexpr IntrinsicGetter intrinsics[] = {
    INTRINSIC(g),
    INTRINSIC(g->globalThis()),
    INTRINSIC(g->globalLexicalEnvironment()),
    INTRINSIC(g->processObject()),
    INTRINSIC(g->bunObject()),
    INTRINSIC(g->m_nodeModuleConstructor.getInitializedOnMainThread(g)),
    INTRINSIC(g->generatorFunctionPrototype()),
    INTRINSIC(g->asyncFunctionPrototype()),
    INTRINSIC(g->asyncGeneratorFunctionPrototype()),
    INTRINSIC(g->arrayIteratorPrototype()),
    INTRINSIC(g->mapIteratorPrototype()),
    INTRINSIC(g->setIteratorPrototype()),
    INTRINSIC(g->iteratorHelperPrototype()),
    INTRINSIC(g->stringIteratorStructure()->storedPrototype()),
    INTRINSIC(g->regExpStringIteratorStructure()->storedPrototype()),
    INTRINSIC(g->wrapForValidIteratorStructure()->storedPrototype()),
    INTRINSIC(g->asyncFromSyncIteratorStructure()->storedPrototype()),
    INTRINSIC(g->segmentsStructure()->storedPrototype()),
    INTRINSIC(g->segmentIteratorStructure()->storedPrototype()),
    INTRINSIC(g->m_JSStatsClassStructure.prototype(g)),
    INTRINSIC(g->m_JSStatsBigIntClassStructure.prototype(g)),
    INTRINSIC(g->m_JSStatFSClassStructure.prototype(g)),
    INTRINSIC(g->m_JSStatFSBigIntClassStructure.prototype(g)),
    INTRINSIC(g->m_JSDirentClassStructure.prototype(g)),
    INTRINSIC(g->requireFunctionUnbound()),
    INTRINSIC(g->requireResolveFunctionUnbound()),
    INTRINSIC(g->requireMap()),
    INTRINSIC(g->lazyRequireCacheObject()),
    INTRINSIC(g->vmModuleContextMap()),
    INTRINSIC(g->CommonJSModuleObjectStructure()->storedPrototype()),
    INTRINSIC(g->callSiteStructure()->storedPrototype()),
    INTRINSIC(g->m_JSHashClassStructure.prototype(g)),
    INTRINSIC(g->m_JSHmacClassStructure.prototype(g)),
    INTRINSIC(g->m_JSCipherClassStructure.prototype(g)),
    INTRINSIC(g->m_JSSecretKeyObjectClassStructure.prototype(g)),
    INTRINSIC(g->m_JSPublicKeyObjectClassStructure.prototype(g)),
    INTRINSIC(g->m_JSPrivateKeyObjectClassStructure.prototype(g)),
    INTRINSIC(g->processBindingBuffer()),
    INTRINSIC(g->processBindingConstants()),
    INTRINSIC(g->processBindingFs()),
    INTRINSIC(g->subtleCrypto()),
    INTRINSIC(WebCore::JSPerformanceObserver::getConstructor(g->vm(), g)),
    INTRINSIC(g->throwTypeErrorArgumentsCalleeGetterSetter()->getter()),
};
#undef INTRINSIC

unsigned numberOfIntrinsics() { return std::size(intrinsics) + Bindgen::Counts::numberOfClasses; }

JSValue intrinsic(Zig::GlobalObject* globalObject, unsigned index)
{
    if (index < std::size(intrinsics))
        return intrinsics[index](globalObject);
    return globalObject->m_bindgenAdditions.m_classes[index - std::size(intrinsics)].prototype(globalObject);
}

void innerValues(Zig::GlobalObject* globalObject, JSCell* cell, Vector<JSValue>& values)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    if (auto* map = dynamicDowncast<JSMap>(cell)) {
        auto* iterator = JSMapIterator::create(vm, globalObject->mapIteratorStructure(), map, IterationKind::Entries);
        JSValue key, value;
        while (iterator->nextKeyValue(globalObject, key, value)) {
            values.append(key);
            values.append(value);
        }
    } else if (auto* set = dynamicDowncast<JSSet>(cell)) {
        auto* iterator = JSSetIterator::create(vm, globalObject->setIteratorStructure(), set, IterationKind::Keys);
        JSValue key;
        while (iterator->next(globalObject, key))
            values.append(key);
    } else if (auto* bound = dynamicDowncast<JSBoundFunction>(cell)) {
        values.append(bound->targetFunction());
        values.append(bound->boundThis());
        bound->forEachBoundArg([&](JSValue argument) {
            values.append(argument);
            return IterationStatus::Continue;
        });
    } else if (auto* proxy = dynamicDowncast<ProxyObject>(cell)) {
        values.append(proxy->internalField(ProxyObject::Field::Target).get());
        values.append(proxy->handler());
    } else if (auto* view = dynamicDowncast<JSArrayBufferView>(cell)) {
        if (auto* buffer = view->possiblySharedJSBuffer(globalObject))
            values.append(buffer);
    } else if (auto* tuple = dynamicDowncast<InternalFieldTuple>(cell)) {
        values.append(tuple->getInternalField(0));
        values.append(tuple->getInternalField(1));
    } else if (auto* promise = dynamicDowncast<JSPromise>(cell)) {
        values.append(jsNumber(static_cast<unsigned>(promise->status())));
        values.append(promise->result());
    } else if (auto* reference = dynamicDowncast<JSWeakObjectRef>(cell)) {
        JSCell* target = reference->deref(vm);
        values.append(target ? JSValue(target) : jsUndefined());
    } else if (auto* registry = dynamicDowncast<JSFinalizationRegistry>(cell)) {
        values.append(registry->callback());
    } else if (auto* with = dynamicDowncast<JSWithScope>(cell)) {
        values.append(with->object());
    } else if (auto* emitter = dynamicDowncast<WebCore::JSEventEmitter>(cell)) {
        for (auto& [type, listeners] : emitter->wrapped().eventListenerMap().entries()) {
            for (auto& listener : listeners) {
                if (auto* function = listener->callback().jsFunction()) {
                    values.append(identifierToJSValue(vm, type));
                    values.append(function);
                    values.append(jsNumber(listener->isOnce() ? onceFlag : 0));
                    values.append(jsUndefined());
                }
            }
        }
    } else if (auto target = WebCore::jsEventTargetCast(vm, cell); !target.isNull() && cell->type() != GlobalProxyType) {
        for (auto& type : target.wrapped().eventTypes()) {
            for (auto& listener : target.wrapped().eventListeners(type)) {
                if (auto* function = listener->callback().jsFunction()) {
                    values.append(jsString(vm, type.string()));
                    values.append(function);
                    values.append(jsNumber((listener->isOnce() ? onceFlag : 0) | (listener->useCapture() ? captureFlag : 0) | (listener->isPassive() ? passiveFlag : 0) | (listener->callback().isAttribute() ? attributeFlag : 0) | (listener->resistsStopPropagation() ? resistsStopPropagationFlag : 0) | (listener->callback().isWeak() ? weakFlag : 0)));
                    values.append(listener->abortSignal() ? WebCore::toJS(globalObject, globalObject, *listener->abortSignal()) : jsUndefined());
                    scope.releaseAssertNoExceptionExceptTermination();
                }
            }
        }
    }
    (void)scope.tryClearException();
}

bool hasListeners(VM& vm, JSCell* cell)
{
    return cell->inherits<WebCore::JSEventEmitter>() || (cell->type() != GlobalProxyType && !WebCore::jsEventTargetCast(vm, cell).isNull());
}

bool isNativeSetter(JSCell* cell)
{
    static constexpr ASCIILiteral names[] = {
        "addUncaughtExceptionCaptureCallback"_s,
        "jsFunctionEventTargetSetMaxListeners"_s,
        "jsFunctionRunWhenProcessExits"_s,
        "jsFunctionSetDomainErrorHandler"_s,
        "jsFunctionSetGCPerformanceEntryListener"_s,
        "jsFunctionSetHeapProfileNearHeapLimit"_s,
        "jsFunctionSetHeapSnapshotNearHeapLimit"_s,
        "jsFunctionSetModuleHooks"_s,
        "jsFunctionStartSigintWatchdog"_s,
        "jsFunctionStopSigintWatchdog"_s,
        "jsSetAsyncHooksEnabled"_s,
        "jsSetAsyncHooksSink"_s,
        "jsSetDiagnosticsHook"_s,
        "jsSetPromiseHooks"_s,
        "jsWatchCollectedResources"_s,
        "setConnectResultOrder"_s,
        "setDefaultCA"_s,
        "setHasOpenGroup"_s,
        "setLocalAddress"_s,
        "setMaxHTTPHeaderSize"_s,
        "setResourceTimingBufferSize"_s,
        "setServers"_s,
        "setTLSDefaultCiphers"_s,
        "setUncaughtExceptionCaptureCallback"_s,
    };
    if (cell->classInfo() != JSFunction::info() || !uncheckedDowncast<JSFunction>(cell)->isHostFunction())
        return false;
    return std::ranges::contains(names, uncheckedDowncast<NativeExecutable>(uncheckedDowncast<JSFunction>(cell)->executable())->name());
}

bool isHiddenEdge(Edge edge, UniquedStringImpl* key, unsigned number)
{
    if (edge == Edge::Module)
        return InternalModuleRegistry::nameOf(number).startsWith("internal"_s);
    if (key && key->isSymbol() && static_cast<SymbolImpl*>(key)->isPrivate())
        return true;
    return edge == Edge::LinkTimeConstant || edge == Edge::Binding || edge == Edge::FunctionScope || edge == Edge::Inner || edge == Edge::WeakMapValue;
}

bool trustsItsCallers(Edge edge, JSCell* cell)
{
    auto* function = dynamicDowncast<JSFunction>(cell);
    return function && function->classInfo() == JSFunction::info() && (function->isHostFunction() || edge == Edge::LinkTimeConstant);
}

bool canReplaceInBuiltinModule(JSValue old, JSValue value)
{
    if (!old || !old.isObject() || old == value)
        return true;
    switch (old.asCell()->type()) {
    case FinalObjectType:
        return true;
    case JSFunctionType:
        // A module that was loaded late has read what the builder put in the place of a native function.
        return !uncheckedDowncast<JSFunction>(old)->isHostFunction() || value.isCallable();
    case InternalFieldTupleType:
        return false;
    default:
        return value.isUndefinedOrNull() || value.isObject();
    }
}

bool readsInternalFieldsOfVariables(JSCell* cell)
{
    auto* function = dynamicDowncast<JSFunction>(cell);
    if (!function || function->isHostFunction() || !isInBuiltinCode(function->jsExecutable()))
        return false;
    StringView text = function->jsExecutable()->topLevelExecutable()->source().view();
    for (auto call : { "@getInternalField("_s, "@putInternalField("_s }) {
        for (size_t at = text.find(call); at != notFound; at = text.find(call, at)) {
            at += call.length();
            if (at < text.length() && text[at] != '@')
                return true;
        }
    }
    return false;
}

// What built-in code passes to these can come from the snapshot.
template<void (*settle)(JSGlobalObject*, JSPromise*, JSValue)>
static EncodedJSValue JSC_HOST_CALL_ATTRIBUTES settleIfPending(JSGlobalObject* globalObject, CallFrame* callFrame)
{
    if (auto* promise = dynamicDowncast<JSPromise>(callFrame->argument(0)); promise && promise->status() == JSPromise::Status::Pending) {
        promise->willBeSettledByScript(globalObject->vm());
        settle(globalObject, promise, callFrame->argument(1));
    }
    return JSValue::encode(jsUndefined());
}

static void checkPromisesOfBuiltinCode(Zig::GlobalObject* globalObject)
{
    VM& vm = globalObject->vm();
    auto replace = [&](LinkTimeConstant constant, NativeFunction function) {
        globalObject->m_linkTimeConstants[static_cast<unsigned>(constant)].set(vm, globalObject, JSFunction::create(vm, globalObject, 2, String(), function, ImplementationVisibility::Private));
    };
    replace(LinkTimeConstant::resolvePromise, settleIfPending<[](JSGlobalObject* g, JSPromise* promise, JSValue value) { promise->resolvePromise(g, g->vm(), value); }>);
    replace(LinkTimeConstant::rejectPromise, settleIfPending<[](JSGlobalObject* g, JSPromise* promise, JSValue value) { promise->rejectPromise(g->vm(), value); }>);
    replace(LinkTimeConstant::resolvePromiseWithFirstResolvingFunctionCallCheck, settleIfPending<[](JSGlobalObject* g, JSPromise* promise, JSValue value) { promise->resolve(g, g->vm(), value); }>);
    replace(LinkTimeConstant::rejectPromiseWithFirstResolvingFunctionCallCheck, settleIfPending<[](JSGlobalObject* g, JSPromise* promise, JSValue value) { promise->reject(g->vm(), value); }>);
}

static JSValue exportOf(Zig::GlobalObject* globalObject, InternalModuleRegistry::Field id, ASCIILiteral name)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue module = DeclaredModuleLoad::requireForCommandLine(globalObject, id);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, module.get(globalObject, Identifier::fromString(vm, name)));
}

JSValue nativesExport(Zig::GlobalObject* globalObject, ASCIILiteral name)
{
    return exportOf(globalObject, InternalModuleRegistry::InternalV8SnapshotNatives, name);
}

static std::array<UniquedStringImpl*, 3> arrowVariableNames(VM& vm)
{
    auto& names = vm.propertyNames->builtinNames();
    return { names.thisPrivateName().impl(), names.newTargetLocalPrivateName().impl(), names.derivedConstructorPrivateName().impl() };
}

bool isHiddenVariable(VM& vm, UniquedStringImpl* name)
{
    bool isOfComputedField = name->isSymbol() && static_cast<SymbolImpl*>(name)->isPrivate() && static_cast<SymbolImpl*>(name)->isRegistered();
    return isOfComputedField || std::ranges::contains(arrowVariableNames(vm), name);
}

bool generateCode(Zig::GlobalObject* globalObject, Code& code)
{
    if (code.codeBlock)
        return true;
    VM& vm = globalObject->vm();
    ParserError error;
    auto mode = globalObject->defaultCodeGenerationMode();
    if (code.isFunction()) {
        auto* unlinked = code.function()->unlinkedExecutable();
        auto kind = unlinked->isClassConstructorFunction() || unlinked->constructorKind() == ConstructorKind::Naked ? CodeSpecializationKind::CodeForConstruct : CodeSpecializationKind::CodeForCall;
        code.codeBlock = unlinked->unlinkedCodeBlockFor(vm, code.executable->source(), kind, mode, error, unlinked->parseMode());
    } else if (auto* program = dynamicDowncast<ProgramExecutable>(code.executable))
        code.codeBlock = vm.codeCache()->getUnlinkedProgramCodeBlock(vm, program, program->source(), mode, error);
    else if (auto* eval = dynamicDowncast<EvalExecutable>(code.executable))
        code.codeBlock = vm.codeCache()->getUnlinkedEvalCodeBlock(vm, static_cast<IndirectEvalExecutable*>(eval), eval->source(), mode, error, EvalContextType::None);
    if (!code.codeBlock || error.isValid())
        return false;

    auto names = arrowVariableNames(vm);
    for (auto& constant : code.codeBlock->constantRegisters()) {
        auto* table = constant.get().isCell() ? dynamicDowncast<SymbolTable>(constant.get().asCell()) : nullptr;
        for (unsigned i = 0; table && i < names.size(); ++i) {
            if (table->contains(names[i]))
                code.arrowVariables |= 1 << i;
        }
    }
    return true;
}

unsigned numberOfInnerFunctions(const Code& code)
{
    return code.codeBlock->numberOfFunctionDecls() + code.codeBlock->numberOfFunctionExprs();
}

UnlinkedFunctionExecutable* innerFunction(const Code& code, unsigned index)
{
    unsigned declarations = code.codeBlock->numberOfFunctionDecls();
    return index < declarations ? code.codeBlock->functionDecl(index) : code.codeBlock->functionExpr(index - declarations);
}

Code linkInnerFunction(VM& vm, const Code& outer, UnlinkedFunctionExecutable* inner)
{
    auto* executable = inner->link(vm, outer.executable->topLevelExecutable(), outer.executable->source(), std::nullopt, NoIntrinsic, outer.executable->isInsideOrdinaryFunction());
    bool seesOuterVariables = inner->isArrowFunction() || isGeneratorOrAsyncFunctionBodyParseMode(inner->parseMode());
    return { executable, nullptr, seesOuterVariables ? outer.arrowVariables : static_cast<uint8_t>(0) };
}

Ref<SourceProvider> createSourceProvider(const String& text, const String& url, const String& origin, const TextPosition& position, bool isOfCompiledFunction)
{
    SourceOrigin sourceOrigin { WTF::URL(origin) };
    if (isOfCompiledFunction)
        return NodeVM::createCompiledFunctionSourceProvider(text, sourceOrigin, String(url), position);
    return StringSourceProvider::create(text, sourceOrigin, String(url), SourceTaintedOrigin::Untainted, position, SourceProviderSourceType::Program);
}

uint64_t checksumOfBytecode(std::span<const uint8_t> bytes, StringView text)
{
    auto characters = text.is8Bit() ? asBytes(text.span8()) : asBytes(text.span16());
    return highway_xxhash3_64(bytes.data(), bytes.size(), highway_xxhash3_64(characters.data(), characters.size(), 0));
}

struct ModuleBytecode {
    uint64_t checksum { 0 };
    std::span<const uint8_t> bytes;
};
static std::array<ModuleBytecode, BUN_NATIVE_MODULE_START_INDEX>* s_bytecodeOfModules;

void setBytecodeOfModule(unsigned id, uint64_t checksum, std::span<const uint8_t> bytes)
{
    if (!s_bytecodeOfModules)
        s_bytecodeOfModules = new std::remove_pointer_t<decltype(s_bytecodeOfModules)>();
    (*s_bytecodeOfModules)[id] = { checksum, bytes };
}

NEVER_INLINE UnlinkedFunctionExecutable* decodeModule(VM& vm, uint32_t id, const SourceCode& source)
{
    BUN_REMOVABLE_DEFINITION(Tools, decodeModule);
    auto [checksum, bytes] = s_bytecodeOfModules ? (*s_bytecodeOfModules)[id] : ModuleBytecode();
    if (bytes.empty() || checksum != checksumOfBytecode(bytes, source.view()))
        return nullptr;
    return decodeBuiltinFunction(vm, NodeVM::createOwnedCachedBytecode(bytes), *source.provider(), bun_internal_modules_header.sourceStamp);
}

struct Variable {
    JSLexicalEnvironment* scope { nullptr };
    JSValue value;
};

// Nothing where a scope that is searched when the code runs comes first.
static Variable findStatically(JSScope* scope, UniquedStringImpl* name)
{
    for (; scope && scope->type() == LexicalEnvironmentType; scope = scope->next()) {
        auto* environment = uncheckedDowncast<JSLexicalEnvironment>(scope);
        if (auto entry = environment->symbolTable()->get(name); !entry.isNull())
            return { environment, environment->variableAt(entry.scopeOffset()).get() };
        if (environment->symbolTable()->usesSloppyEval())
            break;
    }
    return {};
}

ASCIILiteral findBrokenAssumption(VM& vm, FunctionExecutable* executable, uint8_t arrowVariables, JSScope* scope)
{
    auto* unlinked = executable->unlinkedExecutable();
    auto& names = vm.propertyNames->builtinNames();
    bool isInDerivedConstructor = unlinked->isArrowFunction() && unlinked->derivedContextType() == DerivedContextType::DerivedConstructorContext;

    if (isInDerivedConstructor) {
        auto arrowNames = arrowVariableNames(vm);
        for (unsigned i = 0; i < arrowNames.size(); ++i) {
            if (!(arrowVariables & (1 << i)))
                continue;
            auto variable = findStatically(scope, arrowNames[i]);
            bool isThis = !i;
            if (!variable.scope || !(isThis ? !variable.value || variable.value.isObject() : variable.value && variable.value.isConstructor()))
                return "an arrow function lacks the state of the constructor it is in"_s;
        }
    }

    auto hasBrands = [&](JSLexicalEnvironment* environment, bool isStatic) {
        ScopeOffset offset(isStatic ? PrivateNameEntry::privateClassBrandOffset : PrivateNameEntry::privateBrandOffset);
        if (!environment->isValidScopeOffset(offset))
            return false;
        JSValue brand = environment->variableAt(offset).get();
        return isStatic ? !!brand : isPrivateSymbol(brand);
    };
    if (auto* privateNames = unlinked->parentPrivateNameEnvironment()) {
        for (auto& [name, entry] : *privateNames) {
            auto variable = findStatically(scope, name.get());
            if (!variable.scope || !variable.value)
                return "a function lacks a private name of its class"_s;
            if (entry.isField() ? !isPrivateSymbol(variable.value) : !variable.value.isObject() || !hasBrands(variable.scope, entry.isStatic()))
                return "a private name has a value of the wrong kind"_s;
        }
    }
    if (unlinked->privateBrandRequirement() == PrivateBrandRequirement::Needed) {
        auto variable = findStatically(scope, names.privateBrandPrivateName().impl());
        if (!variable.scope || !hasBrands(variable.scope, false))
            return "a constructor lacks the brand of its class"_s;
    }

    if (unlinked->parseMode() == SourceParseMode::ClassFieldInitializerMode) {
        for (auto& element : *unlinked->classElementDefinitions()) {
            if (element.kind != UnlinkedFunctionExecutable::ClassElementDefinition::Kind::FieldWithComputedPropertyKey)
                continue;
            JSValue key = findStatically(scope, element.ident.impl()).value;
            if (!key || !(key.isString() || key.isSymbol()) || isPrivateSymbol(key))
                return "a class lacks the computed name of a field"_s;
        }
    }

    auto checked = unlinked->parentScopeTDZVariables();
    for (JSScope* current = scope; current; current = current->next()) {
        if (current->type() != LexicalEnvironmentType)
            continue;
        auto* environment = uncheckedDowncast<JSLexicalEnvironment>(current);
        auto* table = environment->symbolTable();
        bool hasEmptySlot = false;
        for (unsigned i = table->scopeSize(); i-- && !hasEmptySlot;)
            hasEmptySlot = !environment->variableAt(ScopeOffset(i)).get();
        if (!hasEmptySlot)
            continue;
        Vector<UniquedStringImpl*, 8> emptyNames;
        {
            ConcurrentJSLocker locker(table->m_lock);
            for (auto it = table->begin(locker), end = table->end(locker); it != end; ++it) {
                if (!environment->variableAt(it->value.scopeOffset()).get())
                    emptyNames.append(it->key.get());
            }
        }
        for (auto* name : emptyNames) {
            if (name == names.thisPrivateName().impl()) {
                if (unlinked->isArrowFunction() && !isInDerivedConstructor && findStatically(scope, name).scope == environment)
                    return "an arrow function has no `this`"_s;
                continue;
            }
            // Only the code that evaluates the class reads one that no private name needs.
            if (name == names.privateBrandPrivateName().impl() || name == names.privateClassBrandPrivateName().impl())
                continue;
            if (auto* first = findStatically(scope, name).scope; first && first != environment)
                continue;
            // A direct eval checks the variables of such scopes only.
            if (table->scopeType() != SymbolTable::LexicalScope)
                return "a variable that has no temporal dead zone is uninitialized"_s;
            auto* link = checked.get();
            while (link && !link->contains(name))
                link = link->parent();
            if (!link)
                return "a function reads an uninitialized variable without a check"_s;
        }
    }
    return {};
}

static JSValue callExport(Zig::GlobalObject* globalObject, ASCIILiteral name)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    JSValue function = exportOf(globalObject, InternalModuleRegistry::InternalV8StartupSnapshot, name);
    RETURN_IF_EXCEPTION(scope, {});
    JSValue result = JSC::call(globalObject, function, ArgList(), "not a function"_s);
    RETURN_IF_EXCEPTION(scope, {});
    return result;
}

extern "C" void Bun__StartupSnapshot__willBuild() { g_isBuilding = true; }
extern "C" void Bun__StartupSnapshot__setHeap(const uint8_t* bytes, size_t length, bool logsCodeCache)
{
    s_heap = { bytes, length };
    s_logsCodeCache = logsCodeCache;
}
extern "C" uint32_t Bun__StartupSnapshot__builtinsStamp() { return bun_internal_modules_header.sourceStamp; }

extern "C" NEVER_INLINE EncodedJSValue Bun__StartupSnapshot__start(Zig::GlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Tools, Bun__StartupSnapshot__start);
    if (g_isBuilding) {
        static std::once_flag once;
        std::call_once(once, startRecording, globalObject);
        return JSValue::encode(jsUndefined());
    }
    static bool hasStarted = false;
    if (!willRead() || std::exchange(hasStarted, true))
        return JSValue::encode(jsUndefined());
    checkPromisesOfBuiltinCode(globalObject);
    unsigned numberOfCodeCaches = 0;
    if (String error = read(globalObject, s_heap, numberOfCodeCaches); !error.isNull()) {
        fprintf(stderr, "Failed to load the startup snapshot: %s.\n", makeUTF8CString(error).legacyCStringPointer());
        std::_Exit(14);
    }
    if (s_logsCodeCache)
        fprintf(stderr, "snapshot contains %u code cache\n", numberOfCodeCaches);
    if (globalObject->internalModuleRegistry()->internalField(InternalModuleRegistry::InternalV8StartupSnapshot).get().isUndefined())
        return JSValue::encode(jsUndefined());
    return JSValue::encode(callExport(globalObject, "runDeserializeCallbacks"_s));
}

extern "C" NEVER_INLINE bool Bun__StartupSnapshot__runSerializeCallbacks(Zig::GlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Tools, Bun__StartupSnapshot__runSerializeCallbacks);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    callExport(globalObject, "runSerializeCallbacks"_s);
    auto* exception = scope.exception();
    if (!exception)
        return true;
    (void)scope.tryClearException();
    Zig::GlobalObject::reportUncaughtExceptionAtEventLoop(globalObject, exception);
    return false;
}

extern "C" NEVER_INLINE bool Bun__StartupSnapshot__write(Zig::GlobalObject* globalObject, bool withCodeCache, bool* hasMainFunction, void* out, void (*append)(void*, FfiSlice<uint8_t>))
{
    BUN_REMOVABLE_DEFINITION(Tools, Bun__StartupSnapshot__write);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    JSValue hasMain = callExport(globalObject, "hasDeserializeMain"_s);
    if (scope.exception())
        return false;
    *hasMainFunction = hasMain.isTrue();
    Vector<uint8_t> heap;
    if (!write(globalObject, withCodeCache, heap))
        return false;
    append(out, { heap.span().data(), heap.size() });
    return true;
}

} // namespace StartupSnapshot
} // namespace Bun
