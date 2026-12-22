# Project Documentation

See [`AGENTS.md`](../AGENTS.md) for project instructions.

## Supported Scope

In standalone, only JavaScript runtimes that provide `Object.hasOwn` and `Array.prototype.findLastIndex` are supported.

In Node and standalone, the formatting guarantees apply when Prettier selects this plugin’s `json`, `jsonc`, or `json-stringify` parser. This plugin must be last among the plugins that register the selected parser name. Plugins that do not register that name can appear later in the plugin list. [Listing this plugin last](../README.md#usage) always satisfies this ordering condition.

The plugin supports only one registration per formatting call. This limit covers repeated entries for the same object and separately loaded copies of any version.

This plugin delegates only `parse` and `preprocess` to earlier parsers registered under the selected name. An earlier parser can supply `locStart` and `locEnd` for locating nodes during delegation and after a successful parse. It may also define other hooks, including `hasPragma` and `hasIgnorePragma`. Each such parser declares either Prettier’s native `astFormat` or this plugin’s `astFormat` for that name. Its hooks leave `options.plugins`, `options.parser`, and `options.astFormat` unchanged. Earlier plugins do not copy, inherit from, wrap, re-register, or call parsers or printers obtained from this plugin’s exports. Prettier’s own plugins can participate in this setup, including its ESTree plugin.

The guarantees cover the text Prettier formats. Ignored nodes, files skipped by pragma options, and text outside the range Prettier formats follow Prettier’s behavior. See [Range Formatting](#range-formatting) for the effect of formatting a range twice.

### String Options

When Prettier formats a template literal as embedded code, the embedded printer controls its contents. `jsonTrimValues` and `jsonEscapeInvisibleCharacters` skip the template itself. If Prettier calls a JSON parser again inside the template, as in an HTML script containing JSON, the plugin’s options apply to that JSON.

[`INVISIBLE_CHARACTERS`](../src/print-json/index.ts) matches Unicode control characters, separators, and code points with the `Default_Ignorable_Code_Point` property, subject to the [documented exceptions](../README.md#which-characters-does-jsonescapeinvisiblecharacters-apply-to). A character’s appearance alone doesn’t determine whether the plugin escapes it.

## Accepted Limitations

### Array Sorting

An earlier plugin can sort strings before `jsonTrimValues` trims them. This applies to `prettier-plugin-sort-json` with `jsonSortArrays: true` and to `prettier-plugin-pkg` when sorting string arrays such as `files` and `bundledDependencies` in `package.json`. For example, `["a"," b"]` becomes `["b", "a"]` on the first pass and `["a", "b"]` on the second. Setting `jsonTrimValues: false` avoids this change. `prettier-plugin-pkg` always sorts `files`.

### Collection Wrapping

- With the `json` and `jsonc` parsers, [`jsonCollectionWrap: 'collapse'`](../README.md#how-do-expand-and-collapse-affect-json-wrapping) preserves the line breaks Prettier requires for comments. A block comment on its own line before or after an entry can keep the collection and any enclosing collections on several lines. In all three modes, collections containing only comments follow Prettier’s wrapping rules. With a single block comment, the collection can stay on one line if it fits. With multiple block comments, Prettier puts each on its own line. When `expand` or `collapse` changes the parent’s layout, indentation and any trailing comma can change how much room the child has on the line and whether it wraps.
- With `jsonCollectionWrap: 'collapse'`, a change in wrapping on a second whole-file pass with the same options is accepted only if it results from Prettier moving a block comment on the first pass. The comment’s new position can remove the need for a line break, letting the second pass put a wrapped collection on one line or join an entry to the comment’s line. For example, with only this plugin, `parser: 'jsonc'`, and `printWidth: 80`, the following object changes on both passes.

    ```text
    {"a":1
    /* x */,
    /* y */
    "b":2}
    ```

    The first pass puts the two comments together on their own line.

    ```text
    {
      "a": 1,
      /* x */ /* y */
      "b": 2,
    }
    ```

    The second pass prints `{ "a": 1, /* x */ /* y */ "b": 2 }`. Plain Prettier produces the same two outputs with `objectWrap: 'collapse'` and keeps the object wrapped with the default `objectWrap: 'preserve'`. For the array `[1,\n/* x */\n\n2]` (where `\n` denotes a line break), plain Prettier moves `/* x */` before the comma on the second pass and preserves the blank line. The plugin’s `collapse` mode prints `[1 /* x */, 2]`.

### Cursor Positions

Prettier maps the cursor by comparing the original and printed text. With `jsonEscapeInvisibleCharacters` enabled, a cursor immediately after a character can land before its escape, such as `\u00a0` for a non-breaking space.

### Nesting Depth

Deeply nested arrays and objects can exhaust the JavaScript call stack with all three parsers in Node and standalone. In every `jsonCollectionWrap` mode, this plugin’s wrapper around Prettier’s native printer adds a call at each nesting level. Formatting can therefore throw `RangeError: Maximum call stack size exceeded` at a shallower depth than plain Prettier, which can throw the same error. With `expand` and the `json` or `jsonc` parser, the plugin also traverses each array’s printed contents recursively, which can lower the limit further for nested arrays. The depth depends on the runtime, its stack size, and how much the process has warmed up.

### Option Definitions

In addition to its [own options](../README.md#options), this plugin exports Prettier’s definitions of `bracketSpacing`, `objectWrap`, and `trailingComma` for standalone JSON formatting. A later plugin can replace a definition without registering a JSON parser. For each option, the last plugin to define it determines its default and accepted values across languages.

For example, adding this plugin after one that sets `bracketSpacing` to `false` by default restores Prettier’s default of `true`. If an earlier plugin allows extra `objectWrap` values, Prettier rejects those values when this plugin is listed last.

### Parser Hooks

When Prettier selects this plugin’s parser, `requirePragma` uses the native `hasPragma` result and `checkIgnorePragma` uses the native `hasIgnorePragma` result. Either option can therefore allow formatting that an earlier parser would skip or skip formatting it would allow. Prettier adds a marker with `insertPragma` only if `requirePragma` is disabled, the printer provides an insertion hook, and the native parser’s `hasPragma` returns `false`. For `jsonc`, Prettier can insert `@format` even when an earlier parser would recognize a custom marker. It reformats a leading `/** @custom */` docblock to include `@format` and adds a separate `/** @format */` above a leading `// @custom` line comment. For `json`, the native `hasPragma` always returns `true` and `hasIgnorePragma` always returns `false`, so both checks allow formatting and Prettier skips insertion. The native `json-stringify` printer has no insertion hook.

### Printers

For all three parsers, Prettier selects this plugin’s printer by its [private AST format](#parser-composition), even with `jsonCollectionWrap: 'inherit'`. This bypasses another plugin’s custom `estree` or `estree-json` printer in either plugin order. Prettier takes `defaultOptions` from the plugin that supplies the selected printer, so the other printer provider’s defaults also stop applying.

### Range Formatting

Wrapping, escaping, and trimming can shift the text under fixed `rangeStart` and `rangeEnd` offsets. A second pass can then select a different string or collection. A wider selection can trim more values. With `jsonCollectionWrap: 'expand'`, it can also expand an enclosing collection.

A narrower selection can exclude a key, leaving Prettier to measure its nested value from the line’s indentation. With `jsonCollectionWrap: 'collapse'`, the value can then fit on one line. Plain Prettier and `inherit` can keep an object wrapped under the default `objectWrap: 'preserve'`. They can also keep a numeric array wrapped to preserve a blank line between items, regardless of `objectWrap`. Changes that plain Prettier also makes follow the [comparison rules](../AGENTS.md#review-formatting-behavior).

For example, offsets 7 and 16 in `{"foo":"  bar  ","baz":" qux "}` select only the first value with `json`. After trimming, the same range reaches the next key, so Prettier formats the whole object and the plugin trims the second value. Ending the second selection at 12 keeps it on `"bar"` and leaves the output unchanged.

## Parser Composition

All three parsers apply the string options before Prettier measures each collection. The `json` and `jsonc` parsers share a private AST format so the plugin can also adjust collection wrapping without replacing the ESTree printer for other languages. The `json-stringify` parser uses `prettier-plugin-json-jsonc.estree-json` so Prettier controls [manifest layout](../README.md#does-this-plugin-work-with-files-like-packagejson-and-composerjson) even when another plugin provides a custom `estree-json` printer. An unrelated parser using `estree-json` keeps the printer Prettier would otherwise select.

An earlier parser must declare the same `astFormat` as either this plugin’s parser or Prettier’s built-in parser for the same name. A different AST format raises an incompatibility error before this plugin delegates to the earlier parser.

## Package Logos

The published README for `prettier-plugin-expand-json` links to both `prettier-plugin-expand-json-*.png` files in `.github/assets` on `main`. Removing either file would break the logo for that color scheme.
