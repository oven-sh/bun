use super::Reference;
use super::canonical::{CanonicalBody, CanonicalFunction, OuterName, canonical_body};
use super::find::{FindInput, names_global};
use super::published::Shape;
use super::quiet::{has_fixed_binding, is_global_undefined};
use super::table::TableEntry;
use bun_sema::atom::{Atom, known};
use bun_sema::bind::{Binding, Decl, SymbolId};
use bun_sema::fold::{Constant, Decision};
use bun_sema::hir::{
    self, BinOp, Chain, ExprId, ExprKind, Flags, FnBody, FnId, FnKind, IdList, MemberKey, PatId,
    PatKind, PropKey, PropKind, StmtId, StmtKind, UnOp, VarDeclId, VarKind,
};
use smallvec::SmallVec;

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum WrapperKind {
    CommonJs,
    Esm,
}

/// What a call of the wrapped module does after its body has thrown.
#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum AfterThrow {
    ReturnsPartialExports,
    RunsBodyAgain,
    ThrowsAgain,
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub enum WrapperArgument {
    Undefined,
    Exports,
    Module,
}

/// A function that takes the body of a module and answers a function that runs the body at most once at a time, and
/// answers the exports.
#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub struct Wrapper {
    pub kind: WrapperKind,
    /// The body is the only property of a literal.
    pub takes_literal: bool,
    pub after_throw: AfterThrow,
    /// The name under which the object of a module holds its exports.
    pub exports: Option<Atom>,
    pub arguments: [WrapperArgument; 3],
}

const LISTS_OF_NAMES: [&[&str]; 2] = [&["Object", "keys"], &["Object", "getOwnPropertyNames"]];
const GET_OWN_PROPERTY_NAMES: Reference = Reference::Global(&["Object", "getOwnPropertyNames"]);

#[derive(Copy, Clone, PartialEq, Debug)]
enum Value {
    Undefined,
    Null,
    Boolean(bool),
    Number(f64),
    /// What the wrapper takes: the body, or a literal that holds it.
    Wrapped,
    BodyInLiteral,
    NamesOfLiteral,
    NameOfBody,
    Module,
    FirstExports,
    Exports,
    AnswerOfBody,
    Thrown,
    ListOfThrown,
    Function(FnId),
}

enum Stop {
    Throw(Value),
    Unknown,
}

type Evaluated<T> = Result<T, Stop>;

/// The variables of the wrapper and what they hold.
type Variables = SmallVec<[(SymbolId, Value); 4]>;

#[derive(Copy, Clone, PartialEq, Eq)]
enum EndOfBody {
    Returns,
    Throws,
}

/// A body that the run calls once.
struct CalledBody {
    end: EndOfBody,
    has_made_module: bool,
}

struct CallOfBody {
    is_in_literal: bool,
    arguments: SmallVec<[Value; 3]>,
    variables: Variables,
}

struct Run {
    answer: Result<Value, Value>,
    variables: Variables,
    call: Option<CallOfBody>,
}

struct Evaluator<'a, 's> {
    file: &'a FindInput<'a, 's>,
    variables: Variables,
    variables_of_wrapper: usize,
    body: Option<CalledBody>,
    call: Option<CallOfBody>,
    exports: Option<Atom>,
    outer_names: Vec<OuterName>,
    globals: Vec<ExprId>,
}

fn is_plain_function(hir: &hir::File<'_>, function: FnId) -> bool {
    let record = hir[function];
    matches!(record.kind, FnKind::Decl | FnKind::Expr | FnKind::Arrow)
        && !record.flags.intersects(Flags::ASYNC | Flags::GENERATOR)
}

pub(super) fn may_wrap_modules(hir: &hir::File<'_>, function: FnId) -> bool {
    let returned = match canonical_body(hir, function) {
        CanonicalBody::Missing => return false,
        CanonicalBody::Expression(value) => value,
        CanonicalBody::Statements(statements) => {
            let last = hir.ids(statements).last();
            match last.map(|last| hir[last].kind) {
                Some(StmtKind::Return(value)) if value.is_some() => value,
                _ => return false,
            }
        }
    };
    let ExprKind::Fn(returned) = hir[hir.skip_type_assertions(returned)].kind else {
        return false;
    };
    !hir[function].params.is_empty()
        && hir[returned].params.is_empty()
        && is_plain_function(hir, function)
        && is_plain_function(hir, returned)
}

