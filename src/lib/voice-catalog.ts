/**
 * Jarvis voice catalog shared by the server (TTS) and the browser (settings UI, speech recognition).
 * Built-in voices are Microsoft neural voices served through edge-tts; each has a BYOK mapping
 * used when the workspace speaks through its own OpenAI / ElevenLabs / Deepgram key instead.
 */

export interface JarvisVoiceOption {
  id: string;
  label: string;
  language: string; // human label
  lang: string; // BCP-47 used for browser speech + language detection
  gender: "Male" | "Female";
  openaiVoice: string;
  elevenVoice: string;
  deepgramModel: string;
}

export const JARVIS_VOICES: JarvisVoiceOption[] = [
  // English
  { id: "en-US-GuyNeural", label: "Jarvis Executive (US)", language: "English (US)", lang: "en-US", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "aura-orion-en" },
  { id: "en-US-AndrewNeural", label: "Andrew – warm, confident (US)", language: "English (US)", lang: "en-US", gender: "Male", openaiVoice: "ash", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "aura-orion-en" },
  { id: "en-US-BrianNeural", label: "Brian – casual (US)", language: "English (US)", lang: "en-US", gender: "Male", openaiVoice: "echo", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "aura-arcas-en" },
  { id: "en-GB-RyanNeural", label: "Jarvis British (UK)", language: "English (UK)", lang: "en-GB", gender: "Male", openaiVoice: "echo", elevenVoice: "TxGEqnHWrfWFTfGW9XjX", deepgramModel: "aura-helios-en" },
  { id: "en-IN-PrabhatNeural", label: "Prabhat (South Asian English)", language: "English (India)", lang: "en-IN", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "aura-orion-en" },
  { id: "en-US-AriaNeural", label: "Athena Executive (US)", language: "English (US)", lang: "en-US", gender: "Female", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "aura-asteria-en" },
  { id: "en-US-JennyNeural", label: "Jenny – friendly (US)", language: "English (US)", lang: "en-US", gender: "Female", openaiVoice: "shimmer", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "aura-asteria-en" },
  { id: "en-US-EmmaNeural", label: "Emma – clear (US)", language: "English (US)", lang: "en-US", gender: "Female", openaiVoice: "coral", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "aura-luna-en" },
  { id: "en-GB-SoniaNeural", label: "Clara Strategic (UK)", language: "English (UK)", lang: "en-GB", gender: "Female", openaiVoice: "shimmer", elevenVoice: "21m00Tcm4TlvDq8ikWAM", deepgramModel: "aura-luna-en" },
  { id: "en-IN-NeerjaNeural", label: "Neerja (South Asian English)", language: "English (India)", lang: "en-IN", gender: "Female", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "aura-asteria-en" },
  // Urdu
  { id: "ur-PK-AsadNeural", label: "Asad (Urdu · Pakistan)", language: "Urdu (Pakistan)", lang: "ur-PK", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "ur-PK-UzmaNeural", label: "Uzma (Urdu · Pakistan)", language: "Urdu (Pakistan)", lang: "ur-PK", gender: "Female", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "" },
  { id: "ur-IN-SalmanNeural", label: "Salman (Urdu · India)", language: "Urdu (India)", lang: "ur-IN", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "ur-IN-GulNeural", label: "Gul (Urdu · India)", language: "Urdu (India)", lang: "ur-IN", gender: "Female", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "" },
  // Hindi, Arabic, Persian, Bengali, Turkish, Punjabi-adjacent and major languages
  { id: "hi-IN-MadhurNeural", label: "Madhur (Hindi)", language: "Hindi", lang: "hi-IN", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "hi-IN-SwaraNeural", label: "Swara (Hindi)", language: "Hindi", lang: "hi-IN", gender: "Female", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "" },
  { id: "ar-SA-HamedNeural", label: "Hamed (Arabic · Saudi)", language: "Arabic", lang: "ar-SA", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "ar-AE-FatimaNeural", label: "Fatima (Arabic · UAE)", language: "Arabic", lang: "ar-AE", gender: "Female", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "" },
  { id: "fa-IR-FaridNeural", label: "Farid (Persian)", language: "Persian", lang: "fa-IR", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "bn-BD-PradeepNeural", label: "Pradeep (Bengali)", language: "Bengali", lang: "bn-BD", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "tr-TR-AhmetNeural", label: "Ahmet (Turkish)", language: "Turkish", lang: "tr-TR", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "fr-FR-HenriNeural", label: "Henri (French)", language: "French", lang: "fr-FR", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "es-ES-AlvaroNeural", label: "Álvaro (Spanish)", language: "Spanish", lang: "es-ES", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  { id: "zh-CN-YunxiNeural", label: "Yunxi (Chinese)", language: "Chinese", lang: "zh-CN", gender: "Male", openaiVoice: "onyx", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "" },
  // Multilingual (speaks many languages, including mixed English/Roman Urdu text, with one voice)
  { id: "en-US-AndrewMultilingualNeural", label: "Andrew Multilingual (any language)", language: "Multilingual", lang: "en-US", gender: "Male", openaiVoice: "ash", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "aura-orion-en" },
  { id: "en-US-BrianMultilingualNeural", label: "Brian Multilingual (any language)", language: "Multilingual", lang: "en-US", gender: "Male", openaiVoice: "echo", elevenVoice: "pNInz6obpgDQGcFmaJgB", deepgramModel: "aura-arcas-en" },
  { id: "en-US-EmmaMultilingualNeural", label: "Emma Multilingual (any language)", language: "Multilingual", lang: "en-US", gender: "Female", openaiVoice: "coral", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "aura-luna-en" },
  { id: "en-US-AvaMultilingualNeural", label: "Ava Multilingual (any language)", language: "Multilingual", lang: "en-US", gender: "Female", openaiVoice: "nova", elevenVoice: "EXAVITQu4vr4xnSDxMaL", deepgramModel: "aura-asteria-en" },
];

export const DEFAULT_ENGLISH_VOICE = "en-US-GuyNeural";
export const DEFAULT_URDU_VOICE = "ur-PK-AsadNeural";

/** Languages the microphone can listen in (browser speech recognition / server transcription). */
export const LISTEN_LANGUAGES: { lang: string; label: string }[] = [
  { lang: "en-US", label: "English (US)" },
  { lang: "en-GB", label: "English (UK)" },
  { lang: "en-IN", label: "English (South Asia)" },
  { lang: "ur-PK", label: "اردو Urdu (Pakistan)" },
  { lang: "hi-IN", label: "हिन्दी Hindi" },
  { lang: "ar-SA", label: "العربية Arabic" },
  { lang: "fa-IR", label: "فارسی Persian" },
  { lang: "bn-BD", label: "বাংলা Bengali" },
  { lang: "tr-TR", label: "Türkçe Turkish" },
  { lang: "fr-FR", label: "Français" },
  { lang: "es-ES", label: "Español" },
  { lang: "zh-CN", label: "中文 Chinese" },
];

export function findVoice(id: string | undefined | null): JarvisVoiceOption | undefined {
  return JARVIS_VOICES.find((v) => v.id === id);
}

/** Voices that can read every script the user is likely to use (Urdu script, Roman Urdu, English, ...). */
export function isMultilingualVoice(v: JarvisVoiceOption | undefined): boolean {
  return Boolean(v && v.language === "Multilingual");
}

/** True when the main voice can read Arabic-script Urdu itself (so no second voice is needed). */
export function voiceReadsUrduScript(v: JarvisVoiceOption | undefined): boolean {
  return Boolean(v && (isMultilingualVoice(v) || v.lang.startsWith("ur") || v.lang.startsWith("ar") || v.lang.startsWith("fa")));
}

/** The Urdu voice that matches a main voice's gender (used as the fallback for Urdu script). */
export function matchingUrduVoice(main: JarvisVoiceOption | undefined): string {
  return main?.gender === "Female" ? "ur-PK-UzmaNeural" : DEFAULT_URDU_VOICE;
}

/**
 * Picks the voice for a reply, keeping ONE voice whenever possible so Jarvis sounds the same in
 * English, Roman Urdu and Urdu:
 * - Urdu, Arabic, Persian and Multilingual main voices read Urdu script AND Latin text (English /
 *   Roman Urdu) themselves, so they are used for everything in those scripts.
 * - An English main voice cannot read Urdu script; only then (with autoLanguage on) the Urdu
 *   fallback voice is used, by default the one with the same gender.
 * - Devanagari, Bengali and Chinese replies use a same-gender voice for that language unless the
 *   main voice is multilingual.
 */
export function pickVoiceForText(
  text: string,
  prefs: { voiceId: string; urduVoiceId?: string; autoLanguage?: boolean }
): JarvisVoiceOption {
  const main = findVoice(prefs.voiceId) ?? JARVIS_VOICES[0];
  if (prefs.autoLanguage === false || isMultilingualVoice(main)) return main;
  const sample = text.slice(0, 400);
  const count = (re: RegExp) => (sample.match(re) ?? []).length;
  const letters = Math.max(1, count(/\p{L}/gu));
  const share = (re: RegExp) => count(re) / letters;
  const byGender = (lang: string) =>
    JARVIS_VOICES.find((v) => v.lang === lang && v.gender === main.gender) ??
    JARVIS_VOICES.find((v) => v.lang === lang) ??
    main;

  if (share(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/gu) > 0.3) {
    if (voiceReadsUrduScript(main)) return main;
    const urdu = findVoice(prefs.urduVoiceId);
    // Prefer the chosen fallback only when it matches the main voice's gender (same "feel").
    if (urdu && urdu.gender === main.gender) return urdu;
    return findVoice(matchingUrduVoice(main)) ?? urdu ?? main;
  }
  if (share(/[\u0900-\u097F]/gu) > 0.3) return main.lang.startsWith("hi") ? main : byGender("hi-IN");
  if (share(/[\u0980-\u09FF]/gu) > 0.3) return byGender("bn-BD");
  if (share(/[\u4E00-\u9FFF]/gu) > 0.3) return byGender("zh-CN");
  // Latin script (English / Roman Urdu): every voice reads it, so keep the main voice.
  return main;
}

/** Strips Markdown / symbols so the text reads naturally aloud. */
export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " link ")
    .replace(/[*_#>|~]/g, " ")
    .replace(/^\s*[-•]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}
