/* Wanderia Smart Planner 1.0.1 — read-only Phase 1 Lite. No API or storage writes. */
(function (root) {
  'use strict';
  const VERSION = '1.0.1-lite';
  const arr = v => Array.isArray(v) ? v : [];
  const str = v => String(v ?? '').trim();
  const norm = v => str(v).normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  const split = v => str(v).split(/[、，,／/｜|]+/).map(str).filter(Boolean);
  const minute = v => { const m = /^(\d{1,2}):(\d{2})$/.exec(str(v)); return m && +m[1] < 24 && +m[2] < 60 ? +m[1]*60 + +m[2] : null; };
  const clock = n => `${String(Math.floor(n/60)).padStart(2,'0')}:${String(n%60).padStart(2,'0')}`;
  const dayKey = v => { const m = /(?:^|[/-])(\d{1,2})[/-](\d{1,2})$/.exec(str(v)); return m ? `${+m[1]}/${+m[2]}` : norm(v); };
  const sameDay = (a,b) => dayKey(a) === dayKey(b);
  const esc = v => str(v).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const overlap = (a,b,c,d) => a < d && b > c;
  const isMeal = r => r.category === '美食' && !['點心','飲品'].includes(r.subType);
  const isSelected = r => r.selected === true && ['景點','美食'].includes(r.category);
  const eligible = (r,s) => isSelected(r) || (s.includeGifts && r.selected === true && r.category === '伴手禮');
  const dur = (r,s) => {
    if(r.category==='伴手禮') return s.gift;
    if(r.category==='景點') {
      const hint = [r.name,r.note,r.memo].map(str).join(' ');
      if(/打卡|拍照點|取景|攝影點|photo spot/i.test(hint)) return s.photo;
      if(/博物館|美術館|遊樂園|主題樂園|水族館|動物園|museum|aquarium|theme park/i.test(str(r.name))) return s.large;
      return s.spot;
    }
    return isMeal(r) ? s.meal : r.subType==='飲品' ? s.drink : s.snack;
  };
  const windows = [[480,630],[690,840],[1020,1200]];
  function makeDays(trip) {
    const regions = arr(trip.regions).map(str).filter(Boolean);
    return arr(trip.daysMeta).map((d,i)=>{
      const zones = arr(d.zones).map(str).filter(Boolean);
      const exact = regions.find(r=>norm(r)===norm(d.region));
      const zoneMatch = regions.filter(r=>zones.some(z=>norm(z)===norm(r)));
      const recMatch = [...new Set(arr(trip.recommendations).filter(r=>zones.some(z=>split(r.district).some(x=>norm(x)===norm(z)))).map(r=>str(r.region)).filter(r=>regions.includes(r)))];
      return {date:str(d.date), label:str(d.heading)||str(d.date), city:exact || (zoneMatch.length===1?zoneMatch[0]:recMatch.length===1?recMatch[0]:regions.length===1?regions[0]:''), zones, enabled:true, index:i};
    });
  }
  function validate(s) {
    if (!Number.isInteger(s.start)||!Number.isInteger(s.end)||s.start<0||s.end>1440||s.start>=s.end) throw Error('每日結束時間必須晚於開始時間。');
    for(const k of ['spot','photo','large','meal','snack','drink','gift','fixed']) if(!Number.isInteger(s[k])||s[k]<5||s[k]>720) throw Error('停留時間須介於 5–720 分鐘。');
    if(!Number.isInteger(s.buffer)||s.buffer<0||s.buffer>180) throw Error('移動緩衝須介於 0–180 分鐘。');
    if(s.pace==='custom'&&(!Number.isInteger(s.customLimit)||s.customLimit<1||s.customLimit>40)) throw Error('自訂站數須為 1–40 的整數。');
    if(!arr(s.days).some(d=>d.enabled)) throw Error('至少選擇一天。');
    if(arr(s.days).some(d=>d.enabled&&!d.city)) throw Error('請為每個選取日期指定目的地。');
  }
  function generate(trip,s) {
    validate(s);
    const selected = arr(trip.recommendations).filter(r=>eligible(r,s));
    const existing = arr(trip.itinerary);
    const duplicate = r=>existing.some(x=> (r.id && x.sourceRecId===r.id) || (norm(x.title)===norm(r.name) && (!x.address || !r.address || norm(x.address).includes(norm(r.address)) || norm(r.address).includes(norm(x.address)))));
    const already = selected.filter(duplicate);
    const pool = selected.filter(r=>!duplicate(r)).map((r,i)=>({...r,_key:i}));
    const chosen = s.days.filter(d=>d.enabled);
    const districtMatch=(r,d)=>split(r.district).some(x=>d.zones.some(z=>norm(z)===norm(x)));
    const compatible=(r,d)=>norm(r.region)===norm(d.city) && (districtMatch(r,d)||!chosen.some(x=>norm(x.city)===norm(r.region)&&districtMatch(r,x)));
    const used = new Set(), days=[];
    const limit = s.pace==='custom' ? s.customLimit : (({slow:7,normal:12,fast:18})[s.pace]||12);
    for(const d of chosen) {
      const rows=[], blocks=[], warnings=[], meals=new Set();
      function block(a,b,label) { if(a===null||b===null||b<=a) return; blocks.push([Math.max(0,a),Math.min(1440,b),label]); }
      for(const it of existing.filter(x=>sameDay(x.day,d.date))) {
        const t=minute(it.time); let length=Number(it.durationMinutes)||s.fixed;
        const m=/^\s*(?:預計\s*)?(\d{1,2}:\d{2})\s*[–—~～-]\s*(\d{1,2}:\d{2})/.exec(str(it.note));
        if(m&&minute(m[1])===t&&minute(m[2])>t) length=minute(m[2])-t;
        rows.push({name:it.title,time:t,length,fixed:true,kind:'既有行程',detail:it.address||''});
        if(t===null){ warnings.push('既有行程時間未設定；為避免衝突，當日暫不新增。'); block(0,1440,'時間未知'); }
        else block(t-s.buffer,t+length+s.buffer,it.title);
      }
      for(const f of arr(trip.flights)) {
        const depDay=f.depDate||f.day, arrDay=f.arrDate||f.day;
        const depHere=sameDay(depDay,d.date), arrHere=sameDay(arrDay,d.date);
        if(!depHere&&!arrHere)continue;
        const a=minute(f.depTime), b=minute(f.arrTime);
        rows.push({name:[f.airline||f.flightNumber,f.depCode&&f.arrCode?`${f.depCode} → ${f.arrCode}`:''].filter(Boolean).join(' '),time:depHere?a:b,fixed:true,kind:'航班',detail:`${f.depTime||'--:--'} → ${f.arrTime||'--:--'}（當地時間）`});
        if(depHere&&arrHere&&a!==null&&b!==null&&b>=a&&!f.arrNextDay) block(a-180,b+90,'航班');
        else if(depHere&&!arrHere&&a!==null) block(a-180,1440,'出發航班');
        else if(arrHere&&!depHere&&b!==null) block(0,b+90,'抵達航班');
        else {block(0,1440,'航班日期／時間待確認'); warnings.push('航班跨日或時間資料不明，當日暫不新增，請先確認航班。');}
      }
      let count=0,lastDistrict='';
      // 15-minute candidate scan; existing events and flight windows remain immutable.
      for(let t=s.start;t<s.end&&count<limit;) {
        const mealWindow=windows.findIndex(([a,b])=>t>=a&&t<b);
        const candidates=pool.filter(r=>!used.has(r._key)&&compatible(r,d)).filter(r=>{
          const len=dur(r,s); if(t+len>s.end)return false;
          if(blocks.some(([a,b])=>overlap(t,t+len,a,b)))return false;
          return !isMeal(r)||(mealWindow>=0&&!meals.has(mealWindow)&&t+len<=windows[mealWindow][1]);
        }).sort((a,b)=>{
          const score=r=>(isMeal(r)?100:0)+(districtMatch(r,d)?30:0)+(lastDistrict&&split(r.district).some(x=>norm(x)===lastDistrict)?15:0);
          return score(b)-score(a)||a._key-b._key;
        });
        const r=candidates[0]; if(!r){t+=15;continue;}
        const length=dur(r,s);
        used.add(r._key);count++;
        if(isMeal(r))meals.add(mealWindow);
        lastDistrict=norm(split(r.district).find(x=>d.zones.some(z=>norm(z)===norm(x)))||split(r.district)[0]||'');
        rows.push({name:r.name,time:t,length,kind:r.category+(r.subType?`・${r.subType}`:''),detail:[r.district,r.address].filter(Boolean).join('｜'),recId:r.id,fixed:false});
        block(t,t+length+s.buffer,'建議行程');t+=length+s.buffer;
      }
      rows.sort((a,b)=>(a.time??1441)-(b.time??1441));
      days.push({...d,rows,warnings,count});
    }
    const unplanned=pool.filter(r=>!used.has(r._key)).map(r=>({name:r.name,region:r.region,district:r.district,reason:chosen.some(d=>compatible(r,d))?'可用時段不足、用餐限制或每日上限':'未有符合目的地／區域的日期'}));
    return {days,already,unplanned,selectedCount:selected.length,plannedCount:used.size};
  }
  if(typeof module!=='undefined'&&module.exports){module.exports={makeDays,generate,minute,clock};return;}
  const core=root.WanderiaPlannerBridge;
  if(!core||typeof core.getTripSnapshot!=='function')return;
  let dialog, summary, entry, trip=null, days=[], lastId='';
  const get=id=>document.getElementById('wsp-'+id);
  const snapshot=()=>core.getTripSnapshot();
  function refresh(){
    const t=snapshot(); const id=t?str(t.tripId||t.id):'';
    if(dialog&&dialog.open&&id!==lastId)dialog.close();
    lastId=id;
    if(!entry)return;
    entry.hidden=!t;
    const selected=arr(t?.recommendations).filter(isSelected);
    summary.textContent=`★ 已納入 ${selected.filter(r=>r.category==='景點').length} 個景點、${selected.filter(r=>r.category==='美食').length} 間美食${arr(t?.recommendations).filter(r=>r.selected===true&&r.category==='伴手禮').length ? '・另有 '+arr(t.recommendations).filter(r=>r.selected===true&&r.category==='伴手禮').length+' 項伴手禮' : ''}`;
  }
  function mount(){
    if(document.getElementById('wsp-entry'))return;
    const anchor=document.getElementById('rec-region-tabs'); if(!anchor)return;
    const style=document.createElement('style');style.textContent=`
#wsp-entry{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:9px;margin:0 0 10px;border:1px solid var(--theme-border);border-radius:12px;background:var(--theme-soft);font-size:11px;color:var(--emerald-dark)}#wsp-entry[hidden]{display:none}#wsp-entry button,#wsp-dialog .wsp-primary{background:var(--emerald-dark);color:white;border:0;border-radius:10px;padding:9px 12px;font-weight:800;font-size:12px;cursor:pointer}#wsp-entry button{white-space:nowrap}#wsp-dialog{border:0;border-radius:20px;width:min(94vw,450px);max-height:85vh;max-height:85dvh;margin:auto;padding:0;background:var(--bg-warm);color:#1f2937;box-shadow:0 12px 50px #0004;font-size:12px;overflow:auto}#wsp-dialog::backdrop{background:#0007}#wsp-dialog header,#wsp-dialog footer{position:sticky;background:var(--bg-warm);padding:12px;z-index:1;display:flex;align-items:center;justify-content:space-between;gap:8px}#wsp-dialog header{top:0;border-bottom:1px solid var(--theme-border)}#wsp-dialog footer{bottom:0;border-top:1px solid var(--theme-border)}#wsp-dialog .wsp-body{padding:12px;display:grid;gap:10px}#wsp-dialog .wsp-card{padding:10px;background:white;border:1px solid #e7e5e4;border-radius:12px;display:grid;gap:6px}#wsp-dialog label{display:grid;gap:4px;font-weight:700}#wsp-dialog input:not([type=checkbox]),#wsp-dialog select{width:100%;min-width:0;padding:8px;border:1px solid #d6d3d1;border-radius:8px;background:white;font-size:13px}#wsp-dialog .wsp-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}#wsp-dialog .wsp-muted{font-size:11px;color:#57534e;line-height:1.6}#wsp-dialog .wsp-secondary{border:1px solid var(--theme-border);background:white;color:var(--emerald-dark);border-radius:9px;padding:8px 10px;font-weight:700}#wsp-dialog .wsp-row{display:grid;grid-template-columns:44px minmax(0,1fr);gap:8px;border-top:1px solid #eee;padding-top:7px}#wsp-dialog .wsp-time{color:var(--emerald-dark);font-weight:800}#wsp-dialog .wsp-warning{color:#92400e;background:#fffbeb;border-radius:8px;padding:8px}#wsp-dialog [hidden]{display:none!important}`;
    document.head.append(style);
    entry=document.createElement('div');entry.id='wsp-entry';entry.innerHTML='<div><strong id="wsp-summary"></strong><div style="font-size:10px;color:#57534e">依區域與用餐時段產生建議草稿</div></div><button type="button" id="wsp-open">✨ 智慧排行程</button>';
    anchor.before(entry);summary=get('summary');
    dialog=document.createElement('dialog');dialog.id='wsp-dialog';dialog.setAttribute('aria-labelledby','wsp-title');
    dialog.innerHTML=`<header><strong id="wsp-title" style="font-size:15px;color:var(--emerald-dark)">✨ 智慧排行程</strong><button type="button" class="wsp-secondary" id="wsp-close" aria-label="關閉">✕</button></header><div class="wsp-body"><div id="wsp-settings" style="display:grid;gap:10px"><div class="wsp-card"><label>行程節奏<select id="wsp-pace"><option value="slow">悠閒漫遊（建議 5–7 站）</option><option value="normal" selected>適中充實（建議 8–12 站）</option><option value="fast">緊湊探索（建議 13–18 站）</option><option value="custom">自訂節奏</option></select></label><label id="wsp-custom-wrap" hidden>每日新增站數上限<input id="wsp-custom-limit" type="number" min="1" max="40" value="12"></label><div class="wsp-muted">站數為建議範圍，非最低要求；以每日可用時間為準。</div><div class="wsp-grid"><label>每日開始<input id="wsp-start" type="time" value="09:00"></label><label>每日結束<input id="wsp-end" type="time" value="21:00"></label></div><div class="wsp-grid"><label>一般景點（分鐘）<input id="wsp-spot" type="number" min="5" max="720" value="60"></label><label>正餐（分鐘）<input id="wsp-meal" type="number" min="5" max="720" value="45"></label><label>點心（分鐘）<input id="wsp-snack" type="number" min="5" max="720" value="20"></label><label>移動緩衝（分鐘）<input id="wsp-buffer" type="number" min="0" max="180" value="15"></label></div><div class="wsp-grid"><label>拍照打卡地（分鐘）<input id="wsp-photo" type="number" min="5" max="720" value="15"></label><label>大型景點（分鐘）<input id="wsp-large" type="number" min="5" max="720" value="120"></label><label>飲品／咖啡廳（分鐘）<input id="wsp-drink" type="number" min="5" max="720" value="30"></label><label>伴手禮（分鐘）<input id="wsp-gift" type="number" min="5" max="720" value="20"></label></div><label style="display:flex;align-items:center;gap:6px"><input id="wsp-include-gifts" type="checkbox"> 同時安排已納入的伴手禮</label><div class="wsp-muted">景點依名稱及備註初步辨識停留類型，未辨識者按一般景點處理。</div><label>既有行程預留（分鐘，未知時）<input id="wsp-fixed" type="number" min="5" max="720" value="60"></label><div class="wsp-muted">保留既有行程；航班同日預留起飛前 180 分鐘及抵達後 90 分鐘。時間僅為規劃假設，非實際交通或營業資訊。</div></div><div class="wsp-card"><strong>規劃日期及區域</strong><div id="wsp-days" style="display:grid;gap:8px"></div></div></div><div id="wsp-error" class="wsp-warning" role="alert" hidden></div><div id="wsp-result" style="display:grid;gap:10px" hidden></div></div><footer><span id="wsp-version" class="wsp-muted">Planner ${VERSION}</span><button type="button" class="wsp-secondary" id="wsp-back" hidden>返回設定</button><button type="button" class="wsp-primary" id="wsp-generate">產生建議行程</button></footer>`;
    document.body.append(dialog);
    get('open').addEventListener('click',open);get('close').addEventListener('click',()=>dialog.close());get('generate').addEventListener('click',run);get('back').addEventListener('click',()=>view(false));
    get('pace').addEventListener('change',()=>{get('custom-wrap').hidden=get('pace').value!=='custom';});
    root.addEventListener('wanderia:trip-render',refresh);refresh();
  }
  function view(result){get('settings').hidden=result;get('result').hidden=!result;get('generate').hidden=result;get('back').hidden=!result;get('error').hidden=true;dialog.scrollTop=0;}
  function open(){
    trip=snapshot();if(!trip)return;lastId=str(trip.tripId||trip.id);days=makeDays(trip);
    const regions=arr(trip.regions);
    get('days').innerHTML=days.map((d,i)=>`<div style="border-top:1px solid #eee;padding-top:7px"><label style="display:flex;align-items:center;gap:6px"><input type="checkbox" id="wsp-day-${i}" checked> ${esc(d.date)}・${esc(d.label)}</label><div class="wsp-grid" style="margin-top:5px"><label>目的地<select id="wsp-city-${i}"><option value="">請選擇</option>${regions.map(r=>`<option value="${esc(r)}" ${r===d.city?'selected':''}>${esc(r)}</option>`).join('')}</select></label><label>優先區域<input id="wsp-zones-${i}" value="${esc(d.zones.join('、'))}" placeholder="區域，以頓號分隔"></label></div></div>`).join('')||'<div class="wsp-warning">請先設定旅程日期。</div>';
    view(false);dialog.showModal();
  }
  function run(){
    try{
      const current=snapshot();if(!current||str(current.tripId||current.id)!==lastId)throw Error('旅程已切換，請重新開啟規劃。');
      const s={start:minute(get('start').value),end:minute(get('end').value),pace:get('pace').value,customLimit:Number(get('custom-limit').value),includeGifts:get('include-gifts').checked,days:days.map((d,i)=>({...d,enabled:get(`day-${i}`).checked,city:get(`city-${i}`).value,zones:split(get(`zones-${i}`).value)}))};
      for(const k of ['spot','photo','large','meal','snack','drink','gift','buffer','fixed'])s[k]=get(k).value===''?NaN:Number(get(k).value);
      if(!arr(current.recommendations).some(r=>eligible(r,s)))throw Error('請先在推薦清單納入景點或美食。');
      const p=generate(current,s);
      get('result').innerHTML=`<div class="wsp-card"><strong>建議行程草稿（尚未套用）</strong><div>已納入 ${p.selectedCount} 個・新增建議 ${p.plannedCount} 個・已在行程 ${p.already.length} 個・未安排 ${p.unplanned.length} 個</div><div class="wsp-muted">按目的地及區域分組；不是實際最短路線。營業時間、排隊、跨區及交通時間仍需確認。既有活動時長未記錄時採用設定的預留時間。</div></div>`+p.days.map(d=>`<div class="wsp-card"><strong style="color:var(--emerald-dark)">${esc(d.date)}｜${esc(d.city)}</strong><div class="wsp-muted">${esc(d.zones.join('、'))}・新增 ${d.count} 站</div>${d.warnings.map(w=>`<div class="wsp-warning">${esc(w)}</div>`).join('')}${d.rows.map(r=>`<div class="wsp-row"><span class="wsp-time">${r.time===null?'待確認':clock(r.time)}</span><div><strong>${esc(r.name)}</strong><div class="wsp-muted">${esc(r.kind)}${r.fixed?'・固定':`・預計 ${r.length} 分鐘`}</div>${r.detail?`<div class="wsp-muted">${esc(r.detail)}</div>`:''}</div></div>`).join('')||'<div class="wsp-muted">本日無建議新增項目</div>'}</div>`).join('')+`<div class="wsp-card"><strong>尚未安排 (${p.unplanned.length})</strong>${p.unplanned.map(r=>`<div>${esc(r.name)}<div class="wsp-muted">${esc(r.region)}・${esc(r.district)}｜${esc(r.reason)}</div></div>`).join('')||'<div class="wsp-muted">無</div>'}</div><div class="wsp-card"><strong>已存在於正式行程 (${p.already.length})</strong>${p.already.map(r=>`<div>${esc(r.name)}</div>`).join('')||'<div class="wsp-muted">無</div>'}</div>`;
      view(true);
    }catch(e){get('error').textContent=e.message||'規劃失敗';get('error').hidden=false;}
  }
  // Module loading or rendering errors must not prevent the existing app from starting.
  try{mount();}catch(e){console.warn('[Wanderia Smart Planner] 初始化失敗',e);}
})(typeof window!=='undefined'?window:globalThis);
