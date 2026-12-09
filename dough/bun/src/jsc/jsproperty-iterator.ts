"use on demand";

/**
 * Runtime flag set passed to `JSPropertyIterator.init`.
 *
 * `Default` is `own_properties_only = true`,
 * `observable = true`, `only_non_index_properties = false`,
 * `include_symbols = false`.
 */
export class JSPropertyIteratorOptions implements Value {
  constructor(
    readonly skipEmptyName: boolean,
    readonly includeValue: boolean,
    readonly ownPropertiesOnly: boolean,
    readonly onlyNonIndexProperties: boolean,
  ) {}

  /**
   * Shorthand for the most common call-site shape; the remaining
   * options take the `Default` values.
   */
  static new(skipEmptyName: boolean, includeValue: boolean): JSPropertyIteratorOptions {
    return new JSPropertyIteratorOptions(skipEmptyName, includeValue, /* ownPropertiesOnly */ true, /* onlyNonIndexProperties */ false);
  }

  static from(o: PropertyIteratorOptions): JSPropertyIteratorOptions {
    return JSPropertyIteratorOptions.new(o.skipEmptyName, o.includeValue);
  }
}

/**
 * Two-field shorthand of `JSPropertyIteratorOptions`; the remaining options
 * take the default values via the `From` conversion.
 */
export class PropertyIteratorOptions implements Value {
  constructor(
    readonly skipEmptyName: boolean,
    readonly includeValue: boolean,
  ) {}
}
