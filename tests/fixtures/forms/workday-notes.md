# Workday notes

Observed on one live Workday tenant (renamed Acme) on 2026-12-10 and 2026-12-11, and on a second tenant on 2026-12-11 where a note says so. Each note says how it was seen.

## Pages

- The apply flow has six steps: My Information, My Experience, Application Questions 1 of 2, Application Questions 2 of 2, Voluntary Disclosures, Review. `progressBarActiveStep` holds the current step's text.
- The page container is `applyFlowPage`. `pageFooterNextButton` reads "Save and Continue", and `pageFooterBackButton` reads "Back".
- The address keeps `?source=LinkedIn` when the page moves from `applyManually` to `apply`.
- Each field sits in `data-automation-id="formField-<name>"`. Row fields carry a counter in their ids (`workExperience-6--startDate`, `education-15--degree`) that changes with every Add. Find them by the `formField-` name inside the row, never by id.

## Dropdown button (`button[aria-haspopup="listbox"]`)

- Used for: How Did You Hear About Us? (`formField-source`, 21 options plus "Select One"), Country, State (`formField-countryRegion`, 62 options), Phone Device Type, Degree (26 options), every Yes/No question, gender, race/ethnicity, Hispanic or Latino, veteran status.
- A click on the button opens a `ul[role="listbox"]` of `li[role="option"]`. The first option is "Select One".
- The button's text is the current value. Its aria-label is "<label> <value> Required".
- The list is flat on this tenant. No category levels were seen.
- Escape on the focused button closed the open list.

## Multiselect search (`data-uxi-widget-type="multiselect"`)

- Used for: School (`formField-school`), Field of Study (`formField-fieldOfStudy`), Country Phone Code (`formField-countryPhoneCode`).
- The search input has placeholder "Search". Typing alone shows nothing. Enter in that input runs the search (seen with real keystrokes).
- Results are `role="option"` elements with `data-automation-id="menuItem"`. Matching is loose: "Stanford" returned "Disted-Stamford College", "Sanford Medical Center", and several identical "Sanford-Brown College" rows. Only an exact, unique text match may be chosen.
- A chosen value shows as a pill: `ul[data-automation-id="selectedItemList"]`, then `li[data-automation-id="menuItem"]`, then `div[id^="pill-"]` with aria-label "<value>, press delete to clear value." (captured in workday-phonecode-pill.html). The pill element has `role="option"`, so a pill counts as an option when nothing is open.
- `promptAriaInstruction` reads "1 item selected, <value>" when a pill exists.
- Escape closed the result list.
- Live check (Task 4b): a synthetic keydown with only key 'Enter' did not run the search; the owner had to type and press Enter. The fix focuses the input and sends keydown, keypress and keyup with key 'Enter', code 'Enter', keyCode and which 13; confirmed on the second tenant on 2026-12-11, where it ran the search.
- Live check (second tenant, 2026-12-11, School): after Enter showed the results, the first row was highlighted (`aria-selected="true"`, and the listbox's `aria-activedescendant`) but not checked (aria-label "<value> not checked"). A second synthetic Enter did not commit it. A `pointerdown, mousedown, mouseup, click` sequence on the row (`[role=option][data-automation-id=menuItem]`) committed nothing and left the list open. The same sequence on the row's `[data-automation-id="promptLeafNode"]` committed it: the pill appeared and the list closed.
- Live check (second tenant, 2026-12-11, Field of Study): the search "Computer Science" with the same synthetic Enter showed no result list. Workday committed the pill "Computer and Information Science" straight away, so Enter can pick a single result by itself, with text other than what was typed.

## Rows (My Experience)

- The sections are Work Experience, Education, Certifications, Resume/CV. There was no Websites section on the first tenant; the second tenant has one.
- On the second tenant (2026-12-11) My Experience has Work Experience, Education (school, degree, fieldOfStudy, gradeAverage; no year fields), Skills (a multiselect `formField-skills`), Resume/CV and Websites.
- Each section has one `data-automation-id="add-button"` with the text "Add" inside `[aria-labelledby="<Section>-section"]` (`Work-Experience-section`, `Education-section`, `Certifications-section`). The button has no `type` attribute.
- A synthetic `.click()` on Add added a row. Each row has a "Delete" button with no automation id and no aria-label.
- Work row fields: jobTitle, companyName, location, currentlyWorkHere (checkbox), startDate, endDate, roleDescription (textarea).
- Education row fields: school (multiselect), degree (dropdown button), fieldOfStudy (multiselect), firstYearAttended, lastYearAttended.
- From and To dates are `role="group"` month/year parts with a hidden "current value is MM/YYYY" readout.
- Live check (Kohl's tenant, 2026-12-11, Work Experience dates): each part (`dateSectionMonth-input`, `dateSectionYear-input`, `role="spinbutton"`) is a React input with onChange, onFocus, onBlur and onKeyDown. The native setter plus plain `input`, `change` and `blur` events showed "3" and "2023" and the readout "current value is 3/2023", yet Save and Continue still reported "The field From is required and must have a value." React's onBlur listens to `focusout`, which a plain `Event('blur')` never triggers. `focus()` on the part, the native setter, `input`, then `focus()` on the next part and a final `blur()` on the last made Save and Continue stop flagging From.
- The Education section says to enter "Not Applicable" when there is no school.
- Websites (second tenant, 2026-12-11, captured in workday-websites.html): `[aria-labelledby="Websites-section"]` holds one panel per website, `Websites-<n>-panel`, each with a "Delete" button and a `formField-url` text input. The add-button reads "Add" with no rows and "Add Another" with rows (Work Experience and Education read the same way on this tenant). A synthetic `.click()` on it added a "Websites 2" panel with a new `formField-url` input. Native setter plus `input`, `change` and `blur` kept the value. The panel's Delete button removed it.
- An uploaded resume shows `file-upload-item-name`, `file-upload-successful`, and a `delete-file` button labelled "Delete <file name>".

## Questions and disclosures

- All Yes/No questions are dropdown buttons with "Select One", "Yes", "No". The accommodation, start date and pay questions are textareas.
- Long question text is in `richText` blocks inside the legend. Over 200 characters was replaced with "Long text removed." in the captures.
- This tenant asks no sponsorship question.
- Terms: `formField-acceptTermsAndAgreements` holds an `input[type=checkbox]` whose own `label[for]` reads "I agree to the Terms & Conditions and Privacy Policy". The group heading reads "Terms and Conditions".
- A second tenant's terms box reads "I have read and agree to the Terms and Conditions ...", observed 2026-12-11.

## Navigation

- A synthetic `.click()` on `pageFooterNextButton` moved My Information to My Experience. On My Experience a synthetic click did nothing, and a real mouse click moved on. Applykit never clicks this button.

## Not observed

These were not checked during capture. Code uses the Plan 1 generic behaviour for them, and the owner checks them live in Task 4b:

- whether an untrusted `pointerdown, mousedown, mouseup, click` sequence opens a dropdown (a plain synthetic `.click()` did open Degree, State, the source list and gender);
- which element has focus while a list is open;
- whether Escape or blur changes a dropdown's value;
- what an option click commits: trigger text, list closing, pill appearing;
- how the bare `input[type=text]` beside each dropdown is hidden on the live page;
- whether ticking "I currently work here" hides To.
