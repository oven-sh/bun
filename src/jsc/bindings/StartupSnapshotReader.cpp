#include "StartupSnapshot.h"
#include "StartupSnapshotFormat.h"

#include "AsyncContextFrame.h"
#include "ErrorCode.h"
#include "EventEmitter.h"
#include "GeneratedEventTarget.h"
#include "GeneratedTimer.h"
#include "InternalModuleRegistry.h"
#include "JS2Native.h"
#include "JSCommonJSModule.h"
#include "JSEventEmitter.h"
#include "JSEventListener.h"
#include "NodeVM.h"
#include "JSMapBinding.h"
#include "headers.h"
#include <JavaScriptCore/BuiltinNames.h>
#include <JavaScriptCore/CachedTypes.h>
#include <JavaScriptCore/ClonedArguments.h>
#include <JavaScriptCore/DateInstance.h>
#include <JavaScriptCore/DeferGCInlines.h>
#include <JavaScriptCore/ErrorInstance.h>
#include <JavaScriptCore/GenericArgumentsImplInlines.h>
#include <JavaScriptCore/GetterSetter.h>
#include <JavaScriptCore/IndirectEvalExecutable.h>
#include <JavaScriptCore/InternalFieldTuple.h>
#include <JavaScriptCore/JSArrayIterator.h>
#include <JavaScriptCore/JSAsyncFunction.h>
#include <JavaScriptCore/JSAsyncGenerator.h>
#include <JavaScriptCore/JSAsyncGeneratorFunction.h>
#include <JavaScriptCore/JSBoundFunction.h>
#include <JavaScriptCore/JSFinalizationRegistry.h>
#include <JavaScriptCore/JSFunctionWithFields.h>
#include <JavaScriptCore/JSGenerator.h>
#include <JavaScriptCore/JSGeneratorFunction.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSGlobalLexicalEnvironment.h>
#include <JavaScriptCore/JSGlobalObjectInlines.h>
#include <JavaScriptCore/JSLexicalEnvironmentInlines.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSMapIterator.h>
#include <JavaScriptCore/JSSetInlines.h>
#include <JavaScriptCore/JSSetIterator.h>
#include <JavaScriptCore/JSStringIterator.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/JSWeakObjectRef.h>
#include <JavaScriptCore/JSWeakSet.h>
#include <JavaScriptCore/JSWithScope.h>
#include <JavaScriptCore/LinkTimeConstant.h>
#include <JavaScriptCore/ProgramExecutable.h>
#include <JavaScriptCore/ProxyObject.h>
#include <JavaScriptCore/RegExpObject.h>
#include <JavaScriptCore/ScopedArguments.h>
#include <JavaScriptCore/SourceCodeKey.h>
#include <JavaScriptCore/StrictEvalActivation.h>
#include <JavaScriptCore/SymbolTableInlines.h>
#include <JavaScriptCore/UnlinkedProgramCodeBlock.h>
#include <JavaScriptCore/WeakMapImplInlines.h>
#include <JavaScriptCore/YarrFlags.h>

namespace Bun::StartupSnapshot {

static constexpr unsigned completedGeneratorFrameSlots = 0;

// After the first failure every read answers zero or null, and whoever gets null stops.
class Reader {
    WTF_FORBID_HEAP_ALLOCATION;

public:
    Reader(Zig::GlobalObject* globalObject, std::span<const uint8_t> bytes)
        : globalObject(globalObject)
        , vm(globalObject->vm())
        , m_rest(bytes)
    {
    }

    String run()
    {
        auto scope = DECLARE_TOP_EXCEPTION_SCOPE(vm);
        m_scope = &scope;
        while (!hasFailed()) {
            auto record = static_cast<Record>(readBounded(256));
            auto phase = record == Record::End || record == Record::Operations ? Phase::Operations : record == Record::Variables ? Phase::Variables
                                                                                                                                 : Phase::Cells;
            if (phase < m_phase)
                fail();
            else if (std::exchange(m_phase, phase) != Phase::Operations && phase == Phase::Operations)
                checkScopes();
            if (record == Record::End || hasFailed())
                break;
            if (phase != Phase::Cells)
                applyOperations();
            else if (record == Record::ModuleBytecode) {
                unsigned id = readBounded(BUN_NATIVE_MODULE_START_INDEX);
                uint64_t checksum = readNumber();
                setModuleBytecode(id, checksum, readBytes(readNumber()));
                ++numberOfCodeCaches;
            } else if (record == Record::LoadModule)
                loadModule();
            else if (JSCell* cell = create(record); !hasFailed() && cell)
                m_cells.appendWithCrashOnOverflow(cell);
            else
                fail(makeString("its contents are not valid (record "_s, static_cast<unsigned>(record), ')'));
        }
        if (!m_rest.empty())
            fail();
        for (auto [function, arrowVariables] : m_functions) {
            if (function->isClassConstructorFunction() && !function->getDirect(vm, Identifiers::prototypeAtom()))
                fail("a class has no prototype"_s);
        }
        checkPromises();
        return m_error;
    }

private:
    bool hasFailed()
    {
        if (m_scope->exception()) [[unlikely]] {
            JSValue thrown = m_scope->exception()->value();
            (void)m_scope->tryClearException();
            auto* error = dynamicDowncast<ErrorInstance>(thrown);
            JSValue message = error ? error->getDirect(vm, Identifiers::messageAtom()) : JSValue();
            fail(message && message.isString() ? String(asString(message)->tryGetValue()->get()) : String());
        }
        return !m_error.isNull();
    }

    std::nullptr_t fail(const String& reason = {}, unsigned check = __builtin_LINE())
    {
        if (m_error.isNull())
            m_error = reason.isNull() ? makeString("its contents are not valid (check "_s, check, ')') : reason;
        m_rest = {};
        return nullptr;
    }

    uint64_t readNumber()
    {
        uint64_t number = 0;
        for (unsigned shift = 0; shift < 64 && !m_rest.empty(); shift += 7) {
            uint8_t byte = consume(m_rest);
            number |= static_cast<uint64_t>(byte & 0x7f) << shift;
            if (!(byte & 0x80))
                return number;
        }
        fail();
        return 0;
    }

    uint64_t readBounded(uint64_t limit)
    {
        uint64_t number = readNumber();
        if (number < limit)
            return number;
        fail();
        return 0;
    }

    bool readBool() { return readBounded(2); }
    uint32_t readUInt32() { return readBounded(1ull << 32); }
    // Of things that follow, each in one byte or more.
    uint32_t readCount() { return readBounded(std::min<uint64_t>(m_rest.size(), std::numeric_limits<int32_t>::max()) + 1); }
    unsigned readAttributes() { return readBounded(256) & publicAttributes; }
    double readDouble() { return purifyNaN(std::bit_cast<double>(std::byteswap(readNumber()))); }

    std::span<const uint8_t> readBytes(uint64_t length)
    {
        if (length > m_rest.size()) {
            fail();
            return {};
        }
        return consumeSpan(m_rest, length);
    }

    String readText()
    {
        uint64_t header = readBounded(static_cast<uint64_t>(String::MaxLength) << 1);
        size_t length = header >> 1;
        if (!(header & 1)) {
            auto bytes = readBytes(length);
            return bytes.empty() ? emptyString() : String(byteCast<Latin1Character>(bytes));
        }
        auto bytes = readBytes(length * 2);
        std::span<char16_t> characters;
        String text = String::createUninitialized(bytes.size() / 2, characters);
        memcpySpan(asMutableByteSpan(characters), bytes);
        return text;
    }

    JSCell* readCell()
    {
        unsigned index = m_lastIndex = readBounded(m_cells.size());
        return hasFailed() ? nullptr : m_cells.at(index).asCell();
    }

    template<typename T> T* read()
    {
        JSCell* cell = readCell();
        T* result = cell ? dynamicDowncast<T>(cell) : nullptr;
        return result ? result : fail();
    }

    static bool isFieldInitializer(JSCell* cell)
    {
        auto* function = dynamicDowncast<JSFunction>(cell);
        return function && !function->isHostFunction() && function->jsExecutable()->parseMode() == SourceParseMode::ClassFieldInitializerMode;
    }

    enum class Allow : uint8_t { Nothing,
        ScopeValue,
        FieldInitializer };

