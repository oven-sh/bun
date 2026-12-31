// Builds the scope manager's objects for JavaScript lint plugins from the arrays written by src/lint/js_plugin/scopes.rs.
// One call per file.
//
// The objects are what `eslint-scope` or `@typescript-eslint/scope-manager` make: plain objects with own data properties in
// the same order. src/lint/js_plugin/worker/scope.js has the classes with their methods. Which property goes where is here.

#include "root.h"

#include "LintHost.h"
#include <JavaScriptCore/CustomGetterSetter.h>
#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSCInlines.h>
#include <JavaScriptCore/JSGenericTypedArrayViewInlines.h>
#include <JavaScriptCore/JSMapInlines.h>
#include <JavaScriptCore/JSTypedArrays.h>
#include <JavaScriptCore/JSWeakMapInlines.h>
#include <JavaScriptCore/ObjectInitializationScope.h>

namespace Bun {
using namespace JSC;

// LintNodes.cpp
JSArray* tryCreateFilledLintArray(VM&, JSGlobalObject*, unsigned length);

namespace {

constexpr uint32_t none = UINT32_MAX;

// What goes into a property. `fieldNames` has the same order.
enum class Field : uint8_t {
    // The value that the template has.
    Copy,
    // The index in the message, from 1.
    Id,
    // Of a scope.
    Set,
    Taints,
    Block,
    Through,
    Variables,
    References,
    VariableScope,
    Upper,
    IsStrict,
    ThisFound,
    ChildScopes,
    DeclaredVariables,
    Implicit,
    // Of a variable. `References` too.
    Name,
    Identifiers,
    Defs,
    Stack,
    Scope,
    EslintUsed,
    EslintExported,
    EslintImplicitGlobalSetting,
    EslintExplicitGlobal,
    Writeable,
    IsTypeVariable,
    IsValueVariable,
    // Of a definition. `Name` too.
    Node,
    Parent,
    Index,
    Kind,
    Rest,
    // Of a reference.
    Identifier,
    From,
    Resolved,
    Flag,
    WriteExpr,
    Partial,
    Init,
    // Of a variable and of a reference.
    Tainted,
    // Of a reference of typescript-eslint, and what is in it besides `Node`.
    MaybeImplicitGlobal,
    Pattern,
    Count,
};

// The message. src/lint/js_plugin/scopes.rs documents the layout.
struct LintScopes {
    static constexpr size_t headerWords = 16, scopeWords = 9, variableWords = 8, definitionWords = 7, referenceWords = 6;

    uint32_t scopeCount, declaredCount, variableCount, definitionCount, referenceCount, implicitCount;
    // How many of the implicit globals are in `globalScope.implicit`. They come first.
    uint32_t keptImplicitCount;
    uint32_t listed, nodeToScope, declaredVariables;
    // See `LintGlobalTable::id`.
    uint64_t globalsId;
    // `ConfiguredVariables`
    uint32_t configuredStart, configuredEnd, turnedOff;
    std::span<const uint32_t> scopes, variables, definitions, references, implicit, lists;

    auto scope(uint32_t index) const { return scopes.subspan(size_t(index) * scopeWords, scopeWords); }
    auto variable(uint32_t index) const { return variables.subspan(size_t(index) * variableWords, variableWords); }
    auto definition(uint32_t index) const { return definitions.subspan(size_t(index) * definitionWords, definitionWords); }
    auto reference(uint32_t index) const { return references.subspan(size_t(index) * referenceWords, referenceWords); }
    auto list(uint32_t at) const { return lists.subspan(at + 1, lists[at]); }

    bool isList(uint32_t at) const { return at < lists.size() && lists[at] < lists.size() - at; }

    // A list whose items are all below `count`.
    bool isListOf(uint32_t at, uint32_t count) const
    {
        if (!isList(at))
            return false;
        for (uint32_t item : list(at)) {
            if (item >= count)
                return false;
        }
        return true;
    }

    // A list of pairs, a node and a list of items below `count`.
    bool isMapOf(uint32_t at, uint32_t nodeCount, uint32_t count) const
    {
        if (!isList(at) || lists[at] % 2)
            return false;
        auto pairs = list(at);
        for (size_t i = 0; i < pairs.size(); i += 2) {
            if (pairs[i] >= nodeCount || !isListOf(pairs[i + 1], count))
                return false;
        }
        return true;
    }

    static bool isIndexOrNone(uint32_t index, uint32_t count) { return index < count || index == none; }

    // Checks every length and index, so that nothing has to be checked while the objects are built.
    bool read(std::span<const uint8_t> bytes, uint32_t nodeCount, uint32_t nameCount, uint32_t textLength)
    {
        if (bytes.size() < headerWords * 4 || reinterpret_cast<uintptr_t>(bytes.data()) % 4)
            return false;
        std::span<const uint32_t> words { reinterpret_cast<const uint32_t*>(bytes.data()), bytes.size() / 4 };
        scopeCount = words[0];
        declaredCount = words[1];
        variableCount = words[2];
        definitionCount = words[3];
        referenceCount = words[4];
        implicitCount = words[5];
        uint64_t listLength = words[6];
        listed = words[7];
        nodeToScope = words[8];
        declaredVariables = words[9];
        keptImplicitCount = words[10];
        globalsId = words[11] | uint64_t(words[12]) << 32;
        configuredStart = words[13];
        configuredEnd = words[14];
        turnedOff = words[15];
        uint64_t at = headerWords;
        bool fits = true;
        auto part = [&](uint64_t length) {
            std::span<const uint32_t> result;
            if (fits && length <= words.size() - at)
                result = words.subspan(at, length);
            else
                fits = false;
            at += fits ? length : 0;
            return result;
        };
        scopes = part(uint64_t(scopeCount) * scopeWords);
        variables = part(uint64_t(variableCount) * variableWords);
        definitions = part(uint64_t(definitionCount) * definitionWords);
        references = part(uint64_t(referenceCount) * referenceWords);
        implicit = part(implicitCount);
        lists = part(listLength);
        if (!fits || !scopeCount || declaredCount > variableCount || keptImplicitCount > implicitCount)
            return false;

        for (uint32_t i = 0; i < scopeCount; ++i) {
            auto it = scope(i);
            if (it[1] >= nodeCount || !isIndexOrNone(it[2], scopeCount) || it[3] >= scopeCount)
                return false;
            if (!isListOf(it[4], variableCount) || !isListOf(it[5], scopeCount) || !isListOf(it[6], variableCount) || !isListOf(it[7], referenceCount) || !isListOf(it[8], referenceCount))
                return false;
        }
        for (uint32_t i = 0; i < variableCount; ++i) {
            auto it = variable(i);
            uint32_t name = it[0] >> 2;
            switch (it[0] & 3) {
            case 0:
                if (name >= nodeCount)
                    return false;
                break;
            case 1:
                if (!isListOf(name, 0x10000))
                    return false;
                break;
            case 2:
                if (name >= nameCount)
                    return false;
                break;
            default:
                if (!isListOf(name, textLength + 1) || lists[name] != 2)
                    return false;
            }
            if (it[1] >= scopeCount || !isListOf(it[3], definitionCount) || !isListOf(it[4], referenceCount) || !isListOf(it[5], nodeCount))
                return false;
        }
        for (uint32_t i = 0; i < definitionCount; ++i) {
            auto it = definition(i);
            // One whose name isn't in the tree is in no list.
            if (!isIndexOrNone(it[1], nodeCount) || !isIndexOrNone(it[2], nodeCount) || !isIndexOrNone(it[3], nodeCount))
                return false;
        }
        for (uint32_t i = 0; i < referenceCount; ++i) {
            auto it = reference(i);
            if (it[0] >= nodeCount || !isIndexOrNone(it[2], nodeCount) || !isIndexOrNone(it[3], variableCount) || it[4] >= scopeCount || !isIndexOrNone(it[5], nodeCount))
                return false;
        }
        for (uint32_t pairs : implicit) {
            if (!isList(pairs) || !lists[pairs] || lists[pairs] % 2)
                return false;
            auto items = list(pairs);
            for (size_t i = 0; i < items.size(); i += 2) {
                if (items[i] >= nodeCount || !isIndexOrNone(items[i + 1], nodeCount))
                    return false;
            }
        }
        if (configuredStart > configuredEnd || configuredEnd > lists[scope(0)[6]] || !isListOf(turnedOff, nameCount))
            return false;
        return isListOf(listed, scopeCount) && isMapOf(nodeToScope, nodeCount, scopeCount) && isMapOf(declaredVariables, nodeCount, variableCount + implicitCount);
    }
};

// A class of objects: a template with its Structure, and what goes into each property.
struct Shape {
    JSObject* like { nullptr };
    std::span<const uint8_t> program;
};

// In the flags of a variable.
constexpr uint32_t isType = 1, isValue = 2, isUsed = 4, isStack = 256, isTaintedVariable = 512;
// In the kind of a scope.
constexpr uint32_t isStrict = 256, hasThis = 512, hasArguments = 1024;
// In the flags of a reference.
constexpr uint32_t isWrite = 2, isInit = 8, isPartial = 512, isTainted = 1024, hasNullImplicitGlobal = 2048;
// In the flags of a definition.
constexpr uint32_t isRest = 1, lacksParent = 2;
// In `strings`.
constexpr uint32_t argumentsString = 0, firstSetting = 1, firstKind = 4, stringCount = 9;
// In the group of definitions, after the kinds of the message.
constexpr uint32_t implicitGlobalVariable = 10;

// ───────────── which property goes where ─────────────

// The names of the properties that the `Field`s after `Copy` are for.
constexpr ASCIILiteral fieldNames = "$id set taints block through variables references variableScope upper isStrict thisFound childScopes __declaredVariables implicit name identifiers defs stack scope eslintUsed eslintExported eslintImplicitGlobalSetting eslintExplicitGlobal writeable isTypeVariable isValueVariable node parent index kind rest identifier from resolved flag writeExpr partial init tainted maybeImplicitGlobal pattern"_s;
// In the order of `ScopeKind` and `DeclarationKind` in src/lint/js_plugin/scopes.rs.
constexpr ASCIILiteral scopeTypes = "global module function function-expression-name block switch catch with for class class-field-initializer class-static-block tsModule tsEnum type conditionalType functionType mappedType"_s;
// The last is svelte-eslint-parser's, of what `$: x = ..` assigns: `COMPUTED_VARIABLE` in src/lint/js_plugin/scopes/svelte.rs.
constexpr ASCIILiteral definitionTypes = "Variable Parameter FunctionName ClassName CatchClause ImportBinding TSEnumName TSEnumMemberName TSModuleName Type ImplicitGlobalVariable ComputedVariable"_s;

enum Group : uint8_t {
    Scopes,
    Variables,
    Definitions,
    References,
    Implicit,
    MaybeImplicit,
};
constexpr std::array<uint32_t, 6> templatesIn { 18, 16, 12, 2, 1, 1 };
constexpr std::array<uint32_t, 6> firstTemplateIn { 0, 18, 34, 46, 48, 49 };

// What the flags and the settings of a variable say about `field`. Empty: nothing.
JSValue flagOfVariable(Field field, uint32_t flags, uint32_t settings, JSArray* strings)
{
    switch (field) {
    case Field::Stack:
        return jsBoolean(flags & isStack);
    case Field::Tainted:
        return jsBoolean(flags & isTaintedVariable);
    case Field::EslintUsed:
        return jsBoolean(flags & isUsed);
    case Field::EslintExported:
        return jsBoolean(true);
    case Field::EslintImplicitGlobalSetting:
        return (settings & 3) == 3 ? jsUndefined() : strings->getIndexQuickly(firstSetting + (settings & 3));
    case Field::EslintExplicitGlobal:
        // ESLint sets it for the names that it knows. A library of TypeScript isn't among what it knows.
        return settings & 8 ? jsBoolean(settings & 16) : jsUndefined();
    case Field::Writeable:
        return jsBoolean(settings & 4);
    case Field::IsTypeVariable:
        return jsBoolean(flags & isType);
    case Field::IsValueVariable:
        return jsBoolean(flags & isValue);
    default:
        return {};
    }
}

StringView wordAt(ASCIILiteral words, uint32_t index)
{
    for (StringView word : StringView(words).split(' ')) {
        if (!index--)
            return word;
    }
    return {};
}

// Makes what `shapeIn` returns. It runs once for each shape.
__attribute__((minsize)) NEVER_INLINE Shape makeShapeIn(JSGlobalObject* globalObject, LintHost* host, LintScopeFlavor flavor, Group group, uint32_t index)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    LintScopeLayout& layout = host->scopes.layoutOf(flavor);
    bool isEspree = flavor == LintScopeFlavor::EslintScope;
    size_t at = firstTemplateIn[group] + index;

