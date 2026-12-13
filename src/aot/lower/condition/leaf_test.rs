use bun_sema::atom::{Atom, known};
use bun_sema::bind::{BindingInitializer, BindingKind, SymbolId};
use bun_sema::fold::Constant;
use bun_sema::hir::{BinOp, CallId, Chain, ExprId, ExprKind, UnOp};
use bun_sema::module_format::main_module_operand;
use smallvec::SmallVec;

use crate::builtins::id::BuiltinId;
use crate::builtins::{Intrinsic, Resolved};
use crate::ir::{TypeId, TypeTable};
use crate::lower::expression::{find_constant, is_decided};
use crate::lower::operator::{EqualityKind, OperatorClass, classify_operator};
use crate::lower::{FileLowering, FunctionLowering, scope};

#[derive(Copy, Clone, Debug)]
pub(super) enum LeafTest {
    Truthiness,
    Type {
        operand: ExprId,
        is_typeof: bool,
        tested: TypeId,
        is_negated: bool,
    },
    TypeofObject {
        operand: ExprId,
        is_negated: bool,
    },
    IsArray {
        local: SymbolId,
        callee: ExprId,
    },
    Comparison {
        op: BinOp,
        left: ExprId,
        right: ExprId,
    },
}

#[derive(Copy, Clone)]
pub(super) enum TypeofName {
    Type(TypeId),
    Object,
}

