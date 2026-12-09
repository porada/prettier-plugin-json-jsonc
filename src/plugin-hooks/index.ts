import type { Parser, ParserOptions } from 'prettier';
import type {
	ParserDelegation,
	ParserHookName,
	ParserName,
	ParseWithCompatibility,
	PluginWithParsers,
	ResolvedPriorParser,
} from '../types/index.d.ts';

const PARSER_DELEGATION = Symbol.for(
	'prettier-plugin-json-jsonc.parser-delegation'
);
const PARSER_MARKER = Symbol.for('prettier-plugin-json-jsonc.parser');
const PARSER_ORIGIN = Symbol.for('prettier-plugin-json-jsonc.parser-origin');

type ParserContext = {
	delegation?: ParserDelegation;
	runningHooks: ReadonlySet<ParserHook>;
	snapshot: Pick<ParserOptions, 'locEnd' | 'locStart' | 'plugins'>;
	syncOptions: () => void;
};

type ParserHook = Parser[ParserHookName];

type ParserOptionsWithContext = ParserOptions & {
	[PARSER_DELEGATION]?: ParserContext;
};

type ParserOrigin = Pick<Parser, 'parse' | 'preprocess'>;

type ResolverState = {
	entryOptions: NonNullable<ResolvedPriorParser['entryOptions']>;
	hasSelectedParser: boolean;
	lifecycleState: ResolvedPriorParser['lifecycleState'];
	name: string;
	parserByPluginIndex: Map<number, Promise<Parser>>;
	parserName: ParserName;
	plugins: ParserOptions['plugins'];
	priorParserByHook: Map<
		ParserHookName,
		Promise<ResolvedPriorParser | undefined>
	>;
	runningHooks: ReadonlySet<ParserHook>;
};

/**
 * Marks a parser so resolver chains can recognize this plugin’s wrappers.
 */
export function markParserAsOwn(parser: Parser): Parser {
	Object.defineProperty(parser, PARSER_MARKER, { value: true });
	Object.defineProperty(parser, PARSER_ORIGIN, {
		enumerable: true,
		value: {
			parse: parser.parse,
			preprocess: parser.preprocess,
		} satisfies ParserOrigin,
	});
	return parser;
}

/**
 * Checks whether the parser itself defines this plugin’s marker. A wrapper can
 * inherit the marker while overriding a hook.
 */
function isOwnParser(parser: unknown): boolean {
	return parser instanceof Object && Object.hasOwn(parser, PARSER_MARKER);
}

/**
 * Invokes a parser with options available through both Prettier’s current
 * two-argument and legacy three-argument parse signatures.
 */
export function callParserWithCompatibility(
	parser: Parser,
	text: string,
	options: ParserOptions
): unknown {
	const parse = parser.parse as ParseWithCompatibility;
	return parse.call(parser, text, options, options);
}

/**
 * Creates a resolver for prior compatible parsers. Hook lookups share a cache
 * per options object. A prior hook that calls another parser name has its own
 * cache for calls to that name.
 */
export function createPriorParserResolver(
	name: ParserName,
	expectedAstFormat: string,
	currentParser: Parser
): (
	options: ParserOptions,
	hook: ParserHookName
) => Promise<ResolvedPriorParser | undefined> {
	const resolverStateByKey = new WeakMap<
		ParserDelegation | ParserOptions,
		ResolverState
	>();

	return async (options, hook) => {
		const context = (options as ParserOptionsWithContext)[
			PARSER_DELEGATION
		];
		const delegation = context?.delegation;

		if (delegation?.hook === hook && delegation.parserName === name) {
			return delegation.resolveNext();
		}

		// When a prior `json` hook calls `jsonc` directly, Prettier makes no
		// new selection. Search the caller’s original chain before this
		// plugin’s last direct registration for `jsonc`. Without one, there is
		// no prior hook. Both names can share an active hook.
		const isCrossParserCall =
			delegation !== undefined && delegation.parserName !== name;
		const stateKey = isCrossParserCall ? delegation : options;
		let state = resolverStateByKey.get(stateKey);

		if (!state) {
			state = {
				entryOptions: {
					locEnd: currentParser.locEnd,
					locStart: currentParser.locStart,
					plugins: options.plugins,
				},
				hasSelectedParser: !isCrossParserCall,
				lifecycleState: {},
				name:
					!isCrossParserCall && typeof options.parser === 'string'
						? options.parser
						: name,
				parserByPluginIndex: new Map(),
				parserName: name,
				plugins: isCrossParserCall
					? getPluginsThroughOwnParser(delegation.plugins, name)
					: options.plugins,
				priorParserByHook: new Map(),
				runningHooks: isCrossParserCall
					? context!.runningHooks
					: new Set(),
			};
			resolverStateByKey.set(stateKey, state);
		}

		if (isCrossParserCall) {
			// Search the original chain, but pass the caller’s current plugin
			// list to each prior hook after removing skipped plugins.
			state.lifecycleState.plugins = options.plugins;
		} else if (!context) {
			const { entryOptions, lifecycleState } = state;

			if (options.locEnd !== entryOptions.locEnd) {
				lifecycleState.locEnd = options.locEnd;
			}

			if (options.locStart !== entryOptions.locStart) {
				lifecycleState.locStart = options.locStart;
			}

			if (options.plugins !== entryOptions.plugins) {
				lifecycleState.plugins = options.plugins;
			}

			entryOptions.locEnd = options.locEnd;
			entryOptions.locStart = options.locStart;
			entryOptions.plugins = options.plugins;
		}

		const cachedParser = state.priorParserByHook.get(hook);

		if (cachedParser) {
			const resolvedParser = await cachedParser;
			return resolvedParser;
		}

		const parser = findPriorParser(
			state,
			hook,
			currentParser,
			expectedAstFormat
		);

		state.priorParserByHook.set(hook, parser);

		const resolvedParser = await parser;
		return resolvedParser;
	};
}