    Vector<StringView, 24> keys;
    auto add = [&](ASCIILiteral words) {
        for (StringView word : StringView(words).split(' '))
            keys.append(word);
    };
    // `classes[outer]`, or `classes[outer][inner]`
    auto classAt = [&](unsigned outer, std::optional<uint32_t> inner = std::nullopt) {
        JSValue found = layout.classes->tryGetIndexQuickly(outer);
        if (!inner)
            return found;
        JSArray* list = found ? dynamicDowncast<JSArray>(found) : nullptr;
        return list ? list->tryGetIndexQuickly(*inner) : JSValue();
    };
    JSValue type;
    switch (group) {
    case Scopes:
        type = classAt(0, index);
        add(isEspree ? "type set taints dynamic block through variables references variableScope functionExpressionScope directCallToEvalScope thisFound __left upper isStrict childScopes __declaredVariables"_s : "$id block childScopes functionExpressionScope isStrict leftToResolve references set through type upper variables variableScope"_s);
        if (!index)
            add("implicit"_s);
        break;
    case Variables:
        // See `SHAPE_GLOBAL` in scopes.rs. Only typescript-eslint has variables of libraries, and all of its variables have `eslintUsed`.
        if ((index & 3) == 3 || (isEspree && (index & 2)) || (!isEspree && (index & 4)))
            return {};
        type = classAt(index & 2 ? 2 : 1);
        add(isEspree ? "name identifiers references defs tainted stack scope"_s : "$id defs eslintUsed identifiers name references scope"_s);
        if (index & 1)
            add(flavor == LintScopeFlavor::Oxlint ? "writeable eslintImplicitGlobalSetting eslintExplicitGlobal eslintExplicitGlobalComments"_s : "eslintImplicitGlobalSetting eslintExplicitGlobal eslintExplicitGlobalComments writeable"_s);
        if (index & 2)
            add("writeable eslintExplicitGlobal eslintImplicitGlobalSetting eslintExplicitGlobalComments isTypeVariable isValueVariable"_s);
        if (index & 4)
            add("eslintUsed"_s);
        if (index & 8)
            add("eslintExported"_s);
        break;
    case Definitions:
        type = classAt(3, index);
        add(isEspree ? "type name node parent index kind"_s : "$id type name node parent isTypeDefinition isVariableDefinition"_s);
        if (index == 1)
            add("rest"_s);
        break;
    case References:
        type = classAt(4);
        if (!isEspree)
            add("$id from identifier init maybeImplicitGlobal resolved writeExpr"_s);
        else {
            add("identifier from tainted resolved flag"_s);
            if (index)
                add("writeExpr partial init"_s);
            add("__maybeImplicitGlobal"_s);
        }
        break;
    case Implicit:
        add(isEspree ? "set variables left"_s : "leftToBeResolved set variables"_s);
        break;
    case MaybeImplicit:
        add("node pattern"_s);
        break;
    }
    JSValue prototype = globalObject->objectPrototype();
    if (group != Implicit && group != MaybeImplicit) {
        if (!type || !type.isObject())
            return {};
        prototype = asObject(type)->get(globalObject, JSC::Identifiers::prototypeAtom());
        RETURN_IF_EXCEPTION(scope, {});
        if (!prototype.isObject())
            return {};
    }

    // What is the same in all of the objects. Empty: nothing is, or it's `undefined`.
    auto constantOf = [&](StringView key) -> JSValue {
        auto string = [&](StringView text) { return jsOwnedString(vm, AtomString(text.span8()).impl()); };
        if (group == Scopes) {
            if (key == "type"_s)
                return string(wordAt(scopeTypes, index));
            if (key == "dynamic"_s)
                return jsBoolean(!index || wordAt(scopeTypes, index) == "with"_s);
            if (key == "functionExpressionScope"_s)
                return jsBoolean(wordAt(scopeTypes, index) == "function-expression-name"_s);
            if (key == "directCallToEvalScope"_s)
                return jsBoolean(false);
            if (key == "__left"_s || key == "leftToResolve"_s)
                return jsNull();
        }
        if (group == Definitions) {
            StringView kind = wordAt(definitionTypes, index);
            bool isImplicit = index == implicitGlobalVariable;
            if (key == "type"_s)
                return string(kind);
            if (key == "isTypeDefinition"_s)
                return jsBoolean(kind == "ClassName"_s || kind == "ImportBinding"_s || kind.startsWith("TS"_s) || kind == "Type"_s);
            if (key == "isVariableDefinition"_s)
                return jsBoolean(kind != "Type"_s);
            if (key == "parent"_s && (isImplicit || (isEspree && index == 1)))
                return jsNull();
            if (key == "kind"_s && (isImplicit || index == 1))
                return jsNull();
            if (key == "index"_s && isImplicit)
                return jsNull();
        }
        return {};
    };
    auto fieldOf = [&](StringView key) -> uint8_t {
        if (group == Implicit && key.startsWith("left"_s))
            return static_cast<uint8_t>(Field::Through);
        uint8_t field = 1;
        for (StringView name : StringView(fieldNames).split(' ')) {
            if (name == key)
                return field;
            ++field;
        }
        return static_cast<uint8_t>(Field::Copy);
    };

