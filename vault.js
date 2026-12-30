// IndexedDB holds one atomic, revision-checked vault. The synchronous storage
// API in storage.js runs exclusively against a disposable memory copy.
const Vault=(()=>{
  const MIN_PASSWORD=8;
  const $=id=>document.getElementById(id);
  const live=snapshotKey('live'),undo=prerestoreKey('live'),keys=[live,undo,UPGRADE_KEY];
  const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
  const bytes=n=>crypto.getRandomValues(new Uint8Array(n));
  const b64=arr=>{
    let s='';for(let i=0;i<arr.length;i+=8192)s+=String.fromCharCode(...arr.subarray(i,i+8192));
    return btoa(s);
  };
  const bin=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
  const mem=obj=>({getItem:k=>obj[k]??null,setItem(k,v){
    if(!keys.includes(k))throw Error();obj[k]=v;
  }});
  const keyOf=raw=>crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
  async function derive(password,salt){
    if(salt.length!==16||!password)throw Error();
    const material=await crypto.subtle.importKey('raw',enc.encode(password),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:600000,hash:'SHA-256'},material,
      {name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  function params(iv,purpose){
    if(iv.length!==12)throw Error();
    return {name:'AES-GCM',iv,additionalData:enc.encode('SAKURA-NEXUS/v1/'+purpose)};
  }
  async function seal(key,raw,purpose){
    const iv=bytes(12);
    return {iv:b64(iv),ct:b64(new Uint8Array(await crypto.subtle.encrypt(params(iv,purpose),key,raw)))};
  }
  async function open(key,box,purpose){
    return new Uint8Array(await crypto.subtle.decrypt(params(bin(box.iv),purpose),key,bin(box.ct)));
  }
  async function createKeys(password){
    const salt=bytes(16),raw=bytes(32);
    try{
      const key=await keyOf(raw),wrap=await seal(await derive(password,salt),raw,'master');
      return {key,master:{salt:b64(salt),...wrap}};
    }finally{raw.fill(0)}
  }
  async function unlock(password,master){
    const raw=await open(await derive(password,bin(master.salt)),master,'master');
    try{if(raw.length!==32)throw Error();return await keyOf(raw)}finally{raw.fill(0)}
  }
  let db,record=null,key,books={},busy=false;
  const read=()=>new Promise((resolve,reject)=>{
    const r=db.transaction('vault').objectStore('vault').get('main');
    r.onsuccess=()=>resolve(r.result??null);r.onerror=()=>reject(r.error);
  });
  const write=next=>new Promise((resolve,reject)=>{
    const t=db.transaction('vault','readwrite'),s=t.objectStore('vault'),r=s.get('main');
    r.onsuccess=()=>{
      if((r.result?.revision??null)!==(record?.revision??null)){t.abort();return}
      try{s.put(next,'main')}catch{t.abort()}
    };
    t.oncomplete=resolve;t.onabort=()=>reject(t.error||Error());
  });
  function check(obj){
    if(!obj[live]||!validateSnapshot(JSON.parse(obj[live])).ok)throw Error();
    if(obj[undo]&&!validateSnapshot(JSON.parse(obj[undo])).ok)throw Error();
    if(!JSON.parse(obj[UPGRADE_KEY]).version)throw Error();
  }
  async function persist(obj,secret=key,master=record.master,trust=!!record.device,rescue=record?.rescue??null){
    check(obj);
    const revision=b64(bytes(16)),raw=JSON.stringify(obj);
    const box=await seal(secret,enc.encode(raw),'local/'+revision);
    const next={schema:1,revision,master,rescue,box,device:trust?secret:null};
    if(dec.decode(await open(secret,box,'local/'+revision))!==raw)throw Error();
    await write(next);
    record=next;key=secret;books=obj;
  }
  async function transaction(action){
    if(busy)return {ok:false,error:'正在儲存，請稍後再試'};
    busy=true;
    try{
      const copy={...books},result=action(mem(copy));
      if(result.ok)await persist(copy);
      return result;
    }catch{return {ok:false,error:'寫入失敗，請檢查儲存空間或重新載入以同步其他分頁'}}
    finally{busy=false}
  }
  const marker=()=>JSON.stringify({version:APP_VERSION,encrypted:true,books:{}});
  function legacy(){return Object.fromEntries(keys.map(k=>[k,localStorage.getItem(k)]).filter(([,v])=>v!==null))}
  async function finishMigration(){
    // Only remove a matching legacy copy after reading and decrypting the committed vault.
    const disk=await read();
    if(disk.revision!==record.revision||dec.decode(await open(key,disk.box,'local/'+disk.revision))!==JSON.stringify(books))throw Error();
    const old=legacy(),stamp=JSON.parse(old[UPGRADE_KEY]||'null');
    if(stamp?.version?.localeCompare(APP_VERSION,'en',{numeric:true})>0)throw Error();
    for(const k of [live,undo])if(old[k]!==undefined&&old[k]!==books[k])throw Error();
    if(old[UPGRADE_KEY]&&!stamp.encrypted&&books.oldStamp!==old[UPGRADE_KEY])throw Error();
    localStorage.setItem(UPGRADE_KEY,marker());
    for(const k of [live,undo])if(old[k]!==undefined)localStorage.removeItem(k);
  }
  async function decodeBackup(file,password,recover=false){
    const parsed=JSON.parse(await file.text());
    if(parsed.format!=='sakura-backup-v1')throw Error();
    const secret=recover?await unlock(normalize(password),parsed.rescue):await unlock(password,parsed.master);
    const data=JSON.parse(dec.decode(await open(secret,parsed.box,'backup')));
    if(!validateBackup(data).ok||data.mode!=='live'||data.appVersion.localeCompare(APP_VERSION,'en',{numeric:true})>0)throw Error();
    return data;
  }
  async function saveBackup(data,snapshot=false){
    if(busy||!validateBackup(data).ok||(await read()).revision!==record.revision)throw Error();
    const box=await seal(key,enc.encode(JSON.stringify(data)),'backup');
    const date=new Date(),day=new Date(date-date.getTimezoneOffset()*60000).toISOString().slice(0,10);
    downloadLedger(JSON.stringify({format:'sakura-backup-v1',master:record.master,rescue:record.rescue,box}),
      'SAKURA-NEXUS-'+APP_VERSION+'-'+day+(snapshot?'-snapshot':'')+'.json');
    if(!snapshot){localStorage.setItem('sakura-nexus.lastExport',String(Date.now()));reminder()}
  }
  function reminder(){
    const last=Number(localStorage.getItem('sakura-nexus.lastExport')),days=localStorage.getItem('sakura-nexus.days')??'7';
    $('backupDays').value=days;
    $('lastExport').textContent=last?'上次要求匯出　'+new Date(last).toLocaleDateString('zh-TW'):'尚未匯出加密備份';
    const since=last||Number(localStorage.getItem('sakura-nexus.since'));
    $('backupDue').hidden=!(Number(days)>0&&Date.now()-since>=Number(days)*86400000);
  }
  const normalize=s=>s.toUpperCase().replace(/[\s-]/g,'');
  const makeCode=n=>Array.from(bytes(n),v=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[v&31]).join('');
  const ttl=15*60*1000;
  function displayCode(code,title,note){
    $('codeTitle').textContent=title;$('codeOutput').textContent=code.match(/.{4}/g).join(' ');
    $('codeNote').textContent=note;$('showCode').showModal();
  }
  function rescueStatus(){
    $('rescueInfo').textContent=record.rescue?'已啟用。再次產生會取代本機復原碼。':'尚未建立。建立後請重新匯出加密備份。';
  }
  async function readMove(file,code){
    const transfer=JSON.parse(await file.text());
    if(transfer.format!=='sakura-move-v1')throw Error();
    const secret=await derive(normalize(code),bin(transfer.salt));
    const {created,data}=JSON.parse(dec.decode(await open(secret,transfer.box,'move')));
    const elapsed=Date.now()-created;
    if(!Number.isSafeInteger(created)||elapsed<0||elapsed>=ttl)throw Error('expired');
    if(!validateBackup(data).ok||data.appVersion.localeCompare(APP_VERSION,'en',{numeric:true})>0)throw Error();
    return data;
  }
  function transferControls(){
    rescueStatus();
    $('codeClose').onclick=()=>$('showCode').close();
    $('showCode').onclose=()=>{$('codeOutput').textContent=''};
    $('moveBtn').onclick=async()=>{
      if(busy)return;busy=true;
      try{
        if((await read()).revision!==record.revision)throw Error();
        const code=makeCode(20),salt=bytes(16),secret=await derive(code,salt);
        const created=Date.now(),data=buildExport(JSON.parse(books[live]),'live');
        const box=await seal(secret,enc.encode(JSON.stringify({created,data})),'move');
        downloadLedger(JSON.stringify({format:'sakura-move-v1',salt:b64(salt),box}),'SAKURA-NEXUS-move-'+created+'.json');
        displayCode(code,'換機碼','請於 '+new Date(created+ttl).toLocaleTimeString('zh-TW')+' 前輸入。請分開傳送檔案與代碼，完成後刪除檔案。');
      }catch{$('codeMessage').textContent='產生失敗，請重新載入後再試。'}
      finally{busy=false}
    };
    $('rescueBtn').onclick=async()=>{
      if(busy)return;busy=true;
      let raw;
      try{
        if(record.rescue&&!confirm('確定取代本機復原碼？舊備份仍使用舊碼。'))return;
        const m=record.master;
        raw=await open(await derive($('rescuePass').value,bin(m.salt)),m,'master');
        await open(await keyOf(raw),record.box,'local/'+record.revision);
        const code=makeCode(28),salt=bytes(16);
        const wrap=await seal(await derive(code,salt),raw,'master');
        await persist(books,key,m,!!record.device,{...wrap,salt:b64(salt)});
        rescueStatus();$('codeMessage').textContent='請匯出包含新復原方式的加密備份。';
        displayCode(code,'個人復原碼','只顯示這一次。請另外保存，關閉後重新匯出備份。');
      }catch{$('codeMessage').textContent='無法建立復原碼，請確認目前密碼和儲存空間。'}
      finally{raw?.fill(0);$('rescuePass').value='';busy=false}
    };
  }
  function controls(){
    transferControls();

    $('trustStatus').textContent=record.device?'此瀏覽器會自動解鎖':'每次開啟需輸入主密碼';
    $('trustNext').checked=!!record.device;
    $('forgotRow').hidden=!record.device;
    $('forgot').onchange=()=>{
      $('oldRow').hidden=$('forgot').checked;
      $('oldPassword').required=!$('forgot').checked;
      $('secMsg').textContent=$('forgot').checked?'請輸入兩次新密碼。舊備份不會更新，完成後務必重新匯出。':'';
    };
    $('securityForm').onsubmit=async e=>{
      e.preventDefault();if(busy)return;busy=true;
      const pw=$('changedPassword').value,trust=$('trustNext').checked;
      try{
        const reset=$('forgot').checked&&!!record.device;
        if(reset&&!pw){$('secMsg').textContent='請設定新密碼';return}
        if(reset&&!confirm('使用已信任的瀏覽器重設密碼？舊備份仍需原密碼，請立即匯出新檔。'))return;
        const existing=reset?record.device:await unlock($('oldPassword').value,record.master);
        await open(existing,record.box,'local/'+record.revision);
        if(pw!==$('repeatChanged').value||pw&&pw.trim().length<MIN_PASSWORD){$('secMsg').textContent=`新密碼需滿 ${MIN_PASSWORD} 字且兩次一致`;return}
        const next=pw?await createKeys(pw):{key:existing,master:record.master};
        await persist(books,next.key,next.master,trust,pw?null:record.rescue);rescueStatus();
        $('trustStatus').textContent=trust?'此瀏覽器會自動解鎖':'每次開啟需輸入主密碼';
        $('forgotRow').hidden=!trust;$('forgot').checked=false;$('forgot').onchange();
        $('secMsg').textContent=pw?'密碼已變更，請重建復原碼及備份。舊檔仍使用原密碼。':'已更新，下次開啟生效。';
        if(pw){localStorage.removeItem('sakura-nexus.lastExport');reminder()}
      }catch{$('secMsg').textContent='無法更新，請確認主密碼、空間及其他分頁。'}
      finally{busy=false;for(const id of ['oldPassword','changedPassword','repeatChanged'])$(id).value=''}
    };
    $('backupDays').onchange=e=>{localStorage.setItem('sakura-nexus.days',e.target.value);reminder()};
    if(!localStorage.getItem('sakura-nexus.since'))localStorage.setItem('sakura-nexus.since',String(Date.now()));
    reminder();
    $('backupDue').onclick=()=>{location.hash='settings';$('backupGroup').open=true;$('backupGroup').scrollIntoView()};
    document.addEventListener('visibilitychange',()=>{document.body.classList.toggle('veiled',document.hidden);if(!document.hidden)reminder()});
  }
  async function enter(password,trust,file,recover=false,move=false){
    if(record){
      key=recover?await unlock(normalize($('codeValue').value),record.rescue):password?await unlock(password,record.master):record.device;
      books=JSON.parse(dec.decode(await open(key,record.box,'local/'+record.revision)));
      check(books);
      const next={...books};protectUpgrade(mem(next));
      if(recover){
        const replacement=await createKeys(password);
        await persist(next,replacement.key,replacement.master,trust,null);
      }else if(next[UPGRADE_KEY]!==books[UPGRADE_KEY]||!!record.device!==trust)await persist(next,key,record.master,trust);
    }else{
      const obj=legacy();
      if(JSON.parse(obj[UPGRADE_KEY]||'null')?.encrypted)throw Error();
      if(obj[UPGRADE_KEY])obj.oldStamp=obj[UPGRADE_KEY];
      if(file){
        if(obj[live])throw Error();
        const backup=move?await readMove(file,$('codeValue').value):await decodeBackup(file,recover?$('codeValue').value:password,recover);
        if(!confirm('從加密備份建立帳本，含 '+backup.transactions.length+' 筆交易。確定還原？'))return;
        obj[live]=JSON.stringify(snapshotFromBackup(backup,'live'));
      }
      protectUpgrade(mem(obj));
      if(!obj[live])obj[live]=JSON.stringify(blankSnapshot('live'));
      const next=await createKeys(password);
      await persist(obj,next.key,next.master,trust);
    }
    await finishMigration();
    await launchLedger();
    controls();
    if(recover||move){$('backupDue').hidden=false;$('backupDue').textContent='請重建復原碼並備份　›'}
    $('gate').remove();document.body.classList.remove('locked');
  }
  async function boot(){
    const error=$('gateMsg');
    try{
      if(!crypto.subtle||!window.isSecureContext)throw Error();
      db=await new Promise((resolve,reject)=>{
        const r=indexedDB.open('sakura-nexus.vault',1);
        r.onupgradeneeded=()=>r.result.createObjectStore('vault');
        r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result);
      });
      record=await read();
      if(record&&record.schema!==1)throw Error();
      const old=legacy(),lost=!record&&JSON.parse(old[UPGRADE_KEY]||'null')?.encrypted;
      if(lost){error.textContent='找不到加密帳本，已停止寫入。請在新的瀏覽器環境從備份復原。';return}
      if(record?.device){
        try{await enter('',true);return}catch{error.textContent='自動解鎖失敗。請輸入主密碼重試，勿清除網站資料。'}
      }
      $('gateTitle').textContent=record?'解鎖帳本':old[live]?'加密現有帳本':'建立加密帳本';
      $('gateHelp').textContent=record?'請輸入這份帳本的主密碼。':old[live]?'請先關閉其他舊版分頁。驗證成功後，會用加密帳本取代本機明文。':`設定至少 ${MIN_PASSWORD} 字的主密碼。換機需要備份檔與密碼，忘記密碼無法代為重設。`;
      $('trust').checked=!record||!!record.device;
      $('repeatRow').hidden=!!record;
      $('firstRestore').hidden=!!record||!!old[live];
      $('master').autocomplete=record?'current-password':'new-password';
      let move=false,fileRescue=false;
      $('noRecovery').hidden=!record;
      function updateGate(){
        const file=$('firstFile').files[0];
        $('useRecoveryRow').hidden=!(record?.rescue||fileRescue);
        const recover=$('useRecovery').checked;
        $('codeRow').hidden=!(move||recover);
        $('codeLabel').textContent=move?'換機碼':'個人復原碼';
        $('masterLabel').textContent=move||recover?`設定新主密碼（至少 ${MIN_PASSWORD} 字）`:file?'備份原密碼':'主密碼';
        $('repeatRow').hidden=!!(record||file)&&!move&&!recover;
        $('gateSubmit').textContent=move||recover?'驗證並設定新密碼':file?'驗證並還原':record?'解鎖':old[live]?'加密並開啟':'建立帳本';
        if(file)$('gateTitle').textContent=move?'換機還原':'備份還原';
        $('master').autocomplete=$('repeatRow').hidden?'current-password':'new-password';
      }
      $('useRecovery').onchange=updateGate;
      $('firstFile').onchange=async()=>{
        $('gateSubmit').disabled=true;
        $('useRecovery').checked=false;move=false;fileRescue=false;
        try{
          const file=$('firstFile').files[0];
          if(file){
            const parsed=JSON.parse(await file.text());
            move=parsed.format==='sakura-move-v1';
            fileRescue=!move&&!!parsed.rescue;
          }
        }catch{error.textContent='檔案無法讀取，請選擇加密備份或換機檔。'}
        finally{updateGate();$('gateSubmit').disabled=false}
      };
      updateGate();
      $('gateForm').hidden=false;
      $('gateForm').onsubmit=async e=>{
        e.preventDefault();
        const password=$('master').value,file=$('firstFile').files[0];
        const recover=$('useRecovery').checked;
        if((!record&&!file||move||recover)&&(password.trim().length<MIN_PASSWORD||password!==$('repeat').value)){
          error.textContent=`密碼至少 ${MIN_PASSWORD} 字，兩次輸入須相同。`;return
        }
        $('gateSubmit').disabled=true;error.textContent='驗證中…';
        try{await enter(password,$('trust').checked,file,recover,move);error.textContent=''}
        catch(e){error.textContent=e.message==='expired'?'換機檔已逾時或裝置時間不符，請重新產生。':'無法開啟。請檢查密碼、代碼、備份或儲存空間。'}
        finally{if($('gateSubmit')){$('gateSubmit').disabled=false;$('master').value='';$('repeat').value=''}}
      };
    }catch{error.textContent='無法啟用安全儲存，請使用 HTTPS 並允許網站儲存資料。請勿清除原資料。'}
  }
  return {boot,transaction,saveBackup,decodeBackup,get store(){return mem({...books})}};
})();
