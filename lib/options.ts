import type { CaptionLanguage, JobOptions, TextOverlay, Variant } from "./types";

export const CAPTION_LANGUAGE_VALUES: CaptionLanguage[] = ["english", "hindi", "hinglish"];
export const FORMAT_VALUES: Variant[] = ["vertical", "wide"];
export const TEXT_OVERLAY_VALUES: TextOverlay[] = ["full", "captions", "title", "none"];
export const CLIP_COUNT_CHOICES = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15];
export const MAX_CLIP_COUNT = 15;
export const DEFAULT_JOB_OPTIONS: JobOptions = {
  captionLanguage: "english",
  clipCount: 10,
  format: "vertical",
  textOverlay: "full",
};

export const CAPTION_LANGUAGE_LABELS: Record<CaptionLanguage, string> = {
  english: "English",
  hindi: "हिंदी",
  hinglish: "Hinglish",
};

export const FORMAT_LABELS: Record<Variant, string> = {
  vertical: "Vertical 9:16",
  wide: "Widescreen 16:9",
};

export const TEXT_OVERLAY_LABELS: Record<TextOverlay, string> = {
  full: "Title + captions",
  captions: "Captions only",
  title: "Title only",
  none: "No text",
};

export function jobOptions(job: { options?: Partial<JobOptions> } | null | undefined): JobOptions {
  const raw = job?.options;
  return {
    captionLanguage: CAPTION_LANGUAGE_VALUES.includes(raw?.captionLanguage as CaptionLanguage)
      ? (raw!.captionLanguage as CaptionLanguage)
      : DEFAULT_JOB_OPTIONS.captionLanguage,
    clipCount:
      Number.isInteger(raw?.clipCount) && raw!.clipCount! >= 1 && raw!.clipCount! <= MAX_CLIP_COUNT
        ? raw!.clipCount!
        : DEFAULT_JOB_OPTIONS.clipCount,
    format: FORMAT_VALUES.includes(raw?.format as Variant) ? (raw!.format as Variant) : DEFAULT_JOB_OPTIONS.format,
    textOverlay: TEXT_OVERLAY_VALUES.includes(raw?.textOverlay as TextOverlay)
      ? (raw!.textOverlay as TextOverlay)
      : DEFAULT_JOB_OPTIONS.textOverlay,
  };
}

/** Returns null when any supplied option is outside the supported choices. */
export function parseJobOptions(input: {
  captionLanguage?: unknown;
  clipCount?: unknown;
  format?: unknown;
  textOverlay?: unknown;
}): JobOptions | null {
  const captionLanguage =
    input.captionLanguage === undefined || input.captionLanguage === null || input.captionLanguage === ""
      ? DEFAULT_JOB_OPTIONS.captionLanguage
      : input.captionLanguage;
  const format =
    input.format === undefined || input.format === null || input.format === "" ? DEFAULT_JOB_OPTIONS.format : input.format;
  const textOverlay =
    input.textOverlay === undefined || input.textOverlay === null || input.textOverlay === ""
      ? DEFAULT_JOB_OPTIONS.textOverlay
      : input.textOverlay;
  const clipCount =
    input.clipCount === undefined || input.clipCount === null || input.clipCount === ""
      ? DEFAULT_JOB_OPTIONS.clipCount
      : typeof input.clipCount === "string" && input.clipCount.trim() !== ""
        ? Number(input.clipCount)
        : input.clipCount;

  if (!CAPTION_LANGUAGE_VALUES.includes(captionLanguage as CaptionLanguage)) return null;
  if (!FORMAT_VALUES.includes(format as Variant)) return null;
  if (!TEXT_OVERLAY_VALUES.includes(textOverlay as TextOverlay)) return null;
  if (typeof clipCount !== "number" || !Number.isInteger(clipCount) || clipCount < 1 || clipCount > MAX_CLIP_COUNT) return null;

  return {
    captionLanguage: captionLanguage as CaptionLanguage,
    clipCount,
    format: format as Variant,
    textOverlay: textOverlay as TextOverlay,
  };
}

export function formatCaptionLanguage(language: CaptionLanguage): string {
  return language === "hindi" ? "Hindi captions" : language === "hinglish" ? "Hinglish captions" : "English captions";
}
