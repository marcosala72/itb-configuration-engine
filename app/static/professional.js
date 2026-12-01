let catalog,result,selected=[],discounts={boatPct:0,accessoriesPct:0},customer={},configurationName='',currentSavedCode=null,language=localStorage.getItem('itb-ui-language')||'EN',filter='all',groupFilter='all',search='';
const money=v=>'€ '+new Intl.NumberFormat('it-IT',{maximumFractionDigits:Number.isInteger(Number(v||0))?0:2}).format(Number(v||0));
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
async function api(url,options={}){const r=await fetch(url,options);if(!r.ok){let m=`HTTP ${r.status}`;try{m=(await r.json()).detail||m}catch{}throw new Error(m)}return r.status===204?null:r.json()}
function snapshot(){return{selectedOptions:selected,discounts,customer:{firstName:el('proFirst').value,lastName:el('proLast').value,company:el('proCompany').value},configurationName:el('proConfig').value,currentSavedCode,language}}
function persist(){localStorage.setItem('itb-configuration-state',JSON.stringify(snapshot()))}
function restore(){try{return JSON.parse(localStorage.getItem('itb-configuration-state')||'{}')}catch{return{}}}
const el=id=>document.getElementById(id);
async function init(){catalog=await api('/api/v1/models/BS120OB');const s=restore();selected=s.selectedOptions?.length?s.selectedOptions:[catalog.model.defaultEngineCode||'ENGINE_F300'];discounts=s.discounts||discounts;customer=s.customer||{};configurationName=s.configurationName||'';currentSavedCode=s.currentSavedCode||null;language=s.language||language;buildGroups();wire();fillForm();translate();await evaluate()}
function wire(){el('guidedView').onclick=()=>{persist();sessionStorage.setItem('itb-resume-guided','1');location.href='/?view=guided'};el('proSearch').oninput=e=>{search=e.target.value.toLowerCase();renderRows()};el('groupFilter').onchange=e=>{groupFilter=e.target.value;renderRows()};document.querySelectorAll('[data-filter]').forEach(b=>b.onclick=()=>{filter=b.dataset.filter;document.querySelectorAll('[data-filter]').forEach(x=>x.classList.toggle('active',x===b));renderRows()});el('proBoatDiscount').onchange=discountChanged;el('proAccDiscount').onchange=discountChanged;el('resetPro').onclick=reset;el('openSavedPro').onclick=openSavedPrompt;el('savePro').onclick=save;el('pdfPro').onclick=pdf;el('proEN').onclick=()=>setLanguage('EN');el('proIT').onclick=()=>setLanguage('IT');['proFirst','proLast','proCompany','proConfig'].forEach(id=>el(id).oninput=persist)}
function buildGroups(){catalog.groups.forEach(g=>{el('groupFilter').insertAdjacentHTML('beforeend',`<option value="${g.code}">${esc(g.label)}</option>`)});renderSectionNav()}
function renderSectionNav(){el('proSections').innerHTML=catalog.groups.map(g=>`<button data-group="${g.code}" class="${groupFilter===g.code?'active':''}"><span>${esc(g.label)}</span><small>${catalog.options.filter(o=>o.group===g.code).length}</small></button>`).join('');el('proSections').querySelectorAll('button').forEach(b=>b.onclick=()=>{groupFilter=b.dataset.group;el('groupFilter').value=groupFilter;renderSectionNav();renderRows()})}
function fillForm(){el('proFirst').value=customer.firstName||'';el('proLast').value=customer.lastName||'';el('proCompany').value=customer.company||'';el('proConfig').value=configurationName;el('proBoatDiscount').value=discounts.boatPct;el('proAccDiscount').value=discounts.accessoriesPct}
function isSingleSelectGroup(groupCode){
  const group=catalog.groups.find(item=>item.code===groupCode);
  return Boolean(group && group.max===1);
}
function normalizeSingleSelectGroups(codes){
  const multiple=[];
  const single=new Map();
  for(const code of codes||[]){
    const option=catalog.options.find(item=>item.code===code);
    if(!option)continue;
    if(isSingleSelectGroup(option.group)) single.set(option.group,code);
    else if(!multiple.includes(code)) multiple.push(code);
  }
  return [...multiple,...single.values()];
}
function canReplaceSingleSelection(option){
  return Boolean(option && !option.selected && isSingleSelectGroup(option.group));
}
async function evaluate(){selected=normalizeSingleSelectGroups(selected);result=await api('/api/v1/configurations/evaluate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({modelCode:'BS120OB',selectedOptions:selected,discounts})});selected=result.selectedOptions;persist();renderRows();renderTotals()}
function renderRows(){if(!result)return;let rows=result.options.filter(o=>groupFilter==='all'||o.group===groupFilter).filter(o=>{const q=(o.code+' '+o.name+' '+groupName(o.group)).toLowerCase();if(search&&!q.includes(search))return false;if(filter==='selected'&&!o.selected)return false;if(filter==='available'&&(!o.available||o.selected))return false;if(filter==='incompatible'&&o.available)return false;return true});el('proRows').innerHTML=rows.map(o=>{const status=o.selected?'Selected':o.available?'Available':o.disabledReason||'Incompatible';const type=catalog.groups.find(g=>g.code===o.group)?.max===1?'radio':'checkbox';return`<tr class="${o.selected?'selected':''} ${!o.available&&!o.selected&&!canReplaceSingleSelection(o)?'incompatible':''}" data-code="${o.code}"><td class="select-col"><input class="row-select" type="${type}" ${o.selected?'checked':''} ${!o.available&&!o.selected&&!canReplaceSingleSelection(o)?'disabled':''}></td><td><strong>${esc(o.name)}</strong><span class="option-code">${esc(o.code)}</span></td><td>${esc(groupName(o.group))}</td><td><span class="status-pill">${esc(status)}</span></td><td class="money">${money(o.price)}</td><td class="money">${o.selected?money(o.price):'—'}</td></tr>`}).join('');el('proEmpty').style.display=rows.length?'none':'block';el('proRows').querySelectorAll('tr').forEach(tr=>{tr.onclick=e=>{if(e.target.disabled)return;toggle(tr.dataset.code)}})}
function groupName(code){return catalog.groups.find(g=>g.code===code)?.label||code}
async function toggle(code){
  const option=result.options.find(item=>item.code===code);
  if(!option)return;
  const single=isSingleSelectGroup(option.group);
  if(!option.available&&!option.selected&&!single)return;
  if(single){
    const groupCodes=catalog.options.filter(item=>item.group===option.group).map(item=>item.code);
    selected=selected.filter(item=>!groupCodes.includes(item));
    selected.push(code);
  }else{
    selected=option.selected?selected.filter(item=>item!==code):[...selected,code];
  }
  selected=normalizeSingleSelectGroups(selected);
  await evaluate();
}
function discountChanged(){discounts={boatPct:Number(el('proBoatDiscount').value)||0,accessoriesPct:Number(el('proAccDiscount').value)||0};evaluate()}
function renderTotals(){const p=result.pricing;el('proBoat').textContent=money(p.boatSubtotal);el('proAccessories').textContent=money(p.accessoriesSubtotal);el('proDiscounts').textContent='-'+money(p.discountTotal);el('proTotal').textContent=money(p.netTotal)}
function payload(){return{configurationName:el('proConfig').value.trim(),customer:{firstName:el('proFirst').value.trim(),lastName:el('proLast').value.trim(),company:el('proCompany').value.trim()},modelCode:'BS120OB',catalogVersion:catalog.model.catalogVersion,selectedOptions:selected,discounts,pricingSnapshot:result.pricing}}
function validate(){const p=payload();if(!p.configurationName||!p.customer.firstName||!p.customer.lastName)throw new Error(language==='IT'?'Compila nome, cognome e nome configurazione.':'Enter first name, last name and configuration name.');return p}
async function save(){try{const p=validate();feedback(language==='IT'?'Salvataggio...':'Saving...');const url=currentSavedCode?`/api/v1/saved-configurations/${currentSavedCode}`:'/api/v1/saved-configurations';const d=await api(url,{method:currentSavedCode?'PUT':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});currentSavedCode=d.configurationCode;persist();feedback((language==='IT'?'Salvata: ':'Saved: ')+currentSavedCode)}catch(e){feedback(e.message,true)}}
async function pdf(){try{const p=validate();feedback(language==='IT'?'Generazione PDF...':'Generating PDF...');const r=await fetch('/api/v1/documents/quote.pdf',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(p)});if(!r.ok)throw new Error('PDF generation failed');const blob=await r.blob();const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=(p.configurationName||'configuration')+'.pdf';a.click();feedback(language==='IT'?'PDF generato.':'PDF generated.')}catch(e){feedback(e.message,true)}}
async function openSavedPrompt(){const code=prompt(language==='IT'?'Inserisci il codice configurazione:':'Enter configuration code:');if(!code)return;try{const d=await api(`/api/v1/saved-configurations/${encodeURIComponent(code)}`);selected=d.selectedOptions||[];discounts=d.discounts||discounts;customer=d.customer||{};configurationName=d.configurationName||'';currentSavedCode=d.configurationCode;fillForm();persist();await evaluate()}catch(e){feedback(e.message,true)}}
function reset(){selected=[catalog.model.defaultEngineCode||'ENGINE_F300'];discounts={boatPct:0,accessoriesPct:0};customer={};configurationName='';currentSavedCode=null;fillForm();evaluate()}
function feedback(message,error=false){el('proFeedback').textContent=message;el('proFeedback').className='visible';el('proFeedback').style.background=error?'#8b2f28':'#111';setTimeout(()=>el('proFeedback').className='',3500)}
function setLanguage(l){language=l;localStorage.setItem('itb-ui-language',l);el('proEN').classList.toggle('active',l==='EN');el('proIT').classList.toggle('active',l==='IT');translate();renderRows();persist()}
function translate(){const it=language==='IT';el('lblFirst').childNodes[0].nodeValue=it?'NOME':'FIRST NAME';el('lblLast').childNodes[0].nodeValue=it?'COGNOME':'LAST NAME';el('lblCompany').childNodes[0].nodeValue=it?'AZIENDA':'COMPANY';el('lblConfig').childNodes[0].nodeValue=it?'NOME CONFIGURAZIONE':'CONFIGURATION NAME';el('lblBoatDiscount').childNodes[0].nodeValue=it?'SCONTO IMBARCAZIONE %':'BOAT DISCOUNT %';el('lblAccDiscount').childNodes[0].nodeValue=it?'SCONTO ACCESSORI %':'ACCESSORIES DISCOUNT %';el('lblBoat').textContent=it?'IMBARCAZIONE BASE':'BASE BOAT';el('lblAccessories').textContent=it?'ACCESSORI':'ACCESSORIES';el('lblDiscounts').textContent=it?'SCONTI':'DISCOUNTS';el('lblTotal').textContent=it?'TOTALE':'TOTAL';el('savePro').textContent=it?'SALVA ONLINE':'SAVE ONLINE';el('pdfPro').textContent=it?'GENERA PDF':'GENERATE PDF';el('openSavedPro').textContent=it?'APRI SALVATA':'OPEN SAVED';el('resetPro').textContent=it?'AZZERA':'RESET'}
init().catch(e=>feedback(e.message,true));
