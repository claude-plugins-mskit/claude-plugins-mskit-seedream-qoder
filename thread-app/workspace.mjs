import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import {createHash,randomUUID} from "node:crypto";
import {AsyncLocalStorage} from "node:async_hooks";
import {execFile} from "node:child_process";
import {promisify} from "node:util";

const context=new AsyncLocalStorage();
export const workspace=()=>context.getStore();
export const inWorkspace=(w,fn)=>context.run(w,fn);
const filename="seedream.project.json";
function pointer(){
  const sid=process.env.QODER_SESSION_ID||process.env.SEEDREAM_SESSION_ID||"local";
  return path.join(os.homedir(),".mskit","seedream-workspaces",createHash("sha256").update(sid).digest("hex")+".json");
}
export function bindWorkspace(w){
  const p=pointer(),tmp=p+"."+randomUUID();
  fs.mkdirSync(path.dirname(p),{recursive:true});
  fs.writeFileSync(tmp,JSON.stringify(w?{directory:w.directory,id:w.id}:{legacy:true}),{mode:0o600});
  fs.renameSync(tmp,p);
}
function checkDir(dir){
  if(typeof dir!=="string"||!path.isAbsolute(dir))throw Error("请选择本机文件夹或输入绝对路径");
  const root=fs.realpathSync(dir);
  if(!fs.statSync(root).isDirectory())throw Error("请选择文件夹");
  return root;
}
function noLink(p){
  try{if(fs.lstatSync(p).isSymbolicLink())throw Error("项目数据不能使用符号链接或联接点");}
  catch(e){if(e.code!=="ENOENT")throw e;}
}
export function openFolder(input,create=false){
  const directory=checkDir(input),projectFile=path.join(directory,filename);
  const base=path.join(directory,".seedream"),root=path.join(base,"seedream");
  noLink(projectFile);noLink(base);noLink(root);noLink(path.join(base,"seedream-projects"));
  let meta,created=false;
  if(!fs.existsSync(projectFile)){
    if(!create)throw Error("找不到项目文件，请重新选择项目目录");
    if(fs.existsSync(base))throw Error("已有 .seedream 数据但缺少项目文件，请先恢复 seedream.project.json");
    meta={format:"SeedreamKit.workspace",version:1,id:createHash("sha256").update(randomUUID()).digest("hex"),createdAt:new Date().toISOString()};
    created=true;
  }else{
    meta=JSON.parse(fs.readFileSync(projectFile,"utf8"));
    if(typeof meta?.id!=="string"||meta?.format!=="SeedreamKit.workspace"||meta.version!==1||!(/^[a-f0-9]{64}$/).test(meta.id))throw Error("项目文件格式或版本不正确，已停止加载");
  }
  const id=meta.id,assets=path.join(root,id),registry=path.join(assets,"images.json");
  noLink(assets);noLink(registry);noLink(projectFile+".part");noLink(registry+".part");noLink(path.join(assets,".versions"));
  if(created){
    fs.mkdirSync(base);
    fs.mkdirSync(assets,{recursive:true});
    fs.writeFileSync(registry,JSON.stringify({version:1,sessionHash:id,images:[],count:0,createdAt:meta.createdAt}),{flag:"wx"});
    fs.writeFileSync(projectFile,JSON.stringify(meta,null,2)+"\n",{flag:"wx"});
  }
  const reg=JSON.parse(fs.readFileSync(registry,"utf8"));
  if(reg.sessionHash!==id||!Array.isArray(reg.images))throw Error("项目素材索引损坏，未覆盖原文件");
  for(const img of reg.images){
    if(!img)continue;
    const n=img.file_name;
    if(typeof n!=="string"||!n||/[\\/:]/.test(n)||n==="."||n==="..")throw Error("项目素材路径无效");
    noLink(path.join(assets,n));
  }
  return {directory,projectFile,root,assets,id,created,meta};
}
export function currentFolder(){
  const p=pointer();
  if(!fs.existsSync(p)){
    // Discover only an existing project belonging to this session. Never initialize on lookup.
    const sid=process.env.QODER_SESSION_ID||process.env.SEEDREAM_SESSION_ID;
    if(!sid||!sid.trim()||sid.startsWith("$"+"{"))return undefined;
    const hash=createHash("sha256").update(sid.trim()).digest("hex");
    const dir=path.resolve(process.env.SEEDREAM_DATA_ROOT?.trim()||os.homedir(),".mskit","seedream",hash);
    if(!fs.existsSync(path.join(dir,filename)))return undefined;
    const w=openFolder(dir);
    bindWorkspace(w);
    return w;
  }
  const data=JSON.parse(fs.readFileSync(p,"utf8"));
  if(data.legacy)return null;
  const w=openFolder(data.directory);
  if(w.id!==data.id)throw Error("目录中的项目已更换，请重新选择");
  return w;
}
export async function chooseFolder(){
  if(process.platform!=="win32")throw Error("请在下方输入本机项目文件夹的绝对路径");
  const script="[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Windows.Forms;$f=New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description='SeedreamKit - Open project folder';if($f.ShowDialog() -eq 'OK'){[Console]::Write($f.SelectedPath)};$f.Dispose()";
  const exe=path.join(process.env.SystemRoot,"System32","WindowsPowerShell","v1.0","powershell.exe");
  const {stdout}=await promisify(execFile)(exe,["-NoProfile","-STA","-NonInteractive","-Command",script],{windowsHide:true,timeout:115000});
  return stdout.trim();
}
