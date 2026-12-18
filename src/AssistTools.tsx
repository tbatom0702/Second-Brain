import { useState, useRef, useEffect, useMemo } from "react";
import { diffChars } from "diff";
import { Sparkles, X, Tags, AlignLeft } from "lucide-react";
import { configuration, request, streamAI, type Plan } from "./AI";
import { parseTags, type Entry } from "./data";
import "./assist.css";

type Task =
  | "润色"
  | "扩写"
  | "精简"
  | "纠错"
  | "解释"
  | "全文摘要"
  | "标签与分类";
type Target = { text: string; from: number; to: number };
type Props = {
  note: Entry;
  folders?: string[];
  blocked?: boolean;
  target?: Target;
  apply?: (
    target: Target,
    task: Task,
    result: string,
    attrs?: Partial<Entry>,
  ) => void;
};

function classify(answer: string) {
  const data = JSON.parse(
    answer
      .trim()
      .replace(/^\x60{3}(json)?\s*/i, "")
      .replace(/\x60{3}$/, ""),
  );
  if (
    typeof data.folder !== "string" ||
    !data.folder.trim() ||
    data.folder.length > 120 ||
    !Array.isArray(data.tags) ||
    !data.tags.every((v: unknown) => typeof v === "string")
  )
    throw Error("分类格式异常，请重试");
  const tags = parseTags(data.tags.join(","));
  if (!tags.length || tags.length > 5 || tags.some((t) => t.length > 40))
    throw Error("标签格式异常，请重试");
  return {
    tags,
    folder: data.folder.trim(),
    title: typeof data.title === "string" ? data.title.trim().slice(0, 80) : "",
  };
}
export function AssistTools(props: Props) {
  const { note, apply, target, blocked } = props;
  const [selected, pick] = useState<Target>();
  const [job, start] = useState<{ task: Task; target: Target }>();
  useEffect(() => {
    if (apply) return;
    function changed() {
      const s = window.getSelection();
      const root = document.querySelector("article .prose");
      const text = s?.toString() || "";
      pick(
        s &&
          root?.contains(s.anchorNode) &&
          root.contains(s.focusNode) &&
          text.trim()
          ? { text, from: 0, to: 0 }
          : undefined,
      );
    }
    document.addEventListener("selectionchange", changed);
    return () => document.removeEventListener("selectionchange", changed);
  }, [apply, note.id]);
  const range = target || selected;
  function run(task: Task) {
    start({
      task,
      target:
        task === "全文摘要" || task === "标签与分类"
          ? { text: "", from: 0, to: 0 }
          : range!,
    });
  }
  return (
    <>
      <div className="assistActions">
        <button type="button" onClick={() => run("全文摘要")}>
          <AlignLeft />
          全文摘要
        </button>
        <button type="button" onClick={() => run("标签与分类")}>
          <Tags />
          标签与分类
        </button>
        {apply && !range && <small>选中文字可改写</small>}
      </div>
      {range && !job && (
        <div className="assistBubble" onMouseDown={(e) => e.preventDefault()}>
          <Sparkles />
          {(apply
            ? (["润色", "扩写", "精简", "纠错", "解释"] as const)
            : (["解释"] as const)
          ).map((task) => (
            <button type="button" key={task} onClick={() => run(task)}>
              {task}
            </button>
          ))}
        </div>
      )}
      {job && (
        <Review
          {...props}
          {...job}
          blocked={blocked}
          close={() => start(undefined)}
        />
      )}
    </>
  );
}

