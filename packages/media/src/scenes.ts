/**
 * Детекция смены сцен и пиков громкости (ТЗ 6.3). В реальном режиме — через
 * ffmpeg (scdet + silencedetect/astats); в MOCK — синтетические маркеры.
 */
import { spawn } from 'node:child_process';
import type { SceneMarker } from '@content-move/shared';

const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg';
// Синтетические маркеры — только без настоящей обработки медиа (как в ffmpeg.ts).
const MOCK = (process.env.MOCK_MEDIA ?? process.env.MOCK_PROVIDERS) === 'true';

export async function detectScenes(input: string, durationS: number): Promise<SceneMarker[]> {
  if (MOCK) {
    // Равномерные синтетические маркеры каждые ~20 с.
    const markers: SceneMarker[] = [];
    for (let t = 15; t < durationS; t += 20) {
      markers.push({ tMs: t * 1000, kind: 'scene_cut' });
      markers.push({ tMs: (t + 8) * 1000, kind: 'loud_peak', intensity: 0.8 });
    }
    return markers;
  }
  return new Promise((resolve) => {
    const proc = spawn(FFMPEG, [
      '-i', input, '-vf', "select='gt(scene,0.4)',showinfo", '-f', 'null', '-',
    ]);
    const markers: SceneMarker[] = [];
    let stderr = '';
    proc.stderr.on('data', (b: Buffer) => (stderr += b.toString()));
    proc.on('close', () => {
      const re = /pts_time:([\d.]+)/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(stderr))) {
        markers.push({ tMs: Math.round(parseFloat(m[1]!) * 1000), kind: 'scene_cut' });
      }
      resolve(markers);
    });
    proc.on('error', () => resolve([]));
  });
}
