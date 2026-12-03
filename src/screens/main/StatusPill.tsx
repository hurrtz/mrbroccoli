import React from "react";
import { StyleSheet, View } from "react-native";
import Animated, { FadeIn, FadeOut, LinearTransition } from "react-native-reanimated";

import { ProviderIcon } from "../../components/ProviderIcon";
import { useReducedMotion } from "../../hooks/useReducedMotion";
import { getStatusPillColors } from "../../theme/colors";
import { useTheme } from "../../theme/ThemeContext";
import type { VoiceVisualPhase } from "../../types";
import type { OrbActivity } from "./statusSelectors";

const DURATION = 150;
const pulse = {
  animationName: {
    from: { opacity: 1, transform: [{ scale: 1 }] },
    "50%": { opacity: 0.35, transform: [{ scale: 0.75 }] },
    to: { opacity: 1, transform: [{ scale: 1 }] },
  },
  animationDuration: 1100,
  animationTimingFunction: "ease-in-out",
  animationIterationCount: "infinite",
} as const;

export function StatusPill({
  activity, phase, spokenStatus, rtl, onHeightChange,
}: {
  activity?: OrbActivity;
  phase: VoiceVisualPhase;
  spokenStatus: string;
  rtl: boolean;
  onHeightChange: (height: number) => void;
}) {
  const { colors, isDark } = useTheme();
  // Keep the marker still until the OS motion preference is available.
  const reducedMotion = useReducedMotion(true);
  const { phaseColor, ink, tint } = getStatusPillColors(phase, colors, isDark);
  const transition = reducedMotion ? undefined : {
    entering: FadeIn.duration(DURATION),
    exiting: FadeOut.duration(DURATION),
  };
  const provider = activity?.provider;
  return (
    <Animated.View
      accessible={Boolean(activity)}
      accessibilityLabel={spokenStatus || undefined}
      accessibilityElementsHidden={!activity}
      importantForAccessibility={activity ? "yes" : "no-hide-descendants"}
      layout={reducedMotion ? undefined : LinearTransition.duration(DURATION)}
      onLayout={(event) => onHeightChange(event.nativeEvent.layout.height)}
      style={[
        styles.pill,
        {
          direction: rtl ? "rtl" : "ltr",
          backgroundColor: activity ? tint : "transparent",
          transitionProperty: "backgroundColor",
          transitionDuration: reducedMotion ? 0 : DURATION,
        },
      ]}
      testID="orb-activity"
    >
      {activity ? (
        <Animated.View style={activity.busy && !reducedMotion ? pulse : undefined} testID="orb-activity-marker">
          <Animated.View key={`${phaseColor}-${provider ?? "dot"}`} {...transition}>
            {provider && provider !== "device" ? (
              <ProviderIcon provider={provider} color={ink} size="inline" />
            ) : (
              <View style={[styles.dot, { backgroundColor: phaseColor }]} testID="orb-activity-dot" />
            )}
          </Animated.View>
        </Animated.View>
      ) : null}
      <Animated.Text
        key={activity?.label ?? ""}
        {...transition}
        numberOfLines={1}
        style={[
          styles.label,
          { color: ink, transitionProperty: "color", transitionDuration: reducedMotion ? 0 : DURATION },
        ]}
      >
        {activity?.label ?? "\u00a0"}
      </Animated.Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  pill: {
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    flexDirection: "row",
    gap: 8,
    minHeight: 32,
    maxWidth: "100%",
    paddingStart: 11,
    paddingEnd: 14,
    paddingVertical: 6,
    borderRadius: 999,
  },
  label: { fontSize: 14, fontWeight: "600", lineHeight: 20, flexShrink: 1 },
  dot: { width: 8, height: 8, borderRadius: 4 },
});