function Review({
  task,
  note,
  target,
  close,
  apply,
  folders = [],
  blocked,
}: Props & { task: Task; target: Target; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const ctrl = useRef<AbortController | null>(null);
  const [config, update] =
    useState<Awaited<ReturnType<typeof configuration>>>();
  const [choice, choose] = useState<string | null>(null);
  const models = config?.models.filter((m) => m.enabled) || [];
  const model = models.find((m) =>
    choice !== null ? m.id === choice : m.id === config?.routes.assist.target,
  );
  const [plan, preview] = useState<Plan>();
  const [busy, lock] = useState(false),
    [answer, write] = useState(""),
    [done, complete] = useState(false),
    [msg, say] = useState("");
  const [attrs, setAttrs] = useState<{
    tags: string[];
    folder: string;
    title: string;
  }>();
  const [rename, setRename] = useState(false);
  const [folder, move] = useState(note.folder);
  const changes = useMemo(() => {
    if (done && target.text && task !== "解释")
      return diffChars(target.text, answer, { timeout: 80 });
  }, [done, target.text, answer, task]);
  const merged = [...new Set([...(note.tags || []), ...(attrs?.tags || [])])];
  const problem =
    !target.text && [...note.body].length > 24000
      ? "全文超过 24000 字符，请分篇处理。"
      : target.text && !note.body.includes(target.text)
        ? "请选择正文中连续的纯文本，避免跨越格式。"
        : blocked
          ? "请先保存笔记，再使用 AI。"
          : note.privacy === 3 ||
              (note.privacy === 2 && model?.id !== config?.active)
            ? "P2 仅允许手动授权默认局域网模型，P3 禁止发送。"
            : target.text.length > 6000
              ? "选段过长，请缩短到 6000 字符以内。"
              : "";
  const authorized =
    (config?.allowed.includes(note.id) &&
      (!config.grants[note.id] || config.grants[note.id] === model?.id)) ||
    (config?.routes.assist.target === model?.id &&
      config?.routes.assist.notes.includes(note.id));
  const payload = {
    scope: "assist",
    id: model?.id,
    doc: note.id,
    at: note.at,
    question: task,
    selection: target.text,
  };
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    configuration()
      .then(update)
      .catch(() => say("读取模型失败，请稍后再试"));
    return () => {
      ctrl.current?.abort();
      el.close();
    };
  }, []);
  async function prepare(grant = false) {
    lock(true);
    say("");
    write("");
    complete(false);
    setAttrs(undefined);
    setRename(false);
    try {
      if (grant) {
        await request("/permission", {
          id: note.id,
          at: note.at,
          model_id: model!.id,
          allow: true,
        });
        update(await configuration());
      }
      preview(await (await request("/preview", payload)).json());
    } catch (e) {
      say((e as Error).message);
    } finally {
      lock(false);
    }
  }
  async function send() {
    if (!plan || busy) return;
    const controller = new AbortController();
    ctrl.current = controller;
    lock(true);
    preview(undefined);
    say("");
    let text = "",
      ok = false;
    try {
      for await (const p of streamAI(
        { ...payload, signature: plan.signature },
        controller.signal,
      )) {
        if (p.text) {
          text += p.text;
          write(text.trimStart());
        }
        if (p.done) ok = true;
      }
      if (!ok || !text.trim()) throw Error("结果不完整，请重试");
      write(text.trim());
      if (task === "标签与分类") {
        const result = classify(text);
        setAttrs(result);
        const matches = folders.filter(
          (f) =>
            f
              .split("/")
              .at(-1)
              ?.replace(/^\d+ · /, "") === result.folder,
        );
        move(
          !note.folder.startsWith("00 · ") && matches.length === 1
            ? matches[0]
            : note.folder,
        );
      }
      complete(true);
    } catch (e) {
      say(
        controller.signal.aborted
          ? "已停止，可能产生费用"
          : task === "标签与分类" && ok
            ? "模型未返回有效的标签与分类，请重试"
            : (e as Error).message,
      );
    } finally {
      lock(false);
      ctrl.current = null;
    }
  }
  return (
    <dialog
      className="aiReview"
      ref={dialog}
      aria-label={"AI " + task}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="head">
        <Sparkles className="accent" />
        <strong>AI · {task}</strong>
        <span className="spacer" />
        <button type="button" aria-label="关闭建议" onClick={close}>
          <X />
        </button>
      </div>
      <select
        aria-label="处理模型"
        disabled={busy || !!plan || done}
        value={model?.id || ""}
        onChange={(e) => {
          choose(e.target.value);
          say("");
          write("");
        }}
      >
        <option value="">选择已启用的模型</option>
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.provider} · {m.model}
          </option>
        ))}
      </select>
      {problem ? (
        <p>{problem}</p>
      ) : (
        <>
          {target.text && (
            <section>
              <small>原文</small>
              <div>
                {changes
                  ? changes.map((part, i) =>
                      part.added ? null : part.removed ? (
                        <del key={i}>{part.value}</del>
                      ) : (
                        part.value
                      ),
                    )
                  : target.text}
              </div>
            </section>
          )}
          {plan ? (
            <section>
              <small>即将发送 · 可能计费</small>
              <div>{plan.messages.map((m) => m.content).join("\n\n")}</div>
            </section>
          ) : answer && !attrs ? (
            <section className="proposal">
              <small>{done ? "AI 建议" : "生成内容"}</small>
              <div>
                {changes
                  ? changes.map((part, i) =>
                      part.removed ? null : part.added ? (
                        <ins key={i}>{part.value}</ins>
                      ) : (
                        part.value
                      ),
                    )
                  : answer}
              </div>
            </section>
          ) : attrs ? (
            <section className="proposal">
              <small>推荐分类 · {attrs.folder}</small>
              {attrs.title && (
                <label>
                  {apply && (
                    <input
                      type="checkbox"
                      checked={rename}
                      onChange={(e) => setRename(e.target.checked)}
                    />
                  )}
                  建议标题 · {attrs.title}
                </label>
              )}
              <p>{attrs.tags.map((t) => "#" + t).join("　")}</p>
              {apply && (
                <>
                  <small>
                    原分类 · {note.folder || "收件箱"}　原标签 ·{" "}
                    {note.tags?.join("、") || "无"}
                  </small>
                  <label>
                    归入
                    <select
                      aria-label="归入"
                      value={folder}
                      onChange={(e) => move(e.target.value)}
                    >
                      <option value="">收件箱</option>
                      {folders.map((f) => (
                        <option key={f}>{f}</option>
                      ))}
                    </select>
                  </label>
                  <small>
                    保留已有标签，合并后共 {merged.length} 个，最多 40 个。
                  </small>
                </>
              )}
            </section>
          ) : (
            !busy && (
              <p>
                {!model
                  ? "请选择模型，或在 AI 管理中心启用模型。"
                  : !authorized
                    ? "授权后，该模型可检索这篇笔记的全部正文，直至修改或撤权。授权会替换原有模型范围。"
                    : target.text
                      ? "仅发送选中的文字。"
                      : "发送已保存的全文，不包含附件、标签和目录清单。"}
              </p>
            )
          )}
          {busy && <small role="status">处理中…</small>}
          <div className="reviewButtons">
            {busy ? (
              <button
                type="button"
                onClick={() => {
                  if (ctrl.current) ctrl.current.abort();
                  else close();
                }}
              >
                停止
              </button>
            ) : plan ? (
              <>
                <button type="button" onClick={() => preview(undefined)}>
                  返回
                </button>
                <button type="button" className="primary" onClick={send}>
                  确认发送
                </button>
              </>
            ) : (
              <>
                {done && (
                  <button
                    type="button"
                    onClick={() =>
                      navigator.clipboard.writeText(answer).then(
                        () => say("已复制"),
                        () => say("复制失败，请手动选择"),
                      )
                    }
                  >
                    复制
                  </button>
                )}
                <button
                  type="button"
                  disabled={!model}
                  onClick={() => prepare(!authorized)}
                >
                  {done
                    ? "重新生成"
                    : !authorized && model
                      ? "授权此模型并预览"
                      : "预览发送内容"}
                </button>
                {done && apply && task !== "解释" && (
                  <button
                    type="button"
                    className="primary"
                    disabled={!!attrs && merged.length > 40}
                    onClick={() => {
                      try {
                        apply(
                          target,
                          task,
                          answer.trim(),
                          attrs
                            ? {
                                folder,
                                tags: merged,
                                ...(rename ? { title: attrs.title } : {}),
                              }
                            : undefined,
                        );
                        close();
                      } catch (e) {
                        say((e as Error).message);
                      }
                    }}
                  >
                    {attrs
                      ? "确认整理"
                      : task === "全文摘要"
                        ? "插入文首"
                        : "确认替换"}
                  </button>
                )}
              </>
            )}
          </div>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
    </dialog>
  );
}
