// Each pattern binds a new name, so it matches every number.

#[mordant::ensures(true)]
pub fn in_body(found: Option<u8>, given: u8) -> u8 {
    let local = given;
    #[mordant::by(let kept = given)]
    #[mordant::by(assert!(matches!(found.or(Some(0)), Some(kept))))] //~ this pattern matches any value, because `kept` shadows another variable //~ this pattern matches any value, and `kept` is unused
    #[mordant::by(assert!(old(matches!(found.or(Some(0)), Some(local) if local == local))))] //~ this pattern matches any value, because `local` shadows another variable
    #[mordant::invariant(matches!(found.or(Some(0)), Some(local) if local == local))] //~ this pattern matches any value, because `local` shadows another variable
    #[mordant::invariant(matches!(found.or(Some(0)), Some(given) if given == given))] //~ this pattern matches any value, because `given` shadows another variable
    for _ in 0..2 {}
    local
}

#[mordant::ensures({ let other = n ^ 1; other != n && matches!(result, Some(other) if other == other) })] //~ this pattern matches any value, because `other` shadows another variable
pub fn in_attribute(n: u8) -> Option<u8> {
    Some(n)
}
