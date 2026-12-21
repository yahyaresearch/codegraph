export interface ValidationIssue {
  field: string;
  code: string;
  message: string;
}

export type ValidationResult<T> =
  | { ok: true; value: T; errors: [] }
  | { ok: false; value: null; errors: ValidationIssue[] };

export interface FieldRule<T = unknown> {
  validate: (input: unknown, field: string) => ValidationResult<T>;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function fail<T>(field: string, code: string, message: string): ValidationResult<T> {
  return { ok: false, value: null, errors: [{ field, code, message }] };
}

function ok<T>(value: T): ValidationResult<T> {
  return { ok: true, value, errors: [] };
}

export function stringRule(opts: {
  required?: boolean;
  trim?: boolean;
  min?: number;
  max?: number;
  pattern?: RegExp;
  patternMessage?: string;
  email?: boolean;
  defaultValue?: string;
  custom?: (val: string) => string | null;
} = {}): FieldRule<string> {
  const required = opts.required ?? true;
  const trim = opts.trim ?? true;
  return {
    validate(input: unknown, field: string): ValidationResult<string> {
      if (input === undefined || input === null || input === '') {
        if (opts.defaultValue !== undefined) return ok(opts.defaultValue);
        if (!required) return ok('');
        return fail(field, 'REQUIRED', `${field} is required.`);
      }
      if (typeof input !== 'string') {
        return fail(field, 'TYPE_STRING', `${field} must be a string.`);
      }
      const val = trim ? input.trim() : input;
      if (required && val.length === 0) {
        return fail(field, 'REQUIRED', `${field} is required.`);
      }
      if (!required && val.length === 0) {
        return ok('');
      }
      if (opts.min !== undefined && val.length < opts.min) {
        return fail(field, 'MIN_LENGTH', `${field} must be at least ${opts.min} characters.`);
      }
      if (opts.max !== undefined && val.length > opts.max) {
        return fail(field, 'MAX_LENGTH', `${field} must be at most ${opts.max} characters.`);
      }
      if (opts.email && !EMAIL_RE.test(val)) {
        return fail(field, 'INVALID_EMAIL', `${field} must be a valid email address.`);
      }
      if (opts.pattern && !opts.pattern.test(val)) {
        return fail(field, 'PATTERN', opts.patternMessage ?? `${field} has an invalid format.`);
      }
      if (opts.custom) {
        const err = opts.custom(val);
        if (err) return fail(field, 'CUSTOM', err);
      }
      return ok(val);
    },
  };
}

export function numberRule(opts: {
  required?: boolean;
  integer?: boolean;
  min?: number;
  max?: number;
  defaultValue?: number;
} = {}): FieldRule<number> {
  const required = opts.required ?? true;
  return {
    validate(input: unknown, field: string): ValidationResult<number> {
      if (input === undefined || input === null || input === '') {
        if (opts.defaultValue !== undefined) return ok(opts.defaultValue);
        if (!required) return ok(0);
        return fail(field, 'REQUIRED', `${field} is required.`);
      }
      const num = typeof input === 'number' ? input : Number(input);
      if (!Number.isFinite(num)) {
        return fail(field, 'TYPE_NUMBER', `${field} must be a valid number.`);
      }
      if (opts.integer && !Number.isInteger(num)) {
        return fail(field, 'INTEGER_ONLY', `${field} must be a whole number.`);
      }
      if (opts.min !== undefined && num < opts.min) {
        return fail(field, 'MIN_VALUE', `${field} must be at least ${opts.min}.`);
      }
      if (opts.max !== undefined && num > opts.max) {
        return fail(field, 'MAX_VALUE', `${field} must be at most ${opts.max}.`);
      }
      return ok(num);
    },
  };
}

export function booleanRule(opts: { required?: boolean; defaultValue?: boolean } = {}): FieldRule<boolean> {
  const required = opts.required ?? false;
  return {
    validate(input: unknown, field: string): ValidationResult<boolean> {
      if (input === undefined || input === null) {
        if (opts.defaultValue !== undefined) return ok(opts.defaultValue);
        if (!required) return ok(false);
        return fail(field, 'REQUIRED', `${field} is required.`);
      }
      if (typeof input !== 'boolean') {
        return fail(field, 'TYPE_BOOLEAN', `${field} must be true or false.`);
      }
      return ok(input);
    },
  };
}

export function enumRule<T extends string>(allowed: readonly T[], opts: { required?: boolean; defaultValue?: T } = {}): FieldRule<T> {
  const required = opts.required ?? true;
  const set = new Set<string>(allowed);
  return {
    validate(input: unknown, field: string): ValidationResult<T> {
      if (input === undefined || input === null || input === '') {
        if (opts.defaultValue !== undefined) return ok(opts.defaultValue);
        if (!required) return ok(allowed[0]);
        return fail(field, 'REQUIRED', `${field} is required.`);
      }
      if (typeof input !== 'string' || !set.has(input)) {
        return fail(field, 'ENUM', `${field} must be one of: ${allowed.join(', ')}.`);
      }
      return ok(input as T);
    },
  };
}

export function arrayRule<T>(itemRule: FieldRule<T>, opts: { required?: boolean; min?: number; max?: number } = {}): FieldRule<T[]> {
  const required = opts.required ?? true;
  return {
    validate(input: unknown, field: string): ValidationResult<T[]> {
      if (input === undefined || input === null) {
        if (!required) return ok([]);
        return fail(field, 'REQUIRED', `${field} is required.`);
      }
      if (!Array.isArray(input)) {
        return fail(field, 'TYPE_ARRAY', `${field} must be an array.`);
      }
      if (opts.min !== undefined && input.length < opts.min) {
        return fail(field, 'MIN_ITEMS', `${field} must contain at least ${opts.min} items.`);
      }
      if (opts.max !== undefined && input.length > opts.max) {
        return fail(field, 'MAX_ITEMS', `${field} must contain at most ${opts.max} items.`);
      }
      const values: T[] = [];
      const errors: ValidationIssue[] = [];
      for (let i = 0; i < input.length; i += 1) {
        const res = itemRule.validate(input[i], `${field}[${i}]`);
        if (res.ok) values.push(res.value);
        else errors.push(...res.errors);
      }
      if (errors.length > 0) return { ok: false, value: null, errors };
      return ok(values);
    },
  };
}

export function objectRule<T extends Record<string, unknown>>(
  shape: { [K in keyof T]: FieldRule<T[K]> },
  customCheck?: (obj: T) => ValidationIssue[],
): FieldRule<T> {
  return {
    validate(input: unknown, field: string): ValidationResult<T> {
      if (!input || typeof input !== 'object' || Array.isArray(input)) {
        return fail(field, 'TYPE_OBJECT', `${field} must be an object.`);
      }
      const record = input as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      const errors: ValidationIssue[] = [];

      for (const key of Object.keys(shape) as Array<keyof T>) {
        const rule = shape[key];
        const path = field ? `${field}.${String(key)}` : String(key);
        const res = rule.validate(record[String(key)], path);
        if (res.ok) out[String(key)] = res.value;
        else errors.push(...res.errors);
      }

      if (errors.length > 0) return { ok: false, value: null, errors };
      const typed = out as T;
      if (customCheck) {
        const extra = customCheck(typed);
        if (extra.length > 0) return { ok: false, value: null, errors: extra };
      }
      return ok(typed);
    },
  };
}

export function validateObject<T extends Record<string, unknown>>(
  input: unknown,
  shape: { [K in keyof T]: FieldRule<T[K]> },
  customCheck?: (obj: T) => ValidationIssue[],
): ValidationResult<T> {
  return objectRule(shape, customCheck).validate(input, '');
}

export function parsePaginationParams(
  searchParams: URLSearchParams,
  defaultLimit = 50,
  maxLimit = 200,
): { limit: number; offset: number } {
  const rawLimit = Number(searchParams.get('limit') ?? defaultLimit);
  const rawOffset = Number(searchParams.get('offset') ?? 0);
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(maxLimit, Math.trunc(rawLimit))) : defaultLimit;
  const offset = Number.isFinite(rawOffset) ? Math.max(0, Math.trunc(rawOffset)) : 0;
  return { limit, offset };
}

