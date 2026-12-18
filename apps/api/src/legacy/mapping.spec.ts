import { describe, expect, it } from 'vitest';
import {
  cardHtml,
  cleanText,
  durationSeconds,
  legacyDate,
  legacyId,
  legacyIdList,
  legacyMediaPath,
  legacyMediaUrl,
  legacyMobile,
  legacyStorageKey,
  legacyToman,
  orderCategoryCode,
  orderSections,
  rewriteLegacyMedia,
  splitName,
} from './mapping.js';

// FAKE values only.
const ID = '64a1b2c3d4e5f60718293a4b';

describe('legacy mapping', () => {
  it('ids: quoted, upper case, invalid', () => {
    expect(legacyId(`"${ID}"`)).toBe(ID);
    expect(legacyId(ID.toUpperCase())).toBe(ID);
    expect(legacyId('not-an-id')).toBeNull();
    expect(legacyId(null)).toBeNull();
  });

  it('mobiles stored as numbers lose the leading zero', () => {
    expect(legacyMobile(9990001122)).toBe('09990001122');
    expect(legacyMobile('9990001122.0')).toBe('09990001122');
    expect(legacyMobile('۰۹۹۹۰۰۰۱۱۲۲')).toBe('09990001122');
    expect(legacyMobile(12345)).toBeNull();
    expect(legacyMobile('')).toBeNull();
  });

  it('Toman to Rial as bigint', () => {
    expect(legacyToman(12500)).toBe(125000n);
    expect(legacyToman('')).toBeNull();
  });

  it('dates: garbage years are dropped', () => {
    expect(legacyDate('2023-05-01T10:00:00.000Z')?.toISOString()).toBe('2023-05-01T10:00:00.000Z');
    expect(legacyDate('0761-01-01')).toBeNull();
    expect(legacyDate('nonsense')).toBeNull();
  });

  it('id lists: plain ids or objects, duplicates removed, bad JSON ignored', () => {
    expect(legacyIdList(JSON.stringify([ID, ID]))).toEqual([ID]);
    expect(legacyIdList(JSON.stringify([{ _id: ID, Name: 'x' }]))).toEqual([ID]);
    expect(legacyIdList('[broken')).toEqual([]);
  });

  it('text placeholders count as empty', () => {
    for (const v of ['-', 'undefined', 'no', '  ', null]) expect(cleanText(v)).toBeNull();
    expect(cleanText('  متن   نمونه ')).toBe('متن نمونه');
  });

  it('names split on the first space', () => {
    expect(splitName('نام نمونه دوم')).toEqual({ firstName: 'نام', lastName: 'نمونه دوم' });
    expect(splitName('تک')).toEqual({ firstName: 'تک', lastName: null });
  });

  it('durations in Persian or Latin digits', () => {
    expect(durationSeconds('۰۱:۳۴:۳۶')).toBe(5676);
    expect(durationSeconds('13:03')).toBe(783);
    expect(durationSeconds('abc')).toBeNull();
  });

  it('media paths: old domain stripped, only known folders, no traversal', () => {
    expect(legacyMediaPath('https://www.tebyad.ir/uploads/a.png')).toBe('uploads/a.png');
    expect(legacyMediaPath('/content/x/y.jpg?v=2')).toBeNull();
    expect(legacyMediaPath('/content/x/y.jpg')).toBe('content/x/y.jpg');
    expect(legacyMediaPath('/uploads/../../etc/passwd')).toBeNull();
    expect(legacyMediaPath('https://evil.example/uploads/a.png')).toBeNull();
    expect(legacyMediaPath('/uploads/card%201.png')).toBe('uploads/card 1.png');
  });

  it('storage keys are safe; odd names are hashed', () => {
    expect(legacyStorageKey('uploads/a.png')).toBe('legacy/uploads/a.png');
    const k = legacyStorageKey('uploads/عکس نمونه.PNG');
    expect(k).toMatch(/^legacy\/h\/[a-f0-9]{32}\.png$/);
    expect(legacyStorageKey('uploads/عکس نمونه.PNG')).toBe(k);
    expect(legacyMediaUrl('uploads/card 1.png')).toBe('/api/media/legacy/uploads/card%201.png');
  });

  it('rewrites old image URLs inside HTML and collects them', () => {
    const found = new Set<string>();
    const html = rewriteLegacyMedia('<p>x</p><img src="https://tebyad.ir/uploads/o.png"><img src="https://cdn.example/a.png">', found);
    expect(html).toContain('src="/api/media/legacy/uploads/o.png"');
    expect(html).toContain('https://cdn.example/a.png');
    expect([...found]).toEqual(['uploads/o.png']);
  });

  it('cards: plain text is escaped, newlines kept, picture appended', () => {
    expect(cardHtml('a < b\nc', null)).toBe('a &lt; b<br>c');
    expect(cardHtml('', '/uploads/p.png')).toBe('<img src="/api/media/legacy/uploads/p.png" alt="">');
    expect(cardHtml('<b>bold</b>', null)).toBe('<b>bold</b>');
  });

  it('order category codes: typos and stray marks normalized', () => {
    expect(orderCategoryCode('ِDerm')).toBe('DERM');
    expect(orderCategoryCode('Den')).toBe('DENT');
    expect(orderCategoryCode('zzz')).toBe('OTHER');
  });

  it('order sections: headings by group, empty and "-" fields skipped', () => {
    const secs = orderSections({ OrderBody: '<p>نمونه</p>', Disc: '-', More: '' }, 'orders');
    expect(secs).toHaveLength(1);
    expect(secs[0]!.heading).toBe('اوردر / نسخه');
    expect(orderSections({ OrderBody: '<p>&nbsp;</p>' }, 'drugs')).toEqual([]);
  });
});
