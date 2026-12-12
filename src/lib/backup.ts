import { browser } from 'wxt/browser';
import { ANSWER_LOG_KEY, getAnswerLog, type AnswerLogEntry } from './storage/answerLog';
import { listApplications, notifyApplicationsChanged } from './storage/applications';
import { replaceStores } from './storage/db';
import { getMaster, MASTER_KEY, type Master } from './storage/master';
import { getMemory, MEMORY_KEY, REMEMBERED_KEY } from './storage/memory';
import { getProfile, PROFILE_KEY } from './storage/profile';
import { getResumePdfWire, listResumes } from './storage/resumes';
import { getSettings, SETTINGS_KEY } from './storage/settings';
import { isStatus } from './tracker/status';
import type { Application, Memory, Profile, Resume, ResumePdf, ResumePdfWire, Settings } from './types';

const FORMAT = 'applykit-backup';
const VERSION = 1;

const KEYS = ['version', 'exportedAt', 'profile', 'settings', 'master', 'memory', 'answerLog', 'resumes', 'applications'] as const;

export interface Backup {
  format: typeof FORMAT;
  version: typeof VERSION;
  exportedAt: number;
  profile: Profile;
  settings: Settings;
  master: Master;
  memory: Memory;
  answerLog: AnswerLogEntry[];
  resumes: (Resume & { pdf: ResumePdfWire | null })[];
  applications: Application[];
}

export async function makeBackup(options: { includeApiKey: boolean }): Promise<Backup> {
  const settings = await getSettings();
  const resumes = await listResumes();
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: Date.now(),
    profile: await getProfile(),
    settings: options.includeApiKey ? settings : { ...settings, apiKey: '' },
    master: await getMaster(),
    memory: await getMemory(),
    answerLog: await getAnswerLog(),
    resumes: await Promise.all(resumes.map(async (resume) => ({ ...resume, pdf: await getResumePdfWire(resume.id) }))),
    applications: await listApplications(),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function damaged(key: string): Error {
  return new Error(`The backup's ${key} is damaged`);
}

// Decodes base64 into bytes; null when the text is not base64
function fromBase64(base64: string): ArrayBuffer | null {
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

// Reads one backed-up PDF into its stored form; undefined when it is damaged
function readPdf(pdf: unknown): ResumePdf | null | undefined {
  if (pdf === null || pdf === undefined) return null;
  if (!isRecord(pdf) || typeof pdf.name !== 'string' || typeof pdf.type !== 'string' || typeof pdf.base64 !== 'string') return undefined;
  const bytes = fromBase64(pdf.base64);
  return bytes ? { name: pdf.name, type: pdf.type, bytes } : undefined;
}

function isStringOrNull(value: unknown): boolean {
  return value === null || typeof value === 'string';
}

function isArrayOf(value: unknown, check: (item: unknown) => boolean): boolean {
  return Array.isArray(value) && value.every(check);
}

// The resume's id and decoded PDF; null when the resume is damaged
function readResume(resume: unknown): { id: string; pdf: ResumePdf | null } | null {
  if (
    !isRecord(resume) ||
    typeof resume.id !== 'string' ||
    typeof resume.name !== 'string' ||
    typeof resume.isDefault !== 'boolean' ||
    !isStringOrNull(resume.pdfName) ||
    !isStringOrNull(resume.tex) ||
    typeof resume.updatedAt !== 'number' ||
    (resume.text !== undefined && typeof resume.text !== 'string')
  ) {
    return null;
  }
  const pdf = readPdf(resume.pdf);
  return pdf === undefined ? null : { id: resume.id, pdf };
}

function isStatusChange(value: unknown): boolean {
  return isRecord(value) && isStatus(value.status) && typeof value.date === 'string';
}

function isKeyword(value: unknown): boolean {
  return isRecord(value) && typeof value.term === 'string' && isArrayOf(value.variants, (variant) => typeof variant === 'string');
}

function isKeywords(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.title === 'string' &&
    typeof value.company === 'string' &&
    typeof value.location === 'string' &&
    isArrayOf(value.high, isKeyword) &&
    isArrayOf(value.low, isKeyword)
  );
}

function isPosting(value: unknown): boolean {
  return isRecord(value) && typeof value.title === 'string' && typeof value.text === 'string';
}

function isAppliedResume(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.resumeId === 'string' &&
    typeof value.name === 'string' &&
    (value.score === null || typeof value.score === 'number')
  );
}

function isGivenAnswer(value: unknown): boolean {
  return isRecord(value) && typeof value.question === 'string' && typeof value.answer === 'string' && typeof value.at === 'number';
}

