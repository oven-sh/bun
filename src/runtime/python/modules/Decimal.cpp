#include "config.h"
#include "Py.h"

#define CONFIG_64
#include "_decimal/libmpdec/mpdecimal.h"

namespace JSC::Py {

constexpr uint32_t floatOperation = MPD_Not_implemented;
constexpr struct {
    const char* name;
    uint32_t flag;
} conditions[] = { { "InvalidOperation", MPD_IEEE_Invalid_operation }, { "FloatOperation", floatOperation }, { "DivisionByZero", MPD_Division_by_zero }, { "Overflow", MPD_Overflow }, { "Underflow", MPD_Underflow },
    { "Subnormal", MPD_Subnormal }, { "Inexact", MPD_Inexact }, { "Rounded", MPD_Rounded }, { "Clamped", MPD_Clamped }, { "ConversionSyntax", MPD_Conversion_syntax }, { "DivisionImpossible", MPD_Division_impossible },
    { "DivisionUndefined", MPD_Division_undefined }, { "InvalidContext", MPD_Invalid_context } };
constexpr int signalCount = 9, roundingCount = MPD_ROUND_GUARD - 1;
constexpr mpd_context_t initialContext { 28, 999999, -999999, MPD_IEEE_Invalid_operation | MPD_Division_by_zero | MPD_Overflow, 0, 0, MPD_ROUND_HALF_EVEN, 0, 1 };
constexpr mpd_context_t maxContext { MPD_MAX_PREC, MPD_MAX_EMAX, MPD_MIN_EMIN, MPD_Traps, 0, 0, MPD_ROUND_HALF_EVEN, 0, 1 };

PY_STATIC(rationalType, &thisFile)
static JSValue decimalException() { return STATE(newExceptionType("decimal.DecimalException", ty().ArithmeticError)); }
static PyTuple* makeExceptions()
{
    PyTuple* all = newTuple(std::size(conditions));
    for (int i : { 8, 7, 6, 5, 4, 3, 2, 1, 0, 9, 10, 11, 12 }) {
        JSValue base = i < signalCount ? decimalException() : all->at(0);
        uint32_t flag = conditions[i].flag;
        all->set(i, newExceptionType((std::string("decimal.") + conditions[i].name).c_str(), flag == floatOperation ? tupleOf(base, ty().TypeError) : flag == MPD_Division_by_zero || flag == MPD_Division_undefined ? tupleOf(base, ty().ZeroDivisionError)
            : flag == MPD_Overflow ? all->slice(6, 8) : flag == MPD_Underflow ? tupleOf(all->at(6), all->at(7), all->at(5)) : base));
    }
    return all;
}
static Values exceptions() { return asTuple(STATE(makeExceptions()))->span(); }
static std::optional<uint32_t> flagOf(JSValue signal)
{
    ssize i = std::ranges::find(exceptions(), signal) - exceptions().begin();
    return i < signalCount ? std::optional(conditions[i].flag) : raise(ty().KeyError, "valid values for signals are:\n  [InvalidOperation, FloatOperation, DivisionByZero,\n   Overflow, Underflow, Subnormal, Inexact, Rounded,\n   Clamped]");
}
static PyList* signalsIn(uint32_t flags, std::initializer_list<int> order = { 0, 1, 2, 3, 4, 5, 6, 7, 8 })
{
    PyList* result = newList();
    for (int i : order)
        (flags & conditions[i].flag) && result->append(exceptions()[i]);
    return result;
}
// Nothing is raised if it has other keys.
static std::optional<uint32_t> flagsOfDict(PyDict* dict)
{
    uint32_t flags = 0;
    TRY(dict->size() == signalCount);
    for (int i = 0; i < signalCount; ++i)
        flags |= TRY(isTrue(TRY(TRY(dict->find(exceptions()[i]))))) * conditions[i].flag;
    return flags;
}
static std::optional<int> roundingNamed(JSValue name)
{
    for (int i = 0; i < roundingCount && isStr(name); ++i) {
        if (equalStrings(asStr(name), mpd_round_string[i]))
            return i;
    }
    return typeError("valid values for rounding are:\n  [ROUND_CEILING, ROUND_FLOOR, ROUND_UP, ROUND_DOWN,\n   ROUND_HALF_UP, ROUND_HALF_DOWN, ROUND_HALF_EVEN,\n   ROUND_05UP]");
}
static JSString* adopt(char* text)
{
    JSString* result = text ? newStr(text) : memoryError();
    return mpd_free(text), result;
}

struct PySignalDict : PyObject {
    PY_CELL(PySignalDict, PyObject)
    PY_FIELDS(Unowned<JSObject*>, context)
    uint32_t* check() { return flags ?: valueError("invalid signal dict"); }
    uint32_t* flags { nullptr };
};
PY_TYPE(SignalDictMixin, "decimal.SignalDictMixin", PySignalDict, object)
static JSValue signalDictType() { return STATE(call(ty().type, ID(SignalDict), tupleOf(TYPE(SignalDictMixin), TRY(importAttr(STR("collections.abc"), ID(MutableMapping)))), newDict())); }
INIT(SignalDictMixin)(PySignalDict* self, const Args&) { return !(self->flags = nullptr); }
SLOT(SignalDictMixin, mp_length)(PySignalDict* self) { return TRY(self->check()), signalCount; }
SLOT(SignalDictMixin, tp_iter)(PySignalDict* self) { return TRY(self->check()), iter(newTuple(exceptions().first(signalCount))); }
SLOT(SignalDictMixin, mp_subscript)(PySignalDict* self, JSValue key) { return pyBool(!!(*TRY(self->check()) & TRY(flagOf(key)))); }
SLOT(SignalDictMixin, mp_ass_subscript)(PySignalDict* self, JSValue key, JSValue value)
{
    uint32_t* flags = TRY(self->check());
    uint32_t flag = TRY(value ? flagOf(key) : valueError("signal keys cannot be deleted"));
    TRY(isTrue(value)) ? *flags |= flag : *flags &= ~flag;
    return true;
}
SLOT(SignalDictMixin, tp_repr)(PySignalDict* self)
{
    StrBuilder builder;
    for (auto [name, flag] : std::span(conditions, signalCount))
        builder.appendFormat("%s<class 'decimal.%s'>:%s", builder.isEmpty() ? "{" : ", ", name, *TRY(self->check()) & flag ? "True" : "False");
    builder.append('}');
    return builder.finish();
}
USE_SLOT(SignalDictMixin, tp_hash, hashNotImplemented)
SLOT(SignalDictMixin, tp_richcompare)(PySignalDict* self, JSValue other, CompareOp op)
{
    uint32_t* flags = TRY(self->check());
    auto otherFlags = typeOf(other) == signalDictType() ? *TRY(as<PySignalDict>(other)->check()) : isAnyDict(other) && (op == EQ || op == NE) ? flagsOfDict(asDict(other)) : std::nullopt;
    return hasError() ? JSValue() : otherFlags && (op == EQ || op == NE) ? pyBool(compareWith(op, *flags, *otherFlags)) : NotImplemented;
}
DEF(SignalDictMixin, copy)(PySignalDict* self)
{
    PyDict* result = newDict();
    for (int i = 0; i < signalCount; ++i)
        result->set(exceptions()[i], pyBool(!!(*TRY(self->check()) & conditions[i].flag)));
    return result;
}

struct PyDecimal : PyObject {
    PY_CELL(PyDecimal, PyObject)
    using Atom = Self;
    PY_FIELDS(PyBytes*, storage)
    operator mpd_t*() { return &number; }
    // Leaves a long coefficient to the collector.
    bool seal()
    {
        if (number.data == words) [[likely]]
            return true;
        mpd_uint_t* data = std::exchange(number.data, words);
        if ((storage = newBytes(asBytes(std::span(data, number.alloc)))))
            number.data = reinterpret_cast<mpd_uint_t*>(storage->data());
        mpd_set_static_data(&number);
        return mpd_free(data), !!storage;
    }
    mpd_t coefficient() const { return { MPD_STATIC | MPD_CONST_DATA, 0, number.digits, number.len, number.alloc, number.data }; }
    ssize cachedHash { -1 };
    mpd_t number { MPD_STATIC | MPD_STATIC_DATA, 0, 0, 0, 4, words };
    mpd_uint_t words[4];
};
PY_TYPE(Decimal, "decimal.Decimal", PyDecimal, object)
static bool isDecimal(JSValue value) { return value.isCell() && isInstanceOf(value, TYPE(Decimal)); }
static bool isOperand(JSValue value) { return isDecimal(value) || isInt(value); }
static Failure cannotConvert(JSValue value) { return typeError("conversion from %s to Decimal is not supported", value); }

static std::string numericText(const Str& text, bool isLenient)
{
    ssize start = 0, end = text.size();
    while (isLenient && end && Unicode::isSpace(text[end - 1]))
        --end;
    while (isLenient && start < end && Unicode::isSpace(text[start]))
        ++start;
    std::string result;
    while (start < end) {
        if (char32_t c = text[start++]; !isLenient || c != '_')
            result += c && c < 128 ? c : Unicode::isSpace(c) ? ' ' : TRY(Unicode::decimalValue(c) + 1) + '0' - 1;
    }
    return result;
}
static std::optional<std::string> textOfTuple(JSValue sequence)
{
    auto digit = [](JSValue value, int limit, const char* message) -> std::optional<int> { return isInt(value) && isValidIndex(TRY(toInt64(value)), limit) ? toCInt(value) : valueError(message); };
    Values items = FastSequence(sequence).span();
    if (items.size() != 3)
        return valueError("argument must be a sequence of length 3");
    std::string result = TRY(digit(items[0], 2, "sign must be an integer with the value 0 or 1")) ? "-" : "+", exponent;
    if (isStr(items[2]))
        result += equalStrings(asStr(items[2]), "F") ? "Inf" : equalStrings(asStr(items[2]), "n") ? "NaN" : TRY(equalStrings(asStr(items[2]), "N") ? "sNaN" : valueError("string argument in the third position must be 'F', 'n' or 'N'"));
    else
        exponent = 'E' + std::to_string(TRY(isInt(items[2]) ? intToSize(items[2]) : valueError("exponent must be an integer")));
    JSValue digits = items[1];
    TRY_KEEPING(isTuple(digits) || givesList(digits) || valueError("coefficient must be a tuple of digits"));
    for (JSValue item : FastSequence(digits).span())
        result.append(!result.ends_with('f'), '0' + TRY(digit(item, 10, "coefficient must be a tuple of digits")));
    return result.append(result.size() == 1, '0') + exponent;
}

struct PyDecimalContext : PyObject {
    PY_CELL(PyDecimalContext, PyObject)
    PY_FIELDS(PySignalDict*, traps, PySignalDict*, flags)
    bool needsFinalizing() { return traps || flags; }
    void willDie()
    {
        for (PySignalDict* dict : { traps.get(), flags.get() })
            dict && (dict->flags = nullptr);
    }
    JSValue expose(auto& field, uint32_t& bits)
    {
        if (!field) {
            field = as<PySignalDict>(TRY(call(signalDictType())));
            field->context = this, field->flags = &bits;
            watch(this);
        }
        return field;
    }
    bool note(uint32_t status) { return !(status & ~settings.status) || (mayHaveEffects() && (settings.status |= status)); }
    bool signal(uint32_t status)
    {
        TRY(note(status) && (!(status & MPD_Malloc_error) || memoryError()));
        if (!(status &= settings.traps))
            return true;
        PyList* causes = signalsIn(status, { 9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8 });
        (status & MPD_Invalid_operation) && causes->insert(0, exceptions()[0]);
        return raiseObject(signalsIn(status)->at(0), causes);
    }
    static bool setFlags(uint32_t& flags, JSValue value, bool mayBeList)
    {
        PoolScope poolScope;
        uint32_t result = 0;
        if (mayBeList && givesList(value)) {
            for (JSValue item : asList(value)->span())
                result |= TRY(flagOf(item));
        } else if (typeOf(value) == signalDictType())
            result = *TRY(as<PySignalDict>(value)->check());
        else
            result = TRY_OR(return !hasError() && raise(ty().KeyError, "invalid signal dict"), isAnyDict(value) ? flagsOfDict(asDict(value)) : typeError("argument must be a signal dict"));
        return flags = result, true;
    }

