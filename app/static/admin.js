let catalog,base=[],drafts={},rules=[],activeCode=null,changedOnly=false,sourceChoice=[],targetChoice=[],assignments={},lastMovedCode=null,moveFeedbackTimer=null;
const el=id=>document.getElementById(id);
const locale = () => adminLanguage === 'it' ? 'it-IT' : 'en-GB';
const number = value => new Intl.NumberFormat(locale()).format(value);
const money = value => new Intl.NumberFormat(locale(), {
  style: 'currency', currency: 'EUR', minimumFractionDigits: 0, maximumFractionDigits: 2
}).format(Number(value || 0));
const esc=v=>String(v??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
const displayCode = code => esc(code).replaceAll('_', '_<wbr>');
async function init(){setupLogo();catalog=await fetch('/api/v1/models/BS120OB').then(r=>r.json());base=catalog.options.map((o,i)=>({code:o.code,name:o.name,group:o.group,family:familyFor(o.group),price:Number(o.price||0),image:o.image||'',active:true,unit:'each'}));drafts=JSON.parse(localStorage.getItem('itb-admin-component-drafts')||'{}');assignments=JSON.parse(localStorage.getItem('itb-admin-assignments')||'{}');base.forEach((c,i)=>assignments[c.code]={enabled:true,section:c.group,order:i+1,source:'master',override:null,...(assignments[c.code]||{})});rules=(JSON.parse(localStorage.getItem('itb-admin-rule-drafts')||'null')||seedRules()).map(r=>({...r,status:r.status||'active'}));wire();renderAll()}
function setupLogo(){const img=el('brandLogo'),fallback=el('brandFallback');img.onload=()=>{img.style.display='block';fallback.style.display='none'};img.onerror=()=>{img.style.display='none';fallback.style.display='block'};if(img.complete&&img.naturalWidth){img.onload()}}
function familyFor(g){if(g==='ENGINES')return'Engines';if(['PROPULSION'].includes(g))return'Propulsion & control';if(['RAYMARINE','GARMIN','NAVIGATION'].includes(g))return'Electronics';if(['AUDIO'].includes(g))return'Audio';if(['INTERIOR','UPHOLSTERY'].includes(g))return'Interior & upholstery';if(['ELECTRIC'].includes(g))return'Electrical';return'Deck equipment'}
function seedRules(){return[{type:'EXACTLY_ONE',source:['ENGINES'],target:['ENGINE_F300','ENGINE_V350','ENGINE_V400','ENGINE_R500'],message:'Select one engine option.',adminMessageKey:'seed.engine',status:'active'},{type:'REQUIRES',source:['JOYSTICK_350_400'],target:['ENGINE_V350','ENGINE_V400'],message:'Available only with Mercury V350 or V400.',adminMessageKey:'seed.joystick',status:'active'},{type:'MUTUALLY_EXCLUSIVE_GROUPS',source:['RAYMARINE'],target:['GARMIN'],message:'Raymarine and Garmin electronics cannot be combined.',adminMessageKey:'seed.electronics',status:'active'},{type:'AT_MOST_ONE',source:['AUDIO'],target:['AUDIO_STANDARD','AUDIO_PREMIUM'],message:'The two audio systems are alternative accessories.',adminMessageKey:'seed.audio',status:'active'}]}
function current(code){return {...base.find(x=>x.code===code),...(drafts[code]||{})}}
function equal(a,b){return String(a??'')===String(b??'')}
function setDraft(code,field,value){const original=base.find(x=>x.code===code);const patch={...(drafts[code]||{}),[field]:value};for(const k of Object.keys(patch))if(equal(patch[k],original?.[k]))delete patch[k];if(Object.keys(patch).length)drafts[code]=patch;else delete drafts[code];persist();renderAll()}
function setAssignment(code,patch){assignments[code]={...assignments[code],...patch};persist();renderModels();renderChanges()}
function persist(){localStorage.setItem('itb-admin-component-drafts',JSON.stringify(drafts));localStorage.setItem('itb-admin-assignments',JSON.stringify(assignments));localStorage.setItem('itb-admin-rule-drafts',JSON.stringify(rules))}
const FAMILY_LABELS = {
  Engines: 'legacy.57', 'Propulsion & control': 'legacy.111', Electronics: 'legacy.54',
  Audio: 'legacy.10', 'Interior & upholstery': 'legacy.70', Electrical: 'legacy.53',
  'Deck equipment': 'legacy.33'
};

function familyLabel(value, language = adminLanguage) {
  return Object.hasOwn(FAMILY_LABELS, value) ? t(FAMILY_LABELS[value], {}, language) : value;
}

function unitLabel(value, language = adminLanguage) {
  const key = 'unit.' + value;
  return Object.hasOwn(ADMIN_LABELS[language], key) ? t(key, {}, language) : value;
}

function groups(language = adminLanguage) {
  return catalog.groups.map(({code, label}) => ({
    code, label: ADMIN_LABELS[language]['section.' + code] || label
  }));
}

function families() {
  return [...new Set(base.flatMap(c => [c.family, current(c.code).family]))].sort();
}

function refs(language = adminLanguage) {
  return [
    ...groups(language).map(g => ({...g, type: 'legacy.65'})),
    ...base.map(c => ({code: c.code, label: c.name, type: 'legacy.106'}))
  ];
}

function labelFor(code, language = adminLanguage) {
  return refs(language).find(ref => ref.code === code)?.label || code;
}

function wire(){document.querySelectorAll('nav button').forEach(b=>b.onclick=()=>show(b.dataset.page));el('componentSearch').oninput=renderComponents;el('componentFamily').onchange=renderComponents;el('onlyChanged').onclick=()=>{changedOnly=!changedOnly;el('onlyChanged').classList.toggle('active',changedOnly);renderComponents()};el('newComponent').onclick=()=>openEditor(null);el('closeEditor').onclick=closeEditor;el('cancelEditor').onclick=closeEditor;document.querySelector('.drawer-backdrop').onclick=closeEditor;el('saveComponent').onclick=saveEditor;el('exportDraft').onclick=exportDraft;el('discardDraft').onclick=()=>{if(confirm(t('dynamic.discardConfirm'))){drafts={};persist();renderAll()}};el('saveDraft').onclick=()=>toast('dynamic.draftSaved');el('reviewChanges').onclick=()=>show('components');el('validateDraft').onclick=validateDraft;el('ruleIntent').onchange=()=>{sourceChoice=[];targetChoice=[];updateLabels();autoMessage();renderChips();renderPreview()};for(const side of ['Source','Target']){el('rule'+side+'Search').oninput=e=>showPicker(side.toLowerCase(),e.target.value);el('rule'+side+'Search').onfocus=e=>showPicker(side.toLowerCase(),e.target.value)}el('ruleMessage').oninput=()=>{generatedRuleMessage=false;originalRuleMessage=null;manualRuleMessage=true;renderPreview()};el('addRule').onclick=addRule;el('testRule').onclick=testDraftRule;el('newRule').onclick=()=>{show('rules');el('ruleIntent').focus()};el('excelDrop').onclick=()=>el('excelFile').click();el('excelFile').onchange=e=>preview(e.target.files[0]);el('excelDrop').ondragover=e=>{e.preventDefault();e.currentTarget.classList.add('over')};el('excelDrop').ondragleave=e=>e.currentTarget.classList.remove('over');el('excelDrop').ondrop=e=>{e.preventDefault();e.currentTarget.classList.remove('over');preview(e.dataTransfer.files[0])};document.addEventListener('click',e=>{if(!e.target.closest('.picker, .admin-language-toggle'))document.querySelectorAll('.picker-results').forEach(x=>x.classList.remove('visible'))})}
function show(id){document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id===id));document.querySelectorAll('nav button').forEach(b=>b.classList.toggle('active',b.dataset.page===id))}
function renderAll(scrollToMoved = true){el('statComponents').textContent=base.length;el('statRules').textContent=rules.filter(r=>r.status==='active').length;const changes=Object.keys(drafts).length+Object.values(assignments).filter((a,i)=>JSON.stringify(a)!==JSON.stringify({enabled:true,section:base[i]?.group,order:i+1,source:'master',override:null})).length+rules.filter(r=>r.status==='draft').length;el('statChanges').textContent=changes;el('draftCount').textContent=Object.keys(drafts).length;el('draftBar').classList.toggle('visible',Object.keys(drafts).length>0);populateFamilies();renderComponents();renderModels(scrollToMoved);renderRules();renderChanges();updateLabels();renderChips();renderPreview()}
function populateFamilies(){const old=el('componentFamily').value;el('componentFamily').innerHTML=`<option value="all">${t('dynamic.allFamilies')}</option>`+families().map(f=>`<option value="${esc(f)}">${esc(familyLabel(f))}</option>`).join('');el('componentFamily').value=old||'all'}
function renderComponents(){const q=el('componentSearch').value.toLowerCase(),fam=el('componentFamily').value;const rows=base.map(x=>current(x.code)).filter(c=>(fam==='all'||c.family===fam)&&(!q||(c.code+' '+c.name+' '+c.family+' '+familyLabel(c.family)).toLowerCase().includes(q))&&(!changedOnly||drafts[c.code]));el('componentRows').innerHTML=rows.map(c=>{const d=drafts[c.code]||{};return`<tr class="${Object.keys(d).length?'changed':''}"><td><b>${displayCode(c.code)}</b></td><td>${cell(c,'name',c.name)}<span class="unit-note">${t('dynamic.unit',{value:unitLabel(c.unit)})}</span></td><td>${familyCell(c)}</td><td>${cell(c,'price',c.price,'number')}</td><td><span class="model-badge" title="${t('dynamic.modelUsage')}">BS 120</span></td><td><input type="checkbox" ${c.active?'checked':''} onchange="setDraft('${c.code}','active',this.checked)"></td><td><button class="row-action" onclick="openEditor('${c.code}')">${t('dynamic.details')}</button></td></tr>`}).join('')}
function cell(c, field, value, type = 'text') {
  const dirty = Object.hasOwn(drafts[c.code] || {}, field);
  const numeric = type === 'number';
  return `<input class="cell-edit ${dirty ? 'dirty' : ''}" data-code="${esc(c.code)}"
    data-field="${field}" type="text" value="${esc(numeric ? money(value) : value)}"
    ${numeric ? `data-raw="${esc(value)}" inputmode="decimal" onfocus="startAmountEdit(this)" oninput="updateAmountEdit(this)"` : ''}
    onkeydown="cellKey(event,this)" onblur="commitCell(this)">`;
}

