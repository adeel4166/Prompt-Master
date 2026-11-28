"use client";

import React from "react";
import { Mic, MicOff, Volume2, Cpu } from "lucide-react";

export type JarvisCoreState = "idle" | "listening" | "thinking" | "speaking";

interface JarvisOrbProps {
  state: JarvisCoreState;
  audioLevel?: number; // 0 to 1
  onClick: () => void;
  micSupported: boolean;
  /** Smaller core for side panels and dialogs. */
  compact?: boolean;
}

const STATE_CONFIG: Record<
  JarvisCoreState,
  {
    label: string;
    sublabel: string;
    ringColor: string;
    glowColor: string;
    coreGradient: string;
    badgeBg: string;
  }
> = {
  idle: {
    label: "READY",
    sublabel: "Tap to talk",
    ringColor: "border-cyan-400/40",
    glowColor: "shadow-[0_0_60px_rgba(34,211,238,0.28)]",
    coreGradient: "from-cyan-400 via-sky-500 to-blue-700",
    badgeBg: "bg-cyan-500/15 text-cyan-700 dark:text-cyan-300 border-cyan-400/30",
  },
  listening: {
    label: "LISTENING",
    sublabel: "Listening… tap to stop",
    ringColor: "border-emerald-400/70",
    glowColor: "shadow-[0_0_85px_rgba(16,185,129,0.5)]",
    coreGradient: "from-emerald-300 via-teal-400 to-cyan-600",
    badgeBg: "bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 border-emerald-400/40",
  },
  thinking: {
    label: "THINKING",
    sublabel: "Working on it…",
    ringColor: "border-amber-400/70",
    glowColor: "shadow-[0_0_80px_rgba(251,191,36,0.45)]",
    coreGradient: "from-amber-300 via-orange-400 to-indigo-600",
    badgeBg: "bg-amber-500/20 text-amber-700 dark:text-amber-300 border-amber-400/40",
  },
  speaking: {
    label: "SPEAKING",
    sublabel: "Speaking… tap to stop",
    ringColor: "border-sky-400/80",
    glowColor: "shadow-[0_0_95px_rgba(56,189,248,0.6)]",
    coreGradient: "from-sky-300 via-cyan-400 to-indigo-600",
    badgeBg: "bg-sky-500/20 text-sky-800 dark:text-sky-200 border-sky-400/50",
  },
};

