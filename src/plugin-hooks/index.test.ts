import type { Parser, ParserOptions, Plugin } from 'prettier';
import type { ParserHookName } from '../types/index.d.ts';
import { format, formatWithCursor } from 'prettier';
import { parsers as babelParsers } from 'prettier/plugins/babel';
import { printers as estreePrinters } from 'prettier/plugins/estree';
import { expect, test, vi } from 'vite-plus/test';
import * as pluginJSON from '../index.ts';
import { createPriorParserResolver, withPriorParserOptions } from './index.ts';

const TEST_JSON = '{"foo":[1]}';

function createJSONWrapperPlugin(parser: Parser): Plugin {
	return {
		parsers: { json: parser },
		printers: pluginJSON.printers,
	};
}

const PARSER_REGISTRATIONS = {
	copied: (parser: Parser) => ({ ...parser }),
	inherited: (parser: Parser) => Object.create(parser) as Parser,
	lazy: (parser: Parser) => async () => {
		await Promise.resolve();
		return parser;
	},
};

function createRegisteredPlugin(
	registration: keyof typeof PARSER_REGISTRATIONS
): Plugin {
	const registerParser = PARSER_REGISTRATIONS[registration];

	const parsers = {
		json: registerParser(pluginJSON.parsers.json),
		jsonc: registerParser(pluginJSON.parsers.jsonc),
	};

	return { parsers, printers: pluginJSON.printers } as unknown as Plugin;
}

function createLocationFunctions(): Pick<Parser, 'locEnd' | 'locStart'> {
	return {
		locEnd: (node) => babelParsers.json.locEnd(node),
		locStart: (node) => babelParsers.json.locStart(node),
	};
}

async function createDelegationFixture(hook: ParserHookName) {
	const currentParser = pluginJSON.parsers.json;
	const priorParser: Parser = {
		...babelParsers.json,
		...createLocationFunctions(),
		preprocess: (text) => text,
	};
	const priorPlugin: Plugin = { parsers: { json: priorParser } };
	const plugins = [priorPlugin, pluginJSON];
	const options = {
		astFormat: currentParser.astFormat,
		locEnd: currentParser.locEnd,
		locStart: currentParser.locStart,
		parser: 'json',
		plugins,
	} as unknown as ParserOptions;
	const resolvePriorParser = createPriorParserResolver(
		'json',
		babelParsers.json.astFormat,
		currentParser
	);
	const resolvedPriorParser = await resolvePriorParser(options, hook);

	expect(resolvedPriorParser).toBeDefined();

	return {
		currentParser,
		options,
		plugins,
		priorParser,
		priorPlugin,
		resolvedPriorParser: resolvedPriorParser!,
		resolvePriorParser,
	};
}

function createRejectionFixture() {
	const parser = pluginJSON.parsers.json;
	const delegationKey = Symbol.for(
		'prettier-plugin-json-jsonc.parser-delegation'
	);

	const error = new Error();
	let reject = true;
	let wrapperCallCount = 0;

	const nativeParse = vi.fn((text: string, options: ParserOptions) =>
		babelParsers.json.parse(text, options)
	);

	const priorPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				parse: nativeParse,
			},
		},
	};

	const wrapperPlugin = createJSONWrapperPlugin({
		...parser,
		parse: async (text, options) => {
			wrapperCallCount += 1;

			if (wrapperCallCount > 3) {
				throw new Error();
			}

			const context: unknown = Reflect.get(options, delegationKey);

			expect(context).toBeDefined();
			expect(context).not.toBe(outerContext);

			await Promise.resolve();

			expect(Reflect.get(options, delegationKey)).toBe(context);

			const ast: unknown = await parser.parse(text, options);

			expect(Reflect.get(options, delegationKey)).toBe(context);

			if (reject) {
				throw error;
			}

			return ast;
		},
	});

	const options = {
		astFormat: parser.astFormat,
		locEnd: parser.locEnd,
		locStart: parser.locStart,
		parser: 'json',
		plugins: [priorPlugin, wrapperPlugin, pluginJSON],
	} as unknown as ParserOptions;

	const outerContext = {
		delegation: {
			hook: 'preprocess',
			parserName: 'json',
			resolveNext: vi.fn(async () => {
				await Promise.resolve();
				return undefined;
			}),
		},
		snapshot: {
			locEnd: options.locEnd,
			locStart: options.locStart,
			plugins: options.plugins,
		},
		syncOptions: vi.fn(),
	};

	return {
		allowParsing: (): void => {
			reject = false;
		},
		delegationKey,
		error,
		getWrapperCallCount: (): number => wrapperCallCount,
		nativeParse,
		options,
		originalPlugins: options.plugins,
		outerContext,
		parser,
	};
}

test('returns `undefined` without a prior parser', async () => {
	const resolvePriorParser = createPriorParserResolver(
		'json',
		babelParsers.json.astFormat,
		pluginJSON.parsers.json
	);

	const options = {
		plugins: [
			null,
			'missing-plugin',
			{ parsers: undefined },
			{ parsers: { json: undefined } },
		],
	} as unknown as ParserOptions;

	await expect(resolvePriorParser(options, 'parse')).resolves.toBeUndefined();
	await expect(resolvePriorParser(options, 'parse')).resolves.toBeUndefined();
});

test('resolves prior parsers from callable plugin values', async () => {
	const priorParser = { ...babelParsers.json };

	const resolvePriorParser = createPriorParserResolver(
		'json',
		babelParsers.json.astFormat,
		pluginJSON.parsers.json
	);

	const options = {
		parser: 'json',
		plugins: [
			Object.assign(() => undefined, { parsers: { json: priorParser } }),
			pluginJSON,
		],
	} as unknown as ParserOptions;

	const resolvedParser = await resolvePriorParser(options, 'parse');

	expect(resolvedParser?.parser).toBe(priorParser);
});

test('doesn’t resolve canonical parsers for aliased exports', async () => {
	const currentParser = pluginJSON.parsers.jsonc;
	const initializeCanonicalParser = vi.fn(async (): Promise<Parser> => {
		await Promise.resolve();
		return babelParsers.jsonc;
	});

	const canonicalPlugin = {
		parsers: { jsonc: initializeCanonicalParser },
	} as unknown as Plugin;

	const aliasPlugin: Plugin = {
		parsers: { 'jsonc-alias': currentParser },
	};

	const resolvePriorParser = createPriorParserResolver(
		'jsonc',
		babelParsers.jsonc.astFormat,
		currentParser
	);

	const options = {
		parser: 'jsonc-alias',
		plugins: [canonicalPlugin, aliasPlugin],
	} as unknown as ParserOptions;

	await expect(resolvePriorParser(options, 'parse')).resolves.toBeUndefined();

	expect(initializeCanonicalParser).not.toHaveBeenCalled();
});

test('preserves the selected parser name between hooks', async () => {
	const currentParser = pluginJSON.parsers.json;
	const priorParser: Parser = {
		...babelParsers.json,
		preprocess: (text) => text,
	};

	const priorPlugin: Plugin = { parsers: { json: priorParser } };

	const resolvePriorParser = createPriorParserResolver(
		'json',
		babelParsers.json.astFormat,
		currentParser
	);

	const options = {
		parser: 'json',
		plugins: [priorPlugin, pluginJSON],
	} as unknown as ParserOptions;

	let result = await resolvePriorParser(options, 'preprocess');

	expect(result?.parser).toBe(priorParser);

	options.parser = 'jsonc';

	result = await resolvePriorParser(options, 'parse');

	expect(result?.parser).toBe(priorParser);
});

test.each([
	['keeps the prior parser’s', 'parse'],
	['restores the original', 'preprocess'],
] as const)('%s location functions after `%s` succeeds', async (_, hook) => {
	const {
		currentParser,
		options,
		plugins,
		priorParser,
		priorPlugin,
		resolvedPriorParser,
	} = await createDelegationFixture(hook);

	const callback = vi.fn(async (delegatedOptions: ParserOptions) => {
		await Promise.resolve();

		expect(delegatedOptions.locEnd).toBe(priorParser.locEnd);
		expect(delegatedOptions.locStart).toBe(priorParser.locStart);
		expect(delegatedOptions.plugins).toStrictEqual([priorPlugin]);

		return TEST_JSON;
	});

	await expect(
		withPriorParserOptions(options, resolvedPriorParser, callback)
	).resolves.toBe(TEST_JSON);

	const expectedParser = hook === 'parse' ? priorParser : currentParser;

	expect(callback).toHaveBeenCalledTimes(1);
	expect(options.astFormat).toBe(currentParser.astFormat);
	expect(options.locEnd).toBe(expectedParser.locEnd);
	expect(options.locStart).toBe(expectedParser.locStart);
	expect(options.plugins).toBe(plugins);
	expect(resolvedPriorParser.lifecycleState).toStrictEqual({});
});

