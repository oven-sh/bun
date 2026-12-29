/*
 * Copyright (C) 2015-2021 Apple Inc. All rights reserved.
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
#include "testb3.h"

#include "AirGenerate.h"
#include <numbers>

WTF_ALLOW_UNSAFE_BUFFER_USAGE_BEGIN

#if ENABLE(B3_JIT)

static const char* const dmbIsh = "dmb	ish";
static const char* const dmbIshst = "dmb	ishst";

void testBitAndSExt32(int32_t value, int64_t mask)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, BitAnd, Origin(),
            root->appendNew<Value>(
                proc, SExt32, Origin(),
                arguments[0]),
            root->appendNew<Const64Value>(proc, Origin(), mask)));

    CHECK_EQ(compileAndRun<int64_t>(proc, value), (static_cast<int64_t>(value) & mask));
}

void testBitAndSExt32WithOtherUse(int32_t value, int64_t mask)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);
    root->clearSuccessors();
    Value* extended = root->appendNew<Value>(proc, SExt32, Origin(), arguments[0]);
    Value* masked = root->appendNew<Value>(proc, BitAnd, Origin(), extended, root->appendNew<Const64Value>(proc, Origin(), mask));
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(proc, Add, Origin(), masked, extended));

    CHECK_EQ(compileAndRun<int64_t>(proc, value), (static_cast<int64_t>(value) & mask) + static_cast<int64_t>(value));
}

void testBasicSelect()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<intptr_t, intptr_t, intptr_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, Equal, Origin(),
                arguments[0],
                root->appendNew<ConstPtrValue>(proc, Origin(), 42)),
            arguments[1],
            arguments[2]));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<intptr_t>(*code, 42, 1, 2), 1);
    CHECK_EQ(invoke<intptr_t>(*code, 42, 642462, 32533), 642462);
    CHECK_EQ(invoke<intptr_t>(*code, 43, 1, 2), 2);
    CHECK_EQ(invoke<intptr_t>(*code, 43, 642462, 32533), 32533);
}

void testSelectTest()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<intptr_t, intptr_t, intptr_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            arguments[0],
            arguments[1],
            arguments[2]));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<intptr_t>(*code, 42, 1, 2), 1);
    CHECK_EQ(invoke<intptr_t>(*code, 42, 642462, 32533), 642462);
    CHECK_EQ(invoke<intptr_t>(*code, 0, 1, 2), 2);
    CHECK_EQ(invoke<intptr_t>(*code, 0, 642462, 32533), 32533);
}

void testSelectTestHighBits()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t, int64_t, int64_t>(proc, root);

    PatchpointValue* patchpoint = root->appendNew<PatchpointValue>(proc, Void, Origin());
    patchpoint->clobberLate(RegisterSet(GPRInfo::argumentGPR0));
    patchpoint->setGenerator([](CCallHelpers&, const StackmapGenerationParams&) { });

    Value* select = root->appendNew<Value>(proc, Select, Origin(), arguments[0], arguments[1], arguments[2]);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), select);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int64_t>(*code, 42, 1, 2), 1);
    CHECK_EQ(invoke<int64_t>(*code, 0x100000000ll, 1, 2), 1);
    CHECK_EQ(invoke<int64_t>(*code, 0xffffffff00000000ull, 1, 2), 1);
    CHECK_EQ(invoke<int64_t>(*code, 0, 1, 2), 2);
}

void testSelectCompareDouble()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<double, double, intptr_t, intptr_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, LessThan, Origin(),
                arguments[0],
                arguments[1]),
            arguments[2],
            arguments[3]));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<intptr_t>(*code, -1.0, 1.0, 1, 2), 1);
    CHECK_EQ(invoke<intptr_t>(*code, 42.5, 42.51, 642462, 32533), 642462);
    CHECK_EQ(invoke<intptr_t>(*code, PNaN, 0.0, 1, 2), 2);
    CHECK_EQ(invoke<intptr_t>(*code, 42.51, 42.5, 642462, 32533), 32533);
    CHECK_EQ(invoke<intptr_t>(*code, 42.52, 42.52, 524978245, 352), 352);
}

template<B3::Opcode opcode>
void testSelectCompareFloat(float a, float b, bool (*operation)(float, float))
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t, intptr_t, intptr_t>(proc, root);
    Value* value1 = arguments[0];
    Value* value2 = arguments[1];
    Value* floatValue1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), value1);
    Value* floatValue2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), value2);

    Value* value3 = arguments[2];
    Value* value4 = arguments[3];

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, opcode, Origin(),
                floatValue1,
                floatValue2),
            value3,
            value4));
    CHECK(isIdentical(compileAndRun<int32_t>(proc, std::bit_cast<int32_t>(a), std::bit_cast<int32_t>(b), 42, -5), operation(a, b) ? 42 : -5));
}

void testSelectCompareFloat(float a, float b)
{
    testSelectCompareFloat<Equal>(a, b, [](float a, float b) -> bool { return a == b; });
    testSelectCompareFloat<NotEqual>(a, b, [](float a, float b) -> bool { return a != b; });
    testSelectCompareFloat<LessThan>(a, b, [](float a, float b) -> bool { return a < b; });
    testSelectCompareFloat<GreaterThan>(a, b, [](float a, float b) -> bool { return a > b; });
    testSelectCompareFloat<LessEqual>(a, b, [](float a, float b) -> bool { return a <= b; });
    testSelectCompareFloat<GreaterEqual>(a, b, [](float a, float b) -> bool { return a >= b; });
    testSelectCompareFloat<EqualOrUnordered>(a, b, [](float a, float b) -> bool { return a != a || b != b || a == b; });
}

template<B3::Opcode opcode>
void testSelectCompareFloatToDouble(float a, float b, bool (*operation)(float, float))
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t, intptr_t, intptr_t>(proc, root);
    Value* value1 = arguments[0];
    Value* value2 = arguments[1];
    Value* floatValue1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), value1);
    Value* floatValue2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), value2);
    Value* doubleValue1 = root->appendNew<Value>(proc, FloatToDouble, Origin(), floatValue1);
    Value* doubleValue2 = root->appendNew<Value>(proc, FloatToDouble, Origin(), floatValue2);

    Value* value3 = arguments[2];
    Value* value4 = arguments[3];

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, opcode, Origin(),
                doubleValue1,
                doubleValue2),
            value3,
            value4));
    CHECK(isIdentical(compileAndRun<int32_t>(proc, std::bit_cast<int32_t>(a), std::bit_cast<int32_t>(b), 42, -5), operation(a, b) ? 42 : -5));
}

void testSelectCompareFloatToDouble(float a, float b)
{
    testSelectCompareFloatToDouble<Equal>(a, b, [](float a, float b) -> bool { return a == b; });
    testSelectCompareFloatToDouble<NotEqual>(a, b, [](float a, float b) -> bool { return a != b; });
    testSelectCompareFloatToDouble<LessThan>(a, b, [](float a, float b) -> bool { return a < b; });
    testSelectCompareFloatToDouble<GreaterThan>(a, b, [](float a, float b) -> bool { return a > b; });
    testSelectCompareFloatToDouble<LessEqual>(a, b, [](float a, float b) -> bool { return a <= b; });
    testSelectCompareFloatToDouble<GreaterEqual>(a, b, [](float a, float b) -> bool { return a >= b; });
    testSelectCompareFloatToDouble<EqualOrUnordered>(a, b, [](float a, float b) -> bool { return a != a || b != b || a == b; });
}

void testSelectDouble()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<long, double, double>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, Equal, Origin(),
                arguments[0],
                root->appendNew<ConstPtrValue>(proc, Origin(), 42)),
            arguments[1],
            arguments[2]));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<double>(*code, 42L, 1.5, 2.6), 1.5);
    CHECK_EQ(invoke<double>(*code, 42L, 642462.7, 32533.8), 642462.7);
    CHECK_EQ(invoke<double>(*code, 43L, 1.9, 2.0), 2.0);
    CHECK_EQ(invoke<double>(*code, 43L, 642462.1, 32533.2), 32533.2);
}

void testSelectDoubleTest()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<intptr_t, double, double>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            arguments[0],
            arguments[1],
            arguments[2]));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<double>(*code, 42, 1.5, 2.6), 1.5);
    CHECK_EQ(invoke<double>(*code, 42, 642462.7, 32533.8), 642462.7);
    CHECK_EQ(invoke<double>(*code, 0, 1.9, 2.0), 2.0);
    CHECK_EQ(invoke<double>(*code, 0, 642462.1, 32533.2), 32533.2);
}

void testSelectDoubleCompareDouble()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<double, double, double, double>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, LessThan, Origin(),
                arguments[0],
                arguments[1]),
            arguments[2],
            arguments[3]));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<double>(*code, -1.0, 1.0, 1.1, 2.2), 1.1);
    CHECK_EQ(invoke<double>(*code, 42.5, 42.51, 642462.3, 32533.4), 642462.3);
    CHECK_EQ(invoke<double>(*code, PNaN, 0.0, 1.5, 2.6), 2.6);
    CHECK_EQ(invoke<double>(*code, 42.51, 42.5, 642462.7, 32533.8), 32533.8);
    CHECK_EQ(invoke<double>(*code, 42.52, 42.52, 524978245.9, 352.0), 352.0);
}

void testSelectDoubleCompareFloat(float a, float b)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t, double, double>(proc, root);
    Value* floatValue1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
    Value* floatValue2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, LessThan, Origin(),
                floatValue1,
                floatValue2),
            arguments[2],
            arguments[3]));

    CHECK(isIdentical(compileAndRun<double>(proc, std::bit_cast<int32_t>(a), std::bit_cast<int32_t>(b), 42.1, -std::numbers::pi), a < b ? 42.1 : -std::numbers::pi));
}

void testSelectFloatCompareFloat(float a, float b)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t, int32_t>(proc, root);
    Value* floatValue1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
    Value* floatValue2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);
    Value* floatValue3 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[2]);
    Value* floatValue4 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[3]);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, LessThan, Origin(),
                floatValue1,
                floatValue2),
            floatValue3,
            floatValue4));

    CHECK(isIdentical(compileAndRun<float>(proc, std::bit_cast<int32_t>(a), std::bit_cast<int32_t>(b), std::bit_cast<int32_t>(1.1f), std::bit_cast<int32_t>(-42.f)), a < b ? 1.1f : -42.f));
}


template<B3::Opcode opcode>
void testSelectDoubleCompareDouble(bool (*operation)(double, double))
{
    { // Compare arguments and selected arguments are all different.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<double, double, double, double>(proc, root);

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
                proc, Select, Origin(),
                root->appendNew<Value>(
                    proc, opcode, Origin(),
                    arguments[0],
                    arguments[1]),
                arguments[2],
                arguments[3]));
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<double>()) {
            for (auto& right : floatingPointOperands<double>()) {
                double expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<double>(*code, left.value, right.value, 42.5, -66.5), expected));
            }
        }
    }
    { // Compare arguments and selected arguments are all different. "thenCase" is live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<double, double, double, double>(proc, root).eager();

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arguments[0], arguments[1]),
            arguments[2],
            arguments[3]);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arguments[2], ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<double>()) {
            for (auto& right : floatingPointOperands<double>()) {
                double expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<double>(*code, left.value, right.value, 42.5, -66.5), expected));
            }
        }
    }
    { // Compare arguments and selected arguments are all different. "elseCase" is live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<double, double, double, double>(proc, root).eager();

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arguments[0], arguments[1]),
            arguments[2],
            arguments[3]);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arguments[3], ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<double>()) {
            for (auto& right : floatingPointOperands<double>()) {
                double expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<double>(*code, left.value, right.value, 42.5, -66.5), expected));
            }
        }
    }
    { // Compare arguments and selected arguments are all different. Both cases are live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<double, double, double, double>(proc, root).eager();

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arguments[0], arguments[1]),
            arguments[2],
            arguments[3]);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arguments[2], ValueRep::SomeRegister));
        keepValuesLive->append(ConstrainedValue(arguments[3], ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<double>()) {
            for (auto& right : floatingPointOperands<double>()) {
                double expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<double>(*code, left.value, right.value, 42.5, -66.5), expected));
            }
        }
    }
    { // The left argument is the same as the "elseCase" argument.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<double, double, double>(proc, root).eager();

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
                proc, Select, Origin(),
                root->appendNew<Value>(
                    proc, opcode, Origin(),
                    arguments[0],
                    arguments[1]),
                arguments[2],
                arguments[0]));
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<double>()) {
            for (auto& right : floatingPointOperands<double>()) {
                double expected = operation(left.value, right.value) ? 42.5 : left.value;
                CHECK(isIdentical(invoke<double>(*code, left.value, right.value, 42.5, left.value), expected));
            }
        }
    }
    { // The left argument is the same as the "elseCase" argument. "thenCase" is live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<double, double, double>(proc, root).eager();

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arguments[0], arguments[1]),
            arguments[2],
            arguments[0]);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arguments[2], ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<double>()) {
            for (auto& right : floatingPointOperands<double>()) {
                double expected = operation(left.value, right.value) ? 42.5 : left.value;
                CHECK(isIdentical(invoke<double>(*code, left.value, right.value, 42.5, left.value), expected));
            }
        }
    }
}

void testSelectDoubleCompareDoubleWithAliasing()
{
    testSelectDoubleCompareDouble<Equal>([](double a, double b) -> bool { return a == b; });
    testSelectDoubleCompareDouble<NotEqual>([](double a, double b) -> bool { return a != b; });
    testSelectDoubleCompareDouble<LessThan>([](double a, double b) -> bool { return a < b; });
    testSelectDoubleCompareDouble<GreaterThan>([](double a, double b) -> bool { return a > b; });
    testSelectDoubleCompareDouble<LessEqual>([](double a, double b) -> bool { return a <= b; });
    testSelectDoubleCompareDouble<GreaterEqual>([](double a, double b) -> bool { return a >= b; });
    testSelectDoubleCompareDouble<EqualOrUnordered>([](double a, double b) -> bool { return a != a || b != b || a == b; });
}

template<B3::Opcode opcode>
void testSelectFloatCompareFloat(bool (*operation)(float, float))
{
    { // Compare arguments and selected arguments are all different.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t, int32_t>(proc, root).eager();

        Value* arg0 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
        Value* arg1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);
        Value* arg2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[2]);
        Value* arg3 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[3]);

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
                proc, Select, Origin(),
                root->appendNew<Value>(
                    proc, opcode, Origin(),
                    arg0,
                    arg1),
                arg2,
                arg3));
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<float>()) {
            for (auto& right : floatingPointOperands<float>()) {
                float expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<float>(*code, std::bit_cast<int32_t>(left.value), std::bit_cast<int32_t>(right.value), std::bit_cast<int32_t>(42.5f), std::bit_cast<int32_t>(-66.5f)), expected));
            }
        }
    }
    { // Compare arguments and selected arguments are all different. "thenCase" is live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t, int32_t>(proc, root).eager();

        Value* arg0 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
        Value* arg1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);
        Value* arg2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[2]);
        Value* arg3 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[3]);

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arg0, arg1),
            arg2,
            arg3);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arg2, ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<float>()) {
            for (auto& right : floatingPointOperands<float>()) {
                float expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<float>(*code, std::bit_cast<int32_t>(left.value), std::bit_cast<int32_t>(right.value), std::bit_cast<int32_t>(42.5f), std::bit_cast<int32_t>(-66.5f)), expected));
            }
        }
    }
    { // Compare arguments and selected arguments are all different. "elseCase" is live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t, int32_t>(proc, root);
        Value* arg0 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
        Value* arg1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);
        Value* arg2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[2]);
        Value* arg3 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[3]);

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arg0, arg1),
            arg2,
            arg3);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arg3, ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<float>()) {
            for (auto& right : floatingPointOperands<float>()) {
                float expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<float>(*code, std::bit_cast<int32_t>(left.value), std::bit_cast<int32_t>(right.value), std::bit_cast<int32_t>(42.5f), std::bit_cast<int32_t>(-66.5f)), expected));
            }
        }
    }
    { // Compare arguments and selected arguments are all different. Both cases are live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t, int32_t>(proc, root).eager();
        Value* arg0 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
        Value* arg1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);
        Value* arg2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[2]);
        Value* arg3 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[3]);

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arg0, arg1),
            arg2,
            arg3);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arg2, ValueRep::SomeRegister));
        keepValuesLive->append(ConstrainedValue(arg3, ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<float>()) {
            for (auto& right : floatingPointOperands<float>()) {
                float expected = operation(left.value, right.value) ? 42.5 : -66.5;
                CHECK(isIdentical(invoke<float>(*code, std::bit_cast<int32_t>(left.value), std::bit_cast<int32_t>(right.value), std::bit_cast<int32_t>(42.5f), std::bit_cast<int32_t>(-66.5f)), expected));
            }
        }
    }
    { // The left argument is the same as the "elseCase" argument.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t>(proc, root).eager();

        Value* arg0 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
        Value* arg1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);
        Value* arg2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[2]);

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
                proc, Select, Origin(),
                root->appendNew<Value>(
                    proc, opcode, Origin(),
                    arg0,
                    arg1),
                arg2,
                arg0));
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<float>()) {
            for (auto& right : floatingPointOperands<float>()) {
                float expected = operation(left.value, right.value) ? 42.5 : left.value;
                CHECK(isIdentical(invoke<float>(*code, std::bit_cast<int32_t>(left.value), std::bit_cast<int32_t>(right.value), std::bit_cast<int32_t>(42.5f), std::bit_cast<int32_t>(left.value)), expected));
            }
        }
    }
    { // The left argument is the same as the "elseCase" argument. "thenCase" is live after operation.
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t>(proc, root).eager();

        Value* arg0 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[0]);
        Value* arg1 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[1]);
        Value* arg2 = root->appendNew<Value>(proc, BitwiseCast, Origin(), arguments[2]);

        Value* result = root->appendNew<Value>(proc, Select, Origin(),
            root->appendNew<Value>(proc, opcode, Origin(), arg0, arg1),
            arg2,
            arg0);

        PatchpointValue* keepValuesLive = root->appendNew<PatchpointValue>(proc, Void, Origin());
        keepValuesLive->append(ConstrainedValue(arg2, ValueRep::SomeRegister));
        keepValuesLive->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });

        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), result);
        auto code = compileProc(proc);

        for (auto& left : floatingPointOperands<float>()) {
            for (auto& right : floatingPointOperands<float>()) {
                float expected = operation(left.value, right.value) ? 42.5 : left.value;
                CHECK(isIdentical(invoke<float>(*code, std::bit_cast<int32_t>(left.value), std::bit_cast<int32_t>(right.value), std::bit_cast<int32_t>(42.5f), std::bit_cast<int32_t>(left.value)), expected));
            }
        }
    }
}

void testSelectFloatCompareFloatWithAliasing()
{
    testSelectFloatCompareFloat<Equal>([](float a, float b) -> bool { return a == b; });
    testSelectFloatCompareFloat<NotEqual>([](float a, float b) -> bool { return a != b; });
    testSelectFloatCompareFloat<LessThan>([](float a, float b) -> bool { return a < b; });
    testSelectFloatCompareFloat<GreaterThan>([](float a, float b) -> bool { return a > b; });
    testSelectFloatCompareFloat<LessEqual>([](float a, float b) -> bool { return a <= b; });
    testSelectFloatCompareFloat<GreaterEqual>([](float a, float b) -> bool { return a >= b; });
    testSelectFloatCompareFloat<EqualOrUnordered>([](float a, float b) -> bool { return a != a || b != b || a == b; });
}

void testSelectInt32WithZeroElse()
{
    // Select(Equal(a, b), x, 0) where both a and b are int32 registers.
    // On ARM64 this should use csel Wd, Ws, wzr, cc (MoveConditionally32 with ZeroReg elseCase).
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, Equal, Origin(),
                arguments[0],
                arguments[1]),
            arguments[2],
            root->appendNew<Const32Value>(proc, Origin(), 0)));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int32_t>(*code, 1, 1, 42), 42);
    CHECK_EQ(invoke<int32_t>(*code, 1, 2, 42), 0);
    CHECK_EQ(invoke<int32_t>(*code, 0, 0, 13), 13);
    CHECK_EQ(invoke<int32_t>(*code, 5, 6, 99), 0);
}

void testSelectInt64WithZeroElse()
{
    // Select(Equal(a, b), x, 0) where all values are int64.
    // On ARM64 this should use csel Xd, Xs, xzr, cc (MoveConditionally64 with ZeroReg elseCase).
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t, int64_t, int64_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, Equal, Origin(),
                arguments[0],
                arguments[1]),
            arguments[2],
            root->appendNew<Const64Value>(proc, Origin(), 0)));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int64_t>(*code, INT64_C(1), INT64_C(1), INT64_C(42)), INT64_C(42));
    CHECK_EQ(invoke<int64_t>(*code, INT64_C(1), INT64_C(2), INT64_C(42)), INT64_C(0));
    CHECK_EQ(invoke<int64_t>(*code, INT64_C(0), INT64_C(0), INT64_C(13)), INT64_C(13));
    CHECK_EQ(invoke<int64_t>(*code, INT64_C(5), INT64_C(6), INT64_C(99)), INT64_C(0));
}

void testSelectInt32ImmWithZeroElse()
{
    // Select(LessThan(a, imm), x, 0) — exercises the RelCond/Tmp/Imm/Tmp/ZeroReg/Tmp form
    // on ARM64 (MoveConditionally32 with an immediate comparison and ZeroReg elseCase).
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, LessThan, Origin(),
                arguments[0],
                root->appendNew<Const32Value>(proc, Origin(), 42)),
            arguments[1],
            root->appendNew<Const32Value>(proc, Origin(), 0)));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int32_t>(*code, 10, 99), 99);
    CHECK_EQ(invoke<int32_t>(*code, 42, 99), 0);
    CHECK_EQ(invoke<int32_t>(*code, 100, 99), 0);
}

void testSelectTestWithZeroElse()
{
    // Select(a & 0xff, x, 0) — exercises the ResCond/Test form with ZeroReg elseCase.
    // On ARM64: tst w0, #0xff; csel Wd, Ws, wzr, ne
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, BitAnd, Origin(),
                arguments[0],
                root->appendNew<Const32Value>(proc, Origin(), 0xff)),
            arguments[1],
            root->appendNew<Const32Value>(proc, Origin(), 0)));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int32_t>(*code, 1, 99), 99);
    CHECK_EQ(invoke<int32_t>(*code, 0x100, 99), 0);
    CHECK_EQ(invoke<int32_t>(*code, 0, 99), 0);
    CHECK_EQ(invoke<int32_t>(*code, 0xff, 7), 7);
}

void testSelectTest64WithLogicalImm()
{
    constexpr int64_t notCellMask = static_cast<int64_t>(0xfffe000000000003ULL);
    constexpr int64_t numberTag = static_cast<int64_t>(0xfffe000000000000ULL);
    constexpr int64_t cellValue = 0x0000000123456780LL;
    constexpr int64_t int32Value = static_cast<int64_t>(0xfffe00000000002aULL);
    constexpr int64_t doubleValue = 0x0002000000000000LL;
    constexpr int64_t falseValue = 0x6;

    {
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int64_t, int64_t, int64_t>(proc, root);
        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, BitAnd, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), notCellMask)),
            arguments[1],
            arguments[2]));

        auto code = compileProc(proc);
        CHECK_EQ(invoke<int64_t>(*code, cellValue, 11, 22), 22);
        CHECK_EQ(invoke<int64_t>(*code, int32Value, 11, 22), 11);
        CHECK_EQ(invoke<int64_t>(*code, falseValue, 11, 22), 11);
        CHECK_EQ(invoke<int64_t>(*code, 0, 11, 22), 22);
    }

    {
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int64_t, int64_t>(proc, root);
        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, BitAnd, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), notCellMask)),
            arguments[1],
            root->appendNew<Const64Value>(proc, Origin(), 0)));

        auto code = compileProc(proc);
        CHECK_EQ(invoke<int64_t>(*code, cellValue, 99), 0);
        CHECK_EQ(invoke<int64_t>(*code, int32Value, 99), 99);
        CHECK_EQ(invoke<int64_t>(*code, falseValue, 99), 99);
        CHECK_EQ(invoke<int64_t>(*code, 0, 99), 0);
    }

    {
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int64_t, double, double>(proc, root);
        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, BitAnd, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), numberTag)),
            arguments[1],
            arguments[2]));

        auto code = compileProc(proc);
        CHECK_EQ(invoke<double>(*code, cellValue, 1.5, 2.5), 2.5);
        CHECK_EQ(invoke<double>(*code, int32Value, 1.5, 2.5), 1.5);
        CHECK_EQ(invoke<double>(*code, doubleValue, 1.5, 2.5), 1.5);
        CHECK_EQ(invoke<double>(*code, falseValue, 1.5, 2.5), 2.5);
    }

    {
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int64_t>(proc, root);
        root->clearSuccessors();
        root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, NotEqual, Origin(),
            root->appendNew<Value>(
                proc, BitAnd, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), numberTag)),
            root->appendNew<Const64Value>(proc, Origin(), 0)));

        auto code = compileProc(proc);
        CHECK_EQ(invoke<int32_t>(*code, cellValue), 0);
        CHECK_EQ(invoke<int32_t>(*code, int32Value), 1);
        CHECK_EQ(invoke<int32_t>(*code, doubleValue), 1);
        CHECK_EQ(invoke<int32_t>(*code, falseValue), 0);
    }
}

void testSelectFold(intptr_t value)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<intptr_t, intptr_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, Equal, Origin(),
                root->appendNew<ConstPtrValue>(proc, Origin(), value),
                root->appendNew<ConstPtrValue>(proc, Origin(), 42)),
            arguments[0],
            arguments[1]));

    auto code = compileProc(proc);
    CHECK(invoke<intptr_t>(*code, 1, 2) == (value == 42 ? 1 : 2));
    CHECK(invoke<intptr_t>(*code, 642462, 32533) == (value == 42 ? 642462 : 32533));
}

void testSelectInvert()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<intptr_t, intptr_t, intptr_t>(proc, root);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Select, Origin(),
            root->appendNew<Value>(
                proc, Equal, Origin(),
                root->appendNew<Value>(
                    proc, NotEqual, Origin(),
                    arguments[0],
                    root->appendNew<ConstPtrValue>(proc, Origin(), 42)),
                root->appendNew<Const32Value>(proc, Origin(), 0)),
            arguments[1],
            arguments[2]));

    auto code = compileProc(proc);
    CHECK(invoke<intptr_t>(*code, 42, 1, 2) == 1);
    CHECK(invoke<intptr_t>(*code, 42, 642462, 32533) == 642462);
    CHECK(invoke<intptr_t>(*code, 43, 1, 2) == 2);
    CHECK(invoke<intptr_t>(*code, 43, 642462, 32533) == 32533);
}

void testCheckSelect()
{
    Procedure proc;
    if (proc.optLevel() < 1)
        return;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    CheckValue* check = root->appendNew<CheckValue>(
        proc, Check, Origin(),
        root->appendNew<Value>(
            proc, Add, Origin(),
            root->appendNew<Value>(
                proc, Select, Origin(),
                root->appendNew<Value>(
                    proc, BitAnd, Origin(),
                    arguments[0],
                    root->appendNew<Const32Value>(proc, Origin(), 0xff)),
                root->appendNew<ConstPtrValue>(proc, Origin(), -42),
                root->appendNew<ConstPtrValue>(proc, Origin(), 35)),
            root->appendNew<ConstPtrValue>(proc, Origin(), 42)));
    unsigned generationCount = 0;
    check->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);

            generationCount++;
            jit.move(CCallHelpers::TrustedImm32(666), GPRInfo::returnValueGPR);
            jit.emitFunctionEpilogue();
            jit.ret();
        });

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Const32Value>(proc, Origin(), 0));

    auto code = compileProc(proc);
    CHECK_EQ(generationCount, 1u);
    CHECK_EQ(invoke<int>(*code, true), 0);
    CHECK_EQ(invoke<int>(*code, false), 666);
}

void testCheckSelectCheckSelect()
{
    Procedure proc;
    if (proc.optLevel() < 1)
        return;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t>(proc, root);
    CheckValue* check = root->appendNew<CheckValue>(
        proc, Check, Origin(),
        root->appendNew<Value>(
            proc, Add, Origin(),
            root->appendNew<Value>(
                proc, Select, Origin(),
                root->appendNew<Value>(
                    proc, BitAnd, Origin(),
                    arguments[0],
                    root->appendNew<Const32Value>(proc, Origin(), 0xff)),
                root->appendNew<ConstPtrValue>(proc, Origin(), -42),
                root->appendNew<ConstPtrValue>(proc, Origin(), 35)),
            root->appendNew<ConstPtrValue>(proc, Origin(), 42)));

    unsigned generationCount = 0;
    check->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);

            generationCount++;
            jit.move(CCallHelpers::TrustedImm32(666), GPRInfo::returnValueGPR);
            jit.emitFunctionEpilogue();
            jit.ret();
        });

    CheckValue* check2 = root->appendNew<CheckValue>(
        proc, Check, Origin(),
        root->appendNew<Value>(
            proc, Add, Origin(),
            root->appendNew<Value>(
                proc, Select, Origin(),
                root->appendNew<Value>(
                    proc, BitAnd, Origin(),
                    arguments[1],
                    root->appendNew<Const32Value>(proc, Origin(), 0xff)),
                root->appendNew<ConstPtrValue>(proc, Origin(), -43),
                root->appendNew<ConstPtrValue>(proc, Origin(), 36)),
            root->appendNew<ConstPtrValue>(proc, Origin(), 43)));

    unsigned generationCount2 = 0;
    check2->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);

            generationCount2++;
            jit.move(CCallHelpers::TrustedImm32(667), GPRInfo::returnValueGPR);
            jit.emitFunctionEpilogue();
            jit.ret();
        });

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Const32Value>(proc, Origin(), 0));

    auto code = compileProc(proc);
    CHECK_EQ(generationCount, 1u);
    CHECK_EQ(generationCount2, 1u);
    CHECK_EQ(invoke<int>(*code, true, true), 0);
    CHECK_EQ(invoke<int>(*code, false, true), 666);
    CHECK_EQ(invoke<int>(*code, true, false), 667);
}

void testCheckSelectAndCSE()
{
    Procedure proc;
    if (proc.optLevel() < 1)
        return;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    auto* selectValue = root->appendNew<Value>(
        proc, Select, Origin(),
        root->appendNew<Value>(
            proc, BitAnd, Origin(),
            arguments[0],
            root->appendNew<Const32Value>(proc, Origin(), 0xff)),
        root->appendNew<ConstPtrValue>(proc, Origin(), -42),
        root->appendNew<ConstPtrValue>(proc, Origin(), 35));

    auto* constant = root->appendNew<ConstPtrValue>(proc, Origin(), 42);
    auto* addValue = root->appendNew<Value>(proc, Add, Origin(), selectValue, constant);

    CheckValue* check = root->appendNew<CheckValue>(proc, Check, Origin(), addValue);
    unsigned generationCount = 0;
    check->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);

            generationCount++;
            jit.move(CCallHelpers::TrustedImm32(666), GPRInfo::returnValueGPR);
            jit.emitFunctionEpilogue();
            jit.ret();
        });

    auto* addValue2 = root->appendNew<Value>(proc, Add, Origin(), selectValue, constant);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(proc, Add, Origin(), addValue, addValue2));

    auto code = compileProc(proc);
    CHECK_EQ(generationCount, 1u);
    CHECK_EQ(invoke<int>(*code, true), 0);
    CHECK_EQ(invoke<int>(*code, false), 666);
}

void testCheckSelectAndDeadCheckCSE()
{
    // Exercises the specializeSelect phase (B3SpecializeSelect.h) together with reduceStrength's pure
    // CSE.
    //
    // When a Check is reached, within selectSpecializationBound, from a Select that has a constant arm,
    // the phase specializes the Select: it splits the block at the Check, clones the values between the
    // Select and the Check into a then/else pair of blocks -- substituting the Select's then/else value
    // in each -- and replaces the originals with Phis at the merge. Void values in that range (such as
    // an intermediate Check) are removed from the original block and re-emitted in both arms.
    //
    // The IR (single block):
    //
    //   @cond = arg1
    //   @sel  = Select(arg0, -42, 35)   ; Select with a constant arm
    //           Check(@cond)            ; intermediate Check
    //   @add  = Add(@sel, 42)
    //           Check(@add)             ; triggering Check (reaches @sel within the bound)
    //           Check(@cond)            ; later Check on the same condition (CSE)
    //           Return(@add)
    //
    Procedure proc;
    if (proc.optLevel() < 1)
        return;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t>(proc, root);

    // Condition shared by the intermediate and later Checks, so the later Check is a CSE candidate. A
    // plain argument: each Check is kept (the condition isn't a known constant) and doesn't lead back to
    // the Select.
    Value* condition = arguments[1];

    auto appendCheck = [&] (Value* predicate, int32_t exitValue) {
        CheckValue* check = root->appendNew<CheckValue>(proc, Check, Origin(), predicate);
        check->setGenerator(
            [exitValue] (CCallHelpers& jit, const StackmapGenerationParams&) {
                AllowMacroScratchRegisterUsage allowScratch(jit);
                jit.move(CCallHelpers::TrustedImm32(exitValue), GPRInfo::returnValueGPR);
                jit.emitFunctionEpilogue();
                jit.ret();
            });
    };

    // Defined before the Select so the Select -> triggering-Check run stays within
    // selectSpecializationBound: Select, intermediate Check, Add, triggering Check.
    auto* constant = root->appendNew<ConstPtrValue>(proc, Origin(), 42);

    // (1) The Select to specialize: at least one data arm is constant.
    auto* selectValue = root->appendNew<Value>(
        proc, Select, Origin(),
        arguments[0],
        root->appendNew<ConstPtrValue>(proc, Origin(), -42),
        root->appendNew<ConstPtrValue>(proc, Origin(), 35));

    // (2) An intermediate Check between the Select and the triggering Check. Specialization moves it out
    //     of this block and clones it into both arms.
    appendCheck(condition, 1);

    // (3) Add consuming the Select, feeding (4); keeps the Select within bound 3 of the triggering Check.
    auto* addValue = root->appendNew<Value>(proc, Add, Origin(), selectValue, constant);

    // (4) The Check that triggers specialization: it reaches the Select within selectSpecializationBound.
    appendCheck(addValue, 2);

    // (5) A later Check on the SAME condition as (2), so pure CSE relates the two across the specialized
    //     region.
    appendCheck(condition, 3);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), addValue);

    // After specialization the merged value is unchanged: select(true, -42, 35) + 42 == 0, with no Check
    // firing for these inputs.
    auto code = compileProc(proc);
    CHECK_EQ(invoke<intptr_t>(*code, 1, 0), 0);
}

void testCheckSelectWithPhiBeforeCheck()
{
    // A Phi fed by an Upsilon in its own block, sitting between a specializable Select and the Check,
    // as FTL emits for a value with a single incoming definition:
    //
    //   @sel = Select(arg0 & 0xff, -42, 35)
    //          Upsilon(@sel, ^phi)
    //   @phi = Phi()
    //   @add = Add(@sel, 42)
    //          Check(@add)
    //          Return(@phi)
    //
    // A Phi takes its value from Upsilons rather than from its children, so it cannot be cloned into
    // the arms of a specialized Select.
    Procedure proc;
    if (proc.optLevel() < 1)
        return;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    auto* constant = root->appendNew<ConstPtrValue>(proc, Origin(), 42);
    auto* selectValue = root->appendNew<Value>(
        proc, Select, Origin(),
        root->appendNew<Value>(
            proc, BitAnd, Origin(),
            arguments[0],
            root->appendNew<Const32Value>(proc, Origin(), 0xff)),
        root->appendNew<ConstPtrValue>(proc, Origin(), -42),
        root->appendNew<ConstPtrValue>(proc, Origin(), 35));
    UpsilonValue* upsilon = root->appendNew<UpsilonValue>(proc, Origin(), selectValue);
    Value* phi = root->appendNew<Value>(proc, Phi, pointerType(), Origin());
    upsilon->setPhi(phi);
    auto* addValue = root->appendNew<Value>(proc, Add, Origin(), selectValue, constant);

    CheckValue* check = root->appendNew<CheckValue>(proc, Check, Origin(), addValue);
    check->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            jit.move(CCallHelpers::TrustedImm32(666), GPRInfo::returnValueGPR);
            jit.emitFunctionEpilogue();
            jit.ret();
        });

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), phi);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<intptr_t>(*code, true), -42);
    CHECK_EQ(invoke<intptr_t>(*code, false), 666);
}

void testCheckSelectWithUpsilonBeforeCheck()
{
    // An Upsilon between a specializable Select and the Check, feeding a Phi in a later block:
    //
    //   root:
    //     @sel = Select(arg0 & 0xff, -42, 35)
    //            Upsilon(@sel, ^phi)
    //     @add = Add(@sel, 42)
    //            Check(@add)
    //            Jump(#tail)
    //   tail:
    //     @phi = Phi()
    //            Return(@phi)
    //
    // Specialization clones the Upsilon into both arms, each writing the same Phi.
    Procedure proc;
    if (proc.optLevel() < 1)
        return;
    BasicBlock* root = proc.addBlock();
    BasicBlock* tail = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    auto* constant = root->appendNew<ConstPtrValue>(proc, Origin(), 42);
    auto* selectValue = root->appendNew<Value>(
        proc, Select, Origin(),
        root->appendNew<Value>(
            proc, BitAnd, Origin(),
            arguments[0],
            root->appendNew<Const32Value>(proc, Origin(), 0xff)),
        root->appendNew<ConstPtrValue>(proc, Origin(), -42),
        root->appendNew<ConstPtrValue>(proc, Origin(), 35));
    UpsilonValue* upsilon = root->appendNew<UpsilonValue>(proc, Origin(), selectValue);
    auto* addValue = root->appendNew<Value>(proc, Add, Origin(), selectValue, constant);

    CheckValue* check = root->appendNew<CheckValue>(proc, Check, Origin(), addValue);
    check->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            jit.move(CCallHelpers::TrustedImm32(666), GPRInfo::returnValueGPR);
            jit.emitFunctionEpilogue();
            jit.ret();
        });
    root->setSuccessors(FrequentedBlock(tail));
    root->appendNew<Value>(proc, Jump, Origin());

    Value* phi = tail->appendNew<Value>(proc, Phi, pointerType(), Origin());
    upsilon->setPhi(phi);
    tail->clearSuccessors();
    tail->appendNew<Value>(proc, Return, Origin(), phi);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<intptr_t>(*code, true), -42);
    CHECK_EQ(invoke<intptr_t>(*code, false), 666);
}

void testFloatingPointDiamondToSelectDouble()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenBlock = proc.addBlock();
    BasicBlock* elseBlock = proc.addBlock();
    BasicBlock* join = proc.addBlock();
    Value* arg = cCallArgumentValues<double>(proc, root)[0];

    Value* condition = root->appendNew<Value>(
        proc, LessThan, Origin(),
        arg,
        root->appendNew<ConstDoubleValue>(proc, Origin(), 0.0));
    root->appendNew<Value>(proc, Branch, Origin(), condition);
    root->setSuccessors(FrequentedBlock(thenBlock), FrequentedBlock(elseBlock));

    Value* negated = thenBlock->appendNew<Value>(proc, Neg, Origin(), arg);
    UpsilonValue* thenUpsilon = thenBlock->appendNew<UpsilonValue>(proc, Origin(), negated);
    thenBlock->appendNew<Value>(proc, Jump, Origin());
    thenBlock->setSuccessors(FrequentedBlock(join));

    UpsilonValue* elseUpsilon = elseBlock->appendNew<UpsilonValue>(proc, Origin(), arg);
    elseBlock->appendNew<Value>(proc, Jump, Origin());
    elseBlock->setSuccessors(FrequentedBlock(join));

    Value* phi = join->appendNew<Value>(proc, Phi, Double, Origin());
    thenUpsilon->setPhi(phi);
    elseUpsilon->setPhi(phi);
    join->appendNew<Value>(proc, Return, Origin(), phi);

    proc.resetReachability();
    bool changed = specializeSelect(proc);
    validate(proc);
    CHECK_EQ(changed, isARM64());

    unsigned selectCount = 0;
    for (Value* value : *root) {
        if (value->opcode() == Select) {
            CHECK(value->type() == Double);
            ++selectCount;
        }
    }
    if (isARM64()) {
        CHECK_EQ(selectCount, 1u);
        CHECK_EQ(root->last()->opcode(), Jump);
        CHECK_EQ(root->taken().block(), join);
    } else {
        CHECK_EQ(selectCount, 0u);
        CHECK_EQ(root->last()->opcode(), Branch);
    }

    auto code = compileProc(proc);
    CHECK_EQ(invoke<double>(*code, -2.5), 2.5);
    CHECK_EQ(invoke<double>(*code, 2.5), 2.5);
    double negZero = invoke<double>(*code, -0.0);
    CHECK_EQ(negZero, 0.0);
    CHECK(std::signbit(negZero));
    CHECK(std::isnan(invoke<double>(*code, std::numeric_limits<double>::quiet_NaN())));
}

void testFloatingPointDiamondToSelectFloat()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenBlock = proc.addBlock();
    BasicBlock* elseBlock = proc.addBlock();
    BasicBlock* join = proc.addBlock();
    Value* arg = cCallArgumentValues<float>(proc, root)[0];

    Value* condition = root->appendNew<Value>(
        proc, LessThan, Origin(),
        arg,
        root->appendNew<ConstFloatValue>(proc, Origin(), 0.0f));
    root->appendNew<Value>(proc, Branch, Origin(), condition);
    root->setSuccessors(FrequentedBlock(thenBlock), FrequentedBlock(elseBlock));

    Value* negated = thenBlock->appendNew<Value>(proc, Neg, Origin(), arg);
    UpsilonValue* thenUpsilon = thenBlock->appendNew<UpsilonValue>(proc, Origin(), negated);
    thenBlock->appendNew<Value>(proc, Jump, Origin());
    thenBlock->setSuccessors(FrequentedBlock(join));

    UpsilonValue* elseUpsilon = elseBlock->appendNew<UpsilonValue>(proc, Origin(), arg);
    elseBlock->appendNew<Value>(proc, Jump, Origin());
    elseBlock->setSuccessors(FrequentedBlock(join));

    Value* phi = join->appendNew<Value>(proc, Phi, Float, Origin());
    thenUpsilon->setPhi(phi);
    elseUpsilon->setPhi(phi);
    join->appendNew<Value>(proc, Return, Origin(), phi);

    proc.resetReachability();
    bool changed = specializeSelect(proc);
    validate(proc);
    CHECK_EQ(changed, isARM64());

    unsigned selectCount = 0;
    for (Value* value : *root) {
        if (value->opcode() == Select) {
            CHECK(value->type() == Float);
            ++selectCount;
        }
    }
    if (isARM64()) {
        CHECK_EQ(selectCount, 1u);
        CHECK_EQ(root->last()->opcode(), Jump);
        CHECK_EQ(root->taken().block(), join);
    } else {
        CHECK_EQ(selectCount, 0u);
        CHECK_EQ(root->last()->opcode(), Branch);
    }

    auto code = compileProc(proc);
    CHECK_EQ(invoke<float>(*code, -1.5f), 1.5f);
    CHECK_EQ(invoke<float>(*code, 2.5f), 2.5f);
    float negZero = invoke<float>(*code, -0.0f);
    CHECK_EQ(negZero, 0.0f);
    CHECK(std::signbit(negZero));
    CHECK(std::isnan(invoke<float>(*code, std::numeric_limits<float>::quiet_NaN())));
}

void testFloatingPointDiamondToSelectSameValue()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenBlock = proc.addBlock();
    BasicBlock* elseBlock = proc.addBlock();
    BasicBlock* join = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, double>(proc, root).eager();

    root->appendNew<Value>(proc, Branch, Origin(), arguments[0]);
    root->setSuccessors(FrequentedBlock(thenBlock), FrequentedBlock(elseBlock));

    UpsilonValue* thenUpsilon = thenBlock->appendNew<UpsilonValue>(proc, Origin(), arguments[1]);
    thenBlock->appendNew<Value>(proc, Jump, Origin());
    thenBlock->setSuccessors(FrequentedBlock(join));

    UpsilonValue* elseUpsilon = elseBlock->appendNew<UpsilonValue>(proc, Origin(), arguments[1]);
    elseBlock->appendNew<Value>(proc, Jump, Origin());
    elseBlock->setSuccessors(FrequentedBlock(join));

    Value* phi = join->appendNew<Value>(proc, Phi, Double, Origin());
    thenUpsilon->setPhi(phi);
    elseUpsilon->setPhi(phi);
    join->appendNew<Value>(proc, Return, Origin(), phi);

    proc.resetReachability();
    bool changed = specializeSelect(proc);
    validate(proc);
    CHECK_EQ(changed, isARM64());

    for (Value* value : *root)
        CHECK(value->opcode() != Select);
    if (isARM64()) {
        CHECK_EQ(root->last()->opcode(), Jump);
        CHECK_EQ(root->taken().block(), join);
    } else
        CHECK_EQ(root->last()->opcode(), Branch);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<double>(*code, 1, 3.25), 3.25);
    CHECK_EQ(invoke<double>(*code, 0, -7.5), -7.5);
}

void testFloatingPointDiamondToSelectRejected()
{
    auto runCase = [](bool rare, bool isWasm, bool extraOp) {
        Procedure proc;
        proc.setIsWasm(isWasm);
        BasicBlock* root = proc.addBlock();
        BasicBlock* thenBlock = proc.addBlock();
        BasicBlock* elseBlock = proc.addBlock();
        BasicBlock* join = proc.addBlock();
        Value* arg = cCallArgumentValues<double>(proc, root)[0];

        Value* one = extraOp ? root->appendNew<ConstDoubleValue>(proc, Origin(), 1.0) : nullptr;
        Value* condition = root->appendNew<Value>(
            proc, LessThan, Origin(),
            arg,
            root->appendNew<ConstDoubleValue>(proc, Origin(), 0.0));
        root->appendNew<Value>(proc, Branch, Origin(), condition);
        root->setSuccessors(
            FrequentedBlock(thenBlock, rare ? FrequencyClass::Rare : FrequencyClass::Normal),
            FrequentedBlock(elseBlock));

        Value* thenValue = thenBlock->appendNew<Value>(proc, Neg, Origin(), arg);
        if (extraOp)
            thenValue = thenBlock->appendNew<Value>(proc, Add, Origin(), thenValue, one);
        UpsilonValue* thenUpsilon = thenBlock->appendNew<UpsilonValue>(proc, Origin(), thenValue);
        thenBlock->appendNew<Value>(proc, Jump, Origin());
        thenBlock->setSuccessors(FrequentedBlock(join));

        UpsilonValue* elseUpsilon = elseBlock->appendNew<UpsilonValue>(proc, Origin(), arg);
        elseBlock->appendNew<Value>(proc, Jump, Origin());
        elseBlock->setSuccessors(FrequentedBlock(join));

        Value* phi = join->appendNew<Value>(proc, Phi, Double, Origin());
        thenUpsilon->setPhi(phi);
        elseUpsilon->setPhi(phi);
        join->appendNew<Value>(proc, Return, Origin(), phi);

        proc.resetReachability();
        CHECK(!specializeSelect(proc));
        validate(proc);
        CHECK_EQ(root->last()->opcode(), Branch);
    };

    runCase(true, false, false);
    runCase(false, true, false);
    runCase(false, false, true);
}

NODELETE double b3Pow(double x, int y)
{
    if (y < 0 || y > 1000)
        return pow(x, y);
    double result = 1;
    while (y) {
        if (y & 1)
            result *= x;
        x *= x;
        y >>= 1;
    }
    return result;
}

void testPowDoubleByIntegerLoop(double xOperand, int32_t yOperand)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<double, int32_t>(proc, root);
    Value* argumentX = arguments[0];
    Value* argumentY = arguments[1];
    auto result = powDoubleInt32(proc, root, Origin(), argumentX, argumentY);
    BasicBlock* continuation = result.first;
    continuation->clearSuccessors();
    continuation->appendNew<Value>(proc, Return, Origin(), result.second);

    CHECK(isIdentical(compileAndRun<double>(proc, xOperand, yOperand), b3Pow(xOperand, yOperand)));
}

void testTruncOrHigh()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Trunc, Origin(),
            root->appendNew<Value>(
                proc, BitOr, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), 0x100000000))));

    int64_t value = 0x123456781234;
    CHECK_EQ(compileAndRun<int>(proc, value), 0x56781234);
}

void testTruncOrLow()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Trunc, Origin(),
            root->appendNew<Value>(
                proc, BitOr, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), 0x1000000))));

    int64_t value = 0x123456781234;
    CHECK_EQ(compileAndRun<int>(proc, value), 0x57781234);
}

void testBitAndOrHigh()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, BitAnd, Origin(),
            root->appendNew<Value>(
                proc, BitOr, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), 0x8)),
            root->appendNew<Const64Value>(proc, Origin(), 0x777777777777)));

    int64_t value = 0x123456781234;
    CHECK_EQ(compileAndRun<int64_t>(proc, value), 0x123456701234ll);
}

void testBitAndOrLow()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, BitAnd, Origin(),
            root->appendNew<Value>(
                proc, BitOr, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), 0x1)),
            root->appendNew<Const64Value>(proc, Origin(), 0x777777777777)));

    int64_t value = 0x123456781234;
    CHECK_EQ(compileAndRun<int64_t>(proc, value), 0x123456701235ll);
}

void testBranch64Equal(int64_t left, int64_t right)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenCase = proc.addBlock();
    BasicBlock* elseCase = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t, int64_t>(proc, root);

    Value* leftArgument = arguments[0];
    Value* rightArgument = arguments[1];

    root->setSuccessors(FrequentedBlock(thenCase), FrequentedBlock(elseCase));
    root->appendNew<Value>(proc, Branch, Origin(), root->appendNew<Value>(proc, Equal, Origin(), leftArgument, rightArgument));

    bool trueResult = true;
    thenCase->clearSuccessors();
    thenCase->appendNew<Value>(proc, Return, Origin(), thenCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            thenCase->appendNew<ConstPtrValue>(proc, Origin(), &trueResult)));

    bool elseResult = false;
    elseCase->clearSuccessors();
    elseCase->appendNew<Value>(proc, Return, Origin(), elseCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            elseCase->appendNew<ConstPtrValue>(proc, Origin(), &elseResult)));

    CHECK(compileAndRun<bool>(proc, left, right) == (left == right));
}

void testBranch64EqualImm(int64_t left, int64_t right)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenCase = proc.addBlock();
    BasicBlock* elseCase = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    Value* arg1 = arguments[0];
    Value* arg2 = root->appendNew<Const64Value>(proc, Origin(), right);
    root->setSuccessors(FrequentedBlock(thenCase), FrequentedBlock(elseCase));
    root->appendNew<Value>(proc, Branch, Origin(), root->appendNew<Value>(proc, Equal, Origin(), arg1, arg2));

    bool trueResult = true;
    thenCase->clearSuccessors();
    thenCase->appendNew<Value>(proc, Return, Origin(), thenCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            thenCase->appendNew<ConstPtrValue>(proc, Origin(), &trueResult)));

    bool elseResult = false;
    elseCase->clearSuccessors();
    elseCase->appendNew<Value>(proc, Return, Origin(), elseCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            elseCase->appendNew<ConstPtrValue>(proc, Origin(), &elseResult)));

    CHECK(compileAndRun<bool>(proc, left) == (left == right));
}

void testBranch64EqualMem(int64_t left, int64_t right)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenCase = proc.addBlock();
    BasicBlock* elseCase = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t*, int64_t>(proc, root);

    Value* arg1 = root->appendNew<MemoryValue>(
        proc, Load, Int64, Origin(),
        arguments[0]);
    Value* arg2 = arguments[1];
    root->setSuccessors(FrequentedBlock(thenCase), FrequentedBlock(elseCase));
    root->appendNew<Value>(proc, Branch, Origin(), root->appendNew<Value>(proc, Equal, Origin(), arg1, arg2));

    bool trueResult = true;
    thenCase->clearSuccessors();
    thenCase->appendNew<Value>(proc, Return, Origin(), thenCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            thenCase->appendNew<ConstPtrValue>(proc, Origin(), &trueResult)));

    bool elseResult = false;
    elseCase->clearSuccessors();
    elseCase->appendNew<Value>(proc, Return, Origin(), elseCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            elseCase->appendNew<ConstPtrValue>(proc, Origin(), &elseResult)));

    CHECK(compileAndRun<bool>(proc, &left, right) == (left == right));
}

void testBranch64EqualMemImm(int64_t left, int64_t right)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenCase = proc.addBlock();
    BasicBlock* elseCase = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t*>(proc, root);

    Value* arg1 = root->appendNew<MemoryValue>(
        proc, Load, pointerType(), Origin(),
        arguments[0]);
    Value* arg2 = root->appendNew<ConstPtrValue>(proc, Origin(), right);
    root->setSuccessors(FrequentedBlock(thenCase), FrequentedBlock(elseCase));
    root->appendNew<Value>(proc, Branch, Origin(), root->appendNew<Value>(proc, Equal, Origin(), arg1, arg2));

    bool trueResult = true;
    thenCase->clearSuccessors();
    thenCase->appendNew<Value>(proc, Return, Origin(), thenCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            thenCase->appendNew<ConstPtrValue>(proc, Origin(), &trueResult)));

    bool elseResult = false;
    elseCase->clearSuccessors();
    elseCase->appendNew<Value>(proc, Return, Origin(), elseCase->appendNew<MemoryValue>(
            proc, Load8Z, Origin(),
            elseCase->appendNew<ConstPtrValue>(proc, Origin(), &elseResult)));

    CHECK(compileAndRun<bool>(proc, &left) == (left == right));
}

void testStore8Load8Z(int32_t value)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    int8_t byte;
    Value* ptr = root->appendNew<ConstPtrValue>(proc, Origin(), &byte);

    root->appendNew<MemoryValue>(
        proc, Store8, Origin(),
        arguments[0],
        ptr);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<MemoryValue>(proc, Load8Z, Origin(), ptr));

    CHECK_EQ(compileAndRun<int32_t>(proc, value), static_cast<uint8_t>(value));
}

void testStore16Load16Z(int32_t value)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    int16_t byte;
    Value* ptr = root->appendNew<ConstPtrValue>(proc, Origin(), &byte);

    root->appendNew<MemoryValue>(
        proc, Store16, Origin(),
        arguments[0],
        ptr);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<MemoryValue>(proc, Load16Z, Origin(), ptr));

    CHECK_EQ(compileAndRun<int32_t>(proc, value), static_cast<uint16_t>(value));
}

static void testSShrShl32(int32_t value, int32_t sshrAmount, int32_t shlAmount)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, SShr, Origin(),
            root->appendNew<Value>(
                proc, Shl, Origin(),
                arguments[0],
                root->appendNew<Const32Value>(proc, Origin(), shlAmount)),
            root->appendNew<Const32Value>(proc, Origin(), sshrAmount)));

    CHECK(
        compileAndRun<int32_t>(proc, value)
        == ((value << (shlAmount & 31)) >> (sshrAmount & 31)));
}

static void testSShrMulConstantInt32Operand(int32_t value, int64_t multiplier, int32_t amount)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, SShr, Origin(),
            root->appendNew<Value>(
                proc, Mul, Origin(),
                root->appendNew<Value>(proc, SExt32, Origin(), arguments[0]),
                root->appendNew<Const64Value>(proc, Origin(), multiplier * (static_cast<int64_t>(1) << amount))),
            root->appendNew<Const32Value>(proc, Origin(), amount)));

    CHECK_EQ(compileAndRun<int64_t>(proc, value), static_cast<int64_t>(value) * multiplier);
}

static void testSShrMulConstantInt64Operand(int64_t value, int64_t multiplier, int32_t amount)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    int64_t shiftedMultiplier = multiplier * (static_cast<int64_t>(1) << amount);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, SShr, Origin(),
            root->appendNew<Value>(
                proc, Mul, Origin(),
                arguments[0],
                root->appendNew<Const64Value>(proc, Origin(), shiftedMultiplier)),
            root->appendNew<Const32Value>(proc, Origin(), amount)));

    int64_t product = static_cast<int64_t>(static_cast<uint64_t>(value) * static_cast<uint64_t>(shiftedMultiplier));
    CHECK_EQ(compileAndRun<int64_t>(proc, value), product >> amount);
}

static void testSShrShl64(int64_t value, int32_t sshrAmount, int32_t shlAmount)
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, SShr, Origin(),
            root->appendNew<Value>(
                proc, Shl, Origin(),
                arguments[0],
                root->appendNew<Const32Value>(proc, Origin(), shlAmount)),
            root->appendNew<Const32Value>(proc, Origin(), sshrAmount)));

    CHECK(
        compileAndRun<int64_t>(proc, value)
        == ((value << (shlAmount & 63)) >> (sshrAmount & 63)));
}

void testTrivialInfiniteLoop()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* loop = proc.addBlock();
    root->setSuccessors(FrequentedBlock(loop));
    root->appendNew<Value>(proc, Jump, Origin());
    loop->setSuccessors(FrequentedBlock(loop));
    loop->appendNew<Value>(proc, Jump, Origin());

    compileProc(proc);
}

void testFoldPathEqual()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenBlock = proc.addBlock();
    BasicBlock* elseBlock = proc.addBlock();
    auto arguments = cCallArgumentValues<long>(proc, root);

    Value* arg = arguments[0];

    root->setSuccessors(FrequentedBlock(thenBlock), FrequentedBlock(elseBlock));
    root->appendNew<Value>(proc, Branch, Origin(), arg);

    thenBlock->clearSuccessors();
    thenBlock->appendNew<Value>(proc, Return, Origin(), thenBlock->appendNew<Value>(
            proc, Equal, Origin(), arg, thenBlock->appendNew<ConstPtrValue>(proc, Origin(), 0)));

    elseBlock->clearSuccessors();
    elseBlock->appendNew<Value>(proc, Return, Origin(), elseBlock->appendNew<Value>(
            proc, Equal, Origin(), arg, elseBlock->appendNew<ConstPtrValue>(proc, Origin(), 0)));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<intptr_t>(*code, 0L), 1);
    CHECK_EQ(invoke<intptr_t>(*code, 1L), 0);
    CHECK_EQ(invoke<intptr_t>(*code, 42L), 0);
}

void testLShiftSelf32()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);
    Value* argument = arguments[0];
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(proc, Shl, Origin(), argument, argument));

    auto code = compileProc(proc);

    auto check = [&] (int32_t value) {
        CHECK_EQ(invoke<int32_t>(*code, value), value << (value & 31));
    };

    check(0);
    check(1);
    check(31);
    check(32);
}

void testRShiftSelf32()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    Value* argument = arguments[0];
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(proc, SShr, Origin(), argument, argument));

    auto code = compileProc(proc);

    auto check = [&] (int32_t value) {
        CHECK_EQ(invoke<int32_t>(*code, value), value >> (value & 31));
    };

    check(0);
    check(1);
    check(31);
    check(32);
}

void testURShiftSelf32()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);
    Value* argument = arguments[0];
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(proc, ZShr, Origin(), argument, argument));

    auto code = compileProc(proc);

    auto check = [&] (uint32_t value) {
        CHECK_EQ(invoke<uint32_t>(*code, value), value >> (value & 31));
    };

    check(0);
    check(1);
    check(31);
    check(32);
}

void testLShiftSelf64()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);
    Value* argument = arguments[0];
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, Shl, Origin(), argument, root->appendNew<Value>(proc, Trunc, Origin(), argument)));

    auto code = compileProc(proc);

    auto check = [&] (int64_t value) {
        int64_t result = invoke<int64_t>(*code, value);
        CHECK_EQ(result, value << (value & 63));
    };

    check(0);
    check(1);
    check(31);
    check(32);
    check(63);
    check(64);
}

void testRShiftSelf64()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);
    Value* arg = arguments[0];
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, SShr, Origin(), arg, root->appendNew<Value>(proc, Trunc, Origin(), arg)));

    auto code = compileProc(proc);

    auto check = [&] (int64_t value) {
        CHECK_EQ(invoke<int64_t>(*code, value), value >> (value & 63));
    };

    check(0);
    check(1);
    check(31);
    check(32);
    check(63);
    check(64);
}

void testURShiftSelf64()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);
    Value* arg = arguments[0];
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Value>(
            proc, ZShr, Origin(), arg, root->appendNew<Value>(proc, Trunc, Origin(), arg)));

    auto code = compileProc(proc);

    auto check = [&] (uint64_t value) {
        CHECK_EQ(invoke<uint64_t>(*code, value), value >> (value & 63));
    };

    check(0);
    check(1);
    check(31);
    check(32);
    check(63);
    check(64);
}

void testPatchpointDoubleRegs()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<double>(proc, root);

    Value* arg = arguments[0];

    PatchpointValue* patchpoint = root->appendNew<PatchpointValue>(proc, Double, Origin());
    patchpoint->append(arg, ValueRep(FPRInfo::fpRegT0));
    patchpoint->resultConstraints = { ValueRep(FPRInfo::fpRegT0) };

    unsigned numCalls = 0;
    patchpoint->setGenerator(
        [&] (CCallHelpers&, const StackmapGenerationParams&) {
            numCalls++;
        });

    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), patchpoint);

    auto code = compileProc(proc);
    CHECK_EQ(numCalls, 1u);
    CHECK_EQ(invoke<double>(*code, 42.5), 42.5);
}

void testSpillDefSmallerThanUse()
{

    Procedure proc;
    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    // Move32.
    Value* arg32 = root->appendNew<Value>(
        proc, Trunc, Origin(),
        arguments[0]);
    Value* arg64 = root->appendNew<Value>(proc, ZExt32, Origin(), arg32);

    // Make sure arg64 is on the stack.
    PatchpointValue* forceSpill = root->appendNew<PatchpointValue>(proc, Int64, Origin());
    RegisterSet clobberSet = RegisterSet::allGPRs();
    clobberSet.exclude(RegisterSet::stackRegisters());
    clobberSet.exclude(RegisterSet::reservedHardwareRegisters());
    clobberSet.remove(GPRInfo::returnValueGPR); // Force the return value for aliasing below.
    forceSpill->clobberLate(clobberSet);
    forceSpill->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            jit.xor64(params[0].gpr(), params[0].gpr());
        });

    // On x86, Sub admit an address for any operand. If it uses the stack, the top bits must be zero.
    Value* result = root->appendNew<Value>(proc, Sub, Origin(), forceSpill, arg64);
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), result);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int64_t>(*code, 0xffffffff00000000), 0);
}

void testSpillUseLargerThanDef()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    BasicBlock* thenCase = proc.addBlock();
    BasicBlock* elseCase = proc.addBlock();
    BasicBlock* tail = proc.addBlock();
    auto arguments = cCallArgumentValues<int, int64_t>(proc, root);

    RegisterSet clobberSet = RegisterSet::allGPRs();
    clobberSet.exclude(RegisterSet::stackRegisters());
    clobberSet.exclude(RegisterSet::reservedHardwareRegisters());

    Value* condition = arguments[0];
    Value* argument = arguments[1];
    root->setSuccessors(FrequentedBlock(thenCase), FrequentedBlock(elseCase));
    root->appendNew<Value>(proc, Branch, Origin(), condition);

    Value* truncated = thenCase->appendNew<Value>(proc, ZExt32, Origin(),
        thenCase->appendNew<Value>(proc, Trunc, Origin(), argument));
    UpsilonValue* thenResult = thenCase->appendNew<UpsilonValue>(proc, Origin(), truncated);
    thenCase->setSuccessors(FrequentedBlock(tail));
    thenCase->appendNew<Value>(proc, Jump, Origin());

    UpsilonValue* elseResult = elseCase->appendNew<UpsilonValue>(proc, Origin(), argument);
    elseCase->setSuccessors(FrequentedBlock(tail));
    elseCase->appendNew<Value>(proc, Jump, Origin());

    for (unsigned i = 0; i < 100; ++i) {
        PatchpointValue* preventTailDuplication = tail->appendNew<PatchpointValue>(proc, Void, Origin());
        preventTailDuplication->clobberLate(clobberSet);
        preventTailDuplication->setGenerator([] (CCallHelpers&, const StackmapGenerationParams&) { });
    }

    PatchpointValue* forceSpill = tail->appendNew<PatchpointValue>(proc, Void, Origin());
    forceSpill->clobberLate(clobberSet);
    forceSpill->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            clobberSet.forEach([&] (Reg reg) {
                jit.move(CCallHelpers::TrustedImm64(0xffffffffffffffff), reg.gpr());
            });
        });

    Value* phi = tail->appendNew<Value>(proc, Phi, Int64, Origin());
    thenResult->setPhi(phi);
    elseResult->setPhi(phi);
    tail->clearSuccessors();
    tail->appendNew<Value>(proc, Return, Origin(), phi);

    auto code = compileProc(proc);
    CHECK(invoke<uint64_t>(*code, 1, 0xffffffff00000000) == 0);
    CHECK(invoke<uint64_t>(*code, 0, 0xffffffff00000000) == 0xffffffff00000000);

    // A second time since the previous run is still on the stack.
    CHECK(invoke<uint64_t>(*code, 1, 0xffffffff00000000) == 0);

}

void testLateRegister()
{
    Procedure proc;

    if (!proc.optLevel()) {
        // FIXME: Make O0 handle such situations:
        // https://bugs.webkit.org/show_bug.cgi?id=194633
        return;
    }

    BasicBlock* root = proc.addBlock();

    // This works by making all but 1 register be input to the first patchpoint as LateRegister.
    // The other 1 register is just a regular Register input. We assert our result is the regular
    // register input. There would be no other way for the register allocator to arrange things
    // because LateRegister interferes with the result.
    // Then, the second patchpoint takes the result of the first as an argument and asks for
    // it in a register that was a LateRegister. This is to incentivize the register allocator
    // to use that LateRegister as the result for the first patchpoint. But of course it can not do that.
    // So it must issue a mov after the first patchpoint from the first's result into the second's input.

    RegisterSet regs = RegisterSet::allGPRs();
    regs.exclude(RegisterSet::stackRegisters());
    regs.exclude(RegisterSet::reservedHardwareRegisters());
    Vector<Value*> lateUseArgs;
    unsigned result = 0;
    for (GPRReg reg = CCallHelpers::firstRegister(); reg <= CCallHelpers::lastRegister(); reg = CCallHelpers::nextRegister(reg)) {
        if (!regs.contains(reg, IgnoreVectors))
            continue;
        result++;
        if (reg == GPRInfo::regT0)
            continue;
        Value* value = root->appendNew<Const64Value>(proc, Origin(), 1);
        lateUseArgs.append(value);
    }
    Value* regularUse = root->appendNew<Const64Value>(proc, Origin(), 1);
    PatchpointValue* firstPatchpoint = root->appendNew<PatchpointValue>(proc, pointerType(), Origin());
    {
        unsigned i = 0;
        for (GPRReg reg = CCallHelpers::firstRegister(); reg <= CCallHelpers::lastRegister(); reg = CCallHelpers::nextRegister(reg)) {
            if (!regs.contains(reg, IgnoreVectors))
                continue;
            if (reg == GPRInfo::regT0)
                continue;
            Value* value = lateUseArgs[i++];
            firstPatchpoint->append(value, ValueRep::lateReg(reg));
        }
        firstPatchpoint->append(regularUse, ValueRep::reg(GPRInfo::regT0));
    }

    firstPatchpoint->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            CHECK_EQ(params[0].gpr(), GPRInfo::regT0);
            // Note that regT0 should also start off as 1, so we're implicitly starting our add with 1, which is also an argument.
            unsigned skipped = 0;
            for (unsigned i = 1; i < params.size(); i++) {
                if (params[i].gpr() == params[0].gpr()) {
                    skipped = i;
                    continue;
                }
                jit.addPtr(params[i].gpr(), params[0].gpr());
            }
            CHECK(!!skipped);
        });

    PatchpointValue* secondPatchpoint = root->appendNew<PatchpointValue>(proc, pointerType(), Origin());
    secondPatchpoint->append(firstPatchpoint, ValueRep::reg(GPRInfo::regT1));
    secondPatchpoint->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            CHECK_EQ(params[1].gpr(), GPRInfo::regT1);
            jit.nop();
            jit.nop();
            jit.move(params[1].gpr(), params[0].gpr());
            jit.nop();
            jit.nop();
        });
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), secondPatchpoint);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<uintptr_t>(*code), result);
}

JSC_DECLARE_NOEXCEPT_JIT_OPERATION(interpreterPrint, void, (Vector<intptr_t>* stream, intptr_t value));
JSC_DEFINE_NOEXCEPT_JIT_OPERATION(interpreterPrint, void, (Vector<intptr_t>* stream, intptr_t value))
{
    stream->append(value);
}

void testInterpreter()
{
    // This implements a silly interpreter to test building custom switch statements using
    // Patchpoint.

    Procedure proc;

    BasicBlock* root = proc.addBlock();
    BasicBlock* dispatch = proc.addBlock();
    BasicBlock* addToDataPointer = proc.addBlock();
    BasicBlock* addToCodePointer = proc.addBlock();
    BasicBlock* addToCodePointerTaken = proc.addBlock();
    BasicBlock* addToCodePointerNotTaken = proc.addBlock();
    BasicBlock* addToData = proc.addBlock();
    BasicBlock* print = proc.addBlock();
    BasicBlock* stop = proc.addBlock();
    auto arguments = cCallArgumentValues<void*, void*, void*>(proc, root);

    Variable* dataPointer = proc.addVariable(pointerType());
    Variable* codePointer = proc.addVariable(pointerType());

    root->appendNew<VariableValue>(
        proc, Set, Origin(), dataPointer,
        arguments[0]);
    root->appendNew<VariableValue>(
        proc, Set, Origin(), codePointer,
        arguments[1]);
    Value* context = arguments[2];
    root->setSuccessors(FrequentedBlock(dispatch));
    root->appendNew<Value>(proc, Jump, Origin());

    // NOTE: It's totally valid for this patchpoint to be tail-duplicated.
    Value* codePointerValue =
        dispatch->appendNew<VariableValue>(proc, B3::Get, Origin(), codePointer);
    Value* opcode = dispatch->appendNew<MemoryValue>(
        proc, Load, pointerType(), Origin(), codePointerValue);
    PatchpointValue* polyJump = dispatch->appendNew<PatchpointValue>(proc, Void, Origin());
    polyJump->effects = Effects();
    polyJump->effects.terminal = true;
    polyJump->appendSomeRegister(opcode);
    polyJump->clobber(RegisterSet::macroClobberedGPRs());
    polyJump->numGPScratchRegisters = 2;
    dispatch->appendSuccessor(FrequentedBlock(addToDataPointer));
    dispatch->appendSuccessor(FrequentedBlock(addToCodePointer));
    dispatch->appendSuccessor(FrequentedBlock(addToData));
    dispatch->appendSuccessor(FrequentedBlock(print));
    dispatch->appendSuccessor(FrequentedBlock(stop));

    // Our "opcodes".
    static constexpr intptr_t AddDP = 0;
    static constexpr intptr_t AddCP = 1;
    static constexpr intptr_t Add = 2;
    static constexpr intptr_t Print = 3;
    static constexpr intptr_t Stop = 4;

    polyJump->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            Vector<Box<CCallHelpers::Label>> labels = params.successorLabels();

            CodePtr<JSSwitchPtrTag>* jumpTable = std::bit_cast<CodePtr<JSSwitchPtrTag>*>(
                params.proc().addDataSection(sizeof(CodePtr<JSSwitchPtrTag>) * labels.size()));

            GPRReg scratch = params.gpScratch(0);

            jit.move(CCallHelpers::TrustedImmPtr(jumpTable), scratch);
            jit.loadPtr(CCallHelpers::BaseIndex(scratch, params[0].gpr(), CCallHelpers::ScalePtr), scratch);
            jit.farJump(scratch, JSSwitchPtrTag);

            jit.addLinkTask(
                [&, jumpTable, labels] (LinkBuffer& linkBuffer) {
                    for (unsigned i = labels.size(); i--;)
                        jumpTable[i] = linkBuffer.locationOf<JSSwitchPtrTag>(*labels[i]);
                });
        });

    // AddDP <operand>: adds <operand> to DP.
    codePointerValue =
        addToDataPointer->appendNew<VariableValue>(proc, B3::Get, Origin(), codePointer);
    addToDataPointer->appendNew<VariableValue>(
        proc, Set, Origin(), dataPointer,
        addToDataPointer->appendNew<Value>(
            proc, B3::Add, Origin(),
            addToDataPointer->appendNew<VariableValue>(proc, B3::Get, Origin(), dataPointer),
            addToDataPointer->appendNew<Value>(
                proc, Mul, Origin(),
                addToDataPointer->appendNew<MemoryValue>(
                    proc, Load, pointerType(), Origin(), codePointerValue, static_cast<int32_t>(sizeof(intptr_t))),
                addToDataPointer->appendIntConstant(
                    proc, Origin(), pointerType(), sizeof(intptr_t)))));
    addToDataPointer->appendNew<VariableValue>(
        proc, Set, Origin(), codePointer,
        addToDataPointer->appendNew<Value>(
            proc, B3::Add, Origin(), codePointerValue,
            addToDataPointer->appendIntConstant(
                proc, Origin(), pointerType(), sizeof(intptr_t) * 2)));
    addToDataPointer->setSuccessors(FrequentedBlock(dispatch));
    addToDataPointer->appendNew<Value>(proc, Jump, Origin());

    // AddCP <operand>: adds <operand> to CP if the current value at DP is non-zero, otherwise
    // falls through normally.
    codePointerValue =
        addToCodePointer->appendNew<VariableValue>(proc, B3::Get, Origin(), codePointer);
    Value* dataPointerValue =
        addToCodePointer->appendNew<VariableValue>(proc, B3::Get, Origin(), dataPointer);
    addToCodePointer->setSuccessors(FrequentedBlock(addToCodePointerTaken), FrequentedBlock(addToCodePointerNotTaken));
    addToCodePointer->appendNew<Value>(proc, Branch, Origin(), addToCodePointer->appendNew<MemoryValue>(
        proc, Load, pointerType(), Origin(), dataPointerValue));
    addToCodePointerTaken->appendNew<VariableValue>(
        proc, Set, Origin(), codePointer,
        addToCodePointerTaken->appendNew<Value>(
            proc, B3::Add, Origin(), codePointerValue,
            addToCodePointerTaken->appendNew<Value>(
                proc, Mul, Origin(),
                addToCodePointerTaken->appendNew<MemoryValue>(
                    proc, Load, pointerType(), Origin(), codePointerValue, static_cast<int32_t>(sizeof(intptr_t))),
                addToCodePointerTaken->appendIntConstant(
                    proc, Origin(), pointerType(), sizeof(intptr_t)))));
    addToCodePointerTaken->setSuccessors(FrequentedBlock(dispatch));
    addToCodePointerTaken->appendNew<Value>(proc, Jump, Origin());
    addToCodePointerNotTaken->appendNew<VariableValue>(
        proc, Set, Origin(), codePointer,
        addToCodePointerNotTaken->appendNew<Value>(
            proc, B3::Add, Origin(), codePointerValue,
            addToCodePointerNotTaken->appendIntConstant(
                proc, Origin(), pointerType(), sizeof(intptr_t) * 2)));
    addToCodePointerNotTaken->setSuccessors(FrequentedBlock(dispatch));
    addToCodePointerNotTaken->appendNew<Value>(proc, Jump, Origin());

    // Add <operand>: adds <operand> to the slot pointed to by DP.
    codePointerValue = addToData->appendNew<VariableValue>(proc, B3::Get, Origin(), codePointer);
    dataPointerValue = addToData->appendNew<VariableValue>(proc, B3::Get, Origin(), dataPointer);
    addToData->appendNew<MemoryValue>(
        proc, Store, Origin(),
        addToData->appendNew<Value>(
            proc, B3::Add, Origin(),
            addToData->appendNew<MemoryValue>(
                proc, Load, pointerType(), Origin(), dataPointerValue),
            addToData->appendNew<MemoryValue>(
                proc, Load, pointerType(), Origin(), codePointerValue, static_cast<int32_t>(sizeof(intptr_t)))),
        dataPointerValue);
    addToData->appendNew<VariableValue>(
        proc, Set, Origin(), codePointer,
        addToData->appendNew<Value>(
            proc, B3::Add, Origin(), codePointerValue,
            addToData->appendIntConstant(proc, Origin(), pointerType(), sizeof(intptr_t) * 2)));
    addToData->setSuccessors(FrequentedBlock(dispatch));
    addToData->appendNew<Value>(proc, Jump, Origin());

    // Print: "prints" the value pointed to by DP. What this actually means is that the value is
    // appended to the stream vector by the interpreterPrint function.
    codePointerValue = print->appendNew<VariableValue>(proc, B3::Get, Origin(), codePointer);
    dataPointerValue = print->appendNew<VariableValue>(proc, B3::Get, Origin(), dataPointer);
    print->appendNew<CCallValue>(
        proc, Void, Origin(),
        print->appendNew<ConstPtrValue>(
            proc, Origin(), tagCFunction<OperationPtrTag>(interpreterPrint)),
        context,
        print->appendNew<MemoryValue>(proc, Load, pointerType(), Origin(), dataPointerValue));
    print->appendNew<VariableValue>(
        proc, Set, Origin(), codePointer,
        print->appendNew<Value>(
            proc, B3::Add, Origin(), codePointerValue,
            print->appendIntConstant(proc, Origin(), pointerType(), sizeof(intptr_t))));
    print->setSuccessors(FrequentedBlock(dispatch));
    print->appendNew<Value>(proc, Jump, Origin());

    // Stop: returns.
    stop->clearSuccessors();
    stop->appendNew<Value>(proc, Return, Origin(), stop->appendIntConstant(proc, Origin(), pointerType(), 0));

    auto interpreter = compileProc(proc);

    Vector<uintptr_t> data;
    Vector<uintptr_t> code;
    Vector<uintptr_t> stream;

    data.append(1);
    data.append(0);

    if (shouldBeVerbose(proc))
        dataLog("data = ", listDump(data), "\n");

    // We'll write a program that prints the numbers 1..100.
    // We expect DP to point at #0.
    code.append(AddCP);
    code.append(6); // go to loop body

    // Loop re-entry:
    // We expect DP to point at #1 and for #1 to be offset by -100.
    code.append(Add);
    code.append(100);

    code.append(AddDP);
    code.append(-1);

    // Loop header:
    // We expect DP to point at #0.
    code.append(AddDP);
    code.append(1);

    code.append(Add);
    code.append(1);

    code.append(Print);

    code.append(Add);
    code.append(-100);

    // We want to stop if it's zero and continue if it's non-zero. AddCP takes the branch if it's
    // non-zero.
    code.append(AddCP);
    code.append(-11); // go to loop re-entry.

    code.append(Stop);

    if (shouldBeVerbose(proc))
        dataLog("code = ", listDump(code), "\n");

    CHECK(!invoke<intptr_t>(*interpreter, data.span().data(), code.span().data(), &stream));

    CHECK_EQ(stream.size(), 100u);
    for (unsigned i = 0; i < 100; ++i)
        CHECK_EQ(stream[i], i + 1);

    if (shouldBeVerbose(proc))
        dataLog("stream = ", listDump(stream), "\n");
}

void testReduceStrengthCheckBottomUseInAnotherBlock()
{
    Procedure proc;
    if (proc.optLevel() < 1)
        return;

    BasicBlock* one = proc.addBlock();
    BasicBlock* two = proc.addBlock();
    auto arguments = cCallArgumentValues<intptr_t>(proc, two);

    CheckValue* check = one->appendNew<CheckValue>(
        proc, Check, Origin(), one->appendNew<Const32Value>(proc, Origin(), 1));
    check->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            AllowMacroScratchRegisterUsage allowScratch(jit);

            jit.move(CCallHelpers::TrustedImm32(666), GPRInfo::returnValueGPR);
            jit.emitFunctionEpilogue();
            jit.ret();
        });
    Value* arg = arguments[0];
    one->setSuccessors(FrequentedBlock(two));
    one->appendNew<Value>(proc, Jump, Origin());

    check = two->appendNew<CheckValue>(
        proc, CheckAdd, Origin(), arg,
        two->appendNew<ConstPtrValue>(proc, Origin(), 1));
    check->setGenerator(
        [&] (CCallHelpers&, const StackmapGenerationParams&) {
            CHECK(!"Should not execute");
        });
    two->clearSuccessors();
    two->appendNew<Value>(proc, Return, Origin(), check);

    proc.resetReachability();
    reduceStrength(proc);
}

void testResetReachabilityDanglingReference()
{
    Procedure proc;

    BasicBlock* one = proc.addBlock();
    BasicBlock* two = proc.addBlock();

    UpsilonValue* upsilon = one->appendNew<UpsilonValue>(
        proc, Origin(), one->appendNew<Const32Value>(proc, Origin(), 42));
    one->clearSuccessors();
    one->appendNew<Value>(proc, Oops, Origin());

    Value* phi = two->appendNew<Value>(proc, Phi, Int32, Origin());
    upsilon->setPhi(phi);
    two->clearSuccessors();
    two->appendNew<Value>(proc, Oops, Origin());

    proc.resetReachability();
    validate(proc);
}

void testEntrySwitchSimple()
{
    Procedure proc;
    proc.setNumEntrypoints(3);

    BasicBlock* root = proc.addBlock();
    BasicBlock* one = proc.addBlock();
    BasicBlock* two = proc.addBlock();
    BasicBlock* three = proc.addBlock();
    auto arguments = cCallArgumentValues<int, int>(proc, root).eager();

    root->appendNew<Value>(proc, EntrySwitch, Origin());
    root->appendSuccessor(FrequentedBlock(one));
    root->appendSuccessor(FrequentedBlock(two));
    root->appendSuccessor(FrequentedBlock(three));

    one->appendNew<Value>(
        proc, Return, Origin(),
        one->appendNew<Value>(
            proc, Add, Origin(),
            arguments[0],
            arguments[1]));

    two->appendNew<Value>(
        proc, Return, Origin(),
        two->appendNew<Value>(
            proc, Sub, Origin(),
            arguments[0],
            arguments[1]));

    three->appendNew<Value>(
        proc, Return, Origin(),
        three->appendNew<Value>(
            proc, Mul, Origin(),
            arguments[0],
            arguments[1]));

    prepareForGeneration(proc);

    CCallHelpers jit;
    generate(proc, jit);
    LinkBuffer linkBuffer(jit, nullptr);
    CodeLocationLabel<JITCompilationPtrTag> labelOne = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(0));
    CodeLocationLabel<JITCompilationPtrTag> labelTwo = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(1));
    CodeLocationLabel<JITCompilationPtrTag> labelThree = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(2));

    MacroAssemblerCodeRef<JITCompilationPtrTag> codeRef = FINALIZE_CODE(linkBuffer, JITCompilationPtrTag, nullptr, "testb3 compilation");

    CHECK_EQ(invoke<int>(labelOne, 1, 2), 3);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2), -1);
    CHECK_EQ(invoke<int>(labelThree, 1, 2), 2);
    CHECK_EQ(invoke<int>(labelOne, -1, 2), 1);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2), -3);
    CHECK_EQ(invoke<int>(labelThree, -1, 2), -2);
}

void testEntrySwitchNoEntrySwitch()
{
    Procedure proc;
    proc.setNumEntrypoints(3);

    BasicBlock* root = proc.addBlock();
    auto arguments = cCallArgumentValues<int, int>(proc, root);

    root->appendNew<Value>(
        proc, Return, Origin(),
        root->appendNew<Value>(
            proc, Add, Origin(),
            arguments[0],
            arguments[1]));

    prepareForGeneration(proc);

    CCallHelpers jit;
    generate(proc, jit);
    LinkBuffer linkBuffer(jit, nullptr);
    CodeLocationLabel<JITCompilationPtrTag> labelOne = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(0));
    CodeLocationLabel<JITCompilationPtrTag> labelTwo = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(1));
    CodeLocationLabel<JITCompilationPtrTag> labelThree = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(2));

    MacroAssemblerCodeRef<JITCompilationPtrTag> codeRef = FINALIZE_CODE(linkBuffer, JITCompilationPtrTag, nullptr, "testb3 compilation");

    CHECK_EQ(invoke<int>(labelOne, 1, 2), 3);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2), 3);
    CHECK_EQ(invoke<int>(labelThree, 1, 2), 3);
    CHECK_EQ(invoke<int>(labelOne, -1, 2), 1);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2), 1);
    CHECK_EQ(invoke<int>(labelThree, -1, 2), 1);
}

void testEntrySwitchWithCommonPaths()
{
    Procedure proc;
    proc.setNumEntrypoints(3);

    BasicBlock* root = proc.addBlock();
    BasicBlock* one = proc.addBlock();
    BasicBlock* two = proc.addBlock();
    BasicBlock* three = proc.addBlock();
    BasicBlock* end = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t>(proc, root).eager();

    root->appendNew<Value>(proc, EntrySwitch, Origin());
    root->appendSuccessor(FrequentedBlock(one));
    root->appendSuccessor(FrequentedBlock(two));
    root->appendSuccessor(FrequentedBlock(three));

    UpsilonValue* upsilonOne = one->appendNew<UpsilonValue>(
        proc, Origin(),
        one->appendNew<Value>(
            proc, Add, Origin(),
            arguments[0],
            arguments[1]));
    one->appendNew<Value>(proc, Jump, Origin());
    one->setSuccessors(FrequentedBlock(end));

    UpsilonValue* upsilonTwo = two->appendNew<UpsilonValue>(
        proc, Origin(),
        two->appendNew<Value>(
            proc, Sub, Origin(),
            arguments[0],
            arguments[1]));
    two->appendNew<Value>(proc, Jump, Origin());
    two->setSuccessors(FrequentedBlock(end));

    UpsilonValue* upsilonThree = three->appendNew<UpsilonValue>(
        proc, Origin(),
        three->appendNew<Value>(
            proc, Mul, Origin(),
            arguments[0],
            arguments[1]));
    three->appendNew<Value>(proc, Jump, Origin());
    three->setSuccessors(FrequentedBlock(end));

    Value* phi = end->appendNew<Value>(proc, Phi, Int32, Origin());
    upsilonOne->setPhi(phi);
    upsilonTwo->setPhi(phi);
    upsilonThree->setPhi(phi);

    end->appendNew<Value>(
        proc, Return, Origin(),
        end->appendNew<Value>(
            proc, chill(Mod), Origin(),
            phi, arguments[2]));

    prepareForGeneration(proc);

    CCallHelpers jit;
    generate(proc, jit);
    LinkBuffer linkBuffer(jit, nullptr);
    CodeLocationLabel<JITCompilationPtrTag> labelOne = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(0));
    CodeLocationLabel<JITCompilationPtrTag> labelTwo = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(1));
    CodeLocationLabel<JITCompilationPtrTag> labelThree = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(2));

    MacroAssemblerCodeRef<JITCompilationPtrTag> codeRef = FINALIZE_CODE(linkBuffer, JITCompilationPtrTag, nullptr, "testb3 compilation");

    CHECK_EQ(invoke<int>(labelOne, 1, 2, 10), 3);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2, 10), -1);
    CHECK_EQ(invoke<int>(labelThree, 1, 2, 10), 2);
    CHECK_EQ(invoke<int>(labelOne, -1, 2, 10), 1);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2, 10), -3);
    CHECK_EQ(invoke<int>(labelThree, -1, 2, 10), -2);
    CHECK_EQ(invoke<int>(labelOne, 1, 2, 2), 1);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2, 2), -1);
    CHECK_EQ(invoke<int>(labelThree, 1, 2, 2), 0);
    CHECK_EQ(invoke<int>(labelOne, -1, 2, 2), 1);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2, 2), -1);
    CHECK_EQ(invoke<int>(labelThree, -1, 2, 2), 0);
    CHECK_EQ(invoke<int>(labelOne, 1, 2, 0), 0);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2, 0), 0);
    CHECK_EQ(invoke<int>(labelThree, 1, 2, 0), 0);
    CHECK_EQ(invoke<int>(labelOne, -1, 2, 0), 0);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2, 0), 0);
    CHECK_EQ(invoke<int>(labelThree, -1, 2, 0), 0);
}

void testEntrySwitchWithCommonPathsAndNonTrivialEntrypoint()
{
    Procedure proc;
    proc.setNumEntrypoints(3);

    BasicBlock* root = proc.addBlock();
    BasicBlock* negate = proc.addBlock();
    BasicBlock* dispatch = proc.addBlock();
    BasicBlock* one = proc.addBlock();
    BasicBlock* two = proc.addBlock();
    BasicBlock* three = proc.addBlock();
    BasicBlock* end = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t, int32_t, int32_t, intptr_t>(proc, root).eager();

    UpsilonValue* upsilonBase = root->appendNew<UpsilonValue>(
        proc, Origin(), arguments[0]);
    root->appendNew<Value>(
        proc, Branch, Origin(),
        root->appendNew<Value>(
            proc, BitAnd, Origin(),
            arguments[3],
            root->appendNew<ConstPtrValue>(proc, Origin(), 0xff)));
    root->setSuccessors(FrequentedBlock(negate), FrequentedBlock(dispatch));

    UpsilonValue* upsilonNegate = negate->appendNew<UpsilonValue>(
        proc, Origin(),
        negate->appendNew<Value>(
            proc, Neg, Origin(),
            arguments[0]));
    negate->appendNew<Value>(proc, Jump, Origin());
    negate->setSuccessors(FrequentedBlock(dispatch));

    Value* arg0 = dispatch->appendNew<Value>(proc, Phi, Int32, Origin());
    upsilonBase->setPhi(arg0);
    upsilonNegate->setPhi(arg0);
    dispatch->appendNew<Value>(proc, EntrySwitch, Origin());
    dispatch->appendSuccessor(FrequentedBlock(one));
    dispatch->appendSuccessor(FrequentedBlock(two));
    dispatch->appendSuccessor(FrequentedBlock(three));

    UpsilonValue* upsilonOne = one->appendNew<UpsilonValue>(
        proc, Origin(),
        one->appendNew<Value>(
            proc, Add, Origin(),
            arg0, arguments[1]));
    one->appendNew<Value>(proc, Jump, Origin());
    one->setSuccessors(FrequentedBlock(end));

    UpsilonValue* upsilonTwo = two->appendNew<UpsilonValue>(
        proc, Origin(),
        two->appendNew<Value>(
            proc, Sub, Origin(),
            arg0, arguments[1]));
    two->appendNew<Value>(proc, Jump, Origin());
    two->setSuccessors(FrequentedBlock(end));

    UpsilonValue* upsilonThree = three->appendNew<UpsilonValue>(
        proc, Origin(),
        three->appendNew<Value>(
            proc, Mul, Origin(),
            arg0, arguments[1]));
    three->appendNew<Value>(proc, Jump, Origin());
    three->setSuccessors(FrequentedBlock(end));

    Value* phi = end->appendNew<Value>(proc, Phi, Int32, Origin());
    upsilonOne->setPhi(phi);
    upsilonTwo->setPhi(phi);
    upsilonThree->setPhi(phi);

    end->appendNew<Value>(
        proc, Return, Origin(),
        end->appendNew<Value>(
            proc, chill(Mod), Origin(),
            phi, arguments[2]));

    prepareForGeneration(proc);

    CCallHelpers jit;
    generate(proc, jit);
    LinkBuffer linkBuffer(jit, nullptr);
    CodeLocationLabel<JITCompilationPtrTag> labelOne = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(0));
    CodeLocationLabel<JITCompilationPtrTag> labelTwo = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(1));
    CodeLocationLabel<JITCompilationPtrTag> labelThree = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(2));

    MacroAssemblerCodeRef<JITCompilationPtrTag> codeRef = FINALIZE_CODE(linkBuffer, JITCompilationPtrTag, nullptr, "testb3 compilation");

    CHECK_EQ(invoke<int>(labelOne, 1, 2, 10, false), 3);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2, 10, false), -1);
    CHECK_EQ(invoke<int>(labelThree, 1, 2, 10, false), 2);
    CHECK_EQ(invoke<int>(labelOne, -1, 2, 10, false), 1);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2, 10, false), -3);
    CHECK_EQ(invoke<int>(labelThree, -1, 2, 10, false), -2);
    CHECK_EQ(invoke<int>(labelOne, 1, 2, 10, true), 1);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2, 10, true), -3);
    CHECK_EQ(invoke<int>(labelThree, 1, 2, 10, true), -2);
    CHECK_EQ(invoke<int>(labelOne, -1, 2, 10, true), 3);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2, 10, true), -1);
    CHECK_EQ(invoke<int>(labelThree, -1, 2, 10, true), 2);
    CHECK_EQ(invoke<int>(labelOne, 1, 2, 2, false), 1);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2, 2, false), -1);
    CHECK_EQ(invoke<int>(labelThree, 1, 2, 2, false), 0);
    CHECK_EQ(invoke<int>(labelOne, -1, 2, 2, false), 1);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2, 2, false), -1);
    CHECK_EQ(invoke<int>(labelThree, -1, 2, 2, false), 0);
    CHECK_EQ(invoke<int>(labelOne, 1, 2, 0, false), 0);
    CHECK_EQ(invoke<int>(labelTwo, 1, 2, 0, false), 0);
    CHECK_EQ(invoke<int>(labelThree, 1, 2, 0, false), 0);
    CHECK_EQ(invoke<int>(labelOne, -1, 2, 0, false), 0);
    CHECK_EQ(invoke<int>(labelTwo, -1, 2, 0, false), 0);
    CHECK_EQ(invoke<int>(labelThree, -1, 2, 0, false), 0);
}

void testEntrySwitchLoop()
{
    // This is a completely absurd use of EntrySwitch, where it impacts the loop condition. This
    // should cause duplication of either nearly the entire Procedure. At time of writing, we ended
    // up duplicating all of it, which is fine. It's important to test this case, to make sure that
    // the duplication algorithm can handle interesting control flow.

    Procedure proc;
    proc.setNumEntrypoints(2);

    BasicBlock* root = proc.addBlock();
    BasicBlock* loopHeader = proc.addBlock();
    BasicBlock* loopFooter = proc.addBlock();
    BasicBlock* end = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    UpsilonValue* initialValue = root->appendNew<UpsilonValue>(
        proc, Origin(), arguments[0]);
    root->appendNew<Value>(proc, Jump, Origin());
    root->setSuccessors(loopHeader);

    Value* valueInLoop = loopHeader->appendNew<Value>(proc, Phi, Int32, Origin());
    initialValue->setPhi(valueInLoop);
    Value* newValue = loopHeader->appendNew<Value>(
        proc, Add, Origin(), valueInLoop,
        loopHeader->appendNew<Const32Value>(proc, Origin(), 1));
    loopHeader->appendNew<Value>(proc, EntrySwitch, Origin());
    loopHeader->appendSuccessor(end);
    loopHeader->appendSuccessor(loopFooter);

    loopFooter->appendNew<UpsilonValue>(proc, Origin(), newValue, valueInLoop);
    loopFooter->appendNew<Value>(
        proc, Branch, Origin(),
        loopFooter->appendNew<Value>(
            proc, LessThan, Origin(), newValue,
            loopFooter->appendNew<Const32Value>(proc, Origin(), 100)));
    loopFooter->setSuccessors(loopHeader, end);

    end->appendNew<Value>(proc, Return, Origin(), newValue);

    prepareForGeneration(proc);

    CCallHelpers jit;
    generate(proc, jit);
    LinkBuffer linkBuffer(jit, nullptr);
    CodeLocationLabel<JITCompilationPtrTag> labelOne = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(0));
    CodeLocationLabel<JITCompilationPtrTag> labelTwo = linkBuffer.locationOf<JITCompilationPtrTag>(proc.code().entrypointLabel(1));

    MacroAssemblerCodeRef<JITCompilationPtrTag> codeRef = FINALIZE_CODE(linkBuffer, JITCompilationPtrTag, nullptr, "testb3 compilation");

    CHECK_EQ(invoke<int>(labelOne, 0), 1);
    CHECK_EQ(invoke<int>(labelOne, 42), 43);
    CHECK_EQ(invoke<int>(labelOne, 1000), 1001);

    CHECK_EQ(invoke<int>(labelTwo, 0), 100);
    CHECK_EQ(invoke<int>(labelTwo, 42), 100);
    CHECK_EQ(invoke<int>(labelTwo, 1000), 1001);
}

void testSomeEarlyRegister()
{
    auto run = [&] (bool succeed) {
        Procedure proc;
    
        BasicBlock* root = proc.addBlock();
    
        PatchpointValue* patchpoint = root->appendNew<PatchpointValue>(proc, Int32, Origin());
        patchpoint->resultConstraints = { ValueRep::reg(GPRInfo::returnValueGPR) };
        bool ranFirstPatchpoint = false;
        patchpoint->setGenerator(
            [&] (CCallHelpers&, const StackmapGenerationParams& params) {
                CHECK_EQ(params[0].gpr(), GPRInfo::returnValueGPR);
                ranFirstPatchpoint = true;
            });
    
        Value* arg = patchpoint;
    
        patchpoint = root->appendNew<PatchpointValue>(proc, Int32, Origin());
        patchpoint->appendSomeRegister(arg);
        if (succeed)
            patchpoint->resultConstraints = { ValueRep::SomeEarlyRegister };
        bool ranSecondPatchpoint = false;
        unsigned optLevel = proc.optLevel();
        patchpoint->setGenerator(
            [&] (CCallHelpers&, const StackmapGenerationParams& params) {
                if (succeed)
                    CHECK(params[0].gpr() != params[1].gpr());
                else if (optLevel > 1)
                    CHECK_EQ(params[0].gpr(), params[1].gpr());
                ranSecondPatchpoint = true;
            });
    
        root->appendNew<Value>(proc, Return, Origin(), patchpoint);
    
        compileProc(proc);
        CHECK(ranFirstPatchpoint);
        CHECK(ranSecondPatchpoint);
    };

    run(true);
    run(false);
}

void testBranchBitAndImmFusion(
    B3::Opcode valueModifier, Type valueType, int64_t constant,
    Air::Opcode expectedOpcode, Air::Arg::Kind firstKind)
{
    // Currently this test should pass on all CPUs. But some CPUs may not support this fused
    // instruction. It's OK to skip this test on those CPUs.

    Procedure proc;

    BasicBlock* root = proc.addBlock();
    BasicBlock* one = proc.addBlock();
    BasicBlock* two = proc.addBlock();
    auto arguments = cCallArgumentValues<int64_t>(proc, root);

    Value* left = arguments[0];

    if (valueModifier != Identity) {
        if (MemoryValue::accepts(valueModifier))
            left = root->appendNew<MemoryValue>(proc, valueModifier, valueType, Origin(), left);
        else
            left = root->appendNew<Value>(proc, valueModifier, valueType, Origin(), left);
    }

    root->appendNew<Value>(
        proc, Branch, Origin(),
        root->appendNew<Value>(
            proc, BitAnd, Origin(), left,
            root->appendIntConstant(proc, Origin(), valueType, constant)));
    root->setSuccessors(FrequentedBlock(one), FrequentedBlock(two));

    one->appendNew<Value>(proc, Oops, Origin());
    two->appendNew<Value>(proc, Oops, Origin());

    lowerToAirForTesting(proc);

    // The first basic block must end in a BranchTest64(resCond, tmp, bitImm).
    Air::Inst terminal = proc.code()[0]->last();
    CHECK_EQ(terminal.kind.opcode, expectedOpcode);
    CHECK_EQ(terminal.args()[0].kind(), Air::Arg::ResCond);
    CHECK_EQ(terminal.args()[1].kind(), firstKind);
    CHECK(terminal.args()[2].kind() == Air::Arg::BitImm || terminal.args()[2].kind() == Air::Arg::BitImm64);
}

void testTerminalPatchpointThatNeedsToBeSpilled()
{
    // This is a unit test for how FTL's heap allocation fast paths behave.
    Procedure proc;

    BasicBlock* root = proc.addBlock();
    BasicBlock* success = proc.addBlock();
    BasicBlock* slowPath = proc.addBlock();

    PatchpointValue* patchpoint = root->appendNew<PatchpointValue>(proc, Int32, Origin());
    patchpoint->effects.terminal = true;
    patchpoint->clobber(RegisterSet::macroClobberedGPRs());

    root->appendSuccessor(success);
    root->appendSuccessor(FrequentedBlock(slowPath, FrequencyClass::Rare));

    patchpoint->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            jit.move(CCallHelpers::TrustedImm32(42), params[0].gpr());
        
            CCallHelpers::Jump jumpToSuccess;
            if (!params.fallsThroughToSuccessor(0))
                jumpToSuccess = jit.jump();
        
            Vector<Box<CCallHelpers::Label>> labels = params.successorLabels();
        
            params.addLatePath(
                [=] (CCallHelpers& jit) {
                    if (jumpToSuccess.isSet())
                        jumpToSuccess.linkTo(*labels[0], &jit);
                });
        });

    Vector<Value*> args;
    {
        RegisterSet fillAllGPRsSet = proc.mutableGPRs();
        for (unsigned i = 0; i < fillAllGPRsSet.numberOfSetRegisters(); i++)
            args.append(success->appendNew<Const32Value>(proc, Origin(), i));
    }

    {
        // Now force all values into every available register.
        PatchpointValue* p = success->appendNew<PatchpointValue>(proc, Void, Origin());
        for (Value* v : args)
            p->append(v, ValueRep::SomeRegister);
        p->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });
    }

    {
        // Now require the original patchpoint to be materialized into a register.
        PatchpointValue* p = success->appendNew<PatchpointValue>(proc, Void, Origin());
        p->append(patchpoint, ValueRep::SomeRegister);
        p->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });
    }

    success->appendNew<Value>(proc, Return, Origin(), success->appendNew<Const32Value>(proc, Origin(), 10));

    slowPath->appendNew<Value>(proc, Return, Origin(), slowPath->appendNew<Const32Value>(proc, Origin(), 20));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int>(*code), 10);
}

void testTerminalPatchpointThatNeedsToBeSpilled2()
{
    // This is a unit test for how FTL's heap allocation fast paths behave.

    // Tail duplication will break the critical edge we're trying to test because it
    // will clone the slowPath block for both edges to it!
    Policy policy = Policy::fromProcessOptions();
    policy.upstream.maxTailDuplicationBlockSize = 0;
    policy.upstream.maxTailDuplicationBlockSuccessors = 0;

    Procedure proc(policy);

    // FIXME: Air O0/O1 allocator can't handle such programs. We rely on WasmAirIRGenerator
    // to not use any such constructs where the register allocator is cornered in such
    // a way.
    // https://bugs.webkit.org/show_bug.cgi?id=194633
    if (proc.optLevel() < 2)
        return;

    BasicBlock* root = proc.addBlock();
    BasicBlock* one = proc.addBlock();
    BasicBlock* success = proc.addBlock();
    BasicBlock* slowPath = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    Value* arg = arguments[0];

    root->appendNew<Value>(
        proc, Branch, Origin(), arg);
    root->appendSuccessor(one);
    root->appendSuccessor(FrequentedBlock(slowPath, FrequencyClass::Rare));

    PatchpointValue* patchpoint = one->appendNew<PatchpointValue>(proc, Int32, Origin());
    patchpoint->effects.terminal = true;
    patchpoint->clobber(RegisterSet::macroClobberedGPRs());
    patchpoint->append(arg, ValueRep::SomeRegister);

    one->appendSuccessor(success);
    one->appendSuccessor(FrequentedBlock(slowPath, FrequencyClass::Rare));

    patchpoint->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
            jit.move(CCallHelpers::TrustedImm32(666), params[0].gpr());
            auto goToFastPath = jit.branch32(CCallHelpers::Equal, params[1].gpr(), CCallHelpers::TrustedImm32(42));
            auto jumpToSlow = jit.jump();
        
            // Make sure the asserts here pass.
            params.fallsThroughToSuccessor(0);
            params.fallsThroughToSuccessor(1);

            Vector<Box<CCallHelpers::Label>> labels = params.successorLabels();
        
            params.addLatePath(
                [=] (CCallHelpers& jit) {
                    goToFastPath.linkTo(*labels[0], &jit);
                    jumpToSlow.linkTo(*labels[1], &jit);
                });
        });

    Vector<Value*> args;
    {
        RegisterSet fillAllGPRsSet = proc.mutableGPRs();
        for (unsigned i = 0; i < fillAllGPRsSet.numberOfSetRegisters(); i++)
            args.append(success->appendNew<Const32Value>(proc, Origin(), i));
    }

    {
        // Now force all values into every available register.
        PatchpointValue* p = success->appendNew<PatchpointValue>(proc, Void, Origin());
        for (Value* v : args)
            p->append(v, ValueRep::SomeRegister);
        p->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });
    }

    {
        // Now require the original patchpoint to be materialized into a register.
        PatchpointValue* p = success->appendNew<PatchpointValue>(proc, Void, Origin());
        p->append(patchpoint, ValueRep::SomeRegister);
        p->setGenerator([&] (CCallHelpers&, const StackmapGenerationParams&) { });
    }

    success->appendNew<Value>(proc, Return, Origin(), patchpoint);

    slowPath->appendNew<Value>(proc, Return, Origin(), arg);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int>(*code, 1), 1);
    CHECK_EQ(invoke<int>(*code, 0), 0);
    CHECK_EQ(invoke<int>(*code, 42), 666);
}

void testPatchpointTerminalReturnValue(bool successIsRare)
{
    // This is a unit test for how FTL's heap allocation fast paths behave.
    Procedure proc;

    BasicBlock* root = proc.addBlock();
    BasicBlock* success = proc.addBlock();
    BasicBlock* slowPath = proc.addBlock();
    BasicBlock* continuation = proc.addBlock();
    auto arguments = cCallArgumentValues<int32_t>(proc, root);

    Value* arg = arguments[0];

    PatchpointValue* patchpoint = root->appendNew<PatchpointValue>(proc, Int32, Origin());
    patchpoint->effects.terminal = true;
    patchpoint->clobber(RegisterSet::macroClobberedGPRs());

    if (successIsRare) {
        root->appendSuccessor(FrequentedBlock(success, FrequencyClass::Rare));
        root->appendSuccessor(slowPath);
    } else {
        root->appendSuccessor(success);
        root->appendSuccessor(FrequentedBlock(slowPath, FrequencyClass::Rare));
    }

    patchpoint->appendSomeRegister(arg);

    patchpoint->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams& params) {
            AllowMacroScratchRegisterUsage allowScratch(jit);
        
            CCallHelpers::Jump jumpToSlow =
                jit.branch32(CCallHelpers::Above, params[1].gpr(), CCallHelpers::TrustedImm32(42));
        
            jit.add32(CCallHelpers::TrustedImm32(31), params[1].gpr(), params[0].gpr());
        
            CCallHelpers::Jump jumpToSuccess;
            if (!params.fallsThroughToSuccessor(0))
                jumpToSuccess = jit.jump();
        
            Vector<Box<CCallHelpers::Label>> labels = params.successorLabels();
        
            params.addLatePath(
                [=] (CCallHelpers& jit) {
                    jumpToSlow.linkTo(*labels[1], &jit);
                    if (jumpToSuccess.isSet())
                        jumpToSuccess.linkTo(*labels[0], &jit);
                });
        });

    UpsilonValue* successUpsilon = success->appendNew<UpsilonValue>(proc, Origin(), patchpoint);
    success->appendNew<Value>(proc, Jump, Origin());
    success->setSuccessors(continuation);

    UpsilonValue* slowPathUpsilon = slowPath->appendNew<UpsilonValue>(
        proc, Origin(), slowPath->appendNew<Const32Value>(proc, Origin(), 666));
    slowPath->appendNew<Value>(proc, Jump, Origin());
    slowPath->setSuccessors(continuation);

    Value* phi = continuation->appendNew<Value>(proc, Phi, Int32, Origin());
    successUpsilon->setPhi(phi);
    slowPathUpsilon->setPhi(phi);
    continuation->appendNew<Value>(proc, Return, Origin(), phi);

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int>(*code, 0), 31);
    CHECK_EQ(invoke<int>(*code, 1), 32);
    CHECK_EQ(invoke<int>(*code, 41), 72);
    CHECK_EQ(invoke<int>(*code, 42), 73);
    CHECK_EQ(invoke<int>(*code, 43), 666);
    CHECK_EQ(invoke<int>(*code, -1), 666);
}

void testPrologueGeneratorLatePath()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    root->appendNew<Value>(proc, Return, Origin(), root->appendNew<Const32Value>(proc, Origin(), 1));

    Ref<Air::PrologueGenerator> defaultPrologue = proc.code().prologueGeneratorForEntrypoint(0);
    proc.code().setPrologueForEntrypoint(0, createSharedTask<Air::PrologueGeneratorFunction>(
        [=](CCallHelpers& jit, Air::Code& code, Air::GenerationContext& context) {
            defaultPrologue->run(jit, code, context);
            AllowMacroScratchRegisterUsage allowScratch(jit);
            auto slowPath = jit.branch32(CCallHelpers::Equal, GPRInfo::argumentGPR0, CCallHelpers::TrustedImm32(42));
            context.addLatePath(Origin(), [=](CCallHelpers& jit) {
                slowPath.link(&jit);
                jit.move(CCallHelpers::TrustedImm32(666), GPRInfo::returnValueGPR);
                // Callee saves were stored but not modified, so there is nothing to restore.
                jit.emitFunctionEpilogue();
                jit.ret();
            });
        }));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int>(*code, 0), 1);
    CHECK_EQ(invoke<int>(*code, 42), 666);
}

void testMemoryFence()
{
    Procedure proc;

    BasicBlock* root = proc.addBlock();

    root->appendNew<FenceValue>(proc, Origin());
    root->appendNew<Value>(proc, Return, Origin(), root->appendIntConstant(proc, Origin(), Int32, 42));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int>(*code), 42);
    if (isX86())
        checkUsesInstruction(*code, "lock orl $0x0, (%rsp)");
    if (isARM64())
        checkUsesInstruction(*code, dmbIsh);
    checkDoesNotUseInstruction(*code, "mfence");
    checkDoesNotUseInstruction(*code, dmbIshst);
}

void testStoreFence()
{
    Procedure proc;

    BasicBlock* root = proc.addBlock();

    root->appendNew<FenceValue>(proc, Origin(), HeapRange::top(), HeapRange());
    root->appendNew<Value>(proc, Return, Origin(), root->appendIntConstant(proc, Origin(), Int32, 42));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int>(*code), 42);
    checkDoesNotUseInstruction(*code, "lock");
    checkDoesNotUseInstruction(*code, "mfence");
    if (isARM64())
        checkUsesInstruction(*code, dmbIshst);
}

void testLoadFence()
{
    Procedure proc;

    BasicBlock* root = proc.addBlock();

    root->appendNew<FenceValue>(proc, Origin(), HeapRange(), HeapRange::top());
    root->appendNew<Value>(proc, Return, Origin(), root->appendIntConstant(proc, Origin(), Int32, 42));

    auto code = compileProc(proc);
    CHECK_EQ(invoke<int>(*code), 42);
    checkDoesNotUseInstruction(*code, "lock");
    checkDoesNotUseInstruction(*code, "mfence");
    if (isARM64())
        checkUsesInstruction(*code, dmbIsh);
    checkDoesNotUseInstruction(*code, dmbIshst);
}

void testTrappingLoad()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    int x = 42;
    MemoryValue* value = root->appendNew<MemoryValue>(
        proc, trapping(Load), Int32, Origin(),
        root->appendNew<ConstPtrValue>(proc, Origin(), &x));
    Effects expectedEffects;
    expectedEffects.exitsSideways = true;
    expectedEffects.controlDependent= true;
    expectedEffects.reads = HeapRange::top();
    CHECK_EQ(value->range(), HeapRange::top());
    CHECK_EQ(value->effects(), expectedEffects);
    value->setRange(HeapRange(0));
    CHECK_EQ(value->range(), HeapRange(0));
    CHECK_EQ(value->effects(), expectedEffects); // We still reads top!
    root->appendNew<Value>(proc, Return, Origin(), value);
    CHECK_EQ(compileAndRun<int>(proc), 42);
    unsigned trapsCount = 0;
    for (Air::BasicBlock* block : proc.code()) {
        for (Air::Inst& inst : *block) {
            if (inst.kind.effects)
                trapsCount++;
        }
    }
    CHECK_EQ(trapsCount, 1u);
}

void testTrappingStore()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    int x = 42;
    MemoryValue* value = root->appendNew<MemoryValue>(
        proc, trapping(Store), Origin(),
        root->appendNew<Const32Value>(proc, Origin(), 111),
        root->appendNew<ConstPtrValue>(proc, Origin(), &x), 0);
    Effects expectedEffects;
    expectedEffects.exitsSideways = true;
    expectedEffects.controlDependent= true;
    expectedEffects.reads = HeapRange::top();
    expectedEffects.writes = HeapRange::top();
    CHECK_EQ(value->range(), HeapRange::top());
    CHECK_EQ(value->effects(), expectedEffects);
    value->setRange(HeapRange(0));
    CHECK_EQ(value->range(), HeapRange(0));
    expectedEffects.writes = HeapRange(0);
    CHECK_EQ(value->effects(), expectedEffects); // We still reads top!
    root->appendNew<Value>(proc, Return, Origin());
    compileAndRun<int>(proc);
    CHECK_EQ(x, 111);
    unsigned trapsCount = 0;
    for (Air::BasicBlock* block : proc.code()) {
        for (Air::Inst& inst : *block) {
            if (inst.kind.effects)
                trapsCount++;
        }
    }
    CHECK_EQ(trapsCount, 1u);
}

void testTrappingLoadAddStore()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    int x = 42;
    ConstPtrValue* ptr = root->appendNew<ConstPtrValue>(proc, Origin(), &x);
    root->appendNew<MemoryValue>(
        proc, trapping(Store), Origin(),
        root->appendNew<Value>(
            proc, Add, Origin(),
            root->appendNew<MemoryValue>(proc, trapping(Load), Int32, Origin(), ptr),
            root->appendNew<Const32Value>(proc, Origin(), 3)),
        ptr, 0);
    root->appendNew<Value>(proc, Return, Origin());
    compileAndRun<int>(proc);
    CHECK_EQ(x, 45);
    bool traps = false;
    for (Air::BasicBlock* block : proc.code()) {
        for (Air::Inst& inst : *block) {
            if (inst.kind.effects)
                traps = true;
        }
    }
    CHECK(traps);
}

void testTrappingLoadDCE()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    int x = 42;
    root->appendNew<MemoryValue>(
        proc, trapping(Load), Int32, Origin(),
        root->appendNew<ConstPtrValue>(proc, Origin(), &x));
    root->appendNew<Value>(proc, Return, Origin());
    compileAndRun<int>(proc);
    unsigned trapsCount = 0;
    for (Air::BasicBlock* block : proc.code()) {
        for (Air::Inst& inst : *block) {
            if (inst.kind.effects)
                trapsCount++;
        }
    }
    CHECK_EQ(trapsCount, 1u);
}

void testTrappingStoreElimination()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    int x = 42;
    Value* ptr = root->appendNew<ConstPtrValue>(proc, Origin(), &x);
    root->appendNew<MemoryValue>(
        proc, trapping(Store), Origin(),
        root->appendNew<Const32Value>(proc, Origin(), 43),
        ptr);
    root->appendNew<MemoryValue>(
        proc, trapping(Store), Origin(),
        root->appendNew<Const32Value>(proc, Origin(), 44),
        ptr);
    root->appendNew<Value>(proc, Return, Origin());
    // We'll look at the values after compiling
    proc.code().forcePreservationOfB3Origins();
    compileAndRun<int>(proc);
    unsigned storeCount = 0;
    for (Value* value : proc.values()) {
        if (isStore(value->opcode()))
            storeCount++;
    }
    CHECK_EQ(storeCount, 2u);
}

void testMoveConstants()
{
    auto check = [] (Procedure& proc) {
        proc.resetReachability();
    
        if (shouldBeVerbose(proc)) {
            dataLog("IR before:\n");
            dataLog(proc);
        }
    
        moveConstants(proc);
    
        if (shouldBeVerbose(proc)) {
            dataLog("IR after:\n");
            dataLog(proc);
        }
    
        UseCounts useCounts(proc);
        unsigned count = 0;
        for (Value* value : proc.values()) {
            if (useCounts.numUses(value) && value->hasIntPtr())
                count++;
        }
    
        if (count == 1)
            return;
    
        crashLock.lock();
        dataLog("Fail in testMoveConstants: got more than one Const64:\n");
        dataLog(proc);
        CRASH();
    };

    {
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        Value* a = root->appendNew<MemoryValue>(
            proc, Load, pointerType(), Origin(), 
            root->appendNew<ConstPtrValue>(proc, Origin(), 0x123412341234));
        Value* b = root->appendNew<MemoryValue>(
            proc, Load, pointerType(), Origin(),
            root->appendNew<ConstPtrValue>(proc, Origin(), 0x123412341334));
        root->appendNew<CCallValue>(proc, Void, Origin(), a, b);
        root->appendNew<Value>(proc, Return, Origin());
        check(proc);
    }

    {
        Procedure proc;
        BasicBlock* root = proc.addBlock();
        auto arguments = cCallArgumentValues<int>(proc, root);
        Value* x = arguments[0];
        Value* a = root->appendNew<Value>(
            proc, Add, Origin(), x, root->appendNew<ConstPtrValue>(proc, Origin(), 0x123412341234));
        Value* b = root->appendNew<Value>(
            proc, Add, Origin(), x, root->appendNew<ConstPtrValue>(proc, Origin(), -0x123412341234));
        root->appendNew<CCallValue>(proc, Void, Origin(), a, b);
        root->appendNew<Value>(proc, Return, Origin());
        check(proc);
    }
}

extern "C" {
static JSC_DECLARE_NOEXCEPT_JIT_OPERATION_WITHOUT_WTF_INTERNAL(testMoveConstantsWithLargeOffsetsFunc, double, (double));
}
JSC_DEFINE_NOEXCEPT_JIT_OPERATION(testMoveConstantsWithLargeOffsetsFunc, double, (double a))
{
    return a;
}

void testMoveConstantsWithLargeOffsets()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();
    Value* result = root->appendNew<ConstDoubleValue>(proc, Origin(), 0);
    double rhs = 0;
    for (size_t i = 0; i < 4100; i++) {
        rhs += i;
        Value* callResult = root->appendNew<CCallValue>(proc, Double, Origin(),
            root->appendNew<ConstPtrValue>(proc, Origin(), tagCFunction<OperationPtrTag>(testMoveConstantsWithLargeOffsetsFunc)),
            root->appendNew<ConstDoubleValue>(proc, Origin(), i));
        result = root->appendNew<Value>(proc, Add, Origin(), result, callResult);
    }
    root->clearSuccessors();
    root->appendNew<Value>(proc, Return, Origin(), result);

    CHECK_EQ(compileAndRun<double>(proc), rhs);
}

void testMoveConstantsSIMD()
{
    auto check = [] (Procedure& proc) {
        proc.resetReachability();

        if (shouldBeVerbose(proc)) {
            dataLog("IR before:\n");
            dataLog(proc);
        }

        moveConstants(proc);

        if (shouldBeVerbose(proc)) {
            dataLog("IR after:\n");
            dataLog(proc);
        }

        UseCounts useCounts(proc);
        unsigned count = 0;
        for (Value* value : proc.values()) {
            if (useCounts.numUses(value) && value->hasV128())
                count++;
        }

        if (count == 0)
            return;

        crashLock.lock();
        dataLog("Fail in testMoveConstants: non memory Const128:\n");
        dataLog(proc);
        CRASH();
    };

    v128_t vector { };
    vector.u64x2[0] = 0x123412341334;
    vector.u64x2[1] = 0x123412341334;

    Procedure proc(/* usesSIMD */ true);
    BasicBlock* root = proc.addBlock();
    Value* a = root->appendNew<Const128Value>(proc, Origin(), vector);
    Value* b = root->appendNew<Const128Value>(proc, Origin(), vector);
    root->appendNew<CCallValue>(proc, Void, Origin(), a, b);
    root->appendNew<Value>(proc, Return, Origin());
    check(proc);
}

