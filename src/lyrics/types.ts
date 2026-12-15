export interface LetterTiming {
  readonly text: string;
  readonly startTime: number;
  readonly endTime: number;
}

export interface SyllableTiming {
  readonly text: string;
  readonly startTime: number;
  readonly endTime: number;
  readonly isPartOfWord: boolean;
  readonly letters?: readonly LetterTiming[];
}

export interface LyricLine {
  readonly time: number;
  readonly endTime: number;
  readonly text: string;
  readonly oppositeAligned: boolean;
  readonly syllables: readonly SyllableTiming[];
  readonly background: readonly SyllableTiming[];
  readonly isInterlude?: boolean;
  readonly isStatic?: boolean;
}

export type LyricTier = "local" | "snapshot" | "lrclib" | "spicylyrics" | "plain" | "none";

export interface LyricDocument {
  readonly lines: readonly LyricLine[];
  readonly plainText: string;
  readonly tier: LyricTier;
}
