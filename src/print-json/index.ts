import type { Doc, ParserOptions, Printer } from 'prettier';
import type { PluginOptions } from '../types/index.ts';
import { doc } from 'prettier';
import { printers as estreePrinters } from 'prettier/plugins/estree';

type JSONNode = {
	comments?: Array<{ leading: boolean; trailing: boolean }>;
	elements?: unknown[];
	key?: { name: string; type: string };
	properties?: unknown[];
	type: string;
	value?: unknown;
};

type RangeNode = {
	elements?: unknown[];
	properties?: Array<{ key: unknown; value: unknown }>;
};

export const RANGE_IS_KEY = Symbol('range-is-key');

// Flag tags spell a numeric region or a subdivision code. Match the syntax in
// Unicode Technical Standard #51, Annex C, without a list of assigned codes.
const ALPHABETIC_REGION = /[\u{E0061}-\u{E007A}]{2}/u.source;

const NUMERIC_REGION = /[\u{E0030}-\u{E0039}]{3}/u.source;

const REGION = `(?:${ALPHABETIC_REGION}|${NUMERIC_REGION})`;

const SUBDIVISION_SUFFIX = /[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{1,4}/u
	.source;

const FLAG_TAG_SEQUENCE = String.raw`\u{1F3F4}(?:${NUMERIC_REGION}|${REGION}${SUBDIVISION_SUFFIX})\u{E007F}`;

// Match escaped backslashes, line continuations, and flag emoji before
// individual characters. Keep ordinary spaces, zero-width joiners and
// non-joiners, and variation selectors.
const INVISIBLE_CHARACTERS = new RegExp(
	[
		/\\\\|\\[\n\r\u2028\u2029]/u.source,
		FLAG_TAG_SEQUENCE,
		/\\?((?![ \u200C\u200D\p{Variation_Selector}])[\p{Cc}\p{Default_Ignorable_Code_Point}\p{Z}])/u
			.source,
	].join('|'),
	'gu'
);

/**
 * Checks whether the selection starts inside a key in the original tree,
 * ignoring leading whitespace.
 */
export function rangeStartsInKey(
	ast: unknown,
	text: string,
	options: ParserOptions & {
		printer?: {
			features?: {
				experimental_locForRangeFormat?: Pick<
					ParserOptions,
					'locEnd' | 'locStart'
				>;
			};
		};
	}
): boolean {
	// Prettier uses the printer’s range bounds when available. An earlier
	// parser might exclude the quotes around a key.
	const { locEnd, locStart } =
		options.printer?.features?.experimental_locForRangeFormat ?? options;
	const { rangeEnd, rangeStart } = options;
	const selection = text.slice(rangeStart, rangeEnd);
	const first = selection.search(/\S/);
	const start = first < 0 ? rangeStart : rangeStart + first;

	const contains = (node: unknown) =>
		locStart(node) <= start && start < locEnd(node);

	const root = ast as { node?: unknown; type: string };

	// Prefer a bare container even if it carries unrelated `node` metadata.
	let node =
		root.type === 'ArrayExpression' || root.type === 'ObjectExpression'
			? ast
			: root.node;

	while (node) {
		const { elements, properties } = node as RangeNode;

		if (properties) {
			const property = properties.find(contains);

			if (!property) {
				return false;
			}

			if (contains(property.key)) {
				return true;
			}

			node = property.value;
		} else {
			node = elements?.find(
				(element) => element !== null && contains(element)
			);
		}
	}

	return false;
}

/**
 * Escapes invisible characters and leaves sequences such as flag emoji intact.
 */
function escapeCharacter(token: string, character: string | undefined): string {
	if (!character) {
		return token;
	}

	if (character.codePointAt(0)! < 0x20) {
		return JSON.stringify(character).slice(1, -1);
	}

	// Supplementary characters need one JSON escape per UTF-16 code unit.
	return character
		.split('')
		.map(
			(unit) => `\\u${unit.codePointAt(0)!.toString(16).padStart(4, '0')}`
		)
		.join('');
}

/**
 * Escapes invisible characters in identifier keys that Prettier quotes without
 * calling the key’s printer.
 */
function escapeIdentifierKey(printed: Doc, name: string): Doc {
	const quoted = JSON.stringify(name);
	const escaped = quoted.replaceAll(INVISIBLE_CHARACTERS, escapeCharacter);

	if (quoted === escaped) {
		return printed;
	}

	function replaceKey(contents: Doc): Doc {
		// Both the ESTree group and the manifest array start with the key.
		const [key, ...rest] = contents as [Doc, ...Doc[]];

		return [
			doc.utils.mapDoc(key, (part) => (part === quoted ? escaped : part)),
			...rest,
		];
	}

	return Array.isArray(printed)
		? replaceKey(printed)
		: mapNativeContainerGroup(printed, (group) => ({
				...group,
				contents: replaceKey(group.contents),
			}));
}

/**
 * Reassembles literals the ESTree printer splits at line breaks. Returns
 * `undefined` if the output contains more than text and literal line breaks.
 */
function getPrintedString(printed: Doc): string | undefined {
	let literal = '';

	for (const part of Array.isArray(printed) ? printed : [printed]) {
		if (typeof part === 'string') {
			literal += part;
		} else if (isHardline(part, true)) {
			literal += '\n';
		} else {
			// Replacing a nested document with a newline can erase the string.
			return undefined;
		}
	}

	return literal;
}

/**
 * Trims literal spaces from both ends unless the decoded string contains only
 * whitespace. Escaped spaces stay intact.
 */
function trimValue(literal: string, node: JSONNode, manifest: boolean): string {
	const template =
		node.type === 'TemplateElement'
			? (node.value as { cooked: string; raw: string })
			: undefined;
	const value = template?.cooked ?? (node.value as string);

	if (
		!(value.startsWith(' ') || value.endsWith(' ')) ||
		!/[^\p{White_Space}\uFEFF]/u.test(value)
	) {
		return literal;
	}

	const raw = template?.raw ?? literal.slice(1, -1);

	// Escapes count as content, even when they spell a space. A backslash
	// followed by a line break contributes nothing to the decoded value.
	let start: number | undefined;
	let end = 0;

	for (const match of raw.matchAll(/\\[\n\r\u2028\u2029]|(\\.|[^ \\]+)/gsu)) {
		if (match[1]) {
			start ??= match.index;
			end = match.index + match[0].length;
		}
	}

	const leading = raw.slice(0, start);
	const trailing = raw.slice(end);

	if (template && manifest) {
		// The manifest printer decodes templates. Re-escape spaces exposed at
		// the edges so a second pass preserves them.
		const left = leading.replaceAll(/[^ ]/gu, '').length;
		const right = trailing.replaceAll(/[^ ]/gu, '').length;

		return JSON.stringify(value.slice(left, value.length - right))
			.replace(/^" /u, String.raw`"\u0020`)
			.replace(/ "$/u, String.raw`\u0020"`);
	}

	const body =
		leading.replaceAll(' ', '') +
		raw.slice(start, end) +
		trailing.replaceAll(' ', '');

	return template ? body : literal[0] + body + literal.at(-1);
}

/**
 * Identifies arrays with items and objects with properties. Empty collections
 * and those containing only comments follow Prettier’s wrapping rules.
 */
function isNonEmptyJSONContainer(node: JSONNode): boolean {
	return (
		(node.type === 'ArrayExpression' && Boolean(node.elements?.length)) ||
		(node.type === 'ObjectExpression' && Boolean(node.properties?.length))
	);
}

/**
 * Unwraps a fill document so the enclosing group controls its line breaks.
 */
function unpackFill(currentDoc: Doc): Doc {
	return typeof currentDoc !== 'string' &&
		!Array.isArray(currentDoc) &&
		currentDoc.type === 'fill'
		? currentDoc.parts
		: currentDoc;
}

/**
 * Updates Prettier’s container group while preserving trailing documents.
 */
function mapNativeContainerGroup(
	printed: Doc,
	callback: (group: doc.builders.Group) => doc.builders.Group
): Doc {
	let structuralGroup: Doc | undefined = printed;

	if (Array.isArray(printed)) {
		[structuralGroup] = printed;
	}

	/* v8 ignore if -- @preserve */
	if (
		typeof structuralGroup !== 'object' ||
		structuralGroup === null ||
		Array.isArray(structuralGroup) ||
		structuralGroup.type !== 'group'
	) {
		return printed;
	}

	const mappedGroup = callback(structuralGroup);

	return Array.isArray(printed)
		? [mappedGroup, ...printed.slice(1)]
		: mappedGroup;
}

/**
 * Matches `hardline` by default and `literalline` if `literal` is true.
 */
function isHardline(currentDoc: Doc | undefined, literal = false): boolean {
	if (!Array.isArray(currentDoc) || currentDoc.length !== 2) {
		return false;
	}

	const [line, breakParent] = currentDoc;

	return (
		typeof line === 'object' &&
		!Array.isArray(line) &&
		line.type === 'line' &&
		line.hard === true &&
		(line.literal ?? false) === literal &&
		typeof breakParent === 'object' &&
		!Array.isArray(breakParent) &&
		breakParent.type === 'break-parent'
	);
}

/**
 * Checks whether a document is an ordinary `line`, which prints a space in flat
 * mode and a newline in break mode.
 */
function isLine(currentDoc: Doc | undefined): boolean {
	return (
		typeof currentDoc === 'object' &&
		!Array.isArray(currentDoc) &&
		currentDoc.type === 'line' &&
		currentDoc.hard !== true &&
		currentDoc.soft !== true
	);
}

/**
 * Keeps blank lines between object properties or concise numeric array items
 * only when the collection breaks. Comments print with their entries. A fill
 * decides each separator independently, so use the array’s group to keep blank
 * lines even where adjacent items fit.
 */
function softenBlankLineSeparators(entries: Doc[], groupId: symbol): Doc {
	return entries.map((entry): Doc => {
		if (
			Array.isArray(entry) &&
			entry[0] === ',' &&
			isLine(entry[1]) &&
			isHardline(entry[2])
		) {
			return [
				...entry.slice(0, 2),
				doc.builders.softline,
				...entry.slice(3),
			];
		}

		if (
			typeof entry === 'object' &&
			!Array.isArray(entry) &&
			entry.type === 'fill'
		) {
			return {
				...entry,
				parts: entry.parts.map((part, index): Doc => {
					if (
						index % 2 === 1 &&
						Array.isArray(part) &&
						part.length === 2 &&
						part.every((line) => isHardline(line))
					) {
						return doc.builders.ifBreak(
							[
								doc.builders.hardlineWithoutBreakParent,
								doc.builders.hardlineWithoutBreakParent,
							],
							doc.builders.line,
							{ groupId }
						);
					}

					return part;
				}),
			};
		}

		return entry;
	});
}

/**
 * Changes only the collection’s own separators. Nested fills can belong to
 * embedded languages and must keep their wrapping.
 */
function wrapContainerGroup(
	group: doc.builders.Group,
	expand: boolean
): doc.builders.Group {
	/* v8 ignore if -- @preserve */
	if (!Array.isArray(group.contents)) {
		return { ...group, break: expand };
	}

	const groupId = group.id ?? Symbol('json-collection');

	return {
		...group,
		break: expand,
		contents: group.contents.map((child): Doc =>
			typeof child === 'object' &&
			!Array.isArray(child) &&
			child.type === 'indent' &&
			Array.isArray(child.contents)
				? {
						...child,
						contents: expand
							? child.contents.map(unpackFill)
							: softenBlankLineSeparators(
									child.contents,
									groupId
								),
					}
				: child
		),
		id: groupId,
	};
}

/**
 * Applies the selected wrapping mode. `inherit` preserves Prettier’s output.
 */
function applyJSONCollectionWrapping(
	printed: Doc,
	node: JSONNode,
	collectionWrap: PluginOptions['jsonCollectionWrap']
): Doc {
	if (collectionWrap === 'inherit' || !isNonEmptyJSONContainer(node)) {
		return printed;
	}

	// Let Prettier place dangling comments. Collapsing an array of holes can
	// put its closing bracket inside a line comment.
	if (
		collectionWrap === 'collapse' &&
		node.comments?.some((comment) => !comment.leading && !comment.trailing)
	) {
		return printed;
	}

	return mapNativeContainerGroup(printed, (group) =>
		wrapContainerGroup(group, collectionWrap === 'expand')
	);
}

/**
 * Formats strings before Prettier measures collections. Applies the selected
 * wrapping mode only to `json` and `jsonc`.
 */
const printJSON: Printer<JSONNode>['print'] = (path, options, print, args) => {
	const manifest = options.parser === 'json-stringify';
	const printer = manifest
		? estreePrinters['estree-json']
		: estreePrinters.estree;
	const printed = printer.print(path, options, print, args);
	const { node } = path;
	const settings = options as PluginOptions & { [RANGE_IS_KEY]?: boolean };

	if (
		node.key?.type === 'Identifier' &&
		settings.jsonEscapeInvisibleCharacters !== false
	) {
		return escapeIdentifierKey(printed, node.key.name);
	}

	if (
		node.type === 'TemplateElement' ||
		((node.type === 'Literal' || node.type === 'StringLiteral') &&
			typeof node.value === 'string')
	) {
		const literal = getPrintedString(printed);

		if (literal === undefined) {
			return printed;
		}

		const trimmed =
			settings.jsonTrimValues === false ||
			((path.isRoot || path.key === 'node') &&
				settings[RANGE_IS_KEY] === true) ||
			path.key === 'key'
				? literal
				: trimValue(literal, node, manifest);
		const result =
			settings.jsonEscapeInvisibleCharacters === false
				? trimmed
				: trimmed.replaceAll(INVISIBLE_CHARACTERS, escapeCharacter);

		return result === literal
			? printed
			: doc.utils.replaceEndOfLine(result);
	}

	return manifest
		? printed
		: applyJSONCollectionWrapping(
				printed,
				node,
				settings.jsonCollectionWrap ?? 'inherit'
			);
};

export default printJSON;
