//! What the prover and the interpreter work on: the part of TypeScript that they understand.

use crate::util::SharedSort;
use std::rc::Rc;

/// What a type says about a value, as far as it matters here.
#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum Kind {
    Number,
    String,
    Boolean,
    Array(Rc<Kind>),
    /// The properties, and whether each can be missing.
    Object(Rc<[(Rc<str>, Kind, bool)]>),
    Literal(Literal),
    Union(Rc<[Kind]>),
    Other,
}

impl Kind {
    /// Nothing can change such a value.
    pub(super) fn is_primitive(&self) -> bool {
        match self {
            Kind::Number | Kind::String | Kind::Boolean | Kind::Literal(_) => true,
            Kind::Union(parts) => parts.iter().all(Kind::is_primitive),
            _ => false,
        }
    }

    /// What every member is.
    #[optimize(size)]
    pub(super) fn base(&self) -> Kind {
        match self {
            Kind::Literal(Literal::Number(_)) => Kind::Number,
            Kind::Literal(Literal::String(_)) => Kind::String,
            Kind::Literal(Literal::Boolean(_)) => Kind::Boolean,
            Kind::Literal(_) => Kind::Other,
            Kind::Union(all) => {
                let first = all.first().map_or(Kind::Other, Kind::base);
                match all.iter().all(|it| it.base() == first) {
                    true => first,
                    false => Kind::Other,
                }
            }
            other => other.clone(),
        }
    }
}

#[derive(Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum Literal {
    /// The bits of a double.
    Number(u64),
    String(Rc<str>),
    Boolean(bool),
    Undefined,
    Null,
}

impl Literal {
    pub(super) fn number(value: f64) -> Literal {
        Literal::Number(value.to_bits())
    }
}

#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum Binary {
    Add,
    Sub,
    Mul,
    Div,
    Rem,
    Shl,
    Shr,
    UShr,
    BitAnd,
    BitOr,
    BitXor,
    Lt,
    Le,
    Gt,
    Ge,
    Eq,
    Ne,
}

/// A method or a function of the library. The receiver is the first argument.
#[derive(Copy, Clone, PartialEq, Eq, Hash, Debug)]
pub(super) enum Library {
    Length,
    Includes,
    IndexOf,
    Every,
    Some,
    Filter,
    Map,
    Slice,
    Concat,
    Push,
    Pop,
    StartsWith,
    EndsWith,
    CharCodeAt,
    Floor,
    Ceil,
    Trunc,
    Round,
    Abs,
    Min,
    Max,
    Sign,
    IsInteger,
    IsSafeInteger,
    IsFinite,
    IsNaN,
}

impl Library {
    pub(super) fn takes_callback(self) -> bool {
        use Library::*;
        matches!(self, Every | Some | Filter | Map)
    }
}

#[derive(Clone, Debug)]
pub(super) struct Lambda {
    /// Which function of the file it is.
    pub(super) id: u32,
    pub(super) params: Vec<usize>,
    pub(super) body: Expr,
}

#[derive(Clone, Debug)]
pub(super) enum Expr {
    Literal(Literal),
    /// An index into [`Function::variables`].
    Variable(usize),
    Minus(Box<Expr>),
    Not(Box<Expr>),
    Binary(Binary, Box<Expr>, Box<Expr>),
    And(Box<Expr>, Box<Expr>),
    Or(Box<Expr>, Box<Expr>),
    Conditional(Box<(Expr, Expr, Expr)>),
    Index(Box<Expr>, Box<Expr>),
    Property(Box<Expr>, Rc<str>),
    Array(Vec<(Expr, /* is a spread */ bool)>),
    Object(Vec<(Rc<str>, Expr)>),
    Lambda(Rc<Lambda>),
    /// The value is the new one, or the one before for `i++`.
    Assign {
        target: usize,
        value: Box<Expr>,
        gives_old: bool,
        at: (u32, u32),
    },
    SetIndex(Box<(Expr, Expr, Expr)>),
    Library(Library, Vec<Expr>),
    Call {
        /// An index into [`Program::functions`].
        callee: usize,
        args: Vec<Expr>,
        at: (u32, u32),
    },
    /// A type says more here than where the variable is declared.
    Narrow(Kind, Box<Expr>),
    /// What a variable holds that other code can have changed. Its conditions are true.
    Given(usize),
    /// What never changes, such as a `const` of the file.
    Constant(u32, Kind),
    /// A value that nothing is known about. Finding it changes nothing.
    Opaque(Kind),
    /// It doesn't return.
    Never(Box<Expr>),
    /// `console.log(..)`: it uses these and changes nothing.
    Shown(Vec<Expr>),
    /// Anything else. After `parts` it can do anything, also to the variables in `assigned`.
    Unknown {
        kind: Kind,
        parts: Vec<Expr>,
        assigned: Vec<usize>,
    },
    Await(Kind, Box<Expr>),
}

