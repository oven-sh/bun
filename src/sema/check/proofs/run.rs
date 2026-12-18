//! Runs a function to find inputs for which a predicate is false. Whatever isn't exactly what JavaScript does ends the
//! run, so what is found is real.

use super::ir::*;
use std::cell::RefCell;
use std::rc::Rc;

#[derive(Clone, Debug)]
pub(super) enum Value {
    Number(f64),
    /// UTF-16
    String(Rc<[u16]>),
    Boolean(bool),
    Undefined,
    Null,
    Array(Rc<RefCell<Vec<Value>>>),
    Object(Rc<Vec<(Rc<str>, Value)>>),
    /// With the call that it was made in.
    Lambda(Rc<Lambda>, u32),
    /// What a function returns that isn't known. Using it ends the run.
    Opaque,
}

impl Value {
    fn of(literal: &Literal) -> Value {
        match literal {
            Literal::Number(it) => Value::Number(f64::from_bits(*it)),
            Literal::String(it) => text(it),
            Literal::Boolean(it) => Value::Boolean(*it),
            Literal::Undefined => Value::Undefined,
            Literal::Null => Value::Null,
        }
    }
}

/// Why a run ends early.
pub(super) enum Stop {
    /// It throws, so there is no result.
    Throws,
    /// It does something that isn't understood here, or takes too long.
    Unknown,
    /// This argument isn't what the callee takes.
    Refused {
        callee: usize,
        predicate: Rc<str>,
        at: (u32, u32),
        args: Vec<Value>,
    },
}

enum Flow {
    Next,
    Break,
    Continue,
    Return(Value),
}

type Run<T> = Result<T, Stop>;

const MAX_DEPTH: u32 = 60;
const MAX_LENGTH: usize = 10_000;

pub(super) struct Runner<'a> {
    pub(super) program: &'a Program,
    pub(super) fuel: u32,
    pub(super) depth: u32,
    /// The call that is running, and how many there have been.
    call: u32,
    calls: u32,
}

type Frame = Vec<Value>;

#[optimize(size)]
pub(super) fn text(value: &str) -> Value {
    Value::String(value.encode_utf16().collect())
}

pub(super) fn same_value_zero(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a == b || a.is_nan() && b.is_nan(),
        _ => strictly_equal(a, b),
    }
}

fn strictly_equal(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(a), Value::Number(b)) => a == b,
        (Value::String(a), Value::String(b)) => a == b,
        (Value::Boolean(a), Value::Boolean(b)) => a == b,
        (Value::Undefined, Value::Undefined) | (Value::Null, Value::Null) => true,
        (Value::Array(a), Value::Array(b)) => Rc::ptr_eq(a, b),
        (Value::Object(a), Value::Object(b)) => Rc::ptr_eq(a, b),
        _ => false,
    }
}

#[optimize(size)]
pub(super) fn is_truthy(value: &Value) -> bool {
    match value {
        Value::Number(it) => !it.is_nan() && *it != 0.0,
        Value::String(it) => !it.is_empty(),
        Value::Boolean(it) => *it,
        Value::Undefined | Value::Null => false,
        _ => true,
    }
}

fn to_int32(value: f64) -> i32 {
    if !value.is_finite() {
        return 0;
    }
    let modulo = value.trunc().rem_euclid(4294967296.0);
    modulo as u32 as i32
}

/// `Math.round`
fn round(value: f64) -> f64 {
    let floor = value.floor();
    let rounded = if value - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    };
    // -0.2 and -0.5 become -0.
    if rounded == 0.0 {
        0f64.copysign(value)
    } else {
        rounded
    }
}

/// The place that an index of `slice` stands for.
fn relative(value: Option<&Value>, length: usize, default: usize) -> Run<usize> {
    Ok(match value {
        None | Some(Value::Undefined) => default,
        Some(Value::Number(it)) => {
            let it = if it.is_nan() { 0.0 } else { it.trunc() };
            let length = length as f64;
            let place = if it < 0.0 { it + length } else { it };
            place.clamp(0.0, length) as usize
        }
        _ => return Err(Stop::Unknown),
    })
}

