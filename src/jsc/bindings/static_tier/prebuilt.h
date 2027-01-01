// clang-format off
// With --sealed, the build runs the finished executable once, to evaluate the declarations of its modules. A later run starts from the memory of that one.
// src/parts/prebuilt.ts is the other side.
//
// Each statement of a module is a step. A child process tries them until one has to be left to run time. Its parent then repeats
// the ones before, skips that one and forks again, so nothing is ever undone. Meanwhile top-level variables hold holes, which shows who uses them.

#include "foreseen_shapes.h"
#include "zones.h"

// As "prebuilt" of a Program.
// An EFFECT is only tried to see what it changes. It holds up the rest of its module, as does a step that is UNTRIED.
enum StepKind { DECLARATION, MEMBER, EFFECT, UNTRIED, UNRELATED };
constexpr u64 MAX_STEP_PAGES = (16 << 20) / PAGE, MAX_STEP_SECONDS = 2;

#define KEPT(edge, kind) (CHECKING ? __##edge##_static_tier_checked_##kind : __##edge##_static_tier_##kind)
// The owner of a member of a built-in module.
constexpr u32 NO_MODULE = 1 << 24;

// The frame of a generator also has words that are no values.
static B has_contents(V v) {
  if (on_heap(v)) return is_object(v) || TAG(V_P(v)) == CELL_TAG;
  return v - IMAGE < program.data_size && is_object(v) && !(shape_of(V_P(v))->flags & BUILTIN);
}
// A record is a cell, and a built-in has no contents.
static B has_state(V v) { return is_object(v) || has_contents(v); }
static u64 digest_of_leaf(V v) {
  // A new symbol only has another address in another process.
  if (program.prebuilt != VERIFIES && v - IMAGE >= program.data_size && v - IMAGE < WIDE_UNITS - IMAGE) return v;
  if (!on_heap(v) && v - IMAGE >= program.data_size) return v - IMAGE < WIDE_UNITS - IMAGE ? SYMBOL_TAG : v - WIDE_UNITS < CODE - WIDE_UNITS ? str_hash(V_P(v)) : v;
  // The prelude captures typed objects too, whose tags do not fit in a byte.
  return has_tag(v, STRING_TAG, STRING_TAG) || has_tag(v, BIGINT_TAG, ZERO_TAG) ? table_hash(v) : v < HEAP && TAG(V_P(v)) != HIDDEN_TAG ? v : TAG(V_P(v));
}
// As "make_lazy" makes it.
static B is_bare_prototype(V o, V f) {
  if (!is_object(o)) return false;
  Body* b = body_of(V_P(o));
  return !INFO(f)->kind()->constructs ? !SHAPE(b)->count : SHAPE(b)->count == 1 && SLOT(b, 0) == f && b->proto == object_prototype;
}
// Of one object or cell, but for what is made on demand. "of_inner" gets those that it holds.
template<typename Inner> static u64 digest_with(V v, Inner of_inner) {
  P p = V_P(v);
  // Prototypes make cycles, whose digests depend on where they were entered.
  B verifies = program.prebuilt == VERIFIES;
  u64 digest = TAG(p);
  auto add = [&](u64 word) { digest = (std::rotl(digest, 23) ^ word) * 0x9e3779b97f4a7c15; };
  auto add_value = [&](V x) { add(has_contents(x) ? of_inner(x) : digest_of_leaf(x)); };
  auto add_all = [&](P values, u64 count) { for (u64 n = 0; n < count; n++) add_value(UNTYPED(V, values + 8 * n)); };
  if (TAG(p) == CELL_TAG) return add_all(p + 8, LEN(p)), digest;
  if (has_shape(v, shapes.regexp)) return add_value(verifies ? helper(TO_STRING, v) : (V)FIELD(v, LAST_INDEX)), digest;
  Body* b = body_of(p);
  add(SHAPE(b)->flags & (CLOSED | READ_ONLY | PERMANENT));
  // A table has something else there.
  if (!verifies && !is_list(p)) add_value(b->proto);
  if (is_promise(v)) add(marks_of(v) % STRUCT_BIAS);
  B has_pair = is_promise(v) && marks_of(v) & IS_PAIR;
  if (has_pair) add_value(own_reaction(v).target), add_value(own_reaction(v).detail);
  for (u32 n = has_pair; b->room && n < SHAPE(b)->count; n++) {
    auto [key, flags] = PROPERTIES(SHAPE(b))[n];
    if (!key || flags & LAZY) continue;
    if (is_function(v) && (key == parts.name_key || key == parts.length_key || (key == REALM->prototype_key && (verifies || is_bare_prototype(SLOT(b, n), v))))) continue;
    add((key & 1 ? +key : digest_of_leaf(key)) + flags), add_value(SLOT(b, n));
  }
  for (const Field& f : fields_of(p)) add(digest_of_leaf(f.key)), add_value(value_in(p, f));
  if (is_function(v)) add((u64)INFO(p)), add_all(p + 24, INFO(p)->captures);
  else if (is_list(p)) add_all(DATA(p), LEN(p));
  else if (is_tagged(v, I8_TAG, BYTES_TAG)) for (u8 byte : TAG(p) == BYTES_TAG ? std::span<u8>((u8*)BYTES_OF(p), +LEN(p)) : bytes_in(v)) add(byte);
  return digest;
}
typedef HashMap<u32, u64> Digests;
// Of all that a value holds, but for built-ins. It does not depend on addresses in the heap.
static u64 digest_of(V v, Digests& seen, u32 depth = 0) {
  if (!has_contents(v)) return digest_of_leaf(v);
  if (depth > 4096) return 0;
  if (auto entry = seen.add(v, 0); !entry.isNewEntry) return entry.iterator->value;
  u64 digest = digest_with(v, [&](V inner) { return digest_of(inner, seen, depth + 1); });
  return seen.set(v, digest), digest;
}
static u64 digest_of(V v) {
  Digests seen;
  return digest_of(v, seen);
}

struct Prebuild {
  // What the children have found out. "is_left" is by the address of a step, or of a variable whose value changes.
  struct Shared { u64 tried, failed, unguessed; B starts_over; B is_left[(STATE - IMAGE) / 4]; }* shared;
  B& is_left(u64 at) { return shared->is_left[(at - IMAGE) / 4]; }
  B& was_tried_in_full(u64 step) { return is_left(step + 4); }
  // A top-level function is at its own address. "time" is that of its declaration, or 0 if it is lazy.
  struct Variable { V value; u32 module, time; B is_shared; };
  HashMap<u32, Variable> variables;
  struct Use { u32 at; V value; u64 digest; };
  WTF::Vector<Use> uses;
  // An object is final once code at run time could see it, and no step may change it then. "at" is the first variable that leads to it.
  struct Final { u32 object, at; u64 digest; };
  WTF::Vector<Final> finals;
  u8* is_final;
  // A store to a final object that changes nothing now may still undo a change at run time, so each run repeats it.
  struct Repeat { u32 step, module; WTF::Vector<std::pair<V, u64>> digests; };
  WTF::Vector<Repeat> repeats;
  B may_repeat;
  // A time is an index of this, from 1. "changes" are those to objects of its own module.
  struct Step { u32 at, kind, module; B has_run; WTF::Vector<u32> uses; WTF::Vector<Final> changes; };
  WTF::Vector<Step> history { Step {} };
  // How many more words may be read to find those. Beyond it, an object is taken to change.
  i64 allowance = 4 << 20;
  // From src/parts/stores.ts. An edge leads from a statement to what it may store to, and from an object to what holds it.
  WTF::Vector<std::pair<u32, u32>> statements, edges;
  struct Path { u32 target; B is_doubtful; u32 at; std::span<const Key> keys; };
  // Each has its number of keys in front of those.
  WTF::Vector<u32> paths;
  // The variables whose data a namespace or a built-in method may hand out.
  WTF::Vector<u32> unfollowed;
  // Where a module may let other code run: at a step, or at an import if that is 0.
  struct Pause { u32 step, time, progress; };
  // As "declared" of a Plan.
  struct Declared { u32 at; u32 module, progress; };
  WTF::Vector<Declared> declared;
  struct Module { B was_run, has_code, is_held_up, has_left, alters; u32 start, end; WTF::Vector<u32> unfinished; WTF::Vector<Pause> pauses; };
  WTF::Vector<Module> modules;
  WTF::Vector<P> of_system;
  u32 step, kind, module;
  u64 pages;
  B is_trying, is_spare, must_fork;
  int to_parent;
  // A fork takes as long as a try, so the next child is made meanwhile. It catches up with its parent, and then waits for its turn.
  struct Child { pid_t id; int socket; } spare;
  u64 failed;
  // The variables that a recorded run has given another value than its build, and the steps that it has not finished.
  HashSet<u32> unsteady;
  B is_cautious, assumes_encapsulation;
  // For a build that verifies.
  B lists_digests;
  Digests seen;
  // A digest that is a hole stands for any value.
  HashMap<u32, std::pair<u64, const char*>> expected;
  // By the number of a module plus 1, the name of the step that it is in, if the build has run that.
  HashMap<u32, const char*> running;
  // The initializers that are still to be guessed at. One that records has their variables too, and all that another build will evaluate.
  B is_guessing;
  u32 failed_guesses;
  std::span<std::pair<u32, u32>> guesses;
  // With 1 added, it also has the variables that are withheld.
  HashSet<u32> built;
};
static Prebuild* prebuild;

