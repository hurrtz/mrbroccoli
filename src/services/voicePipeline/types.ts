import type {
  WebSearchMode,
  WebSearchProvider,
  WebSearchProviderSettings,
} from "../../constants/webSearch";
import type {
  AppLanguage,
  AssistantResponseLength,
  AssistantResponseTone,
  KokoroVoiceSelections,
  Message,
  MessageImageAttachment,
  MessageMetadata,
  Provider,
  ReplyPlayback,
  SttBackendMode,
  SttLanguage,
  TtsBackendMode,
  TtsFallbackRoute,
  TtsListenLanguage,
  UsageEstimate,
} from "../../types";
import type { SpeechDiagnosticsContext } from "../speech/diagnostics";
import type { CouncilProgress, UlraModeConfig } from "../ulraMode";
import type {
  LocalSttModelId,
  LocalTtsModelId,
} from "../../constants/localModels";

export type SpeechTransferStage = "sending-text" | "receiving-audio";

export interface PipelineCallbacks {
  onSharingCancelled?: () => void;
  onSpeechSkipped?: () => void;
  /** An explicit provider (or null for local speech) identifies route preparation before transfer. */
  onSpeechTransfer?: (stage: SpeechTransferStage | null, provider?: Provider | null) => void;
  onTranscription: (
    text: string,
  ) => { conversationId: string; message: Message } | string | null | void;
  onContextSummary?: (
    summary: string,
    summarizedMessageCount: number,
    usage?: UsageEstimate,
  ) => void | Promise<void>;
  onWebSearchStart?: () => void;
  onWebSearchComplete?: () => void;
  onWebSearchFallback?: (error: Error) => void;
  onLlmStart?: () => void;
  onCouncilProgress?: (progress: CouncilProgress) => void;
  onUlraModeComplete?: (summary: {
    failedCalls: number;
    outcome: "degraded" | "full" | "retired";
    retiredParticipants: number;
    successfulCalls: number;
  }) => void;
  onChunk: (text: string) => void;
  onResponseDone: (
    fullText: string,
    usage?: UsageEstimate,
    metadata?: MessageMetadata,
  ) => Message | null | void | Promise<Message | null | void>;
  onAudioReady: (
    audioUri: string,
    diagnostics?: SpeechDiagnosticsContext,
    /** What this clip says and whether it opens a paragraph, so playback can
        move between paragraphs and size their share of the reading arc. */
    chunk?: { text: string; startsParagraph: boolean },
  ) => void;
  onAudioPauseReady?: (audioUri: string) => void;
  onSpeechTextReady: (
    text: string,
    voice?: string,
    diagnostics?: SpeechDiagnosticsContext,
    startsParagraph?: boolean,
  ) => void;
  onSpeechPauseReady?: (durationMs: number) => void;
  onTtsFallback?: (error: Error, route: TtsFallbackRoute) => void;
  onError: (error: Error) => void | Promise<void>;
}

export interface RunVoicePipelineParams {
  turnId: string;
  turnStartedAtMs?: number;
  audioUri?: string;
  inputSource?: "voice" | "text";
  transcriptionOverride?: string;
  attachments?: MessageImageAttachment[];
  messages: Message[];
  model: string;
  modelEffort?: string;
  provider: Provider;
  providerApiKey: string;
  sttMode: SttBackendMode;
  sttLanguage: SttLanguage;
  sttProvider?: Provider | null;
  sttApiKey?: string;
  sttModel?: string;
  localSttModelId?: LocalSttModelId | null;
  ttsMode: TtsBackendMode;
  ttsProvider?: Provider | null;
  ttsApiKey?: string;
  ttsModel?: string;
  localTtsModelId?: LocalTtsModelId | null;
  ttsVoice: string;
  kokoroVoices?: KokoroVoiceSelections;
  ttsFallbackRoutes?: TtsFallbackRoute[];
  ttsInstructions?: string;
  ttsListenLanguages?: TtsListenLanguage[];
  replyPlayback: ReplyPlayback;
  spokenRepliesEnabled?: boolean;
  contextSummary?: string;
  summarizedMessageCount?: number;
  currentConversationId?: string | null;
  autoTitleEligible?: boolean;
  conversationKnowledgeExcludedIds?: string[];
  pastConversationKnowledgeEnabled?: boolean;
  assistantInstructions: string;
  responseLength: AssistantResponseLength;
  responseTone: AssistantResponseTone;
  language: AppLanguage;
  webSearchMode?: WebSearchMode;
  webSearchProvider?: WebSearchProvider | null;
  webSearchApiKey?: string;
  webSearchOptions?: WebSearchProviderSettings;
  ulraMode?: UlraModeConfig;
  callbacks: PipelineCallbacks;
  abortSignal?: AbortSignal;
}
