import { useState, useEffect, useRef } from "react";
import { Mic, Upload, RefreshCw } from "lucide-react";
import { load, type Library, type Entry } from "./data";
import "./voice.css";
type Item = {
  note_id: string;
  origin: string;
  title: string;
  raw_name: string;
  raw_digest: string;
  file?: { digest: string; type: string };
  state: string;
  error: string;
  engine: string;
  transcript: string;
  received: string;
  privacy: number;
};
type Data = {
  bound: boolean;
  ready: boolean;
  auto_asr: boolean;
  status: string;
  synced: string;
  items: Item[];
};
async function api(path = "", body?: object) {
  const file = body instanceof FormData;
  const r = await fetch("/api/voice" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "X-Brain": "1",
      ...(file ? {} : { "Content-Type": "application/json" }),
    },
    body: file ? body : JSON.stringify(body),
  });
  const v = await r.json();
  if (!r.ok)
    throw Error(
      typeof v.detail === "string" ? v.detail : "请求失败，请检查输入",
    );
  return v;
}
function Player({ file }: { file: NonNullable<Item["file"]> }) {
  const [url, set] = useState("");
  useEffect(() => {
    let live = true,
      u = "";
    fetch("/api/files/" + file.digest)
      .then((r) => r.blob())
      .then((b) => {
        if (live) {
          u = URL.createObjectURL(new Blob([b], { type: file.type }));
          set(u);
        }
      })
      .catch(() => {});
    return () => {
      live = false;
      URL.revokeObjectURL(u);
    };
  }, [file.digest]);
  return url ? <audio controls src={url} /> : null;
}
export default function Voice({
  commit,
  read,
}: {
  commit: (d: Library) => void;
  read: (e: Entry) => void;
}) {
  const [data, set] = useState<Data>(),
    [tab, page] = useState("收件箱"),
    [error, warn] = useState(""),
    [busy, lock] = useState(false),
    [qr, show] = useState<{ id: string; image: string }>(),
    [state, status] = useState(""),
    [pin, code] = useState(""),
    [expanded, expand] = useState(""),
    [q, search] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const revision = useRef(-1);
  const mounted = useRef(false);
  async function refresh() {
    const info = await api();
    if (!mounted.current) return;
    set(info);
    if (info.revision > revision.current) {
      const library = await load();
      if (mounted.current && library.revision > revision.current) {
        revision.current = library.revision;
        commit(library);
      }
    }
  }
  async function act(fn: () => Promise<void>) {
    lock(true);
    warn("");
    try {
      await fn();
      await refresh();
    } catch (e) {
      warn((e as Error).message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    mounted.current = true;
    refresh().catch(() => warn("读取失败"));
    const t = setInterval(() => refresh().catch(() => {}), 6000);
    return () => {
      mounted.current = false;
      clearInterval(t);
    };
  }, []);
  useEffect(() => {
    if (!qr || state === "pin") return;
    let live = true;
    const t = setTimeout(async () => {
      try {
        const r = await api("/scan", { id: qr.id, pin });
        if (!live) return;
        code("");
        if (r.status === "confirmed") {
          show(undefined);
          await refresh();
          return;
        }
        if (r.status.includes("need_verifycode")) {
          status("pin");
          return;
        }
        if (
          ["expired", "verify_code_blocked", "binded_redirect"].includes(
            r.status,
          )
        )
          throw Error("二维码已失效或账号已绑定，请重新连接");
        status(r.status === "scaned" ? "已扫码，请在手机确认" : "等待扫码");
        show({ ...qr });
      } catch (e) {
        if (live) {
          show(undefined);
          warn((e as Error).message);
        }
      }
    }, 1200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [qr, state]);
  const items =
    data?.items.filter(
      (x) => x.title.includes(q) || x.transcript.includes(q),
    ) || [];
  return (
    <fieldset disabled={busy} className="voice manager">
      <div className="aiTabs">
        {["收件箱", "连接微信", "转写设置"].map((t) => (
          <button
            key={t}
            className={t === tab ? "active" : ""}
            onClick={() => {
              page(t);
              warn("");
            }}
          >
            {t}
          </button>
        ))}
        <span className="spacer" />
        <button title="刷新" onClick={() => act(refresh)}>
          <RefreshCw />
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <small>
            微信 · {data.status}　
            {data.synced &&
              "最近同步 " + new Date(data.synced).toLocaleString()}
          </small>
          {tab === "收件箱" ? (
            <>
              <div className="aiRow">
                <input
                  className="filter"
                  placeholder="搜索标题或转写原文"
                  value={q}
                  onChange={(e) => search(e.target.value)}
                />
                <button
                  className="primary"
                  onClick={() => input.current?.click()}
                >
                  <Upload />
                  导入音频
                </button>
              </div>
              <input
                hidden
                ref={input}
                type="file"
                accept=".wav,.mp3,.m4a,.webm,.ogg,.silk,.amr"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = "";
                  if (f)
                    act(async () => {
                      const b = new FormData();
                      b.append("file", f);
                      const v = await api("/upload", b);
                      commit(await load());
                      expand(v.id);
                    });
                }}
              />
              {!items.length && (
                <div className="voiceEmpty">
                  <Mic />
                  <h3>{q ? "没有匹配记录" : "从第一条语音开始"}</h3>
                  <p>
                    连接微信后，给机器人发送语音或文字。
                    <br />
                    也可以导入本机录音，单个文件最多 24 MB。
                  </p>
                  <button className="accent" onClick={() => page("连接微信")}>
                    查看微信连接
                  </button>
                </div>
              )}
              {items.map((x) => (
                <div key={x.note_id} className="voiceCard">
                  <button
                    className="voiceTitle"
                    onClick={() =>
                      expand(expanded === x.note_id ? "" : x.note_id)
                    }
                  >
                    <strong>{x.title}</strong>
                    <small>
                      {x.engine ||
                        (
                          {
                            waiting: "待转写",
                            working: "转写中",
                            queued: "排队中",
                            manual: "排队中",
                            failed: "失败",
                          } as Record<string, string>
                        )[x.state]}
                    </small>
                  </button>
                  <small>
                    {x.origin} · {new Date(x.received).toLocaleString()} · P
                    {x.privacy}
                  </small>
                  {expanded === x.note_id && (
                    <>
                      {x.file && <Player file={x.file} />}
                      {x.transcript && (
                        <>
                          <small>初始文本</small>
                          <p>{x.transcript}</p>
                        </>
                      )}
                      {x.error && <p>{x.error}</p>}
                      <div className="aiRow">
                        {x.raw_digest && (
                          <a
                            href={"/api/files/" + x.raw_digest}
                            download={x.raw_name}
                          >
                            下载原音
                          </a>
                        )}
                        {["waiting", "failed"].includes(x.state) &&
                          x.privacy < 2 && (
                            <button
                              onClick={() => {
                                if (!data.ready) {
                                  page("转写设置");
                                  return;
                                }
                                if (
                                  confirm(
                                    "将这条音频发送到 OpenAI 转写，可能计费，确认发送？",
                                  )
                                )
                                  act(async () => {
                                    await api("/" + x.note_id + "/retry", {});
                                  });
                              }}
                            >
                              {data.ready ? "云端转写" : "配置转写"}
                            </button>
                          )}
                        <button
                          className="accent"
                          onClick={() =>
                            act(async () => {
                              const d = await load();
                              commit(d);
                              const n = d.entries.find(
                                (n) => n.id === x.note_id,
                              );
                              if (n) read(n);
                            })
                          }
                        >
                          查看笔记与校对
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </>
          ) : tab === "连接微信" ? (
            <>
              <p>
                使用本人微信扫码绑定，接收发给机器人的语音和文字。原件存入本机，默认
                L0、P1。请勿与其他应用共用同一个机器人。
              </p>
              {data.bound && (
                <button
                  onClick={() =>
                    confirm("停止同步并删除本机绑定凭据？已入库资料保留。") &&
                    act(async () => {
                      await api("/disconnect", {});
                      show(undefined);
                    })
                  }
                >
                  断开连接
                </button>
              )}
              {!data.bound && !qr && (
                <button
                  className="primary"
                  onClick={() =>
                    act(async () => {
                      code("");
                      status("等待扫码");
                      show(await api("/qr", {}));
                    })
                  }
                >
                  获取绑定二维码
                </button>
              )}
              {qr && (
                <div className="voiceEmpty">
                  <img width="220" src={qr.image} alt="微信绑定二维码" />
                  {state === "pin" ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        status("验证中");
                      }}
                    >
                      <input
                        aria-label="手机验证码"
                        required
                        pattern="[0-9]{1,10}"
                        placeholder="输入微信显示的数字"
                        value={pin}
                        onChange={(e) => code(e.target.value)}
                      />
                      <button>验证</button>
                    </form>
                  ) : (
                    <p>{state}</p>
                  )}
                </div>
              )}
            </>
          ) : (
            <>
              <p>
                优先使用微信随消息提供的文本。缺少文本时保留原音，支持手动填写或通过
                OpenAI 的 gpt-transcribe 转写。局域网 Qwen
                可在编辑器中推荐标题、标签与分类。
              </p>
              <form
                key={String(data.ready) + String(data.auto_asr)}
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = e.currentTarget;
                  const fd = new FormData(form);
                  const auto = fd.has("auto");
                  if (
                    auto &&
                    !confirm(
                      "之后收到的未附文字微信语音将自动发送到 OpenAI，可能产生费用，确认开启？",
                    )
                  )
                    return;
                  act(async () => {
                    await api("/settings", { key: fd.get("key"), auto });
                    form.reset();
                    warn("转写设置已保存");
                  });
                }}
              >
                <input
                  type="password"
                  name="key"
                  autoComplete="off"
                  placeholder={
                    data.ready ? "已加密保存，留空不更改" : "OpenAI API 密钥"
                  }
                />
                <label>
                  <input
                    type="checkbox"
                    name="auto"
                    defaultChecked={data.auto_asr}
                  />
                  自动发送新收到的无文字微信语音至 OpenAI
                </label>
                <small>
                  仅处理 P0、P1。开启后请勿发送敏感语音。AMR 和无法解码的 SILK
                  仅保留原件。调用按供应商账单结算。
                </small>
                <div className="aiRow">
                  {data.ready && (
                    <button
                      type="button"
                      onClick={() =>
                        confirm("移除转写密钥并关闭自动发送？") &&
                        act(async () => {
                          await api("/settings", { remove: true });
                        })
                      }
                    >
                      删除密钥
                    </button>
                  )}
                  <button className="primary">保存设置</button>
                </div>
              </form>
            </>
          )}
        </>
      )}
    </fieldset>
  );
}
