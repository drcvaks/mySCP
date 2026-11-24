import { createContext, PropsWithChildren, useContext, useEffect, useState } from "react";
import { useAuthState } from "../state/AuthState";
import type { ContentPackage } from "./contentPackage";

interface ReviewSession { package: ContentPackage; filename: string; draftId?: string }
interface SessionValue { temporary: ReviewSession | null; setTemporary: (value: ReviewSession | null) => void }
const Context = createContext<SessionValue | null>(null);

export function ContentImportReviewProvider({ children }: PropsWithChildren) {
  const { profile,session } = useAuthState();
  const owner = profile?.role === "global_admin" && profile.id===session?.user.id ? profile.id : null;
  const [stored,setStored] = useState<{owner: string; value: ReviewSession} | null>(null);
  useEffect(()=>{setStored(previous=>previous?.owner===owner ? previous : null);},[owner]);
  return <Context.Provider value={{
    temporary: owner && stored?.owner===owner ? stored.value : null,
    setTemporary: value=>{
      if(value && !owner)throw new Error("Global Admin access required.");
      setStored(value && owner ? {owner,value} : null);
    }
  }}>{children}</Context.Provider>;
}

export function useContentImportReviewSession() {
  const value = useContext(Context);
  if(!value)throw new Error("Content import review provider is missing.");
  return value;
}
