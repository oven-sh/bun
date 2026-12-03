"""Bytes as terms. Each has a poison bit, for "may be uninitialized or none of our business"."""

import z3

# These rewrites hide arithmetic from `integers.py`.
z3.set_param("rewriter.elim_sign_ext", False, "rewriter.bv_le2extract", False)
# Terms live forever, so that an id stands for one term only.
z3.AstRef.__del__ = lambda self: None


def any_of(conditions):
    """Over Python and z3 booleans."""
    open_ = {}
    for it in conditions:
        if it is True:
            return True
        if it is not False:
            open_[it.get_id()] = it
    return known(z3.Or(*open_.values())) if open_ else False


def known(condition):
    """A Python boolean, if it is plain which."""
    if isinstance(condition, bool):
        return condition
    condition = z3.simplify(condition)
    return True if z3.is_true(condition) else False if z3.is_false(condition) else condition


def formula(condition):
    return z3.BoolVal(condition) if isinstance(condition, bool) else condition


def same(a, b):
    return a is b or (not isinstance(a, bool) and not isinstance(b, bool) and a.eq(b))


tautologies = set()


def congruence(function, a, b):
    """For where solvers do not get to see the arguments."""
    it = z3.Implies(a == b, function(a) == function(b))
    while it.get_id() not in tautologies:
        tautologies.add(it.get_id())
        it = z3.simplify(it)
    return z3.simplify(it)


def concat(parts):
    """The lowest first."""
    return z3.Concat(*reversed(parts)) if len(parts) > 1 else parts[0]


def select(index, choices):
    """`choices[index]`, for an index that is in range."""
    for bit in range((len(choices) - 1).bit_length()):
        is_set = z3.Extract(bit, bit, index) == 1
        pairs = [choices[at : at + 2] for at in range(0, len(choices), 2)]
        choices = [it[0] if it[0].eq(it[-1]) else z3.If(is_set, it[1], it[0]) for it in pairs]
    return choices[0]


def trailing_zeros(term):
    count = z3.BitVecVal(term.size(), 8)
    for bit in reversed(range(term.size())):
        count = z3.If(z3.Extract(bit, bit, term) == 1, bit, count)
    return z3.ZeroExt(term.size() - 8, count)


def count_ones(term):
    return z3.ZeroExt(term.size() - 8, sum(z3.ZeroExt(7, z3.Extract(it, it, term)) for it in range(term.size())))


class Value:
    """Little endian. A byte is `(term, which byte of it, poison)`, so that moves keep terms whole."""

    __slots__ = ("bytes",)

    def __init__(self, bytes_):
        self.bytes = bytes_

    @staticmethod
    def of(term, poison=False):
        term, size = z3.simplify(term), term.size() // 8
        poison = poison if isinstance(poison, list) else [poison] * size
        return Value([(term, index, poison[index]) for index in range(size)])

    @staticmethod
    def zero(size):
        return Value.of(z3.BitVecVal(0, 8 * size)) if size else Value([])

    @staticmethod
    def join(values):
        return Value([byte for it in values for byte in it.bytes])

    def __len__(self):
        return len(self.bytes)

    def __getitem__(self, range_):
        return Value(self.bytes[range_])

    def __add__(self, other):
        return Value(self.bytes + other.bytes)

    @property
    def term(self):
        runs = []
        for term, index, _ in self.bytes:
            if runs and runs[-1][0] is term and runs[-1][2] + 1 == index:
                runs[-1][2] = index
            else:
                runs.append([term, index, index])
        if len(runs) == 1 and runs[0][0].size() == 8 * len(self):
            return runs[0][0]
        return z3.simplify(concat([z3.Extract(8 * high + 7, 8 * low, term) for term, low, high in runs]))

    @property
    def poisons(self):
        return [it[2] for it in self.bytes]

    @property
    def poison(self):
        return any_of(self.poisons)

    def poisoned(self, poisons):
        return Value([(term, index, poison) for (term, index, _), poison in zip(self.bytes, poisons)])

    def split(self, size):
        return [self[at : at + size] for at in range(0, len(self), size)]

    def lanes(self, size):
        return [it.term for it in self.split(size)]

    def has_value_of(self, other):
        pairs = zip(self.bytes, other.bytes)
        return all(a[0] is b[0] and a[1] == b[1] for a, b in pairs) or self.term.eq(other.term)


_variables, _by_name = {}, {}
variable = _by_name.__getitem__


def variables(term):
    """Their names."""
    stack = [] if term.get_id() in _variables else [term]
    while stack:
        children = stack[-1].children()
        if missing := [it for it in children if it.get_id() not in _variables]:
            stack += missing
            continue
        top = stack.pop()
        own = [top.decl().name()] if top.decl().kind() == z3.Z3_OP_UNINTERPRETED and not children else []
        _by_name.update((it, top) for it in own)
        _variables[top.get_id()] = frozenset(own).union(*(_variables[it.get_id()] for it in children))
    return _variables[term.get_id()]