pub(super) fn find_wrapper(
    file: &FindInput<'_, '_>,
    function: FnId,
) -> Option<(TableEntry, CanonicalFunction)> {
    if !may_wrap_modules(file.hir, function) {
        return None;
    }
    let mut evaluator = Evaluator {
        file,
        variables: Variables::new(),
        variables_of_wrapper: usize::MAX,
        body: None,
        call: None,
        exports: None,
        outer_names: Vec::new(),
        globals: Vec::new(),
    };
    let returned = evaluator.call_wrapper(function)?;
    if !file.hir[returned].params.is_empty() || !is_plain_function(file.hir, returned) {
        return None;
    }
    let wrapper = evaluator.describe(returned)?;
    let references = evaluator.outer_names.iter().map(|_| GET_OWN_PROPERTY_NAMES);
    let entry = TableEntry {
        shape: Shape::Wrapper(wrapper),
        references: references.collect(),
    };
    let found = CanonicalFunction {
        bytes: Vec::new(),
        outer_names: evaluator.outer_names,
        inner_functions: vec![function, returned],
        globals: evaluator.globals,
    };
    Some((entry, found))
}

fn is_true(value: Value) -> Evaluated<bool> {
    match value {
        Value::Undefined | Value::Null => Ok(false),
        Value::Boolean(value) => Ok(value),
        Value::Number(number) => Ok(number != 0.0 && !number.is_nan()),
        Value::Wrapped
        | Value::BodyInLiteral
        | Value::NamesOfLiteral
        | Value::Module
        | Value::ListOfThrown
        | Value::Function(_) => Ok(true),
        Value::NameOfBody
        | Value::FirstExports
        | Value::Exports
        | Value::AnswerOfBody
        | Value::Thrown => Err(Stop::Unknown),
    }
}

fn is_nullish(value: Value) -> Evaluated<bool> {
    match value {
        Value::Undefined | Value::Null => Ok(true),
        Value::Boolean(_) | Value::Number(_) | Value::NameOfBody => Ok(false),
        _ => is_true(value).map(|_| false),
    }
}

fn is_equal(left: Value, right: Value, is_strict: bool) -> Evaluated<bool> {
    let is_primitive = |value| {
        matches!(
            value,
            Value::Undefined | Value::Null | Value::Boolean(_) | Value::Number(_)
        )
    };
    match (left, right) {
        (Value::Undefined | Value::Null, _) | (_, Value::Undefined | Value::Null) => {
            let are_nullish = is_nullish(left)? && is_nullish(right)?;
            Ok(are_nullish && (!is_strict || left == right))
        }
        _ if is_strict && is_primitive(left) && is_primitive(right) => Ok(left == right),
        _ => Err(Stop::Unknown),
    }
}

impl Evaluator<'_, '_> {
    fn call_wrapper(&mut self, function: FnId) -> Option<FnId> {
        let hir = self.file.hir;
        for (parameter, index) in hir[function].params.iter().zip(0..) {
            let parameter = hir[parameter];
            if parameter.flags.contains(Flags::REST) || parameter.default.is_some() {
                return None;
            }
            let value = match index {
                0 => Value::Wrapped,
                _ => Value::Undefined,
            };
            self.declare(Decl::Param(parameter.pat), parameter.pat, value)
                .ok()?;
        }
        let returned = match hir[function].body {
            FnBody::None => return None,
            FnBody::Expr(value) => self.evaluate(value),
            FnBody::Block(statements) => self
                .run_statements(statements)
                .map(|returned| returned.unwrap_or(Value::Undefined)),
        };
        let Ok(Value::Function(returned)) = returned else {
            return None;
        };
        self.variables_of_wrapper = self.variables.len();
        Some(returned)
    }

