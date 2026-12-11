import { describe, expect, it } from 'vitest';
import { detex } from '../../../src/lib/profile/detex';

const SAMPLE = String.raw`\documentclass[11pt]{article}
\usepackage{hyperref}
\newcommand{\resumeItem}[1]{\item #1}
\begin{document}
% a comment line
\section{Experience}
\resumeSubheading{Acme Corp}{Jun 2022 -- Aug 2023}{Software Engineer}{Austin, TX}
\resumeItemListStart
\resumeItem{Cut p95 latency by 41\% across 12 services}
\resumeItem{Led \textbf{5} engineers on a \emph{payments} rewrite} % trailing comment
\resumeItemListEnd
\section{Projects}
\resumeProjectHeading{\textbf{Tracker} $|$ \emph{Go, Rust}}{2021}
\begin{itemize}
\item Reached 3,000 users, see \href{https://x.co/demo}{the demo} R\&D and snake\_case \$5 \#1
\end{itemize}
\end{document}`;

describe('detex', () => {
  it("detex keeps every bullet's text and numbers", () => {
    const out = detex(SAMPLE);
    for (const text of [
      'Cut p95 latency by 41% across 12 services',
      'Led 5 engineers on a payments rewrite',
      'Reached 3,000 users',
      'the demo (https://x.co/demo)',
      'R&D and snake_case $5 #1',
    ]) {
      expect(out).toContain(text);
    }
    expect(out).toContain('- Cut p95');
    expect(out).toContain('- Led 5');
    expect(out).toContain('- Reached 3,000');
    expect(out).toContain('## Experience');
    expect(out).toContain('## Projects');
  });

  it("detex joins a subheading's parts with bars", () => {
    const out = detex(SAMPLE);
    expect(out).toContain('Acme Corp | Jun 2022 -- Aug 2023 | Software Engineer | Austin, TX');
    expect(out).toContain('Tracker | Go, Rust | 2021');
  });

  it('detex drops the preamble and macros', () => {
    const out = detex(SAMPLE);
    expect(out).not.toContain('documentclass');
    expect(out).not.toContain('hyperref');
    expect(out).not.toContain('newcommand');
    expect(out).not.toContain('a comment line');
    expect(out).not.toContain('trailing comment');
    expect(out).not.toContain('\\');
    expect(out).not.toContain('begin');
    expect(out).not.toMatch(/\n{3,}/);
  });

  it('gives starred sections a clean heading', () => {
    expect(detex(String.raw`\section*{Experience}` + '\n' + String.raw`\subsection*{Extra}`)).toBe('## Experience\n\n## Extra');
  });

  it('drops layout commands and their arguments', () => {
    const out = detex(
      String.raw`\setlength{\parindent}{0pt}
\vspace{-2pt}
\vspace*{-4pt}
\hspace{1em}Alpha \textcolor{red}{hot}
\begin{tabular*}{\textwidth}{l@{\extracolsep{\fill}}r}
Left & Right
\end{tabular*}`,
    );
    expect(out).toBe('Alpha hot\n\nLeft & Right');
  });

  it('drops the optional label of an item', () => {
    expect(detex(String.raw`\item[--] kept text`)).toBe('- kept text');
  });

  it('unescapes the url of a link', () => {
    expect(detex(String.raw`\href{https://a.co/x\_y}{site}`)).toBe('site (https://a.co/x_y)');
  });

  it('keeps nested and escaped braces and tells a percent sign from a comment', () => {
    expect(detex(String.raw`\textbf{nested {deep}} \{braces\} 50\% done % gone`)).toBe('nested deep {braces} 50% done');
  });
});
