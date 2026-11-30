export class ArchiveStore {
  constructor(meta, rows) {
    this.meta=meta;
    this.rows=rows;
    this.byId=new Map(rows.map((row,index)=>[row.id,{row,index}]));
    this.searchText=null;
  }
  enrich(rows) {
    return rows.map(row=>({...row,replyPreview:row.reply?this.reply(row.reply):undefined}));
  }
  reply(id) {
    const row=this.byId.get(id)?.row;
    return row?{id:row.id,sender:row.sender,text:row.text,kind:row.media?.[0]?.type||'text'}:undefined;
  }
  request(path, params={}) {
    if(path==='/api/meta')return this.meta;
    const limit=Math.min(200,Math.max(1,Number(params.limit)||90));
    if(path==='/api/messages') {
      let start=0,end=this.rows.length;
      if(params.around!==undefined){
        const found=this.byId.get(Number(params.around));
        if(!found)throw new Error('Сообщение отсутствует в доступных экспортах');
        start=Math.max(0,found.index-Math.floor(limit/2));end=start+limit;
      }else if(params.date){
        start=this.rows.findIndex(r=>r.date>=params.date);if(start<0)start=this.rows.length;end=start+limit;
      }else if(params.after!==undefined){
        start=this.rows.findIndex(r=>r.seq>Number(params.after));if(start<0)start=this.rows.length;end=start+limit;
      }else{
        if(params.before!==undefined){end=this.rows.findIndex(r=>r.seq>=Number(params.before));if(end<0)end=this.rows.length;}
        start=Math.max(0,end-limit);
      }
      const selected=this.rows.slice(start,Math.min(end,this.rows.length));
      return {messages:this.enrich(selected),hasOlder:!!selected.length&&start>0,hasNewer:!!selected.length&&start+selected.length<this.rows.length};
    }
    if(path==='/api/search') {
      const q=String(params.q||'').trim().toLocaleLowerCase('ru-RU');
      const kinds=params.kind==='media'?['photo','video']:params.kind==='speech'?['voice','round','audio']:params.kind?[params.kind]:null;
      if(q&&!this.searchText)this.searchText=this.rows.map(r=>[r.text,r.forward,...(r.media||[]).map(m=>m.transcript)].filter(Boolean).join('\n').toLocaleLowerCase('ru-RU'));
      const matching=[];
      for(let i=this.rows.length-1;i>=0;i--){
        const row=this.rows[i],media=row.media?.[0];
        if(kinds&&!kinds.includes(media?.type))continue;
        if(params.available&&!media?.file)continue;
        if(q&&!this.searchText[i].includes(q))continue;
        matching.push(row);
      }
      const offset=Math.max(0,Number(params.offset)||0);
      return {messages:this.enrich(matching.slice(offset,offset+limit)),count:matching.length};
    }
    throw new Error('Неизвестный запрос архива');
  }
}
