// clang-format off
// Array.prototype.sort with a function. It compares the same pairs in the same order as "mergeSort" of the prelude, and as the engine.

struct Sorter {
  // Only the sorter has this list. The left run of a merge goes behind the first "count" items.
  V list, compare;
  u32 count, patience = 7;

  [[gnu::always_inline]] Stored& operator[](u32 n) const { return STORED(DATA(list) + 8ul * n); }
  // Once one has thrown, the rest is in order.
  [[gnu::always_inline]] B is_less(u32 first, u32 second) const {
    if (UNLIKELY(*throwing)) return false;
    V order = call<2>(compare, 0, (*this)[first], (*this)[second]);
    return LIKELY(V_is_number(order)) ? V_f64(order) < 0 : is_negative(order);
  }
  [[gnu::noinline]] static B is_negative(V order) {
    if (*throwing || order < 16) return order == boolean(false);
    return V_f64(operate_counted<TO_NUMBER>(order, 0)) < 0;
  }
  [[gnu::always_inline]] void move(u32 to, u32 from, u32 length) const { note_stores(memmove(&(*this)[to].value, &(*this)[from].value, 8ul * length), 8ul * length); }

  u32 sort_run(u32 start) const {
    u32 n = start + 1;
    if (count >= 8 && n < count) {
      B descends = is_less(n, start);
      for (n++; n < count && is_less(n, n - 1) == descends;) n++;
      if (descends)
        for (u32 low = start, high = n - 1; low < high; low++, high--) {
          V item = (*this)[low];
          (*this)[low] = +(*this)[high], (*this)[high] = item;
        }
    }
    for (u32 end = n - start > 8 ? 0 : std::min(start + 64, count); n < end; n++) {
      u32 low = start;
      for (u32 high = n; low < high;)
        if (u32 middle = (low + high) / 2; is_less(n, middle)) high = middle;
        else low = middle + 1;
      if (V item = (*this)[n]; low < n) move(low + 1, low, n - low), (*this)[low] = item;
    }
    while (n < count && !is_less(n, n - 1)) n++;
    return n;
  }
  [[gnu::noinline]] u32 gallop(u32 key, B is_from_left, u32 from, u32 to, B backwards) const {
    u32 low = from;
    for (u32 high = to, step = 0; low < high;) {
      B leaps = step < to - from;
      u32 at = !leaps ? (low + high) / 2 : backwards ? to - 1 - step : from + step;
      B is_before = is_less(is_from_left ? at : key, is_from_left ? key : at) == is_from_left;
      is_before ? low = at + 1 : high = at;
      step = leaps && is_before != backwards ? 2 * step + 1 : ~0u;
    }
    return low;
  }
  [[gnu::noinline]] void merge(u32 to, u32 right, u32 end) {
    if ((to = gallop(right, false, to, right, false)) == right || (end = gallop(right - 1, true, right, end, true)) == right) return;
    u32 left = count, stop = left + right - to;
    move(left, to, right - to);
    for (u32 left_wins = 0, right_wins = 0; left < stop && right < end;) {
      // A branch would be mispredicted half of the time.
      u32 won = -(u32)is_less(right, left);
      asm("" : "+r"(won));
      (*this)[to++] = +(*this)[(right & won) | (left & ~won)];
      right -= won, left -= ~won, right_wins = (right_wins + 1) & won, left_wins = (left_wins + 1) & ~won;
      if (left_wins + right_wins < patience) continue;
      for (B in_right = false; left < stop && right < end; in_right = !in_right) {
        u32 from = in_right ? right : left, at = gallop(in_right ? left : right, in_right, from, in_right ? end : stop, false);
        move(to, from, at - from), to += at - from;
        (*this)[to++] = +(*this)[in_right ? left++ : right++];
        in_right ? right = at : (left = at, left_wins = at - from);
        if (!in_right || left == stop || right == end) continue;
        B pays = left_wins >= 7 || at - from >= 7;
        patience = pays ? std::max(patience - 1, 1u) : patience + 1;
        if (!pays) break;
      }
      left_wins = right_wins = 0;
    }
    move(to, left, stop - left);
  }
  void sort(void) { if (u32 end = sort_run(0); end < count) merge_runs(end); }
  [[gnu::noinline]] void merge_runs(u32 end) {
    u32 start = 0, depth = 0;
    array_reserve(V_P(list), 2 * count, 8);
    memset(DATA(list) + 8ul * count, 0, 8ul * count), LEN(list) = 2 * count;
    // Their powers rise. Making the list has left the address of the next page here, which would keep whatever a comparison makes there.
    struct { u32 start; i32 power; } waiting[34] {};
    while (start < count) {
      u32 next = end < count ? sort_run(end) : count;
      i32 power = end < count ? std::countl_zero((u32)(((u64)(start + end) << 30) / count ^ ((u64)(end + next) << 30) / count)) : -1;
      for (; depth && waiting[depth - 1].power > power; start = waiting[--depth].start) merge(waiting[depth - 1].start, start, end);
      waiting[depth++] = { start, power };
      start = std::exchange(end, next);
    }
  }
};
// The array only changes once all comparisons are done, since one may throw or look at it.
OUTLINE V sorted_copy(V array, V compare, V) {
  u32 count = LEN(array);
  V list = new_list(count);
  store_all(DATA(list), DATA(array), LEN(list) = count);
  Sorter { list, compare, count }.sort();
  return LEN(list) = count, list;
}
OUTLINE V sorted_in_place(V array, V compare, V) {
  V list = sorted_copy(array, compare, 0);
  if (LIKELY(!*throwing && is_changeable(array) && LEN(array) >= LEN(list))) store_all(DATA(array), DATA(list), LEN(list));
  else for (u32 n = 0; n < LEN(list) && !*throwing; n++) dyn_set(array, i64_V(n), ELEMENT(list, n), false);
  return discard_list(list), array;
}
OUTLINE V sorted_anew(V array, V compare, V) {
  V list = sorted_copy(array, compare, 0);
  if (LEN(list) <= 8 || EXTRA(list) >> 2 < 2 * LEN(list)) return list;
  V fitting = list_of(LEN(list), DATA(list));
  return discard_list(list), fitting;
}
INLINE B is_dense_for_sorting(V array) {
  for (u32 n = 0; n < LEN(array); n++) if (!(ELEMENT(array, n) & ~(V)HOLE)) return false;
  return LEN(array) <= MAX_LENGTH / 4;
}
// For the copy, and for twice that to merge in.
INLINE B has_room_to_sort(V array) { return list_fits(3ul * LEN(array) + LEN(array) / 8); }
OUTLINE V sort_by_function(SIX) {
  NEED(is_changeable(self) && can_call(a) && is_dense_for_sorting(self));
  NEED(has_room_to_sort(self));
  TAIL within_frame<SORT_FRAME, sorted_in_place>(f, 0, self, a, 0, 0);
}
static i64 dyn_direction(V compare) { return is_of_part(compare) ? INFO(compare)->kind()->direction : 0; }
SHORTCUT(to_sorted) {
  NEED(is_regular(self) && LEN(self) && can_call(a) && is_dense_for_sorting(self));
  NEED(has_room_to_sort(self));
  if (LEN(self) > 128 && dyn_direction(a)) {
    V list = list_of(LEN(self), DATA(self));
    if (sort_by_difference(V_P(list), dyn_direction(a), FORM_OF_VALUES)) return list;
    discard_list(list);
  }
  TAIL within_frame<TO_SORTED_FRAME, sorted_anew>(f, 0, self, a, 0, 0);
}
