import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Ionicons } from "@expo/vector-icons";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AccountMenu } from "./AccountMenu";
import { BmActionButton } from "./BmActionButton";
import { Button, MetaText, Row, SearchField, SectionTitle, SegmentedTabs, StatusBanner } from "./components";
import { ImportDocument } from "./ImportDocument";
import { chunkDisplayCode } from "./chunkLabels";
import { ContentImportRow, ContentPackage, previewContentDocument } from "./contentPackage";
import { theme } from "./theme";

const categories = [
  {key:"notes",label:"Review Notes",icon:"document-text-outline"},
  {key:"qa",label:"Q&A",icon:"help-circle-outline"},
  {key:"source",label:"Source Sheets",icon:"images-outline"}
] as const;
type Category = typeof categories[number]["key"];
const compare = (a:string,b:string)=>a.localeCompare(b,"en",{numeric:true,sensitivity:"base"});
export function contentReviewSections(pkg:ContentPackage,category:Category,query="") {
  const search=query.trim().toLowerCase();
  const groups=new Map<string,{key:string;title:string;chunks:ContentImportRow[]}>();
  for(const c of pkg.chunks){
    if(c.source_type!==category || (search && ![c.chunk_code,c.chunk_title,c.section_key,c.section_title].join(" ").toLowerCase().includes(search)))continue;
    const group=groups.get(c.section_key)??{key:c.section_key,title:c.section_title,chunks:[]};
    group.chunks.push(c);groups.set(c.section_key,group);
  }
  return [...groups.values()].sort((a,b)=>compare(a.key,b.key)).map(group=>({...group,
    chunks:group.chunks.sort((a,b)=>a.sort_order-b.sort_order||compare(a.chunk_code,b.chunk_code))}));
}

