from pathlib import Path
import json
from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from fastapi import HTTPException, Query
from app.storage import GitHubJsonRepository, StorageError
ROOT=Path(__file__).parent
CAT=json.loads((ROOT/'data/catalog.json').read_text(encoding='utf-8')); RULES=json.loads((ROOT/'data/rules.json').read_text(encoding='utf-8'))
OPTIONS={o['code']:o for o in CAT['options']}
class Discounts(BaseModel): boatPct:float=Field(default=0,ge=0,le=100); accessoriesPct:float=Field(default=0,ge=0,le=100)
class EvaluateRequest(BaseModel): modelCode:str='BS120OB'; selectedOptions:list[str]=[]; discounts:Discounts=Discounts()
app=FastAPI(title='ITB Configuration Engine - Novamarine',version='0.2.0'); app.mount('/static',StaticFiles(directory=ROOT/'static'),name='static')
@app.get('/')
def index(): return FileResponse(ROOT/'static/index.html')
@app.get('/health')
def health(): return {'status':'ok'}
@app.get('/api/v1/models/{model_code}')
def model(model_code:str): return CAT if model_code==CAT['model']['code'] else {'error':'MODEL_NOT_FOUND'}
@app.post('/api/v1/configurations/evaluate')
def evaluate(req:EvaluateRequest):
 selected=list(dict.fromkeys(c for c in req.selectedOptions if c in OPTIONS)); ss=set(selected); disabled={}; violations=[]; applied=[]
 for r in RULES:
  t=r['type']
  if t in ('EXACTLY_ONE','AT_MOST_ONE'):
   hits=[c for c in r['members'] if c in ss]
   if t=='EXACTLY_ONE' and len(hits)!=1: violations.append({'ruleId':r['id'],'scopeGroup':r.get('scopeGroup'),'message':r['message']})
   elif len(hits)>1: violations.append({'ruleId':r['id'],'scopeGroup':r.get('scopeGroup'),'message':r['message']})
   if hits:
    applied.append(r['id'])
    for c in r['members']:
     if c not in hits: disabled[c]=r['message']
  elif t=='AVAILABLE_IF':
   ok=any(c in ss for c in r['selectedAny'])
   if not ok: disabled[r['member']]=r['message']
   if r['member'] in ss and not ok: violations.append({'ruleId':r['id'],'scopeGroup':r.get('scopeGroup'),'message':r['message']})
   if r['member'] in ss: applied.append(r['id'])
  elif t=='MUTUALLY_EXCLUSIVE_GROUPS':
   active=[g for g in r['groups'] if any(OPTIONS[c]['group']==g for c in ss)]
   if len(active)>1: violations.append({'ruleId':r['id'],'scopeGroups':r.get('scopeGroups'),'message':r['message']})
   if active:
    applied.append(r['id']); other=[g for g in r['groups'] if g not in active]
    for c,o in OPTIONS.items():
     if o['group'] in other: disabled[c]=r['message']
 engine_codes={c for c,o in OPTIONS.items() if o['group']=='ENGINES'}; base=CAT['model'].get('basePrice',0); engine=sum(OPTIONS[c]['price'] for c in ss&engine_codes)
 accessories=sum(OPTIONS[c]['price'] for c in ss-engine_codes if OPTIONS[c].get('discountable',True)); fixed=sum(OPTIONS[c]['price'] for c in ss-engine_codes if not OPTIONS[c].get('discountable',True))
 bd=round(base*req.discounts.boatPct/100,2); ad=round((engine+accessories)*req.discounts.accessoriesPct/100,2); total=round(base+engine+accessories+fixed-bd-ad,2)
 states=[{**o,'selected':c in ss,'available':c not in disabled,'disabledReason':disabled.get(c)} for c,o in OPTIONS.items()]
 return {'valid':not violations,'modelCode':req.modelCode,'catalogVersion':CAT['model']['catalogVersion'],'selectedOptions':selected,'options':states,'violations':violations,'appliedRules':applied,'pricing':{'boatSubtotal':base,'engineSubtotal':engine,'accessoriesSubtotal':accessories+fixed,'discountTotal':bd+ad,'netTotal':total,'currency':'EUR'}}