function isApplication(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const strings = ['id', 'title', 'company', 'location', 'jobType', 'source', 'postingUrl', 'applicationUrl', 'statusDate', 'notes'];
  return (
    strings.every((key) => typeof value[key] === 'string') &&
    isStatus(value.status) &&
    isArrayOf(value.history, isStatusChange) &&
    isStringOrNull(value.appliedDate) &&
    typeof value.archived === 'boolean' &&
    isStringOrNull(value.dateArchived) &&
    (value.posting === null || isPosting(value.posting)) &&
    (value.keywords === null || isKeywords(value.keywords)) &&
    (value.resume === null || isAppliedResume(value.resume)) &&
    isArrayOf(value.answers, isGivenAnswer) &&
    typeof value.createdAt === 'number' &&
    typeof value.updatedAt === 'number'
  );
}

// Checks every section and decodes every PDF; throws an Error naming the first problem
function readBackup(data: unknown): { backup: Backup; pdfs: [string, ResumePdf][] } {
  if (!isRecord(data) || data.format !== FORMAT) throw new Error("This isn't an Applykit backup");
  if (typeof data.version === 'number' && data.version > VERSION) throw new Error('This backup is from a newer Applykit');
  for (const key of KEYS) {
    if (data[key] === undefined) throw new Error(`The backup is missing ${key}`);
  }
  if (data.version !== VERSION) throw damaged('version');
  if (typeof data.exportedAt !== 'number') throw damaged('exportedAt');
  if (!isRecord(data.profile)) throw damaged('profile');
  const { skills } = data.profile;
  if (!Array.isArray(skills) || !skills.every((skill) => typeof skill === 'string')) throw damaged('profile');
  if (!isRecord(data.settings) || typeof data.settings.baseUrl !== 'string') throw damaged('settings');
  if (!isRecord(data.master) || typeof data.master.text !== 'string') throw damaged('master');
  if (!isRecord(data.memory) || !Array.isArray(data.memory.notes) || !Array.isArray(data.memory.answers)) throw damaged('memory');
  if (!Array.isArray(data.answerLog)) throw damaged('answerLog');
  if (!Array.isArray(data.resumes)) throw damaged('resumes');
  if (!Array.isArray(data.applications)) throw damaged('applications');

  data.applications.forEach((app, index) => {
    if (!isApplication(app)) throw new Error(`Job ${index + 1} in the backup is damaged`);
  });
  const pdfs: [string, ResumePdf][] = [];
  data.resumes.forEach((entry, index) => {
    const resume = readResume(entry);
    if (!resume) throw new Error(`Resume ${index + 1} in the backup is damaged`);
    if (resume.pdf) pdfs.push([resume.id, resume.pdf]);
  });
  return { backup: data as unknown as Backup, pdfs };
}

export function validateBackup(data: unknown): Backup {
  return readBackup(data).backup;
}

function hasApiKey(backup: Backup): boolean {
  return typeof backup.settings.apiKey === 'string' && backup.settings.apiKey !== '';
}

// True when the backup has no key and points at another endpoint, so the current key is not carried over to it
export function dropsApiKey(backup: Backup, current: Settings): boolean {
  return !hasApiKey(backup) && backup.settings.baseUrl !== current.baseUrl;
}

// The key to store: the backup's own, else the current one only when the endpoint is unchanged
function restoredApiKey(backup: Backup, current: Settings): string {
  if (hasApiKey(backup)) return backup.settings.apiKey;
  return dropsApiKey(backup, current) ? '' : current.apiKey;
}

// Replaces every stored section with the backup's; nothing is written when the backup is damaged
export async function restoreBackup(data: unknown): Promise<{ applications: number; resumes: number }> {
  const { backup, pdfs } = readBackup(data);
  const settings: Settings = { ...backup.settings, apiKey: restoredApiKey(backup, await getSettings()) };
  const master: Master = {
    text: backup.master.text,
    updatedAt: typeof backup.master.updatedAt === 'number' ? backup.master.updatedAt : Date.now(),
  };
  const local = {
    [PROFILE_KEY]: backup.profile,
    [SETTINGS_KEY]: settings,
    [MASTER_KEY]: master,
    [MEMORY_KEY]: backup.memory,
    [ANSWER_LOG_KEY]: backup.answerLog,
  };
  const resumes = backup.resumes.map((entry) => {
    const resume: Resume & { pdf?: ResumePdfWire | null } = { ...entry };
    delete resume.pdf;
    return resume;
  });

  await replaceStores({ resumes, pdfs, applications: backup.applications });
  await browser.storage.local.set(local);
  await browser.storage.session.remove(REMEMBERED_KEY);
  notifyApplicationsChanged('restored');
  return { applications: backup.applications.length, resumes: resumes.length };
}
