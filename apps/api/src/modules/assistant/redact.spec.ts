import { describe, expect, it } from 'vitest';
import { redactPersonalData } from './redact.js';

describe('redactPersonalData', () => {
  it('removes phone numbers in any digit style', () => {
    expect(redactPersonalData('شماره ۰۹۱۲۳۴۵۶۷۸۹ تماس')).toBe('شماره [شماره] تماس');
    expect(redactPersonalData('call +98 912 345 6789')).not.toMatch(/\d{3}/);
    expect(redactPersonalData('0912-345-6789')).toBe('[شماره]');
  });

  it('removes long numbers, emails and names after titles', () => {
    expect(redactPersonalData('کد ملی 0012345678 و پرونده 12345678')).toBe('کد ملی [عدد] و پرونده [عدد]');
    expect(redactPersonalData('a.b@example.com')).toBe('[ایمیل]');
    expect(redactPersonalData('خانم مریم رضایی ۴۵ ساله با تب')).toBe('خانم [نام] 45 ساله با تب');
    expect(redactPersonalData('بیمار با تب و سرفه')).toBe('بیمار با تب و سرفه');
    expect(redactPersonalData('آقای احمدی')).toBe('آقای [نام]');
  });

  it('keeps clinical words after a title', () => {
    expect(redactPersonalData('خانم باردار مبتلا به دیابت')).toBe('خانم باردار مبتلا به دیابت');
    expect(redactPersonalData('آقای سالمند با درد قفسه سینه')).toBe('آقای سالمند با درد قفسه سینه');
    expect(redactPersonalData('خانم رضایی باردار است')).toBe('خانم [نام] باردار است');
    expect(redactPersonalData('خانم با دکتر احمدی آمد')).toBe('خانم با دکتر [نام]');
    expect(redactPersonalData('خانم رضایی و آقای احمدی')).toBe('خانم [نام] و آقای [نام]');
    expect(redactPersonalData('خانم رضایی با تب')).toBe('خانم [نام] با تب');
  });

  it("removes the user's own names and keeps clinical numbers", () => {
    expect(redactPersonalData('من مریم هستم، دوز آموکسی‌سیلین 500 میلی‌گرم؟', ['مریم'])).toBe('من [نام] هستم، دوز آموکسی‌سیلین 500 میلی‌گرم؟');
    expect(redactPersonalData('فشار 140/90 و قند 126')).toBe('فشار 140/90 و قند 126');
  });
});
