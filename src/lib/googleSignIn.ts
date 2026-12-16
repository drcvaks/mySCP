import { Platform } from "react-native";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { supabase } from "./supabase";
import { authReturnUrl, createAuthLinkHandler } from "./authLinks";

export const completeAuthLink = createAuthLinkHandler(supabase.auth,
  Platform.OS === "web" && typeof window !== "undefined" ? window.location.origin : undefined);

export async function signInWithGoogle(bmThread?: string) {
  if (Platform.OS !== "web" && Constants.appOwnership === "expo") {
    throw new Error("Google sign-in needs an installed mySCP build. In Expo Go, use email/password or sign in on scplearning.com.");
  }
  const redirectTo = authReturnUrl(Platform.OS === "web" ? `${window.location.origin}/auth` : "myscp://auth", bmThread);
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } }
  });
  if (error) throw error;
  if (!data.url) throw new Error("Google sign-in is not configured yet. Please use email and password.");
  if (Platform.OS === "web") {
    window.location.assign(data.url);
  } else {
    const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
    if (result.type === "success") await completeAuthLink(result.url);
  }
}