impl Runner<'_> {
    #[optimize(size)]
    fn step(&mut self) -> Run<()> {
        self.fuel = self.fuel.checked_sub(1).ok_or(Stop::Unknown)?;
        Ok(())
    }

    /// Calls `function`, and returns the variables as it leaves them. Its parameters are those that it was given.
    #[optimize(size)]
    pub(super) fn call(&mut self, function: &Function, args: &[Value]) -> Run<(Value, Frame)> {
        let mut frame = vec![Value::Undefined; function.variables.len()];
        for (index, &param) in function.params.iter().enumerate() {
            frame[param] = args.get(index).cloned().unwrap_or(Value::Undefined);
        }
        let given = frame.clone();
        // The code of an async function runs the same up to what it awaits. The result isn't the same.
        let body = function
            .body
            .as_ref()
            .filter(|_| function.is_plain || self.depth == 0);
        let body = body.ok_or(Stop::Unknown)?;
        self.depth += 1;
        if self.depth > MAX_DEPTH {
            self.depth -= 1;
            return Err(Stop::Unknown);
        }
        self.calls += 1;
        let outer = std::mem::replace(&mut self.call, self.calls);
        let flow = self.all(function, &mut frame, body);
        self.call = outer;
        self.depth -= 1;
        let result = match flow? {
            Flow::Return(value) => value,
            _ => Value::Undefined,
        };
        Ok((result, given))
    }

    /// Whether `predicate` holds for `value`.
    #[optimize(size)]
    pub(super) fn holds(
        &mut self,
        function: &Function,
        frame: &mut Frame,
        predicate: &Predicate,
        value: &Value,
    ) -> Run<bool> {
        frame[predicate.binder] = value.clone();
        if matches!(value, Value::Opaque) {
            return Err(Stop::Unknown);
        }
        // A call in a condition isn't one that the function makes.
        let result = self.known(function, frame, &predicate.body);
        Ok(is_truthy(&result.map_err(|_| Stop::Unknown)?))
    }

    /// The first predicate on a parameter that isn't true.
    #[optimize(size)]
    pub(super) fn refused(&mut self, function: &Function, args: &[Value]) -> Run<Option<Rc<str>>> {
        let has_predicates = |it: &&usize| !function.variables[**it].predicates.is_empty();
        if function.params.iter().find(has_predicates).is_none() {
            return Ok(None);
        }
        let mut frame = vec![Value::Undefined; function.variables.len()];
        for (index, &param) in function.params.iter().enumerate() {
            frame[param] = args.get(index).cloned().unwrap_or(Value::Undefined);
        }
        for (index, &param) in function.params.iter().enumerate() {
            let value = args.get(index).cloned().unwrap_or(Value::Undefined);
            let variable = &function.variables[param];
            if variable.can_miss && matches!(value, Value::Undefined) {
                continue;
            }
            for predicate in &variable.predicates {
                if !self.holds(function, &mut frame, predicate, &value)? {
                    return Ok(Some(Rc::clone(&predicate.text)));
                }
            }
        }
        Ok(None)
    }

    fn all(&mut self, of: &Function, frame: &mut Frame, list: &[Stmt]) -> Run<Flow> {
        for stmt in list {
            match self.stmt(of, frame, stmt)? {
                Flow::Next => {}
                other => return Ok(other),
            }
        }
        Ok(Flow::Next)
    }

    #[optimize(size)]
    fn stmt(&mut self, of: &Function, frame: &mut Frame, stmt: &Stmt) -> Run<Flow> {
        self.step()?;
        Ok(match stmt {
            Stmt::Expr(e) => {
                self.expr(of, frame, e)?;
                Flow::Next
            }
            Stmt::Declare(variable, None, _) if of.variables[*variable].is_var => Flow::Next,
            Stmt::Declare(variable, value, _) => {
                frame[*variable] = match value {
                    Some(value) => self.expr(of, frame, value)?,
                    None => Value::Undefined,
                };
                Flow::Next
            }
            Stmt::Return(value) => Flow::Return(match value {
                Some(value) => self.expr(of, frame, value)?,
                None => Value::Undefined,
            }),
            Stmt::If(test, yes, no) => {
                let test = self.known(of, frame, test)?;
                self.all(of, frame, if is_truthy(&test) { yes } else { no })?
            }
            Stmt::Loop {
                runs_first,
                test,
                update,
                body,
            } => {
                let mut is_first = *runs_first;
                loop {
                    self.step()?;
                    if let Some(test) = test
                        && !std::mem::take(&mut is_first)
                        && !is_truthy(&self.known(of, frame, test)?)
                    {
                        return Ok(Flow::Next);
                    }
                    match self.all(of, frame, body)? {
                        Flow::Next | Flow::Continue => {}
                        Flow::Break => return Ok(Flow::Next),
                        result => return Ok(result),
                    }
                    if let Some(update) = update {
                        self.expr(of, frame, update)?;
                    }
                }
            }
            Stmt::Break => Flow::Break,
            Stmt::Continue => Flow::Continue,
            Stmt::Throw => return Err(Stop::Throws),
            Stmt::Try(block, handler, finalizer) => {
                let mut result = self.all(of, frame, block);
                if let (Err(Stop::Throws), Some((variable, handler))) = (&result, handler) {
                    if let Some(variable) = variable {
                        frame[*variable] = Value::Opaque;
                    }
                    result = self.all(of, frame, handler);
                }
                if matches!(result, Ok(_) | Err(Stop::Throws)) {
                    self.all(of, frame, finalizer)?;
                }
                result?
            }
        })
    }

    fn number(&mut self, of: &Function, frame: &mut Frame, e: &Expr) -> Run<f64> {
        match self.expr(of, frame, e)? {
            Value::Number(it) => Ok(it),
            Value::Undefined => Ok(f64::NAN),
            _ => Err(Stop::Unknown),
        }
    }

    fn known(&mut self, of: &Function, frame: &mut Frame, e: &Expr) -> Run<Value> {
        match self.expr(of, frame, e)? {
            Value::Opaque => Err(Stop::Unknown),
            value => Ok(value),
        }
    }

    #[optimize(size)]
    pub(super) fn expr(&mut self, of: &Function, frame: &mut Frame, e: &Expr) -> Run<Value> {
        self.step()?;
        Ok(match e {
            Expr::Literal(it) => Value::of(it),
            Expr::Variable(it) => match &frame[*it] {
                Value::Opaque => return Err(Stop::Unknown),
                value => value.clone(),
            },
            Expr::Narrow(_, e) => self.expr(of, frame, e)?,
            Expr::Minus(e) => Value::Number(-self.number(of, frame, e)?),
            Expr::Not(e) => Value::Boolean(!is_truthy(&self.known(of, frame, e)?)),
            Expr::And(a, b) => {
                let a = self.known(of, frame, a)?;
                if !is_truthy(&a) {
                    return Ok(a);
                }
                self.expr(of, frame, b)?
            }
            Expr::Or(a, b) => {
                let a = self.known(of, frame, a)?;
                if is_truthy(&a) {
                    return Ok(a);
                }
                self.expr(of, frame, b)?
            }
            Expr::Conditional(parts) => {
                let test = self.known(of, frame, &parts.0)?;
                let part = if is_truthy(&test) { &parts.1 } else { &parts.2 };
                self.expr(of, frame, part)?
            }
            Expr::Binary(op, a, b) => {
                let a = self.known(of, frame, a)?;
                let b = self.known(of, frame, b)?;
                binary(*op, &a, &b)?
            }
            Expr::Index(list, index) => {
                let list = self.expr(of, frame, list)?;
                let index = self.expr(of, frame, index)?;
                element(&list, &index)?
            }
            Expr::Property(object, name) => match self.expr(of, frame, object)? {
                Value::Object(all) => {
                    let found = all.iter().find(|it| it.0 == *name);
                    found.map_or(Value::Undefined, |it| it.1.clone())
                }
                Value::Undefined | Value::Null => return Err(Stop::Throws),
                _ => return Err(Stop::Unknown),
            },
            Expr::Array(parts) => {
                let mut all = Vec::new();
                for (part, is_spread) in parts {
                    match (self.expr(of, frame, part)?, is_spread) {
                        (value, false) => all.push(value),
                        (Value::Array(more), true) => all.extend(more.borrow().iter().cloned()),
                        _ => return Err(Stop::Unknown),
                    }
                    if all.len() > MAX_LENGTH {
                        return Err(Stop::Unknown);
                    }
                }
                array(all)
            }
            Expr::Object(parts) => {
                let mut all: Vec<(Rc<str>, Value)> = Vec::new();
                for (name, part) in parts {
                    let value = self.expr(of, frame, part)?;
                    all.retain(|it| it.0 != *name);
                    all.push((Rc::clone(name), value));
                }
                Value::Object(Rc::new(all))
            }
            Expr::Lambda(it) => Value::Lambda(Rc::clone(it), self.call),
            Expr::Assign {
                target,
                value,
                gives_old,
                ..
            } => {
                let new = self.expr(of, frame, value)?;
                let old = std::mem::replace(&mut frame[*target], new.clone());
                if *gives_old { old } else { new }
            }
            Expr::SetIndex(parts) => {
                let list = self.expr(of, frame, &parts.0)?;
                let index = self.number(of, frame, &parts.1)?;
                let value = self.expr(of, frame, &parts.2)?;
                let Value::Array(list) = list else {
                    return Err(Stop::Unknown);
                };
                let mut list = list.borrow_mut();
                match list.get_mut(index as usize) {
                    Some(place) if index >= 0.0 && index.fract() == 0.0 => *place = value.clone(),
                    _ => return Err(Stop::Unknown),
                }
                value
            }
            Expr::Library(function, args) => self.library(of, frame, *function, args)?,
            Expr::Call { callee, args, at } => {
                let mut values = Vec::new();
                for arg in args {
                    values.push(self.expr(of, frame, arg)?);
                }
                let callee_of = &self.program.functions[*callee];
                if let Some(predicate) = self.refused(callee_of, &values)? {
                    // That is reported where it's written.
                    if self.depth > 1 {
                        return Err(Stop::Unknown);
                    }
                    return Err(Stop::Refused {
                        callee: *callee,
                        predicate,
                        at: *at,
                        args: values,
                    });
                }
                match callee_of.body {
                    Some(_) if callee_of.is_plain => self.call(callee_of, &values)?.0,
                    _ => Value::Opaque,
                }
            }
            Expr::Await(_, e) => {
                self.expr(of, frame, e)?;
                Value::Opaque
            }
            Expr::Never(e) => {
                self.expr(of, frame, e)?;
                return Err(Stop::Unknown);
            }
            Expr::Shown(parts) => {
                for part in parts {
                    self.expr(of, frame, part)?;
                }
                Value::Undefined
            }
            Expr::Unknown { parts, .. } => {
                for part in parts {
                    self.expr(of, frame, part)?;
                }
                return Err(Stop::Unknown);
            }
            Expr::Given(_) | Expr::Constant(..) | Expr::Opaque(_) => return Err(Stop::Unknown),
        })
    }

    #[optimize(size)]
    fn apply(
        &mut self,
        of: &Function,
        frame: &mut Frame,
        lambda: &Value,
        args: [&Value; 2],
    ) -> Run<Value> {
        // Its variables are those of the call that it was made in.
        let Value::Lambda(lambda, call) = lambda else {
            return Err(Stop::Unknown);
        };
        if *call != self.call {
            return Err(Stop::Unknown);
        }
        for (&param, arg) in lambda.params.iter().zip(args) {
            frame[param] = arg.clone();
        }
        self.expr(of, frame, &lambda.body)
    }

    #[optimize(size)]
    fn library(
        &mut self,
        of: &Function,
        frame: &mut Frame,
        function: Library,
        args: &[Expr],
    ) -> Run<Value> {
        // One that was made before can be about another turn of a loop.
        if function.takes_callback() && !matches!(args.get(1), Some(Expr::Lambda(_))) {
            return Err(Stop::Unknown);
        }
        let mut values = Vec::new();
        for arg in args {
            values.push(self.known(of, frame, arg)?);
        }
        let first = values.first().ok_or(Stop::Unknown)?.clone();
        let second = values.get(1);
        let number = |of_number: &dyn Fn(f64) -> f64| match (&first, values.len()) {
            (Value::Number(it), 1) => Ok(Value::Number(of_number(*it))),
            (Value::Undefined, 1) => Ok(Value::Number(f64::NAN)),
            _ => Err(Stop::Unknown),
        };
        let numbers = || -> Run<Vec<f64>> {
            let all = values.iter().map(|it| match it {
                Value::Number(it) => Ok(*it),
                _ => Err(Stop::Unknown),
            });
            all.collect()
        };
        if matches!(first, Value::Undefined | Value::Null)
            && !matches!(
                function,
                Library::Floor
                    | Library::Ceil
                    | Library::Trunc
                    | Library::Round
                    | Library::Abs
                    | Library::Sign
                    | Library::Min
                    | Library::Max
                    | Library::IsInteger
                    | Library::IsSafeInteger
                    | Library::IsFinite
                    | Library::IsNaN
            )
        {
            return Err(Stop::Throws);
        }
        Ok(match function {
            Library::Floor => number(&f64::floor)?,
            Library::Ceil => number(&f64::ceil)?,
            Library::Trunc => number(&f64::trunc)?,
            Library::Round => number(&round)?,
            Library::Abs => number(&f64::abs)?,
            Library::Sign => number(&|it| {
                if it == 0.0 || it.is_nan() {
                    it
                } else {
                    it.signum()
                }
            })?,
            Library::Min | Library::Max => {
                let all = numbers()?;
                if all.iter().any(|it| it.is_nan()) {
                    return Ok(Value::Number(f64::NAN));
                }
                let is_min = function == Library::Min;
                let start = if is_min {
                    f64::INFINITY
                } else {
                    f64::NEG_INFINITY
                };
                // `-0` is below 0.
                let is_less = |a: f64, b: f64| a < b || a == b && a.is_sign_negative();
                let pick = |a: f64, b: f64| if is_less(b, a) == is_min { b } else { a };
                Value::Number(all.into_iter().fold(start, pick))
            }
            Library::IsNaN => Value::Boolean(matches!(first, Value::Number(it) if it.is_nan())),
            Library::IsFinite => {
                Value::Boolean(matches!(first, Value::Number(it) if it.is_finite()))
            }
            Library::IsInteger => Value::Boolean(
                matches!(first, Value::Number(it) if it.is_finite() && it.fract() == 0.0),
            ),
            Library::IsSafeInteger => Value::Boolean(
                matches!(first, Value::Number(it) if it.fract() == 0.0 && it.abs() <= 9007199254740991.0),
            ),
            Library::Length => match &first {
                Value::String(it) => Value::Number(it.len() as f64),
                Value::Array(it) => Value::Number(it.borrow().len() as f64),
                _ => return Err(Stop::Unknown),
            },
            Library::Includes | Library::IndexOf => match (&first, second) {
                (Value::Array(all), Some(it)) if values.len() == 2 => {
                    let is_includes = function == Library::Includes;
                    let all = all.borrow();
                    let is_same = |value: &Value| match is_includes {
                        true => same_value_zero(value, it),
                        false => strictly_equal(value, it),
                    };
                    let place = all.iter().position(is_same);
                    match is_includes {
                        true => Value::Boolean(place.is_some()),
                        false => Value::Number(place.map_or(-1.0, |it| it as f64)),
                    }
                }
                (Value::String(all), Some(Value::String(part))) if values.len() == 2 => {
                    let place = match part.len() {
                        0 => Some(0),
                        length => (0..(all.len() + 1).saturating_sub(length))
                            .position(|at| all[at..].starts_with(part)),
                    };
                    match function {
                        Library::Includes => Value::Boolean(place.is_some()),
                        _ => Value::Number(place.map_or(-1.0, |it| it as f64)),
                    }
                }
                _ => return Err(Stop::Unknown),
            },
            Library::StartsWith | Library::EndsWith => match (&first, second) {
                (Value::String(all), Some(Value::String(part))) if values.len() == 2 => {
                    Value::Boolean(match function {
                        Library::StartsWith => all.starts_with(part),
                        _ => all.ends_with(part),
                    })
                }
                _ => return Err(Stop::Unknown),
            },
            Library::CharCodeAt => match (&first, second) {
                (Value::String(all), Some(Value::Number(at))) => {
                    let at = if at.is_nan() { 0.0 } else { at.trunc() };
                    let is_inside = at >= 0.0 && at < all.len() as f64;
                    Value::Number(match is_inside {
                        true => f64::from(all[at as usize]),
                        false => f64::NAN,
                    })
                }
                _ => return Err(Stop::Unknown),
            },
            Library::Slice => {
                let length = match &first {
                    Value::String(it) => it.len(),
                    Value::Array(it) => it.borrow().len(),
                    _ => return Err(Stop::Unknown),
                };
                let from = relative(second, length, 0)?;
                let to = relative(values.get(2), length, length)?.max(from);
                match &first {
                    Value::String(it) => Value::String(it[from..to].into()),
                    Value::Array(it) => array(it.borrow()[from..to].to_vec()),
                    _ => return Err(Stop::Unknown),
                }
            }
            Library::Concat => {
                let Value::Array(all) = &first else {
                    return Err(Stop::Unknown);
                };
                let mut all = all.borrow().clone();
                for more in &values[1..] {
                    match more {
                        Value::Array(more) => all.extend(more.borrow().iter().cloned()),
                        more => all.push(more.clone()),
                    }
                    if all.len() > MAX_LENGTH {
                        return Err(Stop::Unknown);
                    }
                }
                array(all)
            }
            Library::Push => {
                let Value::Array(all) = &first else {
                    return Err(Stop::Unknown);
                };
                let mut all = all.borrow_mut();
                all.extend(values[1..].iter().cloned());
                if all.len() > MAX_LENGTH {
                    return Err(Stop::Unknown);
                }
                Value::Number(all.len() as f64)
            }
            Library::Pop => match &first {
                Value::Array(all) => all.borrow_mut().pop().unwrap_or(Value::Undefined),
                _ => return Err(Stop::Unknown),
            },
            Library::Every | Library::Some | Library::Filter | Library::Map => {
                let (Value::Array(all), Some(lambda), 2) = (&first, second, values.len()) else {
                    return Err(Stop::Unknown);
                };
                let all = all.borrow().clone();
                let mut result = Vec::new();
                for (index, value) in all.iter().enumerate() {
                    let index = Value::Number(index as f64);
                    let given = self.apply(of, frame, lambda, [value, &index])?;
                    if matches!(given, Value::Opaque) {
                        return Err(Stop::Unknown);
                    }
                    match (function, is_truthy(&given)) {
                        (Library::Every, false) => return Ok(Value::Boolean(false)),
                        (Library::Some, true) => return Ok(Value::Boolean(true)),
                        (Library::Filter, true) => result.push(value.clone()),
                        (Library::Map, _) => result.push(given),
                        _ => {}
                    }
                }
                match function {
                    Library::Every => Value::Boolean(true),
                    Library::Some => Value::Boolean(false),
                    _ => array(result),
                }
            }
        })
    }
}

