var s=document.getElementById('introSplash'); s&&s.remove();
state.courts=[{id:'a',name:'Court A',rate:400},{id:'b',name:'Main Hall Indoor Court B',rate:1250}]; if(typeof refreshLookups==='function') refreshLookups();
publicBookingState.court='a'; var d=new Date(); d.setDate(d.getDate()+1); publicBookingState.date=d.toISOString().slice(0,10); publicBookingState.slots=[]; renderPublicBookingPage();