test.each(['parse', 'preprocess'] as const)(
	'restores the original options when `%s` rejects without changing them',
	async (hook) => {
		const {
			currentParser,
			options,
			plugins,
			priorParser,
			resolvedPriorParser,
		} = await createDelegationFixture(hook);
		const error = new Error();

		const callback = vi.fn(async (delegatedOptions: ParserOptions) => {
			await Promise.resolve();

			expect(delegatedOptions.locEnd).toBe(priorParser.locEnd);
			expect(delegatedOptions.locStart).toBe(priorParser.locStart);

			throw error;
		});

		await expect(
			withPriorParserOptions(options, resolvedPriorParser, callback)
		).rejects.toBe(error);

		expect(callback).toHaveBeenCalledTimes(1);
		expect(options.astFormat).toBe(currentParser.astFormat);
		expect(options.locEnd).toBe(currentParser.locEnd);
		expect(options.locStart).toBe(currentParser.locStart);
		expect(options.plugins).toBe(plugins);
		expect(resolvedPriorParser.lifecycleState).toStrictEqual({});
	}
);

test.each(['parse', 'preprocess'] as const)(
	'keeps changes to a location function and the plugin list when `%s` rejects',
	async (hook) => {
		const { currentParser, options, resolvedPriorParser } =
			await createDelegationFixture(hook);
		const { locStart } = createLocationFunctions();
		const replacementPlugins: ParserOptions['plugins'] = [];
		const error = new Error();

		await expect(
			withPriorParserOptions(
				options,
				resolvedPriorParser,
				async (delegatedOptions) => {
					await Promise.resolve();
					delegatedOptions.locStart = locStart;
					delegatedOptions.plugins = replacementPlugins;

					throw error;
				}
			)
		).rejects.toBe(error);

		expect(options.astFormat).toBe(currentParser.astFormat);
		expect(options.locEnd).toBe(currentParser.locEnd);
		expect(options.locStart).toBe(locStart);
		expect(options.plugins).toBe(replacementPlugins);
		expect(resolvedPriorParser.lifecycleState).toStrictEqual({
			locStart,
			plugins: replacementPlugins,
		});
	}
);

test('distinguishes explicit resets from location functions kept after `parse`', async () => {
	const {
		currentParser,
		options,
		priorParser,
		resolvedPriorParser,
		resolvePriorParser,
	} = await createDelegationFixture('parse');

	await withPriorParserOptions(options, resolvedPriorParser, () => TEST_JSON);

	expect(options.locEnd).toBe(priorParser.locEnd);
	expect(options.locStart).toBe(priorParser.locStart);

	const repeatedPriorParser = await resolvePriorParser(options, 'parse');

	expect(repeatedPriorParser).toBe(resolvedPriorParser);
	expect(repeatedPriorParser?.lifecycleState).toStrictEqual({});

	options.locEnd = currentParser.locEnd;
	options.locStart = currentParser.locStart;

	const resetPriorParser = await resolvePriorParser(options, 'parse');

	expect(resetPriorParser).toBe(resolvedPriorParser);
	expect(resetPriorParser?.lifecycleState).toStrictEqual({
		locEnd: currentParser.locEnd,
		locStart: currentParser.locStart,
	});

	await withPriorParserOptions(options, resetPriorParser, () => TEST_JSON);

	expect(options.locEnd).toBe(currentParser.locEnd);
	expect(options.locStart).toBe(currentParser.locStart);
});

test.each(['parse', 'preprocess'] as const)(
	'tracks entry option resets after `%s` rejects',
	async (hook) => {
		const currentParser = pluginJSON.parsers.json;
		const { locEnd, locStart } = createLocationFunctions();

		const priorPlugin: Plugin = {
			parsers: {
				json: {
					...babelParsers.json,
					preprocess: (text) => text,
				},
			},
		};

		const resolvePriorParser = createPriorParserResolver(
			'json',
			babelParsers.json.astFormat,
			currentParser
		);

		const options = {
			astFormat: currentParser.astFormat,
			locEnd: currentParser.locEnd,
			locStart: currentParser.locStart,
			parser: 'json',
			plugins: [priorPlugin, pluginJSON],
		} as unknown as ParserOptions;

		const originalPlugins = options.plugins;
		const reassignedPlugins: ParserOptions['plugins'] = [];
		const resolvedPriorParser = await resolvePriorParser(options, hook);

		expect(resolvedPriorParser).toBeDefined();

		const error = new Error();

		await expect(
			withPriorParserOptions(options, resolvedPriorParser, async () => {
				await Promise.resolve();

				options.locEnd = locEnd;
				options.locStart = locStart;
				options.plugins = reassignedPlugins;
				throw error;
			})
		).rejects.toBe(error);

		expect(resolvedPriorParser?.entryOptions).toStrictEqual({
			locEnd,
			locStart,
			plugins: reassignedPlugins,
		});

		options.locEnd = currentParser.locEnd;
		options.locStart = currentParser.locStart;
		options.plugins = originalPlugins;

		const resetPriorParser = await resolvePriorParser(options, hook);

		expect(resetPriorParser).toBe(resolvedPriorParser);
		expect(resetPriorParser?.lifecycleState).toStrictEqual({
			locEnd: currentParser.locEnd,
			locStart: currentParser.locStart,
			plugins: originalPlugins,
		});

		await withPriorParserOptions(
			options,
			resetPriorParser,
			() => TEST_JSON
		);

		expect(options.locEnd).toBe(currentParser.locEnd);
		expect(options.locStart).toBe(currentParser.locStart);
		expect(options.plugins).toBe(originalPlugins);
	}
);

test('respects `cursorOffset` with prior parser locations', async () => {
	const cursorOffset = TEST_JSON.indexOf('1');
	const locations = new WeakMap<object, { end: number; start: number }>();

	function relocateNodes(value: unknown): void {
		if (!value || typeof value !== 'object') {
			return;
		}

		const node = value as Record<string, unknown>;

		if (typeof node.type === 'string') {
			locations.set(node, {
				end: babelParsers.json.locEnd(node),
				start: babelParsers.json.locStart(node),
			});

			node.end = 0;
			node.start = 0;
			node.range = [0, 0];
		}

		for (const child of Object.values(node)) {
			relocateNodes(child);
		}
	}

	const priorPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				locEnd: (node) =>
					locations.get(node)?.end ?? babelParsers.json.locEnd(node),
				locStart: (node) =>
					locations.get(node)?.start ??
					babelParsers.json.locStart(node),
				parse: async (text, options) => {
					const ast: unknown = await babelParsers.json.parse(
						text,
						options
					);

					relocateNodes(ast);
					return ast;
				},
			},
		},
	};

	const { cursorOffset: formattedCursorOffset, formatted } =
		await formatWithCursor(TEST_JSON, {
			cursorOffset,
			parser: 'json',
			plugins: [priorPlugin, pluginJSON],
		});

	expect(formatted).not.toBe(TEST_JSON);
	expect(formatted[formattedCursorOffset]).toBe('1');
	expect(formattedCursorOffset).toBe(formatted.indexOf('1'));
});

test('preserves plugin lists reassigned by prior parsers', async () => {
	const { options, resolvedPriorParser } =
		await createDelegationFixture('preprocess');
	const reassignedPlugins: ParserOptions['plugins'] = [];

	await withPriorParserOptions(
		options,
		resolvedPriorParser,
		async (delegatedOptions) => {
			await Promise.resolve();
			delegatedOptions.plugins = reassignedPlugins;
		}
	);

	expect(options.plugins).toBe(reassignedPlugins);
});

test.each(['json', 'jsonc'] as const)(
	'matches one copy’s output beside an independent copy with the `%s` parser',
	async (parserName) => {
		vi.resetModules();

		const firstPlugin = await import('../index.ts');

		vi.resetModules();

		const secondPlugin = await import('../index.ts');
		const firstParser = firstPlugin.parsers[parserName];
		const secondParser = secondPlugin.parsers[parserName];

		expect(firstParser.parse).not.toBe(secondParser.parse);

		const expectedOutput = await format(TEST_JSON, {
			parser: parserName,
			plugins: [secondPlugin],
		});
		const output = await format(TEST_JSON, {
			parser: parserName,
			plugins: [firstPlugin, secondPlugin],
		});

		expect(output).toBe(expectedOutput);
	}
);

test('rejects prior parsers with incompatible AST formats', async () => {
	const customPlugin: Plugin = {
		parsers: {
			json: {
				astFormat: 'custom-json',
				locEnd: () => TEST_JSON.length,
				locStart: () => 0,
				parse: () => ({ type: 'CustomJSON' }),
			},
		},
		printers: {
			'custom-json': {
				print: () => 'CUSTOM',
			},
		},
	};

	await expect(
		format(TEST_JSON, {
			parser: 'json',
			plugins: [customPlugin, pluginJSON],
		})
	).rejects.toThrowErrorMatchingInlineSnapshot(
		`[TypeError: [prettier-plugin-json-jsonc] Unsupported AST format for the \`json\` parser. Expected \`estree\` or \`prettier-plugin-json-jsonc.estree\`, received \`custom-json\`]`
	);
});

test('passes compatible options to prior parsers', async () => {
	let observedAstFormat: unknown;
	let observedPlugins: ParserOptions['plugins'] | undefined;
	let observedPrintWidth: number | undefined;

	const observingPlugin: Plugin = {
		parsers: {
			jsonc: {
				...babelParsers.jsonc,
				parse: (text, options) => {
					observedAstFormat = options.astFormat;
					observedPlugins = options.plugins;
					observedPrintWidth = options.printWidth;
					return babelParsers.jsonc.parse(text, options);
				},
			},
		},
		printers: {
			estree: estreePrinters.estree,
		},
	};

	await format(TEST_JSON, {
		parser: 'jsonc',
		plugins: [observingPlugin, pluginJSON],
		printWidth: 80,
	});

	expect(observedAstFormat).toBe('estree');
	expect(observedPlugins).toContain(observingPlugin);
	expect(observedPrintWidth).toBe(80);
});

