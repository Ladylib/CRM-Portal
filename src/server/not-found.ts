import "server-only";
import { notFound } from "next/navigation";
import { NotFoundError } from "./errors";

/** Await a service call; NotFoundError → Next's 404 page. Other errors propagate. */
export async function orNotFound<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (err) {
    if (err instanceof NotFoundError) notFound();
    throw err;
  }
}
