import { Pressable, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import type { BmChunk } from "./beisMidrash";
import { bmMaterialLabel } from "./bmMaterialLabels";
import { globalStyles, theme } from "./theme";

export function BmMaterialButton({ chunk, onPress }: { chunk: BmChunk; onPress: () => void }) {
  const label = bmMaterialLabel(chunk);
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed, focused }: { pressed: boolean; focused?: boolean }) => [
      globalStyles.button, globalStyles.buttonSecondary,
      { maxWidth: "100%", flexShrink: 1, minHeight: 36, paddingVertical: 7, paddingHorizontal: 12 },
      pressed ? { opacity: 0.88 } : null, focused ? theme.focusRing : null
    ]}>
    <Ionicons name="document-text-outline" size={15} color={theme.colors.ink} style={{ flexShrink: 0 }} />
    <Text style={[globalStyles.buttonText, globalStyles.buttonSecondaryText, { flexShrink: 1 }]}>{label}</Text>
  </Pressable>;
}