// Only a profile says which lazy variables are worth a step, and a fork for each that is left would take too long.
// So this goes on from the middle of one that fails. A wrong guess costs some pages.
[[noreturn]] RARE void guess_lazy_steps(void) {
  for (auto& b = *prebuild; b.guesses.size();) {
    auto [code, at] = std::exchange(b.guesses, b.guesses.subspan(1))[0];
    for (auto use : std::exchange(b.uses, {})) if (use.at != use.value) UNTYPED(V, R_P(use.at)) = HOLE;
    b.step = code, b.kind = DECLARATION, b.module = 0, *throwing = false;
    if (!parts.lane) b.shared->unguessed = b.guesses.size(), alarm(MAX_STEP_SECONDS);
    if (code >= CODE && !b.is_left(code) && (generated<V>(code), !*throwing) && parts.lane) dprintf(2, "built %u\n", at);
  }
  _exit(0);
}
static void note_start(u32 subject) {
  if (UNLIKELY(marks) && prebuild && !state.counting.cause && prebuild->built.contains(subject)) count_as_built(subject);
}
static V part_between_steps(void) { return state.counting.cause >= IMAGE && (count_as_built(0), true); }

static int await_child(pid_t child) {
  int status = -1;
  while (child > 0 && waitpid(child, &status, 0) < 0 && errno == EINTR) {}
  return status;
}
[[noreturn]] RARE void leave_step(const char* reason, u64 subject) {
  auto& b = *prebuild;
  // Thousands of lazy variables may depend on those that are left, so one process guesses at all the others. It is safe to leave any of them.
  B depends = !parts.lane && b.step >= CODE && (!strcmp(reason, "reads") || !strcmp(reason, "state") || !strcmp(reason, "unfinished"));
  if (!b.is_guessing || depends) dprintf(2, "left %u %s %lu\n", b.step, reason, subject);
  if (b.is_guessing) {
    if (depends) b.is_left(b.step) = true;
    // Each stays on the stack.
    if (!parts.lane && ++b.failed_guesses > 1024) _exit(0);
    guess_lazy_steps();
  }
  if (!b.is_trying || !b.step) die("a declaration does not do the same each time");
  b.is_left(b.shared->failed = b.step) = true;
  if (alarm(0); depends && b.guesses.size() < b.shared->unguessed) {
    if (pid_t child = fork_process()) await_child(child);
    else signal(SIGALRM, SIG_DFL), b.is_guessing = true, guess_lazy_steps();
  }
  write_all(b.to_parent, (P)"", 1);
  _exit(0);
}
// No digest covers built-ins. While steps are tried, the modules and the classes of the system library count as those.
static void dyn_changes_builtin(void) { if (UNLIKELY(is_prebuilding)) leave_step("builtin", 0); }
static void dyn_note_module(P o) {
  if (LIKELY(!is_prebuilding)) return;
  prebuild->is_trying ? dyn_watch(o) : prebuild->of_system.append(V_P(P_V(o)));
  i64 n = is_function(P_V(o)) ? shape_find(shape_of(o), REALM->prototype_key) : -1;
  if (n >= 0 && !(PROPERTIES(shape_of(o))[n].flags & LAZY) && is_record(SLOT(body_of(o), n))) dyn_note_module(V_P(SLOT(body_of(o), n)));
}
static void make_final(u32 at) {
  auto& b = *prebuild;
  auto note = [&](V o) {
    if (u8 bit = 1 << (o >> 2 & 7); !(b.is_final[o >> 5] & bit)) b.is_final[o >> 5] |= bit, b.finals.append({ (u32)o, at, 0 });
    return o;
  };
  u64 n = b.finals.size();
  if (V value = b.variables.get(at).value; !b.is_trying && !b.is_left(at) && has_contents(value)) note(value);
  for (u64 digest; n < b.finals.size(); n++) digest = digest_with(b.finals[n].object, note), b.finals[n].digest = digest;
}
static void finish_variables(u32 module) {
  if (!prebuild->is_trying) std::ranges::for_each(std::exchange(prebuild->modules[module].unfinished, {}), make_final);
}
static B is_unchanged(const Prebuild::Repeat& repeat) { return std::ranges::all_of(repeat.digests, [](auto& d) { return digest_of(d.first) == d.second; }); }
static void watch_own_objects(u32 at, V value) {
  auto& b = *prebuild;
  auto& watched = b.history.last().changes;
  HashSet<u32> seen;
  auto note = [&](V o) {
    if (!(b.is_final[o >> 5] & 1 << (o >> 2 & 7)) && seen.add(o).isNewEntry) watched.append({ (u32)o, at, 0 });
    return o;
  };
  u64 n = watched.size(), digest;
  for (b.allowance += 256, note(value); n < watched.size(); n++) {
    V o = watched[n].object;
    if (i64 cost = 8 + (LEN(o) < IMAGE ? LEN(o) : shape_of(V_P(o))->count); cost <= b.allowance)
      b.allowance -= cost, digest = digest_with(o, note), watched[n].digest = digest;
  }
}

// By module, one of its cycle of imports, or 0 if it is in none. This is Tarjan's algorithm.
static WTF::Vector<u32> find_cycles(void) {
  WTF::Vector<u32> cycles(prebuild->modules.size(), [](size_t) { return 0; }), lowest = cycles, stack;
  auto visit = [&](auto& visit, u32 n) -> u32 {
    if (lowest[n]) return lowest[n];
    u32 height = (stack.append(n), lowest[n] = stack.size());
    EACH_IMPORT(other, n) if (u32 found = visit(visit, other); found < lowest[n]) lowest[n] = found;
    if (lowest[n] == height)
      for (u32 cycle = stack.size() > height ? n : 0; stack.size() >= height; stack.removeLast()) cycles[stack.last()] = cycle, lowest[stack.last()] = -1;
    return lowest[n];
  };
  for (u32 n = 1; n < cycles.size(); n++) visit(visit, n);
  return cycles;
}
// Leaves the steps that have used an object which a statement may change before them at run time, and all that follows from that.
// Nothing finds out what a step changes once it is left, so this comes after they have run.
class StaleSteps {
  Prebuild& b = *prebuild;
  static constexpr u32 NEVER = -1, ANYONE = 1, CALLBACKS = 3, ANY_KEY = 1, RECEIVERS = 2, IF_RECORD = 3, ANY_ROW = 4, BELOW = 5, LOOSE = 6;
  // Like BELOW, LOOSE and RECEIVERS, these are kinds of shared nodes.
  static constexpr u32 HEIRS = 7, CLOSURES = 8;
  // The low bits of a key that stands for several runs of keys. The others say where those are among the paths.
  static constexpr u32 CHOICE = 7;
  // The first statement that is left and leads there. Its module is NO_MODULE if those of several do.
  struct Cause { u32 module, time; B operator==(const Cause&) const = default; };
  HashMap<u32, Cause> causes;
  // By target, the module of its variable.
  HashMap<u32, u32> owners;
  HashMap<u32, BitVector> imports;
  // What any statement that is left may change, since nothing says who calls the functions that store to it.
  HashSet<u32> exposed;
  // By their descriptions.
  HashMap<u32, WTF::Vector<u32>> closures;
  // How many more objects the paths may lead to by a key or from a root that stands for many.
  // Beyond that and a little for each path, all that is below those objects is taken to change.
  i64 allowance = (16 << 20) + 8 * b.edges.size();
  // The same for the words of choices.
  i64 allowance_of_choices = 64 << 20;
  // By object and kind. Their numbers are even, but are no addresses.
  HashMap<u64, u32> shared_nodes;
  // By frozen object, whether any data below it is not. Around a cycle that may be missed, but the edges to its holders still tell.
  HashMap<u32, B> thawed;
  // By module: the time of the last step that is left here, whether one holds it up, and the time of the last one that is left at all.
  struct Progress { u32 dropped; B is_held_up; u32 left; };
  WTF::Vector<Progress> progress;
  // Empty until that precaution is taken.
  WTF::Vector<u32> cycles;
  struct Left { u32 time; const char* reason; u32 subject; };
  // By variable, the times of the steps that use it, once a few passes have not been enough. "touched" are those to look at again.
  HashMap<u32, WTF::Vector<u32>> users;
  WTF::Vector<u32> touched;
  // How many of the edges are in order.
  u64 sorted = 0;
  u32 depth = 0;
  B doubts_owners = false;