#[derive(Clone, Debug)]
pub(super) enum Stmt {
    Expr(Expr),
    Declare(usize, Option<Expr>, (u32, u32)),
    Return(Option<Expr>),
    If(Expr, Vec<Stmt>, Vec<Stmt>),
    Loop {
        /// `do { .. } while (test)`
        runs_first: bool,
        test: Option<Expr>,
        update: Option<Expr>,
        body: Vec<Stmt>,
    },
    Break,
    Continue,
    Throw,
    /// The code, the variable and the code of `catch`, and the code of `finally`, which doesn't return.
    Try(Vec<Stmt>, Option<(Option<usize>, Vec<Stmt>)>, Vec<Stmt>),
}

/// `{ r | r >= 0 }`
#[derive(Clone, Debug)]
pub(super) struct Predicate {
    /// The variable that stands for the value.
    pub(super) binder: usize,
    pub(super) body: Expr,
    pub(super) text: Rc<str>,
}

#[derive(Clone, Debug)]
pub(super) struct Variable {
    pub(super) name: Rc<str>,
    pub(super) kind: Kind,
    pub(super) predicates: Vec<Predicate>,
    /// It's a `var`, so each turn of a loop has the same one.
    pub(super) is_var: bool,
    /// Other functions use it.
    pub(super) is_shared: bool,
    /// The argument can be left out. The predicates are about the first part of `kind`.
    pub(super) can_miss: bool,
    /// It holds an array of the function's own that nothing else refers to.
    pub(super) is_owned: bool,
}

impl Variable {
    /// What it holds unless the argument was left out.
    pub(super) fn kind_if_given(&self) -> Kind {
        match &self.kind {
            Kind::Union(parts) if self.can_miss => parts[0].base(),
            kind => kind.base(),
        }
    }
}

#[derive(Clone, Debug, Default)]
pub(super) struct Function {
    pub(super) name: Rc<str>,
    pub(super) params: Vec<usize>,
    pub(super) variables: Vec<Variable>,
    pub(super) result: Option<Kind>,
    pub(super) ensures: Vec<Predicate>,
    /// A call gives what the body returns: it isn't async or a generator.
    pub(super) is_plain: bool,
    /// `None`: it isn't known or isn't understood.
    pub(super) body: Option<Vec<Stmt>>,
}

#[derive(Default)]
pub(super) struct Program {
    pub(super) functions: Vec<Function>,
}

impl Expr {
    /// The variable that it is.
    pub(super) fn variable(&self) -> Option<usize> {
        match self {
            Expr::Variable(it) => Some(*it),
            Expr::Narrow(_, inner) => inner.variable(),
            _ => None,
        }
    }

    #[optimize(size)]
    pub(super) fn children(&self) -> Vec<&Expr> {
        match self {
            Expr::Literal(_)
            | Expr::Variable(_)
            | Expr::Given(_)
            | Expr::Constant(..)
            | Expr::Opaque(_) => Vec::new(),
            Expr::Shown(parts) | Expr::Unknown { parts, .. } => parts.iter().collect(),
            Expr::Minus(a)
            | Expr::Not(a)
            | Expr::Property(a, _)
            | Expr::Narrow(_, a)
            | Expr::Never(a)
            | Expr::Await(_, a) => vec![a],
            Expr::Assign { value, .. } => vec![value],
            Expr::Binary(_, a, b) | Expr::And(a, b) | Expr::Or(a, b) | Expr::Index(a, b) => {
                vec![a, b]
            }
            Expr::Conditional(all) | Expr::SetIndex(all) => vec![&all.0, &all.1, &all.2],
            Expr::Array(all) => all.iter().map(|it| &it.0).collect(),
            Expr::Object(all) => all.iter().map(|it| &it.1).collect(),
            Expr::Lambda(it) => vec![&it.body],
            Expr::Library(_, args) | Expr::Call { args, .. } => args.iter().collect(),
        }
    }

    #[optimize(size)]
    pub(super) fn visit(&self, see: &mut dyn FnMut(&Expr)) {
        see(self);
        self.children().into_iter().for_each(|it| it.visit(see));
    }
}

