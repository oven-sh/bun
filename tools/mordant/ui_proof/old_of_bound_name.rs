#[mordant::ensures(list.view().all(|it| *it == old(*it)))] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
#[mordant::ensures({ let it = list[0]; it == old(it) })] //~ this is bound outside `old(..)`, which doesn't affect it. Put `old(..)` around a parameter
#[mordant::ensures({ let at = 1; list[at] == old(list[at]) })]
pub fn item(list: &mut [u8; size_of::<u16>()]) {
    list[0] = 1;
}
