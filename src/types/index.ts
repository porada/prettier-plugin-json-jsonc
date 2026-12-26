import type { Parser, ParserOptions, Plugin } from 'prettier';

/* oxlint-disable-next-line typescript/consistent-type-definitions */
export interface PluginOptions {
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

declare module 'prettier' {
	/* oxlint-disable-next-line typescript/consistent-type-definitions, typescript/no-empty-object-type */
	interface Options extends PluginOptions {}
}

export type ParserHookName = 'parse' | 'preprocess';

export type ParserInitializer = () => Parser | Promise<Parser>;

export type ParserName = 'json' | 'json-stringify' | 'jsonc';

export type ParseWithCompatibility = (
	this: Parser,
	text: string,
	options: ParserOptions,
	optionsForCompatibility: ParserOptions
) => unknown;

export type PluginWithParsers = Omit<Plugin, 'parsers'> & {
	parsers: Record<string, Parser | ParserInitializer>;
};

export type ResolvedPriorParser = {
	active: boolean;
	locEnd: Parser['locEnd'] | undefined;
	locStart: Parser['locStart'] | undefined;
	parser: Parser;
	plugins: ParserOptions['plugins'];
};
