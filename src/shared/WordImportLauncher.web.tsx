import { useRouter } from "expo-router";
import { Button } from "./components";
export function WordImportLauncher() {
  const router=useRouter();
  return <Button label="Import Word Documents" icon="document-text-outline" onPress={()=>router.push("/word-import")}/>;
}