    // What JavaScript may hold. Undefined after a failure.
    JSValue readValue(Allow allow = Allow::Nothing)
    {
        uint64_t number = readNumber();
        uint64_t payload = number >> 2;
        switch (static_cast<ValueTag>(number & 3)) {
        case ValueTag::Special: {
            std::array values { jsUndefined(), jsNull(), jsBoolean(true), jsBoolean(false), JSValue() };
            if (payload < values.size() - (allow != Allow::ScopeValue))
                return values[payload];
            break;
        }
        case ValueTag::Int32:
            return jsNumber(static_cast<int32_t>(static_cast<uint32_t>(payload >> 1) ^ -static_cast<uint32_t>(payload & 1)));
        case ValueTag::Double:
            return jsNumber(readDouble());
        case ValueTag::Cell: {
            if (payload >= m_cells.size())
                break;
            JSCell* cell = m_cells.at(payload).asCell();
            if (cell->isString() || cell->isHeapBigInt())
                return cell;
            if (cell->isSymbol()) {
                if (!asSymbol(cell)->uid().isPrivate() || allow == Allow::ScopeValue)
                    return cell;
                break;
            }
            if (cell->isObject() && !m_hiddenCells.get(payload) && (!cell->inherits<JSScope>() || cell == globalObject) && (allow == Allow::FieldInitializer || !isFieldInitializer(cell)))
                return cell;
            break;
        }
        }
        fail();
        return jsUndefined();
    }

    JSObject* readObject()
    {
        JSObject* object = readValue().getObject();
        return object ? object : fail();
    }

    JSObject* readCallableOrNull()
    {
        JSValue value = readValue();
        if (value.isUndefined())
            return nullptr;
        return value.isCallable() ? asObject(value) : fail();
    }

    JSCell* readWeakKey()
    {
        JSValue key = readValue();
        return canBeHeldWeakly(key) ? key.asCell() : fail();
    }

    // Empty after a failure.
    Identifier readKey()
    {
        JSCell* cell = readCell();
        if (cell && cell->isString())
            return asString(cell)->toIdentifier(globalObject);
        if (cell && cell->isSymbol())
            return Identifier::fromUid(asSymbol(cell)->privateName());
        fail();
        return Identifiers::emptyIdentifier();
    }

    Identifier readPropertyKey()
    {
        Identifier key = readKey();
        if (parseIndex(key) || isHiddenVariable(key.impl()) || key == Identifiers::polyProtoPrivateName())
            fail();
        return key;
    }

    JSValue requireModule(unsigned id)
    {
        return DeclaredModuleLoad::requireNamedAtRunTime(globalObject, static_cast<InternalModuleRegistry::Field>(id), ErrorCode::MODULE_NOT_FOUND);
    }

    void loadModule()
    {
        unsigned id = readBounded(BUN_INTERNAL_MODULE_COUNT);
        bool hasThrownInBuilder = readBool();
        if (!hasFailed())
            requireModule(id);
        if (hasThrownInBuilder)
            (void)m_scope->tryClearException();
    }

    // MARK: Names

    JSValue ownProperty(JSObject* object, const Identifier& key, unsigned& attributes)
    {
        if (JSValue value = object->getDirect(vm, key, attributes); value && !(attributes & PropertyAttribute::CustomAccessorOrValue))
            return value;
        PropertySlot slot(object, PropertySlot::InternalMethodType::GetOwnProperty);
        if (bool isFound = object->methodTable()->getOwnPropertySlot(object, globalObject, key, slot); hasFailed() || !isFound)
            return {};
        if (!(slot.attributes() & PropertyAttribute::CustomAccessorOrValue))
            return object->getDirect(vm, key, attributes);
        attributes = 0;
        return slot.getValue(globalObject, key);
    }

    template<typename Environment> static JSValue variable(Environment* environment, const Identifier& key)
    {
        auto entry = environment->symbolTable()->get(key.impl());
        return entry.isNull() ? JSValue() : environment->variableAt(entry.scopeOffset()).get();
    }

    __attribute__((minsize)) JSValue followEdge(Edge edge, String& description, bool& isHidden)
    {
        isHidden = edge != Edge::Module && isHiddenEdge(edge, nullptr, 0);
        switch (edge) {
        case Edge::Intrinsic:
            return intrinsic(globalObject, readBounded(numberOfIntrinsics()));
        case Edge::LinkTimeConstant:
            return linkTimeConstant(globalObject, readBounded(numberOfLinkTimeConstants));
        case Edge::Module: {
            unsigned id = readBounded(BUN_INTERNAL_MODULE_COUNT);
            isHidden = isHiddenEdge(edge, nullptr, id);
            return hasFailed() ? JSValue() : requireModule(id);
        }
        case Edge::Binding: {
            unsigned id = readBounded(JS2Native::numberOfNativeBindings());
            return hasFailed() ? JSValue() : JS2Native::nativeBinding(globalObject, id);
        }
        default:
            break;
        }

        JSObject* parent = read<JSObject>();
        if (!parent)
            return {};
        isHidden |= m_hiddenCells.contains(m_lastIndex);
        auto recordKey = [&](Identifier&& key) {
            description = key.string();
            isHidden |= key.isPrivateName();
            return WTF::move(key);
        };
        switch (edge) {
        case Edge::Property:
        case Edge::Getter:
        case Edge::Setter: {
            Identifier key = recordKey(readPropertyKey());
            unsigned attributes = 0;
            JSValue value = hasFailed() ? JSValue() : ownProperty(parent, key, attributes);
            if (!value || (attributes & PropertyAttribute::CustomAccessorOrValue) || !!(attributes & PropertyAttribute::Accessor) == (edge == Edge::Property))
                return {};
            if (edge == Edge::Property)
                return value;
            auto* accessor = uncheckedDowncast<GetterSetter>(value.asCell());
            return edge == Edge::Getter ? accessor->getter() : accessor->setter();
        }
        case Edge::CustomGetter:
        case Edge::CustomSetter: {
            Identifier key = recordKey(readPropertyKey());
            PropertyDescriptor descriptor;
            if (hasFailed() || !parent->getOwnPropertyDescriptor(globalObject, key, descriptor) || hasFailed() || !descriptor.isAccessorDescriptor())
                return {};
            return edge == Edge::CustomGetter ? descriptor.getter() : descriptor.setter();
        }
        case Edge::Variable: {
            Identifier key = recordKey(readKey());
            if (auto* environment = dynamicDowncast<JSLexicalEnvironment>(parent))
                return variable(environment, key);
            auto* segmented = dynamicDowncast<JSSegmentedVariableObject>(parent);
            return segmented ? variable(segmented, key) : JSValue();
        }
        case Edge::WeakMapValue: {
            JSCell* key = readCell();
            auto* map = dynamicDowncast<JSWeakMap>(parent);
            return key && map ? map->get(key) : JSValue();
        }
        default:
            break;
        }

        unsigned number = readUInt32();
        switch (edge) {
        case Edge::Prototype:
            return parent->getPrototypeDirect();
        case Edge::SymbolKey: {
            JSValue found;
            parent->structure()->forEachProperty(vm, [&](const auto& entry) {
                if (entry.key()->isSymbol() && !number--)
                    found = Symbol::create(vm, static_cast<SymbolImpl&>(*entry.key()));
                return !found;
            });
            return found;
        }
        case Edge::Index:
            return number <= MAX_ARRAY_INDEX ? parent->getDirectIndex(globalObject, number) : JSValue();
        case Edge::FunctionScope: {
            auto* function = dynamicDowncast<JSFunction>(parent);
            if (!function || function->isHostFunction())
                return {};
            if (accessesVariableInternalFields(function))
                m_lockedScopes.add(function->scope());
            return function->scope();
        }
        case Edge::NextScope: {
            auto* scope = dynamicDowncast<JSScope>(parent);
            if (!scope || !scope->next())
                return {};
            if (m_lockedScopes.contains(scope))
                m_lockedScopes.add(scope->next());
            return scope->next();
        }
        case Edge::Inner: {
            Vector<JSValue> values;
            innerValues(globalObject, parent, values);
            return number < values.size() ? values[number] : JSValue();
        }
        default:
            return {};
        }
    }

    JSCell* resolveName()
    {
        auto edge = static_cast<Edge>(readBounded(256));
        auto type = static_cast<JSC::JSType>(readBounded(256));
        String description;
        bool isHidden;
        JSValue value = followEdge(edge, description, isHidden);
        if (!hasFailed() && value && value.isCell() && value.asCell()->type() == type) {
            if (isHidden)
                m_hiddenCells.add(m_cells.size(), trustsCallers(edge, value.asCell()));
            return value.asCell();
        }
        return fail(makeString("it uses a built-in value that this process does not have ("_s, description.isNull() ? "anonymous"_s : description, "). Are the options the same as when it was built?"_s));
    }

    // MARK: Code

