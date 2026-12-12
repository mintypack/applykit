import { useEffect, useId, useRef, useState } from 'react';
import { browser } from 'wxt/browser';
import { send } from '@/lib/messaging';
import { isYearMonth } from '@/lib/profile/dates';
import { getProfile, PROFILE_KEY, saveProfile } from '@/lib/storage/profile';
import type { EducationEntry, Profile, WorkEntry } from '@/lib/types';
import { messageOf } from '@/lib/errors';

interface TextFieldProps {
  label: string;
  value: string;
  onChange: (value: string) => void;
  onBlur: () => void;
  type?: string;
  list?: string;
}

const JOB_SOURCES = ['LinkedIn', 'Indeed', 'Handshake', 'Company website', 'Referral'];

function TextField({ label, value, onChange, onBlur, type = 'text', list }: TextFieldProps) {
  return (
    <label className="field">
      <span>{label}</span>
      <input type={type} list={list} value={value} onChange={(e) => onChange(e.target.value)} onBlur={onBlur} />
    </label>
  );
}

const DATE_HINT = 'Use YYYY-MM, like 2024-06';

// Passes on only an empty or YYYY-MM date; other text stays in the box with a hint and is never saved
function DateField({ label, value, onChange, onBlur }: Omit<TextFieldProps, 'type' | 'list'>) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="text"
        placeholder="YYYY-MM"
        value={draft ?? value}
        onChange={(e) => {
          const text = e.target.value.trim();
          if (text === '' || isYearMonth(text)) {
            setDraft(null);
            onChange(text);
          } else {
            setDraft(e.target.value);
          }
        }}
        onBlur={onBlur}
      />
      {draft !== null && <small>{DATE_HINT}</small>}
    </div>
  );
}

const DECLINE = 'Prefer not to say';

// Standard US self-identification wording, so site options match the stored value
const EEO_FIELDS: { key: keyof Profile['eeo']; label: string; choices: string[] }[] = [
  { key: 'gender', label: 'Gender', choices: ['Male', 'Female', 'Non-binary', DECLINE] },
  {
    key: 'race',
    label: 'Race',
    choices: [
      'American Indian or Alaska Native',
      'Asian',
      'Black or African American',
      'Native Hawaiian or Other Pacific Islander',
      'White',
      'Two or More Races',
      DECLINE,
    ],
  },
  { key: 'hispanicLatino', label: 'Hispanic or Latino', choices: ['Yes', 'No', DECLINE] },
  {
    key: 'veteran',
    label: 'Veteran status',
    choices: [
      'I am not a protected veteran',
      'I identify as one or more of the classifications of protected veteran',
      DECLINE,
    ],
  },
  {
    key: 'disability',
    label: 'Disability status',
    choices: ['Yes, I have a disability (or previously had a disability)', 'No, I do not have a disability', DECLINE],
  },
];

// A stored value outside the choices stays selectable so it is never dropped
function ChoiceSelect({ label, choices, value, onChange }: { label: string; choices: string[]; value: string; onChange: (value: string) => void }) {
  const options = value !== '' && !choices.includes(value) ? [...choices, value] : choices;
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not set</option>
        {options.map((choice) => (
          <option key={choice} value={choice}>
            {choice}
          </option>
        ))}
      </select>
    </label>
  );
}

const EMPTY_WORK: WorkEntry = { company: '', title: '', location: '', start: '', end: null, description: '' };
const EMPTY_EDUCATION: EducationEntry = { school: '', degree: '', field: '', start: '', end: null, gpa: '' };

type TriState = boolean | null;

function triToValue(value: TriState): string {
  return value === null ? '' : value ? 'yes' : 'no';
}

function valueToTri(value: string): TriState {
  return value === '' ? null : value === 'yes';
}

function TriSelect({ label, value, onChange }: { label: string; value: TriState; onChange: (value: TriState) => void }) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={triToValue(value)} onChange={(e) => onChange(valueToTri(e.target.value))}>
        <option value="">Not set</option>
        <option value="yes">Yes</option>
        <option value="no">No</option>
      </select>
    </label>
  );
}

function toSponsorship(value: string): Profile['workAuth']['sponsorship'] {
  return value === 'no' || value === 'now' || value === 'future' ? value : null;
}

// Fill only the scalar and link fields that are still empty
function fillEmpty(current: Profile, imported: Partial<Profile>): Profile {
  const next = structuredClone(current);
  for (const key of ['firstName', 'lastName', 'email', 'phone'] as const) {
    if (next[key] === '' && imported[key]) next[key] = imported[key];
  }
  for (const key of ['linkedin', 'github', 'portfolio'] as const) {
    const value = imported.links?.[key];
    if (next.links[key] === '' && value) next.links[key] = value;
  }
  return next;
}

