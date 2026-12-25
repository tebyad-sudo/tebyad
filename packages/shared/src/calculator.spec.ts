import { describe, expect, it } from 'vitest';
import {
  type CalculatorDefinition,
  CalculatorError,
  evaluate,
  parseExpression,
  runCalculator,
  runTestCases,
  validateCalculator,
} from './calculator.js';

const ev = (src: string, scope: Record<string, number> = {}) => evaluate(parseExpression(src), scope);

/** Sample (fake) definition: body mass index with bands. Not clinical content. */
const BMI: CalculatorDefinition = {
  inputs: [
    { key: 'weight', label: 'وزن', type: 'number', unit: 'kg', min: 1, max: 400 },
    { key: 'height', label: 'قد', type: 'number', unit: 'cm', min: 30, max: 250 },
  ],
  variables: [{ key: 'h_m', expr: 'height / 100' }],
  outputs: [
    {
      key: 'bmi',
      label: 'شاخص توده بدن',
      expr: 'weight / h_m ^ 2',
      decimals: 1,
      bands: [
        { when: 'bmi < 18.5', text: 'کم‌وزن', level: 'warning' },
        { when: 'bmi < 25', text: 'طبیعی', level: 'normal' },
        { when: 'true', text: 'اضافه‌وزن', level: 'warning' },
      ],
    },
  ],
};

describe('expression engine', () => {
  it('respects precedence, power right-assoc, unary minus', () => {
    expect(ev('1 + 2 * 3')).toBe(7);
    expect(ev('2 ^ 3 ^ 2')).toBe(512);
    expect(ev('-2 ^ 2')).toBe(-4);
    expect(ev('(1 + 2) * 3')).toBe(9);
    expect(ev('10 % 4')).toBe(2);
  });

  it('supports comparisons, logic, ternary and functions', () => {
    expect(ev('a > 2 and b <= 1', { a: 3, b: 1 })).toBe(1);
    expect(ev('not (a == 1) || a != 1', { a: 1 })).toBe(0);
    expect(ev('a >= 65 ? 1 : 0', { a: 70 })).toBe(1);
    expect(ev('if(x, 5, 6) + max(1, 9, 3) + round(2.345, 2) + clamp(15, 0, 10)', { x: 0 })).toBeCloseTo(6 + 9 + 2.35 + 10);
    expect(ev('sqrt(16) + abs(-2) + floor(2.7) + ceil(2.1) + pow(2, 3) + ln(exp(1)) + log10(100)')).toBe(4 + 2 + 2 + 3 + 8 + 1 + 2);
  });

  it('refuses anything that is not the grammar (no code execution)', () => {
    for (const bad of ['constructor', 'a.b', 'x["y"]', 'alert(1)', '1 +', '(1', '1; 2', '`x`', 'a = 1']) {
      expect(() => ev(bad, {})).toThrow(CalculatorError);
    }
    expect(() => parseExpression('1+'.repeat(1500))).toThrow(/too long/);
  });
});

describe('calculator definitions', () => {
  it('validates names, formulas and references', () => {
    expect(validateCalculator(BMI)).toEqual([]);
    const bad: CalculatorDefinition = {
      inputs: [{ key: 'Weight', label: '', type: 'number' }, { key: 'max', label: 'x', type: 'select', options: [] }],
      outputs: [{ key: 'out', label: 'o', expr: 'weight * missing' }],
    };
    const errors = validateCalculator(bad);
    expect(errors.join('\n')).toMatch(/invalid key "Weight"/);
    expect(errors.join('\n')).toMatch(/invalid key "max"/);
    expect(errors.join('\n')).toMatch(/select needs 2\+ options/);
    expect(errors.join('\n')).toMatch(/unknown name "missing"/);
  });

  it('computes outputs with bands and checks input ranges', () => {
    const [r] = runCalculator(BMI, { weight: 70, height: 175 });
    expect(r).toMatchObject({ key: 'bmi', value: 22.9, band: { text: 'طبیعی', level: 'normal' } });
    expect(() => runCalculator(BMI, { weight: 70 })).toThrow('«قد» را وارد کنید');
    expect(() => runCalculator(BMI, { weight: 70, height: 10 })).toThrow('کمتر از 30');
  });

  it('runs test cases with tolerance and band checks', () => {
    const results = runTestCases(BMI, [
      { inputs: { weight: 70, height: 175 }, expected: { bmi: 22.86 }, tolerance: 0.05, expectedBands: { bmi: 'طبیعی' } },
      { inputs: { weight: 50, height: 175 }, expected: { bmi: 20 } },
    ]);
    expect(results[0]!.passed).toBe(true);
    expect(results[1]).toMatchObject({ passed: false });
    expect(results[1]!.problems[0]).toMatch(/expected 20, got 16.3/);
  });
});
