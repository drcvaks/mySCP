import type { SupabaseClient } from "@supabase/supabase-js";

export function authReturnUrl(base: string, bmThread?: string) {
  const url = new URL(base);
  if (bmThread && /^[0-9a-f-]{36}$/i.test(bmThread)) url.searchParams.set("bmThread", bmThread);
  return url.toString();
}

export function isAuthReturn(url: URL, webOrigin?: string) {
  if (webOrigin) return url.origin === webOrigin && ["/auth", "/"].includes(url.pathname);
  return url.protocol === "myscp:" && (url.hostname === "auth" && url.pathname === "" || !url.hostname && url.pathname === "/auth")
    || /^(exp|exps):$/.test(url.protocol) && url.pathname === "/--/auth";
}

// Native browser completion and Linking can deliver the same one-use code together.
export function createAuthLinkHandler(auth: Pick<SupabaseClient["auth"], "exchangeCodeForSession" | "setSession">, webOrigin?: string) {
  const handled = new Map<string, Promise<{ recovery: boolean; handled: boolean }>>();
  return (raw: string | null): Promise<{ recovery: boolean; handled: boolean }> => {
    if (!raw) return Promise.resolve({ recovery: false, handled: false });
    let url: URL;
    try { url = new URL(raw); } catch { return Promise.resolve({ recovery: false, handled: false }); }
    if (!isAuthReturn(url, webOrigin)) return Promise.resolve({ recovery: false, handled: false });
    const hash = new URLSearchParams(url.hash.slice(1));
    const param = (key: string) => url.searchParams.get(key) ?? hash.get(key);
    if (param("error") || param("error_description")) return Promise.reject(new Error("Google sign-in or the account link was not completed. Please try again, or sign in with email and password."));
    const code = param("code"), access = param("access_token"), refresh = param("refresh_token");
    if (!code && !(access && refresh)) return Promise.resolve({ recovery: false, handled: false });
    const key = code ? `code:${code}` : `tokens:${access}:${refresh}`;
    const existing = handled.get(key);
    if (existing) return existing;
    const pending = (async () => {
      const result = code ? await auth.exchangeCodeForSession(code) : await auth.setSession({ access_token: access!, refresh_token: refresh! });
      if (result.error) throw result.error;
      return { recovery: param("type") === "recovery" || ("redirectType" in result.data && result.data.redirectType === "recovery"), handled: true };
    })();
    handled.set(key, pending);
    return pending;
  };
}