    fn describe(&mut self, returned: FnId) -> Option<Wrapper> {
        let before = self.variables.clone();
        let mut first = self.run(returned, &before, Some(EndOfBody::Returns))?;
        let call = first.call.take()?;
        let is_commonjs = (call.arguments.iter())
            .any(|argument| matches!(argument, Value::Module | Value::FirstExports));
        let (kind, answer) = match is_commonjs {
            true => (WrapperKind::CommonJs, Value::Exports),
            false => (WrapperKind::Esm, Value::AnswerOfBody),
        };
        let answer_of_half = match kind {
            WrapperKind::CommonJs => Value::Exports,
            WrapperKind::Esm => Value::Undefined,
        };
        let keeps_exports = (first.variables.iter()).any(|entry| entry.1 == Value::Exports);
        if first.answer != Ok(answer)
            || keeps_exports
            || !self.only_answers(returned, &first.variables, Ok(answer))
            || !self.only_answers(returned, &call.variables, Ok(answer_of_half))
        {
            return None;
        }
        let thrown = self.run(returned, &before, Some(EndOfBody::Throws))?;
        if thrown.answer != Err(Value::Thrown) {
            return None;
        }
        let after_throw = if self.only_answers(returned, &thrown.variables, Ok(answer_of_half)) {
            AfterThrow::ReturnsPartialExports
        } else if self.only_answers(returned, &thrown.variables, Err(Value::Thrown)) {
            AfterThrow::ThrowsAgain
        } else if self.starts_anew(returned, &thrown.variables, &first, &call) {
            AfterThrow::RunsBodyAgain
        } else {
            return None;
        };
        let mut arguments = [WrapperArgument::Undefined; 3];
        if is_commonjs {
            if call.arguments.len() > arguments.len() {
                return None;
            }
            for (argument, &value) in arguments.iter_mut().zip(&call.arguments) {
                *argument = match value {
                    Value::Undefined => WrapperArgument::Undefined,
                    Value::FirstExports => WrapperArgument::Exports,
                    Value::Module => WrapperArgument::Module,
                    _ => return None,
                };
            }
        }
        Some(Wrapper {
            kind,
            takes_literal: call.is_in_literal,
            after_throw,
            exports: self.exports,
            arguments,
        })
    }

    fn run(&mut self, returned: FnId, before: &Variables, end: Option<EndOfBody>) -> Option<Run> {
        self.variables.clone_from(before);
        self.body = end.map(|end| CalledBody {
            end,
            has_made_module: false,
        });
        self.call = None;
        let evaluated = match self.file.hir[returned].body {
            FnBody::None => return None,
            FnBody::Expr(value) => self.evaluate(value),
            FnBody::Block(statements) => self
                .run_statements(statements)
                .map(|returned| returned.unwrap_or(Value::Undefined)),
        };
        let answer = match evaluated {
            Ok(value) => Ok(value),
            Err(Stop::Throw(value)) => Err(value),
            Err(Stop::Unknown) => return None,
        };
        self.variables.truncate(self.variables_of_wrapper);
        Some(Run {
            answer,
            variables: self.variables.clone(),
            call: self.call.take(),
        })
    }

    fn only_answers(
        &mut self,
        returned: FnId,
        variables: &Variables,
        answer: Result<Value, Value>,
    ) -> bool {
        let run = self.run(returned, variables, None);
        run.is_some_and(|run| run.answer == answer && run.variables == *variables)
    }

    fn starts_anew(
        &mut self,
        returned: FnId,
        variables: &Variables,
        first: &Run,
        call: &CallOfBody,
    ) -> bool {
        let keeps_something = variables.iter().any(|&(_, value)| {
            matches!(
                value,
                Value::Module | Value::FirstExports | Value::Exports | Value::AnswerOfBody
            )
        });
        let Some(again) = self.run(returned, variables, Some(EndOfBody::Returns)) else {
            return false;
        };
        let is_as_first = again.answer == first.answer
            && again.variables == first.variables
            && again.call.is_some_and(|again| {
                again.is_in_literal == call.is_in_literal
                    && again.arguments == call.arguments
                    && again.variables == call.variables
            });
        !keeps_something
            && is_as_first
            && self
                .run(returned, variables, Some(EndOfBody::Throws))
                .is_some_and(|run| run.answer == Err(Value::Thrown) && run.variables == *variables)
    }

    fn declare(&mut self, declaration: Decl, pattern: PatId, value: Value) -> Evaluated<()> {
        let PatKind::Ident(_) = self.file.hir[pattern].kind else {
            return Err(Stop::Unknown);
        };
        let symbol = self.file.bound.declared_symbol(declaration);
        if symbol.is_none() || self.file.bound.is_visible_to_eval(symbol) {
            return Err(Stop::Unknown);
        }
        match self.variables.iter_mut().find(|entry| entry.0 == symbol) {
            Some(entry) => entry.1 = value,
            None => self.variables.push((symbol, value)),
        }
        Ok(())
    }

