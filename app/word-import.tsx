import { Redirect } from "expo-router";
import { ActivityIndicator, View } from "react-native";
import { useAuthState } from "../src/state/AuthState";
import WordImportPage from "../src/shared/WordImportPage";
export default function WordImportRoute() {
  const {profile,session,loading}=useAuthState();
  if(loading || (session && profile && profile.id!==session.user.id))return <View><ActivityIndicator/></View>;
  if(!session || !profile)return <Redirect href="/auth"/>;
  if(profile.role!=="global_admin")return <Redirect href="/(tabs)/dashboard"/>;
  return <WordImportPage key={profile.id}/>;
}
