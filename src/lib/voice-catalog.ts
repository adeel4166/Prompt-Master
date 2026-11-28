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

/**
 * Picks the voice for a reply. With autoLanguage on, the reply's script decides:
 * Arabic script -> Urdu voice (or Arabic/Persian if that is the chosen voice's language),
 * Devanagari -> Hindi, Bengali script -> Bengali, CJK -> Chinese; Latin text uses the main voice.
 */
export function pickVoiceForText(
  text: string,
  prefs: { voiceId: string; urduVoiceId?: string; autoLanguage?: boolean }
): JarvisVoiceOption {
  const main = findVoice(prefs.voiceId) ?? JARVIS_VOICES[0];
  if (prefs.autoLanguage === false) return main;
  const sample = text.slice(0, 400);
  const count = (re: RegExp) => (sample.match(re) ?? []).length;
  const letters = Math.max(1, count(/\p{L}/gu));
  const share = (re: RegExp) => count(re) / letters;
  const male = main.gender === "Male";
  const byGender = (lang: string) =>
    JARVIS_VOICES.find((v) => v.lang === lang && v.gender === main.gender) ??
    JARVIS_VOICES.find((v) => v.lang === lang) ??
    main;

  if (share(/[؀-ۿݐ-ݿﭐ-﷿ﹰ-﻿]/gu) > 0.3) {
    if (main.lang.startsWith("ar") || main.lang.startsWith("fa") || main.lang.startsWith("ur")) return main;
    // Urdu-specific letters (ٹ ڈ ڑ ں ے ھ ہ ی) mark Urdu; otherwise Urdu is still the best default here.
    const urdu = findVoice(prefs.urduVoiceId) ?? findVoice(male ? DEFAULT_URDU_VOICE : "ur-PK-UzmaNeural");
    return urdu ?? main;
  }
  if (share(/[ऀ-ॿ]/gu) > 0.3) return main.lang.startsWith("hi") ? main : byGender("hi-IN");
  if (share(/[ঀ-৿]/gu) > 0.3) return byGender("bn-BD");
  if (share(/[一-鿿]/gu) > 0.3) return byGender("zh-CN");
  if (main.lang.startsWith("ur") || main.lang.startsWith("ar") || main.lang.startsWith("hi") || main.lang.startsWith("fa")) {
    // Latin-script reply (English / Roman Urdu) while the main voice is non-Latin: use a multilingual voice.
    return findVoice(male ? "en-US-AndrewMultilingualNeural" : "en-US-AvaMultilingualNeural") ?? main;
  }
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