    JSFinalObject* like = JSFinalObject::create(vm, JSFinalObject::createStructure(vm, globalObject, prototype, keys.size()));
    layout.templates[at].set(vm, host, like);
    Vector<uint8_t> program;
    for (StringView key : keys) {
        JSValue constant = constantOf(key);
        Identifier name = Identifier::fromString(vm, AtomString(key.span8()));
        // To a plugin it's a plain property.
        if (JSCell* lazy = host->scopes.lazyVariables.get(); lazy && group == Scopes && !index && flavor == LintScopeFlavor::TypeScript && key == "variables"_s) {
            like->putDirectCustomAccessor(vm, name, lazy, static_cast<unsigned>(PropertyAttribute::CustomValue));
            program.append(static_cast<uint8_t>(Field::Copy));
            continue;
        }
        like->putDirect(vm, name, constant ? constant : jsUndefined());
        program.append(constant ? static_cast<uint8_t>(Field::Copy) : fieldOf(key));
    }
    RELEASE_ASSERT(like->structure()->maxOffset() == static_cast<PropertyOffset>(keys.size()) - 1);
    layout.programs[at] = WTF::move(program);
    return { like, layout.programs[at].span() };
}

// The shape of the objects `index` of `group`. Without a template: there are no such objects, or an exception was thrown.
Shape shapeIn(JSGlobalObject* globalObject, LintHost* host, LintScopeFlavor flavor, Group group, uint32_t index)
{
    if (index >= templatesIn[group])
        return {};
    size_t at = firstTemplateIn[group] + index;
    LintScopeLayout& layout = host->scopes.layoutOf(flavor);
    if (JSObject* like = layout.templates[at].get()) [[likely]]
        return { like, layout.programs[at].span() };
    return makeShapeIn(globalObject, host, flavor, group, index);
}

// `map.set(key, value)`. What it takes is several KB, so it's here once.
NEVER_INLINE void setInMap(JSGlobalObject* globalObject, JSMap* map, JSValue key, JSValue value)
{
    map->set(globalObject, key, value);
}

class LintScopeMaker {
public:
    LintScopeMaker(JSGlobalObject* globalObject, const LintScopes& message, JSArray* nodes, JSArray* names, JSArray* strings, JSString* text)
        : m_globalObject(globalObject)
        , m_vm(globalObject->vm())
        , m_message(message)
        , m_nodes(nodes)
        , m_names(names)
        , m_strings(strings)
        , m_text(text)
        , m_arrayStructure(globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous))
    {
    }

    Vector<Shape, 20> scopeShapes, variableShapes, definitionShapes, referenceShapes;
    Shape implicitShape, maybeImplicitShape;

    // Takes the shapes that the objects of the message need from the layouts of the host.
    void takeShapes(LintHost* host, LintScopeFlavor flavor)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        auto take = [&](auto& shapes, Group group, uint32_t index) {
            if (index < shapes.size() && !shapes[index].like)
                shapes[index] = shapeIn(m_globalObject, host, flavor, group, index);
        };
        scopeShapes.grow(templatesIn[Scopes]);
        variableShapes.grow(templatesIn[Variables]);
        definitionShapes.grow(templatesIn[Definitions]);
        referenceShapes.grow(templatesIn[References]);
        for (uint32_t i = 0; i < m_message.scopeCount; ++i) {
            take(scopeShapes, Scopes, m_message.scope(i)[0] & 255);
            RETURN_IF_EXCEPTION(scope, void());
        }
        take(variableShapes, Variables, 0);
        RETURN_IF_EXCEPTION(scope, void());
        for (uint32_t i = 0; i < m_message.variableCount; ++i) {
            take(variableShapes, Variables, m_message.variable(i)[6] >> 8);
            RETURN_IF_EXCEPTION(scope, void());
        }
        take(definitionShapes, Definitions, implicitGlobalVariable);
        RETURN_IF_EXCEPTION(scope, void());
        for (uint32_t i = 0; i < m_message.definitionCount; ++i) {
            take(definitionShapes, Definitions, m_message.definition(i)[0]);
            RETURN_IF_EXCEPTION(scope, void());
        }
        take(referenceShapes, References, 0);
        RETURN_IF_EXCEPTION(scope, void());
        take(referenceShapes, References, 1);
        RETURN_IF_EXCEPTION(scope, void());
        implicitShape = shapeIn(m_globalObject, host, flavor, Implicit, 0);
        RETURN_IF_EXCEPTION(scope, void());
        scope.release();
        maybeImplicitShape = shapeIn(m_globalObject, host, flavor, MaybeImplicit, 0);
    }
    Structure* mapStructure { nullptr };
    Structure* weakMapStructure { nullptr };
    // For `set` of the global scope.
    Structure* globalSetStructure { nullptr };

    // After `make`.
    JSMap* setOfGlobalScope() { return m_setOfGlobalScope; }
    JSArray* variablesOfGlobalScope() { return array(m_message.scope(0)[6], m_variables); }
    JSMap* mapOfGlobalScope() { return mapOf(mapStructure, m_message.list(m_message.scope(0)[6])); }
    // The others are added later: see `LintScopeState::globalSet`.
    bool leavesGlobalSetEmpty { false };

    // Whether every object of the message has a shape.
    bool hasShapes() const
    {
        auto has = [](const auto& shapes, uint32_t index) { return index < shapes.size() && shapes[index].like; };
        for (uint32_t i = 0; i < m_message.scopeCount; ++i) {
            if (!has(scopeShapes, m_message.scope(i)[0] & 255))
                return false;
        }
        for (uint32_t i = 0; i < m_message.variableCount; ++i) {
            if (!has(variableShapes, m_message.variable(i)[6] >> 8))
                return false;
        }
        for (uint32_t i = 0; i < m_message.definitionCount; ++i) {
            auto it = m_message.definition(i);
            if (!has(definitionShapes, it[0]) || it[6] >= stringCount - firstKind + 1)
                return false;
        }
        return has(variableShapes, 0) && has(definitionShapes, implicitGlobalVariable) && has(referenceShapes, 0) && has(referenceShapes, 1) && implicitShape.like && maybeImplicitShape.like;
    }

    // `[scopeManager.scopes, scopes, variables, nodeToScope, declaredVariables, definitions, references]`. All but the first and the two
    // `WeakMap`s are indexed as in the message. Empty if an exception was thrown.
    JSValue make()
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        auto& message = m_message;

        // Everything below is reachable from `result` as soon as it exists.
        JSArray* result = emptyArray(7);
        RETURN_IF_EXCEPTION(scope, {});
        auto cells = [&](unsigned at, uint32_t count) {
            JSArray* array = emptyArray(count);
            if (array)
                result->setIndexQuickly(m_vm, at, array);
            return array;
        };
        m_scopes = cells(1, message.scopeCount);
        RETURN_IF_EXCEPTION(scope, {});
        // The implicit globals come after the variables of the message.
        m_variables = cells(2, message.variableCount + message.implicitCount);
        RETURN_IF_EXCEPTION(scope, {});
        m_definitions = cells(5, message.definitionCount);
        RETURN_IF_EXCEPTION(scope, {});
        m_references = cells(6, message.referenceCount);
        RETURN_IF_EXCEPTION(scope, {});
        m_declaredVariables = JSWeakMap::create(m_vm, weakMapStructure);
        result->setIndexQuickly(m_vm, 4, m_declaredVariables);

        // The objects point at each other, so all cells come first.
        auto create = [&](const Shape& shape) { return JSFinalObject::create(m_vm, shape.like->structure()); };
        for (uint32_t i = 0; i < message.scopeCount; ++i)
            m_scopes->setIndexQuickly(m_vm, i, create(scopeShapes[message.scope(i)[0] & 255]));
        for (uint32_t i = 0; i < message.variableCount; ++i)
            m_variables->setIndexQuickly(m_vm, i, create(variableShapes[message.variable(i)[6] >> 8]));
        for (uint32_t i = 0; i < message.implicitCount; ++i)
            m_variables->setIndexQuickly(m_vm, message.variableCount + i, create(variableShapes[0]));
        for (uint32_t i = 0; i < message.definitionCount; ++i)
            m_definitions->setIndexQuickly(m_vm, i, create(definitionShapes[message.definition(i)[0]]));
        for (uint32_t i = 0; i < message.referenceCount; ++i)
            m_references->setIndexQuickly(m_vm, i, create(referenceShapes[message.reference(i)[1] & isWrite ? 1 : 0]));

        for (uint32_t i = 0; i < message.definitionCount; ++i)
            fillDefinition(i);
        for (uint32_t i = 0; i < message.referenceCount; ++i)
            fillReference(i);
        for (uint32_t i = 0; i < message.variableCount; ++i) {
            fillVariable(i);
            RETURN_IF_EXCEPTION(scope, {});
        }
        for (uint32_t i = 0; i < message.implicitCount; ++i) {
            fillImplicitVariable(i);
            RETURN_IF_EXCEPTION(scope, {});
        }
        for (uint32_t i = 0; i < message.scopeCount; ++i) {
            fillScope(i);
            RETURN_IF_EXCEPTION(scope, {});
        }

        fillWeakMap(m_declaredVariables, message.declaredVariables, m_variables);
        RETURN_IF_EXCEPTION(scope, {});
        JSWeakMap* nodeToScope = JSWeakMap::create(m_vm, weakMapStructure);
        result->setIndexQuickly(m_vm, 3, nodeToScope);
        fillWeakMap(nodeToScope, message.nodeToScope, m_scopes);
        RETURN_IF_EXCEPTION(scope, {});
        JSArray* listed = array(message.listed, m_scopes);
        RETURN_IF_EXCEPTION(scope, {});
        result->setIndexQuickly(m_vm, 0, listed);
        return result;
    }

