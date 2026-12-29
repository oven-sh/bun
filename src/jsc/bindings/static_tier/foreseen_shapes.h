// clang-format off
// For "--with shapes": a sealed build makes the shapes that the runs of its profile have made. A run then finds them in pages that all processes share.
//
// A profile only has the names of the steps. The build takes each as a run would, so a wrong one only leads to a shape that nothing asks for.
// Left out are the shapes of structs, whose claims depend on when they are made, and keys other than small positions and the strings of the image.
// So are single characters, since a table that counts them would spell out the input.

// Or 0.
INLINE u32 name_in_step(Key key) { return key < 2 * 16 ? key.word : is_atom(key) && is_text(key) && LEN(R_P(key.word)) != 1 ? name_of_key(key) << 2 | 2 : 0; }
// A line has the name of a shape, and the name and the flags of each key that is added at once. See "stepsIn" of profile.ts.
RARE void record_step(const Shape* from, std::span<const Property> added) {
  if (is_prebuilding || is_of_struct(from) || is_late(from) || std::ranges::any_of(added, [](Property p) { return p.key && !name_in_step(p.key); })) return;
  SetForScope keeps(errno, +errno);
  std::string line = std::to_string(from->name);
  for (Property p : added) line += ' ' + std::to_string(name_in_step(p.key)) + ' ' + std::to_string(p.flags);
  if (int fd = open((std::string(R_P(parts.profile)) + ".steps").c_str(), O_WRONLY | O_APPEND | O_CLOEXEC); fd >= 0) line += '\n', (void)!write(fd, line.data(), line.size()), close(fd);
}

static Key key_named(u32 name) {
  if (name & 1) return name < 2 * 16 ? name : 0;
  for (auto [table, mask] : { std::pair(program.atoms, program.atom_mask), std::pair(program.rare_atoms, program.rare_atom_mask) })
    for (u32 at = name >> 2; u32 entry = table ? ((u32*)R_P(table))[at & mask] : 0; at++)
      if (Key key = P_R((P)IMAGE + 4 * ((entry >> 7) - 1)); name_in_step(key) == name) return key;
  return 0;
}
// Null unless a run could take it.
static Shape* take_step(Shape* from, std::span<const u32> words) {
  if (!words[0]) return words[1] & (UNIQUE | DECOY | DECLARED) ? nullptr : transition(from, 0, words[1]);
  Property added[MAX_SHARED_KEYS];
  u32 count = words.size() / 2;
  if (from->flags & CLOSED || from->count + count > MAX_SHARED_KEYS) return nullptr;
  for (u32 n = 0; n < count; n++) {
    Key key = key_named(words[2 * n]);
    if (!key || search_by_address(from, key) >= 0 || std::ranges::count(added, added + n, key, &Property::key)) return nullptr;
    added[n] = { key, words[2 * n + 1] };
  }
  return transition(from, { added, count });
}
// Each step is the number of its keys, and then as in its line.
RARE void foresee_shapes(std::span<const u32> steps) {
  HashMap<u64, R> named;
  auto slot = [](u32 name) { return name + 1ul; };
  auto note = [&](Shape* s) {
    if (s && s->properties && s->parent != NO_SHAPE && !(s->flags & (UNIQUE | DECOY | DECLARED)) && !is_of_struct(s) && !is_late(s)) named.add(slot(s->name), P_R((P)s));
  };
  for (Shape& s : std::span((Shape*)SHAPES, program.shapes_size / sizeof(Shape))) note(&s);
  for (Shape& s : std::span((Shape*)end_of_mapped_shapes(), new_shape_bytes / sizeof(Shape))) note(&s);
  // A run may still make as many others, but has less need to.
  SetForScope keeps(shapes_made, 0);
  transitions.fix_first_size();
  for (u64 at = 0; at < steps.size(); at += 2 + 2 * steps[at])
    if (R from = named.get(slot(steps[at + 1]))) note(take_step((Shape*)R_P(from), steps.subspan(at + 2, 2 * steps[at])));
}