pub(super) fn array(all: Vec<Value>) -> Value {
    Value::Array(Rc::new(RefCell::new(all)))
}

#[optimize(size)]
fn element(list: &Value, index: &Value) -> Run<Value> {
    let Value::Number(at) = index else {
        return Err(Stop::Unknown);
    };
    let place = (*at >= 0.0 && at.fract() == 0.0 && *at < 4294967295.0).then_some(*at as usize);
    Ok(match list {
        Value::Array(all) => {
            let found = place.and_then(|it| all.borrow().get(it).cloned());
            found.unwrap_or(Value::Undefined)
        }
        Value::String(all) => {
            let found = place.and_then(|it| all.get(it).copied());
            found.map_or(Value::Undefined, |it| Value::String(Rc::new([it])))
        }
        Value::Undefined | Value::Null => return Err(Stop::Throws),
        _ => return Err(Stop::Unknown),
    })
}

#[optimize(size)]
fn binary(op: Binary, a: &Value, b: &Value) -> Run<Value> {
    match op {
        Binary::Eq => return Ok(Value::Boolean(strictly_equal(a, b))),
        Binary::Ne => return Ok(Value::Boolean(!strictly_equal(a, b))),
        _ => {}
    }
    if let (Value::String(a), Value::String(b)) = (a, b) {
        return Ok(match op {
            Binary::Add if a.len() + b.len() > MAX_LENGTH => return Err(Stop::Unknown),
            Binary::Add => Value::String([&**a, &**b].concat().into()),
            Binary::Lt => Value::Boolean(a < b),
            Binary::Le => Value::Boolean(a <= b),
            Binary::Gt => Value::Boolean(a > b),
            Binary::Ge => Value::Boolean(a >= b),
            _ => return Err(Stop::Unknown),
        });
    }
    let number = |value: &Value| match value {
        Value::Number(it) => Ok(*it),
        Value::Undefined => Ok(f64::NAN),
        _ => Err(Stop::Unknown),
    };
    let (a, b) = (number(a)?, number(b)?);
    let shift = to_int32(b) as u32 & 31;
    Ok(match op {
        Binary::Lt => Value::Boolean(a < b),
        Binary::Le => Value::Boolean(a <= b),
        Binary::Gt => Value::Boolean(a > b),
        Binary::Ge => Value::Boolean(a >= b),
        _ => Value::Number(match op {
            Binary::Add => a + b,
            Binary::Sub => a - b,
            Binary::Mul => a * b,
            Binary::Div => a / b,
            Binary::Rem => a % b,
            Binary::Shl => f64::from(to_int32(a).wrapping_shl(shift)),
            Binary::Shr => f64::from(to_int32(a) >> shift),
            Binary::UShr => f64::from(to_int32(a) as u32 >> shift),
            Binary::BitAnd => f64::from(to_int32(a) & to_int32(b)),
            Binary::BitOr => f64::from(to_int32(a) | to_int32(b)),
            _ => f64::from(to_int32(a) ^ to_int32(b)),
        }),
    })
}

