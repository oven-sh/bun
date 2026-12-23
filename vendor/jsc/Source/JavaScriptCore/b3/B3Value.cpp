/*
 * Copyright (C) 2015-2023 Apple Inc. All rights reserved.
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
#include "B3Value.h"

#if ENABLE(B3_JIT)

#include "B3ArgumentRegValue.h"
#include "B3AtomicValue.h"
#include "B3BasicBlockInlines.h"
#include "B3BottomProvider.h"
#include "B3BulkMemoryValue.h"
#include "B3CCallValue.h"
#include "B3FenceValue.h"
#include "B3MemoryValue.h"
#include "B3OriginDump.h"
#include "B3ProcedureInlines.h"
#include "B3SlotBaseValue.h"
#include "B3ValueInlines.h"
#include "B3ValueKeyInlines.h"
#include "B3WasmArrayGetValue.h"
#include "B3WasmArrayLengthValue.h"
#include "B3WasmArrayNewValue.h"
#include "B3WasmArraySetValue.h"
#include "B3WasmBoundsCheckValue.h"
#include "B3WasmRefTypeCheckValue.h"
#include "B3WasmStructGetValue.h"
#include "B3WasmStructNewValue.h"
#include "B3WasmStructSetValue.h"
#include <array>
#include <optional>
#include <wtf/Borrow.h>
#include <wtf/CommaPrinter.h>
#include <wtf/ListDump.h>
#include <wtf/SmallSet.h>
#include <wtf/StackTrace.h>
#include <wtf/StringPrintStream.h>
#include <wtf/TZoneMallocInlines.h>
#include <wtf/Vector.h>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

namespace JSC::B3 {

WTF_MAKE_SEQUESTERED_ARENA_ALLOCATED_IMPL(Value);

#if ASSERT_ENABLED
namespace B3ValueInternal {
constexpr bool alwaysDumpConstructionSite = false;
}

String Value::generateCompilerConstructionSite()
{
    StringPrintStream s;
    static constexpr int framesToShow = 15;
    static constexpr int framesToSkip = 0;
    void* samples[framesToShow + framesToSkip];
    int frames = framesToShow + framesToSkip;

    WTFGetBacktrace(samples, &frames);
    if (frames > framesToSkip)
        frames -= framesToSkip;
    StackTraceSymbolResolver stackTrace({ samples + framesToSkip, static_cast<size_t>(frames) });

    s.print("[");
    int printed = 0;
    stackTrace.forEach([&] (unsigned, void*, const char* cName) {
        if (printed > 10)
            return;
        auto name = String::fromUTF8(cName);
        if (name.contains("JSC::Wasm::OMGIRGenerator::emit"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::add"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::create"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::end"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::set"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::get"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::insert"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::constant("_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::fixup"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::load"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::store"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::atomic"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::trunc"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::sanitize"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::restore"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::connect"_s)
            || name.contains("JSC::Wasm::OMGIRGenerator::prepare"_s)) {
            if (name.contains(">::add"_s)
                || name.contains(">::translate"_s)
                || name.contains(">::inlineEnsure"_s)
                || name.contains(">::KeyValuePairTraits"_s))
                return;
            if (printed)
                s.print("|");
            s.print(name.left(name.find('(')));
            ++printed;
        }
    });
    s.print("]");
    return s.toString();
}
#endif

const char* const Value::dumpPrefix = "b@";
void DeepValueDump::dump(PrintStream& out) const
{
    if (m_value)
        m_value->deepDump(m_proc, out);
    else
        out.print("<null>");
}

Value::~Value()
{
    if (m_numChildren == VarArgs)
        std::bit_cast<Vector<Value*, 3> *>(childrenAlloc())->Vector<Value*, 3>::~Vector();
}

void Value::replaceWithIdentity(Value* value)
{
    // This is a bit crazy. It does an in-place replacement of whatever Value subclass this is with
    // a plain Identity Value. We first collect all of the information we need, then we destruct the
    // previous value in place, and then we construct the Identity Value in place.

    RELEASE_ASSERT(m_type == value->m_type);
    ASSERT(value != this);

    if (m_type == Void)
        replaceWithNopIgnoringType();
    else
        replaceWith(Identity, m_type, this->owner, value);
}

void Value::replaceWithBottom(InsertionSet& insertionSet, size_t index)
{
    replaceWithBottom(BottomProvider(insertionSet, index));
}

void Value::replaceWithNop()
{
    RELEASE_ASSERT(m_type == Void);
    replaceWithNopIgnoringType();
}

void Value::replaceWithNopIgnoringType()
{
    replaceWith(Nop, Void, this->owner);
}

void Value::replaceWithPhi()
{
    if (m_type == Void) {
        replaceWithNop();
        return;
    }

    replaceWith(Phi, m_type, this->owner);
}

void Value::replaceWithJump(BasicBlock* owner, FrequentedBlock target)
{
    RELEASE_ASSERT(owner->last() == this);
    replaceWith(Jump, Void, this->owner);
    owner->setSuccessors(target);
}

void Value::replaceWithOops(BasicBlock* owner)
{
    RELEASE_ASSERT(owner->last() == this);
    replaceWith(Oops, Void, this->owner);
    owner->clearSuccessors();
}

void Value::replaceWithJump(FrequentedBlock target)
{
    replaceWithJump(owner, target);
}

void Value::replaceWithOops()
{
    replaceWithOops(owner);
}

void Value::replaceWith(Kind kind, Type type, BasicBlock* owner)
{
    unsigned index = m_index;
    bool isInArena = m_isInArena;

    this->~Value();

    new (this) Value(kind, type, m_origin);

    this->m_index = index;
    this->owner = owner;
    m_isInArena = isInArena;
}

void Value::replaceWith(Kind kind, Type type, BasicBlock* owner, Value* value)
{
    unsigned index = m_index;
    bool isInArena = m_isInArena;

    this->~Value();

    new (this) Value(kind, type, m_origin, value);

    this->m_index = index;
    this->owner = owner;
    m_isInArena = isInArena;
}

void Value::dump(PrintStream& out) const
{
    bool isConstant = false;

    switch (opcode()) {
    case Const32:
        out.print("$", asInt32(), "(");
        isConstant = true;
        break;
    case Const64:
        out.print("$", asInt64(), "(");
        isConstant = true;
        break;
    case Const128: {
        v128_t vector = asV128();
        out.print("$", vector.u64x2[0], vector.u64x2[1], "(");
        isConstant = true;
        break;
    }
    case ConstFloat:
        out.print("$", asFloat(), "(");
        isConstant = true;
        break;
    case ConstDouble:
        out.print("$", asDouble(), "(");
        isConstant = true;
        break;
    default:
        break;
    }
    
    out.print(dumpPrefix, m_index);

    if (isConstant)
        out.print(")");
}

void Value::dumpChildren(CommaPrinter& comma, PrintStream& out) const
{
    for (Value* child : children())
        out.print(comma, pointerDump(child));
}

void Value::deepDump(const Procedure* proc, PrintStream& out) const
{
    if (proc && m_type.isTuple())
        out.print(listDump(borrow(proc->tupleForType(m_type))));
    else
        out.print(m_type);
    out.print(" "_s, dumpPrefix, m_index, " = "_s, m_kind);

    out.print("("_s);
    CommaPrinter comma;
    dumpChildren(comma, out);

    dumpMeta(comma, out);

    {
        auto string = toUTF8CString(effects());
        if (string.length())
            out.print(comma, string);
    }

    if (m_origin)
        out.print(comma, OriginDump(proc, m_origin));

#if ASSERT_ENABLED
    if constexpr (B3ValueInternal::alwaysDumpConstructionSite) {
        if (!m_compilerConstructionSite.isEmpty())
            out.print(comma, compilerConstructionSite());
    }
#endif

    out.print(")"_s);
}

void Value::dumpSuccessors(const BasicBlock* block, PrintStream& out) const
{
    // Note that this must not crash if we have the wrong number of successors, since someone
    // debugging a number-of-successors bug will probably want to dump IR!
    
    if (opcode() == Branch && block->numSuccessors() == 2) {
        out.print("Then:", block->taken(), ", Else:", block->notTaken());
        return;
    }
    
    out.print(listDump(block->successors()));
}

Value* Value::negConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::addConstant(Procedure&, int32_t) const
{
    return nullptr;
}

Value* Value::addConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::subConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::mulConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::mulHighConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::uMulHighConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::checkAddConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::checkSubConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::checkMulConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::checkNegConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::divConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::uDivConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::modConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::uModConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::fMinConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::fMaxConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::bitAndConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::bitOrConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::bitXorConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::shlConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::sShrConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::zShrConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::rotRConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::rotLConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::bitwiseCastConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::iToDConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::iToFConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::doubleToFloatConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::floatToDoubleConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::absConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::ceilConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::floorConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::fTruncConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::sqrtConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::purifyNaNConstant(Procedure&) const
{
    return nullptr;
}

Value* Value::vectorAndConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::vectorOrConstant(Procedure&, const Value*) const
{
    return nullptr;
}

Value* Value::vectorXorConstant(Procedure&, const Value*) const
{
    return nullptr;
}

TriState Value::equalConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::notEqualConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::lessThanConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::greaterThanConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::lessEqualConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::greaterEqualConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::aboveConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::belowConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::aboveEqualConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::belowEqualConstant(const Value*) const
{
    return TriState::Indeterminate;
}

TriState Value::equalOrUnorderedConstant(const Value*) const
{
    return TriState::Indeterminate;
}

Value* Value::invertedCompare(Procedure& proc) const
{
    if (numChildren() != 2)
        return nullptr;
    if (std::optional<Opcode> invertedOpcode = B3::invertedCompare(opcode(), child(0)->type())) {
        ASSERT(!kind().hasExtraBits());
        return proc.add<Value>(*invertedOpcode, type(), origin(), child(0), child(1));
    }
    return nullptr;
}

bool Value::isRounded() const
{
    ASSERT(type().isFloat());
    switch (opcode()) {
    case Floor:
    case Ceil:
    case FTrunc:
    case IToD:
    case IToF:
        return true;

    case ConstDouble: {
        double value = asDouble();
        return std::isfinite(value) && value == ceil(value);
    }

    case ConstFloat: {
        float value = asFloat();
        return std::isfinite(value) && value == ceilf(value);
    }

    default:
        return false;
    }
}

static bool returnsBool(const Value* value, SmallSet<const Value*>& booleans, SmallSet<const Value*>& others)
{
    if (value->type() != Int32)
        return false;

    auto ask = [&](unsigned index) {
        return returnsBool(value->child(index), booleans, others);
    };
    auto answerOnce = [&](NOESCAPE const Invocable<bool()> auto& compute) {
        if (booleans.contains(value))
            return true;
        if (others.contains(value))
            return false;
        bool result = compute();
        (result ? booleans : others).add(value);
        return result;
    };
    switch (value->opcode()) {
    case Const32:
        return value->asInt32() == 0 || value->asInt32() == 1;
    case BitAnd:
        return answerOnce([&] { return ask(0) || ask(1); });
    case BitOr:
    case BitXor:
        return answerOnce([&] { return ask(0) && ask(1); });
    case Select:
        return answerOnce([&] { return ask(1) && ask(2); });
    case Identity:
        return ask(0);
    case Equal:
    case NotEqual:
    case LessThan:
    case GreaterThan:
    case LessEqual:
    case GreaterEqual:
    case Above:
    case Below:
    case AboveEqual:
    case BelowEqual:
    case EqualOrUnordered:
    case AtomicWeakCAS:
        return true;
    case Phi:
        // FIXME: We should have a story here.
        // https://bugs.webkit.org/show_bug.cgi?id=150725
        return false;
    default:
        return false;
    }
}

bool Value::returnsBool() const
{
    SmallSet<const Value*> booleans;
    SmallSet<const Value*> others;
    return B3::returnsBool(this, booleans, others);
}

TriState Value::asTriState() const
{
    switch (opcode()) {
    case Const32:
        return triState(!!asInt32());
    case Const64:
        return triState(!!asInt64());
    case ConstDouble:
        // Use "!= 0" to really emphasize what this mean with respect to NaN and such.
        return triState(asDouble() != 0);
    case ConstFloat:
        return triState(asFloat() != 0.);
    default:
        return TriState::Indeterminate;
    }
}

namespace {

// Effects for an opcode that don't depend on per-Value data. Effects::invalid() means
// value-dependent (handled by effectsSlow()). The traps suffix is applied by effects()/effectsSlow(),
// not here.
constexpr Effects constantEffectsForOpcode(Opcode opcode)
{
    Effects result = Effects::none();
    switch (opcode) {
    case Load8Z:
    case Load8S:
    case Load16Z:
    case Load16S:
    case Load:
    case Store8:
    case Store16:
    case Store:
    case MemoryMove:
    case MemoryFill8:
    case MemoryFill16:
    case MemoryFill32:
    case MemoryFill64:
    case MemoryFill128:
    case AtomicWeakCAS:
    case AtomicStrongCAS:
    case AtomicXchgAdd:
    case AtomicXchgAnd:
    case AtomicXchgOr:
    case AtomicXchgSub:
    case AtomicXchgXor:
    case AtomicXchg:
    case Fence:
    case CCall:
    case Patchpoint:
    case WasmBoundsCheck:
    case WasmStructGet:
    case WasmStructSet:
    case WasmStructNew:
    case WasmArrayGet:
    case WasmArraySet:
    case WasmArrayNew:
    case WasmArrayLength:
        return Effects::invalid();
    case Div:
    case UDiv:
    case Mod:
    case UMod:
        result.controlDependent = true;
        break;
    case WasmAddress:
        result.readsPinned = true;
        break;
    case CheckAdd:
    case CheckSub:
    case CheckMul:
    case Check:
        result = Effects::forCheck();
        break;
    case WasmRefCast:
        result.reads = HeapRange::top();
        result.controlDependent = true;
        result.exitsSideways = true;
        break;
    case WasmRefTest:
        result.reads = HeapRange::top();
        result.controlDependent = true;
        break;
    case Upsilon:
    case Set:
        result.writesLocalState = true;
        break;
    case Phi:
    case Get:
        result.readsLocalState = true;
        break;
    case Jump:
    case Branch:
    case Switch:
    case Return:
    case Oops:
    case EntrySwitch:
        result.terminal = true;
        break;
    default:
        // Most opcodes (arithmetic, vectors, constants, conversions) have no effects.
        break;
    }
    return result;
}

// The fast path in Value::effects() returns table entries without the traps suffix, which is only
// sound if every trapping opcode with constant effects already subsumes it.
constexpr bool constantEffectsTableIsTrapSafe()
{
    for (unsigned i = 0; i < numberOfB3Opcodes; ++i) {
        Opcode opcode = static_cast<Opcode>(i);
        Effects entry = constantEffectsForOpcode(opcode);
        if (entry.isValid() && Kind(opcode).hasTraps() && !(entry.exitsSideways && entry.reads == HeapRange::top()))
            return false;
    }
    return true;
}
static_assert(constantEffectsTableIsTrapSafe(),
    "Trapping opcodes with constant effects must already set exitsSideways and reads=top.");

} // anonymous namespace

const std::array<Effects, numberOfB3Opcodes> constantEffectsTable = ([] {
    std::array<Effects, numberOfB3Opcodes> table { };
    for (unsigned i = 0; i < numberOfB3Opcodes; ++i)
        table[i] = constantEffectsForOpcode(static_cast<Opcode>(i));
    return table;
}());

Effects Value::effectsSlow() const
{
    Effects result;
    switch (opcode()) {
    case Load8Z:
    case Load8S:
    case Load16Z:
    case Load16S:
    case Load: {
        const MemoryValue* memory = as<MemoryValue>();
        result.reads = memory->range();
        if (memory->hasFence()) {
            result.writes = memory->fenceRange();
            result.fence = true;
        }
        result.controlDependent = memory->controlDependent();
        result.readsMutability = memory->readsMutability();
        break;
    }
    case Store8:
    case Store16:
    case Store: {
        const MemoryValue* memory = as<MemoryValue>();
        result.writes = memory->range();
        if (memory->hasFence()) {
            result.reads = memory->fenceRange();
            result.fence = true;
        }
        result.controlDependent = memory->controlDependent();
        break;
    }
    case MemoryMove: {
        const auto* memory = as<BulkMemoryValue>();
        result.reads = memory->readRange();
        result.writes = memory->writeRange();
        result.controlDependent = true;
        break;
    }
    case MemoryFill8:
    case MemoryFill16:
    case MemoryFill32:
    case MemoryFill64:
    case MemoryFill128: {
        const auto* memory = as<BulkMemoryValue>();
        result.writes = memory->writeRange();
        result.controlDependent = true;
        break;
    }
    case AtomicWeakCAS:
    case AtomicStrongCAS:
    case AtomicXchgAdd:
    case AtomicXchgAnd:
    case AtomicXchgOr:
    case AtomicXchgSub:
    case AtomicXchgXor:
    case AtomicXchg: {
        const AtomicValue* atomic = as<AtomicValue>();
        result.reads = atomic->range() | atomic->fenceRange();
        result.writes = atomic->range() | atomic->fenceRange();
        if (atomic->hasFence())
            result.fence = true;
        result.controlDependent = true;
        break;
    }
    case Fence: {
        const FenceValue* fence = as<FenceValue>();
        result.reads = fence->read;
        result.writes = fence->write;
        result.fence = true;
        break;
    }
    case CCall:
        result = as<CCallValue>()->effects;
        break;
    case Patchpoint:
        result = as<PatchpointValue>()->effects;
        break;
    case WasmBoundsCheck:
        switch (as<WasmBoundsCheckValue>()->boundsType()) {
        case WasmBoundsCheckValue::Type::Pinned:
            result.readsPinned = true;
            break;
        case WasmBoundsCheckValue::Type::Maximum:
            break;
        }
        result.exitsSideways = true;
        result.reads = HeapRange::top();
        break;
#if ENABLE(WEBASSEMBLY)
    case WasmStructGet: {
        const auto* derived = as<WasmStructGetValue>();
        result.reads = derived->range();
        result.controlDependent = true;
        result.readsMutability = derived->mutability();
        break;
    }
    case WasmStructSet: {
        const auto* derived = as<WasmStructSetValue>();
        result.writes = derived->range();
        result.controlDependent = true;
        break;
    }
    case WasmArrayGet: {
        const auto* derived = as<WasmArrayGetValue>();
        result.reads = derived->range();
        result.controlDependent = true;
        result.readsMutability = derived->mutability();
        break;
    }
    case WasmArraySet: {
        const auto* derived = as<WasmArraySetValue>();
        result.writes = derived->range();
        result.controlDependent = true;
        break;
    }
    case WasmArrayLength:
        result.reads = as<WasmArrayLengthValue>()->range();
        result.controlDependent = true;
        result.readsMutability = Mutability::Immutable;
        break;
    case WasmStructNew:
    case WasmArrayNew:
        // Allocation can trap and can trigger GC, so it reads everything and exits sideways. It
        // only stores into the object it just produced, which nothing loaded earlier can alias, so
        // it need not clobber cached field loads. What it must clobber is the collector state a
        // triggered GC updates: the barrier threshold and the mutator-fence flag. Every allocation
        // site is followed by a mutator fence that branches on that flag and full-clobbers when
        // set, so keeping the flag's load from being hoisted above the allocation is what makes
        // the narrow write range sound for everything else, including cached cell states.
        result.reads = HeapRange::top();
        result.writes = opcode() == WasmStructNew ? as<WasmStructNewValue>()->range() : as<WasmArrayNewValue>()->range();
        result.exitsSideways = true;
        break;
#endif // ENABLE(WEBASSEMBLY)
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }

    // We check hasTraps() first because most Kinds don't trap and we just switched on the
    // Kind above. So in most cases the compiler won't bother loading the traps() bit.
    if (kind().hasTraps() && traps()) {
        result.exitsSideways = true;
        result.reads = HeapRange::top();
    }
    return result;
}

ValueKey Value::key() const
{
    // NOTE: Except for exotic things like CheckAdd and friends, we want every case here to have a
    // corresponding case in ValueKey::materialize().
    switch (opcode()) {
    case FramePointer:
        return ValueKey(kind(), type());
    case Identity:
    case Opaque:
    case Abs:
    case Ceil:
    case Floor:
    case FTrunc:
    case Sqrt:
    case SExt8:
    case SExt16:
    case SExt8To64:
    case SExt16To64:
    case SExt32:
    case ZExt32:
    case Clz:
    case PopCount:
    case Trunc:
    case IToD:
    case IToF:
    case FloatToDouble:
    case DoubleToFloat:
    case Check:
    case BitwiseCast:
    case Neg:
    case PurifyNaN:
    case Depend:
    case WasmArrayLength:
        return ValueKey(kind(), type(), child(0));
    case Add:
    case Sub:
    case Mul:
    case MulHigh:
    case UMulHigh:
    case Div:
    case UDiv:
    case Mod:
    case UMod:
    case FMax:
    case FMin:
    case BitAnd:
    case BitOr:
    case BitXor:
    case Shl:
    case SShr:
    case ZShr:
    case RotR:
    case RotL:
    case Equal:
    case NotEqual:
    case LessThan:
    case LessEqual:
    case GreaterThan:
    case GreaterEqual:
    case Above:
    case Below:
    case AboveEqual:
    case BelowEqual:
    case EqualOrUnordered:
    case CheckAdd:
    case CheckSub:
    case CheckMul:
        return ValueKey(kind(), type(), child(0), child(1));
    case Select:
        return ValueKey(kind(), type(), child(0), child(1), child(2));
    case Const32:
        return ValueKey(Const32, type(), static_cast<int64_t>(asInt32()));
    case Const64:
        return ValueKey(Const64, type(), asInt64());
    case Const128:
        return ValueKey(Const128, type(), asV128());
    case ConstDouble:
        return ValueKey(ConstDouble, type(), asDouble());
    case ConstFloat:
        return ValueKey(ConstFloat, type(), asFloat());
    case BottomTuple:
        return ValueKey(BottomTuple, type());
    case ArgumentReg:
        return ValueKey(
            ArgumentReg, type(),
            static_cast<int64_t>(as<ArgumentRegValue>()->argumentReg().index()));
    case SlotBase:
        return ValueKey(
            SlotBase, type(),
            static_cast<int64_t>(as<SlotBaseValue>()->slot()->index()));
    case Relocatable: {
        const RelocatableValue* relocatable = as<RelocatableValue>();
        v128_t bits;
        bits.u32x4[0] = relocatable->symbol().index;
        bits.u32x4[1] = relocatable->symbol().space;
        bits.u64x2[1] = static_cast<uint64_t>(relocatable->addend());
        return ValueKey(Relocatable, type(), bits);
    }
    case Extract:
        return ValueKey(kind(), type(), child(0), as<ExtractValue>()->index());
    case VectorNot:
    case VectorSplat:
    case VectorAbs:
    case VectorNeg:
    case VectorPopcnt:
    case VectorCeil:
    case VectorFloor:
    case VectorTrunc:
    case VectorTruncSat:
    case VectorRelaxedTruncSat:
    case VectorConvert:
    case VectorConvertLow:
    case VectorNearest:
    case VectorSqrt:
    case VectorExtendLow:
    case VectorExtendHigh:
    case VectorPromote:
    case VectorDemote:
    case VectorBitmask:
    case VectorAnyTrue:
    case VectorAllTrue:
    case VectorExtaddPairwise:
        numChildrenForKind(kind(), 1);
        return ValueKey(kind(), type(), as<SIMDValue>()->simdInfo(), child(0));
    case VectorExtractLane:
    case VectorDupElement:
    case VectorReverse:
        numChildrenForKind(kind(), 1);
        return ValueKey(kind(), type(), as<SIMDValue>()->simdInfo(), child(0), as<SIMDValue>()->immediate());
    case VectorEqual:
    case VectorNotEqual:
    case VectorLessThan:
    case VectorLessThanOrEqual:
    case VectorBelow:
    case VectorBelowOrEqual:
    case VectorGreaterThan:
    case VectorGreaterThanOrEqual:
    case VectorAbove:
    case VectorAboveOrEqual:
    case VectorAdd:
    case VectorSub:
    case VectorAddSat:
    case VectorSubSat:
    case VectorMul:
    case VectorMulHigh:
    case VectorMulLow:
    case VectorDotProduct:
    case VectorDiv:
    case VectorMin:
    case VectorMax:
    case VectorPmin:
    case VectorPmax:
    case VectorNarrow:
    case VectorAnd:
    case VectorAndnot:
    case VectorOr:
    case VectorXor:
    case VectorShl:
    case VectorShr:
    case VectorMulSat:
    case VectorAvgRound:
    case VectorRelaxedSwizzle:
    case VectorUnzipEven:
    case VectorUnzipOdd:
    case VectorZipLower:
    case VectorZipHigher:
    case VectorTransposeEven:
    case VectorTransposeOdd:
    case VectorRelaxedMin:
    case VectorRelaxedMax:
    case VectorRelaxedQ15Mulr:
    case VectorRelaxedDotI8x16I7x16:
        numChildrenForKind(kind(), 2);
        return ValueKey(kind(), type(), as<SIMDValue>()->simdInfo(), child(0), child(1));
    case VectorReplaceLane:
    case VectorMulByElement:
    case VectorExtractPair:
        numChildrenForKind(kind(), 2);
        return ValueKey(kind(), type(), as<SIMDValue>()->simdInfo(), child(0), child(1), as<SIMDValue>()->immediate());
    case VectorRelaxedMAdd:
    case VectorRelaxedNMAdd:
    case VectorBitwiseSelect:
    case VectorRelaxedLaneSelect:
    case VectorRelaxedDotI8x16I7x16Add:
        numChildrenForKind(kind(), 3);
        return ValueKey(kind(), type(), as<SIMDValue>()->simdInfo(), child(0), child(1), child(2));
    case VectorSwizzle:
        if (numChildren() == 2)
            return ValueKey(kind(), type(), as<SIMDValue>()->simdInfo(), child(0), child(1), nullptr);
        return ValueKey(kind(), type(), as<SIMDValue>()->simdInfo(), child(0), child(1), child(2));
#if ENABLE(WEBASSEMBLY)
    case WasmRefCast:
    case WasmRefTest: {
        auto* wasmValue = as<WasmRefTypeCheckValue>();
        OptionSet<WasmRefTypeCheckFlag> flags = wasmValue->flags();
        Value* child2 = wasmValue->hasTargetStructureID() ? child(1) : nullptr;

        // Check if RTT is present and set HasRTT flag accordingly
        if (RefPtr targetRTT = wasmValue->targetRTT()) {
            flags.add(WasmRefTypeCheckFlag::HasRTT);
            return ValueKey(kind(), type(), child(0), child2, flags.toRaw(), targetRTT.get());
        }

        // Use targetHeapType when RTT is null (builtin types)
        return ValueKey(kind(), type(), child(0), child2, flags.toRaw(), wasmValue->targetHeapType());
    }
#endif // ENABLE(WEBASSEMBLY)
    case Nop:
    case Set:
    case Get:
    case Load:
    case Load8Z:
    case Load16Z:
    case Load8S:
    case Load16S:
    case Store:
    case Store8:
    case Store16:
    case AtomicWeakCAS:
    case AtomicStrongCAS:
    case AtomicXchgAdd:
    case AtomicXchgAnd:
    case AtomicXchgOr:
    case AtomicXchgSub:
    case AtomicXchgXor:
    case AtomicXchg:
    case WasmAddress:
    case WasmBoundsCheck:
    case WasmStructGet:
    case WasmStructSet:
    case WasmStructNew:
    case WasmArrayGet:
    case WasmArraySet:
    case WasmArrayNew:
    case MemoryMove:
    case MemoryFill8:
    case MemoryFill16:
    case MemoryFill32:
    case MemoryFill64:
    case MemoryFill128:
    case Fence:
    case CCall:
    case Patchpoint:
    case Upsilon:
    case Phi:
    case Jump:
    case Branch:
    case Switch:
    case EntrySwitch:
    case Return:
    case Oops:
        return ValueKey();
    }
    RELEASE_ASSERT_NOT_REACHED();
    return ValueKey();
}

Value* Value::foldIdentity() const
{
    Value* current = const_cast<Value*>(this);
    while (current->opcode() == Identity)
        current = current->child(0);
    return current;
}

bool Value::performSubstitution()
{
    bool result = false;
    for (Value*& child : children()) {
        if (child->opcode() == Identity) {
            result = true;
            child = child->foldIdentity();
        }
    }
    return result;
}

bool Value::isFree() const
{
    switch (opcode()) {
    case Const32:
    case Const64:
    case ConstDouble:
    case ConstFloat:
    case Identity:
    case Opaque:
    case Nop:
        return true;
    default:
        return false;
    }
}

void Value::dumpMeta(CommaPrinter&, PrintStream&) const
{
}

Type Value::typeFor(Kind kind, Value* firstChild, Value* secondChild)
{
    switch (kind.opcode()) {
    case Identity:
    case Opaque:
    case Add:
    case Sub:
    case Mul:
    case MulHigh:
    case UMulHigh:
    case Div:
    case UDiv:
    case Mod:
    case UMod:
    case FMax:
    case FMin:
    case Neg:
    case PurifyNaN:
    case BitAnd:
    case BitOr:
    case BitXor:
    case Shl:
    case SShr:
    case ZShr:
    case RotR:
    case RotL:
    case Clz:
    case PopCount:
    case Abs:
    case Ceil:
    case Floor:
    case FTrunc:
    case Sqrt:
    case CheckAdd:
    case CheckSub:
    case CheckMul:
    case Depend:
        return firstChild->type();
    case FramePointer:
    case Relocatable:
        return pointerType();
    case SExt8:
    case SExt16:
    case Equal:
    case NotEqual:
    case LessThan:
    case GreaterThan:
    case LessEqual:
    case GreaterEqual:
    case Above:
    case Below:
    case AboveEqual:
    case BelowEqual:
    case EqualOrUnordered:
        return Int32;
    case Trunc:
        return firstChild->type() == Int64 ? Int32 : Float;
    case SExt8To64:
    case SExt16To64:
    case SExt32:
    case ZExt32:
        return Int64;
    case FloatToDouble:
    case IToD:
        return Double;
    case DoubleToFloat:
    case IToF:
        return Float;
    case BitwiseCast:
        switch (firstChild->type().kind()) {
        case Int64:
            return Double;
        case Double:
            return Int64;
        case Int32:
            return Float;
        case Float:
            return Int32;
        case Void:
        case Tuple:
        case V128:
            ASSERT_NOT_REACHED();
        }
        return Void;
    case Nop:
    case Jump:
    case Branch:
    case Return:
    case Oops:
    case EntrySwitch:
    case WasmBoundsCheck:
        return Void;
    case Select:
        ASSERT(secondChild);
        return secondChild->type();
    default:
        RELEASE_ASSERT_NOT_REACHED();
    }
}

void Value::badKind(Kind kind, unsigned numArgs)
{
    dataLog("Bad kind ", kind, " with ", numArgs, " args.\n");
    RELEASE_ASSERT_NOT_REACHED();
}

} // namespace JSC::B3

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END

#endif // ENABLE(B3_JIT)
