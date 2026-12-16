"""Runs machine code on terms from cut to cut, and collects what has to be proved."""

import heapq
from dataclasses import dataclass, field, replace
from inspect import signature
from typing import Callable

import z3
from z3 import BitVec, Bool, Not, Or, ULT

from .memory import Hostile, Region, Stack, Struct, constant_offset, load_from_any
from .values import Value, formula, known, same, tautologies, variables


@dataclass
class Cut:
    """Where paths meet. What differs between them is forgotten, but for the invariant."""

    # A label, or the disassembly of the instructions in front of which it is.
    at: str
    invariant: Callable = lambda state: {}
    # For a loop: gets smaller, as an unsigned number.
    variant: Callable | None = None
    # Conditions of which one holds. What follows is run for each.
    cases: Callable | None = None
    # Registers and tapes to forget in any case, to keep terms small.
    forget: tuple = ()
    # New values for ghosts, which only specifications see.
    notes: Callable = lambda state: {}
    # Instances of what the precondition says about all values.
    given: Callable = lambda state: True
    # How many of the choices among cases still count.
    depth: int | None = None


@dataclass
class Kernel:
    name: str
    isa: object
    image: object
    code: object
    regions: list
    # Sets what is known by construction, and returns the rest of the precondition. One for each case.
    entries: list
    cuts: list
    postcondition: Callable
    # The registers that the caller reads.
    results: tuple = ()
    # Regions by the address that they have in the image.
    statics: dict = field(default_factory=dict)
    stack_size: int = 0
    red_zone: int = 0
    # Labels, by the text of the indirect jump that may go there, or by the label in front of it.
    jumps: dict = field(default_factory=dict)
    # Conditions of which one holds at the exit, and gives the postcondition its shape.
    exits: Callable = lambda state: [True]
    # Which of the instances of a generic function it is about, as its `Site` counts them.
    instance: int = 0
    # Other targets of rustc for which the code has to be the same.
    targets: tuple = ()
    # Patterns for those that are known to be infeasible, as `prove.py` names them.
    dead_paths: tuple = ()
    # Which is only on such paths.
    has_dead_code: bool = False
    # Functions of terms of 64 bits that hold for all, for `Cut.given`.
    lemmas: tuple = ()
    # Whether it matters that uninterpreted functions have the same result for arguments that only look different.
    needs_congruence: bool = True


def extended(kernel, enter, cuts, postcondition, **changes):
    """With more conditions."""
    old, both = {it.at: it for it in kernel.cuts}, lambda a, b: lambda state: a(state) | b(state)
    for it in cuts:
        if a := old.get(it.at):
            it = replace(it, invariant=both(a.invariant, it.invariant), variant=a.variant, cases=it.cases or a.cases)
            it = replace(it, forget=(*a.forget, *it.forget))
        old[it.at] = it
    entries, postcondition = [both(it, enter) for it in kernel.entries], both(kernel.postcondition, postcondition)
    return replace(kernel, entries=entries, cuts=old.values(), postcondition=postcondition, **changes)


@dataclass
class Obligation:
    where: str
    what: str
    goal: object
    facts: dict


class Stuck(Exception):
    """The path cannot be followed. It has to be infeasible."""


class NoProof(Exception):
    """The code does not have the shape that the cuts need."""


def conjuncts(condition):
    condition = formula(known(condition))
    if z3.is_and(condition):
        return [it for child in condition.children() for it in conjuncts(child)]
    if z3.is_not(condition) and z3.is_or(condition.arg(0)):
        return [it for child in condition.arg(0).children() for it in conjuncts(Not(child))]
    return [] if z3.is_true(condition) else [condition]


