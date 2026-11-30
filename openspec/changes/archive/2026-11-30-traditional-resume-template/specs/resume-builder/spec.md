## ADDED Requirements

### Requirement: Traditional template
The layout set SHALL include a `traditional` layout, and the example config SHALL ship an enabled template "Traditional" that uses it with a serif font and a black accent. In PDF and in the preview it SHALL be a single column: the name centered in bold capitals, the headline centered below it and the contact items centered on one line separated by dots. Section headings SHALL be bold uppercase with a thin full-width rule beneath. Markdown output and the other templates SHALL be unchanged.

#### Scenario: Picking Traditional
- **WHEN** a user selects the Traditional template
- **THEN** the live preview shows a centered header and uppercase section headings with a rule beneath

#### Scenario: PDF export
- **WHEN** a user with a valid resume picks Traditional and PDF
- **THEN** one PDF downloads with the centered header, ruled uppercase headings and two-row entries

#### Scenario: Other templates unchanged
- **WHEN** a user exports with Classic, Modern or Sidebar
- **THEN** the output is the same as before this change

#### Scenario: Stored config without the template
- **WHEN** the stored resume config lists no Traditional template
- **THEN** the builder loads normally and offers only the stored templates until an admin adds it in `/admin/cms`

### Requirement: Traditional entry rows
Under the Traditional template each repeatable entry SHALL show the organisation first, in bold on the left. The organisation and any location SHALL share the first row, the role or degree SHALL be on the second row, and dates SHALL be flush right. Bullets SHALL be indented with round marks and a blank value SHALL leave its slot empty.

#### Scenario: Role, company and location
- **WHEN** an experience entry has a role, company, location and dates
- **THEN** the company is bold on the left and the location flush right on the first row, and the role is bold on the left and the dates flush right on the second row

#### Scenario: School and degree
- **WHEN** an education entry has a school, degree and dates
- **THEN** the school and the dates share the first row and the degree is on the second row

#### Scenario: Single-line entry
- **WHEN** an entry has only one filled line and dates
- **THEN** that line and the dates share one row

#### Scenario: Entry without a secondary value or dates
- **WHEN** an entry has no secondary value or no dates
- **THEN** that slot is empty and the entry's other values stay in place

### Requirement: Traditional DOCX parity
DOCX output under the Traditional template SHALL have the same header, headings and entry rows as the PDF, in one column without layout tables, using real heading styles and Word-default fonts.

#### Scenario: DOCX export
- **WHEN** a user with a valid resume picks Traditional and DOCX
- **THEN** one DOCX downloads with the same header, headings and entry rows, in one column and with no layout tables
