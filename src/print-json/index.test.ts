import type { Plugin } from 'prettier';
import { format } from 'prettier';
import { parsers as babelParsers } from 'prettier/plugins/babel';
import { printers as estreePrinters } from 'prettier/plugins/estree';
import { expect, test } from 'vite-plus/test';
import { options as pluginOptions } from '../index.ts';
import printJSON from './index.ts';

const AST_FORMAT = 'estree-json-test';

const plugin: Plugin = {
	options: pluginOptions,
	parsers: {
		json: {
			...babelParsers.json,
			astFormat: AST_FORMAT,
		},
		jsonc: {
			...babelParsers.jsonc,
			astFormat: AST_FORMAT,
		},
	},
	printers: {
		[AST_FORMAT]: {
			...estreePrinters.estree,
			print: printJSON,
		},
	},
};

test('keeps Prettier’s layout when `jsonCollectionWrap` is absent', async () => {
	const input = '{\n"foo":[1,2]}';
	const { parsers, printers } = plugin;
	const expectedOutput = await format(input, { parser: 'json' });
	const output = await format(input, {
		parser: 'json',
		plugins: [{ parsers, printers }],
	});

	expect(output).toBe(expectedOutput);
});

test('expands non-empty arrays and objects', async () => {
	const output = await format(
		'{"foo":[1,2],"bar":/* Comment */{"baz":[3]},"qux":[],"quux":{}}',
		{
			jsonCollectionWrap: 'expand',
			parser: 'json',
			plugins: [plugin],
		}
	);

	expect(output).toMatchInlineSnapshot(`
		"{
		  "foo": [
		    1,
		    2
		  ],
		  "bar": /* Comment */ {
		    "baz": [
		      3
		    ]
		  },
		  "qux": [],
		  "quux": {}
		}
		"
	`);
});

test.each([
	['an array', '{"foo":[/* Comment */]}'],
	['a nested object', '{"foo":[{/* Comment */}]}'],
	['an object', '{"foo":{/* Comment */}}'],
])(
	'keeps Prettier’s layout for %s containing only a comment',
	async (_, input) => {
		// At this width, both printers wrap the outer collections, but the
		// collection containing the comment still fits on one line.
		const options = { parser: 'jsonc', printWidth: 25 };

		const expectedOutput = await format(input, options);
		const output = await format(input, {
			...options,
			jsonCollectionWrap: 'expand',
			plugins: [plugin],
		});

		expect(output).toBe(expectedOutput);
	}
);

test('keeps truly empty arrays and objects compact', async () => {
	const output = await format('{"foo":[],"bar":{}}', {
		jsonCollectionWrap: 'expand',
		parser: 'jsonc',
		plugins: [plugin],
	});

	expect(output).toMatchInlineSnapshot(`
		"{
		  "foo": [],
		  "bar": {},
		}
		"
	`);
});

test('escapes control characters with their shortest JSON escapes', async () => {
	const input = '"foo\u0000\b\t\f\u001F\u007F\u0085bar"';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('"foo\\u0000\\b\\t\\f\\u001f\\u007f\\u0085bar"\n');
	await expect(format(output, options)).resolves.toBe(output);
});

test('escapes separators and invisible formatting characters without changing data', async () => {
	const input = '"foo\u00AD\u200B\u2028\u2029\u202E\u2060\u2063\uFEFFbar"';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe(
		'"foo\\u00ad\\u200b\\u2028\\u2029\\u202e\\u2060\\u2063\\ufeffbar"\n'
	);
	await expect(format(output, options)).resolves.toBe(output);
	expect(JSON.parse(output)).toBe(JSON.parse(input));
});

test('escapes invisible controls in both the BMP and supplementary planes', async () => {
	const input = '"foo\u206A\u206F\u{E0001}\u{E007F}bar"';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('"foo\\u206a\\u206f\\udb40\\udc01\\udb40\\udc7fbar"\n');
	await expect(format(output, options)).resolves.toBe(output);
	expect(JSON.parse(output)).toBe(JSON.parse(input));
});

