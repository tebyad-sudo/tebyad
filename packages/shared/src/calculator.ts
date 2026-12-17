/**
 * Declarative medical calculators (architecture row 18).
 *
 * A calculator is JSON: typed inputs, optional intermediate variables, outputs
 * with a formula and optional interpretation bands, and test cases. Formulas use
 * a tiny expression language evaluated by this file only — no `eval`, no
 * `Function`, no property access, no loops — so a content admin can never run
 * code. The same engine runs on the server (validation + test cases before
 * publish) and in the browser (instant and offline results).
 *
 * Expression grammar (precedence low → high):
 *   cond ? a : b
 *   or            and            not
 *   == != < <= > >=
 *   + -           * / %          unary -   ^ (right-assoc power)
 *   number | identifier | fn(args) | ( expr )
 * Functions: min max abs round(x, digits) floor ceil sqrt pow ln log10 exp clamp(x, lo, hi) if(cond, a, b)
 * Booleans are numbers (true = 1, false = 0), so a checkbox input is 0/1.
 */

export type Expr =
  | { t: 'num'; v: number }
  | { t: 'var'; name: string }
  | { t: 'un'; op: '-' | 'not'; a: Expr }
  | { t: 'bin'; op: string; a: Expr; b: Expr }
  | { t: 'cond'; c: Expr; a: Expr; b: Expr }
  | { t: 'call'; fn: string; args: Expr[] };

export class CalculatorError extends Error {}

const FUNCTIONS: Record<string, { arity: [number, number]; fn: (...a: number[]) => number }> = {
  min: { arity: [1, 20], fn: (...a) => Math.min(...a) },
  max: { arity: [1, 20], fn: (...a) => Math.max(...a) },
  abs: { arity: [1, 1], fn: Math.abs },
  round: {
    arity: [1, 2],
    fn: (x, d = 0) => {
      const f = 10 ** Math.max(0, Math.min(10, Math.trunc(d)));
      return Math.round((x + Number.EPSILON) * f) / f;
    },
  },
  floor: { arity: [1, 1], fn: Math.floor },
  ceil: { arity: [1, 1], fn: Math.ceil },
  sqrt: { arity: [1, 1], fn: Math.sqrt },
  pow: { arity: [2, 2], fn: Math.pow },
  ln: { arity: [1, 1], fn: Math.log },
  log10: { arity: [1, 1], fn: Math.log10 },
  exp: { arity: [1, 1], fn: Math.exp },
  clamp: { arity: [3, 3], fn: (x, lo, hi) => Math.min(Math.max(x, lo), hi) },
  if: { arity: [3, 3], fn: (c, a, b) => (c ? a : b) },
};

type Token = { k: 'num'; v: number } | { k: 'id'; v: string } | { k: 'op'; v: string };

const MAX_EXPR_LENGTH = 2000;

