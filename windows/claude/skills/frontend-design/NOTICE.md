# Notice

This is a local fork. Plugin updates do not reach it; to pull in a newer upstream, diff against the sources below and merge by hand.

## Sources

| Part | Source | License |
| --- | --- | --- |
| `SKILL.md` base text | Anthropic `frontend-design` plugin 1.1.1 (`claude-plugins-official` marketplace) | Apache License 2.0, `LICENSE.txt` |
| `references/web-build.md`, `references/tokens.md`, `assets/apple-style.css`, `scripts/contrast.mjs`, `scripts/contrast.test.mjs` | github.com/dickwu/apple-design-skill @ `eb3fb3a` (2026-12-15). The two references come from its `plugin/` variant, which leaves out Apple's guideline text | MIT, Copyright (c) 2026 Peilin Wu, `LICENSE-apple-design.txt` |

Apple's Human Interface Guidelines text (`references/hig/` in the source repository) is not included.

## Changes (2026-12-20)

- `SKILL.md`: description widened; added the sections "Accessibility floor, in numbers", "Reviewing an existing UI" (condensed from the apple-design review lenses and severity scale) and "Apple-style web track". The original Anthropic text is otherwise unchanged.
- `references/web-build.md`: points at the bundled stylesheet and contrast script, drops the Brazilian Portuguese copy file, the example page and the cross-platform file, and says the guideline pages are not bundled.
- `references/tokens.md`: stylesheet path updated; Apple text noted as not bundled.
- `assets/apple-style.css`, `scripts/`: unchanged.

Left out of the apple-design source: native iOS and macOS review modes (app icon, Apple Pay, iPhone Duo, widgets, Liquid Glass code audit), the example page (Portuguese UI), Portuguese copy notes, cross-platform translation, heritage notes, evals.
