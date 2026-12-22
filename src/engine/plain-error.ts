import { FileConflictError } from './fs-adapter';

/** An error said in plain words. The browser's or engine's own text stays in `detail`, for support. */
export class PlainError extends Error {
  constructor(message: string, readonly detail: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'PlainError';
  }
}

/** An error said in plain words, keeping the technical text when there is some. */
export function errorWithDetail(message: string, detail: string | undefined): Error {
  return detail ? new PlainError(message, detail) : new Error(message);
}

/**
 * Rewords the errors that would reach the screen in the browser's or the engine's own words.
 * It states only what the error itself shows, never a guessed cause.
 */
export function presentRawError(error: unknown): unknown {
  if (error instanceof FileConflictError)
    return new PlainError(
      'cAdtree stopped because something it was about to create is already there. Nothing was overwritten. If this project is open in another browser or on another computer, close it there, then try again.',
      error.message,
      { cause: error },
    );
  // Chrome reports a file that another app holds as NotReadableError, or as "network error" mid-read.
  if (
    error instanceof Error &&
    (error.name === 'NotReadableError' || (error.name === 'TypeError' && error.message === 'network error'))
  )
    return new PlainError(
      'cAdtree could not read a file, so it stopped. Close your files in other apps, check that you can open them, then try again.',
      error.message,
      { cause: error },
    );
  return error;
}