  void sort_edges(void) { std::sort(b.edges.begin() + sorted, b.edges.end()), std::ranges::inplace_merge(b.edges, b.edges.begin() + sorted), sorted = b.edges.size(); }
  auto edges_from(u32 node) { return std::ranges::equal_range(b.edges.span().first(sorted), node, {}, &std::pair<u32, u32>::first); }
  static B is_frozen_data(V o) { return is_object(o) && shape_of(V_P(o))->flags & READ_ONLY; }
  static B is_heir(u32 o, u32 holder) { return is_object(o) && body_of(R_P(o))->proto == holder; }
  static B is_receiver(u32 o) { return shape_find(shape_of(R_P(o)), REALM->constructor_key) < 0; }
  static void each_below(V o, auto visit) {
    V proto = !is_object(o) || is_list(V_P(o)) ? 0 : +body_of(V_P(o))->proto;
    if (!is_tagged(o, I8_TAG, BYTES_TAG)) digest_with(o, [&](V inner) { return inner != proto && !is_function(inner) && (visit(inner), true); });
  }
  // Lets a path lead to all that is below an object, or below those that it stands for. All paths share the way there, so each object is visited once.
  void lead_below(const Prebuild::Path& path, u32 first, u32 first_kind) {
    WTF::Vector<std::array<u32, 3>> work;
    WTF::Vector<std::pair<u32, u32>> edges;
    auto lead = [&](u32 from, u32 o, u32 kind) {
      auto entry = shared_nodes.add(o | (u64)kind << 32, 4 * shared_nodes.size() + 6);
      if (edges.append({ from, entry.iterator->value }); entry.isNewEntry) work.append({ entry.iterator->value, o, kind });
    };
    for (lead(path.target, first, first_kind); work.size();) {
      auto [node, o, kind] = work.takeLast();
      if (kind == CLOSURES) {
        for (u32 f : closures.find(o)->value) lead(node, f, BELOW), lead(node, f, RECEIVERS);
      } else if (kind == RECEIVERS || kind == HEIRS) {
        for (auto [_, holder] : edges_from(o)) if (kind == HEIRS ? is_heir(holder, o) : is_object(holder)) lead(node, holder, HEIRS);
        if (kind == HEIRS && is_receiver(o) && has_contents(o)) lead(node, o, BELOW);
      } else {
        if (kind == BELOW || !is_frozen_data(o)) edges.append({ node, o });
        each_below(o, [&](V inner) { if (kind == BELOW || is_data(inner)) lead(node, inner, kind); });
      }
    }
    b.edges.appendVector(edges);
  }
  // Whether a path may go on to each of so many objects.
  B affords(const Prebuild::Path& path, i64 count, u32 o, u32 kind) { return count <= allowance ? (allowance -= count, true) : (lead_below(path, o, kind), false); }
  B can_change(V o) {
    if (!is_data(o)) return false;
    if (!is_frozen_data(o) || depth > 64) return true;
    if (auto entry = thawed.add(o, false); !entry.isNewEntry) return entry.iterator->value;
    SetForScope deeper(depth, depth + 1);
    B can = false;
    each_below(o, [&](V inner) { can = can || can_change(inner); });
    return thawed.set(o, can), can;
  }
  void resolve_choice(const Prebuild::Path& path, u64 n) {
    if (!closures.contains(path.at) && !has_state(b.variables.get(path.at).value)) return;
    WTF::Vector<Key, 16> keys(path.keys.first(n));
    u32 start = path.keys[n].word / 8, size = b.paths[start - 1];
    if ((allowance_of_choices -= size) < 0) return keys.append(Key(BELOW)), resolve({ path.target, false, path.at, keys.span() });
    u64 known = b.edges.size();
    for (std::span<const Key> rest((Key*)&b.paths[start], size); rest.size(); rest = rest.subspan(1 + rest[0].word)) {
      keys.shrink(n), keys.append(rest.subspan(1, rest[0].word)), keys.append(path.keys.subspan(n + 1));
      resolve({ path.target, true, path.at, keys.span() });
    }
    auto added = b.edges.mutableSpan().subspan(known);
    std::ranges::sort(added), b.edges.shrink(b.edges.size() - std::ranges::unique(added).size());
  }
  void resolve(const Prebuild::Path& path) {
    for (u64 n = 0; n < path.keys.size(); n++) if (path.keys[n].word % 8 == CHOICE) return resolve_choice(path, n);
    HashMap<u64, B> seen;
    if (auto found = closures.find(path.at); found != closures.end() && affords(path, found->value.size(), path.at, CLOSURES))
      for (u32 f : found->value) follow(path, f, 0, seen);
    auto [o, module, time, is_shared] = b.variables.get(path.at);
    if (!follow(path, o, 0, seen)) return;
    b.edges.append({ path.target, path.at });
    if (o != path.at && module && module != NO_MODULE) owners.add(path.target, module);
  }
  // Whether the keys from "n" on may lead to an object of the build. Only a doubtful path has to get to its end for that.
  B follow(const Prebuild::Path& path, V o, u64 n, HashMap<u64, B>& seen) {
    if (path.keys.size() && path.keys.back() == LOOSE) return follow_loose(path, o, n, seen);
    if (!has_contents(o)) return o - IMAGE < program.data_size && is_object(o);
    if (auto entry = seen.add(o | n << 32, false); !entry.isNewEntry) return entry.iterator->value;
    B leads = n == path.keys.size() || (path.is_doubtful && path.keys[n] == BELOW);
    auto go_on = [&](V inner, u64 next) { return leads |= next <= path.keys.size() && follow(path, inner, next, seen); };
    SetForScope deeper(depth, depth + 1);
    if (!leads && (depth > 64 || !look_into(path, o, n, go_on) || (!path.is_doubtful && path.keys[n] != IF_RECORD))) leads = true;
    if (leads && (n == path.keys.size() || path.keys[n] != RECEIVERS)) b.edges.append({ path.target, o }), seen.set(o | n << 32, true);
    return leads;
  }
  // Nothing is known of what happens to the data at the end of this path, so all of it that can change is taken to.
  B follow_loose(const Prebuild::Path& path, V o, u64 n, HashMap<u64, B>& seen) {
    if (!has_contents(o) || n >= path.keys.size() || depth > 64 || !seen.add(o | n << 32, false).isNewEntry) return false;
    if (path.keys[n] == LOOSE) return is_data(o) && (lead_below(path, o, LOOSE), can_change(o));
    B leads = false;
    SetForScope deeper(depth, depth + 1);
    if (path.keys[n] != BELOW) look_into(path, o, n, [&](V inner, u64 next) { return leads |= follow_loose(path, inner, next, seen); });
    return leads;
  }
  // The methods of an instance say what changes in it. An object that mostly has functions and getters is taken for a namespace.
  static B is_data(V o) {
    if (!is_object(o) || is_list(V_P(o)) || is_tagged(o, I8_TAG, BYTES_TAG)) return true;
    Body* body = body_of(V_P(o));
    if (is_function(o) || has_shape(o, shapes.regexp) || has_contents(body->proto)) return false;
    u32 count = body->room ? std::min<u32>(SHAPE(body)->count, 64) : 0, code = 0;
    for (u32 n = 0; n < count; n++)
      if (auto [key, flags] = PROPERTIES(SHAPE(body))[n]; key) code += flags & (+LAZY | ACCESSOR) || is_function(SLOT(body, n));
    return 2 * code <= count;
  }
  static void each_inner(V o, auto visit) { if (!is_tagged(o, I8_TAG, BYTES_TAG)) digest_with(o, [&](V inner) { return visit(inner), true; }); }
  // Whether it has no code that could hand it out. An accessor is a cell, and a record may have had methods.
  static B is_bare_data(V o) {
    B is_bare = is_object(o) && is_data(o) && !is_promise(o);
    if (is_bare) each_inner(o, [&](V inner) { is_bare &= is_object(inner) && !is_function(inner); });
    return is_bare;
  }
  // The paths only show where code lets go of bare data that it has by name. Anything else may get anywhere, with all that it holds.
  void expose_unfollowed(void) {
    WTF::Vector<u32> work, of_system;
    HashSet<u32> seen;
    auto add = [&](V o) { if (has_contents(o) && seen.add(o).isNewEntry) work.append(o); };
    for (auto& [at, variable] : b.variables) if (variable.module == NO_MODULE && !exposed.contains(at)) of_system.append(at);
    for (auto& final : b.finals) if (!is_bare_data(final.object)) add(final.object);
    for (u32 at : b.unfollowed) add(b.variables.get(at).value);
    while (work.size())
      if (u32 o = work.takeLast(); each_inner(o, add), !is_frozen_data(o)) expose(o);
    for (u32 at : of_system) exposed.remove(at);
  }
  // Returns false if the key may lead elsewhere too.
  B look_into(const Prebuild::Path& path, V o, u64 n, auto go_on) {
    Key key = path.keys[n];
    u64 end = path.keys.size();
    P p = V_P(o);
    if (key == IF_RECORD) return !is_object(o) && go_on(o, n + 1), true;
    if (key == RECEIVERS) {
      WTF::Vector<u32> all;
      if (affords(path, edges_from(o).size(), o, RECEIVERS)) for (auto edge : edges_from(o)) if (is_object(edge.second)) all.append(edge.second);
      while (all.size()) {
        u32 holder = all.takeLast();
        if (!affords(path, edges_from(holder).size(), holder, HEIRS)) continue;
        for (auto [_, heir] : edges_from(holder)) if (is_heir(heir, holder)) all.append(heir);
        if (is_receiver(holder)) go_on(holder, n + 1);
      }
      return true;
    }
    if (key == BELOW) return lead_below(path, o, BELOW), false;
    if (key > BELOW && key < MAX_SMALL) {
      if (key < (is_function(o) ? 24 + 8 * INFO(p)->captures : is_object(o) ? 0 : 8 + 8 * LEN(p))) go_on(UNTYPED(V, p + key), n + 1);
      return true;
    }
    // A record has no keys, and several of those may lead to one of its fields.
    if (!is_object(o)) {
      while (n++ < end) for (u32 at = 0; at < LEN(p); at++) go_on(UNTYPED(V, p + 8 + 8 * at), n);
      return false;
    }
    Shape* shape = shape_of(p);
    V proto = is_list(p) ? 0 : +body_of(p)->proto;
    if (key == ANY_KEY || key == ANY_ROW) {
      if (is_tagged(o, I8_TAG, BYTES_TAG)) return true;
      if (!affords(path, 8 + (is_list(p) ? LEN(p) : shape->count), o, BELOW)) return false;
      // The elements may be the fields of embedded records.
      if (key == ANY_ROW && is_list(p)) {
        while (n++ < end) digest_with(o, [&](V inner) { return go_on(inner, n); });
        return !LEN(p);
      }
      B is_data = is_list(p) || (is_record(o) && fields_of(p).empty());
      // The same key goes on into the table of a Map or a Set.
      auto is_table = [](P inner) { return TAG(inner) == ARRAY_TAG && TABLE_SIZE(inner) - 1u < IMAGE - 1; };
      return digest_with(o, [&](V inner) { return inner == proto || is_function(inner) ? is_data = false : go_on(inner, n + !is_table(V_P(inner))); }), is_data;
    }
    i64 slot = key ? shape_find(shape, key) : -1;
    if (slot < 0) return key && (has_contents(proto) ? !go_on(proto, n) : is_record(o) ? !proto || (proto == object_prototype && shape_find(shape_of(V_P(proto)), key) < 0) : is_list(p) || is_function(o));
    if (const Field* field = field_of(p, key)) return go_on(value_in(p, *field), n + 1), true;
    // One key leads to a private field, and two lead to a field of what is owned.
    for (const Field& f : fields_of(p)) for (u64 next : { n + 1, n + 2 }) if (is_hidden(f.key)) go_on(value_in(p, f), next);
    return !(PROPERTIES(shape)[slot].flags & (+LAZY | ACCESSOR)) && (go_on(SLOT(body_of(p), slot), n + 1), true);
  }
  void expose(u32 from) {
    for (WTF::Vector<u32> work { from }; !work.isEmpty();)
      if (u32 node = work.takeLast(); exposed.add(node).isNewEntry) for (auto edge : edges_from(node))
        work.append(edge.second);
  }
  void spread(u32 from, Cause first) {
    for (WTF::Vector<std::pair<u32, Cause>> work { { from, first } }; !work.isEmpty();) {
      auto [node, cause] = work.takeLast();
      // A function cannot get at a variable before its module has run. That hides whether a statement of that module calls it too.
      if (auto& owner = b.modules[owners.get(node)]; cause.time < owner.start) cause = { NO_MODULE, owner.end }, expose(node);
      if (auto entry = causes.add(node, cause); !entry.isNewEntry) {
        Cause& known = entry.iterator->value;
        cause = { cause.module == known.module ? cause.module : NO_MODULE, std::min(cause.time, known.time) };
        if (std::exchange(known, cause) == cause) continue;
      }
      if (users.contains(node)) touched.append(node);
      for (auto edge : edges_from(node)) work.append({ edge.second, cause });
    }
  }
  static void add_imports(BitVector& all, u32 module) {
    if (!all.set(module)) EACH_IMPORT(other, module) add_imports(all, other);
  }
  B leads_to(u32 from, u32 to) {
    BitVector& all = imports.add(from + 1, BitVector()).iterator->value;
    return add_imports(all, from), all.get(to);
  }
  // In every run.
  B comes_first(u32 time, u32 owner, Cause cause) {
    u32 module = b.history[time].module;
    if (time >= cause.time || module == owner || cause.module == NO_MODULE) return time < cause.time && module == owner;
    B is_within = cause.time != NEVER && time >= b.modules[cause.module].start;
    // A run may enter a cycle elsewhere.
    return (is_within || leads_to(cause.module, module)) && (module == cause.module || !leads_to(module, cause.module));
  }
  // A step that makes a closure over an object, or puts a function into its value, is taken not to have looked into that.
  B only_keeps(u32 time, V used) {
    WTF::Vector<V> held;
    for (u32 at : b.history[time].uses)
      if (auto own = b.variables.get(at); own.time == time && has_contents(own.value) && (is_function(own.value) || is_function(used))) held.append(own.value);
    for (u32 n = 0; n < held.size() && held.size() < 256 && !held.contains(used); n++)
      if (LEN(held[n]) < 256 || LEN(held[n]) >= IMAGE) digest_with(held[n], [&](V inner) { return held.size() < 256 && held.appendIfNotContains(inner); });
    return held.contains(used);
  }
  std::pair<const char*, u32> reason_to_leave(u32 time) {
    auto& step = b.history[time];
    if (progress[step.module].is_held_up) return { "follows", 0 };
    for (u32 at : step.uses) {
      auto variable = b.variables.get(at);
      if (variable.time && b.is_left(b.history[variable.time].at)) return { "reads", at };
      if (variable.module != step.module && variable.module < cycles.size() && cycles[step.module] && cycles[step.module] == cycles[variable.module] && !is_function(variable.value)) return { "cycle", at };
      if (variable.time == time || !has_state(variable.value)) continue;
      if (b.shared->starts_over && b.is_left(at)) return { "state", at };
      if (variable.module != NO_MODULE && progress[variable.module].is_held_up && !is_function(variable.value)) return { "unfinished", at };
      if (causes.contains(at) && !comes_first(time, variable.module, causes.get(at))) return { "stale", at };
      if (exposed.contains(at) && (variable.module != step.module || variable.time < progress[step.module].left) && (doubts_owners || !only_keeps(time, variable.value))) return { "exposed", at };
    }
    for (auto& change : step.changes) if (b.variables.get(change.at).time < progress[step.module].dropped) return { "changes", change.at };
    return {};
  }
  void resolve_all(B of_callbacks) {
    for (auto rest = b.paths.span(); rest.size(); rest = rest.subspan(3 + rest[2]))
      if (u32 target = (rest[0] - 1) | 1; (target == CALLBACKS) == of_callbacks) allowance += 256, resolve({ target, !(rest[0] & 1), rest[1], { (Key*)rest.data() + 3, rest[2] } });
  }
  WTF::Vector<Left> find_stale(void) {
    WTF::Vector<Left> found;
    auto leaves = [&](u32 time) -> B {
      auto& step = b.history[time];
      if (b.is_left(step.at)) return true;
      auto [reason, subject] = reason_to_leave(time);
      if (!reason) return false;
      found.append({ time, reason, subject });
      b.is_left(step.at) = b.shared->starts_over = true;
      spread(step.at, { step.module, time });
      for (auto& change : step.changes) for (u32 node : { change.object, change.at }) spread(node, { step.module, time });
      for (u32 at : step.uses) if (users.contains(at) && b.variables.get(at).time == time) touched.append(at);
      return true;
    };
    for (u64 passes = 0, known = -1; std::exchange(known, found.size()) != found.size(); passes++) {
      progress.fill({}, b.modules.size());
      // A chain that leads back in time would take a pass for each step. Without any progress, a step has no reason that it lacks in a pass.
      if (passes == 4)
        for (u32 time = 1; time < b.history.size(); time++) for (u32 at : b.history[time].uses) users.add(at, WTF::Vector<u32>()).iterator->value.append(time);
      while (touched.size()) users.find(touched.takeLast())->value.removeAllMatching(leaves);
      for (u32 time = 1; time < b.history.size(); time++) {
        auto& step = b.history[time];
        if (!step.has_run && step.kind != UNRELATED) progress[step.module].left = time;
        if (step.has_run && leaves(time)) progress[step.module] = { time, progress[step.module].is_held_up || step.kind == MEMBER, time };
      }
    }
    users.clear(), touched.clear();
    return found;
  }
  void confirm(const WTF::Vector<Left>& found) { for (auto [time, reason, subject] : found) dprintf(2, "left %u %s %u\n", b.history[time].at, reason, subject); }
  // Against what hardly ever happens. Unless it is taken, the steps are only reported.
  void take_precaution(B is_taken, std::string_view its_reason, auto assume) {
    if (is_taken) return assume(), confirm(find_stale());
    auto before = std::tuple(causes, exposed, b.shared->starts_over);
    auto found = (assume(), find_stale());
    std::tie(causes, exposed, b.shared->starts_over) = std::move(before);
    for (auto [time, reason, subject] : found)
      if (b.is_left(b.history[time].at) = false; reason == its_reason) dprintf(2, "risk %u %s %u\n", b.history[time].at, reason, subject);
  }

public:
  void leave(void) {
    for (auto& final : b.finals) if (is_function(final.object)) closures.add((u64)INFO(R_P(final.object)), WTF::Vector<u32>()).iterator->value.append(final.object);
    sort_edges();
    resolve_all(false);
    for (auto& [at, variable] : b.variables) if (has_contents(variable.value)) b.edges.append({ variable.value, at });
    sort_edges();
    HashMap<u32, u32> times;
    for (u32 time = 1; time < b.history.size(); time++) times.add(b.history[time].at, time);
    WTF::Vector<std::array<u32, 3>> left;
    for (auto [at, module] : b.statements)
      if (u32 time = times.get(at); at >= IMAGE && !b.history[time].has_run) left.append({ time && module != NO_MODULE ? time : NEVER, module, at });
    std::ranges::sort(left);
    expose(ANYONE);
    for (auto [time, module, at] : left) if (module == NO_MODULE) expose(at);
    for (auto [time, module, at] : left) for (u32 guesses = 0; guesses <= !b.was_tried_in_full(at); guesses++) spread(at + guesses, { module, time });
    confirm(find_stale());
    dprintf(2, "precautions\n");
    take_precaution(b.is_cautious, "exposed", [&] { allowance += 4 << 20, resolve_all(true), sort_edges(), expose(CALLBACKS); });
    take_precaution(b.is_cautious, "cycle", [&] { cycles = find_cycles(); });
    // Only the last report is read.
    if (b.assumes_encapsulation && (!b.is_cautious || b.shared->starts_over)) return;
    take_precaution(!b.assumes_encapsulation, "exposed", [&] { doubts_owners = true, expose_unfollowed(); });
  }
};
// This finds the changes that a step has made through a variable of its own module.
static void check_finals(void) {
  auto& b = *prebuild;
  for (auto [object, at, digest] : b.finals)
    if (digest != digest_with(object, [&](V o) { return b.edges.append({ o, object }), o; })) b.is_left(at) = b.shared->starts_over = true, dprintf(2, "left %u altered 0\n", at);
  // With a plan, the same steps have passed before.
  if (!zones || !zones->are_planned()) StaleSteps().leave();
  if (b.shared->starts_over) return;
  for (auto& repeat : b.repeats) if (is_unchanged(repeat)) UNTYPED(V, R_P(repeat.step)) = boolean(false), b.modules[repeat.module].has_code = true;
}
// Before the key and the value of a MEMBER are evaluated. That call keeps its operand from being a record.
static V part_note_store(V o) {
  if (LIKELY(!is_prebuilding) || prebuild->is_trying || !is_object(o)) return 0;
  auto& b = *prebuild;
  if (b.modules[b.module].alters || !(shape_of(V_P(o))->flags & BUILTIN || (has_contents(o) && b.is_final[o >> 5] & 1 << (o >> 2 & 7)))) return 0;
  b.may_repeat = true;
  b.repeats.append({ b.step, b.module, b.uses.map([](auto& use) { return std::pair(use.value, digest_of(use.value)); }) });
  return 0;
}
static Prebuild::Child start_child(void) {
  int ends[2];
  pid_t id = socketpair(AF_UNIX, SOCK_STREAM, 0, ends) ? -1 : fork_process();
  if (id < 0) die("cannot start a process");
  if (!id) prebuild->to_parent = ends[1];
  return close(ends[!!id]), Prebuild::Child { id, ends[0] };
}
static void drop_spare(void) {
  if (prebuild->is_spare) _exit(0);
  if (auto [id, socket] = std::exchange(prebuild->spare, {}); id) kill(id, SIGKILL), await_child(id), close(socket);
}
// Returns in each process. The exit of a child takes as long as its steps, so that is not waited for.
static void try_in_child(u32 step) {
  auto& b = *prebuild;
  auto wait = [&] { if (read(b.to_parent, &b.failed, 8) != 8) _exit(0); };
  auto wake = [&](Prebuild::Child child) { send(child.socket, &b.failed, 8, MSG_NOSIGNAL); };
  auto child = std::exchange(b.is_spare, false) ? Prebuild::Child {} : b.spare.id ? b.spare : start_child();
  if (!child.id) return wait(), b.is_trying = true, (void)std::ranges::for_each(b.of_system, dyn_watch);
  b.shared->failed = 0, b.shared->tried = step, wake(child);
  if (!(b.spare = start_child()).id) return close(child.socket), b.is_spare = true, wait();
  if (char byte; read(child.socket, &byte, 1) != 1 && await_child(child.id)) {
    dprintf(2, "left %lu crashes 0\n", b.shared->tried);
    if (std::exchange(b.is_left(b.shared->failed = b.shared->tried), true)) die("the evaluation of a declaration has crashed");
  }
  close(child.socket);
  while (waitpid(-1, nullptr, WNOHANG) > 0) {}
  (b.failed = b.shared->failed) ? wake(b.spare) : drop_spare();
}
static void end_step(void) {
  auto& b = *prebuild;
  if (!b.step) return;
  if (b.is_trying) {
    if (*throwing) leave_step("throws", 0);
    for (u32 queue : { parts.jobs, parts.ticks, parts.rejections, parts.immediates, parts.tasks }) if (LEN(R_P(queue))) leave_step("queues", 0);
    if (context_handle) leave_step("context", 0);
    if (state.used_pages > b.pages + MAX_STEP_PAGES) leave_step("grows", 0);
    if (b.step < CODE) b.was_tried_in_full(b.step) = true;
    u32 changed = 0;
    for (auto [at, value, digest] : b.uses)
      if (digest && digest != digest_of(value)) {
        b.is_left(changed = at) = true, b.shared->starts_over |= b.variables.get(at).is_shared;
      }
    if (changed) leave_step("changes", changed);
    if (b.kind == EFFECT) leave_step("effect", 0);
    if (b.unsteady.contains(b.step)) leave_step("differs", b.step);
  } else if (b.step < CODE) {
    auto& step = b.history.last();
    step.has_run = true, step.uses = b.uses.map([](auto& use) { return use.at; });
    for (auto watched : std::exchange(step.changes, {})) {
      if (!watched.digest || watched.digest != digest_with(watched.object, [](V o) { return o; })) step.changes.append(watched);
    }
  }
  // That nearly always means starting over, so the module's other stores are not worth their digests.
  if (std::exchange(b.may_repeat, false) && !is_unchanged(b.repeats.last())) b.repeats.removeLast(), b.modules[b.module].alters = true;
  for (auto [at, value, digest] : std::exchange(b.uses, {})) {
    if (at != value) UNTYPED(V, R_P(at)) = HOLE;
    b.variables.find(at)->value.is_shared |= !!digest;
  }
  b.step = 0;
}
static B begin_step(u32 step, u32 kind, u32 module) {
  auto& b = *prebuild;
  end_step();
  if (std::exchange(b.must_fork, false)) try_in_child(step);
  if (!b.is_trying && step < CODE) b.history.append({ step, kind, module, false, {}, {} });
  auto& owner = b.modules[module];
  if (kind == UNTRIED || kind == UNRELATED || b.is_left(step) || (owner.is_held_up && step < CODE && kind != EFFECT)) {
    if (!b.is_trying && !b.is_spare && !b.is_left(step) && kind != UNRELATED) dprintf(2, "held %u %s 0\n", step, kind == UNTRIED ? "effect" : "follows");
    b.must_fork = !b.is_trying && step == b.failed;
    owner.has_code = true, owner.is_held_up |= kind == MEMBER || kind == EFFECT || kind == UNTRIED;
    if (kind != UNRELATED) owner.has_left = true, finish_variables(module);
    return false;
  }
  if (b.is_trying) alarm(MAX_STEP_SECONDS), b.shared->tried = step;
  if (zones) zones->begin_step(step);
  return b.step = step, b.kind = kind, b.module = module, b.pages = state.used_pages, true;
}
RARE void report_mismatch(const char* name, const char* how) {
  std::string path = parts.profile ? std::string(R_P(parts.profile)) + ".mismatches" : getenv("BUN_STATIC_MISMATCHES") ?: "";
  int fd = path.size() ? open(path.c_str(), O_WRONLY | O_APPEND | O_CREAT | O_CLOEXEC, 0600) : 2;
  dprintf(fd, "fatal: %s %s during the build\n", name, how);
  fd == 2 ? _exit(70) : (void)close(fd);
}
// The step of a module has ended, and "next" begins unless that is 0.
RARE void verify_step(u32 module, u32 next) {
  if (const char* name = prebuild->running.take(module + 1); name && *throwing) report_mismatch(name, "did not throw");
  if (const char* name = next ? prebuild->expected.get(next).second : nullptr) prebuild->running.add(module + 1, name);
}
static void verify_end(u32 module) { if (UNLIKELY(program.prebuilt == VERIFIES)) verify_step(module, 0); }
// This also finds a throw at the top level of the bundle.
static void verify_exit(void) {
  if (UNLIKELY(program.prebuilt == VERIFIES)) for (const char* name : prebuild->running.values()) report_mismatch(name, "did not throw or exit");
}
RARE void note_pause(u32 step, u32 module) {
  if (module) prebuild->modules[module].pauses.append({ step, (u32)prebuild->history.size(), PROGRESS(module).steps });
}
// Whether a statement has to run. "at" is a variable that says if the build has run it.
static V part_step(V at, V kind, V module) {
  if (UNLIKELY(is_prebuilding)) return note_pause(at, module), UNTYPED(V, at) = boolean(begin_step(at, kind, module));
  if (UNLIKELY(program.prebuilt == VERIFIES)) verify_step(module, at);
  return note_start(at), boolean(UNTYPED(V, at) != boolean(true) && (hand_over(module), true));
}
// Between two steps, a module may import another.
static V part_end_step(V module) {
  if (LIKELY(!is_prebuilding)) return verify_end(module), hand_over(module), 0;
  return end_step(), note_pause(0, module), prebuild->modules[module].has_code = true;
}

