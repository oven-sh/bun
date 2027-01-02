// An attribute can't move a value or create one with a destructor.

#[mordant::ensures(true)]
pub fn takes(list: Vec<u8>) -> usize { //~ captured outer variable //~ move occurs because value has type `std::vec::Vec<u8>`, which does not implement the `Copy` trait
    #[mordant::by(drop(list))] //~ captured by this `Fn` closure //~ cannot move out of value, a captured variable in an `Fn` closure //~ value is moved here
    let none = 0;
    none
}

#[mordant::ensures(true)]
pub fn takes_at_entry(mut list: Vec<u8>) { //~ `list` declared here, outside the closure
    #[mordant::by(assert!(old(list.pop()).is_some()))] //~ cannot borrow value as mutable, as it is a captured variable in a `Fn` closure //~ cannot borrow as mutable //~ in this closure //~ expects `Fn` instead of `FnMut`
    list.clear();
}
