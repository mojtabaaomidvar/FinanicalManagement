"""Use the existing Node HTTPS transport for exact GitHub release uploads/downloads."""
import base64
import importlib.util
import json
from pathlib import Path
import re
import subprocess

root = Path.cwd()
spec = importlib.util.spec_from_file_location("sms_auto_node_publisher", root / "scripts/publish-sms-auto-release.py")
release = importlib.util.module_from_spec(spec); spec.loader.exec_module(release)
program = r'''
try {
 let raw='';for await(const chunk of process.stdin)raw+=chunk;
 const input=JSON.parse(raw);
 const headers={Accept:input.binary?'application/octet-stream':'application/vnd.github+json','User-Agent':'KhanehYarRelease/1.0','X-GitHub-Api-Version':'2022-11-28'};
 if(input.authorization)headers.Authorization=input.authorization;
 if(input.contentType)headers['Content-Type']=input.contentType;
 let url=input.url,method=input.method,body=input.body?Buffer.from(input.body,'base64'):undefined;
 for(let turn=0;turn<8;turn++){
  const response=await fetch(url,{method,headers,body,redirect:'manual',signal:AbortSignal.timeout(180000)});
  if([301,302,303,307,308].includes(response.status)){
   const next=new URL(response.headers.get('location'),url);
   if(next.protocol!=='https:')throw new Error('Non-HTTPS redirect refused');
   if(next.origin!==new URL(url).origin)delete headers.Authorization;
   if(response.status===303){method='GET';body=undefined;}
   url=next.href;continue;
  }
  const value=Buffer.from(await response.arrayBuffer());
  process.stdout.write(JSON.stringify({status:response.status,body:value.toString('base64')}));break;
 }
} catch(error) { process.stdout.write(JSON.stringify({transportError:error.name,code:error.cause?.code??error.code??null})); process.exitCode=2; }
'''


def request(self, method, url, *, payload=None, file=None, public=False, binary=False):
    body = None; content_type = None
    if payload is not None: body = json.dumps(payload).encode(); content_type = "application/json"
    if file is not None: body = file.read_bytes(); content_type = "application/octet-stream"
    match = re.search(r'Authorization: Bearer ([^"\r\n]+)', self.config.decode())
    if not public and not match: raise ValueError("Existing GitHub authentication unavailable")
    data = {"method": method, "url": url, "authorization": None if public else "Bearer " + match.group(1),
            "body": base64.b64encode(body).decode() if body is not None else None,
            "contentType": content_type, "binary": binary}
    result = subprocess.run(["node", "--input-type=module", "-e", program], input=json.dumps(data).encode(),
                            capture_output=True, timeout=190, cwd=root)
    if result.returncode:
        details = json.loads(result.stdout) if result.stdout else {}
        raise RuntimeError("Node HTTPS transfer failed: " + str(details.get("transportError")) + "/" + str(details.get("code")) + "; credentials withheld")
    value = json.loads(result.stdout); content = base64.b64decode(value["body"])
    return value["status"], content if binary else json.loads(content)


release.publisher.common.GitHub.request = request
if __name__ == "__main__": release.publisher.main()