private:
    // An array of `length` times `undefined`. Throws if there's no memory.
    JSArray* emptyArray(uint32_t length)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        JSArray* array = tryCreateFilledLintArray(m_vm, m_globalObject, length);
        if (!array) [[unlikely]]
            throwOutOfMemoryError(m_globalObject, scope);
        return array;
    }

    // The items of `from` at the indices `items`. Throws if there's no memory.
    JSArray* array(std::span<const uint32_t> items, JSArray* from)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        ObjectInitializationScope initializationScope(m_vm);
        JSArray* array = JSArray::tryCreateUninitializedRestricted(initializationScope, m_arrayStructure, items.size());
        if (!array) [[unlikely]] {
            throwOutOfMemoryError(m_globalObject, scope);
            return nullptr;
        }
        for (unsigned i = 0; i < items.size(); ++i)
            array->initializeIndex(initializationScope, i, from->getIndexQuickly(items[i]));
        return array;
    }

    JSArray* array(uint32_t list, JSArray* from) { return array(m_message.list(list), from); }

    JSValue nodeOrNull(uint32_t id) { return id == none ? jsNull() : m_nodes->getIndexQuickly(id); }
    JSValue string(uint32_t index) { return m_strings->getIndexQuickly(index); }

    // The data property `name` of `object`. Empty if it has none. It never runs a getter.
    JSValue dataProperty(JSObject* object, PropertyName name)
    {
        unsigned attributes;
        PropertyOffset offset = object->structure()->get(m_vm, name, attributes);
        bool isData = isValidOffset(offset) && !(attributes & (PropertyAttribute::Accessor | PropertyAttribute::CustomAccessorOrValue));
        return isData ? object->getDirect(offset) : JSValue();
    }

    // `node.name`, or `String(node.value)` of a `Literal`. `undefined` if a plugin has changed the node so that it has neither.
    JSValue nameOfNode(uint32_t id)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        JSObject* node = m_nodes->getIndexQuickly(id).getObject();
        if (!node) [[unlikely]]
            return jsUndefined();
        // Nearly all are `Identifier`s, which have one Structure.
        if (node->structureID() == m_nameStructure) [[likely]]
            return node->getDirect(m_nameOffset);
        unsigned attributes;
        PropertyOffset offset = node->structure()->get(m_vm, JSC::Identifiers::nameAtom(), attributes);
        if (isValidOffset(offset) && !attributes) {
            m_nameStructure = node->structureID();
            m_nameOffset = offset;
            return node->getDirect(offset);
        }
        JSValue value = dataProperty(node, JSC::Identifiers::nameAtom());
        if (!value)
            value = dataProperty(node, JSC::Identifiers::valueAtom());
        if (!value || value.isObject() || value.isSymbol())
            return jsUndefined();
        JSString* name = value.toString(m_globalObject);
        RETURN_IF_EXCEPTION(scope, {});
        return name;
    }

    JSValue nameOf(uint32_t word)
    {
        uint32_t number = word >> 2;
        switch (word & 3) {
        case 0:
            return nameOfNode(number);
        case 1: {
            if (!number)
                return string(argumentsString);
            Vector<char16_t, 32> units(m_message.list(number).size(), [&](size_t i) { return static_cast<char16_t>(m_message.list(number)[i]); });
            return jsString(m_vm, String(units.span()).releaseImpl());
        }
        case 2:
            return m_names->getIndexQuickly(number);
        default: {
            auto range = m_message.list(number);
            uint32_t start = std::min(range[0], range[1]);
            return jsSubstringOfResolved(m_vm, m_text, start, range[1] - start);
        }
        }
    }

    // A `Map` from the names of `variables` to them.
    JSMap* mapOf(Structure* structure, std::span<const uint32_t> variables)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        JSMap* map = JSMap::create(m_vm, structure);
        for (uint32_t index : variables) {
            JSObject* variable = asObject(m_variables->getIndexQuickly(index));
            setInMap(m_globalObject, map, variable->getDirect(m_variableNameOffset), variable);
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        return map;
    }

    // `pairs`: a list of nodes, each with a list of indices in `from`.
    void fillWeakMap(JSWeakMap* map, uint32_t pairs, JSArray* from)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        auto items = m_message.list(pairs);
        for (size_t i = 0; i < items.size(); i += 2) {
            JSValue node = m_nodes->getIndexQuickly(items[i]);
            JSArray* list = array(items[i + 1], from);
            RETURN_IF_EXCEPTION(scope, void());
            if (node.isObject()) [[likely]]
                map->set(m_vm, asObject(node), list);
        }
    }

    void fillDefinition(uint32_t index)
    {
        auto it = m_message.definition(index);
        // One whose name isn't in the tree is in no list.
        if (it[1] == none)
            return;
        const Shape& shape = definitionShapes[it[0]];
        JSObject* definition = asObject(m_definitions->getIndexQuickly(index));
        bool hasParent = !(it[5] & lacksParent);
        for (PropertyOffset offset = 0; offset < static_cast<PropertyOffset>(shape.program.size()); ++offset) {
            JSValue value;
            switch (static_cast<Field>(shape.program[offset])) {
            case Field::Id:
                value = jsNumber(index + 1);
                break;
            case Field::Name:
                value = m_nodes->getIndexQuickly(it[1]);
                break;
            case Field::Node:
                value = nodeOrNull(it[2]);
                break;
            case Field::Parent:
                value = hasParent ? nodeOrNull(it[3]) : jsUndefined();
                break;
            case Field::Index:
                value = !hasParent ? jsUndefined() : it[4] == none ? jsNull()
                                                                   : jsNumber(it[4]);
                break;
            case Field::Kind:
                value = !hasParent ? jsUndefined() : it[6] ? string(firstKind + it[6] - 1)
                                                           : jsNull();
                break;
            case Field::Rest:
                value = jsBoolean(it[5] & isRest);
                break;
            default:
                value = shape.like->getDirect(offset);
            }
            definition->putDirectOffset(m_vm, offset, value);
        }
    }

    void fillReference(uint32_t index)
    {
        auto it = m_message.reference(index);
        bool writes = it[1] & isWrite;
        const Shape& shape = referenceShapes[writes ? 1 : 0];
        JSObject* reference = asObject(m_references->getIndexQuickly(index));
        for (PropertyOffset offset = 0; offset < static_cast<PropertyOffset>(shape.program.size()); ++offset) {
            JSValue value;
            switch (static_cast<Field>(shape.program[offset])) {
            case Field::Id:
                value = jsNumber(index + 1);
                break;
            case Field::Identifier:
                value = m_nodes->getIndexQuickly(it[0]);
                break;
            case Field::From:
                value = m_scopes->getIndexQuickly(it[4]);
                break;
            case Field::Resolved:
                value = it[3] == none ? jsNull() : m_variables->getIndexQuickly(it[3]);
                break;
            case Field::Flag:
                value = jsNumber(it[1] & 3);
                break;
            case Field::WriteExpr:
                // svelte-eslint-parser keeps what is written to a store, `$a = 1`, in the reference of `a`, which only reads.
                value = writes || it[2] != none ? nodeOrNull(it[2]) : jsUndefined();
                break;
            case Field::Partial:
                value = jsBoolean(it[1] & isPartial);
                break;
            case Field::Init:
                value = writes ? jsBoolean(it[1] & isInit) : jsUndefined();
                break;
            case Field::Tainted:
                value = jsBoolean(it[1] & isTainted);
                break;
            case Field::MaybeImplicitGlobal:
                if (it[5] != none) {
                    // `{ node, pattern }`
                    JSObject* object = JSFinalObject::create(m_vm, maybeImplicitShape.like->structure());
                    object->putDirectOffset(m_vm, 0, m_nodes->getIndexQuickly(it[5]));
                    object->putDirectOffset(m_vm, 1, m_nodes->getIndexQuickly(it[0]));
                    value = object;
                } else
                    value = it[1] & hasNullImplicitGlobal ? jsNull() : jsUndefined();
                break;
            default:
                value = shape.like->getDirect(offset);
            }
            reference->putDirectOffset(m_vm, offset, value);
        }
    }

    void fillVariable(uint32_t index)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        auto it = m_message.variable(index);
        const Shape& shape = variableShapes[it[6] >> 8];
        JSObject* variable = asObject(m_variables->getIndexQuickly(index));
        for (PropertyOffset offset = 0; offset < static_cast<PropertyOffset>(shape.program.size()); ++offset) {
            JSValue value;
            switch (static_cast<Field>(shape.program[offset])) {
            case Field::Id:
                value = jsNumber(index + 1);
                break;
            case Field::Name:
                value = nameOf(it[0]);
                break;
            case Field::Identifiers:
                value = array(it[5], m_nodes);
                break;
            case Field::References:
                value = array(it[4], m_references);
                break;
            case Field::Defs:
                value = array(it[3], m_definitions);
                break;
            case Field::Scope:
                value = m_scopes->getIndexQuickly(it[1]);
                break;
            default:
                value = flagOfVariable(static_cast<Field>(shape.program[offset]), it[2], it[6], m_strings);
                if (!value)
                    value = shape.like->getDirect(offset);
            }
            RETURN_IF_EXCEPTION(scope, void());
            variable->putDirectOffset(m_vm, offset, value);
        }
    }

    // A variable that an assignment in sloppy mode creates. It has a definition for each such assignment.
    void fillImplicitVariable(uint32_t index)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        auto pairs = m_message.list(m_message.implicit[index]);
        const Shape& shape = variableShapes[0];
        const Shape& definitionShape = definitionShapes[implicitGlobalVariable];
        JSObject* variable = asObject(m_variables->getIndexQuickly(m_message.variableCount + index));
        for (PropertyOffset offset = 0; offset < static_cast<PropertyOffset>(shape.program.size()); ++offset) {
            JSValue value;
            switch (static_cast<Field>(shape.program[offset])) {
            case Field::Id:
                value = jsNumber(m_message.variableCount + index + 1);
                break;
            case Field::Name:
                value = nameOfNode(pairs[0]);
                break;
            case Field::References:
                value = emptyArray(0);
                break;
            case Field::Identifiers:
            case Field::Defs:
                value = emptyArray(pairs.size() / 2);
                break;
            case Field::Stack:
                value = jsBoolean(true);
                break;
            case Field::Tainted:
                value = jsBoolean(false);
                break;
            case Field::Scope:
                value = m_scopes->getIndexQuickly(0);
                break;
            case Field::EslintUsed:
                value = jsBoolean(false);
                break;
            default:
                value = shape.like->getDirect(offset);
            }
            RETURN_IF_EXCEPTION(scope, void());
            variable->putDirectOffset(m_vm, offset, value);
            // The arrays are reachable now, so they can be filled.
            for (size_t i = 0; i < pairs.size() && static_cast<Field>(shape.program[offset]) == Field::Identifiers; i += 2)
                asArray(value)->setIndexQuickly(m_vm, i / 2, m_nodes->getIndexQuickly(pairs[i]));
            for (size_t i = 0; i < pairs.size() && static_cast<Field>(shape.program[offset]) == Field::Defs; i += 2) {
                JSObject* definition = JSFinalObject::create(m_vm, definitionShape.like->structure());
                asArray(value)->setIndexQuickly(m_vm, i / 2, definition);
                for (PropertyOffset at = 0; at < static_cast<PropertyOffset>(definitionShape.program.size()); ++at) {
                    Field field = static_cast<Field>(definitionShape.program[at]);
                    definition->putDirectOffset(m_vm, at, field == Field::Name ? m_nodes->getIndexQuickly(pairs[i]) : field == Field::Node ? nodeOrNull(pairs[i + 1])
                            : field == Field::Id                                                                                           ? jsNumber(m_message.definitionCount + i / 2 + 1)
                                                                                                                                           : definitionShape.like->getDirect(at));
                }
            }
        }
    }

    void fillScope(uint32_t index)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        auto it = m_message.scope(index);
        const Shape& shape = scopeShapes[it[0] & 255];
        JSObject* cell = asObject(m_scopes->getIndexQuickly(index));
        for (PropertyOffset offset = 0; offset < static_cast<PropertyOffset>(shape.program.size()); ++offset) {
            JSValue value;
            switch (static_cast<Field>(shape.program[offset])) {
            case Field::Id:
                value = jsNumber(index + 1);
                break;
            case Field::Set:
                if (!index && leavesGlobalSetEmpty) {
                    m_setOfGlobalScope = JSMap::create(m_vm, globalSetStructure);
                    value = m_setOfGlobalScope;
                } else
                    value = mapOf(index ? mapStructure : globalSetStructure, m_message.list(it[6]));
                break;
            case Field::Taints: {
                JSMap* taints = JSMap::create(m_vm, mapStructure);
                value = taints;
                if (it[0] & hasArguments)
                    setInMap(m_globalObject, taints, string(argumentsString), jsBoolean(true));
                for (uint32_t variable : m_message.list(it[4])) {
                    RETURN_IF_EXCEPTION(scope, void());
                    setInMap(m_globalObject, taints, asObject(m_variables->getIndexQuickly(variable))->getDirect(m_variableNameOffset), jsBoolean(true));
                }
                break;
            }
            case Field::Block:
                value = m_nodes->getIndexQuickly(it[1]);
                break;
            case Field::Through:
                value = array(it[8], m_references);
                break;
            case Field::Variables:
                value = array(it[6], m_variables);
                break;
            case Field::References:
                value = array(it[7], m_references);
                break;
            case Field::VariableScope:
                value = m_scopes->getIndexQuickly(it[3]);
                break;
            case Field::Upper:
                value = it[2] == none ? jsNull() : m_scopes->getIndexQuickly(it[2]);
                break;
            case Field::IsStrict:
                value = jsBoolean(it[0] & isStrict);
                break;
            case Field::ThisFound:
                value = jsBoolean(it[0] & hasThis);
                break;
            case Field::ChildScopes:
                value = array(it[5], m_scopes);
                break;
            case Field::DeclaredVariables:
                value = m_declaredVariables;
                break;
            case Field::Implicit:
                value = JSFinalObject::create(m_vm, implicitShape.like->structure());
                break;
            default:
                value = shape.like->getDirect(offset);
            }
            RETURN_IF_EXCEPTION(scope, void());
            cell->putDirectOffset(m_vm, offset, value);
            if (static_cast<Field>(shape.program[offset]) == Field::Implicit) {
                fillImplicit(asObject(value), it[8]);
                RETURN_IF_EXCEPTION(scope, void());
            }
        }
    }

    // `globalScope.implicit`. `through`: that of the global scope.
    void fillImplicit(JSObject* implicit, uint32_t through)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        Vector<uint32_t, 8> variables(m_message.keptImplicitCount, [&](size_t i) { return m_message.variableCount + static_cast<uint32_t>(i); });
        for (PropertyOffset offset = 0; offset < static_cast<PropertyOffset>(implicitShape.program.size()); ++offset) {
            JSValue value;
            switch (static_cast<Field>(implicitShape.program[offset])) {
            case Field::Set:
                value = mapOf(mapStructure, variables.span());
                break;
            case Field::Variables:
                value = array(variables.span(), m_variables);
                break;
            case Field::Through:
                value = array(through, m_references);
                break;
            default:
                value = implicitShape.like->getDirect(offset);
            }
            RETURN_IF_EXCEPTION(scope, void());
            implicit->putDirectOffset(m_vm, offset, value);
        }
    }

    JSGlobalObject* m_globalObject;
    VM& m_vm;
    const LintScopes& m_message;
    JSArray* m_nodes;
    JSArray* m_names;
    JSArray* m_strings;
    JSString* m_text;
    Structure* m_arrayStructure;
    JSArray* m_scopes { nullptr };
    JSArray* m_variables { nullptr };
    JSArray* m_definitions { nullptr };
    JSArray* m_references { nullptr };
    JSWeakMap* m_declaredVariables { nullptr };
    JSMap* m_setOfGlobalScope { nullptr };
    // Where the last node that was asked for its name has it.
    StructureID m_nameStructure;
    PropertyOffset m_nameOffset { invalidOffset };

