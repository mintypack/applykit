import { describe, expect, it } from 'vitest';
import { detectSource } from '../../../src/lib/autofill/source';

describe('detectSource', () => {
  it('reads source from the LinkedIn apply link', () => {
    expect(detectSource('https://acme.wd1.myworkdayjobs.com/en-US/careers/job/Remote/Engineer_R123/applyManually?source=LinkedIn')).toBe('LinkedIn');
  });

  it('reads utm_source', () => {
    expect(detectSource('https://jobs.example.com/apply?utm_source=indeed')).toBe('Indeed');
    expect(detectSource('https://jobs.example.com/apply?SRC=ziprecruiter')).toBe('ZipRecruiter');
    expect(detectSource('https://jobs.example.com/apply?source=linkedin_jobs-feed')).toBe('LinkedIn');
  });

  it('unknown values give null', () => {
    expect(detectSource('https://jobs.example.com/apply?source=newsletter')).toBeNull();
    expect(detectSource('https://jobs.example.com/apply?source=linkedinx')).toBeNull();
  });

  it('no parameter gives null', () => {
    expect(detectSource('https://jobs.example.com/apply')).toBeNull();
  });
});
