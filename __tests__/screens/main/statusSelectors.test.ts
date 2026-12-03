import { translate } from "../../../src/i18n";
import { captionFor, getStatusDisplayData } from "../../../src/screens/main/statusSelectors";

describe("home activity captions", () => {
  type ActivityInput = Parameters<typeof captionFor>[0];
  const states: {
    phase: ActivityInput["phase"];
    details?: Partial<Pick<ActivityInput, "paused" | "streaming" | "speechTransfer">>;
    actor?: ActivityInput["replyProvider"];
    busy: boolean;
    de: string;
    en: string;
  }[] = [
    { phase: "idle", busy: false, de: "Bereit", en: "Ready" },
    { phase: "recording", busy: true, de: "Hört zu", en: "Listens" },
    { phase: "transcribing", actor: "elevenlabs", busy: true, de: "Transkribiert", en: "Transcribes" },
    { phase: "searching", actor: "gemini", busy: true, de: "Sucht im Web", en: "Searches the web" },
    { phase: "thinking-briefly", actor: "anthropic", busy: true, de: "Denkt nach", en: "Thinks" },
    { phase: "thinking", actor: "anthropic", busy: true, de: "Denkt nach", en: "Thinks" },
    { phase: "thinking", details: { streaming: true }, actor: "anthropic", busy: true, de: "Antwortet", en: "Responds" },
    { phase: "synthesizing", actor: "openai", busy: true, de: "Vertont", en: "Voices the reply" },
    { phase: "synthesizing", details: { speechTransfer: { stage: "sending-text", provider: "gemini" } },
      actor: "gemini", busy: true, de: "Vertont", en: "Voices the reply" },
    { phase: "synthesizing", details: { speechTransfer: { stage: "receiving-audio", provider: "gemini" } },
      actor: "gemini", busy: true, de: "Vertont", en: "Voices the reply" },
    { phase: "speaking", busy: true, de: "Spricht", en: "Speaks" },
    { phase: "speaking", details: { paused: true }, busy: false, de: "Pausiert", en: "Paused" },
  ];

  it.each(states)('attributes "$en" to the active route in both languages', (state) => {
    for (const language of ["de", "en"] as const) {
      const activity = captionFor({
        phase: state.phase,
        paused: false,
        streaming: false,
        speechInputProvider: "elevenlabs",
        replyProvider: "anthropic",
        searchProvider: "gemini",
        speechOutputProvider: "openai",
        ...state.details,
        t: (key) => translate(language, key),
      });
      expect(activity.label).toBe(state[language]);
      expect(activity.provider).toBe(state.actor);
      expect(activity.busy).toBe(state.busy);
    }
  });
});

describe("statusSelectors", () => {
  it("builds idle state labels from message count and input mode", () => {
    const status = getStatusDisplayData({
      inputMode: "push-to-talk",
      messageCount: 3,
      pipelinePhase: "idle",
      providerLabel: "OpenAI",
      t: (key, params) =>
        ({
          freshSession: "Fresh session",
          holdToSpeak: "Hold to speak",
          idle: "Idle",
          messageCount: `${params?.count} messages`,
        })[key] ?? key,
      ttsProviderLabel: "OpenAI",
      visualPhase: "idle",
    });

    expect(status).toEqual({
      actionLabel: "Hold to speak",
      messageCountLabel: "3 messages",
      statusDetail: "3 messages",
      statusTitle: "Idle",
    });
  });

  it("uses tap-to-speak wording for toggle mode", () => {
    const status = getStatusDisplayData({
      inputMode: "toggle-to-talk",
      messageCount: 0,
      pipelinePhase: "idle",
      providerLabel: "OpenAI",
      t: (key) =>
        ({
          freshSession: "Fresh session",
          tapToSpeak: "Tap to speak",
          idle: "Idle",
        })[key] ?? key,
      ttsProviderLabel: "OpenAI",
      visualPhase: "idle",
    });

    expect(status.actionLabel).toBe("Tap to speak");
  });

  it("tells toggle-mode users to tap again while recording", () => {
    const status = getStatusDisplayData({
      inputMode: "toggle-to-talk",
      messageCount: 0,
      pipelinePhase: "idle",
      providerLabel: "OpenAI",
      t: (key) =>
        ({
          listening: "Listening",
          listeningToYourVoice: "Listening to your voice",
          tapAgainToSend: "Tap again to send",
        })[key] ?? key,
      ttsProviderLabel: "OpenAI",
      visualPhase: "recording",
    });

    expect(status.actionLabel).toBe("Tap again to send");
    expect(status.statusDetail).toBe("Listening to your voice");
  });

  it("tells push-to-talk users to keep pressing while recording", () => {
    const status = getStatusDisplayData({
      inputMode: "push-to-talk",
      messageCount: 0,
      pipelinePhase: "idle",
      providerLabel: "OpenAI",
      t: (key) =>
        ({
          keepPressing: "Keep pressing",
          listening: "Listening",
          listeningToYourVoice: "Listening to your voice",
        })[key] ?? key,
      ttsProviderLabel: "OpenAI",
      visualPhase: "recording",
    });

    expect(status.actionLabel).toBe("Keep pressing");
  });

  it("uses the same simple pause and send actions in tap-to-talk", () => {
    const t = (key: string) =>
      ({
        pause: "Pause",
        tapAgainToSend: "Tap again to send",
      })[key] ?? key;

    expect(
      getStatusDisplayData({
        inputMode: "toggle-to-talk",
        messageCount: 0,
        pipelinePhase: "speaking",
        providerLabel: "OpenAI",
        t,
        ttsProviderLabel: "OpenAI",
        visualPhase: "speaking",
      }).actionLabel,
    ).toBe("Pause");

    expect(
      getStatusDisplayData({
        inputMode: "toggle-to-talk",
        messageCount: 0,
        pipelinePhase: "idle",
        providerLabel: "OpenAI",
        t,
        ttsProviderLabel: "OpenAI",
        visualPhase: "recording",
      }).actionLabel,
    ).toBe("Tap again to send");
  });

  it("distinguishes request preparation from provider thinking", () => {
    const status = getStatusDisplayData({
      inputMode: "toggle-to-talk",
      messageCount: 1,
      pipelinePhase: "thinking-briefly",
      providerLabel: "xAI",
      t: (key) =>
        ({
          thinking: "Thinking",
          stop: "Stop",
          preparingRequest: "Preparing your request",
          messageCount: "1 message",
        })[key] ?? key,
      ttsProviderLabel: "xAI",
      visualPhase: "thinking-briefly",
    });

    expect(status.actionLabel).toBe("Stop");
    expect(status.statusTitle).toBe("Thinking");
    expect(status.statusDetail).toBe("Preparing your request");
  });
});