/**
 * Finds the nearest prior compatible parser, skipping copies of this plugin’s
 * hook and hooks already running in the delegation. A `preprocess` lookup stops
 * if that parser omits the hook.
 */
async function findPriorParser(
	state: ResolverState,
	hook: ParserHookName,
	currentParser: Parser,
	expectedAstFormat: string,
	beforeIndex = state.plugins.length,
	omittedPluginIndexes = new Set<number>(),
	rootEntry = state.hasSelectedParser
): Promise<ResolvedPriorParser | undefined> {
	const { name } = state;
	let isEntry = rootEntry;

	for (let index = beforeIndex - 1; index >= 0; index -= 1) {
		const plugin = state.plugins[index];

		if (!registersParser(plugin, name)) {
			continue;
		}

		const parserOrInitializer = plugin.parsers[name];

		if (!parserOrInitializer) {
			continue;
		}

		const parser = await resolveParser(state, index, parserOrInitializer);
		const isSelectedParser = isEntry;
		isEntry = false;

		if (isOwnParser(parser)) {
			omittedPluginIndexes.add(index);
			continue;
		}

		const origin = Reflect.get(parser, PARSER_ORIGIN) as
			ParserOrigin | undefined;

		// When the search starts at the parser Prettier selected, skip that
		// parser if it copies or inherits this plugin’s parser, because it’s
		// already running, even if it was loaded lazily. It isn’t a prior
		// parser, so its AST format needs no check. This assumes the plugin
		// list still identifies the wrapper Prettier selected.
		if (isSelectedParser && origin !== undefined) {
			omittedPluginIndexes.add(index);
			continue;
		}

		assertCompatibleParser(name, parser, expectedAstFormat, currentParser);

		const parserHook = parser[hook];

		// Skip hooks this plugin already provides. A call from a prior parser
		// for another name also skips hooks already running in the delegation,
		// including the caller’s own hook.
		if (
			parserHook === currentParser[hook] ||
			(origin !== undefined && parserHook === origin[hook]) ||
			state.runningHooks.has(parserHook)
		) {
			omittedPluginIndexes.add(index);
			continue;
		}

		if (hook === 'preprocess' && typeof parserHook !== 'function') {
			return undefined;
		}

		const omittedPlugins = new Set(
			[...omittedPluginIndexes].map(
				(omittedIndex) => state.plugins[omittedIndex]
			)
		);
		let nextParser: Promise<ResolvedPriorParser | undefined> | undefined;

		return {
			delegation: {
				hook,
				parserName: state.parserName,
				plugins: state.plugins,
				resolveNext: async () => {
					nextParser ??= findPriorParser(
						state,
						hook,
						currentParser,
						expectedAstFormat,
						index,
						new Set([...omittedPluginIndexes, index]),
						false
					);
					const resolvedNextParser = await nextParser;
					return resolvedNextParser;
				},
			},
			entryOptions: state.entryOptions,
			lifecycleState: state.lifecycleState,
			parser,
			get plugins() {
				const plugins = state.lifecycleState.plugins ?? state.plugins;
				return plugins.some((plugin) => omittedPlugins.has(plugin))
					? plugins.filter((plugin) => !omittedPlugins.has(plugin))
					: plugins;
			},
		};
	}

	return undefined;
}

/**
 * Returns the plugin list through the last direct registration of this name
 * with a parser from any instance of this plugin. Returns an empty list if none
 * qualifies. The search never initializes lazy parsers.
 */
function getPluginsThroughOwnParser(
	plugins: ParserOptions['plugins'],
	name: string
): ParserOptions['plugins'] {
	const index = plugins.findLastIndex(
		(plugin) =>
			registersParser(plugin, name) && isOwnParser(plugin.parsers[name])
	);

	return plugins.slice(0, index + 1);
}

/**
 * Shares a cached parser promise across hook lookups at the same plugin index.
 */
