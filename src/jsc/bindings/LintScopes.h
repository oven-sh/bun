#pragma once

#include "root.h"

#include <JavaScriptCore/JSArray.h>
#include <JavaScriptCore/JSCellButterfly.h>
#include <JavaScriptCore/JSMap.h>
#include <JavaScriptCore/JSObject.h>
#include <JavaScriptCore/JSWeakMap.h>
#include <JavaScriptCore/WriteBarrier.h>
#include <array>
#include <span>
#include <wtf/HashMap.h>
#include <wtf/Vector.h>
#include <wtf/text/StringHash.h>
#include <wtf/text/WTFString.h>

namespace Bun {

// Whose objects the scopes of a file are. oxlint has those of typescript-eslint for every file, and adds the globals in its own way.
enum class LintScopeFlavor : uint8_t {
    TypeScript,
    EslintScope,
    Oxlint,
};

// How the objects of `eslint-scope`, or of `@typescript-eslint/scope-manager`, are laid out. It's the same for all files. A template is
// made when the first object needs it.
struct LintScopeLayout {
    // 18 kinds of scopes, 16 shapes of variables, 12 kinds of definitions, 2 shapes of references, `globalScope.implicit`, and
    // `reference.maybeImplicitGlobal`.
    static constexpr size_t templateCount = 18 + 16 + 12 + 2 + 1 + 1;

    // From src/lint/js_plugin/worker/scope.js: see `scopes` in LintScopes.cpp.
    JSC::WriteBarrier<JSC::JSArray> classes;
    // An object with the Structure of the objects, and with what is the same in all of them.
    std::array<JSC::WriteBarrier<JSC::JSObject>, templateCount> templates;
    // What goes into each property: a `Field`.
    std::array<WTF::Vector<uint8_t>, templateCount> programs;
};

// The variables that the libraries of TypeScript and the configuration define in the global scope, in its order. It's the same for all files
// with the same `id` and flavor. See `write_globals` in src/lint/js_plugin/scopes.rs.
struct LintGlobalTable {
    uint64_t id { 0 };
    LintScopeFlavor flavor { LintScopeFlavor::TypeScript };
    // Those of the libraries come first.
    uint32_t libCount { 0 };
    // Null: it's empty.
    JSC::WriteBarrier<JSC::JSArray> names;
    WTF::HashMap<WTF::String, uint32_t> indices;
    // What a variable is besides its name. Hundreds have the same.
    struct Kind {
        uint32_t flags, settings;
        bool operator==(const Kind&) const = default;
    };
    WTF::Vector<Kind> kinds;
    // The index in `kinds` of each.
    WTF::Vector<uint32_t> kindOf;
};

// The scopes of the file that's being linted. A member of LintHost. All but the layouts are null until a rule asks for the scopes.
struct LintScopeState {
    void endFile()
    {
        manager.clear();
        globalScope.clear();
        nodeToScope.clear();
        declaredVariables.clear();
        variables.clear();
        variableWords = {};
        declaredCount = 0;
        globalSet.clear();
        knownGlobals.clear();
        mentionedGlobals.clear();
        mentionedNames.clear();
        mentionedAreOfLib.clear();
        mentionedAreInTable.clear();
        configuredNames.clear();
        // It keeps its size: the collector can be looking at it.
        for (auto& it : globals)
            it.clear();
        table = nullptr;
        turnedOff = {};
        fillsGlobalSet = false;
    }

    // The caller holds the host's cell lock: `globals` grows.
    template<typename Visitor>
    void visit(Visitor& visitor)
    {
        visitor.append(globalSet);
        visitor.append(knownGlobals);
        visitor.append(mentionedGlobals);
        visitor.append(mentionedNames);
        visitor.append(configuredNames);
        for (auto& it : globals)
            visitor.append(it);
        for (auto& it : tables)
            visitor.append(it.names);
        visitor.append(lazyVariables);
        visitor.append(emptyStorage);
        visitor.append(manager);
        visitor.append(globalScope);
        visitor.append(nodeToScope);
        visitor.append(declaredVariables);
        visitor.append(variables);
        visitor.append(strings);
        for (auto& layout : layouts) {
            visitor.append(layout.classes);
            for (auto& it : layout.templates)
                visitor.append(it);
        }
    }

    // By `LintScopeFlavor`.
    std::array<LintScopeLayout, 3> layouts;
    LintScopeLayout& layoutOf(LintScopeFlavor flavor) { return layouts[static_cast<size_t>(flavor)]; }
    // `arguments`, the three settings of a global, the five kinds of a declaration.
    JSC::WriteBarrier<JSC::JSArray> strings;

    // `sourceCode.scopeManager`
    JSC::WriteBarrier<JSC::JSObject> manager;
    JSC::WriteBarrier<JSC::JSObject> globalScope;
    // From the block of a scope to an array of the scopes that have it, outermost first.
    JSC::WriteBarrier<JSC::JSWeakMap> nodeToScope;
    // From a node to an array of the variables that it declares.
    JSC::WriteBarrier<JSC::JSWeakMap> declaredVariables;

    // The variables as src/lint/js_plugin/scopes.rs numbers them, and what it says about each. The first `declaredCount` are those
    // that the file declares.
    JSC::WriteBarrier<JSC::JSArray> variables;
    std::span<const uint32_t> variableWords;
    uint32_t declaredCount { 0 };

    // The libraries of TypeScript and the configuration can define thousands of variables, and most files ask for a few names. So only those
    // that the file mentions are made with the scopes, the others when something asks for them.
    // `set` of the global scope. Plugins can write to it, so nothing is ever read from it. It's empty until something needs all of it.
    JSC::WriteBarrier<JSC::JSMap> globalSet;
    bool fillsGlobalSet { false };
    // From the name to the variable, for those of the global scope that were made with the scopes. No plugin can reach it or the next two.
    JSC::WriteBarrier<JSC::JSMap> knownGlobals;
    // The same variables in their order, their names, and whether each is one of a library.
    JSC::WriteBarrier<JSC::JSArray> mentionedGlobals;
    JSC::WriteBarrier<JSC::JSArray> mentionedNames;
    WTF::Vector<bool> mentionedAreOfLib;
    // Which of `mentionedGlobals` are there because the configuration has them: `ConfiguredVariables` in src/lint/js_plugin/scopes.rs.
    uint32_t configuredStart { 0 }, configuredEnd { 0 };
    // What the comments of the file turn off, as indices in `configuredNames`.
    std::span<const uint32_t> turnedOff;
    JSC::WriteBarrier<JSC::JSArray> configuredNames;

    // The rest is null or empty until something asks for a variable that the file doesn't mention.
    uint64_t tableId { 0 };
    LintGlobalTable* table { nullptr };
    // The variable of each entry of `table`. Empty: it hasn't been made. `null`: the file has no such variable, or has its own.
    WTF::Vector<JSC::WriteBarrier<JSC::Unknown>> globals;
    // Whether each of `mentionedGlobals` is in `globals`.
    WTF::Vector<bool> mentionedAreInTable;

    // What's in `variables` of the global scope until it's read. It's the same for all files.
    JSC::WriteBarrier<JSC::JSCell> lazyVariables;
    // What all empty arrays of variables share until something is written to them.
    JSC::WriteBarrier<JSC::JSCellButterfly> emptyStorage;
    // The last ones that files have used. The next one takes the place of the oldest.
    std::array<LintGlobalTable, 16> tables;
    size_t nextTable { 0 };
};

} // namespace Bun