    ALWAYS_INLINE PyDecimal* produce(PyType* type, bool mustBeExact, const auto& function)
    {
        auto* result = make<PyDecimal>(type);
        uint32_t status = 0;
        function(*result, mustBeExact ? &maxContext : &settings, &status);
        if (mustBeExact && (status & (MPD_Inexact | MPD_Rounded | MPD_Clamped)))
            mpd_seterror(*result, MPD_Invalid_operation, &status);
        return result->seal() && signal(mustBeExact ? status & MPD_Errors : status) ? result : nullptr;
    }
    PyDecimal* fromText(PyType* type, const std::string& text, bool mustBeExact) { return produce(type, mustBeExact, [&](mpd_t* result, auto... rest) { mpd_qset_string(result, text.c_str(), rest...); }); }
    PyDecimal* fromInt(JSValue value, PyType* type = TYPE(Decimal), bool mustBeExact = true)
    {
        if (auto small = TRY(isInt(value) || typeError("argument must be an integer")) ? int64IfFits(value) : std::nullopt)
            return produce(type, mustBeExact, [&](mpd_t* result, auto... rest) { mpd_qset_i64(result, *small, rest...); });
        SetForScope unlimited(rt().config.intMaxStrDigits, 0);
        return fromText(type, std::string(asciiView(TRY(intToStr(value)))), mustBeExact);
    }
    PyDecimal* fromDouble(double value, PyType* type = TYPE(Decimal), bool mustBeExact = true)
    {
        if (!std::isfinite(value))
            return fromText(type, std::isnan(value) ? "NaN" : value < 0 ? "-Inf" : "Inf", true);
        int exponent;
        int64_t mantissa = std::ldexp(std::frexp(value, &exponent), 53);
        int places = mantissa ? std::max(53 - exponent - std::countr_zero<uint64_t>(mantissa), 0) : 0;
        return fromText(type, doubleToString(value, 'f', places, 0), mustBeExact);
    }
    PyDecimal* fromFloatOrInt(JSValue value, bool mustBeExact) { return isInt(value) ? fromInt(value, TYPE(Decimal), mustBeExact) : isFloat(value) ? fromDouble(floatValue(value), TYPE(Decimal), mustBeExact) : typeError("argument must be int or float"); }
    PyDecimal* rounded(PyDecimal* value) { return produce(TYPE(Decimal), false, [&](mpd_t* result, auto* context, auto* status) { mpd_qcopy(result, *value, status), mpd_qfinalize(result, context, status); }); }
    PyDecimal* from(JSValue value, PyType* type, bool mustBeExact)
    {
        if (auto* number = as<PyDecimal>(isDecimal(value) ? value : JSValue()); number && mustBeExact)
            return type == TYPE(Decimal) && isExactly(value, type) ? number : produce(type, true, [&](mpd_t* result, auto*, auto* status) { mpd_qcopy(result, *number, status); });
        else if (number)
            return mpd_isnan(*number) && number->number.digits > settings.prec - settings.clamp ? fromText(type, "", false) : rounded(number);
        if (isStr(value))
            return fromText(type, numericText(value, mustBeExact), mustBeExact);
        if (isTuple(value) || givesList(value))
            return fromText(type, TRY(textOfTuple(value)), mustBeExact);
        return isInt(value) ? fromInt(value, type, mustBeExact) : !isFloat(value) ? cannotConvert(value) : signal(floatOperation) ? fromDouble(floatValue(value), type, mustBeExact) : nullptr;
    }
    PyDecimal* operand(JSValue value) { return isDecimal(value) ? as<PyDecimal>(value) : isInt(value) ? fromInt(value) : cannotConvert(value); }
    template<auto function> PyDecimal* computeRounding(int rounding, auto... operands)
    {
        TRY_KEEPING(((operands = operand(operands)) && ...));
        SetForScope scope(settings.round, rounding);
        PyDecimal* result = produce(TYPE(Decimal), false, [&](mpd_t* result, const mpd_context_t* context, uint32_t* status) {
            if constexpr (requires { function(result, *as<PyDecimal>(operands)..., context, status); })
                function(result, *as<PyDecimal>(operands)..., context, status);
            else if constexpr (requires { function(result, *as<PyDecimal>(operands)..., status); })
                function(result, *as<PyDecimal>(operands)..., status);
            else
                function(result, *as<PyDecimal>(operands)...);
        });
        (ensureStillAliveHere(operands), ...);
        return result;
    }
    template<auto function> PyDecimal* compute(auto... operands) { return computeRounding<function>(settings.round, operands...); }

