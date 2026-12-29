#include "StartupSnapshot.h"
#include "StartupSnapshotFormat.h"

#include "AsyncContextFrame.h"
#include "BunProcess.h"
#include "EventEmitter.h"
#include "GeneratedDOMURL.h"
#include "GeneratedDnsInternals.h"
#include "GeneratedEvent.h"
#include "GeneratedEventTarget.h"
#include "GeneratedMIMEType.h"
#include "GeneratedPerformance.h"
#include "GeneratedTimer.h"
#include "InternalModuleRegistry.h"
#include "JSCommonJSModule.h"
#include "NodeVM.h"
#include "RemovableFeatures.h"
#include "StrongRootBlock.h"
#include <JavaScriptCore/AbstractSlotVisitorInlines.h>
#include <JavaScriptCore/BigIntObject.h>
#include <JavaScriptCore/BooleanObject.h>
#include <JavaScriptCore/BrandedStructure.h>
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/CachedBytecode.h>
#include <JavaScriptCore/ClonedArguments.h>
#include <JavaScriptCore/DateInstance.h>
#include <JavaScriptCore/DeferGCInlines.h>
#include <JavaScriptCore/DirectArguments.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/EvalExecutable.h>
#include <JavaScriptCore/FrameTracers.h>
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/HeapAnalyzer.h>
#include <JavaScriptCore/HeapIterationScope.h>
#include <JavaScriptCore/HeapProfiler.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSArrayIterator.h>
#include <JavaScriptCore/JSAsyncGenerator.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSCustomGetterFunction.h>
#include <JavaScriptCore/JSCustomSetterFunction.h>
#include <JavaScriptCore/JSFinalizationRegistry.h>
#include <JavaScriptCore/JSFunctionWithFields.h>
#include <JavaScriptCore/JSGenerator.h>
#include <JavaScriptCore/JSGlobalLexicalEnvironment.h>
#include <JavaScriptCore/JSLexicalEnvironment.h>
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSPromiseReaction.h>
#include <JavaScriptCore/JSSet.h>
#include <JavaScriptCore/JSSetIterator.h>
#include <JavaScriptCore/JSStringIterator.h>
#include <JavaScriptCore/JSWeakMap.h>
#include <JavaScriptCore/JSWeakObjectRef.h>
#include <JavaScriptCore/JSWeakSet.h>
#include <JavaScriptCore/JSWithScope.h>
#include <JavaScriptCore/LinkTimeConstant.h>
#include <JavaScriptCore/Lookup.h>
#include <JavaScriptCore/MarkedSpaceInlines.h>
#include <JavaScriptCore/NumberObject.h>
#include <JavaScriptCore/ProgramExecutable.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/RegExpConstructor.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/ScopedArguments.h>
#include <JavaScriptCore/SourceCodeKey.h>
#include <JavaScriptCore/StrictEvalActivation.h>
#include <JavaScriptCore/StringObject.h>
#include <JavaScriptCore/SymbolObject.h>
#include <JavaScriptCore/SymbolTableInlines.h>
#include <JavaScriptCore/WeakMapImplInlines.h>
#include <wtf/text/StringToIntegerConversion.h>

extern "C" uint64_t highway_xxhash3_64(const uint8_t*, size_t, uint64_t);

namespace Bun::StartupSnapshot {
// Only `--build-snapshot` runs this.
#pragma clang attribute push(__attribute__((minsize)), apply_to = function)

static NEVER_INLINE Vector<unsigned> sortedOrder(const Vector<uint64_t>& keys)
{
    Vector<unsigned> order(keys.size(), [](size_t i) { return static_cast<unsigned>(i); });
    std::ranges::sort(order, {}, [&](unsigned i) { return std::pair { keys[i], i }; });
    return order;
}

// A stable sort. Every instantiation of the standard ones is several kilobytes.
template<typename T, typename Key> static void sortBy(Vector<T>& items, Key key)
{
    items = sortedOrder(items.map([&](const T& item) -> uint64_t { return std::invoke(key, item); })).map([&](unsigned i) { return items[i]; });
}

// MARK: - The state of a cell

struct Slot {
    RefPtr<UniquedStringImpl> key;
    JSValue value;
    unsigned attributes { 0 };
};

struct Element {
    uint32_t index;
    JSValue value;
    unsigned attributes;
};

struct State {
    JSValue prototype;
    Vector<Slot> properties;
    Vector<Slot> variables;
    Vector<Element> elements;
    Vector<JSValue> inner;
    Vector<RefPtr<UniquedStringImpl>> brands;
    // lastIndex, a time value, a hash of bytes, the most listeners.
    JSValue scalar;
    uint32_t length { 0 };
    bool isLengthWritable { true };
    bool isExtensible { true };
};

static bool isSame(JSValue a, JSValue b)
{
    if (a == b)
        return true;
    if (!a || !b)
        return false;
    if (a.isNumber() && b.isNumber())
        return std::bit_cast<uint64_t>(a.asNumber()) == std::bit_cast<uint64_t>(b.asNumber());
    if (a.isString() && b.isString())
        return asString(a)->length() == asString(b)->length() && WTF::equal(asString(a)->tryGetValue()->get(), asString(b)->tryGetValue()->get());
    if (!a.isCell() || !b.isCell())
        return false;
    auto* first = dynamicDowncast<GetterSetter>(a.asCell());
    auto* second = dynamicDowncast<GetterSetter>(b.asCell());
    return first && second && first->getter() == second->getter() && first->setter() == second->setter();
}

static bool isSame(const Slot& a, const Slot& b) { return a.key == b.key && a.attributes == b.attributes && isSame(a.value, b.value); }
static bool isSame(const Element& a, const Element& b) { return a.index == b.index && a.attributes == b.attributes && isSame(a.value, b.value); }
template<typename T> static bool isSame(const Vector<T>& a, const Vector<T>& b)
{
    return std::ranges::equal(a, b, [](auto& x, auto& y) { return isSame(x, y); });
}

static bool isWeakCollection(JSCell* cell) { return cell->type() == JSWeakMapType || cell->type() == JSWeakSetType; }

// An attribute of ours: it looks like a data property, and native code has the value.
static constexpr unsigned nativeValueAttribute = 1u << 30;

// What the collector finds in a cell.
class ChildCollector final : public AbstractSlotVisitor {
public:
    static Vector<JSCell*> collect(VM& vm, JSCell* cell)
    {
        ChildCollector collector(vm);
        cell->methodTable()->visitChildren(cell, collector);
        cell->methodTable()->visitOutputConstraints(cell, collector);
        return WTF::move(collector.m_found);
    }

private:
    ChildCollector(VM& vm)
        : AbstractSlotVisitor(vm.heap.collector(), "Snapshot"_s, m_roots)
    {
    }

    void appendUnbarriered(JSCell* cell) final
    {
        if (cell)
            m_found.append(cell);
    }
    void appendHiddenUnbarriered(JSCell* cell) final { appendUnbarriered(cell); }
    void append(const ConservativeRoots&) final {}
    bool isFirstVisit() const final { return false; }
    bool isMarked(const void*) const final { return true; }
    bool isMarked(MarkedBlock&, HeapCell*) const final { return true; }
    bool isMarked(PreciseAllocation&, HeapCell*) const final { return true; }
    void addParallelConstraintTask(RefPtr<SharedTask<void(AbstractSlotVisitor&)>>) final {}
    void addParallelConstraintTask(RefPtr<SharedTask<void(SlotVisitor&)>>) final {}
    void markAuxiliary(const void*) final {}
    void reportExtraMemoryVisited(size_t) final {}
#if ENABLE(RESOURCE_USAGE)
    void reportExternalMemoryVisited(size_t) final {}
#endif
    bool mutatorsAreStopped() const final { return true; }
    void didRace(const VisitRaceKey&) final {}
    void visitAsConstraint(const JSCell*) final {}

    ConcurrentPtrHashSet m_roots;
    Vector<JSCell*> m_found;
};

// What the collector keeps because native code says so.
class NativeRootFinder final : public HeapAnalyzer {
public:
    static HashSet<JSCell*> findAfterFullCollection(VM& vm)
    {
        NativeRootFinder roots;
        vm.ensureHeapProfiler().setActiveHeapAnalyzer(&roots);
        vm.heap.collectNow(Sync, CollectionScope::Full);
        vm.ensureHeapProfiler().setActiveHeapAnalyzer(nullptr);
        return WTF::move(roots.m_found);
    }

private:
    void analyzeEdge(JSCell* from, JSCell* to, RootMarkReason reason) final
    {
        if (from ? !from->inherits<StrongRootBlock>() : (reason != RootMarkReason::StrongHandles && reason != RootMarkReason::ProtectedValues && reason != RootMarkReason::WeakSets && reason != RootMarkReason::StrongReferences))
            return;
        Locker locker { m_lock };
        m_found.add(to);
    }
    void analyzeNode(JSCell*) final {}
    void analyzePropertyNameEdge(JSCell*, JSCell*, UniquedStringImpl*) final {}
    void analyzeVariableNameEdge(JSCell*, JSCell*, UniquedStringImpl*) final {}
    void analyzeIndexEdge(JSCell*, JSCell*, uint32_t) final {}
    void setOpaqueRootReachabilityReasonForCell(JSCell*, ASCIILiteral) final {}
    void setWrappedObjectForCell(JSCell*, void*) final {}
    void setLabelForCell(JSCell*, const String&) final {}

    Lock m_lock;
    HashSet<JSCell*> m_found;
};

static void captureElements(Zig::GlobalObject* globalObject, JSObject* object, State& state)
{
    unsigned attributes = object->vectorElementAttributes();
    bool hasStorage = hasAnyArrayStorage(object->indexingType());
    auto* sparse = hasStorage ? object->butterfly()->arrayStorage()->m_sparseMap.get() : nullptr;
    if (auto* array = dynamicDowncast<JSArray>(object)) {
        state.length = array->length();
        state.isLengthWritable = sparse ? !sparse->lengthIsReadOnly() : !(attributes & PropertyAttribute::ReadOnly);
    }
    if (!hasIndexedProperties(object->indexingType()))
        return;
    unsigned length = hasStorage ? std::min(object->getArrayLength(), object->getVectorLength()) : object->getArrayLength();
    for (unsigned i = 0; i < length; ++i) {
        JSValue value = hasStorage ? object->butterfly()->arrayStorage()->m_vector[i].get() : object->tryGetIndexQuickly(i);
        if (value)
            state.elements.append({ i, value, attributes });
    }
    if (sparse) {
        for (auto& entry : *sparse)
            state.elements.append({ entry.index(), entry.asValue().get(), entry.attributes() });
        sortBy(state.elements, &Element::index);
    }
}

// The offset, the name and the attributes of each.
static Vector<std::tuple<unsigned, UniquedStringImpl*, unsigned>> sortedVariables(SymbolTable* table)
{
    Vector<std::tuple<unsigned, UniquedStringImpl*, unsigned>> variables;
    {
        ConcurrentJSLocker locker(table->m_lock);
        for (auto it = table->begin(locker), end = table->end(locker); it != end; ++it) {
            if (it->value.varOffset().isScope())
                variables.append({ it->value.scopeOffset().offset(), it->key.get(), it->value.getAttributes() });
        }
    }
    sortBy(variables, [](auto& variable) { return std::get<0>(variable); });
    return variables;
}

template<typename Environment> static void captureVariables(Environment* environment, State& state)
{
    for (auto [offset, key, attributes] : sortedVariables(environment->symbolTable()))
        state.variables.append({ key, environment->variableAt(ScopeOffset(offset)).get(), attributes });
}

// Of `process` or `console`. What it takes to make one depends on what the descriptor is.
static bool isStandardStream(UniquedStringImpl* key)
{
    return std::ranges::any_of(std::array { "stdin"_s, "stdout"_s, "stderr"_s, "_stdout"_s, "_stderr"_s }, [&](auto it) { return WTF::equal(key, it); });
}

// The ones of the process belong to the process that runs, and the ones of a prototype to its instances.
static bool looksLikeDataProperty(VM& vm, Zig::GlobalObject* globalObject, JSObject* object, const Slot& slot)
{
    if (slot.attributes & PropertyAttribute::CustomValue)
        return !isStandardStream(slot.key.get());
    if (slot.key->isSymbol() || WTF::equal(slot.key.get(), "localStorage"_s))
        return false;
    return (slot.attributes & PropertyAttribute::CustomAccessor) && uncheckedDowncast<CustomGetterSetter>(slot.value.asCell())->setter()
        && object != globalObject->processObject() && !object->inherits<RegExpConstructor>() && (object == globalObject || !(object->mayBePrototype() || object->getDirect(vm, Identifiers::constructorAtom())));
}

static JSValue readCustomValue(Zig::GlobalObject* globalObject, JSObject* object, UniquedStringImpl* key)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    JSValue value;
    // Its getter makes a new proxy each time.
    if (object == globalObject->m_nodeModuleConstructor.getInitializedOnMainThread(globalObject) && WTF::equal(key, "wrapper"_s)) {
        std::array<JSValue, 2> wrapper { jsString(vm, globalObject->m_moduleWrapperStart.impl()), jsString(vm, globalObject->m_moduleWrapperEnd.impl()) };
        if (globalObject->hasOverriddenModuleWrapper)
            value = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), wrapper.data(), wrapper.size());
    } else
        value = object->get(globalObject, key);
    if (!scope.exception())
        return value ? value : jsUndefined();
    (void)scope.tryClearException();
    return jsUndefined();
}

enum class ReadsCustomValues : bool { No,
    Yes };

