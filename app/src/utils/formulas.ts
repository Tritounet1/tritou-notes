// Spreadsheet formulas, evaluated by a small parser (never `eval`: formulas come from shared
// pages and must not run code).
//
// =A1*2+B3, =SUM(A1:A9), =IF(B2>100;"cher";"ok"), =B1&" €"… Functions: SUM, AVERAGE, COUNT,
// COUNTA, MIN, MAX, IF, AND, OR, NOT, ROUND, ABS, CONCAT (also their French names: SOMME,
// MOYENNE, NB, NBVAL, SI, ET, OU, NON, ARRONDI). Arguments are separated by "," or ";".

type Scalar = number | string | boolean | null;
type Value = Scalar | { range: Scalar[] };

const ERRORS = ["#ERROR!", "#REF!", "#VALUE!", "#DIV/0!", "#NAME?", "#CIRCULAR!"];

class FormulaError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

const ALIASES: Record<string, string> = {
  SOMME: "SUM",
  MOYENNE: "AVERAGE",
  NB: "COUNT",
  NBVAL: "COUNTA",
  SI: "IF",
  ET: "AND",
  OU: "OR",
  NON: "NOT",
  ARRONDI: "ROUND",
  CONCATENER: "CONCAT",
};

/** Column letters to a 0-based index (A → 0, AA → 26). */
const columnIndex = (letters: string) => [...letters].reduce((n, c) => n * 26 + (c.charCodeAt(0) - 64), 0) - 1;
const columnLabel = (index: number) => {
  let label = "";
  for (let i = index; i >= 0; i = Math.floor(i / 26) - 1) label = String.fromCharCode(65 + (i % 26)) + label;
  return label;
};

const NUMBER = /^[+-]?(\d+([.,]\d*)?|[.,]\d+)(e[+-]?\d+)?$/i;

/** A cell's shown text as a value: "" is empty, numbers (also "1 200,5") are numbers. */
const cellValue = (text: string): Scalar => {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (ERRORS.includes(trimmed)) throw new FormulaError(trimmed);
  const compact = trimmed.replace(/[\s\u00a0\u202f]/g, "");
  if (NUMBER.test(compact)) return Number(compact.replace(",", "."));
  if (/^(TRUE|VRAI)$/i.test(trimmed)) return true;
  if (/^(FALSE|FAUX)$/i.test(trimmed)) return false;
  return text;
};

const toNumber = (value: Scalar): number => {
  if (value === null) return 0;
  if (typeof value === "number") return value;
  if (typeof value === "boolean") return value ? 1 : 0;
  const parsed = cellValue(value);
  if (typeof parsed === "number") return parsed;
  if (parsed === null) return 0;
  throw new FormulaError("#VALUE!");
};

const toText = (value: Scalar) => (value === null ? "" : typeof value === "boolean" ? (value ? "TRUE" : "FALSE") : typeof value === "number" ? format(value) : value);

const toBoolean = (value: Scalar) => (typeof value === "string" ? value.trim() !== "" && !/^(FALSE|FAUX|0)$/i.test(value.trim()) : Boolean(value));

/** Numbers without float noise (0.1+0.2 → 0.3). */
const format = (n: number) => String(Number(n.toPrecision(12)));

const scalar = (value: Value): Scalar => {
  if (value !== null && typeof value === "object") throw new FormulaError("#VALUE!");
  return value;
};

/** The values of the arguments, ranges flattened. */
const flatten = (args: Value[]) => args.flatMap((arg) => (arg !== null && typeof arg === "object" ? arg.range : [arg]));
/** Numbers of a range; typed-in arguments count even when they are text numbers. */
const numbersOf = (args: Value[]) =>
  args.flatMap((arg) => (arg !== null && typeof arg === "object" ? arg.range.filter((v): v is number => typeof v === "number") : [toNumber(arg)]));

