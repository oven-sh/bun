/*
 * Copyright (C) 2009 Google Inc. All rights reserved.
 * Copyright (C) 2014 University of Washington. All rights reserved.
 * Copyright (C) 2017-2019 Apple Inc. All rights reserved.
 *
 * Redistribution and use in source and binary forms, with or without
 * modification, are permitted provided that the following conditions are
 * met:
 *
 *     * Redistributions of source code must retain the above copyright
 * notice, this list of conditions and the following disclaimer.
 *     * Redistributions in binary form must reproduce the above
 * copyright notice, this list of conditions and the following disclaimer
 * in the documentation and/or other materials provided with the
 * distribution.
 *     * Neither the name of Google Inc. nor the names of its
 * contributors may be used to endorse or promote products derived from
 * this software without specific prior written permission.
 *
 * THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
 * "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
 * LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
 * A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
 * OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
 * SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
 * LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
 * DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
 * THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
 * (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
 * OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
 */

#pragma once

#include <variant>
#include <wtf/NoVirtualDestructorBase.h>
#include <wtf/OrderedHashMap.h>
#include <wtf/Variant.h>
#include <wtf/text/StringHash.h>
#include <wtf/text/WTFString.h>

namespace WTF {

class PrintStream;

// Make sure compiled symbols contain the WTF namespace prefix, but
// use a different inner namespace name so that JSON::Value is not ambigious.
// Otherwise, the compiler would have both WTF::JSON::Value and JSON::Value
// in scope and client code would have to use WTF::JSON::Value, which is tedious.
namespace JSONImpl {

class Array;
class ArrayBase;
class Object;
class ObjectBase;

// FIXME: unify this JSON parser with JSONParse in JavaScriptCore.
class WTF_EXPORT_PRIVATE Value : public RefCounted<Value>, public NoVirtualDestructorBase {
public:
    static constexpr int maxDepth = 1000;

    void operator delete(Value*, std::destroying_delete_t);
    bool operator!() const;

    NODELETE static Ref<Value> null();
    NODELETE static Ref<Value> create(bool);
    NODELETE static Ref<Value> create(int);
    NODELETE static Ref<Value> create(double);
    NODELETE static Ref<Value> create(StringImpl*);
    static Ref<Value> create(ASCIILiteral);
    template<StringImplPointerLike T> static Ref<Value> create(const T&);
    template<class T> requires (!StringImplPointerLike<T>)
    static Ref<Value> create(T) = delete;

    enum class Type : uint8_t {
        Null = 0,
        Boolean,
        Double,
        Integer,
        String,
        Object,
        Array,
    };

    enum class ArrayTypeTag { Array };
    enum class ObjectTypeTag { Object };

    enum class KeyOrder : bool { Insertion, Sorted };

    Type type() const
    {
        static_assert(std::is_same_v<std::monostate, WTF::variant_alternative_t<static_cast<uint8_t>(Type::Null), decltype(m_value)>>);
        static_assert(std::is_same_v<bool, WTF::variant_alternative_t<static_cast<uint8_t>(Type::Boolean), decltype(m_value)>>);
        static_assert(std::is_same_v<double, WTF::variant_alternative_t<static_cast<uint8_t>(Type::Double), decltype(m_value)>>);
        static_assert(std::is_same_v<int, WTF::variant_alternative_t<static_cast<uint8_t>(Type::Integer), decltype(m_value)>>);
        static_assert(std::is_same_v<RefPtr<StringImpl>, WTF::variant_alternative_t<static_cast<uint8_t>(Type::String), decltype(m_value)>>);
        static_assert(std::is_same_v<ObjectTypeTag, WTF::variant_alternative_t<static_cast<uint8_t>(Type::Object), decltype(m_value)>>);
        static_assert(std::is_same_v<ArrayTypeTag, WTF::variant_alternative_t<static_cast<uint8_t>(Type::Array), decltype(m_value)>>);
        return static_cast<Type>(m_value.index());
    }
    bool isNull() const { return std::holds_alternative<std::monostate>(m_value); }

