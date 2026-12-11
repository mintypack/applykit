import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as messaging from '../../../src/lib/messaging';
import type { Keywords, Posting, Resume } from '../../../src/lib/types';
import { MatchSection } from '../../../src/ui/MatchSection';

const KEYWORDS: Keywords = {
  title: 'Engineer',
  company: 'Acme',
  location: '',
  high: [
    { term: 'Python', variants: [] },
    { term: 'AWS', variants: [] },
  ],
  low: [{ term: 'Kafka', variants: [] }],
};
const POSTING: Posting = { url: 'https://boards.greenhouse.io/acme/jobs/1', title: 'Engineer', text: 'We want Python.', at: 1 };

function resume(id: string, text: string, extra: Partial<Resume> = {}): Resume {
  return { id, name: id, isDefault: false, pdfName: `${id}.pdf`, tex: null, updatedAt: 0, text, ...extra };
}

const A = resume('A', 'Python AWS', { isDefault: true });
const B = resume('B', 'Kafka');

function props(overrides: Partial<Parameters<typeof MatchSection>[0]> = {}): Parameters<typeof MatchSection>[0] {
  return {
    tabId: 5,
    posting: POSTING,
    auto: true,
    resumes: [A, B],
    selectedId: 'A',
    onBest: vi.fn(),
    onKeywords: vi.fn(),
    onScores: vi.fn(),
    ...overrides,
  };
}

function mockSend(reply: Awaited<ReturnType<typeof messaging.send>> = { ok: true, keywords: KEYWORDS }) {
  return vi.spyOn(messaging, 'send').mockResolvedValue(reply as never);
}

describe('MatchSection', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows a score per resume and the lists for the selected one', async () => {
    mockSend();
    const onKeywords = vi.fn();
    const onScores = vi.fn();
    render(<MatchSection {...props({ onKeywords, onScores })} />);

    expect(await screen.findByText('A 80% Excellent')).toBeTruthy();
    expect(screen.getByText('B 20% Needs work')).toBeTruthy();
    expect(screen.getByText('Matching: Python, AWS')).toBeTruthy();
    expect(screen.getByText('Missing: Kafka')).toBeTruthy();
    expect(screen.getAllByText('must-have: Python, AWS')).toHaveLength(1);
    expect(onKeywords).toHaveBeenLastCalledWith(KEYWORDS);
    expect(onScores.mock.calls.at(-1)?.[0]).toMatchObject({ A: { score: 80 }, B: { score: 20 } });
  });

  it('preselects the best resume once', async () => {
    mockSend();
    const onBest = vi.fn();
    const { rerender } = render(<MatchSection {...props({ onBest })} />);
    await waitFor(() => expect(onBest).toHaveBeenCalledWith('A'));
    rerender(<MatchSection {...props({ onBest, resumes: [A, B] })} />);
    await screen.findByText('A 80% Excellent');
    expect(onBest).toHaveBeenCalledTimes(1);
  });

  it('prefers the default resume on a tie', async () => {
    mockSend();
    const onBest = vi.fn();
    const first = resume('first', 'Python AWS');
    const second = resume('second', 'Python AWS', { isDefault: true });
    render(<MatchSection {...props({ onBest, resumes: [first, second], selectedId: 'first' })} />);
    await waitFor(() => expect(onBest).toHaveBeenCalledWith('second'));
  });

  it('resume without text is not scored or preselected', async () => {
    mockSend({ ok: true, keywords: { ...KEYWORDS, high: [{ term: 'Rust', variants: [] }], low: [] } });
    const onBest = vi.fn();
    const empty = resume('C', '');
    render(<MatchSection {...props({ onBest, resumes: [empty, resume('D', 'Go')], selectedId: 'D' })} />);

    expect(await screen.findByText('C No text to score')).toBeTruthy();
    await waitFor(() => expect(onBest).toHaveBeenCalledWith('D'));
    expect(onBest).not.toHaveBeenCalledWith('C');
  });

  it('shows the model error with its hint and retries', async () => {
    const sendSpy = mockSend({ ok: false, message: 'LLM request failed (401)', hint: 'Check the key' });
    render(<MatchSection {...props()} />);

    expect(await screen.findByText('LLM request failed (401)')).toBeTruthy();
    expect(screen.getByText('Check the key')).toBeTruthy();
    expect(sendSpy).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));
  });

  it('shows the ATS disclaimer', async () => {
    mockSend();
    render(<MatchSection {...props()} />);
    expect(await screen.findByText('Measures keyword coverage only, not a real ATS pass rate.')).toBeTruthy();
  });

  it('asks by itself on a job board', async () => {
    const sendSpy = mockSend();
    render(<MatchSection {...props()} />);
    expect(screen.getByText("Reading the posting's keywords...")).toBeTruthy();
    await waitFor(() => expect(sendSpy).toHaveBeenCalledWith('match:keywords', { tabId: 5 }));
    expect(screen.queryByRole('button', { name: 'Score this page' })).toBeNull();
  });

  it('waits for the owner on other pages', async () => {
    const sendSpy = mockSend();
    const { rerender } = render(<MatchSection {...props({ auto: false })} />);
    expect(sendSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Score this page' }));
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(1));
    await screen.findByText('A 80% Excellent');

    rerender(<MatchSection {...props({ auto: false, posting: { ...POSTING, at: 2 } })} />);
    await waitFor(() => expect(sendSpy).toHaveBeenCalledTimes(2));

    rerender(<MatchSection {...props({ auto: false, posting: { ...POSTING, text: 'Another', at: 3 } })} />);
    expect(await screen.findByRole('button', { name: 'Score this page' })).toBeTruthy();
    expect(sendSpy).toHaveBeenCalledTimes(2);
  });
});
