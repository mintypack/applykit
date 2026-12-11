import { describe, expect, it } from 'vitest';
import { answersForJob, findJob, jobKey, onJobBoard, sameJobText, sourceOf } from '../../../src/lib/tracker/identity';
import { newApplication } from '../../../src/lib/tracker/status';

const WD = 'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R1';

describe('jobKey', () => {
  it('workday posting and apply pages share a key', () => {
    expect(jobKey(`${WD}/apply/applyManually`)).toBe(jobKey(WD));
  });

  it('lever and ashby apply pages share the posting key', () => {
    expect(jobKey('https://jobs.lever.co/acme/123/apply')).toBe(jobKey('https://jobs.lever.co/acme/123'));
    expect(jobKey('https://jobs.ashbyhq.com/acme/456/application')).toBe(jobKey('https://jobs.ashbyhq.com/acme/456'));
  });

  it('keeps the job id query and drops tracking', () => {
    expect(jobKey('https://boards.greenhouse.io/acme?gh_jid=42&utm_source=x&gh_src=y#app')).toBe(
      'boards.greenhouse.io/acme?gh_jid=42',
    );
  });

  it('different greenhouse jobs differ', () => {
    expect(jobKey('https://boards.greenhouse.io/acme?gh_jid=42')).not.toBe(
      jobKey('https://boards.greenhouse.io/acme?gh_jid=43'),
    );
  });

  it('www and case and trailing slash do not matter', () => {
    expect(jobKey('https://WWW.Example.com/jobs/1/')).toBe(jobKey('https://example.com/jobs/1'));
  });

  it('linkedin search, collection and view pages share a key', () => {
    const urls = [
      'https://www.linkedin.com/jobs/search-results/?currentJobId=4100&keywords=x&origin=y&trackingId=z',
      'https://www.linkedin.com/jobs/collections/recommended/?currentJobId=4100&eBP=q',
      'https://www.linkedin.com/jobs/view/4100/',
      'https://www.linkedin.com/jobs/view/software-engineer-at-acme-4100?trk=a',
    ];
    for (const url of urls) expect(jobKey(url)).toBe('linkedin.com/jobs/view/4100');
  });

  it('indeed jk and vjk share a key', () => {
    expect(jobKey('https://www.indeed.com/viewjob?jk=abc&from=x&tk=y')).toBe('indeed.com/viewjob?jk=abc');
    expect(jobKey('https://www.indeed.com/jobs?q=dev&vjk=abc')).toBe('indeed.com/viewjob?jk=abc');
  });

  it('workday locale does not matter', () => {
    expect(jobKey('https://acme.wd5.myworkdayjobs.com/en-US/careers/job/R1')).toBe(
      jobKey('https://acme.wd5.myworkdayjobs.com/careers/job/R1'),
    );
  });

  it('N/A and junk give null', () => {
    expect(jobKey('N/A')).toBeNull();
    expect(jobKey('')).toBeNull();
    expect(jobKey('mailto:a@b.c')).toBeNull();
  });
});

describe('findJob', () => {
  it('matches on application url', () => {
    const app = newApplication({ title: 'Engineer', company: 'Acme', postingUrl: '', applicationUrl: `${WD}/apply/applyManually` });
    expect(findJob([app], { url: WD, title: '', company: '' }).match).toBe(app);
  });

  it('offers same company and title when no url matches', () => {
    const a = newApplication({ title: 'Software Engineer, Backend', company: 'Acme Inc.' });
    const b = newApplication({ title: 'software engineer - backend', company: 'ACME' });
    const other = newApplication({ title: 'Designer', company: 'Acme' });
    const result = findJob([a, b, other], {
      url: 'https://elsewhere.example.com/job/9',
      title: 'Software Engineer Backend',
      company: 'acme',
    });
    expect(result.match).toBeNull();
    expect(result.similar).toEqual([a, b]);
  });

  it('does not offer similar entries when a url matches', () => {
    const a = newApplication({ title: 'Engineer', company: 'Acme', postingUrl: WD });
    const b = newApplication({ title: 'Engineer', company: 'Acme' });
    expect(findJob([a, b], { url: WD, title: 'Engineer', company: 'Acme' })).toEqual({ match: a, similar: [] });
  });

  it('does not offer blanks', () => {
    const a = newApplication({ title: '', company: '' });
    expect(findJob([a], { url: 'https://x.example.com/1', title: '', company: '' }).similar).toEqual([]);
  });
});

describe('sameJobText', () => {
  it('drops listed company suffixes only', () => {
    expect(sameJobText('Acme Inc.', 'acme')).toBe(true);
    expect(sameJobText('Acme Corporation', 'Acme')).toBe(false);
    expect(sameJobText('', '')).toBe(false);
    expect(sameJobText('', 'acme')).toBe(false);
  });
});

describe('sourceOf', () => {
  it('names boards by host', () => {
    expect(sourceOf('https://simplify.jobs/jobs/click/abc')).toBe('Simplify');
    expect(sourceOf('https://www.linkedin.com/jobs/view/1')).toBe('LinkedIn');
    expect(sourceOf('https://careers.acme.com/x')).toBe('careers.acme.com');
    expect(sourceOf('https://acme.com/?utm_source=indeed')).toBe('Indeed');
    expect(sourceOf('nope')).toBe('');
  });
});

describe('onJobBoard', () => {
  it('knows the boards', () => {
    expect(onJobBoard('https://www.linkedin.com/jobs/view/1')).toBe(true);
    expect(onJobBoard('https://acme.com/?utm_source=indeed')).toBe(true);
    expect(onJobBoard('https://acme.wd5.myworkdayjobs.com/en-US/careers/job/X_R1')).toBe(true);
    expect(onJobBoard('https://boards.greenhouse.io/acme/jobs/1')).toBe(true);
    expect(onJobBoard('https://jobs.lever.co/acme/1')).toBe(true);
    expect(onJobBoard('https://news.example.com/story')).toBe(false);
    expect(onJobBoard('https://notlever.co.evil.com/')).toBe(false);
    expect(onJobBoard('')).toBe(false);
  });
});

describe('answersForJob', () => {
  it('answersForJob skips answers already on the entry', () => {
    const app = newApplication({
      title: 'Engineer',
      company: 'Acme',
      postingUrl: WD,
      answers: [{ question: 'Why us?', answer: 'Payments.', at: 1 }],
    });
    const log = [
      { question: 'Why us?', answer: 'Payments.', url: `${WD}/apply/applyManually`, at: 1 },
      { question: 'Why now?', answer: 'Timing.', url: `${WD}/apply/applyManually`, at: 2 },
      { question: 'Why there?', answer: 'Other.', url: 'https://other.example.com/jobs/1', at: 3 },
    ];
    expect(answersForJob(log, app)).toEqual([{ question: 'Why now?', answer: 'Timing.', at: 2 }]);
  });
});
