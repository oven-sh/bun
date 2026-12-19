// clang-format off
// A small function that only hands values around has an instance for each caller, so that their values stay apart. The program's size bounds those.

enum { RETURNS_OPERAND = 1, RETURNS_STATE = 2, CALLS_OPERAND = 4, USES_RECEIVER = 8 };
const u32 MAX_DEPTH = limit_of(4), MAX_WEIGHT = 100, MAX_SPENT = limit_of(4000);
int64_t budget = 0;

void judge(Body& body, List<u8>& marks) {
  enum { IS_RETURNED = 1, IS_CALLED = 2 };
  marks.assign(body.locals, 0), marks[RESULT] = IS_RETURNED;
  u8 generality = body.uses(THIS) && !(body.flags & IS_CLASS) ? USES_RECEIVER : 0;
  auto mark = [&](span<const Operand> all, u8 how) { for (Operand a : all) if (a.place == LOCAL && a.mask & OBJECTS) marks[a.n] |= how; };
  auto is_returned = [&](Operand a) { return a.place == LOCAL && marks[a.n] & IS_RETURNED; };
  for (u32 round = 0; round < 2; round++)
    for (const Op& op : body.ops | std::views::reverse) {
      auto all = body.operands_of(op);
      u8 how = op.to ? marks[op.to] : 0;
      switch (op.what) {
      case Do::closure: case Do::instance: generality |= how & IS_RETURNED ? RETURNS_STATE : 0; [[fallthrough]];
      case Do::flow: case Do::array: case Do::cell: case Do::await: case Do::next: mark(all, how); break;
      case Do::get: if (all[1].place != TEXT) mark(all.first(1), how); break;
      case Do::load: case Do::store: if (op.what == Do::store && is_returned(all[0])) mark(all.last(1), IS_RETURNED); break;
      case Do::define: case Do::set: case Do::spread: case Do::member: if (is_returned(all[0])) mark(all.last(1), IS_RETURNED); break;
      case Do::construct: generality |= how & IS_RETURNED && all[0].place != BUILTIN ? RETURNS_STATE : 0; [[fallthrough]];
      case Do::call: case Do::invoke: {
        u8 callee = all[0].place == STATIC ? earlier[all[0].n] : RETURNS_OPERAND;
        if (op.what != Do::invoke) mark(all.first(1), IS_CALLED);
        if (callee & RETURNS_OPERAND) mark(all.subspan(1), how);
        if (callee & CALLS_OPERAND) mark(all.subspan(2), IS_CALLED);
        if (how & IS_RETURNED) generality |= callee & RETURNS_STATE;
        if (all.size() > 2 && (is_returned(all[1]) || (all[0].place == BUILTIN && is_returned(all[2])))) mark(all.subspan(2), IS_RETURNED);
        break;
      }
      default: break;
      }
    }
  for (u32 n = REST; n < FIRST_PARAM + body.params; n++) generality |= (marks[n] & IS_RETURNED ? RETURNS_OPERAND : 0) | (marks[n] & IS_CALLED ? CALLS_OPERAND : 0);
  body.generality = generality;
}
List<u8> earlier;
void judge_all(void) {
  // A function comes after the one that it is in.
  for (Body& body : bodies | std::views::reverse) {
    body.weight += body.ops.size() + 4, budget += body.ops.size();
    if (body.parent) bodies[body.parent - 1].weight += body.weight;
  }
  earlier.resize(bodies.size());
  for (u32 round = 0; round < 3; round++) {
    in_parallel(program.parts.size(), [&](u32 n) {
      List<u8> marks;
      for (Body& body : span(&bodies[program.parts[n].first], program.parts[n].ids().size())) if (body.weight <= MAX_WEIGHT && !(body.flags & RUNS_ONCE)) judge(body, marks);
    });
    for (u32 n = 0; n < bodies.size(); n++) earlier[n] = bodies[n].generality;
  }
}
enum Purse { FOR_CALLERS, FOR_OBJECTS };
B affords(Body& body, u32 depth, Purse purse) {
  if (depth > MAX_DEPTH || budget < 0 || body.spent[purse] > (purse == FOR_OBJECTS ? 16 : depth > 1 ? 1 : 4) * MAX_SPENT) return false;
  return body.spent[purse] += body.weight, budget -= body.weight, true;
}
u32 instance_for(Value f, const Call& c) {
  Body& body = bodies[object(f).body - 1];
  u32 depth = std::max(c.depth, object(f).depth) + 1;
  B is_direct = c.operands && c.operands[-2].place != LOCAL;
  B is_wanted = !c.is_implied && body.generality & ~USES_RECEIVER && c.heat && (body.generality & (RETURNS_STATE | CALLS_OPERAND) || (is_direct && !c.depth));
  return (body.role == WRAPS && !c.depth && !c.is_implied) || (is_wanted && affords(body, depth, c.target.node ? FOR_OBJECTS : FOR_CALLERS)) ? instantiate(f, depth) : shared_instance(f);
}
u32 instance_for_receiver(Value f, Value receiver) {
  if (!object(f).body || !object(receiver).layout || object(receiver).prototype.node == just(prototypes[OBJECT]) || (program.has_profile && !bodies[object(f).body - 1].heat)) return 0;
  Body& body = bodies[object(f).body - 1];
  if (!(body.generality & USES_RECEIVER) || body.generality & CALLS_OPERAND) return 0;
  u32 &known = methods.at(f, receiver), depth = std::max(object(receiver).depth, object(f).depth) + 1;
  return known || !affords(body, depth, FOR_OBJECTS) ? known : known = instantiate(f, depth);
}
