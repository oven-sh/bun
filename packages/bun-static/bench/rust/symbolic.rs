include!("common.rs");
use Expr::*;
use std::rc::Rc;

enum Expr {
    Num(f64),
    X,
    Add(Rc<Expr>, Rc<Expr>),
    Mul(Rc<Expr>, Rc<Expr>),
}

fn add(left: Rc<Expr>, right: Rc<Expr>) -> Rc<Expr> {
    match (&*left, &*right) {
        (Num(a), Num(b)) => Rc::new(Num(a + b)),
        (Num(0.), _) => right,
        (_, Num(0.)) => left,
        _ => Rc::new(Add(left, right)),
    }
}

fn mul(left: Rc<Expr>, right: Rc<Expr>) -> Rc<Expr> {
    match (&*left, &*right) {
        (Num(0.), _) => left,
        (_, Num(0.)) => right,
        _ => Rc::new(Mul(left, right)),
    }
}

fn derive(e: &Expr) -> Rc<Expr> {
    match e {
        Num(_) => Rc::new(Num(0.)),
        X => Rc::new(Num(1.)),
        Add(l, r) => add(derive(l), derive(r)),
        Mul(l, r) => add(mul(derive(l), r.clone()), mul(l.clone(), derive(r))),
    }
}

fn evaluate(e: &Expr, x: f64) -> f64 {
    match e {
        Num(value) => *value,
        X => x,
        Add(l, r) => evaluate(l, x) + evaluate(r, x),
        Mul(l, r) => evaluate(l, x) * evaluate(r, x),
    }
}

fn main() {
    let mut total = 0.;
    for n in 0..argument() {
        let mut e = Rc::new(X);
        for i in 1..14 {
            e = mul(e, add(Rc::new(X), Rc::new(Num(1. / (i + n) as f64))));
        }
        for _ in 0..6 {
            e = derive(&e);
        }
        total += evaluate(&e, 0.125);
    }
    println!("{total:.4}");
}
