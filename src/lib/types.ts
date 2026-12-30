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
  jobSource: string; // where the applicant usually finds jobs, '' = unset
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
  text?: string; // undefined until extracted, '' when nothing readable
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
  | 'combobox'
  | 'monthYear';
export interface ScannedField {
  id: string; // af-<n>, stable for the life of the frame
  label: string; // resolved, whitespace collapsed, required markers removed
  kind: FieldKind;
  options: string[]; // select, radio, checkboxGroup, combobox (when listable without opening); else []
  required: boolean;
  maxLength: number | null;
  hasValue: boolean;
  section: string; // heading or group label the field sits under; '' when none or equal to the label
  typeable: boolean; // the first element is an input, so a combobox can be filtered by typing
}

export type FillValue =
  // alternatives: other spellings to try when matching a list option
  // within: regions that let "City, Region, Country" options match a text that names the city alone
  | { kind: 'text'; text: string; alternatives?: string[]; within?: string[] }
  | { kind: 'option'; option: string }
  | { kind: 'options'; options: string[] }
  | { kind: 'check'; checked: boolean }
  | { kind: 'resume' };

export type MappingResult =
  | { id: string; outcome: 'fill'; value: FillValue; path: string; review?: string; source?: 'saved' } // review: filled, but listed for the user to look at
  | { id: string; outcome: 'question' }
  | { id: string; outcome: 'check'; reason: string };

// section and kind let the background rebuild a saved-answer key and re-check a learned answer
export interface FilledField {
  id: string;
  label: string;
  section: string;
  kind?: FieldKind;
  source: 'rule' | 'llm' | 'saved';
}
export interface CheckItem {
  id: string;
  label: string;
  section: string;
  kind?: FieldKind;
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

export interface MemoryNote {
  id: string;
  text: string;
  source: 'style' | 'manual';
  at: number;
}
export interface SavedAnswer {
  id: string;
  question: string;
  section: string;
  key: string;
  answer: string;
  at: number;
}
export interface Memory {
  notes: MemoryNote[];
  answers: SavedAnswer[];
}
export interface RememberedEntry {
  undoId: string;
  text: string;
  at: number;
  undo:
    | { kind: 'answer'; key: string; previous: SavedAnswer | null }
    | { kind: 'note'; id: string }
    | { kind: 'merge'; previousStyleNotes: MemoryNote[] };
}

export type FillOutcome = { ok: true } | { ok: false; reason: string };

export interface Posting {
  url: string;
  title: string;
  text: string;
  at: number;
}
export type DraftReply = { ok: true; text: string; unverified: string[] } | { ok: false; message: string; hint?: string };

export type TestResult = { ok: true; model: string } | { ok: false; message: string; hint?: string };

export type MemoryReply = { ok: true } | { ok: false; message: string };

// [request payload without `type`, reply]
export interface MessageMap {
  'llm:test': [object, TestResult];
  'profile:importTex': [{ tex: string }, { ok: true; profile: Partial<Profile> } | { ok: false; message: string }];
  'resume:pdf': [{ resumeId: string }, ResumePdfWire | null];
  'autofill:run': [{ tabId: number; resumeId: string | null }, AutofillReport];
  'autofill:show': [{ tabId: number; frameId: number; id: string }, null];
  'frame:prepare': [{ profile: Profile; resumeId: string | null; frameId: number }, PrepareResult | null]; // null = frame skipped
  'frame:followUp': [{ profile: Profile; resumeId: string | null }, PrepareResult | null]; // fields that appeared since the last prepare
  'frame:apply': [{ results: MappingResult[] }, FrameReport]; // sent to every prepared frame, results may be empty
  'frame:show': [{ id: string }, null];
  'frame:insert': [{ id: string; text: string }, FillOutcome];
  'memory:learnAnswer': [{ frameId: number; id: string; answer: string }, null];
  'memory:undo': [{ undoId: string }, null];
  'memory:dismiss': [{ undoId: string }, null];
  'memory:addNote': [{ text: string; source: 'manual' }, MemoryReply];
  'memory:updateNote': [{ id: string; text: string }, MemoryReply];
  'memory:deleteNote': [{ id: string }, MemoryReply];
  'memory:saveAnswer': [{ id: string; answer: string }, MemoryReply];
  'memory:deleteAnswer': [{ id: string }, MemoryReply];
  'page:text': [object, { title: string; text: string }];
  'posting:capture': [{ tabId: number; force: boolean }, Posting | null];
  'posting:paste': [{ tabId: number; text: string }, Posting];
  'draft:make': [{ tabId: number; question: string; maxLength: number | null; note: string | null }, DraftReply];
  'draft:insert': [
    { tabId: number; frameId: number; id: string; question: string; text: string; draft: string },
    { ok: true } | { ok: false; message: string },
  ];
  'draft:open': [{ id: string }, { opened: boolean }];
  'match:keywords': [{ tabId: number }, KeywordsReply];
}
export type MsgType = keyof MessageMap;
export type Msg = { [K in MsgType]: { type: K } & MessageMap[K][0] }[MsgType];
export type Reply<K extends MsgType> = MessageMap[K][1];

export type ActiveStatus = 'Saved' | 'Applied' | 'Screening' | 'Interviewing' | 'Offer';
export type ClosedStatus = 'Rejected' | 'Ghosted' | 'Withdrawn' | 'Accepted';
export type Status = ActiveStatus | ClosedStatus;

export interface StatusChange {
  status: Status;
  date: string;
}

export interface Keyword {
  term: string;
  variants: string[];
}

export interface Keywords {
  title: string;
  company: string;
  location: string;
  high: Keyword[];
  low: Keyword[];
}

export interface MatchScore {
  score: number;
  tier: 'Needs work' | 'Strong' | 'Excellent';
  matched: string[];
  missing: string[];
}

export type KeywordsReply = { ok: true; keywords: Keywords } | { ok: false; message: string; hint?: string };

export interface AppliedResume {
  resumeId: string;
  name: string;
  score: number | null;
}

export interface GivenAnswer {
  question: string;
  answer: string;
  at: number;
}

// Empty strings mean unknown for location, jobType, source, postingUrl, applicationUrl and notes.
export interface Application {
  id: string;
  title: string;
  company: string;
  location: string;
  jobType: string;
  source: string;
  postingUrl: string;
  applicationUrl: string;
  status: Status;
  statusDate: string;
  history: StatusChange[];
  appliedDate: string | null;
  archived: boolean;
  dateArchived: string | null;
  notes: string;
  posting: { title: string; text: string } | null;
  keywords: Keywords | null;
  resume: AppliedResume | null;
  answers: GivenAnswer[];
  createdAt: number;
  updatedAt: number;
}
