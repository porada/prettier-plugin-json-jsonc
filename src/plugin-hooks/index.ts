import type { Parser, ParserOptions } from 'prettier';
import type {
	ParserDelegation,
	ParserHookName,
	ParserName,
	PluginWithParsers,
	ResolvedPriorParser,
} from '../types/index.d.ts';

const PARSER_DELEGATION = Symbol('parser-delegation');

export const PARSER_MARKER = Symbol('parser');

type ParserContext = {
	delegation: ParserDelegation;
	runningHooks: ReadonlySet<ParserHook>;
	snapshot: ParserOptionsSnapshot;
	syncOptions: () => void;
};

type ParserHook = Parser[ParserHookName];

type ParserOptionsSnapshot = ResolvedPriorParser['entryOptions'];

type ParserOptionsWithContext = ParserOptions & {
	[PARSER_DELEGATION]?: ParserContext;
};

type ResolverState = {
	entryOptions: ParserOptionsSnapshot;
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
		// plugin’s direct registration for `jsonc`. Without one, there is no
		// prior hook. Both names can share an active hook.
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
					? getPluginsThroughOwnParser(
							delegation.plugins,
							name,
							currentParser
						)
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
			updateSnapshot(options, state.entryOptions, state.lifecycleState);
		}

		let parser = state.priorParserByHook.get(hook);

		if (!parser) {
			parser = findPriorParser(
				state,
				hook,
				currentParser,
				expectedAstFormat
			);
			state.priorParserByHook.set(hook, parser);
		}

		return parser;
	};
}

/**
 * Finds the next compatible parser without reading the hook. A hook getter can
 * depend on that parser’s options.
 */
async function findPriorParser(
	state: ResolverState,
	hook: ParserHookName,
	currentParser: Parser,
	expectedAstFormat: string,
	beforeIndex = state.plugins.length,
	omittedPlugins = new Set<ParserOptions['plugins'][number]>()
): Promise<ResolvedPriorParser | undefined> {
	const { name } = state;

	for (let index = beforeIndex - 1; index >= 0; index -= 1) {
		const plugin = state.plugins[index];

		if (!registersParser(plugin, name)) {
			continue;
		}

		const parserOrInitializer = plugin.parsers[name];

		if (!parserOrInitializer) {
			continue;
		}

		// A wrapper can remove itself before delegating, leaving an earlier
		// plugin’s lazy parser as the last match.
		const parser = await resolveParser(state, index, parserOrInitializer);
		const isSelectedParser =
			state.hasSelectedParser && omittedPlugins.size === 0;

		// Check AST formats only for prior parsers. This parser and any wrapper
		// Prettier selected are already running. A copied or inherited marker
		// identifies that wrapper as long as it remains the first match in the
		// reverse search.
		if (
			parser === currentParser ||
			(isSelectedParser && PARSER_MARKER in parser)
		) {
			omittedPlugins.add(plugin);
			continue;
		}

		assertCompatibleParser(name, parser, expectedAstFormat, currentParser);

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
						new Set([...omittedPlugins, plugin])
					);
					return nextParser;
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
			shouldSkip: (parserHook) =>
				parserHook === currentParser[hook] ||
				state.runningHooks.has(parserHook),
		};
	}

	return undefined;
}

/**
 * Returns the plugins through this parser’s last direct registration, or none
 * if there’s no match. The search never initializes lazy parsers.
 */
