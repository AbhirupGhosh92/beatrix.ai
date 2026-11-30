# Proposal

Fixes #154

## Why

The owner supplied a reference resume (a plain, single-column, ATS-friendly look: centered header, ruled uppercase section headings, two-line entry headers with the location and dates flush right) and wants the resume builder to offer that look. Today only the left-aligned `classic` layout and the two-column `sidebar` layout exist, so no template can reproduce it.

## What Changes

- A new template "Traditional" using a new layout id `traditional`, enabled by default in the example config and shown in the Design tab and the live preview.
- PDF and preview: centered bold uppercase name, centered headline and one centered contact line separated by dots; section headings in bold uppercase black with a thin full-width rule; each entry as two rows (bold primary on the left with a right-aligned secondary value, then a bold second line on the left with the dates flush right); round bullets; black serif text, one column.
- DOCX: the same header, headings and entry rows, still one column with no layout tables, real heading styles and Word-default fonts.
- Markdown export and the existing templates (Classic, Modern, Sidebar) are unchanged. No change to the data model, structures or validation.

## Capabilities

### New Capabilities
<!-- none -->

### Modified Capabilities
- `resume-builder`: adds the requirement "Traditional template" (a layout in the fixed layout set with the look above).

## Impact

- Code: `src/data/resumeConfig.ts` (layout set), `src/data/resume-config.example.json`, `src/lib/resume/toPdf.ts`, `src/lib/resume/toDocx.ts`, the layout check in `src/lib/resumeConfigSanitize.ts`.
- No API, function, cloud resource, secret or data change; no new dependency.
- Rollout: a stored `cms/resume-config.json` replaces the example's `templates` array, so on an environment with a stored config an admin adds the template once in `/admin/cms`.

## Out of scope

Nested dash sub-bullets (the data model has one bullet level), a second reference format, restyling existing templates, new data fields, page-size options, the owner's resume content.
