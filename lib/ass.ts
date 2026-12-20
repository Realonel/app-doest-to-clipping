import type { CaptionLanguage, TextOverlay, Variant } from "./types";

export interface AssWord {
  start: number;
  end: number;
  word: string;
}

export interface AssOptions {
  variant: Variant;
  duration: number;
  rank: number;
  total: number;
  hook: string;
  captionLanguage?: CaptionLanguage;
  textOverlay?: TextOverlay;
  words: AssWord[];
}

const POWER_WORDS = new Set([
  "secret", "mistake", "mistakes", "truth", "never", "always", "free", "fastest", "easiest", "broke",
  "broken", "insane", "crazy", "nobody", "everyone", "actually", "best", "worst", "hack", "rule", "rules",
  "stop", "wrong", "myth", "biggest", "huge", "massive", "instant", "instantly", "proven", "simple",
  "hard", "shocking", "dangerous", "limited", "rare", "only", "everything", "nothing", "money", "million",
  "billion", "rich", "fail", "failed", "failure", "win", "winning", "winner", "lose", "losing", "impossible",
  "unstoppable", "viral", "hate", "love", "obsessed", "warning", "unfair", "powerful",
]);

const ACCENT_OVERRIDE = "{\\c&H3FFFD7&}";
const WHITE_OVERRIDE = "{\\c&HFFFFFF&}";

