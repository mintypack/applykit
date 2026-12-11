export type Effort = 'none' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh' | 'max';
export type TaskGroup = 'autofill' | 'answers' | 'tailoring';

export interface Settings {
  baseUrl: string; // e.g. https://openrouter.ai/api/v1
  apiKey: string;
  model: string;
  effort: Record<TaskGroup, Effort | null>; // null = not sent
  instructions: { answers: string; coverLetters: string; tailoring: string };
}

// start/end are 'YYYY-MM', end null = Present
export interface WorkEntry {
  company: string;
  title: string;
  location: string;
  start: string;
  end: string | null;
  description: string;
}
export interface EducationEntry {
  school: string;
  degree: string;
  field: string;
  start: string;
  end: string | null;
  gpa: string;
}

export interface Profile {
  firstName: string;
  lastName: string;
  preferredName: string;
  email: string;
  phone: string;
  address: { line1: string; city: string; state: string; postalCode: string; country: string };
  links: { linkedin: string; github: string; portfolio: string };
  workAuth: { authorizedUS: boolean | null; sponsorship: 'no' | 'now' | 'future' | null };
  eeo: { gender: string; race: string; hispanicLatino: string; veteran: string; disability: string }; // '' = unset
  work: WorkEntry[];
  education: EducationEntry[];
  skills: string[];
}

export interface Resume {
  id: string;
  name: string;
  isDefault: boolean;
  pdfName: string | null;
  tex: string | null;
  updatedAt: number;
}
export interface ResumePdf {
  name: string;
  type: string;
  bytes: ArrayBuffer;
} // stored form
export interface ResumePdfWire {
  name: string;
  type: string;
  base64: string;
} // message form

export type FieldKind =
  | 'text'
  | 'email'
  | 'tel'
  | 'url'
  | 'number'
  | 'date'
  | 'textarea'
  | 'select'
  | 'radio'
  | 'checkbox'
  | 'checkboxGroup'
  | 'file'
  | 'combobox';
export interface ScannedField {
  id: string; // af-<n>, stable for the life of the frame
  label: string; // resolved, whitespace collapsed, required markers removed
  kind: FieldKind;
  options: string[]; // select, radio, checkboxGroup, combobox (when listable without opening); else []
  required: boolean;
  maxLength: number | null;
  hasValue: boolean;
  section: string; // heading or group label the field sits under; '' when none or equal to the label
}

export type FillValue =
  | { kind: 'text'; text: string; alternatives?: string[] } // alternatives: other spellings to try when matching a list option
  | { kind: 'option'; option: string }
  | { kind: 'options'; options: string[] }
  | { kind: 'check'; checked: boolean }
  | { kind: 'resume' };

export type MappingResult =
  | { id: string; outcome: 'fill'; value: FillValue; path: string; review?: string } // review: filled, but listed for the user to look at
  | { id: string; outcome: 'question' }
  | { id: string; outcome: 'check'; reason: string };

export interface FilledField {
  id: string;
  label: string;
  source: 'rule' | 'llm';
}
export interface CheckItem {
  id: string;
  label: string;
  reason: string;
} // id '' = not a field (frame, captcha)
export interface QuestionItem {
  id: string;
  label: string;
  maxLength: number | null;
}
export interface FrameReport {
  filled: FilledField[];
  toCheck: CheckItem[];
  questions: QuestionItem[];
}
export interface PrepareResult {
  report: FrameReport;
  pending: ScannedField[];
}

export type Framed<T> = T & { frameId: number };
export interface ErrorLine {
  message: string;
  hint?: string;
}
export interface AutofillReport {
  filled: Framed<FilledField>[];
  toCheck: Framed<CheckItem>[];
  questions: Framed<QuestionItem>[];
  errors: ErrorLine[];
  at: number;
}

export type TestResult = { ok: true; model: string } | { ok: false; message: string; hint?: string };

// [request payload without `type`, reply]
export interface MessageMap {
  'llm:test': [object, TestResult];
  'profile:importTex': [{ tex: string }, { ok: true; profile: Partial<Profile> } | { ok: false; message: string }];
  'resume:pdf': [{ resumeId: string }, ResumePdfWire | null];
  'autofill:run': [{ tabId: number; resumeId: string | null }, AutofillReport];
  'autofill:show': [{ tabId: number; frameId: number; id: string }, null];
  'frame:prepare': [{ profile: Profile; resumeId: string | null }, PrepareResult | null]; // null = frame skipped
  'frame:apply': [{ results: MappingResult[] }, FrameReport];
  'frame:show': [{ id: string }, null];
}
export type MsgType = keyof MessageMap;
export type Msg = { [K in MsgType]: { type: K } & MessageMap[K][0] }[MsgType];
export type Reply<K extends MsgType> = MessageMap[K][1];
