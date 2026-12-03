---
status: active
code_paths:
  - src/services/**
dependencies:
  - src/constants/
  - src/hooks/
  - android/
  - ios/
validations:
  - npm run typecheck:app
  - npm test -- --runInBand --watchman=false __tests__/services
provenance:
  intent: history-backfilled
  validation: source-and-test-backed
last_validated_sha: 7db5c94
---

# Service Layer Specification

## Ownership

`src/services/` owns runtime work that is independent of a particular React
render: provider requests, local speech inference, voice-turn orchestration,
speech, web search, persistence formats, backups, diagnostics, native bridges, runtime
resilience, and on-device capability management.

Services may emit typed results, events, or errors. They must not own screen
navigation or render UI.

## Service Families

### Intelligence and provider integration

The AI sharing service stores recipient and purpose choices separately from
portable settings. A matching device-bound SecureStore marker and local
installation record are required. On iOS a marker excluded from system backups
also distinguishes a fresh app container on the same device. A one-time photo
approval belongs to one dispatch. A content fingerprint includes the local
installation, message ID, role, text, provider and model. A local branch
inherits only matching text already released to those recipients. A restored
conversation begins with its own sharing history. One explicit bulk choice
updates every currently supported provider/use pair in a single policy write.
Bulk grants cover supported OpenRouter hosts and Council rosters. Individual
edits narrow the corresponding grant. Bulk blocking immediately withdraws
in-flight model authorizations, including one-time grants. Earlier text still
requires a per-chat release action before a new recipient can see it.
Ordinary chat history is sanitized to text before routing. Council requires
permission for the actual group and its final-answer provider, then takes the
intersection of the eligible histories. Local traces and diagnostics do not
contain raw permission payloads. See the broker and pipeline regression tests
in `__tests__/services/aiSharing.test.ts` and `voicePipelineAiSharing.test.ts`.

OpenAI, Qwen, Gemini, Mistral, and xAI search opt out of provider resource
storage. Mistral evidence requires a completed web-search execution or a
provider-issued search citation. Qwen Responses uses `reasoning.effort: none`.
Gemini chat, streamed replies, recorded-audio transcription and speech synthesis
set `store: false` on both Google request transports. Recorded transcription
omits deprecated sampling parameters.

- `llm.ts` and `llm/` route hosted text generation and internal model tasks.
- `webSearch.ts` and `webSearch/` decide provider requests and normalize cited
  search context.
- `providerResilience.ts`, `providerModelCandidates.ts`, and
  `providerErrors.ts` classify failures and execute bounded retry/fallback.
- `runtimeCapabilityOverrides.ts` persists only provider-confirmed exact
  incompatibilities.
- `ulraMode.ts` implements private Model Council deliberation before final
  synthesis and emits typed per-round participant progress for React
  controllers without depending on presentation code.

Grok 4.6 search reserves 4,096 output tokens with low effort so a short
evidence brief has reasoning headroom; the existing 4.3 default remains.

### Speech and voice turns

Provider transcription and synthesis deadlines cover response headers and the
complete JSON, error text, or audio body. Cancelling a turn also interrupts
those reads on transports that do not reject their pending body promise.

Gemini 3.5 Transcribe sends inline audio to Interactions with `store: false`,
verbatim mode, and optional BCP-47 hints. Only completed model-output text
becomes a transcript; thought and partial output stay hidden. A conservative
14 MB raw-file ceiling keeps base64 and JSON below the 20 MB request limit.

Gemini 3.8 Flash and Flash-Lite TTS use Interactions with `store: false`. The
transcript is sent verbatim; delivery instructions travel as a
`speech_metadata` style annotation so they are never spoken. The last
`model_output` audio item is used. A WAV response is written as-is and only
raw L16 PCM receives a WAV header, avoiding a doubled header. The 3.1 preview
keeps the generateContent prompt path.

The following table covers the app’s selectable speech routes. The final reply can choose a small vocabulary of optional delivery cues. Paragraph styles carry across synthesis chunks. Point cues apply once at the marked word. Existing user-specified performance instructions take precedence over generated style instructions.

| Speech model | Delivery used by the app |
| --- | --- |
| Eleven v3, v4 and v4 Turbo | Bracketed directions and reactions, such as `[whispers]` and `[laughs]`. [Audio tags](https://elevenlabs.io/docs/help-center/product/core-capabilities/text-to-speech/how-do-audio-tags-work-with-eleven-v3-and-v4) |
| Eleven Flash v2.5 and Multilingual v2 | Occasional timed pause, e.g. `<break time="0.7s" />`. [Pause support](https://elevenlabs.io/docs/help-center/technical/do-pauses-and-ssml-phoneme-tags-work-with-the-api) |
| Gemini 3.8 Flash and Flash-Lite TTS | Inline vocal events such as `<chuckle>` and `<short pause>`, with sustained delivery in `speech_metadata.style`. [Speech generation](https://ai.google.dev/gemini-api/docs/speech-generation) |
| Gemini 3.1 Flash TTS Preview | Bracketed cues such as `[laughs]` or `[whispers]`, and performance instructions in the existing generateContent prompt. [3.1 prompting guide](https://cloud.google.com/blog/products/ai-machine-learning/gemini-3-1-flash-tts-on-google-cloud) |
| xAI Text to Speech | Point events such as `[laugh]` or `[pause]` and paired delivery tags such as `<whisper>…</whisper>`. [Speech tags](https://docs.x.ai/developers/model-capabilities/audio/text-to-speech) |
| Mistral Voxtral TTS 3 | Tags such as `[emotion=warm]` and `[pace=slow]`. Voxtral Mini TTS 26.03 uses the selected voice and plain text. [Emotion tags](https://docs.mistral.ai/studio/audio/text-to-speech/emotion-tags) · [Generation differences](https://docs.mistral.ai/studio/audio/concepts/voices) |
| OpenAI GPT-4o Mini TTS (2025-12-15) | Plain speech input plus a separate `instructions` field. TTS-1 and TTS-1-HD use plain speech input. [Speech API](https://developers.openai.com/api/reference/resources/audio/subresources/speech/methods/create) |
| System voices, downloaded Kokoro and Piper | The app’s native and local adapters take plain speech text. |

xAI recorded transcription sends the named serving model and places the file
last in the multipart request. An optional language hint enables number
formatting. The service uses the 500 MB published upload limit before transport.

OpenAI `gpt-transcribe` uses repeated multipart `languages[]` hints and never
the legacy singular `language`; auto-detection omits hints. Legacy file
transcribers keep their existing language and diarization contracts.

- `voicePipeline.ts` and `voicePipeline/` coordinate the complete turn.
- `whisper.ts` and `whisper/` route provider STT; native and downloaded STT
  adapters are separate.
- Native recognition uses verified device-only processing when available for
  the exact requested locale. Apple and network-capable Android recognizers
  need per-recipient permission before recording. Android binds the service
  package selected at consent through both live and file recognition.
- `tts.ts` and `tts/` route provider TTS and speech chunking; Kokoro, local
  Piper, and native speech use their own adapters.
- `providerVoiceDirectory.ts` plus provider-specific directory services load
  account-visible voices without making directory permission a prerequisite
  for TTS.
- audio queue, waveform, Live Activity/notification, background-turn, and
  remote-control services isolate native modules from React components.

Android microphone capture crosses that bridge as mono 16 kHz PCM WAV. The
downloaded Sherpa file recognizer requires a wave-readable input, so the native
recorder must not return AAC data under either an M4A or WAV name. Provider STT
receives the same valid capture through the shared pipeline.

### Local speech capability catalogue

`localDeviceCapabilities.ts`, `localModelManager.ts`, and
`localModelPerformance.ts` own optional downloaded STT/TTS eligibility,
installation, verification, and current-device benchmarking. The catalogue has
no response-generation artifacts; upgrades remove the retired `local-models/llm`
directory without touching speech installs.

**Decision:** A speech artifact becomes selectable only after its pinned
SHA-256 is verified and its current-device benchmark is viable. Transient low
power, memory, or thermal pressure is recorded and may prevent a durable
non-viable verdict, but never creates an automatic response profile.

On iOS, Sherpa accepts only empty, `.`, or `./` archive roots plus relative
regular files and directories without traversal or links. The native data
writer treats libarchive's non-negative status as success and resolves the
system `/var` alias before secure destination checks.

Kokoro and Piper/VITS use Sherpa's streaming engine as a responsive generation
and cancellation boundary even though the service returns a completed WAV.
Android R8 retains the boxed callback signature needed across JNI.

### Conversation context and knowledge

- `conversationContext.ts` owns rolling-summary thresholds and the bounded
  recent-message window.
- `conversationKnowledge/` owns optional derived cross-session retrieval.
- `sessionLock.ts` owns salted password verification and the optional
  authenticated SecureStore marker for Face ID or fingerprint session access.
- `turnReceipt.ts` records route, context, search, speech, and timing decisions.
- `messageProvenance.ts` makes actual response origin part of retained context.

The active conversation is canonical. Summary and knowledge layers are bounded
context aids and must never silently replace or mutate the source transcript.
Locked conversations remain ineligible for the knowledge layer even after the
user authenticates to view them.

### Images

Image attachments are copied into app-owned document storage, resized to a
bounded edge, limited by count and byte size, and persisted by stable ID.
Provider request preparation resolves the current container path and loads
bytes only after route capability and consent checks.

Each attachment records `sharedWithProviders`. A new provider recipient requires
fresh disclosure; prior consent to one provider is not consent to another.

### Backup and archives

`appDataBackup.ts` is the full-fidelity portability format. Version 2 embeds
image bytes and replaces device paths with
`mrbroccoli-backup://image/<attachment-id>` references. It supports readable
JSON and passphrase-encrypted AES-256-GCM with bounded input size and a minimum
passphrase length. Both exports are JSON envelopes and use a `.json` terminal
extension plus matching share metadata so native mail and file targets can
accept them; the encrypted filename remains visibly marked as encrypted.

Portable settings exclude `apiKeys` and provider-validation diagnostics.
Backups exclude downloaded models, audio, derived knowledge/index data, debug
logs, session-lock credentials, and caches. An authorized locked conversation
is serialized without its device-local lock, and restore always materializes it
unlocked. Device-local first-prompt naming eligibility is excluded. Restore
repairs deleted checkpoint and legacy artifact source links while retaining
their family and text. Restore validates the complete shape before mutation and delegates
non-destructive conversation merging to the conversation hook.

### Phonemization runtime

The shipped sherpa-onnx runtime is built without eSpeak NG (GPL-3.0);
Kokoro and Piper text-to-phoneme conversion resolves through libphonemize
(Apache-2.0). `scripts/install-espeak-free-runtime.mjs` installs the
verified prebuilts into the wrapper and re-checks every binary for eSpeak
markers before writing.

**Decision:** The espeak-free runtime is a build-time prerequisite, not an
optional local convenience. `node_modules` is untracked, so a plain install
restores the upstream espeak-linked prebuilts; a postinstall hook reinstalls
the espeak-free libraries whenever the fork checkout is present, and
`make espeak-free-verify` fails the release gate when the libraries a build
would ship still carry eSpeak markers.

**Decision:** Language packs are curated artifacts with the same integrity
contract as the local model catalogue — pinned source, exact size, SHA-256
verified before extraction, installed beside the speech model's data
directory. A missing pack yields no phonemes and the turn falls back to
system speech; the runtime never guesses pronunciations.

Kokoro and every Piper VITS download install and verify the required language
pack in their own `espeak-ng-data` directory before the model is reported
verified. A model archive alone is not a usable Piper installation; this check
prevents an iPhone from selecting a voice that cannot phonemize.

The runtime registry is used to discover a matching model and archive shape,
but the checked-in URL, size, and digest remain the installation authority. If
the registry's release-wide checksum lags a reviewed asset, iOS downloads that
exact artifact in the foreground, hashes it before extraction, and writes the
same pinned manifest locally only after native extraction reports success. Any
asset that does not match the checked-in hash or cannot extract still fails
closed.

Pack archives download beside the live data directory and extract into a
temporary sibling directory. The sherpa extractor may replace its target, so
only the verified pack entry is moved into the live directory after extraction.
This preserves already-installed companion packs and prevents an extractor
from deleting its own source archive. On iOS, small language packs use the
foreground download session so an interrupted background session cannot leave a
speech model apparently installed without its pronunciation data.

On iOS, standard tar archives can contain no-op root records with an empty
path, `.`, or `./`; the native extractor skips only those forms. Every
data-bearing entry must be a relative regular file or directory without parent
traversal, symbolic links, or hard links. The helper rejects unsafe
archive-relative paths before rewriting accepted entries under its absolute
target, while libarchive's symlink protection applies while writing. Unsafe
paths therefore fail closed without rejecting valid language-pack archives
through string-prefix path handling or incompatible archive-writer flags.
The native data-write result uses libarchive status semantics: `ARCHIVE_OK`
(zero) means a successful block and must not be compared with the requested
payload size. This keeps a verified non-empty Kokoro or Piper file from being
rejected at its first payload block.
The native helper resolves the already-created output directory before
composing entry paths. This canonicalizes iOS's system `/var` container alias
for libarchive's secure symlink checks while preserving the rejection of links
and traversal supplied by an archive.

Kokoro's data directory keeps its historical `espeak-ng-data` name because
both the model archive and sherpa's detector rely on it, but this runtime
fills it with libphonemize packs. The espeak-free native configuration accepts
that pack-only layout; upstream eSpeak configurations retain their upstream
table checks. A directory holding no pack is still invalid: installation fails
before the model is marked ready, and synthesis names the missing packs rather
than offering an eSpeak requirement this runtime can never satisfy.

**Decision:** Export never claims silent completeness. Conversations whose
stored body cannot be read are counted and surfaced to the user instead of
being dropped from the backup without a trace.

`conversationArchive.ts` is a separate readable AI handoff. It writes an index,
per-conversation Markdown, and a latest pointer in an app-owned archive
directory. Publication and pruning require an authoritative metadata list and
all eligible session bodies. A transient storage failure preserves the previous
snapshot. It is not a lossless restore format and does not include hidden
context, keys, or internal prompts.

**Decision:** Recovery and AI handoff have separate formats because a
human-readable archive should not be mistaken for a complete restorable backup.

### Diagnostics

Debug capture is bounded by time, entries, bytes, and retained file count.
Payloads are sanitized before in-memory retention and again before persistence
or clipboard export. Sensitive key names, credential-like strings, user text,
and non-app stack frames are removed or fingerprinted.

**Decision:** A useful diagnostic describes control flow and state transition,
not payload content. Adding a new debug field requires an adversarial redaction
test when it could contain user or provider data.

### Test fixtures

Store-promo fixtures are deterministic, localized, network-free, and restricted
to the exact Maestro identity for the current platform:
`com.tobiaswinkler.app.mrbroccoli.maestro` on iOS and
`com.tobiaswinkler.app.android.mrbroccoli.maestro` on Android. The single
`conversation` scene seeds provider routes, fourteen organized conversations,
two branches, one locked row, and validated presentation state without
real credentials, model work, or provider requests. It stores explicit
nonsecret placeholder values for the three pictured providers only inside the
isolated Maestro SecureStore and matching successful capability results in the
isolated public fixture, so Connections renders those routes as working and
Council renders coherent ready members; every other fixture-provider key is
cleared. Its idle presentation
keeps the real home controls reachable for the home, Council, and
per-conversation settings frames. Production readiness, phase, and progress
remain pipeline-derived.

### Search response integrity

Web-search deadlines and caller cancellation include response-body consumption,
including error bodies. Connection checks require the same usable evidence
brief as a real turn. OpenAI search reserves output headroom for reasoning and a
final brief and selects manifest-supported low effort. A completed tool call
alone is not usable context, and Anthropic errors embedded in HTTP 200 responses
cannot become live evidence.

## Failure Rules

- Aborted work must stop downstream stages and avoid late state mutation.
- Timeouts are bounded and classified at the service that owns the external or
  native operation.
- A fallback must be explicit in policy and visible in diagnostics/receipts.
- Persistence and backup failures must not delete the source data.
- Temporary provider failure must not become a durable capability override.
- Network-bound features must never be presented as fully local.

## Deep Specs

- [`voicePipeline/SPEC.md`](./voicePipeline/SPEC.md)
- [`voicePipeline/DESIGN.md`](./voicePipeline/DESIGN.md)
- [`llm/SPEC.md`](./llm/SPEC.md)
- [`conversationKnowledge/SPEC.md`](./conversationKnowledge/SPEC.md)

Speech details remain in focused operational references and tests until their
directories warrant separate living designs:

- [`../../docs/provider-runtime-reference.md`](../../docs/provider-runtime-reference.md)
- [`../../docs/local-ai-options.md`](../../docs/local-ai-options.md)
- [`../../docs/debug-logging.md`](../../docs/debug-logging.md)
