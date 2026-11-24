const {spawn}=require("node:child_process");
const fs=require("node:fs");
for(const file of [".env.local",".env"]) {
  if(fs.existsSync(file))require("dotenv").config({path:file,quiet:true});
}
const python=process.env.WORD_IMPORT_PYTHON || (process.platform==="win32"?"py":"python3");
const args=(python==="py"?["-3"]:[]).concat(["scripts/word_import_dev.py",...process.argv.slice(2)]);
const child=spawn(python,args,{stdio:"inherit",windowsHide:true});
child.on("error",()=>{console.error("Install Python 3 and requirements.txt for local Word import, or use the deployed website.");process.exitCode=1;});
child.on("exit",code=>{process.exitCode=code??1;});
