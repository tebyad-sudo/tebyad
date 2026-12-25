import { describe, expect, it } from 'vitest';
import { categorySlug, planVideoFolder, planWordFolder } from './folder-import.js';

describe('planWordFolder', () => {
  it('folders become categories; a folder around one file does not', () => {
    const paths = [
      'root/drugs/SampleA/SampleA.Docx',
      'root/drugs/SampleB/SampleB.docx',
      'root/orders/skin/Topic/One.docx',
      'root/orders/skin/Topic/Two.docx',
      'root/orders/skin/Alone/Alone.docx',
      'root/orders/skin/Alone/Alone.pdf',
      'root/orders/skin/Alone/desktop.ini',
      'root/ecg/X.docx',
      'root/orders/skin/Topic/~$One.docx',
      'root/loose.docx',
      'root/approach/chart1.png',
      'root/approach/chart2.GIF',
    ];
    const { groups, ignored } = planWordFolder(paths);
    expect(groups).toEqual([
      { categoryPath: ['drugs'], files: [0, 1] },
      { categoryPath: ['orders', 'skin', 'Topic'], files: [2, 3] },
      { categoryPath: ['orders', 'skin'], files: [4] },
      { categoryPath: ['ecg'], files: [7] },
      { categoryPath: [], files: [9] },
      { categoryPath: ['approach'], files: [10, 11] },
    ]);
    expect(ignored).toEqual([5, 6, 8]);
  });
});

describe('categorySlug', () => {
  it('is a valid, stable slug that differs by parent', () => {
    const valid = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
    for (const p of [['دارو'], ['Acute (X) & Y'], ['a'.repeat(200)]]) {
      expect(categorySlug(p)).toMatch(valid);
      expect(categorySlug(p).length).toBeLessThanOrEqual(80);
    }
    expect(categorySlug(['قلب', 'General'])).not.toBe(categorySlug(['پوست', 'General']));
    expect(categorySlug(['قلب'])).toBe(categorySlug(['قلب']));
  });
});

describe('planVideoFolder', () => {
  it('orders by number and pairs pictures by number, whatever the spelling', () => {
    const plan = planVideoFolder(['c/v/10Last One.mp4', 'c/v/02Second (Ab) - Part.mp4', 'c/t/02Second-(AB)---part.png', 'c/t/10Different-spelling.png', 'c/t/11Orphan.png', 'c/v/notes.txt', 'c/v/01First.mp4']);
    expect(plan.videos).toEqual([
      { video: 6, poster: null, title: 'First', order: 1 },
      { video: 1, poster: 2, title: 'Second (Ab) - Part', order: 2 },
      { video: 0, poster: 3, title: 'Last One', order: 10 },
    ]);
    expect(plan.ignored).toEqual([4, 5]);
  });

  it('does not guess when a number is ambiguous, and handles names without numbers', () => {
    const plan = planVideoFolder(['c/1A.mp4', 'c/1B.mp4', 'c/1Z.png', 'c/Intro.mp4', 'c/intro.jpg', 'c/05.mp4']);
    expect(plan.videos.map((v) => [v.title, v.poster])).toEqual([['A', null], ['B', null], ['05', null], ['Intro', 4]]);
    expect(plan.ignored).toEqual([2]);
  });
});
