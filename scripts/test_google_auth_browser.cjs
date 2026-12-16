const path=require('node:path'), assert=require('node:assert/strict');
const {bundle}=require('./bm_archive_review_browser_bundle.cjs');
const {chromium}=require('../tmp/webkit-tests/node_modules/playwright');
const root=path.resolve(__dirname,'..');
const js=bundle({entry:`import React from 'react';import {createRoot} from 'react-dom/client';import AuthScreen from '../app/auth';createRoot(document.getElementById('app')).render(<AuthScreen/>);`,overrides:[
 [path.join(root,'src/data/myScpBrandLogos.ts'),`exports.MY_SCP_HERO_LOGO_URI=require('./myScpBrandLogos.json').heroLogoUri;`],
 ['expo-router',`exports.useLocalSearchParams=()=>({bmThread:'70a993a2-7668-4775-aa46-7ac82117d35b'});exports.Redirect=()=>null;`],
 ['react-native-safe-area-context',`const React=require('react');exports.SafeAreaView=({children,style})=>React.createElement('div',{style:{flex:1}},children);`],
 ['expo-linking',`exports.createURL=()=>'/auth';`],
 [path.join(root,'src/shared/components.tsx'),`import React from 'react';import {View,Text,Pressable} from 'react-native';export const styles={muted:{fontSize:13}};export const Card=({children})=><View style={{gap:12,padding:16}}>{children}</View>;export const SectionTitle=({children})=><Text>{children}</Text>;export const Button=({label,onPress,disabled})=><Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress} style={{padding:12,borderWidth:1,borderColor:'#bbc9e0',borderRadius:6}}><Text>{label}</Text></Pressable>;export const StatusBanner=({message})=>message?<Text>{message}</Text>:null;export const SegmentedTabs=({items,onChange})=><View style={{flexDirection:'row',gap:10}}>{items.map(i=><Button key={i.key} label={i.label} onPress={()=>onChange(i.key)}/>)}</View>;`],
 [path.join(root,'src/state/AuthState.tsx'),`exports.useAuthState=()=>({session:null,loading:false,passwordRecovery:false,error:null,signInWithGoogle:async thread=>{window.calls.push(['google',thread]);return 'Google is not configured for this test.';},signIn:async(email,password)=>{window.calls.push(['password',email,password]);return 'Test sign-in';},signUp:async()=>null,resetPassword:async()=>null});`]
]});
(async()=>{const browser=await chromium.launch({channel:'msedge',headless:true});try{for(const width of [1280,390]){
 const page=await browser.newPage({viewport:{width,height:900},isMobile:width<500,hasTouch:width<500});const errors=[];page.on('pageerror',e=>{errors.push(e.message);console.error('Page error: '+e.message);});
 await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>html,body,#app{height:100%;margin:0}</style><div id="app"></div>');await page.evaluate(()=>{window.calls=[]});await page.addScriptTag({content:js});
 const google=page.getByRole('button',{name:'Continue with Google',exact:true});await google.click();await page.getByText('Google is not configured for this test.',{exact:true}).waitFor();
 assert.equal((await page.evaluate(()=>window.calls))[0][1],'70a993a2-7668-4775-aa46-7ac82117d35b');
 await page.getByPlaceholder('Email',{exact:true}).fill('existing@example.org');await page.getByPlaceholder('Password',{exact:true}).fill('password123');
 await page.getByRole('button',{name:'Sign In',exact:true}).last().click();await page.getByText('Test sign-in',{exact:true}).waitFor();assert.equal((await page.evaluate(()=>window.calls))[1][0],'password');
 await page.getByRole('button',{name:'Create an Account',exact:true}).click();assert.equal(await google.count(),1);assert.equal(await page.getByPlaceholder('First name',{exact:true}).count(),1);
 assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
 await page.screenshot({path:path.join(root,'tmp/google-sign-in-'+width+'.png'),fullPage:true});await page.close();
 }console.log('PASS desktop/mobile auth screen: Google in both modes, preserved email/password form, errors visible, shared-thread context and no horizontal overflow.');
 if(process.argv.includes('--live'))for(const width of [1280,390]){
  const base=process.argv.find(arg=>arg.startsWith('--url='))?.slice(6)||'http://127.0.0.1:8081';
  const page=await browser.newPage({viewport:{width,height:900}});await page.goto(base+'/auth',{waitUntil:'domcontentloaded',timeout:90000});
  try { await page.getByRole('button',{name:'Continue with Google',exact:true}).waitFor({timeout:90000}); }
  catch(error){await page.screenshot({path:path.join(root,'tmp/google-auth-live-error.png'),fullPage:true});console.error((await page.locator('body').innerText()).slice(0,1000));throw error;}
  assert.equal(await page.getByPlaceholder('Email',{exact:true}).count(),1);assert.equal(await page.getByPlaceholder('Password',{exact:true}).count(),1);
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await page.screenshot({path:path.join(root,'tmp/google-sign-in-live-'+width+'.png'),fullPage:true});await page.close();
 }if(process.argv.includes('--live'))console.log('PASS actual Expo auth page with real components at desktop/mobile widths (no login submitted).');
 }finally{await browser.close();}})().catch(e=>{console.error(e.message);process.exitCode=1;});
