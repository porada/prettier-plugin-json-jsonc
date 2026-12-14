import type { Parser, Plugin, Printer, SupportOption } from 'prettier';
import type { PluginOptions } from './index.ts';
import { format, formatWithCursor } from 'prettier';
import * as pluginSortJSON from 'prettier-plugin-sort-json';
import * as pluginBabel from 'prettier/plugins/babel';
import * as pluginEstree from 'prettier/plugins/estree';
import { format as standaloneFormat } from 'prettier/standalone';
import { describe, expect, expectTypeOf, test } from 'vite-plus/test';
import * as pluginJSON from './index.ts';

test('exposes correct public API', () => {
	expectTypeOf(pluginJSON).toExtend<Plugin>();

	expect(pluginJSON).toHaveProperty('options');
	expect(pluginJSON).toHaveProperty('parsers');
	expect(pluginJSON).toHaveProperty('printers');

	expect(pluginJSON.options).toHaveProperty('bracketSpacing');
	expect(pluginJSON.options).toHaveProperty('jsonCollectionWrap');
	expect(pluginJSON.options).toHaveProperty('objectWrap');
	expect(pluginJSON.options).toHaveProperty('trailingComma');
	expect(pluginJSON.parsers).toHaveProperty('json');
	expect(pluginJSON.parsers).toHaveProperty('json-stringify');
	expect(pluginJSON.parsers).toHaveProperty('jsonc');
	expect(pluginJSON.printers).not.toHaveProperty('estree-json');
	expect(pluginJSON.printers).toHaveProperty(
		'prettier-plugin-json-jsonc.estree'
	);
	expect(pluginJSON.printers).toHaveProperty(
		'prettier-plugin-json-jsonc.estree-json'
	);

	expectTypeOf(pluginJSON.options.bracketSpacing).toExtend<SupportOption>();
	expectTypeOf(
		pluginJSON.options.jsonCollectionWrap
	).toExtend<SupportOption>();
	expectTypeOf(pluginJSON.options.objectWrap).toExtend<SupportOption>();
	expectTypeOf(pluginJSON.options.trailingComma).toExtend<SupportOption>();
	expectTypeOf(pluginJSON.parsers.json).toExtend<Parser>();
	expectTypeOf(pluginJSON.parsers['json-stringify']).toExtend<Parser>();
	expectTypeOf(pluginJSON.parsers.jsonc).toExtend<Parser>();
	expectTypeOf(
		pluginJSON.printers['prettier-plugin-json-jsonc.estree']
	).toExtend<Printer>();
	expectTypeOf(
		pluginJSON.printers['prettier-plugin-json-jsonc.estree-json']
	).toExtend<Printer>();

	expectTypeOf<PluginOptions>().toEqualTypeOf<{
		jsonCollectionWrap?: 'collapse' | 'expand' | 'inherit' | undefined;
	}>();
});

const TEST_JSON = `{
	"foo": [1, 2],
	"bar": [3],
	"baz": { "qux": [4] },
	"quux": [],
	"corge": {},
	"grault": [{ "garply": 5, "waldo": 6 }, { "fred": 7, "plugh": 8 }],
	"xyzzy": {
		"thud": 9
	}
}`;

const TEST_JSONC = `{
	// Comment 1
	"foo": [1, 2],
	"bar": /* Comment 2 */ [3],
	// Comment 3
	"baz": { "qux": [4] },
	"quux": [], // Comment 4
	"corge": {},
	"grault": [{ "garply": 5, "waldo": 6 }, { "fred": 7, "plugh": 8 }],
	"xyzzy": {
		"thud": 9
	},
}`;

const TESTS = [
	['JSON', 'json', TEST_JSONC, 'json'],
	['JSON.stringify', 'json-stringify', TEST_JSON, 'json'],
	['JSONC', 'jsonc', TEST_JSONC, 'jsonc'],
] as const;

