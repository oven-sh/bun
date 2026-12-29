/*
 * Copyright (C) 2025 Apple Inc. All rights reserved.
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

#if ENABLE(WEBASSEMBLY_DEBUGGER)

#include <span>
#include <wtf/Forward.h>
#include <wtf/Seconds.h>
#include <wtf/text/ASCIILiteral.h>

namespace TestScripts {

// Test script metadata
struct TestScript {
    ASCIILiteral name;
    ASCIILiteral description;
    String (*scriptGenerator)(); // Function pointer to generate script
    unsigned expectedVMs;
    unsigned expectedInstances; // Exceeds expectedVMs when a VM instantiates a module twice
    unsigned expectedFunctions; // For breakpoint tests
    void (*specificTest)() { nullptr }; // Runs instead of the general tests when set
};

// Script generators
String multiVMSameModuleDifferentFunction();
String multiVMSameModuleSameFunction();
String multiVMMultipleInstancesPerModule();
String multiVMWorkerDestroyedWithInstance();

// Get all registered test scripts
NODELETE std::span<const TestScript> getTestScripts();

} // namespace TestScripts

#endif // ENABLE(WEBASSEMBLY_DEBUGGER)