static void note_variable(u32 at, const Prebuild::Variable& variable, B is_own) {
  auto& b = *prebuild;
  B is_mutable = has_state(variable.value);
  if (b.is_trying && is_mutable && !is_own) {
    if (b.is_left(at)) leave_step("state", at);
    if (variable.module != NO_MODULE && b.modules[variable.module].is_held_up && !is_function(variable.value)) leave_step("unfinished", at);
  }
  if (b.may_repeat) b.repeats.last().digests.append({ variable.value, digest_of(variable.value) });
  B is_watched = is_mutable && !is_own && (variable.module != b.module || b.kind == EFFECT);
  if (!b.is_trying && b.step && b.step < CODE && !is_own && !is_watched && has_contents(variable.value)) watch_own_objects(at, variable.value);
  b.uses.append({ at, variable.value, !is_watched ? 0 : b.is_trying && !b.is_guessing ? digest_of(variable.value) : 1 });
}
// One that is lazy is older than the step that comes across it.
static void add_variable(u32 at, V value, u32 module, B is_lazy) {
  auto& b = *prebuild;
  B is_here = b.step < CODE && module == b.module;
  note_variable(at, b.variables.set(at, Prebuild::Variable { value, module, is_lazy ? 0 : (u32)b.history.size() - 1, false }).iterator->value, b.step >= CODE || (is_here && !is_lazy && b.kind != EFFECT));
  if (b.is_trying || b.step >= CODE || !has_contents(value)) return;
  is_here && !(is_lazy && b.modules[module].has_left) ? b.modules[module].unfinished.append(at) : make_final(at);
}
// Code goes on to use the members of a top-level function, or to pass it on. "flag" is a hole until a run gets here.
static V part_use_function(V flag, V f, V module) {
  if (LIKELY(!is_prebuilding)) return UNTYPED(V, flag) = 0;
  auto& b = *prebuild;
  if (auto found = b.variables.find(f); found == b.variables.end()) add_variable(f, f, module, true);
  else if (!b.uses.containsIf([&](auto& use) { return use.at == f; })) note_variable(f, found->value, false);
  return 0;
}
// The value of a variable that may be hidden, or a hole.
static V part_reveal(V at) {
  if (LIKELY(!is_prebuilding) || UNTYPED(V, at) != HOLE) return UNTYPED(V, at);
  auto found = prebuild->variables.find(at);
  return found == prebuild->variables.end() ? HOLE : (note_variable(at, found->value, false), UNTYPED(V, at) = found->value.value);
}
static V part_noting_reveal(V at) {
  if (UNTYPED(V, at) == HOLE) note_start(at);
  return part_reveal(at);
}
// With the build's memory, a variable that has no value yet would have had one, unless it is withheld.
RARE void note_early_use(u32 at) {
  if (is_prebuilding) leave_step("reads", at);
  if (prebuild->built.contains(at + 1)) return;
  if (auto name = prebuild->expected.take(at).second) report_mismatch(name, "had another value");
}
static V part_at_run_time(V at) { return UNLIKELY(prebuild) ? (note_early_use(at), 0) : 0; }
static V part_checked_variable(V at) {
  V value = part_reveal(at);
  if (UNLIKELY(value == HOLE)) part_at_run_time(at);
  return value;
}
RARE V unset_variable(V at) { return is_prebuilding ? part_checked_variable(at) : (part_at_run_time(at), UNTYPED(V, at) = 0); }
static V part_variable(V at) { return LIKELY(UNTYPED(V, at) != HOLE) ? UNTYPED(V, at) : unset_variable(at); }
RARE void note_declaration(u32 at, u32 module, B is_lazy) {
  auto& b = *prebuild;
  V value = UNTYPED(V, R_P(at));
  if (is_prebuilding) {
    if (b.is_trying && b.unsteady.contains(at)) leave_step("differs", at);
    add_variable(at, value, module, is_lazy);
    if (b.lists_digests && !b.is_trying && module != NO_MODULE) {
      program.prebuilt = VERIFIES, dprintf(2, "digest %u %lu\n", at, digest_of(value, b.seen)), program.prebuilt = PREBUILDS;
    }
  } else if (auto [digest, name] = b.expected.get(at); name && digest != HOLE && digest != digest_of(value, b.seen)) report_mismatch(name, "had another value");
}
// Sets a variable that nothing else assigns. "owner" is twice its module, plus 1 if it is lazy.
static V part_declare(V at, V value, V owner) {
  part_store(at, value);
  return UNLIKELY(prebuild) ? (note_declaration(at, owner >> 1, owner & 1), 0) : 0;
}

