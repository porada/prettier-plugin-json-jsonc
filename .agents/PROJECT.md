# Project Documentation

See [`AGENTS.md`](../AGENTS.md) for project instructions.

## Supported Scope

Standalone formatting requires `Object.hasOwn`.

In Node and standalone, the formatting guarantees apply when Prettier selects this plugin’s `json`, `jsonc`, or `json-stringify` parser. This plugin must be last among the plugins that register the selected parser name. Plugins that do not register that name can appear later in the plugin list. [Listing this plugin last](../README.md#usage) always satisfies this ordering condition.

The plugin supports only one registration per formatting call. This limit covers repeated entries for the same object and separately loaded copies of any version.

The plugin delegates `preprocess` and `parse` to the nearest earlier parser registered under the selected name. Both hooks share that parser, even when it’s loaded lazily. If it omits `preprocess`, no earlier preprocessor runs. By default, the plugin uses the earlier parser’s location functions during delegation and after a successful parse. An override of `options.locStart` or `options.locEnd` takes precedence and carries over between hooks. See [Parser Composition](#parser-composition) for compatible AST formats.

Formatting guarantees apply to JSON expression trees, returned directly or in a root node’s `node` field. A matching `astFormat` alone doesn’t guarantee that shape. For example, a JavaScript parser can read a root string as a directive in a program. The string options can skip that directive.

Earlier plugins must leave `options.plugins`, `options.parser`, and `options.astFormat` unchanged. They must not copy, inherit from, wrap, re-register, or call parsers or printers from this plugin. Prettier’s own plugins can participate, including its ESTree plugin.

The guarantees cover the text Prettier formats. Ignored nodes, files skipped by pragma options, and text outside the range Prettier formats follow Prettier’s behavior. See [Range Formatting](#range-formatting) for the effect of formatting a range twice.

### String Options

When Prettier formats a template literal as embedded code, the embedded printer controls its contents. `jsonTrimValues` and `jsonEscapeInvisibleCharacters` skip the template itself. If Prettier calls a JSON parser again inside the template, as in an HTML script containing JSON, the plugin’s options apply to that JSON.

[`INVISIBLE_CHARACTERS`](../src/print-json/index.ts) matches Unicode control characters, separators, and code points with the `Default_Ignorable_Code_Point` property, subject to the [documented exceptions](../README.md#which-characters-does-jsonescapeinvisiblecharacters-apply-to). A character’s appearance alone doesn’t determine whether the plugin escapes it.

## Accepted Limitations

### Array Sorting

An earlier plugin can sort strings before `jsonTrimValues` trims them. This applies to `prettier-plugin-sort-json` with `jsonSortArrays: true` and to `prettier-plugin-pkg` when sorting string arrays such as `files` and `bundledDependencies` in `package.json`. For example, `["a"," b"]` becomes `["b", "a"]` on the first pass and `["a", "b"]` on the second. Setting `jsonTrimValues: false` avoids this change. `prettier-plugin-pkg` always sorts `files`.

In `files`, `prettier-plugin-pkg` keeps only the last `README` or `README.md` entry and the last `LICENSE` entry, ignoring case. Trimming can expose a collision on the next pass. For example, `[" README ", "README.md"]` becomes `["README", "README.md"]` and then `["README.md"]`. Setting `jsonTrimValues: false` prevents trimming from creating the collision.

### Collection Wrapping

For `json` and `jsonc`, [`collapse`](../README.md#how-do-expand-and-collapse-affect-json-wrapping) keeps line breaks that Prettier requires for comments. A block comment on its own line can keep an entry’s collection and its ancestors wrapped. In all modes, Prettier controls the layout of collections containing only comments. One block comment can fit on a single line. Multiple block comments each get their own line.

With `expand` or `collapse`, changes to the parent’s indentation and trailing comma can affect whether a nested collection fits.

On a second whole-file pass with the same options, a change in wrapping under `collapse` is accepted only if it results from Prettier moving a block comment on the first pass. Its new position can let the collection fit on one line or let an entry join the comment’s line.

### Cursor Positions

Prettier maps the cursor by comparing the original and printed text. With `jsonEscapeInvisibleCharacters` enabled, a cursor after an invisible character can land before or inside its escape, such as `\u00a0` for a non-breaking space. The cursor can shift even when other characters separate it from the invisible character.

### Nesting Depth

Each nested array or object adds a call to the plugin’s wrapper around Prettier’s printer. In Node and standalone, all three parsers can exhaust the JavaScript stack sooner than plain Prettier in any wrapping mode. The depth at which formatting throws a `RangeError` depends on the runtime, stack size, and warm-up.

### Option Definitions

Prettier uses the last plugin’s definition of each option across languages unless Prettier core defines it. For standalone formatting, this plugin exports Prettier’s `bracketSpacing`, `objectWrap`, and `trailingComma` definitions alongside [its own options](../README.md#options). It can replace an earlier plugin’s defaults or exclude its extra choices. A later plugin can replace these definitions even if it registers no JSON parser.

### Parser Hooks

Prettier uses the selected parser’s native `hasPragma` and `hasIgnorePragma` predicates. If an earlier parser omits either predicate or recognizes different markers, adding this plugin can allow formatting that `requirePragma` or `checkIgnorePragma` would have skipped, or skip a file that would have formatted.

With `insertPragma` enabled and `requirePragma` disabled, Prettier adds a marker only if the printer can insert one and the native parser finds none. For `jsonc` it can add `@format` to a leading docblock or insert a separate docblock above a line comment. For `json` both checks always allow formatting and `hasPragma` always prevents insertion. The native `json-stringify` printer has no insertion hook.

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