    SourceCode readSource()
    {
        String text = readText();
        String url = readText();
        String origin = readText();
        constexpr uint64_t limit = std::numeric_limits<int32_t>::max();
        int line = readBounded(limit - text.length());
        int column = readBounded(limit - text.length());
        bool isCompiledFunction = readBool();
        return SourceCode(createSourceProvider(text, url, origin, TextPosition(OrdinalNumber::fromZeroBasedInt(line), OrdinalNumber::fromZeroBasedInt(column)), isCompiledFunction));
    }

    JSCell* addCode(Code code)
    {
        if (!code.executable)
            return fail();
        m_code.set(code.executable, code);
        return code.executable;
    }

    // Null unless the cell came from addCode().
    Code* readCode()
    {
        JSCell* cell = readCell();
        auto it = cell ? m_code.find(cell) : m_code.end();
        return it == m_code.end() ? fail() : &it->value;
    }

    JSCell* createProgram()
    {
        SourceCode source = readSource();
        bool isTaintedByWithScope = readBool();
        uint64_t checksum = readNumber();
        auto bytecode = readBytes(readNumber());
        Code code { ProgramExecutable::create(globalObject, source) };
        if (isTaintedByWithScope)
            code.executable->setTaintedByWithScope();
        auto mode = globalObject->defaultCodeGenerationMode();
        if (!bytecode.empty() && checksum == bytecodeChecksum(bytecode, source.view())) {
            SourceCodeKey key(source, {}, SourceCodeType::ProgramType, code.executable->lexicallyScopedFeatures(), JSParserScriptMode::Classic, DerivedContextType::None, EvalContextType::None, false, mode, std::nullopt);
            code.codeBlock = decodeCodeBlock<UnlinkedProgramCodeBlock>(vm, key, NodeVM::createOwnedCachedBytecode(bytecode));
            m_keptAlive.appendWithCrashOnOverflow(code.codeBlock);
        }
        numberOfCodeCaches += !bytecode.empty();
        return addCode(code);
    }

    JSCell* createInnerCode()
    {
        Code* outer = readCode();
        if (!outer || !generateCode(globalObject, *outer))
            return fail();
        m_keptAlive.appendWithCrashOnOverflow(outer->codeBlock);
        unsigned index = readBounded(numberOfInnerFunctions(*outer));
        unsigned start = readUInt32();
        if (hasFailed())
            return nullptr;
        Code inner = linkInnerFunction(globalObject, *outer, innerFunction(*outer, index));
        return static_cast<unsigned>(inner.executable->source().startOffset()) == start ? addCode(inner) : fail();
    }

    JSCell* createExecutable()
    {
        Code* code = readCode();
        if (!code || !code->isFunction() || isGeneratorOrAsyncFunctionBodyParseMode(code->function()->parseMode()))
            return fail();
        auto* model = code->function();
        bool isTopLevel = model->topLevelExecutable() == model;
        if (isTopLevel && model->isBuiltinFunction())
            return fail();
        auto* executable = isTopLevel ? model : FunctionExecutable::create(vm, model->topLevelExecutable(), model->source(), model->unlinkedExecutable(), NoIntrinsic, model->isInsideOrdinaryFunction());
        m_executables.add(executable, Executable { code->arrowVariables });
        return executable;
    }

    // Linked code remembers where the variables are in the scopes of the first function that runs it.
    static bool haveSameLayout(JSScope* a, JSScope* b)
    {
        for (; a != b; a = a->next(), b = b->next()) {
            if (!a || !b || a->type() != b->type())
                return false;
            if (a->type() == LexicalEnvironmentType ? uncheckedDowncast<JSLexicalEnvironment>(a)->symbolTable() != uncheckedDowncast<JSLexicalEnvironment>(b)->symbolTable() : a->type() != WithScopeType && a->type() != StrictEvalActivationType)
                return false;
        }
        return true;
    }

    JSCell* createFunction()
    {
        auto* executable = read<FunctionExecutable>();
        auto* scope = read<JSScope>();
        auto known = hasFailed() ? m_executables.end() : m_executables.find(executable);
        if (known == m_executables.end())
            return fail();
        if (!known->value.firstScope) {
            known->value.firstScope = scope;
            bool isBuiltin = isInBuiltinCode(executable);
            for (auto* next = scope; next; next = next->next()) {
                auto* table = next->type() == LexicalEnvironmentType ? uncheckedDowncast<JSLexicalEnvironment>(next)->symbolTable() : nullptr;
                // Its properties could shadow a private global.
                bool isDynamic = table ? table->usesSloppyEval() : next->type() == WithScopeType || next->type() == StrictEvalActivationType;
                if (isBuiltin ? isDynamic : table && !m_tables.contains(table))
                    return fail();
            }
            if (isInAsyncHooksModule(executable)) {
                auto* owner = findAsyncContextScope(globalObject, scope);
                if (!owner || m_tables.contains(owner->symbolTable()))
                    return fail("a function of node:async_hooks lacks the async context of its module"_s);
            }
        }
        if (!haveSameLayout(known->value.firstScope, scope))
            return fail();
        JSFunction* function;
        auto mode = executable->parseMode();
        if (isAsyncGeneratorWrapperParseMode(mode))
            function = JSAsyncGeneratorFunction::create(vm, globalObject, executable, scope);
        else if (isGeneratorWrapperParseMode(mode))
            function = JSGeneratorFunction::create(vm, globalObject, executable, scope);
        else if (isAsyncFunctionWrapperParseMode(mode))
            function = JSAsyncFunction::create(vm, globalObject, executable, scope);
        else
            function = JSFunction::create(vm, globalObject, executable, scope);
        m_functions.append({ function, known->value.arrowVariables });
        return function;
    }

    // Built-in code trusts what these hold, such as `$asyncContext` and `$internalModuleRegistry`.
    bool isPrivateGlobalConstant(const Identifier& key)
    {
        unsigned attributes = 0;
        return key.isPrivateName() && (globalObject->symbolTable()->contains(key.impl()) || (globalObject->getDirect(vm, key, attributes) && (attributes & PropertyAttribute::ReadOnly)));
    }

    JSCell* createSymbolTable()
    {
        auto type = static_cast<SymbolTable::ScopeType>(readBounded(SymbolTable::FunctionNameScope + 1));
        unsigned flags = readBounded(4);
        unsigned size = readCount();
        if (type == SymbolTable::GlobalLexicalScope || ((flags & nestedLexicalScopeFlag) && type != SymbolTable::LexicalScope) || size >= (1 << 24))
            return fail();
        auto* table = SymbolTable::create(vm);
        table->setScopeType(type);
        table->setUsesSloppyEval(flags & usesSloppyEvalFlag);
        if (flags & nestedLexicalScopeFlag)
            table->markIsNestedLexicalScope();
        if (size)
            table->didUseScopeOffset(ScopeOffset(size - 1));
        unsigned nextOffset = 0;
        for (unsigned count = readCount(); count-- && !hasFailed();) {
            Identifier key = readKey();
            unsigned offset = readBounded(size);
            unsigned attributes = readAttributes();
            if (hasFailed() || table->contains(key.impl()) || isPrivateGlobalConstant(key) || offset < nextOffset)
                return fail();
            nextOffset = offset + 1;
            table->add(key.impl(), SymbolTableEntry(VarOffset(ScopeOffset(offset)), attributes));
        }
        // A direct eval compiles against these.
        for (unsigned count = readCount(); count-- && !hasFailed();) {
            Identifier key = readKey();
            PrivateNameEntry entry(readBounded(16));
            if (hasFailed() || key.isSymbol() || table->hasPrivateName(key.impl()) || !table->contains(key.impl()))
                return fail();
            auto hasBrandAtOffset = [&](const Identifier& brand, unsigned offset) { auto it = table->get(brand.impl()); return !it.isNull() && it.scopeOffset().offset() == offset; };
            if (!entry.isField() && !(hasBrandAtOffset(Identifiers::privateClassBrandPrivateName(), PrivateNameEntry::privateClassBrandOffset) && hasBrandAtOffset(Identifiers::privateBrandPrivateName(), PrivateNameEntry::privateBrandOffset)))
                return fail();
            table->addPrivateName(key.impl(), entry);
        }
        m_tables.add(table);
        return table;
    }

    void setSlots(JSLexicalEnvironment* environment)
    {
        auto* table = environment->symbolTable();
        if (!m_tables.contains(table))
            return void(fail());
        for (unsigned i = 0, size = table->scopeSize(); i < size && !hasFailed(); ++i)
            environment->variableAt(ScopeOffset(i)).set(vm, environment, readValue(Allow::ScopeValue));
    }