    NODELETE std::optional<bool> asBoolean() const;
    NODELETE std::optional<int> asInteger() const;
    NODELETE std::optional<double> asDouble() const;
    NODELETE StringImpl* asString() const LIFETIME_BOUND;
    RefPtr<Value> asValue();
    RefPtr<Object> asObject();
    RefPtr<const Object> asObject() const;
    RefPtr<Array> asArray();

    enum class ParsingMode : uint8_t { Strict, AllowTrailingCommas };

    static RefPtr<Value> parseJSON(StringView);
    static RefPtr<Value> parseJSON(StringView, ParsingMode);
    static std::optional<Ref<Value>> optionalParseJSON(StringView);

    String toJSONString(KeyOrder = KeyOrder::Insertion) const;

    void dump(PrintStream&) const;

    // FIXME: <http://webkit.org/b/179847> remove these functions when legacy InspectorObject symbols are no longer needed.
    NODELETE bool asDouble(double&) const;
    NODELETE bool asInteger(int&) const;
    bool asString(RefPtr<StringImpl>&) const;

    size_t memoryCost() const;
    void writeJSON(StringBuilder& output, KeyOrder = KeyOrder::Insertion) const;

protected:
    Value() = default;

    explicit Value(ArrayTypeTag type)
        : m_value(type)
    {
    }

    explicit Value(ObjectTypeTag type)
        : m_value(type)
    {
    }

    explicit Value(bool value)
        : m_value(value)
    {
    }

    explicit Value(int value)
        : m_value(value)
    {
    }

    explicit Value(double value)
        : m_value(value)
    {
    }

    explicit Value(StringImpl*);

    template<typename Visitor> constexpr decltype(auto) visitDerived(NOESCAPE const Visitor&);
    template<typename Visitor> constexpr decltype(auto) visitDerived(NOESCAPE const Visitor&) const;
    NODELETE size_t memoryCostImpl() const;
    void writeJSONImpl(StringBuilder& output, KeyOrder = KeyOrder::Insertion) const;

private:
    WTF::Variant<std::monostate, bool, double, int, RefPtr<StringImpl>, ObjectTypeTag, ArrayTypeTag> m_value;
};

class ObjectBase : public Value {
private:
    friend class Value;
    using DataStorage = OrderedHashMap<RefPtr<StringImpl>, Ref<Value>>;

public:
    using iterator = DataStorage::iterator;
    using const_iterator = DataStorage::const_iterator;

protected:
    ~ObjectBase();

    // FIXME: use templates to reduce the amount of duplicated set*() methods.
    void setBoolean(RefPtr<StringImpl> name, bool);
    void setInteger(RefPtr<StringImpl> name, int);
    void setDouble(RefPtr<StringImpl> name, double);
    void setString(RefPtr<StringImpl> name, RefPtr<StringImpl>);
    void setValue(RefPtr<StringImpl> name, Ref<Value>&&);
    void setObject(RefPtr<StringImpl> name, Ref<ObjectBase>&&);
    void setArray(RefPtr<StringImpl> name, Ref<ArrayBase>&&);

    iterator find(StringView name) LIFETIME_BOUND;
    const_iterator find(StringView name) const LIFETIME_BOUND;

    WTF_EXPORT_PRIVATE std::optional<bool> getBoolean(StringView name) const;
    WTF_EXPORT_PRIVATE std::optional<double> getDouble(StringView name) const;
    WTF_EXPORT_PRIVATE std::optional<int> getInteger(StringView name) const;
    WTF_EXPORT_PRIVATE RefPtr<StringImpl> getString(StringView name) const;
    WTF_EXPORT_PRIVATE RefPtr<Object> getObject(StringView name) const;
    WTF_EXPORT_PRIVATE RefPtr<Array> getArray(StringView name) const;
    WTF_EXPORT_PRIVATE RefPtr<Value> getValue(StringView name) const;

    WTF_EXPORT_PRIVATE void remove(StringView name);

    iterator begin() LIFETIME_BOUND { return m_map.begin(); }
    iterator end() LIFETIME_BOUND { return m_map.end(); }
    const_iterator begin() const LIFETIME_BOUND { return m_map.begin(); }
    const_iterator end() const LIFETIME_BOUND { return m_map.end(); }

