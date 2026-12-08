# Streamline rules

The unification pass on top of the Cloudflare taste (`index.html` in this folder). Every page
follows these rules. When a rule and an existing pattern disagree, the rule wins.

## Page skeleton

- Every route starts with `PageHeader` from `@/components/ui/PageHeader`:
  title (24/32, 600), an optional one-line grey description, actions on the right.
  No hero, no eyebrow above the title, no coloured rule, no monospace summary line, no
  sparkline or "pulse" strip under the header.
- Short titles: one or two words that match the sidebar label ("Accounts", "Quota", "Traffic",
  "Providers", "Routing", "Logs", "Settings", "Plugins", "About", "Add account"). Change the
  English value of the existing title key; leave the other locales alone.
- Description: one plain sentence, or a short count summary in the body font, such as
  "9 accounts · 4 need attention". Omit it when it adds nothing.
- Header actions: at most one primary (orange) button and two quiet ones (`variant="secondary"`
  or `ghost`). Move rarer actions (sync catalogue, bulk refresh, delete all) into the toolbar
  next to the list they act on, or into an existing menu or sheet.
- The shell already provides 40px top padding, a 1280px max width and side gutters. Pages must
  not add their own outer padding or max-width.

## Space

- Page sections are separated by 40px (`gap: 40px` on the page root). Inside a section, 16px
  between the section heading and its content, 12–16px between cards or rows.
- Section headings: 16/24, weight 600, `var(--text-primary)`, sentence case. Optional grey
  13px count on the right.
- Cards: white (`var(--bg-primary)`), radius 8–12, edged by `box-shadow: var(--shadow)` (a 1px
  ring) or a 1px `var(--border-color)` border. No drop shadows, no glows, no gradients.
  Padding 20px (16px on dense grids).
- Never nest a bordered box inside a bordered card. Inside a card, separate parts with a
  hairline (`border-top: 1px solid var(--border-color)`) or plain spacing.
- Lists of homogeneous things (accounts, keys, rules) read better as one card holding rows
  split by hairlines than as a grid of boxes, unless the items carry a lot of content.

## Type

- Inter (`var(--font-ui)`) for all text: labels, metadata, dates, sizes, counts and timestamps.
- Geist Mono (`var(--font-code)`) only for things a user might copy or compare character by
  character: file names, ids, keys, model ids, URLs, JSON/YAML, log lines.
- Labels: 12–13px, weight 500, `var(--text-tertiary)`, sentence case. Never uppercase, never
  letter-spaced.
- Body 14/21. Metadata 12–13px `var(--text-tertiary)`. Numbers that matter: 14–16px weight 500
  with `font-variant-numeric: tabular-nums`.
- Weight 600 for titles only, 500 for emphasis. Avoid 700/800.

## Colour

- Grey workspace. Orange only for the overview band and the page's one primary button.
- Status colours (success, warning text, error) only on the status text or dot itself, never as
  large fills or card backgrounds.
- Provider pills/tags: neutral (`var(--bg-tertiary)` fill, `var(--text-secondary)` text). The
  provider icon carries the brand colour.

## Controls

- Height 32–36, radius 8. Icon-only buttons need an accessible name (`aria-label` or `title`).
- Toolbars: one row. Search on the left, filters next to it, view switches on the right.
  Segmented filters use the neutral style (white active segment on `var(--bg-tertiary)`).
- Prefer fewer controls: if two controls do almost the same thing, keep one.

## Don't break

- Keep every feature reachable. Moving an action is fine, deleting it is not.
- Keep i18n: user-facing text comes from locale keys. Add a new key to all seven locales.
- Keep accessible names, keyboard focus and reduced-motion behaviour.
- Don't change API calls, stores or data logic. This pass is markup and styles.
