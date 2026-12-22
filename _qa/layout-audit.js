// Courtside layout check (round 9).
// Paste into the browser console on any screen, or run _qa/layout_scan.py.
// Returns JSON listing: pageOverflow (page wider than the screen), offRight (items past the right edge),
// clipped (text cut off), overlap (buttons on top of each other), textOverlap (words on top of words),
// cutoff (buttons cut by their box), small (tap targets under 40 px on touch-size screens).
(function(){
  var W=innerWidth, out={w:W, view:(document.body.dataset.view||''), pageOverflow:0, offRight:[], clipped:[], overlap:[], textOverlap:[], small:[]};
  function vis(el){ if(!el.getClientRects().length) return false; var cs=getComputedStyle(el); if(cs.visibility==='hidden'||cs.opacity==='0'||cs.display==='none') return false; var r=el.getBoundingClientRect(); if(r.width<2||r.height<2) return false;
    // hidden behind an ancestor that clips to zero / is a closed modal
    for(var p=el; p && p!==document.body; p=p.parentElement){ var c=getComputedStyle(p); if(c.display==='none'||c.visibility==='hidden'||parseFloat(c.opacity)===0) return false; }
    return true; }
  function name(el){ var s=el.tagName.toLowerCase(); if(el.id) s+='#'+el.id; if(el.className&&typeof el.className==='string') s+='.'+el.className.trim().split(/\s+/).slice(0,2).join('.'); var t=(el.innerText||el.value||el.getAttribute('aria-label')||'').trim().replace(/\s+/g,' ').slice(0,40); return s+(t?' "'+t+'"':''); }
  function fixedAnc(el){ for(var p=el;p;p=p.parentElement){ var pos=getComputedStyle(p).position; if(pos==='fixed'||pos==='sticky') return p; } return null; }
  function inScroller(el){ for(var p=el.parentElement;p&&p!==document.body;p=p.parentElement){ var c=getComputedStyle(p); if(/(auto|scroll)/.test(c.overflowX)&&p.scrollWidth>p.clientWidth+1) return p; } return null; }
  var de=document.documentElement; out.pageOverflow=Math.max(0, de.scrollWidth-W);
  var all=[].slice.call(document.querySelectorAll('body *')).filter(function(e){ return !/^(SCRIPT|STYLE|svg|path|line|circle|rect|polyline|polygon|g|defs|use|BR|OPTION)$/i.test(e.tagName) && !e.closest('svg'); });
  var V=all.filter(vis);
  V.forEach(function(el){
    var r=el.getBoundingClientRect();
    if(r.right>W+1 && r.left<W && !inScroller(el) && !el.closest('[aria-hidden="true"]')){ out.offRight.push(name(el)+' right='+Math.round(r.right)); }
    var cs=getComputedStyle(el);
    var hasText=[].some.call(el.childNodes,function(n){return n.nodeType===3&&n.textContent.trim().length>0;});
    if(hasText && el.scrollWidth>el.clientWidth+2 && /(hidden|clip)/.test(cs.overflowX) && el.clientWidth>0){ out.clipped.push(name(el)+(cs.textOverflow==='ellipsis'?' [ellipsis]':'')+' '+el.scrollWidth+'>'+el.clientWidth); }
  });
  var I=V.filter(function(el){ return el.matches('button,a[href],a[onclick],input:not([type=hidden]),select,textarea,[role=button],[onclick]') && !el.closest('.cs-hidden-a11y'); });
  // only outermost interactive
  I=I.filter(function(el){ return !I.some(function(o){return o!==el && o.contains(el);}); });
  out.cutoff=[];
  I.forEach(function(el){ var r=el.getBoundingClientRect(); var cb=clipBox(el.parentElement); if(r.top>=cb.bottom||r.bottom<=cb.top) return; if((r.right>cb.right+2&&r.left<cb.right)||(r.left<cb.left-2&&r.right>cb.left)) out.cutoff.push(name(el)+' '+Math.round(r.left)+'-'+Math.round(r.right)+' box '+Math.round(cb.left)+'-'+Math.round(cb.right)); });
  var touch = W<=1024;
  I.forEach(function(el){ var r=el.getBoundingClientRect(); var lim=touch?40:28; if((r.width<lim||r.height<lim) && !el.matches('input[type=checkbox],input[type=radio]') && getComputedStyle(el).display!=='inline'){ out.small.push(name(el)+' '+Math.round(r.width)+'x'+Math.round(r.height)); } });
  function clipTo(r,c){ return {left:Math.max(r.left,c.left),top:Math.max(r.top,c.top),right:Math.min(r.right,c.right),bottom:Math.min(r.bottom,c.bottom)}; }
  function inter(a,b){ var x=Math.min(a.right,b.right)-Math.max(a.left,b.left), y=Math.min(a.bottom,b.bottom)-Math.max(a.top,b.top); return (x>1&&y>1)?x*y:0; }
  for(var i=0;i<I.length;i++) for(var j=i+1;j<I.length;j++){ var a=I[i],b=I[j]; var fa=fixedAnc(a), fb=fixedAnc(b); if(fa!==fb) continue; /* content scrolling under a sticky or fixed bar is fine */ var ra=clipTo(a.getBoundingClientRect(),clipBox(a.parentElement)), rb=clipTo(b.getBoundingClientRect(),clipBox(b.parentElement)); var ar=inter(ra,rb); /* only the parts you can see */ if(ar>6) out.overlap.push(name(a)+' X '+name(b)+' area='+Math.round(ar)); }
  // text leaves
  var T=V.filter(function(el){ return [].some.call(el.childNodes,function(n){return n.nodeType===3&&n.textContent.trim().length>0;}) && !fixedAnc(el); });
  function clipBox(el){ var b={left:-1e9,top:-1e9,right:1e9,bottom:1e9}; for(var p=el;p&&p!==document.body;p=p.parentElement){ var c=getComputedStyle(p); if(c.overflowX!=='visible'||c.overflowY!=='visible'){ var r=p.getBoundingClientRect(); b={left:Math.max(b.left,r.left),top:Math.max(b.top,r.top),right:Math.min(b.right,r.right),bottom:Math.min(b.bottom,r.bottom)}; } } return b; }
  function textRect(el){ var rg=document.createRange(); var rs=[]; var cb=clipBox(el); [].forEach.call(el.childNodes,function(n){ if(n.nodeType===3&&n.textContent.trim()){ rg.selectNodeContents(n); [].forEach.call(rg.getClientRects(),function(q){ var r={left:Math.max(q.left,cb.left),top:Math.max(q.top,cb.top),right:Math.min(q.right,cb.right),bottom:Math.min(q.bottom,cb.bottom)}; if(r.right>r.left&&r.bottom>r.top) rs.push(r);}); } }); return rs; }
  var TR=T.map(function(el){return {el:el, rs:textRect(el)};});
  for(var i=0;i<TR.length;i++) for(var j=i+1;j<TR.length;j++){ var A=TR[i],B=TR[j]; if(A.el.contains(B.el)||B.el.contains(A.el)) continue; var hit=0; A.rs.forEach(function(p){B.rs.forEach(function(q){ hit+=inter(p,q); });}); if(hit>12) out.textOverlap.push(name(A.el)+' X '+name(B.el)+' area='+Math.round(hit)); }
  ['offRight','clipped','overlap','textOverlap','small','cutoff'].forEach(function(k){ out[k]=out[k].slice(0,40); });
  return JSON.stringify(out);
})()