// ───────────────────────────── inputs ─────────────────────────────

/// Values of `kind`, the simplest first. `seen`: the literals in the function.
#[optimize(size)]
fn inputs(kind: &Kind, seen: &[Literal], depth: u32) -> Option<Vec<Value>> {
    let mut all = Vec::new();
    match kind {
        Kind::Number => {
            let mut numbers = vec![0.0, 1.0, -1.0, 2.0];
            for it in seen {
                if let Literal::Number(bits) = it {
                    let it = f64::from_bits(*bits);
                    numbers.extend([it, it + 1.0, it - 1.0, -it]);
                }
            }
            numbers.extend([0.5, 3.0, 10.0, -2.0, f64::NAN, f64::INFINITY]);
            numbers.extend([
                f64::NEG_INFINITY,
                9007199254740992.0,
                -0.0,
                2147483648.0,
                4294967296.0,
                1e308,
            ]);
            for it in numbers {
                let is_known = |known: &Value| matches!(known, Value::Number(known) if known.to_bits() == it.to_bits());
                if !all.iter().any(is_known) {
                    all.push(Value::Number(it));
                }
            }
        }
        Kind::String => {
            all.extend(["", "a"].map(text));
            for it in seen {
                if let Literal::String(it) = it {
                    all.push(text(it));
                    all.push(text(&format!("{it}a")));
                }
            }
            all.extend(["b", "-", "--", " ", "é", "\u{212a}", "😀"].map(text));
        }
        Kind::Boolean => all.extend([true, false].map(Value::Boolean)),
        Kind::Literal(it) => all.push(Value::of(it)),
        Kind::Union(kinds) => {
            for it in kinds.iter() {
                all.extend(inputs(it, seen, depth)?);
            }
        }
        Kind::Array(of) => {
            all.push(array(Vec::new()));
            if depth < 2 {
                let mut parts = inputs(of, seen, depth + 1)?;
                parts.truncate(if depth == 0 { 9 } else { 3 });
                all.extend(parts.iter().map(|it| array(vec![it.clone()])));
                for a in &parts {
                    all.extend(parts.iter().map(|b| array(vec![a.clone(), b.clone()])));
                }
                parts.truncate(5);
                for a in &parts {
                    for b in &parts {
                        all.extend(
                            parts
                                .iter()
                                .map(|c| array(vec![a.clone(), b.clone(), c.clone()])),
                        );
                    }
                }
            }
        }
        Kind::Object(properties) => {
            if depth >= 2 {
                return None;
            }
            let mut objects: Vec<Vec<(Rc<str>, Value)>> = vec![Vec::new()];
            for (name, kind, can_miss) in properties.iter() {
                let mut parts = inputs(kind, seen, depth + 1)?;
                parts.truncate(12);
                let mut next = Vec::new();
                for part in &parts {
                    for object in &objects {
                        let mut object = object.clone();
                        object.push((Rc::clone(name), part.clone()));
                        next.push(object);
                    }
                }
                if *can_miss {
                    next.extend(objects);
                }
                next.truncate(200);
                objects = next;
            }
            all.extend(objects.into_iter().map(|it| Value::Object(Rc::new(it))));
        }
        Kind::Other => return None,
    }
    Some(all)
}

