import type { Parser, Plugin, Printer, SupportOption } from 'prettier';
import type { PluginOptions } from './index.ts';
import { format, formatWithCursor } from 'prettier';
import * as pluginSortJSON from 'prettier-plugin-sort-json';
import * as pluginAcorn from 'prettier/plugins/acorn';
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
	expect(pluginJSON.options).toHaveProperty('jsonEscapeInvisibleCharacters');
	expect(pluginJSON.options).toHaveProperty('jsonTrimValues');
	expect(pluginJSON.options).toHaveProperty('objectWrap');
	expect(pluginJSON.options).toHaveProperty('trailingComma');
	expect(pluginJSON.parsers).toHaveProperty('json');
	expect(pluginJSON.parsers).toHaveProperty('json-stringify');
	expect(pluginJSON.parsers).toHaveProperty('jsonc');
	expect(pluginJSON.printers).not.toHaveProperty('estree');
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
	expectTypeOf(
		pluginJSON.options.jsonEscapeInvisibleCharacters
	).toExtend<SupportOption>();
	expectTypeOf(pluginJSON.options.jsonTrimValues).toExtend<SupportOption>();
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

	const wrap = pluginJSON.options.jsonCollectionWrap;

	expectTypeOf(wrap.default).toEqualTypeOf<'inherit'>();
	expectTypeOf(wrap.choices)
		.items.toHaveProperty('value')
		.toEqualTypeOf<NonNullable<PluginOptions['jsonCollectionWrap']>>();

	expectTypeOf<PluginOptions>().toEqualTypeOf<{
		jsonCollectionWrap?: 'collapse' | 'expand' | 'inherit' | undefined;
		jsonEscapeInvisibleCharacters?: boolean | undefined;
		jsonTrimValues?: boolean | undefined;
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
	['JSON', 'json', TEST_JSONC],
	['JSON.stringify', 'json-stringify', TEST_JSON],
	['JSONC', 'jsonc', TEST_JSONC],
] as const;