function familyCell(c){return`<select class="cell-edit ${Object.prototype.hasOwnProperty.call(drafts[c.code]||{},'family')?'dirty':''}" onchange="setDraft('${c.code}','family',this.value)">${families().map(f=>`<option value="${esc(f)}" ${f===c.family?'selected':''}>${esc(familyLabel(f))}</option>`).join('')}</select>`}
const amountEdits = new WeakMap();

function amountEditText(text) {
  return adminLanguage === 'it' ? text.replace('.', ',') : text;
}

function startAmountEdit(input) {
  amountEdits.set(input, {dirty: false});
  input.value = amountEditText(input.dataset.raw);
  input.select();
}

function parseAmount(text) {
  const value = text.trim().replace(/^€\s*|\s*€$/, '');
  const match = adminLanguage === 'it'
    ? /^[+-]?(?:\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:,\d+)?|,\d+)(?:e[+-]?\d+)?$/i
    : /^[+-]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?:e[+-]?\d+)?$/i;
  if (!match.test(value)) return null;
  const normalized = adminLanguage === 'it' ? value.replaceAll('.', '').replace(',', '.') : value.replaceAll(',', '');
  const number = Number(normalized);
  return Number.isFinite(number) ? {number, normalized} : null;
}

function updateAmountEdit(input) {
  amountEdits.set(input, {
    dirty: true, empty: input.value.trim() === '', parsed: parseAmount(input.value)
  });
}

function renderAmountEdit(input, edit, text = input.value) {
  if (edit.parsed) input.value = amountEditText(edit.parsed.normalized);
  else if (edit.dirty) input.value = text;
  else input.value = amountEditText(input.dataset.raw);
}

function finishAmountEdit(input, emptyIsZero = true) {
  const edit = amountEdits.get(input);
  let value = Number(input.dataset.raw);
  if (edit?.dirty) {
    if (edit.parsed) value = edit.parsed.number;
    else if (edit.empty && emptyIsZero) value = 0;
    else if (!edit.empty) toast('dynamic.invalidAmount');
  }
  amountEdits.delete(input);
  input.dataset.raw = String(value);
  input.value = money(value);
  return value;
}

function cellKey(event, input) {
  if (event.key === 'Enter' || event.key === 'Escape') {
    event.preventDefault();
    if (event.key === 'Escape') {
      if (amountEdits.has(input)) amountEdits.delete(input);
      else input.value = current(input.dataset.code)[input.dataset.field];
    }
    input.blur();
  }
}

function commitCell(input) {
  const {code, field} = input.dataset;
  const value = field === 'price' ? finishAmountEdit(input) : input.value;
  if (!equal(value, current(code)[field])) setDraft(code, field, value);
}

function renderModels(scrollToMoved = true){el('modelAssignmentCount').textContent=t('dynamic.enabledProducts',{count:Object.values(assignments).filter(a=>a.enabled).length});const ordered=[...base].sort((a,b)=>(assignments[a.code]?.order||0)-(assignments[b.code]?.order||0)||a.code.localeCompare(b.code));el('modelRows').innerHTML=ordered.map((c,index)=>{const a=assignments[c.code],effective=a.source==='override'&&a.override!=null?a.override:current(c.code).price,moved=lastMovedCode===c.code;return`<tr data-model-code="${c.code}" ${moved?'style="background:#e8f2fb;box-shadow:inset 4px 0 0 #3c70a4"':''}><td><input type="checkbox" ${a.enabled?'checked':''} onchange="setAssignment('${c.code}',{enabled:this.checked})"></td><td><b>${displayCode(c.code)}</b></td><td class="catalog-text">${esc(c.name)}</td><td><select class="cell-edit" onchange="setAssignment('${c.code}',{section:this.value})">${groups().map(g=>`<option value="${g.code}" ${g.code===a.section?'selected':''}>${esc(g.label)}</option>`).join('')}</select></td><td><div class="order-control"><button type="button" title="${t('dynamic.moveUp')}" aria-label="${t('dynamic.moveUp')}" onclick="moveItem('${c.code}',-1)" ${index===0?'disabled':''}>&#8593;</button><b>${a.order}</b><button type="button" title="${t('dynamic.moveDown')}" aria-label="${t('dynamic.moveDown')}" onclick="moveItem('${c.code}',1)" ${index===ordered.length-1?'disabled':''}>&#8595;</button></div>${moved?`<small style="display:block;margin-top:4px;color:#285d8f;font-size:9px;font-weight:700;white-space:nowrap">${t('dynamic.movedPosition',{position:index+1})}</small>`:''}</td><td><div class="price-source"><select onchange="setPriceSource('${c.code}',this.value)"><option value="master" ${a.source==='master'?'selected':''}>${t('dynamic.master')}</option><option value="override" ${a.source==='override'?'selected':''}>${t('dynamic.specific')}</option></select>${a.source==='override'?`<input class="price-override" type="text" inputmode="decimal" data-raw="${a.override??current(c.code).price}" value="${money(a.override??current(c.code).price)}" onfocus="startAmountEdit(this)" oninput="updateAmountEdit(this)" onblur="priceInputBlur(this,'${c.code}')">`:`<span>${money(current(c.code).price)}</span>`}</div></td><td class="effective">${money(effective)}</td></tr>`}).join('');if(scrollToMoved && lastMovedCode)requestAnimationFrame(()=>{const row=el('modelRows').querySelector(`[data-model-code="${lastMovedCode}"]`);if(row)row.scrollIntoView({block:'nearest',behavior:'smooth'})})}
function moveItem(code,dir){const ordered=base.map(c=>c.code).sort((x,y)=>(assignments[x].order||0)-(assignments[y].order||0)),idx=ordered.indexOf(code),j=idx+dir;if(j<0||j>=ordered.length)return;const other=ordered[j],tmp=assignments[other].order;assignments[other].order=assignments[code].order;assignments[code].order=tmp;lastMovedCode=code;window.clearTimeout(moveFeedbackTimer);persist();renderModels();renderChanges();moveFeedbackTimer=window.setTimeout(()=>{lastMovedCode=null;renderModels()},1600)}
function priceInputBlur(input, code) {
  const original = Number(input.dataset.raw);
  const value = finishAmountEdit(input, false);
  if (value !== original) setAssignment(code, {override: value});
}

