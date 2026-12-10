// The design preview shows synthetic screens only, but on prod only a demo college has it.
import { describe, expect, it } from 'vitest';
import { showsDesignPreview } from './modules/core.ts';

describe('the design preview (Kishan, 10 Dec 2026)', () => {
  it('shows wherever dev tools are, and on prod only for a demo college', () => {
    expect(showsDesignPreview(true, 'kle')).toBe(true);
    expect(showsDesignPreview(false, 'kle-demo')).toBe(true);
    expect(showsDesignPreview(false, 'kle')).toBe(false);
    expect(showsDesignPreview(false, 'demo-hotel-school')).toBe(false);
  });
});