    fn holds_variable(&self, pattern: PatId) -> bool {
        let symbol = self.file.bound.declared_symbol(Decl::Var(pattern));
        self.variables.iter().any(|entry| entry.0 == symbol)
    }

    fn run_statements(&mut self, statements: IdList<StmtId>) -> Evaluated<Option<Value>> {
        for statement in self.file.hir.ids(statements) {
            if let Some(returned) = self.run_statement(statement)? {
                return Ok(Some(returned));
            }
        }
        Ok(None)
    }

    fn run_statement(&mut self, statement: StmtId) -> Evaluated<Option<Value>> {
        let hir = self.file.hir;
        if !bun_core::StackCheck::init().is_safe_to_recurse() {
            return Err(Stop::Unknown);
        }
        match hir[statement].kind {
            StmtKind::Empty => Ok(None),
            StmtKind::Expr(value) => self.evaluate(value).map(|_| None),
            StmtKind::Return(value) if value.is_none() => Ok(Some(Value::Undefined)),
            StmtKind::Return(value) => self.evaluate(value).map(Some),
            StmtKind::Throw(value) => {
                let value = self.evaluate(value)?;
                Err(Stop::Throw(value))
            }
            StmtKind::Block(statements) => self.run_statements(statements),
            StmtKind::If { test, yes, no } => {
                let test = self.evaluate(test)?;
                match is_true(test)? {
                    true => self.run_statement(yes),
                    false if no.is_some() => self.run_statement(no),
                    false => Ok(None),
                }
            }
            StmtKind::Var(declarations) => {
                for declaration in declarations.iter() {
                    let (pattern, init) = (hir[declaration].pat, hir[declaration].init);
                    let value = match init.some() {
                        Some(init) => self.evaluate(init)?,
                        None if hir[declaration].kind == VarKind::Var
                            && self.holds_variable(pattern) =>
                        {
                            continue;
                        }
                        None => Value::Undefined,
                    };
                    self.declare(Decl::Var(pattern), pattern, value)?;
                }
                Ok(None)
            }
            StmtKind::Try {
                block,
                param,
                handler,
                finalizer,
            } if handler.is_some() && finalizer.is_none() => match self.run_statement(block) {
                Err(Stop::Throw(thrown)) => {
                    self.bind_thrown(param, thrown)?;
                    self.run_statement(handler)
                }
                completed => completed,
            },
            _ => Err(Stop::Unknown),
        }
    }

    fn bind_thrown(&mut self, parameter: VarDeclId, thrown: Value) -> Evaluated<()> {
        if parameter.is_none() {
            return Ok(());
        }
        let pattern = self.file.hir[parameter].pat;
        self.declare(Decl::Var(pattern), pattern, thrown)
    }

    fn find_variable(&mut self, name: ExprId) -> Option<&mut Value> {
        let bound = self.file.bound;
        if !has_fixed_binding(bound, name) {
            return None;
        }
        let Binding::Symbol(symbol) = bound.binding(name) else {
            return None;
        };
        let mut variables = self.variables.iter_mut();
        let found = variables.find(|entry| entry.0 == symbol);
        found.map(|entry| &mut entry.1)
    }

