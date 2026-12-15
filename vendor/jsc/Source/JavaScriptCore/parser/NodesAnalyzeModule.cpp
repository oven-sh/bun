/*
 * Copyright (C) 2015 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 * 1. Redistributions of source code must retain the above copyright
 *    notice, this list of conditions and the following disclaimer.
 * 2. Redistributions in binary form must reproduce the above copyright
 *    notice, this list of conditions and the following disclaimer in the
 *    documentation and/or other materials provided with the distribution.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE INC. ``AS IS'' AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE
 * IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
 * PURPOSE ARE DISCLAIMED.  IN NO EVENT SHALL APPLE INC. OR
 * CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL,
 * EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO,
 * PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "Nodes.h"

#include "IdentifierInlines.h"
#include "JSCJSValueInlines.h"
#include "JSModuleRecord.h"
#include "ModuleAnalyzer.h"
#include "Options.h"
#include <wtf/text/MakeString.h>

namespace JSC {

static std::expected<RefPtr<ScriptFetchParameters>, std::tuple<ErrorType, String>> tryCreateAttributes(VM& vm, ImportAttributesListNode* attributesList)
{
    if (!attributesList)
        return RefPtr<ScriptFetchParameters> { };

    // https://tc39.es/proposal-import-attributes/#sec-AllImportAttributesSupported
    // Currently, only "type" is supported.
    std::optional<ScriptFetchParameters::Type> type;
#if USE(BUN_JSC_ADDITIONS)
    String hostDefinedImportType = String();
#endif
// Ignore unsupported attributes in Bun
#if !USE(BUN_JSC_ADDITIONS)
    for (auto& attribute : attributesList->attributes()) {
        SUPPRESS_UNCOUNTED_LOCAL UniquedStringImpl* key = std::get<0>(attribute);
        if (key != vm.propertyNames->type.impl())
            return makeUnexpected(std::tuple { ErrorType::SyntaxError, makeString("Import attribute \""_s, StringView { key }, "\" is not supported"_s) });
    }
#endif

    for (auto& attribute : attributesList->attributes()) {
        SUPPRESS_UNCOUNTED_LOCAL UniquedStringImpl* key = std::get<0>(attribute);
        SUPPRESS_UNCOUNTED_LOCAL UniquedStringImpl* value = std::get<1>(attribute);
        if (key == vm.propertyNames->type.impl()) {
            SUPPRESS_UNCOUNTED_ARG type = ScriptFetchParameters::parseType(value);

            if (type == ScriptFetchParameters::Type::Text && !Options::useImportText())
                type = std::nullopt;
            else if (type == ScriptFetchParameters::Type::CSS && !Options::useCSSModuleScripts())
                type = std::nullopt;

            if (!type)
                return makeUnexpected(std::tuple { ErrorType::TypeError, makeString("Import attribute type \""_s, StringView { value }, "\" is not valid"_s) });

#if USE(BUN_JSC_ADDITIONS)
            if (type.value() == ScriptFetchParameters::Type::HostDefined) {
                hostDefinedImportType = value;
            }
#endif
        }
    }

    if (type) {
#if USE(BUN_JSC_ADDITIONS)
        if (type.value() == ScriptFetchParameters::Type::HostDefined) {
            return RefPtr<ScriptFetchParameters>(ScriptFetchParameters::create(hostDefinedImportType));
        }
#endif

        return RefPtr<ScriptFetchParameters>(ScriptFetchParameters::create(type.value()));
    }
    return RefPtr<ScriptFetchParameters> {};
}

bool ScopeNode::analyzeModule(ModuleAnalyzer& analyzer)
{
    return m_statements->analyzeModule(analyzer);
}

bool SourceElements::analyzeModule(ModuleAnalyzer& analyzer)
{
    // In the module analyzer phase, only module declarations are included in the top-level SourceElements.
    for (StatementNode* statement = m_head; statement; statement = statement->next()) {
        ASSERT(statement->isModuleDeclarationNode());
        if (!static_cast<ModuleDeclarationNode*>(statement)->analyzeModule(analyzer))
            return false;
    }
    return true;
}

bool ImportDeclarationNode::analyzeModule(ModuleAnalyzer& analyzer)
{
    auto result = tryCreateAttributes(analyzer.vm(), attributesList());
    if (!result) {
        analyzer.fail(WTF::move(result.error()));
        return false;
    }

    VM& vm = analyzer.vm();
    auto moduleRequestType = result.value() ? result.value()->type() : ScriptFetchParameters::Type::JavaScript;
    SUPPRESS_UNCOUNTED_ARG Identifier moduleName = Identifier::fromUid(vm, m_moduleName->moduleName());
    analyzer.appendRequestedModule(moduleName, WTF::move(result.value()), m_phase);

    auto importEntryType = [&](ImportSpecifierNode* specifier) {
        if (specifier->importedName() == vm.propertyNames->starNamespacePrivateName.impl())
            return JSModuleRecord::ImportEntryType::Namespace;
        if (specifier->importedName() == vm.propertyNames->starSourcePrivateName.impl())
            return JSModuleRecord::ImportEntryType::Source;
        return JSModuleRecord::ImportEntryType::Single;
    };

    for (auto* specifier : m_specifierList->specifiers()) {
        SUPPRESS_UNCOUNTED_ARG analyzer.moduleRecord()->addImportEntry(JSModuleRecord::ImportEntry {
            importEntryType(specifier),
            m_phase,
            moduleRequestType,
            moduleName,
            Identifier::fromUid(vm, specifier->importedName()),
            Identifier::fromUid(vm, specifier->localName()),
        });
    }
    return true;
}

bool ExportAllDeclarationNode::analyzeModule(ModuleAnalyzer& analyzer)
{
    auto result = tryCreateAttributes(analyzer.vm(), attributesList());
    if (!result) {
        analyzer.fail(WTF::move(result.error()));
        return false;
    }

    auto moduleRequestType = result.value() ? result.value()->type() : ScriptFetchParameters::Type::JavaScript;
    SUPPRESS_UNCOUNTED_ARG Identifier moduleName = Identifier::fromUid(analyzer.vm(), m_moduleName->moduleName());
    analyzer.appendRequestedModule(moduleName, WTF::move(result.value()));
    analyzer.moduleRecord()->addStarExportEntry(moduleName, moduleRequestType);
    return true;
}

bool ExportDefaultDeclarationNode::analyzeModule(ModuleAnalyzer&)
{
    return true;
}

bool ExportLocalDeclarationNode::analyzeModule(ModuleAnalyzer&)
{
    return true;
}

bool ExportNamedDeclarationNode::analyzeModule(ModuleAnalyzer& analyzer)
{
    if (!m_moduleName)
        return true;

    VM& vm = analyzer.vm();
    auto result = tryCreateAttributes(vm, attributesList());
    if (!result) {
        analyzer.fail(WTF::move(result.error()));
        return false;
    }

    auto moduleRequestType = result.value() ? result.value()->type() : ScriptFetchParameters::Type::JavaScript;
    SUPPRESS_UNCOUNTED_ARG Identifier moduleName = Identifier::fromUid(vm, m_moduleName->moduleName());
    analyzer.appendRequestedModule(moduleName, WTF::move(result.value()));

    for (auto* specifier : m_specifierList->specifiers()) {
        // export { v } from "mod"
        //
        // In this case, no local variable names are imported into the current module.
        // "v" indirectly points the binding in "mod".
        //
        // export * as v from "mod"
        //
        // If it is namespace export, we should use createNamespace.
        if (specifier->localName() == vm.propertyNames->starNamespacePrivateName.impl())
            SUPPRESS_UNCOUNTED_ARG analyzer.moduleRecord()->addExportEntry(JSModuleRecord::ExportEntry::createNamespace(Identifier::fromUid(vm, specifier->exportedName()), moduleName, moduleRequestType));
        else
            SUPPRESS_UNCOUNTED_ARG analyzer.moduleRecord()->addExportEntry(JSModuleRecord::ExportEntry::createIndirect(Identifier::fromUid(vm, specifier->exportedName()), Identifier::fromUid(vm, specifier->localName()), moduleName, moduleRequestType));
    }
    return true;
}

} // namespace JSC