const FUNCTIONS: Record<string, (args: Value[]) => Scalar> = {
  SUM: (args) => numbersOf(args).reduce((a, b) => a + b, 0),
  AVERAGE: (args) => {
    const numbers = numbersOf(args);
    if (!numbers.length) throw new FormulaError("#DIV/0!");
    return numbers.reduce((a, b) => a + b, 0) / numbers.length;
  },
  COUNT: (args) => flatten(args).filter((v) => typeof v === "number").length,
  COUNTA: (args) => flatten(args).filter((v) => v !== null && v !== "").length,
  MIN: (args) => {
    const numbers = numbersOf(args);
    return numbers.length ? Math.min(...numbers) : 0;
  },
  MAX: (args) => {
    const numbers = numbersOf(args);
    return numbers.length ? Math.max(...numbers) : 0;
  },
  IF: (args) => {
    if (args.length < 2 || args.length > 3) throw new FormulaError("#ERROR!");
    return toBoolean(scalar(args[0])) ? scalar(args[1]) : args.length === 3 ? scalar(args[2]) : false;
  },
  AND: (args) => flatten(args).every((v) => toBoolean(v)),
  OR: (args) => flatten(args).some((v) => toBoolean(v)),
  NOT: (args) => !toBoolean(scalar(args[0] ?? null)),
  ROUND: (args) => {
    const digits = args.length > 1 ? Math.trunc(toNumber(scalar(args[1]))) : 0;
    const factor = 10 ** digits;
    return Math.round(toNumber(scalar(args[0] ?? null)) * factor) / factor;
  },
  ABS: (args) => Math.abs(toNumber(scalar(args[0] ?? null))),
  CONCAT: (args) => flatten(args).map(toText).join(""),
};

const TOKEN = /\s*("(?:[^"]|"")*"|\d*\.?\d+(?:e[+-]?\d+)?|[A-Z]+\d+|[A-Z][A-Z0-9.]*|<>|<=|>=|[-+*/%^&=<>(),;:])/iy;

const tokenize = (input: string) => {
  const tokens: string[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < input.length) {
    const start = TOKEN.lastIndex;
    const match = TOKEN.exec(input);
    if (!match) {
      if (!input.slice(start).trim()) break;
      throw new FormulaError("#ERROR!");
    }
    tokens.push(match[1].startsWith('"') ? match[1] : match[1].toUpperCase());
  }
  return tokens;
};