function getPluginsThroughOwnParser(
	plugins: ParserOptions['plugins'],
	name: string,
	currentParser: Parser
): ParserOptions['plugins'] {
	const index = plugins.findLastIndex(
		(plugin) =>
			registersParser(plugin, name) &&
			plugin.parsers[name] === currentParser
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
	let parser = state.parserByPluginIndex.get(index);

	if (!parser) {
		parser = initializeParser(parserOrInitializer);
		state.parserByPluginIndex.set(index, parser);
	}

	return parser;
}

/**
 * Lets the resolver cache failures across hooks even when a lazy initializer
 * throws synchronously.
 */
async function initializeParser(
	parserOrInitializer: PluginWithParsers['parsers'][string]
): Promise<Parser> {
	return typeof parserOrInitializer === 'function'
		? parserOrInitializer()
		: parserOrInitializer;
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
 * Tracks changes to the plugin list and location functions across hooks. Omit
 * `lifecycleState` to use the current values as a baseline without recording
 * them as changes.
 */
function updateSnapshot(
	{ locEnd, locStart, plugins }: ParserOptions,
	snapshot: ParserOptionsSnapshot,
	lifecycleState?: Partial<ParserOptionsSnapshot>
): void {
	if (lifecycleState) {
		if (locEnd !== snapshot.locEnd) {
			lifecycleState.locEnd = locEnd;
		}

		if (locStart !== snapshot.locStart) {
			lifecycleState.locStart = locStart;
		}

		if (plugins !== snapshot.plugins) {
			lifecycleState.plugins = plugins;
		}
	}

	snapshot.locEnd = locEnd;
	snapshot.locStart = locStart;
	snapshot.plugins = plugins;
}

/**
 * Passes the prior parser’s hook and options to the callback. Skips reused
 * hooks and falls back if the parser or hook is missing.
 *
 * After a successful `parse`, the caller’s options retain the location
 * functions in effect when the hook returned. Explicit changes to the plugin
 * list or location functions survive errors.
 */
export async function withPriorParserOptions<T>(
	options: ParserOptions,
	priorParser: ResolvedPriorParser | undefined,
	callback: (
		options: ParserOptions,
		parser: Parser,
		hook: NonNullable<Parser[ParserHookName]>
	) => Promise<T> | T,
	fallback?: () => Promise<T> | T
): Promise<T | undefined> {
	if (!priorParser) {
		return fallback?.();
	}

	const parserOptions = options as ParserOptionsWithContext;
	const previousContext = parserOptions[PARSER_DELEGATION];
	previousContext?.syncOptions();

	const { astFormat, locEnd, locStart, plugins } = options;
	const { delegation, entryOptions, lifecycleState, parser } = priorParser;
	const delegatedLocEnd = lifecycleState.locEnd ?? parser.locEnd;
	const delegatedLocStart = lifecycleState.locStart ?? parser.locStart;
	const delegatedPlugins = priorParser.plugins;

	options.astFormat = parser.astFormat;
	options.locEnd = delegatedLocEnd;
	options.locStart = delegatedLocStart;
	options.plugins = delegatedPlugins;

	const runningHooks = new Set(previousContext?.runningHooks);
	const context: ParserContext = {
		delegation,
		runningHooks,
		snapshot: {
			locEnd: delegatedLocEnd,
			locStart: delegatedLocStart,
			plugins: delegatedPlugins,
		},
		syncOptions: () => {
			updateSnapshot(options, context.snapshot, lifecycleState);
		},
	};
	parserOptions[PARSER_DELEGATION] = context;
	let parsedLocations: Pick<ParserOptions, 'locEnd' | 'locStart'> | undefined;
	let skipHook: boolean;

	try {
		const hook = parser[delegation.hook];

		skipHook = priorParser.shouldSkip(hook);

		if (!skipHook && typeof hook === 'function') {
			runningHooks.add(hook);
			const result = await callback(options, parser, hook);

			if (delegation.hook === 'parse') {
				parsedLocations = {
					locEnd: options.locEnd,
					locStart: options.locStart,
				};
			}

			return result;
		}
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
			updateSnapshot(options, previousContext.snapshot);
			parserOptions[PARSER_DELEGATION] = previousContext;
		} else {
			updateSnapshot(options, entryOptions);
			Reflect.deleteProperty(parserOptions, PARSER_DELEGATION);
		}
	}

	// A missing hook stops the search. Only a reused hook delegates further.
	if (skipHook) {
		return withPriorParserOptions(
			options,
			await delegation.resolveNext(),
			callback,
			fallback
		);
	}

	return fallback?.();
}