impl Stmt {
    #[optimize(size)]
    pub(super) fn visit(&self, see: &mut dyn FnMut(&Expr), stmt: &mut dyn FnMut(&Stmt)) {
        stmt(self);
        let mut all = |list: &[Stmt]| list.iter().for_each(|it| it.visit(see, stmt));
        match self {
            Stmt::Expr(e) => e.visit(see),
            Stmt::Declare(_, e, _) | Stmt::Return(e) => {
                e.iter().for_each(|it| it.visit(see));
            }
            Stmt::If(test, yes, no) => {
                all(yes);
                all(no);
                test.visit(see);
            }
            Stmt::Loop {
                test, update, body, ..
            } => {
                all(body);
                test.iter().chain(update).for_each(|it| it.visit(see));
            }
            Stmt::Try(block, handler, finalizer) => {
                all(block);
                handler.iter().for_each(|it| all(&it.1));
                all(finalizer);
            }
            Stmt::Break | Stmt::Continue | Stmt::Throw => {}
        }
    }
}

/// The variables that `list` can assign to.
#[optimize(size)]
pub(super) fn assigned_in(list: &[Stmt], more: &[&Expr]) -> Vec<usize> {
    let all = std::cell::RefCell::new(Vec::new());
    let mut see = |e: &Expr| match e {
        Expr::Assign { target, .. } => all.borrow_mut().push(*target),
        Expr::Unknown { assigned, .. } => all.borrow_mut().extend(assigned),
        Expr::Library(Library::Push | Library::Pop, args) => {
            let variable = args.first().and_then(Expr::variable);
            all.borrow_mut().extend(variable);
        }
        Expr::SetIndex(parts) => {
            all.borrow_mut().extend(parts.0.variable());
        }
        _ => {}
    };
    let mut stmt = |s: &Stmt| match s {
        Stmt::Declare(it, ..) => all.borrow_mut().push(*it),
        Stmt::Try(_, Some((Some(it), _)), _) => all.borrow_mut().push(*it),
        _ => {}
    };
    list.iter().for_each(|it| it.visit(&mut see, &mut stmt));
    more.iter().for_each(|it| it.visit(&mut see));
    let mut all = all.into_inner();
    all.shared_sort_unstable();
    all.dedup();
    all
}

/// Marks the variables that hold an array that nothing else can refer to.
#[optimize(size)]
pub(super) fn find_owned(function: &mut Function) {
    let Some(body) = &function.body else {
        return;
    };
    let count = function.variables.len();
    let mut is_owned: Vec<bool> = (function.variables.iter())
        .map(|it| matches!(it.kind, Kind::Array(_)))
        .collect();
    function.params.iter().for_each(|&it| is_owned[it] = false);
    let shared = std::cell::RefCell::new(vec![false; count]);
    let share = |it: usize| shared.borrow_mut()[it] = true;
    let check = |target: usize, value: &Expr| {
        if !is_fresh(value) {
            share(target);
        }
    };
    let mut see = |e: &Expr| {
        if let Expr::Assign { target, value, .. } = e {
            check(*target, value);
        }
        for (index, child) in e.children().into_iter().enumerate() {
            // `a = (b = [])`
            if let Expr::Assign { target, .. } = without_types(child) {
                share(*target);
            }
            let Some(variable) = child.variable() else {
                continue;
            };
            let is_only_used = match e {
                // The callback gets the list too.
                Expr::Library(function, args) if function.takes_callback() => {
                    index == 0 && matches!(args.get(1), Some(Expr::Lambda(_)))
                }
                Expr::Library(..) | Expr::Index(..) | Expr::SetIndex(_) => index == 0,
                Expr::Array(parts) => parts[index].1,
                Expr::Binary(Binary::Eq | Binary::Ne, ..) | Expr::Narrow(..) => true,
                _ => false,
            };
            if !is_only_used {
                share(variable);
            }
        }
    };
    let mut stmt = |s: &Stmt| {
        if let Stmt::Declare(target, Some(value), _) = s {
            check(*target, value);
            value.variable().into_iter().for_each(share);
            if let Expr::Assign { target, .. } = without_types(value) {
                share(*target);
            }
        }
        if let Stmt::Declare(target, None, _) = s {
            share(*target);
        }
    };
    body.iter().for_each(|it| it.visit(&mut see, &mut stmt));
    let shared = shared.into_inner();
    for (index, variable) in function.variables.iter_mut().enumerate() {
        variable.is_owned = is_owned[index] && !shared[index] && !variable.name.is_empty();
    }
}

fn without_types(e: &Expr) -> &Expr {
    match e {
        Expr::Narrow(_, inner) => without_types(inner),
        e => e,
    }
}

fn is_fresh(e: &Expr) -> bool {
    matches!(
        without_types(e),
        Expr::Array(_)
            | Expr::Library(
                Library::Slice | Library::Concat | Library::Map | Library::Filter,
                _
            )
    )
}
