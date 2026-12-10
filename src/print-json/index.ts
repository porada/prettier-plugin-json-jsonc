import type { Doc, Printer } from 'prettier';
import type { PluginOptions } from '../types/index.d.ts';
import { doc } from 'prettier';
import { printers as estreePrinters } from 'prettier/plugins/estree';

type JSONContainerType = 'array' | 'object';

/**
 * Identifies arrays and objects with at least one item or property. Others,
 * including those that contain only comments, follow Prettier’s wrapping rules.
 */
function getNonEmptyJSONContainerType(
	node: unknown
): JSONContainerType | undefined {
	/* v8 ignore if -- @preserve */
	if (typeof node !== 'object' || node === null || !('type' in node)) {
		return undefined;
	}

	switch (node.type) {
		case 'ArrayExpression':
			return (node as unknown as { elements: unknown[] }).elements
				.length > 0
				? 'array'
				: undefined;

		case 'ObjectExpression':
			return (node as unknown as { properties: unknown[] }).properties
				.length > 0
				? 'object'
				: undefined;

		default:
			return undefined;
	}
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
 * Recognizes a `hardline` by its non-literal hard line and `breakParent`.
 */
function isHardline(currentDoc: Doc | undefined): boolean {
	if (!Array.isArray(currentDoc) || currentDoc.length !== 2) {
		return false;
	}

	const [line, breakParent] = currentDoc;

	return (
		typeof line === 'object' &&
		!Array.isArray(line) &&
		line.type === 'line' &&
		line.hard === true &&
		line.literal !== true &&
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
function softenBlankLineSeparators(entries: Doc, groupId: symbol): Doc {
	/* v8 ignore if -- @preserve */
	if (!Array.isArray(entries)) {
		return entries;
	}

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
						part.every(isHardline)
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
 * Lets a collection fit on one line despite blank lines in the source.
 */
function collapseContainerGroup(group: doc.builders.Group): doc.builders.Group {
	/* v8 ignore if -- @preserve */
	if (!Array.isArray(group.contents)) {
		return { ...group, break: false };
	}

	const groupId = group.id ?? Symbol('json-collection');

	return {
		...group,
		break: false,
		contents: group.contents.map((child): Doc =>
			typeof child === 'object' &&
			!Array.isArray(child) &&
			child.type === 'indent'
				? {
						...child,
						contents: softenBlankLineSeparators(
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
	node: unknown,
	collectionWrap: PluginOptions['jsonCollectionWrap']
): Doc {
	const containerType = getNonEmptyJSONContainerType(node);

	if (!containerType || collectionWrap === 'inherit') {
		return printed;
	}

	if (collectionWrap === 'collapse') {
		return mapNativeContainerGroup(printed, collapseContainerGroup);
	}

	return mapNativeContainerGroup(printed, (group) => ({
		...group,
		break: true,
		contents:
			containerType === 'array'
				? doc.utils.mapDoc(group.contents, unpackFill)
				: group.contents,
	}));
}

/**
 * Prints with Prettier before applying the selected wrapping mode.
 */
const printJSON: Printer['print'] = (path, options, print, args) => {
	const { jsonCollectionWrap = 'inherit' } = options as PluginOptions;
	const printed = estreePrinters.estree.print(path, options, print, args);

	return applyJSONCollectionWrapping(printed, path.node, jsonCollectionWrap);
};

export default printJSON;
