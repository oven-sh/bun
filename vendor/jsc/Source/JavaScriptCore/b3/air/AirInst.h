/*
 * Copyright (C) 2015-2017 Apple Inc. All rights reserved.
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

#pragma once

#if ENABLE(B3_JIT)

#include "AirArg.h"
#include "AirKind.h"
#include "AirFormTable.h"
#include "MacroAssembler.h"
#include <new>
#include <span>
#include <wtf/FastMalloc.h>
#include <wtf/ScopedLambda.h>
#include <wtf/Vector.h>

namespace JSC {

class CCallHelpers;
class RegisterSet;

namespace B3 {

class Value;

namespace Air {

struct CodeGenerator;
struct GenerationContext;

struct Inst {
    friend struct CodeGenerator;
    static constexpr unsigned inlineCapacity = 3;

    Inst() = default;

    Inst(Kind kind, Value* origin)
        : kind(kind)
        , origin(origin)
    {
    }

    template<typename... Arguments>
    Inst(Kind kind, Value* origin, Arg arg, Arguments... arguments)
        : kind(kind)
        , origin(origin)
    {
        Arg temp[] { arg, arguments... };
        initializeArgsFrom(std::span<const Arg> { temp, 1 + sizeof...(Arguments) });
    }

    Inst(Kind kind, Value* origin, std::span<const Arg> arguments)
        : kind(kind)
        , origin(origin)
    {
        initializeArgsFrom(arguments);
    }

    template<size_t passedInlineCapacity>
    Inst(Kind kind, Value* origin, Vector<Arg, passedInlineCapacity>&& arguments)
        : kind(kind)
        , origin(origin)
    {
        if (arguments.size() > inlineCapacity) {
            m_size = static_cast<unsigned>(arguments.size());
            m_storage.outOfLine.args = arguments.releaseBuffer().leakSpan().data();
            m_storage.outOfLine.forms[0] = static_cast<uint8_t>(FormsState::NotComputed);
        } else
            initializeArgsFrom(arguments.span());
    }

    Inst(const Inst& other)
        : kind(other.kind)
        , origin(other.origin)
    {
        initializeArgsFrom(other.args());
    }

    Inst(Inst&& other)
        : kind(other.kind)
        , origin(other.origin)
    {
        moveArgsFrom(other);
    }

    Inst& operator=(const Inst& other)
    {
        if (this != &other) {
            destroyArgs();
            origin = other.origin;
            kind = other.kind;
            initializeArgsFrom(other.args());
        }
        return *this;
    }

    Inst& operator=(Inst&& other)
    {
        if (this != &other) {
            destroyArgs();
            origin = other.origin;
            kind = other.kind;
            moveArgsFrom(other);
        }
        return *this;
    }

    ~Inst() { destroyArgs(); }

    bool isMoveBetweenRegisters() const { return (kind.opcode == Move || kind.opcode == Move32) && m_size == 2 && args()[0].isReg() && args()[1].isReg(); }

    std::span<Arg> args() LIFETIME_BOUND { return unsafeMakeSpan(argsData(), m_size); }
    std::span<const Arg> args() const LIFETIME_BOUND { return unsafeMakeSpan(argsData(), m_size); }
    unsigned argsSize() const { return m_size; }

    template<typename... Arguments>
        requires (sizeof...(Arguments) > 0 && (std::is_convertible_v<Arguments, Arg> && ...))
    void setArgs(Arguments... arguments)
    {
        Arg temp[] { arguments... };
        setArgs(std::span<const Arg> { temp, sizeof...(Arguments) });
    }

    explicit operator bool() const { return origin || kind || m_size; }

    // Note that these functors all avoid using "const" because we want to use them for things that
    // edit IR. IR is meant to be edited; if you're carrying around a "const Inst&" then you're
    // probably doing it wrong.

    // This only walks those Tmps that are explicitly mentioned, and it doesn't tell you their role
    // or type.
    template<typename Functor>
    void forEachTmpFast(NOESCAPE const Functor& functor)
    {
        for (Arg& arg : args())
            arg.forEachTmpFast(functor);
    }

    typedef void EachArgCallback(Arg&, Arg::Role, Bank, Width);
    
    // Calls the functor with (arg, role, type, width). This function is auto-generated by
    // opcode_generator.rb.
    template<typename Functor>
    void forEachArg(NOESCAPE const Functor&);

    // Calls the functor with (tmp, role, type, width).
    template<typename Functor>
    void forEachTmp(NOESCAPE const Functor& functor)
    {
        forEachArg(
            [&] (Arg& arg, Arg::Role role, Bank bank, Width width) {
                arg.forEachTmp(role, bank, width, functor);
            });
    }

    // Thing can be either Arg, Tmp, or StackSlot*.
    template<typename Thing, typename Functor>
    void forEach(NOESCAPE const Functor&);

    const uint8_t* fixedForms(unsigned& firstArgWithForm);
    JS_EXPORT_PRIVATE void fillForms();
    JS_EXPORT_PRIVATE const uint8_t* formsKeptByCode();
    JS_EXPORT_PRIVATE bool hasCurrentForms();

    // Reports any additional registers clobbered by this operation. Note that for efficiency,
    // extraClobberedRegs() only works for the Patch opcode.
    RegisterSet extraClobberedRegs();
    RegisterSet extraEarlyClobberedRegs();

    // Iterate over all Def's that happen at the end of an instruction. You supply a pair
    // instructions. The instructions must appear next to each other, in that order, in some basic
    // block. You can pass null for the first instruction when analyzing what happens at the top of
    // a basic block. You can pass null for the second instruction when analyzing what happens at the
    // bottom of a basic block.
    template<typename Thing, typename Functor>
    static void forEachDef(Inst* prevInst, Inst* nextInst, NOESCAPE const Functor&);

    // Iterate over all Def's that happen at the end of this instruction, including extra clobbered
    // registers. Note that Thing can only be Arg or Tmp when you use this functor.
    template<typename Thing, typename Functor>
    static void forEachDefWithExtraClobberedRegs(Inst* prevInst, Inst* nextInst, NOESCAPE const Functor&);

    template<typename Thing, typename Functor>
    static void forEachUse(Inst* prevInst, Inst* nextInst, NOESCAPE const Functor&);

    struct PaddingSummary {
        bool hasEarlyDef { false };
        bool hasLateUseOrDef { false };
    };
    PaddingSummary paddingSummary();

    bool hasEarlyDef();
    bool hasLateUseOrDef();

    // Use this to report which registers are live. This should be done just before codegen. Note
    // that for efficiency, reportUsedRegisters() only works for the Patch opcode.
    void reportUsedRegisters(const RegisterSet&);

    // Is this instruction in one of the valid forms right now? This function is auto-generated by
    // opcode_generator.rb.
    JS_EXPORT_PRIVATE bool isValidForm(CPUFeatureSet);

    // Assuming this instruction is in a valid form right now, will it still be in one of the valid
    // forms if we put an Addr referencing the stack (or a StackSlot or CallArg, of course) in the
    // given index? Spilling uses this: it walks the args by index to find Tmps that need spilling;
    // if it finds one, it calls this to see if it can replace the Arg::Tmp with an Arg::Addr. If it
    // finds a non-Tmp Arg, then it calls that Arg's forEachTmp to do a replacement that way.
    //
    // This function is auto-generated by opcode_generator.rb.
    bool admitsStack(unsigned argIndex);
    bool admitsStack(Arg&);

    bool admitsExtendedOffsetAddr(unsigned argIndex);
    bool admitsExtendedOffsetAddr(Arg&);

    // Defined by opcode_generator.rb.
    JS_EXPORT_PRIVATE bool isTerminal();

    // Defined by opcode_generator.rb.
    JS_EXPORT_PRIVATE bool needsFrame();

    bool clobbersAtBlockEntry();

    // Returns true if this instruction can have any effects other than control flow or arguments.
    bool hasNonArgNonControlEffects();

    // Returns true if this instruction can have any effects other than what is implied by arguments.
    // For example, "Move $42, (%rax)" will return false because the effect of storing to (%rax) is
    // implied by the second argument.
    JS_EXPORT_PRIVATE bool hasNonArgEffects();

    // Tells you if this operation has arg effects.
    bool hasArgEffects();
    
    // Tells you if this operation has non-control effects.
    bool hasNonControlEffects() { return hasNonArgNonControlEffects() || hasArgEffects(); }

    // Generate some code for this instruction. This is, like, literally our backend. If this is the
    // terminal, it returns the jump that needs to be linked for the "then" case, with the "else"
    // case being fall-through. This function is auto-generated by opcode_generator.rb.
    MacroAssembler::Jump generate(CCallHelpers&, GenerationContext&);

    // If source arguments benefits from being aliased to a destination argument,
    // this return the index of the destination argument.
    // The source are assumed to be at (index - 1) and (index - 2)
    // For example,
    //     Add Tmp1, Tmp2, Tmp3
    // returns 2 if 0 and 1 benefit from aliasing to Tmp3.
    std::optional<unsigned> shouldTryAliasingDef(CPUFeatureSet);

    // This computes a hash for comparing this to JSAir's Inst.
    unsigned jsHash() const;

    JS_EXPORT_PRIVATE void dump(PrintStream&) const;

private:
    template<typename Func>
    void forEachArgSimple(NOESCAPE const Func&);
    JS_EXPORT_PRIVATE void forEachArgCustom(ScopedLambda<EachArgCallback>);

    Arg* inlineArgsData() LIFETIME_BOUND
    {
        ASSERT(m_size <= inlineCapacity);
        return m_storage.inlineArgs.data();
    }
    Arg* outOfLineArgsData() LIFETIME_BOUND
    {
        ASSERT(m_size > inlineCapacity);
        return m_storage.outOfLine.args;
    }
    Arg* argsData() LIFETIME_BOUND { return m_size > inlineCapacity ? m_storage.outOfLine.args : m_storage.inlineArgs.data(); }
    const Arg* argsData() const LIFETIME_BOUND { return m_size > inlineCapacity ? m_storage.outOfLine.args : m_storage.inlineArgs.data(); }

    static constexpr unsigned maxNumberOfForms = 40;

    enum class FormsState : uint8_t { NotComputed, NoArguments, NotFixed, Fixed };
    static_assert(!static_cast<uint8_t>(FormsState::NotComputed));
    static_assert(static_cast<uint8_t>(FormsState::Fixed) < (1 << formWidthShift));

    ALWAYS_INLINE uint8_t* formsAfterSpecial() { return m_size > inlineCapacity ? m_storage.outOfLine.forms.data() : m_inlineForms.data(); }

    ALWAYS_INLINE FormsState formsState()
    {
        uint8_t first = formsAfterSpecial()[0];
        return first >> formWidthShift ? FormsState::Fixed : static_cast<FormsState>(first);
    }

    ALWAYS_INLINE void setFormsState(FormsState state)
    {
        ASSERT(state != FormsState::Fixed);
        formsAfterSpecial()[0] = static_cast<uint8_t>(state);
    }

    ALWAYS_INLINE const uint8_t* patchForms()
    {
        if (m_size > maxNumberOfForms + 1) [[unlikely]]
            return formsKeptByCode();
        if (formsState() == FormsState::NotComputed) [[unlikely]]
            fillForms();
        return formsState() == FormsState::NotFixed ? nullptr : formsAfterSpecial();
    }

    // Air::Inst owns its out-of-line argument buffer using the same allocator as Vector, so that a
    // Vector<Arg>'s heap buffer can be adopted directly (see the Vector<Arg>&& constructor).
    using ArgMalloc = WTF::MallocForElements<Arg, WTF::VectorBufferMalloc>;

    void setArgs(std::span<const Arg> arguments)
    {
        ASSERT(arguments.empty() || !m_size
            || reinterpret_cast<uintptr_t>(arguments.data()) + arguments.size_bytes() <= reinterpret_cast<uintptr_t>(argsData())
            || reinterpret_cast<uintptr_t>(argsData()) + m_size * sizeof(Arg) <= reinterpret_cast<uintptr_t>(arguments.data()));
        destroyArgs();
        initializeArgsFrom(arguments);
    }

    void initializeArgsFrom(std::span<const Arg> source)
    {
        static_assert(std::is_trivially_copyable_v<Arg> && std::is_trivially_destructible_v<Arg>);
        m_size = static_cast<unsigned>(source.size());
        if (m_size > inlineCapacity) {
            m_storage.outOfLine.args = static_cast<Arg*>(ArgMalloc::malloc(m_size * sizeof(Arg)));
            m_storage.outOfLine.forms[0] = static_cast<uint8_t>(FormsState::NotComputed);
        }
        m_inlineForms[0] = static_cast<uint8_t>(FormsState::NotComputed);
        if (!source.empty())
            memcpySpan(args(), source);
    }

    void moveArgsFrom(Inst& other)
    {
        m_size = other.m_size;
        m_inlineForms = other.m_inlineForms;
        if (other.m_size > inlineCapacity) {
            m_storage.outOfLine = other.m_storage.outOfLine;
            other.m_storage.outOfLine.args = nullptr;
        } else if (other.m_size)
            memcpySpan(args(), other.args());
        other.m_size = 0;
    }

    void destroyArgs()
    {
        if (m_size > inlineCapacity)
            ArgMalloc::free(std::exchange(m_storage.outOfLine.args, nullptr));
        m_size = 0;
    }

public:
    Kind kind;
private:
    std::array<uint8_t, 2> m_inlineForms { };
    unsigned m_size { 0 };
public:
    Value* origin { nullptr }; // The B3::Value that this originated from.
private:
    struct OutOfLine {
        Arg* args;
        std::array<uint8_t, maxNumberOfForms> forms;
    };
    static_assert(sizeof(OutOfLine) == inlineCapacity * sizeof(Arg));
    union {
        std::array<Arg, inlineCapacity> inlineArgs { };
        OutOfLine outOfLine;
    } m_storage;
};

#if !OS(WINDOWS)
static_assert(sizeof(Inst) == 64, "Air::Inst is expected to stay 64 bytes.");
#endif
static_assert(std::is_trivially_destructible_v<Arg>);

} } } // namespace JSC::B3::Air

#endif // ENABLE(B3_JIT)
