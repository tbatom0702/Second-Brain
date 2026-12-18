import { useState, useEffect, useRef } from "react";
import { ArrowUp, Square, Plus, ShieldCheck, Check } from "lucide-react";
import type { Entry } from "./data";
import Markdown from "react-markdown";

type Model = {
  zone: string;
  health: string | null;
  checked: string | null;
  endpoint: string | null;
  vision: boolean;
  structured: boolean;
  version: string;
  tested: boolean;
  id: string;
  provider: string;
  model: string;
  enabled: boolean;
  currency: string;
  input_rate: number | null;
  output_rate: number | null;
};
type Usage = Model & {
  calls: number;
  unpriced: number;
  incomplete: number;
  tokens_in: number | null;
  tokens_out: number | null;
  cost: number | null;
};
type Config = {
  zones: Record<string, boolean>;
  routes: Record<
    string,
    { main?: string; standby?: string; target: string | null; notes: string[] }
  >;
  active: string | null;
  folders: string[];
  policies: Record<string, string>;
  overrides: Record<string, string>;
  providers: Record<string, string>;
  allowed: string[];
  grants: Record<string, string | null>;
  models: Model[];
  usage: Usage[];
};
type Ref = { id: string; title: string; line: number; text: string };
export type Plan = {
  messages: { content: string }[];
  signature: string;
  provider: string;
  model: string;
  refs: Ref[];
};
type Turn = { q: string; a: string; refs: Ref[]; status: string; ok?: boolean };
export async function* streamAI(payload: unknown, signal: AbortSignal) {
  const r = await request("/chat", payload, "POST", signal);
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    buffer += chunk.value;
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      const p = JSON.parse(line);
      if (p.error) throw Error(p.error);
      yield p;
    }
  }
}

