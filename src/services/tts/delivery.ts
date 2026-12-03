import { RUNTIME_PROVIDER_MANIFEST } from "../../constants/providers/runtimeManifest";
import type { Provider } from "../../types";

// A paragraph style is reapplied to each synthesis chunk. A point cue occurs
// once, at its position in the text. Only these app-owned values reach the API.
export interface DeliveryProfile {
  styles?: Record<
    string,
    { before?: string; after?: string; instruction?: string }
  >;
  points?: Record<string, string>;
}

const expressive = {
  styles: {
    whisper: { before: "[whispers]" },
    curious: { before: "[curious]" },
    excited: { before: "[excited]" },
  },
  points: { laugh: "[laughs]", sigh: "[sighs]", pause: "[short pause]" },
};

const directed = {
  warm: { instruction: "Speak warmly." },
  slow: { instruction: "Use a slow, measured pace." },
  whisper: { instruction: "Speak in a whisper." },
};
const timedPause = { points: { pause: '<break time="0.7s" />' } };
const geminiInteractions = {
  styles: directed,
  points: { laugh: "<chuckle>", sigh: "<sigh>", pause: "<short pause>" },
};

const profiles: Partial<Record<Provider, Record<string, DeliveryProfile>>> = {
  elevenlabs: {
    eleven_v4: expressive,
    eleven_v4_turbo: expressive,
    eleven_v3: expressive,
    eleven_flash_v2_5: timedPause,
    eleven_multilingual_v2: timedPause,
  },
  gemini: {
    "gemini-3.8-flash-tts": geminiInteractions,
    "gemini-3.8-flash-lite-tts": geminiInteractions,
    "gemini-3.1-flash-tts-preview": {
      styles: {
        whisper: { before: "[whispers]" },
        warm: directed.warm,
        slow: directed.slow,
      },
      points: { laugh: "[laughs]", pause: "[short pause]" },
    },
  },
  mistral: {
    "voxtral-mini-tts-3-0": {
      styles: {
        warm: { before: "[emotion=warm]" },
        curious: { before: "[emotion=curious]" },
        excited: { before: "[emotion=excited]" },
        slow: { before: "[pace=slow]" },
      },
    },
  },
  openai: { "gpt-4o-mini-tts-2025-12-15": { styles: directed } },
  xai: {
    "text-to-speech": {
      styles: {
        whisper: { before: "<whisper>", after: "</whisper>" },
        slow: { before: "<slow>", after: "</slow>" },
      },
      points: { pause: "[pause]", laugh: "[laugh]", sigh: "[sigh]" },
    },
  },
};

export function getDeliveryProfile(provider: Provider, model?: string) {
  const id = model || RUNTIME_PROVIDER_MANIFEST[provider].tts.defaultModel;
  const models = profiles[provider];
  return models && id && Object.hasOwn(models, id) ? models[id] : undefined;
}

const cuePattern = /⟦voice:([^⟧\r\n]{0,32})⟧/g;
const prefix = "⟦voice:";
const marker = (name: string) => prefix + name + "⟧";

export function buildDeliveryPrompt(profile: DeliveryProfile) {
  const styles = Object.keys(profile.styles ?? {}).map(marker);
  const points = Object.keys(profile.points ?? {}).map(marker);
  return [
    "Write the answer in the user's language with natural spoken phrasing. Usually plain text is best. For a story, a moment of suspense, or a change of feeling, you may add a private delivery cue if it genuinely helps. Keep factual answers matter-of-fact and preserve exact quotations, code and requested output formats.",
    styles.length &&
      `At the very start of a paragraph you may select one delivery style: ${styles.join(", ")}.`,
    points.length &&
      `At the exact point a vocal sound or deliberate pause belongs, you may insert one of: ${points.join(", ")}.`,
    "Place each cue directly against the next word. Use only these exact cues. Do not write stage directions as prose or include the speech provider's own markup.",
  ]
    .filter(Boolean)
    .join(" ");
}

export function visibleDeliveryText(text: string) {
  return text.replace(cuePattern, "").replace(/⟦voice:[^⟧\r\n]*$/, "");
}

// A model delta can split a marker at any character. Hold only a potential
// marker suffix so ordinary prose continues streaming immediately.
export function createDeliveryTranscript(onChunk: (text: string) => void) {
  let pending = "";
  return {
    push(delta: string) {
      const text = pending + delta;
      const start = text.lastIndexOf("⟦");
      const tail = start < 0 ? "" : text.slice(start);
      const incomplete =
        tail &&
        (prefix.startsWith(tail) || /^⟦voice:[^⟧\r\n]{0,32}$/.test(tail));
      pending = incomplete ? tail : "";
      const visible = visibleDeliveryText(
        text.slice(0, text.length - pending.length),
      );
      if (visible) onChunk(visible);
    },
    flush() {
      if (pending && !pending.startsWith(prefix)) onChunk(pending);
      pending = "";
    },
  };
}

export interface SpeechDelivery {
  style?: string;
  markedText?: string;
}

export function readParagraphDelivery(text: string, profile: DeliveryProfile) {
  let style: string | undefined;
  const body = text.replace(
    /^⟦voice:([a-z-]+)⟧[ \t]*/,
    (match, name: string) => {
      if (!profile.styles || !Object.hasOwn(profile.styles, name)) return match;
      style = name;
      return "";
    },
  );
  // Put point cues in their own word so the length-based chunker cannot
  // bisect them, even inside a long run of text without whitespace.
  const markedText = body
    .replace(/⟦voice:[^⟧\r\n]*$/, "")
    .replace(cuePattern, (match, name: string) =>
      profile.points && Object.hasOwn(profile.points, name) ? ` ${match} ` : "",
    );
  return { style, markedText };
}

export function renderDelivery(
  provider: Provider,
  model: string,
  text: string,
  delivery?: SpeechDelivery,
) {
  const profile = getDeliveryProfile(provider, model);
  const style =
    delivery?.style &&
    profile?.styles &&
    Object.hasOwn(profile.styles, delivery.style)
      ? profile.styles[delivery.style]
      : undefined;
  const marked = delivery?.markedText;
  const points = profile?.points;
  const body =
    marked && points
      ? marked
          .replace(cuePattern, (_, name: string) =>
            Object.hasOwn(points, name) ? points[name] : "",
          )
          .trim()
      : text;
  return {
    text: [style?.before, body, style?.after].filter(Boolean).join(" "),
    instruction: style?.instruction,
  };
}