test('shares options between prior `preprocess` and `parse` hooks', async () => {
	const { locEnd, locStart } = createLocationFunctions();

	let observedState: unknown;
	let observedLocEnd: Parser['locEnd'] | undefined;
	let observedLocStart: Parser['locStart'] | undefined;

	const statefulPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				parse: (text, options) => {
					observedState = options.jsonState;
					observedLocEnd = options.locEnd;
					observedLocStart = options.locStart;
					return babelParsers.json.parse(text, options);
				},
				preprocess: async (text, options) => {
					await Promise.resolve();
					options.jsonState = true;
					options.locEnd = locEnd;
					options.locStart = locStart;
					return text;
				},
			},
		},
	};

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [statefulPlugin, pluginJSON],
	});

	expect(observedState).toBe(true);
	expect(observedLocEnd).toBe(locEnd);
	expect(observedLocStart).toBe(locStart);
});

test('ignores plugins with an `undefined` parser map', async () => {
	const expectedOutput = await format(TEST_JSON, {
		parser: 'json',
		plugins: [pluginJSON],
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [
			/* prettier-ignore */
			{ parsers: undefined },
			pluginJSON,
		],
	});

	expect(output).toBe(expectedOutput);
});

test.each(['json', 'json-stringify', 'jsonc'] as const)(
	'runs prior hooks from a callable parser map with the `%s` parser',
	async (parserName) => {
		const preprocess = vi.fn((text: string) => text.replace('[', '[2,'));

		const registry: Record<string, Parser> = {
			[parserName]: { ...babelParsers[parserName], preprocess },
		};

		const priorPlugin: Plugin = {
			parsers: Object.assign(() => undefined, registry),
		};

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: parserName,
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: parserName,
			plugins: [priorPlugin, pluginJSON],
		});

		expect(output).toBe(expectedOutput);
		expect(preprocess).toHaveBeenCalledTimes(1);
	}
);

test('ignores parser names a callable parser map inherits', async () => {
	const preprocess = vi.fn((text: string) => text.replace('[', '[2,'));

	const priorPlugin: Plugin = {
		parsers: Object.setPrototypeOf(() => undefined, {
			json: { ...babelParsers.json, preprocess },
		}) as Plugin['parsers'],
	};

	const expectedOutput = await format(TEST_JSON, {
		parser: 'json',
		plugins: [pluginJSON],
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [priorPlugin, pluginJSON],
	});

	expect(output).toBe(expectedOutput);
	expect(preprocess).not.toHaveBeenCalled();
});

test.each([
	['after this plugin', 'json'],
	['after this plugin', 'json-stringify'],
	['after this plugin', 'jsonc'],
	['alone', 'json'],
	['alone', 'json-stringify'],
	['alone', 'jsonc'],
	['before this plugin', 'json'],
	['before this plugin', 'json-stringify'],
	['before this plugin', 'jsonc'],
] as const)(
	'runs lazy copied hooks once when placed %s with the `%s` parser',
	async (placement, parserName) => {
		const parser = pluginJSON.parsers[parserName];
		const parse = vi.fn(function (
			this: Parser,
			text: string,
			options: ParserOptions
		) {
			return parser.parse.call(this, text, options);
		});
		const preprocess = vi.fn(function (
			this: Parser,
			text: string,
			options: ParserOptions
		): Promise<string> | string {
			return parser.preprocess!.call(
				this,
				text.replace('[', '[2,'),
				options
			);
		});

		const wrapperPlugin = {
			parsers: {
				[parserName]: async () => {
					await Promise.resolve();
					return { ...parser, parse, preprocess };
				},
			},
			printers: pluginJSON.printers,
		} as unknown as Plugin;

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: parserName,
			plugins: [pluginJSON],
		});

		const plugins = {
			'after this plugin': [pluginJSON, wrapperPlugin],
			'alone': [wrapperPlugin],
			'before this plugin': [wrapperPlugin, pluginJSON],
		}[placement];

		const output = await format(TEST_JSON, {
			parser: parserName,
			plugins,
		});

		expect(parse).toHaveBeenCalledTimes(1);
		expect(preprocess).toHaveBeenCalledTimes(1);
		expect(output).toBe(expectedOutput);
	}
);

test.each([
	['a copied `parse` hook', 'json', 'parse', true],
	['a copied `parse` hook', 'json-stringify', 'parse', true],
	['a copied `parse` hook', 'jsonc', 'parse', true],
	[
		'a copied `preprocess` hook through a wrapper that calls this plugin’s parser',
		'json',
		'preprocess',
		false,
	],
	[
		'a copied `preprocess` hook through a wrapper that calls this plugin’s parser',
		'json-stringify',
		'preprocess',
		false,
	],
	[
		'a copied `preprocess` hook through a wrapper that calls this plugin’s parser',
		'jsonc',
		'preprocess',
		false,
	],
	[
		'a copied `preprocess` hook through a wrapper that forwards its receiver',
		'json',
		'preprocess',
		true,
	],
	[
		'a copied `preprocess` hook through a wrapper that forwards its receiver',
		'json-stringify',
		'preprocess',
		true,
	],
	[
		'a copied `preprocess` hook through a wrapper that forwards its receiver',
		'jsonc',
		'preprocess',
		true,
	],
] as const)(
	'runs %s after plugin list replacement with the `%s` parser',
	async (_, parserName, hook, preserveReceiver) => {
		const parser = pluginJSON.parsers[parserName];
		const priorHook = vi.fn((text: string, options: ParserOptions) =>
			parser[hook]!(text.replace('[', '[2,'), options)
		);

		const innerPlugin: Plugin = {
			parsers: {
				[parserName]: {
					...parser,
					[hook]: priorHook,
				},
			},
			printers: pluginJSON.printers,
		};

		const outerPlugin: Plugin = {
			parsers: {
				[parserName]: {
					...parser,
					preprocess(text, options): Promise<string> | string {
						options.plugins = [innerPlugin];

						if (hook === 'parse') {
							return text;
						}

						return preserveReceiver
							? parser.preprocess!.call(this, text, options)
							: parser.preprocess!(text, options);
					},
				},
			},
			printers: pluginJSON.printers,
		};

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: parserName,
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: parserName,
			plugins: [innerPlugin, outerPlugin, pluginJSON],
		});

		expect(priorHook).toHaveBeenCalledTimes(1);
		expect(output).toBe(expectedOutput);
	}
);

test('preserves parser lifecycle state after plugin list reassignment', async () => {
	const { locEnd, locStart } = createLocationFunctions();

	let observedLocEnd: Parser['locEnd'] | undefined;
	let observedLocStart: Parser['locStart'] | undefined;
	let observedPreprocessed: boolean | undefined;

	const initializeParser = vi.fn(async () => {
		let preprocessed = false;
		await Promise.resolve();

		return {
			...babelParsers.json,
			parse: (text: string, options: ParserOptions) => {
				observedLocEnd = options.locEnd;
				observedLocStart = options.locStart;
				observedPreprocessed = preprocessed;
				return babelParsers.json.parse(text, options);
			},
			preprocess: (text: string, options: ParserOptions) => {
				preprocessed = true;
				options.locEnd = locEnd;
				options.locStart = locStart;
				options.plugins = [...options.plugins];
				return text;
			},
		};
	});

	const lazyPlugin = {
		parsers: {
			json: initializeParser,
		},
	} as unknown as Plugin;

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [lazyPlugin, pluginJSON],
	});

	expect(initializeParser).toHaveBeenCalledTimes(1);
	expect(observedLocEnd).toBe(locEnd);
	expect(observedLocStart).toBe(locStart);
	expect(observedPreprocessed).toBe(true);
});

test('preserves reassigned plugins with the current plugin omitted', async () => {
	let observedLocEnd: Parser['locEnd'] | undefined;
	let observedLocStart: Parser['locStart'] | undefined;
	let observedPlugins: ParserOptions['plugins'] | undefined;
	let observedPreprocessed: boolean | undefined;

	const replacementParse = vi.fn(() => {
		throw new Error();
	});

	const replacementPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				parse: replacementParse,
			},
		},
	};

	const replacementPlugins: ParserOptions['plugins'] = [
		replacementPlugin,
		pluginJSON,
	];

	const { locEnd, locStart } = createLocationFunctions();

	const initializeParser = vi.fn(async () => {
		let preprocessed = false;
		await Promise.resolve();

		return {
			...babelParsers.json,
			parse: (text: string, options: ParserOptions) => {
				observedLocEnd = options.locEnd;
				observedLocStart = options.locStart;
				observedPlugins = options.plugins;
				observedPreprocessed = preprocessed;
				return babelParsers.json.parse(text, options);
			},
			preprocess: (text: string, options: ParserOptions) => {
				preprocessed = true;
				options.locEnd = locEnd;
				options.locStart = locStart;
				options.plugins = replacementPlugins;
				return text;
			},
		};
	});

	const lazyPlugin = {
		parsers: {
			json: initializeParser,
		},
	} as unknown as Plugin;

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [lazyPlugin, pluginJSON],
	});

	expect(initializeParser).toHaveBeenCalledTimes(1);
	expect(observedLocEnd).toBe(locEnd);
	expect(observedLocStart).toBe(locStart);
	expect(observedPreprocessed).toBe(true);
	expect(observedPlugins).toStrictEqual([replacementPlugin]);
	expect(replacementParse).not.toHaveBeenCalled();
	expect(observedPlugins).not.toBe(replacementPlugins);
});