    bool matchesSymbolTable(JSLexicalEnvironment* environment)
    {
        auto* table = environment->symbolTable();
        ConcurrentJSLocker locker(table->m_lock);
        for (auto it = table->begin(locker), end = table->end(locker); it != end; ++it) {
            JSValue value = environment->variableAt(it->value.scopeOffset()).get();
            bool isBrand = it->key == Identifiers::privateBrandPrivateName().impl();
            if (isPrivateSymbol(value) ? !isBrand && !table->hasPrivateName(it->key) : isBrand && value)
                return false;
        }
        if (!table->hasPrivateNames())
            return true;
        for (auto& [key, entry] : table->privateNames()) {
            JSValue value = environment->variableAt(table->get(locker, key.get()).scopeOffset()).get();
            if (entry.isField() ? !isPrivateSymbol(value) : !value || !value.isObject())
                return false;
        }
        return true;
    }

    void checkScopes()
    {
        for (auto* environment : m_scopes) {
            if (!matchesSymbolTable(environment))
                return void(fail());
        }
        for (auto [function, arrowVariables] : m_functions) {
            if (auto broken = findBrokenAssumption(function->jsExecutable(), arrowVariables, function->scope()); !broken.isNull())
                return void(fail(broken));
        }
        for (auto [environment, offset] : m_aliasedSlots) {
            JSValue value = environment->variableAt(ScopeOffset(offset)).get();
            if (!value || isPrivateSymbol(value))
                return void(fail());
        }
    }

    // MARK: New cells

    JSCell* createObject()
    {
        unsigned capacity = std::min(readUInt32(), JSFinalObject::maxInlineCapacity);
        JSValue prototype = readBool() ? readValue() : JSValue(globalObject->objectPrototype());
        if (prototype.isObject())
            return constructEmptyObject(globalObject, asObject(prototype), capacity);
        return prototype.isNull() ? constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure()) : fail();
    }

    JSCell* createArrayBuffer()
    {
        unsigned flags = readBounded(8);
        size_t maxByteLength = readBounded(MAX_ARRAY_BUFFER_SIZE + 1);
        auto bytes = readBytes(readNumber());
        bool isShared = flags & sharedFlag;
        if (hasFailed() || (isShared && (flags & detachedFlag)) || ((flags & resizableFlag) && maxByteLength < bytes.size()))
            return fail();
        RefPtr<ArrayBuffer> buffer;
        if (!(flags & resizableFlag))
            buffer = ArrayBuffer::tryCreateUninitialized(bytes.size(), 1);
        else
            buffer = isShared ? ArrayBuffer::tryCreateShared(vm, bytes.size(), 1, maxByteLength) : ArrayBuffer::tryCreate(bytes.size(), 1, maxByteLength);
        if (!buffer)
            return fail();
        memcpySpan(buffer->mutableSpan(), bytes);
        if (isShared && !buffer->isShared())
            buffer->makeShared();
        if (flags & detachedFlag)
            m_buffersToDetach.append(buffer);
        return JSArrayBuffer::create(vm, globalObject->arrayBufferStructure(buffer->sharingMode()), WTF::move(buffer));
    }

    Structure* viewStructure(TypedArrayType type, unsigned flags, bool isResizable)
    {
        if (type != TypeUint8 || !(flags & isBufferFlag))
            return globalObject->typedArrayStructure(type, isResizable);
        return isResizable ? globalObject->JSResizableOrGrowableSharedBufferSubclassStructure() : globalObject->JSBufferSubclassStructure();
    }

    __attribute__((minsize)) JSCell* createView()
    {
        auto type = typedArrayType(static_cast<JSC::JSType>(FirstTypedArrayType + readBounded(NumberOfTypedArrayTypes)));
        unsigned flags = readBounded(8);
        size_t length = readBounded(MAX_ARRAY_BUFFER_SIZE + 1);
        if (!(flags & ownsBytesFlag)) {
            size_t offset = readBounded(MAX_ARRAY_BUFFER_SIZE + 1);
            auto* buffer = dynamicDowncast<JSArrayBuffer>(readValue());
            if (!buffer || hasFailed() || offset % elementSize(type) || ((flags & tracksLengthFlag) && !buffer->isResizableOrGrowableShared()))
                return fail();
            Structure* structure = viewStructure(type, flags, buffer->isResizableOrGrowableShared());
            auto fixedLength = flags & tracksLengthFlag ? std::nullopt : std::optional { length };
            // These check the range.
            switch (type) {
#define CASE(name)   \
    case Type##name: \
        return JS##name##Array::create(globalObject, structure, buffer->impl(), offset, fixedLength);
                FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(CASE)
#undef CASE
            default:
                return JSDataView::create(globalObject, structure, buffer->impl(), offset, fixedLength);
            }
        }

        if (type == TypeDataView)
            return fail();
        auto bytes = readBytes(length * elementSize(type));
        if (hasFailed())
            return nullptr;
        Structure* structure = viewStructure(type, flags, false);
        JSArrayBufferView* view = nullptr;
        switch (type) {
#define CASE(name)                                                                    \
    case Type##name:                                                                  \
        view = JS##name##Array::createUninitialized(globalObject, structure, length); \
        break;
            FOR_EACH_TYPED_ARRAY_TYPE_EXCLUDING_DATA_VIEW(CASE)
#undef CASE
        default:
            break;
        }
        if (view && length)
            memcpy(view->vector(), bytes.data(), bytes.size());
        return view;
    }

    __attribute__((minsize)) JSCell* createBoundFunction()
    {
        unsigned count = readCount();
        JSObject* target = readCallableOrNull();
        JSValue boundThis = readValue();
        MarkedArgumentBuffer arguments;
        while (count-- && !hasFailed())
            arguments.appendWithCrashOnOverflow(readValue());
        double length = readDouble();
        auto* name = read<JSString>();
        if (!target || hasFailed() || !(length >= 0))
            return fail();
        return JSBoundFunction::create(vm, globalObject, target, boundThis, arguments, length, name, SourceTaintedOrigin::Untainted);
    }

    // The arguments beyond the parameters are ordinary properties.
    __attribute__((minsize)) JSCell* createScopedArguments()
    {
        auto* callee = dynamicDowncast<JSFunction>(readValue());
        auto* environment = read<JSLexicalEnvironment>();
        unsigned count = readCount();
        auto* aliases = callee && !hasFailed() && m_tables.contains(environment->symbolTable()) ? ScopedArgumentsTable::tryCreate(vm, count) : nullptr;
        if (!aliases)
            return fail();
        auto* table = environment->symbolTable();
        Vector<unsigned> unmapped;
        for (unsigned i = 0; i < count; ++i) {
            unsigned offset = readBounded(table->scopeSize() + 1);
            if (!offset--) {
                unmapped.append(i);
                continue;
            }
            aliases->trySet(vm, i, ScopeOffset(offset));
            m_aliasedSlots.append({ environment, offset });
            // A write through the object tells nobody.
            ConcurrentJSLocker locker(table->m_lock);
            for (auto it = table->begin(locker), end = table->end(locker); it != end; ++it) {
                if (it->value.scopeOffset().offset() != offset)
                    continue;
                if (it->key->isSymbol() || it->key->startsWith('#'))
                    return fail();
                it->value.prepareToWatch();
                if (auto* watchpoints = it->value.watchpointSet())
                    watchpoints->invalidate(vm, StringFireDetail("Aliased by arguments"));
            }
        }
        aliases->lock();
        auto* arguments = ScopedArguments::create(vm, globalObject->scopedArgumentsStructure(), callee, aliases, environment, count);
        for (unsigned i = 0; i < unmapped.size() && !hasFailed(); ++i)
            arguments->unmapArgument(globalObject, unmapped[i]);
        for (auto* key : { &Identifiers::lengthAtom(), &Identifiers::calleeAtom(), &Identifiers::iteratorSymbol() }) {
            if (!hasFailed())
                JSCell::deleteProperty(arguments, globalObject, *key);
        }
        return arguments;
    }

