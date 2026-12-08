/**
 * Бесплатный STT: локальный Whisper через whisper-ctranslate2 (faster-whisper, CPU, int8).
 * Пословные таймкоды для субтитров. Модель скачивается при сборке образа (WHISPER_MODEL_DIR).
 */
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, extname, join } from 'node:path';
import { Language, type TranscriptResult } from '@content-move/shared';
import type { SttProvider } from '../types.js';

const WHISPER = process.env.WHISPER_CMD ?? 'whisper-ctranslate2';
const MODEL = process.env.WHISPER_MODEL ?? 'base';
const MODEL_DIR = process.env.WHISPER_MODEL_DIR ?? '';
const THREADS = process.env.WHISPER_THREADS ?? '2';

interface WhisperJson {
  language?: string;
  segments: { start: number; end: number; text: string; words?: { word: string; start: number; end: number }[] }[];
}

export class WhisperSttProvider implements SttProvider {
  readonly name = 'whisper-local';

  async transcribe(audioPath: string): Promise<TranscriptResult> {
    const outDir = await mkdtemp(join(tmpdir(), 'whisper-'));
    try {
      await new Promise<void>((resolve, reject) => {
        const proc = spawn(WHISPER, [
          audioPath,
          '--model', MODEL,
          ...(MODEL_DIR ? ['--model_dir', MODEL_DIR] : []),
          '--device', 'cpu',
          '--compute_type', 'int8',
          '--threads', THREADS,
          '--word_timestamps', 'True',
          // Отсекает тишину и музыку без речи — меньше «галлюцинаций» на паузах.
          '--vad_filter', 'True',
          '--output_format', 'json',
          '--output_dir', outDir,
          '--verbose', 'False',
        ]);
        let stderr = '';
        proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
        proc.on('error', reject);
        proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`whisper ${code}: ${stderr.slice(-400)}`))));
      });
      // CLI называет результат по имени входного файла: audio.wav → audio.json
      const out = join(outDir, `${basename(audioPath, extname(audioPath))}.json`);
      const raw = JSON.parse(await readFile(out, 'utf8')) as WhisperJson;
      const segments = raw.segments
        .map((s) => ({
          startMs: Math.round(s.start * 1000),
          endMs: Math.round(s.end * 1000),
          text: s.text.trim(),
          words: (s.words ?? [])
            .map((w) => ({ text: w.word.trim(), startMs: Math.round(w.start * 1000), endMs: Math.round(w.end * 1000) }))
            .filter((w) => w.text),
        }))
        .filter((s) => s.text);
      const lang = (raw.language ?? 'en').toLowerCase().startsWith('ru') ? Language.RU : Language.EN;
      return { language: lang, segments };
    } finally {
      await rm(outDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
}
