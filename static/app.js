'use strict';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];
const icon = name => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, x => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const fmt = value => Number(value || 0).toLocaleString('ru-RU');
const mediaURL = key => window.hostedArchive?window.hostedArchive.mediaURL(key):(key?`/media/${key}`:'');
const labels = {photo:'Фото',video:'Видео',round:'Видеокружочек',voice:'Голосовое сообщение',audio:'Аудиофайл',file:'Файл',call:'Звонок',sticker:'Стикер'};
const state = {meta:null, perspective:localStorage.getItem('archive-perspective') || 'self', rows:[], map:new Map(), older:false, newer:false, loading:false, sheet:'', gallery:[], galleryKind:'media', galleryOffset:0, viewerIndex:0, searchToken:0, galleryToken:0, mute:false, audio:null, audioId:null, round:null};
state.expandedTranscripts=new Set();
state.loadToken=0;
const scroll = $('#scroll');
let toastTimer, floatingTimer, searchTimer;

function person(key) {
  const original = state.meta?.people[key] || {name:key,short:key,initials:'?'};
  return {...original, name:localStorage.getItem(`archive-name-${key}`) || original.name};
}
function peer() { return state.perspective === 'self' ? 'ariana' : 'self'; }
function avatar(key, extra='') { return `<span class="avatar ${key} ${extra}" aria-hidden="true"></span>`; }
function dateLabel(date, full=false) {
  if (!date) return '';
  return new Date(date.slice(0,10)+'T12:00:00+03:00').toLocaleDateString('ru-RU', {day:'numeric',month:full?'long':'short',...(full?{year:'numeric'}:{}),timeZone:'Europe/Moscow'}).replace(' г.','');
}
function timeLabel(date) { return date?.slice(11,16) || ''; }
function duration(media) {
  if (media.duration) { const n=Math.round(media.duration);return `${Math.floor(n/60)}:${String(n%60).padStart(2,'0')}`; }
  return (media.status || '').match(/\d{1,2}:\d{2}(?::\d{2})?/)?.[0] || '';
}
function toast(message) {
  $('#toast').textContent=message; $('#toast').hidden=false;
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('#toast').hidden=true,3200);
}
async function api(path, params={}) {
  if(window.hostedArchive)return window.hostedArchive.request(path,params);
  const query=new URLSearchParams(Object.entries(params).filter(([,v])=>v!==undefined&&v!==null));
  const response=await fetch(path+(query.size?'?'+query:''));
  if (!response.ok) { let error;try{error=(await response.json()).detail;}catch{}throw new Error(error || 'Не удалось загрузить данные'); }
  return response.json();
}
function updateIdentity() {
  const p=person(peer());$('#peer-name').textContent=p.name;
  $('#peer-avatar').className=`avatar ${peer()}`;$('#peer-avatar').textContent='';
  $('#peer-avatar').setAttribute('aria-label',`Профиль: ${p.name}`);
  document.title=`${p.name} · архив переписки`;
  $$('[data-perspective]').forEach(b=>{const selected=b.dataset.perspective===state.perspective;b.classList.toggle('selected',selected);b.setAttribute('aria-pressed',String(selected));});
}
function setPerspective(value) {
  if (!['self','ariana'].includes(value)) return;
  const anchor=visibleMessage();const oldTop=anchor?.getBoundingClientRect().top;
  state.perspective=value;localStorage.setItem('archive-perspective',value);
  updateIdentity();renderMessages();
  if(anchor){const next=$(`[data-message="${anchor.dataset.message}"]`);if(next)scroll.scrollTop+=next.getBoundingClientRect().top-oldTop;}
  if(!$('#profile').hidden)openProfile();
  if(state.sheet==='menu')openMenu();
  toast(`Смотришь от лица ${value==='self'?'Сергея':'Арианы'}`);
}
function preview(row) {
  if (!row) return 'Сообщение отсутствует в экспорте';
  return row.text || labels[row.kind || row.media?.[0]?.type] || 'Сообщение';
}
function waveform(id) {
  let seed=id;return Array.from({length:37},()=>{seed=(seed*16807)%2147483647;return `<span style="height:${4+seed%20}px"></span>`;}).join('');
}
function mediaMarkup(row, media, index) {
  const id=row.id, type=media.type;
  if(type==='call')return `<div class="missing-media">${icon('phone')}<div><strong>${esc(media.title||'Звонок')}</strong><small>${esc(media.status)}</small></div></div>`;
  if(!media.file)return `<div class="missing-media">${icon(type==='photo'?'photo':type==='voice'?'mic':type==='round'||type==='video'?'video':'file')}<div><strong>${esc(labels[type]||'Вложение')}</strong><small>Файл не сохранился в экспортах${media.status?' · '+esc(media.status):''}</small></div></div>`;
  if(type==='photo'||type==='sticker') {
    const width=media.width||260,height=media.height||260;
    return `<button class="photo-message" data-open-media="${id}" data-media-index="${index}" aria-label="Открыть фото" style="aspect-ratio:${width}/${height};max-height:420px"><img src="${mediaURL(media.thumb||media.file)}" loading="lazy" decoding="async" alt="Фото из переписки" width="${width}" height="${height}"></button>`;
  }
  if(type==='video')return `<button class="photo-message" data-open-media="${id}" data-media-index="${index}" aria-label="Смотреть видео" style="aspect-ratio:${media.width||4}/${media.height||3};max-height:380px">${media.thumb?`<img src="${mediaURL(media.thumb)}" loading="lazy" alt="Превью видео">`:`<video src="${mediaURL(media.file)}#t=0.1" preload="metadata" muted playsinline></video>`}<span class="video-play">${icon('play')}</span><span class="video-badge">${esc(duration(media)||'Видео')}</span></button>`;
  if(type==='round')return `<button class="round-player" data-round="${id}" aria-label="Воспроизвести видеокружочек">${media.thumb?`<img src="${mediaURL(media.thumb)}" loading="lazy" alt="Видеокружочек">`:''}<span class="video-play">${icon('play')}</span><span class="round-duration">${esc(duration(media))}</span></button>${transcriptMarkup(row,media)}`;
  if(type==='voice'||type==='audio')return `<div class="voice-card"><button class="audio-toggle" data-audio="${id}" aria-label="Воспроизвести голосовое сообщение">${icon(state.audioId===id&&state.audio&&!state.audio.paused?'pause':'play')}</button><div class="voice-info"><div class="wave-track" data-seek="${id}" aria-hidden="true">${waveform(id)}</div><div class="voice-duration" data-duration="${id}">${esc(duration(media)||media.status)}</div></div></div>${transcriptMarkup(row,media)}`;
  if(window.hostedArchive)return `<button class="file-link" data-open-media="${id}" data-media-index="${index}">${icon('file')}<span>${esc(media.title||'Файл')}<small>${esc(media.status)}</small></span></button>`;
  return `<a class="file-link" href="${mediaURL(media.file)}" download>${icon('file')}<span>${esc(media.title||'Файл')}<small>${esc(media.status)}</small></span></a>`;
}
function transcriptMarkup(row,media) {
  const expanded=state.expandedTranscripts.has(row.id);
  return media.transcript ? `<button class="transcript-toggle" data-transcript="${row.id}" aria-expanded="${expanded}">${icon('text')}<span>${expanded?'Скрыть расшифровку':'Расшифровка'}</span></button><div class="transcript" id="transcript-${row.id}" ${expanded?'':'hidden'}>${esc(media.transcript)}<small>Автоматическая расшифровка · возможны ошибки</small></div>` : '';
}
function messageMarkup(row, index) {
  const out=row.sender===state.perspective;
  const prev=state.rows[index-1],next=state.rows[index+1];
  const same=(other)=>other&&other.sender===row.sender&&other.date.slice(0,10)===row.date.slice(0,10)&&Math.abs(new Date(row.date)-new Date(other.date))<300000;
  const isRound=row.media?.[0]?.type==='round'&&row.media[0].file;
  const isPhoto=row.media?.some(m=>['photo','video','sticker'].includes(m.type)&&m.file);
  const groupStart=!same(prev),groupEnd=!same(next);
  let reply='';
  if(row.reply)reply=`<button class="reply-preview" data-jump="${row.reply}"><b>${row.replyPreview?esc(person(row.replyPreview.sender).name):'Ответ на сообщение'}</b>${esc(preview(row.replyPreview)).slice(0,180)}</button>`;
  const source=row.sources.length===1&&row.sources[0]!==state.meta.sources.at(-1).name?' · из раннего экспорта':'';
  return `${!prev||prev.date.slice(0,10)!==row.date.slice(0,10)?`<div class="date-separator"><button data-date="${row.date.slice(0,10)}">${esc(dateLabel(row.date,true))}</button></div>`:''}<article class="message ${out?'out':'in'} ${groupStart?'group-start':''} ${groupEnd?'group-end':''} ${isRound?'round-message':''}" data-message="${row.id}" data-seq="${row.seq}" data-day="${row.date.slice(0,10)}" aria-label="${esc(person(row.sender).short)}, ${timeLabel(row.date)}"><div class="bubble ${isPhoto?'media-bubble':''}">${row.forward?`<div class="forward-label">Переслано от ${esc(row.forward)}</div>`:''}${reply}${(row.media||[]).map((m,i)=>mediaMarkup(row,m,i)).join('')}${row.html?`<div class="msg-text">${row.html}</div>`:(!row.media?.length?'<span class="msg-text unavailable-text">Сообщение без текста</span>':'')}<span class="msg-meta" title="${esc(dateLabel(row.date,true)+' '+timeLabel(row.date)+source)}">${timeLabel(row.date)}</span>${row.reactions?.length?`<div class="reactions">${row.reactions.map(e=>`<span class="reaction">${esc(e)}</span>`).join('')}</div>`:''}</div></article>`;
}
function renderMessages() {
  stopRound();
  $('#messages').innerHTML=state.rows.map(messageMarkup).join('');
  $('#history-top').textContent=state.older?'':'Начало доступной истории';
  $('#history-bottom').textContent=state.newer?'':'Конец доступного экспорта';
  $$('img', $('#messages')).forEach(img=>img.addEventListener('error',()=>{img.alt='Файл недоступен';img.style.minHeight='80px';},{once:true}));
  updateScrollUI();
}
async function loadMessages(params={}, mode='replace') {
  if(state.loading&&mode!=='replace')return false;
  const token=++state.loadToken;
  state.loading=true;
  const oldHeight=scroll.scrollHeight, oldScroll=scroll.scrollTop;
  const oldAnchor=visibleMessage();
  const anchorId=oldAnchor?.dataset.message, anchorTop=oldAnchor?.getBoundingClientRect().top;
  try {
    const data=await api('/api/messages',params);
    if(token!==state.loadToken)return false;
    const incoming=data.messages;
    incoming.forEach(m=>state.map.set(m.id,m));
    if(mode==='older'){state.rows=[...incoming,...state.rows];state.older=data.hasOlder;}
    else if(mode==='newer'){state.rows=[...state.rows,...incoming];state.newer=data.hasNewer;}
    else {state.rows=incoming;state.older=data.hasOlder;state.newer=data.hasNewer;}
    state.rows=[...new Map(state.rows.map(m=>[m.id,m])).values()];
    if(state.rows.length>450){
      if(mode==='older'){state.rows=state.rows.slice(0,450);state.newer=true;}
      else if(mode==='newer'){state.rows=state.rows.slice(-450);state.older=true;}
    }
    renderMessages();
    if(mode==='older'||mode==='newer'){
      const restored=anchorId?$(`[data-message="${anchorId}"]`):null;
      if(restored)scroll.scrollTop+=restored.getBoundingClientRect().top-anchorTop;
      else scroll.scrollTop=mode==='older'?oldScroll+(scroll.scrollHeight-oldHeight):oldScroll;
    }
    else if(params.around){const target=$(`[data-message="${params.around}"]`);target?.scrollIntoView({block:'center'});target?.classList.add('focused');}
    else if(params.date)scroll.scrollTop=0;
    else scroll.scrollTop=scroll.scrollHeight;
    updateScrollUI();
    return true;
  } catch(error){
    if(token!==state.loadToken)return false;
    toast(error.message);
    if(!state.rows.length)$('#messages').innerHTML=`<div class="error-state">${esc(error.message)}<button data-action="retry">Повторить загрузку</button></div>`;
    return false;
  } finally{if(token===state.loadToken)state.loading=false;}
}
function visibleMessage(){const top=scroll.getBoundingClientRect().top+125;return $$('[data-message]',$('#messages')).find(el=>el.getBoundingClientRect().bottom>top);}
function updateScrollUI(){
  state.followBottom=scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<100;
  $('#to-bottom').classList.toggle('show',scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight>350||state.newer);
  const phoneRect=$('.phone').getBoundingClientRect();
  $$('.message.out', $('#messages')).forEach(message=>{
    const rect=message.getBoundingClientRect();
    if(rect.bottom>phoneRect.top&&rect.top<phoneRect.bottom){
      const fraction=Math.max(0,Math.min(1,(rect.top-phoneRect.top)/phoneRect.height));
      message.style.setProperty('--bubble-hue',String(281-fraction*51));
    }
  });
  const visible=visibleMessage();
  if(visible)$('#floating-date').textContent=dateLabel(visible.dataset.day,true);
}
window.addEventListener('resize',()=>requestAnimationFrame(()=>{
  if(state.followBottom&&!state.newer)scroll.scrollTop=scroll.scrollHeight;
  updateScrollUI();
}));
scroll.addEventListener('scroll',()=>{
  updateScrollUI();$('#floating-date').classList.add('show');clearTimeout(floatingTimer);floatingTimer=setTimeout(()=>$('#floating-date').classList.remove('show'),1300);
  if(state.loading||!state.rows.length)return;
  if(scroll.scrollTop<260&&state.older)loadMessages({before:state.rows[0].seq},'older');
  else if(scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<220&&state.newer)loadMessages({after:state.rows.at(-1).seq},'newer');
},{passive:true});
async function jumpTo(id){closeSheet();closeProfile();const loaded=await loadMessages({around:Number(id)});if(loaded)history.replaceState(null,'',`${location.pathname}?message=${id}&view=${state.perspective}`);}
$('#to-bottom').addEventListener('click',()=>{if(state.newer)loadMessages();else scroll.scrollTo({top:scroll.scrollHeight,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});});

