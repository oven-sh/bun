"""The window of the Brotli decoder is not zeroed. What was there before decides nothing, and does not get out."""

import re
from functools import cache, partial

from z3 import And, BoolVal, Extract, If, Implies, Not, Or, UGE, UGT, ULE, ULT

from prover.ir.build import rust_module
from prover.ir.engine import Cut, Loop
from prover.ir.memory import SIZE_MAX
from prover.ir.safe import Clean, Handover, Spec
from prover.values import Value, formula

from .brotli_machine import ascending, wide
from .brotli_wrappers import REACH, effect_of_run

FILES = """decoder/ring_buffer decoder/commands decoder/commands/lanes decoder/commands/portable decoder/bit_reader
decoder/huffman decoder/mod decoder/context_map transform memory dictionary""".split()
OPAQUE = r"""highway/brotli_decoder.rs:(?!extend) (huffman|context_map|context|dictionary).rs:
drop_glue.*Codes array/mod.rs:(?!.*make_room)
bit_reader.rs:(?!take_|read$|read_flag|step<\((u32|bool)) mod.rs:(new|read|switch|current|take_if.*)$
commands.rs:(get|push|literal_.*|.*_of|bits_in|has_input|use_lanes|look_up|work_left|of|begin)$
lanes.rs:(decode|advance|word_at) partition_point :(sum|fold)< cache.rs: portable3run.*closure#[013]"""
# Where it takes more than the state of the ring to rule them out.
PANICS = ("output.append(", "input.split_at(", "buffered.split_at(", "dictionary.split_at(", "bits_for_256 = (")
DEAD = ("break None;", "return position;", "#[derive")
ITEMS = """
impl Decoder {
    pub fn prove_default() -> Self { Self::default() }
    pub fn prove_with_dictionary(it: &[u8]) -> Self { Self::with_dictionary(it).unwrap_or_default() }
    pub fn prove_set_parameter(&mut self, key: u32, value: u32) -> bool { self.set_parameter(key, value) }
}
""".replace("pub fn", "#[inline(never)] pub fn")
SLACK, SPOILT, ENDLESS, MAX_END = 64, 512, 1 << 62, (1 << 30) + (1 << 24) + 1024
# Below these are those at the limit of the ring.
STATES = "Stream Next Metadata Begin Uncompressed Header Commands Copy Dictionary - Over Done Failed".split()
TAGS = {name: 4 + it for it, name in enumerate(STATES)} | {"Err": -1, "None": -2, "Outer": -3}
RESUMES = {"Uncompressed": 0, "Commands": 1, "Copy": 2, "Dictionary": 3}
STATE = {"tag": (0, 8), "first": (8, 8), "second": (16, 8)}
NUMBER = {"is_err": (0, 1), "stop": (1, 1), "value": (8, 8)}
LENGTHS, LITERALS, DISTANCE = range(3)


def least(a, b):
    return If(ULE(a, b), a, b)


def is_in(start, at, stop):
    return And(ULE(start, at), ULT(at, stop))


def is_true(term):
    return Extract(0, 0, term) == 1


def is_failure(stop):
    """For `Result<(), Stop>`, too."""
    return UGE(Extract(7, 0, stop), -31)


def has_tag(v, names, or_at_limit=False):
    tags = [TAGS[it] for it in names.split()] + [RESUMES[it] for it in names.split() if or_at_limit]
    return Or([v.tag == it for it in tags])


def matters(position, limit, lap, unless=False):
    """The bytes of a ring that do."""
    return lambda at: Or(ULT(at, position), And(Not(unless), is_in(least(position + SPOILT, limit + SLACK), at, lap)))


def has_work(position, phase, unwritten, limit, end_of_block):
    has_literals = And(phase == LITERALS, ULE(position, limit))
    return And(ULE(phase, DISTANCE), If(unwritten == 0, ULT(position, least(limit, end_of_block)), has_literals))


def has_stopped(v, limit, lap, end_of_block):
    is_below, is_short = ULT(v.position, limit), ULT(v.second, 1 << 32)
    is_suspended = has_work(v.position, v.phase, v.unwritten, limit, end_of_block)
    return And(
        Implies(has_tag(v, "Err Outer"), Or(is_failure(v.first), is_suspended)),
        Implies(has_tag(v, "Copy"), ascending(1, v.first, least(v.reach, v.position + lap))),
        Implies(has_tag(v, "Copy Dictionary"), is_short),
        Implies(has_tag(v, "Copy Dictionary Over"), is_below),
        Implies(v.tag == RESUMES["Commands"], is_in(limit, v.position, limit + 40)),
    )


