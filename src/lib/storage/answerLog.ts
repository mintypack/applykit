import { browser } from 'wxt/browser';

const KEY = 'answerLog';
export const MAX_ANSWER_LOG = 500;

export interface AnswerLogEntry {
  question: string;
  answer: string;
  url: string;
  at: number;
}

// Writes run one after another so each read-modify-write sees the previous write
let queue: Promise<unknown> = Promise.resolve();

export async function getAnswerLog(): Promise<AnswerLogEntry[]> {
  return ((await browser.storage.local.get(KEY))[KEY] as AnswerLogEntry[] | undefined) ?? [];
}

// Appends an entry and drops the oldest ones past the cap
export function appendAnswerLog(entry: AnswerLogEntry): Promise<void> {
  const run = async () => {
    const log = [...(await getAnswerLog()), entry].slice(-MAX_ANSWER_LOG);
    await browser.storage.local.set({ [KEY]: log });
  };
  const result = queue.then(run, run);
  queue = result.catch(() => undefined);
  return result;
}