void testPCOriginMapDoesntInsertNops()
{
    Procedure proc;
    BasicBlock* root = proc.addBlock();

    CCallHelpers::Label watchpointLabel;

    PatchpointValue* patchpoint = root->appendNew<PatchpointValue>(proc, Void, Origin());
    patchpoint->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            watchpointLabel = jit.watchpointLabel();
        });

    patchpoint = root->appendNew<PatchpointValue>(proc, Void, Origin());
    patchpoint->setGenerator(
        [&] (CCallHelpers& jit, const StackmapGenerationParams&) {
            CCallHelpers::Label labelIgnoringWatchpoints = jit.labelIgnoringWatchpoints();

            CHECK(watchpointLabel == labelIgnoringWatchpoints);
        });

    root->appendNew<Value>(proc, Return, Origin());

    compileProc(proc);
}

void testPCToOriginMapRanges()
{
    Procedure proc;
    if (!proc.optLevel())
        proc.setOptLevel(2);
    BasicBlock* dummyBlock = proc.addBlock();
    Air::Code& code = proc.code();
    code.forcePreservationOfB3Origins();

    constexpr unsigned numBodyInsts = 40;
    std::array<uint64_t, numBodyInsts + 8> originTags { };
    unsigned nextTag = 0;
    auto makeOriginValue = [&] -> Value* {
        Origin origin(reinterpret_cast<const DFG::Node*>(&originTags[nextTag++]));
        return dummyBlock->appendNew<Const32Value>(proc, origin, 0);
    };

    Air::BasicBlock* b0 = code.addBlock();
    Air::BasicBlock* b1 = code.addBlock();
    Air::BasicBlock* b2 = code.addBlock();
    Air::BasicBlock* b3 = code.addBlock();
    Air::BasicBlock* b4 = code.addBlock();

    Vector<Origin> bodyOrigins;
    for (unsigned i = 0; i < numBodyInsts; ++i) {
        Value* value = makeOriginValue();
        bodyOrigins.append(value->origin());
        b0->append(Air::Move, value, Air::Arg::imm(1), Air::Tmp(GPRInfo::returnValueGPR));
    }

    Value* fallThroughJumpValue = makeOriginValue();
    b0->append(Air::Jump, fallThroughJumpValue);
    b0->setSuccessors(Air::FrequentedBlock(b1));

    Value* branchValue = makeOriginValue();
    b1->append(Air::Branch32, branchValue, Air::Arg::relCond(MacroAssembler::Equal), Air::Tmp(GPRInfo::argumentGPR0), Air::Arg::imm(0));
    b1->setSuccessors(Air::FrequentedBlock(b3), Air::FrequentedBlock(b4));

    Value* b2BodyValue = makeOriginValue();
    b2->append(Air::Move, b2BodyValue, Air::Arg::imm(2), Air::Tmp(GPRInfo::returnValueGPR));
    Value* nonFallThroughJumpValue = makeOriginValue();
    b2->append(Air::Jump, nonFallThroughJumpValue);
    b2->setSuccessors(Air::FrequentedBlock(b4));

    Value* returnValue1 = makeOriginValue();
    b3->append(Air::RetVoid, returnValue1);

    Value* returnValue2 = makeOriginValue();
    b4->append(Air::RetVoid, returnValue2);

    code.setEntrypoints(Vector<Air::FrequentedBlock> { Air::FrequentedBlock(b0) });

    CCallHelpers jit;
    Air::generate(code, jit);

    const auto& ranges = proc.pcToOriginMap().ranges();
    CHECK_EQ(ranges.size(), numBodyInsts + 6);

    for (unsigned i = 0; i < numBodyInsts; ++i)
        CHECK_EQ(ranges[i].origin.dfgOrigin(), bodyOrigins[i].dfgOrigin());

    unsigned index = numBodyInsts;
    CHECK_EQ(ranges[index].origin.dfgOrigin(), branchValue->origin().dfgOrigin());
    CHECK(ranges[index].label != ranges[index + 1].label);

    CCallHelpers singleBranchJit;
    singleBranchJit.branch32(MacroAssembler::Equal, GPRInfo::argumentGPR0, MacroAssembler::TrustedImm32(0));
    ptrdiff_t singleBranchBytes = singleBranchJit.debugOffset();
    ptrdiff_t branchRangeBytes = CCallHelpers::differenceBetween(ranges[index].label, ranges[index + 1].label);
    CHECK(branchRangeBytes > singleBranchBytes);

    ++index;
    CHECK_EQ(ranges[index].origin.dfgOrigin(), b2BodyValue->origin().dfgOrigin());
    ++index;
    CHECK_EQ(ranges[index].origin.dfgOrigin(), nonFallThroughJumpValue->origin().dfgOrigin());
    CHECK(ranges[index].label != ranges[index + 1].label);
    ++index;
    CHECK_EQ(ranges[index].origin.dfgOrigin(), returnValue1->origin().dfgOrigin());
    CHECK(ranges[index].label != ranges[index + 1].label);
    ++index;
    CHECK_EQ(ranges[index].origin.dfgOrigin(), returnValue2->origin().dfgOrigin());
    CHECK(ranges[index].label != ranges[index + 1].label);
    ++index;
    CHECK(!ranges[index].origin);

    for (const auto& range : ranges)
        CHECK(range.origin.dfgOrigin() != fallThroughJumpValue->origin().dfgOrigin());
}