static State capture(Zig::GlobalObject* globalObject, JSCell* cell, ReadsCustomValues readsCustomValues = ReadsCustomValues::Yes)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
    State state;
    if (!cell->isObject())
        return state;
    JSObject* object = asObject(cell);
    if (auto* error = dynamicDowncast<ErrorInstance>(object)) {
        error->materializeErrorInfoIfNeeded(vm);
        (void)scope.tryClearException();
    }

    Structure* structure = object->structure();
    state.prototype = object->getPrototypeDirect();
    state.isExtensible = structure->isStructureExtensible() || object->type() == ProxyObjectType;
    structure->forEachProperty(vm, [&](const auto& entry) {
        if (entry.key() != Identifiers::polyProtoPrivateName().impl())
            state.properties.append({ entry.key(), object->getDirect(entry.offset()), entry.attributes() });
        return true;
    });
    for (auto& slot : state.properties) {
        if (readsCustomValues == ReadsCustomValues::Yes && looksLikeDataProperty(vm, globalObject, object, slot)) {
            slot.value = readCustomValue(globalObject, object, slot.key.get());
            // Most of them replace themselves.
            if (!object->getDirect(vm, slot.key.get(), slot.attributes) || (slot.attributes & PropertyAttribute::CustomAccessorOrValue))
                slot.attributes = (slot.attributes & publicAttributes) | nativeValueAttribute;
        }
    }
    if (structure->isBrandedStructure()) {
        for (Structure* current = structure; current;) {
            auto* base = reinterpret_cast<char*>(current);
            state.brands.append(reinterpret_cast<CompactRefPtr<UniquedStringImpl>*>(base + BrandedStructure::offsetOfBrand())->get());
            current = reinterpret_cast<WriteBarrierStructureID*>(base + BrandedStructure::offsetOfParentBrand())->get();
        }
        state.brands.reverse();
    }
    captureElements(globalObject, object, state);

    if (auto* environment = dynamicDowncast<JSLexicalEnvironment>(object))
        captureVariables(environment, state);
    else if (auto* segmented = dynamicDowncast<JSSegmentedVariableObject>(object)) {
        captureVariables(segmented, state);
        innerValues(globalObject, object, state.inner);
    } else if (auto* regExp = dynamicDowncast<RegExpObject>(object)) {
        state.scalar = regExp->getLastIndex();
        state.isLengthWritable = regExp->lastIndexIsWritable();
    } else if (auto* date = dynamicDowncast<DateInstance>(object))
        state.scalar = jsNumber(date->internalNumber());
    else if (auto* buffer = dynamicDowncast<JSArrayBuffer>(object)) {
        auto bytes = buffer->impl()->span();
        state.scalar = jsNumber(static_cast<double>(highway_xxhash3_64(bytes.data(), bytes.size(), 0) >> 12));
    } else if (isWeakCollection(object)) {
        MarkedArgumentBuffer entries;
        if (auto* map = dynamicDowncast<JSWeakMap>(object))
            map->takeSnapshot(entries);
        else
            uncheckedDowncast<JSWeakSet>(object)->takeSnapshot(entries);
        RELEASE_ASSERT(!entries.hasOverflowed());
        for (unsigned i = 0; i < entries.size(); ++i) {
            state.inner.append(entries.at(i));
            if (object->type() == JSWeakSetType)
                state.inner.append(jsUndefined());
        }
    } else if (auto* view = dynamicDowncast<JSArrayBufferView>(object); !view || view->hasArrayBuffer()) {
        if (auto* emitter = dynamicDowncast<WebCore::JSEventEmitter>(object))
            state.scalar = jsNumber(emitter->wrapped().getMaxListeners());
        innerValues(globalObject, object, state.inner);
    }
    return state;
}

template<typename Functor> static void forEachValue(const State& state, const Functor& functor)
{
    functor(state.prototype);
    functor(state.scalar);
    for (auto& slot : state.properties)
        functor(slot.value);
    for (auto& slot : state.variables)
        functor(slot.value);
    for (auto& element : state.elements)
        functor(element.value);
    for (auto value : state.inner)
        functor(value);
}

static bool isProcessIndependentSymbol(VM& vm, SymbolImpl& uid)
{
    if (uid.isRegistered())
        return true;
    String description(&uid);
    if (uid.isPrivate())
        return vm.lookUpPrivateName(description) == &uid;
    return description.startsWith("Symbol."_s) && BuiltinNames::singleton().lookUpWellKnownSymbol(description.substring(7)) == &uid;
}

static JSValue callNatives(Zig::GlobalObject* globalObject, ASCIILiteral name, const ArgList& arguments = {})
{
    auto scope = DECLARE_TOP_EXCEPTION_SCOPE(globalObject->vm());
    JSValue result = nativesExport(globalObject, name);
    if (!scope.exception())
        result = JSC::call(globalObject, result, arguments, "not a function"_s);
    if (!scope.exception())
        return result;
    (void)scope.tryClearException();
    return jsUndefined();
}

// MARK: - Names

static constexpr unsigned none = std::numeric_limits<unsigned>::max();

struct Name {
    JSCell* cell;
    Edge edge;
    unsigned parent { none };
    RefPtr<UniquedStringImpl> key;
    // An index, or the name of the key of a WeakMap.
    unsigned number { 0 };
    unsigned event { 0 };
    // It belongs to the process that runs, like process.stdout.
    bool ignoresChanges { false };
    bool hasLazyProperties { false };
    bool isHidden { false };
    // A cell with a hidden name gets a second one when a program can reach it.
    unsigned publicName { none };
    unsigned firstName { none };
    // The one that the path starts from.
    unsigned module { none };
    // What a process that has done the same events has, as far as it is known.
    State baseline;
    bool hasUnknownElements { false };
    bool hasUnknownInnerValues { false };
};

// Something that makes cells without running code of the builder: a module is loaded, or a lazy property is made.
struct Event {
    unsigned module { none };
    // The name whose resolution is the event.
    unsigned name { none };
    bool wasRequestedByBuilder { false };
    bool hasThrown { false };
};

struct NativeCall {
    JSFunction* function;
    JSValue thisValue;
    Vector<JSValue> arguments;
    // The object that has the setting. The call counts if something else leads to it.
    JSC::Weak<JSObject> subject;
    bool hasSubject { false };
};

// What has to be over when the builder ends.
struct Activity {
    ASCIILiteral owner, start, end;
    bool endsAll { false };
    // Each label is an activity of its own.
    bool takesLabel { false };
};
static constexpr Activity activities[] = {
    { "URL"_s, "createObjectURL"_s, "revokeObjectURL"_s },
    { "console"_s, "group"_s, "groupEnd"_s },
    { "console"_s, "groupCollapsed"_s, "groupEnd"_s },
    { "console"_s, "time"_s, "timeEnd"_s, true, true },
    { "console"_s, "count"_s, "countReset"_s, true, true },
    { "Bun"_s, "plugin"_s, "clearAll"_s, true },
    { "Bun"_s, "registerMacro"_s, {} },
    { "Module"_s, "register"_s, {} },
    { {}, "startCPUProfiler"_s, "stopCPUProfiler"_s },
    { {}, "startGCProfiler"_s, "stopGCProfiler"_s },
    { {}, "startPreciseCoverage"_s, "stopPreciseCoverage"_s },
    { {}, "jsFunctionStartSamplingHeap"_s, "jsFunctionStopSamplingHeap"_s },
    { {}, "dispatchInProcessInspectorMessage"_s, "disconnectInProcessInspector"_s, true },
    { {}, "openNodeInspector"_s, "closeNodeInspector"_s },
};

static const Activity* findActivity(const String& name)
{
    auto* found = std::ranges::find_if(activities, [&](auto& it) { return name == it.start || name == it.end; });
    return found == std::end(activities) ? nullptr : found;
}

static JSC_DECLARE_HOST_FUNCTION(callAndRecord);

static HashMap<JSCell*, NativeFunction>& originalFunctions()
{
    static NeverDestroyed<HashMap<JSCell*, NativeFunction>> functions;
    return functions;
}

class Recorder {
    WTF_DEPRECATED_MAKE_FAST_ALLOCATED(Recorder);

public:
    Recorder(Zig::GlobalObject* globalObject)
        : globalObject(globalObject)
        , vm(globalObject->vm())
    {
    }

    Zig::GlobalObject* globalObject;
    VM& vm;
    Vector<Name> names;
    Vector<Event> events;
    HashMap<JSCell*, unsigned> nameIndexByCell;
    HashMap<ScriptExecutable*, unsigned> functionNameByExecutable;
    HashMap<std::pair<UniquedStringImpl*, void*>, unsigned> accessorOwners;
    BitVector modulesLoadedAtStart;
    Vector<NativeCall> calls;
    // By the name of the function that ends them, and the label.
    HashMap<std::pair<String, String>, Vector<String>> openActivities;
    HashSet<JSCell*> protectedCells;
    // Stands for a value of the baseline that only this process has.
    JSValue unknownValue;
    // Keeps what their baselines hold alive without making each a root, which would count as native code keeping it.
    JSArray* weakCollectionBaselines { nullptr };

    void start()
    {
        DeferGC deferGC(vm);
        SetForScope isReifying(m_isReifying, true);
        unknownValue = Symbol::create(vm);
        gcProtect(unknownValue);
        weakCollectionBaselines = JSArray::create(vm, globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous));
        gcProtect(weakCollectionBaselines);
        events.append({});
        for (unsigned id = 0; id < BUN_INTERNAL_MODULE_COUNT; ++id)
            modulesLoadedAtStart.set(id, !globalObject->internalModuleRegistry()->internalField(static_cast<InternalModuleRegistry::Field>(id)).get().isUndefined());
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        for (unsigned i = 0; i < numberOfIntrinsics(); ++i) {
            JSValue value = intrinsic(globalObject, i);
            scope.assertNoExceptionExceptTermination();
            addName(value, { .edge = Edge::Intrinsic, .number = i });
        }
        auto* registry = globalObject->internalModuleRegistry();
        for (unsigned id = 0; id < BUN_INTERNAL_MODULE_COUNT; ++id)
            addName(registry->internalField(static_cast<InternalModuleRegistry::Field>(id)).get(), { .edge = Edge::Module, .number = id });
        expand();
        callNatives(globalObject, "prepare"_s);
        for (unsigned i = 0; i < numberOfLinkTimeConstants; ++i)
            addName(linkTimeConstant(globalObject, i), { .edge = Edge::LinkTimeConstant, .number = i });
        expand();
        reifyLazyProperties();
    }

    void willLoadModule()
    {
        if (!m_depth++)
            beginEvent();
    }

    void didLoadModule(unsigned id)
    {
        SuspendExceptionScope suspended(vm);
        bool isOutermost = m_depth == 1;
        JSValue exports = globalObject->internalModuleRegistry()->internalField(static_cast<InternalModuleRegistry::Field>(id)).get();
        events.append({ .module = id, .wasRequestedByBuilder = isOutermost && !m_isReifying, .hasThrown = exports.isUndefined() });
        ++m_numberOfLoads;
        addName(exports, { .edge = Edge::Module, .number = id });
        expand();
        if (isOutermost)
            adoptChanges();
        --m_depth;
        if (isOutermost && !m_isReifying)
            endEvent();
    }

    void didCreateBinding(unsigned id, JSValue binding)
    {
        if (m_depth || m_isReifying || !binding || !binding.isCell() || nameIndexByCell.contains(binding.asCell()) || m_functionBindings.get(id))
            return;
        DeferGC deferGC(vm);
        events.append({});
        addName(binding, { .edge = Edge::Binding, .number = id });
        // Built-in code can make one for each call. No snapshot refers to it, but calls that are made again need each.
        if (trustsCallers(Edge::Binding, binding.asCell()) && !originalFunctions().contains(binding.asCell()))
            m_functionBindings.set(id);
        expand();
        if (m_namesWithLazyProperties.isEmpty())
            return;
        beginEvent();
        endEvent();
    }

    void didCall(JSFunction* function, CallFrame* callFrame)
    {
        if (m_depth || m_isReifying)
            return;
        String name = function->name(vm);
        if (auto* activity = findActivity(name)) {
            String label = "default"_s;
            if (activity->takesLabel && callFrame->argument(0).isString())
                label = asString(callFrame->argument(0))->tryGetValue()->get();
            auto& open = openActivities.add({ activity->end.isNull() ? emptyString() : String(activity->end), label }, Vector<String>()).iterator->value;
            if (name == activity->start)
                open.append(name);
            else if (!open.isEmpty())
                open.shrink(activity->endsAll ? 0 : open.size() - 1);
            return;
        }
        NativeCall call { function, callFrame->thisValue() };
        for (unsigned i = 0; i < callFrame->argumentCount(); ++i)
            call.arguments.append(callFrame->uncheckedArgument(i));
        while (call.arguments.size() < uncheckedDowncast<NativeExecutable>(function->executable())->length())
            call.arguments.append(jsUndefined());
        if (call.thisValue.inherits<JSScope>())
            call.thisValue = jsUndefined();
        bool isIdempotent = name.containsIgnoringASCIICase("set"_s);
        for (unsigned i = calls.size(); isIdempotent && i--;) {
            if (calls[i].function != function)
                continue;
            if (calls[i].thisValue == call.thisValue && calls[i].arguments == call.arguments && !calls[i].hasSubject)
                return;
            break;
        }
        JSValue first = callFrame->argument(0);
        JSValue subject = call.thisValue.isObject() && !nameIndexByCell.contains(call.thisValue.asCell()) ? call.thisValue : first.inherits<Bindgen::Generated::JSEventTarget>() ? first
                                                                                                                                                                                 : JSValue();
        auto retain = [&](JSValue value) {
            if (value.isCell() && value != subject && protectedCells.add(value.asCell()).isNewEntry)
                gcProtect(value);
        };
        retain(call.thisValue);
        for (auto value : call.arguments)
            retain(value);
        if ((call.hasSubject = !!subject))
            call.subject = asObject(subject);
        calls.append(WTF::move(call));
    }

    unsigned bestName(unsigned index) { return names[index].publicName == none ? index : names[index].publicName; }

    unsigned append(Name&& name)
    {
        gcProtect(name.cell);
        nameIndexByCell.add(name.cell, names.size());
        names.append(WTF::move(name));
        return names.size() - 1;
    }

    bool isProcessSpecific(const Name& name, UniquedStringImpl* key)
    {
        JSCell* owner = name.cell;
        if (name.key && WTF::equal(name.key.get(), "console"_s) && isStandardStream(key))
            return true;
        if (name.module == InternalModuleRegistry::NodeHttpCommon && WTF::equal(key, "parsers"_s))
            return true;
        if (owner->type() == LexicalEnvironmentType) {
            if (name.module == InternalModuleRegistry::InternalDNS && WTF::equal(key, "dnsOrder"_s))
                return !calls.containsIf([&](auto& call) { return call.function->name(vm) == "setConnectResultOrder"_s; });
            static constexpr std::pair<InternalModuleRegistry::Field, ASCIILiteral> moduleVariables[] = {
                { InternalModuleRegistry::NodeZlib, "idleHandles"_s },
                { InternalModuleRegistry::NodeOS, "tmpdir"_s },
                { InternalModuleRegistry::InternalOptions, "optionsFlags"_s },
                { InternalModuleRegistry::InternalUtilDebuglog, "debugImpls"_s },
                { InternalModuleRegistry::InternalStreamsNativeReadable, "dynamicallyAdjustChunkSize"_s },
                { InternalModuleRegistry::InternalInspectorConsoleRequire, "cwd"_s },
            };
            return std::ranges::any_of(moduleVariables, [&](auto& it) { return it.first == name.module && WTF::equal(key, it.second); });
        }
        static constexpr ASCIILiteral processProperties[] = { "argv"_s, "argv0"_s, "execArgv"_s, "execPath"_s, "pid"_s, "env"_s, "stdin"_s, "stdout"_s, "stderr"_s, "channel"_s, "send"_s, "disconnect"_s, "_exiting"_s, "_eval"_s, "mainModule"_s, "moduleLoadList"_s, "report"_s, "_preload_modules"_s };
        static constexpr ASCIILiteral bunProperties[] = { "argv"_s, "env"_s, "main"_s, "cwd"_s, "stdin"_s, "stdout"_s, "stderr"_s, "enableANSIColors"_s };
        auto containsKey = [&](auto& list) { return std::ranges::any_of(list, [&](auto it) { return WTF::equal(key, it); }); };
        return owner == globalObject->processObject() ? containsKey(processProperties) : owner == globalObject->bunObject() && containsKey(bunProperties);
    }