function setPriceSource(code,source){const p={source};if(source==='override'&&assignments[code].override==null)p.override=current(code).price;setAssignment(code,p)}
function openModels(code){show('models');setTimeout(()=>{const row=[...el('modelRows').querySelectorAll('tr')].find(r=>r.textContent.includes(code));if(row){row.scrollIntoView({block:'center'});row.classList.add('focus-row');setTimeout(()=>row.classList.remove('focus-row'),1500)}},50)}
let editorLabels;
const editorLabelFields = {editFamily: familyLabel, editUnit: unitLabel};

function openEditor(code) {
  activeCode = code;
  const c = code ? current(code) : {
    code: 'NEW_' + Date.now(), name: '', family: families()[0] || '',
    price: 0, image: '', active: true, unit: 'each'
  };
  editorLabels = {editFamily: c.family, editUnit: c.unit};
  el('editCode').value = c.code;
  el('editName').value = c.name;
  amountEdits.delete(el('editPrice'));
  el('editPrice').dataset.raw = String(c.price);
  el('editPrice').value = money(c.price);
  el('editActive').value = String(c.active);
  el('editImage').value = c.image || '';
  updateEditorLabels();
  el('editor').classList.add('visible');
}

function updateEditorLabels(previous) {
  el('editorTitle').textContent = t(activeCode ? 'legacy.51' : 'legacy.90');
  for (const [id, label] of Object.entries(editorLabelFields)) {
    const input = el(id), original = editorLabels[id];
    if (!previous || input.value === label(original, previous)) input.value = label(original);
  }
  const price = el('editPrice');
  const edit = amountEdits.get(price);
  if (edit) renderAmountEdit(price, edit);
  else price.value = money(Number(price.dataset.raw));
}

function editorValue(id, options) {
  const value = el(id).value;
  const label = editorLabelFields[id];
  const original = editorLabels[id];
  if (value === label(original)) return original;
  if (options.includes(value)) return value;
  return options.find(option => ['it', 'en'].some(language => value === label(option, language))) ?? value;
}

function closeEditor() {
  el('editor').classList.remove('visible');
}

function saveEditor() {
  const code = el('editCode').value;
  const price = el('editPrice');
  const values = {
    name: el('editName').value, family: editorValue('editFamily', Object.keys(FAMILY_LABELS)),
    price: finishAmountEdit(price),
    unit: editorValue('editUnit', ['each']), active: el('editActive').value === 'true',
    image: el('editImage').value
  };
  for (const [field, value] of Object.entries(values)) setDraft(code, field, value);
  closeEditor();
}

const RULE_LABELS = {
  REQUIRES: ['wizard.whenSelected', 'wizard.requiresTarget'],
  EXCLUDES: ['legacy.62', 'legacy.17'],
  AT_MOST_ONE: ['legacy.108', 'legacy.82'],
  EXACTLY_ONE: ['wizard.requiredGroup', 'legacy.82'],
  MUTUALLY_EXCLUSIVE_GROUPS: ['legacy.63', 'legacy.136']
};

function updateLabels() {
  const select = el('ruleIntent');
  if (legacyRuleType) legacyRuleType.option.textContent = ruleTypeDisplay(legacyRuleType.value);
  const [source, target] = Object.hasOwn(RULE_LABELS, select.value)
    ? RULE_LABELS[select.value]
    : ['wizard.source', 'wizard.target'];
  el('sourceLabel').textContent = t(source);
  el('targetLabel').textContent = t(target);
}

function showPicker(side, query) {
  const box = el(side + 'Results'), selection = side === 'source' ? sourceChoice : targetChoice;
  const q = query.toLowerCase();
  const hits = refs().filter(ref => !selection.includes(ref.code) &&
    (ref.code + ' ' + ref.label + ' ' + labelFor(ref.code, 'en')).toLowerCase().includes(q)
  ).slice(0, 12);
  box.innerHTML = hits.map(ref => `<button type="button" onclick="chooseRef('${side}','${ref.code}')">
    <b>${esc(ref.label)}</b><small>${t(ref.type)} · ${esc(ref.code)}</small></button>`).join('')
    || `<p class="picker-empty">${t('dynamic.noMatches')}</p>`;
  box.classList.add('visible');
}

function chooseRef(side, code) {
  if (side === 'source') sourceChoice = [code];
  else if (!targetChoice.includes(code)) targetChoice.push(code);
  el(side === 'source' ? 'ruleSourceSearch' : 'ruleTargetSearch').value = '';
  el(side + 'Results').classList.remove('visible');
  autoMessage();
  renderChips();
  renderPreview();
}

function removeRef(side, code) {
  if (side === 'source') sourceChoice = sourceChoice.filter(value => value !== code);
  else targetChoice = targetChoice.filter(value => value !== code);
  autoMessage();
  renderChips();
  renderPreview();
}

function renderChips() {
  for (const [side, codes] of [['source', sourceChoice], ['target', targetChoice]]) {
    el(side + 'Selection').innerHTML = codes.map(code => {
      const label = labelFor(code);
      return `<span class="chip">${esc(label)}<button type="button"
        aria-label="${esc(t('dynamic.removeReference', {label}))}" onclick="removeRef('${side}','${code}')">X</button></span>`;
    }).join('');
  }
}

const RULE_MESSAGE_KEYS = {
  REQUIRES: 'wizard.requiresMessage', EXCLUDES: 'wizard.excludesMessage',
  MUTUALLY_EXCLUSIVE_GROUPS: 'wizard.excludesMessage', EXACTLY_ONE: 'wizard.exactlyOneMessage',
  AT_MOST_ONE: 'wizard.atMostOneMessage'
};

let generatedRuleMessage = false, manualRuleMessage = false, originalRuleMessage = null, legacyRuleType;

function selectedRuleType() {
  const select = el('ruleIntent');
  return legacyRuleType && legacyRuleType.option === select.selectedOptions[0] ? legacyRuleType.value : select.value;
}

function setRuleType(type) {
  const select = el('ruleIntent');
  legacyRuleType?.option.remove();
  legacyRuleType = undefined;
  if (!Object.hasOwn(RULE_LABELS, type)) {
    const option = new Option(ruleTypeDisplay(type), String(type ?? ''));
    legacyRuleType = {option, value: type};
    select.add(option);
    option.selected = true;
  } else {
    select.value = type;
  }
}

function makeRuleMessage(type, source, target, language = adminLanguage) {
  const key = messageKeyFor(type);
  if (!key || !source.length || !target.length) return '';
  const params = {
    source: labelFor(source[0], language),
    targets: target.map(code => labelFor(code, language)).join(t('dynamic.or', {}, language))
  };
  return t(key, params, language);
}

function renderRuleMessage() {
  if (generatedRuleMessage) {
    el('ruleMessage').value = makeRuleMessage(selectedRuleType(), sourceChoice, targetChoice);
  } else if (originalRuleMessage) {
    el('ruleMessage').value = ruleMessageDisplay(originalRuleMessage);
  }
}

function autoMessage() {
  if (manualRuleMessage || originalRuleMessage) return;
  if (!sourceChoice.length || !targetChoice.length) {
    if (generatedRuleMessage) el('ruleMessage').value = '';
    return;
  }
  generatedRuleMessage = true;
  originalRuleMessage = null;
  renderRuleMessage();
}

