/*
 * Copyright (C) 2016 Apple Inc. All rights reserved.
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
 * PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY
 * OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once
#include "root.h"

#include "ExceptionOr.h"
#include <wtf/Vector.h>
#include <wtf/WeakPtr.h>
#include <wtf/text/WTFString.h>
#include <variant>

namespace WebCore {

class DOMURL;
class ScriptExecutionContext;

class URLSearchParams : public RefCounted<URLSearchParams> {
public:
    ~URLSearchParams();

    static ExceptionOr<Ref<URLSearchParams>> create(std::variant<Vector<Vector<String>>, Vector<KeyValuePair<String, String>>, String>&&);
    static ExceptionOr<Ref<URLSearchParams>> create(const String& string, DOMURL* associatedURL);

    // Use this instead of WTF::URLParser::parseURLEncodedForm, which aborts if a name, a value or the list of pairs is too big for a Vector.
    static ExceptionOr<Vector<KeyValuePair<String, String>>> parseURLEncodedForm(StringView);
    // Use this instead of WTF::URLParser::serialize, which aborts if the result is too big for a String.
    static ExceptionOr<String> serializeURLEncodedForm(const Vector<KeyValuePair<String, String>>&);

    ExceptionOr<void> append(const String& name, const String& value);
    void remove(const StringView name, const String& value = {});
    String get(const StringView name) const;
    Vector<String> getAll(const StringView name) const;
    bool has(const StringView name, const String& value = {}) const;
    ExceptionOr<void> set(const String& name, const String& value);
    ExceptionOr<String> toString() const;
    ExceptionOr<void> updateFromAssociatedURL();
    void setPairs(Vector<KeyValuePair<String, String>>&& pairs) { m_pairs = WTF::move(pairs); }
    void sort();
    size_t size() const { return m_pairs.size(); }
    size_t memoryCost() const;

    class Iterator {
    public:
        explicit Iterator(URLSearchParams&);
        std::optional<KeyValuePair<String, String>> next();

    private:
        Ref<URLSearchParams> m_target;
        size_t m_index { 0 };
    };
    Iterator createIterator() { return Iterator { *this }; }
    Iterator createIterator(const ScriptExecutionContext* context) { return Iterator { *this }; }

private:
    const Vector<KeyValuePair<String, String>>& pairs() const { return m_pairs; }
    URLSearchParams(Vector<KeyValuePair<String, String>>&&, DOMURL*);
    URLSearchParams(const Vector<KeyValuePair<String, String>>&);
    void updateURL();

    WeakPtr<DOMURL> m_associatedURL;
    Vector<KeyValuePair<String, String>> m_pairs;
    bool needsSorting { true };
};

} // namespace WebCore