test('preserves reassigned plugins without omitted plugins', async () => {
	let observedLocEnd: Parser['locEnd'] | undefined;
	let observedLocStart: Parser['locStart'] | undefined;
	let observedPlugins: ParserOptions['plugins'] | undefined;
	let observedPreprocessed: boolean | undefined;

	const replacementParse = vi.fn(() => {
		throw new Error();
	});

	const replacementPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				parse: replacementParse,
			},
		},
	};

	const replacementPlugins: ParserOptions['plugins'] = [replacementPlugin];

	const { locEnd, locStart } = createLocationFunctions();

	const initializeParser = vi.fn(async () => {
		let preprocessed = false;
		await Promise.resolve();

		return {
			...babelParsers.json,
			parse: (text: string, options: ParserOptions) => {
				observedLocEnd = options.locEnd;
				observedLocStart = options.locStart;
				observedPlugins = options.plugins;
				observedPreprocessed = preprocessed;
				return babelParsers.json.parse(text, options);
			},
			preprocess: (text: string, options: ParserOptions) => {
				preprocessed = true;
				options.locEnd = locEnd;
				options.locStart = locStart;
				options.plugins = replacementPlugins;
				return text;
			},
		};
	});

	const lazyPlugin = {
		parsers: {
			json: initializeParser,
		},
	} as unknown as Plugin;

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [lazyPlugin, pluginJSON],
	});

	expect(initializeParser).toHaveBeenCalledTimes(1);
	expect(observedLocEnd).toBe(locEnd);
	expect(observedLocStart).toBe(locStart);
	expect(observedPreprocessed).toBe(true);
	expect(observedPlugins).toStrictEqual([replacementPlugin]);
	expect(replacementParse).not.toHaveBeenCalled();
	expect(observedPlugins).toBe(replacementPlugins);
});

test('omits resolved lazy plugin copies from prior parser options', async () => {
	const parser = pluginJSON.parsers.json;

	let observedPlugins: ParserOptions['plugins'] | undefined;

	const initializeParser = vi.fn(async () => {
		await Promise.resolve();
		return parser;
	});

	const lazyPlugin = {
		parsers: {
			json: initializeParser,
		},
	} as unknown as Plugin;

	const observingPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				parse: (text, options) => {
					observedPlugins = options.plugins;
					return babelParsers.json.parse(text, options);
				},
			},
		},
	};

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [observingPlugin, lazyPlugin, pluginJSON],
	});

	expect(initializeParser).toHaveBeenCalledTimes(1);
	expect(observedPlugins).not.toContain(lazyPlugin);
});

test('runs a prior lazy parser when a wrapper removes itself before delegating', async () => {
	const parser = { ...pluginJSON.parsers.json };
	const initialize = vi.fn(() => ({
		...babelParsers.json,
		preprocess: (text: string) => text.replace('foo', 'bar'),
	}));
	const prior = { parsers: { json: initialize } } as unknown as Plugin;
	const wrapper = createJSONWrapperPlugin({
		...parser,
		preprocess(text, options): Promise<string> | string {
			options.plugins = options.plugins.filter(
				(plugin) => plugin !== wrapper
			);
			return parser.preprocess!(text, options);
		},
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [prior, wrapper],
	});

	expect(initialize).toHaveBeenCalledTimes(1);
	expect(output).toBe('{ "bar": [1] }\n');
});

test('doesn’t initialize shadowed lazy parsers', async () => {
	const initializeParser = vi.fn(async () => {
		await Promise.resolve();
		return babelParsers.json;
	});

	const lazyPlugin = {
		parsers: {
			json: initializeParser,
		},
	} as unknown as Plugin;

	const priorPlugin: Plugin = {
		parsers: {
			json: { ...babelParsers.json },
		},
	};

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [lazyPlugin, priorPlugin, pluginJSON],
	});

	expect(initializeParser).not.toHaveBeenCalled();
});

test('binds `this` to the prior parser even when its hooks shadow `call`', async () => {
	const parser = {
		...babelParsers.json,
		parse: vi.fn(babelParsers.json.parse),
		preprocess: vi.fn((text: string) => text),
	};
	Object.defineProperty(parser.parse, 'call', { value: undefined });
	Object.defineProperty(parser.preprocess, 'call', { value: undefined });

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [{ parsers: { json: parser } }, pluginJSON],
	});

	expect(parser.preprocess.mock.contexts[0]).toBe(parser);
	expect(parser.parse.mock.contexts[0]).toBe(parser);
});

test('passes the prior parser to the callback when `shouldSkip` is absent', async () => {
	const { options, priorParser, resolvedPriorParser } =
		await createDelegationFixture('parse');
	delete resolvedPriorParser.shouldSkip;

	await expect(
		withPriorParserOptions(
			options,
			resolvedPriorParser,
			(_, receiver) => receiver
		)
	).resolves.toBe(priorParser);
});

test.each(['parse', 'preprocess'] as const)(
	'restores the caller’s options when the prior `%s` getter throws',
	async (hook) => {
		const {
			currentParser,
			options,
			plugins,
			priorParser,
			priorPlugin,
			resolvedPriorParser,
		} = await createDelegationFixture(hook);
		const error = new Error();
		const readHook = vi.fn(() => {
			expect(options.locStart).toBe(priorParser.locStart);
			expect(options.locEnd).toBe(priorParser.locEnd);
			expect(options.plugins).toStrictEqual([priorPlugin]);

			throw error;
		});
		Object.defineProperty(priorParser, hook, { get: readHook });

		await expect(
			withPriorParserOptions(
				options,
				resolvedPriorParser,
				() => undefined
			)
		).rejects.toBe(error);

		expect(readHook).toHaveBeenCalledTimes(1);
		expect(options.astFormat).toBe(currentParser.astFormat);
		expect(options.locStart).toBe(currentParser.locStart);
		expect(options.locEnd).toBe(currentParser.locEnd);
		expect(options.plugins).toBe(plugins);
	}
);

test('reads `parse` once with the prior parser’s `locStart` in effect', async () => {
	let sharedOptions: ParserOptions | undefined;
	const locStart: Parser['locStart'] = (node) =>
		babelParsers.json.locStart(node);
	const readParse = vi.fn(() => sharedOptions?.locStart);
	const parse = vi.fn(babelParsers.json.parse);
	const parser: Parser = {
		...babelParsers.json,
		locStart,
		get parse() {
			readParse();
			return parse;
		},
		preprocess(text, options) {
			sharedOptions = options;
			return text;
		},
	};

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [{ parsers: { json: parser } }, pluginJSON],
	});

	expect(readParse).toHaveBeenCalledTimes(1);
	expect(readParse).toHaveReturnedWith(locStart);
	expect(parse).toHaveBeenCalledTimes(1);
	expect(parse.mock.contexts[0]).toBe(parser);
});

test('passes the same options as arguments two and three to the prior `parse` hook', async () => {
	const parse = vi.fn(
		(
			text: string,
			options: ParserOptions,
			compatibilityOptions?: ParserOptions
		) => babelParsers.json.parse(text, compatibilityOptions ?? options)
	);

	const customPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				parse,
			},
		},
	};

	await format(TEST_JSON, {
		parser: 'json',
		plugins: [customPlugin, pluginJSON],
	});

	const [, options, compatibilityOptions] = parse.mock.lastCall!;

	expect(options).toHaveProperty('parser', 'json');
	expect(compatibilityOptions).toBe(options);
});

test('matches its own output after wrappers that copy the current parser hooks', async () => {
	const parser = pluginJSON.parsers.json;
	const wrapperPlugin = createJSONWrapperPlugin({ ...parser });

	const expectedOutput = await format(TEST_JSON, {
		parser: 'json',
		plugins: [pluginJSON],
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [wrapperPlugin, pluginJSON],
	});

	expect(output).toBe(expectedOutput);
});

test('continues to prior parsers through copied wrappers', async () => {
	const parser = pluginJSON.parsers.json;

	const priorPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				preprocess: () => '{"foo":["bar"]}\n',
			},
		},
	};

	const wrapperPlugin = createJSONWrapperPlugin({ ...parser });

	const expectedOutput = await format(TEST_JSON, {
		parser: 'json',
		plugins: [priorPlugin, pluginJSON],
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [priorPlugin, wrapperPlugin, pluginJSON],
	});

	expect(output).toBe(expectedOutput);
});

test.each([
	['parse', 'after this plugin'],
	['parse', 'alone'],
	['parse', 'before this plugin'],
	['preprocess', 'after this plugin'],
	['preprocess', 'alone'],
	['preprocess', 'before this plugin'],
] as const)(
	'applies an inheriting wrapper’s `%s` override once when the wrapper is %s',
	async (hookName, placement) => {
		const parser = pluginJSON.parsers.json;

		const hook = vi.fn((text: string, options: ParserOptions) =>
			parser[hookName]!(text.replace('[', '[2,'), options)
		);

		const wrapperParser = Object.assign(Object.create(parser) as Parser, {
			[hookName]: hook,
		});

		const wrapperPlugin = createJSONWrapperPlugin(wrapperParser);

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const plugins = {
			'after this plugin': [pluginJSON, wrapperPlugin],
			'alone': [wrapperPlugin],
			'before this plugin': [wrapperPlugin, pluginJSON],
		}[placement];

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins,
		});

		expect(output).toBe(expectedOutput);
		expect(hook).toHaveBeenCalledTimes(1);
	}
);