    __attribute__((minsize)) JSValue callNatives(ASCIILiteral table, JSObject* object)
    {
        Identifier kind = readPropertyKey();
        MarkedArgumentBuffer arguments;
        if (object)
            arguments.appendWithCrashOnOverflow(object);
        for (unsigned count = readCount(); count-- && !hasFailed();)
            arguments.appendWithCrashOnOverflow(readValue());
        if (auto* timer = object ? dynamicDowncast<Bindgen::Generated::JSTimeout>(object) : nullptr; timer && arguments.size() >= 5) {
            JSValue callback = arguments.at(1);
            if (JSValue context = arguments.at(4); !context.isUndefined())
                callback = AsyncContextFrame::create(vm, globalObject->AsyncContextFrameStructure(), callback, context);
            timer->m_callback.set(vm, timer, callback);
            timer->m_idleTimeout.set(vm, timer, arguments.at(2));
            timer->m_repeat.set(vm, timer, arguments.at(3));
            if (arguments.size() > 5) {
                auto* rest = JSCellButterfly::create(vm, CopyOnWriteArrayWithContiguous, arguments.size() - 5);
                for (unsigned i = 0; i < rest->length(); ++i)
                    rest->setIndex(vm, i, arguments.at(i + 5));
                timer->m_arguments.set(vm, timer, rest);
            }
        }
        JSValue functions = hasFailed() ? JSValue() : nativesExport(globalObject, table);
        if (!functions || !functions.isObject())
            return {};
        JSValue function = !hasFailed() ? asObject(functions)->getDirect(vm, kind) : JSValue();
        if (function)
            return JSC::call(globalObject, function, arguments, "not a function"_s);
        // Some are there to be reached.
        return object ? jsUndefined() : JSValue();
    }

    template<typename Iterator, typename Collection> JSCell* createIterator(Structure* structure)
    {
        auto* collection = dynamicDowncast<Collection>(readValue());
        auto kind = static_cast<IterationKind>(readBounded(3));
        return collection ? Iterator::create(vm, structure, collection, kind) : nullptr;
    }

    JSCell* createPromiseFunction()
    {
        auto kind = static_cast<PromiseFunctionKind>(readBounded(4));
        auto* promise = dynamicDowncast<JSPromise>(readValue());
        if (!promise)
            return fail();
        if (kind == PromiseFunctionKind::FirstResolve)
            return promise->createFirstResolveFunction(vm, globalObject);
        if (kind == PromiseFunctionKind::FirstReject)
            return promise->createFirstRejectFunction(vm, globalObject);
        auto [resolve, reject] = promise->createResolvingFunctions(vm, globalObject);
        auto* function = uncheckedDowncast<JSFunctionWithFields>(kind == PromiseFunctionKind::Resolve ? resolve : reject);
        function->setField(vm, JSFunctionWithFields::Field::ResolvingOther, jsNull());
        m_resolvingFunctions.add(function);
        return function;
    }

    __attribute__((minsize)) void checkPromises()
    {
        using Field = JSFunctionWithFields::Field;
        for (auto* function : m_resolvingFunctions) {
            auto* other = dynamicDowncast<JSFunctionWithFields>(function->getField(Field::ResolvingOther));
            if (!other)
                continue;
            JSValue promise = function->getField(Field::ResolvingPromise);
            if (other->getField(Field::ResolvingOther) != function || other->getField(Field::ResolvingPromise) != promise)
                return void(fail());
            if (function <= other && !m_promisesWithSettler.add(uncheckedDowncast<JSPromise>(promise)).isNewEntry)
                return void(fail());
        }
        for (auto* promise : m_promisesWithSettler) {
            if (promise->status() != JSPromise::Status::Pending || !m_newPromises.contains(promise))
                return void(fail());
            promise->setFlags(promise->flags() | JSPromise::isFirstResolvingFunctionCalledFlag);
        }
    }

    JSCell* create(Record record)
    {
        switch (record) {
        case Record::String:
            return jsString(vm, readText().releaseImpl());
        case Record::WellKnownSymbol: {
            auto* uid = BuiltinNames::singleton().lookUpWellKnownSymbol(readText());
            return uid ? Symbol::create(vm, *uid) : nullptr;
        }
        case Record::PrivateName: {
            auto* uid = vm.lookUpPrivateName(readText());
            return uid ? Symbol::create(vm, *uid) : nullptr;
        }
        case Record::RegisteredSymbol: {
            auto symbolForKey = readBool() ? SymbolRegistry::privateSymbolForKey : SymbolRegistry::symbolForKey;
            return Symbol::create(vm, symbolForKey(*readText().impl()));
        }
        case Record::Name:
            return resolveName();
        case Record::Symbol: {
            bool isPrivate = readBool();
            bool hasNoDescription = readBool();
            String description = readText();
            if (hasFailed())
                return nullptr;
            if (isPrivate)
                return Symbol::create(vm, PrivateSymbolImpl::create(*description.impl()));
            return hasNoDescription ? Symbol::create(vm) : Symbol::createWithDescription(vm, description);
        }
        case Record::BigInt: {
            bool sign = readBool();
            Vector<uint64_t> words(readCount());
            for (auto& word : words)
                word = readNumber();
            return JSBigInt::createFromWords(globalObject, words.span(), sign);
        }
        case Record::ProgramCode:
            return createProgram();
        case Record::EvalCode: {
            SourceCode source = readSource();
            LexicallyScopedFeatures features = readBool() ? StrictModeLexicallyScopedFeature : NoLexicallyScopedFeatures;
            if (readBool())
                features |= TaintedByWithScopeLexicallyScopedFeature;
            return addCode({ IndirectEvalExecutable::tryCreate(globalObject, source, features, DerivedContextType::None, false, EvalContextType::None) });
        }
        case Record::FunctionConstructorCode: {
            SourceCode source = readSource();
            JSObject* exception = nullptr;
            auto* unlinked = UnlinkedFunctionExecutable::fromGlobalCode(Identifier::fromString(vm, readText()), globalObject, source, NoLexicallyScopedFeatures, exception, FunctionExecutable::overrideLineNumberNotFound, std::nullopt);
            return unlinked ? addCode({ unlinked->link(vm, nullptr, source, globalObject) }) : nullptr;
        }
        case Record::BuiltinCode: {
            auto* function = read<JSFunction>();
            return function && !function->isHostFunction() && isInBuiltinCode(function->jsExecutable()) && !accessesVariableInternalFields(function) ? addCode({ function->jsExecutable()->topLevelExecutable() }) : nullptr;
        }
        case Record::InnerCode:
            return createInnerCode();
        case Record::Executable:
            return createExecutable();
        case Record::SymbolTable:
            return createSymbolTable();
        case Record::Scope: {
            auto* table = read<SymbolTable>();
            auto* next = read<JSScope>();
            if (hasFailed() || !m_tables.contains(table) || table->scopeSize() > m_rest.size())
                return nullptr;
            m_scopes.append(JSLexicalEnvironment::create(vm, globalObject, next, table, jsUndefined()));
            return m_scopes.last();
        }
        case Record::WithScope: {
            auto* object = readObject();
            auto* next = read<JSScope>();
            return hasFailed() ? nullptr : JSWithScope::create(vm, globalObject, next, object);
        }
        case Record::StrictEvalScope: {
            auto* next = read<JSScope>();
            return next ? StrictEvalActivation::create(vm, globalObject->strictEvalActivationStructure(), next) : nullptr;
        }
        case Record::Function:
            return createFunction();
        case Record::BoundFunction:
            return createBoundFunction();
        case Record::PromiseFunction:
            return createPromiseFunction();
        case Record::Object:
            return createObject();
        case Record::Array:
            return constructEmptyArray(globalObject, nullptr);
        case Record::Arguments: {
            auto* arguments = ClonedArguments::createEmpty(vm, globalObject, globalObject->clonedArgumentsStructure(), nullptr, 0, nullptr);
            if (arguments)
                JSCell::deleteProperty(arguments, globalObject, Identifiers::lengthAtom());
            return arguments;
        }
        case Record::Map:
            return JSMap::create(vm, globalObject->mapStructure());
        case Record::Set:
            return JSSet::create(vm, globalObject->setStructure());
        case Record::WeakMap:
            return JSWeakMap::create(vm, globalObject->weakMapStructure());
        case Record::WeakSet:
            return JSWeakSet::create(vm, globalObject->weakSetStructure());
        case Record::WeakRef: {
            JSValue target = readValue();
            if (!target.isUndefined() && !canBeHeldWeakly(target))
                return nullptr;
            auto* reference = JSWeakObjectRef::create(vm, globalObject->weakObjectRefStructure(), target.isCell() ? target.asCell() : constructEmptyObject(globalObject));
            // No collection has marked the new object, so it counts as dead.
            if (!target.isCell())
                reference->reconcileWeakReferencesAtGCEnd(vm, CollectionScope::Full);
            return reference;
        }
        case Record::FinalizationRegistry: {
            auto* callback = readCallableOrNull();
            return callback ? JSFinalizationRegistry::create(vm, globalObject->finalizationRegistryStructure(), callback) : nullptr;
        }
        case Record::Date:
            return DateInstance::create(vm, globalObject->dateStructure(), readDouble());
        case Record::RegExp: {
            String pattern = readText();
            auto flags = Yarr::parseFlags(readText());
            bool hasLegacyFeatures = readBool();
            auto* regExp = flags && !hasFailed() ? RegExp::create(vm, pattern, *flags) : nullptr;
            return regExp && regExp->isValid() ? RegExpObject::create(vm, globalObject->regExpStructure(), regExp, hasLegacyFeatures) : nullptr;
        }
        case Record::Error:
            return ErrorInstance::create(globalObject, nullptr, static_cast<ErrorType>(readBounded(NumberOfErrorType)), {}, nullptr, nullptr);
        case Record::Wrapper: {
            JSValue value = readValue();
            return value.isObject() || value.isUndefinedOrNull() ? nullptr : value.toObject(globalObject);
        }
        case Record::ArrayBuffer:
            return createArrayBuffer();
        case Record::View:
            return createView();
        case Record::Proxy: {
            auto* target = readObject();
            return target ? ProxyObject::create(globalObject, target, constructEmptyObject(vm, globalObject->nullPrototypeObjectStructure())) : nullptr;
        }
        case Record::Promise:
            return *m_newPromises.add(JSPromise::create(vm, globalObject->promiseStructure())).iterator;
        case Record::CompletedGenerator: {
            auto* generator = JSGenerator::create(vm, globalObject->generatorStructure(), completedGeneratorFrameSlots);
            generator->setState(static_cast<int32_t>(JSGenerator::State::Completed));
            return generator;
        }
        case Record::CompletedAsyncGenerator: {
            auto* generator = JSAsyncGenerator::create(vm, globalObject->asyncGeneratorStructure(), completedGeneratorFrameSlots);
            generator->setState(static_cast<int32_t>(JSAsyncGenerator::AsyncGeneratorState::Completed));
            return generator;
        }
        case Record::ArrayIterator: {
            auto* iterated = readObject();
            auto kind = static_cast<IterationKind>(readBounded(3));
            int64_t index = static_cast<int64_t>(readBounded(1ull << 53)) - 1;
            if (hasFailed())
                return nullptr;
            auto* iterator = JSArrayIterator::create(vm, globalObject->arrayIteratorStructure(), iterated, kind);
            iterator->setIndex(index);
            return iterator;
        }
        case Record::MapIterator:
            return createIterator<JSMapIterator, JSMap>(globalObject->mapIteratorStructure());
        case Record::SetIterator:
            return createIterator<JSSetIterator, JSSet>(globalObject->setIteratorStructure());
        case Record::StringIterator: {
            auto* string = read<JSString>();
            int32_t index = string ? static_cast<int32_t>(readBounded(string->length() + 2ull)) - 1 : 0;
            if (hasFailed())
                return nullptr;
            auto* iterator = JSStringIterator::create(vm, globalObject->stringIteratorStructure(), string);
            iterator->setIndex(index);
            return iterator;
        }
        case Record::AsyncContextFrame: {
            auto* callback = readCallableOrNull();
            JSValue context = readValue();
            return callback ? AsyncContextFrame::create(globalObject, callback, context) : nullptr;
        }
        case Record::ScopedArguments:
            return createScopedArguments();
        case Record::ProxyRevoke: {
            JSValue proxy = readValue();
            if (!proxy.isNull() && !(proxy.inherits<ProxyObject>() && m_revocableProxies.add(proxy.asCell()).isNewEntry))
                return nullptr;
            auto* revoke = JSFunctionWithFields::create(vm, globalObject, vm.proxyRevokeExecutable());
            revoke->setField(vm, JSFunctionWithFields::Field::RevocableProxy, proxy);
            return revoke;
        }
        case Record::Native: {
            JSValue created = callNatives("create"_s, nullptr);
            return created ? created.getObject() : nullptr;
        }
        case Record::Tuple:
            return InternalFieldTuple::create(vm, globalObject->internalFieldTupleStructure());
        default:
            return nullptr;
        }
    }