test('distinguishes identity escapes from backslashes and line continuations', async () => {
	const input = '"foo\\\u00A0bar\\\u200Bbaz\\\\\u200B\\\u2028qux\\\u2029"';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe(
		'"foo\\u00a0bar\\u200bbaz\\\\\\u200b\\\u2028qux\\\u2029"\n'
	);
	await expect(format(output, options)).resolves.toBe(output);
});

test('escapes Hangul fillers in keys and values', async () => {
	const input = '{"foo\u3164":"bar\uFFA0"}';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('{ "foo\\u3164": "bar\\uffa0" }\n');
	await expect(format(output, options)).resolves.toBe(output);
	expect(JSON.parse(output)).toStrictEqual(JSON.parse(input));
});

test('preserves visible Arabic signs and flag emoji', async () => {
	const input =
		'"\u0600\u06DD \u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}"\n';

	await expect(
		format(input, { parser: 'json', plugins: [plugin] })
	).resolves.toBe(input);
});

test('preserves subdivision flag tags with a numeric region prefix', async () => {
	const input = '"\u{1F3F4}\u{E0034}\u{E0031}\u{E0039}\u{E0061}\u{E007F}"\n';

	await expect(
		format(input, { parser: 'json', plugins: [plugin] })
	).resolves.toBe(input);
});

test('preserves numeric flag tags and four-character subdivision suffixes', async () => {
	const region = '"\u{1F3F4}\u{E0034}\u{E0031}\u{E0039}\u{E007F}"\n';
	const subdivision =
		'"\u{1F3F4}\u{E0067}\u{E0062}\u{E0061}\u{E0062}\u{E0063}\u{E0064}\u{E007F}"\n';
	const options = { parser: 'json', plugins: [plugin] };

	await expect(format(region, options)).resolves.toBe(region);
	await expect(format(subdivision, options)).resolves.toBe(subdivision);
});

test.each([
	{
		condition: 'a five-character suffix',
		input: '"\u{1F3F4}\u{E0067}\u{E0062}\u{E0061}\u{E0062}\u{E0063}\u{E0064}\u{E0065}\u{E007F}"',
		output: '"\u{1F3F4}\\udb40\\udc67\\udb40\\udc62\\udb40\\udc61\\udb40\\udc62\\udb40\\udc63\\udb40\\udc64\\udb40\\udc65\\udb40\\udc7f"\n',
	},
	{
		condition: 'a missing subdivision',
		input: '"\u{1F3F4}\u{E0067}\u{E0062}\u{E007F}"',
		output: '"\u{1F3F4}\\udb40\\udc67\\udb40\\udc62\\udb40\\udc7f"\n',
	},
	{
		condition: 'a two-digit region',
		input: '"\u{1F3F4}\u{E0034}\u{E0031}\u{E007F}"',
		output: '"\u{1F3F4}\\udb40\\udc34\\udb40\\udc31\\udb40\\udc7f"\n',
	},
])(
	'escapes flag tags with $condition',
	async ({ input, output: expectedOutput }) => {
		const options = { parser: 'json', plugins: [plugin] };
		const output = await format(input, options);

		expect(output).toBe(expectedOutput);
		await expect(format(output, options)).resolves.toBe(output);
		expect(JSON.parse(output)).toBe(JSON.parse(input));
	}
);

test('escapes stray tags after a black flag', async () => {
	const input = '"\u{1F3F4}\u{E0020}\u{E007F}"';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('"\u{1F3F4}\\udb40\\udc20\\udb40\\udc7f"\n');
	await expect(format(output, options)).resolves.toBe(output);
	expect(JSON.parse(output)).toBe(JSON.parse(input));
});

