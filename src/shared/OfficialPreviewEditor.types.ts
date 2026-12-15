import type { OfficialCorrectionState } from "./officialCorrections";
export interface OfficialPreviewEditorProps {
  value: OfficialCorrectionState;
  language: "en" | "he";
  sessionKey: string;
  disabled: boolean;
  onChange: (value: OfficialCorrectionState) => void;
  onBusyChange?: (busy: boolean) => void;
}
