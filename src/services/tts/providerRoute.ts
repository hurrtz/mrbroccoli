import {
  PROVIDER_LABELS,
  providerRequiresTtsVoice,
  providerTtsModelSupportsInstructions,
} from "../../constants/models";
import {
  RUNTIME_PROVIDER_MANIFEST,
  RuntimeTtsBinaryRequestFormat,
} from "../../constants/providers/runtimeManifest";
import { translate } from "../../i18n";
import { AppLanguage, Provider } from "../../types";
import type { SpeechLanguage } from "../../types";
import { providerSupportsTtsLanguage } from "../../constants/providerSpeechLanguages";
import { getTtsListenLanguageLabel } from "../../constants/localTts";
import { getSpeechLanguageDefinition } from "../../constants/speechLanguages";
import { getDefaultTtsListenLanguageForLocale } from "../../i18n/localeRegistry";

import {
  buildTtsRequestError,
  buildWavAudioFileFromPcm,
  createTtsTimeoutError,
  getGeminiAudioPart,
  getGeminiInteractionsAudio,
  getProviderTtsTimeoutMs,
  getSelectedProviderModel,
  getSelectedProviderVoice,
  requireProviderKey,
  TTS_PROVIDER_CONFIGS,
  TtsRequestError,
  TtsTimeoutError,
  writeBlobAudioFile,
  writeBase64AudioFile,
} from "./shared";
import { renderDelivery, type SpeechDelivery } from "./delivery";
import { fetchWithDeadline } from "../networkFetch";
import { getProviderModelCandidates } from "../providerModelCandidates";
import { executeProviderModelRequest } from "../providerResilience";

type TransferStageCallback = (stage: "sending-text" | "receiving-audio") => void;

const TTS_RETRY_DELAYS_MS = [400, 1200];

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isRetryableTtsTransportError(error: unknown) {
  if (!(error instanceof Error)) {
    return false;
  }

  if (error.name === "AbortError") {
    return false;
  }

  if (error instanceof TtsTimeoutError) {
    return true;
  }

  if (error instanceof TtsRequestError) {
    return (
      error.failureKind === "capacity" ||
      error.failureKind === "rate-limit" ||
      error.failureKind === "server"
    );
  }

  const normalized = error.message.toLowerCase();

  return (
    normalized.includes("network request failed") ||
    normalized.includes("failed to fetch") ||
    normalized.includes("load failed")
  );
}

async function withTransientTtsRetries<T>(request: () => Promise<T>) {
  for (let attempt = 0; attempt <= TTS_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      return await request();
    } catch (error) {
      const retryLimit =
        error instanceof TtsTimeoutError ? 1 : TTS_RETRY_DELAYS_MS.length;
      const shouldRetry =
        attempt < retryLimit && isRetryableTtsTransportError(error);

      if (!shouldRetry) {
        throw error;
      }

      await wait(TTS_RETRY_DELAYS_MS[attempt]);
    }
  }

  throw new Error("Speech synthesis retry loop ended unexpectedly.");
}

async function fetchTtsWithRetries<T>(params: {
  abortSignal?: AbortSignal;
  init: RequestInit;
  input: RequestInfo | URL;
  language: AppLanguage;
  provider: Provider;
  timeoutMs: number;
  consume: (response: Response) => Promise<T>;
  onTransferStage?: TransferStageCallback;
}) {
  return withTransientTtsRetries(() => {
    if (!params.abortSignal?.aborted) params.onTransferStage?.("sending-text");
    return fetchWithDeadline(
      params.input,
      params.init,
      params.timeoutMs,
      () =>
        createTtsTimeoutError({
          provider: params.provider,
          language: params.language,
        }),
      async (response) => {
        if (!response.ok) {
          throw buildTtsRequestError({
            provider: params.provider,
            status: response.status,
            errorText: await response.text(),
            language: params.language,
          });
        }
        params.onTransferStage?.("receiving-audio");
        return params.consume(response);
      },
      params.abortSignal,
    );
  });
}

function buildBinaryTtsRequestBody(params: {
  instructions: string;
  requestFormat: RuntimeTtsBinaryRequestFormat;
  selectedModel: string;
  selectedVoice: string;
  text: string;
  previousText?: string;
  nextText?: string;
  speechLanguage: SpeechLanguage;
}) {
  switch (params.requestFormat) {
    case "elevenlabs-speech": {
      const supportsRequestStitching = params.selectedModel !== "eleven_v3";
      const supportsLanguageCode =
        params.selectedModel !== "eleven_multilingual_v2";
      return {
        text: params.text,
        model_id: params.selectedModel,
        ...(supportsLanguageCode
          ? {
              language_code: getSpeechLanguageDefinition(params.speechLanguage)
                  .providerCode,
            }
          : {}),
        ...(supportsRequestStitching && params.previousText?.trim()
          ? { previous_text: params.previousText.trim() }
          : {}),
        ...(supportsRequestStitching && params.nextText?.trim()
          ? { next_text: params.nextText.trim() }
          : {}),
      };
    }
    case "grok-speech":
      return {
        text: params.text,
        voice_id: params.selectedVoice,
        language: getSpeechLanguageDefinition(params.speechLanguage)
          .xaiTtsLocale,
      };
    case "mistral-speech":
      return {
        model: params.selectedModel,
        input: params.text,
        ...(params.selectedVoice ? { voice_id: params.selectedVoice } : {}),
        response_format: "mp3",
      };
    case "openai-speech":
    default:
      return {
        model: params.selectedModel,
        voice: params.selectedVoice,
        input: params.text,
        ...(params.instructions ? { instructions: params.instructions } : {}),
        response_format: "mp3",
      };
  }
}

