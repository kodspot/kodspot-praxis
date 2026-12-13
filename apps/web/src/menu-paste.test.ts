import { describe, expect, it } from 'vitest';
import { readMenu, type PasteCourse, type PasteDish } from './menu-paste.ts';

const keys = [
  'soup',
  'starter',
  'salad',
  'pickle',
  'papad',
  'indian_breads',
  'main_veg',
  'main_nonveg',
  'rice',
  'dal',
  'curds',
  'dessert',
  'beverages_hot',
  'beverages_cold',
  'beverages_alcoholic',
];
const courses: PasteCourse[] = keys.map((key) => ({
  id: `c-${key}`,
  key,
  isOffered: key !== 'beverages_alcoholic',
}));
const dish = (
  id: string,
  name: string,
  key: string | null,
  recipe: PasteDish['recipe'] = 'complete',
) => ({
  id,
  name,
  courseId: key ? `c-${key}` : null,
  recipe,
});
const dishes: PasteDish[] = [
  dish('tomato', 'Cream of tomato', 'soup'),
  dish('cutlet', 'Veg cutlet', 'starter'),
  dish('paneer', 'Paneer do-pyaaz', 'main_veg'),
  dish('kolhapuri', 'Veg Kolhapuri', 'main_veg', 'no_lines'),
  dish('chapati', 'Chapati', 'indian_breads'),
  dish('pulao', 'Green peas pulao', 'rice'),
  dish('steam', 'Steam rice', 'rice'),
  dish('dal', 'Dal tadka', 'dal'),
  dish('halwa', 'Beetroot halwa', 'dessert', 'no_method'),
  dish('salad', 'Green salad', 'salad'),
  dish('papad', 'Papad', 'papad'),
  dish('curd', 'Curd', 'curds'),
];

// Kishan's own example (13 Dec 2026), as he would paste it.
const PASTED = `Date: 30/11/2026
Pax: 40
Soup: Cream of tomato
Starter: Veg cutlet
Main course: Paneer Do-pyaaz, Veg Kolhapuri
Indian bread: Chapati
Rice: Green peas pulao, Steam Rice
Dal: Dal Tadka
Sweet: Beatroot halwa
Green salad, Papad, Pickle, Curd`;

describe('J3.7: readMenu, a pasted menu read on the device', () => {
  it("reads Kishan's menu: the day, the pax, every dish in its course", () => {
    const menu = readMenu(PASTED, courses, dishes);
    expect(menu.date).toBe('2026-11-30');
    expect(menu.pax).toBe(40);
    expect(menu.items.map((i) => [i.name, i.courseId, i.status])).toEqual([
      ['Cream of tomato', 'c-soup', 'ready'],
      ['Veg cutlet', 'c-starter', 'ready'],
      ['Paneer do-pyaaz', 'c-main_veg', 'ready'],
      ['Veg Kolhapuri', 'c-main_veg', 'no_recipe'],
      ['Chapati', 'c-indian_breads', 'ready'],
      ['Green peas pulao', 'c-rice', 'ready'],
      ['Steam rice', 'c-rice', 'ready'],
      ['Dal tadka', 'c-dal', 'ready'],
      ['Beetroot halwa', 'c-dessert', 'no_recipe'],
      ['Green salad', 'c-salad', 'ready'],
      ['Papad', 'c-papad', 'ready'],
      // Not in the catalogue: a new dish, its course from its name.
      ['Pickle', 'c-pickle', 'new'],
      ['Curd', 'c-curds', 'ready'],
    ]);
    expect(menu.items.find((i) => i.name === 'Beetroot halwa')?.fixedFrom).toBe('Beatroot halwa');
  });

  it('flags what the college does not offer, and what it cannot place', () => {
    const menu = readMenu('1. Beverages: Beer, Masala tea\n- Something odd', courses, dishes);
    expect(menu.items.map((i) => [i.name, i.status])).toEqual([
      ['Beer', 'not_offered'],
      ['Masala tea', 'new'],
      ['Something odd', 'no_course'],
    ]);
    expect(menu.items[1]?.courseId).toBe('c-beverages_hot');
  });

  it('flags a catalogue dish whose own course is not offered, whatever line it is on (review, 14 Dec 2026)', () => {
    const withBeer = [...dishes, dish('beer', 'Beer', 'beverages_alcoholic')];
    const menu = readMenu('Soup: Beer, Cream of tomato', courses, withBeer);
    expect(menu.items.map((i) => [i.name, i.status])).toEqual([
      ['Beer', 'not_offered'],
      ['Cream of tomato', 'ready'],
    ]);
  });

  it('reads a dish once, a word only at its start, and no impossible day', () => {
    const menu = readMenu(
      'Date: 31/02/2026\nSoup: Cream of Tomato, cream of tomato\nSteamed buns',
      courses,
      dishes,
    );
    expect(menu.date).toBeNull();
    expect(menu.items.map((i) => i.name)).toEqual(['Cream of tomato', 'Steamed buns']);
    // "tea" is not read in "steamed".
    expect(menu.items[1]?.status).toBe('no_course');
  });
});