class CustomerData(BaseModel):
    firstName: str = Field(min_length=1, max_length=80)
    lastName: str = Field(min_length=1, max_length=80)
    company: str = Field(default="", max_length=120)

class SavedConfigurationRequest(BaseModel):
    configurationName: str = Field(min_length=1, max_length=120)
    customer: CustomerData
    modelCode: str = "BS120OB"
    catalogVersion: str = "POC-2"
    selectedOptions: list[str] = []
    discounts: Discounts = Discounts()
    pricingSnapshot: dict = {}


def configuration_repository():
    try:
        return GitHubJsonRepository()
    except StorageError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

@app.post('/api/v1/saved-configurations')
def create_saved_configuration(request: SavedConfigurationRequest):
    try:
        return configuration_repository().save(request.model_dump())
    except StorageError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

@app.get('/api/v1/saved-configurations')
def list_saved_configurations(query: str = Query(default='', max_length=120)):
    try:
        return {'items': configuration_repository().list(query)}
    except StorageError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

@app.get('/api/v1/saved-configurations/{code}')
def get_saved_configuration(code: str):
    try:
        return configuration_repository().get(code)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail='Configurazione non trovata')
    except StorageError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

@app.put('/api/v1/saved-configurations/{code}')
def update_saved_configuration(code: str, request: SavedConfigurationRequest):
    try:
        return configuration_repository().save(request.model_dump(), code)
    except StorageError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

@app.delete('/api/v1/saved-configurations/{code}')
def delete_saved_configuration(code: str):
    try:
        configuration_repository().delete(code)
        return {'deleted': True, 'configurationCode': code}
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail='Configurazione non trovata')
    except StorageError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

@app.post('/api/v1/documents/quote.pdf')
def generate_quote_pdf(request: SavedConfigurationRequest):
    from app.pdf.service import build_pdf
    evaluation = evaluate(EvaluateRequest(
        modelCode=request.modelCode,
        selectedOptions=request.selectedOptions,
        discounts=request.discounts,
    ))
    data = request.model_dump()
    pdf = build_pdf(data, CAT, evaluation)
    name = request.configurationName.replace(' ', '_')[:60] or 'configurazione'
    return Response(
        content=pdf,
        media_type='application/pdf',
        headers={'Content-Disposition': f'attachment; filename="{name}.pdf"'},
    )

@app.get('/api/v1/saved-configurations/{code}/quote.pdf')
def generate_saved_quote_pdf(code: str):
    from app.pdf.service import build_pdf
    try:
        data = configuration_repository().get(code)
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail='Configurazione non trovata')
    evaluation = evaluate(EvaluateRequest(
        modelCode=data.get('modelCode', 'BS120OB'),
        selectedOptions=data.get('selectedOptions', []),
        discounts=Discounts(**data.get('discounts', {})),
    ))
    pdf = build_pdf(data, CAT, evaluation)
    return Response(
        content=pdf,
        media_type='application/pdf',
        headers={'Content-Disposition': f'attachment; filename="{code}.pdf"'},
    )
# AI assistant proxy
import os
import httpx
from fastapi import Request

@app.post('/assistant/chat')
async def assistant_chat(request: Request):
    if os.getenv('ITB_ASSISTANT_ENABLED', 'false') != 'true':
        return Response(
            content='{"code":"ASSISTANT_DISABLED"}',
            status_code=503,
            media_type='application/json',
        )

    if request.headers.get('content-type', '').split(';')[0].strip().lower() != 'application/json':
        raise HTTPException(status_code=415)

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > 32768:
            raise HTTPException(status_code=413)
        body.extend(chunk)

    try:
        async with httpx.AsyncClient(
            timeout=112.0,
            follow_redirects=False,
            trust_env=False,
        ) as client:
            upstream = await client.post(
                'http://127.0.0.1:8001/assistant/chat',
                content=bytes(body),
                headers={
                    'Content-Type': 'application/json',
                    'Origin': 'http://127.0.0.1:8000',
                },
            )

        return Response(
            content=upstream.content,
            status_code=upstream.status_code,
            media_type='application/json',
            headers={'Cache-Control': 'no-store'},
        )
    except httpx.RequestError:
        return Response(
            content='{"code":"ASSISTANT_UNAVAILABLE"}',
            status_code=503,
            media_type='application/json',
        )
