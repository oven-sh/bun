#include "root.h"
#include "ErrorStackFrame.h"
#include "ErrorStackTrace.h"
#include "headers-handwritten.h"
#include "headers.h"
#include "JavaScriptCore/JSObject.h"
#include "JavaScriptCore/JSFunction.h"
#include "JavaScriptCore/JSString.h"
#include "JavaScriptCore/JSCJSValue.h"
#include "JavaScriptCore/JSGlobalObject.h"
#include "ZigGlobalObject.h"
#include "JSBuffer.h"
#include "JavaScriptCore/ObjectConstructor.h"
#include "JavaScriptCore/PropertyNameArray.h"
#include "JavaScriptCore/JSArray.h"
#include "JavaScriptCore/IdentifierInlines.h"
#include "JavaScriptCore/CodeBlock.h"
#include "JavaScriptCore/PolymorphicCallStubRoutine.h"
#include "JavaScriptCore/StackVisitor.h"
#include "JavaScriptCore/JSMapInlines.h"
#include "JavaScriptCore/JSMapIterator.h"
#include "JavaScriptCore/JSSetInlines.h"
#include "JavaScriptCore/JSSetIterator.h"
#include "JavaScriptCore/JSWeakMap.h"
#include "JavaScriptCore/JSWeakSet.h"
#include "JavaScriptCore/WeakMapImplInlines.h"

// BytecodeUseDef.h needs a generated header that is not on the path of every build.
namespace JSC {
void computeUsesForBytecodeIndexImpl(const JSInstruction*, Checkpoint, NOESCAPE const ScopedLambda<void(VirtualRegister)>&, NOESCAPE const ScopedLambda<const BitVector&(unsigned)>&);
}

namespace Bun {

using namespace JSC;

Structure* createUtilInspectOptionsStructure(VM& vm, JSC::JSGlobalObject* globalObject)
{
    Structure* structure = globalObject->structureCache().emptyObjectStructureForPrototype(globalObject, globalObject->objectPrototype(), 3);
    PropertyOffset offset;
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "stylize"_s), 0, offset);
    RELEASE_ASSERT(offset == 0);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "depth"_s), 0, offset);
    RELEASE_ASSERT(offset == 1);
    structure = Structure::addPropertyTransition(vm, structure, Identifier::fromString(vm, "colors"_s), 0, offset);
    RELEASE_ASSERT(offset == 2);
    return structure;
}

JSObject* createInspectOptionsObject(VM& vm, Zig::GlobalObject* globalObject, unsigned max_depth, bool colors)
{
    JSFunction* stylizeFn = colors ? globalObject->utilInspectStylizeColorFunction() : globalObject->utilInspectStylizeNoColorFunction();
    if (!stylizeFn) return nullptr;
    JSObject* options = JSC::constructEmptyObject(vm, globalObject->utilInspectOptionsStructure());
    options->putDirectOffset(vm, 0, stylizeFn);
    options->putDirectOffset(vm, 1, jsNumber(max_depth));
    options->putDirectOffset(vm, 2, jsBoolean(colors));
    return options;
}

extern "C" JSC::EncodedJSValue JSC__JSValue__callCustomInspectFunction(
    Zig::GlobalObject* globalObject,
    JSC::EncodedJSValue encodedFunctionValue,
    JSC::EncodedJSValue encodedThisValue,
    unsigned depth,
    unsigned max_depth,
    bool colors)
{
    JSValue functionToCall = JSValue::decode(encodedFunctionValue);
    JSValue thisValue = JSValue::decode(encodedThisValue);
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    auto callData = JSC::getCallData(functionToCall);
    MarkedArgumentBuffer arguments;
    arguments.append(jsNumber(depth));
    bool canSkipUtilInspect = WebCore::isInspectFunctionOfBuffer(functionToCall);
    if (auto* object = canSkipUtilInspect ? nullptr : thisValue.getObject()) {
        JSValue utilFreeInspect = object->getIfPropertyExists(globalObject, WebCore::builtinNames(vm).inspectWithoutUtilPrivateName());
        RETURN_IF_EXCEPTION(scope, {});
        canSkipUtilInspect = utilFreeInspect == functionToCall;
    }
    if (canSkipUtilInspect) {
        // The one of Buffer reads `showHidden` of the second operand.
        arguments.append(constructEmptyObject(globalObject));
    } else {
        JSObject* options = Bun::createInspectOptionsObject(vm, globalObject, max_depth, colors);
        RETURN_IF_EXCEPTION(scope, {});
        JSFunction* inspectFn = globalObject->utilInspectFunction();
        RETURN_IF_EXCEPTION(scope, {});
        arguments.append(options);
        arguments.append(inspectFn);
    }

    auto inspectRet = JSC::profiledCall(globalObject, ProfilingReason::API, functionToCall, callData, thisValue, arguments);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, JSValue::encode(inspectRet));
}