describe.each(TESTS)('%s', (_, parser, input, markdownLanguage) => {
	test('expands non-empty arrays and objects', async () => {
		const options = {
			jsonCollectionWrap: 'expand' as const,
			objectWrap: 'collapse' as const,
			parser,
			plugins: [pluginJSON],
			printWidth: Number.POSITIVE_INFINITY,
		};

		const output = await format(input, options);

		expect(output).toMatchSnapshot();
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('expands input embedded in Markdown', async () => {
		const options = {
			jsonCollectionWrap: 'expand' as const,
			parser: 'markdown',
			plugins: [pluginJSON],
		};

		const output = await format(
			`\`\`\`${markdownLanguage}\n${input}\n\`\`\`\n`,
			options
		);

		expect(output).toMatchSnapshot();
		await expect(format(output, options)).resolves.toBe(output);
	});

	if (parser === 'json') {
		test('normalizes numbers', async () => {
			const options = {
				parser,
				plugins: [pluginJSON],
			};

			const output = await format('{"foo":1.230}', options);

			expect(output).toMatchInlineSnapshot(`
				"{ "foo": 1.23 }
				"
			`);
			await expect(format(output, options)).resolves.toBe(output);
		});
	}

	if (parser === 'jsonc') {
		test('respects `checkIgnorePragma`', async () => {
			const input = '/** @noformat */\n{"foo":[1]}\n';
			const options = {
				checkIgnorePragma: true,
				parser,
				plugins: [pluginJSON],
			};

			const output = await format(input, options);

			expect(output).toBe(input);
		});
	}

	test('respects `cursorOffset`', async () => {
		const input = '{"before":[1],"target":"foo|bar","after":[2]}\n';
		const cursorOffset = input.indexOf('|');

		const { cursorOffset: formattedCursorOffset, formatted } =
			await formatWithCursor(input, {
				cursorOffset,
				parser,
				plugins: [pluginJSON],
			});

		expect(formatted).not.toBe(input);
		expect(formatted[formattedCursorOffset]).toBe('|');
		expect(formattedCursorOffset).toBe(formatted.indexOf('|'));
	});

	test('respects `embeddedLanguageFormatting`', async () => {
		const embeddedInput = `\`\`\`${markdownLanguage}\n${input}\n\`\`\`\n`;

		const output = await format(embeddedInput, {
			embeddedLanguageFormatting: 'off',
			parser: 'markdown',
			plugins: [pluginJSON],
		});

		expect(output).toBe(embeddedInput);
	});

	test('respects `endOfLine`', async () => {
		const options = {
			endOfLine: 'crlf' as const,
			parser,
			plugins: [pluginJSON],
		};
		const expectedOutput = await format(input, {
			...options,
			endOfLine: 'lf',
		});

		const output = await format(input, options);

		expect(output).toBe(expectedOutput.replaceAll('\n', '\r\n'));
		await expect(format(output, options)).resolves.toBe(output);
	});

	if (parser === 'jsonc') {
		test('respects `insertPragma`', async () => {
			const input = '{"foo":[1]}\n';
			const options = {
				insertPragma: true,
				parser,
				plugins: [pluginJSON],
			};

			const output = await format(input, options);

			expect(output).toMatchInlineSnapshot(`
				"/** @format */

				{ "foo": [1] }
				"
			`);
			await expect(format(output, options)).resolves.toBe(output);
		});
	}

	if (parser !== 'json-stringify') {
		test('respects `rangeStart` and `rangeEnd`', async () => {
			const selectedInput = '{"foo":[1,2],"bar":{"baz":3}}';
			const input = `{
"outsideBefore" : [ 0 ,1 ],
"selected" :
${selectedInput},
"outsideAfter" : { "qux" : [ 4 ,5 ] }
}
`;
			const rangeStart = input.indexOf(selectedInput);
			const rangeEnd = rangeStart + selectedInput.length;
			const unchangedPrefix = input.slice(0, rangeStart);
			const unchangedSuffix = input.slice(rangeEnd);
			const options = {
				parser,
				plugins: [pluginJSON],
				rangeEnd,
				rangeStart,
			};

			const selectedOutput = await format(selectedInput, {
				parser,
				plugins: [pluginJSON],
			});
			const output = await format(input, options);

			expect(output).toBe(
				`${unchangedPrefix}${selectedOutput.trimEnd()}${unchangedSuffix}`
			);
		});
	}

	if (parser === 'jsonc') {
		test('respects `requirePragma`', async () => {
			const input = '/** @format */\n{"foo":[1]}\n';
			const unformattedInput = '{"foo":[1]}\n';
			const options = {
				parser,
				plugins: [pluginJSON],
				requirePragma: true,
			};

			const output = await format(input, options);

			expect(output).toMatchInlineSnapshot(`
				"/** @format */
				{ "foo": [1] }
				"
			`);
			await expect(format(output, options)).resolves.toBe(output);
			await expect(format(unformattedInput, options)).resolves.toBe(
				unformattedInput
			);
		});
	}

	test('respects `tabWidth`', async () => {
		const options = {
			parser,
			plugins: [pluginJSON],
			tabWidth: 4,
		};

		const output = await format(input, options);

		expect(output).toMatchSnapshot();
		await expect(format(output, options)).resolves.toBe(output);
	});

	if (parser === 'jsonc') {
		test('respects `trailingComma`', async () => {
			const options = {
				all: {
					parser,
					plugins: [pluginJSON],
					trailingComma: 'all' as const,
				},
				none: {
					parser,
					plugins: [pluginJSON],
					trailingComma: 'none' as const,
				},
			};

			const outputs = {
				all: await format(input, options.all),
				none: await format(input, options.none),
			};

			expect(outputs).toMatchSnapshot();
			await expect(format(outputs.all, options.all)).resolves.toBe(
				outputs.all
			);
			await expect(format(outputs.none, options.none)).resolves.toBe(
				outputs.none
			);
		});

		test('respects `trailingComma` in standalone mode', async () => {
			const options = {
				parser,
				plugins: [pluginJSON],
				trailingComma: 'none' as const,
			};

			const expectedOutput = await format(input, options);
			const output = await standaloneFormat(input, options);

			expect(output).toBe(expectedOutput);
		});
	}

	test('respects `useTabs`', async () => {
		const options = {
			parser,
			plugins: [pluginJSON],
			useTabs: true,
		};

		const output = await format(input, options);

		expect(output).toMatchSnapshot();
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('supports `jsonCollectionWrap`', async () => {
		const options = {
			collapse: {
				jsonCollectionWrap: 'collapse' as const,
				parser,
				plugins: [pluginJSON],
			},
			expand: {
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginJSON],
			},
			inherit: {
				jsonCollectionWrap: 'inherit' as const,
				parser,
				plugins: [pluginJSON],
			},
		};

		const outputs = {
			collapse: await format(input, options.collapse),
			expand: await format(input, options.expand),
			inherit: await format(input, options.inherit),
		};

		expect(outputs).toMatchSnapshot();
		await expect(format(outputs.collapse, options.collapse)).resolves.toBe(
			outputs.collapse
		);
		await expect(format(outputs.expand, options.expand)).resolves.toBe(
			outputs.expand
		);
		await expect(format(outputs.inherit, options.inherit)).resolves.toBe(
			outputs.inherit
		);
		await expect(format(input, { parser })).resolves.toBe(outputs.inherit);
		await expect(
			format(input, { parser, plugins: [pluginJSON] })
		).resolves.toBe(outputs.inherit);
	});

	if (parser !== 'json-stringify') {
		test('collapses collections with blank lines between entries', async () => {
			const input = `{
				"foo": [1,

					2],

				"bar": { "baz": 3,

					"qux": [-1,

						2.5] }
			}`;
			const options = {
				jsonCollectionWrap: 'collapse' as const,
				parser,
				plugins: [pluginJSON],
			};

			const output = await format(input, options);

			expect(output).toMatchInlineSnapshot(`
				"{ "foo": [1, 2], "bar": { "baz": 3, "qux": [-1, 2.5] } }
				"
			`);
			await expect(format(output, options)).resolves.toBe(output);
		});

		test('collapses collections with inline comments beside blank lines', async () => {
			const input = `{
				"foo": 1,

				/* Comment 1 */ "bar": [2,

					/* Comment 2 */ 3]
			}`;
			const options = {
				jsonCollectionWrap: 'collapse' as const,
				parser,
				plugins: [pluginJSON],
			};

			const output = await format(input, options);

			expect(output).toMatchInlineSnapshot(`
				"{ "foo": 1, /* Comment 1 */ "bar": [2, /* Comment 2 */ 3] }
				"
			`);
			await expect(format(output, options)).resolves.toBe(output);
		});

		test.each([
			[
				'exceed the print width',
				'{"foo":[100,\n\n200,\n\n3000],\n\n"bar":1}',
				{ printWidth: 20 },
			],
			[
				'contain a block comment on its own line',
				'{"foo":1,\n\n/* Comment */\n"bar":2}',
				{},
			],
			['contain a line comment', '[1,\n\n// Comment\n2]', {}],
			[
				'contain several dangling block comments',
				'{"foo":{/* Comment 1 */ /* Comment 2 */},\n\n"bar":1}',
				{},
			],
		])(
			'keeps blank lines in collections that %s',
			async (_, input, extraOptions) => {
				const options = {
					jsonCollectionWrap: 'collapse' as const,
					parser,
					plugins: [pluginJSON],
					...extraOptions,
				};

				const expectedOutput = await format(input, {
					parser,
					...extraOptions,
				});

				expect(expectedOutput).toContain('\n\n');

				const output = await format(input, options);

				expect(output).toBe(expectedOutput);
				await expect(format(output, options)).resolves.toBe(output);
			}
		);

		test.each([
			['an array', '[/* Comment */]'],
			['an object', '{/* Comment */}'],
		])(
			'keeps native layout for %s with only a comment',
			async (_, input) => {
				const options = {
					collapse: {
						jsonCollectionWrap: 'collapse' as const,
						parser,
						plugins: [pluginJSON],
					},
					expand: {
						jsonCollectionWrap: 'expand' as const,
						parser,
						plugins: [pluginJSON],
					},
					inherit: {
						jsonCollectionWrap: 'inherit' as const,
						parser,
						plugins: [pluginJSON],
					},
				};

				const expectedOutput = await format(input, { parser });

				expect(expectedOutput).toBe(`${input}\n`);

				const outputs = {
					collapse: await format(input, options.collapse),
					expand: await format(input, options.expand),
					inherit: await format(input, options.inherit),
				};

				expect(outputs).toStrictEqual({
					collapse: expectedOutput,
					expand: expectedOutput,
					inherit: expectedOutput,
				});
				await expect(
					format(outputs.collapse, options.collapse)
				).resolves.toBe(outputs.collapse);
				await expect(
					format(outputs.expand, options.expand)
				).resolves.toBe(outputs.expand);
				await expect(
					format(outputs.inherit, options.inherit)
				).resolves.toBe(outputs.inherit);
			}
		);
	}

	test('formats output from other plugins’ parser hooks', async () => {
		const testPlugin: Plugin = {
			parsers: {
				[parser]: {
					...pluginBabel.parsers[parser],
					preprocess: async () => {
						await new Promise((resolve) => setTimeout(resolve));
						return JSON.stringify({ foo: {}, bar: ['baz'] });
					},
				},
			},
		};

		const emptyPlugin: Plugin = {};

		const options = {
			jsonCollectionWrap: 'expand' as const,
			parser,
			plugins: [testPlugin, emptyPlugin, pluginJSON],
		};

		const output = await format(input, options);

		expect(output).toMatchSnapshot();
	});

	if (parser === 'json') {
		test('formats output from `prettier-plugin-sort-json`', async () => {
			const options = {
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginSortJSON, pluginJSON],
			};

			const output = await format(input, options);

			expect(output).toMatchSnapshot();
		});
	}

	test('formats newline-only files as empty', async () => {
		const input = '\n';
		const options = {
			parser,
			plugins: [pluginJSON],
		};

		const output = await format(input, options);

		expect(output).toBe('');
		await expect(format(output, options)).resolves.toBe(output);
	});

	if (parser === 'jsonc') {
		test('preserves comment-only files', async () => {
			const input = '// Comment\n';

			const output = await format(input, {
				parser,
				plugins: [pluginJSON],
			});

			expect(output).toBe(input);
		});
	}

	test('formats in standalone mode with bundled parser and printer fallbacks', async () => {
		const options = {
			parser,
			plugins: [pluginJSON],
		};

		const expectedOutput = await format(input, options);
		const output = await standaloneFormat(input, options);

		expect(output).toBe(expectedOutput);
	});

	test('formats in standalone mode with native plugins', async () => {
		const options = {
			parser,
			plugins: [pluginBabel, pluginEstree, pluginJSON],
		};

		const expectedOutput = await format(input, options);
		const output = await standaloneFormat(input, options);

		expect(output).toBe(expectedOutput);
	});

	if (parser === 'jsonc') {
		test('keeps a property after a `prettier-ignore` comment unformatted', async () => {
			const input = `{
				// prettier-ignore
				"foo": [ 1 , 2 ],
				"bar":[3]
			}`;
			const options = {
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginJSON],
			};

			const output = await format(input, options);

			expect(output).toMatchInlineSnapshot(`
				"{
				  // prettier-ignore
				  "foo": [ 1 , 2 ],
				  "bar": [
				    3,
				  ],
				}
				"
			`);
			await expect(format(output, options)).resolves.toBe(output);
		});
	}
});

test('keeps another plugin’s `estree-json` printer for unrelated parsers', async () => {
	const parserPlugin: Plugin = {
		parsers: {
			foo: { ...pluginBabel.parsers['json-stringify'] },
		},
	};
	const printerPlugin: Plugin = {
		printers: {
			'estree-json': {
				...pluginEstree.printers['estree-json'],
				print: () => 'bar',
			},
		},
	};
	const input = '{"baz":[1]}';
	const options = {
		parser: 'foo',
		plugins: [parserPlugin, printerPlugin],
	};

	const expectedOutput = await format(input, options);
	const output = await format(input, {
		...options,
		plugins: [...options.plugins, pluginJSON],
	});

	expect(expectedOutput).toBe('bar');
	expect(output).toBe(expectedOutput);
});

test.each([
	[
		'a copied printer map',
		[{ ...pluginJSON, printers: { ...pluginJSON.printers } }],
	],
	[
		'no printer map after this plugin',
		[pluginJSON, { parsers: pluginJSON.parsers }],
	],
] as const)(
	'keeps native `json-stringify` output for a wrapper with %s',
	async (_, wrapperPlugins) => {
		const printerPlugin: Plugin = {
			printers: {
				'estree-json': {
					...pluginEstree.printers['estree-json'],
					print: () => 'foo',
				},
			},
		};
		const input = '{"bar":[1]}';
		const options = {
			parser: 'json-stringify',
			plugins: [...wrapperPlugins, printerPlugin],
		};

		const expectedOutput = await format(input, {
			parser: 'json-stringify',
		});
		const output = await format(input, options);
		const standaloneOutput = await standaloneFormat(input, options);

		expect(output).toBe(expectedOutput);
		expect(standaloneOutput).toBe(expectedOutput);
	}
);

test('keeps other plugins’ definitions of unrelated ESTree options', async () => {
	const testPlugin: Plugin = {
		options: {
			semi: {
				category: 'JavaScript',
				default: false,
				description: 'Print semicolons.',
				type: 'boolean',
			},
		},
	};
	const input = 'foo()';
	const options = {
		parser: 'babel',
		plugins: [testPlugin],
	};

	const expectedOutput = await format(input, options);
	const output = await format(input, {
		...options,
		plugins: [...options.plugins, pluginJSON],
	});

	expect(expectedOutput).toBe('foo()\n');
	expect(output).toBe(expectedOutput);
});
