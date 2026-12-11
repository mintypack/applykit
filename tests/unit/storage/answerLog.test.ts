import { beforeEach, describe, expect, it } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { appendAnswerLog, getAnswerLog, MAX_ANSWER_LOG } from '../../../src/lib/storage/answerLog';

beforeEach(() => fakeBrowser.reset());

describe('answer log', () => {
  it('answer log drops the oldest past 500', async () => {
    for (let i = 0; i < MAX_ANSWER_LOG + 2; i++) {
      await appendAnswerLog({ question: `q${i}`, answer: 'a', url: 'https://x.example', at: i });
    }
    const log = await getAnswerLog();
    expect(log).toHaveLength(500);
    expect(log[0]?.question).toBe('q2');
    expect(log.at(-1)?.question).toBe('q501');
  });
});