// After a tail call, the frame below a function is at the call of the function that made it.
static bool isCallingFunction(StackVisitor& visitor, JSFunction* function)
{
    CodeBlock* codeBlock = visitor->codeBlock();
    BytecodeIndex bytecodeIndex = visitor->bytecodeIndex();
    if (!visitor->isInlinedDFGFrame() && !JITCode::isOptimizingJIT(codeBlock->jitType())) {
        VirtualRegister callee;
        auto recordFirstUse = [&](VirtualRegister used) {
            if (!callee.isValid())
                callee = used;
        };
        auto bitVector = [&](unsigned index) -> const BitVector& {
            return codeBlock->bitVector(index);
        };
        computeUsesForBytecodeIndexImpl(codeBlock->instructionAt(bytecodeIndex), bytecodeIndex.checkpoint(), recordFirstUse, bitVector);
        return callee.isValid() && visitor->callFrame()->r(callee).jsValue() == function;
    }

    // Optimized code does not keep the callee where the bytecode has it.
    ICStatusMap statuses;
    codeBlock->baselineAlternative()->getICStatusMap(statuses);
    bool hasCalled = false;
    if (auto* callLinkInfo = statuses.get(CodeOrigin(bytecodeIndex)).callLinkInfo) {
        callLinkInfo->forEachDependentCell([&](JSCell* cell) {
            hasCalled |= cell == function || cell == function->executable();
        });
    }
    return hasCalled;
}

// (fn) => the text that the engine has of the script that called the running function `fn`
// [url, isInFile, line, column, lineText, columnInLineText], as of a frame in internal/process/fatal_exception.
JSC_DEFINE_HOST_FUNCTION_WITH_ATTRIBUTES(jsFunctionGetCallerSource, __attribute__((minsize)), (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue function = callFrame->argument(0);
    bool foundFunction = false;
    CodeBlock* codeBlock = nullptr;
    BytecodeIndex bytecodeIndex;
    String url;
    StackVisitor::visit(callFrame, vm, [&](StackVisitor& visitor) {
        if (!foundFunction) {
            foundFunction = visitor->callee().isCell() && function == visitor->callee().asCell();
            return IterationStatus::Continue;
        }
        CodeBlock* candidate = visitor->isNativeCalleeFrame() ? nullptr : visitor->codeBlock();
        if (candidate && !candidate->unlinkedCodeBlock()->isBuiltinFunction() && (!Options::useTailCalls() || isCallingFunction(visitor, uncheckedDowncast<JSFunction>(function)))) {
            codeBlock = candidate;
            bytecodeIndex = visitor->bytecodeIndex();
            url = Zig::sourceURL(visitor);
        }
        return IterationStatus::Done;
    });
    auto* provider = codeBlock ? codeBlock->source().provider() : nullptr;
    if (!provider)
        return JSValue::encode(jsUndefined());

    auto position = getAdjustedPositionForBytecode(codeBlock, bytecodeIndex);
    ZigStackFrame remapped;
    remapped.position = position;
    remapped.source_url = Bun::toStringRef(url);
    bool isOriginalSource = url.isEmpty() || isNodeVMCode(codeBlock) || url != provider->sourceURL();
    if (!isOriginalSource)
        Bun__remapStackFramePositions(bunVM(globalObject), &remapped, 1, BunPositionSpace::Original);
    bool didPositionChange = remapped.position.line_zero_based != position.line_zero_based || remapped.position.column_zero_based != position.column_zero_based;
    auto [text, column] = sourceLineAt(codeBlock, position);

    MarkedArgumentBuffer values;
    values.append(isOriginalSource ? jsUndefined() : jsString(vm, remapped.source_url.toWTFString().impl()));
    values.append(jsBoolean(!isOriginalSource && (didPositionChange || provider->provenance() == SourceProvenance::Static)));
    values.append(jsNumber(remapped.position.line().oneBasedInt()));
    values.append(jsNumber(remapped.position.column().oneBasedInt()));
    values.append(jsString(vm, text.toString().impl()));
    values.append(jsNumber(column));
    ASSERT(!values.hasOverflowed());
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), values)));
}

