/*
 * Copyright (C) 2026 Oven, Inc. All rights reserved.
 * SPDX-License-Identifier: BSD-2-Clause
 */

#pragma once

#if ENABLE(AOT)

#include "AOTCode.h"
#include "AOTFacts.h"
#include "AOTIRProgram.h"

namespace JSC { namespace AOT { namespace Typed {

enum class WalkNoteKind : uint8_t {
    ResolvedOperation,
    GenericOperation,
    TestThatRejoins,
    TestThatLeaves,
    TestThatThrows,
    CallNotInlined,
    ObjectBuilt,
    ObjectNotInFrame,
    ObjectStayedVirtual,
    LoopWalkedAgain,
    WayEnds,
};

enum class ObjectBuiltCause : uint8_t { None, Retained, Returned, Thrown, DiffersAtJoin, MayThrowUnderHandler, RetainedInLoop, Suspension, OperationNeedsCell };

struct WalkNote {
    WalkNoteKind kind { WalkNoteKind::GenericOperation };
    AccessKind access { AccessKind::Unknown };
    Opcode opcode { Opcode::Undefined };
    UnprovenCause cause { UnprovenCause::Unknown };
    ObjectBuiltCause objectBuilt { ObjectBuiltCause::None };
    AccessCost cost { AccessCost::ByName };
    uint16_t loopDepth { 0 };
    bool isOnUsualPath { true };
    Origin origin;
    FunctionID writtenIn;
    LayoutID layout;
    Origin neededAt;
    FunctionID neededIn;
    Wire::TypeOriginReason reason { Wire::TypeOriginReason::Unknown };
    Origin sourceAt;
    FunctionID sourceIn;
    BuiltinID sourceBuiltin;
    FunctionID sourceFunction;
    bool sourceIsCall { false };
    bool sourceIsOnUsualPath { true };
};

struct WalkNotes {
    CodeUnit unit;
    Vector<WalkNote> notes;
    uint32_t numberOfValuesInDouble { 0 };
};

// What the counts of accesses, calls and type tests need of a WalkNote.
struct CountedNote {
    FunctionID writtenIn;
    uint32_t position { 0 };
    AccessKind access { AccessKind::Unknown };
    WalkNoteKind kind { WalkNoteKind::GenericOperation };
    AccessCost cost { AccessCost::Free };
    bool isTypeTest { false };
};

constexpr bool isTypeTest(WalkNoteKind kind) { return kind == WalkNoteKind::TestThatRejoins || kind == WalkNoteKind::TestThatLeaves || kind == WalkNoteKind::TestThatThrows; }

constexpr bool isCounted(AccessKind kind)
{
    switch (kind) {
    case AccessKind::Read:
    case AccessKind::Store:
    case AccessKind::Define:
    case AccessKind::Has:
    case AccessKind::Delete:
    case AccessKind::Call:
    case AccessKind::Construct:
        return true;
    case AccessKind::Unknown:
    case AccessKind::Truthiness:
    case AccessKind::Equality:
    case AccessKind::Arithmetic:
    case AccessKind::Comparison:
    case AccessKind::Conversion:
    case AccessKind::TypeOf:
    case AccessKind::InstanceOf:
    case AccessKind::Iteration:
    case AccessKind::Spread:
        return false;
    }
    return false;
}

inline Wire::SourceLocation locationOf(const Program& program, const WalkNotes&, const WalkNote& note) { return program.at(note.writtenIn).locationAt(note.origin.position); }

} } } // namespace JSC::AOT::Typed

#endif // ENABLE(AOT)
