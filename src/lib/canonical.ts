/**
 * Deterministic ("canonical") JSON serialisation.
 *
 * WHY THIS FILE EXISTS
 * --------------------
 * We hash payloads. `{"a":1,"b":2}` and `{"b":2,"a":1}` are the same object but
 * different strings, so they produce different SHA-256 digests. If we hashed
 * `JSON.stringify(payload)` directly, a payload that survived a round trip
 * through Postgres (which does not preserve JSON key order) would hash
 * differently on verification than it did on insert — and the audit chain would
 * report tampering that never happened.
 *
 * So: sort object keys recursively, preserve array order (arrays ARE ordered
 * data), no whitespace.
 *
 * Deliberate restrictions, because silent coercion is how hash bugs happen:
 *   - `undefined`, functions and symbols are rejected, not dropped.
 *   - Non-finite numbers (NaN, Infinity) are rejected — JSON has no
 *     representation for them and JSON.stringify turns them into null.
 *   - Dates are rejected. Format them as ISO strings at the call site so the
 *     precision is an explicit decision, not an accident.
 */

export type CanonicalValue =
  | string
  | number
  | boolean
  | null
  | CanonicalValue[]
  | { [key: string]: CanonicalValue };

export class CanonicalError extends Error {
  constructor(message: string, public readonly path: string) {
    super(`${message} (at ${path || "root"})`);
    this.name = "CanonicalError";
  }
}

export function canonicalize(value: unknown, path = ""): string {
  if (value === null) return "null";

  const t = typeof value;

  if (t === "string") return JSON.stringify(value);

  if (t === "number") {
    if (!Number.isFinite(value as number)) {
      throw new CanonicalError(`Non-finite number ${String(value)}`, path);
    }
    // JSON.stringify gives the shortest round-trippable representation,
    // which is stable across V8 versions.
    return JSON.stringify(value);
  }

  if (t === "boolean") return value ? "true" : "false";

  if (Array.isArray(value)) {
    const parts = value.map((item, i) => canonicalize(item, `${path}[${i}]`));
    return `[${parts.join(",")}]`;
  }

  if (t === "object") {
    if (value instanceof Date) {
      throw new CanonicalError(
        "Date is not allowed — pass an explicit ISO string instead",
        path,
      );
    }
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj).sort();
    const parts = keys.map((key) => {
      const child = obj[key];
      if (child === undefined) {
        throw new CanonicalError(`Key "${key}" is undefined`, path);
      }
      return `${JSON.stringify(key)}:${canonicalize(child, path ? `${path}.${key}` : key)}`;
    });
    return `{${parts.join(",")}}`;
  }

  throw new CanonicalError(`Unsupported type "${t}"`, path);
}