    // MARK: Operations

    // An exotic object has a say in what its properties can be.
    static bool isOrdinary(JSObject* object, const Identifier& key)
    {
        return key.isPrivateName() || object->methodTable()->defineOwnProperty == JSObject::info()->methodTable.defineOwnProperty;
    }

    void defineValue(JSObject* object)
    {
        Identifier key = readPropertyKey();
        unsigned attributes = readAttributes();
        bool isInitializer = key == Identifiers::instanceFieldInitializerPrivateName();
        JSValue value = readValue(isInitializer ? Allow::FieldInitializer : Allow::Nothing);
        if (hasFailed())
            return;
        // putDirect() ignores ReadOnly, and defineOwnProperty() does not expect an uninitialized variable.
        auto* scope = dynamicDowncast<JSSymbolTableObject>(object);
        if (object == globalObject ? isPrivateGlobalConstant(key) : scope && scope->symbolTable()->contains(key.impl()))
            return void(fail());
        auto* function = dynamicDowncast<JSFunction>(object);
        bool isNew = !isValidOffset(object->getDirectOffset(vm, key)) && object->isStructureExtensible() && object->staticPropertiesReified();
        if (isNew && (isOrdinary(object, key) || (function && isPropertyReified(function, key)))) {
            if (function && key == Identifiers::prototypeAtom() && function->rareData())
                function->rareData()->clear("Restored the prototype");
            object->putDirect(vm, key, value, attributes);
        } else if (key.isPrivateName())
            object->putDirect(vm, key, value, attributes);
        else
            object->methodTable()->defineOwnProperty(object, globalObject, key, PropertyDescriptor(value, attributes), false);
    }

    bool isPropertyReified(JSFunction* function, const Identifier& key)
    {
        auto* rareData = function->rareData();
        if (key == Identifiers::lengthAtom())
            return rareData && rareData->hasReifiedLength();
        if (key == Identifiers::nameAtom())
            return rareData && rareData->hasReifiedName();
        return true;
    }

    PropertyDescriptor readAccessor()
    {
        unsigned attributes = readAttributes() & ~static_cast<unsigned>(PropertyAttribute::ReadOnly);
        auto* getter = readCallableOrNull();
        auto* setter = readCallableOrNull();
        PropertyDescriptor descriptor;
        descriptor.setAccessorDescriptor(GetterSetter::create(vm, globalObject, getter, setter), attributes | PropertyAttribute::Accessor);
        return descriptor;
    }

    void defineIndex(JSObject* object, bool isAccessor)
    {
        unsigned index = readBounded(static_cast<uint64_t>(MAX_ARRAY_INDEX) + 1);
        PropertyDescriptor descriptor;
        if (isAccessor)
            descriptor = readAccessor();
        else {
            unsigned attributes = readAttributes();
            descriptor = PropertyDescriptor(readValue(), attributes);
        }
        if (!hasFailed())
            object->methodTable()->defineOwnProperty(object, globalObject, Identifier::from(vm, index), descriptor, false);
    }

    __attribute__((minsize)) void deleteIndexes(JSObject* object)
    {
        if (auto* array = dynamicDowncast<JSArray>(object)) {
            array->setLength(globalObject, 0);
            return;
        }
        PropertyNameArrayBuilder keys(vm, PropertyNameMode::Strings, PrivateSymbolMode::Exclude);
        JSObject::getOwnPropertyNames(object, globalObject, keys, DontEnumPropertiesMode::Include);
        for (auto& key : keys) {
            if (auto index = parseIndex(key); index && !hasFailed())
                object->methodTable()->deletePropertyByIndex(object, globalObject, *index);
        }
    }

    template<typename Environment> void setVariable(Environment* environment, const Identifier& key, JSValue value)
    {
        JSValue old = variable(environment, key);
        bool result;
        if (key.isSymbol() || key.string().startsWith('#') || isPrivateSymbol(old) || !symbolTablePutInvalidateWatchpointSet(environment, globalObject, key, value, false, true, result))
            fail();
    }

