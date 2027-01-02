// clang-format off
// Sets of values that only grow. Each has a bounded size and tells each of its uses of each value once, so the time is linear in the uses.

typedef u32 Value;
static B is_bits(Value v) { return v & IS_BITS; }
static Kind kind_of(Value v) { return Kind(v & 15); }
// With one item, "items" is that. The first nodes are constants, and have their numbers as their bits.
struct Node { u16 bits, sent_bits; u32 count : 29, is_queued : 1, is_fixed : 1, has_keys : 1, sent, items, uses, why; };
// Whatever gets to OUTSIDE escapes.
static constexpr u32 OUTSIDE = ABSENT, NOWHERE = OUTSIDE + 1;
struct Source {
  u32 node, mask;
  Source(u32 node = 0, u32 mask = EVERYTHING) : node(node), mask(mask) {}
  Source only(u32 more) const { return { node, mask & more }; }
};
// Without "to", a function and its captures follow.
struct Use { u32 next, mask, to, site; };
template<typename Act> struct Watcher : Use { void (*run)(Use*, Value); Act act; };
Pool<Node> nodes;
Pool<Value> items { room_for(1 << 30) };
Pool<u64> uses { room_for(1 << 30) };
List<u32> changed;
u64 steps = 0;
// The digits of BUN_STATIC_BUDGETS replace the limits, from the last digit on, so that a small program reaches them. 0 leaves one as it is.
u64 budgets = atol(getenv("BUN_STATIC_BUDGETS") ?: "0");
u32 limit_of(u32 usual) { return std::min<u32>(usual, std::exchange(budgets, budgets / 10) % 10 ?: usual); }
const u32 MAX_ITEMS = limit_of(256);

// Why something is unknown. A site is an operation of an instance.
struct Cause { const char* what; u32 site, object, parent; };
Pool<Cause> causes;
u32 site = 0, why = 0;
B explains = false;
struct Because {
  u32 &why, was;
  ~Because() { why = was; }
};
Because because(const char* what, Value object = 0, u32 parent = 0) { return { why, std::exchange(why, explains ? causes.add({ what, site, object, parent }) : 0) }; }
Because because(u32 cause) { return { why, std::exchange(why, cause) }; }

span<Value> items_of(u32 node) const { Node& n = nodes[node]; return { n.count > 1 ? &items[n.items] : &n.items, n.count }; }
void touch(u32 node) { if (Node& n = nodes[node]; !n.uses) n.sent = n.count, n.sent_bits = n.bits; else if (!n.is_queued) n.is_queued = true, changed.push_back(node); }
void add_bits(u32 node, u32 bits) {
  Node& n = nodes[node];
  if (node <= NOWHERE || !(u16)(bits & ~n.bits)) return;
  if (bits & (FOREIGN | LOST) && !n.why) n.why = why ?: explains ? causes.add({ "unknown", site }) : 0;
  n.bits |= bits, touch(node);
}
void append(u32 node, Value v) {
  Node& n = nodes[node];
  if (n.count == 1 || (n.count >= 4 && std::has_single_bit<u32>(n.count))) {
    u32 room = items.take(std::max(2 * n.count, 4));
    std::ranges::copy(items_of(node), &items[room]), n.items = room;
  }
  n.count++, items_of(node).back() = v, touch(node);
}
static u32 foreign_bits(Kind kind) { return kind == FUNCTION ? FOREIGN_FUNCTION : kind == KNOWN_SYMBOL ? SYMBOL : kind == ACCESSOR ? LOST : kind == OPAQUE ? FOREIGN : FOREIGN_OBJECT; }
B contains(u32 node, Value v) const {
  auto all = items_of(node);
  return all.size() < 8 ? std::ranges::contains(all, v) : !!wmemchr((const wchar_t*)all.data(), v, all.size());
}
void add(u32 node, Value v) {
  if (steps++; is_bits(v)) return add_bits(node, v);
  if (node <= NOWHERE) return node == OUTSIDE ? escape(v) : (void)0;
  Node& n = nodes[node];
  u32 foreign = foreign_bits(kind_of(v));
  if (((n.bits & foreign) == foreign && has_escaped(v)) || contains(node, v)) return;
  if (n.count < MAX_ITEMS) return append(node, v);
  auto cause = has_escaped(v) ? because(object(v).why) : because("too many", v);
  escape(v), add_bits(node, foreign);
}