describe.each(TESTS)('%s', (_, parser, input) => {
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

	if (parser === 'json') {
		test('matches Prettier’s number normalization', async () => {
			const input = '{"foo":1.230}';
			const options = {
				parser,
				plugins: [pluginJSON],
			};
			const expectedOutput = await format(input, {
				...options,
				plugins: [],
			});

			const output = await format(input, options);

			expect(output).toBe(expectedOutput);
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
		const input = '{"before":[1],"target":" foo\u200Bba|r ","after":[2]}\n';
		const options = {
			cursorOffset: input.indexOf('|'),
			parser,
			plugins: [pluginJSON],
		};

		const { cursorOffset, formatted } = await formatWithCursor(
			input.replace('|', ''),
			options
		);

		expect(formatted).toContain('"foo\\u200bbar"');
		expect(cursorOffset).toBe(formatted.indexOf('bar') + 2);
	});

	if (parser === 'json-stringify') {
		test('matches Prettier’s cursor position before an array element', async () => {
			const input = '[1]';
			const options = { cursorOffset: 1, parser };
			const expectedOutput = await formatWithCursor(input, options);

			await expect(
				formatWithCursor(input, { ...options, plugins: [pluginJSON] })
			).resolves.toStrictEqual(expectedOutput);
		});
	}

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
			const expectedOutput = await format(input, {
				...options,
				plugins: [],
			});

			const output = await format(input, options);

			expect(output).toBe(expectedOutput);
			await expect(format(output, options)).resolves.toBe(output);
		});
	}

	if (parser !== 'json-stringify') {
		test('respects `rangeStart` and `rangeEnd`', async () => {
			const selectedInput = '{"foo":[1,2],"bar":{"baz":" qux\u00A0 "}}';
			const input = `{
"outsideBefore" : [ " foo " ,1 ],
"selected" :
${selectedInput},
"outsideAfter" : { "qux" : [ "bar\u200B" ,5 ] }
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

			expect(selectedOutput).toContain('"qux\\u00a0"');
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
			const expectedOutput = await format(input, {
				...options,
				plugins: [],
			});

			const output = await format(input, options);

			expect(output).toBe(expectedOutput);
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
		const expectedOutput = await format(input, { ...options, plugins: [] });

		const output = await format(input, options);

		expect(output).toBe(expectedOutput);
		await expect(format(output, options)).resolves.toBe(output);
	});

	if (parser === 'jsonc') {
		test.each(['all', 'none'] as const)(
			'respects `trailingComma` set to `%s`',
			async (trailingComma) => {
				const options = {
					parser,
					plugins: [pluginJSON],
					trailingComma,
				};
				const expectedOutput = await format(input, {
					...options,
					plugins: [],
				});

				const output = await format(input, options);

				expect(output).toBe(expectedOutput);
				await expect(format(output, options)).resolves.toBe(output);
			}
		);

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
		const expectedOutput = await format(input, { ...options, plugins: [] });

		const output = await format(input, options);

		expect(output).toBe(expectedOutput);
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

	test('supports `jsonEscapeInvisibleCharacters`', async () => {
		const input = '{"foo\u200B":" bar\u00A0baz "}';
		const options = { parser, plugins: [pluginJSON] };
		const disabled = { ...options, jsonEscapeInvisibleCharacters: false };
		const expectedOutput = await format('{"foo\\u200b":"bar\\u00a0baz"}', {
			parser,
		});
		const expectedDisabled = await format('{"foo\u200B":"bar\u00A0baz"}', {
			parser,
		});

		const output = await format(input, options);
		const outputDisabled = await format(input, disabled);

		expect(output).toBe(expectedOutput);
		await expect(format(output, options)).resolves.toBe(output);
		expect(outputDisabled).toBe(expectedDisabled);
		await expect(format(outputDisabled, disabled)).resolves.toBe(
			outputDisabled
		);
	});

	test('supports `jsonTrimValues`', async () => {
		const input =
			'{" foo ":["  bar  baz  "," qux\u200B "," quux","corge "]}';
		const options = { parser, plugins: [pluginJSON] };
		const disabled = { ...options, jsonTrimValues: false };
		const expectedOutput = await format(
			'{" foo ":["bar  baz","qux\\u200b","quux","corge"]}',
			{ parser }
		);
		const expectedDisabled = await format(
			'{" foo ":["  bar  baz  "," qux\\u200b "," quux","corge "]}',
			{ parser }
		);

		const output = await format(input, options);
		const outputDisabled = await format(input, disabled);

		expect(output).toBe(expectedOutput);
		await expect(format(output, options)).resolves.toBe(output);
		expect(outputDisabled).toBe(expectedDisabled);
		await expect(format(outputDisabled, disabled)).resolves.toBe(
			outputDisabled
		);
	});

	test('trims literal spaces around escaped spaces in template literals', async () => {
		const input = '` \\u0020foo\u200B\\u0020 `';
		const options = { parser, plugins: [pluginJSON] };
		const output = await format(input, options);

		expect(output).toBe(
			parser === 'json-stringify'
				? '"\\u0020foo\\u200b\\u0020"\n'
				: '`\\u0020foo\\u200b\\u0020`\n'
		);
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('preserves interior spaces on both sides of a line continuation', async () => {
		const input = '" foo  \\\nx  bar  "';
		const options = { parser, plugins: [pluginJSON] };
		const output = await format(input, options);

		expect(output).toBe('"foo  \\\nx  bar"\n');
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('keeps line continuations inside trimmed object values', async () => {
		const input = '{"foo":" bar\\\nbaz "}';
		const options = { parser, plugins: [pluginJSON] };
		const output = await format(input, options);

		expect(output).toBe(await format('{"foo":"bar\\\nbaz"}', { parser }));
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('matches Prettier when both string options are disabled', async () => {
		const input = '{" foo\u00A0 ":" bar\u200B "}\n';
		const options = {
			jsonEscapeInvisibleCharacters: false,
			jsonTrimValues: false,
			parser,
			plugins: [pluginJSON],
		};
		const expectedOutput = await format(input, { parser });
		const output = await format(input, options);

		expect(output).toBe(expectedOutput);
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('escapes invisible characters in template literals on the first pass', async () => {
		const input = '`foo\nbar\u200Bbaz`';
		const options = { parser, plugins: [pluginJSON] };
		const output = await format(input, options);

		expect(output).toBe(
			parser === 'json-stringify'
				? '"foo\\nbar\\u200bbaz"\n'
				: '`foo\\nbar\\u200bbaz`\n'
		);
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('escapes invisible characters in unquoted keys on the first pass', async () => {
		const input = '{foo\u3164: 1, bar: 2}';
		const options = { parser, plugins: [pluginJSON] };
		const plain = await format(input, { parser });
		const expectedOutput = await format('{"foo\\u3164": 1, "bar": 2}', {
			parser,
		});
		const output = await format(input, options);

		expect(output).toBe(expectedOutput);
		await expect(format(output, options)).resolves.toBe(output);

		const disabled = { ...options, jsonEscapeInvisibleCharacters: false };
		const unescaped = await format(input, disabled);

		expect(unescaped).toBe(plain);
		await expect(format(unescaped, disabled)).resolves.toBe(unescaped);
	});

	if (parser !== 'json-stringify') {
		test('preserves comments around an unquoted key when escaping it', async () => {
			const input = '{/* Comment 1 */ foo\u3164 /* Comment 2 */ : 1}';
			const options = { parser, plugins: [pluginJSON] };
			const output = await format(input, options);

			expect(output).toBe(
				'{ /* Comment 1 */ "foo\\u3164" /* Comment 2 */: 1 }\n'
			);
			await expect(format(output, options)).resolves.toBe(output);
		});
	}

	test('trims and escapes a root string in Node and standalone with only this plugin', async () => {
		const input = '" foo\u2009bar "';
		const options = { parser, plugins: [pluginJSON] };
		const output = await format(input, options);

		expect(output).toBe('"foo\\u2009bar"\n');
		await expect(format(output, options)).resolves.toBe(output);
		await expect(standaloneFormat(input, options)).resolves.toBe(output);
	});

	if (parser === 'json-stringify') {
		test('trims values when selecting a key formats the entire object', async () => {
			const input = '{" foo ":" foo ","foo":2}';
			const options = {
				parser,
				plugins: [pluginJSON],
				rangeStart: 1,
				rangeEnd: 8,
			};

			await expect(format(input, options)).resolves.toBe(
				'{\n  " foo ": "foo",\n  "foo": 2\n}'
			);
		});
	} else {
		test('trims values selected after a hole in an array', async () => {
			const input = '[,1," foo "]';
			const options = {
				parser,
				plugins: [pluginJSON],
				rangeStart: 4,
				rangeEnd: 11,
			};

			await expect(format(input, options)).resolves.toBe('[,1,"foo"]');
		});

		test('trims values when selecting an unquoted key formats the entire object', async () => {
			const input = '{foo:" bar "}';
			const options = {
				parser,
				plugins: [pluginJSON],
				rangeStart: 1,
				rangeEnd: 4,
			};

			await expect(format(input, options)).resolves.toBe(
				'{ "foo": "bar" }'
			);
		});

		test('preserves spaces in a key selected from the start of brace-free input', async () => {
			const input = ' " foo ": 1 ';
			const native = pluginBabel.parsers[parser];
			const prior: Parser = {
				...native,
				parse(text, options) {
					// Replace the outer spaces with braces to preserve offsets.
					return native.parse(
						text === input ? `{${text.trim()}}` : text,
						options
					);
				},
			};
			const options = {
				parser,
				plugins: [{ parsers: { [parser]: prior } }, pluginJSON],
				rangeStart: 0,
				rangeEnd: 8,
			};

			await expect(format(input, options)).resolves.toBe(input);
		});

		test.each([
			{
				shape: 'bare array',
				input: '[{" foo ":" foo "}]',
				output: '[{" foo ":"foo"}]',
			},
			{
				shape: 'bare object',
				input: '{" foo ":" foo ","foo":2}',
				output: '{" foo ":"foo","foo":2}',
			},
			{
				shape: 'wrapped object',
				input: '{" foo ":" foo ","foo":2}',
				output: '{" foo ":"foo","foo":2}',
			},
		])(
			'preserves selected keys and trims selected values in a $shape',
			async ({ input, output, shape }) => {
				const native = pluginBabel.parsers[parser];
				const bare: Parser = {
					...native,
					async parse(text, options) {
						const root = await native.parse(text, options);

						// A bare expression can use `node` for metadata.
						return {
							...root.node,
							node: {
								type: 'NumericLiteral',
								value: 1,
							},
						};
					},
				};
				const prior =
					shape === 'wrapped object'
						? pluginBabel.parsers.__js_expression
						: bare;
				const start = input.indexOf('" foo "');
				const key = {
					parser,
					plugins: [{ parsers: { [parser]: prior } }, pluginJSON],
					rangeStart: start,
					rangeEnd: start + 7,
				};
				const value = {
					...key,
					rangeStart: start + 8,
					rangeEnd: start + 15,
				};
				const selectedKey = await format(input, key);
				const selectedValue = await format(input, value);

				expect(selectedKey).toBe(input);
				expect(selectedValue).toBe(output);
				await expect(standaloneFormat(input, key)).resolves.toBe(
					selectedKey
				);
				await expect(standaloneFormat(input, value)).resolves.toBe(
					selectedValue
				);
			}
		);

		test('preserves a string literal when the printer wraps it in parentheses', async () => {
			const native = pluginAcorn.parsers.acorn;
			const prior: Parser = {
				...native,
				async parse(text, options) {
					const program = await native.parse(text, options);
					delete program.body[0].directive;
					return program;
				},
			};
			const input = '"foo"';
			const earlier = { parsers: { [parser]: prior } };
			const options = { parser, plugins: [earlier, pluginJSON] };
			const expectedOutput = await format(input, {
				parser,
				plugins: [earlier],
			});
			const output = await format(input, options);

			expect(expectedOutput).toBe('("foo");\n');
			expect(output).toBe(expectedOutput);
			await expect(format(output, options)).resolves.toBe(output);
		});

		test('uses the printer’s key bounds when a parser excludes the quotes', async () => {
			const native = pluginBabel.parsers[parser];
			const prior: Plugin = {
				parsers: {
					[parser]: {
						...native,
						locStart: (node: { type: string }) =>
							native.locStart(node) +
							Number(node.type === 'StringLiteral'),
						locEnd: (node: { type: string }) =>
							native.locEnd(node) -
							Number(node.type === 'StringLiteral'),
					},
				},
			};
			const input = '{" foo ":" foo ","foo":2}';
			const options = {
				parser,
				plugins: [prior, pluginJSON],
				rangeStart: 1,
				rangeEnd: 8,
			};

			await expect(format(input, options)).resolves.toBe(input);
		});

		test('preserves selected keys and trims selected values with identical text', async () => {
			const input = '{" foo ":" foo ","foo":2}';
			const key = {
				parser,
				plugins: [pluginJSON],
				rangeStart: 1,
				rangeEnd: 8,
			};
			const value = { ...key, rangeStart: 9, rangeEnd: 16 };

			await expect(format(input, key)).resolves.toBe(input);
			await expect(standaloneFormat(input, key)).resolves.toBe(input);
			await expect(format(input, value)).resolves.toBe(
				'{" foo ":"foo","foo":2}'
			);
		});

		test.each([
			{
				input: '{"foo":[{ " bar " /* Comment */ : " baz " }]}',
				rangeStart: 12,
				rangeEnd: 13,
				selection: 'part of a nested key',
			},
			{
				input: '{  " foo "  : 1}',
				rangeStart: 1,
				rangeEnd: 12,
				selection: 'a key with surrounding whitespace',
			},
			{
				input: '{" foo ":1}',
				rangeStart: 2,
				rangeEnd: 3,
				selection: 'only spaces in a key',
			},
		])(
			'preserves keys when selecting $selection',
			async ({ input, rangeEnd, rangeStart }) => {
				const options = {
					parser,
					plugins: [pluginJSON],
					rangeStart,
					rangeEnd,
				};

				await expect(format(input, options)).resolves.toBe(input);
			}
		);

		test.each([
			['string', '" foo\u200B "', 'foo', 'bar', '"bar\\u200b"'],
			['number', '1', '1', '2', '2'],
		])(
			'formats a %s supplied as an ESTree `Literal` by an earlier parser',
			async (_, input, from, to, expected) => {
				const priorParser: Parser = {
					...pluginBabel.parsers[parser],
					parse(text) {
						const raw = text.trim().replace(from, to);

						return {
							type: 'JsonRoot',
							range: [0, raw.length],
							node: {
								type: 'Literal',
								start: 0,
								end: raw.length,
								raw,
								value: JSON.parse(raw),
							},
						};
					},
				};
				const priorPlugin = { parsers: { [parser]: priorParser } };
				const options = { parser, plugins: [priorPlugin, pluginJSON] };
				const output = await format(input, options);

				expect(output).toBe(`${expected}\n`);
				await expect(format(output, options)).resolves.toBe(output);
			}
		);

		test('expands arrays the same way in Node and standalone with only this plugin', async () => {
			const options = {
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginJSON],
			};

			const expectedOutput = await format('[1,2]', options);
			const output = await standaloneFormat('[1,2]', options);

			expect(output).toBe(expectedOutput);
		});

		test('keeps the cursor on the same character when expanding an array', async () => {
			const input = '["foo|bar"]';
			const options = {
				cursorOffset: input.indexOf('|'),
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginJSON],
				trailingComma: 'none' as const,
			};

			const { cursorOffset, formatted } = await formatWithCursor(
				input.replace('|', ''),
				options
			);

			expect(formatted).toBe('[\n  "foobar"\n]\n');
			expect(cursorOffset).toBe(formatted.indexOf('foobar') + 3);
		});

		test('expands only the array in the selected range', async () => {
			const input = '{"foo":[1,2],"bar":[3,4]}';
			const options = {
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginJSON],
				rangeEnd: input.indexOf(']') + 1,
				rangeStart: input.indexOf('['),
				trailingComma: 'none' as const,
			};

			const output = await format(input, options);

			expect(output).toBe('{"foo":[\n  1,\n  2\n],"bar":[3,4]}');
		});

		test('preserves embedded HTML wrapping when expanding arrays', async () => {
			const input =
				'[/* HTML */ `<p>foo bar baz qux quux corge grault garply waldo fred</p>`]';
			const options = {
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginJSON],
				printWidth: 32,
			};
			const expectedOutput = await format(input, {
				parser,
				printWidth: options.printWidth,
			});
			const output = await format(input, options);

			expect(output).toBe(expectedOutput);
			await expect(format(output, options)).resolves.toBe(output);
		});

		test('expands an array of holes with a dangling block comment', async () => {
			const options = {
				jsonCollectionWrap: 'expand' as const,
				parser,
				plugins: [pluginJSON],
			};
			const output = await format('[,/* Comment */]', options);

			expect(output).toBe('[\n  ,/* Comment */\n]\n');
			await expect(format(output, options)).resolves.toBe(output);
		});

		test('keeps the closing bracket after a dangling line comment', async () => {
			const input = '{"foo":[,// Comment\n],"bar":1}';
			const options = {
				jsonCollectionWrap: 'collapse' as const,
				parser,
				plugins: [pluginJSON],
			};
			const expectedOutput = await format(input, { parser });
			const output = await format(input, options);

			expect(output).toBe(expectedOutput);
			await expect(format(output, options)).resolves.toBe(output);
		});

		test('preserves dangling ESTree line comments from an earlier parser', async () => {
			const input = '[,// Comment\n]';
			const native = pluginBabel.parsers[parser];
			const priorParser: Parser = {
				...native,
				async parse(text, options) {
					const root = await native.parse(text, options);
					root.comments[0].type = 'Line';
					return root;
				},
			};
			const prior = { parsers: { [parser]: priorParser } };
			const options = {
				jsonCollectionWrap: 'collapse' as const,
				parser,
				plugins: [prior, pluginJSON],
			};
			const expectedOutput = await format(input, {
				parser,
				plugins: [prior],
			});
			const output = await format(input, options);

			expect(output).toBe(expectedOutput);
			await expect(format(output, options)).resolves.toBe(output);
		});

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

		test.each([
			[
				'before',
				'// Comment\n[[1,2],[3,4]]',
				'// Comment\n[[1, 2], [3, 4]]\n',
			],
			[
				'after',
				'[[1,2],[3,4]] // Comment',
				'[[1, 2], [3, 4]] // Comment\n',
			],
		])(
			'collapses a nested array with a line comment %s it',
			async (_, input, expectedOutput) => {
				const options = {
					jsonCollectionWrap: 'collapse' as const,
					parser,
					plugins: [pluginJSON],
				};
				const output = await format(input, options);

				expect(output).toBe(expectedOutput);
				await expect(format(output, options)).resolves.toBe(output);
			}
		);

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
			['an array', 'collapse', '[/* Comment */]'],
			['an array', 'expand', '[/* Comment */]'],
			['an array', 'inherit', '[/* Comment */]'],
			['an object', 'collapse', '{/* Comment */}'],
			['an object', 'expand', '{/* Comment */}'],
			['an object', 'inherit', '{/* Comment */}'],
		] as const)(
			'keeps Prettier’s layout for %s containing only a comment (`%s` mode)',
			async (_, jsonCollectionWrap, input) => {
				const options = {
					jsonCollectionWrap,
					parser,
					plugins: [pluginJSON],
				};

				const expectedOutput = await format(input, { parser });
				const output = await format(input, options);

				expect(output).toBe(expectedOutput);
				await expect(format(output, options)).resolves.toBe(output);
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
			await expect(format(output, options)).resolves.toBe(output);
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
		test('uses the empty string returned by an earlier preprocessor', async () => {
			const input = '// Comment\n';
			const prior: Plugin = {
				parsers: {
					jsonc: {
						...pluginBabel.parsers.jsonc,
						preprocess: () => '',
					},
				},
			};
			const expectedOutput = await format(input, {
				parser,
				plugins: [prior],
			});

			await expect(
				format(input, { parser, plugins: [prior, pluginJSON] })
			).resolves.toBe(expectedOutput);
		});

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
		const input = '{"foo": " bar "}';
		const options = {
			parser,
			plugins: [pluginBabel, pluginEstree, pluginJSON],
		};

		const expectedOutput = await format(input, options);
		const output = await standaloneFormat(input, options);

		expect(output).toBe(expectedOutput);
		expect(output).toContain('"bar"');
	});

	if (parser === 'jsonc') {
		test('leaves invisible characters in comments and ignored strings intact', async () => {
			const input =
				'[\n// prettier-ignore\n" foo\u200B ",\n/* \u00A0 */ " bar\u200B "\n]';
			const options = { parser, plugins: [pluginJSON] };
			const expectedOutput = await format(input, { parser });
			const output = await format(input, options);

			expect(output).toBe(
				expectedOutput.replace('" bar\u200B "', '"bar\\u200b"')
			);
			await expect(format(output, options)).resolves.toBe(output);
		});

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

describe.each([
	['JSON', 'json', TEST_JSON],
	['JSON with comments', 'json', TEST_JSONC],
	['JSONC', 'jsonc', TEST_JSONC],
] as const)('Markdown with %s', (_, language, input) => {
	const embeddedInput = `\`\`\`${language}\n${input}\n\`\`\`\n`;

	test('expands non-empty arrays and objects in fenced code', async () => {
		const options = {
			jsonCollectionWrap: 'expand' as const,
			parser: 'markdown',
			plugins: [pluginJSON],
		};

		const output = await format(embeddedInput, options);

		expect(output).toMatchSnapshot();
		await expect(format(output, options)).resolves.toBe(output);
	});

	test('respects `embeddedLanguageFormatting`', async () => {
		const output = await format(embeddedInput, {
			embeddedLanguageFormatting: 'off',
			parser: 'markdown',
			plugins: [pluginJSON],
		});

		expect(output).toBe(embeddedInput);
	});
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

test.each(['before', 'after'])(
	'keeps native `json-stringify` output with a custom printer %s this plugin',
	async (order) => {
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
			plugins:
				order === 'before'
					? [printerPlugin, pluginJSON]
					: [pluginJSON, printerPlugin],
		};

		const expectedOutput = await format(input, {
			parser: 'json-stringify',
		});
		const output = await format(input, options);
		const standaloneOutput = await standaloneFormat(input, options);

		expect(output).toBe(expectedOutput);
		expect(standaloneOutput).toBe(output);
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
