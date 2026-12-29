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

public import wtf.Core.Vector

#if canImport(Darwin)
public import Foundation
#endif

/// A protocol that every specialization of `WTF::Vector` conforms to, which allows Swift to create a vector from a `Span` or
/// a `Sequence`, and a byte vector from any `ContiguousBytes`.
///
/// For example, given C++ aliases such as `using VectorUInt8 = Vector<uint8_t>;` and `using VectorString = Vector<String>;`:
///
/// ```swift
/// let fromSpan = VectorUInt8(copying: array.span)
/// let fromBytes = VectorUInt8(copying: data)
/// let fromSequence = VectorString(names.lazy.map { WTF.String($0) })
/// ```
///
/// - Important: Do not conform anything else to this protocol, or implement its requirements yourself.
public protocol VectorProtocol: ~Copyable {
    /// The type of the vector's elements.
    associatedtype Element: ~Copyable

    /// Creates an empty vector.
    init()

    #if compiler(>=6.5)
    /// Creates a vector holding a copy of the elements of `span`.
    ///
    /// - Parameters:
    ///   - tag: Selects the C++ constructor that copies a `std::span`.
    ///   - span: The elements to copy.
    /// - Important: Do not implement or call this yourself. Call `init(copying:)` instead.
    init(_ tag: WTF.SwiftSpanTag, _ span: Span<Element>)
    #endif

    /// Reserves space for at least `newCapacity` elements.
    ///
    /// - Parameter newCapacity: The number of elements to reserve space for.
    mutating func reserveCapacity(_ newCapacity: Int)

    /// Adds `element` to the end of the vector.
    ///
    /// - Parameter element: The element to add.
    mutating func append(consuming element: consuming Element)
}

// These are emitted into clients because Swift 6.4 leaves such symbols out of JavaScriptCore's TBD (see WTFCompletionHandler+Extras.swift).
extension VectorProtocol where Element: Copyable {
    /// Creates a vector holding a copy of the elements of `span`.
    ///
    /// - Parameter span: The elements to copy.
    @export(implementation)
    public init(copying span: Span<Element>) {
        #if compiler(>=6.5)
        self.init(WTF.SwiftSpanTag(), span)
        #else
        self.init()
        reserveCapacity(span.count)
        for index in span.indices {
            append(consuming: span[index])
        }
        #endif
    }

    /// Creates a vector holding the elements of `elements`, in order.
    ///
    /// When `elements` has contiguous storage, such as an `Array` or a `Data`, this copies it in one step.
    ///
    /// - Parameter elements: The elements to add.
    @export(implementation)
    public init(_ elements: some Sequence<Element>) {
        // Safe: the span doesn't outlive the buffer, and the initializer copies it.
        if let vector = elements.withContiguousStorageIfAvailable({ unsafe Self(copying: $0.span) }) {
            self = vector
            return
        }
        self.init()
        reserveCapacity(elements.underestimatedCount)
        for element in elements {
            append(consuming: element)
        }
    }
}

#if canImport(Darwin)
extension VectorProtocol where Element == UInt8 {
    /// Creates a byte vector holding a copy of `bytes`.
    ///
    /// - Parameter bytes: The bytes to copy, such as a `Data`.
    @export(implementation)
    public init(copying bytes: some ContiguousBytes) {
        // HAVE_SWIFT_STDLIB_6_4 implies an SDK with ContiguousBytes.withBytes and Span(viewing:).
        #if HAVE_SWIFT_STDLIB_6_4
        self = bytes.withBytes { Self(copying: Span(viewing: $0)) }
        #else
        // Safe: the closure only reads the buffer while it is valid, and the initializer copies it.
        self = unsafe bytes.withUnsafeBytes { unsafe Self($0) }
        #endif
    }
}
#endif
