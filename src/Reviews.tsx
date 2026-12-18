import { useEffect, useState } from "react";
import {
  CalendarClock,
  Check,
  ChevronRight,
  Plus,
  Play,
  RefreshCw,
  ArrowLeft,
  PencilLine,
  Trash2,
} from "lucide-react";
import { configuration } from "./AI";
import { levels, load, type Entry, type Library } from "./data";
import "./review.css";

const periods = { daily: "每天", weekly: "每周", monthly: "每月" };
const states = {
  running: "执行中",
  failed: "失败",
  pending: "待审核",
  archived: "已归档",
  rejected: "已驳回",
  skipped: "已跳过",
};
const templates = {
  深度分析:
    "请用中文生成深度分析报告（约1200字）。按二级标题分为：核心结论、问题与根因、已确认决议、风险优先级、行动建议、可复用知识、复盘检查点。多篇时对照共识、冲突与时间变化。严格区分现状、发言人提议、正式决议和你的建议，未明确决议请直说。不要把发言人当作负责人。行动建议写成3至6行，严格逐行使用以下纯文本格式，不使用表格或加粗：- [ ] 具体行动｜负责人或未明确｜YYYY-MM-DD或未明确｜逐字摘录一段连续原文 [1]。末尾引用编号对应实际来源，不加句号。负责人和日期禁止推测。其余结论也需标注来源。",
  每日小结:
    "概括今天的关键进展、尚未解决的问题和明天可执行的行动。标注需要我确认的判断。",
  每周复盘:
    "对照各篇记录，提炼本周的成果、反复出现的障碍和相互矛盾的观点。列出下周最重要的三项行动。",
  月度决策:
    "总结关键决策与效果，识别反复出现的规律和反例，给出可复用的决策原则及其适用条件。",
};
type Spec = {
  name: string;
  model: string;
  period: keyof typeof periods;
  clock: string;
  day: number;
  prompt: string;
  incremental: boolean;
  automatic: boolean;
  scope: "selected" | "allowed";
  notes: string[];
};
type Task = { id: string; version: string; spec: Spec; due?: string };
type Run = {
  source_ids: string[];
  id: string;
  name: string;
  started: string;
  trigger: string;
  state: keyof typeof states;
  model: string;
  message: string;
  count: number;
  tokens_in?: number;
  tokens_out?: number;
  cost?: number;
  currency: string;
};
type Detail = {
  period?: keyof typeof periods;
  prompt: string;
  result: string;
  archived?: string;
  sources: Entry[];
};
type Plan = {
  messages: { content: string }[];
  model: string;
  count: number;
  more: boolean;
  signature: string;
};
type Config = Awaited<ReturnType<typeof configuration>>;
const when = (s: string | number) =>
  new Date(s).toLocaleString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour12: false,
  });