test('escapes the combining grapheme joiner and Khmer inherent vowels', async () => {
	const input = '{"foo\u034F":"bar\u17B4\u17B5"}';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('{ "foo\\u034f": "bar\\u17b4\\u17b5" }\n');
	await expect(format(output, options)).resolves.toBe(output);
	expect(JSON.parse(output)).toStrictEqual(JSON.parse(input));
});

test('preserves joiners, non-joiners, variation selectors, and combining accents', async () => {
	const input =
		'"👩\u200D💻 \u200C ❤\uFE0F \u1820\u180B 葛\u{E0100} e\u0301"\n';

	await expect(
		format(input, { parser: 'json', plugins: [plugin] })
	).resolves.toBe(input);
});

test.each([
	['escaped newlines', '" \\nfoo\\n "', '"\\nfoo\\n"'],
	['escaped spaces', '" \\u0020bar\\u0020 "', '"\\u0020bar\\u0020"'],
	['an escaped backslash before text', '" \\\\u200B "', '"\\\\u200B"'],
	['a trailing escaped backslash', '" baz\\\\  "', '"baz\\\\"'],
])('trims literal spaces around %s', async (_, input, expected) => {
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe(`${expected}\n`);
	await expect(format(output, options)).resolves.toBe(output);
});

test('trims spaces beside `U+2028` and `U+2029` line continuations', async () => {
	const input = '"\\\u2028  foo  \\\u2029"';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('"\\\u2028foo\\\u2029"\n');
	await expect(format(output, options)).resolves.toBe(output);
});

test('preserves line continuations beside literal and escaped spaces', async () => {
	const input = '"  \\\n foo\\u0020\\\n"';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('"\\\nfoo\\u0020\\\n"\n');
	await expect(format(output, options)).resolves.toBe(output);
});

test.each([
	['no characters', '""', '""'],
	['one space', '" "', '" "'],
	['several spaces', '"   "', '"   "'],
	['an escaped tab', '" \\t "', '" \\t "'],
	['an escaped space', '" \\u0020 "', '" \\u0020 "'],
	['a non-breaking space', '" \u00A0 "', '" \\u00a0 "'],
	['a next line character', '" \u0085 "', '" \\u0085 "'],
	['a byte order mark', '" \uFEFF "', '" \\ufeff "'],
])('preserves whitespace-only strings with %s', async (_, input, expected) => {
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe(`${expected}\n`);
	await expect(format(output, options)).resolves.toBe(output);
	expect(JSON.parse(output)).toStrictEqual(JSON.parse(input));
});

test('trims spaces around `U+200B` but preserves them around `U+FEFF`', async () => {
	const input = '[" \u200B ", " \uFEFF "]';
	const options = { parser: 'json', plugins: [plugin] };
	const output = await format(input, options);

	expect(output).toBe('["\\u200b", " \\ufeff "]\n');
	await expect(format(output, options)).resolves.toBe(output);
	expect(JSON.parse(output)).toStrictEqual(['\u200B', ' \uFEFF ']);
});

test('uses the width after trimming and escaping to decide whether an array fits', async () => {
	const options = {
		jsonCollectionWrap: 'collapse' as const,
		parser: 'json',
		plugins: [plugin],
		printWidth: 14,
	};

	await expect(format('[" foo  "," bar "]', options)).resolves.toBe(
		'["foo", "bar"]\n'
	);
	await expect(format('["foo\u200B","bar"]', options)).resolves.toBe(
		'[\n  "foo\\u200b",\n  "bar"\n]\n'
	);
});

test('collapses arrays and objects that fit on one line', async () => {
	const output = await format(
		'{\n"foo":[{"bar":1,"baz":2},{"qux":3,"quux":4}],\n"corge":{\n"grault":5\n}\n}',
		{
			jsonCollectionWrap: 'collapse',
			parser: 'json',
			plugins: [plugin],
		}
	);

	expect(output).toMatchInlineSnapshot(`
		"{
		  "foo": [{ "bar": 1, "baz": 2 }, { "qux": 3, "quux": 4 }],
		  "corge": { "grault": 5 }
		}
		"
	`);
});