public:
    // Where every shape of a variable has `name`.
    PropertyOffset m_variableNameOffset { invalidOffset };
};

// ───────────── the global variables that the file doesn't mention ─────────────

constexpr uint32_t shapeOfLibVariable = 2;

LintScopeFlavor flavorOf(LintHost* host)
{
    return host->isOxlint() ? LintScopeFlavor::Oxlint : host->isEspree() ? LintScopeFlavor::EslintScope
                                                                         : LintScopeFlavor::TypeScript;
}

// Asks Rust for the table of the file. False: the answer isn't as expected, or an exception was thrown.
bool readGlobalTable(JSGlobalObject* globalObject, LintHost* host, LintGlobalTable& table)
{
    constexpr uint32_t askForGlobals = 16;
    constexpr size_t headerWords = 2, entryWords = 3;
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    LintScopeState& state = host->scopes;
    LintSpan answer = Bun__Lint__ask(globalObject, askForGlobals, reinterpret_cast<const uint8_t*>(&state.tableId), sizeof(state.tableId));
    std::span<const uint32_t> words { reinterpret_cast<const uint32_t*>(answer.ptr), answer.len / 4 };
    if (words.size() < headerWords || reinterpret_cast<uintptr_t>(answer.ptr) % 4 || words[0] > words[1] || words[1] > (words.size() - headerWords) / entryWords)
        return false;
    uint32_t count = words[1];
    std::span<const Latin1Character> text { reinterpret_cast<const Latin1Character*>(answer.ptr), answer.len };
    text = text.subspan((headerWords + count * entryWords) * 4);

    table.names.clear();
    table.indices.clear();
    table.kinds.clear();
    table.kindOf.clear();
    JSArray* names = tryCreateFilledLintArray(vm, globalObject, count);
    if (!names) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return false;
    }
    table.indices.reserveInitialCapacity(count);
    table.kindOf.reserveInitialCapacity(count);
    JSArray* configured = state.configuredNames.get();
    for (uint32_t i = 0; i < count; ++i) {
        auto it = words.subspan(headerWords + i * entryWords, entryWords);
        JSValue name;
        if (it[0] == none) {
            // All of these are ASCII.
            size_t end = WTF::find(text, Latin1Character(0));
            if (end == notFound)
                return false;
            name = jsOwnedString(vm, AtomString(text.first(end)).impl());
            text = text.subspan(end + 1);
        } else if (it[0] < configured->length())
            name = configured->getIndexQuickly(it[0]);
        if (!name || !name.isString())
            return false;
        auto string = asString(name)->value(globalObject);
        RETURN_IF_EXCEPTION(scope, false);
        table.indices.set(string->get(), i);
        names->setIndexQuickly(vm, i, name);
        LintGlobalTable::Kind kind { it[1], it[2] };
        size_t known = table.kinds.find(kind);
        if (known == notFound) {
            known = table.kinds.size();
            table.kinds.append(kind);
        }
        table.kindOf.append(static_cast<uint32_t>(known));
    }
    table.libCount = words[0];
    table.flavor = flavorOf(host);
    table.id = state.tableId;
    table.names.set(vm, host, names);
    return true;
}

