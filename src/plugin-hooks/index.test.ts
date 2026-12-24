import type { Parser, ParserOptions, Plugin } from 'prettier';
import type { ParserHookName } from '../types/index.d.ts';
import { format, formatWithCursor } from 'prettier';
import { parsers as babelParsers } from 'prettier/plugins/babel';
import { printers as estreePrinters } from 'prettier/plugins/estree';
import { assert, expect, test, vi } from 'vite-plus/test';
import * as pluginJSON from '../index.ts';
import { callPriorParser, createPriorParserResolver } from './index.ts';

const TEST_JSON = '{"foo":[1]}';

function createLocationFunctions(): Pick<Parser, 'locEnd' | 'locStart'> {
	return {
		locEnd: (node) => babelParsers.json.locEnd(node),
		locStart: (node) => babelParsers.json.locStart(node),
	};
}

async function createDelegationFixture() {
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
		plugins,
	} as unknown as ParserOptions;
	const resolvePriorParser = createPriorParserResolver(
		'json',
		babelParsers.json.astFormat,
		currentParser
	);
	const resolvedPriorParser = await resolvePriorParser(options);

	assert.isDefined(resolvedPriorParser);

	const callHook = async (hook: ParserHookName) =>
		callPriorParser(
			hook,
			TEST_JSON,
			options,
			resolvedPriorParser,
			babelParsers.json
		);

	return {
		callHook,
		currentParser,
		options,
		plugins,
		priorParser,
		priorPlugin,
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

	await expect(resolvePriorParser(options)).resolves.toBeUndefined();
	await expect(resolvePriorParser(options)).resolves.toBeUndefined();
});

test('resolves prior parsers from callable plugin values', async () => {
	const priorParser = { ...babelParsers.json };

	const resolvePriorParser = createPriorParserResolver(
		'json',
		babelParsers.json.astFormat,
		pluginJSON.parsers.json
	);

	const options = {
		plugins: [
			Object.assign(() => undefined, { parsers: { json: priorParser } }),
			pluginJSON,
		],
	} as unknown as ParserOptions;

	const resolvedParser = await resolvePriorParser(options);

	expect(resolvedParser?.parser).toBe(priorParser);
});

test.each([
	['keeps the prior parser’s', 'parse'],
	['restores the original', 'preprocess'],
] as const)('%s location functions after `%s` succeeds', async (_, hook) => {
	const {
		callHook,
		currentParser,
		options,
		plugins,
		priorParser,
		priorPlugin,
	} = await createDelegationFixture();

	const priorHook = vi.fn(async (_text: string, settings: ParserOptions) => {
		await Promise.resolve();

		expect(settings.locEnd).toBe(priorParser.locEnd);
		expect(settings.locStart).toBe(priorParser.locStart);
		expect(settings.plugins).toStrictEqual([priorPlugin]);

		return TEST_JSON;
	});

	priorParser[hook] = priorHook;

	await expect(callHook(hook)).resolves.toBe(TEST_JSON);

	const expectedParser = hook === 'parse' ? priorParser : currentParser;

	expect(priorHook).toHaveBeenCalledTimes(1);
	expect(options.astFormat).toBe(currentParser.astFormat);
	expect(options.locEnd).toBe(expectedParser.locEnd);
	expect(options.locStart).toBe(expectedParser.locStart);
	expect(options.plugins).toBe(plugins);
});

