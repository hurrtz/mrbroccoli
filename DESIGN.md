---
status: active
code_paths:
  - app/**
  - src/**
  - android/**
  - ios/**
dependencies:
  - Expo Router
  - React Native native-module bridge
  - AsyncStorage, SecureStore, SQLite, and app documents storage
validations:
  - make pre-push
  - npm run config:verify
provenance:
  design: history-backfilled
  validation: source-and-test-backed
last_validated_sha: 7db5c94
---

# Mr Broccoli Design

## Runtime Architecture

One-shot Gemini and xAI search requests explicitly disable server-side resource
storage; the local pipeline does not use provider continuation IDs.


```mermaid
flowchart TB
    Entry[Expo Router app/] --> Providers[Root React providers]
    Providers --> Main[MainScreen composition root]
    Main --> Presentation[Presentation components and modal surfaces]
    Main --> Hooks[Focused state and controller hooks]
    Hooks --> Voice[Voice pipeline services]
    Hooks --> Persistence[Settings and conversation persistence]

    Voice --> STT[System, local, or provider STT]
    Voice --> Context[Summary and local knowledge context]
    Voice --> Search[Optional provider web search]
    Voice --> LLM[Selected BYOK provider response]
    Voice --> TTS[System, local, or provider TTS]

    Persistence --> Async[(AsyncStorage)]
    Persistence --> Secure[(SecureStore)]
    Persistence --> SQLite[(SQLite FTS and derived vectors)]
    Persistence --> Files[(App documents and model storage)]

    Hooks --> Native[Native bridge services]
    Native --> IOS[iOS Swift and Objective-C modules]
    Native --> Android[Android Kotlin modules]
```

## Composition

`app/_layout.tsx` initializes the global provider order:

1. gesture handling;
2. shared settings;
3. localization derived from loaded settings;
4. theme and typography; and
5. Expo Router navigation.

`app/index.tsx` renders `MainScreen`. `MainScreen` is intentionally a
composition root: it connects settings, conversations, recording, recognition,
playback, provider readiness, backup, archives, diagnostics, and
secondary surfaces. Runtime work belongs in hooks and services rather than in
the JSX presentation tree.

**Decision:** Keep one primary conversation workspace. Provider choice,
settings, history, setup, receipts, and diagnostics are secondary surfaces so
the default experience remains voice-first even though expert controls remain
available.

First launch uses the same composition as every later launch. Provider
readiness is derived from the active response mode and configured key; a
missing route opens Connections from the attempted action instead of placing a
setup layer in front of the workspace.

The iOS presentation remains one component tree across iPhone and iPad.
`resolveIpadLayout` reads live window dimensions. Compact windows use the
phone presentation. A tall, expanded iPhone window uses the iPad portrait
sidebar and master-detail Settings. A wide, expanded iPhone window gives
equal space to the input controls and transcript. The existing controllers
own the active turn, input surface, and draft across these transitions.

**Decision:** React Native does not expose UIKit's live horizontal size class
to this shared tree. Regular iPad presentation begins at 680pt of width. An
iPhone window can show two panes when its shorter edge accommodates a 300pt
conversation list and at least 320pt of workspace.
Transcript docking has a separate 1024pt viability threshold: a 296pt sidebar
plus a roughly 400pt transcript at every regular landscape width would leave
no useful centre workspace. Narrower regular windows keep the transcript
handle and sheet until all three panes fit.

Native secondary surfaces never present a sibling modal during teardown. A
cross-surface action queues its destination, dismisses any nested sheet and its
parent in order, then drains the queue from the native dismissal callback; a
bounded timer supplies the equivalent handoff on Android, where React Native
does not deliver `Modal.onDismiss`.

Thinking uses a single persistent nested sheet for adding and editing routes,
provider/model pickers, Council, and prompt views. Its internal navigation swaps
content without overlapping native modal dismissal and presentation.

## Voice-Turn Flow

```mermaid
sequenceDiagram
    participant User
    participant Screen as MainScreen controllers
    participant Pipeline as runVoicePipeline
    participant Context as Context and knowledge
    participant Intelligence as Search, Council, and LLM
    participant Speech as TTS queue and player
    participant Store as Conversation store

    User->>Screen: speak or submit text
    Screen->>Pipeline: start abortable turn with route snapshot
    Pipeline->>Pipeline: transcribe or accept text override
    Pipeline->>Store: append user message
    Pipeline->>Context: compact thread and retrieve eligible history
    Context-->>Pipeline: bounded context plus source metadata
    Pipeline->>Intelligence: optional web search / Council deliberation
    Pipeline->>Intelligence: stream final provider response
    Intelligence-->>Pipeline: chunks, actual route, usage metadata
    Pipeline->>Speech: queue complete paragraphs or final response
    Pipeline->>Store: append assistant response and turn receipt
    Speech-->>Screen: ordered audio or system-speech items
```

Every turn captures a route snapshot before execution so UI changes cannot
silently mutate an in-flight request. One abort signal propagates through
recording-dependent work, search, model requests, deliberation, and speech
queueing. The pipeline reports semantic phase changes through callbacks; the
screen maps those events to visual state and accessibility announcements.

**Decision:** Failed provider transcription retains the captured audio for
recovery when the user did not abort. Successful or intentionally aborted turns
clean up temporary captured audio.

## Context Layers

The pipeline resolves recipients before transcription or submission. A single
sheet groups outstanding decisions for the turn. It distinguishes the reply
provider, Council participants and synthesizer, OpenRouter's inference hosts,
and speech and search services. Only a confirmed action consumes the draft.
Cancellation and revocation reach running requests through their abort signals.

Context enters a model request in explicit layers:

1. product and response-style instructions;
2. optional compact summary of older messages from the active conversation;
3. a bounded verbatim window of recent active-conversation messages;
4. optional source-labelled excerpts from other eligible conversations;
5. optional web-search context;
6. optional private Model Council synthesis context; and
7. the current user turn and its approved image attachments.

**Decision:** These layers are kept distinct so provenance and prompt-injection
boundaries remain inspectable. Historical summaries, retrieved excerpts, web
results, images, and private deliberation text are data. Prompt builders mark
them accordingly, and streamed output is guarded against accidentally exposing
serialized internal context.

Every response turn resolves through a configured provider route. Local
services may still transcribe captured audio and synthesize speech, but never
generate the assistant response.

## Persistence Architecture

| Data                                | Authority                             | Storage                                           | Portable backup         |
| ----------------------------------- | ------------------------------------- | ------------------------------------------------- | ----------------------- |
| Public settings                     | `Settings` minus `apiKeys`            | AsyncStorage `@mrbroccoli/settings`               | Yes                     |
| AI sharing decisions and text receipts | AI sharing service | Device-bound SecureStore marker, iOS backup-excluded container marker, local decisions and per-chat fingerprints in AsyncStorage | Never |
| Provider API keys                   | user-entered secret                   | SecureStore `mrbroccoli.provider_key.<provider>`  | Never                   |
| Conversation metadata               | conversation hook                     | SQLite `mr-broccoli-conversations.db`             | Rebuilt from records    |
| Conversation records                | conversation hook                     | SQLite `mr-broccoli-conversations.db`             | Yes                     |
| Active conversation ID              | conversation hook                     | SQLite `app_state`                                | Optional restore target |
| Session-lock credentials            | session-lock service                  | SecureStore, one verifier/auth marker per session | Never                   |
| Image attachments                   | conversation record plus app document | app documents, stored by stable attachment ID     | Embedded in backup v2   |
| Past-conversation index             | derived cache                         | SQLite with FTS5 and local vectors                | Never                   |
| Runtime capability overrides        | provider-confirmed device state       | AsyncStorage                                      | Never                   |
| Local model installs and benchmarks | device-operational state              | app/model storage plus local state                | Never                   |
| Debug captures                      | sanitized bounded diagnostics         | temporary/app diagnostics files                   | Never                   |

Settings writes are serialized per storage key. Conversation writes run through
one queued SQLite transaction boundary, and reads wait for pending writes. This
prevents an older asynchronous write from overwriting a newer user action.
Failed conversation-database initialization is retryable on the next operation;
a rejected cached handle must not disable persistence for the rest of the session.
Batch-write failure propagates before a branch or restore publishes metadata,
active selection, settings changes, or successful import counts.

**Decision:** Settings normalization is write-forward. Legacy, removed, or
invalid fields are migrated into the current shape at load time and the
normalized public representation is persisted. Keeping migration in one
boundary avoids scattering compatibility defaults through UI and service code.

## Conversation Structure

A new session carries a one-use first-prompt marker. On submission, the
conversation store claims it before a background title request can start.
The title request uses the initial text and the selected reply route. A
conditional rename protects a title edited while the request was in flight.
The marker stays local to its original session.

Conversation metadata is loaded first for fast drawers and search. Full records
hydrate lazily. Each record owns messages, per-conversation overrides, summary,
branch origin, lock and archive state, usage events, and knowledge
exclusions. Removing an individual message is a canonical record mutation: it
also invalidates the compact summary, removes app-owned attachments, rebuilds
drawer metadata, and resynchronizes eligible derived knowledge.

Global Settings own the conversation defaults. Session records store only
explicit overrides; clearing them removes the session settings object instead
of copying the current defaults, so later default changes continue to flow to
that session.

Session-lock passwords are reduced to salted PBKDF2 verifiers in SecureStore;
an authenticated SecureStore marker provides Face ID or fingerprint access
where the device supports it. The conversation and metadata carry only the
canonical `isLocked` flag. Locked records are not hydrated, content-searched,
or indexed until the user authenticates, and foreground grants are discarded
on launch or app backgrounding. Pending reads recheck the current grant before
returning a record or selecting it. This is an app access boundary rather than
database encryption.

Branches copy messages only through a selected checkpoint, assign new message
and attachment IDs, preserve applicable conversation settings, and record
root/parent/checkpoint provenance. Members of one branch family exclude
one another from cross-session knowledge so the same shared history is not
retrieved as multiple independent sources.

**Decision:** Restore is non-destructive. Identical records are skipped;
conflicting IDs become copies; branch references and family exclusions are
remapped to restored IDs. Existing API keys and unrelated device state survive.

## Provider Routing

The checked-in runtime manifest owns the supported hosted provider set,
transport, curated model routes, effort mappings, speech capabilities, voice
defaults, and provider order. UI helpers and service routers derive from it.

```mermaid
flowchart LR
    Manifest[Runtime provider manifest] --> Picker[Settings picker options]
    Manifest --> Normalize[Settings normalization]
    Manifest --> Route[LLM, STT, TTS, search routing]
    Manifest --> Validate[Capability validation]
    Manifest --> Release[Live release matrix]
    Override[Device runtime overrides] --> Normalize
    Override --> Picker
    Override --> Route
```

**Decision:** User-facing model lists are curated executable contracts, not raw
provider catalogues. Stable snapshots are preferred over rolling aliases when
both describe the same model. A model requiring a different API shape is not
listed until that transport is implemented.

Provider retries and fallbacks are bounded and classified. Authentication and
credit failures are terminal. Transient failures may retry or advance through
curated fallbacks. Actual-route metadata is retained so fallback never becomes
invisible.

## Speech Design

Capture arms its auto-submit timer and publishes its start and duration
together. The workspace reads that deadline for both the ring and remaining
time. Provider speech transfers report request dispatch and successful
response headers. Playback and pause take precedence once audio is playing.

Gemini dedicated recorded transcription uses inline Interactions audio with
resource storage disabled; it creates no provider Files API resource. General
Gemini audio models continue using GenerateContent.

STT and TTS selection are independent from the response model. Capability and
language checks occur before execution.

- iOS recorder startup checks ownership before installing rollback. A rejected
  competing recording or ambient-monitor request preserves the existing owner;
  a failed new setup releases only its own partial resources.
- System recognition is selectable whenever the operating system reports a
  recognizer. Offline-recognition support and installed locale metadata apply
  only when a route explicitly requires on-device processing; they do not
  disable the general system route, which may use the OS speech service.
- Recognition adapters accumulate successive final segments from the same
  capture while replacing only the current interim hypothesis. They also accept
  recognizers that report the complete cumulative transcript, without
  duplicating its already-committed prefix.
- Downloaded speech models are selected from the curated local catalogue.
- Speaking Settings renders System, compatible downloaded voices, and enabled
  providers as one radio group. Local downloads and benchmarks happen in that
  group, while the selected route's voice opens a searchable modal list with
  exact-voice preview. A native-recognition eligibility failure cannot suppress
  otherwise compatible downloadable STT or TTS models.
- Android native capture writes mono 16 kHz PCM WAV so the captured file is a
  valid input to both downloaded Sherpa recognition and provider speech routes;
  metering is derived from the same PCM stream without retaining it in
  diagnostics.
- Provider routes reuse the provider key but retain independent model,
  language, timeout, and validation behavior.
- The final reply prompt takes its delivery vocabulary from the authorized primary speech model. Speech adapters translate cues for the model that actually synthesizes each chunk, including a same-provider retry on a different model.
- TTS transforms visual response text into speakable text before chunking.
- Streaming playback queues completed paragraphs. Provider/local synthesis may
  prefetch concurrently, but output is emitted in source order. Android queue
  construction, start, and resume failures release the failed decoder and
  advance through remaining items without escaping native callbacks.
- “Wait” playback buffers non-native synthesis until the response is complete.
- Explicit paragraph pauses provide stable cadence without relying on
  engine-specific whitespace behavior.

**Decision:** Voice character must never change silently. The current Settings
surface offers one primary voice route and no fallback editor. If an older
install carries an explicit ordered fallback policy, the runtime preserves it
and represents each attempt in speech diagnostics and the turn receipt; it
never creates an implicit fallback.

## On-Device Capability Design

The local catalogue separates a logical capability from an exact downloadable
artifact. Device selection has four stages:

1. filter hard incompatibilities using platform, architecture, OS, language,
   memory, and storage;
2. download from the pinned source and verify SHA-256 before installation;
   Piper VITS voices also install their pinned libphonemize language pack before
   they are reported usable;
3. load and benchmark the exact artifact on the current device; and
4. expose a verified local STT or TTS route in its owning settings page.

Manual model management is distributed across the owning stage pages rather
than exposed through a second device control plane: Listening owns local STT,
Speaking owns local TTS, and Data & privacy owns removal-only storage cleanup.
Local speech routes remain secondary to system and provider routes and become
selectable only after the exact artifact passes installation and the
current-device benchmark readiness check.

On iOS, Sherpa extracts speech archives with an explicit safe-entry policy:
empty, `.` and `./` root records are ignored; every other entry must be a
relative regular file or directory without parent traversal, symbolic links, or
hard links. Direct validation rejects unsafe archive paths before the helper
rewrites accepted entries under its absolute installation directory, while
libarchive's symlink protection applies when data is written. This avoids
string-prefix checks and incompatible archive-writer path flags.

The native data writer treats libarchive's `la_ssize_t` result as an archive
status, not as a byte count. The bundled libarchive returns `ARCHIVE_OK` (zero)
for a successful data block, so comparing that result with the requested block
size would reject every valid, non-empty model file immediately after download.
Before composing output paths, the helper also resolves the already-created
destination directory. React Native reports iOS app containers through the
system `/var` alias; resolving it prevents secure symlink checks from confusing
that platform-owned alias with an archive-controlled link. Entry validation and
libarchive's protection still reject links supplied by the archive.

Preparation runs regardless of transient thermal, memory, or battery-saver
pressure; the OS throttles on its own. Pressure is recorded per benchmark, and
a missed-target verdict measured under pressure is never persisted as a durable
incompatibility. Model quality tiers and measured device performance inform the
manual catalogue; only functionally viable models become selectable.

## Distribution And Fixture Boundary

The stores sell the complete app up front. Runtime code contains no product
lookup, purchase, restoration, cached entitlement, or development edition
simulation.

**Decision:** Store-promo fixtures remain restricted to the exact platform
Maestro identities: `com.tobiaswinkler.app.mrbroccoli.maestro` on iOS and
`com.tobiaswinkler.app.android.mrbroccoli.maestro` on Android. They cannot
activate in either production or `.dev` package.

## Native Boundaries

React Native owns product state and orchestration. Native modules exist where
the operating system or lifecycle requires them:

- audio queue coordination and race-safe playback;
- waveform capture and rendering;
- background voice-turn continuation and foreground-service behavior;
- iOS Live Activity / Android notification remote controls;
- device memory, storage, architecture, and thermal diagnostics;
- native backup key derivation and encryption support; and
- iOS archive directory integration.

Native changes require platform tests and a fresh native build. Expo Go cannot
validate these boundaries.

The iOS app, test bundle, and Live Activity extension target device families 1
and 2. `supportsTablet: true`, `UIRequiresFullScreen: false`, and all four
orientations make the same binary resize across iPhone, iPad, Split View, and
Stage Manager rather than introducing an iPad-specific entry point.

iOS launches through the UIScene life cycle. Apps linked against the iOS 27 SDK
are terminated at launch without it. `Info.plist` declares a single-scene
`UIApplicationSceneManifest` whose delegate is Expo's `ExpoAppSceneDelegate`;
that delegate creates the window and starts React Native. `AppDelegate` only
builds the React Native factory and exposes it through
`ExpoReactNativeFactoryProvider`. Native code that needs foreground or
background transitions observes the `UIApplication` notifications, which UIKit
still posts under scenes, rather than app-delegate callbacks, which it no longer
invokes.

The installed Sherpa runtime is the licence-safe libphonemize variant. Its
model validation accepts the curated pack-only `espeak-ng-data` directory, and
the patched iOS TTS wrapper checks both its optional C++ wrapper and its
underlying engine handle before querying engine properties. A failed native
engine creation therefore returns through the JavaScript error path instead of
terminating the process.

## Diagnostics and Failure Design

Operational events carry IDs, phases, durations, provider/model identifiers,
safe failure categories, and state transitions. Sanitization happens before an
event enters persisted or clipboard output and is repeated during finalization
and legacy recovery.

**Decision:** Diagnostics optimize for reconstructing control flow, not
capturing payloads. Content fingerprints and app-owned stack frames are safer
than retaining user text or upstream bodies that may contain secrets.

Persistence errors surface to the user through a shared alert path. Provider
errors are classified for retry/fallback decisions without treating temporary
account or network state as a durable capability fact.

## Release Architecture

The pre-push hook locates its repository, then clears Git's inherited local
environment before spec review and validation. Git operations in disposable
test repositories therefore cannot mutate the calling worktree's refs, index,
or shared repository configuration.

Repository metadata is the version authority. The version-bump script changes
Expo/package versions and native counters together. Release validation is
ordered to fail before cost:

```mermaid
flowchart LR
    Preflight[Credentials, signing, and cost ceiling] --> Static[Fresh checkout, static, tests, native config]
    Static --> Device[Android/iOS native and Maestro device gates]
    Device --> Live[Explicit paid provider matrix]
    Live --> Artifact[Signed bundle verification and archive]
```

Release bundles disable Expo dotenv loading and are scanned for configured
local secret values. Android release output must retain R8 mapping, native
symbols, signing identity, package/version metadata, and configured size
budgets. The generated artifact archive is evidence, not a replacement for the
source commit from which it was built.

Store metadata follows the same repository version authority. The iOS metadata
lane creates or updates the App Store version named by `app.json`, uploads only
the generated listing text and screenshots, and never uploads a binary or
submits the version for review.

## Boundary Rules

- `app/` owns routing and global providers, not product workflows.
- `src/screens/` composes feature controllers and presentation.
- `src/hooks/` owns React lifecycle and persistent state adapters.
- `src/services/` owns runtime work and platform/provider integration.
- `src/constants/` owns curated static contracts and manifests.
- `src/features/` owns complete secondary product surfaces.
- `src/design-system/` owns reusable native controls and icon semantics.
- `android/` and `ios/` own OS-specific implementations, not independent
  product policy.
- `scripts/` and `Makefile` own reproducible validation and release operations.

Child living specs refine these boundaries and contain the closer evidence.
