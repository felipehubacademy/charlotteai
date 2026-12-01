// lib/aulaCache.ts — vídeo da aula em motion guardado no aparelho.
// O vídeo do PN01 é baixado durante o onboarding de quem começa do zero, para a 1ª aula abrir na hora
// (e funcionar mesmo se a internet cair depois). As outras aulas tocam direto do Storage.
import * as FileSystem from 'expo-file-system/legacy';
import { aulaUrl, type Aula } from '@/lib/aulas';

const DIR = `${FileSystem.documentDirectory}aulas/`;
const inflight: Record<string, Promise<string | null>> = {};

function localPath(aula: Aula): string {
  return `${DIR}${aula.id}_${aula.version}.mp4`;
}

/** Baixa o vídeo da aula para o aparelho (uma vez). Devolve o caminho local, ou null se falhar. */
export function prefetchAula(aula: Aula): Promise<string | null> {
  const key = `${aula.id}_${aula.version}`;
  if (!inflight[key]) {
    inflight[key] = (async () => {
      try {
        const dest = localPath(aula);
        const info = await FileSystem.getInfoAsync(dest);
        if (info.exists) return dest;
        await FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => {});
        const tmp = `${dest}.part`;
        const res = await FileSystem.downloadAsync(aulaUrl(aula, 'aula.mp4'), tmp);
        if (res.status !== 200) { await FileSystem.deleteAsync(tmp, { idempotent: true }); return null; }
        await FileSystem.moveAsync({ from: tmp, to: dest });
        // Pôster também (aparece antes de o vídeo começar).
        FileSystem.downloadAsync(aulaUrl(aula, 'poster.jpg'), `${DIR}${aula.id}_${aula.version}.jpg`).catch(() => {});
        return dest;
      } catch {
        return null;
      } finally {
        delete inflight[key];
      }
    })();
  }
  return inflight[key];
}

/** Fonte do vídeo: o arquivo do aparelho, se já foi baixado; senão o endereço do Storage. */
export async function aulaSource(aula: Aula): Promise<{ video: string; poster: string }> {
  const dest = localPath(aula);
  const poster = `${DIR}${aula.id}_${aula.version}.jpg`;
  try {
    const [v, p] = await Promise.all([FileSystem.getInfoAsync(dest), FileSystem.getInfoAsync(poster)]);
    return { video: v.exists ? dest : aulaUrl(aula, 'aula.mp4'), poster: p.exists ? poster : aulaUrl(aula, 'poster.jpg') };
  } catch {
    return { video: aulaUrl(aula, 'aula.mp4'), poster: aulaUrl(aula, 'poster.jpg') };
  }
}
