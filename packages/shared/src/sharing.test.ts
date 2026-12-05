import { describe, expect, it } from 'vitest';
import {
  buildCaption,
  captionLength,
  hashtag,
  SHARE_PLATFORM_KEYS,
  SHARE_PLATFORMS,
  shareHashtags,
} from './sharing.ts';

const tags = shareHashtags('Masala dosa', 'Synthetic College of Hotel Management');

describe('hashtags (J9.1)', () => {
  it('turns words into one tag, keeping letters of any script', () => {
    expect(hashtag('masala dosa (South Indian)')).toBe('#MasalaDosaSouthIndian');
    expect(hashtag('गाजर हलवा')).toBe('#गाजरहलवा');
    expect(hashtag('  -- ')).toBeNull();
    expect(captionLength(hashtag('x'.repeat(80)) ?? '')).toBe(51);
  });

  it('suggests the dish first, the college only when it may be named, without repeats', () => {
    expect(tags.slice(0, 2)).toEqual(['#MasalaDosa', '#SyntheticCollegeOfHotelManagement']);
    expect(shareHashtags('Upma', null)).toEqual([
      '#Upma',
      '#FoodProduction',
      '#HotelManagement',
      '#ChefInTraining',
    ]);
    expect(shareHashtags('Food production', null).filter((t) => /food/i.test(t))).toHaveLength(1);
  });
});

describe('counting as the strictest platform does (J9.1)', () => {
  it('counts a character above U+10FF as 2, as X does', () => {
    expect(captionLength('a')).toBe(1);
    expect(captionLength('क्ष')).toBe(3);
    expect(captionLength('…')).toBe(2);
    expect(captionLength('✨')).toBe(2);
    expect(captionLength('🍛')).toBe(2);
  });

  it('keeps a shortened X caption within 280 as X counts it', () => {
    for (const fill of ['Crisp and golden. ', '✨', '☕ ', 'ok… ']) {
      const built = buildCaption('x', fill.repeat(400), tags);
      expect(built.trimmed).toBe(true);
      expect(captionLength(built.caption)).toBeLessThanOrEqual(280);
    }
  });
});

describe('captions per platform (J9.1)', () => {
  it('never passes any platform’s length or hashtag limit', () => {
    const long = 'Crisp, golden and served with coconut chutney. '.repeat(2000);
    for (const platform of SHARE_PLATFORM_KEYS) {
      const rules = SHARE_PLATFORMS[platform];
      const built = buildCaption(platform, long, tags);
      expect(built.length).toBeLessThanOrEqual(rules.maxChars);
      expect(built.hashtags).toBeLessThanOrEqual(rules.maxHashtags);
      expect(built.trimmed).toBe(true);
      expect(built.caption).toContain('…');
    }
  });

  it('takes 5 hashtags on Instagram and one topic tag on Threads', () => {
    expect(buildCaption('instagram_feed', 'My dosa', tags).caption).toBe(
      'My dosa\n\n#MasalaDosa #SyntheticCollegeOfHotelManagement #FoodProduction #HotelManagement #ChefInTraining',
    );
    expect(buildCaption('threads', 'My dosa', tags).caption).toBe('My dosa\n\n#MasalaDosa');
  });

  it('counts the student’s own hashtags against the limit, and says when they are too many', () => {
    const own = buildCaption('threads', 'Dosa day #breakfast', tags);
    expect(own).toMatchObject({
      caption: 'Dosa day #breakfast',
      hashtags: 1,
      tooManyHashtags: false,
    });
    expect(buildCaption('threads', '#one #two', tags).tooManyHashtags).toBe(true);
    // A suggestion the student already typed is not added twice.
    expect(buildCaption('x', 'Golden #masaladosa', tags).caption).toBe(
      'Golden #masaladosa\n\n#SyntheticCollegeOfHotelManagement',
    );
  });

  it('counts an emoji as two, as X does, never cuts one in half, and keeps hashtags with no text', () => {
    expect(buildCaption('x', '🍛'.repeat(140), [])).toMatchObject({ length: 280, trimmed: false });
    const cut = buildCaption('x', '🍛'.repeat(200), []);
    expect(cut).toMatchObject({ length: 280, trimmed: true });
    expect(cut.caption).toBe(`${'🍛'.repeat(139)}…`);
    expect(buildCaption('x', '', tags).caption).toBe(
      '#MasalaDosa #SyntheticCollegeOfHotelManagement',
    );
  });
});