/// A copy that shares nothing with `value`.
#[optimize(size)]
fn fresh(value: &Value) -> Value {
    match value {
        Value::Array(all) => array(all.borrow().iter().map(fresh).collect()),
        Value::Object(all) => {
            let all = all.iter().map(|it| (Rc::clone(&it.0), fresh(&it.1)));
            Value::Object(Rc::new(all.collect()))
        }
        other => other.clone(),
    }
}

/// What shows that a function isn't what it says.
pub(super) enum Counterexample {
    Result {
        args: Vec<Value>,
        result: Value,
        predicate: Rc<str>,
    },
    Call {
        args: Vec<Value>,
        callee: usize,
        passed: Vec<Value>,
        predicate: Rc<str>,
        at: (u32, u32),
    },
}

const MAX_RUNS: usize = 20_000;
const FUEL_OF_RUN: u32 = 2_000;
const FUEL: u32 = 3_000_000;

#[optimize(size)]
pub(super) fn find_counterexample(
    program: &Program,
    function: &Function,
) -> Option<Counterexample> {
    let body = function.body.as_ref()?;
    let seen = std::cell::RefCell::new(Vec::new());
    let mut see = |e: &Expr| {
        if let Expr::Literal(it) = e
            && !seen.borrow().contains(it)
        {
            seen.borrow_mut().push(it.clone());
        }
    };
    let params = function.params.iter();
    let predicates = params.flat_map(|&it| &function.variables[it].predicates);
    let predicates = predicates.chain(&function.ensures);
    predicates.for_each(|it| it.body.visit(&mut see));
    body.iter().for_each(|it| it.visit(&mut see, &mut |_| {}));
    let mut seen = seen.into_inner();
    seen.truncate(12);
    let mut inputs_of_params = Vec::new();
    for &param in &function.params {
        inputs_of_params.push(inputs(&function.variables[param].kind, &seen, 0)?);
    }
    let mut fuel = FUEL;
    let mut runs = 0;
    // First the combinations of simple values: those whose indexes add up to little.
    let most = inputs_of_params
        .iter()
        .map(|it| it.len() - 1)
        .sum::<usize>();
    let mut args = Vec::new();
    for sum in 0..=most {
        let mut found = None;
        let mut run = |args: &[Value]| {
            runs += 1;
            let used = attempt(program, function, args, &mut found);
            fuel = fuel.saturating_sub(used);
            found.is_none() && fuel > 0 && runs < MAX_RUNS
        };
        let goes_on = combinations(&inputs_of_params, sum, &mut args, &mut run);
        if found.is_some() {
            return found;
        }
        if !goes_on {
            return None;
        }
    }
    None
}

