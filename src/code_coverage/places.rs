use bun_ast::coverage::{Event, Place, PlacedInText};

/// A set whose members are numbered in their order.
#[derive(Default, PartialEq)]
pub(crate) struct Numbered {
    /// The bits, and how many are set in the words before.
    words: Vec<(u64, u32)>,
    pub(crate) count: u32,
}

impl Numbered {
    pub(crate) fn new(max: usize, members: impl Iterator<Item = usize>) -> Numbered {
        let (mut words, mut count) = (vec![(0u64, 0u32); max / 64 + 1], 0);
        for it in members {
            words[it / 64].0 |= 1 << (it % 64);
        }
        for (word, before) in &mut words {
            *before = count;
            count += word.count_ones();
        }
        Numbered { words, count }
    }

    /// `Err`: that of the next member.
    #[inline]
    pub(crate) fn number_of(&self, member: usize) -> Result<u32, u32> {
        let (word, before) = *self.words.get(member / 64).ok_or(self.count)?;
        let bit = 1 << (member % 64);
        let number = before + (word & (bit - 1)).count_ones();
        (word & bit != 0).then_some(number).ok_or(number)
    }
}

/// In a file as it is written. The counters are numbered in the order of their places.
#[derive(Default, PartialEq)]
pub struct PlacesInFile(Numbered);

impl PlacesInFile {
    pub(crate) fn new(length: usize, places: impl Iterator<Item = (u32, Event)>) -> PlacesInFile {
        let places = places.map(|(offset, event)| offset as usize * 2 + event as usize);
        PlacesInFile(Numbered::new(length * 2 + 1, places))
    }

    pub fn counters(&self) -> u32 {
        self.0.count
    }

    #[inline]
    pub fn counter_at(&self, offset: u32, event: Event) -> Option<u32> {
        (self.0.number_of(offset as usize * 2 + event as usize)).ok()
    }

    pub(crate) fn as_written(&self) -> PlacedInText {
        let mut places = Vec::with_capacity(self.counters() as usize);
        for (&(mut word, _), start) in self.0.words.iter().zip((0..).step_by(32)) {
            while word != 0 {
                let bit = word.trailing_zeros();
                let event = [Event::Reached, Event::Skipped][bit as usize % 2];
                places.push(Place::new(start + bit / 2, event, places.len() as u32));
                word &= word - 1;
            }
        }
        PlacedInText {
            counters: self.counters(),
            places,
        }
    }
}