function openSheet(title,kind,markup){
  state.sheet=kind;$('#sheet-title').textContent=title;$('#sheet-body').innerHTML=markup;$('#sheet').hidden=false;$('#sheet-extra').hidden=true;$('#sheet').scrollTop=0;$('#context-menu').hidden=true;
}
function closeSheet(){state.sheet='';$('#sheet').hidden=true;state.searchToken++;state.galleryToken++;}
function closeProfile(){
  const profile=$('#profile');
  if(profile.hidden)return;
  if(matchMedia('(prefers-reduced-motion: reduce)').matches){profile.hidden=true;return;}
  const token=state.profileCloseToken=(state.profileCloseToken||0)+1;
  profile.animate([{transform:'translateX(0)'},{transform:'translateX(100%)'}],{duration:220,easing:'cubic-bezier(.4,0,.6,1)'}).finished.then(()=>{if(state.profileCloseToken===token)profile.hidden=true;}).catch(()=>{});
}
function openMenu(){
  const current=person(state.perspective);
  openSheet('Ваш архив','menu',`<div class="menu-identity">${avatar(state.perspective)}<div><strong>${esc(current.name)}</strong><small>Просмотр от вашего лица</small></div></div><div class="section-label">Смотреть от лица</div><div class="menu-perspective"><div class="perspective-control"><button data-perspective="self">Сергея</button><button data-perspective="ariana">Арианы</button></div></div>${[['search','search','Поиск в переписке'],['calendar','calendar','Перейти к дате'],['gallery','photo','Фото и видео'],['voices','mic','Голосовые и расшифровки'],['rounds','video','Видеокружочки'],['settings','more','Об архиве и оформление']].map(([action,i,label])=>`<button class="menu-item" data-action="${action}">${icon(i)}${label}</button>`).join('')}<div class="menu-stat">${fmt(state.meta.messages)} сообщений<br>${dateLabel(state.meta.first,true)} — ${dateLabel(state.meta.last,true)}<br>Локальный архив · только чтение</div>`);
  updateIdentity();
  if(window.hostedArchive){const note=$('.menu-stat');if(note)note.innerHTML=note.innerHTML.replace('Локальный архив','Личный архив');}
}
function openCalendar(){
  const months=[];let d=new Date(state.meta.first.slice(0,7)+'-01T12:00:00');const end=new Date(state.meta.last);
  while(d<=end){const key=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-01`;months.push({key,label:d.toLocaleDateString('ru-RU',{month:'long'}),year:d.getFullYear()});d.setMonth(d.getMonth()+1);}
  openSheet('Перейти к дате','calendar',`<p class="setting-description">Открой любой день вашей переписки.</p><label for="jump-date" class="section-label">Дата сообщения</label><input type="date" id="jump-date" class="calendar-input" min="${state.meta.first.slice(0,10)}" max="${state.meta.last.slice(0,10)}" value="${visibleMessage()?.dataset.day||state.meta.last.slice(0,10)}"><button class="primary-button" id="jump-date-go">Открыть переписку</button><div class="section-label">Вся история по месяцам</div><div class="month-list">${months.reverse().map(m=>`<button data-jump-date="${m.key}">${m.label}<small>${m.year}</small></button>`).join('')}</div>`);
  $('#jump-date-go').onclick=()=>goDate($('#jump-date').value);
}
function goDate(date){if(!date)return;closeSheet();closeProfile();loadMessages({date});}
function searchSnippet(row,q){
  let text=row.text||row.media?.find(m=>m.transcript)?.transcript||labels[row.media?.[0]?.type]||'Сообщение';
  const pos=text.toLowerCase().indexOf(q.toLowerCase());
  if(pos>110)text='…'+text.slice(pos-85,pos+300);
  text=esc(text.slice(0,700));
  if(q){const escaped=esc(q).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');try{text=text.replace(new RegExp(escaped,'gi'),s=>`<mark>${s}</mark>`);}catch{}}
  return text;
}
function openSearch(initial=''){
  state.searchToken++;
  openSheet('Поиск','search',`<label class="search-box">${icon('search')}<input id="search-input" type="search" autocomplete="off" placeholder="Сообщения и расшифровки" aria-label="Поиск по переписке" value="${esc(initial)}"></label><div class="search-filters">${[['','Все'],['photo','Фото'],['video','Видео'],['voice','Голосовые'],['round','Кружочки']].map(([kind,label])=>`<button data-search-kind="${kind}" class="${kind===''?'selected':''}">${label}</button>`).join('')}</div><p id="search-count" class="search-count"></p><div id="search-results"><p class="empty-note">Поиск по сообщениям и доступным расшифровкам.<br>Слова остаются на этом компьютере.</p></div>`);
  state.searchKind='';state.searchOffset=0;state.searchResults=[];
  $('#search-input').addEventListener('input',()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>runSearch(false),220);});
  setTimeout(()=>$('#search-input')?.focus(),100);
  if(initial)runSearch(false);
}
async function runSearch(more=false){
  const input=$('#search-input');if(!input)return;
  const q=input.value.trim(), kind=state.searchKind||'';
  const token=++state.searchToken;
  if(!q&&!kind){$('#search-count').textContent='';$('#search-results').innerHTML='<p class="empty-note">Введите слово или выберите тип вложений.</p>';return;}
  if(!more){state.searchOffset=0;state.searchResults=[];}
  $('#search-count').textContent='Ищем…';
  try{
    const result=await api('/api/search',{q,kind,offset:state.searchOffset,limit:60});
    if(token!==state.searchToken||state.sheet!=='search')return;
    result.messages.forEach(r=>state.map.set(r.id,r));state.searchResults.push(...result.messages);state.searchOffset=state.searchResults.length;
    $('#search-count').textContent=`${fmt(result.count)} ${result.count===1?'результат':'результатов'}`;
    $('#search-results').innerHTML=state.searchResults.map(row=>`<button class="search-result" data-jump="${row.id}"><header><b>${esc(person(row.sender).name)}</b><time>${dateLabel(row.date)} · ${timeLabel(row.date)}</time></header><p>${searchSnippet(row,q)}</p>${row.media?.some(m=>m.transcript)?'<small class="search-count">Есть расшифровка</small>':''}</button>`).join('')+(state.searchOffset<result.count?'<button class="more-results" id="search-more">Показать ещё</button>':'')||'<p class="empty-note">Ничего не найдено.<br>Попробуй другое слово.</p>';
    if($('#search-more'))$('#search-more').onclick=()=>runSearch(true);
  }catch(error){if(token===state.searchToken)$('#search-count').textContent=error.message;}
}
async function openGallery(kind='media'){
  const title=kind==='voice'?'Голосовые':kind==='round'?'Видеокружочки':'Фото и видео';
  openSheet(title,'gallery',`<div class="search-filters">${[['media','Медиа'],['voice','Голосовые'],['round','Кружочки']].map(([k,label])=>`<button data-gallery-kind="${k}" class="${kind===k?'selected':''}">${label}</button>`).join('')}</div><p class="gallery-note">Только вложения с сохранившимися файлами. Доступные расшифровки находятся внутри сообщений.</p><div id="gallery-content"><div class="empty-note"><span class="spinner"></span></div></div>`);
  state.galleryKind=kind;state.gallery=[];state.galleryOffset=0;await loadGallery(false);
}
function galleryTiles(rows){return rows.map(row=>{const m=row.media.find(m=>m.file);return `<button class="media-tile ${m.type==='round'?'round-tile':''}" data-open-media="${row.id}" aria-label="${labels[m.type]} от ${esc(person(row.sender).short)}, ${dateLabel(row.date)}">${m.thumb||m.type==='photo'?`<img src="${mediaURL(m.thumb||m.file)}" loading="lazy" alt="${esc(labels[m.type])}">`:''}${m.type==='video'||m.type==='round'?icon('play'):''}<span class="tile-badge">${m.type==='photo'?dateLabel(row.date):esc(duration(m))}</span></button>`;}).join('');}
function galleryRows(rows){return rows.map(row=>{const m=row.media.find(m=>m.file);return `<button class="gallery-row" data-open-media="${row.id}"><span class="gallery-icon">${icon(m.type==='voice'?'mic':'video')}</span><span class="gallery-copy"><strong>${esc(person(row.sender).name)} · ${esc(duration(m))}</strong><p>${esc(m.transcript||'Расшифровка отсутствует')}</p><time>${dateLabel(row.date,true)} · ${timeLabel(row.date)}</time></span></button>`;}).join('');}
async function loadGallery(more=false){
  const token=++state.galleryToken;const profile=state.sheet!=='gallery';
  try{
    const data=await api('/api/search',{kind:state.galleryKind,available:true,offset:more?state.galleryOffset:0,limit:60});
    if(token!==state.galleryToken)return;
    if(!more)state.gallery=[];state.gallery.push(...data.messages);state.galleryOffset=state.gallery.length;
    data.messages.forEach(m=>state.map.set(m.id,m));
    const target=profile?$('#profile-media'):$('#gallery-content');if(!target)return;
    target.innerHTML=`<div class="${state.galleryKind==='voice'?'gallery-list':'media-grid'}">${state.galleryKind==='voice'?galleryRows(state.gallery):galleryTiles(state.gallery)}</div>${state.galleryOffset<data.count?'<button class="more-results" id="gallery-more">Загрузить ещё</button>':''}${!data.count?'<p class="empty-note">В этом разделе нет доступных файлов.</p>':''}`;
    if($('#gallery-more'))$('#gallery-more').onclick=()=>loadGallery(true);
  }catch(error){toast(error.message);}
}
const profileGifts = {
  ring:{name:'Кольцо',sheet:'ariana',x:24,y:570},
  bear:{name:'Мишка',sheet:'ariana',x:209,y:570},
  present:{name:'Подарок',sheet:'ariana',x:394,y:570},
  bear2:{name:'Мишка',sheet:'ariana',x:24,y:755},
  heart:{name:'Сердце',sheet:'ariana',x:209,y:755},
  clover:{name:'Клевер',sheet:'self',x:24,y:923},
  noodles:{name:'Лапша',sheet:'self',x:209,y:923},
  wreath:{name:'Венок',sheet:'self',x:394,y:923},
  rocket:{name:'Ракета',sheet:'self',x:24,y:1110}
};
function giftIDs(key){return key==='self'?['ring','clover','noodles','wreath','rocket']:['ring','bear','present','bear2','heart'];}
function giftArt(id){
  const gift=profileGifts[id];
  return `<span class="gift-art" style="--gift-sheet:var(--gifts-${gift.sheet});background-position:${gift.x/418*100}% ${gift.y/1110*100}%" role="img" aria-label="${esc(gift.name)}"></span>`;
}
function showProfileSection(kind){
  ++state.galleryToken;
  state.profileKind=kind;
  $$('[data-profile-kind]').forEach(button=>{const selected=button.dataset.profileKind===kind;button.classList.toggle('selected',selected);button.setAttribute('aria-selected',String(selected));});
  if(kind==='gifts'){
    $('#profile-media').innerHTML=`<div class="gift-grid">${giftIDs(peer()).map(id=>`<button class="gift-card" data-gift="${id}" aria-label="${esc(profileGifts[id].name)}">${giftArt(id)}</button>`).join('')}</div>`;
    return;
  }
  state.galleryKind=kind;state.galleryOffset=0;state.gallery=[];loadGallery(false);
}
function openGift(id){
  const gift=profileGifts[id];if(!gift)return;
  openSheet(gift.name,'gift',`<div class="gift-detail">${giftArt(id)}<h2>${esc(gift.name)}</h2></div>`);
}
function openProfile(){
  state.profileCloseToken=(state.profileCloseToken||0)+1;
  $('#profile').getAnimations().forEach(animation=>animation.cancel());
  closeSheet();const key=peer(),p=person(key),isAriana=key==='ariana';
  $('#profile').innerHTML=`<div class="profile-hero ${isAriana?'':'self-profile'}"><div class="profile-top-actions"><button data-action="close-profile" aria-label="Назад к чату">${icon('back')}</button><button data-action="settings">Изм.</button></div>${avatar(key)}<div class="profile-nameplate"><h1>${esc(p.profileName||p.name)}</h1><p class="profile-status">архив профиля</p></div><div class="profile-actions">${[['call','phone','звонок'],...(isAriana?[['call','video','видео']]:[]),['sound','bell',state.mute?'без звука':'звук'],['search','search','поиск'],['settings','more','ещё']].map(([action,i,label])=>`<button data-action="${action}">${icon(i)}${label}</button>`).join('')}</div>${p.music?`<div class="profile-music">♫ ${esc(p.music.split(' · ')[0])} <span>${esc(p.music.split(' · ')[1]||'')}</span></div>`:''}</div><div class="profile-body">${p.channel?`<div class="profile-channel-label"><span>КАНАЛ</span><span>${p.channelSubscribers?esc(p.channelSubscribers)+' подписчиков · на скриншоте':'со скриншота'}</span></div><button class="profile-channel" data-channel="${esc(p.channel)}"><span class="channel-avatar" aria-hidden="true"></span><div><strong>${esc(p.channel)}</strong><span>${esc(p.channelPreview||'Сообщения канала в вашей переписке')}</span></div></button>`:''}<div class="profile-card">${p.phone?`<button class="profile-field" data-copy="${esc(p.phone)}"><small>мобильный</small><p class="blue">${esc(p.phone)}</p></button>`:''}${p.username?`<button class="profile-field" data-copy="${esc(p.username)}"><small>имя пользователя</small><p class="blue">${esc(p.username)}</p></button>`:''}${p.birthday?`<div class="profile-field"><small>день рождения</small><p>${esc(p.birthday)}${p.age?' ('+esc(p.age)+' лет)':''}</p></div>`:''}${p.bio?`<div class="profile-field"><small>о себе</small><p>${esc(p.bio)}</p></div>`:''}</div><p class="profile-source">Фото и оформление из присланных скриншотов. Статус не обновляется.</p><div class="segmented profile-tabs" role="tablist" aria-label="Разделы профиля"><button data-profile-kind="gifts" role="tab">Подарки <span aria-hidden="true">💍 🧸 🎁</span></button><button data-profile-kind="media" role="tab">Медиа</button><button data-profile-kind="voice" role="tab">Голосовые</button><button data-profile-kind="round" role="tab">Кружочки</button></div><div id="profile-media"></div></div>`;
  $('#profile').hidden=false;$('#profile').scrollTop=0;showProfileSection('gifts');
}
function openSettings(){
  openSheet('Об архиве','settings',`<div class="setting-card"><div class="setting-row"><label for="name-self">Твоё имя</label><input type="text" id="name-self" value="${esc(person('self').name)}" maxlength="40"></div><div class="setting-row"><label for="name-ariana">Имя Арианы</label><input type="text" id="name-ariana" value="${esc(person('ariana').name)}" maxlength="40"></div><div class="setting-row"><label for="mute-media">Медиа без звука</label><input id="mute-media" type="checkbox" ${state.mute?'checked':''}></div></div><button class="primary-button" id="save-settings">Сохранить оформление</button><p class="setting-description">Смена стороны меняет расположение входящих и исходящих сообщений. Оригинальная история остаётся неизменной.</p><div class="section-label">Доступные данные</div><div class="setting-card"><div class="setting-row">${fmt(state.meta.messages)} сообщений</div><div class="setting-row">${fmt(state.meta.available.photo)} фото · ${fmt(state.meta.available.video)} видео</div><div class="setting-row">${fmt(state.meta.available.voice)} голосовых · ${fmt(state.meta.available.round)} кружочка</div><div class="setting-row">${fmt(state.meta.available.transcripts)} расшифровок</div></div><p class="setting-description">Это локальный архив для чтения. Сообщения не отправляются, звонки и живые статусы недоступны. Расшифровки созданы автоматически и могут содержать ошибки. Более ранние экспорты дополняют поздние; сохранён последний доступный вариант текста.</p><div class="section-label">Источники истории</div>${state.meta.sources.map(s=>`<p class="source-row">${esc(s.name)} · ${fmt(s.messages)}</p>`).join('')}<p class="setting-description">Медиа читаются из исходных папок Telegram Desktop в «Загрузках». Не удаляй и не переименовывай их. Доступ к сайту открыт только на этом компьютере.</p>`);
  if(window.hostedArchive){
    $$('.setting-description',$('#sheet-body')).forEach(note=>{
      if(note.textContent.startsWith('Это локальный архив'))note.textContent='Это архив для чтения. Сообщения не отправляются, звонки и живые статусы недоступны. Расшифровки могут содержать ошибки. История и предпросмотры расшифровываются в браузере после ввода пароля.';
      if(note.textContent.startsWith('Медиа читаются'))note.textContent='Оригиналы находятся в Google Диске и подчиняются его разрешениям. Предпросмотры сохранены в зашифрованном пакете сайта. Некоторые оригиналы могут ещё загружаться; для закрытых файлов Google может запросить вход.';
    });
  }
  $('#save-settings').onclick=()=>{
    for(const key of ['self','ariana']){const value=$(`#name-${key}`).value.trim();if(value)localStorage.setItem(`archive-name-${key}`,value);}
    state.mute=$('#mute-media').checked;if(state.audio)state.audio.muted=state.mute;if(state.round)state.round.muted=state.mute;
    updateIdentity();renderMessages();toast('Оформление сохранено');
  };
}