private:
    static bool isProcessSpecific(InternalModuleRegistry::Field module)
    {
        switch (module) {
        case InternalModuleRegistry::InternalProcessTickRing:
        case InternalModuleRegistry::InternalProcessNextTickQueue:
        case InternalModuleRegistry::InternalProcessPreExecution:
        case InternalModuleRegistry::InternalProcessActiveResources:
        case InternalModuleRegistry::InternalUtilColors:
        case InternalModuleRegistry::InternalV8Coverage:
            return true;
        default:
            return false;
        }
    }

    void beginEvent()
    {
        if (m_isReifying)
            return;
        m_deferGC.emplace(vm);
        m_statesBeforeEvent = names.map([&](auto& name) { return name.ignoresChanges ? State() : captureNamed(name); });
        HeapIterationScope iterationScope(vm.heap);
        vm.heap.objectSpace().forEachLiveCell(iterationScope, [&](HeapCell* cell, HeapCell::Kind kind) {
            if (isJSCellKind(kind))
                m_preexistingCells.add(static_cast<JSCell*>(cell));
            return IterationStatus::Continue;
        });
    }

    State captureNamed(const Name& name)
    {
        return capture(globalObject, name.cell, name.hasLazyProperties ? ReadsCustomValues::No : ReadsCustomValues::Yes);
    }

    void endEvent()
    {
        reifyLazyProperties();
        m_statesBeforeEvent.clear();
        m_preexistingCells.clear();
        m_deferGC.reset();
    }

    void addName(JSValue value, Name&& name)
    {
        if (!value || !value.isCell())
            return;
        JSCell* cell = value.asCell();
        if (cell->isSymbol() ? isProcessIndependentSymbol(vm, asSymbol(cell)->uid()) : !cell->isObject())
            return;
        name.cell = cell;
        name.event = events.size() - 1;
        name.isHidden = isHiddenEdge(name.edge, name.key.get(), name.number) || (name.parent != none && names[name.parent].isHidden);
        if (auto known = nameIndexByCell.find(cell); known != nameIndexByCell.end()) {
            if (name.isHidden || !names[known->value].isHidden || names[known->value].publicName != none)
                return;
            name.firstName = known->value;
            name.ignoresChanges = true;
            names[known->value].publicName = names.size();
            m_unexpanded.append(names.size());
            return names.append(WTF::move(name));
        }
        if (m_preexistingCells.contains(cell))
            return;
        // What it holds, it holds in this process only.
        if (name.edge == Edge::Module && name.number == InternalModuleRegistry::InternalV8SnapshotNatives)
            return;
        if (name.parent != none) {
            auto& parent = names[names[name.parent].firstName == none ? name.parent : names[name.parent].firstName];
            bool isOwnedByProcess = name.key && isProcessSpecific(parent, name.key.get());
            // Node.js makes new arrays, and who kept the old ones has the old arguments.
            if (isOwnedByProcess && isJSArray(cell))
                return;
            name.ignoresChanges = isOwnedByProcess || parent.ignoresChanges;
            name.module = parent.module;
        } else if (name.edge == Edge::Module) {
            name.ignoresChanges = isProcessSpecific(static_cast<InternalModuleRegistry::Field>(name.number));
            name.module = name.number;
        }
        recordCallsIfNeeded(cell, name.parent);
        m_unexpanded.append(append(WTF::move(name)));
    }

    void recordCallsIfNeeded(JSCell* cell, unsigned parent)
    {
        auto* function = cell->classInfo() == JSFunction::info() ? uncheckedDowncast<JSFunction>(cell) : nullptr;
        if (!function || !function->isHostFunction())
            return;
        auto* executable = uncheckedDowncast<NativeExecutable>(function->executable());
        auto matchesActivity = [&](auto& activity) {
            if (executable->name() != activity.start && executable->name() != activity.end)
                return false;
            if (activity.owner.isNull())
                return true;
            for (unsigned owner = parent; owner != none; owner = names[owner].parent) {
                if ((names[owner].key && WTF::equal(names[owner].key.get(), activity.owner)) || names[owner].cell->classInfo()->className == activity.owner)
                    return true;
            }
            return false;
        };
        if (!isNativeSetter(function) && (executable->name().isEmpty() || !std::ranges::any_of(activities, matchesActivity)))
            return;
        originalFunctions().add(function, executable->function().retagged<CFunctionPtrTag>());
        auto* recording = vm.getHostFunction(callAndRecord, executable->implementationVisibility(), callHostFunctionAsConstructor, executable->length(), executable->name());
        auto* rareData = function->ensureRareData(vm);
        reinterpret_cast<WriteBarrier<ExecutableBase>*>(reinterpret_cast<char*>(rareData) + FunctionRareData::offsetOfExecutable())->set(vm, rareData, recording);
    }

    // A symbol that is a key of the path has to have a name first.
    bool canBeKey(UniquedStringImpl* key)
    {
        return !key->isSymbol() || isProcessIndependentSymbol(vm, static_cast<SymbolImpl&>(*key)) || nameIndexByCell.contains(Symbol::create(vm, static_cast<SymbolImpl&>(*key)));
    }

    void recordAccessorOwner(const Slot& slot, unsigned owner)
    {
        auto* accessor = uncheckedDowncast<CustomGetterSetter>(slot.value.asCell());
        if (auto getter = accessor->getter())
            accessorOwners.add({ slot.key.get(), std::bit_cast<void*>(getter) }, owner);
        if (auto setter = accessor->setter())
            accessorOwners.add({ slot.key.get(), std::bit_cast<void*>(setter) }, owner);
    }

    void addChildNames(unsigned parent)
    {
        JSCell* cell = names[parent].cell;
        State state = names[nameIndexByCell.get(cell)].baseline;
        parent = bestName(parent);
        addName(state.prototype, { .edge = Edge::Prototype, .parent = parent });
        for (auto& slot : state.variables)
            addName(slot.value, { .edge = Edge::Variable, .parent = parent, .key = slot.key });
        unsigned numberOfSymbols = 0;
        for (auto& slot : state.properties) {
            if (slot.key->isSymbol() && !isProcessIndependentSymbol(vm, static_cast<SymbolImpl&>(*slot.key)))
                addName(Symbol::create(vm, static_cast<SymbolImpl&>(*slot.key)), { .edge = Edge::SymbolKey, .parent = parent, .number = numberOfSymbols });
            numberOfSymbols += slot.key->isSymbol();
            if (!canBeKey(slot.key.get()))
                continue;
            if (slot.attributes & PropertyAttribute::Accessor) {
                auto* accessor = dynamicDowncast<GetterSetter>(slot.value.asCell());
                // setBaseline() hides an accessor that the builder made.
                if (!accessor)
                    continue;
                if (!accessor->isGetterNull())
                    addName(accessor->getter(), { .edge = Edge::Getter, .parent = parent, .key = slot.key });
                if (!accessor->isSetterNull())
                    addName(accessor->setter(), { .edge = Edge::Setter, .parent = parent, .key = slot.key });
            } else if (slot.attributes & PropertyAttribute::CustomAccessorOrValue) {
                recordAccessorOwner(slot, parent);
            } else
                addName(slot.value, { .edge = Edge::Property, .parent = parent, .key = slot.key });
        }
        for (auto& element : state.elements) {
            if (!(element.attributes & PropertyAttribute::Accessor))
                addName(element.value, { .edge = Edge::Index, .parent = parent, .number = element.index });
        }
        if (cell->type() == JSWeakMapType)
            m_weakMaps.add(parent);
        else if (!isWeakCollection(cell)) {
            for (unsigned i = 0; i < state.inner.size(); ++i)
                addName(state.inner[i], { .edge = Edge::Inner, .parent = parent, .number = i });
        }
        if (auto* function = dynamicDowncast<JSFunction>(cell); function && !function->isHostFunction()) {
            functionNameByExecutable.add(function->jsExecutable()->topLevelExecutable(), parent);
            addName(function->scope(), { .edge = Edge::FunctionScope, .parent = parent });
        } else if (auto* scope = dynamicDowncast<JSScope>(cell); scope && scope->next())
            addName(scope->next(), { .edge = Edge::NextScope, .parent = parent });
    }

    void setBaseline(Name& name, State&& state)
    {
        auto hide = [&](JSValue& value) {
            if (!value || !value.isCell())
                return false;
            bool isBuilderValue = !value.isString() && m_preexistingCells.contains(value.asCell()) && !nameIndexByCell.contains(value.asCell());
            if (auto* accessor = dynamicDowncast<GetterSetter>(value.asCell())) {
                auto isPreexisting = [&](JSObject* it) { return m_preexistingCells.contains(it) && !nameIndexByCell.contains(it) && !it->inherits<InternalFunction>(); };
                isBuilderValue = isPreexisting(accessor->getter()) || isPreexisting(accessor->setter());
            } else if (value.isCustomGetterSetter() || (value.isSymbol() && isProcessIndependentSymbol(vm, asSymbol(value)->uid())))
                isBuilderValue = false;
            if (isBuilderValue)
                value = unknownValue;
            return isBuilderValue;
        };
        hide(state.prototype);
        for (auto& slot : state.properties)
            hide(slot.value);
        for (auto& slot : state.variables)
            hide(slot.value);
        for (auto& element : state.elements)
            name.hasUnknownElements |= hide(element.value);
        for (auto& value : state.inner)
            hide(value);
        if (isWeakCollection(name.cell)) {
            auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
            forEachValue(state, [&](JSValue value) {
                if (value && value.isCell())
                    weakCollectionBaselines->putDirectIndex(globalObject, weakCollectionBaselines->length(), value);
                scope.releaseAssertNoExceptionExceptTermination();
            });
        } else
            forEachValue(state, [](JSValue value) { if (value) gcProtect(value); });
        name.baseline = WTF::move(state);
    }

    void expand()
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        for (bool hasMore = true; hasMore;) {
            while (!m_unexpanded.isEmpty()) {
                unsigned index = m_unexpanded.takeFirst();
                JSCell* cell = names[index].cell;
                if (unsigned first = names[index].firstName; first != none) {
                    // Otherwise it is yet to come.
                    if (names[first].baseline.prototype)
                        addChildNames(first);
                    continue;
                }
                if (auto* function = dynamicDowncast<JSFunction>(cell)) {
                    for (auto* key : { &Identifiers::lengthAtom(), &Identifiers::nameAtom(), &Identifiers::prototypeAtom() }) {
                        function->hasOwnProperty(globalObject, *key);
                        (void)scope.tryClearException();
                    }
                } else if (auto* view = dynamicDowncast<JSArrayBufferView>(cell))
                    view->possiblySharedJSBuffer(globalObject);
                (void)scope.tryClearException();
                State state = capture(globalObject, cell, ReadsCustomValues::No);
                names[index].hasLazyProperties = (cell->isObject() && TypeInfo::hasStaticPropertyTable(cell->inlineTypeFlags()) && !asObject(cell)->staticPropertiesReified())
                    || state.properties.containsIf([&](auto& slot) { return looksLikeDataProperty(vm, globalObject, asObject(cell), slot); });
                if (names[index].hasLazyProperties)
                    m_namesWithLazyProperties.append(index);
                setBaseline(names[index], WTF::move(state));
                addChildNames(index);
            }
            for (unsigned map : m_weakMaps) {
                auto entries = names[map].baseline.inner;
                for (unsigned i = 0; i < entries.size(); i += 2) {
                    if (auto key = entries[i] == unknownValue ? nameIndexByCell.end() : nameIndexByCell.find(entries[i].asCell()); key != nameIndexByCell.end())
                        addName(entries[i + 1], { .edge = Edge::WeakMapValue, .parent = map, .number = key->value });
                }
            }
            hasMore = !m_unexpanded.isEmpty();
        }
    }

    static void mergeSlots(Vector<Slot>& baseline, const Vector<Slot>& before, const Vector<Slot>& after)
    {
        if (isSame(before, after))
            return;
        HashMap<UniquedStringImpl*, const Slot*> old, now;
        for (auto& slot : before)
            old.add(slot.key.get(), &slot);
        for (auto& slot : after)
            now.add(slot.key.get(), &slot);
        baseline.removeAllMatching([&](auto& slot) { return old.contains(slot.key.get()) && !now.contains(slot.key.get()); });
        for (auto& slot : after) {
            if (auto* previous = old.get(slot.key.get()); previous && isSame(*previous, slot))
                continue;
            if (auto index = baseline.findIf([&](auto& it) { return it.key == slot.key; }); index != notFound)
                baseline[index] = slot;
            else
                baseline.append(slot);
        }
    }

    // What the last event did to cells that have a name.
    void adoptChanges()
    {
        for (unsigned index = 0, count = names.size(); index < count; ++index) {
            if ((names[index].ignoresChanges && index < m_statesBeforeEvent.size()) || names[index].firstName != none)
                continue;
            State after = captureNamed(names[index]);
            Name& name = names[index];
            const State& before = index < m_statesBeforeEvent.size() ? m_statesBeforeEvent[index] : name.baseline;
            bool hasSameElements = isSame(before.elements, after.elements) && before.length == after.length && before.isLengthWritable == after.isLengthWritable;
            bool hasSameInnerValues = isSame(before.inner, after.inner);
            if (hasSameElements && hasSameInnerValues && isSame(before.prototype, after.prototype) && isSame(before.scalar, after.scalar) && before.isExtensible == after.isExtensible && isSame(before.properties, after.properties) && isSame(before.variables, after.variables))
                continue;
            State merged = name.baseline;
            mergeSlots(merged.properties, before.properties, after.properties);
            mergeSlots(merged.variables, before.variables, after.variables);
            if (!isSame(before.prototype, after.prototype))
                merged.prototype = after.prototype;
            if (!isSame(before.scalar, after.scalar))
                merged.scalar = after.scalar;
            if (before.isExtensible != after.isExtensible)
                merged.isExtensible = after.isExtensible;
            // Where the builder changed a list first, a position in it means something else in another process.
            if (!hasSameElements && isSame(before.elements, merged.elements)) {
                merged.elements = after.elements;
                merged.length = after.length;
                merged.isLengthWritable = after.isLengthWritable;
            } else if (!hasSameElements)
                name.hasUnknownElements = true;
            if (!hasSameInnerValues && isSame(before.inner, merged.inner))
                merged.inner = after.inner;
            else if (!hasSameInnerValues)
                name.hasUnknownInnerValues = true;
            setBaseline(name, WTF::move(merged));
            if (index < m_statesBeforeEvent.size())
                m_statesBeforeEvent[index] = WTF::move(after);
            addChildNames(index);
        }
        expand();
    }

    // So that what the builder finds there is known to be the runtime's.
    void reifyLazyProperties()
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        SetForScope isReifying(m_isReifying, true);
        while (!m_namesWithLazyProperties.isEmpty()) {
            unsigned index = m_namesWithLazyProperties.takeFirst();
            JSObject* object = asObject(names[index].cell);
            auto recordAsEvent = [&](const Identifier& key, const auto& makeValue) {
                unsigned numberOfLoads = m_numberOfLoads;
                JSValue value = makeValue();
                (void)scope.tryClearException();
                events.append({ .name = static_cast<unsigned>(names.size()) });
                addName(value, { .edge = Edge::Property, .parent = bestName(index), .key = key.impl() });
                if (events.last().name == names.size())
                    return events.removeLast();
                expand();
                if (numberOfLoads != m_numberOfLoads)
                    adoptChanges();
            };
            HashSet<RefPtr<UniquedStringImpl>> reified;
            if (TypeInfo::hasStaticPropertyTable(object->inlineTypeFlags()) && !object->staticPropertiesReified()) {
                if (!object->structure()->isDictionary())
                    object->convertToDictionary(vm);
                for (const ClassInfo* info = object->classInfo(); info; info = info->parentClass) {
                    if (!info->staticPropHashTable)
                        continue;
                    for (auto& entry : *info->staticPropHashTable) {
                        auto key = Identifier::fromString(vm, entry.m_key);
                        if (object == globalObject->processObject() && isStandardStream(key.impl()))
                            continue;
                        reified.add(key.impl());
                        if (isValidOffset(object->getDirectOffset(vm, key)))
                            continue;
                        recordAsEvent(key, [&] {
                            reifyStaticProperty(vm, info->staticPropHashTable->classForThis, key, entry, *object);
                            bool createsCell = entry.attributes() & (PropertyAttribute::PropertyCallback | PropertyAttribute::CellProperty | PropertyAttribute::ClassStructure);
                            return createsCell ? object->getDirect(vm, key) : JSValue();
                        });
                    }
                }
                if (object != globalObject->processObject())
                    object->reifyAllStaticProperties(globalObject);
                (void)scope.tryClearException();
            }
            for (auto& slot : capture(globalObject, object, ReadsCustomValues::No).properties) {
                if (!looksLikeDataProperty(vm, globalObject, object, slot))
                    continue;
                recordAccessorOwner(slot, index);
                auto key = Identifier::fromUid(vm, slot.key.get());
                reified.add(slot.key);
                recordAsEvent(key, [&] { return readCustomValue(globalObject, object, slot.key.get()); });
            }
            names[index].hasLazyProperties = false;
            events.append({});
            State merged = names[index].baseline;
            State now = capture(globalObject, object);
            for (auto& slot : now.properties) {
                if (!reified.contains(slot.key))
                    continue;
                if (auto known = merged.properties.findIf([&](auto& it) { return it.key == slot.key; }); known == notFound)
                    merged.properties.append(slot);
                else if (merged.properties[known].attributes & PropertyAttribute::CustomAccessorOrValue)
                    merged.properties[known] = slot;
            }
            setBaseline(names[index], WTF::move(merged));
            addChildNames(index);
            expand();
        }
    }

    Deque<unsigned> m_unexpanded;
    Deque<unsigned> m_namesWithLazyProperties;
    ListHashSet<unsigned> m_weakMaps;
    BitVector m_functionBindings;
    Vector<State> m_statesBeforeEvent;
    HashSet<JSCell*> m_preexistingCells;
    std::optional<DeferGC> m_deferGC;
    unsigned m_depth { 0 };
    unsigned m_numberOfLoads { 0 };
    bool m_isReifying { false };
};

