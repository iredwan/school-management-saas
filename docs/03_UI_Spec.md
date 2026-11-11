# 03 — UI Specification (Design System)

> **Read order:** 3 of 6 · **Consumed by:** `frontend/src/styles/tokens.css`, `frontend/src/components/ui/*`
> **Rule:** Never hard-code a colour, font size, spacing or radius in a component. Use the semantic tokens below (Tailwind v4 utilities generated from `@theme`). A raw hex value in `frontend/src/**` outside `tokens.css` is a review failure.
> **Accessibility baseline:** WCAG 2.2 AA. All text/background pairs below were computed (relative-luminance formula); ratios are listed so they can be re-verified by a test.

---

## 1. Colour palette

### 1.1 Light theme (`data-theme="light"`)

| Token | Hex | Use | Contrast (verified) |
|---|---|---|---|
| `--color-bg` | `#FFFFFF` | App background | — |
| `--color-surface` | `#F8FAFC` | Cards, sidebar | — |
| `--color-surface-2` | `#F1F5F9` | Table header, hover rows, inputs disabled | — |
| `--color-border` | `#E2E8F0` | Dividers, card borders (decorative) | — |
| `--color-border-strong` | `#7C8CA1` | Input/checkbox borders (non-text UI) | 3.43 on bg, 3.13 on surface-2 (≥ 3:1) |
| `--color-text` | `#0F172A` | Body | 17.85 on bg |
| `--color-text-muted` | `#475569` | Secondary text | 7.58 on bg, 6.92 on surface-2 |
| `--color-text-subtle` | `#5B6B80` | Hints, placeholders, captions | 5.44 on bg, 4.97 on surface-2 |
| `--color-primary` | `#1D4ED8` | Buttons, links, active nav | white on it 6.70 |
| `--color-primary-hover` | `#1E40AF` | Hover/pressed | white on it 8.72 |
| `--color-primary-subtle` | `#DBEAFE` | Selected row, active nav bg | primary on it 5.49 |
| `--color-on-primary` | `#FFFFFF` | Text on primary/danger/success/warning solids | — |
| `--color-success` | `#15803D` | Verified/paid/present | 5.02 on bg |
| `--color-success-subtle` | `#DCFCE7` | Success badge/alert bg | success on it 4.57 |
| `--color-warning` | `#B45309` | Pending/late | 5.02 on bg |
| `--color-warning-subtle` | `#FEF3C7` | Warning bg | warning on it 4.51 |
| `--color-danger` | `#B91C1C` | Errors, destructive, absent | 6.47 on bg |
| `--color-danger-subtle` | `#FEE2E2` | Error bg | danger on it 5.30 |
| `--color-info` | `#0369A1` | Informational | 5.93 on bg |
| `--color-info-subtle` | `#E0F2FE` | Info bg | info on it 5.17 |
| `--color-focus` | `#2563EB` | Focus ring (2 px + 2 px offset) | 5.17 on bg |
| `--color-overlay` | `rgb(15 23 42 / 0.5)` | Dialog backdrop | — |

### 1.2 Dark theme (`data-theme="dark"`)

| Token | Hex | Contrast (verified) |
|---|---|---|
| `--color-bg` | `#0B1220` | — |
| `--color-surface` | `#111A2E` | — |
| `--color-surface-2` | `#17233B` | — |
| `--color-border` | `#243049` | decorative |
| `--color-border-strong` | `#64748B` | 3.93 on bg, 3.29 on surface-2 (≥ 3:1) |
| `--color-text` | `#E5EAF3` | 15.51 on bg, 12.98 on surface-2 |
| `--color-text-muted` | `#A3B1C6` | 8.61 on bg, 7.21 on surface-2 |
| `--color-text-subtle` | `#8190A7` | 5.78 on bg, 4.84 on surface-2 |
| `--color-primary` | `#60A5FA` | 7.36 on bg |
| `--color-primary-hover` | `#93C5FD` | — |
| `--color-primary-subtle` | `#16294F` | primary on it 5.64 |
| `--color-on-primary` | `#0B1220` | on primary 7.36 (dark text on bright solids) |
| `--color-success` / `-subtle` | `#4ADE80` / `#0F2A1B` | 10.74 on bg; 8.81 on subtle |
| `--color-warning` / `-subtle` | `#FBBF24` / `#33260A` | 11.22 on bg; 8.84 on subtle |
| `--color-danger` / `-subtle` | `#F87171` / `#3A1414` | 6.77 on bg; 5.88 on subtle |
| `--color-info` / `-subtle` | `#38BDF8` / `#0C2A3D` | 8.74 on bg; 6.93 on subtle |
| `--color-focus` | `#93C5FD` | 10.38 on bg |
| `--color-overlay` | `rgb(2 6 23 / 0.7)` | — |

