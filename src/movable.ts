// The anchor chooses the initial placement. After a drag, use the user's position until reset.
export function movable(surface:HTMLElement, handles:HTMLElement[], onGrab?:()=>void) {
  type Point={left:number;top:number};
  let position:Point|null=null;
  let drag:{id:number;x:number;y:number;start:Point;moved:boolean}|null=null;
  function fit() {
    if(!position||!surface.getClientRects().length)return;
    const viewport=window.visualViewport;
    const x=viewport?.offsetLeft??0,y=viewport?.offsetTop??0;
    const width=viewport?.width??innerWidth,height=viewport?.height??innerHeight;
    const limit=(value:number,min:number,max:number)=>Math.max(min,Math.min(value,max));
    surface.style.left=limit(position.left,x+8,x+width-surface.offsetWidth-8)+'px';
    surface.style.top=limit(position.top,y+8,y+height-surface.offsetHeight-8)+'px';
  }
  for(const handle of handles) {
    let suppressClick=false;
    handle.addEventListener('pointerdown',event=>{
      if(!event.isTrusted||!event.isPrimary||event.button!==0||drag)return;
      const control=(event.target as Element).closest('button,input,a,select,textarea');
      if(control&&control!==handle)return;
      suppressClick=false;
      const {left,top}=surface.getBoundingClientRect();
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,start:{left,top},moved:false};
      handle.setPointerCapture(event.pointerId);
      event.preventDefault();
      onGrab?.();
    });
    handle.addEventListener('pointermove',event=>{
      if(!drag||drag.id!==event.pointerId)return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(!drag.moved&&Math.hypot(dx,dy)<4)return;
      drag.moved=true;
      position={left:drag.start.left+dx,top:drag.start.top+dy};
      surface.classList.add('user-positioned');fit();
    });
    const finish=(event:PointerEvent)=>{
      if(drag?.id!==event.pointerId)return;
      suppressClick=drag.moved;
      drag=null;
    };
    for(const type of ['pointerup','pointercancel','lostpointercapture'] as const)handle.addEventListener(type,finish);
    handle.addEventListener('click',event=>{
      if(suppressClick&&event.detail){suppressClick=false;event.preventDefault();event.stopImmediatePropagation();}
    },true);
    handle.addEventListener('keydown',event=>{
      if(!event.isTrusted||event.target!==handle||event.ctrlKey||event.altKey||event.metaKey)return;
      const step=event.shiftKey?40:10;
      const offsets:Record<string,number[]>={ArrowLeft:[-step,0],ArrowRight:[step,0],ArrowUp:[0,-step],ArrowDown:[0,step]};
      const offset=offsets[event.key];
      if(!offset)return;
      event.preventDefault();event.stopPropagation();onGrab?.();
      const {left,top}=surface.getBoundingClientRect();
      position={left:left+offset[0],top:top+offset[1]};
      surface.classList.add('user-positioned');fit();
    });
  }
  return {fit,get moved(){return position!==null;},reset(){
    position=drag=null;surface.classList.remove('user-positioned');surface.style.left='';surface.style.top='';
  }};
}