    fn evaluate(&mut self, expression: ExprId) -> Evaluated<Value> {
        let hir = self.file.hir;
        let expression = hir.skip_type_assertions(expression);
        if !bun_core::StackCheck::init().is_safe_to_recurse() {
            return Err(Stop::Unknown);
        }
        match self.file.decisions.decision(expression) {
            Decision::Unknown => {}
            Decision::Constant(Constant::Undefined) => return Ok(Value::Undefined),
            Decision::Constant(Constant::Null) => return Ok(Value::Null),
            Decision::Constant(Constant::Boolean(value)) => return Ok(Value::Boolean(value)),
            Decision::Constant(Constant::Number(value)) => return Ok(Value::Number(value)),
            _ => return Err(Stop::Unknown),
        }
        match hir[expression].kind {
            ExprKind::Null => Ok(Value::Null),
            ExprKind::True => Ok(Value::Boolean(true)),
            ExprKind::False => Ok(Value::Boolean(false)),
            ExprKind::Number(number) => Ok(Value::Number(hir.numbers[number as usize])),
            ExprKind::Fn(function) => Ok(Value::Function(function)),
            _ if is_global_undefined(hir, self.file.bound, expression) => Ok(Value::Undefined),
            ExprKind::Ident(_) => match self.find_variable(expression) {
                Some(value) => Ok(*value),
                None => Err(Stop::Unknown),
            },
            ExprKind::Object(properties) => {
                let [property] = properties.iter().collect::<SmallVec<[_; 2]>>()[..] else {
                    return Err(Stop::Unknown);
                };
                let property = hir[property];
                let PropKey::Name(name) = property.key else {
                    return Err(Stop::Unknown);
                };
                let is_plain = property.kind == PropKind::Init
                    && !hir::is_proto_setter(&property)
                    && matches!(hir[property.value].kind, ExprKind::Object(held) if held.is_empty());
                let is_first = self.call.is_none()
                    && (self.body.as_mut())
                        .is_some_and(|body| !core::mem::replace(&mut body.has_made_module, true));
                let holds_module = |entry: &(SymbolId, Value)| entry.1 == Value::Module;
                if !is_plain || !is_first || self.variables.iter().any(holds_module) {
                    return Err(Stop::Unknown);
                }
                match *self.exports.get_or_insert(name) == name {
                    true => Ok(Value::Module),
                    false => Err(Stop::Unknown),
                }
            }
            ExprKind::Array(elements) => {
                let mut elements = hir.ids(elements);
                let (Some(only), None) = (elements.next(), elements.next()) else {
                    return Err(Stop::Unknown);
                };
                match self.evaluate(only)? {
                    Value::Thrown => Ok(Value::ListOfThrown),
                    _ => Err(Stop::Unknown),
                }
            }
            ExprKind::Unary {
                op: UnOp::Not,
                operand,
            } => {
                let operand = self.evaluate(operand)?;
                Ok(Value::Boolean(!is_true(operand)?))
            }
            ExprKind::Unary {
                op: UnOp::Void,
                operand,
            } => self.evaluate(operand).map(|_| Value::Undefined),
            ExprKind::Binary { op, left, right } => self.evaluate_binary(op, left, right),
            ExprKind::Cond { test, branches } => {
                let branches = hir.branches(branches);
                let test = self.evaluate(test)?;
                match is_true(test)? {
                    true => self.evaluate(branches.yes),
                    false => self.evaluate(branches.no),
                }
            }
            ExprKind::Assign { op, target, value } => {
                let held = *self.find_variable(target).ok_or(Stop::Unknown)?;
                let is_stored = match op {
                    None => true,
                    Some(BinOp::Or) => !is_true(held)?,
                    Some(BinOp::And) => is_true(held)?,
                    Some(BinOp::Nullish) => is_nullish(held)?,
                    Some(_) => return Err(Stop::Unknown),
                };
                if !is_stored {
                    return Ok(held);
                }
                let value = self.evaluate(value)?;
                *self.find_variable(target).ok_or(Stop::Unknown)? = value;
                Ok(value)
            }
            ExprKind::Dot { chain, .. } | ExprKind::Index { chain, .. } => match chain {
                Chain::No => self.evaluate_member(expression).map(|found| found.1),
                _ => Err(Stop::Unknown),
            },
            ExprKind::Call(call) => self.evaluate_call(call),
            _ => Err(Stop::Unknown),
        }
    }

    fn evaluate_binary(&mut self, op: BinOp, left: ExprId, right: ExprId) -> Evaluated<Value> {
        let held = self.evaluate(left)?;
        match op {
            BinOp::Comma => self.evaluate(right),
            BinOp::And if !is_true(held)? => Ok(held),
            BinOp::Or if is_true(held)? => Ok(held),
            BinOp::Nullish if !is_nullish(held)? => Ok(held),
            BinOp::And | BinOp::Or | BinOp::Nullish => self.evaluate(right),
            BinOp::EqEq | BinOp::EqEqEq | BinOp::NotEq | BinOp::NotEqEq => {
                let compared = self.evaluate(right)?;
                let is_strict = matches!(op, BinOp::EqEqEq | BinOp::NotEqEq);
                let is_negated = matches!(op, BinOp::NotEq | BinOp::NotEqEq);
                let is_same = is_equal(held, compared, is_strict)?;
                Ok(Value::Boolean(is_same != is_negated))
            }
            _ => Err(Stop::Unknown),
        }
    }

