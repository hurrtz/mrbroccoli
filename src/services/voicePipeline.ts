import type { Message, Provider, UsageEstimate } from "../types";
import { translate } from "../i18n";
import {
  recordDebugLogEvent,
  registerDebugTurnSignal,
} from "./debugLogCapture";
import {
  getUlraModeFailureParticipants,
  runUlraModeDeliberation,
} from "./ulraMode";
import { getProviderCircuitState } from "./providerResilience";
import { cleanupCapturedAudio } from "./voicePipeline/cleanup";
import { resolveContextualMessages } from "./voicePipeline/context";
import { getDeliveryProfile } from "./tts/delivery";
import { runPipelineResponse } from "./voicePipeline/response";
import { createVoicePipelineTtsQueue } from "./voicePipeline/ttsQueue";
import { resolvePipelineTranscription } from "./voicePipeline/transcription";
import type { RunVoicePipelineParams } from "./voicePipeline/types";
import { resolvePipelineWebSearch } from "./voicePipeline/webSearch";
import { createTurnReceipt } from "./turnReceipt";
import { retrieveConversationKnowledge } from "./conversationKnowledge";
import { recordAiSharingMessages } from "./aiSharing";
import {
  authorizeTurn,
  getPermittedTurnHistory,
  prepareSharedContext,
} from "./voicePipeline/sharing";
import { normalizeFallbackRoutes } from "./voicePipeline/ttsQueue/config";

