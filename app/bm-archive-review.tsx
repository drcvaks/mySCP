import { Redirect } from "expo-router";
import { useAuthState } from "../src/state/AuthState";
import { Screen } from "../src/shared/components";
import { BmArchiveReviewAdmin } from "../src/shared/BmArchiveReviewAdmin";
export default function ArchiveReviewScreen() {
 const {profile}=useAuthState();
 if(!profile)return null;
 if(profile.role!=="global_admin")return <Redirect href="/(tabs)/dashboard"/>;
 return <Screen title="Beis Midrash Archive Review" eyebrow="Global Admin"><BmArchiveReviewAdmin/></Screen>;
}