    /// The object and the member.
    fn evaluate_member(&mut self, member: ExprId) -> Evaluated<(Value, Value)> {
        let hir = self.file.hir;
        let (object, key) = hir.member_key(member).ok_or(Stop::Unknown)?;
        let object = self.evaluate(object)?;
        let found = match (object, key) {
            (Value::Module, MemberKey::Name(name)) if self.exports == Some(name) => {
                match self.body.is_some() && self.call.is_none() {
                    true => Value::FirstExports,
                    false => Value::Exports,
                }
            }
            (Value::Wrapped | Value::NamesOfLiteral | Value::ListOfThrown, _) => {
                let ExprKind::Index { index, .. } = hir[member].kind else {
                    return Err(Stop::Unknown);
                };
                match (object, self.evaluate(index)?) {
                    (Value::Wrapped, Value::NameOfBody) => Value::BodyInLiteral,
                    (Value::NamesOfLiteral, Value::Number(0.0)) => Value::NameOfBody,
                    (Value::ListOfThrown, Value::Number(0.0)) => Value::Thrown,
                    _ => return Err(Stop::Unknown),
                }
            }
            _ => return Err(Stop::Unknown),
        };
        Ok((object, found))
    }

    fn lists_names(&mut self, callee: ExprId) -> bool {
        let (hir, bound) = (self.file.hir, self.file.bound);
        match hir[callee].kind {
            ExprKind::Ident(_) if self.find_variable(callee).is_none() => {
                match bound.binding(callee) {
                    Binding::Symbol(symbol) if has_fixed_binding(bound, callee) => {
                        let name = OuterName::Symbol(symbol);
                        if !self.outer_names.contains(&name) {
                            self.outer_names.push(name);
                        }
                        true
                    }
                    _ => false,
                }
            }
            ExprKind::Dot { obj, .. } => {
                let mut lists = LISTS_OF_NAMES.iter();
                let is_list = lists.any(|path| names_global(self.file, callee, path));
                if is_list && !self.globals.contains(&obj) {
                    self.globals.push(obj);
                }
                is_list
            }
            _ => false,
        }
    }

    fn evaluate_call(&mut self, call: hir::CallId) -> Evaluated<Value> {
        let hir = self.file.hir;
        let site = hir[call];
        let callee = hir.skip_type_assertions(site.callee);
        if site.chain != Chain::No {
            return Err(Stop::Unknown);
        }
        let called = match hir[callee].kind {
            ExprKind::Dot {
                obj,
                name: known::call,
                chain: Chain::No,
                ..
            } => Some((self.evaluate(obj)?, true)),
            ExprKind::Ident(_) => self.find_variable(callee).map(|held| (*held, false)),
            ExprKind::Dot { .. } => None,
            _ => Some((self.evaluate(callee)?, false)),
        };
        let mut arguments: SmallVec<[Value; 3]> = SmallVec::new();
        for argument in hir.ids(site.args) {
            if let ExprKind::Spread(_) = hir[argument].kind {
                return Err(Stop::Unknown);
            }
            arguments.push(self.evaluate(argument)?);
        }
        let Some((called, takes_receiver)) = called else {
            return match arguments[..] {
                [Value::Wrapped] if self.lists_names(callee) => Ok(Value::NamesOfLiteral),
                _ => Err(Stop::Unknown),
            };
        };
        if takes_receiver && !arguments.is_empty() {
            arguments.remove(0);
        }
        let is_in_literal = match called {
            Value::Wrapped => false,
            Value::BodyInLiteral => true,
            _ => return Err(Stop::Unknown),
        };
        let Some(CalledBody { end, .. }) = self.body else {
            return Err(Stop::Unknown);
        };
        if self.call.is_some() {
            return Err(Stop::Unknown);
        }
        let mut variables = self.variables.clone();
        variables.truncate(self.variables_of_wrapper);
        self.call = Some(CallOfBody {
            is_in_literal,
            arguments,
            variables,
        });
        match end {
            EndOfBody::Returns => Ok(Value::AnswerOfBody),
            EndOfBody::Throws => Err(Stop::Throw(Value::Thrown)),
        }
    }
}