class Head(Loop):
    """Of a loop, if there is one."""

    def places(self, function):
        return list(super().places(function)) or Cut.places(self, function)


@cache
def module(arch, file=None, *edits, items=ITEMS):
    options = dict(crate="bun_brotli", source="src/brotli", not_inlined=[f"{it}.rs" for it in FILES])
    items = {"decoder/mod.rs": items, "streaming.rs": ""}
    return rust_module(arch, items, edits={file: dict(edits)} if edits else {}, **options)


class World:
    def __init__(self, module):
        self.module, self.specs, self.contracts = module, {}, {}
        specify_copies(self), specify_commands(self), specify_decoder(self)

    def fields(self, struct, start=0, **names):
        found = self.module.layout(struct)[2]
        return {a: (start + found[b][0], found[b][1]) for a, b in names.items()}

    def vec(self, prefix, start=0):
        return {prefix + name: (start + 8 * it, 8) for it, name in enumerate(["capacity", "bytes", "len"])}

    def cursor(self, start=0, **names):
        command = self.fields("commands::Cursor", start, it="command")["it"][0]
        own = self.fields("commands::Command", command, phase="phase", unwritten="unwritten_literals")
        return own | self.fields("commands::Cursor", start, **names)

    def ring(self, start=0):
        names = "size window_size position flushed full_at wrapped meta_block_end origin bytes lent".split()
        fields = self.fields("decoder::ring_buffer::RingBuffer", start, **dict(zip(names, names)))
        lent = fields["lent"][0]
        return fields | self.vec("", fields["bytes"][0]) | {"lent": (lent, 8), "start": (lent + 8, 8)}

    def specify(self, place, **description):
        functions = filter(lambda it: it.location, map(self.module.function, self.module.bodies))
        found = [it for it in functions if re.search(place + "$", f"{it.location[0]}:{it.source_name}")]
        assert found, place
        for index, it in enumerate(found):
            spec = self.specs[re.sub(r"\W+", "_", place) + str(index or "")] = Spec(it, **description)
            self.contracts[it.name] = spec.apply

    def trust(self, pattern, contract):
        found = [it for it in self.module.declared if re.search(pattern, it)]
        assert found, pattern
        self.contracts |= dict.fromkeys(found, contract)

    def kernel(self, name):
        options = dict(
            skipped="|".join(OPAQUE.split()),
            tables="BY_PERIOD|TRANSFORMS|alloc_|anon",
            panics=PANICS,
            may_loop=True,
            covers_lines=True,
            dead=DEAD,
        )
        options["may_be_stale"] = ("u128::from_le_bytes", "^= 32", "^= 5")
        return self.specs[name].kernel(name, self.contracts, **options)


