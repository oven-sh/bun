"""Runs LLVM IR on terms from cut to cut, through all calls. Paths are merged where they meet."""

import heapq
import sys
from contextlib import suppress
from dataclasses import dataclass, field
from functools import lru_cache, reduce
from itertools import groupby, takewhile
from typing import Callable

import z3
from z3 import And, BitVec, Bool, Implies, Not, Or, ULT

from .. import engine, solve
from ..engine import NoProof, Stuck
from ..values import Value, formula, known, same, variable, variables
from .memory import Bytes, Cells, ForAll, Hostile, Partial, Pointer, Region, Unknown
from .parse import plain
from .semantics import POISON, UNDEF, cast, name_of, pieces, truth, wrapped
from .state import State

sys.setrecursionlimit(100_000)
UNROLLED_MAX, STEPS_MAX = 300, 8_000_000


@dataclass(eq=False)
class Cut:
    """In front of the code for the lines with the text `at`. Each condition may rely on those before it."""

    at: str
    invariant: Callable = lambda state: {}
    variant: Callable | None = None
    # Conditions of which one holds. What follows is run for each, up to the next cut.
    cases: Callable | None = None
    # Variables to forget in any case: the size of their cells, or ranges of offsets with that step.
    forget: dict = field(default_factory=dict)
    # Variables without poison.
    defined: tuple = ()
    # Those that may have some even if the kernel is tidy.
    loose: tuple = ()
    # To be proved from the invariant.
    lemmas: Callable = lambda state: {}
    # The start of the name of the function.
    within: str = ""
    # Returns new values for `state.ghosts`, as it goes on.
    note: Callable = lambda state: {}
    # Whether the cases stay apart until the path is back here, or the function returns.
    keeps_cases: bool = False
    # Or until it gets here.
    joins_cases: bool = False
    # Whether new variables get the same names in all cases, so that the next cut sees what they have in common.
    shares_names: bool = False

    def places(self, function):
        code = [(label, at, it) for label in function.order for at, it in enumerate(function.blocks[label])]
        return [(label, at) for label, at, it in code if self.at in source(function, it) and it.opcode != "phi"][:1]


class Loops(Cut):
    """At the start of each turn of the loops that start there."""

    def places(self, function):
        for label in function.order:
            lines = filter(None, (source(function, it) for it in function.blocks[label]))
            if label in function.loop_heads and self.at in next(lines, ""):
                yield label, sum(it.opcode == "phi" for it in function.blocks[label])


class Loop(Loops):
    """Only the first."""

    def places(self, function):
        return list(super().places(function))[:1]


@dataclass(eq=False)
class NthLoop(Loops):
    number: int = -1

    def places(self, function):
        return list(super().places(function))[self.number :][:1]


class OptimizedLoop(Cut):
    """All that have a variable with the name `at`. What changes from turn to turn must not have poison."""

    def places(self, function):
        heads = [it for it in function.loop_heads if (it, self.at) in function.variables]
        return [(label, sum(it.opcode == "phi" for it in function.blocks[label])) for label in heads]


class Return(Cut):
    """At the end of the functions that are declared there."""

    def places(self, function):
        if function.location and self.at in line_of(*function.location):
            yield from ((label, len(it) - 1) for label, it in function.blocks.items() if it[-1].opcode == "ret")


class Calling(Cut):
    """In front of the calls of functions with `at` in their symbols."""

    def places(self, function):
        code = ((label, at, it) for label, block in function.blocks.items() for at, it in enumerate(block))
        return [(label, at) for label, at, it in code if it.opcode == "call" and self.at in (name_of(it) or "")]


class Label(Cut):
    """In assembly."""

    def places(self, function):
        return [(self.at, 0)] * (self.at in function.blocks and not function.location)


class Note(Cut):
    """Only for ghosts and lemmas. The path goes on."""


@lru_cache(None)
def lines_of(file):
    return file.read_text().split("\n") if file.exists() else []


def line_of(file, line):
    return "".join(lines_of(file)[line - 1 : line]).strip()


def location(function, it, is_innermost=False):
    return function.module.location(it.metadata["dbg"], is_innermost) if "dbg" in it.metadata else None


def source(function, it):
    return line_of(*location(function, it)) if "dbg" in it.metadata else ""


