export function toLocaleString(/* locale, options */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (length == 0)
        return "";

    var string = "";
    for (var i = 0; i < length; ++i) {
        if (i > 0)
            string += ",";
        var element = this[i];
        if (typeof element === "number" || typeof element === "bigint")
            string += $toString(element.toLocaleString($argument(0), $argument(1)));
    }

    return string;
}

export function at(index) {
    "use strict";

    var length = $typedArrayLength(this);

    var k = typeof index === "number" && (index | 0) === index ? index | 0 : $toIntegerOrInfinity(index);
    if (k < 0)
        k += length;

    return (k >= 0 && k < length) ? this[$toLength(k)] : undefined;
}

// The rows of the table name this one for a view whose class makes its results.
$overriddenName = "map";
export function mapOfView(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.map callback must be a function");

    var thisArg = $argument(1);
    var result = new this.constructor(length);
    for (var i = 0; i < length; ++i)
        result[i] = callback.$call(thisArg, this[i], i, this);
    return result;
}

$linkTimeConstant;
export function filteredViewOfOtherClass(constructor, ownConstructor, kept, count) {
    "use strict";

    if (!$isObject(constructor))
        $throwTypeError("constructor Property should not be null");
    var species = constructor.$$species;
    if ($isUndefinedOrNull(species) || species === ownConstructor)
        return undefined;
    if (!$isConstructor(species))
        $throwTypeError("species is not a constructor");
    var made = new species(count);
    if (!$isTypedArrayView(made))
        $throwTypeError("species constructor did not return a TypedArray View");
    if ($typedArrayLength(made) < count)
        $throwTypeError("TypedArray.prototype.slice constructed typed array of insufficient length");
    // It throws where one holds BigInts and the other numbers.
    new ownConstructor(made);
    for (var i = 0; i < count; ++i)
        made[i] = kept[i];
    return made;
}

// As mapOfView. The class is asked again behind the calls of the callback, which may have changed it.
$overriddenName = "filter";
export function filterOfView(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.filter callback must be a function");

    var thisArg = $argument(1);
    var ownConstructor = this.constructor;
    var kept = new ownConstructor(length);
    var count = 0;
    for (var i = 0; i < length; ++i) {
        var element = this[i];
        if (callback.$call(thisArg, element, i, this)) {
            // Behind the end of a view that has become shorter, the element kept is NaN, or zero where the elements are BigInts.
            if (element !== undefined)
                kept[count] = element;
            else if (typeof kept[count] === "number")
                kept[count] = NaN;
            ++count;
        }
    }

    var constructor = this.constructor;
    if (constructor !== ownConstructor && constructor !== undefined) {
        var made = $filteredViewOfOtherClass(constructor, ownConstructor, kept, count);
        if (made)
            return made;
    }

    var result = new ownConstructor(count);
    for (var k = 0; k < count; ++k)
        result[k] = kept[k];
    return result;
}

export function forEach(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.forEach callback must be a function");

    var thisArg = $argument(1);
    for (var i = 0; i < length; ++i)
        callback.$call(thisArg, this[i], i, this);
}

export function every(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.every callback must be a function");

    var thisArg = $argument(1);
    for (var i = 0; i < length; ++i) {
        if (!callback.$call(thisArg, this[i], i, this))
            return false;
    }
    return true;
}

export function some(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.some callback must be a function");

    var thisArg = $argument(1);
    for (var i = 0; i < length; ++i) {
        if (callback.$call(thisArg, this[i], i, this))
            return true;
    }
    return false;
}

export function find(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.find callback must be a function");

    var thisArg = $argument(1);
    for (var i = 0; i < length; ++i) {
        var element = this[i];
        if (callback.$call(thisArg, element, i, this))
            return element;
    }
    return undefined;
}

export function findIndex(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.findIndex callback must be a function");

    var thisArg = $argument(1);
    for (var i = 0; i < length; ++i) {
        if (callback.$call(thisArg, this[i], i, this))
            return i;
    }
    return -1;
}

export function findLast(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.findLast callback must be a function");

    var thisArg = $argument(1);
    for (var i = length - 1; i >= 0; --i) {
        var element = this[i];
        if (callback.$call(thisArg, element, i, this))
            return element;
    }
    return undefined;
}

export function findLastIndex(callback /*, thisArg */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.findLastIndex callback must be a function");

    var thisArg = $argument(1);
    for (var i = length - 1; i >= 0; --i) {
        if (callback.$call(thisArg, this[i], i, this))
            return i;
    }
    return -1;
}

export function reduce(callback /*, initialValue */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.reduce callback must be a function");

    var argumentCount = $argumentCount();
    if (length === 0 && argumentCount < 2)
        $throwTypeError("TypedArray.prototype.reduce of empty array with no initial value");

    var accumulator, i = 0;
    if (argumentCount > 1)
        accumulator = $argument(1);
    else
        accumulator = this[i++];

    for (; i < length; ++i)
        accumulator = callback.$call(undefined, accumulator, this[i], i, this);
    return accumulator;
}

export function reduceRight(callback /*, initialValue */) {
    "use strict";

    var length = $typedArrayLength(this);

    if (!$isCallable(callback))
        $throwTypeError("TypedArray.prototype.reduceRight callback must be a function");

    var argumentCount = $argumentCount();
    if (length === 0 && argumentCount < 2)
        $throwTypeError("TypedArray.prototype.reduceRight of empty array with no initial value");

    var accumulator, i = length - 1;
    if (argumentCount > 1)
        accumulator = $argument(1);
    else
        accumulator = this[i--];

    for (; i >= 0; --i)
        accumulator = callback.$call(undefined, accumulator, this[i], i, this);
    return accumulator;
}