test('matches the wrapper’s output when it reuses the current `parse` function', async () => {
	const parser = pluginJSON.parsers.json;
	const wrapperPlugin = createJSONWrapperPlugin({
		...parser,
		preprocess: () => '{"foo":["bar"]}\n',
	});

	const expectedOutput = await format(TEST_JSON, {
		parser: 'json',
		plugins: [wrapperPlugin],
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [wrapperPlugin, pluginJSON],
	});

	expect(output).toBe(expectedOutput);
});

test('rejects incompatible wrappers before skipping shared hooks', async () => {
	const parser = pluginJSON.parsers.json;

	const wrapperPlugin = createJSONWrapperPlugin({
		...parser,
		astFormat: 'incompatible-json',
		preprocess: undefined,
	});

	await expect(
		format(TEST_JSON, {
			parser: 'json',
			plugins: [wrapperPlugin, pluginJSON],
		})
	).rejects.toThrowErrorMatchingInlineSnapshot(
		`[TypeError: [prettier-plugin-json-jsonc] Unsupported AST format for the \`json\` parser. Expected \`estree\` or \`prettier-plugin-json-jsonc.estree\`, received \`incompatible-json\`]`
	);
});

test('rejects incompatible inherited wrappers before skipping shared hooks', async () => {
	const parser = pluginJSON.parsers.json;

	const wrapperParser = Object.assign(Object.create(parser) as Parser, {
		astFormat: 'incompatible-json',
	});

	const wrapperPlugin = createJSONWrapperPlugin(wrapperParser);

	await expect(
		format(TEST_JSON, {
			parser: 'json',
			plugins: [wrapperPlugin, pluginJSON],
		})
	).rejects.toThrowErrorMatchingInlineSnapshot(
		`[TypeError: [prettier-plugin-json-jsonc] Unsupported AST format for the \`json\` parser. Expected \`estree\` or \`prettier-plugin-json-jsonc.estree\`, received \`incompatible-json\`]`
	);
});

test.each([
	['copied', 'parse'],
	['copied', 'preprocess'],
	['inherited', 'parse'],
	['inherited', 'preprocess'],
] as const)(
	'runs a selected %s wrapper’s `%s` hook with its own AST format once',
	async (wrapperKind, hookName) => {
		const parser = pluginJSON.parsers.json;

		const hook = vi.fn((text: string, options: ParserOptions) =>
			parser[hookName]!(text.replace('[', '[2,'), options)
		);

		const wrapperParser = Object.assign(
			wrapperKind === 'copied'
				? { ...parser }
				: (Object.create(parser) as Parser),
			{ astFormat: 'custom-json', [hookName]: hook }
		);

		const wrapperPlugin: Plugin = {
			parsers: { json: wrapperParser },
			printers: { 'custom-json': estreePrinters.estree },
		};

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: 'json',
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [pluginJSON, wrapperPlugin],
		});

		expect(output).toBe(expectedOutput);
		expect(hook).toHaveBeenCalledTimes(1);
	}
);

test('avoids recursion through wrappers that copy `preprocess`', async () => {
	const parser = pluginJSON.parsers.json;
	const wrapperPlugin = createJSONWrapperPlugin({
		...parser,
		parse: (text, options) => babelParsers.json.parse(text, options),
	});

	const expectedOutput = await format(TEST_JSON, {
		parser: 'json',
		plugins: [wrapperPlugin],
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [wrapperPlugin, pluginJSON],
	});

	expect(output).toBe(expectedOutput);
});

test.each([
	['parse', 'copied'],
	['parse', 'custom'],
	['preprocess', 'copied'],
	['preprocess', 'custom'],
] as const)(
	'runs a prior `json` `%s` hook calling `jsonc` and a %s `jsonc` parser once',
	async (hookName, jsoncParserKind) => {
		const jsoncParser = pluginJSON.parsers.jsonc;

		const callingHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[2,'), options)
		);

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[3,'), options)
		);

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: {
					...(jsoncParserKind === 'copied'
						? jsoncParser
						: babelParsers.jsonc),
					[hookName]: priorJSONCHook,
				},
			},
		};

		const expectedOutput = await format('{"foo":[3,2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [priorJSONCPlugin, callingPlugin, pluginJSON],
		});

		expect(output).toBe(expectedOutput);
		expect(callingHook).toHaveBeenCalledTimes(1);
		expect(priorJSONCHook).toHaveBeenCalledTimes(1);
	}
);

test.each(['parse', 'preprocess'] as const)(
	'runs a `%s` hook shared by prior `json` and `jsonc` parsers once',
	async (hookName) => {
		const jsoncParser = pluginJSON.parsers.jsonc;

		const hook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[2,'), options)
		);

		const priorParser: Parser = { ...babelParsers.jsonc, [hookName]: hook };

		const priorPlugin: Plugin = {
			parsers: { json: priorParser, jsonc: priorParser },
		};

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [priorPlugin, pluginJSON],
		});

		expect(output).toBe(expectedOutput);
		expect(hook).toHaveBeenCalledTimes(1);
	}
);

test.each(['parse', 'preprocess'] as const)(
	'runs each prior `%s` hook once when `jsonc` delegates to `json` and back',
	async (hookName) => {
		const jsonParser = pluginJSON.parsers.json;
		const jsoncParser = pluginJSON.parsers.jsonc;

		const jsonHook = vi
			.fn<(text: string, options: ParserOptions) => unknown>()
			.mockImplementationOnce((text, options) =>
				jsoncParser[hookName]!(text.replace('[', '[3,'), options)
			);

		const jsoncHook = vi
			.fn<(text: string, options: ParserOptions) => unknown>()
			.mockImplementationOnce((text, options) =>
				jsonParser[hookName]!(text.replace('[', '[2,'), options)
			);

		const priorJSONPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: jsonHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: jsoncHook },
			},
		};

		const expectedOutput = await format('{"foo":[3,2,1]}', {
			parser: 'jsonc',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'jsonc',
			plugins: [priorJSONPlugin, priorJSONCPlugin, pluginJSON],
		});

		expect(output).toBe(expectedOutput);
		expect(jsonHook).toHaveBeenCalledTimes(1);
		expect(jsoncHook).toHaveBeenCalledTimes(1);
	}
);

test.each([
	['`jsonc` parser with its own AST format', 'parse'],
	['`jsonc` parser with its own AST format', 'preprocess'],
	['compatible `jsonc` parser', 'parse'],
	['compatible `jsonc` parser', 'preprocess'],
	['copied `jsonc` wrapper', 'parse'],
	['copied `jsonc` wrapper', 'preprocess'],
] as const)(
	'skips a later %s when a prior `json` `%s` hook calls `jsonc`',
	async (laterParserLabel, hookName) => {
		const jsoncParser = pluginJSON.parsers.jsonc;

		const callingHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[2,'), options)
		);

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[3,'), options)
		);

		const laterJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[9,'), options)
		);

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: priorJSONCHook },
			},
		};

		const laterJSONCParser = {
			'`jsonc` parser with its own AST format': {
				...babelParsers.jsonc,
				astFormat: 'custom-jsonc',
				[hookName]: laterJSONCHook,
			},
			'compatible `jsonc` parser': {
				...babelParsers.jsonc,
				[hookName]: laterJSONCHook,
			},
			'copied `jsonc` wrapper': {
				...jsoncParser,
				[hookName]: laterJSONCHook,
			},
		}[laterParserLabel];

		const laterJSONCPlugin: Plugin = {
			parsers: { jsonc: laterJSONCParser },
		};

		const expectedOutput = await format('{"foo":[3,2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [
				priorJSONCPlugin,
				callingPlugin,
				pluginJSON,
				laterJSONCPlugin,
			],
		});

		expect(output).toBe(expectedOutput);
		expect(callingHook).toHaveBeenCalledTimes(1);
		expect(priorJSONCHook).toHaveBeenCalledTimes(1);
		expect(laterJSONCHook).not.toHaveBeenCalled();
	}
);

test.each(['parse', 'preprocess'] as const)(
	'runs prior `jsonc` parsers for each call from a prior `json` `%s` hook',
	async (hookName) => {
		const jsoncParser = pluginJSON.parsers.jsonc;

		const callingHook = vi.fn(
			async (text: string, options: ParserOptions) => {
				const callingText = text.replace('[', '[2,');
				await jsoncParser[hookName]!(callingText, options);
				return jsoncParser[hookName]!(callingText, options);
			}
		);

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[3,'), options)
		);

		const laterJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[9,'), options)
		);

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: priorJSONCHook },
			},
		};

		const laterJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: laterJSONCHook },
			},
		};

		const expectedOutput = await format('{"foo":[3,2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [
				priorJSONCPlugin,
				callingPlugin,
				pluginJSON,
				laterJSONCPlugin,
			],
		});

		expect(output).toBe(expectedOutput);
		expect(callingHook).toHaveBeenCalledTimes(1);
		expect(priorJSONCHook).toHaveBeenCalledTimes(2);
		expect(laterJSONCHook).not.toHaveBeenCalled();
	}
);

