(function(){
  const baseRenderRows=window.renderRows;
  const baseEvaluate=window.evaluate;
  let activeRowIndex=0;

  const text={
    EN:{all:'ALL',selected:'SELECTED',available:'AVAILABLE',incompatible:'INCOMPATIBLE',selectedStatus:'Selected',availableStatus:'Available',replaceEngine:'Replaces current engine',requires:'Requires',baseBoat:'BASE BOAT',engine:'ENGINE',options:'OPTIONS',discounts:'DISCOUNTS',total:'TOTAL',qty:'QTY',unitPrice:'UNIT PRICE',lineTotal:'LINE TOTAL',selectedCount:'Selected lines',savedTitle:'Saved configurations',searchSaved:'Search customer, company, code or configuration...',open:'Open',duplicate:'Duplicate',delete:'Delete',close:'Close',none:'No saved configurations found.'},
    IT:{all:'TUTTE',selected:'SELEZIONATE',available:'DISPONIBILI',incompatible:'INCOMPATIBILI',selectedStatus:'Selezionato',availableStatus:'Disponibile',replaceEngine:'Sostituisce il motore corrente',requires:'Richiede',baseBoat:'IMBARCAZIONE BASE',engine:'MOTORE',options:'OPZIONI',discounts:'SCONTI',total:'TOTALE',qty:'QTA',unitPrice:'PREZZO UNITARIO',lineTotal:'TOTALE RIGA',selectedCount:'Righe selezionate',savedTitle:'Configurazioni salvate',searchSaved:'Cerca cliente, azienda, codice o configurazione...',open:'Apri',duplicate:'Duplica',delete:'Elimina',close:'Chiudi',none:'Nessuna configurazione trovata.'}
  };
  const L=()=>text[window.language==='IT'?'IT':'EN'];
  const fmt=v=>'€ '+new Intl.NumberFormat('it-IT',{minimumFractionDigits:Number.isInteger(Number(v||0))?0:2,maximumFractionDigits:Number.isInteger(Number(v||0))?0:2}).format(Number(v||0));
  const groupOf=code=>window.catalog.groups.find(g=>g.code===code);
  const optionOf=code=>window.catalog.options.find(o=>o.code===code);
  const selectedOptions=()=>window.result.options.filter(o=>o.selected);
  const selectedEngine=()=>selectedOptions().find(o=>o.group==='ENGINES');
  const statusFor=o=>{
    if(o.selected)return L().selectedStatus;
    if(o.group==='ENGINES')return L().replaceEngine;
    if(o.available)return L().availableStatus;
    const reason=o.disabledReason||'Incompatible';
    return reason.replace(/^Available only with /i,L().requires+' ').replace(/^Disponibile solo con /i,L().requires+' ');
  };

  function patchHeaders(){
    const row=document.querySelector('.table-shell thead tr');
    if(!row)return;
    row.innerHTML=`<th class="select-col">SELECT</th><th>OPTION</th><th>SECTION</th><th>STATUS</th><th class="qty">${L().qty}</th><th class="money">${L().unitPrice}</th><th class="money">${L().lineTotal}</th>`;
  }

  window.renderRows=function(){
    if(!window.result)return;
    patchHeaders();
    let rows=window.result.options.filter(o=>window.groupFilter==='all'||o.group===window.groupFilter).filter(o=>{
      const q=(o.code+' '+o.name+' '+window.groupName(o.group)).toLowerCase();
      if(window.search&&!q.includes(window.search))return false;
      if(window.filter==='selected'&&!o.selected)return false;
      if(window.filter==='available'&&(!o.available||o.selected))return false;
      if(window.filter==='incompatible'&&o.available)return false;
      return true;
    });
    const body=document.getElementById('proRows');
    body.innerHTML=rows.map((o,index)=>{
      const single=groupOf(o.group)?.max===1;
      const canReplace=single&&!o.selected;
      const disabled=!o.available&&!o.selected&&!canReplace;
      const type=single?'radio':'checkbox';
      const status=statusFor(o);
      return `<tr tabindex="0" class="${o.selected?'selected':''} ${disabled?'incompatible':''} ${index===activeRowIndex?'active-row':''}" data-code="${o.code}">
        <td class="select-col"><input class="row-select" type="${type}" ${o.selected?'checked':''} ${disabled?'disabled':''} aria-label="${window.esc(o.name)}"></td>
        <td><strong>${window.esc(o.name)}</strong><span class="option-code">${window.esc(o.code)}</span>${disabled?`<span class="option-reason">${window.esc(o.disabledReason||status)}</span>`:''}</td>
        <td>${window.esc(window.groupName(o.group))}</td>
        <td><span class="status-pill ${canReplace?'replace':''}">${window.esc(status)}</span></td>
        <td class="qty"><input type="number" value="1" min="1" max="1" disabled title="Quantity is fixed for this catalogue item"></td>
        <td class="money">${fmt(o.price)}</td><td class="money">${o.selected?fmt(o.price):'—'}</td></tr>`;
    }).join('');
    document.getElementById('proEmpty').style.display=rows.length?'none':'block';
    [...body.querySelectorAll('tr')].forEach((tr,index)=>{
      tr.onclick=e=>{if(e.target.disabled&&e.target.classList.contains('row-select'))return;activeRowIndex=index;window.toggle(tr.dataset.code)};
      tr.onfocus=()=>{activeRowIndex=index;markActiveRow()};
    });
    enhanceSectionMenu();
  };

  function markActiveRow(){[...document.querySelectorAll('#proRows tr')].forEach((r,i)=>r.classList.toggle('active-row',i===activeRowIndex));}

  window.renderTotals=function(){
    const p=window.result.pricing;
    const engine=selectedEngine();
    const enginePrice=engine?Number(engine.price):0;
    const base=Number(p.boatSubtotal||0);
    const options=Number(p.accessoriesSubtotal||0);
    const selectedCount=selectedOptions().length;
    document.querySelector('.totals').innerHTML=`
      <div><span>${L().selectedCount}</span><b>${selectedCount}</b></div>
      <div><span>${L().baseBoat}</span><b>${fmt(base)}</b></div>
      <div><span>${L().engine}</span><b>${fmt(enginePrice)}</b></div>
      <div><span>${L().options}</span><b>${fmt(options)}</b></div>
      <div><span>${L().discounts}</span><b>-${fmt(p.discountTotal)}</b></div>
      <div class="grand"><span>${L().total}</span><strong>${fmt(p.netTotal)}</strong></div>`;
  };

  function enhanceSectionMenu(){
    document.querySelectorAll('#proSections button').forEach(button=>{
      const code=button.dataset.group;
      const all=window.result.options.filter(o=>o.group===code);
      const picked=all.filter(o=>o.selected).length;
      const error=window.result.violations.some(v=>v.scopeGroup===code||(v.scopeGroups||[]).includes(code));
      const small=button.querySelector('small');
      if(small)small.innerHTML=`${picked} / ${all.length} <i class="section-dot ${error?'error':picked?'done':'empty'}"></i>`;
    });
  }

  function installKeyboard(){
    document.addEventListener('keydown',event=>{
      const tag=document.activeElement?.tagName;
      if(['INPUT','TEXTAREA','SELECT'].includes(tag)&&!(event.ctrlKey&&event.key.toLowerCase()==='f'))return;
      const rows=[...document.querySelectorAll('#proRows tr')];
      if(!rows.length)return;
      if(event.key==='ArrowDown'||event.key==='ArrowUp'){
        event.preventDefault();activeRowIndex=Math.max(0,Math.min(rows.length-1,activeRowIndex+(event.key==='ArrowDown'?1:-1)));rows[activeRowIndex].focus();
      }else if(event.key===' '||event.key==='Enter'){
        event.preventDefault();const row=rows[activeRowIndex];if(row)window.toggle(row.dataset.code);
      }else if(event.key==='/'||(event.ctrlKey&&event.key.toLowerCase()==='f')){
        event.preventDefault();document.getElementById('proSearch').focus();
      }else if(event.altKey&&event.key.toLowerCase()==='s'){
        event.preventDefault();document.getElementById('savePro').click();
      }else if(event.altKey&&event.key.toLowerCase()==='p'){
        event.preventDefault();document.getElementById('pdfPro').click();
      }else if(event.key==='Escape')closeSavedDrawer();
    });
  }

  async function openSavedDrawer(){
    let drawer=document.getElementById('savedWorkspaceDrawer');
    if(!drawer){drawer=document.createElement('div');drawer.id='savedWorkspaceDrawer';drawer.className='saved-workspace-drawer';drawer.innerHTML=`<div class="saved-backdrop"></div><section><header><div><span>ARCHIVE</span><h2></h2></div><button type="button">&times;</button></header><div class="saved-search"><input></div><div class="saved-table"></div></section>`;document.body.appendChild(drawer);drawer.querySelector('.saved-backdrop').onclick=closeSavedDrawer;drawer.querySelector('header button').onclick=closeSavedDrawer;drawer.querySelector('input').oninput=e=>loadSaved(e.target.value)}
    drawer.querySelector('h2').textContent=L().savedTitle;drawer.querySelector('input').placeholder=L().searchSaved;drawer.classList.add('visible');await loadSaved('');
  }
  function closeSavedDrawer(){document.getElementById('savedWorkspaceDrawer')?.classList.remove('visible')}
  async function loadSaved(query){
    const holder=document.querySelector('#savedWorkspaceDrawer .saved-table');
    holder.innerHTML='<p>Loading...</p>';
    try{const data=await window.api('/api/v1/saved-configurations?query='+encodeURIComponent(query));holder.innerHTML=data.items.length?`<table><thead><tr><th>CODE</th><th>CUSTOMER</th><th>COMPANY</th><th>CONFIGURATION</th><th>UPDATED</th><th>TOTAL</th><th></th></tr></thead><tbody>${data.items.map(item=>`<tr><td>${window.esc(item.configurationCode)}</td><td>${window.esc((item.customer?.firstName||'')+' '+(item.customer?.lastName||''))}</td><td>${window.esc(item.customer?.company||'')}</td><td>${window.esc(item.configurationName||'')}</td><td>${new Date(item.updatedAt).toLocaleDateString('it-IT')}</td><td>${fmt(item.pricingSnapshot?.netTotal||0)}</td><td><button data-open="${item.configurationCode}">${L().open}</button><button data-duplicate="${item.configurationCode}">${L().duplicate}</button></td></tr>`).join('')}</tbody></table>`:`<p>${L().none}</p>`;holder.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>loadSavedConfiguration(b.dataset.open,false));holder.querySelectorAll('[data-duplicate]').forEach(b=>b.onclick=()=>loadSavedConfiguration(b.dataset.duplicate,true))}catch(e){holder.innerHTML=`<p>${window.esc(e.message)}</p>`}
  }
  async function loadSavedConfiguration(code,duplicate){const d=await window.api('/api/v1/saved-configurations/'+encodeURIComponent(code));window.selected=d.selectedOptions||[];window.discounts=d.discounts||window.discounts;window.customer=d.customer||{};window.configurationName=duplicate?(d.configurationName+' Copy'):d.configurationName||'';window.currentSavedCode=duplicate?null:d.configurationCode;window.fillForm();window.persist();closeSavedDrawer();await window.evaluate()}

  document.getElementById('openSavedPro').onclick=openSavedDrawer;
  installKeyboard();
  const oldTranslate=window.translate;window.translate=function(){oldTranslate();document.querySelectorAll('[data-filter]').forEach(b=>{const key=b.dataset.filter;b.textContent=L()[key]||b.textContent});window.renderRows();window.renderTotals()};
  const oldEvaluate=window.evaluate;window.evaluate=async function(){await oldEvaluate();window.renderRows();window.renderTotals()};
  if(window.result){window.renderRows();window.renderTotals()}
})();
