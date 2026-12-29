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

private import Cxx
// Importing Cxx makes Swift 6.3 instantiate std::optional<TextStream::Formatting> when emitting a symbol graph.
import wtf.Core.text.TextStream
public import wtf.Core.text.WTFString

extension WTF.UTF8ConversionError: Error {}

extension WTF.String {
    /// Creates a string from the UTF-8 contents of a Swift string.
    ///
    /// - Parameter string: The Swift string to copy.
    public init(_ string: Swift.String) {
        #if compiler(>=6.4) && (HAVE_SWIFT_STDLIB_6_2 || !WTF_PLATFORM_COCOA)
        self.init(string.utf8.span)
        #else
        var string = string

        // Safety: the buffer is valid until the closure returns, and String(std::span<const char8_t>) copies the bytes.
        self = string.withUTF8 { buffer in
            unsafe WTF.String(.init(buffer))
        }
        #endif
    }
}

extension Swift.String {
    /// Creates a Swift string from the contents of a WTF string, replacing each unpaired surrogate with U+FFFD, or
    /// returns `nil` if the WTF string is null.
    ///
    /// - Parameter string: The WTF string to copy.
    public init?(_ string: WTF.String) {
        // Only strict conversion throws.
        // swift-format-ignore: NeverUseForceTry
        try! self.init(string, strict: false)
    }

    /// Creates a Swift string from the contents of a WTF string, or returns `nil` if the WTF string is null.
    ///
    /// - Parameter string: The WTF string to copy.
    /// - Throws: `WTF.UTF8ConversionError.Invalid` if `string` has an unpaired surrogate, which a Swift string can't hold.
    public init?(strict string: WTF.String) throws(WTF.UTF8ConversionError) {
        try self.init(string, strict: true)
    }

    private init?(_ string: WTF.String, strict: Bool) throws(WTF.UTF8ConversionError) {
        guard !string.isNull() else {
            return nil
        }

        let bytes = strict ? Optional(fromCxx: WTF.strictUTF8Bytes(WTF.StringView(string))) : WTF.utf8Bytes(WTF.StringView(string))
        guard let bytes else {
            throw .Invalid
        }

        #if os(Windows)
        // FIXME: This branch can be removed once https://github.com/swiftlang/swift/pull/94158 is fixed
        // in Windows compilers.
        // Safety: bytes owns the buffer until withExtendedLifetime returns, and String(decoding:as:) copies it.
        self = withExtendedLifetime(bytes) {
            unsafe Swift.String(decoding: UnsafeBufferPointer(start: bytes.__beginUnsafe(), count: bytes.size()), as: UTF8.self)
        }
        #elseif compiler(>=6.4) && (HAVE_SWIFT_STDLIB_6_2 || !WTF_PLATFORM_COCOA)
        // strictUTF8Bytes() and utf8Bytes() only make valid UTF-8.
        // swift-format-ignore: NeverUseForceTry
        self = try! Swift.String(copying: UTF8Span(validating: bytes.span()))
        #elseif compiler(>=6.4)
        // Safety: the buffer is valid until the closure returns, and String(decoding:as:) copies it.
        self = bytes.span()
            .withUnsafeBufferPointer { buffer in
                unsafe Swift.String(decoding: buffer, as: UTF8.self)
            }
        #else
        // Safety: bytes owns the buffer until withExtendedLifetime returns, and String(decoding:as:) copies it.
        self = withExtendedLifetime(bytes) {
            unsafe Swift.String(decoding: UnsafeBufferPointer(start: bytes.span().__dataUnsafe(), count: bytes.size()), as: UTF8.self)
        }
        #endif
    }
}

#if WTF_PLATFORM_WATCHOS && _pointerBitWidth(_32)

// WebKit internally still builds for watchOS arm64_32, but it never actually produces a binary with that architecture.

extension Swift.String.UTF8View {
    var span: Span<UTF8.CodeUnit> {
        fatalError()
    }
}

#endif // WTF_PLATFORM_WATCHOS && _pointerBitWidth(_32)
