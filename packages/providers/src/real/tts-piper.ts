/**
 * Бесплатная озвучка: локальный Piper TTS (ТЗ п.4). Работает только в режиме
 * voiceover (перевод текста → синтез речи). Проектный Dubbing (клонирование
 * голоса) бесплатно недоступен — для него подключается ElevenLabs отдельно.
 *
 * Установка: piper (https://github.com/rhasspy/piper) + голосовые модели .onnx.
 * Пути — через PIPER_CMD, PIPER_VOICE_RU, PIPER_VOICE_EN.
 */
import { spawn } from 'node:child_process';
import { ErrorCode, Language, WorkerError } from '@content-move/shared';
import type { DubJob, DubPollResult, DubProvider } from '../types.js';

const PIPER = process.env.PIPER_CMD ?? 'piper';

function voiceModel(lang: Language, override: string | null): string {
  if (override) return override;
  return lang === Language.RU
    ? process.env.PIPER_VOICE_RU ?? 'ru_RU-model.onnx'
    : process.env.PIPER_VOICE_EN ?? 'en_US-model.onnx';
}

export class PiperDubProvider implements DubProvider {
  readonly name = 'piper';

  async startDubbing(): Promise<DubJob> {
    throw WorkerError.fatal(
      ErrorCode.DUB_FAILED,
      'Piper поддерживает только режим voiceover. Выберите mode=voiceover или подключите ElevenLabs для dubbing.',
    );
  }

  async pollDubbing(): Promise<DubPollResult> {
    return { state: 'failed', error: 'Piper не поддерживает dubbing' };
  }

  async synthesizeVoiceover(params: {
    text: string;
    voiceId: string | null;
    targetLang: Language;
    outAudioPath: string;
  }): Promise<{ costUnits: number }> {
    const model = voiceModel(params.targetLang, params.voiceId);
    await new Promise<void>((resolve, reject) => {
      const proc = spawn(PIPER, ['--model', model, '--output_file', params.outAudioPath]);
      let stderr = '';
      proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
      proc.on('error', reject);
      proc.on('close', (code) => (code === 0 ? resolve() : reject(new Error(`piper ${code}: ${stderr.slice(-300)}`))));
      proc.stdin.write(params.text);
      proc.stdin.end();
    });
    return { costUnits: 0 }; // бесплатно
  }
}