/// Calls `run` with each combination whose indexes add up to `sum`. Returns false once it does.
#[optimize(size)]
fn combinations(
    of: &[Vec<Value>],
    sum: usize,
    args: &mut Vec<Value>,
    run: &mut dyn FnMut(&[Value]) -> bool,
) -> bool {
    let Some((first, rest)) = of.split_first() else {
        return sum != 0 || run(args);
    };
    let room: usize = rest.iter().map(|it| it.len() - 1).sum();
    for index in sum.saturating_sub(room)..=sum.min(first.len() - 1) {
        args.push(fresh(&first[index]));
        let goes_on = combinations(rest, sum - index, args, run);
        args.pop();
        if !goes_on {
            return false;
        }
    }
    true
}

/// Returns how much fuel it took.
#[optimize(size)]
fn attempt(
    program: &Program,
    function: &Function,
    args: &[Value],
    found: &mut Option<Counterexample>,
) -> u32 {
    let mut runner = Runner {
        program,
        fuel: FUEL_OF_RUN,
        depth: 0,
        call: 0,
        calls: 0,
    };
    let shown: Vec<Value> = args.iter().map(fresh).collect();
    let passed: Vec<Value> = args.iter().map(fresh).collect();
    if let Ok(None) = runner.refused(function, &passed) {
        match runner.call(function, &passed) {
            Ok((result, mut frame)) => {
                for predicate in &function.ensures {
                    let holds = runner.holds(function, &mut frame, predicate, &result);
                    if let Ok(false) = holds {
                        *found = Some(Counterexample::Result {
                            args: shown,
                            result,
                            predicate: Rc::clone(&predicate.text),
                        });
                        break;
                    }
                }
            }
            Err(Stop::Refused {
                callee,
                predicate,
                at,
                args: passed,
            }) => {
                *found = Some(Counterexample::Call {
                    args: shown,
                    callee,
                    passed,
                    predicate,
                    at,
                });
            }
            Err(_) => {}
        }
    }
    FUEL_OF_RUN - runner.fuel
}

