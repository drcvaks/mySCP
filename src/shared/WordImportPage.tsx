import { Text, View } from "react-native";
import { Button } from "./components";
import { useRouter } from "expo-router";
export default function WordImportPage() {
  const router=useRouter();
  return <View style={{padding:24,gap:16}}><Text>Open Global Admin on the website to import Word documents.</Text>
    <Button label="Back to Global Admin" onPress={()=>router.replace("/(tabs)/global-admin")}/></View>;
}
