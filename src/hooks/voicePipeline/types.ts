import type {
  WebSearchMode,
  WebSearchProvider,
  WebSearchProviderSettings,
} from "../../constants/webSearch";
import type { SpeechTransferStage } from "../../services/voicePipeline/types";
import type { TranslationKey } from "../../i18n";
import type {
  AppLanguage,
  AssistantResponseLength,
  AssistantResponseTone,
  Conversation,
  ConversationSettings,
  KokoroVoiceSelections,
  Message,
  MessageImageAttachment,
  Provider,
  ReplyPlayback,
  SttBackendMode,
  SttLanguage,
  TtsBackendMode,
  TtsFallbackRoute,
  TtsListenLanguage,
  ToastTone,
  UsageEstimate,
  VoicePhaseProgress,
} from "../../types";
import type { useAudioPlayer } from "../useAudioPlayer";
import type {
  CouncilProgress,
  UlraModeConfig,
} from "../../services/ulraMode";
import type {
  LocalSttModelId,
  LocalTtsModelId,
} from "../../constants/localModels";

export type PipelinePhase =
  | "idle"
  | "transcribing"
  | "thinking-briefly"
  | "searching"
  | "thinking"
  | "synthesizing"
  | "speaking";

export type ReplayPhase = "idle" | "preparing" | "speaking";

export type CaptureTranscriptionRoute = Pick<
  UseVoicePipelineParams,
  "sttMode" | "sttLanguage" | "sttProvider" | "selectedSttModel" | "localSttModelId"
>;

export interface VoiceCaptureRequest {
  onTurnAccepted?: () => void;
  captureRoute?: CaptureTranscriptionRoute;
  attachments?: MessageImageAttachment[];
  audioUri?: string;
  conversationOverride?: Conversation;
  existingUserMessageId?: string;
  messagesOverride?: Message[];
  inputSource?: "voice" | "text";
  transcriptionOverride?: string;
  turnId?: string;
}

export type AudioPlayer = Pick<
  ReturnType<typeof useAudioPlayer>,
  | "enqueueAudio"
  | "enqueueSpeechPause"
  | "hasPendingPlaybackNow"
  | "isPlaying"
  | "resetCancellation"
  | "speakText"
  | "stopPlayback"
  | "waitForDrain"
> & {
  /** Present on the production player; optional for focused controller fakes. */
  sealPlaybackReel?: () => void;
};

export interface UseVoicePipelineParams {
  activeConversation: Conversation | null;
  autoNameConversations?: boolean;
  lockedConversationIds?: string[];
  pastConversationKnowledgeEnabled?: boolean;
  addMessage: (msg: Omit<Message, "id" | "timestamp">) => Message | null;
  createConversation: (
    firstMessage: string,
    initialModel?: string | null,
    initialProvider?: Provider | null,
    initialSettings?: ConversationSettings,
  ) => string;
  initialConversationSettings?: ConversationSettings;
  onPromptSubmitted?: (conversationId: string, prompt: Message) => void;
  updateMessage: (
    messageId: string,
    updater: (message: Message) => Message,
  ) => Message | null;
  updateConversationContextSummary: (
    summary: string,
    summarizedCount: number,
    usage?: UsageEstimate,
    usageModel?: string | null,
    usageProvider?: Provider | null,
  ) => void;
  player: AudioPlayer;
  provider: Provider;
  providerApiKey: string;
  model: string;
  modelEffort?: string;
  sttMode: SttBackendMode;
  sttLanguage: SttLanguage;
  sttProvider: Provider | null;
  sttApiKey: string;
  getSttApiKeyForProvider?: (provider: Provider) => string;
  selectedSttModel: string;
  localSttModelId?: LocalSttModelId | null;
  ttsMode: TtsBackendMode;
  ttsProvider: Provider | null;
  ttsApiKey: string;
  selectedTtsModel: string;
  localTtsModelId?: LocalTtsModelId | null;
  selectedTtsVoice: string;
  kokoroVoices: KokoroVoiceSelections;
  ttsFallbackRoutes: TtsFallbackRoute[];
  ttsInstructions?: string;
  ttsListenLanguages: TtsListenLanguage[];
  replyPlayback: ReplyPlayback;
  spokenRepliesEnabled: boolean;
  assistantInstructions: string;
  responseLength: AssistantResponseLength;
  responseTone: AssistantResponseTone;
  language: AppLanguage;
  webSearchMode?: WebSearchMode;
  webSearchProvider?: WebSearchProvider | null;
  webSearchApiKey?: string;
  webSearchOptions?: WebSearchProviderSettings;
  ulraMode?: UlraModeConfig;
  isRecording: boolean;
  showToast: (
    message: string,
    onRetry?: () => void,
    tone?: ToastTone,
    onDismiss?: () => void,
  ) => void;
  t: (
    key: TranslationKey,
    params?: Record<string, string | number | undefined>,
  ) => string;
  onAttachmentsAccepted?: (attachmentIds: string[]) => void;
}

export interface SpeechTransfer {
  stage: SpeechTransferStage | null;
  provider: Provider | null;
}

export interface UseVoicePipelineResult {
  speechTransfer: SpeechTransfer | null;
  councilProgress: CouncilProgress | null;
  pipelinePhase: PipelinePhase;
  setPipelinePhase: (phase: PipelinePhase) => void;
  streamingText: string;
  setStreamingText: (text: string) => void;
  phaseProgress: VoicePhaseProgress | null;
  completedReplyVersion: number;
  abortRef: React.MutableRefObject<AbortController | null>;
  lastCompletedReplyRef: React.MutableRefObject<string>;
  replayPhase: ReplayPhase;
  activeReplayMessageId: string | null;
  playReplyText: (text: string, messageId?: string) => Promise<void>;
  handleRepeatLastReply: (
    textOverride?: string,
    messageId?: string,
  ) => Promise<void>;
  stopReplay: () => Promise<void>;
  handleVoiceCaptureDone: (params: VoiceCaptureRequest) => Promise<void>;
}
