// Copyright (C) 2026 Apple Inc. All rights reserved.
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions
// are met:
// 1. Redistributions of source code must retain the above copyright
//    notice, this list of conditions and the following disclaimer.
// 2. Redistributions in binary form must reproduce the above copyright
//    notice, this list of conditions and the following disclaimer in the
//    documentation and/or other materials provided with the distribution.
//
// THIS SOFTWARE IS PROVIDED BY APPLE INC. AND ITS CONTRIBUTORS ``AS IS''
// AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO,
// THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR
// PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL APPLE INC. OR ITS CONTRIBUTORS
// BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR
// CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF
// SUBSTITUTE GOODS OR SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS
// INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN
// CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE)
// ARISING IN ANY WAY OUT OF THE USE OF THIS SOFTWARE, EVEN IF ADVISED OF
// THE POSSIBILITY OF SUCH DAMAGE.

// MainThread.h includes Forward.h, which declares types that inherit their reference-counting annotation. Swift requires
// such a type's definition to be reachable, so besides MainThread, this imports the modules that define them.
import wtf.Core.Logger
import wtf.Core.MainThread
import wtf.Core.MainThreadDispatcher
import wtf.Core.NativePromise
import wtf.Core.SuspendableWorkQueue
import wtf.Core.WorkQueue

/// Calls `body` on the main run loop: at once when called on it, and otherwise on its next turn.
///
/// Use it instead of resuming on the main actor where `body` calls out to a client. A main-actor task resumes in a
/// main-queue block, and a nested run loop that a client spins there cannot run the main queue's other blocks.
public func ensureOnMainRunLoop(_ body: @escaping @MainActor () -> Void) {
    WTF.ensureOnMainRunLoop(consuming: .init { MainActor.assumeIsolated(body) })
}
