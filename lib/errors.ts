import type { JobError } from "./types";

export class AppError extends Error {
  code: string;
  title: string;
  hint?: string;
  canUpload?: boolean;
  canRetry?: boolean;

  constructor(
    code: string,
    title: string,
    message: string,
    opts: { hint?: string; canUpload?: boolean; canRetry?: boolean } = {},
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.title = title;
    this.hint = opts.hint;
    this.canUpload = opts.canUpload;
    this.canRetry = opts.canRetry;
  }

  toJobError(): JobError {
    return {
      code: this.code,
      title: this.title,
      message: this.message,
      hint: this.hint,
      canUpload: this.canUpload,
      canRetry: this.canRetry,
    };
  }
}

export function toJobError(err: unknown): JobError {
  if (err instanceof AppError) return err.toJobError();
  const message = err instanceof Error ? err.message : String(err);
  return {
    code: "PROCESSING_FAILED",
    title: "The cutting table jammed",
    message: "Something went wrong while processing this video. Your source is untouched — try again or use another file.",
    hint: message.slice(0, 240),
    canRetry: true,
    canUpload: true,
  };
}
