"""Isolated real gateway smoke, two synthetic requests, without changing the live service."""
import hashlib
import json
import subprocess
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / ".local-test/assistant-release"
ARCHIVE = ROOT / ".local-test/ai-gateway/khaneyar-ai-gateway.tgz"
SSH = ["-i", str(Path.home() / ".ssh/id_ed25519"), "-o", "BatchMode=yes",
       "-o", "StrictHostKeyChecking=yes", "-o", "ConnectTimeout=15"]
HOST = "root@193.138.77.239"
remote_archive = "/var/tmp/ky026-0240-gateway-" + hashlib.sha256(ARCHIVE.read_bytes()).hexdigest()[:16] + ".tgz"
subprocess.run(["scp", *SSH, str(ARCHIVE), HOST + ":" + remote_archive], check=True, timeout=90)
code = r'''
import datetime, hashlib, importlib.util, json, pathlib, subprocess, tarfile, tempfile, time, urllib.request
archive=pathlib.Path(ARCHIVE_PATH)
assert hashlib.sha256(archive.read_bytes()).hexdigest()==ARCHIVE_SHA
stage=pathlib.Path(tempfile.mkdtemp(prefix='ky026-gateway-smoke-'))
stage.chmod(0o700)
with tarfile.open(archive) as bundle:
    for member in bundle:
        assert member.isfile() and not member.issym() and '..' not in pathlib.PurePosixPath(member.name).parts
        assert member.name.startswith('backend/')
    bundle.extractall(stage,filter='data')
spec=importlib.util.spec_from_file_location('candidate_gateway_installer',stage/'backend/ai_gateway/install.py')
installer=importlib.util.module_from_spec(spec);spec.loader.exec_module(installer)
config,env=installer.upgrade_settings(pathlib.Path('/opt/khaneyar-ai-gateway/backend/ai_gateway'))
current=subprocess.check_output(['docker','inspect','--format','{{.Image}}','khaneyar-ai-gateway-gateway-1'],text=True).strip()
old=pathlib.Path('/opt/khaneyar-ai-gateway/backend/ai_gateway/requirements.txt').read_bytes()
assert old.replace(b'\r\n',b'\n')==(stage/'backend/ai_gateway/requirements.txt').read_bytes().replace(b'\r\n',b'\n')
dockerfile='FROM '+current+'\nUSER root\nCOPY app /app/app\nCOPY ai_gateway/__init__.py ai_gateway/app.py ai_gateway/check.py /app/ai_gateway/\nUSER gateway\n'
(stage/'Dockerfile').write_text(dockerfile)
image='khaneyar-ai-gateway:ky026-0240-smoke-'+ARCHIVE_SHA[:12]
with (stage/'build.log').open('wb') as log:
    subprocess.run(['docker','build','--pull=false','--network=none','-t',image,'-f',str(stage/'Dockerfile'),str(stage/'backend')],stdout=log,stderr=log,check=True,timeout=300)
installer.verify_image_imports(image)
name='khaneyar-ky026-0240-smoke-'+ARCHIVE_SHA[:12]+'-'+str(time.time_ns())
assert subprocess.run(['docker','container','inspect',name],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL).returncode!=0
envpath='/opt/khaneyar-ai-gateway/backend/ai_gateway/.env'
expected_env=hashlib.sha256(pathlib.Path(envpath).read_bytes()).hexdigest()
cid=subprocess.check_output(['docker','run','-d','--name',name,'--env-file',envpath,'--read-only','--tmpfs','/tmp:size=16m,mode=1777','--cap-drop=ALL','--security-opt=no-new-privileges:true','--memory=256m','--cpus=1','-p','127.0.0.1:5811:8000',image],text=True).strip()
result={'passed':False,'synthetic_data_only':True,'production_gateway_unchanged':False,'model_requests':0,'checks':[],'archive_sha256':ARCHIVE_SHA,'stage':str(stage),'model':config['model']}
def request(path,body=None):
    data=None if body is None else json.dumps(body,ensure_ascii=False).encode()
    req=urllib.request.Request('http://127.0.0.1:5811/v1/assistant/'+path,data=data,headers={'Authorization':'Bearer '+config['token'],'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=35) as response:
        payload=json.load(response)
        usage={k:v for k,v in response.headers.items() if k.lower().startswith('x-ai-')}
        return payload,usage
try:
    for attempt in range(20):
        try:
            capabilities,_=request('capabilities');break
        except OSError:
            if attempt==19: raise
            time.sleep(1)
    assert capabilities['catalog_version']==1 and capabilities['protocol_version']==2
    result['checks'].append('authenticated protocol2/catalog1 capabilities')
    result['model_requests']+=1
    plan,usage=request('plan',{'text':'برنج تو انبار داریم؟','reference_date':'2026-12-07','capabilities':[{'id':'inventory','description':'موجودی مواد خانه، چه داریم، مقدار و واحد','operation':'read'}],'tools':[],'catalog_revision':'synthetic-smoke'})
    result['plan']={'result':plan,'usage':usage}
    assert plan['sections']==['inventory'] and not plan.get('proposals') and not plan.get('questions')
    result['plan']={'sections':plan['sections'],'usage':usage}
    result['checks'].append('real model selected only the allowed inventory reader')
    result['model_requests']+=1
    report,usage=request('report',{'text':'برنج تو انبار داریم؟','context_json':json.dumps({'facts':[{'id':'stock-0','kind':'stock','title':'برنج','status':'available','conflicts_with_request':False,'rows':[{'title':'برنج','quantity':'2','unit':'kg'}],'section':'inventory'}],'actions':[],'sections':[{'section':'inventory','status':'ok','reference_date':'2026-12-07'}]},ensure_ascii=False)})
    result['report']={'result':report,'usage':usage}
    assert report['finding_ids']==['stock-0'] and not report.get('options') and not report.get('questions')
    result['checks'].append('real model used only the supplied synthetic fact ID')
    assert subprocess.check_output(['docker','inspect','--format','{{.Image}}','khaneyar-ai-gateway-gateway-1'],text=True).strip()==current
    assert hashlib.sha256(pathlib.Path(envpath).read_bytes()).hexdigest()==expected_env
    result['production_gateway_unchanged']=True;result['passed']=True
except Exception as exc:
    result['failure_type']=type(exc).__name__
finally:
    result['production_gateway_unchanged']=(subprocess.check_output(['docker','inspect','--format','{{.Image}}','khaneyar-ai-gateway-gateway-1'],text=True).strip()==current and hashlib.sha256(pathlib.Path(envpath).read_bytes()).hexdigest()==expected_env)
    assert subprocess.check_output(['docker','inspect','--format','{{.Id}}',name],text=True).strip()==cid
    subprocess.run(['docker','stop','--time','5',name],check=True,stdout=subprocess.DEVNULL)
    result['owned_smoke_container_stopped']=True
    result['verified_at']=datetime.datetime.now(datetime.timezone.utc).isoformat()
    (stage/'result.json').write_text(json.dumps(result,indent=2))
print('KY026_GATEWAY_RESULT='+json.dumps(result))
'''
code = code.replace("ARCHIVE_PATH", repr(remote_archive)).replace("ARCHIVE_SHA", repr(hashlib.sha256(ARCHIVE.read_bytes()).hexdigest()))
response = subprocess.run(["ssh", *SSH, HOST, "python3 -"], input=code.encode(), capture_output=True, timeout=420)
text = response.stdout.decode(errors="replace")
OUT.mkdir(parents=True, exist_ok=True)
stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
(OUT / ("gateway-smoke-" + stamp + ".log")).write_text(text + response.stderr.decode(errors="replace"), encoding="utf-8")
lines = [line for line in text.splitlines() if line.startswith("KY026_GATEWAY_RESULT=")]
if response.returncode or len(lines) != 1:
    raise SystemExit("Isolated gateway smoke did not complete; see retained local log.")
result = json.loads(lines[0].split("=", 1)[1])
(OUT / ("gateway-smoke-" + stamp + ".json")).write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
(OUT / "gateway-smoke-latest.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
print(json.dumps(result, indent=2))
raise SystemExit(0 if result["passed"] else 1)