    mpd_context_t settings { initialContext };
    int capitals { 1 };
};

PY_TYPE(DecimalContext, "decimal.Context", PyDecimalContext, object)
static PyDecimalContext* newContext(const mpd_context_t& settings, int capitals = 1, PyType* type = TYPE(DecimalContext))
{
    auto* context = make<PyDecimalContext>(type);
    context->settings = settings, context->capitals = capitals;
    return context;
}
static Values templates()
{
    return asTuple(STATE(tupleOf(newContext(initialContext), newContext({ 9, 999999, -999999, initialContext.traps | MPD_Underflow | MPD_Clamped, 0, 0, MPD_ROUND_HALF_UP, 0, 1 }),
        newContext({ 9, 999999, -999999, 0, 0, 0, MPD_ROUND_HALF_EVEN, 0, 1 }))))->span();
}
static JSValue contextVariable() { return STATE(newContextVar(ID(decimal_context))); }
static PyDecimalContext* setContext(PyDecimalContext* context)
{
    if (std::ranges::contains(templates(), JSValue(context)))
        (context = newContext(context->settings, context->capitals))->settings.status = 0;
    return mayHaveEffects() && setContextVar(contextVariable(), context) ? context : nullptr;
}
static PyDecimalContext* currentContext()
{
    JSValue context = contextVarValue(contextVariable());
    return context && isInstanceOf(context, TYPE(DecimalContext)) ? as<PyDecimalContext>(context) : setContext(as<PyDecimalContext>(templates()[0]));
}
static PyDecimalContext* contextFrom(JSValue value) { return isNone(value) ? currentContext() : isInstanceOf(value, TYPE(DecimalContext)) ? as<PyDecimalContext>(value) : typeError("optional argument must be a context"); }

GETTER(DecimalContext, prec)(PyDecimalContext* self) { return pyInt(self->settings.prec); }
GETTER(DecimalContext, Emax)(PyDecimalContext* self) { return pyInt(self->settings.emax); }
GETTER(DecimalContext, Emin)(PyDecimalContext* self) { return pyInt(self->settings.emin); }
GETTER(DecimalContext, rounding)(PyDecimalContext* self) { return intern(mpd_round_string[self->settings.round]); }
GETTER(DecimalContext, capitals)(PyDecimalContext* self) { return pyInt(self->capitals); }
GETTER(DecimalContext, clamp)(PyDecimalContext* self) { return pyInt(self->settings.clamp); }
static bool setNumber(auto& field, JSValue value, ssize min, ssize max, const char* message)
{
    ssize number = TRY(value ? intToSize(value) : badInternalCall());
    return number < min || number > max ? valueError(message) : (field = number, true);
}
SETTER(DecimalContext, prec)(PyDecimalContext* self, JSValue value) { return setNumber(self->settings.prec, value, 1, MPD_MAX_PREC, "valid range for prec is [1, MAX_PREC]"); }
SETTER(DecimalContext, Emax)(PyDecimalContext* self, JSValue value) { return setNumber(self->settings.emax, value, 0, MPD_MAX_EMAX, "valid range for Emax is [0, MAX_EMAX]"); }
SETTER(DecimalContext, Emin)(PyDecimalContext* self, JSValue value) { return setNumber(self->settings.emin, value, MPD_MIN_EMIN, 0, "valid range for Emin is [MIN_EMIN, 0]"); }
SETTER(DecimalContext, rounding)(PyDecimalContext* self, JSValue value) { return self->settings.round = TRY(roundingNamed(orNone(value))), true; }
SETTER(DecimalContext, capitals)(PyDecimalContext* self, JSValue value) { return setNumber(self->capitals, value, 0, 1, "valid values for capitals are 0 or 1"); }
SETTER(DecimalContext, clamp)(PyDecimalContext* self, JSValue value) { return setNumber(self->settings.clamp, value, 0, 1, "valid values for clamp are 0 or 1"); }
static bool isNamed(JSValue name, JSString* expected) { return isStr(name) && equalStrings(asStr(name), expected); }
SLOT(DecimalContext, tp_getattro)(PyDecimalContext* self, JSValue name)
{
    return isNamed(name, ID(traps)) ? self->expose(self->traps, self->settings.traps) : isNamed(name, ID(flags)) ? self->expose(self->flags, self->settings.status) : genericGetAttr(self, name);
}
SLOT(DecimalContext, tp_setattro)(PyDecimalContext* self, JSValue name, JSValue value)
{
    TRY(value || attributeError("context attributes cannot be deleted"));
    return isNamed(name, ID(traps)) ? self->setFlags(self->settings.traps, value, false) : isNamed(name, ID(flags)) ? self->setFlags(self->settings.status, value, false) : genericSetAttr(self, name, value);
}
NEW(DecimalContext)(PyType* type, const Args&) { return newContext(as<PyDecimalContext>(templates()[0])->settings, 1, type); }
INIT(DecimalContext)(PyDecimalContext* self, JSValue prec, JSValue rounding, JSValue emin, JSValue emax, JSValue capitals, JSValue clamp, JSValue flags, JSValue traps)
{
    for (auto [value, set] : { std::pair { prec, &DecimalContext_set_prec }, { rounding, DecimalContext_set_rounding }, { emin, DecimalContext_set_Emin }, { emax, DecimalContext_set_Emax }, { capitals, DecimalContext_set_capitals }, { clamp, DecimalContext_set_clamp } })
        TRY(isNone(value) || set(self, value));
    return (isNone(traps) || self->setFlags(self->settings.traps, traps, true)) && (isNone(flags) || self->setFlags(self->settings.status, flags, true));
}
SLOT(DecimalContext, tp_repr)(PyDecimalContext* self)
{
    static const char* names[] = { "Clamped", "InvalidOperation", "DivisionByZero", "InvalidOperation", "InvalidOperation", "InvalidOperation", "Inexact", "InvalidOperation", "InvalidOperation", "InvalidOperation",
        "FloatOperation", "Overflow", "Rounded", "Subnormal", "Underflow" };
    char flags[MPD_MAX_SIGNAL_LIST], traps[MPD_MAX_SIGNAL_LIST];
    auto& settings = self->settings;
    mpd_lsnprint_signals(flags, sizeof(flags), settings.status, names), mpd_lsnprint_signals(traps, sizeof(traps), settings.traps, names);
    return format("Context(prec=%zd, rounding=%s, Emin=%zd, Emax=%zd, capitals=%d, clamp=%d, flags=%s, traps=%s)", settings.prec, mpd_round_string[settings.round], settings.emin, settings.emax, self->capitals, settings.clamp, +flags, +traps);
}
DEF(DecimalContext, __reduce__)(PyDecimalContext* self)
{
    return tupleOf(typeOf(self), tupleOf(DecimalContext_get_prec(self), DecimalContext_get_rounding(self), DecimalContext_get_Emin(self), DecimalContext_get_Emax(self), DecimalContext_get_capitals(self), DecimalContext_get_clamp(self), signalsIn(self->settings.status), signalsIn(self->settings.traps)));
}
DEF(DecimalContext, copy)(PyDecimalContext* self) { return newContext(self->settings, self->capitals); }
ALIAS(DecimalContext, __copy__, DecimalContext, copy)
DEF(DecimalContext, clear_flags)(PyDecimalContext* self) { return self->settings.status = 0, None; }
DEF(DecimalContext, clear_traps)(PyDecimalContext* self) { return self->settings.traps = 0, None; }
DEF(DecimalContext, Etiny)(PyDecimalContext* self) { return pyInt(mpd_etiny(&self->settings)); }
DEF(DecimalContext, Etop)(PyDecimalContext* self) { return pyInt(mpd_etop(&self->settings)); }
DEF(DecimalContext, radix)(JSValue) { return as<PyDecimalContext>(templates()[0])->fromInt(pyInt(10)); }
DEF(DecimalContext, create_decimal)(PyDecimalContext* self, JSValue value) { return self->from(value, TYPE(Decimal), false); }
DEF(DecimalContext, create_decimal_from_float)(PyDecimalContext* self, JSValue value) { return self->fromFloatOrInt(value, false); }
DEF(DecimalContext, _apply)(PyDecimalContext* self, JSValue x) { return self->rounded(TRY(self->operand(x))); }
DEF(DecimalContext, copy_decimal)(PyDecimalContext* self, JSValue x) { return self->operand(x); }
DEF(DecimalContext, canonical)(JSValue, JSValue x) { return isDecimal(x) ? x : typeError("argument must be a Decimal"); }
DEF(DecimalContext, is_canonical)(JSValue self, JSValue x) { return pyBool(mpd_iscanonical(*as<PyDecimal>(TRY(DecimalContext_canonical(self, x))))); }
DEF(DecimalContext, is_normal)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_isnormal(*TRY(self->operand(x)), &self->settings)); }
DEF(DecimalContext, is_subnormal)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_issubnormal(*TRY(self->operand(x)), &self->settings)); }
DEF(DecimalContext, number_class)(PyDecimalContext* self, JSValue x) { return newStr(mpd_class(*TRY(self->operand(x)), &self->settings)); }
DEF(DecimalContext, to_sci_string)(PyDecimalContext* self, JSValue x) { return adopt(mpd_to_sci(*TRY(self->operand(x)), self->capitals)); }
DEF(DecimalContext, to_eng_string)(PyDecimalContext* self, JSValue x) { return adopt(mpd_to_eng(*TRY(self->operand(x)), self->capitals)); }
DEF(DecimalContext, same_quantum)(PyDecimalContext* self, JSValue x, JSValue y) { return pyBool(mpd_same_quantum(*TRY(self->operand(x)), *TRY(self->operand(y)))); }
DEF(DecimalContext, power)(PyDecimalContext* self, JSValue a, JSValue b, JSValue modulus) { return isNone(modulus) ? self->compute<mpd_qpow>(a, b) : self->compute<mpd_qpowmod>(a, b, modulus); }
DEF(DecimalContext, fma)(PyDecimalContext* self, JSValue x, JSValue y, JSValue z) { return self->compute<mpd_qfma>(x, y, z); }
DEF(DecimalContext, divmod)(PyDecimalContext* self, JSValue x, JSValue y)
{
    PyDecimal *a = TRY(self->operand(x)), *b = TRY(self->operand(y)), *rest = make<PyDecimal>(TYPE(Decimal));
    PyDecimal* quotient = self->produce(TYPE(Decimal), false, [&](mpd_t* result, auto... more) { mpd_qdivmod(result, *rest, *a, *b, more...); });
    return rest->seal() && quotient ? tupleOf(quotient, rest) : nullptr;
}
DEF(DecimalContext, exp)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qexp>(x); }
DEF(DecimalContext, ln)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qln>(x); }
DEF(DecimalContext, log10)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qlog10>(x); }
DEF(DecimalContext, next_minus)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qnext_minus>(x); }
DEF(DecimalContext, next_plus)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qnext_plus>(x); }
DEF(DecimalContext, normalize)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qreduce>(x); }
DEF(DecimalContext, sqrt)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qsqrt>(x); }
DEF(DecimalContext, logb)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qlogb>(x); }
DEF(DecimalContext, logical_invert)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qinvert>(x); }
DEF(DecimalContext, abs)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qabs>(x); }
DEF(DecimalContext, minus)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qminus>(x); }
DEF(DecimalContext, plus)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qplus>(x); }
DEF(DecimalContext, to_integral)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qround_to_int>(x); }
DEF(DecimalContext, to_integral_value)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qround_to_int>(x); }
DEF(DecimalContext, to_integral_exact)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qround_to_intx>(x); }
DEF(DecimalContext, copy_abs)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qcopy_abs>(x); }
DEF(DecimalContext, copy_negate)(PyDecimalContext* self, JSValue x) { return self->compute<mpd_qcopy_negate>(x); }
DEF(DecimalContext, compare)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qcompare>(x, y); }
DEF(DecimalContext, compare_signal)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qcompare_signal>(x, y); }
DEF(DecimalContext, max)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qmax>(x, y); }
DEF(DecimalContext, max_mag)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qmax_mag>(x, y); }
DEF(DecimalContext, min)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qmin>(x, y); }
DEF(DecimalContext, min_mag)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qmin_mag>(x, y); }
DEF(DecimalContext, next_toward)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qnext_toward>(x, y); }
DEF(DecimalContext, remainder_near)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qrem_near>(x, y); }
DEF(DecimalContext, logical_and)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qand>(x, y); }
DEF(DecimalContext, logical_or)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qor>(x, y); }
DEF(DecimalContext, logical_xor)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qxor>(x, y); }
DEF(DecimalContext, rotate)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qrotate>(x, y); }
DEF(DecimalContext, scaleb)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qscaleb>(x, y); }
DEF(DecimalContext, shift)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qshift>(x, y); }
DEF(DecimalContext, compare_total)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_compare_total>(x, y); }
DEF(DecimalContext, compare_total_mag)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_compare_total_mag>(x, y); }
DEF(DecimalContext, copy_sign)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qcopy_sign>(x, y); }
DEF(DecimalContext, add)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qadd>(x, y); }
DEF(DecimalContext, divide)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qdiv>(x, y); }
DEF(DecimalContext, divide_int)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qdivint>(x, y); }
DEF(DecimalContext, multiply)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qmul>(x, y); }
DEF(DecimalContext, quantize)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qquantize>(x, y); }
DEF(DecimalContext, remainder)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qrem>(x, y); }
DEF(DecimalContext, subtract)(PyDecimalContext* self, JSValue x, JSValue y) { return self->compute<mpd_qsub>(x, y); }
DEF(DecimalContext, is_finite)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_isfinite(*TRY(self->operand(x)))); }
DEF(DecimalContext, is_infinite)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_isinfinite(*TRY(self->operand(x)))); }
DEF(DecimalContext, is_nan)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_isnan(*TRY(self->operand(x)))); }
DEF(DecimalContext, is_qnan)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_isqnan(*TRY(self->operand(x)))); }
DEF(DecimalContext, is_snan)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_issnan(*TRY(self->operand(x)))); }
DEF(DecimalContext, is_signed)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_issigned(*TRY(self->operand(x)))); }
DEF(DecimalContext, is_zero)(PyDecimalContext* self, JSValue x) { return pyBool(mpd_iszero(*TRY(self->operand(x)))); }