template<typename Iterator>
static Iterator* cloneIterator(VM& vm, Structure* structure, Iterator* iterator)
{
    auto* clone = Iterator::create(vm, structure, iterator->iteratedObject(), iterator->kind());
    if (auto* storage = iterator->tryGetStorage())
        clone->setStorage(vm, storage);
    clone->setEntry(vm, iterator->entry());
    return clone;
}

// internalBinding("util").previewEntries(value[, isIterator])
JSC_DEFINE_HOST_FUNCTION(jsFunctionPreviewEntries, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSValue value = callFrame->argument(0);

    JSMapIterator* mapIterator = nullptr;
    JSSetIterator* setIterator = nullptr;
    if (auto* iterator = dynamicDowncast<JSMapIterator>(value))
        mapIterator = cloneIterator(vm, globalObject->mapIteratorStructure(), iterator);
    else if (auto* iterator = dynamicDowncast<JSSetIterator>(value))
        setIterator = cloneIterator(vm, globalObject->setIteratorStructure(), iterator);
    else if (auto* map = dynamicDowncast<JSMap>(value))
        mapIterator = JSMapIterator::create(vm, globalObject->mapIteratorStructure(), map, IterationKind::Entries);
    else if (auto* set = dynamicDowncast<JSSet>(value))
        setIterator = JSSetIterator::create(vm, globalObject->setIteratorStructure(), set, IterationKind::Values);

    MarkedArgumentBuffer entries;
    bool isKeyValue = false;
    if (mapIterator) {
        IterationKind kind = mapIterator->kind();
        isKeyValue = kind == IterationKind::Entries;
        JSValue key, entry;
        while (mapIterator->nextKeyValue(globalObject, key, entry)) {
            if (kind != IterationKind::Values)
                entries.append(key);
            if (kind != IterationKind::Keys)
                entries.append(entry);
        }
    } else if (setIterator) {
        isKeyValue = setIterator->kind() == IterationKind::Entries;
        while (JSValue key = setIterator->nextWithAdvance(vm)) {
            entries.append(key);
            if (isKeyValue)
                entries.append(key);
        }
    } else if (auto* weakMap = dynamicDowncast<JSWeakMap>(value)) {
        isKeyValue = true;
        weakMap->takeSnapshot(entries);
    } else if (auto* weakSet = dynamicDowncast<JSWeakSet>(value))
        weakSet->takeSnapshot(entries);
    else
        return JSValue::encode(jsUndefined());

    if (entries.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    JSArray* array = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), entries);
    RETURN_IF_EXCEPTION(scope, {});
    if (callFrame->argumentCount() == 1)
        return JSValue::encode(array);
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArrayPair(globalObject, array, jsBoolean(isKeyValue))));
}

JSC_DEFINE_HOST_FUNCTION(jsFunctionGetOriginalConstructorName, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    JSObject* object = callFrame->argument(0).getObject();
    String name = object ? object->originalConstructorName() : String();
    return JSValue::encode(name.isEmpty() ? jsUndefined() : jsString(globalObject->vm(), name.impl()));
}