@dataclass
class Kernel:
    name: str
    function: object
    parts: list
    # Calls `state.call()` and returns the precondition. One for each case.
    entries: list
    cuts: list
    postcondition: Callable
    # In which to look for functions.
    modules: list = ()
    # `function(state, instruction, arguments)` in place of a function, or of the assembly in `asm <function>`.
    contracts: dict = field(default_factory=dict)
    # `Block`s of machine code for the assembly in functions.
    assembly: dict = field(default_factory=dict)
    # Functions that return the parts of local variables that are not to be `Bytes`.
    variables: dict = field(default_factory=dict)
    # Regions in place of the globals with these in their names.
    globals: dict = field(default_factory=dict)
    # Parts of the names of tables whose contents do not matter.
    opaque: tuple = ()
    # Lines with code that cannot be reached.
    dead: tuple = ()
    # It is enough to reach some code of each line.
    covers_lines: bool = False
    # Those of the processor for which `has <feature>` has to hold where they are used.
    features: frozenset = frozenset()
    may_panic: bool = False
    # Lines at which it may panic all the same.
    panics: tuple = ()
    # `0 & it` is defined even if `it` is not initialized, from which no poison may be computed then.
    masks_hide: bool = False
    # At cuts, small variables have no poison unless they have not been set.
    is_tidy: bool = False
    # All but addresses are numbers.
    is_replay: bool = False
    # Whether divisions by numbers are put in terms of multiplication.
    names_quotients: bool = True
    lemmas: tuple = ()
    needs_congruence: bool = True


@dataclass(eq=False)
class Path:
    """Between two points at which paths fork or meet."""

    node: object
    facts: dict
    seen: set


class Node(engine.Node):
    def __init__(self, name, prefix, cut=None, order=()):
        super().__init__(name, cut, order)
        # `forgotten` has parts, and ranges of bytes by slot.
        self.prefix, self.forgotten, self.dropped = prefix, {}, set()

    def reset(self):
        super().reset()
        self.count = self.steps = 0