test.each(['parse', 'preprocess'] as const)(
	'restores the original options when `%s` rejects without changing them',
	async (hook) => {
		const { callHook, currentParser, options, plugins, priorParser } =
			await createDelegationFixture();
		const error = new Error();

		const priorHook = vi.fn(
			async (_text: string, settings: ParserOptions) => {
				await Promise.resolve();

				expect(settings.locEnd).toBe(priorParser.locEnd);
				expect(settings.locStart).toBe(priorParser.locStart);

				throw error;
			}
		);

		priorParser[hook] = priorHook;

		await expect(callHook(hook)).rejects.toBe(error);

		expect(priorHook).toHaveBeenCalledTimes(1);
		expect(options.astFormat).toBe(currentParser.astFormat);
		expect(options.locEnd).toBe(currentParser.locEnd);
		expect(options.locStart).toBe(currentParser.locStart);
		expect(options.plugins).toBe(plugins);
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

test.each([babelParsers.jsonc.astFormat, pluginJSON.parsers.jsonc.astFormat])(
	'passes options to prior parsers using `%s`',
	async (astFormat) => {
		let observedAstFormat: unknown;
		let observedPlugins: ParserOptions['plugins'] | undefined;
		let observedPrintWidth: number | undefined;

		const observingPlugin: Plugin = {
			parsers: {
				jsonc: {
					...babelParsers.jsonc,
					astFormat,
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

		expect(observedAstFormat).toBe(astFormat);
		expect(observedPlugins).toContain(observingPlugin);
		expect(observedPrintWidth).toBe(80);
	}
);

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

test.each(['parse', 'preprocess'] as const)(
	'restores the caller’s options when the prior `%s` getter throws',
	async (hook) => {
		const {
			callHook,
			currentParser,
			options,
			plugins,
			priorParser,
			priorPlugin,
		} = await createDelegationFixture();
		const error = new Error();
		const readHook = vi.fn(() => {
			expect(options.locStart).toBe(priorParser.locStart);
			expect(options.locEnd).toBe(priorParser.locEnd);
			expect(options.plugins).toStrictEqual([priorPlugin]);

			throw error;
		});
		Object.defineProperty(priorParser, hook, { get: readHook });

		await expect(callHook(hook)).rejects.toBe(error);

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

	assert.isDefined(parse.mock.lastCall);
	const [, options, compatibilityOptions] = parse.mock.lastCall;

	expect(options).toHaveProperty('parser', 'json');
	expect(compatibilityOptions).toBe(options);
});

test('shares the nearest lazy parser across both hooks', async () => {
	const preprocess = vi.fn((text: string) => text);
	const parse = vi.fn(babelParsers.json.parse);
	const initialize = vi.fn(async () => {
		await Promise.resolve();
		return { ...babelParsers.json, parse, preprocess };
	});
	const lazyPlugin = { parsers: { json: initialize } } as unknown as Plugin;
	const options = { parser: 'json', plugins: [lazyPlugin, pluginJSON] };

	const expectedOutput = await format(TEST_JSON, {
		...options,
		plugins: [pluginJSON],
	});
	const output = await format(TEST_JSON, options);

	expect(output).toBe(expectedOutput);
	expect(initialize).toHaveBeenCalledTimes(1);
	expect(preprocess).toHaveBeenCalledTimes(1);
	expect(parse).toHaveBeenCalledTimes(1);
});

test.each(['json', 'json-stringify', 'jsonc'] as const)(
	'shares a lazy `%s` initialization error across both hooks',
	async (name) => {
		const error = new Error();
		const initialize = vi.fn().mockRejectedValue(error);
		const parser = pluginJSON.parsers[name];
		const options = {
			plugins: [{ parsers: { [name]: initialize } }, pluginJSON],
		} as unknown as ParserOptions;

		await expect(parser.preprocess(TEST_JSON, options)).rejects.toBe(error);
		await expect(parser.parse(TEST_JSON, options)).rejects.toBe(error);
		expect(initialize).toHaveBeenCalledTimes(1);
	}
);

test('stops at the nearest parser even when it omits `preprocess`', async () => {
	const preprocess = vi.fn((text: string) => text);
	const first = { parsers: { json: { ...babelParsers.json, preprocess } } };
	const parse = vi.fn(babelParsers.json.parse);
	const nearest = {
		parsers: {
			json: { ...babelParsers.json, parse, preprocess: undefined },
		},
	};
	const options = { parser: 'json', plugins: [first, nearest, pluginJSON] };

	const expectedOutput = await format(TEST_JSON, {
		...options,
		plugins: [pluginJSON],
	});
	const output = await format(TEST_JSON, options);

	expect(output).toBe(expectedOutput);
	expect(preprocess).not.toHaveBeenCalled();
	expect(parse).toHaveBeenCalledTimes(1);
});

test('stops recursive parser delegation', async () => {
	const { callHook, priorParser } = await createDelegationFixture();
	priorParser.parse = async () => callHook('parse');

	await expect(callHook('parse')).rejects.toThrowErrorMatchingInlineSnapshot(
		`[TypeError: [prettier-plugin-json-jsonc] Recursive parser delegation]`
	);
});

test('uses location functions the earlier parser changes during preprocessing', async () => {
	const locEnd = vi.fn(babelParsers.json.locEnd);
	const locStart = vi.fn(babelParsers.json.locStart);
	const parse = vi.fn((text: string, options: ParserOptions) => {
		expect(options.locEnd).toBe(locEnd);
		expect(options.locStart).toBe(locStart);

		return babelParsers.json.parse(text, options);
	});
	const prior: Parser = {
		...babelParsers.json,
		preprocess(text) {
			this.locEnd = locEnd;
			this.locStart = locStart;
			return text;
		},
		parse,
	};

	const options = {
		parser: 'json',
		plugins: [{ parsers: { json: prior } }, pluginJSON],
	};
	const expectedOutput = await format(TEST_JSON, {
		...options,
		plugins: [pluginJSON],
	});
	const output = await format(TEST_JSON, options);

	expect(output).toBe(expectedOutput);
	expect(parse).toHaveBeenCalledTimes(1);
});

test('initializes a separate lazy parser when Prettier reparses a selection', async () => {
	const input = '{"foo":[1,2],"bar":[3,4]}';
	const initialize = vi.fn(() => ({
		...babelParsers.json,
		parse: vi.fn(babelParsers.json.parse),
		preprocess: vi.fn((text: string) => text),
	}));
	const prior = { parsers: { json: initialize } } as unknown as Plugin;
	const options = {
		parser: 'json',
		rangeStart: input.indexOf('['),
		rangeEnd: input.indexOf(']') + 1,
	};
	const expectedOutput = await format(input, {
		...options,
		plugins: [pluginJSON],
	});

	const output = await format(input, {
		...options,
		plugins: [prior, pluginJSON],
	});

	expect(output).toBe(expectedOutput);
	expect(initialize).toHaveBeenCalledTimes(2);

	for (const result of initialize.mock.results) {
		assert(result.type === 'return');

		expect(result.value.preprocess).toHaveBeenCalledTimes(1);
		expect(result.value.parse).toHaveBeenCalledTimes(1);
	}
});

test('keeps location overrides when Prettier reparses a selection', async () => {
	const input = '{"foo":[1, /* Comment */ 2],"bar":[3,4]}';
	const { locEnd, locStart } = babelParsers.json;
	const selectedLocations = vi.fn();
	const parse = vi.fn((text: string, options: ParserOptions) => {
		if (text === input) {
			options.locEnd = locEnd;
			options.locStart = locStart;
		} else {
			selectedLocations(options.locEnd, options.locStart);
		}

		return babelParsers.json.parse(text, options);
	});
	const prior = {
		parsers: {
			json: { ...babelParsers.json, ...createLocationFunctions(), parse },
		},
	};
	const options = {
		parser: 'json',
		rangeStart: input.indexOf('['),
		rangeEnd: input.indexOf(']') + 1,
	};
	const expectedOutput = await format(input, options);
	const output = await format(input, {
		...options,
		plugins: [prior, pluginJSON],
	});

	expect(output).toBe(expectedOutput);
	expect(parse).toHaveBeenCalledTimes(2);
	expect(selectedLocations).toHaveBeenCalledExactlyOnceWith(locEnd, locStart);
});
