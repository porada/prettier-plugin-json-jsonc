import type { Parser, ParserOptions, Plugin, SupportOption } from 'prettier';
import type {
	ParserName,
	ParseWithCompatibility,
	PluginOptions,
} from './types/index.d.ts';
import { parsers as babelParsers } from 'prettier/plugins/babel';
import * as pluginEstree from 'prettier/plugins/estree';
import {
	createPriorParserResolver,
	PARSER_MARKER,
	withPriorParserOptions,
} from './plugin-hooks/index.ts';
import printJSON, {
	RANGE_IS_KEY,
	rangeStartsInKey,
} from './print-json/index.ts';

/**
 * Standalone Prettier needs these ESTree options to honor JSON defaults and
 * explicit settings when the ESTree plugin is absent. Exporting more could
 * override other plugins’ definitions of unrelated options.
 */
const estreeOptions = (pluginEstree as Plugin).options as Record<
	'bracketSpacing' | 'objectWrap' | 'trailingComma',
	SupportOption
>;

const { printers: estreePrinters } = pluginEstree;

const PLUGIN_ESTREE_FORMAT = 'prettier-plugin-json-jsonc.estree';

const PLUGIN_ESTREE_JSON_FORMAT = 'prettier-plugin-json-jsonc.estree-json';

/**
 * Creates a parser that defers to the prior compatible parser before Prettier’s
 * native parser.
 */
function createParser(name: ParserName): Parser {
	async function parse(
		text: string,
		options: ParserOptions
	): Promise<unknown> {
		const prior = await resolvePriorParser(options, 'parse');

		// `parse` can take options as its second or third argument.
		const ast = await withPriorParserOptions(
			options,
			prior,
			(settings, parser, hook) =>
				Reflect.apply(hook as ParseWithCompatibility, parser, [
					text,
					settings,
					settings,
				]),
			(): unknown => babelParsers[name].parse(text, options)
		);

		// Prettier copies these options when it reparses the selection. A key
		// parsed on its own looks like a root value.
		if (
			(options.rangeStart > 0 || options.rangeEnd < text.length) &&
			rangeStartsInKey(ast, text, options)
		) {
			Object.assign(options, { [RANGE_IS_KEY]: true });
		}

		return ast;
	}

	const preprocess: NonNullable<Parser['preprocess']> = async (
		text: string,
		options: ParserOptions
	) => {
		const prior = await resolvePriorParser(options, 'preprocess');
		return (
			(await withPriorParserOptions(
				options,
				prior,
				(settings, parser, hook): Promise<string> | string =>
					Reflect.apply(
						hook as NonNullable<Parser['preprocess']>,
						parser,
						[text, settings]
					)
			)) ?? text
		);
	};

	const parser = {
		...babelParsers[name],
		[PARSER_MARKER]: true,
		astFormat:
			name === 'json-stringify'
				? PLUGIN_ESTREE_JSON_FORMAT
				: PLUGIN_ESTREE_FORMAT,
		parse,
		preprocess,
	};

	const resolvePriorParser = createPriorParserResolver(
		name,
		babelParsers[name].astFormat,
		parser
	);

	return parser;
}

export const parsers = {
	'json': createParser('json'),
	'json-stringify': createParser('json-stringify'),
	'jsonc': createParser('jsonc'),
} satisfies NonNullable<Plugin['parsers']>;

/**
 * The private AST format gives `json-stringify` its native layout even in
 * standalone mode without the ESTree plugin. Other parsers that use
 * `estree-json` keep the printer Prettier selects for them.
 */
export const printers = {
	[PLUGIN_ESTREE_FORMAT]: {
		...estreePrinters.estree,
		print: printJSON,
	},
	[PLUGIN_ESTREE_JSON_FORMAT]: {
		...estreePrinters['estree-json'],
		print: printJSON,
	},
} satisfies NonNullable<Plugin['printers']>;

export const options = {
	bracketSpacing: estreeOptions.bracketSpacing,
	jsonCollectionWrap: {
		category: 'JSON',
		description:
			'Choose how arrays with items and objects with properties wrap.',
		type: 'choice',
		default: 'inherit',
		choices: [
			{
				description:
					'Use one line when the collection fits and its contents don’t require line breaks.',
				value: 'collapse',
			},
			{
				description: 'Put each item or property on a separate line.',
				value: 'expand',
			},
			{
				description:
					'Follow Prettier’s wrapping behavior for the current parser.',
				value: 'inherit',
			},
		],
	},
	jsonEscapeInvisibleCharacters: {
		category: 'JSON',
		description: 'Escape invisible characters in keys and string values.',
		oppositeDescription:
			'Leave invisible characters in keys and string values unescaped.',
		type: 'boolean',
		default: true,
	},
	jsonTrimValues: {
		category: 'JSON',
		description: 'Trim leading and trailing spaces from string values.',
		oppositeDescription:
			'Preserve leading and trailing spaces in string values.',
		type: 'boolean',
		default: true,
	},
	objectWrap: estreeOptions.objectWrap,
	trailingComma: estreeOptions.trailingComma,
} satisfies NonNullable<Plugin['options']>;

export type { PluginOptions };
