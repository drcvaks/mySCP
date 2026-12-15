import { Redirect } from "expo-router";
import { useAuthState } from "../src/state/AuthState";
import { Screen } from "../src/shared/components";
import { OfficialMaterialEditor } from "../src/shared/OfficialMaterialEditor";
export default function OfficialMaterialEditorScreen() {
  const { profile, session, loading } = useAuthState();
  if (loading) return null;
  if (!session) return <Redirect href="/auth" />;
  if (!profile) return null;
  if (profile.role !== "global_admin") return <Redirect href="/(tabs)/dashboard" />;
  return <Screen title="Edit Official Material" eyebrow="Global Admin"><OfficialMaterialEditor /></Screen>;
}