struct PyLocalContext : PyObject {
    PY_CELL(PyLocalContext, PyObject)
    PY_FIELDS(PyDecimalContext*, local, PyDecimalContext*, outer)
};
PY_TYPE(ContextManager, "decimal.ContextManager", PyLocalContext, object)
DEF(ContextManager, __enter__)(PyLocalContext* self) { return setContext(self->local); }
DEF(ContextManager, __exit__, "(*args, /)")(PyLocalContext* self, const Args&) { return noneIf(setContext(self->outer)); }

static bool checkFinite(PyDecimal* self, const char* what) { return !mpd_isspecial(*self) || (mpd_isnan(*self) ? valueError("cannot convert NaN to %s", what) : overflowError("cannot convert Infinity to %s", what)); }
static JSValue signedCoefficient(PyDecimal* self)
{
    SetForScope unlimited(rt().config.intMaxStrDigits, 0);
    mpd_t coefficient = self->coefficient();
    JSValue result = coefficient.len == 1 ? pyInt(*coefficient.data) : TRY(intFromStr(TRY(adopt(mpd_to_sci(&coefficient, 1))), 10));
    return mpd_isnegative(*self) ? negative(result) : result;
}
static JSValue powerOfTen(int64_t exponent) { return exponent < 1LL << 40 ? power(pyInt(10), pyInt(exponent)) : memoryError(); }
static JSValue toInteger(PyDecimal* self, int rounding)
{
    PyDecimalContext* context = TRY(currentContext());
    self = TRY(checkFinite(self, "integer") ? context->computeRounding<mpd_qround_to_int>(rounding, self) : nullptr);
    return !self->number.exp || mpd_iszero(*self) ? signedCoefficient(self) : multiply(TRY(signedCoefficient(self)), TRY(powerOfTen(self->number.exp)));
}
template<auto function> static JSValue computeWith(JSValue rounding, JSValue contextOrNone, auto... operands)
{
    PyDecimalContext* context = TRY(contextFrom(contextOrNone));
    return context->computeRounding<function>(isNone(rounding) ? context->settings.round : TRY(roundingNamed(rounding)), operands...);
}

