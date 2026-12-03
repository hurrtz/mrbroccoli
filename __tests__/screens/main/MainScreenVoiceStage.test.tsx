import React from "react";
import { act, fireEvent, render, within } from "@testing-library/react-native";
import { AccessibilityInfo, Keyboard, StyleSheet, View } from "react-native";

import { Circle } from "react-native-svg";

import { PROVIDER_LABELS } from "../../../src/constants/models";
import { MainScreenVoiceStage } from "../../../src/screens/main/MainScreenVoiceStage";
import { TranslateFn } from "../../../src/screens/main/shared";
import { useReducedMotion } from "../../../src/hooks/useReducedMotion";
import { ThemeProvider } from "../../../src/theme/ThemeContext";
import { darkColors, lightColors } from "../../../src/theme/colors";

const hiddenIconQuery = { includeHiddenElements: true } as const;

jest.mock("../../../src/hooks/useReducedMotion", () => ({
  useReducedMotion: jest.fn(() => false),
}));

jest.mock("react-native-gesture-handler", () => {
  const React = require("react");
  const { View } = require("react-native");
  const createGesture = (kind: "native" | "pan") => {
    const callbacks: Record<string, (...args: unknown[]) => void> = {};
    const gesture = {
      callbacks,
      kind,
      activeOffsetX: () => gesture,
      disallowInterruption: () => gesture,
      failOffsetY: () => gesture,
      onEnd: (callback: (...args: unknown[]) => void) => {
        callbacks.onEnd = callback;
        return gesture;
      },
      onFinalize: (callback: (...args: unknown[]) => void) => {
        callbacks.onFinalize = callback;
        return gesture;
      },
      onStart: (callback: (...args: unknown[]) => void) => {
        callbacks.onStart = callback;
        return gesture;
      },
      onUpdate: (callback: (...args: unknown[]) => void) => {
        callbacks.onUpdate = callback;
        return gesture;
      },
      simultaneousWithExternalGesture: () => gesture,
    };
    return gesture;
  };
  return {
    Gesture: {
      Native: () => createGesture("native"),
      Pan: () => createGesture("pan"),
    },
    GestureDetector: ({
      children,
      gesture,
    }: {
      children: React.ReactNode;
      gesture: {
        callbacks: Record<string, (...args: unknown[]) => void>;
        kind: "native" | "pan";
      };
    }) =>
      React.createElement(
        View,
        { gesture, testID: `${gesture.kind}-gesture-detector` },
        children,
      ),
  };
});

jest.mock("react-native-reanimated", () => {
  const { View } = require("react-native");
  return {
    __esModule: true,
    default: {
      Text: require("react-native").Text,
      View,
      createAnimatedComponent: (component: unknown) => component,
    },
    cancelAnimation: jest.fn(),
    Easing: { linear: jest.fn() },
    FadeIn: { duration: jest.fn() },
    FadeOut: { duration: jest.fn() },
    LinearTransition: { duration: jest.fn() },
    runOnJS: (callback: (...args: unknown[]) => unknown) => callback,
    useAnimatedProps: (factory: () => unknown) => factory(),
    useAnimatedStyle: (factory: () => unknown) => factory(),
    useSharedValue: (value: unknown) => ({ value }),
    withDelay: jest.fn(() => 0),
    withSpring: (
      value: unknown,
      _configuration: unknown,
      callback?: (finished: boolean) => void,
    ) => {
      callback?.(true);
      return value;
    },
    withTiming: jest.fn(
      (
        value: unknown,
        _configuration: unknown,
        callback?: (finished: boolean) => void,
      ) => {
        callback?.(true);
        return value;
      },
    ),
  };
});

const t = ((key: string, params?: Record<string, unknown>) => {
  if (key === "orbTimeRemaining") return `${params?.time} left`;
  if (key === "driveSendsIn") {
    return `Sends in ${params?.seconds}…`;
  }
  const copy: Record<string, string> = {
    textMessagePlaceholder: "Type a message",
    sendTextMessage: "Send message",
    showVoiceInput: "Show voice input",
    showTextInput: "Show text input",
    pleaseWait: "Please wait",
    yourTurn: "Your turn",
    keepPressing: "Keep pressing",
    tapWhenDone: "Tap when done",
    pushToTalk: "Push to Talk",
    toggleToTalk: "Toggle to Talk",
    driveSession: "Drive Session",
    parsing: "Transcribing",
    searching: "Searching",
    converting: "Converting",
    thinking: "Thinking",
    speaking: "Speaking",
    tapToSpeak: "Tap to speak",
    paused: "Paused",
    stop: "Stop",
    stopDriveSession: "Pause auto",
    repeatDriveReply: "Repeat last",
    continueDriveSession: "Resume auto",
    openSpeakingSettings: "Speaking settings",
    addImage: "Add image",
    attachedImageLabel: "Attached image 1 of 1",
    removeAttachedImage: "Remove attached image 1",
  };
  return copy[key] ?? key;
}) as TranslateFn;

function renderStage(ui: React.ReactElement) {
  const screen = render(<ThemeProvider mode="light">{ui}</ThemeProvider>);
  return {
    ...screen,
    rerender: (next: React.ReactElement) =>
      screen.rerender(<ThemeProvider mode="light">{next}</ThemeProvider>),
  };
}

function createProps(overrides: Record<string, unknown> = {}) {
  return {
    colors: lightColors,
    inputMode: "toggle-to-talk" as const,
    isActive: false,
    maxOrbSize: 196,
    onPress: jest.fn(),
    onPressIn: jest.fn(),
    onPressOut: jest.fn(),
    onInterruptPlayback: jest.fn(),
    onStopPlayback: jest.fn(),
    onSubmitTextMessage: jest.fn(),
    recordingMaxMs: 150_000,
    statusTitle: "Tap to speak",
    t,
    visualPhase: "idle" as const,
    ...overrides,
  };
}

