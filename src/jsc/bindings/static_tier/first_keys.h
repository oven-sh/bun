// clang-format off
// A hash of the first keys of an object, which is the same in the solver and in the runtime. See sleep.h.
struct FirstKeys {
  static constexpr unsigned MAX = 6;
  uint32_t hash = 0;
  // The two spell only such names alike. All other keys count as the same.
  static bool is_plain(std::string_view name) {
    auto is_letter = [](char c) { return (unsigned)(c | 32) - 'a' < 26 || c == '_' || c == '$'; };
    return !name.starts_with("__") && std::ranges::all_of(name, is_letter);
  }
  // For an object that gets no other keys.
  void end() { hash = ~hash; }
  void add(std::string_view name) {
    for (char c : is_plain(name) ? name : "") hash = (hash ^ c) * 0x01000193;
    hash = (hash ^ ',') * 0x01000193;
  }
};
