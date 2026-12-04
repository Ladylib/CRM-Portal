/** Base class for expected, user-presentable errors. Messages must not contain sensitive data. */
export class AppError extends Error {
  constructor(
    message: string,
    readonly code: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

export class UnauthenticatedError extends AppError {
  constructor() {
    super("You need to sign in.", "UNAUTHENTICATED");
  }
}

/**
 * Used for both "does not exist" and "exists but you may not see it", so that resource IDs
 * cannot be probed. Prefer this over ForbiddenError for anything addressed by ID.
 */
export class NotFoundError extends AppError {
  constructor(what = "Resource") {
    super(`${what} not found.`, "NOT_FOUND");
  }
}

/** For role-level denials where existence is not secret (e.g. "manage users"). */
export class ForbiddenError extends AppError {
  constructor() {
    super("You do not have permission to do that.", "FORBIDDEN");
  }
}

export class ValidationError extends AppError {
  constructor(
    message: string,
    readonly fieldErrors: Record<string, string[]> = {},
  ) {
    super(message, "VALIDATION");
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(message, "CONFLICT");
  }
}
