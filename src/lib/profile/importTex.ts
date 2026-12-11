import { chatJson, type ChatMessage } from '../llm/client';
import type { EducationEntry, Profile, Settings, WorkEntry } from '../types';
import { isYearMonth } from './dates';

const SYSTEM_PROMPT = `You extract profile data from a LaTeX resume. Reply with one JSON object and nothing else.

Keys (omit a key when the resume has nothing for it):
- firstName, lastName, email, phone: strings
- links: { "linkedin": string, "github": string, "portfolio": string }
- work: array of { "company": string, "title": string, "location": string, "start": "YYYY-MM", "end": "YYYY-MM" or null, "description": string }
- education: array of { "school": string, "degree": string, "field": string, "start": "YYYY-MM", "end": "YYYY-MM" or null, "gpa": string }
- skills: array of strings

Rules:
- Dates are YYYY-MM. A role or degree that is still ongoing ("Present") has "end": null.
- Strip LaTeX commands from all text. Turn \\& into &, \\% into %, and -- into -.
- "description" holds the bullet points of the role, one per line, as plain text.
- Use empty strings for unknown text fields. Never invent data that is not in the resume.`;

export function buildImportPrompt(tex: string): ChatMessage[] {
  return [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: `Resume (LaTeX source):\n\n${tex}` },
  ];
}

type Raw = Record<string, unknown>;

function isRecord(value: unknown): value is Raw {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

// A date that is not YYYY-MM becomes an empty string
function yearMonth(value: unknown): string {
  const date = text(value);
  return isYearMonth(date) ? date : '';
}

function endDate(value: unknown): string | null {
  const end = text(value);
  return end === '' || /^present$/i.test(end) ? null : yearMonth(end);
}

function toWork(value: unknown): WorkEntry | null {
  if (!isRecord(value) || text(value.company) === '') return null;
  return {
    company: text(value.company),
    title: text(value.title),
    location: text(value.location),
    start: yearMonth(value.start),
    end: endDate(value.end),
    description: text(value.description),
  };
}

function toEducation(value: unknown): EducationEntry | null {
  if (!isRecord(value) || text(value.school) === '') return null;
  return {
    school: text(value.school),
    degree: text(value.degree),
    field: text(value.field),
    start: yearMonth(value.start),
    end: endDate(value.end),
    gpa: text(value.gpa),
  };
}

function entries<T>(value: unknown, convert: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  return value.map(convert).filter((item): item is T => item !== null);
}

function validate(raw: unknown): Partial<Profile> {
  if (!isRecord(raw)) throw new Error('The model did not return a JSON object');
  const profile: Partial<Profile> = {};
  for (const key of ['firstName', 'lastName', 'email', 'phone'] as const) {
    if (typeof raw[key] === 'string') profile[key] = raw[key].trim();
  }
  if (isRecord(raw.links)) {
    profile.links = {
      linkedin: text(raw.links.linkedin),
      github: text(raw.links.github),
      portfolio: text(raw.links.portfolio),
    };
  }
  if (Array.isArray(raw.work)) profile.work = entries(raw.work, toWork);
  if (Array.isArray(raw.education)) profile.education = entries(raw.education, toEducation);
  if (Array.isArray(raw.skills)) {
    profile.skills = raw.skills.map(text).filter((skill) => skill !== '');
  }
  return profile;
}

export async function importProfileFromTex(settings: Settings, tex: string): Promise<Partial<Profile>> {
  return validate(await chatJson(settings, 'autofill', buildImportPrompt(tex)));
}