function stopRound(){if(state.round){state.round.pause();state.round.closest('.round-player')?.classList.remove('playing');state.round=null;}}
function toggleRound(id){
  if(window.hostedArchive){openMedia(id);return;}
  const row=state.map.get(Number(id)),media=row?.media.find(m=>m.type==='round'&&m.file),button=$(`[data-round="${id}"]`);
  if(!media||!button)return;
  if(state.audio&&!state.audio.paused)state.audio.pause();
  let video=$('video',button);
  if(!video){video=document.createElement('video');video.src=`/video/${media.file}.mp4`;if(media.thumb)video.poster=mediaURL(media.thumb);video.playsInline=true;video.muted=state.mute;video.preload='metadata';video.setAttribute('aria-label','Видеокружочек');button.insertBefore(video,button.firstChild);const img=$('img',button);if(img)img.hidden=true;
    video.addEventListener('ended',()=>{button.classList.remove('playing');video.currentTime=0;});video.addEventListener('error',()=>toast('Этот видеоформат не поддерживается браузером. Файл можно скачать через медиатеку.'));
  }
  if(video.paused){if(state.round!==video)stopRound();state.round=video;video.play().then(()=>button.classList.add('playing')).catch(()=>toast('Не удалось воспроизвести видео'));}
  else{video.pause();button.classList.remove('playing');}
}
function updateAudioUI(){
  const audio=state.audio;if(!audio)return;
  const playing=!audio.paused;const progress=audio.duration?audio.currentTime/audio.duration:0;
  $$('[data-audio]').forEach(button=>{const active=Number(button.dataset.audio)===state.audioId;button.innerHTML=icon(active&&playing?'pause':'play');button.setAttribute('aria-label',active&&playing?'Пауза':'Воспроизвести голосовое сообщение');});
  const wave=$(`[data-seek="${state.audioId}"]`);if(wave)$$('span',wave).forEach((bar,i)=>bar.classList.toggle('played',i/37<=progress));
  $('#mini-play').innerHTML=icon(playing?'pause':'play');
  const elapsed=$(`[data-duration="${state.audioId}"]`);if(elapsed&&audio.currentTime>0){const n=Math.floor(audio.currentTime);elapsed.textContent=`${Math.floor(n/60)}:${String(n%60).padStart(2,'0')} / ${duration(state.map.get(state.audioId).media[0])}`;}
}
async function toggleAudio(id){
  if(window.hostedArchive){openMedia(id);return;}
  id=Number(id);const row=state.map.get(id),media=row?.media.find(m=>['voice','audio'].includes(m.type)&&m.file);if(!media)return;
  stopRound();
  if(state.audioId===id&&state.audio){if(state.audio.paused)state.audio.play().catch(()=>toast('Не удалось воспроизвести аудио'));else state.audio.pause();return;}
  if(state.audio)state.audio.pause();
  const audio=new Audio(`/audio/${media.file}.mp3`);state.audio=audio;state.audioId=id;audio.muted=state.mute;
  for(const event of ['timeupdate','play','pause','ended'])audio.addEventListener(event,updateAudioUI);
  audio.addEventListener('error',()=>toast('Аудиофайл не удалось воспроизвести'));
  $('#mini-player').hidden=false;$('#mini-author').textContent=person(row.sender).name;$('#mini-label').textContent=`Голосовое · ${dateLabel(row.date)} · ${duration(media)}`;
  try{await audio.play();}catch(error){toast('Не удалось запустить аудио: '+error.message);}
}
$('#mini-play').onclick=()=>{if(state.audio)state.audio.paused?state.audio.play():state.audio.pause();};
$('#mini-close').onclick=()=>{state.audio?.pause();$('#mini-player').hidden=true;};
$('#mini-goto').onclick=()=>jumpTo(state.audioId);