/** Evaluates a formula (without its "="); `cell` gives a cell's shown text. */
export const evaluateFormula = (formula: string, cell: (key: string) => string): string => {
  try {
    const tokens = tokenize(formula);
    let position = 0;
    const peek = () => tokens[position];
    const next = () => tokens[position++];
    const expect = (token: string) => {
      if (next() !== token) throw new FormulaError("#ERROR!");
    };

    const reference = (key: string) => {
      const match = /^([A-Z]+)(\d+)$/.exec(key);
      if (!match || Number(match[2]) < 1) throw new FormulaError("#REF!");
      return { col: columnIndex(match[1]), row: Number(match[2]) - 1 };
    };

    const primary = (): Value => {
      const token = next();
      if (token === undefined) throw new FormulaError("#ERROR!");
      if (token.startsWith('"')) return token.slice(1, -1).replace(/""/g, '"');
      if (/^\d*\.?\d+(E[+-]?\d+)?$/.test(token)) return Number(token);
      if (token === "(") {
        const value = comparison();
        expect(")");
        return value;
      }
      if (/^[A-Z]+\d+$/.test(token)) {
        if (peek() !== ":") return cellValue(cell(token));
        next();
        const end = next();
        if (!end || !/^[A-Z]+\d+$/.test(end)) throw new FormulaError("#REF!");
        const [a, b] = [reference(token), reference(end)];
        const range: Scalar[] = [];
        for (let row = Math.min(a.row, b.row); row <= Math.max(a.row, b.row); row++)
          for (let col = Math.min(a.col, b.col); col <= Math.max(a.col, b.col); col++) range.push(cellValue(cell(`${columnLabel(col)}${row + 1}`)));
        return { range };
      }
      if (token === "TRUE" || token === "VRAI") return true;
      if (token === "FALSE" || token === "FAUX") return false;
      if (/^[A-Z]/.test(token) && peek() === "(") {
        const fn = FUNCTIONS[ALIASES[token] ?? token];
        if (!fn) throw new FormulaError("#NAME?");
        next();
        const args: Value[] = [];
        if (peek() !== ")") {
          do args.push(comparison());
          while ((peek() === "," || peek() === ";") && next());
        }
        expect(")");
        return fn(args);
      }
      throw new FormulaError(/^[A-Z]/.test(token) ? "#NAME?" : "#ERROR!");
    };

    const power = (): Value => {
      const base = primary();
      if (peek() !== "^") return base;
      next();
      return toNumber(scalar(base)) ** toNumber(scalar(unary()));
    };

    const unary = (): Value => {
      if (peek() === "-") {
        next();
        return -toNumber(scalar(unary()));
      }
      if (peek() === "+") {
        next();
        return toNumber(scalar(unary()));
      }
      return power();
    };

    const term = (): Value => {
      let value = unary();
      while (peek() === "*" || peek() === "/" || peek() === "%") {
        const operator = next();
        const [left, right] = [toNumber(scalar(value)), toNumber(scalar(unary()))];
        if (operator !== "*" && right === 0) throw new FormulaError("#DIV/0!");
        value = operator === "*" ? left * right : operator === "/" ? left / right : left % right;
      }
      return value;
    };

    const additive = (): Value => {
      let value = term();
      while (peek() === "+" || peek() === "-") {
        const operator = next();
        const [left, right] = [toNumber(scalar(value)), toNumber(scalar(term()))];
        value = operator === "+" ? left + right : left - right;
      }
      return value;
    };

    const concat = (): Value => {
      let value = additive();
      while (peek() === "&") {
        next();
        value = toText(scalar(value)) + toText(scalar(additive()));
      }
      return value;
    };

    const comparison = (): Value => {
      let value = concat();
      while (["=", "<>", "<", ">", "<=", ">="].includes(peek() ?? "")) {
        const operator = next();
        const [left, right] = [scalar(value), scalar(concat())];
        const numeric = typeof left !== "string" && typeof right !== "string";
        const a = numeric ? toNumber(left) : toText(left).toLowerCase();
        const b = numeric ? toNumber(right) : toText(right).toLowerCase();
        value = operator === "=" ? a === b : operator === "<>" ? a !== b : operator === "<" ? a < b : operator === ">" ? a > b : operator === "<=" ? a <= b : a >= b;
      }
      return value;
    };

    const result = scalar(comparison());
    if (position !== tokens.length) throw new FormulaError("#ERROR!");
    if (typeof result === "number" && !Number.isFinite(result)) throw new FormulaError("#DIV/0!");
    return toText(result);
  } catch (error) {
    return error instanceof FormulaError ? error.code : "#ERROR!";
  }
};

export interface SheetCell {
  value?: string;
  formula?: string;
}

/** Shown text of each cell of a sheet, formulas computed once (circular references flagged). */
export const sheetEvaluator = (cells: Record<string, SheetCell | unknown>) => {
  const cache = new Map<string, string>();
  const computing = new Set<string>();
  const display = (key: string): string => {
    const cached = cache.get(key);
    if (cached !== undefined) return cached;
    const cell = cells[key] as SheetCell | undefined;
    const source = String(cell?.formula || cell?.value || "");
    if (!source.startsWith("=")) {
      cache.set(key, source);
      return source;
    }
    if (computing.has(key)) return "#CIRCULAR!";
    computing.add(key);
    const result = evaluateFormula(source.slice(1), display);
    computing.delete(key);
    cache.set(key, result);
    return result;
  };
  return display;
};