export async function runVoicePipeline(
  params: RunVoicePipelineParams,
): Promise<string | null> {
  const {
    turnId,
    turnStartedAtMs = Date.now(),
    audioUri,
    transcriptionOverride,
    inputSource = transcriptionOverride ? "text" : "voice",
    attachments,
    model,
    provider,
    providerApiKey,
    sttMode,
    sttLanguage,
    sttProvider,
    sttApiKey,
    sttModel,
    localSttModelId,
    ttsMode,
    ttsProvider,
    ttsApiKey,
    ttsModel,
    localTtsModelId,
    ttsVoice,
    kokoroVoices,
    ttsFallbackRoutes,
    ttsInstructions,
    ttsListenLanguages,
    replyPlayback,
    spokenRepliesEnabled = true,
    currentConversationId,
    conversationKnowledgeExcludedIds,
    pastConversationKnowledgeEnabled = false,
    assistantInstructions,
    responseLength,
    responseTone,
    modelEffort,
    language,
    webSearchMode,
    webSearchProvider,
    webSearchApiKey,
    webSearchOptions,
    ulraMode,
    callbacks,
  } = params;
  let abortSignal = params.abortSignal;
  let stopWatchingSharing: (() => void) | undefined;

  const recordTurnEvent = (event: Parameters<typeof recordDebugLogEvent>[0]) =>
    recordDebugLogEvent({
      ...event,
      payload: { ...event.payload, turnId },
    });

  let transcription: string | null = null;
  let retainCapturedAudio = false;
  let terminalRecorded = false;
  const recordRunTerminal = (
    status: "aborted" | "complete" | "failed",
    payload: Record<string, unknown> = {},
  ) => {
    if (terminalRecorded) return;
    terminalRecorded = true;
    recordTurnEvent({
      event:
        status === "complete"
          ? "voice-pipeline-run-complete"
          : status === "aborted"
            ? "voice-pipeline-aborted"
            : "voice-pipeline-run-failed",
      level: status === "failed" ? "error" : "info",
      payload,
    });
  };
  const effectiveWebSearchMode = webSearchMode ?? "off";
  const turnReceipt = createTurnReceipt({
    startedAtMs: turnStartedAtMs,
    inputSource,
    sttMode,
    sttProvider,
    sttModel,
    localSttModelId,
    provider,
    model,
    modelEffort,
    language,
    spokenRepliesEnabled,
    ttsMode,
    ttsProvider,
    ttsModel,
    localTtsModelId,
    ttsVoice,
    webSearchMode: effectiveWebSearchMode,
    webSearchProvider,
  });

  try {
    recordTurnEvent({
      event: "voice-pipeline-run-start",
      payload: {
        hasAudioUri: !!audioUri,
        hasTranscriptionOverride: !!transcriptionOverride,
        replyPlayback,
        sttMode,
        ttsMode,
      },
    });

    if (abortSignal?.aborted || (!transcriptionOverride?.trim() && !audioUri)) {
      recordRunTerminal(abortSignal?.aborted ? "aborted" : "failed", {
        reason: "no-input",
      });
      return null;
    }
    const sharing = await authorizeTurn(params);
    if (!sharing) {
      callbacks.onSharingCancelled?.();
      recordRunTerminal("aborted", { reason: "sharing" });
      return null;
    }
    const { authorization, recipients, guard, openRouterModels } = sharing;
    stopWatchingSharing = guard.close;
    abortSignal = guard.signal;
    registerDebugTurnSignal(abortSignal, turnId);
    const searchAllowed =
      webSearchProvider && authorization.allows(webSearchProvider, "search");
    const knowledgeAllowed =
      pastConversationKnowledgeEnabled &&
      recipients.every((recipient) =>
        authorization.allows(recipient, "knowledge"),
      );
    const speechAllowed =
      spokenRepliesEnabled &&
      (ttsMode !== "provider" ||
        !ttsProvider ||
        authorization.allows(ttsProvider, "speech") ||
        normalizeFallbackRoutes(ttsMode, ttsFallbackRoutes).length > 0);
    if (spokenRepliesEnabled && !speechAllowed) {
      callbacks.onSpeechSkipped?.();
      turnReceipt.speechOutput = {
        ...turnReceipt.speechOutput,
        enabled: false,
        actualMode: "off",
      };
    }
    if (abortSignal.aborted) {
      callbacks.onSharingCancelled?.();
      recordRunTerminal("aborted", { reason: "sharing" });
      return null;
    }

    const transcriptionStartedAtMs = Date.now();
    try {
      transcription = await resolvePipelineTranscription({
        abortSignal,
        audioUri,
        language,
        speechLanguage: sttLanguage,
        sttApiKey,
        sttMode,
        sttModel,
        sttProvider,
        localSttModelId,
        transcriptionOverride,
        onModelResolved: (actualModel) => {
          turnReceipt.input.model = actualModel;
        },
      });
    } catch (error) {
      retainCapturedAudio = Boolean(audioUri && !abortSignal?.aborted);
      throw error;
    } finally {
      if (!transcriptionOverride?.trim()) {
        turnReceipt.timing.transcriptionMs =
          Date.now() - transcriptionStartedAtMs;
      }
    }

    if (!transcription) {
      retainCapturedAudio = Boolean(audioUri && !abortSignal?.aborted);
      recordTurnEvent({
        event: "voice-pipeline-run-empty-transcription",
        level: "warn",
        payload: {
          retainedCapturedAudio: retainCapturedAudio,
        },
      });
      recordRunTerminal("failed", { reason: "empty-transcription" });
      return null;
    }
    if (abortSignal?.aborted) {
      recordTurnEvent({
        event: "voice-pipeline-run-aborted-after-transcription",
      });
      recordRunTerminal("aborted", { reason: "after-transcription" });
      return transcription;
    }

    const submitted = callbacks.onTranscription(transcription);
    const persisted =
      typeof submitted === "object" && submitted ? submitted : undefined;
    const effectiveCurrentConversationId =
      persisted?.conversationId ??
      (typeof submitted === "string" ? submitted : currentConversationId);
    const recordReceived = async (
      providers: readonly Provider[],
      models: readonly string[],
      reply?: Message | null | void,
    ) => {
      if (!effectiveCurrentConversationId || !providers.length) return;
      const received = [
        ...(persisted ? [persisted.message] : []),
        ...(reply ? [reply] : []),
      ];
      if (!received.length) return;
      try {
        await recordAiSharingMessages(
          effectiveCurrentConversationId,
          received,
          providers,
          models,
        );
      } catch {
        // The completed reply stays readable. Without its receipt the next
        // turn cannot automatically disclose this text as history.
        recordTurnEvent({
          event: "ai-sharing-receipt-write-failed",
          level: "warn",
        });
      }
    };
    if (abortSignal?.aborted) {
      recordTurnEvent({
        event: "voice-pipeline-run-aborted-after-onTranscription",
      });
      recordRunTerminal("aborted", { reason: "after-transcription-callback" });
      return transcription;
    }

    const contextStartedAtMs = Date.now();
    const sharedContext = await prepareSharedContext(
      params,
      effectiveCurrentConversationId,
      recipients,
      authorization,
      openRouterModels,
    );
    if (abortSignal.aborted) {
      recordRunTerminal("aborted", { reason: "sharing" });
      return transcription;
    }
    const contextResult = await resolveContextualMessages({
      abortSignal,
      callbacks: { ...callbacks, onContextSummary: sharedContext.saveSummary },
      contextSummary: sharedContext.summary,
      language,
      messages: sharedContext.history,
      model,
      provider,
      providerApiKey,
      summarizedMessageCount: sharedContext.covered,
    });
    turnReceipt.timing.contextMs = Date.now() - contextStartedAtMs;
    turnReceipt.context = contextResult.receipt;

    if (contextResult.aborted) {
      recordTurnEvent({
        event: "voice-pipeline-run-context-aborted",
      });
      recordRunTerminal("aborted", { reason: "context" });
      return transcription;
    }

    turnReceipt.context.pastKnowledgeRequested =
      pastConversationKnowledgeEnabled;
    const pastKnowledgeStartedAtMs = knowledgeAllowed ? Date.now() : null;
    const pastKnowledgeQuery = [
      transcription,
      ...contextResult.contextualMessages
        .slice(-4)
        .map((message) => message.content),
    ].join("\n\n");
    const pastKnowledgeResult = knowledgeAllowed
      ? await retrieveConversationKnowledge({
          currentConversationId: effectiveCurrentConversationId,
          excludedConversationIds: conversationKnowledgeExcludedIds,
          query: pastKnowledgeQuery,
        })
      : null;
    if (pastKnowledgeStartedAtMs !== null) {
      turnReceipt.timing.pastKnowledgeMs =
        Date.now() - pastKnowledgeStartedAtMs;
    }
    turnReceipt.context.pastKnowledgeUsed = Boolean(pastKnowledgeResult);
    turnReceipt.context.pastKnowledgeSourceCount =
      pastKnowledgeResult?.metadata.sources.length ?? 0;

    if (abortSignal?.aborted) {
      recordRunTerminal("aborted", { reason: "past-conversation-knowledge" });
      return transcription;
    }

    const webSearchResult = await resolvePipelineWebSearch({
      turnId,
      abortSignal,
      callbacks,
      conversationSummary:
        searchAllowed &&
        contextResult.effectiveSummary &&
        sharedContext.history.length &&
        getPermittedTurnHistory(
          effectiveCurrentConversationId,
          sharedContext.history,
          [webSearchProvider],
          authorization,
        ).length === sharedContext.history.length
          ? contextResult.effectiveSummary
          : undefined,
      language,
      messages: sharedContext.history,
      mode: effectiveWebSearchMode,
      sharingAllowed: Boolean(searchAllowed),
      provider: webSearchProvider,
      apiKey: webSearchApiKey,
      options: webSearchOptions,
      transcription,
      turnReceipt,
    });

    if (webSearchResult.aborted) {
      recordRunTerminal("aborted", { reason: "web-search" });
      return transcription;
    }

    const allMessages: Message[] = [
      ...contextResult.contextualMessages,
      {
        id: "pending",
        role: "user",
        content: transcription,
        attachments,
        model: null,
        provider: null,
        timestamp: new Date().toISOString(),
      },
    ];
    const modelStartedAtMs = Date.now();
    let additionalUsage: UsageEstimate | undefined;
    let responseMetadata = {
      ...webSearchResult.responseMetadata,
      ...(pastKnowledgeResult
        ? { conversationKnowledge: pastKnowledgeResult.metadata }
        : {}),
    };
    let synthesisContext: string | undefined;
    let synthesisModel = model;
    let synthesisModelEffort = modelEffort;
    let synthesisProvider = provider;
    let synthesisProviderApiKey = providerApiKey;

    if (ulraMode) {
      callbacks.onLlmStart?.();
      const deliberation = await runUlraModeDeliberation({
        abortSignal,
        assistantInstructions,
        config: ulraMode,
        conversationSummary: contextResult.effectiveSummary || undefined,
        pastConversationKnowledge: pastKnowledgeResult?.context,
        language,
        messages: allMessages,
        onProgress: callbacks.onCouncilProgress,
        webSearchContext: webSearchResult.context,
      });

      if (abortSignal?.aborted) {
        recordTurnEvent({
          event: "voice-pipeline-ulra-mode-aborted",
        });
        recordRunTerminal("aborted", { reason: "ulra-mode" });
        return transcription;
      }

      await recordReceived(
        [...new Set(deliberation.entries.map((entry) => entry.provider))],
        deliberation.entries
          .filter((entry) => entry.provider === "openrouter")
          .map((entry) => entry.model),
      );
      if (abortSignal.aborted) {
        recordRunTerminal("aborted", { reason: "sharing" });
        return transcription;
      }
      additionalUsage = deliberation.estimatedUsage;
      synthesisContext = deliberation.synthesisPrompt;
      if (getProviderCircuitState(provider, "llm")) {
        const successfulModeIds = new Set(
          deliberation.entries.map(({ modeId }) => modeId),
        );
        const fallbackRoute = ulraMode.routes.find(
          (route) =>
            successfulModeIds.has(route.modeId) &&
            !getProviderCircuitState(route.provider, "llm"),
        );

        if (fallbackRoute) {
          synthesisModel = fallbackRoute.model;
          synthesisModelEffort = fallbackRoute.modelEffort;
          synthesisProvider = fallbackRoute.provider;
          synthesisProviderApiKey = fallbackRoute.apiKey;
          recordTurnEvent({
            event: "ulra-mode-synthesis-route-fallback",
            level: "warn",
            payload: {
              fallbackModel: synthesisModel,
              fallbackProvider: synthesisProvider,
              requestedModel: model,
              requestedProvider: provider,
            },
          });
        }
      }
      callbacks.onCouncilProgress?.({
        completedRounds:
          deliberation.entries.reduce(
            (highest, entry) => Math.max(highest, entry.round),
            0,
          ) + 1,
        modeId:
          ulraMode.routes.find(
            (route) =>
              route.provider === synthesisProvider &&
              route.model === synthesisModel,
          )?.modeId ??
          ulraMode.routes[0]?.modeId ??
          "synthesis",
        model: synthesisModel,
        provider: synthesisProvider,
        stage: "synthesis",
        totalRounds: ulraMode.rounds + 1,
      });
      const retiredParticipants = deliberation.retiredParticipants ?? 0;
      callbacks.onUlraModeComplete?.({
        failedCalls: deliberation.failures.length,
        outcome:
          retiredParticipants > 0
            ? "retired"
            : deliberation.failures.length > 0
              ? "degraded"
              : "full",
        retiredParticipants,
        successfulCalls: deliberation.entries.length,
      });
      const partialFailureNotice =
        deliberation.failures.length > 0
          ? {
              stage: "ulra" as const,
              level: "warning" as const,
              message: translate(language, "ulraModePartialFailureNotice", {
                failed: deliberation.failures.length,
                succeeded: deliberation.entries.length,
              }),
              detail: getUlraModeFailureParticipants(
                deliberation.failures,
              ).join(", "),
            }
          : null;

      responseMetadata = {
        ...responseMetadata,
        notices: [
          ...(responseMetadata.notices ?? []),
          ...(partialFailureNotice ? [partialFailureNotice] : []),
        ],
        ulraMode: {
          convergenceReached: deliberation.convergenceReached,
          contributions: deliberation.entries.map(
            ({
              modeId,
              model: entryModel,
              participant,
              provider: entryProvider,
              reviewVerdict,
              round,
              usage,
            }) => ({
              modeId,
              model: entryModel,
              participant,
              provider: entryProvider,
              ...(reviewVerdict ? { reviewVerdict } : {}),
              round,
              usage,
            }),
          ),
          estimatedIntermediateTokens: deliberation.estimatedUsage.totalTokens,
          failedCalls: deliberation.failures.length,
          failures: deliberation.failures.map(
            ({
              modeId,
              model: failedModel,
              participant,
              provider: failedProvider,
              failureKind,
              round,
            }) => ({
              modeId,
              model: failedModel,
              ...(failureKind ? { failureKind } : {}),
              participant,
              provider: failedProvider,
              round,
            }),
          ),
          retiredParticipants,
          roundsCompleted: deliberation.roundsCompleted,
          roundsRequested: ulraMode.rounds,
          successfulCalls: deliberation.entries.length,
          synthesisContract:
            deliberation.synthesisContract ?? "evidence-ledger-v1",
          synthesisContributions:
            deliberation.synthesisContributions ?? deliberation.entries.length,
          synthesisEstimatedTokens:
            deliberation.synthesisEstimatedTokens ??
            deliberation.estimatedUsage.totalTokens,
          synthesisOmittedContributions:
            deliberation.synthesisOmittedContributions ?? 0,
        },
      };
    }

    const deliveryProfile =
      speechAllowed && ttsMode === "provider" && ttsProvider && authorization.allows(ttsProvider, "speech")
        ? getDeliveryProfile(ttsProvider, ttsModel)
        : undefined;
    const ttsQueue = createVoicePipelineTtsQueue({
      deliveryProfile,
      turnId,
      abortSignal,
      callbacks,
      language,
      replyPlayback,
      spokenRepliesEnabled: speechAllowed,
      speechAuthorization: ttsMode === "provider" ? authorization : undefined,
      ttsApiKey,
      kokoroVoices,
      ttsFallbackRoutes,
      ttsListenLanguages,
      ttsMode,
      ttsModel,
      localTtsModelId,
      ttsProvider,
      ttsVoice,
      ttsInstructions,
    });

    const llmCompleted = await runPipelineResponse({
      turnId,
      abortSignal,
      additionalUsage,
      assistantInstructions,
      callbacks: {
        ...callbacks,
        onResponseDone: async (text, usage, metadata) => {
          const reply = await callbacks.onResponseDone(text, usage, metadata);
          await recordReceived([synthesisProvider], [synthesisModel], reply);
        },
      },
      conversationSummary: contextResult.effectiveSummary || undefined,
      pastConversationKnowledge: pastKnowledgeResult?.context,
      language,
      llmAlreadyStarted: Boolean(ulraMode),
      messages: allMessages,
      model: synthesisModel,
      modelStartedAtMs,
      modelEffort: synthesisModelEffort,
      provider: synthesisProvider,
      providerApiKey: synthesisProviderApiKey,
      responseLength,
      responseMetadata,
      responseTone,
      replyPlayback,
      spokenRepliesEnabled: speechAllowed,
      synthesisContext,
      ttsQueue,
      turnReceipt,
      turnStartedAtMs,
      webSearchContext: webSearchResult.context,
    });
    if (!llmCompleted) {
      recordTurnEvent({
        event: abortSignal?.aborted
          ? "voice-pipeline-llm-cancelled"
          : "voice-pipeline-llm-failed",
        payload: {
          model: synthesisModel,
          provider: synthesisProvider,
        },
      });
      recordRunTerminal(abortSignal?.aborted ? "aborted" : "failed", {
        model: synthesisModel,
        provider: synthesisProvider,
        reason: "llm",
      });
      return transcription;
    }
    recordTurnEvent({
      event: "voice-pipeline-llm-complete",
      payload: {
        model: synthesisModel,
        provider: synthesisProvider,
      },
    });
    recordRunTerminal("complete", {
      textLength: transcription.trim().length,
    });
    return transcription;
  } catch (error) {
    recordRunTerminal(abortSignal?.aborted ? "aborted" : "failed", {
      error,
      reason: abortSignal?.aborted ? "abort-signal" : "exception",
    });
    throw error;
  } finally {
    stopWatchingSharing?.();
    recordTurnEvent({
      event: "voice-pipeline-run-cleanup",
      payload: {
        hadAudioUri: !!audioUri,
        retainedCapturedAudio: retainCapturedAudio,
      },
    });
    if (!retainCapturedAudio) {
      await cleanupCapturedAudio(audioUri);
    }
  }
}
