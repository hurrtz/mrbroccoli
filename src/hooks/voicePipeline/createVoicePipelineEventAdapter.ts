import type { MutableRefObject } from "react";

import { recordDebugLogEvent } from "../../services/debugLogCapture";
import type { LatencyRouteDescriptor } from "../../services/latencyStats";
import type { PipelineCallbacks } from "../../services/voicePipeline/types";
import type { CouncilProgress } from "../../services/ulraMode";
import type {
  MessageImageAttachment,
  MessagePipelineNotice,
} from "../../types";
import { getSpeechLanguageDefinition } from "../../constants/speechLanguages";
import type { VoiceTurnRunState } from "./createVoicePipelineErrorHandlers";
import type { PipelinePhase, UseVoicePipelineParams } from "./types";
import type { useLatencyProgressController } from "./useLatencyProgressController";
import type { useStreamingTextScheduler } from "./useStreamingTextScheduler";
import {
  getUnexpectedIssueDetail,
  type useVoiceTurnMessageState,
} from "./useVoiceTurnMessageState";

type EventAdapterParams = Pick<
  UseVoicePipelineParams,
  | "activeConversation"
  | "addMessage"
  | "createConversation"
  | "initialConversationSettings"
  | "model"
  | "modelEffort"
  | "onAttachmentsAccepted"
  | "onPromptSubmitted"
  | "player"
  | "provider"
  | "replyPlayback"
  | "responseLength"
  | "responseTone"
  | "selectedSttModel"
  | "selectedTtsModel"
  | "selectedTtsVoice"
  | "localTtsModelId"
  | "spokenRepliesEnabled"
  | "sttMode"
  | "sttProvider"
  | "t"
  | "ttsMode"
  | "ttsProvider"
  | "ulraMode"
  | "updateConversationContextSummary"
  | "webSearchMode"
  | "webSearchProvider"
> & {
  attachments?: MessageImageAttachment[];
  onTurnAccepted?: () => void;
  existingUserMessageId?: string;
  isActiveRun: () => boolean;
  lastCompletedReplyRef: MutableRefObject<string>;
  latency: ReturnType<typeof useLatencyProgressController>;
  messageState: Pick<
    ReturnType<typeof useVoiceTurnMessageState>,
    | "consumeAssistantMetadata"
    | "lastAssistantMessageIdRef"
    | "lastUserMessageIdRef"
    | "queueAssistantNotice"
    | "recordTtsFallbackNotice"
    | "updateAssistantTurnReceipt"
  >;
  onError: PipelineCallbacks["onError"];
  onSpeechTransfer?: PipelineCallbacks["onSpeechTransfer"];
  playbackStartedRef: MutableRefObject<boolean>;
  producedAudioRef: MutableRefObject<boolean>;
  setCouncilProgress: (progress: CouncilProgress | null) => void;
  setPipelinePhase: (phase: PipelinePhase) => void;
  setStreamingText: (text: string | ((previous: string) => string)) => void;
  state: VoiceTurnRunState;
  streaming: ReturnType<typeof useStreamingTextScheduler>;
  streamingRenderRunId: number;
  inputSource: "text" | "voice";
  transcriptionOverride?: string;
  turnId: string;
  turnStartedAtMs: number;
};