def specify_copies(w):
    def copies(place, target, precondition, **more):
        def postcondition(old, new):
            start, stop = old[target], old[target] + old.length
            return {
                "fits": Implies(is_true(new.result), ascending(start, stop, old["bytes.1"])),
                "copied": new.clean("bytes.0", lambda at: And(is_true(new.result), is_in(start, at, stop))),
            }

        is_small = lambda v: {"small": And(ascending(v[target], v["bytes.1"], SIZE_MAX), ULT(v.length, SIZE_MAX))}
        writable = {"bytes.0": lambda v: (v[target], v[target] + v.length + 16)}
        both = lambda v: is_small(v) | precondition(v)
        w.specify(place, slices=writable, precondition=both, postcondition=postcondition, **more)

    def has_source(v):
        is_ahead = And(ascending(v.target, v.source, SIZE_MAX), ULE(v.length, v.distance))
        is_behind = And(v.source == v.target - v.distance, ULE(v.distance, v.target))
        is_read = lambda at: If(is_behind, ULT(at, v.target), is_in(v.source, at, v.source + v.length))
        return {"source": Or(is_behind, is_ahead), "clean": v.clean("bytes.0", is_read)}

    def has_period(v):
        is_behind = And(v["0"] == v["1"] - v.period, ULE(v.period, v["1"]))
        return {"source": is_behind, "clean": v.clean("bytes.0", lambda at: ULT(at, v["1"]))}

    def loops(old, now):
        def got_to(s, position, more):
            is_near = And(
                ascending(old()["1"], position, old()["1"] + old().length + more), ULE(position, old()["bytes.1"])
            )
            return {"near": is_near, "clean": now(s).clean("bytes.0", lambda at: ULT(at, position))}

        def has_pattern(s):
            return {"pattern": And(Not(formula(s.value("pattern").poison)), ULE(s["step"], 16))}

        def by_chunks(s):
            done, left = s.words("self", 2)
            return got_to(s, old()["1"] + done, 15) | {
                "left": And(ULE(left, 16), done + 16 * left == (old().length + 15) & -16)
            }

        return [
            Loop(
                "while at < end", lambda s: got_to(s, s["at"], 0) | {"periods": ULE(s["whole_periods"], 2 * SIZE_MAX)}
            ),
            Loop("while at < target + length", lambda s: got_to(s, s["at2"], 15) | has_pattern(s)),
            Loop("", by_chunks, within="spec_try_fold"),
        ]

    copies("ring_buffer.rs:repeat", "1", has_period, cuts=loops)
    copies("ring_buffer.rs:copy", "target", has_source)

    def uppercasing(old, now):
        def invariant(s):
            body, length = s.pointer(s["%body.0"]).offset, s["length34"]
            is_written = lambda at: Or(at == body, is_in(old().position, at, body + length))
            return {"at": Or(s["at"] == 0, ULT(s["at"], length)), "clean": now(s).clean("ring.0", is_written)}

        return [Loop("for _ in 0..self.uppercased", invariant)]

    w.specify(
        "commands.rs:write_word",
        records={"return": NUMBER},
        slices={"ring.0": lambda v: (v.position, v.position + SLACK)},
        changes=tuple(NUMBER),
        precondition=lambda v: {"small": ULT(v.position, SIZE_MAX)},
        postcondition=lambda old, new: {
            "length": If(new.is_err == 0, ULT(new.value, 40), is_failure(new.stop)),
            "clean": new.clean("ring.0", lambda at: And(new.is_err == 0, ULT(at - old.position, new.value))),
        },
        cuts=uppercasing,
    )


