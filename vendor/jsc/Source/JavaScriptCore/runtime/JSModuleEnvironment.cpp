/*
 * Copyright (C) 2015-2021 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions
 * are met:
 *
 * 1.  Redistributions of source code must retain the above copyright
 *     notice, this list of conditions and the following disclaimer.
 * 2.  Redistributions in binary form must reproduce the above copyright
 *     notice, this list of conditions and the following disclaimer in the
 *     documentation and/or other materials provided with the distribution.
 * 3.  Neither the name of Apple Inc. ("Apple") nor the names of
 *     its contributors may be used to endorse or promote products derived
 *     from this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY APPLE AND ITS CONTRIBUTORS "AS IS" AND ANY
 * EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE IMPLIED
 * WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
 * DISCLAIMED. IN NO EVENT SHALL APPLE OR ITS CONTRIBUTORS BE LIABLE FOR ANY
 * DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES
 * (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES;
 * LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND
 * ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE OF
 * THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#include "config.h"
#include "JSModuleEnvironment.h"

#include "AOTModuleRecord.h"
#include "AbstractModuleRecord.h"
#include "CyclicModuleRecord.h"
#include "ExceptionHelpers.h"
#include "JSCInlines.h"
#include "JSLexicalEnvironmentInlines.h"
#include "JSModuleNamespaceObject.h"
#include "JSModuleRecord.h"
#include "SymbolTableInlines.h"

namespace JSC {

const ClassInfo JSModuleEnvironment::s_info = { "JSModuleEnvironment"_s, &Base::s_info, nullptr, nullptr, CREATE_METHOD_TABLE(JSModuleEnvironment) };

JSModuleEnvironment* JSModuleEnvironment::create(
    VM& vm, Structure* structure, JSScope* currentScope, SymbolTable* symbolTable, JSValue initialValue, AbstractModuleRecord* moduleRecord)
{
    // JSLexicalEnvironment has the storage to store the variable slots after the its class storage.
    // Because the offset of the variable slots are fixed in the JSLexicalEnvironment, inheritting these class and adding new member field is not allowed,
    // the new member will overlap the variable slots.
    // To keep the JSModuleEnvironment compatible to the JSLexicalEnvironment but add the new member to store the AbstractModuleRecord, we additionally allocate
    // the storage after the variable slots.
    //
    // JSLexicalEnvironment:
    //     [ JSLexicalEnvironment ][ variable slots ]
    //
    // JSModuleEnvironment:
    //     [ JSLexicalEnvironment ][ variable slots ][ module record ][ import slot count ][ import slots ]
    auto* sourceTextModule = dynamicDowncast<JSModuleRecord>(moduleRecord);
    unsigned importSlotCount = sourceTextModule ? sourceTextModule->importSlotCount() : 0;
    JSModuleEnvironment* result =
        new (
            NotNull,
            allocateCell<JSModuleEnvironment>(vm, JSModuleEnvironment::allocationSize(symbolTable, importSlotCount)))
        JSModuleEnvironment(vm, structure, currentScope, symbolTable, initialValue, moduleRecord, importSlotCount);
    result->finishCreation(vm);
    return result;
}

inline JSModuleEnvironment::JSModuleEnvironment(VM& vm, Structure* structure, JSScope* currentScope, SymbolTable* symbolTable, JSValue initialValue, AbstractModuleRecord* moduleRecord, unsigned importSlotCount)
    : Base(vm, structure, currentScope, symbolTable, initialValue)
{
    moduleRecordSlot().setWithoutWriteBarrier(moduleRecord);
    importSlotCountSlot() = importSlotCount;
    for (unsigned i = 0; i < importSlotCount; ++i)
        importSlot(i).clear();
}

JSModuleEnvironment* JSModuleEnvironment::fillImportSlot(JSGlobalObject* globalObject, JSScope* scope, unsigned depth, ScopeOffset slot)
{
    for (unsigned i = 0; i < depth; ++i)
        scope = scope->next();
    auto* importer = uncheckedDowncast<JSModuleEnvironment>(scope);
    unsigned index = slot.offset() - importSlotScopeOffset(importer->symbolTable(), 0).offset();
    if (JSModuleEnvironment* environment = importer->importSlot(index).get())
        return environment;
    return uncheckedDowncast<JSModuleRecord>(importer->moduleRecord())->fillImportSlot(globalObject, index);
}

template<typename Visitor>
void JSModuleEnvironment::visitChildrenImpl(JSCell* cell, Visitor& visitor)
{
    JSModuleEnvironment* thisObject = uncheckedDowncast<JSModuleEnvironment>(cell);
    ASSERT_GC_OBJECT_INHERITS(thisObject, info());
    Base::visitChildren(thisObject, visitor);
    visitor.appendValues(thisObject->variables(), thisObject->symbolTable()->scopeSize());
    visitor.append(thisObject->moduleRecordSlot());
    for (unsigned i = 0; i < thisObject->importSlotCount(); ++i)
        visitor.append(thisObject->importSlot(i));
}

DEFINE_VISIT_CHILDREN(JSModuleEnvironment);

bool JSModuleEnvironment::isFunctionDeclarationSlot(ScopeOffset offset)
{
    auto* record = dynamicDowncast<JSModuleRecord>(moduleRecord());
    return record && record->isFunctionDeclarationSlot(offset);
}

JSValue JSModuleEnvironment::readVariable(VM& vm, ScopeOffset offset)
{
    JSValue value = variableAt(offset).get();
    if (value) [[likely]]
        return value;
    if (auto* record = dynamicDowncast<JSModuleRecord>(moduleRecord()))
        return record->readFunctionDeclarationSlot(vm, this, offset);
    return { };
}

JSValue JSModuleEnvironment::readLazyClosureVar(VM& vm, JSObject* scope, ScopeOffset offset)
{
    auto* environment = uncheckedDowncast<JSLexicalEnvironment>(scope);
    RELEASE_ASSERT(environment->isValidScopeOffset(offset));
    if (auto* moduleEnvironment = dynamicDowncast<JSModuleEnvironment>(environment))
        return moduleEnvironment->readVariable(vm, offset);
    return environment->variableAt(offset).get();
}

bool JSModuleEnvironment::getOwnPropertySlot(JSObject* cell, JSGlobalObject* globalObject, PropertyName propertyName, PropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);
    JSModuleEnvironment* thisObject = uncheckedDowncast<JSModuleEnvironment>(cell);
    AbstractModuleRecord* requestedModule = nullptr;
    AbstractModuleRecord::Resolution resolution = thisObject->moduleRecord()->resolveImport(globalObject, Identifier::fromUid(vm, propertyName.uid()), &requestedModule);
    RETURN_IF_EXCEPTION(scope, false);
    if (resolution.type == AbstractModuleRecord::Resolution::Type::Resolved) {
#if USE(BUN_JSC_ADDITIONS)
        if (resolution.isLiveExport(vm)) [[unlikely]] {
            JSValue value = jsUndefined();
            if (slot.internalMethodType() == PropertySlot::InternalMethodType::Get || slot.internalMethodType() == PropertySlot::InternalMethodType::GetOwnProperty) {
                if (requestedModule == resolution.moduleRecord)
                    value = resolution.moduleRecord->getLiveExport(globalObject, resolution.localName);
                else
                    value = resolution.moduleRecord->getReexportedLiveExport(globalObject, resolution.localName);
                RETURN_IF_EXCEPTION(scope, false);
            }
            slot.setValue(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly, value);
            return true;
        }
        if (resolution.isNamespaceOfCompiledOriginal(vm)) [[unlikely]] {
            JSValue value = jsUndefined();
            if (slot.internalMethodType() == PropertySlot::InternalMethodType::Get || slot.internalMethodType() == PropertySlot::InternalMethodType::GetOwnProperty) {
                value = resolution.moduleRecord->getModuleNamespace(globalObject);
                RETURN_IF_EXCEPTION(scope, false);
            }
            slot.setValue(thisObject, PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly, value);
            return true;
        }
#endif
#if ENABLE(AOT)
        if (auto* compiled = AOT::compiledModule(vm, resolution.moduleRecord)) {
            bool isRead = slot.internalMethodType() == PropertySlot::InternalMethodType::Get || slot.internalMethodType() == PropertySlot::InternalMethodType::GetOwnProperty;
            JSValue value = jsUndefined();
            if (isRead) {
                // This module was linked while the getter of the export runs. There is no value before the getter returns.
                auto* importer = dynamicDowncast<CyclicModuleRecord>(thisObject->moduleRecord());
                if (importer && importer->wasLinkedWithoutLazyExport() && AOT::ModuleRecord::isReadingDeferredExport(resolution)) [[unlikely]] {
                    throwVMError(globalObject, scope, createTDZError(globalObject, StringView(resolution.localName.string())));
                    return false;
                }
                value = resolution.localName == vm.propertyNames->starNamespacePrivateName
                    ? JSValue(compiled->moduleNamespaceObject(globalObject, ModulePhase::Evaluation))
                    : compiled->readExport(globalObject, resolution.localName, resolution.compiledExportIndex);
                RETURN_IF_EXCEPTION(scope, false);
            }
            slot.setValue(thisObject, static_cast<unsigned>(PropertyAttribute::DontDelete | PropertyAttribute::ReadOnly), value);
            return true;
        }
#endif
        // When resolveImport resolves the resolution, the imported module environment must have the binding.
        JSModuleEnvironment* importedModuleEnvironment = resolution.moduleRecord->environmentForBinding(resolution.localName);
        PropertySlot redirectSlot(importedModuleEnvironment, PropertySlot::InternalMethodType::Get);
        bool result = importedModuleEnvironment->methodTable()->getOwnPropertySlot(importedModuleEnvironment, globalObject, resolution.localName, redirectSlot);
        ASSERT_UNUSED(result, result);
        ASSERT(redirectSlot.isValue());
        JSValue value = redirectSlot.getValue(globalObject, resolution.localName);
        scope.assertNoException();
        slot.setValue(thisObject, redirectSlot.attributes(), value);
        return true;
    }
    if (!Base::getOwnPropertySlot(thisObject, globalObject, propertyName, slot))
        return false;
    if (slot.isValue() && slot.slotBase() == thisObject && !slot.getValue(globalObject, propertyName)) [[unlikely]] {
        SymbolTableEntry::Fast entry = thisObject->symbolTable()->get(propertyName.uid());
        if (!entry.isNull() && thisObject->isValidScopeOffset(entry.scopeOffset())) {
            if (JSValue value = thisObject->readVariable(vm, entry.scopeOffset()))
                slot.setValue(thisObject, slot.attributes(), value);
        }
    }
    return true;
}

void JSModuleEnvironment::getOwnSpecialPropertyNames(JSObject* cell, JSGlobalObject*, PropertyNameArrayBuilder& propertyNamesArray, DontEnumPropertiesMode)
{
    JSModuleEnvironment* thisObject = uncheckedDowncast<JSModuleEnvironment>(cell);
    if (propertyNamesArray.includeStringProperties()) {
        for (const auto& pair : thisObject->moduleRecord()->importEntries()) {
            const AbstractModuleRecord::ImportEntry& importEntry = pair.value;
            if (importEntry.type == AbstractModuleRecord::ImportEntryType::Single
#if USE(BUN_JSC_ADDITIONS)
                || importEntry.type == AbstractModuleRecord::ImportEntryType::SingleTypeScript
#endif
            )
                propertyNamesArray.add(importEntry.localName);
        }
    }
}

bool JSModuleEnvironment::put(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, JSValue value, PutPropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSModuleEnvironment* thisObject = uncheckedDowncast<JSModuleEnvironment>(cell);
    // All imported bindings are immutable.
    AbstractModuleRecord::Resolution resolution = thisObject->moduleRecord()->resolveImport(globalObject, Identifier::fromUid(vm, propertyName.uid()));
    RETURN_IF_EXCEPTION(scope, false);
    if (resolution.type == AbstractModuleRecord::Resolution::Type::Resolved) {
        throwTypeError(globalObject, scope, ReadonlyPropertyWriteError);
        return false;
    }
    RELEASE_AND_RETURN(scope, Base::put(thisObject, globalObject, propertyName, value, slot));
}

bool JSModuleEnvironment::deleteProperty(JSCell* cell, JSGlobalObject* globalObject, PropertyName propertyName, DeletePropertySlot& slot)
{
    VM& vm = globalObject->vm();
    auto scope = DECLARE_THROW_SCOPE(vm);

    JSModuleEnvironment* thisObject = uncheckedDowncast<JSModuleEnvironment>(cell);
    // All imported bindings are immutable.
    AbstractModuleRecord::Resolution resolution = thisObject->moduleRecord()->resolveImport(globalObject, Identifier::fromUid(vm, propertyName.uid()));
    RETURN_IF_EXCEPTION(scope, false);
    if (resolution.type == AbstractModuleRecord::Resolution::Type::Resolved)
        return false;
    return Base::deleteProperty(thisObject, globalObject, propertyName, slot);
}

} // namespace JSC