pub(super) fn print(value: &Value) -> String {
    print_to(value, 4)
}

/// An array can hold itself.
#[optimize(size)]
fn print_to(value: &Value, depth: u32) -> String {
    let print = |it: &Value| match depth {
        0 => "..".to_string(),
        _ => print_to(it, depth - 1),
    };
    match value {
        Value::Number(it) if *it == 0.0 && it.is_sign_negative() => "-0".to_string(),
        Value::Number(it) if it.is_infinite() && *it > 0.0 => "Infinity".to_string(),
        Value::Number(it) if it.is_infinite() => "-Infinity".to_string(),
        Value::Number(it) if it.abs() >= 1e21 => {
            let text = format!("{it:e}");
            let (digits, power) = text.split_at(text.bytes().take_while(|it| *it != b'e').count());
            format!("{digits}e+{}", &power[1..])
        }
        Value::Number(it) => format!("{it}"),
        Value::String(it) => format!("{:?}", String::from_utf16_lossy(it)),
        Value::Boolean(it) => it.to_string(),
        Value::Undefined => "undefined".to_string(),
        Value::Null => "null".to_string(),
        Value::Array(all) => {
            let all = all.borrow();
            format!("[{}]", all.iter().map(print).collect::<Vec<_>>().join(", "))
        }
        Value::Object(all) => {
            let all = all.iter().map(|it| format!("{}: {}", it.0, print(&it.1)));
            let all = all.collect::<Vec<_>>().join(", ");
            if all.is_empty() {
                "{}".to_string()
            } else {
                format!("{{ {all} }}")
            }
        }
        Value::Lambda(..) | Value::Opaque => "..".to_string(),
    }
}