export async function request(
  path: string,
  body?: unknown,
  method = body ? "POST" : "GET",
  signal?: AbortSignal,
) {
  const r = await fetch("/api/ai" + path, {
    method,
    headers: { "Content-Type": "application/json", "X-Brain": "1" },
    body: JSON.stringify(body),
    signal,
  });
  if (!r.ok) {
    const detail = (await r.json().catch(() => ({}))).detail;
    throw Error(
      typeof detail === "string" ? detail : "请求失败，请检查输入或刷新页面",
    );
  }
  return r;
}
export async function configuration(): Promise<Config> {
  return (await request("")).json();
}
export async function defaultModel(task: string) {
  const c = await configuration();
  const m = c.models.find((m) => m.id === c.routes[task].target && m.enabled);
  if (!m) throw Error("任务路由不可用，请检查授权、模型能力及连接测试");
  return m;
}
const names: Record<string, string> = {
  chat: "知识问答",
  assist: "辅助编辑",
  review: "新建复盘",
  sorting: "智能分类",
  vision: "图片理解",
  discovery: "语义检索",
};
const compatible = "局域网兼容接口";
export function Manager({
  entries,
  changed,
}: {
  entries: Entry[];
  changed: () => void;
}) {
  const [data, set] = useState<Config>(),
    [folder, chooseFolder] = useState(""),
    [tab, select] = useState("模型配置"),
    [edit, pick] = useState<Model | null>(),
    [provider, choose] = useState(""),
    [msg, say] = useState(""),
    [busy, lock] = useState(false),
    [query, filter] = useState("");
  const [task, taskSelect] = useState("chat");
  const active = data?.models.find((m) => m.id === data.active);
  useEffect(() => {
    configuration()
      .then(set)
      .catch(() => say("无法读取设置"));
  }, []);
  async function act(
    path: string,
    body: unknown,
    message: string,
    method?: string,
  ) {
    lock(true);
    say("");
    try {
      await request(path, body, method);
      set(await configuration());
      changed();
      pick(undefined);
      say(message);
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  const display = (id?: string | null) => {
    const model = data?.models.find((m) => m.id === id);
    return model ? model.zone + " · " + model.model : "暂停";
  };
  const alerts =
    data?.models.filter((m) => m.enabled && m.health && m.health !== "ok") ||
    [];
  async function change(p: {
    task: string;
    main?: string | null;
    standby?: string | null;
    inherit?: boolean;
  }) {
    lock(true);
    say("");
    try {
      const plan = await (await request("/routes/preview", p)).json();
      const lines = plan.changes.map(
        (v: {
          task: string;
          before: string;
          after: string;
          total: number;
          added: number;
          removed: number;
        }) =>
          names[v.task] +
          "　" +
          display(v.before) +
          " → " +
          display(v.after) +
          "\n可读 " +
          v.total +
          " 篇（新增 " +
          v.added +
          "，减少 " +
          v.removed +
          "）",
      );
      const target =
        p.inherit !== undefined
          ? p.task + (p.inherit ? " · 允许继承 P0、P1" : " · 仅逐篇授权")
          : p.main
            ? display(p.main)
            : "跟随默认模型";
      if (
        !confirm(
          [
            "确认变更 · " + target,
            p.standby ? "备用 · " + display(p.standby) : "",
            ...lines,
            "保留 " +
              plan.bound +
              " 个复盘任务原有绑定。资料权限变化可能改变任务范围。不会自动重发失败请求。",
          ]
            .filter(Boolean)
            .join("\n"),
        )
      )
        return;
      await act(
        "/routes/apply",
        { ...p, signature: plan.signature },
        "配置已生效",
      );
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  return (
    <div className="manager">
      <div className="aiTabs">
        {["模型配置", "任务路由", "可信区域", "外发权限", "用量与费用"].map(
          (t) => (
            <button
              key={t}
              disabled={busy}
              className={tab === t ? "on" : ""}
              onClick={() => {
                select(t);
                say("");
                pick(undefined);
              }}
            >
              {t}
            </button>
          ),
        )}
      </div>
      {alerts.map((m) => (
        <p role="alert" key={m.id}>
          {m.model} 最近一次调用异常 ·{" "}
          {new Date(m.checked!).toLocaleString("zh-CN")}
          。请测试连接或在任务路由中切换备用。
        </p>
      ))}
      {msg && <p role="status">{msg}</p>}
      {data && tab === "任务路由" && (
        <div className="taskRoutes">
          <p>
            明确选择的对话模型和已保存的复盘任务优先。备用仅限同一区域，须确认后切换。云端分类只允许手动调用。
          </p>
          {Object.entries(names).map(([key, title]) => {
            const r = data.routes[key];
            return (
              <div key={key} className="aiRow">
                <div>
                  <strong>{title}</strong>
                  <small>
                    {display(r.target)} · {r.notes.length} 篇可读 ·{" "}
                    {r.main ? "固定" : "跟随默认"}
                  </small>
                  {r.main && !r.target && (
                    <small role="alert">
                      路由暂停，请检查模型配置并重新测试或绑定。
                    </small>
                  )}
                  {r.standby && <small>备用 · {display(r.standby)}</small>}
                </div>
                {r.standby && (
                  <button
                    disabled={busy}
                    onClick={() => void change({ task: key, main: r.standby })}
                  >
                    启用备用
                  </button>
                )}
                <button
                  aria-expanded={task === key}
                  onClick={() => taskSelect(task === key ? "" : key)}
                >
                  {task === key ? "收起" : "配置"}
                </button>
                {task === key && (
                  <RouteEditor
                    key={JSON.stringify(r)}
                    task={key}
                    data={data}
                    busy={busy}
                    change={change}
                  />
                )}
              </div>
            );
          })}
          <small>
            语音转写保持独立服务和密钥。告警来自实际调用，重新打开管理中心可查看最新状态。
          </small>
        </div>
      )}
      {data && tab === "可信区域" && (
        <>
          <p>
            按接口地址识别区域。继承仅适用于目录允许的 P0、P1
            资料，单篇禁止优先。P2 仅可手动授权默认本机或局域网模型，P3
            始终禁止。
          </p>
          {["本机", "局域网", "云端"].map((zone) => (
            <div className="aiRow" key={zone}>
              <div>
                <strong>{zone}</strong>
                <small>
                  {zone === "本机"
                    ? "127.0.0.1"
                    : zone === "局域网"
                      ? "私网 IPv4"
                      : "已配置的商业接口"}
                </small>
                {data.models
                  .filter((m) => m.zone === zone)
                  .map((m) => (
                    <small key={m.id}>
                      {m.model} · {m.endpoint || data.providers[m.provider]}
                    </small>
                  ))}
              </div>
              <select
                disabled={busy || zone === "云端"}
                aria-label={zone + "权限"}
                value={data.zones[zone] ? "auto" : "manual"}
                onChange={(e) =>
                  void change({
                    task: zone,
                    inherit: e.target.value === "auto",
                  })
                }
              >
                <option value="manual">仅手动授权</option>
                <option value="auto">允许继承</option>
              </select>
            </div>
          ))}
          <small>
            更改区域策略会同时影响当前和未来资料。接口地址不可原地修改，新增模型须测试后再绑定。
          </small>
        </>
      )}
      {data &&
        tab === "模型配置" &&
        (edit === undefined ? (
          <>
            <section className="gatewayInfo">
              <strong>
                默认本机或局域网模型 · {active?.model || "未设置"}
                {active && !active.enabled ? "（已停用）" : ""}
              </strong>
              <small>
                {active?.endpoint || data.providers[active?.provider || ""]}
              </small>
              <p>
                未单独指定的任务使用此模型。断开时停止调用，保留本机图谱。已有复盘任务、明确指定的对话模型和单篇授权不随默认模型切换。
              </p>
              <small>
                切换流程　添加并启用局域网模型 → 测试连接 → 设为默认
              </small>
            </section>
            <div className="aiRow">
              <small>每个模型单独配置，密钥由当前 Windows 用户加密保存。</small>
              <button
                className="primary"
                onClick={() => {
                  choose("OpenAI");
                  pick(null);
                  say("");
                }}
                disabled={busy}
              >
                <Plus />
                添加模型
              </button>
            </div>
            {!data.models.length && (
              <p>
                还没有配置模型。使用供应商的 API
                密钥即可开始，聊天会员订阅不等同于接口额度。
              </p>
            )}
            {data.models.map((m) => (
              <div key={m.id} className="aiRow">
                <div>
                  <strong>{m.model}</strong>
                  <small>
                    {m.zone} · {m.provider} · {m.enabled ? "已启用" : "已停用"}
                    {m.id === data.active ? " · 当前默认" : ""}
                    {m.tested ? " · 连接已验证" : ""}
                  </small>
                  {m.endpoint && <small>{m.endpoint}</small>}
                  {(m.endpoint || m.provider === "qwen3-8-27b") && (
                    <small>
                      文本{m.vision ? " · 图片理解" : ""}
                      {m.structured ? " · 结构化输出" : ""}
                    </small>
                  )}
                </div>
                {(m.endpoint || m.provider === "qwen3-8-27b") &&
                  m.id !== data.active && (
                    <button
                      disabled={busy || !m.enabled || !m.tested}
                      title="请先启用并测试连接"
                      onClick={() =>
                        void change({ task: "default", main: m.id })
                      }
                    >
                      设为默认
                    </button>
                  )}
                <button
                  disabled={busy || !m.enabled}
                  onClick={() =>
                    confirm(
                      "将向 " +
                        m.provider +
                        " 发送测试短句 Reply only OK. ，可能产生费用。继续？",
                    ) && act("/test/" + m.id, {}, m.model + " 已收到流式响应")
                  }
                >
                  {busy ? "处理中" : "测试连接"}
                </button>
                <button
                  disabled={busy}
                  onClick={() => {
                    choose(m.provider);
                    pick(m);
                    say("");
                  }}
                >
                  编辑
                </button>
                <button
                  disabled={busy}
                  onClick={() =>
                    confirm(
                      "删除此模型及本机密钥？绑定它的单篇授权将改为禁止，已有任务需重新配置。用量记录和备份会保留。",
                    ) &&
                    act("/models/" + m.id, undefined, "已删除模型", "DELETE")
                  }
                >
                  删除
                </button>
              </div>
            ))}
          </>
        ) : (
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              act(
                "/models",
                {
                  id: edit?.id,
                  provider,
                  endpoint: f.get("endpoint") || null,
                  vision: f.has("vision"),
                  structured: f.has("structured"),
                  model: String(f.get("model")).trim(),
                  key: f.get("secret") || null,
                  currency: f.get("currency"),
                  input_rate: f.get("input") || null,
                  output_rate: f.get("output") || null,
                  enabled: f.has("enabled"),
                },
                "模型配置已保存",
              );
            }}
          >
            <label>
              供应商
              <select
                value={provider}
                disabled={!!edit}
                onChange={(e) => choose(e.target.value)}
              >
                {Object.keys(data.providers).map((p) => (
                  <option key={p}>{p}</option>
                ))}
              </select>
            </label>
            <small>{data.providers[provider]}</small>
            {provider === compatible && (
              <>
                <label>
                  接口地址{" "}
                  <input
                    name="endpoint"
                    required
                    readOnly={!!edit}
                    defaultValue={edit?.endpoint || ""}
                    placeholder="http://192.168.1.20:8000/v1"
                  />
                </label>
                <small>
                  支持本机 127.0.0.1 和私网 IPv4、明确端口和 /v1。服务需支持流式
                  Chat Completions。地址或模型 ID 变化时请新增配置。HTTP
                  为明文，仅 HTTPS 可配置密钥。
                </small>
                <label>
                  <input
                    type="checkbox"
                    name="vision"
                    defaultChecked={edit?.vision}
                  />{" "}
                  支持图片理解
                </label>
                <label>
                  <input
                    type="checkbox"
                    name="structured"
                    defaultChecked={edit?.structured}
                  />{" "}
                  支持 JSON Schema 结构化输出
                </label>
                <small>连接测试只检查文本响应，请按服务实际能力勾选。</small>
              </>
            )}
            <label>
              模型 ID
              <input
                required
                name="model"
                key={provider}
                readOnly={!!edit || provider === "qwen3-8-27b"}
                defaultValue={
                  provider === "qwen3-8-27b" ? "Qwen3.8-27B" : edit?.model
                }
                placeholder="填写供应商控制台中的模型 ID"
              />
            </label>
            {provider === "qwen3-8-27b" ? (
              <small>局域网 HTTP 明文传输，不发送 API 密钥。</small>
            ) : (
              <label>
                API 密钥
                <input
                  required={!edit && provider !== compatible}
                  name="secret"
                  type="password"
                  autoComplete="new-password"
                  placeholder={edit ? "留空保留原密钥" : "只在此处填写"}
                />
              </label>
            )}
            <label>
              每百万 Token 单价
              <select name="currency" defaultValue={edit?.currency || "CNY"}>
                <option>CNY</option>
                <option>USD</option>
              </select>
            </label>
            <div className="rates">
              <label>
                输入
                <input
                  type="number"
                  name="input"
                  min="0"
                  step="any"
                  defaultValue={edit?.input_rate ?? ""}
                  placeholder="可留空"
                />
              </label>
              <label>
                输出
                <input
                  type="number"
                  name="output"
                  min="0"
                  step="any"
                  defaultValue={edit?.output_rate ?? ""}
                  placeholder="可留空"
                />
              </label>
            </div>
            <label>
              <input
                type="checkbox"
                name="enabled"
                defaultChecked={edit?.enabled}
              />
              启用此模型，允许经确认的调用
            </label>
            <div className="aiRow">
              <button
                type="button"
                disabled={busy}
                onClick={() => pick(undefined)}
              >
                取消
              </button>
              <button className="primary" disabled={busy}>
                <Check />
                保存配置
              </button>
            </div>
          </form>
        ))}
      {data && tab === "外发权限" && (
        <>
          <h3>默认本机或局域网模型 · {active?.model || "未设置"}</h3>
          <small>
            {active?.endpoint || data.providers[active?.provider || ""]} ·{" "}
            {active?.enabled ? "已启用" : "未启用"}
          </small>
          <p>
            P0、P1 按区域、目录和任务路由继承，云端须逐篇授权。P2
            仅可逐篇授权默认本机或局域网模型，P3
            始终禁止。手动授权在编辑或移动后失效，单篇禁止持续生效。
          </p>
          <h3>目录规则</h3>
          <small>
            最近一级规则适用于现有和新增资料。禁止模式会暂停单篇授权，解除后恢复。手动模式仅保留单篇授权。
          </small>
          <div className="aiRow">
            <select
              style={{ minWidth: 0, flex: 1 }}
              aria-label="权限目录"
              value={folder}
              onChange={(e) => chooseFolder(e.target.value)}
            >
              <option value="">选择目录</option>
              {data.folders.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
            </select>
            <select
              aria-label="目录策略"
              disabled={!folder || busy}
              value={data.policies[folder] || "inherit"}
              onChange={(e) =>
                act(
                  "/folder",
                  { folder, mode: e.target.value },
                  "目录权限已更新",
                )
              }
            >
              <option value="inherit">继承上级或默认</option>
              <option value="auto">默认局域网权限</option>
              <option value="manual">仅逐篇授权</option>
              <option value="block">禁止模型读取</option>
            </select>
          </div>
          <h3>单篇权限</h3>
          <input
            className="filter"
            placeholder="按标题筛选"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
          {entries
            .filter((n) => n.title.includes(query))
            .map((n) => (
              <label className="approval" key={n.id}>
                <span>
                  {n.title}
                  <small>
                    {" "}
                    · P{n.privacy ?? 1} · {n.folder || "收件箱"}
                    <br />
                    当前可读 ·{" "}
                    {data.models
                      .filter(
                        (m) =>
                          m.enabled &&
                          ((data.allowed.includes(n.id) &&
                            (!data.grants[n.id] ||
                              data.grants[n.id] === m.id)) ||
                            Object.values(data.routes).some(
                              (r) =>
                                r.target === m.id && r.notes.includes(n.id),
                            )),
                      )
                      .map((m) => m.model)
                      .join("、") || "无"}
                  </small>
                </span>
                <select
                  aria-label={n.title + " 外发权限"}
                  disabled={busy || n.privacy === 3}
                  value={
                    n.privacy === 3 ? "none" : data.overrides[n.id] || "inherit"
                  }
                  onChange={(e) =>
                    act(
                      "/permission",
                      {
                        id: n.id,
                        at: n.at,
                        allow: e.target.value !== "none",
                        inherit: e.target.value === "inherit",
                        model_id: ["all", "none", "inherit"].includes(
                          e.target.value,
                        )
                          ? null
                          : e.target.value,
                      },
                      "权限已更新",
                    )
                  }
                >
                  <option value="inherit">继承目录规则</option>
                  <option value="none">禁止外发</option>
                  {data.models
                    .filter(
                      (m) =>
                        (n.privacy ?? 1) < 2 ||
                        m.id === data.active ||
                        m.id === data.overrides[n.id],
                    )
                    .map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.provider} · {m.model}
                      </option>
                    ))}
                  {data.overrides[n.id] === "all" && (
                    <option value="all">全部启用的模型</option>
                  )}
                </select>
              </label>
            ))}
        </>
      )}
      {data && tab === "用量与费用" && (
        <>
          <p>
            累计估算含连接测试，按调用时配置的单价计算。缓存、阶梯定价及折扣以供应商账单为准。
          </p>
          {!data.usage.length && <small>尚无调用记录</small>}
          {["CNY", "USD"].map((c) => {
            const rows = data.usage.filter((u) => u.currency === c);
            return (
              rows.length > 0 && (
                <div key={c}>
                  <strong>
                    {c} 已计价合计{" "}
                    {Number(
                      rows.reduce((s, u) => s + Number(u.cost), 0).toFixed(10),
                    )}
                  </strong>
                  {rows.map((u) => (
                    <div key={u.provider + u.model} className="aiRow">
                      <div>
                        {u.provider} · {u.model}
                        <small>
                          {u.calls} 次 · 未完成 {u.incomplete} 次 · 未计价{" "}
                          {u.unpriced} 次
                        </small>
                        <small>
                          输入 {u.tokens_in ?? "未知"} · 输出{" "}
                          {u.tokens_out ?? "未知"} Token
                        </small>
                      </div>
                      <strong>{u.cost ?? "未计价"}</strong>
                    </div>
                  ))}
                </div>
              )
            );
          })}
        </>
      )}
    </div>
  );
}

