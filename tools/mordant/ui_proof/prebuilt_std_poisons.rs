// `PoisonError` is only empty if std is built with `panic = "abort"`.

#[mordant::ensures(result)] //~ not proved
pub fn is_locked(it: &std::sync::LockResult<()>) -> bool { //~ `ensures` may not hold //~ counterexample
    matches!(it, Ok(()))
}