static void prebuild_module(u32 n) {
  auto& b = *prebuild;
  if (b.step) leave_step("loads", n);
  if (std::exchange(b.modules[n].was_run, true)) return;
  PROGRESS(n).steps = 1;
  EACH_IMPORT(other, n) prebuild_module(other);
  b.modules[n].start = b.history.size();
  if (PROGRESS(n).steps = 2; *MODULE(n)) generated<V>(*MODULE(n));
  end_step(), finish_variables(n), b.modules[n].end = b.history.size();
}
// What is left of a module in a cycle may run before the others of that, and before what those import later. "counts" are of their variables.
static BitVector modules_seen_early(const WTF::Vector<u32>& counts) {
  auto& b = *prebuild;
  auto cycles = find_cycles();
  // Of the modules of a cycle that have code: how many, and when the first has ended.
  WTF::Vector<std::pair<u32, u32>> code(cycles.size(), [](size_t) { return std::pair(0u, -1u); });
  for (u32 n = 1; n < cycles.size(); n++)
    if (auto& [count, end] = code[cycles[n]]; b.modules[n].has_code) count++, end = std::min(end, b.modules[n].end);
  WTF::Vector<u32> importers(cycles.size(), [](size_t) { return 0; });
  for (u32 n = 1; n < cycles.size(); n++) EACH_IMPORT(other, n) importers[other]++;
  WTF::Vector<std::pair<u32, u32>> order;
  for (u32 cycle = 1; cycle < cycles.size(); cycle++) if (code[cycle].first) order.append({ code[cycle].second, cycle });
  // From a module outside of both, a cycle that ends later leads to no more than an earlier one has.
  std::ranges::sort(order);
  BitVector found, inside, outside;
  for (auto [end, cycle] : order) {
    inside.set(cycle);
    for (WTF::Vector<u32> work { cycle }; !work.isEmpty();) {
      u32 n = work.takeLast();
      // A run may enter the cycle elsewhere than the build.
      B is_later = cycles[n] != cycle;
      if (counts[n] && (is_later || !b.modules[n].has_code || code[cycle].first > 1)) found.set(n);
      EACH_IMPORT(other, n) {
        is_later |= cycles[other] == cycle;
        if (cycles[other] == cycle ? !inside.set(other) : (b.modules[other].start >= end || (is_later && importers[other] == 1)) && !outside.set(other)) work.append(other);
      }
    }
  }
  if (b.is_cautious) return found;
  for (u32 n : found) dprintf(2, "risk %u early 0\n", n);
  return {};
}
// A statement that is left may look at a variable that its module sets later, or throw. So that only gets its value once a run is past the statement.
// Returns those variables.
static WTF::Vector<u32> withhold_variables(void) {
  auto& b = *prebuild;
  for (auto& module : b.modules) module.pauses.removeAllMatching([](auto& pause) { return pause.step && UNTYPED(V, R_P(pause.step)) == boolean(true); });
  WTF::Vector<std::tuple<u32, u32, u32>> all;
  WTF::Vector<std::pair<u32, u32>> first;
  WTF::Vector<u32> counts(b.modules.size(), [](size_t) { return 0; });
  for (auto [at, module, progress] : b.declared) {
    auto variable = b.variables.get(at);
    auto& pauses = b.modules[module = module ?: variable.module].pauses;
    u32 before = std::ranges::partition_point(pauses, [&](auto& pause) { return progress ? pause.progress < progress : pause.time <= variable.time; }) - pauses.begin();
    if (before && b.lists_digests) dprintf(2, "built %u\n", at + 1);
    else if (before && b.variables.contains(at)) all.append({ module, before, at });
    else if (!b.lists_digests && variable.time) first.append({ module, at }), counts[module]++;
  }
  for (BitVector seen_early = modules_seen_early(counts); auto [module, at] : first)
    if (seen_early.get(module)) all.append({ (withheld_starts = b.modules.size()) + module, 0, at });
  if (all.isEmpty()) return {};
  std::ranges::sort(all);
  array_reserve(V_P(withheld_values = new_list(0)), all.size(), 8);
  WTF::Vector<u32> words(b.modules.size() + withheld_starts, [](size_t) { return 0; });
  for (u32 n = 0; n < all.size();) {
    u32 module = std::get<0>(all[n]);
    words[module] = words.size();
    // The end of the module is the last one.
    for (u32 pause = 0; pause <= (module < b.modules.size() ? b.modules[module].pauses.size() : 0); pause++, words.append(0))
      for (; n < all.size() && all[n] < std::tuple(module, pause + 1, 0u); n++) {
        V value = part_push(withheld_values, b.variables.get(std::get<2>(all[n])).value);
        words.appendList({ std::get<2>(all[n]), (u32)value, (u32)(value >> 32) });
      }
  }
  std::ranges::copy(words, withheld = (u32*)malloc(words.sizeInBytes()));
  for (u32& start : std::span(withheld, b.modules.size() + withheld_starts)) if (start) start = P_R((P)(withheld + start));
  return all.map([](auto& entry) { return std::get<2>(entry); });
}
// A module is finished if nothing is left of it or of its imports.
static void prune_modules(void) {
  auto& modules = prebuild->modules;
  for (u32 n = 1; n < modules.size(); n++) {
    if (modules[n].was_run && !modules[n].has_code) *MODULE(n) = 0;
    PROGRESS(n).steps = *MODULE(n) || (withheld_starts && withheld[withheld_starts + n]) ? 0 : ALL_STEPS;
  }
  for (B goes_on = true; std::exchange(goes_on, false);)
    for (u32 n = 1; n < modules.size(); n++)
      if (PROGRESS(n).steps) EACH_IMPORT(other, n) if (!PROGRESS(other).steps) PROGRESS(n).steps = 0, goes_on = true;
  // They move together, into the order of a walk from the importers down. Those come last. One that is finished is never read.
  WTF::Vector<u16> all;
  BitVector has_moved;
  P start = (P)MODULE(0);
  for (WTF::Vector<u32> work(modules.size(), [](size_t n) { return n; }); work.size();) {
    u32 n = work.takeLast(), first = work.size();
    if (PROGRESS(n).steps || has_moved.set(n)) continue;
    const u16 *from = (u16*)MODULE(n), *at = from + 2;
    ((u32*)R_P(parts.modules))[n] = P_R(start + 2 * all.size());
    all.append(std::span(from, at));
    for (u32 other; from = at, other = next_import(at);) if (!PROGRESS(other).steps) all.append(std::span(from, at)), work.append(other);
    do all.append(0); while (all.size() % 2);
    std::reverse(work.begin() + first, work.end());
  }
  std::ranges::copy(all, (u16*)start);
}
// The prelude calls the runtime through a table. Parts reach the outside through the prelude, the clock and the natives.
static void shut_out_world(void) {
  auto is_outside = [](std::string_view name) {
    // Until a timeout, which takes the engine, this only reads the limit of the stack.
    if (name == "host_stops_loop") return false;
    return name.starts_with("sys_") || name.starts_with("host_") || name.starts_with("native_") || name == "bytes_random" || name == "str_collate"
      || name == "assume_unset" || name == "dyn_may_evaluate" || name == "dyn_used_pages" || name == "dyn_buffer_pages" || name == "dyn_frames";
  };
  void** function = state.functions;
#define X(name, effects) if constexpr (function++; is_outside(#name)) function[-1] = (void*)+[] { leave_step(#name, 0); };
  RUNTIME_FUNCTIONS(X)
#undef X
  signal(SIGALRM, [](int) { leave_step("lasts", 0); });
}

