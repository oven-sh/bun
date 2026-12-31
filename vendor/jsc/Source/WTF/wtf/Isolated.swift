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

#if compiler(>=6.4) && canImport(Darwin)

/// A value that belongs to an actor, which can be passed anywhere but only used on that actor.
///
/// This makes it possible to hand a value that is not `Sendable` across an isolation boundary that requires one, such as
/// resuming a `CheckedContinuation` or returning from a `Task`, when the value is created and used on the same actor:
///
/// ```swift
/// let menu = await withCheckedContinuation { (continuation: CheckedContinuation<Isolated<MainActor, NSMenu?>, Never>) in
///     requestMenu { menu in
///         continuation.resume(returning: Isolated(menu))
///     }
/// }
/// return menu.value()
/// ```
///
/// - Important: The value must only be used on the actor it was created on, which `value(isolation:)` enforces. That
///   includes its deinitialization: when the last reference to an `Isolated` is released, wherever that happens, the
///   value is released later on its actor.
public final class Isolated<A: Actor, Value>: Sendable {
    private let actor: A
    private let box: Box

    /// Creates an isolated value that belongs to `isolation`, the actor the caller is isolated to.
    ///
    /// - Parameters:
    ///   - value: The value.
    ///   - isolation: The actor the value belongs to. Defaults to the caller's.
    public init(_ value: Value, isolation: isolated A = #isolation) {
        self.actor = isolation
        self.box = Box(value)
    }

    deinit {
        // Detached, so the release doesn't inherit the priority or task-locals of whatever drops the last reference.
        Task.detached { [actor, box] in
            await Isolated.release(box, on: actor)
        }
    }

    /// The value, for code isolated to the actor it was created on.
    ///
    /// - Parameter isolation: The actor the caller is isolated to, which must be the one the value belongs to. Defaults to
    ///   the caller's.
    /// - Returns: The value.
    public func value(isolation: isolated A = #isolation) -> Value {
        precondition(isolation === actor, "Isolated value read from a different actor than it was created on")

        // Guaranteed to be non-nil, since only `release(_:on:)` clears it, and that runs after `self` is deinitialized.
        // swift-format-ignore: NeverForceUnwrap
        return box.value!
    }

    private static func release(_ box: Box, on actor: isolated A) {
        box.value = nil
    }

    // Safety: the value is only read on the actor, by `value(isolation:)`, and only destroyed there, by
    // `release(_:on:)`. Anywhere else, a box is only retained and released, which doesn't copy or destroy the value.
    // That's why the value is in a box: it stays in place while the `Isolated` is destroyed, which can happen
    // anywhere. It is optional only so that `release(_:on:)` can destroy it.
    private final class Box: @unchecked Sendable {
        var value: Value?

        init(_ value: Value) {
            self.value = value
        }
    }
}

#endif // compiler(>=6.4) && canImport(Darwin)