void replay(Source from, auto&& act) {
  Node& n = nodes[from.node];
  u32 count = n.sent;
  if (u32 bits = n.sent_bits & from.mask) { auto cause = because(bits & (FOREIGN | LOST) && n.why ? n.why : why); act(IS_BITS | bits); }
  for (u32 k = 0; k < count; k++) if (Value v = items_of(from.node)[k]; n.has_keys || from.mask & bit_of(kind_of(v))) act(v);
}
template<typename T> void attach(u32 node, T use) {
  u32 at = uses.take(sizeof use / 8);
  use.next = std::exchange(nodes[node].uses, at), memcpy((void*)&uses[at], &use, sizeof use);
}
// Now and later.
template<typename Act> void each(Source from, Act act) {
  if (!nodes[from.node].is_fixed && from.mask) attach(from.node, Watcher<Act> { { 0, from.mask, 0, site }, [](Use* use, Value v) { ((Watcher<Act>*)use)->act(v); }, act });
  replay(from, act);
}
void flow(Source from, u32 to) {
  if (from.node == to || to == NOWHERE || !from.mask) return;
  if (to == OUTSIDE && explains) return each(from.only(TRACKED | bit_of(ACCESSOR)), [this, cause = why](Value v) { auto kept = because(cause); escape(v); });
  if (!nodes[from.node].is_fixed) attach(from.node, Use { 0, from.mask, to, site });
  replay(from, [&](Value v) { add(to, v); });
}
B has_any(Source s) const { return nodes[s.node].bits & s.mask || (s.mask >> 16 && std::ranges::any_of(items_of(s.node), [&](Value v) { return s.mask & bit_of(kind_of(v)); })); }
// When it has its first value.
void once(Source from, auto act) {
  if (has_any(from)) { auto kept = because(nodes[from.node].bits & from.mask & FOREIGN ? nodes[from.node].why ?: why : why); return act(); }
  each(from, [act, is_done = false](Value) mutable { if (!std::exchange(is_done, true)) act(); });
}
u32 node_with(Value v) { u32 node = nodes.take(); return add(node, v), node; }
u32 either(Source a, Source b) { u32 node = nodes.take(); return flow(a, node), flow(b, node), node; }

// The bits of a node may have come to stand for some of its items.
void drop_escaped(u32 node) {
  Node& n = nodes[node];
  auto all = items_of(node);
  u32 sent = n.sent, kept = n.bits & ~n.sent_bits & FOREIGN ? 0 : sent;
  for (u32 k = kept; k < all.size(); k++)
    if (foreign_bits(kind_of(all[k])) & ~n.bits || !has_escaped(all[k])) all[kept++] = all[k];
    else n.sent -= k < sent;
  if ((n.count = kept) == 1) n.items = all[0];
}
void tell_uses(u32 node) {
  Node& n = nodes[node];
  if (n.bits & FOREIGN) drop_escaped(node);
  u32 bits = n.bits & ~n.sent_bits, from = n.sent, to = n.count;
  n.is_queued = false, n.sent_bits = n.bits, n.sent = to;
  for (u32 at = n.uses; at;) {
    Use& use = (Use&)uses[at];
    auto tell = [&](Value v) { use.to ? add(use.to, v) : ((Watcher<u64>&)use).run(&use, v); };
    __builtin_prefetch(&uses[at = use.next]), site = use.site;
    if (bits & use.mask) why = n.why, tell(IS_BITS | (bits & use.mask));
    why = 0;
    for (u32 k = from; k < to; k++) if (Value v = items_of(node)[k]; n.has_keys || use.mask & bit_of(kind_of(v))) tell(v);
  }
}
