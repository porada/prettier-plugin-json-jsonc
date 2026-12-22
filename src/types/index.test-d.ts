import type {
	Parser,
	ParserOptions,
	Options as PrettierOptions,
} from 'prettier';
import type {
	ParserHookName,
	ParserInitializer,
	ParserName,
	ParseWithCompatibility,
	PluginWithParsers,
	ResolvedPriorParser,
} from './index.d.ts';
import { expectTypeOf, test } from 'vite-plus/test';

test('exposes valid types', () => {
	expectTypeOf<ParserHookName>().toEqualTypeOf<'parse' | 'preprocess'>();

	expectTypeOf<ParserInitializer>().toBeFunction();

	expectTypeOf<ParserName>().toEqualTypeOf<
		'json' | 'json-stringify' | 'jsonc'
	>();

	expectTypeOf<ParseWithCompatibility>().toBeFunction();

	expectTypeOf<PluginWithParsers>().toBeObject();
	expectTypeOf<PluginWithParsers>().toHaveProperty('parsers');

	expectTypeOf<ResolvedPriorParser>().toEqualTypeOf<{
		active: boolean;
		locEnd: Parser['locEnd'] | undefined;
		locStart: Parser['locStart'] | undefined;
		parser: Parser;
		plugins: ParserOptions['plugins'];
	}>();
});

test('extends Prettier’s `Options`', () => {
	expectTypeOf<PrettierOptions>()
		.toHaveProperty('jsonCollectionWrap')
		.toEqualTypeOf<'collapse' | 'expand' | 'inherit' | undefined>();
	expectTypeOf<PrettierOptions>()
		.toHaveProperty('jsonEscapeInvisibleCharacters')
		.toEqualTypeOf<boolean | undefined>();
	expectTypeOf<PrettierOptions>()
		.toHaveProperty('jsonTrimValues')
		.toEqualTypeOf<boolean | undefined>();
});