test.each(['parse', 'preprocess'] as const)(
	'runs prior `jsonc` hooks on cross-instance `%s` calls with direct registration',
	async (hookName) => {
		vi.resetModules();

		const firstPlugin = await import('../index.ts');

		vi.resetModules();

		const secondPlugin = await import('../index.ts');
		const jsoncParser = firstPlugin.parsers.jsonc;

		const callingHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[2,'), options)
		);

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[3,'), options)
		);

		const laterJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[9,'), options)
		);

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: priorJSONCHook },
			},
		};

		const laterJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: laterJSONCHook },
			},
		};

		const expectedOutput = await format('{"foo":[3,2,1]}', {
			parser: 'json',
			plugins: [secondPlugin],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [
				priorJSONCPlugin,
				callingPlugin,
				secondPlugin,
				laterJSONCPlugin,
			],
		});

		expect(output).toBe(expectedOutput);
		expect(callingHook).toHaveBeenCalledTimes(1);
		expect(priorJSONCHook).toHaveBeenCalledTimes(1);
		expect(laterJSONCHook).not.toHaveBeenCalled();
	}
);

test.each(['parse', 'preprocess'] as const)(
	'forwards the filtered list a `json` `%s` hook sets to the original `jsonc` hook',
	async (hookName) => {
		const jsoncParser = pluginJSON.parsers.jsonc;
		let observedPlugins: ParserOptions['plugins'] | undefined;

		const replacementHook = vi.fn(() => {
			throw new Error();
		});

		const replacementPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: replacementHook },
			},
		};

		const callingHook = vi.fn((text: string, options: ParserOptions) => {
			options.plugins = [replacementPlugin, pluginJSON];
			return jsoncParser[hookName]!(text, options);
		});

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) => {
			observedPlugins = options.plugins;
			return jsoncParser[hookName]!(text, options);
		});

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: priorJSONCHook },
			},
		};

		await format(TEST_JSON, {
			parser: 'json',
			plugins: [priorJSONCPlugin, callingPlugin, pluginJSON],
		});

		expect(priorJSONCHook).toHaveBeenCalledTimes(1);
		expect(observedPlugins).toStrictEqual([replacementPlugin]);
		expect(replacementHook).not.toHaveBeenCalled();
	}
);

test.each(['parse', 'preprocess'] as const)(
	'skips prior `jsonc` hooks for `%s` when the wrapper registers only `json`',
	async (hookName) => {
		const parser = pluginJSON.parsers.json;
		const jsoncParser = pluginJSON.parsers.jsonc;

		const callingHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[2,'), options)
		);

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[3,'), options)
		);

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: priorJSONCHook },
			},
		};

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [
				priorJSONCPlugin,
				callingPlugin,
				createJSONWrapperPlugin(parser),
			],
		});

		expect(output).toBe(expectedOutput);
		expect(callingHook).toHaveBeenCalledTimes(1);
		expect(priorJSONCHook).not.toHaveBeenCalled();
	}
);

test.each([
	['parse', 'copied'],
	['parse', 'inherited'],
	['parse', 'lazy'],
	['preprocess', 'copied'],
	['preprocess', 'inherited'],
	['preprocess', 'lazy'],
] as const)(
	'skips `%s` delegation if this plugin has only %s `jsonc` registrations',
	async (hookName, registration) => {
		const jsoncParser = pluginJSON.parsers.jsonc;

		const callingHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[2,'), options)
		);

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[3,'), options)
		);

		const initializeLaterJSONCParser = vi.fn(async () => {
			await Promise.resolve();
			return babelParsers.jsonc;
		});

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: priorJSONCHook },
			},
		};

		const laterJSONCPlugin = {
			parsers: { jsonc: initializeLaterJSONCParser },
		} as unknown as Plugin;

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [
				priorJSONCPlugin,
				callingPlugin,
				createRegisteredPlugin(registration),
				laterJSONCPlugin,
			],
		});

		expect(output).toBe(expectedOutput);
		expect(callingHook).toHaveBeenCalledTimes(1);
		expect(priorJSONCHook).not.toHaveBeenCalled();
		expect(initializeLaterJSONCParser).not.toHaveBeenCalled();
	}
);

test.each([
	['parse', 'a callable'],
	['parse', 'an object'],
	['preprocess', 'a callable'],
	['preprocess', 'an object'],
] as const)(
	'doesn’t initialize a later lazy `jsonc` parser for `%s` with %s parser map',
	async (hookName, parserMap) => {
		const jsoncParser = pluginJSON.parsers.jsonc;

		const callingHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[2,'), options)
		);

		const priorJSONCHook = vi.fn((text: string, options: ParserOptions) =>
			jsoncParser[hookName]!(text.replace('[', '[3,'), options)
		);

		const initializeLaterJSONCParser = vi.fn(async () => {
			await Promise.resolve();
			return babelParsers.jsonc;
		});

		const callingPlugin: Plugin = {
			parsers: {
				json: { ...babelParsers.json, [hookName]: callingHook },
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, [hookName]: priorJSONCHook },
			},
		};

		const laterJSONCPlugin = {
			parsers: { jsonc: initializeLaterJSONCParser },
		} as unknown as Plugin;

		const registry: Record<string, Parser> = pluginJSON.parsers;
		const registeredPlugin = {
			'a callable': {
				parsers: Object.assign(() => undefined, registry),
				printers: pluginJSON.printers,
			},
			'an object': pluginJSON,
		}[parserMap];

		const expectedOutput = await format('{"foo":[3,2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [
				priorJSONCPlugin,
				callingPlugin,
				registeredPlugin,
				laterJSONCPlugin,
			],
		});

		expect(output).toBe(expectedOutput);
		expect(callingHook).toHaveBeenCalledTimes(1);
		expect(priorJSONCHook).toHaveBeenCalledTimes(1);
		expect(initializeLaterJSONCParser).not.toHaveBeenCalled();
	}
);

test.each(['parse', 'preprocess'] as const)(
	'rejects earlier incompatible `jsonc` parsers for a prior `json` `%s` hook',
	async (hookName) => {
		const jsoncParser = pluginJSON.parsers.jsonc;

		const callingPlugin: Plugin = {
			parsers: {
				json: {
					...babelParsers.json,
					[hookName]: (text: string, options: ParserOptions) =>
						jsoncParser[hookName]!(text, options),
				},
			},
		};

		const priorJSONCPlugin: Plugin = {
			parsers: {
				jsonc: { ...babelParsers.jsonc, astFormat: 'custom-jsonc' },
			},
		};

		await expect(
			format(TEST_JSON, {
				parser: 'json',
				plugins: [priorJSONCPlugin, callingPlugin, pluginJSON],
			})
		).rejects.toThrowErrorMatchingInlineSnapshot(
			`[TypeError: [prettier-plugin-json-jsonc] Unsupported AST format for the \`jsonc\` parser. Expected \`estree\` or \`prettier-plugin-json-jsonc.estree\`, received \`custom-jsonc\`]`
		);
	}
);

test.each(['after this plugin', 'alone', 'before this plugin'] as const)(
	'uses location fields of a copied wrapper placed %s only when it’s selected',
	async (placement) => {
		const parser = pluginJSON.parsers.json;

		const locEnd = vi.fn(babelParsers.json.locEnd);
		const locStart = vi.fn(babelParsers.json.locStart);
		const parse = vi.fn(parser.parse);
		const priorLocEnd = vi.fn(babelParsers.json.locEnd);
		const priorLocStart = vi.fn(babelParsers.json.locStart);

		const priorPlugin: Plugin = {
			parsers: {
				json: {
					...babelParsers.json,
					locEnd: priorLocEnd,
					locStart: priorLocStart,
				},
			},
		};

		const wrapperPlugin = createJSONWrapperPlugin({
			...parser,
			locEnd,
			locStart,
			parse,
		});

		const options = {
			cursorOffset: TEST_JSON.indexOf('1'),
			parser: 'json',
		};

		const expectedResult = await formatWithCursor(TEST_JSON, {
			...options,
			plugins: [pluginJSON],
		});

		const plugins = {
			'after this plugin': [priorPlugin, pluginJSON, wrapperPlugin],
			'alone': [priorPlugin, wrapperPlugin],
			'before this plugin': [priorPlugin, wrapperPlugin, pluginJSON],
		}[placement];

		const isSelectedParser = placement !== 'before this plugin';

		const result = await formatWithCursor(TEST_JSON, {
			...options,
			plugins,
		});

		expect(result).toStrictEqual(expectedResult);
		expect(parse).toHaveBeenCalledTimes(1);
		expect(isSelectedParser ? locEnd : priorLocEnd).toHaveBeenCalled();
		expect(isSelectedParser ? locStart : priorLocStart).toHaveBeenCalled();
		expect(isSelectedParser ? priorLocEnd : locEnd).not.toHaveBeenCalled();
		expect(
			isSelectedParser ? priorLocStart : locStart
		).not.toHaveBeenCalled();
	}
);