// Finds `state.table`, and puts the variables that the file mentions into `state.globals`. Null: an exception was thrown.
LintGlobalTable* globalTableOfFile(JSGlobalObject* globalObject, LintHost* host)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    LintScopeState& state = host->scopes;
    if (state.table) [[likely]]
        return state.table;
    auto isOfFile = [&](const LintGlobalTable& it) { return it.names && it.id == state.tableId && it.flavor == flavorOf(host); };
    auto known = std::ranges::find_if(state.tables, isOfFile);
    LintGlobalTable* table = known == state.tables.end() ? nullptr : &*known;
    if (!table) {
        table = &state.tables[state.nextTable];
        bool isRead = readGlobalTable(globalObject, host, *table);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!isRead) {
            throwTypeError(globalObject, scope, "The scopes are not as expected"_s);
            return nullptr;
        }
        state.nextTable = (state.nextTable + 1) % state.tables.size();
    }

    {
        // The collector can be looking at the host.
        Locker locker { host->cellLock() };
        state.globals.resize(table->kindOf.size());
    }
    auto indexOf = [&](JSValue name) -> std::optional<uint32_t> {
        auto string = asString(name)->value(globalObject);
        RETURN_IF_EXCEPTION(scope, std::nullopt);
        return table->indices.getOptional(string->get());
    };
    for (uint32_t index : state.turnedOff) {
        auto found = indexOf(state.configuredNames->getIndexQuickly(index));
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (found)
            state.globals[*found].set(vm, host, jsNull());
    }
    // The others are where the file declares them, or its comments.
    JSArray* mentioned = state.mentionedGlobals.get();
    state.mentionedAreInTable.fill(false, mentioned->length());
    for (unsigned i = 0; i < mentioned->length(); ++i) {
        JSValue name = state.mentionedNames->getIndexQuickly(i);
        if (!name.isString())
            continue;
        auto found = indexOf(name);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!found)
            continue;
        bool isInTable = *found < table->libCount ? state.mentionedAreOfLib[i] : i >= state.configuredStart && i < state.configuredEnd;
        state.mentionedAreInTable[i] = isInTable;
        state.globals[*found].set(vm, host, isInTable ? mentioned->getIndexQuickly(i) : jsNull());
    }
    state.table = table;
    return table;
}

// Makes the variables that nothing in the file mentions. Those of the same kind only differ in `$id`, in `name` and in their arrays, so
// each is a copy. A plugin can't run while there is one of these.
class QuietVariableMaker {
    WTF_FORBID_HEAP_ALLOCATION;

public:
    QuietVariableMaker(JSGlobalObject* globalObject, LintHost* host, const LintGlobalTable& table)
        : m_globalObject(globalObject)
        , m_vm(globalObject->vm())
        , m_host(host)
        , m_state(host->scopes)
        , m_table(table)
        , m_firstId(host->scopes.variables->length() + 1)
    {
        // Not if a plugin has put an index or an accessor into a prototype of arrays.
        if (!globalObject->isHavingABadTime()) [[likely]]
            m_emptyStructure = globalObject->originalArrayStructureForIndexingType(CopyOnWriteArrayWithContiguous);
        if (!m_state.emptyStorage) [[unlikely]]
            m_state.emptyStorage.set(m_vm, host, JSCellButterfly::create(m_vm, CopyOnWriteArrayWithContiguous, 0));
    }

    // Variable `index` of the table, which hasn't been made. Null: an exception was thrown.
    JSObject* make(uint32_t index)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        JSFinalObject* like = likeOf(m_table.kindOf[index]);
        RETURN_IF_EXCEPTION(scope, nullptr);
        std::array<JSArray*, 3> arrays;
        for (JSArray*& array : arrays) {
            array = emptyArray();
            RETURN_IF_EXCEPTION(scope, nullptr);
        }
        // Nothing is allocated between here and the last property, so none of them needs a barrier. The fence is for the collector, which can
        // look at the variable on another thread once it's in `globals`.
        JSFinalObject* variable = JSFinalObject::createWithButterflyCopyingInlineStorage(m_vm, like->structure(), nullptr, like->inlineStorage());
        if (isValidOffset(m_id))
            variable->putDirectWithoutBarrier(m_id, jsNumber(m_firstId + index));
        variable->putDirectWithoutBarrier(m_name, m_table.names->getIndexQuickly(index));
        for (size_t i = 0; i < arrays.size(); ++i)
            variable->putDirectWithoutBarrier(m_arrays[i], arrays[i]);
        m_vm.mutatorFence();
        m_state.globals[index].set(m_vm, m_host, variable);
        return variable;
    }

private:
    JSFinalObject* likeOf(uint32_t kind)
    {
        auto scope = DECLARE_THROW_SCOPE(m_vm);
        if (!m_likes) {
            m_likes = tryCreateFilledLintArray(m_vm, m_globalObject, m_table.kinds.size());
            if (!m_likes) [[unlikely]] {
                throwOutOfMemoryError(m_globalObject, scope);
                return nullptr;
            }
        }
        JSValue known = m_likes->getIndexQuickly(kind);
        if (known.isCell()) [[likely]]
            return uncheckedDowncast<JSFinalObject>(known.asCell());

        auto [flags, settings] = m_table.kinds[kind];
        Shape shape = shapeIn(m_globalObject, m_host, m_table.flavor, Variables, settings >> 8);
        RETURN_IF_EXCEPTION(scope, nullptr);
        if (!shape.like) {
            throwTypeError(m_globalObject, scope, "The scopes are not as expected"_s);
            return nullptr;
        }
        JSFinalObject* like = JSFinalObject::create(m_vm, shape.like->structure());
        // All variables of a flavor have these at the same offsets.
        size_t arrayCount = 0;
        for (PropertyOffset offset = 0; offset < static_cast<PropertyOffset>(shape.program.size()); ++offset) {
            Field field = static_cast<Field>(shape.program[offset]);
            JSValue value = field == Field::Scope ? m_state.globalScope.get() : flagOfVariable(field, flags, settings, m_state.strings.get());
            like->putDirectOffset(m_vm, offset, value ? value : shape.like->getDirect(offset));
            if (field == Field::Id)
                m_id = offset;
            else if (field == Field::Name)
                m_name = offset;
            else if (field == Field::Defs || field == Field::Identifiers || field == Field::References)
                m_arrays[arrayCount++] = offset;
        }
        m_likes->setIndexQuickly(m_vm, kind, like);
        return like;
    }

    // It gets storage of its own when something is written to it.
    JSArray* emptyArray()
    {
        if (!m_emptyStructure) [[unlikely]]
            return constructEmptyArray(m_globalObject, nullptr);
        return JSArray::createWithButterfly(m_vm, nullptr, m_emptyStructure, m_state.emptyStorage->toButterfly());
    }

    JSGlobalObject* m_globalObject;
    VM& m_vm;
    LintHost* m_host;
    LintScopeState& m_state;
    const LintGlobalTable& m_table;
    // By the kind: what the variables are copies of. No plugin gets to see it.
    JSArray* m_likes { nullptr };
    Structure* m_emptyStructure { nullptr };
    unsigned m_firstId;
    PropertyOffset m_id { invalidOffset }, m_name { invalidOffset };
    std::array<PropertyOffset, 3> m_arrays;
};

