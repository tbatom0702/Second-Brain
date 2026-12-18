"""统一处理兼容接口、连接边界、密钥、流式响应和调用计量。"""
import json
import re
from ipaddress import IPv4Address, IPv4Network
from uuid import uuid4

import httpx
import win32crypt
from fastapi import HTTPException

LAN_PROVIDER = "qwen3-8-27b"
ENDPOINTS = {
    LAN_PROVIDER: "http://10.10.60.20:8877/v1/chat/completions",
    "OpenAI": "https://api.openai.com/v1/chat/completions",
    "DeepSeek": "https://api.deepseek.com/chat/completions",
    "通义千问（北京）": "https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions",
}

COMPAT = "局域网兼容接口"
LOCAL = (LAN_PROVIDER,COMPAT)
def access(task):
    if task not in ("sorting","vision","discovery"):
        raise ValueError("未知任务")
    return f"""JOIN ai_task_grants g ON n.id=g.note_id AND g.task='{task}'
               JOIN ai_models m ON m.id=g.model_id"""
NETWORKS = tuple(IPv4Network(net) for net in ("10.0.0.0/8","172.16.0.0/12","192.168.0.0/16"))


def normalize(url):
    match=re.fullmatch(r"(https?)://([0-9.]+):([0-9]{1,5})/v1/?",url or "")
    if match:
        scheme,host,port=match.groups()
        try:
            ip=IPv4Address(host)
            local=host=="127.0.0.1" and int(port) not in (4173,55432)
            if (local or any(ip in net for net in NETWORKS)) and 1<=int(port)<=65535:
                return f"{scheme}://{ip}:{int(port)}/v1"
        except ValueError:
            pass
    raise HTTPException(422,"请填写局域网 IPv4 地址、端口和 /v1 路径，不允许域名、凭据或查询参数")


def endpoint(m):
    if m["provider"]==COMPAT:
        return normalize(m["endpoint"])+"/chat/completions"
    return ENDPOINTS[m["provider"]]


def record(**fields):
    return dict(type="object",properties=fields,required=list(fields),additionalProperties=False)


KINDS=["回答","相似观点","互补观点","潜在矛盾"]
EVIDENCE=record(i=dict(type="integer"),quote=dict(type="string"))
FINDING=record(kind=dict(type="string",enum=KINDS),claim=dict(type="string"),
               evidence=dict(type="array",items=EVIDENCE,minItems=1,maxItems=4))
FORMAT=dict(type="json_schema",json_schema=dict(name="discovery",strict=True,
    schema=record(findings=dict(type="array",items=FINDING,maxItems=5))))
TEXT=dict(type="string")
SORT_FORMAT=dict(type="json_schema",json_schema=dict(name="knowledge_card",strict=True,
    schema=record(title=TEXT,folder=TEXT,tags=dict(type="array",items=TEXT,minItems=1,maxItems=6),
                  level=dict(type="integer",enum=[1,2,3]),body=TEXT,source_line=dict(type="integer"),reason=TEXT)))


def packet(**values):
    return json.dumps(values,ensure_ascii=False)+"\n"


def generate(connect,m,messages,kind):
    ident=uuid4()
    provider=m["provider"]
    with connect() as db:
        db.execute("""INSERT INTO ai_usage(id,provider,model,currency,kind,status,model_id)
                    VALUES (%s,%s,%s,%s,%s,'pending',%s)""",(ident,provider,m["model"],m["currency"],kind,m["id"]))
    status="interrupted"
    incoming=outgoing=cost=None
    error="响应中断，请检查模型及网络"
    try:
        try:
            headers={}
            if m['secret']:
                key=win32crypt.CryptUnprotectData(m["secret"],provider.encode(),None,None,1)[1].decode()
                headers["Authorization"]="Bearer "+key
        except Exception:
            raise ValueError("密钥不可用")
        body=dict(model=m["model"],messages=messages,stream=True,stream_options={"include_usage":True})
        if m["structured"] and (kind=="discovery" or kind.startswith("sorting:")):
            body.update(response_format=FORMAT if kind=="discovery" else SORT_FORMAT,temperature=0)
            if provider==LAN_PROVIDER:
                body["chat_template_kwargs"]={"enable_thinking":False}
        if provider==COMPAT:
            body.pop("stream_options",None)
        if provider=="OpenAI":
            body["store"]=False
        received=False
        with httpx.stream("POST",endpoint(m),headers=headers,
                          json=body,timeout=90,follow_redirects=False,trust_env=False) as response:
            if response.status_code!=200:
                error=f"供应商返回 HTTP {response.status_code}，请检查密钥、模型权限或余额"
                raise ValueError()
            for line in response.iter_lines():
                if not line.startswith("data:"): continue
                raw=line[5:].strip()
                if raw=="[DONE]":
                    if received: status="ok"
                    break
                chunk=json.loads(raw)
                if chunk.get("error"): raise ValueError()
                usage=chunk.get("usage") or {}
                if isinstance(usage.get("prompt_tokens"),int) and isinstance(usage.get("completion_tokens"),int):
                    incoming,outgoing=usage["prompt_tokens"],usage["completion_tokens"]
                    if m["input_rate"] is not None and m["output_rate"] is not None:
                        cost=(incoming*m["input_rate"]+outgoing*m["output_rate"])/1000000
                for choice in chunk.get("choices",[]):
                    if choice.get("finish_reason") in ("length","content_filter"):
                        error="输出被截断或过滤，请缩短输入再试"
                        raise ValueError()
                    text=choice.get("delta",{}).get("content")
                    if text:
                        received=True
                        yield packet(text=text)
    except Exception:
        status="failed"
    finally:
        with connect() as db:
            db.execute("UPDATE ai_usage SET status=%s,tokens_in=%s,tokens_out=%s,cost=%s WHERE id=%s",
                       (status,incoming,outgoing,cost,ident))
    if status=="ok":
        yield packet(done=True,input=incoming,output=outgoing,cost=str(cost) if cost is not None else None,currency=m["currency"])
    else:
        yield packet(error=error)


def transcribe(key,file,raw):
    # 转写沿用独立授权和密钥，不读取对话模型的配置。
    response=httpx.post("https://api.openai.com/v1/audio/transcriptions",
        headers={"Authorization":"Bearer "+key},data={"model":"gpt-transcribe"},
        files={"file":(file["name"],raw,file["type"])},timeout=120,trust_env=False,follow_redirects=False)
    response.raise_for_status()
    return response.json()["text"].strip()
