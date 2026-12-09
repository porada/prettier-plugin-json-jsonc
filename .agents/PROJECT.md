# Project Documentation

See [`AGENTS.md`](../AGENTS.md) for project instructions.

## Accepted Limitations

None recorded.

## Parser Composition

The `json` and `jsonc` parsers use a private AST format so the plugin can adjust collection wrapping without replacing the ESTree printer for other languages. The `json-stringify` parser uses `prettier-plugin-json-jsonc.estree-json` so Prettier’s native printer handles [manifest formatting](../README.md#does-this-plugin-work-with-files-like-packagejson-and-composerjson) even when another plugin provides a custom `estree-json` printer. An unrelated parser using `estree-json` keeps the printer Prettier would otherwise select.

An earlier parser must declare the same `astFormat` as either this plugin’s parser or Prettier’s built-in parser for the same name. A different AST format raises an incompatibility error before this plugin delegates to the earlier parser.
