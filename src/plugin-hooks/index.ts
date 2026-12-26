import type { Parser, ParserOptions } from 'prettier';
import type {
	ParserHookName,
	ParserName,
	ParseWithCompatibility,
	PluginWithParsers,
	ResolvedPriorParser,
} from '../types/index.ts';

/**
 * Creates a resolver for the nearest earlier parser. Both hooks share the
 * result or error of a lazy initializer.
 */
export function createPriorParserResolver(
	name: ParserName,
	expectedAstFormat: string,
	currentParser: Parser
): (options: ParserOptions) => Promise<ResolvedPriorParser | undefined> {
	const cache = new WeakMap<
		ParserOptions,
		Promise<ResolvedPriorParser | undefined>
	>();

	async function findPriorParser(
		options: ParserOptions
	): Promise<ResolvedPriorParser | undefined> {
		const { plugins } = options;
		let delegatedPlugins = plugins;

		for (let index = plugins.length - 1; index >= 0; index -= 1) {
			const parsers = (
				plugins[index] as Partial<PluginWithParsers> | undefined
			)?.parsers;

			if (!parsers || !Object.hasOwn(parsers, name)) {
				continue;
			}

			const entry = parsers[name];

			if (!entry) {
				continue;
			}

			const parser = typeof entry === 'function' ? await entry() : entry;

			if (parser === currentParser) {
				const currentPlugin = plugins[index];
				delegatedPlugins = plugins.filter(
					(plugin) => plugin !== currentPlugin
				);
				continue;
			}

			assertCompatibleParser(
				name,
				parser,
				expectedAstFormat,
				currentParser
			);

			// Prettier copies location overrides when it reparses a range.
			return {
				active: false,
				locEnd:
					options.locEnd === currentParser.locEnd
						? undefined
						: options.locEnd,
				locStart:
					options.locStart === currentParser.locStart
						? undefined
						: options.locStart,
				parser,
				plugins: delegatedPlugins,
			};
		}

		return undefined;
	}

	return async (options) => {
		let prior = cache.get(options);

		if (!prior) {
			prior = findPriorParser(options);
			cache.set(options, prior);
		}

		return prior;
	};
}

/**
 * Throws when a parser’s AST format is incompatible with this plugin.
 */
function assertCompatibleParser(
	name: string,
	parser: Parser,
	expectedAstFormat: string,
	currentParser: Parser
): void {
	const { astFormat } = parser;

	if (
		astFormat !== expectedAstFormat &&
		astFormat !== currentParser.astFormat
	) {
		throw new TypeError(
			`[prettier-plugin-json-jsonc] Unsupported AST format for the \`${name}\` parser. Expected \`${expectedAstFormat}\` or \`${currentParser.astFormat}\`, received \`${astFormat}\``
		);
	}
}

/**
 * Adjusts the shared options in place before calling the earlier parser’s hook.
 * Restores the plugin list and AST format even if the hook throws.
 *
 * Each location function reverts unless the hook changes it or parsing
 * succeeds. Explicit overrides carry over between hooks.
 */
export async function callPriorParser(
	name: ParserHookName,
	text: string,
	options: ParserOptions,
	prior: ResolvedPriorParser | undefined,
	nativeParser: Parser
): Promise<unknown> {
	const fallback = (): unknown =>
		name === 'parse' ? nativeParser.parse(text, options) : undefined;

	if (!prior) {
		return fallback();
	}

	if (prior.active) {
		throw new TypeError(
			'[prettier-plugin-json-jsonc] Recursive parser delegation'
		);
	}

	const { astFormat, locEnd, locStart, plugins } = options;
	const delegatedLocEnd = prior.locEnd ?? prior.parser.locEnd;
	const delegatedLocStart = prior.locStart ?? prior.parser.locStart;
	let parsed = false;

	prior.active = true;

	try {
		options.astFormat = prior.parser.astFormat;
		options.locEnd = delegatedLocEnd;
		options.locStart = delegatedLocStart;
		options.plugins = prior.plugins;

		const hook = prior.parser[name];

		if (typeof hook === 'function') {
			if (name === 'preprocess') {
				return await Reflect.apply(hook, prior.parser, [text, options]);
			}

			// Parsers can read options from the second or third argument.
			const result = await Reflect.apply(
				hook as ParseWithCompatibility,
				prior.parser,
				[text, options, options]
			);
			parsed = true;
			return result;
		}
	} finally {
		prior.active = false;
		options.astFormat = astFormat;
		options.plugins = plugins;

		if (options.locEnd !== delegatedLocEnd) {
			prior.locEnd = options.locEnd;
		} else if (!parsed) {
			options.locEnd = locEnd;
		}

		if (options.locStart !== delegatedLocStart) {
			prior.locStart = options.locStart;
		} else if (!parsed) {
			options.locStart = locStart;
		}
	}

	return fallback();
}