// Port of V8's `internalBinding('util').getOwnNonIndexProperties(object, filter)` used by
// util.inspect and the REPL completer: own keys minus array indices, without materializing
// a name (or descriptor) per element the way Object.getOwnPropertyNames() on an array would.
// `filter` is Node's PropertyFilter bitmask: ONLY_ENUMERABLE = 2, SKIP_STRINGS = 8, SKIP_SYMBOLS = 16.
JSC_DEFINE_HOST_FUNCTION(jsFunctionGetOwnNonIndexProperties, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto& vm = JSC::getVM(globalObject);
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSObject* object = callFrame->argument(0).toObject(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    int32_t filter = callFrame->argument(1).toInt32(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    constexpr int32_t ONLY_ENUMERABLE = 1 << 1;
    constexpr int32_t SKIP_STRINGS = 1 << 3;
    constexpr int32_t SKIP_SYMBOLS = 1 << 4;

    if ((filter & SKIP_STRINGS) && (filter & SKIP_SYMBOLS))
        RELEASE_AND_RETURN(scope, JSValue::encode(constructEmptyArray(globalObject, nullptr)));
    PropertyNameMode propertyNameMode = PropertyNameMode::StringsAndSymbols;
    if (filter & SKIP_STRINGS)
        propertyNameMode = PropertyNameMode::Symbols;
    else if (filter & SKIP_SYMBOLS)
        propertyNameMode = PropertyNameMode::Strings;
    DontEnumPropertiesMode dontEnumMode = (filter & ONLY_ENUMERABLE) ? DontEnumPropertiesMode::Exclude : DontEnumPropertiesMode::Include;

    PropertyNameArrayBuilder propertyNames(vm, propertyNameMode, PrivateSymbolMode::Exclude);
    // The ordinary [[OwnPropertyKeys]] (Array included) and the typed array one are both "the
    // indices, then getOwnNonIndexPropertyNames()", so for those the indices are never produced.
    // Anything else that overrides it (Proxy, String objects, arguments, module namespaces, ...)
    // has to be asked for all of its keys, and the loop below drops the indices again.
    if (isTypedArrayType(object->type()) || !object->structure()->typeInfo().overridesGetOwnPropertyNames())
        object->getOwnNonIndexPropertyNames(globalObject, propertyNames, dontEnumMode);
    else
        object->methodTable()->getOwnPropertyNames(object, globalObject, propertyNames, dontEnumMode);
    RETURN_IF_EXCEPTION(scope, {});

    MarkedArgumentBuffer keys;
    for (const auto& propertyName : propertyNames) {
        if (!propertyName.isSymbol() && parseIndex(propertyName))
            continue;
        keys.append(identifierToJSValue(vm, propertyName));
    }
    if (keys.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), keys)));
}

String inspectLikeNode(Zig::GlobalObject* globalObject, JSValue value, JSValue options)
{
    auto scope = DECLARE_THROW_SCOPE(getVM(globalObject));
    JSFunction* inspectFunction = globalObject->utilInspectFunction();
    RETURN_IF_EXCEPTION(scope, {});
    MarkedArgumentBuffer arguments;
    arguments.append(value);
    arguments.append(options);
    JSValue text = JSC::call(globalObject, inspectFunction, getCallData(inspectFunction), jsUndefined(), arguments);
    RETURN_IF_EXCEPTION(scope, {});
    RELEASE_AND_RETURN(scope, text.toWTFString(globalObject));
}

// Empty for what is no Error, for the errors of the parser, and if inspecting throws.
extern "C" __attribute__((minsize)) BunString Bun__inspectUncaughtError(JSGlobalObject* lexicalGlobalObject, EncodedJSValue encodedValue, bool colors)
{
    auto* globalObject = defaultGlobalObject(lexicalGlobalObject);
    auto& vm = getVM(globalObject);
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue value = JSValue::decode(encodedValue);
    if (auto* exception = dynamicDowncast<JSC::Exception>(value))
        value = exception->value();
    auto* error = dynamicDowncast<ErrorInstance>(value);
    if (!error || error->errorType() == ErrorType::AggregateError || scope.exception())
        return BunStringEmpty;

    JSObject* options = constructEmptyObject(globalObject);
    options->putDirect(vm, Identifier::fromString(vm, "colors"_s), jsBoolean(colors));
    options->putDirect(vm, Identifier::fromString(vm, "customInspect"_s), jsBoolean(false));
    options->putDirect(vm, Identifier::fromString(vm, "depth"_s), jsNumber(5));
    String text = inspectLikeNode(globalObject, error, options);
    if (scope.exception()) [[unlikely]] {
        (void)scope.tryClearException();
        return BunStringEmpty;
    }
    return Bun::toStringRef(text).leak();
}

}
