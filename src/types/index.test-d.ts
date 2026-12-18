import type { ParserOptions, Options as PrettierOptions } from 'prettier';
import type {
	ParserDelegation,
	ParserHookName,
	ParserInitializer,
	ParserName,
	ParseWithCompatibility,
	PluginWithParsers,
	ResolvedPriorParser,
} from './index.d.ts';
import { expectTypeOf, test } from 'vite-plus/test';

test('exposes valid types', () => {
	expectTypeOf<ParserDelegation>().toEqualTypeOf<{
		hook: ParserHookName;
		parserName: ParserName;
		plugins: ParserOptions['plugins'];
		resolveNext: () => Promise<ResolvedPriorParser | undefined>;
	}>();

	expectTypeOf<ParserHookName>().toEqualTypeOf<'parse' | 'preprocess'>();

	expectTypeOf<ParserInitializer>().toBeFunction();

	expectTypeOf<ParserName>().toEqualTypeOf<
		'json' | 'json-stringify' | 'jsonc'
	>();

	expectTypeOf<ParseWithCompatibility>().toBeFunction();

	expectTypeOf<PluginWithParsers>().toBeObject();
	expectTypeOf<PluginWithParsers>().toHaveProperty('parsers');

	expectTypeOf<ResolvedPriorParser>().toBeObject();
	expectTypeOf<
		Pick<ResolvedPriorParser, 'delegation' | 'entryOptions'>
	>().toEqualTypeOf<{
		delegation: ParserDelegation;
		entryOptions: Pick<ParserOptions, 'locEnd' | 'locStart' | 'plugins'>;
	}>();
	expectTypeOf<ResolvedPriorParser>().toHaveProperty('lifecycleState');
	expectTypeOf<ResolvedPriorParser>().toHaveProperty('parser');
	expectTypeOf<ResolvedPriorParser>().toHaveProperty('plugins');
	expectTypeOf<ResolvedPriorParser['shouldSkip']>().toBeFunction();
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