// Makes the variables of the global scope that haven't been made.
void makeAllGlobals(JSGlobalObject* globalObject, LintHost* host)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    LintGlobalTable* table = globalTableOfFile(globalObject, host);
    RETURN_IF_EXCEPTION(scope, void());
    QuietVariableMaker maker(globalObject, host, *table);
    for (uint32_t i = 0; i < host->scopes.globals.size(); ++i) {
        if (host->scopes.globals[i])
            continue;
        maker.make(i);
        RETURN_IF_EXCEPTION(scope, void());
    }
}

// Calls `visit(name, variable)` for all variables of the global scope, in its order: what the libraries define, what the file declares, what
// the configuration defines, what the comments define. It goes by what the host knows: a plugin can have changed the variables, and
// written to `variables` and `set`. All of them have been made.
template<typename Visit>
void forEachGlobal(const LintScopeState& state, const Visit& visit)
{
    auto visitTable = [&](size_t from, size_t to) {
        for (size_t i = from; i < to; ++i) {
            JSValue variable = state.globals[i].get();
            if (!variable.isNull())
                visit(state.table->names->getIndexQuickly(i), variable);
        }
    };
    auto visitMentioned = [&](unsigned from, unsigned to) {
        for (unsigned i = from; i < to; ++i) {
            if (!state.mentionedAreInTable[i])
                visit(state.mentionedNames->getIndexQuickly(i), state.mentionedGlobals->getIndexQuickly(i));
        }
    };
    visitTable(0, state.table->libCount);
    visitMentioned(0, state.configuredStart);
    visitTable(state.table->libCount, state.globals.size());
    visitMentioned(state.configuredStart, state.mentionedGlobals->length());
}

// `variables` of the global scope. Null: an exception was thrown.
JSArray* allGlobals(JSGlobalObject* globalObject, LintHost* host)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    makeAllGlobals(globalObject, host);
    RETURN_IF_EXCEPTION(scope, nullptr);
    unsigned length = 0;
    forEachGlobal(host->scopes, [&](JSValue, JSValue) { ++length; });
    ObjectInitializationScope initializationScope(vm);
    Structure* structure = globalObject->arrayStructureForIndexingTypeDuringAllocation(ArrayWithContiguous);
    JSArray* all = JSArray::tryCreateUninitializedRestricted(initializationScope, structure, length);
    if (!all) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return nullptr;
    }
    unsigned at = 0;
    forEachGlobal(host->scopes, [&](JSValue, JSValue variable) { all->initializeIndexWithoutBarrier(initializationScope, at++, variable, structure->indexingType()); });
    return all;
}

// Puts all variables into `set` of the global scope, the first time.
void fillGlobalSet(JSGlobalObject* globalObject, LintHost* host)
{
    auto scope = DECLARE_THROW_SCOPE(globalObject->vm());
    LintScopeState& state = host->scopes;
    if (!state.fillsGlobalSet)
        return;
    makeAllGlobals(globalObject, host);
    RETURN_IF_EXCEPTION(scope, void());
    state.fillsGlobalSet = false;
    // `GlobalSet` in scope.js comes here before it writes. Only `Map.prototype.set.call(set, ..)` has put something there earlier, which stays.
    JSMap* set = state.globalSet.get();
    bool isEmpty = !set->size();
    forEachGlobal(state, [&](JSValue name, JSValue variable) {
        if (scope.exception()) [[unlikely]]
            return;
        if (!isEmpty) [[unlikely]] {
            bool has = set->has(globalObject, name);
            RETURN_IF_EXCEPTION(scope, void());
            if (has)
                return;
        }
        setInMap(globalObject, set, name, variable);
    });
    RETURN_IF_EXCEPTION(scope, void());
}

JSC_DEFINE_CUSTOM_GETTER(lintLazyVariablesOfGlobalScope, (JSGlobalObject*, EncodedJSValue thisValue, PropertyName name))
{
    JSGlobalObject* globalObject = LintHost::realmOfHolder(thisValue);
    if (!globalObject) [[unlikely]]
        return JSValue::encode(jsUndefined());
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    LintHost* host = LintHost::from(globalObject);
    // That of a file that is done.
    if (JSValue::decode(thisValue) != JSValue(host->scopes.globalScope.get()))
        return JSValue::encode(jsUndefined());
    JSArray* variables = allGlobals(globalObject, host);
    RETURN_IF_EXCEPTION(scope, {});
    lintReplaceCustomValue(vm, host, host->scopes.globalScope.get(), name, variables);
    return JSValue::encode(variables);
}

} // namespace

// `addGlobalVariables(set)`: see `fillGlobalSet`. `set`: that of the global scope. A plugin can have kept that of another file.
JSC_DEFINE_HOST_FUNCTION(jsLintAddGlobalVariables, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    LintHost* host = LintHost::from(globalObject);
    if (callFrame->argument(0) == JSValue(host->scopes.globalSet.get()))
        fillGlobalSet(globalObject, host);
    return JSValue::encode(jsUndefined());
}

// `globalVariable(name, set)`: the variable `name` of the global scope, as long as not all of them are in its `set`. One that nothing
// mentions is made. `undefined`: there's none, or all are in `set`.
JSC_DEFINE_HOST_FUNCTION(jsLintGlobalVariable, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    LintHost* host = LintHost::from(globalObject);
    LintScopeState& state = host->scopes;
    JSValue name = callFrame->argument(0);
    if (!state.fillsGlobalSet || !name.isString() || callFrame->argument(1) != JSValue(state.globalSet.get()))
        return JSValue::encode(jsUndefined());
    JSValue known = state.knownGlobals->get(globalObject, name);
    RETURN_IF_EXCEPTION(scope, {});
    if (!known.isUndefined())
        return JSValue::encode(known);
    auto text = asString(name)->value(globalObject);
    RETURN_IF_EXCEPTION(scope, {});
    LintGlobalTable* table = globalTableOfFile(globalObject, host);
    RETURN_IF_EXCEPTION(scope, {});
    auto index = table->indices.getOptional(text->get());
    if (!index)
        return JSValue::encode(jsUndefined());
    JSValue variable = state.globals[*index].get();
    if (variable)
        return JSValue::encode(variable.isNull() ? jsUndefined() : variable);
    RELEASE_AND_RETURN(scope, JSValue::encode(QuietVariableMaker(globalObject, host, *table).make(*index)));
}

