# Agent Instructions

| Source | Authority and Ownership |
| --- | --- |
| `AGENTS.md` | Defines project instructions, scope, and documentation authority. Applicable project instructions override global defaults. |
| [`.agents/PROJECT.md`](.agents/PROJECT.md) | Consult the relevant sections for project constraints, durable facts, maintenance decisions, and rationale. This file doesn’t override agent instructions. |

## General

- **Disclosure:** The repository is public and open source.
- **Accepted limitations:** Record a known shortfall as an [accepted limitation](.agents/PROJECT.md#accepted-limitations) only when it occurs in the [supported setup](.agents/PROJECT.md#supported-setup) and the project chooses to accept it. Name the affected inputs or conditions and link to any details documented elsewhere.
- **Option documentation:** The `PluginOptions` block in the [README](README.md#options) mirrors the JSDoc on [`PluginOptions`](src/types/index.d.ts). Update both in the same change.

## Review Formatting Behavior

- **Contract:** The README, the `PluginOptions` JSDoc, and the [option descriptions](src/index.ts) define the plugin’s guarantees. Tests establish behavior for the cases they exercise. Other source comments explain mechanisms and limitations without adding guarantees.
- **Defects:** Apply these criteria only within the [supported setup](.agents/PROJECT.md#supported-setup). Report a plugin defect when it breaks a guarantee, changes data in a way no enabled option documents, crashes on input plain Prettier formats, or changes its own output on a second pass with the same options. Apply the [accepted limitations](.agents/PROJECT.md#accepted-limitations) to all four criteria. Use the comparisons in **Evidence** to exclude failures caused solely by plain Prettier. Isolate changes introduced by other plugins.
- **Evidence:** Give the input, parser, options, and plugin order. Compare plain Prettier with the plugin’s output or diagnostic. If another plugin participates, repeat the comparison with that plugin in place and only this plugin removed. For instability, show both plugin passes with identical settings and check whether plain Prettier makes the same change to the affected text on its second pass. For a data change, identify the affected value or member.
