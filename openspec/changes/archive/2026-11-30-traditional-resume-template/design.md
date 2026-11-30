## Context

Resumes render through one format-independent `ResumeDocument` (`src/lib/resume/model.ts`); `toPdf.ts` (also the live preview) and `toDocx.ts` consume it, branching on `template.layout` (`classic`, `sidebar`). An entry block carries `primary`, `secondary`, `details` (the first, second and remaining text/email/url/phone fields, in structure order) and `dates`. For the default structure that is Experience: role, company, location; Education: school, degree (no location); a custom structure may have any number of lines.

## Decisions

### D1. New layout id `traditional`; no model change
Add `'traditional'` to `TEMPLATE_LAYOUTS` (`src/data/resumeConfig.ts`). `sanitizeResumeConfig` already validates against that array, so the sanitizer needs no code change. The example config gets a fourth template `traditional` ("Traditional", enabled, `font: serif`, `baseSize: 11`, `accent: #000000`, `spacing: normal`). `model.ts`, validation, Markdown, `TemplateGallery` and `TemplatePreview` are untouched; the preview reuses `createPdfElement`. Rejected: adding slot fields to `Block` (touches every renderer and the model contract for one layout).

### D2. Slot mapping is a pure helper, "organisation first" (deviates from the spec wording; needs PO sign-off)
The spec says row 1 = primary | secondary, row 2 = detail | dates. Applied literally to the default Experience (role, company, location) that prints `Role | Company` / `Location | dates`, the reverse of the owner's sample (company + location, then role + dates). So `traditionalRows(entry)` in new `src/lib/resume/traditionalRows.ts` (shared by PDF and DOCX so they cannot differ) maps by how many lines the entry has:

| lines present | row 1 (bold left / right) | row 2 (bold left / right) |
|---|---|---|
| 3 or more (role, company, location) | secondary / details | primary / dates |
| 2 (school, degree) | primary / dates | secondary / empty |
| 1 | primary / dates | none |
| 0 | empty / dates | none |

This matches the sample for Experience; Education prints `School ... dates` then `Degree`. A blank value leaves its slot empty and a row with both slots empty is omitted. Rejected: literal positional mapping (wrong for the default structure); a config flag to choose the order (a new setting nobody asked for).

### D3. PDF (`toPdf.ts`)
A `template.layout === 'traditional'` branch beside `sidebar`/classic, same page (A4, margin 40), one column:
- name: bold, uppercase, centered, `baseSize * 1.8`; headline centered bold `baseSize * 1.3`; contact items centered on one line joined with ` • `, regular.
- section heading: bold uppercase (also for serif), `baseSize * 1.1`, `borderBottomWidth: 1` full width.
- entry rows: `View` row with `justifyContent: space-between`; left cell `flex: 1`, bold, `paddingRight: 8`; right cell bold too (location and dates, as in the sample). Row 1 and row 2 stay with the first bullet block (`wrap: false`).
- bullets: the existing round `•` bullet, indented 14pt under the rows; paragraph, labelled and inline-list blocks reuse the existing renderers.
- all text uses the template accent (black in the example), no grey.
Existing layouts are gated off this branch and must render as before.

### D4. DOCX (`toDocx.ts`)
One column, no tables. Header: Title paragraph centered and uppercase (`allCaps`), headline and contact paragraphs centered. Headings: real Heading 1, `allCaps` and the existing bottom border (also for serif) when the layout is `traditional`. Entry rows: one paragraph per row with a right tab stop at `TEXT_WIDTH` and a `\t` between left and right text, row 1 as Heading 2 with bold runs (like the existing entry title), row 2 a bold normal paragraph; bullets use the existing `BULLETS` list (left 360 / hanging 240 already indents them). Title, heading and run colors come from the template accent; Word-default fonts as before.

### D5. Rollout
No data, API, function or config-schema change. A stored `resume-config.json` replaces the example's `templates` array, so an existing environment gets the template once an admin adds it in `/admin/cms` (spec scenario "Stored config without the template"; say so in the PR).

### D6. Verification without a test runner
Builders run `npm run check` and a scratch script (scratchpad, never committed) that builds a `ResumeDocument` from the default structure with `sampleData`, calls `traditionalRows` on the four shapes of D2 and renders `toPdf` / `toDocx` without throwing. The Tester checks the preview, PDF and DOCX in the browser.

## Risks
- The D2 rule is a convention: a custom structure ordered differently prints its lines in the order the table gives. Documented in CLAUDE.md.
- A long left text in DOCX wraps and pushes the right text to the next line, as the existing entry title already does.