### 1.3 Colour rules
1. **Colour is never the only signal.** Status = icon + text + colour (e.g. ✓ Verified, ⏳ Pending, ✕ Rejected).
2. Text on tinted `*-subtle` backgrounds uses the matching solid colour token (pairs listed above), never muted grey.
3. Data-viz categorical palette (max 6 series, also distinguishable by pattern/label): `#1D4ED8, #0F766E, #B45309, #7E22CE, #BE123C, #475569` (light) / `#60A5FA, #2DD4BF, #FBBF24, #C084FC, #FB7185, #94A3B8` (dark).
4. Theme tokens are the only place hex values live.

---

## 2. Theme rules
- Attribute `data-theme="light|dark"` on `<html>`. Options: `system` (default) | `light` | `dark`. Preference stored in cookie `sms_theme` (non-sensitive, `SameSite=Lax`, 1 year) so the server renders the correct theme with **no flash**. `system` resolves via `prefers-color-scheme` in an inline pre-hydration script.
- `color-scheme: light dark` is set so native controls/scrollbars follow the theme.
- Images/icons: use `currentColor` SVG icons (lucide). User photos are not tinted; apply `dark:` brightness 0.95 only to decorative illustrations.
- Print: always light theme, black text, hide chrome (`@media print`), receipts/result sheets are A4/80 mm-friendly.
- Forced colors (`@media (forced-colors: active)`): borders must remain visible → use `border: 1px solid CanvasText` fallbacks on inputs/buttons.

## 3. Typography
**Fonts** (self-hosted via `next/font`, `display: swap`): UI Latin = **Inter** (variable); Bengali = **Noto Sans Bengali** (variable); monospace = system `ui-monospace`. Font stack: `var(--font-inter), var(--font-noto-bengali), system-ui, sans-serif` — the browser falls through per glyph.

| Token | Size / line-height | Weight | Use |
|---|---|---|---|
| `text-xs` | 12 / 16 | 500 | Badges, table meta |
| `text-sm` | 14 / 20 | 400/500 | Table cells, helper text, buttons (sm) |
| `text-base` | 16 / 24 | 400 | Body, inputs (≥ 16 px prevents iOS zoom) |
| `text-lg` | 18 / 28 | 600 | Card titles |
| `text-xl` | 20 / 28 | 600 | Section headings |
| `text-2xl` | 24 / 32 | 700 | Page titles |
| `text-3xl` | 30 / 36 | 700 | Auth screen titles, dashboard numbers |
| `text-4xl` | 36 / 40 | 700 | Marketing-style hero (auth only) |

- **Bengali adjustment:** when `lang="bn"`, multiply line-height by **1.15** (conjuncts/matras need vertical room) and never use `font-weight` < 400 or letter-spacing ≠ 0.
- Numerals: use `font-variant-numeric: tabular-nums` for money, marks, tables. Locale-aware formatting via `Intl.NumberFormat`/`Intl.DateTimeFormat` (never hand-built). Money is rendered from server decimal strings; never parse into float for arithmetic.
- Max line length for prose 72ch. Truncate with ellipsis only in table cells and always expose full text via `title`/tooltip + accessible name.

