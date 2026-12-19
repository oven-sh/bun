"""Bit vectors as linear integer arithmetic, in which sums of pointers are easy. It may only lose information."""

import random
from functools import reduce

import z3
from z3 import If, IntVal, Or, Sum


class Translation:
    def __init__(self):
        self.done, self.quotients, self.side_conditions, self.count = {}, {}, [], 0
        self.terms, self.is_exact = [], True

    def fresh(self, low, high):
        self.count += 1
        it = z3.Int(f"int!{self.count}")
        self.side_conditions += [low <= it, it <= high]
        return it

    def __call__(self, term):
        """A boolean, or the unsigned value."""
        if term.get_id() not in self.done:
            self.terms.append(term)
            self.done[term.get_id()] = self.boolean(term) if z3.is_bool(term) else self.number(term)
        return self.done[term.get_id()]

    def signed(self, term):
        return If(self(term) < 1 << term.size() - 1, self(term), self(term) - (1 << term.size()))

    def boolean(self, term):
        kind, parts = term.decl().kind(), term.children()
        if kind == z3.Z3_OP_EQ and not z3.is_fp(parts[0]):
            return self(parts[0]) == self(parts[1])
        if kind == z3.Z3_OP_ULEQ:
            return self(parts[0]) <= self(parts[1])
        if kind == z3.Z3_OP_SLEQ:
            return self.signed(parts[0]) <= self.signed(parts[1])
        if all(map(z3.is_bool, parts)):
            return term.decl()(*map(self, parts))
        self.is_exact = False
        return z3.Bool(f"bool!{term.get_id()}")

    def shifted(self, term, by):
        """To the right."""
        if by == 0 or by == term.size():
            return IntVal(0) if by else self(term)
        if by == term.size() - 1:
            return If(self(term) < 1 << by, 0, 1)
        return self.divided(term, 1 << by)

    def divided(self, term, by):
        if (term.get_id(), by) not in self.quotients:
            it = self.quotients[term.get_id(), by] = self.fresh(0, ((1 << term.size()) - 1) // by)
            self.side_conditions += [it * by <= self(term), self(term) < (it + 1) * by]
        return self.quotients[term.get_id(), by]

    def wrapped(self, addends, bits):
        """Of `(factor, term)`."""
        modulus = 1 << bits
        low = sum(factor for factor, _ in addends if factor < 0)
        high = sum(factor for factor, _ in addends if factor > 0) - 1
        total, result = Sum([factor * self(it) for factor, it in addends]), self.fresh(0, modulus - 1)
        if high - low > 8:
            self.side_conditions.append(result == total - modulus * self.fresh(low, max(high, 0)))
        else:
            self.side_conditions.append(Or([result == total - modulus * it for it in range(low, max(high, 0) + 1)]))
        return result

    def number(self, term):
        kind, parts, bits = term.decl().kind(), term.children(), term.size()
        ones = (1 << bits) - 1
        if kind == z3.Z3_OP_BNUM:
            return IntVal(term.as_long())
        if kind == z3.Z3_OP_ITE:
            return If(*map(self, parts))
        if kind == z3.Z3_OP_BNOT:
            return ones - self(parts[0])
        if kind == z3.Z3_OP_CONCAT:
            below = [sum(it.size() for it in parts[at + 1 :]) for at in range(len(parts))]
            return Sum([self(it) * (1 << by) for it, by in zip(parts, below)])
        if kind == z3.Z3_OP_EXTRACT:
            high, low = term.params()
            return self.shifted(parts[0], low) - self.shifted(parts[0], high + 1) * (1 << bits)
        if kind == z3.Z3_OP_SIGN_EXT:
            narrow = parts[0].size()
            return If(self(parts[0]) < 1 << narrow - 1, self(parts[0]), self(parts[0]) + (1 << bits) - (1 << narrow))
        if kind == z3.Z3_OP_BADD or scaled(term)[0] != 1:
            return self.wrapped([scaled(it) for it in (parts if kind == z3.Z3_OP_BADD else [term])], bits)
        if kind in (z3.Z3_OP_BUDIV_I, z3.Z3_OP_BUREM_I) and z3.is_bv_value(parts[1]) and parts[1].as_long():
            quotient = self.divided(parts[0], parts[1].as_long())
            return quotient if kind == z3.Z3_OP_BUDIV_I else self(parts[0]) - quotient * parts[1].as_long()
        if kind in (z3.Z3_OP_BUDIV_I, z3.Z3_OP_BUREM_I):
            self.is_exact, result, (a, b) = False, self.fresh(0, ones), map(self, parts)
            known = (result == 0) == (a < b) if kind == z3.Z3_OP_BUDIV_I else result < b
            self.side_conditions.append(Or(b == 0, z3.And(result <= a, known)))
            return result
        if kind == z3.Z3_OP_BMUL and len(parts) == 2:
            self.is_exact, result, (a, b) = False, self.fresh(0, ones), map(self, parts)
            for a, b in [(a, b), (b, a)]:
                self.side_conditions += [Or(b > 1 << it, result <= a * (1 << it)) for it in range(0, bits, 2)]
            return result
        if kind == z3.Z3_OP_BASHR and z3.is_bv_value(parts[1]) and 0 < (by := parts[1].as_long()) < bits:
            return self(z3.SignExt(by, z3.Extract(bits - 1, by, parts[0])))
        if kind == z3.Z3_OP_BSHL and z3.is_bv_value(parts[0]):
            ways = range(bits - 1, -1, -1)
            return reduce(lambda rest, by: If(self(parts[1]) == by, parts[0].as_long() << by & ones, rest), ways, 0)
        if kind in (z3.Z3_OP_BOR, z3.Z3_OP_BXOR):
            return self.bitwise(term)
        self.is_exact &= not parts
        return self.fresh(0, ones)

    def bitwise(self, term):
        parts, bits, function = term.children(), term.size(), term.decl()
        if bits == 1:
            count = Sum([self(it) for it in parts])
            is_or = function.kind() == z3.Z3_OP_BOR
            return If(count > 0 if is_or else Or([count == it for it in range(1, len(parts) + 1, 2)]), 1, 0)
        for it in parts:
            if z3.is_app_of(it, z3.Z3_OP_ITE) and z3.is_bv_value(it.arg(1)) and z3.is_bv_value(it.arg(2)):
                ways = [self(z3.simplify(z3.substitute(term, (it, it.arg(way))))) for way in (1, 2)]
                return If(self(it.arg(0)), *ways)
            if z3.is_app_of(it, z3.Z3_OP_CONCAT):
                at = bits - it.arg(0).size()
                high, low = (z3.simplify(z3.Extract(a - 1, b, term)) for a, b in [(bits, at), (at, 0)])
                if not any(z3.is_app_of(half, z3.Z3_OP_EXTRACT) and half.arg(0).eq(term) for half in (high, low)):
                    return self(high) * (1 << at) + self(low)
        self.is_exact = False
        return self.fresh(0, (1 << bits) - 1)


def scaled(term):
    if z3.is_app_of(term, z3.Z3_OP_BMUL) and term.num_args() == 2 and z3.is_bv_value(term.arg(0)):
        return term.arg(0).as_signed_long(), term.arg(1)
    return 1, term


def spot_check(translate, rng):
    """With some values for the variables, all terms can have the values that they have as bit vectors."""
    model, solver, pool = z3.Model(), z3.SolverFor("QF_LIA"), [0, rng.getrandbits(64), 1 << rng.randrange(64)]
    for term in translate.terms:
        if term.decl().kind() == z3.Z3_OP_UNINTERPRETED and z3.is_const(term):
            value = rng.choice([*pool, rng.getrandbits(64)]) + rng.randrange(-70, 70)
            model.update_value(term, term.sort().cast(value % 2 == 0 if z3.is_bool(term) else value))
    for term in translate.terms:
        value = model.eval(term, model_completion=True)
        solver.add(translate(term) == (value if z3.is_bool(term) else value.as_long()))
    assert solver.check(*translate.side_conditions) == z3.sat, "the translation into integers is wrong"


def check(conditions, seconds):
    translate, solver = Translation(), z3.SolverFor("QF_LIA")
    solver.add(*map(translate, conditions))
    solver.set(timeout=int((1000 if translate.is_exact else 200) * seconds))
    solver.add(*translate.side_conditions)
    result = str(solver.check())
    if result == "unsat":
        spot_check(translate, random.Random(conditions[-1].get_id()))
    if result != "sat" or not translate.is_exact:
        return "lossy" if result == "sat" else result, {}
    names = {str(it.decl().name()): it for it in translate.terms if it.decl().kind() == z3.Z3_OP_UNINTERPRETED}
    values = {name: solver.model().eval(translate(it), model_completion=True) for name, it in names.items()}
    return result, {name: int(z3.is_true(it)) if z3.is_bool(it) else it.as_long() for name, it in values.items()}