class Run(engine.Run):
    State = State

    def __init__(self, kernel):
        self.kernel, self.regions = kernel, list({it.region: None for it in kernel.parts})
        for name in "pointers addresses constants locals depths globals reads choices cuts names preconditions".split():
            setattr(self, name, {})
        self.nodes = {index: Node(f"entry{index}", f"e{index}") for index in range(len(kernel.entries))}
        self.queue, self.reached = [], set()
        self.notes = {}
        self.enter()
        for _ in self.explore():
            pass
        for cut in set(kernel.cuts) - self.reached:
            stuck = {f"{it.where}: {it.what}" for it in self.obligations if z3.is_false(it.goal)}
            raise NoProof(f"the cut `{cut.at}` is not reached. Paths end at {sorted(stuck)}")

    def place(self, state):
        places = filter(None, (location(it.function, it.instruction) for it in state.frames))
        files = groupby(places, lambda it: it[0].name)
        return " ".join(f"{name}:{'>'.join(str(it[1]) for it in lines)}" for name, lines in files) or "outside"

    def global_(self, state, name):
        module = state.frame.function.module
        if (module, name) not in self.globals:
            if given := [it for part, it in self.kernel.globals.items() if part in name]:
                [region] = given
            elif name in module.bodies:
                region = Region(name, Hostile(0, 0))
                region.function = module.function(name)
            else:
                is_here = lambda it: not it.definitions.get(f"@{name}", "external").startswith("external")
                initial, align, is_constant = next(filter(is_here, [module, *self.kernel.modules]), module).variable(
                    name
                )
                # All calls are taken for the first, which finds the function that the others go to at once.
                if not is_constant and "HighwayDispatch" not in name:
                    raise NoProof(f"nothing is known about `{name}`")
                part = Bytes(0, state.constant(initial), not is_constant)
                is_opaque = any(it in name for it in self.kernel.opaque) and Value(part.initial).poison is False
                region = Region(name, Hostile(0, part.stop) if is_opaque else part, align=align)
            self.globals[module, name] = region
        return self.globals[module, name]

    def entry_state(self, node, enter):
        state = self.State(self, node)
        for region in self.regions:
            state.renew(region)
            state.point(Pointer(region, 0, 0))
            state.assume(region.shape())
        state.memory = {it: it.initial for it in self.kernel.parts} | state.memory
        self.retract(node)
        conditions = enter(state)
        self.preconditions |= conditions
        self.assume_all(state, lambda _: conditions)
        for it in node.obligations:
            it.facts = state.facts
        node.entry_obligations, state.is_frozen = node.obligations, True
        return state

    def replace(self, function, label, index, instruction):
        function.blocks[label][index] = instruction
        for node in sorted(self.nodes.values()):
            if any((function, label) in it.seen for it in node.paths):
                self.expand(node)

    def cut_at(self, frame):
        function = frame.function
        if function not in self.cuts:
            cuts = [it for it in self.kernel.cuts if function.source_name.startswith(it.within)]
            places = [(place, cut) for cut in cuts for place in cut.places(function)]
            self.cuts[function] = dict(places)
            if len(places) != len(self.cuts[function]):
                raise NoProof(f"two cuts in one place of {function.source_name}")
        return self.cuts[function].get((frame.label, frame.index))

    def end_path(self, state):
        state.node.paths.append(Path(state.node, dict(state.facts), state.seen))
        state.seen = {(state.frame.function, state.frame.label)} if state.frames else set()

    def follow(self, state, is_at_cut=False, stop=None):
        """Returns the state in which it gets to `stop`, if it does."""
        try:
            while state and (len(state.frames), state.frame.label) != stop:
                if not is_at_cut and (cut := self.cut_at(state.frame)):
                    self.reached.add(cut)
                    if not isinstance(cut, Note):
                        return self.arrive(state, cut)
                    self.go_on(state, cut)
                state, is_at_cut = self.step(state), False
            return state
        except Stuck:
            self.end_path(state)

    def step(self, state):
        frame, it = state.frame, state.frame.instruction
        state.node.steps += 1
        if state.node.steps > STEPS_MAX:
            raise NoProof(f"a loop without an end at {self.place(state)}")
        if it.opcode == "call" and name_of(it) in frame.function.module.endless:
            lines = [source(a.function, a.instruction) for a in state.frames]
            is_known = any(text in line for text in self.kernel.panics for line in lines)
            state.require("it does not panic", self.kernel.may_panic or is_known)
            raise Stuck
        values = [state.operand(operand) for operand in it.operands]
        if it.opcode in ("br", "switch"):
            return self.branch(state, it, *values)
        if it.opcode == "ret":
            return self.return_(state, *values)
        if it.opcode == "unreachable":
            state.fail("unreachable")
        if it.opcode == "call" and it.detail.kind == "asm" and frame.function.source_name in self.kernel.assembly:
            return self.kernel.assembly[frame.function.source_name].enter(state, it, values)
        if it.opcode == "machine":
            result = frame.function.execute(state, it.detail)
        elif it.opcode == "call":
            if it.detail.kind == "local" and (ways := state.either_way(self.called(state, it).term)):
                return self.call_either(state, it, ways)
            if callee := self.callee(state, it):
                types = [operand.type.text for operand in [it, *it.operands]]
                state.require("the types fit", types == [operand.type.text for operand in [callee, *callee.parameters]])
                self.require_features(state, callee.features)
                state.enter(callee, [state.promised(a, b.type, b.attributes) for a, b in zip(values, it.operands)])
                return state
            result = self.call(
                state, it, [state.promised(a, b.type, b.attributes) for a, b in zip(values, it.operands)]
            )
        elif it.opcode == "alloca":
            result = state.allocate(it.result, it.detail, it.align)
        elif it.opcode == "load":
            result = state.load_typed(it, *values)
        elif it.opcode == "store":
            if it.type.lane.bits % 8 > 1:
                raise NotImplementedError(it.text)
            result = state.store(values[1], cast(values[0], it.type, plain("i8")), it.align)
        else:
            result = state.compute(it, values)
        if it.result:
            frame.values[it.result] = state.promised(result, it.type, it.attributes) if it.attributes else result
        frame.index += 1
        return state

    def require_features(self, state, features):
        for it in features & self.kernel.features:
            state.require(f"the processor has {it}", Bool(f"has {it}"))

    def called(self, state, it):
        """The address in an indirect call."""
        target = state.operand(it.detail)
        while z3.is_app_of(target.term, z3.Z3_OP_ITE) and (holds := state.knows(target.term.arg(0))) is not None:
            target = Value.of(target.term.arg(2 - holds), target.poison)
        return target

    def target(self, state, it):
        return state.locate(self.called(state, it), 0, 1, False).region

    def callee(self, state, it):
        if it.detail.kind == "local":
            function = getattr(self.target(state, it), "function", None) or state.fail("a function is called")
            return function.name not in self.kernel.contracts and function
        if it.detail.value not in self.kernel.contracts:
            modules = [state.frame.function.module, *self.kernel.modules]
            return next((a.function(it.detail.value) for a in modules if it.detail.value in a.bodies), None)

    def call_either(self, state, it, ways):
        """Of functions with contracts."""
        met = None
        for fork, term in ways:
            holds = And([fact for key, fact in fork.facts.items() if key not in state.facts])
            fork.frame.values[it.detail.value] = Value.of(term, state.operand(it.detail).poison)
            with suppress(Stuck):
                if len(self.step(fork).frames) != len(state.frames):
                    raise NoProof(f"it is not plain what is called at {self.place(state)}")
                if met:
                    fork.merge(holds, met)
                met = fork
        return met

    def call(self, state, it, values):
        name, contracts = name_of(it) or f"asm {state.frame.function.source_name}", self.kernel.contracts
        if it.detail.kind == "local":
            return contracts[self.target(state, it).name](state, it, values)
        if contract := contracts.get(name) or contracts.get(name.partition("<")[0]):
            return contract(state, it, values)
        if it.detail.kind == "asm":
            template, constraints = it.detail.value
            operands = [a for a in constraints.split(",") if a[:1] not in "~" and (a[0] != "=" or a[1] == "*")]
            tied = [value for a, value in sorted(zip(operands, values), key=lambda pair: pair[0]) if a.isdigit()]
            if template or sum(map(len, tied)) != it.type.size:
                raise NoProof(f"no contract for `{name}`")
            return Value.join(tied)
        if name == "llvm.lifetime.start":
            state.renew(state.pointer(values[0].term).region)
        elif name == "llvm.lifetime.end":
            state.end(state.pointer(values[0].term).region.parts)
        elif name in ("llvm.memcpy", "llvm.memmove"):
            state.copy_bytes(*values[:3], name == "llvm.memmove")
        elif name == "llvm.memset":
            state.set_bytes(*values[:3])
        elif name == "llvm.masked.load":
            return state.load_masked(it.type.lane.size, *values)
        elif name in ("llvm.aarch64.neon.st2", "llvm.aarch64.neon.st3", "llvm.aarch64.neon.st4"):
            lanes = zip(*(value.split(it.operands[0].type.lane.size) for value in values[:-1]))
            state.store(values[-1], Value.join(map(Value.join, lanes)), 1)
        elif name in ("llvm.aarch64.neon.ld2", "llvm.aarch64.neon.ld3", "llvm.aarch64.neon.ld4"):
            size, count = it.type.fields[0].lane.size, len(it.type.fields)
            lanes = state.load(values[0], it.type.size, 1, size).split(size)
            return Value.join(lane for first in range(count) for lane in lanes[first::count])
        elif name in ("llvm.aarch64.neon.ld1x2", "llvm.aarch64.neon.ld1x4"):
            return state.load(values[0], it.type.size, 1, it.type.fields[0].lane.size)
        elif name == "llvm.assume":
            state.establish("what is assumed holds", And(Not(formula(values[0].poison)), truth(values[0])))
        elif name == "llvm.is.constant":
            return wrapped(state.fresh("is_constant", 1))
        elif name not in ("llvm.prefetch", "llvm.experimental.noalias.scope.decl"):
            return state.compute(it, values)

    def return_(self, state, value=None):
        function = state.frame.function
        if value:
            value = state.promised(value, function.type, function.attributes)
            state.require_lifetime(value, len(state.frames) - 2)
        state.end(state.frames.pop().parts)
        if not state.frames:
            state.result = value
            return self.leave(state)
        if (call := state.frame.instruction).result:
            state.frame.values[call.result] = state.promised(value or Value([]), call.type, call.attributes)
        state.frame.index += 1
        return state

    def branch(self, state, it, value=None, *cases):
        if value is None:
            state.jump(it.detail[0])
            return state
        state.require("the jump depends on what is defined", Not(formula(value.poison)))
        ways = [known(value.term == case.term) for case in cases] if it.opcode == "switch" else [truth(value)]
        if True in [way is True for way in ways]:
            ways = [(True, it.detail[[way is True for way in ways].index(True)])]
        else:
            ways = [(a, b) for a, b in zip(ways + [known(Not(Or(ways)))], it.detail) if a is not False]
            ways = [(a, b) for a, b in ways if state.knows(a) is not False]
        frame = state.frame
        if len(ways) > 1:
            frame.forks[frame.label] = count = frame.forks.get(frame.label, 0) + 1
            if count > UNROLLED_MAX:
                raise NoProof(f"a loop without a cut at {self.place(state)}")
            if count > 1 or frame.label in frame.function.loop_heads or self.kernel.is_replay:
                ways = [(a, b) for a, b in ways if not solve.is_excluded(formula(a), state.facts)]
        if len(ways) == 1:
            state.assume(ways[0][0])
            state.jump(ways[0][1])
            return state
        self.end_path(state)
        stop, met = (len(state.frames), frame.function.meeting_points.get(frame.label)), None
        for holds, label in ways:
            fork = state.copy()
            fork.assume(holds)
            fork.unmerge()
            fork.jump(label)
            if fork := self.follow(fork, stop=stop):
                self.end_path(fork)
                if met:
                    fork.merge(holds, met)
                met = fork
        return met

    def require_all(self, state, kind, specification):
        state = state.copy()
        for name, condition in self.conditions(specification, state).items():
            for goal in condition.goals(state) if isinstance(condition, ForAll) else [condition]:
                state.establish(f"{kind}: {name}", goal)

    def assume_all(self, state, specification):
        for condition in self.conditions(specification, state.copy(is_frozen=True)).values():
            if not isinstance(condition, ForAll):
                state.assume(condition)
            elif content := state.memory[condition.part]:
                content.facts += (condition.fact,)
                content.has_poison = False if condition.is_clean else content.has_poison

    def leave(self, state):
        for part in self.kernel.parts:
            part.leave(state)
        self.require_all(state, "postcondition", self.kernel.postcondition)
        self.end_path(state)

    def arrive(self, state, cut):
        place = tuple((it.function, it.label, it.index) for it in state.frames)
        applies = lambda tag: tag[0] != place and place[: len(tag[0]) - 1] == tag[0][:-1] and len(tag[0]) <= len(place)
        state.tags = tuple(takewhile(applies, state.tags)) * (not cut.joins_cases)
        if (key := (place, state.tags)) not in self.nodes:
            prefix, order = self.names.setdefault(key, f"n{len(self.names)}"), [(a.order[b], c) for a, b, c in place]
            self.nodes[key] = Node(f"{prefix} {self.place(state).split()[-1]}", prefix, cut, tuple(order))
        node, frame = self.nodes[key], state.frame
        for it in frame.function.blocks[frame.label][: frame.index] if isinstance(cut, OptimizedLoop) else ():
            frame.values[it.result] = state.promised(frame.values[it.result], it.type.lane, {"noundef": True})
        for name in cut.defined:
            state.set_slot(state.slot(name), state.promised(state.value(name), plain("i8"), {"noundef": True}).bytes)
        for it in (it for it in frame.parts * self.kernel.is_tidy if it not in map(state.slot, cut.loose)):
            if type(it) is Bytes and it.stop < 16 and z3.is_expr(Value(state.memory.get(it, [])).poison):
                state.set_slot(it, state.promised(Value(state.memory[it]), plain("i8"), {"noundef": True}).bytes)
        self.require_all(state, "invariant", cut.invariant)
        if cut.cases:
            state.require("one of the cases", Or(cut.cases(state)))
        before = state.variants.pop(node.name, None)
        if before is not None:
            state.require("the variant gets smaller", ULT(cut.variant(state), before))
        source_ = state.node
        source_.successors[node] = source_.successors.get(node, True) and before is not None
        self.end_path(state)
        node.arrivals.setdefault(source_, []).append(state)
        heapq.heappush(self.queue, node)

    def differences(self, node, states):
        """Notes in what they differ. Returns whether there is anything new."""
        size = lambda: (sum(map(len, node.forgotten.values())), *map(len, [node.dropped, node.poisoned, node.unsure]))
        before, first = size(), dict(states[0].slots())
        others = [dict(it.slots_like(first)) for it in states[1:]]
        for key, bytes_ in first.items():
            if not all(key in it for it in others):
                node.dropped.add(key)
            elif not all(it[key] is bytes_ for it in others):
                at, cells = 0, node.forgotten.setdefault(key, {})
                covered = {byte for start, stop in cells.items() for byte in range(start, stop)}
                for values in pieces(Value(bytes_), *(Value(it[key]) for it in others)):
                    start, at = at, at + len(values[0])
                    for index, bits in enumerate(zip(*(it.poisons for it in values)), start):
                        if not all(same(bits[0], it) for it in bits) and (key, index) not in node.unsure:
                            (node.poisoned if any(it is True for it in bits) else node.unsure).add((key, index))
                    is_open = (
                        lambda it: it not in covered and (key, it) not in node.poisoned and bytes_[it][2] is not True
                    )
                    open_ = list(filter(is_open, range(start, at)))
                    if open_ and not all(values[0].has_value_of(it) for it in values):
                        cells |= {start: at} if len(open_) == at - start else {it: it + 1 for it in open_}
        for part, content in states[0].memory.items():
            if not all(part in it.memory for it in states):
                node.dropped.add(part)
            elif not isinstance(part, Bytes) and not all(it.memory[part] is content for it in states):
                node.forgotten[part] = {0: 0}
                if any(it.memory[part].has_poison is not False for it in states):
                    node.unsure.add(part)
        return size() != before

    def covers_arrivals(self, node):
        kept, states = node.joined, [it for states in node.arrivals.values() for it in states]
        if not kept or self.differences(node, [kept, *states]):
            return False
        pairs = [(getattr(kept, name), getattr(it, name)) for it in states for name in ("facts", "variants")]
        return all(key in new and it.eq(new[key]) for old, new in pairs for key, it in old.items())

    def join(self, node):
        first, *others = arrivals = [it for states in node.arrivals.values() for it in states]
        slots = [dict(first.slots())]
        slots += [dict(it.slots_like(slots[0])) for it in others]
        for name, size in node.cut.forget.items():
            key = first.slot(name)
            ranges = range(0, len(slots[0][key]), size) if isinstance(size, int) else size
            ranges = [ranges] if isinstance(ranges, range) else ranges
            node.forgotten.setdefault(key, {}).update((at, at + it.step) for it in ranges for at in it)
            node.unsure |= {
                (key, at) for it in ranges for at in range(it.start, it.stop) if slots[0][key][at][2] is True
            }
        for it in self.conditions(node.cut.invariant, first.copy(is_frozen=True)).values():
            if isinstance(it, ForAll) and first.memory[it.part]:
                node.forgotten[it.part] = {0: 0}
                node.unsure |= {it.part} if first.memory[it.part].has_poison is not False else set()
        self.differences(node, arrivals)
        state = node.joined = first.copy()
        state.node = node
        for frame in state.frames:
            frame.forks = {}
        for key, bytes_ in slots[0].items():
            if key in node.dropped:
                state.set_slot(key, None)
            elif key in node.forgotten:
                state.set_slot(key, self.common(state, key, [it[key] for it in slots]))
        for part in node.dropped & state.memory.keys():
            del state.memory[part]
        for name in ("facts", "variants"):
            for key, term in getattr(first, name).items():
                if not all(key in getattr(it, name) and term.eq(getattr(it, name)[key]) for it in others):
                    del getattr(state, name)[key]

    def common(self, state, key, arrivals):
        node, result = state.node, list(arrivals[0])
        name = f"{node.prefix}:{key.name if isinstance(key, Bytes) else f'{key[0]}.{key[1]}'}"
        for start, stop in node.forgotten[key].items():
            value = Value.of(BitVec(f"{name}+{start}", 8 * (stop - start)))
            pointers = [state.pointer(Value(it[start:stop]).term) for it in arrivals if stop - start == 8]
            if len({it.region for it in pointers if it.region}) == 1:
                pointers = [it for it in pointers if it.region]
                offset = pointers[0].region.any_offset(value.term)
                value = state.point(reduce(lambda a, b: a.joined(b, offset), pointers + pointers[:1]))
            result[start:stop] = value.poisoned([it[2] for it in result[start:stop]]).bytes
        for at, (term, index, poison) in enumerate(result):
            if (key, at) in node.poisoned:
                result[at] = POISON if any(it[at][0] is POISON for it in arrivals) else UNDEF, 0, True
            elif not all(it[at] is result[at] for it in arrivals) or (key, at) in node.unsure:
                result[at] = term, index, Bool(f"{name}+{at}.poison") if (key, at) in node.unsure else poison
        return result

    def assume_invariant(self, node):
        cut = node.cut
        for case in range(len(cut.cases(node.joined.copy()))) if cut.cases else [None]:
            state, node.count = node.joined.copy(), node.count * (not cut.shares_names)
            for part in node.forgotten.keys() & state.memory.keys():
                if isinstance(part, (Cells, Partial)):
                    state.memory[part] = Unknown(f"{node.prefix}:{part.name}", None if part in node.unsure else False)
            if case is not None:
                place = tuple((it.function, it.label, it.index) for it in state.frames)
                state.tags += ((place, case),) * cut.keeps_cases
                self.eliminate(state, [cut.cases(state)[case]])
                state.assume(cut.cases(state)[case])
                self.specialize(state, cut.cases(state)[case])
            self.eliminate(state, self.conditions(cut.invariant, state.copy(is_frozen=True)).values())
            self.assume_all(state, cut.invariant)
            state.unmerge()
            if cut.variant:
                state.variants[node.name] = cut.variant(state)
            self.go_on(state, cut)
            yield state

    def go_on(self, state, cut):
        for name, condition in self.conditions(cut.lemmas, state).items():
            state.establish(f"lemma: {name}", condition)
        state.ghosts |= {name: Value.of(term) for name, term in cut.note(state).items()}

    def eliminate(self, state, conditions):
        """Replaces variables that were made here, where a condition is `variable == term` or `Not(variable)`."""
        pending, solved = [it for it in conditions if not isinstance(it, ForAll)], []
        while pending:
            it = formula(pending.pop())
            if z3.is_and(it):
                pending += it.children()
            elif (z3.is_eq(it) or z3.is_not(it)) and z3.is_const(cell := it.arg(0)):
                term = z3.substitute(it.arg(1), *solved) if z3.is_eq(it) else z3.BoolVal(False)
                name = cell.decl().name()
                is_open = name.startswith(state.node.prefix + ":") and not any(cell.eq(a) for a, _ in solved)
                if is_open and name not in variables(term) and name not in self.reads:
                    solved = [(a, z3.substitute(b, (cell, term))) for a, b in solved] + [(cell, term)]
        new = {}

        def substituted(term):
            if id(term) not in new:
                it = z3.simplify(z3.substitute(term, *solved))
                new[id(term)] = term if it.eq(term) else known(it) if z3.is_bool(it) else it
            return new[id(term)]

        for key, bytes_ in list(state.slots()) if solved else ():
            if key in state.node.forgotten:
                state.set_slot(
                    key, [(substituted(a), b, c if isinstance(c, bool) else substituted(c)) for a, b, c in bytes_]
                )

    def specialize(self, state, case):
        """For `variable == number`."""
        if z3.is_eq(case) and z3.is_const(case.arg(0)) and isinstance(case.arg(1), z3.BitVecNumRef):
            name, new = variables(case), {}

            def put(term):
                if id(term) not in new:
                    new[id(term)] = z3.simplify(z3.substitute(term, tuple(case.children())))
                return new[id(term)]

            for key, bytes_ in list(state.slots()):
                if terms := {id(a) for a in {id(it[0]): it[0] for it in bytes_}.values() if name & variables(a)}:
                    state.set_slot(key, [(put(it[0]), *it[1:]) if id(it[0]) in terms else it for it in bytes_])
            state.assume(And([put(it) for it in state.facts.values() if name & variables(it)]))

    def congruences(self, values):
        """Cells with the same index are the same. Returns where that is not so with these values of variables."""
        model, first, facts = z3.Model(), {}, {}
        reads = [self.reads[it] for it in sorted(values.keys() & self.reads.keys())]
        for it in map(variable, frozenset().union(*(variables(index) for _, index, _ in reads))):
            value = values.get(it.decl().name(), 0)
            model.update_value(it, it.sort().cast(bool(value) if z3.is_bool(it) else value))
        for array, index, cell in reads:
            other_index, other = first.setdefault((array, model.eval(index, True).as_long()), (index, cell))
            if values[cell.decl().name()] != values[other.decl().name()]:
                fact = z3.simplify(Implies(index == other_index, cell == other))
                facts[fact.get_id()] = fact
        return facts

    @property
    def obligations(self):
        return super().obligations + [
            it for node in self.nodes.values() if not node.cut for it in node.entry_obligations
        ]
