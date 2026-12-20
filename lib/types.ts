export type SourceType = "youtube" | "upload" | "demo";

export type JobStage =
  | "queued"
  | "ingesting"
  | "preparing"
  | "transcribing"
  | "analyzing"
  | "rendering"
  | "done"
  | "failed";

export type Variant = "vertical" | "wide";

export type CaptionLanguage = "english" | "hindi" | "hinglish";

export type TextOverlay = "full" | "captions" | "title" | "none";

export interface JobOptions {
  captionLanguage: CaptionLanguage;
  clipCount: number;
  format: Variant;
  textOverlay: TextOverlay;
}

export interface ClipMetrics {
  hook: number;
  energy: number;
  payoff: number;
  pacing: number;
}

export interface ClipVariant {
  file: string;
  poster: string;
  bytes: number;
}

export interface Clip {
  id: string;
  rank: number;
  start: number;
  end: number;
  duration: number;
  score: number;
  hook: string;
  summary: string;
  transcript: string;
  reasons: string[];
  metrics: ClipMetrics;
  words: number;
  hasSpeech: boolean;
  vertical?: ClipVariant;
  wide?: ClipVariant;
}

export interface JobError {
  code: string;
  title: string;
  message: string;
  hint?: string;
  canUpload?: boolean;
  canRetry?: boolean;
}

export interface Job {
  id: string;
  createdAt: string;
  updatedAt: string;
  sourceType: SourceType;
  sourceUrl?: string;
  title: string;
  author?: string;
  thumbnailUrl?: string;
  thumb?: string;
  duration?: number;
  width?: number;
  height?: number;
  language?: string;
  options?: JobOptions;
  sourceWidth?: number;
  sourceHeight?: number;
  stage: JobStage;
  progress: number;
  message: string;
  error?: JobError;
  clips: Clip[];
  clipCount: number;
  totalClipSeconds: number;
  processingMs?: number;
  warnings?: string[];
}

export interface CaptionWord {
  start: number;
  end: number;
  word: string;
  probability?: number;
}

export interface AnalysisSegment {
  start: number;
  end: number;
  text: string;
  words?: CaptionWord[];
}

export interface AnalysisFile {
  language?: string;
  language_probability?: number;
  captionLanguage?: CaptionLanguage;
  duration?: number;
  model?: string;
  segments: AnalysisSegment[];
}

export interface SelectorClip {
  start: number;
  end: number;
  score: number;
  hook: string;
  summary: string;
  transcript: string;
  reasons: string[];
  metrics: ClipMetrics;
  words: number;
  hasSpeech: boolean;
}

export interface SelectorOutput {
  clips: SelectorClip[];
  signals?: {
    audioSeconds?: number;
    sentenceCount?: number;
    noSpeech?: boolean;
  };
}
