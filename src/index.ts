import type { Parser, ParserOptions, Plugin, SupportOption } from 'prettier';
import type { ParserName, PluginOptions } from './types/index.d.ts';
import { parsers as babelParsers } from 'prettier/plugins/babel';
import * as pluginEstree from 'prettier/plugins/estree';
import {
	callParserWithCompatibility,
	createPriorParserResolver,
	markParserAsOwn,
	withPriorParserOptions,
} from './plugin-hooks/index.ts';
import printJSON from './print-json/index.ts';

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
		const resolvedPriorParser = await resolvePriorParser(options, 'parse');
		const priorParser = resolvedPriorParser?.parser;

		if (
			resolvedPriorParser &&
			priorParser &&
			typeof priorParser.parse === 'function' &&
			priorParser.parse !== parse
		) {
			return withPriorParserOptions(
				options,
				resolvedPriorParser,
				(delegatedOptions) =>
					callParserWithCompatibility(
						priorParser,
						text,
						delegatedOptions
					)
			);
		}

		return await babelParsers[name].parse(text, options);
	}

	const preprocess: NonNullable<Parser['preprocess']> = async (
		text: string,
		options: ParserOptions
	) => {
		const resolvedPriorParser = await resolvePriorParser(
			options,
			'preprocess'
		);

		const priorParser = resolvedPriorParser?.parser;
		const priorPreprocess = priorParser?.preprocess;

		if (
			resolvedPriorParser &&
			priorParser &&
			typeof priorPreprocess === 'function' &&
			priorPreprocess !== preprocess
		) {
			return withPriorParserOptions(
				options,
				resolvedPriorParser,
				(delegatedOptions): Promise<string> | string =>
					priorPreprocess.call(priorParser, text, delegatedOptions)
			);
		}

		return text;
	};

	const parser: Parser = {
		...babelParsers[name],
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

	return markParserAsOwn(parser);
}

export const parsers = {
	'json': createParser('json'),
	'json-stringify': createParser('json-stringify'),
	'jsonc': createParser('jsonc'),
} satisfies NonNullable<Plugin['parsers']>;

/**
 * The private AST format gives `json-stringify` its native printer even in
 * standalone mode without the ESTree plugin. Other parsers that use
 * `estree-json` keep the printer Prettier selects for them.
 */
export const printers = {
	[PLUGIN_ESTREE_FORMAT]: {
		...estreePrinters.estree,
		print: printJSON,
	},
	[PLUGIN_ESTREE_JSON_FORMAT]: estreePrinters['estree-json'],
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
	objectWrap: estreeOptions.objectWrap,
	trailingComma: estreeOptions.trailingComma,
} satisfies NonNullable<Plugin['options']>;

export type { PluginOptions };