## 4. Spacing, sizing, shape
- **4 px base unit.** Allowed scale (Tailwind steps): `0, 1(4), 2(8), 3(12), 4(16), 5(20), 6(24), 8(32), 10(40), 12(48), 16(64)`. No arbitrary values (`p-[13px]` forbidden).
- Component rhythm: form field gap 16 px; card padding 16 (mobile) / 24 (≥ md); page padding 16 / 24 / 32 (by breakpoint); section gap 24–32.
- **Radius:** `sm 4` (badges) · `md 8` (inputs, buttons) · `lg 12` (cards, dialogs) · `xl 16` (sheets) · `full` (avatars, pills).
- **Elevation:** `shadow-sm` (cards) · `shadow-md` (menus/popovers) · `shadow-lg` (dialogs). In dark theme shadows are replaced by 1 px `border` + slightly lighter surface.
- **Breakpoints:** `sm 640 · md 768 · lg 1024 · xl 1280 · 2xl 1536`. Design mobile-first at **360 px**.
- **Layout:** topbar 56 px; sidebar 264 px (collapsed 72, drawer `< lg`); content `max-w-[1280px]` centered; data tables scroll horizontally inside their own container on small screens or switch to card list `< md`.
- **Touch targets:** interactive controls ≥ **44 × 44 px** on touch devices (≥ 36 px height on desktop dense tables).
- **Z-index scale:** base 0 · sticky 10 · dropdown 20 · overlay 30 · dialog 40 · toast 50.
- **Motion:** 120 ms (hover/press), 200 ms (open/close), easing `cubic-bezier(0.2, 0, 0, 1)`. All motion disabled/reduced under `prefers-reduced-motion: reduce`. No parallax, no auto-playing animation.

## 5. Tailwind v4 token wiring (reference implementation)

```css
/* frontend/src/styles/tokens.css */
@import "tailwindcss";

@custom-variant dark (&:where([data-theme="dark"], [data-theme="dark"] *));

:root, [data-theme="light"] {
  color-scheme: light;
  --bg: #FFFFFF; --surface: #F8FAFC; --surface-2: #F1F5F9;
  --border: #E2E8F0; --border-strong: #7C8CA1;
  --text: #0F172A; --text-muted: #475569; --text-subtle: #5B6B80;
  --primary: #1D4ED8; --primary-hover: #1E40AF; --primary-subtle: #DBEAFE; --on-primary: #FFFFFF;
  --success: #15803D; --success-subtle: #DCFCE7;
  --warning: #B45309; --warning-subtle: #FEF3C7;
  --danger:  #B91C1C; --danger-subtle:  #FEE2E2;
  --info:    #0369A1; --info-subtle:    #E0F2FE;
  --focus: #2563EB; --overlay: rgb(15 23 42 / 0.5);
}
[data-theme="dark"] {
  color-scheme: dark;
  --bg: #0B1220; --surface: #111A2E; --surface-2: #17233B;
  --border: #243049; --border-strong: #64748B;
  --text: #E5EAF3; --text-muted: #A3B1C6; --text-subtle: #8190A7;
  --primary: #60A5FA; --primary-hover: #93C5FD; --primary-subtle: #16294F; --on-primary: #0B1220;
  --success: #4ADE80; --success-subtle: #0F2A1B;
  --warning: #FBBF24; --warning-subtle: #33260A;
  --danger:  #F87171; --danger-subtle:  #3A1414;
  --info:    #38BDF8; --info-subtle:    #0C2A3D;
  --focus: #93C5FD; --overlay: rgb(2 6 23 / 0.7);
}

@theme inline {
  --color-bg: var(--bg);  --color-surface: var(--surface);  --color-surface-2: var(--surface-2);
  --color-border: var(--border);  --color-border-strong: var(--border-strong);
  --color-text: var(--text);  --color-text-muted: var(--text-muted);  --color-text-subtle: var(--text-subtle);
  --color-primary: var(--primary);  --color-primary-hover: var(--primary-hover);
  --color-primary-subtle: var(--primary-subtle);  --color-on-primary: var(--on-primary);
  --color-success: var(--success);  --color-success-subtle: var(--success-subtle);
  --color-warning: var(--warning);  --color-warning-subtle: var(--warning-subtle);
  --color-danger: var(--danger);    --color-danger-subtle: var(--danger-subtle);
  --color-info: var(--info);        --color-info-subtle: var(--info-subtle);
  --color-focus: var(--focus);
  --font-sans: var(--font-inter), var(--font-noto-bengali), system-ui, sans-serif;
  --radius-sm: 4px; --radius-md: 8px; --radius-lg: 12px; --radius-xl: 16px;
}

*:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
@media (prefers-reduced-motion: reduce) { *, ::before, ::after { animation-duration: .01ms !important; transition-duration: .01ms !important; } }
```
Utilities then read `bg-surface text-text border-border`, `bg-primary text-on-primary`, etc.