// The output is a series of these, each with its bytes behind it. One without a size ends it.
struct Stretch { u32 address, size; };
static void write_stretch(const void* from, u64 size) {
  Stretch stretch { (u64)from, size };
  if (size) write_all(1, (P)&stretch, sizeof stretch), write_all(1, (P)from, size);
}
// The allocator reserves much more than it uses, at addresses that look like two small numbers. So does the sanitizer.
static B is_foreign_pointer(u64 word) {
  u8 page = 0;
  return word >> (ASAN_ENABLED ? 46 : 40) && !(word >> 48) && !mincore((P)(word & -getpagesize()), 1, &page) && (ASAN_ENABLED ? page & 1 : word >> 44 || (page & 1 && !(word & 7)));
}
// A word that has not changed may belong to this process, unless it is 0.
static void write_changes(std::span<u64> now, const WTF::Vector<u64>& before) {
  for (u64 from = 0, to; from < now.size(); from++) {
    if (now[from] == before[from]) continue;
    for (u64 at = to = from; at < now.size() && at < to + 64 && (!now[at] || now[at] != before[at]); at++) {
      if (now[at] != before[at]) to = at;
      // Pages and vectors only hold numbers, and the sanitizer's addresses are the same in each process.
      if ((u64)&now[at] - (u64)state.pages < sizeof state.pages + ASAN_ENABLED * sizeof state.first_storage) continue;
      if (is_foreign_pointer(now[at])) dprintf(2, "pointer %p\n", &now[at]);
    }
    write_stretch(&now[from], 8 * (to + 1 - from));
    from = to;
  }
}
[[noreturn]] RARE void run_prebuild(void) {
  auto words = [](void* from, void* to) { return std::span((u64*)from, ((P)to - (P)from + 7) / 8); };
  std::span<u64> areas[] = { words(KEPT(start, bss), KEPT(stop, bss)), words(KEPT(start, data), KEPT(stop, data)), words(state.free, std::end(state.first_storage)), words((P)LARGE_TABLES, (P)LARGE_TABLES + offsetof(LargeTables, card_ages)) };
  WTF::Vector<u64> before[] = { areas[0], areas[1], areas[2], areas[3] };
  auto next = [] { u32 word = 0; return fread_unlocked(&word, 4, 1, stdin) ? word : 0; };
  auto& b = *(prebuild = new Prebuild {});
  b.lists_digests = next(), b.is_cautious = next(), b.assumes_encapsulation = next();
  while (u32 at = next()) b.unsteady.add(at);
  while (u32 at = next()) b.declared.append({ at, next(), next() });
  WTF::Vector<u32> steps_of_shapes(next(), [&](size_t) { return next(); });
  B is_for_survey = next();
  WTF::Vector<u32> uses(next(), [&](size_t) { return next(); }), names_of_steps(next(), [&](size_t) { return next(); });
  b.modules.fill({}, next());
  pure_natives = new WTF::Vector<u32>(next(), [&](size_t) { return next(); });
  WTF::Vector<std::pair<u32, u32>> plan, stretches;
  for (auto* pairs : { &plan, &stretches, &b.statements, &b.edges }) while (u32 first = next()) pairs->append({ first, next() });
  while (u32 target = next()) {
    b.paths.appendList({ target, next(), next() });
    for (u32 keys = b.paths.last(); keys--;) b.paths.append(next());
  }
  while (u32 at = next()) b.unfollowed.append(at);
  // The variables of an executable that is not at a fixed address cannot be kept.
  if (!b.lists_digests && (CHECKING || (u64)areas[0].data() >= IMAGE)) _exit(0);
  b.shared = (Prebuild::Shared*)mmap(0, sizeof *b.shared, PROT_READ | PROT_WRITE, MAP_SHARED | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  b.is_final = (u8*)mmap(0, HEAP_END >> 5, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS | MAP_NORESERVE, -1, 0);
  if (b.shared == MAP_FAILED || b.is_final == MAP_FAILED) die("out of memory");
  advise(HEAP, HEAP_END, MADV_NOHUGEPAGE), madvise(b.is_final, HEAP_END >> 5, MADV_NOHUGEPAGE);
  if (stretches.size() && !b.lists_digests && !parts.lane) (zones = new Zones)->stretches = stretches;
  if (zones) zones->take_survey(is_for_survey, uses.span(), names_of_steps.span());
  // A step may have used a value before another showed that it changes.
  while (pid_t child = fork_process()) if (int status = await_child(child); status || !std::exchange(b.shared->starts_over, false)) _exit(!!status);

  b.guesses = plan.mutableSpan(), b.shared->unguessed = plan.size();
  is_prebuilding = true, b.must_fork = !zones || !zones->are_planned();
  dprintf(2, "start\n");
  shut_out_world();
  start_builtins();
  generated(program.set_globals);
  for (u64 n = 0; V start = dyn_start(n); n++) enter(V_P(start), 0, 0, nullptr, 0), end_step();
  finish_variables(0);
  for (auto [subject, then] : plan) if (subject < CODE) prebuild_module(subject);
  // The other steps only make values.
  if (!b.is_trying) drop_spare(), check_finals();
  if (b.lists_digests && !b.is_trying)
    for (auto& step : b.history) if (step.has_run && UNTYPED(V, R_P(step.at)) == boolean(true)) dprintf(2, "digest %u 0\n", step.at);
  if (!b.is_trying && b.lists_digests) withhold_variables();
  if (parts.lane) {
    if (b.is_trying || b.shared->starts_over) _exit(0);
    for (auto& step : b.history) if (step.has_run && UNTYPED(V, R_P(step.at)) == boolean(true)) dprintf(2, "built %u\n", step.at);
    for (u32 n = 1; n < b.modules.size(); n++) if (b.modules[n].was_run && !b.modules[n].has_code) dprintf(2, "built %u\n", n);
    for (auto [subject, at] : plan) if (subject >= CODE && !b.variables.contains(at)) dprintf(2, "digest %u %lu\n", at, (u64)HOLE);
    if (pid_t child = fork_process()) await_child(child), _exit(0);
    signal(SIGALRM, SIG_DFL), alarm(2 * MAX_STEP_SECONDS);
    b.is_trying = b.is_guessing = true, guess_lazy_steps();
  }
  for (auto [subject, then] : plan)
    if (b.guesses = b.guesses.subspan(1); subject >= CODE && !b.shared->starts_over && begin_step(subject, DECLARATION, 0)) {
      if (V result = generated<V>(subject); then && !*throwing) state.call = 1, generated<V>(then, 0ul, 0ul, result);
      end_step();
    }
  if (drop_spare(); b.is_trying || b.shared->starts_over || b.lists_digests) _exit(0);

  for (auto& [at, variable] : b.variables) {
    if (at != variable.value) STORED(R_P(at)) = variable.value;
    if (variable.is_shared) dprintf(2, "shared %u\n", at);
  }
  if (steps_of_shapes.size()) foresee_shapes(steps_of_shapes.span());
  auto unset = withhold_variables();
  prune_modules();
  forget_yarr();
  // Nothing on the desk is kept. A buffer of text in this heap would be at a fixed address.
  if (!latest_match.text && latest_match.piece.length) latest_match.piece = *(Sequence*)(latest_match.text = latest_subject());
  start_text(), state.cold_key = 0;
  memset(recent_handlers, 0, sizeof recent_handlers);
  has_finished = true, collect_all(), has_finished = false;
  if (zones && !zones->are_planned() && state.used_pages * PAGE > MIN_ZONED) zones->plan(), b.shared->starts_over = true, _exit(0);
  if (zones && zones->fills_more()) b.shared->starts_over = true, _exit(0);
  if (zones) zones->list_cells();
  purge();
  end_tracing();
  for (u32 at : unset) UNTYPED(V, R_P(at)) = HOLE;
  std::ranges::fill(partial, 0), std::ranges::fill(state.current, &no_page);
  // The file need not have the pages that only garbage has used.
  while (page_top > FIRST_PAGE + 1 && page_state[page_top - 1] == CLEAN) page_top--;
  u64 heap_size = page_top * PAGE - HEAP;
  end_of_common_cells = zones && zones->are_planned() ? std::min(zones->end_of_first(), HEAP + heap_size) : HEAP + heap_size;
  allocate_from(page_top = first_own_page = (page_top * PAGE + HUGE_PAGE - 1) / HUGE_PAGE * HUGE_PAGE / PAGE);
  is_prebuilding = false, pure_natives = nullptr;
  memcpy((P)IMAGE + program.shapes, (P)SHAPES, program.shapes_size), write_stretch((P)IMAGE, program.data_size);
  write_stretch((P)HEAP, (heap_size + SEGMENT - 1) & -SEGMENT);
  write_stretch((P)end_of_mapped_shapes(), (std::exchange(new_shape_bytes, 0) + MAX_SYSTEM_PAGE) & -MAX_SYSTEM_PAGE);
  write_stretch(NEW_SYMBOLS, symbol_bytes);
  write_changes(words((P)WIDE_UNITS, (P)CODE), WTF::Vector<u64>((CODE - WIDE_UNITS) / 8, [](size_t) { return 0; }));
  for (u32 n = 0; n < std::size(areas); n++) write_changes(areas[n], before[n]);
  _exit(0);
}

// What the build has kept is behind the notes.
static void start_from_build(void) {
  const u8 *from = notes + program.notes_size, *at = from;
#if ASAN_ENABLED
  // The variables are copied together with the gaps between them.
  if (program.prebuilt == PREBUILDS || program.prebuilt == RESTORES) {
    __asan_unpoison_memory_region(KEPT(start, bss), KEPT(stop, bss) - KEPT(start, bss));
    __asan_unpoison_memory_region(KEPT(start, data), KEPT(stop, data) - KEPT(start, data));
  }
#endif
  if (program.prebuilt == PREBUILDS) run_prebuild();
  if (program.prebuilt == VERIFIES)
    for (prebuild = new Prebuild {}; UNTYPED(u32, at); at += 13 + strlen((P)at + 12)) {
      if (!at[12]) prebuild->built.add(+UNTYPED(u32, at));
      else prebuild->expected.add(+UNTYPED(u32, at), std::pair { +UNTYPED(u64, at + 4), (P)at + 12 });
    }
  // The engine has its own way out.
  if (program.prebuilt == VERIFIES) (ASAN_ENABLED ? atexit : at_quick_exit)(verify_exit);
  if (program.prebuilt != RESTORES) return start_builtins();
  for (Stretch s; memcpy(&s, at, sizeof s), s.size; at += sizeof s + s.size) {
    if (R_P(s.address) == NEW_SYMBOLS && !provide_symbols((s.size + SEGMENT - 1) & -SEGMENT)) die("out of memory");
    memcpy(R_P(s.address), at + sizeof s, s.size);
  }
  advise((u64)from, (u64)at, MADV_DONTNEED);
  leave_gap();
  if (program.coverage) start_survey();
}
