// The part of StaticNetwork.cpp that takes lists from Rust, as static_results.rs gives them.
#pragma once

class RustResults {
public:
    explicit RustResults(Items& items)
        : m_items(&items)
    {
    }

    // Gives the list if the call has made one, and else the number that it returns.
    static Value of(auto call)
    {
        Items items;
        int32_t result = call(RustResults(items));
        return items.words.isEmpty() ? Value(result) : Value(std::move(items));
    }

private:
    static void add(Items* items, Items::Kind kind, double number, Slice bytes) { items->add(kind, number, bytes.span()); }

    [[maybe_unused]] Items* m_items;
    [[maybe_unused]] decltype(&add) m_add { add };
};