## 6. Core component states
Components live in `frontend/src/components/ui/` (shadcn/ui-style, Radix primitives, vendored). Each component MUST implement every listed state and have a Playwright/axe check.

| Component | Variants | Required states |
|---|---|---|
| **Button** | `primary` · `secondary` (bordered) · `ghost` · `danger` · `link`; sizes `sm 32 / md 40 / lg 48 (touch 44 min)` | default · hover · active (pressed) · `focus-visible` ring · `disabled` (`aria-disabled`, 60 % opacity but still ≥ 3:1 for text) · `loading` (spinner + label stays, `aria-busy`, click ignored) |
| **TextField / TextArea** | with label, hint, error, prefix/suffix | default · hover (border-strong) · focus (ring + primary border) · filled · `disabled` (surface-2) · `readonly` · `invalid` (danger border + icon + message tied by `aria-describedby`) · `valid` (optional) |
| **PasswordField** | show/hide toggle (button, `aria-pressed`) | + strength hint (text, not colour-only) |
| **OtpInput** | 6 cells | focus per cell · paste fill · error shake (disabled under reduced motion) · disabled while locked |
| **Select / Combobox** | single, searchable (async, debounced) | closed · open · loading options · empty ("No matches") · disabled · invalid |
| **Checkbox / Radio / Switch** | — | unchecked · checked · indeterminate · focus · disabled · invalid |
| **DatePicker / DateRangePicker** | locale-aware | closed · open · invalid range (inline error) · disabled; keyboard grid navigation |
| **DataTable** | dense / comfortable | loading skeleton rows · ready · empty · error · row hover · row selected (primary-subtle) · sortable header (`aria-sort`) · sticky header · mobile card fallback |
| **Pagination** | page numbers + size selector + "Showing a–b of N" | first/last/prev/next disabled states · current page `aria-current` |
| **StatusBadge** | `success · warning · danger · info · neutral` | icon + label always; never colour-only |
| **Dialog / ConfirmDialog** | default · destructive | open/close animation · focus trap · Esc closes (unless submitting) · default focus on Cancel for destructive · scroll lock · `aria-labelledby/describedby` |
| **Toast** (sonner) | success · error · info | auto-dismiss 5 s (errors 8 s, pause on hover/focus) · `role="status"`/`alert` · dismissible · not the only place an error appears |
| **Alert / Banner** | inline (info/success/warning/danger) | with optional action |
| **EmptyState / ErrorState** | — | icon · title · description · CTA · `requestId` (error) |
| **Skeleton** | text / row / card | shimmer disabled under reduced motion |
| **Tabs** | — | roving tabindex, arrow-key nav, `aria-selected` |
| **Sidebar / NavItem** | expanded / collapsed / drawer | default · hover · active (`aria-current="page"`, primary-subtle) · focus · disabled never shown (hide instead) |
| **FileDropzone** | image · document | idle · drag-over · validating · compressing · uploading (progress) · processing · ready (preview) · rejected · failed (Retry) |
| **StatCard** | — | loading · ready · error (local retry) |
| **Avatar** | image / initials | fallback initials when photo missing or fails |
| **Breadcrumb / PageHeader** | — | title, description, primary action slot (right), secondary actions menu |

## 7. Content & i18n rules
- All UI strings come from message catalogs (`frontend/src/i18n/messages/{bn,en}.json`); no literals in JSX except test ids. Default locale `bn`, fallback `en`. Keys are namespaced (`students.list.empty.title`).
- Tone: short, plain, active voice. Errors say what happened + what to do. Never show raw codes, stack traces or SQL; show `requestId` only in the error footer.
- Dates: ISO from API → rendered in school timezone. Weekday/month names localized. Optionally Bengali digits via `numberingSystem: 'beng'` when the user picks it in Profile.
- Currency: `Intl.NumberFormat(locale, { style: 'currency', currency: school.currency })`.

## 8. Accessibility checklist (per screen, enforced in review)
Semantic landmarks (`header, nav, main, aside`) · one `h1` · skip link · visible focus on every interactive element · logical tab order · labels bound to inputs · errors announced (`aria-live="polite"`) · tables use `<th scope>` and `<caption>`/`aria-label` · dialogs trap and restore focus · no keyboard traps · touch targets ≥ 44 px · works at 200 % zoom and 320 px reflow · `axe-core` has zero serious/critical violations in Playwright smoke run (task `P15-03`).
