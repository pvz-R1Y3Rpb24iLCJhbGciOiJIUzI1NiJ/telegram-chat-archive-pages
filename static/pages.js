/* Static hosting adapter. Password and Google credentials are never sent here. */
(() => {
  const base=new URL('./',location.href);
  const cached=new Map(), pending=new Map();
  let key,store,packet,resolveReady;
  const ready=new Promise(resolve=>{resolveReady=resolve;});
  const hex=value=>Uint8Array.from(value.match(/../g),x=>parseInt(x,16));
  async function decrypt(bytes){const data=new Uint8Array(bytes);return crypto.subtle.decrypt({name:'AES-GCM',iv:data.slice(0,12)},key,data.slice(12));}
  async function preview(id){
    if(cached.has(id))return cached.get(id);
    if(!packet?.previews[id])return '';
    if(pending.has(id))return pending.get(id);
    const request=(async()=>{
      const response=await fetch(new URL(`secure/previews/${id}.bin`,base));
      if(!response.ok)return '';
      const bytes=await decrypt(await response.arrayBuffer());
      const url=URL.createObjectURL(new Blob([bytes],{type:packet.previews[id]}));cached.set(id,url);return url;
    })().catch(()=> '');
    pending.set(id,request);return request;
  }
  async function previews(rows){
    const ids=[...new Set(rows.flatMap(row=>(row.media||[]).map(m=>m.thumb||(m.type==='photo'?m.file:null))).filter(Boolean))];
    let cursor=0;
    await Promise.all(Array.from({length:Math.min(8,ids.length)},async()=>{while(cursor<ids.length)await preview(ids[cursor++]);}));
  }
  function driveURL(id,previewMode=false){return `https://drive.google.com/file/d/${encodeURIComponent(id)}/${previewMode?'preview':'view'}`;}
  window.hostedArchive={
    async request(path,params){await ready;const result=store.request(path,params);if(Array.isArray(result.messages))await previews(result.messages);return result;},
    mediaURL(id){return cached.get(id)||'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';},
    driveURL(key){return packet?.drive[key]?driveURL(packet.drive[key]):null;},
    showMedia(row,media){
      const target=document.querySelector('#viewer-content'),download=document.querySelector('#viewer-download');
      const id=packet.drive[media.file];
      target.replaceChildren();
      if(!id){const note=document.createElement('p');note.className='empty-note';note.textContent='Этот файл ещё загружается на Google Диск.';target.append(note);download.hidden=true;return;}
      download.hidden=false;download.href=driveURL(id);download.removeAttribute('download');download.target='_blank';download.rel='noopener noreferrer';download.setAttribute('aria-label','Открыть оригинал на Google Диске');
      const box=document.createElement('div');box.className='drive-embed';
      if(media.type==='photo'&&cached.has(media.thumb||media.file)){
        const image=document.createElement('img');image.src=cached.get(media.thumb||media.file);image.alt='Предпросмотр фото';image.style.maxHeight='70%';box.append(image);
      }else{
        const iframe=document.createElement('iframe');iframe.src=driveURL(id,true);iframe.allow='autoplay; fullscreen';iframe.referrerPolicy='no-referrer';iframe.title='Вложение на Google Диске';box.append(iframe);
      }
      const link=document.createElement('a');link.href=driveURL(id);link.target='_blank';link.rel='noopener noreferrer';link.textContent='Открыть оригинал на Google Диске';box.append(link);
      const note=document.createElement('small');note.textContent='Доступ к оригиналу определяется разрешениями Google Диска. Для закрытого файла может потребоваться вход в Google.';box.append(note);target.append(box);
    }
  };
  const gate=document.createElement('section');gate.className='archive-lock';gate.setAttribute('aria-label','Открыть личный архив');
  gate.innerHTML='<form><div class="lock-mark"><svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V6a4 4 0 0 1 8 0v4M12 14v3"/></svg></div><h1>Личная история</h1><p>Переписка зашифрована.<br>Введи пароль, чтобы открыть архив.</p><label for="archive-password">Пароль архива</label><input id="archive-password" type="password" autocomplete="current-password" required><button type="submit">Открыть архив</button><p class="lock-error" role="status"></p><small>Неофициальный архив. Не связан с Telegram.<br>Пароль используется для расшифровки в этом браузере.</small></form>';
  document.body.append(gate);
  gate.querySelector('form').addEventListener('submit',async event=>{
    event.preventDefault();const button=gate.querySelector('button'),error=gate.querySelector('.lock-error'),input=gate.querySelector('input');
    button.disabled=true;button.textContent='Открываем…';error.textContent='';
    try{
      const configResponse=await fetch(new URL('secure/config.json',base));if(!configResponse.ok)throw Error('Сайт ещё не подготовлен');
      const config=await configResponse.json();
      const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(input.value),'PBKDF2',false,['deriveKey']);
      key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:hex(config.salt),iterations:config.iterations,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['decrypt']);
      const response=await fetch(new URL('secure/archive.bin',base));if(!response.ok)throw Error('Данные архива недоступны');
      const compressed=await decrypt(await response.arrayBuffer());
      const text=await new Response(new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      packet=JSON.parse(text);input.value='';
      const {ArchiveStore}=await import('./archive-store.mjs');store=new ArchiveStore(packet.meta,packet.rows);
      const profile=await preview('profile');
      if(profile){const style=document.createElement('style');style.textContent=`.avatar.ariana,.profile-channel .channel-avatar{background-image:url("${profile}")}`;document.head.append(style);}
      for(const id of ['profile-self','gifts-self','gifts-ariana']){
        const url=await preview(id);
        if(url)document.documentElement.style.setProperty(`--${id}`,`url("${url}")`);
      }
      const subtitle=document.querySelector('.rail-brand small');if(subtitle)subtitle.textContent=`${packet.meta.people.self.name} и ${packet.meta.people.ariana.short}`;
      document.querySelectorAll('[data-perspective]').forEach(b=>b.textContent=packet.meta.people[b.dataset.perspective].short);
      gate.remove();resolveReady();
    }catch(e){error.textContent=e.name==='OperationError'?'Неверный пароль. Попробуй ещё раз.':e.message||'Не удалось открыть архив';button.disabled=false;button.textContent='Открыть архив';}
  });
})();