    __attribute__((minsize)) void addVariable(JSObject* object)
    {
        Identifier key = readPropertyKey();
        unsigned attributes = readAttributes();
        bool isLexical = object == globalObject->globalLexicalEnvironment();
        JSValue value = readValue(isLexical ? Allow::ScopeValue : Allow::Nothing);
        if (hasFailed() || key.isSymbol() || isPrivateSymbol(value) || (!isLexical && object != globalObject))
            return void(fail());
        auto* environment = uncheckedDowncast<JSSegmentedVariableObject>(object);
        if (environment->symbolTable()->contains(key.impl()))
            return void(fail());
        if (!isLexical)
            JSCell::deleteProperty(object, globalObject, key);
        ScopeOffset offset = environment->addVariables(1, value);
        SymbolTableEntry entry(VarOffset(offset), attributes);
        entry.prepareToWatch();
        if (auto* watchpoints = entry.watchpointSet())
            watchpoints->invalidate(vm, StringFireDetail("Restored a global variable"));
        environment->symbolTable()->add(key.impl(), WTF::move(entry));
        if (isLexical)
            globalObject->bumpGlobalLexicalBindingEpoch(vm);
    }

    void addEntry(JSObject* object)
    {
        bool isWeak = object->type() == JSWeakMapType || object->type() == JSWeakSetType;
        JSValue key = isWeak ? JSValue(readWeakKey()) : readValue();
        JSValue value = readValue();
        if (hasFailed())
            return;
        // JSMap::set() and JSSet::add() are inlined, and large.
        EncodedJSValue encodedKey = JSValue::encode(key);
        if (auto* map = dynamicDowncast<JSMap>(object))
            JSC__JSMap__set(map, globalObject, encodedKey, JSValue::encode(value));
        else if (auto* set = dynamicDowncast<JSSet>(object))
            JSC__JSSet__addAll(set, globalObject, { &encodedKey, 1 });
        else if (auto* weakMap = dynamicDowncast<JSWeakMap>(object))
            weakMap->set(vm, key.asCell(), value);
        else if (auto* weakSet = dynamicDowncast<JSWeakSet>(object))
            weakSet->add(vm, key.asCell());
        else
            fail();
    }

    __attribute__((minsize)) void addListener(JSObject* object)
    {
        Identifier type = readKey();
        auto* function = readObject();
        uint8_t flags = readBounded(256);
        JSValue signal = readValue();
        if (hasFailed() || !hasListeners(object))
            return void(fail());
        auto* emitter = dynamicDowncast<WebCore::JSEventEmitter>(object);
        if (!emitter)
            return Bindgen::Generated::JSEventTarget::addListenerFromSnapshot(globalObject, object, jsString(vm, type.impl()), function, flags, signal);
        emitter->wrapped().addListener(type, WebCore::JSEventListener::create(*function, *object, globalObject->world()), flags & onceFlag, flags & prependFlag);
        vm.writeBarrier(object, function);
    }

    void callNativeSetter(JSObject* function)
    {
        JSValue thisValue = readValue();
        MarkedArgumentBuffer arguments;
        for (unsigned count = readCount(); count-- && !hasFailed();)
            arguments.appendWithCrashOnOverflow(readValue());
        if (hasFailed() || !isNativeSetter(function) || arguments.size() < uncheckedDowncast<NativeExecutable>(uncheckedDowncast<JSFunction>(function)->executable())->length())
            return void(fail());
        JSC::call(globalObject, function, getCallData(function), thisValue, arguments);
    }

    void setGlobalObjectPrototype(JSValue prototype)
    {
        for (JSValue link = prototype; link.isObject(); link = asObject(link)->getPrototypeDirect()) {
            if (link == globalObject || link == globalObject->globalThis())
                return void(fail());
        }
        globalObject->resetPrototype(vm, prototype);
    }

    __attribute__((minsize)) void setTemplateObjects(JSCell* cell)
    {
        ScriptExecutable::TemplateObjectMap* map = nullptr;
        if (auto* program = dynamicDowncast<ProgramExecutable>(cell))
            map = &program->ensureTemplateObjectMap(vm);
        else if (auto* eval = dynamicDowncast<EvalExecutable>(cell))
            map = &eval->ensureTemplateObjectMap(vm);
        else if (auto* function = dynamicDowncast<FunctionExecutable>(cell); function && !function->isBuiltinFunction())
            map = &function->ensureTemplateObjectMap(vm);
        for (Operation operation; (operation = static_cast<Operation>(readBounded(256))) != Operation::End;) {
            uint64_t offset = readUInt32();
            auto* array = dynamicDowncast<JSArray>(readValue());
            if (operation != Operation::TemplateObject || !map || !offset || !array)
                return void(fail());
            Locker locker { cell->cellLock() };
            map->add(offset, WriteBarrier<JSArray>()).iterator->value.set(vm, cell, array);
        }
    }

    template<typename T, typename Functor> void withDowncast(JSObject* object, const Functor& functor)
    {
        if (auto* typed = dynamicDowncast<T>(object); typed && !hasFailed())
            functor(typed);
        else
            fail();
    }

    void applyOperations()
    {
        JSCell* cell = readCell();
        if (!cell)
            return;
        if (!cell->isObject())
            return setTemplateObjects(cell);
        JSObject* object = asObject(cell);
        while (!hasFailed()) {
            auto operation = static_cast<Operation>(readBounded(256));
            if (operation == Operation::End)
                return;
            bool setsVariables = operation == Operation::SetSlots || operation == Operation::SetVariable || operation == Operation::AddVariable;
            if (setsVariables != (m_phase == Phase::Variables))
                return void(fail());
            // A sloppy eval() adds properties to a scope. Anything else could change a variable behind the checks, or hand the scope to JavaScript.
            if (!setsVariables && operation != Operation::DefineValue && object->inherits<JSScope>() && object != globalObject)
                return void(fail());
            apply(operation, object);
        }
    }