let viewerItems=[],viewerCurrent=null;
function openMedia(id,index=0){
  const row=state.map.get(Number(id));if(!row)return;
  const media=row.media[index]||row.media.find(m=>m.file);if(!media?.file){toast('Файл не сохранился');return;}
  if(state.audio)state.audio.pause();stopRound();
  viewerItems=state.gallery.length?state.gallery:state.rows.filter(r=>r.media.some(m=>m.file));
  state.viewerIndex=viewerItems.findIndex(r=>r.id===row.id);
  showViewer(row,media);
  if(!$('#viewer').open)$('#viewer').showModal();
}
function showViewer(row,media){
  viewerCurrent=row;const type=media.type;
  $('#viewer-info').innerHTML=`${esc(person(row.sender).name)}<small>${dateLabel(row.date,true)} · ${timeLabel(row.date)}</small>`;
  $('#viewer-download').href=mediaURL(media.file);
  $('#viewer-download').setAttribute('download',`${labels[type]||'file'}-${row.id}`);
  if(window.hostedArchive){window.hostedArchive.showMedia(row,media);$('#viewer-caption').textContent=row.text.slice(0,400);$('#viewer-prev').hidden=state.viewerIndex<=0;$('#viewer-next').hidden=state.viewerIndex<0||state.viewerIndex>=viewerItems.length-1;return;}
  if(type==='photo'||type==='sticker')$('#viewer-content').innerHTML=`<img src="${mediaURL(media.file)}" alt="Фото из переписки">`;
  else if(type==='video'||type==='round')$('#viewer-content').innerHTML=`<video ${type==='round'?'class="viewer-round"':''} src="/video/${media.file}.mp4" ${media.thumb?`poster="${mediaURL(media.thumb)}"`:''} controls autoplay playsinline ${state.mute?'muted':''}></video>`;
  else if(type==='voice'||type==='audio')$('#viewer-content').innerHTML=`<div class="voice-view"><audio src="/audio/${media.file}.mp3" controls autoplay ${state.mute?'muted':''}></audio>${media.transcript?`<div class="viewer-transcript">${esc(media.transcript)}</div>`:'<p class="gallery-note">Расшифровка отсутствует</p>'}</div>`;
  else $('#viewer-content').innerHTML=`<a class="file-link" href="${mediaURL(media.file)}" download>${icon('file')} Скачать ${esc(media.title||'файл')}</a>`;
  $('#viewer-caption').textContent=row.text.length>400?row.text.slice(0,400)+'…':row.text;
  $('#viewer-prev').hidden=state.viewerIndex<=0;$('#viewer-next').hidden=state.viewerIndex<0||state.viewerIndex>=viewerItems.length-1;
}
function closeViewer(){ $$('video,audio',$('#viewer')).forEach(v=>v.pause());$('#viewer-content').innerHTML='';$('#viewer').close();}
$('#viewer-close').onclick=closeViewer;
$('#viewer').addEventListener('cancel',event=>{event.preventDefault();closeViewer();});
$('#viewer-goto').onclick=()=>{const id=viewerCurrent?.id;closeViewer();if(id)jumpTo(id);};
function viewerStep(delta){const row=viewerItems[state.viewerIndex+delta];if(!row)return;state.viewerIndex+=delta;$$('video,audio',$('#viewer')).forEach(v=>v.pause());showViewer(row,row.media.find(m=>m.file));}
$('#viewer-prev').onclick=()=>viewerStep(-1);$('#viewer-next').onclick=()=>viewerStep(1);

