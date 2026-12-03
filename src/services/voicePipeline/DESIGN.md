---
status: active
code_paths:
  - src/services/voicePipeline.ts
  - src/services/voicePipeline/**
dependencies:
  - src/services/llm/
  - src/services/conversationKnowledge/
  - src/services/webSearch/
  - src/services/tts/
  - src/services/whisper/
validations:
  - npm test -- --runInBand --watchman=false __tests__/services/voicePipeline.test.ts __tests__/services/voicePipelineAiSharing.test.ts
provenance:
  design: history-backfilled
  validation: test-backed
last_validated_sha: 7db5c94
---

# Voice Pipeline Design

## Stage Graph

```mermaid
flowchart TD
    Start[Turn snapshot] --> Sharing{Required sharing approved?}
    Sharing -->|no| Stop[Keep the unsent draft]
    Sharing -->|yes| Input{Text override?}
    Input -->|yes| Normalize[Normalize submitted text]
    Input -->|no| STT[System, local, or provider STT]
    STT --> User[onTranscription persists user message]
    Normalize --> User
    User --> Context[Plan recent context and rolling summary]
    Context --> Knowledge{Past knowledge enabled?}
    Knowledge -->|yes| Retrieve[Local SQLite retrieval]
    Knowledge -->|no| Search
    Retrieve --> Search{Search decision}
    Search -->|search| SearchCall[Provider web search]
    Search -->|skip| Deliberation
    SearchCall --> Deliberation{Model Council?}
    Deliberation -->|yes| Council[Contributions and review rounds]
    Deliberation -->|no| Response
    Council --> Response[Provider final stream]
    Response --> Guard[Internal-context leak guard]
    Guard --> Persist[onResponseDone and turn receipt]
    Guard --> Queue[TTS paragraph queue]
    Queue --> Playback[Ordered native or audio playback]
    Persist --> Cleanup[Terminal event and audio cleanup]
    Playback --> Cleanup
```

Every conditional stage returns an explicit result rather than mutating shared
globals. `runVoicePipeline` owns ordering and the turn receipt; focused modules
own their stage behavior.

## Callback Boundary

The service does not know React state. `PipelineCallbacks` translates runtime
events into the active controller:

- `onTranscription` persists the user message and may return a newly created
  conversation ID;
- phase callbacks drive recording/thinking/search/speech presentation;
- `onChunk` updates the visible streamed response;
- `onContextSummary` persists a new compact summary and its usage event;
- `onCouncilProgress` carries typed round, participant-settlement, and
  synthesis state into the active React controller;
- `onResponseDone` persists the completed assistant message and metadata;
- speech/audio-ready callbacks feed the platform playback queue; and
- `onError` performs localized user-facing failure handling.

**Decision:** The effective conversation ID is accepted back from
`onTranscription` because the first user turn may create a conversation after
the pipeline started.

## AI sharing and provenance

The turn constructs a single disclosure from the locked recipient routes before
STT or prompt persistence. Approved scopes subscribe to revocation and share an
abort signal with downstream transports. A cloud speech fallback reached after
local synthesis fails resolves its own permission at that point. Streaming
chunks share that decision for the playback operation.

The persistence callback returns the accepted message and conversation ID.
Successful Council contributions establish that their actual providers received
the current prompt. A completed final response records its provider for that
prompt and for its own visible reply. OpenRouter receipts include the disclosed
inference host. Importing a conversation's earlier text explicitly creates
receipts for that recipient. The runtime filters by exact text and recipient
before compaction, retrieval, search or the first Council round.

## Context Planning

```mermaid
flowchart LR
    Messages[Canonical active messages] --> Filter[Allowed text for every recipient]
    Filter --> Plan[buildConversationContextPlan]
    Summary[Summary with matching source receipts] --> Plan
    Plan --> Recent[Bounded recent messages]
    Plan --> Update{Needs summary update?}
    Update -->|provider route| Summarizer[Internal provider task]
    Summarizer -->|success| Effective[Updated summary plus recent]
    Summarizer -->|failure| Fallback[Bounded recent fallback]
```

Only summaries carrying the current provenance marker are reused as generated
summary state. The exact summary and source-message fingerprint must also match an
installation-local receipt for each recipient. Edited or restored summaries
without matching receipts are rebuilt from permitted text. This check protects
the search and Council payloads as well as the final chat request.

## Web Search Handoff

The search service owns provider response validation and the full request/body
deadline. A successful normalized brief becomes the same web-context input to
Council and the final response. Tool completion without usable answer text and
provider-embedded search errors remain search failures.

## Model Council Orchestration

```mermaid
sequenceDiagram
    participant P as Pipeline
    participant A as Participant routes
    participant R as Review rounds
    participant S as Final synthesis route

    P->>A: independent initial prompt per active route
    A-->>P: round 1 progress after every settled route
    loop active participant routes in configured order
      A-->>P: one contribution or classified failure
    end
    loop configured rounds until unanimous convergence
      P->>R: immutable latest-position snapshot
      R-->>P: current/total round and active model counts
      loop active participant routes in configured order
        R-->>P: one challenge, convergence marker, or failure
      end
      P->>P: retire terminal failures and test convergence
    end
    P->>S: evidence-led retained history plus output ceiling
    S-->>P: bounded streamed final response
```

Participant calls start sequentially in configured order and are logged as
they settle; round progression waits for all active routes. Terminal failure
retirement avoids repeatedly paying for an unusable route. `CouncilProgress`
includes the active route and uses one-based batch numbering: the
independent contribution batch is round one and configured review rounds
follow it. A round update separates settled calls from usable responses and
failures; synthesis is a distinct union member rather than a fabricated extra
round. `useVoicePipeline` exposes the active value and clears it on new-turn
startup and terminal cleanup so stale runs cannot remain visible. If the
requested synthesis provider has an open failure
circuit, the pipeline may select a successful participant route and records the
fallback. Response completion initializes the actual route from the synthesis
request, then applies gateway or model-failover details. The React event adapter
uses that final receipt for the persisted message's provider/model identity;
its original selection remains the latency-attribution route.
The final visible stream also carries an app-owned character ceiling,
so transport-specific token defaults cannot turn unusually long synthesis into
unbounded JavaScript, rendering, or TTS work.

## TTS Queue

The TTS queue separates synthesis scheduling from ordered output:

1. stream chunks accumulate until a complete paragraph;
2. speech rendering removes visual-only formatting;
3. provider or downloaded-speech paragraphs split into engine-sized chunks;
4. up to two synthesis slots prefetch conversation playback;
5. a single output promise chain preserves source order;
6. explicit pause cues separate paragraphs; and
7. the first fatal synthesis error stops later output and notifies once.

The queue withholds a possible private cue prefix across stream deltas. It splits the annotated speech paragraph separately, reapplies its leading style to each chunk, and sends the plain text to playback callbacks. Only the provider request builder renders the cue syntax for its actual candidate model.

Repeat playback uses one synthesis slot to avoid overlapping a replay request.
Native speech skips audio synthesis but retains the same paragraph and language
selection semantics. Wait-mode completion and repeat both split the complete
answer through the paragraph queue before synthesis, so provider audio and
native speech callbacks carry identical seek metadata. Buffered wait-mode results
emit the same ordered inter-paragraph pauses as streaming results after every
synthesis task is ready. Cancellation is checked again after asynchronous pause
preparation so an interrupted reply cannot enqueue a late pause or clip.

## Abort and Cleanup

Abort checks sit after transcription, persistence callback, context, knowledge,
search, Model Council, and final generation. A late completion cannot call
`onResponseDone` after abort.

The top-level `finally` records cleanup and removes temporary audio unless the
transcription failure deliberately marked it for retention. Stage modules own
their timers and release listeners or abort-linking functions in their own
`finally` blocks.

## Failure Degradation

| Failure                                    | Result                                                                                      |
| ------------------------------------------ | ------------------------------------------------------------------------------------------- |
| STT fails or returns empty                 | no model request; preserve non-aborted audio                                                |
| Summary update fails                       | continue with bounded recent messages                                                       |
| Knowledge retrieval fails                  | continue without cross-session excerpts                                                     |
| Web search fails                           | continue without search and persist an inline assistant notice                              |
| Some Council participants fail             | continue with successful routes; report degraded/retired outcome                            |
| All Council participants fail              | final synthesis cannot proceed normally                                                     |
| Final synthesis exceeds its output ceiling | abort the provider stream and report an incomplete reply                                    |
| Primary LLM route fails                    | bounded candidate fallback or user-visible error                                            |
| TTS route fails                            | follow explicit fallback order or keep readable text reply, with an inline assistant notice |
| Abort occurs                               | stop downstream publication and clean up                                                    |

No degradation path may fabricate success metadata or hide the actual route.
Assistant-owned degradation notices are durable transcript metadata rather than
global toasts, preventing one failure from being announced twice or detached
from the reply it affected.

## Evidence

- [`../voicePipeline.ts`](../voicePipeline.ts)
- [`response.ts`](./response.ts)
- [`ttsQueue.ts`](./ttsQueue.ts)
- [`../ulraMode.ts`](../ulraMode.ts)
- [`../../../__tests__/services/voicePipeline.test.ts`](../../../__tests__/services/voicePipeline.test.ts)