async function resolveParser(
	state: ResolverState,
	index: number,
	parserOrInitializer: PluginWithParsers['parsers'][string]
): Promise<Parser> {
	const cachedParser = state.parserByPluginIndex.get(index);

	if (cachedParser) {
		const resolvedParser = await cachedParser;
		return resolvedParser;
	}

	const parser = initializeParser(parserOrInitializer);
	state.parserByPluginIndex.set(index, parser);

	const resolvedParser = await parser;
	return resolvedParser;
}

/**
 * Returns a direct parser or initializes a lazy parser.
 */
async function initializeParser(
	parserOrInitializer: PluginWithParsers['parsers'][string]
): Promise<Parser> {
	if (typeof parserOrInitializer === 'function') {
		const parser = await parserOrInitializer();
		return parser;
	}

	return parserOrInitializer;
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
	const compatibleAstFormats = new Set([
		expectedAstFormat,
		currentParser.astFormat,
	]);

	if (!compatibleAstFormats.has(parser.astFormat)) {
		const expectedAstFormats = [...compatibleAstFormats]
			.map((astFormat) => `\`${astFormat}\``)
			.join(' or ');

		throw new TypeError(
			`[prettier-plugin-json-jsonc] Unsupported AST format for the \`${name}\` parser. Expected ${expectedAstFormats}, received \`${parser.astFormat}\``
		);
	}
}

/**
 * Checks whether a plugin registers a parser under the given name. Like
 * Prettier’s own parser lookup, this accepts any truthy parser map with its own
 * entry for that name.
 */
function registersParser(
	plugin: unknown,
	name: string
): plugin is PluginWithParsers {
	const parsers = (plugin as Partial<PluginWithParsers> | undefined)?.parsers;
	return Boolean(parsers) && Object.hasOwn(parsers!, name);
}

/**
 * Runs the prior hook with its settings on the shared options object. Explicit
 * changes to the plugin list or location functions survive errors. A successful
 * parse also keeps any default location functions the hook leaves in place.
 */
export async function withPriorParserOptions<T>(
	options: ParserOptions,
	priorParser: ResolvedPriorParser,
	callback: (options: ParserOptions) => T
): Promise<Awaited<T>> {
	const parserOptions = options as ParserOptionsWithContext;
	const previousContext = parserOptions[PARSER_DELEGATION];
	previousContext?.syncOptions();

	const { astFormat, locEnd, locStart, plugins } = options;
	const { entryOptions, lifecycleState } = priorParser;
	const delegatedLocEnd = lifecycleState.locEnd ?? priorParser.parser.locEnd;
	const delegatedLocStart =
		lifecycleState.locStart ?? priorParser.parser.locStart;
	const delegatedPlugins = priorParser.plugins;

	options.astFormat = priorParser.parser.astFormat;
	options.locEnd = delegatedLocEnd;
	options.locStart = delegatedLocStart;
	options.plugins = delegatedPlugins;

	const runningHooks = new Set(previousContext?.runningHooks);

	if (priorParser.delegation) {
		runningHooks.add(priorParser.parser[priorParser.delegation.hook]);
	}

	const context: ParserContext = {
		delegation: priorParser.delegation,
		runningHooks,
		snapshot: {
			locEnd: delegatedLocEnd,
			locStart: delegatedLocStart,
			plugins: delegatedPlugins,
		},
		syncOptions: () => {
			if (options.locEnd !== context.snapshot.locEnd) {
				lifecycleState.locEnd = options.locEnd;
			}

			if (options.locStart !== context.snapshot.locStart) {
				lifecycleState.locStart = options.locStart;
			}

			if (options.plugins !== context.snapshot.plugins) {
				lifecycleState.plugins = options.plugins;
			}

			context.snapshot = {
				locEnd: options.locEnd,
				locStart: options.locStart,
				plugins: options.plugins,
			};
		},
	};
	parserOptions[PARSER_DELEGATION] = context;
	let parsedLocations: Pick<ParserOptions, 'locEnd' | 'locStart'> | undefined;

	try {
		const result = await callback(options);

		if (context.delegation?.hook === 'parse') {
			parsedLocations = {
				locEnd: options.locEnd,
				locStart: options.locStart,
			};
		}

		return result;
	} finally {
		context.syncOptions();
		options.astFormat = astFormat;
		options.locEnd =
			lifecycleState.locEnd ?? parsedLocations?.locEnd ?? locEnd;
		options.locStart =
			lifecycleState.locStart ?? parsedLocations?.locStart ?? locStart;

		if (options.plugins === delegatedPlugins) {
			options.plugins = plugins;
		}

		if (previousContext) {
			// Reset the outer hook’s baseline so it can distinguish its own
			// changes from those made during the nested call.
			previousContext.snapshot = {
				locEnd: options.locEnd,
				locStart: options.locStart,
				plugins: options.plugins,
			};
			parserOptions[PARSER_DELEGATION] = previousContext;
		} else {
			if (entryOptions) {
				entryOptions.locEnd = options.locEnd;
				entryOptions.locStart = options.locStart;
				entryOptions.plugins = options.plugins;
			}

			Reflect.deleteProperty(parserOptions, PARSER_DELEGATION);
		}
	}
}