ONLY_WRITES(Decimal, Nothing, ALL)
NEW(Decimal)(PyType* type, JSValue value, JSValue context) { return TRY(contextFrom(context))->from(value, type, true); }
static JSValue asInstanceOf(PyType* type, JSValue number) { return number && type != TYPE(Decimal) ? call(type, number) : number; }
CLASSMETHOD(Decimal, from_float)(PyType* type, JSValue value) { return asInstanceOf(type, TRY(currentContext())->fromFloatOrInt(value, true)); }
CLASSMETHOD(Decimal, from_number)(PyType* type, JSValue value) { return isOperand(value) || isFloat(value) ? asInstanceOf(type, TRY(currentContext())->from(value, TYPE(Decimal), true)) : cannotConvert(value); }
DEF(Decimal, exp)(JSValue self, JSValue context) { return DecimalContext_exp(TRY(contextFrom(context)), self); }
DEF(Decimal, ln)(JSValue self, JSValue context) { return DecimalContext_ln(TRY(contextFrom(context)), self); }
DEF(Decimal, log10)(JSValue self, JSValue context) { return DecimalContext_log10(TRY(contextFrom(context)), self); }
DEF(Decimal, next_minus)(JSValue self, JSValue context) { return DecimalContext_next_minus(TRY(contextFrom(context)), self); }
DEF(Decimal, next_plus)(JSValue self, JSValue context) { return DecimalContext_next_plus(TRY(contextFrom(context)), self); }
DEF(Decimal, normalize)(JSValue self, JSValue context) { return DecimalContext_normalize(TRY(contextFrom(context)), self); }
DEF(Decimal, sqrt)(JSValue self, JSValue context) { return DecimalContext_sqrt(TRY(contextFrom(context)), self); }
DEF(Decimal, logb)(JSValue self, JSValue context) { return DecimalContext_logb(TRY(contextFrom(context)), self); }
DEF(Decimal, logical_invert)(JSValue self, JSValue context) { return DecimalContext_logical_invert(TRY(contextFrom(context)), self); }
DEF(Decimal, is_normal)(JSValue self, JSValue context) { return DecimalContext_is_normal(TRY(contextFrom(context)), self); }
DEF(Decimal, is_subnormal)(JSValue self, JSValue context) { return DecimalContext_is_subnormal(TRY(contextFrom(context)), self); }
DEF(Decimal, number_class)(JSValue self, JSValue context) { return DecimalContext_number_class(TRY(contextFrom(context)), self); }
DEF(Decimal, to_eng_string)(JSValue self, JSValue context) { return DecimalContext_to_eng_string(TRY(contextFrom(context)), self); }
DEF(Decimal, compare)(JSValue self, JSValue other, JSValue context) { return DecimalContext_compare(TRY(contextFrom(context)), self, other); }
DEF(Decimal, compare_signal)(JSValue self, JSValue other, JSValue context) { return DecimalContext_compare_signal(TRY(contextFrom(context)), self, other); }
DEF(Decimal, max)(JSValue self, JSValue other, JSValue context) { return DecimalContext_max(TRY(contextFrom(context)), self, other); }
DEF(Decimal, max_mag)(JSValue self, JSValue other, JSValue context) { return DecimalContext_max_mag(TRY(contextFrom(context)), self, other); }
DEF(Decimal, min)(JSValue self, JSValue other, JSValue context) { return DecimalContext_min(TRY(contextFrom(context)), self, other); }
DEF(Decimal, min_mag)(JSValue self, JSValue other, JSValue context) { return DecimalContext_min_mag(TRY(contextFrom(context)), self, other); }
DEF(Decimal, next_toward)(JSValue self, JSValue other, JSValue context) { return DecimalContext_next_toward(TRY(contextFrom(context)), self, other); }
DEF(Decimal, remainder_near)(JSValue self, JSValue other, JSValue context) { return DecimalContext_remainder_near(TRY(contextFrom(context)), self, other); }
DEF(Decimal, logical_and)(JSValue self, JSValue other, JSValue context) { return DecimalContext_logical_and(TRY(contextFrom(context)), self, other); }
DEF(Decimal, logical_or)(JSValue self, JSValue other, JSValue context) { return DecimalContext_logical_or(TRY(contextFrom(context)), self, other); }
DEF(Decimal, logical_xor)(JSValue self, JSValue other, JSValue context) { return DecimalContext_logical_xor(TRY(contextFrom(context)), self, other); }
DEF(Decimal, rotate)(JSValue self, JSValue other, JSValue context) { return DecimalContext_rotate(TRY(contextFrom(context)), self, other); }
DEF(Decimal, scaleb)(JSValue self, JSValue other, JSValue context) { return DecimalContext_scaleb(TRY(contextFrom(context)), self, other); }
DEF(Decimal, shift)(JSValue self, JSValue other, JSValue context) { return DecimalContext_shift(TRY(contextFrom(context)), self, other); }
DEF(Decimal, compare_total)(JSValue self, JSValue other, JSValue context) { return DecimalContext_compare_total(TRY(contextFrom(context)), self, other); }
DEF(Decimal, compare_total_mag)(JSValue self, JSValue other, JSValue context) { return DecimalContext_compare_total_mag(TRY(contextFrom(context)), self, other); }
DEF(Decimal, copy_sign)(JSValue self, JSValue other, JSValue context) { return DecimalContext_copy_sign(TRY(contextFrom(context)), self, other); }
DEF(Decimal, same_quantum)(JSValue self, JSValue other, JSValue context) { return DecimalContext_same_quantum(TRY(contextFrom(context)), self, other); }
DEF(Decimal, is_finite)(PyDecimal* self) { return pyBool(mpd_isfinite(*self)); }
DEF(Decimal, is_infinite)(PyDecimal* self) { return pyBool(mpd_isinfinite(*self)); }
DEF(Decimal, is_nan)(PyDecimal* self) { return pyBool(mpd_isnan(*self)); }
DEF(Decimal, is_qnan)(PyDecimal* self) { return pyBool(mpd_isqnan(*self)); }
DEF(Decimal, is_snan)(PyDecimal* self) { return pyBool(mpd_issnan(*self)); }
DEF(Decimal, is_signed)(PyDecimal* self) { return pyBool(mpd_issigned(*self)); }
DEF(Decimal, is_zero)(PyDecimal* self) { return pyBool(mpd_iszero(*self)); }
DEF(Decimal, is_canonical)(PyDecimal* self) { return pyBool(mpd_iscanonical(*self)); }
SLOT(Decimal, nb_negative)(JSValue self) { return DecimalContext_minus(TRY(currentContext()), self); }
SLOT(Decimal, nb_positive)(JSValue self) { return DecimalContext_plus(TRY(currentContext()), self); }
SLOT(Decimal, nb_absolute)(JSValue self) { return DecimalContext_abs(TRY(currentContext()), self); }
SLOT(Decimal, nb_add)(JSValue a, JSValue b) { return isOperand(a) && isOperand(b) ? DecimalContext_add(TRY(currentContext()), a, b) : NotImplemented; }
SLOT(Decimal, nb_subtract)(JSValue a, JSValue b) { return isOperand(a) && isOperand(b) ? DecimalContext_subtract(TRY(currentContext()), a, b) : NotImplemented; }
SLOT(Decimal, nb_multiply)(JSValue a, JSValue b) { return isOperand(a) && isOperand(b) ? DecimalContext_multiply(TRY(currentContext()), a, b) : NotImplemented; }
SLOT(Decimal, nb_true_divide)(JSValue a, JSValue b) { return isOperand(a) && isOperand(b) ? DecimalContext_divide(TRY(currentContext()), a, b) : NotImplemented; }
SLOT(Decimal, nb_remainder)(JSValue a, JSValue b) { return isOperand(a) && isOperand(b) ? DecimalContext_remainder(TRY(currentContext()), a, b) : NotImplemented; }
SLOT(Decimal, nb_floor_divide)(JSValue a, JSValue b) { return isOperand(a) && isOperand(b) ? DecimalContext_divide_int(TRY(currentContext()), a, b) : NotImplemented; }
SLOT(Decimal, nb_divmod)(JSValue a, JSValue b) { return isOperand(a) && isOperand(b) ? DecimalContext_divmod(TRY(currentContext()), a, b) : NotImplemented; }
SLOT(Decimal, nb_power)(JSValue a, JSValue b, JSValue modulus) { return isOperand(a) && isOperand(b) && (isNone(modulus) || isOperand(modulus)) ? DecimalContext_power(TRY(currentContext()), a, b, modulus) : NotImplemented; }
SLOT(Decimal, nb_bool)(PyDecimal* self) { return !mpd_iszero(*self); }
SLOT(Decimal, tp_str)(PyDecimal* self) { return DecimalContext_to_sci_string(TRY(currentContext()), self); }
SLOT(Decimal, tp_repr)(PyDecimal* self) { return format("Decimal('%U')", Decimal_tp_str(self)); }
SLOT(Decimal, nb_int)(PyDecimal* self) { return toInteger(self, MPD_ROUND_DOWN); }
SLOT(Decimal, nb_float)(PyDecimal* self) { return mpd_issnan(*self) ? valueError("cannot convert signaling NaN to float") : floatFromString(!mpd_isnan(*self) ? TRY(Decimal_tp_str(self)) : mpd_isnegative(*self) ? STR("-nan") : ID(nan)); }
SLOT(Decimal, tp_richcompare)(PyDecimal* a, JSValue other, CompareOp op)
{
    PyDecimalContext* context = TRY(currentContext());
    bool isEquality = op == EQ || op == NE;
    if (isEquality && isComplex(other))
        other = TRY_OR(return NotImplemented, as<PyComplex>(other)->imag ? JSValue() : pyFloat(as<PyComplex>(other)->real));
    if (isFloat(other))
        other = TRY((isEquality ? context->note(floatOperation) : context->signal(floatOperation)) ? context->fromDouble(floatValue(other)) : nullptr);
    else if (JSValue rational = other; !isOperand(other)) {
        TRY_OR(return NotImplemented, TRY(isInstance(rational, rationalType())));
        other = TRY(context->fromInt(TRY(getAttr(rational, ID(numerator)))));
        if (PyDecimal* denominator = mpd_isspecial(*a) ? nullptr : TRY(context->fromInt(TRY(getAttr(rational, ID(denominator)))))) {
            uint32_t status = 0;
            mpd_t integral = a->number;
            integral.exp = 0;
            a = TRY(context->produce(TYPE(Decimal), true, [&](mpd_t* result, auto...) { mpd_qmul(result, &integral, *denominator, &maxContext, &status), result->exp = a->number.exp; }));
            TRY(!status || valueError("exact conversion for comparison failed"));
        }
    }
    PyDecimal* b = TRY(context->operand(other));
    uint32_t status = 0;
    if (int order = mpd_qcmp(*a, *b, &status); order != INT_MAX)
        return pyBool(compareWith(op, order, 0));
    return (isEquality && !mpd_issnan(*a) && !mpd_issnan(*b)) || context->signal(status) ? pyBool(op == NE) : JSValue();
}
SLOT(Decimal, tp_hash)(PyDecimal* self)
{
    if (mpd_isspecial(*self))
        return mpd_issnan(*self) ? typeError("Cannot hash a signaling NaN value") : mpd_isnan(*self) ? identityHash(self) : 314159 * mpd_arith_sign(*self);
    if (self->cachedHash != -1)
        return self->cachedHash;
    constexpr uint64_t modulus = (1ULL << 61) - 1, inverseOfTen = 2075258708292324556;
    UInt128 result = 0, factor = self->number.exp < 0 ? inverseOfTen : 10;
    for (mpd_uint_t word : std::span(self->number.data, self->number.len) | std::views::reverse)
        result = (result * MPD_RADIX + word) % modulus;
    for (uint64_t exponent = std::abs(self->number.exp); exponent; exponent /= 2, factor = factor * factor % modulus)
        result = exponent % 2 ? result * factor % modulus : result;
    return self->cachedHash = !mpd_isnegative(*self) ? result : result == 1 ? -2 : -result;
}
DEF(Decimal, to_integral_value)(JSValue self, JSValue rounding, JSValue context) { return computeWith<mpd_qround_to_int>(rounding, context, self); }
ALIAS(Decimal, to_integral, Decimal, to_integral_value)
DEF(Decimal, to_integral_exact)(JSValue self, JSValue rounding, JSValue context) { return computeWith<mpd_qround_to_intx>(rounding, context, self); }
DEF(Decimal, quantize)(JSValue self, JSValue other, JSValue rounding, JSValue context) { return computeWith<mpd_qquantize>(rounding, context, self, other); }
DEF(Decimal, fma)(JSValue self, JSValue other, JSValue third, JSValue context) { return DecimalContext_fma(TRY(contextFrom(context)), self, other, third); }
DEF(Decimal, adjusted)(PyDecimal* self) { return pyInt(mpd_isspecial(*self) ? 0 : mpd_adjexp(*self)); }
DEF(Decimal, canonical)(JSValue self) { return self; }
ALIAS(Decimal, conjugate, Decimal, canonical)
ALIAS(Decimal, __copy__, Decimal, canonical)
DEF(Decimal, __deepcopy__)(JSValue self, JSValue) { return self; }
SHARE(Decimal, DecimalContext, radix)
DEF(Decimal, copy_abs)(JSValue self) { return DecimalContext_copy_abs(as<PyDecimalContext>(templates()[0]), self); }
DEF(Decimal, copy_negate)(JSValue self) { return DecimalContext_copy_negate(as<PyDecimalContext>(templates()[0]), self); }
GETTER(Decimal, real)(JSValue self) { return self; }
GETTER(Decimal, imag)(JSValue) { return as<PyDecimalContext>(templates()[0])->fromInt(pyInt(0)); }
DEF(Decimal, __ceil__)(PyDecimal* self) { return toInteger(self, MPD_ROUND_CEILING); }
DEF(Decimal, __floor__)(PyDecimal* self) { return toInteger(self, MPD_ROUND_FLOOR); }
DEF(Decimal, __trunc__)(PyDecimal* self) { return toInteger(self, MPD_ROUND_DOWN); }
DEF(Decimal, __round__)(PyDecimal* self, JSValue digits)
{
    if (!digits)
        return toInteger(self, MPD_ROUND_HALF_EVEN);
    mpd_uint_t one = 1;
    mpd_t quantum { MPD_STATIC | MPD_CONST_DATA, -std::max(TRY(isInt(digits) ? intToSize(digits) : typeError("optional arg must be an integer")), -ssizeMax), 1, 1, 1, &one };
    return TRY(currentContext())->produce(TYPE(Decimal), false, [&](mpd_t* result, auto... rest) { mpd_qquantize(result, *self, &quantum, rest...); });
}
DEF(Decimal, __complex__)(PyDecimal* self) { return newComplex(floatValue(TRY(Decimal_nb_float(self)))); }
DEF(Decimal, __reduce__)(PyDecimal* self) { return tupleOf(typeOf(self), tupleOf(TRY(Decimal_tp_str(self)))); }
DEF(Decimal, __sizeof__)(PyDecimal* self) { return pyInt(typeOf(self)->basicSize + (self->storage ? self->storage->size() : 0)); }
DEF(Decimal, as_integer_ratio)(PyDecimal* self)
{
    JSValue numerator = TRY(checkFinite(self, "integer ratio") ? signedCoefficient(self) : JSValue());
    JSValue scale = TRY(powerOfTen(mpd_iszero(*self) ? 0 : std::abs(self->number.exp)));
    if (self->number.exp >= 0)
        return tupleOf(TRY(multiply(numerator, scale)), pyInt(1));
    JSValue divisor = TRY(intGCD(numerator, scale));
    return tupleOf(TRY(floorDivide(numerator, divisor)), TRY(floorDivide(scale, divisor)));
}
static JSValue makeTupleType()
{
    JSValue type = TRY(call(importAttr(ID(collections), ID(namedtuple)), ID(DecimalTuple), STR("sign digits exponent")));
    return !isType(type) ? typeError("type is expected from namedtuple call") : setAttr(type, ID(__module__), ID(decimal)) ? type : JSValue();
}
static JSValue tupleType() { return STATE(makeTupleType()); }
DEF(Decimal, as_tuple)(PyDecimal* self)
{
    mpd_t coefficient = self->coefficient();
    Str text = mpd_isinfinite(*self) ? STR("0") : coefficient.len ? TRY(adopt(mpd_to_sci(&coefficient, 1))) : emptyStr();
    PyTuple* digits = TRY(newTuple(text.size()));
    for (ssize i = 0; i < text.size(); ++i)
        digits->set(i, pyInt(text[i] - '0'));
    return call(tupleType(), pyInt(mpd_sign(*self)), digits, mpd_isinfinite(*self) ? STR("F") : mpd_isqnan(*self) ? STR("n") : mpd_issnan(*self) ? STR("N") : pyInt(self->number.exp));
}
DEF(Decimal, __format__)(PyDecimal* self, StrObject specObject, JSValue override)
{
    PyDecimalContext* context = TRY(currentContext());
    std::string text(TRY(utf8(specObject)).view());
    TRY(!text.ends_with('N') || deprecationWarning("Format specifier 'N' is deprecated and slated for removal in Python 3.18"));
    bool fillsWithNUL = text.starts_with('\0') && (text[0] = '_');
    mpd_spec_t spec;
    if (!mpd_parse_fmt_str(&spec, text.c_str(), context->capitals)) {
        JSValue result = callAttr(TRY(call(STATE(importAttr(ID(_pydecimal), ID(Decimal))), TRY(Decimal_tp_str(self)))), ID(__format__), specObject, context);
        return result || !errorMatches(ty().ValueError) ? result : valueError("invalid format string");
    }
    if (fillsWithNUL)
        spec.fill[0] = '\xff';
    TRY(!override || isDict(override) || typeError("optional argument must be a dict"));
    CString pieces[3];
    for (CString* piece = pieces; auto [field, key] : { std::pair { &spec.dot, ID(decimal_point) }, { &spec.sep, ID(thousands_sep) }, { &spec.grouping, ID(grouping) } }) {
        JSValue value = override ? TRY(asDict(override)->find(key)) : JSValue();
        if (wchar_t wide[2]; !override && field != &spec.grouping && (strlen(*field) > 1 || !isASCII(**field)))
            value = TRY(mbstowcs(wide, *field, 2) == 1 ? characterStr(*wide) : valueError("invalid decimal point or unsupported combination of LC_CTYPE and LC_NUMERIC"));
        if (value)
            *field = *piece++ = TRY(isStr(value) ? utf8(value) : typeError("bad argument type for built-in operation"));
    }
    TRY(!override || mpd_validate_lconv(&spec) >= 0 || valueError("invalid override dict"));
    uint32_t status = 0;
    char* formatted = TRY_OR(return status & MPD_Malloc_error ? memoryError() : valueError("format specification exceeds internal limits of _decimal"), mpd_qformat_spec(*self, &spec, &context->settings, &status));
    std::span result(formatted, strlen(formatted));
    std::ranges::replace(result, '\xff', '\0');
    JSString* decoded = decodeUTF8(asBytes(result));
    return mpd_free(formatted), decoded;
}