function assTime(seconds: number): string {
  const safe = Math.max(0, seconds);
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = Math.floor(safe % 60);
  const cs = Math.floor((safe - Math.floor(safe)) * 100);
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(cs).padStart(2, "0")}`;
}

function sanitize(text: string): string {
  return text
    .replace(/\p{Extended_Pictographic}/gu, "")
    .replace(/[\uFE0F\u200D]/g, "")
    .replace(/[{}\\]/g, (m) => (m === "\\" ? "/" : "("))
    .replace(/\s+/g, " ")
    .trim();
}

function wrapPlain(text: string, maxChars: number, maxLines: number): string[] {
  const words = sanitize(text).split(" ").filter(Boolean);
  const lines: string[] = [];
  let line = "";
  for (const word of words) {
    if (!line) {
      line = word;
    } else if ((line + " " + word).length <= maxChars) {
      line += " " + word;
    } else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    const last = kept[maxLines - 1];
    kept[maxLines - 1] = (last.length > maxChars - 1 ? last.slice(0, maxChars - 1).trimEnd() : last) + "…";
    return kept;
  }
  return lines;
}

interface CueWord {
  start: number;
  end: number;
  text: string;
  accent: boolean;
}

interface Cue {
  start: number;
  end: number;
  words: CueWord[];
}

function wordKey(word: string): string {
  return word.toLowerCase().replace(/[^a-z0-9']/g, "");
}

function isAccentWord(word: string): boolean {
  const key = wordKey(word).replace(/['’]/g, "");
  if (!key) return false;
  if (POWER_WORDS.has(key)) return true;
  return /^\d+%?$/.test(key) || /^\d+(k|m|b|x)?$/.test(key);
}

function buildCues(words: AssWord[], clipDuration: number, maxWords: number, maxChars: number): Cue[] {
  const cleaned = words
    .map((w) => ({
      start: Math.max(0, Math.min(clipDuration, w.start)),
      end: Math.max(0, Math.min(clipDuration, w.end)),
      text: sanitize(w.word),
    }))
    .filter((w) => w.text && w.end > 0 && w.start < clipDuration);
  if (cleaned.length === 0) return [];

  const groups: { start: number; end: number; text: string }[][] = [];
  let current: { start: number; end: number; text: string }[] = [];

  const flush = () => {
    if (current.length) groups.push(current);
    current = [];
  };

  for (const w of cleaned) {
    const projected = current.map((x) => x.text).join(" ") + (current.length ? " " : "") + w.text;
    const prev = current[current.length - 1];
    const sentenceEnd = prev && /[.!?…]["')\]]?$/.test(prev.text);
    const pause = prev && w.start - prev.end > 0.9;
    if (current.length && (current.length >= maxWords || projected.length > maxChars || (sentenceEnd && current.length >= 2) || pause)) {
      flush();
    }
    current.push({ start: w.start, end: Math.max(w.end, w.start + 0.08), text: w.text });
  }
  flush();

  const cues: Cue[] = [];
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const next = groups[i + 1];
    let start = Math.max(0, g[0].start - 0.04);
    const lastEnd = g[g.length - 1].end;
    let end: number;
    if (next) {
      const gapToNext = next[0].start - lastEnd;
      end = gapToNext > 0.75 ? Math.min(next[0].start - 0.02, lastEnd + 0.45) : next[0].start - 0.02;
    } else {
      end = lastEnd + 0.4 >= clipDuration ? clipDuration : lastEnd + 0.45;
    }
    end = Math.min(clipDuration, Math.max(end, start + 0.28));
    if (end <= start + 0.02) end = Math.min(clipDuration, start + 0.3);
    if (next && end > next[0].start - 0.02) end = Math.max(start + 0.12, next[0].start - 0.02);

    let accentIndex = g.findIndex((w) => isAccentWord(w.text));
    if (accentIndex < 0 && g.length >= 3) {
      // Highlight the most content-heavy word when no power word is present.
      let bestLen = 5;
      g.forEach((w, idx) => {
        const key = wordKey(w.text);
        if (key.length > bestLen && /^[a-z]+$/.test(key)) {
          bestLen = key.length;
          accentIndex = idx;
        }
      });
    }
    const cueWords: CueWord[] = g.map((w, idx) => ({ ...w, accent: idx === accentIndex }));
    cues.push({ start, end, words: cueWords });
  }
  return cues;
}

function cueToAss(cue: Cue, maxChars: number, maxLines: number): string {
  const lines: CueWord[][] = [];
  let line: CueWord[] = [];
  let lineLen = 0;
  for (const w of cue.words) {
    const add = (line.length ? 1 : 0) + w.text.length;
    if (line.length && lineLen + add > maxChars) {
      lines.push(line);
      line = [w];
      lineLen = w.text.length;
    } else {
      line.push(w);
      lineLen += add;
    }
  }
  if (line.length) lines.push(line);
  const kept = lines.slice(0, maxLines);
  return kept
    .map((ln) =>
      ln
        .map((w) => (w.accent ? `${ACCENT_OVERRIDE}${w.text}${WHITE_OVERRIDE}` : w.text))
        .join(" "),
    )
    .join("\\N");
}

export function buildAss(opts: AssOptions): string {
  const vertical = opts.variant === "vertical";
  const W = vertical ? 1080 : 1920;
  const H = vertical ? 1920 : 1080;
  const overlay = opts.textOverlay ?? "full";
  const showTitle = overlay === "full" || overlay === "title";
  const showCaptions = overlay === "full" || overlay === "captions";

  const hindi = opts.captionLanguage === "hindi";
  const hinglish = opts.captionLanguage === "hinglish";
  const capFace = hindi ? "Noto Sans Devanagari" : "Barlow Condensed";
  const capFont = hindi ? (vertical ? 62 : 52) : vertical ? 68 : 56;
  const capPos = vertical ? "\\an2\\pos(540,1662)" : showTitle ? "\\an2\\pos(1290,1036)" : "\\an2\\pos(960,1000)";
  const titleFont = vertical ? 94 : 58;
  const kickerPos = vertical ? "\\pos(64,182)" : "\\pos(64,166)";
  const titlePos = vertical ? "\\pos(64,222)" : "\\pos(64,212)";
  const titleChars = vertical ? 16 : 19;
  const titleLines = vertical ? 3 : 4;
  const brandPos = vertical ? "\\pos(92,56)" : "\\pos(92,44)";
  const rankPos = vertical ? "\\an9\\pos(1016,56)" : "\\an9\\pos(612,44)";

  const capMaxWords = hindi ? (vertical ? 3 : 5) : hinglish ? (vertical ? 4 : 6) : vertical ? 4 : 7;
  const capMaxChars = hindi ? (vertical ? 17 : 31) : hinglish ? (vertical ? 20 : 36) : vertical ? 20 : 38;
  const cues = buildCues(opts.words, opts.duration, capMaxWords, capMaxChars);

  const headlineLines = wrapPlain(opts.hook.toUpperCase(), titleChars, titleLines);
  const headline = headlineLines.map((ln) => sanitize(ln)).join("\\N");
  const rankLabel = `#${String(opts.rank).padStart(2, "0")} / ${String(opts.total).padStart(2, "0")}`;

  const header = [
    "[Script Info]",
    "ScriptType: v4.00+",
    `PlayResX: ${W}`,
    `PlayResY: ${H}`,
    "WrapStyle: 2",
    "ScaledBorderAndShadow: yes",
    "YCbCr Matrix: TV.709",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    `Style: Caption,${capFace},${capFont},&H00FFFFFF,&H000000FF,&H00000000,&H90000000,-1,0,0,0,100,100,0,0,1,5,1,2,60,60,240,1`,
    `Style: Headline,Barlow Condensed ExtraBold,${titleFont},&H00FFFFFF,&H000000FF,&H00000000,&H96000000,0,0,0,0,100,100,-1,0,1,4,2,7,0,0,0,1`,
    `Style: Kicker,Barlow Condensed,${vertical ? 30 : 28},&H003FFFD7,&H000000FF,&H00000000,&H90000000,-1,0,0,0,100,100,4,0,1,0,0,7,0,0,0,1`,
    `Style: Brand,Barlow Condensed,42,&H00FFFFFF,&H000000FF,&H00000000,&H96000000,-1,0,0,0,100,100,3,0,1,0,0,7,0,0,0,1`,
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
  ];

  const end = assTime(Math.max(0.2, opts.duration));
  const events: string[] = [];
  if (showTitle) {
    events.push(`Dialogue: 4,${assTime(0)},${end},Brand,,0,0,0,,{${brandPos}}SNIPWAVE`);
    events.push(`Dialogue: 4,${assTime(0)},${end},Brand,,0,0,0,,{${rankPos}\\c&H3FFFD7&}${rankLabel}`);
    events.push(`Dialogue: 2,${assTime(0)},${end},Kicker,,0,0,0,,{${kickerPos}\\fad(180,80)}THE MOMENT`);
    events.push(
      `Dialogue: 2,${assTime(0)},${end},Headline,,0,0,0,,{${titlePos}\\fad(180,100)}${headline}`,
    );
  }

  if (showCaptions) {
    cues.forEach((cue, idx) => {
      const text = cueToAss(cue, hindi ? (vertical ? 17 : 30) : vertical ? 19 : 37, 2);
      if (!text) return;
      const start = assTime(cue.start);
      const finish = assTime(Math.max(cue.end, cue.start + 0.2));
      void idx;
      events.push(`Dialogue: 3,${start},${finish},Caption,,0,0,0,,{${capPos}\\fad(60,40)}${text}`);
    });
  }

  return [...header, ...events, ""].join("\n");
}
