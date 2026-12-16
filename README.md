<p align="center">
    <a href="https://github.com/porada/prettier-plugin-json-jsonc">
        <picture>
            <source
                srcset="https://github.com/porada/prettier-plugin-json-jsonc/blob/main/.github/assets/prettier-plugin-json-jsonc-dark-scheme@3x.png?raw=true"
                media="(prefers-color-scheme: dark)"
            />
            <source
                srcset="https://github.com/porada/prettier-plugin-json-jsonc/blob/main/.github/assets/prettier-plugin-json-jsonc-light-scheme@3x.png?raw=true"
                media="(prefers-color-scheme: light)"
            />
            <img
                src="https://github.com/porada/prettier-plugin-json-jsonc/blob/main/.github/assets/prettier-plugin-json-jsonc-light-scheme@3x.png?raw=true"
                width="520"
                alt=""
            />
        </picture>
    </a>
</p>

<h1 align="center">prettier-plugin-json-jsonc</h1>

<p align="center">Additional JSON and&nbsp;JSONC formatting options&nbsp;for&nbsp;Prettier.</p>

<p align="center">
    <a href="https://npmx.dev/package/prettier-plugin-json-jsonc"
        ><img
            src="https://img.shields.io/npm/v/prettier-plugin-json-jsonc?style=flat-square"
            alt=""
    /></a>
    <a href="https://github.com/porada/prettier-plugin-json-jsonc/actions/workflows/test.yaml"
        ><img
            src="https://img.shields.io/github/actions/workflow/status/porada/prettier-plugin-json-jsonc/test.yaml?style=flat-square"
            alt=""
    /></a>
    <a href="https://codecov.io/github/porada/prettier-plugin-json-jsonc"
        ><img
            src="https://img.shields.io/codecov/c/github/porada/prettier-plugin-json-jsonc?style=flat-square"
            alt=""
    /></a>
</p>

<div>&nbsp;</div>

## Install

```sh
npm install --save-dev prettier-plugin-json-jsonc
```

```sh
pnpm add --save-dev prettier-plugin-json-jsonc
```

## Usage

Reference `prettier-plugin-json-jsonc` in your [Prettier config](https://prettier.io/docs/configuration):

```json
{
    "plugins": [
        "prettier-plugin-json-jsonc"
    ]
}
```

If you’re using any other JSON plugins, make sure `prettier-plugin-json-jsonc` is listed last. This applies to each `overrides` entry as well.

```json
{
    "plugins": [
        "prettier-plugin-sort-json",
        "prettier-plugin-json-jsonc"
    ]
}
```

```json
{
    "overrides": [
        {
            "files": "**/package.json",
            "options": {
                "plugins": [
                    "prettier-plugin-pkg",
                    "prettier-plugin-json-jsonc"
                ]
            }
        }
    ]
}
```

## Options

In addition to Prettier’s [built-in options](https://prettier.io/docs/options) that affect JSON formatting, `prettier-plugin-json-jsonc` offers additional configuration options.

```ts
interface PluginOptions {
    /**
     * Choose how arrays with items and objects with properties wrap. `collapse`
     * uses one line when they fit and their contents don’t require line breaks.
     * `expand` puts each item or property on a separate line. `inherit` follows
     * the current parser’s wrapping rules.
     *
     * @default 'inherit'
     */
    jsonCollectionWrap?: 'collapse' | 'expand' | 'inherit' | undefined;
    /**
     * Escape invisible characters in keys and string values, including
     * non-breaking spaces and zero-width spaces.
     *
     * @default true
     */
    jsonEscapeInvisibleCharacters?: boolean | undefined;
    /**
     * Trim leading and trailing spaces from string values. Preserves escaped
     * spaces and whitespace-only strings.
     *
     * @default true
     */
    jsonTrimValues?: boolean | undefined;
}
```

## FAQ

### How do `expand` and `collapse` affect JSON wrapping?

With `expand`, each array item and object property starts on a separate line. In every mode, `[]` and `{}` stay compact, and collections containing only comments follow Prettier’s wrapping rules.

```json
{
    "extends": "@standard-config/tsconfig",
    "compilerOptions": {
        "types": [
            "node",
            "vitest/globals"
        ]
    }
}
```

With `collapse`, a collection that fits within the configured `printWidth` uses one line, even when blank lines separate its entries. A block comment can share that line with an entry. The collection still wraps if Prettier requires a line break for a comment, such as a block comment on its own line between two properties or multiple block comments in an otherwise empty collection.

<!-- prettier-ignore -->
```json
{
    "extends": "@standard-config/tsconfig",
    "compilerOptions": { "types": ["node", "vitest/globals"] }
}
```

Please note that both `expand` and `collapse` override the configured [`objectWrap`](https://prettier.io/docs/options#object-wrap) value.

### Does this plugin work with files like `package.json` and `composer.json`?

Yes. Prettier uses a separate parser called `json-stringify` to match the formatting of the tools that update these files. This plugin supports that parser, too.

That said, `json-stringify` always expands non-empty arrays and objects, and `jsonCollectionWrap` can’t override that behavior. You can use the `json` parser to make Prettier apply the option anyway, but please note that external tools may reformat the entire file when updating it.

```json
{
    "overrides": [
        {
            "files": "**/package.json",
            "options": {
                "parser": "json",
                "jsonCollectionWrap": "collapse"
            }
        }
    ]
}
```

## Related

- [**@standard-config/prettier**](https://github.com/standard-config/prettier)
- [**prettier-plugin-markdown-html**](https://github.com/porada/prettier-plugin-markdown-html)
- [**prettier-plugin-yaml**](https://github.com/porada/prettier-plugin-yaml)

## License

MIT © [Dom Porada](https://dom.engineering)
