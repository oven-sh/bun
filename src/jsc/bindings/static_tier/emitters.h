// The usual cases of process.nextTick and of EventEmitter. See runtime/loop.js and runtime/node.js.

// The captures of a tick are its function, its context, the number of its arguments, and those.
SHORTCUT(next_tick)
{
    u64 count = state.call - 1;
    NEED(count <= 4 && is_callable(a) && !is_prebuilding && (program.has_system || !is_connected()));
    V context = program.has_system ? context_handle : 0, last = count == 4 ? UNTYPED(V, state.arguments + 4) : 0;
    return part_push(parts.ticks, new_closure(parts.tick, 7, with(a, context, i64_V(count), b, c, d, last))), 0;
}
static V part_tick(SIX)
{
    enter_context(CAPTURE(f, 1)), state.call = V_i64(CAPTURE(f, 2));
    TAIL DIRECT(CAPTURE(f, 0))(CAPTURE(f, 0), 0, CAPTURE(f, 3), CAPTURE(f, 4), CAPTURE(f, 5), CAPTURE(f, 6));
}

// These run no accessor. They give a hole or false for most of what no memo has, and the prelude's own access then makes one.
OUTLINE V search_bare(V o, V key)
{
    if (!is_record(o) || BODY(o)->proto || is_packed(V_P(o)) || !is_plain_name(key)) return HOLE;
    Shape* s = SHAPE(BODY(o));
    i64 n = shape_find(s, key);
    if (n >= 0 && PROPERTIES(s)[n].flags) return HOLE;
    // A shared shape has no index.
    if (!(s->flags & UNIQUE)) remember_read(V_P(o), key, n < 0 ? 0 : V_P(o), n, false);
    return keep(o), n < 0 ? 0 : +FIELD(o, n);
}
// The key is in the image.
INLINE V known_member(V o, V key)
{
    if (UNLIKELY(!is_tagged(o, OBJECT_TAG, OBJECT_TAG))) return HOLE;
    V found = recall(BODY(o), key);
    return LIKELY(found != HOLE) ? found : search_bare(o, key);
}
static B store_plainly(V o, Key key, V value)
{
    Memo* m = find_memo(STORES, BODY(o), key);
    B is_stored = m ? m->key == key && !store_growing(o, (V)m, value) : !is_packed(V_P(o)) && set_first(BODY(o), key, value, false);
    return keep(o), is_stored;
}
static B remove_type(V emitter, V events, Key type, B is_last)
{
    if (is_last) return store_plainly(emitter, parts.events_key, P_V(dyn_create(1)));
    B is_removed = is_record(events) && !is_packed(V_P(events)) && remove_own(V_P(events), type, true);
    return keep(events), is_removed;
}
// Adds the first listener or removes the last.
INLINE B store_only_listener(V emitter, V events, Key type, V listener, B keeps_type = true)
{
    Memo* m = find_memo(STORES, BODY(emitter), parts.events_count_key);
    if (!m || m->key != parts.events_count_key || !is_own(m) || emitter == events) return false;
    V count = value_by(m, BODY(emitter)), where = m->where;
    if (!V_is_number(count)) return false;
    if (!(keeps_type ? store_plainly(events, type, listener) : remove_type(emitter, events, type, V_f64(count) == 1))) return false;
    return UNTYPED(V, R_P(BODY(emitter)->slots) + where) = f64_V(V_f64(count) + (listener ? 1 : -1)), true;
}

// Apart, so that nothing comes between the call and its mark.
OUTLINE V call_listener(SIX)
{
    in_frame<EMIT_FRAME>(call<AS_ANNOUNCED>(f, self, a, b, c, d));
    PROPAGATE;
    return boolean(true);
}

#define FIND_LISTENERS              \
    NEED(a - IMAGE < CODE - IMAGE); \
    V events = known_member(self, parts.events_key), found = known_member(events, a)
SHORTCUT(emit)
{
    u64 count = state.call - 1;
    NEED(count <= 4 && a != parts.error_event);
    FIND_LISTENERS;
    if (!found) return boolean(false);
    B is_single = is_callable(found);
    NEED((is_single || is_plain_list(found)) && !is_stack_low());
    V last = count == 4 ? UNTYPED(V, state.arguments + 4) : 0;
    if (state.call = count; is_single) TAIL call_listener(found, self, b, c, d, last);
    for (u32 n = 0, length = LEN(found); n < length && !*throwing; n++) {
        V listener = n < LEN(found) ? element_or_undefined(found, n) : 0;
        if (UNLIKELY(!is_callable(listener))) TAIL counted<refuse_callee<NOT_A_FUNCTION>>(listener, self, a, b, c, d);
        state.call = count, call_listener(listener, self, b, c, d, last);
    }
    PROPAGATE;
    return boolean(true);
}
SHORTCUT(listener_count)
{
    FIND_LISTENERS;
    NEED(!b && (!found || is_callable(found) || is_plain_list(found)));
    return i64_V(!found ? 0 : is_callable(found) ? 1
                                                 : LEN(found));
}
SHORTCUT(add_listener)
{
    FIND_LISTENERS;
    NEED(is_callable(b) && !known_member(events, parts.addition_event));
    if (!found) {
        NEED(store_only_listener(self, events, a, b));
        return self;
    }
    B is_single = is_callable(found);
    NEED(is_single || is_plain_list(found));
    V most = known_member(self, parts.max_listeners_key) ?: +ELEMENT(R_P(parts.listener_limit), 0), count = is_single ? 1 : LEN(found);
    NEED(V_is_number(most) && (!V_f64(most) || count + 1 <= V_f64(most)));
    V list = new_list(count + 1);
    for (u64 n = 0; n < count; n++)
        part_push(list, is_single ? found : element_or_undefined(found, n));
    part_push(list, b);
    NEED(store_plainly(events, a, list));
    return self;
}
SHORTCUT(remove_listener)
{
    FIND_LISTENERS;
    NEED(is_callable(b));
    if (!found) return self;
    B is_single = is_callable(found);
    NEED((is_single || is_plain_list(found)) && !known_member(events, parts.removal_event));
    for (u64 at = is_single ? 1 : LEN(found); at--;) {
        V listener = is_single ? found : +ELEMENT(found, at), inner = listener == b ? b : is_callable(listener) ? remembered(listener, parts.listener_key)
                                                                                                                : HOLE;
        NEED(inner != HOLE);
        if (inner != b) continue;
        if (is_single) {
            V mode = known_member(self, parts.shape_mode_key);
            NEED(mode <= boolean(true) && store_only_listener(self, events, a, 0, is_true(mode)));
            break;
        }
        V rest = LEN(found) == 2 ? element_or_undefined(found, 1 - at) : new_list(LEN(found) - 1);
        for (u64 n = 0; LEN(found) != 2 && n < LEN(found); n++)
            if (n != at) part_push(rest, element_or_undefined(found, n));
        NEED(store_plainly(events, a, rest));
        break;
    }
    return self;
}
