"use client";

import type Hls from "hls.js";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";

interface Playback { url: string; watermark: string; resumeAtSeconds: number; expiresAt: string }

/**
 * HLS player (DEC-040: open-source player on our own server). hls.js decrypts the
 * AES-128 stream in the browser; Safari plays HLS natively. The viewer's mobile
 * moves around over the video as a visible watermark (DEC-043). Progress is sent
 * every 15 s with the seconds actually played (the server caps it by wall time).
 */
export function VideoPlayer({ videoId, onProgress }: { videoId: string; onProgress?: (completed: boolean) => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [mark, setMark] = useState<{ text: string; top: number; left: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onProgressRef = useRef(onProgress);
  useEffect(() => {
    onProgressRef.current = onProgress;
  }, [onProgress]);

  useEffect(() => {
    const video = ref.current;
    if (!video) return;
    let hls: Hls | null = null;
    let played = 0;
    let lastTime = 0;
    let cancelled = false;
    let loading = false;
    let wantsPlay = false;
    let expiresAt = 0;
    let renewedAt = 0;

    const onTime = () => {
      const t = video.currentTime;
      const d = t - lastTime;
      if (d > 0 && d < 2) played += d; // count normal playback only, not seeking
      lastTime = t;
    };
    video.addEventListener("timeupdate", onTime);

    const report = () => {
      const secondsWatched = Math.floor(played);
      if (secondsWatched <= 0) return;
      played -= secondsWatched;
      void api<{ completed: boolean }>(`/videos/${videoId}/progress`, {
        method: "POST",
        json: { positionSeconds: Math.floor(video.currentTime), secondsWatched },
      }).then((r) => onProgressRef.current?.(r.completed), () => undefined);
    };
    const timer = setInterval(report, 15_000);
    video.addEventListener("ended", report);

    const move = setInterval(() => setMark((m) => (m ? { ...m, top: 10 + Math.random() * 70, left: 5 + Math.random() * 70 } : m)), 7000);

    /** Asks for a link and starts at `at` (null = where the user left off last time). */
    const load = async (at: number | null, play: boolean) => {
      loading = true;
      try {
        const pb = await api<Playback>(`/videos/${videoId}/playback`, { method: "POST" });
        if (cancelled) return;
        const start = at ?? pb.resumeAtSeconds;
        expiresAt = new Date(pb.expiresAt).getTime();
        setMark((m) => ({ top: 20, left: 20, ...m, text: pb.watermark }));
        lastTime = start;
        const ready = () => {
          if (play) void video.play().catch(() => undefined);
        };
        if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.addEventListener(
            "loadedmetadata",
            () => {
              video.currentTime = start;
              ready();
            },
            { once: true },
          );
          video.src = pb.url;
        } else {
          const { default: HlsLib } = await import("hls.js");
          if (cancelled) return;
          if (!HlsLib.isSupported()) {
            setError("مرورگر شما پخش این ویدیو را پشتیبانی نمی‌کند");
            return;
          }
          hls?.destroy();
          hls = new HlsLib({ startPosition: start });
          hls.on(HlsLib.Events.MANIFEST_PARSED, ready);
          hls.on(HlsLib.Events.ERROR, (_e, data) => {
            if (data.fatal) renew();
          });
          hls.loadSource(pb.url);
          hls.attachMedia(video);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "پخش ممکن نشد");
      } finally {
        loading = false;
      }
    };

    /**
     * The link expires after a while (a long pause): get a new one and go on from the same
     * second. A second failure soon after a renewal is a real error and is shown.
     */
    const renew = () => {
      if (loading || cancelled) return;
      if (Date.now() - renewedAt < 30_000) {
        hls?.destroy();
        hls = null;
        setError("پخش ویدیو قطع شد. اینترنت خود را بررسی و صفحه را دوباره باز کنید");
        return;
      }
      renewedAt = Date.now();
      void load(video.currentTime || lastTime, wantsPlay);
    };
    const onPlay = () => {
      wantsPlay = true;
      if (expiresAt && Date.now() > expiresAt - 60_000) renew();
    };
    const onPause = () => {
      // Stalling after an error is not the user pausing.
      if (!video.error && !loading) wantsPlay = false;
    };
    const onError = () => {
      if (!hls) renew();
    };
    video.addEventListener("play", onPlay);
    video.addEventListener("pause", onPause);
    video.addEventListener("error", onError);
    void load(null, false);

    return () => {
      cancelled = true;
      report();
      clearInterval(timer);
      clearInterval(move);
      video.removeEventListener("timeupdate", onTime);
      video.removeEventListener("ended", report);
      video.removeEventListener("play", onPlay);
      video.removeEventListener("pause", onPause);
      video.removeEventListener("error", onError);
      hls?.destroy();
    };
  }, [videoId]);

  if (error) return <p className="text-danger">{error}</p>;
  return (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <video ref={ref} controls playsInline controlsList="nodownload" onContextMenu={(e) => e.preventDefault()} className="aspect-video w-full" />
      {mark && (
        <span
          aria-hidden
          className="pointer-events-none absolute select-none text-sm text-white/40 transition-all duration-1000"
          style={{ top: `${mark.top}%`, left: `${mark.left}%` }}
        >
          {mark.text}
        </span>
      )}
    </div>
  );
}
