// A paper or poster whose asker has gone (the page closed, a retry sent) is not made: the shared
// renderer's one place and short line are kept for those still waiting (audit A71).
import { describe, expect, it } from 'vitest';
import { renderPaper } from './function-print.ts';
import { renderPoster } from './lab-poster.ts';

// No Typst at this path: anything that tries to render fails.
const typst = 'no-such-typst';

describe('papers for someone who has gone', () => {
  it('makes no banquet order paper', async () => {
    const paper = await renderPaper(
      typst,
      { name: 'Synthetic College', header: null, logo: null },
      {
        kind: 'report',
        footer: 'f',
        title: 't',
        subtitle: 's',
        columns: ['A'],
        widths: [1],
        rows: [],
        empty: 'none',
      },
      () => true,
    );
    expect(paper).toBeNull();
  });

  it('makes no lab poster', async () => {
    const poster = await renderPoster(
      typst,
      {
        college: 'Synthetic College',
        lab: 'Lab 1',
        url: 'https://example.com/p/abcd',
        accent: '#a84b1c',
        demo: false,
        printed: '1 Jan 2027',
      },
      () => true,
    );
    expect(poster).toBeNull();
  });
});