    void apply(Operation operation, JSObject* object)
    {
        switch (operation) {
        case Operation::SetPrototype: {
            JSValue prototype = readValue();
            if (hasFailed() || !(prototype.isObject() || prototype.isNull()))
                fail();
            else if (object == globalObject)
                setGlobalObjectPrototype(prototype);
            else if (!JSObject::setPrototype(object, globalObject, prototype, false))
                fail();
            return;
        }
        case Operation::DefineValue:
            return defineValue(object);
        case Operation::DefineAccessor: {
            Identifier key = readPropertyKey();
            auto descriptor = readAccessor();
            if (key.isPrivateName())
                fail();
            if (!hasFailed())
                object->methodTable()->defineOwnProperty(object, globalObject, key, descriptor, false);
            return;
        }
        case Operation::Put: {
            Identifier key = readPropertyKey();
            JSValue value = readValue();
            PutPropertySlot slot(object);
            if (!hasFailed())
                object->methodTable()->put(object, globalObject, key, value, slot);
            return;
        }
        case Operation::Delete: {
            Identifier key = readPropertyKey();
            if (!hasFailed())
                JSCell::deleteProperty(object, globalObject, key);
            return;
        }
        case Operation::DefineIndexValue:
        case Operation::DefineIndexAccessor:
            return defineIndex(object, operation == Operation::DefineIndexAccessor);
        case Operation::AppendElements:
            return withDowncast<JSArray>(object, [&](auto* array) {
                for (unsigned count = readCount(); count-- && !hasFailed() && array->length() <= MAX_ARRAY_INDEX;)
                    array->putDirectIndex(globalObject, array->length(), readValue());
            });
        case Operation::DeleteIndexes:
            return deleteIndexes(object);
        case Operation::SetLength: {
            unsigned length = readUInt32();
            return withDowncast<JSArray>(object, [&](auto* array) { array->setLength(globalObject, length); });
        }
        case Operation::FreezeLength:
            return withDowncast<JSArray>(object, [&](auto* array) {
                PropertyDescriptor descriptor;
                descriptor.setWritable(false);
                JSArray::defineOwnProperty(array, globalObject, Identifiers::lengthAtom(), descriptor, false);
            });
        case Operation::AddBrand: {
            auto* brand = read<Symbol>();
            if (!hasFailed() && brand->uid().isPrivate() && object->isStructureExtensible())
                object->setPrivateBrand(globalObject, brand);
            else
                fail();
            return;
        }
        case Operation::PreventExtensions:
            object->methodTable()->preventExtensions(object, globalObject);
            return;
        case Operation::SetSlots:
            return withDowncast<JSLexicalEnvironment>(object, [&](auto* environment) { setSlots(environment); });
        case Operation::SetVariable: {
            Identifier key = readKey();
            JSValue value = readValue();
            if (auto* environment = dynamicDowncast<JSLexicalEnvironment>(object); environment && !hasFailed()) {
                if (m_lockedScopes.contains(environment) || !canReplaceBuiltinVariable(variable(environment, key), value))
                    return void(fail(makeString("it cannot change the variable \""_s, key.string(), "\" of a built-in module"_s)));
                return setVariable(environment, key, value);
            }
            return withDowncast<JSSegmentedVariableObject>(object, [&](auto* segmented) { setVariable(segmented, key, value); });
        }
        case Operation::AddVariable:
            return addVariable(object);
        case Operation::Clear:
            if (auto* map = dynamicDowncast<JSMap>(object))
                return map->clear(globalObject);
            return withDowncast<JSSet>(object, [&](auto* set) { set->clear(globalObject); });
        case Operation::AddEntry:
            return addEntry(object);
        case Operation::RemoveEntry: {
            JSCell* key = readWeakKey();
            if (auto* map = dynamicDowncast<JSWeakMap>(object); map && key)
                return void(map->remove(key));
            return withDowncast<JSWeakSet>(object, [&](auto* set) { set->remove(key); });
        }
        case Operation::SetLastIndex: {
            JSValue lastIndex = readValue();
            bool isWritable = readBool();
            return withDowncast<RegExpObject>(object, [&](auto* regExp) {
                regExp->setLastIndex(globalObject, lastIndex, false);
                if (!isWritable)
                    regExp->setLastIndexIsNotWritable();
            });
        }
        case Operation::SetTime: {
            double time = readDouble();
            return withDowncast<DateInstance>(object, [&](auto* date) { date->setInternalNumber(time); });
        }
        case Operation::SetBytes: {
            auto bytes = readBytes(readNumber());
            return withDowncast<JSArrayBuffer>(object, [&](auto* buffer) {
                if (buffer->impl()->byteLength() == bytes.size())
                    memcpySpan(buffer->impl()->mutableSpan(), bytes);
                else
                    fail();
            });
        }
        case Operation::Settle: {
            auto status = static_cast<JSPromise::Status>(readBounded(3));
            JSValue result = readValue();
            return withDowncast<JSPromise>(object, [&](auto* promise) {
                if (promise->status() != JSPromise::Status::Pending)
                    return;
                if (status == JSPromise::Status::Fulfilled)
                    promise->fulfill(vm, result);
                else
                    promise->rejectAsHandled(vm, result);
            });
        }
        case Operation::SetPromiseFlags: {
            constexpr uint16_t mask = JSPromise::isHandledFlag | JSPromise::isFirstResolvingFunctionCalledFlag;
            uint16_t flags = readBounded(256) & mask;
            return withDowncast<JSPromise>(object, [&](auto* promise) {
                // One that has settled cannot settle again.
                if (promise->status() != JSPromise::Status::Pending)
                    flags |= JSPromise::isFirstResolvingFunctionCalledFlag;
                promise->setFlags((promise->flags() & ~mask) | flags);
            });
        }
        case Operation::AddReaction: {
            JSValue onFulfilled = readValue();
            JSValue onRejected = readValue();
            JSValue result = readValue();
            if (!result.isObject() && !(result.isUndefined() && (onFulfilled.isCallable() || onRejected.isCallable())))
                fail();
            if (auto* derived = dynamicDowncast<JSPromise>(result); derived && !m_promisesWithSettler.add(derived).isNewEntry)
                fail();
            return withDowncast<JSPromise>(object, [&](auto* promise) { promise->performPromiseThen(vm, globalObject, onFulfilled, onRejected, result); });
        }
        case Operation::SetOtherResolvingFunction: {
            JSValue other = readValue();
            auto isResolving = [&](JSValue value) { auto* function = dynamicDowncast<JSFunctionWithFields>(value); return function && m_resolvingFunctions.contains(function); };
            if (!isResolving(object) || !(other.isNull() || isResolving(other)))
                fail();
            return withDowncast<JSFunctionWithFields>(object, [&](auto* function) { function->setField(vm, JSFunctionWithFields::Field::ResolvingOther, other); });
        }
        case Operation::SetField: {
            unsigned index = readBounded(InternalFieldTuple::numberOfInternalFields);
            JSValue value = readValue();
            if (auto* module = dynamicDowncast<JSCommonJSModule>(object); module && !hasFailed()) {
                if (index)
                    module->ignoreESModuleAnnotation = true;
                else
                    module->m_exportsAtLoad.set(vm, module, value);
                return;
            }
            return withDowncast<InternalFieldTuple>(object, [&](auto* tuple) { tuple->putInternalField(vm, index, value); });
        }
        case Operation::Register: {
            JSCell* target = readWeakKey();
            JSValue held = readValue();
            JSValue token = readValue();
            if (!token.isUndefined() && !canBeHeldWeakly(token))
                fail();
            return withDowncast<JSFinalizationRegistry>(object, [&](auto* registry) { registry->registerTarget(vm, target, held, token); });
        }
        case Operation::AddListener:
            return addListener(object);
        case Operation::Call:
            return callNativeSetter(object);
        case Operation::SetHandler: {
            JSValue handler = readValue();
            if (!handler.isObject() && !(handler.isNull() && !m_revocableProxies.contains(object)))
                fail();
            return withDowncast<ProxyObject>(object, [&](auto* proxy) { proxy->internalField(ProxyObject::Field::Handler).set(vm, proxy, handler); });
        }
        case Operation::Advance: {
            unsigned count = readUInt32();
            auto advance = [&](auto* iterator) {
                JSValue unused;
                while (count-- && !hasFailed() && iterator->next(globalObject, unused)) {
                }
            };
            if (auto* iterator = dynamicDowncast<JSMapIterator>(object))
                return advance(iterator);
            return withDowncast<JSSetIterator>(object, advance);
        }
        case Operation::Finish:
            callNatives("finish"_s, object);
            return;
        case Operation::SetMaxListeners: {
            unsigned count = readUInt32();
            return withDowncast<WebCore::JSEventEmitter>(object, [&](auto* emitter) { emitter->wrapped().setMaxListeners(count); });
        }
        case Operation::ReifiedNames: {
            unsigned flags = readBounded(16);
            return withDowncast<JSFunction>(object, [&](auto* function) {
                auto* rareData = function->ensureRareData(vm);
                if (flags & reifiedLengthFlag)
                    rareData->setHasReifiedLength();
                if (flags & reifiedNameFlag)
                    rareData->setHasReifiedName();
                // Whoever finds these unset takes the values from the text and not from the properties.
                if (flags & modifiedLengthFlag)
                    rareData->setHasModifiedLengthForBoundOrNonHostFunction();
                if (flags & modifiedNameFlag)
                    rareData->setHasModifiedNameForBoundOrNonHostFunction();
            });
        }
        default:
            fail();
        }
    }

    struct Executable {
        uint8_t arrowVariables;
        JSScope* firstScope { nullptr };
    };

    Zig::GlobalObject* globalObject;
    VM& vm;
    std::span<const uint8_t> m_rest;
    String m_error;
    enum class Phase : uint8_t { Cells,
        Variables,
        Operations } m_phase { Phase::Cells };
    TopExceptionScope* m_scope { nullptr };
    MarkedArgumentBuffer m_cells;
    MarkedArgumentBuffer m_keptAlive;
    HashMap<JSCell*, Code> m_code;
    HashMap<FunctionExecutable*, Executable> m_executables;
    // By index, with whether the cell trusts its callers.
    HashMap<unsigned, bool, DefaultHash<unsigned>, WTF::UnsignedWithZeroKeyHashTraits<unsigned>> m_hiddenCells;
    unsigned m_lastIndex { 0 };
    HashSet<JSScope*> m_lockedScopes;
    HashSet<JSCell*> m_revocableProxies;
    // What settles one of these does not look whether something else has.
    HashSet<JSPromise*> m_promisesWithSettler;
    HashSet<JSPromise*> m_newPromises;
    HashSet<JSFunctionWithFields*> m_resolvingFunctions;
    HashSet<SymbolTable*> m_tables;
    Vector<JSLexicalEnvironment*> m_scopes;
    Vector<std::pair<JSLexicalEnvironment*, unsigned>> m_aliasedSlots;
    Vector<std::pair<JSFunction*, uint8_t>> m_functions;

public:
    Vector<RefPtr<ArrayBuffer>> m_buffersToDetach;
    unsigned numberOfCodeCaches { 0 };
};

String read(Zig::GlobalObject* globalObject, std::span<const uint8_t> bytes, unsigned& numberOfCodeCaches)
{
    VM& vm = globalObject->vm();
    DeferGC deferGC(vm);
    SetForScope isReading(g_isReading, true);
    Reader reader(globalObject, bytes);
    String error = reader.run();
    numberOfCodeCaches = reader.numberOfCodeCaches;
    for (auto& buffer : reader.m_buffersToDetach)
        buffer->detach(vm);
    return error;
}

} // namespace Bun::StartupSnapshot
