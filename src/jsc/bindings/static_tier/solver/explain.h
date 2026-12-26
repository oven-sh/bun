// clang-format off
// For BUN_STATIC_EXPLAIN=<file>: how much is proven, and the first cause of each unknown. A line is "cause, number, parent, text", or
// "get", "set" or "call" with a function, an instruction, its count, whether it is proven, and a cause.

string name_of(const Body& body) { return body.part->text(body.head->name) + "#" + std::to_string(body.head->id); }
string text_of_site(u32 at) {
  if (!at) return "the start";
  const Instance& in = instance_at(at);
  const Body& body = bodies[in.body];
  const Op& op = body.ops[at - in.first_site];
  string text = name_of(body) + ":" + std::to_string((i32)op.index) + (op.what == Do::invoke ? *names[op.x].text + "()" : "");
  for (Operand a : body.operands_of(op) | std::views::take(2))
    text += a.place == STATIC ? " " + name_of(bodies[a.n]) : a.place == BUILTIN || (a.place == TEXT && a.n >= FIRST_NAME) ? " " + *names[a.n].text : "";
  return std::ranges::replace_if(text, [](u8 c) { return c < ' '; }, ' '), text;
}
string text_of(Value v) {
  const Object& o = object(v);
  return !v ? "" : o.body ? "function " + name_of(bodies[o.body - 1]) : o.is_builtin ? names[builtins[o.name].name].text->substr(1) : "kind " + std::to_string(kind_of(v)) + " of " + text_of_site(o.site);
}
void explain(FILE* out) {
  List<B> is_told(causes.size);
  auto tell = [&](u32 n) {
    for (; n && !is_told[n]; is_told[n] = true, n = causes[n].parent)
      fprintf(out, "cause\t%u\t%u\t%s\t%s\t%s\n", n, causes[n].parent, causes[n].what, text_of(causes[n].object).c_str(), text_of_site(causes[n].site).c_str());
  };
  for (const Body& body : bodies)
    for (const Op& op : body.ops) {
      B is_call = op.what == Do::call || op.what == Do::invoke || op.what == Do::construct;
      if (body.heat && op.heat && (op.what == Do::object || op.what == Do::array || op.what == Do::closure || op.what == Do::instance)) {
        Known made = fact_at(body, op.index).result;
        fprintf(out, "make\t%s\t%u\t%u\t%s\t%u\n", name_of(body).c_str(), op.index, body.traces[op.index].heat, !made.may ? "never" : made.is_tracked ? "known" : "unknown", made.why), tell(made.why);
      }
      if (body.traces.empty() || !(is_call || op.what == Do::get || op.what == Do::set) || (!body.traces[op.index].heat && !program.wants_all)) continue;
      Operand first = body.operands_of(op)[0];
      if (is_call && (first.place == STATIC || first.place == BUILTIN)) continue;
      Fact fact = fact_at(body, op.index);
      Known known;
      for (u32 n = body.instances; n; n = instances[n].next) note(known, solved(instances[n], first));
      const char* verdict = !known.may || !fact.is_reached ? "never" : fact.slot ? "slot" : fact.callees.is_known ? "known" : known.kind != MIXED ? "kind" : "unknown";
      fprintf(out, "%s\t%s\t%u\t%u\t%s\t%u\n", is_call ? "call" : op.what == Do::get ? "get" : "set", name_of(body).c_str(), op.index, body.traces[op.index].heat, verdict, known.why);
      tell(known.why);
    }
  fprintf(out, "unreached\t%zu\t%zu\n", std::ranges::count(bodies, 0u, &Body::instances), bodies.size());
  fclose(out);
}
