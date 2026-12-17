/**
 * Safe calculator for agent mode (build prompt §14.2): a small recursive-descent parser,
 * never `eval`. Supports + - * / % (remainder) ^ (or **), parentheses, n!, the constants
 * pi and e, and common functions. Throws CalcError with a short, model-readable message.
 */

export class CalcError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalcError";
  }
}

const MAX_LENGTH = 300;
const MAX_DEPTH = 60;

const CONSTANTS: Record<string, number> = { pi: Math.PI, e: Math.E, tau: Math.PI * 2 };

const FUNCTIONS: Record<string, { min: number; max: number; fn: (...a: number[]) => number }> = {
  sqrt: { min: 1, max: 1, fn: Math.sqrt },
  cbrt: { min: 1, max: 1, fn: Math.cbrt },
  abs: { min: 1, max: 1, fn: Math.abs },
  floor: { min: 1, max: 1, fn: Math.floor },
  ceil: { min: 1, max: 1, fn: Math.ceil },
  round: {
    min: 1,
    max: 2,
    fn: (x, digits = 0) => {
      const f = 10 ** Math.max(0, Math.min(12, Math.trunc(digits)));
      return Math.round(x * f) / f;
    },
  },
  sin: { min: 1, max: 1, fn: Math.sin },
  cos: { min: 1, max: 1, fn: Math.cos },
  tan: { min: 1, max: 1, fn: Math.tan },
  asin: { min: 1, max: 1, fn: Math.asin },
  acos: { min: 1, max: 1, fn: Math.acos },
  atan: { min: 1, max: 1, fn: Math.atan },
  log: { min: 1, max: 2, fn: (x, base) => (base === undefined ? Math.log10(x) : Math.log(x) / Math.log(base)) },
  log10: { min: 1, max: 1, fn: Math.log10 },
  log2: { min: 1, max: 1, fn: Math.log2 },
  ln: { min: 1, max: 1, fn: Math.log },
  exp: { min: 1, max: 1, fn: Math.exp },
  pow: { min: 2, max: 2, fn: Math.pow },
  min: { min: 1, max: 50, fn: Math.min },
  max: { min: 1, max: 50, fn: Math.max },
};

type Token = { kind: "num"; value: number } | { kind: "id"; value: string } | { kind: "op"; value: string };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i]!;
    if (/\s/.test(c)) {
      i++;
      continue;
    }
    const num = /^(\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?/i.exec(src.slice(i));
    if (num) {
      tokens.push({ kind: "num", value: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = /^[a-z_][a-z0-9_]*/i.exec(src.slice(i));
    if (id) {
      tokens.push({ kind: "id", value: id[0].toLowerCase() });
      i += id[0].length;
      continue;
    }
    if (src.startsWith("**", i)) {
      tokens.push({ kind: "op", value: "^" });
      i += 2;
      continue;
    }
    const op = c === "×" ? "*" : c === "÷" ? "/" : c === "−" ? "-" : c;
    if ("+-*/%^()!,".includes(op)) {
      tokens.push({ kind: "op", value: op });
      i++;
      continue;
    }
    throw new CalcError(`Unexpected character "${c}"`);
  }
  return tokens;
}

function factorial(n: number): number {
  if (!Number.isInteger(n) || n < 0) throw new CalcError("Factorial needs a whole number ≥ 0");
  if (n > 170) throw new CalcError("Factorial too large");
  let r = 1;
  for (let k = 2; k <= n; k++) r *= k;
  return r;
}

export function evaluate(expression: string): number {
  const src = expression.trim();
  if (!src) throw new CalcError("Empty expression");
  if (src.length > MAX_LENGTH) throw new CalcError(`Expression longer than ${MAX_LENGTH} characters`);
  const tokens = tokenize(src);
  let pos = 0;
  let depth = 0;

  const peek = () => tokens[pos];
  const isOp = (v: string) => {
    const t = tokens[pos];
    return t?.kind === "op" && t.value === v;
  };
  const expectOp = (v: string) => {
    if (!isOp(v)) throw new CalcError(`Expected "${v}"`);
    pos++;
  };
  const enter = () => {
    if (++depth > MAX_DEPTH) throw new CalcError("Expression nested too deeply");
  };

  function expr(): number {
    enter();
    let v = term();
    while (isOp("+") || isOp("-")) {
      const op = (tokens[pos++] as { value: string }).value;
      const r = term();
      v = op === "+" ? v + r : v - r;
    }
    depth--;
    return v;
  }

  function term(): number {
    let v = unary();
    while (isOp("*") || isOp("/") || isOp("%")) {
      const op = (tokens[pos++] as { value: string }).value;
      const r = unary();
      if ((op === "/" || op === "%") && r === 0) throw new CalcError("Division by zero");
      v = op === "*" ? v * r : op === "/" ? v / r : v % r;
    }
    return v;
  }

  function unary(): number {
    if (isOp("-")) {
      pos++;
      enter();
      const v = -unary();
      depth--;
      return v;
    }
    if (isOp("+")) {
      pos++;
      return unary();
    }
    return power();
  }

  function power(): number {
    const base = postfix();
    if (isOp("^")) {
      pos++;
      enter();
      const exp = unary(); // right-associative: 2^3^2 = 2^9
      depth--;
      return base ** exp;
    }
    return base;
  }

  function postfix(): number {
    let v = primary();
    while (isOp("!")) {
      pos++;
      v = factorial(v);
    }
    return v;
  }

  function primary(): number {
    const t = peek();
    if (!t) throw new CalcError("Expression ends too early");
    if (t.kind === "num") {
      pos++;
      return t.value;
    }
    if (t.kind === "id") {
      pos++;
      const fn = FUNCTIONS[t.value];
      if (fn && isOp("(")) {
        pos++;
        const args: number[] = [];
        if (!isOp(")")) {
          args.push(expr());
          while (isOp(",")) {
            pos++;
            args.push(expr());
          }
        }
        expectOp(")");
        if (args.length < fn.min || args.length > fn.max) throw new CalcError(`Wrong number of arguments for ${t.value}()`);
        return fn.fn(...args);
      }
      const c = CONSTANTS[t.value];
      if (c !== undefined) return c;
      throw new CalcError(`Unknown name "${t.value}"`);
    }
    if (t.value === "(") {
      pos++;
      const v = expr();
      expectOp(")");
      return v;
    }
    throw new CalcError(`Unexpected "${t.value}"`);
  }

  const result = expr();
  if (pos < tokens.length) throw new CalcError(`Unexpected "${(tokens[pos] as { value: string | number }).value}"`);
  if (!Number.isFinite(result)) throw new CalcError("The result is not a finite number");
  return result;
}

/** Result as text: up to 12 significant digits, marked approximate past exact-integer range. */
export function formatResult(n: number): string {
  if (Number.isInteger(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER) return String(n);
  const text = String(Number(n.toPrecision(12)));
  return Math.abs(n) > Number.MAX_SAFE_INTEGER ? `≈ ${text}` : text;
}
