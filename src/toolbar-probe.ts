import {MAX_TEXT} from './core';
import {fieldFor,readField} from './inline-editor';

declare global {
  interface Window {
    __lingoToolbarField?: {token:string; field:HTMLElement; revision:string};
  }
}

// Executed in the focused document's isolated world. No editor text leaves the document.
delete window.__lingoToolbarField;
const field=fieldFor(document.activeElement);
const snapshot=field&&readField(field);
if(field&&snapshot?.text.trim()&&snapshot.text.length<=MAX_TEXT){
  const token=crypto.randomUUID();
  window.__lingoToolbarField={token,field,revision:snapshot.revision};
  setTimeout(()=>{if(window.__lingoToolbarField?.token===token)delete window.__lingoToolbarField;},300000);
}