class State:
    TERMS = ["facts", "rows", "variants"]
    PARTS = ["regs", "memory", "ghosts"] + TERMS

    def __init__(self, run):
        self.run, self.isa = run, run.kernel.isa
        (self.pc, self.calls), self.tags, self.node, self.seen = run.start, (), None, frozenset()
        for part in self.PARTS:
            setattr(self, part, {})

    def copy(self):
        other = State(self.run)
        other.pc, other.calls, other.tags, other.node, other.seen = self.pc, self.calls, self.tags, self.node, self.seen
        for part in self.PARTS:
            setattr(other, part, dict(getattr(self, part)))
        return other

    # For specifications.

    def __getitem__(self, name):
        """A register, or up to where a tape is initialized."""
        if isinstance(name, Region):
            return self.ghosts[name.name].term
        full, start, size = self.isa.PARTS[name]
        return self.regs[full][start : start + size].term

    def __setitem__(self, name, term):
        full, _, size = self.isa.PARTS[name]
        self.regs[full] = Value.of(term, self.regs[full].poisons) + self.regs[full][size:]

    def lanes(self, name, size=4):
        return self.regs[name].lanes(size)

    def poisons(self, name):
        return [formula(it) for it in self.regs[name].poisons]

    def field(self, struct, name):
        it = struct.fields[name]
        cells = self.memory[struct.name][it.offset : it.cells.stop].lanes(it.cell_size)
        return cells if it.count > 1 else cells[0]

    def set_field(self, struct, name, term):
        """All cells, to the same unless it is a list."""
        it, old = struct.fields[name], self.memory[struct.name]
        cells = term if isinstance(term, list) else [term] * it.count
        self.memory[struct.name] = old[: it.offset] + Value.join(map(Value.of, cells)) + old[it.cells.stop :]

    def on_stack(self, offset, size=8):
        """From the stack pointer."""
        top = constant_offset(self[self.isa.STACK_POINTER], self.run.stack)
        if top is None or top + offset + size > self.run.kernel.stack_size:
            raise NoProof("the stack pointer is lost")
        start = top + offset
        return self.memory["stack"][start : start + size].term

    @property
    def caller(self):
        """The label in front of the innermost call."""
        return self.run.label_before(self.calls[-1] - 1)[0]

    @property
    def trail(self):
        return " ".join(sorted({self.run.label_before(pc)[0] for pc, _ in self.seen}))

    # For instructions.

    def fresh(self, what, bits):
        return BitVec(f"{self.node.name}/{self.run.place(self)}/{what}", bits)

    def set_reg(self, name, value):
        self.regs[name] = value
        if name == self.isa.STACK_POINTER:
            self.run.stack.moved(self)

    def image_address(self, address):
        for start, region in self.run.statics.items():
            if 0 <= address - start <= z3.simplify(region.size).as_long():
                return region.base + (address - start)
        return BitVec(f"image.{address:x}", 64)

    def regions_at(self, address, align):
        self.require("the address is defined", Not(formula(address.poison)))
        self.require(f"the address is a multiple of {align}", address.term & (align - 1) == 0)
        return sorted((it.part_at(address.term) for it in self.run.guess_regions(address.term)), key=lambda it: it.name)

    def load(self, address, size, align):
        regions = self.regions_at(address, align)
        if regions and all(isinstance(it, Hostile) for it in regions):
            regions += [other for it in regions for other in it.neighbors if other not in regions]
            return load_from_any(self, regions, address.term, size)
        if len(regions) != 1 or not hasattr(regions[0], "load"):
            self.fail("load is in a region")
        return regions[0].load(self, address.term, size)

    def store(self, address, value, align):
        regions = [it for it in self.regions_at(address, align) if it.is_writable]
        if len(regions) != 1:
            self.fail("store is in a region")
        is_declared = regions[0] is self.run.stack or "memory" in self.run.kernel.code.clobbers
        self.require("memory is declared as changed", is_declared)
        regions[0].store(self, address.term, value)

    def assume(self, condition):
        self.facts |= {it.get_id(): it for it in conjuncts(condition)}

    def require(self, what, goal):
        for it in conjuncts(goal):
            if it.get_id() not in self.facts and it.get_id() not in tautologies:
                where = f"{self.node.name} -> {self.run.place(self)}"
                self.node.obligations.append(Obligation(where, what, it, dict(self.facts)))

    def establish(self, what, goal):
        self.require(what, goal)
        self.assume(goal)

    def fail(self, what):
        self.require(what, False)
        raise Stuck

    # For cuts.

    def cells(self):
        """Keys of all that can be forgotten on its own."""
        for name, (size, cell_size) in self.isa.REGISTERS.items():
            yield from (("regs", name, at, cell_size) for at in range(0, size, cell_size))
        yield from (("ghosts", name, 0, len(it)) for name, it in self.ghosts.items())
        for region in self.run.regions:
            for it in region.fields.values() if isinstance(region, Struct) else ():
                yield from (("memory", region.name, at, it.cell_size) for at in it.cells if it.is_writable)

    def cell(self, key):
        part, name, at, size = key
        return getattr(self, part)[name][at : at + size]

    def set_cell(self, key, value):
        part, name, at, size = key
        old = getattr(self, part)[name]
        getattr(self, part)[name] = old[:at] + value + old[at + size :]