function renderPreview() {
  el('rulePreview').innerHTML = `<b>${esc(ruleTypeDisplay(selectedRuleType()))}</b><br>
    ${t('legacy.66')} ${esc(sourceChoice.map(code => labelFor(code)).join(', ') || t('dynamic.selectSource'))}<br>
    ${t('legacy.148')} ${esc(targetChoice.map(code => labelFor(code)).join(', ') || t('dynamic.selectTargets'))}<br>
    ${t('legacy.76')} ${esc(el('ruleMessage').value || t('dynamic.generated'))}`;
}

function addRule() {
  if (!sourceChoice.length || !targetChoice.length) return toast('dynamic.selectSourceTarget');
  const type = selectedRuleType();
  const rule = {
    type, source: [...sourceChoice], target: [...targetChoice],
    message: originalRuleMessage?.message ?? (generatedRuleMessage
      ? makeRuleMessage(type, sourceChoice, targetChoice, 'en')
      : el('ruleMessage').value),
    status: 'draft', validated: false
  };
  const original = originalRuleMessage;
  const sameRule = original && original.type === type &&
    JSON.stringify(original.source) === JSON.stringify(rule.source) &&
    JSON.stringify(original.target) === JSON.stringify(rule.target);
  const key = sameRule ? original.adminMessageKey : generatedRuleMessage ? messageKeyFor(type) : undefined;
  if (key) rule.adminMessageKey = key;
  rules.push(rule);
  sourceChoice = [];
  targetChoice = [];
  generatedRuleMessage = false;
  manualRuleMessage = false;
  originalRuleMessage = null;
  if (legacyRuleType) setRuleType(Object.hasOwn(RULE_LABELS, type) ? type : 'REQUIRES');
  el('ruleMessage').value = '';
  persist();
  renderAll();
  toast('dynamic.draftRuleAdded');
}

function testDraftRule(i = null) {
  const rule = i == null ? {source: sourceChoice, target: targetChoice} : rules[i];
  if (!rule.source.length || !rule.target.length) return toast('dynamic.completeRule');
  if (i != null) {
    rules[i].validated = true;
    persist();
    renderRules();
  }
  toast('dynamic.ruleTestPassed');
}

function messageKeyFor(type) {
  return Object.hasOwn(RULE_MESSAGE_KEYS, type) ? RULE_MESSAGE_KEYS[type] : undefined;
}

function ruleMessageDisplay(rule) {
  const {message, type, source, target, adminMessageKey} = rule;
  if (!adminMessageKey) return message;
  if (adminMessageKey === messageKeyFor(type)) return makeRuleMessage(type, source, target) || message;
  return t(adminMessageKey, {}, adminLanguage, message);
}

function ruleTypeDisplay(type) {
  if (!type) return t('wizard.unknownType');
  const label = String(type).replaceAll('_', ' ');
  const it = {
    EXACTLY_ONE: 'ESATTAMENTE UNA', REQUIRES: 'RICHIEDE',
    MUTUALLY_EXCLUSIVE_GROUPS: 'GRUPPI INCOMPATIBILI', AT_MOST_ONE: 'AL MASSIMO UNA', EXCLUDES: 'ESCLUDE'
  };
  return adminLanguage === 'it' && Object.hasOwn(it, type) ? it[type] : label;
}

function renderRules(){el('ruleRows').innerHTML=rules.map((r,i)=>{const src=r.source.map(code=>labelFor(code)).join(', '),active=r.status==='active';return `<article class="rule-card"><div class="rule-meta"><span class="rule-type-badge">${esc(ruleTypeDisplay(r.type))}</span><span class="rule-state ${active?'active':r.status==='disabled'?'disabled':'draft'}">${active?t('dynamic.active'):r.status==='disabled'?t('dynamic.disabled'):r.validated?t('dynamic.validated'):t('dynamic.notValidated')}</span></div><div class="rule-body"><h3 class="catalog-text">${esc(src)}</h3><p>${esc(ruleMessageDisplay(r))}</p><div class="rule-code">${esc(r.source.join(', '))} &rarr; ${esc(r.target.join(', '))}</div></div><div class="rule-actions">${active?`<button onclick="editRule(${i})">${t('dynamic.edit')}</button><button class="delete" onclick="disableRule(${i})">${t('dynamic.disable')}</button>`:`<button onclick="testDraftRule(${i})">${t('dynamic.test')}</button><button onclick="editRule(${i})">${t('dynamic.edit')}</button><button class="delete" onclick="deleteRule(${i})">${t('dynamic.delete')}</button>`}</div></article>`}).join('')}
function editRule(i){const r=rules[i];r.status='draft';r.validated=false;sourceChoice=[...r.source];targetChoice=[...r.target];setRuleType(r.type);generatedRuleMessage=false;manualRuleMessage=false;originalRuleMessage=r;renderRuleMessage();rules.splice(i,1);persist();renderAll();window.scrollTo({top:0,behavior:'smooth'})}function disableRule(i){rules[i].status='disabled';persist();renderAll()}function deleteRule(i){rules.splice(i,1);persist();renderAll()}
function renderChanges(){const entries=Object.entries(drafts);el('changeFeed').innerHTML=entries.length?entries.slice(0,6).map(([c,p])=>`<div class="change-item"><b>${c}</b><span>${Object.keys(p).map(field=>esc(fieldLabel(field))).join(', ')}</span><button class="secondary" onclick="revert('${c}')">${t('dynamic.revert')}</button></div>`).join(''):`<div class="empty">${t('dynamic.noChanges')}</div>`}function revert(c){delete drafts[c];persist();renderAll()}function validateDraft(){const errors=[];for(const c of base.map(x=>current(x.code)))if(c.price<0)errors.push(c.code);toast(errors.length ? 'dynamic.validationErrors' : 'dynamic.validationPassed', {count: errors.length})}
let stagedFile;
function preview(file) {
  if (!file) return;
  stagedFile = file;
  renderImport();
}

