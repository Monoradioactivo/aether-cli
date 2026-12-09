import * as moment from "moment";

export class AetherError extends Error {
  public readonly statusCode: number;
  public readonly requestId?: string;
  public readonly code?: string;
  public readonly requiredScopes?: string[];
  public readonly expiresAt?: number;

  constructor(
    message: string,
    statusCode: number,
    requestId?: string,
    code?: string,
    requiredScopes?: string[],
    expiresAt?: number
  ) {
    super(message);
    this.name = "AetherError";
    this.statusCode = statusCode;
    this.requestId = requestId;
    this.code = code;
    this.requiredScopes = requiredScopes;
    this.expiresAt = expiresAt;
    Object.setPrototypeOf(this, AetherError.prototype);
  }
}

const EARLIEST_PLAUSIBLE_EXPIRY_MS = Date.UTC(2020, 0, 1);
const EXPIRY_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;
const ISO_INSTANT_WITH_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2})$/;

function expiryMillisFrom(value: unknown): number | undefined {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) ? value : undefined;
  }
  if (typeof value === "string" && ISO_INSTANT_WITH_TIME.test(value)) {
    const instant = moment.utc(value, moment.ISO_8601, true);
    return instant.isValid() ? instant.valueOf() : undefined;
  }
  return undefined;
}

export function readExpiresAt(parsed: unknown, now: number = Date.now()): number | undefined {
  if (parsed === null || typeof parsed !== "object") {
    return undefined;
  }
  const body = parsed as { expires_at?: unknown; expiresAt?: unknown };
  const millis = expiryMillisFrom(body.expires_at !== undefined ? body.expires_at : body.expiresAt);
  if (millis === undefined || millis < EARLIEST_PLAUSIBLE_EXPIRY_MS || millis > now + EXPIRY_CLOCK_SKEW_MS) {
    return undefined;
  }
  return millis;
}

export interface ValidationFieldError {
  field: string;
  message: string;
}

function withSentenceHead(message: string): string {
  const trimmed = message.trimEnd();
  return trimmed.endsWith(".") ? trimmed : `${trimmed}.`;
}

export function readValidationErrors(parsed: unknown): ValidationFieldError[] | undefined {
  if (parsed === null || typeof parsed !== "object") {
    return undefined;
  }
  const value = (parsed as { errors?: unknown }).errors;
  if (!Array.isArray(value) || value.length === 0) {
    return undefined;
  }
  const errors: ValidationFieldError[] = [];
  for (const item of value) {
    if (item === null || typeof item !== "object") {
      return undefined;
    }
    const field = (item as { field?: unknown }).field;
    const message = (item as { message?: unknown }).message;
    if (typeof field !== "string" || field.length === 0 || typeof message !== "string" || message.length === 0) {
      return undefined;
    }
    errors.push({ field, message });
  }
  return errors;
}

export function readRetryAfterSeconds(parsed: unknown): number | undefined {
  if (parsed === null || typeof parsed !== "object") {
    return undefined;
  }
  const value = (parsed as { retryAfterSeconds?: unknown }).retryAfterSeconds;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    return undefined;
  }
  return value;
}

export function messageWithValidationErrors(message: string, errors?: ValidationFieldError[]): string {
  if (!errors || errors.length === 0) {
    return message;
  }
  const details = errors.map((entry) => `${entry.field}: ${entry.message}`).join(" ");
  return `${withSentenceHead(message)} ${details}`;
}

export function messageWithRetryAfterSeconds(message: string, retryAfterSeconds?: number): string {
  if (retryAfterSeconds === undefined) {
    return message;
  }
  return `${withSentenceHead(message)} Retry after ${retryAfterSeconds} seconds.`;
}