class Node:
    """A cut, in the context of some calls and cases."""

    def __init__(self, name, cut=None, order=-1):
        self.name, self.cut, self.order = name, cut, order
        # What was found to differ: cells, and bytes of them in whether they have poison.
        self.forgotten, self.poisoned, self.unsure = set(), set(), set()
        self.arrivals, self.joined = {}, None
        self.reset()

    def reset(self):
        self.obligations, self.paths, self.successors = [], [], {}

    def __lt__(self, other):
        return (self.order, self.name) < (other.order, other.name)


class Run:
    def __init__(self, kernel, explores=True):
        self.kernel = kernel
        code = kernel.code
        self.stack = Stack(kernel.stack_size, kernel.red_zone)
        self.text = Region("text", code.end - code.start, code.align)
        self.statics = kernel.statics | {code.start: self.text}
        self.regions = [*kernel.regions, *self.statics.values(), self.stack]
        self.provenance = {name: {it} for it in self.regions for name in it.pointers}
        self.labels = sorted([(code.start, "start")] + [(address, name) for name, address in code.labels.items()])
        parts = kernel.isa.PARTS
        self.preserved = sorted(kernel.isa.REGISTERS.keys() - {parts[it][0] for it in code.clobbers if it in parts})
        # A function returns to its end.
        self.start, self.instructions = (code.start, (code.end,) * code.is_function), {}
        self.sort_code()
        self.cuts = {}
        for cut in kernel.cuts:
            places = [it.address for it in self.instructions.values() if it.text == cut.at]
            places += [code.labels[cut.at]] if cut.at in code.labels else []
            if not places or any(it in self.cuts for it in places):
                raise NoProof(f"no place of its own for the cut `{cut.at}`")
            self.cuts |= dict.fromkeys(places, cut)
        if kernel.stack_size and not code.may_use_stack:
            raise NoProof("the block is declared not to use the stack")
        self.nodes = {index: Node(f"entry{index}") for index in range(len(kernel.entries))}
        self.queue, self.preconditions = [], {}
        if explores:
            self.enter()
            for _ in self.explore():
                pass

    def instruction(self, address):
        code = self.kernel.code
        if address not in self.instructions:
            if not code.start <= address < code.end:
                raise NoProof(f"{address:#x} is outside of the code")
            bytes_ = self.kernel.image.read(address, min(16, code.end - address))
            self.instructions[address] = self.kernel.isa.decode(bytes_, address)
        return self.instructions[address]

    def successors(self, pc, calls):
        """`(address, calls)`, first where it goes without jumping."""
        it = self.instruction(pc)
        if it.flow == "return":
            return [(calls[-1], calls[:-1])] if calls else []
        if it.flow == "call":
            if it.next in calls:
                raise NoProof("recursion")
            calls += (it.next,)
        targets = [] if it.flow in ("jump", "call") else [it.next]
        if it.target is not None:
            targets.append(it.target)
        elif it.flow:
            jumps = self.kernel.jumps
            labels = jumps.get(it.text) or jumps.get(self.label_before(pc)[0], ())
            targets += [self.kernel.code.labels[label] for label in labels]
        return [(target, calls) for target in targets]

    def sort_code(self):
        """Only to get to a cut after all that lead there."""
        start, finished = self.start, []
        stack, seen = [(start, iter(self.successors(*start)))], {start}
        while stack:
            place = next(stack[-1][1], None)
            if place is None:
                finished.append(stack.pop()[0])
            elif place not in seen and place[0] != self.kernel.code.end:
                seen.add(place)
                stack.append((place, iter(self.successors(*place))))
        self.order = {place: index for index, place in enumerate(reversed(finished))}

    def label_before(self, address):
        start, name = max(it for it in self.labels if it[0] <= address)
        return name, address - start

    def place(self, state):
        places = map(self.label_before, [*state.calls[self.kernel.code.is_function :], state.pc])
        return ">".join(f"{name}+{offset}" if offset else name for name, offset in places)

    def guess_regions(self, term):
        """From the pointers that `term` is made of. It has to be proved."""
        kind = term.decl().kind()
        if kind == z3.Z3_OP_UNINTERPRETED:
            return self.provenance.get(term.decl().name(), set())
        if kind in (z3.Z3_OP_CONCAT, z3.Z3_OP_EXTRACT):
            return self.guess_regions(term.arg(0)) if term.size() > 32 else set()
        if kind in (z3.Z3_OP_BADD, z3.Z3_OP_BAND, z3.Z3_OP_BOR, z3.Z3_OP_BXOR, z3.Z3_OP_BNOT, z3.Z3_OP_ITE):
            return set().union(*(self.guess_regions(it) for it in term.children() if z3.is_bv(it)))
        return set()

    def blank_state(self, node):
        isa, code, state = self.kernel.isa, self.kernel.code, State(self)
        state.node = node
        defined = {isa.PARTS[name][0]: size for name, size in code.inputs.items()}
        for name, (size, cell_size) in isa.REGISTERS.items():
            cells = [Value.of(BitVec(f"{name}.{at}", 8 * cell_size)) for at in range(0, size, cell_size)]
            state.regs[name] = Value.join(cells).poisoned([at >= defined.get(name, 0) for at in range(size)])
        state.regs[isa.STACK_POINTER] = Value.of(self.stack.end)
        for region in self.regions:
            region.enter(state)
        return state

    def entry_state(self, node, enter):
        isa, code, state = self.kernel.isa, self.kernel.code, self.blank_state(node)
        for region in self.regions:
            state.assume(z3.And(region.facts()))
        for name, condition in enter(state).items():
            self.preconditions[name] = condition
            if name != self.without:
                state.assume(condition)
        state.ghosts |= {f"old {name}": state.regs[name] for name in self.preserved}
        if code.is_function:
            isa.call(state, state.image_address(code.end))
        return state

    def enter(self, without=None):
        """`without` a precondition, and what has its name in the invariants and the postcondition."""
        self.without = without
        for index, enter in enumerate(self.kernel.entries):
            self.nodes[index].joined = self.entry_state(self.nodes[index], enter)
            self.expand(self.nodes[index])

    def replace(self, instruction):
        self.instructions[instruction.address] = instruction
        self.sort_code()
        for node in self.nodes.values():
            node.order = self.order.get((node.joined.pc, node.joined.calls), node.order) if node.cut else -1
        for node in sorted(self.nodes.values()):
            if any(pc == instruction.address for path in node.paths for pc, _ in path.seen):
                self.expand(node)

    def expand(self, node):
        self.retract(node)
        for state in self.assume_invariant(node) if node.cut else [node.joined.copy()]:
            self.follow(state, is_at_cut=bool(node.cut))

    def explore(self):
        """Yields nodes with obligations. What is refuted stays so, as only more gets forgotten."""
        yield from [it for it in self.nodes.values() if it.joined]
        while self.queue:
            node = heapq.heappop(self.queue)
            while self.queue and self.queue[0] is node:
                heapq.heappop(self.queue)
            if node.arrivals and not self.covers_arrivals(node):
                self.join(node)
                self.expand(node)
                yield node
        self.nodes = {key: it for key, it in self.nodes.items() if it.joined}
        assert all(self.covers_arrivals(it) for it in self.nodes.values())
        self.check_termination()

    def retract(self, node):
        """All that was derived from its earlier state."""
        successors = node.successors
        node.reset()
        for other in successors:
            del other.arrivals[node]
            if node < other:
                other.joined = None
                self.retract(other)
                heapq.heappush(self.queue, other)

    def follow(self, state, is_at_cut):
        pending = [state]
        while pending:
            state = pending.pop()
            try:
                while is_at_cut or (state.pc not in self.cuts and state.pc != self.kernel.code.end):
                    is_at_cut = False
                    state, *others = self.step(state)
                    pending += others
                self.arrive(state) if state.pc in self.cuts else self.leave(state)
            except Stuck:
                pass
            state.node.paths.append(state)

    def step(self, state):
        place = (state.pc, state.calls)
        if place in state.seen:
            raise NoProof(f"a loop without a cut at {self.place(state)}")
        state.seen |= {place}
        it = self.instruction(state.pc)
        feature = state.isa.feature_of(it)
        state.require(f"{feature} is enabled", not feature or feature in self.kernel.code.features)
        jump = state.isa.execute(state, it)
        if jump is None:
            state.pc = it.next
            return [state]
        holds, poison, target = jump
        state.require("the jump depends on what is defined", Not(formula(poison)))
        successors = self.successors(*place)
        ways = [z3.And(holds, target == state.image_address(address)) for address, _ in successors]
        if it.flow == "branch":
            ways[0] = Not(holds)
        state.require("the target is known", Or(ways))
        states = []
        for (address, calls), way in zip(successors, ways):
            opposite = conjuncts(Not(way))
            if not all(part.get_id() in state.facts for part in opposite):
                states.append(state.copy())
                states[-1].pc, states[-1].calls = address, calls
                states[-1].assume(way)
        if not states:
            raise Stuck
        return states

    def conditions(self, specification, state):
        return {name: it for name, it in specification(state).items() if name != self.without}

    def leave(self, state):
        state.require("no call is pending", not state.calls)
        for name in self.preserved:
            state.require(f"{name} is preserved", state.regs[name].term == state.ghosts[f"old {name}"].term)
        for name in self.kernel.results:
            full, start, size = state.isa.PARTS[name]
            state.require(f"{name} is defined", Not(formula(state.regs[full][start : start + size].poison)))
        for region in self.regions:
            region.leave(state)
        state.require("one of the exits", Or(self.kernel.exits(state)))
        for name, condition in self.conditions(self.kernel.postcondition, state).items():
            state.require(f"postcondition: {name}", condition)

    def arrive(self, state):
        cut, place = self.cuts[state.pc], self.place(state)
        places = [it[0] for it in state.tags]
        tags = state.tags[: places.index(place) if place in places else cut.depth]
        name = "".join(f"{at}#{case}," for at, case in tags) + place
        if name not in self.nodes:
            self.nodes[name] = Node(name, cut, self.order[state.pc, state.calls])
        node = self.nodes[name]
        state.ghosts |= {name: Value.of(it) for name, it in cut.notes(state).items()}
        for what, condition in self.conditions(cut.invariant, state).items():
            state.require(f"invariant: {what}", condition)
        if cut.cases:
            state.require("one of the cases", Or(cut.cases(state)))
        before = state.variants.pop(name, None)
        if before is not None:
            state.require("the variant gets smaller", ULT(cut.variant(state), before))
        source = state.node
        source.successors[node] = source.successors.get(node, True) and before is not None
        state.tags = tags
        node.arrivals.setdefault(source, []).append(state)
        heapq.heappush(self.queue, node)

    def covers_arrivals(self, node):
        """Whether they have all that it keeps."""
        kept = node.joined
        for state in (it for states in node.arrivals.values() for it in states) if kept else ():
            for key in state.cells():
                if getattr(kept, key[0])[key[1]] is not getattr(state, key[0])[key[1]]:
                    old, new = kept.cell(key), state.cell(key)
                    if key not in node.forgotten and not old.has_value_of(new):
                        return False
                    for at, (a, b) in enumerate(zip(old.poisons, new.poisons)):
                        if not (a is True or same(a, b) or (key, at) in node.unsure):
                            return False
            for part in State.TERMS:
                new = getattr(state, part)
                if not all(key in new and same(it, new[key]) for key, it in getattr(kept, part).items()):
                    return False
        return kept is not None

    def join(self, node):
        """What all arrivals have in common."""
        first, *others = arrivals = [it for states in node.arrivals.values() for it in states]
        state = node.joined = first.copy()
        state.node, state.seen = node, frozenset()
        forced = {it.name if isinstance(it, Region) else it for it in node.cut.forget}
        for key in first.cells():
            values = [it.cell(key) for it in arrivals]
            if key[1] in forced or not all(values[0].has_value_of(it) for it in values):
                node.forgotten.add(key)
            name, poisons = f"{node.name}:{key[1]}.{key[2]}", []
            for at, bits in enumerate(zip(*(it.poisons for it in values))):
                if not all(same(bits[0], it) for it in bits):
                    (node.poisoned if all(isinstance(it, bool) for it in bits) else node.unsure).add((key, at))
                is_unsure, is_poisoned = (key, at) in node.unsure, (key, at) in node.poisoned
                poisons.append(Bool(f"{name}.{at}.poison") if is_unsure else is_poisoned or bits[0])
            if key in node.forgotten:
                if key[3] == 8:
                    self.provenance[name] = {a.target_of(it.term) for it in values for a in self.guess_regions(it.term)}
                state.set_cell(key, Value.of(BitVec(name, 8 * key[3]), poisons))
            elif not all(a is b for a, b in zip(poisons, values[0].poisons)):
                state.set_cell(key, values[0].poisoned(poisons))
        for part in State.TERMS:
            for key, term in getattr(first, part).items():
                if not all(key in getattr(it, part) and same(term, getattr(it, part)[key]) for it in others):
                    del getattr(state, part)[key]

    def assume_invariant(self, node):
        cut = node.cut
        for case in range(len(cut.cases(node.joined))) if cut.cases else [None]:
            state = node.joined.copy()
            if case is not None:
                state.tags += ((self.place(state), case),)
                self.eliminate(state, [cut.cases(state)[case]])
            self.eliminate(state, self.conditions(cut.invariant, state).values())
            for condition in self.conditions(cut.invariant, state).values():
                state.assume(condition)
            if case is not None:
                state.assume(cut.cases(state)[case])
            state.assume(cut.given(state))
            if cut.variant:
                state.variants[node.name] = cut.variant(state)
            yield state

    def eliminate(self, state, conditions):
        """Puts `term` into cells that were forgotten here, where a condition is `cell == term`."""
        cells = {state.cell(key).term.get_id(): key for key in state.node.forgotten}
        pending, solved = list(conditions), []
        while pending:
            it = formula(pending.pop())
            if z3.is_and(it):
                pending += it.children()
            elif z3.is_eq(it) and it.arg(0).get_id() in cells and z3.is_const(it.arg(0)):
                cell, term, name = it.arg(0), z3.substitute(it.arg(1), *solved), it.arg(0).decl().name()
                is_open = name.startswith(state.node.name + ":") and not any(cell.eq(a) for a, _ in solved)
                if is_open and name not in variables(term):
                    solved = [(a, z3.substitute(b, (cell, term))) for a, b in solved] + [(cell, term)]
        for key in cells.values() if solved else ():
            state.set_cell(key, Value.of(z3.substitute(state.cell(key).term, *solved), state.cell(key).poisons))

    def check_termination(self):
        """Without the edges on which a variant gets smaller, there is no cycle."""
        edges = {it: {to for to, shrinks in it.successors.items() if not shrinks} for it in self.nodes.values()}
        while ends := {it for it, to in edges.items() if not to}:
            edges = {it: to - ends for it, to in edges.items() if it not in ends}
        if edges:
            raise NoProof(f"a loop without a variant at {min(edges).name}")

    @property
    def obligations(self):
        claim = lambda it: z3.simplify(it(*(BitVec(name, 64) for name in signature(it).parameters)), som=True)
        lemmas = [Obligation("everywhere", it.__name__, claim(it), {}) for it in self.kernel.lemmas]
        return lemmas + [it for node in self.nodes.values() for it in node.obligations]

    @property
    def paths(self):
        return [it for node in self.nodes.values() for it in node.paths]
