import type { RequestHandler, Response } from "express";
import type { ZodType, z } from "zod";

interface Schemas {
  body?: ZodType;
  params?: ZodType;
  query?: ZodType;
}

type Parsed<S extends Schemas> = {
  [K in keyof S]: S[K] extends ZodType ? z.output<S[K]> : never;
};

/**
 * Validate and parse the request, then store the RESULT on `res.locals.input`.
 * Never assign to `req.query`: in Express 5 it is a read-only getter and assigning throws.
 * A failure throws a ZodError, which the central error handler turns into a 400.
 */
export function validate<S extends Schemas>(schemas: S): RequestHandler {
  return (req, res, next) => {
    const input: Record<string, unknown> = {};
    if (schemas.params) input["params"] = schemas.params.parse(req.params);
    if (schemas.query) input["query"] = schemas.query.parse(req.query);
    if (schemas.body) input["body"] = schemas.body.parse(req.body);
    res.locals["input"] = input;
    next();
  };
}

/** Read what `validate()` produced. The type argument is the schema map you passed to validate(). */
export function getInput<S extends Schemas>(res: Response): Parsed<S> {
  return res.locals["input"] as Parsed<S>;
}
