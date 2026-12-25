import { useEffect, useRef } from "react";
import { hexToRgba, shiftHueHex } from "../themePresets";
import type { ThemeConfig } from "../types";

interface BackgroundCanvasProps {
  theme: ThemeConfig;
}

export function BackgroundCanvas({ theme }: BackgroundCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const effect = theme.bg_effect || "aurora";
  const accent = theme.accent || "#38bdf8";
  const accent2 = shiftHueHex(accent, 52);
  const accent3 = shiftHueHex(accent, -48);
  const intensity = Math.max(0, Math.min(100, theme.effect_intensity ?? 65)) / 100;
  const speed = Math.max(10, Math.min(100, theme.effect_speed ?? 50));
  const reduceMotion = Boolean(theme.reduce_motion);

  // Duration inverse to speed slider (10..100 -> ~28s..8s)
  const dur1 = Math.max(8, 30 - speed * 0.22);
  const dur2 = dur1 * 1.28;

  useEffect(() => {
    if (effect !== "waves") return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let rafId = 0;
    let lastTime = 0;
    let phase = 0;
    const frameInterval = 1000 / 30; // Capped at 30fps for low CPU/GPU usage

    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      canvas.width = Math.floor(window.innerWidth * dpr);
      canvas.height = Math.floor(window.innerHeight * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    const drawFrame = (t: number) => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      ctx.clearRect(0, 0, w, h);

      // Soft ambient corner glows
      const g1 = ctx.createRadialGradient(w * 0.18, h * 0.22, 0, w * 0.18, h * 0.22, w * 0.48);
      g1.addColorStop(0, hexToRgba(accent, 0.18 * intensity));
      g1.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g1;
      ctx.fillRect(0, 0, w, h);

      const g2 = ctx.createRadialGradient(w * 0.82, h * 0.78, 0, w * 0.82, h * 0.78, w * 0.45);
      g2.addColorStop(0, hexToRgba(accent2, 0.16 * intensity));
      g2.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = g2;
      ctx.fillRect(0, 0, w, h);

      const layers = [
        { color: accent, alpha: 0.20 * intensity, amp: 34, freq: 0.0028, yBase: 0.68, mult: 1.0 },
        { color: accent2, alpha: 0.15 * intensity, amp: 42, freq: 0.0022, yBase: 0.76, mult: -0.75 },
        { color: accent3, alpha: 0.12 * intensity, amp: 28, freq: 0.0034, yBase: 0.84, mult: 1.35 },
      ];

      for (const layer of layers) {
        ctx.beginPath();
        const baseY = h * layer.yBase;
        ctx.moveTo(0, h);
        for (let x = 0; x <= w; x += 24) {
          const y =
            baseY +
            Math.sin(x * layer.freq + t * layer.mult) * layer.amp +
            Math.cos(x * layer.freq * 0.55 - t * 0.6) * (layer.amp * 0.45);
          ctx.lineTo(x, y);
        }
        ctx.lineTo(w, h);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, baseY - layer.amp, 0, h);
        grad.addColorStop(0, hexToRgba(layer.color, layer.alpha));
        grad.addColorStop(1, hexToRgba(layer.color, 0.01));
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.strokeStyle = hexToRgba(layer.color, Math.min(0.45, layer.alpha * 1.9));
        ctx.lineWidth = 1.25;
        ctx.stroke();
      }
    };

    resize();
    drawFrame(0);

    if (reduceMotion) {
      window.addEventListener("resize", resize);
      return () => window.removeEventListener("resize", resize);
    }

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop);
      if (document.hidden) return;
      if (now - lastTime < frameInterval) return;
      const dt = Math.min(100, now - (lastTime || now));
      lastTime = now;
      phase += (dt / 1000) * (0.35 + (speed / 100) * 1.25);
      drawFrame(phase);
    };

    window.addEventListener("resize", resize);
    rafId = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("resize", resize);
    };
  }, [effect, accent, accent2, accent3, intensity, speed, reduceMotion]);

  if (effect === "none" || intensity <= 0.01) {
    return null;
  }

  if (effect === "waves") {
    return (
      <canvas
        ref={canvasRef}
        className="pointer-events-none fixed inset-0 z-0 h-full w-full"
        aria-hidden="true"
      />
    );
  }

  if (effect === "aurora") {
    return (
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div
          className="absolute -left-[18%] -top-[22%] h-[68vh] w-[72vw] rounded-full blur-[96px]"
          style={{
            background: `radial-gradient(circle at center, ${hexToRgba(accent, 0.34 * intensity)} 0%, transparent 70%)`,
            willChange: "transform",
            animation: reduceMotion ? undefined : `nyx-aurora-1 ${dur1}s ease-in-out infinite`,
          }}
        />
        <div
          className="absolute -bottom-[24%] -right-[16%] h-[64vh] w-[68vw] rounded-full blur-[104px]"
          style={{
            background: `radial-gradient(circle at center, ${hexToRgba(accent2, 0.30 * intensity)} 0%, transparent 70%)`,
            willChange: "transform",
            animation: reduceMotion ? undefined : `nyx-aurora-2 ${dur2}s ease-in-out infinite`,
          }}
        />
        <div
          className="absolute left-[26%] top-[30%] h-[48vh] w-[52vw] rounded-full blur-[110px]"
          style={{
            background: `radial-gradient(circle at center, ${hexToRgba(accent3, 0.18 * intensity)} 0%, transparent 72%)`,
            willChange: "transform",
            animation: reduceMotion ? undefined : `nyx-aurora-1 ${dur2 * 1.15}s ease-in-out infinite reverse`,
          }}
        />
      </div>
    );
  }

  if (effect === "orbs") {
    return (
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div
          className="absolute left-[10%] top-[14%] h-[36vh] w-[36vh] rounded-full blur-[72px]"
          style={{
            background: hexToRgba(accent, 0.34 * intensity),
            willChange: "transform",
            animation: reduceMotion ? undefined : `nyx-orb-1 ${dur1}s ease-in-out infinite`,
          }}
        />
        <div
          className="absolute bottom-[12%] right-[12%] h-[40vh] w-[40vh] rounded-full blur-[80px]"
          style={{
            background: hexToRgba(accent2, 0.30 * intensity),
            willChange: "transform",
            animation: reduceMotion ? undefined : `nyx-orb-2 ${dur2}s ease-in-out infinite`,
          }}
        />
        <div
          className="absolute left-[52%] top-[24%] h-[28vh] w-[28vh] rounded-full blur-[68px]"
          style={{
            background: hexToRgba(accent3, 0.24 * intensity),
            willChange: "transform",
            animation: reduceMotion ? undefined : `nyx-orb-2 ${dur1 * 1.1}s ease-in-out infinite reverse`,
          }}
        />
        <div
          className="absolute bottom-[28%] left-[24%] h-[22vh] w-[22vh] rounded-full blur-[60px]"
          style={{
            background: hexToRgba(accent, 0.20 * intensity),
            willChange: "transform",
            animation: reduceMotion ? undefined : `nyx-orb-1 ${dur2 * 0.95}s ease-in-out infinite reverse`,
          }}
        />
      </div>
    );
  }

  if (effect === "mesh") {
    return (
      <div
        className="pointer-events-none fixed inset-0 z-0"
        aria-hidden="true"
        style={{
          background: `
            radial-gradient(at 12% 18%, ${hexToRgba(accent, 0.30 * intensity)} 0px, transparent 52%),
            radial-gradient(at 88% 12%, ${hexToRgba(accent2, 0.26 * intensity)} 0px, transparent 48%),
            radial-gradient(at 78% 86%, ${hexToRgba(accent3, 0.24 * intensity)} 0px, transparent 50%),
            radial-gradient(at 22% 84%, ${hexToRgba(accent2, 0.18 * intensity)} 0px, transparent 46%)
          `,
        }}
      />
    );
  }

  // grid
  return (
    <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
      <div
        className="absolute inset-0"
        style={{
          backgroundImage: `linear-gradient(${hexToRgba(accent, 0.10 * intensity)} 1px, transparent 1px), linear-gradient(90deg, ${hexToRgba(accent, 0.10 * intensity)} 1px, transparent 1px)`,
          backgroundSize: "44px 44px",
          maskImage: "radial-gradient(ellipse at center, rgba(0,0,0,0.95) 0%, rgba(0,0,0,0.18) 72%, transparent 100%)",
          animation: reduceMotion ? undefined : `nyx-grid-drift ${Math.max(4, 14 - speed * 0.09)}s linear infinite`,
        }}
      />
      <div
        className="absolute inset-0"
        style={{
          background: `radial-gradient(circle at 50% 0%, ${hexToRgba(accent, 0.20 * intensity)}, transparent 58%)`,
        }}
      />
    </div>
  );
}