function renderImport() {
  if (!stagedFile) return;
  const f = stagedFile;
  el('importPreview').innerHTML=`<div class="file-card"><div><b>${esc(f.name)}</b><br><span>${number(Math.round(f.size/1024))} KB</span></div><div><b>${t('dynamic.staged')}</b><br><span>${t('dynamic.importReady')}</span></div></div>`}function exportDraft(){const b=new Blob([JSON.stringify({schemaVersion:'admin-draft-4',exportedAt:new Date().toISOString(),componentChanges:drafts,assignments,rules:rules.map(({adminMessageKey, ...rule})=>rule),model:'BS120OB'},null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download='itb-admin-draft.json';a.click()}let toastMessage, toastTimer;
function toast(key, params) {
  toastMessage = {key, params};
  renderToast();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastMessage = null;
    renderToast();
  }, 2600);
}

function renderToast() {
  const node = el('toast');
  node.textContent = toastMessage ? t(toastMessage.key, toastMessage.params) : '';
  node.classList.toggle('visible', Boolean(toastMessage));
}

function fieldLabel(field) {
  const labels = {
    name: 'complete.description', family: 'complete.business.family', price: 'complete.master.price',
    image: 'complete.image.path', active: 'complete.active', unit: 'complete.unit'
  };
  return Object.hasOwn(labels, field) ? t(labels[field]) : field;
}

/* ADMIN I18N STRUCTURED START */
let adminLanguage=localStorage.getItem('itb-admin-language-v5') === 'en' ? 'en' : 'it';
const ADMIN_TRANSLATIONS={en:{"legacy.0":"ACTIONS","legacy.1":"ACTIVE","legacy.2":"ADMIN WORKSPACE","legacy.3":"Actions","legacy.4":"Active","legacy.5":"Active rules","legacy.6":"All families","legacy.7":"An option is available only under certain conditions","legacy.8":"Deve essere selezionato almeno uno di questi elementi","legacy.9":"At least one option must be selected","legacy.10":"Audio","legacy.11":"Availability","legacy.12":"Available only with Mercury V350 or V400.","legacy.13":"Boat configurations","legacy.14":"CATALOG MANAGEMENT","legacy.15":"CODE","legacy.16":"Cancel","legacy.17":"Cannot be combined with","legacy.18":"Catalog management","legacy.19":"Catalog status","legacy.20":"Choose which products are enabled for BS 120, where they appear, their display order and whether the model uses the master price or a specific price.","legacy.21":"Close","legacy.22":"Code","legacy.23":"Complete the draft rule first","legacy.24":"Components","legacy.25":"Configuration rules","legacy.26":"Create and maintain compatibility, requirement and exclusion rules.","legacy.27":"DELETE","legacy.28":"DETAILS","legacy.29":"DISABLE","legacy.30":"DRAFT - NOT VALIDATED","legacy.31":"DRAFT - VALIDATED","legacy.32":"DRAFT ENVIRONMENT","legacy.33":"Deck equipment","legacy.34":"Delete","legacy.35":"Details","legacy.36":"Disable","legacy.37":"Discard all local draft changes?","legacy.38":"Discard draft","legacy.39":"Draft changes","legacy.40":"Draft environment","legacy.41":"Draft rule added","legacy.42":"Draft rule test passed","legacy.43":"Draft saved locally","legacy.44":"Draft validation passed","legacy.45":"Drop Excel file here or click to browse","legacy.46":"EDIT","legacy.47":"EFFECTIVE PRICE","legacy.48":"ENABLED","legacy.49":"EXCEL IMPORTS","legacy.50":"Edit","legacy.51":"Edit product details","legacy.52":"Effective price","legacy.53":"Electrical","legacy.54":"Electronics","legacy.55":"Enabled","legacy.56":"Enabled products","legacy.57":"Engines","legacy.58":"Excel imports","legacy.59":"Export draft","legacy.60":"FAMILY","legacy.61":"Family","legacy.62":"First option or group","legacy.63":"First product family","legacy.64":"Generated after selecting products","legacy.65":"Group","legacy.66":"IF:","legacy.67":"Image","legacy.68":"Import catalog updates from a controlled Excel file.","legacy.69":"Import to draft","legacy.70":"Interior & upholstery","legacy.71":"LOCAL DRAFT","legacy.72":"Last published","legacy.73":"Local draft","legacy.74":"MASTER PRICE","legacy.75":"MESSAGE","legacy.76":"MESSAGE:","legacy.77":"MODEL CATALOG","legacy.78":"Manage product names, families, prices and availability.","legacy.79":"Master","legacy.80":"Master price","legacy.81":"Master price changes are inherited automatically. Select Model-specific only when BS 120 needs a different price.","legacy.82":"Members of the group","legacy.83":"Message","legacy.84":"Model-specific","legacy.85":"Models","legacy.86":"Move down","legacy.87":"Move up","legacy.88":"Moved to position","legacy.89":"Name","legacy.90":"New product","legacy.91":"New rule","legacy.92":"No","legacy.93":"No product draft changes. Published products and this draft are aligned.","legacy.94":"ORDER","legacy.95":"One option requires another","legacy.96":"Only changed","legacy.97":"Only one option can be selected in a group","legacy.98":"Order","legacy.99":"Overview","legacy.100":"PRICE SOURCE","legacy.101":"PRODUCT","legacy.102":"PRODUCT CATALOG","legacy.103":"Preview differences","legacy.104":"Price","legacy.105":"Price source","legacy.106":"Product","legacy.107":"Product catalog","legacy.108":"Product family / group","legacy.109":"Products","legacy.110":"Products & prices","legacy.111":"Propulsion & control","legacy.112":"Publish","legacy.113":"Published products","legacy.114":"Published version","legacy.115":"REVERT","legacy.116":"RULE MANAGEMENT","legacy.117":"RULE TYPE","legacy.118":"Raymarine and Garmin electronics cannot be combined.","legacy.119":"Ready for server-side parsing, validation and difference preview.","legacy.120":"Gruppo obbligatorio","legacy.121":"Revert","legacy.122":"Review changes","legacy.123":"Rule management","legacy.124":"Rule type","legacy.125":"Rules","legacy.126":"SECTION","legacy.127":"SOURCE","legacy.128":"STAGED","legacy.129":"STATUS","legacy.130":"Save","legacy.131":"Save draft","legacy.132":"Save to draft","legacy.133":"Search","legacy.134":"Search component or group","legacy.135":"Search products","legacy.136":"Second product family","legacy.137":"Section","legacy.138":"Select a source","legacy.139":"Select one engine option.","legacy.140":"Select source and target","legacy.141":"Select target items","legacy.142":"Selected equipment","legacy.143":"Source","legacy.144":"Staged","legacy.145":"Status","legacy.146":"TARGET","legacy.147":"TEST","legacy.148":"THEN:","legacy.149":"Target","legacy.150":"Test","legacy.151":"Test rule","legacy.152":"The two audio systems are alternative accessories.","legacy.153":"Two options cannot be combined","legacy.154":"Two product families cannot be combined","legacy.155":"USED IN","legacy.156":"Unit","legacy.157":"Unit:","legacy.158":"Used in","legacy.159":"Validate draft","legacy.160":"Validate import","legacy.161":"Validation errors","legacy.162":"What should happen?","legacy.163":"Quando viene selezionata questa opzione","legacy.164":"Yes","legacy.165":"each","legacy.166":"enabled products","legacy.167":"validation errors","dynamic.allFamilies":"All families","dynamic.unit":"Unit: {value}","dynamic.details":"DETAILS","dynamic.enabledProducts":"{count} enabled products","dynamic.movedPosition":"Moved to position {position}","dynamic.master":"Master","dynamic.specific":"Model-specific","dynamic.moveUp":"Move up","dynamic.moveDown":"Move down","dynamic.discardConfirm":"Discard all local draft changes?","dynamic.draftSaved":"Draft saved locally","dynamic.selectSourceTarget":"Select source and target","dynamic.draftRuleAdded":"Draft rule added","dynamic.completeRule":"Complete the draft rule first","dynamic.ruleTestPassed":"Draft rule test passed","dynamic.selectSource":"Select a source","dynamic.selectTargets":"Select target items","dynamic.generated":"Generated after selecting products","dynamic.active":"ACTIVE","dynamic.validated":"DRAFT - VALIDATED","dynamic.notValidated":"DRAFT - NOT VALIDATED","dynamic.edit":"EDIT","dynamic.disable":"DISABLE","dynamic.test":"TEST","dynamic.delete":"DELETE","dynamic.revert":"REVERT","dynamic.noChanges":"No product draft changes. Published products and this draft are aligned.","dynamic.validationPassed":"Draft validation passed","dynamic.validationErrors":"{count} validation errors","dynamic.staged":"STAGED","dynamic.importReady":"Ready for server-side parsing, validation and difference preview."},it:{"legacy.0":"AZIONI","legacy.1":"ATTIVA","legacy.2":"AREA AMMINISTRATIVA","legacy.3":"Azioni","legacy.4":"Attivo","legacy.5":"Regole attive","legacy.6":"Tutte le famiglie","legacy.7":"Una opzione e disponibile solo in determinate condizioni","legacy.8":"Deve essere selezionata almeno una di queste opzioni","legacy.9":"Deve essere selezionata almeno una opzione","legacy.10":"Audio","legacy.11":"Disponibilita","legacy.12":"Disponibile solo con Mercury V350 o V400.","legacy.13":"Configurazioni imbarcazione","legacy.14":"GESTIONE CATALOGO","legacy.15":"CODICE","legacy.16":"Annulla","legacy.17":"Non può essere combinata con","legacy.18":"Gestione catalogo","legacy.19":"Stato catalogo","legacy.20":"Scegli quali prodotti sono abilitati per BS 120, dove compaiono, il loro ordine di visualizzazione e se il modello utilizza il prezzo principale o uno specifico.","legacy.21":"Chiudi","legacy.22":"Codice","legacy.23":"Completa prima la regola in bozza","legacy.24":"Componenti","legacy.25":"Regole di configurazione","legacy.26":"Crea e gestisci regole di compatibilita, dipendenza ed esclusione.","legacy.27":"ELIMINA","legacy.28":"DETTAGLI","legacy.29":"DISATTIVA","legacy.30":"BOZZA - NON VALIDATA","legacy.31":"BOZZA - VALIDATA","legacy.32":"AMBIENTE BOZZA","legacy.33":"Attrezzatura di coperta","legacy.34":"Elimina","legacy.35":"Dettagli","legacy.36":"Disattiva","legacy.37":"Scartare tutte le modifiche locali della bozza?","legacy.38":"Scarta bozza","legacy.39":"Modifiche in bozza","legacy.40":"Ambiente bozza","legacy.41":"Regola aggiunta alla bozza","legacy.42":"Test della regola in bozza superato","legacy.43":"Bozza salvata in locale","legacy.44":"Validazione bozza completata","legacy.45":"Trascina qui il file Excel oppure fai clic per selezionarlo","legacy.46":"MODIFICA","legacy.47":"PREZZO EFFETTIVO","legacy.48":"ABILITATO","legacy.49":"IMPORTAZIONI EXCEL","legacy.50":"Modifica","legacy.51":"Modifica dettagli prodotto","legacy.52":"Prezzo effettivo","legacy.53":"Impianto elettrico","legacy.54":"Elettronica","legacy.55":"Abilitato","legacy.56":"Prodotti abilitati","legacy.57":"Motori","legacy.58":"Importazioni Excel","legacy.59":"Esporta bozza","legacy.60":"FAMIGLIA","legacy.61":"Famiglia","legacy.62":"Prima opzione o gruppo","legacy.63":"Prima famiglia prodotto","legacy.64":"Generato dopo la selezione dei prodotti","legacy.65":"Gruppo","legacy.66":"SE:","legacy.67":"Immagine","legacy.68":"Importa gli aggiornamenti del catalogo da un file Excel controllato.","legacy.69":"Importa nella bozza","legacy.70":"Interni e tappezzeria","legacy.71":"BOZZA LOCALE","legacy.72":"Ultima pubblicazione","legacy.73":"Bozza locale","legacy.74":"PREZZO PRINCIPALE","legacy.75":"MESSAGGIO","legacy.76":"MESSAGGIO:","legacy.77":"CATALOGO MODELLO","legacy.78":"Gestisci nomi, famiglie, prezzi e disponibilita dei prodotti.","legacy.79":"Principale","legacy.80":"Prezzo principale","legacy.81":"Le modifiche al prezzo principale vengono ereditate automaticamente. Seleziona Specifico per modello solo quando BS 120 richiede un prezzo diverso.","legacy.82":"Elementi del gruppo","legacy.83":"Messaggio","legacy.84":"Specifico per modello","legacy.85":"Modelli","legacy.86":"Sposta giu","legacy.87":"Sposta su","legacy.88":"Spostato in posizione","legacy.89":"Nome","legacy.90":"Nuovo prodotto","legacy.91":"Nuova regola","legacy.92":"No","legacy.93":"Nessuna modifica prodotto in bozza. I prodotti pubblicati e la bozza sono allineati.","legacy.94":"ORDINE","legacy.95":"Un’opzione richiede un’altra","legacy.96":"Solo modificati","legacy.97":"Nel gruppo può essere selezionata una sola opzione","legacy.98":"Ordine","legacy.99":"Panoramica","legacy.100":"ORIGINE PREZZO","legacy.101":"PRODOTTO","legacy.102":"CATALOGO PRODOTTI","legacy.103":"Anteprima differenze","legacy.104":"Prezzo","legacy.105":"Origine prezzo","legacy.106":"Prodotto","legacy.107":"Catalogo prodotti","legacy.108":"Famiglia prodotto / gruppo","legacy.109":"Prodotti","legacy.110":"Prodotti e prezzi","legacy.111":"Propulsione e controllo","legacy.112":"Pubblica","legacy.113":"Prodotti pubblicati","legacy.114":"Versione pubblicata","legacy.115":"RIPRISTINA","legacy.116":"GESTIONE REGOLE","legacy.117":"TIPO REGOLA","legacy.118":"I sistemi elettronici Raymarine e Garmin non possono essere combinati.","legacy.119":"Pronto per elaborazione lato server, validazione e anteprima delle differenze.","legacy.120":"Gruppo obbligatorio","legacy.121":"Ripristina","legacy.122":"Rivedi modifiche","legacy.123":"Gestione regole","legacy.124":"Tipo regola","legacy.125":"Regole","legacy.126":"SEZIONE","legacy.127":"ORIGINE","legacy.128":"IN PREPARAZIONE","legacy.129":"STATO","legacy.130":"Salva","legacy.131":"Salva bozza","legacy.132":"Salva in bozza","legacy.133":"Cerca","legacy.134":"Cerca componente o gruppo","legacy.135":"Cerca prodotti","legacy.136":"Seconda famiglia prodotto","legacy.137":"Sezione","legacy.138":"Seleziona un’origine","legacy.139":"Seleziona una motorizzazione.","legacy.140":"Seleziona origine e destinazione","legacy.141":"Seleziona gli elementi di destinazione","legacy.142":"Dotazione selezionata","legacy.143":"Origine","legacy.144":"In preparazione","legacy.145":"Stato","legacy.146":"DESTINAZIONE","legacy.147":"TEST","legacy.148":"ALLORA:","legacy.149":"Destinazione","legacy.150":"Verifica","legacy.151":"Verifica regola","legacy.152":"I due sistemi audio sono accessori alternativi.","legacy.153":"Due opzioni non possono essere combinate","legacy.154":"Due famiglie di prodotti non possono essere combinate","legacy.155":"UTILIZZATO IN","legacy.156":"Unità","legacy.157":"Unità:","legacy.158":"Utilizzato in","legacy.159":"Valida bozza","legacy.160":"Valida importazione","legacy.161":"Errori di validazione","legacy.162":"Cosa deve accadere?","legacy.163":"Quando questa opzione e selezionata","legacy.164":"Si","legacy.165":"cad.","legacy.166":"prodotti abilitati","legacy.167":"errori di validazione","dynamic.allFamilies":"Tutte le famiglie","dynamic.unit":"Unità: {value}","dynamic.details":"DETTAGLI","dynamic.enabledProducts":"{count} prodotti abilitati","dynamic.movedPosition":"Spostato in posizione {position}","dynamic.master":"Principale","dynamic.specific":"Specifico per modello","dynamic.moveUp":"Sposta su","dynamic.moveDown":"Sposta giu","dynamic.discardConfirm":"Scartare tutte le modifiche locali della bozza?","dynamic.draftSaved":"Bozza salvata in locale","dynamic.selectSourceTarget":"Seleziona origine e destinazione","dynamic.draftRuleAdded":"Regola aggiunta alla bozza","dynamic.completeRule":"Completa prima la regola in bozza","dynamic.ruleTestPassed":"Test della regola in bozza superato","dynamic.selectSource":"Seleziona un’origine","dynamic.selectTargets":"Seleziona gli elementi di destinazione","dynamic.generated":"Generato dopo la selezione dei prodotti","dynamic.active":"ATTIVA","dynamic.validated":"BOZZA - VALIDATA","dynamic.notValidated":"BOZZA - NON VALIDATA","dynamic.edit":"MODIFICA","dynamic.disable":"DISATTIVA","dynamic.test":"TEST","dynamic.delete":"ELIMINA","dynamic.revert":"RIPRISTINA","dynamic.noChanges":"Nessuna modifica prodotto in bozza. I prodotti pubblicati e la bozza sono allineati.","dynamic.validationPassed":"Validazione bozza completata","dynamic.validationErrors":"{count} errori di validazione","dynamic.staged":"IN PREPARAZIONE","dynamic.importReady":"Pronto per elaborazione lato server, validazione e anteprima delle differenze."}};
const ADMIN_TRANSLATIONS_COMPLETE={en:{"complete.itb.configuration.engine.admin.workspace":"ITB Configuration Engine - Admin Workspace","complete.catalog.status":"Catalog status","complete.products.prices":"Products & prices","complete.boat.configurations":"Boat configurations","complete.rules":"Rules","complete.excel.imports":"Excel imports","complete.standalone.prototype":"Standalone prototype","complete.not.linked.from.the.public.landing.page":"Not linked from the public landing page","complete.administration":"ADMINISTRATION","complete.review.draft.changes.validate.the.catalog.and.control.what.will.be.published":"Review draft changes, validate the catalog and control what will be published.","complete.export.draft.json":"EXPORT DRAFT JSON","complete.products":"PRODUCTS","complete.reusable.master.records":"Reusable master records","complete.boat.models":"BOAT MODELS","complete.active.rules":"ACTIVE RULES","complete.published.configuration.logic":"Published configuration logic","complete.draft.changes":"draft changes","complete.not.published":"Not published","complete.draft.mode":"Draft mode","complete.changes.are.stored.only.in.this.browser.live.catalog.api.prices.and.customer.quotations.are.not.modified":"Changes are stored only in this browser. Live catalog, API prices and customer quotations are not modified.","complete.draft.activity":"Draft activity","complete.review.changes":"REVIEW CHANGES","complete.publishing.flow":"Publishing flow","complete.edit.products.model.assignments.or.rules":"Edit products, model assignments or rules","complete.validate.codes.prices.and.references":"Validate codes, prices and references","complete.review.differences.from.the.published.catalog":"Review differences from the published catalog","complete.publish.a.versioned.catalog":"Publish a versioned catalog","complete.validate.draft":"VALIDATE DRAFT","complete.publish":"PUBLISH","complete.master.data":"MASTER DATA","complete.maintain.reusable.products.business.families.and.master.prices.boat.specific.visibility.section.and.order.are.":"Maintain reusable products, business families and master prices. Boat-specific visibility, section and order are managed in Boat configurations.","complete.new.product":"NEW PRODUCT","complete.changed.only":"CHANGED ONLY","complete.discard.all":"DISCARD ALL","complete.save.draft":"SAVE DRAFT","complete.model.catalog":"MODEL CATALOG","complete.configuration.logic":"CONFIGURATION LOGIC","complete.published.rules.are.active.in.the.configurator.new.or.modified.rules.remain.drafts.until.they.are.tested.valid":"Published rules are active in the configurator. New or modified rules remain drafts until they are tested, validated and published.","complete.new.rule":"NEW RULE","complete.exactly.one.option.must.be.selected":"Exactly one option must be selected","complete.required.option.or.group":"Required option or group","complete.user.facing.message":"User-facing message","complete.test.draft":"TEST DRAFT","complete.save.to.draft":"SAVE TO DRAFT","complete.data.onboarding":"DATA ONBOARDING","complete.upload.a.controlled.workbook.preview.differences.and.save.validated.rows.into.the.draft.catalog":"Upload a controlled workbook, preview differences and save validated rows into the draft catalog.","complete.drop.excel.file.here":"DROP EXCEL FILE HERE","complete.or.click.to.browse":"or click to browse","complete.product.details":"PRODUCT DETAILS","complete.edit.product":"Edit product","complete.code":"Code","complete.description":"Description","complete.business.family":"Business family","complete.master.price":"Master price","complete.unit":"Unit","complete.active":"Active","complete.yes":"Yes","complete.no":"No","complete.image.path":"Image path","complete.cancel":"CANCEL","complete.search.code.description.or.family":"Search code, description or family","complete.search.product.or.group":"Search product or group","complete.generated.automatically.you.can.refine.it":"Generated automatically; you can refine it"},it:{"complete.itb.configuration.engine.admin.workspace":"ITB Configuration Engine - Area amministrativa","complete.catalog.status":"Stato catalogo","complete.products.prices":"Prodotti e prezzi","complete.boat.configurations":"Configurazioni imbarcazione","complete.rules":"Regole","complete.excel.imports":"Importazioni Excel","complete.standalone.prototype":"Prototipo autonomo","complete.not.linked.from.the.public.landing.page":"Non collegato dalla pagina pubblica","complete.administration":"AMMINISTRAZIONE","complete.review.draft.changes.validate.the.catalog.and.control.what.will.be.published":"Rivedi le modifiche in bozza, valida il catalogo e controlla cosa verra pubblicato.","complete.export.draft.json":"ESPORTA JSON BOZZA","complete.products":"PRODOTTI","complete.reusable.master.records":"Anagrafiche principali riutilizzabili","complete.boat.models":"MODELLI IMBARCAZIONE","complete.active.rules":"REGOLE ATTIVE","complete.published.configuration.logic":"Logica di configurazione pubblicata","complete.draft.changes":"modifiche in bozza","complete.not.published":"Non pubblicate","complete.draft.mode":"Modalità bozza","complete.changes.are.stored.only.in.this.browser.live.catalog.api.prices.and.customer.quotations.are.not.modified":"Le modifiche vengono salvate solo in questo browser. Il catalogo online, i prezzi API e i preventivi cliente non vengono modificati.","complete.draft.activity":"Attività della bozza","complete.review.changes":"RIVEDI MODIFICHE","complete.publishing.flow":"Flusso di pubblicazione","complete.edit.products.model.assignments.or.rules":"Modifica prodotti, assegnazioni ai modelli o regole","complete.validate.codes.prices.and.references":"Valida codici, prezzi e riferimenti","complete.review.differences.from.the.published.catalog":"Rivedi le differenze rispetto al catalogo pubblicato","complete.publish.a.versioned.catalog":"Pubblica un catalogo versionato","complete.validate.draft":"VALIDA BOZZA","complete.publish":"PUBBLICA","complete.master.data":"DATI PRINCIPALI","complete.maintain.reusable.products.business.families.and.master.prices.boat.specific.visibility.section.and.order.are.":"Gestisci prodotti riutilizzabili, famiglie commerciali e prezzi principali. Visibilita, sezione e ordinamento specifici dell’imbarcazione sono gestiti nelle Configurazioni imbarcazione.","complete.new.product":"NUOVO PRODOTTO","complete.changed.only":"SOLO MODIFICATI","complete.discard.all":"SCARTA TUTTO","complete.save.draft":"SALVA BOZZA","complete.model.catalog":"CATALOGO MODELLO","complete.configuration.logic":"LOGICA DI CONFIGURAZIONE","complete.published.rules.are.active.in.the.configurator.new.or.modified.rules.remain.drafts.until.they.are.tested.valid":"Le regole pubblicate sono attive nel configuratore. Le regole nuove o modificate restano in bozza finché non vengono testate, validate e pubblicate.","complete.new.rule":"NUOVA REGOLA","complete.exactly.one.option.must.be.selected":"Deve essere selezionata esattamente un’opzione","complete.required.option.or.group":"Opzione o gruppo obbligatorio","complete.user.facing.message":"Messaggio mostrato all’utente","complete.test.draft":"TESTA BOZZA","complete.save.to.draft":"SALVA IN BOZZA","complete.data.onboarding":"CARICAMENTO DATI","complete.upload.a.controlled.workbook.preview.differences.and.save.validated.rows.into.the.draft.catalog":"Carica un file Excel controllato, visualizza le differenze e salva le righe validate nel catalogo in bozza.","complete.drop.excel.file.here":"TRASCINA QUI IL FILE EXCEL","complete.or.click.to.browse":"oppure seleziona il file","complete.product.details":"DETTAGLI PRODOTTO","complete.edit.product":"Modifica prodotto","complete.code":"Codice","complete.description":"Descrizione","complete.business.family":"Famiglia commerciale","complete.master.price":"Prezzo principale","complete.unit":"Unità","complete.active":"Attivo","complete.yes":"Si","complete.no":"No","complete.image.path":"Percorso immagine","complete.cancel":"ANNULLA","complete.search.code.description.or.family":"Cerca codice, descrizione o famiglia","complete.search.product.or.group":"Cerca prodotto o gruppo","complete.generated.automatically.you.can.refine.it":"Generato automaticamente; puoi modificarlo"}};Object.assign(ADMIN_TRANSLATIONS.en,ADMIN_TRANSLATIONS_COMPLETE.en);Object.assign(ADMIN_TRANSLATIONS.it,ADMIN_TRANSLATIONS_COMPLETE.it);

for (const language of ['it', 'en']) {
  Object.assign(ADMIN_TRANSLATIONS[language], ADMIN_TRANSLATIONS_COMPLETE[language]);
}

const ADMIN_LABELS = {
  it: {
    'wizard.whenSelected': 'Quando viene selezionata questa opzione',
    'wizard.requiresTarget': 'Deve essere selezionato almeno uno di questi elementi',
    'wizard.requiredGroup': 'Gruppo obbligatorio',
    'wizard.requiresMessage': 'Disponibile solo con {targets}.',
    'wizard.excludesMessage': '{source} e {targets} non possono essere combinati.',
    'wizard.exactlyOneMessage': 'Seleziona esattamente un’opzione in {source}.',
    'wizard.atMostOneMessage': 'Puoi selezionare al massimo un’opzione in {source}.',
    'dynamic.or': ' o ',
    'dynamic.removeReference': 'Rimuovi {label}',
    'dynamic.modelUsage': 'Usato in BS 120 Outboard',
    'dynamic.loadError': 'Impossibile caricare la console amministrativa.',
    'dynamic.noMatches': 'Nessun risultato',
    'dynamic.disabled': 'DISATTIVATA',
    'dynamic.invalidAmount': 'Importo non valido. È stato ripristinato il valore precedente.',
    'wizard.source': 'Origine',
    'wizard.target': 'Destinazione',
    'wizard.unknownType': 'Tipo di regola sconosciuto',
    'seed.engine': 'Seleziona un’opzione motore.',
    'seed.joystick': 'Disponibile solo con Mercury V350 o V400.',
    'seed.electronics': 'L’elettronica Raymarine e Garmin non può essere combinata.',
    'seed.audio': 'I due sistemi audio sono accessori alternativi.',
    'section.ENGINES': 'Opzioni motore',
    'section.PROPULSION': 'Pacchetto propulsione',
    'section.HULL_DECK': 'Finiture di scafo e coperta',
    'section.DECK': 'Attrezzature di coperta',
    'section.COCKPIT': 'Pozzetto e interni',
    'section.ELECTRICAL': 'Impianto elettrico',
    'section.AUDIO': 'Impianto audio',
    'section.NAV_COMMON': 'Strumenti di navigazione',
    'section.RAYMARINE': 'Pacchetto elettronica Raymarine',
    'section.GARMIN': 'Pacchetto elettronica Garmin',
    'section.UPHOLSTERY': 'Tappezzeria, tendalini e coperture',
    'unit.each': 'cad.'
  },
  en: {
    'wizard.whenSelected': 'When this option is selected',
    'wizard.requiresTarget': 'At least one of these items must be selected',
    'wizard.requiredGroup': 'Required group',
    'wizard.requiresMessage': 'Available only with {targets}.',
    'wizard.excludesMessage': '{source} and {targets} cannot be combined.',
    'wizard.exactlyOneMessage': 'Select exactly one option in {source}.',
    'wizard.atMostOneMessage': 'Only one option can be selected in {source}.',
    'dynamic.or': ' or ',
    'dynamic.removeReference': 'Remove {label}',
    'dynamic.modelUsage': 'Used in BS 120 Outboard',
    'dynamic.loadError': 'Unable to load the Admin workspace.',
    'dynamic.noMatches': 'No results',
    'dynamic.disabled': 'DISABLED',
    'dynamic.invalidAmount': 'Invalid amount. The previous value was restored.',
    'wizard.source': 'Source',
    'wizard.target': 'Target',
    'wizard.unknownType': 'Unknown rule type',
    'unit.each': 'each'
  }
};

function t(key, params = {}, language = adminLanguage, fallback) {
  const lookup = (table, locale) => Object.hasOwn(table[locale] || {}, key) ? table[locale][key] : undefined;
  const text = lookup(ADMIN_LABELS, language) ?? lookup(ADMIN_TRANSLATIONS, language)
    ?? lookup(ADMIN_LABELS, 'en') ?? lookup(ADMIN_TRANSLATIONS, 'en');
  if (text == null) return fallback ?? (typeof key === 'string' && key ? key.replace(/[._-]+/g, ' ') : '—');
  return text.replace(/\{(\w+)\}/g, (_, name) => params[name] ?? '');
}

function applyStaticTranslations() {
  document.documentElement.lang = adminLanguage;
  document.title = t('complete.itb.configuration.engine.admin.workspace');
  document.querySelectorAll('[data-i18n]').forEach(node => {
    node.textContent = t(node.dataset.i18n);
  });
  document.querySelectorAll('[data-i18n-placeholder]').forEach(node => {
    node.placeholder = t(node.dataset.i18nPlaceholder);
  });
  document.querySelectorAll('[data-i18n-label]').forEach(node => {
    node.setAttribute('aria-label', t(node.dataset.i18nLabel));
  });
  document.querySelectorAll('.admin-language-toggle button').forEach(button => {
    const active = button.dataset.lang === adminLanguage;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function setAdminLanguage(language) {
  if (!['it', 'en'].includes(language) || language === adminLanguage) return;
  const previous = adminLanguage;
  const active = document.activeElement;
  const editedCell = active?.matches('input[data-code], input.price-override') && {
    code: active.dataset.code || active.closest('tr').dataset.modelCode,
    field: active.dataset.field,
    amount: amountEdits.get(active),
    value: active.value,
    start: active.selectionStart,
    end: active.selectionEnd
  };
  const scrollPositions = [...document.querySelectorAll('.grid-table')].map(table => ({
    table, top: table.scrollTop, left: table.scrollLeft
  }));
  adminLanguage = language;
  localStorage.setItem('itb-admin-language-v5', language);
  applyStaticTranslations();
  if (!catalog) {
    renderToast();
    return;
  }
  renderRuleMessage();
  // Removing the active cell in Chrome fires blur. The new cell resumes the unsaved edit.
  if (editedCell) active.onblur = null;
  renderAll(false);
  for (const {table, top, left} of scrollPositions) {
    table.scrollTop = top;
    table.scrollLeft = left;
  }
  if (editedCell) restoreActiveCell(editedCell);
  for (const side of ['source', 'target']) {
    if (el(side + 'Results').classList.contains('visible')) {
      showPicker(side, el(side === 'source' ? 'ruleSourceSearch' : 'ruleTargetSearch').value);
    }
  }
  if (el('editor').classList.contains('visible')) updateEditorLabels(previous);
  renderImport();
  renderToast();
}

function restoreActiveCell(edit) {
  const selector = edit.field
    ? 'input[data-code="' + CSS.escape(edit.code) + '"][data-field="' + edit.field + '"]'
    : 'tr[data-model-code="' + CSS.escape(edit.code) + '"] input.price-override';
  const input = document.querySelector(selector);
  if (!input) return;
  input.focus({preventScroll: true});
  if (edit.amount) {
    amountEdits.set(input, edit.amount);
    renderAmountEdit(input, edit.amount, edit.value);
  } else {
    input.value = edit.value;
  }
  if (edit.start !== null) input.setSelectionRange(edit.start, edit.end);
}

function installAdminLanguageToggle() {
  document.querySelectorAll('.admin-language-toggle').forEach(host => {
    host.addEventListener('mousedown', event => {
      if (event.target.closest('button')) event.preventDefault();
    });
    host.addEventListener('click', event => {
      const button = event.target.closest('button[data-lang]');
      if (button) setAdminLanguage(button.dataset.lang);
    });
  });
  applyStaticTranslations();
}

installAdminLanguageToggle();
init().catch(error => { console.error(error); toast('dynamic.loadError'); });
