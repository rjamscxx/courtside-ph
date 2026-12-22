// Sample venue for the layout tests: a trial owner, two pending requests, today's bookings,
// plus long names and amounts to stress the layout. Runs inside the page.
var s=document.getElementById('introSplash'); s&&s.remove();
startTrial({source:'link'}); gateCheck(); dismissOnboarding();
COURTS.forEach(function(c,i){c.rate=i?500:400}); var T=todayISO(); var c=COURTS[0].id, c2=(COURTS[1]||COURTS[0]).id;
state.pendingBookings=[
 {id:'p1',status:'pending',customerName:'Miguel Santos',customerPhone:'09171234567',customerEmail:'',court:c,date:addDays(T,1),start:'18:00',end:'20:00',createdAt:new Date(Date.now()-3*3600e3).toISOString()},
 {id:'p2',status:'pending',customerName:'Ana Reyes',customerPhone:'09181112222',court:c2,date:addDays(T,2),start:'07:00',end:'08:00',createdAt:new Date(Date.now()-20*60e3).toISOString()}];
state.bookings=state.bookings.filter(function(b){return b.date!==T});
state.bookings.push({id:'t1',type:'practice',title:'Paolo Cruz',coach:'Paolo Cruz',court:c,date:T,start:'21:00',end:'23:00'});
state.bookings.push({id:'t2',type:'practice',title:'Jen Lim',coach:'Jen Lim',court:c2,date:T,start:'08:00',end:'10:00',paymentStatus:'paid'});
applyTheme(window.__TH||'daylight'); renderAll(); if(window.__VIEW) setView(window.__VIEW);

;(function(){var T=todayISO(), c=COURTS[0].id;
state.bookings.push({id:'lg1',type:'practice',title:'Maria Fernanda Dela Cruz-Villanueva',coach:'Maria Fernanda Dela Cruz-Villanueva',court:c,date:addDays(T,1),start:'09:00',end:'12:00',amountDue:125000});
state.bookings.push({id:'lg2',type:'game',title:'San Pedro Laguna Thunderbolts vs Biñan City Golden Eagles',teamA:'San Pedro Laguna Thunderbolts',teamB:'Biñan City Golden Eagles',court:c,date:addDays(T,1),start:'15:00',end:'17:30'});
state.pendingBookings.push({id:'p3',status:'pending',customerName:'Juan Miguel Alejandro Santiago-Reyes',customerPhone:'09171234599',customerEmail:'juanmiguel.alejandro.santiago@example.com',court:c,date:addDays(T,3),start:'18:00',end:'21:00',createdAt:new Date().toISOString()});
renderAll(); if(window.__VIEW) setView(window.__VIEW);})();