DEF(decimal, getcontext)() { return currentContext(); }
DEF(decimal, setcontext)(JSValue context) { return isInstanceOf(context, TYPE(DecimalContext)) ? noneIf(setContext(as<PyDecimalContext>(context))) : typeError("argument must be a context"); }
DEF(decimal, localcontext, "(ctx=None, *, prec=None, rounding=None, Emin=None, Emax=None, capitals=None, clamp=None, flags=None, traps=None)")(JSValue context, JSValue prec, JSValue rounding, JSValue emin, JSValue emax, JSValue capitals, JSValue clamp, JSValue flags, JSValue traps)
{
    auto* manager = make<PyLocalContext>(TYPE(ContextManager));
    manager->outer = OWN(TRY(currentContext()));
    manager->local = as<PyDecimalContext>(DecimalContext_copy(TRY(contextFrom(context))));
    return DecimalContext___init__(manager->local, prec, rounding, emin, emax, capitals, clamp, flags, traps) ? manager : nullptr;
}
DEF(decimal, IEEEContext)(ssize bits)
{
    mpd_context_t settings;
    return bits > 0 && bits <= INT_MAX && mpd_ieee_context(&settings, bits) >= 0 ? newContext(settings) : valueError("argument must be a multiple of 32, with a maximum of %d", MPD_IEEE_CONTEXT_MAX_BITS);
}
DEF(decimal, __getattr__, "(*args, /)")(const Args& args)
{
    if (!isNamed(TRY(unpackArgs("__getattr__", args, 1, 1)) ? args[0] : None, ID(__version__)))
        return attributeError("module 'decimal' has no attribute %R", args[0]);
    return deprecationWarning("'__version__' is deprecated and slated for removal in Python 3.20") ? STR("1.70") : nullptr;
}
PY_MODULE(decimal, "_decimal")(PyModule* module)
{
    static std::once_flag once;
    std::call_once(once, mpd_setminalloc, 4);
    TRY(callAttr(importAttr(ID(numbers), ID(Number)), ID(register), TYPE(Decimal)) && (rationalType() = importAttr(ID(numbers), ID(Rational))) && tupleType() && signalDictType());
    TRY(module->add(TYPE(Decimal)) && module->add(TYPE(DecimalContext)) && module->add(asType(tupleType())) && module->add(asType(decimalException())));
    for (int i : { 8, 7, 6, 5, 4, 3, 2, 1, 0, 9, 10, 11, 12 })
        module->add(asType(exceptions()[i]));
    module->add("DefaultContext", templates()[0]), module->add("HAVE_CONTEXTVAR", True), module->add("HAVE_THREADS", True), module->add("BasicContext", templates()[1]), module->add("ExtendedContext", templates()[2]);
    addConstants(module, "MAX_PREC, MAX_EMAX, MIN_EMIN, MIN_ETINY, IEEE_CONTEXT_MAX_BITS", { MPD_MAX_PREC, MPD_MAX_EMAX, MPD_MIN_EMIN, MPD_MIN_ETINY, MPD_IEEE_CONTEXT_MAX_BITS });
    for (const char* name : std::span(mpd_round_string, roundingCount))
        module->add(name, intern(name));
    return module->add("SPEC_VERSION", "1.70") && module->add("__libmpdec_version__", mpd_version());
}

#include "Decimal.inc"

} // namespace JSC::Py
