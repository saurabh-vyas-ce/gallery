import { useEffect, useRef } from 'react';
import type { VideoThumbRequest } from '../shared/types.ts';

async function captureVideoFrame(req: VideoThumbRequest): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  durationSec: number;
}> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'metadata';

    let settled = false;
    const cleanup = () => {
      video.removeAttribute('src');
      video.load();
    };

    const fail = (reason: string) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      cleanup();
      reject(new Error(reason));
    };

    const timeout = setTimeout(() => fail('Video thumbnail capture timeout'), 10000);

    video.onerror = () => fail('Failed to decode video');

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 0;
      const targetTime = duration > 0 ? Math.min(1.5, duration * 0.1) : 0;
      try {
        video.currentTime = targetTime;
      } catch {
        fail('Cannot seek video');
      }
    };

    video.onseeked = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);

      const vw = video.videoWidth || 320;
      const vh = video.videoHeight || 180;
      const maxEdge = 360;
      const scale = Math.min(1, maxEdge / Math.max(vw, vh));
      const cw = Math.max(1, Math.round(vw * scale));
      const ch = Math.max(1, Math.round(vh * scale));

      const canvas = document.createElement('canvas');
      canvas.width = cw;
      canvas.height = ch;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        cleanup();
        reject(new Error('Canvas 2D unavailable'));
        return;
      }
      ctx.drawImage(video, 0, 0, cw, ch);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      const durationSec = Number.isFinite(video.duration) ? video.duration : 0;
      cleanup();
      resolve({
        dataUrl,
        width: vw,
        height: vh,
        durationSec,
      });
    };

    video.src = `media://item/${req.mediaId}`;
  });
}

export interface VideoMetaUpdate {
  mediaId: number;
  width: number;
  height: number;
  durationSec: number;
}

export function VideoThumbWorker({
  onVideoMetadataUpdated,
}: {
  onVideoMetadataUpdated?: (meta: VideoMetaUpdate) => void;
}) {
  const callbackRef = useRef(onVideoMetadataUpdated);
  callbackRef.current = onVideoMetadataUpdated;

  useEffect(() => {
    const api = window.galleryAPI?.thumbnails;
    if (!api) return;

    return api.onVideoRequest((req) => {
      void captureVideoFrame(req)
        .then(async (res) => {
          await api.submitVideoResult({
            mediaId: req.mediaId,
            dataUrl: res.dataUrl,
            width: res.width,
            height: res.height,
            durationSec: res.durationSec,
          });
          callbackRef.current?.({
            mediaId: req.mediaId,
            width: res.width,
            height: res.height,
            durationSec: res.durationSec,
          });
        })
        .catch((err) => {
          void api.reportVideoError(
            req.mediaId,
            err instanceof Error ? err.message : String(err)
          );
        });
    });
  }, []);

  return null;
}