describe("MainScreenVoiceStage composer", () => {
  it("keeps the ready caption and stage geometry when switching to the text composer", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({ activity: { busy: false, label: "Ready" }, footer: <View /> })}
      />,
    );
    const viewport = screen.getByTestId("voice-text-input-viewport");
    fireEvent(viewport, "layout", {
      nativeEvent: { layout: { height: 290, width: 390 } },
    });
    const styleOf = (id: string) =>
      StyleSheet.flatten(screen.getByTestId(id).props.style);
    const initialTop = styleOf("voice-text-input-pager-shell").top;
    const initialViewport = styleOf("voice-text-input-viewport");
    expect(screen.getByLabelText("Ready")).toBeVisible();

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    expect(screen.getByPlaceholderText("Type a message")).toBeVisible();
    expect(screen.getByLabelText("Ready")).toBeVisible();
    expect(styleOf("voice-text-input-pager-shell").top).toBe(initialTop);
    expect(styleOf("voice-text-input-viewport")).toEqual(initialViewport);
    fireEvent.press(screen.getByTestId("pager-chevron-left"));
    expect(screen.getByTestId("voice-orb-idle")).toBeVisible();
    expect(screen.getByLabelText("Ready")).toBeVisible();
  });

  it.each([
    { stageHeight: 116, lineHeight: 24, fitsWithoutScrolling: true },
    { stageHeight: 111, lineHeight: 72, fitsWithoutScrolling: false },
  ])("keeps a focused draft below its $lineHeight pt caption on a folded phone", ({
    stageHeight, lineHeight, fitsWithoutScrolling,
  }) => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({ activity: { busy: false, label: "Ready" }, footer: <View /> })}
      />,
    );
    const stage = screen.getByTestId("voice-text-input-stage");
    const layoutAt = (height: number) => ({ nativeEvent: { layout: { height, width: 350 } } });
    fireEvent(stage, "layout", layoutAt(385));
    fireEvent(screen.getByTestId("orb-activity"), "layout", layoutAt(lineHeight + 12));
    fireEvent(screen.getByTestId("voice-text-input-footer"), "layout", layoutAt(61));
    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    const input = screen.getByTestId("voice-text-input");
    fireEvent(input, "focus");
    fireEvent.changeText(input, "Draft");
    expect(stage.props.scrollEnabled).toBe(false);

    fireEvent(stage, "layout", layoutAt(stageHeight));
    expect(stage.props.scrollEnabled).toBe(true);
    const content = StyleSheet.flatten(stage.props.contentContainerStyle);
    expect(content.justifyContent).toBe("flex-start");
    const caption = StyleSheet.flatten(screen.getByTestId("orb-activity").props.style);
    const field = StyleSheet.flatten(screen.getByTestId("text-input-surface").props.style);
    const fieldTop = 2 * caption.paddingVertical + lineHeight + 4 + content.gap;
    expect(fieldTop).toBeGreaterThan(lineHeight);
    expect(fieldTop + field.height <= stageHeight).toBe(fitsWithoutScrolling);
    expect(field.height).toBeGreaterThanOrEqual(68);
    expect(field.height).toBeGreaterThanOrEqual(field.minHeight);
    expect(screen.getByTestId("voice-text-primary-action")).toBeEnabled();
    expect(screen.getByTestId("voice-text-input-footer")).toBeTruthy();

    fireEvent(stage, "layout", layoutAt(385));
    expect(stage.props.scrollEnabled).toBe(false);
    expect(screen.getByTestId("voice-text-input")).toBe(input);
    expect(input.props.value).toBe("Draft");
    expect(screen.getByLabelText("Ready")).toBeVisible();
  });

  it("keeps the typed turn's provider labels and reserves the caption row during speech", () => {
    const props = createProps({
      initialInputSurface: "text",
      activity: { busy: false, label: "Ready" },
      footer: <View />,
    });
    const screen = renderStage(<MainScreenVoiceStage {...props} />);
    const viewportStyle = () =>
      StyleSheet.flatten(screen.getByTestId("voice-text-input-viewport").props.style);
    const initialViewport = viewportStyle();
    const captionStyle = StyleSheet.flatten(screen.getByTestId("orb-activity").props.style);
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    try {
      for (const [phase, label, provider] of [
        ["thinking-briefly", "Thinks", "anthropic"],
        ["searching", "Searches the web", "gemini"],
        ["thinking", "Thinks", "anthropic"],
        ["thinking", "Responds", "anthropic"],
      ] as const) {
        screen.rerender(
          <MainScreenVoiceStage {...props} isActive visualPhase={phase} activity={{ busy: true, label, provider }} />,
        );
        const caption = screen.getByTestId("orb-activity");
        expect(caption.props.accessibilityLabel).toBe(`${PROVIDER_LABELS[provider]} ${label.toLowerCase()}`);
        expect(within(caption).getByTestId(`provider-icon-${provider}`, hiddenIconQuery))
          .toBeTruthy();
      }
      announce.mockClear();
      for (const [phase, label] of [
        ["recording", "listening"],
        ["transcribing", "transcribes"],
        ["synthesizing", "preparing speech"],
        ["synthesizing", "Vertont"],
        ["speaking", "playing"],
        ["speaking", "pause"],
      ] as const) {
        screen.rerender(
          <MainScreenVoiceStage {...props} isActive visualPhase={phase} activity={{ busy: true, label }} />,
        );
        expect(screen.queryByText(label)).toBeNull();
        expect(screen.queryByTestId("orb-activity")).toBeNull();
        const reservedRow = screen.getByTestId("orb-activity", { includeHiddenElements: true });
        expect(StyleSheet.flatten(reservedRow.props.style).minHeight).toBe(captionStyle.minHeight);
        expect(viewportStyle()).toEqual(initialViewport);
      }
      expect(announce).not.toHaveBeenCalled();
      screen.rerender(<MainScreenVoiceStage {...props} />);
      expect(screen.getByLabelText("Ready")).toBeVisible();
    } finally {
      announce.mockRestore();
    }
  });

  it("announces thinking once across internal phases and honours Reduce Motion", () => {
    const props = createProps({
      activity: { label: "Ready", busy: false }, footer: <View />,
    });
    const screen = renderStage(<MainScreenVoiceStage {...props} />);
    const announce = jest.spyOn(AccessibilityInfo, "announceForAccessibility");
    const thinking = { label: "Thinks", provider: "anthropic" as const, busy: true };
    const markerStyle = () => StyleSheet.flatten(screen.getByTestId("orb-activity-marker").props.style);
    try {
      expect(markerStyle()?.animationName).toBeUndefined();
      screen.rerender(<MainScreenVoiceStage {...props} visualPhase="thinking-briefly" activity={thinking} />);
      expect(markerStyle()).toMatchObject({ animationDuration: 1100, animationIterationCount: "infinite" });
      jest.mocked(useReducedMotion).mockReturnValue(true);
      screen.rerender(<MainScreenVoiceStage {...props} visualPhase="thinking" activity={thinking} />);
      expect(announce.mock.calls).toEqual([["Anthropic thinks"]]);
      expect(markerStyle()?.animationName).toBeUndefined();
    } finally {
      jest.mocked(useReducedMotion).mockReturnValue(false);
      announce.mockRestore();
    }
  });

  it("shows ready on a usable text composer when only the microphone route is unavailable", () => {
    const props = createProps({
      activity: { busy: false, label: "Ready" },
      voiceInputUnavailableMessage: "Use the text composer",
    });
    const screen = renderStage(<MainScreenVoiceStage {...props} />);
    expect(screen.queryByText("Ready")).toBeNull();
    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    expect(screen.getByLabelText("Ready")).toBeVisible();
    screen.rerender(
      <MainScreenVoiceStage {...props} promptBlockedMessage="Configure a reply model" />,
    );
    expect(screen.queryByText("Ready")).toBeNull();
    expect(screen.getByTestId("prompt-blocked-notice")).toBeVisible();
  });

  it("names the provider before the action and keeps capture time on the button for screen readers", () => {
    const screen = renderStage(<MainScreenVoiceStage {...createProps({
      activity: { busy: true, label: "searches online", provider: "gemini" },
      isActive: true, visualPhase: "searching",
    })} />);
    expect(within(screen.getByTestId("orb-activity")).getByTestId("provider-icon-gemini", hiddenIconQuery)).toBeTruthy();
    expect(screen.getByTestId("orb-activity").props.accessibilityLabel)
      .toBe(`${PROVIDER_LABELS.gemini} searches online`);
    screen.rerender(<MainScreenVoiceStage {...createProps({
      activity: { busy: true, label: "transcribes", provider: "device" },
      isActive: true, visualPhase: "transcribing",
    })} />);
    expect(within(screen.getByTestId("orb-activity")).getByTestId("orb-activity-dot", hiddenIconQuery)).toBeTruthy();
    const now = jest.spyOn(Date, "now").mockReturnValue(200_000);
    try {
      screen.rerender(<MainScreenVoiceStage {...createProps({
        activity: { busy: true, label: "listening" }, isActive: true, visualPhase: "recording",
        recordingStartedAtMs: 20_000, recordingMaxMs: 900_000,
      })} />);
      expect(screen.queryByText("12:00 left")).toBeNull();
      expect(screen.getByTestId("orb-activity").props.accessibilityLabel).toBe("listening");
      expect(screen.getByTestId("voice-orb-active").props.accessibilityValue)
        .toEqual({ text: "12:00 left" });
    } finally {
      now.mockRestore();
    }
  });

  it("centres portrait controls with a bounded orb slot", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          footer: <View testID="portrait-stage-controls" />,
        })}
      />,
    );

    expect(
      StyleSheet.flatten(
        screen.getByTestId("voice-text-input-stage").props.contentContainerStyle,
      ),
    ).toMatchObject({ justifyContent: "center" });
    expect(
      StyleSheet.flatten(
        screen.getByTestId("voice-text-input-viewport").props.style,
      ),
    ).toMatchObject({
      flexBasis: 242,
      flexGrow: 0,
      flexShrink: 1,
      maxHeight: 242,
    });
    expect(
      StyleSheet.flatten(
        screen.getByTestId("voice-text-input-footer").props.style,
      ),
    ).toMatchObject({ marginTop: 16 });
    expect(screen.getByTestId("portrait-stage-controls")).toBeTruthy();
  });

  it("reserves a bounded orb slot above landscape controls", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          footer: <View testID="landscape-stage-controls" />,
          layout: "landscape",
          maxOrbSize: 150,
        })}
      />,
    );

    expect(
      StyleSheet.flatten(
        screen.getByTestId("voice-text-input-viewport").props.style,
      ),
    ).toMatchObject({
      flexBasis: 174,
      flexGrow: 0,
      flexShrink: 1,
      maxHeight: 174,
    });
    expect(screen.getByTestId("landscape-stage-controls")).toBeTruthy();
  });

  it.each([96, 125])("fits all recording controls inside a %ipt landscape viewport", (height) => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          activity: { busy: true, label: "listening" },
          footer: <View testID="landscape-stage-controls" />,
          isActive: true,
          layout: "landscape",
          maxOrbSize: 150,
          visualPhase: "recording",
        })}
      />,
    );
    fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
      nativeEvent: { layout: { height, width: 390 } },
    });
    const transport = StyleSheet.flatten(screen.getByTestId("orb-transport-active").props.style);
    const orb = StyleSheet.flatten(screen.getByTestId("voice-orb-active").props.style);
    expect(transport.height).toBeLessThanOrEqual(height);
    expect(orb.height).toBeGreaterThanOrEqual(44);
  });

  it("centres a single-line 32pt pill with 20pt clearance to the ring", () => {
    const screen = renderStage(<MainScreenVoiceStage {...createProps({
      activity: { label: "Bereit", busy: false }, footer: <View />,
    })} />);
    const pill = screen.getByTestId("orb-activity");
    expect(StyleSheet.flatten(pill.props.style)).toMatchObject({
      alignSelf: "center", minHeight: 32, paddingStart: 11, paddingEnd: 14, gap: 8,
    });
    const text = screen.getByText("Bereit");
    expect(text.props.numberOfLines).toBe(1);
    expect(StyleSheet.flatten(text.props.style)).toMatchObject({ fontSize: 14, fontWeight: "600" });
    const stage = screen.getByTestId("voice-text-input-stage");
    expect(StyleSheet.flatten(screen.getByTestId("orb-activity-row").props.style).marginBottom +
      StyleSheet.flatten(stage.props.contentContainerStyle).gap).toBe(20);
    expect(StyleSheet.flatten(screen.getByTestId("voice-text-input-pager-shell").props.style).top).toBe(0);
  });

  it("rests on the voice orb as the screen's one loud element", () => {
    const onPress = jest.fn();
    const screen = renderStage(
      <MainScreenVoiceStage {...createProps({ onPress })} />,
    );

    expect(screen.getByTestId("voice-input-surface")).toBeTruthy();
    const orb = screen.getByTestId("voice-orb-idle");
    expect(orb.props.accessibilityLabel).toBe("Tap to speak");
    expect(screen.queryByText("Tap to speak")).toBeNull();
    // The idle orb draws its quiet bands, not the docked bar's waveform chip.
    expect(
      screen.getByTestId("phosphor-icon-mic", hiddenIconQuery),
    ).toBeTruthy();
    expect(screen.queryByTestId("voice-input-icon")).toBeNull();
    expect(
      StyleSheet.flatten(screen.getByTestId("voice-orb-core").props.style)
        .backgroundColor,
    ).toBe(lightColors.accent);
    // The pager is a closed circle: both 44pt carets lead to the other
    // surface, so neither direction is a dead end.
    expect(
      screen.getByTestId("pager-chevron-left").props.accessibilityState,
    ).toEqual({ disabled: false });
    expect(
      screen.getByTestId("pager-chevron-left").props.accessibilityLabel,
    ).toBe("Show text input");
    expect(
      StyleSheet.flatten(screen.getByTestId("pager-chevron-left").props.style),
    ).toEqual(expect.objectContaining({ height: 44, width: 44 }));
    expect(
      StyleSheet.flatten(screen.getByTestId("pager-chevron-right").props.style),
    ).toEqual(expect.objectContaining({ height: 44, width: 44 }));
    // The arrows are siblings of the pager's pan target, so a failed pan
    // finalizer cannot overwrite an ordinary tap's completed transition.
    expect(
      within(screen.getByTestId("pan-gesture-detector")).queryByTestId(
        "pager-chevron-right",
      ),
    ).toBeNull();
    expect(
      within(screen.getByTestId("pager-chevron-layer")).getByTestId(
        "pager-chevron-right",
      ),
    ).toBeTruthy();

    fireEvent.press(orb);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("measures the portrait orb from the available stage", () => {
    const screen = renderStage(<MainScreenVoiceStage {...createProps()} />);

    fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
      nativeEvent: { layout: { height: 148, width: 320 } },
    });

    expect(
      StyleSheet.flatten(screen.getByTestId("voice-orb-idle").props.style),
    ).toEqual(expect.objectContaining({ height: 120, width: 120 }));
  });

  it("centres the pager chevrons on the measured voice orb", () => {
    const screen = renderStage(<MainScreenVoiceStage {...createProps()} />);

    expect(
      StyleSheet.flatten(screen.getByTestId("pager-chevron-layer").props.style)
        .transform,
    ).toEqual([{ translateY: -23 }]);
    expect(
      StyleSheet.flatten(
        screen.getByTestId("text-input-surface", hiddenIconQuery).props.style,
      ),
    ).toEqual(
      expect.objectContaining({
        height: 196,
        transform: [{ translateY: -23 }],
      }),
    );

    fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
      nativeEvent: { layout: { height: 148, width: 320 } },
    });

    expect(
      StyleSheet.flatten(screen.getByTestId("pager-chevron-layer").props.style)
        .transform,
    ).toEqual([{ translateY: -28.5 }]);
    expect(
      StyleSheet.flatten(
        screen.getByTestId("text-input-surface", hiddenIconQuery).props.style,
      ),
    ).toEqual(
      expect.objectContaining({
        height: 120,
        transform: [{ translateY: -14 }],
      }),
    );
  });

  it.each([96, 120, 148, 242])(
    "keeps the complete text composer visible in a %ipt viewport",
    (viewportHeight) => {
      const screen = renderStage(<MainScreenVoiceStage {...createProps()} />);
      fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
        nativeEvent: { layout: { height: viewportHeight, width: 320 } },
      });
      fireEvent.press(screen.getByTestId("pager-chevron-right"));
      const composerStyle = StyleSheet.flatten(
        screen.getByTestId("text-input-surface").props.style,
      );
      const composerHeight = Math.max(
        composerStyle.height,
        composerStyle.minHeight,
      );
      const offset = composerStyle.transform[0].translateY;
      const top = (viewportHeight - composerHeight) / 2 + offset;
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top + composerHeight).toBeLessThanOrEqual(viewportHeight);
      expect(
        StyleSheet.flatten(
          screen.getByTestId("pager-chevron-layer").props.style,
        ).transform,
      ).toEqual([{ translateY: offset }]);
    },
  );

  it("blocks prompt CTAs when the selected voice route is unavailable", () => {
    const onPress = jest.fn();
    const onResolvePromptBlock = jest.fn();
    const onSubmitTextMessage = jest.fn();
    const promptBlockedMessage =
      "Download and verify the model before selecting or using Kokoro.";
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          onPress,
          onResolvePromptBlock,
          onSubmitTextMessage,
          promptBlockedActionEnabled: true,
          promptBlockedMessage,
        })}
      />,
    );

    expect(
      screen.getByTestId("voice-orb-idle").props.accessibilityState,
    ).toEqual({ disabled: true });
    expect(screen.getByText(promptBlockedMessage)).toBeTruthy();
    expect(screen.getByText("Speaking settings")).toBeTruthy();

    fireEvent.press(screen.getByTestId("voice-orb-idle"));
    expect(onPress).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId("prompt-blocked-notice"));
    expect(onResolvePromptBlock).toHaveBeenCalledTimes(1);

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    const input = screen.getByPlaceholderText("Type a message");
    expect(input.props.editable).toBe(true);
    fireEvent.changeText(input, "Draft while blocked");
    expect(
      screen.getByLabelText("Send message").props.accessibilityState,
    ).toEqual({ disabled: true });

    fireEvent.press(screen.getByTestId("voice-text-primary-action"));
    expect(onSubmitTextMessage).not.toHaveBeenCalled();
  });

  it("keeps the full blocked-route name while compacting its visible copy", () => {
    const promptBlockedMessage =
      "Add credentials in Settings before starting a voice session.";
    const promptBlockedActionLabel = "Configure credentials";
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          compactPromptNotice: true,
          onResolvePromptBlock: jest.fn(),
          promptBlockedActionEnabled: true,
          promptBlockedActionLabel,
          promptBlockedMessage,
        })}
      />,
    );

    expect(screen.queryByText(promptBlockedMessage)).toBeNull();
    expect(screen.getByText(promptBlockedActionLabel)).toBeTruthy();
    expect(
      screen.getByTestId("prompt-blocked-notice").props.accessibilityLabel,
    ).toBe(`${promptBlockedMessage} ${promptBlockedActionLabel}`);
  });

  it("retires the voice control when nothing can hear the user, but keeps typing live", () => {
    const onPress = jest.fn();
    const onSubmitTextMessage = jest.fn();
    const voiceInputUnavailableMessage =
      "No speech recognition is set up yet, so type your message instead.";
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          onPress,
          onSubmitTextMessage,
          voiceInputUnavailableMessage,
        })}
      />,
    );

    const orb = screen.getByTestId("voice-orb-idle");
    expect(orb.props.accessibilityState).toEqual({ disabled: true });
    expect(orb.props.accessibilityLabel).toBe(voiceInputUnavailableMessage);
    expect(screen.getByTestId("voice-input-surface")).toBeTruthy();

    fireEvent.press(orb);
    expect(onPress).not.toHaveBeenCalled();

    // The message tells the user to type, so the composer must still work --
    // this is what separates it from a prompt block, which stops both routes.
    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    const input = screen.getByPlaceholderText("Type a message");
    expect(input.props.editable).toBe(true);
    fireEvent.changeText(input, "Typed instead of spoken");
    expect(
      screen.getByLabelText("Send message").props.accessibilityState,
    ).toEqual({ disabled: false });

    fireEvent.press(screen.getByTestId("voice-text-primary-action"));
    expect(onSubmitTextMessage).toHaveBeenCalledWith("Typed instead of spoken");
  });

  it("keeps the composer outlined in the accent, not only when focused", () => {
    // The voice control it pages between is green whenever it can be used, and
    // the composer carries the workspace when voice cannot. A neutral outline
    // left it looking like the lesser half.
    const screen = renderStage(<MainScreenVoiceStage {...createProps({})} />);

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    const surface = StyleSheet.flatten(
      screen.getByTestId("text-input-surface").props.style,
    );

    expect(surface.borderColor).toBe(lightColors.accent);
  });

  it("fills the enabled send control with the accent and caps the field at 116", () => {
    // Design-system composer contract: 46pt circular send in the accent with
    // on-active-control ink, and the text field capped at 116pt.
    const screen = renderStage(<MainScreenVoiceStage {...createProps({})} />);

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    const input = screen.getByPlaceholderText("Type a message");
    expect(StyleSheet.flatten(input.props.style).maxHeight).toBe(116);

    fireEvent.changeText(input, "Ready to send");
    const send = StyleSheet.flatten(
      screen.getByTestId("voice-text-primary-action").props.style,
    );
    expect(send.backgroundColor).toBe(lightColors.accent);
    expect(send.width).toBe(46);
    // Squircle, not a circle: only the orb and the intro play CTA are round.
    expect(send.borderRadius).toBe(12);
  });

  it("keeps the orb in place while a prompt is blocked", () => {
    const onPress = jest.fn();
    const onSubmitTextMessage = jest.fn();
    const progressLabel = "Installing… 42%";
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          onPress,
          onSubmitTextMessage,
          promptBlockedActionEnabled: true,
          promptBlockedActionLabel: "Open on-device settings",
          promptBlockedMessage: progressLabel,
        })}
      />,
    );

    expect(screen.getByTestId("prompt-blocked-notice")).toBeTruthy();
    expect(screen.getByTestId("voice-orb-idle")).toBeTruthy();
    expect(
      screen.getByTestId("voice-orb-idle").props.accessibilityState,
    ).toEqual({ disabled: true });

    fireEvent.press(screen.getByTestId("voice-orb-idle"));
    expect(onPress).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    expect(
      screen.getByTestId("voice-text-primary-action").props.accessibilityState,
    ).toEqual({ disabled: true });

    fireEvent.press(screen.getByTestId("voice-text-primary-action"));
    expect(onSubmitTextMessage).not.toHaveBeenCalled();
  });

  it("opens on-device setup only from the explicit blocked notice", () => {
    const onPress = jest.fn();
    const onResolvePromptBlock = jest.fn();
    const onSubmitTextMessage = jest.fn();
    const actionLabel = "Download and test";
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          onPress,
          onResolvePromptBlock,
          onSubmitTextMessage,
          promptBlockedActionEnabled: true,
          promptBlockedActionLabel: actionLabel,
          promptBlockedMessage: "Set up local models to continue.",
        })}
      />,
    );

    expect(
      screen.getByTestId("voice-orb-idle").props.accessibilityState,
    ).toEqual({ disabled: true });
    fireEvent.press(screen.getByTestId("voice-orb-idle"));
    expect(onResolvePromptBlock).not.toHaveBeenCalled();
    expect(onPress).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    fireEvent.changeText(
      screen.getByPlaceholderText("Type a message"),
      "Draft while setup is required",
    );
    expect(
      screen.getByTestId("voice-text-primary-action").props.accessibilityState,
    ).toEqual({ disabled: true });
    fireEvent.press(screen.getByTestId("voice-text-primary-action"));
    expect(onResolvePromptBlock).not.toHaveBeenCalled();
    expect(onSubmitTextMessage).not.toHaveBeenCalled();

    fireEvent.press(screen.getByTestId("prompt-blocked-notice"));
    expect(onResolvePromptBlock).toHaveBeenCalledTimes(1);
  });

  it("preserves the dark-mode voice control treatment", () => {
    const screen = render(
      <ThemeProvider mode="dark">
        <MainScreenVoiceStage {...createProps({ colors: darkColors })} />
      </ThemeProvider>,
    );

    // The orb resolves its inks through the theme: dark rests on the dark
    // accent, not the light set brightened.
    expect(
      StyleSheet.flatten(screen.getByTestId("voice-orb-core").props.style)
        .backgroundColor,
    ).toBe(darkColors.accent);
  });

  it("moves to a visually separate full-width text composer", () => {
    const screen = renderStage(<MainScreenVoiceStage {...createProps()} />);
    fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
      nativeEvent: { layout: { width: 320 } },
    });

    fireEvent.press(screen.getByTestId("pager-chevron-right"));

    expect(
      StyleSheet.flatten(
        screen.getByTestId("voice-text-input-pager").props.style,
      ),
    ).toEqual(expect.objectContaining({ gap: 32, width: 672 }));

    // On the text page the circle points back: both carets return to voice.
    expect(
      screen.getByTestId("pager-chevron-right").props.accessibilityState,
    ).toEqual({ disabled: false });
    expect(
      screen.getByTestId("pager-chevron-right").props.accessibilityLabel,
    ).toBe("Show voice input");
    expect(
      StyleSheet.flatten(screen.getByTestId("text-input-surface").props.style),
    ).toEqual(
      expect.objectContaining({
        height: 188,
        minHeight: 96,
        transform: [{ translateY: -24 }],
        width: "100%",
      }),
    );
  });

  it("attaches the native gesture directly to the text input", () => {
    const screen = renderStage(<MainScreenVoiceStage {...createProps()} />);
    const textInput = screen.getByTestId("voice-text-input", {
      includeHiddenElements: true,
    });

    expect(textInput.parent?.parent?.props.testID).toBe(
      "native-gesture-detector",
    );
  });

  it("submits text without turning the text composer into a voice control", () => {
    const dismissKeyboard = jest
      .spyOn(Keyboard, "dismiss")
      .mockImplementation(() => undefined);
    const onSubmitTextMessage = jest.fn();
    const screen = renderStage(
      <MainScreenVoiceStage {...createProps({ onSubmitTextMessage })} />,
    );

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    const input = screen.getByPlaceholderText("Type a message");
    expect(StyleSheet.flatten(input.props.style)).toEqual(
      expect.objectContaining({
        minHeight: 24,
        paddingVertical: 0,
        textAlignVertical: "top",
      }),
    );
    expect(
      screen.getByLabelText("Send message").props.accessibilityState,
    ).toEqual({ disabled: true });
    expect(
      screen.getByTestId("phosphor-icon-arrow-up", hiddenIconQuery),
    ).toBeTruthy();
    expect(
      StyleSheet.flatten(
        screen.getByTestId("voice-text-primary-action").props.style,
      ).backgroundColor,
    ).toBe(lightColors.surfaceAlt);

    fireEvent.changeText(input, "  Hello Mr Broccoli  ");
    expect(screen.getByLabelText("Send message")).toBeTruthy();
    expect(
      screen.getByTestId("phosphor-icon-arrow-up", hiddenIconQuery),
    ).toBeTruthy();

    fireEvent.press(screen.getByTestId("voice-text-primary-action"));
    expect(onSubmitTextMessage).toHaveBeenCalledWith("Hello Mr Broccoli");
    expect(dismissKeyboard).toHaveBeenCalledTimes(1);
    expect(input.props.value).toBe("  Hello Mr Broccoli  ");
    // The capture pipeline signals acceptance after permission and persistence.
    screen.rerender(
      <MainScreenVoiceStage {...createProps({ onSubmitTextMessage, acceptedDraftVersion: 1 })} />,
    );
    expect(screen.getByPlaceholderText("Type a message").props.value).toBe("");
    dismissKeyboard.mockRestore();
  });

  it("preserves push-to-talk press boundaries on the voice surface", () => {
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          inputMode: "push-to-talk",
          onPressIn,
          onPressOut,
        })}
      />,
    );

    const action = screen.getByTestId("voice-input-surface");
    fireEvent(action, "pressIn");
    fireEvent(action, "pressOut");
    expect(onPressIn).toHaveBeenCalledTimes(1);
    expect(onPressOut).toHaveBeenCalledTimes(1);
  });

  it("treats one tap-to-talk orb tap as one toggle instead of a zero-length hold", () => {
    const onPress = jest.fn();
    const onPressIn = jest.fn();
    const onPressOut = jest.fn();
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({ onPress, onPressIn, onPressOut })}
      />,
    );

    const orb = screen.getByTestId("voice-orb-idle");
    expect(orb.props.onPressIn).toBeUndefined();
    expect(orb.props.onPressOut).toBeUndefined();
    fireEvent.press(orb);

    expect(onPressIn).not.toHaveBeenCalled();
    expect(onPressOut).not.toHaveBeenCalled();
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("does not focus the text composer when a swipe selects it", () => {
    const requestFrame = jest
      .spyOn(global, "requestAnimationFrame")
      .mockImplementation(() => 0);
    const onInputSurfaceChange = jest.fn();
    const screen = renderStage(
      <MainScreenVoiceStage {...createProps({ onInputSurfaceChange })} />,
    );
    fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
      nativeEvent: { layout: { width: 320 } },
    });
    requestFrame.mockClear();
    const { withTiming } = jest.requireMock("react-native-reanimated") as {
      withTiming: jest.Mock;
    };
    withTiming.mockClear();

    const gesture = screen.getByTestId("pan-gesture-detector").props.gesture;
    act(() => {
      gesture.callbacks.onStart();
      gesture.callbacks.onUpdate({ translationX: -220 });
      gesture.callbacks.onEnd({ velocityX: 0 });
    });

    expect(onInputSurfaceChange).toHaveBeenCalledWith("text");
    expect(requestFrame).not.toHaveBeenCalled();
    expect(withTiming).toHaveBeenCalledWith(
      -352,
      { duration: 220 },
      expect.any(Function),
    );
    requestFrame.mockRestore();
  });

  it("does not focus the text composer when an arrow selects it", () => {
    const requestFrame = jest
      .spyOn(global, "requestAnimationFrame")
      .mockImplementation(() => 0);
    const onInputSurfaceChange = jest.fn();
    const screen = renderStage(
      <MainScreenVoiceStage {...createProps({ onInputSurfaceChange })} />,
    );
    fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
      nativeEvent: { layout: { width: 320 } },
    });
    requestFrame.mockClear();
    const { withTiming } = jest.requireMock("react-native-reanimated") as {
      withTiming: jest.Mock;
    };
    withTiming.mockClear();

    fireEvent.press(screen.getByTestId("pager-chevron-right"));

    expect(onInputSurfaceChange).toHaveBeenCalledWith("text");
    expect(requestFrame).not.toHaveBeenCalled();
    expect(withTiming).toHaveBeenCalledWith(
      -352,
      { duration: 220 },
      expect.any(Function),
    );
    requestFrame.mockRestore();
  });

  it.each([
    ["right", [-352, -704, -352, -704, -352]],
    ["left", [352, 0, 352, 0, 352]],
  ] as const)(
    "keeps every repeated %s-arrow page entering from that side",
    (direction, expectedTargets) => {
      const screen = renderStage(<MainScreenVoiceStage {...createProps()} />);
      fireEvent(screen.getByTestId("voice-text-input-viewport"), "layout", {
        nativeEvent: { layout: { width: 320 } },
      });
      const { withTiming } = jest.requireMock("react-native-reanimated") as {
        withTiming: jest.Mock;
      };
      withTiming.mockClear();

      for (const expectedTarget of expectedTargets) {
        fireEvent.press(screen.getByTestId(`pager-chevron-${direction}`));
        expect(withTiming).toHaveBeenLastCalledWith(
          expectedTarget,
          { duration: 220 },
          expect.any(Function),
        );
      }
    },
  );

  it("keeps both pager arrows fully active when the prompt route is disabled", () => {
    const screen = renderStage(
      <MainScreenVoiceStage {...createProps({ disabled: true })} />,
    );

    for (const direction of ["left", "right"] as const) {
      const arrow = screen.getByTestId(`pager-chevron-${direction}`);
      expect(arrow.props.accessibilityState).toEqual({ disabled: false });
      expect(StyleSheet.flatten(arrow.props.style).opacity).toBe(1);
    }

    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    expect(screen.getByPlaceholderText("Type a message")).toBeTruthy();
  });

  it("preserves an unfinished text draft while the pipeline is active", () => {
    const props = createProps();
    const screen = renderStage(<MainScreenVoiceStage {...props} />);
    fireEvent.press(screen.getByTestId("pager-chevron-right"));
    fireEvent.changeText(
      screen.getByPlaceholderText("Type a message"),
      "Keep this draft",
    );

    screen.rerender(
      <MainScreenVoiceStage {...props} isActive visualPhase="thinking" />,
    );
    expect(screen.getByTestId("voice-orb-active")).toBeTruthy();
    expect(
      screen.getByTestId("voice-text-input", {
        includeHiddenElements: true,
      }).props.value,
    ).toBe("Keep this draft");

    screen.rerender(<MainScreenVoiceStage {...props} isActive={false} />);
    expect(screen.getByPlaceholderText("Type a message").props.value).toBe(
      "Keep this draft",
    );
    // On the text page the circle points back: both carets return to voice.
    expect(
      screen.getByTestId("pager-chevron-right").props.accessibilityState,
    ).toEqual({ disabled: false });
    expect(
      screen.getByTestId("pager-chevron-right").props.accessibilityLabel,
    ).toBe("Show voice input");
  });

  it("restores a focused text composer after a layout remount", () => {
    const requestFrame = jest
      .spyOn(global, "requestAnimationFrame")
      .mockImplementation(() => 0);
    let rememberedSurface: "voice" | "text" = "voice";
    let rememberedDraft = "";
    let rememberedFocus = false;
    const firstScreen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          onInputSurfaceChange: (surface: "voice" | "text") => {
            rememberedSurface = surface;
          },
          onTextMessageChange: (text: string) => {
            rememberedDraft = text;
          },
          onTextInputFocusChange: (focused: boolean) => {
            rememberedFocus = focused;
          },
        })}
      />,
    );
    fireEvent.press(firstScreen.getByTestId("pager-chevron-right"));
    const firstInput = firstScreen.getByPlaceholderText("Type a message");
    fireEvent.changeText(firstInput, "Survive rotation");
    fireEvent(firstInput, "focus");
    expect(rememberedFocus).toBe(true);
    firstScreen.unmount();
    requestFrame.mockClear();

    const secondScreen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          initialInputSurface: rememberedSurface,
          initialTextInputFocused: rememberedFocus,
          initialTextMessage: rememberedDraft,
        })}
      />,
    );

    // Restored onto the text page: from here the circle leads back to voice.
    expect(
      secondScreen.getByTestId("pager-chevron-right").props.accessibilityLabel,
    ).toBe("Show voice input");
    expect(
      secondScreen.getByPlaceholderText("Type a message").props.value,
    ).toBe("Survive rotation");
    expect(requestFrame).toHaveBeenCalledTimes(1);

    secondScreen.unmount();
    requestFrame.mockClear();
    renderStage(
      <MainScreenVoiceStage
        {...createProps({
          initialInputSurface: "text",
          initialTextInputFocused: false,
          initialTextMessage: rememberedDraft,
        })}
      />,
    );
    expect(requestFrame).not.toHaveBeenCalled();
    requestFrame.mockRestore();
  });

  it("keeps the orb slot while active and shows recording on its rings", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          recordingStartedAtMs: Date.now(),
          visualPhase: "recording",
        })}
      />,
    );

    expect(
      StyleSheet.flatten(
        screen.getByTestId("voice-text-input-viewport").props.style,
      ),
    ).toEqual(expect.objectContaining({ minHeight: 96 }));
    const orb = screen.getByTestId("voice-orb-active");
    expect(orb).toBeTruthy();
    // Recording reads the track colour, not the wash, and the glyph says what
    // tapping does.
    expect(
      within(orb).getByTestId("phosphor-icon-stop", hiddenIconQuery),
    ).toBeTruthy();
    expect(screen.queryByTestId("active-waveform")).toBeNull();
    expect(
      screen.getByTestId("pager-chevron-layer", hiddenIconQuery).props
        .pointerEvents,
    ).toBe("none");
    expect(
      screen.getByTestId("pager-chevron-left", hiddenIconQuery).props
        .accessibilityState,
    ).toEqual({ disabled: false });
  });

  it("shows the Hands-free silence countdown in the active orb", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          handsFreeSilenceCountdownSeconds: 3,
          handsFreeVoiceActive: false,
          isActive: true,
          statusTitle: "Tap when done",
          visualPhase: "recording",
        })}
      />,
    );

    const orb = screen.getByTestId("voice-orb-active");
    expect(orb.props.accessibilityLabel).toBe("Sends in 3…");
    expect(screen.getByTestId("voice-orb-core-label").props.children).toBe("3");
    expect(
      StyleSheet.flatten(screen.getByTestId("voice-orb-core-label").props.style)
        .color,
    ).toBe(lightColors.danger);
    expect(
      within(orb).queryByTestId("phosphor-icon-stop", hiddenIconQuery),
    ).toBeNull();

    screen.rerender(
      <MainScreenVoiceStage
        {...createProps({
          handsFreeSilenceCountdownSeconds: 3,
          handsFreeVoiceActive: true,
          isActive: true,
          statusTitle: "Tap when done",
          visualPhase: "recording",
        })}
      />,
    );

    expect(screen.queryByTestId("voice-orb-core-label")).toBeNull();
    expect(
      within(screen.getByTestId("voice-orb-active")).getByTestId(
        "phosphor-icon-stop",
        hiddenIconQuery,
      ),
    ).toBeTruthy();
  });

  it("announces voice pipeline phase changes without announcing every ETA tick", () => {
    const announce = jest
      .spyOn(AccessibilityInfo, "announceForAccessibility")
      .mockImplementation(() => undefined);
    // Distinct labels per phase so this test cannot confuse its own
    // announcements with passive effects deferred from an earlier render.
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          statusTitle: "Recording CTA",
          visualPhase: "recording",
        })}
      />,
    );

    expect(announce).not.toHaveBeenCalledWith("Recording CTA");

    screen.rerender(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          statusTitle: "Thinking CTA",
          visualPhase: "thinking",
        })}
      />,
    );

    expect(announce).toHaveBeenCalledWith("Thinking CTA");
    expect(
      announce.mock.calls.filter(([message]) => message === "Thinking CTA"),
    ).toHaveLength(1);
    expect(announce).not.toHaveBeenCalledWith("Recording CTA");
    announce.mockRestore();
  });

  it("continues the recording ring from the actual recording start", () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(20_000);

    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          recordingMaxMs: 10_000,
          recordingStartedAtMs: 15_000,
          visualPhase: "recording",
        })}
      />,
    );

    // 5s into a 10s cap: the ring's progress arc is present alongside
    // its track, drawn in the recording track colour.
    const strokes = screen
      .UNSAFE_getAllByType(Circle)
      .map((circle) => circle.props.stroke);
    expect(strokes).toContain(lightColors.turnTrack);
    expect(strokes).toContain(lightColors.turnInk);
    now.mockRestore();
  });

  it("draws the turn against its estimate and fills red past it", () => {
    const now = jest.spyOn(Date, "now").mockReturnValue(15_000);
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          processingProgress: {
            elapsedMs: 5_000,
            estimatedMs: 10_000,
            learned: true,
            overEstimate: false,
            progress: 0.5,
            sampleCount: 4,
            startedAt: 10_000,
          },
          visualPhase: "thinking",
        })}
      />,
    );

    // Half way through the estimate: the neutral thick ring draws its progress
    // ink over its track. Phase colour belongs to the core, not the ring.
    let strokes = screen
      .UNSAFE_getAllByType(Circle)
      .map((circle) => circle.props.stroke);
    expect(strokes).toContain(lightColors.turnTrack);
    expect(strokes).toContain(lightColors.turnInk);
    expect(strokes).not.toContain(lightColors.phaseThinking);

    // A full estimate past the deadline: the single ring carries the red tail.
    now.mockReturnValue(30_000);
    screen.rerender(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          processingProgress: {
            elapsedMs: 20_000,
            estimatedMs: 10_000,
            learned: true,
            overEstimate: true,
            progress: 1,
            sampleCount: 4,
            startedAt: 10_000,
          },
          visualPhase: "thinking",
        })}
      />,
    );
    strokes = screen
      .UNSAFE_getAllByType(Circle)
      .map((circle) => circle.props.stroke);
    expect(
      strokes.filter((stroke) => stroke === lightColors.danger),
    ).toHaveLength(1);
    now.mockRestore();
  });

  it("uses deterministic isolated-fixture ring values when supplied", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          orbProgressOverride: {
            phaseProgress: 0.25,
            turnProgress: 0.5,
            overtime: 0.75,
          },
          visualPhase: "thinking",
        })}
      />,
    );

    const circles = screen.UNSAFE_getAllByType(Circle);
    expect(
      circles.filter((circle) => circle.props.stroke === lightColors.danger),
    ).toHaveLength(1);
    expect(
      circles
        .filter((circle) => circle.props.stroke === lightColors.danger)
        .every((circle) => Array.isArray(circle.props.strokeDasharray)),
    ).toBe(true);
  });

  it("changes phase color and icon without mounting a second status element", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          visualPhase: "thinking",
        })}
      />,
    );

    expect(
      StyleSheet.flatten(screen.getByTestId("voice-orb-core").props.style)
        .backgroundColor,
    ).toBe(lightColors.phaseThinking);
    // Thinking uses the circuitry glyph from the latest phase vocabulary.
    expect(
      screen.getByTestId("phosphor-icon-circuitry", hiddenIconQuery),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("phosphor-icon-info-circle", hiddenIconQuery),
    ).toBeNull();
    expect(screen.queryByTestId("voice-stage-phase-time")).toBeNull();
    expect(screen.queryByTestId("voice-stage-status-details")).toBeNull();
    expect(screen.queryByTestId("voice-stage-stop-playback")).toBeNull();
    expect(screen.queryByTestId("main-screen-status-strip")).toBeNull();
  });

  it("gives brief request preparation its own color and icon", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          visualPhase: "thinking-briefly",
        })}
      />,
    );

    expect(
      StyleSheet.flatten(screen.getByTestId("voice-orb-core").props.style)
        .backgroundColor,
    ).toBe(lightColors.phaseThinkingBriefly);
    expect(
      screen.getByTestId("phosphor-icon-brain", hiddenIconQuery),
    ).toBeTruthy();
  });

  it("keeps the orb composition in landscape", () => {
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          layout: "landscape",
          maxOrbSize: 150,
          visualPhase: "searching",
        })}
      />,
    );

    expect(screen.getByTestId("voice-orb-active")).toBeTruthy();
    expect(
      screen.getByTestId("phosphor-icon-global", hiddenIconQuery),
    ).toBeTruthy();
  });

  it("keeps pause and resume on the orb while speaking", () => {
    const onPress = jest.fn();
    const screen = renderStage(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          onPress,
          visualPhase: "speaking",
        })}
      />,
    );

    expect(
      screen.getByTestId("phosphor-icon-pause", hiddenIconQuery),
    ).toBeTruthy();
    fireEvent.press(screen.getByTestId("voice-orb-active"));
    expect(onPress).toHaveBeenCalledTimes(1);

    screen.rerender(
      <MainScreenVoiceStage
        {...createProps({
          isActive: true,
          onPress,
          playbackPaused: true,
          visualPhase: "speaking",
        })}
      />,
    );
    // Holding playback reverses the pending action, so the glyph has to follow
    // the label from pause to resume. The phase stays `speaking` throughout.
    expect(
      screen.getByTestId("phosphor-icon-play", hiddenIconQuery),
    ).toBeTruthy();
    expect(
      screen.queryByTestId("phosphor-icon-pause", hiddenIconQuery),
    ).toBeNull();

    // The stop and barge-in actions moved to the satellites row, which the
    // workspace owns; the stage no longer mounts them.
    expect(screen.queryByTestId("voice-stage-stop-playback")).toBeNull();
    expect(screen.queryByTestId("voice-stage-interrupt-playback")).toBeNull();
  });
});