test.each([
	['parser fields', 'after this plugin'],
	['parser fields', 'alone'],
	['the `preprocess` hook', 'after this plugin'],
	['the `preprocess` hook', 'alone'],
] as const)(
	'preserves wrapper location overrides from %s when placed %s',
	async (source, placement) => {
		const parser = pluginJSON.parsers.json;
		const { locEnd, locStart } = createLocationFunctions();

		let observedLocEnd: Parser['locEnd'] | undefined;
		let observedLocStart: Parser['locStart'] | undefined;
		let parsedOptions: ParserOptions | undefined;

		const priorParse = vi.fn((text: string, options: ParserOptions) => {
			observedLocEnd = options.locEnd;
			observedLocStart = options.locStart;
			parsedOptions = options;

			return babelParsers.json.parse(text, options);
		});

		const priorPlugin: Plugin = {
			parsers: {
				json: {
					...babelParsers.json,
					parse: priorParse,
				},
			},
		};

		const wrapperParser: Parser = { ...parser };

		if (source === 'parser fields') {
			wrapperParser.locEnd = locEnd;
			wrapperParser.locStart = locStart;
		} else {
			wrapperParser.preprocess = (text, options) => {
				options.locEnd = locEnd;
				options.locStart = locStart;

				return text;
			};
		}

		const wrapperPlugin = createJSONWrapperPlugin(wrapperParser);
		const plugins = {
			'after this plugin': [priorPlugin, pluginJSON, wrapperPlugin],
			'alone': [priorPlugin, wrapperPlugin],
		}[placement];

		const expectedOutput = await format(TEST_JSON, {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins,
		});

		expect(observedLocEnd).toBe(locEnd);
		expect(observedLocStart).toBe(locStart);
		expect(priorParse).toHaveBeenCalledTimes(1);
		expect(parsedOptions?.locEnd).toBe(locEnd);
		expect(parsedOptions?.locStart).toBe(locStart);
		expect(output).toBe(expectedOutput);
	}
);

test.each([
	['parse', 'after this plugin'],
	['parse', 'alone'],
	['parse', 'before this plugin'],
	['preprocess', 'after this plugin'],
	['preprocess', 'alone'],
	['preprocess', 'before this plugin'],
] as const)(
	'passes location overrides from `%s` wrappers to the prior parser when placed %s',
	async (hook, placement) => {
		const parser = pluginJSON.parsers.json;
		const { locEnd, locStart } = createLocationFunctions();

		let observedLocEnd: Parser['locEnd'] | undefined;
		let observedLocStart: Parser['locStart'] | undefined;
		let observedOptions: ParserOptions | undefined;
		let wrapperCallCount = 0;

		const priorHook = vi.fn((text: string, options: ParserOptions) => {
			observedLocEnd = options.locEnd;
			observedLocStart = options.locStart;
			observedOptions = options;

			return hook === 'parse'
				? babelParsers.json.parse(text, options)
				: text;
		});

		const priorPlugin: Plugin = {
			parsers: {
				json: {
					...babelParsers.json,
					[hook]: priorHook,
				},
			},
		};

		const wrapperPlugin = createJSONWrapperPlugin({
			...parser,
			[hook]: async (text: string, options: ParserOptions) => {
				wrapperCallCount += 1;

				if (wrapperCallCount > 1) {
					throw new Error();
				}

				await Promise.resolve();
				options.locEnd = locEnd;
				options.locStart = locStart;

				return parser[hook]!(text, options);
			},
		});

		const plugins = {
			'after this plugin': [priorPlugin, pluginJSON, wrapperPlugin],
			'alone': [priorPlugin, wrapperPlugin],
			'before this plugin': [priorPlugin, wrapperPlugin, pluginJSON],
		}[placement];

		const expectedOutput = await format(TEST_JSON, {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins,
		});

		expect(observedLocEnd).toBe(locEnd);
		expect(observedLocStart).toBe(locStart);
		expect(priorHook).toHaveBeenCalledTimes(1);
		expect(wrapperCallCount).toBe(1);
		expect(output).toBe(expectedOutput);
		expect(observedOptions?.locEnd).toBe(locEnd);
		expect(observedOptions?.locStart).toBe(locStart);
	}
);

test.each([
	['parse', 'after this plugin'],
	['parse', 'alone'],
	['parse', 'before this plugin'],
	['preprocess', 'after this plugin'],
	['preprocess', 'alone'],
	['preprocess', 'before this plugin'],
] as const)(
	'passes plugin lists from `%s` wrappers to the prior parser when placed %s',
	async (hook, placement) => {
		const parser = pluginJSON.parsers.json;

		let observedOptions: ParserOptions | undefined;
		let observedPlugins: ParserOptions['plugins'] | undefined;
		let wrapperCallCount = 0;

		const priorHook = vi.fn((text: string, options: ParserOptions) => {
			observedOptions = options;
			observedPlugins = options.plugins;

			return hook === 'parse'
				? babelParsers.json.parse(text, options)
				: text;
		});

		const priorPlugin: Plugin = {
			parsers: {
				json: {
					...babelParsers.json,
					[hook]: priorHook,
				},
			},
		};

		const reassignedPlugins: ParserOptions['plugins'] = [priorPlugin];

		const wrapperPlugin = createJSONWrapperPlugin({
			...parser,
			[hook]: async (text: string, options: ParserOptions) => {
				wrapperCallCount += 1;

				if (wrapperCallCount > 1) {
					throw new Error();
				}

				await Promise.resolve();
				options.plugins = reassignedPlugins;

				return parser[hook]!(text, options);
			},
		});

		const plugins = {
			'after this plugin': [priorPlugin, pluginJSON, wrapperPlugin],
			'alone': [priorPlugin, wrapperPlugin],
			'before this plugin': [priorPlugin, wrapperPlugin, pluginJSON],
		}[placement];

		const expectedOutput = await format(TEST_JSON, {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins,
		});

		expect(observedPlugins).toBe(reassignedPlugins);
		expect(priorHook).toHaveBeenCalledTimes(1);
		expect(wrapperCallCount).toBe(1);
		expect(output).toBe(expectedOutput);
		expect(observedOptions?.plugins).toBe(reassignedPlugins);
	}
);

test.each([
	['parse', 'alone'],
	['parse', 'before an independent plugin instance'],
	['parse', 'before this plugin'],
	['preprocess', 'alone'],
	['preprocess', 'before an independent plugin instance'],
	['preprocess', 'before this plugin'],
] as const)(
	'runs a delegating `%s` wrapper once when placed %s with a prior parser',
	async (hook, placement) => {
		vi.resetModules();

		const firstPlugin = await import('../index.ts');
		const parser = firstPlugin.parsers.json;

		if (placement === 'before an independent plugin instance') {
			vi.resetModules();
		}

		const secondPlugin = await import('../index.ts');

		let wrapperCallCount = 0;

		const parse = vi.fn((text: string, options: ParserOptions) =>
			babelParsers.json.parse(text, options)
		);
		const preprocess = vi.fn((text: string) => text.replace('[', '[2,'));
		const initializeParser = vi.fn(async () => {
			await Promise.resolve();
			return { ...babelParsers.json, parse, preprocess };
		});

		const priorPlugin = {
			parsers: {
				json: initializeParser,
			},
		} as unknown as Plugin;

		const wrapperPlugin = createJSONWrapperPlugin({
			...parser,
			[hook]: async (text: string, options: ParserOptions) => {
				wrapperCallCount += 1;

				if (wrapperCallCount > 1) {
					throw new Error();
				}

				await Promise.resolve();
				return parser[hook]!(text.replace('[', '[3,'), options);
			},
		});

		const expectedOutput = await format(
			hook === 'parse' ? '{"foo":[3,2,1]}' : '{"foo":[2,3,1]}',
			{ parser: 'json', plugins: [secondPlugin] }
		);

		const plugins = {
			'alone': [priorPlugin, wrapperPlugin],
			'before an independent plugin instance': [
				priorPlugin,
				wrapperPlugin,
				secondPlugin,
			],
			'before this plugin': [priorPlugin, wrapperPlugin, secondPlugin],
		}[placement];

		const output = await format(TEST_JSON, { parser: 'json', plugins });

		expect(initializeParser).toHaveBeenCalledTimes(1);
		expect(parse).toHaveBeenCalledTimes(1);
		expect(preprocess).toHaveBeenCalledTimes(1);
		expect(wrapperCallCount).toBe(1);
		expect(output).toBe(expectedOutput);
	}
);

test.each([
	['parse', 'before an independent plugin instance'],
	['parse', 'before this plugin'],
	['preprocess', 'before an independent plugin instance'],
	['preprocess', 'before this plugin'],
] as const)(
	'passes lifecycle changes from `%s` wrappers to the prior parser when placed %s',
	async (hook, placement) => {
		vi.resetModules();

		const firstPlugin = await import('../index.ts');
		const parser = firstPlugin.parsers.json;

		if (placement === 'before an independent plugin instance') {
			vi.resetModules();
		}

		const secondPlugin = await import('../index.ts');

		const { locEnd, locStart } = createLocationFunctions();

		const reassignedPlugins: ParserOptions['plugins'] = [];
		let observedLocEnd: Parser['locEnd'] | undefined;
		let observedLocStart: Parser['locStart'] | undefined;
		let observedPlugins: ParserOptions['plugins'] | undefined;
		let wrapperCallCount = 0;

		const priorHook = vi.fn((text: string, options: ParserOptions) => {
			observedLocEnd = options.locEnd;
			observedLocStart = options.locStart;
			observedPlugins = options.plugins;
			return hook === 'parse'
				? babelParsers.json.parse(text, options)
				: text;
		});

		const priorPlugin: Plugin = {
			parsers: {
				json: {
					...babelParsers.json,
					[hook]: priorHook,
				},
			},
		};

		const wrapperPlugin = createJSONWrapperPlugin({
			...parser,
			[hook]: async (text: string, options: ParserOptions) => {
				wrapperCallCount += 1;

				if (wrapperCallCount > 1) {
					throw new Error();
				}

				await Promise.resolve();
				options.locEnd = locEnd;
				options.locStart = locStart;
				options.plugins = reassignedPlugins;
				return parser[hook]!(text.replace('[', '[2,'), options);
			},
		});

		const expectedOutput = await format('{"foo":[2,1]}', {
			parser: 'json',
			plugins: [secondPlugin],
		});

		const output = await format(TEST_JSON, {
			parser: 'json',
			plugins: [priorPlugin, wrapperPlugin, secondPlugin],
		});

		expect(observedLocEnd).toBe(locEnd);
		expect(observedLocStart).toBe(locStart);
		expect(observedPlugins).toBe(reassignedPlugins);
		expect(priorHook).toHaveBeenCalledTimes(1);
		expect(wrapperCallCount).toBe(1);
		expect(output).toBe(expectedOutput);
	}
);

