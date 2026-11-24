import { Redirect, useLocalSearchParams } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useAuthState } from "../src/state/AuthState";
import { ContentImportReviewPage } from "../src/shared/ContentLibraryImport";
import { theme } from "../src/shared/theme";

export default function ImportReviewRoute() {
  const {profile,session,loading}=useAuthState();
  const {draft}=useLocalSearchParams<{draft?:string}>();
  if(loading || (session && profile && profile.id!==session.user.id))return <View style={{flex:1,alignItems:"center",justifyContent:"center"}}>
    <ActivityIndicator color={theme.colors.primary}/>
  </View>;
  if(!session || !profile)return <Redirect href="/auth"/>;
  if(profile.role!=="global_admin")return <Redirect href="/(tabs)/dashboard"/>;
  if(draft!==undefined && (typeof draft!=="string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(draft)))
    return <Redirect href="/(tabs)/global-admin"/>;
  return <ContentImportReviewPage draftId={draft}/>;
}