async function copy(text){try{await navigator.clipboard.writeText(text);toast('Скопировано');}catch{toast('Браузер не разрешил копирование');}}
function contextMenu(row,event){
  event.preventDefault();const menu=$('#context-menu'),rect=$('.phone').getBoundingClientRect();
  menu.innerHTML=`<button data-copy-message="${row.id}">Скопировать текст${icon('copy')}</button><button data-copy-link="${row.id}">Ссылка на сообщение${icon('link')}</button><button data-show-source="${row.id}">Источники сообщения${icon('file')}</button>`;
  menu.hidden=false;menu.style.top=`${Math.max(115,Math.min(event.clientY-rect.top,rect.height-190))}px`;menu.style.left=`${Math.max(10,Math.min(event.clientX-rect.left,rect.width-230))}px`;
}
$('#messages').addEventListener('contextmenu',event=>{const article=event.target.closest('[data-message]');if(article)contextMenu(state.map.get(Number(article.dataset.message)),event);});
document.addEventListener('click',event=>{
  const button=event.target.closest('button,a');
  if(!event.target.closest('#context-menu'))$('#context-menu').hidden=true;
  const spoiler=event.target.closest('.spoiler');if(spoiler)spoiler.classList.toggle('revealed');
  if(!button)return;
  if(button.dataset.perspective){setPerspective(button.dataset.perspective);return;}
  if(button.dataset.jump){jumpTo(button.dataset.jump);return;}
  if(button.dataset.date){openCalendar();$('#jump-date').value=button.dataset.date;return;}
  if(button.dataset.jumpDate){goDate(button.dataset.jumpDate);return;}
  if(button.dataset.openMedia){openMedia(button.dataset.openMedia,Number(button.dataset.mediaIndex||0));return;}
  if(button.dataset.round){toggleRound(button.dataset.round);return;}
  if(button.dataset.audio){toggleAudio(button.dataset.audio);return;}
  if(button.dataset.transcript){const text=$(`#transcript-${button.dataset.transcript}`);text.hidden=!text.hidden;const id=Number(button.dataset.transcript);if(text.hidden)state.expandedTranscripts.delete(id);else state.expandedTranscripts.add(id);button.setAttribute('aria-expanded',String(!text.hidden));$('span',button).textContent=text.hidden?'Расшифровка':'Скрыть расшифровку';return;}
  if(button.hasAttribute('data-search-kind')){state.searchKind=button.dataset.searchKind;$$('[data-search-kind]').forEach(b=>b.classList.toggle('selected',b===button));runSearch(false);return;}
  if(button.dataset.galleryKind){openGallery(button.dataset.galleryKind);return;}
  if(button.dataset.profileKind){showProfileSection(button.dataset.profileKind);return;}
  if(button.dataset.gift){openGift(button.dataset.gift);return;}
  if(button.dataset.copy){copy(button.dataset.copy);return;}
  if(button.dataset.copyMessage){const row=state.map.get(Number(button.dataset.copyMessage));copy(row.text||row.media.find(m=>m.transcript)?.transcript||preview(row));$('#context-menu').hidden=true;return;}
  if(button.dataset.copyLink){copy(`${location.origin}${location.pathname}?message=${button.dataset.copyLink}&view=${state.perspective}`);$('#context-menu').hidden=true;return;}
  if(button.dataset.showSource){const row=state.map.get(Number(button.dataset.showSource));toast(row.sources.join(' · '));$('#context-menu').hidden=true;return;}
  if(button.dataset.channel){openSearch(button.dataset.channel);return;}
  const action=button.dataset.action;
  if(action==='menu')openMenu();
  else if(action==='search')openSearch();
  else if(action==='calendar')openCalendar();
  else if(action==='gallery')openGallery('media');
  else if(action==='voices')openGallery('voice');
  else if(action==='rounds')openGallery('round');
  else if(action==='profile')openProfile();
  else if(action==='close-profile')closeProfile();
  else if(action==='close-sheet')closeSheet();
  else if(action==='settings')openSettings();
  else if(action==='call')toast('Звонки недоступны в архиве');
  else if(action==='sound'){state.mute=!state.mute;if(state.audio)state.audio.muted=state.mute;if(state.round)state.round.muted=state.mute;toast(state.mute?'Медиа без звука':'Звук включён');}
  else if(action==='fullscreen'){$('body').classList.toggle('full-chat');button.textContent=$('body').classList.contains('full-chat')?'Свернуть':'Развернуть чат';}
  else if(action==='retry')loadMessages();
});
$('#messages').addEventListener('click',event=>{
  const wave=event.target.closest('[data-seek]');if(!wave)return;const id=Number(wave.dataset.seek);if(state.audioId===id&&state.audio?.duration){const rect=wave.getBoundingClientRect();state.audio.currentTime=state.audio.duration*Math.max(0,Math.min(1,(event.clientX-rect.left)/rect.width));}
});
document.addEventListener('keydown',event=>{
  if((event.ctrlKey||event.metaKey)&&event.key.toLowerCase()==='k'){event.preventDefault();openSearch();}
  if(event.key==='Escape'){if($('#viewer').open)return;if(!$('#context-menu').hidden)$('#context-menu').hidden=true;else if(!$('#sheet').hidden)closeSheet();else closeProfile();}
  if($('#viewer').open&&event.key==='ArrowLeft')viewerStep(-1);
  if($('#viewer').open&&event.key==='ArrowRight')viewerStep(1);
});
function clock(){$('#clock').textContent=new Date().toLocaleTimeString('ru-RU',{hour:'2-digit',minute:'2-digit',timeZone:'Europe/Moscow'});}
clock();setInterval(clock,30000);
async function init(){
  try{
    state.meta=await api('/api/meta');
    const params=new URLSearchParams(location.search);if(['self','ariana'].includes(params.get('view')))state.perspective=params.get('view');
    updateIdentity();
    $('#archive-stats').innerHTML=`<b>${fmt(state.meta.messages)}</b> сообщений<br><b>${fmt(state.meta.available.photo)}</b> фото · <b>${fmt(state.meta.available.video)}</b> видео<br><b>${fmt(state.meta.available.voice)}</b> голосовых<br><b>${fmt(state.meta.available.round)}</b> видеокружочка<br><b>${fmt(state.meta.available.transcripts)}</b> расшифровок<br><br>${dateLabel(state.meta.first)} ${state.meta.first.slice(0,4)} —<br>${dateLabel(state.meta.last)} ${state.meta.last.slice(0,4)}`;
    await loadMessages(params.get('message')?{around:Number(params.get('message'))}:{});
  }catch(error){$('#messages').innerHTML=`<div class="error-state">Не удалось открыть архив.<br>${esc(error.message)}<button data-action="retry">Повторить</button></div>`;}
}
init();