test.each(['alone', 'before this plugin'] as const)(
	'runs wrapped hooks once when placed %s without a prior parser',
	async (placement) => {
		const parser = pluginJSON.parsers.json;
		let parseCallCount = 0;
		let preprocessCallCount = 0;

		const wrapperPlugin = createJSONWrapperPlugin({
			...parser,
			parse: (text, options) => {
				parseCallCount += 1;

				if (parseCallCount > 1) {
					throw new Error();
				}

				return parser.parse(text.replace('[', '[3,'), options);
			},
			preprocess: async (text, options) => {
				preprocessCallCount += 1;

				if (preprocessCallCount > 1) {
					throw new Error();
				}

				await Promise.resolve();
				return parser.preprocess!(text.replace('[', '[2,'), options);
			},
		});

		const expectedOutput = await format('{"foo":[3,2,1]}', {
			parser: 'json',
			plugins: [pluginJSON],
		});

		const plugins = {
			'alone': [wrapperPlugin],
			'before this plugin': [wrapperPlugin, pluginJSON],
		}[placement];

		const output = await format(TEST_JSON, { parser: 'json', plugins });

		expect(parseCallCount).toBe(1);
		expect(preprocessCallCount).toBe(1);
		expect(output).toBe(expectedOutput);
	}
);

test('restores parser locations when a wrapper rejects after delegated parsing', async () => {
	const parser = pluginJSON.parsers.json;
	const { locEnd, locStart } = createLocationFunctions();

	const priorPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				locEnd,
				locStart,
			},
		},
	};

	const error = new Error();
	let observedLocEnd: Parser['locEnd'] | undefined;
	let observedLocStart: Parser['locStart'] | undefined;
	let parseCallCount = 0;

	const wrapperPlugin = createJSONWrapperPlugin({
		...parser,
		parse: async (text, options) => {
			parseCallCount += 1;

			if (parseCallCount > 1) {
				throw new Error();
			}

			await parser.parse(text, options);

			observedLocEnd = options.locEnd;
			observedLocStart = options.locStart;

			throw error;
		},
	});

	const options = {
		astFormat: parser.astFormat,
		locEnd: parser.locEnd,
		locStart: parser.locStart,
		parser: 'json',
		plugins: [priorPlugin, wrapperPlugin, pluginJSON],
	} as unknown as ParserOptions;

	const originalPlugins = options.plugins;

	await expect(parser.parse(TEST_JSON, options)).rejects.toBe(error);

	expect(observedLocEnd).toBe(locEnd);
	expect(observedLocStart).toBe(locStart);
	expect(parseCallCount).toBe(1);
	expect(options.astFormat).toBe(parser.astFormat);
	expect(options.locEnd).toBe(parser.locEnd);
	expect(options.locStart).toBe(parser.locStart);
	expect(options.plugins).toBe(originalPlugins);
});

test('preserves locations reset by a wrapper before parsing again', async () => {
	const parser = pluginJSON.parsers.json;
	const { locEnd, locStart } = createLocationFunctions();

	let observedParsedLocEnd: Parser['locEnd'] | undefined;
	let observedParsedLocStart: Parser['locStart'] | undefined;
	let observedResetLocEnd: Parser['locEnd'] | undefined;
	let observedResetLocStart: Parser['locStart'] | undefined;
	let wrapperCallCount = 0;

	const priorParse = vi.fn((text: string, options: ParserOptions) => {
		observedResetLocEnd = options.locEnd;
		observedResetLocStart = options.locStart;
		return babelParsers.json.parse(text, options);
	});

	const priorPlugin: Plugin = {
		parsers: {
			json: {
				...babelParsers.json,
				locEnd,
				locStart,
				parse: priorParse,
			},
		},
	};

	const wrapperPlugin = createJSONWrapperPlugin({
		...parser,
		parse: async (text, options) => {
			wrapperCallCount += 1;

			if (wrapperCallCount > 1) {
				throw new Error();
			}

			const originalLocEnd = options.locEnd;
			const originalLocStart = options.locStart;

			await parser.parse(text, options);

			observedParsedLocEnd = options.locEnd;
			observedParsedLocStart = options.locStart;

			options.locEnd = originalLocEnd;
			options.locStart = originalLocStart;
			return parser.parse(text, options);
		},
	});

	const expectedOutput = await format(TEST_JSON, {
		parser: 'json',
		plugins: [pluginJSON],
	});

	const output = await format(TEST_JSON, {
		parser: 'json',
		plugins: [priorPlugin, wrapperPlugin, pluginJSON],
	});

	expect(observedParsedLocEnd).toBe(locEnd);
	expect(observedParsedLocStart).toBe(locStart);
	expect(observedResetLocEnd).toBe(parser.locEnd);
	expect(observedResetLocStart).toBe(parser.locStart);
	expect(priorParse).toHaveBeenCalledTimes(2);
	expect(wrapperCallCount).toBe(1);
	expect(output).toBe(expectedOutput);
});

test('restores parser options after rejection with a prior continuation', async () => {
	const {
		allowParsing,
		delegationKey,
		error,
		getWrapperCallCount,
		nativeParse,
		options,
		originalPlugins,
		outerContext,
		parser,
	} = createRejectionFixture();

	Reflect.set(options, delegationKey, outerContext);

	await expect(parser.parse(TEST_JSON, options)).rejects.toBe(error);

	expect(Reflect.get(options, delegationKey)).toBe(outerContext);

	allowParsing();
	await parser.parse(TEST_JSON, options);

	expect(getWrapperCallCount()).toBe(2);
	expect(nativeParse).toHaveBeenCalledTimes(2);
	expect(outerContext.delegation.resolveNext).not.toHaveBeenCalled();
	expect(outerContext.syncOptions).toHaveBeenCalledTimes(2);
	expect(Reflect.get(options, delegationKey)).toBe(outerContext);
	expect(options.plugins).toBe(originalPlugins);
});

test('restores parser options after rejection without a prior continuation', async () => {
	const {
		allowParsing,
		delegationKey,
		error,
		getWrapperCallCount,
		nativeParse,
		options,
		originalPlugins,
		outerContext,
		parser,
	} = createRejectionFixture();

	await expect(parser.parse(TEST_JSON, options)).rejects.toBe(error);

	expect(Reflect.ownKeys(options)).not.toContain(delegationKey);

	allowParsing();
	await parser.parse(TEST_JSON, options);

	expect(getWrapperCallCount()).toBe(2);
	expect(nativeParse).toHaveBeenCalledTimes(2);
	expect(outerContext.delegation.resolveNext).not.toHaveBeenCalled();
	expect(outerContext.syncOptions).not.toHaveBeenCalled();
	expect(Reflect.ownKeys(options)).not.toContain(delegationKey);
	expect(options.plugins).toBe(originalPlugins);
});

test.each(['copied', 'inherited'] as const)(
	'skips unchanged %s hooks from an independent instance',
	async (wrapperKind) => {
		vi.resetModules();

		const firstPlugin = await import('../index.ts');

		vi.resetModules();

		const secondPlugin = await import('../index.ts');
		const firstParser = firstPlugin.parsers.json;
		const parser = secondPlugin.parsers.json;

		const priorParser: Parser = {
			...babelParsers.json,
			preprocess: (text) => text,
		};

		const wrapperParser =
			wrapperKind === 'copied'
				? { ...firstParser }
				: (Object.create(firstParser) as Parser);

		const wrapperPlugin = createJSONWrapperPlugin(wrapperParser);

		const resolvePriorParser = createPriorParserResolver(
			'json',
			babelParsers.json.astFormat,
			parser
		);

		const options = {
			parser: 'json',
			plugins: [
				{
					parsers: {
						json: priorParser,
					},
				},
				wrapperPlugin,
				secondPlugin,
			],
		} as unknown as ParserOptions;

		const parseResult = await resolvePriorParser(options, 'parse');
		const preprocessResult = await resolvePriorParser(
			options,
			'preprocess'
		);

		await expect(
			withPriorParserOptions(
				options,
				parseResult,
				(_, receiver) => receiver
			)
		).resolves.toBe(priorParser);
		await expect(
			withPriorParserOptions(
				options,
				preprocessResult,
				(_, receiver) => receiver
			)
		).resolves.toBe(priorParser);
	}
);
