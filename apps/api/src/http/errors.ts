/** An error that maps to a specific HTTP status. Throw these from services; the error handler formats them. */
export class HttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const notFound = (message = "Not found") => new HttpError(404, "not_found", message);
export const conflict = (message = "Conflict") => new HttpError(409, "conflict", message);
export const unauthorized = (message = "Unauthorized") => new HttpError(401, "unauthorized", message);
export const forbidden = (message = "You do not have permission to do that") => new HttpError(403, "forbidden", message);