    DataStorage::KeysConstIteratorRange keys() const LIFETIME_BOUND { return m_map.keys(); }

    unsigned size() const { return m_map.size(); }

    // FIXME: <http://webkit.org/b/179847> remove these functions when legacy InspectorObject symbols are no longer needed.
    bool getBoolean(StringView name, bool& output) const;
    WTF_EXPORT_PRIVATE bool getString(StringView name, RefPtr<StringImpl>& output) const;
    bool getObject(StringView name, RefPtr<Object>& output) const;
    bool getArray(StringView name, RefPtr<Array>& output) const;
    WTF_EXPORT_PRIVATE bool getValue(StringView name, RefPtr<Value>& output) const;

protected:
    WTF_EXPORT_PRIVATE ObjectBase();

private:
    size_t memoryCostImpl() const;
    void writeJSONImpl(StringBuilder& output, KeyOrder = KeyOrder::Insertion) const;

    DataStorage m_map;
};

class Object : public ObjectBase {
public:
    NODELETE static WTF_EXPORT_PRIVATE Ref<Object> create();

    // This class expected non-cyclic values, as we cannot serialize cycles in JSON.
    using ObjectBase::setBoolean;
    using ObjectBase::setInteger;
    using ObjectBase::setDouble;
    using ObjectBase::setString;
    using ObjectBase::setValue;
    using ObjectBase::setObject;
    using ObjectBase::setArray;

    using ObjectBase::find;
    using ObjectBase::getBoolean;
    using ObjectBase::getInteger;
    using ObjectBase::getDouble;
    using ObjectBase::getString;
    using ObjectBase::getObject;
    using ObjectBase::getArray;
    using ObjectBase::getValue;

    using ObjectBase::remove;

    using ObjectBase::begin;
    using ObjectBase::end;

    using ObjectBase::keys;

    using ObjectBase::size;
};


class WTF_EXPORT_PRIVATE ArrayBase : public Value {
private:
    friend class Value;
    using DataStorage = Vector<Ref<Value>>;

public:
    using iterator = DataStorage::iterator;
    using const_iterator = DataStorage::const_iterator;

    size_t length() const { return m_map.size(); }

    NODELETE Ref<Value> get(size_t index) const;

protected:
    ~ArrayBase();

    void pushBoolean(bool);
    void pushInteger(int);
    void pushDouble(double);
    void pushString(RefPtr<StringImpl>);
    void pushValue(Ref<Value>&&);
    void pushObject(Ref<ObjectBase>&&);
    void pushArray(Ref<ArrayBase>&&);

    void setBoolean(size_t, bool);
    void setInteger(size_t, int);
    void setDouble(size_t, double);
    void setString(size_t, RefPtr<StringImpl>);
    void setValue(size_t, Ref<Value>&&);
    void setObject(size_t, Ref<ObjectBase>&&);
    void setArray(size_t, Ref<ArrayBase>&&);

    iterator begin() LIFETIME_BOUND { return m_map.begin(); }
    iterator end() LIFETIME_BOUND { return m_map.end(); }
    const_iterator begin() const LIFETIME_BOUND { return m_map.begin(); }
    const_iterator end() const LIFETIME_BOUND { return m_map.end(); }

protected:
    ArrayBase();

private:
    size_t memoryCostImpl() const;
    void writeJSONImpl(StringBuilder& output, KeyOrder = KeyOrder::Insertion) const;

    DataStorage m_map;
};

class Array final : public ArrayBase {
public:
    NODELETE static WTF_EXPORT_PRIVATE Ref<Array> create();

    // This class expected non-cyclic values, as we cannot serialize cycles in JSON.
    using ArrayBase::pushBoolean;
    using ArrayBase::pushInteger;
    using ArrayBase::pushDouble;
    using ArrayBase::pushString;
    using ArrayBase::pushValue;
    using ArrayBase::pushObject;
    using ArrayBase::pushArray;

