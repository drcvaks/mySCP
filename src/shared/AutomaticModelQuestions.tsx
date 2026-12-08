import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { Button, Card, MetaText, Pill, Row, styles } from "./components";
import { theme } from "./theme";

export function AutomaticModelQuestions({enabled,pending,programName,week,questions,onChange}:{
  enabled:boolean|null;pending:boolean;programName:string;week:number;questions:{id:string;prompt:string}[];
  onChange:(enabled:boolean)=>void;
}) {
  const [expanded,setExpanded]=useState(false);
  return <Card>
    <Row>
      <Pressable accessibilityRole="checkbox" accessibilityLabel="Automatically include official model questions"
        accessibilityState={{checked:enabled===true,disabled:pending||enabled===null}}
        disabled={pending||enabled===null} onPress={()=>onChange(!enabled)}
        style={({pressed})=>({flexDirection:"row",alignItems:"center",gap:10,flex:1,minWidth:200,
          paddingVertical:6,opacity:pending||enabled===null ? 0.5 : pressed ? 0.75 : 1})}>
        <Ionicons name={enabled?"checkbox":"square-outline"} size={25} color={enabled?theme.colors.primary:theme.colors.muted}/>
        <Text style={[styles.body,{fontWeight:"700",flex:1}]}>Automatically include official model questions</Text>
      </Pressable>
      <Pill label={pending?"Saving...":enabled===null?"Unavailable":enabled?"On":"Off"} tone={enabled?"success":"neutral"}/>
    </Row>
    <MetaText>{programName} · All weeks · {questions.length} automatic questions in Week {week}</MetaText>
    <View><Text style={styles.muted}>{enabled===null
      ?"This setting requires the automatic model questions database update."
      :"Turning this off hides automatic questions for all weeks. Questions you explicitly publish stay visible; previous answers are retained."}</Text></View>
    {questions.length ? <View style={{alignItems:"flex-start"}}>
      <Button label={expanded?"Hide automatic questions":"View automatic questions"}
        icon={expanded?"chevron-up-outline":"chevron-down-outline"} variant="ghost" onPress={()=>setExpanded(!expanded)}/>
    </View> : null}
    {expanded && questions.length ? <ScrollView style={{maxHeight:180}} nestedScrollEnabled>
      <View style={{gap:10}}>{questions.map((q,i)=><Text key={q.id} style={styles.body}>{i+1}. {q.prompt}</Text>)}</View>
    </ScrollView> : null}
  </Card>;
}
