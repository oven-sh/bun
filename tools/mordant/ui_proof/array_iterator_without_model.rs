#[mordant::ensures(true)]
pub fn as_slice(a: [u8; 2]) -> usize {
    a.into_iter().as_slice().len() //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `core::array::iter::IntoIter::<T, N>::unsize`, inside `core::array::iter::IntoIter::<T, N>::as_slice`
}

#[mordant::ensures(true)]
pub fn clone(a: [u8; 2]) -> usize {
    a.into_iter().clone().next().map_or(0, usize::from) //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `<core::array::iter::IntoIter<T, N> as core::clone::Clone>::clone`, inside `<core::array::iter::IntoIter<T, N> as core::clone::Clone>::clone`
}

#[mordant::ensures(true)]
pub fn nth(a: [u8; 2]) -> usize {
    a.into_iter().nth(1).map_or(0, usize::from) //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `core::array::iter::IntoIter::<T, N>::unsize_mut`, inside `core::iter::traits::iterator::Iterator::nth`
}

#[mordant::ensures(true)]
pub fn count(a: [u8; 2]) -> usize {
    a.into_iter().count() //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `<core::array::iter::IntoIter<T, N> as core::iter::traits::exact_size::ExactSizeIterator>::len`, inside `<core::array::iter::IntoIter<T, N> as core::iter::traits::iterator::Iterator>::count`
}

#[mordant::ensures(true)]
pub fn last(a: [u8; 2]) -> usize {
    a.into_iter().last().map_or(0, usize::from) //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `core::array::iter::IntoIter::<T, N>::unsize_mut`, inside `<core::array::iter::IntoIter<T, N> as core::iter::traits::iterator::Iterator>::last`
}

#[mordant::ensures(true)]
pub fn skip(a: [u8; 2]) -> usize {
    a.into_iter().skip(1).next().map_or(0, usize::from) //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `core::array::iter::IntoIter::<T, N>::unsize_mut`, inside `<core::iter::adapters::skip::Skip<I> as core::iter::traits::iterator::Iterator>::next`
}

#[mordant::ensures(true)]
pub fn empty(a: [u8; 2]) -> usize {
    core::array::IntoIter::<u8, 2>::default().next().map_or(a.len(), usize::from) //~ not supported by `prove`: a constant of type `core::mem::maybe_uninit::MaybeUninit<u8>`, inside `<core::array::iter::IntoIter<T, N> as core::default::Default>::default`
}

#[mordant::ensures(true)]
pub fn back(a: [u8; 2]) -> usize {
    a.into_iter().next_back().map_or(0, usize::from) //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `core::array::iter::IntoIter::<T, N>::unsize_mut`, inside `<core::array::iter::IntoIter<T, N> as core::iter::traits::double_ended::DoubleEndedIterator>::next_back`
}

#[mordant::ensures(true)]
pub fn fold(a: [u8; 2]) -> usize {
    a.into_iter().fold(0, |_, it| usize::from(it)) //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `core::array::iter::IntoIter::<T, N>::unsize_mut`, inside `<core::array::iter::IntoIter<T, N> as core::iter::traits::iterator::Iterator>::fold`
}

#[mordant::ensures(true)]
pub fn any(a: [u8; 2]) -> usize {
    usize::from(a.into_iter().any(|it| it == 0)) //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `core::array::iter::IntoIter::<T, N>::unsize_mut`, inside `core::iter::traits::iterator::Iterator::any`
}

#[mordant::ensures(true)]
pub fn len(a: [u8; 2]) -> usize {
    a.into_iter().len() //~ not supported by `prove`: the fields of a standard library type that the prover replaces with a model, in `<core::array::iter::IntoIter<T, N> as core::iter::traits::exact_size::ExactSizeIterator>::len`, inside `<core::array::iter::IntoIter<T, N> as core::iter::traits::exact_size::ExactSizeIterator>::len`
}