void addSShrShTests(const TestConfig* config, Deque<RefPtr<SharedTask<void()>>>& tasks)
{
    RUN(testSShrShl32(42, 24, 24));
    RUN(testSShrShl32(-42, 24, 24));
    RUN(testSShrShl32(4200, 24, 24));
    RUN(testSShrShl32(-4200, 24, 24));
    RUN(testSShrShl32(4200000, 24, 24));
    RUN(testSShrShl32(-4200000, 24, 24));
    
    RUN(testSShrShl32(42, 16, 16));
    RUN(testSShrShl32(-42, 16, 16));
    RUN(testSShrShl32(4200, 16, 16));
    RUN(testSShrShl32(-4200, 16, 16));
    RUN(testSShrShl32(4200000, 16, 16));
    RUN(testSShrShl32(-4200000, 16, 16));
    
    RUN(testSShrShl32(42, 8, 8));
    RUN(testSShrShl32(-42, 8, 8));
    RUN(testSShrShl32(4200, 8, 8));
    RUN(testSShrShl32(-4200, 8, 8));
    RUN(testSShrShl32(4200000, 8, 8));
    RUN(testSShrShl32(-4200000, 8, 8));
    RUN(testSShrShl32(420000000, 8, 8));
    RUN(testSShrShl32(-420000000, 8, 8));
    
    RUN(testSShrShl64(42, 56, 56));
    RUN(testSShrShl64(-42, 56, 56));
    RUN(testSShrShl64(4200, 56, 56));
    RUN(testSShrShl64(-4200, 56, 56));
    RUN(testSShrShl64(4200000, 56, 56));
    RUN(testSShrShl64(-4200000, 56, 56));
    RUN(testSShrShl64(420000000, 56, 56));
    RUN(testSShrShl64(-420000000, 56, 56));
    RUN(testSShrShl64(42000000000, 56, 56));
    RUN(testSShrShl64(-42000000000, 56, 56));
    
    RUN(testSShrShl64(42, 48, 48));
    RUN(testSShrShl64(-42, 48, 48));
    RUN(testSShrShl64(4200, 48, 48));
    RUN(testSShrShl64(-4200, 48, 48));
    RUN(testSShrShl64(4200000, 48, 48));
    RUN(testSShrShl64(-4200000, 48, 48));
    RUN(testSShrShl64(420000000, 48, 48));
    RUN(testSShrShl64(-420000000, 48, 48));
    RUN(testSShrShl64(42000000000, 48, 48));
    RUN(testSShrShl64(-42000000000, 48, 48));
    
    RUN(testSShrMulConstantInt32Operand(65790, 52845, 12));
    RUN(testSShrMulConstantInt32Operand(-65790, 52845, 12));
    RUN(testSShrMulConstantInt32Operand(0x7fffffff, 52845, 12));
    RUN(testSShrMulConstantInt32Operand(-0x7fffffff - 1, -52845, 12));
    RUN(testSShrMulConstantInt32Operand(0x7fffffff, 0x7fffffff, 1));
    RUN(testSShrMulConstantInt64Operand(0x7fffffffffffll, 52845, 12));
    RUN(testSShrMulConstantInt64Operand(-0x7fffffffffffll, 52845, 12));
    RUN(testSShrMulConstantInt64Operand(42, 52845, 12));

    RUN(testSShrShl64(42, 32, 32));
    RUN(testSShrShl64(-42, 32, 32));
    RUN(testSShrShl64(4200, 32, 32));
    RUN(testSShrShl64(-4200, 32, 32));
    RUN(testSShrShl64(4200000, 32, 32));
    RUN(testSShrShl64(-4200000, 32, 32));
    RUN(testSShrShl64(420000000, 32, 32));
    RUN(testSShrShl64(-420000000, 32, 32));
    RUN(testSShrShl64(42000000000, 32, 32));
    RUN(testSShrShl64(-42000000000, 32, 32));
    
    RUN(testSShrShl64(42, 24, 24));
    RUN(testSShrShl64(-42, 24, 24));
    RUN(testSShrShl64(4200, 24, 24));
    RUN(testSShrShl64(-4200, 24, 24));
    RUN(testSShrShl64(4200000, 24, 24));
    RUN(testSShrShl64(-4200000, 24, 24));
    RUN(testSShrShl64(420000000, 24, 24));
    RUN(testSShrShl64(-420000000, 24, 24));
    RUN(testSShrShl64(42000000000, 24, 24));
    RUN(testSShrShl64(-42000000000, 24, 24));
    
    RUN(testSShrShl64(42, 16, 16));
    RUN(testSShrShl64(-42, 16, 16));
    RUN(testSShrShl64(4200, 16, 16));
    RUN(testSShrShl64(-4200, 16, 16));
    RUN(testSShrShl64(4200000, 16, 16));
    RUN(testSShrShl64(-4200000, 16, 16));
    RUN(testSShrShl64(420000000, 16, 16));
    RUN(testSShrShl64(-420000000, 16, 16));
    RUN(testSShrShl64(42000000000, 16, 16));
    RUN(testSShrShl64(-42000000000, 16, 16));
    
    RUN(testSShrShl64(42, 8, 8));
    RUN(testSShrShl64(-42, 8, 8));
    RUN(testSShrShl64(4200, 8, 8));
    RUN(testSShrShl64(-4200, 8, 8));
    RUN(testSShrShl64(4200000, 8, 8));
    RUN(testSShrShl64(-4200000, 8, 8));
    RUN(testSShrShl64(420000000, 8, 8));
    RUN(testSShrShl64(-420000000, 8, 8));
    RUN(testSShrShl64(42000000000, 8, 8));
    RUN(testSShrShl64(-42000000000, 8, 8));
}

#endif // ENABLE(B3_JIT)

WTF_ALLOW_UNSAFE_BUFFER_USAGE_END