export function Cloud({
  model,
  entries,
  doc,
  read,
  manage,
}: {
  model: Model;
  entries: Entry[];
  doc?: Entry;
  read: (n: Entry, l: number) => void;
  manage: () => void;
}) {
  const [scope, select] = useState(doc ? "doc" : "chat"),
    [question, write] = useState(""),
    [turns, set] = useState<Turn[]>([]),
    [plan, preview] = useState<Plan>(),
    [busy, lock] = useState(false),
    [msg, say] = useState(""),
    [carry, include] = useState(false);
  const controller = useRef<AbortController | null>(null),
    end = useRef<HTMLDivElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [turns]);
  const context = carry
    ? turns
        .filter((t) => t.ok)
        .slice(-3)
        .map((t) => "问 " + t.q + "\n答 " + t.a)
        .join("\n")
        .slice(-6000)
    : "";
  const payload = {
    id: model.id,
    scope,
    doc: doc?.id,
    question: question.trim(),
    context,
  };
  async function prepare() {
    if (busy || !question.trim()) return;
    lock(true);
    say("");
    try {
      preview(await (await request("/preview", payload)).json());
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function send() {
    if (!plan || busy) return;
    const turn: Turn = {
      q: question,
      a: "",
      refs: plan.refs,
      status: "正在连接…",
    };
    const ctrl = new AbortController();
    controller.current = ctrl;
    lock(true);
    preview(undefined);
    write("");
    if (scope !== "doc") include(false);
    function refresh() {
      set([...turns, { ...turn }]);
    }
    refresh();
    try {
      for await (const p of streamAI(
        { ...payload, signature: plan.signature },
        ctrl.signal,
      )) {
        if (p.text) {
          turn.a += p.text;
          turn.status = "生成中…";
        }
        if (p.done) {
          turn.ok = true;
          turn.status =
            (p.input == null
              ? "用量未知"
              : "输入 " + p.input + " · 输出 " + p.output) +
            " · " +
            (p.cost == null ? "未计价" : p.currency + " " + p.cost);
        }
        refresh();
      }
      if (!turn.ok) throw Error("连接中断");
    } catch (e) {
      turn.status = ctrl.signal.aborted
        ? "已停止，可能产生费用"
        : (e as Error).message;
      write(turn.q);
    } finally {
      refresh();
      lock(false);
      controller.current = null;
    }
  }
  return (
    <>
      <div className="thread">
        {!turns.length && !plan && !busy && (
          <div className="intro">
            <ShieldCheck />
            <h3>发送前核对资料</h3>
            <p>只有已授权的笔记会进入检索。每次发送前可查看完整内容。</p>
            {doc && (
              <button
                className="accent"
                onClick={() => {
                  select("doc");
                  include(true);
                }}
              >
                围绕本文连续提问
              </button>
            )}
            <button className="accent" onClick={manage}>
              管理模型和权限
            </button>
          </div>
        )}
        {turns.map((t, i) => (
          <div key={i} className="answer">
            <p className="bubble">{t.q}</p>
            <Markdown
              skipHtml
              components={{
                img: () => null,
                a: ({ children }) => <span>{children}</span>,
              }}
            >
              {t.a}
            </Markdown>
            <small>{t.status}</small>
            {t.refs.map((r, k) => {
              const n = entries.find((x) => x.id === r.id);
              return (
                n && (
                  <button
                    className="citation"
                    key={k}
                    onClick={() => read(n, r.line)}
                  >
                    [{k + 1}] {r.title} · 第 {r.line} 行
                  </button>
                )
              );
            })}
          </div>
        ))}
        <div ref={end} />
      </div>
      {plan ? (
        <div className="approvalBox">
          <strong>
            确认发送至 {plan.provider} · {plan.model}
          </strong>
          <small>共 {plan.refs.length} 段资料 · 本次调用可能计费</small>
          <pre>{plan.messages.map((m) => m.content).join("\n\n")}</pre>
          <div className="aiRow">
            <button onClick={() => preview(undefined)}>返回修改</button>
            <button className="primary" onClick={send}>
              确认发送
            </button>
          </div>
        </div>
      ) : (
        <div className="composer">
          {msg && <p role="alert">{msg}</p>}
          {doc?.file && !busy && (
            <section className="deskPrompts">
              {Object.entries({
                会议复盘:
                  "整理会议主题、主要问题、原因、决议与待确认建议。明确区分已决定和仅提出。",
                行动清单:
                  "列出行动事项、责任人、截止日期与依赖，缺失信息标注未明确。",
                风险分析: "识别风险和证据，按影响排序，另列建议与待核实事项。",
              }).map(([label, prompt]) => (
                <button
                  key={label}
                  onClick={() => {
                    select("doc");
                    include(false);
                    say("");
                    write(
                      prompt +
                        " 只依据当前文档提供的片段，逐项引用原文，勿推测事实。",
                    );
                  }}
                >
                  {label}
                </button>
              ))}
            </section>
          )}
          <div>
            <select
              aria-label="知识范围"
              value={scope}
              disabled={busy}
              onChange={(e) => {
                select(e.target.value);
                set([]);
                include(e.target.value === "doc");
                say("");
              }}
            >
              <option value="chat">仅对话</option>
              {doc && <option value="doc">当前文档</option>}
              <option value="library">知识库 · 已授权</option>
            </select>
            {turns.some((t) => t.ok) && (
              <label>
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={carry}
                  onChange={(e) => include(e.target.checked)}
                />
                附上最近对话（最多 3 轮）
              </label>
            )}
            <textarea
              disabled={busy}
              value={question}
              maxLength={4000}
              placeholder="输入问题，回车预览…"
              onChange={(e) => write(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  prepare();
                }
              }}
            />
            <div>
              <small>{busy ? "请求处理中" : "先预览，再发送"}</small>
              {busy ? (
                <button
                  title="停止"
                  onClick={() => controller.current?.abort()}
                >
                  <Square />
                </button>
              ) : (
                <button
                  title="预览"
                  className="send"
                  disabled={!question.trim()}
                  onClick={prepare}
                >
                  <ArrowUp />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function RouteEditor({
  task,
  data,
  busy,
  change,
}: {
  task: string;
  data: Config;
  busy: boolean;
  change: (p: {
    task: string;
    main: string | null;
    standby: string | null;
  }) => Promise<void>;
}) {
  const r = data.routes[task];
  const [main, choose] = useState(r.main || ""),
    [backup, reserve] = useState(r.standby || "");
  const primary = data.models.find((m) => m.id === main);
  const can = (m: Model) =>
    m.enabled && m.tested && (task !== "vision" || m.vision);
  const option = (m: Model) => (
    <option value={m.id} disabled={!can(m)} key={m.id}>
      {m.zone} · {m.model}
      {!can(m) ? "（未验证或不支持）" : ""}
    </option>
  );
  const valid =
    !main ||
    (!!primary &&
      can(primary) &&
      (!backup ||
        data.models.some(
          (m) => m.id === backup && m.zone === primary.zone && can(m),
        )));
  return (
    <section className="gatewayInfo" style={{ width: "100%" }}>
      <div className="aiRow">
        <label htmlFor="route-main">主模型</label>
        <select
          style={{ flex: 1, minWidth: 0 }}
          disabled={busy}
          id="route-main"
          value={main}
          onChange={(e) => {
            choose(e.target.value);
            reserve("");
          }}
        >
          <option value="">跟随默认模型</option>
          {data.models.map(option)}
        </select>
      </div>
      <div className="aiRow">
        <label htmlFor="route-backup">备用模型</label>
        <select
          style={{ flex: 1, minWidth: 0 }}
          id="route-backup"
          disabled={busy || !main}
          value={backup}
          onChange={(e) => reserve(e.target.value)}
        >
          <option value="">不设置</option>
          {data.models
            .filter((m) => m.id !== main && m.zone === primary?.zone)
            .map(option)}
        </select>
      </div>
      <small>
        设置备用前请选择固定主模型。修改模型配置后需重新测试并绑定。
      </small>
      <button
        className="primary"
        disabled={busy || !valid}
        onClick={() =>
          void change({ task, main: main || null, standby: backup || null })
        }
      >
        预览影响并确认
      </button>
    </section>
  );
}
