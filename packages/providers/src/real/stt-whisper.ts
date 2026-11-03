/**
 * Бесплатный STT: локальный faster-whisper / whisper.cpp (ТЗ п.4).
 * Shell-вызов CLI, JSON с пословными таймкодами. Ничего не платим.
 *
 * Установка (пример): pip install faster-whisper  → CLI `faster-whisper`
 * или whisper.cpp с флагом вывода json. Путь — через WHISPER_CMD.
 */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Language, type TranscriptResult } from '@content-move/shared';
import type { SttProvider } from '../types.js';

const WHISPER = process.env.WHISPER_CMD ?? 'faster-whisper';
const MODEL = process.env.WHISPER_MODEL ?? 'small';

export class WhisperSttProvider implements SttProvider {
  readonly name = 'whisper-local';

  async transcribe(audioPath: string): Promise<TranscriptResult> {
    const outJson = join(tmpdir(), `whisper-${Date.now()}.json`);
    await new Promise<void>((resolve, reject) => {
      // faster-whisper CLI: --word_timestamps True --output_format json
      const proc = spawn(WHISPER, [
        audioPath,
        '--model', MODEL,
        '--word_timestamps', 'True',
        '--output_format', 'json',
        '--output_dir', tmpdir(),
      ]);
      let stderr = '';
      proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
      proc.on('error', reject);
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`whisper ${code}: ${stderr.slice(-300)}`))));
    });

    const raw = JSON.parse(await readFile(outJson, 'utf8')) as {
      language?: string;
      segments: { start: number; end: number; text: string; words?: { word: string; start: number; end: number }[] }[];
    };
    const segments = raw.segments.map((s) => ({
      startMs: Math.round(s.start * 1000),
      endMs: Math.round(s.end * 1000),
      text: s.text.trim(),
      words: (s.words ?? []).map((w) => ({
        text: w.word.trim(),
        startMs: Math.round(w.start * 1000),
        endMs: Math.round(w.end * 1000),
      })),
    }));
    return { language: raw.language ?? Language.EN, segments };
  }
}
