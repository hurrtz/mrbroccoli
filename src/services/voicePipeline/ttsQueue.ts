import { resolveTtsListenLanguage } from "../../utils/ttsRouting";
import { createSpeechRequestId } from "../speech/diagnostics";
import {
  getInterParagraphPauseAudioUri,
  INTER_PARAGRAPH_PAUSE_MS,
} from "../playbackCues";
import { splitTextForTts } from "../tts";
import { renderTextForSpeech } from "../speechTextRenderer";
import { extractCompleteParagraphs } from "./streaming";
import {
  getTtsChunkTargetChars,
  normalizeFallbackRoutes,
} from "./ttsQueue/config";
import { createTtsRouteSelector, SpeechSharingDeclined } from "./ttsQueue/routeSelector";
import type {
  CreateVoicePipelineTtsQueueParams,
  TtsChunkContext,
  TtsSynthesisResult,
} from "./ttsQueue/types";

import {
  buildDeliveryPrompt, createDeliveryTranscript, readParagraphDelivery, visibleDeliveryText,
} from "../tts/delivery";

const TTS_PREFETCH_CONCURRENCY = 2;

export function createVoicePipelineTtsQueue(
  config: CreateVoicePipelineTtsQueueParams,
) {
  const {
    abortSignal,
    callbacks,
    diagnosticsSource = "conversation",
    language,
    replyPlayback,
    spokenRepliesEnabled = true,
    ttsFallbackRoutes,
    ttsListenLanguages,
    ttsMode,
    ttsProvider,
  } = config;
  const profile = config.deliveryProfile;
  const transcript = profile ? createDeliveryTranscript(callbacks.onChunk) : undefined;
  const fallbackRoutes = normalizeFallbackRoutes(
    ttsMode,
    ttsFallbackRoutes,
  );
  const requestId = createSpeechRequestId(diagnosticsSource);
  const bufferUntilComplete = ttsMode !== "native" && replyPlayback === "wait";
  const synthesisConcurrency =
    diagnosticsSource === "repeat" ? 1 : TTS_PREFETCH_CONCURRENCY;
  const synthesisSlots = Array.from(
    { length: synthesisConcurrency },
    () => Promise.resolve(),
  );
  const queuedTasks: Promise<void>[] = [];
  const bufferedResults: {
    startsParagraph: boolean;
    text: string;
    result: TtsSynthesisResult;
  }[] = [];

  let paragraphBuffer = "";
  let paragraphCount = 0;
  let outputChain = Promise.resolve();
  let nextSynthesisSlot = 0;
  let previousProviderText = "";
  let fatalTtsError = false;
  let fatalTtsSequence: number | null = null;
  let fatalTtsErrorNotified = false;
  let nextSynthesisSequence = 0;

  const {
    diagnosticsForRoute,
    routeOrder,
    synthesizeOnSelectedRoute,
  } = createTtsRouteSelector({
    config,
    diagnosticsSource,
    fallbackRoutes,
    requestId,
    shouldCancel: () => fatalTtsError,
  });

  const scheduleSynthesis = (
    text: string,
    context?: TtsChunkContext,
  ) => {
    const sequence = nextSynthesisSequence;
    nextSynthesisSequence += 1;
    const speechLanguage = resolveTtsListenLanguage({
      text,
      preferredLanguages: ttsListenLanguages,
      appLanguage: language,
    });
    const slotIndex = nextSynthesisSlot;
    nextSynthesisSlot = (nextSynthesisSlot + 1) % synthesisSlots.length;
    const task = synthesisSlots[slotIndex].then(async () => {
      if (abortSignal?.aborted || fatalTtsError) {
        return null;
      }

      try {
        return await synthesizeOnSelectedRoute(
          text,
          speechLanguage,
          context,
        );
      } catch (error) {
        fatalTtsError = true;
        fatalTtsSequence =
          fatalTtsSequence === null
            ? sequence
            : Math.min(fatalTtsSequence, sequence);
        throw error;
      }
    });

    synthesisSlots[slotIndex] = task.then(
      () => undefined,
      () => undefined,
    );
    return { sequence, task };
  };

  const emitParagraphPause = async (result: TtsSynthesisResult) => {
    if (abortSignal?.aborted) return;
    if (result.kind === "native") {
      callbacks.onSpeechPauseReady?.(INTER_PARAGRAPH_PAUSE_MS);
      return;
    }

    const pauseUri = await getInterParagraphPauseAudioUri();
    if (!abortSignal?.aborted) callbacks.onAudioPauseReady?.(pauseUri);
  };

  const emitResult = (
    text: string,
    result: TtsSynthesisResult,
    startsParagraph = false,
  ) => {
    if (result.kind === "native") {
      callbacks.onSpeechTextReady(
        text,
        result.voice,
        result.diagnostics,
        startsParagraph,
      );
      return;
    }

    callbacks.onAudioReady(result.audio, result.diagnostics, {
      startsParagraph,
      text,
    });
  };

  const enqueueTtsChunk = (
    text: string,
    context?: TtsChunkContext,
    startsParagraph = false,
  ) => {
    // Formatting whitespace helps the transcript remain readable but should
    // not turn into an engine-specific spoken pause. Paragraph cadence is
    // controlled explicitly below.
    const trimmed = text.replace(/\s+/g, " ").trim();

    if (!trimmed) {
      return;
    }

    if (ttsMode === "native") {
      const speechLanguage = resolveTtsListenLanguage({
        text: trimmed,
        preferredLanguages: ttsListenLanguages,
        appLanguage: language,
      });
      if (startsParagraph) {
        callbacks.onSpeechPauseReady?.(INTER_PARAGRAPH_PAUSE_MS);
      }
      emitResult(
        trimmed,
        {
          kind: "native",
          route: "native",
          diagnostics: diagnosticsForRoute("native", trimmed, speechLanguage),
        },
        startsParagraph,
      );
      return;
    }

    const synthesis = scheduleSynthesis(trimmed, context);
    const task = outputChain.then(async () => {
      if (abortSignal?.aborted || !spokenRepliesEnabled) {
        return;
      }

      const result = await synthesis.task;

      if (
        !result ||
        abortSignal?.aborted ||
        (fatalTtsSequence !== null && synthesis.sequence > fatalTtsSequence)
      ) {
        return;
      }

      if (bufferUntilComplete) {
        bufferedResults.push({ startsParagraph, text: trimmed, result });
        return;
      }

      if (startsParagraph) {
        await emitParagraphPause(result);
      }
      if (!abortSignal?.aborted) emitResult(trimmed, result, startsParagraph);
    });

    outputChain = task.catch(async (error) => {
      fatalTtsError = true;

      if (fatalTtsErrorNotified) {
        return;
      }

      fatalTtsErrorNotified = true;
      if (error instanceof SpeechSharingDeclined) {
        callbacks.onSpeechSkipped?.();
        return;
      }
      await callbacks.onError(
        error instanceof Error ? error : new Error(String(error)),
      );
    });
    queuedTasks.push(task.catch(() => undefined));
  };

  const enqueueTts = (text: string, startsParagraph = false) => {
    if (!spokenRepliesEnabled) {
      return;
    }

    const paragraph = profile ? readParagraphDelivery(text, profile) : undefined;
    const speechText = renderTextForSpeech(paragraph?.markedText ?? text);
    if (!speechText) {
      return;
    }

    if (ttsMode === "native") {
      enqueueTtsChunk(speechText, undefined, startsParagraph);
      return;
    }

    const segments = splitTextForTts(
      speechText,
      getTtsChunkTargetChars(routeOrder, ttsProvider),
    );

    const chunks = segments.map((segment) => {
      const plain = profile ? visibleDeliveryText(segment).replace(/\s+/g, " ").trim() : segment;
      const markedText = plain !== segment && profile ? segment : undefined;
      const delivery = paragraph?.style || markedText ? { style: paragraph?.style, markedText } : undefined;
      return { plain, delivery };
    }).filter(({ plain }) => plain);
    chunks.forEach(({ plain, delivery }, index) => {
      const previousText = previousProviderText || undefined;
      const nextText = chunks[index + 1]?.plain;
      previousProviderText = plain;
      enqueueTtsChunk(
        plain,
        { previousText, nextText, delivery },
        startsParagraph && index === 0,
      );
    });
  };

  const enqueueParagraph = (text: string) => {
    const startsParagraph = paragraphCount > 0;
    paragraphCount += 1;
    enqueueTts(text, startsParagraph);
  };

  const handleStreamChunk = (text: string) => {
    if (transcript) transcript.push(text);
    else callbacks.onChunk(text);

    if (replyPlayback !== "stream") {
      return;
    }

    paragraphBuffer += text;
    const { completeParagraphs, remainder } =
      extractCompleteParagraphs(paragraphBuffer);

    completeParagraphs.forEach(enqueueParagraph);
    paragraphBuffer = remainder;
  };

  const handleResponseDone = async (fullText: string) => {
    if (replyPlayback === "stream") {
      if (paragraphBuffer.trim()) {
        enqueueParagraph(paragraphBuffer);
      }
    } else {
      const { completeParagraphs, remainder } = extractCompleteParagraphs(
        `${fullText.trim()}\n\n`,
      );
      completeParagraphs.forEach(enqueueParagraph);
      if (remainder.trim()) {
        enqueueParagraph(remainder);
      }
    }

    await Promise.all(queuedTasks);
    await Promise.all(synthesisSlots);

    if (!bufferUntilComplete || fatalTtsError || abortSignal?.aborted) {
      return;
    }

    for (const { startsParagraph, text, result } of bufferedResults) {
      if (abortSignal?.aborted) return;
      if (startsParagraph) await emitParagraphPause(result);
      if (abortSignal?.aborted) return;
      emitResult(text, result, startsParagraph);
    }
  };

  return {
    deliveryPrompt: profile && buildDeliveryPrompt(profile),
    finishTranscript(fullText: string) {
      transcript?.flush();
      return profile ? visibleDeliveryText(fullText) : fullText;
    },
    handleResponseDone,
    handleStreamChunk,
  };
}