impl FunctionLowering<'_, '_, '_, '_, '_> {
    pub(super) fn classify_test(&self, expression: ExprId) -> LeafTest {
        let file = &*self.file;
        let (op, left, right) = match file.hir[expression].kind {
            ExprKind::Call(site) => {
                return file
                    .find_type_test_call(site)
                    .or_else(|| self.find_is_array_call(site))
                    .unwrap_or(LeafTest::Truthiness);
            }
            ExprKind::Binary { .. } if find_constant(file, expression).is_some() => {
                return LeafTest::Truthiness;
            }
            ExprKind::Binary { op, left, right } => (op, left, right),
            _ => return LeafTest::Truthiness,
        };
        match classify_operator(op) {
            OperatorClass::Plain | OperatorClass::In | OperatorClass::ControlFlow => {
                LeafTest::Truthiness
            }
            OperatorClass::Ordering | OperatorClass::Equality { .. }
                if main_module_operand(file.hir, file.bound, expression).is_some()
                    || file.find_path_comparison(expression).is_some() =>
            {
                LeafTest::Truthiness
            }
            OperatorClass::Equality { kind, is_negated } => {
                self.classify_equality(op, kind, is_negated, left, right)
            }
            OperatorClass::Ordering => self
                .classify_typeof_order(op, left, right)
                .unwrap_or(LeafTest::Comparison { op, left, right }),
        }
    }

    fn find_is_array_call(&self, site: CallId) -> Option<LeafTest> {
        let file = &*self.file;
        let call = file.hir[site];
        let is_array = match file.builtins.of_expr(file.skip_type_syntax(call.callee))? {
            Resolved::Builtin(path) => path.locked_builtin() == Some(BuiltinId::ArrayIsArray),
            Resolved::Intrinsic(Intrinsic::Builtin(builtin)) => builtin == BuiltinId::ArrayIsArray,
            Resolved::Intrinsic(_) | Resolved::DynamicGlobal(_) => false,
        };
        let mut arguments = file.hir.ids(call.args);
        let (true, Chain::No, Some(operand), None) =
            (is_array, call.chain, arguments.next(), arguments.next())
        else {
            return None;
        };
        let ExprKind::Ident(_) = file.hir[file.skip_type_syntax(operand)].kind else {
            return None;
        };
        Some(LeafTest::IsArray {
            local: scope::find_tested_local(self, operand)?,
            callee: call.callee,
        })
    }

    fn classify_typeof_order(&self, op: BinOp, left: ExprId, right: ExprId) -> Option<LeafTest> {
        let file = &*self.file;
        let (operand, bound, is_typeof_on_the_left) = match self.find_typeof_operand(left) {
            Some(operand) => (operand, right, true),
            None => (self.find_typeof_operand(right)?, left, false),
        };
        let Some(Constant::String(bound)) = find_constant(file, bound) else {
            return None;
        };
        let bound = file.queries.atom_bytes(bound);
        let passes = |name: &Atom| {
            let order = file.queries.atom_bytes(*name).cmp(bound);
            let order = if is_typeof_on_the_left {
                order
            } else {
                order.reverse()
            };
            match op {
                BinOp::Lt => order.is_lt(),
                BinOp::Le => order.is_le(),
                BinOp::Gt => order.is_gt(),
                BinOp::Ge => order.is_ge(),
                _ => false,
            }
        };
        let (passing, failing): (SmallVec<[Atom; 8]>, SmallVec<[Atom; 8]>) =
            TYPEOF_NAMES.iter().map(|row| row.0).partition(passes);
        match (&passing[..], &failing[..]) {
            (&[name], _) => typeof_test(operand, name, false),
            (_, &[name]) => typeof_test(operand, name, true),
            _ => None,
        }
    }

    fn classify_equality(
        &self,
        op: BinOp,
        kind: EqualityKind,
        is_negated: bool,
        left: ExprId,
        right: ExprId,
    ) -> LeafTest {
        let file = &*self.file;
        let sides = [(left, right), (right, left)];
        for (side, other) in sides {
            let Some(operand) = self.find_typeof_operand(side) else {
                continue;
            };
            let Some(Constant::String(name)) = find_constant(file, other) else {
                continue;
            };
            return typeof_test(operand, name, is_negated).unwrap_or(LeafTest::Comparison {
                op,
                left,
                right,
            });
        }
        for (side, other) in sides {
            let Some(tested) = file.find_nullish_type(side, kind) else {
                continue;
            };
            if find_constant(file, other).is_none() {
                return LeafTest::Type {
                    operand: other,
                    is_typeof: false,
                    tested,
                    is_negated,
                };
            }
        }
        LeafTest::Comparison { op, left, right }
    }

    pub(in crate::lower) fn find_typeof_operand(&self, side: ExprId) -> Option<ExprId> {
        let file = &*self.file;
        let node = file.skip_type_syntax(side);
        let node = self.find_kept_typeof(node).unwrap_or(node);
        if let Some(operand) = file.find_operand_of_typeof_helper(node) {
            return Some(operand);
        }
        let ExprKind::Unary {
            op: UnOp::Typeof,
            operand,
        } = file.hir[node].kind
        else {
            return None;
        };
        let is_folded = is_decided(file, node) || find_constant(file, node).is_some();
        (!is_folded).then_some(operand)
    }

    fn find_unchanging_local(&self, node: ExprId) -> Option<SymbolId> {
        let bound = self.file.bound;
        let ExprKind::Ident(_) = self.file.hir[node].kind else {
            return None;
        };
        let symbol = scope::find_tested_local(self, node)?;
        let has_no_value_before = match bound.binding_kind(symbol) {
            BindingKind::Const
            | BindingKind::Let
            | BindingKind::Parameter
            | BindingKind::SimpleCatchParameter => true,
            BindingKind::Var => self.place_of_kept_typeof(symbol).is_some(),
            _ => false,
        };
        (has_no_value_before && bound.is_stable_binding(symbol)).then_some(symbol)
    }

    fn find_kept_typeof(&self, node: ExprId) -> Option<ExprId> {
        let file = &*self.file;
        let kind = self.find_unchanging_local(node)?;
        let BindingInitializer::Expression(initializer) =
            file.bound.binding_initializer(file.hir, kind)
        else {
            return None;
        };
        let initializer = file.skip_type_syntax(initializer);
        let ExprKind::Unary {
            op: UnOp::Typeof,
            operand,
        } = file.hir[initializer].kind
        else {
            return None;
        };
        let is_kept_of_now = (self.typeof_variables.iter())
            .any(|kept| kept.symbol == kind && kept.is_operand_unchanged);
        (is_kept_of_now
            || self
                .find_unchanging_local(file.skip_type_syntax(operand))
                .is_some_and(|operand| self.had_its_value_before(operand, kind)))
        .then_some(initializer)
    }

    fn place_of_kept_typeof(&self, symbol: SymbolId) -> Option<usize> {
        (self.typeof_variables.iter()).position(|kept| kept.symbol == symbol)
    }

    fn had_its_value_before(&self, operand: SymbolId, kept: SymbolId) -> bool {
        self.file.bound.binding_kind(operand) != BindingKind::Var
            || (self.place_of_kept_typeof(operand))
                .zip(self.place_of_kept_typeof(kept))
                .is_some_and(|(operand, kept)| operand < kept)
    }

    /// A test in front of which the operands of kept `typeof`s are compared with what they were.
    pub(super) fn classify_test_here(&mut self, expression: ExprId) -> LeafTest {
        let sides = match self.file.hir[expression].kind {
            ExprKind::Binary { left, right, .. } if !self.typeof_variables.is_empty() => {
                [left, right].map(|side| scope::find_tested_local(self, side))
            }
            _ => return self.classify_test(expression),
        };
        for at in 0..self.typeof_variables.len() {
            let kept = self.typeof_variables[at];
            let Some((operand, value)) = kept.assigned_operand else {
                continue;
            };
            if !sides.contains(&Some(kept.symbol)) {
                continue;
            }
            let now = self.read_local(operand);
            let is_unchanged = self.builder.value_behind_tests(now) == value;
            self.typeof_variables[at].is_operand_unchanged = is_unchanged;
        }
        let test = self.classify_test(expression);
        for kept in &mut self.typeof_variables {
            kept.is_operand_unchanged = false;
        }
        test
    }
}