    using ArrayBase::setBoolean;
    using ArrayBase::setInteger;
    using ArrayBase::setDouble;
    using ArrayBase::setString;
    using ArrayBase::setValue;
    using ArrayBase::setObject;
    using ArrayBase::setArray;

    using ArrayBase::get;

    using ArrayBase::begin;
    using ArrayBase::end;
};

template<StringImplPointerLike T> inline Ref<Value> Value::create(const T& value)
{
    return create(toStringImplPointer(value));
}

inline Value::Value(StringImpl* value)
    : m_value(WTF::InPlaceType<RefPtr<StringImpl>>, value)
{
}

inline ObjectBase::iterator ObjectBase::find(StringView name) LIFETIME_BOUND
{
    return m_map.find<StringViewHashTranslator>(name);
}

inline ObjectBase::const_iterator ObjectBase::find(StringView name) const LIFETIME_BOUND
{
    return m_map.find<StringViewHashTranslator>(name);
}

inline void ObjectBase::setBoolean(RefPtr<StringImpl> name, bool value)
{
    setValue(WTF::move(name), Value::create(value));
}

inline void ObjectBase::setInteger(RefPtr<StringImpl> name, int value)
{
    setValue(WTF::move(name), Value::create(value));
}

inline void ObjectBase::setDouble(RefPtr<StringImpl> name, double value)
{
    setValue(WTF::move(name), Value::create(value));
}

inline void ObjectBase::setString(RefPtr<StringImpl> name, RefPtr<StringImpl> value)
{
    setValue(WTF::move(name), Value::create(value));
}

inline void ObjectBase::setValue(RefPtr<StringImpl> name, Ref<Value>&& value)
{
    m_map.set(WTF::move(name), WTF::move(value));
}

inline void ObjectBase::setObject(RefPtr<StringImpl> name, Ref<ObjectBase>&& value)
{
    m_map.set(WTF::move(name), WTF::move(value));
}

inline void ObjectBase::setArray(RefPtr<StringImpl> name, Ref<ArrayBase>&& value)
{
    m_map.set(WTF::move(name), WTF::move(value));
}

inline void ArrayBase::pushBoolean(bool value)
{
    m_map.append(Value::create(value));
}

inline void ArrayBase::pushInteger(int value)
{
    m_map.append(Value::create(value));
}

inline void ArrayBase::pushDouble(double value)
{
    m_map.append(Value::create(value));
}

inline void ArrayBase::pushString(RefPtr<StringImpl> value)
{
    m_map.append(Value::create(value.get()));
}

inline void ArrayBase::pushValue(Ref<Value>&& value)
{
    m_map.append(WTF::move(value));
}

inline void ArrayBase::pushObject(Ref<ObjectBase>&& value)
{
    m_map.append(WTF::move(value));
}

inline void ArrayBase::pushArray(Ref<ArrayBase>&& value)
{
    m_map.append(WTF::move(value));
}

template<typename T>
class ArrayOf final : public ArrayBase {
private:
    ArrayOf() { }

public:
    template<typename V = T>
        requires (std::same_as<bool, V> || std::same_as<Value, V>)
    void addItem(bool value)
    {
        pushBoolean(value);
    }

    template<typename V = T>
        requires (std::same_as<int, V> || std::same_as<Value, V>)
    void addItem(int value)
    {
        pushInteger(value);
    }

    template<typename V = T>
        requires (std::same_as<double, V> || std::same_as<Value, V>)
    void addItem(double value)
    {
        pushDouble(value);
    }

    template<typename V = T, typename S>
        requires ((std::same_as<String, V> || std::same_as<Value, V>) && (StringImplPointerLike<S> || std::same_as<std::remove_cvref_t<S>, ASCIILiteral>))
    void addItem(S&& value)
    {
        pushString(std::forward<S>(value));
    }

    template<typename V = T>
        requires (std::is_base_of_v<Value, V> && !std::is_base_of_v<ObjectBase, V> && !std::is_base_of_v<ArrayBase, V>)
    void addItem(Ref<Value>&& value)
    {
        pushValue(WTF::move(value));
    }

