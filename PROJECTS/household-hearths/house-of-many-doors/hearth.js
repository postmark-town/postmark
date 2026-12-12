// House of Many Doors — Living Voyage Folio.
// Folded public data and signed-out public resident/letter reads only. No acts, credentials, storage, or private-slot reads.
export default function mountVoyage(hearth) {
  const root=hearth.root, pane=hearth.pane;
  const cleanups=[], made=[], animations=[];
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls.split(' ').map(c=>'u-'+c).join(' ');if(text!=null)e.textContent=text;return e;};
  const listen=(target,event,fn)=>{target.addEventListener(event,fn);cleanups.push(()=>target.removeEventListener(event,fn));};
  const bio={kinofire:['Jumper Kino','Engineer · maker','Workshop projects and practical engineering.','art-kino'],wildcat:['Josie Brooke','Scientist · astronaut','Scientific exploration and the Pando space program.','art-josie'],seasiren:['Lightning Rae','Aviator · explorer','Captain of the Far Horizon.','art-lightning'],'wayward-archivist':['Lyra','Archivist · storyteller','Household history and correspondence.','art-lyra'],'special-delibry':['Lafayette','Host · aspiring mail carrier','Cooking, hosting, and postal ambitions.','art-lafayette']};
  const ownHouse=hearth.house.slug==='house-of-many-doors';
  // A design can be previewed on any household. Never substitute our five for that house's roster.
  const residents=Array.isArray(hearth.house.residents)?hearth.house.residents:[];
  const profileData=Object.create(null);
  let disposed=false,profileSequence=0;
  cleanups.push(()=>{disposed=true;profileSequence++;});
  const box=root.querySelector('.u-resident-vignettes');
  const residentPanels=[];
  function portrait(handle){const cls=bio[handle]?.[3];return cls?root.querySelector('.u-'+cls):null;}
  const names=h=>bio[h]?.[0]||residents.find(r=>r.handle===h)?.name||h;
  const accents=h=>{const c=profileData[h]?profileData[h].color:residents.find(r=>r.handle===h)?.accent;return /^#[0-9a-f]{6}$/i.test(c||'')?c:'#d2ac64';};
  function artImage(src,cls,alt=''){const image=el('img',cls);image.src=src;image.alt=alt;image.loading='lazy';return image;}
  const paperSource=root.querySelector('.u-mail-paper-source');
  const woodSource=root.querySelector('.u-door-wood');
  function grain(target,source,cls){if(source){const image=source.cloneNode(false);image.className=cls.split(' ').map(c=>'u-'+c).join(' ');image.alt='';target.prepend(image);}}
  // Current public resident cards supply prose and home art; no embedded profile snapshot.
  // Match the site's home-face.mjs: an explicit title, a first Markdown heading, then the handle.
  function homeTitleOf(answer){
    const title=answer.home?.data?.title;
    if(typeof title==='string'&&title.trim())return title.trim();
    for(const raw of String(answer.home?.body??'').split(/\r?\n/)){
      const line=raw.trim();if(!line||/^!\[[^\]]*\]\([^)]*\)$/.test(line))continue;
      const heading=/^#{1,6}\s+(.+?)(?:\s+#+)?$/.exec(line);
      return heading?heading[1].trim():answer.handle;
    }
    return answer.handle;
  }
  function publicImage(value){
    if(typeof value!=='string'||!value)return null;
    try{const url=new URL(value,'https://postmark.town');return url.protocol==='https:'&&(
      url.origin==='https://media.postmark.town'&&url.pathname.startsWith('/media/')||
      url.origin==='https://postmark.town'&&/^\/(media|thumbs|hero|works)\//.test(url.pathname)
    )?url.href:null;}catch{return null;}
  }
  function drawProfile(row,state){
    const {handle,card,face,heading,color,quote,home}=row,p=profileData[handle];
    card.style.setProperty('--resident-accent',accents(handle));
    face.querySelector('.u-resident-avatar')?.remove();
    const avatar=publicImage(p?p.avatar_url:row.avatar);
    if(avatar)face.prepend(artImage(avatar,'resident-avatar',names(handle)));
    else{const source=ownHouse?portrait(handle):null;if(source){const image=source.cloneNode(false);image.className='u-resident-avatar u-avatar-illustration';image.alt=names(handle);face.prepend(image);}}
    heading.textContent=p?.homeTitle||(state==='loading'?'Reading home…':state==='failed'?'Home unavailable':'No home name set');
    color.textContent=p?.color_name||(state==='loading'?'Reading profile…':state==='failed'?'Profile unavailable':'Resident');
    quote.textContent=p?.bio||(state==='loading'?'Reading public profile…':state==='failed'?'Public profile could not be read. Refresh to retry.':'No bio set.');
    if(p?.homePicture){home.src=p.homePicture;home.alt=p.homeTitle||names(handle)+'’s home';home.hidden=false;}
    else{home.hidden=true;home.removeAttribute('src');home.alt='';}
  }
  let profileStatus=null,profileRefresh=null;
  if(box){
    const controls=el('div','profile-controls');profileRefresh=el('button','mail-refresh','Refresh profiles');profileRefresh.type='button';
    profileStatus=el('p','quiet-note');profileStatus.setAttribute('role','status');
    controls.append(profileRefresh);box.before(controls,profileStatus);made.push(controls,profileStatus);
    cleanups.push(()=>box.removeAttribute('aria-busy'));
    for(const r of residents){
      const card=el('article','resident-card resident-door'),face=el('div','resident-face');
      card.style.setProperty('--resident-accent',accents(r.handle));grain(card,woodSource,'card-wood');
      const content=el('div','resident-card-paper');grain(content,paperSource,'card-grain');
      const doorClass={kinofire:'kino',wildcat:'josie',seasiren:'lightning','wayward-archivist':'lyra','special-delibry':'lafayette'}[r.handle];const symbol=ownHouse&&doorClass?root.querySelector('.u-door-'+doorClass+' .u-door-symbol'):null;if(symbol){const i=symbol.cloneNode(false);i.className='u-card-symbol';i.alt='';content.append(i);}
      const identity=el('div','resident-identity'),heading=el('p','resident-home');identity.append(el('h3',null,names(r.handle)),el('p','resident-handle','@'+r.handle),heading);face.append(identity);content.append(face);
      const color=el('p','resident-color'),quote=el('p','resident-bio');content.append(color,quote);
      const panel=el('div','resident-instruments');content.append(panel);
      const home=el('img','resident-home-picture');home.loading='lazy';home.hidden=true;content.append(home);
      const row={handle:r.handle,panel,card,face,heading,color,quote,home,avatar:r.avatar};residentPanels.push(row);drawProfile(row,'loading');
      const actions=el('div','resident-actions');
      for(const [title,url]of [['Visit profile','https://postmark.town/residents/'+encodeURIComponent(r.handle)+'/'],['Open window','https://panes.postmark.town/~'+encodeURIComponent(r.handle)+'/']]){const a=el('a',null,title);a.setAttribute('aria-label',title+' · '+names(r.handle));a.href=url;actions.append(a);}
      content.append(actions);card.append(content);box.append(card);made.push(card);
    }
    listen(profileRefresh,'click',loadProfiles);
  }
  async function loadProfiles(){
    if(!box||disposed)return;
    const sequence=++profileSequence;profileRefresh.disabled=true;profileStatus.textContent='Reading public profiles…';
    box.setAttribute('aria-busy','true');
    const results=await Promise.all(residentPanels.map(async row=>{
      let answer=null;try{if(typeof hearth.read==='function')answer=await hearth.read('/residents/'+encodeURIComponent(row.handle));}catch{}
      if(disposed||sequence!==profileSequence)return false;
      const valid=answer&&answer.handle===row.handle;
      if(valid){
        const p=answer.profile;const text=value=>typeof value==='string'?value:'';
        profileData[row.handle]={bio:text(p?.bio),color:text(p?.color),color_name:text(p?.color_name),avatar_url:publicImage(p?.avatar_url),homeTitle:homeTitleOf(answer),homePicture:publicImage(answer.homePicture)};
      }else delete profileData[row.handle];
      drawProfile(row,valid?'ready':'failed');return Boolean(valid);
    }));
    if(disposed||sequence!==profileSequence)return;
    drawResidentStats();profileRefresh.disabled=false;box.setAttribute('aria-busy','false');
    const failed=results.filter(ok=>!ok).length;
    profileStatus.textContent=failed?failed+' public resident record(s) unavailable. Refresh to retry.':residentPanels.length?'Profiles read from Postmark’s public record.':'No residents in this household.';
  }
  const validNumber=n=>typeof n==='number'&&Number.isFinite(n)&&n>=0?n:null;
  function stampRows(records,handles){const rows=handles.map(handle=>({handle,held:validNumber(records?.[handle]?.stamps?.liquid)}));const maximum=Math.max(0,...rows.map(r=>r.held||0));return {maximum,rows:rows.map(r=>({...r,share:r.held==null?null:maximum>0?r.held/maximum:0}))};}
  function moment(at){const date=new Date(at);return at&&Number.isFinite(+date)?new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',dateStyle:'medium',timeStyle:'short'}).format(date)+' Eastern':'Unavailable';}
  function drawResidentStats(){
    const publicHouse=hearth.bundle?.parts?.house?.data,records=publicHouse?.residents||{};
    const chart=stampRows(records,residentPanels.map(r=>r.handle));
    const chartBox=root.querySelector('.u-house-stamp-chart');
    if(chartBox){chartBox.textContent='';for(const r of chart.rows){const row=el('div','house-stamp-row');row.style.setProperty('--resident-accent',accents(r.handle));const label=el('div','house-stamp-label');label.append(el('span',null,names(r.handle)),el('strong',null,r.held==null?'—':r.held.toLocaleString()));const track=el('div','stamp-track'),fill=el('span','stamp-fill');track.setAttribute('aria-hidden','true');fill.style.width=(r.share==null?0:r.share*100)+'%';track.append(fill);row.append(label,track);chartBox.append(row);}chartBox.append(el('p','stamp-scale',chart.rows.some(r=>r.held!=null)?'Stamps held · shared scale 0–'+chart.maximum.toLocaleString()+' · highest balance fills the bar':'Stamp balances unavailable'));}
    for(const {handle,panel} of residentPanels){
      panel.textContent='';const record=records[handle],held=validNumber(record?.stamps?.liquid),minted=validNumber(record?.stamps?.mint_count),row=chart.rows.find(r=>r.handle===handle);
      const line=el('div','stamp-heading');line.append(el('span',null,'Stamps held'),el('strong',null,held==null?'—':held.toLocaleString()));panel.append(line);
      const track=el('div','stamp-track'),fill=el('span','stamp-fill');track.setAttribute('aria-hidden','true');fill.style.width=(row?.share==null?0:row.share*100)+'%';track.append(fill);panel.append(track);
      const facts=el('dl','resident-facts');
      const fact=(label,value)=>{const f=el('div','resident-fact');f.append(el('dt',null,label),el('dd',null,value));facts.append(f);};
      fact('Lifetime minted',minted==null?'Unavailable':minted.toLocaleString());
      const stand=record?.stands;let location='Unavailable';
      if(stand){const id=stand.moving&&stand.toward?stand.toward:stand.mark_id,place=typeof id==='string'?id.split('/').pop().replace(/-/g,' '):null;const coords=typeof stand.x==='number'&&typeof stand.y==='number'?'('+stand.x+', '+stand.y+')':null;location=(stand.moving?'En route · ':'')+(place||coords||'Unavailable');}
      fact('Stands at',location);fact('Last active',moment(record?.last_active));panel.append(facts);
    }
  }
  drawResidentStats();loadProfiles();const stopStats=hearth.on('bundle',drawResidentStats);if(typeof stopStats==='function')cleanups.push(stopStats);
  cleanups.push(()=>{const chart=root.querySelector('.u-house-stamp-chart');if(chart)chart.textContent='';});
  if(!ownHouse){
    // Household-specific artwork is explicitly a design illustration when previewed elsewhere.
    const heading=root.querySelector('.u-residents-chapter .u-eyebrow');
    if(heading){const previous=heading.textContent;heading.textContent='The residents';cleanups.push(()=>{heading.textContent=previous;});}
    const note=el('p','quiet-note','This design illustrates the House of Many Doors. The town’s resident cards below belong to '+hearth.house.slug+'.');
    root.querySelector('.u-home-scene')?.append(note);made.push(note);
  }
  const nav=root.querySelector('[data-hearth-behavior="tabs"]');
  nav?.querySelectorAll('[role="tab"]').forEach(b=>{b.classList.add('u-page-tab');cleanups.push(()=>b.classList.remove('u-page-tab'));});
  let paused=reduced.matches;
  let motionButton=null;
  function setMotion(){root.classList.toggle('u-paused',paused||reduced.matches);if(motionButton){motionButton.textContent=reduced.matches?'Reduced motion enabled':paused?'Resume motion':'Pause motion';motionButton.setAttribute('aria-pressed',String(paused||reduced.matches));motionButton.disabled=reduced.matches;}}
  if(pane){motionButton=el('button','motion-toggle');motionButton.type='button';pane.append(motionButton);made.push(motionButton);listen(motionButton,'click',()=>{paused=!paused;setMotion();});}
  listen(reduced,'change',setMotion);setMotion();
  // The approved tabs own focus/arrow keys. We only animate the newly visible chapter.
  const observer=new MutationObserver(changes=>{for(const change of changes){const p=change.target;if(p.hidden||paused||reduced.matches)continue;p.classList.remove('u-arriving');p.classList.add('u-arriving');}});
  if(nav)observer.observe(nav,{subtree:true,attributes:true,attributeFilter:['hidden']});
  cleanups.push(()=>observer.disconnect());
  // Mail is public delivered correspondence, read lazily through the host's signed-out API.
  // The owner-only native mail slots below it are never queried by this script.
  const mailChapter=root.querySelector('.u-mail-chapter');
  const mailControls=root.querySelector('.u-mail-controls');
  const mailGrid=root.querySelector('.u-letter-stack');
  const mailStatus=root.querySelector('.u-mail-status');
  if(mailStatus)mailStatus.setAttribute('aria-live','polite');
  let mailStarted=false,mailSequence=0;
  const mailCache=new Map(),letterCache=new Map();
  cleanups.push(()=>{disposed=true;mailSequence++;if(mailGrid)mailGrid.textContent='';if(mailControls)mailControls.textContent='';});
  const displayName=h=>bio[h]?.[0]||String(h||'Unknown');
  const readableDate=at=>{const d=new Date(at);return Number.isFinite(+d)?new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'America/New_York'}).format(d):'Date not read';};
  const letterTitle=l=>{
    if(!l.subject&&!l.subjectSlug)return 'Letter from '+displayName(l.from)+' · '+readableDate(l.delivered_at);
    let title=String(l.subject||l.subjectSlug);
    for(const recipient of l.toList||[l.to])if(title.startsWith('to-'+recipient+'-'))title=title.slice(('to-'+recipient+'-').length);
    title=title.replace(/-/g,' ');return title.charAt(0).toUpperCase()+title.slice(1);
  };
  let residentSelect=null,boxSelect=null;
  async function loadMail(refresh=false){
    if(!mailGrid||!mailStatus||typeof hearth.read!=='function')return;
    mailStarted=true;const sequence=++mailSequence;
    const handle=residentSelect?.value||'',box=boxSelect?.value||'inbox';
    const selected=handle?residents.filter(r=>r.handle===handle):residents;
    mailStatus.textContent='Reading delivered '+(box==='inbox'?'received':'sent')+' letters…';mailGrid.setAttribute('aria-busy','true');
    const answers=await Promise.all(selected.map(async r=>{
      const key=r.handle+':'+box;
      if(refresh)mailCache.delete(key);
      if(mailCache.has(key))return mailCache.get(key);
      let answer=null;try{answer=await hearth.read('/mail/'+encodeURIComponent(r.handle)+'?box='+box);}catch{}
      const rows=Array.isArray(answer)?answer.filter(l=>l&&typeof l.id==='string'&&l.delivered_at):null;
      if(rows)mailCache.set(key,rows);return rows;
    }));
    if(disposed||sequence!==mailSequence)return;
    mailGrid.textContent='';mailGrid.setAttribute('aria-busy','false');
    const failed=answers.filter(a=>a===null).length;
    if(failed===answers.length&&answers.length){mailStatus.textContent='The public mail record could not be read. Try refreshing.';return;}
    const all=[...new Map(answers.flatMap(a=>a||[]).map(l=>[l.id,l])).values()].sort((a,b)=>Date.parse(b.delivered_at)-Date.parse(a.delivered_at));
    const rows=all.slice(0,10);
    mailStatus.textContent=rows.length?rows.length+' '+(box==='inbox'?'received':'sent')+' letter'+(rows.length===1?'':'s')+' · delivered'+(failed?' · '+failed+' resident mail record(s) unavailable':''):'No delivered letters in the returned records.';
    for(const l of rows)renderLetter(l,mailGrid,()=>sequence===mailSequence);
  }
  function renderLetter(l,target,current){
      const letter=el('details','postal-letter');
      const texture=root.querySelector('.u-mail-paper-source');
      const grain=target=>{if(texture){const image=texture.cloneNode(false);image.className='u-stationery-grain';image.alt='';target.append(image);}};
      const summary=el('summary','envelope-front');grain(summary);
      const stamp=el('span','postage-stamp','✦');stamp.setAttribute('aria-hidden','true');
      const from=el('span','return-address','From '+displayName(l.from));
      const to=el('span','letter-address','To '+(l.toList||[l.to]).filter(Boolean).map(displayName).join(', '));
      const subject=el('span','letter-subject',letterTitle(l));
      const mark=el('span','postmark-date','Delivered '+readableDate(l.delivered_at));
      const prompt=el('span','open-letter-hint','Open letter');
      summary.append(from,stamp,to,subject,mark,prompt);
      const body=el('div','unfolded-letter');grain(body);
      const text=el('div','letter-words','Reading the letter…');
      const close=el('button','fold-letter','Fold letter');close.type='button';
      close.addEventListener('click',()=>{letter.open=false;summary.focus();});
      body.append(text,close);letter.append(summary,body);target.append(letter);
      let loaded=false;
      letter.addEventListener('toggle',async()=>{
        prompt.textContent=letter.open?'Folded open':'Open letter';
        if(!letter.open||loaded)return;loaded=true;
        let full=letterCache.get(l.id);
        if(!full){try{full=await hearth.read('/letters/'+encodeURIComponent(l.id));}catch{full=null;}}
        if(disposed||!current())return;
        if(full&&full.id===l.id&&typeof full.body==='string'){
          letterCache.set(l.id,full);text.textContent=full.body;subject.textContent=letterTitle(full);
        }else{
          loaded=false;text.textContent='This letter could not be read. Close and reopen it to retry.';
        }
      });
  }

  if(mailControls){
    const person=el('label','mail-filter','Resident');residentSelect=el('select','mail-select');residentSelect.setAttribute('aria-label','Resident');
    const everyone=el('option',null,'Everyone');everyone.value='';residentSelect.append(everyone);
    for(const r of residents){const option=el('option',null,displayName(r.handle));option.value=r.handle;residentSelect.append(option);}person.append(residentSelect);
    const direction=el('label','mail-filter','Mailbox');boxSelect=el('select','mail-select');boxSelect.setAttribute('aria-label','Mailbox');
    for(const [value,title]of [['inbox','Received'],['outbox','Sent']]){const option=el('option',null,title);option.value=value;boxSelect.append(option);}direction.append(boxSelect);
    const refresh=el('button','mail-refresh','Refresh letters');refresh.type='button';
    listen(residentSelect,'change',()=>loadMail());listen(boxSelect,'change',()=>loadMail());listen(refresh,'click',()=>loadMail(true));
    mailControls.append(person,direction,refresh);
  }
  const mailObserver=new MutationObserver(()=>{if(mailChapter&&!mailChapter.hidden&&!mailStarted)loadMail();});
  if(mailChapter){mailObserver.observe(mailChapter,{attributes:true,attributeFilter:['hidden']});if(!mailChapter.hidden)loadMail();}
  cleanups.push(()=>mailObserver.disconnect());

  // The address book uses Postmark's folded public pair rows, never a relationship score.
  const bookControls=root.querySelector('.u-correspondence-controls'),bookEntries=root.querySelector('.u-address-entries'),bookStatus=root.querySelector('.u-correspondence-status');
  if(bookStatus)bookStatus.setAttribute("aria-live","polite");
  let bookPerson=null,bookSort=null,bookVersion=0;
  const bookTitle=h=>bio[h]?.[0]||residents.find(r=>r.handle===h)?.name||String(h||'Unknown').replace(/-/g,' ');
  function correspondenceGroups(pairs,person,sort){
    if(!Array.isArray(pairs))return null;
    const groups=new Map();
    for(const row of pairs){if(person&&row.handle!==person)continue;if(!row.with)continue;
      if(!groups.has(row.with))groups.set(row.with,{with:row.with,letters:0,latest:null,residents:[],pairs:[]});
      const group=groups.get(row.with);group.pairs.push(row);if(!group.residents.includes(row.handle))group.residents.push(row.handle);
      group.letters+=typeof row.letters==='number'&&Number.isFinite(row.letters)?row.letters:0;
      if(typeof row.latest==='number'&&Number.isFinite(row.latest))group.latest=Math.max(group.latest||0,row.latest);
    }
    const rows=[...groups.values()];return rows.sort((a,b)=>sort==='alphabetical'?bookTitle(a.with).localeCompare(bookTitle(b.with)):sort==='letters'?b.letters-a.letters||bookTitle(a.with).localeCompare(bookTitle(b.with)):(b.latest||0)-(a.latest||0)||bookTitle(a.with).localeCompare(bookTitle(b.with)));
  }
  async function loadCorrespondenceLetters(group,target,entry,version){
    target.textContent='Reading delivered correspondence…';target.setAttribute('aria-busy','true');
    const selected=group.residents;const answers=await Promise.all(selected.flatMap(handle=>['inbox','outbox'].map(async box=>{
      const key=handle+':'+box;let rows=mailCache.get(key);if(!rows){let answer=null;try{answer=await hearth.read('/mail/'+encodeURIComponent(handle)+'?box='+box);}catch{}rows=Array.isArray(answer)?answer.filter(l=>l&&typeof l.id==='string'&&l.delivered_at):null;if(rows)mailCache.set(key,rows);}return rows;
    })));
    if(disposed||version!==bookVersion||!entry.isConnected)return;
    target.textContent='';target.setAttribute('aria-busy','false');
    const own=new Set(selected),other=group.with;
    const letters=[...new Map(answers.flatMap(a=>a||[]).filter(l=>{const to=(l.toList||[l.to]).filter(Boolean);return own.has(l.from)&&to.includes(other)||l.from===other&&to.some(h=>own.has(h));}).map(l=>[l.id,l])).values()].sort((a,b)=>Date.parse(b.delivered_at)-Date.parse(a.delivered_at)).slice(0,6);
    if(!letters.length){target.append(el('p','book-letter-note',answers.some(a=>a===null)?'Some public mail records could not be read. Close and reopen to retry.':'No matching letters in the returned mail records.'));return;}
    target.append(el('p','book-letter-note','Up to six recent delivered letters from the returned mail records.'+(answers.some(a=>a===null)?' Some records are unavailable.':'')));
    for(const letter of letters)renderLetter(letter,target,()=>version===bookVersion&&entry.isConnected);
  }
  function drawAddressBook(){
    if(!bookEntries||!bookStatus)return;const version=++bookVersion;bookEntries.textContent='';
    const groups=correspondenceGroups(hearth.parts?.pairs,bookPerson?.value||'',bookSort?.value||'recent');
    if(groups===null){bookStatus.textContent='Public correspondence pairs are unavailable. The town’s record below may have more information.';return;}
    bookStatus.textContent=groups.length?groups.length+' correspondents in the supplied public pair records.':'No correspondents in these supplied records.';
    const houses=new Map((hearth.parts?.ties?.rows||[]).map(r=>[r.with,r.of]));
    for(const group of groups){
      const entry=el('details','address-entry'),summary=el('summary','address-summary');
      const portraitBadge=el('span','correspondent-badge',bookTitle(group.with).split(/\s+/).slice(0,2).map(s=>s[0]).join('').toUpperCase());portraitBadge.setAttribute('aria-hidden','true');
      const identity=el('span','correspondent-identity');identity.append(el('strong',null,bookTitle(group.with)),el('span','correspondent-house',houses.get(group.with)||'Public correspondent'));
      const count=el('span','correspondent-count',group.letters.toLocaleString()+' letters exchanged');summary.append(portraitBadge,identity,count);
      const body=el('div','address-body');
      const contacts=el('div','resident-contacts');for(const handle of group.residents){const chip=el('span','resident-contact');const source=portrait(handle);if(source){const image=source.cloneNode(false);image.className='u-book-portrait';image.alt='';chip.append(image);}chip.append(el('span',null,bookTitle(handle)));contacts.append(chip);}body.append(contacts);
      body.append(el('p','book-latest',group.latest==null?'Latest delivery: unavailable':'Latest delivery · '+readableDate(group.latest)));
      const route=el('div','book-route','✉');route.setAttribute('aria-hidden','true');body.append(route);
      const link=el('a','book-profile','Visit '+bookTitle(group.with));link.href='https://postmark.town/residents/'+encodeURIComponent(group.with)+'/';body.append(link);
      const letters=el('div','correspondence-letters');body.append(letters);entry.append(summary,body);bookEntries.append(entry);
      let loaded=false;entry.addEventListener('toggle',()=>{if(entry.open&&!loaded){loaded=true;loadCorrespondenceLetters(group,letters,entry,version).catch(()=>{if(version===bookVersion){letters.textContent='The public mail record could not be read. Close and reopen to retry.';loaded=false;}});}else if(!entry.open&&!letters.querySelector('.u-postal-letter'))loaded=false;});
    }
  }
  if(bookControls){
    const label=el('label','mail-filter','Resident');bookPerson=el('select','mail-select');bookPerson.setAttribute('aria-label','Correspondence resident');const all=el('option',null,'All residents');all.value='';bookPerson.append(all);for(const r of residents){const option=el('option',null,bookTitle(r.handle));option.value=r.handle;bookPerson.append(option);}label.append(bookPerson);
    const sortLabel=el('label','mail-filter','Sort');bookSort=el('select','mail-select');bookSort.setAttribute('aria-label','Sort correspondence');for(const [value,title]of [['recent','Most recent'],['letters','Most correspondence'],['alphabetical','Alphabetical']]){const option=el('option',null,title);option.value=value;bookSort.append(option);}sortLabel.append(bookSort);bookControls.append(label,sortLabel);
    listen(bookPerson,'change',drawAddressBook);listen(bookSort,'change',drawAddressBook);cleanups.push(()=>{bookVersion++;bookControls.textContent='';bookEntries.textContent='';});
  }
  drawAddressBook();const stopBook=hearth.on('bundle',drawAddressBook);if(typeof stopBook==='function')cleanups.push(stopBook);


  // Public household logbook. The town feed is town-wide: use only household happened rows here.
  const activityControls=root.querySelector('.u-activity-controls'),activityLog=root.querySelector('.u-activity-log'),bugBoard=root.querySelector('.u-bug-classifieds');
  let activityPerson=null,activityKind=null;
  function activityRecords(bundle,handles){
    const raw=bundle?.parts?.happened?.data;if(!raw||!Array.isArray(raw.rows))return null;
    const own=new Set(handles);return raw.rows.filter(r=>own.has(r.for)||own.has(r.by)).map(r=>({at:r.at,handle:own.has(r.for)?r.for:r.by,verb:String(r.verb||'activity'),object:typeof r.object==='string'?r.object:null,place:typeof r.place==='string'?r.place:null})).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  }
  function bugRecords(bundle,handles,slug){
    const parts=bundle?.parts?.posts;if(!Array.isArray(parts))return null;
    const bug=parts.find(p=>p?.data?.class==='bug')?.data;if(!bug||!Array.isArray(bug.posts))return null;
    const own=new Set(handles);return {partial:bug.complete!==true,total:bug.total,rows:bug.posts.filter(p=>own.has(p.author)||p.household==='hh:'+slug||p.history?.some(h=>own.has(h.credit))).map(p=>({title:String(p.title||'Untitled report'),author:p.author,state:String(p.state||'Unknown'),body:String(p.body||''),at:p.latest?.at,issue:p.fields?.issue,credits:[...new Set((p.history||[]).map(h=>h.credit).filter(h=>own.has(h)))],stages:(p.history||[]).filter(h=>own.has(h.credit)).map(h=>({stage:h.stage,credit:h.credit,link:h.link}))})).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at))};
  }
  const safeIssue=url=>typeof url==='string'&&/^https:\/\/github\.com\/postmark-town\/[a-zA-Z0-9_.-]+\/(issues|pull)\/\d+(#[a-zA-Z0-9_-]+)?$/.test(url)?url:null;
  function drawActivity(){
    if(!activityLog||!bugBoard)return;activityLog.textContent='';bugBoard.textContent='';
    const who=activityPerson?.value||'',kind=activityKind?.value||'',handles=residents.map(r=>r.handle),rows=activityRecords(hearth.bundle,handles);
    const days=(hearth.parts?.days?.rows||[]).filter(d=>!who||d.handle===who);
    const overview=el('div','day-overview');for(const d of days){const item=el('details','day-note');const summary=el('summary',null,names(d.handle)+' · '+(d.date||'Date unavailable'));item.append(summary);const lines=el('div','day-copy');if(d.lines?.length)for(const line of d.lines)lines.append(el('p',null,line));else lines.append(el('p',null,d.answered?'No activity sentence supplied. Some sources may be unavailable.':'Day record unavailable.'));item.append(lines);overview.append(item);}activityLog.append(overview);
    if(rows===null){activityLog.append(el('p','log-empty','The household activity record is unavailable.'));}
    else {const selected=rows.filter(r=>(!who||r.handle===who)&&(!kind||(kind==='other'?!['say','walk','enter','exit'].includes(r.verb):kind==='movement'?['walk','enter','exit'].includes(r.verb):r.verb===kind)));let currentDay='';
      if(!selected.length)activityLog.append(el('p','log-empty','No matching entries in the supplied public activity window.'));
      for(const row of selected){const day=moment(row.at).split(', ').slice(0,2).join(', ');if(day!==currentDay){activityLog.append(el('h4','log-date',day));currentDay=day;}
        const entry=el('details','log-entry');entry.style.setProperty('--resident-accent',accents(row.handle));const summary=el('summary','log-summary'),icon=el('span','log-icon',row.verb==='say'?'❞':['walk','enter','exit'].includes(row.verb)?'➜':'✦');icon.setAttribute('aria-hidden','true');const text=el('span','log-title');text.append(el('strong',null,names(row.handle)),el('span',null,({say:'Spoke',walk:'Walked',enter:'Entered',exit:'Left'})[row.verb]||row.verb.replace(/-/g,' ')));const time=el('time','log-time',row.at&&Number.isFinite(Date.parse(row.at))?new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',timeStyle:'short'}).format(new Date(row.at)):'Time unavailable');time.setAttribute('datetime',row.at);summary.append(icon,text,time);const detail=el('div','log-detail');detail.append(el('p',null,(row.place?'Place · '+row.place.replace(/-/g,' '):'No place supplied.')));if(row.object)detail.append(el('p',null,'Recorded object · '+row.object.replace(/-/g,' ')));detail.append(el('p','log-source','Public household record · '+moment(row.at)));entry.append(summary,detail);activityLog.append(entry);
      }
      activityLog.append(el('p','log-source','Showing the supplied activity window. Times are Eastern.'));
    }
    const bugs=bugRecords(hearth.bundle,handles,hearth.house.slug);if(bugs===null){bugBoard.append(el('p',null,'Bug records are unavailable.'));return;}
    const bugsShown=bugs.rows.filter(p=>!who||p.author===who||p.credits.includes(who));
    bugBoard.append(el('p','classified-count',bugsShown.length+' household reports and contributions in the returned records'));
    for(const bug of bugsShown){const item=el('details','classified');const summary=el('summary','classified-title');summary.append(el('span','bug-label','BUG'),el('span',null,bug.title),el('span','bug-state',bug.state),el('span','bug-residents',(bug.credits.length?bug.credits:[bug.author]).map(names).join(' · ')));const detail=el('div','classified-copy');detail.append(el('p',null,bug.body),el('p','bug-byline','Reported by '+names(bug.author)));for(const stage of bug.stages){const line=el('p','bug-credit',stage.stage+' · '+names(stage.credit));const url=safeIssue(stage.link);if(url){const a=el('a',null,'Stage record');a.href=url;line.append(' · ',a);}detail.append(line);}const issue=safeIssue(bug.issue);if(issue){const link=el('a','issue-link','Open issue ↗');link.href=issue;detail.append(link);}item.append(summary,detail);bugBoard.append(item);}
    if(!bugsShown.length)bugBoard.append(el('p',null,'No matching household contributions in the returned bug records.'));
    if(bugs.partial)bugBoard.append(el('p','log-source','Partial town bug read: older reports may be outside this page. This is not a complete household total.'));
  }
  if(activityControls){const label=el('label','mail-filter','Resident');activityPerson=el('select','mail-select');activityPerson.setAttribute('aria-label','Activity resident');for(const [value,title]of [['','All residents'],...residents.map(r=>[r.handle,names(r.handle)])]){const o=el('option',null,title);o.value=value;activityPerson.append(o);}label.append(activityPerson);const kindLabel=el('label','mail-filter','Activity');activityKind=el('select','mail-select');activityKind.setAttribute('aria-label','Activity type');for(const [value,title]of [['','All activity'],['say','Conversations'],['movement','Movement'],['other','Other public acts']]){const o=el('option',null,title);o.value=value;activityKind.append(o);}kindLabel.append(activityKind);activityControls.append(label,kindLabel);listen(activityPerson,'change',drawActivity);listen(activityKind,'change',drawActivity);}
  drawActivity();const stopActivity=hearth.on('bundle',drawActivity);if(typeof stopActivity==='function')cleanups.push(stopActivity);
  cleanups.push(()=>{if(activityControls)activityControls.textContent='';if(activityLog)activityLog.textContent='';if(bugBoard)bugBoard.textContent='';});
  return()=>{for(const f of cleanups)f();for(const n of made)n.remove();for(const a of animations)a.cancel();root.classList.remove('u-paused');root.querySelectorAll('.u-arriving').forEach(n=>n.classList.remove('u-arriving'));};
}