export function ProfileForm() {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [skillsText, setSkillsText] = useState('');
  const [pending, setPending] = useState<Partial<Profile> | null>(null);
  const [importError, setImportError] = useState('');
  const fileInput = useRef<HTMLInputElement>(null);
  const latest = useRef<Profile | null>(null);
  const written = useRef<string | null>(null);

  // A profile written elsewhere, such as by a restore, replaces the one on screen; this form's own writes are skipped
  useEffect(() => {
    const load = () =>
      void getProfile().then((loaded) => {
        setProfile(loaded);
        setSkillsText(loaded.skills.join(', '));
      });
    load();
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      const change = changes[PROFILE_KEY];
      if (area === 'local' && change && JSON.stringify(change.newValue) !== written.current) load();
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => browser.storage.onChanged.removeListener(onChanged);
  }, []);

  if (!profile) return null;
  // Read after awaits, when the closed-over profile may be stale
  latest.current = profile;

  const write = (next: Profile) => {
    written.current = JSON.stringify(next);
    void saveProfile(next);
  };
  const commit = (next: Profile) => {
    setProfile(next);
    write(next);
  };
  const save = () => write(profile);
  const edit = (change: (draft: Profile) => void) => {
    const next = structuredClone(profile);
    change(next);
    setProfile(next);
    return next;
  };

  const importFile = async (file: File) => {
    setImportError('');
    setPending(null);
    try {
      const reply = await send('profile:importTex', { tex: await file.text() });
      if (!reply.ok) {
        setImportError(reply.message);
        return;
      }
      commit(fillEmpty(latest.current ?? profile, reply.profile));
      const lists: Partial<Profile> = {};
      if (reply.profile.work?.length) lists.work = reply.profile.work;
      if (reply.profile.education?.length) lists.education = reply.profile.education;
      if (reply.profile.skills?.length) lists.skills = reply.profile.skills;
      if (Object.keys(lists).length > 0) setPending(lists);
    } catch (e) {
      setImportError(messageOf(e));
    }
  };

  const replaceLists = () => {
    if (!pending) return;
    const next = structuredClone(latest.current ?? profile);
    if (pending.work) next.work = pending.work;
    if (pending.education) next.education = pending.education;
    if (pending.skills) {
      next.skills = pending.skills;
      setSkillsText(pending.skills.join(', '));
    }
    commit(next);
    setPending(null);
  };

  const field = (label: string, read: (p: Profile) => string, write: (p: Profile, value: string) => void, type?: string) => (
    <TextField
      label={label}
      type={type}
      value={read(profile)}
      onChange={(value) => edit((draft) => write(draft, value))}
      onBlur={save}
    />
  );
  const dateField = (label: string, read: (p: Profile) => string, write: (p: Profile, value: string) => void) => (
    <DateField label={label} value={read(profile)} onChange={(value) => edit((draft) => write(draft, value))} onBlur={save} />
  );

  return (
    <div className="stack">
      <section className="section">
        <h2>Import</h2>
        <div className="row">
          <button type="button" className="btn" onClick={() => fileInput.current?.click()}>
            Import from resume .tex
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".tex"
            hidden
            data-testid="import-file"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void importFile(file);
            }}
          />
        </div>
        {importError && <p className="status bad">{importError}</p>}
        {pending && (
          <div className="confirm">
            <p>Replace work history, education, and skills with what's in this file?</p>
            <div className="row">
              <button type="button" className="btn" onClick={replaceLists}>
                Replace
              </button>
              <button type="button" className="btn quiet" onClick={() => setPending(null)}>
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="section">
        <h2>Contact</h2>
        <div className="grid2">
          {field('First name', (p) => p.firstName, (p, v) => (p.firstName = v))}
          {field('Last name', (p) => p.lastName, (p, v) => (p.lastName = v))}
        </div>
        {field('Preferred name', (p) => p.preferredName, (p, v) => (p.preferredName = v))}
        {field('Email', (p) => p.email, (p, v) => (p.email = v), 'email')}
        {field('Phone', (p) => p.phone, (p, v) => (p.phone = v), 'tel')}
        <TextField
          label="Where I usually find jobs"
          list="job-source-options"
          value={profile.jobSource}
          onChange={(value) => edit((draft) => (draft.jobSource = value))}
          onBlur={save}
        />
        <datalist id="job-source-options">
          {JOB_SOURCES.map((source) => (
            <option key={source} value={source} />
          ))}
        </datalist>
      </section>

      <section className="section">
        <h2>Address</h2>
        {field('Address line', (p) => p.address.line1, (p, v) => (p.address.line1 = v))}
        <div className="grid2">
          {field('City', (p) => p.address.city, (p, v) => (p.address.city = v))}
          {field('State', (p) => p.address.state, (p, v) => (p.address.state = v))}
          {field('Postal code', (p) => p.address.postalCode, (p, v) => (p.address.postalCode = v))}
          {field('Country', (p) => p.address.country, (p, v) => (p.address.country = v))}
        </div>
      </section>

      <section className="section">
        <h2>Links</h2>
        {field('LinkedIn', (p) => p.links.linkedin, (p, v) => (p.links.linkedin = v), 'url')}
        {field('GitHub', (p) => p.links.github, (p, v) => (p.links.github = v), 'url')}
        {field('Portfolio', (p) => p.links.portfolio, (p, v) => (p.links.portfolio = v), 'url')}
      </section>

      <section className="section">
        <h2>Work authorization</h2>
        <TriSelect
          label="Authorized to work in the US"
          value={profile.workAuth.authorizedUS}
          onChange={(value) => commit(edit((draft) => (draft.workAuth.authorizedUS = value)))}
        />
        <label className="field">
          <span>Sponsorship</span>
          <select
            value={profile.workAuth.sponsorship ?? ''}
            onChange={(e) => commit(edit((draft) => (draft.workAuth.sponsorship = toSponsorship(e.target.value))))}
          >
            <option value="">Not set</option>
            <option value="no">No, never</option>
            <option value="now">Yes, I need it now</option>
            <option value="future">Not now, but in the future (OPT, STEM OPT)</option>
          </select>
        </label>
      </section>

      <section className="section">
        <h2>Demographics</h2>
        {EEO_FIELDS.map(({ key, label, choices }) => (
          <ChoiceSelect
            key={key}
            label={label}
            choices={choices}
            value={profile.eeo[key]}
            onChange={(value) => commit(edit((draft) => (draft.eeo[key] = value)))}
          />
        ))}
      </section>

      <section className="section">
        <h2>Work history</h2>
        {profile.work.map((entry, index) => (
          <div className="card" key={index}>
            {field('Company', (p) => p.work[index]?.company ?? '', (p, v) => update(p.work, index, 'company', v))}
            {field('Title', (p) => p.work[index]?.title ?? '', (p, v) => update(p.work, index, 'title', v))}
            {field('Location', (p) => p.work[index]?.location ?? '', (p, v) => update(p.work, index, 'location', v))}
            <div className="grid2">
              {dateField('Start', (p) => p.work[index]?.start ?? '', (p, v) => update(p.work, index, 'start', v))}
              {dateField('End (empty is Present)', (p) => p.work[index]?.end ?? '', (p, v) => (p.work[index]!.end = v || null))}
            </div>
            <label className="field">
              <span>Description</span>
              <textarea
                rows={4}
                value={entry.description}
                onChange={(e) => edit((draft) => update(draft.work, index, 'description', e.target.value))}
                onBlur={save}
              />
            </label>
            <div className="row">
              <button
                type="button"
                className="btn quiet"
                onClick={() => commit(edit((draft) => draft.work.splice(index, 1)))}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
        <div className="row">
          <button type="button" className="btn" onClick={() => commit(edit((draft) => draft.work.push({ ...EMPTY_WORK })))}>
            Add work entry
          </button>
        </div>
      </section>

      <section className="section">
        <h2>Education</h2>
        {profile.education.map((entry, index) => (
          <div className="card" key={index}>
            {field('School', (p) => p.education[index]?.school ?? '', (p, v) => update(p.education, index, 'school', v))}
            {field('Degree', (p) => p.education[index]?.degree ?? '', (p, v) => update(p.education, index, 'degree', v))}
            {field('Field of study', (p) => p.education[index]?.field ?? '', (p, v) => update(p.education, index, 'field', v))}
            <div className="grid2">
              {dateField('Start', (p) => p.education[index]?.start ?? '', (p, v) => update(p.education, index, 'start', v))}
              {dateField('End (empty is Present)', (p) => p.education[index]?.end ?? '', (p, v) => (p.education[index]!.end = v || null))}
            </div>
            {field('GPA', (p) => p.education[index]?.gpa ?? '', (p, v) => update(p.education, index, 'gpa', v))}
            <div className="row">
              <button
                type="button"
                className="btn quiet"
                onClick={() => commit(edit((draft) => draft.education.splice(index, 1)))}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
        <div className="row">
          <button
            type="button"
            className="btn"
            onClick={() => commit(edit((draft) => draft.education.push({ ...EMPTY_EDUCATION })))}
          >
            Add education entry
          </button>
        </div>
      </section>

      <section className="section">
        <h2>Skills</h2>
        <TextField
          label="Skills, comma separated"
          value={skillsText}
          onChange={setSkillsText}
          onBlur={() =>
            commit({
              ...profile,
              skills: skillsText
                .split(',')
                .map((skill) => skill.trim())
                .filter((skill) => skill !== ''),
            })
          }
        />
      </section>
    </div>
  );
}

// Set one string field on the entry at index
function update<T extends WorkEntry | EducationEntry>(entries: T[], index: number, key: keyof T, value: string) {
  const entry = entries[index];
  if (entry) (entry[key] as string) = value;
}