    template<typename V = T>
        requires (std::is_base_of_v<ObjectBase, V>)
    void addItem(Ref<ObjectBase>&& value)
    {
        pushObject(WTF::move(value));
    }

    template<typename V = T>
        requires (std::is_base_of_v<ArrayBase, V>)
    void addItem(Ref<ArrayBase>&& value)
    {
        pushArray(WTF::move(value));
    }

    template<typename V = T>
        requires (std::same_as<bool, V> || std::same_as<Value, V>)
    void setItem(size_t index, bool value)
    {
        setBoolean(index, value);
    }

    template<typename V = T>
        requires (std::same_as<int, V> || std::same_as<Value, V>)
    void setItem(size_t index, int value)
    {
        setInteger(index, value);
    }

    template<typename V = T>
        requires (std::same_as<double, V> || std::same_as<Value, V>)
    void setItem(size_t index, double value)
    {
        setDouble(index, value);
    }

    template<typename V = T, typename S>
        requires ((std::same_as<String, V> || std::same_as<Value, V>) && (StringImplPointerLike<S> || std::same_as<std::remove_cvref_t<S>, ASCIILiteral>))
    void setItem(size_t index, S&& value)
    {
        setString(index, std::forward<S>(value));
    }

    template<typename V = T>
        requires (std::is_base_of_v<Value, V> && !std::is_base_of_v<ObjectBase, V> && !std::is_base_of_v<ArrayBase, V>)
    void setItem(size_t index, Ref<Value>&& value)
    {
        setValue(index, WTF::move(value));
    }

    template<typename V = T>
        requires (std::is_base_of_v<ObjectBase, V>)
    void setItem(size_t index, Ref<ObjectBase>&& value)
    {
        setObject(index, WTF::move(value));
    }

    template<typename V = T>
        requires (std::is_base_of_v<ArrayBase, V>)
    void setItem(size_t index, Ref<ArrayBase>&& value)
    {
        setArray(index, WTF::move(value));
    }

    static Ref<ArrayOf<T>> create()
    {
        return adoptRef(*new ArrayOf<T>());
    }

    using ArrayBase::get;
    using ArrayBase::begin;
    using ArrayBase::end;
};


inline bool Value::operator!() const
{
    return isNull();
}

inline RefPtr<Value> Value::asValue()
{
    return this;
}

inline RefPtr<Object> Value::asObject()
{
    return WTF::visit(WTF::makeVisitor([&](ObjectTypeTag) -> RefPtr<Object> {
        static_assert(sizeof(Object) == sizeof(ObjectBase));
        // Values tagged as objects are always ObjectBase, which is layout compatible with Object.
        SUPPRESS_MEMORY_UNSAFE_CAST return static_cast<Object*>(this);
    }, [&](auto&) -> RefPtr<Object> {
        return nullptr;
    }), m_value);
}

inline RefPtr<const Object> Value::asObject() const
{
    return WTF::visit(WTF::makeVisitor([&](ObjectTypeTag) -> RefPtr<const Object> {
        static_assert(sizeof(Object) == sizeof(ObjectBase));
        // Values tagged as objects are always ObjectBase, which is layout compatible with Object.
        SUPPRESS_MEMORY_UNSAFE_CAST return static_cast<const Object*>(this);
    }, [&](auto&) -> RefPtr<const Object> {
        return nullptr;
    }), m_value);
}

inline RefPtr<Array> Value::asArray()
{
    return WTF::visit(WTF::makeVisitor([&](ArrayTypeTag) -> RefPtr<Array> {
        static_assert(sizeof(Array) == sizeof(ArrayBase));
        // Values tagged as arrays are always ArrayBase, which is layout compatible with Array.
        SUPPRESS_MEMORY_UNSAFE_CAST return static_cast<Array*>(this);
    }, [&](auto&) -> RefPtr<Array> {
        return nullptr;
    }), m_value);
}

} // namespace JSONImpl

inline size_t containerSize(const JSONImpl::Array& array) { return array.length(); }

} // namespace WTF

namespace JSON {
using namespace WTF::JSONImpl;
}

