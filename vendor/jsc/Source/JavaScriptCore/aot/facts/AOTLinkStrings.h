/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTFacts.h"
#include "AOTFoldingOfConstants.h"
#include "AOTLinkFlow.h"
#include "AOTNameClass.h"

namespace JSC { namespace AOT { namespace Typed {

class BodyIndex;
class Walker;

using DefinitionsInScanOfStrings = ScopedLambda<BodyValue(ValueID)>;

void notePathsOfModulesReadInScan(const Program&, const BodyValue&, SummaryBeingMade&);
PropertyKeyID nameKeyOfAccessInScan(const Program&, PrimitiveKnownToFolding held, const BodyValue& definition, NOESCAPE const DefinitionsInScanOfStrings& definitionOf, Vector<uint32_t>& beginningsFound, StringID& beginning);
StringID textThatValueBeginsWith(const Program&, BodyValue definition, NOESCAPE const DefinitionsInScanOfStrings& definitionOf, Vector<uint32_t>& beginningsFound);
void finishListsOfStringsInScan(SummaryBeingMade&);

bool keyThatBeginsSoMayNamePrototypeLink(const Program&, const SummaryAccess&);

struct KeyAffixes {
    explicit operator bool() const { return !beginning.empty() || !ending.empty(); }
    bool mayMatch(std::span<const uint8_t> name) const;

    std::span<const uint8_t> beginning;
    std::span<const uint8_t> ending;
};

ValueID valueBetweenAffixes(const Program&, const BodyIndex&, ValueID key, KeyAffixes&);

KeyAffixes affixesOfKey(const Program&, const BodyIndex&, ValueID key);

void fillTablesOfStringsForFacts(const Program&, const ThinSummaries&, const LinkTables& linked, const LinkTables& held, FactTables&);


} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