export function ContentImportReviewWorkspace({pkg,filename,busy,message,tone,controls,onBack}:{
  pkg:ContentPackage|null;filename:string;busy:boolean;message:string;tone:"info"|"success"|"error";
  controls:ReactNode;onBack:()=>void;
}) {
  const {width,height}=useWindowDimensions();
  const wide=width>=980 || width>=760 && width>height;
  const short=height<600;
  const [category,setCategory]=useState<Category>("notes");
  const [selected,setSelected]=useState("");
  const [query,setQuery]=useState("");
  const [expanded,setExpanded]=useState<Set<string>>(new Set());
  const [navigatorOpen,setNavigatorOpen]=useState(false);
  const [wholeSection,setWholeSection]=useState(false);
  const [controlsOpen,setControlsOpen]=useState(false);
  const reading=useRef<ScrollView>(null);
  useEffect(()=>{
    setSelected(pkg?.chunks[0]?.chunk_code??"");setCategory(pkg?.chunks[0]?.source_type??"notes");
    setWholeSection(false);setQuery("");setExpanded(new Set());
    reading.current?.scrollTo({y:0,animated:false});
  },[pkg]);
  const current=pkg?.chunks.find(c=>c.chunk_code===selected);
  const activeCategory=current?.source_type??category;
  const sections=useMemo(()=>pkg?contentReviewSections(pkg,activeCategory,query):[],[pkg,activeCategory,query]);
  const allRows=sections.flatMap(s=>s.chunks);
  const position=allRows.findIndex(c=>c.chunk_code===current?.chunk_code);
  const visible=useMemo(()=>{
    if(!pkg || !current)return [];
    return wholeSection ? contentReviewSections(pkg,current.source_type).find(s=>s.key===current.section_key)?.chunks??[current] : [current];
  },[pkg,current,wholeSection]);
  const documents=useMemo(()=>pkg?visible.map(c=>({chunk:c,document:previewContentDocument(pkg,c.chunk_code)})):[],[pkg,visible]);
  function choose(code:string){
    const next=pkg?.chunks.find(c=>c.chunk_code===code);
    if(!next)return;
    setSelected(code);setCategory(next.source_type);setQuery("");setWholeSection(false);setNavigatorOpen(false);
    reading.current?.scrollTo({y:0,animated:false});
  }
  const mode=<SegmentedTabs items={[{key:"chunk",label:"Chunk"},{key:"section",label:"Full Section"}]} stacked={false}
    value={wholeSection?"section":"chunk"} onChange={next=>{setWholeSection(next==="section");reading.current?.scrollTo({y:0,animated:false});}}/>;
  const arrows=<>
    <BmActionButton label="Previous chunk" description="View the previous material chunk." icon="chevron-back"
      disabled={position<=0} onPress={()=>choose(allRows[position-1].chunk_code)}/>
    <BmActionButton label="Next chunk" description="View the next material chunk." icon="chevron-forward"
      disabled={position<0||position>=allRows.length-1} onPress={()=>choose(allRows[position+1].chunk_code)}/>
  </>;
  const navigator=<View style={s.navigator} testID="import-review-navigator">
    <SearchField placeholder="Search titles or codes" value={query} onChangeText={setQuery}/>
    <ScrollView style={s.flex} contentContainerStyle={{paddingBottom:16}} keyboardShouldPersistTaps="handled">
      {!sections.length?<MetaText>No matching material.</MetaText>:null}
      {sections.map(group=>{
        const key=activeCategory+":"+group.key;
        const open=!!query || expanded.has(key) || (!expanded.has("closed:"+key) && current?.section_key===group.key);
        return <View key={key} style={s.folder}>
          <Pressable accessibilityRole="button" accessibilityLabel={"Section "+group.key+": "+group.title}
            accessibilityState={{expanded:open}} onPress={()=>setExpanded(old=>{
              const next=new Set(old);
              if(open){next.delete(key);next.add("closed:"+key);}else{next.add(key);next.delete("closed:"+key);}
              return next;
            })} style={({pressed})=>[s.folderHeading,pressed&&s.pressed]}>
            <Ionicons name={open?"chevron-down":"chevron-forward"} size={15} color={theme.colors.muted}/>
            <Ionicons name={open?"folder-open-outline":"folder-outline"} size={19} color={theme.colors.accentText}/>
            <Text style={s.folderTitle}>{group.key} - {group.title}</Text><Text style={s.count}>{group.chunks.length}</Text>
          </Pressable>
          {open?group.chunks.map(c=><Pressable key={c.chunk_code} accessibilityRole="button"
            accessibilityLabel={"View "+chunkDisplayCode(c.chunk_code)+": "+c.chunk_title} accessibilityState={{selected:c.chunk_code===current?.chunk_code}}
            onPress={()=>choose(c.chunk_code)} style={({pressed})=>[s.chunk,c.chunk_code===current?.chunk_code&&s.selected,pressed&&s.pressed]}>
            <Text style={[s.code,c.chunk_code===current?.chunk_code&&s.selectedText]}>{chunkDisplayCode(c.chunk_code)}</Text>
            <Text style={[s.chunkTitle,c.chunk_code===current?.chunk_code&&s.selectedText]}>{c.chunk_title}</Text>
          </Pressable>):null}
        </View>;
      })}
    </ScrollView>
  </View>;
  return <SafeAreaView style={s.root} testID="content-import-review">
    <View style={[s.header,short&&{paddingVertical:8}]}>
      {short?<Row>
        <BmActionButton label="Global Admin" description="Return to Global Admin." icon="arrow-back" disabled={busy} onPress={onBack}/>
        <View style={{flex:1,minWidth:0}}>
          <Text accessibilityRole="header" style={[s.heading,{fontSize:18,lineHeight:22}]}>Import Review</Text>
          <Text numberOfLines={1} style={[s.workbook,{fontSize:13,lineHeight:18}]}>{pkg?.workbook_title??"Official Content Library"}</Text>
          {pkg?<MetaText>{pkg.program_id} - English</MetaText>:null}
        </View>
        <AccountMenu/>
      </Row>:<>
      <Row>
        <Button label="Global Admin" icon="arrow-back" variant="secondary" disabled={busy} onPress={onBack}/>
        <View style={{flex:1}}/><AccountMenu/>
      </Row>
      <View style={{gap:2}}><Text accessibilityRole="header" style={s.heading}>Import Review</Text>
        <Text numberOfLines={2} style={s.workbook}>{pkg?.workbook_title??"Official Content Library"}</Text>
        {pkg?<MetaText>{pkg.program_id} - English - {filename}</MetaText>:null}
      </View>
      </>}
    </View>
    {message?<ScrollView style={s.notice}><StatusBanner message={message} tone={tone}/></ScrollView>:null}
    {pkg?<View style={[s.toolbar,short&&{paddingVertical:4}]}>
      <SegmentedTabs items={categories.map(c=>({...c,
        label:width<600?(c.key==="notes"?"Notes":c.key==="source"?"Sources":c.label):c.label,
        icon:width<600?undefined:c.icon,count:pkg.chunks.filter(row=>row.source_type===c.key).length}))} value={activeCategory} onChange={next=>{
        const first=contentReviewSections(pkg,next)[0]?.chunks[0];
        if(first)choose(first.chunk_code);else{setCategory(next);setSelected("");}
      }}/>
    </View>:null}
    {pkg && current?<View style={[s.workspace,!wide&&s.workspaceCompact]}>
      {wide?<View style={[s.rail,{width:width<980?250:300}]}>{navigator}</View>:null}
      <View style={s.reader}>
        {wide?<View style={[s.readingTools,short&&{padding:6}]}><View style={{flex:1,minWidth:120}}>{mode}</View>{arrows}</View>
          :<View style={[s.readingTools,{flexDirection:"column",alignItems:"stretch"}]}>
            <Row><Button label={navigatorOpen?"Hide Sections":"Sections"} icon="list-outline" variant="secondary"
              onPress={()=>setNavigatorOpen(value=>!value)}/><View style={{flex:1}}/>{arrows}</Row>
            {mode}
          </View>}
        {!wide&&navigatorOpen?<View style={[s.mobileNavigator,{height:Math.min(260,height*0.32)}]}>{navigator}</View>:null}
        <ScrollView ref={reading} testID="import-review-reading" style={s.flex} contentContainerStyle={[s.paperArea,short&&{padding:6}]} keyboardShouldPersistTaps="handled">
          {documents.map(({chunk:c,document})=><View key={c.chunk_code} style={[s.paper,short&&{padding:10,gap:4}]} testID="import-review-chunk">
            <MetaText>{chunkDisplayCode(c.chunk_code)}{c.official_shiur_number?" - Shiur "+c.official_shiur_number:""}</MetaText>
            <SectionTitle>{c.chunk_title}</SectionTitle>
            {c.chunk_summary && c.chunk_summary!==c.chunk_title?<MetaText>{c.chunk_summary}</MetaText>:null}
            <MetaText>{c.source_file_name}</MetaText>
            <ImportDocument blocks={document.blocks} footnotes={document.footnotes} language="en" contentPadding={short?0:16}/>
            {pkg.links.some(l=>l.parent===c.chunk_code)?<View style={s.related}>
              <MetaText>Related Material</MetaText>
              <Row>{pkg.links.filter(l=>l.parent===c.chunk_code).map(l=><Button key={l.related+l.relation_type}
                label={chunkDisplayCode(l.related)} variant="secondary" icon="link-outline" onPress={()=>choose(l.related)}/>)}</Row>
            </View>:null}
          </View>)}
        </ScrollView>
      </View>
    </View>:<View style={s.empty}>{busy?<ActivityIndicator color={theme.colors.primary}/>:<MetaText>{pkg?"No matching material.":"No package selected."}</MetaText>}</View>}
    {pkg?<View style={[s.footer,short&&{padding:6}]}>
      {height<600?<Button label={controlsOpen?"Hide Review Controls":"Review Controls"} icon="shield-checkmark-outline"
        variant="secondary" onPress={()=>setControlsOpen(value=>!value)}/>:null}
      {height>=600||controlsOpen?<ScrollView style={{maxHeight:height<600?height*0.4:220}} contentContainerStyle={{gap:8}}>
        {controls}
      </ScrollView>:null}
    </View>:null}
  </SafeAreaView>;
}