async function api(path = "", body?: object) {
  const res = await fetch("/api/reviews" + path, {
    method: body ? "POST" : "GET",
    headers: { "Content-Type": "application/json", "X-Brain": "1" },
    body: JSON.stringify(body),
  });
  const value = await res.json();
  if (!res.ok)
    throw Error(
      typeof value.detail === "string"
        ? value.detail
        : "请检查任务设置和输入长度",
    );
  return value;
}
function schedule(s: Spec) {
  return (
    periods[s.period] +
    (s.period === "weekly"
      ? "一二三四五六日"[s.day - 1]
      : s.period === "monthly"
        ? s.day + " 日"
        : "") +
    " " +
    s.clock
  );
}
function Editor({
  source,
  task,
  config,
  db,
  save,
  manage,
}: {
  task?: Task;
  source?: Entry;
  config: Config;
  db: Library;
  save: (p: object) => void;
  manage: () => void;
}) {
  const options = config.models.filter((m) => m.enabled);
  const [s, set] = useState<Spec>(
    task?.spec ?? {
      name: source ? ("深度分析 · " + source.title).slice(0, 80) : "每周复盘",
      model: options.find((m) => m.provider === "qwen3-8-27b")?.id || "",
      period: "weekly",
      day: 7,
      clock: "20:00",
      prompt: source ? templates.深度分析 : templates.每周复盘,
      incremental: !source,
      automatic: false,
      scope: "selected",
      notes:
        source &&
        config.allowed.includes(source.id) &&
        (!config.grants[source.id] ||
          config.grants[source.id] ===
            options.find((m) => m.provider === "qwen3-8-27b")?.id)
          ? [source.id]
          : [],
    },
  );
  const [query, search] = useState("");
  const patch = (part: Partial<Spec>) => set({ ...s, ...part });
  const eligible = db.entries.filter(
    (n) =>
      !n.trash &&
      n.body.trim() &&
      (s.scope !== "allowed" || !n.source?.startsWith("复盘记录 ")) &&
      config.allowed.includes(n.id) &&
      (!config.grants[n.id] || config.grants[n.id] === s.model),
  );
  const model = options.find((m) => m.id === s.model);
  function submit() {
    const consent =
      s.automatic &&
      confirm(
        "确认按北京时间" +
          schedule(s) +
          " 自动向 " +
          model?.provider +
          " · " +
          model?.model +
          " 发送任务指令和" +
          (s.scope === "allowed"
            ? "所有符合条件的已授权笔记，包括未来授权的笔记"
            : "指定范围内已授权的笔记") +
          "的标题及正文？无需逐次预览，调用可能计费。",
      );
    if (!s.automatic || consent)
      save({ id: task?.id, version: task?.version, task: s, consent });
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="reviewGrid">
        <label>
          任务名称
          <input
            required
            maxLength={80}
            value={s.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </label>
        <label>
          调用模型
          <select
            required
            value={s.model}
            onChange={(e) => patch({ model: e.target.value, notes: [] })}
          >
            <option value="">请选择模型</option>
            {options.map((m) => (
              <option key={m.id} value={m.id}>
                {m.provider} · {m.model}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="revLine">
        <strong>提炼要求</strong>
        <span className="spacer" />
        {Object.entries(templates).map(([name, prompt]) => (
          <button type="button" key={name} onClick={() => patch({ prompt })}>
            {name}
          </button>
        ))}
      </div>
      <textarea
        aria-label="提炼要求"
        required
        maxLength={2000}
        rows={4}
        value={s.prompt}
        onChange={(e) => patch({ prompt: e.target.value })}
      />
      <div className="revLine">
        <strong>资料范围</strong>
        <span className="spacer" />
        <button type="button" className="accent" onClick={manage}>
          管理外发权限
        </button>
      </div>
      <select
        aria-label="资料范围"
        value={s.scope}
        onChange={(e) =>
          patch({ scope: e.target.value as Spec["scope"], notes: [] })
        }
      >
        <option value="selected">指定笔记 · 已选 {s.notes.length} 篇</option>
        <option value="allowed">全部已授权笔记 · 包含未来授权的笔记</option>
      </select>
      {s.scope === "selected" && (
        <div className="revChoices">
          {source && !eligible.some((n) => n.id === source.id) && (
            <small>
              当前文档未获所选模型授权，或没有可用正文。请先核对外发权限。
            </small>
          )}
          <input
            aria-label="筛选笔记"
            placeholder="搜索已授权笔记"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {eligible
            .filter((n) => n.title.includes(query))
            .map((n) => (
              <label key={n.id}>
                <input
                  type="checkbox"
                  checked={s.notes.includes(n.id)}
                  onChange={(e) =>
                    patch({
                      notes: e.target.checked
                        ? [...s.notes, n.id]
                        : s.notes.filter((id) => id !== n.id),
                    })
                  }
                />
                {n.title}
              </label>
            ))}
          {s.notes
            .filter((id) => !eligible.some((n) => n.id === id))
            .map((id) => (
              <label key={id}>
                <input
                  type="checkbox"
                  checked
                  onChange={() =>
                    patch({ notes: s.notes.filter((i) => i !== id) })
                  }
                />
                {db.entries.find((n) => n.id === id)?.title || "已移除"} ·
                暂不可用
              </label>
            ))}
        </div>
      )}
      <small>
        当前模型有 {eligible.length}{" "}
        篇可用正文。全部已授权范围会跳过复盘归档，避免重复提炼。P2
        仅限手动授权的局域网 Qwen。
      </small>
      <label>
        <input
          type="checkbox"
          checked={s.incremental}
          onChange={(e) => patch({ incremental: e.target.checked })}
        />
        仅处理新增或修改过的笔记
      </label>
      <label>
        <input
          type="checkbox"
          checked={s.automatic}
          onChange={(e) => patch({ automatic: e.target.checked })}
        />
        开启定时发送 · 北京时间
      </label>
      {s.automatic && (
        <>
          <div className="revLine">
            <select
              aria-label="执行周期"
              value={s.period}
              onChange={(e) =>
                patch({ period: e.target.value as Spec["period"], day: 1 })
              }
            >
              {Object.entries(periods).map(([k, v]) => (
                <option value={k} key={k}>
                  {v}
                </option>
              ))}
            </select>
            {s.period !== "daily" && (
              <select
                aria-label="执行日期"
                value={s.day}
                onChange={(e) => patch({ day: +e.target.value })}
              >
                {Array.from(
                  { length: s.period === "weekly" ? 7 : 31 },
                  (_, i) => (
                    <option key={i} value={i + 1}>
                      {s.period === "weekly"
                        ? "星期" + "一二三四五六日"[i]
                        : i + 1 + " 日"}
                    </option>
                  ),
                )}
              </select>
            )}
            <input
              required
              aria-label="执行时间"
              type="time"
              value={s.clock}
              onChange={(e) => patch({ clock: e.target.value })}
            />
          </div>
          <small>
            需保持本机服务运行。错过多期只补跑一次，当月无对应日期时在月末执行。自动调用可能计费。
          </small>
        </>
      )}
      <div className="revLine">
        <small>单次最多 30 篇、24,000 字符</small>
        <span className="spacer" />
        <button
          className="primary"
          disabled={
            !model ||
            !s.name.trim() ||
            !s.prompt.trim() ||
            (s.scope === "selected" && !s.notes.length)
          }
        >
          <Check />
          {source && !s.automatic ? "保存并预览全文" : "保存任务"}
        </button>
      </div>
    </form>
  );
}

export default function Reviews({
  source,
  db,
  origin,
  commit,
  read,
  manage,
}: {
  db: Library;
  origin?: Entry;
  source?: Entry;
  commit: (db: Library) => void;
  read: (n: Entry) => void;
  manage: () => void;
}) {
  const [config, configure] = useState<Config>();
  const [tasks, list] = useState<Task[]>([]),
    [runs, log] = useState<Run[]>([]);
  const [reminders, remind] = useState<
    {
      id: string;
      document: string;
      owner: string;
      due: string;
      title: string;
    }[]
  >([]);
  const [tab, select] = useState(source ? "新建任务" : "复盘任务"),
    [task, focus] = useState<Task>(),
    [plan, preview] = useState<Plan>(),
    [record, inspect] = useState<Run & Detail>();
  const [busy, lock] = useState(false),
    [msg, say] = useState("");
  const pending = runs.filter((r) => r.state === "pending");
  async function refresh() {
    const [data, c] = await Promise.all([api(), configuration()]);
    list(data.tasks);
    remind(data.reminders || []);
    log(data.runs);
    configure(c);
  }
  async function act(fn: () => Promise<void>) {
    lock(true);
    say("");
    try {
      await fn();
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  useEffect(() => {
    void act(async () => {
      await refresh();
      if (source) {
        const latest = (await api()).runs.find(
          (r: Run) => r.state === "pending" && r.source_ids.includes(source.id),
        );
        if (latest) {
          go("待审核");
          await openRun(latest);
        }
      }
      if (origin) {
        const r = await api("/runs/" + origin.source!.slice(5));
        if (r.archived !== origin.id)
          throw Error("未找到这篇笔记对应的提炼记录");
        select("执行记录");
        inspect({ ...r, started: r.started || origin.at });
      }
    });
  }, []);
  useEffect(() => {
    if (busy || task || record || plan || tab === "新建任务") return;
    const timer = setInterval(
      () => void refresh().catch(() => say("刷新失败，请检查本机服务")),
      15000,
    );
    return () => clearInterval(timer);
  }, [busy, task, record, plan, tab]);
  function go(name: string, t?: Task) {
    focus(t);
    select(name);
    preview(undefined);
    inspect(undefined);
    say("");
  }
  async function openRun(r: Run) {
    const data = await api("/runs/" + r.id);
    inspect({ ...r, ...data });
  }
  async function run() {
    const { id } = await api("/" + task!.id + "/run", {
      signature: plan!.signature,
    });
    go("执行记录");
    const data = await api();
    list(data.tasks);
    log(data.runs);
    const r = data.runs.find((v: Run) => v.id === id);
    if (r) await openRun(r);
  }
  async function decide(action: string, f?: FormData) {
    if (!record) return;
    if (
      !confirm(
        action === "reject"
          ? "驳回本次结果？增量任务将继续跳过已处理版本。"
          : "确认已核对来源，并将结果作为 L" +
              f!.get("level") +
              " 新笔记归档？",
      )
    )
      return;
    const result = await api(
      "/runs/" + record.id + "/decide",
      f
        ? {
            action,
            title: f.get("title"),
            body: f.get("body"),
            level: Number(f.get("level")),
            folder: f.get("folder"),
            confirmed: true,
          }
        : { action },
    );
    if (result.id) {
      const next = await load();
      commit(next);
      read(next.entries.find((n) => n.id === result.id)!);
    } else {
      go("待审核");
      await refresh();
    }
  }
  const editing = tab === "新建任务" || tab === "编辑任务";
  return (
    <fieldset className="reviews" disabled={busy}>
      {editing || plan || record ? (
        <div className="revLine">
          <button onClick={() => go(editing || plan ? "复盘任务" : tab)}>
            <ArrowLeft />
            返回
          </button>
          <strong>{editing ? tab : plan ? "发送预览" : record?.name}</strong>
        </div>
      ) : (
        <div className="aiTabs">
          {["复盘任务", "待审核", "执行记录", "到期提醒"].map((t) => (
            <button
              key={t}
              className={tab === t ? "active" : ""}
              onClick={() => go(t)}
            >
              {t}
              {t === "待审核" && " · " + pending.length}
              {t === "到期提醒" && " · " + reminders.length}
            </button>
          ))}
          <span className="spacer" />
          <button title="刷新复盘中心" onClick={() => act(refresh)}>
            <RefreshCw />
          </button>
        </div>
      )}
      {msg && <p role="alert">{msg}</p>}
      {busy && (
        <p role="status">
          {plan ? "正在提炼，关闭后可在执行记录中查看结果。" : "处理中…"}
        </p>
      )}
      {editing && config ? (
        <Editor
          source={!task ? source : undefined}
          task={task}
          config={config}
          db={db}
          manage={manage}
          save={(p) =>
            act(async () => {
              const { id } = await api("/save", p);
              go("复盘任务");
              await refresh();
              if (source && !task && !(p as { task: Spec }).task.automatic) {
                const saved = (await api()).tasks.find(
                  (t: Task) => t.id === id,
                );
                if (saved) {
                  focus(saved);
                  preview(await api("/" + id + "/preview"));
                }
              }
            })
          }
        />
      ) : plan ? (
        <>
          <p>
            {plan.model} · {plan.count} 篇 ·{" "}
            {plan.more ? "其余留到下一次 · " : ""}调用可能计费
          </p>
          {plan.count ? (
            <>
              <pre>{plan.messages.map((m) => m.content).join("\n\n")}</pre>
              <button className="primary" onClick={() => act(run)}>
                确认发送并提炼
              </button>
            </>
          ) : (
            <p>没有符合条件的新增资料，请检查外发权限及增量设置。</p>
          )}
        </>
      ) : record ? (
        <>
          <small>
            {when(record.started)} · {record.model} · {states[record.state]}
          </small>
          <p>{record.message}</p>
          {record.result.includes("- [ ]") && (
            <small>
              行动建议需单独确认。打开来源文档的「行动事项」，核对引文、负责人和期限，加入草稿后保存。报告归档不会自动创建事项。
            </small>
          )}
          <details>
            <summary>本次提炼要求</summary>
            <pre>{record.prompt}</pre>
          </details>
          {record.sources.map((n, i) => (
            <details key={n.id}>
              <summary>
                [{i + 1}] {n.title} · 来源快照
              </summary>
              <small>{when(n.at)}</small>
              <pre>{n.body}</pre>
            </details>
          ))}
          {record.state === "pending" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                void act(() => decide("archive", f));
              }}
            >
              <label>
                归档标题
                <input
                  name="title"
                  required
                  maxLength={160}
                  defaultValue={
                    record.name + " · " + when(record.started).split(" ")[0]
                  }
                />
              </label>
              <label>
                审核正文
                <textarea
                  name="body"
                  required
                  rows={10}
                  defaultValue={record.result}
                  maxLength={50000}
                />
              </label>
              <small>
                请核对每条结论的引用编号。归档会附上原笔记链接，不修改原笔记。
              </small>
              <div className="reviewGrid">
                <label>
                  目录
                  <select
                    name="folder"
                    defaultValue={
                      db.routes?.[
                        record.name.includes("年度")
                          ? "年度复盘"
                          : record.name.includes("专项")
                            ? "专项分析"
                            : record.period
                              ? {
                                  daily: "每日复盘",
                                  weekly: "每周复盘",
                                  monthly: "每月复盘",
                                }[record.period]
                              : "专项分析"
                      ] || ""
                    }
                  >
                    <option value="">收件箱</option>
                    {db.folders.map((f) => (
                      <option key={f}>{f}</option>
                    ))}
                  </select>
                </label>
                <label>
                  知识等级
                  <select name="level">
                    {[3, 4, 5].map((l) => (
                      <option key={l} value={l}>
                        L{l} · {levels[l]}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="revLine">
                <button
                  type="button"
                  onClick={() => act(() => decide("reject"))}
                >
                  驳回
                </button>
                <span className="spacer" />
                <button className="primary">
                  <Check />
                  确认归档
                </button>
              </div>
            </form>
          ) : (
            <>
              {record.result && <pre>{record.result}</pre>}
              {record.archived &&
                db.entries
                  .filter((n) => n.id === record.archived && !n.trash)
                  .map((n) => (
                    <button
                      className="accent"
                      key={n.id}
                      onClick={() => read(n)}
                    >
                      查看归档笔记
                      <ChevronRight />
                    </button>
                  ))}
            </>
          )}
        </>
      ) : tab === "到期提醒" ? (
        <>
          <small>
            已逾期和未来七天内到期的未完成事项 · 北京时间 · 点击打开来源文档
          </small>
          {!reminders.length && <p>暂无到期事项</p>}
          {reminders.map((x, i) => (
            <button
              key={i}
              className="revItem"
              onClick={() => {
                const n = db.entries.find((n) => n.id === x.id);
                if (n) read(n);
              }}
            >
              <div>
                <strong>{x.title}</strong>
                <small>
                  {x.document} · {x.owner || "未指定负责人"}
                </small>
              </div>
              {x.due <
              new Date().toLocaleDateString("sv-SE", {
                timeZone: "Asia/Shanghai",
              })
                ? "已逾期 "
                : ""}
              {x.due}
            </button>
          ))}
        </>
      ) : tab === "复盘任务" ? (
        <>
          <div className="revLine">
            <small>定时结果先进入待审核，确认后写入知识库。</small>
            <span className="spacer" />
            <button className="primary" onClick={() => go("新建任务")}>
              <Plus />
              新建任务
            </button>
          </div>
          {!tasks.length && !busy && (
            <div className="revEmpty">
              <CalendarClock />
              <h3>从一次每周复盘开始</h3>
              <p>
                选择已授权笔记，核对模型提炼的观点和依据。
                <br />
                可先手动试跑，再开启定时发送。
              </p>
              <button className="accent" onClick={manage}>
                管理模型与外发权限
                <ChevronRight />
              </button>
            </div>
          )}
          {tasks.map((t) => (
            <div className="revItem" key={t.id}>
              <div>
                <strong>{t.spec.name}</strong>
                <small>
                  {t.due
                    ? schedule(t.spec) + " · 下次 " + when(t.due)
                    : "手动执行"}{" "}
                  · {t.spec.incremental ? "增量" : "全量"}
                </small>
                <small>
                  {config?.models.find((m) => m.id === t.spec.model)?.model ||
                    "模型不可用"}{" "}
                  ·{" "}
                  {t.spec.scope === "allowed"
                    ? "全部已授权"
                    : t.spec.notes.length + " 篇指定笔记"}
                </small>
              </div>
              <button
                className="accent"
                onClick={() =>
                  act(async () => {
                    const p = await api("/" + t.id + "/preview");
                    focus(t);
                    preview(p);
                  })
                }
              >
                <Play />
                试跑
              </button>
              <button title="编辑任务" onClick={() => go("编辑任务", t)}>
                <PencilLine />
              </button>
              <button
                title="删除任务"
                onClick={() =>
                  confirm("删除任务并停止调度？历史记录将保留。") &&
                  act(async () => {
                    await api("/" + t.id + "/remove?version=" + t.version, {});
                    await refresh();
                  })
                }
              >
                <Trash2 />
              </button>
            </div>
          ))}
        </>
      ) : (
        <>
          {!busy && !(tab === "待审核" ? pending : runs).length && (
            <p className="revEmpty">
              暂无{tab === "待审核" ? "待审核结果" : "执行记录"}
            </p>
          )}
          {(tab === "待审核" ? pending : runs).map((r) => (
            <button
              className="revItem"
              key={r.id}
              onClick={() => act(() => openRun(r))}
            >
              <div>
                <strong>{r.name}</strong>
                <small>
                  {when(r.started)} · {r.trigger} · {r.count} 篇 · {r.model}
                </small>
                <small>
                  {r.tokens_in == null
                    ? ""
                    : r.tokens_in + (r.tokens_out || 0) + " Token · "}
                  {r.cost == null
                    ? r.state === "skipped"
                      ? "未调用"
                      : "费用未知"
                    : r.currency + " " + r.cost}{" "}
                  {r.message}
                </small>
              </div>
              <span className={r.state === "pending" ? "accent" : ""}>
                {states[r.state]}
              </span>
              <ChevronRight />
            </button>
          ))}
          {tab === "执行记录" && (
            <small>显示最近 100 条记录及全部待审核结果</small>
          )}
        </>
      )}
    </fieldset>
  );
}
