## 1. Layout id, example template and slot helper (owner: architect; merged before groups 2 and 3 start)
Files: `src/data/resumeConfig.ts`, `src/data/resume-config.example.json`, `src/lib/resume/traditionalRows.ts` (new)
- [x] 1.1 Add `'traditional'` to `TEMPLATE_LAYOUTS` and the enabled `traditional` template (D1) to the example config. Verify: `npm run typecheck`; `sanitizeResumeConfig` keeps the template.
- [x] 1.2 Write `traditionalRows(entry)` per the D2 table (pure, exported with its row type). Verify: scratch script on 3, 2, 1 and 0-line entries and a blank secondary.

## 2. PDF and preview (owner: builder-1)
Files: `src/lib/resume/toPdf.ts`
- [ ] 2.1 Add the `traditional` branch per D3 (centered header, ruled uppercase headings, two-row entries via `traditionalRows`, indented round bullets, black text); other layouts render exactly as before.
- [ ] 2.2 Verify: `npm run check`; scratch render of `toPdf` with the example Traditional template and default sample data; browser look at the Design tab preview against the owner's sample.

## 3. DOCX (owner: builder-2, parallel to group 2)
Files: `src/lib/resume/toDocx.ts`
- [ ] 3.1 Add the `traditional` handling per D4 (centered uppercase title, centered headline and contact line, Heading 1 uppercase with rule, entry rows with a right tab stop via `traditionalRows`, no tables); other layouts unchanged.
- [ ] 3.2 Verify: `npm run check`; scratch `toDocx` run, unzip `word/document.xml`, confirm no `<w:tbl>`, a tab per row and Heading1/Heading2 styles.

## 4. Docs and spec (owner: architect, last)
Files: `CLAUDE.md`, and the spec delta only if the PO amends the mapping wording
- [ ] 4.1 Add Traditional (layout, D2 slot rule, admin adds it to a stored config) to the resume builder paragraph of `CLAUDE.md`.
- [ ] 4.2 Run `npm run check`, `npm run build`, `openspec validate traditional-resume-template --strict`.
