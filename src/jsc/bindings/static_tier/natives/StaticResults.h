// The part of StaticNetwork.cpp that takes lists from Rust, as static_results.rs gives them.
#pragma once

class RustResults {
public:
    explicit RustResults(List& list)
        : m_list(&list)
    {
    }

    // Gives the list if the call has made one, and else the number that it returns.
    static Value of(auto call)
    {
        List list;
        int32_t result = call(RustResults(list));
        return list.empty() ? Value(result) : Value(std::move(list));
    }

private:
    enum class Item : uint8_t {
        Number,
        Bytes,
        Latin1,
        Group,
    };
    static void add(List* list, Item item, double number, Slice bytes)
    {
        switch (item) {
        case Item::Number:
            return list->push_back(number);
        case Item::Bytes:
            return list->push_back(Buffer(bytes.span()));
        case Item::Latin1:
            return list->push_back(bytes.size ? String(byteCast<Latin1Character>(bytes.span())) : emptyString());
        case Item::Group:
            auto first = list->end() - static_cast<size_t>(number);
            List group(std::move_iterator(first), std::move_iterator(list->end()));
            list->erase(first, list->end());
            return list->push_back(std::move(group));
        }
    }

    [[maybe_unused]] List* m_list;
    [[maybe_unused]] decltype(&add) m_add { add };
};