export function createVoicePipelineEventAdapter({
  activeConversation,
  addMessage,
  attachments,
  createConversation,
  existingUserMessageId,
  initialConversationSettings,
  isActiveRun,
  lastCompletedReplyRef,
  latency,
  messageState,
  model,
  modelEffort,
  onAttachmentsAccepted,
  onPromptSubmitted,
  onTurnAccepted,
  onError,
  onSpeechTransfer,
  player,
  playbackStartedRef,
  producedAudioRef,
  provider,
  replyPlayback,
  responseLength,
  responseTone,
  setCouncilProgress,
  selectedSttModel,
  selectedTtsModel,
  selectedTtsVoice,
  localTtsModelId,
  setPipelinePhase,
  setStreamingText,
  spokenRepliesEnabled,
  state,
  sttMode,
  sttProvider,
  streaming,
  streamingRenderRunId,
  t,
  inputSource,
  transcriptionOverride,
  ttsMode,
  ttsProvider,
  ulraMode,
  turnId,
  turnStartedAtMs,
  updateConversationContextSummary,
  webSearchMode,
  webSearchProvider,
}: EventAdapterParams) {
  const recordTurnEvent = (params: Parameters<typeof recordDebugLogEvent>[0]) =>
    recordDebugLogEvent({
      ...params,
      payload: { ...params.payload, turnId },
    });
  let runConversationId = activeConversation?.id ?? null;
  const ulraLatencyRoutes = ulraMode?.routes.map(
    ({
      model: routeModel,
      modelEffort: routeEffort,
      provider: routeProvider,
    }) => ({
      effort: routeEffort,
      model: routeModel,
      provider: routeProvider,
    }),
  );
  const startBriefThinkingLatency = () =>
    latency.startLatencyProgress("thinking-briefly", {
      phase: "request-preparation",
      provider,
      model,
      inputSource,
      webSearchMode,
      webSearchProvider,
      ulraModelCount: ulraMode?.routes.length,
      ulraRounds: ulraMode?.rounds,
      ulraRoutes: ulraLatencyRoutes,
    });
  const startThinkingLatency = () =>
    latency.startLatencyProgress("thinking", {
      phase: "llm-response",
      provider,
      model,
      effort: modelEffort,
      responseLength,
      responseTone,
      webSearchMode,
      webSearchProvider,
      ulraModelCount: ulraMode?.routes.length,
      ulraRounds: ulraMode?.rounds,
      ulraRoutes: ulraLatencyRoutes,
    });
  const startSynthesisLatency = () =>
    latency.startLatencyProgress("synthesizing", {
      phase: "tts-synthesis",
      provider: ttsProvider,
      ttsMode,
      ttsModel: selectedTtsModel,
      responseLength,
      replyPlayback,
    });
  const handleFirstPlaybackStartedForRun = () => {
    if (!isActiveRun() || playbackStartedRef.current) {
      return;
    }

    playbackStartedRef.current = true;
    messageState.updateAssistantTurnReceipt((receipt) => ({
      ...receipt,
      timing: {
        ...receipt.timing,
        firstSpeechMs: Date.now() - turnStartedAtMs,
      },
    }));
    recordTurnEvent({
      event: "voice-pipeline-first-playback-started",
    });
    latency.finishLatencyProgress("synthesizing");
    latency.finishSpeechStartProgress();
    setPipelinePhase("speaking");
  };
  const handleLlmStarted = () => {
    if (!isActiveRun() || state.llmStarted) {
      return;
    }

    state.llmStarted = true;
    latency.finishLatencyProgress("thinking-briefly");
    startThinkingLatency();
    setPipelinePhase(playbackStartedRef.current ? "speaking" : "thinking");
  };

  const startLatencyTracking = () => {
    // Learn the route the user selected. Provider retries and model/TTS
    // fallback are part of that route's observed latency; attributing the
    // result to the eventual fallback route would make direct use of that
    // fallback model look artificially slow.
    const turnLatencyDescriptor: Omit<LatencyRouteDescriptor, "phase"> = {
      provider,
      model,
      effort: modelEffort,
      responseLength,
      responseTone,
      inputSource,
      sttMode,
      sttProvider,
      sttModel: selectedSttModel,
      spokenRepliesEnabled,
      ttsMode,
      ttsProvider,
      ttsModel: selectedTtsModel,
      replyPlayback,
      webSearchMode,
      webSearchProvider,
      ulraModelCount: ulraMode?.routes.length,
      ulraRounds: ulraMode?.rounds,
      ulraRoutes: ulraLatencyRoutes,
    };

    if (spokenRepliesEnabled) {
      latency.startLatencyProgress("turn", {
        ...turnLatencyDescriptor,
        phase: "turn-to-first-speech",
      });
    }
    latency.startLatencyProgress("turn", {
      ...turnLatencyDescriptor,
      phase: "turn-to-completion",
    });

    if (transcriptionOverride) {
      startBriefThinkingLatency();
    } else {
      latency.startLatencyProgress("transcribing", {
        phase: "stt-transcription",
        provider: sttProvider,
        sttMode,
        sttModel: selectedSttModel,
      });
    }
  };

  const callbacks: PipelineCallbacks = {
    onSharingCancelled: () => {
      state.sharingCancelled = true;
    },
    onSpeechSkipped: () => {
      state.speechSkipped = true;
    },
    onTranscription: (text) => {
      if (!isActiveRun()) {
        return;
      }

      state.transcriptionReady = true;
      recordTurnEvent({
        event: "voice-pipeline-transcription-ready",
        payload: {
          textLength: text.trim().length,
        },
      });
      if (!transcriptionOverride) {
        latency.finishLatencyProgress("transcribing");
        startBriefThinkingLatency();
      }
      setPipelinePhase("thinking-briefly");
      if (existingUserMessageId) {
        const checkpoint = activeConversation?.messages.find(
          (message) =>
            message.id === existingUserMessageId && message.role === "user",
        );
        if (runConversationId && checkpoint) {
          onTurnAccepted?.();
          onPromptSubmitted?.(runConversationId, checkpoint);
          return { conversationId: runConversationId, message: checkpoint };
        }
        return runConversationId;
      }
      if (!activeConversation) {
        if (initialConversationSettings) {
          runConversationId = createConversation(
            text,
            model,
            provider,
            initialConversationSettings,
          );
        } else {
          runConversationId = createConversation(text, model, provider);
        }
      }
      const userMessage = addMessage({
        role: "user",
        content: text,
        attachments,
        model: null,
        provider: null,
      });
      if (runConversationId && userMessage) {
        onPromptSubmitted?.(runConversationId, userMessage);
      }
      messageState.lastUserMessageIdRef.current = userMessage?.id ?? null;
      if (userMessage && attachments?.length) {
        onAttachmentsAccepted?.(attachments.map((attachment) => attachment.id));
      }
      if (userMessage && runConversationId) {
        onTurnAccepted?.();
        return { conversationId: runConversationId, message: userMessage };
      }
      return runConversationId;
    },
    onContextSummary: (summary, summarizedCount, usage) => {
      if (!isActiveRun()) {
        return;
      }

      recordTurnEvent({
        event: "voice-pipeline-context-summary-updated",
        payload: {
          summarizedCount,
          summaryLength: summary.trim().length,
          totalTokens: usage?.totalTokens ?? null,
        },
      });
      updateConversationContextSummary(
        summary,
        summarizedCount,
        usage,
        model,
        provider,
      );
    },
    onWebSearchStart: () => {
      if (!isActiveRun()) {
        return;
      }

      recordTurnEvent({
        event: "voice-pipeline-web-search-start",
      });
      latency.finishLatencyProgress("thinking-briefly");
      latency.startLatencyProgress("searching", {
        phase: "web-search",
        provider: webSearchProvider ?? null,
        webSearchMode,
      });
      setPipelinePhase("searching");
    },
    onWebSearchComplete: () => {
      if (!isActiveRun()) {
        return;
      }

      recordTurnEvent({
        event: "voice-pipeline-web-search-complete",
      });
      latency.finishLatencyProgress("searching");
    },
    onWebSearchFallback: (error) => {
      if (!isActiveRun()) {
        return;
      }

      const notice: MessagePipelineNotice = {
        stage: "web-search",
        level: "warning",
        message: t("webSearchFallback"),
        detail: getUnexpectedIssueDetail(error, t("webSearchFallback")),
      };
      recordTurnEvent({
        event: "voice-pipeline-web-search-fallback",
        level: "warn",
        payload: { error },
      });
      messageState.queueAssistantNotice(notice);
    },
    onLlmStart: handleLlmStarted,
    onSpeechTransfer: (stage, provider) => {
      if (isActiveRun()) onSpeechTransfer?.(stage, provider);
    },
    onCouncilProgress: (progress) => {
      if (!isActiveRun()) {
        return;
      }

      recordTurnEvent({
        event: "voice-pipeline-council-progress",
        payload:
          progress.stage === "round"
            ? {
                activeModeId: progress.activeModeId,
                activeModel: progress.activeModel,
                activeProvider: progress.activeProvider,
                completedModels: progress.completedModels,
                currentRound: progress.currentRound,
                failedModels: progress.failedModels,
                respondedModels: progress.respondedModels,
                roundKind: progress.roundKind,
                stage: progress.stage,
                totalModels: progress.totalModels,
                totalRounds: progress.totalRounds,
              }
            : {
                completedRounds: progress.completedRounds,
                modeId: progress.modeId,
                model: progress.model,
                provider: progress.provider,
                stage: progress.stage,
                totalRounds: progress.totalRounds,
              },
      });
      setCouncilProgress(progress);
    },
    onUlraModeComplete: ({ outcome }) => {
      if (!isActiveRun()) {
        return;
      }

      latency.updateUlraLatencyOutcome(outcome);
    },
    onChunk: (text) => {
      if (!isActiveRun()) {
        return;
      }

      handleLlmStarted();
      recordTurnEvent({
        event: "voice-pipeline-stream-chunk",
        payload: {
          chunkLength: text.length,
        },
      });
      setPipelinePhase(playbackStartedRef.current ? "speaking" : "thinking");
      streaming.queueStreamingRender(text, streamingRenderRunId);
    },
    onResponseDone: (fullText, usage, metadata) => {
      if (!isActiveRun()) {
        return;
      }

      const actualProvider =
        metadata?.turnReceipt?.actualRoute.provider ?? provider;
      const actualModel =
        metadata?.turnReceipt?.actualRoute.model ??
        metadata?.modelFailover?.actualModel ??
        metadata?.router?.actualModel ??
        model;
      state.replyCompleted = true;
      handleLlmStarted();
      recordTurnEvent({
        event: "voice-pipeline-response-done",
        payload: {
          actualModel,
          attempts:
            metadata?.modelFailover?.attempts ??
            metadata?.router?.attempts ??
            1,
          latencySampleAttribution: "requested-route",
          requestedModel: model,
          textLength: fullText.trim().length,
          totalTokens: usage?.totalTokens ?? null,
          usedFallback: actualProvider !== provider || actualModel !== model,
        },
      });
      latency.finishLatencyProgress("thinking");
      if (!spokenRepliesEnabled || state.speechSkipped) {
        latency.finishLatencyProgress("turn");
      } else if (!playbackStartedRef.current) {
        startSynthesisLatency();
      }
      streaming.cancelStreamingRender(streamingRenderRunId);
      setStreamingText("");
      setPipelinePhase(
        playbackStartedRef.current
          ? "speaking"
          : spokenRepliesEnabled && !state.speechSkipped
            ? "synthesizing"
            : "thinking",
      );
      lastCompletedReplyRef.current = fullText;
      const assistantMessage = addMessage({
        role: "assistant",
        content: fullText,
        model: actualModel,
        provider: actualProvider,
        usage,
        metadata: messageState.consumeAssistantMetadata(metadata),
      });
      messageState.lastAssistantMessageIdRef.current =
        assistantMessage?.id ?? null;
      return assistantMessage;
    },
    onAudioReady: (audioData, diagnostics, chunk) => {
      if (!isActiveRun()) {
        return;
      }

      recordTurnEvent({
        event: "voice-pipeline-audio-ready",
        payload: {
          requestId: diagnostics?.requestId ?? null,
          uri: audioData,
        },
      });
      producedAudioRef.current = true;
      const actualMode =
        diagnostics?.mode === "kokoro" ||
        diagnostics?.mode === "local" ||
        diagnostics?.mode === "provider"
          ? diagnostics.mode
          : ttsMode === "kokoro" || ttsMode === "local"
            ? ttsMode
            : "provider";
      messageState.updateAssistantTurnReceipt((receipt) => ({
        ...receipt,
        speechOutput: {
          ...receipt.speechOutput,
          actualMode,
          provider: actualMode === "provider" ? ttsProvider : null,
          model:
            actualMode === "provider"
              ? selectedTtsModel
              : actualMode === "local"
                ? (localTtsModelId ?? undefined)
                : undefined,
          voice: diagnostics?.voice ?? selectedTtsVoice,
        },
      }));
      if (!playbackStartedRef.current) {
        setPipelinePhase("synthesizing");
      }
      player.enqueueAudio(
        audioData,
        diagnostics,
        handleFirstPlaybackStartedForRun,
        chunk,
      );
    },
    onAudioPauseReady: (audioData) => {
      if (!isActiveRun()) {
        return;
      }

      player.enqueueAudio(audioData);
    },
    onSpeechTextReady: (text, voice, diagnostics, startsParagraph) => {
      if (!isActiveRun()) {
        return;
      }

      recordTurnEvent({
        event: "voice-pipeline-speech-text-ready",
        payload: {
          requestId: diagnostics?.requestId ?? null,
          textLength: text.trim().length,
        },
      });
      producedAudioRef.current = true;
      messageState.updateAssistantTurnReceipt((receipt) => ({
        ...receipt,
        speechOutput: {
          ...receipt.speechOutput,
          actualMode: "native",
        },
      }));
      if (!playbackStartedRef.current) {
        setPipelinePhase("synthesizing");
      }
      player.speakText(text, {
        voice,
        ...(diagnostics?.language && diagnostics.language !== "app"
          ? {
              language: getSpeechLanguageDefinition(diagnostics.language)
                .nativeLocale,
            }
          : {}),
        diagnostics,
        onPlaybackStarted: handleFirstPlaybackStartedForRun,
        startsParagraph,
      });
    },
    onSpeechPauseReady: (durationMs) => {
      if (!isActiveRun()) {
        return;
      }

      player.enqueueSpeechPause(durationMs);
    },
    onTtsFallback: (error, route) => {
      if (!isActiveRun()) {
        return;
      }

      const noticeMessage = t("providerVoiceFallback");
      const notice: MessagePipelineNotice = {
        stage: "tts",
        level: "warning",
        message: noticeMessage,
        detail: getUnexpectedIssueDetail(error, noticeMessage),
      };
      recordTurnEvent({
        event: "voice-pipeline-tts-fallback",
        level: "warn",
        payload: {
          fallbackRoute: route,
          latencySampleAttribution: "requested-route",
          error,
          requestedRoute: ttsMode,
        },
      });
      if (!messageState.recordTtsFallbackNotice(notice)) {
        return;
      }

      messageState.updateAssistantTurnReceipt((receipt) => ({
        ...receipt,
        speechOutput: {
          ...receipt.speechOutput,
          actualMode: route,
          provider: route === "provider" ? ttsProvider : null,
          model: route === "provider" ? selectedTtsModel : undefined,
          voice: route === "provider" ? selectedTtsVoice : undefined,
          fellBack: true,
          fallbackReason: notice.detail ?? notice.message,
        },
      }));
    },
    onError,
  };

  return {
    callbacks,
    finishTurnReceipt: () => {
      messageState.updateAssistantTurnReceipt((receipt) => ({
        ...receipt,
        timing: {
          ...receipt.timing,
          totalMs: Date.now() - turnStartedAtMs,
        },
      }));
    },
    startLatencyTracking,
  };
}
