import {
  PROVIDER_LLM_SUPPORT, PROVIDER_MODELS, PROVIDER_ORDER, PROVIDER_STT_SUPPORT, PROVIDER_TTS_SUPPORT,
} from "../../constants/models";
import { isWebSearchProvider } from "../../constants/webSearch";
import type { Provider } from "../../types";
import { modelSupportsImageInput } from "../../utils/imageInputCapabilities";
import { AI_SHARING_PURPOSES, type AiSharingPurpose } from "./model";

export function supportsAiSharingPurpose(provider: Provider, purpose: AiSharingPurpose) {
  switch (purpose) {
    case "transcription":
      return PROVIDER_STT_SUPPORT[provider] === "provider";
    case "speech":
      return PROVIDER_TTS_SUPPORT[provider] === "provider";
    case "search":
      return isWebSearchProvider(provider);
    case "images":
      return PROVIDER_MODELS[provider].some(({ id }) =>
        modelSupportsImageInput(provider, id),
      );
    default:
      return PROVIDER_LLM_SUPPORT[provider] === "provider";
  }
}

export const modelSharingNeeds = PROVIDER_ORDER.flatMap((provider) =>
  AI_SHARING_PURPOSES.filter((purpose) => supportsAiSharingPurpose(provider, purpose))
    .map((purpose) => ({ provider, purpose })),
);
