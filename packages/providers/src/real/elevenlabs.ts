/**
 * ElevenLabs: Dubbing API (v2) + Scribe STT + TTS для voiceover (ТЗ 6.5).
 * Версия API изолирована в этом адаптере. Опрос дубляжа — с экспоненциальной
 * задержкой на стороне воркера (задача перепубликуется в clip.dub.poll).
 */
import { writeFile } from 'node:fs/promises';
import { Language, type TranscriptResult } from '@content-move/shared';
import type { DubJob, DubPollResult, DubProvider, SttProvider } from '../types.js';

const API = 'https://api.elevenlabs.io/v1';

function headers(): Record<string, string> {
  return { 'xi-api-key': process.env.ELEVENLABS_API_KEY ?? '' };
}

export class ElevenLabsDubProvider implements DubProvider {
  readonly name = 'elevenlabs';

  async startDubbing(params: {
    inputVideoPath: string;
    targetLang: Language;
    numSpeakers?: number;
  }): Promise<DubJob> {
    const { readFile } = await import('node:fs/promises');
    const form = new FormData();
    const buf = await readFile(params.inputVideoPath);
    form.set('file', new Blob([buf], { type: 'video/mp4' }), 'input.mp4');
    form.set('target_lang', params.targetLang);
    form.set('num_speakers', String(params.numSpeakers ?? 0));
    form.set('watermark', 'false');
    const res = await fetch(`${API}/dubbing`, { method: 'POST', headers: headers(), body: form });
    if (!res.ok) throw new Error(`elevenlabs dub ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as { dubbing_id: string };
    return { providerJobId: data.dubbing_id };
  }

  async pollDubbing(jobId: string, outAudioPath: string): Promise<DubPollResult> {
    const metaRes = await fetch(`${API}/dubbing/${jobId}`, { headers: headers() });
    if (!metaRes.ok) return { state: 'processing' };
    const meta = (await metaRes.json()) as { status: string; target_languages?: string[] };
    if (meta.status === 'failed') return { state: 'failed', error: 'dubbing failed' };
    if (meta.status !== 'dubbed') return { state: 'processing' };

    const lang = meta.target_languages?.[0] ?? 'ru';
    const audioRes = await fetch(`${API}/dubbing/${jobId}/audio/${lang}`, { headers: headers() });
    const audio = Buffer.from(await audioRes.arrayBuffer());
    await writeFile(outAudioPath, audio);

    const srtRes = await fetch(`${API}/dubbing/${jobId}/transcript/${lang}?format_type=srt`, {
      headers: headers(),
    });
    const srt = srtRes.ok ? await srtRes.text() : undefined;
    return { state: 'done', audioPath: outAudioPath, srt, costUnits: 0 };
  }

  async synthesizeVoiceover(params: {
    text: string;
    voiceId: string | null;
    outAudioPath: string;
  }): Promise<{ costUnits: number }> {
    const voice = params.voiceId ?? '21m00Tcm4TlvDq8ikWAM';
    const res = await fetch(`${API}/text-to-speech/${voice}`, {
      method: 'POST',
      headers: { ...headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: params.text, model_id: 'eleven_multilingual_v2' }),
    });
    if (!res.ok) throw new Error(`elevenlabs tts ${res.status}`);
    await writeFile(params.outAudioPath, Buffer.from(await res.arrayBuffer()));
    return { costUnits: params.text.length / 1000 };
  }
}

export class ElevenLabsSttProvider implements SttProvider {
  readonly name = 'elevenlabs-scribe';

  async transcribe(audioPath: string): Promise<TranscriptResult> {
    const { readFile } = await import('node:fs/promises');
    const form = new FormData();
    const buf = await readFile(audioPath);
    form.set('file', new Blob([buf]), 'audio.wav');
    form.set('model_id', 'scribe_v1');
    form.set('diarize', 'true');
    form.set('timestamps_granularity', 'word');
    const res = await fetch(`${API}/speech-to-text`, { method: 'POST', headers: headers(), body: form });
    if (!res.ok) throw new Error(`elevenlabs stt ${res.status}: ${await res.text()}`);
    const data = (await res.json()) as {
      language_code?: string;
      words: { text: string; start: number; end: number; speaker_id?: string }[];
    };
    // Собираем слова в сегменты по паузам.
    const words = data.words.map((w) => ({
      text: w.text,
      startMs: Math.round(w.start * 1000),
      endMs: Math.round(w.end * 1000),
      speaker: w.speaker_id,
    }));
    const segments = [];
    let cur: typeof words = [];
    for (const w of words) {
      cur.push(w);
      if (cur.length >= 12) {
        segments.push({
          startMs: cur[0]!.startMs,
          endMs: cur[cur.length - 1]!.endMs,
          text: cur.map((x) => x.text).join(' '),
          speaker: cur[0]!.speaker,
          words: cur,
        });
        cur = [];
      }
    }
    if (cur.length) {
      segments.push({
        startMs: cur[0]!.startMs,
        endMs: cur[cur.length - 1]!.endMs,
        text: cur.map((x) => x.text).join(' '),
        words: cur,
      });
    }
    return { language: data.language_code ?? Language.EN, segments };
  }
}