fn typeof_test(operand: ExprId, name: Atom, is_negated: bool) -> Option<LeafTest> {
    Some(match typeof_name(name)? {
        TypeofName::Type(tested) => LeafTest::Type {
            operand,
            is_typeof: true,
            tested,
            is_negated,
        },
        TypeofName::Object => LeafTest::TypeofObject {
            operand,
            is_negated,
        },
    })
}

impl FileLowering<'_, '_, '_, '_> {
    fn find_nullish_type(&self, side: ExprId, kind: EqualityKind) -> Option<TypeId> {
        match find_constant(self, side)? {
            Constant::Null | Constant::Undefined if kind == EqualityKind::Loose => {
                Some(TypeTable::NULLISH)
            }
            Constant::Null => Some(TypeTable::NULL),
            Constant::Undefined => Some(TypeTable::UNDEFINED),
            Constant::Boolean(_)
            | Constant::Number(_)
            | Constant::String(_)
            | Constant::BigInt(_) => None,
        }
    }

    fn find_type_test_call(&self, site: CallId) -> Option<LeafTest> {
        let hir = self.hir;
        let call = hir[site];
        let tested = match self.builtins.of_expr(self.skip_type_syntax(call.callee))? {
            Resolved::Intrinsic(Intrinsic::IsNullish) => TypeTable::NULLISH,
            Resolved::Intrinsic(Intrinsic::IsObject) => TypeTable::OBJECT,
            Resolved::Intrinsic(Intrinsic::IsCallable) => TypeTable::FUNCTION,
            Resolved::Intrinsic(_) | Resolved::Builtin(_) | Resolved::DynamicGlobal(_) => {
                return None;
            }
        };
        let mut arguments = hir.ids(call.args);
        let (Some(operand), None) = (arguments.next(), arguments.next()) else {
            return None;
        };
        let is_well_formed =
            call.chain == Chain::No && !matches!(hir[operand].kind, ExprKind::Spread(_));
        is_well_formed.then_some(LeafTest::Type {
            operand,
            is_typeof: false,
            tested,
            is_negated: false,
        })
    }
}

const TYPEOF_NAMES: [(Atom, TypeofName); 8] = [
    (known::undefined, TypeofName::Type(TypeTable::UNDEFINED)),
    (known::boolean, TypeofName::Type(TypeTable::BOOLEAN)),
    (known::number, TypeofName::Type(TypeTable::NUMBER)),
    (known::string, TypeofName::Type(TypeTable::STRING)),
    (known::symbol, TypeofName::Type(TypeTable::SYMBOL)),
    (known::bigint, TypeofName::Type(TypeTable::BIGINT)),
    (known::function, TypeofName::Type(TypeTable::FUNCTION)),
    (known::object, TypeofName::Object),
];

pub(super) fn typeof_name(name: Atom) -> Option<TypeofName> {
    let row = TYPEOF_NAMES.iter().find(|row| row.0 == name)?;
    Some(row.1)
}