const s=StyleSheet.create({
  root:{flex:1,minHeight:0,backgroundColor:theme.colors.background},
  flex:{flex:1,minHeight:0},
  header:{paddingHorizontal:20,paddingVertical:12,gap:10,backgroundColor:theme.colors.surface,borderBottomWidth:1,borderColor:theme.colors.border},
  heading:{fontSize:23,lineHeight:29,fontWeight:"800",color:theme.colors.primary,letterSpacing:0},
  workbook:{fontSize:16,lineHeight:22,fontWeight:"600",color:theme.colors.ink},
  notice:{paddingHorizontal:16,paddingTop:6,maxHeight:110,flexGrow:0,flexShrink:0},
  toolbar:{paddingHorizontal:16,paddingVertical:8,backgroundColor:theme.colors.surface},
  workspace:{flex:1,minHeight:0,flexDirection:"row",borderTopWidth:1,borderColor:theme.colors.border},
  workspaceCompact:{flexDirection:"column"},
  rail:{flexShrink:0,borderRightWidth:1,borderColor:theme.colors.border,backgroundColor:theme.colors.surface},
  navigator:{flex:1,minHeight:0,padding:12,gap:10},
  folder:{borderBottomWidth:1,borderColor:theme.colors.border,paddingVertical:5},
  folderHeading:{flexDirection:"row",alignItems:"center",gap:7,paddingVertical:10,minHeight:44},
  folderTitle:{flex:1,fontSize:13,lineHeight:19,fontWeight:"700",color:theme.colors.ink},
  count:{fontSize:12,color:theme.colors.muted},
  chunk:{flexDirection:"row",alignItems:"flex-start",gap:8,paddingVertical:10,paddingHorizontal:8,borderRadius:6,minHeight:42},
  code:{minWidth:26,fontSize:12,lineHeight:18,fontWeight:"700",color:theme.colors.primary},
  chunkTitle:{flex:1,fontSize:13,lineHeight:19,color:theme.colors.ink},
  selected:{backgroundColor:theme.colors.primary},
  selectedText:{color:theme.colors.onPrimary},
  pressed:{opacity:0.75},
  reader:{flex:1,minWidth:0,minHeight:0},
  readingTools:{flexDirection:"row",flexWrap:"wrap",gap:8,alignItems:"center",padding:10,borderBottomWidth:1,borderColor:theme.colors.border,backgroundColor:theme.colors.surface},
  mobileNavigator:{borderBottomWidth:1,borderColor:theme.colors.border,backgroundColor:theme.colors.surface,flexShrink:1},
  paperArea:{padding:12,gap:16},
  paper:{width:"100%",maxWidth:960,alignSelf:"center",backgroundColor:theme.colors.surface,padding:16,gap:8,borderRadius:6},
  related:{borderTopWidth:1,borderColor:theme.colors.border,paddingTop:12,gap:6},
  footer:{padding:12,borderTopWidth:1,borderColor:theme.colors.border,backgroundColor:theme.colors.surface,gap:6,flexShrink:0},
  empty:{flex:1,alignItems:"center",justifyContent:"center"}
});
