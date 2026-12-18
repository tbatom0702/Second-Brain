import { useState, useEffect } from "react";
import {
  Search,
  Network,
  ArrowUpRight,
  RefreshCw,
  ScanText,
} from "lucide-react";
import "./discovery.css";

type Node = {
  readable: boolean;
  id: string;
  title: string;
  privacy: number;
  folder: string;
  size: number;
};
type Edge = { a: string; b: string; kind: string; label: string };
type Graph = { model?: string | null; nodes: Node[]; edges: Edge[] };
type Source = { id: string; line: number; title: string; text: string };
type Plan = {
  zone: string;
  model: string;
  sources: Source[];
  total: number;
  partial: boolean;
  signature: string;
};
type Finding = {
  kind: string;
  claim: string;
  refs: (Omit<Source, "text"> & { quote: string })[];
};
type Answer = { findings: Finding[]; discarded: number; recovered: boolean };
async function api(path = "", body?: object) {
  const r = await fetch(
    "/api/discovery" + path,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Brain": "1" },
          body: JSON.stringify(body),
        }
      : {},
  );
  const data = await r.json();
  if (!r.ok) throw Error(data.detail || "无法读取检索数据");
  return data;
}

const compare = "这些资料有哪些相似观点、互补观点和潜在矛盾？请分别引用证据。";
export default function Discovery({
  initial,
  read,
}: {
  initial?: string;
  read: (id: string, line?: number, quote?: string) => Promise<void>;
}) {
  const [graph, set] = useState<Graph>({ nodes: [], edges: [] }),
    [key, center] = useState(initial || ""),
    [map, toggle] = useState(!!initial);
  const [question, write] = useState(""),
    [ids, select] = useState<string[]>([]),
    [plan, preview] = useState<Plan>(),
    [answer, result] = useState<Answer>();
  const [busy, lock] = useState(""),
    [error, warn] = useState(""),
    [filter, search] = useState("");
  const nodes = graph.nodes,
    current = nodes.find((n) => n.id === key);
  const edges: Edge[] = [];
  for (const f of answer?.findings || []) {
    const a = f.refs[0].id;
    for (const r of f.refs.slice(1))
      if (a !== r.id) edges.push({ a, b: r.id, kind: f.kind, label: f.claim });
  }
  edges.push(...graph.edges);
  const near = edges
    .filter((e) => e.a === key || e.b === key)
    .map((e) => ({ ...e, other: e.a === key ? e.b : e.a }));
  const neighbors = near.filter(
    (e, i) => near.findIndex((v) => v.other === e.other) === i,
  );
  const reset = () => {
    preview(undefined);
    result(undefined);
    warn("");
  };
  async function act(status: string, fn: () => Promise<void>) {
    lock(status);
    warn("");
    try {
      await fn();
    } catch (e) {
      warn(e instanceof Error ? e.message : "读取失败，请刷新");
    } finally {
      lock("");
    }
  }
  function refresh() {
    reset();
    void act("更新图谱", async () => {
      const g: Graph = await api();
      set(g);
      const degree = new Map<string, number>();
      for (const e of g.edges)
        for (const id of [e.a, e.b]) degree.set(id, (degree.get(id) || 0) + 1);
      const popular = [...g.nodes].sort(
        (a, b) => (degree.get(b.id) || 0) - (degree.get(a.id) || 0),
      )[0];
      if (!g.model) toggle(true);
      if (!g.nodes.some((n) => n.id === key)) {
        if (key) warn("当前文档无可用正文或未授权，已切换到可读资料。");
        center(popular?.id || "");
      }
      select(
        ids.filter((id) => g.nodes.some((n) => n.id === id && n.readable)),
      );
    });
  }
  useEffect(refresh, []);
  function open(id: string, line?: number, quote?: string) {
    void act("打开来源", () => read(id, line, quote));
  }
  function run() {
    void act(plan ? "模型正在核对原文…" : "正在准备片段…", async () => {
      const q = { question, ids };
      if (!plan) {
        result(undefined);
        preview(await api("/preview", q));
      } else {
        const response = await api("/search", {
          ...q,
          signature: plan.signature,
        });
        result(response);
        preview(undefined);
      }
    });
  }
  function pair(other?: string) {
    if (
      !current?.readable ||
      (other && !nodes.find((n) => n.id === other)?.readable)
    ) {
      warn("此资料仅供本机浏览，无法发送给默认模型");
      return;
    }
    reset();
    write(compare);
    select([
      key,
      ...(other
        ? [other]
        : neighbors
            .filter((e) => nodes.find((n) => n.id === e.other)?.readable)
            .slice(0, 5)
            .map((e) => e.other)),
    ]);
    toggle(false);
  }
  const ring = neighbors.slice(0, 6);
  return (
    <fieldset className="discovery" disabled={!!busy}>
      <div className="discoverTabs">
        <button aria-pressed={!map} onClick={() => toggle(false)}>
          <Search />
          语义检索
        </button>
        <button aria-pressed={map} onClick={() => toggle(true)}>
          <Network />
          知识图谱
        </button>
        <span className="spacer" />
        <small>{nodes.length} 篇本机资料</small>
        <button title="刷新资料与图谱" onClick={refresh}>
          <RefreshCw />
        </button>
      </div>
      {!busy && (
        <small>
          {graph.model
            ? graph.model +
              " · " +
              nodes.filter((n) => n.readable).length +
              " 篇可检索"
            : "未启用语义检索模型，仍可浏览本机图谱。"}
        </small>
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">{busy}</p>}
      {map ? (
        <>
          <div className="discoverTabs">
            <select
              aria-label="图谱中心"
              value={key}
              onChange={(e) => center(e.target.value)}
            >
              {nodes.map((n) => (
                <option key={n.id} value={n.id}>
                  {n.title}
                </option>
              ))}
            </select>
            {current && (
              <button onClick={() => open(key)}>
                阅读
                <ArrowUpRight />
              </button>
            )}
          </div>
          {current && (
            <>
              <small>
                点击节点切换中心。虚线表示本机匹配的线索，实线表示原文链接或本次问答引用。
              </small>
              <div className="constellation">
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  {ring.map((e, i) => (
                    <line
                      key={e.other}
                      x1="50"
                      y1="50"
                      x2={i % 2 ? 82 : 18}
                      y2={
                        ring.length <= 2
                          ? 50
                          : ring.length <= 4
                            ? 24 + Math.floor(i / 2) * 52
                            : 15 + Math.floor(i / 2) * 35
                      }
                      strokeDasharray={
                        e.kind === "相关线索" ? "4 4" : undefined
                      }
                    />
                  ))}
                </svg>
                <button
                  className="hub"
                  title={current.title}
                  onClick={() => open(key)}
                >
                  {current.title}
                </button>
                {ring.map((e, i) => {
                  const n = nodes.find((n) => n.id === e.other);
                  return (
                    <button
                      key={e.other}
                      title={n?.title}
                      onClick={() => center(e.other)}
                      style={{
                        left: i % 2 ? "82%" : "18%",
                        top:
                          (ring.length <= 2
                            ? 50
                            : ring.length <= 4
                              ? 24 + Math.floor(i / 2) * 52
                              : 15 + Math.floor(i / 2) * 35) + "%",
                      }}
                    >
                      {n?.title}
                    </button>
                  );
                })}
              </div>
              <div className="discoverTabs">
                <strong>关联资料 · {neighbors.length}</strong>
                <span className="spacer" />
                <button onClick={() => pair()}>对照观点</button>
              </div>
              {!near.length && (
                <p>暂未发现直接关联。可在对照观点中手动多选资料。</p>
              )}
              {near.map((e, i) => (
                <div className="discoverEdge" key={i}>
                  <div>
                    <button onClick={() => center(e.other)}>
                      {nodes.find((n) => n.id === e.other)?.title}
                    </button>
                    <small>
                      {e.kind} · {e.label}
                    </small>
                  </div>
                  <button onClick={() => pair(e.other)}>两篇对照</button>
                </div>
              ))}
            </>
          )}
        </>
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              run();
            }}
          >
            <textarea
              aria-label="语义问题"
              placeholder="用自己的话提问，例如：哪些经验可以沉淀成可重复执行的流程？"
              required
              maxLength={500}
              value={question}
              onChange={(e) => {
                reset();
                write(e.target.value);
              }}
            />
            <details>
              <summary>
                {ids.length
                  ? "已选 " + ids.length + " 篇 · 调整对照范围"
                  : "全部可读正文 · 可指定最多 12 篇"}
              </summary>
              <div className="discoverTabs">
                <input
                  aria-label="筛选资料"
                  placeholder="按标题筛选"
                  value={filter}
                  onChange={(e) => search(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => {
                    reset();
                    select([]);
                  }}
                >
                  清空选择
                </button>
              </div>
              <div className="discoverList">
                {nodes
                  .filter(
                    (n) =>
                      n.readable &&
                      n.title.toLowerCase().includes(filter.toLowerCase()),
                  )
                  .map((n) => (
                    <label key={n.id}>
                      <input
                        type="checkbox"
                        checked={ids.includes(n.id)}
                        disabled={ids.length >= 12 && !ids.includes(n.id)}
                        onChange={() => {
                          reset();
                          select(
                            ids.includes(n.id)
                              ? ids.filter((x) => x !== n.id)
                              : [...ids, n.id],
                          );
                        }}
                      />
                      {n.title}{" "}
                      <small>
                        P{n.privacy} · {n.size} 字符
                      </small>
                    </label>
                  ))}
              </div>
            </details>
            <div className="discoverTabs">
              <button
                type="button"
                onClick={() => {
                  reset();
                  write(compare);
                }}
              >
                比较观点
              </button>
              <span className="spacer" />
              {plan && (
                <button type="button" onClick={reset}>
                  取消预览
                </button>
              )}
              <button
                disabled={!nodes.some((n) => n.readable) || !question.trim()}
                className="primary"
              >
                {plan ? "确认发送给模型" : "预览检索范围"}
              </button>
            </div>
          </form>
          {plan ? (
            <>
              <p>
                {plan.zone} · {plan.model} ·{" "}
                {new Set(plan.sources.map((s) => s.id)).size} / {plan.total} 篇
                · {plan.sources.length} 个片段
              </p>
              {plan.partial && (
                <p role="alert">
                  只选取部分片段，可能遗漏有关资料。可缩小范围后再试。
                </p>
              )}
              <small>确认后发送问题及以下标题和正文。点击标题检查片段。</small>
              {plan.sources.map((s, i) => (
                <details key={i}>
                  <summary>
                    {s.title} · 第 {s.line} 行起
                  </summary>
                  <pre>{s.text}</pre>
                </details>
              ))}
            </>
          ) : answer ? (
            <>
              {answer.recovered && (
                <p role="alert">
                  模型返回格式不完整，仅展示可独立解析且通过引文核对的结论。
                </p>
              )}
              <p>
                找到 {answer.findings.length} 条有原文证据的结果 · 已过滤{" "}
                {answer.discarded} 条无效结果
              </p>
              <small>引文已逐字匹配，观点由模型推断，需核对原文。</small>
              {answer.findings.map((f, i) => (
                <section key={i}>
                  <strong>{f.kind}</strong>
                  <p>{f.claim}</p>
                  {f.refs.map((r, j) => (
                    <button
                      key={j}
                      className="discoverQuote"
                      onClick={() => open(r.id, r.line, r.quote)}
                    >
                      <small>
                        {r.title} · 第 {r.line} 行 ↗
                      </small>
                      {r.quote}
                    </button>
                  ))}
                  {new Set(f.refs.map((r) => r.id)).size > 1 && (
                    <button
                      onClick={() => {
                        center(f.refs[0].id);
                        toggle(true);
                      }}
                    >
                      在图谱中查看
                    </button>
                  )}
                </section>
              ))}
            </>
          ) : (
            <div className="discoverHint">
              <ScanText />
              <p>
                按含义检索，不必记住原文措辞。先在本机预览，再交给语义检索模型
                判断相关性。
              </p>
              <small>
                最多 32 个片段，标题和正文合计不超过 20,000
                字符。关闭窗口后不保留本次回答。
              </small>
            </div>
          )}
        </>
      )}
    </fieldset>
  );
}
