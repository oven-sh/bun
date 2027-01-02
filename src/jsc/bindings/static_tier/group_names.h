// clang-format off
// The names of the groups of the latest few patterns.

struct GroupNames {
  // The shape of "groups", or 0 if that is not a shared one or a name comes twice.
  R pattern, shape;
  // A bit for each group with a name.
  u64 numbers;
  // The number of the group whose name is in that range, or 0.
  u32 find(P s, i64 from, i64 to) const {
    for (u64 rest = shape ? numbers : 0, n = 0; rest; rest &= rest - 1)
      if (P name = R_P(PROPERTIES((Shape*)R_P(shape))[n++].key); LEN(name) == to - from && str_matches(s, name, from)) return __builtin_ctzl(rest);
    return 0;
  }
  V object(auto capture) const {
    auto fill = [&](P at) { for (u64 rest = numbers; rest; rest &= rest - 1, at += 8) UNTYPED(V, at) = capture(__builtin_ctzl(rest)); };
    return new_object(shape, ((Shape*)R_P(shape))->count, fill, 0);
  }
};
static GroupNames recent_group_names[32];
OUTLINE GroupNames learn_group_names(V re) {
  auto [call, args] = std::pair { state.call, state.arguments };
  V names = (release_region(), helper(GROUP_NAMES, re));
  if (state.call = call, state.arguments = args; *throwing) return {};
  Shape* shape = LEN(names) <= 64 ? (Shape*)R_P(REALM->empty_shape) : 0;
  u64 numbers = 0;
  for (u32 n = 0; n < LEN(names) && shape; n++)
    if (V name = ELEMENT(names, n); is_text(name)) {
      Key key = key_of(name);
      if (key & 1 || shape_find(shape, key) >= 0) shape = 0;
      // A name that the program does not mention only gets a shape if that is asked for often.
      else if (numbers |= 1ul << n; !(shape = transition(shape, key, 0))) return {};
    }
  return { (R)FIELD(re, PATTERN), P_R((P)shape), numbers };
}
// It may throw.
INLINE GroupNames group_names(V re) {
  GroupNames& recent = recent_group_names[mix(FIELD(re, PATTERN)) % std::size(recent_group_names)];
  return LIKELY(recent.pattern == FIELD(re, PATTERN)) ? recent : is_prebuilding ? GroupNames {} : recent = learn_group_names(re);
}