function tokenize(src: string): Token[] {
  if (src.length > MAX_EXPR_LENGTH) throw new CalculatorError('expression too long');
  const out: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+\.?\d*|\.\d+)(e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      out.push({ k: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
    if (id) {
      out.push({ k: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    const op = /^(<=|>=|==|!=|&&|\|\||[-+*/%^()<>?:,!])/.exec(src.slice(i));
    if (op) {
      const v = op[0] === '&&' ? 'and' : op[0] === '||' ? 'or' : op[0] === '!' ? 'not' : op[0];
      out.push({ k: 'op', v });
      i += op[0].length;
      continue;
    }
    throw new CalculatorError(`unexpected character "${c}" at ${i}`);
  }
  return out;
}

/** Parses an expression into an AST. Throws CalculatorError with a readable message. */
export function parseExpression(src: string): Expr {
  const tokens = tokenize(src);
  let pos = 0;
  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const t = peek();
    return !!t && ((t.k === 'op' && t.v === v) || (t.k === 'id' && t.v === v && (v === 'and' || v === 'or' || v === 'not')));
  };
  const expect = (v: string) => {
    if (!isOp(v)) throw new CalculatorError(`expected "${v}"`);
    pos++;
  };

  const ternary = (): Expr => {
    const c = or();
    if (isOp('?')) {
      pos++;
      const a = ternary();
      expect(':');
      return { t: 'cond', c, a, b: ternary() };
    }
    return c;
  };
  const or = (): Expr => {
    let a = and();
    while (isOp('or')) {
      pos++;
      a = { t: 'bin', op: 'or', a, b: and() };
    }
    return a;
  };
  const and = (): Expr => {
    let a = not();
    while (isOp('and')) {
      pos++;
      a = { t: 'bin', op: 'and', a, b: not() };
    }
    return a;
  };
  const not = (): Expr => {
    if (isOp('not')) {
      pos++;
      return { t: 'un', op: 'not', a: not() };
    }
    return cmp();
  };
  const cmp = (): Expr => {
    let a = add();
    for (;;) {
      const t = peek();
      if (t?.k === 'op' && ['==', '!=', '<', '<=', '>', '>='].includes(t.v)) {
        pos++;
        a = { t: 'bin', op: t.v, a, b: add() };
      } else return a;
    }
  };
  const add = (): Expr => {
    let a = mul();
    for (;;) {
      const t = peek();
      if (t?.k === 'op' && (t.v === '+' || t.v === '-')) {
        pos++;
        a = { t: 'bin', op: t.v, a, b: mul() };
      } else return a;
    }
  };
  const mul = (): Expr => {
    let a = unary();
    for (;;) {
      const t = peek();
      if (t?.k === 'op' && (t.v === '*' || t.v === '/' || t.v === '%')) {
        pos++;
        a = { t: 'bin', op: t.v, a, b: unary() };
      } else return a;
    }
  };
  const unary = (): Expr => {
    if (isOp('-')) {
      pos++;
      return { t: 'un', op: '-', a: unary() };
    }
    if (isOp('+')) {
      pos++;
      return unary();
    }
    return power();
  };
  const power = (): Expr => {
    const base = atom();
    if (isOp('^')) {
      pos++;
      return { t: 'bin', op: '^', a: base, b: unary() };
    }
    return base;
  };
  const atom = (): Expr => {
    const t = peek();
    if (!t) throw new CalculatorError('unexpected end of expression');
    pos++;
    if (t.k === 'num') return { t: 'num', v: t.v };
    if (t.k === 'id') {
      if (t.v === 'true') return { t: 'num', v: 1 };
      if (t.v === 'false') return { t: 'num', v: 0 };
      if (isOp('(')) {
        pos++;
        const f = FUNCTIONS[t.v];
        if (!f) throw new CalculatorError(`unknown function "${t.v}"`);
        const args: Expr[] = [];
        if (!isOp(')')) {
          args.push(ternary());
          while (isOp(',')) {
            pos++;
            args.push(ternary());
          }
        }
        expect(')');
        if (args.length < f.arity[0] || args.length > f.arity[1]) throw new CalculatorError(`wrong number of arguments for ${t.v}`);
        return { t: 'call', fn: t.v, args };
      }
      return { t: 'var', name: t.v };
    }
    if (t.v === '(') {
      const e = ternary();
      expect(')');
      return e;
    }
    throw new CalculatorError(`unexpected "${t.v}"`);
  };

  const e = ternary();
  if (pos < tokens.length) throw new CalculatorError(`unexpected "${(tokens[pos] as Token).v}"`);
  return e;
}

export function variablesOf(e: Expr, out = new Set<string>()): Set<string> {
  switch (e.t) {
    case 'var':
      out.add(e.name);
      break;
    case 'un':
      variablesOf(e.a, out);
      break;
    case 'bin':
      variablesOf(e.a, out);
      variablesOf(e.b, out);
      break;
    case 'cond':
      variablesOf(e.c, out);
      variablesOf(e.a, out);
      variablesOf(e.b, out);
      break;
    case 'call':
      e.args.forEach((a) => variablesOf(a, out));
      break;
  }
  return out;
}

export function evaluate(e: Expr, scope: Readonly<Record<string, number>>): number {
  switch (e.t) {
    case 'num':
      return e.v;
    case 'var': {
      // Own properties only: "constructor", "__proto__" etc. must never resolve to prototype members.
      const v = Object.hasOwn(scope, e.name) ? scope[e.name] : undefined;
      if (typeof v !== 'number') throw new CalculatorError(`unknown variable "${e.name}"`);
      return v;
    }
    case 'un': {
      const a = evaluate(e.a, scope);
      return e.op === '-' ? -a : a ? 0 : 1;
    }
    case 'cond':
      return evaluate(e.c, scope) ? evaluate(e.a, scope) : evaluate(e.b, scope);
    case 'call':
      return FUNCTIONS[e.fn]!.fn(...e.args.map((a) => evaluate(a, scope)));
    case 'bin': {
      if (e.op === 'and') return evaluate(e.a, scope) && evaluate(e.b, scope) ? 1 : 0;
      if (e.op === 'or') return evaluate(e.a, scope) || evaluate(e.b, scope) ? 1 : 0;
      const a = evaluate(e.a, scope);
      const b = evaluate(e.b, scope);
      switch (e.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return a / b;
        case '%':
          return a % b;
        case '^':
          return a ** b;
        case '==':
          return a === b ? 1 : 0;
        case '!=':
          return a !== b ? 1 : 0;
        case '<':
          return a < b ? 1 : 0;
        case '<=':
          return a <= b ? 1 : 0;
        case '>':
          return a > b ? 1 : 0;
        case '>=':
          return a >= b ? 1 : 0;
      }
      throw new CalculatorError(`unknown operator ${e.op}`);
    }
  }
}

// ---------------------------------------------------------------- definitions

export interface CalculatorInput {
  key: string;
  label: string;
  type: 'number' | 'select' | 'boolean';
  unit?: string;
  min?: number;
  max?: number;
  step?: number;
  /** For `select`: each option maps to a number used in formulas (e.g. score points). */
  options?: { value: number; label: string }[];
  default?: number;
  help?: string;
}

export interface CalculatorOutput {
  key: string;
  label: string;
  expr: string;
  unit?: string;
  decimals?: number;
  /** First band whose `when` is true is shown, e.g. { when: "score >= 2", text: "پرخطر" }. */
  bands?: { when: string; text: string; level?: 'normal' | 'warning' | 'danger' }[];
}

export interface CalculatorDefinition {
  inputs: CalculatorInput[];
  variables?: { key: string; expr: string }[];
  outputs: CalculatorOutput[];
  /** Citation for the formula; shown under the result. */
  references?: string[];
  note?: string;
}

export interface CalculatorTestCase {
  inputs: Record<string, number>;
  expected: Record<string, number>;
  /** Absolute tolerance, default 0.01. */
  tolerance?: number;
  /** Optional expected band text per output. */
  expectedBands?: Record<string, string>;
}

const KEY_RE = /^[a-z][a-z0-9_]{0,39}$/;
const RESERVED = new Set([...Object.keys(FUNCTIONS), 'and', 'or', 'not', 'true', 'false', ...Object.getOwnPropertyNames(Object.prototype)]);

/** Returns a list of problems (empty = valid). Checks names, ranges, formulas and that formulas only use known names. */
export function validateCalculator(def: CalculatorDefinition): string[] {
  const errors: string[] = [];
  const known = new Set<string>();
  const addKey = (key: string, where: string) => {
    if (!KEY_RE.test(key) || RESERVED.has(key)) errors.push(`${where}: invalid key "${key}"`);
    else if (known.has(key)) errors.push(`${where}: duplicate key "${key}"`);
    known.add(key);
  };
  if (!Array.isArray(def.inputs) || def.inputs.length === 0 || def.inputs.length > 50) errors.push('inputs: 1..50 required');
  if (!Array.isArray(def.outputs) || def.outputs.length === 0 || def.outputs.length > 20) errors.push('outputs: 1..20 required');
  for (const i of def.inputs ?? []) {
    addKey(i.key, `input ${i.key}`);
    if (!i.label) errors.push(`input ${i.key}: label required`);
    if (!['number', 'select', 'boolean'].includes(i.type)) errors.push(`input ${i.key}: bad type`);
    if (i.type === 'select' && (!i.options || i.options.length < 2)) errors.push(`input ${i.key}: select needs 2+ options`);
    if (i.min !== undefined && i.max !== undefined && i.min > i.max) errors.push(`input ${i.key}: min > max`);
  }
  const checkExpr = (src: string, where: string) => {
    try {
      for (const v of variablesOf(parseExpression(src))) if (!known.has(v)) errors.push(`${where}: unknown name "${v}"`);
    } catch (e) {
      errors.push(`${where}: ${(e as Error).message}`);
    }
  };
  for (const v of def.variables ?? []) {
    checkExpr(v.expr, `variable ${v.key}`);
    addKey(v.key, `variable ${v.key}`);
  }
  for (const o of def.outputs ?? []) {
    if (!o.label) errors.push(`output ${o.key}: label required`);
    checkExpr(o.expr, `output ${o.key}`);
    addKey(o.key, `output ${o.key}`);
    for (const [n, b] of (o.bands ?? []).entries()) checkExpr(b.when, `output ${o.key} band ${n + 1}`);
  }
  return errors;
}

export interface CalculatorResult {
  key: string;
  label: string;
  value: number;
  display: string;
  unit?: string;
  band?: { text: string; level?: 'normal' | 'warning' | 'danger' };
}

/**
 * Validates inputs (required, numeric, range, option values) and computes outputs.
 * Throws CalculatorError with a Persian message for the user on bad input.
 */
export function runCalculator(def: CalculatorDefinition, raw: Record<string, number | undefined>): CalculatorResult[] {
  const scope: Record<string, number> = Object.create(null) as Record<string, number>;
  for (const i of def.inputs) {
    const v = raw[i.key] ?? i.default;
    if (v === undefined || v === null || Number.isNaN(v)) throw new CalculatorError(`«${i.label}» را وارد کنید`);
    if (typeof v !== 'number' || !Number.isFinite(v)) throw new CalculatorError(`«${i.label}» باید عدد باشد`);
    if (i.type === 'boolean' && v !== 0 && v !== 1) throw new CalculatorError(`«${i.label}» نامعتبر است`);
    if (i.type === 'select' && !i.options!.some((o) => o.value === v)) throw new CalculatorError(`«${i.label}» نامعتبر است`);
    if (i.min !== undefined && v < i.min) throw new CalculatorError(`«${i.label}» نباید کمتر از ${i.min} باشد`);
    if (i.max !== undefined && v > i.max) throw new CalculatorError(`«${i.label}» نباید بیشتر از ${i.max} باشد`);
    scope[i.key] = v;
  }
  for (const v of def.variables ?? []) scope[v.key] = evaluate(parseExpression(v.expr), scope);
  const out: CalculatorResult[] = [];
  for (const o of def.outputs) {
    const value = evaluate(parseExpression(o.expr), scope);
    if (!Number.isFinite(value)) throw new CalculatorError(`نتیجه «${o.label}» با این مقادیر قابل محاسبه نیست`);
    scope[o.key] = value;
    const decimals = o.decimals ?? 2;
    const rounded = FUNCTIONS.round!.fn(value, decimals);
    const band = o.bands?.find((b) => evaluate(parseExpression(b.when), scope));
    out.push({
      key: o.key,
      label: o.label,
      value: rounded,
      display: rounded.toLocaleString('fa-IR', { maximumFractionDigits: decimals }),
      unit: o.unit,
      band: band ? { text: band.text, level: band.level } : undefined,
    });
  }
  return out;
}

export interface TestCaseOutcome {
  index: number;
  passed: boolean;
  problems: string[];
}

/** Runs every test case; publish is allowed only when all pass (and there is at least one). */
export function runTestCases(def: CalculatorDefinition, cases: CalculatorTestCase[]): TestCaseOutcome[] {
  return cases.map((tc, index) => {
    const problems: string[] = [];
    try {
      const results = new Map(runCalculator(def, tc.inputs).map((r) => [r.key, r]));
      for (const [key, expected] of Object.entries(tc.expected)) {
        const r = results.get(key);
        if (!r) problems.push(`missing output ${key}`);
        else if (Math.abs(r.value - expected) > (tc.tolerance ?? 0.01)) problems.push(`${key}: expected ${expected}, got ${r.value}`);
      }
      for (const [key, text] of Object.entries(tc.expectedBands ?? {})) {
        const got = results.get(key)?.band?.text;
        if (got !== text) problems.push(`${key} band: expected "${text}", got "${got ?? '-'}"`);
      }
    } catch (e) {
      problems.push((e as Error).message);
    }
    return { index, passed: problems.length === 0, problems };
  });
}