function buildGeminiTtsPrompt(
  text: string,
  instructions: string,
  speechLanguage: SpeechLanguage,
) {
  return [
    "Synthesize speech for the transcript below.",
    `Speech language: ${getSpeechLanguageDefinition(speechLanguage).nativeLocale}.`,
    instructions ? `Performance instructions:\n${instructions}` : "",
    "Read the transcript exactly as written without adding or removing words.",
    `Transcript:\n${text}`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

function getBinaryTtsFileExtension(
  _requestFormat: RuntimeTtsBinaryRequestFormat,
): "mp3" | "wav" {
  return "mp3";
}

function getBinaryTtsEndpoint(params: {
  endpoint: string;
  requestFormat: RuntimeTtsBinaryRequestFormat;
  selectedVoice: string;
}) {
  if (params.requestFormat !== "elevenlabs-speech") {
    return params.endpoint;
  }

  return `${params.endpoint}/${encodeURIComponent(
    params.selectedVoice,
  )}?output_format=mp3_44100_128`;
}

function getBinaryTtsHeaders(params: {
  apiKey: string;
  requestFormat: RuntimeTtsBinaryRequestFormat;
}): Record<string, string> {
  return params.requestFormat === "elevenlabs-speech"
    ? {
        "Content-Type": "application/json",
        "xi-api-key": params.apiKey,
      }
    : {
        "Content-Type": "application/json",
        Authorization: `Bearer ${params.apiKey}`,
      };
}

function getBinaryTtsVoice(params: {
  requestFormat: RuntimeTtsBinaryRequestFormat;
  selectedModel: string;
  selectedVoice: string;
}) {
  return params.selectedVoice;
}

function ttsVoiceSupportsModel(
  provider: Provider,
  voiceId: string,
  modelId: string,
) {
  const voice = RUNTIME_PROVIDER_MANIFEST[provider].tts.voiceOptions.find(
    (option) => option.id === voiceId,
  );

  return !voice?.modelIds || voice.modelIds.includes(modelId);
}

export async function synthesizeProviderSpeech(params: {
  text: string;
  voice: string;
  provider: Provider;
  providerModel?: string;
  apiKey?: string;
  language: AppLanguage;
  speechLanguage?: SpeechLanguage;
  delivery?: SpeechDelivery;
  instructions?: string;
  previousText?: string;
  nextText?: string;
  abortSignal?: AbortSignal;
  onModelResolved?: (model: string) => void;
  onTransferStage?: TransferStageCallback;
}) {
  const {
    text,
    voice,
    provider,
    providerModel,
    apiKey,
    language,
    speechLanguage = getDefaultTtsListenLanguageForLocale(language),
    instructions,
    previousText,
    nextText,
    abortSignal,
    onModelResolved,
    onTransferStage,
  } = params;
  const config = TTS_PROVIDER_CONFIGS[provider];
  const timeoutMs = getProviderTtsTimeoutMs(text, provider);

  if (!config) {
    throw new Error(
      translate(language, "ttsNotSupportedYet", {
        provider: PROVIDER_LABELS[provider],
      }),
    );
  }

  if (!providerSupportsTtsLanguage(provider, speechLanguage, providerModel)) {
    throw new Error(
      translate(language, "speechLanguageUnsupportedByProvider", {
        provider: PROVIDER_LABELS[provider],
        language: getTtsListenLanguageLabel(speechLanguage, language),
      }),
    );
  }

  const selectedVoice = getSelectedProviderVoice({
    provider,
    requestedVoice: voice,
    config,
  });

  if (providerRequiresTtsVoice(provider) && !selectedVoice) {
    throw new Error(
      translate(language, "providerVoiceIdRequired", {
        provider: PROVIDER_LABELS[provider],
      }),
    );
  }

  const requestedModel = getSelectedProviderModel({
    provider,
    providerModel,
    config,
  });
  const candidateModels = getProviderModelCandidates({
    capability: "tts",
    provider,
    requestedModel,
    isCompatible: (model) =>
      providerSupportsTtsLanguage(provider, speechLanguage, model) &&
      ttsVoiceSupportsModel(provider, selectedVoice, model),
  });
  const result = await executeProviderModelRequest({
    abortSignal,
    candidateModels,
    capability: "tts",
    // Each individual HTTP operation already retries transient failures. The
    // shared layer owns model failover after those retries are exhausted.
    maxSameModelRetries: 0,
    provider,
    request: async (selectedModel) => {
      const delivery = renderDelivery(provider, selectedModel, text, params.delivery);
      const selectedInstructions = providerTtsModelSupportsInstructions(provider, selectedModel)
        ? instructions?.trim() || delivery.instruction || ""
        : "";

      if (
        config.kind === "gemini" &&
        config.interactionsEndpoint &&
        config.interactionsModelIds.includes(selectedModel)
      ) {
        const data = await fetchTtsWithRetries({
          consume: (response) => response.json(),
          input: config.interactionsEndpoint,
          init: {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": requireProviderKey(provider, apiKey, language),
            },
            // The text is a verbatim transcript: delivery instructions travel
            // as speech metadata so the model never reads them aloud.
            body: JSON.stringify({
              model: selectedModel,
              store: false,
              input: [
                {
                  type: "user_input",
                  content: [
                    {
                      type: "text",
                      text: delivery.text,
                      ...(selectedInstructions
                        ? {
                            annotations: [
                              {
                                type: "speech_metadata",
                                style: selectedInstructions,
                              },
                            ],
                          }
                        : {}),
                    },
                  ],
                },
              ],
              response_format: { type: "audio" },
              generation_config: {
                speech_config: [{ voice: selectedVoice }],
              },
            }),
          },
          timeoutMs,
          onTransferStage,
          provider,
          language,
          abortSignal,
        });
        const audio = getGeminiInteractionsAudio(data);

        if (!audio) {
          throw new Error(
            translate(language, "ttsDidNotReturnAudio", {
              provider: PROVIDER_LABELS[provider],
            }),
          );
        }

        // Interactions returns a complete WAV by default; only raw L16 PCM
        // still needs a header.
        return audio.mimeType?.toLowerCase().includes("wav")
          ? writeBase64AudioFile(audio.data, "wav")
          : buildWavAudioFileFromPcm({
              pcmBase64: audio.data,
              sampleRate:
                audio.sampleRate ??
                (Number(audio.mimeType?.match(/rate=(\d+)/i)?.[1]) || 24000),
              language,
            });
      }

      if (config.kind === "gemini") {
        const data = await fetchTtsWithRetries({
          consume: (response) => response.json(),
          input: `${config.endpointBase}/${selectedModel}:generateContent`,
          init: {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "x-goog-api-key": requireProviderKey(provider, apiKey, language),
            },
            body: JSON.stringify({
              store: false,
              contents: [
                {
                  parts: [
                    {
                      text: buildGeminiTtsPrompt(
                        delivery.text,
                        selectedInstructions,
                        speechLanguage,
                      ),
                    },
                  ],
                },
              ],
              generationConfig: {
                responseModalities: ["AUDIO"],
                speechConfig: {
                  voiceConfig: {
                    prebuiltVoiceConfig: {
                      voiceName: selectedVoice,
                    },
                  },
                },
              },
            }),
          },
          timeoutMs,
          onTransferStage,
          provider,
          language,
          abortSignal,
        });

        const audioPart = getGeminiAudioPart(data);
        const pcmBase64 = audioPart?.data;

        if (!pcmBase64) {
          throw new Error(
            translate(language, "ttsDidNotReturnAudio", {
              provider: PROVIDER_LABELS[provider],
            }),
          );
        }

        const mimeType = audioPart?.mimeType as string | undefined;
        const sampleRate = Number(mimeType?.match(/rate=(\d+)/i)?.[1]) || 24000;
        return buildWavAudioFileFromPcm({
          pcmBase64,
          sampleRate,
          language,
        });
      }

      const authorizationKey = requireProviderKey(provider, apiKey, language);
      const resolvedVoice = getBinaryTtsVoice({
        requestFormat: config.requestFormat,
        selectedModel,
        selectedVoice,
      });

      const requestBody = buildBinaryTtsRequestBody({
        instructions: selectedInstructions,
        requestFormat: config.requestFormat,
        selectedModel,
        selectedVoice: resolvedVoice,
        text: delivery.text,
        previousText,
        nextText,
        speechLanguage,
      });

      const request = {
        input: getBinaryTtsEndpoint({
          endpoint: config.endpoint,
          requestFormat: config.requestFormat,
          selectedVoice: resolvedVoice,
        }),
        init: {
          method: "POST",
          headers: getBinaryTtsHeaders({
            apiKey: authorizationKey,
            requestFormat: config.requestFormat,
          }),
          body: JSON.stringify(requestBody),
        },
        timeoutMs,
        onTransferStage,
        provider,
        language,
        abortSignal,
      };

      if (config.requestFormat === "mistral-speech") {
        const data = await fetchTtsWithRetries({
          ...request,
          consume: (response) => response.json(),
        });
        const audioData = data?.audio_data;

        if (typeof audioData !== "string" || !audioData) {
          throw new Error(
            translate(language, "ttsDidNotReturnAudio", {
              provider: PROVIDER_LABELS[provider],
            }),
          );
        }

        return writeBase64AudioFile(audioData, "mp3");
      }

      return writeBlobAudioFile(
        await fetchTtsWithRetries({
          ...request,
          consume: (response) => response.blob(),
        }),
        getBinaryTtsFileExtension(config.requestFormat),
      );
    },
  });

  onModelResolved?.(result.actualModel);
  return result.value;
}
