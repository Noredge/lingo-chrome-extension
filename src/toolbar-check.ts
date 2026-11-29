import {prefersSidebar} from './surfaces';

type ToolbarTarget={tabId:number;documentId:string;token:string};

// Chrome keeps activeElement in each frame when its toolbar takes focus. Follow only
// the active iframe chain: a sibling frame can retain its own previously focused input.
async function focusedDocument(tabId:number,blockedHosts:string[]) {
  const frames=await chrome.scripting.executeScript({target:{tabId,allFrames:true},func:()=>{
    function indexOf(parent:Window,child:Window|null){
      for(let i=0;i<parent.length;i++)if(parent.frames[i]===child)return i;
      return -1;
    }
    const path:number[]=[];
    for(let win:Window=window;win!==win.parent;win=win.parent)path.unshift(indexOf(win.parent,win));
    const active=document.activeElement;
    const child=active instanceof HTMLIFrameElement||active instanceof HTMLFrameElement;
    return {path:path.join('/'),child:child?indexOf(window,active.contentWindow):null,url:location.origin+location.pathname};
  }});
  let path='';
  for(;;){
    const frame=frames.find(item=>item.result?.path===path);
    if(!frame?.result||prefersSidebar(frame.result.url)||blockedHosts.includes(new URL(frame.result.url).hostname))return;
    if(frame.result.child===null)return frame.documentId;
    if(frame.result.child<0)return;
    path=path?path+'/'+frame.result.child:String(frame.result.child);
  }
}

export async function findToolbarTarget(tabId:number,blockedHosts:string[]):Promise<ToolbarTarget|undefined>{
  const documentId=await focusedDocument(tabId,blockedHosts);
  if(!documentId)return;
  const target={tabId,documentIds:[documentId]};
  await chrome.scripting.executeScript({target,files:['toolbar-probe.js']});
  const [capture]=await chrome.scripting.executeScript({target,func:()=>window.__lingoToolbarField?.token??null});
  if(capture?.result)return {tabId,documentId,token:capture.result};
}

export async function checkToolbarTarget(target:ToolbarTarget,blockedHosts:string[]){
  const {tabId,documentId,token}=target;
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true});
  if(tab?.id!==tabId||await focusedDocument(tabId,blockedHosts)!==documentId)return false;
  await chrome.scripting.executeScript({target:{tabId,documentIds:[documentId]},files:['content.js']});
  const response=await chrome.tabs.sendMessage(tabId,{type:'toolbarCheck',token},{documentId});
  return response?.ok===true;
}
