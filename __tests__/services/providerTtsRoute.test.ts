import { resetProviderModelHealthForTests } from "../../src/services/providerResilience";
import { synthesizeProviderSpeech } from "../../src/services/tts/providerRoute";

global.fetch = jest.fn();

jest.mock("expo-file-system/legacy", () => ({
  cacheDirectory: "/tmp/",
  writeAsStringAsync: jest.fn(() => Promise.resolve()),
}));

class MockFileReader {
  public result: string | ArrayBuffer | null = null;
  public onloadend: (() => void) | null = null;
  public onerror: (() => void) | null = null;

  readAsDataURL() {
    this.result = "data:audio/wav;base64,ZmFrZQ==";
    this.onloadend?.();
  }
}

Object.defineProperty(global, "FileReader", {
  value: MockFileReader,
  writable: true,
});

describe("synthesizeProviderSpeech", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("reports sending and receiving in order before consuming a provider audio body", async () => {
    const stages: string[] = [];
    (fetch as jest.Mock).mockImplementationOnce(async () => {
      stages.push("headers");
      return {
        ok: true,
        blob: async () => {
          stages.push("body");
          return new Blob(["sample"]);
        },
      };
    });
    await synthesizeProviderSpeech({
      text: "Test",
      provider: "xai",
      voice: "eve",
      apiKey: "test",
      language: "en",
      onTransferStage: (stage) => stages.push(stage),
    });
    expect(stages).toEqual([
      "sending-text",
      "headers",
      "receiving-audio",
      "body",
    ]);
  });

  it("uses the merged xAI grok-speech route with the documented payload", async () => {
    (fetch as jest.Mock).mockResolvedValueOnce({
      ok: true,
      blob: () => Promise.resolve(new Blob(["fake-audio"])),
    });

    const result = await synthesizeProviderSpeech({
      text: "Hello world",
      voice: "Eve",
      provider: "xai",
      apiKey: "xai-test",
      language: "en",
      speechLanguage: "pt-BR",
    });

    expect(result).toMatch(/^\/tmp\/tts-.*\.mp3$/);
    const [url, options] = (fetch as jest.Mock).mock.calls[0];
    expect(url).toBe("https://api.x.ai/v1/tts");
    const body = JSON.parse(options.body);
    expect(body.text).toBe("Hello world");
    expect(body.voice_id).toBe("Eve");
    expect(body.language).toBe("pt-BR");
    expect(body.output_format).toBeUndefined();
  });

  it("omits ElevenLabs language_code only for multilingual v2", async () => {
    (fetch as jest.Mock).mockResolvedValue({
      ok: true,
      blob: () => Promise.resolve(new Blob(["fake-audio"])),
    });

    await synthesizeProviderSpeech({
      text: "Привіт",
      voice: "voice-123",
      provider: "elevenlabs",
      providerModel: "eleven_flash_v2_5",
      apiKey: "elevenlabs-test",
      language: "uk",
      speechLanguage: "uk",
    });
    await synthesizeProviderSpeech({
      text: "Привіт",
      voice: "voice-123",
      provider: "elevenlabs",
      providerModel: "eleven_multilingual_v2",
      apiKey: "elevenlabs-test",
      language: "uk",
      speechLanguage: "uk",
    });

    expect(JSON.parse((fetch as jest.Mock).mock.calls[0][1].body)).toEqual({
      text: "Привіт",
      model_id: "eleven_flash_v2_5",
      language_code: "uk",
    });
    expect(JSON.parse((fetch as jest.Mock).mock.calls[1][1].body)).toEqual({
      text: "Привіт",
      model_id: "eleven_multilingual_v2",
    });
  });

  it("rejects a provider language that is not supported before fetching", async () => {
    await expect(
      synthesizeProviderSpeech({
        text: "Привіт",
        voice: "voice-123",
        provider: "mistral",
        providerModel: "voxtral-mini-tts-2603",
        apiKey: "mistral-test",
        language: "en",
        speechLanguage: "uk",
      }),
    ).rejects.toThrow(
      "Mistral does not officially support Ukrainian for this speech route.",
    );

    expect(fetch).not.toHaveBeenCalled();
  });

  it("retries xAI TTS after a transient server failure", async () => {
    (fetch as jest.Mock)
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        text: () => Promise.resolve("Service temporarily unavailable"),
      })
      .mockResolvedValueOnce({
        ok: true,
        blob: () => Promise.resolve(new Blob(["fake-audio"])),
      });

    await expect(
      synthesizeProviderSpeech({
        text: "Please retry this speech.",
        voice: "eve",
        provider: "xai",
        apiKey: "xai-test",
        language: "en",
      }),
    ).resolves.toMatch(/^\/tmp\/tts-.*\.mp3$/);

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("retries one provider TTS timeout", async () => {
    const timeoutAbort = new Error("The request was aborted");
    timeoutAbort.name = "AbortError";
    (fetch as jest.Mock)
      .mockRejectedValueOnce(timeoutAbort)
      .mockResolvedValueOnce({
        ok: true,
        blob: () => Promise.resolve(new Blob(["fake-audio"])),
      });

    await expect(
      synthesizeProviderSpeech({
        text: "Please retry this timed-out speech.",
        voice: "eve",
        provider: "xai",
        apiKey: "xai-test",
        language: "en",
      }),
    ).resolves.toMatch(/^\/tmp\/tts-.*\.mp3$/);

    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("does not retry a permanent xAI authentication failure", async () => {
    (fetch as jest.Mock).mockResolvedValueOnce({
      ok: false,
      status: 401,
      text: () => Promise.resolve("Invalid API key"),
    });

    await expect(
      synthesizeProviderSpeech({
        text: "Do not retry this speech.",
        voice: "eve",
        provider: "xai",
        apiKey: "invalid-xai-test",
        language: "en",
      }),
    ).rejects.toThrow();

    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("model-specific speech delivery on the wire", () => {
  beforeEach(resetProviderModelHealthForTests);

  const cases = [
    ["elevenlabs", "eleven_v3", "[whispers] This [short pause] works."],
    ["elevenlabs", "eleven_v4", "[whispers] This [short pause] works."],
    ["elevenlabs", "eleven_v4_turbo", "[whispers] This [short pause] works."],
    ["elevenlabs", "eleven_flash_v2_5", 'This <break time="0.7s" /> works.'],
    ["elevenlabs", "eleven_multilingual_v2", 'This <break time="0.7s" /> works.'],
    ["xai", "text-to-speech", "<whisper> This [pause] works. </whisper>"],
    ["mistral", "voxtral-mini-tts-3-0", "[pace=slow] This works."],
    ["mistral", "voxtral-mini-tts-2603", "This works."],
    ["openai", "tts-1", "This works."],
    ["openai", "tts-1-hd", "This works."],
    ["openai", "gpt-4o-mini-tts-2025-12-15", "This works."],
    ["gemini", "gemini-3.1-flash-tts-preview", "[whispers] This [short pause] works."],
    ["gemini", "gemini-3.8-flash-tts", "This <short pause> works."],
    ["gemini", "gemini-3.8-flash-lite-tts", "This <short pause> works."],
  ] as const;

  it.each(cases)("%s %s renders only its supported controls", async (provider, model, expected) => {
    const fetchMock = jest.mocked(fetch);
    fetchMock.mockClear();
    fetchMock.mockResolvedValue({
      ok: true,
      blob: async () => new Blob(["audio"]),
      json: async () => ({
        audio_data: "ZmFrZQ==",
        steps: [{ type: "model_output", content: [{ type: "audio", data: "ZmFrZQ==", mime_type: "audio/wav" }] }],
        candidates: [{ content: { parts: [{ inlineData: { data: "ZmFrZQ==", mimeType: "audio/L16" } }] } }],
      }),
    } as Response);
    await synthesizeProviderSpeech({
      provider, providerModel: model, text: "This works.", voice: "voice-it", language: "en", apiKey: "test",
      delivery: { style: provider === "mistral" ? "slow" : "whisper", markedText: "This ⟦voice:pause⟧ works." },
    });
    const body = JSON.parse(String(fetchMock.mock.calls[0][1]?.body));
    if (model.startsWith("gemini-3.8")) {
      expect(body.input[0].content[0]).toMatchObject({
        text: expected, annotations: [{ type: "speech_metadata", style: "Speak in a whisper." }],
      });
    } else if (model.startsWith("gemini-3.1")) {
      expect(body.contents[0].parts[0].text).toContain("Transcript:\n" + expected);
    } else {
      expect(body.text ?? body.input).toBe(expected);
      expect(body.instructions).toBe(model.startsWith("gpt-4o") ? "Speak in a whisper." : undefined);
    }
  });
});

it("re-renders an expressive ElevenLabs request when Flash takes over", async () => {
  resetProviderModelHealthForTests();
  const fetchMock = jest.mocked(fetch);
  fetchMock.mockReset();
  fetchMock.mockResolvedValueOnce({
    ok: false, status: 404, text: async () => "Model eleven_v4 not found",
  } as Response).mockResolvedValueOnce({
    ok: true, blob: async () => new Blob(["audio"]),
  } as Response);
  await synthesizeProviderSpeech({
    provider: "elevenlabs", providerModel: "eleven_v4", voice: "voice-it",
    text: "Wait. Listen.", language: "en", apiKey: "test",
    delivery: { style: "whisper", markedText: "Wait. ⟦voice:pause⟧ Listen." },
  });
  const bodies = fetchMock.mock.calls.map(([, options]) => JSON.parse(String(options?.body)));
  expect(bodies.map(({ model_id, text }) => [model_id, text])).toEqual([
    ["eleven_v4", "[whispers] Wait. [short pause] Listen."],
    ["eleven_flash_v2_5", 'Wait. <break time="0.7s" /> Listen.'],
  ]);
});
