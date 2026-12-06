<p align="center">
    <a href="https://github.com/porada/prettier-plugin-json-jsonc">
        <picture>
            <source
                srcset="https://github.com/porada/prettier-plugin-json-jsonc/blob/main/.github/assets/prettier-plugin-expand-json-dark-scheme@3x.png?raw=true"
                media="(prefers-color-scheme: dark)"
            />
            <source
                srcset="https://github.com/porada/prettier-plugin-json-jsonc/blob/main/.github/assets/prettier-plugin-expand-json-light-scheme@3x.png?raw=true"
                media="(prefers-color-scheme: light)"
            />
            <img
                src="https://github.com/porada/prettier-plugin-json-jsonc/blob/main/.github/assets/prettier-plugin-expand-json-light-scheme@3x.png?raw=true"
                width="520"
                alt=""
            />
        </picture>
    </a>
</p>

<h1 align="center">prettier-plugin-expand&#8209;json</h1>

<p align="center">Expand JSON arrays and objects into multi&#8209;line&nbsp;format with&nbsp;Prettier.</p>

<p align="center">
    <a href="https://npmx.dev/package/prettier-plugin-expand-json"
        ><img
            src="https://img.shields.io/npm/v/prettier-plugin-expand-json?style=flat-square"
            alt=""
    /></a>
    <a href="https://github.com/porada/prettier-plugin-json-jsonc"
        ><img
            src="https://img.shields.io/badge/status-deprecated-important?style=flat-square"
            alt=""
    /></a>
</p>

<div>&nbsp;</div>

## Overview

This plugin expands all JSON arrays and objects into a consistent multi-line format.

- Works with both JSON and JSONC files.
- Supports files that Prettier treats as special cases, including `package.json`, `composer.json`, and others.
- Comes without any additional dependencies.

> [!IMPORTANT]
>
> This package is deprecated. Use [**prettier-plugin-json-jsonc**](https://github.com/porada/prettier-plugin-json-jsonc) instead.

## Example

<!-- prettier-ignore -->
```json
{
    "extends": "@standard-config/tsconfig",
    "compilerOptions": {
        "types": ["node", "vitest/globals"]
    }
}
```

…will always be formatted as:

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

## Install

```sh
npm install --save-dev prettier-plugin-expand-json
```

```sh
pnpm add --save-dev prettier-plugin-expand-json
```

## Usage

Reference `prettier-plugin-expand-json` in your [Prettier config](https://prettier.io/docs/configuration):

```json
{
    "plugins": [
        "prettier-plugin-expand-json"
    ]
}
```

If you’re using any other JSON plugins, make sure `prettier-plugin-expand-json` is listed last. This applies to each `overrides` entry as well.

```json
{
    "plugins": [
        "prettier-plugin-sort-json",
        "prettier-plugin-expand-json"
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
                    "prettier-plugin-expand-json"
                ]
            }
        }
    ]
}
```

## Related

- [**@standard-config/prettier**](https://github.com/standard-config/prettier)
- [**prettier-plugin-json-jsonc**](https://github.com/porada/prettier-plugin-json-jsonc)
- [**prettier-plugin-markdown-html**](https://github.com/porada/prettier-plugin-markdown-html)
- [**prettier-plugin-yaml**](https://github.com/porada/prettier-plugin-yaml)

## License

MIT © [Dom Porada](https://dom.engineering)