static Recorder* s_recorder;

void startRecording(Zig::GlobalObject* globalObject)
{
    s_recorder = new Recorder(globalObject);
    s_recorder->start();
}

static Recorder* activeRecorder(JSGlobalObject* globalObject)
{
    return s_recorder && s_recorder->globalObject == globalObject ? s_recorder : nullptr;
}

JSC_DEFINE_HOST_FUNCTION(callAndRecord, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    auto* function = uncheckedDowncast<JSFunction>(callFrame->jsCallee());
    // The function and the recorder both need the label, and its toString() runs once.
    if (auto* activity = findActivity(function->name(globalObject->vm())); activity && activity->takesLabel && !callFrame->argument(0).isUndefined()) {
        JSString* label = callFrame->argument(0).toString(globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        callFrame->setArgument(0, label);
    }
    EncodedJSValue result = originalFunctions().get(function)(globalObject, callFrame);
    RETURN_IF_EXCEPTION(scope, {});
    if (auto* recorder = activeRecorder(globalObject))
        recorder->didCall(function, callFrame);
    return result;
}

NEVER_INLINE void willLoadModule(JSGlobalObject* globalObject)
{
    BUN_REMOVABLE_DEFINITION(Tools, willLoadModule);
    if (auto* recorder = activeRecorder(globalObject))
        recorder->willLoadModule();
}

NEVER_INLINE void didLoadModule(JSGlobalObject* globalObject, uint32_t id)
{
    BUN_REMOVABLE_DEFINITION(Tools, didLoadModule);
    if (auto* recorder = activeRecorder(globalObject))
        recorder->didLoadModule(id);
}

NEVER_INLINE void didCreateBinding(JSGlobalObject* globalObject, uint32_t id, JSValue binding)
{
    BUN_REMOVABLE_DEFINITION(Tools, didCreateBinding);
    if (auto* recorder = activeRecorder(globalObject))
        recorder->didCreateBinding(id, binding);
}

// MARK: - Writing

// The index of a cell is known at the end: strings come first, then names, then the rest in the order of their making.
struct Token {
    enum Kind : uint8_t { Number,
        CellIndex,
        CellValue,
        Bytes } kind;
    uint64_t payload;
};

class Writer {
public:
    Writer(Recorder& recorder, bool hasCodeCache)
        : m_recorder(recorder)
        , m_hasCodeCache(hasCodeCache)
        , globalObject(recorder.globalObject)
        , vm(recorder.vm)
    {
    }

    bool run(const HashSet<JSCell*>& nativeRoots, Vector<uint8_t>& out)
    {
        for (auto& open : m_recorder.openActivities.values()) {
            if (!open.isEmpty())
                refuse(makeString("A call of "_s, open.first(), "() whose effect lasts"_s));
        }
        nameLazilyCreatedCells();
        for (unsigned index = 0, count = m_recorder.names.size(); index < count; ++index)
            describeChanges(index);
        for (auto* root : nativeRoots) {
            if (root->inherits<Bindgen::Generated::JSTimeout>())
                itemForCell(root, "the event loop"_s);
        }
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        auto addAll = [&](JSValue array, ASCIILiteral label) {
            scope.releaseAssertNoException();
            for (JSValue value : arrayElements(array))
                itemForCell(value.asCell(), label);
        };
        auto* performance = uncheckedDowncast<Bindgen::Generated::JSPerformance>(globalObject->m_performanceObject.getInitializedOnMainThread(globalObject));
        addAll(performance->observers(globalObject), "the event loop"_s);
        addAll(performance->marksAndMeasures(globalObject), "performance.getEntries()"_s);
        for (bool hasMore = true; hasMore;) {
            drain();
            hasMore = describeNativeCalls();
        }
        for (auto* root : nativeRoots)
            m_nativelyRetainedCells.append({ root, none });
        for (auto [cell, holder] : m_nativelyRetainedCells)
            refuseIfReachesBuilderFunction(cell, holder);
        if (m_error.isNull())
            serialize(out);
        if (m_error.isNull())
            return true;
        fprintf(stderr, "Cannot create the startup snapshot: %s\n", makeUTF8CString(m_error).legacyCStringPointer());
        return false;
    }

private:
    using Tokens = Vector<Token>;

    struct Item {
        enum Section : uint8_t { Atom,
            Named,
            New } section;
        JSCell* cell { nullptr };
        unsigned name { none };
        unsigned retainer { none };
        String label;
        Tokens record;
        Tokens variables;
        Tokens operations;
        // After the operations of all cells.
        Tokens lastOperations;
        // What has to exist first.
        Vector<unsigned> dependencies;
        unsigned prototype { none };
        unsigned index { none };
        bool isBeingOrdered { false };
        bool wasDeferred { false };
    };

    static void put(Tokens& tokens, uint64_t number) { tokens.append({ Token::Number, number }); }
    template<typename Enum>
        requires std::is_enum_v<Enum>
    static void put(Tokens& tokens, Enum value)
    {
        put(tokens, static_cast<uint64_t>(value));
    }

    void putBytes(Tokens& tokens, std::span<const uint8_t> bytes)
    {
        tokens.append({ Token::Bytes, m_bytes.size() });
        m_bytes.constructAndAppend(bytes);
    }

    void putText(Tokens& tokens, const String& text)
    {
        m_texts.append(text);
        put(tokens, static_cast<uint64_t>(text.length()) << 1 | !text.is8Bit());
        putBytes(tokens, text.is8Bit() ? asBytes(text.span8()) : asBytes(text.span16()));
    }

    void putDouble(Tokens& tokens, double number) { put(tokens, std::byteswap(std::bit_cast<uint64_t>(number))); }

    static void putItem(Tokens& tokens, unsigned item) { tokens.append({ Token::CellIndex, item }); }

    unsigned putCell(Tokens& tokens, JSCell* cell, const String& label = {})
    {
        unsigned item = itemForCell(cell, label);
        putItem(tokens, item);
        return item;
    }

    unsigned putValue(Tokens& tokens, JSValue value, const String& label = {})
    {
        auto special = [&](SpecialValue it) { put(tokens, static_cast<uint64_t>(it) << 2 | static_cast<uint64_t>(ValueTag::Special)); };
        if (!value)
            special(SpecialValue::Empty);
        else if (value.isCell()) {
            unsigned item = itemForCell(value.asCell(), label);
            if (unsigned name = m_items[item].name; name != none && m_recorder.names[name].isHidden && trustsCallers(m_recorder.names[name].edge, value.asCell()))
                refuse(makeString("A reference to the internal function "_s, pathForName(name)));
            tokens.append({ Token::CellValue, item });
            return item;
        } else if (value.isInt32()) {
            int32_t number = value.asInt32();
            put(tokens, static_cast<uint64_t>((static_cast<uint32_t>(number) << 1) ^ static_cast<uint32_t>(number >> 31)) << 2 | static_cast<uint64_t>(ValueTag::Int32));
        } else if (value.isDouble()) {
            put(tokens, ValueTag::Double);
            putDouble(tokens, value.asDouble());
        } else
            special(value.isUndefined() ? SpecialValue::Undefined : value.isNull() ? SpecialValue::Null
                    : value.isTrue()                                               ? SpecialValue::True
                                                                                   : SpecialValue::False);
        return none;
    }

    unsigned itemForString(const String& string)
    {
        auto result = m_strings.add(string.isNull() ? emptyString() : string, m_items.size());
        if (!result.isNewEntry)
            return result.iterator->value;
        Tokens record;
        put(record, Record::String);
        putText(record, result.iterator->key);
        m_items.append({ .section = Item::Atom, .record = WTF::move(record) });
        return m_items.size() - 1;
    }

    unsigned itemForKey(UniquedStringImpl* key)
    {
        return key->isSymbol() ? itemForCell(Symbol::create(vm, static_cast<SymbolImpl&>(*key))) : itemForString(String(key));
    }

    void putKey(Tokens& tokens, UniquedStringImpl* key) { putItem(tokens, itemForKey(key)); }

    unsigned itemForName(unsigned index)
    {
        JSCell* cell = m_recorder.names[index].cell;
        auto known = m_namedItems.add(index + 1, m_items.size());
        if (!known.isNewEntry)
            return known.iterator->value;
        unsigned item = m_items.size();
        m_items.append({ .section = Item::Named, .cell = cell, .name = index });
        const Name& name = m_recorder.names[index];
        Tokens record;
        put(record, Record::Name);
        put(record, name.edge);
        put(record, cell->type());
        if (name.parent != none)
            putItem(record, itemForName(name.parent));
        if (name.key)
            putKey(record, name.key.get());
        else if (name.edge == Edge::WeakMapValue)
            putItem(record, itemForName(name.number));
        else
            put(record, name.number);
        m_items[item].record = WTF::move(record);
        if (unsigned cause = m_recorder.events[name.event].name; cause != none)
            itemForName(cause);
        return item;
    }

    template<typename Function> std::optional<unsigned> nameAccessorFunction(JSCell* cell, Edge edge)
    {
        auto* function = dynamicDowncast<Function>(cell);
        if (!function)
            return std::nullopt;
        auto* key = function->propertyName().impl();
        auto owner = m_recorder.accessorOwners.find({ key, std::bit_cast<void*>(function->customFunctionPointer()) });
        if (owner == m_recorder.accessorOwners.end())
            return std::nullopt;
        return m_recorder.append({ .cell = cell, .edge = edge, .parent = m_recorder.bestName(owner->value), .key = key, .event = static_cast<unsigned>(m_recorder.events.size() - 1), .ignoresChanges = true });
    }

    unsigned itemForCell(JSCell* cell, const String& label = {})
    {
        if (cell->isString())
            return itemForString(asString(cell)->tryGetValue()->get());
        if (auto it = m_cells.find(cell); it != m_cells.end())
            return it->value;
        if (auto it = m_recorder.nameIndexByCell.find(cell); it != m_recorder.nameIndexByCell.end())
            return itemForName(m_recorder.bestName(it->value));
        if (auto name = nameAccessorFunction<JSCustomGetterFunction>(cell, Edge::CustomGetter).or_else([&] { return nameAccessorFunction<JSCustomSetterFunction>(cell, Edge::CustomSetter); }))
            return itemForName(*name);
        unsigned item = m_items.size();
        m_cells.add(cell, item);
        if (cell->isSymbol() && isProcessIndependentSymbol(vm, asSymbol(cell)->uid())) {
            auto& uid = asSymbol(cell)->uid();
            Tokens record;
            put(record, uid.isRegistered() ? Record::RegisteredSymbol : uid.isPrivate() ? Record::PrivateName
                                                                                        : Record::WellKnownSymbol);
            if (uid.isRegistered())
                put(record, uid.isPrivate());
            putText(record, uid.isRegistered() || uid.isPrivate() ? String(&uid) : String(&uid).substring(7));
            m_items.append({ .section = Item::Atom, .cell = cell, .record = WTF::move(record) });
            return item;
        }
        m_items.append({ .section = Item::New, .cell = cell, .retainer = m_current, .label = label });
        m_undescribed.append(item);
        return item;
    }

    String pathForName(unsigned index)
    {
        const Name& name = m_recorder.names[index];
        if (name.edge == Edge::Module)
            return makeString('<', InternalModuleRegistry::nameForId(name.number), '>');
        if (name.parent == none)
            return name.cell == globalObject ? "globalThis"_s : String(name.cell->classInfo()->className);
        return name.key ? makeString(pathForName(name.parent), '.', StringView(name.key.get())) : makeString(pathForName(name.parent), ".["_s, static_cast<unsigned>(name.edge), ':', name.number, ']');
    }

    void refuse(const String& what)
    {
        if (!m_error.isNull())
            return;
        Vector<String> path;
        for (unsigned item = m_current; item != none; item = m_items[item].retainer) {
            if (m_items[item].name != none)
                path.append(pathForName(m_items[item].name));
            else if (!m_items[item].label.isEmpty())
                path.append(m_items[item].label);
        }
        path.reverse();
        m_error = makeString(what, " is not supported."_s, path.isEmpty() ? ""_s : " It is reached through "_s, interleave(path, " > "_s));
    }

    void putProperty(Tokens& tokens, const Slot& slot)
    {
        if (slot.attributes & PropertyAttribute::CustomAccessorOrValue)
            return refuse(makeString("The native accessor \""_s, StringView(slot.key.get()), '"'));
        bool isAccessor = slot.attributes & PropertyAttribute::Accessor;
        put(tokens, isAccessor ? Operation::DefineAccessor : Operation::DefineValue);
        putKey(tokens, slot.key.get());
        putDescriptor(tokens, slot.value, slot.attributes, slot.key.get());
    }

    void putDescriptor(Tokens& tokens, JSValue value, unsigned attributes, const String& label)
    {
        put(tokens, attributes & publicAttributes);
        if (!(attributes & PropertyAttribute::Accessor)) {
            putValue(tokens, value, label);
            return;
        }
        auto* accessor = uncheckedDowncast<GetterSetter>(value.asCell());
        putValue(tokens, accessor->isGetterNull() ? jsUndefined() : JSValue(accessor->getter()), label);
        putValue(tokens, accessor->isSetterNull() ? jsUndefined() : JSValue(accessor->setter()), label);
    }

    void putElements(Tokens& tokens, JSCell* cell, const State& state)
    {
        unsigned dense = 0;
        while (isJSArray(cell) && dense < state.elements.size() && state.elements[dense].index == dense && !state.elements[dense].attributes)
            ++dense;
        if (dense) {
            put(tokens, Operation::AppendElements);
            put(tokens, dense);
            for (unsigned i = 0; i < dense; ++i)
                putValue(tokens, state.elements[i].value, "[]"_s);
        }
        for (auto& element : state.elements.subspan(dense)) {
            put(tokens, element.attributes & PropertyAttribute::Accessor ? Operation::DefineIndexAccessor : Operation::DefineIndexValue);
            put(tokens, element.index);
            putDescriptor(tokens, element.value, element.attributes, "[]"_s);
        }
        if (cell->inherits<JSArray>() && state.length != dense) {
            put(tokens, Operation::SetLength);
            put(tokens, state.length);
        }
    }

    void putEntries(Tokens& tokens, JSCell* cell, const State& state)
    {
        bool isMap = cell->type() == JSMapType;
        for (unsigned i = 0; i < state.inner.size(); i += 1 + isMap) {
            put(tokens, Operation::AddEntry);
            putValue(tokens, state.inner[i], "key"_s);
            putValue(tokens, isMap ? state.inner[i + 1] : jsUndefined(), "value"_s);
        }
    }

    void putPromise(Tokens& tokens, JSPromise* promise)
    {
        if (promise->status() != JSPromise::Status::Pending) {
            put(tokens, Operation::Settle);
            put(tokens, promise->status());
            putValue(tokens, promise->result(), "result"_s);
        } else {
            struct Reaction {
                JSValue onFulfilled, onRejected, result;
            };
            Vector<Reaction> reactions;
            auto handler = [](bool isFulfill, JSValue function, JSValue result) { return Reaction { isFulfill ? function : jsUndefined(), isFulfill ? jsUndefined() : function, result }; };
            if (promise->hasInlineHandlerReaction())
                reactions.append(handler(promise->inlineReactionKind() == JSPromise::InlineReactionKind::FulfillHandler, promise->inlineHandlerHandler(), promise->inlineHandlerResultPromise()));
            else if (promise->hasInlineReaction())
                return refuse("A promise that an async function or the runtime waits for"_s);
            else {
                for (auto* reaction = static_cast<JSPromiseReaction*>(promise->payloadCell()); reaction; reaction = reaction->next()) {
                    if (auto* full = dynamicDowncast<JSFullPromiseReaction>(reaction); full && full->context().isUndefined())
                        reactions.append({ full->onFulfilled(), full->onRejected(), full->promise() });
                    else if (auto* slim = dynamicDowncast<JSSlimPromiseReaction>(reaction); slim && slim->internalMicrotask() == InternalMicrotask::None)
                        reactions.append(handler(slim->isFulfillHandler(), slim->handlerOrContext(), slim->promise()));
                    else if (slim && slim->internalMicrotask() == InternalMicrotask::PromiseResolveWithoutHandlerJob && !slim->promiseSlotIsAsyncContext())
                        reactions.append({ jsUndefined(), jsUndefined(), slim->promise() });
                    else
                        return refuse("A promise that an async function or the runtime waits for"_s);
                }
            }
            for (auto& reaction : reactions | std::views::reverse) {
                put(tokens, Operation::AddReaction);
                putValue(tokens, reaction.onFulfilled, "then"_s);
                putValue(tokens, reaction.onRejected, "catch"_s);
                putValue(tokens, reaction.result, "derived promise"_s);
            }
        }
        put(tokens, Operation::SetPromiseFlags);
        put(tokens, promise->flags() & (JSPromise::isHandledFlag | JSPromise::isFirstResolvingFunctionCalledFlag));
    }

    // A FileHandle is a plain object, which is registered until close() is called. A descriptor of node:vfs (VFS_FD_MASK) is not the system's.
    bool closesFile(JSFinalizationRegistry* registry, JSValue held)
    {
        auto* callback = dynamicDowncast<JSFunction>(registry->callback());
        if (!callback || callback->isHostFunction() || !isInBuiltinCode(callback->jsExecutable()) || callback->name(vm) != "onFileHandleCollected"_s)
            return false;
        JSValue fd = held.isObject() ? asObject(held)->getDirect(vm, WebCore::builtinNames(vm).fdPublicName()) : JSValue();
        return fd && fd.isNumber() && fd.asNumber() < 0x40000000;
    }

    void addRegistrations(JSFinalizationRegistry* registry)
    {
        Vector<JSFinalizationRegistry::LiveRegistration> registrations;
        {
            Locker locker { registry->cellLock() };
            registrations = registry->liveRegistrations(locker);
        }
        for (auto& registration : registrations)
            m_weakEntries.append({ m_current, registration.target, Operation::Register, registration.heldValue, registration.unregisterToken ? JSValue(registration.unregisterToken) : jsUndefined(), none, closesFile(registry, registration.heldValue) });
    }

    void putLastOperations(Tokens& tokens, JSCell* cell, const State& baseline, const State& state)
    {
        if (cell->inherits<JSArray>() && !state.isLengthWritable && baseline.isLengthWritable)
            put(tokens, Operation::FreezeLength);
        if (!state.isExtensible && baseline.isExtensible)
            put(tokens, Operation::PreventExtensions);
    }

    void putLastIndex(Tokens& tokens, const State& state)
    {
        put(tokens, Operation::SetLastIndex);
        putValue(tokens, state.scalar);
        put(tokens, state.isLengthWritable);
    }

    void addWeakEntries(const Vector<JSValue>& baseline, const Vector<JSValue>& entries)
    {
        HashMap<JSCell*, JSValue> known;
        for (unsigned i = 0; i < baseline.size(); i += 2)
            known.add(baseline[i].asCell(), baseline[i + 1]);
        for (unsigned i = 0; i < entries.size(); i += 2) {
            if (JSValue old = known.take(entries[i].asCell()); !old || !isSame(old, entries[i + 1]))
                m_weakEntries.append({ m_current, entries[i].asCell(), Operation::AddEntry, entries[i + 1], {} });
        }
        for (auto* key : known.keys()) {
            if (m_recorder.nameIndexByCell.contains(key))
                m_weakEntries.append({ m_current, key, Operation::RemoveEntry, {}, {} });
        }
    }

    bool isLockedScope(unsigned scope)
    {
        while (m_recorder.names[scope].edge == Edge::NextScope)
            scope = m_recorder.names[scope].parent;
        return accessesVariableInternalFields(m_recorder.names[m_recorder.names[scope].parent].cell);
    }

    template<typename Predicate> void nameProperties(JSCell* owner, const Predicate& isWanted)
    {
        for (auto& slot : capture(globalObject, owner, ReadsCustomValues::No).properties) {
            if (slot.value.isObject() && !m_recorder.nameIndexByCell.contains(slot.value.asCell()) && !slot.key->isSymbol() && isWanted(slot))
                m_recorder.append({ .cell = slot.value.asCell(), .edge = Edge::Property, .parent = m_recorder.bestName(m_recorder.nameIndexByCell.get(owner)), .key = slot.key, .event = static_cast<unsigned>(m_recorder.events.size() - 1), .ignoresChanges = true });
        }
    }

    void nameLazilyCreatedCells()
    {
        auto entry = globalObject->symbolTable()->get(WebCore::builtinNames(vm).nativesPrivateName().impl());
        nameProperties(globalObject->variableAt(entry.scopeOffset()).get().asCell(), [](auto&) { return true; });
        unsigned first = m_recorder.names.size();
        nameProperties(globalObject->processObject(), [](auto& slot) { return isStandardStream(slot.key.get()); });
        for (unsigned stream = first, end = m_recorder.names.size(); stream < end; ++stream) {
            nameProperties(m_recorder.names[stream].cell, [](auto& slot) {
                auto* function = dynamicDowncast<JSFunction>(slot.value);
                return function && function->isHostOrBuiltinFunction() && !function->template inherits<JSBoundFunction>();
            });
        }
    }

    void describeChanges(unsigned index)
    {
        if (m_recorder.names[index].ignoresChanges || !m_recorder.names[index].cell->isObject())
            return;
        JSObject* object = asObject(m_recorder.names[index].cell);
        State state = capture(globalObject, object);
        // It makes what built-in modules ask for.
        if (m_recorder.names[index].key == WebCore::builtinNames(vm).nativesPrivateName().impl())
            return;
        // Until it is known to be needed, it is there for the messages.
        m_items.append({ .section = Item::Atom, .name = index });
        SetForScope current(m_current, m_items.size() - 1);
        const State baseline = m_recorder.names[index].baseline;
        Tokens tokens, variables;

        if (!isSame(baseline.prototype, state.prototype)) {
            put(tokens, Operation::SetPrototype);
            putValue(tokens, state.prototype, "prototype"_s);
        }
        if (!isSame(baseline.properties, state.properties)) {
            HashMap<UniquedStringImpl*, const Slot*> old;
            for (auto& slot : baseline.properties)
                old.add(slot.key.get(), &slot);
            for (auto& slot : state.properties) {
                auto* previous = old.take(slot.key.get());
                if ((previous && isSame(*previous, slot)) || m_recorder.isProcessSpecific(m_recorder.names[index], slot.key.get()))
                    continue;
                bool isAssignment = previous && previous->attributes == slot.attributes && !(slot.attributes & (PropertyAttribute::ReadOnlyOrAccessorOrCustomAccessorOrValue));
                if (!isAssignment) {
                    putProperty(tokens, slot);
                    continue;
                }
                put(tokens, Operation::Put);
                putKey(tokens, slot.key.get());
                putValue(tokens, slot.value, slot.key.get());
            }
            for (auto& slot : baseline.properties) {
                if (old.contains(slot.key.get()) && !m_recorder.isProcessSpecific(m_recorder.names[index], slot.key.get())) {
                    put(tokens, Operation::Delete);
                    putKey(tokens, slot.key.get());
                }
            }
        }
        for (unsigned i = 0; i < state.variables.size(); ++i) {
            auto& slot = state.variables[i];
            bool isNew = i >= baseline.variables.size();
            if (!isNew && (isSame(baseline.variables[i].value, slot.value) || m_recorder.isProcessSpecific(m_recorder.names[index], slot.key.get())))
                continue;
            if (!isNew && object->type() == LexicalEnvironmentType && (isLockedScope(index) || !canReplaceBuiltinVariable(baseline.variables[i].value, slot.value)))
                refuse(makeString("A change of the variable \""_s, StringView(slot.key.get()), '"'));
            put(variables, isNew ? Operation::AddVariable : Operation::SetVariable);
            putKey(variables, slot.key.get());
            if (isNew)
                put(variables, slot.attributes);
            putValue(variables, slot.value, slot.key.get());
        }
        for (auto& brand : state.brands.subspan(std::min(baseline.brands.size(), state.brands.size()))) {
            put(tokens, Operation::AddBrand);
            putKey(tokens, brand.get());
        }
        if (m_recorder.names[index].hasUnknownElements || baseline.length != state.length || !isSame(baseline.elements, state.elements)) {
            put(tokens, Operation::DeleteIndexes);
            putElements(tokens, object, state);
        }

        bool hasInnerChanged = m_recorder.names[index].hasUnknownInnerValues || !isSame(baseline.inner, state.inner);
        bool hasScalarChanged = !isSame(baseline.scalar, state.scalar) || baseline.isLengthWritable != state.isLengthWritable;
        size_t numberOfWeakEntries = m_weakEntries.size();
        if (hasListeners(object)) {
            if (hasScalarChanged) {
                put(tokens, Operation::SetMaxListeners);
                put(tokens, state.scalar.asUInt32AsAnyInt());
            }
            putListeners(tokens, baseline.inner, state.inner);
        } else if (auto* registry = dynamicDowncast<JSFinalizationRegistry>(object))
            addRegistrations(registry);
        else if (hasScalarChanged && object->type() == RegExpObjectType)
            putLastIndex(tokens, state);
        else if (hasScalarChanged && object->type() == JSDateType) {
            put(tokens, Operation::SetTime);
            putDouble(tokens, state.scalar.asNumber());
        } else if (hasScalarChanged && object->type() == ArrayBufferType) {
            auto bytes = uncheckedDowncast<JSArrayBuffer>(object)->impl()->span();
            put(tokens, Operation::SetBytes);
            put(tokens, bytes.size());
            putBytes(tokens, bytes);
        } else if (hasInnerChanged) {
            switch (object->type()) {
            case JSMapType:
            case JSSetType:
                put(tokens, Operation::Clear);
                putEntries(tokens, object, state);
                break;
            case JSWeakMapType:
            case JSWeakSetType:
                addWeakEntries(baseline.inner, state.inner);
                break;
            case JSPromiseType:
                putPromise(tokens, uncheckedDowncast<JSPromise>(object));
                break;
            case InternalFieldTupleType:
                putFields(tokens, state);
                break;
            default:
                break;
            }
        }
        putLastOperations(tokens, object, baseline, state);
        recordNativelyRetainedCells(object, state);

        for (auto& entry : m_weakEntries.mutableSpan().subspan(numberOfWeakEntries))
            entry.ownerName = index;
        if (tokens.isEmpty() && variables.isEmpty())
            return;
        unsigned item = itemForName(index);
        m_items[item].variables = WTF::move(variables);
        m_items[item].operations = WTF::move(tokens);
    }

    void recordNativelyRetainedCells(JSObject* object, const State& state)
    {
        if (object->type() == FinalObjectType || object->type() == JSFunctionType || object->type() == LexicalEnvironmentType || isWeakCollection(object))
            return;
        forEachValue(state, [&](JSValue value) { if (value && value.isCell()) m_accountedCells.add(value.asCell()); });
        auto* signal = dynamicDowncast<Bindgen::Generated::JSAbortSignal>(object);
        for (auto* child : ChildCollector::collect(vm, object)) {
            // Only a pending timeout uses these stores, and a signal that waits for one is refused.
            if (signal && (JSValue(child) == signal->m_asyncContext.get() || child == signal->m_sourcesWithContext.get()))
                continue;
            m_nativelyRetainedCells.append({ child, m_current });
        }
    }

    // Otherwise the snapshot would silently drop that function.
    void refuseIfReachesBuilderFunction(JSCell* first, unsigned holder)
    {
        SetForScope current(m_current, holder);
        Vector<JSCell*> pending { first };
        while (!pending.isEmpty()) {
            JSCell* cell = pending.takeLast();
            if (!(cell->isObject() || cell->type() == JSCellButterflyType) || m_recorder.nameIndexByCell.contains(cell) || !m_accountedCells.add(cell).isNewEntry)
                continue;
            auto* function = dynamicDowncast<JSFunction>(cell);
            if (function && !function->isHostFunction() && !isInBuiltinCode(function->jsExecutable()))
                return refuse(makeString("The function \""_s, function->name(vm), "\" that an open handle or other native code keeps"_s));
            if (!isWeakCollection(cell))
                pending.appendVector(ChildCollector::collect(vm, cell));
        }
    }

    bool describeNativeCalls()
    {
        bool hasMore = false;
        m_describedCalls.grow(m_recorder.calls.size());
        for (unsigned i = 0; i < m_recorder.calls.size(); ++i) {
            auto& call = m_recorder.calls[i];
            if (!m_describedCalls[i].isEmpty() || (call.hasSubject && (!call.subject || !(m_cells.contains(call.subject.get()) || m_recorder.nameIndexByCell.contains(call.subject.get())))))
                continue;
            hasMore = true;
            unsigned item = itemForCell(call.function);
            SetForScope current(m_current, item);
            Tokens& tokens = m_describedCalls[i];
            put(tokens, Record::Operations);
            putItem(tokens, item);
            put(tokens, Operation::Call);
            putValue(tokens, call.thisValue);
            put(tokens, call.arguments.size());
            for (auto argument : call.arguments) {
                putValue(tokens, argument, "argument"_s);
                if (argument.isCell())
                    m_accountedCells.add(argument.asCell());
            }
            put(tokens, Operation::End);
        }
        return hasMore;
    }

    bool describeNative(unsigned item, Tokens& record, Vector<unsigned>& dependencies)
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        JSCell* cell = m_items[item].cell;
        MarkedArgumentBuffer inner;
        if (auto* timer = dynamicDowncast<Bindgen::Generated::JSTimeout>(cell)) {
            // A timer's frame can hold the promise of Bun.sleep() or any `_onTimeout`. Record::AsyncContextFrame takes functions only.
            auto* frame = dynamicDowncast<AsyncContextFrame>(timer->m_callback.get());
            inner.append(frame ? frame->context.get() : jsUndefined());
            if (frame)
                m_accountedCells.add(frame);
            JSValue arguments = timer->m_arguments.get();
            if (auto* argumentList = dynamicDowncast<JSCellButterfly>(arguments)) {
                for (unsigned i = 0; i < argumentList->length(); ++i)
                    inner.appendWithCrashOnOverflow(argumentList->get(i));
            } else if (arguments && !arguments.isUndefined())
                inner.append(arguments);
        } else if (auto* observer = dynamicDowncast<Bindgen::Generated::JSPerformanceObserver>(cell)) {
            inner.append(observer->m_callback.get());
            inner.append(jsNumber(observer->observedTypes()));
            inner.append(jsBoolean(observer->isTypeObserver()));
        } else if (auto* signal = dynamicDowncast<Bindgen::Generated::JSAbortSignal>(cell)) {
            inner.append(signal->sources(globalObject));
            scope.releaseAssertNoException();
        } else if (auto* module = dynamicDowncast<JSCommonJSModule>(cell); module && module->moduleGraph())
            return false;
        else if (auto* channel = dynamicDowncast<Bindgen::Generated::JSChannelWrap>(cell)) {
            auto* global = dynamicDowncast<Bindgen::Generated::JSChannelWrap>(callNatives(globalObject, "globalChannel"_s));
            inner.append(jsBoolean(global && channel->wrapped() == global->wrapped()));
        }
        MarkedArgumentBuffer arguments;
        arguments.append(jsString(vm, String(cell->classInfo()->className).releaseImpl()));
        arguments.append(cell);
        arguments.append(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), inner));
        scope.releaseAssertNoException();
        auto* description = dynamicDowncast<JSArray>(callNatives(globalObject, "describe"_s, arguments));
        if (!description)
            return false;
        auto putList = [&](Tokens& tokens, JSValue list, bool isDependency) {
            auto* array = uncheckedDowncast<JSArray>(list);
            putCell(tokens, description->getIndexQuickly(0).asCell());
            put(tokens, array->length());
            for (unsigned i = 0; i < array->length(); ++i) {
                if (array->getIndexQuickly(i).isCell())
                    m_accountedCells.add(array->getIndexQuickly(i).asCell());
                if (unsigned value = putValue(tokens, array->getIndexQuickly(i), "part"_s); isDependency)
                    dependencies.append(value);
            }
        };
        put(record, Record::Native);
        putList(record, description->getIndexQuickly(1), true);
        if (description->length() > 2) {
            Tokens last;
            put(last, Operation::Finish);
            putList(last, description->getIndexQuickly(2), false);
            m_items[item].lastOperations = WTF::move(last);
        }
        return true;
    }

    template<typename Iterator> void describeIterator(unsigned item, Iterator* iterator, Record kind, Tokens& record, Vector<unsigned>& dependencies)
    {
        put(record, kind);
        dependencies.append(putValue(record, iterator->iteratedObject(), "iterated"_s));
        put(record, iterator->kind());
        bool isClosed = iterator->tryGetStorage() == vm.orderedHashTableSentinel();
        unsigned numberConsumed = iterator->iteratedObject()->size();
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        for (JSValue unused; iterator->next(globalObject, unused); --numberConsumed)
            scope.releaseAssertNoException();
        scope.releaseAssertNoException();
        put(m_items[item].lastOperations, Operation::Advance);
        put(m_items[item].lastOperations, isClosed ? iterator->iteratedObject()->size() + 1 : numberConsumed);
    }

    void putField(Tokens& tokens, unsigned index, JSValue value, ASCIILiteral label)
    {
        put(tokens, Operation::SetField);
        put(tokens, index);
        putValue(tokens, value, label);
    }

    void putFields(Tokens& tokens, const State& state)
    {
        for (unsigned i = 0; i < state.inner.size(); ++i)
            putField(tokens, i, state.inner[i], "field"_s);
    }

    // The runtime's own listeners depend on the options of the process.
    void putListeners(Tokens& tokens, Vector<JSValue> baseline, const Vector<JSValue>& listeners)
    {
        Vector<unsigned> appended, prepended;
        for (unsigned i = 0; i < listeners.size(); i += valuesPerListener) {
            bool isOld = false;
            for (unsigned j = 0; j < baseline.size() && !isOld; j += valuesPerListener) {
                if ((isOld = isSame(baseline[j], listeners[i]) && baseline[j + 1] == listeners[i + 1]))
                    baseline.removeAt(j, valuesPerListener);
            }
            if (!isOld) {
                appended.append(i);
                continue;
            }
            appended.removeAllMatching([&](unsigned earlier) {
                if (!isSame(listeners[earlier], listeners[i]))
                    return false;
                prepended.append(earlier);
                return true;
            });
        }
        auto putListener = [&](unsigned i, uint8_t position) {
            if (listeners[i + 2].asInt32() & weakFlag)
                return refuse("A weak event listener"_s);
            put(tokens, Operation::AddListener);
            putCell(tokens, listeners[i].asCell());
            putValue(tokens, listeners[i + 1], "listener"_s);
            put(tokens, listeners[i + 2].asInt32() | position);
            putValue(tokens, listeners[i + 3], "signal"_s);
        };
        for (unsigned i : prepended | std::views::reverse)
            putListener(i, prependFlag);
        for (unsigned i : appended)
            putListener(i, 0);
    }

    // MARK: Code

    struct CodeNode {
        Code code;
        unsigned item { none };
        unsigned parent { none };
        unsigned indexInParent { 0 };
        struct Child {
            unsigned start, end, index, node;
        };
        Vector<Child> children;
        Vector<unsigned> initializers;
        bool isExpanded { false };
    };

    void putSource(Tokens& tokens, SourceProvider& provider)
    {
        String text = provider.source().toString();
        size_t lineEnd = text.find('\n');
        putText(tokens, text);
        putText(tokens, provider.sourceURL());
        putText(tokens, provider.sourceOrigin().url().string());
        put(tokens, provider.startPosition().m_line.zeroBasedInt());
        put(tokens, provider.startPosition().m_column.zeroBasedInt());
        put(tokens, lineEnd != notFound && !provider.lineColumnInTextForOffset(lineEnd + 1).line);
    }

    void putBytecode(Tokens& tokens, RefPtr<CachedBytecode>&& bytecode, StringView text)
    {
        auto bytes = bytecode ? bytecode->span() : std::span<const uint8_t>();
        put(tokens, bytecode ? bytecodeChecksum(bytes, text) : 0);
        put(tokens, bytes.size());
        putBytes(tokens, bytes);
        m_bytecode.append(WTF::move(bytecode));
    }

    void putProgramBytecode(Tokens& tokens, ProgramExecutable* program)
    {
        bool isTaintedByWithScope = program->lexicallyScopedFeatures() & TaintedByWithScopeLexicallyScopedFeature;
        put(tokens, isTaintedByWithScope);
        if (isTaintedByWithScope)
            globalObject->setGlobalScopeExtension(globalObject);
        else
            globalObject->clearGlobalScopeExtension();
        putBytecode(tokens, m_hasCodeCache ? NodeVM::getBytecode(globalObject, SourceCodeType::ProgramType, program->source()) : nullptr, program->source().view());
    }

    // With the ones that it can load, and that were loaded here.
    void emitModuleBytecode(Vector<uint8_t>& out, unsigned id)
    {
        if (!m_hasCodeCache || id >= BUN_NATIVE_MODULE_START_INDEX || m_recorder.modulesLoadedAtStart.get(id) || m_modulesWithBytecode.set(id))
            return;
        SourceCode source;
        auto bytecode = InternalModuleRegistry::generateBytecode(vm, id, source);
        StringView text = source.view();
        Tokens tokens;
        put(tokens, Record::ModuleBytecode);
        put(tokens, id);
        putBytecode(tokens, WTF::move(bytecode), text);
        emit(out, tokens.span());
        constexpr auto load = "@createInternalModuleById("_s;
        for (size_t at = text.find(load); at != notFound; at = text.find(load, at)) {
            at += load.length();
            auto other = parseIntegerAllowingTrailingJunk<unsigned>(text.substring(at));
            if (other && *other < BUN_NATIVE_MODULE_START_INDEX && !globalObject->internalModuleRegistry()->internalField(static_cast<InternalModuleRegistry::Field>(*other)).get().isUndefined())
                emitModuleBytecode(out, *other);
        }
    }

    unsigned rootNodeForExecutable(ScriptExecutable* top)
    {
        if (auto it = m_roots.find(top); it != m_roots.end())
            return it->value;
        Tokens record;
        ScriptExecutable::TemplateObjectMap* templates = nullptr;
        auto& source = top->source();
        bool isWholeText = !source.startOffset() && static_cast<unsigned>(source.length()) == source.provider()->source().length();
        if (auto* program = dynamicDowncast<ProgramExecutable>(top); program && isWholeText) {
            put(record, Record::ProgramCode);
            putSource(record, *source.provider());
            putProgramBytecode(record, program);
            templates = &program->ensureTemplateObjectMap(vm);
        } else if (auto* eval = dynamicDowncast<EvalExecutable>(top); eval && isWholeText) {
            put(record, Record::EvalCode);
            putSource(record, *source.provider());
            put(record, eval->isInStrictContext());
            put(record, !!(eval->lexicallyScopedFeatures() & TaintedByWithScopeLexicallyScopedFeature));
            templates = &eval->ensureTemplateObjectMap(vm);
        } else if (auto* function = dynamicDowncast<FunctionExecutable>(top); function && !function->isBuiltinFunction()) {
            put(record, Record::FunctionConstructorCode);
            putSource(record, *source.provider());
            putText(record, function->name().string());
            templates = &function->ensureTemplateObjectMap(vm);
        } else if (auto named = m_recorder.functionNameByExecutable.find(top); function && named != m_recorder.functionNameByExecutable.end() && !accessesVariableInternalFields(m_recorder.names[named->value].cell)) {
            put(record, Record::BuiltinCode);
            putItem(record, itemForName(named->value));
        } else {
            refuse(makeString("A function of "_s, function ? makeString("the built-in function \""_s, function->name().string(), '"') : makeString("the module "_s, top->sourceURL())));
            return none;
        }
        unsigned item = m_items.size();
        m_items.append({ .section = Item::New, .retainer = m_current, .label = "template object"_s, .record = WTF::move(record) });
        if (templates) {
            SetForScope current(m_current, item);
            Tokens tokens;
            for (auto& [offset, array] : *templates) {
                put(tokens, Operation::TemplateObject);
                put(tokens, offset);
                putValue(tokens, array.get());
            }
            m_items[item].operations = WTF::move(tokens);
        }
        m_code.append({ .code = { top }, .item = item });
        m_roots.add(top, m_code.size() - 1);
        return m_code.size() - 1;
    }

    // Where in the text of the program. Two kinds of functions have no text of their own.
    static std::pair<unsigned, unsigned> sourceRange(UnlinkedFunctionExecutable* unlinked, const SourceCode& linked)
    {
        if (unlinked->isBuiltinDefaultClassConstructor())
            return { unlinked->classSource().startOffset(), unlinked->classSource().startOffset() };
        if (unlinked->parseMode() == SourceParseMode::ClassFieldInitializerMode) {
            unsigned start = unlinked->classElementDefinitions()->at(0).position.offset;
            return { start, start };
        }
        return { linked.startOffset(), linked.endOffset() };
    }

    bool expandCode(unsigned node)
    {
        if (std::exchange(m_code[node].isExpanded, true))
            return !!m_code[node].code.codeBlock;
        if (!generateCode(globalObject, m_code[node].code))
            return false;
        auto& code = m_code[node].code;
        for (unsigned i = 0, count = numberOfInnerFunctions(code); i < count; ++i) {
            auto* inner = innerFunction(code, i);
            auto [start, end] = sourceRange(inner, inner->linkedSourceCode(code.executable->source()));
            m_code[node].children.append({ start, end, i, none });
        }
        sortBy(m_code[node].children, &CodeNode::Child::start);
        for (unsigned i = 0; i < m_code[node].children.size(); ++i) {
            if (innerFunction(code, m_code[node].children[i].index)->parseMode() == SourceParseMode::ClassFieldInitializerMode)
                m_code[node].initializers.append(i);
        }
        return true;
    }

    unsigned childNode(unsigned node, unsigned position)
    {
        if (unsigned existing = m_code[node].children[position].node; existing != none)
            return existing;
        unsigned index = m_code[node].children[position].index;
        Code code = linkInnerFunction(globalObject, m_code[node].code, innerFunction(m_code[node].code, index));
        m_code[node].children[position].node = m_code.size();
        m_code.append({ .code = code, .parent = node, .indexInParent = index });
        return m_code.size() - 1;
    }

    unsigned findCode(unsigned node, FunctionExecutable* target, unsigned start, unsigned end)
    {
        if (!vm.isSafeToRecurse() || !expandCode(node))
            return none;
        auto* wanted = target->unlinkedExecutable();
        unsigned position = std::ranges::upper_bound(m_code[node].children, start, {}, &CodeNode::Child::start) - m_code[node].children.begin();
        // Ranges of siblings do not overlap, but an empty one can lie between the target and the one that holds it.
        while (position--) {
            auto child = m_code[node].children[position];
            auto* inner = innerFunction(m_code[node].code, child.index);
            if (child.start == start && child.end == end && inner->parseMode() == wanted->parseMode() && inner->isBuiltinDefaultClassConstructor() == wanted->isBuiltinDefaultClassConstructor())
                return childNode(node, position);
            if (child.start == child.end)
                continue;
            if (end <= child.end) {
                if (unsigned found = findCode(childNode(node, position), target, start, end); found != none)
                    return found;
            }
            if (child.start != start)
                break;
        }
        for (unsigned i = m_code[node].initializers.size(); i--;) {
            unsigned initializer = m_code[node].initializers[i];
            if (m_code[node].children[initializer].start >= start)
                continue;
            if (unsigned found = findCode(childNode(node, initializer), target, start, end); found != none)
                return found;
        }
        return none;
    }

    unsigned itemForCode(unsigned node)
    {
        if (m_code[node].item != none)
            return m_code[node].item;
        unsigned parent = itemForCode(m_code[node].parent);
        Tokens record;
        put(record, Record::InnerCode);
        putItem(record, parent);
        put(record, m_code[node].indexInParent);
        put(record, m_code[node].code.executable->source().startOffset());
        m_items.append({ .section = Item::New, .record = WTF::move(record), .dependencies = { parent } });
        return m_code[node].item = m_items.size() - 1;
    }

    unsigned nodeForExecutable(FunctionExecutable* executable)
    {
        if (auto it = m_nodes.find(executable->unlinkedExecutable()); it != m_nodes.end())
            return it->value;
        unsigned node = rootNodeForExecutable(executable->topLevelExecutable());
        if (node != none && executable != executable->topLevelExecutable()) {
            auto [start, end] = sourceRange(executable->unlinkedExecutable(), executable->source());
            node = findCode(node, executable, start, end);
            if (node == none)
                refuse("A function whose text only compiles where eval() was called"_s);
        }
        m_nodes.add(executable->unlinkedExecutable(), node);
        return node;
    }

    // Functions that share linked code have scopes of one layout.
    unsigned itemForExecutable(JSFunction* function)
    {
        unsigned node = nodeForExecutable(function->jsExecutable());
        if (node == none)
            return none;
        auto& code = m_code[node].code;
        if (auto broken = findBrokenAssumption(code.function(), code.arrowVariables, function->scope()); !broken.isNull()) {
            refuse(makeString("A closure where "_s, broken));
            return none;
        }
        Vector<JSCell*, 8> layout;
        for (JSScope* scope = function->scope(); scope; scope = scope->next()) {
            auto* environment = dynamicDowncast<JSLexicalEnvironment>(scope);
            layout.append(environment ? static_cast<JSCell*>(environment->symbolTable()) : scope->structure());
        }
        auto& known = m_executables.add(node + 1, Vector<std::pair<Vector<JSCell*, 8>, unsigned>>()).iterator->value;
        for (auto& [otherLayout, item] : known) {
            if (otherLayout == layout)
                return item;
        }
        unsigned codeItem = itemForCode(node);
        Tokens record;
        put(record, Record::Executable);
        putItem(record, codeItem);
        m_items.append({ .section = Item::New, .record = WTF::move(record), .dependencies = { codeItem } });
        known.append({ WTF::move(layout), m_items.size() - 1 });
        return m_items.size() - 1;
    }

    // MARK: New cells

    void describeSymbolTable(SymbolTable* table, Tokens& record)
    {
        put(record, Record::SymbolTable);
        put(record, table->scopeType());
        put(record, (table->usesSloppyEval() ? usesSloppyEvalFlag : 0) | (table->isNestedLexicalScope() ? nestedLexicalScopeFlag : 0));
        put(record, table->scopeSize());
        auto variables = sortedVariables(table);
        put(record, variables.size());
        for (auto [offset, key, attributes] : variables) {
            if (key->isSymbol() && !isProcessIndependentSymbol(vm, static_cast<SymbolImpl&>(*key)))
                return refuse("A scope with a variable that is named by a symbol"_s);
            putKey(record, key);
            put(record, offset);
            put(record, attributes);
        }
        Vector<std::pair<UniquedStringImpl*, uint16_t>> privateNames;
        if (table->hasPrivateNames()) {
            for (auto& [key, entry] : table->privateNames())
                privateNames.append({ key.get(), entry.bits() });
        }
        put(record, privateNames.size());
        for (auto [key, bits] : privateNames) {
            putKey(record, key);
            put(record, bits);
        }
    }

    bool describeFunction(JSFunction* function, const State& state, Tokens& record, Tokens& operations, Vector<unsigned>& dependencies)
    {
        if (function->inherits<JSBoundFunction>()) {
            auto* bound = uncheckedDowncast<JSBoundFunction>(function);
            put(record, Record::BoundFunction);
            put(record, state.inner.size() - 2);
            for (auto value : state.inner)
                dependencies.append(putValue(record, value, "bound"_s));
            putDouble(record, bound->length(vm));
            putCell(record, bound->name(vm));
        } else if (auto* withFields = dynamicDowncast<JSFunctionWithFields>(function)) {
            auto* executable = function->executable();
            JSValue first = withFields->getField(JSFunctionWithFields::Field::ResolvingPromise);
            std::optional<PromiseFunctionKind> kind;
            if (executable == vm.proxyRevokeExecutable()) {
                put(record, Record::ProxyRevoke);
                dependencies.append(putValue(record, first, "proxy"_s));
            } else if (executable == vm.promiseFirstResolvingFunctionResolveExecutable())
                kind = PromiseFunctionKind::FirstResolve;
            else if (executable == vm.promiseFirstResolvingFunctionRejectExecutable())
                kind = PromiseFunctionKind::FirstReject;
            else if (executable == vm.promiseResolvingFunctionResolveExecutable())
                kind = PromiseFunctionKind::Resolve;
            else if (executable == vm.promiseResolvingFunctionRejectExecutable())
                kind = PromiseFunctionKind::Reject;
            else
                return false;
            if (kind) {
                put(record, Record::PromiseFunction);
                put(record, *kind);
                dependencies.append(putValue(record, first, "promise"_s));
            }
            if (kind >= PromiseFunctionKind::Resolve) {
                put(operations, Operation::SetOtherResolvingFunction);
                putValue(operations, withFields->getField(JSFunctionWithFields::Field::ResolvingOther));
            }
        } else if (function->isHostFunction())
            return false;
        else {
            unsigned executable = itemForExecutable(function);
            if (executable == none)
                return true;
            put(record, Record::Function);
            putItem(record, executable);
            dependencies.append(executable);
            dependencies.append(putCell(record, function->scope(), makeString("scope of "_s, function->jsExecutable()->ecmaName().string(), "()"_s)));
        }
        if (auto* rareData = function->rareData()) {
            unsigned flags = (rareData->hasReifiedLength() ? reifiedLengthFlag : 0) | (rareData->hasReifiedName() ? reifiedNameFlag : 0)
                | (rareData->hasModifiedLengthForBoundOrNonHostFunction() ? modifiedLengthFlag : 0) | (rareData->hasModifiedNameForBoundOrNonHostFunction() ? modifiedNameFlag : 0);
            if (flags) {
                put(operations, Operation::ReifiedNames);
                put(operations, flags);
            }
        }
        return true;
    }

    // Once its function has returned, nothing but a scope can alias it.
    void readArguments(JSObject* arguments, State& state)
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        PropertyNameArrayBuilder keys(vm, PropertyNameMode::StringsAndSymbols, PrivateSymbolMode::Include);
        arguments->methodTable()->getOwnPropertyNames(arguments, globalObject, keys, DontEnumPropertiesMode::Include);
        state.properties.clear();
        state.elements.clear();
        for (auto& key : keys) {
            PropertyDescriptor descriptor;
            if (scope.exception() || !arguments->getOwnPropertyDescriptor(globalObject, key, descriptor) || scope.exception())
                continue;
            JSValue value = descriptor.isAccessorDescriptor() ? JSValue(descriptor.slowGetterSetter(globalObject)) : descriptor.value();
            if (auto index = parseIndex(key))
                state.elements.append({ *index, value, descriptor.attributes() });
            else
                state.properties.append({ key.impl(), value, descriptor.attributes() });
        }
        (void)scope.tryClearException();
    }

    void describe(unsigned item)
    {
        SetForScope current(m_current, item);
        JSCell* cell = m_items[item].cell;
        State state = capture(globalObject, cell);
        Tokens record, operations;
        Vector<unsigned> dependencies;
        const ClassInfo* info = cell->classInfo();
        bool isSupported = true;
        bool isNative = false;

        if (cell->isObject() && !cell->inherits<JSScope>() && cell->structure()->realm() && cell->structure()->realm() != globalObject)
            return refuse("An object of another context"_s);

        if (auto* symbol = dynamicDowncast<Symbol>(cell)) {
            put(record, Record::Symbol);
            put(record, symbol->uid().isPrivate());
            put(record, symbol->uid().isNullSymbol());
            putText(record, String(&symbol->uid()));
        } else if (auto* bigInt = dynamicDowncast<JSBigInt>(cell)) {
            put(record, Record::BigInt);
            put(record, bigInt->sign());
            put(record, bigInt->length());
            for (unsigned i = 0; i < bigInt->length(); ++i)
                put(record, bigInt->digit(i));
        } else if (auto* table = dynamicDowncast<SymbolTable>(cell))
            describeSymbolTable(table, record);
        else if (info == JSLexicalEnvironment::info()) {
            auto* environment = uncheckedDowncast<JSLexicalEnvironment>(cell);
            put(record, Record::Scope);
            dependencies.append(putCell(record, environment->symbolTable()));
            dependencies.append(putCell(record, environment->next()));
            Tokens variables;
            put(variables, Operation::SetSlots);
            for (unsigned i = 0, size = environment->symbolTable()->scopeSize(); i < size; ++i)
                putValue(variables, environment->variableAt(ScopeOffset(i)).get(), size == state.variables.size() ? String(state.variables[i].key.get()) : String());
            m_items[item].variables = WTF::move(variables);
        } else if (auto* with = dynamicDowncast<JSWithScope>(cell)) {
            put(record, Record::WithScope);
            dependencies.append(putValue(record, with->object(), "with"_s));
            dependencies.append(putCell(record, with->next()));
        } else if (auto* activation = dynamicDowncast<StrictEvalActivation>(cell)) {
            put(record, Record::StrictEvalScope);
            dependencies.append(putCell(record, activation->next()));
        } else if (auto* function = dynamicDowncast<JSFunction>(cell))
            isSupported = describeFunction(function, state, record, operations, dependencies);
        else if (info == JSFinalObject::info()) {
            put(record, Record::Object);
            put(record, state.properties.size());
        } else if (info == JSArray::info())
            put(record, Record::Array);
        else if (info == ClonedArguments::info() || info == DirectArguments::info() || info == ScopedArguments::info()) {
            readArguments(asObject(cell), state);
            if (auto* scoped = dynamicDowncast<ScopedArguments>(cell)) {
                auto* aliases = reinterpret_cast<WriteBarrier<ScopedArgumentsTable>*>(reinterpret_cast<char*>(cell) + ScopedArguments::offsetOfTable())->get();
                put(record, Record::ScopedArguments);
                dependencies.append(putValue(record, scoped->callee(), "callee"_s));
                dependencies.append(putCell(record, reinterpret_cast<WriteBarrier<JSLexicalEnvironment>*>(reinterpret_cast<char*>(cell) + ScopedArguments::offsetOfScope())->get()));
                unsigned count = std::min(aliases->length(), scoped->internalLength());
                put(record, count);
                for (unsigned i = 0; i < count; ++i)
                    put(record, scoped->isMappedArgument(i) ? aliases->get(i).offset() + 1 : 0);
            } else
                put(record, Record::Arguments);
        } else if (info == JSMap::info() || info == JSSet::info()) {
            put(record, info == JSMap::info() ? Record::Map : Record::Set);
            putEntries(operations, cell, state);
        } else if (isWeakCollection(cell)) {
            put(record, cell->type() == JSWeakMapType ? Record::WeakMap : Record::WeakSet);
            addWeakEntries({}, state.inner);
        } else if (info == JSWeakObjectRef::info()) {
            put(record, Record::WeakRef);
            dependencies.append(putValue(record, state.inner[0], "WeakRef"_s));
        } else if (auto* registry = dynamicDowncast<JSFinalizationRegistry>(cell)) {
            put(record, Record::FinalizationRegistry);
            dependencies.append(putValue(record, state.inner[0], "callback"_s));
            addRegistrations(registry);
        } else if (info == DateInstance::info()) {
            put(record, Record::Date);
            putDouble(record, state.scalar.asNumber());
        } else if (auto* regExp = dynamicDowncast<RegExpObject>(cell)) {
            put(record, Record::RegExp);
            putText(record, regExp->regExp()->pattern());
            putText(record, String(Yarr::flagsString(regExp->regExp()->flags()).span()));
            put(record, regExp->areLegacyFeaturesEnabled());
            if (state.scalar != jsNumber(0) || !state.isLengthWritable)
                putLastIndex(operations, state);
        } else if (info == ErrorInstance::info()) {
            put(record, Record::Error);
            put(record, uncheckedDowncast<ErrorInstance>(cell)->errorType());
        } else if (info == StringObject::info() || info == NumberObject::info() || info == BooleanObject::info() || info == SymbolObject::info() || info == BigIntObject::info()) {
            put(record, Record::Wrapper);
            dependencies.append(putValue(record, uncheckedDowncast<JSWrapperObject>(cell)->internalValue()));
            if (info == StringObject::info())
                state.properties.removeAllMatching([&](auto& slot) { return slot.key == Identifiers::lengthAtom().impl(); });
        } else if (auto* buffer = dynamicDowncast<JSArrayBuffer>(cell)) {
            auto* impl = buffer->impl();
            isSupported = !impl->isWasmMemory();
            put(record, Record::ArrayBuffer);
            put(record, (impl->isShared() ? sharedFlag : 0) | (impl->isResizableOrGrowableShared() ? resizableFlag : 0) | (impl->isDetached() ? detachedFlag : 0));
            put(record, impl->maxByteLength().value_or(0));
            put(record, impl->byteLength());
            putBytes(record, impl->span());
        } else if (auto* view = dynamicDowncast<JSArrayBufferView>(cell)) {
            put(record, Record::View);
            put(record, view->type() - FirstTypedArrayType);
            put(record, (view->hasArrayBuffer() ? 0 : ownsBytesFlag) | (view->isAutoLength() ? tracksLengthFlag : 0) | (state.prototype == globalObject->JSBufferPrototype() ? isBufferFlag : 0));
            put(record, view->lengthRaw());
            if (view->hasArrayBuffer()) {
                if (view->isOutOfBounds() && !view->isDetached())
                    return refuse("A typed array beyond the end of its buffer"_s);
                put(record, view->byteOffsetRaw());
                dependencies.append(putValue(record, state.inner[0], "buffer"_s));
            } else
                putBytes(record, view->span());
        } else if (info == ProxyObject::info()) {
            put(record, Record::Proxy);
            dependencies.append(putValue(record, state.inner[0], "target"_s));
            Tokens last;
            put(last, Operation::SetHandler);
            putValue(last, state.inner[1], "handler"_s);
            m_items[item].lastOperations = WTF::move(last);
        } else if (info == JSPromise::info()) {
            put(record, Record::Promise);
            putPromise(operations, uncheckedDowncast<JSPromise>(cell));
        } else if (auto* generator = dynamicDowncast<JSGenerator>(cell)) {
            if (generator->state() != static_cast<int32_t>(JSGenerator::State::Completed))
                return refuse("A generator object that has not finished"_s);
            put(record, Record::CompletedGenerator);
        } else if (auto* generator = dynamicDowncast<JSAsyncGenerator>(cell)) {
            if (generator->state() != static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Completed))
                return refuse("An async generator object that has not finished"_s);
            put(record, Record::CompletedAsyncGenerator);
        } else if (auto* iterator = dynamicDowncast<JSArrayIterator>(cell)) {
            put(record, Record::ArrayIterator);
            dependencies.append(putValue(record, iterator->iteratedObject(), "iterated"_s));
            put(record, iterator->kind());
            put(record, iterator->index() + 1);
        } else if (auto* iterator = dynamicDowncast<JSMapIterator>(cell))
            describeIterator(item, iterator, Record::MapIterator, record, dependencies);
        else if (auto* iterator = dynamicDowncast<JSSetIterator>(cell))
            describeIterator(item, iterator, Record::SetIterator, record, dependencies);
        else if (auto* iterator = dynamicDowncast<JSStringIterator>(cell)) {
            put(record, Record::StringIterator);
            putCell(record, iterator->iteratedString().asCell());
            put(record, iterator->index().asInt32() + 1);
        } else if (auto* frame = dynamicDowncast<AsyncContextFrame>(cell)) {
            put(record, Record::AsyncContextFrame);
            dependencies.append(putValue(record, frame->callback.get(), "callback"_s));
            dependencies.append(putValue(record, frame->context.get(), "context"_s));
        } else if (info == InternalFieldTuple::info()) {
            put(record, Record::Tuple);
            putFields(operations, state);
        } else if (!std::exchange(m_items[item].wasDeferred, true) && (cell->inherits<Bindgen::Generated::JSAbortSignal>() || cell->inherits<Bindgen::Generated::JSURLSearchParams>() || cell->inherits<Bindgen::Generated::JSMIMEParams>())) {
            // How it is made depends on whether the object it is a part of is there.
            // What it holds may be all that leads to that object. These operations are only made to get there.
            for (auto& slot : state.properties) {
                if (!(slot.attributes & PropertyAttribute::CustomAccessor))
                    putProperty(operations, slot);
            }
            putElements(operations, cell, state);
            putListeners(operations, {}, state.inner);
            return m_parts.append(item);
        } else {
            isSupported = isNative = cell->isObject() && describeNative(item, record, dependencies);
            state.properties.removeAllMatching([](auto& slot) { return slot.attributes & PropertyAttribute::CustomAccessor; });
            if (hasListeners(cell))
                putListeners(operations, {}, state.inner);
            if (auto* module = dynamicDowncast<JSCommonJSModule>(cell)) {
                if (JSValue exports = module->m_exportsAtLoad.get())
                    putField(operations, 0, exports, "exports"_s);
                if (module->ignoreESModuleAnnotation)
                    putField(operations, 1, jsBoolean(true), "exports"_s);
            }
            if (isNative) {
                m_accountedCells.add(cell);
                // An event is saved without its target.
                if (!cell->inherits<Bindgen::Generated::JSEvent>())
                    recordNativelyRetainedCells(asObject(cell), state);
            }
        }

        if (!isSupported) {
            auto* function = dynamicDowncast<JSFunction>(cell);
            return refuse(function ? makeString("The native function \""_s, function->name(vm), '"') : makeString("An instance of "_s, info->className));
        }

        if (cell->isObject()) {
            Tokens first;
            bool hasUnnamedNativePrototype = isNative && state.prototype.isObject() && state.prototype.asCell()->type() != FinalObjectType && !m_recorder.nameIndexByCell.contains(state.prototype.asCell());
            if (!cell->inherits<JSScope>() && info != ProxyObject::info() && info != InternalFieldTuple::info() && info != AsyncContextFrame::info() && !hasUnnamedNativePrototype) {
                put(first, Operation::SetPrototype);
                unsigned prototype = putValue(first, state.prototype, "prototype"_s);
                if (info == JSFinalObject::info())
                    m_items[item].prototype = prototype;
            }
            operations.insertVector(0, first);
            for (auto& brand : state.brands) {
                put(operations, Operation::AddBrand);
                putKey(operations, brand.get());
            }
            for (auto& slot : state.properties)
                putProperty(operations, slot);
            putElements(operations, cell, state);
            putLastOperations(operations, cell, {}, state);
        }
        dependencies.removeAll(none);
        m_items[item].record = WTF::move(record);
        m_items[item].operations = WTF::move(operations);
        m_items[item].dependencies = WTF::move(dependencies);
    }

    void drain()
    {
        do {
            while (!m_undescribed.isEmpty())
                describe(m_undescribed.takeFirst());
            // An entry counts once something else leads to its key.
            auto entries = std::exchange(m_weakEntries, {});
            for (auto& entry : entries) {
                if (!m_cells.contains(entry.key) && !m_recorder.nameIndexByCell.contains(entry.key)) {
                    m_weakEntries.append(entry);
                    continue;
                }
                if (entry.isOpenFile) {
                    SetForScope current(m_current, itemForCell(entry.key));
                    refuse("An open FileHandle"_s);
                    continue;
                }
                SetForScope current(m_current, entry.owner);
                Tokens tokens;
                put(tokens, entry.operation);
                putValue(tokens, entry.key);
                if (entry.value)
                    putValue(tokens, entry.value, "weakly held"_s);
                if (entry.token)
                    putValue(tokens, entry.token);
                unsigned owner = entry.ownerName == none ? entry.owner : itemForName(entry.ownerName);
                m_items[owner].operations.appendVector(tokens);
            }
            while (m_undescribed.isEmpty() && !m_parts.isEmpty())
                m_undescribed.append(m_parts.takeLast());
        } while (!m_undescribed.isEmpty());
    }

    static void emitNumber(Vector<uint8_t>& out, uint64_t number)
    {
        for (; number >= 0x80; number >>= 7)
            out.append(static_cast<uint8_t>(number | 0x80));
        out.append(static_cast<uint8_t>(number));
    }

    void emit(Vector<uint8_t>& out, std::span<const Token> tokens)
    {
        for (auto token : tokens) {
            if ((token.kind == Token::CellIndex || token.kind == Token::CellValue) && m_items[token.payload].index == none) {
                SetForScope current(m_current, static_cast<unsigned>(token.payload));
                return refuse("A native object that is made from a part of itself"_s);
            }
            switch (token.kind) {
            case Token::Number:
                emitNumber(out, token.payload);
                break;
            case Token::CellIndex:
                emitNumber(out, m_items[token.payload].index);
                break;
            case Token::CellValue:
                emitNumber(out, static_cast<uint64_t>(m_items[token.payload].index) << 2 | static_cast<uint64_t>(ValueTag::Cell));
                break;
            case Token::Bytes:
                out.append(m_bytes[token.payload]);
                break;
            }
        }
    }

    void emitRecord(Vector<uint8_t>& out, unsigned item)
    {
        m_items[item].index = m_nextIndex++;
        emit(out, m_items[item].record.span());
    }

    void emitInDependencyOrder(Vector<uint8_t>& out, unsigned first, Vector<unsigned>& order)
    {
        Vector<unsigned> stack { first };
        while (!stack.isEmpty()) {
            unsigned item = stack.last();
            if (m_items[item].index != none) {
                stack.removeLast();
                continue;
            }
            unsigned prototype = m_items[item].prototype;
            if (!std::exchange(m_items[item].isBeingOrdered, true)) {
                // The prototype may have been set later, so it alone can close a circle.
                if (prototype != none && canEmitAsDependency(prototype))
                    stack.append(prototype);
                for (unsigned dependency : m_items[item].dependencies)
                    stack.append(dependency);
                continue;
            }
            stack.removeLast();
            // A plain object is made with its prototype where that exists.
            if (m_items[item].cell && m_items[item].cell->type() == FinalObjectType) {
                auto& operations = m_items[item].operations;
                bool isKnown = prototype == none || m_items[prototype].index != none;
                put(m_items[item].record, isKnown);
                if (isKnown) {
                    m_items[item].record.append(operations[1]);
                    operations.removeAt(0, 2);
                }
            }
            emitRecord(out, item);
            order.append(item);
        }
    }

    bool canEmitAsDependency(unsigned item) { return m_items[item].dependencies.isEmpty() && !m_items[item].isBeingOrdered; }

    void serialize(Vector<uint8_t>& out)
    {
        Vector<unsigned> named;
        for (unsigned item = 0; item < m_items.size(); ++item) {
            if (m_items[item].section == Item::Named)
                named.append(item);
            else if (m_items[item].section == Item::Atom && !m_items[item].record.isEmpty())
                emitRecord(out, item);
        }
        auto eventForItem = [&](unsigned item) { return m_recorder.names[m_items[item].name].event; };
        sortBy(named, [&](unsigned item) { return uint64_t { eventForItem(item) } << 32 | m_items[item].name; });
        for (unsigned event = 0, next = 0; event < m_recorder.events.size(); ++event) {
            bool isNeeded = m_recorder.events[event].wasRequestedByBuilder || (next < named.size() && eventForItem(named[next]) == event);
            if (isNeeded && m_recorder.events[event].module != none) {
                emitModuleBytecode(out, m_recorder.events[event].module);
                emitNumber(out, static_cast<uint64_t>(Record::LoadModule));
                emitNumber(out, m_recorder.events[event].module);
                emitNumber(out, m_recorder.events[event].hasThrown);
            }
            for (; next < named.size() && eventForItem(named[next]) == event; ++next)
                emitRecord(out, named[next]);
        }
        Vector<unsigned> order;
        for (unsigned item = 0; item < m_items.size(); ++item) {
            if (m_items[item].section == Item::New)
                emitInDependencyOrder(out, item, order);
        }
        order.appendVector(named);
        for (auto operations : { &Item::variables, &Item::operations, &Item::lastOperations }) {
            for (unsigned item : order) {
                if ((m_items[item].*operations).isEmpty())
                    continue;
                emitNumber(out, static_cast<uint64_t>(operations == &Item::variables ? Record::Variables : Record::Operations));
                emitNumber(out, m_items[item].index);
                emit(out, (m_items[item].*operations).span());
                emitNumber(out, static_cast<uint64_t>(Operation::End));
            }
        }
        for (auto& call : m_describedCalls)
            emit(out, call.span());
        emitNumber(out, static_cast<uint64_t>(Record::End));
    }

    struct WeakEntry {
        unsigned owner;
        JSCell* key;
        Operation operation;
        JSValue value;
        JSValue token;
        unsigned ownerName { none };
        bool isOpenFile { false };
    };

    Recorder& m_recorder;
    bool m_hasCodeCache;
    BitVector m_modulesWithBytecode;
    Vector<RefPtr<CachedBytecode>> m_bytecode;
    Zig::GlobalObject* globalObject;
    VM& vm;
    Vector<Item> m_items;
    HashMap<JSCell*, unsigned> m_cells;
    HashMap<unsigned, unsigned> m_namedItems;
    HashMap<String, unsigned> m_strings;
    Deque<unsigned> m_undescribed;
    Vector<unsigned> m_parts;
    Vector<Tokens> m_describedCalls;
    Vector<std::pair<JSCell*, unsigned>> m_nativelyRetainedCells;
    HashSet<JSCell*> m_accountedCells;
    Vector<WeakEntry> m_weakEntries;
    Vector<std::span<const uint8_t>> m_bytes;
    Vector<String> m_texts;
    Vector<CodeNode> m_code;
    HashMap<ScriptExecutable*, unsigned> m_roots;
    HashMap<UnlinkedFunctionExecutable*, unsigned> m_nodes;
    HashMap<unsigned, Vector<std::pair<Vector<JSCell*, 8>, unsigned>>> m_executables;
    unsigned m_current { none };
    unsigned m_nextIndex { 0 };
    String m_error;
};

bool write(Zig::GlobalObject* globalObject, bool withCodeCache, Vector<uint8_t>& out)
{
    VM& vm = globalObject->vm();
    vm.finalizeSynchronousJSExecution();
    auto roots = NativeRootFinder::findAfterFullCollection(vm);
    DeferGC deferGC(vm);
    std::unique_ptr<Recorder> recorder(std::exchange(s_recorder, nullptr));
    roots.remove(recorder->weakCollectionBaselines);
    return Writer(*recorder, withCodeCache).run(roots, out);
}

#pragma clang attribute pop
} // namespace Bun::StartupSnapshot