export function JarvisOrb({ state, audioLevel = 0, onClick, micSupported, compact = false }: JarvisOrbProps) {
  const cfg = STATE_CONFIG[state];
  const dynamicScale = state === "listening" || state === "speaking" ? 1 + Math.min(0.14, audioLevel * 0.16) : 1;

  return (
    <div className={`flex flex-col items-center justify-center select-none ${compact ? "py-2" : "py-4"}`}>
      {/* Interactive Holographic Core Button */}
      <button
        type="button"
        onClick={onClick}
        aria-label={state === "listening" ? "Stop listening" : "Activate Jarvis voice command"}
        className={`group relative flex items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400 ${compact ? "h-40 w-40" : "h-52 w-52"}`}
      >
        {/* Ambient Plasma Halo */}
        <div
          className={`absolute inset-2 rounded-full transition-all duration-500 ${cfg.glowColor}`}
          style={{ transform: `scale(${dynamicScale})` }}
        />

        {/* Outer Dashed Telemetry Ring (Slow Spin) */}
        <div
          className={`absolute inset-0 rounded-full border border-dashed ${cfg.ringColor} ${
            state === "thinking" ? "animate-[spin_3s_linear_infinite]" : "animate-[spin_22s_linear_infinite]"
          }`}
        />

        {/* Middle Arc Ring (Reverse Spin) */}
        <div
          className={`absolute inset-3.5 rounded-full border-2 border-transparent border-t-cyan-400/80 border-b-sky-500/40 ${
            state === "thinking"
              ? "animate-[spin_1.6s_linear_infinite_reverse]"
              : state === "listening" || state === "speaking"
              ? "animate-[spin_4s_linear_infinite_reverse]"
              : "animate-[spin_12s_linear_infinite_reverse]"
          }`}
        />

        {/* Inner Segmented HUD Ring */}
        <svg
          viewBox="0 0 200 200"
          className={`absolute inset-5 h-[calc(100%-2.5rem)] w-[calc(100%-2.5rem)] ${
            state === "speaking" || state === "listening"
              ? "animate-[spin_8s_linear_infinite]"
              : "animate-[spin_30s_linear_infinite]"
          }`}
        >
          <circle
            cx="100"
            cy="100"
            r="88"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeDasharray="14 8 4 8"
            className={
              state === "listening"
                ? "text-emerald-600 dark:text-emerald-400/80"
                : state === "thinking"
                ? "text-amber-600 dark:text-amber-400/80"
                : "text-cyan-600 dark:text-cyan-400/70"
            }
          />
          <circle
            cx="100"
            cy="100"
            r="74"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeDasharray="40 24"
            className={
              state === "listening"
                ? "text-emerald-700 dark:text-emerald-300/60"
                : state === "thinking"
                ? "text-amber-700 dark:text-amber-300/60"
                : "text-sky-600 dark:text-sky-400/50"
            }
          />
        </svg>

        {/* Central Glowing Neural Sphere */}
        <div
          className={`relative z-10 flex ${compact ? "h-20 w-20" : "h-24 w-24"} items-center justify-center rounded-full bg-gradient-to-br ${cfg.coreGradient} p-[2px] transition-transform duration-200 group-hover:scale-105`}
          style={{ transform: `scale(${dynamicScale})` }}
        >
          <div className="flex h-full w-full flex-col items-center justify-center rounded-full bg-white/85 dark:bg-[#050b18]/85 backdrop-blur-md">
            {state === "listening" ? (
              <Mic className="h-7 w-7 text-emerald-700 dark:text-emerald-300 animate-pulse" />
            ) : state === "speaking" ? (
              <Volume2 className="h-7 w-7 text-sky-700 dark:text-sky-300 animate-pulse" />
            ) : state === "thinking" ? (
              <Cpu className="h-7 w-7 text-amber-700 dark:text-amber-300 animate-spin" />
            ) : micSupported ? (
              <Mic className="h-7 w-7 text-cyan-700 dark:text-cyan-300 transition-transform group-hover:scale-110" />
            ) : (
              <MicOff className="h-6 w-6 text-slate-500 dark:text-slate-400" />
            )}
            <span className="mt-1 font-mono text-[9px] font-bold tracking-[0.2em] text-cyan-800 dark:text-cyan-200/90">
              J.A.R.V.I.S
            </span>
          </div>
        </div>
      </button>

      {/* Dynamic Frequency Equalizer Bars */}
      <div className="mt-3 flex h-7 items-end justify-center gap-1" aria-hidden="true">
        {[0.35, 0.7, 0.5, 0.95, 0.65, 1, 0.75, 0.45, 0.85, 0.55, 0.9, 0.4].map((weight, idx) => {
          const active = state === "listening" || state === "speaking" || state === "thinking";
          const barHeight = active
            ? Math.max(6, Math.round((8 + weight * 18) * (0.65 + audioLevel * 0.7)))
            : 4;
          return (
            <span
              key={idx}
              className={`w-1 rounded-full transition-all duration-150 ${
                state === "listening"
                  ? "bg-emerald-400"
                  : state === "thinking"
                  ? "bg-amber-400"
                  : state === "speaking"
                  ? "bg-sky-400"
                  : "bg-cyan-500/35"
              }`}
              style={{
                height: `${barHeight}px`,
                animationDelay: `${idx * 75}ms`,
              }}
            />
          );
        })}
      </div>

      {/* Core Status Pill */}
      <div className="mt-2.5 flex flex-col items-center gap-1 text-center">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold tracking-widest ${cfg.badgeBg}`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              state === "listening"
                ? "bg-emerald-400 animate-ping"
                : state === "thinking"
                ? "bg-amber-400 animate-pulse"
                : state === "speaking"
                ? "bg-sky-400 animate-pulse"
                : "bg-cyan-400"
            }`}
          />
          {cfg.label}
        </span>
        <p className="text-[11px] text-slate-500 dark:text-slate-400">{cfg.sublabel}</p>
      </div>
    </div>
  );
}