def specify_commands(w):
    names = dict(reach="max_backward_distance", limit="ring_limit", lap="last_lap", end_of_block="meta_block_end")
    tables, cursor = w.fields("commands::Tables", **names), w.cursor(position="position")

    def uses_ring(place, ring, first, last, precondition, postcondition, has_failed, loops, records, **more):
        """`first`, `last` and the first item for each loop return the position."""
        is_clean = lambda v, position, *unless: {
            "clean": v.clean(f"{ring}.0", matters(position, v.limit, v.lap, *unless))
        }
        needed = lambda v: SLACK + If(v.lap == 0, v.limit, v.lap)

        def before(v):
            has_gap = And(ascending(SPOILT, v.reach, v.reach + SPOILT, v.lap), ULE(v.limit, v.lap))
            return (
                {
                    "tables": And(
                        v.reach == REACH, ULT(v.limit, 1 << 31), ULT(v.lap, 1 << 31), Or(v.lap == 0, has_gap)
                    ),
                    "ring": (
                        ULE(v["out.1"], v.limit) if ring == "out" else ascending(needed(v), v[f"{ring}.1"], SIZE_MAX)
                    ),
                }
                | precondition(v)
                | is_clean(v, first(v))
            )

        def after(old, new):
            moves = {"forward": ascending(first(old), last(old, new), old.limit + SLACK)}
            return moves | postcondition(old, new) | is_clean(new, last(old, new), has_failed(new))

        def cuts(old, now):
            def invariant(position, holds, s):
                v, it = now(s), position(s)
                return {"forward": ULE(first(old()), it)} | holds(s, v, it) | is_clean(v, it)

            return [Head(at, partial(invariant, *it)) for at, it in loops.items()]

        changes = tuple(name for it in records.values() for name in it)
        more = dict(changes=changes, slices={f"{ring}.0": lambda v: (0, v[f"{ring}.1"])}, cuts=cuts) | more
        w.specify(place, records=records | {"tables": tables}, precondition=before, postcondition=after, **more)

    def run_machine(s, call, values):
        unfinished, machine, progress, window, len_, limits, only_literals = values
        at = w.fields("brotli_decoder::Progress", it="position")["it"][0]
        place, pointer = s.point(s.moved(s.pointer(progress.term), at)), s.pointer(window.term)
        s.pass_on(call.operands[0], unfinished), s.lend(machine, True)
        s.pass_on(call.operands[2], progress, range(at, at + 8))
        s.give_away(numbers := s.load(place, 8, 8) + s.load(limits, 24, 8) + len_ + only_literals, False)
        first, limit, lap, _, len_ = numbers[:40].lanes(8)
        ring_limit = s.words("tables", 8)[tables["limit"][0] // 8]
        was_spoilt, position, spoilt = (
            least(first + SPOILT, ring_limit + SLACK),
            s.fresh("position", 64),
            s.fresh("spoilt", 64),
        )
        needs = {
            "within": And(ascending(first, len_, SIZE_MAX), ULE(first, was_spoilt)),
            "gap": Or(lap == 0, ascending(REACH, REACH + SPOILT, lap)),
            "clean": Clean(s, window.term, matters(first, ring_limit, lap)),
        }
        s.run.require_all(s, "precondition of run", lambda _: needs)
        constants, is_unfinished = {"SLACK": SLACK, "SPOILT": SPOILT}, s.load(unfinished, 1, 1).term > 0
        s.assume(ULE(was_spoilt, spoilt))
        s.assume(
            effect_of_run(
                constants, first, position, len_, was_spoilt, spoilt, limit, is_true(only_literals.term), is_unfinished
            )
        )
        pointer.part.fill(s, pointer.offset + first, spoilt - first, lambda _: BoolVal(False))
        pointer.part.fill(s, pointer.offset + first, position - first, lambda _: BoolVal(True))
        s.store(place, Value.of(position), 8)

    def begin(s, call, values):
        at = w.fields("brotli_decoder::MetaBlock", it="max_backward_distance")["it"][0]
        s.require("the reach is right", s.words(values[1].term, at // 8 + 1)[-1] == REACH)
        return s.run.skip(s, call, values)

    w.contracts["asm run"] = lambda s, call, values: s.unknown(call.type)
    w.trust("7Machine3run", run_machine), w.trust("7Machine5begin", begin)
    w.specify("commands.rs:select", records={"tables": tables}, precondition=lambda v: {"reach": v.reach == REACH})

    at_pointer, never = {"position": {"at": (0, 8)}}, lambda v: False
    offset = lambda s, name: [s.pointer(it).offset for it in s.lanes(name, 8)]
    in_lanes = (lambda s: s.words("position", 1)[0], lambda s, v, it: {"within": ULE(it, v["out.1"])})
    uses_ring(
        "lanes.rs:read<.*",
        "out",
        lambda v: v.at,
        lambda old, new: new.at,
        lambda v: {"within": ULE(v.at, v["out.1"])},
        lambda old, new: {"within": ULE(new.at, new["out.1"])},
        never,
        dict.fromkeys(
            ["while out.len()", "for (lane, st", "for (literals, st", "for (group, &st", "while *bit <"], in_lanes
        ),
        at_pointer,
    )
    uses_ring(
        "commands.rs:read_few_literals",
        "ring",
        lambda v: v.at,
        lambda old, new: new.at,
        lambda v: {"end": And(ULE(v.end, v.limit), ULE(v.at, v.limit))},
        lambda old, new: {
            "end": If(new.result == 0, new.at == new.end, Or(is_failure(new.result), ULT(new.at, new.end)))
        },
        never,
        {"for slot in ring": (in_lanes[0], lambda s, v, it: {"slot": And(offset(s, "iter")[0] == it, ULE(it, v.end))})},
        at_pointer,
    )

    def has_slot(s, v, it):
        return {"slot": And(offset(s, "rest")[0] == it + 1, ULT(it, wide(s["read_literals.end"])))}

    in_literals = {"let Some(literal) = read(true)": (lambda s: offset(s, "first")[0], has_slot)}
    half = lambda v, index: wide(v.values["1"].lanes(4)[index])
    below_end = lambda s, v, it: {"end": ULE(it, v.end)}
    is_range = lambda v, start, end: {"range": ascending(2, start, end, v.limit)}
    uses_ring(
        "portable.rs:read_many_literals",
        "ring",
        lambda v: half(v, 0),
        lambda old, new: new.result,
        lambda v: is_range(v, half(v, 0), half(v, 1)),
        lambda old, new: {"end": ULE(new.result, old.limit)},
        never,
        in_literals if w.module.target == "x64" else {},
        {},
        options={"dead": DEAD if w.module.target == "x64" else [""]},
    )
    uses_ring(
        "commands.rs:read_many_literals",
        "ring",
        lambda v: v["0"],
        lambda old, new: If(new.is_err == 0, new.value, old["0"]),
        lambda v: is_range(v, v["0"], v.end),
        lambda old, new: {"end": Or(new.is_err != 0, ULE(new.value, old.limit))},
        lambda v: And(v.is_err != 0, is_failure(v.stop)),
        dict.fromkeys(
            ["if ready.uses_l", "let paid =", "let Some(machine) = &mut r"], (lambda s: s["start"], below_end)
        ),
        {"return": NUMBER},
    )

    def decodes(place, precondition, goes_on, loops={}, ring="ring", of="cursor", **more):
        def postcondition(old, new):
            is_err = has_tag(new, "Err Outer" if "fast" in place else "Err")
            is_whole = And(ULE(new.phase, DISTANCE), Or(new.unwritten == 0, new.phase == LITERALS))
            return {
                "command": Or(
                    of == "self", And(is_whole, Implies(has_tag(new, "Copy Dictionary"), new.unwritten == 0))
                ),
                "not for want of input": Implies(And(of == "self", is_err), is_failure(new.first)),
                "outcome": Or(is_err, has_tag(new, "None Copy Dictionary Over"), new.tag == RESUMES["Commands"]),
                "goes on": Implies(has_tag(new, "None"), And(*goes_on(new).values())),
                "stops": Implies(Not(has_tag(new, "None")), has_stopped(new, new.limit, new.lap, new.end_of_block)),
            }

        position, has_failed = lambda *v: v[-1].position, lambda v: And(has_tag(v, "Err Outer"), is_failure(v.first))
        uses_ring(
            place,
            ring,
            position,
            position,
            precondition,
            postcondition,
            has_failed,
            loops,
            {"return": STATE, of: cursor},
            **more,
        )

    def is_clear(v, position=None):
        position = v.position if position is None else position
        return {"clear": And(v.phase == LENGTHS, v.unwritten == 0, ULT(position, least(v.limit, v.end_of_block)))}

    def can_go_on(v):
        return {"work": has_work(v.position, v.phase, v.unwritten, v.limit, v.end_of_block)}

    def carefully(phases, may_end):
        def holds(s, v, position):
            start, command = w.fields("commands::Cursor", it="command")["it"][0], s.value("run_carefully.command")
            phase, unwritten = (command[at - start : at - start + size].term for at, size in w.cursor().values())
            end = v.limit if may_end else v.end_of_block
            return {
                "phase": Or([phase == it for it in phases]),
                "work": has_work(position, phase, unwritten, v.limit, end),
            }

        return lambda s: s["run_carefully.position"], holds

    either = lambda s, v, _: {"either": And(*can_go_on(v).values(), Or(s["is_fast"] == 0, *is_clear(v).values()))}
    steps = ["let Some(ring) = wh", "let (insert_end, co", "let (target, length) =", "let back = dist"]
    in_cursor = lambda s: s.words("cursor", 10)[cursor["position"][0] // 8]
    decodes(
        "commands.rs:copy",
        lambda v: {"room": And(ULT(v.position, v.limit), ULT(v.length, 1 << 32))},
        lambda v: {"clear": ULT(v.position, least(v.limit, v.end_of_block))},
        of="self",
        changes=(*STATE, "position"),
    )
    decodes(
        "commands.rs:run_fast_in_block",
        is_clear,
        can_go_on,
        {"progress.position = cu": (in_cursor, lambda s, v, _: is_clear(v))},
    )
    decodes(
        "portable.rs:run<.*",
        lambda v: is_clear(v) | {"context": Or("128" not in v.name, UGE(v.position, 2))},
        can_go_on,
        (
            in_literals | dict.fromkeys(steps, (lambda s: wide(s["position"]), lambda s, v, it: is_clear(v, it)))
            if w.module.target == "x64"
            else {}
        ),
        "whole_ring",
    )
    decodes(
        "commands.rs:run_carefully",
        can_go_on,
        is_clear,
        {
            "= &mut cursor.blocks;": carefully([LENGTHS, LITERALS, DISTANCE], False),
            "if command.phase == Phase::Lit": carefully([LITERALS, DISTANCE], False),
            "while command.unw": carefully([LITERALS], True),
            "let (distance, is_repeat) = if": carefully([DISTANCE], False),
            "let (back, length) =": carefully([LENGTHS], False),
            "if min_commands > 1": carefully([LENGTHS], False),
        },
    )
    decodes("commands.rs:run", can_go_on, lambda v: {"never": False}, {"let stopped = if is_f": (in_cursor, either)})


class Ring:
    """What the methods of the same names compute."""

    def __init__(self, v):
        self.is_lent, self.is_final, self.lap = v.lent == 1, UGE(v.size, v.window_size), v.size + SPOILT
        self.end, self.last_lap = least(v.full_at, self.lap), If(v.wrapped == 0, 0, self.lap)
        self.limit = least(self.end, If(ULE(v.origin + SLACK, v.len), v.len - (v.origin + SLACK), 0))
        self.is_flushed = Or(self.is_lent, least(v.position, v.full_at) == v.flushed)
        self.matters = partial(matters, v.origin + v.position, self.end, self.last_lap)


def is_ring(v):
    r, is_whole = Ring(v), And(v.size == v.window_size, v.size != 0)
    own = {
        "origin": v.origin == 0,
        "size": And(ULE(v.size, v.window_size), Or(v.size != 0, v.meta_block_end == 0)),
        "capacity": Or(v.size == 0, UGE(v.capacity, If(is_whole, r.lap, v.size) + SLACK)),
        "full": If(
            is_whole,
            And(v.flushed != v.full_at, ULE(v.full_at, 3 << 30)),
            And(v.full_at == v.size, ULE(v.meta_block_end, v.size)),
        ),
        "flushed": And(v.full_at - v.size <= v.flushed, v.flushed <= least(v.position, v.full_at)),
        "wrapped": If(v.wrapped == 0, v.flushed >= 0, And(is_whole, UGE(v.len, r.lap + SLACK))),
        "overshoot": ULT(v.position, r.end + 40),
    }
    return {
        "types": And(ULE(v.lent, 1), ULE(v.wrapped, 1), ULE(v.window_size, 1 << 30)),
        "written": And(
            ascending(v.origin, v.origin + v.position, v.len, v.capacity, SIZE_MAX), ULT(v.position, 1 << 40)
        ),
        "block": And(ULE(v.meta_block_end, MAX_END), Or(v.meta_block_end != 0, v.position == 0)),
        "lent": Implies(
            r.is_lent, And(v.size == ENDLESS, v.full_at == ENDLESS, v.wrapped == 0, ULE(v.start, v.origin))
        ),
        "start": Implies(r.is_lent, Or(v.start == v.origin, UGE(v.position, 1 << 30))),
    } | {name: Or(r.is_lent, it) for name, it in own.items()}


def is_decoder(v):
    r, in_ = Ring(v), partial(has_tag, v)
    pending = If(in_("Commands", True), wide(v.unwritten), If(in_("Copy Dictionary", True), v.second, 0))
    end, is_at_limit = v.position + pending + v.remaining, ULT(v.tag, len(RESUMES))
    has_room = If(r.is_final, ULT(v.position, r.end), ULE(v.position, v.size))
    return is_ring(v) | {
        "state": And(ULT(v.tag, TAGS["Failed"]), Not(in_("-"))),
        "window": If(
            in_("Stream"),
            And(v.meta_block_end == 0, Or(r.is_lent, v.size == 0)),
            And(UGE(v.window_size, 1024), v.reach + 16 == v.window_size),
        ),
        "remaining": And(-(1 << 41) < v.remaining, v.remaining <= MAX_END),
        "announced": Implies(in_("Begin Header"), ascending(1, v.remaining, 1 << 24)),
        "bytes left": Implies(Or(in_("Metadata"), in_("Uncompressed", True)), v.remaining >= 0),
        "begun": Implies(
            in_("Uncompressed Commands Copy Dictionary", True), And(v.meta_block_end != 0, end <= v.meta_block_end)
        ),
        "room": Or(is_at_limit, in_("Stream Commands"), has_room),
        "to wrap": Implies(v.tag == RESUMES["Uncompressed"], And(r.is_final, Not(r.is_lent))),
        "work": Implies(in_("Commands"), has_work(v.position, v.phase, v.unwritten, r.limit, If(end < 0, 0, end))),
        "slack": Implies(in_("Commands"), ULE(v.origin + SLACK, v.len)),
        "command": And(
            ULE(v.phase, DISTANCE), Or(v.unwritten == 0, And(v.phase == LITERALS, Not(in_("Copy Dictionary", True))))
        ),
        "length": Implies(in_("Copy Dictionary", True), ULT(v.second, 1 << 32)),
        "distance": Implies(in_("Copy", True), ascending(1, v.first, least(v.reach, v.position + r.last_lap))),
        "copy": Implies(in_("Copy"), ULE(v.position, r.limit)),
        "32 bits": Or(Not(r.is_lent), ULE(v.len - v.origin, MAX_END + 1 + SLACK), And(is_at_limit, v.remaining < 0)),
    }


def is_dead(v):
    return Or(has_tag(v, "Failed"), And(has_tag(v, "Done"), Ring(v).is_flushed))


def specify_decoder(w):
    def allocate(s, size, is_clean):
        s.assume(Or(fails := s.fresh("fails", 1) == 1, ULE(size, SIZE_MAX)))
        return Value.of(If(fails, 0, s.new_window(is_clean).term))

    def reallocate(s, call, values):
        is_clean = s.is_clean(values[0].term)
        return allocate(s, values[3].term, lambda at: And(ULT(at, values[1].term), is_clean(at)))

    w.trust("___rust_alloc$", lambda s, call, values: allocate(s, values[0].term, lambda at: BoolVal(False)))
    w.trust("___rust_realloc", reallocate), w.trust("___rust_dealloc", lambda *_: None)
    w.trust("do_reserve_and_handle", lambda s, *_: s.fail("there is room"))
    for it in ("extend", "grow", "extend_unzeroed", "decompress"):
        w.contracts[f"asm {it}"] = lambda *_: None

    is_vec = lambda v, it="": {
        f"{it}vec": ascending(v[f"{it}len"], v[f"{it}capacity"], SIZE_MAX),
        f"{it}clean": v.clean(f"{it}bytes", lambda at: ULT(at, v[f"{it}len"])),
    }
    w.specify(
        "memory.rs:try_reserve_total<u8>",
        records={"vec": w.vec("own ")},
        owners=("own bytes",),
        changes=("own bytes", "own capacity"),
        precondition=partial(is_vec, it="own "),
        postcondition=lambda old, new: is_vec(new, "own ")
        | {"room": UGE(new["own capacity"], If(is_true(new.result), old["own capacity"], old.capacity))},
    )
    w.specify(
        "raw_vec/mod.rs:try_reserve<.*",
        records={"self": {a: b for a, b in w.vec("").items() if a != "len"}},
        owners=("bytes",),
        changes=("bytes", "capacity"),
        precondition=lambda v: is_vec(v) | {"of bytes": And(v["elem_layout.0"] == 1, v["elem_layout.1"] == 1)},
        postcondition=lambda old, new: is_vec(new),
    )
    w.specify(
        "ring_buffer.rs:make_room",
        records={"self": w.ring()},
        owners=("bytes",),
        changes=tuple(w.vec("")),
        precondition=lambda v: is_ring(v)
        | {"within": Implies(v.lent == 1, ULE(v.position, v.meta_block_end)), "wanted": ULE(v.wanted, 1 << 32)}
        | {"clean": v.clean("bytes", Ring(v).matters())},
        postcondition=lambda old, new: {
            "vec": And(ascending(new.origin + new.position, new.len, new.capacity, SIZE_MAX), ULE(new.len, old.len)),
            "kept": Or(new.lent == 1, And(new.len == old.len, new.capacity == old.capacity)),
            "room": If(
                new.result == 0,
                Or(new.lent == 0, UGT(new.capacity, new.origin + new.position + SLACK)),
                is_failure(new.result),
            ),
            "clean": new.clean("bytes", Ring(new).matters()),
        },
        cuts=lambda *_: [
            Cut("let moved = ["),
            Loop("while self.start", lambda s: {"index": ULE(*s.words("self", 2))}, within="try_fold"),
        ],
    )

    at = w.fields("decoder::Decoder", state="state", ring="ring", cursor="cursor")
    decoder = w.fields("decoder::Decoder", reach="max_backward_distance", remaining="remaining")
    decoder |= (
        {a: (at["state"][0] + b, c) for a, (b, c) in STATE.items()}
        | w.ring(at["ring"][0])
        | w.cursor(at["cursor"][0], at="position")
    )

    def is_sound(v, was_dead, has_failed=False):
        facts = {name: Or(was_dead, has_failed, it) for name, it in is_decoder(v).items()}
        is_needed = Ring(v).matters(has_failed)
        return facts | {
            "vec": is_vec(v)["vec"],
            "dead": Implies(was_dead, Or(has_failed, is_dead(v))),
            "clean": v.clean("bytes", lambda at: And(Not(was_dead), is_needed(at))),
        }

    def method(place, precondition, postcondition, records={}, kept=(), of="self", **more):
        records = records | {of: decoder}
        names = [name for it in records.values() for name in it]
        w.specify(
            place,
            records=records,
            owners=tuple(it for it in names if it.endswith("bytes")),
            changes=tuple(it for it in names if it not in kept),
            precondition=precondition,
            postcondition=postcondition,
            **more,
        )

    def has_decoded(old, new):
        is_err = new["next tag"] == TAGS["Err"]
        new.values |= {it: Value.of(If(is_err, new[it], new[f"next {it}"])) for it in STATE}
        return is_sound(new, False, And(is_err, is_failure(new["next first"]))) | {"more": Not(has_tag(new, "Done"))}

    method(
        "commands.rs:decode_commands",
        lambda v: {"called for": has_tag(v, "Commands")} | is_sound(v, False),
        has_decoded,
        {"return": {f"next {a}": b for a, b in STATE.items()}},
        decoder.keys() - {"bytes", "position", "remaining", "phase", "unwritten", "at"},
        definitions=lambda v: {"reach": v.reach == REACH},
    )
    before, kept = lambda v: is_sound(v, is_dead(v)), ("lent", "start")
    is_done = lambda v: And(has_tag(v, "Done"), is_dead(v))
    cases = lambda now: lambda s: [now(s).tag == it for it in range(TAGS["Failed"] + 1) if it != TAGS["-"]]
    for name in ("run_on", "run"):
        method(
            f"decoder/mod.rs:{name}",
            before,
            lambda old, new: is_sound(new, is_dead(old), is_failure(new.result))
            | {
                "done": Or(new.result != 0, is_done(new)),
                "failed": Implies(has_tag(new, "Failed"), is_failure(new.result)),
            },
            kept=kept,
            cuts=lambda old, now: [
                Head("match self.state", lambda s: is_sound(now(s), is_dead(old())), cases=cases(now))
            ],
        )
    method(
        "decoder/mod.rs:decompress",
        before,
        lambda old, new: is_sound(new, is_dead(old), has_tag(new, "Failed"))
        | {"done": Or(new.result != 0, is_done(new)), "failed": is_true(new.result) == has_tag(new, "Failed")},
        kept=kept,
    )
    decompress = w.specs["decoder_mod_rs_decompress"]

    def fill(s, call, values):
        """All that a cursor counts as filled was written."""
        start, size, filled = s.words(values[3].term, 3)
        result = decompress.apply(s, call, values[:2] + [s.unknown(it.type) for it in call.operands[2:]])
        s.assume(ascending(filled, more := s.fresh("filled", 64), size))
        s.store(s.point(s.moved(s.pointer(values[3].term), 16)), Value.of(more), 8)
        s.set_bytes(Value.of(start + filled), Value.zero(1), Value.of(more - filled))
        return result

    w.contracts[decompress.function.name] = fill
    is_idle = lambda v: before(v) | {"given back": Or(is_dead(v), v.lent == 0)}
    with_output = lambda *v: is_idle(v[-1]) | is_vec(v[-1], "out ")
    owners = lambda now: lambda s: {it: now(s).places[it] for it in ("bytes", "out bytes")}
    began = lambda old, now: [Handover("let announced =", lambda s: with_output(now(s)), owners=owners(now))]
    method("decoder/mod.rs:decompress_whole", with_output, with_output, {"out": w.vec("out ")})
    method("decoder/mod.rs:decompress_appending", with_output, with_output, {"out": w.vec("out ")}, cuts=began)
    with_spare = lambda *v: is_idle(v[-1]) | {"spare": is_vec(v[-1], "spare ")["spare vec"]}
    spare = w.vec("spare ", w.fields("decoder::SpareTables", it="window")["it"][0])
    method("decoder/mod.rs:swap_tables", with_spare, with_spare, {"spare": spare})
    method("decoder/mod.rs:(prove_set_parameter|has_more_output)", is_idle, lambda old, new: is_idle(new))
    method("decoder/mod.rs:prove_default", lambda v: {}, lambda old, new: is_idle(new), of="return")
    method(
        "decoder/mod.rs:prove_with_dictionary",
        lambda v: {},
        lambda old, new: is_idle(new),
        of="return",
        options={"skipped": "memory.rs|:append_el|drop_glue.*Codes"},
    )


def functions():
    for arch in ("x64", "arm64"):
        w = World(module(arch))
        yield from ((f"{name}/{arch}", partial(w.kernel, name)) for name in w.specs)