// `scopes(classes, names, wantsFlags)` asks Rust for the scopes of the file that's being linted, whose nodes have been made, and returns
// `[scopeManager.scopes, nodeToScope, declaredVariables, flags, explicit]`.
// `flags`: a `Uint32Array` with the flags of each reference, if `wantsFlags`. `explicit`: each variable that `/* global */` comments
// name, followed by a list of where these comments start.
// `classes`: `[scopes, Variable, ImplicitLibVariable, definitions, Reference, globalSet]`, those of the scopes by the `ScopeKind` and those
// of the definitions by the `DeclarationKind`, and an empty `set` for the global scope. It has to be the same array each time.
// `names`: the configured globals.
// With typescript-eslint under ESLint `set` of the global scope is empty: see `globalVariable` and `addGlobalVariables`.
JSC_DEFINE_HOST_FUNCTION(jsLintScopes, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    auto outOfStep = [&] { return throwVMTypeError(globalObject, scope, "The scopes are not as expected"_s); };
    // An array without holes, which can be read without running anything a plugin could have changed.
    auto denseArray = [](JSValue value) -> JSArray* {
        JSArray* array = dynamicDowncast<JSArray>(value);
        for (unsigned i = 0; array && i < array->length(); ++i) {
            if (!array->canGetIndexQuickly(i))
                return nullptr;
        }
        return array;
    };

    LintHost* host = LintHost::from(globalObject);
    JSArray* layout = denseArray(callFrame->argument(0));
    JSArray* names = denseArray(callFrame->argument(1));
    if (!host->scopes.strings) {
        MarkedArgumentBuffer all;
        for (StringView text : StringView("arguments|readonly|writable|off|var|let|const|using|await using"_s).split('|'))
            all.append(jsOwnedString(vm, AtomString(text.span8()).impl()));
        if (all.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        JSArray* made = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), all);
        RETURN_IF_EXCEPTION(scope, {});
        host->scopes.strings.set(vm, host, made);
    }
    JSArray* strings = host->scopes.strings.get();
    JSArray* nodes = host->sourceCode.nodes.get();
    if (!layout || layout->length() != 6 || !nodes || !names || !host->isLinting())
        return outOfStep();
    constexpr uint32_t scopesOfFile = 9;
    LintSpan answer = Bun__Lint__ask(globalObject, scopesOfFile, nullptr, 0);
    std::span<const uint8_t> bytes { answer.ptr, answer.len };
    JSString* text = host->text();

    LintScopes message;
    if (!message.read(bytes, nodes->length(), names->length(), text->length()))
        return outOfStep();
    LintScopeMaker maker(globalObject, message, nodes, names, strings, text);

    LintScopeFlavor flavor = flavorOf(host);
    // oxlint defines all of them for each file.
    bool hasGlobalTable = flavor != LintScopeFlavor::Oxlint;
    if (!host->scopes.lazyVariables)
        host->scopes.lazyVariables.set(vm, host, CustomGetterSetter::create(vm, lintLazyVariablesOfGlobalScope, nullptr));
    LintScopeLayout& known = host->scopes.layoutOf(flavor);
    if (!known.classes)
        known.classes.set(vm, host, layout);
    if (known.classes.get() != layout)
        return outOfStep();
    maker.takeShapes(host, flavor);
    RETURN_IF_EXCEPTION(scope, {});
    for (const Shape& shape : maker.variableShapes) {
        if (!shape.like)
            continue;
        auto name = std::ranges::find(shape.program, static_cast<uint8_t>(Field::Name)) - shape.program.begin();
        if (name == static_cast<ptrdiff_t>(shape.program.size()) || (isValidOffset(maker.m_variableNameOffset) && maker.m_variableNameOffset != name))
            return outOfStep();
        maker.m_variableNameOffset = static_cast<PropertyOffset>(name);
    }
    auto* globalSet = dynamicDowncast<JSMap>(layout->getIndexQuickly(5));
    if (!globalSet || !maker.hasShapes())
        return outOfStep();
    maker.mapStructure = globalObject->mapStructure();
    maker.weakMapStructure = globalObject->weakMapStructure();
    maker.globalSetStructure = globalSet->structure();
    maker.leavesGlobalSetEmpty = hasGlobalTable;

    JSValue result = maker.make();
    RETURN_IF_EXCEPTION(scope, {});
    JSArray* made = asArray(result);
    JSArray* variables = asArray(made->getIndexQuickly(2));
    JSObject* globalScope = asObject(asArray(made->getIndexQuickly(1))->getIndexQuickly(0));
    host->scopes.globalScope.set(vm, host, globalScope);
    host->scopes.nodeToScope.set(vm, host, uncheckedDowncast<JSWeakMap>(made->getIndexQuickly(3)));
    host->scopes.declaredVariables.set(vm, host, uncheckedDowncast<JSWeakMap>(made->getIndexQuickly(4)));
    host->scopes.variables.set(vm, host, variables);
    host->scopes.variableWords = message.variables;
    host->scopes.declaredCount = message.declaredCount;
    if (hasGlobalTable) {
        // No plugin has seen the variables yet, so they are as they were made.
        auto ofGlobalScope = message.list(message.scope(0)[6]);
        JSArray* mentioned = maker.variablesOfGlobalScope();
        RETURN_IF_EXCEPTION(scope, {});
        host->scopes.mentionedGlobals.set(vm, host, mentioned);
        MarkedArgumentBuffer namesOfMentioned;
        for (unsigned i = 0; i < mentioned->length(); ++i)
            namesOfMentioned.append(asObject(mentioned->getIndexQuickly(i))->getDirect(maker.m_variableNameOffset));
        if (namesOfMentioned.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        JSArray* mentionedNames = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), namesOfMentioned);
        RETURN_IF_EXCEPTION(scope, {});
        host->scopes.mentionedNames.set(vm, host, mentionedNames);
        host->scopes.configuredStart = message.configuredStart;
        host->scopes.configuredEnd = message.configuredEnd;
        host->scopes.turnedOff = message.list(message.turnedOff);
        host->scopes.configuredNames.set(vm, host, names);
        host->scopes.tableId = message.globalsId;
        host->scopes.mentionedAreOfLib = Vector<bool>(ofGlobalScope.size(), [&](size_t i) { return (message.variable(ofGlobalScope[i])[6] >> 8 & shapeOfLibVariable) != 0; });
        JSMap* knownGlobals = maker.mapOfGlobalScope();
        RETURN_IF_EXCEPTION(scope, {});
        host->scopes.knownGlobals.set(vm, host, knownGlobals);
        host->scopes.globalSet.set(vm, host, maker.setOfGlobalScope());
        host->scopes.fillsGlobalSet = true;
        // `eslint-scope` has a plain `Map`, which can't make anything on demand.
        if (flavor == LintScopeFlavor::EslintScope) {
            fillGlobalSet(globalObject, host);
            RETURN_IF_EXCEPTION(scope, {});
            JSArray* all = allGlobals(globalObject, host);
            RETURN_IF_EXCEPTION(scope, {});
            globalScope->putDirect(vm, Identifier::fromString(vm, "variables"_s), all);
        }
    }

    // The program needs none of the objects by their numbers.
    JSArray* forProgram = tryCreateFilledLintArray(vm, globalObject, 5);
    if (!forProgram) [[unlikely]]
        return JSValue::encode(throwOutOfMemoryError(globalObject, scope));
    forProgram->setIndexQuickly(vm, 0, made->getIndexQuickly(0));
    forProgram->setIndexQuickly(vm, 1, made->getIndexQuickly(3));
    forProgram->setIndexQuickly(vm, 2, made->getIndexQuickly(4));
    if (callFrame->argument(2).toBoolean(globalObject)) {
        auto* flags = JSUint32Array::createUninitialized(globalObject, globalObject->typedArrayStructureWithTypedArrayType<TypeUint32>(), message.referenceCount);
        RETURN_IF_EXCEPTION(scope, {});
        for (uint32_t i = 0; i < message.referenceCount; ++i)
            flags->typedVector()[i] = message.reference(i)[1];
        forProgram->setIndexQuickly(vm, 3, flags);
    }
    MarkedArgumentBuffer explicitGlobals;
    for (uint32_t index : message.list(message.scope(0)[6])) {
        auto it = message.variable(index);
        if (!(it[6] & 16) || !message.isList(it[7]))
            continue;
        MarkedArgumentBuffer starts;
        for (uint32_t start : message.list(it[7]))
            starts.append(jsNumber(start));
        if (starts.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
        JSArray* list = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), starts);
        RETURN_IF_EXCEPTION(scope, {});
        explicitGlobals.append(variables->getIndexQuickly(index));
        explicitGlobals.append(list);
        if (explicitGlobals.hasOverflowed()) [[unlikely]] {
            throwOutOfMemoryError(globalObject, scope);
            return {};
        }
    }
    JSArray* explicitList = constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), explicitGlobals);
    RETURN_IF_EXCEPTION(scope, {});
    forProgram->setIndexQuickly(vm, 4, explicitList);
    return JSValue::encode(forProgram);
}

// `usedVariables()`: the indices of the variables that the file declares and for which a rule has set `eslintUsed`, or `undefined` if
// there are none.
JSC_DEFINE_HOST_FUNCTION(jsLintUsedVariables, (JSGlobalObject * globalObject, CallFrame*))
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    LintScopeState& state = LintHost::from(globalObject)->scopes;
    JSArray* variables = state.variables.get();
    if (!variables)
        return JSValue::encode(jsUndefined());
    Identifier eslintUsed = Identifier::fromString(vm, "eslintUsed"_s);
    MarkedArgumentBuffer used;
    for (uint32_t index = 0; index < state.declaredCount; ++index) {
        if (state.variableWords[size_t(index) * LintScopes::variableWords + 2] & isUsed)
            continue;
        JSValue value = lintGet(globalObject, variables->getIndexQuickly(index), eslintUsed);
        RETURN_IF_EXCEPTION(scope, (used.overflowCheckNotNeeded(), encodedJSValue()));
        if (value.toBoolean(globalObject))
            used.append(jsNumber(index));
    }
    if (used.hasOverflowed()) [[unlikely]] {
        throwOutOfMemoryError(globalObject, scope);
        return {};
    }
    if (used.isEmpty())
        return JSValue::encode(jsUndefined());
    RELEASE_AND_RETURN(scope, JSValue::encode(constructArray(globalObject, static_cast<ArrayAllocationProfile*>(nullptr), used)));
}

// `setScopeManager(manager)` keeps `sourceCode.scopeManager` of the file, which scope.js makes around what `scopes` returns.
JSC_DEFINE_HOST_FUNCTION(jsLintSetScopeManager, (JSGlobalObject * globalObject, CallFrame* callFrame))
{
    VM& vm = globalObject->vm();
    LintHost* host = LintHost::from(globalObject);
    if (JSObject* manager = callFrame->argument(0).getObject())
        host->scopes.manager.set(vm, host, manager);
    return JSValue::encode(jsUndefined());
}

// Adds what the program in src/lint/js_plugin/worker calls to its `native` object.
void addLintScopeFunctions(JSGlobalObject* globalObject, JSObject* native)
{
    addLintFunction(globalObject, native, "scopes"_s, 3, jsLintScopes);
    addLintFunction(globalObject, native, "globalVariable"_s, 2, jsLintGlobalVariable);
    addLintFunction(globalObject, native, "addGlobalVariables"_s, 1, jsLintAddGlobalVariables);
    addLintFunction(globalObject, native, "usedVariables"_s, 0, jsLintUsedVariables);
    addLintFunction(globalObject, native, "setScopeManager"_s, 1, jsLintSetScopeManager);
}

} // namespace Bun
